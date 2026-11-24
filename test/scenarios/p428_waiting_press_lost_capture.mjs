// A press on an object while the edit queue is busy waits for it; when its capture is lost meanwhile
// (its release went elsewhere), the drag it waited to start never starts. A press that keeps it does.
// (Before, since 723353f: the queue cleared within the 250 ms grace and the drag started, the button up.)
import { writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { assert } from './lib_editboxes.mjs';
import { TMP } from '../tmp.mjs';
export default async ({ launch }) => {
  const d = await PDFDocument.create();
  d.addPage([612, 792]);
  writeFileSync(TMP + 'p428.pdf', await d.save());
  const t = await launch(TMP + 'p428.pdf', { userData: TMP + 'profile-p428' });
  await t.eval(() => { const a = window.__ls, c = document.createElement('canvas'); c.width = 90; c.height = 60; c.getContext('2d').fillRect(0, 0, 90, 60); return a.features.addImageObject(c, 120, 80, { page: a.doc.pages[0], x: 200, y: 200 }); });
  await t.tool('move');
  await t.idle();
  const held = () => t.eval(() => window.__ls._held());
  for (const lost of [true, false]) {
    await t.eval(() => { window.__ls.mutate(() => new Promise((r) => (window.__go = r))); });
    const c = await t.pt(0, 260, 240);
    await t.win.mouse.move(c.x, c.y);
    await t.win.mouse.down();
    await t.win.waitForTimeout(100);
    assert((await held()).waiting, 'the press waits');
    if (lost) { await t.eval(() => { const v = document.getElementById('viewport'); for (const id of [1, 2, 3]) if (v.hasPointerCapture(id)) v.releasePointerCapture(id); }); await t.win.waitForTimeout(30); }
    await t.eval(() => window.__go());
    await t.win.waitForTimeout(80);
    assert((await held()).drag === !lost, lost ? 'a press that lost its capture starts nothing' : 'a press that kept it starts its drag');
    await t.win.waitForTimeout(400);
    assert(!lost || !(await held()).drag, 'nothing left running');
    await t.win.mouse.up();
    await t.idle();
  }
  await t.close();
};
