// Each export has its own progress callback (post/kept-layer review r5, minor 3). Find's
// in-memory save of a recognized page, made while a Save is writing, no longer clears the
// Save's callback, so the watchdog doesn't fire on a Save that is still moving.
// The Save's writer is held at buffer sizing until Find has indexed the page, then makes
// progress calls spaced well under the watchdog over a span well over it: with the
// shortened watchdog (2 s: 32 calls 100 ms apart) and with the real one (60 s: 80 calls
// 1 s apart). Save completes and the file is replaced. Fails on d97680b.
import { copyFileSync, readFileSync } from 'node:fs';

export default async ({ launch, OUT }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${got}`); if (!ok) fails.push(`${what}: ${got}`); };
  const wait = (t, f, a) => t.win.waitForFunction(f, a, { timeout: 60000, polling: 50 });
  for (const [stall, calls, every] of [[2000, 32, 100], [60000, 80, 1000]]) {
    const input = `${OUT}p342_${stall}.pdf`;
    copyFileSync('test/fixtures/post_fresh_clean.pdf', input);
    const before = readFileSync(input);
    const t = await launch(input);
    await t.eval(async ([stall, calls, every]) => {
      const a = window.__ls;
      const j = window.__lsOcr.start([a.doc.pages[0]]);
      await j.promise;
      if (j.ocred !== 1) throw Error('OCR failed');
      await a.commands.rotatePage();
      a.writeStall = stall;
      const { PDFStreamWriter } = await import('./vendor/pdf-lib.mjs');
      const orig = PDFStreamWriter.forContext;
      let open;
      const gate = new Promise((r) => (open = r));
      const q = (window.__w = { entered: false, open, count: 0, done: false });
      PDFStreamWriter.forContext = function (...args) {
        const w = orig.apply(this, args);
        if (q.entered) return w;
        q.entered = true;
        const compute = w.computeBufferSize.bind(w);
        w.computeBufferSize = async (...x) => {
          await gate;
          for (let i = 0; i < calls; i++) {
            w.shouldWaitForTick(1);
            q.count++;
            await new Promise((r) => setTimeout(r, every));
          }
          const r = await compute(...x);
          q.done = true;
          return r;
        };
        return w;
      };
      window.__save = a.commands.save();
    }, [stall, calls, every]);
    await wait(t, () => window.__w.entered);
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', 'schedule');
    await wait(t, () => window.__ls.search.entry(0)?.raw?.saved === true);
    await t.eval(() => window.__w.open());
    const r = await t.eval(async () => ({ ok: await window.__save, count: window.__w.count, done: window.__w.done, toast: document.getElementById('toast').textContent }));
    check(`Save with Find's export during it, watchdog ${stall / 1000} s`, r.ok === true && r.done && r.count > 0 && !/stopped making progress/.test(r.toast), JSON.stringify(r));
    check(`  the file replaced (${stall / 1000} s)`, !readFileSync(input).equals(before), 'bytes');
    await t.close();
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p342 ok');
};
