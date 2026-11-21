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
        a = np.asarray(img.filter(ImageFilter.GaussianBlur(0.5)), float)
        a += rng.normal(0, 3.0, a.shape[:2])[..., None]
        pages.append((Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)), lines))
    return pages


def pn_scans():
    pages = scan_pages()
    for name, ocr in (("pn_scan.pdf", False), ("pn_scan_ocr.pdf", True)):
        c = canvas.Canvas(os.path.join(OUT, name), pagesize=letter)
        k = 72 / 150
        for img, lines in pages:
            buf = io.BytesIO()
            img.convert("L").save(buf, "JPEG", quality=75)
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


pn_vector()
pn_scans()
