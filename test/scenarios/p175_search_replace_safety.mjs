// Replace changes exactly the characters of a match the user sees highlighted,
// in the document in front, and skips (and counts) what it can't do exactly:
// - the query in the field is what's replaced, even mid-debounce, and a query
//   changed while a Replace runs doesn't change what that Replace does
// - a block with erased or covered parts is refused (erased text never comes back)
// - part of a ligature isn't replaced; a letter with combining marks goes whole;
//   offsets past 4095 land on the right characters
// - Replace All started in one tab and released after a tab switch is cancelled
import { TMP } from '../tmp.mjs';
import { makeBig } from '../gen/make_search_big.mjs';
const root = new URL('../..', import.meta.url).pathname;
const assert = (c, m) => { if (!c) throw new Error(m); };
// SECTIONS=2,3 runs only those (fail-first checks against older code)
const on = (n) => !process.env.SECTIONS || process.env.SECTIONS.split(',').includes(String(n));

export default async ({ launch }) => {
  const big = await makeBig(TMP + 'search_big_600_v2.pdf');
  const t = await launch('test/fixtures/search_text.pdf');
  const state = () => t.eval(() => window.__ls.search.state());
  const settle = () => t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 30000 }).then(() => t.idle(250));
  const find = async (q) => {
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction((q) => window.__ls.search.state().query !== null, q);
    await settle();
    return (await state()).total;
  };
  const toast = () => t.eval(() => document.getElementById('toast').textContent);
  const texts = (pi) => t.eval((pi) => window.__ls.doc.pages[pi].objects.filter((o) => o.kind === 'text').map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('\n')), pi);
  const counts = (pi) => t.eval((pi) => { const p = window.__ls.doc.pages[pi]; return [p.objects.length, p.layers.length]; }, pi);
  const addText = (pi, x, y, text) => t.eval(async ([pi, x, y, text]) => {
    const ls = window.__ls, page = ls.doc.pages[pi];
    const { withBox } = await import('./js/render.js');
    const style = { family: 'Helvetica, sans-serif', weight: 400, italic: false, size: 12, color: '#000000' };
    const o = ls.features.newTextObject(x, y, style);
    o.lines = text.split('\n').map((l) => ({ dx: 0, runs: [{ text: l, style }] }));
    page.objects = [...page.objects, withBox(o)];
  }, [pi, x, y, text]);
  let tx, msg;
  const undo = () => t.eval(() => (document.getElementById('viewport').focus(), window.__ls.run('undo'))).then(() => t.idle());
  await t.eval(() => window.__ls.run('search.findReplace'));
  await settle();

  if (on(1)) {
    // 1. the field changed and Replace All clicked at once: the new query is replaced
    await addText(5, 72, 300, 'ALPHAX and BETAY here');
    assert((await find('ALPHAX')) === 1, 'ALPHAX');
    await t.win.fill('#find-r', 'Z');
    await t.eval(() => {
      const i = document.getElementById('find-q');
      i.value = 'BETAY';
      i.dispatchEvent(new Event('input')); // the search is still debouncing
      document.querySelector('#find-bar [data-f=all]').click();
    });
    await t.idle(600);
    tx = await texts(5);
    console.log('1.', JSON.stringify(tx));
    assert(tx[0] === 'ALPHAX and Z here', 'Replace All used a stale query: ' + tx[0]);

  }

  if (on(2)) {
    // 2. the query changed while a Replace is running: that Replace keeps its query
    assert((await find('Zebra')) === 1, 'Zebra');
    await t.eval(() => {
      window.__ls.search.replace('REPLACED');
      document.getElementById('find-q').value = 'ebra';
      window.__ls.search.setOptions({}); // searches 'ebra' now
    });
    await t.idle(800);
    tx = await texts(0);
    console.log('2.', JSON.stringify(tx).slice(0, 200));
    assert(!tx.join().includes('ZREPLACED') && tx.join().includes('REPLACED crossing'), 'the Replace changed what it replaced mid-way');
    await undo();
    assert((await texts(0)).length === 0, 'undo');

  }

  if (on(3)) {
    // 3. erased text: a block with an erased word is refused, the word stays gone
    await t.tool('marquee');
    await t.drag(0, [[163, 110], [192, 123]]);
    await t.key('Backspace');
    await t.tool('move');
    await t.win.focus('#find-q');
    assert((await find('Zebra')) === 0, 'erased Zebra still found');
    const before = await counts(0);
    assert((await find('crossing')) === 1, 'crossing');
    await t.eval(() => window.__ls.search.replace('passing'));
    await t.idle(400);
    msg = await toast();
    console.log('3.', msg);
    assert(JSON.stringify(await counts(0)) === JSON.stringify(before), 'Replace edited a partly erased block');
    assert(/erased/.test(msg), 'no message for the refused block: ' + msg);
    const all = await t.eval(() => window.__ls.search.replaceAll('passing'));
    assert(all.done === 0 && JSON.stringify(await counts(0)) === JSON.stringify(before), 'Replace All edited a partly erased block');
    assert((await find('Zebra')) === 0, 'erased Zebra came back');
    // a block partly under another object is refused too
    await addText(0, 470, 92, 'COVER');
    const before2 = await counts(0);
    assert((await find('apples')) === 2, 'apples');
    const r3 = await t.eval(() => window.__ls.search.replaceAll('pears'));
    console.log('3b.', JSON.stringify(r3), await toast());
    assert(r3.done === 0 && JSON.stringify(await counts(0)) === JSON.stringify(before2) && (await find('apples')) === 2, 'Replace All edited a covered block');

  }

  if (on(4)) {
    // 4. exact characters: half a ligature is skipped, a letter with its mark goes whole,
    //    offsets past 4095 are right
    await addText(5, 72, 400, 'oﬀice zoïx\n' + 'y'.repeat(5000) + ' needle42');
    assert((await find('of')) === 1, 'of (in oﬀ) should be the only match');
    const r4 = await t.eval(() => window.__ls.search.replaceAll('XX'));
    console.log('4a.', JSON.stringify(r4), await toast());
    tx = await texts(5);
    assert(r4.done === 0 && tx[1].startsWith('oﬀice'), 'part of a ligature was replaced: ' + JSON.stringify(tx[1].slice(0, 12)));
    assert((await find('zoix')) === 1, 'zoix');
    await t.eval(() => window.__ls.search.replaceAll('ZOIX'));
    await t.idle();
    assert((await find('needle42')) === 1, 'needle42');
    await t.eval(() => window.__ls.search.replaceAll('pin'));
    await t.idle();
    tx = await texts(5);
    const [l1, l2] = tx.find((x) => x.startsWith('oﬀ')).split('\n');
    console.log('4b.', JSON.stringify(l1), l2.length, JSON.stringify(l2.slice(-8)));
    assert(l1 === 'oﬀice ZOIX', 'combining mark left behind: ' + JSON.stringify(l1));
    assert(l2 === 'y'.repeat(5000) + ' pin', 'offset past 4095 replaced the wrong characters');

  }

  if (on(5)) {
    // 5. Replace All started in one tab (still indexing), then another tab comes forward
    await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), big);
    await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc?.pages.length === 600, null, { timeout: 60000 });
    await t.idle(600);
    await t.eval(() => window.__ls.run('search.findReplace'));
    await t.win.fill('#find-q', 'patient');
    await t.win.fill('#find-r', 'NURSE');
    // a fresh index: results start coming in, the index isn't complete yet
    await t.eval(() => { window.__ls.search.reset(); window.__ls.search.setOptions({}); });
    await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.total > 0 && !s.done; }, null, { timeout: 10000, polling: 5 });
    await t.eval(() => {
      window.__ls.search.replaceAll('NURSE'); // has to wait for the whole index
      window.__ls.showTab(0); // the small document (it has 'patient' too) comes forward
    });
    await t.win.waitForTimeout(300);
    await t.idle(500);
    await t.win.waitForFunction(() => !window.__ls.search.state || document.getElementById('busy').hidden, null, { timeout: 60000 });
    await t.idle(500);
    msg = await toast();
    const edited = await t.eval(() => window.__ls.tabs.map((tb) => (tb.doc === window.__ls.doc ? window.__ls.doc : tb.doc).pages.reduce((n, p) => n + p.objects.length, 0)));
    console.log('5.', msg, JSON.stringify(edited));
    assert(/cancelled/i.test(msg), 'no cancel message: ' + msg);
    assert((await texts(0)).every((x) => !x.includes('NURSE')), 'replaced in the document that came forward');
    assert((await t.eval(() => window.__ls.tabs[1].doc.pages.every((p) => p.objects.length === 0))), 'replaced in the background document');

  }

  const errs = t.errors().filter((e) => !/Failed to load resource/.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p175 ok');
};
