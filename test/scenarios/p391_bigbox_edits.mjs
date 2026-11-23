// Big edit boxes, what an edit does: on each page of the made-up fixture its biggest box is
// opened and closed (nothing changes, the same pixels), a character in a middle line is
// replaced, the box is moved, each then saved and read back with Poppler: every word of the
// other lines is where it was to 0.15 pt (moved: by the move), the file has each word once,
// and the reopened file opens with one box there again. Lines of their own stay hard lines,
// wrapped paragraphs stay wrapped (what the open object has), Enter adds one line at the
// paragraph's spacing and only what is below moves. (BB_PAGES=note,letter: those pages only.)
import { execFileSync } from 'node:child_process';
import { assert, grabPoint, dragBy, pixels, pixelDiff } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { openLines, select } from './lib_edit.mjs';
import { makeBigBox } from '../gen/make_bigbox_fixtures.mjs';
import { TMP } from '../tmp.mjs';

const words = (file, page) => {
  const xml = execFileSync('pdftotext', ['-bbox', '-f', String(page), '-l', String(page), file, '-'], { encoding: 'utf8' });
  const out = [...xml.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)].map((m) => ({ x: +m[1], x1: +m[3], y: +m[4], w: m[5] }));
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
};
// the wrapped paragraphs each page's box has (lines), in order of the page
const WRAPPED = { note: [], columns: 2, letter: 2, just: 3, quote: 3, lists: 2, heading: 1, mixed: 3, acrobat: 3, faces: 2 };
const D = [30, 20];

export default async ({ launch }) => {
  const file = TMP + 'bigbox.pdf', pages = await makeBigBox(file);
  for (const [i, pg] of pages.entries()) {
    if (process.env.BB_PAGES ? !process.env.BB_PAGES.split(',').includes(pg.name) : pg.name === 'dense') continue;
    const w0 = words(file, i + 1);
    const t = await launch(file);
    await t.eval(() => window.__lsGuides.set(false));
    await t.tool('text');
    const boxes = (await showPage(t, i)).filter((b) => b.ids);
    const box = [...boxes].sort((a, b) => b.ids.length - a.ids.length)[0], n = box.ids.length;
    const lines = await t.eval(([i, ids]) => window.__ls.doc.pages[i]._textModel.lines.filter((l) => ids.includes(l.id)).sort((a, b) => a.baseline - b.baseline).map((l) => ({ x: l.x, w: l.w, base: l.baseline, text: l.text, size: l.size })), [i, box.ids]);
    const region = { x: box.x - 8, y: box.y - 8, w: box.w + 16, h: box.h + 16 };
    const shot = async () => {
      await t.tool('move');
      await t.win.mouse.move(5, 5);
      await t.idle(250);
      const p = await pixels(t, i, region);
      await t.tool('text');
      await showPage(t, i);
      return p;
    };
    const open = async () => {
      await t.click(i, lines[0].x + 2, lines[0].base - 3);
      assert(await t.eval(() => window.__ls.editor.isOpen), `${pg.name}: opens`);
    };
    const undoAll = async () => {
      for (let k = 0; k < 4 && (await t.eval((i) => window.__ls.doc.pages[i].objects.length, i)); k++) await t.eval(() => window.__ls.run('undo')), await t.idle(80);
      await showPage(t, i);
    };
    // open and close: nothing changed, the same pixels; the open object's lines at their own places
    const px0 = await shot();
    await open();
    const O = await t.eval(async () => {
      const { layoutText } = await import('./js/render.js');
      const a = window.__ls.editor.active, o = a.obj, lay = layoutText(o);
      // (and as the editor shows them, client px back to page units)
      const v = a.view, sh = window.__ls.editor.shownLines().map((l) => v.toUnits(l.left, l.base));
      return { wrap: o.wrap, lh: o.lineHeight, align: o.align, lines: o.lines.map((l, k) => ({ soft: !!l.soft, x: lay.lines[k].x, base: lay.lines[k].baseline, text: l.runs.map((r) => r.text).join('') })), sh };
    });
    for (const [k, l] of lines.entries()) {
      const g = O.lines[k], s = O.sh[k];
      assert(g && Math.abs(g.base - l.base) < 0.05 && Math.abs(g.x - l.x) < 0.1, `${pg.name}: open: line ${k} at ${g?.x},${g?.base}, was ${l.x},${l.base}`);
      assert(s && Math.abs(s.y - l.base) < 0.8 && Math.abs(s.x - l.x) < 1.2, `${pg.name}: shown in the editor: line ${k} "${l.text.slice(0, 20)}" at ${JSON.stringify(s)}, want ${l.x},${l.base} (${O.sh.length} lines shown)`);
    }
    const paras = O.lines.reduce((n, l, k) => n + (l.soft && !O.lines[k - 1]?.soft ? 1 : 0), 0);
    if (WRAPPED[pg.name] && !Array.isArray(WRAPPED[pg.name])) assert(paras === WRAPPED[pg.name], `${pg.name}: ${paras} wrapped paragraphs, want ${WRAPPED[pg.name]}: ${JSON.stringify(O.lines.map((l) => [l.soft, l.text.slice(0, 16)]))}`);
    if (pg.name === 'mixed') {
      const j = await t.eval(() => window.__ls.editor.active.obj.lines.map((l) => [!!l.soft, !!l.just]));
      const m = lines.findIndex((l) => l.text.startsWith('The last part'));
      assert(O.align === 'left' && j.every(([s, q], k) => q === (k >= m && k < m + 3)), 'mixed: the middle paragraph justified, the others not: ' + JSON.stringify(j));
    }
    if (pg.name === 'labels') {
      const c = await t.eval(() => window.__ls.editor.active.obj.lines.map((l) => [...new Set(l.runs.filter((r) => r.text.trim()).map((r) => r.style.color))].join()));
      assert(c.every((x, k) => x.split(',').every((y) => (parseInt(y.slice(1, 3), 16) > 150) === (k % 2 === 1))), 'labels: each line its own colour: ' + JSON.stringify(c));
    }
    if (pg.name === 'just') assert(O.align === 'justify', 'just: justified');
    await t.key('Escape');
    const left = await t.eval((i) => [window.__ls.doc.pages[i].layers.length, window.__ls.doc.pages[i].objects.length], i);
    assert(String(left) === '0,0', `${pg.name}: open and close leaves nothing: ${left}`);
    const d0 = await pixelDiff(t, px0, await shot(), 0);
    assert(d0.n === 0, `${pg.name}: open and close: ${d0.n} pixels changed`);

    // the same at 300%: the wraps are still wraps (they were read before the zoom was applied), nothing left
    const z0 = await t.eval(() => { const z = window.__ls.zoom; window.__ls.setZoom(3); return z; });
    await t.idle(200);
    await open();
    const soft3 = await t.eval(() => window.__ls.editor.active.obj.lines.map((l) => !!l.soft));
    await t.key('Escape');
    assert(String(soft3) === String(O.lines.map((l) => l.soft)), `${pg.name}: at 300% the wraps are ${soft3}`);
    assert((await t.eval((i) => window.__ls.doc.pages[i].objects.length, i)) === 0, `${pg.name}: at 300% open and close leaves nothing`);
    await t.eval((z) => window.__ls.setZoom(z), z0);
    await showPage(t, i);

    // the saved words of every line but `skip` where they were (moved by dx, dy)
    const check = async (what, skip, dx, dy) => {
      const out = TMP + `bigbox_${pg.name}_${what}.pdf`;
      await t.save(out);
      const w1 = words(out, i + 1);
      const inBox = (w, l) => Math.abs(w.y - l.base) < 0.6 * l.size && w.x > l.x - 2 && w.x1 < l.x + l.w + 2;
      let worst = 0, checked = 0;
      // (Poppler's top of a word comes from the font's own ascent, which the subset Save embeds
      // states a little differently: one offset for the whole box, at most 0.5; the baselines
      // themselves are the open object's, checked above to 0.05)
      const find = (w, mx, my) => w1.filter((q) => q.w === w.w).map((q) => [Math.abs(q.x - w.x - mx), q.y - w.y - my]).sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0] || [1e3, 1e3];
      const ys = w0.filter((w) => { const k = lines.findIndex((l) => inBox(w, l)); return k >= 0 && k !== skip; }).map((w) => find(w, dx, dy)[1]).sort((a, b) => a - b), off = ys[ys.length >> 1];
      assert(Math.abs(off) < 0.5, `${pg.name}: ${what}: the box is ${off} off`);
      for (const w of w0) {
        const k = lines.findIndex((l) => inBox(w, l));
        if (k >= 0 && k === skip) continue;
        const mx = k >= 0 ? dx : 0, my = k >= 0 ? dy : 0;
        const same = w1.filter((q) => q.w === w.w), f = find(w, mx, my), m = Math.max(f[0], Math.abs(f[1] - (k >= 0 ? off : 0)));
        assert(m < 0.15, `${pg.name}: ${what}: "${w.w}" of line ${k} is ${m?.toFixed(2)} off`);
        assert(skip >= 0 || same.length === w0.filter((q) => q.w === w.w).length, `${pg.name}: ${what}: "${w.w}" ${same.length} times in the file`);
        worst = Math.max(worst, m);
        checked++;
      }
      assert(Math.abs(w1.length - w0.length) <= (skip >= 0 ? 1 : 0), `${pg.name}: ${what}: ${w1.length} words in the file, ${w0.length} before`);
      return { out, worst: +worst.toFixed(3), checked };
    };
    // one character of a middle line replaced
    const mid = n >> 1;
    await open();
    const L = await openLines(t);
    await select(t, L[mid].at + 1, L[mid].at + 2);
    await t.type(L[mid].text[1] === 'n' ? 'u' : 'n');
    await t.key('Escape');
    const e = await check('edit', mid, 0, 0);
    // reopened: one box there again
    const t2 = await launch(e.out, { userData: TMP + 'profile-bb2' });
    await t2.tool('text');
    const again = (await showPage(t2, i)).filter((b) => b.ids);
    const bb = again.map((b) => b.ids.length).sort((a, b) => b - a);
    await t2.close();
    assert(bb[0] === n && again.length === boxes.length, `${pg.name}: reopened: boxes of ${bb} lines, before ${boxes.map((b) => b.ids.length)}`);
    await undoAll();
    // Enter after the middle line (of a page of its own lines): what is below moves one line down
    if (pg.name === 'note') {
      await open();
      const M = await openLines(t);
      await select(t, M[mid].at + M[mid].text.length);
      await t.key('Enter');
      await t.type('a new line');
      await t.key('Escape');
      const C = await t.eval(async (i) => {
        const { layoutText } = await import('./js/render.js');
        const o = window.__ls.doc.pages[i].objects[0], lay = layoutText(o);
        return o.lines.map((l, k) => ({ text: l.runs.map((r) => r.text).join(''), base: lay.lines[k].baseline }));
      }, i);
      for (const [k, l] of lines.entries()) {
        const got = C[k + (k > mid ? 1 : 0)], want = l.base + (k > mid ? O.lh : 0);
        assert(Math.abs(got.base - want) < 0.05, `note: Enter: line ${k} "${got.text}" at ${got.base}, want ${want}`);
      }
      assert(Math.abs(C[mid + 1].base - lines[mid].base - 13) < 0.05, `note: Enter: the new line at the list's spacing: ${C[mid + 1].base - lines[mid].base}`);
      await undoAll();
    }
    // moved
    const g = await grabPoint(t, i, box);
    assert(g, `${pg.name}: an outline to grab`);
    await dragBy(t, i, g, D);
    const at = await t.eval(async (i) => { const { layoutText } = await import('./js/render.js'); const l = layoutText(window.__ls.doc.pages[i].objects[0]).lines[0]; return [l.x, l.baseline]; }, i);
    const dx = at[0] - lines[0].x, dy = at[1] - lines[0].base;
    assert(Math.abs(dx - D[0]) < 1.5 && Math.abs(dy - D[1]) < 1.5, `${pg.name}: moved by ${dx},${dy}`);
    const m = await check('move', -1, dx, dy);
    console.log(`${pg.name}: box of ${n} lines, ${paras} wrapped paragraphs, ${O.align}; edit ${e.checked} words, worst ${e.worst}; move ${m.checked}, worst ${m.worst}`);
    const errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
};
