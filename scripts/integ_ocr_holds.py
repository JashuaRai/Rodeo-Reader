#!/usr/bin/env python3
# integ: re-apply the page-hold seam to c-ocr's files after a re-merge of w1/c-ocr
# (see docs/INTEGRATION.md). Idempotent: does nothing when already applied.
# Run from the repo root: python3 scripts/integ_ocr_holds.py
import re, sys

def edit(path, fn):
    s = open(path).read()
    n = fn(s)
    if n != s:
        open(path, 'w').write(n)
        print('updated', path)

def ocrpage(s):
    # c-ocr's own on-screen set and cleanup(): pdfengine.js holds replace them
    s = re.sub(r"// pdf\.js keeps a page's decoded images until cleanup\(\); pages off screen let theirs go\n"
               r"export const onScreen = new Set\(\);\nexport function release\(page\) \{\n.*?\n\}\n", '', s, flags=re.S)
    s = re.sub(r"\n[ \t]*release\(page\);", '', s)
    if "const ol = await pp.getOperatorList();" in s:  # (pageWords, if c-ocr still has it)
        s = s.replace("const ol = await pp.getOperatorList();", "const ol = await withPage(pp, () => pp.getOperatorList());")
        s = re.sub(r"import \{ ([^}]*?) \} from '\./pdfengine\.js';", lambda m: m.group(0) if 'withPage' in m.group(1) else "import { %s, withPage } from './pdfengine.js';" % m.group(1), s, count=1)
    return s

def ocr(s):
    s = re.sub(r"import \{ renderRegion, OPS as pdfjsOps \} from '\.\./pdfengine\.js';",
               "import { renderRegion, OPS as pdfjsOps, withPage } from '../pdfengine.js';", s)
    s = re.sub(r"(import \{[^}]*?), onScreen, release(,[^}]*\} from '\.\./ocrpage\.js';)", r"\1\2", s)
    s = s.replace("""    const p = onePage(ctx, j, page, redo)
      .finally(() => release(page))
""", """    // (held while it is read, so its renders and operator list are decoded
    // once; released after, so a page range is freed page by page)
    const p = withPage(page.pdfPage, () => onePage(ctx, j, page, redo))
""")
    s = s.replace("ol = await page.pdfPage.getOperatorList(); // (the read just rendered it: cached)",
                  "ol = await withPage(page.pdfPage, () => page.pdfPage.getOperatorList()); // (during a read it is held: cached)")
    s = re.sub(r"\n[ \t]*release\(page\);", '', s)
    s = re.sub(r"\n[ \t]*ctx\.on\('view-(visible|hidden)', \(page\) => onScreen\.(add|delete)\(page\)\);", '', s)
    s = re.sub(r"\n[ \t]*// views are rebuilt on a tab switch and go with a closed tab", '', s)
    s = re.sub(r"\n[ \t]*ctx\.on\('tab-switch', \(\) => onScreen\.clear\(\)\);", '', s)
    s = re.sub(r"\n[ \t]*ctx\.on\('doc-close', \(doc\) => doc\.pages\.forEach\(\(p\) => onScreen\.delete\(p\)\)\);", '', s)
    s = s.replace(", onScreen, releaseMakeup", ", releaseMakeup")
    return s

edit('renderer/js/ocrpage.js', ocrpage)
edit('renderer/js/features/ocr.js', ocr)
bad = [f for f in ('renderer/js/ocrpage.js', 'renderer/js/features/ocr.js') if re.search(r"onScreen|\brelease\(page\)|pdfPage\??\.cleanup", open(f).read())]
if bad:
    sys.exit('still there, finish by hand: ' + ', '.join(bad))
print('ok: no onScreen, release(page) or pdfPage.cleanup() left')
