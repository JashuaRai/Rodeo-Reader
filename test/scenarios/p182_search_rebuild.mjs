// The selected match survives a re-index as itself: after deleting, adding or
// editing other hits (before or after it, also inside its own text box),
// Find shows the same hit, with the right "N of M", drawn as the current one.
// If the selected hit itself goes, the next one in document order after
// where it was (else the last before it). Hits on one baseline are one line whatever their sizes, and two
// baselines are never merged. Hits on one baseline in mixed
// font sizes are listed left to right. Closing a document with Find open
// lets go of its placed glyphs. Each selection check also asserts the one
// selected sidebar row is the current hit's page and match index.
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
      return { count: s.count, text: hit?.lines[0].runs[0].text ?? null, current: px[0] > 200 && px[1] < 175 && px[3] > 60, px, page: pi, k: j, rows: [...document.querySelectorAll('.sr-row.cur')].map((r) => [+r.dataset.p, +r.dataset.k]) };
    });
    await add(0, 250, 'match marker one');
    await add(0, 300, 'match marker two');
    await add(0, 350, 'match marker end');
    await add(2, 250, 'match marker page three');
    await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', 'match marker');
    await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.total === 4 && s.last.done; });
    await t.eval(() => window.__ls.run('search.results'));
    await settle();
    const go = async (want) => { // step until the hit with this text is selected
      for (let i = 0; i < 5 && (await shown()).text !== want; i++) (await t.eval(() => window.__ls.search.step(1)), await settle());
    };
    const cases = [];
    const check = async (name, wantCount, wantText) => {
      let s = await shown();
      if (!s.current) { // a selection moved to another page isn't scrolled to: look there
        await t.eval((pi) => window.__ls.features.scrollToPage(window.__ls.doc.pages[pi], false), s.page);
        await settle();
        s = await shown();
      }
      cases.push([name, s.count, s.text, s.current]);
      // the sidebar: exactly one row selected, the current hit's (its page and match index)
      const row = s.rows.length === 1 && s.rows[0][0] === s.page && s.rows[0][1] === s.k;
      if (s.count !== wantCount || s.text !== wantText || !s.current || !row) throw new Error(`${name}: shows ${JSON.stringify(s)}, want ${wantCount} on "${wantText}" drawn as current, its row selected`);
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
    await del('match marker two, edited');
    await settle();
    // the selected hit itself deleted (the last on its page): the next in
    // document order, page 3's (the round-7 rule)
    await check('it deleted itself', '2 of 2', 'match marker page three');
    console.log('1.', JSON.stringify(cases));
    assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
    await t.close();
  }

  if (on(2)) {
    // 2. mixed sizes on one baseline: left before right on each line
    const t = await launch('test/fixtures/search_layouts.pdf');
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', 'FINDME');
    await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.total >= 6 && s.last.done && s.done; });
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
  if (on(4)) {
    // 4. two baselines 15 pt apart, a 32 pt hit on the lower one: the upper line first, then left to right
    const t = await launch('test/fixtures/search_layouts.pdf');
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', 'FINDME');
    await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.total >= 15 && s.last.done && s.done; });
    // page 26: a 32 pt and a 10 pt hit on one line, a 32 pt hit 14 pt below
    // (half the big size from the big one, not from the small one): that one last
    const adj = await t.eval(async () => (await window.__ls.search.geometry(25)).map((g) => Math.round(Math.min(g.quads[0][0], g.quads[0][6]))));
    console.log('4. page 26', JSON.stringify(adj));
    assert(JSON.stringify(adj) === '[260,535,62]', 'adjacent baselines: listed at x ' + JSON.stringify(adj) + '; want 260, 535, 62');
    for (const pi of [23, 24]) {
      const order = await t.eval(async (pi) => (await window.__ls.search.geometry(pi)).map((g) => {
        const q = g.quads[0];
        return [Math.round(Math.min(q[0], q[6])), Math.round(Math.max(q[5], q[7]))]; // [x, bottom]
      }), pi);
      console.log('4. page', pi + 1, JSON.stringify(order));
      // the upper hit (bottom nearest the top) first; then the lower line left to right
      const upper = order.reduce((a, b) => (b[1] < a[1] ? b : a));
      assert(order[0] === upper, 'the upper line is not listed first: ' + JSON.stringify(order));
      assert(order[1][0] < order[2][0], 'the lower line is not left to right: ' + JSON.stringify(order));
    }
    await t.close();
  }

  if (on(5) || on(6)) {
    // 5. text deleted before the selected hit in its own text box (Text tool, commit, undo, redo)
    // 6. a page's only hit edited away: the next hit in document order is selected
    const t = await launch('test/fixtures/search_text.pdf');
    const add = (pi, y, text) => t.eval(async ([pi, y, text]) => {
      const ls = window.__ls, p = ls.doc.pages[pi], { withBox } = await import('./js/render.js');
      const style = { family: 'Helvetica, sans-serif', size: 12, weight: 400, italic: false, color: '#000000' };
      const o = ls.features.newTextObject(72, y, style);
      o.lines = [{ dx: 0, runs: [{ text, style }] }];
      p.objects = [...p.objects, withBox(o)];
      ls.features.refresh(p);
    }, [pi, y, text]);
    const settle = () => t.idle(650);
    const cmd = (c) => t.eval((c) => (document.getElementById('viewport').focus(), window.__ls.run(c)), c);
    // what is shown: the count, the page, the text right after the current hit (in the index), drawn as current
    const shown = () => t.eval(async () => {
      const ls = window.__ls, s = ls.search.state();
      if (!s.cur) return { count: document.getElementById('find-count').textContent, page: null };
      const pi = s.cur.page, page = ls.doc.pages[pi], e = ls.search.entry(pi);
      const mine = ls.search.list().filter(([p]) => p === pi), j = mine.findIndex(([, st]) => st === s.cur.s);
      const m = ls.search.list().length, q = (await ls.search.geometry(pi))[j].quads[0], x = (q[0] + q[4]) / 2, y = (q[1] + q[5]) / 2;
      const v = ls.views.get(page), k = v.overlay.width / page.width, c = document.createElement('canvas');
      c.width = c.height = 1;
      c.getContext('2d').drawImage(v.overlay, -Math.round(x * k), -Math.round(y * k));
      const px = [...c.getContext('2d').getImageData(0, 0, 1, 1).data];
      const end = s.cur.s + 'needle'.length;
      return { count: document.getElementById('find-count').textContent, page: pi, after: e.text.slice(end, end + 2), current: px[0] > 200 && px[1] < 175 && px[3] > 60, k: j, rows: [...document.querySelectorAll('.sr-row.cur')].map((r) => [+r.dataset.p, +r.dataset.k]) };
    });
    const edit = async (pi, y, oldText, newText) => {
      await t.eval((pi) => window.__ls.features.scrollToPage(window.__ls.doc.pages[pi], false), pi);
      await t.tool('text');
      await t.click(pi, 100, y - 3);
      assert(await t.selectText(oldText), 'text to edit not found: ' + oldText);
      if (newText) await t.type(newText);
      else await t.key('Backspace');
      await t.key('Escape');
      await t.tool('move');
      await settle();
    };
    await add(0, 220, 'needle A needle B needle C');
    await add(2, 220, 'needle next page');
    await add(5, 220, 'needle last page');
    await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
    await cmd('search.find');
    await t.win.fill('#find-q', 'needle');
    await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.total === 5 && s.last.done && s.done; });
    await cmd('search.results');
    await settle();
    const steps = [];
    const want = async (name, count, page, after) => {
      const v = await shown();
      steps.push([name, v.count, v.page, v.after]);
      if (v.count !== count || v.page !== page || (after && v.after !== after) || !v.current || v.rows.length !== 1 || v.rows[0][0] !== v.page || v.rows[0][1] !== v.k) throw new Error(`${name}: ${JSON.stringify(v)}, want ${count} on page ${page + 1}${after ? ' before "' + after + '"' : ''}, drawn as current, its row (page and match index) the one selected`);
    };
    if (on(5)) {
      await cmd('search.next');
      await settle();
      await want('the hit before B', '2 of 5', 0, ' B');
      await edit(0, 220, 'needle A ', '');
      await want('needle A deleted before it', '1 of 4', 0, ' B');
      await cmd('undo');
      await settle();
      await want('undo', '2 of 5', 0, ' B');
      await cmd('redo');
      await settle();
      await want('redo', '1 of 4', 0, ' B');
    }
    if (on(6)) {
      const total = (await t.eval(() => window.__ls.search.state().total));
      await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[2], false));
      await t.eval(() => document.querySelector('.sr-row[data-p="2"][data-k="0"]').click());
      await settle();
      await want('page 3\'s only hit', `${total - 1} of ${total}`, 2, ' n');
      await edit(2, 220, 'needle next page', 'gone from middle');
      // (the view stays on page 3, where the user is editing; the selection's page is drawn when shown)
      await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[5], false));
      await settle();
      await want('edited away: the next in document order', `${total - 1} of ${total - 1}`, 5, ' l');
    }
    console.log('5/6.', JSON.stringify(steps));
    assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
    await t.close();
  }
  console.log('p182 ok');
};
