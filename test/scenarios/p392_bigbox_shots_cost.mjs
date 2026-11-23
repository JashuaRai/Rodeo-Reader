// Big edit boxes: two screenshots of the described page (LP_SHOTS, /tmp/lp-shots-bigbox/),
// and what the boxes of a dense page (72 lines) cost: the model's read and its grouping, the
// boxes drawn from it, opening the one box it is, a key typed in it and the commit.
import { mkdirSync } from 'node:fs';
import { assert, showPage } from './lib_editboxes.mjs';
import { makeBigBox } from '../gen/make_bigbox_fixtures.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const dir = process.env.LP_SHOTS || '/tmp/lp-shots-bigbox/';
  mkdirSync(dir, { recursive: true });
  const file = TMP + 'bigbox.pdf', pages = await makeBigBox(file);
  const t = await launch(file);
  await t.tool('text');
  await showPage(t, 0);
  const vp = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  await t.win.mouse.move(vp.x + 5, vp.y + 5);
  await t.idle(200);
  await t.win.screenshot({ path: dir + '1-boxes.png', clip: vp });
  const b = (await showPage(t, 0)).filter((b) => b.ids).sort((a, c) => c.ids.length - a.ids.length)[0];
  await t.click(0, b.x + 60, b.y + b.h - 30);
  await t.idle(200);
  await t.win.screenshot({ path: dir + '2-open.png', clip: vp });
  await t.key('Escape');

  const i = pages.findIndex((p) => p.name === 'dense');
  await showPage(t, i);
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const cost = await t.eval(async (i) => {
    const { getTextModel, linesBox, editableRun } = await import('./js/textmodel.js');
    const app = window.__ls, page = app.doc.pages[i], read = [], boxes = [];
    for (let k = 0; k < 9; k++) {
      page._textModel = null;
      const t0 = performance.now();
      const m = await getTextModel(app, page);
      read.push(performance.now() - t0);
      const t1 = performance.now();
      for (let r = 0; r < 20; r++) {
        const seen = new Set();
        for (const l of m.lines) {
          if (seen.has(l)) continue;
          const run = editableRun(page, l);
          for (const x of run) seen.add(x);
          linesBox(run);
        }
      }
      boxes.push((performance.now() - t1) / 20);
    }
    // the grouping alone: a model with its lines read already
    const m = page._textModel, group = [];
    for (let k = 0; k < 9; k++) {
      m.ocrOf = { gone: 1 }; // (a recognition taken back: grouped again)
      const t0 = performance.now();
      await getTextModel(app, page);
      group.push(performance.now() - t0);
    }
    return { read, boxes, group, lines: m.lines.length, blocks: m.blocks.length };
  }, i);
  console.log(`dense page: ${cost.lines} lines in ${cost.blocks} boxes; model read ${med(cost.read).toFixed(1)} ms (median of 9), of it grouping ${med(cost.group).toFixed(2)}, boxes from it ${med(cost.boxes).toFixed(3)}`);
  const big = (await showPage(t, i)).filter((b) => b.ids).sort((a, c) => c.ids.length - a.ids.length)[0];
  const t0 = Date.now();
  await t.click(i, big.x + 30, big.y + big.h / 2);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen);
  const opened = Date.now() - t0 - 300; // (t.click's own wait)
  const keys = await t.eval(async () => {
    const out = [];
    for (let k = 0; k < 15; k++) {
      const t0 = performance.now();
      document.execCommand('insertText', false, 'x');
      document.querySelector('.text-editor').getBoundingClientRect();
      out.push(performance.now() - t0);
      await new Promise((r) => requestAnimationFrame(r));
    }
    return out;
  });
  console.log(`box of ${big.ids.length} lines: open ${opened} ms, a key ${med(keys).toFixed(1)} ms (worst ${Math.max(...keys).toFixed(1)})`);
  await t.key('Escape');
  assert(med(cost.group) < 10 && med(cost.boxes) < 5, 'the boxes cost milliseconds');
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
