import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const document = await PDFDocument.create(), font = await document.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 510; i++) {
    const page = document.addPage([612, 792]);
    page.drawText(`Scroll test page ${i + 1}`, { x: 52, y: 733, size: 14, font });
  }
  const file = TMP + 'long-scroll.pdf';
  writeFileSync(file, await document.save());
  const t = await launch(file);
  const view = t.win.locator('#viewport'), marker = t.win.locator('#autoscroll-marker');
  const box = await view.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  const top = () => view.evaluate(v => v.scrollTop);
  async function travel(delay) {
    await view.evaluate(v => (v.scrollTop = 12000));
    await t.idle(100);
    await t.win.mouse.move(x, y);
    await t.win.mouse.down({ button: 'middle' });
    await t.win.waitForTimeout(delay);
    await t.win.mouse.move(x, y + 65);
    await t.win.waitForTimeout(950);
    const start = await top();
    await t.win.waitForTimeout(420);
    const traveled = (await top()) - start;
    await t.win.mouse.up({ button: 'middle' });
    assert.ok(await marker.isHidden());
    return traveled;
  }
  const slow = await travel(300), fast = await travel(10);
  assert.ok(slow > 500 && fast > slow * 1.4, `sustained travel fast ${fast}px, slow ${slow}px`);
  console.log(`Sustained 420 ms travel on 510 pages: slow ${slow}px, fast ${fast}px`);
};
