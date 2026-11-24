// A drag that selects text in the open editor ends where the button came up, also when its last move was
// still queued then (a buttonless move right before the release): what is typed next replaces exactly
// the characters from the press to the release.
// (Before: the selection ended at the move before, and the next key replaced the wrong span.)
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { assert } from './lib_editboxes.mjs';
import { TMP } from '../tmp.mjs';
export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
  p.drawText('ABCDEFGHIJKLMNOPQRSTUVWXYZ', { x: 60, y: 600, size: 16, font: f });
  writeFileSync(TMP + 'p427.pdf', await d.save());
  const t = await launch(TMP + 'p427.pdf', { userData: TMP + 'profile-p427' });
  await t.tool('text');
  await t.idle(300);
  const at = (i) => t.eval((i) => { const e = document.querySelector('.text-editor'), n = document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode(), r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); return { x: b.left + 1, y: (b.top + b.bottom) / 2 }; }, i);
  // press before character a, moves to character m, released before character z; dy: beside the text
  for (const [a, m, z, dy] of [[3, 8, 14, 0], [14, 9, 4, 0], [3, 8, 14, 60], [3, null, 12, 0]]) {
    await t.eval(() => { const h = window.__ls; while (h.history.undoStack.length) h.history.undo(); h.features.refresh(h.doc.pages[0]); });
    await t.click(0, 100, 187);
    await t.win.waitForFunction(() => window.__ls.editor.isOpen);
    await t.idle(150);
    const A = await at(a), M = m == null ? null : await at(m), Z = await at(z);
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    if (M) await t.win.mouse.move(M.x, M.y + dy, { steps: 4 });
    await t.win.waitForTimeout(40);
    await t.upLate(Z.x, Z.y + dy);
    await t.idle(100);
    const got = await t.eval(() => getSelection().toString()), want = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(Math.min(a, z), dy ? 26 : Math.max(a, z)); // (below the text: its end)
    assert(got === want, `${a} to ${z}, ${dy} px below: "${got}" not "${want}"`);
    await t.type('-');
    const text = (await t.editorText()).join('');
    assert(text === 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.replace(want, '-'), 'typed over it: ' + text);
    await t.key('Escape');
  }
  await t.close();
};
