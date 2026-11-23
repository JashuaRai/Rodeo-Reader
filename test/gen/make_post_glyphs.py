# Fixtures for p349 and p263's highlight check (post/kept-layer review r6).
# post_painted_forms.pdf: painted (vector) labels in Georgia with what pdf.js reads as
# other characters than the glyphs: ligatures (fi, fl, ffi), small caps made of two sizes,
# a soft hyphen at a line end, accents composed and decomposed, a letter-spaced capital
# heading (Tc). Pages 1 and 2 the labels, 3 and 4 the heading; 1 and 3 over a scan line (a
# recognized page), 2 and 4 alone (vector).
# post_select.pdf: page 1 a scan with an old invisible layer on two lines (kept: Redo
# can't replace it, the page has painted text), a line only recognition reads, and a
# painted label; each has "the" twice. Page 2 a scan line of its own.
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase import pdfmetrics

root = Path(__file__).resolve().parents[1] / 'fixtures'
ARIAL = '/System/Library/Fonts/Supplemental/Arial.ttf'
pdfmetrics.registerFont(TTFont('Georgia', '/System/Library/Fonts/Supplemental/Georgia.ttf'))
pdfmetrics.registerFont(TTFont('Arial', ARIAL))
W = H = 600
scan_font = ImageFont.truetype(ARIAL, 42)  # 14 pt at 3 px per pt


def scan(lines):
    im = Image.new('L', (W * 3, H * 3), 250)
    d = ImageDraw.Draw(im)
    for x, y, s in lines:
        d.text((x * 3, y * 3), s, font=scan_font, fill=10, anchor='ls')
    return ImageReader(im)


def labels(c):
    def text(x, y, s, size=16, space=0):
        t = c.beginText(x, H - y)
        t.setFont('Georgia', size)
        t.setCharSpace(space)
        t.textOut(s)
        c.drawText(t)
    text(60, 60, 'Oﬃce ﬁle ﬂoor')
    # small caps: capitals at two sizes, one word each
    x = 60
    for word in ['Report', 'Summary']:
        t = c.beginText(x, H - 100)
        t.setFont('Georgia', 18)
        t.textOut(word[0])
        t.setFont('Georgia', 13)
        t.textOut(word[1:].upper() + ' ')
        c.drawText(t)
        x = t.getX()
    text(60, 140, 'routine inspec­')
    text(60, 162, 'tion complete')
    text(60, 200, 'Café résumé')
    text(60, 230, 'Café résumé')


def spaced(c):
    t = c.beginText(60, H - 270)
    t.setFont('Georgia', 16)
    t.setCharSpace(6)
    t.textOut('ANNUAL REPORT')
    c.drawText(t)


c = Canvas(str(root / 'post_painted_forms.pdf'), pagesize=(W, H))
line = scan([(60, 400, 'Confirm the shipping schedule'), (60, 440, 'before opening the central depot')])
for draw, over in [(labels, True), (labels, False), (spaced, True), (spaced, False)]:
    if over:
        c.drawImage(line, 0, 0, W, H)
    draw(c)
    c.showPage()
c.save()

c = Canvas(str(root / 'post_select.pdf'), pagesize=(W, H))
kept = [(60, 200, 'check the box and the form'), (60, 240, 'keep the copy and the stamp')]
c.drawImage(scan(kept + [(60, 320, 'sign the sheet and the card')]), 0, 0, W, H)
c.saveState()  # (render mode is graphics state: the label after it stays painted)
for x, y, s in kept:
    t = c.beginText(x, H - y)
    t.setFont('Arial', 14)
    t.setTextRenderMode(3)
    t.textOut(s)
    c.drawText(t)
c.restoreState()
c.setFont('Georgia', 16)
c.drawString(60, H - 100, 'the clerk and the desk')
c.showPage()
c.drawImage(scan([(60, 200, 'file the notice and the seal')]), 0, 0, W, H)
c.showPage()
c.save()

# post_two_column_table.pdf (review r6's fixture): a two-column scan with table rules and a
# painted heading in Arial whose "fi" is the ligature glyph.
im = Image.new('L', (1800, 1800), 255)
d = ImageDraw.Draw(im)
for x, y, s in [(95, 170, 'Silver lantern depot'), (95, 210, 'Warehouse safety notes'), (350, 170, 'Shipping schedule review'), (350, 210, 'Dispatch status pending'), (95, 330, 'Unit count confirmed'), (350, 330, 'Inspection complete today'), (95, 360, 'Blue containers recorded'), (350, 360, 'Central depot closes')]:
    d.text((x * 3, y * 3), s, font=ImageFont.truetype(ARIAL, 42), fill=0)
c = Canvas(str(root / 'post_two_column_table.pdf'), pagesize=(W, H))
c.drawImage(ImageReader(im), 0, 0, W, H)
for y in (280, 320, 350, 390):
    c.line(75, H - y, 565, H - y)
for x in (75, 325, 565):
    c.line(x, 210, x, 320)
c.setFont('Arial', 20)
c.drawString(95, 480, 'Of\ufb01ce of Emergency Management')  # (O f fi-ligature c e)
c.save()
