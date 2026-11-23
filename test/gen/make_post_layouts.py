# Seeded layouts of printed text for p356/p357 (post/kept-layer review r8, invariant a):
# usage: make_post_layouts.py <seed> <pages> <out.pdf>. Each page: a scan line (so the page
# is recognized) and painted text made of short repeated words (is, the, a, I, numbers),
# the same word several times on a line, a column of them, and a table of cells, in Arial,
# Georgia or Times at 9 to 16 pt. Synthetic: the words come from the lists below.
import random
import sys
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase import pdfmetrics

seed, pages, out = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
R = random.Random(seed)
SUP = '/System/Library/Fonts/Supplemental/'
FONTS = {'Arial': 'Arial.ttf', 'Georgia': 'Georgia.ttf', 'Times': 'Times New Roman.ttf'}
for n, f in FONTS.items():
    pdfmetrics.registerFont(TTFont(n, SUP + f))
SHORT = ['is', 'the', 'a', 'I', 'of', '12', '3', 'is', 'the', 'a']
LONG = ['bill', 'due', 'paid', 'record', 'invoice', 'total', 'it', 'and', 'or', 'item']
W = H = 600
scan_font = ImageFont.truetype(SUP + 'Arial.ttf', 42)
im = Image.new('L', (W * 3, H * 3), 250)
ImageDraw.Draw(im).text((60 * 3, 560 * 3), 'Confirm the shipping schedule before noon', font=scan_font, fill=10, anchor='ls')
bg = ImageReader(im)


def sentence(n):
    return ' '.join(R.choice(SHORT if R.random() < 0.55 else LONG) for _ in range(n))


c = Canvas(out, pagesize=(W, H))
for p in range(pages):
    c.drawImage(bg, 0, 0, W, H)
    y = 50
    # lines: the same short word several times
    for _ in range(R.randint(2, 4)):
        font, size = R.choice(list(FONTS)), R.choice([9, 10, 11, 12, 14, 16])
        c.setFont(font, size)
        c.drawString(R.randint(40, 80), H - y, sentence(R.randint(5, 10)))
        y += size + R.randint(4, 14)
    # a column: one word a line, at one x
    font, size, x = R.choice(list(FONTS)), R.choice([10, 12, 14]), R.randint(40, 300)
    c.setFont(font, size)
    for _ in range(R.randint(2, 5)):
        y += size + 3
        c.drawString(x, H - y, R.choice(SHORT))
    # a table: cells of one or two words, ruled
    rows, cols, x0, y0 = R.randint(2, 4), R.randint(2, 4), R.randint(40, 80), y + 30
    cw, rh = R.randint(70, 110), R.randint(18, 26)
    font, size = R.choice(list(FONTS)), R.choice([9, 10, 11, 12])
    c.setFont(font, size)
    for r in range(rows):
        for k in range(cols):
            c.rect(x0 + k * cw, H - (y0 + (r + 1) * rh), cw, rh)
            c.drawString(x0 + k * cw + 4, H - (y0 + (r + 1) * rh) + 6, sentence(R.randint(1, 2)))
    c.showPage()
c.save()
