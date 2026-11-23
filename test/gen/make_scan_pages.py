"""Scan-like page pictures for the perf fixtures (make_scans.mjs): dense letter pages at 300 dpi.
Of every four: two gray JPEGs, one 200 dpi colour JPEG, one 1-bit page (CCITT G4, raw strip).
make_scan_pages.py OUT_DIR N -> p<i>.jpg / p<i>.g4 (2550 x 3300)"""
import io, sys
sys.dont_write_bytecode = True
sys.path.insert(0, __file__.rsplit("/", 1)[0])
from make_ocr_scans import letter, scanify
from PIL import Image
out, n = sys.argv[1], int(sys.argv[2])
for i in range(n):
    if i % 4 == 2:
        img = letter(300, sents=16, size=10).img.point(lambda v: 255 if v > 150 else 0).convert("1")
        buf = io.BytesIO()
        img.save(buf, "TIFF", compression="group4", tiffinfo={278: img.height})
        t = Image.open(buf)
        off, size = t.tag_v2[273], t.tag_v2[279]
        assert len(off) == 1 and t.tag_v2[262] in (0, 1)
        open(f"{out}/p{i}.g4", "wb").write(buf.getvalue()[off[0]:off[0] + size[0]])
        continue
    color = i % 4 == 3
    img = scanify(letter(200 if color else 300, sents=16, size=10).img)
    if color:
        img = Image.merge("RGB", (img, img.point(lambda v: max(0, v - 4)), img.point(lambda v: max(0, v - 14))))
    img.save(f"{out}/p{i}.jpg", quality=40)
