// The open text editor's edge: from 8 px outside its outline to just inside it, on every edge, the
// pointer is the move pointer, and a drag there moves the box (the text, the caret and the editor stay;
// Shift holds one axis), at 99% and 150%, for a paragraph, a one-line box and a ruled cell. Undo in the
// editor puts it back; what was typed and the move are one edit, once, in the saved file. A press on the
// edge that doesn't travel is one in the text; one further out closes the editor. Real hands: a hover
// first, then the press, and a release right behind the last move.
// (A one-line box's sides are its width handles, whole.)
// (Before: a press on the edge closed the editor, or selected text.)
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { assert } from './lib_editboxes.mjs';
import { mouse } from './lib_marquee.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
  for (let i = 0; i < 4; i++) p.drawText(['The resident was seen this morning and was found to be', 'resting in bed with no distress noted at that time, the', 'family was told of the plan of care and agreed with it,', 'and the note was signed.'][i], { x: 150, y: 600 - i * 14, size: 11, font: f });
  p.drawText('One line alone', { x: 150, y: 450, size: 11, font: f });
  for (const x of [150, 280, 410]) p.drawLine({ start: { x, y: 340 }, end: { x, y: 380 }, thickness: 0.8 });
  for (const y of [340, 360, 380]) p.drawLine({ start: { x: 150, y }, end: { x: 410, y }, thickness: 0.8 });
  for (const [x, y, s] of [[155, 366, 'Cell one'], [285, 366, 'Cell two'], [155, 346, 'Cell three'], [285, 346, 'Cell four']]) p.drawText(s, { x, y, size: 10, font: f });
  const src = TMP + 'p419.pdf';
  writeFileSync(src, await d.save());
  const t = await launch(src, { userData: TMP + 'profile-p419' }), m = await mouse(t);
  const bad = [], ok = (c, what) => c || (bad.push(what), console.log('  FAIL', what));
  const frame = () => t.eval(() => { const a = window.__ls.editor.active; if (!a) return null; const r = a.el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, x: a.obj.ax, y: a.obj.y, text: a.el.innerText, caret: window.__ls.editor.selOffsets?.() }; });
  const cursor = () => t.eval(() => document.getElementById('viewport').classList.contains('over-block'));
  const open = async (x, y) => {
    if (await t.eval(() => window.__ls.editor.isOpen)) await t.key('Escape');
    await t.eval(() => { const a = window.__ls; while (a.history.undoStack.length) a.history.undo(); a.features.refresh(a.doc.pages[0]); a.setTool('text'); });
    await t.idle(300);
    await t.click(0, x, y);
    await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 8000 });
    await t.idle(150);
  };
  // the outline's outer edge: 6 px beside the text, 3 above and below
  const edges = (b) => ({ top: (o) => [b.l + (b.r - b.l) * 0.3, b.t - 3 - o], bottom: (o) => [b.l + (b.r - b.l) * 0.3, b.b + 3 + o], left: (o) => [b.l - 6 - o, b.t + (b.b - b.t) * 0.1], right: (o) => [b.r + 6 + o, b.t + (b.b - b.t) * 0.1] });
  const drag = async (A, B, mods = 0) => {
    await t.win.mouse.move(A[0] - 40, A[1] - 40);
    await t.win.mouse.move(A[0], A[1], { steps: 3 });
    const move = await cursor();
    if (mods) (await t.win.keyboard.down('Shift'), (t.heldMods = 8));
    await t.win.mouse.down();
    await t.win.mouse.move(...B, { steps: 6 });
    await t.win.waitForTimeout(40);
    await t.upLate(...B);
    if (mods) (await t.win.keyboard.up('Shift'), (t.heldMods = 0));
    await t.idle(120);
    return move;
  };
  const CELL = [170, 423], ONE = [180, 338], PARA = [260, 203];
  for (const z of [0.99, 1.5]) {
    await m.zoom(z, 0);
    for (const [what, at] of [['paragraph', PARA], ['one line', ONE], ['cell', CELL]]) for (const side of what === 'paragraph' ? ['top', 'bottom', 'left', 'right'] : ['top', 'bottom']) for (const off of side === 'top' ? [-1, 0.5, 3, 7] : [0.5, 3]) {
      await open(...at);
      await t.win.keyboard.press('ArrowRight');
      const b = await frame(), A = edges(b)[side](off), B = [A[0] + 33, A[1] + 45];
      const cur = await drag(A, B);
      const n = await frame(), tag = `${what}, ${z}, ${side} ${off}`;
      ok(cur, `${tag}: the move pointer`);
      ok(n && n.text === b.text && JSON.stringify(n.caret) === JSON.stringify(b.caret), `${tag}: the editor open, its text and caret: ` + JSON.stringify([b.caret, n?.caret]));
      ok(n && Math.abs((n.x - b.x) * z - 33) < 9 && Math.abs((n.y - b.y) * z - 45) < 9, `${tag}: moved ` + JSON.stringify(n && [(n.x - b.x) * z, (n.y - b.y) * z]));
    }
    // Shift: one axis
    await open(...PARA);
    let b = await frame(), A = edges(b).top(0.5);
    await drag(A, [A[0] + 12, A[1] + 80], 8);
    let n = await frame();
    ok(n && Math.abs(n.x - b.x) < 0.01 && (n.y - b.y) * z > 60, `${z}: Shift holds the axis: ` + JSON.stringify(n && [n.x - b.x, n.y - b.y]));
    // Undo in the editor, then a click that doesn't travel, then one further out
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(100);
    n = await frame();
    ok(n && Math.abs(n.y - b.y) < 0.01, `${z}: Undo in the editor puts it back`);
    b = await frame();
    A = edges(b).top(0.5);
    await t.win.mouse.move(...A);
    await t.win.mouse.down();
    await t.upLate(...A);
    await t.idle(100);
    n = await frame();
    ok(n && n.text === b.text && n.y === b.y, `${z}: a press that doesn't travel keeps it open`);
    A = edges(b).top(16);
    await t.win.mouse.click(...A);
    await t.idle(300);
    ok(!(await frame()) && (await t.eval(() => window.__ls.doc.pages[0].objects.length === 0)), `${z}: a press further out closes it, nothing changed`);
  }
  // one edit, once, at its new place in the saved file
  await m.zoom(1, 0);
  await open(...ONE);
  await t.win.keyboard.press('Meta+ArrowRight');
  await t.type(' more');
  const b = await frame(), A = edges(b).top(0.5);
  await drag(A, [A[0] + 60, A[1] + 100]);
  await t.type('!');
  await t.key('Escape');
  ok((await t.eval(() => window.__ls.history.undoStack.length)) === 1, 'one Undo step');
  await t.save(TMP + 'p419_out.pdf');
  const out = execFileSync('pdftotext', ['-bbox-layout', TMP + 'p419_out.pdf', '-']).toString(), words = [...out.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)"[^>]*>([^<]*)</g)].map((w) => ({ x: +w[1], y: +w[2], s: w[3] }));
  const w = words.filter((x) => x.s === 'One');
  ok(w.length === 1 && Math.abs(w[0].x - 210) < 9 && w[0].y > 420 && words.some((x) => /more!/.test(x.s)), 'the saved file: ' + JSON.stringify(words.filter((x) => /One|more|alone/.test(x.s))));
  // moved only: an edit too; Undo gives the page back
  await open(...ONE);
  const b2 = await frame(), A2 = edges(b2).left(3);
  await drag(A2, [A2[0] + 20, A2[1] + 60]);
  await t.key('Escape');
  ok(await t.eval(() => window.__ls.doc.pages[0].objects.length === 1 && window.__ls.history.undoStack.length === 1), 'a move alone is an edit');
  await t.eval(() => window.__ls.run('undo'));
  ok(await t.eval(() => window.__ls.doc.pages[0].objects.length === 0), 'Undo');
  await t.close();
  assert(!bad.length, bad.length + ' failed: ' + bad.slice(0, 6).join('\n'));
};
