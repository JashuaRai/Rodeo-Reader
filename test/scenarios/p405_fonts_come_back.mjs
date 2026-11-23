// Fonts let go of come back the same (perf/cpu-ram): a packet with three fonts of its own on every
// page (an OCR layer's GlyphLessFont and two office fonts). pdf.js's worker keeps the last 64 it
// used, the page side about 100 once there are 160, never those of pages on screen. After a scroll
// through all 300 pages page 5's fonts are gone; back on it: the same pixels, the same text lines
// and boxes, the same glyph boxes, the same matched face, the same Find results, and a text edit
// in its letterhead is drawn and saved in its own font. A fast scroll back and forth with fonts
// going all the while leaves no page unpainted.
import { makeOcrPacket } from '../gen/make_ocrpacket.mjs';
import { pdftext } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
import { openDoc, scrollThrough, atRest, memoryNow } from '../perf/usage.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const PAGE = 4;
export default async ({ launch, OUT }) => {
  const file = await makeOcrPacket(TMP + 'ocrpacket300.pdf', 300);
  const t = await launch(undefined, { dpr: 2 });
  await openDoc(t, file);
  const go = async (i) => {
    await t.eval((n) => window.__ls.goToPage(n), i + 1);
    await t.win.waitForFunction((i) => { const a = window.__ls, v = a.views.get(a.doc.pages[i]); return v.paintedAt && a.quiet() && a.doc.pages[i]._infoDone; }, i, { polling: 50, timeout: 30000 });
  };
  const look = () => t.eval(async (i) => {
    const a = window.__ls, page = a.doc.pages[i], v = a.views.get(page), T = await import('./js/textmodel.js'), F = await import('./js/fonts.js'), E = await import('./js/pdfengine.js');
    const c = document.createElement('canvas');
    Object.assign(c, { width: v.base.width, height: v.base.height });
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(v.base, 0, 0);
    const hash = async (x) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', x)).slice(0, 8)].join(',');
    page._textModel = null;
    page._fontStyles = null;
    const m = await T.textModelFor(a, page);
    const lines = m.lines.map((l) => ({ text: l.text, id: l.id, box: Object.values(T.linesBox([l])).map((n) => +(+n).toFixed(2)) }));
    const fonts = [...new Set(m.lines.flatMap((l) => (l.runs || []).map((r) => r.font)).filter(Boolean))], styles = [];
    for (const f of fonts) {
      const s = await F.pdfFontStyle(page, f);
      // (a rebuilt face is named after the page and its font: the same name again)
      styles.push([f, s.family, s.weight, s.italic, s.label, s.source]);
    }
    const ops = (await E.textOpBoxes(page)).map((b) => [b.x0, b.y0, b.x1, b.y1].map((n) => +n.toFixed(2)).concat((b.uni || b.allUni || []).join('')));
    return { pixels: await hash(g.getImageData(0, 0, c.width, c.height).data), lines, styles, ops, there: page.pdfPage._lsFonts?.filter((f) => page.pdfPage.commonObjs.has(f)).length, of: page.pdfPage._lsFonts?.length };
  }, PAGE);
  const find = async (q) => {
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.waitForSelector('#find-q');
    await t.eval((q) => { const e = document.getElementById('find-q'); e.value = q; e.dispatchEvent(new Event('input')); }, q);
    await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.done && s.query === q; }, q, { timeout: 180000, polling: 100 });
    const n = await t.eval(() => window.__ls.search.state().total);
    await t.eval(() => window.__ls.run('search.close'));
    return n;
  };
  await go(PAGE);
  const a = await look();
  assert(a.there === a.of && a.of === 3, `page ${PAGE + 1} has ${a.there} of ${a.of} fonts`);
  assert(a.styles.length >= 2 && a.styles.every((s) => s[5] === 'embedded'), 'the letterhead matched no face of its own: ' + JSON.stringify(a.styles));
  assert(a.lines.length >= 2, 'no lines read');
  const f0 = [await find('Letterhead of page 5,'), await find('line 7 of page 5 progress')];
  assert(f0[0] === 2 && f0[1] === 1, 'Find before: ' + f0);
  // (the model read above stays with an unwarmed page in front; leave it as a reader would)
  await go(150);
  await t.eval((i) => { const p = window.__ls.doc.pages[i]; p._textModel = null; }, PAGE);
  await scrollThrough(t);
  await t.win.waitForTimeout(5000);
  const gone = await t.eval((i) => { const p = window.__ls.doc.pages[i].pdfPage; return { left: p._lsFonts.filter((f) => p.commonObjs.has(f)).length, faces: document.fonts.size }; }, PAGE);
  console.log('after a scroll through 300 pages:', JSON.stringify(gone));
  assert(gone.left === 0, `page ${PAGE + 1}'s fonts are still here (${gone.left}): nothing to test`);
  assert(gone.faces < 260, `${gone.faces} faces loaded after a scroll through pages with 900`);
  await go(PAGE);
  const b = await look();
  for (const k of Object.keys(a)) assert(JSON.stringify(a[k]) === JSON.stringify(b[k]), `page ${PAGE + 1} came back with other ${k}:\n${JSON.stringify(a[k]).slice(0, 600)}\n${JSON.stringify(b[k]).slice(0, 600)}`);
  const f1 = [await find('Letterhead of page 5,'), await find('line 7 of page 5 progress')];
  assert(String(f1) === String(f0), 'Find after: ' + f1);
  // an edit in the letterhead, saved
  await t.tool('text');
  const ln = a.lines.find((l) => /face 0/.test(l.text));
  const p = await t.pt(PAGE, ln.box[0] + 20, ln.box[1] + ln.box[3] / 2);
  await t.win.mouse.click(p.x, p.y);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 20000, polling: 50 });
  await t.win.keyboard.press('End');
  await t.win.keyboard.type(' RETYPED', { delay: 10 });
  await t.eval(() => window.__ls.commitText());
  await t.idle(300);
  const o = await t.eval((i) => window.__ls.doc.pages[i].objects.at(-1)?.lines?.[0]?.runs?.[0]?.style?.family, PAGE);
  assert(/^"?lsr-/.test(o || ''), 'the edit is not in the page\'s own font: ' + o);
  await t.save(OUT + 'p405.pdf');
  assert(/RETYPED/.test(pdftext(OUT + 'p405.pdf')), 'the edit is not in the saved file');
  await t.tool('move');
  // back and forth, fast, with fonts going and coming: every page stopped at paints
  for (const n of [290, 12, 200, 60, 260, 3, 140, 299, 1, 180, 40, 230, 100, 5, 280]) {
    await t.eval(async (n) => { const a = window.__ls; for (let k = -6; k <= 0; k++) { a.goToPage(Math.max(1, n + k * 4)); await new Promise((r) => setTimeout(r, 25)); } }, n);
    await t.win.waitForFunction((i) => window.__ls.views.get(window.__ls.doc.pages[i]).paintedAt, n - 1, { polling: 50, timeout: 12000 });
  }
  await atRest(t);
  const m = await memoryNow(t);
  console.log('at rest', JSON.stringify(m));
  const errs = t.errors().filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p405 ok');
};
