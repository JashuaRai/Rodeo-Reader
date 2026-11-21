// Writing a saved file in pieces (renderer/js/exporter.js writeFileInPieces),
// so a big PDF isn't copied whole through IPC. Same rules as main.js's
// write-file: a temp file next to the target (through a symlink: next to its
// target), the target's permissions kept, a read-only target left alone,
// fsync, then an atomic rename; nothing is left behind on failure or when
// the window goes away mid-write.
const fs = require('node:fs');
const path = require('node:path');

// One write at a time per destination: the real path of its folder plus its
// file name (for a symlinked file, of the file it points to, which is what
// gets replaced), resolved once when the write starts (main.js's write-file
// uses this too). A write waits for the one before it to finish; a chunked
// save holds the destination from save-open to save-close.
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
// resolves, once the destination is free, to its release()
exports.lock = async (key) => {
  const before = locks.get(key);
  let release;
  const done = new Promise((r) => (release = r));
  locks.set(key, done);
  await before;
  return () => {
    release();
    if (locks.get(key) === done) locks.delete(key);
  };
};

exports.register = (api) => {
  const open = new Map(); // token -> { fd, tmp, dest, mode, p, sender, release }
  let next = 1;
  const forget = (w) => w.sender.isDestroyed() || w.sender.removeListener('destroyed', w.gone);
  const abort = (token) => {
    const w = open.get(token);
    if (!w) return;
    open.delete(token);
    forget(w);
    try { fs.closeSync(w.fd); } catch {}
    fs.rmSync(w.tmp, { force: true });
    w.release();
  };
  api.handle('save-open', async (e, p) => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('bad path');
    const release = await exports.lock(exports.destination(p));
    try {
      if (e.sender.isDestroyed()) throw new Error('window closed');
      let dest = p, mode = null;
      if (fs.existsSync(p)) {
        dest = fs.realpathSync(p);
        mode = fs.statSync(dest).mode & 0o7777;
        fs.accessSync(dest, fs.constants.W_OK);
      }
      const tmp = path.join(path.dirname(dest), `.${path.basename(dest)}.${process.pid}.${Date.now()}.${next}.lasso-tmp`);
      const fd = fs.openSync(tmp, 'wx', mode ?? 0o666);
      const token = next++;
      const w = { fd, tmp, dest, mode, p, sender: e.sender, release, gone: () => abort(token) };
      open.set(token, w);
      e.sender.once('destroyed', w.gone);
      return token;
    } catch (err) {
      release();
      throw err;
    }
  });
  api.handle('save-chunk', (_e, token, bytes) => {
    const w = open.get(token);
    if (!w) throw new Error('no such save');
    const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let off = 0; off < b.length;) off += fs.writeSync(w.fd, b, off, b.length - off);
    return true;
  });
  api.handle('save-close', (_e, token, ok) => {
    const w = open.get(token);
    if (!w) throw new Error('no such save');
    if (!ok) return abort(token), false;
    try {
      if (w.mode != null) fs.fchmodSync(w.fd, w.mode);
      fs.fsyncSync(w.fd);
      fs.closeSync(w.fd);
      open.delete(token);
      forget(w);
      fs.renameSync(w.tmp, w.dest);
    } catch (err) {
      if (open.has(token)) abort(token);
      else fs.rmSync(w.tmp, { force: true }), w.release();
      throw err;
    }
    w.release();
    api.app.addRecentDocument(w.p);
    return true;
  });
};
