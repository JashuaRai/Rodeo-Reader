// Scan clean-up over 100 pages: tab memory stays flat (each result is kept encoded,
// not as a canvas), and the saved file stays within 1.3x of the original.
import { statSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { benchPdf } from '../ocrbench.mjs';
const MB = 2 ** 20;
export default async ({ launch }) => {
  for (const [kind, file] of [['whiten', benchPdf(100)], ['straighten', benchPdf(100, 1.5)]]) {
    const t = await launch(file, { timeout: 120000 });
    const mem = async () => {
      await t.win.waitForTimeout(1500);
      const pid = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getOSProcessId());
      return t.app.evaluate(({ app }, pid) => app.getAppMetrics().find((m) => m.pid === pid).memory.workingSetSize * 1024, pid);
    };
    const fix = (a, b) => t.eval(async ([kind, a, b]) => (await window.__ls.commands['scan.' + kind]({ from: a, to: b })).promise, [kind, a, b]);
    const t0 = Date.now();
    const n20 = await fix(1, 20);
    const m20 = await mem();
    const n100 = await fix(21, 100);
    const ms = Date.now() - t0;
    const m100 = await mem();
    const out = `${TMP}p160_${kind}.pdf`;
    const s0 = Date.now();
    await t.save(out);
    const ratio = statSync(out).size / statSync(file).size;
    console.log(`${kind}: ${n20 + n100} pages in ${(ms / 1000).toFixed(1)} s; tab memory after 20 ${(m20 / MB).toFixed(0)} MB, after 100 ${(m100 / MB).toFixed(0)} MB (${((m100 - m20) / MB / 80).toFixed(2)} MB per page past 20); saved in ${((Date.now() - s0) / 1000).toFixed(1)} s, ${(ratio * 100).toFixed(0)}% of the original size`);
    if (n20 + n100 !== 100) throw new Error(`${kind}: not every page changed`);
    if (m100 - m20 > 200 * MB) throw new Error(`${kind}: memory grew ${((m100 - m20) / MB).toFixed(0)} MB over 80 more pages`);
    if (ratio > 1.3) throw new Error(`${kind}: saved file is ${ratio.toFixed(2)}x the original`);
    if (t.errors().length) throw new Error(t.errors().join('\n'));
    await t.close();
  }
};
