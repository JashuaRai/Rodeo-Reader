"""Search fixtures (reportlab + pikepdf). Usage: test/.venv/bin/python test/gen/make_search_fixtures.py

search_text.pdf, letter pages:
  1  two columns (left drawn first), a hyphenated line end (inter- / national),
     a phrase across a line break, curly quotes, accents, a run of spaces,
     Helvetica (standard font, no ToUnicode map)
  2  /Rotate 90 page, plus a line drawn at 30 degrees
  3  Carlito with fi ligature glyphs (U+FB01); Caladea with its ToUnicode map removed
  4  text inside a form XObject; invisible (Tr 3) text like an OCR layer
  5  'audit' in several forms, for counts (case, whole words)
  7  balanced TJ numbers inside one item, and Tz 150 with Tw (positions only the content stream knows)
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
    'wide  gap between words',  # two spaces (four read like a table gutter)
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
# page 7: glyph positions that only the content stream knows: balanced TJ
# numbers inside one pdf.js item (X, Y, Z each 1.2 pt further right than their
# widths alone put them, the line's total width unchanged), and 150%
# horizontal scaling with word spacing
helv = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1, BaseFont=pikepdf.Name.Helvetica, Encoding=pikepdf.Name.WinAnsiEncoding))
content = b'BT /F1 12 Tf 72 600 Td [(ABCD) -100 (X) -100 (Y) -100 (Z) 300 (EFGH)] TJ ET BT /F1 12 Tf 150 Tz 2 Tw 72 560 Td (Wide Tz text here) Tj ET BT /F1 12 Tf 100 Tz 0 Tw 72 520 Td [(ABCD) -100 (QRS) 100 (EFGH)] TJ ET'
page7 = pikepdf.Page(pikepdf.Dictionary(Type=pikepdf.Name.Page, MediaBox=[0, 0, W, H], Resources=pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=helv)), Contents=pdf.make_stream(content)))
pdf.pages.append(page7)
sw = lambda t, size=12: pdfmetrics.stringWidth(t, 'Helvetica', size)
boxes['xyz'] = {'x': 72 + sw('ABCD') + 1.2, 'w': sw('XYZ') + 2.4, 'base': H - 600, 'size': 12}  # X, Y, Z each 1.2 pt further right
boxes['qrs'] = {'x': 72 + sw('ABCD') + 1.2, 'w': sw('QRS'), 'base': H - 520, 'size': 12}  # one item, balanced: its total width says nothing
boxes['tz'] = {'x': 72 + 1.5 * (sw('Wide Tz ') + 2 * 2), 'w': 1.5 * sw('text'), 'base': H - 560, 'size': 12}
# page 6: Tc 0.8 on every character
boxes['ibis'] = {'x': 72 + sw('Spaced letters ') + 15 * 0.8, 'w': sw('Ibis') + 3 * 0.8, 'base': H - 700, 'size': 12}
pdf.save(path, deterministic_id=True)
with open(os.path.join(OUT, 'search_text.json'), 'w') as f:
    json.dump(boxes, f, indent=1)
print('wrote', path, boxes)

# ---------- search_layout.pdf: layouts the audit packets have ----------
#  1  two columns drawn row by row (interleaved), a 36 pt first-line indent,
#     justified lines with wide word gaps, an 8 pt header and footer close to the body
#  2  a table with narrow (8 pt) gutters and a cell that wraps
#  3  the same column text on a /Rotate 90 page
def wrap(text, font, size, width, first_indent=0):
    lines, cur = [], ''
    for w in text.split():
        trial = (cur + ' ' + w).strip()
        limit = width - (first_indent if not lines else 0)
        if cur and pdfmetrics.stringWidth(trial, font, size) > limit:
            lines.append(cur)
            cur = w
        else:
            cur = trial
    return lines + [cur]

LEFT = 'Left column prose starts the page and keeps going until it needs to wrap onto the next line where the sentence continues across the wrap and ends here.'
RIGHT = 'Right column prose sits beside it and also wraps onto further lines so that a phrase like right side wrap test crosses a line in this column too.'
INDENT = 'Indented paragraph begins after a thirty six point indent and its first line wraps into the second line normally without any trouble at all.'
JUST = 'Justified text spreads its words so that every line reaches the margin and a wide justified gap appears between some words of these lines while the last line stays ragged.'
lpath = os.path.join(OUT, 'search_layout.pdf')
c = canvas.Canvas(lpath, pagesize=(W, H), invariant=1)

def columns_page(c):
    c.setFont('Helvetica', 8)
    c.drawString(54, 770, 'Header line of the facility report')
    L, R = wrap(LEFT, 'Helvetica', 11, 230), wrap(RIGHT, 'Helvetica', 11, 230)
    c.setFont('Helvetica', 11)
    for i in range(max(len(L), len(R))):  # row by row: left line, then right line
        if i < len(L): c.drawString(54, 752 - 14 * i, L[i])
        if i < len(R): c.drawString(320, 752 - 14 * i, R[i])
    y = 752 - 14 * max(len(L), len(R)) - 24
    for i, ln in enumerate(wrap(INDENT, 'Helvetica', 11, 480, 36)):
        c.drawString(54 + (36 if i == 0 else 0), y - 14 * i, ln)
    y -= 14 * 4 + 24
    jl = wrap(JUST, 'Helvetica', 11, 400)  # set narrower, then stretched to 480: wide gaps
    for i, ln in enumerate(jl):
        words = ln.split()
        if i < len(jl) - 1 and len(words) > 1:  # justified: each word placed, gaps stretched to the margin
            gap = (480 - sum(pdfmetrics.stringWidth(w, 'Helvetica', 11) for w in words)) / (len(words) - 1)
            x = 54
            for w in words:
                c.drawString(x, y - 14 * i, w)
                x += pdfmetrics.stringWidth(w, 'Helvetica', 11) + gap
        else:
            c.drawString(54, y - 14 * i, ln)
    c.setFont('Helvetica', 8)
    c.drawString(54, 40, 'Footer page one of two')
    c.setFont('Helvetica', 11)
    c.drawString(54, 56, 'Closing body line above the footer')

columns_page(c)
c.showPage()

# page 2: a table, narrow gutters
rows = [['Dosage', 'Sodium chloride', 'Take with'], ['', '', 'food daily'], ['Amount', 'Potassium tablets', 'Oral'], ['Route', 'Magnesium oxide', 'By mouth']]
c.setFont('Helvetica', 10)
x1 = 54
x2 = x1 + max(pdfmetrics.stringWidth(r[0], 'Helvetica', 10) for r in rows) + 8
x3 = x2 + max(pdfmetrics.stringWidth(r[1], 'Helvetica', 10) for r in rows) + 8
for i, r in enumerate(rows):
    for x, cell in zip((x1, x2, x3), r):
        if cell: c.drawString(x, 700 - 14 * i, cell)
c.showPage()

# page 3: rotated page
columns_page(c)
c.showPage()
c.save()
pdf = pikepdf.open(lpath, allow_overwriting_input=True)
pdf.pages[2].obj['/Rotate'] = 90
pdf.save(lpath, deterministic_id=True)
print('wrote', lpath)
