"""Pages for Find's selection tests (p183), from the round-8 review (reportlab).
Usage: test/.venv/bin/python test/gen/make_search_selection.py

1  `token prior page`
2  `token token token` on one PDF line
3  `token following page`
4  /Rotate 90: a paragraph whose first two lines wrap `complete | and the patient`
5, 6  blank (the tests add text objects and an OCR stub there)
Writes test/fixtures/search_selection.pdf.
"""
from pathlib import Path
from reportlab.pdfgen import canvas

root = Path(__file__).resolve().parent.parent / 'fixtures'
c = canvas.Canvas(str(root / 'search_selection.pdf'), pagesize=(612, 792), invariant=1)
for text in ('token prior page', 'token token token', 'token following page'):
    c.setFont('Helvetica', 12)
    c.drawString(72, 700, text)
    c.showPage()
# reportlab swaps the page size for a quarter turn: the box comes out 612 x 792
c.setPageSize((792, 612))
c.setPageRotation(90)
c.setFont('Helvetica', 11)
for i, line in enumerate(['Medication reconciliation is complete', 'and the patient has signed the list.',
                          'Home services will visit Friday', 'to review use of the walker.',
                          'Contact the nurse with concerns', 'about any new dizziness.']):
    c.drawString(70, 720 - 15 * i, line)
c.showPage()
c.setPageRotation(0)
c.setPageSize((612, 792))
c.showPage()
c.showPage()
c.save()
print('wrote', root / 'search_selection.pdf')
