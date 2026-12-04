// A PDF's own fields: Edit Text opens and changes their values as Fill Form does, and the frame
// round the field with the caret moves and resizes it, so a third line that was cut off shows;
// undo puts it back, and Save writes the new box with an appearance of its size. Fit Page stays
// in force when the window grows (full screen), until another zoom.
import { writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

const ok = (v, what) => { if (!v) throw new Error(what); };
const near = (a, b, d, what) => ok(Math.abs(a - b) <= d, `${what}: ${a}, not ${b}`);
const TWO = 'Primary Dx: Right femoral neck fracture\nSkilled PT/OT. Overall plan: 5-6 days/week for 8 weeks.';

async function fieldsPdf(path) {
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica), f = d.getForm(), p = d.addPage([612, 792]);
  const name = f.createTextField('Resident name');
  name.setText('Dawn Example');
  name.addToPage(p, { x: 24, y: 724, width: 180, height: 13, font, borderWidth: 0 });
  const basis = f.createTextField('Clinical basis');
  basis.enableMultiline();
  basis.setText(TWO);
  basis.addToPage(p, { x: 132, y: 645, width: 417, height: 25, font, borderWidth: 0 });
  basis.setFontSize(9);
  name.setFontSize(9);
  writeFileSync(path, await d.save());
}
const widget = async (path, name) => {
  const doc = await PDFDocument.load(readFileSync(path)), field = doc.getForm().getTextField(name), w = field.acroField.getWidgets()[0];
  const ap = doc.context.lookup(w.dict.lookup(PDFName.of('AP')).get(PDFName.of('N')));
  const bbox = ap.dict.lookup(PDFName.of('BBox')).asArray().map((n) => n.asNumber());
  return { rect: w.getRectangle(), text: field.getText(), bbox };
};

export default async ({ launch }) => {
  const src = TMP + 'p499_fields.pdf', out = TMP + 'p499_out.pdf';
  await fieldsPdf(src);
  const t = await launch(src);
  const zoom = () => t.eval(() => window.__ls.zoom);
  const setWindow = (width, height) => t.win.setViewportSize({ width, height }); // (the driver sets the page's size, not the window's)

  // ---------- Fit Page follows the window ----------
  await setWindow(1000, 700);
  await t.win.waitForFunction(() => window.__ls.fit === 'page' && Math.abs(window.__ls.zoom * 792 - (document.getElementById('viewport').clientHeight - 64)) < 2, null, { polling: 20, timeout: 10000 });
  const small = await zoom();
  await setWindow(1600, 1100); // (full screen)
  await t.win.waitForFunction((z) => window.__ls.zoom > z * 1.3, small, { polling: 20, timeout: 10000 }).catch(() => {});
  const big = await zoom();
  ok(big > small * 1.3 && (await t.eval(() => window.__ls.fit)) === 'page', `Fit Page did not follow the window: ${small} -> ${big}`);
  await t.eval(() => window.__ls.run('zoomIn'));
  const chosen = await zoom();
  ok((await t.eval(() => window.__ls.fit)) === null, 'Zoom In left Fit on');
  await setWindow(1000, 700);
  await t.idle(300);
  near(await zoom(), chosen, 1e-6, 'a chosen zoom after a resize');
  await setWindow(1440, 900);
  await t.eval(() => window.__ls.run('zoomFit'));
  await t.idle(300);

  // ---------- Edit Text opens a PDF's own fields ----------
  await t.tool('text');
  const basis = t.win.locator('.form-fields.edit .form-input[aria-label="Clinical basis"]');
  await basis.waitFor({ timeout: 20000 });
  ok(!(await t.eval(() => document.querySelector('.form-fields:not(.edit)'))), 'Edit Text shows the Fill Form layer');
  await basis.click();
  await t.key('Meta+ArrowDown');
  await t.key('Enter');
  await t.type('Third line: OT 5x/week.');
  await t.idle(500);
  const value = await t.eval(() => window.__ls.doc.pages[0].formEdits?.['Clinical basis']);
  ok(value === TWO + '\nThird line: OT 5x/week.', 'the value typed in Edit Text: ' + JSON.stringify(value));
  ok(await t.eval(() => document.activeElement.matches('.form-input') && window.__ls.tool === 'text'), 'the caret left the field');

  // ---------- the frame resizes and moves the field ----------
  const handle = t.win.locator('.form-frame .h.s');
  await handle.waitFor({ timeout: 5000 });
  const z = await zoom(), steps = await t.eval(() => window.__ls.history.undoStack.length);
  const hb = await handle.boundingBox();
  await t.win.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await t.win.mouse.down();
  await t.win.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 + 6 * z, { steps: 2 });
  await t.win.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 + 14 * z, { steps: 4 });
  await t.win.mouse.up();
  const key = '\u0001rect ' + (await t.eval(() => window.__ls.formMode.layers.values().next().value.fields.find((f) => f.name === 'Clinical basis').native.id));
  await t.win.waitForFunction((k) => window.__ls.doc.pages[0].formEdits?.[k], key, { polling: 20, timeout: 5000 });
  const rect = await t.eval((k) => window.__ls.doc.pages[0].formEdits[k], key);
  near(rect[0], 132, 0.5, 'left after a resize'); near(rect[2], 549, 0.5, 'right after a resize'); near(rect[3], 670, 0.5, 'top after a resize');
  near(rect[1], 645 - 14, 1, 'bottom after a resize');
  ok(await t.eval(() => document.activeElement.matches('.form-input')), 'the resize took the caret');
  ok((await t.eval(() => window.__ls.history.undoStack.length)) === steps + 1, 'a resize is one undo step');
  // the third line is painted in the new room
  await t.key('Escape');
  await t.win.waitForFunction(() => { const v = window.__ls.views.get(window.__ls.doc.pages[0]); return v.renderedForms === v.page.formEdits; }, null, { polling: 20, timeout: 10000 });
  await t.idle(300);
  const ink = () => t.eval(() => {
    const v = window.__ls.views.get(window.__ls.doc.pages[0]), k = v.renderedScale, d = v.base.getContext('2d').getImageData(134 * k, 145 * k, 200 * k, 15 * k).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) n += d[i] < 120;
    return n;
  });
  ok((await ink()) > 40, 'the third line is not painted in the resized field');
  // moved by its edge
  await basis.click();
  const edge = await t.win.locator('.form-frame .edge.n').boundingBox();
  const ex = edge.x + edge.width * 0.3, ey = edge.y + edge.height / 2;
  await t.win.mouse.move(ex, ey);
  await t.win.mouse.down();
  await t.win.mouse.move(ex + 10 * z, ey + 3 * z, { steps: 2 });
  await t.win.mouse.move(ex + 20 * z, ey + 5 * z, { steps: 4 });
  await t.win.mouse.up();
  await t.win.waitForFunction((k) => window.__ls.doc.pages[0].formEdits[k][0] > 140, key, { polling: 20, timeout: 5000 });
  const moved = await t.eval((k) => window.__ls.doc.pages[0].formEdits[k], key);
  near(moved[0], 152, 1, 'left after a move'); near(moved[2] - moved[0], 417, 0.5, 'width after a move'); near(moved[3] - moved[1], 39, 1, 'height after a move'); near(moved[3], 665, 1, 'top after a move');
  // undo, redo
  await t.key('Escape');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(200);
  ok(JSON.stringify(await t.eval((k) => window.__ls.doc.pages[0].formEdits[k], key)) === JSON.stringify(rect), 'undo of a move');
  const box = () => t.eval(() => { const L = window.__ls.formMode.layers.values().next().value, f = L.fields.find((g) => g.name === 'Clinical basis'); return [f.x, f.y, f.w, f.h].map(Math.round); });
  ok(JSON.stringify(await box()) === JSON.stringify([132, 122, 417, 39]), 'the control after undo: ' + JSON.stringify(await box()));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(200);
  ok(!(await t.eval((k) => window.__ls.doc.pages[0].formEdits[k], key)), 'undo of a resize');
  for (let i = 0; i < 2; i++) await t.eval(() => window.__ls.run('redo')), await t.idle(200);

  // ---------- saved ----------
  await t.save(out);
  const w = await widget(out, 'Clinical basis');
  near(w.rect.x, 152, 1, 'saved left'); near(w.rect.height, 39, 1, 'saved height'); near(w.rect.width, 417, 0.5, 'saved width');
  ok(w.text === TWO + '\nThird line: OT 5x/week.', 'saved value: ' + JSON.stringify(w.text));
  near(w.bbox[3] - w.bbox[1], w.rect.height, 0.5, 'the appearance is as tall as the field');
  ok(/Third line/.test(execFileSync('pdftotext', [out, '-'], { encoding: 'utf8' })), 'the saved appearance has no third line');
  const other = await widget(out, 'Resident name');
  ok(other.text === 'Dawn Example' && Math.abs(other.rect.x - 24) < 0.5, 'another field changed: ' + JSON.stringify(other));
  ok(!t.errors().filter((l) => /error/i.test(l)).length, t.errors().join('\n'));
  await t.close();

  // ---------- opened again ----------
  const t2 = await launch(out);
  await t2.tool('text');
  await t2.win.locator('.form-fields.edit .form-input[aria-label="Clinical basis"]').waitFor({ timeout: 20000 });
  const b2 = await t2.eval(() => { const f = window.__ls.formMode.layers.values().next().value.fields.find((g) => g.name === 'Clinical basis'); return [f.x, f.y, f.w, f.h].map(Math.round); });
  ok(JSON.stringify(b2) === JSON.stringify([152, 127, 417, 39]), 'reopened field box: ' + JSON.stringify(b2));
  await t2.close();
};
