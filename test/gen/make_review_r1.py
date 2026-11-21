# Fixtures for integ's review-round-1 scenarios (p242-p248), after the
# reviewer's /tmp/lasso-integ-r1/generate.py and replace.py, with fewer pages.
# test/.venv/bin/python test/gen/make_review_r1.py
from io import BytesIO
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import ImageReader

out = Path(__file__).resolve().parent.parent / 'fixtures'
font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 62)

def scan(lines, bg=247):
    im = Image.new('L', (1080, 1400), bg)
    d = ImageDraw.Draw(im)
    for k, (y, s) in enumerate(lines):
        d.text((100, y), s, font=font, fill=15)
    return im

# rev_mixed.pdf: 6 pages, page 2 a scan (three lines), the rest vector text
c = Canvas(str(out / 'rev_mixed.pdf'), pagesize=(432, 560), pageCompression=1)
for i in range(1, 7):
    line = f'Maple record parcel {i:03}'
    if i == 2:
        b = BytesIO()
        scan([(190, line), (310, 'Silver lantern on the table'), (430, 'Blue ribbon marks the parcel')]).save(b, format='JPEG', quality=76)
        b.seek(0)
        c.drawImage(ImageReader(b), 0, 0, 432, 560)
    else:
        c.setFont('Helvetica', 19)
        c.drawString(40, 467, line)
        c.drawString(40, 441, 'The quarterly invoice is ready.')
        c.drawString(40, 415, 'File this copy in the archive.')
    c.showPage()
c.save()

# rev_replace.pdf: a scan whose old invisible layer is wrong (Redo replaces it)
c = Canvas(str(out / 'rev_replace.pdf'), pagesize=(432, 560))
c.drawImage(ImageReader(scan([(200, 'Silver lantern on the table')], 255)), 0, 0, 432, 560)
t = c.beginText(40, 460)
t.setFont('Helvetica', 25)
t.setTextRenderMode(3)
t.textLine('STALEPHRASE wrong sample')
c.drawText(t)
c.showPage()
c.drawString(40, 400, 'Filler sheet 2')
c.showPage()
c.save()

# rev_retained.pdf: a scan with a painted letterhead (Redo keeps the old layer)
# and an old invisible word over blank paper
c = Canvas(str(out / 'rev_retained.pdf'), pagesize=(432, 560))
c.drawImage(ImageReader(scan([(200, 'Silver lantern on the table')], 255)), 0, 0, 432, 560)
c.setFont('Helvetica', 12)
c.drawString(44, 525, 'VISIBLE LETTERHEAD')
t = c.beginText(44, 350)
t.setFont('Helvetica', 18)
t.setTextRenderMode(3)
t.textLine('KEPTBLANKTOKEN')
c.drawText(t)
c.showPage()
c.drawString(40, 400, 'Filler sheet 2')
c.showPage()
c.save()
print('ok')
