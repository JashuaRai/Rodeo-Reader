// Every edited string copies back as typed, whichever way it was saved (real
// text, or a picture with its invisible text layer): the strings of p132 and
// p135, decomposed accents, Devanagari with conjuncts, Arabic, Hebrew, and
// emoji with skin-tone modifiers and joiners, through pdftotext, pdfplumber
// and PDFKit.
import { execFileSync } from 'node:child_process';
import { qpdfCheck, py } from '../pdfcheck.mjs';
import { textBounds, pdfkitCheck } from '../realtext.mjs';
import { SPECS, addObjects } from './p132_realtext_styles.mjs';
import { CASES } from './p135_realtext_shaping.mjs';
import { visualOrder } from '../../renderer/js/glyphless.js';
const assert = (c, m) => { if (!c) throw new Error(m); };
const MORE = [
  { text: 'Decomposed café naïve', fam: 'Helvetica' },
  { text: 'Devanagari कर्म धर्म', fam: 'Helvetica' },
  { text: 'Arabic مرحبا بكم', fam: 'Arial' },
  { text: 'Hebrew שלום עולם', fam: 'Arial' },
  { text: 'Emoji 👍🏽 👨‍👩‍👧 done', fam: 'Helvetica' },
];
// (bidi controls, typed or added by the extractor, are formatting, not text)
const squash = (s) => s.normalize('NFC').replace(/[\s\p{Bidi_Control}]+/gu, '');
const words = (s) => s.normalize('NFC').replace(/\p{Bidi_Control}/gu, '').split(/\s+/).filter(Boolean);
// every typed word intact, and nothing else (extractors join some words)
const sameWords = (got, typed) => squash(got).length === squash(typed).length && words(typed).every((w) => squash(got).includes(w));
// Right-to-left text is on the page in visual order, as PDF text is.
// pdftotext and PDFKit apply bidi: every word comes back as typed, but a
// mostly right-to-left line reads as a right-to-left paragraph, so the words
// may come in that order. pdfplumber (pdfminer) has no bidi: visual order.
const RTL = /[\p{Script=Hebrew}\p{Script=Arabic}]/u;

export default async ({ launch, OUT }) => {
  const all = [...SPECS.filter((s) => !s.rot), ...CASES, ...MORE];
  const t = await launch('test/fixtures/word_letter.pdf');
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle();
  // two blank pages' worth
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle();
  await addObjects(t, all.slice(0, 15), 1, 40, 48);
  await addObjects(t, all.slice(15), 2, 40, 48);
  await t.idle();
  const out = OUT + 'p149_unicode.pdf';
  await t.save(out);
  qpdfCheck(out);
  const kit = pdfkitCheck(out);
  const fails = [];
  for (const [pi, list] of [[1, all.slice(0, 15)], [2, all.slice(15)]]) {
    const bounds = await textBounds(t, pi);
    const plumb = py(`import sys,json,pdfplumber
with pdfplumber.open(sys.argv[1]) as q:
  p=q.pages[int(sys.argv[2])]
  print(json.dumps([p.within_bbox((max(0,r['x']),max(0,r['y']),min(p.width,r['x']+r['w']),min(p.height,r['y']+r['h']))).extract_text() or '' for r in json.loads(sys.argv[3])]))`, out, String(pi), JSON.stringify(bounds));
    list.forEach((s, k) => {
      const r = bounds[k];
      const pt = execFileSync('pdftotext', ['-f', String(pi + 1), '-l', String(pi + 1), '-x', String(Math.max(0, Math.floor(r.x))), '-y', String(Math.max(0, Math.floor(r.y))), '-W', String(Math.ceil(r.w)), '-H', String(Math.ceil(r.h)), '-r', '72', out, '-']).toString();
      const rtl = RTL.test(s.text) && !/\p{Bidi_Control}/u.test(s.text);
      const kitLine = kit.pages[pi].text.split('\n').find((l) => (rtl ? sameWords(l, s.text) : squash(l).includes(squash(s.text)))) ?? '(not in page text)';
      const ok = (got) => (sameWords(got, s.text) ? 'same words' : got);
      const checks = rtl
        ? [['pdftotext', ok(pt), 'same words'], ['pdfkit', ok(kitLine), 'same words'], ['pdfplumber', squash(plumb[k]), squash(visualOrder(s.text))]]
        : [['pdftotext', squash(pt), squash(s.text)], ['pdfkit', squash(kitLine).includes(squash(s.text)) ? squash(s.text) : kitLine, squash(s.text)], ['pdfplumber', squash(plumb[k]), squash(s.text)]];
      for (const [tool, got, want] of checks) if (got !== want) fails.push(`${tool}: "${s.text}" -> "${got}" (want "${want}")`);
    });
  }
  console.log(fails.join('\n'));
  assert(!fails.length, fails.length + ' extraction(s) differ');
};
