// A flattened page keeps the page's own text searchable where it still
// shows: an invisible layer with every visible word of the source (letterhead
// text over a scan included), each from its first glyph's baseline start to
// its last glyph's end, through every matrix (a 45° line and a turned form
// keep their words where they were; character and word spacing and
// horizontal scaling don't stretch a word's end); a caption the source
// already hides under its own white fill isn't carried, an exact overprint
// is carried once, the same word at two places twice. Hooks get those words
// (with quads in the page's PDF space) as sourceText on flattened pages.
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, gsRender, py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// each word's baseline ends on page n (pdfminer's characters: the first one's
// origin, the last one's end), in content order: [text, sx, sy, ex, ey];
// words end at a space, or at a gap over `gap` em (the source's are spaces;
// the flattened layer has none, its letters touch)
const words = (pdf, n, gap) => py(`import sys,json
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
  if c.get_text().isspace() or (w and ((s[0]-w[3])**2+(s[1]-w[4])**2)**0.5>float(sys.argv[3])*c.size):
    if w: out.append(w)
    w=None
    if c.get_text().isspace(): continue
  if w: w[0]+=c.get_text(); w[3],w[4]=e
  else: w=[c.get_text(),s[0],s[1],e[0],e[1]]
if w: out.append(w)
print(json.dumps([[x[0]]+[round(v,2) for v in x[1:]] for x in out]))`, pdf, String(n), String(gap));

export default async ({ launch, OUT }) => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const res = (extra = {}) => d.context.obj({ Font: { F: font.ref }, ...extra });
  const page = (content, extra) => {
    const p = d.addPage([612, 792]);
    p.node.set(PDFName.of('Resources'), res(extra));
    p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(content)));
  };
  // 1. a scan with a vector letterhead over it
  writeFileSync(TMP + 'p157_scan.pdf', await (async () => {
    const r = await PDFDocument.create(), f = await r.embedFont(StandardFonts.Helvetica), q = r.addPage([612, 792]);
    q.drawText('SCANNED BODY TEXT', { x: 72, y: 600, size: 16, font: f });
    return r.save();
  })());
  const scan = await d.embedPng(readFileSync(gsRender(TMP + 'p157_scan.pdf', 1, 100, TMP + 'p157_scan.png')));
  page('q 612 0 0 792 0 0 cm /S Do Q BT /F 18 Tf 72 745 Td (VECTORLETTERHEAD) Tj ET', { XObject: { S: scan.ref } });
  // 2. a 45° line, and a word in a form with a turned matrix
  const form = d.context.register(d.context.flateStream('BT /F 18 Tf 100 300 Td (FORM MATRIX WORD) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792], Matrix: [0.8, 0.2, -0.2, 0.8, 40, 30], Resources: res() }));
  page('BT /F 20 Tf 0.7071 0.7071 -0.7071 0.7071 180 400 Tm (ROTATED WORDS TWO) Tj ET /Fm Do', { XObject: { Fm: form } });
  // 3. horizontal scaling, character and word spacing
  page('BT /F 18 Tf 65 Tz 6 Tc 6 Tw 72 600 Td (SPACED LINE HERE) Tj ET');
  // 4. a caption under the source's own white fill; an exact overprint; a word at two places
  page('BT /F 18 Tf 72 700 Td (HIDDENCAPTION) Tj ET 1 g 60 690 250 30 re f 0 g BT /F 18 Tf 72 600 Td (DUPLICATE WORD) Tj ET BT /F 18 Tf 72 600 Td (DUPLICATE WORD) Tj ET BT /F 18 Tf 72 500 Td (TWICEWORD) Tj ET BT /F 18 Tf 300 500 Td (TWICEWORD) Tj ET');
  const src = TMP + 'p157_source.pdf';
  writeFileSync(src, await d.save());

  const t = await launch(src);
  await t.eval(async () => {
    const { registerPageExportHook } = await import('./js/exporter.js');
    window.seen = [];
    window.__unhook = registerPageExportHook(({ sourceText, sourceTextKept }) => window.seen.push({ kept: sourceTextKept, words: sourceText?.map((w) => [w.text, w.quad[0].map(Math.round)]) ?? null }));
  });
  const out = OUT + 'p157_flat.pdf';
  await t.save(out, true);
  qpdfCheck(out);
  const seen = await t.eval(() => window.seen);
  const pj = await t.eval(async (b64) => {
    const { openPdf } = await import('./js/pdfengine.js');
    const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const o = [];
    for (let n = 1; n <= pdf.numPages; n++) o.push((await (await pdf.getPage(n)).getTextContent()).items.map((i) => i.str).filter((x) => x.trim()));
    return o;
  }, readFileSync(out).toString('base64'));
  await t.eval(() => window.__unhook());
  console.log(JSON.stringify(pj));
  // 1. the letterhead over the scan is searchable
  assert(pj[0].includes('VECTORLETTERHEAD'), 'page 1: the letterhead over the scan was not carried: ' + JSON.stringify(pj[0]));
  // 2, 3. every word from where to where the source has it (within 1 pt)
  for (const n of [2, 3]) {
    const a = words(src, n, 3), b = words(out, n, 0.15);
    console.log('page', n, JSON.stringify(a), JSON.stringify(b));
    assert(a.length === b.length, `page ${n}: words ${JSON.stringify(a.map((x) => x[0]))} became ${JSON.stringify(b.map((x) => x[0]))}`);
    for (const w of a) {
      const m = b.find((x) => x[0] === w[0] && x.slice(1).every((v, k) => Math.abs(v - w[k + 1]) <= 1));
      assert(m, `page ${n}: "${w[0]}" moved: source ${JSON.stringify(w)}, flattened ${JSON.stringify(b.filter((x) => x[0] === w[0]))}`);
    }
  }
  // 4. the hidden caption isn't carried, the overprint once, the two places twice
  const p4 = pj[3].join(' ');
  assert(!p4.includes('HIDDENCAPTION'), 'page 4: a caption the source hides was carried');
  assert((p4.match(/DUPLICATE/g) || []).length === 1, 'page 4: the exact overprint: ' + p4);
  assert((p4.match(/TWICEWORD/g) || []).length === 2, 'page 4: a word at two places: ' + p4);
  // hooks get the words of each flattened page
  console.log('hook', JSON.stringify(seen));
  assert(seen.length === 4 && seen.every((s) => s.kept === false && Array.isArray(s.words)), 'hook calls: ' + JSON.stringify(seen));
  assert(seen[0].words.some((w) => w[0] === 'VECTORLETTERHEAD' && Math.abs(w[1][0] - 72) < 1 && Math.abs(w[1][1] - 745) < 1), 'sourceText of page 1: ' + JSON.stringify(seen[0].words));
  assert(!t.errors().length, t.errors().join('\n'));
};
