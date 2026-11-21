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
// Round 6: 6.1 kept and recognized words matched one to one; 6.2 vector text by its real
// extent (a scanned word right after it stays); 6.3 the half-length rule along a sideways
// word's own baseline
// Round 7: 7.1 pairs only between the same letters; 7.2 short words erased whole on a
// skewed scan, measured inside their turned boxes; 7.3 overlapping painted boxes once
// Round 8: 8.1 a narrow letter erased whole at 30 degrees; 8.2 a painted TJ's gap hides
// nothing; 8.3 combining accents pair; 8.4 the second pdf.js reader closes
// Round 9: 9.1 space characters and character spacing paint nothing; 9.2 kept pieces
// pair once (a piece joined into a matched word is used up)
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
# round 6
# 7, 8: RIVER twice on a line and once 19 pt below; the kept layer holds only the first
#    (7: in register, 8: 3 pt up); 9: RIVER three times on a line, the kept layer two
riv=lambda dy: inv('RIVER', 72, 200 - dy, 18)
for dy in (0, 3):
    im, d, b7 = scan([('RIVER STONE RIVER', 72, 200, 18, (0,0,0)), ('RIVER', 72, 219, 18, (0,0,0))])
    g['p%d' % (7 + (dy > 0))] = b7
    page(im, vec('KEPTHEAD', 72, 60) + riv(dy))
im, d, b9 = scan([('RIVER RIVER RIVER', 72, 200, 18, (0,0,0))])
page(im, vec('KEPTHEAD', 72, 60) + riv(0) + b'BT 3 Tr /F1 18 Tf 1 0 0 1 %.2f %.2f Tm (RIVER) Tj ET\\n' % (72 + 2 * (b9['RIVER RIVER RIVER'][2] / 3), 792 - 200))
# 10: vector Illini (24 pt, its advance ends near 99 pt), then scanned IN STOCK at 108 pt
im, d, b10 = scan([('IN STOCK', 108, 400, 24, (0,0,0))])
g['p10']=b10
page(im, vec('Illini', 58, 400, 24))
# 11: a sideways line (reads bottom to top): its one-letter first word erased over 40%
#     of its length along the baseline (most of its ink)
f11=ImageFont.truetype(BOLD, round(24*k))
strip=Image.new('RGB', (round(400*k), round(40*k)), (250,250,250)); sd=ImageDraw.Draw(strip)
sd.text((10*k, 30*k), 'L SIDEWAYS', font=f11, fill=(0,0,0), anchor='ls')
l,t,r,b=sd.textbbox((10*k, 30*k), 'L', font=f11, anchor='ls')
rot=strip.rotate(90, expand=True)
im=Image.new('RGB', (round(612*k), round(792*k)), (250,250,250)); im.paste(rot, (round(100*k), round(200*k)))
# (rotate 90 ccw: (x, y) -> (y, strip width - x))
SW=strip.width
g['p11']={'L': [100 + t/k, 200 + (SW - r)/k, (b - t)/k, (r - l)/k]}
page(im)
# round 7
# 12: BILL, and DUE 15 pt below; the kept layer has only BILL, 10 pt low (near DUE)
im, d, b12 = scan([('BILL', 72, 170, 18, (0,0,0)), ('DUE', 72, 185, 18, (0,0,0))])
page(im, vec('KEPTHEAD', 72, 60) + inv('BILL', 72, 180, 18))
# 13: APPROVED printed; the kept layer holds a stale REJECTED at that place
im, d, b13 = scan([('APPROVED', 72, 200, 18, (0,0,0))])
page(im, vec('KEPTHEAD', 72, 60) + inv('REJECTED', 72, 200, 18))
# 14: a scan skewed 15 degrees: SIZE I ONLY over ONE OK TWO; I and OK each erased whole (a patch over
#     their turned boxes)
import math
strip=Image.new('RGB', (round(400*k), round(80*k)), (250,250,250)); sd=ImageDraw.Draw(strip)
f14=ImageFont.truetype(BOLD, round(24*k))
sd.text((10*k, 30*k), 'SIZE I ONLY', font=f14, fill=(0,0,0), anchor='ls')
sd.text((10*k, 70*k), 'ONE OK TWO', font=f14, fill=(0,0,0), anchor='ls')
pre=lambda txt: sd.textlength(txt, font=f14)
def quad_of(word, before, base=30):
    x0=10*k + pre(before); x1=x0 + pre(word); top=base*k - 0.75*24*k; bot=base*k + 0.06*24*k
    return [(x0, top), (x1, top), (x1, bot), (x0, bot)]  # (the letters' advance along the line, cap height to just under the baseline)
a=math.radians(15)
rot=strip.rotate(15, expand=True, fillcolor=(250,250,250), resample=Image.BICUBIC)
im=Image.new('RGB', (round(612*k), round(792*k)), (250,250,250)); ox, oy = 100*k, 250*k; im.paste(rot, (round(ox), round(oy)))
cw, ch = strip.width/2, strip.height/2; rw, rh = rot.width/2, rot.height/2
def turn(p):  # PIL rotates counter-clockwise on screen about the centre (expand)
    x, y = p[0]-cw, p[1]-ch
    return ((ox + rw + x*math.cos(a) + y*math.sin(a))/k, (oy + rh - x*math.sin(a) + y*math.cos(a))/k)
g['p14']={'I': [turn(p) for p in quad_of('I', 'SIZE ')], 'OK': [turn(p) for p in quad_of('OK', 'ONE ', 70)]}
page(im)
# 15: two pale passes of a vector title (0.25 pt apart) over 41% of a scanned AMOUNT
#     (its letters stay readable under the pale print)
im, d, b15 = scan([('AMOUNT', 177.8, 300, 24, (0,0,0))])
g['p15']=b15
pale=lambda x: b'q 0.95 g BT /F1 40 Tf 1 0 0 1 %.2f %.2f Tm (CREDIT) Tj ET Q\\n' % (x, 792-300)
page(im, pale(72) + pale(72.25))
# round 8
# 16: a scan turned 30 degrees: SIZE I ONLY; the I erased over exactly its advance
strip=Image.new('RGB', (round(400*k), round(40*k)), (250,250,250)); sd=ImageDraw.Draw(strip)
sd.text((10*k, 30*k), 'SIZE I ONLY', font=f14, fill=(0,0,0), anchor='ls')
a=math.radians(30)
rot=strip.rotate(30, expand=True, fillcolor=(250,250,250), resample=Image.BICUBIC)
im=Image.new('RGB', (round(612*k), round(792*k)), (250,250,250)); ox, oy = 100*k, 250*k; im.paste(rot, (round(ox), round(oy)))
cw, ch = strip.width/2, strip.height/2; rw, rh = rot.width/2, rot.height/2
g['p16']={'I': [turn(p) for p in quad_of('I', 'SIZE ')]}
page(im)
# 17: painted A and B from one TJ array, 144 pt apart; a scanned PAID between them
im, d, b17 = scan([('PAID', 130, 300, 24, (0,0,0))])
page(im, b'BT /F1 24 Tf 1 0 0 1 72 492 Tm [(A) -6000 (B)] TJ ET\\n')
# 18: kept layer with combining accents (an acute as its own glyph after the letter)
im, d, b18 = scan([('CAFÉ RÉSUMÉ', 72, 200, 20, (0,0,0))])
F2=pikepdf.Dictionary(Type=pikepdf.Name.Font,Subtype=pikepdf.Name.Type1,BaseFont=pikepdf.Name.Helvetica,Encoding=pikepdf.Dictionary(Type=pikepdf.Name.Encoding,Differences=[128, pikepdf.Name.acutecomb]))
page(im, vec('KEPTHEAD', 72, 60) + b'BT 3 Tr /F2 20 Tf 1 0 0 1 72 592 Tm (CAFE\\200) Tj 1 0 0 1 150 592 Tm (RE\\200SUME\\200) Tj ET\\n')
out.pages[-1].Resources.Font.F2=F2
# round 9
# 19, 20: painted A and B with the gap made of space characters (19) or of character spacing (20); a scanned PAID between
im, d, b19 = scan([('PAID', 130, 300, 24, (0,0,0))])
page(im, b'BT /F1 24 Tf 1 0 0 1 72 492 Tm (A' + b' ' * 22 + b'B) Tj ET\\n')
page(im, b'BT /F1 24 Tf 140 Tc 1 0 0 1 72 492 Tm (AB) Tj ET\\n')
# 21: DEPART printed with its accent and a separate PART below; the kept layer has only
#     the decomposed DEPART (an acute as its own glyph)
im, d, b21 = scan([('DÉPART', 72, 200, 20, (0,0,0)), ('PART', 120, 226, 20, (0,0,0))])
page(im, vec('KEPTHEAD', 72, 60) + b'BT 3 Tr /F2 20 Tf 1 0 0 1 72 592 Tm (DE\\200PART) Tj ET\\n')
out.pages[-1].Resources.Font.F2=F2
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

  // round 6.1: kept words and recognized words one to one (pages 7-9)
  await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages.slice(6, 9), { redo: true })).promise);
  // round 6.2: vector text's real extent (page 10); 6.3: a sideways word erased over 40% of its length (page 11)
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[9], window.__ls.doc.pages[10]])).promise);
  const w11 = await ws(10);
  if (!w11.includes('L')) fails.push('6.3: OCR did not read the sideways L (test setup): ' + JSON.stringify(w11));
  else {
    const b = geo.p11.L; // (reads bottom to top: its first 40% is the bottom of its box)
    await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[10], false));
    await t.tool('lasso');
    await t.lassoRect(10, b[0] - 2, b[1] + 0.6 * b[3], b[2] + 4, 0.4 * b[3] + 1);
    await t.key('Backspace');
    await t.idle(800);
  }
  const s6 = `${TMP}p167_6.pdf`, f6 = `${TMP}p167_6_flat.pdf`;
  await t.save(s6);
  await t.save(f6, true);
  for (const [file, name] of [[s6, 'saved'], [f6, 'flattened']]) {
    const c = [7, 8, 9].map((p) => count(txt(file, p), 'RIVER'));
    console.log(`6.1 ${name}: RIVER on pages 7, 8, 9: ${c.join(', ')} (printed 3, 3, 3)`);
    if (c.some((v) => v !== 3)) fails.push(`6.1: ${name}: one kept RIVER cancelled more than one recognized RIVER (${c.join(', ')})`);
  }
  const w10 = await ws(9), t10 = txt(s6, 10);
  console.log(`6.2 page 10: page.ocr ${JSON.stringify(w10)} | saved ${JSON.stringify(t10.trim())}`);
  if (!w10.includes('IN') || !w10.includes('STOCK') || w10.includes('Illini')) fails.push('6.2: the scanned IN beside vector Illini was dropped (or Illini recognized again)');
  if (count(t10, 'Illini') !== 1 || count(t10, ' IN ') + count(t10, 'IN STOCK') < 1) fails.push('6.2: saved page 10');
  if (w11.includes('L')) {
    const k11 = await ws(10), t11 = txt(s6, 11, ['-raw']);
    console.log(`6.3 sideways L, 40% of its length erased: in page.ocr ${k11.includes('L')}, saved ${JSON.stringify(t11.trim())}`);
    if (!k11.includes('L') || !/\bL\b/.test(t11)) fails.push('6.3: a sideways word with 40% of its length erased was dropped');
  }

  // round 7.1: pairs only by the same letters (pages 12, 13)
  await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages.slice(11, 13), { redo: true })).promise);
  // round 7.2: whole short words erased on a 15 degree scan (page 14); 7.3: overlapping painted boxes once (page 15)
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[13], window.__ls.doc.pages[14]])).promise);
  const w14 = await ws(13);
  if (!w14.includes('I') || !w14.includes('OK')) fails.push('7.2: OCR did not read I and OK on the skewed page (test setup): ' + JSON.stringify(w14));
  await t.eval((qs) => {
    const p = window.__ls.doc.pages[13], s = 4;
    for (const q of qs) {
      const xs = q.map((v) => v[0]), ys = q.map((v) => v[1]), x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
      const c = document.createElement('canvas');
      c.width = Math.ceil(w * s);
      c.height = Math.ceil(h * s);
      const g = c.getContext('2d');
      g.fillStyle = 'rgb(250,250,250)';
      g.beginPath();
      q.forEach(([u, v], i) => (i ? g.lineTo : g.moveTo).call(g, (u - x) * s, (v - y) * s));
      g.closePath();
      g.fill();
      p.layers = [...p.layers, { kind: 'patch', id: Math.random(), x, y, w, h, canvas: c }];
    }
  }, [geo.p14.I, geo.p14.OK]);
  await t.idle(800);
  const s7 = `${TMP}p167_7.pdf`, f7 = `${TMP}p167_7_flat.pdf`;
  await t.save(s7);
  await t.save(f7, true);
  for (const [file, name] of [[s7, 'saved'], [f7, 'flattened']]) {
    const t12 = txt(file, 12), t13 = txt(file, 13);
    console.log(`7.1 ${name}: page 12 BILL x${count(t12, 'BILL')}, DUE x${count(t12, 'DUE')} | page 13 APPROVED x${count(t13, 'APPROVED')}, REJECTED x${count(t13, 'REJECTED')}`);
    if (count(t12, 'BILL') !== 1 || count(t12, 'DUE') !== 1) fails.push(`7.1: ${name}: the kept BILL paired with DUE by position`);
    if (count(t13, 'APPROVED') !== 1) fails.push(`7.1: ${name}: a stale kept REJECTED hid the recognized APPROVED`);
  }
  const k14 = await ws(13), t14 = txt(s7, 14, ['-raw']), t14f = txt(f7, 14, ['-raw']);
  console.log(`7.2 skewed page, I and OK erased whole: page.ocr ${JSON.stringify(k14)} | saved ${JSON.stringify(t14.trim())} | flattened ${JSON.stringify(t14f.trim())}`);
  for (const w of ['I', 'OK']) if (k14.includes(w) || new RegExp(`\\b${w}\\b`).test(t14) || new RegExp(`\\b${w}\\b`).test(t14f)) fails.push(`7.2: the erased ${w} stays in the text`);
  for (const w of ['SIZE', 'ONLY', 'ONE', 'TWO']) if (!k14.includes(w)) fails.push(`7.2: ${w} next to the erases went too`);
  const w15 = await ws(14), t15 = txt(s7, 15), t15f = txt(f7, 15);
  console.log(`7.3 AMOUNT 41% under two passes of a pale title: page.ocr ${JSON.stringify(w15)}, saved ${t15.includes('AMOUNT')}, flattened ${t15f.includes('AMOUNT')}`);
  if (!w15.includes('AMOUNT') || !t15.includes('AMOUNT') || !t15f.includes('AMOUNT')) fails.push('7.3: overlapping painted boxes counted twice dropped AMOUNT');

  // round 8: 8.1 a narrow letter erased whole at 30 degrees (page 16); 8.2 a scanned word
  // in the gap of a painted TJ (page 17); 8.3 combining accents in a kept layer (page 18)
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[15], window.__ls.doc.pages[16]])).promise);
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[17]], { redo: true })).promise);
  const w16 = await ws(15);
  if (!w16.includes('I')) fails.push('8.1: OCR did not read I at 30 degrees (test setup): ' + JSON.stringify(w16));
  await t.eval((q) => {
    const p = window.__ls.doc.pages[15], s = 4, xs = q.map((v) => v[0]), ys = q.map((v) => v[1]), x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * s);
    c.height = Math.ceil(h * s);
    const g = c.getContext('2d');
    g.fillStyle = 'rgb(250,250,250)';
    g.beginPath();
    q.forEach(([u, v], i) => (i ? g.lineTo : g.moveTo).call(g, (u - x) * s, (v - y) * s));
    g.closePath();
    g.fill();
    p.layers = [...p.layers, { kind: 'patch', id: Math.random(), x, y, w, h, canvas: c }];
  }, geo.p16.I);
  await t.idle(800);
  const s8 = `${TMP}p167_8.pdf`, f8 = `${TMP}p167_8_flat.pdf`;
  await t.save(s8);
  await t.save(f8, true);
  const k16 = await ws(15), t16 = txt(s8, 16, ['-raw']);
  console.log(`8.1 30 degrees, I erased whole: page.ocr ${JSON.stringify(k16)} | saved ${JSON.stringify(t16.trim())}`);
  if (k16.includes('I') || /\bI\b/.test(t16)) fails.push('8.1: a narrow letter erased whole stays in the text');
  if (!k16.includes('SIZE') || !k16.includes('ONLY')) fails.push('8.1: the words beside the erase went too');
  const w17 = await ws(16);
  console.log(`8.2 PAID in the gap of a painted TJ: page.ocr ${JSON.stringify(w17)}, saved ${txt(s8, 17).includes('PAID')}, flattened ${txt(f8, 17).includes('PAID')}`);
  if (!w17.includes('PAID') || !txt(s8, 17).includes('PAID') || !txt(f8, 17).includes('PAID')) fails.push('8.2: a painted run\'s gap hid the scanned PAID');
  for (const [file, name] of [[s8, 'saved'], [f8, 'flattened']]) {
    const t18 = txt(file, 18).normalize('NFC').toUpperCase();
    const c = (w) => t18.split(w).length - 1 + t18.split(w.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).length - 1 - (w === w.normalize('NFD').replace(/[\u0300-\u036f]/g, '') ? t18.split(w).length - 1 : 0);
    console.log(`8.3 ${name}: CAFÉ x${c('CAFÉ')}, RÉSUMÉ x${c('RÉSUMÉ')} (accents or not)`);
    if (c('CAFÉ') !== 1 || c('RÉSUMÉ') !== 1) fails.push(`8.3: ${name}: a kept word with combining accents and its recognized twin both written`);
  }
  // round 9: 9.1 space characters and character spacing paint nothing (pages 19, 20);
  // 9.2 a kept piece used up by the joined word it is part of (page 21)
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[18], window.__ls.doc.pages[19]])).promise);
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[20]], { redo: true })).promise);
  const s9 = `${TMP}p167_9.pdf`, f9 = `${TMP}p167_9_flat.pdf`;
  await t.save(s9);
  await t.save(f9, true);
  for (const [i, how] of [[18, 'space characters'], [19, 'character spacing']]) {
    const w = await ws(i);
    console.log(`9.1 PAID in a gap of ${how}: page.ocr ${JSON.stringify(w)}, saved ${txt(s9, i + 1).includes('PAID')}, flattened ${txt(f9, i + 1).includes('PAID')}`);
    if (!w.includes('PAID') || !txt(s9, i + 1).includes('PAID') || !txt(f9, i + 1).includes('PAID')) fails.push(`9.1: a gap of ${how} hid the scanned PAID`);
  }
  for (const [file, name] of [[s9, 'saved'], [f9, 'flattened']]) {
    const t21 = txt(file, 21).normalize('NFC').toUpperCase(), toks = t21.split(/\s+/);
    const dep = toks.filter((x) => x === 'DÉPART' || x === 'DEPART').length, part = toks.filter((x) => x === 'PART').length;
    console.log(`9.2 ${name}: DÉPART x${dep}, separate PART x${part}`);
    if (dep !== 1 || part !== 1) fails.push(`9.2: ${name}: a kept piece of DÉPART also cancelled the separate PART (DÉPART x${dep}, PART x${part})`);
  }
  if (t.errors().length) fails.push(...t.errors());
  await t.close();
  // 8.4: recognition's second pdf.js reader closes when the run settles
  const tr = await launch(f);
  const reader = await tr.eval(async () => {
    const { hasEditDoc } = await import('./js/pdfengine.js');
    const p = window.__ls.doc.pages[9], before = hasEditDoc(p.source.pdf);
    await (await window.__lsOcr.start([p])).promise;
    return { before, after: hasEditDoc(p.source.pdf) };
  });
  console.log('8.4 second reader: before', reader.before, '| after the run', reader.after);
  if (reader.after) fails.push('8.4: the second pdf.js reader stayed open after recognition');
  if (fails.length) throw new Error(fails.join('\n'));
};
