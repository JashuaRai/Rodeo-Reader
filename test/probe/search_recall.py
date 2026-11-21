"""Recall sample for search: 200 random three-word sequences from pdfium's own
reading order of each page (pdftotext-style), written to test/out (never
printed: the corpus is patient records). Usage: search_recall.py file.pdf out.json"""
import sys, json, random
import pypdfium2 as pdfium
path, out = sys.argv[1], sys.argv[2]
pdf = pdfium.PdfDocument(path)
pages = []
for i in range(len(pdf)):
    words = pdf[i].get_textpage().get_text_range().split()
    if len(words) >= 3: pages.append((i, words))
rnd = random.Random(20261121)
sample = []
for _ in range(200):
    i, words = rnd.choice(pages)
    k = rnd.randrange(len(words) - 2)
    sample.append([i, ' '.join(words[k:k + 3])])
json.dump(sample, open(out, 'w'))
print(json.dumps({'pages_with_text': len(pages), 'sampled': len(sample)}))
