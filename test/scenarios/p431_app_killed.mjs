// The whole app is killed: the next launch offers what was not saved. Restore brings it back (a
// Save gives what a Save before the kill gave, also after a Save in that session, when the file on
// disk is no longer the one the pages came from); Discard removes it and opens nothing; a kill
// while the state is being written leaves the one before; a source changed or gone is refused,
// its changes kept; a damaged journal is kept, said, and not restored.
import { profile, copyOf, mixedSession, settled, killApp, samePdf, journals, until, assert, sleep } from './lib_recovery.mjs';
import { readFileSync, writeFileSync, renameSync, appendFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
process.env.LS_RECOVERY = '1'; // the sheet on launch (hidden runs have none without it)
export default async ({ launch }) => {
  const userData = profile('p431'), file = copyOf('word_letter.pdf', TMP + 'p431.pdf'), other = copyOf('invoice.pdf', TMP + 'p431-b.pdf');
  const add = (t, text) => t.eval((text) => { const a = window.__ls, f = a.features; return f.mutate(({ history, page }) => {
    history.push();
    const o = f.newTextObject(300, 90, { family: 'Helvetica, sans-serif', weight: 400, size: 14, color: '#aa0000' });
    page.objects = [...page.objects, { ...o, lines: [{ dx: 0, runs: [{ text, style: o.style }] }] }];
    f.refresh(page);
  }, { doc: a.doc, page: a.doc.pages[0] }); }, text);
  const sheet = (t) => until(() => t.eval(() => { const r = [...document.querySelectorAll('[data-recovery]')]; return r.length && r.map((x) => ({ text: x.textContent, buttons: [...x.querySelectorAll('button')].map((b) => b.textContent) })); }), 'the sheet');
  const press = (t, name, label) => t.eval(([name, label]) => [...[...document.querySelectorAll('[data-recovery]')].find((x) => x.textContent.includes(name)).querySelectorAll('button')].find((b) => b.textContent === label).click(), [name, label]);
  const texts = (t) => t.eval(() => window.__ls.doc.pages[0].objects.flatMap((o) => (o.lines || []).flatMap((l) => l.runs.map((r) => r.text))));

  // 1. a mixed session, saved once, changed again; a second document open
  let t = await launch(file, { userData });
  await mixedSession(t);
  await settled(t);
  await t.eval(() => window.__ls.run('save'));
  await until(() => journals(userData).every((j) => !j.state), 'Save removes the journal');
  await t.idle();
  await add(t, 'after the save');
  await settled(t);
  await t.eval((p) => window.__ls.openPath(p), other);
  await t.idle();
  await add(t, 'in the invoice');
  await settled(t);
  assert(journals(userData).filter((j) => j.state).length === 2, 'two journals');
  await t.eval(() => window.__ls.showTab(0));
  await t.idle();
  await t.save(TMP + 'p431-a.pdf');
  await killApp(t);
  t = await launch(null, { userData });
  let rows = await sheet(t);
  console.log(JSON.stringify(rows));
  assert(rows.length === 2 && !(await t.eval(() => !!window.__ls.doc)), 'the sheet alone');
  await press(t, 'p431.pdf', 'Restore');
  await until(() => t.eval(() => window.__ls.doc?.name === 'p431.pdf' && document.querySelectorAll('[data-recovery]').length === 1), 'restored, the other still offered');
  await press(t, 'p431-b.pdf', 'Discard');
  await press(t, 'p431-b.pdf', 'Discard Changes?');
  await until(() => t.eval(() => !document.querySelector('[data-recovery]')), 'the sheet closed');
  await t.idle();
  assert((await t.eval(() => window.__ls.tabs.filter((x) => x.doc).length)) === 1, 'Discard opens nothing');
  assert((await texts(t)).includes('after the save') && (await t.eval(() => window.__ls.features.docDirty(window.__ls.doc))), 'restored, Edited');
  await t.save(TMP + 'p431-c.pdf');
  console.log('same pages:', samePdf(TMP + 'p431-a.pdf', TMP + 'p431-c.pdf'));
  // saved: nothing left to offer, and quitting leaves nothing
  await t.eval(() => window.__ls.run('save'));
  await until(() => journals(userData).every((j) => !j.state), 'saved');
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await until(() => !journals(userData).length, 'nothing left after a Save and a close');
  await t.close();

  // 2. killed while the state is being written
  const f2 = copyOf('word_letter.pdf', TMP + 'p431-2.pdf');
  t = await launch(f2, { userData });
  await add(t, 'first');
  await settled(t);
  await t.app.evaluate(() => (globalThis.__recoveryHold = 60000));
  await add(t, 'second');
  await until(() => journals(userData)[0].files.includes('state.json.tmp'), 'a write under way');
  await sleep(300);
  await killApp(t);
  t = await launch(null, { userData });
  await sheet(t);
  await press(t, 'p431-2.pdf', 'Restore');
  await until(() => t.eval(() => !!window.__ls.doc), 'restored');
  await t.idle();
  const got = await texts(t);
  assert(got.includes('first') && !got.includes('second'), 'the state before the write: ' + got);
  await settled(t);
  await killApp(t);

  // 3. its file changed, then gone, then back: refused, kept, restored
  const bytes = readFileSync(f2);
  appendFileSync(f2, '% changed\n');
  t = await launch(null, { userData });
  rows = await sheet(t);
  assert(/changed by something else/.test(rows[0].text) && !rows[0].buttons.includes('Restore'), JSON.stringify(rows));
  await killApp(t);
  renameSync(f2, f2 + '.away');
  t = await launch(null, { userData });
  rows = await sheet(t);
  assert(/no longer where it was/.test(rows[0].text) && !rows[0].buttons.includes('Restore'), JSON.stringify(rows));
  await killApp(t);
  writeFileSync(f2, bytes);
  t = await launch(null, { userData });
  rows = await sheet(t);
  assert(rows[0].buttons.includes('Restore') && journals(userData).length === 1, 'kept until its file was back');

  // 4. a damaged part: kept, said, nothing restored
  const dir = `${userData}/Recovery/${journals(userData)[0].id}/`, j = journals(userData)[0];
  const part = j.state.packs[j.state.pages[0].at(-2)], good = readFileSync(dir + part);
  writeFileSync(dir + part, 'x');
  await press(t, 'p431-2.pdf', 'Restore');
  await until(() => t.eval(() => /were not restored/.test(document.getElementById('modal-root').textContent)), 'it says so');
  console.log(await t.eval(() => document.getElementById('modal-root').textContent.trim().split('\n')[0]));
  assert(journals(userData)[0]?.state && !(await t.eval(() => window.__ls.tabs.some((x) => x.doc))), 'kept, nothing opened');
  writeFileSync(dir + part, good);
  assert(t.errors().every((l) => !/p431|first/.test(l)), 'no content in the log');
  await killApp(t);
  t = await launch(null, { userData });
  await sheet(t);
  await press(t, 'p431-2.pdf', 'Restore');
  await until(() => t.eval(() => !!window.__ls.doc), 'restored once whole again');
  assert((await texts(t)).includes('first'), 'its text');
};
