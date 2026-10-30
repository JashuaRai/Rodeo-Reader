"""Print bbox of target strings in fixture PDFs, in PDF points with bottom-left origin
(as displayed, i.e. after /Rotate). Usage: locate.py FIXTURES_DIR"""
import sys, os
import pdfplumber

TARGETS = {
    "word_letter.pdf": [(1, "Harborview Logistics Group"), (1, "Eleanor Whitfield"),
                        (1, "Re: Renewal of Freight Services Agreement No. HLG-2024-0417"),
                        (1, "$42.00"), (1, "Please note that all pricing remains valid only through November 30, 2026."),
                        (1, "Marcus Delgado, will remain"), (1, "$118,400.00"), (2, "Jashua Rai"),
                        (2, "$250,000")],
    "clean_mixed.pdf": [(1, "Northwind Analytics, LLC"), (1, "$4,872,350"), (1, "Customer retention"),
                        (1, "NWA-Q3-2026-0091"), (1, "$1,250,000"), (1, "Zoë Müller"),
                        (1, "NOTICE: Annual audit fieldwork begins November 3, 2026."),
                        (1, "Reminder: submit expense reports"), (1, "OVERDUE"), (1, "$1,188,450"),
                        (2, "statewide Medicaid analytics"), (2, "Albuquerque"),
                        (2, "collections staff will extend hours"), (2, "January 12, 2027")],
    "invoice.pdf": [(1, "INV-2026-1047"), (1, "Dr. Priya Raman"), (1, "$3,850.00"), (1, "$6,716.50"),
                    (1, "$587.69"), (1, "$7,304.19"), (1, "Signature:"), (1, "November 14, 2026")],
    "rotated.pdf": [(1, "INVOICE"), (1, "Dr. Priya Raman"), (1, "$7,304.19"), (1, "Signature:")],
    "scanned_ocr.pdf": [(1, "Whitfield"), (1, "Harborview"), (2, "Brightline"), (2, "Raman"), (2, "7,304.19")],
}


def main(d):
    for fn, items in TARGETS.items():
        with pdfplumber.open(os.path.join(d, fn)) as pdf:
            print(f"## {fn}")
            for pno, s in items:
                pg = pdf.pages[pno - 1]
                hits = pg.search(s, regex=False)
                if not hits:
                    print(f"  p{pno} NOT FOUND: {s!r}"); continue
                h = hits[0]
                ph = float(pg.height)
                font = pg.chars and next((c for c in pg.chars if c["top"] >= h["top"] - 1 and c["x0"] >= h["x0"] - 1), None)
                fname = f" font={font['fontname']} size={font['size']:.1f}" if font else ""
                print(f"  p{pno} {s!r}: x0={h['x0']:.1f} y0={ph - h['bottom']:.1f} "
                      f"x1={h['x1']:.1f} y1={ph - h['top']:.1f}{fname}")


if __name__ == "__main__":
    main(sys.argv[1])
