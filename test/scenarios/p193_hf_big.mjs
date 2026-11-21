// Header & Footer on a 961-page document: applying a set takes under 1 s,
// renders no page that isn't on screen, and is one undo step (undo takes the
// set away). Remove Page Numbers on a big packet is p203. (Synthetic: built
// here with pdf-lib.)
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const BUDGET_MS = 1000;

export default async ({ launch }) => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 961; i++) {
    const p = pdf.addPage(i % 50 === 7 ? [612, 1008] : [612, 792]);
    p.drawText(`Body text of page ${i + 1}`, { x: 72, y: p.getHeight() - 100, size: 12, font });
  }
  const file = TMP + 'p193_961.pdf';
  writeFileSync(file, await pdf.save());
  const t = await launch(file, { timeout: 300000 });
  await t.idle(1000);
  const before = await t.eval(() => [...window.__ls.views.values()].filter((v) => v.renderedScale).map((v) => v.page.id));
  const res = await t.eval(async () => {
    const f = window.__ls.features, renders = [];
    // count page renders from here on
    for (const v of window.__ls.views.values()) {
      const orig = v.ensureRendered.bind(v);
      v.ensureRendered = (...a) => (renders.push(v.page.id), orig(...a));
    }
    const { ms } = await f.pagenumbers.applySet({ slots: { bc: 'Page {page} of {total}', br: '{page}' }, prefix: 'X ', pad: 6 });
    const objs = window.__ls.doc.pages.reduce((n, p) => n + p.objects.length, 0);
    return { ms, objs, renders: [...new Set(renders)] };
  });
  await t.idle(500);
  const after = await t.eval(() => ({ rendered: [...window.__ls.views.values()].filter((v) => v.renderedScale).length, views: window.__ls.views.size }));
  console.log('apply 961 pages', Math.round(res.ms), 'ms;', res.objs, 'objects; pages rendered during apply', res.renders.length, '; rendered views after', after);
  assert(res.objs === 961 * 2, 'objects: ' + res.objs);
  assert(res.ms < BUDGET_MS, `apply took ${Math.round(res.ms)} ms (budget ${BUDGET_MS})`);
  const onScreen = new Set(before);
  assert(res.renders.every((id) => onScreen.has(id)) && after.rendered <= Math.max(before.length, 8), 'pages off screen were rendered: ' + JSON.stringify({ renders: res.renders.length, before: before.length, after }));
  const last = await t.eval(() => window.__ls.doc.pages[960].objects.map((o) => o.lines[0].runs[0].text).join('|'));
  assert(last === 'Page X 000961 of 961|X 000961', 'last page: ' + last);
  // one undo step
  const u0 = Date.now();
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  const undoMs = Date.now() - u0;
  assert(await t.eval(() => window.__ls.doc.pages.every((p) => !p.objects.length)), 'undo');
  console.log('undo', undoMs, 'ms (incl. idle wait)');
  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p193 ok');
};
