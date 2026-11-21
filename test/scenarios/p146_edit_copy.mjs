// The pdf.js edit copy an export opens is only closed when nobody else is
// using it: a text-box read started just before the export's clean-up still
// finishes, and a render with a page held across the clean-up still works;
// the copy goes once the last user lets go.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const r = await t.eval(async () => {
    const eng = await import('./js/pdfengine.js');
    const pages = window.__ls.doc.pages, pdf = pages[0].source.pdf;
    const out = {};
    // 1. a read of page 2 starts (it has to open the copy and get the page),
    // and the export's clean-up asks for the copy to go right then
    const reading = eng.textOpBoxes(pages[1]);
    eng.dropEditDoc(pdf);
    try {
      out.read = (await reading).length;
    } catch (e) {
      out.read = 'failed: ' + e.message;
    }
    // 2. a page of the copy held across a drop still renders
    if (eng.acquireEdit) {
      const h = await eng.acquireEdit(pages[0]);
      eng.dropEditDoc(pdf);
      out.heldStill = eng.hasEditDoc(pdf);
      try {
        out.render = (await eng.renderRegion(h.p2, { scale: 1, rect: { x: 0, y: 0, w: 50, h: 50 } })).width;
      } catch (e) {
        out.render = 'failed: ' + e.message;
      }
      h.release();
      out.goneAfter = !eng.hasEditDoc(pdf);
    }
    return out;
  });
  console.log(JSON.stringify(r));
  assert(typeof r.read === 'number' && r.read > 0, 'a read during the clean-up failed: ' + JSON.stringify(r));
  assert(r.heldStill === true && r.render === 50 && r.goneAfter === true, 'held copy: ' + JSON.stringify(r));
  assert(!t.errors().length, t.errors().join('\n'));
};
