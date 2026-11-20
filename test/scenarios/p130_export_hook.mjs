// registerPageExportHook: every output page gets each hook once, after its own
// content is final (edited, unedited and flattened pages), and the hook's
// content and resources land in the saved file.
import { qpdfCheck, pdftext } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/text_rotated.pdf');
  const n = await t.eval(async () => {
    const { registerPageExportHook } = await import('./js/exporter.js');
    const { StandardFonts } = await import('./vendor/pdf-lib.mjs');
    window.__hookSeen = [];
    window.__unhook = registerPageExportHook(async ({ out, pg, page, doc, fontCache }) => {
      let f = fontCache.get('test:helv');
      if (!f) fontCache.set('test:helv', (f = await out.embedFont(StandardFonts.Helvetica)));
      window.__hookSeen.push([doc.pages.indexOf(page), pg.getWidth() > 0, fontCache.size]);
      pg.drawText('HOOKMARK' + doc.pages.indexOf(page), { x: 5, y: 5, size: 6, font: f });
    });
    return window.__ls.doc.pages.length;
  });
  const a = OUT + 'p130_hook.pdf', b = OUT + 'p130_hook_flat.pdf';
  await t.save(a);
  const seen = await t.eval(() => window.__hookSeen.splice(0));
  assert(seen.length === n && seen.every(([i, w, k], j) => i === j && w && k === 1), 'hook calls ' + JSON.stringify(seen));
  qpdfCheck(a);
  const txt = pdftext(a);
  for (let i = 0; i < n; i++) assert(txt.includes('HOOKMARK' + i), 'no hook text on page ' + (i + 1));
  await t.save(b, true);
  assert((await t.eval(() => window.__hookSeen.length)) === n, 'hook not run on flattened pages');
  assert(pdftext(b).includes('HOOKMARK0'), 'no hook text in the flattened file');
  await t.eval(() => { window.__unhook(); window.__hookSeen = []; });
  await t.save(OUT + 'p130_nohook.pdf');
  assert((await t.eval(() => window.__hookSeen.length)) === 0, 'unregistered hook still ran');
  assert(!t.errors().length, 'console: ' + t.errors().join('\n'));
  console.log('ok', n, 'pages');
};
