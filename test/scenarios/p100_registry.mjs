// Feature registry: menu merge and validation, feature commands and arguments, dialogs,
// exact event sequences, overlay painter, sidebar tab, host.feat round trip.
// (view-visible / view-hidden / page-current / pages-changed are tested by the performance scenario.)
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { TMP } from '../tmp.mjs';
import { gsRender, pixels } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const same = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m}\n  got  ${JSON.stringify(a)}\n  want ${JSON.stringify(b)}`);
export default async ({ launch, OUT }) => {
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
  // with the queue idle, no drag and no dialog, nothing may be left waiting (a macrotask on)
  const noStuckWaiters = async (label) => {
    await t.eval(() => new Promise((r) => setTimeout(r, 0)));
    same(await t.eval(() => { const h = window.__ls._held(); return h.drag || h.waiting || document.querySelector('#modal-root .modal-bg') ? 'busy' : h.waiters; }), 0, 'waiters left behind after ' + label);
  };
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
  // (w4-h: with a document open it puts the focus in the title-bar page box, selected)
  await clickMenu('View', 'Go to Page…');
  await t.win.waitForFunction(() => document.activeElement?.id === 'nav-page-box', null, { timeout: 5000 });
  await t.win.keyboard.type('3');
  await t.win.keyboard.press('Enter');
  await t.idle();
  assert((await curIdx()) === 2, 'page.goto did not go to page 3: ' + (await curIdx()));
  // the prompt itself (page.prompt) is the dialog the checks below use
  await t.eval(() => window.__ls.run('page.prompt'));
  await t.win.waitForSelector('#modal-root [data-in]', { timeout: 5000 });
  assert(await t.eval(() => document.activeElement?.matches('#modal-root [data-in]')), 'prompt input does not have focus');
  await t.win.fill('#modal-root [data-in]', '3');
  await t.win.click('#modal-root [data-ok]');
  await t.idle();
  assert((await curIdx()) === 2, 'page.prompt did not go to page 3: ' + (await curIdx()));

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
  await t.eval(() => window.__ls.run('page.prompt'));
  await t.win.waitForSelector('#modal-root [data-in]');
  await t.eval(() => { window.__ls.features.guard(window.__ls.commands['page.prompt'])(); }); // as a feature would open it (runCommand refuses while a dialog is open)
  await t.win.waitForTimeout(200);
  assert((await modalOpen()) === 1, 'two prompts on screen');
  // a command (menu, key) while a dialog is open is refused: the dialog stays, nothing queued
  await t.eval(() => window.__ls.run('page.prompt'));
  await t.eval(() => window.__ls.run('blankPage'));
  await t.win.waitForTimeout(100);
  same([await modalOpen(), await pending(), await t.eval(() => window.__ls.doc.pages.length)], [1, 1, 3], 'commands while a dialog is open');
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
  await t.eval(() => { window.__ls.features.guard(window.__ls.commands['page.prompt'])(); }); // as a feature would open it (runCommand refuses while a dialog is open)
  await t.win.waitForTimeout(100);
  same([await modalOpen(), await pending(), /Go to page/.test(await dialogTitle())], [1, 1, true], 'Go to Page replacing New Signature');
  await t.win.click('#modal-root [data-x]');
  await t.idle();
  same(await pending(), 0, 'pending after Go to Page replaced New Signature');
  await t.eval(() => window.__ls.run('page.prompt'));
  await t.win.waitForSelector('#modal-root [data-in]');
  await t.eval(() => { window.__ls.features.guard(window.__ls.newSignature)(); });
  await t.win.waitForTimeout(100);
  same([await dialogTitle(), await pending()], ['New signature', 1], 'New Signature replacing Go to Page');
  await t.win.keyboard.press('Escape');
  await t.idle();
  same([await modalOpen(), await pending(), await t.eval(() => window.__ls.tool)], [0, 0, 'move'], 'Escape on the signature dialog');
  await t.eval(() => window.__ls.run('page.prompt'));
  await t.win.waitForSelector('#modal-root [data-in]');
  await t.eval(() => window.__ls.note('Saved. A test warning.'));
  await t.win.waitForTimeout(100);
  same([await dialogTitle(), await pending()], ['Saved. A test warning.', 0], 'a save warning replacing a prompt');
  await t.eval(() => { window.__ls.features.guard(window.__ls.commands['page.prompt'])(); }); // as a feature would open it (runCommand refuses while a dialog is open)
  await t.win.waitForSelector('#modal-root [data-in]');
  same(await modalOpen(), 1, 'prompt replacing the note');
  await t.win.click('#modal-root [data-x]');
  await t.idle();
  same([await modalOpen(), await pending()], [0, 0], 'after the prompt that replaced the note');
  // the native Edit menu while a dialog has a field: Undo/Redo act on the field, never the document
  const histState = () => t.eval(() => [window.__ls.history.undoStack.length, window.__ls.history.redoStack.length, window.__ls.history.stateId]);
  await t.eval(() => window.__ls.features.mutate(() => { const ls = window.__ls; ls.features.history().push(); ls.doc.pages[0].objects = [...ls.doc.pages[0].objects]; })); // something to undo
  await t.idle();
  const h0 = await histState();
  await t.eval(() => { window.__ls.features.modal({ title: 'Field', body: '<input data-f>' }).then((v) => (window.__mres = v)); });
  await t.win.keyboard.type('abc');
  await clickMenu('Edit', 'Undo');
  await t.idle();
  same([await t.eval(() => document.querySelector('#modal-root [data-f]').value), await histState()], ['', h0], 'menu Undo in a dialog field');
  await clickMenu('Edit', 'Redo');
  await t.idle();
  same([await t.eval(() => document.querySelector('#modal-root [data-f]').value), await histState()], ['abc', h0], 'menu Redo in a dialog field');
  // Tab and ⇧Tab stay inside the dialog; the app behind it is inert
  await t.eval(() => document.querySelector('#modal-root [data-f]').focus());
  const focusName = () => t.eval(() => { const a = document.activeElement; return a.closest('#modal-root') ? a.dataset.f !== undefined ? 'field' : a.textContent : 'outside: ' + (a.id || a.className || a.tagName); });
  const order = [];
  for (const k of ['Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Tab', 'Tab']) {
    await t.win.keyboard.press(k);
    order.push(await focusName());
  }
  same(order, ['OK', 'Cancel', 'field', 'Cancel', 'OK'], 'Tab order inside the dialog');
  same(await t.eval(() => [document.getElementById('main').inert, document.getElementById('titlebar').inert]), [true, true], 'background inert while a dialog is open');
  await t.win.keyboard.press('Escape');
  await t.win.waitForTimeout(100);
  same(await t.eval(() => [window.__mres, document.getElementById('main').inert, document.getElementById('titlebar').inert]), [null, false, false], 'background back after the dialog');
  // typing in a field outside the page (a find bar): menu Undo is the field's
  await t.eval(() => { const i = document.createElement('input'); i.id = 'p100find'; document.getElementById('titlebar').appendChild(i); i.focus(); });
  await t.win.keyboard.type('xyz');
  await clickMenu('Edit', 'Undo');
  await t.idle();
  same([await t.eval(() => document.getElementById('p100find').value), await histState()], ['', h0], 'menu Undo while typing in a field');
  await t.eval(() => document.getElementById('p100find').remove());
  // a feature's contenteditable field, outside a dialog and inside one: Undo, Paste, Copy are the field's
  await t.eval(() => { const d = document.createElement('div'); d.id = 'p100edit'; d.contentEditable = 'true'; d.style.minWidth = '40px'; document.getElementById('titlebar').appendChild(d); d.focus(); });
  await t.win.keyboard.type('abc');
  await clickMenu('Edit', 'Undo');
  await t.idle();
  same([await t.eval(() => document.getElementById('p100edit').textContent), await histState()], ['', h0], 'menu Undo in a contenteditable field');
  const objs0 = await t.eval(() => window.__ls.doc.pages.map((p) => p.objects.length).join());
  await t.eval(() => (window.__ls.testClip = { text: 'Q' }));
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.paste()); // what the native Paste role does
  await t.idle();
  same([await t.eval(() => document.getElementById('p100edit').textContent), await t.eval(() => window.__ls.doc.pages.map((p) => p.objects.length).join())], ['Q', objs0], 'menu Paste in a contenteditable field');
  await t.eval(() => { const d = document.getElementById('p100edit'); getSelection().selectAllChildren(d); });
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.copy());
  await t.idle();
  same(await t.eval(() => window.__ls.testClip?.text), 'Q', 'menu Copy in a contenteditable field');
  await t.eval(() => document.getElementById('p100edit').remove());
  await t.eval(() => { window.__ls.features.modal({ title: 'Editable', body: '<div data-ce contenteditable="true" style="min-height:20px"></div>' }).then((v) => (window.__mres = v)); });
  await t.eval(() => document.querySelector('#modal-root [data-ce]').focus());
  await t.win.keyboard.type('xyz');
  await clickMenu('Edit', 'Undo');
  await t.idle();
  same([await t.eval(() => document.querySelector('#modal-root [data-ce]').textContent), await histState()], ['', h0], 'menu Undo in a contenteditable field in a dialog');
  await t.win.keyboard.press('Escape');
  // tab order skips tabindex=-1, inert and disabled controls
  await t.eval(() => { window.__ls.features.modal({ title: 'Order', body: '<input data-n="a"><input data-n="skip" tabindex="-1"><div inert><button data-n="inert">x</button></div><button data-n="off" disabled>y</button><input data-n="b">' }).then((v) => (window.__mres = v)); });
  const nameOf = () => t.eval(() => document.activeElement.dataset.n || document.activeElement.textContent);
  const seq = [await nameOf()];
  for (let i = 0; i < 4; i++) {
    await t.win.keyboard.press('Tab');
    seq.push(await nameOf());
  }
  same(seq, ['a', 'b', 'Cancel', 'OK', 'a'], 'tab order with tabindex=-1, inert and disabled controls');
  await t.win.keyboard.press('Escape');
  await t.win.waitForTimeout(100);
  // the browser's own order inside the dialog: positive tabindex first, a contenteditable field included
  await t.eval(() => { window.__ls.features.modal({ title: 'Order', body: '<input data-n="z"><input data-n="p" tabindex="1"><div data-n="ce" contenteditable="true" style="min-height:16px"></div>' }).then((v) => (window.__mres = v)); });
  const seq2 = [await nameOf()];
  for (let i = 0; i < 5; i++) {
    await t.win.keyboard.press('Tab');
    seq2.push(await nameOf());
  }
  same(seq2, ['z', 'ce', 'Cancel', 'OK', 'p', 'z'], 'tab order with a positive tabindex and a contenteditable field');
  await t.win.keyboard.press('Shift+Tab');
  same(await nameOf(), 'p', 'shift+Tab in that order');
  await t.win.keyboard.press('Shift+Tab');
  same(await nameOf(), 'OK', 'shift+Tab wraps to the end');
  await t.win.keyboard.press('Escape');
  await t.win.waitForTimeout(100);
  // the wrap lands on a radio group's checked button, as the browser's Tab would
  await t.eval(() => { window.__ls.features.modal({ title: 'Radios', body: '<input type="radio" name="r" data-n="r1"><input type="radio" name="r" data-n="r2" checked><input data-n="txt">', buttons: [] }).then((v) => (window.__mres = v)); });
  await t.eval(() => document.querySelector('#modal-root [data-n=txt]').focus());
  await t.win.keyboard.press('Tab');
  same(await nameOf(), 'r2', 'Tab wraps to the checked radio');
  await t.win.keyboard.press('Escape');
  await t.win.waitForTimeout(100);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  // drawing on the signature pad leaves focus outside any field: Escape still closes the
  // dialog and no app shortcut runs behind it
  await t.eval(() => window.__ls.setTool('sign'));
  await t.eval(() => { window.__ls.features.guard(window.__ls.newSignature)(); });
  await t.win.waitForSelector('#modal-root .sig-pad');
  const pad = await t.eval(() => { const r = document.querySelector('#modal-root .sig-pad').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.win.mouse.move(pad.x - 60, pad.y);
  await t.win.mouse.down();
  await t.win.mouse.move(pad.x + 60, pad.y + 10, { steps: 5 });
  await t.win.mouse.up();
  await t.eval(() => document.activeElement?.blur()); // focus on body, as the reviewer saw
  await t.win.keyboard.press('l'); // the Lasso key
  same([await t.eval(() => window.__ls.tool), await modalOpen()], ['sign', 1], 'an app shortcut ran behind the dialog');
  await t.win.keyboard.press('Escape');
  await t.idle();
  same([await modalOpen(), await pending(), await t.eval(() => window.__ls.tool)], [0, 0, 'sign'], 'Escape with focus on body');
  await t.eval(() => window.__ls.setTool('move'));
  // initial focus skips hidden and disabled controls
  await t.eval(() => { window.__ls.features.modal({ title: 'Focus', body: '<input data-a hidden><input data-b disabled><div hidden><input data-c></div><input data-d>' }).then((v) => (window.__mres = v)); });
  same(await t.eval(() => Object.keys(document.activeElement?.dataset || {})), ['d'], 'focus went to a hidden or disabled field');
  await t.win.keyboard.press('Escape');
  await t.win.waitForTimeout(100);
  same(await t.eval(() => [window.__mres, document.querySelectorAll('#modal-root .modal-bg').length]), [null, 0], 'Escape after focus skip');
  await t.eval(() => { window.__ls.features.modal({ title: 'Fieldset', body: '<fieldset disabled><input data-a></fieldset><input data-d>' }).then((v) => (window.__mres = v)); });
  same(await t.eval(() => Object.keys(document.activeElement?.dataset || {})), ['d'], 'focus went into a disabled fieldset');
  await t.win.keyboard.press('Escape');
  await t.eval(() => { window.__ls.features.modal({ title: 'Nothing to focus', body: '<input hidden>', buttons: [] }).then((v) => (window.__mres = v)); });
  same(await t.eval(() => document.activeElement?.className), 'modal-bg', 'a dialog with nothing focusable keeps focus');
  await t.win.keyboard.press('Escape');
  await t.win.waitForTimeout(100);
  same(await t.eval(() => [window.__mres, document.querySelectorAll('#modal-root .modal-bg').length]), [null, 0], 'Escape on a dialog with nothing focusable');

  await noStuckWaiters('section 4, dialogs');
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

  // 9. history and page-edited. history fires at the checkpoint (before the change) and after
  // undo/redo/rollback. page-edited fires a microtask after a page's objects/layers change; it
  // may show an intermediate state, but the last event for a page always shows its final state.
  await events();
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle();
  same(await events(), [['history']], 'blankPage: a checkpoint, no content edit');
  const blank = await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current));
  assert(blank === 2, 'blank page index ' + blank);
  await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), blank);
  await t.idle();
  // a page's state = the identities of its layers and objects arrays
  await t.eval(() => {
    const ids = new WeakMap();
    let n = 0;
    const id = (a) => (ids.has(a) ? ids.get(a) : (ids.set(a, ++n), n));
    window.__sig = (p) => id(p.layers) + '/' + id(p.objects);
    window.__snap = () => Object.fromEntries(window.__ls.doc.pages.map((p) => [p.id, window.__sig(p)]));
    window.__pe = [];
    window.__ls.features.on('page-edited', (p) => window.__pe.push([p.id, window.__sig(p)]));
  });
  // for every page: no two consecutive events alike, the last one is the final state, and a
  // page without events did not change
  const opCheck = async (name, act) => {
    await events();
    const before = await t.eval(() => (window.__pe.splice(0), window.__snap()));
    await act();
    await t.idle();
    const [pe, fin] = await t.eval(() => [window.__pe.splice(0), window.__snap()]);
    const by = {};
    for (const [id, sig] of pe) (by[id] ||= []).push(sig);
    for (const [id, sigs] of Object.entries(by)) {
      for (let i = 1; i < sigs.length; i++) assert(sigs[i] !== sigs[i - 1], `${name}: two events alike in a row ${JSON.stringify(sigs)}`);
      if (id in fin) assert(sigs.at(-1) === fin[id], `${name}: last event ${sigs.at(-1)} is not the final state ${fin[id]}`);
    }
    for (const id of Object.keys(fin)) if (!by[id]) assert(fin[id] === before[id], `${name}: page changed (${before[id]} -> ${fin[id]}) with no page-edited`);
    return { pe, hist: (await events()).filter((e) => e[0] === 'history').length };
  };
  const textOfLast = () => t.eval((i) => window.__ls.doc.pages[i].objects.at(-1).lines[0].runs.map((r) => r.text).join(''), blank);

  await t.tool('addtext'); // (w5-i: boxes on blank paper come from Add Text)
  await opCheck('new text', async () => {
    await t.click(blank, 120, 120);
    await t.type('Hello');
    await t.eval(() => window.__ls.features.commitText());
  });
  same(await textOfLast(), 'Hello', 'new text');
  const r1 = await opCheck('edit existing text', async () => {
    await t.eval((i) => { const ls = window.__ls, p = ls.doc.pages[i]; ls.features.editTextObject(p, p.objects.at(-1)); }, blank);
    await t.idle();
    assert(await t.eval(() => !!document.activeElement?.closest('.text-editor')), 'editor not focused');
    await t.win.keyboard.press('End');
    await t.type('X');
    await t.eval(() => window.__ls.features.commitText());
  });
  same([r1.pe.length, await textOfLast()], [1, 'HelloX'], 'edit existing text: one event, the new text');
  const r2 = await opCheck('cancelled edit', async () => {
    await t.eval((i) => { const ls = window.__ls, p = ls.doc.pages[i]; ls.features.editTextObject(p, p.objects.at(-1)); }, blank);
    await t.idle();
    await t.type('Y');
    await t.win.click('#panel [data-pcmd=textCancel]');
  });
  same([r2.pe.length, r2.hist, await textOfLast()], [0, 2, 'HelloX'], 'cancelled edit: checkpoint and rollback, page unchanged');
  await opCheck('undo', () => t.eval(() => window.__ls.run('undo')));
  same(await textOfLast(), 'Hello', 'undo');
  await opCheck('redo', () => t.eval(() => window.__ls.run('redo')));
  await opCheck('feature edit', () => t.eval((i) => window.__ls.features.mutate(() => {
    const ls = window.__ls, p = ls.doc.pages[i];
    ls.features.history().push();
    p.objects = p.objects.slice(0, -1);
    ls.features.refresh(p);
  }), blank));
  const addSquare = (x, y) => t.eval(([i, x, y]) => {
    const c = document.createElement('canvas');
    c.width = c.height = 80;
    const g = c.getContext('2d');
    g.fillStyle = '#d00';
    g.fillRect(0, 0, 80, 80);
    return window.__ls.features.addImageObject(c, 80, 80, { page: window.__ls.doc.pages[i], x, y }).then((o) => o.id);
  }, [blank, x, y]);
  await opCheck('add an image', () => addSquare(60, 60));
  await t.tool('marquee');
  await t.drag(blank, [[180, 180], [100, 100]]); // a selection over part of the image
  await opCheck('erase over an object', () => t.eval(() => window.__ls.run('delete')));
  await opCheck('add another image', () => addSquare(60, 250));
  await t.tool('heal');
  await opCheck('remove brush over an object', () => t.drag(blank, [[40, 290], [100, 290], [160, 290]]));
  await t.tool('marquee');
  await t.drag(blank, [[300, 300], [380, 380]]);
  await opCheck('lasso move', () => t.drag(blank, [[340, 340], [380, 380], [440, 440]]));
  // undo while the drag is still going; the lift was reported while the mouse was down
  await t.drag(blank, [[300, 500], [380, 580]]);
  await opCheck('undo mid lasso drag', async () => {
    const objs = await t.eval((i) => window.__ls.doc.pages[i].objects.length, blank);
    await t.move(blank, 340, 540);
    await t.win.mouse.down();
    await t.move(blank, 360, 560);
    await t.move(blank, 380, 580);
    await t.win.waitForFunction(([i, n]) => window.__ls.doc.pages[i].objects.length > n && !window.__ls.pending, [blank, objs]);
    await t.eval(() => new Promise((r) => setTimeout(r, 0)));
    assert(await t.eval(() => !!window.__ls.drag && window.__pe.length > 0), 'no page-edited while the drag was still going');
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    await t.win.mouse.up();
  });
  await t.drag(blank, [[500, 480], [560, 560]]);
  assert(await t.eval(() => !!window.__ls.sel), 'no selection for erase then undo');
  await opCheck('erase then undo at once', () => t.eval(() => { window.__ls.run('delete'); window.__ls.run('undo'); }));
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
  // a listener that edits another page during a flush: that change is reported too, never twice alike
  await opCheck('listener edit during a flush', () => t.eval(() => {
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
  }));
  assert(await t.eval(() => window.__ls.doc.pages[1].objects.some((o) => o.id === 'p100-listener')), 'listener edit missing');
  await opCheck('undo the listener test', () => t.eval(() => window.__ls.run('undo')));
  // a page edited and then deleted before the flush, brought back by undo: reported again
  const back = await opCheck('edit then delete before the flush', () => t.eval((i) => {
    const ls = window.__ls, p = ls.doc.pages[i];
    window.__gone = p.id;
    ls.history.push();
    p.objects = [...p.objects, { kind: 'image', id: 'p100-gone', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }];
    ls.history.push();
    ls.doc.pages = ls.doc.pages.filter((x) => x !== p);
    ls.features.refreshAll();
  }, blank));
  const goneId = await t.eval(() => window.__gone);
  assert(!back.pe.some(([id]) => id === goneId), 'a page that left before the flush was reported');
  const undone = await opCheck('undo brings the edited page back', () => t.eval(() => window.__ls.run('undo')));
  assert(await t.eval((i) => window.__ls.doc.pages[i].objects.some((o) => o.id === 'p100-gone'), blank), 'undo did not bring the page back');
  assert(undone.pe.some(([id]) => id === goneId), 'no page-edited for the page that came back with changed content');
  await opCheck('undo the edit too', () => t.eval(() => window.__ls.run('undo')));
  // two listeners, the first changes the page inline: the second never sees one state twice
  await opCheck('a listener changing the page inline', () => t.eval((i) => {
    const ls = window.__ls, p = ls.doc.pages[i];
    let once = false;
    window.__second = [];
    const offA = ls.features.on('page-edited', (q) => {
      if (q !== p || once) return;
      once = true;
      q.objects = [...q.objects, { kind: 'image', id: 'p100-inline', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }];
    });
    const offB = ls.features.on('page-edited', (q) => q === p && window.__second.push(window.__sig(q)));
    setTimeout(() => (offA(), offB()), 500);
    ls.history.push();
    p.objects = [...p.objects, { kind: 'image', id: 'p100-first', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }];
  }, blank));
  const second = await t.eval(() => window.__second);
  for (let i = 1; i < second.length; i++) assert(second[i] !== second[i - 1], 'the second listener saw one state twice: ' + JSON.stringify(second));
  same(second.at(-1), await t.eval((i) => window.__sig(window.__ls.doc.pages[i]), blank), 'the second listener\'s last event is the final state');
  await opCheck('undo the inline test', () => t.eval(() => window.__ls.run('undo')));
  // three listeners: the first changes the page, the second watches, the third changes it
  // back. The second's last event is still the final state.
  await opCheck('change, watch, change back', () => t.eval((i) => {
    const ls = window.__ls, p = ls.doc.pages[i];
    let a = false, c = false;
    window.__mid = [];
    const offs = [
      ls.features.on('page-edited', (q) => {
        if (q !== p || a) return;
        a = true;
        window.__orig = q.objects;
        q.objects = [...q.objects, { kind: 'image', id: 'p100-b', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }];
      }),
      ls.features.on('page-edited', (q) => q === p && window.__mid.push(window.__sig(q))),
      ls.features.on('page-edited', (q) => {
        if (q !== p || c) return;
        c = true;
        q.objects = window.__orig;
      }),
    ];
    setTimeout(() => offs.forEach((off) => off()), 500);
    ls.history.push();
    p.objects = [...p.objects, { kind: 'image', id: 'p100-a', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }];
  }, blank));
  const mid = await t.eval(() => window.__mid);
  for (let i = 1; i < mid.length; i++) assert(mid[i] !== mid[i - 1], 'the watching listener saw one state twice: ' + JSON.stringify(mid));
  same(mid.at(-1), await t.eval((i) => window.__sig(window.__ls.doc.pages[i]), blank), 'the watching listener\'s last event is the final state');
  await opCheck('undo the three-listener test', () => t.eval(() => window.__ls.run('undo')));
  // nothing holds an event back: within one macrotask of a change, while the editor is open,
  // during a drag (above), while a guarded job or busy() is still running
  const within = (setup) => t.eval(async ([i, setup]) => {
    const ls = window.__ls, p = ls.doc.pages[i];
    window.__pe.splice(0);
    let release;
    const hold = new Promise((r) => (release = r));
    if (setup === 'guard') ls.features.guard(() => hold)();
    if (setup === 'busy') ls.features.busy('Holding…', () => hold);
    p.objects = [...p.objects, { kind: 'image', id: 'p100-w-' + setup, x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }];
    await new Promise((r) => setTimeout(r, 0));
    const got = window.__pe.some(([id]) => id === p.id);
    p.objects = p.objects.filter((o) => o.id !== 'p100-w-' + setup);
    release();
    return got;
  }, [blank, setup]);
  for (const setup of ['plain', 'guard', 'busy']) assert(await within(setup), 'no page-edited within a macrotask: ' + setup);
  await t.idle();
  await t.tool('addtext'); // (w5-i: boxes on blank paper come from Add Text)
  await t.eval(() => window.__pe.splice(0));
  await t.click(blank, 230, 220);
  same(await t.eval((i) => [!!document.querySelector('.text-editor'), window.__pe.some(([id]) => id === window.__ls.doc.pages[i].id)], blank), [true, true], 'page-edited while the editor is open');
  await t.win.click('#panel [data-pcmd=textCancel]');
  await t.idle();
  await t.tool('move');

  // drags. While one is live nothing else changes the document; a cancel puts back exactly
  // the state at pointer-down; an ordinary drag commits exactly one undo step.
  await t.eval(() => window.addEventListener('pointermove', (e) => (window.__pid = e.pointerId)));
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle();
  const dp = await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current)); // a clean page for drags
  await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), dp);
  await t.idle();
  const st = (i) => t.eval((i) => {
    const ls = window.__ls, h = ls.history, p = ls.doc.pages[i];
    return { sig: window.__sig(p), rot: p.userRotation, pages: ls.doc.pages.length, undo: h.undoStack.length, redo: h.redoStack.length, stateId: h.stateId, sel: !!ls.sel, selObj: ls.selObj?.id || null, objs: p.objects.length };
  }, i);
  const dragOn = () => t.eval(() => !!window.__ls.drag);
  const startLift = async (alt) => {
    await t.eval(() => (window.__ls.selectObject(null), window.__ls.run('deselect'))); // a selected piece or selection under the press (or 8 px around it) would be dragged instead
    await t.tool('marquee');
    await t.drag(dp, [[100, 100], [180, 180]]);
    const before = await st(dp);
    assert(before.sel, 'no selection to lift');
    await t.move(dp, 140, 140);
    if (alt) await t.win.keyboard.down('Alt');
    await t.win.mouse.down();
    await t.move(dp, 160, 160);
    await t.move(dp, 180, 180);
    // the lift is done: its checkpoint is taken and the piece is on the page (it can bake
    // objects it overlaps, so the object count alone doesn't tell)
    await t.win.waitForFunction(([i, n]) => window.__ls.history.undoStack.length > n && window.__ls.doc.pages[i].objects.some((o) => o.fromSelection && !window.__ls.sel) && !window.__ls.pending, [dp, before.undo]);
    await t.idle(100);
    return before;
  };
  const endMouse = async (alt) => {
    await t.win.mouse.up();
    if (alt) await t.win.keyboard.up('Alt');
    await t.idle();
  };
  // every way out: everything back as at pointer-down, and the mouse-up after it does nothing
  for (const exit of ['Escape', 'pointercancel', 'lostpointercapture', 'missed release']) {
    const before = await startLift(true);
    assert(await t.eval(() => !!window.__ls.drag && document.getElementById('viewport').hasPointerCapture(window.__pid)), exit + ': drag not under way (or pointer not captured)');
    if (exit === 'Escape') await t.win.keyboard.press('Escape');
    if (exit === 'pointercancel') await t.eval(() => document.getElementById('viewport').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: window.__pid })));
    if (exit === 'lostpointercapture') {
      await t.eval(() => document.getElementById('viewport').releasePointerCapture(window.__pid));
      await t.move(dp, 185, 185); // Chromium delivers lostpointercapture with the next pointer event
    }
    // the button came up somewhere we never heard of: the next move has no button down
    if (exit === 'missed release') await t.eval(() => document.getElementById('viewport').dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: window.__pid, buttons: 0, clientX: 300, clientY: 300 })));
    await t.win.waitForFunction(() => !window.__ls.drag, null, { timeout: 3000 }).catch(() => {});
    await t.idle();
    same(await st(dp), before, exit + ': after the cancel');
    await endMouse(true);
    same(await st(dp), before, exit + ': the mouse-up after the cancel');
  }
  // the invariant: commands and keys are refused during a drag; Escape then restores all
  {
    const before = await startLift(false);
    await t.eval(() => { for (const c of ['rotatePage', 'deletePage', 'blankPage', 'duplicate', 'delete', 'selectAll', 'tool:move', 'zoomIn']) window.__ls.run(c); });
    for (const k of ['ArrowLeft', 'Backspace', 'Meta+d']) /* (a tool's key cancels: p389) */ await t.win.keyboard.press(k);
    await t.idle();
    const mid = await st(dp);
    same([mid.rot, mid.pages, await t.eval(() => window.__ls.tool), await dragOn()], [before.rot, before.pages, 'marquee', true], 'commands and keys during a drag');
    await t.win.keyboard.press('Escape');
    await t.idle();
    same(await st(dp), before, 'Escape after refused commands: rotation, cut-out, floating piece, history all back');
    await endMouse(false);
    same(await st(dp), before, 'mouse-up after that');
  }
  // a feature's mutate during a drag: the drag is cancelled (put back) first, then the edit runs
  {
    const before = await startLift(false);
    await t.eval((i) => window.__ls.features.mutate(() => {
      const ls = window.__ls, p = ls.doc.pages[i];
      ls.features.history().push();
      p.objects = [...p.objects, { kind: 'image', id: 'p100-feat', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }];
    }), dp);
    await t.idle();
    const after = await st(dp);
    same([await dragOn(), after.objs, after.undo, after.redo], [false, before.objs + 1, before.undo + 1, 0], 'a feature edit during a drag');
    await endMouse(false);
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    same((await st(dp)).objs, before.objs, 'feature edit undone');
  }
  // reviewer (3): ⌥-drag an object, Escape, mouse-up: no copy and no undo step left
  const addSquareOn = (i, x, y) => t.eval(([i, x, y]) => {
    const c = document.createElement('canvas');
    c.width = c.height = 80;
    const g = c.getContext('2d');
    g.fillStyle = '#d00';
    g.fillRect(0, 0, 80, 80);
    return window.__ls.features.addImageObject(c, 80, 80, { page: window.__ls.doc.pages[i], x, y }).then((o) => o.id);
  }, [i, x, y]);
  await addSquareOn(dp, 300, 100);
  await t.idle();
  await t.tool('move');
  {
    const before = await st(dp);
    await t.move(dp, 340, 140);
    await t.win.keyboard.down('Alt');
    await t.win.mouse.down();
    await t.move(dp, 360, 160);
    await t.move(dp, 380, 180);
    await t.win.keyboard.press('Escape');
    await t.idle();
    await endMouse(true);
    same(await st(dp), before, '⌥-drag of an object, Escape, mouse-up');
  }
  // reviewer (4): a resize handle drag; deleting its page is refused, the resize commits once
  const handleAt = (h) => t.eval((h) => { const r = document.querySelector(`.page [data-h=${h}]`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, h);
  const handleDrag = async (h, during) => {
    await t.click(dp, 340, 140); // select the square
    const a = await handleAt(h);
    await t.win.mouse.move(a.x, a.y);
    await t.win.mouse.down();
    await t.win.mouse.move(a.x + 15, a.y + 25, { steps: 4 });
    await during?.();
    await t.win.mouse.up();
    await t.idle();
  };
  {
    const before = await st(dp);
    await handleDrag('se', () => t.eval(() => window.__ls.run('deletePage')));
    const after = await st(dp);
    same([after.pages, after.undo - before.undo, after.objs], [before.pages, 1, before.objs], 'resize with a page delete refused');
    // the page taken away behind the app's back: the mouse-up cancels instead of committing
    const before2 = await st(dp);
    await handleDrag('se', () => t.eval((i) => { const ls = window.__ls, p = ls.doc.pages[i]; ls.doc.pages = ls.doc.pages.filter((x) => x !== p); }, dp));
    same(await st(dp), before2, 'resize whose page vanished: cancelled, page back');
  }
  // an ordinary drag of each kind commits exactly one undo step (a marquee none)
  const steps = async (name, act, want = 1) => {
    const u0 = (await st(dp)).undo;
    await act();
    await t.idle();
    same((await st(dp)).undo - u0, want, name + ': undo steps');
  };
  await steps('move an object', async () => { await t.tool('move'); await t.drag(dp, [[340, 140], [360, 160], [380, 180]]); });
  await steps('⌥-drag an object (copy)', async () => { await t.tool('move'); await t.drag(dp, [[380, 180], [400, 200], [420, 220]], ['Alt']); });
  await steps('resize handle', () => handleDrag('se'));
  await steps('rotate handle', () => handleDrag('rot'));
  await t.tool('marquee');
  await steps('marquee drawing', () => t.drag(dp, [[100, 400], [180, 480]]), 0);
  await steps('selection move', () => t.drag(dp, [[140, 440], [160, 460], [200, 500]]));
  await t.drag(dp, [[100, 560], [160, 600]]);
  await steps('selection ⌥-copy', () => t.drag(dp, [[130, 580], [150, 590], [170, 600]], ['Alt']));
  await t.tool('heal');
  await steps('remove brush stroke', () => t.drag(dp, [[460, 400], [500, 420], [540, 440]]));
  await t.eval(() => window.__ls.setTool('sign'));
  await steps('signature placement', () => t.click(dp, 480, 560));
  // blur evidence: blur, leaving the window and coming back, or releasing outside the window
  // don't end a drag; it commits as usual, except that a release where no page is (outside the
  // window) cancels it (W5-I r4: nothing lands where no page is)
  for (const how of ['blur', 'leave and return', 'release outside']) {
    await steps('selection move with ' + how, async () => {
      await startLift(false);
      if (how === 'blur') await t.eval(() => window.dispatchEvent(new Event('blur')));
      if (how !== 'blur') await t.win.mouse.move(-40, -40, { steps: 3 });
      if (how === 'leave and return') await t.move(dp, 200, 200);
      assert(await dragOn(), how + ': the drag ended');
      await endMouse(false);
      assert(!(await dragOn()), how + ': the release did not end the drag');
    }, how === 'release outside' ? 0 : 1);
  }
  await t.tool('move');
  await events();
  await t.eval(() => window.__pe.splice(0));

  // pure and provisional drags while an earlier edit runs: hold the edit queue with a
  // feature edit waiting on a gate
  const hold = (edit) => t.eval(([i, edit]) => {
    const ls = window.__ls;
    ls.features.mutate(() => new Promise((r) => (window.__gate = r)).then(() => {
      if (!edit) return;
      const p = ls.doc.pages[i];
      ls.features.history().push();
      p.objects = [...p.objects, { kind: 'image', id: 'p100-held', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }];
    }));
  }, [dp, edit]);
  const release = () => t.eval(() => window.__gate());
  const stroke = async (y, up = true) => {
    await t.move(dp, 380, y);
    await t.win.mouse.down();
    await t.move(dp, 420, y);
    await t.move(dp, 460, y);
    if (up) await t.win.mouse.up();
  };
  await t.tool('heal');
  {
    // two fast strokes (pure: they start at once) while an edit is running: both land, in
    // order, one undo step each
    const before = await st(dp);
    const layers0 = await t.eval((i) => window.__ls.doc.pages[i].layers.length, dp);
    await hold(false);
    await stroke(480);
    await stroke(510);
    same((await st(dp)).undo, before.undo, 'strokes made while an edit runs are queued behind it');
    await release();
    await t.idle();
    const after = await st(dp);
    same([after.undo - before.undo, (await t.eval((i) => window.__ls.doc.pages[i].layers.length, dp)) >= layers0 + 2], [2, true], 'two fast strokes both landed');
    // Escape during the second stroke (the first's edit still queued): the first lands, the second never does
    await hold(false);
    await stroke(540);
    await stroke(570, false);
    await t.win.keyboard.press('Escape');
    await t.win.mouse.up();
    await release();
    await t.idle();
    const after2 = await st(dp);
    // (a stroke over an object also bakes it into a layer, so count undo steps, not layers)
    same([after2.undo - after.undo, (await t.eval((i) => window.__ls.doc.pages[i].layers.length, dp)) > layers0 + 2], [1, true], 'Escape during the second stroke: the first landed, alone');
  }
  {
    // an earlier feature edit still running, a lift drag (provisional: it waits for the
    // queue, then starts with the button still down), Escape: the edit stays, the lift goes
    await t.eval(() => window.__ls.selectObject(null));
    await t.tool('marquee');
    await t.drag(dp, [[100, 300], [180, 380]]);
    const before = await st(dp);
    await hold(true);
    await t.move(dp, 140, 340);
    await t.win.mouse.down();
    same(await t.eval(() => [window.__ls._held().waiting, getComputedStyle(document.querySelector('.page')).cursor, !!window.__ls.drag]), [true, 'wait', false], 'a provisional drag waits for a busy queue');
    await t.move(dp, 160, 360);
    await release();
    await t.win.waitForFunction(() => !!window.__ls.drag);
    await t.move(dp, 170, 370);
    await t.move(dp, 180, 380);
    await t.win.waitForFunction(([i, n]) => window.__ls.history.undoStack.length > n + 1 && window.__ls.doc.pages[i].objects.some((o) => o.fromSelection) && !window.__ls.pending && !!window.__ls.drag, [dp, before.undo]);
    await t.win.keyboard.press('Escape');
    await t.idle();
    await endMouse(false);
    const after = await st(dp);
    same([after.undo - before.undo, await t.eval((i) => window.__ls.doc.pages[i].objects.some((o) => o.id === 'p100-held'), dp), after.sel], [1, true, true], 'Escape after an earlier edit: the edit stays');
  }
  // undo / redo during a drag only cancel it, like Escape (the redo branch stays)
  const sqId = await addSquareOn(dp, 360, 100); // a square to drag: press at (400, 140); (on its page all along: a drop where no page is cancels, W5-I r4)
  await t.idle();
  await t.eval(() => window.__ls.selectObject(null));
  await t.tool('move');
  {
    await t.eval((i) => window.__ls.features.mutate(() => { const ls = window.__ls, p = ls.doc.pages[i]; ls.features.history().push(); p.objects = [...p.objects]; }), dp);
    await t.idle();
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    const before = await st(dp);
    assert(before.redo >= 1, 'no redo branch to keep');
    await t.move(dp, 400, 140);
    await t.win.keyboard.down('Alt');
    await t.win.mouse.down();
    await t.move(dp, 420, 160);
    await t.move(dp, 440, 180);
    await clickMenu('Edit', 'Redo');
    await t.idle();
    same([await dragOn(), await st(dp)], [false, before], 'native Redo during an ⌥-drag only cancels it');
    await endMouse(true);
    same(await st(dp), before, 'and the mouse-up after it');
    await t.eval(() => window.__ls.run('redo'));
    await t.idle();
    same((await st(dp)).redo, before.redo - 1, 'the kept redo branch still redoes');
    const b3 = await st(dp);
    await t.move(dp, 400, 140);
    await t.win.mouse.down();
    await t.move(dp, 420, 160);
    await t.move(dp, 440, 180);
    await clickMenu('Edit', 'Undo');
    await t.idle();
    same([await dragOn(), await st(dp)], [false, b3], 'native Undo during a move only cancels it');
    await endMouse(false);
  }
  // other pointers: a second pointer's hover, release or cancel leaves the drag alone
  {
    await t.move(dp, 400, 140);
    await t.win.mouse.down();
    await t.move(dp, 420, 160);
    const lastOf = () => t.eval(() => { const L = window.__lsDragMove.last(); return { page: L.page, rect: L.rect }; });
    const l0 = await lastOf();
    const u0 = (await st(dp)).undo;
    await t.eval(() => {
      const v = document.getElementById('viewport');
      for (const type of ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) v.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 2, buttons: 0, clientX: 10, clientY: 10, pointerType: 'pen' }));
    });
    await t.idle();
    assert(await dragOn(), 'another pointer ended the drag');
    same(await lastOf(), l0, 'another pointer moved what is dragged');
    await t.move(dp, 440, 180);
    await endMouse(false);
    same((await st(dp)).undo - u0, 1, 'the drag still committed once');
  }
  // a plain click keeps no gesture snapshot (it would keep a closed document alive)
  await t.click(dp, 600, 300);
  same(await t.eval(() => window.__ls._held()), { from: false, drag: false, waiting: false, waiters: 0 }, 'state held after a plain click');
  const openExternal = (name) => t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), new URL('../fixtures/' + name, import.meta.url).pathname);
  // a provisional drag pressed while the edit queue is busy
  const sqCenter = () => t.eval(([i, id]) => { const o = window.__ls.doc.pages[i].objects.find((x) => x.id === id); return [o.x + o.w / 2, o.y + o.h / 2]; }, [dp, sqId]);
  const pressSquare = async () => {
    const [x, y] = await sqCenter();
    await t.move(dp, x, y);
    await t.win.mouse.down();
    return [x, y];
  };
  await t.tool('move');
  await t.eval(() => window.__ls.selectObject(null));
  {
    // the button is still down when the queue clears: the drag starts there and commits once
    const before = await st(dp);
    await hold(false);
    const [x, y] = await pressSquare();
    same(await t.eval(() => [window.__ls._held().waiting, !!window.__ls.drag]), [true, false], 'an object drag waits for a busy queue');
    await release();
    await t.win.waitForFunction(() => !!window.__ls.drag);
    await t.move(dp, x + 20, y + 20);
    await t.move(dp, x + 30, y + 30);
    await endMouse(false);
    same((await st(dp)).undo - before.undo, 1, 'a waiting drag that started commits once');
  }
  // ...and is dropped (no click, no drag) when anything changed before the queue cleared
  for (const how of ['released first', 'tool change', 'scroll', 'Escape']) {
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), dp);
    await t.idle();
    await t.tool('move');
    await t.eval(() => window.__ls.selectObject(null));
    const before = await st(dp);
    await hold(false);
    await pressSquare();
    assert(await t.eval(() => window.__ls._held().waiting), how + ': not waiting');
    if (how === 'released first') await t.win.mouse.up();
    if (how === 'tool change') await t.win.keyboard.press('l');
    if (how === 'scroll') await t.eval(() => (document.getElementById('viewport').scrollTop += 300));
    if (how === 'Escape') {
      await t.win.keyboard.press('Escape');
      same(await t.eval(() => window.__ls._held()), { from: false, drag: false, waiting: false, waiters: 0 }, 'no waiter left after Escape');
    }
    await release();
    await t.idle();
    const after = await st(dp);
    same([await dragOn(), after.undo - before.undo, after.sig, after.selObj], [false, 0, before.sig, null], 'waiting drag dropped: ' + how);
    if (how !== 'released first') await t.win.mouse.up();
    await t.idle();
    same([await dragOn(), (await st(dp)).sig], [false, before.sig], 'and the release after it: ' + how);
  }
  await t.tool('move');
  await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), dp);
  await t.idle();
  // clicks are handled as they happen, even with an edit running: double-click opens the
  // text editor once and it stays open
  await t.tool('addtext'); // (w5-i: boxes on blank paper come from Add Text)
  await t.click(dp, 230, 450);
  await t.type('Dbl');
  await t.eval(() => window.__ls.features.commitText());
  await t.idle();
  await t.tool('move');
  await t.eval(() => window.__ls.selectObject(null));
  {
    const o = await t.eval((i) => { const o = window.__ls.doc.pages[i].objects.at(-1); return [o.x + o.w / 2, o.y + o.h / 2]; }, dp);
    await hold(false);
    const c = await t.pt(dp, o[0], o[1]);
    await t.win.mouse.dblclick(c.x, c.y);
    await t.win.waitForTimeout(200);
    await release();
    await t.idle();
    same([!!(await t.eval(() => document.querySelector('.text-editor'))), await dragOn()], [true, false], 'double-click with Move while an edit runs: the editor opens and stays open');
    await t.win.click('#panel [data-pcmd=textCancel]');
    await t.idle();
  }
  // an external open whose file is still loading when a drag or a dialog starts: the new
  // document comes forward only after it ends
  const gateLoad = () => t.app.evaluate(({ ipcMain }) => {
    const fs = process.getBuiltinModule('fs'), path = process.getBuiltinModule('path');
    globalThis.__loadGate = new Promise((r) => (globalThis.__openLoad = r));
    ipcMain.removeHandler('load-file');
    ipcMain.handle('load-file', async (_e, p) => { await globalThis.__loadGate; return { name: path.basename(p), path: p, kind: 'pdf', bytes: fs.readFileSync(p) }; });
  });
  const openLoad = () => t.app.evaluate(() => globalThis.__openLoad());
  {
    const docName = await t.eval(() => window.__ls.doc.name);
    const before = await st(dp);
    await gateLoad();
    await openExternal('rotated.pdf');
    await t.win.waitForTimeout(300); // the request is in, the file loading
    await t.tool('heal');
    await t.move(dp, 380, 590);
    await t.win.mouse.down();
    await t.move(dp, 420, 590);
    await openLoad();
    await t.win.waitForTimeout(800);
    same([await t.eval(() => window.__ls.doc.name), await dragOn()], [docName, true], 'a document that finished loading during a stroke waits for it');
    await t.move(dp, 460, 590);
    await t.win.mouse.up();
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'rotated.pdf', null, { timeout: 15000 });
    await t.idle();
    await t.eval(() => window.__ls.run('closeTab'));
    await t.win.waitForFunction((n) => window.__ls.doc?.name === n, docName);
    await t.idle();
    same((await st(dp)).undo - before.undo, 1, 'the stroke landed in its own document');
    // the other order: a dialog opens while the file loads
    await gateLoad();
    await openExternal('rotated.pdf');
    await t.win.waitForTimeout(300);
    await t.eval(() => { window.__ls.features.modal({ title: 'Feature dialog' }); });
    await openLoad();
    await t.win.waitForTimeout(800);
    same([await t.eval(() => window.__ls.doc.name), await modalOpen()], [docName, 1], 'a document that finished loading under a dialog waits for it');
    await t.win.keyboard.press('Escape');
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'rotated.pdf', null, { timeout: 15000 });
    await t.idle();
    await t.eval(() => window.__ls.run('closeTab'));
    await t.win.waitForFunction((n) => window.__ls.doc?.name === n, docName);
    await t.idle();
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), dp);
    await t.idle();
    await t.tool('move');
  }
  // invariant 1: opening the text editor is an edit too. A queued edit lands first, so
  // Cancel Text only rolls back the text edit.
  {
    await t.tool('move');
    await t.eval(() => window.__ls.selectObject(null));
    const o = await t.eval((i) => { const o = window.__ls.doc.pages[i].objects.find((x) => x.kind === 'text'); return [o.x + o.w / 2, o.y + o.h / 2]; }, dp);
    const before = await st(dp);
    await t.eval((i) => {
      const ls = window.__ls;
      ls.features.mutate(() => new Promise((r) => (window.__gate = r)).then(() => {
        const p = ls.doc.pages[i];
        ls.features.history().push();
        p.layers = [...p.layers, { kind: 'patch', id: 'p100-slow', x: 0, y: 0, w: 1, h: 1, canvas: document.createElement('canvas') }];
      }));
    }, dp);
    const c = await t.pt(dp, o[0], o[1]);
    await t.win.mouse.dblclick(c.x, c.y);
    await t.win.waitForTimeout(150);
    await release();
    await t.idle();
    assert(await t.eval(() => !!document.querySelector('.text-editor')), 'the editor did not open after the queued edit');
    await t.win.click('#panel [data-pcmd=textCancel]');
    await t.idle();
    const after = await st(dp);
    same([after.undo - before.undo, await t.eval((i) => window.__ls.doc.pages[i].layers.some((l) => l.id === 'p100-slow'), dp)], [1, true], 'Cancel Text after a queued edit keeps that edit');
  }
  // a waiting resize is dropped by a scroll or a zoom, never started against a moved handle
  for (const how of ['scroll', 'zoom']) {
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), dp);
    await t.idle();
    await t.tool('move');
    const [x, y] = await sqCenter();
    await t.click(dp, x, y); // select the square: its handles show
    const before = await st(dp);
    const w0 = await t.eval(([i, id]) => window.__ls.doc.pages[i].objects.find((o) => o.id === id).w, [dp, sqId]);
    await hold(false);
    const a = await handleAt('se');
    await t.win.mouse.move(a.x, a.y);
    await t.win.mouse.down();
    assert(await t.eval(() => window.__ls._held().waiting), how + ': resize not waiting');
    same(await t.eval(() => getComputedStyle(document.querySelector('.page [data-h=se]')).cursor), 'wait', 'the wait cursor over a handle');
    if (how === 'scroll') await t.eval(() => (document.getElementById('viewport').scrollTop += 50));
    else {
      await t.win.keyboard.down('Meta');
      await t.win.mouse.wheel(0, -60);
      await t.win.keyboard.up('Meta');
    }
    await t.win.waitForTimeout(100);
    await release();
    await t.idle();
    await t.win.mouse.move(a.x + 10, a.y + 10, { steps: 3 });
    await t.win.mouse.up();
    await t.idle();
    const after = await st(dp);
    same([after.undo - before.undo, await t.eval(([i, id]) => window.__ls.doc.pages[i].objects.find((o) => o.id === id).w, [dp, sqId])], [0, w0], 'a waiting resize after a ' + how);
    await t.eval(() => window.__ls.run('zoomFit'));
    await t.idle();
  }
  // a waiting selection drag whose selection a queued edit replaced, or with Space pressed
  // meanwhile, or whose release we never saw: dropped
  await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), dp);
  await t.idle();
  for (const how of ['selection replaced', 'space', 'missed release']) {
    await t.eval(() => window.__ls.selectObject(null));
    await t.eval(() => window.__ls.run('deselect')); // (the next marquee starts exactly on the old one's corner: in it or not by a rounding)
    await t.tool('marquee');
    await t.drag(dp, [[100, 300], [180, 380]]);
    const before = await st(dp);
    await t.eval(([i, how]) => {
      const ls = window.__ls;
      ls.features.mutate(() => new Promise((r) => (window.__gate = r)).then(() => {
        if (how === 'selection replaced') ls.sel = { ...ls.sel }; // same mask, a new selection
      }));
    }, [dp, how]);
    await t.move(dp, 140, 340);
    await t.win.mouse.down();
    assert(await t.eval(() => window.__ls._held().waiting), how + ': not waiting');
    if (how === 'space') await t.win.keyboard.down('Space');
    if (how === 'missed release') {
      await t.eval(() => document.getElementById('viewport').dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: window.__pid, buttons: 0, clientX: 10, clientY: 10 })));
      same(await t.eval(() => window.__ls._held().waiting), false, 'a missed release drops the wait at once');
    }
    await release();
    await t.idle();
    await t.move(dp, 160, 360);
    await t.move(dp, 180, 380);
    same([await dragOn(), (await st(dp)).undo - before.undo], [false, 0], 'waiting selection drag: ' + how);
    if (how === 'space') await t.win.keyboard.up('Space');
    await t.win.mouse.up();
    await t.idle();
  }
  // Escape while drawing a marquee keeps the selected object
  {
    await t.tool('move');
    const [x, y] = await sqCenter();
    await t.click(dp, x, y);
    const sel = await t.eval(() => window.__ls.selObj?.id);
    assert(sel, 'nothing selected');
    await t.tool('marquee');
    await t.move(dp, 440, 520); // (clear of the selection bar of the selection left from above)
    await t.win.mouse.down();
    await t.move(dp, 480, 560);
    await t.win.keyboard.press('Escape');
    await t.win.mouse.up();
    await t.idle();
    same(await t.eval(() => window.__ls.selObj?.id), sel, 'Escape on a marquee keeps the selected object');
  }
  // a panel button pressed by another pointer during a drag is refused
  {
    await t.tool('move');
    const before = await st(dp);
    const [sx, sy] = await pressSquare();
    await t.move(dp, sx + 20, sy + 20);
    await t.eval(() => document.querySelector('#panel [data-pcmd=objDelete]')?.click());
    await t.idle();
    same([await dragOn(), (await st(dp)).objs], [true, before.objs], 'panel Delete during a drag');
    await endMouse(false);
    same((await st(dp)).undo - before.undo, 1, 'the drag committed once');
  }
  // invariant 2: a stroke or marquee on a page that a queued Delete Page removes is dropped
  for (const tool of ['heal', 'marquee']) {
    await t.eval(() => window.__ls.run('blankPage'));
    await t.idle();
    const gone = await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current));
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), gone);
    await t.idle();
    const before = await t.eval(() => [window.__ls.history.undoStack.length, window.__ls.doc.pages.length]);
    await hold(false);
    await t.eval(() => window.__ls.run('deletePage')); // queued behind the hold
    await t.tool(tool);
    await t.move(gone, 200, 200);
    await t.win.mouse.down();
    await t.move(gone, 260, 240);
    await t.move(gone, 300, 280);
    await release();
    await t.win.waitForFunction((n) => window.__ls.doc.pages.length === n - 1, before[1]);
    await t.idle();
    await t.win.mouse.up();
    await t.idle();
    // (only the delete's undo step; no selection pointing at the removed page)
    const after = await t.eval(() => [window.__ls.history.undoStack.length, window.__ls.doc.pages.length, !window.__ls.sel || window.__ls.doc.pages.includes(window.__ls.sel.page)]);
    same(after, [before[0] + 1, before[1] - 1, true], tool + ' on a page that a queued Delete Page removed');
    await t.eval(() => window.__ls.run('undo')); // the page back
    await t.idle();
    await t.eval(() => window.__ls.run('undo')); // and the blank page gone
    await t.idle();
  }
  // a queued edit whose page is gone when its turn comes is skipped, with a note
  {
    await t.eval(() => window.__ls.run('blankPage'));
    await t.idle();
    const n0 = await t.eval(() => [window.__ls.history.undoStack.length, window.__ls.doc.pages.length]);
    await hold(false);
    await t.eval(async () => {
      const ls = window.__ls, p = ls.current;
      window.__ran = false;
      ls.run('deletePage');
      await new Promise((r) => setTimeout(r, 0)); // the delete is queued (behind the hold)
      // a feature edit that names its page: never runs once the page is gone
      ls.features.mutate(({ history, page }) => { window.__ran = true; history.push(); page.objects = [...page.objects]; }, { doc: ls.doc, page: p });
    });
    await t.eval(() => {
      const ls = window.__ls, p = ls.current;
      window.__ls.features.addImageObject(document.createElement('canvas'), 5, 5, { page: p, x: 5, y: 5 }).then((o) => (window.__added = o ?? null));
    });
    await release();
    await t.idle();
    same([await t.eval(() => window.__added), await t.eval(() => window.__ran), (await t.eval(() => window.__ls.history.undoStack.length)) - n0[0], /page was removed/.test(await t.eval(() => document.getElementById('toast').textContent))], [null, false, 1, true], 'queued edits for a removed page are skipped: only Delete Page is an undo step');
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), dp);
    await t.idle();
  }
  // an image paste lands where the pointer was at the paste, even if it moves while the
  // image decodes (its slot in the queue is taken at the paste)
  {
    // a big image, so decoding it takes a while (the old code read the pointer after it)
    await t.eval(async () => {
      const c = document.createElement('canvas');
      c.width = c.height = 3000;
      const g = c.getContext('2d');
      const img = g.createImageData(3000, 3000);
      for (let i = 0; i < img.data.length; i += 4) img.data[i] = (i * 7919) & 255, img.data[i + 3] = 255;
      g.putImageData(img, 0, 0);
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      window.__ls.clip = null;
      window.__ls.testClip = { png: new Uint8Array(await blob.arrayBuffer()) };
    });
    await t.eval(() => window.__ls.run('deselect'));
    const before = await st(dp);
    await t.move(dp, 480, 300);
    await t.win.keyboard.press('Meta+v');
    await t.move(dp, 150, 520); // the pointer moves on while the image decodes
    await t.idle();
    // where it should be: centered on the paste point, then kept on the page (it is big)
    const o = await t.eval((i) => {
      const p = window.__ls.doc.pages[i], o = p.objects.at(-1);
      const cl = (v, a, b) => Math.max(a, Math.min(b, v));
      const want = [cl(480 - o.w / 2, Math.min(0, p.width - o.w), Math.max(0, p.width - o.w)) + o.w / 2, cl(300 - o.h / 2, Math.min(0, p.height - o.h), Math.max(0, p.height - o.h)) + o.h / 2];
      return [o.x + o.w / 2, o.y + o.h / 2, ...want];
    }, dp);
    same([(await st(dp)).undo - before.undo, Math.abs(o[0] - o[2]) < 2 && Math.abs(o[1] - o[3]) < 2], [1, true], 'paste lands at the pointer of the paste: ' + o);
    await t.eval(() => window.__ls.run('undo')); // (the big image would cover what comes next)
    await t.idle();
  }
  // a queued paste of copied text stays text when another copy is made before it runs
  {
    await t.tool('move');
    const tc = await t.eval((i) => { const o = window.__ls.doc.pages[i].objects.find((x) => x.kind === 'text'); return [o.x + o.w / 2, o.y + o.h / 2]; }, dp);
    await t.click(dp, tc[0], tc[1]);
    await t.key('Meta+c'); // copies the text object
    same(await t.eval(() => window.__ls.clip?.objs?.[0]?.kind), 'text', 'the text object was copied');
    const n0 = await t.eval((i) => window.__ls.doc.pages[i].objects.length, dp);
    await hold(false);
    await t.move(dp, 300, 450);
    await t.win.keyboard.press('Meta+v');
    await t.tool('marquee');
    await t.move(dp, 100, 100); // (raw mouse: t.drag would wait for the queued paste)
    await t.win.mouse.down();
    await t.move(dp, 130, 130);
    await t.move(dp, 160, 160);
    await t.win.mouse.up();
    await t.win.waitForTimeout(200);
    await t.win.keyboard.press('Meta+c'); // a later copy, of pixels, before the paste runs
    await t.win.waitForFunction(() => window.__ls.clip?.kind !== 'object', null, { timeout: 5000 }).catch(() => {});
    await release();
    await t.idle();
    same(await t.eval(([i, n]) => { const os = window.__ls.doc.pages[i].objects; return [os.length - n, os.at(-1).kind]; }, [dp, n0]), [1, 'text'], 'a queued text paste after a later copy');
    await t.eval(() => window.__ls.run('deselect'));
  }
  // Remove Background on a page that a queued Delete Page removes: skipped
  {
    await t.eval(() => window.__ls.run('blankPage'));
    await t.idle();
    const pi = await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current));
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), pi);
    await t.idle();
    await addSquareOn(pi, 100, 100);
    await t.idle();
    await t.tool('move');
    await t.click(pi, 140, 140);
    const u0 = await t.eval(() => window.__ls.history.undoStack.length);
    await hold(false);
    await t.eval(() => window.__ls.run('deletePage'));
    await t.eval(() => new Promise((r) => setTimeout(r, 0)));
    await t.eval(() => document.querySelector('#panel [data-pcmd=objKnockout]')?.click());
    await release();
    await t.idle();
    same((await t.eval(() => window.__ls.history.undoStack.length)) - u0, 1, 'Remove Background on a removed page: only the delete');
    for (let k = 0; k < 3; k++) {
      await t.eval(() => window.__ls.run('undo'));
      await t.idle();
    }
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), dp);
    await t.idle();
  }
  // a panel field edit applies to the object the panel was for, even when a click on blank
  // page space deselects it right after (the field's change fires on that click's blur)
  {
    await t.tool('move');
    const [x, y] = await sqCenter();
    await t.click(dp, x, y);
    const before = await st(dp);
    const x0 = await t.eval(([i, id]) => window.__ls.doc.pages[i].objects.find((o) => o.id === id).x, [dp, sqId]);
    await t.eval(() => { const f = document.querySelector('#panel [data-f=x]'); f.focus(); f.value = ''; });
    await t.win.keyboard.type(String(Math.round(x0) + 40));
    await t.click(dp, 20, 20); // blank space: blur (change) and a deselect
    await t.idle();
    same([(await st(dp)).undo - before.undo, Math.round(await t.eval(([i, id]) => window.__ls.doc.pages[i].objects.find((o) => o.id === id).x, [dp, sqId])), await t.eval(() => window.__ls.selObj)], [1, Math.round(x0) + 40, null], 'a panel field edit followed by a click on blank space');
  }
  // a password-protected external open: its prompt waits for a live stroke and for an open
  // dialog, and the load itself starts only when nothing is live
  {
    const pw = TMP + 'p100_pw.pdf';
    execFileSync('qpdf', ['--encrypt', 'user', 'owner', '256', '--', new URL('../fixtures/word_letter.pdf', import.meta.url).pathname, pw]);
    const openPw = () => t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), pw);
    const before = await st(dp);
    await gateLoad();
    await openPw();
    await t.win.waitForTimeout(300);
    await t.tool('heal');
    await t.move(dp, 380, 590);
    await t.win.mouse.down();
    await t.move(dp, 420, 590);
    await openLoad();
    await t.win.waitForTimeout(800);
    same([await modalOpen(), await dragOn()], [0, true], 'the password prompt waits for a live stroke');
    await t.move(dp, 460, 590);
    await t.win.mouse.up();
    await t.win.waitForSelector('#modal-root input[type=password]');
    same((await st(dp)).undo - before.undo, 1, 'the stroke landed');
    await t.win.click('#modal-root [data-x]');
    await t.idle();
    // the other order: typing in a feature dialog when the file arrives
    await gateLoad();
    await openPw();
    await t.win.waitForTimeout(300);
    await t.eval(() => { window.__ls.features.modal({ title: 'Typing', body: '<input data-typing>' }); });
    await t.win.keyboard.type('abc');
    await openLoad();
    await t.win.waitForTimeout(800);
    same(await t.eval(() => [document.querySelectorAll('#modal-root .modal-bg').length, document.querySelector('#modal-root [data-typing]')?.value]), [1, 'abc'], 'the password prompt waits for an open dialog');
    await t.win.keyboard.press('Escape');
    await t.win.waitForSelector('#modal-root input[type=password]');
    await t.win.click('#modal-root [data-x]');
    await t.idle();
    await t.tool('move');
  }
  // an external open during a drag or a dialog waits; the drag commits into its own document
  {
    const docName = await t.eval(() => window.__ls.doc.name);
    await t.eval(() => window.__ls.selectObject(null));
    const before = await st(dp);
    const [sx, sy] = await pressSquare();
    await t.move(dp, sx + 20, sy + 20);
    await openExternal('rotated.pdf');
    await t.win.waitForTimeout(800);
    same([await t.eval(() => window.__ls.doc.name), await dragOn()], [docName, true], 'an external open during a drag waits');
    await t.move(dp, sx + 40, sy + 40);
    await t.win.mouse.up();
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'rotated.pdf', null, { timeout: 15000 });
    await t.idle();
    await t.eval(() => window.__ls.run('closeTab'));
    await t.win.waitForFunction((n) => window.__ls.doc?.name === n, docName);
    await t.idle();
    const after = await st(dp);
    same([after.undo - before.undo, after.objs], [1, before.objs], 'the drag committed into its own document');
    // a Go to Page prompt open: the open waits until it closes
    await t.eval(() => window.__ls.run('page.prompt'));
    await t.win.waitForSelector('#modal-root [data-in]');
    await openExternal('rotated.pdf');
    await t.win.waitForTimeout(800);
    same(await t.eval(() => window.__ls.doc.name), docName, 'an external open under a dialog waits');
    await t.win.click('#modal-root [data-x]');
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'rotated.pdf', null, { timeout: 15000 });
    await t.idle();
    await t.eval(() => window.__ls.run('closeTab'));
    await t.win.waitForFunction((n) => window.__ls.doc?.name === n, docName);
    await t.idle();
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), dp);
    await t.idle();
  }
  // the rest of the table (docs/ARCHITECTURE.md "Drags and dialogs")
  const midDrag = async (name, act, check) => {
    await t.tool('move');
    const before = await st(dp);
    // the square's center now (earlier drags moved it)
    const [cx, cy, ox] = await t.eval(([i, id]) => { const o = window.__ls.doc.pages[i].objects.find((x) => x.id === id); return [o.x + o.w / 2, o.y + o.h / 2, o.x]; }, [dp, sqId]);
    // (earlier drags left the square hanging off its page's right edge: with the navigator's rail
    // the view ends 60 px sooner, W5-J, so grab it by its left part and drag leftwards when its
    // middle is past the view's edge)
    const out = await t.eval(([i, x, y]) => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return window.__ls.toClient(i, x, y).x > r.left + v.clientWidth - 30; }, [dp, cx + 20, cy]);
    const gx = out ? ox + 4 : cx, dx = out ? -20 : 20;
    await t.move(dp, gx, cy);
    await t.win.mouse.down();
    await t.move(dp, gx + dx, cy + 20);
    assert(await dragOn(), name + ': no drag');
    await act();
    await t.idle();
    await check(before);
    await endMouse(false);
  };
  await midDrag('save-and-close (the close prompt\'s Save) cancels the drag, then runs', () => t.eval(() => {
    window.__sac = 0;
    window.__ls.commands['save-and-close'] = () => window.__sac++; // stub: the real one saves and closes the window
    window.__ls.run('save-and-close');
  }), async (before) => same([await dragOn(), await t.eval(() => window.__sac), await st(dp)], [false, 1, before], 'save-and-close during a drag'));
  await midDrag('a feature adds an image during a drag', () => t.eval((i) => window.__ls.features.addImageObject(document.createElement('canvas'), 10, 10, { page: window.__ls.doc.pages[i], x: 20, y: 20 }), dp), async (before) => {
    const after = await st(dp);
    same([await dragOn(), after.objs, after.undo], [false, before.objs + 1, before.undo + 1], 'addImageObject during a drag');
  });
  await midDrag('a dialog opens during a drag', () => t.eval(() => { window.__ls.features.askText('Feature question'); }), async (before) => {
    same([await dragOn(), await modalOpen(), await st(dp)], [false, 1, before], 'a dialog opening during a drag');
    await t.win.keyboard.press('Escape');
  });
  await midDrag('zoom (⌘-wheel) during a drag is harmless', async () => {
    await t.win.keyboard.down('Meta');
    await t.win.mouse.wheel(0, -100);
    await t.win.keyboard.up('Meta');
  }, async () => assert(await dragOn(), 'zoom ended the drag'));
  await t.eval(() => window.__ls.run('zoomFit'));
  await t.idle();
  // a feature edit while a dialog is open goes ahead; the dialog stays
  await t.eval(() => { window.__ls.features.modal({ title: 'Open' }); });
  await t.eval((i) => window.__ls.features.mutate(() => { const ls = window.__ls, p = ls.doc.pages[i]; ls.features.history().push(); p.objects = [...p.objects, { kind: 'image', id: 'p100-under', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }]; }), dp);
  await t.win.waitForTimeout(100);
  same([await modalOpen(), await t.eval((i) => window.__ls.doc.pages[i].objects.some((o) => o.id === 'p100-under'), dp)], [1, true], 'a feature edit under a dialog');
  await t.win.keyboard.press('Escape');
  await t.idle();
  await t.tool('move');

  // a page copied into a plain object still has layers and objects (not the store)
  same(await t.eval(() => { const p = window.__ls.doc.pages[0], c = { ...p }; return [Object.keys(p).filter((k) => /layers|objects/.test(k)), Object.keys(c).filter((k) => /layers|objects/.test(k)), c.objects === p.objects, c.layers === p.layers]; }), [['layers', 'objects'], ['layers', 'objects'], true, true], 'page copies');

  await noStuckWaiters('section 9, edits and drags');
  // 10. saved: the frozen checkpoint is on disk. An edit made after the save took its snapshot
  // (here: the moment it marks the snapshot as being saved, before encoding) is not in the file
  // and keeps the tab dirty.
  const out = TMP + 'p100_saved.pdf';
  const sq = await addSquare(480, 40);
  await t.idle();
  await t.eval(([i, id]) => {
    const ls = window.__ls;
    let v = ls.savingTop ?? null, done = false;
    Object.defineProperty(ls, 'savingTop', {
      configurable: true,
      get: () => v,
      set(x) {
        v = x;
        if (x == null || done) return;
        done = true;
        ls.features.mutate(() => {
          const p = ls.doc.pages[i];
          ls.features.history().push();
          p.objects = p.objects.filter((o) => o.id !== id);
          ls.features.refresh(p);
        });
      },
    });
  }, [blank, sq]);
  await t.eval((p) => (window.__ls.doc.savePath = p), out);
  await events();
  await t.eval(() => window.__ls.run('save'));
  await t.idle();
  same((await events()).map((e) => e[0]), ['history', 'page-edited', 'saved'], 'events of a save with an edit after its snapshot');
  const edited = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isDocumentEdited());
  same([await t.eval(([i, id]) => window.__ls.doc.pages[i].objects.some((o) => o.id === id), [blank, sq]), await edited()], [false, true], 'the live page after the edit');
  const png = gsRender(out, blank + 1, 72, OUT + 'p100_saved.png');
  const [px1] = pixels(png, [[520, 80]]);
  assert(px1[0] > 180 && px1[1] < 80 && px1[2] < 80, 'the saved file lost the square the snapshot had: ' + px1);
  await t.eval(() => { delete window.__ls.savingTop; window.__ls.savingTop = null; });
  await t.eval(() => window.__ls.run('undo')); // back to the saved state: clean again
  await t.idle();
  same(await edited(), false, 'undo back to the saved state');
  await events();
  await t.eval(() => window.__pe.splice(0));

  await noStuckWaiters('section 10, save');
  // 11. doc-open / doc-close, and editing embedded PDF text
  await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), new URL('../fixtures/word_letter.pdf', import.meta.url).pathname);
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf', null, { timeout: 15000 });
  await t.idle();
  same((await events()).filter((e) => e[0].startsWith('doc-')), [['doc-open', 'word_letter.pdf']], 'doc-open');
  // the PDF's own text: opening covers it and adds an editable copy (one event), cancelling
  // puts the page back (one event), committing gives one event with the new text
  await t.tool('text');
  const o1 = await opCheck('opening embedded text', () => t.click(0, 130, 792 - 607));
  assert(await t.eval(() => window.__ls.doc.pages[0].layers.length > 0), 'opening embedded text did not cover it');
  same([o1.pe.length, o1.hist], [1, 1], 'opening embedded text: events');
  const o2 = await opCheck('cancelling embedded text', () => t.win.click('#panel [data-pcmd=textCancel]'));
  same([o2.pe.length, o2.hist, await t.eval(() => window.__ls.doc.pages[0].layers.length)], [1, 1, 0], 'cancelling embedded text: events');
  const o3 = await opCheck('committing embedded text', async () => {
    await t.click(0, 130, 792 - 607);
    await t.type('Q');
    await t.eval(() => window.__ls.features.commitText());
  });
  same(o3.pe.length, 2, 'committing embedded text: open, then commit');
  assert(await t.eval(() => window.__ls.doc.pages[0].objects.some((o) => o.lines?.some((l) => l.runs.some((r) => r.text.includes('Q'))))), 'the new text is not on the page');
  await opCheck('undo of the embedded text edit', () => t.eval(() => window.__ls.run('undo')));
  // reviewer (8): a lifted selection carried over the other tab (which comes forward), then
  // Escape: the source tab's content, history and selection are all back
  await t.tool('marquee');
  await t.drag(0, [[400, 100], [480, 160]]);
  const src = await t.eval(() => { const ls = window.__ls, h = ls.history, p = ls.doc.pages[0]; return [window.__sig(p), h.undoStack.length, h.redoStack.length, h.stateId, !!ls.sel]; });
  await t.move(0, 440, 130);
  await t.win.mouse.down();
  await t.move(0, 450, 140);
  await t.move(0, 470, 150);
  await t.win.waitForFunction(() => window.__ls.history.undoStack.length > 0 && !window.__ls.pending);
  const tabEl = await t.eval(() => { const el = [...document.querySelectorAll('#tabs .tab')].find((x) => x._tab?.doc && x._tab.doc.name !== 'word_letter.pdf'); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.win.mouse.move(tabEl.x, tabEl.y, { steps: 5 });
  await t.win.waitForFunction(() => window.__ls.doc?.name !== 'word_letter.pdf', null, { timeout: 5000 });
  assert(await dragOn(), 'the carry ended when the other tab came forward');
  await t.win.keyboard.press('Escape');
  await t.idle();
  await t.win.mouse.up();
  await t.idle();
  await t.eval(() => window.__ls.run('nextTab'));
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
  await t.idle();
  same(await t.eval(() => { const ls = window.__ls, h = ls.history, p = ls.doc.pages[0]; return [window.__sig(p), h.undoStack.length, h.redoStack.length, h.stateId, !!ls.sel]; }), src, 'source tab after cancelling a carry into another tab');
  same(await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isDocumentEdited()), false, 'window still marked edited after the carry was cancelled (both tabs clean)');
  // the same carry, ended by the native Undo instead: only the drag is undone, never the
  // other tab's history
  const srcState = () => t.eval(() => { const ls = window.__ls, h = ls.history, p = ls.doc.pages[0]; return [window.__sig(p), h.undoStack.length, h.redoStack.length, h.stateId, !!ls.sel]; });
  const carryToOther = async () => {
    await t.move(0, 440, 130);
    await t.win.mouse.down();
    await t.move(0, 450, 140);
    await t.move(0, 470, 150);
    await t.win.waitForFunction(() => window.__ls.history.undoStack.length > 0 && !window.__ls.pending);
    await t.win.mouse.move(tabEl.x, tabEl.y, { steps: 5 });
    await t.win.waitForFunction(() => window.__ls.doc?.name !== 'word_letter.pdf', null, { timeout: 5000 });
  };
  const src2 = await srcState();
  await carryToOther();
  const other = await t.eval(() => [window.__ls.history.undoStack.length, window.__ls.history.redoStack.length]);
  assert(other[0] > 0, 'the other tab has nothing to undo');
  await clickMenu('Edit', 'Undo');
  await t.idle();
  same([await dragOn(), await t.eval(() => [window.__ls.history.undoStack.length, window.__ls.history.redoStack.length])], [false, other], 'native Undo during a carry: the other tab untouched');
  await t.win.mouse.up();
  await t.idle();
  await t.eval(() => window.__ls.run('nextTab'));
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
  await t.idle();
  same(await srcState(), src2, 'native Undo during a carry: the source tab restored');
  // tab switches during a drag: by keyboard and by another pointer, refused
  {
    await t.move(0, 440, 130);
    await t.win.mouse.down();
    await t.move(0, 450, 140);
    await t.move(0, 470, 150);
    await t.win.waitForFunction(() => window.__ls.history.undoStack.length > 0 && !window.__ls.pending && !!window.__ls.drag);
    await t.win.keyboard.press('Control+Tab');
    await t.eval(() => { const el = [...document.querySelectorAll('#tabs .tab')].find((x) => x._tab?.doc && x._tab.doc.name !== 'word_letter.pdf'); el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 2, pointerType: 'pen' })); });
    await t.idle();
    same([await t.eval(() => window.__ls.doc.name), await dragOn()], ['word_letter.pdf', true], 'tab switches during a drag');
    await t.win.keyboard.press('Escape');
    await t.idle();
    await t.win.mouse.up();
    await t.idle();
    same(await srcState(), src2, 'after the refused tab switches');
  }
  // a tab click under a dialog does nothing (the tab strip is inert)
  await t.eval(() => { window.__ls.features.modal({ title: 'Modal' }); });
  await t.win.mouse.click(tabEl.x, tabEl.y);
  await t.idle();
  // (the click lands on the dialog's backdrop, which cancels the dialog; the tab never sees it)
  same([await t.eval(() => window.__ls.doc.name), await modalOpen(), await t.eval(() => document.getElementById('titlebar').inert)], ['word_letter.pdf', 0, false], 'a tab click under a dialog');
  await t.eval(() => window.__ls.run('deselect'));
  // invariant 1: a tab switch waits for the edit queue, so queued edits land in the
  // document they were made in, with their undo step there
  {
    const lens = () => t.eval(() => Object.fromEntries(window.__ls.tabs.filter((x) => x.doc).map((x) => [x.doc.name === 'word_letter.pdf' ? 'src' : 'other', x.history.undoStack.length])));
    const objs0 = () => t.eval(() => window.__ls.tabs.find((x) => x.doc?.name === 'word_letter.pdf').doc.pages[0].objects.length);
    const back = async () => {
      await t.eval(() => window.__ls.run('nextTab'));
      await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
      await t.idle();
    };
    await t.tool('heal');
    const l0 = await lens();
    await hold(false);
    for (const [y, tab] of [[600, true], [650, false]]) {
      await t.move(0, 100, y);
      await t.win.mouse.down();
      await t.move(0, 150, y);
      await t.move(0, 200, y);
      await t.win.mouse.up();
      if (tab) await t.win.keyboard.press('Control+Tab'); // between the two strokes
    }
    await release();
    await t.win.waitForFunction(() => window.__ls.doc?.name !== 'word_letter.pdf');
    await t.idle();
    const l1 = await lens();
    same([l1.src - l0.src, l1.other - l0.other], [2, 0], 'strokes queued around a tab switch: undo steps per document');
    await back();
    // a signature stamped behind a queued tab switch: the stamp and its undo step in the source
    const n0 = await objs0();
    await t.eval(() => window.__ls.setTool('sign'));
    await hold(false);
    await t.win.keyboard.press('Control+Tab');
    const sp = await t.pt(0, 300, 300);
    await t.win.mouse.click(sp.x, sp.y);
    await release();
    await t.win.waitForFunction(() => window.__ls.doc?.name !== 'word_letter.pdf');
    await t.idle();
    const l2 = await lens();
    same([l2.src - l1.src, l2.other - l1.other, (await objs0()) - n0, await t.eval(() => !window.__ls.selObj || window.__ls.doc.pages.includes(window.__ls.selObj.page))], [1, 0, 1, true], 'a signature stamped behind a queued tab switch');
    await back();
    for (let i = 0; i < 3; i++) {
      await t.eval(() => window.__ls.run('undo'));
      await t.idle();
    }
    await t.tool('move');
  }
  // a feature edit for a background document (a recognition result arriving after the user
  // switched tabs): it lands in that document with its undo step; the front tab is untouched
  {
    const lens = () => t.eval(() => Object.fromEntries(window.__ls.tabs.filter((x) => x.doc).map((x) => [x.doc.name === 'word_letter.pdf' ? 'src' : 'other', x.history.undoStack.length])));
    await t.eval(() => { const ls = window.__ls; window.__job = { doc: ls.doc, page: ls.doc.pages[0] }; });
    await t.eval(() => window.__ls.run('nextTab'));
    await t.win.waitForFunction(() => window.__ls.doc?.name !== 'word_letter.pdf');
    await t.idle();
    const l0 = await lens();
    const front0 = await t.eval(() => window.__ls.doc.pages.map((p) => p.objects.length).join());
    await t.eval(() => window.__pe.splice(0));
    const res = await t.eval(() => {
      const ls = window.__ls, j = window.__job;
      return ls.features.mutate(({ history, doc, page }) => {
        const same = ls.features.history() === history && doc === j.doc && page === j.page && history !== ls.history;
        history.push();
        page.objects = [...page.objects, { kind: 'image', id: 'p100-bg', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }];
        return same;
      }, j);
    });
    await t.idle();
    const l1 = await lens();
    same([res, l1.src - l0.src, l1.other - l0.other, await t.eval(() => window.__ls.doc.pages.map((p) => p.objects.length).join()), await t.eval(() => window.__pe.some(([id]) => id === window.__job.page.id)), await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isDocumentEdited())], [true, 1, 0, front0, true, true], 'a feature edit for a background document');
    await t.eval(() => window.__ls.run('nextTab'));
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
    await t.idle();
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
  }
  // a tab switch requested during an edit, then a waiting drag that is dropped: the switch
  // still happens (nothing is left waiting)
  {
    await t.tool('marquee');
    await t.drag(0, [[400, 100], [480, 160]]);
    await t.eval(() => { window.__ls.features.mutate(() => new Promise((r) => (window.__gate = r)).then(() => { window.__ls.sel = { ...window.__ls.sel }; })); });
    await t.win.keyboard.press('Control+Tab');
    await t.move(0, 440, 130);
    await t.win.mouse.down();
    assert(await t.eval(() => window.__ls._held().waiting), 'selection drag not waiting');
    await release();
    await t.win.waitForFunction(() => window.__ls.doc?.name !== 'word_letter.pdf', null, { timeout: 5000 }).catch(() => {});
    await t.idle();
    same([await t.eval(() => window.__ls.doc.name !== 'word_letter.pdf'), await t.eval(() => window.__ls._held().waiters), await dragOn()], [true, 0, false], 'a dropped waiting drag does not leave a tab switch stuck');
    await t.win.mouse.up();
    await t.eval(() => window.__ls.run('nextTab'));
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
    await t.idle();
    await t.eval(() => window.__ls.run('deselect'));
  }
  // tab requests keep their order: a close asked for during an edit, then Ctrl+Tab. The close
  // runs first: while its prompt is unanswered the switch has not happened; answered Cancel,
  // the switch follows.
  {
    await t.app.evaluate(({ dialog }) => {
      globalThis.__confirms = 0;
      globalThis.__realShowMessageBox ??= dialog.showMessageBox;
      dialog.showMessageBox = () => (globalThis.__confirms++, new Promise((r) => (globalThis.__answer = r)));
    });
    await t.eval(() => { window.__switched = 0; window.__offSw = window.__ls.features.on('tab-switch', () => window.__switched++); });
    await hold(false);
    await t.eval(() => { window.__ls.features.mutate(({ history, page }) => { history.push(); page.objects = [...page.objects, { kind: 'image', id: 'p100-dirty', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }]; }, { doc: window.__ls.doc, page: window.__ls.doc.pages[0] }); });
    await t.eval(() => [...document.querySelectorAll('#tabs .tab')].find((x) => x._tab?.doc?.name === 'word_letter.pdf').querySelector('.x').click());
    await t.win.keyboard.press('Control+Tab');
    await release();
    for (let i = 0; i < 50 && !(await t.app.evaluate(() => globalThis.__confirms)); i++) await t.win.waitForTimeout(100);
    await t.win.waitForTimeout(400);
    same([await t.app.evaluate(() => globalThis.__confirms), await t.eval(() => window.__switched), await t.eval(() => window.__ls.doc?.name)], [1, 0, 'word_letter.pdf'], 'a pending close, then Ctrl+Tab: the prompt first, no switch while it is open');
    await t.app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => (globalThis.__confirms++, { response: 2 }); // later prompts: Cancel at once, as before
      globalThis.__answer({ response: 2 }); // Cancel
    });
    await t.win.waitForFunction(() => window.__ls.doc?.name !== 'word_letter.pdf', null, { timeout: 8000 }).catch(() => {});
    await t.idle();
    await t.eval(() => window.__offSw());
    same([await t.eval(() => window.__ls.tabs.some((x) => x.doc?.name === 'word_letter.pdf')), await t.eval(() => window.__ls.doc.name !== 'word_letter.pdf')], [true, true], 'then, answered Cancel, the switch');
    await t.eval(() => window.__ls.run('nextTab'));
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
    await t.idle();
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
  }
  // two Ctrl+Tab presses during an edit move two tabs
  {
    await openExternal('rotated.pdf');
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'rotated.pdf', null, { timeout: 15000 });
    await t.idle();
    await t.eval(() => window.__ls.showTab(window.__ls.tabs.findIndex((x) => x.doc?.name === 'word_letter.pdf')));
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
    await t.idle();
    const order = await t.eval(() => window.__ls.tabs.map((x) => x.doc?.name));
    const want = order[(order.indexOf('word_letter.pdf') + 2) % order.length];
    await hold(false);
    await t.win.keyboard.press('Control+Tab');
    await t.win.keyboard.press('Control+Tab');
    await release();
    await t.win.waitForFunction((n) => window.__ls.doc?.name === n, want, { timeout: 8000 }).catch(() => {});
    await t.idle();
    same(await t.eval(() => window.__ls.doc.name), want, 'two Ctrl+Tab presses during an edit');
    // a carry from word_letter.pdf over rotated.pdf while a feature edit for the third document
    // lands: the drag goes on and drops into rotated.pdf
    await t.eval(() => window.__ls.showTab(window.__ls.tabs.findIndex((x) => x.doc?.name === 'word_letter.pdf')));
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
    await t.idle();
    await t.tool('marquee');
    await t.drag(0, [[400, 100], [480, 160]]);
    const rotObjs = () => t.eval(() => window.__ls.tabs.find((x) => x.doc?.name === 'rotated.pdf').doc.pages[0].objects.length);
    const r0 = await rotObjs();
    await t.move(0, 440, 130);
    await t.win.mouse.down();
    await t.move(0, 450, 140);
    await t.move(0, 470, 150);
    await t.win.waitForFunction(() => window.__ls.history.undoStack.length > 0 && !window.__ls.pending && !!window.__ls.drag);
    const rotTab = await t.eval(() => { const el = [...document.querySelectorAll('#tabs .tab')].find((x) => x._tab?.doc?.name === 'rotated.pdf'); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await t.win.mouse.move(rotTab.x, rotTab.y, { steps: 5 });
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'rotated.pdf', null, { timeout: 5000 });
    await t.eval(() => {
      const ls = window.__ls, third = ls.tabs.find((x) => x.doc && !['rotated.pdf', 'word_letter.pdf'].includes(x.doc.name)).doc;
      return ls.features.mutate(({ history, page }) => { history.push(); page.objects = [...page.objects, { kind: 'image', id: 'p100-third', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }]; }, { doc: third, page: third.pages[0] });
    });
    assert(await dragOn(), 'an unrelated background edit ended the carry');
    const vp = await t.eval(() => { const r = document.querySelector('.page').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 3 }; });
    await t.win.mouse.move(vp.x, vp.y, { steps: 5 });
    await t.win.mouse.up();
    await t.idle();
    same([(await rotObjs()) - r0, await dragOn()], [1, false], 'the carry dropped into rotated.pdf');
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    // (the third document's edit undone too, through its own history: every tab clean again)
    await t.eval(() => {
      const ls = window.__ls, third = ls.tabs.find((x) => x.doc && !['rotated.pdf', 'word_letter.pdf'].includes(x.doc.name)).doc;
      return ls.features.mutate(({ history }) => history.undo(), { doc: third });
    });
    await t.idle();
    // tidy up: close rotated.pdf, back to word_letter.pdf
    await t.eval(() => window.__ls.showTab(window.__ls.tabs.findIndex((x) => x.doc?.name === 'rotated.pdf')));
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'rotated.pdf');
    await t.idle();
    await t.eval(() => window.__ls.run('closeTab'));
    await t.win.waitForFunction(() => !window.__ls.tabs.some((x) => x.doc?.name === 'rotated.pdf'));
    await t.idle();
    await t.eval(() => window.__ls.showTab(window.__ls.tabs.findIndex((x) => x.doc?.name === 'word_letter.pdf')));
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
    await t.idle();
    await events();
  }
  await noStuckWaiters('section 11, tab requests');
  await t.app.evaluate(({ dialog }) => {
    globalThis.__asked = 0;
    dialog.showMessageBoxSync = () => (globalThis.__asked++, 2); // the window's prompt: Cancel
  });
  const docWinAlive = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((x) => !x.isDestroyed() && x !== globalThis.__fakeTutorial));
  const closeWin = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x !== globalThis.__fakeTutorial).close());
  const winEdited = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x !== globalThis.__fakeTutorial).isDocumentEdited());
  // a document opened from outside after a New Tab request takes that empty tab, in order
  {
    const n0 = await t.eval(() => window.__ls.tabs.length);
    await hold(false);
    await t.eval(() => { window.__ls.run('newTab'); });
    await openExternal('rotated.pdf');
    await t.win.waitForTimeout(300);
    await release();
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'rotated.pdf', null, { timeout: 15000 });
    await t.idle();
    same(await t.eval((n) => [window.__ls.tabs.length - n, window.__ls.tabs.every((x) => x.doc)], n0), [1, true], 'an open after a New Tab request: no extra empty tab');
    await t.eval(() => window.__ls.run('closeTab'));
    await t.win.waitForFunction(() => !window.__ls.tabs.some((x) => x.doc?.name === 'rotated.pdf'));
    await t.eval(() => window.__ls.showTab(window.__ls.tabs.findIndex((x) => x.doc?.name === 'word_letter.pdf')));
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
    await t.idle();
  }
  // a background edit while an empty New Tab is in front: the document is marked edited, and
  // closing the window asks
  {
    await t.eval(() => { const ls = window.__ls; window.__job = { doc: ls.doc, page: ls.doc.pages[0] }; });
    same(await winEdited(), false, 'every document clean before the empty-tab check');
    await t.eval(() => window.__ls.run('newTab'));
    await t.win.waitForFunction(() => !window.__ls.doc);
    await t.idle();
    await t.eval(() => window.__ls.features.mutate(({ history, page }) => { history.push(); page.objects = [...page.objects, { kind: 'image', id: 'p100-blank-front', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }]; }, window.__job));
    await t.idle();
    same([await winEdited(), await t.eval(() => [...document.querySelectorAll('#tabs .tab')].find((x) => x._tab?.doc?.name === 'word_letter.pdf').classList.contains('dirty'))], [true, true], 'a background edit with an empty tab in front: marked edited');
    await closeWin();
    await t.win.waitForTimeout(300);
    same([await t.app.evaluate(() => globalThis.__asked), await docWinAlive()], [1, true], 'closing then asks');
    await t.eval(() => window.__ls.run('closeTab')); // the empty tab
    await t.win.waitForFunction(() => window.__ls.doc?.name);
    await t.eval(() => window.__ls.showTab(window.__ls.tabs.findIndex((x) => x.doc?.name === 'word_letter.pdf')));
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
    await t.idle();
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
  }
  // a background document's checkpoint does not commit the front document's open text editor
  {
    await t.tool('text');
    await t.click(0, 130, 792 - 607);
    await t.type('Z');
    await t.eval(() => {
      const ls = window.__ls, other = ls.tabs.find((x) => x.doc && x.doc !== ls.doc).doc;
      return ls.features.mutate(({ history, page }) => { history.push(); page.objects = [...page.objects, { kind: 'image', id: 'p100-other', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }]; }, { doc: other, page: other.pages[0] });
    });
    await t.idle();
    same(await t.eval(() => !!document.querySelector('.text-editor')), true, 'the front text editor stays open');
    await t.win.click('#panel [data-pcmd=textCancel]');
    await t.idle();
    await t.eval(() => { const ls = window.__ls, other = ls.tabs.find((x) => x.doc && x.doc !== ls.doc).doc; return ls.features.mutate(({ history }) => history.undo(), { doc: other }); });
    await t.idle();
    await t.tool('move');
  }
  // closing while the queue wakes into more work (a feature queues an edit on tab-switch):
  // the close waits for that too, then asks
  {
    await t.app.evaluate(() => (globalThis.__asked = 0));
    same(await winEdited(), false, 'every document clean before the wake-up close check');
    await t.eval(() => {
      const ls = window.__ls;
      window.__offTs = ls.features.on('tab-switch', () => {
        if (!ls.doc || ls.doc.name === 'word_letter.pdf') return;
        window.__offTs();
        ls.features.mutate(async ({ history, page }) => { await new Promise((r) => setTimeout(r, 300)); history.push(); page.objects = [...page.objects, { kind: 'image', id: 'p100-on-switch', x: 5, y: 5, w: 4, h: 4, rot: 0, opacity: 1, canvas: document.createElement('canvas') }]; }, { doc: ls.doc, page: ls.doc.pages[0] });
      });
    });
    await hold(false);
    await t.win.keyboard.press('Control+Tab');
    await closeWin();
    await t.win.waitForTimeout(200);
    await release();
    for (let i = 0; i < 50 && !(await t.app.evaluate(() => globalThis.__asked)); i++) await t.win.waitForTimeout(100);
    same([await t.app.evaluate(() => globalThis.__asked), await docWinAlive()], [1, true], 'a close while the queue wakes into more work asks');
    await t.idle();
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    await t.eval(() => window.__ls.showTab(window.__ls.tabs.findIndex((x) => x.doc?.name === 'word_letter.pdf')));
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
    await t.idle();
  }
  await noStuckWaiters('section 11, close and background owners');
  await events(); // (the opens and closes above)
  // only the drag's own pointer can carry it: a pen hovering over the other tab changes nothing
  await t.tool('marquee');
  await t.drag(0, [[400, 100], [480, 160]]);
  {
    const s0 = await srcState();
    await t.move(0, 440, 130);
    await t.win.mouse.down();
    await t.move(0, 450, 140);
    await t.move(0, 470, 150);
    await t.win.waitForFunction(() => window.__ls.history.undoStack.length > 0 && !window.__ls.pending && !!window.__ls.drag);
    for (let i = 0; i < 8; i++) {
      await t.eval((p) => document.elementFromPoint(p.x, p.y).dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 2, pointerType: 'pen', buttons: 0, clientX: p.x, clientY: p.y })), tabEl);
      await t.win.waitForTimeout(80);
    }
    same([await t.eval(() => window.__ls.doc.name), await dragOn()], ['word_letter.pdf', true], 'a second pointer over the tab strip');
    await t.win.keyboard.press('Escape');
    await t.idle();
    await t.win.mouse.up();
    await t.idle();
    same(await srcState(), s0, 'after the pen hover');
  }
  // a selection drag waiting for a busy queue is dropped when a tab switch comes first
  {
    const s0 = await srcState();
    await hold(false);
    await t.move(0, 440, 130);
    await t.win.mouse.down();
    assert(await t.eval(() => window.__ls._held().waiting), 'selection drag not waiting');
    await t.win.keyboard.press('Control+Tab');
    await release();
    await t.win.waitForFunction(() => window.__ls.doc?.name !== 'word_letter.pdf');
    await t.idle();
    same(await dragOn(), false, 'a waiting drag after a tab switch: dropped');
    await t.win.mouse.up();
    await t.eval(() => window.__ls.run('nextTab'));
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'word_letter.pdf');
    await t.idle();
    same(await srcState(), s0, 'the source after the dropped drag');
  }
  // clicks are handled as they happen: a text click and typing while an edit runs
  await t.tool('text');
  {
    await hold(false);
    const tp = await t.pt(0, 130, 792 - 607);
    await t.win.mouse.click(tp.x, tp.y);
    await t.win.keyboard.type('X');
    await release();
    await t.idle();
    same(await t.eval(() => [!!document.querySelector('.text-editor'), (document.querySelector('.text-editor')?.textContent || '').includes('X')]), [true, true], 'text click and typing while an edit runs');
    await t.win.click('#panel [data-pcmd=textCancel]');
    await t.idle();
  }
  // closing the document while a selection drag waits for the queue: the drag is dropped
  await t.eval(() => window.__ls.run('deselect'));
  await t.tool('marquee');
  await t.drag(0, [[400, 100], [480, 160]]);
  assert(await t.eval(() => !!window.__ls.sel && window.__ls.history.undoStack.length === 0), 'word_letter tab not clean before closing (or no selection)');
  await hold(false);
  await t.move(0, 440, 130);
  await t.win.mouse.down();
  assert(await t.eval(() => window.__ls._held().waiting), 'selection drag not waiting before the close');
  await t.eval(() => { window.__ls.run('closeTab'); }); // (its promise waits behind the held queue)
  await release();
  await t.win.waitForFunction(() => window.__ls.doc?.name !== 'word_letter.pdf');
  await t.idle();
  same(await dragOn(), false, 'a waiting drag whose document closed: dropped');
  await t.win.mouse.up();
  await t.tool('move');
  await t.idle();
  same((await events()).filter((e) => e[0].startsWith('doc-')), [['doc-close', 'word_letter.pdf']], 'doc-close');
  assert(await t.eval(() => window.__ls.doc?.name === 'text_rotated.pdf' || window.__ls.doc?.name === 'p100_saved.pdf'), 'first tab not back');

  await noStuckWaiters('section 11, tabs');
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
    reg({ id: 'p100bad4', menu: [{ menu: 'View', label: 'Proto', cmd: 'p100.count', accelerator: 'constructor+K' }] });
    reg({ id: 'p100bad5', keys: { constructor: 'p100.count' } });
    reg({ id: 'p100bad1' });
    return out;
  });
  same(bad, ['feature p100bad1: unsupported accelerator "CmdOrCtrl+Frob" on "Frob"', 'feature p100bad2: unsupported key "Hyper+k"', 'feature p100bad3: unsupported accelerator "Shift+Shift+K" on "Twice"', 'feature p100bad4: unsupported accelerator "constructor+K" on "Proto"', 'feature p100bad5: unsupported key "constructor"', 'registered p100bad1'], 'registerFeature checks');
  // the renderer runs the bare key when not typing, and types it while editing text
  await t.eval(() => document.activeElement?.blur());
  await t.key('4');
  assert((await t.eval(() => window.__four)) === 1, 'bare key 4 did not run its command');
  await t.key('Space');
  await t.key('Escape');
  same(await t.eval(() => [window.__space, window.__esc]), [1, 1], 'Space and Esc bare keys');
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[2], false));
  await t.idle();
  await t.tool('addtext'); // (w5-i: boxes on blank paper come from Add Text)
  await t.click(2, 200, 200);
  assert(await t.eval(() => !!document.activeElement?.closest('.text-editor')), 'editor not focused for the typing check');
  for (const k of ['4', 'v', 'l', 't']) await t.key(k);
  same(await t.eval(() => [window.__four, window.__ls.tool]), [1, 'addtext'], 'bare keys while typing');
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

  await noStuckWaiters('section 12, menus');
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
    { menu: 'View', label: 'Bad Proto', cmd: 'p100.count', accelerator: 'constructor+K' },
    { menu: 'View', label: 'Bad Proto2', cmd: 'p100.count', accelerator: 'toString' },
    { menu: 'View', label: 'Good Item', cmd: 'p100.count', accelerator: null, separatorBefore: false },
  ]));
  const v2 = await waitMenu('View', 'Good Item');
  same(v2.filter((i) => /Bad|No Cmd|Go to Page|^5$/.test(i.label)).map((i) => i.label), [], 'invalid entries kept');
  same(await mainErrors(), [], 'main-process errors after junk payloads');
  await t.eval(() => window.__ls.features.registerFeature({ id: 'p100resend' })); // resends the real list
  await waitMenu('View', 'Go to Page…');

  // closing the window or the tab while an edit is still running: they wait for it and then
  // ask (the edit made the document dirty); answered Cancel here
  {
    await t.eval((p) => (window.__ls.doc.savePath = p), out);
    await t.eval(() => window.__ls.run('save'));
    await t.idle();
    same(await edited(), false, 'clean before the busy-close checks');
    await t.app.evaluate(({ dialog }) => {
      globalThis.__asked = 0;
      dialog.showMessageBoxSync = () => (globalThis.__asked++, 2); // the window's Save/Don't Save/Cancel: Cancel
      globalThis.__confirms = 0;
      dialog.showMessageBox = async () => (globalThis.__confirms++, { response: 2 }); // the tab's: Cancel
    });
    const docWin = () => t.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x !== globalThis.__fakeTutorial); return !!w; });
    await hold(true);
    await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x !== globalThis.__fakeTutorial).close());
    await t.win.waitForTimeout(400);
    same([await t.app.evaluate(() => globalThis.__asked), await docWin()], [0, true], 'a window close while an edit runs waits');
    await release();
    for (let i = 0; i < 50 && !(await t.app.evaluate(() => globalThis.__asked)); i++) await t.win.waitForTimeout(100);
    same([await t.app.evaluate(() => globalThis.__asked), await docWin()], [1, true], 'then it asks, because the edit left the document edited');
    await t.idle();
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    await hold(true);
    await t.eval(() => { window.__ls.run('closeTab'); });
    await t.win.waitForTimeout(400);
    same(await t.app.evaluate(() => globalThis.__confirms), 0, 'a tab close while an edit runs waits');
    await release();
    for (let i = 0; i < 50 && !(await t.app.evaluate(() => globalThis.__confirms)); i++) await t.win.waitForTimeout(100);
    await t.idle();
    same([await t.app.evaluate(() => globalThis.__confirms), await t.eval(() => !!window.__ls.doc)], [1, true], 'then it asks');
    await noStuckWaiters('the busy-close checks');
  }
  // a close waiting for an edit that never settles: Escape cancels it (nothing closes, no
  // prompt); there is no other way out and no timeout
  {
    await t.app.evaluate(() => (globalThis.__asked = 0));
    await hold(false);
    await closeWin();
    await t.win.waitForTimeout(400);
    await t.win.keyboard.press('Escape');
    await t.win.waitForTimeout(300);
    await release();
    await t.idle();
    await t.win.waitForTimeout(300);
    same([await t.app.evaluate(() => globalThis.__asked), await docWinAlive()], [0, true], 'Escape cancels a close waiting for edits');
    assert(await t.eval(() => window.__ls.history.undoStack.length > 0) && (await winEdited()), 'the document should still be edited here');
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
  }
  // two windows, each with an edit running; Quit. The newer one finishes first: no prompt
  // while the older is still busy. Once both are done each asks once (Cancel): nothing closes,
  // and nothing of that quit is left armed
  {
    const ids0 = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.id));
    const newPage = t.app.waitForEvent('window');
    await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'File').submenu.items.find((i) => i.label === 'New Window').click());
    const w2 = await newPage;
    await w2.waitForFunction(() => !!window.__ls?.features, null, { timeout: 15000 });
    await t.app.evaluate(({ BrowserWindow }, [ids0, p]) => BrowserWindow.getAllWindows().find((w) => !ids0.includes(w.id)).webContents.send('open-path', p), [ids0, new URL('../fixtures/rotated.pdf', import.meta.url).pathname]);
    await w2.waitForFunction(() => window.__ls.doc?.name === 'rotated.pdf', null, { timeout: 15000 });
    await w2.waitForTimeout(500);
    const gated = (w) => w.evaluate(() => {
      const ls = window.__ls;
      ls.features.mutate(() => new Promise((r) => (window.__gate = r)).then(() => { ls.features.history().push(); ls.doc.pages[0].objects = [...ls.doc.pages[0].objects]; }));
    });
    await t.app.evaluate(() => (globalThis.__asked = 0));
    await gated(t.win);
    await gated(w2);
    await t.app.evaluate(({ app }) => app.quit());
    await t.win.waitForTimeout(400);
    same(await t.app.evaluate(() => globalThis.__asked), 0, 'quit waits for both windows');
    await w2.evaluate(() => window.__gate()); // the newer window finishes first
    await t.win.waitForTimeout(1000);
    same(await t.app.evaluate(() => globalThis.__asked), 0, 'no prompt while the other window is busy');
    await t.eval(() => window.__gate()); // then the older one: both ask, Cancel
    for (let i = 0; i < 30 && (await t.app.evaluate(() => globalThis.__asked)) < 2; i++) await t.win.waitForTimeout(100);
    await t.win.waitForTimeout(1500);
    same([await t.app.evaluate(() => globalThis.__asked), await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length >= 2)], [2, true], 'a cancelled quit: each window asked once, nothing closes, nothing asks later');
    await t.app.evaluate(({ BrowserWindow }, ids0) => BrowserWindow.getAllWindows().find((w) => !ids0.includes(w.id))?.destroy(), ids0);
  }
  const errs = t.errors().filter((e) => !/No password given/.test(e)); // the cancelled password prompts above
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  await t.close();
  await closeQuitMatrix(launch);
  console.log('p100 ok');
};

// 14. Close and Quit: window count x document state (clean / edited / busy: an edit held
// running) x Close or Quit x the answer (Cancel / Don't Save / Save / Save fails / Escape
// while "Finishing edits…"). A fresh app per row; main's window prompt is stubbed and
// will-quit is held so the test can still look. Every row checks that nothing is lost
// without a prompt, no window is left waiting or armed (no prompt nobody asked for), and,
// when the app is still open, that a later plain Quit (Don't Save) quits.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ANS = { cancel: 2, dontSave: 1, save: 0 };
const { PDFDocument } = createRequire(import.meta.url)('pdf-lib');
// what a saved copy holds: its page count and the first page's rotation (the held edit turns it)
const pdfInfo = async (f) => { const d = await PDFDocument.load(readFileSync(f)); return { pages: d.getPageCount(), rot: d.getPage(0).getRotation().angle }; };
async function mxApp(launch, n) {
  const dir = mkdtempSync(TMP + 'mx-');
  const files = [];
  const copy = () => {
    const f = `${dir}/letter${files.length}.pdf`;
    copyFileSync(new URL('../fixtures/word_letter.pdf', import.meta.url).pathname, f);
    files.push(f);
    return f;
  };
  const t = await launch(copy());
  const pages = [t.win];
  await t.win.waitForFunction(() => !!window.__ls?.doc, null, { timeout: 15000 });
  await t.app.evaluate(({ app, dialog, ipcMain }) => {
    globalThis.__prompts = [];
    globalThis.__answers = [];
    globalThis.__willQuit = 0;
    globalThis.__saveFails = 0;
    ipcMain.on('save-close-failed', () => globalThis.__saveFails++);
    app.on('will-quit', (e) => { e.preventDefault(); globalThis.__willQuit++; });
    dialog.showMessageBoxSync = (w) => (globalThis.__prompts.push(w.id), globalThis.__answers.shift() ?? 2);
  });
  for (let i = 1; i < n; i++) {
    const next = t.app.waitForEvent('window');
    await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'File').submenu.items.find((x) => x.label === 'New Window').click());
    const pg = await next;
    await pg.waitForFunction(() => !!window.__ls?.features, null, { timeout: 15000 });
    const f = copy();
    await (await t.app.browserWindow(pg)).evaluate((w, f) => w.webContents.send('open-path', f), f);
    await pg.waitForFunction(() => !!window.__ls?.doc, null, { timeout: 15000 });
    pages.push(pg);
  }
  const orig = readFileSync(files[0]);
  // window i was the i-th one created
  const ids = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.id).sort((a, b) => a - b));
  const onWin = (i, fn) => t.app.evaluate(({ BrowserWindow }, [id, fn]) => { const w = BrowserWindow.fromId(id); return w && !w.isDestroyed() ? new Function('w', 'return (' + fn + ')(w)')(w) : null; }, [ids[i], String(fn)]);
  const alive = (i) => onWin(i, () => true).then((v) => !!v);
  const m = {
    t, files, pages,
    answers: (a) => t.app.evaluate((_, a) => (globalThis.__answers = a), a),
    edit: async (i) => {
      await pages[i].evaluate(() => window.__ls.commands.blankPage());
      for (let k = 0; k < 40 && !(await onWin(i, (w) => w.isDocumentEdited())); k++) await sleep(100);
    },
    // an edit held running; released, it turns the first page (a change a save must carry)
    hold: (i) => pages[i].evaluate(() => {
      const ls = window.__ls;
      ls.features.mutate(() => new Promise((r) => (window.__gate = r)).then(() => { ls.features.history().push(); ls.doc.pages[0].userRotation = 90; }));
    }),
    // another task showing the busy indicator, running until slowDone
    slow: (i) => pages[i].evaluate(() => { window.__ls.features.busy('Slow task', () => new Promise((r) => (window.__slowDone = r))); }),
    slowDone: (i) => pages[i].evaluate(() => window.__slowDone()),
    bannerText: (i) => pages[i].evaluate(() => (document.getElementById('busy').hidden ? null : document.getElementById('busy-text').textContent)),
    release: (i) => pages[i].evaluate(() => window.__gate()),
    close: (i) => onWin(i, (w) => void w.close()),
    quit: () => t.app.evaluate(({ app }) => app.quit()),
    escape: (i) => pages[i].keyboard.press('Escape'),
    banner: (i) => pages[i].evaluate(() => !document.getElementById('busy').hidden && /Finishing edits/.test(document.getElementById('busy-text').textContent)),
    readOnly: (i) => chmodSync(files[i], 0o444),
    // { prompts, quit, open: per window, saved: per window, edited: per open window }
    state: async () => {
      const g = await t.app.evaluate(() => ({ prompts: globalThis.__prompts.length, quit: globalThis.__willQuit, saveFails: globalThis.__saveFails }));
      const open = [], edited = [];
      for (let i = 0; i < pages.length; i++) {
        open.push(await alive(i));
        edited.push(open[i] ? await onWin(i, (w) => w.isDocumentEdited()) : null);
      }
      const saved = files.map((f) => !readFileSync(f).equals(orig)); // every copy starts as the same bytes
      return { ...g, open, saved, edited };
    },
    end: () => t.app.evaluate(({ app }) => app.exit(0)).catch(() => {}),
  };
  m.settle = async (done, ms = 6000) => {
    for (let k = 0; k < ms / 100; k++) {
      if (done(await m.state())) break;
      await sleep(100);
    }
    await sleep(500); // and nothing more happens
    return m.state();
  };
  // the app is still usable: a plain Quit, Don't Save everywhere, quits
  m.laterQuit = async (label) => {
    for (const f of files) chmodSync(f, 0o600);
    const s0 = await m.state();
    await m.answers([1, 1, 1]);
    await m.quit();
    const s = await m.settle((s) => s.quit > s0.quit);
    same([s.quit - s0.quit, s.open.some(Boolean)], [1, false], label + ': a later Quit quits');
  };
  return m;
}
export async function closeQuitMatrix(launch) {
  const rows = [];
  const BASE = (await pdfInfo(new URL('../fixtures/word_letter.pdf', import.meta.url).pathname)).pages; // the added page makes BASE + 1
  const row = async (name, n, fn) => {
    const m = await mxApp(launch, n);
    try {
      await fn(m);
      rows.push(name);
    } finally {
      for (const f of m.files) chmodSync(f, 0o600);
      await m.end();
      await m.t.close();
    }
  };
  const ok = (got, want, label) => {
    const pick = Object.fromEntries(Object.keys(want).map((k) => [k, got[k]]));
    same(pick, want, label);
  };
  // ---- one window
  await row('1 clean, Close', 1, async (m) => {
    await m.close(0);
    ok(await m.settle((s) => !s.open[0]), { prompts: 0, quit: 0, open: [false] }, 'clean Close');
  });
  await row('1 clean, Quit', 1, async (m) => {
    await m.quit();
    ok(await m.settle((s) => s.quit), { prompts: 0, quit: 1, open: [false] }, 'clean Quit');
  });
  for (const act of ['close', 'quit']) {
    await row(`1 edited, ${act}, Cancel`, 1, async (m) => {
      await m.edit(0);
      await m.answers([ANS.cancel]);
      await m[act](0);
      ok(await m.settle((s) => s.prompts), { prompts: 1, quit: 0, open: [true], edited: [true], saved: [false] }, `edited ${act} Cancel`);
      await m.laterQuit(`edited ${act} Cancel`);
    });
    await row(`1 edited, ${act}, Don't Save`, 1, async (m) => {
      await m.edit(0);
      await m.answers([ANS.dontSave]);
      await m[act](0);
      ok(await m.settle((s) => !s.open[0]), { prompts: 1, quit: act === 'quit' ? 1 : 0, open: [false], saved: [false] }, `edited ${act} Don't Save`);
    });
    await row(`1 edited, ${act}, Save`, 1, async (m) => {
      await m.edit(0);
      await m.answers([ANS.save]);
      await m[act](0);
      ok(await m.settle((s) => !s.open[0]), { prompts: 1, quit: act === 'quit' ? 1 : 0, open: [false], saved: [true] }, `edited ${act} Save`);
      same(await pdfInfo(m.files[0]), { pages: BASE + 1, rot: 0 }, `edited ${act} Save: the added page is in the file`);
    });
    await row(`1 edited, ${act}, Save fails`, 1, async (m) => {
      await m.edit(0);
      m.readOnly(0);
      await m.answers([ANS.save]);
      await m[act](0);
      await sleep(1500);
      ok(await m.settle(() => true), { prompts: 1, saveFails: 1, quit: 0, open: [true], edited: [true], saved: [false] }, `edited ${act} Save fails`);
      // the failed quit is over: a plain Close (Don't Save) only closes the window
      await m.answers([ANS.dontSave]);
      await m.close(0);
      ok(await m.settle((s) => !s.open[0]), { prompts: 2, quit: 0, open: [false] }, `edited ${act} Save fails, then Close`);
    });
    // ---- busy: a close or quit waits ("Finishing edits…"), then decides on what the edit left
    await row(`1 busy, ${act}, then Cancel`, 1, async (m) => {
      await m.hold(0);
      await m.answers([ANS.cancel]);
      await m[act](0);
      await sleep(500);
      ok(await m.state(), { prompts: 0, open: [true] }, `busy ${act}: waits`);
      same(await m.banner(0), true, `busy ${act}: "Finishing edits…" shows`);
      await m.release(0);
      ok(await m.settle((s) => s.prompts), { prompts: 1, quit: 0, open: [true], edited: [true] }, `busy ${act}, Cancel`);
      same(await m.banner(0), false, `busy ${act}, Cancel: the wait is gone`);
      await m.laterQuit(`busy ${act} Cancel`);
    });
    await row(`1 busy, ${act}, then Don't Save`, 1, async (m) => {
      await m.hold(0);
      await m.answers([ANS.dontSave]);
      await m[act](0);
      await sleep(400);
      ok(await m.state(), { prompts: 0, open: [true] }, `busy ${act}, Don't Save: waits`);
      same(await m.banner(0), true, `busy ${act}, Don't Save: "Finishing edits…" shows`);
      await m.release(0);
      ok(await m.settle((s) => !s.open[0]), { prompts: 1, quit: act === 'quit' ? 1 : 0, open: [false], saved: [false] }, `busy ${act}, Don't Save`);
    });
    await row(`1 busy, ${act}, then Save`, 1, async (m) => {
      await m.hold(0);
      await m.answers([ANS.save]);
      await m[act](0);
      await sleep(400);
      ok(await m.state(), { prompts: 0, open: [true], saved: [false] }, `busy ${act}, Save: waits`);
      same(await m.banner(0), true, `busy ${act}, Save: "Finishing edits…" shows`);
      await m.release(0);
      ok(await m.settle((s) => !s.open[0]), { prompts: 1, quit: act === 'quit' ? 1 : 0, open: [false], saved: [true] }, `busy ${act}, Save`);
      same(await pdfInfo(m.files[0]), { pages: BASE, rot: 90 }, `busy ${act}, Save: the finished edit is in the file`);
    });
    await row(`1 busy, ${act}, then Save fails`, 1, async (m) => {
      await m.hold(0);
      m.readOnly(0);
      await m.answers([ANS.save]);
      await m[act](0);
      await sleep(400);
      ok(await m.state(), { prompts: 0, open: [true] }, `busy ${act}, Save fails: waits`);
      await m.release(0);
      await m.settle((s) => s.prompts);
      await sleep(1500);
      ok(await m.state(), { prompts: 1, saveFails: 1, quit: 0, open: [true], edited: [true], saved: [false] }, `busy ${act}, Save fails`);
      await m.answers([ANS.dontSave]);
      await m.close(0);
      ok(await m.settle((s) => !s.open[0]), { prompts: 2, quit: 0, open: [false] }, `busy ${act}, Save fails, then Close`);
    });
    // Escape while waiting: nothing closes, no prompt, the edit still lands; the cancelled
    // close or quit does not come back, and a later plain Close only closes the window
    await row(`1 busy, ${act}, Escape`, 1, async (m) => {
      await m.hold(0);
      await m[act](0);
      await sleep(500);
      await m.escape(0);
      await sleep(300);
      same(await m.banner(0), false, `busy ${act}, Escape: the wait is gone`);
      await m.release(0);
      ok(await m.settle(() => false, 1500), { prompts: 0, quit: 0, open: [true], edited: [true] }, `busy ${act}, Escape`);
      await m.answers([ANS.dontSave]);
      await m.close(0);
      ok(await m.settle((s) => !s.open[0]), { prompts: 1, quit: 0, open: [false] }, `busy ${act}, Escape, then Close + Don't Save`);
    });
  }
  // a tab request still waiting (the tab lock held, Ctrl+Tab) counts as busy: a Close waits
  await row('1 clean, a tab switch pending, Close', 1, async (m) => {
    const p = m.pages[0];
    await p.evaluate(() => window.__ls.run('newTab'));
    await p.waitForFunction(() => !window.__ls.doc, null, { timeout: 5000 });
    await p.evaluate(() => { window.__ls.features.withTabLock(() => new Promise((r) => (window.__unlock = r))); });
    await p.keyboard.press('Control+Tab');
    await m.close(0);
    await sleep(500);
    ok(await m.state(), { prompts: 0, open: [true] }, 'a pending tab switch: the Close waits');
    await p.evaluate(() => window.__unlock());
    ok(await m.settle((s) => !s.open[0]), { prompts: 0, quit: 0, open: [false] }, 'then the clean window closes');
  });
  // ---- two windows (0 older, 1 newer)
  await row('2 edited, Quit, Cancel', 2, async (m) => {
    await m.edit(0);
    await m.edit(1);
    await m.answers([ANS.cancel, ANS.cancel]);
    await m.quit();
    // Electron closes every window in one pass, so each edited window asks once (s29)
    ok(await m.settle((s) => s.prompts >= 2), { prompts: 2, quit: 0, open: [true, true], edited: [true, true] }, '2 edited, Quit, Cancel: each asked once, nothing closes');
    await m.laterQuit('2 edited Cancel');
  });
  await row("2 edited, Quit, Don't Save both", 2, async (m) => {
    await m.edit(0);
    await m.edit(1);
    await m.answers([ANS.dontSave, ANS.dontSave]);
    await m.quit();
    ok(await m.settle((s) => s.quit), { prompts: 2, quit: 1, open: [false, false], saved: [false, false] }, "2 edited, Don't Save both");
  });
  await row('2 edited, Quit, Save both', 2, async (m) => {
    await m.edit(0);
    await m.edit(1);
    await m.answers([ANS.save, ANS.save]);
    await m.quit();
    ok(await m.settle((s) => s.quit), { prompts: 2, quit: 1, open: [false, false], saved: [true, true] }, '2 edited, Save both');
    same([await pdfInfo(m.files[0]), await pdfInfo(m.files[1])], [{ pages: BASE + 1, rot: 0 }, { pages: BASE + 1, rot: 0 }], '2 edited, Save both: both files hold their edit');
  });
  await row('2 edited, Quit, both Saves fail', 2, async (m) => {
    await m.edit(0);
    await m.edit(1);
    m.readOnly(0);
    m.readOnly(1);
    await m.answers([ANS.save, ANS.save]);
    await m.quit();
    await sleep(2000);
    ok(await m.settle(() => true), { prompts: 2, saveFails: 2, quit: 0, open: [true, true], edited: [true, true], saved: [false, false] }, '2 edited, both Saves fail: each asked and tried to save');
    await m.laterQuit('2 edited, Saves fail');
  });
  // whichever window asks first saves (and fails), the other discards and closes
  await row("2 edited, Quit, one Save fails, the other Don't Save", 2, async (m) => {
    await m.edit(0);
    await m.edit(1);
    m.readOnly(0);
    m.readOnly(1);
    await m.answers([ANS.save, ANS.dontSave]);
    await m.quit();
    await m.settle((s) => s.prompts >= 2);
    await sleep(2000);
    const s = await m.settle(() => true);
    same([s.prompts, s.saveFails, s.quit, s.open.filter(Boolean).length, s.saved], [2, 1, 0, 1, [false, false]], "one Save fails, one Don't Save: the failed one stays, no quit");
    await m.laterQuit("one Save fails, one Don't Save");
  });
  // a quit closes no window and asks none while any window is busy: the others wait with it
  await row('2 busy, Quit, the newer finishes first, then Cancel', 2, async (m) => {
    await m.hold(0);
    await m.hold(1);
    await m.answers([ANS.cancel, ANS.cancel]);
    await m.quit();
    await sleep(500);
    same([await m.banner(0), await m.banner(1)], [true, true], 'two busy windows wait');
    await m.release(1);
    ok(await m.settle(() => false, 1200), { prompts: 0, quit: 0, open: [true, true] }, 'the newer one is done: no prompt while the older is busy');
    same(await m.banner(0), true, 'the older one still waits');
    await m.release(0);
    ok(await m.settle((s) => s.prompts >= 2), { prompts: 2, quit: 0, open: [true, true], edited: [true, true] }, 'both done: each asks once, Cancel, nothing closes');
    same([await m.banner(0), await m.banner(1)], [false, false], 'no wait left');
    await m.laterQuit('2 busy, Cancel');
  });
  await row('2 busy, Quit, Escape in one', 2, async (m) => {
    await m.hold(0);
    await m.hold(1);
    await m.quit();
    await sleep(500);
    await m.escape(1);
    await sleep(300);
    same([await m.banner(0), await m.banner(1)], [false, false], "Escape in one window ends the other's wait too");
    await m.release(0);
    await m.release(1);
    ok(await m.settle(() => false, 1500), { prompts: 0, quit: 0, open: [true, true], edited: [true, true] }, 'Escape: nothing closes, no prompt');
    await m.laterQuit('2 busy, Escape');
  });
  // the clean or edited peer of a busy window waits too, and is still there after Escape
  for (const peer of ['clean', 'edited']) {
    await row(`2: busy + ${peer}, Quit, Escape`, 2, async (m) => {
      await m.hold(0);
      if (peer === 'edited') await m.edit(1);
      await m.quit();
      await sleep(600);
      ok(await m.state(), { prompts: 0, quit: 0, open: [true, true] }, `busy + ${peer}, Quit: nothing closes or asks while one is busy`);
      same(await m.banner(0), true, `busy + ${peer}: the busy window waits`);
      await m.escape(0);
      await m.release(0);
      ok(await m.settle(() => false, 1500), { prompts: 0, quit: 0, open: [true, true], edited: [true, peer === 'edited'] }, `busy + ${peer}, Escape: both stay`);
      await m.laterQuit(`busy + ${peer}, Escape`);
    });
    await row(`2: busy + ${peer}, Quit, release, Don't Save`, 2, async (m) => {
      await m.hold(0);
      if (peer === 'edited') await m.edit(1);
      await m.answers([ANS.dontSave, ANS.dontSave]);
      await m.quit();
      await sleep(600);
      ok(await m.state(), { prompts: 0, open: [true, true] }, `busy + ${peer}, Quit: waits`);
      await m.release(0);
      ok(await m.settle((s) => s.quit), { prompts: peer === 'edited' ? 2 : 1, quit: 1, open: [false, false], saved: [false, false] }, `busy + ${peer}, release, Don't Save: quits once both are asked`);
    });
  }
  // a quit is waiting on a busy window; the edited window's own Close, answered Cancel, ends
  // that quit: main dismisses the busy window's wait
  await row('2: busy + edited, Quit, then Close the edited one, Cancel', 2, async (m) => {
    await m.hold(0);
    await m.edit(1);
    await m.answers([ANS.cancel]);
    await m.quit();
    await sleep(500);
    await m.close(1);
    ok(await m.settle((s) => s.prompts), { prompts: 1, quit: 0, open: [true, true] }, 'the Close asks, Cancel');
    await sleep(300);
    same(await m.banner(0), false, "the cancelled quit dismisses the busy window's wait");
    await m.release(0);
    ok(await m.settle(() => false, 1500), { prompts: 1, quit: 0, open: [true, true], edited: [true, true] }, 'the busy one finishes: no prompt, nothing closes');
    await m.laterQuit('busy + edited, Close Cancel');
  });
  // a plain Close of the busy window (no quit) waits; Escape keeps it; the other is untouched
  await row('2: busy + edited, Close the busy one, Escape', 2, async (m) => {
    await m.hold(0);
    await m.edit(1);
    await m.close(0);
    await sleep(400);
    same(await m.banner(0), true, 'a plain Close of the busy window waits');
    await m.escape(0);
    await m.release(0);
    ok(await m.settle(() => false, 1500), { prompts: 0, quit: 0, open: [true, true], edited: [true, true] }, 'Escape: it stays, nothing asks');
    await m.laterQuit('busy plain Close, Escape');
  });
  // the close wait and another task share the busy indicator: when the wait ends (Escape
  // here, or main ending it) the other task's text is back, not a stale "Finishing edits…"
  await row('1 busy + another task, Close, Escape', 1, async (m) => {
    await m.slow(0);
    await m.hold(0);
    await sleep(300);
    await m.close(0);
    await sleep(500);
    same(await m.bannerText(0), 'Finishing edits… (Esc to cancel)', 'the close wait shows');
    await m.escape(0);
    await sleep(300);
    same(await m.bannerText(0), 'Slow task', 'Escape: the other task shows again');
    await m.release(0);
    await m.slowDone(0);
    await sleep(300);
    same(await m.bannerText(0), null, 'all done: no indicator');
    ok(await m.state(), { prompts: 0, open: [true] }, 'nothing closed or asked');
    await m.laterQuit('busy + another task, Escape');
  });
  await row('2 busy, one with another task, Quit, Escape in the other', 2, async (m) => {
    await m.slow(0);
    await m.hold(0);
    await m.hold(1);
    await sleep(300);
    await m.quit();
    await sleep(500);
    await m.escape(1);
    await sleep(400);
    same(await m.bannerText(0), 'Slow task', "main ended the first window's wait: its other task shows again");
    await m.release(0);
    await m.release(1);
    await m.slowDone(0);
    ok(await m.settle(() => false, 1200), { prompts: 0, quit: 0, open: [true, true] }, 'nothing closed or asked');
    await m.laterQuit('another task, main ends the wait');
  });
  console.log('close/quit matrix:', rows.length, 'rows ok');
}
