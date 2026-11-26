// Fill Form (F): a PDF's own fields and a printed form's blanks are highlighted and typed into, the
// next one a Tab away; undo, save and reopen keep them; what is typed saves as text.
import { writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

const ok = (v, what) => { if (!v) throw new Error(what); };
const same = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);

async function fieldsPdf(path, { rotate = 0 } = {}) {
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica), f = d.getForm();
  const [a, b] = [d.addPage([612, 792]), d.addPage([612, 792])];
  const add = (field, page, x, y, w, h) => field.addToPage(page, { x, y, width: w, height: h, font, borderWidth: 0 });
  const name = f.createTextField('Name');
  add(name, a, 100, 700, 200, 18);
  add(name, b, 100, 700, 200, 18); // (one field on two pages)
  const notes = f.createTextField('Notes');
  notes.enableMultiline();
  add(notes, a, 100, 600, 300, 60);
  add(f.createCheckBox('Agree'), a, 100, 560, 14, 14);
  const r = f.createRadioGroup('Plan');
  r.addOptionToPage('Home', a, { x: 100, y: 520, width: 14, height: 14 });
  r.addOptionToPage('Care', a, { x: 160, y: 520, width: 14, height: 14 });
  const dd = f.createDropdown('State');
  dd.addOptions(['NY', 'NJ', 'CT']);
  add(dd, a, 100, 480, 80, 18);
  const ro = f.createTextField('Locked');
  ro.setText('fixed');
  ro.enableReadOnly();
  add(ro, a, 100, 440, 80, 18);
  if (rotate) for (const p of [a, b]) p.setRotation(degrees(rotate));
  writeFileSync(path, await d.save());
}
async function printedPdf(path) {
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
  const line = (x0, y0, x1, y1) => p.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: 0.8, color: rgb(0, 0, 0) });
  const text = (t, x, y) => p.drawText(t, { x, y, size: 10, font });
  text('Certification of medical necessity for continued covered inpatient care of the resident named', 60, 740);
  text('below, who is receiving daily skilled nursing and rehabilitation services at this facility.', 60, 727);
  line(60, 690, 250, 690); text('(Patient)', 130, 680); // two writing lines
  line(320, 690, 540, 690); text('(Date)', 420, 680);
  line(50, 660, 562, 660); // a divider
  for (const y of [630, 612, 594]) line(60, y, 540, y); // three lines of reasons
  for (const x of [60, 160]) p.drawRectangle({ x, y: 560, width: 10, height: 10, borderWidth: 0.8, borderColor: rgb(0, 0, 0) });
  text('Yes', 76, 562); text('No', 176, 562);
  p.drawRectangle({ x: 60, y: 480, width: 240, height: 40, borderWidth: 0.8, borderColor: rgb(0, 0, 0) }); text('Last name', 63, 510); // a cell with its label
  p.drawRectangle({ x: 300, y: 480, width: 240, height: 40, borderWidth: 0.8, borderColor: rgb(0, 0, 0) }); text('First name', 303, 510);
  text('Room #', 60, 440); text('Medicare No:', 60, 410);
  writeFileSync(path, await d.save());
}
// the printed form lying on its side (a page scanned the wrong way round)
async function sidewaysPdf(path, of) {
  const d = await PDFDocument.create(), [e] = await d.embedPdf(readFileSync(of), [0]);
  d.addPage([792, 612]).drawPage(e, { x: 792, y: 0, rotate: degrees(90) });
  writeFileSync(path, await d.save());
}
const values = async (path) => Object.fromEntries((await PDFDocument.load(readFileSync(path))).getForm().getFields().map((x) => [x.getName(), x.getText?.() ?? x.isChecked?.() ?? x.getSelected?.()]));
const words = (path) => execFileSync('pdftotext', ['-layout', path, '-'], { encoding: 'utf8' });

export default async ({ launch }) => {
  const ready = (t) => t.win.waitForFunction(() => window.__ls.tool === 'form' && window.__ls.formMode.ready() && document.querySelector('.form-input'), null, { polling: 10, timeout: 20000 });
  const at = (t, label, n = 0) => t.win.locator(`.form-input[aria-label="${label}"]`).nth(n);
  const edits = (t, p = 0) => t.eval((p) => window.__ls.doc.pages[p].formEdits ?? null, p);

  // ---------- a PDF's own fields ----------
  const src = TMP + 'p486_fields.pdf', out = TMP + 'p486_out.pdf';
  await fieldsPdf(src);
  let t = await launch(src);
  await ready(t); // it opened ready to fill
  ok(!(await at(t, 'Locked').count()), 'a read-only field is offered');
  await at(t, 'Name').click();
  await t.type('Ann Example');
  ok(await t.eval(() => window.__ls.docDirty?.() ?? window.__ls.history.undoStack.length === 1), 'typing did not mark the document');
  await t.key('Tab');
  same(await t.eval(() => document.activeElement.getAttribute('aria-label')), 'Notes', 'Tab went to');
  await t.type('first line');
  await t.key('Enter');
  await t.type('second line');
  await at(t, 'Agree').click();
  await at(t, 'Plan', 1).click();
  await at(t, 'State').selectOption('NJ');
  await t.key('Escape');
  await t.idle(500);
  same(await edits(t), { Name: 'Ann Example', Notes: 'first line\nsecond line', Agree: 'Yes', Plan: await t.eval(() => window.__ls.doc.pages[0].formEdits.Plan), State: 'NJ' }, 'edits');
  same((await edits(t, 1))?.Name, 'Ann Example', 'the other page of the field');
  same(await t.eval(() => window.__ls.history.undoStack.length), 5, 'undo steps');
  const ink = () => t.eval(() => {
    const v = window.__ls.views.get(window.__ls.doc.pages[0]), k = v.renderedScale, d = v.base.getContext('2d').getImageData(100 * k, 74 * k, 200 * k, 18 * k).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) n += d[i] < 100;
    return n;
  });
  await t.win.waitForFunction(() => { const v = window.__ls.views.get(window.__ls.doc.pages[0]); return v.renderedForms === v.page.formEdits; });
  ok((await ink()) > 60, 'the name is not painted on the page');
  for (let i = 0; i < 5; i++) await t.key('Meta+z');
  same(await edits(t), null, 'after undo');
  same(await at(t, 'Name').inputValue(), '', 'the control after undo');
  for (let i = 0; i < 5; i++) await t.key('Meta+Shift+z');
  same(await at(t, 'Name').inputValue(), 'Ann Example', 'the control after redo');
  await t.save(out);
  const v = await values(out);
  same([v.Name, v.Notes, v.Agree, [v.Plan].flat()[0], v.State[0], v.Locked], ['Ann Example', 'first line\nsecond line', true, 'Care', 'NJ', 'fixed'], 'saved');
  ok(/Ann Example/.test(words(out)), 'the saved field has no appearance');
  const flat = TMP + 'p486_flat.pdf';
  await t.save(flat, true);
  await t.close();

  t = await launch(out); // opened again, changed, cleared
  await ready(t);
  same(await at(t, 'Name').inputValue(), 'Ann Example', 'reopened');
  ok(await at(t, 'Agree').isChecked(), 'reopened check box');
  await at(t, 'Agree').click();
  await at(t, 'Name').click();
  await t.key('Meta+a');
  await t.key('Backspace');
  await t.save(out); // (with the caret still in it)
  same([(await values(out)).Name ?? '', (await values(out)).Agree], ['', false], 'cleared');
  await t.key('Escape');
  await t.key('Escape');
  same(await t.eval(() => [window.__ls.tool, document.querySelectorAll('.form-input').length]), ['move', 0], 'after Escape');
  await t.close();

  const turned = TMP + 'p486_turned.pdf';
  await fieldsPdf(turned, { rotate: 90 });
  t = await launch(turned);
  await ready(t);
  const b = await t.eval(() => { const L = [...window.__ls.formMode.layers.values()][0].fields[0]; return [L.x, L.y, L.w, L.h].map(Math.round); });
  same(b, [700, 100, 18, 200], 'a field of a turned page');
  await t.close();

  // ---------- a printed form ----------
  const printed = TMP + 'p486_printed.pdf';
  await printedPdf(printed);
  t = await launch(printed);
  same(await t.eval(() => window.__ls.tool), 'move', 'the tool of a file with no fields');
  const turning = TMP + 'p486_sideways.pdf', turnedOut = TMP + 'p486_sideways_out.pdf';
  await sidewaysPdf(turning, printed);
  await t.eval(() => { const a = window.__ls; a.setTool('form'); a.setTool('move'); }); // (left while it looks)
  await t.key('f');
  await ready(t);
  const found = await t.eval(() => [...window.__ls.formMode.layers.values()][0].fields.map((f) => [f.kind, Math.round(f.x), Math.round(f.y + f.h)]));
  const near = (kind, x, y) => found.some((f) => f[0] === kind && Math.abs(f[1] - x) <= 3 && Math.abs(f[2] - y) <= 4);
  const want = [['text', 60, 102], ['text', 320, 102], ['text', 60, 162], ['text', 60, 180], ['text', 60, 198], ['check', 60, 232], ['check', 160, 232], ['text', 60, 312], ['text', 300, 312]];
  for (const w of want) ok(near(...w), `no blank at ${w} of ${JSON.stringify(found)}`);
  ok(found.some((f) => f[1] > 95 && f[1] < 110 && Math.abs(f[2] - 354) < 6) && found.some((f) => f[1] > 115 && f[1] < 135 && Math.abs(f[2] - 384) < 6), 'the labels’ blanks: ' + JSON.stringify(found));
  same(found.length, 11, 'blanks: ' + JSON.stringify(found));
  await t.win.locator('.form-input').first().click();
  for (const s of ['Doe, Jane', '11/25/2026', 'Daily skilled nursing for wound care and IV antibiotics, physical and occupational therapy five times a week, and teaching']) {
    await t.type(s);
    await t.key('Tab');
  }
  same(await t.eval(() => document.activeElement.getAttribute('aria-label')), 'Blank', 'the caret');
  await t.click(0, 58, 158); // (just outside a blank: that blank)
  same(await t.eval(() => [document.activeElement.value.slice(0, 5), document.querySelectorAll('.form-input').length]), ['Daily', 11], 'a click beside a blank');
  await t.win.locator('.form-input[type=checkbox]').first().click();
  await t.click(0, 400, 600); // anywhere else
  await t.type('typed here');
  await t.click(0, 400, 700); // (nothing typed: nothing left)
  await t.key('Escape');
  const objects = await t.eval(() => window.__ls.doc.pages[0].objects.map((o) => ({ text: o.lines.map((l) => l.runs[0].text).join('|'), w: o.w, x: o.x, size: o.lines[0].runs[0].style.size, raster: o.rasterScale ?? null })));
  same(objects.map((o) => o.text), ['Doe, Jane', '11/25/2026', 'Daily skilled nursing for wound care and IV antibiotics, physical and occupational therapy five times a week, and teaching', 'X', 'typed here'], 'objects');
  ok(objects.every((o) => o.raster === null), 'not drawn as type');
  ok(objects[2].size < objects[0].size && objects[2].x + objects[2].w <= 541, 'a long text runs past its line: ' + JSON.stringify(objects[2]));
  same(await t.eval(() => window.__ls.history.undoStack.length), 5, 'undo steps of a printed form');
  await t.tool('move');
  await t.tool('form'); // filled blanks are still the same blanks
  await ready(t);
  same(await t.win.locator('.form-input').first().inputValue(), 'Doe, Jane', 'the value, back in Form mode');
  same(await t.eval(() => document.querySelectorAll('.form-input').length), 12, 'blanks, filled');
  await t.win.locator('.form-input').first().click();
  await t.key('Meta+a');
  await t.type('Roe, Rick');
  await t.eval(() => window.__ls.run('save')); // (its last keys too)
  await t.win.waitForFunction(() => !window.__ls.history || window.__ls.history.stateId === window.__ls.savedTop, null, { polling: 50, timeout: 20000 });
  const w = words(printed);
  ok(/Roe, Rick/.test(w) && !/Doe, Jane/.test(w) && /typed here/.test(w) && /11\/25\/2026/.test(w), 'saved text: ' + w);
  ok(!t.errors().filter((l) => /error/i.test(l)).length, t.errors().join('\n'));
  await t.close();

  // ---------- a page turned in the app ----------
  t = await launch(turning);
  await t.eval(() => window.__ls.setTool('form'));
  await t.idle(500);
  await t.eval(() => void window.__ls.run('rotatePage'));
  await t.win.waitForFunction(() => [...window.__ls.formMode.layers.values()][0]?.fields.length === 9, null, { polling: 20, timeout: 20000 });
  await ready(t);
  await t.win.locator('.form-input').first().click();
  const box = await t.eval(() => { const r = document.activeElement.getBoundingClientRect(); return [r.width > 4 * r.height, r.top < innerHeight / 2]; });
  same(box, [true, true], 'the first blank, as the page is read');
  await t.type('Doe, Jane');
  await t.click(0, 300, 200);
  await t.type('sideways');
  await t.key('Escape');
  same(await t.eval(() => window.__ls.doc.pages[0].objects.map((o) => [o.lines[0].runs[0].text, o.rot])), [['Doe, Jane', -90], ['sideways', -90]], 'the text, turned with the page');
  await t.save(turnedOut);
  const boxes = execFileSync('pdftotext', ['-bbox', turnedOut, '-'], { encoding: 'utf8' }), m = /xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">Doe,/.exec(boxes);
  ok(m && Math.abs(m[1] - 62) < 5 && Math.abs(m[4] - 100) < 8 && m[3] - m[1] > m[4] - m[2], 'saved upright on its line: ' + m);
};
