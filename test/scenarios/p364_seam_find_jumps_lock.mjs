// W6 seam: k-ocr's Find (its selection's identity, highlights, the reveal) with j-nav's jumps,
// page boxes and sideways lock. post_hyphens.pdf: page 1 vector (plain), pages 2 and 3
// recognized (painted over a scan, a scan), at 260% (pages wider than the view), the lock on
// and off. Find Next through every hit of `the`, then Previous back:
// - the selection is the next (previous) hit in list order, and it is the one revealed: its
//   highlight's centre inside the page view (j-nav: Find's reveal keeps its sideways reveal);
// - the current page is the hit's page and the three page boxes (title bar, status bar,
//   navigator) all show it;
// - a small wheel afterwards scrolls only down, locked; the selection stays;
// - a jump elsewhere (the navigator's page box, Enter) keeps the selection, and Find Next then
//   goes on from it.
import { recognize } from './lib_session_saved.mjs';

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { if (!ok) console.log('BAD  ' + msg), fails.push(msg); };
  const t = await launch('test/fixtures/post_hyphens.pdf');
  const n = await recognize(t, [1, 2]);
  check(n === 2, 'pages 2 and 3 recognized: ' + n);
  await t.eval(() => window.__ls.setZoom(2.6));
  await t.idle(300);
  const cur = () => t.eval(() => window.__ls.search.state().cur);
  const look = () => t.eval(() => {
    const a = window.__ls, s = a.search.state(), c = s.cur, vp = document.getElementById('viewport'), r = vp.getBoundingClientRect();
    const q = c && a.search.quads(c.page);
    // (the selected hit's index on its page: its order among the page's hits)
    const before = s.pages.filter(([p]) => p < c.page).reduce((x, [, m]) => x + m, 0);
    const quad = q?.[c.k - 1 - before]?.[0]; // (k counts from 1)
    const ctr = quad && a.toClient(c.page, (quad[0] + quad[4]) / 2, (quad[1] + quad[5]) / 2);
    const inView = !!ctr && ctr.x >= r.left && ctr.x < r.left + vp.clientWidth && ctr.y >= r.top && ctr.y < r.top + vp.clientHeight;
    return {
      cur: c, total: s.total, current: a.doc.pages.indexOf(a.current), inView, ctr, l: vp.scrollLeft, t: vp.scrollTop,
      boxes: ['tb-page-box', 'page-box', 'nav-page-box'].map((id) => document.getElementById(id)?.value ?? null),
    };
  });
  for (const lock of [true, false]) {
    const tag = lock ? 'locked' : 'unlocked';
    await t.eval((on) => window.__lsNav.setLock(on, false), lock);
    await t.eval(() => window.__ls.goToPage(1));
    await t.idle(200);
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', 'the');
    await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.query === 'the' && s.done && s.last.done; }, null, { timeout: 30000, polling: 50 });
    await t.idle(300);
    const total = (await look()).total;
    check(total >= 6, `${tag}: hits of 'the' on all three pages: ${JSON.stringify((await look()))}`);
    const pages = await t.eval(() => window.__ls.search.state().pages);
    check(pages.length === 3, `${tag}: hits on the three pages: ${JSON.stringify(pages)}`);
    let across = 0;
    let prevK = (await cur())?.k ?? 0;
    const stepAndCheck = async (dir, what) => {
      // (the view first at its far right, so the hit, on the left of its page, has to be brought in across)
      const far = await t.eval(() => { const v = document.getElementById('viewport'); v.scrollLeft = v.scrollWidth; return v.scrollLeft; });
      await t.idle(100);
      if (!(far > 200)) fails.push(`${tag} ${what}: no sideways range (${far})`);
      await t.eval((d) => window.__ls.run(d > 0 ? 'search.next' : 'search.prev'), dir);
      await t.idle(250);
      const s = await look();
      const want = ((prevK - 1 + dir) % total + total) % total + 1; // (1 .. total)
      check(s.cur && s.cur.k === want, `${tag} ${what}: the selection is hit ${want}: ${JSON.stringify(s.cur)}`);
      if (s.ctr && s.ctr.x + s.l - far < 100 && s.l >= far) fails.push(`${tag} ${what}: the view did not move across: ${JSON.stringify([far, s.l, s.ctr])}`);
      if (s.l < far) across++;
      check(s.inView, `${tag} ${what}: hit ${s.cur?.k} revealed in the page view: ${JSON.stringify(s)}`);
      check(s.current === s.cur?.page, `${tag} ${what}: the current page is the hit's: ${s.current} vs ${s.cur?.page}`);
      check(s.boxes.every((b) => b === String(s.cur.page + 1)), `${tag} ${what}: the page boxes show page ${s.cur.page + 1}: ${JSON.stringify(s.boxes)}`);
      prevK = s.cur?.k ?? prevK;
      return s;
    };
    for (let i = 0; i < total; i++) {
      const s = await stepAndCheck(1, `Next ${i + 1}`);
      // a small wheel down over the view: down only when locked; the selection stays
      const c = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await t.win.mouse.move(c.x, c.y);
      await t.win.mouse.wheel(lock ? 60 : 0, 30);
      await t.win.waitForTimeout(150);
      const w = await look();
      if (lock) check(w.l === s.l, `${tag} Next ${i + 1}: the wheel keeps the reveal's sideways place: ${s.l} -> ${w.l}`);
      check(w.cur?.k === s.cur?.k, `${tag} Next ${i + 1}: the selection stays through the wheel`);
    }
    for (let i = 0; i < total; i++) await stepAndCheck(-1, `Previous ${i + 1}`);
    // a jump with the navigator's page box: the selection stays; Next goes on from it
    const s0 = await look();
    const to = s0.cur.page === 0 ? 3 : 1;
    await t.eval((to) => { const b = document.getElementById('nav-page-box'); b.focus(); b.value = String(to); b.dispatchEvent(new Event('input', { bubbles: true })); }, to);
    await t.win.keyboard.press('Enter');
    await t.idle(300);
    const s1 = await look();
    check(s1.current === to - 1 && s1.boxes.every((b) => b === String(to)), `${tag}: the navigator's jump to page ${to}: ${JSON.stringify(s1)}`);
    check(s1.cur?.k === s0.cur?.k && s1.cur?.page === s0.cur?.page && s1.cur?.s === s0.cur?.s, `${tag}: the jump keeps Find's selection: ${JSON.stringify([s0.cur, s1.cur])}`);
    await t.eval(() => document.getElementById('viewport').focus());
    await stepAndCheck(1, 'Next after the jump');
    console.log(`${tag}: ${across} reveals moved the view across`);
    check(across > 0, `${tag}: no reveal moved the view across`);
    await t.eval(() => window.__ls.run('search.close'));
    await t.idle(200);
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p364 ok');
};
