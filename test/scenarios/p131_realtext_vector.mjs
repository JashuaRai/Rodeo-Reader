// Edited text on a vector page is saved as real text in the document's own
// embedded font (Carlito subset in word_letter.pdf), with a ToUnicode map, and
// the saved page looks like the screen.
import { qpdfCheck, pdftext } from '../pdfcheck.mjs';
import { parity, textBounds, pageInfo, pdfkitCheck } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const Y = (y) => 792 - y;
  await t.tool('text');
  await t.click(0, 130, Y(607));
  assert(await t.selectText('Eleanor'), 'no Eleanor');
  await t.type('Margaret');
  await t.key('Escape');
  await t.click(0, 498, Y(386));
  assert(await t.selectText('$42.00'), 'no $42.00');
  await t.type('$57.25 more words that make the line reflow');
  await t.key('Escape');
  const out = OUT + 'p131_vector.pdf';
  await t.save(out);
  qpdfCheck(out);
  const info = pageInfo(out, 1);
  console.log(JSON.stringify(info.fonts));
  const ours = Object.values(info.fonts).filter((f) => f.subtype === '/Type0' && /OpenType/.test(f.file || ''));
  assert(ours.length, 'no embedded Type0 font');
  assert(ours.every((f) => f.tounicode), 'no ToUnicode');
  // (the longer line re-wraps in its paragraph: f-textedit's reflow; integ)
  const txt = pdftext(out).replace(/\s+/g, ' ');
  for (const w of ['Margaret', '$57.25 more words']) assert(txt.includes(w), 'pdftotext misses ' + w);
  // Preview's engine renders it and reads the new words
  pdfkitCheck(out, { 1: ['Margaret', '$57.25 more words'] });
  for (const [k, r] of (await textBounds(t, 0)).entries()) {
    const p = await parity(t, out, 0, r, 4, 60, OUT + 'p131_' + k);
    console.log('parity', JSON.stringify(p));
    assert(p.share < 0.004, 'saved text differs from the screen: ' + JSON.stringify(p));
  }
  console.log('images on page', info.images);
  assert(info.images === 0, 'patches over blank paper were kept: ' + info.images);
  assert(!t.errors().length, t.errors().join('\n'));
};
