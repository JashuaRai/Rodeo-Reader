// Find and replace: Replace gives the same objects and patches as retyping the
// word with the text tool (flat and rotated text), works again inside an
// already edited object, Replace All is one undo step, the bar's buttons work.
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const t = await launch('test/fixtures/search_text.pdf');
  const state = () => t.eval(() => window.__ls.search.state());
  const settle = () => t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 10000 }).then(() => t.idle(250));
  const find = async (q) => {
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction(() => window.__ls.search.state().query !== null);
    await settle();
    return (await state()).total;
  };
  // what a page holds, for comparing two ways of making the same edit
  const snap = (pi) => t.eval((pi) => {
    const p = window.__ls.doc.pages[pi], r = (v) => Math.round(v * 100) / 100;
    const sum = (c) => {
      const k = document.createElement('canvas');
      k.width = 32;
      k.height = 8;
      k.getContext('2d').drawImage(c, 0, 0, 32, 8);
      return k.getContext('2d').getImageData(0, 0, 32, 8).data.reduce((a, b) => a + b, 0);
    };
    return {
      objects: p.objects.map((o) => ({ ax: r(o.ax), y: r(o.y), x: r(o.x), w: r(o.w), h: r(o.h), rot: r(o.rot || 0), align: o.align, lh: r(o.lineHeight), original: o.original, lines: o.lines.map((l) => ({ dx: r(l.dx || 0), jw: l.jw ? r(l.jw) : 0, runs: l.runs.map((u) => ({ text: u.text, style: JSON.stringify(u.style) })) })) })),
      layers: p.layers.map((l) => ({ x: r(l.x), y: r(l.y), w: r(l.w), h: r(l.h), src: l.srcLines?.length || 0, sum: sum(l.canvas) })),
    };
  }, pi);
  const where = (pi) => t.eval((pi) => { const q = window.__ls.search.quads(pi)[0][0]; return [(q[0] + q[2] + q[4] + q[6]) / 4, (q[1] + q[3] + q[5] + q[7]) / 4]; }, pi);
  const same = (a, b, what) => {
    const ja = JSON.stringify(a), jb = JSON.stringify(b);
    if (ja !== jb) console.log(what, '\nreplace :', ja, '\nretyped:', jb);
    assert(ja === jb, what + ': Replace and retyping differ');
  };
  await t.eval(() => window.__ls.run('search.findReplace'));
  await settle();
  assert(await t.eval(() => !document.getElementById('find-rep').hidden), 'Find and Replace… did not show the replace row');

  for (const [word, rep, pi] of [['apples', 'pears', 0], ['Narwhal', 'Orca', 1]]) {
    // A. Replace
    assert((await find(word)) >= 1, word);
    const at = await where(pi);
    await t.eval((rep) => window.__ls.search.replace(rep), rep);
    await t.idle();
    const a = await snap(pi);
    assert(a.objects.length === 1 && a.objects[0].lines.some((l) => l.runs.some((u) => u.text.includes(rep))), `${word}: no edited object`);
    // B. undo, then retype it with the text tool
    await t.eval(() => (document.getElementById('viewport').focus(), window.__ls.run('undo')));
    await t.idle();
    assert((await snap(pi)).objects.length === 0, 'undo left the object');
    await t.tool('text');
    await t.click(pi, at[0], at[1]);
    assert(await t.selectText(word), `${word} not in the editor`);
    await t.type(rep);
    await t.key('Escape');
    await t.tool('move');
    const b = await snap(pi);
    same(a, b, word);
    // the edited text is found and highlighted where it is drawn (rotated text: at its angle)
    assert((await find(rep)) >= 1, rep + ' not found after retyping');
    const q = await t.eval((pi) => window.__ls.search.quads(pi)[0][0], pi);
    const ang = (Math.atan2(q[3] - q[1], q[2] - q[0]) * 180) / Math.PI;
    assert(Math.abs(ang - (pi === 1 ? 60 : 0)) < 1.5, `${rep} highlight angle ${ang}`);
    console.log(word, '->', rep, 'same as retyping:', a.objects.length, 'object,', a.layers.length, 'patches');
  }

  // C. again inside the edited object (no new patches)
  await t.win.focus('#find-q');
  assert((await find('apples')) === 1, 'second apples (now object text)');
  const before = await snap(0);
  await t.eval(() => window.__ls.search.replace('plums'));
  await t.idle();
  const after = await snap(0);
  assert(after.layers.length === before.layers.length && after.objects.length === before.objects.length, 'replace in an object added patches/objects');
  assert(JSON.stringify(after.objects).includes('plums') && (await find('apples')) === 0, 'plums');

  // D. Replace All: one undo step
  assert((await find('audit')) === 14, 'audit 14');
  const r = await t.eval(() => window.__ls.search.replaceAll('review'));
  await t.idle();
  console.log('replace all', JSON.stringify(r));
  assert(r.done === 14 && !Object.keys(r.skipped).length && !r.cancelled, 'replace all: ' + JSON.stringify(r));
  assert((await find('audit')) === 0 && (await find('review')) === 14, 'after replace all');
  assert((await find('pre-review')) === 1 && (await find('reviews')) === 1, 'replaced inside words');
  await t.eval(() => (document.getElementById('viewport').focus(), window.__ls.run('undo')));
  await t.idle();
  assert((await find('audit')) === 14 && (await find('review')) === 0, 'one undo did not restore every replacement');

  // E. the bar's buttons; an empty replacement deletes the word
  await find('Kestrel');
  await t.win.fill('#find-r', '');
  await t.win.click('#find-bar [data-f=replace]');
  await t.idle();
  assert((await find('Kestrel')) === 0 && (await find('Inside the form box')) === 1, 'Replace button / empty replacement');
  await find('Ocelot');
  await t.win.fill('#find-r', 'Lynx');
  await t.win.click('#find-bar [data-f=all]');
  await t.idle();
  assert((await find('Lynx')) === 1 && (await find('Ocelot')) === 0, 'Replace All button');

  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p173 ok');
};
