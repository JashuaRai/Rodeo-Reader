// Cells whose texts one text-show operator draws (p401). Made-up text; built with pdf-lib.
// makeSharedOps(path) -> [{ name, cells: [left, right, ...] per row }] per page:
//   tw      one Tj a row, a wide word space (Tw) between two ruled cells
//   tj      one TJ a row, moves between three ruled cells, and kerns inside the words
//   gutter  the same with no rules: a column gutter
//   tight   ruled cells a fraction of an em apart, one Tj over the wall
//   tz      60 Tz, two cells
//   turned  a /Rotate 90 page
//   two     two operators in one line of each cell, one of them shared with the next cell
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
const H = 792;
export async function makeSharedOps(path) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), out = [];
  const rows = [['LEFTA0417', 'RIGHTA0777'], ['LEFTB0523', 'RIGHTB0888'], ['LEFTC0619', 'RIGHTC0922']];
  const W = (s) => [...s].reduce((w, c) => w + f.widthOfTextAtSize(c, 11), 0);
  const page = (name, walls, R = rows) => {
    const p = d.addPage([612, H]);
    if (walls) {
      for (const x of walls) p.drawLine({ start: { x, y: H - 100 }, end: { x, y: H - 100 - 28 * R.length }, thickness: 1 });
      for (let r = 0; r <= R.length; r++) p.drawLine({ start: { x: walls[0], y: H - 100 - 28 * r }, end: { x: walls.at(-1), y: H - 100 - 28 * r }, thickness: 1 });
    }
    out.push({ name, cells: R });
    const key = p.node.newFontDictionary('F', f.ref);
    const raw = (s) => p.node.addContentStream(d.context.register(d.context.stream(s)));
    return { p, key, raw, y: (r) => H - 118 - 28 * r };
  };
  const str = (s) => `(${s})`;
  {
    const { key, raw, y } = page('tw', [56, 210, 410]);
    rows.forEach(([a, b], r) => raw(`BT ${key} 11 Tf 130 Tw 1 0 0 1 61 ${y(r)} Tm ${str(`${a} ${b}`)} Tj 0 Tw ET\n`));
  }
  const three = rows.map(([a, b], i) => [a, b, `THIRD${i}${i + 3}44`]);
  const tj = (c, x) => {
    let at = x[0], s = '[';
    c.forEach((t, i) => {
      if (i) s += ` ${(-(x[i] - at) / 11) * 1000} `;
      s += `${str(t.slice(0, 3))} 12 ${str(t.slice(3))}`;
      at = x[i] + W(t) - (12 / 1000) * 11;
    });
    return s + ']';
  };
  for (const [name, walls] of [['tj', [56, 190, 320, 450]], ['gutter', null]]) {
    const { key, raw, y } = page(name, walls, three);
    three.forEach((c, r) => raw(`BT ${key} 11 Tf 1 0 0 1 61 ${y(r)} Tm ${tj(c, [61, 195, 325])} TJ ET\n`));
  }
  {
    const R = [['lamp', 'door'], ['gate', 'wall']];
    const { key, raw, y } = page('tight', [56, 61 + W('lamp') + 2.6, 120], R);
    R.forEach((c, r) => raw(`BT ${key} 11 Tf 1 0 0 1 60 ${y(r)} Tm ${str(c.join(' '))} Tj ET\n`));
  }
  {
    const { key, raw, y } = page('tz', [56, 210, 410]);
    rows.forEach(([a, b], r) => raw(`BT ${key} 11 Tf 60 Tz 200 Tw 1 0 0 1 61 ${y(r)} Tm ${str(`${a} ${b}`)} Tj 0 Tw 100 Tz ET\n`));
  }
  {
    const { p, key, raw } = page('turned', null, rows.map((r) => r));
    p.setRotation(degrees(90));
    rows.forEach(([a, b], r) => raw(`BT ${key} 11 Tf 130 Tw 0 1 -1 0 ${150 + 28 * r} 80 Tm ${str(`${a} ${b}`)} Tj 0 Tw ET\n`));
  }
  {
    const { key, raw, y } = page('two', [56, 210, 410]);
    rows.forEach(([a, b], r) => raw(`BT ${key} 11 Tf 1 0 0 1 61 ${y(r)} Tm ${str(a.slice(0, 5))} Tj [${str(a.slice(5))} ${(-(215 - 61 - W(a)) / 11) * 1000} ${str(b.slice(0, 6))}] TJ ${str(b.slice(6))} Tj ET\n`));
  }
  writeFileSync(path, await d.save({ useObjectStreams: false }));
  return out;
}
