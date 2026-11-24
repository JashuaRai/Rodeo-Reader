// The moving box's lines (guides.js edgeLines), for the W5-I scenarios. Not a scenario itself.
import { assert } from './lib_blocks.mjs';

export const linesNow = (t) => t.eval(() => window.__lsGuides.shown());
// the lines drawn as snapped (an edge or a centre on a candidate)
export const snappedLines = async (t) => (await linesNow(t)).filter((l) => l.snapped);

// One moment of a drag that moves a box (moveDrag): exactly four edge lines, each within half a
// screen pixel of the box's edge on screen as the last frame placed it, spanning the whole view;
// a line is stronger exactly when its edge sits on a candidate of the page under the pointer
// (none with Control or over no page), and a centre line shows exactly when the centre does and neither edge of that axis.
// src: the dragged thing's page (its box's page while the pointer is over none).
export async function checkEdges(t, what, src, { ctrl = false } = {}) {
  const s = await t.eval((src) => {
    const a = window.__ls, L = window.__lsDragMove.last(), g = window.__lsGuides, vp = document.getElementById('viewport'), r = vp.getBoundingClientRect();
    if (!L) return null;
    const i = L.page < 0 ? src : L.page, p = a.doc.pages[i], R = L.rect, q = [a.toClient(i, R.x, R.y), a.toClient(i, R.x + R.w, R.y + R.h)];
    const c = L.page < 0 ? null : g.candidates();
    const on = (arr, v) => arr.some((x) => Math.abs(x - v) < 0.02);
    return {
      base: c && c.ys.map((y) => { const q = a.toClient(i, 0, y); return (p.userRotation || 0) % 180 ? q.x : q.y; }),
      page: L.page, locked: L.locked, rect: L.rect, turned: (p.userRotation || 0) % 180 !== 0, lines: g.shown(), candPage: c ? c.page : null,
      a: q[0], b: q[1], view: { left: r.left + vp.clientLeft, top: r.top + vp.clientTop, right: r.left + vp.clientLeft + vp.clientWidth, bottom: r.top + vp.clientTop + vp.clientHeight },
      meets: c && { l: on(c.xs, R.x), cx: on(c.xs, R.x + R.w / 2), r: on(c.xs, R.x + R.w), t: on(c.ys, R.y), cy: on(c.ys, R.y + R.h / 2), b: on(c.ys, R.y + R.h) },
    };
  }, src);
  assert(s, `${what}: no frame yet`);
  const edges = s.lines.filter((l) => ['l', 'r', 't', 'b'].includes(l.side)), centres = s.lines.filter((l) => !['l', 'r', 't', 'b', 'base'].includes(l.side));
  assert(edges.length === 4 && new Set(edges.map((l) => l.side)).size === 4, `${what}: ${edges.length} edge lines: ${JSON.stringify(edges.map((l) => l.side))}`);
  const X = s.turned ? ['y', 'x'] : ['x', 'y'];
  const want = { l: s.a[X[0]], r: s.b[X[0]], t: s.a[X[1]], b: s.b[X[1]] };
  want.cx = (want.l + want.r) / 2;
  want.cy = (want.t + want.b) / 2;
  // (the axis Shift holds doesn't snap; a centre line only when no edge of its axis sits on something)
  const held = (k) => (s.locked === 'x' && ['l', 'r', 'cx'].includes(k)) || (s.locked === 'y' && ['t', 'b', 'cy'].includes(k));
  const sits = (k) => !!s.meets?.[k] && !ctrl && !held(k) && !(k === 'cx' && (s.meets.l || s.meets.r)) && !(k === 'cy' && (s.meets.t || s.meets.b));
  for (const l of s.lines) {
    const upright = (['l', 'r', 'cx'].includes(l.side)) !== s.turned;
    assert(l.vertical === upright, `${what}: line ${l.side} lies the wrong way`);
    // (a text's baseline that sits on a candidate has its own line there)
    if (l.side === 'base') assert(l.snapped && !ctrl && s.locked !== 'y' && s.base?.some((y) => Math.abs(y - l.at) <= 0.501), `${what}: the baseline's line at ${l.at}`);
    else assert(Math.abs(l.at - want[l.side]) <= 0.501, `${what}: line ${l.side} at ${l.at}, the box's at ${want[l.side]}`);
    const [from, to] = l.vertical ? [s.view.top, s.view.bottom] : [s.view.left, s.view.right];
    assert(Math.abs(l.from - from) < 1 && Math.abs(l.to - to) < 1, `${what}: line ${l.side} spans ${l.from}..${l.to}, the view ${from}..${to}`);
    if (l.side === 'base') continue;
    const m = sits(l.side);
    assert(l.snapped === m, `${what}: line ${l.side} ${l.snapped ? 'stronger' : 'light'}, its edge ${m ? 'sits' : "doesn't sit"} on a candidate`);
  }
  for (const k of ['cx', 'cy']) assert(centres.some((l) => l.side === k) === sits(k), `${what}: centre line ${k}: ${centres.some((l) => l.side === k)}`);
  if (s.page >= 0 && s.candPage != null) assert(s.candPage === s.page, `${what}: candidates of page ${s.candPage + 1}, the pointer over ${s.page + 1}`);
  return s;
}
export async function noLines(t, what) {
  const n = await t.eval(() => [document.querySelectorAll('.guides-layer').length, window.__lsGuides.shown().length]);
  assert(!n[0] && !n[1], `${what}: lines left: ${n}`);
}
