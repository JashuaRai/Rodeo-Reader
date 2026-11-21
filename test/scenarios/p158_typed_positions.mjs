// The invisible layer for typed text (a flattened page; text drawn as a
// picture in a normal Save, over a scan) puts every word where the layout
// draws it: from its first character's start to its last one's end, in any
// font and size, with letter or word spacing, in a rotated object, whatever
// the glyphless font's own advances (iiiiiiii MMMMMMMM: the second word
// starts where the screen shows it). Each word within 0.5 pt at both ends.
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync, readFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, gsRender, py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// pdfminer's words on page n: [text, sx, sy, ex, ey] (a space, or a gap over
// 0.15 em, ends a word: the layer's letters touch)
const words = (pdf, n) => py(`import sys,json
from pdfminer.high_level import extract_pages
from pdfminer.layout import LTChar,LTContainer
from pdfminer.utils import apply_matrix_pt
def chars(o):
  if isinstance(o,LTChar): yield o
  elif isinstance(o,LTContainer):
    for c in o: yield from chars(c)
page=list(extract_pages(sys.argv[1],page_numbers=[int(sys.argv[2])-1]))[0]
out=[];w=None
for c in chars(page):
  s=apply_matrix_pt(c.matrix,(0,0)); e=apply_matrix_pt(c.matrix,(c.adv,0))
  if c.get_text().isspace() or (w and ((s[0]-w[3])**2+(s[1]-w[4])**2)**0.5>0.15*c.size):
    if w: out.append(w)
    w=None
    if c.get_text().isspace(): continue
  if w: w[0]+=c.get_text(); w[3],w[4]=e
  else: w=[c.get_text(),s[0],s[1],e[0],e[1]]
if w: out.append(w)
print(json.dumps([[x[0]]+[round(v,2) for v in x[1:]] for x in out]))`, pdf, String(n));
// pdfminer's characters on page n by baseline (y rounded): their text, spaces
// as the file has them (none inferred)
const lineText = (pdf, n) => py(`import sys,json
from pdfminer.high_level import extract_pages
from pdfminer.layout import LTChar,LTContainer
def chars(o):
  if isinstance(o,LTChar): yield o
  elif isinstance(o,LTContainer):
    for c in o: yield from chars(c)
page=list(extract_pages(sys.argv[1],page_numbers=[int(sys.argv[2])-1]))[0]
by={}
for c in chars(page): by.setdefault(str(round(c.matrix[5])),[]).append((c.matrix[4],c.get_text()))
print(json.dumps({y:''.join(t for _,t in sorted(v)) for y,v in by.items()}))`, pdf, String(n));

export default async ({ launch, OUT }) => {
  // a blank page, and a scan (typed text over it is saved as a picture)
  const d = await PDFDocument.create();
  d.addPage([612, 792]);
  const r = await PDFDocument.create(), f = await r.embedFont(StandardFonts.Helvetica);
  r.addPage([612, 792]).drawText('SCANNED PAGE', { x: 300, y: 700, size: 14, font: f });
  writeFileSync(TMP + 'p158_scan.pdf', await r.save());
  const img = await d.embedPng(readFileSync(gsRender(TMP + 'p158_scan.pdf', 1, 100, TMP + 'p158_scan.png')));
  const p2 = d.addPage([612, 792]);
  p2.node.set(PDFName.of('Resources'), d.context.obj({ XObject: { S: img.ref } }));
  p2.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream('q 612 0 0 792 0 0 cm /S Do Q')));
  const src = TMP + 'p158_source.pdf';
  writeFileSync(src, await d.save());

  const t = await launch(src);
  // the typed objects, and where the layout puts each word (PDF space)
  let expect = await t.eval(async () => {
    const { familyStyle } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { layoutText, runWidth, withBox } = await import('./js/render.js');
    const cases = [
      ['iiiiiiii MMMMMMMM', 'Helvetica', 14, {}, 0, 100],
      ['Serif words here', 'Times New Roman', 18, {}, 0, 160],
      ['SPACED OUT', 'Helvetica', 12, { spacing: 3 }, 0, 220],
      ['just ified line', 'Helvetica', 12, { wordSpacing: 10 }, 0, 280],
      ['ROTATED TYPED', 'Helvetica', 16, {}, 30, 380],
    ];
    const out = [], allTexts = [];
    for (const pg of window.__ls.doc.pages) {
      const exp = [];
      pg.objects = cases.map(([text, fam, size, extra, rot, y]) => {
        const st = { ...familyStyle(fam), size, color: '#000000', ...extra };
        const o = withBox({ ...newTextObject(60, y, st), rot, lines: [{ dx: 0, runs: [{ text, style: st }] }] });
        const lay = layoutText(o), ln = lay.lines[0], r = ln.runs[0];
        const a = (rot * Math.PI) / 180, cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        const P = (x, yy) => { const X = cx + (x - cx) * Math.cos(a) - (yy - cy) * Math.sin(a), Y = cy + (x - cx) * Math.sin(a) + (yy - cy) * Math.cos(a); return [X * pg.ptPerUnit, (pg.height - Y) * pg.ptPerUnit]; };
        for (const m of text.matchAll(/\S+/g)) {
          const x0 = ln.x + r.x + (m.index ? runWidth({ ...r, text: text.slice(0, m.index) }) : 0);
          const x1 = ln.x + r.x + runWidth({ ...r, text: text.slice(0, m.index + m[0].length) }) - (st.spacing || 0);
          exp.push([m[0], ...P(x0, ln.baseline), ...P(x1, ln.baseline)]);
        }
        return o;
      });
      // lines of several style runs: the space between two words is written
      // whichever run holds it (regular "Annual " then bold "budget", a run
      // of its own, the next run's start), and a wide word spacing
      const reg = { ...familyStyle('Helvetica'), size: 14, color: '#000000' }, bold = { ...reg, bold: true };
      const multi = [
        [[['Annual ', reg], ['budget', bold]], 460],
        [[['Annual', reg], [' ', bold], ['budget', bold]], 500],
        [[['Annual', reg], [' budget', bold]], 540],
        [[['Wide justified words.', { ...reg, wordSpacing: 40 }]], 580],
      ];
      const texts = {};
      for (const [runs, y] of multi) {
        const o = withBox({ ...newTextObject(60, y, reg), lines: [{ dx: 0, runs: runs.map(([text, style]) => ({ text, style })) }] });
        pg.objects.push(o);
        texts[Math.round((pg.height - layoutText(o).lines[0].baseline) * pg.ptPerUnit)] = runs.map((r) => r[0]).join('');
      }
      out.push(exp);
      allTexts.push(texts);
    }
    return { out, texts: allTexts };
  });
  const lines = expect.texts;
  expect = expect.out;
  await t.idle();
  const normal = OUT + 'p158_normal.pdf', flat = OUT + 'p158_flat.pdf';
  await t.save(normal);
  await t.save(flat, true);
  qpdfCheck(normal);
  qpdfCheck(flat);
  const bad = [];
  for (const [file, page, what] of [[normal, 2, 'normal Save, over the scan'], [flat, 1, 'flattened, blank page'], [flat, 2, 'flattened, over the scan']]) {
    const got = words(file, page);
    for (const w of expect[page - 1]) {
      const m = got.find((g) => g[0] === w[0] && g.slice(1).every((v, k) => Math.abs(v - w[k + 1]) <= 0.5));
      if (!m) bad.push(`${what}: "${w[0]}" layout ${JSON.stringify(w.slice(1).map((v) => +v.toFixed(2)))}, layer ${JSON.stringify(got.filter((g) => g[0] === w[0]).map((g) => g.slice(1)))}`);
    }
  }
  for (const [file, page, what] of [[normal, 2, 'normal Save, over the scan'], [flat, 1, 'flattened, blank page'], [flat, 2, 'flattened, over the scan']]) {
    const got = lineText(file, page);
    for (const [y, text] of Object.entries(lines[page - 1])) {
      const g = Object.entries(got).find(([gy]) => Math.abs(gy - y) <= 1)?.[1];
      if (g !== text) bad.push(`${what}: the line ${JSON.stringify(text)} reads ${JSON.stringify(g)}`);
    }
  }
  console.log(bad.join('\n') || 'every word where the layout puts it, every space written');
  assert(!bad.length, bad.length + ' word(s) out of place');
  assert(!t.errors().length, t.errors().join('\n'));
};
