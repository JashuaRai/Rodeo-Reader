"""Layouts the audit packets have, for search (reportlab). Usage:
test/.venv/bin/python test/gen/make_search_layouts.py

Ported from the round-3 review's independent layouts (layouts.py), plus the
round-2 review's page rebuilt from its text positions. Writes
test/fixtures/search_layouts.pdf and search_layouts.json: per page its name
and the phrases that must be found there (count), as the reviewer listed them;
phrases that would join two cells or fields are left out: they may match.
"""
from pathlib import Path
import json
from reportlab.pdfgen import canvas
from reportlab.pdfbase.pdfmetrics import stringWidth

root = Path(__file__).resolve().parent.parent / 'fixtures'
c = canvas.Canvas(str(root / 'search_layouts.pdf'), pagesize=(520, 720), invariant=1)
checks = []
page = -1
def start(name, *queries):
    global page
    page += 1
    checks.append((name, queries))
    c.setFont('Helvetica', 11)

def row(x, y, s, font='Helvetica', size=11):
    c.setFont(font, size)
    c.drawString(x, y, s)

def words(x, y, s, gap):
    for word in s.split():
        row(x, y, word)
        x += stringWidth(word, 'Helvetica', 11) + gap

def med():
    left = 'Take one tablet by mouth'
    mid = 60 + stringWidth(left, 'Helvetica', 11) + 7
    for y in (668, 626, 584, 542):
        c.line(55, y, 360, y)
    c.line(mid - 3, 542, mid - 3, 668)
    row(60, 654, left)
    row(mid, 654, 'Sodium chloride')
    row(60, 641, 'with food every morning')
    row(mid, 641, 'extended release')
    row(60, 613, 'Take two tablets by mouth')
    row(mid, 613, 'Potassium chloride')
    row(60, 599, 'with water before bed')
    row(mid, 599, 'delayed release')
    row(60, 571, 'Apply thin layer daily')
    row(mid, 571, 'Hydrocortisone cream')
    row(60, 557, 'after bath')
    row(mid, 557, 'external use only')

start('medication table, narrow ruled gutters',
    ('mouth with food', 1), ('chloride extended release', 1),
    ('mouth Sodium', 0), ('morning extended', 0), ('release Take', 0),
    ('daily after bath', 1), ('cream external use', 1))
med()
c.showPage()

start('two-column form',
    ('John Smith', 1), ('Name: John Smith', 1), ('DOB: 01/02/1950', 1),
    ('Smith DOB', 0), ('1950 Address', 0), ('Street City', 0), ('1950 City', 0), ('City: Albany', 1))
row(55,650,'Name:')
row(90,650,'John Smith')
row(233,650,'DOB:')
row(266,650,'01/02/1950')
row(55,634,'Address:')
row(105,634,'21 Main Street')
row(233,634,'City:')
row(266,634,'Albany')
c.showPage()

start('justified progress note and hanging indent',
    ('poor appetite overnight', 1), ('fluids were encouraged', 1),
    ('reported poor appetite', 1))
words(55,650,'Resident reported poor appetite', 8)
words(76,636,'overnight and fluids were', 9)
words(76,622,'encouraged by staff.', 6)
c.showPage()

start('numbered and bulleted list',
    ('walking with a walker', 1), ('therapy twice daily', 1),
    ('walker 2.', 0), ('daily •', 0), ('diet as ordered', 1))
row(55,650,'1. Continue walking')
row(75,636,'with a walker')
row(55,622,'2. Continue therapy')
row(75,608,'twice daily')
row(55,594,'• Provide diet')
row(75,580,'as ordered')
c.showPage()

start('header and footer at body leading',
    ('report Resident', 0), ('assessment Page', 0), ('the scheduled assessment', 1))
row(55,650,'NORTH WARD | Daily care report', 'Helvetica-Bold')
c.line(55, 646, 245, 646)
row(55,636,'Resident attended group activities and the')
row(55,622,'scheduled assessment')
c.line(55, 617, 250, 617)
row(55,608,'Page 1 of 4 · Confidential')
c.showPage()

start('signature block and scattered short lines',
    ('Clinical reviewer', 1), ('reviewer Date', 0), ('Dawson Clinical', 0),
    ('Room Unit', 0), ('Date 11/20', 1))
row(67,650,'Room')
row(175,633,'Unit')
row(55,500,'Nina Dawson')
c.line(55, 497, 130, 497)
row(55,486,'Clinical reviewer')
row(55,472,'Date 11/20')
row(315,462,'Countersigned')
c.showPage()

start('rotated medication table',
    ('mouth with food', 1), ('mouth Sodium', 0))
c.setPageSize((720, 520))
c.setPageRotation(90)
med()
c.showPage()
c.setPageRotation(0)
c.setPageSize((520, 720))

start('superscripts, subscripts and mixed font size',
    ('area 4 cm2 total', 1), ('cm2', 1), ('SpO2 96%', 1),
    ('Dosage Aspirin 20 mg', 1), ('20 mg', 1))
for y, pieces in [(650, [('area 4 cm',11,0),('2',7,5),(' total',11,0)]),
                  (627, [('SpO',11,0),('2',7,-3),(' 96%',11,0)]),
                  (604, [('Dosage ',11,0),('Aspirin',16,0),(' 20 mg',9,0)])]:
    tx = c.beginText(55,y)
    for value, size, rise in pieces:
        tx.setFont('Helvetica',size)
        tx.setRise(rise)
        tx.textOut(value)
    c.drawText(tx)
c.showPage()

start('wide letter spacing and fragmented text',
    ('RESPIRATORY', 1), ('Fall precautions', 1), ('BLOOD PRESSURE', 1))
tx = c.beginText(55,650)
tx.setCharSpace(4)
tx.textOut('RESPIRATORY')
c.drawText(tx)
# The source has the actual spaces and one disjoint text object per character.
c._code.append('0 Tc')
x = 55
for ch in 'Fall precautions':
    row(x,626,ch)
    x += stringWidth(ch, 'Helvetica', 11)
x = 55
for j, ch in enumerate('BLOOD PRESSURE'):
    if ch == ' ':
        x += 5
        continue
    row(x,602,ch,'Courier' if j % 2 else 'Helvetica')
    x += stringWidth(ch,'Courier' if j % 2 else 'Helvetica',11) + 0.4
c.showPage()

start('translated nested Form XObject', ('NARWHAL', 2))
c.beginForm('inner')
row(10, 20, 'blue NARWHAL seated')
c.endForm()
c.beginForm('outer')
c.saveState(); c.translate(10, 15); c.scale(1.2,1.2); c.doForm('inner'); c.restoreState()
c.endForm()
for x,y in [(75,580),(160,485)]:
    c.saveState(); c.translate(x,y); c.doForm('outer'); c.restoreState()
c.showPage()

start('omitted clipping operator close to same text on next baseline', ('EPE', 2))
c.saveState()
tx = c.beginText(55,650)
tx.setTextRenderMode(4)
tx.textOut('REPEAT')
c.drawText(tx)
c.restoreState()
# Restore unclipped graphics state, using a fresh text render mode for the new line.
tx = c.beginText(55,645)
tx.setTextRenderMode(0)
tx.textOut('REPEAT')
c.drawText(tx)
c.showPage()

# the round-2 review's page (A4): two columns, an indented paragraph, a two-row
# table, a justified line with a wide gap, a long run split in two items
start('round-2 columns, indent, table, wide gap',
    ('Left column concludes with a useful result', 1), ('Right column concludes with a distinct result', 1),
    ('contains a phrase', 1), ('heavily justified', 1), ('IJK', 1))
c.setPageSize((595.2756, 841.8898))
H2 = 841.8898
for x, top, s in [(72, 94, 'Left column concludes'), (310, 94, 'Right column concludes'),
                  (72, 108, 'with a useful result.'), (310, 108, 'with a distinct result.'),
                  (108, 179, 'An indented paragraph contains'), (72, 193, 'a phrase that should match.'),
                  (72, 259, 'Medication'), (130, 259, 'Dosage'), (72, 273, 'Sodium'), (130, 273, 'Average'),
                  (72, 314, 'A heavily'), (135, 314, 'justified line')]:
    row(x, H2 - top - 8, s, size=10)
row(72, H2 - 380.8 - 11, 'ABCDEFGH', size=14)
row(152.6, H2 - 380.8 - 11, 'IJKLMNOPQRSTUVWXYZ', size=14)
c.showPage()
c.save()

# only what must be found (counts >= 1); the reviewer's 0s were joins across cells or fields
out = [{'name': name, 'find': [[q, n] for q, n in queries if n > 0]} for name, queries in checks]
(root / 'search_layouts.json').write_text(json.dumps(out, indent=1))
print('wrote', root / 'search_layouts.pdf', len(out), 'pages')
