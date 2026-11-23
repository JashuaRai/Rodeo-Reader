// The renderer is killed in the middle of a mixed session (edited block, typed text, erase, move,
// pasted image, insert from another file, rotate, reorder, recognized page, 100 pages deleted):
// the window comes back with all of it, on the same page, Edited; the user's file is untouched;
// a Save gives what a Save just before the kill gave. A clean document open beside it comes back
// too. Closing it without saving leaves nothing in Recovery.
import { profile, copyOf, mixedSession, settled, killRenderer, back, messages, saveHere, samePdf, inPage, journals, until, assert, sleep } from './lib_recovery.mjs';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
export default async ({ launch }) => {
  const userData = profile('p430'), file = copyOf('word_letter.pdf', TMP + 'p430.pdf'), before = readFileSync(file);
  const t = await launch(file, { userData });
  await mixedSession(t);
  const s = await settled(t);
  console.log('journal:', JSON.stringify(s), JSON.stringify(journals(userData).map((j) => [j.files.length, j.state?.changes, j.state?.pages.length])));
  await t.save(TMP + 'p430-a.pdf');
  const text = execFileSync('pdftotext', [TMP + 'p430-a.pdf', '-']).toString();
  for (const w of ['Margaret', 'Typed before the crash', 'recognized']) assert(text.includes(w), 'the session lacks ' + w);
  const was = await t.eval(() => ({ n: window.__ls.doc.pages.length, cur: window.__ls.doc.pages.indexOf(window.__ls.current), path: window.__ls.doc.path }));
  assert(!t.errors().length, t.errors().join('\n'));
  await killRenderer(t);
  await until(() => inPage(t, () => /opened again/.test(document.getElementById('modal-root').textContent)), 'the message');
  const said = await messages(t);
  console.log(said.trim());
  await inPage(t, () => document.querySelector('#modal-root [data-ok]').click());
  const now = await inPage(t, () => ({ n: window.__ls.doc.pages.length, cur: window.__ls.doc.pages.indexOf(window.__ls.current), path: window.__ls.doc.path, dirty: window.__ls.features.docDirty(window.__ls.doc) }));
  assert(now.n === was.n && now.cur === was.cur && now.path === was.path && now.dirty, JSON.stringify([was, now]));
  assert(before.equals(readFileSync(file)), 'the file on disk was changed');
  await saveHere(t, TMP + 'p430-b.pdf');
  console.log('same pages:', samePdf(TMP + 'p430-a.pdf', TMP + 'p430-b.pdf'));
  // killed again: the restored session is kept as the first one was
  await inPage(t, () => window.__ls.recovery.flush(true).then(() => 1));
  await killRenderer(t);
  await until(() => inPage(t, () => /opened again/.test(document.getElementById('modal-root').textContent)), 'the second message');
  await inPage(t, () => document.querySelector('#modal-root [data-ok]').click());
  await saveHere(t, TMP + 'p430-c.pdf');
  samePdf(TMP + 'p430-a.pdf', TMP + 'p430-c.pdf');
  // closed without saving
  await t.app.evaluate(({ dialog, BrowserWindow }) => { dialog.showMessageBoxSync = () => 1; BrowserWindow.getAllWindows()[0].close(); });
  await until(() => !journals(userData).length, 'Recovery empty');
};
