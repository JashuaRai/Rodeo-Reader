// The Codex batch review of bc8e67c, this area's three majors.
// 1. A page menu (sidebar, grid, the "+", More) closes on a tab switch, a window blur, a document
//    close, a change of the pages and any command; an item still clicked afterwards does nothing
//    and opens no file picker.
// 2. The sideways lock between pages of different widths: a page that fits is wholly in view, a
//    wider one shows its left edge, unless the user had moved the view sideways;
//    Letter 13 and landscape 14, both ways, by wheel, keys, scrollbar and jumps, 100 to 300%, the
//    sidebar shown and hidden; the user's own sideways move (the Hand, the scrollbar) is kept, also
//    onto a page of another width.
// 3. Enter and Space on a focused Organize control are the control's; on the grid, Enter opens.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { install, open as openGrid, labeled } from './lib_organize.mjs';
const bad = [];
const check = (c, m) => { if (process.env.P336_LOG) console.log(c ? 'ok' : 'NO', m.slice(0, 120)); if (c) return; if (process.env.P336_SOFT) (bad.push(m), console.log('CHECK FAILED: ' + m.slice(0, 400))); else throw new Error(m); };

export default async ({ launch }) => {
  const A = await labeled(TMP + 'p336a.pdf', 'Alpha', 6), B = await labeled(TMP + 'p336b.pdf', 'Beta', 4);
  const t = await launch(A);
  await t.idle();
  await install(t);
  const w = t.win, k = w.keyboard;
  // the picker, counted and answered by the test
  await t.app.evaluate(({ dialog }, f) => { globalThis.__picks = 0; dialog.showOpenDialog = async () => (globalThis.__picks++, { canceled: false, filePaths: [f] }); }, B);
  const picks = () => t.app.evaluate(() => globalThis.__picks);
  const n = () => t.eval(() => window.__ls.doc.pages.length);
  await t.eval((f) => window.__ls.openPath(f), B);
  await w.waitForFunction(() => window.__ls.doc?.pages.length === 4, null, { timeout: 15000 });
  const front = () => t.eval(() => window.__ls.tabs.findIndex((x) => x.doc === window.__ls.doc));
  const to = async (i) => { for (let q = 0; q < 3 && (await front()) !== i; q++) { await t.eval(() => window.__ls.run('nextTab')); await t.idle(300); } };
  const menus = () => t.eval(() => document.querySelectorAll('.ctx-menu, .org-menu').length);
  const side = async (i) => {
    await t.eval(() => window.__ls.goToPage(1));
    await t.idle(150);
    const p = await t.eval((i) => { const r = window.__ls.thumbEl(i).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 30 }; }, i);
    await w.mouse.click(p.x, p.y, { button: 'right' });
    await t.idle(120);
  };

  // ---------- 1. menus ----------
  console.log('1 menus');
  {
    await to(0);
    // the reviewer's case: Control-Tab with the menu up
    await side(0);
    check((await menus()) === 1, 'the sidebar menu opens');
    await k.press('Control+Tab');
    await t.idle(400);
    check((await front()) === 1 && (await menus()) === 0, 'Control-Tab closes the sidebar menu: ' + [await front(), await menus()]);
    await to(0);
    // an item of a menu that is no longer up, clicked all the same (kept in hand), every item: nothing
    for (const label of ['Insert pages from file', 'Insert blank', 'Delete', 'Rotate page right', 'Extract', 'Move down']) {
      await side(0);
      await t.eval((label) => { window.__item = [...document.querySelectorAll('.ctx-menu div')].find((b) => b.textContent.startsWith(label)); }, label);
      check(await t.eval(() => !!window.__item), 'the item exists: ' + label);
      await to(1);
      const tabs0 = await t.eval(() => window.__ls.tabs.length), p0 = await picks(), n1 = await n();
      await t.eval(() => window.__item.click());
      await t.idle(400);
      check((await n()) === n1 && n1 === 4 && (await picks()) === p0 && (await t.eval(() => window.__ls.tabs.length)) === tabs0 && (await t.eval(() => window.__ls.doc.pages.every((p) => !p.userRotation))), `stale "${label}" on the other document: nothing, no picker: ` + JSON.stringify([await n(), await picks(), p0]));
      await to(0);
      check((await n()) === 6, `stale "${label}": nor on its own`);
      await t.eval(() => (window.__item = null));
    }
    // its page gone: refused
    await side(1);
    await t.eval(() => { window.__item = [...document.querySelectorAll('.ctx-menu div')].find((b) => b.textContent.startsWith('Insert pages from file')); });
    await t.eval(() => window.__ls.commands.deletePage());
    await t.idle(300);
    check((await menus()) === 0, 'a change of the pages closes the sidebar menu');
    const p1 = await picks();
    await t.eval(() => window.__item.click());
    await t.idle(300);
    check((await picks()) === p1 && (await n()) === 5, 'its page deleted: refused, no picker');
    await t.eval(() => window.__ls.commands.undo());
    await t.idle(300);
    // blur, a command, a document close
    const closers = {
      'a window blur': () => t.eval(() => window.dispatchEvent(new Event('blur'))),
      'a command': () => t.eval(() => window.__ls.run('rotatePage')),
      'Undo': () => t.eval(() => window.__ls.run('undo')),
      'a new selection': () => t.eval(() => window.__ls.setPageSelection([window.__ls.doc.pages[3]])),
    };
    for (const [name, fn] of Object.entries(closers)) {
      await side(1);
      check((await menus()) === 1, 'the sidebar menu opens: ' + name);
      await fn();
      await t.idle(300);
      check((await menus()) === 0, name + ' closes the sidebar menu');
    }
    check((await t.eval(() => window.__ls.doc.pages.every((p) => !p.userRotation))) && (await n()) === 6, 'and the file is as it was');
    // its keys: arrows and Return, Escape; a plain letter doesn't pass; a wheel outside closes it
    await side(0);
    await k.press('ArrowUp');
    check((await t.eval(() => document.querySelector('.ctx-menu .hover')?.textContent)) === 'Delete page', 'Arrow Up takes the last row');
    const tool0 = await t.eval(() => window.__ls.tool);
    await k.press('l');
    check((await t.eval(() => window.__ls.tool)) === tool0 && (await menus()) === 0, 'a letter closes the menu and goes no further');
    await side(0);
    await k.press('Escape');
    check((await menus()) === 0, 'Escape closes it');
    await side(0);
    check(await t.eval(() => [...document.querySelectorAll('.ctx-menu div')].find((b) => b.textContent === 'Move up').classList.contains('off')), 'Move up is off on page 1');
    await w.mouse.move(700, 500);
    await w.mouse.wheel(0, 40);
    await t.idle(100);
    check((await menus()) === 0, 'a wheel outside closes it');
    // a picker open while another tab is asked for: the pages never go into that one
    await t.app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = () => new Promise((r) => { globalThis.__answer = () => r({ canceled: false, filePaths: [f] }); }); }, B);
    await side(0);
        await w.click('.ctx-menu div:has-text("Insert pages from file")');
    for (let q = 0; q < 40 && !(await t.app.evaluate(() => !!globalThis.__answer)); q++) await w.waitForTimeout(50);
    await t.eval(() => void window.__ls.showTab(1)); // (idle would wait for the picker)
    await w.waitForTimeout(600);
    await t.app.evaluate(() => globalThis.__answer());
    await t.idle(800);
    const lens = await t.eval(() => window.__ls.tabs.map((x) => (x.doc === window.__ls.doc ? window.__ls.doc : x.doc).pages.length));
    check([6, 10].includes(lens[0]) && lens[1] === 4, 'the picker answered behind another tab: never in that tab: ' + JSON.stringify([await front(), lens]));
    await to(0);
    if (lens[0] === 10) (await t.eval(() => window.__ls.run('undo')), await t.idle(300));
    check((await n()) === 6, 'and one Undo takes it out: ' + (await n()));
    await t.app.evaluate(({ dialog }, f) => { globalThis.__answer = null; dialog.showOpenDialog = async () => (globalThis.__picks++, { canceled: false, filePaths: [f] }); }, B);
    await to(0);
    // the menu still works in its own document
    await side(1);
    await w.click('.ctx-menu div:has-text("Insert blank page after")');
    await t.idle(300);
    check((await n()) === 7, 'a menu in front of its own document still acts');
    await t.eval(() => window.__ls.commands.undo());
    await t.idle(300);
    // the grid's page menu, the "+" and More
    const openers = {
      'page menu': async () => { const c = await t.eval(() => window.__o.cellPoint(1)); await w.mouse.click(c.x, c.y, { button: 'right' }); },
      '"+"': async () => { const g = await t.eval(() => window.__o.gapPoint(2)); await w.mouse.move(20, 70); await w.mouse.move(g.x, g.y, { steps: 3 }); await t.idle(60); const r = await t.eval(() => { const e = document.querySelector('.org-plus'), b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }); await w.mouse.click(r.x, r.y); },
      More: async () => { const c = await t.eval(() => window.__o.cellPoint(1)); await w.mouse.move(20, 70); await w.mouse.move(c.x, c.y, { steps: 3 }); await t.idle(60); const r = await t.eval(() => { const b = document.querySelector('.org-hover [data-act=more]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }); await w.mouse.click(r.x, r.y); },
    };
    for (const [name, up] of Object.entries(openers)) {
      for (const [how, fn] of [['Control-Tab', () => k.press('Control+Tab')], ['a blur', () => t.eval(() => window.dispatchEvent(new Event('blur')))], ['a command', () => t.eval(() => window.__ls.run('zoom100'))], ['a change of the pages', () => t.eval(() => window.__ls.commands.blankPage && window.__ls.movePagesTo([window.__ls.doc.pages[5]], window.__ls.doc.pages[0]))]]) {
        await to(0);
        if (!(await t.eval(() => window.__o.isOpen()))) await openGrid(t);
        await t.eval(() => { window.__o.setAcross(6); window.__o.scroller().scrollTop = 0; window.__o.setSel([0]); });
        await t.idle(120);
        await up();
        await t.idle(120);
        check((await menus()) === 1, `grid ${name} opens (${how})`);
        await t.eval(() => { window.__item = [...document.querySelectorAll('.org-menu div')].find((b) => /from file/i.test(b.textContent)); window.__click = window.__item.onclick; });
        const p0 = await picks();
        await fn();
        await t.idle(400);
        check((await menus()) === 0, `grid ${name}: ${how} closes it`);
        // (its handler, kept in hand, on the other document)
        if (how === 'Control-Tab') {
          const n1 = await n();
          await t.eval(() => window.__click.call(window.__item));
          await t.idle(300);
          check((await front()) === 1 && (await n()) === n1 && (await picks()) === p0, `grid ${name}: a stale item on the other document: nothing, no picker`);
        }
        if (how === 'a change of the pages') await t.eval(() => window.__ls.commands.undo());
        await t.idle(200);
      }
    }
    await to(0);
    if (await t.eval(() => window.__o.isOpen())) await t.eval(() => window.__o.close());
    await t.idle(200);
    // a document close
    await to(1);
    await side(0);
    await t.eval(() => window.__ls.run('closeTab'));
    await t.idle(500);
    check((await menus()) === 0, 'closing the document closes the sidebar menu');
    await t.eval(() => { window.__item = window.__click = null; });
  }

  console.log('3 keys');
  // ---------- 3. Enter and Space on the grid's controls ----------
  {
    await to(0);
    const rot = () => t.eval(() => window.__ls.doc.pages.map((p) => p.userRotation).join());
    const isOpen = () => t.eval(() => window.__o.isOpen());
    const focusBtn = (label) => t.eval((label) => { const b = [...document.querySelectorAll('.org-bar button')].find((x) => (x.getAttribute('aria-label') || x.textContent).startsWith(label)); b.focus(); return document.activeElement === b; }, label);
    await openGrid(t);
    await t.eval(() => window.__o.setSel([1]));
    for (const [key, want] of [['Enter', '0,270,0,0,0,0'], ['Space', '0,180,0,0,0,0']]) {
      check(await focusBtn('Rotate Left'), 'Rotate Left takes the keyboard focus');
      await k.press(key);
      await t.idle(300);
      check((await isOpen()) && (await rot()) === want, `${key} on Rotate Left rotates page 2 once, the grid stays open: ` + JSON.stringify([await isOpen(), await rot()]));
    }
    await focusBtn('Insert Blank');
    await k.press('Enter');
    await t.idle(300);
    check((await isOpen()) && (await n()) === 7, 'Enter on Insert Blank Page inserts: ' + (await n()));
    await t.eval(async () => { const a = window.__ls; for (let q = 0; q < 3; q++) await a.commands.undo(); });
    await t.idle(300);
    // the size and the hover controls
    const wide = () => t.eval(() => [window.__o.geo().cols, document.querySelector('.org-size span').textContent].join());
    const w0 = await t.eval(() => window.__o.geo().cols);
    for (const [label, d] of [['Bigger pages', -1], ['Smaller pages', 0]]) {
      await t.eval((l) => document.querySelector(`.org-size [aria-label="${l}"]`).focus(), label);
      await k.press('Enter');
      await t.idle(200);
      check((await isOpen()) && (await wide()) === `${w0 + d},${w0 + d} wide`, `Enter on ${label}: ` + (await wide()));
    }
    for (const key of ['Enter', 'Space']) {
      const c = await t.eval(() => window.__o.cellPoint(2));
      await w.mouse.move(20, 70);
      await w.mouse.move(c.x, c.y, { steps: 3 });
      await t.idle(100);
      await t.eval(() => document.querySelector('.org-hover [data-act=more]').focus());
      await k.press(key);
      await t.idle(200);
      check((await isOpen()) && (await menus()) === 1, `${key} on the focused More opens its menu: ` + JSON.stringify([await isOpen(), await menus()]));
      await k.press('Escape');
      await t.idle(100);
      check((await isOpen()) && (await menus()) === 0, 'Escape closes just the menu');
    }
    // on the grid: Enter opens the selected page
    await t.eval(() => { window.__o.setSel([1]); window.__o.scroller().focus(); });
    await k.press('Enter');
    await t.idle(300);
    check(!(await isOpen()) && (await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current))) === 1, 'Enter on the grid opens page 2');
    // Enter on Done closes
    await openGrid(t);
    await focusBtn('Done');
    await k.press('Enter');
    await t.idle(300);
    check(!(await isOpen()), 'Enter on Done closes the grid');
  }
  const e1 = t.errors();
  await t.close();
  check(!e1.length, 'console errors: ' + e1.join('\n'));

  // ---------- 2. the lock between Letter and landscape ----------
  console.log('2 lock');
  {
    const file = TMP + 'p336-mixed.pdf', d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 40; i++) d.addPage([14, 15, 27].includes(i) ? [792, 612] : [612, 792]).drawText(`Packet page ${i}`, { x: 72, y: 500, size: 16, font: f });
    writeFileSync(file, await d.save());
    const t = await launch(file);
    await t.idle();
    const w = t.win;
    const st = () => t.eval(() => {
      const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), i = a.doc.pages.indexOf(a.current), b = a.pageRectModel(i);
      return { cur: i + 1, gap: Math.round((b.left - r.left - v.clientLeft) * 10) / 10, w: Math.round(b.width), vw: v.clientWidth, l: v.scrollLeft, max: v.scrollWidth - v.clientWidth };
    });
    // as the rule places a page after one of another width: centred, or its left edge in view with
    // at most the margin
    const placed = (s) => (s.w <= s.vw ? s.gap >= -0.5 && s.gap + s.w <= s.vw + 0.5 : s.gap >= -0.5 && s.gap <= 32.5);
    const mid = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const thirdTo = (n, up) => t.eval(([n, up]) => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), b = a.pageRectModel(n - 1), y = r.top + v.clientHeight / 3; return up ? b.bottom - y : b.top - y; }, [n, up]);
    const ways = {
      wheel: async (n, up) => { await w.mouse.move(mid.x, mid.y); for (let q = 0; q < 200; q++) { const left = await thirdTo(n, up); if (up ? left > 60 : left < -60) break; await w.mouse.wheel(0, up ? -120 : 120); await t.idle(10); } },
      arrows: async (n, up) => { await t.eval(() => document.getElementById('viewport').focus()); for (let q = 0; q < 400; q++) { const left = await thirdTo(n, up); if (up ? left > 20 : left < -20) break; await w.keyboard.press(up ? 'ArrowUp' : 'ArrowDown'); if (q % 6 === 5) await t.idle(40); } },
      pageKey: async (n, up) => { await t.eval(() => document.getElementById('viewport').focus()); await w.keyboard.press(up ? 'PageUp' : 'PageDown'); },
      scrollbar: (n, up) => t.eval(async ([n, up]) => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), y = r.top + v.clientHeight / 3; for (let q = 0; q < 300; q++) { const b = a.pageRectModel(n - 1), left = up ? b.bottom - y : b.top - y; if (up ? left > 60 : left < -60) break; v.scrollTop += up ? -90 : 90; await new Promise((z) => requestAnimationFrame(z)); } }, [n, up]),
      jump: (n) => t.eval((n) => window.__ls.goToPage(n), n),
      rail: async (n) => { await t.eval(() => { const e = document.getElementById('nav-page-box'); e.focus(); e.select(); }); await w.keyboard.type(String(n)); await w.keyboard.press('Enter'); },
    };
    for (const shown of [true, false]) {
      await t.eval((shown) => { if (window.__lsSidebar.shown() !== shown) window.__ls.run('sidebar.toggle'); }, shown);
      await t.idle(300);
      for (const z of shown ? [1, 1.75, 3] : [1.75]) {
        await t.eval((z) => window.__ls.setZoom(z), z);
        for (const [name, go] of Object.entries(ways)) {
          const what = `${Math.round(z * 100)}%, sidebar ${shown ? 'shown' : 'hidden'}, ${name}`;
          await t.eval(() => window.__ls.goToPage(13));
          await t.idle(120);
          await go(14, false);
          await t.idle(200);
          let s = await st();
          check(s.cur === 14 && placed(s), `${what}: Letter 13 to landscape 14: ` + JSON.stringify(s));
          // within the two landscape pages nothing moves
          const l = s.l;
          await go(15, false);
          await t.idle(200);
          s = await st();
          check(s.cur === 15 && s.l === l, `${what}: 14 to 15, the same width: the sideways position stays: ` + JSON.stringify([l, s]));
          await go(16, false);
          await t.idle(200);
          s = await st();
          check(s.cur === 16 && placed(s), `${what}: landscape 15 to Letter 16: ` + JSON.stringify(s));
          await go(15, true);
          await t.idle(200);
          s = await st();
          check(s.cur === 15 && placed(s), `${what}: back up to landscape 15: ` + JSON.stringify(s));
          await t.eval(() => window.__ls.goToPage(14));
          await t.idle(120);
          await go(13, true);
          await t.idle(200);
          s = await st();
          check(s.cur === 13 && placed(s), `${what}: back up to Letter 13: ` + JSON.stringify(s));
        }
        // the user's own sideways position (the Hand): kept on the page, and onto a page of any width
        // that still shows a third of the view across
        const x0 = await st();
        await t.tool('hand');
        await w.mouse.move(mid.x, mid.y);
        await w.mouse.down();
        await w.mouse.move(mid.x - 45, mid.y, { steps: 4 });
        await w.mouse.up();
        await t.tool('select');
        await t.idle(150);
        const s0 = await st();
        if (s0.l !== x0.l) {
          await t.eval(() => window.__ls.goToPage(14));
          await t.idle(200);
          const s = await st();
          check(s.l === s0.l, `${z}: the user's own sideways pan is kept: ` + JSON.stringify([x0, s0, s]));
          // Fit Width ends it
          await t.eval(() => window.__ls.run('zoomFitWidth'));
          await t.idle(150);
          await t.eval((z) => window.__ls.setZoom(z), z);
          await t.eval(() => window.__ls.goToPage(13));
          await t.idle(150);
          await t.eval(() => window.__ls.goToPage(14));
          await t.idle(150);
          check(placed(await st()), `${z}: after Fit Width the rule is back: ` + JSON.stringify(await st()));
        }
        await t.eval(() => window.__ls.goToPage(14)), await t.idle(100);
        await t.eval(() => window.__ls.goToPage(13)), await t.idle(100);
      }
    }
    const e = t.errors();
    await t.close();
    check(!e.length, 'console errors: ' + e.join('\n'));
  }
  if (bad.length) throw new Error(bad.length + ' checks failed:\n' + bad.join('\n'));
};
