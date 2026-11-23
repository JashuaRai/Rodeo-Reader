# The stack of the "spread" report (p394): label lines, a heading, a paragraph and code lines,
# the lower part set in many ways. Usage: make_spread.py <out dir>; prints the files as JSON.
# Made-up text only.
import json, os, sys
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.utils import simpleSplit

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
SUP = '/System/Library/Fonts/Supplemental/'
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
for name, path in [('Arial', SUP + 'Arial.ttf'), ('ArialNarrow', SUP + 'Arial Narrow.ttf'), ('ArialB', SUP + 'Arial Bold.ttf'), ('ArialUnicode', SUP + 'Arial Unicode.ttf'), ('Verdana', SUP + 'Verdana.ttf'), ('Carlito', REPO + '/renderer/fonts/Carlito-Regular.ttf')]:
    try: pdfmetrics.registerFont(TTFont(name, path))
    except Exception: pass
LABELS = ['LAMPS: two of the lamps in the hall are out this week.', 'DOORS: none stick.', 'WINDOWS: the ones on the east side were closed by noon.', 'FLOORS: swept, and the stair was washed.', 'WALLS: paint is dry.', 'KITCHEN: supper came late, the menu was changed.', 'GARDEN: the gate was open at six.', 'STORE: three boxes were moved back to their own row.', 'BOARD: shows the old hours.', 'OFFICE: called at nine, no answer.', 'WORKSHOP: hinges were ordered, ten days.', 'VISITORS: four.', 'OTHER: nothing was seen that has to be told today.']
HEAD = 'Findings/Plan:'
PARA = 'The round began at 7, and all 24 rooms were seen by noon. The North Wing was warm, the East Wing was cold in the morning, and the staff moved 3 heaters from the store to the hall. A new lamp, 60 W, was put over the stair, and the old one was kept. The round is to be repeated in 2 weeks with the workshop, and the list below is to be read first.'
DESC = ['LAMP, BROKEN IN THE HALL', 'DOOR STICKS IN WET WEATHER, OLD HINGES', 'PAINT WORN OFF', 'WINDOW FRAME LOOSE ON THE EAST SIDE OF THE HOUSE', 'GATE LEFT OPEN', 'STAIR RAIL UNSTEADY, NOT OTHERWISE SEEN', 'BOARD, HOURS OUT OF DATE', 'HEATER, MOVED', 'SHELF BENT BY TOO MANY HEAVY BOXES', 'SUPPER LATE', 'CALL NOT ANSWERED, OFFICE CLOSED', 'BOX IN THE WRONG ROW', 'LOCK STIFF', 'KEY MISSING FROM ITS HOOK IN THE OFFICE']
CODES = ['H%02d.%d' % (10 + i * 3, i % 10) for i in range(14)]
DATES = ['%d/%d/2026' % (1 + i % 9, 3 + i) for i in range(14)]
SZ, LEAD, X, RIGHT = 9, 11, 54, 560

def build(name, font='Helvetica', low='Helvetica', mode=None, val=0, gaps=None, topmode=None, head=None, fake=False):
    path = os.path.join(OUT, name + '.pdf')
    c = canvas.Canvas(path, pagesize=(612, 792), pageCompression=0)
    y = [792 - 60]
    def width(s, f): return pdfmetrics.stringWidth(s, f, SZ)
    def put(s, f, m, x=X, last=True):
        t = c.beginText()
        if m == 'matrix':
            t.setFont(f, 1); t.setTextTransform(val[0], 0, 0, val[1], x, y[0]); t.textOut(s)
        else:
            t.setTextOrigin(x, y[0]); t.setFont(f, SZ)
            if m == 'tc': t.setCharSpace(val)
            if m == 'tw': t.setWordSpace(val)
            if m == 'tz': t.setHorizScale(val)
            if m == 'just' and not last: t.setWordSpace((RIGHT - x - width(s, f)) / max(1, s.count(' ')))
            if m == 'glyphs':
                for ch in s: t.textOut(ch); 
            elif m == 'words':
                at = x
                for w in s.split(' '):
                    t.setTextOrigin(at, y[0]); t.textOut(w); at += width(w + ' ', f)
            elif m == 'chars':
                at = x
                for ch in s:
                    if ch != ' ': t.setTextOrigin(at, y[0]); t.textOut(ch)
                    at += width(ch, f) + val
            else: t.textOut(s)
            if m == 'tc': t.setCharSpace(0)
            if m in ('tw', 'just'): t.setWordSpace(0)
            if m == 'tz': t.setHorizScale(100)
        c.drawText(t)
    k = 1
    if mode == 'tz': k = val / 100
    if mode == 'matrix': k = val[0] / SZ
    def natural(s):
        return width(s, low) * k + (val * len(s) if mode in ('tc', 'chars') else val * s.count(' ') if mode == 'tw' else 0)
    words, para = PARA.split(' '), ['']
    for w in words:
        s = (para[-1] + ' ' + w).strip()
        if natural(s) > RIGHT - X: para.append(w)
        else: para[-1] = s
    c.setFont(font, SZ)
    c.drawString(200, y[0], 'A note in another place on the page,'); c.drawString(200, y[0] - LEAD, 'in a box of its own above the list.')
    y[0] -= 4 * LEAD
    for s in LABELS:
        put(s, font, topmode); y[0] -= LEAD
    y[0] -= LEAD
    if fake: # a face without a bold: its own glyphs, stroked
        t = c.beginText(); t.setTextOrigin(X, y[0]); t.setFont(low, SZ); t.setTextRenderMode(2); c.setLineWidth(0.3); t.textOut(HEAD); t.setTextRenderMode(0); c.drawText(t)
    else: put(HEAD, head or low, mode)
    y[0] -= LEAD
    for i, s in enumerate(para):
        put(s, low, mode, last=i == len(para) - 1); y[0] -= LEAD
    for d, code, s in zip(DATES, CODES, DESC):
        if gaps is None: put(f'{d} {code} {s}', low, mode)
        else:
            at = X
            for piece, g in zip((d, code, s), gaps + [0]):
                put(piece, low, mode, x=at); at += natural(piece) + g
        y[0] -= LEAD
    c.setFont(font, 8); c.drawRightString(RIGHT, y[0] - 8, 'Page 2 of 5')
    c.save()
    return path

V = {
  'plain': {}, 'arial': dict(font='Arial', low='Arial'),
  'tc05': dict(mode='tc', val=0.5), 'tc2': dict(mode='tc', val=2), 'tcneg': dict(mode='tc', val=-0.4),
  'tw': dict(mode='tw', val=3), 'tz60': dict(mode='tz', val=60), 'tz75': dict(mode='tz', val=75), 'tz90': dict(mode='tz', val=90), 'tz110': dict(mode='tz', val=110),
  'tzall60': dict(mode='tz', val=60, topmode='tz'),
  'm9x9': dict(mode='matrix', val=(9, 9)), 'm12x9': dict(mode='matrix', val=(12, 9)), 'm6x9': dict(mode='matrix', val=(6, 9)), 'm4x9': dict(mode='matrix', val=(4.5, 9)),
  'glyphs': dict(mode='glyphs'), 'words': dict(mode='words'), 'chars': dict(mode='chars', val=0), 'chars1': dict(mode='chars', val=0.8),
  'narrow': dict(font='ArialNarrow', low='ArialNarrow'), 'lownarrow': dict(font='Arial', low='ArialNarrow'), 'verdana': dict(font='Arial', low='Verdana'),
  'just': dict(mode='just'), 'justarial': dict(mode='just', font='Arial', low='Arial'),
  'boldstd': dict(head='Helvetica-Bold'), 'unicode': dict(font='ArialUnicode', low='ArialUnicode', fake=True), 'unicodeb': dict(font='ArialUnicode', low='ArialUnicode', head='ArialB'),
  'gaps': dict(gaps=[8, 8]), 'gapsarial': dict(font='Arial', low='Arial', gaps=[6, 12]), 'gapsword': dict(mode='words', gaps=[8, 8]), 'gapstz': dict(mode='tz', val=60, gaps=[8, 8]), 'bigsmall': dict(font='Arial', low='Carlito'),
  'arialtz60': dict(font='Arial', low='Arial', mode='tz', val=60), 'arialtc': dict(font='Arial', low='Arial', mode='tc', val=0.5), 'arialm': dict(font='Arial', low='Arial', mode='matrix', val=(6, 9)),
}
print(json.dumps([build(n, **k) for n, k in V.items() if len(sys.argv) < 3 or n in sys.argv[2:]]))
