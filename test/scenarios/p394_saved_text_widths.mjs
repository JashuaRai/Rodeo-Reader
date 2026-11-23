// Text Lasso Pro saved is as wide when the file is opened again as it is printed. Save embeds its
// faces on their own em (2048 units for most), pdf.js then gives glyph widths in those units, and
// the editor took them for thousandths: everything edited once and saved opened 2.05 times too
// wide, off the page (the report: the lower group of a big box, an earlier box edited and saved).
// The stack of the report (test/gen/make_spread.py), in a built-in face, Arial, Carlito (and Arial
// Unicode MS, which has no bold, with a bold heading): its lower part edited, saved, reopened:
// every box as printed at four zooms; a second edit and save: Poppler finds every word where it was.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { assert } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { printed } from './lib_printed.mjs';
import { TMP } from '../tmp.mjs';

const words = (file) => [...execFileSync('pdftotext', ['-bbox', file, '-'], { encoding: 'utf8' }).matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="[\d.]+">([^<]*)<\/word>/g)].map((m) => ({ x: +m[1], r: +m[3], y: +m[2], w: m[4] }));
// (Poppler takes a word's top from the face's own ascent, which Save's copy states a little differently: rows to half a line)
export default async ({ launch }) => {
  const names = ['plain', 'arial', 'bigsmall', 'boldstd', 'tz60', 'm6x9', 'm12x9', 'tc05', 'tcneg', 'justarial', 'lownarrow', 'gapstz', ...(existsSync('/System/Library/Fonts/Supplemental/Arial Unicode.ttf') ? ['unicode', 'unicodeb'] : [])].filter((n) => !process.env.P394 || process.env.P394.split(',').includes(n));
  execFileSync('test/.venv/bin/python', ['test/gen/make_spread.py', TMP + 'spread', ...names]);
  for (const n of names) {
    let file = TMP + `spread/${n}.pdf`;
    for (const round of [1, 2]) {
      const t = await launch(file);
      await t.eval(() => window.__lsGuides.set(false));
      await t.tool('text');
      await showPage(t, 0);
      const r = await printed(t, 0, `${n}, ${round === 1 ? 'as made' : 'saved once'}`, { zooms: n === 'arial' ? [1, 1.36, 1.49, 2.16, 3] : [1, 1.49], min: 2 });
      // the heading's last letter replaced (the old build's lower box), then the code lines'
      const at = await t.eval((re) => { const l = window.__ls.doc.pages[0]._textModel.lines.find((l) => new RegExp(re).test(l.text)); return { x: l.x, w: l.w, base: l.baseline }; }, round === 1 ? '^Findings' : 'OLD HINGES');
      const w0 = words(file);
      // (round 1: only the lower part, as its own box was before the big boxes, by a single line and by the whole)
      await t.click(0, at.x + at.w - 3, at.base - 3);
      await t.key('Meta+ArrowRight');
      await t.key('Backspace');
      await t.type('s');
      await t.key('Escape');
      const out = TMP + `spread/${n}-saved${round}.pdf`;
      await t.save(out);
      const errs = t.errors();
      await t.close();
      assert(!errs.length, `${n}: console errors: ` + errs.join('\n'));
      const w1 = words(out);
      let far = 0;
      for (const w of w0) {
        if (/^Findings|HINGES/.test(w.w)) continue;
        const d = Math.min(...w1.filter((q) => q.w === w.w).map((q) => Math.max(Math.abs(q.x - w.x), Math.abs(q.r - w.r), Math.abs(q.y - w.y) > 6 ? 99 : 0)));
        // (a justified line's ends are exact; its words, spread by the editor's own face, to 1.5 inside it)
        assert(d < (/^just/.test(n) ? 1.5 : 1), `${n}, save ${round}: "${w.w}" is ${d} off in the file`);
        far = Math.max(far, d);
      }
      console.log(`${n} ${round}: ${r.opened} openings, worst ${r.worst}; saved words worst ${far.toFixed(2)}`);
      file = out;
    }
    const t = await launch(file);
    await t.tool('text');
    await showPage(t, 0);
    const r = await printed(t, 0, `${n}, saved twice`, { zooms: [1, 1.49], min: 1 });
    console.log(`${n}: saved twice: ${r.opened} openings, worst ${r.worst}`);
    await t.close();
  }
};
