// A recognized block moved on a scan takes its searchable words with it (batch review B: the
// moved lines were gone from Find and the saved file). Two ways: recognized in the session, and
// a saved scan's own lines. After the move: the saved file (Save, Export Flattened) has each
// word of the block once, at its new place, every other word as before; Find has the same in the
// session and in the saved file, its highlight on the moved picture. Undo, Redo, a second move,
// a resize, a turn, another page, Copy and Paste, Delete. A saved move reopened: the block is
// where it was put, and moves again with its words. Fails on ec6985c.
import { execFileSync } from 'node:child_process';
import { showPage } from './lib_editboxes.mjs';
import { grabPoint, dragBy } from './lib_blocks.mjs';
import { findCount, settled } from './lib_find.mjs';
const FILE = 'test/fixtures/post_scan_edits.pdf', N = 3; // (page 4: 1-bit, level)
const PARA = ['resident', 'covering', 'nurse', 'morning', 'answered', 'question', 'asked', 'steady', 'dining', 'residents'];
const REST = ['Scanned', 'intake', 'Floor', 'approved', 'assessment', '0723'];
const boxesOf = (f, n) => [...execFileSync('pdftotext', ['-f', String(n + 1), '-l', String(n + 1), '-bbox', f, '-'], { encoding: 'utf8' }).matchAll(/xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)</g)].map((m) => ({ x: +m[1], y: +m[2], x1: +m[3], y1: +m[4], t: m[5] }));

export default async ({ launch, OUT }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${JSON.stringify(got)}`); if (!ok) fails.push(`${what}: ${JSON.stringify(got)}`); };
  const bare = (t) => t.replace(/[^\w]/g, '');
  for (const from of ['recognized', 'saved']) {
    let t = await launch(FILE);
    await t.eval(async (n) => { const j = window.__lsOcr.start([window.__ls.doc.pages[n]]); await j.promise; }, N);
    const was = await t.eval((n) => window.__ls.doc.pages[n].ocr.lines.flatMap((l) => l.words.map((w) => [w.text.replace(/[^\w]/g, ''), w.x, w.y, w.w, w.h])), N);
    if (from === 'saved') {
      const f = OUT + 'p453_0.pdf';
      await t.save(f);
      await t.close();
      t = await launch(f);
    }
    const place = (w) => was.find((q) => q[0] === w);
    // the file's words: each once (or n times), where they should be; text layer against `want`
    const inFile = async (what, n, want, { flatten = false, times = 1, rest = true } = {}) => {
      const f = `${OUT}p453.pdf`;
      await t.save(f, flatten);
      const ws = boxesOf(f, n), off = [];
      for (const w of PARA) {
        const hit = ws.filter((q) => bare(q.t) === w);
        if (hit.length !== times) { off.push(`${w} x${hit.length}`); continue; }
        if (!want || times !== 1) continue;
        const p = place(w), at = want([p[1] + p[3] / 2, p[2] + p[4] / 2]), d = Math.hypot((hit[0].x + hit[0].x1) / 2 - at[0], (hit[0].y + hit[0].y1) / 2 - at[1]);
        if (d > 4) off.push(`${w} off by ${d.toFixed(1)}`);
      }
      if (rest) for (const w of REST) if (ws.filter((q) => bare(q.t) === w).length !== 1) off.push(`${w} x${ws.filter((q) => bare(q.t) === w).length}`);
      check(`${from}, ${what}${flatten ? ', flattened' : ''}: in the file`, !off.length, off);
      return f;
    };
    // Find in the session against the last saved file reopened
    const find = async (what, n, times) => {
      const live = {}, saved = {};
      for (const w of ['answered', 'steady', 'Scanned', 'seen by the covering']) live[w] = await findCount(t, w);
      let on = true;
      if (times === 1) {
        await findCount(t, 'answered');
        on = await t.eval(async (n) => {
          const p = window.__ls.doc.pages[n], o = p.objects.find((o) => o.scanText), q = (await window.__ls.search.geometry(n))[0]?.quads[0];
          if (!o || !q) return false;
          const x = (q[0] + q[4]) / 2, y = (q[1] + q[5]) / 2, a = (-(o.rot || 0) * Math.PI) / 180, cx = o.x + o.w / 2, cy = o.y + o.h / 2;
          const u = cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), v = cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a);
          return u > o.x && u < o.x + o.w && v > o.y && v < o.y + o.h;
        }, n);
      }
      const f = `${OUT}p453.pdf`;
      await t.eval((f) => window.__ls.openPath(f), f);
      await t.win.waitForFunction((f) => window.__ls.doc?.path === f && window.__ls.doc.pages.length, f, { timeout: 30000 });
      for (const w in live) saved[w] = await findCount(t, w);
      await t.eval(() => window.__ls.commands.closeTab());
      await t.win.waitForFunction(() => window.__ls.tabs.length === 1);
      await t.eval(() => window.__ls.showTab(0));
      await t.eval(() => window.__ls.run('search.close'));
      check(`${from}, ${what}: Find`, on && live.answered === times && JSON.stringify(live) === JSON.stringify(saved), { live, saved, on });
    };
    await t.tool('text');
    await showPage(t, N);
    await t.win.waitForFunction((n) => !window.__lsEditBoxes.busy() && window.__lsEditBoxes.boxes(n), N, { timeout: 30000, polling: 30 });
    const box = await t.eval(([n, y]) => window.__lsEditBoxes.boxes(n).find((b) => y > b.y && y < b.y + b.h), [N, place('answered')[2] + 4]);
    const g = await grabPoint(t, N, box);
    await dragBy(t, N, g, [30, 180], { after: ['Control'] });
    const st = () => t.eval((n) => { const o = window.__ls.doc.pages[n].objects.find((o) => o.scanText) || window.__ls.doc.pages[n].objects[0]; return o && { id: o.id, x: o.x, y: o.y, w: o.w, h: o.h, words: (o.scanText || []).flatMap((l) => l.words.map((w) => w.text)).length }; }, N);
    const o1 = await st();
    check(`${from}: moved the whole four-line paragraph with its words`, !!o1 && o1.words === 34 && box.ids.length === 4 && Math.abs(o1.y - box.y - 180) < 8, { o1, box });
    if (!o1) { await t.close(); continue; }
    const by = async (k = 1) => { const o = await st(); return ([x, y]) => [x + (o1.x - box.x - dx0) * 1 + (o.x - o1.x), y + (o1.y - box.y - dy0) + (o.y - o1.y)]; };
    const dx0 = o1.x - box.x - 30, dy0 = o1.y - box.y - 180;
    await inFile('moved', N, await by());
    await find('moved', N, 1);
    await inFile('moved', N, null, { flatten: true });
    await t.eval(() => window.__ls.commands.undo());
    await t.idle(200);
    await inFile('undone', N, (p) => p);
    await t.eval(() => window.__ls.commands.redo());
    await t.idle(200);
    await inFile('redone', N, await by());
    // again (its outline; the object's own drag), then larger, then turned
    const change = (fn) => t.eval(async ([n, src]) => { const a = window.__ls, p = a.doc.pages[n]; await a.features.mutate(() => { a.features.history().push(); p.objects = p.objects.map((o) => (o.scanText ? new Function('o', 'return ' + src)(o) : o)); a.features.refresh?.(p); }); }, [N, fn]);
    await t.tool('move');
    await t.drag(N, [[o1.x + o1.w / 2, o1.y + o1.h / 2], [o1.x + o1.w / 2 + 60, o1.y + o1.h / 2 + 40]]);
    await inFile('moved again', N, await by());
    const o2 = await st();
    await change('({ ...o, w: o.w * 1.2, h: o.h * 1.2 })');
    await inFile('larger', N, ([x, y]) => { const [u, v] = [x + 30 - dx0 * 0 + (o2.x - o1.x), y + 180 + (o2.y - o1.y)]; return [o2.x + (u - o2.x) * 1.2, o2.y + (v - o2.y) * 1.2]; });
    await find('larger', N, 1);
    await t.eval(() => window.__ls.commands.undo());
    await change('({ ...o, rot: 90 })');
    const o3 = await st();
    await inFile('turned', N, ([x, y]) => { const [u, v] = [x + 30 + (o2.x - o1.x), y + 180 + (o2.y - o1.y)], cx = o3.x + o3.w / 2, cy = o3.y + o3.h / 2; return [cx - (v - cy), cy + (u - cx)]; });
    await t.eval(() => window.__ls.commands.undo());
    // Copy and Paste: the picture twice, its words twice
    await t.eval(([n, id]) => { const a = window.__ls, p = a.doc.pages[n]; a.selectObject(p, p.objects.find((o) => o.id === id)); }, [N, o1.id]);
    await t.eval((n) => { const a = window.__ls, p = a.doc.pages[n]; return a.features.mutate(() => { a.features.history().push(); const o = p.objects.find((o) => o.scanText); p.objects = [...p.objects, { ...o, id: 'copy', y: o.y + 120 }]; a.features.refresh?.(p); }); }, N);
    await inFile('a copy beside it', N, null, { times: 2 });
    await t.eval(() => window.__ls.commands.undo());
    // a copy of the block on another page
    await t.eval((n) => { const a = window.__ls, p = a.doc.pages[n], q = a.doc.pages[0]; return a.features.mutate(() => { a.features.history().push(); const o = p.objects.find((o) => o.scanText); p.objects = p.objects.filter((x) => x !== o); q.objects = [...q.objects, { ...o, x: 100, y: 620 }]; a.features.refresh?.(p); a.features.refresh?.(q); }); }, N);
    { const f = `${OUT}p453.pdf`; await t.save(f); const ws = boxesOf(f, 0).filter((q) => q.y > 600).map((q) => bare(q.t)); check(`${from}, on another page: in the file`, PARA.every((w) => ws.includes(w)) && !boxesOf(f, N).some((q) => bare(q.t) === 'answered'), ws.length); }
    await t.eval(() => window.__ls.commands.undo());
    // Save, reopen: the block is where it was put, its boxes there; it moves again with its words
    const fin = `${OUT}p453_1.pdf`;
    await t.save(fin);
    await t.close();
    t = await launch(fin);
    await t.tool('text');
    await showPage(t, N);
    await t.win.waitForFunction((n) => !window.__lsEditBoxes.busy() && window.__lsEditBoxes.boxes(n), N, { timeout: 30000, polling: 30 });
    const p = place('answered'), yy = p[2] + 4 + 180 + (o2.y - o1.y);
    const b2 = await t.eval(([n, y]) => window.__lsEditBoxes.boxes(n).find((b) => y > b.y && y < b.y + b.h), [N, yy]);
    check(`${from}, reopened: its box at the new place`, !!b2, b2);
    if (b2) {
      await dragBy(t, N, await grabPoint(t, N, b2), [-20, 60], { after: ['Control'] });
      await inFile('reopened and moved again', N, null);
      await find('reopened and moved again', N, 1);
    }
    await t.close();
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p453 ok');
};
