// A saved form's characters by the order its glyphs were written, and the soft hyphen in an
// edited paragraph (post/kept-layer review r8, majors 1 to 3). Each fails on 79da5f2.
// 1. "is" twice in one printed line: recognizing the page moves neither highlight, and the
//    second stays selected.
// 2. Two typed boxes on one baseline, touching (pdf.js reads them as one item), and a third
//    with the second's text: on a recognized page `fee` is highlighted on its own word, and
//    stays selected when its box moves, through Undo and Redo.
// 3. A paragraph whose line ends in a soft hyphen, edited before it: `inspection` and
//    `inspec-tion` are each found once in the session and in the normal Save and Export
//    Flattened reopened; the editor keeps the word one (no space after the soft hyphen), and
//    the saved text has no hyphen inside a line.
import { execFileSync } from 'node:child_process';

export default async ({ launch, OUT }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${got}`); if (!ok) fails.push(`${what}: ${got}`); };
  const settle = (t) => t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.done && s.last.done; }, null, { timeout: 45000, polling: 40 }).then(() => t.idle(300));
  const find = async (t, q) => {
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query === q && s.done && s.last.done; }, q, { timeout: 45000, polling: 40 });
  };
  const rects = (t) => t.eval(async () => (await window.__ls.search.geometry(0)).map((g) => { const q = g.quads[0]; return [q[0], q[1], q[4], q[5]].map((v) => Math.round(v * 10) / 10); }));
  const sel = (t) => t.eval(async () => {
    const a = window.__ls, c = a.search.state().cur, j = a.search.list().filter(([p]) => p === c.page).findIndex(([, s]) => s === c.s), q = (await a.search.geometry(c.page))[j].quads[0];
    return { k: c.k, r: [q[0], q[1], q[4], q[5]].map((v) => Math.round(v * 10) / 10) };
  });
  const near = (u, v) => u.every((x, i) => Math.abs(x - v[i]) <= 0.5);

  // 1.
  let t = await launch('test/fixtures/post_billing.pdf');
  await find(t, 'is');
  await t.eval(() => window.__ls.search.step(1));
  await t.idle(200);
  const r0 = await rects(t), s0 = await sel(t);
  await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
  await settle(t);
  const r1 = await rects(t), s1 = await sel(t);
  check('"is" twice: both highlights where they were', r0.length === 2 && r1.length === 2 && r0.every((r, i) => near(r, r1[i])), JSON.stringify({ r0, r1 }));
  check('"is" twice: the second still selected', s0.k === 2 && s1.k === 2 && near(s0.r, s1.r), JSON.stringify({ s0, s1 }));
  await t.close();

  // 2.
  t = await launch('test/fixtures/post_fresh_clean.pdf');
  await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
  const add = async (x, y, text) => { await t.tool('addtext'); await t.click(0, x, y); await t.win.keyboard.insertText(text); await t.key('Escape'); await t.idle(150); };
  await add(120, 430, 'TOTAL AMOUNT DUE:');
  const next = await t.eval(async () => { const { layoutText } = await import('./js/render.js'); const o = window.__ls.doc.pages[0].objects[0], l = layoutText(o).lines[0]; return l.x + l.runs[0].w + 4; });
  await add(next, 430, 'fee is included in this initial invoice');
  await add(320, 530, 'fee is included in this initial invoice');
  await find(t, 'fee');
  await settle(t);
  const fee = await t.eval(async () => { const { layoutText, textWidth } = await import('./js/render.js'); const o = window.__ls.doc.pages[0].objects[1], l = layoutText(o).lines[0]; return [l.x, l.x + textWidth('fee', l.runs[0].style)].map((v) => Math.round(v * 10) / 10); });
  const a0 = await sel(t);
  check('adjacent boxes: "fee" highlighted on its word', a0.k === 1 && Math.abs(a0.r[0] - fee[0]) < 0.5 && Math.abs(a0.r[2] - fee[1]) < 0.5, JSON.stringify({ a0, fee }));
  const c = await t.eval(() => { const o = window.__ls.doc.pages[0].objects[1]; return [o.x + o.w / 2, o.y + o.h / 2]; });
  await t.tool('move');
  await t.drag(0, [c, [c[0] - 40, c[1] - 35]]);
  await settle(t);
  const moved = [a0.r[0] - 40, a0.r[1] - 35, a0.r[2] - 40, a0.r[3] - 35];
  let a1 = await sel(t);
  check('adjacent boxes: moved, still selected', a1.k === 1 && near(a1.r, moved), JSON.stringify({ a1, moved }));
  for (const [cmd, want] of [['undo', a0.r], ['redo', moved]]) {
    await t.eval((c) => window.__ls.commands[c](), cmd);
    await settle(t);
    a1 = await sel(t);
    check(`adjacent boxes: ${cmd}`, near(a1.r, want), JSON.stringify({ a1, want }));
  }
  await t.close();

  // 3.
  t = await launch('test/fixtures/post_shy_paragraph.pdf');
  await t.tool('text');
  await t.click(0, 125, 76);
  const ed = await t.eval(() => [...document.querySelector('.text-editor').children].map((d) => d.textContent));
  check('soft hyphen: the editor keeps the word one', ed.some((x) => /inspec­tion/.test(x)), JSON.stringify(ed));
  await t.selectText('inspector');
  await t.win.keyboard.insertText('manager');
  await t.key('Escape');
  await t.idle(300);
  const counts = async () => { const out = {}; for (const q of ['inspection', 'inspec-tion']) out[q] = await t.eval((q) => window.__ls.search.countPages(q), q); return out; };
  await find(t, 'inspection');
  const live = await counts();
  check('soft hyphen: found in the session after the edit', JSON.stringify(live) === JSON.stringify({ inspection: [[0, 1]], 'inspec-tion': [[0, 1]] }), JSON.stringify(live));
  for (const flat of [false, true]) {
    const f = `${OUT}p358_shy_${flat ? 'flat' : 'save'}.pdf`;
    await t.save(f, flat);
    const text = execFileSync('pdftotext', ['-raw', f, '-'], { encoding: 'utf8' });
    check(`soft hyphen: no hyphen inside a line, ${flat ? 'Export Flattened' : 'Save'}`, !/inspec[­-]\S|inspec[­-] +tion/.test(text), JSON.stringify(text));
    await t.eval((f) => window.__ls.openPath(f), f);
    await t.win.waitForFunction((f) => window.__ls.doc?.path === f, f, { timeout: 30000 });
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 30000 });
    const saved = await counts();
    check(`soft hyphen: the same in ${flat ? 'Export Flattened' : 'Save'} reopened`, JSON.stringify(saved) === JSON.stringify(live), JSON.stringify(saved));
    await t.eval(() => window.__ls.commands.closeTab());
    await t.win.waitForFunction(() => window.__ls.tabs.length === 1, null, { timeout: 30000 });
  }
  await t.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p358 ok');
};
