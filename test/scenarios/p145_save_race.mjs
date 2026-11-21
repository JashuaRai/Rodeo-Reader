// One write at a time. In main, per destination (its folder's real path plus
// its file name, so a new file through a symlinked folder and through the
// folder itself is one destination): a second write waits for the first to
// finish, chunked or not, and the file ends with the later one. In the
// window, every write runs whole, one after another: an Export Flattened
// started while a Save is paused in a page hook doesn't begin until that
// Save is done. A write that stops making progress fails with a message after
// the watchdog's time (shortened here), leaves the file and the tab's edited
// mark as they were, and lets the next write go.
import { symlinkSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, readdirSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
const root = new URL('../..', import.meta.url).pathname;
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const dir = TMP + 'p145_dir/', dirLink = TMP + 'p145_dirlink';
  rmSync(dir, { recursive: true, force: true });
  rmSync(dirLink, { force: true });
  mkdirSync(dir);
  symlinkSync(dir, dirLink);
  const target = dir + 'target.pdf', link = dir + 'link.pdf';
  writeFileSync(target, 'original');
  symlinkSync(target, link);
  const t = await launch(null);
  // steps run in order; a step marked 'bg' is started and not waited for
  // ('wait' waits for it); returns what each did and in which order they ended
  const run = (steps) => t.eval(async (steps) => {
    const enc = (s) => new TextEncoder().encode(s);
    const ended = [], tokens = {}, bg = {};
    const clean = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    const one = async (what, who, path, body) => {
      if (what === 'open') tokens[who] = await window.host.feat('save-open', path);
      else if (what === 'chunk') await window.host.feat('save-chunk', tokens[who], enc(body));
      else if (what === 'close') await window.host.feat('save-close', tokens[who], true);
      else if (what === 'cancel') await window.host.feat('save-close', tokens[who], false);
      else if (what === 'write') await window.host.writeFile(path, enc(body));
    };
    for (const [what, who, path, body, mode] of steps) {
      if (what === 'wait') { await bg[who]; continue; }
      if (what === 'pause') { await new Promise((r) => setTimeout(r, 400)); continue; }
      const p = one(what, who, path, body).then(() => ended.push(`${who} ${what}`), (e) => ended.push(`${who} ${what}: ${clean(e)}`));
      if (mode === 'bg') bg[who] = p;
      else await p;
    }
    return ended;
  }, steps);

  // 1. a new file through a symlinked folder and through the folder: one destination
  const fresh = 'new.pdf';
  rmSync(dir + fresh, { force: true });
  let ended = await run([['open', 'A', `${dirLink}/${fresh}`], ['chunk', 'A', '', 'AAAA'], ['write', 'B', dir + fresh, 'BBBB', 'bg'], ['pause'], ['close', 'A'], ['wait', 'B']]);
  console.log(JSON.stringify(ended));
  assert(JSON.stringify(ended) === JSON.stringify(['A open', 'A chunk', 'A close', 'B write']), 'B did not wait for A: ' + JSON.stringify(ended));
  assert(readFileSync(dir + fresh, 'latin1') === 'BBBB', 'the file is not the later write');
  // 2. two chunked saves of one file (through its symlink): the second opens once the first is done
  ended = await run([['open', 'A', target], ['open', 'B', link, '', 'bg'], ['pause'], ['chunk', 'A', '', 'AA2'], ['close', 'A'], ['wait', 'B'], ['chunk', 'B', '', 'BB2'], ['close', 'B']]);
  console.log(JSON.stringify(ended));
  assert(JSON.stringify(ended) === JSON.stringify(['A open', 'A chunk', 'A close', 'B open', 'B chunk', 'B close']), 'chunked saves overlapped: ' + JSON.stringify(ended));
  assert(readFileSync(target, 'latin1') === 'BB2', 'chunked: the file is not the later save');
  // 3. one after the other: all fine, the file is the last
  ended = await run([['write', 'A', target, 'A4'], ['open', 'B', link], ['chunk', 'B', '', 'B4'], ['close', 'B'], ['write', 'C', link, 'C4']]);
  assert(ended.every((l) => !l.includes(':')) && readFileSync(target, 'latin1') === 'C4', 'sequential saves: ' + JSON.stringify(ended));
  // a cancelled chunked save frees its destination
  ended = await run([['open', 'A', target], ['chunk', 'A', '', 'x'], ['write', 'B', target, 'B5', 'bg'], ['pause'], ['cancel', 'A'], ['wait', 'B']]);
  assert(JSON.stringify(ended) === JSON.stringify(['A open', 'A chunk', 'A cancel', 'B write']) && readFileSync(target, 'latin1') === 'B5', 'after a cancelled save: ' + JSON.stringify(ended));
  // finished saves leave no 'destroyed' listeners on the window behind
  const listeners = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.listenerCount('destroyed'));
  const before = await listeners();
  await run([['open', 'D', target], ['chunk', 'D', '', 'D5'], ['close', 'D'], ['open', 'E', link], ['chunk', 'E', '', 'E5'], ['close', 'E']]);
  assert((await listeners()) === before, `listeners grew from ${before} to ${await listeners()}`);
  assert(readFileSync(target, 'latin1') === 'E5', 'last chunked save not on disk');
  await t.close();
  const left = readdirSync(dir).filter((f) => f.endsWith('.lasso-tmp'));
  assert(!left.length, 'temp files left: ' + left);

  // 4. the window: Save paused in a page hook, then Export Flattened
  const doc = dir + 'doc.pdf', flat = dir + 'doc (flattened).pdf';
  copyFileSync(root + 'test/fixtures/word_letter.pdf', doc);
  rmSync(flat, { force: true });
  const w = await launch(doc);
  await w.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })), flat);
  await w.eval(async () => {
    const { registerPageExportHook } = await import('./js/exporter.js');
    window.calls = [];
    window.__unhook = registerPageExportHook(async ({ sourceTextKept }) => {
      window.calls.push(sourceTextKept ? 'save' : 'flat');
      if (!window.released) await new Promise((r) => (window.release = r));
    });
    await window.__ls.commands.rotatePage();
    window.saving = window.__ls.commands.save();
  });
  await w.win.waitForFunction(() => !!window.release);
  await w.eval(() => { window.exporting = window.__ls.commands.exportFlat(); });
  await w.win.waitForTimeout(1500); // every chance for the export to start
  const mid = await w.eval(() => window.calls.slice());
  assert(JSON.stringify(mid) === '["save"]' && !existsSync(flat), 'Export Flattened began while Save was paused: ' + JSON.stringify(mid));
  await w.eval(async () => { window.released = true; window.release(); await Promise.all([window.saving, window.exporting]); });
  const calls = await w.eval(() => window.calls);
  assert(calls[0] === 'save' && calls.at(-1) === 'flat' && calls.lastIndexOf('save') < calls.indexOf('flat'), 'writes overlapped: ' + JSON.stringify(calls));
  assert(existsSync(flat), 'the flattened export was not written');

  // 5. a write that stops making progress: fails with a message, the file and
  // the edited mark stay, the next write goes
  const bytes0 = readFileSync(doc);
  await w.eval(async () => {
    window.__unhook();
    const { registerPageExportHook } = await import('./js/exporter.js');
    window.__unhook = registerPageExportHook(() => new Promise(() => {})); // never ends
    window.__ls.writeStall = 1500;
    await window.__ls.commands.rotatePage();
  });
  const t0 = Date.now();
  const r = await w.eval(async () => {
    const ok = await window.__ls.commands.save();
    return { ok, toast: document.getElementById('toast').textContent, dirty: window.__ls.history.stateId !== window.__ls.savedTop, busy: !document.getElementById('busy').hidden };
  });
  console.log('stalled save', JSON.stringify(r), Date.now() - t0, 'ms');
  assert(r.ok === false && /stopped making progress for 2 seconds|stopped making progress/.test(r.toast), 'no stall message: ' + JSON.stringify(r));
  assert(r.dirty && !r.busy, 'after a stalled save the tab must stay edited and the window usable: ' + JSON.stringify(r));
  assert(Date.now() - t0 < 15000, 'the watchdog took too long');
  assert(readFileSync(doc).equals(bytes0), 'the stalled save changed the file');
  const r2 = await w.eval(async () => {
    window.__unhook();
    const ok = await window.__ls.commands.save();
    return { ok, dirty: window.__ls.history.stateId !== window.__ls.savedTop };
  });
  assert(r2.ok && !r2.dirty && !readFileSync(doc).equals(bytes0), 'the next save after a stall: ' + JSON.stringify(r2));
  assert(!w.errors().filter((e) => !/stopped making progress/.test(e)).length, w.errors().join('\n'));
};
