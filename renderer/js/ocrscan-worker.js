// What a PDF page is made of, without decoding any image or rendering: image
// placements (box, pixel size, encoding) and text-show operators (render mode, a
// rough box), from the page's content stream and the form XObjects it paints. The
// Recognize Text run uses it to decide, page by page, what needs OCR; scan clean-up
// uses it to find the page's scan image. Runs in a worker (features/ocr.js).
//   { type: 'open', key, bytes }                -> { id, ok }
//   { type: 'page', key, index, id }            -> { id, page } (PDF user space, see `analyze`)
//   { type: 'image', key, index, name, id }     -> { id, bytes, filters, ... } (the raw stream)
//   { type: 'close', key }
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFStream, PDFRef, decodePDFRawStream } from '../vendor/pdf-lib.mjs';

const docs = new Map(); // key -> Promise<PDFDocument>
const N = (k) => PDFName.of(k);
const latin1 = (b) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return s;
};
const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const quad = (m, x0, y0, x1, y1) => [at(m, x0, y0), at(m, x1, y0), at(m, x1, y1), at(m, x0, y1)].flat();

// Content tokens: numbers, names, strings (byte count), arrays; operators run `op`.
function run(s, onOp) {
  const n = s.length, stack = [];
  const ws = (c) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
  const delim = (c) => '()<>[]{}/%'.includes(c);
  let arr = null;
  const push = (v) => (arr ? arr.push(v) : stack.push(v));
  for (let i = 0; i < n;) {
    const ch = s[i], c = s.charCodeAt(i);
    if (ws(c)) { i++; continue; }
    if (ch === '%') { while (i < n && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
    if (ch === '(') {
      let d = 0, bytes = 0;
      for (i++; i < n; i++) {
        if (s[i] === '\\') {
          i++;
          if (s[i] === '\r' || s[i] === '\n') { if (s[i] === '\r' && s[i + 1] === '\n') i++; continue; } // line continuation
          if (/[0-7]/.test(s[i])) for (let k = 0; k < 2 && /[0-7]/.test(s[i + 1]); k++) i++; // \ddd is one byte
          bytes++;
        } else if (s[i] === '(') d++, bytes++;
        else if (s[i] === ')') { if (d-- === 0) { i++; break; } bytes++; }
        else bytes++;
      }
      push({ str: bytes });
      continue;
    }
    if (s.startsWith('<<', i)) { i += 2; push({ dict: true }); continue; }
    if (s.startsWith('>>', i)) { i += 2; continue; }
    if (ch === '<') {
      const j = s.indexOf('>', i);
      push({ str: Math.ceil(s.slice(i + 1, j < 0 ? n : j).replace(/\s/g, '').length / 2) });
      i = j < 0 ? n : j + 1;
      continue;
    }
    if (ch === '[') { arr = []; i++; continue; }
    if (ch === ']') { stack.push(arr || []); arr = null; i++; continue; }
    if (ch === '{' || ch === '}') { i++; continue; }
    let j = i + 1;
    while (j < n && !ws(s.charCodeAt(j)) && !delim(s[j])) j++;
    const tok = s.slice(i, j);
    i = j;
    if (ch === '/') push({ name: tok.slice(1) });
    else if (/^[+\-.\d]/.test(tok)) push(+tok || 0);
    else if (tok === 'true' || tok === 'false' || tok === 'null') push(null);
    else {
      if (tok === 'ID') {
        // inline image data runs to whitespace + EI
        const m = /\sEI(?=\s|$)/g;
        m.lastIndex = i + 1;
        const r = m.exec(s);
        i = r ? r.index + 3 : n;
        onOp('BI', stack);
      } else onOp(tok, stack);
      stack.length = 0;
      arr = null;
    }
  }
}

function streamText(doc, ref) {
  const st = doc.context.lookup(ref);
  if (!(st instanceof PDFStream)) return '';
  try {
    return latin1(decodePDFRawStream(st).decode());
  } catch {
    return '';
  }
}

// A page's makeup in PDF user space:
// { images: [{ q (corners), w, h, bpc, mask, filters, cs, smask, decode, name, form }],
//   texts: [{ vis, chars, q }], vector (paths are painted), chars: { vis, inv } }
function analyze(doc, index) {
  const page = doc.getPage(index).node;
  const out = { images: [], texts: [], vector: false, chars: { vis: 0, inv: 0 } };
  const contents = page.get(N('Contents'));
  const refs = contents instanceof PDFArray ? contents.asArray() : doc.context.lookup(contents) instanceof PDFArray ? doc.context.lookup(contents).asArray() : contents ? [contents] : [];
  const walk = (src, res, ctm0, depth, form) => {
    let st = { ctm: ctm0, tr: 0, fs: 12, font: null, tl: 0, th: 1 };
    const gs = [];
    let tm = [1, 0, 0, 1, 0, 0], tlm = tm;
    const xo = res?.lookupMaybe?.(N('XObject'), PDFDict);
    const fonts = res?.lookupMaybe?.(N('Font'), PDFDict);
    const twoByte = (name) => {
      const f = fonts?.lookup(N(name));
      return f instanceof PDFDict && String(f.get(N('Subtype'))) === '/Type0';
    };
    const show = (bytes) => {
      const chars = Math.max(0, st.font && twoByte(st.font) ? bytes / 2 : bytes);
      const vis = st.tr !== 3 && st.tr !== 7;
      const adv = chars * 0.5 * st.fs * st.th;
      const m = mul(tm, st.ctm);
      if (out.texts.length < 8000) out.texts.push({ vis, chars, q: quad(m, 0, -0.2 * st.fs, adv, 0.8 * st.fs) });
      out.chars[vis ? 'vis' : 'inv'] += chars;
      tm = mul([1, 0, 0, 1, adv, 0], tm);
    };
    const image = (dict, name) => {
      const f = dict.lookup(N('Filter'));
      const filters = (f instanceof PDFArray ? f.asArray() : f ? [f] : []).map((x) => String(x).slice(1));
      const num = (k) => dict.lookup(N(k))?.asNumber?.() ?? 0;
      const cs = dict.lookup(N('ColorSpace'));
      out.images.push({
        q: quad(st.ctm, 0, 0, 1, 1), w: num('Width'), h: num('Height'), bpc: num('BitsPerComponent'),
        mask: String(dict.get(N('ImageMask'))) === 'true', filters,
        cs: cs instanceof PDFArray ? String(cs.asArray()[0]).slice(1) : cs ? String(cs).slice(1) : null,
        n: cs instanceof PDFArray && String(cs.asArray()[0]) === '/ICCBased' ? doc.context.lookup(cs.asArray()[1])?.dict?.lookup(N('N'))?.asNumber?.() ?? null : null,
        smask: !!dict.get(N('SMask')) || !!dict.get(N('Mask')), decode: !!dict.get(N('Decode')), name, form,
      });
    };
    run(src, (op, a) => {
      const nums = a.filter((v) => typeof v === 'number');
      switch (op) {
        case 'q': gs.push(st); st = { ...st }; break;
        case 'Q': st = gs.pop() || st; break;
        case 'cm': if (nums.length >= 6) st = { ...st, ctm: mul(nums.slice(-6), st.ctm) }; break;
        case 'BT': tm = tlm = [1, 0, 0, 1, 0, 0]; break;
        case 'Tr': st = { ...st, tr: nums.at(-1) ?? 0 }; break;
        case 'Tf': st = { ...st, font: a.find((v) => v?.name)?.name ?? null, fs: Math.abs(nums.at(-1) ?? 12) || 12 }; break;
        case 'Tz': st = { ...st, th: (nums.at(-1) ?? 100) / 100 }; break;
        case 'TL': st = { ...st, tl: nums.at(-1) ?? 0 }; break;
        case 'Tm': if (nums.length >= 6) tm = tlm = nums.slice(-6); break;
        case 'TD': st = { ...st, tl: -(nums.at(-1) ?? 0) }; // falls through
        case 'Td': if (nums.length >= 2) tm = tlm = mul([1, 0, 0, 1, nums.at(-2), nums.at(-1)], tlm); break;
        case 'T*': tm = tlm = mul([1, 0, 0, 1, 0, -st.tl], tlm); break;
        case "'": case '"': tm = tlm = mul([1, 0, 0, 1, 0, -st.tl], tlm); show(a.find((v) => v?.str != null)?.str || 0); break;
        case 'Tj': show(a.find((v) => v?.str != null)?.str || 0); break;
        case 'TJ': show((a.find(Array.isArray) || []).reduce((k, v) => k + (v?.str || 0), 0)); break;
        case 'BI': out.images.push({ q: quad(st.ctm, 0, 0, 1, 1), w: 0, h: 0, bpc: 0, mask: false, filters: ['inline'], cs: null, smask: false, decode: false, name: null, form }); break;
        case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': case 'S': case 's': case 'sh': out.vector = true; break;
        case 'Do': {
          const name = a.find((v) => v?.name)?.name;
          const x = name && xo?.lookup(N(name));
          if (!(x instanceof PDFStream)) break;
          const sub = String(x.dict.get(N('Subtype')));
          if (sub === '/Image') image(x.dict, name);
          else if (sub === '/Form' && depth < 3) {
            const fm = x.dict.lookup(N('Matrix'));
            const m = fm instanceof PDFArray && fm.size() === 6 ? fm.asArray().map((v) => v.asNumber?.() ?? 0) : [1, 0, 0, 1, 0, 0];
            const fres = x.dict.lookupMaybe(N('Resources'), PDFDict) || res;
            let fs = '';
            try { fs = latin1(decodePDFRawStream(x).decode()); } catch {}
            walk(fs, fres, mul(m, st.ctm), depth + 1, form ?? name);
          }
          break;
        }
      }
    });
  };
  walk(refs.map((r) => streamText(doc, r)).join('\n'), page.Resources(), [1, 0, 0, 1, 0, 0], 0, null);
  return out;
}

// the raw stream of image XObject `name` painted by page `index` (directly or in a form)
function imageBytes(doc, index, name, form) {
  let res = doc.getPage(index).node.Resources();
  if (form) {
    const f = res?.lookupMaybe(N('XObject'), PDFDict)?.lookup(N(form));
    res = f?.dict?.lookupMaybe(N('Resources'), PDFDict) || res;
  }
  const ref = res?.lookupMaybe(N('XObject'), PDFDict)?.get(N(name));
  const st = doc.context.lookup(ref);
  if (!(st instanceof PDFStream)) return null;
  const f = st.dict.lookup(N('Filter'));
  return { bytes: st.contents.slice(), filters: (f instanceof PDFArray ? f.asArray() : f ? [f] : []).map((x) => String(x).slice(1)), ref: ref instanceof PDFRef ? [ref.objectNumber, ref.generationNumber] : null };
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'open') {
      docs.set(m.key, PDFDocument.load(m.bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false }));
      // (an encrypted file's streams can't be read here: the caller asks pdf.js instead)
      self.postMessage({ id: m.id, ok: true, encrypted: (await docs.get(m.key)).isEncrypted });
    } else if (m.type === 'page') {
      self.postMessage({ id: m.id, page: analyze(await docs.get(m.key), m.index) });
    } else if (m.type === 'image') {
      const r = imageBytes(await docs.get(m.key), m.index, m.name, m.form);
      self.postMessage({ id: m.id, ...r }, r ? [r.bytes.buffer] : []);
    } else if (m.type === 'close') docs.delete(m.key);
  } catch (err) {
    self.postMessage({ id: m.id, error: String(err?.message || err) });
  }
};
