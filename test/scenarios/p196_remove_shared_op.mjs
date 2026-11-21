// A page number inside one text operator with other words, in Courier
// ("DOSE 5MG Page: N of 3"), page 2 with /UserUnit 2: the number maps to its
// own glyphs, the patch blanks only those, and the saved file still has
// "DOSE 5MG" on every page (text and pixels) and no number.
import { pdftext } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/pn_shared.pdf');
  const s = await t.eval(async () => {
    const { series } = await window.__ls.features.pagenumbers.scan();
    window.__found = series.flatMap((x) => x.items);
    return series.map((x) => ({ sure: x.sure, items: x.items.map((c) => ({ text: c.text, exact: c.exact, why: c.why, glyphs: c.glyphs?.map((g) => g.ch).join(''), part: c.part })) }));
  });
  console.log(JSON.stringify(s));
  assert(s.length === 1 && s[0].sure && s[0].items.length === 3, 'want one sure series of 3: ' + JSON.stringify(s));
  for (const [i, c] of s[0].items.entries()) assert(c.exact && c.part && c.glyphs.replace(/\s/g, '') === `Page:${i + 1}of3`, `page ${i + 1} mapping: ${JSON.stringify(c)}`);
  // "DOSE 5MG" pixels before and after, and the number's
  const shot = (i) => t.eval(async (i) => {
    const { areaRegion } = await import('./js/render.js');
    const p = window.__ls.doc.pages[i];
    const sc = p.width / 612; // page units per point of the file's own space (/UserUnit 2: 2)
    const g = async (x, w) => {
      const c = await areaRegion(p, { x: x * sc, y: (40 - 12) * sc, w: w * sc, h: 18 * sc }, 3 / sc);
      return [...c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data].join(',');
    };
    return { dose: await g(50, 52), num: await g(112, 90) };
  }, i);
  const before = await Promise.all([0, 1, 2].map(shot));
  const r = await t.eval(async () => window.__ls.features.pagenumbers.remove(window.__found));
  await t.idle();
  assert(r.removed === 3 && !r.refused && !r.textStays, 'removed: ' + JSON.stringify(r));
  const after = await Promise.all([0, 1, 2].map(shot));
  for (let i = 0; i < 3; i++) {
    assert(before[i].dose === after[i].dose, `page ${i + 1}: "DOSE 5MG" pixels changed`);
    assert(before[i].num !== after[i].num, `page ${i + 1}: the number's pixels didn't change`);
  }
  const out = OUT + 'p196.pdf';
  await t.save(out);
  const pages = pdftext(out).split('\f');
  for (let i = 0; i < 3; i++) {
    assert(/DOSE 5MG/.test(pages[i]) && /Body line 8/.test(pages[i]), `page ${i + 1} lost neighbouring text:\n${pages[i]}`);
    assert(!/Page:/.test(pages[i]) && !new RegExp(`${i + 1} of 3`).test(pages[i]), `page ${i + 1} kept its number:\n${pages[i]}`);
  }
  await t.shotRect('p196_after', 0, 40, 20, 260, 40);
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p196 ok');
};
