// B, I, U and the colour on a selection in printed text, whatever font it is in (the user's report:
// bold turned off on words typed into an embedded bold heading changed nothing). A page's own face
// draws one weight and one slant only, so the run gets another: the family's own face embedded on the page, if it has
// the letters; the installed one; the app's, as wide as the page's. The rest of the line keeps its
// face and place, on screen and in the saved file; Undo puts the run back; with the caret alone the
// same for what is typed next. Off and on again is the face it had.
import { execFileSync } from 'node:child_process';
import { assert } from './lib_editboxes.mjs';
import { select } from './lib_reflow.mjs';
import { TMP } from '../tmp.mjs';

const PY = new URL('../.venv/bin/python', import.meta.url).pathname, GEN = new URL('../gen/make_toggle_style.py', import.meta.url).pathname;
// a file's characters and its thin rules, page by page
const READ = `
import pdfplumber, json, sys
out = []
for p in pdfplumber.open(sys.argv[1]).pages:
    hexc = lambda c: '#' + ''.join('%02x' % round(255 * v) for v in (c if len(c) == 3 else (c[0],) * 3)) if c else None
    out.append({'chars': [[c['text'], c['x0'], c['top'], c['fontname'].split('+')[-1], hexc(c['non_stroking_color'])] for c in p.chars if c['text'].strip()],
      'rules': [[r['x0'], r['x1'], (r['top'] + r['bottom']) / 2] for r in p.rects + p.lines if abs(r['bottom'] - r['top']) < 2 and r['x1'] - r['x0'] > 5]})
print(json.dumps(out))`;
const read = (f) => JSON.parse(execFileSync(PY, ['-c', READ, f], { maxBuffer: 1 << 26 }));
// the characters of \`str\` (spaces left out) on a page
const word = (pg, str) => { const s = str.replace(/\s/g, ''), i = pg.chars.map((c) => c[0]).join('').indexOf(s); return i < 0 ? null : pg.chars.slice(i, i + s.length); };
const button = async (t, sel) => {
  const b = await t.eval((sel) => { const r = document.querySelector('#panel ' + sel).getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; }, sel);
  await t.win.mouse.click(b.x, b.y);
  await t.idle(300);
};
const color = async (t, v) => { await t.eval((v) => { const f = document.querySelector('#panel [data-t=color]'); f.focus(); f.value = v; for (const e of ['input', 'change']) f.dispatchEvent(new Event(e, { bubbles: true })); }, v); await t.idle(100); };
const panel = (t) => t.eval(() => ({ name: document.querySelector('#panel [data-t=family]').selectedOptions[0].textContent, ...Object.fromEntries(['bold', 'italic', 'underline'].map((k) => [k, document.querySelector(`#panel [data-t=${k}]`).classList.contains('on')])), color: document.querySelector('#panel [data-t=color]').value }));
// the editor's run holding \`str\`: its first family (the app's own by the face's name), its style, and whether a line is drawn under it
const run = (t, str) => t.eval(async (str) => {
  const { faceName, appFamilies } = await import('./js/fonts.js'), ed = window.__ls.editor, a = ed.active;
  const r = ed.parse().flatMap((l) => l.runs).find((r) => r.text.includes(str));
  if (!r) return null;
  const f = r.style.family.split(',')[0].replace(/["']/g, ''), own = appFamilies.get(f);
  const w = document.createTreeWalker(a.el, NodeFilter.SHOW_TEXT);
  let drawn = false;
  while (w.nextNode()) if (w.currentNode.data.includes(str)) for (let e = w.currentNode.parentElement; e && e !== a.wrap; e = e.parentElement) drawn ||= getComputedStyle(e).textDecorationLine.includes('underline');
  return { face: faceName(r.style.family), own: f.startsWith('lsr-p') || /^lsr-\d/.test(f) ? 'embedded' : f.startsWith('lsr-squeezed') ? 'fitted' : f.startsWith('lsx-') ? 'installed' : 'app', faceBold: own ? own.bold : null, weight: r.style.weight, italic: r.style.italic, underline: r.style.underline, drawn, color: r.style.color, family: r.style.family, html: a.el.innerHTML, text: r.text };
}, str);
const HEAD = 'Garden notes for the day:';
const open = async (t, p, y = 133) => {
  await t.eval((p) => window.__ls.features.scrollToPage(p), p);
  await t.click(p, 66, y - 3);
  assert(await t.eval(() => window.__ls.editor.isOpen), `page ${p + 1}: opens`);
};
// type \`str\` at the end of the line that ends in \`end\`
const typeAt = async (t, end, str) => {
  assert(await select(t, end, end.length - 1), 'the line ' + end);
  await t.key('ArrowRight');
  await t.type(str);
};
const undo = (t) => t.key('Meta+z');

export default async ({ launch }) => {
  const F = TMP + 'p457.pdf', out = TMP + 'p457_out.pdf';
  execFileSync(PY, [GEN, F]);
  const was = read(F);
  const bad = [], ok = (c, m) => { if (!c) bad.push(m), console.log('  ' + m); };
  let t = await launch(F);
  await t.tool('text');
  await t.idle(400);

  // --- bold off, on each page: what its file has for it ---
  // (page, the bold face as printed, the words, what they get: kind, name, the panel's, the saved face)
  const OFF = [
    [0, 'Carlito Bold (matched)', ' per other lot', 'embedded', /^Carlito(-Regular)?$/, 'Carlito (matched)', /^Carlito(-Regular)?$/],
    [1, 'Georgia Bold (matched)', ' per record', 'app', /^Georgia$/, 'Georgia', /^Georgia$/],
    [2, 'BitstreamVeraSans Bold (matched)', ' per record', 'app', /^Verdana$/, 'Verdana', /^Verdana$/],
  ];
  for (const [p, bold, words, own, face, name, saved] of OFF) {
    const W = words.trim(), n = `page ${p + 1}`;
    await open(t, p);
    await typeAt(t, 'day:', words);
    const typed = await run(t, W), head = await run(t, 'Garden');
    ok(typed.weight >= 600 && typed.drawn && typed.color === '#007a33' && typed.family === head.family, `${n}: typed words are the heading's: ${JSON.stringify([typed.weight, typed.drawn, typed.color])}`);
    assert(await select(t, W), n + ': select');
    await t.idle(200);
    ok((await panel(t)).name === bold && (await panel(t)).bold, `${n}: the panel before: ${JSON.stringify(await panel(t))}`);
    await button(t, '[data-t=bold]');
    let r = await run(t, W), h = await run(t, 'Garden'), q = await panel(t);
    ok(r.weight === 400 && r.own === own && face.test(r.face) && !r.faceBold, `${n}: bold off, ${own}: ${JSON.stringify([r.weight, r.own, r.face, r.faceBold])}`);
    ok(h.family === head.family && h.weight >= 600 && h.drawn, `${n}: the heading keeps its bold`);
    ok(!q.bold && q.name === name, `${n}: the panel after: ${JSON.stringify(q)}`);
    ok(r.text.trim() === W && r.drawn && r.underline && r.color === '#007a33', `${n}: only the words, still green and underlined: ${JSON.stringify([r.text, r.drawn, r.underline, r.color])}`);
    ok(await t.eval(() => getSelection().toString().trim()) === W, `${n}: still selected: ${await t.eval(() => getSelection().toString())}`);
    // on again: the face it had; undo, undo
    await button(t, '[data-t=bold]');
    ok((await run(t, W)).family === head.family && (await panel(t)).bold, `${n}: bold on again is the heading's face`);
    await undo(t);
    ok((await run(t, W)).family === r.family, `${n}: Undo, off`);
    await undo(t);
    r = await run(t, W);
    ok(r.family === head.family && r.weight >= 600 && (await panel(t)).bold, `${n}: Undo restores`);
    await t.eval(() => window.__ls.editor.undo(true));
    ok((await run(t, W)).weight === 400, `${n}: Redo`);
    await t.key('Meta+Enter');
    OFF[p].check = (pg) => {
      const w = word(pg, W), g = word(pg, HEAD), g0 = word(was[p], HEAD);
      ok(w && w.every((c) => saved.test(c[3])), `${n}: saved in ${w?.map((c) => c[3])[0]}`);
      ok(w?.every((c) => c[4] === '#007a33'), `${n}: saved green: ${w?.[0][4]}`);
      ok(g && new Set(g.map((c) => c[3])).size === 1 && /Bold/.test(g[0][3]), `${n}: the heading saved in ${g?.[0][3]}`);
      for (const s of ['Walk of the garden', 'Seven benches, two gates', 'Oiled before noon', HEAD, 'Each guest signs the book at the desk by the pond']) {
        const a = word(was[p], s), b = word(pg, s), d = b ? Math.max(...a.map((c, i) => Math.max(Math.abs(c[1] - b[i][1]), Math.abs(c[2] - b[i][2])))) : Infinity;
        ok(b && Math.max(...a.map((c, i) => Math.abs(c[1] - b[i][1]))) < 0.06, `${n}: "${s}" moved ${d}`);
      }
      ok(pg.rules.some((l) => Math.abs(l[0] - g0[0][1]) < 1 && l[1] > w.at(-1)[1] && Math.abs(l[2] - 133.3) < 2.5) || pg.rules.filter((l) => Math.abs(l[2] - 133.3) < 2.5).length > 1, `${n}: the line under it: ${JSON.stringify(pg.rules)}`);
    };
  }
  await t.save(out);
  let now = read(out);
  for (const o of OFF) o.check(now[o[0]]);
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  await t.close();

  // --- the rest, on a fresh copy ---
  t = await launch(F);
  await t.tool('text');
  await t.idle(400);
  // letters the embedded regular face lacks: the family's other face, for all of the words
  await open(t, 0);
  await typeAt(t, 'day:', ' Zq Kx');
  assert(await select(t, 'Zq Kx'), 'select');
  await button(t, '[data-t=bold]');
  let r = await run(t, 'Zq Kx');
  ok(r.own === 'app' && r.face === 'Carlito' && r.weight === 400, `letters the page's face lacks: ${JSON.stringify([r.own, r.face])}`);
  // underline off: not under the words, still under the heading
  await button(t, '[data-t=underline]');
  r = await run(t, 'Zq Kx');
  ok(!r.underline && !r.drawn && (await run(t, 'Garden')).underline && !(await panel(t)).underline, `underline off: ${JSON.stringify([r.underline, r.drawn])}`);
  // italic on (no italic embedded), and off again
  const before = r.family;
  await button(t, '[data-t=italic]');
  r = await run(t, 'Zq Kx');
  ok(r.italic && r.face === 'Carlito' && (await panel(t)).italic, `italic on: ${JSON.stringify([r.italic, r.face])}`);
  await button(t, '[data-t=italic]');
  ok((await run(t, 'Zq Kx')).family === before && !(await run(t, 'Zq Kx')).italic, 'italic off again');
  await button(t, '[data-t=italic]');
  // colour
  await color(t, '#cc0000');
  ok((await run(t, 'Zq Kx')).color === '#cc0000' && (await run(t, 'Garden')).color === '#007a33', 'colour');
  // bold ON in a regular run: the page's bold
  assert(await select(t, 'of the'), 'select');
  await button(t, '[data-t=bold]');
  r = await run(t, 'of the');
  ok(r.weight >= 600 && r.own === 'embedded' && r.faceBold && r.text.trim() === 'of the' && (await panel(t)).name === 'Carlito Bold (matched)', `bold on in a regular run: ${JSON.stringify([r.weight, r.own, r.faceBold, r.text, await panel(t)])}`);
  // a selection over both: each run its own face, and back
  assert(await select(t, 'noonGarden notes'), 'select');
  await button(t, '[data-t=italic]');
  ok((await run(t, 'Garden notes')).italic && (await run(t, 'Garden notes')).weight >= 600 && (await run(t, 'noon')).italic && (await run(t, 'noon')).weight === 400 && (await run(t, 'noon')).face === 'Carlito', 'italic over both');
  await undo(t);
  ok((await run(t, 'noon')).family === (await run(t, 'Seven')).family && /lsr/.test((await run(t, 'Garden notes')).family), 'italic over both, Undo');
  // with the caret alone: what is typed next
  assert(await select(t, 'Oiled before noon', 16), 'caret');
  await t.key('ArrowRight');
  await t.key('Meta+b');
  await t.idle(200);
  ok((await panel(t)).bold && (await panel(t)).name === 'Carlito Bold (matched)', `caret, bold on: ${JSON.stringify(await panel(t))}`);
  await t.type(' today');
  r = await run(t, 'today');
  ok(r.weight >= 600 && r.own === 'embedded' && r.faceBold, `typed next in bold: ${JSON.stringify([r.weight, r.own, r.faceBold])}`);
  await t.key('Meta+b');
  await t.idle(200);
  await t.type(' ended');
  r = await run(t, 'ended');
  ok(r.weight === 400 && r.family === (await run(t, 'Oiled')).family, `and regular again: ${JSON.stringify([r.weight, r.family])}`);
  await t.key('Meta+Enter');
  // bold on where the page has no bold: the app's, as wide as the page's letters
  await open(t, 3);
  assert(await select(t, 'benches'), 'select');
  await button(t, '[data-t=bold]');
  r = await run(t, 'benches');
  ok(r.weight >= 600 && r.own === 'app' && r.face === 'Verdana', `bold on, none on the page: ${JSON.stringify([r.weight, r.own, r.faceBold, r.face])}`);
  await t.key('Meta+Enter');
  // a box that is all underlined: U off on the typed words
  await open(t, 3, 292);
  await typeAt(t, '5514:', ' per record');
  assert(await select(t, 'per record'), 'select');
  await button(t, '[data-t=underline]');
  r = await run(t, 'per record');
  ok(!r.underline && !r.drawn && !(await panel(t)).underline, `all underlined, off: ${JSON.stringify([r.underline, r.drawn, await panel(t)])}`);
  r = await run(t, 'Alone');
  ok(r.underline && r.drawn, 'all underlined: the heading keeps it');
  await undo(t);
  r = await run(t, 'per record');
  ok(r.underline && r.drawn && (await panel(t)).underline, 'all underlined: Undo');
  await button(t, '[data-t=underline]');
  await t.key('Meta+Enter');
  // a bold face set narrower: the regular one as narrow
  await open(t, 3, 392);
  const wide = () => t.eval(() => { const w = document.createTreeWalker(window.__ls.editor.active.el, NodeFilter.SHOW_TEXT); while (w.nextNode()) if (/garden/.test(w.currentNode.data)) { const n = w.currentNode, g = document.createRange(), i = n.data.indexOf('garden'); g.setStart(n, i); g.setEnd(n, i + 6); return g.getBoundingClientRect().width; } });
  const w0 = await wide();
  assert(await select(t, 'garden'), 'select');
  await button(t, '[data-t=bold]');
  // The fitted face is built and loaded asynchronously on its first use.
  await t.win.waitForFunction(() => {
    const el = window.__ls.editor.active.el;
    const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const node = nodes.currentNode;
      if (node.data === 'garden') return /^["']?lsr-squeezed-/.test(getComputedStyle(node.parentElement).fontFamily);
    }
    return false;
  }, null, { polling: 30, timeout: 5000 });
  r = await run(t, 'garden');
  // (Georgia's regular is 0.849 times as wide as its bold here)
  ok(r.own === 'fitted' && r.face === 'Georgia' && r.weight === 400 && !r.faceBold && Math.abs((await wide()) / w0 - 0.849) < 0.01, `a narrow bold, off: ${JSON.stringify([r.own, r.face, r.faceBold, (await wide()) / w0])}`);
  await t.key('Meta+Enter');
  await t.save(out);
  now = read(out);
  const face = (p, s) => [...new Set((word(now[p], s) || []).map((c) => c[3] + ' ' + c[4]))].join();
  ok(face(0, 'Zq Kx') === 'Carlito-Italic #cc0000', 'saved: ' + face(0, 'Zq Kx'));
  ok(/^Carlito-Bold #000000$/.test(face(0, 'of the')) && /^Carlito(-Regular)? #000000$/.test(face(0, 'Walk')), `saved: ${face(0, 'of the')} / ${face(0, 'Walk')}`);
  ok(/^Carlito-Bold #000000$/.test(face(0, 'today')) && /^Carlito(-Regular)? #000000$/.test(face(0, 'ended')), `saved: ${face(0, 'today')} / ${face(0, 'ended')}`);
  ok(/Verdana-Bold/.test(face(3, 'benches')), 'saved: ' + face(3, 'benches'));
  for (const [p, s, base] of [[0, HEAD, 133.3], [3, 'Alone heading 5514:', 293.3]]) {
    const w = word(was[p], s), e = word(now[p], p ? 'per record' : 'Zq Kx'), L = now[p].rules.filter((l) => Math.abs(l[2] - base) < 2.5);
    ok(L.length && Math.abs(Math.min(...L.map((l) => l[0])) - w[0][1]) < 1 && Math.max(...L.map((l) => l[1])) < e[0][1] + 0.5 && Math.max(...L.map((l) => l[1])) > w.at(-1)[1], `saved: the line only under "${s}": ${JSON.stringify(L)} ${e?.[0][1]}`);
    const a = word(was[p], s), b = word(now[p], s);
    ok(b && Math.max(...a.map((c, i) => Math.abs(c[1] - b[i][1]))) < 0.06, `saved: "${s}" in place: ${JSON.stringify([a, b])}`);
  }
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  await t.close();
  for (const action of ['Done', 'Next text box', 'Save']) {
    t = await launch(F);
    await t.tool('text');
    await open(t, 3, 392);
    await t.eval(() => {
      const load = FontFace.prototype.load;
      const gate = new Promise((resolve) => (window.releaseFittedFace = resolve));
      FontFace.prototype.load = function () {
        if (!this.family.startsWith('lsr-squeezed-') || this.weight !== '400') return load.call(this);
        FontFace.prototype.load = load;
        window.fittedFaceWaiting = true;
        return gate.then(() => load.call(this));
      };
    });
    assert(await select(t, 'garden'), 'select in the narrow bold face');
    await button(t, '[data-t=bold]');
    await t.win.waitForFunction(() => window.fittedFaceWaiting, null, { polling: 30, timeout: 5000 });
    const id = await t.eval(() => window.__ls.editor.active.obj.id);
    if (action === 'Save') await t.win.locator('[data-cmd=save]').click();
    else if (action === 'Done') await t.win.keyboard.press('Meta+Enter');
    else {
      const point = await t.pt(3, 66, 289);
      await t.win.mouse.click(point.x, point.y);
      await t.win.keyboard.type('FAST');
    }
    assert(await t.eval(() => window.__ls.editor.active?.el.textContent.includes('garden')), action + ' waits for the fitted face');
    await t.eval(() => window.releaseFittedFace());
    if (action === 'Next text box') {
      await t.win.waitForFunction((prior) => {
        const active = window.__ls.editor.active;
        return active && active.obj.id !== prior && active.el.textContent.includes('FAST');
      }, id, { polling: 30, timeout: 5000 });
      await t.key('Meta+Enter');
    } else {
      await t.win.waitForFunction(() => !window.__ls.editor.isOpen, null, { polling: 30, timeout: 5000 });
    }
    if (action === 'Save') await t.idle();
    else await t.save(out);
    now = read(action === 'Save' ? F : out);
    const row = now[3].chars.filter((c) => Math.abs(c[2] - 384) < 2);
    const changed = word({ chars: row }, 'garden');
    ok(changed?.length === 6 && changed.every((c) => /^Georgia(?:-Regular)?$/.test(c[3])), action + ' saved the regular narrow face: ' + JSON.stringify(changed));
    assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
    await t.close();
  }
  assert(!bad.length, bad.length + ' faults:\n' + bad.join('\n'));
};
