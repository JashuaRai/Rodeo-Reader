// One write at a time. In main, per destination (its folder's real path plus
// its file name, so a new file through a symlinked folder and through the
// folder itself is one destination): a second write waits for the first to
// finish, chunked or not, and the file ends with the later one. In the
// window, every write runs whole, one after another: an Export Flattened
// started while a Save is paused in a page hook doesn't begin until that
// Save is done, and a Save As then an Export Flattened to the same file
// write in that order, file dialogs included. A write that stops making
// progress fails with a message after the watchdog's time (shortened here),
// leaves the file and the tab's edited mark as they were, and lets the next
// write go; also when it was waiting in main for its destination, which it
// then never replaces. After any failed or cancelled write (a last piece
// answered after the cancel, a temp file that can't be removed, a failed
// rename) the same destination can be written again at once. Main remembers
// a write as committed only once its rename succeeded, keeps a waiting
// write's cancellation for as long as it waits (whatever else is written
// meanwhile), and closes the descriptor when fsync fails. A Save whose file
// was replaced but whose answer is held is settled as saved by the watchdog,
// and the next queued command runs.
import { symlinkSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, readdirSync, chmodSync } from 'node:fs';
import { py } from '../pdfcheck.mjs';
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

  // 6. Save paused, then Save As and Export Flattened to one new file: they
  // write in the order they were asked for, so the file is the flattened one
  const shared = dir + 'shared.pdf';
  rmSync(shared, { force: true });
  await w.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })), shared);
  await w.eval(async () => {
    const { registerPageExportHook } = await import('./js/exporter.js');
    window.calls = [];
    window.released = false;
    window.release = null;
    window.__unhook = registerPageExportHook(async ({ sourceTextKept }) => {
      window.calls.push(sourceTextKept ? 'normal' : 'flat');
      if (!window.released) await new Promise((r) => (window.release = r));
    });
    window.__ls.writeStall = 60000;
    await window.__ls.commands.rotatePage();
    window.first = window.__ls.commands.save();
  });
  await w.win.waitForFunction(() => !!window.release);
  await w.eval(() => { window.second = window.__ls.commands.saveAs(); window.third = window.__ls.commands.exportFlat(); });
  await w.win.waitForTimeout(500);
  await w.eval(async () => { window.released = true; window.release(); await Promise.all([window.first, window.second, window.third]); window.__unhook(); });
  const order = await w.eval(() => window.calls.filter((c, i, a) => c !== a[i - 1]));
  console.log('order', JSON.stringify(order));
  // (the flattened file: its pages are pictures, no font but the invisible layer's)
  const fonts = JSON.stringify(py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1])
print(json.dumps(sorted(set(str(f.get('/BaseFont')) for pg in p.pages for f in (pg.Resources.get('/Font') or {}).values()))))`, shared));
  assert(JSON.stringify(order) === '["normal","flat"]' && fonts === '["/LassoGlyphless"]', 'Save As and Export Flattened out of order: ' + JSON.stringify(order) + ' ' + fonts);

  // 7. a Save waiting in main for its destination (held by a chunked write)
  // is given up on: when the destination frees, it doesn't replace the file
  const before7 = readFileSync(doc);
  const holder = await w.eval((p) => window.host.feat('save-open', p), doc);
  const r7 = await w.eval(async () => {
    window.__ls.writeStall = 1000;
    await window.__ls.commands.rotatePage();
    // (Save writes to the opened file, not the last Save As target)
    window.__ls.doc.savePath = window.__ls.doc.sources[0].path;
    return { ok: await window.__ls.commands.save(), dirty: window.__ls.history.stateId !== window.__ls.savedTop };
  });
  await w.eval((k) => window.host.feat('save-close', k, false), holder);
  await w.win.waitForTimeout(800);
  assert(r7.ok === false && r7.dirty && readFileSync(doc).equals(before7), 'a timed-out Save replaced the file once its destination freed: ' + JSON.stringify(r7));
  await w.eval(() => (window.__ls.writeStall = 60000));
  await w.close();

  // 8. after a failed or cancelled write, the destination is free at once
  const f = await launch(null);
  const again = (p) => f.eval((p) => Promise.race([window.host.writeFile(p, new Uint8Array([1, 2, 3])).then(() => 'written', (e) => 'failed: ' + e.message), new Promise((r) => setTimeout(() => r('still waiting'), 1500))]), p);
  // a. the last piece of a big write answered only after the write was cancelled
  const big = dir + 'big.png';
  await f.app.evaluate(({ ipcMain }) => {
    const h = ipcMain._invokeHandlers, key = 'feat:save-chunk', orig = h.get(key);
    let n = 0;
    h.set(key, async (...a) => {
      const r = await orig(...a);
      if (++n === 3) await new Promise((res) => setTimeout(res, 400)), h.set(key, orig);
      return r;
    });
  });
  const a8 = await f.eval(async (p) => {
    const { writeFileInPieces } = await import('./js/exporter.js');
    const job = { cancelled: false, tick() {} };
    const w = writeFileInPieces(p, new Uint8Array(17 * 1024 * 1024), job);
    setTimeout(() => (job.cancelled = true), 250);
    return w.then(() => 'written', (e) => String(e.message));
  }, big);
  const a8next = await again(big);
  assert(a8 === 'cancelled' && a8next === 'written', 'after a cancel answered late: ' + JSON.stringify([a8, a8next]));
  // b. a cancelled chunked write whose temp file can't be removed (read-only folder)
  const ro = dir + 'ro/';
  mkdirSync(ro, { recursive: true });
  const k8 = await f.eval((p) => window.host.feat('save-open', p), ro + 'x.pdf');
  chmodSync(ro, 0o555);
  const b8 = await f.eval((k) => window.host.feat('save-close', k, false).then(() => 'closed', (e) => 'failed: ' + e.message), k8);
  chmodSync(ro, 0o755);
  const b8next = await again(ro + 'x.pdf');
  assert(b8next === 'written', 'after a cancel whose clean-up failed: ' + JSON.stringify([b8, b8next]));
  // c. a write whose rename fails (a folder in the file's place)
  const isdir = dir + 'isdir.pdf';
  mkdirSync(isdir, { recursive: true });
  const c8 = await again(isdir), c8next = await again(isdir);
  assert(c8.startsWith('failed') && c8next.startsWith('failed'), 'after a failed rename the destination stayed held: ' + JSON.stringify([c8, c8next]));
  // d. a write cancelled by its job id while waiting for the destination
  const d8 = dir + 'd8.pdf';
  const k = await f.eval((p) => window.host.feat('save-open', p), d8);
  const d8r = await f.eval(async ([p, k]) => {
    const w = window.host.writeFile(p, new Uint8Array([9]), 'job-d8').then(() => 'written', (e) => 'failed: ' + e.message);
    await new Promise((r) => setTimeout(r, 200));
    const c = await window.host.feat('save-cancel', 'job-d8');
    await window.host.feat('save-close', k, false);
    return [c, await w];
  }, [d8, k]);
  assert(d8r[0] === 'cancelled' && /cancelled/.test(d8r[1]) && !existsSync(d8) && (await again(d8)) === 'written', 'a write cancelled while waiting: ' + JSON.stringify(d8r));
  // (the read-only folder's temp file couldn't be removed then: nothing can)
  for (const n of readdirSync(ro)) if (n.endsWith('.lasso-tmp')) rmSync(ro + n);
  const left8 = readdirSync(dir, { recursive: true }).filter((n) => String(n).endsWith('.lasso-tmp'));
  assert(!left8.length, 'temp files left: ' + left8);
  await f.close();

  // 9. main's write code on its own
  const { createRequire } = await import('node:module');
  const fsm = createRequire(import.meta.url)('node:fs');
  const writer = createRequire(import.meta.url)(root + 'main/savefile.js');
  const { EventEmitter } = await import('node:events');
  const handlers = new Map(), sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  writer.register({ handle: (n, fn) => handlers.set(n, fn), app: { addRecentDocument() {} } });
  const call = (name, ...a) => handlers.get('save-' + name)({ sender }, ...a);
  const nine = dir + 'nine/';
  mkdirSync(nine, { recursive: true });
  // a. a failed rename is no commit
  mkdirSync(nine + 'folder.pdf', { recursive: true });
  await writer.writeWhole(nine + 'folder.pdf', new Uint8Array([1]), 'job-folder').catch(() => {});
  assert(call('cancel', 'job-folder') === 'cancelled', 'a failed rename was remembered as committed');
  // b. a cancelled write waiting for its destination stays cancelled through 300 other writes
  writeFileSync(nine + 'kept.pdf', 'original');
  const holder9 = await call('open', nine + 'kept.pdf', 'job-holder');
  const waiting = writer.writeWhole(nine + 'kept.pdf', new Uint8Array([9]), 'job-waiting').then(() => 'written', (e) => e.message);
  await new Promise((r) => setTimeout(r, 50));
  assert(call('cancel', 'job-waiting') === 'cancelled', 'cancel of a waiting write');
  for (let k = 0; k < 300; k++) await writer.writeWhole(nine + 'other.pdf', new Uint8Array([k & 255]), 'job-other-' + k);
  call('close', holder9, false);
  assert((await waiting) === 'cancelled' && readFileSync(nine + 'kept.pdf', 'latin1') === 'original', 'a cancelled write replaced the file after 300 others');
  // c. fsync fails: the descriptor is closed, the file kept, a retry works
  for (const mode of ['whole', 'chunked']) {
    let fd = null;
    const fsync = fsm.fsyncSync;
    fsm.fsyncSync = (x) => { fd = x; throw Object.assign(new Error('injected EIO'), { code: 'EIO' }); };
    try {
      if (mode === 'whole') await writer.writeWhole(nine + 'kept.pdf', new Uint8Array([7]), 'job-eio-' + mode);
      else { const k = await call('open', nine + 'kept.pdf', 'job-eio-' + mode); call('chunk', k, new Uint8Array([7])); call('close', k, true); }
    } catch {}
    fsm.fsyncSync = fsync;
    let open = false;
    try { fsm.fstatSync(fd); open = true; } catch {}
    assert(fd !== null && !open && readFileSync(nine + 'kept.pdf', 'latin1') === 'original', `${mode}: after a failed fsync the descriptor is ${open ? 'still open' : 'closed'}`);
    await writer.writeWhole(nine + 'kept.pdf', new Uint8Array([79]), 'job-retry-' + mode);
    assert(readFileSync(nine + 'kept.pdf', 'latin1') === 'O', `${mode}: the retry after a failed fsync`);
    writeFileSync(nine + 'kept.pdf', 'original');
  }

  // 10. the Save's file is replaced but its answer is held: the watchdog
  // settles it as saved (with its warnings) and the queued Save As runs
  const doc10 = dir + 'ten.pdf', as10 = dir + 'ten as.pdf';
  copyFileSync(root + 'test/fixtures/word_letter.pdf', doc10);
  rmSync(as10, { force: true });
  const g = await launch(doc10);
  await g.app.evaluate(({ dialog, ipcMain }, f) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: f });
    const h = ipcMain._invokeHandlers, orig = h.get('write-file');
    h.set('write-file', async (...a) => {
      const r = await orig(...a);
      if (globalThis.holdReply) (globalThis.holdReply = false), await new Promise((res) => (globalThis.releaseReply = res));
      return r;
    });
    globalThis.holdReply = true;
  }, as10);
  const r10 = await g.eval(async () => {
    window.__ls.writeStall = 1000;
    await window.__ls.commands.rotatePage();
    const first = window.__ls.commands.save(), second = window.__ls.commands.saveAs();
    const t0 = Date.now();
    const a = await first;
    const cleanAfterFirst = window.__ls.history.stateId === window.__ls.savedTop;
    const b = await Promise.race([second, new Promise((r) => setTimeout(() => r('still queued'), 8000))]);
    return { a, cleanAfterFirst, b, ms: Date.now() - t0 };
  });
  await g.app.evaluate(() => globalThis.releaseReply?.());
  console.log('held reply', JSON.stringify(r10));
  assert(r10.a === true && r10.cleanAfterFirst && r10.b === true && existsSync(as10), 'a committed Save with a held answer: ' + JSON.stringify(r10));
  await g.close();
};
