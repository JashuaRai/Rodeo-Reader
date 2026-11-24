// No outline of a box reaches past its page's edge: at rest, under the pointer, selected, at 50, 100
// and 300%; a box away from the edge has its outline off its letters, 6 px out to the sides and 3 above and below.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { assert, showPage } from './lib_editboxes.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([400, 300]);
  const put = (s, x, y) => p.drawText(s, { x, y: 300 - y, size: 11, font: f });
  put('Top left 0417', 0.5, 9), put('Bottom right 8832', 400 - f.widthOfTextAtSize('Bottom right 8832', 11) - 0.3, 298), put('Middle of it 2201', 150, 150);
  writeFileSync(TMP + 'p408.pdf', await d.save());
  const t = await launch(TMP + 'p408.pdf');
  await t.tool('text');
  for (const z of [0.5, 1, 3]) {
    await t.eval((z) => window.__ls.setZoom(z), z);
    await t.idle(300);
    await showPage(t, 0);
    const outlines = (sel) => t.eval((sel) => { const a = window.__ls, r = a.views.get(a.doc.pages[0]).inner.getBoundingClientRect(); return [...document.querySelectorAll(sel)].map((e) => { const b = e.getBoundingClientRect(); return [b.left - r.left, b.top - r.top, r.right - b.right, r.bottom - b.bottom, b.width, b.height].map((v) => +v.toFixed(2)); }); }, sel);
    const L = await t.eval(() => window.__ls.doc.pages[0]._textModel.lines.map((l) => ({ text: l.text, x: l.x, w: l.w, top: l.top, bottom: l.bottom, base: l.baseline })));
    const rest = await outlines('.eb-text');
    assert(rest.length === 3 && rest.every((o) => o.slice(0, 4).every((v) => v >= -0.05)), `${z}, at rest: ${JSON.stringify(rest)}`);
    const m = L.find((l) => /Middle/.test(l.text)), mo = rest.find((o) => Math.abs(o[0] - (m.x * z - 6)) < 1);
    assert(mo && Math.abs(mo[4] - m.w * z - 12) < 0.1 && Math.abs(mo[5] - (m.bottom - m.top) * z - 6) < 0.1, `${z}: the middle one off its letters: ${mo}`);
    for (const s of ['Top left', 'Bottom right']) {
      const l = L.find((l) => l.text.startsWith(s));
      const g = await t.eval(([l]) => { const a = window.__ls, r = a.views.get(a.doc.pages[0]).inner.getBoundingClientRect(), z = a.zoom; const right = l.x < 100; return { x: r.left + (right ? (l.x + l.w) * z + 3 : l.x * z - 3), y: r.top + ((l.top + l.bottom) / 2) * z }; }, [l]);
      await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[0], false));
      await t.win.mouse.move(g.x, g.y, { steps: 2 });
      await t.idle(50);
      const hover = await outlines('.bm-hover');
      await t.win.mouse.down();
      await t.win.mouse.up();
      await t.idle(100);
      const sel = await outlines('.bm-sel');
      for (const [what, o] of [['hover', hover], ['selected', sel]]) assert(o.every((q) => q.slice(0, 4).every((v) => v >= -0.05)), `${z}, ${s} ${what}: ${JSON.stringify(o)}`);
      if (z === 1) assert(hover.length && sel.length, `${s}: hover and selection shown: ${hover.length} ${sel.length}`);
      await t.key('Escape');
    }
  }
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
