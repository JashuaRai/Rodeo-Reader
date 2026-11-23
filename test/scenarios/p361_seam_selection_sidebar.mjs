// W6 seam: i-edit2's "visibly selected block" rule and edit boxes, with j-nav's navigator rail
// and page sidebar taking width beside the page view (sidebar left, right, hidden, resized).
// The rule's viewport is the page view's: a block whose outline shows only as a sliver at the
// view's edge stays selected; scrolled a little further, so the sliver lies under the rail or
// the sidebar (still inside the window), it is no longer selected. A sidebar change made in
// another window (the shared storage's event: no press, no command here) that leaves the
// outline out of the view drops the selection too. In every layout the edit boxes sit on their
// page's lines.
import { assert, grabPoint } from './lib_blocks.mjs';
import { showPage, boxesOnScreen } from './lib_editboxes.mjs';

const view = (t) => t.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return { L: r.left + v.clientLeft, R: r.left + v.clientLeft + v.clientWidth, l: v.scrollLeft }; });
const sel = (t) => t.eval(() => window.__lsBlocks.selected());

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${msg}`); if (!ok) fails.push(msg); };
  const t = await launch('test/fixtures/clean_mixed.pdf');
  await t.eval(() => window.__ls.setZoom(2.12));
  await t.idle(300);
  await t.tool('text');
  if (!(await t.eval(() => window.__lsSidebar.visible()))) await t.eval(() => window.__ls.run('sidebar.toggle'));
  // two small typed boxes on page 2, one by its right edge, one by its left (a block of the
  // page's own lines can't be scrolled past the view's edge: the page's margins stay in reach)
  await t.tool('addtext');
  for (const [x, y] of [[572, 300], [6, 420]]) {
    await t.click(1, x, y);
    await t.type('Zq');
    await t.key('Escape');
  }
  await t.tool('text');
  const boxes = await showPage(t, 1);
  const objs = boxes.filter((x) => x.obj).sort((p, q) => q.x - p.x);
  assert(objs.length === 2, 'two typed boxes on page 2: ' + JSON.stringify(boxes.filter((x) => x.obj)));
  const grabs = [];
  for (const o of objs) grabs.push(await grabPoint(t, 1, o));
  assert(grabs.every(Boolean), 'their outlines grab them');
  let b = objs[0], grab = grabs[0];
  const use = (side) => ((b = objs[side === 'right' ? 0 : 1]), (grab = grabs[side === 'right' ? 0 : 1]));
  // the box's left and right edge on screen now
  const edges = () => t.eval(([x0, x1, y]) => ({ l: window.__ls.toClient(1, x0, y).x, r: window.__ls.toClient(1, x1, y).x }), [b.x, b.x + b.w, b.y + b.h / 2]);
  // scroll sideways so that the box's `edge` ('l' or 'r') is at client x
  const putEdge = async (edge, x) => {
    const e = await edges();
    await t.eval((d) => (document.getElementById('viewport').scrollLeft += d), e[edge] - x);
    await t.idle(150);
  };
  const select = async (side) => {
    use(side);
    await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[1], false));
    await t.idle(150);
    await t.click(1, grab[0], grab[1]);
    return !!(await sel(t));
  };
  // a sliver of outline at one edge of the view keeps it; under the rail or sidebar, gone
  const slivers = async (tag) => {
    for (const side of ['right', 'left']) {
      check(await select(side), `${tag}: the block selected (${side})`);
      const v = await view(t);
      if (side === 'right') await putEdge('l', v.R - 12);
      else await putEdge('r', v.L + 12);
      let s = await sel(t);
      check(!!s?.shown, `${tag}: a sliver at the view's ${side} edge keeps it: ${JSON.stringify(s)}`);
      if (side === 'right') await putEdge('l', v.R + 30);
      else await putEdge('r', v.L - 30); // (past the handles too, which stand outside the outline: w5-i grab zones)
      s = await sel(t);
      check(!s, `${tag}: past the view's ${side} edge (under the ${side === 'right' ? 'rail' : 'sidebar or tools'}) it goes: ${JSON.stringify(s)}`);
    }
    const ob = await boxesOnScreen(t, 1);
    check(ob.n === ob.boxes && ob.worst < 1.5, `${tag}: the edit boxes on their lines: ${JSON.stringify(ob)}`);
  };
  const invariant = async (tag) => {
    const s = await sel(t);
    check(!s || s.shown, `${tag}: selected only while visibly selected: ${JSON.stringify(s)}`);
  };
  // another window's sidebar change, as the shared storage reports it here
  const fromOther = async (key, value) => {
    await t.eval(([k, v]) => window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: v })), [key, value]);
    await t.idle(300);
  };

  await t.eval(() => window.__ls.run('sidebar.left'));
  await t.idle(200);
  await slivers('sidebar left');
  await t.eval(() => window.__ls.run('sidebar.right'));
  await t.idle(200);
  await slivers('sidebar right');
  await t.eval(() => window.__ls.run('sidebar.hide'));
  await t.idle(200);
  await slivers('sidebar hidden');
  await t.eval(() => window.__ls.run('sidebar.toggle'));
  await t.eval(() => window.__ls.run('sidebar.left'));
  await t.eval(() => window.__ls.setSideWidth(360));
  await t.idle(200);
  await slivers('sidebar left, 360 px');

  // from another window, with the block's outline showing only near the far edge of the view
  for (const [key, value, tag] of [['sideWidth', '520', 'widened'], ['sideSide', 'right', 'moved right'], ['sideHidden', '1', 'hidden'], ['sideHidden', '0', 'shown'], ['sideSide', 'left', 'moved left'], ['sideWidth', '140', 'narrowed']]) {
    for (const side of ['right', 'left']) {
      if (!(await select(side))) { fails.push(`other window ${tag}: could not select`); continue; }
      const v = await view(t);
      if (side === 'right') await putEdge('l', v.R - 12);
      else await putEdge('r', v.L + 12);
      await fromOther(key, value);
      await invariant(`another window: sidebar ${tag}, the outline at the view's ${side} edge`);
      const ob = await boxesOnScreen(t, 1);
      check(ob.n === ob.boxes && ob.worst < 1.5, `another window: sidebar ${tag}: the edit boxes on their lines: ${JSON.stringify(ob)}`);
    }
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p361 ok');
};
