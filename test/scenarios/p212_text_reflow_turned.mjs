// Paragraphs at an angle (90°, 12°), on a /Rotate page, and on a scan re-wrap
// along their own baseline; the committed text lays out where the editor
// showed it, the first baseline stays anchored, and a scan paragraph keeps
// its scan look on the new lines.
import { assert, FIX, truth, shown, select, commitSame, objLines, scrollTo } from './lib_reflow.mjs';

const anchor = (t, page, id) => t.eval(async ([page, id]) => {
  const { anchorOf } = await import('./js/texteditor.js');
  return anchorOf(window.__ls.doc.pages[page].objects.find((o) => o.id === id));
}, [page, id]);

export default async ({ launch }) => {
  const T = await truth();
  const t = await launch(FIX);
  await t.tool('text');
  const near = (a, b, tol) => Math.abs(a - b) <= tol;

  // [page, click point (page units), truth lines, first baseline start (page units), what]
  const a12 = (12 * Math.PI) / 180;
  const tilt = T.p3.tilt[0];
  const cases = [
    [2, [T.p3.side[0].x - 4, 792 - T.p3.side[0].y - 60], T.p3.side, { x: T.p3.side[0].x, y: 792 - T.p3.side[0].y }, 'sideways (90°)'],
    [2, [tilt.x + 60 * Math.cos(a12) - 3 * Math.sin(a12), 792 - (tilt.y + 60 * Math.sin(a12) + 3 * Math.cos(a12))], T.p3.tilt, { x: tilt.x, y: 792 - tilt.y }, 'tilted (12°)'],
    [3, [100, 792 - T.p4.para[0].y - 3], T.p4.para, { x: T.p4.para[0].x, y: 792 - T.p4.para[0].y }, '/Rotate 90 page'],
  ];
  for (const [page, [x, y], lines, base, what] of cases) {
    await scrollTo(t, page, y);
    await t.click(page, x, y);
    let s = await shown(t);
    assert(s && s.wrap && s.lines.length === lines.length && s.lines.every((l, i) => l.text.trimEnd() === lines[i].text && l.soft === (i < lines.length - 1)), `${what}: opens as one paragraph: ` + JSON.stringify(s));
    assert(await select(t, lines[0].text.slice(0, 12), 0), 'caret');
    await t.type('Here and now, ');
    s = await shown(t);
    assert(s.lines[0].text.startsWith('Here and now, ') && s.lines.length >= lines.length, `${what}: re-wrapped: ` + JSON.stringify(s.lines));
    const { id, worst } = await commitSame(t, page, what, 0.5);
    const at = await anchor(t, page, id);
    console.log(`${what}: ${s.lines.length} lines, worst glyph ${worst.toFixed(2)}, anchor ${at.x.toFixed(1)},${at.y.toFixed(1)}`);
    assert(near(at.x, base.x, 0.6) && near(at.y, base.y, 0.6), `${what}: first baseline stayed at ${base.x},${base.y}: ${at.x},${at.y}`);
    const o = await objLines(t, page, id);
    assert(o.lines.slice(0, -1).every((l) => l.soft), `${what}: committed soft lines: ` + JSON.stringify(o.lines));
  }

  // a scanned paragraph (OCR): re-wraps, keeps the scan look
  const R = T.p1.ragged;
  await scrollTo(t, 4, 792 - R[1].y);
  await t.click(4, 100, 792 - R[1].y);
  let s = await shown(t);
  assert(s && s.wrap && s.lines.length === R.length && s.lines.slice(0, -1).every((l) => l.soft), 'scan paragraph opens as one paragraph: ' + JSON.stringify(s));
  const look = await t.eval(() => { const o = window.__ls.editor.active.obj; return { rasterScale: o.rasterScale, softness: o.softness }; });
  assert(look.rasterScale > 0, 'scan look: ' + JSON.stringify(look));
  assert(await select(t, s.lines[0].text.slice(0, 10), 0), 'caret');
  await t.type('Yesterday, ');
  s = await shown(t);
  assert(s.lines[0].text.startsWith('Yesterday, ') && s.lines[0].text.length < R[0].text.length + 5, 'scan paragraph re-wrapped: ' + JSON.stringify(s.lines));
  const { id } = await commitSame(t, 4, 'scan paragraph', 0.5);
  const o = await t.eval((id) => { const o = window.__ls.doc.pages[4].objects.find((x) => x.id === id); return { rasterScale: o.rasterScale, softness: o.softness, n: o.lines.length, soft: o.lines.filter((l) => l.soft).length }; }, id);
  assert(o.rasterScale === look.rasterScale && o.softness === look.softness && o.soft === o.n - 1, 'committed with the scan look on the new lines: ' + JSON.stringify(o));
  await t.shot('p212_scan');
  console.log(t.errors().join('\n'));
  await t.close();
};
