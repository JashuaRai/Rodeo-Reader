// An edit changes only what was typed: a printed line's bold label and regular value (W6, the
// user's report: one digit of the value changed and the whole line turned bold). Every way files
// make the bold (lib_boldrun KINDS): each untouched character keeps its face, weight, outline and
// copies, a typed one takes the style of the character before the caret; the ink of every
// untouched word stays (a regular word turned bold has a fifth more), at 100 and 333%.
// (P396=kind,... runs some kinds)
import { makeBold, KINDS, BLOCKS } from './lib_boldrun.mjs';
import { assert, printedChars, openChars, wordInk, editsOf, makeEdit, editorText } from './lib_boldcheck.mjs';

export default async ({ launch }) => {
  let edits = 0, worst = 0;
  const bad = [];
  for (const kind of process.env.P396 ? process.env.P396.split(',') : KINDS) {
    const t = await launch(await makeBold(kind));
    await t.tool('text');
    await t.idle(400);
    for (const b of Object.keys(BLOCKS)) {
      const [x, top] = BLOCKS[b], P = printedChars(b);
      for (let k = 0, n = 1; k < n; k++) {
        const base = {};
        for (const s of [1, 3.33]) base[s] = null;
        await t.click(0, x + 5, top - 3);
        assert(await t.eval(() => window.__ls.editor.isOpen), `${kind} ${b}: opens`);
        const opened = await openChars(t), text = await editorText(t);
        assert(opened.map((o) => o.c).join('') === P.map((p) => p.c).join(''), `${kind} ${b}: opens as printed: ${opened.map((o) => o.c).join('')}`);
        const sig = (f) => [...new Set(opened.filter((_, i) => P[i].b === f).map((o) => o.s.replace(/"#\w+"/, '')))]; // (a colour is read from the page's pixels: a shade off black)
        const B = sig(true), R = sig(false);
        assert(B.length === 1 && R.length === 1 && B[0] !== R[0], `${kind} ${b}: one style for the bold characters and another for the regular ones: ${B} / ${R}`);
        const E = editsOf(b, text);
        n = E.length;
        const e = E[k], what = `${kind} ${b}, ${e.what}`;
        const objJson = await t.eval(() => JSON.parse(JSON.stringify(window.__ls.editor.active.obj)));
        // (the page as printed: the editor closed unchanged)
        await t.key('Escape');
        const before = {};
        for (const s of [1, 3.33]) before[s] = await wordInk(t, s, 0, objJson);
        await t.click(0, x + 5, top - 3);
        try {
          await makeEdit(t, b, e, opened, what);
          for (const s of [1, 3.33]) {
            const after = await wordInk(t, s);
            for (const [i, w] of before[s].entries()) {
              // (a word the edit touched, or a wrapped one, isn't compared; the rest by text)
              const A = after.filter((q) => q.w === w.w), W = before[s].filter((q) => q.w === w.w);
              if (A.length !== W.length) continue;
              const r = A[W.indexOf(w)].ink / w.ink;
              worst = Math.max(worst, Math.abs(r - 1));
              if (Math.abs(r - 1) > 0.06) bad.push(`${what}, at ${s}: "${w.w}" has ${((r - 1) * 100).toFixed(1)}% more ink`);
            }
          }
        } catch (err) {
          bad.push(err.message);
        }
        edits++;
        if (await t.eval(() => window.__ls.editor.isOpen)) await t.key('Escape');
        await t.eval(() => window.__ls.run('undo'));
        await t.idle(50);
        assert(await t.eval(() => !window.__ls.doc.pages[0].objects.length), `${what}: undone`);
      }
    }
    const errs = t.errors();
    await t.close();
    assert(!errs.length, `${kind}: console errors: ` + errs.join('\n'));
    console.log(`${kind}: ${edits} edits so far, ${bad.length} wrong, worst ink ${(worst * 100).toFixed(1)}%`);
  }
  console.log(bad.slice(0, 25).join('\n'));
  assert(!bad.length, `${bad.length} faults in ${edits} edits`);
};
