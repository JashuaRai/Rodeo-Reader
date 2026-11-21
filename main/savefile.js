// Writing a saved file in pieces (renderer/js/exporter.js writeFileInPieces),
// so a big PDF isn't copied whole through IPC. Same rules as main.js's
// write-file: a temp file next to the target (through a symlink: next to its
// target), the target's permissions kept, a read-only target left alone,
// fsync, then an atomic rename; nothing is left behind on failure or when
// the window goes away mid-write.
const fs = require('node:fs');
const path = require('node:path');

// Saves of one file, in the order they started, across both write routes
// (main.js's write-file uses these too): a save may only commit while no
// newer save of the same file (its resolved path) has started; an older one
// fails instead of replacing newer bytes.
const order = new Map(); // resolved destination -> newest start number
let started = 0;
const dest = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
exports.beginSave = (p) => {
  const n = ++started;
  order.set(dest(p), n);
  return n;
};
exports.mayCommit = (p, n) => {
  if (order.get(dest(p)) !== n) throw new Error('Not saved: a newer save of this file started after this one, and its version is kept.');
};

exports.register = (api) => {
  const open = new Map(); // token -> { fd, tmp, dest, mode, p, sender }
  let next = 1;
  const forget = (w) => w.sender.isDestroyed() || w.sender.removeListener('destroyed', w.gone);
  const abort = (token) => {
    const w = open.get(token);
    if (!w) return;
    open.delete(token);
    forget(w);
    try { fs.closeSync(w.fd); } catch {}
    fs.rmSync(w.tmp, { force: true });
  };
  api.handle('save-open', (e, p) => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('bad path');
    let dest = p, mode = null;
    if (fs.existsSync(p)) {
      dest = fs.realpathSync(p);
      mode = fs.statSync(dest).mode & 0o7777;
      fs.accessSync(dest, fs.constants.W_OK);
    }
    const tmp = path.join(path.dirname(dest), `.${path.basename(dest)}.${process.pid}.${Date.now()}.${next}.lasso-tmp`);
    const fd = fs.openSync(tmp, 'wx', mode ?? 0o666);
    const token = next++;
    const w = { fd, tmp, dest, mode, p, sender: e.sender, seq: exports.beginSave(p), gone: () => abort(token) };
    open.set(token, w);
    e.sender.once('destroyed', w.gone);
    return token;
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
      exports.mayCommit(w.p, w.seq);
      fs.renameSync(w.tmp, w.dest);
    } catch (err) {
      abort(token);
      fs.rmSync(w.tmp, { force: true });
      throw err;
    }
    api.app.addRecentDocument(w.p);
    return true;
  });
};
