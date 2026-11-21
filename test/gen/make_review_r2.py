# Fixtures for integ's review-round-2 scenarios (p250-p256), after the
# reviewer's /tmp/lasso-integ-r2/make-r2.py, with fewer pages.
# test/.venv/bin/python test/gen/make_review_r2.py
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import ImageReader
import pikepdf as p

out = Path(__file__).resolve().parent.parent / 'fixtures'
im = Image.new('L', (1080, 1400), 242)
font = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 62)
ImageDraw.Draw(im).text((100, 200), 'Silver lantern on the table', font=font, fill=15)

# rev2_wrong.pdf / rev2_shifted.pdf: a scan with a painted letterhead (Redo keeps
# the old layer), an old invisible word over the scan's first word (a wrong one,
# or the right one out of register) and one over blank paper
for tag, token, y in [('wrong', 'Copper', 462), ('shifted', 'Silver', 446)]:
    c = Canvas(str(out / f'rev2_{tag}.pdf'), pagesize=(432, 560))
    c.drawImage(ImageReader(im), 0, 0, 432, 560)
    c.setFont('Helvetica', 12)
    c.drawString(44, 525, 'VISIBLE LETTERHEAD')
    for x, yy, size, text in [(39, y, 25, token), (44, 350, 18, 'KEPTBLANKTOKEN')]:
        t = c.beginText(x, yy)
        t.setFont('Helvetica', size)
        t.setTextRenderMode(3)
        t.textLine(text)
        c.drawText(t)
    c.showPage()
    c.drawString(40, 400, 'Filler sheet 2')
    c.showPage()
    c.save()

# rev2_placements.pdf: page 15 (far from the first page, so the app hasn't surveyed
# it) draws a full-page scan four forms deep
pdf = p.Pdf.new()
N, D, A = p.Name, p.Dictionary, p.Array
scan = pdf.make_stream(im.tobytes(), Type=N.XObject, Subtype=N.Image, ColorSpace=N.DeviceGray, Width=1080, Height=1400, BitsPerComponent=8)
def form(ops, xo):
    return pdf.make_stream(ops.encode(), Type=N.XObject, Subtype=N.Form, BBox=A([0, 0, 432, 560]), Resources=D(XObject=D(xo)))
deep = form('432 0 0 560 0 0 cm /Im Do', {'/Im': scan})
for _ in range(3):
    deep = form('/F Do', {'/F': deep})
for _ in range(14):
    pdf.add_blank_page(page_size=(432, 560))
pg = pdf.add_blank_page(page_size=(432, 560))
pg.Resources = D(XObject=D(Deep=deep))
pg.Contents = pdf.make_stream(b'q /Deep Do Q')
pdf.save(out / 'rev2_placements.pdf')
print('ok')

# review round 3 (after the reviewer's word-width.py and coincident40):
# rev3_width.pdf: a printed line rendered to a scan, the same line as an invisible layer
# in register (a proportional font: character counts put its words far off)
import io, subprocess, tempfile
line = 'Little Lily will till the field with Bill. Silver MOUNTAIN MEADOW SUMMER MARKET'
with tempfile.TemporaryDirectory() as d:
    raw = Path(d) / 'print.pdf'
    c = Canvas(str(raw), pagesize=(720, 540))
    c.setFont('Helvetica', 18)
    c.drawString(35, 410, line)
    c.showPage()
    c.save()
    shot = Image.open(io.BytesIO(subprocess.check_output(['pdftoppm', '-r', '240', '-png', str(raw)]))).convert('L')
c = Canvas(str(out / 'rev3_width.pdf'), pagesize=(720, 540))
c.drawImage(ImageReader(shot), 0, 0, 720, 540)
c.setFont('Helvetica', 16)
c.drawString(35, 500, 'Account statement')
t = c.beginText(35, 410)
t.setFont('Helvetica', 18)
t.setTextRenderMode(3)
t.textLine(line)
c.drawText(t)
c.showPage()
c.drawString(40, 400, 'Filler sheet 2')
c.showPage()
c.save()

# rev3_coincident.pdf: rev2_wrong plus an invisible HEADERREF over the printed letterhead
c = Canvas(str(out / 'rev3_coincident.pdf'), pagesize=(432, 560))
c.drawImage(ImageReader(im), 0, 0, 432, 560)
c.setFont('Helvetica', 12)
c.drawString(44, 525, 'VISIBLE LETTERHEAD')
for x, yy, size, text in [(39, 462, 25, 'Copper'), (44, 350, 18, 'KEPTBLANKTOKEN'), (45, 525, 12, 'HEADERREF')]:
    t = c.beginText(x, yy)
    t.setFont('Helvetica', size)
    t.setTextRenderMode(3)
    t.textLine(text)
    c.drawText(t)
c.showPage()
c.drawString(40, 400, 'Filler sheet 2')
c.showPage()
c.save()
print('r3 ok')
