// Seeded sessions on typed boxes (post/kept-layer review r7 hardening), for p354 and p355.
// Not a scenario itself. Two boxes with the same text, the searched word two to four times
// in it, style runs (bold, italic, size, colour) starting, ending or lying inside the word,
// several in one word. A session selects one hit, then makes one to four steps on the
// selected box or the other: insert or delete text before the hit, after it, inside it;
// delete the hit; restyle part of it; move; resize so it re-wraps; delete the box. Each step
// is undone and redone. After the step, its Undo and its Redo:
// - the selection is on the same typed word (its highlight's centre inside the word as the
//   layout draws it, no wider or taller than it but for a margin), or, once the word has
//   gone in the session, on some hit or none;
// - the hits per page equal Find's on the normal Save reopened;
// - Find Next goes to the hit after it in the list, and Previous back.
// The seed of a failing session is printed; LP_SEED=<seed> runs that session alone.

const WORD = 'filed';
const KINDS = ['insert before', 'insert after', 'insert inside', 'delete before', 'delete after', 'delete inside', 'delete the hit', 'restyle', 'move', 'resize', 'delete the box'];
const FILL = ['the', 'box', 'note', 'and', 'tag', 'is', 'on', 'record', 'today'];
const rng = (seed) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

import { layout, build } from './lib_typed_layouts.mjs';

// layoutMode: the boxes are a generated layout (p361, p362), not two typed boxes
export async function typedSessions({ launch, OUT }, { file, ocr, seeds, tag, layoutMode = false }) {
  const fails = [];
  let checks = 0, skipped = 0, n = 0;
  const kinds = {}; // step -> [made, skipped]
  const only = process.env.LP_SEED ? [+process.env.LP_SEED] : seeds;
  for (const seed of only) {
    const R = rng(seed), pick = (a) => a[Math.floor(R() * a.length)], int = (a, b) => a + Math.floor(R() * (b - a + 1));
    const bad = (what, got) => { fails.push(`seed ${seed}: ${what}: ${got}`); console.log(`BAD seed ${seed}: ${what}: ${got}`); };
    // the text: the word two to four times among filler words
    const times = int(2, 4), words = [];
    for (let i = 0; i < times; i++) words.push(...Array.from({ length: int(1, 2) }, () => pick(FILL)), WORD);
    if (R() < 0.5) words.push(pick(FILL));
    const text = words.join(' ');
    const occ = [...text.matchAll(new RegExp(`\\b${WORD}\\b`, 'g'))].map((m) => m.index);
    const t = await launch(`test/fixtures/${file}`);
    try {
      if (ocr) await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
      const ed = (fn, arg) => t.eval(fn, arg);
      // the editor's selection by offsets in the object's whole text; true when it holds `want`
      const select = (a, b, want) => ed(([a, b, want]) => {
        const box = document.querySelector('.text-editor');
        if (!box) return false;
        let pos = 0, start = null, end = null;
        for (const div of box.children) {
          const w = document.createTreeWalker(div, NodeFilter.SHOW_TEXT);
          for (let nd; (nd = w.nextNode()); ) {
            const L = nd.textContent.length;
            if (!start && a <= pos + L) start = [nd, a - pos];
            if (!end && b <= pos + L) end = [nd, b - pos];
            pos += L;
          }
          pos += 1;
        }
        if (!start || !end) return false;
        const r = document.createRange();
        r.setStart(...start);
        r.setEnd(...end);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
        return s.toString().replace(/\n/g, '') === want.replace(/\n/g, '');
      }, [a, b, want]);
      const edit = (id) => ed((id) => { const a = window.__ls, p = a.doc.pages[0]; a.features.editTextObject(p, p.objects.find((o) => o.id === id)); }, id).then(() => t.idle(150));
      const whole = (id) => ed((id) => { const o = window.__ls.doc.pages[0].objects.find((o) => o.id === id); return o ? o.lines.map((ln) => ln.runs.map((r) => r.text).join('') + (ln.soft ? '' : '\n')).join('') : null; }, id);
      const commit = async () => { await t.key('Escape'); await t.idle(150); };
      const style = async (id, a, b) => {
        await edit(id);
        if (!(await select(a, b, (await whole(id)).slice(a, b)))) return false;
        const s = pick([{ bold: 1 }, { italic: 1 }, { size: pick([11, 15, 19]) }, { color: pick(['#c00000', '#0050c0']) }]);
        await ed((s) => window.__ls.editor.applyStyle(s), s);
        await commit();
        return true;
      };
      const ids = [];
      if (layoutMode) {
        // (a generated layout, lib_typed_layouts.mjs: two to five boxes on a baseline, stacked,
        // overlapping, wrapped or turned, style runs anywhere, the word in each)
        await t.tool('addtext');
        await t.click(0, 400, 560);
        await t.win.keyboard.insertText('x');
        await commit();
        const st = await ed(() => window.__ls.doc.pages[0].objects.at(-1).lines[0].runs[0].style);
        await t.eval(() => window.__ls.commands.undo());
        await t.idle(150);
        ids.push(...(await build(t, layout(seed, WORD), st)));
      } else {
        // two boxes, the same text; style runs on the word in both
        for (const [x, y] of [[110, 430], [110, 520]]) {
          await t.tool('addtext');
          await t.click(0, x, y);
          await t.type(text);
          await commit();
          ids.push(await ed(() => window.__ls.doc.pages[0].objects.at(-1).id));
        }
        for (const id of ids) for (let i = int(1, 3); i > 0; i--) {
          const o = pick(occ), kind = pick(['start', 'end', 'inside', 'across']);
          const [a, b] = kind === 'start' ? [o, o + int(1, 3)] : kind === 'end' ? [o + int(2, 4), o + WORD.length] : kind === 'inside' ? [o + 1, o + 4] : [o - 2, o + int(2, 4)];
          await style(id, Math.max(0, a), b);
        }
      }
      await t.idle(200);
      // the selected word: a box that has it, an occurrence
      const occOf = (T) => [...(T || '').matchAll(new RegExp(`\\b${WORD}\\b`, 'g'))].map((m) => m.index);
      const holders = [];
      for (const id of ids) if (occOf(await whole(id)).length) holders.push(id);
      const sid = pick(holders);
      const first = KINDS[only.indexOf(seed) % KINDS.length], occs = occOf(await whole(sid));
      // (an occurrence with text before and after it where the first step is there)
      const sel = { id: sid, off: first === 'delete after' ? occs[0] : first === 'delete before' ? occs.at(-1) : pick(occs), gone: false };
      const settle = async () => {
        await t.eval(() => window.__ls.run('search.find'));
        await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.done && s.last.done; }, null, { timeout: 45000, polling: 40 });
        await t.idle(200);
      };
      await t.eval(() => window.__ls.run('search.find'));
      await t.win.fill('#find-q', WORD);
      await settle();
      // where a word of a box is drawn: [x0, y0, x1, y1] from its layout (whole-text offsets)
      const drawn = (id, off, len) => ed(async ([id, off, len]) => {
        const { layoutText, textWidth } = await import('./js/render.js');
        const { fontMetrics } = await import('./js/fonts.js');
        const o = window.__ls.doc.pages[0].objects.find((o) => o.id === id);
        if (!o) return null;
        const lay = layoutText(o);
        let at = 0, box = null;
        o.lines.forEach((ln, li) => {
          ln.runs.forEach((r, ri) => {
            const lr = lay.lines[li].runs[ri], L = lay.lines[li];
            for (let c = 0; c < r.text.length; c++, at++) {
              if (at < off || at >= off + len) continue;
              const x0 = L.x + lr.x + textWidth(r.text.slice(0, c), lr.style), x1 = L.x + lr.x + textWidth(r.text.slice(0, c + 1), lr.style), fm = fontMetrics(lr.style), base = L.baseline - (lr.style.rise || 0);
              // (a turned box: its corners turned about the box's centre, as drawObject turns it)
              const a = ((o.rot || 0) * Math.PI) / 180, cx = o.x + o.w / 2, cy = o.y + o.h / 2;
              const pts = [[x0, base - fm.ascent], [x1, base - fm.ascent], [x1, base + fm.descent], [x0, base + fm.descent]].map(([x, y]) => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)]);
              const b = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
              box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
            }
          });
          if (!ln.soft) at++;
        });
        return box;
      }, [id, off, len]);
      const current = () => ed(async () => {
        const a = window.__ls, c = a.search.state().cur, list = a.search.list();
        if (!c) return { k: -1, none: true, list: list.length };
        const k = list.findIndex(([p, s]) => p === c.page && s === c.s), j = list.slice(0, k).filter(([p]) => p === c.page).length;
        const qs = (await a.search.geometry(c.page))[j]?.quads || [], xs = qs.flatMap((q) => [q[0], q[2], q[4], q[6]]), ys = qs.flatMap((q) => [q[1], q[3], q[5], q[7]]);
        return { k, list: list.length, b: qs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : null };
      });
      // select the tracked word: step until the selection is on it
      // (by what the hit is, its box and offset, not where: overlapping boxes put words of two
      // boxes in one place)
      const mine = () => ed(async ([id, off]) => {
        const a = window.__ls, I = await import('./js/features/search-index.js'), c = a.search.state().cur;
        const k = c && I.glyphKey(a.search.entry(c.page), c.s);
        return !!k && k.startsWith('o' + id + '@') && k.endsWith(':' + off);
      }, [sel.id, sel.off]);
      const reselect = async () => {
        for (let i = 0; i < 30 && !(await mine()); i++) {
          await t.eval(() => window.__ls.search.step(1));
          await t.idle(80);
        }
      };
      await reselect();
      const verify = async (what) => {
        await settle();
        checks++;
        const c = await current(), w = sel.gone ? null : await drawn(sel.id, sel.off, WORD.length);
        if (w) {
          const cx = c.b && (c.b[0] + c.b[2]) / 2, cy = c.b && (c.b[1] + c.b[3]) / 2, m = Math.max(2, 0.3 * (w[3] - w[1]));
          const on = c.b && cx >= w[0] - 1 && cx <= w[2] + 1 && cy >= w[1] - 1 && cy <= w[3] + 1 && c.b[2] - c.b[0] <= w[2] - w[0] + m && c.b[3] - c.b[1] <= w[3] - w[1] + m;
          if (!on) bad(`${what}: not on its word`, JSON.stringify({ text, sel, word: w?.map(Math.round), got: c.b?.map(Math.round) }));
          if (!on && process.env.LP_DEBUG) console.log('DEBUG', JSON.stringify(await ed(async () => { const a = window.__ls, I = await import('./js/features/search-index.js'), e = a.search.entry(0), c = a.search.state().cur; return { objs: a.doc.pages[0].objects.map((o) => [o.id, Math.round(o.x), Math.round(o.y)]), cur: c && I.hitKey(e, c.s, c.s + 5), keys: a.search.list().map(([, st]) => I.glyphKey(e, st)) }; })));
        } else if (!c.none && c.k < 0) bad(`${what}: the selection is on no hit of the list`, JSON.stringify(c));
        // (a recognized page's saved form: read in order, never started again)
        const wk = ocr ? await ed(() => window.__ls.search.walk(0)) : null;
        if (ocr && (!wk || wk.resync || wk.lost)) bad(`${what}: the saved form's walk: ${JSON.stringify(wk)}`, '');
        // the hits per page against the normal Save reopened
        const out = `${OUT}${tag}_${++n}.pdf`;
        await t.save(out);
        const live = await ed(() => window.__ls.search.state().pages);
        await t.eval((f) => window.__ls.openPath(f), out);
        await t.win.waitForFunction((f) => window.__ls.doc?.path === f && window.__ls.doc.pages.length, out, { timeout: 30000 });
        await t.idle(300);
        await t.eval(() => window.__ls.run('search.find'));
        await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 30000 });
        const saved = await ed((w) => window.__ls.search.countPages(w), WORD);
        await t.eval(() => window.__ls.commands.closeTab());
        await t.win.waitForFunction(() => window.__ls.tabs.length === 1, null, { timeout: 30000 });
        await t.eval(() => window.__ls.showTab(0));
        await settle();
        // (coming back to a tab, Find picks its selection again from the view, as it does for any
        // tab, p257: the tracked word is selected again)
        if (!sel.gone) await reselect();
        if (JSON.stringify(live) !== JSON.stringify(saved)) bad(`${what}: hits ${JSON.stringify(live)} in the session, ${JSON.stringify(saved)} in the saved file`, text);
        // Next and Previous
        const c0 = await current();
        if (c0.k >= 0 && c0.list > 1) {
          await t.eval(() => window.__ls.search.step(1));
          await t.idle(100);
          const c1 = await current();
          await t.eval(() => window.__ls.search.step(-1));
          await t.idle(100);
          const c2 = await current();
          if (c1.k !== (c0.k + 1) % c0.list || c2.k !== c0.k) bad(`${what}: Next went to ${c1.k} and back to ${c2.k}, from ${c0.k} of ${c0.list}`, text);
        }
      };
      // the steps: each returns false when it couldn't be made (skipped)
      const steps = int(1, 4);
      const hist = [];
      for (let s = 0; s < steps; s++) {
        const on = s === 0 || R() < 0.6 ? sel.id : pick(ids.filter((x) => x !== sel.id));
        const mine = on === sel.id && !sel.gone;
        const T = await whole(on);
        if (T == null) { skipped++; continue; }
        const o = mine ? sel.off : pick(occOf(T)) ?? 0, L = WORD.length;
        // (the first step of each session is the next kind in turn: a file makes every kind)
        const kind = s === 0 ? KINDS[only.indexOf(seed) % KINDS.length] : pick(KINDS);
        const before = { ...sel }, h0 = await ed(() => window.__ls.history.undoStack.length);
        let ok = true;
        if (kind.startsWith('insert')) {
          const at = kind === 'insert before' ? Math.max(0, o - int(0, 2)) : kind === 'insert after' ? Math.min(T.length - 1, o + L + int(0, 2)) : o + int(1, L - 1);
          const ins = pick(['x', 'new ', 'ab ']);
          await edit(on);
          ok = await select(at, at, '');
          if (ok) await t.type(ins);
          await commit();
          if (ok && mine) { if (at <= sel.off) sel.off += ins.length; else if (at < sel.off + L) sel.gone = true; }
        } else if (kind.startsWith('delete') && kind !== 'delete the box') {
          const [a, b] = kind === 'delete before' ? [Math.max(0, o - int(2, 4)), Math.max(0, o - 1)] : kind === 'delete after' ? [o + L + 1, Math.min(T.length - 1, o + L + int(2, 4))] : kind === 'delete inside' ? [o + 1, o + 3] : [o, o + L];
          if (b <= a) { skipped++; (kinds[kind] ||= [0, 0])[1]++; continue; }
          await edit(on);
          ok = await select(a, b, T.slice(a, b));
          if (ok) await t.key('Backspace');
          await commit();
          if (ok && mine) { if (b <= sel.off) sel.off -= b - a; else if (a < sel.off + L) sel.gone = true; }
        } else if (kind === 'restyle') {
          ok = await style(on, o + int(0, 2), o + int(3, L));
        } else if (kind === 'move' || kind === 'resize') {
          const b = await ed((id) => { const a = window.__ls, p = a.doc.pages[0], o = p.objects.find((o) => o.id === id); a.selectObject(p, o); return [o.x, o.y, o.w, o.h]; }, on);
          await t.tool('move');
          if (kind === 'move') await t.drag(0, [[b[0] + b[2] / 2, b[1] + b[3] / 2], [b[0] + b[2] / 2 + int(-30, 30), b[1] + b[3] / 2 + int(-15, 15)]]);
          else await t.drag(0, [[b[0] + b[2], b[1] + b[3] / 2], [b[0] + b[2] * (0.45 + 0.3 * R()), b[1] + b[3] / 2]]);
          await t.idle(200);
        } else {
          await ed((id) => { const a = window.__ls, p = a.doc.pages[0]; a.selectObject(p, p.objects.find((o) => o.id === id)); a.commands.delete(); }, on);
          await t.idle(200);
          if (mine) sel.gone = true;
        }
        // (a step that made no edit, a drag that missed its handle: nothing to check or undo,
        // and an Undo would take back the step before it)
        if (ok && (await ed(() => window.__ls.history.undoStack.length)) === h0) ok = false;
        (kinds[kind] ||= [0, 0])[ok ? 0 : 1]++;
        if (!ok) { skipped++; Object.assign(sel, before); continue; }
        const what = `step ${s + 1} ${kind} (${on === sel.id ? 'its box' : 'the other box'})`;
        await verify(what);
        const after = { ...sel };
        await t.eval(() => window.__ls.commands.undo());
        if (!before.gone && !after.gone) Object.assign(sel, before);
        else sel.gone = true; // (once gone in a session: some hit or none)
        await verify(what + ', undone');
        await t.eval(() => window.__ls.commands.redo());
        if (!sel.gone) Object.assign(sel, after);
        await verify(what + ', redone');
        hist.push(what);
      }
      console.log(`seed ${seed}: ${layoutMode ? 'layout ' + layout(seed, WORD).mode : '"' + text + '"'}, ${hist.join('; ') || 'no step'}`);
    } catch (e) {
      bad('session', String(e?.message || e).split('\n')[0]);
    } finally {
      await t.close();
    }
  }
  if (only.length >= KINDS.length) for (const k of KINDS) if (!kinds[k]?.[0]) fails.push(`no session made the step "${k}" (${JSON.stringify(kinds[k] || null)})`);
  console.log(`${only.length} sessions, ${checks} states checked, ${skipped} steps skipped; steps made/skipped: ${JSON.stringify(kinds)}`);
  return fails;
}
