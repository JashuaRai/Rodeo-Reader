# Made-up pages for the Remove tool's Whole mark mode (p460, p461): signature-like scribbles on scans and
# vector pages. python make_marks.py <folder>: marks.pdf, base.pdf (the same pages without the
# signatures: what is left after a removal) and marks.json (where each signature is, page units).
import io, json, sys, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

out = sys.argv[1].rstrip('/') + '/'
W, H, K = 2550, 3300, 300 / 72
FONT = '/System/Library/Fonts/Supplemental/Arial.ttf'
font = lambda pt: ImageFont.truetype(FONT, round(pt * K))
LOREM = ['The resident was seen this morning and is resting in bed without complaint.', 'Vital signs were taken at the start of the shift and recorded in the chart.',
         'Family was called and the plan of care was reviewed with the nurse on duty.', 'Skin is intact and no new areas were noted during the weekly assessment.']

def bez(p, n=160):
    t = np.linspace(0, 1, n)[:, None]
    a, b, c, d = [np.array(q, float) for q in p]
    return (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d

# strokes in points, 170 wide, 46 high: a capital, a running hand, its dot, a cross stroke, a flourish after a pen lift
STROKES = [
    [((4, 30), (2, 2), (34, -6), (30, 18)), ((30, 18), (26, 46), (6, 44), (14, 30)), ((14, 30), (22, 18), (34, 40), (44, 28))],
    [((47, 28), (50, 14), (56, 14), (54, 28)), ((54, 28), (54, 36), (62, 34), (64, 24)), ((64, 24), (66, 10), (74, 12), (70, 30)), ((70, 30), (74, 38), (84, 30), (88, 20))],
    [((91, 22), (94, 4), (103, -2), (100, 26)), ((100, 26), (98, 44), (112, 34), (118, 22))],
    [((121, 24), (130, 34), (142, 18), (168, 14))],
]
CROSS = [((86, 13), (94, 11), (104, 11), (112, 9))]
DOT = (78, 8.6, 1.3)
ALL = STROKES + [CROSS]
def sign(d, x, y, k, scale=1, width=1.5, ink=0):
    for n, s in enumerate(ALL):
        for m, p in enumerate(s):
            pts = bez(p)
            for i, (a, b) in enumerate(pts):
                w = width * (0.75 + 0.45 * math.sin(i / 25 + n + m)) * k * scale ** 0.3
                cx, cy = (x + a * scale) * k, (y + b * scale) * k
                d.ellipse([cx - w / 2, cy - w / 2, cx + w / 2, cy + w / 2], fill=ink)
    cx, cy, r = (x + DOT[0] * scale) * k, (y + DOT[1] * scale) * k, DOT[2] * k
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=ink)

def text(d, x, base, s, pt=10):
    d.text((x * K, base * K), s, font=font(pt), fill=0, anchor='ls')

def scan(layout, signed):
    im = Image.new('L', (W, H), 255)
    d = ImageDraw.Draw(im)
    for i, s in enumerate(LOREM * 2):
        text(d, 72, 90 + 14 * i, s)
    layout(d)
    if signed:
        signed(d)
    return im
RULE = lambda d, y=400, x0=72, x1=330, t=1: d.rectangle([x0 * K, y * K, x1 * K, (y + t) * K], fill=0)
def form(d):
    RULE(d)
    text(d, 72, 412, 'Signature of the attending physician')
    text(d, 340, 399, 'Date')
def bitonal(im):
    return im.convert('L').point(lambda v: 255 if v > 128 else 0).convert('1')
rng = np.random.default_rng(7)
NOISE = rng.normal(0, 3, (H, W))
def grey(im):
    a = np.asarray(im.filter(ImageFilter.GaussianBlur(1.1)), float)
    a = 18 + a * (222 / 255) + NOISE
    buf = io.BytesIO()
    Image.fromarray(np.clip(a, 0, 255).astype('uint8')).save(buf, 'JPEG', quality=88)
    buf.seek(0)
    return buf

pages = []  # (name, signed or not -> draw on canvas, box, click, rotate)
def image_page(im_of, hidden=None):
    def draw(c, signed):
        im = im_of(signed)
        c.drawImage(ImageReader(im), 0, 0, 612, 792)
        if hidden:
            t = c.beginText()
            t.setTextRenderMode(3)
            for x, base, s, pt in hidden:
                t.setFont('Helvetica', pt)
                t.setTextOrigin(x, 792 - base)
                t.textOut(s)
            c.drawText(t)
    return draw
S = lambda x, y, **k: (lambda d: sign(d, x, y, K, **k))
def add(name, draw, x, y, scale=1, **k):
    # click: on the running hand, a little into its first downstroke
    q = bez(STROKES[1][0])[70]
    box, at = [x, y - 4, 172 * scale, 54 * scale], [x + q[0] * scale, y + q[1] * scale]
    if k.get('rotate') == 90:  # (as the page shows)
        box, at = [792 - box[1] - box[3], box[0], box[3], box[2]], [792 - at[1], at[0]]
    pages.append(dict(name=name, draw=draw, box=box, at=at, **k))

add('bitonal, above the rule', image_page(lambda s: ImageReader_safe(bitonal(scan(form, S(110, 346) if s else None)))), 110, 346)
add('grey, over the rule', image_page(lambda s: grey(scan(form, S(110, 363) if s else None))), 110, 363)
add('bitonal, over a tilted rule', image_page(lambda s: ImageReader_safe(bitonal(scan(form, S(110, 363) if s else None).rotate(0.4, resample=Image.BICUBIC, center=(W / 2, H / 2), fillcolor=255)))), 110, 363, tilt=0.4)
def vtext(c, rule=True):
    c.setFont('Helvetica', 10)
    for i, s in enumerate(LOREM * 2):
        c.drawString(72, 792 - (90 + 14 * i), s)
    c.drawString(72, 792 - 412, 'Signature of the attending physician')
    c.setLineWidth(0.8)
    c.line(72, 792 - 400, 330, 792 - 400)
def picture(c, signed):
    vtext(c)
    if signed:
        k = 200 / 72
        im = Image.new('RGBA', (round(176 * k), round(60 * k)), (255, 255, 255, 0))
        sign(ImageDraw.Draw(im), 2, 6, k, ink=(20, 30, 110, 255))
        c.drawImage(ImageReader(im), 108, 792 - (364 + 60), 176, 60, mask='auto')
add('vector, a picture over the rule and the label', picture, 110, 370)
def paths(c, signed):
    vtext(c)
    if signed:
        c.setLineWidth(1.4)
        c.setLineCap(1)
        P = lambda q: (110 + q[0], 792 - (366 + q[1]))
        for s in ALL:
            p = c.beginPath()
            p.moveTo(*P(s[0][0]))
            for a, b, e, d in s:
                p.curveTo(*P(b), *P(e), *P(d))
            c.drawPath(p, stroke=1, fill=0)
        c.circle(110 + DOT[0], 792 - (366 + DOT[1]), DOT[2], stroke=0, fill=1)
add('vector paths, the page turned', paths, 110, 366, rotate=90)
TOUCH = [(72, 90 + 14 * i, s, 10) for i, s in enumerate(LOREM * 2)] + [(72, 412, 'Signature of the attending physician', 10)]
add('bitonal, touching a recognized line', image_page(lambda s: ImageReader_safe(bitonal(scan(form, S(110, 376) if s else None))), TOUCH), 110, 376)
add('bitonal, close to text nobody recognized', image_page(lambda s: ImageReader_safe(bitonal(scan(form, S(110, 190) if s else None)))), 110, 190)
def huge(d):
    for i in range(14):
        d.line([tuple(q) for q in bez(((300 + 40 * i, 800), (2200, 900 + 90 * i), (200, 1500 + 60 * i), (2300, 2600 - 30 * i)))], fill=0, width=9)
add('a huge scribble', image_page(lambda s: ImageReader_safe(bitonal(scan(form, huge if s else None)))), 60, 190)
def blank(c, signed):
    vtext(c)
add('no signature', blank, 110, 346)

def ImageReader_safe(im):
    b = io.BytesIO()
    im.save(b, 'PNG')
    b.seek(0)
    return b
for f, signed in (('marks', True), ('base', False)):
    c = canvas.Canvas(out + f + '.pdf', pagesize=(612, 792))
    for p in pages:
        if p.get('rotate'):
            c.setPageRotation(p['rotate'])
        p['draw'](c, signed)
        c.showPage()
        c.setPageRotation(0)
    c.save()
json.dump([{k: v for k, v in p.items() if k != 'draw'} for p in pages], open(out + 'marks.json', 'w'))
