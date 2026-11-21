// Document OCR: a pool of persistent `lsocr --serve 1` helpers (Apple Vision).
// One process per concurrent page: Vision serializes requests inside one process,
// separate processes scale (see docs/briefs/W1-C-ocr.md report for numbers).
//
// renderer: host.feat('ocr-recognize', { job, w, h, gray, fast }) -> { width, height, lines, ms }
//           host.feat('ocr-cancel', job)   drops that job's queued pages (they reject 'cancelled')
//           host.feat('ocr-info')          -> { procs }
//           host.feat('ocr-warm')          starts the helpers ahead of a job
const { spawn } = require('child_process');
const os = require('os');

const IDLE_MS = 60000; // helpers quit after a minute without work (each holds Vision's models)
const PAGE_MS = 90000; // a page that takes longer kills its helper and fails

exports.register = (api) => {
  // cores - 2 (8 on a 10-core M1 Max) leaves the renderer and pdf.js room; LP_OCR_PROCS overrides
  const size = Math.max(1, Number(process.env.LP_OCR_PROCS) || Math.min(8, os.cpus().length - 2));
  const helpers = [];
  const queue = []; // { job, req, data, resolve, reject }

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
      finish(h);
      clearTimeout(h.idle);
      t?.reject(new Error('OCR helper stopped'));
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
    h.idle = setTimeout(() => !h.task && h.proc.stdin.end(), IDLE_MS);
  }
  function pump() {
    while (queue.length) {
      let h = helpers.find((x) => !x.task);
      if (!h && helpers.length < size) h = spawnHelper();
      if (!h) return;
      const t = queue.shift();
      h.task = t;
      clearTimeout(h.idle);
      h.timer = setTimeout(() => h.proc.kill(), PAGE_MS);
      h.proc.stdin.write(JSON.stringify(t.req) + '\n');
      if (t.data) h.proc.stdin.write(t.data);
    }
  }

  let nextId = 1;
  api.handle('ocr-recognize', (_e, { job, w, h, gray, fast = false }) =>
    new Promise((resolve, reject) => {
      const data = Buffer.from(gray.buffer, gray.byteOffset, gray.byteLength);
      queue.push({ job, req: { id: nextId++, w, h, n: data.length, fast }, data, resolve, reject });
      pump();
    }));
  api.handle('ocr-cancel', (_e, job) => {
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].job === job) queue.splice(i, 1)[0].reject(new Error('cancelled'));
  });
  api.handle('ocr-info', () => ({ procs: size, running: helpers.length }));
  // start the pool and load Vision's models (about a second each) while the user
  // is still in the Recognize Text dialog
  // (`img`: a small gray image with a line of text; a blank one skips recognition)
  api.handle('ocr-warm', (_e, { w, h, gray }) => {
    const data = Buffer.from(gray.buffer, gray.byteOffset, gray.byteLength);
    while (helpers.length < size) {
      const x = spawnHelper();
      x.task = { resolve() {}, reject() {} };
      x.timer = setTimeout(() => x.proc.kill(), PAGE_MS);
      x.proc.stdin.write(JSON.stringify({ id: 0, w, h, n: data.length }) + '\n');
      x.proc.stdin.write(data);
    }
  });
  api.app.on('will-quit', () => helpers.forEach((h) => h.proc.kill()));
};
