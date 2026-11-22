// Review round 7 regressions. Erased text never comes back: a bold "I"
// touching a rule (the paper colour is sampled in a ring around the line, not
// from the rule), a light gray word, a magenta letter on a photo taken with
// the wand, a clip-mode word touching a rule. The core band: any pixel edit
// inside a line's band (0.1 size below the baseline to 0.55 size above it,
// along the line) refuses the line, ink or no ink; a 40% highlight does not,
// and an erase in the empty space between two lines' bands blocks neither.
// A refused click opens a box at the point, so what is typed after it is kept
// (a plain erased word, refused before, shows it).
// Queued clicks: a box emptied before it opened leaves no undo step; Escape
// typed while a keyed click loads commits it once it opens; two queued clicks
// into an existing box are one undo step.
import { PDFDocument, StandardFonts, rgb, PDFOperator, PDFNumber, beginText, endText, setFontAndSize, moveText, showText, setFillingRgbColor, setTextRenderingMode, TextRenderingMode, pushGraphicsState, popGraphicsState, setCharacterSpacing } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { TMP } from '../tmp.mjs';
import { addPatches } from '../pdfcheck.mjs';
import { assert, shown, snapPage, diffPage, historyState, lineRefused } from './lib_reflow.mjs';

const clickAt = async (t, p, x, y, mods = []) => {
  const c = await t.pt(p, x, y);
  for (const m of mods) await t.win.keyboard.down(m);
  await t.win.mouse.click(c.x, c.y);
  for (const m of mods) await t.win.keyboard.up(m);
};
const objs = (t, p = 0) => t.eval((p) => window.__ls.doc.pages[p].objects.map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|')), p);
const raw = (op, ...n) => PDFOperator.of(op, n.map((v) => PDFNumber.of(v)));

// a synthetic photo: smooth blue-green-brown bands with noise (no magenta)
function photoPng(w, h) {
  const rows = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) {
      const k = (x / w + y / h) * 3.1, n = (rnd() - 0.5) * 40;
      row[1 + x * 3] = 60 + 50 * Math.sin(k) + n;
      row[2 + x * 3] = 120 + 60 * Math.sin(k + 1.3) + n;
      row[3 + x * 3] = 110 + 70 * Math.cos(k * 0.7) + n;
    }
    rows.push(row);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(type), data]);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

// pixels within 22 of `color` in rect r (page units), page as drawn; and the
// ones within 6 (wand seeds)
const inkOf = (t, p, r, color) => t.eval(async ([p, r, color]) => {
  const { renderComposite } = await import('./js/render.js');
  const s = 4, c = await renderComposite(window.__ls.doc.pages[p], s), g = c.getContext('2d');
  const ix = Math.floor(r[0] * s), iy = Math.floor(r[1] * s), w = Math.ceil(r[2] * s) - ix, h = Math.ceil(r[3] * s) - iy;
  const d = g.getImageData(ix, iy, w, h).data, seeds = [];
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const err = Math.max(...color.map((a, k) => Math.abs(a * 255 - d[i + k])));
    if (err < 22) n++;
    if (err < 6) seeds.push([(ix + ((i / 4) % w) + 0.5) / s, (iy + Math.floor(i / 4 / w) + 0.5) / s]);
  }
  return { n, seeds };
}, [p, r, color]);

export default async ({ launch }) => {
  // --- 1-4: the review's erased-ink constructions ---
  const W = 500, H = 245, Y = 135, X = 100, z = 18, by = H - Y;
  const file = TMP + 'p227_ink.pdf';
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), bold = await d.embedFont(StandardFonts.HelveticaBold);
  const photo = await d.embedPng(photoPng(390, 53));
  const blue = [0, 0.25, 0.8], gray = [0.82, 0.82, 0.82], pink = [0.8, 0, 0.58], black = [0, 0, 0];
  const cases = [
    { name: 'bold I touching a rule', font: bold, word: 'I', color: black, rule: true, extra: [setTextRenderingMode(TextRenderingMode.FillAndOutline), raw('w', 2.2), raw('G', 0), setCharacterSpacing(-1.8)], dense: true },
    { name: 'light gray word', font: f, word: 'DRAFT', color: gray },
    { name: 'magenta letter on a photo (wand)', font: f, word: 'DRAFT', color: pink, photo: true, wand: 'D' },
    // (refused before this round too: the click opened nothing and the keys were lost)
    { name: 'plain word', font: f, word: 'DRAFT', color: blue },
    { name: 'clip-mode word touching a rule', font: f, word: 'DRAFT', color: blue, rule: true, extra: [setTextRenderingMode(TextRenderingMode.FillAndClip)] },
  ];
  for (const c of cases) {
    const p = d.addPage([W, H]), w = (s) => [...s].reduce((n, ch) => n + c.font.widthOfTextAtSize(ch, z), 0);
    const L = X + w('THIS IS A '), Wd = w(c.word);
    if (c.photo) p.drawImage(photo, { x: 60, y: Y - 14, width: 390, height: 53 });
    if (c.rule) p.drawLine({ start: { x: L - 2, y: Y + 0.2 }, end: { x: L + Wd + 54, y: Y + 0.2 }, thickness: 0.75, color: rgb(0, 0, 0) });
    p.drawText('Here is the line above.', { x: X, y: Y + 45, size: z, font: c.font });
    p.drawText('Here is the line below.', { x: X, y: Y - 45, size: z, font: c.font });
    p.drawText('THIS IS A ', { x: X, y: Y, size: z, font: c.font });
    const key = p.node.newFontDictionary(c.font.name, c.font.ref);
    p.pushOperators(pushGraphicsState(), beginText(), setFontAndSize(key, z), ...(c.extra || []), moveText(L, Y), setFillingRgbColor(...c.color), showText(c.font.encodeText(c.word)), endText(), popGraphicsState());
    p.drawText(' FOR FILING', { x: L + Wd, y: Y, size: z, font: c.font });
    const gx1 = c.wand ? L + w(c.wand) : L + Wd;
    Object.assign(c, { L, Wd, r: [L - 0.15 - (c.dense ? 0.2 : 0), by - 14.5, gx1 + 0.15, by + (c.dense ? 1.1 : 2.2)], seg: [L, gx1] });
  }
  writeFileSync(file, await d.save());
  let t = await launch(file);
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  for (const [p, c] of cases.entries()) {
    await t.eval(([p, y]) => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[p], false); document.querySelector('#viewport').scrollBy(0, a.toClient(p, 100, y).y - 330); }, [p, by]);
    await t.idle(50);
    const before = await inkOf(t, p, c.r, c.color);
    assert(before.n > 20, `${c.name}: the fixture draws it (${before.n})`);
    if (c.wand) {
      await t.tool('wand');
      await t.eval(() => Object.assign(window.__ls.opts, { wandContig: true, wandTol: 42 }));
      const seeds = before.seeds.filter(([x, y]) => x >= c.seg[0] && x < c.seg[1] && y < by - 1);
      await clickAt(t, p, ...seeds[Math.floor(seeds.length / 2)]);
      await t.idle(0);
    } else {
      await t.tool('marquee');
      await t.drag(p, [c.r.slice(0, 2), c.r.slice(2)]);
    }
    await t.key('Backspace');
    await t.idle(50);
    const erased = (await inkOf(t, p, c.r, c.color)).n;
    assert(erased < before.n * 0.25, `${c.name}: erased (${before.n} -> ${erased})`);
    await snapPage(t, p, 'erased' + p);
    await t.tool('text');
    // the erased line: a box at the point (what is typed after it is kept);
    // the lines above and below open
    const u0 = await t.eval(() => window.__ls.history.undoStack.length);
    await clickAt(t, p, X + 12, by - 5);
    await t.idle(0);
    assert(lineRefused(await shown(t)) && (await t.eval(() => window.__ls.editor.isOpen)), `${c.name}: the line does not open, a box does`);
    await t.win.keyboard.type('TEST INPUT');
    await t.key('Escape');
    const o = await objs(t, p);
    assert(o.includes('TEST INPUT'), `${c.name}: what was typed after the refused click is kept: ` + JSON.stringify(o));
    for (const [y, s] of [[by - 50, 'above'], [by + 40, 'below']]) {
      await clickAt(t, p, X + 12, y);
      await t.idle(0);
      const e = await shown(t);
      assert(e && e.lines.some((l) => l.text === `Here is the line ${s}.`), `${c.name}: the line ${s} opens: ` + JSON.stringify(e?.lines));
      await t.key('Escape');
    }
    assert(!(await objs(t, p)).some((s) => s.includes(c.word === 'I' ? 'A I' : c.word)), `${c.name}: no object holds the erased word: ` + JSON.stringify(await objs(t, p)));
    const after = (await inkOf(t, p, c.r, c.color)).n;
    assert(after <= erased + 2, `${c.name}: nothing came back (${erased} -> ${after})`);
    // (only the new box changed the page)
    const box = await t.eval((p) => { const o = window.__ls.doc.pages[p].objects.find((x) => x.lines[0]?.runs[0]?.text === 'TEST INPUT'); return o && { x: o.x - 2, y: o.y - 2, w: o.w + 4, h: o.h + 4 }; }, p);
    const diff = await diffPage(t, p, 'erased' + p, box ? [box] : []);
    assert(diff.n === 0, `${c.name}: nothing else on the page changed: ` + JSON.stringify(diff));
    await t.key('Meta+z');
    assert((await t.eval(() => window.__ls.history.undoStack.length)) === u0 && !(await objs(t, p)).length, `${c.name}: the box was one undo step, the opened lines none`);
  }
  await t.close();

  // --- the core band, judged on the edits alone ---
  const bfile = TMP + 'p227_band.pdf';
  const bd = await PDFDocument.create(), hf = await bd.embedFont(StandardFonts.Helvetica);
  const lines = ['The first line has a highlight.', 'mean were never seen as such here', 'more were now on time for all of us', 'The gap erase is on this line here.', 'A line below the erased one.'];
  {
    const p = bd.addPage([612, 300]);
    lines.forEach((s, i) => p.drawText(s, { x: 72, y: 300 - (90 + i * 14), size: 12, font: hf }));
  }
  writeFileSync(bfile, await bd.save());
  t = await launch(bfile);
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  const ww = (s) => hf.widthOfTextAtSize(s, 12);
  // a 40% highlight over line 1
  await t.eval(([x, w]) => {
    const pg = window.__ls.doc.pages[0], c = document.createElement('canvas');
    c.width = Math.ceil(w * 2); c.height = 24;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(255,255,0,.4)'; g.fillRect(0, 0, c.width, c.height);
    pg.layers = [...pg.layers, { kind: 'patch', canvas: c, x, y: 90 - 9.6, w, h: 12 }];
    window.__ls.views.get(pg)?.render?.();
  }, [72, ww(lines[0])]);
  await t.tool('marquee');
  // the empty space between line 2's band (to 105.2) and line 3's (from 111.4), over x-height letters only
  await t.drag(0, [[72.5, 105.8], [72 + ww('mean') - 0.5, 110.8]]);
  await t.key('Backspace');
  // a speck of paper in a word gap of line 4, inside its band: no ink under it
  // (too small for a marquee at this zoom: a paper-white patch, as an erase makes)
  const gx = 72 + ww('The gap');
  await addPatches(t, 0, [{ x: gx + 0.8, y: 132 - 5, w: 1.6, h: 3 }]);
  assert((await t.eval(() => window.__ls.doc.pages[0].layers.length)) === 3, 'the highlight, the erase between lines 2 and 3, the speck');
  await t.tool('text');
  const hb = await historyState(t);
  await snapPage(t, 0, 'band');
  for (const [i, want] of [[0, true], [1, true], [2, true], [3, false], [4, true]]) {
    await clickAt(t, 0, 80, 90 + i * 14 - 4);
    await t.idle(0);
    const e = await shown(t);
    const opened = !lineRefused(e) && e.lines.some((l) => l.text.trim() === lines[i]);
    assert(opened === want, `line ${i + 1} ${want ? 'opens' : 'is refused'}: ` + JSON.stringify(e?.lines));
    if (want) assert(!e.lines.some((l) => l.text.trim() === lines[3]), `line ${i + 1}: the refused line is a boundary: ` + JSON.stringify(e.lines));
    await t.key('Escape');
  }
  assert((await historyState(t)) === hb && (await objs(t)).length === 0, 'opened and closed unchanged, and the empty box: no step, no object');
  assert((await diffPage(t, 0, 'band')).n === 0, 'the page as it was');
  await t.close();

  // --- 5-8: clicks that wait ---
  const qfile = TMP + 'p227_queue.pdf';
  const qd = await PDFDocument.create();
  qd.addPage([612, 650]);
  writeFileSync(qfile, await qd.save());
  t = await launch(qfile);
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  await t.tool('text');
  const hold = (ms) => t.eval((ms) => (window.__ls.textDelay = ms), ms);
  // 5. a keyless click on blank paper: a box opens; left empty, nothing stays
  let h = await historyState(t);
  await clickAt(t, 0, 210, 220);
  await t.idle(0);
  assert(await t.eval(() => window.__ls.editor.isOpen), 'a keyless click on blank paper opens a box');
  await t.key('Escape');
  assert((await historyState(t)) === h && (await objs(t)).length === 0, 'the empty box: no step, no object');
  // 6. queued clicks into one box, its text deleted before it opened
  await snapPage(t, 0, 'blank');
  await hold(450);
  await clickAt(t, 0, 100, 200);
  await t.win.keyboard.type('ABCDEFGHIJKLM');
  await clickAt(t, 0, 135, 196);
  await t.win.keyboard.type('SECOND');
  await clickAt(t, 0, 155, 196);
  await t.win.keyboard.press('Meta+a');
  await t.win.keyboard.press('Backspace');
  await t.idle(20);
  await t.key('Escape');
  assert((await objs(t)).length === 0 && (await historyState(t)) === h, 'emptied before it opened: no box and no undo step: ' + JSON.stringify([await objs(t), await historyState(t), h]));
  assert((await diffPage(t, 0, 'blank')).n === 0, 'the page as it was');
  // 7. Escape typed while a keyed click loads: the box commits when it opens
  const undoN = () => t.eval(() => window.__ls.history.undoStack.length);
  const u7 = await undoN();
  await clickAt(t, 0, 210, 220);
  await t.win.keyboard.type('TYPED');
  await t.win.keyboard.press('Escape');
  await t.idle(20);
  assert(!(await t.eval(() => window.__ls.editor.isOpen)) && JSON.stringify(await objs(t)) === '["TYPED"]', 'Escape during the load: committed when it opened: ' + JSON.stringify(await objs(t)));
  await t.key('Meta+z');
  assert((await undoN()) === u7 && (await objs(t)).length === 0, 'it was one undo step');
  // 8. two queued clicks into an existing box: one undo step
  await hold(0);
  await clickAt(t, 0, 100, 270);
  await t.idle(0);
  await t.win.keyboard.type('ABCDEFGHIJKLM');
  await t.key('Escape');
  await hold(450);
  await clickAt(t, 0, 400, 320);
  await t.win.keyboard.type('OTHER');
  await clickAt(t, 0, 115, 266);
  await t.win.keyboard.type('SECOND');
  await clickAt(t, 0, 140, 266);
  await t.win.keyboard.type('THIRD');
  await t.idle(0);
  await t.key('Escape');
  const queued = await objs(t);
  assert(queued.length === 2 && queued.includes('OTHER') && queued.some((s) => s.includes('SECOND') && s.includes('THIRD')), 'the keys went to their boxes: ' + JSON.stringify(queued));
  await t.key('Meta+z');
  const once = await objs(t);
  assert(once.length === 2 && once.includes('OTHER') && once.includes('ABCDEFGHIJKLM'), 'one undo takes back both clicks into the existing box: ' + JSON.stringify(once));
  await hold(0);
  console.log(t.errors().join('\n'));
  await t.close();
};
