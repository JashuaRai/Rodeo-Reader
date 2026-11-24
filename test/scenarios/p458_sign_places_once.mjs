// The Sign tool puts a signature down once (as Acrobat does): after the click that places it the tool is
// Select's, no ghost follows the pointer, the signature is selected with its handles and its settings,
// and a click on empty page deselects and stamps nothing. Choosing Sign and a signature arms one more;
// Escape disarms; one Undo takes the signature back; two quick clicks place one; Image does the same.
// (Before: every further click stamped another.)
import { assert } from './lib_editboxes.mjs';
import { signSetup, signState } from './lib_sign.mjs';

export default async ({ launch }) => {
  const { file, userData } = await signSetup('p458');
  const t = await launch(file, { userData }), st = () => signState(t);
  await t.win.waitForFunction(() => window.__ls.signatures.length === 2, null, { timeout: 8000 });
  const sign = async (id) => { await t.win.click('#tools [data-tool=sign]'); await t.win.click(`#panel [data-sid=${id}]`); await t.idle(100); };
  const is = (s, n, what) => {
    assert(s.n === n && s.tool === 'move' && s.button === 'move' && !s.ghosts && /tool-move/.test(s.vp), `${what}: ${n} placed, the tool is Select's, no ghost: ` + JSON.stringify(s));
    assert(s.sel && s.handles === 'ne,nw,rot,se,sw' && s.head === 'Signature', `${what}: selected, its handles, its settings: ` + JSON.stringify(s));
    for (const c of ['duplicate', 'objAllPages', 'objDelete']) assert(s.acts.includes(c), `${what}: ${c} in the panel: ` + s.acts);
  };
  for (const [n, id, at] of [[1, 'sigA', [300, 300]], [2, 'sigB', [200, 500]]]) {
    await sign(id);
    let s = await st();
    assert(s.tool === 'sign' && s.head === 'Signatures' && !s.sel, `${id}: chosen, the list in the panel: ` + JSON.stringify(s));
    await t.move(0, at[0] - 40, at[1] - 40);
    await t.move(0, ...at);
    assert((await st()).ghosts === 1, `${id}: armed, its ghost under the pointer`);
    await t.click(0, ...at);
    s = await st();
    is(s, n, id);
    assert(s.sel.signature === id && Math.abs(s.sel.x + s.sel.w / 2 - at[0]) < 1 && Math.abs(s.sel.y + s.sel.h / 2 - at[1]) < 1, `${id}: where the click was: ` + JSON.stringify(s.sel));
    // the pointer goes on: no ghost; a click on empty page deselects, stamps nothing
    await t.move(0, at[0] + 120, at[1] + 110);
    assert(!(await st()).ghosts, `${id}: no ghost on the next move`);
    for (let k = 0; k < 3; k++) await t.click(0, 480, 600 + k * 20);
    s = await st();
    assert(s.n === n && !s.sel && s.tool === 'move' && s.head !== 'Signature' && s.cursor !== 'copy', `${id}: clicks on empty page stamp nothing and deselect: ` + JSON.stringify(s));
    // and it can be dragged at once by a press on it
    await t.drag(0, [at, [at[0] + 20, at[1] + 10], [at[0] + 40, at[1] + 20]]);
    s = await st();
    assert(s.n === n && s.sel && Math.abs(s.sel.x + s.sel.w / 2 - at[0] - 40) < 3, `${id}: moved by a drag: ` + JSON.stringify(s.sel));
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(200);
  }
  // Sign chosen while a signature is selected: the list, not that signature's settings; its handles and
  // itself are not in the way of the next placement
  await t.click(0, 300, 300);
  assert((await st()).sel?.signature === 'sigA', 'the first one selected again');
  await t.key('s');
  let s = await st();
  assert(s.tool === 'sign' && !s.sel && s.head === 'Signatures', 'Sign chosen: nothing selected, the list: ' + JSON.stringify(s));
  await t.click(0, 330, 310);
  is(await st(), 3, 'a third, over the first');
  // one Undo takes it back, and nothing is armed
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(200);
  s = await st();
  assert(s.n === 2 && !s.sel && s.tool === 'move' && !s.ghosts, 'one Undo: ' + JSON.stringify(s));
  // Escape while armed
  await sign('sigA');
  await t.move(0, 300, 420);
  await t.key('Escape');
  s = await st();
  assert(s.n === 2 && s.tool === 'move' && !s.ghosts, 'Escape disarms: ' + JSON.stringify(s));
  await t.move(0, 320, 430);
  await t.click(0, 320, 430);
  assert((await st()).n === 2 && !(await st()).ghosts, 'and a click after it stamps nothing');
  // two quick clicks, and clicks while the first waits for its turn: one signature
  await sign('sigA');
  const p = await t.pt(1, 300, 400);
  await t.win.mouse.move(p.x, p.y);
  await t.win.mouse.click(p.x, p.y, { clickCount: 2, delay: 5 });
  await t.idle();
  is(await st(), 3, 'a double click');
  await sign('sigB');
  await t.eval(() => { window.__gate = new Promise((r) => (window.__open = r)); window.__ls.mutate(() => window.__gate); });
  for (const y of [560, 600, 640]) await t.win.mouse.click(p.x, p.y + (y - 400) * (await t.eval(() => window.__ls.zoom)) * 0.5);
  assert(!(await st()).ghosts || (await st()).tool === 'move', 'disarmed at the click');
  await t.eval(() => window.__open());
  await t.idle();
  is(await st(), 4, 'clicks behind a waiting placement');
  // saved copies: Duplicate stays the way to have many
  await t.win.click('#panel [data-pcmd=duplicate]');
  await t.idle(200);
  assert((await st()).n === 5 && (await st()).tool === 'move', 'Duplicate');
  // the Image tool: one picture, selected, Select's tool; a click on empty page adds none
  await t.tool('text');
  await t.eval(async () => { const c = document.createElement('canvas'); c.width = 120; c.height = 60; c.getContext('2d').fillRect(0, 0, 120, 60); const a = window.__ls; await a.addImageObject(c, 90, 45, { page: a.doc.pages[0], x: 400, y: 380 }); });
  await t.idle(200);
  s = await st();
  assert(s.n === 6 && s.tool === 'move' && s.head === 'Image' && s.sel, 'Image: placed once: ' + JSON.stringify(s));
  await t.click(0, 480, 640);
  s = await st();
  assert(s.n === 6 && !s.sel && s.tool === 'move', 'Image: a click on empty page adds none: ' + JSON.stringify(s));
  const e = t.errors();
  await t.close();
  assert(!e.length, 'console errors: ' + e.join('\n'));
};
