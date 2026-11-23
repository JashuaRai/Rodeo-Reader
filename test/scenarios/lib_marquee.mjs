// Raw mouse drags for the marquee scenarios (p380 on): trusted events sent through CDP, all at
// once when `steps` leaves gaps, so a drag can be as quick as a flick: the release can lie past
// the last move, or come with no move at all.
export async function mouse(t) {
  const cdp = await t.win.context().newCDPSession(t.win);
  const ev = (type, [x, y], buttons, modifiers = 0) => cdp.send('Input.dispatchMouseEvent', { type, x, y, buttons, modifiers, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' });
  const m = {
    cdp, ev,
    // press at a, a move at each of `steps` (0..1 of the way), release at b: sent together
    drag: (a, b, steps = [0.25, 0.5, 0.75, 1], modifiers = 0) => {
      const at = (k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
      return Promise.all([ev('mouseMoved', a, 0, modifiers), ev('mousePressed', a, 1, modifiers), ...steps.map((k) => ev('mouseMoved', at(k), 1, modifiers)), ev('mouseReleased', b, 0, modifiers)]);
    },
    // a path of client points, the last one the release
    path: (pts) => Promise.all([ev('mouseMoved', pts[0], 0), ev('mousePressed', pts[0], 1), ...pts.slice(1, -1).map((p) => ev('mouseMoved', p, 1)), ev('mouseReleased', pts.at(-1), 0)]),
    client: async (p, x, y) => { const c = await t.eval(([p, x, y]) => window.__ls.toClient(p, x, y), [p, x, y]); return [c.x, c.y]; },
    units: (p, at) => t.eval(([p, x, y]) => { const a = window.__ls; return a.views.get(a.doc.pages[p]).toUnits(x, y); }, [p, ...at]),
    // the rectangle two client points draw on page p, cut to the page (units)
    rect: async (p, a, b) => {
      const u = await m.units(p, a), w = await m.units(p, b), pg = await t.eval((p) => ({ w: window.__ls.doc.pages[p].width, h: window.__ls.doc.pages[p].height }), p);
      const x0 = Math.max(0, Math.min(u.x, w.x)), y0 = Math.max(0, Math.min(u.y, w.y)), x1 = Math.min(pg.w, Math.max(u.x, w.x)), y1 = Math.min(pg.h, Math.max(u.y, w.y));
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    },
    sel: () => t.eval(() => {
      const a = window.__ls, s = a.sel;
      if (!s) return null;
      const ws = s.page.workScale;
      return { page: a.doc.pages.indexOf(s.page), x: s.mask.x / ws, y: s.mask.y / ws, w: s.mask.w / ws, h: s.mask.h / ws, ws, info: !!s.page._infoDone };
    }),
    off: (s, e) => Math.max(Math.abs(s.x - e.x), Math.abs(s.y - e.y), Math.abs(s.x + s.w - e.x - e.w), Math.abs(s.y + s.h - e.y - e.h)),
    // nothing selected, the marquee chosen (or `tool`), the edit history as it was
    fresh: async (tool = 'marquee') => { await t.eval((tool) => { const a = window.__ls; a.run('deselect'); a.setTool(tool); }, tool); await t.win.waitForTimeout(40); },
    zoom: async (z, p = 0) => { await t.eval(([z, p]) => { const a = window.__ls; a.current = a.doc.pages[p]; a.setZoom(z); a.scrollToPage(a.doc.pages[p], false); }, [z, p]); await t.win.waitForTimeout(400); },
    // the release's handlers have run (and the release reads no selection late)
    done: async () => { await t.win.waitForFunction(() => !window.__ls.drag && !window.__ls.pending, null, { polling: 10 }); await t.win.waitForTimeout(40); },
  };
  return m;
}
