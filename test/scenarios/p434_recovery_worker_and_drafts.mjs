// The journal's picture worker fails, or dies without a word, in the middle of a write: that write is
// tried again with a new worker, and later edits of that and of another document are journaled.
// Text open in the editor past its page's edge when the app goes comes back in the editor, with the
// warning, never on the page: Save refuses it, Undo once it fits gives the page as it was before that
// edit; a printed line and a new Add Text box.
// (Before: a dead worker's request never settled and nothing was journaled again; the draft came back
// as an object off the page, and Save wrote it clipped.)
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { profile, settled, killApp, journals, until, assert } from './lib_recovery.mjs';
import { TMP } from '../tmp.mjs';
process.env.LS_RECOVERY = '1';
const made = async (name) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
  p.drawText('Signature completed.', { x: 60, y: 30, size: 11, font: f });
  p.drawText('A line elsewhere', { x: 60, y: 400, size: 11, font: f });
  writeFileSync(TMP + name, await d.save());
  return TMP + name;
};
export default async ({ launch }) => {
  const A = await made('p434-a.pdf'), B = await made('p434-b.pdf');
  // 1. the worker (S_ONLY=printed|new runs one part of the second section)
  let userData = profile('p434'), t;
  if (!process.env.S_ONLY) {
  t = await launch(A, { userData });
  await t.eval(() => {
    window.__ls.recovery.limits.png = 800;
    const post = Worker.prototype.postMessage;
    window.__fail = [];
    Worker.prototype.postMessage = function (msg, ...rest) {
      const how = msg?.bmp && window.__fail.shift();
      if (how === 'error') return void setTimeout(() => this.dispatchEvent(new ErrorEvent('error', { message: 'made-up', cancelable: true })));
      if (how === 'silent') return this.terminate();
      return post.call(this, msg, ...rest);
    };
  });
  const picture = (color) => t.eval((color) => { const a = window.__ls, c = document.createElement('canvas'); c.width = 40; c.height = 30; const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, 40, 30); return a.features.addImageObject(c, 60, 45, { page: a.doc.pages[0], x: 200, y: 200 }); }, color);
  const state = (name) => journals(userData).find((j) => j.state?.doc?.name === name)?.state;
  let blobs = 0;
  for (const [how, color] of [[['error'], '#c00'], [['silent'], '#0a0'], [['error', 'silent'], '#00c']]) {
    await t.eval((how) => (window.__fail = how), how);
    await picture(color);
    await until(() => t.eval(() => !window.__fail.length), `${how}: reached the worker`, 10000);
    if (how.length > 1) await t.eval(() => void window.__ls.recovery.flush(true)); // (both tries failed: the next write does it)
    await until(() => (state('p434-a.pdf')?.blobs.length || 0) > blobs, `${how}: the picture is journaled`, 15000);
    blobs = state('p434-a.pdf').blobs.length;
  }
  await t.eval((how) => (window.__fail = how), ['silent', 'silent']);
  await picture('#cc0');
  await t.eval((p) => window.__ls.openPath(p), B);
  await t.idle();
  await picture('#0cc');
  await until(() => state('p434-b.pdf'), 'another document is journaled after both tries failed', 15000);
  await killApp(t);
  }

  // 2. drafts past the page
  for (const kind of process.env.S_ONLY ? [process.env.S_ONLY] : ['printed', 'new']) {
    userData = profile('p434-' + kind);
    t = await launch(A, { userData });
    const type = async () => {
      if (kind === 'printed') {
        await t.tool('text');
        await t.idle(300);
        await t.click(0, 70, 759);
        await t.eval(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.text-editor')); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); });
      } else {
        await t.tool('addtext');
        await t.idle(300);
        await t.click(0, 300, 740);
      }
      await t.win.waitForFunction(() => window.__ls.editor.isOpen);
      for (const s of ['first added', 'second added', 'third added', 'fourth added', 'fifth added']) (await t.win.keyboard.press('Enter'), await t.type(s));
      await t.win.waitForTimeout(600);
      await settled(t);
    };
    await type();
    const before = await t.eval(() => document.querySelector('.text-editor').innerText);
    assert(journals(userData).some((j) => j.state), 'journaled');
    await killApp(t);
    t = await launch(null, { userData });
    await until(() => t.eval(() => document.querySelectorAll('[data-recovery]').length), 'the sheet');
    await t.eval(() => [...document.querySelectorAll('[data-recovery] button')].find((b) => b.textContent === 'Restore').click());
    await until(() => t.eval(() => window.__ls.doc && window.__ls.editor.isOpen), `${kind}: restored in the editor`, 20000);
    await t.idle(300);
    const look = () => t.eval(() => { const a = window.__ls, p = a.doc.pages[0]; return { open: a.editor.isOpen, off: !!a.editor.active?.offPage, text: document.querySelector('.text-editor')?.innerText, toast: document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').textContent, onPage: JSON.stringify(p.objects.map((o) => o.lines?.map((l) => l.runs.map((r) => r.text).join('')))) }; });
    let s = await look();
    assert(s.off && s.text === before && /past the edge/.test(s.toast), `${kind}: with the warning: ` + JSON.stringify(s));
    assert(kind === 'new' || !/added/.test(s.onPage), `${kind}: not on the page: ` + s.onPage);
    await t.eval(() => window.__ls.run('save'));
    await t.idle(400);
    s = await look();
    assert(s.open && s.text === before, `${kind}: Save does not write it: ` + JSON.stringify(s));
    // (killed again while it waits in the editor: there again)
    await t.type('X');
    await t.win.waitForTimeout(500);
    await settled(t);
    await killApp(t);
    t = await launch(null, { userData });
    await until(() => t.eval(() => document.querySelectorAll('[data-recovery]').length), 'the sheet again');
    await t.eval(() => [...document.querySelectorAll('[data-recovery] button')].find((b) => b.textContent === 'Restore').click());
    await until(() => t.eval(() => window.__ls.doc && window.__ls.editor.isOpen), `${kind}: restored again`, 20000);
    s = await look();
    assert(s.text.includes('X') && s.text.includes('third added'), `${kind}: with what was typed since: ` + s.text);
    // made to fit, it commits
    await t.eval(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.text-editor')); getSelection().removeAllRanges(); getSelection().addRange(r); });
    await t.type('Fits');
    await t.win.keyboard.press('Escape');
    await t.idle(300);
    s = await look();
    assert(!s.open && /Fits/.test(s.onPage) && !/added/.test(s.onPage), `${kind}: committed once it fits: ` + JSON.stringify(s));
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(300);
    s = await look();
    assert(!/Fits|added/.test(s.onPage) && (kind === 'printed' ? /Signature completed/ : /^\[\]$/).test(s.onPage), `${kind}: Undo gives the page before the edit: ` + s.onPage);
    await killApp(t);
  }
};
