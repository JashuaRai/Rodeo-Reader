// Writing saved files: in one call (main.js's write-file, through writeWhole)
// or in pieces (renderer/js/exporter.js fileSink), so a big PDF isn't copied
// whole through IPC. A temp file next to the target (through a symlink: next
// to its target), the target's permissions kept, a read-only target left
// alone, fsync, then an atomic rename. Every way a write ends (done, failed,
// cancelled, the window gone) releases its destination and removes its temp
// file.
const fs = require('node:fs');
const path = require('node:path');

// One write at a time per destination: the real path of its folder plus its
// file name (for a symlinked file, of the file it points to, which is what
// gets replaced), resolved once when the write starts. A write waits for the
// one before it to finish; a chunked save holds the destination from
// save-open to save-close.
const locks = new Map(); // destination -> the last write's end
exports.destination = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {}
  let dir;
  try {
    dir = fs.realpathSync(path.dirname(p));
  } catch {
    dir = path.resolve(path.dirname(p));
  }
  return path.join(dir, path.basename(p));
};
// resolves, once the destination is free, to its release() (safe to call twice)
exports.lock = async (key) => {
  const before = locks.get(key);
  let release;
  const done = new Promise((r) => (release = r));
  locks.set(key, done);
  await before;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    release();
    if (locks.get(key) === done) locks.delete(key);
  };
};

// Writes carry the renderer's job id (its save watchdog's): save-cancel marks
// one cancelled, and a cancelled write stops when it gets its destination and
// again right before it replaces the file. A write's cancelled state lives
// as long as the write does; a write that replaced its file says so instead
// ('committed', remembered for the last 256 writes), so the renderer doesn't
// report a save that happened as failed.
const live = new Map(); // job id -> { cancelled } while its write runs
const done = new Map(); // job id -> 'committed' | 'cancelled' (the last 256)
const remember = (id, state) => {
  done.delete(id);
  done.set(id, state);
  if (done.size > 256) done.delete(done.keys().next().value);
};
const begin = (id) => {
  if (id == null) return () => {};
  const w = live.get(id) || { cancelled: done.get(id) === 'cancelled', n: 0 };
  w.n++;
  live.set(id, w);
  return () => --w.n || live.delete(id);
};
const cancelled = (id) => id != null && (live.get(id)?.cancelled || done.get(id) === 'cancelled');
const stop = () => new Error('cancelled');

// Where and how a write to `p` goes: { dest, mode }
const target = (p) => {
  if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('bad path');
  if (!fs.existsSync(p)) return { dest: p, mode: null }; // a new file: the default mode (0666 minus umask)
  const dest = fs.realpathSync(p); // through a symlink: its target, not the link
  fs.accessSync(dest, fs.constants.W_OK); // a locked / read-only file stays untouched (EACCES)
  return { dest, mode: fs.statSync(dest).mode & 0o7777 };
};
let seq = 0;
const tmpFor = (dest) => path.join(path.dirname(dest), `.${path.basename(dest)}.${process.pid}.${Date.now()}.${++seq}.lasso-tmp`);
const rm = (f) => {
  try {
    fs.rmSync(f, { force: true });
  } catch {}
};
// fsync and close `fd` (closed whatever happens), then, unless the job was
// cancelled meanwhile, replace dest
const commit = (fd, mode, tmp, dest, job) => {
  try {
    if (mode != null) fs.fchmodSync(fd, mode); // replacing a file keeps its permissions
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (cancelled(job)) throw stop();
  fs.renameSync(tmp, dest);
  if (job != null) remember(job, 'committed');
};

// The whole file in one call.
exports.writeWhole = async (p, bytes, job) => {
  const end = begin(job);
  let release = () => {};
  try {
    release = await exports.lock(exports.destination(p));
    return writeLocked(p, bytes, job);
  } finally {
    release();
    end();
  }
};
const writeLocked = (p, bytes, job) => {
  let tmp = null, fd = null;
  try {
    if (cancelled(job)) throw stop();
    const { dest, mode } = target(p);
    tmp = tmpFor(dest);
    fd = fs.openSync(tmp, 'wx', mode ?? 0o666);
    fs.writeFileSync(fd, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const f = fd;
    fd = null;
    commit(f, mode, tmp, dest, job);
    tmp = null;
  } finally {
    if (fd != null) try { fs.closeSync(fd); } catch {}
    if (tmp) rm(tmp);
  }
  return true;
};

exports.register = (api) => {
  const open = new Map(); // token -> { fd, tmp, dest, mode, p, job, sender, release, gone }
  let next = 1;
  // ends write `token` without replacing anything
  const abort = (token) => {
    const w = open.get(token);
    if (!w) return;
    open.delete(token);
    try {
      if (!w.sender.isDestroyed()) w.sender.removeListener('destroyed', w.gone), w.sender.removeListener('render-process-gone', w.gone);
      if (w.fd != null) try { fs.closeSync(w.fd); } catch {}
      if (w.tmp) rm(w.tmp);
    } finally {
      w.release();
      w.end();
    }
  };
  api.handle('save-open', async (e, p, job = null) => {
    const end = begin(job);
    let release;
    try {
      release = await exports.lock(exports.destination(p));
    } catch (err) {
      end();
      throw err;
    }
    let tmp = null;
    try {
      if (cancelled(job)) throw stop();
      if (e.sender.isDestroyed()) throw new Error('window closed');
      const { dest, mode } = target(p);
      tmp = tmpFor(dest);
      const fd = fs.openSync(tmp, 'wx', mode ?? 0o666);
      const token = next++;
      const w = { fd, tmp, dest, mode, p, job, sender: e.sender, release, end, gone: () => abort(token) };
      open.set(token, w);
      e.sender.once('destroyed', w.gone);
      e.sender.once('render-process-gone', w.gone); // (a crashed renderer's save must not hold its destination)
      return token;
    } catch (err) {
      if (tmp) rm(tmp);
      release();
      end();
      throw err;
    }
  });
  api.handle('save-chunk', (_e, token, bytes) => {
    const w = open.get(token);
    if (!w) throw new Error('no such save');
    try {
      if (cancelled(w.job)) throw stop();
      const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let off = 0; off < b.length;) off += fs.writeSync(w.fd, b, off, b.length - off);
    } catch (err) {
      abort(token);
      throw err;
    }
    return true;
  });
  api.handle('save-close', (_e, token, ok) => {
    const w = open.get(token);
    if (!w) throw new Error('no such save');
    if (!ok) return abort(token), false;
    try {
      const fd = w.fd;
      w.fd = null;
      commit(fd, w.mode, w.tmp, w.dest, w.job);
      w.tmp = null;
    } finally {
      abort(token); // (after a commit: only lets the destination go)
    }
    if (!api.agentMode) api.app.addRecentDocument(w.p);
    return true;
  });
  // the renderer's watchdog gave up on job `id`: 'committed' when it already
  // replaced its file, else 'cancelled' (an open chunked write of it ends now)
  api.handle('save-cancel', (_e, id) => {
    if (done.get(id) === 'committed') return 'committed';
    if (live.has(id)) live.get(id).cancelled = true;
    else remember(id, 'cancelled'); // (its write hasn't reached main yet)
    for (const [token, w] of open) if (w.job === id) abort(token);
    return 'cancelled';
  });
};
