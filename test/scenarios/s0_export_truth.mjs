// End-to-end truth check: edit text, save, rasterize the saved PDF with
// Ghostscript, OCR it with the app's own Vision helper, and assert the new
// text is there and the old text is gone.
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
const tmp = mkdtempSync(`${TMP}ls_truth-`); // own folder, so parallel runs don't share files
const ocr = (pdf, page = 1) => {
  execFileSync('gs', ['-q', '-sDEVICE=png16m', '-r200', `-dFirstPage=${page}`, `-dLastPage=${page}`, '-o', tmp + '/page.png', pdf]);
  return JSON.parse(execFileSync(new URL('../../bin/lsocr', import.meta.url).pathname, [tmp + '/page.png']).toString()).lines.map((l) => l.text).join('\n');
};
const cases = [
  ['test/fixtures/word_letter.pdf', [[0, 130, 792 - 607, 'Eleanor', 'Margaret', 'embedded']]],
  ['test/fixtures/clean_mixed.pdf', [[0, 180, 792 - 636, '$4,872,350', '$9,999,999', null], [0, 420, 792 - 500, '$1,250,000', '$2,500,000', null]]],
  ['test/fixtures/scanned.pdf', [[0, 120, 185, 'Eleanor', 'Margaret', null]]],
];
export default async ({ launch }) => {
  for (const [file, edits] of cases) {
    const t = await launch(file);
    await t.tool('text');
    for (const [pg, x, y, find, rep, src] of edits) {
      await t.click(pg, x, y);
      if (!(await t.selectText(find))) throw new Error(`${file}: "${find}" not in editor`);
      await t.type(rep);
      if (src) {
        const s = await t.eval(() => window.__ls.editor.active.obj.style.source);
        if (s !== src) throw new Error(`${file}: font source ${s}, expected ${src}`);
      }
      await t.key('Escape');
    }
    const out = tmp + '/out.pdf';
    await t.save(out);
    await t.close();
    const text = ocr(out);
    for (const [, , , find, rep] of edits) {
      if (!text.includes(rep)) throw new Error(`${file}: saved PDF lacks "${rep}"\n${text}`);
      if (text.includes(find)) throw new Error(`${file}: saved PDF still shows "${find}"\n${text}`);
    }
    console.log('ok', file);
  }
};
