// Crash recovery (docs/ARCHITECTURE.md "Crash recovery"): the unsaved state of each open document,
// in userData/Recovery/<random id>/, readable by this user only. Nothing here is logged or sent.
//   state.json   the document's state (renderer/js/features/recovery.js); written whole to a
//                temporary file and renamed, so a crash while writing leaves the one before
//   <sha256>     its parts (pixels, page contents, recognized text, fonts), each stored once
//   src-<n>      the bytes of a file its pages come from (an APFS clone where it can be)
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const MB = 1 << 20;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const okId = (id) => { if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('bad id'); return id; };
const okRef = (r) => { if (!/^[0-9a-f]{64}$/.test(r)) throw new Error('bad ref'); return r; };
const okN = (n) => { if (!Number.isInteger(n) || n < 0) throw new Error('bad source'); return n; };
const buf = (b) => Buffer.from(b.buffer, b.byteOffset, b.byteLength);

async function print(p) { // size, time, and the hashes of the first and last megabyte
  const h = await fsp.open(p, 'r');
  try {
    const { size, mtimeMs } = await h.stat(), n = Math.min(size, MB), at = async (off) => {
      const b = Buffer.alloc(n);
      for (let k = 0; k < n; ) {
        const { bytesRead } = await h.read(b, k, n - k, off + k);
        if (!bytesRead) throw new Error('short read');
        k += bytesRead;
      }
      return sha(b);
    };
    return { size, mtimeMs, head: await at(0), tail: await at(size - n) };
  } finally {
    await h.close();
  }
}
const same = (a, b) => !!a && !!b && a.size === b.size && a.head === b.head && a.tail === b.tail;
// (a file iCloud or a network volume won't hand over in time counts as unreadable)
const within = (p, ms = 8000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms).unref?.())]);

async function put(file, bytes) {
  const tmp = `${file}.tmp`;
  const h = await fsp.open(tmp, 'w', 0o600);
  try {
    await h.writeFile(bytes);
    await h.sync();
  } finally {
    await h.close();
  }
  return tmp;
}

exports.register = (api) => {
  const { app } = api;
  const ROOT = path.join(app.getPath('userData'), 'Recovery');
  const dir = (id) => path.join(ROOT, okId(id));
  const own = new Map(); // id -> the webContents id whose renderer keeps it
  const paths = new Map(); // id -> its document's path
  const dead = new Set(); // removed for good: a write still on its way is dropped
  const chains = new Map();
  // what happens to one journal happens in order
  const serial = (id, fn) => {
    const run = (chains.get(id) || Promise.resolve()).then(fn);
    const end = run.catch(() => {}).then(() => chains.get(id) === end && chains.delete(id));
    chains.set(id, end);
    return run;
  };
  const claim = (e, id) => {
    const o = own.get(okId(id));
    if (dead.has(id)) throw new Error('removed');
    if (o != null && o !== e.sender.id) throw new Error('another window has it');
    own.set(id, e.sender.id);
    fs.mkdirSync(dir(id), { recursive: true, mode: 0o700 });
  };
  const remove = (id) => {
    dead.add(okId(id));
    own.delete(id);
    try { fs.rmSync(dir(id), { recursive: true, force: true }); } catch {}
  };
  const keeps = (e, id) => own.get(okId(id)) === e.sender.id && !dead.has(id);

  // ---------- writing ----------
  api.handle('recovery-blob', (e, id, ref, bytes) => {
    claim(e, id);
    return serial(id, async () => {
      if (dead.has(id)) return; // (its renderer may be gone by now: what it handed over still counts)
      const file = path.join(dir(id), okRef(ref));
      // (its tab closed meanwhile: the folder went under it, and nothing of it is wanted)
      await put(file, buf(bytes)).then((tmp) => fsp.rename(tmp, file)).catch((err) => { if (!dead.has(id)) throw err; });
    });
  });
  // a file the document's pages come from, cloned from disk if it is still the one that was
  // opened; false: the renderer sends the bytes it holds (recovery-source-part)
  api.handle('recovery-source', (e, id, n, src) => {
    claim(e, id);
    return serial(id, async () => {
      const file = path.join(dir(id), `src-${okN(n)}`);
      try {
        if (typeof src.path !== 'string' || !path.isAbsolute(src.path) || !same(await within(print(src.path)), src)) return false;
        await within(fsp.copyFile(src.path, file, fs.constants.COPYFILE_FICLONE), 60000);
        await fsp.chmod(file, 0o600);
        return same(await print(file), src);
      } catch {
        return false;
      }
    });
  });
  api.handle('recovery-source-part', (e, id, n, off, bytes) => {
    claim(e, id);
    return serial(id, async () => {
      const file = path.join(dir(id), `src-${okN(n)}`);
      if (!off) await fsp.rm(file, { force: true });
      const h = await fsp.open(file, off ? 'r+' : 'w', 0o600);
      try {
        const b = buf(bytes);
        for (let k = 0; k < b.length; ) k += (await h.write(b, k, b.length - k, off + k)).bytesWritten;
      } finally {
        await h.close();
      }
    });
  });
  api.handle('recovery-write', (e, id, state) => {
    claim(e, id);
    paths.set(id, state.doc?.path || null);
    return serial(id, async () => {
      if (dead.has(id)) return;
      const file = path.join(dir(id), 'state.json');
      const tmp = await put(file, JSON.stringify({ ...state, pid: process.pid }));
      if (api.HIDDEN && globalThis.__recoveryHold) await new Promise((r) => setTimeout(r, globalThis.__recoveryHold)); // tests
      if (dead.has(id)) return void (await fsp.rm(tmp, { force: true }));
      await fsp.rename(tmp, file);
      const live = new Set(state.blobs);
      for (const f of await fsp.readdir(dir(id))) if (/^[0-9a-f]{64}$/.test(f) && !live.has(f)) await fsp.rm(path.join(dir(id), f), { force: true });
    });
  });
  // nothing unsaved any more. `all`: the document was closed; else its sources stay while it is
  // open (after a Save the file on disk is no longer the one its pages come from)
  api.handle('recovery-clear', (e, id, all) => {
    if (!keeps(e, id)) return;
    if (all) return remove(id);
    return serial(id, async () => {
      if (!keeps(e, id)) return;
      await fsp.rm(path.join(dir(id), 'state.json'), { force: true });
      for (const f of await fsp.readdir(dir(id)).catch(() => [])) if (!f.startsWith('src-')) await fsp.rm(path.join(dir(id), f), { force: true });
    });
  });
  api.handle('recovery-print', (_e, p) => within(print(p)).catch(() => null));

  // ---------- reading ----------
  const read = async (id) => {
    const s = JSON.parse(await fsp.readFile(path.join(dir(id), 'state.json'), 'utf8'));
    if (s.format !== 1 || !Array.isArray(s.pages) || !s.pages.length) throw new Error('not a journal');
    return s;
  };
  const alive = (pid) => {
    if (!pid || pid === process.pid) return false;
    try {
      process.kill(pid, 0);
      return execFileSync('/bin/ps', ['-p', String(pid), '-o', 'comm=']).toString().trim() === process.execPath; // another copy of the app has it open
    } catch {
      return false;
    }
  };
  const check = async (s) => {
    if (!s.doc.path) return null;
    if (!fs.existsSync(s.doc.path)) return 'missing';
    return s.disk && !same(await within(print(s.doc.path)).catch(() => null), s.disk) ? 'changed' : null;
  };
  const orphans = async () => {
    const out = [];
    for (const id of await fsp.readdir(ROOT).catch(() => [])) {
      if (!/^[0-9a-f-]{36}$/.test(id) || own.has(id) || dead.has(id)) continue;
      const file = path.join(ROOT, id, 'state.json');
      const st = await fsp.stat(file).catch(() => null);
      if (!st) continue;
      try {
        const s = await read(id);
        if (!alive(s.pid)) out.push({ id, name: s.doc.name, path: s.doc.path, at: st.mtimeMs, changes: s.changes, problem: await check(s) });
      } catch {
        out.push({ id, name: null, at: st.mtimeMs, problem: 'unreadable' });
      }
    }
    return out.sort((a, b) => b.at - a.at);
  };
  api.handle('recovery-list', orphans);
  // a file just opened: does a journal hold unsaved changes to it? (test runs share a profile: LS_RECOVERY)
  api.handle('recovery-for', async (_e, p) => (!api.HIDDEN || !!process.env.LS_RECOVERY) && (await orphans()).some((x) => x.path === p));
  api.handle('recovery-open', async (e, id) => {
    claim(e, id);
    const s = await serial(id, () => read(id)); // (after a write still under way)
    return { state: s, problem: await check(s) };
  });
  api.handle('recovery-release', (e, id) => void (keeps(e, id) && own.delete(id)));
  api.handle('recovery-discard', (_e, id) => void (own.has(okId(id)) || remove(id)));
  api.handle('recovery-get', async (e, id, ref) => {
    const b = await fsp.readFile(path.join(dir(id), okRef(ref)));
    if (sha(b) !== ref) throw new Error('damaged part');
    return b;
  });
  api.handle('recovery-get-source', async (e, id, n, src) => {
    const file = path.join(dir(id), `src-${okN(n)}`);
    if (!same(await print(file), src)) throw new Error('damaged source');
    return fsp.readFile(file);
  });

  // ---------- windows ----------
  const tabsOf = new Map(); // webContents id -> what its window shows, as its renderer last said
  const reopen = new Map(); // webContents id -> what to open again after its renderer went
  let launched = false;
  api.ipcMain.on('recovery-tabs', (e, tabs) => tabsOf.set(e.sender.id, tabs));
  api.handle('recovery-startup', async (e) => {
    // (a page loaded again by hand: what it kept waits for the next launch)
    for (const [id, wc] of own) if (wc === e.sender.id) own.delete(id);
    const back = reopen.get(e.sender.id) || null, first = !launched;
    reopen.delete(e.sender.id);
    launched = true;
    if (back) {
      const has = async (id) => id && (await serial(id, () => fs.existsSync(path.join(dir(id), 'state.json'))));
      for (const x of back.tabs) if (!(await has(x.id))) x.id = null;
      back.tabs = back.tabs.filter((x) => x.id || x.path);
      return { back };
    }
    // (test runs share a profile: they ask for the sheet)
    return { sheet: first && (!api.HIDDEN || !!process.env.LS_RECOVERY) && (await orphans()).length > 0 };
  });
  app.on('render-process-gone', (_e, wc, details) => {
    const win = api.BrowserWindow.fromWebContents(wc);
    if (details.reason === 'clean-exit' || !win || win.isDestroyed() || !api.windows.has(win) || win.lasso.forceClose) return;
    const tabs = [...(tabsOf.get(wc.id) || [])];
    for (const [id, w] of [...own]) {
      if (w !== wc.id) continue;
      own.delete(id);
      if (tabs.some((x) => x.id === id)) continue;
      // (its tab said no journal yet: the first write came just now)
      const tab = tabs.find((x) => !x.id && x.path && x.path === paths.get(id));
      if (tab) tab.id = id;
      else tabs.push({ id });
    }
    Object.assign(win.lasso, { dirty: false, busy: false, offPage: false, saveClosing: false, deferred: null, quitAfter: false });
    win.setDocumentEdited(false);
    // three times in two minutes: nothing is opened by itself, the sheet offers it
    const now = Date.now(), times = (win.lasso.crashes = [...(win.lasso.crashes || []).filter((x) => now - x < 120000), now]);
    reopen.set(wc.id, { reason: details.reason, tabs: times.length < 3 ? tabs : [], again: times.length >= 3 });
    tabsOf.delete(wc.id);
    setTimeout(() => win.isDestroyed() || win.loadURL('app://lasso/index.html'), 100);
  });
  app.on('browser-window-created', (_e, win) => {
    const wc = win.webContents.id;
    win.on('closed', () => {
      // closed the ordinary way: saved, or not wanted
      tabsOf.delete(wc);
      reopen.delete(wc);
      for (const [id, w] of [...own]) if (w === wc) remove(id);
    });
  });
  // folders that hold no state (the app went right after a Save)
  app.whenReady().then(async () => {
    for (const id of await fsp.readdir(ROOT).catch(() => [])) {
      const d = path.join(ROOT, id), st = await fsp.stat(d).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 864e5 && /^[0-9a-f-]{36}$/.test(id) && !own.has(id) && !fs.existsSync(path.join(d, 'state.json'))) fs.rmSync(d, { recursive: true, force: true });
    }
  });
};
