// A label printed twice in one place (a double strike) is one hit in Find (hands-on review: 87
// extra hits for labels in double-struck bold): offset sideways, also up, three times, the copy
// going on into its value, the whole line, on a turned page; in the session, with Recognize Text
// run on the page, and in the saved file reopened. Words that are there twice stay two: side by
// side, one line apart, typed over the print by the user. Fails on ec6985c.
import { execFileSync } from 'node:child_process';
import { findCount } from './lib_find.mjs';
import { TMP } from '../tmp.mjs';
const PY = new URL('../.venv/bin/python', import.meta.url).pathname;
const MAKE = `
import sys
from reportlab.pdfgen import canvas
c=canvas.Canvas(sys.argv[1],pagesize=(612,792))
for rot in (0,90):
    if rot: c.setPageRotation(90); c.translate(0,-110)
    c.setFont('Helvetica',11)
    def at(x,y,s): c.drawString(x,y,s)
    at(48,700,'Room:'); at(48.26,700,'Room:'); at(82,700,'2718')
    at(48,670,'Visit:'); at(48.36,670.08,'Visit: 2026-02-14')
    at(48,640,'Status: steady today'); at(48.3,640,'Status:')
    at(48,610,'Reviewer:'); at(48.2,610,'Reviewer:'); at(48.4,610,'Reviewer:'); at(110,610,'Avery')
    at(48,580,'Unit and Wing: east'); at(48+c.stringWidth('Unit and ','Helvetica',11)+.3,580,'Wing: east')
    at(48,550,'Pulse Pulse 72'); at(48,520,'Diet'); at(48,509,'Diet')
    at(48,480,'Same Same'); at(48.3,480,'Same Same')
    c.showPage()
c.save()`;
const WANT = { 'Room:': 1, 'Room: 2718': 1, 'Visit:': 1, 'Visit: 2026-02-14': 1, 'Status:': 1, 'Status: steady': 1, 'Reviewer:': 1, 'Reviewer: Avery': 1, 'Wing:': 1, 'Unit and Wing: east': 1, Pulse: 2, Diet: 2, Same: 2 };
export default async ({ launch, OUT }) => {
  const file = TMP + 'p442.pdf', fails = [];
  execFileSync(PY, ['-I', '-c', MAKE, file]);
  const counts = async (t) => { const o = {}; for (const q of Object.keys(WANT)) { await findCount(t, q); o[q] = await t.eval((q) => [0, 1].map((p) => window.__ls.search.countPages(q).find(([i]) => i === p)?.[1] || 0), q); } return o; };
  const check = (what, got, want = WANT) => { const bad = Object.keys(want).filter((q) => got[q].some((v) => v !== want[q])); console.log(`${bad.length ? 'BAD ' : 'ok  '} ${what}: ${JSON.stringify(bad.map((q) => [q, got[q], want[q]]))}`); if (bad.length) fails.push(what + ': ' + bad); };
  const t = await launch(file);
  check('as opened', await counts(t));
  // the highlight of the one hit is on the label
  await findCount(t, 'Room:');
  const q = await t.eval(async () => (await window.__ls.search.geometry(0))[0].quads);
  const b = q.flat(), x0 = Math.min(b[0], b[6]), y0 = Math.min(b[1], b[3]);
  console.log('quads', JSON.stringify(q.map((v) => v.map((n) => +n.toFixed(1)))));
  if (Math.abs(x0 - 48) > 1.5 || Math.abs(y0 - 82) > 4) fails.push('its highlight: ' + JSON.stringify(q));
  await t.eval(async () => { const j = window.__lsOcr.start(window.__ls.doc.pages); await j.promise; });
  check('recognized', await counts(t));
  const out = OUT + 'p442.pdf';
  await t.eval((f) => window.__ls.writeDoc(f), out);
  await t.close();
  const u = await launch(out);
  check('saved, reopened', await counts(u));
  await u.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p442 ok');
};
