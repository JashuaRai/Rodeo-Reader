// Page edits wait for pending edits: rotating while an erase is still filling
// in gives two Undo steps, and Undo takes back only the rotation.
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
  console.log('s24 ok');
};
