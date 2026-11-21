// One ordered list of matches per document (page order, then top to bottom,
// left to right as shown, across the PDF's text and text objects): the count,
// Next / Previous and the sidebar all go by it; each step shows its "N of M"
// and draws its hit as the current one. Find's own navigation never
// moves the view under a drag that is live or waiting for the edit queue, and
// a glyph render that settles late neither keeps data for a page out of view
// nor pulls the reader back.
const assert = (c, m) => { if (!c) throw new Error(m); };
const on = (n) => !process.env.SECTIONS || process.env.SECTIONS.split(',').includes(String(n));

export default async ({ launch }) => {
  if (on(1) || on(2)) {
    const t = await launch('test/fixtures/search_layouts.pdf');
    const settle = () => t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.done && s.last.done !== false; }, null, { timeout: 30000 }).then(() => t.idle(200));
    const find = async (q) => {
      await t.win.fill('#find-q', q);
      await t.win.waitForFunction((q) => window.__ls.search.state().query !== null, q);
      await settle();
    };
    await t.eval(() => window.__ls.run('search.find'));
    await settle();
    const cur = () => t.eval(() => { const c = window.__ls.search.state().cur; return c ? [c.page, c.s] : null; });
    if (on(1)) {
      // 1. Next visits every listed match once, in list order; Previous the reverse
      for (const q of ['alpha beta', 'mouth with food', 'nurse', 'result', 'the']) {
        await find(q);
        const list = await t.eval(() => window.__ls.search.list());
        const key = (x) => x.join(':');
        const at = (c) => list.findIndex((x) => key(x) === key(c));
        const start = at(await cur());
        assert(list.length && start >= 0, `${q}: no current match in the list`);
        const fwd = [], back = [];
        // what the user sees at each step: the "N of M" text, and the current hit drawn orange
        const seen = async (pos) => {
          const v = await t.eval(async () => {
            const ls = window.__ls, s = ls.search.state(), pi = s.cur.page, page = ls.doc.pages[pi];
            await new Promise((r) => setTimeout(r, 60));
            const mine = ls.search.list().filter(([p]) => p === pi), j = mine.findIndex(([, st]) => st === s.cur.s);
            const q = (await ls.search.geometry(pi))[j].quads[0], x = (q[0] + q[4]) / 2, y = (q[1] + q[5]) / 2;
            const vw = ls.views.get(page), k = vw.overlay.width / page.width, c = document.createElement('canvas');
            c.width = c.height = 1;
            c.getContext('2d').drawImage(vw.overlay, -Math.round(x * k), -Math.round(y * k));
            const px = [...c.getContext('2d').getImageData(0, 0, 1, 1).data];
            return { count: document.getElementById('find-count').textContent, orange: px[0] > 200 && px[1] < 175 && px[3] > 60 };
          });
          if (v.count !== `${pos + 1} of ${list.length}` || !v.orange) throw new Error(`"${q}" at ${pos + 1}: shows ${JSON.stringify(v)}`);
        };
        const watch = ['alpha beta', 'result'].includes(q);
        for (let i = 0; i < list.length; i++) {
          await t.eval(() => window.__ls.search.step(1));
          fwd.push(at(await cur()));
          if (watch) await seen(fwd[fwd.length - 1]);
        }
        for (let i = 0; i < list.length; i++) {
          await t.eval(() => window.__ls.search.step(-1));
          back.push(at(await cur()));
          if (watch) await seen(back[back.length - 1]);
        }
        const want = (d) => list.map((_, i) => (((start + d * (i + 1)) % list.length) + list.length) % list.length);
        console.log(`1. "${q}": ${list.length} listed; Next visits`, JSON.stringify(fwd), 'Previous', JSON.stringify(back));
        assert(JSON.stringify(fwd) === JSON.stringify(want(1)), `${q}: Next skipped or repeated matches: ${fwd} (list ${list.length}, from ${start})`);
        // Previous from where Next ended (back at start): start-1, start-2, ...
        assert(JSON.stringify(back) === JSON.stringify(want(-1)), `${q}: Previous skipped or repeated matches: ${back}`);
        assert((await t.eval(() => window.__ls.search.state().total)) === list.length, `${q}: count and list differ`);
      }
    }
    if (on(2)) {
      // 2. a text box above the page's own hits is listed first (shown order across sources)
      await t.eval(async () => {
        const ls = window.__ls, page = ls.doc.pages[15];
        const { withBox } = await import('./js/render.js');
        const style = { family: 'Helvetica, sans-serif', weight: 400, italic: false, size: 10, color: '#000000' };
        const o = ls.features.newTextObject(72, 20, style);
        o.lines = [{ dx: 0, runs: [{ text: 'alpha beta INSERTED ABOVE', style }] }];
        page.objects = [...page.objects, withBox(o)];
      });
      await t.idle(300);
      await find('alpha beta');
      const ys = await t.eval(async () => (await window.__ls.search.geometry(15)).map((g) => +((g.quads[0][1] + g.quads[0][5]) / 2).toFixed(1)));
      console.log('2. page 16 hits top to bottom as listed:', JSON.stringify(ys));
      assert(ys.length === 4, 'want four hits, got ' + ys.length);
      assert(ys.every((y, i) => !i || y > ys[i - 1]), 'hits not listed top to bottom: ' + ys);
    }
    assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
    await t.close();
  }

  if (on(3)) {
    // 3. a selection drag waiting for the edit queue; Find Next from the menu: no scroll, the drag goes on
    const t = await launch('test/fixtures/search_text.pdf');
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.waitForFunction(() => window.__ls.search.state().done);
    await t.tool('marquee');
    await t.drag(0, [[280, 280], [355, 355]]);
    await t.move(0, 310, 310);
    await t.eval(() => {
      window.__ls.features.mutate(() => new Promise((r) => (window.__release = r)));
      const i = document.getElementById('find-q');
      i.value = 'Ocelot';
      i.dispatchEvent(new Event('input'));
    });
    await t.win.mouse.down();
    await t.win.waitForFunction(() => window.__ls._held().waiting && window.__ls.search.state().total === 1);
    const view = () => t.eval(() => ({ waiting: window.__ls._held().waiting, top: document.getElementById('viewport').scrollTop, count: window.__ls.search.state().count }));
    const before = await view();
    await t.app.evaluate(({ Menu, BrowserWindow }) => Menu.getApplicationMenu().items.find((m) => m.label === 'Edit').submenu.items.find((i) => i.label === 'Find Next').click(undefined, BrowserWindow.getAllWindows()[0]));
    await t.win.waitForTimeout(250);
    const after = await view();
    await t.eval(() => window.__release());
    await t.win.waitForTimeout(250);
    const active = await t.eval(() => ({ drag: !!window.__ls.drag, waiting: window.__ls._held().waiting }));
    await t.win.mouse.up();
    await t.idle();
    console.log('3.', JSON.stringify({ before, after, active }));
    assert(before.waiting, 'setup: the drag waits for the queue');
    assert(after.top === before.top, 'Find Next scrolled under a waiting drag');
    assert(active.drag, 'the waiting drag was dropped');
    assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
    await t.close();
  }

  if (on(4) || on(5)) {
    for (const closeFirst of [true, false]) {
      if (!on(closeFirst ? 4 : 5)) continue;
      // 4. a glyph render that settles after Find closed and its page left the view: nothing kept
      // 5. the same with Find open: the reader, now on page 7, isn't pulled back
      const t = await launch('test/fixtures/search_text.pdf');
      await t.eval(async () => {
        const ls = window.__ls, p = ls.doc.pages[0];
        const { editPage } = await import('./js/pdfengine.js');
        const ep = await editPage(p), org = ep.render;
        ep.render = function (params) {
          const task = org.call(this, params);
          if (!params.recordOperations) return task;
          return { promise: task.promise.then(() => new Promise((resolve) => { window.__finish = resolve; })) };
        };
        ls.features.on('view-hidden', (p2) => { if (p2 === p) window.__hidden = true; });
        window.__ep = ep;
      });
      await t.eval(() => window.__ls.run('search.find'));
      await t.win.fill('#find-q', 'Zebra');
      await t.win.waitForFunction(() => window.__finish && window.__ls.search.state().total === 1);
      if (closeFirst) await t.eval(() => window.__ls.run('search.close'));
      await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[6], false));
      await t.win.waitForFunction(() => window.__hidden);
      await t.eval(() => window.__finish());
      await t.win.waitForTimeout(600);
      await t.idle(300);
      const r = await t.eval(() => ({ ops: window.__ep._lsTextOps?.length || 0, current: window.__ls.doc.pages.indexOf(window.__ls.current) }));
      console.log(closeFirst ? '4.' : '5.', JSON.stringify(r));
      if (closeFirst) assert(!r.ops, 'page 1 out of view keeps text-op data: ' + r.ops);
      else assert(r.current === 6, 'the late render pulled the view back to page ' + (r.current + 1));
      assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
      await t.close();
    }
  }
  console.log('p181 ok');
};
