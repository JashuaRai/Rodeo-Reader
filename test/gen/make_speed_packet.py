# A merged record packet for p440: 1200 pages. Printed pages, each with a font subset of its own
# (an object and a name per page, as every record of a merged packet brings): label and value
# rows, paragraphs, every tenth page a ruled table with drawn ticks. Three runs of 40 scans (a
# gray JPEG of the whole page), every other one under an invisible text layer.
# Run: test/.venv/bin/python -I test/gen/make_speed_packet.py <out.pdf>
import io
import os
import random
import sys
import zlib
from fontTools import subset
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont
from pikepdf import Array, Dictionary, Name, Pdf, Stream

SUP = '/System/Library/Fonts/Supplemental/'
WORDS = 'resident nursing assessment daily skilled therapy minutes oxygen wound care physician order medication review vital signs pain level diet transfer ambulation progress note plan goal family meeting discharge'.split()
LABELS = ['Diagnosis', 'Diet', 'Mobility', 'Transfer', 'Oxygen', 'Wound', 'Pain', 'Weight', 'Order', 'Goal']
SCANS = [i for start in (130, 500, 1010) for i in range(start, start + 40)]
rnd = random.Random(11)

def face(file):
    o = subset.Options(hinting=False)
    f = subset.load_font(SUP + file, o)
    s = subset.Subsetter(o)
    s.populate(unicodes=range(32, 127))
    s.subset(f)
    b = io.BytesIO()
    f.save(b)
    g = TTFont(io.BytesIO(b.getvalue()))
    cm, u = g.getBestCmap(), g['head'].unitsPerEm
    return zlib.compress(b.getvalue(), 6), len(b.getvalue()), [round(g['hmtx'][cm.get(i, '.notdef')][0] * 1000 / u) for i in range(32, 127)]

FACES = [('Arial', face('Arial.ttf')), ('Arial-BoldMT', face('Arial Bold.ttf'))]
pdf = Pdf.new()
def font(k, i):
    base, (data, n, widths) = FACES[k]
    prog = pdf.make_indirect(Stream(pdf, data, Filter=Name.FlateDecode, Length1=n))
    name = Name('/' + ''.join(chr(65 + i // 26 ** p % 26) for p in range(5)) + 'AB'[k] + '+' + base)
    fd = pdf.make_indirect(Dictionary(Type=Name.FontDescriptor, FontName=name, Flags=32, FontBBox=Array([-665, -325, 2000, 1040]), Ascent=905, Descent=-212, CapHeight=716, ItalicAngle=0, StemV=80, FontFile2=prog))
    return pdf.make_indirect(Dictionary(Type=Name.Font, Subtype=Name.TrueType, BaseFont=name, FirstChar=32, LastChar=126, Widths=Array(widths), Encoding=Name.WinAnsiEncoding, FontDescriptor=fd))

def words(n):
    s = ''
    while len(s) < n:
        s += rnd.choice(WORDS) + ' '
    return s.strip()

def text(f, size, x, y, s, mode=0):
    return f'BT /{f} {size} Tf {mode} Tr 1 0 0 1 {x} {y} Tm ({s}) Tj ET\n'

HELV = pdf.make_indirect(Dictionary(Type=Name.Font, Subtype=Name.Type1, BaseFont=Name.Helvetica))
FT = ImageFont.truetype(SUP + 'Arial.ttf', 21)
for i in range(1200):
    pg = pdf.add_blank_page(page_size=(612, 792))
    if i in SCANS:
        lines = [f'Scanned record {i + 1}'] + [words(70) for _ in range(30)]
        im = Image.new('L', (1275, 1650), 250)
        d = ImageDraw.Draw(im)
        for k, s in enumerate(lines):
            d.text((112, 90 + k * 42), s, font=FT, fill=40)
        b = io.BytesIO()
        im.save(b, 'JPEG', quality=60)
        xo = Stream(pdf, b.getvalue(), Type=Name.XObject, Subtype=Name.Image, Width=1275, Height=1650, ColorSpace=Name.DeviceGray, BitsPerComponent=8, Filter=Name.DCTDecode)
        ops = 'q 612 0 0 792 0 0 cm /I Do Q\n'
        if i % 2:
            ops += ''.join(text('H', 10.1, 53.8, 792 - (90 + k * 42 + 20) * 0.48, s, 3) for k, s in enumerate(lines))
        pg.Resources = Dictionary(XObject=Dictionary(I=xo), Font=Dictionary(H=HELV))
    else:
        pg.Resources = Dictionary(Font=Dictionary(A=font(0, i), B=font(1, i)))
        ops = text('B', 13, 54, 740, f'Progress note of page {i + 1}')
        if i % 10 == 5:
            for r in range(35):
                ops += f'0.5 w 54 {720 - r * 19} m 558 {720 - r * 19} l S\n'
            for c in range(8):
                ops += f'{54 + c * 72} 720 m {54 + c * 72} {720 - 34 * 19} l S\n'
            for r in range(34):
                for c in range(7):
                    x, y = 58 + c * 72, 707 - r * 19
                    ops += f'1.4 w {x} {y + 3} m {x + 4} {y - 1} l {x + 12} {y + 9} l S\n' if (r + c) % 5 == 3 else text('A', 9, x, y, str(rnd.randrange(400)))
        elif i % 2:
            for r in range(32):
                for c in range(2):
                    lab = rnd.choice(LABELS) + ': '
                    ops += f'BT /B 10 Tf 1 0 0 1 {54 + c * 260} {710 - r * 20} Tm ({lab}) Tj /A 10 Tf ({words(22)}) Tj ET\n'
        else:
            for p in range(5):
                for l in range(8):
                    ops += text('A', 10, 54, 710 - p * 124 - l * 14, words(84))
    pg.Contents = Stream(pdf, ops.encode())
pdf.save(sys.argv[1] + '.part', deterministic_id=True)
os.rename(sys.argv[1] + '.part', sys.argv[1])
