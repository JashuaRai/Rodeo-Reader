// What rest lets go of comes back exactly as it was (perf/cpu-ram): the file's bytes (kept by
// pdf.js's worker alone) are the file's, also once it has been
// scrolled and saved over (protected files: p287); a page let go of at rest zooms to the same pixels; a page with
// layers and without shows the same pixels as ever; a hidden tab comes back as it was; a text
// edit opens after its document's edit copy closed, and Save has it.
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync } from 'node:fs';
import { makeScans } from '../gen/make_scans.mjs';
import { makeBig } from '../gen/make_big.mjs';
import { pdftext } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const sha = (b) => createHash('sha256').update(b).digest('hex');
export default async ({ launch, OUT }) => {
  const scan = await makeScans(TMP + 'scan60.pdf', 60), big = await makeBig(TMP + 'big60.pdf', 60);
  const t = await launch(undefined, { dpr: 2 });
  const open = async (f) => {
    await t.eval((p) => window.__ls.openPath(p), f);
    await t.win.waitForFunction((n) => window.__ls.doc?.path === n && window.__ls.views.get(window.__ls.current)?.paintedAt && window.__ls.current._infoDone, f, { polling: 50, timeout: 60000 });
    await t.idle(200);
  };
  // the bytes asked for, hashed in the page
  const bytesSha = () => t.eval(async () => {
    const { sourceBytes } = await import('./js/pdfengine.js'), src = window.__ls.doc.sources[0], own = !!src.bytes;
    const h = await crypto.subtle.digest('SHA-256', await sourceBytes(src));
    return { own, hex: [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('') };
  });
  const look = (i) => t.eval(async (i) => {
    const a = window.__ls, v = a.views.get(a.doc.pages[i]), c = document.createElement('canvas');
    c.width = v.base.width;
    c.height = v.base.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(v.base, 0, 0);
    const h = await crypto.subtle.digest('SHA-256', g.getImageData(0, 0, c.width, c.height).data);
    return c.width + 'x' + c.height + ' ' + [...new Uint8Array(h).slice(0, 8)].join(',');
  }, i);
  const painted = (i) => t.win.waitForFunction((i) => { const a = window.__ls, v = a.views.get(a.doc.pages[i]); return v.paintedAt && Math.abs(v.renderedScale - v.displayScale()) < 1e-4 && a.quiet(); }, i, { polling: 50, timeout: 30000 });

  // 1. the file's bytes
  for (const f of [scan, big]) {
    await open(f);
    for (const n of [30, 60, 1]) (await t.eval((n) => window.__ls.goToPage(n), n), await t.idle(300));
    const got = await bytesSha();
    assert(!got.own, 'the app keeps a copy of the file');
    assert(got.hex === sha(readFileSync(f)), 'the bytes asked for are not the file: ' + f);
  }
  // saved over: the document still has what it was opened from
  const over = TMP + 'p404_over.pdf';
  copyFileSync(big, over);
  await open(over);
  await t.save(over);
  assert(sha(readFileSync(over)) !== sha(readFileSync(big)), 'the save wrote nothing');
  assert((await bytesSha()).hex === sha(readFileSync(big)), 'the source changed with a save over the file');
  await t.save(over);
  assert(pdftext(over).includes('Synthetic page 1'), 'a second save over the file lost its text');
  await t.eval(() => window.__ls.features.runCommand('closeTab'));
  await t.idle(300);

  // 2. let go at rest, then zoomed: the same pixels as a fresh view of that zoom
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(200);
  await t.eval(() => window.__ls.goToPage(5));
  await painted(4);
  const a0 = await look(4), z = await t.eval(() => window.__ls.zoom);
  const held = () => t.eval(async () => { const { pageHeld } = await import('./js/pdfengine.js'); return window.__ls.doc.pages.filter((p) => pageHeld(p.pdfPage)).length; });
  assert((await held()) > 0, 'the shown pages are not held');
  const onlyHeld = async (none) => {
    for (let i = 0; ; i++) {
      const n = await t.eval(async (none) => { const { pageHeld } = await import('./js/pdfengine.js'), a = window.__ls; return a.doc.pages.filter((p) => pageHeld(p.pdfPage) && (none || p !== a.current)).length; }, none);
      if (!n) return;
      if (i > 80) throw new Error(`${n} pages still held`);
      await t.win.waitForTimeout(500);
    }
  };
  await onlyHeld(false); // (in front: the current page keeps its own)
  assert((await held()) === 1, 'the current page was let go in front: ' + JSON.stringify(await t.eval(() => ({ focus: document.hasFocus(), hidden: document.hidden, cur: window.__ls.doc.pages.indexOf(window.__ls.current) }))));
  // (drawn again from that picture)
  await t.eval((z) => window.__ls.setZoom(z * 1.2), z);
  await painted(4);
  await t.eval((z) => window.__ls.setZoom(z), z);
  await painted(4);
  assert((await look(4)) === a0, 'the picture from a held decode differs');
  await onlyHeld(false);
  await t.eval(() => { document.hasFocus = () => false; window.dispatchEvent(new Event('blur')); });
  await onlyHeld(true);
  await t.eval(() => { delete document.hasFocus; });
  assert((await look(4)) === a0, 'the picture changed at rest');
  await t.eval((z) => window.__ls.setZoom(z * 1.3), z);
  await painted(4);
  const z1 = await look(4);
  assert(z1 !== a0 && (await held()) > 0, 'a zoom after rest did not render');
  await t.eval((z) => window.__ls.setZoom(z), z);
  await painted(4);
  assert((await look(4)) === a0, 'the picture after rest and a zoom differs');

  // 3. a layer comes and goes: base and pristine
  const one = () => t.eval(() => { const a = window.__ls, v = a.views.get(a.doc.pages[4]); return v.base === v.pristine && document.querySelectorAll('.page canvas.base').length >= 1 && v.inner.querySelectorAll('canvas.base').length === 1; });
  assert(await one(), 'an unedited page keeps two bitmaps');
  await t.eval(async () => {
    const a = window.__ls, r = await import('./js/raster.js'), p = a.doc.pages[4], s = p.workScale;
    a.setSelection(p, r.maskFromRect(100 * s, 60 * s, 200 * s, 120 * s));
    a.run('delete');
    await a.mutate(() => {});
  });
  await t.idle(500);
  const erased = await look(4);
  assert(erased !== a0 && !(await one()), 'the erase does not show');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  assert((await look(4)) === a0 && (await one()), 'undo does not bring the page back');
  await t.eval(() => window.__ls.run('redo'));
  await t.idle(300);
  assert((await look(4)) === erased, 'redo differs');
  // 4. a hidden tab comes back as it was
  await t.eval(() => window.__ls.showTab(1));
  await t.idle(500);
  await t.eval(() => window.__ls.showTab(0));
  await painted(4);
  const back = await t.eval(() => ({ cur: window.__ls.doc.pages.indexOf(window.__ls.current), layers: window.__ls.doc.pages[4].layers.length }));
  assert(back.cur === 4 && back.layers > 0 && (await look(4)) === erased, 'the hidden tab came back differently: ' + JSON.stringify(back));

  // 5. the edit copy closes, a text edit opens it again, Save has the edit
  await t.eval(() => window.__ls.showTab(1));
  await t.eval(() => window.__ls.goToPage(1));
  await t.idle(300);
  const copyOpen = () => t.eval(async () => (await import('./js/pdfengine.js')).hasEditDoc(window.__ls.doc.sources[0].pdf));
  const editText = async (text) => {
    await t.tool('text');
    const p = await t.pt(0, 120, 704 - 3 * 14.5 + 3);
    await t.win.mouse.click(p.x, p.y);
    await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 20000, polling: 50 });
    await t.win.keyboard.press('End');
    await t.win.keyboard.type(text, { delay: 10 });
    await t.eval(() => window.__ls.commitText());
    await t.idle(300);
  };
  await editText(' FIRSTEDIT');
  assert(await copyOpen(), 'no edit copy after a text edit');
  await t.tool('move');
  await t.win.waitForTimeout(50000);
  assert(await copyOpen(), 'the edit copy closed within a minute of leaving the Text tool');
  // (closed all the same, as after a quarter of an hour: the next edit opens it again)
  await t.eval(async () => (await import('./js/pdfengine.js')).dropEditDoc(window.__ls.doc.sources[0].pdf));
  assert(!(await copyOpen()), 'the edit copy does not close');
  await editText(' SECONDEDIT');
  const out = OUT + 'p404_edited.pdf';
  await t.save(out);
  const text = pdftext(out).replace(/\s+/g, ' ');
  assert(/FIRSTEDIT/.test(text) && /SECONDEDIT/.test(text), 'an edit is missing from the saved file');
  assert((await t.errors()).length === 0, 'console errors: ' + t.errors().join('\n'));
  console.log('p404 ok');
};
