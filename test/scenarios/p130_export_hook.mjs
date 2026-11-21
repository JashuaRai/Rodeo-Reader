// registerPageExportHook: one call per output page, in page order, after the
// catalog is final (PageLabels there, the hook may set Info), with
// { out, pg, page, doc, fontCache, toPdf, sourceTextKept }. Two copies of one source
// page don't share what a hook adds; a source whose content leaves a `q` open
// (and a cm in force) still gives hooks a clean graphics state. An encrypted
// source is saved from its unlocked copy (decrypt.js; review W3-G r3, item 2), so
// its pages are copied like any other, and the hook is called for them with
// sourceTextKept true.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, py, repeatPage } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

const install = (t) => t.eval(async () => {
  const { registerPageExportHook } = await import('./js/exporter.js');
  const { StandardFonts, PDFName } = await import('./vendor/pdf-lib.mjs');
  window.__hookSeen = [];
  window.__unhook = registerPageExportHook(async ({ out, pg, page, doc, fontCache, toPdf, sourceTextKept }) => {
    const n = window.__hookSeen.length;
    let f = fontCache.get('test:helv');
    if (!f) fontCache.set('test:helv', (f = await out.embedFont(StandardFonts.Helvetica)));
    window.__hookSeen.push({ i: doc.pages.indexOf(page), at: out.getPages().indexOf(pg), pages: out.getPageCount(), labels: !!out.catalog.get(PDFName.of('PageLabels')), kept: sourceTextKept, cache: fontCache.size, corner: toPdf(0, 0).map((v) => Math.round(v)), h: Math.round(pg.getHeight()) });
    pg.drawText('HOOKMARK' + n + 'X', { x: 5, y: 5, size: 6, font: f });
    out.setTitle('Hooked title');
  });
});
// per saved page (1-based): its text, and where each HOOKMARK lies
const marks = (pdf) => py(`import sys,json,pdfplumber
out=[]
with pdfplumber.open(sys.argv[1]) as q:
  for p in q.pages:
    ws=[w for w in p.extract_words() if w['text'].startswith('HOOKMARK')]
    out.append([[w['text'],round(w['x0'],1),round(p.height-w['bottom'],1)] for w in ws])
print(json.dumps(out))`, pdf);

export default async ({ launch, OUT }) => {
  // 1. repeated page, a blank page, flattened export
  let t = await launch('test/fixtures/word_letter.pdf');
  await repeatPage(t, 0);
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle();
  await install(t);
  const n = await t.eval(() => window.__ls.doc.pages.length);
  const a = OUT + 'p130_hook.pdf';
  await t.save(a);
  let seen = await t.eval(() => window.__hookSeen.splice(0));
  console.log(JSON.stringify(seen));
  assert(seen.length === n, `hook ran ${seen.length} times for ${n} pages`);
  seen.forEach((s, j) => assert(s.at === j && s.i === j && s.pages === n, 'hook order/page: ' + JSON.stringify(s)));
  const blank = await t.eval(() => window.__ls.doc.pages.findIndex((p) => p.source.type === 'blank'));
  seen.forEach((s, j) => assert(s.kept === (j !== blank), `sourceTextKept on page ${j}: ${s.kept}`));
  assert(seen.every((s) => s.cache === 1), 'fontCache not shared');
  // toPdf: the page's top left corner (units) is the PDF's (0, height) on these unrotated pages
  assert(seen.every((s) => s.corner[0] === 0 && s.corner[1] === s.h), 'toPdf: ' + JSON.stringify(seen.map((s) => [s.corner, s.h])));
  qpdfCheck(a);
  const m = marks(a);
  m.forEach((list, j) => assert(list.length === 1 && list[0][0] === `HOOKMARK${j}X`, `page ${j + 1} hook marks: ${JSON.stringify(list)}`));
  assert(py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);d=p.docinfo
print(json.dumps(str(d['/Title']) if '/Title' in d else None))`, a) === 'Hooked title', 'Info title set by the hook was lost');
  await t.save(OUT + 'p130_hook_flat.pdf', true);
  seen = await t.eval(() => window.__hookSeen.splice(0));
  assert(seen.length === n && seen.every((s) => s.kept === false), 'flattened pages: ' + JSON.stringify(seen.map((s) => s.kept)));
  assert(seen.every((s) => s.corner[0] === 0 && s.corner[1] === s.h), 'toPdf on flattened pages: ' + JSON.stringify(seen.map((s) => [s.corner, s.h])));
  assert(marks(OUT + 'p130_hook_flat.pdf').every((l, j) => l.length === 1 && l[0][0] === `HOOKMARK${j}X`), 'flattened marks');
  await t.eval(() => { window.__unhook(); window.__hookSeen = []; });
  await t.save(OUT + 'p130_nohook.pdf');
  assert((await t.eval(() => window.__hookSeen.length)) === 0, 'unregistered hook still ran');
  assert(!t.errors().length, 'console: ' + t.errors().join('\n'));
  await t.close();

  // 2. the catalog is final when hooks run (this file has PageLabels)
  t = await launch('test/fixtures/struct_forms.pdf');
  await install(t);
  await t.save(OUT + 'p130_labels.pdf');
  seen = await t.eval(() => window.__hookSeen.splice(0));
  assert(seen.length && seen.every((s) => s.labels), 'hooks ran before the catalog was final: ' + JSON.stringify(seen));
  await t.close();

  // 3. a source page whose content leaves `q ... cm` open
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([400, 400]);
  p.node.set(d.context.obj('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  // (as an indirect array of two streams, which two copies of the page share)
  const parts = ['1 0 0 1 200 250 cm q 0.5 0 0 0.5 0 0 cm', 'BT /F1 12 Tf 10 10 Td (Shifted) Tj ET'].map((c) => d.context.register(d.context.flateStream(c)));
  p.node.set(d.context.obj('Contents'), d.context.register(d.context.obj(parts)));
  const src = TMP + 'p130_openq.pdf';
  writeFileSync(src, await d.save());
  t = await launch(src);
  await repeatPage(t, 0);
  await install(t);
  const c = OUT + 'p130_openq.pdf';
  await t.save(c);
  const both = marks(c);
  console.log('marks on the open-q pages', JSON.stringify(both));
  both.forEach((list, j) => {
    assert(list.length === 1 && list[0][0] === `HOOKMARK${j}X`, `copy ${j + 1} of the page has marks ${JSON.stringify(list)}`);
    assert(list[0][1] < 10 && list[0][2] < 10, 'hook content shifted by the source page state: ' + JSON.stringify(list));
  });
  qpdfCheck(c);
  await t.close();

  // 4. what runs before the hooks leaves no text state behind: a text object
  // saved as a picture (with its invisible text layer, 3 Tr / Tz) must not
  // make a hook's label invisible; and inline image data holding " EI Q Q Q"
  // must not fool the balancing with three q left open (pdf-lib's own q/Q
  // wrap hides one): the label stays at x 10
  const d2 = await PDFDocument.create();
  const f2 = await d2.embedFont(StandardFonts.Helvetica);
  const p2 = d2.addPage([400, 400]);
  p2.node.set(d2.context.obj('Resources'), d2.context.obj({ Font: { F1: f2.ref } }));
  const data = ' EI Q Q Q'; // 9 bytes of a 9 x 1 gray image
  p2.node.set(d2.context.obj('Contents'), d2.context.register(d2.context.stream(`q 1 0 0 1 100 0 cm q 1 0 0 1 100 0 cm q BI /W 9 /H 1 /BPC 8 /CS /G ID ${data} EI`)));
  const src2 = TMP + 'p130_inline.pdf';
  writeFileSync(src2, await d2.save());
  t = await launch(src2);
  await t.eval(async () => {
    const { registerPageExportHook } = await import('./js/exporter.js');
    const { StandardFonts } = await import('./vendor/pdf-lib.mjs');
    window.__unhook = registerPageExportHook(async ({ out, pg, fontCache }) => {
      let f = fontCache.get('test:helv');
      if (!f) fontCache.set('test:helv', (f = await out.embedFont(StandardFonts.Helvetica)));
      // (raw operators, appended as they are: pdf-lib's drawText would wrap
      // the page in q/Q itself and hide a state left behind)
      const name = String(pg.node.newFontDictionary('LsHook', f.ref));
      pg.node.addContentStream(out.context.register(out.context.flateStream(`BT ${name} 30 Tf 10 20 Td <${f.encodeText('LABELX').toString().slice(1, -1)}> Tj ET`)));
    });
    // a text object that stays a picture (emoji), with its invisible text layer
    const { familyStyle } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { withBox } = await import('./js/render.js');
    const st = { ...familyStyle('Helvetica'), size: 14, color: '#000000' };
    const p = window.__ls.doc.pages[0];
    p.objects = [withBox({ ...newTextObject(40, 200, st), lines: [{ dx: 0, runs: [{ text: 'Picture 😀 text', style: st }] }] })];
  });
  const e = OUT + 'p130_inline.pdf';
  await t.save(e);
  qpdfCheck(e);
  const lab = py(`import sys,json,pdfplumber,subprocess
from PIL import Image
q=pdfplumber.open(sys.argv[1]).pages[0]
w=[x for x in q.extract_words() if x['text']=='LABELX']
subprocess.run(['gs','-q','-sDEVICE=png16m','-r72','-o',sys.argv[2],sys.argv[1]],check=True)
im=Image.open(sys.argv[2]).convert('L')
ink=sum(1 for x in range(8,130) for y in range(400-50,400-15) if im.getpixel((x,y))<128)
print(json.dumps({'x':round(w[0]['x0'],1) if w else None,'ink':ink}))`, e, OUT + 'p130_inline.png');
  console.log('label', JSON.stringify(lab));
  assert(lab.x !== null && Math.abs(lab.x - 10) < 2, 'the hook label moved: ' + JSON.stringify(lab));
  assert(lab.ink > 200, 'the hook label paints nothing (text state left behind): ' + JSON.stringify(lab));
  await t.eval(() => window.__unhook());
  await t.close();

  // encrypted source (opens without a password): saved from its unlocked copy, its
  // pages copied (not flattened), hooks called with sourceTextKept true
  const { execFileSync } = await import('node:child_process');
  const enc = TMP + 'p130_enc.pdf';
  execFileSync('qpdf', ['--encrypt', '', 'owner', '256', '--', 'test/fixtures/word_letter.pdf', enc]);
  t = await launch(enc);
  await install(t);
  const eo = OUT + 'p130_encrypted.pdf';
  await t.eval((p) => window.__ls.writeDoc(p), eo);
  qpdfCheck(eo);
  const seenEnc = await t.eval(() => window.__hookSeen);
  console.log('encrypted', JSON.stringify(seenEnc));
  assert(seenEnc.length === 2 && seenEnc.every((h) => h.kept === true && JSON.stringify(h.corner) === '[0,792]'), 'hook on the encrypted source: ' + JSON.stringify(seenEnc));
  assert(JSON.stringify(marks(eo).map((p) => p.map((m) => m[0]))) === '[["HOOKMARK0X"],["HOOKMARK1X"]]', 'the hook text on the copied pages: ' + JSON.stringify(marks(eo)));
  assert(!t.errors().length, t.errors().join('\n'));
  await t.eval(() => window.__unhook());
};
