// The page sidebar follows the document: scrolling, a jump, the navigator, Go to Page bring the
// current page's thumbnail into view and mark it, unless the pointer is over the sidebar, or
// the user scrolled the sidebar and has not come back to the document at least 2 s later. On
// 1,300 pages: jumps at a person's pace followed at each, a fast run followed once it pauses,
// no long task, the time a follow costs.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

const curThumb = (t) => t.eval(() => {
  const a = window.__ls, th = document.getElementById('thumbs'), L = a.thumbLayout(), i = a.doc.pages.indexOf(a.current), k = L.rowOf[i];
  const inView = L.tops[k] >= th.scrollTop - 1 && L.tops[k] + L.hs[k] <= th.scrollTop + th.clientHeight + 1;
  const el = a.thumbEl(i);
  return { cur: i + 1, inView, marked: el.classList.contains('current'), st: th.scrollTop };
});

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big1300.pdf', 1300);
  const t = await launch(file, { timeout: 60000 });
  await t.idle();
  const vpC = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const thC = await t.eval(() => { const r = document.getElementById('thumbs').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });

  // a jump: the thumbnail comes into view, marked
  await t.eval(() => window.__ls.goToPage(384));
  await t.idle(300);
  let s = await curThumb(t);
  assert(s.cur === 384 && s.inView && s.marked, 'a jump to 384: its thumbnail in view, marked: ' + JSON.stringify(s));
  // reading: wheel scrolling the document a page at a time; the sidebar keeps up
  await t.win.mouse.move(vpC.x, vpC.y);
  for (let k = 0; k < 12; k++) {
    await t.win.mouse.wheel(0, 400);
    await t.idle(60);
  }
  await t.idle(200);
  s = await curThumb(t);
  assert(s.cur > 384 && s.inView && s.marked, 'reading on by wheel: the thumbnail follows: ' + JSON.stringify(s));
  // the navigator and the title-bar box
  for (const id of ['nav-page-box', 'tb-page-box']) {
    await t.eval((id) => { const e = document.getElementById(id); e.focus(); e.select(); }, id);
    await t.win.keyboard.type(id === 'nav-page-box' ? '1200' : '20');
    await t.win.keyboard.press('Enter');
    await t.idle(300);
    s = await curThumb(t);
    assert(s.cur === (id === 'nav-page-box' ? 1200 : 20) && s.inView && s.marked, `${id}: followed: ` + JSON.stringify(s));
  }

  // the pointer over the sidebar: left alone
  await t.win.mouse.move(thC.x, thC.y);
  await t.idle(50);
  const st0 = (await curThumb(t)).st;
  await t.eval(() => document.getElementById('viewport').scrollBy(0, 792 * 20));
  await t.idle(300);
  s = await curThumb(t);
  assert(s.cur > 30 && s.st === st0 && s.marked, 'pointer over the sidebar: it is left alone (the page still marked): ' + JSON.stringify(s));
  // the user scrolls the sidebar, then goes back to the document at once: still left alone
  await t.win.mouse.wheel(0, 3000);
  await t.idle(200);
  const st1 = (await curThumb(t)).st;
  assert(st1 > st0 + 1000, 'the sidebar scrolled by the user: ' + st1);
  await t.win.mouse.move(vpC.x, vpC.y);
  await t.win.mouse.wheel(0, 800);
  await t.idle(300);
  s = await curThumb(t);
  assert(s.st === st1, 'the user scrolled the sidebar a moment ago: left alone: ' + JSON.stringify(s));
  // 2 s later, back in the document: it follows again
  await t.idle(2100);
  await t.win.mouse.wheel(0, 800);
  await t.idle(300);
  s = await curThumb(t);
  assert(s.inView && s.st !== st1, 'back in the document after 2 s: it follows again: ' + JSON.stringify(s));

  // 40 jumps a person's pace apart (400 ms): followed at each; a fast run (a jump a frame, then a
  // continuous scroll of three pages a frame): the navigator keeps up, the sidebar once the run
  // pauses (250 ms), so it renders thumbnails only around where the user stops
  await t.win.mouse.move(vpC.x, vpC.y);
  const perf = await t.eval(async () => {
    const a = window.__ls, v = document.getElementById('viewport'), th = document.getElementById('thumbs');
    const inView = () => { const L = a.thumbLayout(), k = L.rowOf[a.doc.pages.indexOf(a.current)]; return L.tops[k] >= th.scrollTop - 1 && L.tops[k] + L.hs[k] <= th.scrollTop + th.clientHeight + 1; };
    let spent = 0, calls = 0;
    const orig = a.revealThumb;
    a.revealThumb = (p) => { const t0 = performance.now(); const r = orig(p); spent += performance.now() - t0; calls++; return r; };
    const long = [];
    const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => long.push(e.duration)));
    po.observe({ entryTypes: ['longtask'] });
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    let paced = 0;
    for (let k = 0; k < 40; k++) {
      a.goToPage(Math.round(1 + (k * 1299) / 39));
      await frame();
      if (!inView()) paced++;
      await sleep(400);
    }
    const st0 = th.scrollTop, calls0 = calls;
    for (let k = 0; k < 40; k++) {
      a.goToPage(Math.round(1300 - (k * 1299) / 39));
      await frame();
    }
    const duringRun = calls - calls0, moved = th.scrollTop !== st0;
    await sleep(350);
    const afterRun = inView();
    v.scrollTop = 0;
    await sleep(350);
    const t0 = performance.now();
    while (v.scrollTop + v.clientHeight < v.scrollHeight - 2) {
      v.scrollTop += 2400;
      await frame();
    }
    const ms = performance.now() - t0;
    await sleep(350);
    const afterScroll = inView();
    po.disconnect();
    a.revealThumb = orig;
    return { paced, duringRun, moved, afterRun, afterScroll, ms: Math.round(ms), perCall: +(spent / Math.max(1, calls)).toFixed(3), calls, long: Math.round(Math.max(0, ...long)), longN: long.length };
  });
  console.log('sidebar following 1300 pages:', JSON.stringify(perf));
  assert(perf.paced === 0, 'jumps at a person\'s pace: followed at each: ' + JSON.stringify(perf));
  assert(perf.duringRun <= 1 && perf.afterRun && perf.afterScroll, 'a fast run: followed once it pauses: ' + JSON.stringify(perf));
  assert(perf.long < 100 && perf.perCall < 2, 'no long task over 100 ms, under 2 ms a follow: ' + JSON.stringify(perf));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
