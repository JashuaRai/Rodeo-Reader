"""Whole-word, case-insensitive count of a word per page through pdfium's text
extraction (pdftotext-style). Prints totals only. Usage: search_count.py file.pdf word"""
import sys, re, json, unicodedata
import pypdfium2 as pdfium
path, word = sys.argv[1], sys.argv[2]
pdf = pdfium.PdfDocument(path)
rx = re.compile(r'(?<![\w])' + re.escape(word) + r'(?![\w])', re.I)
per = []
for i in range(len(pdf)):
    tp = pdf[i].get_textpage()
    s = unicodedata.normalize('NFKC', tp.get_text_range())
    n = len(rx.findall(s))
    if n: per.append([i, n])
print(json.dumps({'total': sum(n for _, n in per), 'pages': len(per)}))
json.dump(per, open(sys.argv[3], 'w')) if len(sys.argv) > 3 else None
