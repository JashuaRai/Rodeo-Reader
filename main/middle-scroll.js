const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

// Chromium can lose its drag at a macOS window edge. Keep reading the physical
// button and cursor during this gesture so a release outside still stops it.
exports.register = ({ app, ipcMain, fromWin, resourcePath, hidden }) => {
  const active = new WeakMap();
  function stop(contents, id) {
    const s = active.get(contents);
    if (!s || (id != null && s.id !== id)) return;
    active.delete(contents);
    s.lines.close();
    s.child.kill();
  }
  app.on('browser-window-created', (_event, win) => {
    const contents = win.webContents;
    contents.on('render-process-gone', () => stop(contents));
    contents.once('destroyed', () => stop(contents));
  });
  ipcMain.on('middle-scroll-stop', (event, id) => stop(event.sender, id));
  ipcMain.on('middle-scroll-start', (event, id) => {
    const win = fromWin(event), contents = event.sender;
    if (hidden || process.platform !== 'darwin' || !win?.isFocused() || !Number.isSafeInteger(id)) return;
    if (event.senderFrame !== contents.mainFrame) return;
    stop(contents);
    const child = spawn(resourcePath('lsmouse'), [], { stdio: ['ignore', 'pipe', 'ignore'] });
    const lines = createInterface({ input: child.stdout });
    const s = { id, child, lines, started: false, outside: false };
    active.set(contents, s);
    child.on('error', () => {}); // close also fires when the helper cannot start
    child.once('close', () => {
      if (active.get(contents) !== s) return;
      active.delete(contents);
      if (!contents.isDestroyed()) contents.send('middle-scroll-sample', id, null, s.started ? 'released' : 'unavailable');
    });
    lines.on('line', (line) => {
      if (active.get(contents) !== s || contents.isDestroyed()) return;
      const [x, y] = line.split(' ').map(Number);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const b = win.getBounds();
      const outside = x < b.x || x >= b.x + b.width || y < b.y || y >= b.y + b.height;
      if (!s.started || outside || s.outside) contents.send('middle-scroll-sample', id, y, outside ? 'outside' : 'inside');
      s.started = true;
      s.outside = outside;
    });
  });
};
