// Undo history doesn't keep discarded redo branches alive, and drops its
// oldest checkpoints once their canvases pass the memory budget.
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const t = await launch(null);
  const r = await t.eval(async () => {
    const { Doc, Page, History, HISTORY_BYTES } = await import('./js/model.js');
    const fresh = () => { const d = new Doc(), page = new Page({ source: { type: 'blank' }, width: 612, height: 792 }); d.pages = [page]; return { page, h: new History(d) }; };
    // add / undo / new edit, 1000 times
    let { page, h } = fresh();
    for (let i = 0; i < 1000; i++) {
      h.push();
      page.objects = [{ payload: new Uint8Array(1000), i }];
      h.undo();
      h.push();
      page.objects = [];
    }
    const seen = new Set();
    const visit = (s) => { if (seen.has(s)) return; seen.add(s); for (const x of s.redo || []) visit(x); };
    h.undoStack.forEach(visit);
    h.redoStack.forEach(visit);
    const payloads = [...seen].filter((s) => s.states.some(([, , o]) => o.some((x) => x.payload))).length;
    // big canvases: each edit replaces the page's 256 MB one, so old ones live only in history
    ({ page, h } = fresh());
    const big = () => ({ canvas: { width: 8192, height: 8192 } });
    for (let i = 0; i < 20; i++) {
      h.push();
      page.layers = [big()];
    }
    const kept = h.undoStack.length;
    const undid = h.undo();
    // a single checkpoint over budget is kept so the last edit can be undone
    ({ page, h } = fresh());
    page.layers = [{ canvas: { width: 30000, height: 30000 } }];
    h.push();
    page.layers = [];
    h.push();
    const single = h.undoStack.length;
    // a big canvas held only by the newest checkpoint's rollback redo branch counts too
    ({ page, h } = fresh());
    for (let i = 0; i < 3; i++) h.push(), (page.objects = [{ i }]);
    h.push();
    page.layers = [{ canvas: { width: 8192, height: 8192 } }];
    h.undo();
    h.push();
    const beforeTrim = h.undoStack.length;
    h.trim(100 * 2 ** 20);
    return { payloads, kept, undid, budgetMB: HISTORY_BYTES / 2 ** 20, single, redoTrim: [beforeTrim, h.undoStack.length] };
  });
  assert(r.payloads <= 1, 'discarded redo payloads retained: ' + r.payloads);
  assert(r.kept >= 1 && r.kept * 256 <= r.budgetMB + 256 && r.undid, 'history trimmed to budget: ' + JSON.stringify(r));
  assert(r.single >= 1, 'newest checkpoint kept: ' + JSON.stringify(r));
  assert(r.redoTrim[1] < r.redoTrim[0], 'redo branch canvases count toward the budget: ' + JSON.stringify(r));
  console.log('s26 ok', JSON.stringify(r));
};
