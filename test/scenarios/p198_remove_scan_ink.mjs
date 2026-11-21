// Scans: a number is removed only when it stands alone. A number a ruled
// line runs into, or with a bar 6 px under it, is refused (unselectable,
// counted), and the line and the bar stay pixel for pixel. The preview is the exact fill mask. And the search is a background
// job: Stop keeps what was found so far, and the dialog stays usable.
import { execFileSync } from 'node:child_process';
import { py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// tick every series listed under "Looks like page numbering"
const tickLikely = async (t) => {
  await t.eval(() => {
    let on = false;
    for (const e of document.querySelectorAll('#modal-root .pn-group, #modal-root [data-serie]')) {
      if (e.matches('.pn-group')) on = e.textContent === 'Looks like page numbering';
      else if (on) {
        const cb = e.querySelector('[data-series]');
        cb.checked = true;
        cb.dispatchEvent(new Event('change'));
      }
    }
  });
  await t.eval(() => window.__ls.pnReview.done());
};

// the page composite's pixels in a unit rect, as a string
const pixels = (t, i, r) => t.eval(async ([i, r]) => {
  const { areaRegion } = await import('./js/render.js');
  const c = await areaRegion(window.__ls.doc.pages[i], r, 150 / 72);
  return [...c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data].join(',');
}, [i, r]);
const dark = (t, i, r) => t.eval(async ([i, r]) => {
  const { areaRegion } = await import('./js/render.js');
  const c = await areaRegion(window.__ls.doc.pages[i], r, 150 / 72);
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let k = 0; k < d.length; k += 4) if (d[k] < 110) n++;
  return n;
}, [i, r]);

export default async ({ launch, OUT }) => {
  let t = await launch('test/fixtures/pn_touch.pdf');
  const found = await t.eval(async () => {
    const { series } = await window.__ls.features.pagenumbers.scan();
    window.__items = series.flatMap((s) => s.items);
    return series.map((s) => ({ sure: s.sure, items: s.items.map((c) => ({ page: window.__ls.doc.pages.indexOf(c.pg) + 1, exact: c.exact, why: c.why, mask: c.plan?.preview ? 1 : 0, box: [c.x, c.y, c.w, c.h] })) }));
  });
  console.log(JSON.stringify(found));
  const s = found.find((x) => x.items.length === 3);
  assert(s?.sure, 'the "Page N" series: ' + JSON.stringify(found));
  const [p1, p2, p3] = s.items;
  assert(p1.exact && p1.mask, 'page 1 removable, with a fill mask');
  assert(!p2.exact && /other marks are next to the number/.test(p2.why), 'page 2 (a line runs into the number) must be refused: ' + JSON.stringify(p2));
  // (a bar 6 px under the number is other ink next to it: refused too)
  assert(!p3.exact && /other marks are next to the number/.test(p3.why), 'page 3 (a bar just under the number) must be refused: ' + JSON.stringify(p3));
  // the line on page 2 (running down from the number) and the bar under page 3's
  const [x, y, w, h] = p2.box, [x3, y3, w3, h3] = p3.box;
  const line = { x: x + w - 8, y: y + h + 3, w: 8, h: 22 };
  const mark = { x: x3 + 0.6 * w3, y: y3 + h3 + 1.5, w: 0.4 * w3, h: 4 }; // under the digit (the "g" of "Page" is the number's own ink)
  const before = { line: await pixels(t, 1, line), mark: await pixels(t, 2, mark), n1: await dark(t, 0, { x: p1.box[0], y: p1.box[1], w: p1.box[2], h: p1.box[3] }) };
  const r = await t.eval(async () => window.__ls.features.pagenumbers.remove(window.__items.filter((c) => c.exact && c.plan)));
  await t.idle();
  assert(r.removed === 1, 'removed: ' + JSON.stringify(r));
  const after = { line: await pixels(t, 1, line), mark: await pixels(t, 2, mark), n1: await dark(t, 0, { x: p1.box[0], y: p1.box[1], w: p1.box[2], h: p1.box[3] }) };
  assert(before.n1 > 30 && after.n1 === 0, `page 1 number not erased: ${before.n1} -> ${after.n1}`);
  // the saved page, drawn by Poppler: the number's box is clean there too (no
  // dark edge around the transparent patch)
  const saved = OUT + 'p198_touch.pdf';
  await t.save(saved);
  const png = OUT + 'p198_touch_p1';
  execFileSync('pdftoppm', ['-r', '144', '-f', '1', '-l', '1', '-png', '-singlefile', saved, png]);
  const [bx, by, bw, bh] = p1.box, k = 2; // 144 dpi
  const poppler = py(`import sys,json;from PIL import Image
im=Image.open(sys.argv[1]).convert('L');x,y,w,h=[int(float(v)) for v in sys.argv[2:6]]
print(json.dumps(sum(1 for i in range(x-4,x+w+4) for j in range(y-4,y+h+4) if im.getpixel((i,j))<140)))`, png + '.png', String(bx * k), String(by * k), String(bw * k), String(bh * k));
  assert(poppler === 0, `Poppler still draws ${poppler} dark pixels where the number was`);
  assert(before.line === after.line, 'the ruled line on page 2 changed');
  assert(await t.eval(() => !window.__ls.doc.pages[1].layers.length && !window.__ls.doc.pages[2].layers.length), 'page 2 or 3 got a patch');
  if (before.mark !== after.mark) {
    const a = before.mark.split(','), b = after.mark.split(','), W = Math.round(mark.w * 150 / 72);
    const rows = new Map();
    for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i]) { const y = Math.floor(i / 4 / W); rows.set(y, (rows.get(y) || '') + `${a[i]}>${b[i]} `); }
    console.log('bar diff rows', W, JSON.stringify([...rows]).slice(0, 600), 'box', p3.box);
  }
  assert(before.mark === after.mark, 'the bar under page 3\'s number changed');
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  await t.close();

  // Stop: the search ends early, the dialog keeps what it found and stays open
  t = await launch('test/fixtures/pn_scan.pdf');
  // slow OCR, so Stop lands while it searches
  await t.eval(() => {
    const f = window.__ls.features, real = f.host;
    f.host = { ...real, ocr: (png) => new Promise((r) => setTimeout(r, 400)).then(() => real.ocr(png)) };
  });
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  // (4 pages are read at a time and those finish: Stop before any is done leaves 5 and 6)
  await t.win.waitForSelector('#modal-root .pn-dialog .btn');
  const typed = await t.eval(() => {
    // the window still answers while it searches
    const t0 = performance.now();
    return new Promise((r) => requestAnimationFrame(() => r(performance.now() - t0)));
  });
  await t.win.click('#modal-root .pn-dialog .btn'); // Stop
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  const text = await t.eval(() => document.querySelector('#modal-root .pn-dialog').textContent);
  console.log('frame while searching', Math.round(typed), 'ms;', text.slice(0, 160));
  assert(/Stopped: pages after \d were not searched/.test(text), 'no Stop message: ' + text);
  assert(/Nothing is ticked/.test(text), 'something was pre-checked: ' + text);
  await tickLikely(t);
  const kept = await t.eval(() => window.__ls.pnReview?.selected().length);
  assert(kept > 0, 'what was found before Stop is not offered: ' + kept);
  assert(typed < 500, 'the window froze while searching: ' + typed);
  await t.eval(() => [...document.querySelectorAll('#modal-root .modal-actions .btn')][0].click());
  await t.idle();
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p198 ok');
};
