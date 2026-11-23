// W6 seam: text Save embedded (fix/big-boxes: its glyph widths read in the font's own units) with
// k-ocr's Find, which places highlights from the same widths, and i-edit2's moves. Files of p394's
// generator (a big box of labels, heading, paragraph and code lines), edited, saved and reopened,
// edited and moved again, saved and reopened; and a recognized scan with a typed box, saved and
// reopened (recognized again):
// - every box opens as printed (lib_printed.mjs), the edited ones and the others;
// - every hit of a set of words is highlighted on its word as Poppler places it in the file:
//   the centre inside the word's box, neither wider nor narrower than it by a quarter;
// - the session's counts before the save are the reopened file's.
import { execFileSync } from 'node:child_process';
import { grabPoint, dragBy } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { findCount, settled } from './lib_find.mjs';
import { recognize } from './lib_session_saved.mjs';
import { printed } from './lib_printed.mjs';
import { TMP } from '../tmp.mjs';

const words = (file) => [...execFileSync('pdftotext', ['-f', '1', '-l', '1', '-bbox', file, '-'], { encoding: 'utf8' }).matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)].map((m) => ({ x: +m[1], y: +m[2], r: +m[3], b: +m[4], w: m[5] }));

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${msg}`); if (!ok) fails.push(msg); };
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  // hits of whole words on page 1, with their boxes; against the file's own words
  const onWords = async (t, file, qs, what) => {
    const W = words(file), counts = {};
    for (const q of qs) {
      counts[q] = await findCount(t, q);
      await settled(t);
      const hs = await t.eval(async () => (await window.__ls.search.geometry(0)).map((g) => { const xs = g.quads.flatMap((q) => [q[0], q[2], q[4], q[6]]), ys = g.quads.flatMap((q) => [q[1], q[3], q[5], q[7]]); return { x: Math.min(...xs), r: Math.max(...xs), y: Math.min(...ys), b: Math.max(...ys) }; }));
      const mine = W.filter((w) => norm(w.w).includes(norm(q))); // (a hit inside a longer word, LAMP in LAMPS, has only to lie in it)
      let bad = 0;
      for (const h of hs) {
        const cx = (h.x + h.r) / 2, cy = (h.y + h.b) / 2, w = mine.find((w) => cx > w.x - 1 && cx < w.r + 1 && cy > w.y - 3 && cy < w.b + 3);
        // (a word Poppler reads with punctuation is a little wider than the hit)
        const k = w && (h.r - h.x) / (w.r - w.x);
        if (!w || k > 1.25 || (norm(w.w) === norm(q) && k < 0.75)) bad++;
      }
      check(hs.length > 0 && !bad, `${what}: "${q}": ${hs.length} hits, ${bad} off their word`);
    }
    await t.eval(() => window.__ls.run('search.close'));
    return counts;
  };
  const QS = ['LAMP', 'HINGES', 'rooms', 'WINDOW', 'FLOORS'];
  const names = ['plain', 'arial'];
  execFileSync('test/.venv/bin/python', ['test/gen/make_spread.py', TMP + 'p372', ...names]);
  for (const n of names) {
    let file = TMP + `p372/${n}.pdf`;
    for (const round of [1, 2]) {
      const t = await launch(file);
      await t.eval(() => window.__lsGuides.set(false));
      await t.tool('text');
      await showPage(t, 0);
      const l = await t.eval(() => { const l = window.__ls.doc.pages[0]._textModel.lines.find((l) => /HINGES|OLD DOORS/.test(l.text)); return l && { x: l.x, w: l.w, base: l.baseline, text: l.text }; });
      check(!!l, `${n} ${round}: the line to edit: ${l?.text}`);
      await t.click(0, l.x + l.w - 3, l.base - 3);
      check(await t.eval(() => window.__ls.editor.isOpen), `${n} ${round}: the box opens`);
      await t.key('Meta+ArrowRight');
      await t.type(round === 1 ? ' NOW' : ' TOO');
      await t.key('Escape');
      await t.idle(300);
      if (round === 2) {
        // (the block moved as well)
        const b = (await showPage(t, 0)).filter((b) => b.obj).sort((p, q) => q.h - p.h)[0], g = b && (await grabPoint(t, 0, b));
        check(!!g, `${n}: the edited box can be grabbed`);
        if (g) await dragBy(t, 0, g, [12, -8]);
        check(await t.eval(() => window.__ls.doc.pages[0].objects.some((o) => o.kind === 'text')), `${n}: still one text box after the move`);
      }
      const live = {};
      for (const q of QS) live[q] = await findCount(t, q);
      await t.eval(() => window.__ls.run('search.close'));
      file = TMP + `p372/${n}-${round}.pdf`;
      await t.save(file);
      await t.close();
      const r = await launch(file);
      const again = await onWords(r, file, QS, `${n}, saved ${round}x`);
      check(JSON.stringify(again) === JSON.stringify(live), `${n}, saved ${round}x: the session's counts are the file's: ${JSON.stringify([live, again])}`);
      await r.tool('text');
      await showPage(r, 0);
      const p = await printed(r, 0, `${n}, saved ${round}x`, { zooms: [1, 2.16], min: 1 }).then((v) => v, (e) => (check(false, e.message), null));
      if (p) check(p.opened > 1, `${n}, saved ${round}x: ${p.opened} openings as printed, worst ${p.worst}`);
      const errs = r.errors();
      check(!errs.length, `${n}, saved ${round}x: no errors: ${errs.join(' ').slice(0, 200)}`);
      await r.close();
    }
  }
  // a recognized scan with a typed box
  const t = await launch('test/fixtures/post_fresh_clean.pdf');
  check((await recognize(t, [0])) === 1, 'scan: recognized');
  await t.tool('addtext');
  await t.click(0, 110, 520);
  await t.type('zebra crossing warning');
  await t.key('Escape');
  await t.idle(300);
  const out = TMP + 'p372_scan.pdf';
  await t.save(out);
  await t.close();
  const r = await launch(out);
  await onWords(r, out, ['zebra', 'crossing', 'warning'], 'scan, saved');
  check((await recognize(r, [0], true)) === 1, 'scan, saved: recognized again (Redo: the file has its text layer)');
  await r.tool('text');
  const boxes = await showPage(r, 0);
  const z = (await r.eval(() => window.__ls.doc.pages[0]._textModel?.lines || [])).find((l) => /zebra/.test(l.text));
  if (z) {
    await r.click(0, z.x + 4, z.baseline - 4);
    const e = await r.eval(() => { const a = window.__ls.editor.active; if (!a) return null; const b = a.el.getBoundingClientRect(), v = a.view, p = v.toUnits(b.left, b.top), q = v.toUnits(b.right, b.bottom); return { w: q.x - p.x, text: a.el.textContent }; });
    check(e && /zebra crossing warning/.test(e.text) && e.w < z.w * 1.15, `scan, saved: the typed line opens as wide as it is printed: ${JSON.stringify([e, z.w])}`);
    await r.key('Escape');
  } else check(false, `scan, saved: the typed line is in the model (${boxes.length} boxes)`);
  await r.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p372 ok');
};
