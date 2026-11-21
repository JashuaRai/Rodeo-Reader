// Header & Footer never places a stamp over a form field or a link that paints
// (one with an appearance), nor close
// enough that Save's padded area for it reaches one (Save would flatten it):
// those pages get no stamp there, the dialog says how many and
// why, the preview outlines it in red, and the saved file keeps every
// annotation. A place clear of them stamps every page.
import { py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const annots = (f) => py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);print(json.dumps([len(pg.get('/Annots',[])) for pg in p.pages]))`, f);
// each page's annotations, property by property: subtype, rect, flags, field
// name and value, link target, and whether it has an appearance
const annotProps = (f) => py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1])
def v(x):
  return None if x is None else [round(float(n),2) for n in x] if isinstance(x,pikepdf.Array) and all(isinstance(n,(int,float,pikepdf.Object)) and not isinstance(n,(pikepdf.Dictionary,pikepdf.Array)) for n in x) else str(x)
print(json.dumps([[{k:v(a.get(k)) for k in ['/Subtype','/Rect','/F','/T','/V','/FT','/Ff']}|{'A':str(a.get('/A',{}).get('/URI','')),'AP':'/AP' in a} for a in pg.get('/Annots',[])] for pg in p.pages]))`, f);
const set = (t, k, v) => t.eval(([k, v]) => {
  const el = document.querySelector(`#modal-root [data-k="${k}"]`);
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, [k, v]);

export default async ({ launch, OUT }) => {
  // (pn4_stampgap: a field ending 2.4 pt left of the stamp's layout box, inside what Save flattens against)
  // a link that paints nothing (pn3_annot: no appearance) is never baked by Save: it doesn't block
  {
    const t = await launch('test/fixtures/pn3_annot.pdf');
    const before = annots('test/fixtures/pn3_annot.pdf');
    await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { bc: 'Footer {page}' }, margins: { top: 0.5, bottom: 0.45, left: 0.75, right: 0.75 } }));
    await t.idle();
    const placed = await t.eval(() => window.__ls.doc.pages.map((p) => p.objects.filter((o) => o.tag).length).join());
    const out = OUT + 'p206_pn3_annot_link.pdf';
    await t.save(out);
    assert(placed === '1,1,1' && annots(out).join() === before.join(), `a link that paints nothing blocked a stamp, or was lost: ${placed} ${annots(out)}`);
    const props0 = JSON.stringify(annotProps('test/fixtures/pn3_annot.pdf')), props1 = JSON.stringify(annotProps(out));
    assert(props0 === props1, `pn3_annot: link properties changed:\n${props0}\n${props1}`);
    assert(!t.errors().length, `pn3_annot: console errors: ${t.errors().join('\n')}`);
    await t.close();
  }
  for (const name of ['pn3_widget', 'pn2_linkap', 'pn4_stampgap']) {
    const t = await launch(`test/fixtures/${name}.pdf`);
    const before = annots(`test/fixtures/${name}.pdf`);
    await t.eval(() => window.__ls.run('hf.dialog'));
    await t.win.waitForSelector('#modal-root .pn-dialog');
    for (const k of ['tl', 'tc', 'tr', 'bl', 'br']) await set(t, 'slot.' + k, '');
    await set(t, 'slot.bc', 'Footer {page}');
    await set(t, 'm.bottom', '0.45');
    await t.win.waitForFunction(() => /Not placed on 3 pages/.test(document.querySelector('#modal-root [data-errors]').textContent), null, { timeout: 15000 });
    const msg = await t.eval(() => document.querySelector('#modal-root [data-errors]').textContent);
    assert(/link or form field/.test(msg), `${name}: message: ${msg}`);
    // the preview outlines the stamp that won't be placed in red
    const red = await t.eval(() => {
      const a = window.__ls, p = a.current, v = a.views.get(p), s = v.overlay.width / p.width;
      const d = v.overlay.getContext('2d').getImageData(0, Math.round((p.height - 60) * s), v.overlay.width, Math.round(30 * s)).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] < 90 && d[i + 3] > 150) n++;
      return n;
    });
    assert(red > 10, `${name}: no red outline in the preview`);
    const undo0 = await t.eval(() => window.__ls.history.undoStack.length);
    await t.win.click('#modal-root .modal-actions .btn.primary');
    await t.idle();
    const objs = await t.eval(() => window.__ls.doc.pages.map((p) => p.objects.filter((o) => o.tag).length));
    // (nothing placed: no undo step either)
    const undo1 = await t.eval(() => window.__ls.history.undoStack.length);
    assert(undo1 === undo0, `${name}: an Apply that placed nothing added an undo step (${undo0} -> ${undo1})`);
    const toast = await t.eval(() => document.getElementById('toast').textContent);
    assert(objs.join() === '0,0,0' && /3 pages got no stamp there: it would cover a link or form field/.test(toast), `${name}: stamps placed over annotations: ${objs} ${toast}`);
    // a place clear of them: every page stamped, every annotation kept
    await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { tr: 'Footer {page}' } }));
    await t.idle();
    const out = OUT + `p206_${name}.pdf`;
    await t.save(out);
    const after = annots(out);
    assert((await t.eval(() => window.__ls.doc.pages.map((p) => p.objects.filter((o) => o.tag).length).join())) === '1,1,1', `${name}: top right not stamped`);
    assert(after.join() === before.join() && before.every((n) => n > 0), `${name}: annotations ${before} -> ${after}`);
    const props0 = JSON.stringify(annotProps(`test/fixtures/${name}.pdf`)), props1 = JSON.stringify(annotProps(out));
    assert(props0 === props1, `${name}: annotation properties changed:\n${props0}\n${props1}`);
    assert(!t.errors().length, `${name}: console errors: ${t.errors().join('\n')}`);
    await t.close();
  }
  console.log('p206 ok');
};
