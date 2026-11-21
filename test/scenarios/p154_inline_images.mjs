// Inline images end where their data ends, whatever the filter, so Save
// reads the operators after them: unfiltered by the computed length, Flate by
// inflating it, LZW through its end-of-data code (table growth and
// /EarlyChange 0 and 1), RunLength, ASCII85 and ASCIIHex by their end
// markers, DCT segment by segment to its end-of-image marker, and a chain of
// filters by its outermost one. Each is followed by `q ... cm` operators and
// a binary inline image (the case that made Save skip operators: an erase
// and a hook's text moved 80 pt). After erasing a word before the image, the
// saved page looks like the source outside the erase, and the hook's text is
// where the hook put it.
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, addPatches, gsRender, diffShare, pdftext } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const root = new URL('../..', import.meta.url).pathname;
const py = (code, ...a) => execFileSync(root + 'test/.venv/bin/python', ['-c', code, ...a]);

// literal codes only; the code width grows as a decoder's table does
function lzw(raw, early = 1) {
  let bits = '', width = 9, next = 258, prev = false;
  const put = (c) => (bits += c.toString(2).padStart(width, '0'));
  put(256);
  for (const b of raw) {
    put(b);
    if (prev && next < 4096) next++;
    prev = true;
    if (next + early >= 1 << width && width < 12) width++;
  }
  put(257);
  return Buffer.from(bits.padEnd(Math.ceil(bits.length / 8) * 8, '0').match(/.{8}/g).map((v) => parseInt(v, 2)));
}
// RunLength: literal runs of up to 128 bytes, then the end byte
const runLength = (raw) => {
  const out = [];
  for (let i = 0; i < raw.length; i += 128) {
    const part = raw.subarray(i, i + 128);
    out.push(part.length - 1, ...part);
  }
  return Buffer.from([...out, 128]);
};
const a85 = (b) => py('import base64,sys;sys.stdout.buffer.write(base64.a85encode(bytes.fromhex(sys.argv[1]))+b"~>")', Buffer.from(b).toString('hex'));
const hex = (b) => Buffer.from(Buffer.from(b).toString('hex') + '>');

export default async ({ launch, OUT }) => {
  const W = 30, H = 20, raw = Buffer.from(Array.from({ length: W * H }, (_, i) => 100 + ((i * 37) % 127)));
  const jpg = TMP + 'p154.jpg';
  py(`from PIL import Image; Image.new('RGB',(${W},${H}),(0,200,220)).save('${jpg}', quality=90)`);
  const inline = (filter, bytes, { cs = 'G', dp = '' } = {}) => Buffer.concat([Buffer.from(`q ${W} 0 0 ${H} 23 23 cm BI /W ${W} /H ${H} /BPC 8 /CS /${cs} ${filter ? '/F ' + filter + ' ' : ''}${dp ? '/DP ' + dp + ' ' : ''}ID `), bytes, Buffer.from(' EI\nQ\n')]);
  const variants = [
    ['raw', inline('', raw)],
    ['flate', inline('/Fl', deflateSync(raw))],
    ['lzw (table past 512 codes)', inline('/LZW', lzw(raw))],
    ['lzw EarlyChange 0', inline('/LZW', lzw(raw, 0), { dp: '<< /EarlyChange 0 >>' })],
    ['runlength', inline('/RL', runLength(raw))],
    ['ascii85', inline('/A85', a85(raw))],
    ['asciihex', inline('/AHx', hex(raw))],
    ['dct', inline('/DCT', readFileSync(jpg), { cs: 'RGB' })],
    ['ascii85 over lzw', inline('[/A85 /LZW]', a85(lzw(raw)))],
    ['asciihex over flate', inline('[/AHx /Fl]', hex(deflateSync(raw)))],
  ];
  const d = await PDFDocument.create(), c = d.context, font = await d.embedFont(StandardFonts.Helvetica);
  for (const [, image] of variants) {
    const p = d.addPage([480, 320]);
    p.node.set(PDFName.of('Resources'), c.obj({ Font: { F: font.ref } }));
    // (q's left open between the images: Save must count them to close them)
    const content = Buffer.concat([Buffer.from('BT /F 20 Tf 33 250 Td (LEFTEND) Tj ET\nq 1 0 0 1 80 0 cm\n'), image, Buffer.from('q 1 0 0 1 80 0 cm\nq 1 0 0 1 80 0 cm\nq 1 0 0 1 80 0 cm\n'), inline('', raw), Buffer.from('BT /F 18 Tf 20 55 Td (UNCHANGED) Tj ET\n')]);
    p.node.set(PDFName.of('Contents'), c.register(c.flateStream(content)));
  }
  const src = TMP + 'p154_inline.pdf';
  writeFileSync(src, await d.save());

  const t = await launch(src);
  const patch = { x: 28, y: 320 - 250 - 20, w: 102, h: 27 };
  for (let i = 0; i < variants.length; i++) await addPatches(t, i, [patch]);
  await t.eval(async () => {
    const { registerPageExportHook } = await import('./js/exporter.js');
    const { StandardFonts } = await import('./vendor/pdf-lib.mjs');
    window.__unhook = registerPageExportHook(async ({ out, pg, fontCache }) => {
      let f = fontCache.get('t:helv');
      if (!f) fontCache.set('t:helv', (f = await out.embedFont(StandardFonts.Helvetica)));
      const name = String(pg.node.newFontDictionary('Hk', f.ref));
      pg.node.addContentStream(out.context.register(out.context.flateStream(`BT ${name} 14 Tf 8 300 Td <${f.encodeText('Hook').toString().slice(1, -1)}> Tj ET`)));
    });
  });
  const out = OUT + 'p154_inline.pdf';
  await t.eval((p) => window.__ls.writeDoc(p), out);
  await t.eval(() => window.__unhook());
  qpdfCheck(out);
  const hooks = await t.eval(async (b64) => {
    const { openPdf } = await import('./js/pdfengine.js');
    const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const xs = [];
    for (let i = 1; i <= pdf.numPages; i++) xs.push(Math.round((await (await pdf.getPage(i)).getTextContent()).items.find((it) => it.str === 'Hook')?.transform[4] ?? -1));
    return xs;
  }, readFileSync(out).toString('base64'));
  const bad = [];
  for (const [i, [name]] of variants.entries()) {
    const a = gsRender(src, i + 1, 72, `${TMP}p154_a${i}.png`), b = gsRender(out, i + 1, 72, `${TMP}p154_b${i}.png`);
    // (the hook's text is new: left out of the comparison with the erase)
    const [moved] = diffShare(a, b, 40, [[patch.x - 2, patch.y - 2, patch.w + 4, patch.h + 4], [0, 0, 60, 30]]);
    const text = execFileSync('pdftotext', ['-f', String(i + 1), '-l', String(i + 1), '-raw', out, '-']).toString();
    const ok = moved < 0.001 && hooks[i] === 8 && !text.includes('LEFTEND') && text.includes('UNCHANGED');
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: changed ${(moved * 100).toFixed(3)}% outside the erase, hook at x=${hooks[i]}, text ${JSON.stringify(text.trim())}`);
    if (!ok) bad.push(name);
  }
  assert(!bad.length, 'inline images misread: ' + bad.join(', '));
  assert(!t.errors().length, t.errors().join('\n'));
};
