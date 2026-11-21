// page.ocr through edits: ocr-page fires when an edit drops words and when undo/redo
// bring them back or take them again; results survive tab switches, page delete +
// undo, and Rotate Page (the saved layer turns with the page).
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const t = await launch('test/fixtures/ocr_suite.pdf');
  await t.eval(async () => {
    await window.__lsOcr.start(window.__ls.doc.pages.slice(0, 3)).promise;
    window.__ev = [];
    window.__ls.features.on('ocr-page', (p) => window.__ev.push(window.__ls.doc.pages.indexOf(p)));
  });
  const words = () => t.eval(() => window.__ls.doc.pages[0].ocr.lines.reduce((n, l) => n + l.words.length, 0));
  const ev = async () => t.eval(() => window.__ev.splice(0));
  const n0 = await words();
  const L = await t.eval(() => { const l = window.__ls.doc.pages[0].ocr.lines[4]; return { x: l.x, y: l.y, w: l.w, h: l.h, n: l.words.length }; });
  // the remove brush over part of a line
  await t.tool('heal');
  await t.drag(0, [[L.x + 2, L.y + L.h / 2], [L.x + L.w / 3, L.y + L.h / 2]]);
  const n1 = await words();
  const e1 = await ev();
  console.log('words', n0, '-> heal', n1, 'events', e1);
  if (!(n1 < n0 && n1 > n0 - L.n)) throw new Error('heal should drop only the brushed words');
  if (e1.join() !== '0') throw new Error('no ocr-page after the edit: ' + e1);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  const n2 = await words(), e2 = await ev();
  await t.eval(() => window.__ls.run('redo'));
  await t.idle();
  const n3 = await words(), e3 = await ev();
  console.log('undo', n2, e2, 'redo', n3, e3);
  if (n2 !== n0 || e2.join() !== '0' || n3 !== n1 || e3.join() !== '0') throw new Error('undo/redo');
  // a tab switch and back keeps it
  const before = await t.eval(() => (window.__keep = window.__ls.doc.pages[1].ocr));
  await t.eval(() => window.__ls.run('newTab'));
  await t.idle();
  await t.eval(() => window.__ls.run('prevTab'));
  await t.idle();
  if (!(await t.eval(() => window.__ls.doc.pages[1].ocr === window.__keep))) throw new Error('lost on tab switch');
  // delete page 2 and undo: the page comes back with its results
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[1], false));
  await t.idle();
  await t.eval(() => window.__ls.run('deletePage'));
  await t.idle();
  if ((await t.eval(() => window.__ls.doc.pages.length)) !== 9) throw new Error('delete');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  if (!(await t.eval(() => window.__ls.doc.pages[1].ocr === window.__keep))) throw new Error('lost on delete + undo');
  // Rotate Page on page 1, then save: poppler sees each word where the turned page shows it
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
  await t.idle();
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle();
  const p1 = await t.eval(() => { const p = window.__ls.doc.pages[0]; return { rot: p.userRotation, H: p.height, words: p.ocr.lines.flatMap((l) => l.words) }; });
  if (p1.rot !== 90) throw new Error('rotate');
  const out = `${TMP}p154_rotated.pdf`;
  await t.save(out);
  const html = execFileSync('pdftotext', ['-bbox', '-f', '1', '-l', '1', out, '-']).toString();
  const pw = [...html.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)].map((m) => ({ x: +m[1], y: +m[2], x1: +m[3], y1: +m[4], text: m[5] }));
  let worst = 0;
  for (const w of p1.words) {
    // turned 90 clockwise: (x, y) -> (H - y, x); along the line is now y
    const want = { y: w.x, y1: w.x + w.w, cx: p1.H - (w.y + w.h / 2) };
    const hit = pw.filter((p) => p.text === w.text).sort((a, b) => Math.abs(a.y - want.y) + Math.abs((a.x + a.x1) / 2 - want.cx) - Math.abs(b.y - want.y) - Math.abs((b.x + b.x1) / 2 - want.cx))[0];
    if (!hit) throw new Error(`"${w.text}" missing on the rotated page`);
    worst = Math.max(worst, Math.abs(hit.y - want.y), Math.abs(hit.y1 - want.y1), Math.abs((hit.x + hit.x1) / 2 - want.cx));
  }
  console.log(`rotated page: ${p1.words.length} words, worst error ${worst.toFixed(2)} pt`);
  if (worst > 2) throw new Error('rotated page layer misplaced');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
};
