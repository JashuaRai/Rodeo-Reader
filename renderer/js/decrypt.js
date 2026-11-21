// A decrypted copy of a password-protected PDF (the standard security handler: RC4 40-128,
// AES-128, AES-256 R5/R6), for pages copied into another document (Insert Pages from File,
// Combine Files): Save copies pages with pdf-lib, which can't read encrypted files and would
// flatten them (losing links, form fields, the page's own rotation). Object numbers are kept,
// so the pdf.js document opened from the original still matches. MD5 and RC4 here; SHA-2 and
// AES through WebCrypto.
import { PDFParser, PDFObjectStreamParser, PDFWriter, PDFRawStream, PDFDict, PDFArray, PDFName, PDFNumber, PDFString, PDFHexString, PDFRef, PDFBool } from '../vendor/pdf-lib.mjs';

// ---------- hooks into pdf-lib's parser, active only for a context that asks ----------
// (each parse has its own PDFContext, so another load running meanwhile is untouched)
const header = PDFParser.prototype.parseIndirectObjectHeader;
PDFParser.prototype.parseIndirectObjectHeader = function () {
  const ref = header.call(this);
  if (this.context._lpCrypt) this.context._lpCrypt.last = ref;
  return ref;
};
const forStream = PDFObjectStreamParser.forStream;
PDFObjectStreamParser.forStream = function (raw, ...rest) {
  const c = raw.dict.context._lpCrypt;
  if (!c) return forStream.call(this, raw, ...rest);
  if (c.skip) return { parseIntoContext: async () => {} }; // (pass 1: only the trailer is wanted)
  const ref = c.last, ctx = raw.dict.context;
  return {
    parseIntoContext: async () => {
      const plain = await c.stream(ref, raw.contents);
      const before = new Set(ctx.indirectObjects.keys());
      await forStream.call(this, PDFRawStream.of(raw.dict, plain), ...rest).parseIntoContext();
      for (const k of ctx.indirectObjects.keys()) if (!before.has(k)) c.inObjStm.add(k); // (their strings came decrypted)
    },
  };
};

// ---------- MD5, RC4 ----------
function md5(data) {
  const K = new Uint32Array(64), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0;
  const n = data.length, len = ((n + 8) >> 6) * 64 + 64, m = new Uint8Array(len);
  m.set(data);
  m[n] = 0x80;
  const bits = n * 8;
  for (let i = 0; i < 8; i++) m[len - 8 + i] = Math.floor(bits / 2 ** (8 * i)) & 0xff;
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const w = new Uint32Array(16);
  for (let o = 0; o < len; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = m[o + 4 * i] | (m[o + 4 * i + 1] << 8) | (m[o + 4 * i + 2] << 16) | (m[o + 4 * i + 3] << 24);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) (f = (b & c) | (~b & d)), (g = i);
      else if (i < 32) (f = (d & b) | (~d & c)), (g = (5 * i + 1) % 16);
      else if (i < 48) (f = b ^ c ^ d), (g = (3 * i + 5) % 16);
      else (f = c ^ (b | ~d)), (g = (7 * i) % 16);
      const s = S[(i >> 4) * 4 + (i % 4)], x = (a + f + K[i] + w[g]) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((x << s) | (x >>> (32 - s)))) >>> 0;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }
  const out = new Uint8Array(16);
  [a0, b0, c0, d0].forEach((v, i) => { for (let k = 0; k < 4; k++) out[4 * i + k] = (v >>> (8 * k)) & 0xff; });
  return out;
}
function rc4(key, data) {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = new Uint8Array(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    [s[i], s[j]] = [s[j], s[i]];
    out[k] = data[k] ^ s[(s[i] + s[j]) & 0xff];
  }
  return out;
}
const cat = (...a) => {
  const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of a) out.set(x, o), (o += x.length);
  return out;
};
const eq = (a, b, n) => { for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true; };

// ---------- AES through WebCrypto (CBC without padding: a crafted last block) ----------
const subtle = crypto.subtle;
const aesKey = (k, use) => subtle.importKey('raw', k, 'AES-CBC', false, [use]);
async function aesEncryptNoPad(key, iv, data) {
  const out = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv }, await aesKey(key, 'encrypt'), data));
  return out.subarray(0, data.length);
}
async function aesDecryptNoPad(key, iv, data) {
  data = data.subarray(0, data.length - (data.length % 16));
  if (!data.length) return new Uint8Array(0);
  // a last block that decrypts to a full padding block, so WebCrypto's padding check passes
  const last = data.subarray(data.length - 16), pad = new Uint8Array(16).fill(16);
  const extra = (await aesEncryptNoPad(key, last, pad)).subarray(0, 16);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv }, await aesKey(key, 'decrypt'), cat(data, extra)));
}
// an encrypted string or stream: IV first, PKCS#5 padding (stripped when it looks right)
async function aesData(key, data) {
  if (data.length < 32) return new Uint8Array(0);
  const p = await aesDecryptNoPad(key, data.subarray(0, 16), data.subarray(16));
  const k = p[p.length - 1];
  return k >= 1 && k <= 16 && p.length >= k && p.subarray(p.length - k).every((x) => x === k) ? p.subarray(0, p.length - k) : p;
}
const sha = async (alg, d) => new Uint8Array(await subtle.digest(alg, d));
// ISO 32000-2 algorithm 2.B (R6)
async function hash2B(pw, salt, udata) {
  let K = await sha('SHA-256', cat(pw, salt, udata));
  for (let i = 0; ; i++) {
    const one = cat(pw, K, udata), K1 = new Uint8Array(one.length * 64);
    for (let r = 0; r < 64; r++) K1.set(one, r * one.length);
    const E = await aesEncryptNoPad(K.subarray(0, 16), K.subarray(16, 32), K1);
    let mod = 0;
    for (let k = 0; k < 16; k++) mod += E[k];
    K = await sha(['SHA-256', 'SHA-384', 'SHA-512'][mod % 3], E);
    if (i >= 63 && E[E.length - 1] <= i - 31) return K.subarray(0, 32);
  }
}

const PAD = new Uint8Array([0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a]);
const padded = (pw) => cat(pw.subarray(0, 32), PAD.subarray(0, Math.max(0, 32 - pw.length)));
const bytesOf = (o) => (o instanceof PDFString || o instanceof PDFHexString ? o.asBytes() : new Uint8Array(0));
const num = (o, d) => (o instanceof PDFNumber ? o.asNumber() : d);

// The password as bytes, in every form pdf.js tries for this revision (so a password pdf.js
// accepted unlocks here too): R6 SASLprep'd then raw, R5 read as UTF-8, older ones Latin-1.
const NON_ASCII_SPACES = new Set([0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x200b, 0x202f, 0x205f, 0x3000]);
const TO_NOTHING = new Set([0xad, 0x34f, 0x1806, 0x180b, 0x180c, 0x180d, 0x200b, 0x200c, 0x200d, 0x2060, 0xfe00, 0xfe01, 0xfe02, 0xfe03, 0xfe04, 0xfe05, 0xfe06, 0xfe07, 0xfe08, 0xfe09, 0xfe0a, 0xfe0b, 0xfe0c, 0xfe0d, 0xfe0e, 0xfe0f, 0xfeff]);
function saslPrep(str) {
  let out = '';
  for (const ch of str) {
    const c = ch.codePointAt(0);
    if (NON_ASCII_SPACES.has(c)) out += ' ';
    else if (!TO_NOTHING.has(c)) out += ch;
  }
  return out.normalize('NFKC');
}
const latin1 = (s) => Uint8Array.from({ length: s.length }, (_, i) => s.charCodeAt(i) & 255); // (per UTF-16 code unit, as pdf.js)
// pdf.js utf8PasswordToBytes: the string read as UTF-8 bytes if it is that, then Latin-1
const pdfjsUtf8 = (s) => { try { s = decodeURIComponent(escape(s)); } catch {} return latin1(s); };
const utf8 = (s) => new TextEncoder().encode(s);
function passwordForms(password, R) {
  const forms = R >= 6 ? [pdfjsUtf8(saslPrep(password)), pdfjsUtf8(password), utf8(saslPrep(password)), utf8(password)]
    : R === 5 ? [pdfjsUtf8(password), utf8(password)] : [latin1(password)];
  const seen = new Set();
  return forms.map((b) => b.subarray(0, R >= 5 ? 127 : b.length)).filter((b) => !seen.has(b.join()) && seen.add(b.join()));
}

// the file key for `password` (user or owner), or null if it is wrong
async function fileKey(enc, id0, password) {
  const R0 = num(enc.get(PDFName.of('R')), 2);
  for (const pw of passwordForms(password, R0)) {
    const k = await fileKeyBytes(enc, id0, pw);
    if (k) return k;
  }
  return null;
}
async function fileKeyBytes(enc, id0, pw) {
  const V = num(enc.get(PDFName.of('V')), 0), R = num(enc.get(PDFName.of('R')), 2);
  const O = bytesOf(enc.get(PDFName.of('O'))), U = bytesOf(enc.get(PDFName.of('U')));
  if (R >= 5) {
    const h = R === 5 ? (p, s, u) => sha('SHA-256', cat(p, s, u)) : hash2B;
    const zero = new Uint8Array(16), u48 = U.subarray(0, 48);
    if (eq(await h(pw, U.subarray(32, 40), new Uint8Array(0)), U, 32)) return aesDecryptNoPad(await h(pw, U.subarray(40, 48), new Uint8Array(0)), zero, bytesOf(enc.get(PDFName.of('UE'))));
    if (eq(await h(pw, O.subarray(32, 40), u48), O, 32)) return aesDecryptNoPad(await h(pw, O.subarray(40, 48), u48), zero, bytesOf(enc.get(PDFName.of('OE'))));
    return null;
  }
  const n = R === 2 ? 5 : num(enc.get(PDFName.of('Length')), 40) / 8;
  const P = num(enc.get(PDFName.of('P')), 0) >>> 0, pb = new Uint8Array([P & 255, (P >>> 8) & 255, (P >>> 16) & 255, P >>> 24]);
  const encMeta = enc.get(PDFName.of('EncryptMetadata')) !== PDFBool.False;
  const keyFor = (upw) => {
    let k = md5(cat(padded(upw), O.subarray(0, 32), pb, id0, R >= 4 && !encMeta ? new Uint8Array([255, 255, 255, 255]) : new Uint8Array(0)));
    if (R >= 3) for (let i = 0; i < 50; i++) k = md5(k.subarray(0, n));
    return k.subarray(0, n);
  };
  const userOk = (k) => {
    if (R === 2) return eq(rc4(k, PAD), U, 32);
    let x = rc4(k, md5(cat(PAD, id0)));
    for (let i = 1; i <= 19; i++) x = rc4(k.map((b) => b ^ i), x);
    return eq(x, U, 16);
  };
  let k = keyFor(pw);
  if (userOk(k)) return k;
  // as the owner password: it unlocks the user password stored in O
  let ok = md5(padded(pw));
  if (R >= 3) for (let i = 0; i < 50; i++) ok = md5(ok);
  ok = ok.subarray(0, n);
  let upw = O.subarray(0, 32);
  if (R === 2) upw = rc4(ok, upw);
  else for (let i = 19; i >= 0; i--) upw = rc4(ok.map((b) => b ^ i), upw);
  k = keyFor(upw);
  return userOk(k) ? k : null;
}

// Returns decrypted bytes, the bytes themselves if the file isn't encrypted, or throws.
export async function decryptPdf(bytes, password = '') {
  const parse = async (crypt) => {
    const p = PDFParser.forBytesWithOptions(bytes, Infinity, false);
    p.context._lpCrypt = crypt;
    await p.parseDocument();
    return p.context;
  };
  const first = await parse({ skip: true });
  const encRef = first.trailerInfo.Encrypt;
  if (!encRef) return bytes;
  const enc = first.lookup(encRef, PDFDict);
  const filter = enc.get(PDFName.of('Filter'));
  if (filter && filter !== PDFName.of('Standard')) throw new Error('This PDF uses a security handler the app can\'t read.');
  const ids = first.trailerInfo.ID;
  const id0 = ids instanceof PDFArray ? bytesOf(ids.get(0)) : new Uint8Array(0);
  const key = await fileKey(enc, id0, password);
  if (!key) throw new Error('Wrong password.');
  const V = num(enc.get(PDFName.of('V')), 0);
  // which cipher strings and streams use: rc4, aesv2, aesv3 or none (V4/V5 crypt filters)
  const method = (which) => {
    if (V < 4) return 'rc4';
    const name = enc.get(PDFName.of(which));
    if (!name || name === PDFName.of('Identity')) return 'none';
    const cf = enc.get(PDFName.of('CF'));
    const f = cf instanceof PDFDict ? cf.get(name) : null;
    const cfm = f instanceof PDFDict ? f.get(PDFName.of('CFM')) : null;
    return cfm === PDFName.of('AESV2') ? 'aesv2' : cfm === PDFName.of('AESV3') ? 'aesv3' : cfm === PDFName.of('V2') ? 'rc4' : 'none';
  };
  const stmM = method('StmF'), strM = method('StrF');
  const objKey = (ref, aes) => md5(cat(key, new Uint8Array([ref.objectNumber & 255, (ref.objectNumber >> 8) & 255, (ref.objectNumber >> 16) & 255, ref.generationNumber & 255, (ref.generationNumber >> 8) & 255]), aes ? new TextEncoder().encode('sAlT') : new Uint8Array(0))).subarray(0, Math.min(key.length + 5, 16));
  const run = async (m, ref, data) => (m === 'none' ? data : m === 'rc4' ? rc4(objKey(ref, false), data) : m === 'aesv2' ? aesData(objKey(ref, true), data) : aesData(key, data));
  const crypt = { inObjStm: new Set(), stream: (ref, data) => run(stmM, ref, data) };
  const ctx = await parse(crypt);
  const encObj = ctx.trailerInfo.Encrypt instanceof PDFRef ? ctx.trailerInfo.Encrypt : null;
  const encMeta = enc.get(PDFName.of('EncryptMetadata')) !== PDFBool.False;
  // every string of an object, in place (dictionaries and arrays are walked)
  const strings = async (o, ref) => {
    if (o instanceof PDFDict) {
      for (const [k, v] of o.entries()) {
        if (v instanceof PDFString || v instanceof PDFHexString) o.set(k, PDFHexString.of(hex(await run(strM, ref, v.asBytes()))));
        else await strings(v, ref);
      }
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) {
        const v = o.get(i);
        if (v instanceof PDFString || v instanceof PDFHexString) o.set(i, PDFHexString.of(hex(await run(strM, ref, v.asBytes()))));
        else await strings(v, ref);
      }
    }
  };
  for (const [ref, o] of [...ctx.indirectObjects.entries()]) {
    if (encObj && ref === encObj) continue;
    if (crypt.inObjStm.has(ref)) continue;
    if (o instanceof PDFRawStream) {
      const type = o.dict.get(PDFName.of('Type'));
      if (type === PDFName.of('XRef')) continue;
      const f = o.dict.get(PDFName.of('Filter'));
      const identity = f === PDFName.of('Crypt') || (f instanceof PDFArray && f.get(0) === PDFName.of('Crypt'));
      if (!identity && !(type === PDFName.of('Metadata') && !encMeta)) ctx.assign(ref, PDFRawStream.of(o.dict, await run(stmM, ref, o.contents)));
      await strings(o.dict, ref);
    } else if (o instanceof PDFString || o instanceof PDFHexString) ctx.assign(ref, PDFHexString.of(hex(await run(strM, ref, o.asBytes()))));
    else await strings(o, ref);
  }
  if (encObj) ctx.delete(encObj);
  ctx.trailerInfo.Encrypt = undefined;
  // (/Size: one past the highest object left; object and xref streams are gone)
  ctx.largestObjectNumber = Math.max(0, ...[...ctx.indirectObjects.keys()].map((r) => r.objectNumber));
  return PDFWriter.forContext(ctx, Infinity).serializeToBuffer();
}
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
