// The selected hit stays on its word through recognition (post/kept-layer review r7, older
// major 5; the release too). post_repeated_kinds.pdf: page 1 a scan with painted labels and
// an old invisible layer, "the" two and three times a line; page 2 vector lines; a typed box
// on page 1. For each kind of hit (painted label, old layer, vector, typed), its line's last
// "the" selected, then: recognize its page (Redo, as the page has an old layer), recognize
// another page, recognize its page again, erase a word elsewhere on page 1, Undo, Redo.
// After each, the selection is on the same word (its highlight and the first one each hold
// the other's centre: a word of an old layer is drawn on the recognized word it pairs
// with), never on another page. (Recognition itself is not in the edit history; an Undo
// past the edit a result was read on goes back to the page without it.) Fails on a15503a.
import { recognize, typeAt } from './lib_session_saved.mjs';

export default async ({ launch }) => {
  const fails = [];
  let n = 0;
  const check = (what, ok, got) => { n++; if (!ok) (fails.push(`${what}: ${got}`), console.log(`BAD  ${what}: ${got}`)); };
  const settle = async (t) => {
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.done && s.last.done; }, null, { timeout: 45000, polling: 40 });
    await t.idle(300);
  };
  const where = (t) => t.eval(async () => {
    const a = window.__ls, c = a.search.state().cur;
    if (!c) return null;
    const j = a.search.list().filter(([p]) => p === c.page).findIndex(([, s]) => s === c.s);
    const qs = (await a.search.geometry(c.page))[j]?.quads || [], xs = qs.flatMap((q) => [q[0], q[2], q[4], q[6]]), ys = qs.flatMap((q) => [q[1], q[3], q[5], q[7]]);
    return { page: c.page, b: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
  const holds = (b, [x, y]) => x >= b[0] - 2 && x <= b[2] + 2 && y >= b[1] - 2 && y <= b[3] + 2;
  const mid = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  const same = (u, v) => u && v && u.page === v.page && holds(u.b, mid(v.b)) && holds(v.b, mid(u.b));
  const r = (w) => w && { page: w.page, b: w.b.map(Math.round) };

  const KINDS = [
    { kind: 'painted label', page: 0, y: 70 },
    { kind: 'old invisible layer', page: 0, y: 150 },
    { kind: 'vector', page: 1, y: 70 },
    { kind: 'typed', page: 0, y: 400 },
  ];
  for (const k of KINDS) {
    const t = await launch('test/fixtures/post_repeated_kinds.pdf');
    await typeAt(t, 0, { x: 320, y: 405 }, 'the note and the tag');
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', 'the');
    await settle(t);
    // its line's last "the"
    const target = await t.eval(async ([page, y]) => {
      const a = window.__ls, g = await a.search.geometry(page), list = a.search.list().filter(([p]) => p === page);
      let best = null;
      g.forEach((h, j) => { const q = h.quads[0], cx = (q[0] + q[4]) / 2, cy = (q[1] + q[5]) / 2; if (Math.abs(cy - y) < 10 && (!best || cx > best.cx)) best = { cx, s: list[j][1] }; });
      return best;
    }, [k.page, k.y]);
    if (!target) { fails.push(`${k.kind}: no hit on its line`); await t.close(); continue; }
    for (let i = 0; i < 60; i++) {
      const c = await t.eval(() => window.__ls.search.state().cur);
      if (c?.page === k.page && c.s === target.s) break;
      await t.eval(() => window.__ls.search.step(1));
    }
    await t.idle(200);
    const w0 = await where(t);
    const steps = [
      ['its page recognized', () => recognize(t, [0], true)],
      ['another page recognized', () => recognize(t, [2])],
      ['its page recognized again', () => recognize(t, [0], true)],
      ['a word erased elsewhere on page 1', async () => {
        const b = await t.eval(() => { const w = window.__ls.doc.pages[0].ocr.lines.flatMap((l) => l.words).find((w) => w.text === 'number'); return w && [w.x - 1, w.y - 1, w.w + 2, w.h + 2]; });
        await t.tool('marquee');
        await t.drag(0, [[b[0], b[1]], [b[0] + b[2], b[1] + b[3]]]);
        await t.eval(() => window.__ls.eraseSelection());
        await t.idle(300);
      }],
      ['undone', () => t.eval(() => window.__ls.commands.undo())],
      ['redone', () => t.eval(() => window.__ls.commands.redo())],
    ];
    for (const [what, step] of steps) {
      await step();
      await settle(t);
      const w = await where(t);
      check(`${k.kind}: ${what}`, same(w, w0), JSON.stringify({ want: r(w0), got: r(w) }));
    }
    await t.close();
  }
  console.log(`${n} checks, ${fails.length} failed`);
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p353 ok');
};
