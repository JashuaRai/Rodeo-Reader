// What removes text, one rule: pixel edits (erase, retype, cut away) remove
// the words under them; things placed on top (an image, a signature) don't in
// a normal Save, and do in a flattened export, which bakes everything. And a
// flattened export keeps text typed with the Text tool searchable, where the
// page shows it, and only the characters still showing in it: an image placed
// over typed text hides those characters (all of a word, or half of one).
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
  // typed text on blank paper, then images over it: all of one word, and
  // the first word of another line
  await t.tool('addtext'); // (w5-i: boxes on blank paper come from Add Text)
  await t.click(0, 100, Y(60));
  await t.type('COVEREDTYPED');
  await t.key('Escape');
  await t.click(0, 100, Y(30));
  await t.type('HALFTYPED KEEPTYPED');
  await t.key('Escape');
  await t.idle();
  const covers = await t.eval(async () => {
    const { layoutText, runWidth } = await import('./js/render.js');
    const pg = window.__ls.doc.pages[0];
    const typed = pg.objects.filter((o) => o.kind === 'text' && /TYPED/.test(o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('')));
    const out = [];
    for (const o of typed) {
      const lay = layoutText(o), ln = lay.lines[0], r = ln.runs.find((x) => x.text);
      const half = r.text.startsWith('HALF');
      const w = half ? runWidth({ ...r, text: 'HALFTYPED' }) : r.w;
      const c = document.createElement('canvas');
      c.width = 200; c.height = 50;
      const g = c.getContext('2d');
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, 200, 50);
      // 2 pt past the word's ink box
      const box = { x: ln.x + r.x - 2, y: ln.baseline - r.style.size - 2, w: w + 4, h: r.style.size * 1.3 + 4 };
      window.__ls.addImageObject(c, box.w, box.h, { page: pg, x: box.x, y: box.y });
      out.push(box);
    }
    return out;
  });
  assert(covers.length === 2, 'typed text objects: ' + JSON.stringify(covers) + JSON.stringify(await t.eval(() => window.__ls.doc.pages[0].objects.map((o) => [o.kind, o.x, o.y, o.lines?.map((l) => l.runs.map((r) => r.text).join('|'))]))));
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
  // the whole edited address block, once, and nothing of the old one beside it
  const lay = execFileSync('pdftotext', ['-f', '1', '-l', '1', '-layout', flat, '-']).toString().split('\n').map((l) => l.trim());
  const block = ['Ms. Margaret Whitfield', 'Director of Procurement', 'Marston Medical Supply, Inc.', '882 Riverside Drive', 'Richmond, VA 23219'];
  const at0 = lay.indexOf(block[0]);
  assert(at0 >= 0 && block.every((l, k) => lay[at0 + k] === l), 'flattened: the edited address block: ' + JSON.stringify(lay.slice(Math.max(0, at0 - 1), at0 + 8)));
  for (const w of ['Director', 'Procurement', 'Marston', 'Riverside', 'Margaret']) assert(lay.join('\n').split(w).length - 1 === 1, `flattened: "${w}" ${lay.join('\n').split(w).length - 1} times`);
  assert(!tf.includes('COVEREDTYPED') && !tf.includes('HALFTYPED') && tf.includes('KEEPTYPED'), 'flattened: typed text under an image: ' + JSON.stringify(tf));
  assert(tn.includes('COVEREDTYPED') && tn.includes('HALFTYPED KEEPTYPED'), 'normal save: typed text under an image must stay: ' + JSON.stringify(tn));
  // where the page shows it
  const at = py(`import sys,json,pdfplumber
p=pdfplumber.open(sys.argv[1]).pages[0]
w=[x for x in p.extract_words() if x['text'].startswith('Margaret')]
print(json.dumps([round(w[0]['x0']),round(w[0]['top'])] if w else None))`, flat);
  console.log('Margaret at', JSON.stringify(at));
  assert(at && Math.abs(at[0] - 96) < 12 && Math.abs(at[1] - 183) < 12, 'flattened: the text layer is not over the word: ' + JSON.stringify(at));
};
