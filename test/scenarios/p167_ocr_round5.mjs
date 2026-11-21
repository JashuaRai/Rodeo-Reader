// Review round 5 (synthetic pages):
// 1. a faint word with a dark speck inside a letter: erasing the speck leaves the word
//    (the edits must reach across a word for it to go); a thin strike-through leaves
//    it too (little of its ink)
// 2. a scanned line beside vector text: only the words over the vector text are dropped
//    (vector text at the start, in the middle, at the end; a table row of vector labels
//    and scanned values)
// 3. Redo on a page that keeps an old layer 10 pt out of register with the print: no
//    recognized word twice; the same text printed elsewhere still added
// 4. the Redo message names the pages that kept their layer, by reason
// 5. a text form listed in Resources but never drawn doesn't block the replacement
// 6. pdftotext -raw keeps recognized words apart
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { py } from '../pdfcheck.mjs';
const txt = (pdf, page, mode = []) => execFileSync('pdftotext', [...mode, '-f', String(page), '-l', String(page), pdf, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
const count = (s, w) => s.replace(/\s+/g, ' ').split(w).length - 1;

export default async ({ launch }) => {
  const f = `${TMP}p167.pdf`;
  const geo = py(`import sys,json,io,pikepdf
from PIL import Image, ImageDraw, ImageFont
k=200/72
BOLD='/System/Library/Fonts/Supplemental/Arial Bold.ttf'
def scan(items, paper=(250,250,250)):
    im=Image.new('RGB', (round(612*k), round(792*k)), paper); d=ImageDraw.Draw(im); boxes={}
    for text, x, y, size, ink in items:
        f=ImageFont.truetype(BOLD, round(size*k))
        d.text((x*k, y*k), text, font=f, fill=ink, anchor='ls')
        l,t,r,b=d.textbbox((x*k, y*k), text, font=f, anchor='ls'); boxes[text]=[l/k, t/k, (r-l)/k, (b-t)/k]
    return im, d, boxes
out=pikepdf.new()
F=pikepdf.Dictionary(Type=pikepdf.Name.Font,Subtype=pikepdf.Name.Type1,BaseFont=pikepdf.Name.Helvetica)
def form(body):
    return out.make_stream(body, Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Form, BBox=[0,0,612,792], Resources=pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=F)))
def page(img, extra=b'', forms=None):
    out.add_blank_page(page_size=(612,792)); p=out.pages[-1]
    xo=pikepdf.Dictionary(); c=b''
    if img is not None:
        b=io.BytesIO(); img.save(b, 'JPEG', quality=92)
        xo.Im=out.make_stream(b.getvalue(), Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Image, Width=img.width, Height=img.height, ColorSpace=pikepdf.Name.DeviceRGB, BitsPerComponent=8, Filter=pikepdf.Name.DCTDecode)
        c=b'q 612 0 0 792 0 0 cm /Im Do Q\\n'
    if forms: xo.update(forms)
    p.Contents=out.make_stream(c+extra); p.Resources=pikepdf.Dictionary(XObject=xo, Font=pikepdf.Dictionary(F1=F))
vec=lambda text, x, y, size=16: b'BT /F1 %d Tf 1 0 0 1 %.2f %.2f Tm (%s) Tj ET\\n' % (size, x, 792-y, text.encode())
inv=lambda text, x, y, size=16: b'BT 3 Tr /F1 %d Tf 1 0 0 1 %.2f %.2f Tm (%s) Tj ET\\n' % (size, x, 792-y, text.encode())
g={}
# 1: a faint word (#e8e8e8 on white) with a black speck inside its O; a black word for the strike-through
im, d, b1 = scan([('TARGETWORD', 72, 120, 34, (232,232,232)), ('STRUCKWORD', 72, 260, 34, (0,0,0))], paper=(255,255,255))
o=b1['TARGETWORD']; cx=o[0]+0.47*o[2]; cy=o[1]+0.5*o[3]
d.ellipse([(cx-1.6)*k, (cy-1.6)*k, (cx+1.6)*k, (cy+1.6)*k], fill=(0,0,0))
g['p1']={**b1, 'speck': [cx, cy]}
page(im)
# 2: vector text at the start, in the middle, at the end of a scanned line; a table row
im, d, b2 = scan([('REFERENCE NUMBER 418', 220, 120, 16, (0,0,0)), ('SCANLEFT', 72, 220, 16, (0,0,0)), ('SCANRIGHT', 330, 220, 16, (0,0,0)), ('PRINTEDSTART', 72, 320, 16, (0,0,0)), ('JOHNSON', 150, 420, 16, (0,0,0)), ('OCTOBER', 380, 420, 16, (0,0,0))])
g['p2']=b2
page(im, vec('BILLING ADDRESS', 72, 120) + vec('VECTORMID', 200, 220) + vec('TRAILINGLABEL', 230, 320) + vec('Name:', 72, 420) + vec('Date:', 300, 420))
# 3: a line, its old layer 10 pt above the print; the same text printed again further down
#    (no old word there); a visible letterhead keeps the old layer
im, d, b3 = scan([('ERASEWORD MORNING LIGHT', 72, 200, 18, (0,0,0)), ('LIGHT', 72, 420, 18, (0,0,0))])
g['p3']=b3
page(im, vec('VECTORLETTERHEAD', 72, 60) + inv('ERASEWORD MORNING LIGHT', 72, 190, 18))
# 4: a second page keeping its layer (visible text)
im, d, b4 = scan([('SECONDKEPT PAGE', 72, 200, 18, (0,0,0))])
page(im, vec('ANOTHERHEAD', 72, 60) + inv('SECONDKEPT PAGE', 72, 200, 18))
# 5: the old layer in a form drawn once; Resources also name a text form never drawn
im, d, b5 = scan([('FRESHFORMWORD', 72, 200, 18, (0,0,0))])
page(im, b'q /OCR Do Q\\n', {'/OCR': form(inv('STALEFORM', 72, 200, 18)), '/Unused': form(inv('UNUSEDFORM', 72, 300, 18))})
# 6: three words on a line
im, d, b6 = scan([('KEEP SENTENCE FOREVER', 72, 200, 20, (0,0,0))])
page(im)
out.save(sys.argv[1]); print(json.dumps(g))`, f);
  const t = await launch(f);
  const ws = (i) => t.eval((i) => (window.__ls.doc.pages[i].ocr?.lines || []).flatMap((l) => l.words.map((w) => w.text)), i);
  const fails = [];
  await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages.filter((_, i) => [0, 1, 5].includes(i)))).promise);

  // 1. the speck and the strike-through
  const has1 = async (w) => (await ws(0)).includes(w);
  if (!(await has1('TARGETWORD'))) await t.eval((b) => {
    const p = window.__ls.doc.pages[0], ocr = p.ocr;
    p.ocr = { lines: [...(ocr?.lines || []), { text: 'TARGETWORD', x: b[0], y: b[1], w: b[2], h: b[3], words: [{ text: 'TARGETWORD', x: b[0], y: b[1], w: b[2], h: b[3] }] }], source: 'vision', scale: ocr?.scale || 1 };
  }, geo.p1.TARGETWORD);
  if (!(await has1('STRUCKWORD'))) throw new Error('OCR did not read STRUCKWORD (test setup)');
  const [sx, sy] = geo.p1.speck;
  await t.tool('lasso');
  await t.lassoRect(0, sx - 3.4, sy - 3.9, 6.8, 7.9);
  await t.key('Backspace');
  const sb = geo.p1.STRUCKWORD;
  await t.eval(([b]) => {
    const p = window.__ls.doc.pages[0], s = 4, c = document.createElement('canvas');
    c.width = Math.round((b[2] + 4) * s);
    c.height = Math.round(1.2 * s);
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    p.layers = [...p.layers, { kind: 'patch', id: Math.random(), x: b[0] - 2, y: b[1] + b[3] / 2 - 0.6, w: b[2] + 4, h: 1.2, canvas: c }];
  }, [sb]);
  await t.idle(600);
  const r1 = { speck: await has1('TARGETWORD'), struck: await has1('STRUCKWORD') };
  const s1 = `${TMP}p167_1.pdf`, f1 = `${TMP}p167_1_flat.pdf`;
  await t.save(s1);
  await t.save(f1, true);
  console.log(`1. speck erased in a faint word: in page.ocr ${r1.speck}, saved ${txt(s1, 1).includes('TARGETWORD')}, flattened ${txt(f1, 1).includes('TARGETWORD')}; thin strike-through: in page.ocr ${r1.struck}`);
  if (!r1.speck || !txt(s1, 1).includes('TARGETWORD') || !txt(f1, 1).includes('TARGETWORD')) fails.push('1: a speck erase removed a faint word');
  if (!r1.struck) fails.push('1: a thin strike-through removed the word');

  // 2. words beside vector text
  const w2 = await ws(1);
  const want2 = ['REFERENCE', 'NUMBER', '418', 'SCANLEFT', 'SCANRIGHT', 'PRINTEDSTART', 'JOHNSON', 'OCTOBER'];
  const vec2 = ['BILLING', 'ADDRESS', 'VECTORMID', 'TRAILINGLABEL', 'Name:', 'Date:'];
  const t2 = txt(s1, 2);
  console.log(`2. scanned words kept: ${want2.filter((w) => w2.includes(w)).join(' ')} | vector words in page.ocr: ${vec2.filter((w) => w2.includes(w)).join(' ') || 'none'} | saved: ${want2.map((w) => `${w} x${count(t2, w)}`).join(', ')}`);
  for (const w of want2) if (!w2.includes(w)) fails.push(`2: "${w}" beside vector text dropped`);
  for (const w of vec2) if (w2.includes(w)) fails.push(`2: vector word "${w}" recognized again`);
  for (const w of [...want2, 'BILLING', 'VECTORMID']) if (count(t2, w) !== 1) fails.push(`2: saved "${w}" ${count(t2, w)} times`);
  const quadOk = await t.eval(() => window.__ls.doc.pages[1].ocr.lines.every((l) => l.words.every((w) => w.x + w.w / 2 >= Math.min(l.quad[0], l.quad[6]) - 1 && w.x + w.w / 2 <= Math.max(l.quad[2], l.quad[4]) + 1)));
  const lineText = await t.eval(() => window.__ls.doc.pages[1].ocr.lines.map((l) => l.text));
  if (!quadOk || lineText.some((s) => /BILLING|VECTORMID|TRAILING/.test(s))) fails.push('2: a line kept its old text or quad after words were dropped: ' + JSON.stringify(lineText));

  // 3, 4, 5: Redo on pages 3-5
  const j = await t.eval(async () => {
    const j = window.__lsOcr.start(window.__ls.doc.pages.slice(2, 5), { redo: true });
    await j.promise;
    return { kept: j.kept, toast: document.getElementById('toast').textContent };
  });
  const s3 = `${TMP}p167_3.pdf`, f3 = `${TMP}p167_3_flat.pdf`;
  await t.save(s3);
  await t.save(f3, true);
  for (const [file, name] of [[s3, 'saved'], [f3, 'flattened']]) {
    const t3 = txt(file, 3);
    console.log(`3. ${name}: ERASEWORD x${count(t3, 'ERASEWORD')}, MORNING x${count(t3, 'MORNING')}, LIGHT x${count(t3, 'LIGHT')} (printed twice)`);
    if (count(t3, 'ERASEWORD') !== 1 || count(t3, 'MORNING') !== 1) fails.push(`3: ${name}: a kept line out of register written twice`);
    if (count(t3, 'LIGHT') !== 2) fails.push(`3: ${name}: the second printed LIGHT (no old word there) ${count(t3, 'LIGHT')} times`);
  }
  console.log('4. message:', j.toast, '| kept', JSON.stringify(j.kept));
  if (!/\b3\b.*\b4\b|3.4/.test(j.toast) || !/visible/.test(j.toast)) fails.push('4: the message does not name pages 3-4 as kept for visible text');
  const t5 = txt(s3, 5);
  console.log(`5. saved page 5: STALEFORM ${t5.includes('STALEFORM')}, FRESHFORMWORD ${t5.includes('FRESHFORMWORD')}`);
  if (t5.includes('STALEFORM') || !t5.includes('FRESHFORMWORD')) fails.push('5: an unused text form in Resources blocked the replacement');

  // 6. pdftotext -raw
  const raw = txt(s1, 6, ['-raw']).replace(/\s+/g, ' ');
  console.log('6. -raw:', JSON.stringify(raw.trim()));
  if (!/KEEP SENTENCE FOREVER/.test(raw)) fails.push('6: -raw joins the recognized words');

  if (t.errors().length) fails.push(...t.errors());
  if (fails.length) throw new Error(fails.join('\n'));
};
