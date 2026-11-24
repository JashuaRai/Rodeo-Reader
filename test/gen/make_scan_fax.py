# Fixture for one digit edited on a poor scan (p456): post_scan_fax.pdf, pages of the same made-up
# words as a fax machine or a soft scanner leaves them. Page 1: 1-bit, 200 dpi, ragged edges, specks,
# a little skew. Page 2: the same picture as 8-bit gray, lossless. Page 3: as an RGB JPEG. Page 4: a
# soft gray scan, 200 dpi (no pure black, blurred edges, grain). Page 5: a standard-resolution fax,
# 204 x 98 dpi, 1-bit.
# Run: test/.venv/bin/python test/gen/make_scan_fax.py
import io
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from pikepdf import Pdf, Name, Dictionary, Stream

OUT = os.path.join(os.path.dirname(__file__), '..', 'fixtures', 'post_scan_fax.pdf')
BOLD = '/System/Library/Fonts/Supplemental/Arial Narrow Bold.ttf'
REG = '/System/Library/Fonts/Supplemental/Arial.ttf'
HEAD = 'HARBOR VIEW TRAINING RECORD'
BLOCK = ['The trainee attended the morning session and the safety', 'review at the main desk on 03/14/2025 at 10:45 am.']
REST = ['Supplies counted 126 boxes of paper and 48 folders.', 'Room 217 was cleaned and the keys were returned.']
K = 4

def words(dpi_x, dpi_y, skew):
    w, h = int(8.5 * 200 * K), int(11 * 200 * K)
    im = Image.new('L', (w, h), 255)
    d = ImageDraw.Draw(im)
    pt = 200 * K / 72
    d.text((72 * pt, 60 * pt), HEAD, font=ImageFont.truetype(REG, int(14 * pt)), fill=0)
    f = ImageFont.truetype(BOLD, int(9 * pt))
    for i, s in enumerate(BLOCK):
        d.text((72 * pt, (120 + i * 11) * pt), s, font=f, fill=0)
    f = ImageFont.truetype(REG, int(10 * pt))
    for i, s in enumerate(REST):
        d.text((72 * pt, (190 + i * 40) * pt), s, font=f, fill=0)
    im = im.rotate(skew, Image.BICUBIC, fillcolor=255)
    return im.resize((int(8.5 * dpi_x), int(11 * dpi_y)), Image.BOX)

def noise(shape, rng, sigma):
    n = rng.normal(0, 1, shape)
    g = np.asarray(Image.fromarray((n * 40 + 128).clip(0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(sigma)), float) - 128
    return g / g.std()

def fax(dpi_x, dpi_y, seed):
    rng = np.random.default_rng(seed)
    a = np.asarray(words(dpi_x, dpi_y, 0.25).filter(ImageFilter.GaussianBlur(0.5)), float)
    bw = a + 34 * noise(a.shape, rng, 0.8) * ((a < 250) & (a > 5)) > 132
    for _ in range(900):
        y, x = rng.integers(0, a.shape[0] - 2), rng.integers(0, a.shape[1] - 2)
        bw[y:y + rng.integers(1, 3), x:x + rng.integers(1, 3)] = False
    for _ in range(300): # (holes and nicks)
        y, x = rng.integers(0, a.shape[0] - 1), rng.integers(0, a.shape[1] - 1)
        bw[y, x] = True
    return bw

pdf = Pdf.new()
def page(stream):
    pg = pdf.add_blank_page(page_size=(612, 792))
    pg.Resources = Dictionary(XObject=Dictionary(I=stream))
    pg.Contents = Stream(pdf, b'q 612 0 0 792 0 0 cm /I Do Q')
def picture(data, w, h, cs, bpc, **kw):
    return Stream(pdf, data, Type=Name.XObject, Subtype=Name.Image, Width=w, Height=h, ColorSpace=cs, BitsPerComponent=bpc, **kw)

bw = fax(200, 200, 11)
h, w = bw.shape
page(picture(np.packbits(bw, axis=1).tobytes(), w, h, Name.DeviceGray, 1))
g = np.where(bw, 255, 0).astype(np.uint8)
page(picture(g.tobytes(), w, h, Name.DeviceGray, 8))
b = io.BytesIO()
Image.fromarray(np.repeat(g[..., None], 3, axis=2)).save(b, 'JPEG', quality=88, subsampling=0)
page(picture(b.getvalue(), w, h, Name.DeviceRGB, 8, Filter=Name.DCTDecode))
rng = np.random.default_rng(5)
a = np.asarray(words(200, 200, 0.25).filter(ImageFilter.GaussianBlur(1.1)), float) / 255
soft = 238 * a + 58 * (1 - a) + rng.normal(0, 3, a.shape)
page(picture(np.clip(soft, 0, 255).astype(np.uint8).tobytes(), w, h, Name.DeviceGray, 8))
bw = fax(204, 98, 13)
h, w = bw.shape
page(picture(np.packbits(bw, axis=1).tobytes(), w, h, Name.DeviceGray, 1))
pdf.save(OUT, deterministic_id=True)
