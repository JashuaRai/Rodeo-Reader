// Find's highlight on text typed in this session starts where the word is
// drawn (integ review r1, item 4): text objects are laid out without kerning,
// and so are their highlights; a kerning-heavy run (AVAV...) puts the word
// far from where kerned advances would. The same word after Save and reopen
// (PDF text) is highlighted in the same place.
import { findCount } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const phrase = 'AVAVAVAVAVAVAVAVAVAV marker';
export default async ({ launch, OUT }) => {
  let t = await launch('test/fixtures/rev_mixed.pdf');
  await t.tool('addtext'); // (w5-i: a new box comes from Add Text)
  await t.click(0, 38, 350);
  await t.type(phrase);
  await t.key('Escape');
  await t.idle();
  assert((await findCount(t, 'marker')) === 1, 'the typed word is found');
  const drawn = await t.eval(async () => {
    const { layoutText, textWidth } = await import('./js/render.js');
    const o = window.__ls.doc.pages[0].objects.find((x) => x.lines?.some((l) => l.runs.some((r) => r.text.includes('marker'))));
    const L = layoutText(o), ln = L.lines.find((l) => l.runs.some((r) => r.text.includes('marker'))), r = ln.runs.find((r) => r.text.includes('marker'));
    return ln.x + r.x + textWidth(r.text.split('marker')[0], r.style) + (r.style.spacing || 0) * r.text.split('marker')[0].length;
  });
  const left = async () => Math.min(...(await t.eval(() => window.__ls.search.geometry(0)))[0].quads[0].filter((_, k) => k % 2 === 0));
  const before = await left();
  const out = OUT + 'p246.pdf';
  await t.save(out);
  await t.close();
  t = await launch(out);
  assert((await findCount(t, 'marker')) === 1, 'found after reopen');
  const after = await left();
  console.log(JSON.stringify({ drawn, before, after }));
  assert(Math.abs(before - drawn) < 0.5, `highlight starts ${(before - drawn).toFixed(2)} pt from the drawn word`);
  assert(Math.abs(after - before) < 1, `after reopen the highlight moved ${(after - before).toFixed(2)} pt`);
  await t.close();
};
