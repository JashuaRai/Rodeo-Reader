// Typed text beside a recognized word (post/kept-layer review r5, outside the round; in
// the release too). On a recognized page the typed text is read through the saved form,
// in the saved file's reading order: `schedule today` is one phrase in the session as it
// is after Save and reopen, and the typed word's highlight sits on the typed word.
// Fails on d97680b (0 hits in the session, 1 reopened).
import { findCount } from './lib_find.mjs';

export default async ({ launch, OUT }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${got}`); if (!ok) fails.push(`${what}: ${got}`); };
  const t = await launch('test/fixtures/post_fresh_clean.pdf');
  await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
  await t.tool('addtext');
  await t.click(0, 410, 210);
  await t.type('today');
  await t.key('Escape');
  await t.idle(300);
  const box = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.find((o) => o.kind === 'text'); return o && [o.x, o.y, o.w, o.h]; });
  check('a text box typed', !!box, JSON.stringify(box));
  const live = {};
  for (const q of ['schedule today', 'today', 'shipping schedule today']) {
    live[q] = await findCount(t, q);
    check(`"${q}" in the session`, live[q] === 1, `${live[q]} hits`);
  }
  await findCount(t, 'today');
  const c = await t.eval(() => { const q = window.__ls.search.quads(0)[0]?.[0]; return q && [(q[0] + q[4]) / 2, (q[1] + q[5]) / 2]; });
  check('the typed word\'s highlight on the typed word', !!c && c[0] >= box[0] && c[0] <= box[0] + box[2] && c[1] >= box[1] && c[1] <= box[1] + box[3], JSON.stringify({ c, box }));
  const out = `${OUT}p343.pdf`;
  await t.save(out);
  await t.eval((f) => window.__ls.openPath(f), out);
  await t.win.waitForFunction((f) => window.__ls.doc?.path === f, out, { timeout: 30000 });
  await t.idle(300);
  for (const q of Object.keys(live)) {
    const n = await findCount(t, q);
    check(`"${q}" reopened`, n === live[q], `${n} hits`);
  }
  await t.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p343 ok');
};
