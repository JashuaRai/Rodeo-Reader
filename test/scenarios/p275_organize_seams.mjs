// Organize Pages beside the other features: an open text edit is committed before the grid
// covers the page; Find's hit and Go to Page lead out of the grid to the page; Undo / Redo
// by key while it shows; a page edit (a feature's ctx.mutate) re-renders its thumbnail;
// with nothing selected the Page menu's commands do nothing there; the grid follows the
// front tab; the Page menu acts on the grid's selection.
import { TMP } from '../tmp.mjs';
import { assert, install, open, sel, clickCell, labeled } from './lib_organize.mjs';

export default async ({ launch }) => {
  const file = await labeled(TMP + 'org12.pdf', 'Page', 12);
  const other = await labeled(TMP + 'orgA.pdf', 'Alpha', 2);
  const t = await launch(file);
  await t.idle();
  await install(t);
  const isOpen = () => t.eval(() => window.__o.isOpen());
  const cur = () => t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current));

  // an open text edit: committed (its own undo step) before the grid opens
  await t.tool('text');
  const c = await t.pt(0, 76, 84);
  await t.win.mouse.click(c.x, c.y);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 20000 });
  await t.idle(200);
  await t.win.keyboard.press('End');
  await t.win.keyboard.type(' EDITED', { delay: 15 });
  await open(t);
  const txt = await t.eval(() => window.__ls.doc.pages[0].objects.filter((o) => o.kind === 'text').map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join(' ')).join('|'));
  assert(!(await t.eval(() => window.__ls.editor.isOpen)) && txt.includes('EDITED'), 'text edit committed before opening: ' + txt);
  await t.tool('move');

  // Undo / Redo by key with the grid open; the thumbnail follows the page
  const sig = () => t.eval(async () => { await window.__orgQuiet(); const d = document.querySelector('.org-cell canvas').toDataURL(); let s = 0; for (let i = 0; i < d.length; i++) s = (s * 31 + d.charCodeAt(i)) >>> 0; return s; });
  const s1 = await sig();
  await t.win.keyboard.press('Meta+Z');
  await t.idle(300);
  const s0 = await sig();
  assert(s0 !== s1 && (await isOpen()), 'undo of the text edit by key, thumbnail re-rendered');
  await t.win.keyboard.press('Meta+Shift+Z');
  await t.idle(300);
  assert((await sig()) === s1, 'redo by key, thumbnail back');

  // a feature edit (ctx.mutate) on page 1 shows in its thumbnail
  await t.eval(() => {
    const ctx = window.__ls.features, page = window.__ls.doc.pages[0];
    const cv = document.createElement('canvas');
    cv.width = cv.height = 40;
    const g = cv.getContext('2d');
    g.fillStyle = '#d00';
    g.fillRect(0, 0, 40, 40);
    return ctx.addImageObject(cv, 300, 300, { page, x: 150, y: 250 });
  });
  await t.idle(300);
  const s2 = await sig();
  assert(s2 !== s1, 'the thumbnail shows the new object');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);

  // nothing selected: the Page menu's Delete Page and Rotate do nothing in the grid
  await t.eval(() => window.__ls.run('deselect'));
  const n0 = await t.eval(() => window.__ls.doc.pages.length);
  await t.eval(() => window.__ls.run('deletePage'));
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle(200);
  assert((await t.eval(() => window.__ls.doc.pages.length)) === n0 && (await t.eval(() => window.__ls.doc.pages.every((p) => !p.userRotation))), 'page commands with nothing selected do nothing');
  // with a selection the Page menu acts on it
  await clickCell(t, 5);
  await clickCell(t, 6, ['Shift']);
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle(200);
  assert((await t.eval(() => window.__ls.doc.pages.map((p) => p.userRotation).join())) === '0,0,0,0,0,90,90,0,0,0,0,0', 'Page menu rotate acts on the grid selection');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(200);

  // the grid follows the front tab (another file opened while it shows), and back
  await t.eval((f) => window.__ls.openPath(f), other);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc.pages.length === 2);
  await t.idle(400);
  assert((await isOpen()) && (await t.eval(() => document.querySelectorAll('.org-cell').length)) === 2, 'the grid shows the newly opened file');
  assert((await t.eval(() => [...window.__ls.views.values()].filter((v) => v.visible).length)) === 0, 'its page views stay covered');
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(400);
  assert((await isOpen()) && (await t.eval(() => document.querySelectorAll('.org-cell').length)) === 12, 'back to the first file in the grid');

  // Find's hit leads out of the grid, to its page
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.waitForSelector('#find-q');
  await t.win.fill('#find-q', 'Page 7');
  await t.win.waitForFunction(() => !window.__lsOrganize.isOpen(), null, { timeout: 15000 });
  await t.idle(300);
  assert((await cur()) === 6, 'Find went to page 7: ' + (await cur()));
  assert((await t.eval(() => window.__ls.views.get(window.__ls.current).visible)), 'its view is shown');
  await t.win.keyboard.press('Escape');
  await t.idle(200);

  // Go to Page leads out too
  await open(t);
  await t.eval(() => window.__ls.run('page.goto', 10));
  await t.idle(300);
  assert(!(await isOpen()) && (await cur()) === 9, 'Go to Page left the grid at page 10');
  const errs = t.errors();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
