// Writing a saved file in pieces (renderer/js/exporter.js writeFileInPieces),
// so a big PDF isn't copied whole through IPC. Same rules as main.js's
// write-file: a temp file next to the target (through a symlink: next to its
// target), the target's permissions kept, a read-only target left alone,
// fsync, then an atomic rename; nothing is left behind on failure or when
// the window goes away mid-write.
const fs = require('node:fs');
const path = require('node:path');

exports.register = (api) => {
  const open = new Map(); // token -> { fd, tmp, dest, mode, p, sender }
  let next = 1;
  const abort = (token) => {
    const w = open.get(token);
    if (!w) return;
    open.delete(token);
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
    open.set(token, { fd, tmp, dest, mode, p, sender: e.sender });
    e.sender.once('destroyed', () => abort(token));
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
