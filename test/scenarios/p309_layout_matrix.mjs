// W5-I review round 2, section B: each layout through (1) a move, (2) an edit that keeps the
// line count, (3) an edit that adds a line, (4) open and close, and (2) and (3) again after a
// move. Untouched lines keep their own baseline and start, on screen (layoutText, what Save
// writes); the uneven-gap layouts are also checked in the saved file (p308 section 5 and below).
// Layouts: uneven gaps (fixed lines), a wrapped paragraph with uneven gaps, an indented first
// line, a hanging indent, a larger first line, raised and lowered marks, justified, centred and
// right-aligned paragraphs, list items, a table column. M_ONLY=name runs one.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { allLayouts, makeFile, modelLines, objLines } from './lib_layouts.mjs';
import { assert, grabPoint, dragBy } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';

const norm = (s) => s.replace(/\s+/g, ' ').trim();
// every line of `before` whose words are still a line of `after` (and, if given, only the
// lines before index `upTo`): the same baseline and start, moved by (dx, dy)
function samePlaces(what, before, after, dx, dy, { skipX = false, only = null } = {}) {
  const bad = [];
  let j = 0;
  for (const [i, b] of before.entries()) {
    if (only && !only(i, b)) continue;
    const k = after.findIndex((a, n) => n >= j && norm(a.text).startsWith(norm(b.text).slice(0, Math.max(6, norm(b.text).length - 2))));
    if (k < 0) { bad.push(`"${b.text.slice(0, 20)}" not found`); continue; }
    j = k + 1;
    const a = after[k];
    if (Math.abs(a.base - b.base - dy) > 0.3) bad.push(`"${b.text.slice(0, 16)}" baseline ${a.base.toFixed(2)} want ${(b.base + dy).toFixed(2)}`);
    if (!skipX && Math.abs(a.x - b.x - dx) > 0.8) bad.push(`"${b.text.slice(0, 16)}" x ${a.x.toFixed(2)} want ${(b.x + dx).toFixed(2)}`);
  }
  assert(!bad.length, `${what}: ${bad.join('; ')}`);
}

export default async ({ launch }) => {
  const all = await allLayouts();
  const names = process.env.M_ONLY ? process.env.M_ONLY.split(',') : Object.keys(all);
  const DX = 51, DY = 201;
  for (const name of names) {
    const file = await makeFile(name, all[name]);
    const t = await launch(file);
    await t.eval(() => window.__lsGuides.set(false));
    await t.tool('text');
    const boxes = (await showPage(t, 0)).filter((b) => b.ids);
    const box = boxes.sort((a, c) => c.ids.length - a.ids.length || a.y - c.y)[0];
    const model = (await modelLines(t)).filter((l) => box.ids.includes(l.id));
    const sx = name === 'centred' || name === 'right'; // (their lines' starts follow the alignment)
    const back = async () => {
      for (let k = 0; k < 4 && (await t.eval(() => window.__ls.doc.pages[0].objects.length)); k++) {
        await t.eval(() => window.__ls.run('undo'));
        await t.idle(80);
      }
      await showPage(t, 0);
    };
    // (a word, then a new line: fixed lines don't wrap, so the line comes from Enter)
    const addLine = async () => {
      await t.type(' more');
      await t.key('Enter');
      await t.type('An added line');
    };
    const lastLine = (L) => L.reduce((m, l) => (l.base > m.base ? l : m));
    const clickEnd = async (x, y) => {
      await t.click(0, x, y);
      await t.key('Meta+ArrowRight');
      await t.idle(50);
    };
    // the end of the block's last line, before any change
    const ml = lastLine(model), mw = (await t.eval(() => window.__lsEditBoxes.lines(0))).find((l) => l.id === ml.id);
    // (1) a move
    const g = await grabPoint(t, 0, box);
    assert(g, `${name}: the block has an outline`);
    await dragBy(t, 0, g, [DX, DY]);
    let after = await objLines(t);
    samePlaces(`${name} (1) move`, model, after, DX, DY);
    // (2) after the move: an edit that keeps the line count (a short word at the end of the last line)
    let L = lastLine(after);
    await clickEnd(L.x + 2, L.base - 4);
    await t.type(' Q');
    await t.key('Escape');
    let after2 = await objLines(t);
    assert(after2.length === after.length, `${name} (2) after a move: the line count changed: ${after.length} -> ${after2.length}`);
    samePlaces(`${name} (2) after a move`, model, after2, DX, DY, { skipX: sx, only: (i, b) => b !== ml || !sx });
    await back();
    // (3) after a move: an edit that adds a line
    await dragBy(t, 0, g, [DX, DY]);
    after = await objLines(t);
    L = lastLine(after);
    await clickEnd(L.x + 2, L.base - 4);
    await addLine();
    await t.key('Escape');
    after2 = await objLines(t);
    assert(after2.length > after.length, `${name} (3) after a move: no line was added`);
    samePlaces(`${name} (3) after a move`, model, after2, DX, DY, { skipX: sx, only: (i, b) => b !== ml });
    await back();
    // (2) in place
    await clickEnd(mw.x + 2, mw.y + mw.h / 2);
    await t.type(' Q');
    await t.key('Escape');
    after2 = await objLines(t);
    assert(after2 && after2.length === model.length, `${name} (2): the line count changed: ${model.length} -> ${after2?.length}`);
    samePlaces(`${name} (2) edit, same lines`, model, after2, 0, 0, { skipX: sx, only: (i, b) => b !== ml || !sx });
    if (name === 'wrappedUneven' || name === 'uneven') {
      // (and in the saved file: each line's baseline)
      const out = TMP + `p309_${name}_edited.pdf`;
      await t.save(out);
      const xml = execFileSync('pdftotext', ['-bbox', out, '-'], { encoding: 'utf8' });
      const ys = model.map((m) => {
        const w0 = m.text.split(' ')[0];
        const hit = [...xml.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">([^<]*)<\/word>/g)].find((x) => x[4] === w0 && Math.abs(+x[1] - m.x) < 2);
        return hit ? +hit[3] : null;
      });
      const gaps = ys.slice(1).map((y, i) => +(y - ys[i]).toFixed(1));
      const want = model.slice(1).map((m, i) => +(m.base - model[i].base).toFixed(1));
      assert(gaps.every((gp, i) => Math.abs(gp - want[i]) < 0.6), `${name} (2) saved: gaps ${JSON.stringify(gaps)} want ${JSON.stringify(want)}`);
    }
    await back();
    // (3) in place
    await clickEnd(mw.x + 2, mw.y + mw.h / 2);
    await addLine();
    await t.key('Escape');
    after2 = await objLines(t);
    assert(after2.length > model.length, `${name} (3): no line was added`);
    samePlaces(`${name} (3) edit, a line added`, model, after2, 0, 0, { skipX: sx, only: (i, b) => b !== ml });
    await back();
    // (4) open and close: nothing changes
    const p0 = await t.eval(() => JSON.stringify([window.__ls.doc.pages[0].layers.length, window.__ls.doc.pages[0].objects.length]));
    await t.click(0, mw.x + 2, mw.y + mw.h / 2);
    assert(await t.eval(() => window.__ls.editor.isOpen), `${name} (4): it opens`);
    await t.key('Escape');
    assert((await t.eval(() => JSON.stringify([window.__ls.doc.pages[0].layers.length, window.__ls.doc.pages[0].objects.length]))) === p0, `${name} (4): open and close changed the page`);
    console.log(`ok ${name}`);
    const errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
};
