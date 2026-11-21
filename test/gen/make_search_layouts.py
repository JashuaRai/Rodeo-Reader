"""Layouts the audit packets have, for search (reportlab). Usage:
test/.venv/bin/python test/gen/make_search_layouts.py

Ported from the round-3 review's independent layouts (layouts.py), the
round-2 review's page rebuilt from its text positions, and the round-4
review's layouts (lab table, sidebar, values first, stepping, letter spacing),
plus right-aligned and centred wrapped cells and a long passage across two joins. Writes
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

# ---------- the round-4 review's layouts ----------
c.setPageSize((612, 792))
start('lab table, right-aligned column with ragged starts',
    ('was collected', 1), ('stayed within', 1), ('increased after', 1), ('unchanged compared', 1), ('dropped with', 1),
    ('result repeat', 1), ('sample showed', 1), ('pending review', 1), ('arm after', 1), ('called to the charge nurse', 1))
c.setFont('Helvetica', 10)
row(72, 744, 'Chemical analysis', size=10)
for x in (65, 301, 530):
    c.line(x, 738, x, 480)
for i, ((a, b), (d, e)) in enumerate(zip(
    [('Sodium sample was', 'collected before breakfast'), ('Potassium value stayed', 'within the reference interval'), ('Creatinine increased', 'after the procedure'), ('Albumin was unchanged', 'compared with last week'), ('Glucose level dropped', 'with fasting')],
    [('Borderline result', 'repeat in one week'), ('Prior sample', 'showed clotting'), ('Final result pending', 'review by clinical team'), ('Drawn from right arm', 'after fluids'), ('Urgent result called', 'to the charge nurse')])):
    y = 720 - 45 * i
    c.line(65, y + 12, 530, y + 12)
    for j, (left, right) in enumerate(((a, d), (b, e))):
        yy = y - 12 * j
        row(72, yy, left, size=10)
        c.drawRightString(520, yy, right)
c.showPage()

start('sidebar line inside a body drawn in order',
    ('patient walks', 1), ('morning with a therapist', 1), ('focuses on balance and safe transfers', 1), ('chairs. Until he can use', 1),
    ('help the nurse must observe', 1), ('evening team checks the call bell and places', 1), ('Contact the ward desk', 1),
    ('Additional instructions', 1), ('family plans to visit', 1),
    ('chairs. Until he can use the walker without help the nurse must observe each transfer. The evening team checks the call bell', 1))
body = ['On weekdays the patient walks in the morning', 'with a therapist or an aide from the ward.', 'The first session focuses on balance',
        'and safe transfers between chairs.', 'Until he can use the walker without help', 'the nurse must observe each transfer.',
        'The evening team checks the call bell', 'and places it near his right hand.', 'Additional instructions are in the file.',
        'The family plans to visit each Wednesday.']
for i, s in enumerate(body):
    row(65, 730 - i * 14, s)
row(420, 730 - 4 * 14, 'Contact the ward desk')
c.showPage()

start('values drawn before labels', *[(q, 1) for k, v in [('First name:', 'Ana Luz'), ('Last name:', 'Gomez Blake'), ('Medical unit:', 'North Ward'), ('Care manager:', 'Morgan Carter'), ('Diet order:', 'Soft solids')] for q in (v, k + ' ' + v)])
pairs = [('First name:', 'Ana Luz'), ('Last name:', 'Gomez Blake'), ('Medical unit:', 'North Ward'), ('Care manager:', 'Morgan Carter'), ('Diet order:', 'Soft solids')]
for i, (_, v) in reversed(list(enumerate(pairs))):
    row(200, 734 - 25 * i, v, size=10)
for i, (k, _) in enumerate(pairs):
    row(72, 734 - 25 * i, k, size=10)
c.showPage()

start('stepping: a wrap-only hit between two row-order hits', ('alpha beta', 3))
for x, y, s in [(72, 740, 'alpha beta FIRST'), (72, 716, 'Left alpha'), (300, 716, 'Right heading'), (72, 704, 'beta middle'), (300, 704, 'Right continuation'), (72, 680, 'alpha beta LAST')]:
    row(x, y, s, size=10)
c.showPage()

start('a letter-spaced word inside a sentence',
    ('respiratory status', 1), ('check respiratory status', 1), ('RESPIRATORY', 1))
tx = c.beginText(60, 700)
tx.setFont('Helvetica', 11)
tx.textOut('Check ')
tx.setCharSpace(4)
tx.textOut('RESPIRATORY')
tx.setCharSpace(0)
tx.textOut(' status')
c.drawText(tx)
c.showPage()

# right-aligned and centred table columns whose cells wrap (no shared left edges)
start('right-aligned and centred columns with wrapped cells',
    ('heart rate steady', 1), ('pressure trending down', 1), ('mild swelling noted', 1), ('oxygen weaned off', 1))
cells = [('Vitals', 'heart rate', 'steady overnight', 'Monitor', 'pressure trending', 'down today'),
         ('Skin', 'mild swelling', 'noted on ankle', 'Breathing', 'oxygen weaned', 'off this morning')]
for i, (lab, r1, r2, lab2, c1, c2) in enumerate(cells):
    y = 700 - 50 * i
    row(60, y, lab, size=10)
    c.setFont('Helvetica', 10)
    c.drawRightString(300, y, r1)
    c.drawRightString(300, y - 12, r2)
    c.drawCentredString(450, y, c1)
    c.drawCentredString(450, y - 12, c2)
c.showPage()

# a long passage crossing two joins (two sidebar lines interrupt the body's rows)
LONG = ('The resident walked twice in the hallway this morning with standby assistance and a front wheeled walker, '
        'rested in the lounge for twenty minutes, then returned to the room without shortness of breath and asked '
        'for a second blanket before lunch was served at noon in the dining room near the nurses station.')
start('a long passage crossing two joins', (LONG[:300].rsplit(' ', 1)[0], 1))
words, lines, cur = LONG.split(), [], ''
for w in words:
    if cur and stringWidth(cur + ' ' + w, 'Helvetica', 11) > 300:
        lines.append(cur)
        cur = w
    else:
        cur = (cur + ' ' + w).strip()
lines.append(cur)
for i, s in enumerate(lines):
    row(65, 730 - i * 14, s)
row(420, 730 - 2 * 14, 'Call bell in reach')
row(420, 730 - 5 * 14, 'Fall risk: high')
c.showPage()

# mixed sizes on one baseline (from the round-5 review): a 32 pt hit on the right, an 11 pt hit on the left
start('mixed font sizes on one baseline', ('FINDME', 6))
for i in range(3):
    y = 720 - 94 * i
    row(275, y, 'FINDME right', size=32)
    row(62, y, 'FINDME left label', size=11)
c.showPage()

# ---------- the round-6 review's layouts ----------
# tall table cells: each cell's two lines 24, 42 and 54 pt apart (11 pt type)
for leading in (24, 42, 54):
    start(f'table cells with lines {leading} pt apart',
          *[(f'column {col} row {r} first wrap {col} row {r}', 1) for r in range(5) for col in (0, 1)])
    c.setFont('Helvetica', 11)
    for r in range(5):
        top = 730 - r * 128
        for y in (top, top - leading):
            for col, x in enumerate((68, 330)):
                row(x, y, f'column {col} row {r} first' if y == top else f'wrap {col} row {r} continued')
        c.rect(60, top - leading - 16, 500, leading + 32)
        c.line(315, top - leading - 16, 315, top + 16)
    c.showPage()
# two baselines 15 pt apart, a 32 pt hit on the lower one
start('two baselines, a tall hit on the lower one (left)', ('FINDME', 3))
row(180, 665, 'FINDME above', size=11)
row(62, 650, 'FINDME left', size=11)
row(350, 650, 'FINDME right', size=32)
c.showPage()
start('two baselines, a tall hit on the lower one (right column)', ('FINDME', 3))
row(350, 665, 'FINDME above', size=11)
row(350, 650, 'FINDME right', size=11)
row(62, 650, 'FINDME left', size=32)
c.showPage()

# ---------- the round-7 review's layout ----------
# a 32 pt and a 10 pt hit on one baseline, a 32 pt hit 14 pt below it (within
# half the big size, not within half the small one): two lines
start('adjacent baselines, a big hit on each', ('FINDME', 3))
row(260, 650, 'FINDME heading', size=32)
row(535, 650, 'FINDME caption', size=10)
row(62, 636, 'FINDME', size=32)
c.showPage()

c.save()

# only what must be found (counts >= 1); the reviewer's 0s were joins across cells or fields
out = [{'name': name, 'find': [[q, n] for q, n in queries if n > 0]} for name, queries in checks]
(root / 'search_layouts.json').write_text(json.dumps(out, indent=1))
print('wrote', root / 'search_layouts.pdf', len(out), 'pages')
