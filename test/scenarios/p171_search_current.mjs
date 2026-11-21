// The search index stays current: edited text (text tool), undo, an erase,
// objects changed outside any history checkpoint (page-edited from the Page
// setters re-indexes; stepping right after the change, before that event's
// debounced sweep, sweeps first), OCR results arriving on page.ocr (stub of W1-C's
// shape + its ocr-page event), and pages removed / restored.
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const t = await launch('test/fixtures/search_text.pdf');
  const state = () => t.eval(() => window.__ls.search.state());
  const settle = () => t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 10000 }).then(() => t.idle(250));
  const find = async (q) => {
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction((q) => window.__ls.search.state().query !== null, q);
    await settle();
    return (await state()).total;
  };
  const emit = (ev, pi) => t.eval(async ([ev, pi]) => {
    const { emit } = await import('./js/features.js');
    emit(ev, window.__ls.doc.pages[pi], window.__ls.doc);
  }, [ev, pi]);
  await t.eval(() => window.__ls.run('search.find'));
  await settle();
  assert((await find('Zebra')) === 1, 'Zebra before the edit');

  // 1. edit the word with the text tool: the index follows the committed text
  await t.tool('text');
  await t.click(0, 175, 117);
  assert(await t.selectText('Zebra'), 'Zebra not in the editor');
  await t.type('Giraffe');
  await t.key('Escape');
  await t.tool('move');
  await t.win.waitForTimeout(400); // the commit's page-edited re-indexes the page
  let s = await state();
  console.log('after edit: Zebra', s.total);
  assert(s.total === 0, 'Zebra still found after it was retyped: ' + s.total);
  assert((await find('Giraffe')) === 1, 'Giraffe (edited text) not found');
  const gq = await t.eval(() => window.__ls.search.quads(0)[0][0]);
  console.log('Giraffe quad', gq.map((v) => v.toFixed(1)).join(','));
  assert(Math.abs(gq[0] - 164.8) < 2 && Math.abs(gq[1] - 112) < 4, 'Giraffe highlight not where the word is');
  // the rest of the edited paragraph is still found once, as object text
  assert((await find('international')) === 1 && (await find('phrase across a line break')) === 1, 'edited block lost its other text');
  assert((await find('apples')) === 2, 'other column changed');

  // 2. undo brings the original back
  await t.eval(() => (document.getElementById('viewport').focus(), window.__ls.run('undo')));
  await t.idle();
  assert((await find('Zebra')) === 1 && (await find('Giraffe')) === 0, 'undo not reflected');

  // 3. an erase (rectangle + Backspace) over the first right-column line
  await t.tool('marquee');
  await t.drag(0, [[324, 80], [520, 96]]);
  await t.key('Backspace');
  await t.tool('move');
  assert((await find('apples')) === 1, 'erased text still found');
  assert((await find('Right column text')) === 0, 'erased line still found');

  // 4. objects changed with no history checkpoint
  await t.eval(() => {
    const ls = window.__ls, page = ls.doc.pages[4];
    const style = { family: 'Helvetica, sans-serif', weight: 400, italic: false, size: 12, color: '#000000' };
    const o = ls.features.newTextObject(72, 300, style);
    o.lines = [{ dx: 0, runs: [{ text: 'Platypus in a new box', style }] }];
    page.objects = [...page.objects, o];
  });
  await find('Platypus');
  // searched before the event: the sweep at the start of a search already saw it
  assert((await state()).total === 1, 'new text object not indexed');
  await t.eval(() => { const p = window.__ls.doc.pages[4]; p.objects = p.objects.slice(0, -1); });
  await t.win.waitForTimeout(400); // the setter's page-edited, no history checkpoint
  assert((await state()).total === 0, 'page-edited did not re-index');
  // stepping in the same task as the change, before any event is handled: it sweeps first
  await t.eval(() => {
    const ls = window.__ls, page = ls.doc.pages[4];
    const style = { family: 'Helvetica, sans-serif', weight: 400, italic: false, size: 12, color: '#000000' };
    const o = ls.features.newTextObject(72, 300, style);
    o.lines = [{ dx: 0, runs: [{ text: 'Platypus again', style }] }];
    page.objects = [...page.objects, o];
  });
  await find('Platypus');
  assert((await state()).total === 1, 'Platypus again');
  await t.eval(() => { const p = window.__ls.doc.pages[4]; p.objects = p.objects.slice(0, -1); window.__ls.search.step(1); });
  await t.idle(100);
  s = await state();
  assert(s.total === 0 && s.cur === null && s.count === 'No results', 'stale match shown after stepping: ' + JSON.stringify(s));

  // 5. OCR results arrive (W1-C's shape, stubbed) on page 4
  await t.eval(() => {
    const page = window.__ls.doc.pages[3];
    const words = [{ text: 'Stub', x: 72, y: 100, w: 30, h: 14 }, { text: 'Pelican', x: 106, y: 100, w: 52, h: 14 }, { text: 'words', x: 162, y: 100, w: 40, h: 14 }];
    // a word OCR also read where the PDF already has text: counted once
    const dup = { text: 'Kestrel', x: 212, y: 183, w: 40, h: 12 };
    page.ocr = {
      lines: [
        { text: 'Stub Pelican words', x: 72, y: 100, w: 130, h: 14, quad: [72, 100, 202, 100, 202, 114, 72, 114], words },
        { text: 'Kestrel', ...dup, quad: [212, 183, 252, 183, 252, 195, 212, 195], words: [dup] },
      ],
      source: 'vision',
      scale: 1,
    };
  });
  await emit('ocr-page', 3);
  await t.win.waitForTimeout(400);
  assert((await find('Pelican')) === 1, 'OCR word not found');
  const pq = await t.eval(() => window.__ls.search.quads(3)[0][0]);
  assert(Math.abs(pq[0] - 106) < 0.01 && Math.abs(pq[2] - 158) < 0.01 && Math.abs(pq[1] - 100) < 0.01 && Math.abs(pq[5] - 114) < 0.01, 'OCR highlight not the word box: ' + pq);
  assert((await find('stub pelican words')) === 1, 'OCR phrase');
  assert((await find('Kestrel')) === 1, 'OCR word over PDF text counted twice');

  // 6. a deleted page's matches go; undo brings them back
  assert((await find('audit')) === 14, 'audit before delete');
  await t.eval(() => { window.__ls.features.scrollToPage(window.__ls.doc.pages[4], false); window.__ls.run('deletePage'); });
  await t.idle();
  await settle();
  s = await state();
  console.log('after delete', s.total, s.count);
  assert(s.total === 0, 'deleted page still matched');
  await t.eval(() => (document.getElementById('viewport').focus(), window.__ls.run('undo')));
  await t.idle();
  await settle();
  assert((await state()).total === 14, 'undo of delete: ' + (await state()).total);

  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p171 ok');
};
