export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const r = await t.eval(async () => {
    const ot = await import('./vendor/opentype.mjs');
    const page = window.__ls.doc.pages[0];
    const tc = await page.pdfPage.getTextContent();
    const fonts = [...new Set(tc.items.map((i) => i.fontName))];
    await page.pdfPage.getOperatorList();
    const out = [];
    for (const fn of fonts) {
      const fo = page.pdfPage.commonObjs.get(fn);
      let names = null, err = null;
      try {
        const d = fo.data;
        const f = ot.parse(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
        names = { ps: f.getEnglishName?.('postScriptName'), full: f.getEnglishName?.('fullName'), fam: f.getEnglishName?.('fontFamily'), keys: Object.keys(f.names || {}) };
      } catch (e) { err = String(e); }
      out.push({ fn, fallback: fo.fallbackName, bold: fo.bold, italic: fo.italic, sys: fo.systemFontInfo, names, err, style: tc.styles[fn] });
    }
    // sample items in table row
    const row = tc.items.filter((i) => Math.abs(i.transform[5] - 241) < 4).map((i) => ({ s: i.str, x: i.transform[4].toFixed(1), w: i.width.toFixed(1) }));
    return { out, row };
  });
  console.log(JSON.stringify(r, null, 1));
  await t.close();
};
