"""Synthetic scans with known text for the OCR scenarios (p150-p169).

  make_ocr_scans.py suite OUT_DIR       -> ocr_suite.pdf + ocr_suite_truth.json (committed, 200 dpi)
  make_ocr_scans.py bench OUT_PDF N [SKEW] -> N dense letter pages at 300 dpi, turned SKEW degrees (speed runs, not committed)

Truth words are in app page units, the frame of page.ocr: PDF points of the page
as displayed with its own /Rotate (pdf.js viewport at scale 1), top-left origin.
Suite pages (1-based): 1 plain letter, 2 content rotated 90 cw, 3 upside down,
4 skewed 2 degrees, 5 two columns, 6 small print (7 pt), 7 table,
8 mixed (vector letterhead over a scan), 9 /Rotate 90 page whose scan reads
upright on screen, 10 vector text only (must be skipped by OCR).
"""
import sys, os, io, json, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from reportlab import rl_config
rl_config.useA85 = 0

SUP = "/System/Library/Fonts/Supplemental"
SERIF = f"{SUP}/Times New Roman.ttf"
SANS = f"{SUP}/Arial.ttf"
BOLD = f"{SUP}/Arial Bold.ttf"
W_PT, H_PT = 612, 792
rng = np.random.default_rng(11)

WORDS = ("the resident was seen today for follow up of chronic conditions and medication review "
         "vital signs remain stable with blood pressure within goal range therapy continues daily "
         "nursing reports good appetite and participation in activities wound care performed per "
         "order family updated by phone plan of care reviewed with interdisciplinary team physician "
         "notified of lab results potassium level repeated tomorrow morning ambulates with walker "
         "contact guard assist transfers safely education provided regarding fall precautions").split()
NAMES = ["Zoë Müller", "José Peña", "François Lefèvre", "Ångström", "Dvořák", "Øyvind Søren"]


def sentence(n):
    w = [WORDS[i] for i in rng.integers(0, len(WORDS), n)]
    w[0] = w[0].capitalize()
    if rng.random() < 0.3:
        w.insert(int(rng.integers(1, n)), NAMES[int(rng.integers(0, len(NAMES)))])
    return " ".join(w) + "."


class Sheet:
    """A white sheet at `dpi`; text goes in with word boxes recorded in points."""
    def __init__(self, dpi, w_pt=W_PT, h_pt=H_PT):
        self.dpi, self.k = dpi, dpi / 72
        self.img = Image.new("L", (round(w_pt * self.k), round(h_pt * self.k)), 255)
        self.d = ImageDraw.Draw(self.img)
        self.words = []

    def text(self, x_pt, y_pt, s, size_pt, path=SERIF):
        f = ImageFont.truetype(path, round(size_pt * self.k))
        x = x_pt * self.k
        top = y_pt * self.k
        space = f.getlength(" ")
        for w in s.split(" "):
            self.d.text((x, top), w, font=f, fill=0, anchor="ls")
            l, t, r, b = self.d.textbbox((x, top), w, font=f, anchor="ls")
            self.words.append({"text": w, "x": l / self.k, "y": t / self.k, "w": (r - l) / self.k, "h": (b - t) / self.k})
            x += f.getlength(w) + space
        return x / self.k

    def para(self, x_pt, y_pt, width_pt, n_sent, size_pt, lead=1.35, path=SERIF):
        f = ImageFont.truetype(path, round(size_pt * self.k))
        words = " ".join(sentence(int(rng.integers(8, 16))) for _ in range(n_sent)).split(" ")
        y, line = y_pt, []
        for w in words + [None]:
            trial = " ".join(line + [w]) if w else None
            if w is None or f.getlength(trial) / self.k > width_pt:
                if line:
                    self.text(x_pt, y, " ".join(line), size_pt, path)
                    y += size_pt * lead
                line = [w] if w else []
            else:
                line.append(w)
        return y


def scanify(img, rotate=0, skew=0.0):
    """Rotate content (degrees counter-clockwise, PIL's sense), blur, paper tone, noise."""
    if skew:
        img = img.rotate(skew, resample=Image.BICUBIC, fillcolor=255)
    if rotate:
        img = img.rotate(rotate, expand=True)
    img = img.filter(ImageFilter.GaussianBlur(0.5))
    a = np.asarray(img, float)
    a = 30 + a * (240 - 30) / 255 + rng.normal(0, 4, a.shape)
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def turn(words, deg, w_pt, h_pt):
    """Truth boxes after rotating the content `deg` (PIL ccw sense) about the
    sheet centre (w_pt x h_pt is the sheet BEFORE rotation; 90/270 expand)."""
    out = []
    for wd in words:
        cs = [(wd["x"], wd["y"]), (wd["x"] + wd["w"], wd["y"]), (wd["x"] + wd["w"], wd["y"] + wd["h"]), (wd["x"], wd["y"] + wd["h"])]
        if deg == 90:      # ccw: (x, y) -> (y, W - x)
            pts = [(y, w_pt - x) for x, y in cs]
        elif deg == 270:   # cw: (x, y) -> (H - y, x)
            pts = [(h_pt - y, x) for x, y in cs]
        elif deg == 180:
            pts = [(w_pt - x, h_pt - y) for x, y in cs]
        else:              # small skew about the centre, PIL rotates ccw on screen
            a = math.radians(deg)
            cx, cy = w_pt / 2, h_pt / 2
            pts = [(cx + (x - cx) * math.cos(a) + (y - cy) * math.sin(a), cy - (x - cx) * math.sin(a) + (y - cy) * math.cos(a)) for x, y in cs]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        out.append({**wd, "x": min(xs), "y": min(ys), "w": max(xs) - min(xs), "h": max(ys) - min(ys)})
    return out


def letter(dpi, sents=10, size=11):
    s = Sheet(dpi)
    s.text(72, 90, "Harborview Rehabilitation Center", 18, BOLD)
    s.text(72, 118, f"Progress note for {NAMES[0]}", 12, SANS)
    s.para(72, 150, 468, sents, size)
    return s


def jpeg(img, q=72):
    b = io.BytesIO()
    img.save(b, "JPEG", quality=q)
    b.seek(0)
    return ImageReader(b)


def suite(out):
    dpi = 200
    pages = []  # (image, truth words, page w, page h, rotate, vector fn, kind)
    s = letter(dpi)
    pages.append((scanify(s.img), s.words, W_PT, H_PT, 0, None, "plain"))
    # content turned 90 cw on a portrait page: the sheet was a landscape page
    s = Sheet(dpi, H_PT, W_PT)
    s.text(72, 80, "Landscape medication administration record", 16, BOLD)
    s.para(72, 110, 640, 7, 12)
    pages.append((scanify(s.img, rotate=270), turn(s.words, 270, H_PT, W_PT), W_PT, H_PT, 0, None, "rot90"))
    s = letter(dpi, 8)
    pages.append((scanify(s.img, rotate=180), turn(s.words, 180, W_PT, H_PT), W_PT, H_PT, 0, None, "rot180"))
    s = letter(dpi, 8)
    pages.append((scanify(s.img, skew=2), turn(s.words, 2, W_PT, H_PT), W_PT, H_PT, 0, None, "skew2"))
    s = Sheet(dpi)
    s.text(72, 80, "Interdisciplinary Care Conference", 16, BOLD)
    s.para(72, 115, 220, 8, 10)
    s.para(320, 115, 220, 8, 10)
    pages.append((scanify(s.img), s.words, W_PT, H_PT, 0, None, "twocol"))
    s = Sheet(dpi)
    s.text(72, 70, "Terms and conditions", 12, BOLD)
    s.para(72, 90, 468, 26, 7, lead=1.25, path=SANS)
    pages.append((scanify(s.img), s.words, W_PT, H_PT, 0, None, "small"))
    s = Sheet(dpi)
    s.text(72, 80, "Weekly weights", 16, BOLD)
    cols = [72, 200, 300, 400]
    for c, hd in zip(cols, ["Date", "Weight", "Change", "Initials"]):
        s.text(c + 6, 120, hd, 11, BOLD)
    for r in range(14):
        y = 145 + r * 22
        vals = [f"10/{r + 1:02d}/2026", f"{150 + r * 0.4:.1f}", f"{(r % 5) * 0.2 - 0.4:+.1f}", ["JR", "MK", "AL"][r % 3]]
        for c, v in zip(cols, vals):
            s.text(c + 6, y, v, 11, SANS)
    for i in range(16):
        y = (103 + i * 22) * s.k
        s.d.line([(72 * s.k, y), (500 * s.k, y)], fill=0, width=2)
    for c in cols + [500]:
        s.d.line([(c * s.k, 103 * s.k), (c * s.k, 433 * s.k)], fill=0, width=2)
    pages.append((scanify(s.img), s.words, W_PT, H_PT, 0, None, "table"))
    # mixed: the scan sits below a vector letterhead (real text, not OCR'd)
    s = Sheet(dpi)
    s.para(72, 180, 468, 8, 11)
    img = scanify(s.img)

    def head(c):
        c.setFont("Helvetica-Bold", 20)
        c.drawString(72, H_PT - 70, "Vector Letterhead Inc.")
        c.setFont("Helvetica", 10)
        c.drawString(72, H_PT - 88, "100 Main Street, Springfield")
    pages.append((img, s.words, W_PT, H_PT, 0, head, "mixed"))
    # /Rotate 90: stored landscape-content-sideways so it shows upright when viewed
    s = Sheet(dpi, H_PT, W_PT)
    s.text(72, 80, "Rotated page attribute", 16, BOLD)
    s.para(72, 110, 640, 6, 12)
    # viewer turns the stored page 90 cw, so store the content turned 90 ccw
    # (app units are the page as displayed with its /Rotate, so the truth is the upright sheet's)
    pages.append((scanify(s.img, rotate=90), s.words, W_PT, H_PT, 90, None, "rotate-attr"))

    def vec(c):
        c.setFont("Helvetica", 12)
        c.drawString(72, H_PT - 100, "This page is vector text only and needs no OCR.")
    pages.append((None, [], W_PT, H_PT, 0, vec, "vector"))

    path = os.path.join(out, "ocr_suite.pdf")
    c = canvas.Canvas(path, pagesize=(W_PT, H_PT))
    c.setTitle("OCR suite")
    truth = []
    for img, words, w, h, rot, vecfn, kind in pages:
        c.setPageSize((w, h))
        if img is not None:
            c.drawImage(jpeg(img), 0, 0, w, h)
        if vecfn:
            vecfn(c)
        c.showPage()
        truth.append({"kind": kind, "words": [{k: (round(v, 2) if isinstance(v, float) else v) for k, v in wd.items()} for wd in words]})
    c.save()
    # /Rotate set afterwards: reportlab's own page rotation also swaps the media box
    import pikepdf
    with pikepdf.open(path, allow_overwriting_input=True) as pdf:
        for pg, (_, _, _, _, rot, _, _) in zip(pdf.pages, pages):
            if rot:
                pg.obj.Rotate = rot
        pdf.save(path)
    with open(os.path.join(out, "ocr_suite_truth.json"), "w") as f:
        json.dump(truth, f, ensure_ascii=False, indent=0)
    print(path, len(pages), "pages")


def bench(path, n, skew=0.0):
    c = canvas.Canvas(path, pagesize=(W_PT, H_PT))
    for i in range(n):
        s = letter(300, sents=16, size=10)
        c.drawImage(jpeg(scanify(s.img, skew=skew), 60), 0, 0, W_PT, H_PT)
        c.showPage()
    c.save()
    print(path, n, "pages")


if __name__ == "__main__":
    if sys.argv[1] == "suite":
        suite(sys.argv[2])
    else:
        bench(sys.argv[2], int(sys.argv[3]), float(sys.argv[4]) if len(sys.argv) > 4 else 0.0)
