// Document OCR: a pool of persistent `lsocr --serve 1` helpers (Apple Vision).
// One process per concurrent page: Vision serializes requests inside one process,
// separate processes scale.
//
// renderer: host.feat('ocr-recognize', { session, job, w, h, gray, fast }) -> { width, height, lines, ms }
//           host.feat('ocr-cancel', { session, job })  queued pages reject 'cancelled',
//                                          helpers working on its pages are killed
//           host.feat('ocr-info', { session })  -> { procs, pids, busy: [{ pid, mine }] }
//           host.feat('ocr-warm', { session, w, h, gray })  starts the helpers ahead of a job
// `session` is a token the page makes when it loads. Work belongs to it: closing the
// window, reloading it or its renderer dying cancels it.
const { spawn } = require('child_process');
const os = require('os');

const IDLE_MS = 60000; // the last idle helper quits after a minute (each holds Vision's models, ~125 MB),
const SPARE_MS = 15000; // the others sooner: one is enough to read a page at once
const PAGE_MS = 90000; // a page that takes longer kills its helper and fails
const MAX_SIDE = 20000, MAX_PIXELS = 100e6; // a frame bigger than this is refused (lsocr checks too)
const MAX_QUEUED = 256 * 2 ** 20; // bytes waiting for a helper, all windows together

exports.register = (api) => {
  // cores - 2 (8 on a 10-core M1 Max) leaves the renderer and pdf.js room; LP_OCR_PROCS overrides
  const size = Math.max(1, Number(process.env.LP_OCR_PROCS) || Math.min(8, os.cpus().length - 2));
  const helpers = [];
  const queue = []; // { owner, job, req, data, resolve, reject }
  let queued = 0;

  function spawnHelper() {
    const h = { proc: spawn(api.resourcePath('lsocr'), ['--serve', '1'], { stdio: ['pipe', 'pipe', 'ignore'] }), buf: '', task: null, timer: null, idle: null };
    h.proc.stdout.setEncoding('utf8');
    h.proc.stdout.on('data', (s) => {
      h.buf += s;
      let i;
      while ((i = h.buf.indexOf('\n')) >= 0) {
        const line = h.buf.slice(0, i);
        h.buf = h.buf.slice(i + 1);
        const t = h.task;
        if (!t) continue;
        finish(h);
        try {
          const r = JSON.parse(line);
          if (r.error) t.reject(new Error(r.error));
          else t.resolve(r);
        } catch (e) {
          t.reject(e);
        }
        pump();
      }
    });
    const dead = () => {
      const i = helpers.indexOf(h);
      if (i >= 0) helpers.splice(i, 1);
      const t = h.task;
      h.task = null;
      clearTimeout(h.timer);
      clearTimeout(h.idle);
      t?.reject(new Error(h.cancelled ? 'cancelled' : 'OCR helper stopped'));
      pump();
    };
    h.proc.on('exit', dead);
    h.proc.on('error', dead);
    h.proc.stdin.on('error', () => {}); // a dead helper's pipe; 'exit' handles it
    helpers.push(h);
    return h;
  }
  function finish(h) {
    h.task = null;
    clearTimeout(h.timer);
    clearTimeout(h.idle);
    h.idle = setTimeout(() => {
      if (helpers.length > 1) retire(h);
      else h.idle = setTimeout(() => retire(h), IDLE_MS - SPARE_MS);
    }, SPARE_MS);
  }
  // out of the pool first, so nothing is handed to it while its stdin closes
  function retire(h) {
    if (h.task) return;
    const i = helpers.indexOf(h);
    if (i >= 0) helpers.splice(i, 1);
    h.proc.stdin.end();
  }
  function stop(h) {
    h.cancelled = true;
    const i = helpers.indexOf(h);
    if (i >= 0) helpers.splice(i, 1);
    h.proc.kill('SIGKILL'); // Vision can't be interrupted mid-page
  }
  function pump() {
    while (queue.length) {
      let h = helpers.find((x) => !x.task);
      if (!h && helpers.length < size) h = spawnHelper();
      if (!h) return;
      const t = queue.shift();
      queued -= t.data.length;
      send(h, t);
    }
  }
  function send(h, t) {
    h.task = t;
    clearTimeout(h.idle);
    h.timer = setTimeout(() => h.proc.kill('SIGKILL'), PAGE_MS);
    h.proc.stdin.write(JSON.stringify(t.req) + '\n');
    h.proc.stdin.write(t.data);
  }
  // everything `owner` (a page session) has queued or running, or only its `job`
  function cancel(owner, job) {
    for (let i = queue.length - 1; i >= 0; i--) {
      const t = queue[i];
      if (t.owner !== owner || (job != null && t.job !== job)) continue;
      queue.splice(i, 1);
      queued -= t.data.length;
      t.reject(new Error('cancelled'));
    }
    for (const h of [...helpers]) if (h.task?.owner === owner && (job == null || h.task.job === job)) stop(h);
    pump();
  }
  // The sender's page lifetime. Each page load sends its own `session` token; a
  // reload, a crash or closing the window ends that token's work, and requests the
  // old page sent just before (still in flight over IPC) are refused.
  const sessions = new Map(); // webContents id -> Set(owner)
  const sent = new Map(); // owner -> Map(job -> requests that reached main), for tests
  const ended = new Set();
  // owner: the sender and its token together (a token another window repeats is that
  // window's own, separate work)
  function own(e, session) {
    if (typeof session !== 'string' || !session) throw new Error('cancelled');
    const wc = e.sender, id = wc.id, owner = `${id}:${session}`;
    if (ended.has(owner)) throw new Error('cancelled');
    if (!sessions.has(id)) {
      sessions.set(id, new Set());
      const end = () => {
        for (const s of sessions.get(id) || []) ended.add(s), sent.delete(s), cancel(s);
        sessions.get(id)?.clear();
      };
      wc.on('did-start-loading', end);
      wc.on('render-process-gone', end);
      wc.once('destroyed', () => {
        end();
        sessions.delete(id);
        // no document window left: nothing will use idle helpers
        if (!api.BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.webContents.id !== id)) for (const h of [...helpers]) h.task ? stop(h) : retire(h);
      });
    }
    sessions.get(id).add(owner);
    return owner;
  }
  // a frame is a w x h 8-bit gray image, exactly w * h bytes
  function frame({ w, h, gray } = {}) {
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > MAX_SIDE || h > MAX_SIDE || w * h > MAX_PIXELS) throw new Error('bad OCR frame size');
    if (!(gray instanceof Uint8Array) || gray.byteLength !== w * h) throw new Error('bad OCR frame data');
    return Buffer.from(gray.buffer, gray.byteOffset, gray.byteLength);
  }

  let nextId = 1;
  api.handle('ocr-recognize', (e, args) => {
    const owner = own(e, args?.session);
    if (!sent.has(owner)) sent.set(owner, new Map());
    sent.get(owner).set(args.job, (sent.get(owner).get(args.job) || 0) + 1);
    const data = frame(args);
    if (queued + data.length > MAX_QUEUED) throw new Error('OCR queue full');
    return new Promise((resolve, reject) => {
      queue.push({ owner, job: args.job, req: { id: nextId++, w: args.w, h: args.h, n: data.length, fast: !!args.fast }, data, resolve, reject });
      queued += data.length;
      pump();
    });
  });
  api.handle('ocr-cancel', (e, { session, job } = {}) => cancel(own(e, session), job));
  api.handle('ocr-info', (e, { session } = {}) => {
    const me = `${e.sender.id}:${session}`;
    return { procs: size, pids: helpers.map((h) => h.proc.pid), busy: helpers.filter((h) => h.task?.owner).map((h) => ({ pid: h.proc.pid, mine: h.task.owner === me })), sent: Object.fromEntries(sent.get(me) || []) };
  });
  // start the pool and load Vision's models (about a second each) while the user
  // is still in the Recognize Text dialog (a small image with a line of text: a
  // blank one skips recognition)
  api.handle('ocr-warm', (e, args) => {
    own(e, args?.session);
    const data = frame(args);
    while (helpers.length < size) send(spawnHelper(), { owner: null, req: { id: 0, w: args.w, h: args.h, n: data.length }, data, resolve() {}, reject() {} });
  });
  const killAll = () => helpers.splice(0).forEach((h) => h.proc.kill('SIGKILL'));
  api.app.on('will-quit', killAll);
  process.on('exit', killAll);
};
