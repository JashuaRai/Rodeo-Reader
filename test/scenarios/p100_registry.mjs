// Feature registry: menu merge and validation, feature commands and arguments, dialogs,
// exact event sequences, overlay painter, sidebar tab, host.feat round trip.
// (view-visible / view-hidden / page-current / pages-changed are tested by the performance scenario.)
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const same = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}\n  got  ${JSON.stringify(a)}\n  want ${JSON.stringify(b)}`);
export default async ({ launch }) => {
  const t = await launch('test/fixtures/text_rotated.pdf');
  // a main-process exception would otherwise pop Electron's error dialog; record it instead
  await t.app.evaluate(() => {
    globalThis.__mainErrors = [];
    process.on('uncaughtException', (e) => globalThis.__mainErrors.push(String(e?.stack || e)));
  });
  const mainErrors = () => t.app.evaluate(() => globalThis.__mainErrors);
  // events with their payloads, in order
  await t.eval(() => {
    const ls = window.__ls;
    window.__ev = [];
    const textOf = (p) => p.objects.filter((o) => o.kind === 'text').map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('/')).join('|');
    const rec = (name, fmt) => ls.features.on(name, (...a) => window.__ev.push([name, ...fmt(...a)]));
    rec('zoom', (z) => [z]);
    rec('history', () => []);
    rec('page-edited', (p, d) => [d.pages.indexOf(p), d === ls.doc, textOf(p)]);
    rec('saved', (d, path) => [d === ls.doc, path]);
    rec('doc-open', (d) => [d.name]);
    rec('doc-close', (d) => [d.name]);
  });
  const events = () => t.eval(() => window.__ev.splice(0));
  const pending = () => t.eval(() => window.__ls.pending);
  const curIdx = () => t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current));
  const modalOpen = () => t.eval(() => document.querySelectorAll('#modal-root .modal-bg').length);
  const menuItems = (top) => t.app.evaluate(({ Menu }, top) => {
    const m = Menu.getApplicationMenu().items.find((x) => x.label === top);
    return m ? m.submenu.items.map((i) => ({ label: i.label, role: i.role || null, type: i.type, accel: i.accelerator || null, reg: i.registerAccelerator })) : null;
  }, top);
  const waitMenu = async (top, label) => {
    for (let i = 0; i < 40; i++) {
      const items = await menuItems(top);
      if (items?.some((x) => x.label.startsWith(label))) return items;
      await t.win.waitForTimeout(100);
    }
    throw new Error(`${label} not in the ${top} menu: ${JSON.stringify(await menuItems(top))}`);
  };

  // 1. the sample feature's menu item is in the View menu, with its accelerator
  const view = await waitMenu('View', 'Go to Page…');
  const gp = view.find((i) => i.label === 'Go to Page…');
  assert(/Alt\+G/i.test(gp.accel || '') && gp.reg !== false, 'Go to Page accelerator ' + JSON.stringify(gp));

  // 2. clicking it runs page.goto: prompt, type 3, OK -> page 3 is current
  const clickMenu = (top, label, which = 'doc') => t.app.evaluate(({ Menu, BrowserWindow }, [top, label, which]) => {
    const m = Menu.getApplicationMenu().items.find((x) => x.label === top);
    const it = m.submenu.items.find((i) => i.label.startsWith(label));
    const win = which === 'doc' ? BrowserWindow.getAllWindows().find((w) => w !== globalThis.__fakeTutorial) : globalThis.__fakeTutorial;
    it.click(undefined, win);
  }, [top, label, which]);
  await clickMenu('View', 'Go to Page…');
  await t.win.waitForSelector('#modal-root [data-in]', { timeout: 5000 });
  assert(await t.eval(() => document.activeElement?.matches('#modal-root [data-in]')), 'prompt input does not have focus');
  await t.win.fill('#modal-root [data-in]', '3');
  await t.win.click('#modal-root [data-ok]');
  await t.idle();
  assert((await curIdx()) === 2, 'page.goto did not go to page 3: ' + (await curIdx()));

  // 3. runCommand passes its argument: a number goes straight there, no prompt
  await t.eval(() => window.__ls.features.runCommand('page.goto', 2));
  await t.win.waitForTimeout(300);
  if (await modalOpen()) {
    await t.win.click('#modal-root [data-x]');
    throw new Error('runCommand("page.goto", 2) opened the prompt instead of using its argument');
  }
  await t.idle();
  assert((await curIdx()) === 1, 'runCommand("page.goto", 2) -> page index ' + (await curIdx()));
  await t.eval(() => window.__ls.features.runCommand('page.goto', 99));
  await t.idle();
  assert(/No page 99/.test(await t.eval(() => document.getElementById('toast').textContent)), 'no toast for a bad page');
  assert((await pending()) === 0, 'pending after page.goto 99');

  // 4. dialogs: a second prompt settles the first one as cancelled
  await t.eval(() => window.__ls.run('page.goto'));
  await t.win.waitForSelector('#modal-root [data-in]');
  await t.eval(() => window.__ls.run('page.goto'));
  await t.win.waitForTimeout(200);
  assert((await modalOpen()) === 1, 'two prompts on screen');
  assert((await pending()) === 1, 'the replaced prompt was never settled: pending ' + (await pending()));
  await t.win.click('#modal-root [data-x]');
  await t.idle();
  assert((await pending()) === 0, 'pending after cancelling the second prompt: ' + (await pending()));
  assert((await curIdx()) === 1, 'cancelled prompts moved the page');

  // Escape closes a feature modal and an askText prompt; focus goes into the dialog and comes back
  const focusViewport = () => t.eval(() => { const v = document.getElementById('viewport'); v.focus(); return document.activeElement === v; });
  assert(await focusViewport(), 'viewport did not take focus');
  await t.eval(() => { window.__mres = undefined; window.__ls.features.modal({ title: 'Test' }).then((v) => (window.__mres = v)); });
  assert(await t.eval(() => !!document.activeElement?.closest('#modal-root')), 'modal did not take focus');
  await t.win.keyboard.press('Escape');
  await t.win.waitForTimeout(100);
  same(await t.eval(() => [window.__mres, document.querySelectorAll('#modal-root .modal-bg').length, document.activeElement?.id]), [null, 0, 'viewport'], 'Escape on a feature modal');
  // a modal replaced by a prompt resolves null too
  await t.eval(() => { window.__mres = undefined; window.__ls.features.modal({ title: 'A' }).then((v) => (window.__mres = v)); window.__ls.features.askText('B').then((v) => (window.__ares = v)); });
  same(await t.eval(() => [window.__mres, document.querySelectorAll('#modal-root .modal-bg').length]), [null, 1], 'modal replaced by a prompt');
  await t.win.keyboard.press('Escape');
  await t.win.waitForTimeout(100);
  same(await t.eval(() => [window.__ares, document.querySelectorAll('#modal-root .modal-bg').length, document.activeElement?.id]), [null, 0, 'viewport'], 'Escape on a prompt');
  // IME: Enter and Escape that end a composition don't close the prompt
  await t.eval(() => { window.__ares = undefined; window.__ls.features.askText('Name', 'abc').then((v) => (window.__ares = v)); });
  await t.eval(() => {
    const inp = document.querySelector('#modal-root [data-in]');
    for (const key of ['Enter', 'Escape']) {
      inp.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true }));
      inp.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode: 229, bubbles: true, cancelable: true }));
    }
  });
  same(await t.eval(() => [window.__ares, document.querySelectorAll('#modal-root .modal-bg').length]), [undefined, 1], 'composition keys closed the prompt');
  await t.win.keyboard.press('Enter');
  await t.win.waitForTimeout(100);
  same(await t.eval(() => [window.__ares, document.querySelectorAll('#modal-root .modal-bg').length]), ['abc', 0], 'Enter on a prompt');
  // every dialog shares the helper: the signature dialog and note() settle and get settled too
  const dialogTitle = () => t.eval(() => document.querySelector('#modal-root h2')?.textContent || null);
  await t.eval(() => { window.__ls.features.guard(window.__ls.newSignature)(); }); // as the panel's New button runs it
  await t.win.waitForTimeout(100);
  same([await dialogTitle(), await pending()], ['New signature', 1], 'signature dialog open');
  assert(await t.eval(() => !!document.activeElement?.closest('#modal-root')), 'signature dialog did not take focus');
  await t.eval(() => window.__ls.run('page.goto'));
  await t.win.waitForTimeout(100);
  same([await modalOpen(), await pending(), /Go to page/.test(await dialogTitle())], [1, 1, true], 'Go to Page replacing New Signature');
  await t.win.click('#modal-root [data-x]');
  await t.idle();
  same(await pending(), 0, 'pending after Go to Page replaced New Signature');
  await t.eval(() => window.__ls.run('page.goto'));
  await t.win.waitForSelector('#modal-root [data-in]');
  await t.eval(() => { window.__ls.features.guard(window.__ls.newSignature)(); });
  await t.win.waitForTimeout(100);
  same([await dialogTitle(), await pending()], ['New signature', 1], 'New Signature replacing Go to Page');
  await t.win.keyboard.press('Escape');
  await t.idle();
  same([await modalOpen(), await pending(), await t.eval(() => window.__ls.tool)], [0, 0, 'move'], 'Escape on the signature dialog');
  await t.eval(() => window.__ls.run('page.goto'));
  await t.win.waitForSelector('#modal-root [data-in]');
  await t.eval(() => window.__ls.note('Saved. A test warning.'));
  await t.win.waitForTimeout(100);
  same([await dialogTitle(), await pending()], ['Saved. A test warning.', 0], 'a save warning replacing a prompt');
  await t.eval(() => window.__ls.run('page.goto'));
  await t.win.waitForSelector('#modal-root [data-in]');
  same(await modalOpen(), 1, 'prompt replacing the note');
  await t.win.click('#modal-root [data-x]');
  await t.idle();
  same([await modalOpen(), await pending()], [0, 0], 'after the prompt that replaced the note');
  // initial focus skips hidden and disabled controls
  await t.eval(() => { window.__ls.features.modal({ title: 'Focus', body: '<input data-a hidden><input data-b disabled><div hidden><input data-c></div><input data-d>' }).then((v) => (window.__mres = v)); });
  same(await t.eval(() => Object.keys(document.activeElement?.dataset || {})), ['d'], 'focus went to a hidden or disabled field');
  await t.win.keyboard.press('Escape');
  await t.win.waitForTimeout(100);
  same(await t.eval(() => [window.__mres, document.querySelectorAll('#modal-root .modal-bg').length]), [null, 0], 'Escape after focus skip');

  // 5. zoom fires once per real change
  await events();
  for (const c of ['zoom100', 'zoom100', 'zoomIn', 'zoom100', 'zoom100']) {
    await t.eval((c) => window.__ls.run(c), c);
    await t.idle(50);
  }
  same(await events(), [['zoom', 1], ['zoom', 1.25], ['zoom', 1]], 'zoom events');

  // 6. an overlay painter draws in page units
  const px = await t.eval(async () => {
    const ls = window.__ls;
    const off = ls.features.addOverlayPainter((ctx, page) => {
      if (page !== ls.current) return;
      ctx.fillStyle = 'rgb(255,0,0)';
      ctx.fillRect(10, 10, 20, 20);
    });
    await new Promise((r) => setTimeout(r, 50));
    const v = ls.views.get(ls.current);
    const s = v.overlay.width / ls.current.width;
    const x0 = Math.round(20 * s), x1 = Math.round(40 * s), w = x1 - x0 + 1;
    const d = v.overlay.getContext('2d').getImageData(x0, x0, w, w).data; // one readback
    const at = (i, j) => [...d.slice((j * w + i) * 4, (j * w + i) * 4 + 4)];
    off();
    return { inside: at(0, 0), outside: at(w - 1, w - 1) };
  });
  assert(px.inside[0] === 255 && px.inside[1] === 0 && px.inside[3] === 255, 'painter did not draw at (20,20)');
  assert(px.outside[3] === 0, 'painter drew outside its rect');
  // at the 6000 px cap: the transform is the capped scale, and a backing pixel covers several device pixels
  for (let i = 0; i < 30 && !(await t.eval(() => { const ls = window.__ls, p = ls.current; return ls.zoom * devicePixelRatio > 1.5 * 6000 / Math.max(p.width, p.height); })); i++) {
    await t.eval(() => window.__ls.run('zoomIn'));
  }
  const cap = await t.eval(() => {
    const ls = window.__ls, p = ls.current, v = ls.views.get(p);
    let a = null, w = 0, perBacking = 0;
    const off = ls.features.addOverlayPainter((g, page) => {
      if (page !== p) return;
      a = g.getTransform().a;
      w = v.overlay.width;
      perBacking = (v.overlay.getBoundingClientRect().width * devicePixelRatio) / w;
    });
    ls.features.redrawOverlays(p);
    off();
    const capS = 6000 / Math.max(p.width, p.height);
    return { a, capS, zoomDpr: ls.zoom * devicePixelRatio, w, wantW: Math.round(p.width * capS), perBacking };
  });
  console.log('overlay at the cap', JSON.stringify(cap));
  assert(cap.zoomDpr > cap.capS && Math.abs(cap.a - cap.capS) < 1e-6 * cap.capS, 'transform at the cap: ' + JSON.stringify(cap));
  assert(cap.w === cap.wantW, 'backing width at the cap: ' + JSON.stringify(cap));
  assert(Math.abs(cap.perBacking - cap.zoomDpr / cap.capS) < 0.02 * cap.perBacking && cap.perBacking > 1.4, 'device pixels per backing pixel: ' + JSON.stringify(cap));
  await t.eval(() => window.__ls.run('zoomFit'));
  await t.idle();

  // 7. sidebar: no strip with only thumbnails; a second tab brings the strip and switches panes
  assert(await t.eval(() => !document.getElementById('side-strip')), 'strip shown with one tab');
  await t.eval(() => window.__ls.features.addSidebarTab({ id: 'test', title: 'Test', render: (el) => (el.textContent = 'hello ' + window.__ls.doc.pages.length) }));
  same(await t.eval(() => [...document.querySelectorAll('#side-strip .side-tab')].map((b) => b.dataset.side)), ['thumbs', 'test'], 'strip');
  await t.win.click('#side-strip [data-side=test]');
  const panes = await t.eval(() => ({ thumbs: document.getElementById('thumbs').hidden, text: document.querySelector('.side-pane[data-side=test]').textContent, shown: !document.querySelector('.side-pane[data-side=test]').hidden }));
  assert(panes.thumbs && panes.shown && panes.text === 'hello 3', 'sidebar switch: ' + JSON.stringify(panes));
  await t.win.click('#side-strip [data-side=thumbs]');
  assert(await t.eval(() => !document.getElementById('thumbs').hidden && document.querySelectorAll('#thumbs .thumb').length === 3), 'thumbnails not back');

  // 8. host.feat round-trips to main/ping.js
  same(await t.eval(() => window.host.feat('ping', 1, 'a')), { pong: [1, 'a'], hidden: true }, 'ping');

  // 9. history and page-edited: history fires at the checkpoint (before the change) and after
  // undo/redo/rollback; page-edited fires once the page's objects/layers hold the change
  await events();
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle();
  same(await events(), [['history']], 'blankPage: a checkpoint, no content edit');
  const blank = await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current));
  assert(blank === 2, 'blank page index ' + blank);
  await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), blank);
  await t.idle();
  await t.tool('text');
  await t.click(blank, 120, 120);
  await t.type('Hello');
  await t.eval(() => window.__ls.features.commitText());
  await t.idle();
  same(await events(), [['history'], ['page-edited', blank, true, 'Hello']], 'new text (reported once, after the editor closed)');
  // edit it again: the checkpoint comes first, the commit brings page-edited with the new text
  await t.eval((i) => { const ls = window.__ls, p = ls.doc.pages[i]; ls.features.editTextObject(p, p.objects.at(-1)); }, blank);
  await t.idle();
  same(await events(), [['history']], 'opening the editor');
  assert(await t.eval(() => !!document.activeElement?.closest('.text-editor')), 'editor not focused');
  await t.win.keyboard.press('End');
  await t.type('X');
  await t.eval(() => window.__ls.features.commitText());
  await t.idle();
  same(await events(), [['page-edited', blank, true, 'HelloX']], 'committing an edit');
  // cancel rolls the checkpoint back: history fires after the rollback; the page was never changed
  await t.eval((i) => { const ls = window.__ls, p = ls.doc.pages[i]; ls.features.editTextObject(p, p.objects.at(-1)); }, blank);
  await t.idle();
  await t.type('Y');
  await t.win.click('#panel [data-pcmd=textCancel]');
  await t.idle();
  same(await events(), [['history'], ['history']], 'cancelled edit');
  same(await t.eval((i) => window.__ls.doc.pages[i].objects.at(-1).lines[0].runs.map((r) => r.text).join(''), blank), 'HelloX', 'text after cancel');
  // undo / redo: history after the restore, then page-edited for the page that changed
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  same(await events(), [['history'], ['page-edited', blank, true, 'Hello']], 'undo');
  await t.eval(() => window.__ls.run('redo'));
  await t.idle();
  same(await events(), [['history'], ['page-edited', blank, true, 'HelloX']], 'redo');
  // a feature edit through ctx.mutate
  await t.eval((i) => window.__ls.features.mutate(() => {
    const ls = window.__ls, p = ls.doc.pages[i];
    ls.features.history().push();
    p.objects = p.objects.slice(0, -1);
    ls.features.refresh(p);
  }), blank);
  await t.idle();
  same(await events(), [['history'], ['page-edited', blank, true, '']], 'feature edit');

  // long async edits: one page-edited per changed page, after the operation, in the final state
  await t.eval(() => {
    window.__state = (p, d) => [d.pages.indexOf(p), p.layers.length, p.objects.length, Math.round(p.objects.at(-1)?.x ?? -1)];
    window.__st = [];
    window.__ls.features.on('page-edited', (p, d) => window.__st.push(window.__state(p, d)));
  });
  const opCheck = async (name, act, want = ['history', 'page-edited']) => {
    await events();
    await t.eval(() => window.__st.splice(0));
    await act();
    await t.idle();
    const ev = (await events()).map((e) => e[0]);
    const st = await t.eval(() => window.__st.splice(0));
    const fin = await t.eval((i) => window.__state(window.__ls.doc.pages[i], window.__ls.doc), blank);
    same(ev, want, name + ': events');
    same(st, want.includes('page-edited') ? [fin] : [], name + ': reported state');
    return fin;
  };
  const addSquare = (x, y) => t.eval(([i, x, y]) => {
    const c = document.createElement('canvas');
    c.width = c.height = 80;
    const g = c.getContext('2d');
    g.fillStyle = '#d00';
    g.fillRect(0, 0, 80, 80);
    window.__ls.features.addImageObject(c, 80, 80, { page: window.__ls.doc.pages[i], x, y });
  }, [blank, x, y]);
  await opCheck('add an image', () => addSquare(60, 60));
  await t.tool('marquee');
  await t.drag(blank, [[180, 180], [100, 100]]); // a selection over part of the image
  const erased = await opCheck('erase over an object', () => t.eval(() => window.__ls.run('delete')));
  assert(erased[1] >= 1, 'erase left no patch: ' + erased);
  await opCheck('add another image', () => addSquare(60, 250));
  await t.tool('heal');
  await opCheck('remove brush over an object', () => t.drag(blank, [[40, 290], [100, 290], [160, 290]]));
  await t.tool('marquee');
  await t.drag(blank, [[300, 300], [380, 380]]);
  const moved = await opCheck('lasso move', () => t.drag(blank, [[340, 340], [380, 380], [440, 440]]));
  assert(Math.abs(moved[3] - 400) < 4, 'moved piece x ' + moved[3]);
  // undo while the drag is still going: nothing changed in the end, so no page-edited
  await t.drag(blank, [[300, 500], [380, 580]]);
  await opCheck('undo mid lasso drag', async () => {
    const objs = await t.eval((i) => window.__ls.doc.pages[i].objects.length, blank);
    await t.move(blank, 340, 540);
    await t.win.mouse.down();
    await t.move(blank, 360, 560);
    await t.move(blank, 380, 580);
    await t.win.waitForFunction(([i, n]) => window.__ls.doc.pages[i].objects.length > n && !window.__ls.pending, [blank, objs]);
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    await t.win.mouse.up();
  }, ['history', 'history']);
  await t.drag(blank, [[500, 480], [560, 560]]);
  assert(await t.eval(() => !!window.__ls.sel), 'no selection for erase then undo');
  await opCheck('erase then undo at once', () => t.eval(() => { window.__ls.run('delete'); window.__ls.run('undo'); }), ['history', 'history']);
  await t.drag(blank, [[60, 400], [140, 480]]);
  await t.key('Meta+c');
  await t.move(blank, 480, 160);
  await opCheck('paste', () => t.key('Meta+v'));
  await opCheck('signature stamp', async () => {
    await t.eval(() => {
      const c = document.createElement('canvas');
      c.width = 300;
      c.height = 100;
      const g = c.getContext('2d');
      g.fillStyle = '#123';
      g.fillRect(20, 40, 260, 8);
      window.__ls.activeSig = { id: 'p100sig', canvas: c, png: c.toDataURL(), widthPt: 100 };
      window.__ls.setTool('sign');
    });
    await t.click(blank, 300, 160);
  });
  await t.tool('move');
  // a listener that edits a page still waiting in the batch: that page is reported once, in its final state
  await events();
  await t.eval(() => window.__st.splice(0));
  await t.eval(() => {
    const ls = window.__ls, [p0, p1] = ls.doc.pages;
    let once = false;
    const off = ls.features.on('page-edited', (p) => {
      if (p !== p0 || once) return;
      once = true;
      p1.objects = [...p1.objects, { ...p1.objects.at(-1), id: 'p100-listener' }];
      setTimeout(off, 500);
    });
    return ls.features.mutate(() => {
      ls.features.history().push();
      for (const p of [p0, p1]) p.objects = [...p.objects, { kind: 'image', id: 'p100-' + ls.doc.pages.indexOf(p), x: 5, y: 5, w: 10, h: 10, rot: 0, opacity: 1, canvas: document.createElement('canvas') }];
    });
  });
  await t.idle(700);
  same((await events()).map((e) => e.slice(0, 2)), [['history'], ['page-edited', 0], ['page-edited', 1]], 'listener edit during a flush');
  same(await t.eval(() => window.__st.splice(0).map((s) => s.slice(0, 3))), await t.eval(() => [0, 1].map((i) => window.__state(window.__ls.doc.pages[i], window.__ls.doc).slice(0, 3))), 'states reported for the listener edit');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await events();
  await t.eval(() => window.__st.splice(0));

  // a page copied into a plain object still has layers and objects (not the store)
  same(await t.eval(() => { const p = window.__ls.doc.pages[0], c = { ...p }; return [Object.keys(p).filter((k) => /layers|objects/.test(k)), Object.keys(c).filter((k) => /layers|objects/.test(k)), c.objects === p.objects, c.layers === p.layers]; }), [['layers', 'objects'], ['layers', 'objects'], true, true], 'page copies');

  // 10. saved: the frozen checkpoint is on disk; an edit made during the write keeps the tab dirty
  const out = TMP + 'p100_saved.pdf';
  await t.app.evaluate(({ ipcMain }) => {
    const fs = process.getBuiltinModule('fs');
    globalThis.__gate = new Promise((r) => (globalThis.__openGate = r));
    globalThis.__writing = false;
    ipcMain.removeHandler('write-file');
    ipcMain.handle('write-file', async (_e, p, bytes) => {
      globalThis.__writing = true;
      await globalThis.__gate;
      fs.writeFileSync(p, Buffer.from(bytes));
      return true;
    });
  });
  const edited = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isDocumentEdited());
  const pagesBefore = await t.eval((p) => ((window.__ls.doc.savePath = p), window.__ls.doc.pages.length), out);
  await t.eval(() => window.__ls.run('save'));
  for (let i = 0; i < 100 && !(await t.app.evaluate(() => globalThis.__writing)); i++) await t.win.waitForTimeout(50);
  assert(await t.app.evaluate(() => globalThis.__writing), 'the save never reached the write');
  await t.eval(() => window.__ls.run('blankPage')); // lands while the file is being written
  await t.win.waitForFunction((n) => window.__ls.doc.pages.length === n + 1, pagesBefore);
  await t.app.evaluate(() => globalThis.__openGate());
  await t.idle();
  same(await events(), [['history'], ['saved', true, out]], 'events of a save with an edit during the write');
  same(Number(execFileSync('qpdf', ['--show-npages', out]).toString()), pagesBefore, 'pages in the saved file');
  same([await t.eval(() => window.__ls.doc.pages.length), await edited()], [pagesBefore + 1, true], 'the edit made during the write');
  await t.eval(() => window.__ls.run('undo')); // back to the saved state: clean again
  await t.idle();
  same(await edited(), false, 'undo back to the saved state');
  await events();

  // 11. doc-open / doc-close, and editing embedded PDF text
  await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), new URL('../fixtures/word_letter.pdf', import.meta.url).pathname);
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf', null, { timeout: 15000 });
  await t.idle();
  same((await events()).filter((e) => e[0].startsWith('doc-')), [['doc-open', 'word_letter.pdf']], 'doc-open');
  // opening the PDF's own text covers it and adds an editable copy; cancelling puts it back: no page-edited
  await t.tool('text');
  await t.click(0, 130, 792 - 607);
  assert(await t.eval(() => window.__ls.doc.pages[0].layers.length > 0), 'opening embedded text did not cover it');
  same(await events(), [['history']], 'opening embedded text');
  await t.win.click('#panel [data-pcmd=textCancel]');
  await t.idle();
  same(await events(), [['history']], 'cancelling embedded text');
  await t.click(0, 130, 792 - 607);
  await t.type('Q');
  await t.eval(() => window.__ls.features.commitText());
  await t.idle();
  const pe = await events();
  same(pe.map((e) => e.slice(0, 3)), [['history'], ['page-edited', 0, true]], 'committing embedded text');
  assert(pe[1][3].includes('Q'), 'page-edited does not carry the new text');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  same((await events()).map((e) => e.slice(0, 2)), [['history'], ['page-edited', 0]], 'undo of the embedded text edit');
  assert(await t.eval(() => window.__ls.history.undoStack.length === 0), 'word_letter tab not clean before closing');
  await t.tool('move');
  await t.eval(() => window.__ls.run('closeTab'));
  await t.idle();
  same((await events()).filter((e) => e[0].startsWith('doc-')), [['doc-close', 'word_letter.pdf']], 'doc-close');
  assert(await t.eval(() => window.__ls.doc?.name === 'text_rotated.pdf' || window.__ls.doc?.name === 'p100_saved.pdf'), 'first tab not back');

  // 12. feature menu entries: the app menu, a new menu, a bare key, a built-in command name
  await t.tool('move');
  await t.eval(() => {
    window.__count = 0;
    window.__four = 0;
    window.__space = 0;
    window.__esc = 0;
    window.__ls.features.registerFeature({
      id: 'p100menu',
      menu: [
        { menu: 'Lasso Pro', label: 'Test App Item', cmd: 'p100.count', separatorBefore: true },
        { menu: 'Extras', label: 'Test New Menu', cmd: 'p100.count' },
        { menu: 'Tools', label: 'Test Four', accelerator: '4', cmd: 'p100.four' },
        { menu: 'Tools', label: 'Test Mod', accelerator: 'CmdOrCtrl+Alt+Shift+9', cmd: 'p100.count' },
        { menu: 'File', label: 'Test Close', cmd: 'closeTab' },
        { menu: 'Tools', label: 'Test Space', accelerator: 'Space', cmd: 'p100.space' },
        { menu: 'Tools', label: 'Test Esc', accelerator: 'Esc', cmd: 'p100.esc' },
        { menu: 'Tools', label: 'Test Spaced', accelerator: ' CmdOrCtrl + shift + k ', cmd: 'p100.count' },
      ],
      commands: { 'p100.count': () => window.__count++, 'p100.four': () => window.__four++, 'p100.space': () => window.__space++, 'p100.esc': () => window.__esc++ },
    });
  });
  const appMenu = await waitMenu('Lasso Pro', 'Test App Item');
  for (const role of ['about', 'services', 'hide', 'hideothers', 'unhide', 'quit']) assert(appMenu.some((i) => i.role === role), `app menu lost ${role}: ${JSON.stringify(appMenu)}`);
  // (other features' own menus, like Document, may sit between View and Extras)
  const tops = await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((m) => m.label));
  assert(tops.filter((l) => ['Lasso Pro', 'File', 'Edit', 'Tools', 'Page', 'View', 'Extras', 'Window', 'Help'].includes(l)).join() === 'Lasso Pro,File,Edit,Tools,Page,View,Extras,Window,Help' && tops.at(-3) === 'Extras', 'top-level menus: ' + tops);
  same(await mainErrors(), [], 'main-process errors');
  // one bare-key rule: no ⌘/Ctrl means the renderer handles the key; macOS ignores
  // registerAccelerator, so there the key is only shown in the label
  const tools = await menuItems('Tools');
  for (const [label, key] of [['Test Four', '4'], ['Move / Select', 'V'], ['Edit Text', 'T']]) {
    const it = tools.find((i) => i.label.startsWith(label));
    if (process.platform === 'darwin') assert(!it.accel && it.label.includes(key), `${label} still has a native key equivalent: ${JSON.stringify(it)}`);
    else assert(it.accel === key && it.reg === false, `${label}: ${JSON.stringify(it)}`);
  }
  const erase = (await menuItems('Edit')).find((i) => i.label.startsWith('Erase Selection'));
  assert(process.platform !== 'darwin' || (!erase.accel && erase.label.includes('⌫')), 'Erase Selection keeps a native Backspace: ' + JSON.stringify(erase));
  const mod = tools.find((i) => i.label === 'Test Mod');
  assert(mod.accel === 'CmdOrCtrl+Alt+Shift+9' && mod.reg !== false, 'modifier accelerator not registered: ' + JSON.stringify(mod));
  const spaced = tools.find((i) => i.label.startsWith('Test Spaced'));
  same([spaced.label, spaced.accel, spaced.reg], ['Test Spaced', 'CmdOrCtrl+Shift+K', true], 'accelerator written with spaces');
  if (process.platform === 'darwin') same(tools.filter((i) => /^Test (Space|Esc) /.test(i.label)).map((i) => [i.label, i.accel]), [['Test Space  Space', null], ['Test Esc  ⎋', null]], 'Space / Esc labels');
  // unsupported accelerators and keys fail at registerFeature, and nothing is registered
  const bad = await t.eval(() => {
    const out = [];
    const reg = (def) => { try { window.__ls.features.registerFeature(def); out.push('registered ' + def.id); } catch (e) { out.push(e.message); } };
    reg({ id: 'p100bad1', menu: [{ menu: 'View', label: 'Frob', cmd: 'p100.count', accelerator: 'CmdOrCtrl+Frob' }] });
    reg({ id: 'p100bad2', keys: { 'Hyper+k': 'p100.count' } });
    reg({ id: 'p100bad3', menu: [{ menu: 'View', label: 'Twice', cmd: 'p100.count', accelerator: 'Shift+Shift+K' }] });
    reg({ id: 'p100bad1' });
    return out;
  });
  same(bad, ['feature p100bad1: unsupported accelerator "CmdOrCtrl+Frob" on "Frob"', 'feature p100bad2: unsupported key "Hyper+k"', 'feature p100bad3: unsupported accelerator "Shift+Shift+K" on "Twice"', 'registered p100bad1'], 'registerFeature checks');
  // the renderer runs the bare key when not typing, and types it while editing text
  await t.eval(() => document.activeElement?.blur());
  await t.key('4');
  assert((await t.eval(() => window.__four)) === 1, 'bare key 4 did not run its command');
  await t.key('Space');
  await t.key('Escape');
  same(await t.eval(() => [window.__space, window.__esc]), [1, 1], 'Space and Esc bare keys');
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[2], false));
  await t.idle();
  await t.tool('text');
  await t.click(2, 200, 200);
  assert(await t.eval(() => !!document.activeElement?.closest('.text-editor')), 'editor not focused for the typing check');
  for (const k of ['4', 'v', 'l', 't']) await t.key(k);
  same(await t.eval(() => [window.__four, window.__ls.tool]), [1, 'text'], 'bare keys while typing');
  assert((await t.editorText()).join('').includes('4vlt'), 'keys not typed: ' + (await t.editorText()).join('|'));
  await t.eval(() => window.__ls.features.commitText());
  await t.idle();
  await t.tool('move');

  // a feature entry only ever sends its command to a document window's renderer
  await t.app.evaluate(({ BrowserWindow }) => (globalThis.__fakeTutorial = new BrowserWindow({ show: false })));
  const tabCount = () => t.eval(() => document.querySelectorAll('#tabs .tab').length);
  const tabs0 = await tabCount();
  await clickMenu('File', 'Test Close', 'fake');
  await clickMenu('Lasso Pro', 'Test App Item', 'fake');
  await t.idle();
  same(await t.app.evaluate(() => globalThis.__fakeTutorial.isDestroyed()), false, 'feature entry closed a non-document window');
  same([await tabCount(), await t.eval(() => window.__count)], [tabs0, 0], 'feature entries on a non-document window');
  await clickMenu('Lasso Pro', 'Test App Item');
  await clickMenu('Extras', 'Test New Menu');
  await t.idle();
  assert((await t.eval(() => window.__count)) === 2, 'feature entries did not reach the document window');
  await t.app.evaluate(() => globalThis.__fakeTutorial.destroy());

  // 13. the menu payload is validated; junk never breaks the menu
  await t.eval(() => window.host.setFeatureMenu('junk'));
  await t.eval(() => window.host.feat('ping')); // the junk message was handled before this reply
  const kept = await menuItems('View');
  assert(kept.some((i) => i.label === 'Go to Page…') && (await menuItems('Tools')).some((i) => i.label.startsWith('Test Four')), 'a non-array payload changed the menu: ' + JSON.stringify(kept.map((i) => i.label)));
  await t.eval(() => window.host.setFeatureMenu([
    null, [1], 'x',
    { menu: 'View', label: 5, cmd: 'p100.count' },
    { menu: 'View', label: 'Bad Accel', cmd: 'p100.count', accelerator: {} },
    { menu: 'View', label: 'Bad Sep', cmd: 'p100.count', separatorBefore: 'yes' },
    { menu: 'View', label: 'No Cmd' },
    { menu: 'View', label: 'Bad Key', cmd: 'p100.count', accelerator: 'CmdOrCtrl+Frob' },
    { menu: 'View', label: 'Good Item', cmd: 'p100.count', accelerator: null, separatorBefore: false },
  ]));
  const v2 = await waitMenu('View', 'Good Item');
  same(v2.filter((i) => /Bad|No Cmd|Go to Page|^5$/.test(i.label)).map((i) => i.label), [], 'invalid entries kept');
  same(await mainErrors(), [], 'main-process errors after junk payloads');
  await t.eval(() => window.__ls.features.registerFeature({ id: 'p100resend' })); // resends the real list
  await waitMenu('View', 'Go to Page…');

  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p100 ok');
};
