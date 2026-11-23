# Fixture for p264 (post/kept-layer): a scanned line of one- and two-letter words, close set.
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import ImageReader

root = Path(__file__).resolve().parents[1] / 'fixtures'
scale, w, h = 3, 560, 300
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 24 * scale)
im = Image.new('L', (w * scale, h * scale), 250)
d = ImageDraw.Draw(im)
d.text((60 * scale, 120 * scale), 'If it is so, we go to an inn.', font=font, fill=10, anchor='ls')
x = 60 * scale
for word in ['an', 'it', 'to', 'of', 'a', 'is', 'up', 'we', 'I', 'go']:
    d.text((x, 180 * scale), word, font=font, fill=10, anchor='ls')
    x += d.textlength(word, font=font) + 0.14 * 24 * scale  # (tight: about half a space)
x = 60 * scale
for word in ['on', 'in', 'at', 'by', 'or', 'as', 'so', 'no', 'if', 'do']:
    d.text((x, 240 * scale), word, font=font, fill=10, anchor='ls')
    x += d.textlength(word, font=font) + 0.12 * 24 * scale
pdf = Canvas(str(root / 'post_short.pdf'), pagesize=(w, h))
pdf.drawImage(ImageReader(im), 0, 0, w, h)
pdf.showPage()
pdf.save()
