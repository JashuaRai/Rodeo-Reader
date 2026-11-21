// OCR helpers belong to the window that started the work: Stop in one window leaves
// another's job alone and kills only its own running helpers; reloading or closing a
// window kills its helpers; frames are checked; the queue has one byte budget.
import { spawn } from 'node:child_process';
import { benchPdf } from '../ocrbench.mjs';
const root = new URL('../..', import.meta.url).pathname;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (fn, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };

export default async ({ launch }) => {
  const bench = benchPdf(40);
  const t = await launch(bench, { timeout: 60000 });
  const A = t.win;
  // a second document window
  const opened = t.app.waitForEvent('window');
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu().items.flatMap((m) => m.submenu?.items || []).find((i) => i.label === 'New Window');
    item.click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  const B = await opened;
  await B.waitForFunction(() => window.__ls && window.__lsOcr, null, { timeout: 20000 });
  await t.app.evaluate(({ BrowserWindow }, f) => BrowserWindow.getAllWindows().sort((a, b) => b.id - a.id)[0].webContents.send('open-path', f), root + 'test/fixtures/ocr_suite.pdf');
  await B.waitForFunction(() => window.__ls.doc?.pages.length === 10, null, { timeout: 20000 });
  const info = (w) => w.evaluate(() => window.__ls.features.host.feat('ocr-info', { session: window.__lsOcr.session }));

  // both windows run job 1; Stop in A
  await A.evaluate(() => { window.__lsOcr.start(window.__ls.doc.pages, { redo: true }); });
  await B.evaluate(() => { window.__jb = window.__lsOcr.start(window.__ls.doc.pages, { redo: true }); });
  const ids = [await A.evaluate(() => window.__lsOcr.job.id), await B.evaluate(() => window.__lsOcr.job.id)];
  if (ids[0] !== ids[1]) throw new Error('want the same job id in both windows: ' + ids);
  if (!(await until(async () => (await info(A)).busy.some((b) => b.mine)))) throw new Error('A never had a helper working');
  const mineA = (await info(A)).busy.filter((b) => b.mine).map((b) => b.pid);
  const stopped = await A.evaluate(async () => { const j = window.__lsOcr.job; window.__ls.commands['ocr.stop'](); await j.promise; return { done: j.done, failed: j.failed.length }; });
  const b = await B.evaluate(async () => { await window.__jb.promise; return { ocred: window.__jb.ocred, failed: window.__jb.failed.map((f) => f.error) }; });
  console.log('A stopped', JSON.stringify(stopped), '| B', JSON.stringify(b), '| A helpers that were busy', mineA);
  if (b.ocred !== 9 || b.failed.length) throw new Error("Stop in A touched B's job");
  if (!(await until(() => mineA.every((p) => !alive(p))))) throw new Error("A's running helpers outlived Stop: " + mineA.filter(alive));

  // reload A mid-run: its helpers go
  await A.evaluate(() => { window.__lsOcr.start(window.__ls.doc.pages, { redo: true }); });
  if (!(await until(async () => (await info(A)).busy.some((x) => x.mine)))) throw new Error('A never started');
  const beforeReload = (await info(A)).busy.filter((x) => x.mine).map((x) => x.pid);
  await A.reload();
  if (!(await until(() => beforeReload.every((p) => !alive(p))))) throw new Error('helpers outlived the reload: ' + beforeReload.filter(alive));
  if ((await info(B)).busy.length) throw new Error('work left running for the reloaded page');
  console.log('reload killed', beforeReload.length, 'helper(s)');

  // close B mid-run: its helpers go
  await B.evaluate(() => { window.__lsOcr.start(window.__ls.doc.pages, { redo: true }); });
  if (!(await until(async () => (await info(B)).busy.some((x) => x.mine)))) throw new Error('B never started');
  const inB = (await info(B)).busy.map((x) => x.pid);
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().sort((a, b) => b.id - a.id)[0].destroy());
  if (!(await until(() => inB.every((p) => !alive(p))))) throw new Error('helpers outlived the closed window: ' + inB.filter(alive));
  console.log('closing B killed', inB.length, 'helper(s)');

  // frames: wrong sizes are refused before anything is read or queued
  await A.waitForFunction(() => window.__lsOcr, null, { timeout: 30000 }); // (reloaded: no document now)
  const bad = await A.evaluate(async () => {
    const f = (a) => window.__ls.features.host.feat('ocr-recognize', { session: window.__lsOcr.session, ...a }).then(() => 'accepted', (e) => e.message.replace(/^.*: (Error: )?/, ''));
    return [await f({ job: 9, w: 10, h: 10, gray: new Uint8Array(50) }), await f({ job: 9, w: 0, h: 10, gray: new Uint8Array(0) }), await f({ job: 9, w: 1.5, h: 2, gray: new Uint8Array(3) }), await f({ job: 9, w: 30000, h: 30000, gray: new Uint8Array(1) })];
  });
  console.log('bad frames:', bad.join(' | '));
  if (bad.some((x) => x === 'accepted')) throw new Error('a bad frame was accepted');
  // lsocr itself: a wrong byte count is refused and the next frame still reads
  const p = spawn(root + 'bin/lsocr', ['--serve', '1']);
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.stdin.write(JSON.stringify({ id: 1, w: 10, h: 10, n: 50 }) + '\n');
  p.stdin.write(Buffer.alloc(50));
  p.stdin.write(JSON.stringify({ id: 2, w: 64, h: 64, n: 4096 }) + '\n');
  p.stdin.write(Buffer.alloc(4096, 255));
  const got = await until(() => out.split('\n').filter(Boolean).length >= 2);
  p.kill();
  const replies = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  if (!got || !replies.find((r) => r.id === 1)?.error || !replies.find((r) => r.id === 2)?.lines) throw new Error('lsocr frame check: ' + out);

  // one byte budget for queued pages: 300 frames of 1 MB at once, some are told to wait
  const flood = await A.evaluate(async () => {
    const gray = new Uint8Array(1024 * 1024).fill(255);
    const r = await Promise.all(Array.from({ length: 300 }, () => window.__ls.features.host.feat('ocr-recognize', { session: window.__lsOcr.session, job: 77, w: 1024, h: 1024, gray }).then(() => 'ok', (e) => (/queue full/.test(e.message) ? 'full' : /cancelled/.test(e.message) ? 'cancelled' : e.message)).finally(() => window.__flood = (window.__flood || 0) + 1)));
    return r.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {});
  });
  console.log('flood:', JSON.stringify(flood));
  if (!flood.full) throw new Error('the queue took more than its byte budget');
  if (t.errors().filter((e) => !/cancelled|helper stopped/.test(e)).length) throw new Error(t.errors().join('\n'));
  await t.close();

  // M8: Stop while a page waits for room in a full queue sends nothing more
  const t2 = await launch(bench, { timeout: 60000 });
  const W = t2.win;
  const m8 = await W.evaluate(async () => {
    const host = window.__ls.features.host, session = window.__lsOcr.session;
    const gray = new Uint8Array(1024 * 1024).fill(255);
    const flood = Array.from({ length: 300 }, () => host.feat('ocr-recognize', { session, job: 77, w: 1024, h: 1024, gray }).catch(() => {}));
    const j = window.__lsOcr.start(window.__ls.doc.pages, { redo: true });
    const sent = async () => (await host.feat('ocr-info', { session })).sent?.[j.id] ?? 0;
    for (let k = 0; k < 200 && !(j.full > 0); k++) await new Promise((r) => setTimeout(r, 10));
    const full = j.full;
    window.__ls.commands['ocr.stop']();
    const atStop = await sent();
    await new Promise((r) => setTimeout(r, 1000));
    const later = await sent();
    await host.feat('ocr-cancel', { session, job: 77 });
    await Promise.all(flood);
    await j.promise;
    return { full, atStop, later };
  });
  console.log('stop during queue-full retry:', JSON.stringify(m8));
  if (!m8.full) throw new Error('the queue never filled up');
  if (m8.later !== m8.atStop) throw new Error('a page was sent after Stop');
  // a second window using the first window's session token can't reach its work
  const op2 = t2.app.waitForEvent('window');
  await t2.app.evaluate(({ Menu, BrowserWindow }) => Menu.getApplicationMenu().items.flatMap((m) => m.submenu?.items || []).find((i) => i.label === 'New Window').click(undefined, BrowserWindow.getAllWindows()[0]));
  const W2 = await op2;
  await W2.waitForFunction(() => window.__lsOcr, null, { timeout: 20000 });
  const tok = await W.evaluate(() => { window.__j2 = window.__lsOcr.start(window.__ls.doc.pages.slice(0, 12), { redo: true }); return { session: window.__lsOcr.session, job: window.__j2.id }; });
  await W.waitForFunction(() => window.__j2.done > 0 || window.__j2.renderMs > 0, null, { timeout: 20000 });
  const other = await W2.evaluate(async ({ session, job }) => {
    const host = window.__ls.features.host;
    const info = await host.feat('ocr-info', { session });
    await host.feat('ocr-cancel', { session, job }).catch(() => {});
    return { mine: info.busy.filter((b) => b.mine).length };
  }, tok);
  const a = await W.evaluate(async () => { await window.__j2.promise; return { ocred: window.__j2.ocred, failed: window.__j2.failed.length, cancelled: window.__j2.cancelled }; });
  console.log('another window with the same token:', JSON.stringify(other), '| first window', JSON.stringify(a));
  if (other.mine || a.ocred !== 12 || a.failed) throw new Error("a reused session token reached another window's work");
  await t2.close();
};
