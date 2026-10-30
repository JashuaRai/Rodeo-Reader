#!/bin/bash
# Regenerate every fixture in test/fixtures. Needs the venv (see README in fixtures).
set -euo pipefail
cd "$(dirname "$0")/.."
PY=.venv/bin/python
[ -x "$PY" ] || { python3 -m venv .venv && .venv/bin/pip install -q Pillow reportlab numpy python-docx python-pptx pikepdf pdfplumber; }
OUT=fixtures
mkdir -p "$OUT"
$PY gen/make_docs.py "$OUT"
soffice --headless --convert-to pdf --outdir "$OUT" "$OUT/word_letter.docx" >/dev/null 2>&1
$PY gen/make_images.py "$OUT"
$PY gen/make_scans.py "$OUT"   # depends on word_letter.pdf + invoice.pdf

for f in "$OUT"/*.pdf; do
  qpdf --check "$f" >/dev/null && echo "ok  $(qpdf --show-npages "$f")p  $f"
done
n=$(gs -q -sDEVICE=txtwrite -o - "$OUT/scanned.pdf" | tr -d '[:space:]' | wc -c)
[ "$n" -eq 0 ] && echo "ok  scanned.pdf has no text layer" || { echo "FAIL scanned.pdf has text"; exit 1; }
ocr=$(gs -q -sDEVICE=txtwrite -o - "$OUT/scanned_ocr.pdf")
[[ "$ocr" == *Whitfield* ]] && echo "ok  scanned_ocr.pdf has OCR text" || { echo "FAIL scanned_ocr.pdf missing OCR text"; exit 1; }
$PY gen/locate.py "$OUT"
