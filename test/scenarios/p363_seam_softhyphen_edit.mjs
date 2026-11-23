// W6 seam (k-ocr's pdf.js worker keeps U+00AD in a page's text; i-edit2 moves and edits the
// page's own paragraphs): a paragraph whose first line ends in a soft hyphen
// (`routine inspec­` / `tion complete`, post_hyphens.pdf page 1, vector). Before anything,
// Find finds `inspection` on it (k-ocr's p352). Then, each from the file as opened:
// (Find counts are held to the file as opened: page 2 paints the same words over a scan.)
//  - moved as a block (Edit Text, drag its outline): the text object reads the word whole,
//    Find still finds `inspection` as often and `inspec tion` not at all, in the session and in
//    the saved file reopened; nothing is found at the old place;
//  - opened and edited (a word typed at its end): the same;
//  - the editor opened on it shows the word's two halves with no space between them;
//  - its edit box holds the two lines and nothing else;
//  - moved as a block and then edited: the same as each alone.
import { assert, grabPoint, dragBy } from './lib_blocks.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';
import { findCount } from './lib_find.mjs';
import { TMP } from '../tmp.mjs';

const FILE = 'test/fixtures/post_hyphens.pdf';
const objText = (t) => t.eval(() => window.__ls.doc.pages[0].objects.filter((o) => o.kind === 'text').map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('\n')));
let base = null;
async function counts(t, tag, fails) {
  const one = await findCount(t, 'inspection'), split = await findCount(t, 'inspec tion');
  await t.key('Escape');
  base ??= one;
  if (one !== base) fails.push(`${tag}: Find 'inspection' ${one}, want ${base} (as opened)`);
  if (split !== 0) fails.push(`${tag}: Find 'inspec tion' ${split}, want 0`);
  return one;
}
async function block(t) {
  await t.tool('text');
  await t.eval(() => window.__lsGuides.set(false));
  const boxes = await showPage(t, 0);
  const frames = await t.eval(() => window.__lsEditBoxes.frames(0));
  const b = boxes.find((x) => x.kind === 'text' && x.ids?.some((id) => frames.find((f) => f.id === id)?.text.includes('inspec')));
  return { b, frames };
}
async function savedCounts(t, tag, fails) {
  const out = TMP + `p363_${tag}.pdf`;
  await t.save(out);
  const r = await t.launch2(out);
  await counts(r, tag + ' (saved, reopened)', fails);
  await r.close();
}

export default async ({ launch }) => {
  const fails = [];
  // 1. as opened
  let t = await launch(FILE);
  t.launch2 = launch;
  await counts(t, 'as opened', fails);

  // 2. moved as a block
  let { b, frames } = await block(t);
  assert(b, 'the paragraph with the soft hyphen has an editable box');
  // its edit box holds both lines (the word's two halves), and no other
  const texts = b.ids.map((id) => frames.find((f) => f.id === id)?.text);
  if (texts.length !== 2 || !/inspec\u00ad$/.test(texts[0]) || !/^tion complete$/.test(texts[1])) fails.push('edit box: the paragraph\'s box holds ' + JSON.stringify(texts));
  const grab = await grabPoint(t, 0, b);
  assert(grab, 'its outline grabs it');
  await dragBy(t, 0, grab, [40, 120]);
  const moved = await objText(t);
  assert(moved.length === 1, 'the move made one text object: ' + JSON.stringify(moved));
  if (/inspec[^\S\n]+\n?tion|inspec­[^\S\n]/.test(moved[0])) fails.push('moved: the text object splits the word: ' + JSON.stringify(moved[0]));
  await counts(t, 'moved', fails);
  await savedCounts(t, 'moved', fails);
  // the moved block opened and edited (w5-i keeps line positions through it, w5-k the word)
  const o = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.find((o) => o.kind === 'text'); return { x: o.x, y: o.y, w: o.w, h: o.h }; });
  await t.tool('text');
  await t.click(0, o.x + o.w / 2, o.y + o.h - 5);
  assert(await t.eval(() => window.__ls.editor.isOpen), 'the moved block opens');
  await t.key('End');
  await t.type(' again');
  await t.key('Escape');
  await t.idle();
  const both = await objText(t);
  if (both.length !== 1 || !/again/.test(both[0])) fails.push('moved then edited: ' + JSON.stringify(both));
  if (/inspec[^\S\n]+\n?tion|inspec\u00ad[^\S\n]/.test(both[0])) fails.push('moved then edited: the word is split: ' + JSON.stringify(both[0]));
  await counts(t, 'moved then edited', fails);
  await savedCounts(t, 'moved_edited', fails);
  await t.close();

  // 3. opened in the editor, a word typed at its end, committed
  t = await launch(FILE);
  t.launch2 = launch;
  ({ b } = await block(t));
  await t.click(0, b.x + b.w - 2, b.y + b.h - 4);
  assert(await t.eval(() => !!window.__ls.editor.active), 'a click in the paragraph opens it');
  const shown = (await t.editorText()).join('\n');
  if (/inspec[^\S\n]+\n?tion|inspec­[^\S\n]/.test(shown)) fails.push('editor: shows the word split: ' + JSON.stringify(shown));
  await t.key('End');
  await t.type(' today');
  await t.key('Escape');
  await t.idle();
  const edited = await objText(t);
  if (!edited.some((s) => /today/.test(s))) fails.push('edited: the typed word is not in a text object: ' + JSON.stringify(edited));
  if (edited.some((s) => /inspec[^\S\n]+\n?tion|inspec­[^\S\n]/.test(s))) fails.push('edited: the text object splits the word: ' + JSON.stringify(edited));
  await counts(t, 'edited', fails);
  await savedCounts(t, 'edited', fails);
  await t.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p363 ok');
};
