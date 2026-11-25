import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts, TextRenderingMode, beginText, endText, setFontAndSize, setTextMatrix, setTextRenderingMode, showText } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { pdftext } from '../pdfcheck.mjs';

export default async ({ launch }) => {
  const setup = await launch();
  const fixture = await setup.eval(() => {
    const c = document.createElement('canvas'), w = 560, h = 410, s = 3;
    c.width = w * s;
    c.height = h * s;
    const g = c.getContext('2d');
    g.fillStyle = '#faf9f7';
    g.fillRect(0, 0, c.width, c.height);
    g.scale(s, s);
    const colors = ['#626262', '#656565', '#646464', '#606060'];
    const lines = [
      [42, 101, 'Work summary: The access panel was inspected and cleaned.', 2],
      [42, 117, 'The cables were checked against the installation diagram.'],
      [42, 135, 'The inspection found no loose connections or visible damage.'],
      [42, 150, 'All screws were tightened before the cover was replaced.'],
      [42, 190, 'Parts on hand: A bracket and two spare washers.', 3],
      [430, 101, 'Parts desk'],
      [430, 117, 'Call in advance.'],
    ];
    const words = [];
    for (const [i, [x, y, text, bold = 0]] of lines.entries()) {
      let u = x;
      for (const [j, word] of text.split(' ').entries()) {
        const v = y - 0.009 * (u - x);
        g.font = `${j < bold ? 'bold ' : ''}12px Arial`;
        g.fillStyle = colors[(i + j) % colors.length];
        g.fillText(word, u, v);
        const wide = g.measureText(word).width;
        words.push({ word, x: u, y: h - v + ((j % 3) - 1) * 0.25, width: wide, size: [10, 9.6, 10.1, 9.7][i % 4] });
        u += wide + g.measureText(' ').width;
      }
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    const im = g.getImageData(0, 0, c.width, c.height);
    let seed = 12345;
    for (let i = 0; i < im.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const delta = (seed >>> 28) - 8;
      for (let k = 0; k < 3; k++) im.data[i + k] += delta;
    }
    g.putImageData(im, 0, 0);
    return { w, h, png: c.toDataURL(), words };
  });
  await setup.close();
  const pdf = await PDFDocument.create(), pg = pdf.addPage([fixture.w, fixture.h]);
  const pic = await pdf.embedPng(fixture.png), font = await pdf.embedFont(StandardFonts.Helvetica);
  pg.drawImage(pic, { x: 0, y: 0, width: fixture.w, height: fixture.h });
  const fontKey = pg.node.newFontDictionary('HiddenOCR', font.ref);
  for (const { word, x, y, size, width } of fixture.words) {
    pg.pushOperators(beginText(), setFontAndSize(fontKey, size), setTextRenderingMode(TextRenderingMode.Invisible),
      setTextMatrix(width / font.widthOfTextAtSize(word, size), 0, 0, 1, x, y), showText(font.encodeText(word)), endText());
  }
  const file = TMP + 'third-party-scan.pdf';
  writeFileSync(file, await pdf.save());
  const t = await launch(file);
  await t.tool('text');
  await t.win.locator('.page .eb-text').first().waitFor({ timeout: 5000 });
  const blocks = await t.eval(() => window.__ls.doc.pages[0]._textModel.blocks.map((b) => b.lines.map((l) => ({ text: l.text, external: l.external }))));
  const summary = blocks.find((b) => b[0].text.startsWith('Work summary:'));
  assert.equal(summary?.length, 4, JSON.stringify(blocks));
  assert.ok(summary.every((l) => l.external));
  assert.ok(blocks.some((b) => b[0].text === 'Parts desk'), 'the right column has its own box');
  const paint = async () => {
    const png = await t.eval(() => {
      const a = window.__ls, v = a.views.get(a.doc.pages[0]), z = v.renderedScale;
      const c = document.createElement('canvas');
      c.width = Math.floor(295 * z);
      c.height = Math.floor(80 * z);
      const g = c.getContext('2d');
      g.translate(-36 * z, -77 * z);
      g.drawImage(v.base, 0, 0);
      for (const { el, rect } of v.objEls.values()) {
        if (el.style.visibility !== 'hidden') g.drawImage(el.firstElementChild, rect.x * z, rect.y * z, rect.w * z, rect.h * z);
      }
      return c.toDataURL();
    });
    return createHash('sha256').update(png).digest('hex');
  };
  const baseline = await paint();
  await t.click(0, 163, 97);
  assert.equal(await paint(), baseline, 'opening a scan keeps its original ink at the same pixels');
  assert.equal(await t.win.locator('.text-editor').evaluate((el) => getComputedStyle(el).webkitTextFillColor), 'rgba(0, 0, 0, 0)');
  const highlightColors = await t.win.locator('.text-editor span').first().evaluate((el) =>
    ['::selection', '::spelling-error', '::grammar-error'].map((pseudo) => getComputedStyle(el, pseudo).webkitTextFillColor));
  assert.deepEqual(highlightColors, Array(3).fill('rgba(0, 0, 0, 0)'), 'native highlights must keep editor glyphs transparent over the scan');
  assert.ok(await t.eval(() => !window.__ls.doc.pages[0]._textModel.ocrDone), 'click reused the saved layer');
  const original = (await t.editorText()).join(' ');
  assert.match(original, /All screws were tightened/);
  const style = await t.eval(() => window.__ls.editor.active.obj.lines[0].runs.map((r) => ({ bold: r.style.weight >= 600, text: r.text })));
  assert.ok(style.some((r) => r.bold && r.text.startsWith('Work summary:')), JSON.stringify(style));
  assert.ok(style.some((r) => !r.bold && r.text.includes('access panel')), JSON.stringify(style));
  assert.equal(await t.selectText('inspected'), true);
  await t.type('reviewed');
  await t.win.waitForFunction(() => {
    const a = window.__ls, o = a.views.get(a.doc.pages[0]).textPreview?.obj;
    return o?.lines.some((l) => l.runs.some((r) => r.text.includes('reviewed')));
  }, null, { polling: 50 });
  const preview = await paint();
  assert.notEqual(preview, baseline, 'the live raster includes the typed edit');
  await t.key('Meta+Enter');
  assert.equal(await paint(), preview, 'Done leaves the live raster in place');
  await t.click(0, 163, 97);
  assert.equal(await paint(), preview, 'reopening edited scan text keeps the same ink');
  await t.key('Escape');
  assert.equal(await paint(), preview);
  const saved = TMP + 'third-party-scan-edited.pdf';
  await t.save(saved);
  const result = pdftext(saved);
  assert.match(result, /reviewed/);
  assert.doesNotMatch(result, /inspected/);
  assert.match(result, /Parts desk/);
};
