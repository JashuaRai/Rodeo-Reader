// Header & Footer after save and reopen, through the private marker (Info
// /LassoProHF): positions in the saved page's PDF space (a user-rotated page
// keeps working), no marker on a flattened export, Remove / undo / Update of
// a reopened set. The marker is untrusted: a forged one whose stamp text
// isn't on the page erases nothing (its HTML stays text), a malformed one is
// ignored, and after pages were deleted outside the app stamps are matched
// by content.
import { pdftext, py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const marker = (f) => py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);v=p.docinfo.get('/LassoProHF')
print(json.dumps(json.loads(str(v)) if v is not None else None))`, f);
const openDialog = async (t) => {
  await t.eval(() => window.__ls.run('hf.dialog'));
  await t.win.waitForSelector('#modal-root .pn-dialog');
  await t.win.waitForTimeout(200);
};
const buttons = (t) => t.eval(() => [...document.querySelectorAll('#modal-root .modal-actions .btn')].map((b) => b.textContent).join());
const button = (t, label) => t.eval((l) => [...document.querySelectorAll('#modal-root .modal-actions .btn')].find((b) => b.textContent === l).click(), label);
const layers = (t) => t.eval(() => window.__ls.doc.pages.map((p) => p.layers.length).join(''));

export default async ({ launch, OUT }) => {
  let t = await launch('test/fixtures/pn_vector.pdf');
  // page 2 turned by the user before stamping
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[1], false));
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle();
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { bc: 'Page {page} of {total}' }, margins: { top: 0.5, bottom: 1, left: 0.75, right: 0.75 } }));
  await t.idle();
  const a = OUT + 'p194_a.pdf', flat = OUT + 'p194_flat.pdf';
  await t.save(a);
  await t.save(flat, true);
  await t.close();
  const m = marker(a);
  assert(m?.v === 2 && m.n === 14 && m.items.length === 14 && m.items[2][3] === 'Page 3 of 14' && m.items[2][6] === 10, 'marker: ' + JSON.stringify(m)?.slice(0, 300));
  // PDF space: the bottom-center stamp of a portrait page sits at x = 306, 1 in + half a line up
  assert(Math.abs(m.items[2][4] - 306) < 1 && Math.abs(m.items[2][5] - 78) < 2, 'marker position: ' + JSON.stringify(m.items[2]));
  assert(marker(flat) === null, 'flattened export kept the marker');

  // reopen: the saved set is offered with its settings; Remove erases every stamp, the rotated page's too
  t = await launch(a);
  await t.idle();
  await openDialog(t);
  const st = await t.eval(() => ({ bc: document.querySelector('#modal-root [data-k="slot.bc"]').value, mb: document.querySelector('#modal-root [data-k="m.bottom"]').value, set: document.querySelector('#modal-root [data-k="set"] option')?.textContent }));
  assert(st.bc === 'Page {page} of {total}' && st.mb === '1' && /saved in the file/.test(st.set) && (await buttons(t)) === 'Cancel,Remove,Update', 'reopened dialog: ' + JSON.stringify(st));
  await button(t, 'Remove');
  await t.idle();
  const r1 = await t.eval(() => window.__ls.hfLast);
  console.log('remove after reopen', r1, await layers(t));
  assert(r1.located.found === 14 && r1.located.missing === 0 && r1.erased === 14 && (await layers(t)) === '1'.repeat(14), 'saved stamps not all erased: ' + JSON.stringify(r1));
  await openDialog(t);
  assert((await buttons(t)) === 'Cancel,Apply', 'erased set still offered');
  await button(t, 'Cancel');
  await t.idle();
  const b = OUT + 'p194_b.pdf';
  await t.save(b);
  assert(marker(b) === null, 'marker kept with no set left');
  const txt = pdftext(b);
  assert(!/Page \d+ of 14/.test(txt) && /Page: 3 of 14/.test(txt) && /Doe, Jane/.test(txt) && /Room 12/.test(txt), 'stamps still in the text, or other text lost');
  // undo brings it back; Update erases the old stamps and lays down new ones
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await openDialog(t);
  assert((await buttons(t)) === 'Cancel,Remove,Update', 'undo did not bring the set back');
  await t.eval(() => {
    for (const [k, v] of [['size', '12'], ['start', '101']]) {
      const el = document.querySelector(`#modal-root [data-k="${k}"]`);
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await button(t, 'Update');
  await t.idle();
  const up = await t.eval(() => window.__ls.doc.pages.map((p) => [p.layers.length, p.objects.filter((o) => o.tag?.kind === 'hf').map((o) => o.lines[0].runs[0].text).join()]));
  assert(up.every(([l, o], i) => l === 1 && o === `Page ${101 + i} of 114`), 'update after reopen: ' + JSON.stringify(up.slice(0, 3)));
  const c = OUT + 'p194_c.pdf';
  await t.save(c);
  const mc = marker(c);
  assert(mc.items.length === 14 && mc.items[0][3] === 'Page 101 of 114' && mc.items[0][6] === 12, 'marker after update: ' + JSON.stringify(mc.items[0]));
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  await t.close();

  // a malformed marker (a page index past the end) is ignored as a whole
  const bad = OUT + 'p194_bad.pdf';
  py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);m=json.loads(str(p.docinfo['/LassoProHF']));m['items'][0][0]=99
p.docinfo['/LassoProHF']=pikepdf.String(json.dumps(m));p.save(sys.argv[2]);print('1')`, a, bad);
  t = await launch(bad);
  await t.idle();
  await openDialog(t);
  assert((await buttons(t)) === 'Cancel,Apply', 'malformed marker was trusted');
  await button(t, 'Cancel');
  await t.close();

  // the first page deleted outside the app: the other 13 stamps are found by content
  const cut = OUT + 'p194_cut.pdf';
  py(`import sys,pikepdf
p=pikepdf.open(sys.argv[1]);del p.pages[0];p.save(sys.argv[2]);print('1')`, a, cut);
  t = await launch(cut);
  await t.idle();
  await openDialog(t);
  await button(t, 'Remove');
  await t.idle();
  const r2 = await t.eval(() => window.__ls.hfLast);
  console.log('by content', r2.located);
  assert(r2.located.found === 13 && r2.located.missing === 1 && r2.erased === 13, 'content matching: ' + JSON.stringify(r2));
  const toast = await t.eval(() => document.getElementById('toast').textContent);
  assert(/1 of 14 saved stamps no longer match/.test(toast), 'toast: ' + toast);
  await t.close();

  // forged: the marker says "Page N of 3" where the page shows "ID 987"
  t = await launch('test/fixtures/pn_forged.pdf');
  await t.idle();
  await openDialog(t);
  const dom = await t.eval(() => ({ bold: !!document.querySelector('#modal-root .pn-dialog b'), bc: document.querySelector('#modal-root [data-k="slot.bc"]').value }));
  assert(!dom.bold && dom.bc === '<b>Page</b> {page} of {total}', 'marker strings reached HTML: ' + JSON.stringify(dom));
  await button(t, 'Remove');
  await t.idle();
  const r3 = await t.eval(() => window.__ls.hfLast);
  assert(r3.located.found === 0 && r3.located.missing === 3 && (await layers(t)) === '000', 'forged marker erased something: ' + JSON.stringify(r3));
  const forged = OUT + 'p194_forged.pdf';
  await t.save(forged);
  const ft = pdftext(forged).split('\f');
  assert([0, 1, 2].every((i) => /ID 987/.test(ft[i]) && /Body text/.test(ft[i])), 'forged: page text lost');
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p194 ok');
};
