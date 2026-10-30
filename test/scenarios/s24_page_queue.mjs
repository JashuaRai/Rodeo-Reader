// Page edits wait for pending edits: rotating (or deleting, reordering,
// inserting pages) while an erase is still filling in gives separate Undo
// steps, and each Undo takes back only its own page edit.
const root = new URL('../..', import.meta.url).pathname;
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const r = await t.eval(async () => {
    const a = window.__ls, page = a.current;
    const { maskFromRect } = await import('./js/raster.js');
    a.applySelection(page, maskFromRect(280, 280, 600, 120));
    // hold the erase's page render until the rotation has been asked for
    const render = page.pdfPage.render.bind(page.pdfPage);
    let release, held;
    const holding = new Promise((r) => (held = r));
    page.pdfPage.render = (...args) => {
      const task = render(...args);
      return { promise: task.promise.then((v) => new Promise((r) => { release = () => r(v); held(); })) };
    };
    const erase = a.eraseSelection();
    await holding;
    const rot = a.commands.rotatePage();
    const del = a.commands.blankPage();
    page.pdfPage.render = render;
    release();
    await Promise.all([erase, rot, del]);
    const before = { layers: page.layers.length, rot: page.userRotation, pages: a.doc.pages.length };
    await a.commands.undo();
    const mid = { layers: page.layers.length, rot: page.userRotation, pages: a.doc.pages.length };
    await a.commands.undo();
    const after = { layers: page.layers.length, rot: page.userRotation, pages: a.doc.pages.length };
    return { before, mid, after };
  });
  const n = r.before.pages - 1;
  assert(r.before.layers === 1 && r.before.rot === 90, 'erase + rotate + blank page landed: ' + JSON.stringify(r));
  assert(r.mid.layers === 1 && r.mid.rot === 90 && r.mid.pages === n, 'first Undo removes only the blank page: ' + JSON.stringify(r));
  assert(r.after.layers === 1 && r.after.rot === 0, 'second Undo removes only the rotation: ' + JSON.stringify(r));

  // delete page 2, drag the blank page's thumbnail before page 1, Insert Pages from a
  // file: all asked for while an edit is still pending
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), root + 'test/fixtures/signature_clean.png');
  const q = await t.eval(async () => {
    const a = window.__ls, page = a.doc.pages[0];
    const { maskFromRect } = await import('./js/raster.js');
    const ids = () => a.doc.pages.map((p) => p.id);
    await a.commands.blankPage(); // pages: 1, 2, blank
    a.current = page;
    await new Promise((r) => setTimeout(r, 800)); // let the views finish rendering
    const start = ids();
    // a pending edit holds the queue; the erase and the page edits line up behind it
    let release;
    const gate = a.mutate(() => new Promise((r) => (release = r)));
    a.applySelection(page, maskFromRect(280, 600, 600, 120));
    const erase = a.eraseSelection();
    a.current = a.doc.pages[1];
    const del = a.commands.deletePage();
    a.current = page;
    // thumbnail drag: drop the blank page onto page 1's thumbnail
    const th = document.querySelectorAll('#thumbs .thumb');
    const dt = new DataTransfer();
    dt.setData('text/x-page', String(a.doc.pages[2].id));
    th[0].dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    const add = a.commands.addPages();
    await new Promise((r) => setTimeout(r, 300)); // Insert Pages has loaded its file
    release();
    await Promise.all([gate, erase, del, add]);
    await a.mutate(() => {});
    const steps = [{ ids: ids(), layers: page.layers.length }];
    for (let i = 0; i < 4; i++) {
      await a.commands.undo();
      steps.push({ ids: ids(), layers: page.layers.length });
    }
    return { start, steps };
  });
  const [s0, s1, s2, s3, s4] = q.steps, n0 = q.start.length;
  assert(s0.ids.length === n0 && s0.layers === 2, 'delete + reorder + insert landed after the erase: ' + JSON.stringify(q));
  assert(s1.ids.length === n0 - 1 && s1.layers === 2, 'Undo 1 removes only the inserted page: ' + JSON.stringify(q));
  assert(s2.ids.length === n0 - 1 && String(s2.ids) !== String(s1.ids) && s2.layers === 2, 'Undo 2 removes only the reorder: ' + JSON.stringify(q));
  assert(String(s3.ids) === String(q.start) && s3.layers === 2, 'Undo 3 brings back the deleted page: ' + JSON.stringify(q));
  assert(s4.layers === 1, 'Undo 4 removes the erase: ' + JSON.stringify(q));
  console.log('s24 ok');
};
