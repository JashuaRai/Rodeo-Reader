// Rodeo Reader main process: windows, menus, file conversion, OCR, clipboard.
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, net, clipboard, ClipboardItem, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { parseAccel } = require('./renderer/js/accel.mjs'); // the renderer uses the same parser
const theme = require('./main/theme.js');

const RENDERER = path.join(__dirname, 'renderer');
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif'];
const SIPS_EXT = ['heic', 'heif', 'tif', 'tiff', 'psd', 'jp2', 'ico'];
const OFFICE_EXT = ['docx', 'doc', 'odt', 'rtf', 'txt', 'md', 'markdown', 'html', 'htm', 'pptx', 'ppt', 'odp', 'xlsx', 'xls', 'ods', 'csv', 'pages', 'key', 'numbers', 'wpd'];
const OPEN_EXT = ['pdf', ...IMAGE_EXT, ...SIPS_EXT, ...OFFICE_EXT];

// Existing installations keep their signatures, drafts, recovery data, and preferences.
const legacyProfile = path.join(app.getPath('appData'), 'Lasso Pro');
if (!app.commandLine.hasSwitch('user-data-dir') && fs.existsSync(legacyProfile)) {
  app.setPath('userData', legacyProfile);
  app.setPath('sessionData', legacyProfile);
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const pendingOpen = [];
let ready = false;

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: 180000, ...opts }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${path.basename(cmd)} failed: ${stderr || err.message}`));
      else resolve(stdout);
    });
  });
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lasso-'));
}

function findSoffice() {
  const candidates = [
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
    '/opt/homebrew/bin/soffice',
    '/usr/local/bin/soffice',
  ];
  return candidates.find((p) => fs.existsSync(p));
}

// Read any supported file and hand the renderer either PDF bytes or image bytes.
async function loadFile(filePath) {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  const name = path.basename(filePath);
  if (ext === 'pdf') return { name, path: filePath, kind: 'pdf', bytes: fs.readFileSync(filePath) };
  if (IMAGE_EXT.includes(ext)) {
    const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    return { name, path: filePath, kind: 'image', mime, bytes: fs.readFileSync(filePath) };
  }
  if (SIPS_EXT.includes(ext)) {
    const dir = tmpDir();
    try {
      const out = path.join(dir, 'converted.png');
      await run('/usr/bin/sips', ['-s', 'format', 'png', filePath, '--out', out]);
      return { name, path: filePath, kind: 'image', mime: 'image/png', bytes: fs.readFileSync(out), convertedFrom: ext };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  if (OFFICE_EXT.includes(ext)) {
    const soffice = findSoffice();
    if (!soffice) throw new Error('Opening Office documents needs LibreOffice (free). Install it from libreoffice.org and try again.');
    const dir = tmpDir();
    try {
      // a profile per conversion: LibreOffice locks its profile, so parallel opens sharing one fail
      const profile = pathToFileURL(path.join(dir, 'profile')).href;
      await run(soffice, [`-env:UserInstallation=${profile}`, '--headless', '--convert-to', 'pdf', '--outdir', dir, filePath]);
      const pdf = fs.readdirSync(dir).find((f) => f.endsWith('.pdf'));
      if (!pdf) throw new Error(`LibreOffice could not convert ${name}.`);
      return { name, path: filePath, kind: 'pdf', bytes: fs.readFileSync(path.join(dir, pdf)), convertedFrom: ext };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  throw new Error(`Unsupported file type: .${ext}`);
}

// a bundled helper binary: extraResources in the packaged app, bin/ in dev
function resourcePath(name) {
  return app.isPackaged ? path.join(process.resourcesPath, name) : path.join(__dirname, 'bin', name);
}
const ocrBinary = () => resourcePath('lsocr');

// ---------- windows ----------
const windows = new Set();
let quitting = false; // ⌘Q in progress
let quitAttempt = 0; // counts quit attempts; a deferred close remembers which one it is part of
let resumingQuit = 0; // a deferred window resuming its quit: that attempt, not a new one
let quitPass = 0; // the quit attempt whose windows Electron is closing right now (0 otherwise)
const cancelledQuits = new Set();
// the current quit attempt is over (Cancel, a failed save, Escape while waiting): nothing of it
// is left in progress, and every close it deferred is dropped, its "Finishing edits…" wait
// dismissed in that window
function cancelQuit() {
  quitting = quitPending = false;
  resumingQuit = 0;
  cancelledQuits.add(quitAttempt);
  for (const w of windows) {
    if (w.lasso.deferred !== quitAttempt) continue;
    w.lasso.deferred = null;
    w.webContents.send('menu', 'wait-cancel:' + w.lasso.askSeq);
  }
}
// ask a busy window's renderer to report when its edits and tab requests are done; each
// question has a number, so an answer to an older one is ignored
function askIdle(win) {
  win.lasso.askSeq = (win.lasso.askSeq || 0) + 1;
  win.webContents.send('menu', 'wait-idle:' + win.lasso.askSeq);
}
let quitPending = false; // a ⌘Q stopped by a save prompt: finish it once the prompted windows close
// Automated tests run with LS_HIDDEN=1: no visible window, no dock icon, never
// takes focus, so the real mouse and keyboard can't interfere (or be disturbed).
const HIDDEN = process.env.LS_HIDDEN === '1';
const AGENT = HIDDEN && app.commandLine.hasSwitch('rodeo-agent');

function createWindow(paths = []) {
  const win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 900,
    minHeight: 600,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 20, y: 17 },
    backgroundColor: theme.background(),
    show: false,
    // a drag started from another app's window reaches the page; what a press that activates the
    // window may do is the page's to say (renderer/js/activation.js)
    acceptFirstMouse: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true, // only the text editor asks for it (the page sets spellcheck=false everywhere else)
      backgroundThrottling: !HIDDEN,
    },
  });
  win.lasso = { dirty: false, forceClose: false };
  windows.add(win);
  win.loadURL('app://lasso/index.html');
  if (!HIDDEN) win.once('ready-to-show', () => win.show());
  win.webContents.once('did-finish-load', () => {
    for (const p of paths) win.webContents.send('open-path', p);
  });
  win.on('close', (e) => {
    if (win.lasso.forceClose) return;
    // an edit still queued or running counts as edited: let it finish (the renderer shows
    // its busy indicator), then decide with the state it leaves (idle-for-close)
    // A close deferred this way belongs to the quit attempt that asked for it (or is a plain
    // close); cancelling that attempt anywhere drops it (cancelQuit).
    // (so is open text that reaches past its page: the renderer says whether it may be left)
    if (win.lasso.busy || win.lasso.offPage) {
      e.preventDefault();
      const q = quitPass; // the quit whose windows are being closed in this pass, if any
      if (q && cancelledQuits.has(q)) return; // cancelled in another window already: stays open
      win.lasso.deferred = q || 'close';
      askIdle(win);
      return;
    }
    // a quit closes no window, and asks none, while another window is still busy: this one
    // waits with it (deferred, not asked) and stays open if the quit is cancelled; the quit
    // goes on once the busy window is done (idle-for-close)
    if (quitPass && !cancelledQuits.has(quitPass) && [...windows].some((w) => w.lasso.busy || w.lasso.offPage)) {
      e.preventDefault();
      win.lasso.deferred = quitPass;
      return;
    }
    win.lasso.deferred = null;
    if (!win.lasso.dirty) return;
    e.preventDefault();
    // a quit reaching a window that is already saving to close: no second prompt, quit once that save closes it
    if (win.lasso.saveClosing && quitting) {
      quitting = false;
      quitPending = win.lasso.quitAfter = true;
      return;
    }
    // a prompt stops ⌘Q's quit; remember it so a Save or Don't Save here resumes it
    if (quitting) quitPending = true;
    quitting = false;
    win.lasso.quitAfter = quitPending;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Save…', "Don't Save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      ...closeQuestion(win.lasso.dirtyNames || []),
    });
    if (choice === 0) {
      win.lasso.saveClosing = true;
      win.webContents.send('menu', 'save-and-close');
    } else if (choice === 1) {
      win.lasso.forceClose = true;
      win.close();
    } else cancelQuit(); // Cancel in any window ends the whole quit
  });
  win.on('closed', () => {
    windows.delete(win);
    if (win.lasso.quitAfter && quitPending) app.quit();
  });
  // Links in the tutorial open in the browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) shell.openExternal(url);
    return { action: 'deny' };
  });
  return win;
}

// Files open as tabs in the front window (a new window only if there is none).
function openPaths(paths) {
  for (const p of paths) app.addRecentDocument(p);
  const all = [BrowserWindow.getFocusedWindow(), ...windows].filter((w) => w && windows.has(w));
  const win = all.find((w) => !w.webContents.isLoading()) || all[0];
  if (!win) return void createWindow(paths);
  const send = () => { for (const p of paths) win.webContents.send('open-path', p); };
  // (a window still loading takes them once it has: a second one beside it would come up in front of
  // the recovery sheet the first one shows)
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
  win.focus();
}

function send(cmd) {
  const win = BrowserWindow.getFocusedWindow();
  if (win) win.webContents.send('menu', cmd);
}

async function showOpenDialog() {
  const res = await dialog.showOpenDialog({
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Documents and images', extensions: OPEN_EXT }, { name: 'All files', extensions: ['*'] }],
  });
  if (!res.canceled) openPaths(res.filePaths);
}

let featureMenu = []; // [{ menu, label, accelerator, cmd, separatorBefore }] from renderer/js/features
function buildMenu(list = featureMenu) {
  const item = (label, accelerator, cmd) => ({
    label,
    accelerator,
    click: (_i, win) => {
      if (win && !windows.has(win)) return cmd === 'closeTab' && win.close(); // e.g. the tutorial window
      win ? win.webContents.send('menu', cmd) : send(cmd);
    },
  });
  const template = [
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        { label: 'New Window', accelerator: 'CmdOrCtrl+N', click: () => createWindow() },
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: showOpenDialog },
        { role: 'recentDocuments', submenu: [{ role: 'clearRecentDocuments' }] },
        { type: 'separator' },
        item('Save', 'CmdOrCtrl+S', 'save'),
        item('Save As…', 'CmdOrCtrl+Shift+S', 'saveAs'),
        item('Export Page as Image…', 'CmdOrCtrl+Shift+E', 'exportImage'),
        item('Export Flattened PDF…', 'CmdOrCtrl+Alt+Shift+S', 'exportFlat'),
        { type: 'separator' },
        item('Insert Pages from File…', null, 'addPages'),
        item('Insert Image…', 'CmdOrCtrl+Shift+I', 'insertImage'),
        { type: 'separator' },
        item('New Tab', 'CmdOrCtrl+T', 'newTab'),
        item('Close Tab', 'CmdOrCtrl+W', 'closeTab'),
        { label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W', role: 'close' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        item('Undo', 'CmdOrCtrl+Z', 'undo'),
        item('Redo', 'CmdOrCtrl+Shift+Z', 'redo'),
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        item('Duplicate', 'CmdOrCtrl+J', 'duplicate'),
        item('Erase Selection (fill with background)', 'Backspace', 'delete'),
        { type: 'separator' },
        item('Select All', 'CmdOrCtrl+A', 'selectAll'),
        item('Deselect', 'CmdOrCtrl+D', 'deselect'),
      ],
    },
    {
      label: 'Tools',
      submenu: [
        item('Move / Select', 'V', 'tool:move'),
        item('Lasso', 'L', 'tool:lasso'),
        item('Rectangle Select', 'M', 'tool:marquee'),
        item('Magic Wand', 'W', 'tool:wand'),
        item('Remove Brush', 'B', 'tool:heal'),
        item('Edit Text', 'T', 'tool:text'),
        item('Add Text', 'Shift+T', 'tool:addtext'),
        item('Fill Form', 'F', 'tool:form'),
        item('Signatures…', 'S', 'signature'),
      ],
    },
    {
      label: 'Page',
      submenu: [
        item('Rotate Page Right', 'CmdOrCtrl+R', 'rotatePage'),
        item('Delete Page', 'CmdOrCtrl+Backspace', 'deletePage'),
        item('Insert Blank Page', null, 'blankPage'),
      ],
    },
    {
      label: 'View',
      submenu: [
        item('Zoom In', 'CmdOrCtrl+=', 'zoomIn'),
        item('Zoom Out', 'CmdOrCtrl+-', 'zoomOut'),
        item('Fit Page', 'CmdOrCtrl+0', 'zoomFit'),
        item('Fit Width', 'CmdOrCtrl+2', 'zoomFitWidth'),
        item('Actual Size', 'CmdOrCtrl+1', 'zoom100'),
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools', accelerator: 'CmdOrCtrl+Alt+Shift+I' }, // (⌥⌘I is the inspector's)
      ],
    },
    {
      role: 'window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        item('Show Next Tab', 'CmdOrCtrl+Shift+]', 'nextTab'),
        item('Show Previous Tab', 'CmdOrCtrl+Shift+[', 'prevTab'),
        { type: 'separator' },
        { role: 'front' },
      ],
    },
    {
      role: 'help',
      submenu: [{ label: 'Rodeo Reader Tutorial', click: openTutorial }],
    },
  ];
  // feature items: into their top-level menu, or a new one placed before Window
  const topLabel = (m) => m.label || { appMenu: app.name, window: 'Window', help: 'Help' }[m.role];
  for (const f of list) {
    let m = template.find((x) => topLabel(x) === f.menu);
    if (!m) {
      m = { label: f.menu, submenu: [] };
      template.splice(template.findIndex((x) => x.role === 'window'), 0, m);
    }
    if (!m.submenu) {
      // the app menu is role-only: spell out Electron's default items, features go after About
      m.submenu = Menu.buildFromTemplate([{ role: m.role }]).items[0].submenu.items.map((i) => (i.type === 'separator' ? { type: 'separator' } : { role: i.role }));
      m.submenu.splice(1, 0, { type: 'separator' });
      m.featureAt = 2;
    }
    // (`submenu`: the item goes in a submenu of that name, made where its first item would go)
    if (f.submenu) {
      let sub = m.submenu.find((x) => x.label === f.submenu && x.featureSub);
      if (!sub) {
        sub = { label: f.submenu, submenu: [], featureSub: true };
        const at = m.featureAt ?? m.submenu.length;
        const add = f.separatorBefore && at && m.submenu[at - 1].type !== 'separator' ? [{ type: 'separator' }, sub] : [sub];
        m.submenu.splice(at, 0, ...add);
        if (m.featureAt != null) m.featureAt += add.length;
      } else if (f.separatorBefore && sub.submenu.length) sub.submenu.push({ type: 'separator' });
      sub.submenu.push(featureItem(f));
      continue;
    }
    const at = m.featureAt ?? m.submenu.length;
    const add = [];
    if (f.separatorBefore && at && m.submenu[at - 1].type !== 'separator') add.push({ type: 'separator' });
    add.push(featureItem(f));
    m.submenu.splice(at, 0, ...add);
    if (m.featureAt != null) m.featureAt += add.length;
  }
  // Bare keys (no ⌘/Ctrl, renderer/js/accel.mjs) are typing in a text box, so the renderer
  // handles them and the menu only shows them. registerAccelerator: false works on Windows
  // and Linux only; on macOS any accelerator is a native key equivalent, so there the key
  // goes in the label.
  for (const m of template) {
    for (const it of m.submenu || []) {
      const a = it.accelerator && parseAccel(it.accelerator);
      if (!a?.bare) continue;
      if (process.platform === 'darwin') {
        it.label += '  ' + a.hint;
        delete it.accelerator;
      } else it.registerAccelerator = false;
    }
  }
  for (const m of template) for (const it of m.submenu || []) delete it.featureSub;
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
// A feature entry only ever sends its command string to a document window's renderer
// (never the tutorial window, never main-process logic, even for a built-in name).
function featureItem(f) {
  return {
    label: f.label,
    accelerator: f.accelerator || undefined,
    ...(f.checked != null && { type: 'checkbox', checked: f.checked }), // (the renderer sends the new state back)
    click: (_i, win) => {
      const w = win || BrowserWindow.getFocusedWindow();
      if (w && windows.has(w)) w.webContents.send('menu', f.cmd);
    },
  };
}
// The renderer's list: [{ menu, label, cmd, accelerator?, separatorBefore?, checked? }], all strings
// except separatorBefore and checked (booleans), the accelerator one parseAccel supports (stored in its
// normal form). Anything else is dropped; a non-array is ignored (null).
function validFeatureMenu(items) {
  if (!Array.isArray(items)) return null;
  const str = (v) => typeof v === 'string' && v.length > 0 && v.length < 200;
  return items
    .filter((f) => f && Object.getPrototypeOf(f) === Object.prototype && str(f.menu) && str(f.label) && str(f.cmd)
      && (f.accelerator == null || parseAccel(f.accelerator)) && (f.separatorBefore == null || typeof f.separatorBefore === 'boolean') && (f.checked == null || typeof f.checked === 'boolean') && (f.submenu == null || str(f.submenu)))
    .slice(0, 200)
    .map((f) => ({ menu: f.menu, label: f.label, accelerator: f.accelerator == null ? null : parseAccel(f.accelerator).electron, cmd: f.cmd, separatorBefore: !!f.separatorBefore, ...(f.checked != null && { checked: f.checked }), ...(f.submenu != null && { submenu: f.submenu }) }));
}

// what a window's close prompt says: the documents with unsaved changes, by name
function closeQuestion(names) {
  const lost = 'Your edits will be lost if you don\'t save them.', more = names.length - 12;
  if (names.length < 2) return { message: names.length ? `Save changes to "${names[0]}" before closing?` : 'Save changes before closing?', detail: lost };
  return { message: `Save changes to ${names.length} documents before closing?`, detail: names.slice(0, more > 0 ? 12 : undefined).join('\n') + (more > 0 ? `\nand ${more} more` : '') + '\n\n' + lost };
}
let tutorialWin = null;
function openTutorial() {
  if (tutorialWin) return tutorialWin.focus();
  tutorialWin = new BrowserWindow({ width: 900, height: 900, title: 'Rodeo Reader Tutorial', backgroundColor: theme.background() });
  tutorialWin.loadURL('app://lasso/tutorial.html');
  tutorialWin.on('closed', () => (tutorialWin = null));
}

// ---------- IPC ----------
const fromWin = (e) => BrowserWindow.fromWebContents(e.sender);
require('./main/middle-scroll.js').register({ app, ipcMain, fromWin, resourcePath, hidden: HIDDEN });

ipcMain.handle('load-file', (_e, p) => loadFile(p));
ipcMain.handle('open-dialog', async (e, opts = {}) => {
  const res = await dialog.showOpenDialog(fromWin(e), {
    properties: ['openFile', ...(opts.multi ? ['multiSelections'] : [])],
    filters: opts.images
      ? [{ name: 'Images', extensions: [...IMAGE_EXT, ...SIPS_EXT] }]
      : [{ name: 'Documents and images', extensions: OPEN_EXT }],
  });
  return res.canceled ? [] : res.filePaths;
});
ipcMain.handle('save-dialog', async (e, { defaultPath, filters }) => {
  const res = await dialog.showSaveDialog(fromWin(e), { defaultPath, filters });
  return res.canceled ? null : res.filePath;
});
ipcMain.handle('source-file-index', async (_e, target, sources) => {
  const exact = sources.indexOf(target);
  if (exact >= 0 || !sources.length) return exact;
  const stat = (file) => fs.promises.stat(file, { bigint: true }).catch(() => null);
  const destination = await stat(target);
  if (!destination) return -1;
  for (const [index, source] of sources.entries()) {
    const original = await stat(source);
    if (original && original.dev === destination.dev && original.ino === destination.ino) return index;
  }
  return -1;
});
// Written to a temp file next to the target and renamed over it only once
// complete, so a failed save (disk full, ejected drive) leaves the old file intact.
const saveFile = require('./main/savefile.js');
ipcMain.handle('write-file', async (_e, p, bytes, job = null) => {
  await saveFile.writeWhole(p, bytes, job); // (one write per destination at a time; `job`: the renderer's, for save-cancel)
  if (!AGENT) app.addRecentDocument(p);
  return true;
});
ipcMain.handle('ocr', async (_e, pngBytes) => {
  const dir = tmpDir();
  const file = path.join(dir, 'page.png');
  fs.writeFileSync(file, Buffer.from(pngBytes));
  try {
    return JSON.parse(await run(ocrBinary(), [file]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
// Hidden test runs keep a private clipboard in the renderer; never write the real one.
ipcMain.handle('is-hidden', () => HIDDEN);
ipcMain.handle('clipboard-write', async (_e, { png, text }) => {
  if (HIDDEN) return false;
  const item = {};
  if (png) item['image/png'] = new Blob([Buffer.from(png)], { type: 'image/png' });
  if (text) item['text/plain'] = text;
  await clipboard.write([new ClipboardItem(item)]);
  return true;
});

const sigFile = () => path.join(app.getPath('userData'), 'signatures.json');
function readSigs() {
  try {
    return JSON.parse(fs.readFileSync(sigFile(), 'utf8'));
  } catch {
    return [];
  }
}
// One shared list for every window; each change is applied here and broadcast.
function changeSigs(fn) {
  const list = fn(readSigs());
  fs.writeFileSync(sigFile(), JSON.stringify(list));
  for (const w of windows) w.webContents.send('signatures-changed');
  return true;
}
ipcMain.handle('sig-load', () => readSigs());
ipcMain.handle('sig-add', (_e, sig) => changeSigs((l) => [sig, ...l.filter((s) => s.id !== sig.id)]));
ipcMain.handle('sig-remove', (_e, id) => changeSigs((l) => l.filter((s) => s.id !== id)));
ipcMain.handle('sig-update', (_e, id, patch) => changeSigs((l) => l.map((s) => (s.id === id ? { ...s, ...patch } : s))));
ipcMain.on('set-state', (e, state) => {
  const win = fromWin(e);
  if (!win) return;
  Object.assign(win.lasso, state);
  if ('dirty' in state) win.setDocumentEdited(!!state.dirty);
  if (state.title) win.setTitle(state.title);
  if ('representedFilename' in state) win.setRepresentedFilename(state.representedFilename);
});
ipcMain.on('force-close', (e) => {
  const win = fromWin(e);
  if (win) {
    win.lasso.forceClose = true;
    win.close();
  }
});
// save-and-close didn't close the window (save failed or was cancelled): the quit it was finishing is over
ipcMain.on('save-close-failed', (e) => {
  const win = fromWin(e);
  if (win) win.lasso.saveClosing = false;
  cancelQuit();
});
ipcMain.on('open-tutorial', openTutorial);
// the renderer's edits and tab requests are done after a close or quit had to wait for them:
// try again
ipcMain.on('idle-for-close', (e, ask, busySeq) => {
  const win = fromWin(e);
  if (!win || ask !== win.lasso.askSeq || win.lasso.deferred == null) return; // a stale answer
  // busy was reported again after the renderer answered: ask again
  if (busySeq !== win.lasso.busySeq || win.lasso.busy) return askIdle(win);
  const d = win.lasso.deferred;
  win.lasso.deferred = null;
  win.lasso.busy = false;
  if (d === 'close') win.close();
  else if (!cancelledQuits.has(d)) {
    resumingQuit = d; // the same quit going on, not a new attempt
    app.quit();
  }
});
// Escape while "Finishing edits…": the close or quit waiting for them is cancelled
ipcMain.on('cancel-close', (e, ask) => {
  const win = fromWin(e);
  if (!win || ask !== win.lasso.askSeq) return; // an older wait's Escape
  const d = win.lasso.deferred;
  win.lasso.deferred = null;
  if (typeof d === 'number') cancelQuit();
});
// every window sends the same list at startup; rebuilding is idempotent. The list is
// kept only once a menu built from it is in place.
ipcMain.on('feature-menu', (_e, items) => {
  try {
    const list = validFeatureMenu(items);
    if (!list || JSON.stringify(list) === JSON.stringify(featureMenu)) return;
    if (ready) buildMenu(list);
    featureMenu = list;
  } catch (err) {
    console.error('feature menu not applied:', err);
  }
});

// ---------- feature modules (main/*.js) ----------
const featApi = {
  ipcMain, app, BrowserWindow, run, tmpDir, HIDDEN, resourcePath, agentMode: AGENT,
  handle: (channel, fn) => ipcMain.handle('feat:' + channel, fn),
  // events to a renderer (host.onFeat(channel, fn)): send(event.sender, 'ocr-progress', data)
  send: (webContents, channel, ...args) => webContents.send('feat:' + channel, ...args),
  windows,
};
for (const mod of require('./main/index.js')) mod.register(featApi);
// the Paste button: same as ⌘V (fires the page's paste event with the clipboard)
ipcMain.on('paste', (e) => e.sender.paste());
ipcMain.handle('confirm-close', (e, name) =>
  dialog.showMessageBox(fromWin(e), {
    type: 'warning',
    buttons: ['Save…', "Don't Save", 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    message: `Save changes to "${name}" before closing?`,
    detail: "Your edits will be lost if you don't save them.",
  }).then((r) => r.response));

// ---------- app lifecycle ----------
app.on('open-file', (e, p) => {
  e.preventDefault();
  if (AGENT) return;
  if (ready) openPaths([p]);
  else pendingOpen.push(p);
});

app.whenReady().then(() => {
  if (HIDDEN) app.dock?.hide();
  protocol.handle('app', (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(RENDERER, decodeURIComponent(pathname)));
    const rel = path.relative(RENDERER, file);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).href);
  });
  buildMenu();
  ready = true;
  const cliFiles = AGENT ? [] : process.argv.slice(app.isPackaged ? 1 : 2).filter((a) => !a.startsWith('-') && fs.existsSync(a) && fs.statSync(a).isFile());
  const initial = [...pendingOpen, ...cliFiles];
  if (initial.length) openPaths(initial);
  else createWindow();
});

app.on('activate', () => {
  if (!AGENT && windows.size === 0) createWindow();
});
app.on('before-quit', () => {
  quitting = true;
  if (resumingQuit) quitAttempt = resumingQuit;
  else quitAttempt++;
  resumingQuit = 0;
  quitPass = quitAttempt;
  setImmediate(() => (quitPass = 0)); // every window's close event of this quit comes before it
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
