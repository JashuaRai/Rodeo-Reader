// The selected hit survives edits around it (post/kept-layer review r6, major 1). On a
// recognized page with every kind of hit for "the", each twice on its line: a kept old
// layer (Redo can't replace it: the page has painted text), words only recognition reads,
// a painted label (the page's own text), and two typed boxes. For each kind, its last
// "the" on its line is selected; then each edit near it, its Undo and its Redo: the
// selection is on the same word after each (where a typed box moved, at its new place).
// Erasing the selected word itself hands the selection to the next hit.
// Edits: erase the next word on its line (splits the line's item), erase a word on
// another line, erase a word on another page, type beside its line, move and delete the
// other typed box, move its own typed box. Fails on 6256b4a.
import { findCount } from './lib_find.mjs';
import { recognize, typeAt } from './lib_session_saved.mjs';

export default async ({ launch }) => {
  const fails = [];
  let n = 0;
  const check = (what, ok, got) => { n++; if (!ok) (fails.push(`${what}: ${got}`), console.log(`BAD  ${what}: ${got}`)); };
  const t = await launch('test/fixtures/post_select.pdf');
  await t.eval(() => window.__lsGuides.set(false)); // (moves by exact deltas: i-edit2's guides would snap them, w6)
  if ((await recognize(t, [0, 1], true)) !== 2) fails.push('recognition');
  await typeAt(t, 0, { x: 320, y: 400 }, 'the note');
  await typeAt(t, 0, { x: 320, y: 460 }, 'the tag');
  const settle = async () => {
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.waitForFunction(() => window.__ls.search.state().done && window.__ls.search.state().last.done, null, { timeout: 30000, polling: 40 });
    await t.idle(300);
  };
  // the selected hit: its page and its highlight's centre; and every hit's, in list order
  const hits = () => t.eval(async () => {
    const a = window.__ls, out = [];
    for (let i = 0; i < a.doc.pages.length; i++) for (const g of await a.search.geometry(i)) {
      const q = g.quads[0];
      out.push({ page: i, c: [(q[0] + q[4]) / 2, (q[1] + q[5]) / 2] });
    }
    const c = a.search.state().cur, list = a.search.list();
    return { all: out, cur: c ? list.findIndex(([p, s]) => p === c.page && s === c.s) : -1 };
  });
  const near = (u, v) => u && v && u.page === v.page && Math.hypot(u.c[0] - v.c[0], u.c[1] - v.c[1]) < 1.5;
  const where = async () => { const h = await hits(); return h.all[h.cur]; };
  const select = async (target) => {
    for (let i = 0; i < 40; i++) {
      if (near(await where(), target)) return true;
      await t.eval(() => window.__ls.search.step(1));
      await t.idle(100);
    }
    return false;
  };
  const r = (b) => b.map(Math.round);
  // words to erase, by text and line (recognized words, and the page's own for the label)
  const wordAt = (page, text, y) => t.eval(async ([page, text, y]) => {
    const { findOwn } = await import('./js/ocrpage.js');
    const p = window.__ls.doc.pages[page];
    const ws = [...(p.ocr?.lines || []).flatMap((l) => l.words), ...(findOwn(p) || []).map((w) => { const xs = w.quad.map((q) => q[0]), ys = w.quad.map((q) => q[1]); return { text: w.text, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; })];
    const w = ws.find((w) => w.text === text && Math.abs(w.y + w.h / 2 - y) < 12);
    return w && [w.x - 1, w.y - 1, w.w + 2, w.h + 2];
  }, [page, text, y]);
  const erase = async (page, b) => {
    await t.tool('marquee');
    await t.drag(page, [[b[0], b[1]], [b[0] + b[2], b[1] + b[3]]]);
    await t.eval(() => window.__ls.eraseSelection());
    await t.idle(300);
  };
  const box = (text) => t.eval((text) => { const o = window.__ls.doc.pages[0].objects.find((o) => o.lines.some((l) => l.runs.some((r) => r.text.includes(text)))); return o && [o.x + o.w / 2, o.y + o.h / 2]; }, text);
  const move = async (text, d) => {
    const c = await box(text);
    await t.tool('move');
    await t.drag(0, [c, [c[0] + d[0], c[1] + d[1]]]);
    await t.idle(300);
  };
  const del = async (text) => {
    await t.eval((text) => { const a = window.__ls, p = a.doc.pages[0]; a.selectObject(p, p.objects.find((o) => o.lines.some((l) => l.runs.some((r) => r.text.includes(text))))); }, text);
    await t.eval(() => window.__ls.commands.delete());
    await t.idle(300);
  };

  await findCount(t, 'the');
  // the kinds: the last "the" of each line on page 1 (typed boxes: their one "the")
  const first = await hits();
  const KINDS = [
    { kind: 'painted label', y: 95, next: 'desk', other: ['sheet', 320] },
    { kind: 'kept layer', y: 195, next: 'form', other: ['sheet', 320] },
    { kind: 'recognized', y: 315, next: 'card', other: ['box', 200] },
    { kind: 'typed', y: 405, typed: 'note', otherBox: 'tag' },
  ];
  for (const k of KINDS) {
    const on = first.all.filter((h) => h.page === 0 && Math.abs(h.c[1] - k.y) < 12);
    if (!on.length) { fails.push(`${k.kind}: no hit on its line (${JSON.stringify(first.all.map((h) => r(h.c)))})`); continue; }
    k.target = on.sort((u, v) => u.c[0] - v.c[0]).at(-1);
    if (!k.typed && on.length < 2) fails.push(`${k.kind}: ${on.length} hit on its line, want two`);
  }
  console.log('hits', JSON.stringify(first.all.map((h) => [h.page, ...r(h.c)])));

  for (const k of KINDS.filter((k) => k.target)) {
    const edits = [];
    if (k.next) edits.push(['erase the next word on its line', async () => erase(0, await wordAt(0, k.next, k.target.c[1]))]);
    if (k.other) edits.push(['erase a word on another line', async () => erase(0, await wordAt(0, ...k.other))]);
    edits.push(['erase a word on another page', async () => erase(1, await wordAt(1, 'notice', 200))]);
    edits.push(['type beside its line', async () => typeAt(t, 0, { x: k.typed ? 420 : 470, y: k.target.c[1] }, 'extra')]);
    edits.push(['move the other typed box', async () => move(k.otherBox || 'tag', [30, 15])]);
    edits.push(['delete the other typed box', async () => del(k.otherBox || 'tag')]);
    if (k.typed) edits.push(['move its own typed box', async () => move(k.typed, [40, 20]), [40, 20]]);
    for (const [what, edit, d] of edits) {
      await settle();
      if (!(await select(k.target))) { fails.push(`${k.kind}: couldn't select its hit`); continue; }
      const moved = d ? { page: 0, c: [k.target.c[0] + d[0], k.target.c[1] + d[1]] } : k.target;
      await edit();
      await settle();
      check(`${k.kind}, ${what}`, near(await where(), moved), JSON.stringify({ want: r(moved.c), got: (await where())?.c.map(Math.round) }));
      await t.eval(() => window.__ls.commands.undo());
      await settle();
      check(`${k.kind}, ${what}, undone`, near(await where(), k.target), JSON.stringify({ want: r(k.target.c), got: (await where())?.c.map(Math.round) }));
      await t.eval(() => window.__ls.commands.redo());
      await settle();
      check(`${k.kind}, ${what}, redone`, near(await where(), moved), JSON.stringify({ want: r(moved.c), got: (await where())?.c.map(Math.round) }));
      await t.eval(() => window.__ls.commands.undo());
      await settle();
    }
    // its own word erased: the next hit, in list order
    if (!k.typed) {
      await settle();
      const before = await hits();
      if (!(await select(k.target))) continue;
      const at = (await hits()).cur, next = before.all[at + 1];
      // (the selected word's box: its highlight, a point inside it)
      const own = await t.eval(async () => {
        const a = window.__ls, c = a.search.state().cur, j = a.search.list().filter(([p]) => p === c.page).findIndex(([, s]) => s === c.s);
        const q = (await a.search.geometry(c.page))[j].quads[0], xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
        return [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) - Math.min(...xs) + 2, Math.max(...ys) - Math.min(...ys) + 2];
      });
      await erase(0, own);
      await settle();
      check(`${k.kind}, its own word erased: the next hit`, near(await where(), next), JSON.stringify({ want: next && r(next.c), got: (await where())?.c.map(Math.round) }));
      await t.eval(() => window.__ls.commands.undo());
      await settle();
    }
  }
  await t.close();
  console.log(`${n} checks, ${fails.length} failed`);
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p349 ok');
};
