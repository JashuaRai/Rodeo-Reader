// What removes text, one rule: pixel edits (erase, retype, cut away) remove
// the words under them; things placed on top (an image, a signature) don't in
// a normal Save, and do in a flattened export, which bakes everything. And a
// flattened export keeps text typed with the Text tool searchable, where the
// page shows it.
import { execFileSync } from 'node:child_process';
import { qpdfCheck, py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const text = (pdf) => execFileSync('pdftotext', ['-f', '1', '-l', '1', '-raw', pdf, '-']).toString();

export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const Y = (y) => 792 - y;
  // retype a word
  await t.tool('text');
  await t.click(0, 130, Y(607));
  assert(await t.selectText('Eleanor'), 'no Eleanor');
  await t.type('Margaret');
  await t.key('Escape');
  // an opaque image placed over "Harborview Logistics Group" (the heading)
  await t.eval(() => {
    const c = document.createElement('canvas');
    c.width = 400; c.height = 60;
    const g = c.getContext('2d');
    g.fillStyle = '#2050c0';
    g.fillRect(0, 0, 400, 60);
    window.__ls.addImageObject(c, 270, 30, { page: window.__ls.doc.pages[0], x: 66, y: 70 });
  });
  await t.idle();
  const normal = OUT + 'p151_normal.pdf', flat = OUT + 'p151_flat.pdf';
  await t.save(normal);
  await t.save(flat, true);
  qpdfCheck(normal);
  qpdfCheck(flat);
  const tn = text(normal), tf = text(flat);
  console.log(JSON.stringify({ normal: tn.slice(0, 120), flat: tf.slice(0, 200) }));
  assert(tn.includes('Margaret') && !tn.includes('Eleanor'), 'normal save: the retyped word');
  assert(tn.includes('Harborview'), 'normal save: a placed image removed the text under it');
  assert(tf.includes('Margaret'), 'flattened: the retyped word is not searchable');
  assert(!tf.includes('Harborview') && !tf.includes('Eleanor'), 'flattened: covered or replaced text is still searchable');
  // where the page shows it
  const at = py(`import sys,json,pdfplumber
p=pdfplumber.open(sys.argv[1]).pages[0]
w=[x for x in p.extract_words() if x['text'].startswith('Margaret')]
print(json.dumps([round(w[0]['x0']),round(w[0]['top'])] if w else None))`, flat);
  console.log('Margaret at', JSON.stringify(at));
  assert(at && Math.abs(at[0] - 96) < 12 && Math.abs(at[1] - 183) < 12, 'flattened: the text layer is not over the word: ' + JSON.stringify(at));
};
