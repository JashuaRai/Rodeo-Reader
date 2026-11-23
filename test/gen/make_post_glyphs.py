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

# Review r7's fixtures. post_placement.pdf: two "I"s that spell the same close together, a
# phrase's and a standalone smaller one. post_repeated_kinds.pdf: "the" two and three
# times a line in every kind of hit: page 1 a scan with a kept invisible layer on two
# lines, two lines only recognition reads, a painted label of two lines; page 2 vector
# lines; page 3 a scan line of its own.
for f in ('Arial Bold', 'Georgia Italic'):
    pdfmetrics.registerFont(TTFont(f, f'/System/Library/Fonts/Supplemental/{f}.ttf'))


def show(c, x, y, s, font='Arial', em=16):
    t = c.beginText(x, H - y)
    t.setFont(font, em)
    t.textOut(s)
    c.drawText(t)


c = Canvas(str(root / 'post_placement.pdf'), pagesize=(W, H))
c.drawImage(scan([(55, 475, 'Confirm the shipping schedule'), (55, 510, 'before opening the central depot')]), 0, 0, W, H)
show(c, 64, 65, 'I finished', 'Georgia', 16)
show(c, 56, 65, 'I', 'Georgia', 16)
show(c, 64, 105, 'I completed', 'Georgia', 18)
show(c, 56, 111, 'I', 'Georgia', 13)
show(c, 55, 145, 'Ärztliche Prüfung', 'Arial', 16)
c.save()

c = Canvas(str(root / 'post_repeated_kinds.pdf'), pagesize=(W, H))
kept = [(55, 155, 'File the letter and the form or the receipt'), (55, 185, 'Write the name and the code')]
recognized = [(55, 265, 'Plan the route and the meeting or the trip'), (55, 300, 'Check the seal and the number')]
c.drawImage(scan(kept + recognized), 0, 0, W, H)
c.saveState()
for x, y, s in kept:
    t = c.beginText(x, H - y)
    t.setFont('Arial', 14)
    t.setTextRenderMode(3)
    t.textOut(s)
    c.drawText(t)
c.restoreState()
for x, y, s in [(55, 75, 'Check the desk and the drawer or the cabinet'), (55, 105, 'Open the door and the window')]:
    show(c, x, y, s)
c.showPage()
for x, y, s in [(55, 75, 'Move the table and the chair or the shelf'), (55, 110, 'Join the team and the group')]:
    show(c, x, y, s)
c.showPage()
c.drawImage(scan([(55, 75, 'Inspect the valve and the pump')]), 0, 0, W, H)
c.showPage()
c.save()

# post_hyphens.pdf: words broken at a line end, by a soft hyphen, by a hyphen, a compound
# broken at its own hyphen, a hyphen before a capital. Page 1 vector, page 2 the same
# painted over a scan (a recognized page), page 3 a scan of it (a printed hyphen, also for
# the soft one).
HY = [(60, 80, 'routine inspec­'), (60, 100, 'tion complete'),
      (60, 150, 'please re-'), (60, 170, 'view the file'),
      (60, 220, 'the follow-'), (60, 240, 'up visit'),
      (60, 290, 'the Anglo-'), (60, 310, 'Saxon era')]
c = Canvas(str(root / 'post_hyphens.pdf'), pagesize=(W, H))
for x, y, s in HY:
    show(c, x, y, s, 'Georgia', 16)
c.showPage()
c.drawImage(scan([(60, 400, 'Confirm the shipping schedule'), (60, 440, 'before opening the central depot')]), 0, 0, W, H)
for x, y, s in HY:
    show(c, x, y, s, 'Georgia', 16)
c.showPage()
c.drawImage(scan([(x, y, s.replace('­', '-')) for x, y, s in HY]), 0, 0, W, H)
c.showPage()
c.save()

# post_vector_page.pdf: one vector page with a little text, room below it to type.
c = Canvas(str(root / 'post_vector_page.pdf'), pagesize=(W, H))
show(c, 60, 80, 'Shipping manifest', 'Georgia', 16)
show(c, 60, 110, 'Review pending items', 'Georgia', 16)
c.save()

# Review r8's fixtures. post_billing.pdf: "is" twice in one printed line over a scan (a
# recognized page). post_shy_paragraph.pdf: a vector paragraph whose first line ends in a
# soft hyphen (the editor joins its two lines into one paragraph).
im = Image.new('L', (1224, 1300), 255)
ImageDraw.Draw(im).text((120, 210), 'ARCHIVE RECORDS', font=ImageFont.truetype(ARIAL, 42), fill=0)
ImageDraw.Draw(im).text((120, 300), 'FOUND ON MONDAY', font=ImageFont.truetype(ARIAL, 42), fill=0)
c = Canvas(str(root / 'post_billing.pdf'), pagesize=(612, 650))
c.drawImage(ImageReader(im), 0, 0, 612, 650)
c.setFont('Helvetica', 18)
c.drawString(80, 130, 'Billing: if the bill is due, is it paid? PAYMENT DUE')
c.save()
c = Canvas(str(root / 'post_shy_paragraph.pdf'), pagesize=(612, 650))
c.setFont('Arial', 16)
for i, s in enumerate(['The inspector completed the routine inspec­', 'tion at the office before noon on Friday.']):
    c.drawString(60, 650 - (80 + i * 24), s)
c.save()

# post_dropped.pdf: glyphs a reader of the content sees and pdf.js's text may leave out, over
# a scan line (a recognized page): a heading drawn twice in one place, and twice a little
# apart (a fake bold); lines that run off the right, left, top and bottom of the page, each
# before text that begins with the letters that went; a zero-width joiner and spaces.
c = Canvas(str(root / 'post_dropped.pdf'), pagesize=(W, H))
for turn in (0, 90):
    c.setPageRotation(turn)
    c.drawImage(scan([(60, 540, 'Confirm the shipping schedule')]), 0, 0, W, H)
    for dx in (0, 0):
        show(c, 60 + dx, 80, 'INVOICE TOTAL', 'Arial', 18)
    for dx in (0, 0.35):
        show(c, 60 + dx, 120, 'AMOUNT DUE', 'Arial', 18)
    c.saveState()  # (character spacing is graphics state)
    t = c.beginText(380, H - 160)
    t.setFont('Arial', 18)
    t.setCharSpace(40)
    t.textOut('INVOICE')  # (its last letters off the right edge)
    c.drawText(t)
    c.restoreState()
    show(c, 60, 200, 'CE is next', 'Arial', 16)
    show(c, -30, 240, 'EXCEEDS the left', 'Arial', 16)
    show(c, 60, 280, 'EX is next', 'Arial', 16)
    show(c, 60, -6, 'ABOVE the top', 'Arial', 16)
    show(c, 60, 320, 'ABOVE is next', 'Arial', 16)
    show(c, 60, H + 8, 'BELOW the page', 'Arial', 16)
    show(c, 60, 360, 'BELOW is next', 'Arial', 16)
    show(c, 60, 400, 'zero\u200djoiner   wide', 'Arial', 16)
    c.showPage()
c.save()
