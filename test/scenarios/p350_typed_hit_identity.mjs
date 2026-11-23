// A typed hit is its object, the object's text revision and its place in the whole text
// (post/kept-layer review r7, majors 1 and 2), on a recognized page (its saved form) and
// on a vector page (its objects). Fails on a15503a.
// 1. A word formatted in several runs (bold, or a colour, on `ister` of `registered`):
//    with two boxes of the same text, the first box's hit stays selected when that box is
//    moved, undone and redone; and `fee` with only `ee` bold is highlighted on its word.
// 2. Deleting text before a typed hit (`Distribution: ` before `the draft and the final`)
//    keeps the hit before `draft` selected, through Undo and Redo.
const wait = (t, f, a) => t.win.waitForFunction(f, a, { timeout: 45000, polling: 40 });

export default async ({ launch }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${got}`); if (!ok) fails.push(`${what}: ${got}`); };
  const settle = (t) => wait(t, () => { const s = window.__ls.search.state(); return s.done && s.last.done; }).then(() => t.idle(250));
  const find = async (t, q, n) => {
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', q);
    await wait(t, ([q, n]) => { const s = window.__ls.search.state(); return s.query === q && s.done && s.last.done && s.total === n; }, [q, n]);
  };
  // the selected hit's box (its highlight), and which list entry it is
  const sel = (t) => t.eval(async () => {
    const a = window.__ls, s = a.search.state(), c = s.cur, j = a.search.list().filter(([p]) => p === c.page).findIndex(([, st]) => st === c.s);
    const qs = (await a.search.geometry(c.page))[j].quads, xs = qs.flatMap((q) => [q[0], q[2], q[4], q[6]]), ys = qs.flatMap((q) => [q[1], q[3], q[5], q[7]]);
    return { k: c.k, page: c.page, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((v) => Math.round(v * 10) / 10) };
  });
  // where a box's characters [a, b) of its first line are drawn
  const printed = (t, i, a, b) => t.eval(async ([i, a, b]) => {
    const { layoutText, textWidth } = await import('./js/render.js');
    const o = window.__ls.doc.pages[0].objects[i], ln = layoutText(o).lines[0];
    let at = 0, x0 = null, x1 = null;
    for (const r of ln.runs) {
      const x = (c) => ln.x + r.x + textWidth(r.text.slice(0, c), r.style);
      if (x0 == null && a < at + r.text.length) x0 = x(a - at);
      if (x1 == null && b <= at + r.text.length) x1 = x(b - at);
      at += r.text.length;
    }
    return [x0, x1].map((v) => Math.round(v * 10) / 10);
  }, [i, a, b]);
  const type = async (t, x, y, text, part, how) => {
    await t.tool('addtext');
    await t.click(0, x, y);
    await t.type(text);
    if (part) {
      if (!(await t.selectText(part))) throw new Error('select ' + part);
      if (how === 'bold') await t.key('Meta+b');
      else await t.eval(() => { const f = document.querySelector('#panel [data-t=color]'); f.value = '#cc0000'; f.dispatchEvent(new Event('input', { bubbles: true })); });
    }
    await t.key('Escape');
    await t.idle(200);
  };
  const same = (u, v) => Math.abs(u[0] - v[0]) < 1 && Math.abs(u[2] - v[2]) < 1 && Math.abs(u[1] - v[1]) < 1;

  for (const [file, ocr] of [['post_fresh_clean.pdf', true], ['post_vector_page.pdf', false]]) {
    const where = ocr ? 'recognized page' : 'vector page';
    for (const how of ['bold', 'colour']) {
      const t = await launch(`test/fixtures/${file}`);
      if (ocr) await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
      await type(t, 120, 430, 'stamp registered today', 'ister', how);
      await type(t, 320, 500, 'stamp registered today');
      await find(t, 'registered', 2);
      await settle(t);
      const a = await sel(t);
      check(`${where}, ${how}: the first box's hit selected`, a.k === 1, JSON.stringify(a));
      const c = await t.eval(() => { const o = window.__ls.doc.pages[0].objects[0]; return [o.x + o.w / 2, o.y + o.h / 2]; });
      await t.tool('move');
      await t.drag(0, [c, [c[0] + 40, c[1] + 20]]);
      await settle(t);
      const moved = [a.box[0] + 40, a.box[1] + 20, a.box[2] + 40, a.box[3] + 20];
      let b = await sel(t);
      check(`${where}, ${how}: moved, the same hit`, b.k === 1 && same(b.box, moved), JSON.stringify({ b, want: moved }));
      await t.eval(() => window.__ls.commands.undo());
      await settle(t);
      b = await sel(t);
      check(`${where}, ${how}: undone`, b.k === 1 && same(b.box, a.box), JSON.stringify({ b, want: a.box }));
      await t.eval(() => window.__ls.commands.redo());
      await settle(t);
      b = await sel(t);
      check(`${where}, ${how}: redone`, b.k === 1 && same(b.box, moved), JSON.stringify({ b, want: moved }));
      await t.close();
    }
    // `fee` with only `ee` bold: its highlight on the printed word
    {
      const t = await launch(`test/fixtures/${file}`);
      if (ocr) await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
      await type(t, 120, 430, 'TOTAL AMOUNT DUE: fee is included in this initial invoice', 'ee', 'bold');
      await find(t, 'fee', 1);
      await settle(t);
      const s = await sel(t), w = await printed(t, 0, 18, 21);
      check(`${where}: "fee" with "ee" bold, highlighted on its word`, Math.abs(s.box[0] - w[0]) < 1 && Math.abs(s.box[2] - w[1]) < 1, JSON.stringify({ hit: s.box, printed: w }));
      // 2. delete the text before the hit
      await t.eval(() => { const a = window.__ls, p = a.doc.pages[0]; a.selectObject(p, p.objects[0]); a.commands.delete(); });
      await t.idle(200);
      await type(t, 120, 430, 'Distribution: the draft and the final');
      await find(t, 'the', ocr ? 4 : 2);
      await settle(t);
      let at = await sel(t);
      const want0 = await printed(t, 0, 14, 17);
      for (let i = 0; i < 6 && Math.abs(at.box[0] - want0[0]) > 1; i++) (await t.eval(() => window.__ls.search.step(1)), await t.idle(100), (at = await sel(t)));
      check(`${where}: the hit before "draft" selected`, Math.abs(at.box[0] - want0[0]) < 1, JSON.stringify({ at, want0 }));
      await t.eval(() => { const a = window.__ls, p = a.doc.pages[0]; a.features.editTextObject(p, p.objects[0]); });
      await t.idle(200);
      if (!(await t.selectText('Distribution: '))) throw new Error('select the prefix');
      await t.key('Backspace');
      await t.key('Escape');
      await settle(t);
      const want1 = await printed(t, 0, 0, 3);
      let b = await sel(t);
      check(`${where}: "Distribution: " deleted, still the hit before "draft"`, Math.abs(b.box[0] - want1[0]) < 1 && Math.abs(b.box[2] - want1[1]) < 1, JSON.stringify({ b, want: want1 }));
      await t.eval(() => window.__ls.commands.undo());
      await settle(t);
      b = await sel(t);
      check(`${where}: undone`, Math.abs(b.box[0] - want0[0]) < 1, JSON.stringify({ b, want: want0 }));
      await t.eval(() => window.__ls.commands.redo());
      await settle(t);
      b = await sel(t);
      check(`${where}: redone`, Math.abs(b.box[0] - want1[0]) < 1, JSON.stringify({ b, want: want1 }));
      await t.close();
    }
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p350 ok');
};
