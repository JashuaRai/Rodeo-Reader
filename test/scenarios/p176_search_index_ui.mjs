// Search index and UI details:
// - no phrase across unrelated blocks (two text objects, an object and the
//   PDF's text, two columns); line wraps inside a block still join
// - a removed match's highlight goes at once
// - text with spacing the glyph widths don't account for (Tc) highlights its
//   whole item and isn't offered to Replace; vertical / right-to-left items
//   (unit check on a built entry) the same
// - IME Enter / Escape don't act; Escape in the page closes Find; focus goes
//   back where it was; Find doesn't open over a dialog
// - a closed document isn't kept alive by search
const assert = (c, m) => { if (!c) throw new Error(m); };
const on = (n) => !process.env.SECTIONS || process.env.SECTIONS.split(',').includes(String(n));

export default async ({ launch }) => {
  const t = await launch('test/fixtures/search_text.pdf');
  const state = () => t.eval(() => window.__ls.search.state());
  const settle = () => t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 30000 }).then(() => t.idle(250));
  const find = async (q) => {
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction((q) => window.__ls.search.state().query !== null, q);
    await settle();
    return (await state()).total;
  };
  const addText = (pi, x, y, text) => t.eval(async ([pi, x, y, text]) => {
    const ls = window.__ls, page = ls.doc.pages[pi];
    const { withBox } = await import('./js/render.js');
    const style = { family: 'Helvetica, sans-serif', weight: 400, italic: false, size: 12, color: '#000000' };
    const o = ls.features.newTextObject(x, y, style);
    o.lines = text.split('\n').map((l) => ({ dx: 0, runs: [{ text: l, style }] }));
    page.objects = [...page.objects, withBox(o)];
  }, [pi, x, y, text]);
  // one overlay pixel (page units), read from a copy so readbacks don't pile up on one canvas
  const pixel = (pi, x, y) => t.eval(([pi, x, y]) => {
    const ls = window.__ls, v = ls.views.get(ls.doc.pages[pi]);
    const k = v.overlay.width / ls.doc.pages[pi].width, c = document.createElement('canvas');
    c.width = c.height = 1;
    c.getContext('2d').drawImage(v.overlay, -Math.round(x * k), -Math.round(y * k));
    return [...c.getContext('2d').getImageData(0, 0, 1, 1).data];
  }, [pi, x, y]);
  await t.eval(() => window.__ls.run('search.find'));
  await settle();

  if (on(1)) {
    // 1. blocks
    await addText(3, 72, 120, 'alpha beta');
    await addText(3, 400, 740, 'gamma delta');
    await addText(0, 72, 40, 'Zulu');
    const r = {};
    for (const q of ['beta gamma', 'alpha beta', 'Zulu The', 'words Right', 'line break should', 'about international shipping']) r[q] = await find(q);
    console.log('1.', JSON.stringify(r));
    assert(r['beta gamma'] === 0, 'a phrase across two text objects');
    assert(r['Zulu The'] === 0, 'a phrase from an object into the PDF text');
    assert(r['words Right'] === 0, 'a phrase from one column into the other');
    assert(r['alpha beta'] === 1 && r['line break should'] === 1 && r['about international shipping'] === 1, 'line wraps inside a block must still join');
  }

  if (on(2)) {
    // 2. a match removed by a change that repaints nothing itself (objects
    // replaced, page-edited only): its highlight goes once the index sees it
    await addText(0, 300, 500, 'Quetzal');
    await t.eval(() => window.__ls.features.refresh(window.__ls.doc.pages[0]));
    assert((await find('Quetzal')) === 1, 'Quetzal');
    await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
    await t.idle(300);
    const at = await t.eval(() => { const q = window.__ls.search.quads(0)[0][0]; return [(q[0] + q[4]) / 2, (q[1] + q[5]) / 2]; });
    const lit = await pixel(0, ...at);
    assert(lit[3] > 60, 'Quetzal not highlighted: ' + lit);
    await t.eval(() => { const p = window.__ls.doc.pages[0]; p.objects = p.objects.filter((o) => !o.lines?.[0]?.runs[0]?.text.includes('Quetzal')); });
    await t.win.waitForTimeout(500);
    const s = await state(), px = await pixel(0, ...at);
    console.log('2.', s.total, px);
    assert(s.total === 0, 'removed Quetzal still counted');
    assert(px[3] === 0, 'the removed match is still highlighted: ' + px);
  }

  if (on(3)) {
    // 3. spacing beyond the glyph widths (Tc): the whole item lights up, not a guess
    assert((await find('Ibis')) === 1, 'Ibis');
    await t.eval(() => window.__ls.search.quads(5));
    await t.win.waitForTimeout(400); // glyph widths load
    const q = (await t.eval(() => window.__ls.search.quads(5)))[0][0];
    const x0 = Math.min(q[0], q[6]), x1 = Math.max(q[2], q[4]);
    console.log('3. Ibis quad x', x0.toFixed(1), x1.toFixed(1));
    assert(Math.abs(x0 - 72) < 0.5, 'Ibis: a part of the spaced item was guessed instead of the whole item');
    const before = await t.eval(() => window.__ls.doc.pages[5].objects.length);
    const r = await t.eval(() => window.__ls.search.replace('Crane'));
    await t.idle(300);
    console.log('3. replace', JSON.stringify(r));
    assert((await t.eval(() => window.__ls.doc.pages[5].objects.length)) === before && /not in text that can be edited/.test(await t.eval(() => document.getElementById('toast').textContent)), 'Replace offered on an inexact match');
    // vertical and right-to-left items (built entry, no fixture font needed)
    const u = await t.eval(async () => {
      const I = await import('./js/features/search-index.js');
      const raw = (flags) => ({ n: 1, str: ['abcdef'], fonts: ['f'], font: new Uint16Array(1), flags: new Uint8Array([flags]), geo: new Float32Array([10, 0, 0, -10, 100, 200, 60, 0.8, 0.2]) });
      const out = {};
      for (const [k, f] of [['plain', 0], ['vertical', 1], ['rtl', 2]]) {
        const r0 = raw(f), e = I.buildEntry({ objects: [], layers: [], ocr: null, source: { type: 'pdf' } }, r0);
        const nq = I.normalizeQuery('cd'), key = I.foldKey({}, nq);
        const m = I.matchEntry(e, I.compileQuery(nq.text, key), key, false);
        const maps = new Map([['f', new Map([...'abcdef'].map((c) => [c, { width: 1000 }]))]]);
        const g = I.matchGeometry(e, m[0], m[1], maps, null);
        out[k] = { exact: g.exact, editable: g.editable, x: [Math.min(...g.quads[0].filter((_, i) => i % 2 === 0)), Math.max(...g.quads[0].filter((_, i) => i % 2 === 0))].map((v) => +v.toFixed(1)) };
      }
      return out;
    });
    console.log('3. units', JSON.stringify(u));
    assert(u.plain.exact && u.plain.editable && u.plain.x[0] === 120 && u.plain.x[1] === 140, 'plain item part');
    assert(!u.vertical.exact && !u.vertical.editable, 'vertical item');
    assert(!u.rtl.exact && !u.rtl.editable && u.rtl.x[0] === 100 && u.rtl.x[1] === 160, 'right-to-left item: whole item, not for Replace');
  }

  if (on(4)) {
    // 4. keys and focus
    assert((await find('apples')) === 2 && (await state()).count === '1 of 2', 'apples');
    await t.eval(() => {
      const i = document.getElementById('find-q');
      i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
      i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true }));
    });
    await t.idle(100);
    let s = await state();
    assert(s.count === '1 of 2' && s.open, 'IME Enter/Escape acted: ' + JSON.stringify([s.count, s.open]));
    // focus goes back to where it was before Find opened
    await t.eval(() => window.__ls.run('search.close'));
    await t.idle(100);
    await t.eval(() => document.getElementById('zoom-label').focus());
    await t.eval(() => window.__ls.run('search.find'));
    await t.idle(150);
    await t.win.focus('#find-q');
    await t.win.keyboard.press('Escape');
    await t.idle(100);
    const f = await t.eval(() => [document.getElementById('find-bar').hidden, document.activeElement?.id]);
    console.log('4. after Esc', JSON.stringify(f));
    assert(f[0] && f[1] === 'zoom-label', 'focus not restored: ' + f);
    // Escape in the page closes Find
    await t.eval(() => window.__ls.run('search.find'));
    await t.idle(150);
    await t.eval(() => document.getElementById('viewport').focus());
    await t.win.keyboard.press('Escape');
    await t.idle(100);
    assert(await t.eval(() => document.getElementById('find-bar').hidden), 'Escape in the page left Find open');
    // not over a dialog
    await t.eval(() => { window.__dlg = window.__ls.features.modal({ title: 'Test', body: '<p>x</p>' }); });
    await t.idle(150);
    await t.app.evaluate(({ Menu, BrowserWindow }) => Menu.getApplicationMenu().items.find((m) => m.label === 'Edit').submenu.items.find((i) => i.label === 'Find…').click(undefined, BrowserWindow.getAllWindows()[0]));
    await t.idle(150);
    const d = await t.eval(() => [document.getElementById('find-bar').hidden, !!document.activeElement?.closest('#modal-root')]);
    assert(d[0] && d[1], 'Find opened over a dialog / took its focus: ' + d);
    await t.win.keyboard.press('Escape');
    await t.idle(150);
  }

  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  await t.close();

  if (on(5)) {
    // 5. a closed document, its pages and its bytes are collected
    const collected = async (useSearch) => {
      const u = await launch('test/fixtures/search_text.pdf');
      if (useSearch) {
        await u.eval(() => window.__ls.run('search.find'));
        await u.win.fill('#find-q', 'apples');
        await u.win.waitForFunction(() => window.__ls.search.state().done && window.__ls.search.state().total === 2);
        await u.eval(() => window.__ls.run('search.results'));
        await u.eval(() => window.__ls.search.step(1));
        await u.idle(300);
      }
      await u.eval(() => { const d = window.__ls.doc; window.__wr = [d, ...d.pages, d.pages[0].source.bytes].map((x) => new WeakRef(x)); });
      await u.eval(() => window.__ls.run('closeTab'));
      await u.idle(800);
      const cdp = await u.win.context().newCDPSession(u.win);
      for (let i = 0; i < 3; i++) {
        await cdp.send('HeapProfiler.collectGarbage');
        await u.win.waitForTimeout(200);
      }
      const r = await u.eval(() => ({ gone: window.__wr.map((w) => w.deref() === undefined) /* doc, pages, bytes */, held: window.__ls.search.held?.() ?? {} }));
      await u.close();
      return r;
    };
    const control = await collected(false), withSearch = await collected(true);
    console.log('5. control', JSON.stringify(control), 'with search', JSON.stringify(withSearch));
    assert(!Object.values(withSearch.held).some(Boolean), 'search still holds state of the closed document: ' + JSON.stringify(withSearch.held));
    // the app itself may keep some of it for a while (its own caches): search
    // must not keep anything the app lets go
    const kept = control.gone.map((g, i) => g && !withSearch.gone[i]).map((k, i) => k && ['the document', ...Array(control.gone.length - 2).fill(0).map((_, j) => 'page ' + (j + 1)), 'its bytes'][i]).filter(Boolean);
    assert(!kept.length, 'search keeps these of a closed document alive: ' + kept.join(', '));
    assert(control.gone[0] && withSearch.gone[0], 'the closed document itself is not collected');
  }
  console.log('p176 ok');
};
