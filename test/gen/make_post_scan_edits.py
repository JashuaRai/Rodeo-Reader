# Fixture for editing recognized text (p450 to p453): post_scan_edits.pdf, scans of the same
# words. Page 1: lossless gray, 288 dpi, a picture on part of the page under a printed header;
# page 2: a JPEG of a whole page, 200 dpi, grainy on tinted paper; page 3: the same, its lines
# at a slope; page 4: 1-bit, 300 dpi.
# Run: test/.venv/bin/python test/gen/make_post_scan_edits.py
import io
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from pikepdf import Pdf, Name, Dictionary, Stream

OUT = os.path.join(os.path.dirname(__file__), '..', 'fixtures', 'post_scan_edits.pdf')
ARIAL = '/System/Library/Fonts/Supplemental/Arial.ttf'
NOTES = ['Scanned intake 0523 completed at the desk.', 'Floor review 0421 approved for training.', 'Next assessment 0723 is scheduled.']
PARA = ['The resident was seen by the covering nurse on the', 'morning round and answered every question that was', 'asked. Pulse 72 and steady. Lunch was taken in the', 'dining room with two other residents.']

def draw(size, px, at, lead, lines, k=1, color=0):
    im = Image.new('L', (size[0] * k, size[1] * k), 255)
    d = ImageDraw.Draw(im)
    f = ImageFont.truetype(ARIAL, px * k)
    for i, s in enumerate(lines):
        d.text((at[0] * k, (at[1] + i * lead) * k), s, font=f, fill=color)
    return im

def notes_and_para(size, px, x, y, lead):
    a = np.minimum(np.asarray(draw(size, px, (x, y), int(lead * 1.9), NOTES, 3)), np.asarray(draw(size, px, (x, y + int(lead * 8)), lead, PARA, 3)))
    return Image.fromarray(a).resize(size, Image.BOX)

pdf = Pdf.new()
def page(stream, box, extra=b''):
    pg = pdf.add_blank_page(page_size=(612, 792))
    pg.Resources = Dictionary(XObject=Dictionary(I=stream), Font=Dictionary(F=Dictionary(Type=Name.Font, Subtype=Name.Type1, BaseFont=Name.Helvetica)))
    pg.Contents = Stream(pdf, extra + b'q %g 0 0 %g %g %g cm /I Do Q' % (box[2], box[3], box[0], box[1]))

def gray(im):
    return Stream(pdf, np.asarray(im).tobytes(), Type=Name.XObject, Subtype=Name.Image, Width=im.width, Height=im.height, ColorSpace=Name.DeviceGray, BitsPerComponent=8)

def jpeg(im):
    b = io.BytesIO()
    im.save(b, 'JPEG', quality=90)
    return Stream(pdf, b.getvalue(), Type=Name.XObject, Subtype=Name.Image, Width=im.width, Height=im.height, ColorSpace=Name.DeviceRGB, BitsPerComponent=8, Filter=Name.DCTDecode)

# 1
im = notes_and_para((1480, 1200), 40, 45, 50, 50)
page(gray(im), (56, 355, 370, 300), b'BT /F 12 Tf 56 734 Td (HARBOR VIEW TRAINING RECORD) Tj ET ')
# 2 and 3
rng = np.random.default_rng(7)
for slope in (0, 1.6):
    ink = notes_and_para((1700, 2200), 32, 200, 300, 42).rotate(slope, Image.BICUBIC, fillcolor=255).filter(ImageFilter.GaussianBlur(0.6))
    a = np.asarray(ink, float)[..., None] / 255
    paper = np.array([246.0, 240.0, 226.0]) + rng.normal(0, 3, (2200, 1700, 1))
    out = paper * a + (np.array([38.0, 36.0, 44.0]) + rng.normal(0, 8, (2200, 1700, 1))) * (1 - a)
    page(jpeg(Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))), (0, 0, 612, 792))
# 4
bw = notes_and_para((2550, 3300), 48, 300, 450, 62).point(lambda v: 255 if v > 128 else 0).convert('1')
page(Stream(pdf, bw.tobytes(), Type=Name.XObject, Subtype=Name.Image, Width=2550, Height=3300, ColorSpace=Name.DeviceGray, BitsPerComponent=1), (0, 0, 612, 792))
pdf.save(OUT, deterministic_id=True)
