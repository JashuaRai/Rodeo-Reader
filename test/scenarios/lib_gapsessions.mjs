// W5-I review round 3: generated editing sessions over every layout page (lib_layouts.mjs).
// Each session is one to four operations from a seeded generator (replace a character, type
// words at a line's start, middle or end, delete a word, delete across a line break, delete a
// whole line, Enter, Backspace at a line's start, paste a line), in place, after a move, or
// followed by a move. The expected line places come from this file's own marker tracking
// through each operation (not from the app's mapping):
// - a line start is a marker between characters; text typed there goes after it; a deletion
//   removes the markers strictly inside it; one at its end survives and wins over one at its
//   start, otherwise the one at its start stays;
// - a committed line (not the first) that starts at a surviving marker has that original
//   line's own gap (and own start, fixed lines); every other line has none;
// - the first line keeps the block's position; no two lines overlap; the saved file has the
//   text once, at the laid-out baselines; Undo restores the page exactly.
// Round 4: the text panel's controls (alignment, font, size, colour, bold, italic, line gap,
// spacing, indent) on the whole text or a word, and caret moves (arrows, Home / End, a click,
// Shift-selections) followed by an edit where the caret then is, are operations too; after
// every operation the open editor's lines are where a commit at that moment puts them.
// The seed of a failing session is printed.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint, dragBy, pageState } from './lib_blocks.mjs';
import { boxesOf } from './lib_editboxes.mjs';
import { allLayouts, makeFile } from './lib_layouts.mjs';
import { openLines, select, committed, editorText } from './lib_edit.mjs';
import { modelOf, compareOpen } from './lib_printed.mjs';

const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const WORDS = ['alpha', 'beta', 'grid', 'note', 'ward', 'plan', 'team', 'data', 'unit', 'log'];

// the text-side effect of an operation: delete [a, b), insert s at a; markers follow the rules
function apply(st, a, b, s) {
  const out = [];
  // (a blank gap, half an em or more, goes with the break before it: the line that comes up takes
  // the space above of the line it comes up to, none when it is joined or typed over)
  if (b > a && st.text[b - 1] === '\n' && st.marks.some((m) => m.pos === b && m.gap >= 0.5 * st.size)) {
    const at = s ? null : st.marks.find((m) => m.pos === a);
    st.marks = st.marks.map((m) => (m.pos === b ? { ...m, gap: at ? at.gap : 0 } : m));
  }
  // (a block that wraps: a line whose hard break goes joins the paragraph before it, and its
  // marker goes with the break)
  if (!st.fixed && b > a && st.text[b - 1] === '\n') {
    const p = a + s.length, t = st.text.slice(0, a) + s;
    if (p > 0 && t[p - 1] !== '\n') st.marks = st.marks.filter((m) => m.pos !== b);
  }
  const atEnd = st.marks.some((m) => m.pos === b) && b > a && !s;
  for (const m of st.marks) {
    if (m.pos > a && m.pos < b) continue;
    if (m.pos === a && atEnd && b > a) continue; // (the one at the deletion's end wins)
    if (m.pos === a) out.push(m);
    else if (m.pos === b && b > a) out.push({ ...m, pos: a + s.length });
    else if (m.pos > b || (m.pos === b && b === a)) out.push({ ...m, pos: m.pos === b && b === a ? m.pos : m.pos + s.length - (b - a) });
    else out.push(m);
  }
  st.marks = out;
  st.text = st.text.slice(0, a) + s + st.text.slice(b);
}
// Backspace at the start of a line with space above it takes the space only
function closes(st, at) {
  const m = at > 0 && st.text[at - 1] === '\n' && st.marks.find((x) => x.pos === at && x.gap > 0.08 * st.size);
  if (m) st.marks = st.marks.map((x) => (x.pos === at ? { ...x, gap: 0 } : x));
  return !!m;
}
// the line starts of the text as it is now (hard breaks; soft lines aren't known until laid out)
const starts = (text) => [0, ...[...text.matchAll(/\n/g)].map((m) => m.index + 1)];
// the editor's selection as offsets of editorText (anchor, focus)
const caret = (t) => t.eval(() => {
  const ed = document.querySelector('.text-editor'), s = getSelection(), blocks = [...ed.children];
  const off = (node, o) => {
    let n = 0;
    for (const [i, d] of blocks.entries()) {
      if (i) n += 1;
      if (node === ed && o === i) return n;
      if (d === node) return n + [...d.childNodes].slice(0, o).reduce((k, c) => k + c.textContent.length, 0);
      if (d.contains(node)) {
        const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT);
        for (let x = w.nextNode(); x; x = w.nextNode()) {
          if (x === node) return n + o;
          n += x.data.length;
        }
        return n;
      }
      n += d.textContent.length;
    }
    return n;
  };
  return [off(s.anchorNode, s.anchorOffset), off(s.focusNode, s.focusOffset)];
});
// a panel field set as a person would (its value, then its change or input event)
const field = (t, sel, v, ev = 'change') => t.eval(([sel, v, ev]) => {
  const f = document.querySelector(sel);
  f.value = v;
  f.dispatchEvent(new Event(ev, { bubbles: true }));
}, [sel, v, ev]);
const NAV = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Shift+ArrowRight', 'Shift+ArrowLeft', 'Shift+End', 'Shift+Home', 'click'];

async function op(t, st, r, kind) {
  const T = st.text, hs = starts(T);
  const L = hs.length, li = Math.floor(r() * L), ls = hs[li], le = li + 1 < L ? hs[li + 1] - 1 : T.length;
  const words = [...T.slice(ls, le).matchAll(/\S+ ?/g)].map((m) => [ls + m.index, ls + m.index + m[0].length]);
  const w = () => WORDS[Math.floor(r() * WORDS.length)];
  switch (kind) {
    case 'replace': {
      const cs = [...T].map((c, i) => i).filter((i) => /[a-z]/i.test(T[i]));
      if (!cs.length) return null;
      const i = cs[Math.floor(r() * cs.length)], c = T[i] === 'e' ? 'o' : 'e';
      await select(t, i, i + 1);
      await t.type(c);
      apply(st, i, i + 1, c);
      return kind;
    }
    case 'typeStart': case 'typeMid': case 'typeEnd': {
      const at = kind === 'typeStart' ? ls : kind === 'typeEnd' ? le : words.length > 1 ? words[Math.floor(words.length / 2)][0] : ls;
      const s = kind === 'typeEnd' ? ` ${w()}` : `${w()} `;
      await select(t, at);
      await t.type(s);
      apply(st, at, at, s);
      return kind;
    }
    case 'deleteWord': {
      if (words.length < 2) return null;
      const [a, b] = words[Math.floor(r() * words.length)];
      await select(t, a, b);
      await t.key('Backspace');
      apply(st, a, b, '');
      return kind;
    }
    case 'deleteAcross': {
      if (li + 1 >= L) return null;
      const a = Math.max(ls, le - 3), b = Math.min(T.length, hs[li + 1] + 2);
      await select(t, a, b);
      await t.key('Backspace');
      apply(st, a, b, '');
      return kind;
    }
    case 'deleteLine': {
      if (L < 2) return null;
      const a = li + 1 < L ? ls : hs[li - 1] + (T.slice(hs[li - 1], ls).length - 1), b = li + 1 < L ? hs[li + 1] : T.length;
      await select(t, a, b);
      await t.key('Backspace');
      apply(st, a, b, '');
      return kind;
    }
    case 'enter': {
      const at = words.length > 1 ? words[1 + Math.floor(r() * (words.length - 1))][0] : le;
      await select(t, at);
      await t.key('Enter');
      apply(st, at, at, '\n');
      return kind;
    }
    case 'join': {
      if (li === 0) return null;
      await select(t, ls);
      await t.key('Backspace');
      if (closes(st, ls)) return `${kind}:gap`;
      apply(st, ls - 1, ls, '');
      return kind;
    }
    case 'panel': {
      // on the whole text or on one word (none: what is typed next, nothing to see)
      let touched = [0, T.length];
      if (r() < 0.5 || words.length < 1) await select(t, 0, T.length);
      else { const [a, b] = words[Math.floor(r() * words.length)]; touched = [ls, le]; await select(t, a, b); }
      const c = ['align', 'family', 'size', 'color', 'bold', 'italic', 'lh', 'spacing', 'indent'][Math.floor(r() * 9)];
      if (c === 'align') {
        const al = ['left', 'center', 'right', 'justify'][Math.floor(r() * 4)];
        const was = await t.eval(() => window.__ls.editor.active.obj.align);
        await t.win.locator(`[data-align="${al}"]`).click();
        if (al !== was && st.fixed) st.dx = 'zero'; // (fixed lines' starts go with a new alignment)
      } else if (c === 'family') await t.eval(() => { const f = document.querySelector('[data-t=family]'); f.selectedIndex = (f.selectedIndex + 1) % f.options.length; f.dispatchEvent(new Event('change', { bubbles: true })); });
      else if (c === 'size') await field(t, '[data-t=size]', String(Math.round((await t.eval(() => window.__ls.editor.currentStyle().size)) * 1.25 * 2) / 2));
      else if (c === 'color') await field(t, '[data-t=color]', '#aa2200', 'input');
      else if (c === 'bold' || c === 'italic') await t.win.locator(`[data-t=${c}]`).click();
      else if (c === 'lh') {
        // (line spacing: the lines touched, a wrapped paragraph whole: its lines are that far apart, none with a space of its own)
        await field(t, '[data-t=lh]', String(Math.round((await t.eval(() => window.__ls.editor.active.obj.lineHeight)) * 1.2 * 2) / 2));
        st.marks = st.marks.map((m) => (m.pos > touched[0] && m.pos <= touched[1] && T[m.pos - 1] !== '\n' ? { ...m, gap: 0 } : m));
      }
      else if (c === 'spacing') await field(t, '[data-t=spacing]', '0.05', 'input');
      else if (c === 'indent') {
        await select(t, ls);
        await t.win.locator(`[data-indent="${r() < 0.7 ? 1 : -1}"]`).click();
        st.dx = 'shown'; // (an indented line's start is the one the editor shows)
      }
      await t.idle(60);
      return `${kind}:${c}`;
    }
    case 'undoRedo': {
      // an edit, then the editor's own Undo back to the text before it, and (half the time) Redo
      const t0 = T, m0 = st.marks;
      const did = await op(t, st, r, ['deleteWord', 'join', 'deleteAcross', 'replace', 'enter', 'typeMid'][Math.floor(r() * 6)]);
      if (!did) return null;
      const t1 = st.text, m1 = st.marks;
      let k = 0;
      if (/:gap$/.test(did)) await t.key('Meta+z'), k++; // (the text is the same: one step)
      for (; k < 8 && (await editorText(t)) !== t0; k++) await t.key('Meta+z');
      assert((await editorText(t)) === t0, `${did}, Undo: the text isn't the one before: ${JSON.stringify(await editorText(t))} vs ${JSON.stringify(t0)}`);
      (st.text = t0), (st.marks = m0);
      if (r() < 0.5) {
        for (let q = 0; q < k; q++) await t.key('Meta+Shift+z');
        assert((await editorText(t)) === t1, `${did}, Redo: the text isn't the edit: ${JSON.stringify(await editorText(t))} vs ${JSON.stringify(t1)}`);
        (st.text = t1), (st.marks = m1);
      }
      return `undoRedo:${did}`;
    }
    case 'nav': {
      // a caret move from a place in the text, then an edit where the caret is
      await select(t, Math.floor(r() * (T.length + 1)));
      const n = 1 + Math.floor(r() * 3);
      const keys = [];
      for (let i = 0; i < n; i++) {
        const k = NAV[Math.floor(r() * NAV.length)];
        keys.push(k);
        if (k === 'click') {
          const p = await t.eval((f) => {
            const ed = document.querySelector('.text-editor'), w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT), xs = [];
            for (let x = w.nextNode(); x; x = w.nextNode()) for (let i = 0; i < x.data.length; i++) xs.push([x, i]);
            if (!xs.length) return null;
            const [x, i] = xs[Math.floor(f * xs.length)], rg = document.createRange();
            rg.setStart(x, i);
            rg.setEnd(x, i + 1);
            const b = rg.getBoundingClientRect();
            return { x: b.left + Math.min(1, b.width / 3), y: (b.top + b.bottom) / 2 };
          }, r());
          if (p) await t.win.mouse.click(p.x, p.y);
        } else await t.win.keyboard.press(k);
      }
      await t.idle(30);
      const [a0, b0] = await caret(t), a = Math.min(a0, b0), b = Math.max(a0, b0);
      const e = ['type', 'enter', 'backspace'][Math.floor(r() * 3)];
      if (e === 'type') {
        const s = `${w()} `;
        await t.type(s);
        apply(st, a, b, s);
      } else if (e === 'enter') {
        await t.key('Enter');
        apply(st, a, b, '\n');
      } else {
        if (a === b && a === 0) return null;
        await t.key('Backspace');
        if (a === b && closes(st, a)) return `${kind}:${keys.join('+')}:gap`;
        apply(st, a === b ? a - 1 : a, b, '');
      }
      return `${kind}:${keys.join('+')}:${e}`;
    }
    case 'paste': {
      const s = `${w()} ${w()} pasted\n`;
      await select(t, ls);
      await t.eval((s) => {
        window.__ls.testClip = { text: s };
        document.querySelector('.text-editor').dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }));
      }, s);
      apply(st, ls, ls, s);
      return kind;
    }
  }
}
const KINDS = ['replace', 'typeStart', 'typeMid', 'typeEnd', 'deleteWord', 'deleteAcross', 'deleteLine', 'enter', 'join', 'paste', 'panel', 'nav', 'nav', 'undoRedo'];
// the open editor's visual lines against the lines a commit now gives (client px, each line with
// text: an empty line shows no glyph)
async function shownIsCommit(t, where) {
  const d = await t.eval(() => {
    const e = window.__ls.editor, s = e.shownLines(), p = e.previewLines().filter((l) => l.text.length);
    const pi = window.__ls.doc.pages.indexOf(e.active.page);
    return { shown: s.map((l) => l.base), commit: p.map((l) => window.__ls.toClient(pi, l.x, l.base).y) };
  });
  // the paragraph flows as one: no wrapped line ends while the next line's first word would fit on it
  // (by the app's own widths, whatever the editor's markup is)
  const early = await t.eval(async () => {
    const { runWidth } = await import('./js/render.js');
    const e = window.__ls.editor, o = e.active.obj;
    if (!o.wrap) return null;
    const L = e.current();
    for (let i = 0; i + 1 < L.length; i++) {
      if (!L[i].soft) continue;
      const plain = (r) => r; // (as the editor sets it: a justified paragraph's words unspread; a hard line joined onto one brings its own)
      let w = L[i].dx || 0, next = 0, done = false;
      for (const r of L[i].runs) w += runWidth(plain(r));
      for (const r of L[i + 1].runs) {
        const m = r.text.match(/^[^\s-]*-?/)[0];
        next += runWidth(plain({ ...r, text: m }));
        if (m.length < r.text.length) { done = true; break; }
      }
      if (done && w + next < o.wrap - (L[i].inset || 0) - 1) return `line ${i + 1} "${L[i].runs.map((r) => r.text).join('')}" ${(w + next).toFixed(1)} of ${o.wrap.toFixed(1)}`;
    }
    return null;
  });
  assert(!early, `${where}: a wrapped line breaks before the next word needs it: ${early}`);
  const ok = d.shown.length === d.commit.length && d.shown.every((v, i) => Math.abs(v - d.commit[i]) < 0.75);
  if (!ok && process.env.GAP_DEBUG) console.log(JSON.stringify(await t.eval(() => { const ed = document.querySelector('.text-editor'), w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT), out = [], rg = document.createRange(); for (let x = w.nextNode(); x; x = w.nextNode()) for (let i = 0; i < x.data.length; i++) { rg.setStart(x, i); rg.setEnd(x, i + 1); const r = rg.getBoundingClientRect(); out.push([x.data[i], +r.left.toFixed(1), +r.top.toFixed(1), +r.bottom.toFixed(1)]); } return out; })));
  if (!ok && process.env.GAP_DEBUG) console.log(await t.eval(() => document.querySelector('.text-editor').innerHTML), JSON.stringify(await t.eval(() => window.__ls.editor.current().map((l) => [l.runs.map((r) => [r.text, r.style.rise || 0, r.style.size]), l.gap]))));
  assert(ok, `${where}: the open editor's lines are not where a commit puts them: shown ${d.shown.map((v) => v.toFixed(1))} vs ${d.commit.map((v) => v.toFixed(1))}`);
}

// (letters and digits, counted: a raised or lowered mark is a word of its own to pdftotext)
const bagOf = (s) => {
  const m = {};
  for (const c of s.replace(/[^\p{L}\p{N}]/gu, '')) m[c] = (m[c] || 0) + 1;
  return m;
};

// variant: 'inplace', 'aftermove', 'thenmove'
export async function sessions({ launch }, variant, perLayout = 9, seed0 = 1) {
  const all = await allLayouts();
  let n = 0;
  for (const [li, name] of Object.keys(all).entries()) {
    if (process.env.GAP_ONLY && name !== process.env.GAP_ONLY) continue;
    const file = await makeFile(name, all[name]);
    const t = await launch(file);
    await t.eval(() => window.__lsGuides.set(false));
    await t.tool('text');
    const box0 = (await boxesOf(t, 0)).filter((b) => b.ids).sort((a, c) => c.ids.length - a.ids.length || a.y - c.y)[0];
    const s0 = await pageState(t, 0), u0 = await t.eval(() => window.__ls.history.undoStack.length);
    const pageText = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' }); // (all the page's text, as the fixture has it)
    for (let k = 0; k < perLayout; k++) {
      if (process.env.GAP_K && +process.env.GAP_K !== k) continue;
      const seed = seed0 * 100000 + li * 1000 + k + (variant === 'aftermove' ? 300 : variant === 'thenmove' ? 600 : 0);
      const r = rng(seed), ops = [], where = `${variant} ${name} seed ${seed}`;
      try {
        let dx = 0, dy = 0;
        if (variant === 'aftermove') {
          await boxesOf(t, 0);
          await dragBy(t, 0, await grabPoint(t, 0, box0), [40, 160]);
          (dx = 40), (dy = 160);
        }
        // open the block at its first line
        const first = all[name][0];
        if (variant === 'aftermove') {
          const c = await committed(t);
          await t.click(0, c[0].x + 3, c[0].base - 3);
        } else await t.click(0, first[1] + 3, first[2] - 3);
        assert(await t.eval(() => window.__ls.editor.isOpen), `${where}: the block opens`);
        if (variant !== 'aftermove') {
          const c = await compareOpen(t, 0, await modelOf(t, 0, await t.eval(() => window.__ls.doc.pages[0].layers.flatMap((y) => y.srcLines || []))));
          assert(!c.bad.length, `${where}: opened as printed: ${JSON.stringify(c.bad)}`);
        }
        const L = await openLines(t), st = { text: await editorText(t), marks: L.map((l, i) => ({ k: i, pos: l.at, gap: l.gap })).filter((m) => m.k > 0), size: await t.eval(() => window.__ls.editor.active.obj.style.size) };
        st.text0 = st.text;
        const base0 = variant === 'aftermove' ? (await t.eval(async () => { const { layoutText } = await import('./js/render.js'); const o = window.__ls.editor.active.obj; return layoutText(o).lines[0].baseline; })) : first[2];
        const fixed = await t.eval(() => !window.__ls.editor.active.obj.wrap);
        st.fixed = fixed;
        st.dx = 'own';
        const L0ext = await t.eval(async () => { const { layoutText } = await import('./js/render.js'); const l = layoutText(window.__ls.editor.active.obj).lines[0]; return +(l.baseline - window.__ls.editor.active.obj.y).toFixed(3); });
        const count = 1 + Math.floor(r() * 4);
        for (let q = 0; q < count; q++) {
          for (let tries = 0; tries < 6; tries++) {
            const done = await op(t, st, r, KINDS[Math.floor(r() * KINDS.length)]);
            if (done) {
              ops.push(done);
              await shownIsCommit(t, `${where} [${ops}]`);
              break;
            }
          }
        }
        // (an indented line's start: the one the editor shows for its block)
        const shownDx = st.dx === 'shown' && (await t.eval(() => [...document.querySelector('.text-editor').children].map((d) => parseFloat(d.dataset.dx || '0') || 0)));
        const live = await editorText(t);
        assert(live === st.text, `${where} [${ops}]: setup: the editor's text ${JSON.stringify(live)} vs the model ${JSON.stringify(st.text)}`);
        await t.key('Escape');
        // (a session that typed past the page's edge: refused, p404; cancelled)
        if (await t.eval(() => window.__ls.editor.isOpen)) {
          assert(await t.eval(async () => { const { textInkBounds } = await import('./js/render.js'), a = window.__ls.editor.active, b = textInkBounds({ ...a.obj, lines: window.__ls.editor.current() }); return b.x < -0.5 || b.y < -0.5 || b.x + b.w > a.page.width + 0.5 || b.y + b.h > a.page.height + 0.5; }), `${where} [${ops}]: refused on the page`);
          await t.eval(() => document.querySelector('#panel [data-pcmd=textCancel]').click());
          await t.idle(50);
          continue;
        }
        let c = await committed(t);
        if (!c || !st.text.trim()) continue; // (emptied: nothing to check)
        assert((await t.eval(() => window.__ls.editor.lastMapping)) === 'tracked', `${where} [${ops}]: the session's markers were lost (the texts were compared instead)`);
        const joined = c.map((l, i) => l.text + (i < c.length - 1 && !l.soft ? '\n' : '')).join('');
        assert(joined === st.text, `${where} [${ops}]: committed text ${JSON.stringify(joined)} vs ${JSON.stringify(st.text)}`);
        if (process.env.GAP_DEBUG) console.log(JSON.stringify({ ops, before: st.text0, after: st.text, marks: st.marks, opened: L.map((l) => [l.at, l.gap]), lines: c.map((l) => [l.at, l.gap, l.text]) }));
        for (let i = 1; i < c.length; i++) {
          const m = st.marks.find((x) => x.pos === c[i].at), want = m ? m.gap : 0;
          assert(Math.abs(c[i].gap - want) < 1e-6, `${where} [${ops}]: line ${i + 1} "${c[i].text.slice(0, 20)}" gap ${c[i].gap}, want ${want} (${m ? 'original line ' + (m.k + 1) : 'a new or re-wrapped line'})`);
          if (fixed && m) {
            const hard = c.slice(0, i + 1).filter((l, j) => !j || !c[j - 1].soft).length - 1;
            const wantDx = st.dx === 'zero' ? 0 : st.dx === 'shown' ? shownDx[hard] : L[m.k].dx;
            assert(Math.abs(c[i].dx - wantDx) < 1e-6, `${where} [${ops}]: line ${i + 1} start ${c[i].dx}, want ${wantDx} (${st.dx})`);
          }
          assert(c[i].base - c[i - 1].base > 0.5 * Math.min(c[i].size, c[i - 1].size), `${where} [${ops}]: lines ${i} and ${i + 1} overlap: ${c[i - 1].base} ${c[i].base}`);
        }
        // the first line keeps its place: its baseline, unless its own line box changed (the
        // editor keeps the block's top while typing: a raised mark or a size taken out of or
        // put into the first line moves its baseline, as shown while typing)
        if (c[0].ext === L0ext) assert(Math.abs(c[0].base - base0) < 0.05, `${where} [${ops}]: the first line moved: ${c[0].base} vs ${base0}`);
        if (variant === 'thenmove') {
          await boxesOf(t, 0);
          const ob = (await t.eval(() => window.__lsEditBoxes.boxes(0))).find((b) => b.obj);
          await dragBy(t, 0, await grabPoint(t, 0, ob), [30, 150]);
          const c2 = await committed(t);
          for (let i = 0; i < c.length; i++) assert(Math.abs(c2[i].base - c[i].base - 150) < 0.05 && Math.abs(c2[i].gap - c[i].gap) < 1e-9, `${where} [${ops}]: moved after the edit: line ${i + 1} ${c[i].base} -> ${c2[i].base}`);
          c = c2;
        }
        // the saved file (every third session): the words once each, at the laid-out baselines
        // (text run past the page's edge is in the file but outside what pdftotext reads: not checked there)
        const over = c.some((l) => l.right > l.pageW - 1 || l.x < 1);
        if (over) console.log(`${where} [${ops}]: a line runs past the page's edge: the saved check skipped`);
        if (k % 3 === 0 && !over) {
          const out = TMP + `p312_${variant}.pdf`;
          await t.save(out);
          const xml = execFileSync('pdftotext', ['-bbox', out, '-'], { encoding: 'utf8' });
          const W = [...xml.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">([^<]*)<\/word>/g)];
          // (the page's other text, outside the block, is there too)
          const got = bagOf(W.map((x) => x[4]).join(' ')), want = bagOf(st.text);
          for (const [c, v] of Object.entries(bagOf(pageText))) want[c] = (want[c] || 0) + v;
          for (const [c, v] of Object.entries(bagOf(st.text0))) want[c] -= v;
          if (JSON.stringify(Object.entries(got).filter(([, v]) => v).sort()) !== JSON.stringify(Object.entries(want).sort())) console.log(`${where}: saved words ${JSON.stringify(W.map((x) => [x[4], +(+x[1]).toFixed(1), +(+x[3]).toFixed(1)]))}; text ${JSON.stringify(st.text)}`);
          for (const c of new Set([...Object.keys(want), ...Object.keys(got)])) assert((got[c] || 0) === (want[c] || 0), `${where} [${ops}]: saved: "${c}" ${got[c] || 0} times, want ${want[c] || 0} (the text once)`);
          const tops = c.filter((l) => l.text.trim()).map((l) => ({ l, w: l.text.trim().split(/\s+/)[0].replace(/[^\p{L}\p{N}-]/gu, '') }));
          for (const { l, w } of tops) {
            const hit = W.filter((x) => x[4].replace(/[^\p{L}\p{N}-]/gu, '') === w && Math.abs(+x[1] - l.x) < 3);
            if (hit.length === 1) {
              const yMax = +hit[0][3];
              assert(yMax > l.base - 0.5 && yMax < l.base + 0.5 * l.size + 1, `${where} [${ops}]: saved: "${w}" bottom ${yMax} vs its baseline ${l.base}`);
            }
          }
        }
        n++;
      } catch (err) {
        err.message = `seed ${seed}: ${err.message}`;
        throw err;
      } finally {
        if (await t.eval(() => window.__ls.editor.isOpen)) await t.key('Escape');
        // Undo back to the start: the page exactly as it was
        for (let g = 0; g < 12 && (await t.eval(() => window.__ls.history.undoStack.length)) > u0; g++) {
          await t.eval(() => window.__ls.run('undo'));
          await t.idle(60);
        }
      }
      assert(JSON.stringify(await pageState(t, 0)) === JSON.stringify(s0), `seed ${seed} (${variant} ${name}): Undo did not restore the page`);
    }
    const errs = t.errors();
    await t.close();
    assert(!errs.length, `${variant} ${name}: console errors: ` + errs.join('\n'));
  }
  console.log(`${variant}: ${n} sessions checked`);
}
