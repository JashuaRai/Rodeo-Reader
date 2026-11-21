# Fixture for p263 (post/kept-layer): one scanned paragraph upright, turned 90, 180, 270, and skewed 15 and 30 degrees.
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import ImageReader

root = Path(__file__).resolve().parents[1] / 'fixtures'
scale, size = 3, 640
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 24 * scale)
base = Image.new('L', (size * scale, size * scale), 245)
draw = ImageDraw.Draw(base)
for y, line in [(235, 'Please review the delivery schedule'), (266, 'before Friday afternoon.'), (350, 'Contact the warehouse coordinator.')]:
    draw.text((120 * scale, y * scale), line, font=font, fill=10, anchor='ls')

pdf = Canvas(str(root / 'post_rotations.pdf'), pagesize=(size, size))
for angle in [0, 90, 180, 270, 15, 30]:
    image = base.rotate(-angle, resample=Image.Resampling.BICUBIC, fillcolor=245)
    pdf.drawImage(ImageReader(image), 0, 0, size, size)
    pdf.showPage()
pdf.save()
