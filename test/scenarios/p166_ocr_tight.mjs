// Recognized words where other ink is close (ocr_suite page 7, a ruled table; page 6,
// 7 pt print at 1.25 leading): a word erased inside its table cell goes, its cell's rules
// and the neighbouring cells' words stay; erasing only a rule under a word leaves the
// word; a word erased between tightly leaded lines goes, the words just above and below
// it stay. In page.ocr and in the saved text.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { addPatches } from '../pdfcheck.mjs';
const root = new URL('../..', import.meta.url).pathname;
const truth = JSON.parse(readFileSync(root + 'test/fixtures/ocr_suite_truth.json', 'utf8'));
const pdftext = (pdf, page) => execFileSync('pdftotext', ['-raw', '-f', String(page), '-l', String(page), pdf, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();

export default async ({ launch }) => {
  const t = await launch(root + 'test/fixtures/ocr_suite.pdf');
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[5], window.__ls.doc.pages[6]])).promise);
  // recognized words of page i near a truth box (centre within 3 pt)
  const near = (i, w) => t.eval(([i, w]) => (window.__ls.doc.pages[i].ocr?.lines || []).flatMap((l) => l.words).filter((x) => Math.abs(x.x + x.w / 2 - (w.x + w.w / 2)) < 3 && Math.abs(x.y + x.h / 2 - (w.y + w.h / 2)) < 3).map((x) => x.text), [i, w]);
  const tw = (i, text, k = 0) => truth[i].words.filter((w) => w.text === text)[k];
  // the table: "150.0" (row 1, Weight), its row and column neighbours, and "150.4" below it
  const cell = tw(6, '150.0'), right = tw(6, '-0.4'), below = tw(6, '150.4'), left = tw(6, '10/01/2026');
  for (const w of [cell, right, below, left]) if (!(await near(6, w)).includes(w.text)) throw new Error(`OCR did not read "${w.text}" (test setup)`);
  // the text as saved before any erase, to compare with after
  const out0 = `${TMP}p166_before.pdf`;
  await t.save(out0);
  // (the rules: 2 px at 200 dpi, rows every 22 pt from 103, columns at 72 200 300 400 500)
  const rowBelow = (w) => 103 + 22 * Math.ceil((w.y + w.h - 103) / 22);
  await addPatches(t, 6, [{ x: cell.x - 0.5, y: cell.y - 0.5, w: cell.w + 1, h: cell.h + 1 }]);
  const rb = rowBelow(below);
  await addPatches(t, 6, [{ x: below.x - 1, y: rb - 1, w: below.w + 2, h: 2.2 }]);
  // the small print: a word on a middle line, and the words above and below it there
  const lines = [...new Set(truth[5].words.map((w) => Math.round(w.y + w.h)))].sort((a, b) => a - b);
  const mid = truth[5].words.find((w) => w.text.length >= 4 && Math.round(w.y + w.h) === lines[6] && w.x > 100);
  const over = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w;
  const nb = truth[5].words.filter((w) => [lines[5], lines[7]].includes(Math.round(w.y + w.h)) && over(w, mid));
  if (!(await near(5, mid)).includes(mid.text)) throw new Error(`OCR did not read "${mid.text}" (test setup)`);
  const readNb = [];
  for (const w of nb) if ((await near(5, w)).includes(w.text)) readNb.push(w);
  if (!readNb.length) throw new Error('OCR read none of the words above and below (test setup)');
  await addPatches(t, 5, [{ x: mid.x - 0.3, y: mid.y - 0.3, w: mid.w + 0.6, h: mid.h + 0.6 }]);
  await t.idle(800);
  const res = {
    cell: (await near(6, cell)).includes(cell.text),
    right: (await near(6, right)).includes(right.text),
    left: (await near(6, left)).includes(left.text),
    belowRuleErased: (await near(6, below)).includes(below.text),
    mid: (await near(5, mid)).includes(mid.text),
    neighbours: (await Promise.all(readNb.map(async (w) => (await near(5, w)).includes(w.text)))).filter(Boolean).length,
  };
  console.log(`table: erased "${cell.text}" in page.ocr ${res.cell}, neighbours ${right.text} ${res.right} / ${left.text} ${res.left}; rule under "${below.text}" erased: word ${res.belowRuleErased}`);
  console.log(`7 pt print: erased "${mid.text}" in page.ocr ${res.mid}; words just above and below: ${res.neighbours} of ${readNb.length} kept`);
  if (res.cell) throw new Error('a word erased inside its table cell stayed');
  if (!res.right || !res.left) throw new Error('erasing a word removed a neighbouring cell\'s word');
  if (!res.belowRuleErased) throw new Error('erasing the rule under a word removed the word');
  if (res.mid) throw new Error('a word erased between tightly leaded lines stayed');
  if (res.neighbours !== readNb.length) throw new Error('erasing a word removed a word on the line above or below');
  const out = `${TMP}p166.pdf`;
  await t.save(out);
  const n = (tx, w) => tx.split(w).length - 1; // (occurrences in the page's text)
  const [a7, b7, a6, b6] = [pdftext(out0, 7), pdftext(out, 7), pdftext(out0, 6), pdftext(out, 6)];
  console.log(`saved, before -> after: page 7 "${cell.text}" ${n(a7, cell.text)} -> ${n(b7, cell.text)}, "${below.text}" ${n(a7, below.text)} -> ${n(b7, below.text)}; page 6 "${mid.text}" ${n(a6, mid.text)} -> ${n(b6, mid.text)}`);
  if (n(b7, cell.text) !== n(a7, cell.text) - 1 || n(b7, below.text) !== n(a7, below.text)) throw new Error('saved table text');
  if (n(b6, mid.text) !== n(a6, mid.text) - 1) throw new Error('saved small print: the erased word');
  for (const w of readNb) if (n(b6, w.text) !== n(a6, w.text)) throw new Error(`saved small print: "${w.text}" next to the erase`);
  if (t.errors().length) throw new Error(t.errors().join('\n'));
};
