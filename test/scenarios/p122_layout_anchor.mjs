// After a layout change the viewport stays on a page that was visible before it, and the
// current page (what Page commands act on) is one the user can see (app.js relayout):
// 1. jump to page 60 of 80, rotate every page: page 60 still shown and current;
// 2. jump to 60, move pages 1-20 to the end: original page 60 still shown and current;
// 3. jump to 80, delete pages 1-20, undo: original page 80 shown and current;
// 4. mixed sizes at 25%, jump to 20, pointer zoom over page 21 to ~150%: page 21 is the
//    only page shown, and it is current (the jump's page left the viewport);
// 5. a sidebar resize keeps a current page that is still shown.
// Each change announces page-current at most once, with the final answer.
import { PDFDocument, degrees } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big80.pdf', 80, { scanEvery: 0 });
  const t = await launch(file);
  await t.idle();
  await t.eval(() => window.__ls.setZoom(1, null, true));
  await t.idle(300);
  // the pages the DOM shows in the viewport (original numbers: the synthetic page's own
  // number is its position in the file as opened), and the current page's original number
  const look = (tt = t) => tt.eval(() => {
    const a = window.__ls, vr = document.getElementById('viewport').getBoundingClientRect();
    const orig = (p) => (window.__orig.get(p) ?? -1) + 1;
    const shown = [...document.querySelectorAll('#pages .page')].filter((e) => { const b = e.getBoundingClientRect(); return e._view && b.bottom > vr.top && b.top < vr.bottom && b.height > 0; }).map((e) => orig(e._view.page));
    return { shown, cur: orig(a.current), box: +document.getElementById('page-box').value, events: window.__pc.splice(0) };
  });
  const mark = (tt = t) => tt.eval(() => {
    window.__orig = new Map(window.__ls.doc.pages.map((p, i) => [p, i]));
    window.__pc ??= [];
    window.__off ??= window.__ls.features.on('page-current', (p) => window.__pc.push((window.__orig.get(p) ?? -1) + 1));
  });
  const go = async (n) => { await t.eval((n) => window.__ls.goToPage(n), n); await t.idle(400); await t.eval(() => window.__pc.splice(0)); };
  const bad = [];
  const check = (c, m) => c || bad.push(m);
  const ok = (r, want, what) => check(r.shown.includes(want) && r.cur === want && r.events.length <= 1 && (!r.events.length || r.events[0] === r.cur), `${what}: ` + JSON.stringify(r));
  await mark();

  // 1. rotate all after a jump to 60
  await go(60);
  await t.eval(() => { const a = window.__ls; a.setPageSelection(a.doc.pages.slice()); return a.run('rotatePage'); });
  await t.idle(500);
  ok(await look(), 60, 'rotate all after a jump to 60');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(500);
  ok(await look(), 60, 'undo of the rotation');

  // 2. move pages 1-20 to the end after a jump to 60
  await go(60);
  await t.eval(() => { const a = window.__ls; return a.movePagesTo(a.doc.pages.slice(0, 20), null); });
  await t.idle(500);
  ok(await look(), 60, 'move 1-20 to the end after a jump to 60');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(500);
  await look();

  // 3. jump to 80, delete 1-20, undo, redo
  await go(80);
  await t.eval(() => { const a = window.__ls; a.setPageSelection(a.doc.pages.slice(0, 20)); return a.run('deletePage'); });
  await t.idle(500);
  ok(await look(), 80, 'delete 1-20 after a jump to 80');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(500);
  ok(await look(), 80, 'undo of the delete');
  await t.eval(() => window.__ls.run('redo'));
  await t.idle(500);
  ok(await look(), 80, 'redo of the delete');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(500);
  await look();

  // 5. sidebar resize: page 30 shown and current stays so
  await go(30);
  await t.eval(() => window.__ls.setSideWidth(300));
  await t.idle(400);
  ok(await look(), 30, 'sidebar resize');
  await t.eval(() => window.__ls.setSideWidth(132));
  await t.idle(300);
  await t.close();

  // 4. mixed sizes, pointer zoom after a jump
  const mixed = TMP + 'mixed43.pdf';
  const d = await PDFDocument.create();
  const sizes = [[612, 792], [300, 450], [720, 500], [460, 1100]];
  for (let i = 0; i < 43; i++) {
    const pg = d.addPage(sizes[i % 4]);
    if (i % 3 === 0) pg.setRotation(degrees(90));
    pg.drawText(`page ${i + 1}`, { x: 40, y: 40, size: 24 });
  }
  writeFileSync(mixed, await d.save());
  const t2 = await launch(mixed);
  await t2.idle();
  await mark(t2);
  await t2.eval(() => window.__ls.setZoom(0.25, null, true));
  await t2.eval(() => window.__ls.goToPage(20));
  await t2.idle(400);
  await t2.eval(() => window.__pc.splice(0));
  const m = await t2.eval(() => { const b = window.__ls.pageRectModel(20); return { x: b.left + b.width / 2, y: b.top + 90 }; });
  await t2.win.mouse.move(m.x, m.y);
  await t2.win.keyboard.down('Control');
  for (let k = 0; k < 18 && (await t2.eval(() => window.__ls.zoom)) < 1.5; k++) await t2.win.mouse.wheel(0, -20);
  await t2.win.keyboard.up('Control');
  await t2.idle(600);
  const r4 = await look(t2);
  check(r4.shown.length === 1 && r4.shown[0] === 21 && r4.cur === 21 && r4.events.at(-1) === 21, 'pointer zoom over 21 after a jump to 20: ' + JSON.stringify({ ...r4, zoom: await t2.eval(() => window.__ls.zoom) }));
  assert(!bad.length, bad.join('\n'));
  const errs = [...t2.errors()].filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
