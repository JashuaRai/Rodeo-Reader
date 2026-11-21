"""Search fixtures (reportlab + pikepdf). Usage: test/.venv/bin/python test/gen/make_search_fixtures.py

search_text.pdf, letter pages:
  1  two columns (left drawn first), a hyphenated line end (inter- / national),
     a phrase across a line break, curly quotes, accents, a run of spaces,
     Helvetica (standard font, no ToUnicode map)
  2  /Rotate 90 page, plus a line drawn at 30 degrees
  3  Carlito with fi ligature glyphs (U+FB01); Caladea with its ToUnicode map removed
  4  text inside a form XObject; invisible (Tr 3) text like an OCR layer
  5  'audit' in several forms, for counts (case, whole words)
  6  a line with 0.8 pt character spacing (Tc; at 3 pt pdf.js splits the words into letters)
search_text.json: where some words are (top-left origin, page units, unrotated page)
"""
import json, os
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
import pikepdf

ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
OUT = os.path.join(ROOT, 'test', 'fixtures')
FONTS = os.path.join(ROOT, 'renderer', 'fonts')
pdfmetrics.registerFont(TTFont('Carlito', os.path.join(FONTS, 'Carlito-Regular.ttf')))
pdfmetrics.registerFont(TTFont('Caladea', os.path.join(FONTS, 'Caladea-Regular.ttf')))
W, H = 612, 792
boxes = {}


def word(c, key, font, size, x, y, before, w):
    """record where `w` sits after `before` on a line drawn at (x, y) (bottom-left origin)"""
    x0 = x + pdfmetrics.stringWidth(before, font, size)
    boxes[key] = {'x': x0, 'w': pdfmetrics.stringWidth(w, font, size), 'base': H - y, 'size': size}


path = os.path.join(OUT, 'search_text.pdf')
c = canvas.Canvas(path, pagesize=(W, H), invariant=1)

# page 1: two columns
c.setFont('Helvetica', 10)
left = [
    'The left column starts here, about inter-',
    'national shipping. A phrase across a line',
    'break should match. Zebra crossing.',
    'The patient’s “quoted text” is here.',
    'Café résumé naïve façade.',
    'wide    gap between words',
]
for i, s in enumerate(left):
    assert pdfmetrics.stringWidth(s, 'Helvetica', 10) < 230, s
    c.drawString(72, 700 - 14 * i, s)
word(c, 'zebra', 'Helvetica', 10, 72, 700 - 28, 'break should match. ', 'Zebra')
right = ['Right column text about apples.', 'More apples in the right column.']
for i, s in enumerate(right):
    c.drawString(330, 700 - 14 * i, s)
c.showPage()

# page 2: /Rotate 90 (set below), and a line at 30 degrees
c.setFont('Helvetica', 12)
c.drawString(72, 700, 'Rotated page sentence with')
c.drawString(72 + pdfmetrics.stringWidth('Rotated page sentence with ', 'Helvetica', 12), 700, 'Walrus')
word(c, 'walrus', 'Helvetica', 12, 72, 700, 'Rotated page sentence with ', 'Walrus')  # /Rotate 90: x runs down the screen
c.saveState()
c.translate(150, 400)
c.rotate(30)
c.drawString(0, 0, 'Tilted Narwhal text')
c.restoreState()
c.showPage()

# page 3: ligatures; a font without ToUnicode
c.setFont('Carlito', 14)
c.drawString(72, 700, 'Please conﬁrm the ﬁnal ﬁle.')
c.setFont('Caladea', 14)
c.drawString(72, 660, 'Nomap Caladea sentence with Ocelot')
c.showPage()

# page 4: form XObject; invisible text
c.beginForm('box')
c.setFont('Helvetica', 12)
c.drawString(100, 600, 'Inside the form box Kestrel')
c.endForm()
c.doForm('box')
t = c.beginText(72, 400)
t.setTextRenderMode(3)
t.setFont('Helvetica', 12)
t.textLine('Invisible OCR layer Heron')
c.drawText(t)
c.showPage()

# page 5: counts
c.setFont('Helvetica', 11)
lines = [
    'audit Audit AUDIT audits auditor',
    'pre-audit audit. (audit) audit, audit; audit',
    'reaudit Audited audit',
]
for i, s in enumerate(lines):
    c.drawString(72, 700 - 16 * i, s)
c.showPage()

# page 6: character spacing (Tc), so glyph widths alone don't place the letters
t = c.beginText(72, 700)
t.setFont('Helvetica', 12)
t.setCharSpace(0.8)
t.textLine('Spaced letters Ibis here')
c.drawText(t)
c.showPage()
c.save()

pdf = pikepdf.open(path, allow_overwriting_input=True)
pdf.pages[1].obj['/Rotate'] = 90
for name, font in pdf.pages[2].obj.Resources.Font.items():
    if 'Caladea' in str(font.get('/BaseFont')) and '/ToUnicode' in font:
        del font['/ToUnicode']
pdf.save(path, deterministic_id=True)
with open(os.path.join(OUT, 'search_text.json'), 'w') as f:
    json.dump(boxes, f, indent=1)
print('wrote', path, boxes)
