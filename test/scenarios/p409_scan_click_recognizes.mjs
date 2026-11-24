// An Edit Text click on a scan whose page also has printed text (a page number stamped over it): the
// scan's own words are recognized and open, as on any scan. A click beside the text of a printed page
// never asks for recognition (p406).
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const doc = await PDFDocument.create(), page = doc.addPage([612, 792]);
  page.drawImage(await doc.embedJpg(readFileSync(new URL('../fixtures/scanned_page.jpg', import.meta.url))), { x: 0, y: 0, width: 612, height: 792 });
  page.drawText('Page 3 of 12', { x: 270, y: 14, size: 9, font: await doc.embedFont(StandardFonts.Helvetica) });
  const file = TMP + 'p409.pdf';
  writeFileSync(file, await doc.save());
  const t = await launch(file);
  await t.app.evaluate(({ ipcMain }) => {
    globalThis.__ocr = 0;
    for (const k of ['ocr', 'feat:ocr-recognize']) {
      const f = ipcMain._invokeHandlers.get(k);
      if (f) ipcMain._invokeHandlers.set(k, (...a) => (globalThis.__ocr++, f(...a)));
    }
  });
  await t.tool('text');
  await t.idle(1000);
  // a row of ink well inside the scan, away from the printed stamp
  const at = await t.eval(() => {
    const a = window.__ls, p = a.doc.pages[0], c = a.views.get(p).base, g = c.getContext('2d'), k = c.width / p.width;
    for (let y = 120; y < 500; y += 1) for (let x = 80; x < 500; x += 2) {
      const d = g.getImageData(Math.round((x - 4) * k), Math.round(y * k), Math.round(8 * k), Math.max(1, Math.round(3 * k))).data;
      let dark = 0;
      for (let i = 0; i < d.length; i += 4) dark += d[i] < 110;
      if (dark > d.length / 4 / 4 && dark < d.length / 4 / 1.5) return { x, y: y + 1.5 };
    }
    return null;
  });
  if (!at) throw new Error('the fixture has no ink');
  await t.click(0, at.x, at.y);
  await t.win.waitForFunction(() => window.__ls.editor?.isOpen, null, { timeout: 15000, polling: 50 }).catch(() => {});
  const r = { at, ocr: await t.app.evaluate(() => globalThis.__ocr), open: await t.eval(() => !!window.__ls.editor?.isOpen) };
  console.log('p409', JSON.stringify(r));
  await t.close();
  if (!r.ocr) throw new Error('a click on the scan under a printed stamp recognized nothing');
  if (!r.open) throw new Error('a click on a scanned word opened no editor');
};
