export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const Y = (y) => 792 - y;
  await t.eval(() => window.__ls.run('zoom100'));
  await t.eval(() => { window.__ls.zoom = 1; });
  await t.win.evaluate(() => { const a = window.__ls; a.run('zoomIn'); a.run('zoomIn'); a.run('zoomIn'); });
  await t.idle(800);
  // scroll table into view
  await t.win.evaluate(() => { const c = window.__ls.toClient(0, 300, 560); document.getElementById('viewport').scrollBy(0, c.y - 450); });
  await t.idle(800);
  await t.shotRect('s3a_before', 0, 400, Y(262), 150, 60);
  await t.tool('text');
  await t.click(0, 500, Y(244));
  console.log('cell:', JSON.stringify(await t.editorText()));
  await t.selectText('$118,400.00');
  await t.type('$1,118,400.00');
  await t.key('Escape');
  await t.shotRect('s3b_after', 0, 400, Y(262), 150, 60);
  const o = await t.eval(() => window.__ls.doc.pages[0].objects.map((o) => ({ align: o.align, right: +(o.x + o.w).toFixed(2), label: o.style.label, lh: o.lineHeight, base: o.y })));
  console.log(JSON.stringify(o));
  console.log(t.errors().join('\n'));
  await t.close();
};
