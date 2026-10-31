// Fixtures for document-structure export tests (layers, annotations, forms,
// catalog entries, ICC-tagged images). node test/fixtures/gen/structure.mjs
import { PDFDocument, PDFName, PDFString, PDFHexString, StandardFonts, rgb, degrees } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
const out = (f) => new URL('../' + f, import.meta.url);
const N = PDFName.of;

// Two layered PDFs: a hidden group must stay hidden after Save, also when
// pages of both are in one document.
async function layered(file, { baseOff, color }) {
  const d = await PDFDocument.create();
  const p = d.addPage([300, 200]);
  const hidden = d.context.register(d.context.obj({ Type: 'OCG', Name: PDFString.of('Hidden ' + file) }));
  const shown = d.context.register(d.context.obj({ Type: 'OCG', Name: PDFString.of('Shown ' + file) }));
  const D = baseOff ? { BaseState: 'OFF', ON: [shown], Order: [hidden, shown] } : { OFF: [hidden], Order: [hidden, shown] };
  d.catalog.set(N('OCProperties'), d.context.obj({ OCGs: [hidden, shown], D }));
  p.node.set(N('Resources'), d.context.obj({ Properties: { H: hidden, S: shown } }));
  const ops = `/OC /H BDC ${color} rg 30 30 200 120 re f EMC\n/OC /S BDC 0 0.6 0 rg 240 150 50 40 re f EMC\n`;
  p.node.set(N('Contents'), d.context.register(d.context.flateStream(ops)));
  writeFileSync(out(file), await d.save());
}
await layered('struct_layers.pdf', { baseOff: false, color: '0 0 1' });
await layered('struct_layers_b.pdf', { baseOff: true, color: '1 0 0' });

// Annotations, form fields and document-level catalog entries.
{
  const d = await PDFDocument.create();
  d.setTitle('Structure fixture');
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p1 = d.addPage([400, 500]);
  const p2 = d.addPage([400, 500]);
  p1.drawText('ORIGINAL SECRET', { x: 40, y: 410, size: 18, font });
  p2.drawText('PAGE TWO', { x: 40, y: 410, size: 18, font });
  const ctx = d.context;
  const annot = (page, dict) => page.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', P: page.ref, ...dict })));
  // blue stamp whose appearance needs /BBox + /Matrix to land on /Rect [40 400 200 440]
  const stamp = ctx.register(ctx.flateStream('0 0 1 rg 10 10 80 40 re f', { Type: 'XObject', Subtype: 'Form', BBox: [10, 10, 90, 50], Matrix: [2, 0, 0, 1, -20, -10], Resources: {} }));
  annot(p1, { Subtype: 'Stamp', Rect: [40, 400, 200, 440], F: 4, Contents: PDFString.of('Old approval'), AP: { N: stamp } });
  // screen-only (no Print flag) red square
  const red = ctx.register(ctx.flateStream('1 0 0 rg 0 0 80 40 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 80, 40], Resources: {} }));
  annot(p1, { Subtype: 'Square', Rect: [250, 300, 330, 340], F: 0, AP: { N: red } });
  // link far from any edit
  annot(p1, { Subtype: 'Link', Rect: [40, 100, 140, 120], Border: [0, 0, 0], A: { S: 'URI', URI: PDFString.of('https://example.com/') } });
  const form = d.getForm();
  const field = (name, text, page, box) => {
    const f = form.createTextField(name);
    f.setText(text);
    f.addToPage(page, box);
  };
  field('erase', 'OLD FORM', p1, { x: 40, y: 250, width: 180, height: 40 });
  field('keep', 'KEEP ME', p1, { x: 150, y: 200, width: 180, height: 40 });
  field('page2', 'SECOND', p2, { x: 50, y: 50, width: 200, height: 40 });
  form.acroForm.dict.set(N('DA'), PDFString.of('/Helv 0 Tf 0 g'));
  form.acroForm.dict.set(N('DR'), ctx.obj({ Font: { Helv: font.ref } }));

  const cat = d.catalog;
  cat.set(N('Lang'), PDFString.of('en-US'));
  cat.set(N('ViewerPreferences'), ctx.obj({ DisplayDocTitle: true }));
  cat.set(N('PageLabels'), ctx.obj({ Nums: [0, { S: 'r' }] }));
  cat.set(N('MarkInfo'), ctx.obj({ Marked: true }));
  cat.set(N('Names'), ctx.obj({ Dests: { Names: [PDFString.of('second'), [p2.ref, 'Fit']] } }));
  const outline = ctx.nextRef();
  const item = ctx.register(ctx.obj({ Title: PDFString.of('Page two'), Parent: outline, Dest: [p2.ref, 'Fit'] }));
  ctx.assign(outline, ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
  cat.set(N('Outlines'), outline);
  cat.set(N('OpenAction'), ctx.obj([p1.ref, 'Fit']));
  annot(p2, { Subtype: 'Link', Rect: [40, 100, 140, 120], Border: [0, 0, 0], A: { S: 'GoTo', D: [p1.ref, 'Fit'] } });
  const xmp = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">Structure fixture</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
  cat.set(N('Metadata'), ctx.register(ctx.stream(xmp, { Type: 'Metadata', Subtype: 'XML' })));
  const srgb = readFileSync('/System/Library/ColorSync/Profiles/sRGB Profile.icc');
  const prof = ctx.register(ctx.flateStream(srgb, { N: 3 }));
  cat.set(N('OutputIntents'), ctx.obj([{ Type: 'OutputIntent', S: 'GTS_PDFA1', OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2.1'), DestOutputProfile: prof }]));
  writeFileSync(out('struct_forms.pdf'), await d.save());
}

// Small filled boxes (q cm re f Q) before and between text lines: pdf.js merges
// these when rendering, so render and getOperatorList() indices differ.
{
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([612, 792]);
  const boxes = (y) => Array.from({ length: 6 }, (_, i) => `q 1 0 0 1 ${72 + i * 20} ${y} cm 0 0 10 10 re f Q`).join('\n');
  const line = (y, s) => `BT /F1 14 Tf 72 ${y} Td (${s}) Tj ET`;
  const ops = [boxes(740), line(700, 'Opening line of the letter'), boxes(670), line(640, 'Dear Eleanor Vance, hello'), boxes(610), line(580, 'Closing line stays exactly put')].join('\n');
  p.node.set(N('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  p.node.set(N('Contents'), d.context.register(d.context.flateStream(ops)));
  writeFileSync(out('struct_paths.pdf'), await d.save());
}

// Invisible OCR-style text: one line inside a form XObject (as Acrobat/ABBYY
// OCR writes it) and one directly in the page, one Tj per word, plus visible text.
{
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([612, 792]);
  const words = (y, list, tr) => {
    let x = 72;
    return `BT ${tr} Tr /F1 14 Tf ` + list.map((w) => { const op = `1 0 0 1 ${x} ${y} Tm (${w}) Tj`; x += font.widthOfTextAtSize(w + ' ', 14); return op; }).join(' ') + ' ET';
  };
  const ocr = d.context.register(d.context.flateStream(words(650, ['Hidden', 'gamma', 'delta'], 3), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792], Resources: { Font: { F1: font.ref } } }));
  p.node.set(N('Resources'), d.context.obj({ Font: { F1: font.ref }, XObject: { OCR: ocr } }));
  // like a scan: the visible ink of 'zeta' sits 4 pt below its OCR text
  const zx = 72 + font.widthOfTextAtSize('Plain epsilon ', 14);
  const ops = [words(700, ['Visible', 'alpha', 'beta'], 0), '0.85 g 60 590 300 80 re f 0 g', '/OCR Do', words(600, ['Plain', 'epsilon', 'zeta'], 3), `BT 0 Tr /F1 14 Tf 1 0 0 1 ${zx} 596 Tm (zeta) Tj ET`].join('\n');
  p.node.set(N('Contents'), d.context.register(d.context.flateStream(ops)));
  writeFileSync(out('struct_ocrform.pdf'), await d.save());
}

// Stamps in optional content: hidden by an /OFF layer, hidden by a membership
// dictionary (OCMD) over it, and shown by an /ON layer.
{
  const d = await PDFDocument.create();
  const p = d.addPage([400, 500]);
  const ctx = d.context;
  const off = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of('Off layer') }));
  const on = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of('On layer') }));
  const ocmd = ctx.register(ctx.obj({ Type: 'OCMD', OCGs: [off], P: 'AnyOn' }));
  d.catalog.set(N('OCProperties'), ctx.obj({ OCGs: [off, on], D: { OFF: [off], Order: [off, on] } }));
  const stamp = (rect, color, oc) => {
    const ap = ctx.register(ctx.flateStream(`${color} rg 0 0 160 40 re f`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 160, 40], Resources: {} }));
    p.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: rect, F: 4, OC: oc, AP: { N: ap } })));
  };
  stamp([40, 400, 200, 440], '0 0 1', off);
  stamp([40, 300, 200, 340], '0 0.6 0', ocmd);
  stamp([40, 200, 200, 240], '1 0 0', on);
  writeFileSync(out('struct_ocannot.pdf'), await d.save());
}

// One field with a widget on each of two pages.
{
  const d = await PDFDocument.create();
  const p1 = d.addPage([400, 500]), p2 = d.addPage([400, 500]);
  const f = d.getForm().createTextField('shared');
  f.setText('BOTH PAGES');
  f.addToPage(p1, { x: 50, y: 50, width: 200, height: 40 });
  f.addToPage(p2, { x: 50, y: 50, width: 200, height: 40 });
  writeFileSync(out('struct_kids.pdf'), await d.save());
}

// A filled text field without an appearance stream (/NeedAppearances true):
// viewers draw it from /V and /DA.
{
  const d = await PDFDocument.create();
  const p = d.addPage([400, 500]);
  const form = d.getForm();
  const f = form.createTextField('noap');
  f.setText('NO APPEARANCE');
  f.addToPage(p, { x: 50, y: 300, width: 250, height: 40 });
  form.acroForm.dict.set(N('NeedAppearances'), d.context.obj(true));
  form.acroForm.dict.set(N('DR'), d.context.obj({ Font: { Helv: (await d.embedFont(StandardFonts.Helvetica)).ref } }));
  await d.save(); // let pdf-lib finish the field, then strip its appearance
  for (const w of f.acroField.getWidgets()) w.dict.delete(N('AP'));
  f.acroField.dict.set(N('DA'), PDFString.of('/Helv 18 Tf 0 g'));
  writeFileSync(out('struct_noap.pdf'), await d.save({ updateFieldAppearances: false }));
}

// Calculated fields: output = input * 2, total = SUM(input, output), with /CO.
for (const [file, input] of [['struct_calc_a.pdf', '5'], ['struct_calc_b.pdf', '7']]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 500]);
  const form = d.getForm();
  const field = (name, value, y, js) => {
    const f = form.createTextField(name);
    f.setText(value);
    f.addToPage(p, { x: 50, y, width: 200, height: 30 });
    if (js) f.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of(js) } }));
    return f.acroField.ref;
  };
  field('input', input, 400);
  const o = field('output', String(input * 2), 300, 'event.value = this.getField("input").value * 2;');
  const t = field('total', String(input * 3), 200, 'AFSimple_Calculate("SUM", new Array ("input", "output"));');
  form.acroForm.dict.set(N('CO'), d.context.obj([o, t]));
  writeFileSync(out(file), await d.save());
}

// Buttons without appearance streams: a check box whose on-state is
// /Approved, a radio group with A selected, an empty signature field.
{
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const form = d.getForm();
  const cb = form.createCheckBox('agree');
  cb.addToPage(p, { x: 50, y: 300, width: 40, height: 40 });
  cb.check();
  cb.acroField.dict.set(N('V'), N('Approved'));
  for (const w of cb.acroField.getWidgets()) w.dict.set(N('AS'), N('Approved')), w.dict.delete(N('AP'));
  const rg = form.createRadioGroup('choice');
  rg.addOptionToPage('A', p, { x: 140, y: 300, width: 40, height: 40 });
  rg.addOptionToPage('B', p, { x: 210, y: 300, width: 40, height: 40 });
  rg.select('A');
  for (const w of rg.acroField.getWidgets()) w.dict.delete(N('AP'));
  const sig = d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('sig'), Rect: [50, 100, 250, 150], F: 4, P: p.ref }));
  p.node.addAnnot(sig);
  form.acroForm.dict.set(N('Fields'), d.context.obj([...form.acroForm.dict.lookup(N('Fields')).asArray(), sig]));
  form.acroForm.dict.set(N('NeedAppearances'), d.context.obj(true));
  writeFileSync(out('struct_buttons.pdf'), await d.save({ updateFieldAppearances: false }));
}

// One field on two pages: page 1 has a Courier-Bold appearance, page 2 none.
{
  const d = await PDFDocument.create();
  const p1 = d.addPage([400, 400]), p2 = d.addPage([400, 400]);
  const form = d.getForm();
  const f = form.createTextField('shared');
  f.setText('ORIGINAL');
  f.addToPage(p1, { x: 50, y: 300, width: 260, height: 45 });
  f.addToPage(p2, { x: 50, y: 300, width: 260, height: 45 });
  f.updateAppearances(await d.embedFont(StandardFonts.CourierBold));
  f.acroField.getWidgets()[1].dict.delete(N('AP'));
  form.acroForm.dict.set(N('NeedAppearances'), d.context.obj(true));
  writeFileSync(out('struct_mixedap.pdf'), await d.save({ updateFieldAppearances: false }));
}

// Document JavaScript used by a field calculation, open and close actions,
// and a field literally named SUM next to AFSimple_Calculate("SUM", ...).
// The b copy has an explicitly empty /CO.
for (const [file, n, co] of [['struct_docjs_a.pdf', 10, true], ['struct_docjs_b.pdf', 20, false]]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const form = d.getForm();
  const field = (name, value, y, js) => {
    const f = form.createTextField(name);
    f.setText(value);
    f.addToPage(p, { x: 50, y, width: 100, height: 30 });
    if (js) f.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of(js) } }));
    return f.acroField.ref;
  };
  field('input', String(n), 340);
  const o = field('output', String(2 * n), 290, 'event.value = doubleInput();');
  field('SUM', '1', 240);
  const t = field('total', String(2 * n + 1), 190, 'AFSimple_Calculate("SUM", new Array ("output", "SUM"));');
  const js = (code) => d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of(code) }));
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), js('function doubleInput() { return this.getField("input").value * 2; }')] } }));
  d.catalog.set(N('OpenAction'), d.context.obj([p.ref, 'Fit']));
  d.catalog.set(N('AA'), d.context.obj({ WC: js('console.println("closing");') }));
  form.acroForm.dict.set(N('CO'), d.context.obj(co ? [o, t] : []));
  writeFileSync(out(file), await d.save());
}

// Document scripts that collide when combined: a function expression and a
// declaration of the same name, an object key with that name;
// attachments with the same key, an /AP name tree, /AF.
for (const [file, js, calc, input] of [
  ['struct_js_a.pdf', 'var twice = function() { return this.getField("input").value * 2; };', 'event.value = twice();', '5'],
  ['struct_js_b.pdf', 'function twice() { return 20; } var obj = { twice: 7 }; // twice()', 'event.value = obj.twice + twice();', '9'],
]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const ctx = d.context;
  const form = d.getForm();
  const i = form.createTextField('input');
  i.setText(input);
  i.addToPage(p, { x: 50, y: 300, width: 100, height: 30 });
  const o = form.createTextField('output');
  o.addToPage(p, { x: 50, y: 250, width: 100, height: 30 });
  o.acroField.dict.set(N('AA'), ctx.obj({ C: { S: 'JavaScript', JS: PDFString.of(calc) } }));
  const spec = (name, text) => ctx.register(ctx.obj({ Type: 'Filespec', F: PDFString.of(name), UF: PDFString.of(name), EF: { F: ctx.register(ctx.stream(text, { Type: 'EmbeddedFile' })) } }));
  const names = { JavaScript: { Names: [PDFString.of('helpers'), ctx.register(ctx.obj({ S: 'JavaScript', JS: PDFString.of(js) }))] }, EmbeddedFiles: { Names: [PDFString.of('notes.txt'), spec('notes.txt', `notes from ${file}`)] } };
  if (file.endsWith('b.pdf')) {
    names.AP = { Names: [PDFString.of('stampB'), ctx.register(ctx.flateStream('0 0 1 rg 0 0 10 10 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10] }))] };
    d.catalog.set(N('AF'), ctx.obj([spec('source.xml', '<b/>')]));
  }
  d.catalog.set(N('Names'), ctx.obj(names));
  writeFileSync(out(file), await d.save());
}

// Seven invisible (Tr 3) words in one text-show operator, as some OCR writes lines.
{
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([612, 792]);
  p.node.set(N('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  p.node.set(N('Contents'), d.context.register(d.context.flateStream('0.85 g 60 640 480 50 re f\nBT 3 Tr /F1 18 Tf 72 660 Td (one two three four five six seven) Tj ET')));
  writeFileSync(out('struct_ocrline.pdf'), await d.save());
}

// An invisible OCR word over its scanned ink (black bars), to erase half of.
{
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([400, 200]);
  p.node.set(N('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  const w = font.widthOfTextAtSize('SEARCHABLE', 24);
  p.node.set(N('Contents'), d.context.register(d.context.flateStream(`0 g 40 100 ${w} 17 re f\nBT 3 Tr /F1 24 Tf 40 100 Td (SEARCHABLE) Tj ET`)));
  writeFileSync(out('struct_ocrink.pdf'), await d.save());
}

// Scripts that a naive renamer breaks: a regex right after if(...), template
// substitutions, methods named like the function, a shorthand property; the
// b field script already uses f_2.
for (const [file, js, calc] of [
  ['struct_jsx_a.pdf', 'function f(){return 10;} var g = 1;', 'event.value = f();'],
  ['struct_jsx_b.pdf', 'function f(){return 20;} var g = 20; var r1; if(true) /f/.source && (r1=f()); var r2=`<${f()}${`[${g}]`}>`; var o={f: 7}; function h(){return f();} var sh={g}; var r3=[o.f, h(), sh.g].join();', 'var f_2 = 99; event.value = f() + f_2;'],
]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const form = d.getForm();
  const o = form.createTextField('output');
  o.addToPage(p, { x: 50, y: 250, width: 100, height: 30 });
  o.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of(calc) } }));
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of(js) }))] } }));
  writeFileSync(out(file), await d.save());
}

// Named destinations: a string one in the name tree and a name one in /Dests,
// both on page 2, links on page 1 to each, and an open action by name.
for (const file of ['struct_dest_a.pdf', 'struct_dest_b.pdf']) {
  const d = await PDFDocument.create();
  const p1 = d.addPage([400, 400]), p2 = d.addPage([400, 400]);
  const ctx = d.context;
  d.catalog.set(N('Names'), ctx.obj({ Dests: { Names: [PDFString.of('target'), [p2.ref, 'Fit']] } }));
  d.catalog.set(N('Dests'), ctx.obj({ chapter: [p2.ref, 'Fit'] }));
  d.catalog.set(N('OpenAction'), ctx.obj({ S: 'GoTo', D: PDFString.of('target') }));
  for (const [y, link] of [[300, { A: { S: 'GoTo', D: PDFString.of('target') } }], [200, { Dest: 'chapter' }]]) {
    p1.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [40, y, 200, y + 30], Border: [0, 0, 0], ...link })));
  }
  writeFileSync(out(file), await d.save());
}

// Invisible KEEPWORD over gray glyph-shaped ink with a black underline (a
// scan of gray print), to erase the lower part and the underline of.
{
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([400, 200]);
  p.node.set(N('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  let x = 40;
  const ink = [];
  for (const ch of 'KEEPWORD') {
    const w = font.widthOfTextAtSize(ch, 30);
    ink.push(`${x + 0.1 * w} 100 ${0.8 * w} 21 re`);
    x += w;
  }
  p.node.set(N('Contents'), d.context.register(d.context.flateStream(`0.6 g ${ink.join(' ')} f 0 g 40 94 ${x - 40} 3 re f\nBT 3 Tr /F1 30 Tf 40 100 Td (KEEPWORD) Tj ET`)));
  writeFileSync(out('struct_ocrgray.pdf'), await d.save());
}

// ' and " show invisible text, then a visible line below that must not move.
{
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([400, 200]);
  p.node.set(N('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  p.node.set(N('Contents'), d.context.register(d.context.flateStream("BT /F1 30 Tf 3 Tr 40 TL 20 180 Td (KEEPWORD) ' 0 0 (QUOTED) \" 0 Tr (VISIBLE) ' ET")));
  writeFileSync(out('struct_quote.pdf'), await d.save());
}

// Scripts the old tokenizer broke (regex after a block and at the start of
// ${...}, comments before keys and methods, shorthand after &&, destructuring),
// and one document whose script doesn't parse at all.
for (const [file, js] of [
  ['struct_jsy_b.pdf', 'function f(){return 20;} var g=6; var r1=false; if(true){} /f/.source && (r1=true); var r2=`${/f/.source}`; var o={f /*c*/: 3, g /*c*/: 4}; var o2=true && {g}; var h = ({f: 5}).f; var r3=[r1, r2, o.f, o.g, o2.g, h].join();'],
  ['struct_jsz.pdf', 'function f(){return 30;} var = ;'],
]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const form = d.getForm();
  const o = form.createTextField('output');
  o.addToPage(p, { x: 50, y: 250, width: 100, height: 30 });
  o.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of('event.value = f();') } }));
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of(js) }))] } }));
  writeFileSync(out(file), await d.save());
}

// Links to other files and the web: never this document's business.
{
  const d = await PDFDocument.create();
  const p = d.addPage([300, 300]);
  const ctx = d.context;
  for (const [y, A] of [[200, { S: 'GoToR', F: PDFString.of('appendix.pdf'), D: PDFString.of('section') }], [150, { S: 'URI', URI: PDFString.of('https://example.com/') }], [100, { S: 'Launch', F: PDFString.of('notes.txt') }]]) {
    p.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [10, y, 100, y + 30], Border: [0, 0, 0], A })));
  }
  writeFileSync(out('struct_remote.pdf'), await d.save());
}

// OCR lines over scanned ink: two close lines (erase the lower, the upper
// stays), light-gray print with a black underline (erase the lower part and
// underline: it stays), and a word on a gray band (erase it: it goes).
{
  const ocr = async (file, draw) => {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    const p = d.addPage([400, 200]);
    p.node.set(N('Resources'), d.context.obj({ Font: { F1: font.ref } }));
    const bars = (word, x, y, size) => {
      const out = [];
      for (const ch of word) {
        const w = font.widthOfTextAtSize(ch, size);
        out.push(`${x + 0.1 * w} ${y} ${0.8 * w} ${size * 0.7} re`);
        x += w;
      }
      return { re: out.join(' '), end: x };
    };
    p.node.set(N('Contents'), d.context.register(d.context.flateStream(draw(bars))));
    writeFileSync(out(file), await d.save());
  };
  await ocr('struct_ocrlines.pdf', (bars) => `0 g ${bars('UPPERLINE', 40, 120, 30).re} ${bars('LOWERLINE', 40, 93, 30).re} f\nBT 3 Tr /F1 30 Tf 40 120 Td (UPPERLINE) Tj 0 -27 Td (LOWERLINE) Tj ET`);
  // pale upper line whose OCR text is skewed 3 degrees (deskewed scans), lower line black
  const c = Math.cos((-3 * Math.PI) / 180).toFixed(5), sn = Math.sin((-3 * Math.PI) / 180).toFixed(5);
  await ocr('struct_ocrskew.pdf', (bars) => `0.86 g ${bars('UPPERLINE', 40, 120, 30).re} f 0 g ${bars('LOWERLINE', 40, 93, 30).re} f\nBT 3 Tr /F1 30 Tf ${c} ${sn} ${-sn} ${c} 40 120 Tm (UPPERLINE) Tj 1 0 0 1 40 93 Tm (LOWERLINE) Tj ET`);
  await ocr('struct_ocrlight.pdf', (bars) => { const k = bars('KEEPWORD', 40, 100, 30); return `0.86 g ${k.re} f 0 g 40 94 ${k.end - 40} 3 re f\nBT 3 Tr /F1 30 Tf 40 100 Td (KEEPWORD) Tj ET`; });
  // (its OCR text sits 2 pt above the print, as OCR text does)
  await ocr('struct_ocrband.pdf', (bars) => `0.47 g 30 88 230 45 re f 0 g ${bars('REMOVEWORD', 40, 100, 30).re} f\nBT 3 Tr /F1 30 Tf 40 102 Td (REMOVEWORD) Tj ET`);
}

// A tesseract-OCR'd scan (GlyphLessFont layer) shown with /Rotate 270, like
// the scanned pages of real audit packets.
{
  const d = await PDFDocument.load(readFileSync(out('scanned_ocr.pdf')));
  d.removePage(1);
  d.getPage(0).setRotation(degrees(270));
  writeFileSync(out('struct_ocrrot.pdf'), await d.save());
}

// Two close OCR lines on a scan (after a reviewer's test): pale KEEPWORD with
// black REMOVEWORD `gap` pt below, rendered by Ghostscript into the image,
// and the invisible text of both lines on top.
for (const gap of [8, 11]) {
  const base = await PDFDocument.create();
  const bp = base.addPage([300, 200]);
  const ctx = base.context;
  bp.node.set(N('Resources'), ctx.obj({ Font: { F: ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' })) } }));
  bp.node.set(N('Contents'), ctx.register(ctx.flateStream(`BT /F 10 Tf .862745 g 40 100 Td (KEEPWORD) Tj 0 g 0 ${-gap} Td (REMOVEWORD) Tj ET`)));
  const tmp = join(tmpdir(), `ls-ocrnear-${gap}`);
  writeFileSync(tmp + '.pdf', await base.save());
  execFileSync('gs', ['-q', '-sDEVICE=png16m', '-r144', '-o', tmp + '.png', tmp + '.pdf']);
  const d = await PDFDocument.create();
  const p = d.addPage([300, 200]);
  const f = await d.embedFont(StandardFonts.Helvetica);
  p.drawImage(await d.embedPng(readFileSync(tmp + '.png')), { x: 0, y: 0, width: 300, height: 200 });
  p.node.set(N('Resources'), d.context.obj({ ...Object.fromEntries(p.node.Resources().entries().map(([k, v]) => [k.asString().slice(1), v])), Font: { F1: f.ref } }));
  p.node.addContentStream(d.context.register(d.context.flateStream(`BT 3 Tr /F1 10 Tf 40 100 Td (KEEPWORD) Tj 0 ${-gap} Td (REMOVEWORD) Tj ET`)));
  writeFileSync(out(`struct_ocrnear_${gap}.pdf`), await d.save());
}

// Scope: a later document's globals clash, its
// locals with the same names must stay; one using eval is left alone.
for (const [file, js, calc] of [
  ['struct_scope_a.pdf', 'var f = 10; var g = 1;', 'event.value = f + g;'],
  ['struct_scope_b.pdf', 'var f = 20; var g = 2; function loc(f) { return f; } function cat() { try { throw 5; } catch (f) { f = 6; } return 5; } var r = [loc(7), cat(), f, g].join();', 'event.value = f + g;'],
  ['struct_scope_c.pdf', 'var f = 30; var r2 = eval("f");', 'event.value = f;'],
]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const form = d.getForm();
  const o = form.createTextField('output');
  o.addToPage(p, { x: 50, y: 250, width: 100, height: 30 });
  o.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of(calc) } }));
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of(js) }))] } }));
  writeFileSync(out(file), await d.save());
}

// Visible glyphs whose ink reaches past their advance and cap height: an
// accent above an erase, a Type3 glyph drawn beyond its advance.
{
  const d = await PDFDocument.create();
  const p = d.addPage([300, 300]);
  const ctx = d.context;
  const helv = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' }));
  p.node.set(N('Resources'), ctx.obj({ Font: { F: helv } }));
  p.node.set(N('Contents'), ctx.register(ctx.flateStream('BT /F 40 Tf 40 100 Td (\\301  B) Tj ET')));
  writeFileSync(out('struct_accent.pdf'), await d.save());
}
{
  const d = await PDFDocument.create();
  const p = d.addPage([300, 200]);
  const ctx = d.context;
  const A = ctx.register(ctx.flateStream('600 0 0 0 1800 800 d1 0 0 500 700 re f 1500 0 300 700 re f'));
  const B = ctx.register(ctx.flateStream('600 0 0 0 600 800 d1 0 0 500 700 re f'));
  const font = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 1800, 800], FontMatrix: [0.001, 0, 0, 0.001, 0, 0], CharProcs: { A, B }, Encoding: { Type: 'Encoding', Differences: [65, 'A', 'B'] }, FirstChar: 65, LastChar: 66, Widths: [600, 600], Resources: {} }));
  p.node.set(N('Resources'), ctx.obj({ Font: { F: font } }));
  p.node.set(N('Contents'), ctx.register(ctx.flateStream('BT /F 20 Tf 1 0 0 1 30 100 Tm [(A) -5000 (B)] TJ ET')));
  writeFileSync(out('struct_type3.pdf'), await d.save());
}

// More glyphs an erase must not cut short: a TJ with a comment between its
// elements, Type3 fonts whose FontMatrix shears their ink up and right, and
// outlined text whose stroke reaches past the font's box.
for (const [file, fm, content] of [
  ['struct_tjcomment.pdf', null, 'BT /F 20 Tf 1 0 0 1 50 100 Tm [(A) % 1000\n -5000 (B)] TJ ET'],
  ['struct_type3_shear.pdf', [0.001, 0.003, 0, 0.001, 0, 0], 'BT /F 20 Tf 1 0 0 1 30 100 Tm [(A) -5000 (B)] TJ ET'],
  ['struct_type3_skew.pdf', [0.001, 0.001, 0, 0.001, 0, 0], 'BT /F 20 Tf 1 0 0 1 30 100 Tm [(A) -5000 (B)] TJ ET'],
  ['struct_stroke.pdf', null, '30 w BT /F 20 Tf 1 Tr 1 0 0 1 50 100 Tm [(A) -5000 (B)] TJ ET'],
]) {
  const d = await PDFDocument.create();
  const p = d.addPage([300, 200]);
  const ctx = d.context;
  const font = fm
    ? ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 1800, 800], FontMatrix: fm, CharProcs: { A: ctx.register(ctx.flateStream('600 0 0 0 1800 800 d1 0 0 500 700 re f 1500 0 300 700 re f')), B: ctx.register(ctx.flateStream('600 0 0 0 600 800 d1 0 0 500 700 re f')) }, Encoding: { Type: 'Encoding', Differences: [65, 'A', 'B'] }, FirstChar: 65, LastChar: 66, Widths: [600, 600], Resources: {} }))
    : ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }));
  p.node.set(N('Resources'), ctx.obj({ Font: { F: font } }));
  p.node.set(N('Contents'), ctx.register(ctx.flateStream(content)));
  writeFileSync(out(file), await d.save());
}

// A later document summing the values of a getArray() in a loop: renamed.
{
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const o = d.getForm().createTextField('output');
  o.addToPage(p, { x: 50, y: 250, width: 100, height: 30 });
  o.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of('event.value = f();') } }));
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of('function f(){ var fl = this.getField("output"); var a = fl.getArray(); var total = 0; for (var i = 0; i < a.length; i++) total += a[i].value; return total; }') }))] } }));
  writeFileSync(out('struct_arr_b.pdf'), await d.save());
}

// Later documents whose field "output" is renamed but whose scripts don't
// clash: one builds the field name at run time (Save warns), one names it in
// a template and a resetForm list (both follow).
for (const [file, js] of [
  ['struct_dynfield_b.pdf', 'var k = "output"; function show(){ return getField(k).value; }'],
  ['struct_tplfield_b.pdf', 'function show(){ return getField(`output`).value; } function clear(){ this.resetForm(["output"]); }'],
]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  d.getForm().createTextField('output').addToPage(p, { x: 50, y: 250, width: 100, height: 30 });
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of(js) }))] } }));
  writeFileSync(out(file), await d.save());
}

// Later documents with a field "output" (renamed after struct_scope_a) and no
// clashing script names whose calculation observes the field's name: they
// must warn like a clash. The last only sets the field's look: it doesn't.
for (const [tag, calc] of [
  ['targetname', 'event.value = event.targetName.length;'],
  ['name', 'event.value = this.getField("output").name.length;'],
  ['alias', 'var q = this.getField("output"); var z = q; event.value = z.value;'],
  ['doc', 'event.value = this.getField("output").doc.numPages;'],
  ['arrname', 'event.value = this.getField("output").getArray()[0].name.length;'],
  ['computed', 'event.value = this["getField"]("output").value;'],
  ['toggle', 'this.getField("output").hidden = true; this.getField("output").readonly = true;'],
]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const o = d.getForm().createTextField('output');
  o.addToPage(p, { x: 50, y: 250, width: 100, height: 30 });
  o.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of(calc) } }));
  writeFileSync(out(`struct_obs_${tag}.pdf`), await d.save());
}

// resetForm() with no list, in documents combined into one form (c has no
// fields), and a field whose name has a comma, read by getField and listed in
// an AFSimple_Calculate string.
for (const [file, fieldsOf, js, calc] of [
  ['struct_reset_a.pdf', [['input', 'A']], 'function clearA(){ this.resetForm(); }'],
  ['struct_reset_b.pdf', [['input', 'B'], ['other', 'O']], 'function clearB(){ this.resetForm(); }'],
  ['struct_reset_c.pdf', [], 'function clearC(){ this.resetForm(); }'],
  ['struct_comma_a.pdf', [['input,other', '5']]],
  ['struct_comma_b.pdf', [['input,other', '7'], ['result', '']], null, 'event.value = this.getField("input,other").value;'],
  ['struct_comma_c.pdf', [['input,other', '7'], ['result', '']], null, 'AFSimple_Calculate("SUM", "input,other");'],
]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  fieldsOf.forEach(([name, value], k) => {
    const f = d.getForm().createTextField(name);
    f.setText(value);
    f.addToPage(p, { x: 50, y: 300 - 50 * k, width: 100, height: 30 });
    if (name === 'result') f.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of(calc) } }));
  });
  if (js) d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of(js) }))] } }));
  writeFileSync(out(file), await d.save());
}

// A template field list for AFSimple_Calculate; a first document resetting
// its form from its open action, page open action and a link; a first
// document resetting through eval.
{
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  ['output', 'other', 'total'].forEach((name, k) => d.getForm().createTextField(name).addToPage(p, { x: 50, y: 300 - 50 * k, width: 100, height: 30 }));
  d.getForm().getTextField('total').acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of('AFSimple_Calculate("SUM", `output,other`);') } }));
  writeFileSync(out('struct_tplsum_b.pdf'), await d.save());
}
for (const [file, eval_] of [['struct_resetoa_a.pdf', false], ['struct_evalreset_a.pdf', true]]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const f = d.getForm().createTextField('input');
  f.setText('A');
  f.addToPage(p, { x: 50, y: 300, width: 100, height: 30 });
  const js = (code) => d.context.obj({ S: 'JavaScript', JS: PDFString.of(code) });
  if (eval_) f.acroField.dict.set(N('AA'), d.context.obj({ C: js('eval("this.resetForm()");') }));
  else {
    d.catalog.set(N('OpenAction'), js('this.resetForm();'));
    p.node.set(N('AA'), d.context.obj({ O: js('this.resetForm();') }));
    p.node.addAnnot(d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [50, 50, 150, 80], Border: [0, 0, 0], A: js('this.resetForm();') })));
  }
  writeFileSync(out(file), await d.save());
}

// A first document whose open action reads f_2 (a later f must not become
// that), and its pair; a first document resetting its form from a bookmark.
for (const [file, doc, open, calc] of [
  ['struct_oaname_a.pdf', 'function f(){return 10;}', 'var seen = typeof f_2 === "undefined" ? 5 : 123;'],
  ['struct_oaname_b.pdf', 'function f(){return 20;}', null, 'event.value = f();'],
]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const o = d.getForm().createTextField('output');
  o.addToPage(p, { x: 50, y: 250, width: 100, height: 30 });
  if (calc) o.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of(calc) } }));
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of(doc) }))] } }));
  if (open) d.catalog.set(N('OpenAction'), d.context.obj({ S: 'JavaScript', JS: PDFString.of(open) }));
  writeFileSync(out(file), await d.save());
}
{
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const f = d.getForm().createTextField('input');
  f.setText('A');
  f.addToPage(p, { x: 50, y: 300, width: 100, height: 30 });
  const ctx = d.context, root = ctx.nextRef(), item = ctx.nextRef();
  ctx.assign(item, ctx.obj({ Title: PDFString.of('Clear'), Parent: root, A: { S: 'JavaScript', JS: PDFString.of('this.resetForm();') } }));
  ctx.assign(root, ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
  d.catalog.set(N('Outlines'), root);
  writeFileSync(out('struct_bookmark_a.pdf'), await d.save());
}

// Globals declared outside a named script's own text: a first document's
// open action declaring f; a later document declaring f in a named script's
// /Next action.
{
  const d = await PDFDocument.create();
  d.getForm().createTextField('output').addToPage(d.addPage([400, 400]), { x: 50, y: 250, width: 100, height: 30 });
  d.catalog.set(N('OpenAction'), d.context.obj({ S: 'JavaScript', JS: PDFString.of('function f(){return 5;}') }));
  writeFileSync(out('struct_declopen_a.pdf'), await d.save());
}
{
  const d = await PDFDocument.create();
  const o = d.getForm().createTextField('output');
  o.addToPage(d.addPage([400, 400]), { x: 50, y: 250, width: 100, height: 30 });
  o.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of('event.value = f();') } }));
  const next = d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of('function f(){return 7;}') }));
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of('var x = 1;'), Next: next }))] } }));
  writeFileSync(out('struct_declnext_b.pdf'), await d.save());
}

// A global one document declares and the other reads without declaring it
// (combined either way round, each must keep seeing what it saw alone).
for (const [file, js, calc] of [
  ['struct_free_a.pdf', 'var total = 5;', 'event.value = total;'],
  ['struct_free_b.pdf', null, 'event.value = typeof total === "undefined" ? 7 : total;'],
  // ... but a standard name: one document binding it at all (var Math;)
  ['struct_stdmath_a.pdf', 'var Math;', 'event.value = Math.PI;'],
  ['struct_stdmath_b.pdf', null, 'event.value = typeof Math === "undefined" ? 7 : Math.PI;'],
  ['struct_stdparse_a.pdf', 'var parseInt;', 'event.value = 1;'],
  ['struct_stdparse_b.pdf', null, 'event.value = parseInt("7");'],
  // (and the less common built-ins)
  // ... and a host name no list has: a var without a value keeps the host's
  ['struct_scroll_a.pdf', null, 'event.value = typeof scrollbars === "undefined" ? 7 : 1;'],
  ['struct_scroll_b.pdf', 'var scrollbars;', 'event.value = typeof scrollbars === "undefined" ? 7 : 1;'],
  ...['Intl', 'Uint8Array', 'WeakRef', 'border', 'position', 'cursor'].flatMap((g) => [[`struct_std${g}_a.pdf`, `var ${g};`, 'event.value = 1;'], [`struct_std${g}_b.pdf`, null, `event.value = typeof ${g} === "undefined" ? 7 : 1;`]]),
]) {
  const d = await PDFDocument.create();
  const o = d.getForm().createTextField('result');
  o.addToPage(d.addPage([400, 400]), { x: 50, y: 250, width: 100, height: 30 });
  o.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of(calc) } }));
  if (js) d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of(js) }))] } }));
  writeFileSync(out(file), await d.save());
}

// Later documents with two named scripts, helpers0 and helpers1 'var f = 5;'
// (the viewer may run them in either order): helpers0 reads f (directly, in
// a function it calls), or helpers0 declares f and helpers1 reads it (Terra's
// reorder: a renamed key can make the reader run first), or
// starts calculations; and one whose form has NeedAppearances.
for (const [file, first, needApp, swap] of [
  ['struct_order_b.pdf', 'var saved = typeof f === "undefined" ? 7 : f;'],
  ['struct_order2_b.pdf', 'function peek(){ return typeof f === "undefined" ? 7 : f; } var saved = peek();'],
  ['struct_reorder_b.pdf', 'var later = f;', false, true],
  ['struct_calcfirst_b.pdf', 'calculateNow();'],
  ['struct_needapp_b.pdf', 'var other = 1;', true],
]) {
  const d = await PDFDocument.create();
  const o = d.getForm().createTextField('output');
  o.addToPage(d.addPage([400, 400]), { x: 50, y: 250, width: 100, height: 30 });
  o.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of('event.value = f;') } }));
  const js = (code) => d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of(code) }));
  const [s0, s1] = swap ? ['var f = 5;', first] : [first, 'var f = 5;'];
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers0'), js(s0), PDFString.of('helpers1'), js(s1)] } }));
  d.getForm().acroForm.dict.set(N('NeedAppearances'), d.context.obj(!!needApp));
  writeFileSync(out(file), await d.save());
}
// A constant document-level var read by field calculations, in two forms;
// and first forms whose document script starts calculations, or whose form
// has NeedAppearances (either keeps the other's var from being renamed)
for (const [file, rate, more = '', needApp = false] of [['struct_tax_a.pdf', '0.1'], ['struct_tax_b.pdf', '0.08'], ['struct_taxtrig_a.pdf', '0.1', ' calculateNow();'], ['struct_taxneed_a.pdf', '0.1', '', true]]) {
  const d = await PDFDocument.create();
  const o = d.getForm().createTextField('price');
  o.addToPage(d.addPage([400, 400]), { x: 50, y: 250, width: 100, height: 30 });
  o.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of('event.value = 100 * TAX;') } }));
  d.getForm().acroForm.dict.set(N('NeedAppearances'), d.context.obj(needApp));
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('rates'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFString.of(`var TAX = ${rate};${more}`) }))] } }));
  writeFileSync(out(file), await d.save());
}

// A first document whose script refers to a global doubleInput_2, spelled
// with an escape: a later doubleInput must not be renamed to that.
{
  const d = await PDFDocument.create();
  d.addPage([400, 400]);
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFHexString.fromText('function doubleInput() { return 1; } function probe() { return typeof doubleInput_\\u0032; }') }))] } }));
  writeFileSync(out('struct_esc_a.pdf'), await d.save());
}

// Scripts outside the subset the renamer handles: combined with a clashing
// document their identifiers must stay as they are (and Save warns); only the
// field name in getField("output") follows the renamed field.
for (const [name, js] of [
  ['defaults', 'var f=20; function run(x=f){var f=7;return x;} var result=run();'],
  ['strict', 'var f=20; function run(){"use strict"; if(true){function f(){return 7;}} return f;} var result=run();'],
  ['computedthis', 'function f(){return 20;} var result=this["f"]();'],
  ['indirecteval', 'function f(){return 20;} var result=(0,eval)("f()");'],
  ['destructuring', '({f}={f:20}); var result=f;'],
  ['forof', 'var f; for(f of [20]) {} var result=f;'],
  ['getter', 'var f=20; var o={get x(){return f;}}; var result=o.x;'],
  ['klass', 'var f=20; class K { v(){ return f; } } var result=new K().v();'],
  ['alias', 'function f(){return 20;} var g=this; var result=g.f();'],
  ['globalthis', 'function f(){return 20;} var result=globalThis.f();'],
  ['catchpattern', 'function f(){return 20;} try {throw {f:7};} catch({f}) {var result=f;}'],
  ['viewer', 'function f(){return 20;} var app={}; var result=f();'],
  ['fields', 'var f=20; var o=this; var result=f; function show(){ getField("output").value = result; }'],
  ['dynkey', 'function f(){return 20;} var d=this.getField("output").doc; var result=d[""+"f"]();'],
  ['dynname', 'function f(){return 20;} var d=event.target; var k="f"; var result=d[k]();'],
  // calls outside the allow-list: a method of an object, regex test(), what
  // reaches a document's functions through prototypes or timers, the Function
  // constructor
  ['method', 'function f(){return 20;} var o={m: function(){return 7;}}; var result=o.m()+f();'],
  ['jsx', 'function f(){return 20;} var g = 20; var r1; if(true) /f/.test("f") && (r1=f()); var r2=`<${f()}${`[${g}]`}>`; var o={f(){return 7;}, h(){return f();}, k: f}; var sh={g}; var r3=[o.f(), o.h(), o.k(), sh.g].join();'],
  ['jsy', 'function f(){return 20;} var r1=false; if(true){} /f/.test("f") && (r1=true); var r2=`${/f/.test("f")}`; var o={f /*c*/(){return 3;}, g /*c*/: f}; var o2=true && {f}; var h = ({f: 5}).f; var r3=[r1, r2, o.f(), o.g(), o2.f(), h].join();'],
  ['proto', 'function f(){return 20;} var g={__proto__:event.target}; var result=g.f();'],
  ['protoset', 'function f(){return 20;} var g={}; g.__proto__=event.target; var result=g.f();'],
  ['appkey', 'function f(){return 20;} app["setTimeOut"]("result=f()",1);'],
  ['apptimer', 'function f(){return 20;} var timer=app.setTimeOut; timer("result=f()",1);'],
  ['constructed', 'function f(){return 20;} app.setTimeOut("result="+String.fromCharCode(102)+"()",1);'],
  ['ctor', 'function f(){return 20;} var result=[].filter.constructor("return f()")();'],
  // a renamed function's new name shows to whatever reads it as a value
  ['fname', 'function f(){return 20;} var result=f.name.length;'],
  ['fstring', 'function f(){return 20;} var result=String(f).length;'],
  ['ftostring', 'function f(){return 20;} var result=f.toString().length;'],
  ['fjoin', 'function f(){return 20;} var result=[f].join("").length;'],
  ['fconcat', 'function f(){return 20;} var result=(""+f).length;'],
  ['falias', 'function f(){return 20;} var g=f; var result=g();'],
  ['ftypeof', 'function f(){return 20;} var result=typeof f;'],
  // ... and so does any function's source: a function not bound straight to a
  // name, and one whose body uses a renamed name
  ['fcond', 'var f = true ? function(){return f;} : function(){}; var result = String(f).length;'],
  ['fhelper', 'function f(){return 20;} function helper(){return f();} var result=String(helper).length;'],
  ['fhelpernum', 'var f=20; function helper(){return f;} var result=String(helper).length;'],
  ['fnarg', 'function f(){return 20;} var result=String(function(){ return f(); }).length;'],
  // an assignment's result is the function it assigns: only a whole statement
  // `g = function…;` binds one
  ['asgstring', 'function f(){return 20;} var g; var result=String(g = function(){return f();}).length;'],
  ['asgarg', 'function f(){return 20;} var g; function h(x){ return 1; } var result=h(g = function(){return f();});'],
  ['asgarray', 'function f(){return 20;} var g; var a=[g = function(){return f();}]; var result=1;'],
  ['asgobject', 'function f(){return 20;} var g; var o=({k: g = function(){return f();}}); var result=1;'],
  ['asgreturn', 'function f(){return 20;} var g; function h(){ return g = function(){return f();}; } var result=1;'],
  ['asgchain', 'function f(){return 20;} var a, b; a = b = function(){return f();}; var result=1;'],
  ['asgseq', 'function f(){return 20;} var g; (0, g = function(){return f();}); var result=1;'],
  ['asgarrow', 'function f(){return 20;} var g; var result=String(g = () => f()).length;'],
  // a function's source through a property of the document, an identifier
  // spelled with an escape (f_\u0032 is f_2), a string escape spelling f
  ['thisprop', 'function f(){return 20;} function helper(){return f();} var result=String(this.helper).length;'],
  ['escaped', 'function f(){return 20;} function helper(){function f_\\u0032(){return 9;} return f();} var result=helper();'],
  ['strescape', 'function f(){return 20;} var s="\\x66"; var result=f();'],
  // the document through a field: coerced (its toString), enumerated, spread;
  // a field coerced; event.source other than for a method call
  ['coerce', 'function f(){return 20;} function toString(){return 20;} var result=Number(getField("output").doc);'],
  ['forin', 'function f(){return 20;} var n=0; for (var key in getField("output").doc) n++; var result=n;'],
  ['spread', 'function f(){return 20;} function helper(){return f();} var x = {...getField("output").doc}; var result=String(x.helper).length;'],
  ['fieldvalue', 'function f(){return 20;} var fl=getField("output"); var result=Number(fl);'],
  ['source', 'function f(){return 20;} var result=event.source.name;'],
  // a field through another name, event[...] for target/source, the in
  // operator testing for a renamed name, delete
  ['fieldalias', 'function f(){return 20;} var x=getField("output"); var y=x; var result=String(y.doc).length;'],
  ['fieldassign', 'function f(){return 20;} var x=getField("output"); var y; y = x; var result=y.doc;'],
  ['eventkey', 'function f(){return 20;} var result=event["target"];'],
  ['eventsource', 'function f(){return 20;} var result=event["source"];'],
  ['inalias', 'function f(){return 20;} var fld=getField("output"); var alias=fld; var result=(("f_"+2) in alias.doc)?20:10;'],
  ['inevent', 'function f(){return 20;} var result=(("f_"+2) in event["target"])?20:10;'],
  ['inop', 'function f(){return 20;} var o={a:1}; var result=("f_"+2) in o;'],
  ['deleteop', 'function f(){return 20;} var o={a:1}; delete o.a; var result=1;'],
  // a clashing var that may keep the viewer's value of its name until set:
  // in a block, without a value, read before it, its value reading it
  ['blockvar', 'var f=20; if (true) { var g=2; } var result=f+g;'],
  ['uninit', 'var f; f = 20; var result=f;'],
  ['readfirst', 'var result = typeof f; var f = 5;'],
  ['selfinit', 'var f = f || 5; var result = f;'],
  // ... or after something that can run calculations first
  ['calcnow', 'calculateNow(); var f = 5; var result = f;'],
  ['fieldwritefirst', 'getField("output").value = 1; var f = 5; var result = f;'],
  ['purethrow', 'Number(1).toFixed(1000); var f = 5; var result = f;'],
  ['coerceprefix', 'var junk = ({toString: 0, valueOf: 0}) + 1; var f = 5; var result = f;'],
  ['coerceunary', 'var ignored = +({toString: 0, valueOf: 0}); var f = 5; var result = f;'],
  // an element of getArray() on a field variable or a field: only a field
  ['arrname', 'function f(){return 20;} var fld=getField("output"); var result=fld.getArray()[0].name.length;'],
  ['arrdoc', 'function f(){return 20;} var fld=getField("output"); var result=fld.getArray()[0].doc;'],
  ['arridx', 'function f(){return 20;} var i=0; var result=getField("output").getArray()[i].name;'],
  ['arralias', 'function f(){return 20;} var fld=getField("output"); var a=fld.getArray(); var b=a; var result=b[0].name;'],
  // event members other than plain values: the field's name, anything unknown
  ['targetname', 'function f(){return event.targetName.length;} var result=1;'],
  ['alerttarget', 'function f(){return 20;} app.alert(event.targetName); var result=1;'],
  ['eventunknown', 'function f(){return 20;} var result=event.foo;'],
  // field names built at run time can't follow a renamed field
  ['fieldkey', 'function f(){return 20;} var k="output"; var result=getField(k).value;'],
  ['fieldconcat', 'function f(){return 20;} var result=getField("out"+"put").value;'],
  ['fieldtemplate', 'function f(){return 20;} var x="output"; var result=getField(`${x}`).value;'],
  ['resetkey', 'function f(){return 20;} var k="output"; this.resetForm([k]); var result=1;'],
  ['sumvar', 'function f(){return 20;} var arr=new Array("output"); AFSimple_Calculate("SUM", arr); var result=1;'],
  // a document declaring a name objects look up themselves (combined with itself)
  ['reserved', 'function toString(){return "x";} var result=1;'],
]) {
  const d = await PDFDocument.create();
  const p = d.addPage([400, 400]);
  const o = d.getForm().createTextField('output');
  o.addToPage(p, { x: 50, y: 250, width: 100, height: 30 });
  o.acroField.dict.set(N('AA'), d.context.obj({ C: { S: 'JavaScript', JS: PDFString.of('event.value = result;') } }));
  d.catalog.set(N('Names'), d.context.obj({ JavaScript: { Names: [PDFString.of('helpers'), d.context.register(d.context.obj({ S: 'JavaScript', JS: PDFHexString.fromText(js) }))] } }));
  writeFileSync(out(`struct_bail_${name}.pdf`), await d.save());
}

// Adobe RGB PNG: Chromium converts (120,180,100) to about (80,181,94) sRGB.
{
  const W = 300, H = 200;
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length, 0);
    b.write(type, 4, 'latin1');
    data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(W).fill([120, 180, 100]).flat())]);
  const icc = readFileSync('/System/Library/ColorSync/Profiles/AdobeRGB1998.icc');
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('iCCP', Buffer.concat([Buffer.from('Adobe RGB (1998)\0\0', 'latin1'), deflateSync(icc)])),
    chunk('IDAT', deflateSync(Buffer.concat(Array(H).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  writeFileSync(out('struct_adobergb.png'), png);
  // gray 8- and 16-bit with the Generic Gray profile: value 128 shows as about 146
  const gray = readFileSync('/System/Library/ColorSync/Profiles/Generic Gray Profile.icc');
  for (const depth of [8, 16]) {
    const h = Buffer.alloc(13);
    h.writeUInt32BE(200, 0);
    h.writeUInt32BE(100, 4);
    h.set([depth, 0, 0, 0, 0], 8);
    const px = depth === 8 ? [128] : [128, 128];
    const line = Buffer.concat([Buffer.from([0]), Buffer.from(Array(200).fill(px).flat())]);
    writeFileSync(out(`struct_gray${depth}.png`), Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', h),
      chunk('iCCP', Buffer.concat([Buffer.from('Gray\0\0', 'latin1'), deflateSync(gray)])),
      chunk('IDAT', deflateSync(Buffer.concat(Array(100).fill(line)))),
      chunk('IEND', Buffer.alloc(0)),
    ]));
  }
}
console.log('wrote struct_layers.pdf struct_layers_b.pdf struct_forms.pdf struct_paths.pdf struct_ocrform.pdf struct_ocannot.pdf struct_kids.pdf struct_ocrline.pdf struct_noap.pdf struct_calc_a.pdf struct_calc_b.pdf struct_buttons.pdf struct_mixedap.pdf struct_docjs_a.pdf struct_docjs_b.pdf struct_js_a.pdf struct_js_b.pdf struct_ocrink.pdf struct_jsx_a.pdf struct_jsx_b.pdf struct_dest_a.pdf struct_dest_b.pdf struct_ocrgray.pdf struct_quote.pdf struct_jsy_b.pdf struct_jsz.pdf struct_remote.pdf struct_ocrlines.pdf struct_ocrskew.pdf struct_ocrlight.pdf struct_ocrband.pdf struct_ocrrot.pdf struct_ocrnear_8.pdf struct_ocrnear_11.pdf struct_scope_a.pdf struct_scope_b.pdf struct_scope_c.pdf struct_accent.pdf struct_type3.pdf struct_tjcomment.pdf struct_type3_shear.pdf struct_type3_skew.pdf struct_stroke.pdf struct_bail_*.pdf struct_esc_a.pdf struct_arr_b.pdf struct_dynfield_b.pdf struct_tplfield_b.pdf struct_obs_*.pdf struct_reset_a/b/c.pdf struct_comma_a/b/c.pdf struct_tplsum_b.pdf struct_resetoa_a.pdf struct_evalreset_a.pdf struct_oaname_a/b.pdf struct_bookmark_a.pdf struct_declopen_a.pdf struct_declnext_b.pdf struct_free_a/b.pdf struct_scroll_a/b.pdf struct_order_b.pdf struct_order2_b.pdf struct_reorder_b.pdf struct_calcfirst_b.pdf struct_needapp_b.pdf struct_tax_a/b.pdf struct_taxtrig_a.pdf struct_taxneed_a.pdf struct_stdmath_a/b.pdf struct_stdparse_a/b.pdf struct_std{Intl,Uint8Array,WeakRef,border,position,cursor}_a/b.pdf struct_adobergb.png struct_gray8.png struct_gray16.png');
