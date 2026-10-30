"""Fake-scan page 1 of word_letter.pdf and invoice.pdf -> scanned.pdf (image-only),
scanned_page.jpg, scanned_ocr.pdf (tesseract invisible text layer). Usage: make_scans.py OUT_DIR"""
import sys, os, subprocess, tempfile
import numpy as np
from PIL import Image, ImageFilter
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import letter
from reportlab import rl_config
rl_config.useA85 = 0  # raw DCT stream, like a real scanner PDF

OUT = sys.argv[1]
DPI = 200
rng = np.random.default_rng(7)


def run(*cmd):
    subprocess.run(cmd, check=True, capture_output=True)


def scanify(img, angle):
    img = img.convert("RGB").rotate(angle, resample=Image.BICUBIC, fillcolor=(255, 255, 255))
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    a = np.asarray(img, float) / 255
    h, w = a.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    # uneven illumination: brighter top-left, darker toward bottom-right edge
    light = 1.0 - 0.07 * (xx / w) - 0.05 * (yy / h) - 0.04 * ((xx / w - 0.5) ** 2 + (yy / h - 0.5) ** 2)
    paper = np.array([250, 246, 232], float)  # cream
    ink = np.array([28, 26, 30], float)
    out = ink + a * (paper - ink)  # white -> cream, black -> lifted ink, colors keep hue
    out = out * light[..., None]
    out += rng.normal(0, 4.0, (h, w))[..., None]
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


def main():
    tmp = tempfile.mkdtemp()
    jpgs = []
    for i, (src, angle) in enumerate([("word_letter.pdf", 0.4), ("invoice.pdf", -0.35)]):
        png = os.path.join(tmp, f"p{i}.png")
        run("gs", "-q", "-sDEVICE=png16m", f"-r{DPI}", "-dFirstPage=1", "-dLastPage=1",
            "-o", png, os.path.join(OUT, src))
        jpg = os.path.join(tmp, f"scan{i + 1}.jpg")
        scanify(Image.open(png), angle).save(jpg, quality=70, dpi=(DPI, DPI))
        jpgs.append(jpg)

    # image-only PDF; reportlab embeds the JPEG bytes as-is (DCTDecode)
    c = canvas.Canvas(os.path.join(OUT, "scanned.pdf"), pagesize=letter)
    c.setTitle("Scanned documents")
    for j in jpgs:
        c.drawImage(j, 0, 0, *letter); c.showPage()
    c.save()
    with open(jpgs[0], "rb") as f, open(os.path.join(OUT, "scanned_page.jpg"), "wb") as g:
        g.write(f.read())

    # OCR: tesseract per page, then merge
    parts = []
    for j in jpgs:
        base = j[:-4] + "_ocr"
        run("tesseract", j, base, "--dpi", str(DPI), "pdf")
        parts.append(base + ".pdf")
    run("qpdf", "--empty", "--pages", *parts, "--", os.path.join(OUT, "scanned_ocr.pdf"))


if __name__ == "__main__":
    main()
