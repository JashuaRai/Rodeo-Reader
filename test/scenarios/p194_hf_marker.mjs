// Header & Footer after save and reopen: the saved file carries a private
// marker (Info /LassoProHF) so the dialog finds the set again; Remove erases
// that page text, Update erases it and lays down the new numbers, each one
// undo step. A save with no set left drops the marker.
import { pdftext, py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const marker = (f) => py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);v=p.docinfo.get('/LassoProHF')
print(json.dumps(json.loads(str(v)) if v is not None else None))`, f);
const openDialog = async (t) => {
  await t.eval(() => window.__ls.run('hf.dialog'));
  await t.win.waitForSelector('#modal-root .pn-dialog');
};
const button = (t, label) => t.eval((l) => [...document.querySelectorAll('#modal-root .modal-actions .btn')].find((b) => b.textContent === l).click(), label);
// dark pixels of page i's composite in a unit rect
const ink = (t, i, [x, y, w, h]) => t.eval(async ([i, x, y, w, h]) => {
  const { areaRegion } = await import('./js/render.js');
  const c = await areaRegion(window.__ls.doc.pages[i], { x, y, w, h }, 3);
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let k = 0; k < d.length; k += 4) if (d[k] + d[k + 1] + d[k + 2] < 330) n++;
  return n;
}, [i, x, y, w, h]);

export default async ({ launch, OUT }) => {
  let t = await launch('test/fixtures/pn_vector.pdf');
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { bc: 'Page {page} of {total}' }, margins: { top: 0.5, bottom: 1, left: 0.75, right: 0.75 } }));
  await t.idle();
  const box = await t.eval(() => { const o = window.__ls.doc.pages[2].objects[0]; return [o.x - 2, o.y - 2, o.w + 4, o.h + 4]; });
  const a = OUT + 'p194_a.pdf';
  await t.save(a);
  await t.close();
  const m = marker(a);
  assert(m?.v === 1 && m.n === 14 && m.items.length === 14 && Object.values(m.sets)[0].slots.bc === 'Page {page} of {total}', 'marker: ' + JSON.stringify(m)?.slice(0, 300));
  assert(m.items[2][3] === 'Page 3 of 14', 'marker item: ' + JSON.stringify(m.items[2]));

  // reopen: the dialog edits the saved set, with its settings
  t = await launch(a);
  await t.idle();
  const saved = await t.eval(() => window.__ls.doc.pages.map((p) => (p._hfSaved || []).length));
  assert(saved.every((n) => n === 1), 'saved entries: ' + saved);
  const ink0 = await ink(t, 2, box);
  await openDialog(t);
  const st = await t.eval(() => ({ bc: document.querySelector('#modal-root [data-k="slot.bc"]').value, mb: document.querySelector('#modal-root [data-k="m.bottom"]').value, btns: [...document.querySelectorAll('#modal-root .modal-actions .btn')].map((b) => b.textContent).join() }));
  assert(st.bc === 'Page {page} of {total}' && st.mb === '1' && st.btns === 'Cancel,Remove,Update', 'reopened dialog: ' + JSON.stringify(st));
  await button(t, 'Remove');
  await t.idle();
  const ink1 = await ink(t, 2, box);
  const layers = await t.eval(() => window.__ls.doc.pages.map((p) => p.layers.length));
  console.log('ink at the saved number', ink0, '->', ink1, 'patches', layers.join(''));
  assert(ink0 > 50 && ink1 < 3 && layers.every((n) => n === 1), 'saved numbers not erased');
  // the dialog no longer offers the erased set
  await openDialog(t);
  assert((await t.eval(() => [...document.querySelectorAll('#modal-root .modal-actions .btn')].map((b) => b.textContent).join())) === 'Cancel,Apply', 'erased set still offered');
  await button(t, 'Cancel');
  await t.idle();
  const b = OUT + 'p194_b.pdf';
  await t.save(b);
  assert(marker(b) === null, 'marker kept with no set left');
  const txt = pdftext(b);
  assert(!/Page \d+ of 14/.test(txt) && /Page: 3 of 14/.test(txt) && /Room 12/.test(txt), 'saved numbers still in the text, or other text lost');
  // undo brings the saved set back (and the dialog offers it again)
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await openDialog(t);
  assert((await t.eval(() => [...document.querySelectorAll('#modal-root .modal-actions .btn')].map((b) => b.textContent).join())) === 'Cancel,Remove,Update', 'undo did not bring the set back');
  // Update: the old page text goes, new numbers (bigger, from 101) come
  await t.eval(() => {
    for (const [k, v] of [['size', '12'], ['start', '101']]) {
      const el = document.querySelector(`#modal-root [data-k="${k}"]`);
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await button(t, 'Update');
  await t.idle();
  const up = await t.eval(() => window.__ls.doc.pages.map((p) => [p.layers.length, p.objects.filter((o) => o.tag?.kind === 'hf').map((o) => o.lines[0].runs[0].text).join(), p.objects.map((o) => o.kind).join()]));
  assert(up.every(([l, o], i) => l === 1 && o === `Page ${101 + i} of 114`), 'update after reopen: ' + JSON.stringify(up.slice(0, 3)));
  const c = OUT + 'p194_c.pdf';
  await t.save(c);
  const mc = marker(c);
  assert(mc.items.length === 14 && mc.items[0][3] === 'Page 101 of 114' && new Set(mc.items.map((x) => x[2])).size === 1, 'marker after update: ' + JSON.stringify(mc.items[0]));
  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p194 ok');
};
