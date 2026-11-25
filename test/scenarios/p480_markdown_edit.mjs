// Markdown files open as text: edited, previewed and saved as Markdown, byte for byte but for the edit.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const dir = `${TMP}md 480/`, profile = `${TMP}profile-md480`;
  for (const d of [dir, profile]) rmSync(d, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const file = (n, s) => (writeFileSync(dir + n, s), dir + n), disk = (n) => readFileSync(dir + n, 'utf8');
  const A = file('a.md', '---\nname: x\n---\n# Title\n\nSome **bold** text.\n\n- [ ] todo\n- [x] done\n\n| L | R |\n|---|--:|\n| 1 | 2 |\n\n![pic](p.png) ![web](https://example.com/x.png)\n\n[next](b%20c.md) [jump](#far-away)\n\n<script>window.__pwned = 1</script><img src=x onerror="window.__pwned = 2"><b style="position:fixed" id="busy">raw</b>\n\n' + 'para\n\n'.repeat(80) + '## Far away\n\nend\n');
  writeFileSync(dir + 'p.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  file('b c.md', '\ufeffone\r\ntwo\r\n');
  file('mixed.md', 'a\r\nb\nc\r\n');
  writeFileSync(dir + 'latin.md', Buffer.from([0x23, 0x20, 0x63, 0x61, 0x66, 0xe9, 0x0a]));

  let t = await launch(null, { userData: profile });
  const open = (p) => t.eval((p) => window.__ls.openPath(p), p).then(() => t.idle());
  const md = (fn, arg) => t.eval(`(async (arg) => { const a = window.__ls, m = a.tabs.find((x) => x.md?.shown)?.md; return (${fn})(m, arg, a); })(${JSON.stringify(arg ?? null)})`);
  const tabs = () => t.eval(() => [...document.querySelectorAll('.tab')].map((b) => [b.textContent, b.classList.contains('active'), b.classList.contains('dirty')]));
  const caret = (s) => md((m, s) => { const i = m.view.state.doc.toString().indexOf(s) + s.length; m.view.dispatch({ selection: { anchor: i } }); m.view.focus(); }, s);
  const run = async (cmd) => (await t.eval((c) => void window.__ls.run(c), cmd), t.idle());
  const toast = () => t.eval(() => document.getElementById('toast').textContent);

  // --- opens as text in the empty window, with a safe preview
  await open(A);
  assert.deepEqual(await tabs(), [['a.md', true, false]]);
  assert.equal(await t.eval(() => window.__ls.doc), null);
  const p = await t.eval(async () => {
    const q = (s) => document.querySelector('.md-paper ' + s);
    for (let i = 0; i < 50 && !q('img[src^="blob:"]'); i++) await new Promise((r) => setTimeout(r, 50));
    return { h1: q('h1')?.textContent, bold: q('strong')?.textContent, tasks: [...document.querySelectorAll('.md-paper li')].map((x) => x.textContent.trim()), right: q('td[align=right]')?.textContent,
      front: q('pre')?.textContent, img: !!q('img[src^="blob:"]'), web: q('a[href="https://example.com/x.png"]')?.textContent, bad: !!q(':is(script, [onerror], [style], [id])'), pwned: window.__pwned, left: getComputedStyle(document.getElementById('left')).display };
  });
  assert.deepEqual(p, { h1: 'Title', bold: 'bold', tasks: ['☐ todo', '☑ done'], right: '2', front: 'name: x\n', img: true, web: 'web', bad: false, pwned: undefined, left: 'none' });
  await t.shot('p480_split');

  // --- typed, previewed, undone, redone, saved: nothing but the edit changes in the file
  const was = disk('a.md');
  await caret('Some **bold** text');
  await t.type(' typed here');
  await t.win.waitForFunction(() => document.querySelector('.md-paper').textContent.includes('typed here'));
  assert.equal((await tabs())[0][2], true);
  assert.equal(await t.eval(() => document.querySelector('[data-cmd=save]').classList.contains('unsaved')), true);
  await run('undo');
  assert.equal((await tabs())[0][2], false);
  await run('redo');
  assert.equal(disk('a.md'), was);
  await run('save');
  assert.equal(disk('a.md'), was.replace('text.', 'text typed here.'));
  assert.equal((await tabs())[0][2], false);

  // --- the toolbar
  const sel = (s) => md((m, s) => { const i = m.view.state.doc.toString().indexOf(s); m.view.dispatch({ selection: { anchor: i, head: i + s.length } }); m.view.focus(); }, s);
  const press = async (k) => (await t.win.click(`[data-md=${k}]`), md((m) => m.view.state.doc.toString()));
  await sel('typed');
  assert.match(await press('bold'), /text \*\*typed\*\* here/);
  assert.match(await press('italic'), /text \*\*_typed_\*\* here/);
  assert.match(await press('italic'), /text \*\*typed\*\* here/);
  assert.match(await press('bold'), /text typed here/);
  assert.match(await press('h2'), /\n## Some /);
  assert.match(await press('h3'), /\n### Some /);
  assert.match(await press('h3'), /\nSome /);
  await sel('todo\n- [x] done');
  assert.match(await press('ol'), /\n1\. todo\n2\. done\n/);
  assert.match(await press('task'), /\n- \[ \] todo\n- \[ \] done\n/);
  assert.match(await press('ul'), /\n- todo\n- done\n/);
  await caret('- done');
  await t.key('Enter'); // (a list goes on)
  assert.match(await md((m) => m.view.state.doc.toString()), /- done\n- \n/);

  // --- closing with changes asks; Cancel keeps the tab, Don't Save leaves the file
  const saved = disk('a.md');
  const answer = (n) => t.app.evaluate(({ dialog }, n) => void (dialog.showMessageBox = async () => ({ response: n }), dialog.showMessageBoxSync = () => n), n);
  await answer(2);
  await run('closeTab');
  assert.equal((await tabs()).length, 1);
  await answer(1);
  await run('closeTab');
  assert.equal((await tabs()).length, 0);
  assert.equal(disk('a.md'), saved);
  assert.deepEqual(readdirSync(profile + '/Markdown drafts'), []);

  // --- line ends and the byte order mark stay
  await open(dir + 'b c.md');
  await caret('one');
  await t.type('!');
  await run('save');
  assert.equal(disk('b c.md'), '\ufeffone!\r\ntwo\r\n');
  await open(dir + 'mixed.md');
  await caret('b');
  await t.type('!');
  await run('save');
  assert.equal(disk('mixed.md'), 'a\r\nb!\nc\r\n');

  // --- one tab a file; a PDF beside it; links between files and inside one
  await open(A);
  await open(dir + 'b c.md');
  assert.deepEqual((await tabs()).map((x) => x[0]), ['b c.md', 'mixed.md', 'a.md']);
  await t.eval(() => window.__ls.showTab(2));
  await t.idle();
  await t.win.click('.md-paper a[href="#far-away"]');
  await t.idle();
  assert.ok((await md((m) => m.out.scrollTop)) > 500);
  await md((m) => { m.out.scrollTop = 0; });
  await t.win.click('.md-paper a[href="b%20c.md"]');
  await t.idle();
  assert.equal((await tabs())[0][1], true);
  await open(fileURLToPath(new URL('../fixtures/invoice.pdf', import.meta.url)));
  {
    await t.win.waitForFunction(() => document.querySelector('.page canvas.base')?.width > 10);
    assert.deepEqual(await t.eval(() => [getComputedStyle(document.getElementById('md')).display, getComputedStyle(document.getElementById('left')).display]), ['none', 'flex']);
    await t.eval(() => window.__ls.showTab(2));
    await t.idle();
    await t.eval(() => window.__ls.showTab(3));
    await t.idle();
    assert.ok(await t.eval(() => window.__ls.zoom > 0.2 && document.querySelector('.page').getBoundingClientRect().width > 200));
  }

  // --- the panes scroll together, and a double click in the preview finds the source
  await t.eval(() => window.__ls.showTab(2));
  await t.idle();
  await md((m) => { m.lead = 'source'; m.view.scrollDOM.scrollTop = 1200; });
  await t.idle();
  assert.ok(await md((m) => m.out.scrollTop > 300));
  await t.win.dblclick('.md-paper h1 >> nth=0', { force: true });
  await t.idle();
  assert.equal(await md((m) => m.view.state.doc.lineAt(m.view.state.selection.main.head).text), '# Title');
  for (const [m, src, out] of [['source', true, false], ['preview', false, true], ['split', true, true]]) {
    await t.win.click(`.md-tab:not([hidden]) [data-mode=${m}]`);
    assert.deepEqual(await md((m) => [m.src.offsetWidth > 0, m.out.offsetWidth > 0]), [src, out]);
  }

  // --- Find
  await run('search.find');
  await t.type('Far away');
  await t.key('Enter');
  assert.equal(await md((m) => m.view.state.sliceDoc(m.view.state.selection.main.from, m.view.state.selection.main.to)), 'Far away');
  await t.shot('p480_find');
  await t.key('Escape');

  // --- changed on disk: an unedited tab follows it, an edited one asks before replacing it
  writeFileSync(A, disk('a.md').replace('# Title', '# New title'));
  await md((m) => m.refresh());
  assert.match(await md((m) => m.view.state.doc.toString()), /# New title/);
  assert.match(await toast(), /reloaded/);
  await caret('# New title');
  await t.type(' mine');
  writeFileSync(A, 'theirs\n');
  const asked = t.win.waitForSelector('.modal-bg h2');
  await t.eval(() => void window.__ls.run('save'));
  await asked;
  await t.win.click('.modal-bg .btn:text("Cancel")');
  await t.idle();
  assert.equal(disk('a.md'), 'theirs\n');
  await t.eval(() => void window.__ls.run('save'));
  await t.win.click('.modal-bg .btn:text("Replace")');
  await t.idle();
  assert.match(disk('a.md'), /# New title mine\n/);

  // --- Save As: the tab is that file
  await t.app.evaluate(({ dialog }, p) => void (dialog.showSaveDialog = async () => ({ filePath: p })), dir + 'copy.md');
  await run('saveAs');
  assert.equal(disk('copy.md'), disk('a.md'));
  assert.equal((await tabs())[2][0], 'copy.md');

  // --- as pages: the conversion, in its own tab; text that isn't UTF-8 opens that way
  await t.eval(() => document.querySelector('.md-tab:not([hidden]) [data-md-pages]').click());
  await t.win.waitForFunction(() => window.__ls.doc?.convertedFrom === 'md', null, { timeout: 60000 });
  await t.idle();
  await open(dir + 'latin.md');
  assert.equal(await t.eval(() => window.__ls.doc?.convertedFrom), 'md');

  // --- unsaved text is there again after a crash
  await t.eval(() => window.__ls.showTab(2));
  await t.idle();
  const before = disk('copy.md');
  await caret('# New title mine');
  await t.type(' lost?');
  await t.win.waitForTimeout(1200);
  t.app.process().kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 1000));
  t = await launch(null, { userData: profile });
  await t.win.waitForFunction(() => window.__ls.tabs.some((x) => x.md));
  await t.idle();
  assert.match(await md((m) => m.view.state.doc.toString()), /mine lost\?/);
  assert.equal((await tabs()).at(-1)[2], true);
  assert.equal(disk('copy.md'), before);
  await run('save');
  assert.match(disk('copy.md'), /mine lost\?/);

  assert.deepEqual(t.errors().filter((l) => /pageerror|\[error\]/.test(l)), []);
  await t.close();
  for (const d of [dir, profile]) rmSync(d, { recursive: true, force: true });
};
