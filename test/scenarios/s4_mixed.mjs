import { TMP } from '../tmp.mjs';
export default async ({ launch }) => {
  const t = await launch('test/fixtures/clean_mixed.pdf');
  const Y = (y) => 792 - y;
  await t.tool('text');
  const edits = [
    // [page, x, ybottomleft, find, replace, shotRect]
    [0, 200, 732, 'Northwind', 'Southwind', [60, Y(765), 330, 50]],
    [0, 180, 636, '$4,872,350', '$9,999,999', [60, Y(650), 300, 30]],
    [0, 100, 595, 'Customer retention', 'Client loyalty', [60, Y(608), 300, 30]],
    [0, 160, 540, 'NWA-Q3-2026-0091', 'NWA-Q4-2027-1234', [60, Y(552), 300, 30]],
    [0, 420, 500, '$1,250,000', '$2,500,000', [300, Y(512), 240, 30]],
    [0, 285, 459, 'Zoë Müller', 'José Ñúñez', [200, Y(470), 200, 30]],
    [0, 200, 413, 'November 3', 'December 8', [60, Y(440), 490, 50]],
    [0, 150, 362, 'expense reports', 'mileage logs', [60, Y(390), 490, 50]],
    [0, 100, 320, 'OVERDUE', 'PAID', [60, Y(332), 200, 25]],
    [0, 340, 230, '$1,188,450', '$2,000,001', [200, Y(245), 300, 30]],
    [1, 140, 638, 'statewide', 'nationwide', [60, Y(660), 490, 80]],
    [1, 150, 531, 'collections staff', 'billing team', [60, Y(550), 490, 50]],
    [1, 160, 447, 'January 12, 2027', 'February 2, 2028', [60, Y(470), 490, 60]],
  ];
  let i = 0;
  for (const [pg, x, y, find, rep, rect] of edits) {
    if (pg === 1) await t.win.evaluate(() => { const c = window.__ls.toClient(1, 300, 100); document.getElementById('viewport').scrollBy(0, c.y - 120); });
    await t.idle(300);
    await t.shotRect(`s4_${i}_before`, pg, ...rect);
    await t.click(pg, x, Y(y));
    const lines = await t.editorText().catch(() => null);
    const ok = await t.selectText(find).catch(() => false);
    if (ok) await t.type(rep);
    await t.key('Escape');
    await t.shotRect(`s4_${i}_after`, pg, ...rect);
    const o = await t.eval((pg) => { const ob = window.__ls.doc.pages[pg].objects.at(-1); return ob && { label: ob.style.label, src: ob.style.source, fam: ob.style.family, size: ob.style.size, color: ob.style.color, lh: +ob.lineHeight.toFixed(2), align: ob.align, n: ob.lines.length, sp: ob.lines[0].runs[0].style.spacing, ws: ob.lines[0].runs[0].style.wordSpacing }; }, pg);
    console.log(i, find, '->', rep, ok ? 'OK' : 'NOT FOUND', JSON.stringify(lines)?.slice(0, 120), JSON.stringify(o));
    i++;
  }
  await t.save(`${TMP}ls_s4.pdf`);
  console.log(t.errors().join('\n'));
  await t.close();
};
