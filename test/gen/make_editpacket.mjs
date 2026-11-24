// A merged record packet to edit text in (p406): N pages of crisp vector print, each with fonts of
// its own (subset TrueType programs, as every record of a merged packet brings): paragraph pages
// (two faces), and every third one a flow sheet, a table of numbers and check marks in eight
// faces, some cells marked with a drawn tick (no text), under a logo (a picture), so the page has
// ink that is no text and an image. Long packets also contain three runs of scan pages.
import { makeScans } from './make_scans.mjs';
import { execFileSync } from 'node:child_process';
import { PDFDocument, PDFName } from 'pdf-lib';
import { deflateSync } from 'node:zlib';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
const SUP = '/System/Library/Fonts/Supplemental/';
const FACES = ['Arial', 'Times New Roman', 'Verdana', 'Georgia', 'Courier New', 'Trebuchet MS', 'Arial Bold', 'Times New Roman Bold'];
const WORDS = 'resident nursing assessment daily skilled therapy minutes oxygen wound care physician order medication review vital signs pain level diet transfer ambulation progress note plan goal family meeting discharge'.split(' ');
export async function makeEditPacket(out, pages = 1200) {
  if (existsSync(out) && statSync(out).size > 1000) return out;
  const faces = FACES.map((f, k) => {
    const sub = `${out}.f${k}.ttf`;
    execFileSync(new URL('../.venv/bin/python', import.meta.url).pathname, ['-I', '-m', 'fontTools.subset', `${SUP}${f}.ttf`, '--unicodes=U+0020-007E', '--output-file=' + sub, '--no-hinting']);
    const w = JSON.parse(execFileSync(new URL('../.venv/bin/python', import.meta.url).pathname, ['-I', '-c', `
import sys, json
from fontTools.ttLib import TTFont
f = TTFont(sys.argv[1]); c = f.getBestCmap(); u = f['head'].unitsPerEm
print(json.dumps([round(f['hmtx'][c.get(i, '.notdef')][0] * 1000 / u) for i in range(32, 127)]))`, sub]).toString());
    return { ttf: readFileSync(sub), w };
  });
  const doc = await PDFDocument.create(), cx = doc.context;
  const scans = new Map();
  if (pages >= 1200) {
    const source = await PDFDocument.load(readFileSync(await makeScans(out + '.scans.pdf', 36)));
    const copies = await doc.copyPages(source, source.getPageIndices());
    for (const [run, start] of [136, 511, 1014].entries()) {
      for (let i = 0; i < 12; i++) scans.set(start + i, copies[12 * run + i]);
    }
  }
  let seed = 11;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
  const font = (page, k, i) => {
    // (a program of its own: its own object, under its own name)
    const prog = cx.register(cx.stream(deflateSync(faces[k].ttf, { level: 6 }), { Filter: 'FlateDecode', Length1: faces[k].ttf.length }));
    const name = `${'ABCDEFGHIJ'[i % 10]}${'ABCDEFGHIJ'[Math.floor(i / 10) % 10]}${'ABCDEFGHIJ'[Math.floor(i / 100) % 10]}AA${'ABCDEFGHIJ'[Math.floor(i / 1000) % 10]}+${FACES[k].replace(/ /g, '')}`;
    const fd = cx.register(cx.obj({ Type: 'FontDescriptor', FontName: name, Flags: 32, FontBBox: [-665, -325, 2000, 1040], Ascent: 905, Descent: -212, CapHeight: 716, ItalicAngle: 0, StemV: 80 }));
    cx.lookup(fd).set(PDFName.of('FontFile2'), prog);
    return page.node.newFontDictionary('F' + k, cx.register(cx.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: name, FirstChar: 32, LastChar: 126, Widths: faces[k].w, Encoding: 'WinAnsiEncoding', FontDescriptor: fd })));
  };
  const text = (f, size, x, y, s) => `BT ${f} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET\n`;
  for (let i = 0; i < pages; i++) {
    if (scans.has(i)) { doc.addPage(scans.get(i)); continue; }
    const page = doc.addPage([612, 792]);
    let ops = '';
    if (i % 3 === 1) {
      const fs = FACES.map((_, k) => font(page, k, i));
      ops += text(fs[6], 13, 54, 748, `Flow sheet of page ${i + 1}`);
      const logo = cx.register(cx.stream(deflateSync(Buffer.from(Array.from({ length: 120 * 40 }, (_, k) => (k % 120 > 20 && k % 120 < 100 && (k >> 3) % 3 ? 40 : 235)))), { Type: 'XObject', Subtype: 'Image', Width: 120, Height: 40, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'FlateDecode' }));
      ops += `q 90 0 0 30 468 742 cm ${page.node.newXObject('Lg', logo)} Do Q\n`;
      for (let r = 0; r <= 34; r++) ops += `0.5 w 54 ${724 - r * 19} m 558 ${724 - r * 19} l S\n`;
      for (let c = 0; c <= 14; c++) ops += `${54 + c * 36} 724 m ${54 + c * 36} ${724 - 34 * 19} l S\n`;
      for (let r = 0; r < 34; r++) for (let c = 0; c < 14; c++) {
        const x = 58 + c * 36, y = 711 - r * 19;
        if ((r + c) % 7 === 3) ops += `1.4 w ${x} ${y + 3} m ${x + 4} ${y - 1} l ${x + 12} ${y + 9} l S\n`;
        else ops += text(fs[(r * 14 + c) % 8], 8, x, y, rnd(4) === 0 ? 'X' : String(rnd(400)));
      }
    } else {
      const a = font(page, i % 5, i), b = font(page, 6, i);
      ops += text(b, 13, 54, 748, `Progress note of page ${i + 1}`);
      for (let l = 0; l < 40; l++) {
        let s = '';
        while (s.length < 82) s += WORDS[rnd(WORDS.length)] + ' ';
        ops += text(a, 10, 54, 716 - l * 16, s.trim());
      }
    }
    page.node.addContentStream(cx.register(cx.flateStream(ops)));
  }
  writeFileSync(out, await doc.save({ useObjectStreams: false }));
  return out;
}
