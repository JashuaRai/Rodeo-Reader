// Typed text over a scan (a picture with an invisible layer, normal Save and
// flattened) reads with its word breaks in every extractor: words split
// across style runs of other sizes, a space run of its own, several spaces,
// a 30° line, and two objects on one baseline (columns; right-aligned
// numbers, two words 2 pt apart, a 36 pt word with an 8 pt one 2.5 pt
// after it), which get a space between them too. Poppler ignores space
// glyphs and breaks words by their gap alone, over about 0.2 of the larger
// size: the layer widens a narrower gap (a 22 pt word, then a 14 pt space;
// 36 pt End, a space, 8 pt I: the wide word gives what the narrow one
// can't), across objects too.
// pdftotext (default, -raw, -layout), pdfminer, pdf.js and PDFKit; the 30°
// line in Poppler's -raw order only (its other modes split angled text into
// pieces, a real font's too).
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { gsRender, py, qpdfCheck } from '../pdfcheck.mjs';
import { pdfkitCheck } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const flat = (s) => s.replace(/\s+/g, ' ');

export default async ({ launch, OUT }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  d.addPage([500, 500]).drawText('Scan proof', { x: 20, y: 20, font: f, size: 12 });
  const raw = TMP + 'p159_scan.pdf';
  writeFileSync(raw, await d.save());
  const s = await PDFDocument.create();
  s.addPage([500, 500]).drawImage(await s.embedPng(readFileSync(gsRender(raw, 1, 144, TMP + 'p159_scan.png'))), { x: 0, y: 0, width: 500, height: 500 });
  const src = TMP + 'p159_source.pdf';
  writeFileSync(src, await s.save());
  const t = await launch(src);
  await t.eval(async () => {
    const { familyStyle } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { withBox, layoutText } = await import('./js/render.js');
    const r = { ...familyStyle('Helvetica'), size: 14, color: '#000000' };
    const b = { ...r, bold: true }, i = { ...r, italic: true }, z = { ...i, size: 22 };
    const pg = window.__ls.doc.pages[0];
    const add = (x, y, runs, extra = {}) => pg.objects.push(withBox({ ...newTextObject(x, y, r), ...extra, lines: [{ dx: 0, runs: runs.map(([text, style]) => ({ text, style })) }] }));
    add(20, 25, [['Annual  ', r], ['budget ', b], ['review', z], ['   ', i], ['today', r]]);
    add(20, 75, [['bud', r], ['get', z], [' ', b], ['again', i]]);
    add(20, 125, [['Tab', r], ['    ', i], ['stop', b]]);
    add(45, 180, [['ColumnOne', r]]);
    add(320, 180, [['ColumnTwo', r]]);
    add(120, 230, [['980', r]], { align: 'right' });
    add(350, 230, [['24.50', r]], { align: 'right' });
    add(20, 300, [['Rotate ', r], ['this', b], [' and', z], [' that', i]], { rot: 30 });
    // a 36 pt word, a space, an 8 pt one (in one object); two objects on one
    // baseline close together: 36 pt then 8 pt 2.5 pt later, 14 pt 2 pt apart
    const sm = { ...i, size: 8 }, lg = { ...b, size: 36 };
    add(20, 350, [['End', lg], [' ', sm], ['I', sm]]);
    const beside = (x, y, runs, gap, next) => {
      add(x, y, runs);
      const l1 = layoutText(pg.objects.at(-1)).lines[0];
      add(l1.x + l1.width + gap, y, next);
      const o = pg.objects.at(-1), l2 = layoutText(o).lines[0];
      o.y += l1.baseline - l2.baseline;
      Object.assign(o, withBox(o));
    };
    beside(20, 400, [['Invoice', lg]], 2.5, [['total', sm]]);
    beside(20, 455, [['Due', r]], 2, [['date', r]]);
  });
  await t.idle();
  // (mixed sizes and the angled line: not in Poppler's default and -layout
  // modes, which split text of other sizes into other blocks, a real font's
  // too)
  const upright = ['Annual budget review today', 'budget again', 'Tab stop', 'ColumnOne ColumnTwo', '980 24.50', 'Due date'];
  const all = [...upright, 'Rotate this and that', 'End I', 'Invoice total'];
  const bad = [];
  for (const [name, fl] of [['normal', false], ['flat', true]]) {
    const out = OUT + `p159_${name}.pdf`;
    await t.save(out, fl);
    qpdfCheck(out);
    const texts = {
      'pdftotext': flat(execFileSync('pdftotext', [out, '-']).toString()),
      'pdftotext -raw': flat(execFileSync('pdftotext', ['-raw', out, '-']).toString()),
      'pdftotext -layout': flat(execFileSync('pdftotext', ['-layout', out, '-']).toString()),
      // (pdfminer by lines, a phrase a whole line: two objects on one baseline make one)
      pdfminer: py(`import sys,json
from pdfminer.high_level import extract_text
print(json.dumps(extract_text(sys.argv[1])))`, out).split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()),
      'pdf.js': flat(await t.eval(async (b64) => {
        const { openPdf } = await import('./js/pdfengine.js');
        const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
        const items = (await (await pdf.getPage(1)).getTextContent()).items;
        await pdf.loadingTask.destroy();
        return items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('');
      }, readFileSync(out).toString('base64'))),
      PDFKit: flat(pdfkitCheck(out).pages[0].text),
    };
    console.log(name, JSON.stringify(texts));
    for (const [reader, text] of Object.entries(texts)) {
      for (const p of /raw|miner|pdf\.js|PDFKit/.test(reader) ? all : upright) {
        // (PDFKit orders an angled line's words among the other lines: its
        // words whole and in order)
        const ok = reader === 'PDFKit' && p.startsWith('Rotate') ? / Rotate( .*)? this( .*)? and( .*)? that( |$)/.test(' ' + text) : text.includes(p);
        if (!ok) bad.push(`${name}, ${reader}: no "${p}"`);
      }
    }
  }
  console.log(bad.join('\n') || 'every phrase with its spaces, in every reader');
  assert(!bad.length, bad.length + ' phrase(s) misread');
  assert(!t.errors().length, t.errors().join('\n'));
};
