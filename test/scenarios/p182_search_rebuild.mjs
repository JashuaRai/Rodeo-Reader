// The selected match survives a re-index as itself: after deleting, adding or
// editing other hits (before or after it), Find shows the same hit, with the
// right "N of M", drawn as the current one. If the selected hit itself goes,
// the nearest one where it was is selected. Hits on one baseline in mixed
// font sizes are listed left to right. Closing a document with Find open
// lets go of its placed glyphs.
const assert = (c, m) => { if (!c) throw new Error(m); };
const on = (n) => !process.env.SECTIONS || process.env.SECTIONS.split(',').includes(String(n));

export default async ({ launch }) => {
  if (on(1)) {
    const t = await launch('test/fixtures/search_text.pdf');
    const add = (pi, y, text) => t.eval(async ([pi, y, text]) => {
      const ls = window.__ls, p = ls.doc.pages[pi], { withBox } = await import('./js/render.js');
      const style = { family: 'Helvetica, sans-serif', size: 12, weight: 400, italic: false, color: '#000000' };
      const o = ls.features.newTextObject(72, y, style);
      o.lines = [{ dx: 0, runs: [{ text, style }] }];
      p.objects = [...p.objects, withBox(o)];
      ls.features.refresh(p);
      return o.id;
    }, [pi, y, text]);
    const del = (text) => t.eval((text) => {
      const p = window.__ls.doc.pages[0];
      p.objects = p.objects.filter((o) => o.lines?.[0]?.runs[0]?.text !== text);
      window.__ls.features.refresh(p);
    }, text);
    const settle = async () => {
      await t.win.waitForTimeout(400); // page-edited, the sweep, the repaint
      await t.idle(200);
    };
    // what Find shows: the count, the current hit's text (from its object), and whether it's drawn as current
    const shown = () => t.eval(async () => {
      const ls = window.__ls, s = ls.search.state(), pi = s.cur.page, page = ls.doc.pages[pi];
      const list = ls.search.list().filter(([p]) => p === pi), j = list.findIndex(([, st]) => st === s.cur.s);
      const g = (await ls.search.geometry(pi))[j], q = g.quads[0];
      const x = (q[0] + q[4]) / 2, y = (q[1] + q[5]) / 2;
      const hit = page.objects.find((o) => o.kind === 'text' && x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h);
      const v = ls.views.get(page), k = v.overlay.width / page.width, c = document.createElement('canvas');
      c.width = c.height = 1;
      c.getContext('2d').drawImage(v.overlay, -Math.round(x * k), -Math.round(y * k));
      const px = [...c.getContext('2d').getImageData(0, 0, 1, 1).data];
      return { count: s.count, text: hit?.lines[0].runs[0].text ?? null, current: px[0] > 200 && px[1] < 175 && px[3] > 60, px };
    });
    await add(0, 250, 'match marker one');
    await add(0, 300, 'match marker two');
    await add(0, 350, 'match marker end');
    await add(2, 250, 'match marker page three');
    await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', 'match marker');
    await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.total === 4 && s.last.done; });
    await settle();
    const go = async (want) => { // step until the hit with this text is selected
      for (let i = 0; i < 5 && (await shown()).text !== want; i++) (await t.eval(() => window.__ls.search.step(1)), await settle());
    };
    const cases = [];
    const check = async (name, wantCount, wantText) => {
      const s = await shown();
      cases.push([name, s.count, s.text, s.current]);
      if (s.count !== wantCount || s.text !== wantText || !s.current) throw new Error(`${name}: shows ${JSON.stringify(s)}, want ${wantCount} on "${wantText}" drawn as current`);
    };
    await go('match marker two');
    await check('two selected', '2 of 4', 'match marker two');
    await del('match marker one'); // a hit before it goes
    await settle();
    await check('a hit before it deleted', '1 of 3', 'match marker two');
    await add(0, 200, 'match marker zero'); // a hit before it comes
    await settle();
    await check('a hit before it added', '2 of 4', 'match marker two');
    await del('match marker end'); // a hit after it goes
    await settle();
    await check('a hit after it deleted', '2 of 3', 'match marker two');
    // the selected hit's own box edited (same object, new text after the match)
    await t.eval(() => {
      const p = window.__ls.doc.pages[0];
      p.objects = p.objects.map((o) => (o.lines?.[0]?.runs[0]?.text === 'match marker two' ? { ...o, lines: [{ ...o.lines[0], runs: [{ ...o.lines[0].runs[0], text: 'match marker two, edited' }] }] } : o));
      window.__ls.features.refresh(p);
    });
    await settle();
    await check('its own box edited', '2 of 3', 'match marker two, edited');
    // the selected hit itself deleted: the nearest one where it was
    await del('match marker two, edited');
    await settle();
    await check('it deleted itself', '1 of 2', 'match marker zero');
    console.log('1.', JSON.stringify(cases));
    assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
    await t.close();
  }

  if (on(2)) {
    // 2. mixed sizes on one baseline: left before right on each line
    const t = await launch('test/fixtures/search_layouts.pdf');
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', 'FINDME');
    await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.total === 6 && s.last.done; });
    const xs = await t.eval(async () => (await window.__ls.search.geometry(19)).map((g) => Math.round(Math.min(g.quads[0][0], g.quads[0][6]))));
    console.log('2. FINDME x as listed', JSON.stringify(xs));
    assert(JSON.stringify(xs) === JSON.stringify([62, 275, 62, 275, 62, 275]), 'hits on one baseline out of order: ' + xs);
    await t.close();
  }

  if (on(3)) {
    // 3. a document closed with Find open: its placed glyphs (and text-op data) go
    const root = new URL('../..', import.meta.url).pathname;
    const t = await launch('test/fixtures/search_text.pdf');
    await t.eval(async () => {
      const { editPage } = await import('./js/pdfengine.js');
      window.__ep = await editPage(window.__ls.doc.pages[0]);
      window.__ls.run('search.find');
    });
    await t.win.fill('#find-q', 'Zebra');
    await t.win.waitForFunction(() => window.__ls.search.state().total === 1 && !!window.__ep._lsTextOps);
    await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), root + 'test/fixtures/search_layout.pdf');
    await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc?.pages.length === 3, null, { timeout: 30000 });
    await t.idle(400);
    await t.eval(() => document.querySelectorAll('.tab .x')[0].click()); // close the first, now in the background
    await t.win.waitForFunction(() => window.__ls.tabs.length === 1);
    await t.idle(400);
    const r = await t.eval(() => ({ ops: window.__ep._lsTextOps?.length || 0, open: window.__ls.search.state().open }));
    console.log('3.', JSON.stringify(r));
    assert(r.open, 'setup: Find still open');
    assert(!r.ops, 'the closed document keeps text-op data: ' + r.ops);
    await t.close();
  }
  console.log('p182 ok');
};
