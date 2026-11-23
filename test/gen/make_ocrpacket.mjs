// A packet like the ones people merge: N pages, each a scan picture under an invisible OCR layer
// in its own copy of Tesseract's GlyphLessFont (a Type0 font of 65,536 codes: its CIDToGIDMap
// stream, and a ToUnicode of one range over all of them), and a vector letterhead in two TrueType
// fonts of its own (subset copies, as merged office documents have) with a logo that has a soft mask.
import { execFileSync } from 'node:child_process';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { deflateSync } from 'node:zlib';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { makeScans } from './make_scans.mjs';
const FONTS = ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Supplemental/Times New Roman.ttf'];
export async function makeOcrPacket(out, pages = 300) {
  if (existsSync(out) && statSync(out).size > 1000) return out;
  await makeScans(out + '.scans.pdf', 16);
  const doc = await PDFDocument.load(readFileSync(out + '.scans.pdf'), { updateMetadata: false });
  const src = await PDFDocument.load(readFileSync(out + '.scans.pdf'), { updateMetadata: false });
  for (let i = doc.getPageCount(); i < pages; i++) doc.addPage((await doc.copyPages(src, [i % 16]))[0]); // (their own image objects)
  const cx = doc.context, z = (b, d = {}) => cx.register(cx.stream(deflateSync(b), { ...d, Filter: 'FlateDecode' }));
  const gid = Buffer.alloc(131072);
  for (let i = 1; i < gid.length; i += 2) gid[i] = 1;
  const uni = Buffer.from('/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identify-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n');
  // a small valid TrueType program for the glyphless font: the app's own (renderer/js/glyphless.js)
  const code = readFileSync(new URL('../../renderer/js/glyphless.js', import.meta.url), 'utf8');
  const at = code.indexOf('function glyphlessTtf()'), glyphlessTtf = new Function(code.slice(at, code.indexOf('\n}\n', at) + 2) + 'return glyphlessTtf;')();
  const ttfs = FONTS.map((f, k) => {
    const sub = `${out}.face${k}.ttf`;
    execFileSync(new URL('../.venv/bin/python', import.meta.url).pathname, ['-I', '-m', 'fontTools.subset', f, '--unicodes=U+0020-007E', '--output-file=' + sub, '--no-hinting', '--glyph-names']);
    return readFileSync(sub);
  });
  const logo = Buffer.alloc(300 * 120 * 3, 40), mask = Buffer.alloc(300 * 120);
  for (let y = 0; y < 120; y++) for (let x = 0; x < 300; x++) mask[y * 300 + x] = Math.hypot(x - 150, y - 60) < 58 ? 255 : 0;
  for (let i = 0; i < pages; i++) {
    const page = doc.getPage(i), node = page.node;
    const ff = z(glyphlessTtf(), { Length1: glyphlessTtf().length });
    const fd = cx.register(cx.obj({ Type: 'FontDescriptor', FontName: 'GlyphLessFont', Flags: 5, FontBBox: [0, 0, 500, 1000], Ascent: 1000, CapHeight: 1000, Descent: -1, ItalicAngle: 0, StemV: 80, FontFile2: ff }));
    const desc = cx.register(cx.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'GlyphLessFont', CIDToGIDMap: z(gid), CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }, DW: 500, FontDescriptor: fd }));
    const t0 = cx.register(cx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'GlyphLessFont', Encoding: 'Identity-H', DescendantFonts: [desc], ToUnicode: z(uni) }));
    const name = node.newFontDictionary('GL', t0);
    let ops = `BT 3 Tr ${name} 10 Tf\n`;
    for (let l = 0; l < 40; l++) ops += `1 0 0 1 60 ${700 - l * 15} Tm <${[...`Recognized line ${l + 1} of page ${i + 1} progress note text`].map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('')}> Tj\n`;
    ops += 'ET\n';
    // two office-document fonts of the page's own, a letterhead in them, and a masked logo
    const widths = Array.from({ length: 224 }, () => 556);
    ttfs.forEach((ttf, k) => {
      const d2 = cx.register(cx.obj({ Type: 'FontDescriptor', FontName: `AAAAA${'ABCDEFGHIJ'[i % 10]}+Face${k}x${i}`, Flags: 32, FontBBox: [-665, -325, 2000, 1040], Ascent: 905, Descent: -212, CapHeight: 716, ItalicAngle: 0, StemV: 80}));
      const prog = z(ttf, { Length1: ttf.length });
      cx.lookup(d2).set(PDFName.of('FontFile2'), prog);
      const f = cx.register(cx.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: `AAAAA${'ABCDEFGHIJ'[i % 10]}+Face${k}x${i}`, FirstChar: 32, LastChar: 255, Widths: widths, Encoding: 'WinAnsiEncoding', FontDescriptor: d2 }));
      const n = node.newFontDictionary('F' + k, f);
      ops += `BT 0 Tr ${n} 11 Tf 1 0 0 1 60 ${770 - k * 14} Tm (Letterhead of page ${i + 1}, face ${k}) Tj ET\n`;
    });
    const sm = z(mask, { Type: 'XObject', Subtype: 'Image', Width: 300, Height: 120, ColorSpace: 'DeviceGray', BitsPerComponent: 8 });
    const im = z(logo, { Type: 'XObject', Subtype: 'Image', Width: 300, Height: 120, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, SMask: sm });
    ops += `q 90 0 0 36 480 745 cm ${node.newXObject('Lg', im)} Do Q\n`;
    page.node.addContentStream(cx.register(cx.stream(ops)));
  }
  writeFileSync(out, await doc.save({ useObjectStreams: false }));
  return out;
}
