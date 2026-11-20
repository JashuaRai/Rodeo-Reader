// probe: open a big document, report open time, memory, DOM size
import { launch } from '../driver.mjs';
const file = process.argv[2];
const t0 = Date.now();
const t = await launch(file, { timeout: 300000 });
const openMs = Date.now() - t0;
await t.idle(2000);
const info = await t.win.evaluate(() => ({ pages: window.__ls.doc.pages.length, canvases: document.querySelectorAll('canvas').length, canvasPx: [...document.querySelectorAll('canvas')].reduce((a, c) => a + c.width * c.height, 0), heap: performance.memory?.usedJSHeapSize }));
const mem = await t.app.evaluate(async ({ app }) => app.getAppMetrics().map((m) => [m.type, Math.round(m.memory.workingSetSize / 1024)]));
console.log(JSON.stringify({ file, openMs, info, memMB: mem }));
// scroll to the middle and time until rendered
const t1 = Date.now();
await t.win.evaluate(() => { const v = document.querySelector('#viewport') || document.querySelector('.viewport'); v.scrollTop = v.scrollHeight / 2; });
await t.idle(1500);
console.log('scroll mid ms', Date.now() - t1, await t.win.evaluate(() => [...document.querySelectorAll('canvas')].reduce((a, c) => a + c.width * c.height, 0)));
await t.app.close();
