// Helpers for the Organize Pages / Combine Files scenarios (p270-p289).
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
export const root = fileURLToPath(new URL('../..', import.meta.url));
export const assert = (c, m) => { if (!c) throw new Error(m); };

// n letter pages, page i reading "<label> <i+1>"
export async function labeled(path, label, n) {
  if (existsSync(path)) return path;
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i++) doc.addPage([612, 792]).drawText(`${label} ${i + 1}`, { x: 72, y: 700, size: 24, font });
  writeFileSync(path, await doc.save());
  return path;
}
// the first matching label on each page of a saved file, in order (pdftotext, one page at a time)
export function pageLabels(path, re = /(Synthetic page \d+|[A-Z][a-z]+ \d+)/) {
  const txt = execFileSync('pdftotext', ['-layout', path, '-'], { maxBuffer: 1 << 28 }).toString();
  return txt.split('\f').slice(0, -1).map((p) => (re.exec(p) || [''])[0]);
}
export const qpdfOk = (path) => {
  try { execFileSync('qpdf', ['--check', path], { stdio: 'pipe' }); return true; } catch (e) { return /operation succeeded with warnings/.test(String(e.stdout)) ? true : (console.log(String(e.stdout).slice(0, 400)), false); }
};

// page helpers installed in the window
export async function install(t) {
  await t.eval(() => {
    const a = window.__ls;
    window.__o = window.__lsOrganize;
    window.__ids = () => a.doc.pages.map((p) => p.id);
    window.__orgQuiet = async (ms = 20000) => {
      const t0 = performance.now();
      window.__o.sync(); // (scroll events come with frames, seldom in a hidden window)
      while (performance.now() - t0 < ms) {
        if (window.__o.quiet() && !a.pending) return true;
        await new Promise((r) => setTimeout(r, 30));
      }
      return false;
    };
  });
}
export const open = async (t) => {
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.win.waitForFunction(() => window.__lsOrganize.isOpen(), null, { timeout: 10000 });
  await t.eval(() => window.__orgQuiet());
};
export const sel = (t) => t.eval(() => window.__o.sel());
// a real click on page i's thumbnail, with modifier keys held
export async function clickCell(t, i, mods = [], dbl = false) {
  const c = await t.eval((i) => window.__o.cellPoint(i), i);
  for (const m of mods) await t.win.keyboard.down(m);
  if (dbl) await t.win.mouse.dblclick(c.x, c.y);
  else await t.win.mouse.click(c.x, c.y);
  for (const m of mods) await t.win.keyboard.up(m);
  await t.idle(100);
}
// a real drag of page i's thumbnail to gap g (the grid scrolled to show g first, unless keep)
export async function dragTo(t, i, g, { atEnd = false } = {}) {
  const a = await t.eval((i) => window.__o.cellPoint(i), i);
  await t.win.mouse.move(a.x, a.y);
  await t.win.mouse.down();
  await t.win.mouse.move(a.x + 12, a.y + 8, { steps: 3 });
  const b = await t.eval(([g, atEnd]) => window.__o.gapPoint(g, atEnd), [g, atEnd]);
  await t.win.mouse.move(b.x, b.y, { steps: 6 });
  await t.win.mouse.up();
  await t.idle(200);
}
// files "dropped from Finder" at a client point: real disk-backed File objects (set on a
// hidden file input by Playwright), dispatched as dragover + drop on the element there
export async function dropFiles(t, paths, at) {
  await t.eval(() => {
    if (document.getElementById('__drop')) return;
    const i = document.createElement('input');
    i.type = 'file';
    i.multiple = true;
    i.id = '__drop';
    i.style.display = 'none';
    document.body.appendChild(i);
  });
  await t.win.setInputFiles('#__drop', paths);
  await t.eval((at) => {
    const dt = new DataTransfer();
    for (const f of document.getElementById('__drop').files) dt.items.add(f);
    const target = document.elementFromPoint(at.x, at.y);
    const o = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: at.x, clientY: at.y };
    target.dispatchEvent(new DragEvent('dragover', o));
    target.dispatchEvent(new DragEvent('drop', o));
  }, at);
  await t.idle(500);
}
