// Header & Footer: Document menu, dialog with tokens and live preview, apply
// to a range on mixed page sizes and a user-rotated page, one undo step,
// update and remove a set, a hand edit keeps the tag, save carries the text.
import { pdftext, py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

const clickMenu = (t, label) => t.app.evaluate(({ Menu, BrowserWindow }, label) => {
  const m = Menu.getApplicationMenu().items.find((x) => x.label === 'Document');
  m.submenu.items.find((i) => i.label === label).click(undefined, BrowserWindow.getAllWindows()[0]);
}, label);
const hfObjs = (t) => t.eval(() => window.__ls.doc.pages.map((p) => p.objects.filter((o) => o.tag?.kind === 'hf').map((o) => ({ text: o.lines[0].runs[0].text, slot: o.tag.slot, set: o.tag.set, x: o.x, y: o.y, w: o.w, h: o.h, rot: o.rot, size: o.style.size }))));
const setField = (t, k, v) => t.eval(([k, v]) => {
  const el = document.querySelector(`#modal-root [data-k="${k}"]`);
  if (el.type === 'checkbox') el.checked = v;
  else el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, [k, v]);

export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/pn_vector.pdf');
  // the menu is there
  let items = null;
  for (let i = 0; i < 40 && !items; i++) {
    items = await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'Document')?.submenu.items.map((i) => i.label));
    if (!items) await t.win.waitForTimeout(100);
  }
  assert(items?.includes('Header & Footer…') && items.includes('Remove Page Numbers…'), 'Document menu: ' + items);

  // page 2 rotated by the user (90), before numbering
  await t.eval(async () => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[1], false); });
  await t.idle();
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle();

  // dialog: tokens go into the focused slot, preview shows on the page
  await clickMenu(t, 'Header & Footer…');
  await t.win.waitForSelector('#modal-root .pn-dialog');
  await setField(t, 'slot.bc', 'Page ');
  await t.eval(() => {
    const el = document.querySelector('#modal-root [data-k="slot.bc"]');
    el.focus();
    el.setSelectionRange(5, 5);
  });
  await t.win.click('#modal-root [data-tok="{page}"]');
  await t.eval(() => {
    const el = document.querySelector('#modal-root [data-k="slot.bc"]');
    el.setSelectionRange(el.value.length, el.value.length);
  });
  await t.eval(() => { const el = document.querySelector('#modal-root [data-k="slot.bc"]'); el.value += ' of '; });
  await t.win.click('#modal-root [data-tok="{total}"]');
  const bc = await t.eval(() => document.querySelector('#modal-root [data-k="slot.bc"]').value);
  assert(bc === 'Page {page} of {total}', 'tokens: ' + bc);
  await setField(t, 'slot.tr', '{file} ADR {page}');
  await setField(t, 'from', '2');
  await setField(t, 'to', '13');
  await setField(t, 'start', '1');
  await setField(t, 'm.bottom', '1'); // clear of the fixture's own numbers
  // preview on page 1 (outside the range: none), then step to page 3
  await setField(t, 'pv', '1');
  await t.eval(() => document.querySelector('#modal-root [data-k="pv"]').dispatchEvent(new Event('change', { bubbles: true })));
  await t.win.waitForTimeout(300); // (no t.idle while a dialog is open: its command is pending)
  const note1 = await t.eval(() => document.querySelector('#modal-root [data-note]').textContent);
  assert(/Not in the range/.test(note1), 'page 1 should be outside the range: ' + note1);
  await t.win.click('#modal-root [data-step="1"]');
  await t.win.click('#modal-root [data-step="1"]');
  await t.win.waitForTimeout(400);
  const pvPage = await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current));
  assert(pvPage === 2, 'stepper did not go to page 3: ' + pvPage);
  // preview ink in the bottom center of page 3's overlay, nothing yet in the model
  const ink = await t.eval(() => {
    const a = window.__ls, p = a.doc.pages[2], v = a.views.get(p), s = v.overlay.width / p.width;
    const d = v.overlay.getContext('2d').getImageData(Math.round(250 * s), Math.round((p.height - 96) * s), Math.round(112 * s), Math.round(30 * s)).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 100) n++;
    return { n, objs: p.objects.length };
  });
  assert(ink.n > 20 && ink.objs === 0, 'no live preview: ' + JSON.stringify(ink));
  const shot = OUT + 'p190_preview.png';
  await t.win.screenshot({ path: shot });
  console.log('preview', ink, shot);
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();

  let objs = await hfObjs(t);
  const counts = objs.map((o) => o.length);
  assert(counts[0] === 0 && counts[13] === 0 && counts.slice(1, 13).every((c) => c === 2), 'range 2-13: ' + counts);
  assert(objs[2].find((o) => o.slot === 'bc').text === 'Page 2 of 12', 'counting from the range start: ' + objs[2][0].text);
  assert(objs[12].find((o) => o.slot === 'tr').text === 'pn_vector ADR 12', 'file token: ' + JSON.stringify(objs[12]));
  // positions: bottom center 1in up, centered on each page's own width (legal p9, landscape p11)
  const sizes = await t.eval(() => window.__ls.doc.pages.map((p) => [p.width, p.height]));
  for (const i of [2, 8, 10]) {
    const o = objs[i].find((o) => o.slot === 'bc'), [W, H] = sizes[i];
    assert(Math.abs(o.x + o.w / 2 - W / 2) < 0.5 && Math.abs(o.y + o.h - (H - 72)) < 0.5 && !o.rot, `page ${i + 1} bottom center: ${JSON.stringify(o)} on ${W}x${H}`);
    const tr = objs[i].find((o) => o.slot === 'tr');
    assert(Math.abs(tr.x + tr.w - (W - 54)) < 0.5 && Math.abs(tr.y - 36) < 0.5, `page ${i + 1} top right: ${JSON.stringify(tr)}`);
  }
  // the rotated page: upright on screen, at the bottom center of what the user sees
  const rot = await t.eval(() => {
    const a = window.__ls, p = a.doc.pages[1], o = p.objects.find((o) => o.tag?.slot === 'bc');
    const c = a.toClient(1, o.x + o.w / 2, o.y + o.h / 2), r = a.views.get(p).el.getBoundingClientRect();
    return { rot: o.rot, cx: c.x - r.left, cy: c.y - r.top, w: r.width, h: r.height, zoom: a.zoom };
  });
  assert(rot.rot === 270 && Math.abs(rot.cx - rot.w / 2) < 2 && Math.abs(rot.h - rot.cy - (72 + 6) * rot.zoom) < 3 * rot.zoom, 'rotated page placement: ' + JSON.stringify(rot));
  await t.shot('p190_applied');

  // one undo step takes it all away, redo brings it back
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await hfObjs(t)).every((o) => !o.length), 'undo left objects');
  await t.eval(() => window.__ls.run('redo'));
  await t.idle();
  assert((await hfObjs(t)).flat().length === 24, 'redo');

  // a hand edit keeps the tag (the editor copies the object)
  await t.eval(async () => {
    const a = window.__ls, p = a.doc.pages[4], o = p.objects.find((o) => o.tag?.slot === 'bc');
    a.features.scrollToPage(p, false);
    await new Promise((r) => setTimeout(r, 200));
    a.features.editTextObject(p, o);
  });
  await t.idle();
  await t.selectText('Page 4 of 12');
  await t.type('Page four');
  await t.eval(() => window.__ls.features.commitText());
  await t.idle();
  objs = await hfObjs(t);
  assert(objs[4].find((o) => o.slot === 'bc')?.text === 'Page four', 'hand edit lost the tag: ' + JSON.stringify(objs[4]));

  // reopen: Update replaces the set (bigger font), Remove takes it away
  await clickMenu(t, 'Header & Footer…');
  await t.win.waitForSelector('#modal-root .pn-dialog');
  const btns = await t.eval(() => [...document.querySelectorAll('#modal-root .modal-actions .btn')].map((b) => b.textContent));
  assert(btns.join() === 'Cancel,Remove,Update', 'buttons: ' + btns);
  const kept = await t.eval(() => document.querySelector('#modal-root [data-k="slot.tr"]').value);
  assert(kept === '{file} ADR {page}', 'settings not kept: ' + kept);
  await setField(t, 'size', '14');
  await setField(t, 'slot.tr', '');
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  objs = await hfObjs(t);
  assert(objs.flat().length === 12 && objs.flat().every((o) => o.size === 14 && o.slot === 'bc'), 'update: ' + JSON.stringify(objs.flat().slice(0, 2)));
  assert(new Set(objs.flat().map((o) => o.set)).size === 1, 'update made a second set');

  // a second set (Bates, odd pages, skip first) next to the first
  const t0 = Date.now();
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { br: '{page}' }, prefix: 'SMITH ADR ', pad: 6, start: 12, from: 1, to: 0, parity: 'odd', skipFirst: true }));
  await t.idle();
  objs = await hfObjs(t);
  const bates = objs.map((l) => l.find((o) => o.slot === 'br')?.text || '');
  assert(bates.join('|') === '||SMITH ADR 000012||SMITH ADR 000013||SMITH ADR 000014||SMITH ADR 000015||SMITH ADR 000016||SMITH ADR 000017|', 'bates odd/skip first: ' + bates.join('|'));
  console.log('second set', Date.now() - t0, 'ms');

  // the dialog now picks the newest set; Remove deletes only it
  await clickMenu(t, 'Header & Footer…');
  await t.win.waitForSelector('#modal-root .pn-dialog');
  const opts = await t.eval(() => [...document.querySelectorAll('#modal-root [data-k="set"] option')].map((o) => o.textContent));
  assert(opts.length === 3, 'set picker: ' + opts);
  await t.eval(() => [...document.querySelectorAll('#modal-root .modal-actions .btn')].find((b) => b.textContent === 'Remove').click());
  await t.idle();
  objs = await hfObjs(t);
  assert(objs.flat().length === 12 && objs.flat().every((o) => o.slot === 'bc'), 'remove took the wrong set: ' + objs.flat().length);

  // save: the numbers are text in the file, where they were placed
  const out = OUT + 'p190.pdf';
  await t.save(out);
  const txt = pdftext(out).split('\f');
  assert(/Page 1 of 12/.test(txt[1]) && /Page 2 of 12/.test(txt[2]) && /Page 12 of 12/.test(txt[12]) && !/of 12/.test(txt[0]), 'saved text');
  const pos = py(`import sys,json,pdfplumber
p=pdfplumber.open(sys.argv[1]).pages
w=[x for x in p[8].extract_words() if x['text']=='Page' and p[8].height-90<x['top']<p[8].height-60]
print(json.dumps([float(p[8].width),float(p[8].height),w[0]['x0'] if w else None,w[0]['bottom'] if w else None]))`, out);
  assert(pos[2] != null && pos[3] > pos[1] - 76 && pos[3] < pos[1] - 70, 'saved position on the legal page: ' + pos);
  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p190 ok');
};
