// W6 seam: i-edit2's Add Text and block moves on a recognized page, with k-ocr's Find (a
// recognized page indexed from its saved form). After each step Find in the session equals
// Find on the normal Save and on Export Flattened, each reopened, word for word and phrase by
// phrase, each highlight on its word (lib_session_saved.mjs compareSaved), and:
// - post_fresh_clean page 1 (a scan, recognized): a box typed with Add Text is found; moved by
//   its outline, it is found at its new place and nowhere else; a recognized line moved as a
//   block (its picture lifted, its words not carried: README) leaves no hit at its old place;
//   Undo brings the line's hits back;
// - post_hyphens page 2 (painted text over a scan, recognized): the painted paragraph moved as
//   a block is found once, at its new place, not also at the old one.
import { assert, grabPoint, dragBy } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { compareSaved, recognize } from './lib_session_saved.mjs';
import { settled } from './lib_find.mjs';

// the hits of q on page i: the centres of their first quads (page units)
const hitsAt = async (t, i, q) => {
  await t.eval(() => window.__ls.run('search.find'));
  const nq = await t.eval(async (q) => (await import('./js/features/search-index.js')).normalizeQuery(q).text, q);
  await t.win.fill('#find-q', q);
  await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query === q && s.done && s.last.done; }, nq, { timeout: 30000, polling: 40 });
  await settled(t);
  const out = await t.eval((i) => window.__ls.search.quads(i).map((qs) => qs[0] && { x: (qs[0][0] + qs[0][4]) / 2, y: (qs[0][1] + qs[0][5]) / 2 }), i);
  await t.eval(() => window.__ls.run('search.close'));
  return out;
};
const inRect = (p, r, e = 2) => p && p.x >= r.x - e && p.x <= r.x + r.w + e && p.y >= r.y - e && p.y <= r.y + r.h + e;

export default async ({ launch, OUT }) => {
  const fails = [], tally = { n: 0, checked: 0, unchecked: 0 };
  const opts = { fails, tally, OUT, tag: 'p365' };

  // 1. a scan, recognized
  let t = await launch('test/fixtures/post_fresh_clean.pdf');
  assert((await recognize(t, [0])) === 1, 'page 1 recognized');
  await t.eval(() => window.__lsGuides.set(false));
  const lines = await t.eval(() => window.__ls.doc.pages[0].ocr.lines.filter((l) => l.words?.length >= 2).map((l) => ({ text: l.words.map((w) => w.text).join(' '), x: l.x, y: l.y, w: l.w, h: l.h })));
  assert(lines.length >= 2, 'recognized lines: ' + JSON.stringify(lines));
  const k = { file: 'post_fresh_clean', pages: [0], phrases: ['zebra quokka', 'zebra', ...lines.map((l) => l.text)] };
  await t.tool('addtext');
  await t.click(0, 120, 520);
  await t.type('zebra quokka');
  await t.key('Escape');
  await t.idle(300);
  await compareSaved(t, { ...k, expect: { 'zebra quokka': 1 } }, 'typed with Add Text', opts);
  // the typed box moved by its outline
  await t.tool('text');
  let boxes = await showPage(t, 0);
  const tb = boxes.find((b) => b.obj);
  assert(tb, 'the typed box has an editable box');
  let g = await grabPoint(t, 0, tb);
  assert(g, 'its outline grabs it');
  await dragBy(t, 0, g, [180, -40]);
  const moved = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.find((o) => o.kind === 'text'); return o && { x: o.x, y: o.y, w: o.w, h: o.h }; });
  let hits = await hitsAt(t, 0, 'zebra quokka');
  if (hits.length !== 1 || !inRect(hits[0], moved)) fails.push(`typed box moved: 'zebra quokka' ${JSON.stringify(hits)}, want one inside ${JSON.stringify(moved)}`);
  if (hits.some((h) => inRect(h, tb))) fails.push(`typed box moved: a hit at its old place ${JSON.stringify(tb)}`);
  await compareSaved(t, { ...k, expect: { 'zebra quokka': 1 } }, 'typed box moved', opts);
  // a recognized line moved as a block
  boxes = await showPage(t, 0);
  const L = lines[0];
  const lb = boxes.find((b) => b.kind !== 'object' && !b.obj && Math.abs(b.y - L.y) < L.h && Math.abs(b.x - L.x) < L.h);
  assert(lb, 'the recognized line has an editable box: ' + JSON.stringify({ L, boxes }));
  g = await grabPoint(t, 0, lb);
  assert(g, 'its outline grabs it');
  const before = await hitsAt(t, 0, L.text);
  await dragBy(t, 0, g, [0, 260]);
  hits = await hitsAt(t, 0, L.text);
  if (hits.some((h) => inRect(h, lb))) fails.push(`recognized line moved: '${L.text}' still hit at its old place: ${JSON.stringify(hits)}`);
  console.log(`  ('${L.text}': ${before.length} hits before the move, ${hits.length} after: the lifted picture carries no text)`);
  await compareSaved(t, k, 'recognized line moved', opts);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  hits = await hitsAt(t, 0, L.text);
  if (hits.length !== before.length) fails.push(`recognized line moved, undone: ${hits.length} hits, want ${before.length}`);
  await compareSaved(t, k, 'recognized line moved, undone', opts);
  await t.close();

  // 2. painted text over a scan, recognized: the paragraph moved as a block
  t = await launch('test/fixtures/post_hyphens.pdf');
  assert((await recognize(t, [1])) === 1, 'post_hyphens page 2 recognized');
  await t.eval(() => window.__lsGuides.set(false));
  await t.tool('text');
  boxes = await showPage(t, 1);
  const frames = await t.eval(() => window.__lsEditBoxes.frames(1));
  const pb = boxes.find((b) => b.ids?.some((id) => frames.find((f) => f.id === id)?.text.includes('view the file')));
  assert(pb, 'the painted paragraph has a box: ' + JSON.stringify(frames.map((f) => f.text)));
  g = await grabPoint(t, 1, pb);
  assert(g, 'its outline grabs it');
  const k2 = { file: 'post_hyphens', pages: [1], phrases: ['review the file', 'view the file', 'please'] };
  const b0 = await hitsAt(t, 1, 'view the file');
  await dragBy(t, 1, g, [150, 300]);
  hits = await hitsAt(t, 1, 'view the file');
  if (hits.length !== b0.length) fails.push(`painted paragraph moved: 'view the file' ${hits.length} hits, ${b0.length} before`);
  if (hits.some((h) => inRect(h, pb))) fails.push(`painted paragraph moved: a hit at its old place: ${JSON.stringify(hits)}`);
  await compareSaved(t, { ...k2, expect: { 'view the file': 1 } }, 'painted paragraph moved', opts);
  await t.close();
  console.log(`highlights: ${tally.checked} checked, ${tally.unchecked} unchecked`);
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p365 ok');
};
