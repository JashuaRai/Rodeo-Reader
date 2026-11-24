// End to end: lassoed pieces leave their background behind (navy box, yellow box).
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/clean_mixed.pdf');
  const count = (rect, kind) => t.eval(async ([r, kind]) => {
    const { workRegion } = await import('./js/render.js');
    const p = window.__ls.doc.pages[0], s = p.workScale;
    const c = await workRegion(p, { x: Math.round(r[0] * s), y: Math.round(r[1] * s), w: Math.round(r[2] * s), h: Math.round(r[3] * s) }, { objects: true });
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [R, G, B] = [d[i], d[i + 1], d[i + 2]];
      if (kind === 'navy' && B > 60 && R < 70 && G < 80 && B > R + 30) n++;
      if (kind === 'yellow' && R > 225 && G > 215 && B < 205 && R - B > 40) n++;
      if (kind === 'dark' && R < 90 && G < 90 && B < 90) n++;
    }
    return n / (d.length / 4);
  }, [rect, kind]);
  const objs = () => t.eval(() => window.__ls.doc.pages[0].objects.map((o) => ({ kind: o.kind, knock: !!o.knock, x: o.x, y: o.y, w: o.w, h: o.h })));
  await t.tool('marquee');
  // white text inside the navy NOTICE box -> drop on white paper below the table
  await t.drag(0, [[78, 363], [450, 389]]);
  await t.dragTo(0, [200, 376], 0, [300, 660]);
  let o = (await objs()).at(-1);
  console.log('navy piece', o);
  assert(o.kind === 'text', 'the printed words came along as text (p440), the box stays'); // (before: as a picture without its background)
  const navyLeft = await count([o.x, o.y, o.w, o.h], 'navy');
  console.log('navy left around moved white text:', navyLeft.toFixed(4));
  assert(navyLeft < 0.01, 'navy box color came along: ' + navyLeft);
  await t.shot('s13a_navy_moved');
  // dark text inside the yellow box, its line cut (so it is a picture) -> drop onto the navy box
  await t.drag(0, [[100, 413], [425, 440]]);
  await t.dragTo(0, [200, 427], 0, [300, 376]);
  o = (await objs()).at(-1);
  console.log('yellow piece', o);
  assert(o.knock, 'background removal applied to the yellow piece');
  const yellowLeft = await count([o.x, o.y, o.w, o.h], 'yellow');
  const dark = await count([o.x, o.y, o.w, o.h], 'dark');
  console.log('yellow left:', yellowLeft.toFixed(4), 'dark text present:', dark.toFixed(4));
  assert(yellowLeft < 0.01, 'yellow box color came along: ' + yellowLeft);
  assert(dark > 0.02, 'the text itself is missing');
  await t.shot('s13b_yellow_on_navy');
  // unticking brings the original pixels (and their background) back
  await t.eval(() => document.querySelector('[data-pcmd=objKnockout]').click());
  await t.idle();
  const yellowBack = await count([o.x, o.y, o.w, o.h], 'yellow');
  console.log('after unticking, yellow:', yellowBack.toFixed(3));
  assert(yellowBack > 0.3, 'untick did not restore the original piece');
  // two quick clicks end where the checkbox ends (off -> on -> off)
  await t.eval(() => { const b = document.querySelector('[data-pcmd=objKnockout]'); b.click(); b.click(); });
  await t.idle(400);
  const st = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.at(-1); return { knock: !!o.knock, orig: o.canvas === o.orig, box: document.querySelector('[data-pcmd=objKnockout]').checked }; });
  console.log('after double click', st);
  assert(!st.knock && st.orig && !st.box, 'rapid toggles left the wrong state');
  // ⌘C of a selection puts a transparent-background copy on the clipboard
  await t.drag(0, [[68, 459], [548, 479]]); // red OVERDUE line on white paper
  await t.key('Meta+c');
  const corner = await t.eval(() => { const c = window.__ls.clip.canvas; return c.getContext('2d').getImageData(2, 2, 1, 1).data[3]; });
  assert(corner === 0, 'copied piece still has its background (corner alpha ' + corner + ')');
  // image pages: a photo keeps its pixels, a scanned document still loses its paper
  const root = new URL('../..', import.meta.url).pathname;
  const openTab = async (f) => {
    const n = await t.eval(() => window.__ls.tabs.length);
    await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), root + f);
    await t.win.waitForFunction((n) => window.__ls.tabs.length === n + 1 && document.querySelector('.page canvas.base')?.width > 10, n, { timeout: 30000 });
    await t.idle(500);
  };
  await openTab('test/fixtures/photo_sign.jpg');
  await t.tool('marquee');
  await t.drag(0, [[380, 520], [1170, 960]]); // the sign with sky and trees around it
  await t.dragTo(0, [775, 740], 0, [900, 1200]);
  o = (await objs()).at(-1);
  console.log('photo piece knock:', o.knock);
  assert(!o.knock, 'photo region lost its background');
  // the same photo placed in a PDF
  await openTab('test/fixtures/photo_in.pdf');
  const pz = await t.eval(() => ({ w: window.__ls.doc.pages[0].width, h: window.__ls.doc.pages[0].height }));
  const k = pz.w / 2400;
  await t.tool('marquee');
  await t.drag(0, [[380 * k, 520 * k], [1170 * k, 960 * k]]);
  await t.dragTo(0, [775 * k, 740 * k], 0, [900 * k, 1200 * k]);
  o = (await objs()).at(-1);
  console.log('photo-in-PDF piece knock:', o.knock);
  assert(!o.knock, 'photo inside a PDF lost its background');
  await openTab('test/fixtures/scanned_page.jpg');
  const sz = await t.eval(() => ({ w: window.__ls.doc.pages[0].width, h: window.__ls.doc.pages[0].height }));
  await t.tool('lasso');
  await t.lassoRect(0, sz.w * 0.1, sz.h * 0.1, sz.w * 0.5, sz.h * 0.08);
  await t.dragTo(0, [sz.w * 0.3, sz.h * 0.14], 0, [sz.w * 0.4, sz.h * 0.5]);
  o = (await objs()).at(-1);
  console.log('scanned-page piece knock:', o.knock);
  assert(o.knock, 'scanned page piece kept its paper');
  await t.shot('s13c_scan_piece');
  const errs = t.errors();
  assert(!errs.some((l) => /pageerror/.test(l)), 'page errors: ' + errs.join('\n'));
  console.log('s13 ok');
};
