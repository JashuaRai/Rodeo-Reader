import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const document = await PDFDocument.create();
  for (let i = 0; i < 5; i++) document.addPage([612, 792]);
  const path = TMP + 'middle-scroll.pdf';
  writeFileSync(path, await document.save());
  const t = await launch(path);
  const view = t.win.locator('#viewport');
  const marker = t.win.locator('#autoscroll-marker');
  const box = await view.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const top = () => view.evaluate((v) => v.scrollTop);
  const move = (offset) => t.win.mouse.move(x, y + offset);
  const press = async () => {
    await move(0);
    await t.win.mouse.down({ button: 'middle' });
  };
  const release = () => t.win.mouse.up({ button: 'middle' });

  const start = await top();
  await t.win.mouse.click(x, y, { button: 'middle' });
  assert.ok(await marker.isHidden(), 'a quick click cannot latch scrolling');
  await move(110);
  await t.win.waitForTimeout(100);
  assert.equal(await top(), start);

  await press();
  assert.ok(await marker.isVisible(), 'holds show the scroll origin');
  await move(1);
  await t.win.waitForTimeout(100);
  assert.equal(await top(), start, 'one pixel of jitter is ignored');
  await t.eval(() => {
    window.addEventListener('pointermove', () => {
      window.firstMiddleStep = document.getElementById('viewport').scrollTop;
    }, { once: true });
  });
  await move(3);
  assert.ok((await t.eval(() => window.firstMiddleStep)) > start, 'first movement scrolls in the pointer event');
  const slow = await top();
  await move(110);
  await t.win.waitForTimeout(180);
  assert.ok(await top() > slow + 320, 'larger movements accelerate scrolling');
  await move(0);
  await t.win.waitForTimeout(40);
  const down = await top();
  await t.win.waitForTimeout(80);
  assert.equal(await top(), down, 'returning to the origin pauses');
  await move(-110);
  await t.win.waitForFunction((n) => document.getElementById('viewport').scrollTop < n - 70, down);
  await release();
  assert.ok(await marker.isHidden());
  const stopped = await top();
  await move(130);
  await t.win.waitForTimeout(120);
  assert.equal(await top(), stopped, 'releasing while scrolling stops immediately');

  await press();
  await move(80);
  await t.key('Escape');
  assert.ok(await marker.isHidden(), 'Escape stops a held gesture');
  await release();
  await view.evaluate((v) => (v.scrollTop = 600));
  const afterEscape = await top();
  await t.win.mouse.wheel(0, 250);
  await t.win.waitForFunction((n) => document.getElementById('viewport').scrollTop > n, afterEscape);

  async function firstStep(wait) {
    await view.evaluate((v) => (v.scrollTop = 600));
    await press();
    const before = await top();
    await t.eval(() => {
      window.addEventListener('pointermove', () => {
        window.firstMiddleStep = document.getElementById('viewport').scrollTop;
      }, { once: true });
    });
    await t.win.waitForTimeout(wait);
    await move(50);
    const amount = (await t.eval(() => window.firstMiddleStep)) - before;
    await release();
    return amount;
  }
  const slowStep = await firstStep(250), fastStep = await firstStep(10);
  assert.ok(fastStep > slowStep * 1.2, `same distance, faster movement: ${fastStep} versus ${slowStep}`);

  await view.evaluate((v) => (v.scrollTop = 600));
  await t.app.evaluate(({ ipcMain }) => {
    ipcMain.once('middle-scroll-start', (_e, id) => (globalThis.scrollGesture = id));
  });
  await press();
  await t.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('middle-scroll-sample', globalThis.scrollGesture, 500, 'inside');
  });
  await t.eval(() => {
    document.getElementById('viewport').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 }));
    window.dispatchEvent(new Event('blur'));
  });
  await t.win.waitForTimeout(150);
  assert.ok(await marker.isVisible(), 'ending Chromium capture does not end a confirmed physical hold');
  const beforeOutside = await top();
  const outside = (y, state) => t.app.evaluate(({ BrowserWindow }, [y, state]) => {
    BrowserWindow.getAllWindows()[0].webContents.send('middle-scroll-sample', globalThis.scrollGesture, y, state);
  }, [y, state]);
  await outside(5000, 'outside');
  await t.win.waitForFunction((n) => document.getElementById('viewport').scrollTop > n + 100, beforeOutside);
  await outside(null, 'released');
  await marker.waitFor({ state: 'hidden' });
  const outsideStop = await top();
  await outside(4500, 'outside');
  await t.win.waitForTimeout(100);
  assert.equal(await top(), outsideStop, 'releasing outside stops even if a delayed mouse sample arrives');
  await release();
};
