// One text operator drawing several cells (test/gen/make_shared_ops.mjs): each cell is its own box,
// and an edit, or a move, of one takes out exactly its own glyphs: after each cell is edited on its
// own, after each is moved on its own, and after all are edited, saved, the file has every string
// once, the edited one only as edited, the others where they were (pdftotext -bbox), and the page
// as rendered shows none of the old letters. Undo gives the page back. (S_ONLY=tw,tj: those pages.)
import { execFileSync } from 'node:child_process';
import { assert, grabPoint, dragBy } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { makeSharedOps } from '../gen/make_shared_ops.mjs';
import { TMP } from '../tmp.mjs';

const words = (f, p) => [...execFileSync('pdftotext', ['-bbox', '-f', String(p), '-l', String(p), f, '-'], { encoding: 'utf8' }).matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)].map((m) => ({ x: +m[1], y: +m[2], r: +m[3], w: m[5] }));
export default async ({ launch }) => {
  const file = TMP + 'shared.pdf', pages = await makeSharedOps(file);
  const t = await launch(file);
  await t.eval(() => window.__lsGuides.set(false));
  await t.tool('text');
  for (const [i, pg] of pages.entries()) {
    if (process.env.S_ONLY && !process.env.S_ONLY.split(',').includes(pg.name)) continue;
    const cells = pg.cells.flat(), w0 = words(file, i + 1);
    const boxes = (await showPage(t, i)).filter((b) => b.ids);
    const L = await t.eval((i) => window.__ls.doc.pages[i]._textModel.lines.map((l) => ({ id: l.id, text: l.text, ...window.__lsEditBoxes.lines(window.__ls.doc.pages.indexOf(window.__ls.doc.pages[i])).find((x) => x.id === l.id) })), i);
    assert(L.length === cells.length && cells.every((c) => L.some((l) => l.text === c)), `${pg.name}: a line per cell: ${JSON.stringify(L.map((l) => l.text))}`);
    const at = (c) => L.find((l) => l.text === c);
    const boxOf = (c) => boxes.find((b) => b.ids.includes(at(c).id));
    const undo = async () => {
      for (let k = 0; k < 30 && (await t.eval((i) => window.__ls.doc.pages[i].objects.length, i)); k++) await t.eval(() => window.__ls.run('undo')), await t.idle(40);
      await showPage(t, i);
    };
    const edit = async (c) => {
      const l = at(c), N = `${c.slice(0, 2)}8${c.slice(3)}`;
      await t.click(i, l.x + l.w / 2, l.y + l.h / 2);
      assert(await t.selectText(c.slice(0, 3)), `${pg.name}: ${c} opens`);
      // (the third character, whatever wraps or turns)
      await t.eval(([c]) => { const s = getSelection(), r = s.getRangeAt(0); r.setStart(r.startContainer, r.startOffset + 2); }, [c]);
      await t.type('8');
      await t.key('Escape');
      return N;
    };
    const check = async (what, edits, moved = null) => {
      const out = TMP + `shared_${pg.name}.pdf`;
      await t.save(out);
      const w1 = words(out, i + 1), all = execFileSync('pdftotext', ['-raw', '-f', String(i + 1), '-l', String(i + 1), out, '-'], { encoding: 'utf8' });
      for (const c of cells) {
        const want = edits.get(c) || c, n = all.split(want).length - 1, old = edits.has(c) ? all.split(c).length - 1 : 0;
        assert(n === 1 && old === 0, `${pg.name}: ${what}: "${want}" ${n} times, the old "${c}" ${old}: ${JSON.stringify(all.split(/\s+/))}`);
        const a = w0.find((w) => w.w === c), b = w1.find((w) => w.w === want);
        if (a && b && !edits.has(c) && c !== moved) assert(Math.abs(a.x - b.x) < 0.6 && Math.abs(a.r - b.r) < 0.6, `${pg.name}: ${what}: "${c}" moved from ${a.x} to ${b.x}`);
        if (a && b && c === moved) assert(Math.abs(b.x - a.x) + Math.abs(b.y - a.y) > 20, `${pg.name}: ${what}: "${c}" is still where it was`);
      }
    };
    for (const c of [cells[0], cells[1], cells.at(-1)]) {
      const N = await edit(c);
      await check(`${c} edited`, new Map([[c, N]]));
      await undo();
    }
    // each half of a row moved
    for (const c of [cells[0], cells[1]]) {
      const b = boxOf(c), g = await grabPoint(t, i, b);
      assert(g, `${pg.name}: an outline to grab at ${c}`);
      await dragBy(t, i, g, [70, 190]);
      const out = TMP + `shared_${pg.name}.pdf`;
      await t.save(out);
      const all = execFileSync('pdftotext', ['-raw', '-f', String(i + 1), '-l', String(i + 1), out, '-'], { encoding: 'utf8' });
      for (const x of cells) assert(all.split(x).length === 2, `${pg.name}: ${c} moved: "${x}" ${all.split(x).length - 1} times`);
      await undo();
    }
    // every cell, one after another
    const edits = new Map();
    for (const c of cells) edits.set(c, await edit(c));
    await check('all edited', edits);
    await undo();
    console.log(`${pg.name}: ${cells.length} cells in ${boxes.length} boxes`);
  }
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
