// The tutorial's screenshots (renderer/tutorial/), all from made-up documents: run by hand after an
// interface change (it writes into renderer/). Dark, 1440 x 900, as the app starts.
import { rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { makeBig } from '../gen/make_big.mjs';
import { showPage } from './lib_editboxes.mjs';
import { grabPoint } from './lib_blocks.mjs';
import { install, open as openGrid } from './lib_organize.mjs';

const ellipse = (cx, cy, rx, ry, n = 48) => Array.from({ length: n + 1 }, (_, i) => [cx + rx * Math.cos((i / n) * 2 * Math.PI), cy + ry * Math.sin((i / n) * 2 * Math.PI)]);
const D = new URL('../../renderer/tutorial/', import.meta.url).pathname;
const only = (n) => !process.env.TUT_ONLY || process.env.TUT_ONLY.split(',').includes(n);
export default async ({ launch }) => {
  const Y = (y) => 792 - y;
  const start = async (file, n) => {
    const userData = `${TMP}profile-tut-${n}`;
    rmSync(userData, { recursive: true, force: true });
    const t = await launch(file, { userData });
    await t.idle(400);
    return t;
  };
  const shot = async (t, name) => {
    await t.win.waitForTimeout(900); // (a dialog may be open: no idle)
    await t.win.screenshot({ path: D + name + '.png' });
  };
  let t;
  if (only('start')) {
    t = await start(null, 1);
    await t.win.screenshot({ path: D + '01-start.png' });
    await t.close();
  }
  if (only('letter')) {
    t = await start('test/fixtures/word_letter.pdf', 2);
    await t.tool('lasso');
    await t.drag(0, ellipse(200, 85, 145, 20));
    await shot(t, '02-lasso');
    await t.dragTo(0, [200, 85], 0, [330, 742]);
    await shot(t, '03-moved');
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(400);
    await t.tool('text');
    await t.click(0, 498, Y(386));
    await t.selectText('$42.00');
    await t.type('$57.25');
    await shot(t, '04-text');
    await t.key('Escape');
    await t.tool('sign');
    { const c = await t.pt(0, 300, 300); await t.win.mouse.click(c.x, c.y); }
    await t.win.waitForSelector('.sig-pad');
    await t.win.click('[data-tab=type]');
    await t.win.fill('[data-k=name]', 'Alex Morgan');
    await shot(t, '05-signature');
    await t.win.click('[data-act=save]');
    await t.idle(400);
    await t.eval(() => { const a = window.__ls; a.goToPage(2); a.run('zoomFit'); });
    await t.idle(800);
    await t.move(1, 150, 395);
    await t.win.waitForTimeout(3000); // (the toast)
    await shot(t, '06-stamp');
    await t.close();
  }
  if (only('scan')) {
    t = await start('test/fixtures/scanned.pdf', 3);
    await t.tool('text');
    await t.click(0, 120, 185);
    await t.selectText('Eleanor');
    await t.type('Margaret');
    await shot(t, '07-scan-text');
    await t.key('Escape');
    await t.close();
    t = await start('test/fixtures/scanned.pdf', 4);
    await t.eval(async () => { const a = window.__ls; const j = window.__lsOcr.start(a.doc.pages, {}); await j.promise; });
    await t.idle(6000); // (its toast)
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.keyboard.type('the');
    await t.idle(1500);
    await shot(t, '14-ocr-find');
    await t.close();
  }
  if (only('erase')) {
    t = await start('test/fixtures/photo_sign.jpg', 5);
    await t.tool('marquee');
    await t.drag(0, [[1520, 455], [2390, 548]]);
    await shot(t, '08-erase-select');
    await t.key('Backspace');
    await t.idle(1500);
    await shot(t, '09-erased');
    await t.close();
  }
  if (only('big')) {
    t = await start(await makeBig(TMP + 'big600.pdf', 600), 6);
    await t.eval(() => window.__ls.goToPage(212));
    await t.idle(1500);
    await shot(t, '10-big-document');
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.keyboard.type('wound care');
    await t.win.waitForFunction(() => /of/.test(document.querySelector('#find-bar')?.textContent || ''), null, { timeout: 60000, polling: 100 });
    await t.idle(4000);
    await t.win.keyboard.press('Enter');
    await t.eval(() => window.__ls.features.showSidebarTab('search'));
    await t.idle(1500);
    await shot(t, '11-find');
    await t.eval(() => window.__ls.features.showSidebarTab('thumbs'));
    await t.win.keyboard.press('Escape');
    await t.eval(() => { window.__ls.goToPage(1); window.__ls.run('hf.dialog'); });
    await t.win.waitForTimeout(3000);
    await t.eval(() => { const i = [...document.querySelectorAll('.modal textarea, .modal input[type=text], .modal input:not([type])')].filter((x) => x.getClientRects().length); window.__hf = i.map((x) => x.dataset.k || x.id || x.name || x.placeholder); });
    await shot(t, '13-header-footer');
    console.log('hf fields', await t.eval(() => window.__hf));
    await t.win.keyboard.press('Escape');
    await t.idle(500);
    await install(t);
    await t.eval(() => window.__ls.goToPage(8));
    await openGrid(t);
    await t.eval(() => window.__o.setSel([7, 8]));
    await t.eval(() => window.__orgQuiet());
    { const c = await t.eval(() => window.__o.cellPoint(8)); await t.win.mouse.move(c.x - 20, c.y); await t.win.mouse.move(c.x, c.y, { steps: 3 }); }
    await shot(t, '15-organize');
    await t.close();
  }
  if (only('para')) {
    t = await start('test/fixtures/text_reflow.pdf', 7);
    await t.tool('text');
    const boxes = await showPage(t, 0);
    const b = boxes.filter((x) => x.ids?.length > 2)[0];
    const g = await grabPoint(t, 0, b);
    await t.click(0, ...g);
    await shot(t, '16-block');
    await t.key('Escape');
    await t.click(0, b.x + 3, b.y + 6);
    await t.win.keyboard.press('Home');
    await t.type('Yesterday, after the inspection, ');
    await shot(t, '12-paragraph');
    await t.key('Escape');
    await t.close();
  }
};
