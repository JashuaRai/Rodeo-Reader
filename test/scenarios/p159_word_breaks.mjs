// Typed text over a scan (a picture with an invisible layer, normal Save and
// flattened) reads with its word breaks in every extractor: words split
// across style runs of other sizes, a space run of its own, several spaces,
// a 30° line, and two objects on one baseline (columns; right-aligned
// numbers, two words 2 pt apart, a 36 pt word with an 8 pt one 2.5 pt
// after it), which get a space between them too. Poppler ignores space
// glyphs and breaks words by their gap alone, over about 0.2 of the larger
// size: the layer widens a narrower gap (a 22 pt word, then a 14 pt space;
// 36 pt End, a space, 8 pt I: the wide word gives what the narrow one
// can't), across objects too, and a small overlap like a small gap (Dear
// team, 0.45 pt over each other). The words go in reading order, whatever
// order the objects were made in (now, then Pay left of it), and on a
// flattened page a typed word goes beside the nearest printed word on its
// baseline: in its phrase before the printed line below, each in its own
// blank of a printed line (Pay John before Friday please), with the right
// column's line it starts, not the left's. On a vector page (typed text is
// real text) a normal Save writes date, typed before Due left of it, as
// Due date.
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
  const s = await PDFDocument.create(), sf = await s.embedFont(StandardFonts.Helvetica);
  const scan = await s.embedPng(readFileSync(gsRender(raw, 1, 144, TMP + 'p159_scan.png')));
  s.addPage([500, 500]).drawImage(scan, { x: 0, y: 0, width: 500, height: 500 });
  // page 2: printed text on the scan, Printed and below it Footnote
  const p2 = s.addPage([500, 500]);
  p2.drawImage(scan, { x: 0, y: 0, width: 500, height: 500 });
  p2.drawText('Printed', { x: 20, y: 465, font: sf, size: 14 });
  p2.drawText('Footnote', { x: 20, y: 445, font: sf, size: 14 });
  const printedEnd = 20 + sf.widthOfTextAtSize('Printed', 14), sw = (t) => sf.widthOfTextAtSize(t, 14);
  // page 3: a printed line with blanks (Pay, before, please, 4 pt after
  // where John and Friday are typed), a printed line below
  const p3 = s.addPage([500, 500]);
  p3.drawImage(scan, { x: 0, y: 0, width: 500, height: 500 });
  const blanks = [];
  let pen = 35;
  for (const [word, typed] of [['Pay', false], ['John', true], ['before', false], ['Friday', true], ['please', false]]) {
    if (typed) blanks.push([word, pen]);
    else p3.drawText(word, { x: pen, y: 425, font: sf, size: 14 });
    pen += sw(word) + 4;
  }
  p3.drawText('Retain this receipt', { x: 35, y: 380, font: sf, size: 14 });
  // page 4: two printed columns; Urgent typed 4 pt before the right
  // column's response needed, on the left column's Left beta baseline
  const p4 = s.addPage([500, 500]);
  p4.drawImage(scan, { x: 0, y: 0, width: 500, height: 500 });
  for (const [x, lines] of [[35, ['Left alpha', 'Left beta', 'Left gamma']], [250, ['Right alpha', 'response needed', 'Right gamma']]]) lines.forEach((t, i) => p4.drawText(t, { x, y: 435 - i * 19, font: sf, size: 14 }));
  const urgent = 246 - sw('Urgent');
  // page 5: a vector page (typed text real text, normal Save too): date
  // typed first, then Due a space before it
  const p5 = s.addPage([500, 500]);
  p5.drawText('Vector page', { x: 35, y: 60, font: sf, size: 14 });
  const dueX = 100 - sw(' ') - sw('Due');
  const src = TMP + 'p159_source.pdf';
  writeFileSync(src, await s.save());
  const t = await launch(src);
  await t.eval(async ([printedEnd, blanks, urgent, dueX]) => {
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
    // two objects on one baseline, the right one made first (now, then Pay
    // 1.6 pt to its left); two whose advances overlap by 0.45 pt
    beside(20, 152, [['Pay', r]], 1.6, [['now', r]]);
    pg.objects.push(pg.objects.splice(-2, 1)[0]);
    beside(300, 262, [['Dear', r]], -0.45, [['team', r]]);
    // page 2: typed total 1 pt after the printed Printed, on its baseline
    // (a typed word at x on PDF baseline y of page n)
    const put = (n, text, x, y) => {
      const q = window.__ls.doc.pages[n];
      const o = withBox({ ...newTextObject(x, 20, r), lines: [{ dx: 0, runs: [{ text, style: r }] }] });
      o.y += (q.height - y) - layoutText(o).lines[0].baseline;
      q.objects.push(withBox(o));
    };
    put(1, 'total', printedEnd + 1, 465);
    for (const [word, x] of blanks) put(2, word, x, 425);
    put(3, 'Urgent', urgent, 416);
    put(4, 'date', 100, 300);
    put(4, 'Due', dueX, 300);
  }, [printedEnd, blanks, urgent, dueX]);
  await t.idle();
  // (mixed sizes and the angled line: not in Poppler's default and -layout
  // modes, which split text of other sizes into other blocks, a real font's
  // too)
  const upright = ['Annual budget review today', 'budget again', 'Tab stop', 'ColumnOne ColumnTwo', '980 24.50', 'Due date', 'Pay now', 'Dear team'];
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
    // pages 2-4 flattened: a typed word with the printed words beside it,
    // in their phrase (before the printed line below on page 2; each typed
    // word in its own blank on page 3; on page 4 with the right column's
    // line, not the left's); page 5, a vector page, in both outputs: date
    // typed before Due reads Due date
    for (const [n, phrase, lineOnly] of [[2, 'Printed total Footnote', 'Printed total'], [3, 'Pay John before Friday please', 'Pay John before Friday please'], [4, 'Urgent response needed', 'Urgent response needed'], [5, 'Due date', 'Due date']]) {
      if (n < 5 && !fl) continue;
      const page = {
        'pdftotext -raw': flat(execFileSync('pdftotext', ['-raw', '-f', String(n), '-l', String(n), out, '-']).toString()),
        pdfminer: py(`import sys,json
from pdfminer.high_level import extract_text
print(json.dumps(extract_text(sys.argv[1],page_numbers=[int(sys.argv[2])-1])))`, out, String(n)).split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()),
        'pdf.js': flat(await t.eval(async ([b64, n]) => {
          const { openPdf } = await import('./js/pdfengine.js');
          const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
          const items = (await (await pdf.getPage(n)).getTextContent()).items;
          await pdf.loadingTask.destroy();
          return items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('');
        }, [readFileSync(out).toString('base64'), n])),
        PDFKit: flat(pdfkitCheck(out).pages[n - 1].text),
      };
      console.log(name, 'page', n, JSON.stringify(page));
      for (const [reader, text] of Object.entries(page)) {
        const ok = Array.isArray(text) ? text.includes(lineOnly) : text.includes(phrase);
        if (!ok) bad.push(`${name} page ${n}, ${reader}: not "${Array.isArray(text) ? lineOnly : phrase}"`);
      }
    }
  }
  console.log(bad.join('\n') || 'every phrase with its spaces, in every reader');
  assert(!bad.length, bad.length + ' phrase(s) misread');
  assert(!t.errors().length, t.errors().join('\n'));
};
