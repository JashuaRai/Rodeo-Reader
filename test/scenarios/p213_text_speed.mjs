// Probe: opening a paragraph anywhere in a 1000-page vector document is quick
// (click to caret under 150 ms with the page's text model warm, under 400 ms
// cold), the Text tool resting on a page warms that page only, and a keystroke
// in a 2,000-character paragraph costs under 8 ms (a batch of 200).
// Timings are medians over several pages; a missed budget is measured again
// once before it fails (other test runs share the machine).
import { existsSync, statSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { makeBigText } from '../gen/make_big_text.mjs';
import { assert, FIX, select } from './lib_reflow.mjs';

const median = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];

export default async ({ launch }) => {
  const big = TMP + 'big_text_1000.pdf';
  const gen = new URL('../gen/make_big_text.mjs', import.meta.url).pathname;
  if (!existsSync(big) || statSync(big).mtimeMs < statSync(gen).mtimeMs) await makeBigText(big, 1000);
  const t = await launch(big, { timeout: 120000 });
  assert((await t.eval(() => window.__ls.doc.pages.length)) === 1000, '1000 pages');
  await t.tool('text');
  await t.eval(() => {
    window.__tm = [];
    document.getElementById('viewport').addEventListener('pointerdown', () => (window.__down = performance.now()), true);
    const ed = window.__ls.editor, open = ed.open.bind(ed);
    ed.open = (...a) => { const r = open(...a); window.__tm.push(performance.now() - window.__down); return r; };
  });
  const go = async (p) => { await t.eval((p) => window.__ls.features.scrollToPage(window.__ls.doc.pages[p], false), p); await t.idle(300); };
  // first paragraph's second line (y 92 + 12 page units), clicked straight away: cold
  const measure = async (pages) => {
    const cold = [], warm = [];
    for (const p of pages) {
      await go(p);
      const n = await t.eval(() => window.__tm.length);
      const c = await t.pt(p, 100, 104);
      await t.win.mouse.click(c.x, c.y); // no hover first: nothing is warm
      await t.idle();
      assert(await t.eval(() => window.__ls.editor.isOpen), `page ${p}: the paragraph opened`);
      await t.key('Escape');
      await t.click(p, 100, 104);
      await t.key('Escape');
      const [a, b] = await t.eval((n) => window.__tm.slice(n), n);
      cold.push(a);
      warm.push(b);
    }
    return { cold: median(cold), warm: median(warm), all: { cold: cold.map(Math.round), warm: warm.map(Math.round) } };
  };
  let m = await measure([1, 250, 499, 750, 998]);
  console.log('click to caret (ms):', JSON.stringify(m.all));
  if (m.cold >= 400 || m.warm >= 150) {
    m = await measure([2, 251, 500, 751, 997]);
    console.log('again:', JSON.stringify(m.all));
  }
  assert(m.warm < 150, `warm click to caret ${m.warm.toFixed(0)} ms, budget 150`);
  assert(m.cold < 400, `cold click to caret ${m.cold.toFixed(0)} ms, budget 400`);

  // resting on a page warms that page's model, and no other (page 1 was in front when the tool was chosen: warmed too)
  await go(600);
  await t.move(600, 300, 300);
  await t.move(600, 302, 301);
  await t.win.waitForFunction(() => !!window.__ls.doc.pages[600]._textModel, null, { timeout: 10000 });
  // (pages in the render window are read too: Show Editable Boxes outlines them, w4-h; none further away)
  const others = await t.eval(() => window.__ls.doc.pages.filter((p, i) => p._textModel && !window.__ls.views.get(p)?.visible && ![0, 1, 2, 250, 251, 499, 500, 750, 751, 998, 997, 600].includes(i)).length);
  assert(others === 0, `models computed for ${others} pages nobody rested on, outside the view`);
  const n = await t.eval(() => window.__tm.length);
  await t.click(600, 100, 104);
  const hovered = await t.eval((n) => window.__tm[n], n);
  console.log('after resting on the page:', Math.round(hovered), 'ms');
  await t.key('Escape');
  await t.close();

  // keystrokes in a ~2,000-character paragraph
  const k = await launch(FIX);
  await k.tool('text');
  await k.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[1], false));
  await k.idle(300);
  await k.click(1, 100, 64);
  const len = await k.eval(() => window.__ls.editor.active.el.textContent.length);
  assert(len >= 2000, 'paragraph length ' + len);
  assert(await select(k, 'Sentence 2 of', 0), 'caret');
  const keys = async () => {
    // in the page: each key's edit, layout and input work
    const inPage = await k.eval(() => {
      const a = window.__ls.editor.active, times = [];
      for (let i = 0; i < 200; i++) {
        const t0 = performance.now();
        document.execCommand('insertText', false, 'abcdefghij '[i % 11]);
        a.el.getBoundingClientRect();
        times.push(performance.now() - t0);
      }
      return times.reduce((s, x) => s + x, 0) / times.length;
    });
    // real keys, wall clock to the next frame (includes the test driver's own round trips)
    const t0 = Date.now();
    await k.win.keyboard.type('x'.repeat(200));
    await k.eval(() => new Promise((r) => requestAnimationFrame(() => r())));
    return { inPage, wall: (Date.now() - t0) / 200 };
  };
  let ks = await keys();
  if (ks.inPage >= 8 || ks.wall >= 8) ks = await keys();
  console.log(`keystroke: ${ks.inPage.toFixed(2)} ms in the page, ${ks.wall.toFixed(2)} ms wall (paragraph ${len} chars)`);
  assert(ks.inPage < 8 && ks.wall < 8, `keystroke cost ${JSON.stringify(ks)}, budget 8 ms`);
  const typed = await k.eval(() => window.__ls.editor.active.el.textContent.length);
  assert(typed >= len + 400, `every key landed: ${len} -> ${typed}`);
  await k.key('Escape');
  console.log(t.errors().concat(k.errors()).join('\n'));
  await k.close();
};
