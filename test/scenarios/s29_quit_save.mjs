// ⌘Q with unsaved edits: Cancel keeps the app open; Save saves and then
// finishes quitting instead of leaving the app running with no windows.
// A Save that fails drops the quit, so closing the window later doesn't quit the app.
// With two unsaved windows, Cancel in either ends the whole quit.
import { chmodSync, copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const { PDFDocument } = createRequire(import.meta.url)('pdf-lib');
const assert = (c, m) => { if (!c) throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (p, ms = 10000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('app stopped answering (a dialog open?)')), ms))]);
const pages = (f) => PDFDocument.load(readFileSync(f)).then((d) => d.getPageCount());
const copy = () => {
  const f = join(mkdtempSync(join(tmpdir(), 'ls-quit-')), 'letter.pdf');
  copyFileSync(new URL('../fixtures/word_letter.pdf', import.meta.url).pathname, f);
  return f;
};

async function edited(launch) {
  const f = copy();
  const pages0 = await pages(f);
  const t = await launch(f);
  const ev = (fn, arg) => within(t.app.evaluate(fn, arg));
  // run page JS in window `id` (the first window when id is null)
  const inWin = (id, js) => ev(({ BrowserWindow }, [id, js]) => (id ? BrowserWindow.fromId(id) : BrowserWindow.getAllWindows()[0]).webContents.executeJavaScript(js), [id, js]);
  const until = async (ok, what) => { for (let i = 0; i < 80; i++) { if (await ok()) return; await sleep(250); } throw new Error('timed out waiting for ' + what); };
  const edit = async (id = null) => {
    await until(() => inWin(id, '!!window.__ls.doc'), 'the document to open');
    await inWin(id, 'window.__ls.commands.blankPage()');
    await until(() => ev(({ BrowserWindow }, id) => (id ? BrowserWindow.fromId(id) : BrowserWindow.getAllWindows()[0]).lasso.dirty, id), 'the edit to mark the window unsaved');
  };
  await edit();
  // hold the quit at will-quit so the test can still talk to the app; choices is one answer, or one per window id
  const quit = (choices) => ev(({ app, dialog }, choices) => {
    global.willQuit = false;
    global.prompts = [];
    if (!global.hooked) { app.on('will-quit', (e) => { e.preventDefault(); global.willQuit = true; }); global.hooked = true; }
    dialog.showMessageBoxSync = (w) => { global.prompts.push(w.id); return typeof choices === 'number' ? choices : choices[w.id]; };
    app.quit();
  }, choices);
  const state = () => ev(({ BrowserWindow }) => ({ windows: BrowserWindow.getAllWindows().map((w) => w.id), willQuit: global.willQuit, prompts: global.prompts }));
  const settle = async (done) => { for (let i = 0; i < 40 && !done(await state()); i++) await sleep(250); await sleep(500); return state(); };
  // File > New Window, open a fresh copy there and edit it
  const second = async () => {
    const f2 = copy();
    const id = await ev(({ BrowserWindow, Menu }, f2) => new Promise((done) => {
      const before = new Set(BrowserWindow.getAllWindows().map((w) => w.id));
      Menu.getApplicationMenu().items.flatMap((i) => i.submenu?.items || []).find((i) => i.label === 'New Window').click();
      const w = BrowserWindow.getAllWindows().find((w) => !before.has(w.id));
      w.webContents.once('did-finish-load', () => { w.webContents.send('open-path', f2); done(w.id); });
    }), f2);
    await edit(id);
    return { id, f2, first: (await state()).windows.find((w) => w !== id) };
  };
  // let a held quit finish (or end the app if the test failed)
  const end = () => within(t.app.evaluate(({ app }) => app.exit(0)), 5000).catch(() => {});
  return { t, f, pages0, inWin, quit, state, settle, second, end };
}

export default async ({ launch }) => {
  let a = await edited(launch);
  try {
    await a.quit(2); // Cancel
    await sleep(800);
    let s = await a.state();
    assert(s.windows.length === 1 && !s.willQuit, 'Cancel must keep the app open: ' + JSON.stringify(s));

    await a.quit(0); // Save
    s = await a.settle((s) => s.willQuit);
    assert(!s.windows.length && s.willQuit, 'Save during quit must save and finish quitting: ' + JSON.stringify(s));
    assert((await pages(a.f)) === a.pages0 + 1, 'the edit was saved in place');
    console.log('quit', JSON.stringify(s));
  } finally {
    await a.end();
  }

  a = await edited(launch);
  try {
    chmodSync(a.f, 0o444);
    await a.quit(0); // Save, but the file is read-only
    await sleep(1500);
    let s = await a.state();
    assert(s.windows.length === 1 && !s.willQuit, 'a failed Save must keep the window and stop the quit: ' + JSON.stringify(s));

    chmodSync(a.f, 0o600);
    await a.inWin(null, 'window.__ls.commands.save()');
    await sleep(600);
    assert((await pages(a.f)) === a.pages0 + 1, 'the retried save wrote the file');
    // red button on the now-clean window: closes it, the old quit must not come back
    await within(a.t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()));
    s = await a.settle((s) => !s.windows.length);
    assert(!s.windows.length && !s.willQuit, 'closing after a failed quit-save must not quit the app: ' + JSON.stringify(s));
    console.log('failed save then close', JSON.stringify(s));
  } finally {
    chmodSync(a.f, 0o600);
    await a.end();
  }

  // the unsaved document sits behind an empty New Tab: Save still saves it and quits
  a = await edited(launch);
  try {
    await a.inWin(null, 'window.__ls.commands.newTab()');
    await sleep(300);
    await a.quit(0);
    const s = await a.settle((s) => s.willQuit);
    assert(!s.windows.length && s.willQuit, 'Save from an empty New Tab must save and quit: ' + JSON.stringify(s));
    assert((await pages(a.f)) === a.pages0 + 1, 'the background tab was saved');
    console.log('empty tab', JSON.stringify(s));
  } finally {
    await a.end();
  }

  // two unsaved windows, one saves and one cancels: the quit is over, nothing is asked twice
  a = await edited(launch);
  try {
    const w = await a.second();
    await a.quit({ [w.id]: 0, [w.first]: 2 });
    const s = await a.settle((s) => s.windows.length === 1);
    assert(s.windows.length === 1 && s.windows[0] === w.first && !s.willQuit, 'Cancel in one window must end the quit: ' + JSON.stringify(s));
    assert(s.prompts.filter((p) => p === w.first).length === 1 && s.prompts.filter((p) => p === w.id).length === 1, 'each window asked once: ' + JSON.stringify(s));
    assert((await pages(w.f2)) === a.pages0 + 1, 'the saving window wrote its file');
    console.log('two windows, cancel', JSON.stringify(s));
  } finally {
    await a.end();
  }

  // two unsaved windows, one saves and one discards: both close and the app quits
  a = await edited(launch);
  try {
    const w = await a.second();
    await a.quit({ [w.id]: 0, [w.first]: 1 });
    const s = await a.settle((s) => s.willQuit);
    assert(!s.windows.length && s.willQuit, 'Save + Don\'t Save must finish quitting: ' + JSON.stringify(s));
    assert(s.prompts.length === 2, 'each window asked once: ' + JSON.stringify(s));
    assert((await pages(w.f2)) === a.pages0 + 1 && (await pages(a.f)) === a.pages0, 'only the saving window wrote its file');
    console.log('two windows, discard', JSON.stringify(s));
  } finally {
    await a.end();
  }
};
