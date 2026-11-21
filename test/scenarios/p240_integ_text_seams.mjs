// Integration seams between the text editor (f-textedit), the real-text writer
// (b-realtext), page numbers (e-pagenumbers) and Find (d-search):
// - a paragraph re-wrapped by typing on a vector page saves as real text (an
//   embedded font, no picture), and so does a raised run (style.rise);
// - page-number stamps are text objects and save as real text too;
// - Find indexes the edited paragraph (a phrase across its soft wrap) and the
//   stamps, before and after Save and reopen.
import { qpdfCheck, pdftext } from '../pdfcheck.mjs';
import { parity, textBounds, pageInfo } from '../realtext.mjs';
import { assert, FIX, truth, caret, shown } from './lib_reflow.mjs';

export default async ({ launch, OUT }) => {
  const T = (await truth()).p1;
  const Y = (y) => 792 - y;
  let t = await launch(FIX);
  await t.tool('text');
  await t.click(0, 100, Y(T.ragged[0].y));
  assert(await caret(t, 'The quarterly'), 'caret placed');
  await t.type('Yesterday, ');
  const s = await shown(t);
  assert(s.lines.length >= 2 && s.lines[0].soft, 'the paragraph re-wrapped: ' + JSON.stringify(s.lines.slice(0, 2)));
  await t.key('Escape');
  await t.idle();
  // the phrase across the first soft wrap of the committed object
  const wrapPhrase = await t.eval(() => {
    const o = window.__ls.doc.pages[0].objects.find((x) => x.kind === 'text');
    const text = (l) => l.runs.map((r) => r.text).join('');
    const a = text(o.lines[0]).trim().split(/\s+/).at(-1), b = text(o.lines[1]).trim().split(/\s+/)[0];
    return `${a} ${b}`;
  });
  // one word of it raised (a superscript-like run)
  await t.eval(() => window.__ls.features.mutate(({ history, page }) => {
    page = window.__ls.doc.pages[0];
    history.push();
    page.objects = page.objects.map((o) => {
      if (o.kind !== 'text') return o;
      const ln = o.lines.at(-1), r = ln.runs.at(-1), i = r.text.lastIndexOf(' ') + 1;
      const runs = [...ln.runs.slice(0, -1), { ...r, text: r.text.slice(0, i) }, { ...r, text: r.text.slice(i), style: { ...r.style, rise: r.style.size * 0.33, size: r.style.size * 0.6 } }];
      return { ...o, lines: [...o.lines.slice(0, -1), { ...ln, runs }] };
    });
    window.__ls.features.refresh(page);
  }));
  await t.idle();
  // page numbers on every page
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { bc: 'Page {page} of {total}' } }));
  await t.idle();
  const n = await t.eval(() => window.__ls.doc.pages.length);

  const find = async (q) => {
    await t.eval(() => window.__ls.features.runCommand('search.find'));
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.done && s.query !== null; }, null, { timeout: 15000 });
    await t.win.waitForTimeout(150);
    return t.eval(() => window.__ls.search.state());
  };
  for (const [q, want] of [['Yesterday, The quarterly', 1], [wrapPhrase, 1], [`Page 1 of ${n}`, 1], [`of ${n}`, n]]) {
    const r = await find(q);
    console.log('find', JSON.stringify(q), r.total);
    assert(r.total >= want, `Find "${q}": ${r.total} (want ${want})`);
  }

  const out = OUT + 'p240_seams.pdf';
  await t.save(out);
  qpdfCheck(out);
  const info = pageInfo(out, 1);
  const ours = Object.values(info.fonts).filter((f) => f.subtype === '/Type0' && f.file);
  console.log('page 1 fonts', JSON.stringify(info.fonts), 'images', info.images);
  assert(ours.length && ours.every((f) => f.tounicode), 'no embedded Type0 font with ToUnicode on page 1');
  assert(info.images === 0, `page 1 has ${info.images} image(s): text saved as a picture`);
  const txt = pdftext(out);
  for (const w of ['Yesterday, The quarterly', `Page 1 of ${n}`, `Page ${n} of ${n}`]) assert(txt.includes(w), 'pdftotext misses ' + w);
  // each text object; the paragraph in three parts: its lines but the last,
  // the last line up to the raised run, and the raised run (the canvas snaps
  // each baseline to a pixel, the PDF doesn't: each part gets its own
  // one-pixel shift)
  const cut = await t.eval(async () => {
    const { layoutText } = await import('./js/render.js');
    const o = window.__ls.doc.pages[0].objects.find((x) => x.kind === 'text' && !x.tag);
    const lay = layoutText(o), ln = lay.lines.at(-1), r = ln.runs.at(-1);
    return { top: lay.lines.at(-2).baseline + o.lines[0].runs[0].style.size * 0.3, x: ln.x + r.x };
  });
  for (const [k, r] of (await textBounds(t, 0)).entries()) {
    const bottom = r.y + r.h;
    const parts = k === 0 ? [{ ...r, h: cut.top - r.y }, { ...r, y: cut.top, h: bottom - cut.top, w: cut.x - r.x }, { x: cut.x, y: cut.top, w: r.x + r.w - cut.x, h: bottom - cut.top }] : [r];
    for (const [j, q] of parts.entries()) {
      const p = await parity(t, out, 0, q, 4, 60, OUT + `p240_${k}_${j}`);
      console.log('parity', k, j, JSON.stringify(p));
      assert(p.share < 0.004, `text object ${k} (part ${j}) differs from the screen: ` + JSON.stringify(p));
    }
  }
  assert(!t.errors().length, t.errors().join('\n'));
  await t.close();

  // reopened: ordinary PDF text, still found
  t = await launch(out);
  for (const [q, want] of [['Yesterday, The quarterly', 1], [`Page 1 of ${n}`, 1]]) {
    const r = await find(q);
    console.log('reopened find', JSON.stringify(q), r.total);
    assert(r.total >= want, `after reopen, Find "${q}": ${r.total}`);
  }
  assert(!t.errors().length, t.errors().join('\n'));
  await t.close();
};
