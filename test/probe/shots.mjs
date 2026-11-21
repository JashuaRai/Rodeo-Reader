// probe: interface screenshots for review, from made-up fixtures only, hidden.
//   env -u ELECTRON_RUN_AS_NODE node test/probe/shots.mjs [outdir]   (default /tmp/lp-shots/)
import { mkdirSync } from 'node:fs';
import { launch } from '../driver.mjs';
import { TMP } from '../tmp.mjs';
import { makeBig } from '../gen/make_big.mjs';
import { caret } from '../scenarios/lib_reflow.mjs';

const DIR = (process.argv[2] || '/tmp/lp-shots/').replace(/\/?$/, '/');
mkdirSync(DIR, { recursive: true });
const root = new URL('../..', import.meta.url).pathname;
const fix = (f) => root + 'test/fixtures/' + f;
const saved = [];
// (a dialog's command stays pending while it is open: no idle wait then)
const shot = async (t, name, idle = true) => {
  if (idle) await t.idle(300);
  else await t.win.waitForTimeout(600);
  await t.win.screenshot({ path: DIR + name + '.png' });
  saved.push(DIR + name + '.png');
};
const find = async (t, q) => {
  await t.eval(() => window.__ls.features.runCommand('search.find'));
  await t.win.fill('#find-q', q);
  await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.done && s.query !== null; }, null, { timeout: 60000 });
  await t.win.waitForTimeout(400);
};
const dialogOpen = (t) => t.win.waitForFunction(() => !!document.querySelector('#modal-root .modal, #modal-root [role=dialog], #modal-root > *'), null, { timeout: 10000 });

// 1-3. a 600-page document: the page sidebar, Find with its results list and a hit
{
  const t = await launch(await makeBig(TMP + 'big600.pdf', 600), { timeout: 120000 });
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[211], false));
  await t.idle(800);
  await shot(t, '01-big-document-sidebar');
  await find(t, 'Synthetic page');
  await t.eval(() => window.__ls.features.runCommand('search.next'));
  await t.eval(() => window.__ls.features.runCommand('search.results'));
  await t.idle(800);
  await shot(t, '02-find-results-and-hit');
  await t.close();
}

// 4-5. a paragraph mid-edit, then committed
{
  const t = await launch(fix('text_reflow.pdf'));
  await t.tool('text');
  await t.click(0, 100, 792 - 740);
  await caret(t, 'The quarterly');
  await t.type('Yesterday, after the inspection, ');
  await shot(t, '03-paragraph-mid-edit');
  await t.key('Escape');
  await t.tool('move');
  await shot(t, '04-paragraph-committed');

  // 6-7. Page Numbers dialog, then the stamped page
  await t.eval(() => { window.__ls.features.runCommand('hf.dialog'); });
  await dialogOpen(t);
  await shot(t, '05-page-numbers-dialog', false);
  await t.key('Escape');
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { bc: 'Page {page} of {total}' } }));
  await t.eval(() => { const a = window.__ls, p = a.doc.pages[0], c = a.toClient(0, 0, p.height - 120); document.getElementById('viewport').scrollBy(0, c.y - 300); });
  await shot(t, '06-stamped-page');

  // 10. the Save result message (Save As into the temp folder)
  const out = TMP + 'shots_saved.pdf';
  await t.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })), out);
  await t.eval(() => window.__ls.run('saveAs'));
  await t.win.waitForFunction(() => /Saved/.test(document.getElementById('toast').textContent) && !document.getElementById('toast').hidden, null, { timeout: 60000 });
  await shot(t, '09-save-result-message');

  // 11. a marquee selection moved
  await t.tool('marquee');
  await t.drag(1, [[70, 60], [330, 160]]);
  await t.drag(1, [[200, 110], [230, 150], [260, 190]]);
  await shot(t, '10-lasso-selection-moved');
  await t.close();
}

// 8-9. Recognize Text: its dialog, then a page after OCR with a Find hit on recognized text
{
  const t = await launch(fix('scanned.pdf'));
  await t.eval(() => { window.__ls.features.runCommand('ocr.recognize'); });
  await dialogOpen(t);
  await shot(t, '07-ocr-dialog', false);
  await t.key('Escape');
  await t.eval(async () => { const j = window.__lsOcr.start(window.__ls.doc.pages, { redo: true }); await j.promise; });
  await t.idle(500);
  const word = await t.eval(() => window.__ls.doc.pages.flatMap((p) => p.ocr?.lines || []).flatMap((l) => l.words).map((w) => w.text.replace(/[^A-Za-z]/g, '')).find((w) => w.length >= 6) || '');
  if (word) await find(t, word);
  await shot(t, '08-after-ocr-find-hit');
  await t.close();
}

console.log(saved.join('\n'));
