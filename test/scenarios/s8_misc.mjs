import { execFileSync } from 'node:child_process';
import { gsRender, qpdfCheck } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
export default async ({ launch }) => {
  const Y = (y) => 792 - y;
  if (process.env.ONLY_PAGES) { return pagesPart({ launch, Y }); }
  // --- rotated.pdf: edit + lasso, then export and check position via pdftotext-like gs
  let t = await launch('test/fixtures/rotated.pdf');
  console.log('rotated page size', JSON.stringify(await t.eval(() => [window.__ls.doc.pages[0].width, window.__ls.doc.pages[0].height])));
  await t.tool('text');
  await t.click(0, 360, Y(651));
  console.log('rot edit lines', JSON.stringify(await t.editorText()));
  await t.selectText('Priya Raman');
  await t.type('Sam Lee');
  await t.key('Escape');
  await t.tool('lasso');
  await t.lassoRect(0, 495, Y(386), 62, 18);
  await t.dragTo(0, [525, Y(377)], 0, [300, Y(200)]);
  await t.shot('s8a_rotated');
  await t.save(`${TMP}ls_s8_rot.pdf`);
  await t.close();
  gsRender(`${TMP}ls_s8_rot.pdf`, 1, 50, `${TMP}ls_s8_rot.png`);
  // --- scanned_ocr.pdf: invisible text layer -> raster path
  t = await launch('test/fixtures/scanned_ocr.pdf');
  await t.tool('text');
  await t.click(0, 145, Y(607));
  console.log('ocr-layer lines', JSON.stringify(await t.editorText()), JSON.stringify(await t.eval(() => { const o = window.__ls.editor.active.obj; return { fam: o.style.family, size: o.style.size }; })));
  await t.selectText('Whitfield');
  await t.type('Fairbanks');
  await t.key('Escape');
  await t.shotRect('s8b_ocrlayer', 0, 60, 170, 260, 40);
  await t.close();
  // --- docx / pptx / txt / rtf
  for (const f of ['word_letter.docx', 'slides.pptx', 'notes.txt', 'memo.rtf']) {
    const t0 = Date.now();
    t = await launch('test/fixtures/' + f);
    const info = await t.eval(() => ({ pages: window.__ls.doc.pages.length, w: window.__ls.doc.pages[0].width, h: window.__ls.doc.pages[0].height }));
    console.log(f, JSON.stringify(info), 'ms', Date.now() - t0);
    await t.shot('s8c_' + f.replace('.', '_'));
    if (f === 'notes.txt') {
      await t.tool('text');
      const tm = await t.eval(async () => { const { getTextModel } = await import('./js/textmodel.js'); const m = await getTextModel(window.__ls, window.__ls.doc.pages[0]); return m.lines.slice(0, 3).map((l) => [l.text, l.x, l.baseline]); });
      console.log('txt lines', JSON.stringify(tm));
      await t.click(0, tm[0][1] + 5, tm[0][2] - 3);
      await t.win.keyboard.press('End');
      await t.type(' (edited)');
      await t.key('Escape');
      await t.shot('s8d_txt_edit');
    }
    await t.close();
  }
  await pagesPart({ launch, Y });
};
async function pagesPart({ launch, Y }) {
  // --- page ops + cross-page drag + knockout + paste external image
  const t = await launch('test/fixtures/word_letter.pdf');
  await t.eval(() => { const a = window.__ls; a.run('blankPage'); });
  await t.idle(500);
  console.log('pages after blank', await t.eval(() => window.__ls.doc.pages.length));
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.eval(() => { const a = window.__ls; a.current = a.doc.pages[2]; a.run('deletePage'); });
  await t.idle(500);
  console.log('pages after delete', await t.eval(() => window.__ls.doc.pages.length));
  // put an external image on the system clipboard and paste it
  await t.eval((b) => (window.__ls.testClip = { png: new Uint8Array(b) }), [...(await import('node:fs')).readFileSync(process.cwd() + '/test/fixtures/signature_clean.png')]);
  await t.eval(() => { const a = window.__ls; a.current = a.doc.pages[0]; a.run('zoomFit'); });
  await t.idle(800);
  await t.move(0, 300, 400);
  await t.win.keyboard.press('Meta+v');
  await t.idle(800);
  const pasted = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.at(-1); return o && { w: o.w, h: o.h, x: o.x, y: o.y }; });
  console.log('pasted external', JSON.stringify(pasted));
  // knockout on a lasso piece taken from a colored area
  await t.tool('lasso');
  await t.lassoRect(0, 70, 75, 230, 24); // (the heading cut short: a picture, p440)
  await t.dragTo(0, [200, 87], 0, [200, 600]);
  await t.eval(() => window.__ls.run('noop'));
  await t.win.click('[data-pcmd=objKnockout]');
  await t.idle(400);
  console.log('knock', await t.eval(() => window.__ls.doc.pages[0].objects.at(-1).knock));
  // drag that object to page 2
  await t.eval(() => { const a = window.__ls; a.zoom = 0.45; a.run('zoomOut'); });
  await t.idle(800);
  await t.dragTo(0, [200, 600], 1, [300, 150]);
  console.log('p2 objects', await t.eval(() => window.__ls.doc.pages[1].objects.length), 'p1 objects', await t.eval(() => window.__ls.doc.pages[0].objects.length));
  await t.shot('s8e_pages');
  await t.save(`${TMP}ls_s8_pages.pdf`);
  // undo everything back to start
  let n = 0;
  console.log('stack before undo', await t.eval(() => window.__ls.history.undoStack.length));
  while (await t.eval(() => window.__ls.history.undoStack.length)) { await t.win.keyboard.press('Meta+z'); await t.idle(100); n++; if (n > 60) break; }
  console.log('stack after', await t.eval(() => [window.__ls.history.undoStack.length, window.__ls.history.redoStack.length]));
  console.log('undid', n, 'pages', await t.eval(() => window.__ls.doc.pages.length), 'objs', await t.eval(() => window.__ls.doc.pages.reduce((a, p) => a + p.objects.length + p.layers.length, 0)));
  console.log(t.errors().join('\n'));
  await t.close();
  qpdfCheck(`${TMP}ls_s8_pages.pdf`);
  console.log(execFileSync('qpdf', ['--show-npages', `${TMP}ls_s8_pages.pdf`]).toString());
}
