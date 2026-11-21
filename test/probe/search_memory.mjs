// probe: memory the search index holds, numbers only. node test/probe/search_memory.mjs <file.pdf> [word]
// The app first finishes its own rendering, then: retained V8 heap, ArrayBuffer
// backing stores and embedder memory after a full GC, before Find, after the
// index is built and one word searched (the folded text variant it makes), and
// after the index is dropped again (back to the baseline: nothing left behind).
import { launch } from '../driver.mjs';
const [file, word = 'the'] = process.argv.slice(2);
const t = await launch(file, { timeout: 300000 });
const cdp = await t.win.context().newCDPSession(t.win);
const parts = async () => {
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
  const h = await cdp.send('Runtime.getHeapUsage');
  return [h.usedSize, h.backingStorageSize || 0, h.embedderHeapUsedSize || 0];
};
const mb = (a, b) => a.map((x, i) => +((b[i] - x) / 2 ** 20).toFixed(1));
await t.idle(1500);
await t.win.waitForTimeout(25000); // the app's own page and thumbnail rendering
const a = await parts();
await t.eval(() => window.__ls.run('search.find'));
await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 300000 });
await t.win.fill('#find-q', word);
await t.win.waitForFunction(() => window.__ls.search.state().query && window.__ls.search.state().last.done, null, { timeout: 60000 });
await t.eval(() => window.__ls.run('search.close'));
await t.idle(1000);
const b = await parts();
await t.eval(() => window.__ls.search.reset());
await t.idle(1000);
const c = await parts();
console.log(JSON.stringify({ file: file.split('/').pop(), indexMB: mb(a, b), afterDropMB: mb(a, c), parts: ['v8', 'backing', 'embedder'], totalIndexMB: +mb(a, b).reduce((x, y) => x + y, 0).toFixed(1) }));
await t.close();
process.exit();
