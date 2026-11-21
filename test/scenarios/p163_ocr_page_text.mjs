// Round 4 (part 1): one definition of "the page's words" for every save path; carried
// words placed by their own baselines; scanned strips on vector pages are read; Redo's
// replacement refuses forms used anywhere else (and reads a commented Do the same way when
// checking and at Save); overprinted text carried once.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { py } from '../pdfcheck.mjs';
const root = new URL('../..', import.meta.url).pathname;
const words = (pdf, page) => [...execFileSync('pdftotext', ['-bbox', '-f', String(page), '-l', String(page), pdf, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
  .matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)].map((m) => ({ x: +m[1], y: +m[2], x1: +m[3], y1: +m[4], text: m[5] }));
const text = (pdf, page) => execFileSync('pdftotext', ['-f', String(page), '-l', String(page), pdf, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().replace(/\s+/g, ' ');

// pages built on a synthetic scan (ocr_suite page 1), each with its own content and Resources
const build = (name, code) => {
  const f = `${TMP}${name}.pdf`;
  py(`import sys,json,io,pikepdf
from PIL import Image, ImageDraw, ImageFont
src=pikepdf.open(sys.argv[1]); out=pikepdf.new()
F=pikepdf.Dictionary(Type=pikepdf.Name.Font,Subtype=pikepdf.Name.Type1,BaseFont=pikepdf.Name.Helvetica)
s0=src.pages[0]
C0=b''.join(x.read_bytes() for x in s0.Contents) if isinstance(s0.Contents, pikepdf.Array) else s0.Contents.read_bytes()
def page(extra, xo=None, scan=True, **res):
    out.pages.append(src.pages[0]); p=out.pages[-1]
    p.Contents=out.make_stream((C0 if scan else b'')+b'\\n'+extra)
    x=pikepdf.Dictionary({k: v for k, v in p.Resources.XObject.items()}) if scan else pikepdf.Dictionary()
    if xo: x.update(xo)
    p.Resources=pikepdf.Dictionary(XObject=x, Font=pikepdf.Dictionary(F1=F), **res)
    return p
def form(body, **kw):
    return out.make_stream(body, Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Form, BBox=[0,0,612,792], Resources=pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=F)), **kw)
def strip(lines, w_pt, h_pt, dpi=200):
    k=dpi/72; im=Image.new('L', (round(w_pt*k), round(h_pt*k)), 245); d=ImageDraw.Draw(im)
    f=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', round(14*k))
    for i, t in enumerate(lines): d.text((8*k, (6 + i*22)*k), t, font=f, fill=20)
    b=io.BytesIO(); im.save(b, 'JPEG', quality=85)
    return out.make_stream(b.getvalue(), Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Image, Width=im.width, Height=im.height, ColorSpace=pikepdf.Name.DeviceGray, BitsPerComponent=8, Filter=pikepdf.Name.DCTDecode)
OLD=b'BT 3 Tr /F1 10 Tf 1 0 0 1 60 700 Tm (STALEA) Tj 1 0 0 1 140 700 Tm (STALEB) Tj ET'
${code}
out.save(sys.argv[2]); print(json.dumps(1))`, root + 'test/fixtures/ocr_suite.pdf', f);
  return f;
};
const near = (a, b, d) => Math.abs(a.x - b.x) <= d && Math.abs(a.x1 - b.x1) <= d && Math.abs(a.y - b.y) <= d + 2 && Math.abs(a.y1 - b.y1) <= d + 2;

export default async ({ launch }) => {
  const f = build('p163', `
# 1: a visible letterhead (so Redo keeps the old layer) + an old invisible line
page(b'BT /F1 18 Tf 1 0 0 1 72 45 Tm (VECTORLETTERHEAD) Tj ET\\n' + OLD + b' BT 3 Tr /F1 12 Tf 1 0 0 1 60 680 Tm (KEPTOLDLINE) Tj ET')
# 2: text at 45 degrees, 3: text inside a form with a rotating, scaling matrix
page(b'BT /F1 20 Tf 0.7071 0.7071 -0.7071 0.7071 180 15 Tm (ROTATED WORDS TWO) Tj ET')
page(b'q /Fm Do Q', {'/Fm': form(b'BT /F1 16 Tf 1 0 0 1 60 40 Tm (FORM MATRIX WORD) Tj ET', Matrix=[0.8,0.2,-0.2,0.8,40,30])})
# 4: horizontal scaling, character and word spacing
page(b'BT /F1 14 Tf 65 Tz 6 Tc 6 Tw 1 0 0 1 60 40 Tm (SPACED OUT WORDS HERE) Tj ET')
# 5: overprint (the same line twice in the same place) and a repeat elsewhere
page(b'BT /F1 14 Tf 1 0 0 1 60 40 Tm (DUPLICATE WORD) Tj ET BT /F1 14 Tf 1 0 0 1 60 40 Tm (DUPLICATE WORD) Tj ET BT /F1 14 Tf 1 0 0 1 300 40 Tm (DUPLICATE WORD) Tj ET')
# 6: no scan: outlined-text page (vector) with a small readable scanned strip
p=page(b'0 0 0 rg 60 600 400 2 re f q 310 0 0 73 150 300 cm /Strip Do Q', {'/Strip': strip(['SMALL SCANNED STRIP', 'SIGNATURE SCAN CONTENT', 'APPROVED DOCUMENT'], 310, 73)}, scan=False)
# 7: a tiny logo image and rules only (must stay vector)
page(b'0 0 0 rg 60 700 400 1 re f q 40 0 0 16 60 740 cm /Logo Do Q BT /F1 12 Tf 1 0 0 1 60 600 Tm (Plain vector page) Tj ET', {'/Logo': strip(['L'], 40, 16)}, scan=False)
`);
  const t = await launch(f);
  const r = await t.eval(async () => {
    const ps = window.__ls.doc.pages, o = window.__lsOcr;
    const kinds = [];
    for (const p of ps) kinds.push((await o.plan(p, false)).skip || 'read');
    const j = o.start(ps, { redo: true });
    await j.promise;
    return { kinds, kept: j.kept, skipped: j.skipped, strip: ps[5].ocr?.lines.map((l) => l.text).join(' | ') };
  });
  console.log('plan (Redo off):', r.kinds.join(' '), '| kept', JSON.stringify(r.kept), '| strip read:', r.strip);
  if (r.kinds[5] !== 'read') throw new Error('a page with a readable scanned strip was skipped');
  if (r.kinds[6] !== 'vector') throw new Error('a page with only a tiny logo is not vector');
  if (!/SMALL SCANNED STRIP/.test(r.strip || '') || !/APPROVED DOCUMENT/.test(r.strip || '')) throw new Error('the strip was not read');
  if (!r.kept?.visible) throw new Error('page 1 should keep its old layer (visible letterhead)');
  const flat = `${TMP}p163_flat.pdf`, saved = `${TMP}p163_saved.pdf`;
  await t.save(saved);
  await t.save(flat, true);
  // 4. page 1 kept its old layer: the flattened text has every source word that shows
  for (const [file, name] of [[saved, 'normal Save'], [flat, 'flattened']]) {
    const tx = text(file, 1);
    console.log(`${name} page 1:`, ['VECTORLETTERHEAD', 'KEPTOLDLINE', 'STALEA'].map((w) => `${w} ${tx.includes(w)}`).join(', '));
    for (const w of ['VECTORLETTERHEAD', 'KEPTOLDLINE', 'STALEA']) if (!tx.includes(w)) throw new Error(`${name}: "${w}" missing on a page that kept its old layer`);
  }
  // 5. carried words where their glyphs are: rotated, under a form matrix, letter-spaced.
  //    pdfplumber's glyph origins and advances (independent of the app) give each word's
  //    start and end along its baseline, in the source and in the flattened file
  const ends = py(`import sys,json,math,pdfplumber
def words(path, page):
    with pdfplumber.open(path) as pdf:
        out=[]; cur=None
        for c in pdf.pages[page].chars:
            a,b,_,_,e,f=c['matrix']; n=math.hypot(a,b) or 1
            if c['text'].strip()=='' or (cur and (abs(cur['u'][0]-a/n)>1e-3 or math.hypot(e-cur['end'][0],f-cur['end'][1])>c['size'])):
                if cur: out.append(cur)
                cur=None
                if c['text'].strip()=='': continue
            end=(e+a/n*c['adv']*n, f+b/n*c['adv']*n)
            if cur is None: cur={'text':'', 'start':(e,f), 'u':(a/n,b/n)}
            cur['text']+=c['text']; cur['end']=end
        if cur: out.append(cur)
        return out
res=[]
for p in (1,2,3):
    a=words(sys.argv[1], p); b=words(sys.argv[2], p)
    for w in a:
        m=[x for x in b if x['text']==w['text']]
        if not m: res.append([p+1, w['text'], None]); continue
        u=w['u']
        def along(q): return (q[0]-w['start'][0])*u[0]+(q[1]-w['start'][1])*u[1]
        def across(q): return -(q[0]-w['start'][0])*u[1]+(q[1]-w['start'][1])*u[0]
        x=min(m, key=lambda x: abs(along(x['start']))+abs(across(x['start'])))
        res.append([p+1, w['text'], [along(x['start']), along(x['end'])-along(w['end']), across(x['start'])]])
print(json.dumps(res))`, f, flat);
  let worst = 0;
  for (const [p, w, e] of ends) {
    if (!e) throw new Error(`page ${p}: "${w}" not carried`);
    const err = Math.max(Math.abs(e[0]), Math.abs(e[1]));
    worst = Math.max(worst, err);
    if (err > 1 || Math.abs(e[2]) > 8) throw new Error(`page ${p}: "${w}" carried with start/end off by ${e[0].toFixed(2)} / ${e[1].toFixed(2)} pt (${e[2].toFixed(2)} across)`);
  }
  console.log(`carried words on rotated, form-matrix and spaced pages (${ends.length}): worst start/end error ${worst.toFixed(2)} pt`);
  // overprint once, the repeat elsewhere kept
  // (pdfplumber's raw glyphs: poppler merges an exact overprint by itself)
  const dup = py(`import sys,json,pdfplumber
with pdfplumber.open(sys.argv[1]) as pdf:
    t=''.join(c['text'] for c in pdf.pages[4].chars)
print(json.dumps(t.count('DUPLICATE')))`, flat);
  console.log('flattened overprint page: DUPLICATE WORD x', dup);
  if (dup !== 2) throw new Error('want the overprinted line once plus the repeat elsewhere');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
  await t.close();

  // Redo refuses forms with any other use: a shared XObject dictionary, an annotation
  // appearance, a pattern; and reads a commented Do the same way at Save
  const g = build('p163_forms', `
fo=form(OLD)
shared=out.make_indirect(pikepdf.Dictionary(OCR=fo))
for _ in range(2):
    out.pages.append(src.pages[0]); p=out.pages[-1]
    p.Contents=out.make_stream(C0+b'\\nq /OCR Do Q')
    x=pikepdf.Dictionary({k: v for k, v in p.Resources.XObject.items()})
    p.Resources=pikepdf.Dictionary(XObject=x, Font=pikepdf.Dictionary(F1=F))
    p.Resources.XObject.OCR=fo
# 1, 2: the same form, reached through one indirect XObject dictionary on both pages
out.pages[0].Resources.XObject=shared; out.pages[1].Resources.XObject=shared
# (both also need the scan: put it in the shared dictionary)
shared.update({k: v for k, v in out.pages[0].Resources.XObject.items()})
for k, v in src.pages[0].Resources.XObject.items(): shared[k]=out.copy_foreign(v)
# 3: the page's form is also an annotation's appearance
f3=form(OLD); p=page(b'q /OCR Do Q', {'/OCR': f3})
p.Annots=out.make_indirect([out.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Annot, Subtype=pikepdf.Name.Stamp, Rect=[400,700,500,750], AP=pikepdf.Dictionary(N=f3)))])
# 4: the page's form is also used by a tiling pattern
f4=form(OLD); pat=out.make_stream(b'/X Do', Type=pikepdf.Name.Pattern, PatternType=1, PaintType=1, TilingType=1, BBox=[0,0,10,10], XStep=10, YStep=10, Resources=pikepdf.Dictionary(XObject=pikepdf.Dictionary(X=f4)))
page(b'q /OCR Do Q', {'/OCR': f4}, Pattern=pikepdf.Dictionary(P0=pat))
# 5: a once-used form invoked with a comment between the name and Do
page(b'q /OCR % note\\n Do Q', {'/OCR': form(OLD)})
`);
  const t2 = await launch(g);
  const r2 = await t2.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0], ...window.__ls.doc.pages.slice(2)], { redo: true }); await j.promise; return { kept: j.kept, ocred: j.ocred }; });
  const out2 = `${TMP}p163_forms_saved.pdf`;
  await t2.save(out2);
  const stale = [1, 2, 3, 4, 5].map((p) => text(out2, p).includes('STALEA'));
  const keptN = Object.values(r2.kept || {}).reduce((a, b) => a + b, 0);
  console.log('forms: kept', JSON.stringify(r2.kept), '| old layer still in pages 1-5:', stale.join(' '));
  // (1-4: the form has another use, kept and counted; 5: the commented Do is read the same
  // way when checked and at Save, so it's replaced, and not counted as kept)
  if (stale.slice(0, 4).some((s) => !s)) throw new Error('a form with another use lost its old layer');
  if (stale[4]) throw new Error('page 5: the once-used form behind a commented Do was not replaced');
  if (keptN !== 3) throw new Error(`want pages 1, 3, 4 counted as keeping their layer, got ${keptN}`);
  if (t2.errors().length) throw new Error(t2.errors().join('\n'));
};
