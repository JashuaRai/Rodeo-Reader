// Inline images end where their data ends, whatever the filter, so Save
// reads the operators after them: unfiltered by the computed length, Flate by
// inflating it, LZW through its end-of-data code (table growth and
// /EarlyChange 0 and 1), RunLength, ASCII85 and ASCIIHex by their end
// markers, DCT segment by segment to its end-of-image marker, and a chain of
// filters by its outermost one. Each is followed by `q ... cm` operators and
// a binary inline image (the case that made Save skip operators: an erase
// and a hook's text moved 80 pt). After erasing a word before the image, the
// saved page looks like the source outside the erase, and the hook's text is
// where the hook put it. The dictionary is read as PDF tokens (a comment in
// it, #xx escapes, full key names, nested decode parameters). Image data that
// can't be read to its own end (damaged or truncated) is never guessed at:
// that page's content is left as it is (its text too, and said once), and
// the hook's text lands where the hook put it, or, where adding it would
// change how pdf.js shows the page, is left out (and said). Every page looks
// in pdf.js as the source does, outside the erase and the hook's text.
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, addPatches, gsRender, diffShare, pdftext, appRender } from '../pdfcheck.mjs';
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
  const inline = (filter, bytes, { cs = 'G', dp = '', dict = null } = {}) => Buffer.concat([Buffer.from(`q ${W} 0 0 ${H} 23 23 cm BI ${dict ?? `/W ${W} /H ${H} /BPC 8 /CS /${cs} ${filter ? '/F ' + filter + ' ' : ''}${dp ? '/DP ' + dp + ' ' : ''}`}ID `), bytes, Buffer.from(' EI\nQ\n')]);
  const damaged = [
    ['damaged: flate without its checksum', inline('/Fl', deflateSync(raw).subarray(0, -4))],
    ['damaged: lzw without its end code', inline('/LZW', lzw(raw).subarray(0, -2))],
    ['damaged: runlength without its end byte', inline('/RL', runLength(raw).subarray(0, -1))],
    ['damaged: unfiltered, 4 bytes short', inline('', raw.subarray(0, -4))],
    ['damaged: ascii85 without its end marker', inline('/A85', a85(raw).subarray(0, -2))],
    ['damaged: asciihex without its end marker', inline('/AHx', hex(raw).subarray(0, -1))],
    ['damaged: dct without its end marker', inline('/DCT', readFileSync(jpg).subarray(0, -2), { cs: 'RGB' })],
  ];
  const variants = [
    ['a comment between /F and /LZW', inline('', lzw(raw), { dict: `/W ${W} /H ${H} /BPC 8 /CS /G /F % a note\n/LZW ` })],
    ['full key names, #xx escapes, EarlyChange 0', inline('', lzw(raw, 0), { dict: `/Width ${W} /Height ${H} /BitsPerComponent 8 /ColorSpace /DeviceGray /Filter /LZW#44ecode /DecodeParms << /EarlyChange 0 >> ` })],
    ['filter and parameters as arrays', inline('', lzw(raw, 0), { dict: `/W ${W} /H ${H} /BPC 8 /CS /G /F [/LZW] /DP [<< /EarlyChange 0 >>] ` })],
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
    ...damaged,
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
  const warnings = await t.eval((p) => window.__ls.writeDoc(p), out);
  await t.eval(() => window.__unhook());
  console.log('warnings', JSON.stringify(warnings));
  qpdfCheck(out);
  const hooks = await t.eval(async (b64) => {
    const { openPdf } = await import('./js/pdfengine.js');
    const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const xs = [];
    for (let i = 1; i <= pdf.numPages; i++) xs.push(Math.round((await (await pdf.getPage(i)).getTextContent()).items.find((it) => it.str === 'Hook')?.transform[4] ?? -1));
    return xs;
  }, readFileSync(out).toString('base64'));
  // pdf.js renders of the source and the saved file
  const vs = await launch(src), vo = await launch(out);
  const pjs = [];
  for (let i = 0; i < variants.length; i++) pjs.push([await appRender(vs, i, 1, `${TMP}p154_ps${i}.png`), await appRender(vo, i, 1, `${TMP}p154_po${i}.png`)]);
  await vs.close();
  await vo.close();
  const leftOut = +(warnings.find((w) => /additions were left out of (\d+)/.test(w))?.match(/left out of (\d+)/)[1] ?? 0);
  let noHook = 0;
  const bad = [];
  for (const [i, [name]] of variants.entries()) {
    const a = gsRender(src, i + 1, 72, `${TMP}p154_a${i}.png`), b = gsRender(out, i + 1, 72, `${TMP}p154_b${i}.png`);
    // (the hook's text is new: left out of the comparison with the erase)
    const [moved] = diffShare(a, b, 40, [[patch.x - 2, patch.y - 2, patch.w + 4, patch.h + 4], [0, 0, 60, 30]]);
    const text = execFileSync('pdftotext', ['-f', String(i + 1), '-l', String(i + 1), '-raw', out, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    const pop = Math.round(+(execFileSync('pdftotext', ['-f', String(i + 1), '-l', String(i + 1), '-bbox', out, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().match(/xMin="([\d.]+)"[^>]*>Hook</)?.[1] ?? -1));
    // (damaged: the page's own text left as it was)
    const broken = name.startsWith('damaged');
    const [pmoved] = diffShare(pjs[i][0], pjs[i][1], 40, [[patch.x - 2, patch.y - 2, patch.w + 4, patch.h + 4], [0, 0, 60, 30]]);
    // (damaged: the hook's text where the hook put it, or left out of the page)
    const hookOk = (hooks[i] === 8 && pop === 8) || (broken && hooks[i] === -1 && pop === -1 && ++noHook);
    const ok = moved < 0.001 && pmoved < 0.001 && hookOk && text.includes('LEFTEND') === broken && (broken || text.includes('UNCHANGED'));
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: changed ${(moved * 100).toFixed(3)}% (Ghostscript), ${(pmoved * 100).toFixed(3)}% (pdf.js) outside the erase, hook at x=${hooks[i]} (pdf.js), ${pop} (Poppler), text ${JSON.stringify(text.trim())}`);
    if (!ok) bad.push(name);
  }
  assert(!bad.length, 'inline images misread: ' + bad.join(', '));
  assert(noHook === leftOut, `${noHook} page(s) without the hook's text, the warning says ${leftOut}: ` + JSON.stringify(warnings));
  assert(warnings.some((w) => w.startsWith(`${damaged.length} pages have image data that couldn't be read`)), 'no warning for the damaged images: ' + JSON.stringify(warnings));

  // (pdf.js says what it makes of the damaged images in the source)
  const errs = t.errors().filter((e) => !/inline|image|EOD|EI|getOperatorList - ignoring errors/i.test(e));
  assert(!errs.length, errs.join('\n'));
  await t.close();

  // the two damaged pages that need care (ASCII85, ASCIIHex) on a big page,
  // the hook's text near its top: whatever happens, pdf.js shows the page as
  // the source outside that text; three saves leave no pdf.js worker behind
  const big = TMP + 'p154_big.pdf';
  execFileSync(root + 'test/.venv/bin/python', ['-c', `import pikepdf,sys
p=pikepdf.open(sys.argv[1]); q=pikepdf.Pdf.new()
for i in (17,18):
  q.pages.append(p.pages[i]); q.pages[-1].MediaBox=[0,0,1224,1584]
q.save(sys.argv[2])`, src, big]);
  const u = await launch(big);
  await u.eval(async () => {
    const { registerPageExportHook } = await import('./js/exporter.js');
    const { StandardFonts } = await import('./vendor/pdf-lib.mjs');
    window.__unhook = registerPageExportHook(async ({ out, pg }) => pg.drawText('Hook', { font: await out.embedFont(StandardFonts.Helvetica), x: 8, y: 1564, size: 14 }));
  });
  const workers0 = u.win.workers().length;
  let bigWarnings;
  for (let k = 0; k < 3; k++) bigWarnings = await u.eval((p) => window.__ls.writeDoc(p), OUT + 'p154_big.pdf');
  await new Promise((r) => setTimeout(r, 500));
  const workers1 = u.win.workers().length;
  console.log('big pages', JSON.stringify(bigWarnings), 'workers', workers0, '->', workers1);
  assert(workers1 <= workers0, `pdf.js workers grew from ${workers0} to ${workers1} over three saves`);
  const bs = [await appRender(u, 0, 1, `${TMP}p154_bs0.png`), await appRender(u, 1, 1, `${TMP}p154_bs1.png`)];
  await u.close();
  const bv = await launch(OUT + 'p154_big.pdf');
  for (let i = 0; i < 2; i++) {
    const [m] = diffShare(bs[i], await appRender(bv, i, 1, `${TMP}p154_bo${i}.png`), 40, [[0, 0, 60, 30]]);
    console.log('big page', i + 1, 'pdf.js changed', (m * 100).toFixed(4) + '%');
    assert(m === 0 || m < 0.00005, `big page ${i + 1}: pdf.js shows something else (${(m * 100).toFixed(4)}% of the page)`);
  }
  await bv.close();
};
