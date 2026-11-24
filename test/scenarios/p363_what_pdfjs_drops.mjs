// What pdf.js leaves out of a page's text, and the saved form's walk over it (post/kept-layer
// review r8). post_dropped.pdf, upright and turned 90: a heading drawn twice in one place
// and twice a little apart, text off each edge of the page before text that begins with
// the letters that went, a zero-width joiner, runs of spaces.
// 1. Held to pdf.js itself: overprints are kept twice; glyphs off the page are dropped;
//    spaces and format characters aside, pdf.js's characters are exactly the content's
//    glyphs less those leftOut says, in order (so the walk's description of pdf.js is true).
// 2. Recognized: every page's walk starts once and leaves no character without its glyph,
//    and each hit has the rectangle it had before recognition, within half a point.
// (2 fails at 67539f1, whose sequence kept the glyphs off the page.)
const Q = ['INVOICE', 'TOTAL', 'AMOUNT', 'CE', 'EX', 'is next', 'ABOVE', 'BELOW', 'the', 'joiner', 'wide'];
export default async ({ launch }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${got}`); if (!ok) fails.push(`${what}: ${got}`); };
  const t = await launch('test/fixtures/post_dropped.pdf');
  const facts = await t.eval(async () => {
    const { textOpBoxes } = await import('./js/pdfengine.js'), { glyphBoxes } = await import('./js/exporter.js'), { leftOut, glyphWidth } = await import('./js/ocrpage.js');
    const bare = (x) => x.normalize('NFKC').replace(/[\s\p{Cf}]/gu, '');
    const out = [];
    for (const p of window.__ls.doc.pages) {
      const off = leftOut(p), all = [], kept = [];
      for (const b of await textOpBoxes(p)) for (const g of glyphBoxes(b)) { const u = (b.uni || b.allUni)[g.el] ?? ''; all.push(u); if (!off(g.quad[0], glyphWidth(b, g.el))) kept.push(u); }
      const text = (await p.pdfPage.getTextContent()).items.map((x) => x.str ?? '').join('');
      out.push({ rotate: p.pdfPage.rotate, all: bare(all.join('')), kept: bare(kept.join('')), text: bare(text) });
    }
    return out;
  });
  for (const f of facts) {
    check(`page turned ${f.rotate}: pdf.js's characters are the glyphs leftOut keeps, in order`, f.text === f.kept, f.text === f.kept ? `${f.kept.length} of ${f.all.length} glyphs` : JSON.stringify(f));
    check(`page turned ${f.rotate}: some glyphs are off the page, and overprints are kept twice`, f.all.length > f.kept.length && f.text.split('INVOICETOTAL').length === 3 && f.text.split('AMOUNTDUE').length === 3, f.text.slice(0, 60));
  }
  const rects = async () => {
    const out = {};
    for (const q of Q) {
      await t.eval(() => window.__ls.run('search.find'));
      await t.win.fill('#find-q', q);
      await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query === q && s.done && s.last.done; }, q, { timeout: 60000, polling: 40 });
      out[q] = await t.eval(async () => { const r = []; for (let i = 0; i < window.__ls.doc.pages.length; i++) r.push((await window.__ls.search.geometry(i)).map((g) => { const v = g.quads.flat(), xs = v.filter((_, k) => k % 2 === 0), ys = v.filter((_, k) => k % 2); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; })); return r; });
    }
    return out;
  };
  const before = await rects();
  check('recognized', (await t.eval(async () => { const j = window.__lsOcr.start(window.__ls.doc.pages); await j.promise; return j.ocred; })) === 2, 'two pages');
  const after = await rects();
  const close = (u, v) => u.every((x, k) => Math.abs(x - v[k]) <= 0.5);
  for (const q of Q) for (const i of [0, 1]) {
    let k = 0;
    const A = before[q][i], B = after[q][i], ok = A.every((r) => { while (k < B.length && !close(r, B[k])) k++; return k++ < B.length; });
    if (!ok) check(`"${q}" p${i + 1} where it was`, false, JSON.stringify({ A: A.map((r) => r.map(Math.round)), B: B.map((r) => r.map(Math.round)) }));
  }
  const hits = Q.reduce((n, q) => n + before[q][0].length + before[q][1].length, 0);
  check('hits compared', hits > 35, hits); // (a heading drawn twice is one hit: p442)
  for (const i of [0, 1]) { const w = await t.eval((i) => window.__ls.search.walk(i), i); check(`p${i + 1}'s walk`, !!w && !w.resync && !w.lost, JSON.stringify(w)); }
  await t.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p363 ok');
};
