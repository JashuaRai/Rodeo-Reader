// The selected match after a re-index, by the review's rule: its range is
// mapped through the page's displayed-order text (longest common prefix and
// suffix of the old and new text); the new selection is the hit with that
// range, else one overlapping it, else the next hit in document order, else
// the last before. A deleted page's selection goes to the first hit on the
// pages that now follow its place. Every check: the shown "N of M" agrees
// with the list, exactly one sidebar row is selected and it is the hit's page
// and match index, and that hit is drawn orange. Each edit is followed by
// undo and redo.
const assert = (c, m) => { if (!c) throw new Error(m); };
const on = (n) => !process.env.SECTIONS || process.env.SECTIONS.split(',').includes(String(n));

async function setup(launch, boxes, q, n) {
  const t = await launch('test/fixtures/search_text.pdf');
  for (const [pi, y, text] of boxes) {
    await t.eval(async ([pi, y, text]) => {
      const ls = window.__ls, p = ls.doc.pages[pi], { withBox } = await import('./js/render.js');
      const style = { family: 'Courier New, monospace', size: 7, weight: 400, italic: false, color: '#000000' };
      const o = ls.features.newTextObject(60, y, style);
      o.lines = [{ dx: 0, runs: [{ text, style }] }];
      p.objects = [...p.objects, withBox(o)];
      ls.features.refresh(p);
    }, [pi, y, text]);
  }
  const settle = () => t.idle(450);
  const cmd = (c) => t.eval((c) => (document.getElementById('viewport').focus(), window.__ls.run(c)), c);
  const scroll = (pi) => t.eval((pi) => window.__ls.features.scrollToPage(window.__ls.doc.pages[pi], false), pi);
  await scroll(0);
  await cmd('search.find');
  await t.win.fill('#find-q', q);
  await t.win.waitForFunction(([q, n]) => { const s = window.__ls.search.state(); return s.query === q && s.last.done && s.done && s.total === n; }, [q, n]);
  await cmd('search.results');
  await settle();
  const select = async (pi, k) => {
    await scroll(pi);
    await t.eval(([pi, k]) => document.querySelector(`.sr-row[data-p="${pi}"][data-k="${k}"]`).click(), [pi, k]);
    await settle();
  };
  const read = () => t.eval(() => {
    const ls = window.__ls, s = ls.search.state(), list = ls.search.list(), rows = [...document.querySelectorAll('.sr-row.cur')];
    const out = { count: document.getElementById('find-count').textContent, rows: rows.map((r) => [+r.dataset.p, +r.dataset.k]), total: list.length };
    if (!s.cur) return out;
    const pi = s.cur.page, mine = list.filter(([p]) => p === pi);
    out.page = pi;
    out.k = mine.findIndex(([, st]) => st === s.cur.s);
    out.ordinal = list.findIndex(([p, st]) => p === pi && st === s.cur.s) + 1;
    const page = ls.doc.pages[pi], v = ls.views.get(page);
    if (v?.overlay?.width > 1) {
      const sc = v.overlay.width / page.width, c = document.createElement('canvas');
      c.width = c.height = 1;
      const g = c.getContext('2d', { willReadFrequently: true });
      out.orange = ls.search.quads(pi).map((qs) => {
        const q = qs[0], x = (q[0] + q[4]) / 2, y = (q[1] + q[5]) / 2;
        g.clearRect(0, 0, 1, 1);
        g.drawImage(v.overlay, -Math.round(x * sc), -Math.round(y * sc));
        const px = g.getImageData(0, 0, 1, 1).data;
        return px[0] > 220 && px[1] < 175 && px[3] > 60;
      }).flatMap((o, i) => (o ? [i] : []));
    }
    return out;
  });
  const log = [];
  const check = async (name, count, pi, k) => {
    let v = await read();
    if (v.page != null && !v.orange?.length) (await scroll(v.page), await settle(), (v = await read()));
    log.push([name, v.count, v.page, v.k]);
    const ok = v.count === count && v.page === pi && v.k === k && v.count === `${v.ordinal} of ${v.total}` && v.rows.length === 1 && v.rows[0][0] === pi && v.rows[0][1] === k && v.orange?.length === 1 && v.orange[0] === k;
    if (!ok) throw new Error(`${name}: shows ${JSON.stringify(v)}; want ${count} on page ${pi + 1}, match ${k}, that row selected and drawn orange`);
  };
  const edit = async (pi, y, oldText, newText, occurrence = 0) => {
    await scroll(pi);
    await t.tool('text');
    await t.click(pi, 100, y - 3);
    // occurrence -1: the last one (the driver's selectText finds the first in a text node)
    const found = occurrence === -1 ? await t.eval((txt) => {
      const ed = document.querySelector('.text-editor'), w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
      let hit = null;
      for (let n; (n = w.nextNode()); ) if (n.textContent.includes(txt)) hit = n;
      if (!hit) return false;
      const i = hit.textContent.lastIndexOf(txt), r = document.createRange();
      r.setStart(hit, i);
      r.setEnd(hit, i + txt.length);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      return true;
    }, oldText) : await t.selectText(oldText, occurrence);
    assert(found, 'text to edit not found: ' + oldText);
    if (newText) await t.type(newText);
    else await t.key('Backspace');
    await t.key('Escape');
    await t.tool('move');
    await settle();
  };
  // an edit, then undo and redo, each checked; finally undone again (back to the start)
  const history = async (name, change, before, after) => {
    await change();
    await check(name, ...after);
    await cmd('undo');
    await settle();
    await check(name + ', undo', ...before);
    await cmd('redo');
    await settle();
    await check(name + ', redo', ...after);
    await cmd('undo');
    await settle();
  };
  return { t, select, check, edit, history, cmd, scroll, settle, log };
}

export default async ({ launch }) => {
  if (on(1)) {
    // sigil: page 1, three on page 3 (A, B, a far-away C), page 6
    const S = await setup(launch, [[0, 220, 'sigil preceding'], [2, 220, 'sigil A sigil B and some filler before the faraway sigil C'], [5, 220, 'sigil following']], 'sigil', 5);
    await S.select(2, 1);
    await S.check('B selected', '3 of 5', 2, 1);
    // 1a. its own case changed (Match Case off): still B
    await S.history('sigil B to SIGIL B', () => S.edit(2, 220, 'sigil B', 'SIGIL B'), ['3 of 5', 2, 1], ['3 of 5', 2, 1]);
    // 1b. B replaced: the next hit in document order, C on the same page
    await S.select(2, 1);
    await S.history('sigil B replaced', () => S.edit(2, 220, 'sigil B', 'removed B'), ['4 of 5', 2, 2], ['3 of 4', 2, 1]);
    // 1c. its page deleted: the first hit on the pages that now follow (the former page 6)
    await S.select(2, 1);
    await S.history('its page deleted', async () => {
      await S.scroll(2);
      await S.cmd('deletePage');
      await S.settle();
    }, ['5 of 5', 5, 0], ['2 of 2', 4, 0]);
    console.log('1.', JSON.stringify(S.log));
    assert(!S.t.errors().length, 'console errors: ' + S.t.errors().join('\n'));
    await S.t.close();
  }
  if (on(2)) {
    // two copies of a sentence in one box, the second "seal" selected
    const S = await setup(launch, [[0, 220, 'seal early'], [2, 220, 'first registration status seal is pending review today; second registration status seal is pending review today'], [5, 220, 'seal late']], 'seal', 4);
    await S.select(2, 1);
    await S.check('second seal selected', '3 of 4', 2, 1);
    await S.history('a word after it edited', () => S.edit(2, 220, 'pending', 'ready for', -1), ['3 of 4', 2, 1], ['3 of 4', 2, 1]);
    await S.select(2, 1);
    await S.history('the first clause deleted', () => S.edit(2, 220, 'first registration status seal is pending review today; ', ''), ['3 of 4', 2, 1], ['2 of 3', 2, 0]);
    console.log('2.', JSON.stringify(S.log));
    assert(!S.t.errors().length, 'console errors: ' + S.t.errors().join('\n'));
    await S.t.close();
  }
  if (on(3)) {
    // the round-6 cases
    const S = await setup(launch, [[0, 220, 'needle A needle B needle C'], [2, 220, 'needle next page'], [5, 220, 'needle last page']], 'needle', 5);
    await S.select(0, 1);
    await S.check('the hit before B', '2 of 5', 0, 1);
    await S.history('text before it deleted', () => S.edit(0, 220, 'needle A ', ''), ['2 of 5', 0, 1], ['1 of 4', 0, 0]);
    await S.select(2, 0);
    await S.check("page 3's only hit", '4 of 5', 2, 0);
    await S.history('edited away', () => S.edit(2, 220, 'needle next page', 'gone from middle'), ['5 of 5', 5, 0], ['4 of 4', 5, 0]);
    console.log('3.', JSON.stringify(S.log));
    assert(!S.t.errors().length, 'console errors: ' + S.t.errors().join('\n'));
    await S.t.close();
  }
  console.log('p183 ok');
};
