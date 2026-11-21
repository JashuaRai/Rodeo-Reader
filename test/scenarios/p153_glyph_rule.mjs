// One rule decides whether a glyph still shows, for printed, invisible (OCR)
// and typed text alike: it is gone when its own ink lies under the user's
// pixel edits (90% of it, and nothing clearly showing outside them, for
// printed and typed glyphs; 60% for OCR glyphs), unless the page around it
// looks as before. Every case so far is a row of one table: the first
// section's lines are a printed word with an invisible copy over it.
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, addPatches, appRender, gsRender, diffShare } from '../pdfcheck.mjs';
const root = new URL('../..', import.meta.url).pathname;
const py = (code) => execFileSync(root + 'test/.venv/bin/python', ['-c', code]);
const assert = (c, m) => { if (!c) throw new Error(m); };
// name, word, the edit, what must come out (per word: printed + OCR copies)
export const CASES = [
  ['white patch', 'WHITEOVER', 'white', 'gone'],
  ['paper-coloured patch', 'PAPEROVER', 'paper', 'gone'],
  ['gray fill', 'GRAYOVER', 'gray', 'gone'],
  ['blue fill', 'BLUEOVER', 'blue', 'gone'],
  ['dark fill', 'DARKOVER', 'dark', 'gone'],
  ['textured fill', 'TEXTUREOVER', 'texture', 'gone'],
  ['black bar over black text', 'BLACKBAR', 'black', 'gone'],
  ['ink-only wand erase', 'WANDERASE', 'wand', 'gone'],
  ['half-covered word', 'HALFCOVER', 'half', 'half'],
  ['black patch 1 pt above (neighbor)', 'NEIGHBOR', 'above', 'stays'],
  ['white patch tight around a word, inside its font box', 'FIRST', 'tight', 'first'],
  ['lifted piece dropped back in place', 'PUTBACK', 'same', 'stays'],
  ['word on a tinted box next to an erase', 'TINTKEEP', 'tint', 'tint'],
  ['speck removed inside a letter', 'SPECKWORD', 'speck', 'stays'],
];

async function basic({ launch, OUT }, rows) {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([612, 792]);
  p.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  const W = (w, size = 18) => font.widthOfTextAtSize(w, size);
  let ops = '';
  const lines = CASES.map(([name, word, edit], k) => {
    const y = 760 - k * 50;
    const L = { name, word, edit, y, top: 792 - y };
    if (edit === 'tight') {
      // one printed line "FIRST SECOND", no OCR copy
      ops += `BT 0 Tr /F1 18 Tf 72 ${y} Td (FIRST SECOND) Tj ET\n`;
    } else if (edit === 'tint') {
      // two words on a gray box; the second one gets erased
      ops += `0.85 g 66 ${y - 8} 280 30 re f 0 g BT 0 Tr /F1 18 Tf 72 ${y} Td (TINTKEEP TINTGONE) Tj ET\n`;
      ops += `BT 3 Tr /F1 18 Tf 72 ${y} Td (TINTKEEP) Tj ET BT 3 Tr /F1 18 Tf ${72 + W('TINTKEEP ')} ${y} Td (TINTGONE) Tj ET\n`;
    } else {
      ops += `BT 0 Tr /F1 18 Tf 72 ${y} Td (${word}) Tj ET\nBT 3 Tr /F1 18 Tf 72 ${y} Td (${word}) Tj ET\n`;
      if (edit === 'speck') ops += `0 g ${72 + W('SPEC') + 5} ${y + 5} 1.2 1.2 re f\n`; // a speck inside the K's box
    }
    return L;
  });
  p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(ops)));
  const src = TMP + 'p153_rule.pdf';
  writeFileSync(src, await d.save());

  const t = await launch(src);
  await t.eval(async ([lines, widths]) => {
    const { workRegion } = await import('./js/render.js');
    const pg = window.__ls.doc.pages[0], s = pg.workScale;
    const layer = async (x, y, w, h, paint) => {
      const c = document.createElement('canvas');
      c.width = Math.round(w * s);
      c.height = Math.round(h * s);
      const g = c.getContext('2d');
      await paint(g, c, { x, y, w, h });
      return { kind: 'patch', id: Math.random(), x, y, w: c.width / s, h: c.height / s, canvas: c };
    };
    const fill = (color) => (g, c) => ((g.fillStyle = color), g.fillRect(0, 0, c.width, c.height));
    const pixels = async (r) => (await workRegion(pg, { x: Math.round(r.x * s), y: Math.round(r.y * s), w: Math.round(r.w * s), h: Math.round(r.h * s) })).getContext('2d').getImageData(0, 0, Math.round(r.w * s), Math.round(r.h * s));
    const out = [];
    for (const L of lines) {
      const w = widths[L.word] ?? 150, x = 68, y = L.top - 17, h = 24; // the word's box, with a margin
      const box = [x, y, w + 8, h];
      const e = L.edit;
      if (['white', 'paper', 'gray', 'blue', 'dark', 'black'].includes(e)) out.push(await layer(...box, fill({ white: '#ffffff', paper: '#f6f2e8', gray: '#888888', blue: '#3355cc', dark: '#333333', black: '#000000' }[e])));
      else if (e === 'texture') out.push(await layer(...box, (g, c) => { const im = g.createImageData(c.width, c.height); let v = 9; for (let i = 0; i < im.data.length; i += 4) { v = (v * 1664525 + 1013904223) >>> 0; const q = 222 + (v >>> 27); im.data.set([q, q, q - 3, 255], i); } g.putImageData(im, 0, 0); }));
      else if (e === 'wand') out.push(await layer(...box, async (g, c, r) => {
        // paper exactly where the ink is (grown a pixel), soft-edged, nothing elsewhere
        const im = await pixels(r);
        const o = g.createImageData(c.width, c.height);
        for (let yy = 0; yy < c.height; yy++) for (let xx = 0; xx < c.width; xx++) {
          let dark = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const X = xx + dx, Y = yy + dy;
            if (X >= 0 && Y >= 0 && X < c.width && Y < c.height) dark = Math.max(dark, 255 - im.data[(Y * c.width + X) * 4]);
          }
          o.data.set([255, 255, 255, Math.min(255, dark * 2)], (yy * c.width + xx) * 4);
        }
        g.putImageData(o, 0, 0);
      }));
      else if (e === 'half') out.push(await layer(x, y, widths.HALF + 4, h, fill('#ffffff')));
      else if (e === 'above') out.push(await layer(x - 4, L.top - 0.718 * 18 - 1 - 3, w + 16, 3, fill('#000000'))); // ends 1 pt above the caps, inside the font's box
      else if (e === 'tight') out.push(await layer(71, L.top - 13.5, widths.FIRST + 2, 14.5, fill('#ffffff'))); // inside the font's box
      else if (e === 'same') out.push(await layer(...box, async (g, c, r) => g.putImageData(await pixels(r), 0, 0)));
      else if (e === 'tint') out.push(await layer(72 + widths['TINTKEEP '] - 1, y, widths.TINTGONE + 3, h, fill('#ffffff')));
      else if (e === 'speck') out.push(await layer(72 + widths.SPEC + 4.4, L.top - 7, 2.4, 2.4, fill('#ffffff')));
    }
    pg.layers = [...pg.layers, ...out];
    window.__ls.features.refresh(pg);
  }, [lines, Object.fromEntries(['WHITEOVER', 'PAPEROVER', 'GRAYOVER', 'BLUEOVER', 'DARKOVER', 'TEXTUREOVER', 'BLACKBAR', 'WANDERASE', 'HALFCOVER', 'HALF', 'NEIGHBOR', 'FIRST', 'PUTBACK', 'TINTKEEP ', 'TINTGONE', 'SPEC', 'SPECKWORD'].map((w) => [w, W(w)]))]);
  await t.idle();
  const out = OUT + 'p153_rule.pdf';
  await t.save(out);
  qpdfCheck(out);
  // what each line's text objects say, through pdf.js (Poppler drops a
  // character drawn over the same one, so it can't count the copies)
  const items = await t.eval(async (b64) => {
    const { openPdf } = await import('./js/pdfengine.js');
    const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    return (await (await pdf.getPage(1)).getTextContent()).items.filter((i) => i.str.trim()).map((i) => ({ s: i.str, y: i.transform[5] }));
  }, (await import('node:fs')).readFileSync(out).toString('base64'));
  const sorted = (s) => [...s.replace(/\s/g, '')].sort().join('');
  for (const L of lines) {
    const got = items.filter((i) => Math.abs(i.y - L.y) < 3).map((i) => i.s);
    const have = sorted(got.join(''));
    const want = { gone: '', stays: L.word + L.word, half: 'COVERCOVER', first: 'SECOND', tint: 'TINTKEEPTINTKEEP' }[CASES.find((c) => c[1] === L.word)[3]];
    rows.push(`${have === sorted(want) ? 'ok  ' : 'FAIL'} printed + OCR copy | ${L.name}: ${JSON.stringify(got)}`);
  }
  await t.close();
}

// pdf.js's text of saved file `out`, page n (1-based): [str, x, y] per item
const items = (t, out, pages) => t.eval(async ([b64, pages]) => {
  const { openPdf } = await import('./js/pdfengine.js');
  const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
  return Promise.all(pages.map(async (n) => (await (await pdf.getPage(n)).getTextContent()).items.filter((i) => i.str.trim()).map((i) => [i.str, i.transform[4], i.transform[5]])));
}, [readFileSync(out).toString('base64'), pages]);

// The review's specimens, each edited the same way on four pages: printed
// text, a scan of it with an invisible OCR layer, that in a form drawn once,
// and in a form drawn twice (only the first use edited: the second keeps
// every word).
const SH = 720, SX = 18;
const SPECIMENS = [
  { key: '48 pt bold WI, the I covered', text: 'WI', font: 'B', size: 48, y: 650, patch: 'last', keep: 'W' },
  { key: 'tight 26 pt bold WWI, the I covered', text: 'WWI', font: 'B', size: 26, y: 590, patch: 'last', tc: -1.5, keep: 'WW' },
  { key: 'light gray text erased', text: 'PALE', gray: 0.94, y: 540, patch: 'tight', keep: '' },
  { key: '6 pt SMALL, the second half covered', text: 'SMALL', size: 6, y: 505, patch: 'secondhalf', keep: 'SM' },
  { key: 'text on a tinted box erased with its tint', text: 'TINT', gray: 0.54, bg: 0.6, y: 470, patch: 'tight', keep: '' },
  { key: 'word replaced by the stripe pattern around it', text: 'CHECK', bg: 0.7, y: 430, patch: 'pattern', keep: '' },
  { key: 'underlined word erased, the rule kept', text: 'LINED', y: 380, patch: 'tight', rule: true, keep: '' },
  { key: 'word under two patches that together cover it', text: 'DOUBLE', y: 337, patch: 'two', keep: '' },
  { key: 'dark patch just above a word', text: 'NEAR', y: 294, patch: 'above', keep: 'NEAR' },
  { key: 'speck erased inside a letter', text: 'SPECK', y: 250, patch: 'speck', keep: 'SPECK' },
  { key: 'second half of a word covered', text: 'HALFWORD', y: 202, patch: 'secondhalf', keep: 'HALF' },
  { key: 'blue fill', text: 'COLOR', y: 154, patch: 'color', keep: '' },
  { key: 'textured fill', text: 'TEXTURE', y: 108, patch: 'texture', keep: '' },
  { key: 'OCR text over blank paper, second half covered', text: 'BLANK', y: 57, patch: 'secondhalf', blank: true, keep: 'BL' },
];
async function specimens({ launch, OUT }, rows, LIST = SPECIMENS, tag = 'specimens') {
  const d = await PDFDocument.create();
  const F = await d.embedFont(StandardFonts.Helvetica), B = await d.embedFont(StandardFonts.HelveticaBold);
  const fonts = { F, B };
  const spec = (ocr) => LIST.map((a) => {
    const sz = a.size || 20, f = a.font || 'F', g = a.gray || 0;
    const cap = a.patch === 'last' ? 'I' : a.patch === 'secondhalf' || a.patch === 'lasso' ? a.text.slice(Math.floor(a.text.length / 2)) : '';
    const adv = (str) => fonts[f].widthOfTextAtSize(str, sz) + (a.tc || 0) * str.length;
    const word = `q ${g} g BT /${f} ${sz} Tf ${a.tc || 0} Tc ${ocr || a.blank ? 3 : 0} Tr ${SX} ${a.y} Td (${a.text}) Tj ET Q\n`;
    let bg = '';
    const word2 = [];
    if (a.bg) bg += `${a.bg} g ${SX - 4} ${a.y - 4} 174 ${sz + 7} re f\n`;
    if (a.patch === 'pattern' || a.pattern === 'stripes') for (let i = SX - 4; i < SX + 170; i += a.stripeP || 4) bg += `0.91 g ${i + (a.stripeW ? 0 : 1)} ${a.y - 4} ${a.stripeW || 1} ${sz + 7} re f\n`;
    // (a halftone-shaded row: dots every 3 pt, 6 pt of it above and below the word)
    if (a.pattern === 'dots') for (let yy = a.y - 6; yy < a.y + sz + 6; yy += 3) for (let xx = SX - 4; xx < SX + 170; xx += 3) bg += `0.5 g ${xx} ${yy} 1 1 re f\n`;
    if (a.rule) bg += `0 g ${SX - 4} ${a.y - 2} 174 3 re f\n`;
    // (a table cell: thin rules 1.5 pt above the capitals and below the baseline)
    if (a.cell) bg += `0 g ${SX - 4} ${a.y + sz * 0.72 + 1.5} 174 0.5 re f ${SX - 4} ${a.y - 2} 174 0.5 re f\n`;
    // (a rule the mark touches: along the baseline, or upright right after the word)
    if (a.hrule) bg += `0 g ${SX - 4} ${a.y - 1.2} 174 1.2 re f\n`;
    if (a.vrule) bg += `0 g ${SX + adv(a.text)} ${a.y - 30} 1.2 ${sz + 60} re f\n`;
    // (diagonal stripes at 45°, every a.diag pt; dots in rows offset by half a pitch)
    if (a.pattern === 'diag') bg += `q ${SX - 4} ${a.y - 6} 174 ${sz + 12} re W n 0.55 G 1.5 w ${Array.from({ length: Math.ceil((174 + sz + 12) / a.diag) + 1 }, (_, k) => `${SX - 4 - sz - 12 + k * a.diag} ${a.y - 6} m ${SX - 4 + k * a.diag} ${a.y + sz + 6} l S`).join(' ')} Q\n`;
    if (a.pattern === 'dots2') for (let yy = a.y - 6, r = 0; yy < a.y + sz + 6; yy += 3, r++) for (let xx = SX - 4 + (r % 2) * 1.5; xx < SX + 170; xx += 3) bg += `0.5 g ${xx} ${yy} 1 1 re f\n`;
    // (lines just above and below, closer than the font size)
    for (const [k, w] of (a.neighbors || []).entries()) word2.push(`q 0 g BT /${f} ${sz} Tf ${ocr ? 3 : 0} Tr ${SX} ${a.y + (k ? -1 : 1) * a.leading} Td (${w}) Tj ET Q\n`);
    return { ...a, sz, paint: (ocr ? word : bg + word) + word2.join(''), edge: SX + adv(a.text.slice(0, a.text.length - cap.length)), width: adv(a.text) };
  });
  const res = (xo = {}) => d.context.obj({ Font: { F: F.ref, B: B.ref }, XObject: xo });
  const page = (content, xo) => {
    const p = d.addPage([520, SH]);
    p.node.set(PDFName.of('Resources'), res(xo));
    p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(content)));
  };
  const rowsSpec = spec(false);
  const vector = rowsSpec.filter((a) => !a.blank).map((a) => a.paint).join('');
  page(vector);
  // the scan: the printed specimens at 288 dpi
  const r = await PDFDocument.create();
  const rF = await r.embedFont(StandardFonts.Helvetica), rB = await r.embedFont(StandardFonts.HelveticaBold);
  const rp = r.addPage([240, SH]);
  rp.node.set(PDFName.of('Resources'), r.context.obj({ Font: { F: rF.ref, B: rB.ref } }));
  rp.node.set(PDFName.of('Contents'), r.context.register(r.context.flateStream(vector)));
  writeFileSync(TMP + 'p153_scan.pdf', await r.save());
  const png = gsRender(TMP + 'p153_scan.pdf', 1, 288, TMP + 'p153_scan.png');
  const img = await d.embedPng(readFileSync(png));
  const ocr = spec(true).map((a) => a.paint).join('');
  const paintImage = `q 240 0 0 ${SH} 0 0 cm /Im Do Q\n`;
  page(paintImage + ocr, { Im: img.ref });
  const form = d.context.register(d.context.flateStream(paintImage + ocr, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 240, SH], Resources: res({ Im: img.ref }) }));
  page('/Scan Do\n', { Scan: form });
  page('/Scan Do\nq 1 0 0 1 245 0 cm /Scan Do Q\n', { Scan: form });
  const src = TMP + `p153_${tag}.pdf`;
  writeFileSync(src, await d.save());

  const t = await launch(src);
  for (let i = 0; i < 4; i++) {
    for (const a of rowsSpec) {
      if (a.blank && i === 0) continue;
      const y = SH - a.y, x = SX - 2, w = a.width + 4, h = a.sz + 5, top = y - a.sz - 2;
      const patch = (r, c) => addPatches(t, i, [r], c);
      if (a.patch === 'last' || a.patch === 'secondhalf') await patch({ x: a.edge + (a.patch === 'last' ? 0 : 0.2), y: top, w: SX + w - a.edge, h });
      else if (a.patch === 'above') await patch({ x, y: y - a.sz * 0.718 - 5, w, h: 4 }, '#111111');
      else if (a.patch === 'speck') await patch({ x: SX + 8, y: y - 10, w: 1.5, h: 1.5 });
      // (an underlined word: down to the rule's upper edge, the rule left whole)
      else if (a.patch === 'tight') await patch({ x, y: y - a.sz * 0.75 - 0.5, w, h: a.sz * 0.75 - (a.rule ? 0.5 : -1.8) }, a.bg ? '#999999' : '#ffffff');
      else if (a.patch === 'two') await patch({ x, y: top, w: w * 0.53, h }), await patch({ x: x + w * 0.48, y: top, w: w * 0.52, h });
      else if (a.patch === 'texture' || a.patch === 'pattern') {
        await t.eval(([i, r, a]) => {
          const p = window.__ls.doc.pages[i], c = document.createElement('canvas');
          c.width = Math.round(r.w * 4);
          c.height = Math.round(r.h * 4);
          const g = c.getContext('2d');
          g.fillStyle = a.patch === 'pattern' ? '#b3b3b3' : '#ddddda';
          g.fillRect(0, 0, c.width, c.height);
          g.fillStyle = a.patch === 'pattern' ? '#e8e8e8' : '#b3b3b1';
          if (a.patch === 'pattern') for (let px = 18 - 3; px < 18 + a.width + 4; px += 4) g.fillRect((px - r.x) * 4, 0, 4, c.height);
          else for (let yy = 0; yy < c.height; yy += 4) for (let xx = (yy * 7) % 13; xx < c.width; xx += 13) g.fillRect(xx, yy, 3, 2);
          p.layers = [...p.layers, { kind: 'patch', id: Math.random(), ...r, canvas: c }];
        }, [i, { x, y: a.patch === 'pattern' ? y - a.sz * 0.76 : top, w, h: a.patch === 'pattern' ? a.sz * 0.76 + 1 : h }, a]);
      } else if (a.patch === 'fill') await patch({ x, y: top, w, h }, a.color);
      else if (a.patch === 'stacked') await patch({ x, y: top, w, h }, 'rgba(255,255,255,0.4)'), await patch({ x, y: top, w, h }, 'rgba(255,255,255,0.4)');
      else if (a.patch === 'none') {}
      else if (a.patch === 'brush' || a.patch === 'lasso') {
        // white, opaque inside, fading to nothing over 3 px (brush: around
        // the whole word; lasso: over its first half, the fade at that edge)
        await t.eval(([i, r, kind, edge]) => {
          const p = window.__ls.doc.pages[i], s = 4, c = document.createElement('canvas');
          c.width = Math.round(r.w * s);
          c.height = Math.round(r.h * s);
          const g = c.getContext('2d'), im = g.createImageData(c.width, c.height), F = 12; // (3 px at 4 px/pt: 12 canvas px)
          const ex = Math.round((edge - r.x) * s);
          for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
            const dIn = kind === 'brush' ? Math.min(x, y, c.width - 1 - x, c.height - 1 - y) : Math.min(ex - x, y, c.height - 1 - y);
            const a = dIn >= F ? 255 : dIn < 0 ? 0 : Math.round((255 * (dIn + 1)) / (F + 1));
            im.data.set([255, 255, 255, a], (y * c.width + x) * 4);
          }
          g.putImageData(im, 0, 0);
          p.layers = [...p.layers, { kind: 'patch', id: Math.random(), ...r, canvas: c }];
        }, [i, a.patch === 'brush' ? { x: x - 3, y: top - 3, w: w + 6, h: h + 6 } : { x: x - 3, y: top - 3, w: a.edge - x + 6, h: h + 6 }, a.patch, a.edge + 3]);
      } else if (a.patch === 'inkexact') {
        // (the reviewer's patch: opaque exactly where the page is darker than
        // the blank stripes further along the row, in their colours, at 4 px/pt)
        const P = a.stripeP || 4, off = a.refY ? [0, -a.refY] : [P * Math.ceil((a.width + 8) / P), 0];
        await t.eval(async ([i, R, off]) => {
          const { renderRegion } = await import('./js/pdfengine.js');
          const p = window.__ls.doc.pages[i], s = 4;
          const c = await renderRegion(p.pdfPage, { scale: s, rect: R });
          const g = c.getContext('2d'), old = g.getImageData(0, 0, c.width, c.height);
          const blank = (await renderRegion(p.pdfPage, { scale: s, rect: { ...R, x: R.x + off[0], y: R.y + off[1] } })).getContext('2d').getImageData(0, 0, c.width, c.height);
          const edit = g.createImageData(c.width, c.height);
          for (let k = 0; k < edit.data.length; k += 4) {
            edit.data.set(blank.data.subarray(k, k + 4), k);
            edit.data[k + 3] = blank.data[k] - old.data[k] > 1 ? 255 : 0;
          }
          g.putImageData(edit, 0, 0);
          p.layers = [...p.layers, { ...R, kind: 'patch', id: Math.random(), canvas: c }];
        }, [i, { x: SX - 3, y: Math.round(top), w: Math.ceil(a.width + 6), h: Math.round(a.sz + 6) }, off]);
      } else if (a.patch === 'inkonly') {
        // only the word's ink, replaced by the page's own paper pattern at the
        // same phase, sampled above the word (stripes: the same column; dots:
        // a whole number of 3 pt periods up)
        await t.eval(async ([i, r, pattern, padTop]) => {
          const { workRegion } = await import('./js/render.js');
          const p = window.__ls.doc.pages[i], s = p.workScale;
          const box = { x: Math.round(r.x * s), y: Math.round((r.y - padTop) * s), w: Math.round(r.w * s), h: Math.round((r.h + padTop) * s) };
          const src = (await workRegion(p, box)).getContext('2d').getImageData(0, 0, box.w, box.h).data;
          const off = Math.round(padTop * s), period = 3 * s, H = box.h - off;
          const c = document.createElement('canvas');
          c.width = box.w;
          c.height = H;
          const g = c.getContext('2d'), im = g.createImageData(box.w, H);
          const dark = (X, Y) => X >= 0 && X < box.w && Y >= 0 && Y < box.h && src[(Y * box.w + X) * 4] < 100;
          for (let Y = 0; Y < H; Y++) for (let X = 0; X < box.w; X++) {
            let on = false;
            for (let dy = -1; dy <= 1 && !on; dy++) for (let dx = -1; dx <= 1; dx++) if (dark(X + dx, Y + off + dy)) on = true;
            if (!on) continue;
            if (!pattern || pattern === 'plain') { im.data.set([255, 255, 255, 255], (Y * box.w + X) * 4); continue; }
            // a row above the word, at the same phase (diagonal: along the stripe)
            let sy = pattern === 'stripes' ? Math.round(1 * s) : Y + off, sx = X;
            if (pattern === 'dots') while (sy >= off - 1) sy -= period;
            if (pattern === 'dots2') while (sy >= off - 1) sy -= 2 * period;
            if (pattern === 'diag') while (sy >= off - 1) sy--, sx--;
            sy = Math.max(0, Math.round(sy));
            const k = (sy * box.w + Math.max(0, sx)) * 4;
            im.data.set([src[k], src[k + 1], src[k + 2], 255], (Y * box.w + X) * 4);
          }
          g.putImageData(im, 0, 0);
          // (at the scan's own resolution, as the app makes its patches there)
          const { atSourceScale } = await import('./js/render.js');
          p.layers = [...p.layers, atSourceScale(p, { kind: 'patch', id: Math.random(), x: box.x / s, y: (box.y + off) / s, w: box.w / s, h: H / s, canvas: c })];
        }, [i, { x, y: y - a.sz * 0.8, w, h: a.sz * 0.8 + 1.5 }, a.pattern, a.pattern === 'dots' || a.pattern === 'dots2' || a.pattern === 'diag' ? 5.5 : a.pattern === 'plain' ? 0 : 2.5]);
      } else await patch({ x, y: top, w, h }, '#2255aa');
    }
  }
  await t.idle();
  const screens = [];
  for (let i = 0; i < 4; i++) screens.push(await appRender(t, i, 2, `${TMP}p153_${tag}_screen${i}.png`));
  const out = OUT + `p153_${tag}.pdf`;
  await t.eval((p) => window.__ls.writeDoc(p), out);
  qpdfCheck(out);
  const text = await items(t, out, [1, 2, 3, 4]);
  const kinds = ['printed', 'scan + OCR', 'OCR in a form', 'OCR in a reused form, edited use'];
  for (const a of rowsSpec) for (let i = 0; i < 4; i++) {
    if (a.blank && i === 0) continue;
    const line = text[i].filter((j) => Math.abs(j[2] - a.y) < 2);
    const got = line.filter((j) => j[1] < 240).map((j) => j[0]).join('').replace(/\s/g, '');
    const other = line.filter((j) => j[1] >= 240).map((j) => j[0]).join('').replace(/\s/g, '');
    // (the lines next to it stay whole)
    const near = (a.neighbors || []).map((w, k) => text[i].filter((j) => Math.abs(j[2] - (a.y + (k ? -1 : 1) * a.leading)) < 1 && j[1] < 240).map((j) => j[0]).join('').replace(/\s/g, '') === w);
    const ok = got === a.keep && (i < 3 || other === a.text) && near.every(Boolean);
    rows.push(`${ok ? 'ok  ' : 'FAIL'} ${kinds[i]} | ${a.key}: kept ${JSON.stringify(got)}${i === 3 ? ', other use ' + JSON.stringify(other) : ''} (want ${JSON.stringify(a.keep)})${near.length ? ', lines next to it ' + (near.every(Boolean) ? 'whole' : 'damaged') : ''}`);
  }
  // rows marked poppler (plain paper): where the word was, Poppler (288 dpi)
  // shows blank paper, not one pixel more than 24 levels off white (scan
  // layouts; on striped paper Poppler draws the stripes under an erase half
  // a pixel off, a known limit)
  for (const a of rowsSpec.filter((r) => r.poppler)) for (let i = 1; i < 4; i++) {
    const png = TMP + `p153_${tag}_pop${i}`;
    execFileSync('pdftoppm', ['-r', '288', '-f', String(i + 1), '-l', String(i + 1), '-png', '-singlefile', out, png]);
    const r = JSON.parse(py(`import json
from PIL import Image
im=Image.open('${png}.png').convert('L'); k=im.width/520
box=[round(${SX - 2}*k),round(${SH - a.y - a.sz * 0.72}*k),round(${SX + a.width + 2}*k),round(${SH - a.y}*k)]
d=[255-x for x in im.crop(box).get_flattened_data()]
print(json.dumps([sum(1 for v in d if v>24),len(d),max(d)]))`).toString());
    rows.push(`${r[0] === 0 ? 'ok  ' : 'FAIL'} ${kinds[i]}, Poppler | ${a.key}: ${r[0]} of ${r[1]} pixels more than 24 off white (max ${r[2]})`);
  }
  // rows marked flat: the same after a flattened export (scan layouts)
  if (rowsSpec.some((a) => a.flat)) {
    const flatOut = OUT + `p153_${tag}_flat.pdf`;
    await t.save(flatOut, true);
    const ft = await items(t, flatOut, [2, 3, 4]);
    for (const a of rowsSpec.filter((r) => r.flat)) for (let i = 1; i < 4; i++) {
      const line = ft[i - 1].filter((j) => Math.abs(j[2] - a.y) < 2);
      const got = line.filter((j) => j[1] < 240).map((j) => j[0]).join('').replace(/\s/g, '');
      const other = line.filter((j) => j[1] >= 240).map((j) => j[0]).join('').replace(/\s/g, '');
      const ok = got === a.keep && (i < 3 || other === a.text);
      rows.push(`${ok ? 'ok  ' : 'FAIL'} ${kinds[i]}, flattened | ${a.key}: kept ${JSON.stringify(got)}${i === 3 ? ', other use ' + JSON.stringify(other) : ''} (want ${JSON.stringify(a.keep)})`);
    }
  }
  // what shows is what the screen showed (the underline's rule included),
  // rendered by pdf.js as the screen is (Ghostscript draws 1 pt stripes and
  // dots a little differently)
  await t.close();
  const v = await launch(out);
  for (let i = 0; i < 4; i++) {
    const [moved] = diffShare(screens[i], await appRender(v, i, 2, `${TMP}p153_${tag}_saved${i}.png`), 48);
    rows.push(`${moved < 0.002 ? 'ok  ' : 'FAIL'} ${kinds[i]} | saved page looks like the screen (${tag}): ${(moved * 100).toFixed(3)}% differs`);
  }
  await v.close();
  // rows marked ruleCheck: the rule under the erased word as it was, in
  // Ghostscript (against the untouched source) and pdf.js (against the screen)
  const crop = (f, a) => JSON.parse(py(`import json
from PIL import Image
im=Image.open(${JSON.stringify(f)}).convert('L')
print(json.dumps(list(im.crop((${2 * (SX - 4)},${2 * (SH - a.y - 1)},${2 * (SX + 120)},${2 * (SH - a.y + 2)})).get_flattened_data())))`).toString());
  const far = (x, y) => Math.max(...x.map((v, k) => Math.abs(v - y[k])));
  for (const a of rowsSpec.filter((r) => r.ruleCheck)) for (let i = 0; i < 4; i++) {
    const gs = far(crop(gsRender(src, i + 1, 144, `${TMP}p153_${tag}_rs${i}.png`), a), crop(gsRender(out, i + 1, 144, `${TMP}p153_${tag}_ro${i}.png`), a));
    const pj = far(crop(screens[i], a), crop(`${TMP}p153_${tag}_saved${i}.png`, a));
    rows.push(`${gs <= 8 && pj <= 8 ? 'ok  ' : 'FAIL'} ${kinds[i]} | ${a.key}: the rule's pixels off by ${gs} (Ghostscript), ${pj} (pdf.js)`);
  }
}

// Translucent fills, soft edges and patterned paper (round 5)
const SPECIMENS2 = [
  { key: '40% yellow fill over a word', text: 'HILITE', y: 650, patch: 'fill', color: 'rgba(255,255,0,0.4)', keep: 'HILITE' },
  { key: '40% green fill over a word', text: 'GREENED', y: 610, patch: 'fill', color: 'rgba(0,200,0,0.4)', keep: 'GREENED' },
  { key: '40% pink fill over a word', text: 'PINKED', y: 570, patch: 'fill', color: 'rgba(255,100,180,0.4)', keep: 'PINKED' },
  { key: 'two stacked 40% white fills (64%)', text: 'STACKED', y: 530, patch: 'stacked', keep: '' },
  { key: 'soft-edged brush erase', text: 'BRUSHED', y: 490, patch: 'brush', keep: '' },
  { key: 'feathered lasso fill over the first half', text: 'FEATHERED', y: 450, patch: 'lasso', keep: 'HERED' },
  { key: 'ink-only erase on striped paper (2 pt stripes every 4 pt)', text: 'CHECK', y: 400, pattern: 'stripes', stripeW: 2, bg: 0.7, patch: 'inkonly', keep: '' },
  { key: 'stripes, nothing erased', text: 'STRIPED', y: 350, pattern: 'stripes', stripeW: 2, bg: 0.7, patch: 'none', keep: 'STRIPED' },
  { key: 'ink-only erase on a halftone-shaded row', text: 'SHADED', y: 290, pattern: 'dots', patch: 'inkonly', keep: '' },
  { key: 'dark patch 1 pt above a word on a halftone row', text: 'DOTTED', y: 230, pattern: 'dots', patch: 'above', keep: 'DOTTED' },
];
const specimens2 = (ctx, rows) => specimens(ctx, rows, SPECIMENS2, 'specimens2');
// thin and wide letters on two stripe geometries, and halftone, erased ink
// only (round 6); also checked after a flattened export
const SPECIMENS3 = [
  { key: 'ILLICIT on 2 pt stripes every 4 pt, ink-only erase', text: 'ILLICIT', y: 650, pattern: 'stripes', stripeW: 2, bg: 0.7, patch: 'inkonly', keep: '', flat: true },
  { key: 'WIDE on 2 pt stripes every 4 pt, ink-only erase', text: 'WIDE', y: 600, pattern: 'stripes', stripeW: 2, bg: 0.7, patch: 'inkonly', keep: '', flat: true },
  { key: 'ILLICIT on 4 pt stripes every 9 pt, ink-only erase', text: 'ILLICIT', y: 550, pattern: 'stripes', stripeW: 4, stripeP: 9, bg: 0.7, patch: 'inkonly', keep: '', flat: true },
  { key: 'WIDE on 4 pt stripes every 9 pt, ink-only erase', text: 'WIDE', y: 500, pattern: 'stripes', stripeW: 4, stripeP: 9, bg: 0.7, patch: 'inkonly', keep: '', flat: true },
  { key: 'ILLICIT on 4 pt stripes every 9 pt, nothing erased', text: 'ILLICIT', y: 450, pattern: 'stripes', stripeW: 4, stripeP: 9, bg: 0.7, patch: 'none', keep: 'ILLICIT', flat: true },
  { key: 'MIDSTRIPE, exactly its darkened pixels replaced (2 pt stripes every 4 pt)', text: 'MIDSTRIPE', y: 270, pattern: 'stripes', stripeW: 2, bg: 0.7, patch: 'inkexact', keep: '' },
  { key: 'WIDEST, exactly its darkened pixels replaced (4 pt stripes every 9 pt)', text: 'WIDEST', y: 210, pattern: 'stripes', stripeW: 4, stripeP: 9, bg: 0.7, patch: 'inkexact', keep: '' },
  { key: 'halftone row, ink-only erase', text: 'SHADED', y: 390, pattern: 'dots', patch: 'inkonly', keep: '', flat: true },
  { key: 'halftone row, nothing erased', text: 'TONED', y: 330, pattern: 'dots', patch: 'none', keep: 'TONED', flat: true },
];
const specimens3 = (ctx, rows) => specimens(ctx, rows, SPECIMENS3, 'specimens3');
// ordinary black-on-white pages, where nothing may get worse (round 7): close
// lines, the page's edges, a table cell; and patterns no model predicts
const SPECIMENS4 = [
  { key: '9 pt line between lines 8 pt away, ink-only erase', poppler: 'plain', text: 'TIGHTNINE', size: 9, leading: 8, neighbors: ['UPPERNINE', 'LOWERNINE'], y: 640, pattern: 'plain', patch: 'inkonly', keep: '', flat: true },
  { key: '12 pt line between lines 11 pt away, ink-only erase', poppler: 'plain', text: 'TIGHTTWELVE', size: 12, leading: 11, neighbors: ['UPPERTWELVE', 'LOWERTWELVE'], y: 590, pattern: 'plain', patch: 'inkonly', keep: '', flat: true },
  { key: '16 pt line between lines 15 pt away, ink-only erase', poppler: 'plain', text: 'CLOSELINES', size: 16, leading: 15, neighbors: ['UPPERSIXTEEN', 'LOWERSIXTEEN'], y: 520, pattern: 'plain', patch: 'inkonly', keep: '', flat: true },
  { key: 'word in a table cell, rules 1.5 pt away, ink-only erase', poppler: 'plain', text: 'CELLWORD', cell: true, y: 450, pattern: 'plain', patch: 'inkonly', keep: '', flat: true },
  { key: 'word at the top of the page, ink-only erase', poppler: 'plain', text: 'TOPWORD', y: 700, pattern: 'plain', patch: 'inkonly', keep: '', flat: true },
  { key: 'word at the bottom of the page, ink-only erase', poppler: 'plain', text: 'BOTTOMWORD', y: 4, pattern: 'plain', patch: 'inkonly', keep: '', flat: true },
  { key: 'word on a rule, its ink erased (the rule left whole)', text: 'RULED', y: 160, rule: true, patch: 'inkexact', keep: '', flat: true, ruleCheck: true },
  { key: 'diagonal stripes every 6 pt, ink-only erase', text: 'ERASE', y: 390, pattern: 'diag', diag: 6, patch: 'inkonly', keep: '', flat: true },
  { key: 'diagonal stripes every 12 pt, ink-only erase', text: 'ERASED', y: 330, pattern: 'diag', diag: 12, patch: 'inkonly', keep: '', flat: true },
  { key: 'halftone in offset rows, ink-only erase', text: 'HALFTONE', y: 270, pattern: 'dots2', patch: 'inkonly', keep: '', flat: true },
  { key: 'diagonal stripes every 6 pt, nothing erased', text: 'KEEPDIAG', y: 210, pattern: 'diag', diag: 6, patch: 'none', keep: 'KEEPDIAG', flat: true },
];
const specimens4 = (ctx, rows) => specimens(ctx, rows, SPECIMENS4, 'specimens4');
// punctuation touching a rule, erased with its word (only what differs from
// the rule there) or left alone (round 8)
const MARKROWS = [['.', 'period'], [',', 'comma'], ['-', 'hyphen'], ["'", 'apostrophe']];
const SPECIMENS5 = MARKROWS.flatMap(([m, name], k) => [
  { key: `${name} on a rule along the baseline, erased with its word`, text: `No${m}`, size: 14, hrule: true, y: 690 - k * 168, patch: 'inkexact', keep: '', flat: true },
  { key: `${name} on a rule along the baseline, left alone`, text: `No${m}`, size: 14, hrule: true, y: 648 - k * 168, patch: 'none', keep: `No${m}`, flat: true },
  { key: `${name} against an upright rule, erased with its word`, text: `No${m}`, size: 14, vrule: true, refY: 21, y: 606 - k * 168, patch: 'inkexact', keep: '', flat: true },
  { key: `${name} against an upright rule, left alone`, text: `No${m}`, size: 14, vrule: true, y: 564 - k * 168, patch: 'none', keep: `No${m}`, flat: true },
]);
const specimens5 = (ctx, rows) => specimens(ctx, rows, SPECIMENS5, 'specimens5');

// A scanned word at five ink levels with an OCR copy, a black patch just
// above it: the word stays whole (the patch's pixels never touch its ink).
async function neighbor({ launch, OUT }, rows) {
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica);
  const levels = [110, 130, 150, 170, 190];
  py(`from PIL import Image, ImageDraw, ImageFont
for i,g in enumerate([110,130,150,170,190]):
  p=Image.new('RGB',(400,300),'white'); d=ImageDraw.Draw(p)
  f=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf',32)
  d.text((60,90),'NEIGHBOR',font=f,fill=(g,g,g),anchor='ls'); d.text((60,175),'INVISIBLE',font=f,fill='black',anchor='ls')
  p.save('${TMP}p153_tone'+str(i)+'.png')`);
  for (let i = 0; i < 5; i++) {
    const img = await d.embedPng(readFileSync(`${TMP}p153_tone${i}.png`));
    const p = d.addPage([400, 300]);
    p.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F: font.ref }, XObject: { I: img.ref } }));
    p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream('q 400 0 0 300 0 0 cm /I Do Q\nBT 3 Tr /F 32 Tf 60 210 Td (NEIGHBOR) Tj ET\nBT 3 Tr /F 32 Tf 60 125 Td (INVISIBLE) Tj ET')));
  }
  const src = TMP + 'p153_neighbor.pdf';
  writeFileSync(src, await d.save());
  const t = await launch(src);
  for (let i = 0; i < 5; i++) await addPatches(t, i, [{ x: 45, y: 54, w: 200, h: 12 }], '#000000');
  const out = OUT + 'p153_neighbor.pdf';
  await t.eval((p) => window.__ls.writeDoc(p), out);
  const text = await items(t, out, [1, 2, 3, 4, 5]);
  for (let i = 0; i < 5; i++) {
    const words = text[i].map((j) => j[0].trim());
    const ok = JSON.stringify(words) === '["NEIGHBOR","INVISIBLE"]';
    rows.push(`${ok ? 'ok  ' : 'FAIL'} scan + OCR | black patch just above a word, ink level ${levels[i]}: ${JSON.stringify(words)}`);
  }
  await t.close();
}

// Á whose letter is under an erase and whose accent still shows above it: it stays
async function accent({ launch, OUT }, rows) {
  const t = await launch('test/fixtures/struct_accent.pdf');
  await addPatches(t, 0, [{ x: 38, y: 171, w: 40, h: 40 }]);
  const out = OUT + 'p153_accent.pdf';
  await t.save(out);
  const got = (await items(t, out, [1]))[0].map((j) => j[0]).join('');
  rows.push(`${/\u00c1/.test(got) ? 'ok  ' : 'FAIL'} printed | letter under an erase, its accent above it: ${JSON.stringify(got)}`);
  await t.close();
}

// typed text in a flattened export, images over some letters
async function typed({ launch, OUT }, rows) {
  const t = await launch('test/fixtures/word_letter.pdf');
  const cases = [['WI', 48, true, 0, 'W'], ['WWI', 26, true, -1.5, 'WW'], ['SMALL', 6, false, 0, 'SM']];
  const baselines = await t.eval(async (cases) => {
    const pg = window.__ls.doc.pages[0];
    const at = [];
    const { familyStyle } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { layoutText, runWidth, withBox } = await import('./js/render.js');
    pg.objects = [];
    cases.forEach(([text, size, bold, spacing, keep], k) => {
      const st = { ...familyStyle('Helvetica', bold), size, spacing, color: '#000' };
      const placed = withBox({ ...newTextObject(330, 560 + k * 70, st), lines: [{ dx: 0, runs: [{ text, style: st }] }] });
      pg.objects = [...pg.objects, placed];
      const line = layoutText(placed).lines[0], r = line.runs[0];
      const edge = line.x + r.x + runWidth({ ...r, text: keep });
      const c = document.createElement('canvas');
      c.width = 200;
      c.height = 200;
      const g = c.getContext('2d');
      g.fillStyle = 'white';
      g.fillRect(0, 0, 200, 200);
      window.__ls.addImageObject(c, runWidth(r) - runWidth({ ...r, text: keep }) + 4, size * 1.4, { page: pg, x: edge + 0.2, y: line.baseline - size * 1.1 });
      at.push((pg.height - line.baseline) * pg.ptPerUnit);
    });
    return at;
  }, cases);
  await t.idle();
  const out = OUT + 'p153_typed_flat.pdf';
  await t.save(out, true);
  // (each case by its baseline: the page's own words are in the flattened
  // text too, left of the typed word, in the same phrase: the last word)
  const text = (await items(t, out, [1]))[0];
  for (const [k, [word, size, , , keep]] of cases.entries()) {
    const got = text.filter((j) => Math.abs(j[2] - baselines[k]) < 2).sort((a, b) => a[1] - b[1]).map((j) => j[0]).join(' ').trim().split(/\s+/).at(-1) ?? '';
    rows.push(`${got === keep ? 'ok  ' : 'FAIL'} typed, flattened | ${size} pt ${word}, covered letters under an image: ${JSON.stringify(got)} (want ${JSON.stringify(keep)})`);
  }
  await t.close();
}

export default async (ctx) => {
  const rows = [];
  for (const section of [basic, specimens, specimens2, specimens3, specimens4, specimens5, neighbor, accent, typed]) await section(ctx, rows);
  console.log(rows.join('\n'));
  assert(rows.every((r) => r.startsWith('ok')), rows.filter((r) => !r.startsWith('ok')).length + ' case(s) wrong');
};
