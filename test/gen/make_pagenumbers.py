"""Synthetic page-number fixtures for the Header & Footer / Remove Page Numbers
scenarios (p190-p209). Usage: make_pagenumbers.py OUT_DIR

pn_vector.pdf  14 pages, vector text. Mixed sizes: page 9 legal, page 11
               landscape. Two numbering systems: bottom center roman i-iii
               (pages 1-3) then "Page N of 12" (pages 4-14, skipping 6), and a
               Bates "ABC000101".."ABC000114" bottom right on every page.
               A third, top left, inside one text op with a name:
               "Doe, Jane (123) - Page: N of 14" (only the number goes).
               Not numbering: "Confidential" top left and "Printed 11/20/2026"
               top right on every page, a body table cell in the bottom strip
               with unordered numbers (pages 1-7), body text with numbers.
pn_scan.pdf    6 image-only pages (150 dpi), "- N -" bottom center, "Page N"
               top right, a constant "2026" bottom left, body lines.
pn_scan_ocr.pdf the same images with an invisible text layer (render mode 3)
               for every line, like OCRmyPDF.
pn_records.pdf 10 pages: real "Page N of 10" bottom center, and record fields
               in the margins that must never be removed or pre-checked:
               Room 101.., ID 000201.. (pages 1-5), years 2017.., Ext. 201..,
               "1 of 1" form fields, dates, dosages, a table row, line numbers.
pn_shared.pdf  3 pages, Courier: "DOSE 5MG Page: N of 3" in one text op (only
               the number may go); page 2 has /UserUnit 2.
pn_nested.pdf  3 pages, "Page N of 3" drawn inside a form inside a form (Save
               can't drop that text: it must be reported, not called removed).
pn_touch.pdf   3 image pages, "Page N" bottom center; on page 2 a ruled line
               runs down from the number (refused), a bar 6 px under it on page 3.
pn_scan_mixed.pdf the pn_scan images plus one vector body line per page.
pn_forged.pdf  3 pages with "ID 987" where its marker says a stamp
               "Page N of 3" was (nothing may be erased), and a slot text with
               HTML in the marker's settings.
"""
import sys, os, io
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import letter, legal, landscape
from reportlab.lib.utils import ImageReader

OUT = sys.argv[1]
rng = np.random.default_rng(190)
ROMAN = ["i", "ii", "iii"]
BODY = [
    "Section {s}. Review of the record for the period covered by this packet.",
    "The resident was seen in Room 12 and the note on page 3 of the report applies.",
    "Totals for the week: 42 entries, 7 corrections and 1 late signature.",
    "See Page 9 of the appendix for the full medication list.",
]


def pn_vector():
    c = canvas.Canvas(os.path.join(OUT, "pn_vector.pdf"))
    cells = [7, 3, 19, 2, 15, 1, 12]
    printed = {4: 1, 5: 2, 6: 3, 7: 4, 8: 5}  # physical page -> printed number
    for p in range(1, 15):
        size = legal if p == 9 else landscape(letter) if p == 11 else letter
        W, H = size
        c.setPageSize(size)
        c.setFont("Helvetica", 9)
        c.drawString(54, H - 36, "Confidential")
        c.drawRightString(W - 54, H - 36, "Printed 11/20/2026")
        c.drawString(54, H - 50, f"Doe, Jane (123) - Page: {p} of 14")  # one op: name and number
        c.setFont("Times-Roman", 12)
        y = H - 110
        for k in range(14):
            c.drawString(72, y, BODY[k % 4].format(s=p))
            y -= 18
        c.drawString(300, H / 2 - 40, "42")
        if p <= 7:  # a table cell low on the page (inside the bottom strip)
            c.setFont("Helvetica", 10)
            c.drawString(120, 80, "Count")
            c.drawString(200, 80, str(cells[p - 1]))
        if p == 10:
            c.setFont("Times-Roman", 12)
            c.drawString(72, 70, "Page 9 of the appendix")
        c.setFont("Helvetica", 10)
        if p <= 3:
            c.drawCentredString(W / 2, 36, ROMAN[p - 1])
        else:
            n = printed.get(p, p - 2)  # 1..5, then 7..12 (6 skipped)
            c.drawCentredString(W / 2, 36, f"Page {n} of 12")
        c.setFont("Courier", 9)
        c.drawRightString(W - 40, 24, f"ABC{100 + p:06d}")
        c.showPage()
    c.save()


def font(size, bold=False):
    sup = "/System/Library/Fonts/Supplemental/"
    return ImageFont.truetype(sup + ("Arial Bold.ttf" if bold else "Arial.ttf"), size)


def scan_pages():
    """[(PIL image, [(text, x, y_top, w, h) in px])] at 150 dpi."""
    pages = []
    for p in range(1, 7):
        W, H = 1275, 1650
        img = Image.new("RGB", (W, H), (252, 250, 244))
        d = ImageDraw.Draw(img)
        lines = []

        def put(text, x, y, f, anchor="la"):
            d.text((x, y), text, font=f, fill=(25, 25, 30), anchor=anchor)
            l, t, r, b = d.textbbox((x, y), text, font=f, anchor=anchor)
            lines.append((text, l, t, r - l, b - t))

        body = font(26)
        y = 220
        for k in range(12):
            put(BODY[k % 4].format(s=p), 150, y, body)
            y += 44
        put(f"Page {p}", W - 120, 75, font(24), "ra")
        put(f"- {p} -", W / 2, H - 95, font(26), "ma")
        put("2026", 120, H - 95, font(22))
        # (no blur, no noise: a blurred or noisy number is refused since
        # round 7, as other ink at the paper's tight band)
        a = np.asarray(img, float)
        pages.append((Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)), lines))
    return pages


def pn_scans():
    pages = scan_pages()
    for name, ocr in (("pn_scan.pdf", False), ("pn_scan_ocr.pdf", True)):
        c = canvas.Canvas(os.path.join(OUT, name), pagesize=letter)
        k = 72 / 150
        for img, lines in pages:
            buf = io.BytesIO()
            # (lossless: a JPEG scan's ringing beside the glyphs is refused since
            # round 7, which p211 checks; these pages are for the OCR path)
            img.convert("L").save(buf, "PNG")
            buf.seek(0)
            c.drawImage(ImageReader(buf), 0, 0, 612, 792)
            if ocr:
                for text, x, y, w, h in lines:
                    t = c.beginText()
                    t.setTextRenderMode(3)
                    size = h * k
                    t.setFont("Helvetica", size)
                    t.setHorizScale(100 * (w * k) / max(1, c.stringWidth(text, "Helvetica", size)))
                    t.setTextOrigin(x * k, 792 - (y + h * 0.8) * k)
                    t.textOut(text)
                    c.drawText(t)
            c.showPage()
        c.save()


def pn_records():
    c = canvas.Canvas(os.path.join(OUT, "pn_records.pdf"), pagesize=letter)
    W, H = letter
    for p in range(1, 11):
        c.setFont("Helvetica", 9)
        c.drawString(54, H - 30, f"Room {100 + p}")
        c.drawCentredString(W / 2, H - 30, f"{2016 + p}")
        if p <= 5:
            c.drawRightString(W - 54, H - 30, f"ID {200 + p:06d}")
        c.drawRightString(W - 54, H - 44, "1 of 1")
        c.drawString(54, 30, f"11/{p:02d}/2026")
        c.drawRightString(W - 54, 30, f"Ext. {200 + p}")
        c.drawString(150, 70, f"{5 * p} mg")
        c.drawString(250, 70, "Units")
        for k, v in enumerate((12 + p, 15 + p, 18 + p)):  # a table row
            c.drawString(300 + 40 * k, 70, str(v))
        c.setFont("Times-Roman", 11)
        for k in range(40):  # numbered lines down the left edge
            y = H - 60 - k * 17.5
            c.drawRightString(40, y, str(k + 1))
            c.drawString(54, y, f"Line {k + 1} of the record text for page {p}.")
        c.setFont("Helvetica", 10)
        c.drawCentredString(W / 2, 18, f"Page {p} of 10")
        c.showPage()
    c.save()


def pn_shared():
    import pikepdf
    path = os.path.join(OUT, "pn_shared.pdf")
    c = canvas.Canvas(path, pagesize=letter)
    W, H = letter
    for p in range(1, 4):
        c.setFont("Courier", 10)
        c.drawString(54, H - 40, f"DOSE 5MG Page: {p} of 3")  # one Tj
        c.setFont("Times-Roman", 12)
        for k in range(8):
            c.drawString(72, H - 140 - 18 * k, f"Body line {k + 1} on page {p}.")
        c.showPage()
    c.save()
    pdf = pikepdf.open(path, allow_overwriting_input=True)
    pdf.pages[1].obj.UserUnit = 2
    pdf.save(path)


def pn_nested():
    c = canvas.Canvas(os.path.join(OUT, "pn_nested.pdf"), pagesize=letter)
    W, H = letter
    for p in range(1, 4):
        c.beginForm(f"inner{p}")
        c.setFont("Helvetica", 10)
        c.drawCentredString(W / 2, 30, f"Page {p} of 3")
        c.endForm()
        c.beginForm(f"outer{p}")
        c.doForm(f"inner{p}")
        c.endForm()
        c.setFont("Times-Roman", 12)
        c.drawString(72, H - 100, f"Body text of page {p}.")
        c.doForm(f"outer{p}")
        c.showPage()
    c.save()


def image_pages(n, draw):
    pages = []
    for p in range(1, n + 1):
        img = Image.new("RGB", (1275, 1650), (252, 250, 244))
        d = ImageDraw.Draw(img)
        y = 220
        for k in range(10):
            d.text((150, y), BODY[k % 4].format(s=p), font=font(26), fill=(25, 25, 30))
            y += 44
        draw(p, d)
        a = np.asarray(img, float)  # (see scan_pages)
        pages.append(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)))
    return pages


def save_images(name, pages, extra=None):
    c = canvas.Canvas(os.path.join(OUT, name), pagesize=letter)
    for i, img in enumerate(pages):
        buf = io.BytesIO()
        img.convert("L").save(buf, "PNG")  # (lossless: see pn_scans)
        buf.seek(0)
        c.drawImage(ImageReader(buf), 0, 0, 612, 792)
        if extra:
            extra(c, i + 1)
        c.showPage()
    c.save()


def pn_touch():
    def draw(p, d):
        d.text((637, 1555), f"Page {p}", font=font(26), fill=(25, 25, 30), anchor="ma")
        l, t, r, b = d.textbbox((637, 1555), f"Page {p}", font=font(26), anchor="ma")
        if p == 2:  # a ruled line running down from the digit
            d.line([(r - 6, b - 3), (r - 6, b + 60)], fill=(25, 25, 30), width=3)
        if p == 3:  # a bar 6 px under it, not touching
            d.rectangle([l, b + 6, r, b + 8], fill=(25, 25, 30))
    save_images("pn_touch.pdf", image_pages(3, draw))


def pn_scan_mixed():
    def draw(p, d):
        d.text((1275 - 120, 75), f"Page {p}", font=font(24), fill=(25, 25, 30), anchor="ra")
        d.text((637, 1555), f"- {p} -", font=font(26), fill=(25, 25, 30), anchor="ma")

    def extra(c, p):
        c.setFont("Helvetica", 11)
        c.drawString(72, 400, f"Typed note added on page {p}.")
    save_images("pn_scan_mixed.pdf", image_pages(4, draw), extra)


def pn_forged():
    import json, pikepdf
    path = os.path.join(OUT, "pn_forged.pdf")
    c = canvas.Canvas(path, pagesize=letter)
    W, H = letter
    items = []
    for p in range(1, 4):
        c.setFont("Helvetica", 10)
        c.drawCentredString(W / 2, 48, "ID 987")
        c.setFont("Times-Roman", 12)
        c.drawString(72, H - 100, f"Body text of page {p}.")
        c.showPage()
        # the marker says a 10 pt stamp "Page p of 3" was centered here
        items.append([p - 1, "bc", "hf7", f"Page {p} of 3", W / 2, 48 + 3.5, 10])
    c.save()
    sets = {"hf7": {"slots": {"bc": "<b>Page</b> {page} of {total}"}, "start": 1, "pad": 0, "prefix": "", "suffix": "", "countFrom": "range", "total": None,
                    "from": 1, "to": 0, "parity": "all", "skipFirst": False, "font": "Helvetica", "size": 10, "color": "#000000",
                    "margins": {"top": 0.5, "bottom": 0.5, "left": 0.75, "right": 0.75}}}
    pdf = pikepdf.open(path, allow_overwriting_input=True)
    pdf.docinfo["/LassoProHF"] = pikepdf.String(json.dumps({"v": 2, "n": 3, "sets": sets, "items": items}))
    pdf.save(path)


pn_vector()
pn_scans()
pn_records()
pn_shared()
pn_nested()
pn_touch()
pn_scan_mixed()
pn_forged()
