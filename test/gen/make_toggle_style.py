# Fixture for p457: blocks of five lines whose fourth is a bold green heading over a rule, in embedded
# TrueType subsets. Page 1: a bold face and its regular one. Page 2: only the bold of an installed
# family. Page 3: only the bold of a family this Mac doesn't have. Page 4: only its regular, and a
# block that is nothing but an underlined heading, and a bold line set at 80% of its width. Made-up text.
import sys
from pathlib import Path
import reportlab
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.colors import HexColor, black

APP = Path(__file__).resolve().parents[2] / 'renderer/fonts'
RL = Path(reportlab.__file__).parent / 'fonts'
MAC = Path('/System/Library/Fonts/Supplemental')
FACES = {'CR': APP / 'Carlito-Regular.ttf', 'CB': APP / 'Carlito-Bold.ttf', 'GB': MAC / 'Georgia Bold.ttf', 'VB': RL / 'VeraBd.ttf', 'VR': RL / 'Vera.ttf'}
for k, f in FACES.items():
    pdfmetrics.registerFont(TTFont(k, str(f)))
GREEN = HexColor('#007a33')
c = Canvas(sys.argv[1], pagesize=(612, 792))


def rule(x, y, w):
    c.setStrokeColor(GREEN)
    c.setLineWidth(0.5)
    c.line(x, y - 1.3, x + w, y - 1.3)


def block(x, y, body, head, title, size=8):
    lines = ['Walk of the garden', 'Seven benches, two gates', 'Oiled before noon', title, 'Each guest signs the book at the desk by the pond']
    for i, s in enumerate(lines):
        f = head if i == 3 else body
        c.setFont(f, size)
        c.setFillColor(GREEN if i == 3 else black)
        c.drawString(x, y - 11 * i, s)
        if i == 3:
            rule(x, y - 11 * i, pdfmetrics.stringWidth(s, f, size))


block(60, 692, 'CR', 'CB', 'Garden notes for the day:')
c.showPage()
block(60, 692, 'GB', 'GB', 'Garden notes for the day:')
c.showPage()
block(60, 692, 'VB', 'VB', 'Garden notes for the day:')
c.showPage()
block(60, 692, 'VR', 'VR', 'Garden notes for the day:')
c.setFont('VR', 8)
c.setFillColor(GREEN)
c.drawString(60, 500, 'Alone heading 5514:')
rule(60, 500, pdfmetrics.stringWidth('Alone heading 5514:', 'VR', 8))
x = c.beginText(60, 400)
x.setFont('GB', 10)
x.setFillColor(black)
x.setHorizScale(80)
x.textOut('Narrow title of the garden book')
c.drawText(x)
c.showPage()
c.save()
