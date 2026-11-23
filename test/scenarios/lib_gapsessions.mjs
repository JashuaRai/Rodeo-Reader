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
// The seed of a failing session is printed.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint, dragBy, pageState } from './lib_blocks.mjs';
import { boxesOf } from './lib_editboxes.mjs';
import { allLayouts, makeFile } from './lib_layouts.mjs';
import { openLines, select, committed, editorText } from './lib_edit.mjs';

const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const WORDS = ['alpha', 'beta', 'grid', 'note', 'ward', 'plan', 'team', 'data', 'unit', 'log'];

// the text-side effect of an operation: delete [a, b), insert s at a; markers follow the rules
function apply(st, a, b, s) {
  const out = [];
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
// the line starts of the text as it is now (hard breaks; soft lines aren't known until laid out)
const starts = (text) => [0, ...[...text.matchAll(/\n/g)].map((m) => m.index + 1)];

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
      apply(st, ls - 1, ls, '');
      return kind;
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
const KINDS = ['replace', 'typeStart', 'typeMid', 'typeEnd', 'deleteWord', 'deleteAcross', 'deleteLine', 'enter', 'join', 'paste'];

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
        const L = await openLines(t), st = { text: await editorText(t), marks: L.map((l, i) => ({ k: i, pos: l.at })).filter((m) => m.k > 0) };
        st.text0 = st.text;
        const base0 = variant === 'aftermove' ? (await t.eval(async () => { const { layoutText } = await import('./js/render.js'); const o = window.__ls.editor.active.obj; return layoutText(o).lines[0].baseline; })) : first[2];
        const fixed = await t.eval(() => !window.__ls.editor.active.obj.wrap);
        const L0ext = await t.eval(async () => { const { layoutText } = await import('./js/render.js'); const l = layoutText(window.__ls.editor.active.obj).lines[0]; return +(l.baseline - window.__ls.editor.active.obj.y).toFixed(3); });
        const count = 1 + Math.floor(r() * 4);
        for (let q = 0; q < count; q++) {
          for (let tries = 0; tries < 6; tries++) {
            const done = await op(t, st, r, KINDS[Math.floor(r() * KINDS.length)]);
            if (done) {
              ops.push(done);
              break;
            }
          }
        }
        const live = await editorText(t);
        assert(live === st.text, `${where} [${ops}]: setup: the editor's text ${JSON.stringify(live)} vs the model ${JSON.stringify(st.text)}`);
        await t.key('Escape');
        let c = await committed(t);
        if (!c || !st.text.trim()) continue; // (emptied: nothing to check)
        assert((await t.eval(() => window.__ls.editor.lastMapping)) === 'tracked', `${where} [${ops}]: the session's markers were lost (the texts were compared instead)`);
        const joined = c.map((l, i) => l.text + (i < c.length - 1 && !l.soft ? '\n' : '')).join('');
        assert(joined === st.text, `${where} [${ops}]: committed text ${JSON.stringify(joined)} vs ${JSON.stringify(st.text)}`);
        if (process.env.GAP_DEBUG) console.log(JSON.stringify({ ops, before: st.text0, after: st.text, marks: st.marks, opened: L.map((l) => [l.at, l.gap]), lines: c.map((l) => [l.at, l.gap, l.text]) }));
        for (let i = 1; i < c.length; i++) {
          const m = st.marks.find((x) => x.pos === c[i].at), want = m ? L[m.k].gap : 0;
          assert(Math.abs(c[i].gap - want) < 1e-6, `${where} [${ops}]: line ${i + 1} "${c[i].text.slice(0, 20)}" gap ${c[i].gap}, want ${want} (${m ? 'original line ' + (m.k + 1) : 'a new or re-wrapped line'})`);
          if (fixed && m) assert(Math.abs(c[i].dx - L[m.k].dx) < 1e-6, `${where} [${ops}]: line ${i + 1} start ${c[i].dx}, want its own ${L[m.k].dx}`);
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
