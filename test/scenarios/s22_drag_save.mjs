// Saving while a lassoed piece is being dragged: finishing the drag afterwards
// is a new, unsaved edit, and the next save has the moved piece. Covers a save
// that finished before the drop and one still encoding when the drop lands.
import { copyFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
const root = new URL('../..', import.meta.url).pathname;
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = `${TMP}ls-s22/`;

export default async ({ launch }) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  copyFileSync(root + 'test/fixtures/signature_clean.png', dir + 'sig.png');
  for (const during of [false, true]) {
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
    if (!during) assert(await t.eval(() => window.__ls.commands.save()), 'mid-drag save');
    else {
      // the save is stuck encoding (the lifted, unmoved state) when the piece is dropped
      await t.eval(() => {
        const toBlob = HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.toBlob = function (cb, ...a) {
          if (window.held) return toBlob.call(this, cb, ...a);
          window.held = () => toBlob.call(this, cb, ...a);
        };
        window.saving = window.__ls.commands.save();
      });
      await t.win.waitForFunction(() => !!window.held);
    }
    await t.win.mouse.move(end.x, end.y, { steps: 4 });
    await t.win.mouse.up();
    // while the save is held, "Saving…" stays up, so wait for the drop itself instead of idle
    await t.win.waitForFunction(() => window.__ls.current.objects[0]?.x > 400 && !window.__ls.drag);
    if (during) assert(await t.eval(async () => (window.held(), window.saving)), 'save during drag');
    await t.idle();
    const midSave = readFileSync(dir + 'sig.png');
    const s = await t.eval(() => { const a = window.__ls; return { x: a.current.objects[0].x, clean: a.history.stateId === a.savedTop, dirty: document.querySelectorAll('.tab.dirty').length, title: document.title }; });
    assert(s.x > 400 && !s.clean && s.dirty === 1, `finished drag is unsaved (save ${during ? 'during' : 'before'} drop): ` + JSON.stringify(s));
    await t.eval(() => window.__ls.commands.save());
    assert(!midSave.equals(readFileSync(dir + 'sig.png')), 'next save has the move');
    assert(await t.eval(() => !document.querySelectorAll('.tab.dirty').length), 'clean after saving the move');
    // one Undo takes back just the move, the lift stays
    await t.eval(() => window.__ls.commands.undo());
    const x = await t.eval(() => window.__ls.current.objects[0]?.x);
    assert(Math.abs(x - 200) < 1, 'undo restores the mid-drag state: ' + x);
    await t.close();
    copyFileSync(root + 'test/fixtures/signature_clean.png', dir + 'sig.png');
  }
  console.log('s22 ok');
};
