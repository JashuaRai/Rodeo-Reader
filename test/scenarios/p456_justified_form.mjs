// A printed form with justified paragraphs (word spacing by Tw, by TJ numbers, one positioned piece
// per word, and Tw with every string cut in three), letter-spaced headings, a bold phrase in a
// line and two columns of numbered items (test/gen/make_justified_form.py). On every page:
// - boxes: every line is read whole, every paragraph lies in one box, no boxes overlap;
// - one digit changed in an item's last line, and one in a justified line: every other glyph in the
//   saved file is where it was to 0.05 pt; a letter made wider in a justified line: what comes
//   before it and every other line stay, and the line ends where it did;
// - Undo: the page as it was.
// (JF_PAGES=0,2: those pages only.)
import { execFileSync } from 'node:child_process';
import { assert, showPage } from './lib_editboxes.mjs';
import { select } from './lib_edit.mjs';
import { TMP } from '../tmp.mjs';

const root = new URL('../', import.meta.url).pathname, PY = root + '.venv/bin/python';
const py = (...a) => JSON.parse(execFileSync(PY, ['-I', root + 'gen/' + a[0], ...a.slice(1)], { maxBuffer: 1e8, encoding: 'utf8' }));
const glyphs = (f, i) => py('glyphs.py', f)[i].sort((a, b) => Math.round(a[2] * 2) - Math.round(b[2] * 2) || a[1] - b[1]);

export default async ({ launch }) => {
  const file = TMP + 'justified_form.pdf', out = TMP + 'justified_form_out.pdf';
  const pages = py('make_justified_form.py', file);
  const t = await launch(file);
  await t.eval(() => window.__lsGuides.set(false));
  const fails = [], ok = (c, m) => { if (!c) fails.push(m), console.log('  ✗', m); };
  for (const [i, truth] of pages.entries()) {
    if (process.env.JF_PAGES && !process.env.JF_PAGES.split(',').includes(String(i))) continue;
    await t.tool('text');
    const boxes = (await showPage(t, i)).filter((b) => b.ids);
    const L = await t.eval((i) => window.__ls.doc.pages[i]._textModel.lines.map((l) => ({ id: l.id, x: l.x, x1: l.x + l.w, base: l.baseline, text: l.text })), i);
    const want = truth.flatMap((p) => p.lines);
    ok(L.length === want.length, `page ${i}: ${L.length} lines read, ${want.length} printed`);
    for (const p of truth) {
      const ids = p.lines.map(([x0, x1, y]) => L.find((l) => Math.abs(l.base - y) < 0.1 && Math.abs(l.x - x0) < 0.5 && Math.abs(l.x1 - x1) < 1)?.id);
      ok(ids.every(Boolean), `page ${i}, ${p.name}: every line read whole`);
      ok(boxes.filter((b) => ids.some((id) => b.ids.includes(id))).length === 1 && boxes.some((b) => ids.every((id) => b.ids.includes(id))), `page ${i}, ${p.name}: one box`);
    }
    const n = i < 4 || i > 7 ? 4 : 8; // (what stacks in one column is one box: the text over the columns, each column's items; items far apart each their own)
    ok(boxes.length === n, `page ${i}: ${boxes.length} boxes, want ${n}`);
    boxes.forEach((a, j) => boxes.slice(j + 1).forEach((b) => ok(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) < 0.1 || Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) < 0.1, `page ${i}: boxes overlap: ${JSON.stringify([a, b].map(({ x, y, w, h }) => [x, y, w, h].map(Math.round)))}`)));

    // [text to find, its character replaced, with what, in a line's middle of other width?]
    for (const [find, k, put, wide] of [['by 2 staff', 3, '3'], ['least 5 of', 6, '8'], ['service notes', 8, 'm', true]]) {
      if (wide && i > 7) continue; // (that line has no room for a wider letter there: it wraps)
      const g0 = glyphs(file, i);
      const s0 = g0.map((g) => g[0]).join(''), tight = find.replace(/ /g, ''), at = s0.indexOf(tight) + find.slice(0, k).replace(/ /g, '').length;
      ok(s0.includes(tight), `page ${i}: "${find}" is printed`);
      const [, x, y] = g0[at];
      await t.tool('text');
      await showPage(t, i);
      await t.click(i, x + 2, y - 3);
      const o = await t.eval(() => window.__ls.editor.active?.obj.lines.map((l) => [l.runs.map((r) => r.text).join(''), !!l.soft]));
      assert(o, `page ${i}: "${find}" opens`);
      const text = o.map(([s, soft], j) => s + (soft || j === o.length - 1 ? '' : '\n')).join('');
      ok(text.includes(find), `page ${i}: "${find}" in the open text: ${JSON.stringify(text)}`);
      await select(t, text.indexOf(find) + k, text.indexOf(find) + k + 1);
      await t.type(put);
      await t.tool('move');
      await t.idle();
      await t.save(out);
      const g1 = glyphs(out, i), what = `page ${i}, "${find}" -> ${put}`;
      ok(g1.length === g0.length, `${what}: ${g1.length} glyphs, were ${g0.length}`);
      const moved = [];
      g0.forEach((g, j) => {
        const h = g1[j], line = Math.abs(g[2] - y) < 0.3 && Math.abs(g[1] - x) < 240, after = wide && line && g[1] > x - 0.1;
        if (j === at) return ok(h?.[0] === put, `${what}: the new character, got ${h?.[0]}`);
        if (!after && (h?.[0] !== g[0] || Math.hypot(h[1] - g[1], h[2] - g[2]) > 0.05)) moved.push([g[0], g[1], g[2], h?.[1] - g[1]]);
      });
      ok(!moved.length, `${what}: ${moved.length} untouched glyphs moved, as ${JSON.stringify(moved.slice(0, 3))}, by ${Math.max(...moved.map((m) => Math.abs(m[3]))).toFixed(2)} at most`);
      if (wide) {
        const end = (G) => Math.max(...G.filter((g) => Math.abs(g[2] - y) < 0.3 && g[1] >= x - 0.1 && g[1] < x + 150 && g[1] < (x < 300 ? 305 : 600)).map((g) => g[1]));
        ok(Math.abs(end(g0) - end(g1)) < 0.1, `${what}: the line ends where it did, by ${end(g1) - end(g0)}`);
      }
      for (let q = 0; q < 4 && (await t.eval((i) => window.__ls.doc.pages[i].objects.length, i)); q++) await t.eval(() => window.__ls.run('undo')), await t.idle(80);
      ok(await t.eval((i) => !window.__ls.doc.pages[i].objects.length && !window.__ls.doc.pages[i].layers.length, i), `${what}: Undo takes it back`);
    }
    await t.save(out);
    const a = glyphs(file, i), b = glyphs(out, i);
    ok(a.length === b.length && a.every((g, j) => g[0] === b[j][0] && Math.hypot(g[1] - b[j][1], g[2] - b[j][2]) < 0.01), `page ${i}: after Undo the saved page is the file's`);
    const back = (await (async () => { await t.tool('text'); return showPage(t, i); })()).filter((q) => q.ids);
    ok(back.length === boxes.length, `page ${i}: after Undo ${back.length} boxes, were ${boxes.length}`);
    console.log(`page ${i}: ${fails.length} failures so far`);
  }
  assert(!t.logs.some((l) => /pageerror/.test(l)), 'no page errors: ' + t.logs.filter((l) => /pageerror/.test(l))[0]);
  assert(!fails.length, `${fails.length} failures, the first: ${fails[0]}`);
  console.log('p456: ok');
};
