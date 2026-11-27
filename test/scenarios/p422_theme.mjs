// The appearance switch (js/theme.js, features/theme.js): the title-bar button and View ▸ Light
// Appearance change colours and nothing else. With a document and its thumbnails, a text editor and
// the inspector, Find and Organize Pages open, every element's box and the page's place stay the
// same; what lies on the paper (box outlines, handles, the editor's line) keeps its colours; text
// stays readable on what it lies on (Combine Files' staging grid and the dialogs too). Remembered
// over a relaunch, and one setting in every window.
import { rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const userData = TMP + 'profile-p422';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch('test/fixtures/invoice.pdf', { userData });
  const theme = () => t.eval(() => document.documentElement.dataset.theme);
  // every shown element's box (an icon's inside apart), the page's own place, and what is on the paper
  const look = () => t.eval(() => {
    const out = {};
    let n = 0;
    for (const e of document.querySelectorAll('body *')) {
      if (e.closest('svg') && e.tagName !== 'svg') continue;
      const r = e.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const key = `${n++} ${e.tagName}#${e.id}.${e.getAttribute('class') || ''}`;
      out[key] = [r.left, r.top, r.width, r.height].map((x) => Math.round(x * 100) / 100).join();
    }
    const paper = [...document.querySelectorAll('#pages .eb-text, #pages .eb-object, #pages .text-box, #pages .ed-h, #pages .sel-box, #pages .sel-box .h, #pages .page')].slice(0, 400).map((e) => { const s = getComputedStyle(e), b = getComputedStyle(e, '::before'); return [e.className, parseFloat(s.borderTopWidth) ? s.borderTopColor : '', s.outlineStyle === 'none' ? '' : s.outlineColor, s.backgroundColor, b.content === 'none' || !parseFloat(b.borderTopWidth) ? '' : b.borderTopColor, e.classList.contains('page') ? '' : s.boxShadow].join(';'); });
    const P = window.__ls.pageRectModel(0), v = document.getElementById('viewport');
    return { boxes: out, page: [P.left, P.top, P.width, v.scrollLeft, v.scrollTop].join(), paper: paper.filter((x) => !x.startsWith('page')).join('\n'), pages: paper.filter((x) => x.startsWith('page')).join(), bg: getComputedStyle(document.getElementById('titlebar')).backgroundColor, body: getComputedStyle(document.body).backgroundColor };
  });
  const compare = async (what) => {
    const a = await look(), was = await theme();
    await t.win.click('#theme-btn');
    const b = await look(); // (at once: no wait)
    assert((await theme()) !== was && a.bg !== b.bg && a.body !== b.body, `${what}: the colours changed at once: ` + JSON.stringify([was, a.bg, b.bg]));
    const ka = Object.keys(a.boxes), diff = ka.filter((k) => a.boxes[k] !== b.boxes[k]);
    assert(ka.length === Object.keys(b.boxes).length && ka.length > 60 && !diff.length, `${what}: every box the same (${ka.length}): ` + diff.slice(0, 5).map((k) => `${k}: ${a.boxes[k]} -> ${b.boxes[k]}`).join(' | '));
    assert(a.page === b.page, `${what}: the page where it was: ${a.page} -> ${b.page}`);
    assert(a.paper === b.paper && a.pages === b.pages, `${what}: what is on the paper keeps its colours`);
    await t.idle(300); // (and nothing follows)
    const c = await look(), late = ka.filter((k) => a.boxes[k] !== c.boxes[k]);
    assert(!late.length && c.page === a.page && c.bg === b.bg, `${what}: nothing after it: ` + late.slice(0, 5).join(' | '));
    await t.win.click('#theme-btn');
    assert((await theme()) === was, `${what}: and back`);
    await t.idle(100);
    return ka.length;
  };
  // the texts shown against what they lie on: 4.5 to 1 (disabled controls and the paper's own apart)
  const readable = (what) => t.eval((what) => {
    const num = (s) => (s.match(/[\d.]+/g) || []).map(Number);
    const over = (f, b) => { const al = f[3] ?? 1; return [0, 1, 2].map((i) => f[i] * al + b[i] * (1 - al)); };
    const lum = (c) => { const [r, g, b] = c.map((x) => (x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const bad = [];
    for (const e of document.querySelectorAll('body *')) {
      if (e.closest('#pages, svg, .sig-pad, .type-preview, option, [inert]') || e.closest(':disabled, .off') || !e.checkVisibility({ visibilityProperty: true })) continue;
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const stack = [];
      for (let p = e; p; p = p.parentElement) { const c = num(getComputedStyle(p).backgroundColor); if ((c[3] ?? 1) > 0) stack.push(c); if ((c[3] ?? 1) === 1) break; }
      let bg = num(getComputedStyle(document.body).backgroundColor).slice(0, 3);
      for (const c of stack.reverse()) bg = over(c, bg);
      const fg = over(num(getComputedStyle(e).color), bg), [x, y] = [lum(fg), lum(bg)].sort((p, q) => q - p), r = (x + 0.05) / (y + 0.05);
      if (r < 4.5) bad.push(`${e.tagName}#${e.id}.${e.className} "${e.textContent.trim().slice(0, 20)}" ${r.toFixed(2)}`);
    }
    return bad.map((b) => what + ': ' + b);
  }, what);

  assert((await theme()) === 'dark', 'dark to start');
  const btn = () => t.eval(() => { const b = document.getElementById('theme-btn'); return [b.title, b.querySelectorAll('svg').length]; });
  assert((await btn()).join() === 'Light appearance,1', 'the button: ' + (await btn()));
  const item = () => t.app.evaluate(({ Menu }) => { const it = Menu.getApplicationMenu().items.find((i) => i.label === 'View').submenu.items.find((i) => i.label === 'Light Appearance'); return it && it.checked; });
  assert((await item()) === false, 'View ▸ Light Appearance, unchecked');
  // the command bar: no Combine on it (File ▸ Combine Files…, Organize), its buttons closed up, no
  // divider at an end or beside another, at both widths, in both themes
  const bar = () => t.eval(() => {
    const row = document.getElementById('cmd-row'), seen = (e) => e.getBoundingClientRect().width > 0;
    const kids = [...row.children].filter((e) => seen(e) && e.querySelector('button, input') || e.classList.contains('tb-sep') || e.classList.contains('spacer'));
    const doc = [...document.querySelectorAll('#tb-doc > *')].filter(seen).map((e) => ({ name: e.title ? e.textContent.trim() : '?', cmd: e.dataset.cmd || e.id, l: e.getBoundingClientRect().left, r: e.getBoundingClientRect().right }));
    return { doc, gaps: doc.slice(1).map((e, i) => Math.round((e.l - doc[i].r) * 100) / 100), kids: kids.map((e) => (e.classList.contains('tb-sep') ? '|' : e.id || 'spacer')), combine: !!row.querySelector('[data-cmd="combine.open"]') };
  });
  for (const w of [1440, 1100]) {
    await t.win.setViewportSize({ width: w, height: 900 });
    await t.idle(300);
    for (let k = 0; k < 2; k++) {
      const b = await bar();
      assert(!b.combine && b.doc.map((e) => e.cmd).join() === 'organize-btn,ocr.recognize,hf.dialog', `the bar's document buttons, ${await theme()} at ${w}: ` + JSON.stringify(b.doc));
      assert(new Set(b.gaps).size === 1 && b.gaps[0] <= 8 && b.kids.join(' ') === 'tb-side tb-file | tb-edit | tb-doc spacer find', `no gap, no stray divider, ${await theme()} at ${w}: ` + JSON.stringify(b));
      await t.win.click('#theme-btn');
    }
  }
  await t.win.setViewportSize({ width: 1440, height: 900 });
  await t.idle(300);
  const fileMenu = await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === 'File').submenu.items.map((i) => i.label));
  assert(fileMenu.includes('Combine Files…'), 'File ▸ Combine Files… stays');
  console.log('document', await compare('a document'));
  // an editor open with the inspector, its boxes outlined
  await t.tool('text');
  await showPage(t, 0);
  const q = (await boxesOf(t, 0)).filter((b) => b.ids?.length > 1)[0];
  await t.click(0, q.x + 20, q.y + 6);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 15000, polling: 50 });
  await t.idle(500);
  console.log('editor', await compare('an editor'));
  // (the switch leaves the editor, its focus and its caret alone, by the menu)
  await t.type('Q');
  await t.eval(() => window.__ls.run('view.light'));
  await t.type('Z');
  const ed = await t.eval(() => ({ open: window.__ls.editor.isOpen, text: document.querySelector('.text-editor')?.textContent || '', focus: !!document.activeElement?.closest('.text-editor') }));
  assert(ed.open && ed.focus && /QZ/.test(ed.text), 'typing goes on through a switch from the menu: ' + JSON.stringify(ed));
  assert((await item()) === true && (await btn())[0] === 'Dark appearance', 'the menu is checked, the button offers dark');
  const bad = [...(await readable('light, editing'))];
  await t.key('Escape');
  await t.tool('move');
  // Find with its results, Organize, the sheet, a dialog, a menu, a toast: readable in light
  await t.eval(() => void window.__ls.run('search.find'));
  await t.win.keyboard.type('the');
  await t.win.waitForTimeout(800);
  await t.eval(() => window.__ls.run('search.results'));
  await t.win.waitForTimeout(400);
  bad.push(...(await readable('light, Find')));
  console.log('find', await compare('Find with its results'));
  await t.eval(() => window.__ls.run('search.close'));
  await t.eval(() => document.querySelector('.side-tab[data-side=thumbs]').click());
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.idle(800);
  await t.eval(() => window.__lsOrganize.setSel([0]));
  await t.win.waitForTimeout(250); // (the bar's buttons come on over 100 ms)
  bad.push(...(await readable('light, Organize')));
  console.log('organize', await compare('Organize Pages'));
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.idle(300);
  // Combine Files: its staging tab in the grid (the picker answers one file), then Cancel
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), new URL('../fixtures/invoice.pdf', import.meta.url).pathname);
  await t.eval(() => void window.__ls.run('combine.open'));
  await t.win.waitForFunction(() => window.__ls.doc?.combining && window.__lsOrganize.isOpen(), null, { timeout: 8000 });
  await t.win.waitForTimeout(300);
  bad.push(...(await readable('light, Combine Files')));
  await t.eval(() => window.__ls.run('combine.cancel'));
  await t.win.waitForFunction(() => !window.__lsCombine.staging() && !window.__lsOrganize.isOpen(), null, { timeout: 8000 });
  for (const cmd of ['help.shortcuts', 'hf.dialog', 'ocr.recognize', 'page.prompt']) {
    await t.eval((c) => void window.__ls.run(c), cmd);
    await t.win.waitForSelector('.modal-bg', { timeout: 8000 });
    await t.win.waitForTimeout(300);
    bad.push(...(await readable('light, ' + cmd)));
    await t.win.keyboard.press('Escape');
    await t.win.waitForTimeout(300);
  }
  await t.eval(() => window.__ls.features.toast('Saved invoice.pdf'));
  bad.push(...(await readable('light, a toast')));
  await t.eval(() => window.__ls.run('newTab'));
  await t.idle(300);
  bad.push(...(await readable('light, the start screen')));
  assert(!bad.length, 'text under 4.5 to 1:\n' + bad.join('\n'));

  // another window has it, and follows a change in either
  const [w2] = await Promise.all([
    t.app.waitForEvent('window'),
    t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'File').submenu.items.find((i) => i.label === 'New Window').click()),
  ]);
  await w2.waitForLoadState();
  const at2 = () => w2.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor].join(' '));
  const l2 = await at2();
  assert(l2.startsWith('light'), 'a second window opens light: ' + l2);
  await t.eval(() => window.__ls.run('view.light'));
  await w2.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 5000, polling: 50 });
  assert((await at2()) !== l2, 'it follows a change in the first: ' + (await at2()));
  await w2.evaluate(() => window.__ls.run('view.light'));
  await t.win.waitForFunction(() => document.documentElement.dataset.theme === 'light' && document.getElementById('theme-btn').title === 'Dark appearance', null, { timeout: 5000, polling: 50 });
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  // remembered, in the first paint already
  const t2 = await launch('test/fixtures/invoice.pdf', { userData });
  assert((await t2.eval(() => document.documentElement.dataset.theme)) === 'light', 'remembered: light at the next start');
  assert((await t2.eval(() => document.head.querySelector('script')?.src.endsWith('js/theme.js') && !document.head.querySelector('script').type)), 'set before the first paint (a classic script ahead of the styles)');
  const e2 = t2.errors();
  await t2.close();
  assert(!e2.length, 'console errors: ' + e2.join('\n'));
};
