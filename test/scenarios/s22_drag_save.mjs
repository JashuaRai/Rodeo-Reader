// Saving while a lassoed piece is being dragged: finishing the drag afterwards
// is a new, unsaved edit, and the next save has the moved piece.
import { copyFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
const root = new URL('../..', import.meta.url).pathname;
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = '/tmp/ls-s22/';

export default async ({ launch }) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  copyFileSync(root + 'test/fixtures/signature_clean.png', dir + 'sig.png');
  const t = await launch(dir + 'sig.png');
  // any save dialog (older builds always asked) answers with the opened file
  await t.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })), dir + 'sig.png');
  await t.tool('marquee');
  await t.eval(async () => { const a = window.__ls; const { maskFromRect } = await import('./js/raster.js'); a.applySelection(a.current, maskFromRect(200, 200, 200, 100)); });
  const [start, mid, end] = [await t.pt(0, 250, 250), await t.pt(0, 350, 300), await t.pt(0, 650, 400)];
  await t.win.mouse.move(start.x, start.y);
  await t.win.mouse.down();
  await t.win.mouse.move(mid.x, mid.y, { steps: 4 });
  await t.win.waitForFunction(() => window.__ls.current.objects.length === 1);
  await t.idle();
  assert(await t.eval(() => window.__ls.commands.save()), 'mid-drag save');
  const midSave = readFileSync(dir + 'sig.png');
  await t.win.mouse.move(end.x, end.y, { steps: 4 });
  await t.win.mouse.up();
  await t.idle();
  const s = await t.eval(() => { const a = window.__ls; return { x: a.current.objects[0].x, clean: a.history.stateId === a.savedTop, dirty: document.querySelectorAll('.tab.dirty').length }; });
  assert(s.x > 400 && !s.clean && s.dirty === 1, 'finished drag is unsaved: ' + JSON.stringify(s));
  await t.eval(() => window.__ls.commands.save());
  assert(!midSave.equals(readFileSync(dir + 'sig.png')), 'next save has the move');
  // one Undo takes back just the move, the lift stays
  await t.eval(() => window.__ls.commands.undo());
  const x = await t.eval(() => window.__ls.current.objects[0]?.x);
  assert(Math.abs(x - 200) < 1, 'undo restores the mid-drag state: ' + x);
  console.log('s22 ok');
};
