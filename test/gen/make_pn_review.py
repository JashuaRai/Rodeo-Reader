"""Remove Page Numbers fixtures from review round 2 (the reviewer's cases,
rebuilt here). Usage: make_pn_review.py OUT_DIR

pn2_records.pdf  9 pages: composite top footer "Printed ... Page N of 9 MRN
                 0012345" (only "Page N of 9" is a page number), Room/Bed/Unit/
                 Account labels, an MRN 0012341.. and a BATES000101.. stamp.
pn2_mar.pdf      6 pages: a medication table row at the top and bottom with
                 date, time, dose and a value 101..106 in its own cell.
pn2_labratio.pdf 6 pages: "Dilution    N/8" beside lab results.
pn2_packet.pdf   9 pages: "Page k of 3" restarting every 3 pages, CASE000001..,
                 and in the top slot a "1 of 1" form field (page 4) before a
                 separate "1 of 3".. run (pages 5-9).
pn2_repeat.pdf   3 pages: "Page N of 3" in one form XObject painted twice.
pn2_mismatch.pdf 3 scanned pages printing "DOSE 5MG" under a stale invisible
                 OCR layer that says "Page N of 3".
pn2_nonbmp.pdf   3 pages: "@ DOSE 5MG   Page: N of 3", where @ maps (ToUnicode)
                 to an emoji outside the BMP.
pn2_linkap.pdf   3 pages: "Page N of 3" with a clickable link underline 2 pt
                 below it (its own appearance stream).
pn2_middle.pdf   3 pages: "Printed 11/20/2026 14:32   Page N of 3   MRN 0012345"
                 in one text operator.
Round 3 (nothing is pre-checked; these must stay untouched by default):
pn3_consent.pdf  "Page N of the consent form"      pn3_see.pdf     "See page N"
pn3_toc.pdf      "Introduction ........ Page N"     pn3_roomcode.pdf "Pg N"
pn3_citation.pdf "P. 1N"                            pn3_tablecell.pdf "Page N of 3" in a ruled cell
pn3_widget.pdf   "Page N of 3" as text-field values (widgets)
pn3_late.pdf     page 1: a scanned "Page 1 of 1" and a vector body line; pages
                 2-4: vector "Page 1 of 3".."Page 3 of 3"
pn3_ocrmark.pdf  3 scans "Page N of 3" with a black mark just left of it; the
                 invisible OCR text starts 12 pt left of the print, over the mark
pn3_tilt.pdf     6 pages "DOSE 5MG    Page: N of 6"; page 4 turned 9 degrees
pn3_annot.pdf    3 pages "Page N of 3" with a link over it (Header & Footer)
Round 4:
pn4_stampgap.pdf  a small text field ending 2.4 pt left of where a 0.45 in
                  "Footer N" stamp's layout box starts (Save's padded box reaches it)
pn4_hiddenstamp.pdf 3 scans "Page N of 3" with a dark red mark between the
                  digit and "of", and a matching invisible OCR layer
pn4_scannear.pdf  3 scans "Page N of 3" with a short underline 2 px under it
pn4_pale.pdf      3 scans "Page N of 3", a pale gray rule just above, and an
                  invisible OCR layer 2 pt left of the print
pn4_shifted.pdf   3 scans "Page N of 3" with the invisible OCR text 120 pt right
Round 5:
pn5_blackstamp.pdf / pn5_bluestamp.pdf  a detached black (or muted blue) mark
                  beside the scanned digit
pn5_darkocr.pdf   a black rule just above the scanned number, touching a digit
pn5_faintrule.pdf a pale gray rule just under the scanned number
pn5_clean.pdf     a scanned number standing alone (removable)
pn5_partly.pdf    hidden "Page N of 3" over the print and a lowercase hidden
                  copy "page N of 3" 120 pt right
pn5_lookharder.pdf a scanned number with a tiny vector "X" turned 4 degrees over its P
pn5_deepform.pdf  "Page N of 3" six forms deep
pn5_split.pdf     "Page N of 3" in one text operator split across two content streams
pn5_tight.pdf     vector "Page N of 3" with a rule just under it (the "g" reaches it); pn5_tight_ref.pdf the same without the number
pn5_tilt_ref.pdf  pn3_tilt without its "Page: N of 6"
pn5_inline.pdf    "Page N of 3", then inline image data 4 bytes short (Save leaves the text)
Round 6:
pn6_rotcopy.pdf   vector "Page N of 3" and a hidden copy "page N of 3" turned 5 degrees in the same strip
pn6_faintconn.pdf a scanned number with a rule 8 levels off the paper through it
pn6_faintmark.pdf a gray mark touching the scanned digit
pn6_break.pdf     35 scanned cases: rules and marks 5-40 levels off the paper, clean, cream paper, a shadow
pn6_break_marks.pdf the same marks alone on white (where they are, for p210)
Round 7:
pn7_tiltgap.pdf   a hidden copy turned 5 degrees: [(Printed 11/21/2026) -1000 (Pg. N / 3)] TJ
pn7_uprightkern.pdf an upright hidden copy spaced by TJ kerning only: [(Pg.) -300 (N) -300 (/) -300 (3)] TJ
pn7_tiltkern.pdf  the same turned 5 degrees, after a date
pn7_ringmark.pdf  marks inside the scanned digit's soft edge (10, 40 levels; 127 on gray paper)
pn7_scans.pdf     clean lossless scans "N / 10" at 150, 200, 300 dpi, plain and turned; two JPEG pages; two noisy 300 dpi
Round 8:
pn8_tracked.pdf   hidden copies "Pg. N / 10" with letter spacing 0-0.4 em and a kern inside "Pg.", upright and turned
Round 9:
pn9_copies.pdf    hidden copies spelled "Page: N / 7", "Seite N", "Page 00N / 007", in a form; a control "Page 17"
"""
import sys, os
from PIL import Image, ImageDraw, ImageFont
import pikepdf
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

OUT = sys.argv[1]


def make(name, n, fn):
    c = canvas.Canvas(os.path.join(OUT, name + ".pdf"), pagesize=(612, 792), pageCompression=0)
    for p in range(1, n + 1):
        fn(c, p)
        c.showPage()
    c.save()
    return os.path.join(OUT, name + ".pdf")


def body(c, p):
    c.setFont("Helvetica", 10)
    c.drawString(72, 400, "Synthetic body record")


def records(c, p):
    body(c, p)
    c.drawString(36, 760, f"Printed 11/20/2026 14:32   Page {p} of 9   MRN 0012345")
    for x, t in [(36, "Room"), (180, "Bed"), (342, "Unit"), (475, "Account")]:
        c.drawString(x, 53, f"{t} {100 + p}")
    c.drawString(36, 24, f"MRN 00{12340 + p}")
    c.drawString(200, 24, "Phone (555) 010-0100")
    c.drawString(370, 24, "Fax (555) 010-0200")
    c.drawRightString(575, 24, f"BATES{100 + p:06d}")


def mar(c, p):
    body(c, p)
    for y in (745, 42):
        c.rect(30, y - 8, 550, 22)
        for x in (170, 280, 400):
            c.line(x, y - 8, x, y + 14)
        for x, t in [(36, "11/20/2026"), (180, "14:32"), (295, "5 mg"), (425, str(100 + p))]:
            c.drawString(x, y, t)


def labratio(c, p):
    body(c, p)
    c.drawString(40, 760, "Lab interpretation")
    c.drawString(36, 43, "Sodium 142 mmol/L")
    c.drawString(160, 43, "Ref. 136-145 mmol/L")
    c.drawString(365, 43, f"Dilution    {p}/8")


def packet(c, p):
    body(c, p)
    k = (p - 1) % 3 + 1
    c.drawCentredString(306, 36, f"Page {k} of 3")
    c.drawRightString(574, 36, f"CASE{p:06d}")
    if p >= 4:
        c.drawCentredString(306, 752, "1 of 1" if p == 4 else f"{(p - 5) % 3 + 1} of 3")
    c.drawString(36, 36, "Preserve signature")


def repeat(c, p):
    body(c, p)
    c.beginForm("footer" + str(p), -4, -4, 80, 18)
    c.drawString(0, 0, f"Page {p} of 3")
    c.endForm()
    for x, y in ((280, 36), (100, 500)):
        c.saveState()
        c.translate(x, y)
        c.doForm("footer" + str(p))
        c.restoreState()


def mismatch(c, p):
    im = Image.new("RGB", (1224, 1584), "white")
    d = ImageDraw.Draw(im)
    font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 32)
    d.text((528, 1460), "DOSE 5MG", font=font, fill="black")
    d.text((144, 760), "Synthetic body record", font=font, fill="black")
    c.drawImage(ImageReader(im), 0, 0, 612, 792)
    t = c.beginText(264, 48)
    t.setFont("Helvetica", 16)
    t.setTextRenderMode(3)
    t.textOut(f"Page {p} of 3")
    c.drawText(t)


def link(c, p):
    body(c, p)
    c.drawCentredString(306, 36, f"Page {p} of 3")
    c.linkURL("https://example.com", (272, 26, 340, 28), relative=0, thickness=1)


def middle(c, p):
    body(c, p)
    c.drawString(36, 43, f"Printed 11/20/2026 14:32   Page {p} of 3   MRN 0012345")


def nonbmp(c, p):
    body(c, p)
    c.drawString(205, 48, f"@ DOSE 5MG   Page: {p} of 3")


make("pn2_records", 9, records)
make("pn2_mar", 6, mar)
make("pn2_labratio", 6, labratio)
make("pn2_packet", 9, packet)
make("pn2_repeat", 3, repeat)
make("pn2_mismatch", 3, mismatch)
make("pn2_middle", 3, middle)

raw = make("pn2_nonbmp", 3, nonbmp)
with pikepdf.open(raw, allow_overwriting_input=True) as pdf:
    cm = b"""/CIDInit /ProcSet findresource begin
12 dict begin begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Round2-UCS def /CMapType 2 def
1 begincodespacerange <00> <FF> endcodespacerange
1 beginbfrange <00> <FF> <0000> endbfrange
1 beginbfchar <40> <D83DDE00> endbfchar
endcmap CMapName currentdict /CMap defineresource pop end end"""
    pdf.pages[0].Resources.Font.F1.ToUnicode = pdf.make_stream(cm)
    pdf.save(raw)

raw = make("pn2_linkap", 3, link)
with pikepdf.open(raw, allow_overwriting_input=True) as pdf:
    for page in pdf.pages:
        a = page.Annots[0]
        a.Rect = pikepdf.Array([273, 30, 339, 34])
        line = pdf.make_stream(b"0 0 1 RG 1.2 w 0 2 m 66 2 l S")
        line.Type = pikepdf.Name.XObject
        line.Subtype = pikepdf.Name.Form
        line.BBox = pikepdf.Array([0, 0, 66, 4])
        a.AP = pikepdf.Dictionary(N=line)
    pdf.save(raw)


# ---- round 3 ----
def plain(name, label, extra=None):
    def page(c, p):
        c.setFont("Helvetica", 12)
        c.drawString(72, 400, "Synthetic body record")
        if extra:
            extra(c, p)
        if label:
            c.drawString(216, 37, label(p))
    make(name, 3, page)


plain("pn3_consent", lambda p: f"Page {p + 1} of the consent form")
plain("pn3_see", lambda p: f"See page {p + 2}")
plain("pn3_toc", lambda p: f"Introduction ........ Page {p + 2}")
plain("pn3_roomcode", lambda p: f"Pg {p + 1}")
plain("pn3_citation", lambda p: f"P. {p + 11}")


def cell(c, p):
    c.rect(45, 24, 340, 34)
    c.line(180, 24, 180, 58)
    c.drawString(65, 37, "Attachment")


plain("pn3_tablecell", lambda p: f"Page {p} of 3", cell)
plain("pn3_widget", None, lambda c, p: c.acroForm.textfield(name=f"field{p}", value=f"Page {p} of 3", x=214, y=31, width=140, height=22, forceBorder=True))
plain("pn3_annot", lambda p: f"Page {p} of 3", lambda c, p: c.linkURL("https://example.com", (214, 31, 348, 47), relative=0, thickness=0))

FONT48 = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 48)


def scan(c, labels, marks=()):
    im = Image.new("RGB", (1836, 2376), "white")
    d = ImageDraw.Draw(im)
    for x, y, label in labels:
        d.text((x * 3, (792 - y) * 3), label, font=FONT48, fill="black")
    for m in marks:
        d.rectangle(m, fill="black")
    c.drawImage(ImageReader(im), 0, 0, 612, 792)


def late(c, p):
    c.setFont("Helvetica", 16)
    if p == 1:
        scan(c, [(216, 50, "Page 1 of 1")])
        c.drawString(72, 400, "Synthetic body record")
    else:
        c.drawString(72, 400, "Synthetic body record")
        c.drawString(216, 33, f"Page {p - 1} of 3")


make("pn3_late", 4, late)


def ocrmark(c, p):
    scan(c, [(228, 50, f"Page {p} of 3")], [(650, 2244, 658, 2254)])
    t = c.beginText(216, 39)
    t.setFont("Helvetica", 16)
    t.setTextRenderMode(3)
    t.textOut(f"Page {p} of 3")
    c.drawText(t)


make("pn3_ocrmark", 3, ocrmark)


def tilt(c, p):
    body(c, p)
    c.saveState()
    c.translate(205, 48)
    if p == 4:
        c.rotate(9)
    t = c.beginText(0, 0)
    t.setFont("Helvetica", 10)
    t.textOut(f"DOSE 5MG    Page: {p} of 6")
    c.drawText(t)
    c.restoreState()


make("pn3_tilt", 6, tilt)


# ---- round 4 ----
def stampgap(c, p):
    c.setFont("Helvetica", 12)
    c.drawString(72, 400, "Synthetic body record")
    c.acroForm.textfield(name=f"field{p}", value="Value", x=269, y=32, width=16, height=12, forceBorder=True)


make("pn4_stampgap", 3, stampgap)


def r4scan(name, draw, layer_x=None, dx=0):
    def page(c, p):
        im = Image.new("RGB", (1836, 2376), "white")
        d = ImageDraw.Draw(im)
        draw(d, p)
        d.text(((216 + dx) * 3, 2226), f"Page {p} of 3", font=FONT48, fill="black")
        c.drawImage(ImageReader(im), 0, 0, 612, 792)
        if layer_x is not None:
            t = c.beginText(layer_x, 39)
            t.setFont("Helvetica", 16)
            t.setTextRenderMode(3)
            t.textOut(f"Page {p} of 3")
            c.drawText(t)
    make(name, 3, page)


r4scan("pn4_hiddenstamp", lambda d, p: d.rectangle((799, 2259, 805, 2264), fill="darkred"), layer_x=216)
r4scan("pn4_scannear", lambda d, p: d.line((648, 2267, 906, 2267), fill="black", width=2))
r4scan("pn4_pale", lambda d, p: d.line((655, 2240, 908, 2240), fill=(205, 205, 205), width=3), layer_x=216, dx=2)
r4scan("pn4_shifted", lambda d, p: None, layer_x=336)


# ---- round 5 ----
def r5scan(name, draw, layer=None):
    def page(c, p):
        im = Image.new("RGB", (1836, 2376), "white")
        d = ImageDraw.Draw(im)
        if name == "pn5_darkocr":
            d.line((655, 2240, 908, 2240), fill="black", width=3)
        d.text(((216 + (2 if name == "pn5_darkocr" else 0)) * 3, 2226), f"Page {p} of 3", font=FONT48, fill="black")
        draw(d, p)
        c.drawImage(ImageReader(im), 0, 0, 612, 792)
        if layer:
            layer(c, p)
    make(name, 3, page)


def hidden(x, text):
    def put(c, p):
        t = c.beginText(x, 39)
        t.setFont("Helvetica", 16)
        t.setTextRenderMode(3)
        t.textOut(text(p))
        c.drawText(t)
    return put


r5scan("pn5_blackstamp", lambda d, p: d.rectangle((799, 2259, 805, 2264), fill="black"), hidden(216, lambda p: f"Page {p} of 3"))
r5scan("pn5_bluestamp", lambda d, p: d.rectangle((799, 2259, 805, 2264), fill="#1b2742"), hidden(216, lambda p: f"Page {p} of 3"))
r5scan("pn5_darkocr", lambda d, p: None, hidden(216, lambda p: f"Page {p} of 3"))
r5scan("pn5_faintrule", lambda d, p: d.line((640, 2266, 909, 2266), fill="#bdbdbd", width=3), hidden(216, lambda p: f"Page {p} of 3"))
r5scan("pn5_clean", lambda d, p: None)


def partly(c, p):
    hidden(216, lambda q: f"Page {q} of 3")(c, p)
    hidden(336, lambda q: f"page {q} of 3")(c, p)


r5scan("pn5_partly", lambda d, p: None, partly)


def xover(c, p):
    c.setFont("Helvetica", 3)
    c.saveState()
    c.translate(217.8, 39.6)
    c.rotate(4)
    c.drawString(0, 0, "X")
    c.restoreState()


r5scan("pn5_lookharder", lambda d, p: None, xover)


def deepform(c, p):
    inner = f"F{p}X0"
    c.beginForm(inner, 0, 0, 612, 792)
    c.setFont("Helvetica", 14)
    c.drawString(242, 40, f"Page {p} of 3")
    c.endForm()
    for k in range(5):
        outer = f"F{p}X{k + 1}"
        c.beginForm(outer, 0, 0, 612, 792)
        c.doForm(inner)
        c.endForm()
        inner = outer
    c.doForm(inner)
    c.setFont("Helvetica", 12)
    c.drawString(72, 400, "Synthetic body record")


make("pn5_deepform", 3, deepform)


def splitpage(c, p):
    c.setFont("Helvetica", 14)
    c.drawString(242, 40, f"Page {p} of 3")
    c.setFont("Helvetica", 12)
    c.drawString(72, 400, "Synthetic body record")


raw = make("pn5_split", 3, splitpage)
with pikepdf.open(raw, allow_overwriting_input=True) as pdf:
    for page in pdf.pages:
        b = page.Contents.read_bytes()
        i = b.index(b" of 3)")
        page.Contents = pikepdf.Array([pdf.make_stream(b[:i]), pdf.make_stream(b[i:])])
    pdf.save(raw)


# vector patches: a rule just under a vector number ("g" reaching it), and the
# turned footer of pn3_tilt; each with a reference drawn without the number
def tight(number):
    def page(c, p):
        body(c, p)
        if number:
            c.setFont("Helvetica", 12)
            c.drawString(270, 48, f"Page {p} of 3")
        c.setLineWidth(0.8)
        c.line(216, 44.6, 396, 44.6)
        c.setFont("Helvetica", 9)
        c.drawString(290, 34, "MED")
    return page


make("pn5_tight", 3, tight(True))
make("pn5_tight_ref", 3, tight(False))


def tiltref(c, p):
    body(c, p)
    c.saveState()
    c.translate(205, 48)
    if p == 4:
        c.rotate(9)
    t = c.beginText(0, 0)
    t.setFont("Helvetica", 10)
    t.textOut("DOSE 5MG    ")
    c.drawText(t)
    c.restoreState()


make("pn5_tilt_ref", 6, tiltref)


# "Page N of 3" followed by inline image data cut 4 bytes short: Save can't
# read the page's content to its end, so it leaves the page's text as it was
def inlinepage(c, p):
    c.setFont("Helvetica", 14)
    c.drawString(72, 400, "Synthetic body record")
    c.drawString(270, 40, f"Page {p} of 3")


inl = make("pn5_inline", 3, inlinepage)
with pikepdf.open(inl, allow_overwriting_input=True) as pdf:
    for page in pdf.pages:
        b = page.Contents.read_bytes()
        img = b"q 20 0 0 20 23 23 cm BI /W 20 /H 20 /BPC 8 /CS /G ID " + bytes([128]) * 396 + b" EI\nQ\n"
        page.Contents = pdf.make_stream(b + b"\n" + img)
    pdf.save(inl)


# ---- round 6 ----
# a turned copy of the footer in the same strip (hidden text 5 degrees off)
def rotcopy(c, p):
    c.setFont("Helvetica", 12)
    c.drawString(72, 400, "Synthetic body record")
    c.setFont("Helvetica", 14)
    c.drawString(242, 40, f"Page {p} of 3")
    c.saveState()
    c.translate(430, 40)
    c.rotate(5)
    t = c.beginText(0, 0)
    t.setFont("Helvetica", 14)
    t.setTextRenderMode(3)
    t.textOut(f"page {p} of 3")
    c.drawText(t)
    c.restoreState()


make("pn6_rotcopy", 3, rotcopy)


def r6scan(name, draw, layer=True):
    import numpy as np

    def page(c, p):
        im = Image.new("RGB", (1836, 2376), "white")
        d = ImageDraw.Draw(im)
        d.text((648, 2226), f"Page {p} of 3", font=FONT48, fill="black")
        im = draw(im, p)
        c.drawImage(ImageReader(im), 0, 0, 612, 792)
        if layer:
            hidden(216, lambda q: f"Page {q} of 3")(c, p)
    make(name, 3, page)


def faintconn(im, p):
    # a rule 8 levels off the paper running through the number
    import numpy as np
    rule = Image.new("RGB", im.size, "white")
    ImageDraw.Draw(rule).line((644, 2260, 925, 2260), fill="#f7f7f7", width=2)
    return Image.fromarray(np.minimum(np.asarray(im), np.asarray(rule)))


def faintmark(im, p):
    # a gray mark touching the digit
    ImageDraw.Draw(im).rectangle((790, 2259, 796, 2264), fill="#bdbdbd")
    return im


r6scan("pn6_faintconn", faintconn, layer=False)
r6scan("pn6_faintmark", faintmark)


# The break matrix: one page per case, "Page N of 35" at 216 dpi (no text
# layer: read by OCR). Pages 1-32: marks 5, 10, 20 and 40 levels off the
# paper (pages 1-8, 9-16, 17-24, 25-32): a rule through the number, under it,
# beside it; a mark touching the digit's left, right, top and bottom; a mark
# between the digit and "of". 33: clean (control). 34: cream paper. 35: a
# shadow across the zone (paper 255 -> 215 left to right).
def breakpage(c, p, marks_only=False):
    import numpy as np
    paper = (245, 238, 220) if p == 34 and not marks_only else (255, 255, 255)
    im = Image.new("RGB", (1836, 2376), paper)
    d = ImageDraw.Draw(im)
    x0 = 648
    text = f"Page {p} of 35"
    if not marks_only:
        d.text((x0, 2226), text, font=FONT48, fill="black")
    dl, dt, dr, db = d.textbbox((x0 + FONT48.getlength("Page "), 2226), str(p), font=FONT48)
    of_x = x0 + FONT48.getlength(f"Page {p} ")
    if p <= 32:
        lvl = (5, 10, 20, 40)[(p - 1) // 8]
        g = (255 - lvl,) * 3
        kind = (p - 1) % 8
        mark = Image.new("RGB", im.size, "white")
        m = ImageDraw.Draw(mark)
        if kind == 0:
            m.line((630, 2246, 930, 2246), fill=g, width=2)
        elif kind == 1:
            m.line((630, 2268, 930, 2268), fill=g, width=2)
        elif kind == 2:
            m.line((925, 2215, 925, 2275), fill=g, width=2)
        elif kind == 3:
            m.rectangle((dl - 6, 2242, dl, 2248), fill=g)
        elif kind == 4:
            m.rectangle((dr, 2242, dr + 6, 2248), fill=g)
        elif kind == 5:
            m.rectangle(((dl + dr) // 2 - 3, dt - 6, (dl + dr) // 2 + 3, dt), fill=g)
        elif kind == 6:
            m.rectangle(((dl + dr) // 2 - 3, db, (dl + dr) // 2 + 3, db + 6), fill=g)
        else:
            mx = int((dr + of_x) / 2)
            m.rectangle((mx - 2, 2245, mx + 2, 2250), fill=g)
        im = Image.fromarray(np.minimum(np.asarray(im), np.asarray(mark)))
    if p == 35 and not marks_only:
        a = np.asarray(im).astype(float)
        ramp = np.linspace(0, 40, im.size[0])[None, :, None]
        a = np.clip(a - ramp, 0, 255)
        im = Image.fromarray(a.astype(np.uint8))
    c.drawImage(ImageReader(im), 0, 0, 612, 792)


make("pn6_break", 35, breakpage)
make("pn6_break_marks", 35, lambda c, p: breakpage(c, p, True))  # (the marks alone, for the test)


# ---- round 7 ----
# copies of the footer whose gaps come only from TJ numbers: after a date
# (a jump), or between every word (kerning, no space characters); upright
# and turned 5 degrees
def tjcopy(name, angle, body):
    def page(c, p):
        c.setFont("Helvetica", 14)
        c.drawString(242, 40, f"Page {p} of 3")
        c.saveState()
        c.translate(386, 40)
        c.rotate(angle)
        t = c.beginText(0, 0)
        t.setFont("Helvetica", 14)
        t.setTextRenderMode(3)
        t.textOut(f"COPY{p}")
        c.drawText(t)
        c.restoreState()
    f = make(name, 3, page)
    with pikepdf.open(f, allow_overwriting_input=True) as pdf:
        for p, pg in enumerate(pdf.pages, 1):
            b = pg.Contents.read_bytes()
            old = f"(COPY{p}) Tj".encode()
            assert old in b
            pg.Contents = pdf.make_stream(b.replace(old, body(p).encode()))
        pdf.save(f)


tjcopy("pn7_tiltgap", 5, lambda p: f"[(Printed 11/21/2026) -1000 (Pg. {p} / 3)] TJ")
tjcopy("pn7_uprightkern", 0, lambda p: f"[(Pg.) -300 ({p}) -300 (/) -300 (3)] TJ")
tjcopy("pn7_tiltkern", 5, lambda p: f"[(Printed) -300 (11/21/2026) -1000 (Pg.) -300 ({p}) -300 (/) -300 (3)] TJ")


# marks inside the digit's soft edge: a 3 x 3 block one gap (2 px) right of
# the digit, at mid height, 10 and 40 levels off white paper (pages 1, 2),
# and level 127 on gray paper 207 (page 3); 216 dpi
def ringmark(c, p):
    import numpy as np
    paper = (207, 207, 207) if p == 3 else (255, 255, 255)
    g = (127,) * 3 if p == 3 else ((245,) * 3 if p == 1 else (215,) * 3)
    im = Image.new("RGB", (1836, 2376), paper)
    d = ImageDraw.Draw(im)
    d.text((648, 2226), f"Page {p} of 3", font=FONT48, fill="black")
    a = np.asarray(im)
    dl, dt, dr, db = (int(v) for v in d.textbbox((648 + FONT48.getlength("Page "), 2226), str(p), font=FONT48))
    cols = np.where((a[2236:2262, dl - 2:dr + 4].min(axis=2) < 128).any(axis=0))[0]
    edge = dl - 2 + cols[-1]
    ImageDraw.Draw(im).rectangle((edge + 3, 2248, edge + 5, 2250), fill=g)
    c.drawImage(ImageReader(im), 0, 0, 612, 792)


make("pn7_ringmark", 3, ringmark)


# clean lossless scans "N / 10" at 150, 200 and 300 dpi, plain (pages 1-3)
# and turned 0.85 degrees (4-6): the saved patch may change only what the
# preview shows, at any render resolution; pages 7-8: JPEG quality 75 at
# 216 dpi (its ringing near the glyphs is refused, the page saved unchanged);
# pages 9-10: 300 dpi with light noise, plain and turned
def scanpage(c, p):
    import io, numpy as np
    dpi = (150, 200, 300, 150, 200, 300, 216, 216, 300, 300)[p - 1]
    k = dpi / 72
    W, H = round(612 * k), round(792 * k)
    im = Image.new("L", (W, H), 250)
    f = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", round(14 * k))
    ImageDraw.Draw(im).text((W // 2, round(756 * k)), f"{p} / 10", font=f, fill=20, anchor="ms")
    ImageDraw.Draw(im).text((round(80 * k), round(400 * k)), "Synthetic body record", font=f, fill=20)
    if 4 <= p <= 6 or p == 10:
        im = im.rotate(0.85, resample=Image.Resampling.BICUBIC, fillcolor=250)
    if p >= 9:
        # (light noise: 2 levels darker on average, spread 1.5)
        a = np.asarray(im, np.int16) - np.random.default_rng(p).normal(2, 1.5, (H, W)).round().astype(np.int16)
        im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    if p in (7, 8):
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=75)
        buf.seek(0)
        im = Image.open(buf)
    c.drawImage(ImageReader(im), 0, 0, 612, 792)


make("pn7_scans", 10, scanpage)


# ---- round 8 ----
# a hidden copy "11/21/26  Pg. N / 10" after a visible "Page N of
# 10": upright (pages 1-5) and turned 5 degrees (6-10), with letter spacing
# 0, 0.1, 0.2, 0.3 and 0.4 em (Tc), and a kern inside the page word
def tracked(c, p):
    c.setFont("Helvetica", 14)
    c.drawString(72, 40, f"Page {p} of 10")
    c.saveState()
    c.translate(250, 40)
    c.rotate(0 if p <= 5 else 5)
    t = c.beginText(0, 0)
    t.setFont("Helvetica", 14)
    t.setTextRenderMode(3)
    t.textOut(f"COPY{p}")
    c.drawText(t)
    c.restoreState()


trk = make("pn8_tracked", 10, tracked)
with pikepdf.open(trk, allow_overwriting_input=True) as pdf:
    for p, pg in enumerate(pdf.pages, 1):
        b = pg.Contents.read_bytes()
        old = f"(COPY{p}) Tj".encode()
        assert old in b
        tc = 14 * 0.1 * ((p - 1) % 5)
        pg.Contents = pdf.make_stream(b.replace(old, f"{tc:.2f} Tc [(11/21/26  P) -175 (g. {p} / 10)] TJ 0 Tc".encode()))
    pdf.save(trk)


# ---- round 9 ----
# hidden copies after a visible "Page N of 7", in other spellings: a colon
# after the page word (turned, p1), another language (p2; turned and
# tracked 0.4 em, p5), zero padding (upright p3, turned p4), inside a form
# (p6); p7: a control, "Page 17" (another number: the 7 is removed)
COPIES9 = {1: (5, "Page: 1 / 7", 0), 2: (0, "Seite 2", 0), 3: (0, "Page 003 / 007", 0), 4: (5, "Page 004 / 007", 0), 5: (5, "Seite 5", 0.4), 7: (0, "Page 17", 0)}


def copies9(c, p):
    c.setFont("Helvetica", 14)
    c.drawString(72, 40, f"Page {p} of 7")
    if p == 6:
        c.beginForm("copy6", 0, 0, 612, 792)
        t = c.beginText(250, 40)
        t.setFont("Helvetica", 14)
        t.setTextRenderMode(3)
        t.textOut("Pg. 6")
        c.drawText(t)
        c.endForm()
        c.doForm("copy6")
        return
    angle, text, tc = COPIES9[p]
    c.saveState()
    c.translate(250, 40)
    c.rotate(angle)
    t = c.beginText(0, 0)
    t.setFont("Helvetica", 14)
    t.setTextRenderMode(3)
    t.setCharSpace(14 * tc)
    t.textOut(text)
    c.drawText(t)
    c.restoreState()


make("pn9_copies", 7, copies9)
