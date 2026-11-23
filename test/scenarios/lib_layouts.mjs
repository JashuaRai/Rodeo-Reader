// Layout fixtures for the W5-I scenarios (p309, p311, p312): each a page with one block of
// lines, built with pdf-lib. Not a scenario itself.
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

const H = 792;
// each layout: lines [text, x, baseline, size?, extra (raised / lowered pieces)]
const W = (f, s, size = 12) => f.widthOfTextAtSize(s, size);
export function layouts(f) {
  const out = {};
  out.uneven = [['North Unit', 80, 100], ['Weekly totals', 80, 116], ['Visit summary', 80, 136], ['Follow-up work', 80, 152]];
  out.wrappedUneven = [['the quarterly review covered every unit in the north wing and', 80, 100], ['found that most of the weekly totals were entered on time but', 80, 116], ['a few of the visit summaries were missing the follow up notes', 80, 136], ['for the last week.', 80, 152]];
  out.firstIndent = [['the meeting opened with a short report on the staffing plan', 100, 100], ['for the coming quarter and the changes to the weekend rota', 80, 114], ['that were agreed at the last meeting of the committee.', 80, 128]];
  out.hanging = [['the meeting opened with a short report on the staffing plan', 80, 100], ['for the coming quarter and the changes to the weekend rota', 100, 114], ['that were agreed at the last meeting of the committee.', 100, 128]];
  out.bigFirst = [['Quarterly summary', 80, 100, 18], ['Admissions rose in every unit this quarter', 80, 122], ['Discharges were steady across the wings', 80, 136], ['Readmissions fell slightly overall', 80, 150]];
  out.marks = [['Total floor area 40 m', 80, 100, 12, { text: '2', dx: W(f, 'Total floor area 40 m'), rise: 4, size: 8 }], ['Water sample H', 80, 116, 12, { text: '2', dx: W(f, 'Water sample H'), rise: -3, size: 8, after: 'O was clean' }], ['Third line of the record', 80, 132]];
  {
    // justified: words spread to a 330 pt column (each word placed), last line ragged
    const col = 330, txt = ['the review covered every unit in the north wing and found', 'that most weekly totals were entered on time though a few', 'visit summaries were still missing their notes.'];
    out.justified = txt.map((s, i) => [s, 80, 100 + i * 14, 12, i < txt.length - 1 ? { spread: col } : null]);
  }
  out.centred = ['Annual Report', 'North Wing Nursing Unit', 'Prepared for the committee'].map((s, i) => [s, 306 - W(f, s) / 2, 100 + i * 15]);
  out.right = ['Brightline Services', '480 Market Street, Floor 6', 'San Francisco, CA 94104'].map((s, i) => [s, 500 - W(f, s), 100 + i * 14]);
  out.list = [['1. Check the weekly totals for each unit', 80, 100], ['2. Confirm the visit summaries are signed', 80, 114], ['3. Send the follow-up notes to the office', 80, 128]];
  out.tableColumn = [['Resident', 80, 100], ['Admission', 80, 114], ['Discharge', 80, 128], ['Follow-up', 80, 142]];
  // mixed blocks (the big boxes): hard lines, blank-line gaps and a wrapped paragraph in one box
  out.mixedBody = [['Monday round', 80, 100], ['the quarterly review covered every unit in the north wing and', 80, 128], ['found that most of the weekly totals were entered on time but', 80, 142], ['a few of the visit summaries were missing.', 80, 156], ['Seen by the office', 80, 184], ['Copy to the workshop', 80, 198]];
  out.mixedList = [['the meeting opened with a short report on the staffing plan', 80, 100], ['for the coming quarter and the changes to it.', 80, 116], ['* check the weekly totals for each of the units before they', 80, 144], ['go to the office', 90, 158], ['* send the notes', 80, 172], ['Thank you', 80, 200]];
  return out;
}

export async function makeFile(name, L) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, H]);
  for (const [s, x, b, size = 12, ex] of L) {
    if (ex?.spread) {
      const words = s.split(' '), nat = words.reduce((w, x) => w + W(f, x, size), 0), sp = (ex.spread - nat) / (words.length - 1);
      let at = x;
      for (const w of words) (p.drawText(w, { x: at, y: H - b, size, font: f }), (at += W(f, w, size) + sp));
      continue;
    }
    p.drawText(s, { x, y: H - b, size, font: f });
    if (ex?.text) {
      p.drawText(ex.text, { x: x + ex.dx, y: H - b + ex.rise, size: ex.size, font: f });
      if (ex.after) p.drawText(ex.after, { x: x + ex.dx + W(f, ex.text, ex.size), y: H - b, size, font: f });
    }
  }
  if (name === 'tableColumn') for (const [i, s] of ['Name', '10/02', '10/14', '10/21'].entries()) p.drawText(s, { x: 300, y: H - (100 + i * 14), size: 12, font: f });
  const file = TMP + `lay_${name}.pdf`;
  writeFileSync(file, await d.save());
  return file;
}

// the page's lines as read (text, x, baseline), the block's
export const modelLines = (t) => t.eval(() => window.__ls.doc.pages[0]._textModel.lines.map((l) => ({ text: l.text, x: l.x, base: l.baseline, id: l.id })));
// the text object's lines as laid out (what is drawn and saved)
export const objLines = (t) => t.eval(async () => {
  const { layoutText } = await import('./js/render.js');
  const o = window.__ls.doc.pages[0].objects.find((x) => x.kind === 'text');
  if (!o) return null;
  const lay = layoutText(o);
  return lay.lines.map((l, i) => ({ text: o.lines[i].runs.map((r) => r.text).join(''), x: l.x, base: l.baseline }));
});
export async function allLayouts() {
  const d = await PDFDocument.create();
  return layouts(await d.embedFont(StandardFonts.Helvetica));
}
