// W6 seam: page operations (rotate, delete, Organize, Combine Files' staging tab opened and
// cancelled, insert pages from a file) while
// one of the other branches' states is on: an i-edit2 block selected, an Add Text editor
// open, a block drag in progress (i-edit2) or a page drag in progress (j-nav), Find open with
// hits (k-ocr). For each: no error; a block selection never outlives the command (any command
// clears it); an open editor's text is committed before the page operation and Find finds it;
// during a block drag every command is refused and the drag goes on (Escape then cancels it);
// during a page drag any command only ends the drag (w5-j r6), the release moves nothing; with Find
// open the hit count follows each operation and its Undo, and equals a fresh count. Then Combine
// for real (the open document added, Combine): Find counts in the new tab what the first holds.
import { assert, grabPoint } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { labeled } from './lib_organize.mjs';
import { settled } from './lib_find.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${msg}`); if (!ok) fails.push(msg); };
  const fa = await labeled(TMP + 'p366_sigma.pdf', 'Sigma', 2);
  const t = await launch('test/fixtures/clean_mixed.pdf');
  // (no native question is ever shown: one that comes anyway is cancelled and fails the run)
  await t.app.evaluate(({ dialog }) => { globalThis.__asked = 0; dialog.showMessageBoxSync = () => (globalThis.__asked++, 2); dialog.showMessageBox = async () => (globalThis.__asked++, { response: 2 }); });
  // (Combine Files' picker answers one file)
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), fa);
  if (!(await t.eval(() => window.__lsSidebar.visible()))) await t.eval(() => window.__ls.run('sidebar.toggle'));
  await t.eval(() => window.__lsGuides.set(false));
  const doc = () => t.eval(() => ({ n: window.__ls.doc.pages.length, rot: window.__ls.doc.pages.map((p) => p.userRotation || 0).join(), ids: window.__ls.doc.pages.map((p) => p.id).join() }));
  const d0 = await doc();
  const page0 = () => t.eval(() => window.__ls.setPageSelection([window.__ls.doc.pages[0]]));
  const undo = async () => { await t.eval(() => (document.getElementById('viewport').focus(), window.__ls.run('undo'))); await t.idle(300); }; // (the page's Undo, not a field's)
  const OPS = {
    rotate: async () => { await page0(); await t.eval(() => window.__ls.run('rotatePage')); await t.idle(300); return true; },
    delete: async () => { await page0(); await t.eval(() => window.__ls.run('deletePage')); await t.idle(300); return true; },
    organize: async () => {
      await t.eval(() => window.__ls.run('organize.toggle'));
      await t.idle(400);
      const open = await t.eval(() => !!document.querySelector('#organize:not([hidden])'));
      await t.eval(() => window.__ls.run('organize.toggle'));
      await t.idle(300);
      return open && !(await t.eval(() => !!document.querySelector('#organize:not([hidden])')));
    },
    combine: async () => {
      const tabs = await t.eval(() => window.__ls.tabs.length);
      await t.eval(() => window.__ls.run('combine.open'));
      const open = await t.win.waitForFunction(() => window.__ls.doc?.combining && window.__lsOrganize.isOpen(), null, { timeout: 10000 }).then(() => true, () => false);
      await t.eval(() => window.__ls.run('combine.cancel'));
      await t.win.waitForFunction((k) => window.__ls.tabs.length === k && !window.__lsOrganize.isOpen(), tabs, { timeout: 10000 }).catch(() => {});
      await t.idle(300);
      return open && (await t.eval((k) => window.__ls.tabs.length === k && !window.__lsCombine.staging(), tabs));
    },
    insert: async () => { await t.eval(async (f) => { const a = window.__ls; await a.features.pageOps.addPagesFromFile(a.doc.pages[0], { paths: [f] }); }, fa); await t.idle(400); return true; },
  };
  const undoable = { rotate: 1, delete: 1, insert: 1 };
  const selectBlock = async () => {
    await t.tool('text');
    const boxes = await showPage(t, 0);
    const b = boxes.filter((x) => x.kind === 'text' && x.ids?.length).sort((p, q) => q.w * q.h - p.w * p.h)[0];
    const g = b && (await grabPoint(t, 0, b));
    if (g) await t.click(0, g[0], g[1]);
    return { b, g, ok: !!(await t.eval(() => window.__lsBlocks.selected())) };
  };

  // 1. a block selected
  for (const [name, op] of Object.entries(OPS)) {
    const s = await selectBlock();
    check(s.ok, `${name}: a block is selected first`);
    check(await op(), `${name}: done with a block selected`);
    check(!(await t.eval(() => window.__lsBlocks.selected())), `${name}: no block stays selected`);
    if (undoable[name]) await undo();
    check(JSON.stringify(await doc()) === JSON.stringify(d0), `${name}: back as it was: ${JSON.stringify(await doc())}`);
  }

  // 2. an Add Text editor open (its text committed first, then found)
  let typed = 0;
  for (const [name, op] of Object.entries(OPS)) {
    await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[0], false));
    await t.tool('addtext');
    await t.click(0, 330, 740 - typed * 40);
    await t.type('kiwi' + name);
    check(await t.eval(() => !!window.__ls.editor.isOpen), `${name}: the editor is open`);
    check(await op(), `${name}: done with the editor open`);
    const hasText = () => t.eval((w) => window.__ls.doc.pages.some((p) => p.objects.some((o) => o.kind === 'text' && o.lines.some((l) => l.runs.some((r) => r.text.includes(w))))), 'kiwi' + name);
    // (a delete takes the typed text's page with it: checked after its Undo)
    check((name === 'delete' || (await hasText())) && !(await t.eval(() => window.__ls.editor.isOpen)), `${name}: the typed text committed, the editor closed`);
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', 'kiwi' + name);
    await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.done && s.last.done; }, null, { timeout: 30000, polling: 50 });
    await t.idle(200);
    const n = await t.eval(() => window.__ls.search.state().total);
    check(n === (name === 'delete' ? 0 : 1), `${name}: Find finds the committed text ${n} times (its page ${name === 'delete' ? 'deleted' : 'kept'})`);
    await t.eval(() => window.__ls.run('search.close'));
    if (undoable[name]) await undo();
    if (name === 'delete') check(await hasText(), 'delete undone: the page is back with the committed text');
    typed++;
  }
  const d1 = await doc();
  check(d1.n === d0.n && d1.rot === d0.rot && d1.ids === d0.ids, 'after the Undos the pages are as at first: ' + JSON.stringify(d1));

  // 3. a block drag in progress: every command refused, the drag goes on, Escape cancels it
  {
    const s = await selectBlock();
    await t.key('Escape');
    const objs0 = await t.eval(() => window.__ls.doc.pages[0].objects.length);
    const A = await t.pt(0, s.g[0], s.g[1]);
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    await t.win.mouse.move(A.x + 25, A.y + 25, { steps: 5 });
    check(await t.eval(() => !!window.__ls.drag), 'a block drag is live');
    for (const cmd of ['rotatePage', 'deletePage', 'organize.toggle', 'combine.open']) {
      await page0();
      await t.eval((c) => window.__ls.run(c), cmd);
      await t.win.waitForTimeout(300);
      const st = await t.eval(() => ({ drag: !!window.__ls.drag, org: !!document.querySelector('#organize:not([hidden])'), tabs: window.__ls.tabs.length }));
      check(st.drag && !st.org && st.tabs === 1 && JSON.stringify(await doc()) === JSON.stringify(d1), `block drag: ${cmd} refused, the drag goes on: ${JSON.stringify(st)}`);
    }
    await t.win.keyboard.press('Escape');
    await t.win.waitForTimeout(200);
    await t.win.mouse.up();
    await t.idle(300);
    check(!(await t.eval(() => !!window.__ls.drag)) && (await t.eval(() => window.__ls.doc.pages[0].objects.length)) === objs0, 'Escape cancelled the block drag, nothing moved');
  }

  // 4. a page drag in progress: any command only ends it (w5-j r6: it doesn't run), the release
  // over the list then moves nothing; the same command runs once the pointer is up
  for (const cmd of ['rotatePage', 'deletePage', 'search.find']) {
    const tag = `page drag, ${cmd}`;
    await t.eval(() => document.getElementById('viewport').focus());
    const a = await t.eval(() => { const r = window.__ls.thumbEl(1).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await t.win.mouse.move(a.x, a.y);
    await t.win.mouse.down();
    await t.win.mouse.move(a.x + 4, a.y - 12, { steps: 3 });
    check(await t.eval(() => window.__lsSidebar.dnd().dragging), `${tag}: a page drag is live`);
    await page0();
    await t.eval((c) => window.__ls.run(c), cmd);
    await t.idle(300);
    check(!(await t.eval(() => window.__lsSidebar.dnd().dragging)), `${tag}: the command ends the drag`);
    const b = await t.eval(() => { const r = document.getElementById('thumbs').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 20 }; });
    await t.win.mouse.move(b.x, b.y, { steps: 4 });
    await t.win.mouse.up();
    await t.idle(300);
    const d = await doc(), open = await t.eval(() => window.__ls.search.state().open);
    check(JSON.stringify(d) === JSON.stringify(d1) && !open, `${tag}: nothing ran, the release moved nothing: ${JSON.stringify(d)}`);
    await page0();
    await t.eval((c) => window.__ls.run(c), cmd);
    await t.idle(300);
    const e = await doc();
    check(cmd === 'rotatePage' ? e.rot.startsWith('90') : cmd === 'deletePage' ? e.n === d1.n - 1 : await t.eval(() => window.__ls.search.state().open), `${tag}: with the pointer up it runs: ${JSON.stringify(e)}`);
    if (cmd === 'search.find') await t.eval(() => window.__ls.run('search.close'));
    else await undo();
    check(JSON.stringify(await doc()) === JSON.stringify(d1), `${tag}: back as it was`);
  }

  // 5. Find open with hits: the count follows each operation and its Undo
  {
    const q = 'the';
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', q);
    const total = async () => {
      await settled(t);
      return t.eval(() => window.__ls.search.state().total);
    };
    const fresh = async () => {
      await t.eval(() => window.__ls.run('search.close'));
      await t.eval(() => window.__ls.run('search.find'));
      await t.win.fill('#find-q', '');
      await t.win.fill('#find-q', q);
      return total();
    };
    const n0 = await total();
    const per0 = await t.eval(() => window.__ls.search.state().pages);
    check(n0 > 0, `Find '${q}': ${n0} hits`);
    for (const [name, op] of Object.entries(OPS)) {
      await t.eval(() => document.getElementById('viewport').focus());
      check(await op(), `Find open: ${name} done`);
      const n = await total(), f = await fresh();
      check(n === f, `Find open: after ${name}, the count (${n}) equals a fresh count (${f})`);
      if (name === 'delete') check(n === n0 - (per0.find(([p]) => p === 0)?.[1] || 0), `Find open: the deleted page's hits gone: ${n} of ${n0}`);
      if (undoable[name]) {
        await undo();
        const u = await total(), uf = await fresh();
        check(u === n0 && uf === n0, `Find open: ${name} undone: ${u} (fresh ${uf}), want ${n0}`);
      }
    }
    await t.eval(() => window.__ls.run('search.close'));
  }
  // 6. Combine run for real: a block selected and Find open, then an Add Text editor open;
  // another file and the open document into a new tab, where Find counts what the first holds
  for (const state of ['block', 'editor']) {
    const tabs = await t.eval(() => window.__ls.tabs.length);
    const word = 'mango' + state;
    if (state === 'editor') {
      await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[0], false));
      await t.tool('addtext');
      await t.click(0, 330, 300);
      await t.type(word);
    } else {
      check((await selectBlock()).ok, 'combine: a block is selected');
      await t.eval(() => window.__ls.run('search.find'));
      await t.win.fill('#find-q', 'the');
      await t.idle(400);
    }
    const n = await t.eval(() => window.__ls.doc.pages.length);
    await t.eval(() => window.__ls.run('combine.open'));
    await t.win.waitForFunction(() => window.__ls.doc?.combining && window.__lsOrganize.isOpen(), null, { timeout: 10000 });
    check(!(await t.eval(() => window.__lsBlocks.selected() || window.__ls.editor.isOpen)), `combine (${state}): no block selected, no editor open behind the staging tab`);
    await t.win.click('#organize .org-bar button[aria-label="Add Open Documents"]');
    await t.win.waitForFunction((n) => window.__ls.doc.pages.length === n + 2, n, { timeout: 10000 });
    // (with Find open, its jump to a hit in the added pages shows the hit in the grid; the grid stays)
    await t.idle(400);
    check(await t.eval(() => window.__lsOrganize.isOpen() && !!window.__ls.doc.combining), `combine (${state}): the staging grid stays open`);
    await t.win.click('#organize .org-two .btn.primary');
    await t.win.waitForFunction((k) => window.__ls.tabs.length === k + 1 && window.__ls.doc?.name === 'Combined', tabs, { timeout: 30000, polling: 50 });
    await t.idle(500);
    check((await t.eval(() => window.__ls.doc.pages.length)) === n + 2, `combine (${state}): ${n} + 2 pages`);
    const q = state === 'editor' ? word : 'the';
    const count = async () => {
      await t.eval(() => window.__ls.run('search.find'));
      await t.win.fill('#find-q', '');
      await t.win.fill('#find-q', q);
      await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query === q && s.done && s.last.done; }, q, { timeout: 30000, polling: 50 });
      await t.idle(200);
      return t.eval(() => window.__ls.search.state().total);
    };
    const c = await count();
    await t.eval(() => window.__ls.run('search.close'));
    // (marked saved first: no save question, p283)
    await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
    await t.win.waitForFunction((k) => window.__ls.tabs.length === k, tabs, { timeout: 15000, polling: 50 });
    await t.eval(() => window.__ls.showTab(0));
    await t.idle(300);
    const s0 = await count();
    await t.eval(() => window.__ls.run('search.close'));
    check(c === s0 && c > 0, `combine (${state}): Find '${q}' ${c} in the new tab, ${s0} in the first`);
  }
  check((await t.app.evaluate(() => globalThis.__asked)) === 0, 'no native question was asked');
  const errs = t.errors();
  check(!errs.length, 'no errors: ' + errs.join('\n'));
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p366 ok');
};
