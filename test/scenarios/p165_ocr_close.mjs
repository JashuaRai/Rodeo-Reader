// Closing a document while Recognize Text runs on it: the run stops when the close
// starts (before the prompt), so a Save chosen at the prompt saves the results applied so
// far and the tab closes; nothing keeps arriving to make it "changed while saving". The
// same for a background tab.
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { benchPdf } from '../ocrbench.mjs';

export default async ({ launch }) => {
  for (const background of [false, true]) {
    const f = `${TMP}p165_${background ? 'bg' : 'front'}.pdf`;
    copyFileSync(benchPdf(40), f);
    const t = await launch(f, { timeout: 60000 });
    // the close prompt answers Save (main's own dialog, replaced for the test)
    await t.app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('confirm-close');
      ipcMain.handle('confirm-close', () => 0);
    });
    const before = statSync(f).mtimeMs;
    const r = await t.eval(async (background) => {
      const ls = window.__ls, doc = ls.doc, j = window.__lsOcr.start(doc.pages);
      // (once some results are in: the tab is Edited)
      while (j.ocred < 2) await new Promise((r) => setTimeout(r, 20));
      const tab = ls.tabs.find((x) => x.doc === doc);
      if (background) await ls.run('newTab');
      // its own close button (closeTab of that tab), the prompt then answering Save
      document.querySelectorAll('#tabs .tab')[ls.tabs.indexOf(tab)].querySelector('.x').click();
      await j.promise;
      for (let k = 0; k < 400 && ls.tabs.includes(tab) && document.getElementById('toast').hidden; k++) await new Promise((r) => setTimeout(r, 50));
      await new Promise((r) => setTimeout(r, 300));
      return { open: ls.tabs.some((x) => x.doc === doc), cancelled: j.cancelled, done: j.done, toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent };
    }, background);
    const saved = existsSync(f) && statSync(f).mtimeMs > before;
    console.log(`${background ? 'background' : 'front'} tab closed mid-run:`, JSON.stringify(r), '| saved', saved);
    if (r.open) throw new Error(`the tab didn't close: ${r.toast}`);
    if (!r.cancelled || r.done >= 40) throw new Error('the run went on after its document closed');
    if (!saved) throw new Error('Save at the close prompt did not write the file');
    if (t.errors().length) throw new Error(t.errors().join('\n'));
    await t.close();
  }
};
