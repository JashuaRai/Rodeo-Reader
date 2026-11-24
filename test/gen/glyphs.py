# Where every glyph of a PDF is, read off its content with the fonts' own widths (pdfminer):
# per page [[text, x, baseline from the page's top], ...], spaces left out.
# Run: test/.venv/bin/python -I test/gen/glyphs.py <file.pdf>
import json
import sys
from pdfminer.high_level import extract_pages
from pdfminer.layout import LTChar, LTContainer, LAParams

def chars(o):
    if isinstance(o, LTChar):
        yield o
    elif isinstance(o, LTContainer):
        for c in o:
            yield from chars(c)

print(json.dumps([[[c.get_text(), round(c.matrix[4], 4), round(p.height - c.matrix[5], 4)] for c in chars(p) if c.get_text().strip()]
                  for p in extract_pages(sys.argv[1], laparams=None)]))
