// Helpers of the crash recovery scenarios (p430 on).
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, mkdirSync, existsSync, copyFileSync } from 'node:fs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
export const root = new URL('../..', import.meta.url).pathname;
export const assert = (c, m) => { if (!c) throw new Error(m); };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function profile(name) {
  const dir = `${TMP}${name}-profile`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}
// what Recovery holds: [{ id, files, state }]
export const journals = (dir) => (existsSync(dir + '/Recovery') ? readdirSync(dir + '/Recovery') : []).map((id) => {
  const files = readdirSync(`${dir}/Recovery/${id}`);
  return { id, files, state: files.includes('state.json') ? JSON.parse(readFileSync(`${dir}/Recovery/${id}/state.json`, 'utf8')) : null };
});
// after a kill Playwright's page is gone: the window's page is reached through the main process
// (or, for a relaunched app, directly)
export const inPage = (t, fn, arg) => t.app.evaluate(({ BrowserWindow }, [code, i]) => BrowserWindow.getAllWindows()[i].webContents.executeJavaScript(code), [`(${fn})(${JSON.stringify(arg ?? null)})`, 0]);
export async function until(fn, what, ms = 60000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
    const v = await Promise.race([Promise.resolve().then(fn).catch((e) => ((until.last = e.message), null)), sleep(5000).then(() => ((until.last = 'no answer'), null))]);
    if (v) return v;
  }
  throw new Error(`timed out: ${what} (${until.last})`);
}
// the journal holds all that is unsaved now
export const settled = (t) => t.eval(async () => { const a = window.__ls; await a.mutate(() => {}, null); await a.recovery.flush(true); return a.recovery.stats; });
export const back = (t) => until(() => inPage(t, () => !!window.__ls?.doc && !window.__ls.pending && !document.getElementById('modal-root').children.length === false && window.__ls.doc.pages.length), 'the window came back');
export const messages = (t) => inPage(t, () => document.getElementById('modal-root').textContent);
export const saveHere = (t, path) => inPage(t, (p) => window.__ls.writeDoc(p).then(() => true), path);
// two saved files: the same pages, pictures and text
export function samePdf(a, b) {
  const n = (f) => +/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [f]).toString())[1];
  assert(n(a) === n(b), `page count ${n(a)} / ${n(b)}`);
  const text = (f) => execFileSync('pdftotext', ['-layout', f, '-'], { maxBuffer: 1 << 28 }).toString();
  assert(text(a) === text(b), 'extracted text differs');
  const shots = (f, k) => {
    const d = `${TMP}rec-${k}/`;
    rmSync(d, { recursive: true, force: true });
    mkdirSync(d);
    execFileSync('pdftoppm', ['-r', '60', f, d + 'p']);
    return readdirSync(d).sort().map((x) => readFileSync(d + x));
  };
  const A = shots(a, 'a'), B = shots(b, 'b'), off = A.flatMap((x, i) => (x.equals(B[i]) ? [] : [i + 1]));
  assert(!off.length, 'pages drawn differently: ' + off);
  return A.length;
}
// a session with every kind of change; the document then holds 43 pages
export async function mixedSession(t) {
  const big = await makeBig(TMP + 'rec140.pdf', 140);
  const Y = (y) => 792 - y;
  await t.tool('text');
  await t.click(0, 130, Y(607)); // an edited block (the file's own font)
  await t.selectText('Eleanor');
  await t.type('Margaret');
  await t.key('Escape');
  await t.eval(() => { const a = window.__ls, f = a.features; return f.mutate(({ history, page }) => { // typed text
    history.push();
    page.objects = [...page.objects, f.newTextObject(300, 60, { family: 'Helvetica, sans-serif', weight: 400, size: 14, color: '#aa0000' })].map((o, i, all) => (i === all.length - 1 ? { ...o, lines: [{ dx: 0, runs: [{ text: 'Typed before the crash', style: o.style }] }] } : o));
    f.refresh(page);
  }, { doc: a.doc, page: a.doc.pages[0] }); });
  await t.eval(() => { const a = window.__ls, c = document.createElement('canvas'); // a pasted image, half transparent
    c.width = 90; c.height = 60;
    const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 90, 60);
    gr.addColorStop(0, 'rgba(0,80,200,.35)'); gr.addColorStop(1, 'rgba(220,40,0,1)');
    g.fillStyle = gr; g.fillRect(0, 0, 90, 60);
    return a.features.addImageObject(c, 120, 80, { page: a.doc.pages[0], x: 400, y: 400 }); });
  await t.idle();
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), big); // an insert
  await t.eval(() => { const a = window.__ls; a.setPageSelection([a.doc.pages.at(-1)]); return a.run('addPages'); });
  await t.win.waitForFunction(() => window.__ls.doc.pages.length > 140, null, { timeout: 60000 });
  await t.idle();
  await t.tool('marquee'); // an erase, a move: on a page of the inserted file each
  await t.drag(2, [[70, 200], [300, 260]]);
  await t.eval(() => window.__ls.run('delete'));
  await t.idle();
  await t.drag(3, [[70, 200], [260, 240]]);
  await t.drag(3, [[150, 220], [250, 420]]);
  await t.key('Escape');
  const edits = await t.eval(() => window.__ls.doc.pages.slice(2, 4).map((p) => [p.layers.length, p.objects.length]));
  assert(edits[0][0] === 1 && edits[1][0] === 1 && edits[1][1] === 1, 'erase and move: ' + JSON.stringify(edits));
  await t.eval(() => { const a = window.__ls, p = a.doc.pages; a.setPageSelection([p[5]]); a.run('rotatePage'); });
  await t.idle();
  await t.eval(() => { const a = window.__ls, p = a.doc.pages; return a.movePagesTo([p[8]], p[2]); });
  await t.idle();
  await t.eval(async () => { const a = window.__ls, pg = a.doc.pages[10]; // a recognized page
    pg.ocr = { lines: [{ text: 'recognized words', x: 60, y: 60, w: 200, h: 14, words: [{ text: 'recognized', x: 60, y: 60, w: 110, h: 14 }, { text: 'words', x: 180, y: 60, w: 80, h: 14 }] }], source: 'vision', scale: 2 };
    a.features.sideChange(a.doc); });
  await t.eval(() => { const a = window.__ls; a.setPageSelection(a.doc.pages.slice(30, 130)); a.run('deletePage'); });
  await t.idle();
  assert(await t.eval(() => window.__ls.doc.pages[0].objects.some((o) => o.kind === 'text' && /lsr-/.test(JSON.stringify(o)))), 'an edited block in the file\'s own font');
  await t.eval(() => window.__ls.goToPage(12));
  await t.idle();
}
export const copyOf = (name, to) => (copyFileSync(root + 'test/fixtures/' + name, to), to);
export const killRenderer = async (t) => {
  const pid = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getOSProcessId());
  process.kill(pid, 'SIGKILL');
};
export const killApp = async (t) => {
  const p = t.app.process(), gone = new Promise((r) => p.once('exit', r));
  p.kill('SIGKILL');
  await gone;
  await sleep(500);
};
