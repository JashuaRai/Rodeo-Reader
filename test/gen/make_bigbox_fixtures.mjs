// Fixtures for the big edit boxes (p390 on): made-up text, built with pdf-lib.
// makeBigBox(path) writes the PDF and returns its pages as drawn:
//   { name, lines: [{ text, x, base, size, box }], joined? }
// `box` names the editable box the line must be in (base: from the page's top, units).
//   note     the described page: a wrapped paragraph further right, five items a blank line
//            apart, heading, sub-heading, a nine-line "*" list, two short items far apart
//   columns  two columns of wrapped paragraphs under one full-width line
//   form     ruled cells (the grid one path; and cells as separate strokes), label columns without rules
//   table    a table without rules (text, text, amounts), a table ruled by thin fills
//   heading  a larger heading, a bold one, coloured and italic lines, an underlined one,
//            a rule, a picture, two blank lines
//   lists    hanging indents: bullets, numbers, two levels
//   letter   address, date, body with first-line indents, signature
//   just     justified paragraphs a blank line apart, with a heading and a short line
//   quote    ragged paragraphs and one in a narrower column of its own
//   loose    9 pt text at 12 pt spacing: a blank line is 2.67 em
//   grid     a flow-sheet grid (gridpath: thin dotted rules in one path; gridfill: column fills, no column rules)
//   acrobat  a 22-line note in one box, a rule, an item, a right column and a page number apart
//   faces    bold, italic and a second face at the start, middle and end of groups
//   mixed    a justified paragraph between two ragged ones
//   labels   bold labels with answers placed after them, tight, every second line pale red
//   dense    72 lines: paragraphs, lists, headings (the cost page)
import { PDFDocument, StandardFonts, rgb, beginText, endText, setFontAndSize, moveText, setWordSpacing, showText, pushGraphicsState, popGraphicsState, setLineWidth, moveTo, lineTo, stroke } from 'pdf-lib';
import { writeFileSync } from 'node:fs';

const H = 792;
export const wid = (font, s, size) => [...s].reduce((w, c) => w + font.widthOfTextAtSize(c, size), 0);
export function wrap(text, font, size, width, first = 0) {
  const out = [];
  let cur = [];
  for (const w of text.split(' ')) {
    if (cur.length && wid(font, [...cur, w].join(' '), size) > width - (out.length ? 0 : first)) out.push(cur.join(' ')), (cur = [w]);
    else cur.push(w);
  }
  return [...out, cur.join(' ')];
}
const P1 = 'The unit was visited in the morning and the rooms on the east side were found tidy and warm. The staff on duty explained the plan for the week, and the notes from the last visit were read again before the round. Two of the lamps in the hall were out and a request was sent to the workshop. The supper menu was changed at short notice because the delivery came late, and the kitchen agreed to call ahead next time. The garden door sticks in wet weather and should be planed. The board in the lobby still shows the old hours, which confuses visitors who come on Sundays, and it will be replaced by the end of the month together with the sign at the gate.';
const P2 = 'A second round was made in the afternoon with the head of the workshop, who listed what can be done at once and what needs an order. Paint for the stair rail is in stock. New hinges have to be ordered and will take about ten days to arrive.';
const P3 = 'The last part of the day went to the store room, where the shelves were counted and the labels checked. Most of them match the list, but three boxes were in the wrong row and were moved back.';

export async function makeBigBox(path) {
  const d = await PDFDocument.create();
  const hv = await d.embedFont(StandardFonts.Helvetica), hb = await d.embedFont(StandardFonts.HelveticaBold), hi = await d.embedFont(StandardFonts.HelveticaOblique), tr = await d.embedFont(StandardFonts.TimesRoman);
  const pages = [];
  const page = (name) => {
    const p = d.addPage([612, H]), rec = { name, lines: [] };
    pages.push(rec);
    const put = (box, text, x, base, o = {}) => {
      const { size = 11, font = hv, color } = o;
      p.drawText(text, { x, y: H - base, size, font, ...(color && { color }) });
      rec.lines.push({ box, text, x, base, size });
      return wid(font, text, size);
    };
    const para = (box, text, x, base, width, { pitch = 13, first = 0, hang = 0, marker = '', size = 11, font = hv } = {}) => {
      const L = wrap(marker + text, font, size, width - hang, hang ? -hang : first);
      L.forEach((s, i) => put(box, s, x + (i ? hang : first), base + i * pitch, { size, font }));
      return base + L.length * pitch;
    };
    const rule = (x0, y0, x1, y1, w = 0.75) => p.drawLine({ start: { x: x0, y: H - y0 }, end: { x: x1, y: H - y1 }, thickness: w });
    return { p, put, para, rule };
  };
  {
    const { put, para } = page('note');
    let y = para('top', P1, 126, 80, 400) + 13;
    const items = ['Rooms: 12 checked, 12 in order', 'Lamps: two out in the hall', 'Doors: garden door sticks', 'Kitchen: told to call ahead', 'Visitors: hours board is old'];
    for (const s of items) put('body', s, 54, y), (y += 26);
    put('body', 'Summary of the round', 54, y), (y += 26);
    put('body', 'Still to do', 54, y), (y += 26);
    for (const s of ['replace the two lamps in the hall', 'plane the garden door', 'order new hinges for the stair', 'paint the rail', 'print the new hours and hang them in the lobby', 'call the kitchen about the delivery', 'count the shelves', 'move three boxes back to their row', 'check the sign at the gate']) put('body', '* ' + s, 54, y), (y += 13);
    y += 60;
    put('left', 'Seen by the office', 54, y);
    put('right', 'Copy to the workshop', 360, y);
  }
  {
    const { put, para } = page('columns');
    put('title', 'Notes from both wings were put side by side on this page so they can be compared line by line', 72, 80);
    let y = para('L', P2, 72, 94, 220) + 13;
    para('L', P3, 72, y, 220);
    y = para('R', P3, 320, 94, 220) + 13;
    para('R', P2, 320, y, 220);
  }
  {
    const { p, put, rule } = page('form');
    // a grid drawn as one path: three rows, two columns
    const ys = [90, 114, 138, 162], xs = [72, 250, 430];
    p.pushOperators(pushGraphicsState(), setLineWidth(0.5), ...ys.flatMap((y) => [moveTo(72, H - y), lineTo(430, H - y)]), ...xs.flatMap((x) => [moveTo(x, H - 90), lineTo(x, H - 162)]), stroke(), popGraphicsState());
    [['Name', 'Unit'], ['Room', 'Floor'], ['Visit', 'Office']].forEach((r, i) => r.forEach((s, k) => put(`cell${i}${k}`, s, xs[k] + 6, 106 + i * 24, { size: 10 })));
    // cells as separate strokes (stacked boxes), two lines in each
    for (const i of [0, 1]) p.drawRectangle({ x: 72, y: H - 262 - i * 40, width: 200, height: 40, borderWidth: 1, borderColor: rgb(0, 0, 0) });
    for (const i of [0, 1]) put(`boxed${i}`, ['Reason for the visit', 'Who was told about it'][i], 78, 236 + i * 40, { size: 10 }), put(`boxed${i}`, ['a lamp is out', 'the workshop'][i], 78, 248 + i * 40, { size: 10 });
    // labels and answers without rules, in columns; and labels at their own left edges
    ['Label one', 'Label two', 'Label three', 'Label four'].forEach((s, i) => put('labels', s, 72, 360 + i * 16, { size: 10 }));
    ['yes', 'no', 'yes', 'unknown'].forEach((s, i) => put('answers', s, 180, 360 + i * 16, { size: 10 }));
    put('stag0', 'Street', 72, 470, { size: 10 });
    put('stag1', 'Town', 190, 484, { size: 10 });
    put('stag2', 'Post code', 300, 498, { size: 10 });
    // a write-on line under each label (a rule between rows)
    for (const i of [0, 1, 2]) put(`line${i}`, ['Signed', 'Printed', 'Dated'][i], 72, 560 + i * 22, { size: 10 }), rule(72, 565 + i * 22, 300, 565 + i * 22, 0.5);
  }
  {
    const { p, put } = page('table');
    const rows = [['Item', 'Where', 'Cost'], ['Lamp', 'Hall', '12.50'], ['Hinge', 'Stair', '8.00'], ['Paint', 'Rail', '104.75'], ['Sign', 'Gate', '60.10']];
    rows.forEach((r, i) => {
      put('t1', r[0], 72, 100 + i * 16), put('t2', r[1], 200, 100 + i * 16);
      put('t3', r[2], 400 - wid(hv, r[2], 11), 100 + i * 16);
    });
    rows.forEach((r, i) => {
      p.drawRectangle({ x: 72, y: H - 305 - i * 18, width: 340, height: 0.6, color: rgb(0.6, 0.6, 0.6) });
      r.forEach((s, k) => put(`r${i}${k}`, s, [78, 200, 330][k], 300 + i * 18));
    });
  }
  {
    const { p, put, para, rule } = page('heading');
    put('big', 'Report of the round', 72, 90, { size: 18 });
    put('a', 'Morning', 72, 114, { font: hb });
    let y = para('a', P2, 72, 128, 420);
    put('a', 'Colour is no border', 72, y, { color: rgb(0.8, 0.1, 0.1) }), (y += 13);
    put('a', 'nor is a slanted line', 72, y, { font: hi }), (y += 13);
    const w = put('a', 'Underlined words', 72, y);
    rule(72, y + 1.6, 72 + w, y + 1.6, 0.6);
    y += 13;
    put('a', 'and the line after them', 72, y);
    rule(72, y + 7, 500, y + 7);
    y = para('b', P3, 72, y + 20, 420) + 4;
    p.drawRectangle({ x: 72, y: H - y - 10, width: 200, height: 12, color: rgb(0.2, 0.4, 0.7) });
    y += 26;
    put('c', 'Under the picture', 72, y - 3), (y += 10);
    put('c', 'and once more', 72, y);
    y += 39; // (two blank lines)
    put('d', 'Two blank lines end a box', 72, y);
  }
  {
    const { para, put } = page('lists');
    let y = 100;
    put('bul', 'Things to bring', 72, y), (y += 13);
    for (const s of ['a lamp for the hall and a spare one in case the first does not fit the holder', 'paint', 'two hinges, the longer kind, with the screws that came with the last delivery we had']) y = para('bul', s, 72, y, 260, { hang: 11, marker: '• ' });
    y += 60;
    for (const [i, s] of ['Open the store room and count what is on the upper shelf before anything is moved.', 'Write the numbers down.', 'Lock the room again and bring the key back to the office before the evening round.'].entries()) y = para('num', s, 72, y, 260, { hang: 18, marker: `${i + 1}. ` }) + 6;
    y += 60;
    put('lev', '- first level', 72, y), put('lev', '- second level', 92, y + 13), put('lev', '- third level', 112, y + 26), put('lev', '- first level again', 72, y + 39);
  }
  {
    const { put, para } = page('letter');
    let y = 80;
    for (const s of ['Office of the North Wing', '14 Example Lane', 'Springfield']) put('head', s, 72, y), (y += 13);
    y += 13;
    put('head', '10/02/2026', 72, y), (y += 26);
    put('head', 'Dear friends,', 72, y), (y += 26);
    y = para('head', P2, 72, y, 440, { first: 22 }) + 13;
    y = para('head', P3, 72, y, 440, { first: 22 }) + 13;
    put('head', 'Yours truly,', 72, y), (y += 52);
    put('sign', 'The Office', 72, y), put('sign', 'North Wing', 72, y + 13);
  }
  {
    const { p, put } = page('just');
    const rec = pages.at(-1);
    let y = 90;
    put('j', 'A heading over justified text', 72, y, { font: tr }), (y += 26);
    for (const t of [P1, P2, P3]) {
      const L = wrap(t, tr, 11, 430);
      p.setFont(tr);
      L.forEach((s, i) => {
        const n = (s.match(/ /g) || []).length, tw = i < L.length - 1 ? (430 - wid(tr, s, 11)) / n : 0;
        p.pushOperators(beginText(), setFontAndSize(p.fontKey, 11), setWordSpacing(tw), moveText(72, H - y), showText(tr.encodeText(s)), endText());
        rec.lines.push({ box: 'j', text: s, x: 72, base: y, size: 11, font: 'tr' });
        y += 13;
      });
      y += 13;
    }
    put('j', 'A short line at the end', 72, y, { font: tr });
  }
  {
    const { para } = page('quote');
    let y = para('q', P2, 72, 100, 440) + 13;
    y = para('q', P3, 94, y, 300) + 13;
    para('q', P2, 72, y, 440);
  }
  {
    const { para, put } = page('loose');
    let y = para('o', P3, 72, 100, 300, { size: 9, pitch: 12 }) + 12;
    for (const s of ['One blank line above', 'and one more above this']) put('o', s, 72, y, { size: 9 }), (y += 24);
    put('two', 'Two blank lines above this one', 72, y + 12, { size: 9 });
  }
  for (const [name, o] of [['grid', {}], ['gridpath', { onePath: true, dash: [1, 2], thick: 0.5 }], ['gridfill', { fills: true }]]) {
    // a flow-sheet grid: heavy column rules, a solid rule under the header row, dashed ones
    // between the rows, alternate columns grey, short centred items (gridpath: the rules one
    // thin dotted path; gridfill: no column rules, the fills alone)
    const { p, rule } = page(name), rec = pages.at(-1), X = 60, W = 27, n = 14, Y = [100, 122, 152, 174, 196, 232];
    const zd = await d.embedFont(StandardFonts.ZapfDingbats);
    const cell = (c, r, text, k = 0, of = 1, font = hv, size = 9) => {
      const w = wid(font, text, size), x = X + c * W + (W - w) / 2, base = (Y[r] + Y[r + 1]) / 2 + 3 + (k - (of - 1) / 2) * 11;
      p.drawText(text, { x, y: H - base, size, font });
      rec.lines.push({ box: `${c}.${r}`, text, x, base, size });
    };
    for (let c = 0; c < n; c += 2) p.drawRectangle({ x: X + c * W, y: H - Y.at(-1), width: W, height: Y.at(-1) - Y[0], color: rgb(0.9, 0.9, 0.9) });
    const thick = o.thick || 1.5, dash = o.dash || [6, 4];
    const all = [];
    if (!o.fills) for (let c = 0; c <= n; c++) all.push([X + c * W, Y[0], X + c * W, Y.at(-1)]);
    if (o.onePath) p.pushOperators(pushGraphicsState(), setLineWidth(thick), ...all.flatMap(([x0, y0, x1, y1]) => [moveTo(x0, H - y0), lineTo(x1, H - y1)]), stroke(), popGraphicsState());
    else for (const l of all) rule(...l, thick);
    for (const [r, y] of Y.entries()) p.drawLine({ start: { x: X, y: H - y }, end: { x: X + n * W, y: H - y }, thickness: r > 1 && r < 5 ? thick * 0.7 : thick, ...(r > 1 && r < 5 ? { dashArray: dash } : {}) });
    for (let c = 0; c < n; c++) {
      cell(c, 0, String(3 + c));
      if (c >= 10) for (const r of [1, 2, 3]) cell(c, r, 'X', 0, 1, hb, 16);
      else if (c < 3) cell(c, 1, ['120/', '118/', '131/'][c], 0, 2), cell(c, 1, ['60', '72', '8'][c], 1, 2), cell(c, 2, ['97', '93', '98'][c]), cell(c, 3, ['18', '93', '20'][c]), cell(c, 4, '\u2714', 0, 2, zd), cell(c, 4, ['jab', 'NAMI', 'NAMI'][c], 1, 2);
      else cell(c, 1, String(60 + 7 * c)), cell(c, 2, String(101 + c)), cell(c, 3, String(88 + c));
    }
  }
  {
    // the reference: a note Acrobat's edit mode shows as one box (9 pt, line spacing 1.34)
    const { put, para, rule } = page('acrobat');
    const B = { size: 9, font: hb }, R = { size: 9 }, P = { size: 9, pitch: 12.05 };
    para('right', P2, 250, 60, 300, P);
    const w = put('item', 'Room:', 54, 140, B);
    pages.at(-1).lines.at(-1).text += ' 12 Guests: four';
    const p = d.getPages().at(-1);
    p.drawText('12', { x: 54 + w + 3, y: H - 140, size: 9, font: hv });
    p.drawText('Guests: four', { x: 54 + w + 3 + wid(hv, '12', 9) + 11, y: H - 140, size: 9, font: hv });
    rule(54, 146, 560, 146, 0.75);
    let y = 160;
    const one = (s, o = R) => (put('note', s, 54, y, o), (y += 12.05));
    one('Morning round', B), one('The doors were opened at six and shut again at ten.'), one('Nobody was on the stair.');
    y += 12.05;
    y = para('note', 'The lamps in the hall were looked at first, since two of them had been out for some days and the note in the book said that new ones would come before noon on the second day.', 54, y, 500, P) + 12.05;
    y = para('note', 'In the store three boxes stood in the wrong row, they were moved back by the two who had counted them in the morning, and the list on the door was put right in the same hour.', 54, y, 500, P) + 12.05;
    one('THINGS SEEN');
    for (const s of ['Doors: none stick', 'Windows: east side closed', 'Floors: swept twice, the stair washed, the mats put out to dry in the yard and taken in by four, all but one', 'Walls: dry', 'Kitchen: warm', 'Garden: gate open', 'Store: in order']) one(s);
    y += 12.05;
    one('Nothing else was seen.');
    y += 12.05;
    one('TO:'), one('The office, a copy of this page'), one('The workshop, the list of hinges');
    y += 12.05;
    y = para('note', 'H10.0 - lamp, broken in the hall, two more behind it that were not tried because the ladder was out, they are to be tried as soon as it is back from the other wing of the house', 54, y, 500, P);
    one('H13.1 - door, sticks');
    put('page', 'Page 2 of 5', 560 - wid(hv, 'Page 2 of 5', 9), 740, R);
  }
  {
    // bold and italic lines and words at the start, in the middle and at the end of groups, and a second face
    const { put, para } = page('faces');
    let y = 80;
    const one = (s, o = {}) => (put('f', s, 72, y, o), (y += 13));
    one('A bold first line', { font: hb }), one('and a line under it'), one('a bold one in the middle', { font: hb }), one('and one more'), one('the last of the group, bold', { font: hb });
    y += 13;
    one('An italic heading', { font: hi });
    y = para('f', P3, 72, y, 420) + 13;
    const p = d.getPages().at(-1);
    for (const [a, b] of [['Bold label:', 'a short answer'], ['Another:', 'one more, longer than the first']]) {
      const w = wid(hb, a + ' ', 11);
      p.drawText(a + ' ', { x: 72, y: H - y, size: 11, font: hb });
      p.drawText(b, { x: 72 + w, y: H - y, size: 11, font: hv });
      pages.at(-1).lines.push({ box: 'f', text: `${a} ${b}`, x: 72, base: y, size: 11 });
      y += 13;
    }
    one('A line in a second face', { font: tr }), one('and back in the first');
    y += 13;
    y = para('f', P2, 72, y, 420, { font: tr }) + 13;
    one('BOLD, THE END', { font: hb });
  }
  {
    const { p, para } = page('mixed');
    const rec = pages.at(-1);
    let y = para('m', P2, 72, 100, 430, { font: tr }) + 13;
    const L = wrap(P3, tr, 11, 430);
    p.setFont(tr);
    L.forEach((s, i) => {
      const n = (s.match(/ /g) || []).length;
      p.pushOperators(beginText(), setFontAndSize(p.fontKey, 11), setWordSpacing(i < L.length - 1 ? (430 - wid(tr, s, 11)) / n : 0), moveText(72, H - y), showText(tr.encodeText(s)), endText());
      rec.lines.push({ box: 'm', text: s, x: 72, base: y, size: 11 });
      y += 13;
    });
    para('m', P2, 72, y + 13, 430, { font: tr });
  }
  {
    // tight lines of a bold label and an answer placed after it (no space drawn), each its own colour
    const { p, put } = page('labels');
    [['Room:', 'twelve'], ['Guests:', 'four people'], ['Language:', 'any'], ['Lamp:', 'yes, two'], ['Going by:', 'bus']].forEach(([a, b], i) => {
      const color = [rgb(0.1, 0.1, 0.1), rgb(0.8, 0.5, 0.5)][i % 2], y = 100 + i * 11.5;
      const w = put('lab', a, 72, y, { font: hb, color });
      p.drawText(b, { x: 72 + w + [4, 9, 2.6, 14, 6][i], y: H - y, size: 11, font: hv, color });
      pages.at(-1).lines.at(-1).text += ' ' + b;
    });
  }
  {
    const { para, put } = page('dense');
    let y = 40, n = 0;
    for (let k = 0; n < 72; k++) {
      put('x', `Part ${k + 1} of the day`, 54, y, { size: 8, font: hb }), (y += 10), n++;
      const y1 = para('x', [P1, P2, P3][k % 3], 54, y, 470, { size: 8, pitch: 9.5 });
      n += Math.round((y1 - y) / 9.5);
      y = y1 + 1;
      for (const s of ['first thing', 'second thing', 'third thing']) put('x', `* ${s} of part ${k + 1}`, 54, y, { size: 8 }), (y += 9.5), n++;
      y += 3;
    }
  }
  writeFileSync(path, await d.save());
  return pages;
}
if (import.meta.url === `file://${process.argv[1]}`) console.log(JSON.stringify((await makeBigBox(process.argv[2])).map((p) => [p.name, p.lines.length])));
