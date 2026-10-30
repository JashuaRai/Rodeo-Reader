"""Generate document fixtures: word_letter.docx, clean_mixed.pdf, invoice.pdf,
notes.txt, memo.rtf, slides.pptx. Usage: make_docs.py OUT_DIR"""
import sys, os
from docx import Document
from docx.shared import Pt, RGBColor, Inches
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_JUSTIFY

OUT = sys.argv[1]
LO_FONTS = "/Applications/LibreOffice.app/Contents/Resources/fonts/truetype"
W, H = letter


# ---------------------------------------------------------------- word letter
def set_font(run, name, size=None, bold=None, italic=None, color=None):
    run.font.name = name
    run._element.rPr.rFonts.set(qn("w:eastAsia"), name)
    if size: run.font.size = Pt(size)
    if bold is not None: run.bold = bold
    if italic is not None: run.italic = italic
    if color: run.font.color.rgb = color


def word_letter():
    d = Document()
    st = d.styles["Normal"]
    st.font.name = "Calibri"
    st.font.size = Pt(11)
    st.element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")
    st.paragraph_format.space_after = Pt(8)
    st.paragraph_format.line_spacing = 1.08
    for s in d.sections:
        s.left_margin = s.right_margin = Inches(1)
        s.top_margin = s.bottom_margin = Inches(1)
        s.page_width, s.page_height = Inches(8.5), Inches(11)

    def para(text, **kw):
        p = d.add_paragraph()
        set_font(p.add_run(text), kw.pop("font", "Calibri"), **kw)
        return p

    h = d.add_paragraph()
    set_font(h.add_run("Harborview Logistics Group"), "Cambria", 20, bold=True,
             color=RGBColor(0x1F, 0x3A, 0x5F))
    para("1450 Commerce Parkway, Suite 300\nBaltimore, MD 21230\n(410) 555-0182")
    para("October 14, 2026")
    para("Ms. Eleanor Whitfield\nDirector of Procurement\nMarston Medical Supply, Inc.\n"
         "882 Riverside Drive\nRichmond, VA 23219")
    para("Re: Renewal of Freight Services Agreement No. HLG-2024-0417", bold=True)
    para("Dear Ms. Whitfield,")
    para("Thank you for your continued partnership over the past two years. As your current "
         "Freight Services Agreement approaches its expiration on December 31, 2026, we are "
         "pleased to present the renewal terms for the 2027 calendar year. Our team has reviewed "
         "your shipment history, which included 1,284 consignments across the Mid-Atlantic "
         "region, and we have structured the proposal below to reflect your actual volume.")
    para("Under the renewed agreement, standard less-than-truckload rates will decrease by "
         "3.5 percent, and expedited next-day service to hospital receiving docks will be "
         "available at a flat surcharge of $42.00 per consignment. Fuel surcharges will continue "
         "to track the weekly national diesel index published by the Energy Information "
         "Administration, capped at 18 percent of the base rate.")
    para("Please note that all pricing remains valid only through November 30, 2026.", italic=True)
    para("Our dedicated account manager, Marcus Delgado, will remain your primary point of contact.",
         color=RGBColor(0x1F, 0x3A, 0x7F))
    para("The table below summarizes the proposed annual pricing by service tier:")

    rows = [("Service Tier", "Est. Volume", "Annual Cost"),
            ("Standard LTL", "960 shipments", "$118,400.00"),
            ("Expedited Next-Day", "210 shipments", "$46,830.00"),
            ("Temperature Controlled", "114 shipments", "$31,215.00")]
    t = d.add_table(rows=4, cols=3)
    t.style = "Table Grid"
    for r, row in enumerate(rows):
        for c, val in enumerate(row):
            cell = t.cell(r, c)
            cell.text = ""
            run = cell.paragraphs[0].add_run(val)
            set_font(run, "Calibri", 11, bold=(r == 0))
            if c == 2 and r > 0:
                cell.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT

    para("")
    long = [
        "In addition to the pricing changes, the renewal introduces several operational "
        "improvements. Beginning in January, every consignment will include real-time GPS "
        "tracking accessible through our customer portal, and proof-of-delivery documents "
        "will be uploaded within two hours of drop-off. We have also added a second "
        "cross-dock facility in Fredericksburg, which should shorten average transit times "
        "to your Richmond and Norfolk warehouses by roughly half a day.",
        "We understand that hospital supply chains cannot tolerate delays. For that reason, "
        "the renewed agreement includes a service-level guarantee: if more than two percent "
        "of expedited consignments in any calendar month arrive after the committed delivery "
        "window, Harborview will credit 15 percent of that month's expedited charges to your "
        "account. Credits will appear automatically on the following month's invoice.",
        "Insurance coverage remains at $250,000 per load for general cargo and $500,000 per "
        "load for temperature-controlled pharmaceutical shipments. Certificates of insurance "
        "naming Marston Medical Supply as an additional insured party will be issued within "
        "five business days of signing.",
        "To proceed, please sign and return the enclosed renewal addendum by November 30, "
        "2026. If you would like to discuss volume commitments, payment terms, or any of the "
        "service changes described above, I would be glad to arrange a call at your "
        "convenience. You can reach me directly at (410) 555-0147 or by email at "
        "jrai@harborviewlogistics.com.",
        "We value the trust Marston Medical Supply has placed in Harborview, and we look "
        "forward to supporting your operations through 2027 and beyond.",
    ]
    for t_ in long:
        para(t_)
    para("Sincerely,")
    para("\n\n")
    para("Jashua Rai\nVice President, Client Services\nHarborview Logistics Group")
    para("Enclosure: Renewal Addendum (3 pages)\ncc: Marcus Delgado, Account Manager")
    d.save(os.path.join(OUT, "word_letter.docx"))


# ---------------------------------------------------------------- clean mixed
def clean_mixed():
    pdfmetrics.registerFont(TTFont("LiberationSerif", f"{LO_FONTS}/LiberationSerif-Regular.ttf"))
    pdfmetrics.registerFont(TTFont("DejaVuSans", f"{LO_FONTS}/DejaVuSans.ttf"))
    c = canvas.Canvas(os.path.join(OUT, "clean_mixed.pdf"), pagesize=letter)
    c.setTitle("Quarterly Operations Summary")
    M = 72

    def lines(font, size, leading, x, y, text_lines, color=(0, 0, 0)):
        t = c.beginText(x, y)
        t.setFont(font, size, leading)
        t.setFillColorRGB(*color)
        for ln in text_lines:
            t.textLine(ln)
        c.drawText(t)

    # vector logo near top-left
    c.setFillColorRGB(0.12, 0.30, 0.60); c.circle(M + 18, H - 60, 18, stroke=0, fill=1)
    c.setFillColorRGB(0.95, 0.60, 0.10); c.circle(M + 36, H - 52, 11, stroke=0, fill=1)
    c.setStrokeColorRGB(1, 1, 1); c.setLineWidth(2.5)
    p = c.beginPath(); p.moveTo(M + 6, H - 66); p.curveTo(M + 14, H - 50, M + 24, H - 74, M + 32, H - 58)
    c.drawPath(p, stroke=1, fill=0)
    lines("Helvetica-Bold", 18, 22, M + 60, H - 66, ["Northwind Analytics, LLC"])
    lines("Helvetica", 9, 11, M + 60, H - 80, ["2200 Larkspur Avenue, Denver, CO 80205"], (0.3, 0.3, 0.3))

    lines("Helvetica-Bold", 14, 18, M, H - 120, ["Quarterly Operations Summary - Q3 2026"])
    lines("Helvetica", 11, 14, M, H - 145, [
        "This report summarizes operating results for the quarter ended September 30, 2026.",
        "Revenue grew to $4,872,350, an increase of 11.2 percent over the prior quarter, while",
        "operating expenses held steady at $3,106,900. Headcount rose from 142 to 151 employees.",
    ])
    lines("Times-Roman", 12, 15, M, H - 200, [
        "Customer retention remained strong at 94 percent. The Midwest region led new bookings",
        "with 38 signed contracts, followed by the Southeast with 27. Average contract value",
        "increased to $61,400, reflecting a shift toward multi-year analytics engagements.",
    ])
    lines("Courier", 10, 12, M, H - 255, [
        "ACCT-REF: NWA-Q3-2026-0091   BATCH: 7741-C",
        "Ledger close: 10/06/2026 17:42 MT   Reviewer: K. Okafor",
    ])
    lines("LiberationSerif", 12, 15, M, H - 295, [
        "Embedded font paragraph: The board approved a capital budget of $1,250,000 for the",
        "Aurora data center expansion, with construction scheduled to begin in March 2027.",
    ])
    lines("DejaVuSans", 10, 13, M, H - 335, [
        "DejaVu Sans line: Résumé review for Zoë Müller completed on 10/09/2026 — approved.",
    ])

    # white on dark blue
    c.setFillColorRGB(0.07, 0.16, 0.38); c.rect(M, H - 395, W - 2 * M, 36, stroke=0, fill=1)
    lines("Helvetica-Bold", 13, 16, M + 12, H - 382, ["NOTICE: Annual audit fieldwork begins November 3, 2026."], (1, 1, 1))
    # black on light yellow
    c.setFillColorRGB(1.0, 0.97, 0.70); c.rect(M, H - 445, W - 2 * M, 36, stroke=0, fill=1)
    lines("Helvetica", 11, 14, M + 12, H - 432, ["Reminder: submit expense reports for Q3 travel by October 24, 2026."])
    # red line
    lines("Helvetica-Bold", 12, 14, M, H - 475, ["OVERDUE: Invoice #INV-20931 from Calder Freight ($8,214.60) is 45 days past due."], (0.8, 0.05, 0.05))

    # ruled table
    rows = [("Region", "Contracts", "Revenue", "Margin"),
            ("Midwest", "38", "$1,702,100", "31.4%"),
            ("Southeast", "27", "$1,188,450", "28.9%"),
            ("Northeast", "19", "$1,041,800", "26.2%"),
            ("West", "16", "$940,000", "24.7%")]
    colx = [M, M + 140, M + 240, M + 370, W - M]
    top, rh = H - 505, 22
    c.setStrokeColorRGB(0, 0, 0); c.setLineWidth(0.75)
    for i in range(len(rows) + 1):
        c.line(colx[0], top - i * rh, colx[-1], top - i * rh)
    for x in colx:
        c.line(x, top, x, top - len(rows) * rh)
    for r, row in enumerate(rows):
        for j, val in enumerate(row):
            c.setFont("Helvetica-Bold" if r == 0 else "Helvetica", 10)
            c.setFillColorRGB(0, 0, 0)
            c.drawString(colx[j] + 6, top - r * rh - 15, val)

    lines("Helvetica-Oblique", 9, 11, M, 60, ["Northwind Analytics - Confidential - Page 1 of 2"], (0.4, 0.4, 0.4))
    c.showPage()

    # page 2: justified, tight, loose
    lines("Helvetica-Bold", 14, 18, M, H - 80, ["Outlook and Risk Factors"])
    jst = ParagraphStyle("j", fontName="Times-Roman", fontSize=11.5, leading=15, alignment=TA_JUSTIFY)
    jtext = ("Management expects fourth-quarter revenue between $5.0 million and $5.3 million, "
             "driven primarily by renewals in the healthcare and logistics verticals. The pipeline "
             "currently includes 64 qualified opportunities with a combined estimated value of "
             "$9.8 million. Several large proposals, including a statewide Medicaid analytics bid in "
             "Colorado, remain under evaluation and could shift by one or two quarters. Wage "
             "inflation for senior data engineers continues to pressure margins, and the company has "
             "responded by expanding its apprenticeship program in Albuquerque and renegotiating "
             "cloud hosting commitments, which are expected to save approximately $310,000 annually.")
    pj = Paragraph(jtext, jst)
    _, ph = pj.wrap(W - 2 * M, 400)
    pj.drawOn(c, M, H - 100 - ph)
    y = H - 100 - ph - 30

    lines("Helvetica-Bold", 11, 14, M, y, ["Tight leading (1.0x):"]); y -= 18
    tight = ["Contract renewals are concentrated in the first two weeks of December, so",
             "collections staff will extend hours. Accounts above $50,000 require sign-off",
             "from the controller before any payment plan is offered to the customer."]
    lines("Helvetica", 11, 11, M, y, tight); y -= 11 * len(tight) + 24

    lines("Helvetica-Bold", 11, 14, M, y, ["Loose leading (1.8x):"]); y -= 18
    loose = ["The facilities team will relocate the Denver staff to the fourth floor during",
             "the week of January 12, 2027. Desk assignments will be emailed by Friday,",
             "January 2, and parking permits will be reissued at no cost to employees."]
    lines("Times-Roman", 11, 19.8, M, y, loose); y -= 19.8 * len(loose) + 24

    lines("Courier", 10, 12, M, y, ["Prepared by: Finance & Planning, ext. 4410"])
    lines("Helvetica-Oblique", 9, 11, M, 60, ["Northwind Analytics - Confidential - Page 2 of 2"], (0.4, 0.4, 0.4))
    c.showPage()
    c.save()


# ---------------------------------------------------------------- invoice
def invoice(fname="invoice.pdf", rotated=False):
    # rotated: landscape MediaBox + /Rotate 90, content drawn with a CTM so the
    # page displays upright as portrait (like a sideways-scanned/landscape-authored page).
    c = canvas.Canvas(os.path.join(OUT, fname), pagesize=letter)  # reportlab swaps MediaBox itself when rotated
    if rotated:
        c.setPageRotation(90)
        c.transform(0, 1, -1, 0, H, 0)  # portrait (x',y') -> user (H - y', x')
    c.setTitle("Invoice INV-2026-1047")
    M = 54
    c.setFillColorRGB(0.10, 0.25, 0.45)
    c.setFont("Helvetica-Bold", 26); c.drawString(M, H - 80, "INVOICE")
    c.setFillColorRGB(0, 0, 0)
    c.setFont("Helvetica-Bold", 12); c.drawRightString(W - M, H - 62, "Brightline Facility Services")
    c.setFont("Helvetica", 9.5)
    for i, ln in enumerate(["480 Market Street, Floor 6", "San Francisco, CA 94104",
                            "billing@brightlinefs.com  |  (415) 555-0119"]):
        c.drawRightString(W - M, H - 76 - i * 12, ln)

    c.setFont("Helvetica", 10)
    meta = [("Invoice #:", "INV-2026-1047"), ("Invoice Date:", "October 15, 2026"),
            ("Due Date:", "November 14, 2026"), ("PO Number:", "PO-88213")]
    for i, (k, v) in enumerate(meta):
        c.setFont("Helvetica-Bold", 10); c.drawString(M, H - 130 - i * 14, k)
        c.setFont("Helvetica", 10); c.drawString(M + 80, H - 130 - i * 14, v)

    c.setFont("Helvetica-Bold", 10); c.drawString(330, H - 130, "BILL TO")
    c.setFont("Helvetica", 10)
    for i, ln in enumerate(["Dr. Priya Raman", "Oakridge Pediatric Associates",
                            "1720 Willow Creek Road, Suite B", "Sacramento, CA 95825"]):
        c.drawString(330, H - 144 - i * 14, ln)

    cols = [M, M + 280, M + 340, M + 420, W - M]  # desc | qty | rate | amount
    top = H - 220
    c.setFillColorRGB(0.10, 0.25, 0.45); c.rect(M, top - 20, W - 2 * M, 20, stroke=0, fill=1)
    c.setFillColorRGB(1, 1, 1); c.setFont("Helvetica-Bold", 10)
    c.drawString(M + 6, top - 14, "Description")
    c.drawRightString(cols[2] - 6, top - 14, "Qty")
    c.drawRightString(cols[3] - 6, top - 14, "Unit Price")
    c.drawRightString(cols[4] - 6, top - 14, "Amount")
    items = [("Janitorial services - September 2026", 1, 3850.00),
             ("Carpet deep cleaning (exam rooms)", 12, 85.00),
             ("Window washing, exterior - 2 floors", 1, 640.00),
             ("Biohazard waste pickup", 4, 125.50),
             ("HVAC filter replacement (MERV-13)", 18, 22.75),
             ("After-hours emergency call, 09/21", 1, 295.00)]
    c.setFillColorRGB(0, 0, 0); c.setFont("Helvetica", 10)
    y = top - 20
    sub = 0
    for i, (d_, q, r) in enumerate(items):
        amt = q * r; sub += amt
        if i % 2:
            c.setFillColorRGB(0.94, 0.95, 0.97); c.rect(M, y - 20, W - 2 * M, 20, stroke=0, fill=1)
            c.setFillColorRGB(0, 0, 0)
        c.drawString(M + 6, y - 14, d_)
        c.drawRightString(cols[2] - 6, y - 14, str(q))
        c.drawRightString(cols[3] - 6, y - 14, f"${r:,.2f}")
        c.drawRightString(cols[4] - 6, y - 14, f"${amt:,.2f}")
        y -= 20
    c.setStrokeColorRGB(0.6, 0.6, 0.6); c.line(M, y, W - M, y)
    tax = round(sub * 0.0875, 2)
    total = sub + tax
    y -= 22
    for k, v, bold in [("Subtotal", sub, False), ("Sales Tax (8.75%)", tax, False), ("Total Due", total, True)]:
        c.setFont("Helvetica-Bold" if bold else "Helvetica", 12 if bold else 10)
        c.drawRightString(cols[3] - 6, y, k)
        c.drawRightString(cols[4] - 6, y, f"${v:,.2f}")
        y -= 18
    print(f"invoice: subtotal={sub:.2f} tax={tax:.2f} total={total:.2f}")

    c.setFont("Helvetica-Bold", 10); c.drawString(M, 200, "Payment Terms")
    c.setFont("Helvetica", 10)
    for i, ln in enumerate(["Net 30. Please make checks payable to Brightline Facility Services.",
                            "ACH: First Pacific Bank, Routing 121000358, Account ending 4471.",
                            "A 1.5% monthly late fee applies to balances unpaid after the due date."]):
        c.drawString(M, 186 - i * 13, ln)
    c.setFont("Helvetica", 11)
    c.drawString(M, 96, "Signature: ______________________________")
    c.drawString(360, 96, "Date: ________________")
    c.setFont("Helvetica-Oblique", 9); c.setFillColorRGB(0.4, 0.4, 0.4)
    c.drawCentredString(W / 2, 50, "Thank you for your business!")
    c.showPage(); c.save()


# ---------------------------------------------------------------- text / rtf / pptx
def small_docs():
    with open(os.path.join(OUT, "notes.txt"), "w") as f:
        f.write("Meeting Notes - Facilities Budget Review\n"
                "Date: October 16, 2026\n"
                "Attendees: Eleanor Whitfield, Marcus Delgado, Priya Raman, Jashua Rai\n\n"
                "1. Q4 janitorial contract renewal approved at $3,850.00 per month.\n"
                "2. HVAC filter upgrade to MERV-13 across all three clinics; est. cost $1,240.\n"
                "3. Marcus to obtain two additional quotes for exterior window washing\n"
                "   before November 7.\n"
                "4. Next review scheduled for Thursday, November 20, 2026 at 2:00 PM.\n\n"
                "Action items are tracked in the shared Facilities sheet.\n")
    rtf = (r"{\rtf1\ansi\deff0{\fonttbl{\f0\froman Times New Roman;}{\f1\fswiss Helvetica;}}"
           r"{\colortbl;\red31\green58\blue127;}"
           "\n" r"\f1\fs32\b\cf1 MEMORANDUM\b0\cf0\fs24\par" "\n"
           r"\par\b To:\b0  All Clinic Managers\par" "\n"
           r"\b From:\b0  Priya Raman, Operations\par" "\n"
           r"\b Date:\b0  October 17, 2026\par" "\n"
           r"\b Subject:\b0  Holiday Schedule and Supply Orders\par\par" "\n"
           r"\f0 All clinics will close at 3:00 PM on Wednesday, November 25, and remain closed "
           r"Thursday, November 26. Supply orders for December must be submitted by "
           r"\b November 18\b0  to guarantee delivery. Orders above \i $2,500\i0  require "
           r"approval from the regional director.\par\par" "\n"
           r"Please share this memo with your front-desk staff.\par}" "\n")
    with open(os.path.join(OUT, "memo.rtf"), "w") as f:
        f.write(rtf)

    from pptx import Presentation
    from pptx.util import Inches as PI, Pt as PP
    pr = Presentation()
    s = pr.slides.add_slide(pr.slide_layouts[0])
    s.shapes.title.text = "Q3 2026 Operations Review"
    s.placeholders[1].text = "Northwind Analytics, LLC\nOctober 21, 2026"
    s = pr.slides.add_slide(pr.slide_layouts[1])
    s.shapes.title.text = "Key Results"
    tf = s.placeholders[1].text_frame
    tf.text = "Revenue: $4,872,350 (+11.2% QoQ)"
    for t in ["Customer retention: 94%", "New contracts: 100 signed",
              "Headcount: 151 employees", "Q4 guidance: $5.0M - $5.3M"]:
        tf.add_paragraph().text = t
    pr.save(os.path.join(OUT, "slides.pptx"))


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    word_letter(); clean_mixed(); invoice(); invoice("rotated.pdf", rotated=True); small_docs()
