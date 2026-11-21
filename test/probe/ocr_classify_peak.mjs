// Peak tab memory while deciding what every page of a file needs (numbers only).
//   LP_OCR_FILE=... env -u ELECTRON_RUN_AS_NODE node test/driver.mjs test/probe/ocr_classify_peak.mjs
import { statSync } from 'node:fs';
const FILE = process.env.LP_OCR_FILE, MB = 2 ** 20, CONTROL = !!process.env.LP_OCR_CONTROL; // CONTROL: same timing, nothing classified
export default async ({ launch }) => {
  const t = await launch(FILE, { timeout: 600000 });
  const pid = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getOSProcessId());
  const now = () => t.app.evaluate(({ app }, pid) => app.getAppMetrics().find((m) => m.pid === pid).memory.workingSetSize * 1024, pid);
  await t.win.waitForTimeout(8000);
  const m0 = await now();
  let peak = 0, on = true;
  const sample = (async () => { while (on) { peak = Math.max(peak, await now()); await new Promise((r) => setTimeout(r, 50)); } })();
  const ms = await t.eval(async (control) => { const t0 = performance.now(); if (control) await new Promise((r) => setTimeout(r, 1500)); else for (const p of window.__ls.doc.pages) await window.__lsOcr.plan(p, true); return performance.now() - t0; }, CONTROL);
  await t.win.waitForTimeout(1500);
  on = false;
  await sample;
  await t.eval(() => window.__lsOcr.releaseMakeup());
  const size = statSync(FILE).size;
  console.log(`${CONTROL ? '[control, nothing classified] ' : ''}${FILE.split('/').pop()} (${(size / MB).toFixed(0)} MB): deciding ${await t.eval(() => window.__ls.doc.pages.length)} pages took ${(ms / 1000).toFixed(1)} s, peak +${((peak - m0) / MB).toFixed(0)} MB over ${(m0 / MB).toFixed(0)} MB (${((peak - m0) / size).toFixed(2)}x the file)`);
};
