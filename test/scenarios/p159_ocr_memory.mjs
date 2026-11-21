// Memory stays flat over a long Recognize Text run: the tab's memory after OCR of
// 100 unique 300 dpi scan pages is about what it is after 20 (pdf.js decoded images
// are released as each page completes).
import { benchPdf } from '../ocrbench.mjs';
const MB = 2 ** 20;
export default async ({ launch }) => {
  const t = await launch(benchPdf(100), { timeout: 120000 });
  const mem = async () => {
    await t.win.waitForTimeout(1500);
    const pid = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getOSProcessId());
    return t.app.evaluate(({ app }, pid) => app.getAppMetrics().find((m) => m.pid === pid).memory.workingSetSize * 1024, pid);
  };
  const m0 = await mem();
  const run = (a, b) => t.eval(async ([a, b]) => { const j = window.__lsOcr.start(window.__ls.doc.pages.slice(a, b)); await j.promise; return { ocred: j.ocred, failed: j.failed.length }; }, [a, b]);
  const r1 = await run(0, 20);
  const m20 = await mem();
  const r2 = await run(20, 100);
  const m100 = await mem();
  console.log(`tab memory: open ${(m0 / MB).toFixed(0)} MB, after 20 pages ${(m20 / MB).toFixed(0)} MB, after 100 pages ${(m100 / MB).toFixed(0)} MB (${r1.ocred + r2.ocred} read, ${r1.failed + r2.failed} failed); ${((m100 - m20) / MB / 80).toFixed(2)} MB per page past 20`);
  if (r1.ocred + r2.ocred !== 100) throw new Error('not all pages read');
  // a decoded 300 dpi letter page is ~33 MB: keeping them would add gigabytes
  if (m100 - m20 > 200 * MB) throw new Error(`memory grew ${((m100 - m20) / MB).toFixed(0)} MB over 80 more pages`);
};
