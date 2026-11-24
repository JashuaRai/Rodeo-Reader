// A made-up records packet (p338): N letter pages, each with a font object of its own (one
// embedded program), 5 scans (200 dpi, their own JPEG) in each hundred, and
// `objects` small objects a page (links), as a compiled packet has: its object graph is big.
// node test/gen/make_packet.mjs <out.pdf> [pages=1241] [objects=160]
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const root = new URL('../..', import.meta.url).pathname;
const WORDS = 'resident nursing assessment daily skilled therapy minutes oxygen wound care physician order medication review vital signs pain level diet transfer ambulation progress note plan goal'.split(' ');

export async function makePacket(out, pages = 1241, { objects = 160 } = {}) {
  if (existsSync(out)) return out;
  const doc = await PDFDocument.create(), ctx = doc.context;
  const jpg = readFileSync(root + 'test/fixtures/scanned_page.jpg');
  const file = ctx.register(ctx.flateStream(readFileSync('/System/Library/Fonts/Supplemental/Arial.ttf')));
  const fontOf = (i) => {
    const name = `${String.fromCharCode(65 + (i % 26), 65 + ((i / 26) % 26 | 0), 65 + ((i / 676) % 26 | 0))}AAA+ArialMT`;
    const fd = ctx.register(ctx.obj({ Type: 'FontDescriptor', FontName: name, Flags: 32, FontBBox: [-665, -325, 2000, 1006], ItalicAngle: 0, Ascent: 905, Descent: -212, CapHeight: 716, StemV: 80, FontFile2: file }));
    return ctx.register(ctx.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: name, Encoding: 'WinAnsiEncoding', FirstChar: 32, LastChar: 126, Widths: Array.from({ length: 95 }, (_, k) => (k ? 530 : 278)), FontDescriptor: fd }));
  };
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([612, 792]);
    if (i % 100 >= 95) page.drawImage(await doc.embedJpg(jpg), { x: 0, y: 0, width: 612, height: 792 });
    else {
      let text = `BT /F1 16 Tf 54 740 Td (Synthetic page ${i + 1}) Tj ET\n`;
      for (let l = 0; l < 48; l++) {
        let t = '';
        while (t.length < 92) t += WORDS[Math.floor(rnd() * WORDS.length)] + ' ';
        text += `BT /F1 9 Tf 54 ${712 - l * 13.5} Td (${t.trim()}) Tj ET\n`;
      }
      page.node.set(PDFName.of('Resources'), ctx.obj({ Font: { F1: fontOf(i) } }));
      page.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(text)));
    }
    const annots = [];
    for (let k = 0; k < objects; k++) annots.push(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Border: [0, 0, 0], Rect: [54 + k * 3, 20, 56 + k * 3, 22], A: ctx.register(ctx.obj({ S: 'URI', URI: PDFString.of(`https://example.com/${i}/${k}`) })) })));
    page.node.set(PDFName.of('Annots'), ctx.obj(annots));
  }
  writeFileSync(out, await doc.save({ objectsPerTick: 5000 }));
  return out;
}
if (process.argv[1]?.endsWith('make_packet.mjs')) await makePacket(process.argv[2], +(process.argv[3] || 1241), { objects: +(process.argv[4] || 160) });
