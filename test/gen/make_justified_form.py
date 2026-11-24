# A made-up government-style form, printed (vector): justified paragraphs set three ways (Tw, TJ
# adjustments, one positioned piece per word; and Tw with every string cut in three), letter-spaced capital headings, a bold phrase in the
# middle of a line as its own piece, two columns of numbered items with a hanging indent, embedded
# TrueType subsets. Page per way; p456.
# Run: test/.venv/bin/python -I test/gen/make_justified_form.py <out.pdf>
import json
import sys
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

SUP = '/System/Library/Fonts/Supplemental/'
pdfmetrics.registerFont(TTFont('R', SUP + 'Times New Roman.ttf'))
pdfmetrics.registerFont(TTFont('B', SUP + 'Times New Roman Bold.ttf'))
W = pdfmetrics.stringWidth
c = canvas.Canvas(sys.argv[1], pagesize=(612, 792))
c.setTitle('Made-up form')
truth = []  # per page: [{ name, lines: [[x0, x1, y from the top]] }]

def esc(f, s):  # [(subset font name, bytes as a PDF string)]
    out = []
    for sub, t in pdfmetrics.getFont(f).splitString(s, c._doc):
        out.append((pdfmetrics.getFont(f).getSubsetInternalName(sub, c._doc), '(' + c._escape(t) + ')'))
    return out

def put(way, pieces, x, y, size, width=None, tc=0):
    """One line: pieces [(face, text)], stretched to `width` (None: natural). Returns its right edge."""
    words = []
    for f, s in pieces:
        for i, w in enumerate(s.split(' ')):
            words.append((f, w, i > 0))  # (face, word, a space before it)
    nat = sum(W(s, f, size) + tc * len(s) for f, s in pieces) - tc
    spaces = sum(s.count(' ') for f, s in pieces)
    tw = (width - nat) / spaces if width else 0
    o = ['BT']
    if way == 'tw':  # one string per face, the stretch as Tw
        o.append(f'{tw:.4f} Tw {tc:.4f} Tc')
        at = x
        for f, s in pieces:
            o.append(f'1 0 0 1 {at:.4f} {y} Tm')
            for n, t in esc(f, s):
                o.append(f'{n} {size} Tf {t} Tj')
            at += W(s, f, size) + tc * len(s) + tw * s.count(' ')
        o.append('0 Tw 0 Tc')
    elif way == 'cut':  # the same, under a matrix that has the size, each string cut in pieces: between two words, and in a word
        o.append(f'{tw / size:.6f} Tw {tc / size:.6f} Tc')
        at = x
        for f, s in pieces:
            k1, k2 = s.find(' ', len(s) // 3) + 1, len(s) * 2 // 3
            for t in (s[:k1], s[k1:k2], s[k2:]) if len(s) > 12 and 0 < k1 < k2 else (s,):
                o.append(f'{size} 0 0 {size} {at:.4f} {y} Tm')
                for n, b in esc(f, t):
                    o.append(f'{n} 1 Tf {b} Tj')
                at += W(t, f, size) + tc * len(t) + tw * t.count(' ')
        o.append('0 Tw 0 Tc')
    elif way == 'tj':  # one TJ per face, the stretch as a number after each space
        o.append(f'{tc:.4f} Tc 1 0 0 1 {x:.4f} {y} Tm')
        for f, s in pieces:
            body, name = [], None
            for i, w in enumerate(s.split(' ')):
                if i:
                    n, t = esc(f, ' ')[0]
                    body.append(f'{t} {-tw / size * 1000:.4f}')
                if w:
                    name, t = esc(f, w)[0]
                    body.append(t)
            o.append(f'{name} {size} Tf [{" ".join(body)}] TJ')
        o.append('0 Tc')
    else:  # each word a piece of its own at its own place, no spaces
        at = x
        o.append(f'{tc:.4f} Tc')
        for f, w, sp in words:
            if sp:
                at += W(' ', f, size) + tc + tw
            if w:
                n, t = esc(f, w)[0]
                o.append(f'1 0 0 1 {at:.4f} {y} Tm {n} {size} Tf {t} Tj')
            at += W(w, f, size) + tc * len(w)
        o.append('0 Tc')
    o.append('ET')
    c._code.append(' '.join(o))
    return x + (width or nat)

def wrap(pieces, size, w1, w2):
    """Greedy wrap of [(face, text)]; the first line w1 wide, the rest w2."""
    toks = [(f, w) for f, s in pieces for w in s.split()]
    lines, cur, cw = [], [], 0
    for f, w in toks:
        need = W(w, f, size) + (W(' ', f, size) if cur else 0)
        if cur and cw + need > (w2 if lines else w1):
            lines.append(cur)
            cur, cw, need = [], 0, W(w, f, size)
        cur.append((f, w))
        cw += need
    lines.append(cur)
    out = []
    for L in lines:
        ps = []
        for f, w in L:
            if ps and ps[-1][0] == f:
                ps[-1][1] += ' ' + w
            elif ps:
                ps[-1][1] += ' '
                ps.append([f, w])
            else:
                ps.append([f, w])
        out.append([tuple(p) for p in ps])
    return out

def para(way, name, pieces, x, y, w, size=10, lead=11.5, hang=0, marker=None):
    ls = wrap(pieces, size, w - hang, w - hang)
    rec = []
    for i, L in enumerate(ls):
        if marker and i == 0:
            put(way, [('R', marker)], x, y, size)
        r = put(way, L, x + hang, y, size, None if i == len(ls) - 1 else w - hang)
        rec.append([x if marker and i == 0 else x + hang, r, 792 - y])
        y -= lead
    truth[-1].append(dict(name=name, lines=rec))
    return y

def heading(way, name, text, x, y, size=10, tc=0.9, lead=12.5):
    rec = []
    for s in text.split('|'):
        r = put(way, [('B', s)], x, y, size, None, tc)
        rec.append([x, r, 792 - y])
        y -= lead
    truth[-1].append(dict(name=name, lines=rec))
    return y

T = {
 'intro': [('R', 'The provider must furnish the records named in this notice within forty five days of the date shown above. When a record is not received by that date the claim is reviewed on the'), ('B', 'documents already on file'), ('R', 'and no further request is made before the decision is sent to the address on record.')],
 'second': [('R', 'A request for more time is made in writing and states the reason, the number of days asked for and the name of the person to be reached by telephone. It is answered within 10 working days.')],
 'third': [('R', 'Send one copy of each page. Copies that cannot be read are returned and count as not received, so check both sides of every sheet for pages that are faint, cut off or out of order before the packet leaves the facility.')],
}
ITEMS = [
 ('1.', 'Physician certification and recertification covering all 30 days of the stay'),
 ('2.', 'Therapy evaluation, plan of care and treatment notes with minutes signed by 2 staff'),
 ('3.', 'Nursing notes for every shift of the look back period, with the vital signs recorded at each visit and any change in condition during the 14 days'),
 ('4.', 'Orders for medicine, diet and oxygen that were in effect on day 7'),
 ('5.', 'Hospital discharge summary and the transfer form dated within 3 days'),
 ('6.', 'Social service notes, the care plan conference record and the attendance sheet for at least 5 of the persons invited'),
]
# (way, the items' column width, the gap between the two columns, the space between items)
PAGES = [('tw', 240, 24, 4), ('tj', 240, 24, 4), ('words', 240, 24, 4), ('cut', 240, 24, 4), ('tw', 150, 18, 26), ('tj', 150, 18, 26), ('words', 150, 18, 26), ('cut', 150, 18, 26),
  # (the second column starts at the x of a word of the line above the items)
  ('words', 230.17, 20, 4)]
for way, cw, gutter, between in PAGES:
    truth.append([])
    y = heading(way, 'head1', 'NOTICE OF REQUEST FOR ADDITIONAL RECORDS AND|INFORMATION ABOUT THE REVIEW', 54, 730)
    y = para(way, 'intro', T['intro'], 54, y, 504)
    y -= 10
    y = heading(way, 'head2', 'TIME ALLOWED FOR THE ANSWER', 54, y)
    y = para(way, 'second', T['second'], 54, y, 504)
    y -= 10
    y = heading(way, 'head3', 'WHAT TO SEND', 54, y)
    y = para(way, 'third', T['third'], 54, y, 504)
    y -= 8
    top = y
    for col in (0, 1):
        y = top
        for k in range(3):
            m, s = ITEMS[col * 3 + k]
            y = para(way, f'item{m}', [('R', s)], 54 + col * (cw + gutter), y, cw, hang=20, marker=m)
            y -= between
        low = y if not col else min(low, y)
    y = low - 14
    y = heading(way, 'head4', 'CERTIFICATION', 54, y)
    # a line continued by a second piece, no gap but its space
    y = para(way, 'last', [('R', 'I certify that the records sent with this form are'), ('B', 'true, accurate and complete'), ('R', 'copies of the originals kept by the facility and that I am able to sign for it.')], 54, y, 504)
    c.showPage()
c.save()
print(json.dumps(truth))
