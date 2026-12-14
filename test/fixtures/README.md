# Rodeo Reader test fixtures

Regenerate everything with `test/gen/build_all.sh` (it creates `test/.venv` if it's missing, rebuilds every fixture, runs `qpdf --check`, checks the text layers, and prints text positions through `gen/locate.py`). Raster output is deterministic because the RNG is seeded. PDFs from LibreOffice and reportlab embed timestamps, so their bytes change on every run.

Coordinates are PDF points with a **bottom-left origin, in displayed page space** (after `/Rotate`). They come from pdfplumber. Each bbox is `x0,y0 – x1,y1`. Letter = 612 x 792.

| File | Pages / size | What it tests |
|---|---|---|
| word_letter.docx | 2 pp (Word) | Office import. Calibri 11 body, Cambria heading, bold/italic/dark-blue lines, 4x3 bordered table |
| word_letter.pdf | 2 | LibreOffice export. Embedded subsets **Carlito** (Calibri metric clone), Carlito-Bold, Carlito-Italic, **Caladea-Bold** (Cambria clone) |
| clean_mixed.pdf | 2 | Standard-14 fonts (Helvetica, Times-Roman, Courier, **not embedded**) plus **embedded TTF subsets** LiberationSerif and DejaVuSans |
| invoice.pdf | 1 | Right-aligned numbers, totals, signature line |
| rotated.pdf | 1 | `/Rotate 90`, MediaBox 792x612 (landscape). The content is drawn through a CTM so it **displays upright as portrait** |
| scanned.pdf | 2 | Image-only (two 1700x2200 DCT JPEGs at 200 dpi, letter pages), **no text layer** |
| scanned_page.jpg | 1700x2200 | Page 1 of scanned.pdf as a standalone JPEG |
| scanned_ocr.pdf | 2 | Same scans plus a tesseract invisible text layer (`GlyphLessFont`, render mode 3) |
| outlined_text.pdf | 1 | invoice.pdf with every glyph drawn as a path: no text, no images. Built with `gs -sDEVICE=pdfwrite -dNoOutputFonts -o outlined_text.pdf invoice.pdf` |
| photo_sign.jpg | 2400x1600 | Content-aware erase on a non-uniform background (sky gradient, clouds, trees, noise, vignette) |
| screenshot.png | 1400x900 | Flat UI panels, buttons, SF font text |
| signature_photo.jpg | 1600x700 | Blue-ink "J. Rai" on off-white paper with uneven lighting and noise (for background removal) |
| signature_clean.png | 1600x700 RGBA | The same strokes in black on a transparent background |
| poster.png | 1080x1350 | Gradient, large title, circle graphic, small body text |
| notes.txt | - | Plain-text meeting notes |
| memo.rtf | 1 p when converted | RTF with bold, italic, colored heading, two fonts |
| slides.pptx | 2 slides | Title slide and a bullet slide |

`node test/fixtures/gen/structure.mjs` rebuilds the export-structure fixtures (pdf-lib, needs macOS for the ColorSync ICC profiles):

| File | Pages / size | What it tests |
|---|---|---|
| struct_layers.pdf | 1 (300x200) | Optional content: blue rect in a layer that is /OFF by default, green rect in a visible layer |
| struct_layers_b.pdf | 1 (300x200) | Same with `/BaseState /OFF` and the green layer listed in `/ON` (red rect hidden) |
| struct_forms.pdf | 2 (400x500) | Blue stamp needing /BBox + /Matrix, screen-only red square, link, text fields `erase` / `keep` / `page2`, AcroForm /DA /DR, OutputIntents, Lang, ViewerPreferences, PageLabels, XMP, MarkInfo, named destination + bookmark to page 2, /OpenAction and a page-2 link to page 1 |
| struct_paths.pdf | 1 | `q cm re f Q` boxes between text lines: pdf.js merges them when rendering, so render and getOperatorList() indices differ |
| struct_ocrform.pdf | 1 | Invisible (Tr 3) words in a form XObject and in the page content, one Tj per word, plus visible words |
| struct_adobergb.png | 300x200 | Solid (120,180,100) with an Adobe RGB (1998) iCCP profile |

## Clickable / editable text targets

### word_letter.pdf
| Page | Text | bbox (pt) | Font |
|---|---|---|---|
| 1 | `Harborview Logistics Group` (heading) | 72.1,696.6 – 328.7,716.6 | Caladea-Bold 20 |
| 1 | `Eleanor Whitfield` (recipient name) | 91.0,601.7 – 168.6,612.7 | Carlito 11 |
| 1 | `Re: Renewal of Freight Services Agreement No. HLG-2024-0417` (bold) | 72.1,521.2 – 359.2,532.2 | Carlito-Bold 11 |
| 1 | `$42.00` (mid-paragraph) | 483.4,381.2 – 514.1,392.2 | Carlito 11 |
| 1 | `Please note that all pricing remains valid only through November 30, 2026.` (italic) | 72.1,329.7 – 404.6,340.7 | Carlito-Italic 11 |
| 1 | `Marcus Delgado, will remain` (dark-blue line) | 221.1,307.2 – 348.2,318.2 | Carlito 11 |
| 1 | `$118,400.00` (table cell, right-aligned) | 473.7,238.8 – 529.3,249.8 | Carlito 11 |
| 2 | `$250,000` | 211.0,628.5 – 252.8,639.5 | Carlito 11 |
| 2 | `Jashua Rai` (signer name) | 72.1,400.0 – 118.2,411.0 | Carlito 11 |

### clean_mixed.pdf
| Page | Text | bbox (pt) | Font |
|---|---|---|---|
| 1 | `Northwind Analytics, LLC` (next to the vector logo at ~72–108, 700–760) | 132.0,722.3 – 351.0,740.3 | Helvetica-Bold 18 |
| 1 | `$4,872,350` | 158.2,630.7 – 213.3,641.7 | Helvetica 11 |
| 1 | `Customer retention` | 72.0,589.4 – 164.3,601.4 | Times-Roman 12 |
| 1 | `NWA-Q3-2026-0091` | 132.0,535.1 – 228.0,545.1 | Courier 10 |
| 1 | `$1,250,000` (**embedded** TTF) | 394.5,494.4 – 448.5,506.4 | LiberationSerif 12 (subset) |
| 1 | `Zoë Müller` (**embedded**, non-ASCII) | 260.0,454.6 – 313.1,464.6 | DejaVuSans 10 (subset) |
| 1 | `NOTICE: Annual audit fieldwork begins November 3, 2026.` (white text on dark-blue rect 72,397–540,433) | 84.0,407.3 – 443.8,420.3 | Helvetica-Bold 13 |
| 1 | `Reminder: submit expense reports` (black on light-yellow rect 72,347–540,383) | 84.0,357.7 – 252.1,368.7 | Helvetica 11 |
| 1 | `OVERDUE` (red line) | 72.0,314.5 – 131.3,326.5 | Helvetica-Bold 12 |
| 1 | `$1,188,450` (ruled table cell) | 318.0,225.9 – 368.0,235.9 | Helvetica 10 |
| 2 | `statewide Medicaid analytics` (**justified** paragraph) | 72.0,633.0 – 206.1,644.5 | Times-Roman 11.5 |
| 2 | `Albuquerque` (justified, mid-line) | 361.5,603.0 – 421.5,614.5 | Times-Roman 11.5 |
| 2 | `collections staff will extend hours` (**tight** leading = 11 on 11pt) | 72.0,525.7 – 232.2,536.7 | Helvetica 11 |
| 2 | `January 12, 2027` (**loose** leading = 19.8 on 11pt) | 126.1,441.8 – 201.5,452.8 | Times-Roman 11 |

### invoice.pdf
Subtotal 6,716.50 + tax 8.75% 587.69 = **total 7,304.19**.

| Page | Text | bbox (pt) | Font |
|---|---|---|---|
| 1 | `INV-2026-1047` | 134.0,659.9 – 201.8,669.9 | Helvetica 10 |
| 1 | `November 14, 2026` (due date) | 134.0,631.9 – 221.8,641.9 | Helvetica 10 |
| 1 | `Dr. Priya Raman` (bill-to name) | 330.0,645.9 – 403.9,655.9 | Helvetica 10 |
| 1 | `$3,850.00` (line item, right-aligned at x=552) | 423.5,535.9 – 468.0,545.9 | Helvetica 10 |
| 1 | `$6,716.50` (subtotal) | 507.5,407.9 – 552.0,417.9 | Helvetica 10 |
| 1 | `$587.69` (tax) | 515.9,389.9 – 552.0,399.9 | Helvetica 10 |
| 1 | `$7,304.19` (**total**) | 498.6,371.5 – 552.0,383.5 | Helvetica-Bold 12 |
| 1 | `Signature:` with underscores out to x≈330, baseline y=96 (stamp a signature at ~110–330, 96–140) | 54.0,93.7 – 104.1,104.7 | Helvetica 11 |

### rotated.pdf
This is the invoice again, so displayed coordinates match invoice.pdf. Raw content-stream (user-space) coords use `user = (792 - y_disp, x_disp)`.

| Text | displayed bbox | user-space bbox |
|---|---|---|
| `INVOICE` | 54.0,706.6 – 160.9,732.6 | 59.4,54.0 – 85.4,160.9 |
| `Dr. Priya Raman` | 330.0,645.9 – 403.9,655.9 | 136.1,330.0 – 146.1,403.9 |
| `$7,304.19` | 498.6,371.5 – 552.0,383.5 | 408.5,498.6 – 420.5,552.0 |
| `Signature:` | 54.0,93.7 – 104.1,104.7 | 687.3,54.0 – 698.3,104.1 |

### scanned.pdf / scanned_page.jpg
Page 1 is the letter rotated +0.4°. Page 2 is the invoice rotated -0.35°. Both get a 0.6px blur, cream tint, an illumination falloff to the bottom-right, noise, and JPEG q70. `gs -sDEVICE=txtwrite` returns nothing. At 200 dpi, a pixel maps to points as `pt = px * 0.36`, with y flipped (`y_pt = 792 - py*0.36`). The letter's recipient line `Ms. Eleanor Whitfield` sits at roughly px (195–465, 495–530) in scanned_page.jpg.

### scanned_ocr.pdf (tesseract OCR layer)
| Page | Text | bbox (pt) |
|---|---|---|
| 1 | `Harborview` | 70.6,700.2 – 180.0,719.2 |
| 1 | `Whitfield` | 126.0,603.0 – 166.3,612.0 |
| 2 | `Brightline` | 407.5,728.6 – 462.6,740.6 |
| 2 | `Raman` | 374.0,647.2 – 405.1,657.4 |
| 2 | `7,304.19` | 504.5,372.9 – 551.5,384.9 |

There's one realistic OCR error. The large `INVOICE` heading on page 2 is recognized as `| N VO | C E`, so don't search for it.

## Image targets (pixel coords, top-left origin)
- **photo_sign.jpg**: sign board 420,560 – 1130,920. `OPEN` is centered at 775,690 (140px bold). `9AM - 5PM` is centered at 775,815. `Mon - Sat` (small white text over trees) is centered at 775,1000. Post 760,900 – 790,1380. `MAPLE STREET BAKERY` is on the green awning band 1500,440 – 2400,560 over a brick wall.
- **signature_photo.jpg / signature_clean.png**: ink bbox 197,161 – 1352,603. Ink color ≈ RGB(28,48,140). Paper ≈ RGB(190–235, ...), brighter on the right.
- **screenshot.png**: `New Invoice` button 1150,70 – 1270,102 (blue). `Export CSV` button 1020,70 – 1140,102. The first row `INV-2026-1047 … $7,304.19` is at y≈230. Sidebar 0–240.
- **poster.png**: circle centered at 780,340 (r=220). `SUMMER` at ~80,640. `JAZZ NIGHTS` at ~80,800. The body text block starts at 84,1060.
| struct_ocannot.pdf | 1 (400x500) | Stamps with /OC: blue in an /OFF layer, green behind an OCMD over it, red in an /ON layer |
| struct_kids.pdf | 2 (400x500) | Field `shared` with one widget on each page |
| struct_ocrline.pdf | 1 | Seven invisible (Tr 3) words in one Tj |
| struct_gray8.png / struct_gray16.png | 200x100 | Gray 128 with the Generic Gray profile (shows as about 146) |
| struct_noap.pdf | 1 (400x500) | Filled text field without /AP, /NeedAppearances true |
| struct_calc_a.pdf / struct_calc_b.pdf | 1 (400x500) | `output = input*2` and AFSimple_Calculate `total`, /CO [output total]; input 5 / 7 |
| struct_buttons.pdf | 1 (400x400) | No /AP: check box on-state /Approved (checked), radio group with option 0 selected, empty signature field; /NeedAppearances |
| struct_mixedap.pdf | 2 (400x400) | Field `shared` on both pages: page 1 Courier-Bold appearance, page 2 none |
| struct_docjs_a.pdf / struct_docjs_b.pdf | 1 (400x400) | Document JavaScript `doubleInput()` used by `output`, /OpenAction, catalog /AA, a field named `SUM`; b has an empty /CO |
| struct_js_a.pdf / struct_js_b.pdf | 1 (400x400) | Colliding document scripts (`var twice = function` vs `function twice`, `obj.twice` of `{twice: 7}`), same-key attachments, /AP name tree and /AF in b |
| struct_ocrink.pdf | 1 (400x200) | Invisible "SEARCHABLE" over black bars standing in for its scanned ink |
| struct_jsx_a.pdf / struct_jsx_b.pdf | 1 (400x400) | Scripts a regex renamer breaks: regex after `if(...)`, nested template `${...}`, a call inside another function, shorthand; b's field script already uses `f_2` |
| struct_dest_a.pdf / struct_dest_b.pdf | 2 (400x400) | Named destinations to page 2 (string in /Names /Dests, name in /Dests), page-1 links to both, open action by name |
| struct_ocrgray.pdf | 1 (400x200) | Invisible KEEPWORD over gray glyph-shaped ink and a black underline |
| struct_quote.pdf | 1 (400x200) | Invisible text shown by `'` and `"`, then a visible line that must not move |
| struct_jsy_b.pdf / struct_jsz.pdf | 1 (400x400) | Parser cases (regex after a block and in `${}`, comments before keys, `true && {g}`, destructuring); a script that doesn't parse |
| struct_remote.pdf | 1 (300x300) | GoToR, URI and Launch links |
| struct_ocrlines.pdf / struct_ocrskew.pdf | 1 (400x200) | Two close OCR lines over black bars; in skew the upper line is pale and its OCR text skewed 3° |
| struct_ocrlight.pdf | 1 (400x200) | Invisible KEEPWORD over pale (0.86) print with a black underline |
| struct_ocrband.pdf | 1 (400x200) | Invisible REMOVEWORD 2 pt above its print on a gray band |
| struct_ocrrot.pdf | 1 | Page 1 of scanned_ocr.pdf (tesseract GlyphLessFont layer) with /Rotate 270 |
| struct_scope_a/b/c.pdf | 1 (400x400) | Global clashes, same-named params/catch bindings (the catch binding only written), and a script using eval |
| struct_ocrnear_8.pdf / struct_ocrnear_11.pdf | 1 (300x200) | Scan (Ghostscript-rendered) of pale KEEPWORD with black REMOVEWORD 8 / 11 pt below, invisible text of both on top |
| struct_accent.pdf / struct_type3.pdf | 1 | `Á` at 40 pt (accent above an erase); a Type3 glyph drawn past its advance |
| struct_tjcomment.pdf / struct_type3_shear.pdf / struct_type3_skew.pdf / struct_stroke.pdf | 1 (300x200) | `A` then `B` 100 pt on: a comment inside the TJ; Type3 FontMatrix with shear 3 / 1; outlined (1 Tr, 30 w) Helvetica |
| struct_bail_*.pdf | 1 (400x400) | Scripts outside the renamer's subset (default params, strict mode, `this["f"]`, `(0,eval)`, destructuring, `for (f of …)`, getter, class, `var g=this`, `globalThis.f()`, `catch({f})`, `var app`, `d[""+"f"]()` and `d[k]()` on a document, one with `getField("output")`, and calls off the allow-list: `o.m()`, the old jsx/jsy scripts with `/f/.test("f")` and method calls, `__proto__` set to `event.target` two ways, `app["setTimeOut"]`, a `setTimeOut` alias, a `String.fromCharCode` code string, `[].filter.constructor`, and a function read as a value: `f.name`, `String(f)`, `f.toString()`, `[f].join("")`, `""+f`, `var g=f`, `typeof f`; a function in a conditional, one passed as an argument, and the source of a helper using `f`; `g = function…` used as a value: an argument, array or object element, return value, chained, in a comma expression, and as an arrow; `String(this.helper)`, `f_\u0032` and `"\x66"`; a field's `.doc` coerced, enumerated with for-in and spread, a field coerced, `event.source.name`; a field aliased (`var y = x`, `y = x`), `event["target"]`, `event["source"]`, `in` (also on an aliased field's `.doc` and `event["target"]`), `delete`; an element of `getArray()` (on a field variable or `getField(...)`) read for `.name` / `.doc`, the array aliased; a clashing `var` in a block, without a value, read before it, read in its own value, or after `calculateNow()`, a field write, `Number(1).toFixed(1000)` or an object coerced (`({toString: 0, valueOf: 0}) + 1`, `+({...})`); `event.targetName` (also passed to `app.alert`), `event.foo`; `getField(k)`, `getField("out"+"put")`, `` getField(`${x}`) ``, `resetForm([k])`, `AFSimple_Calculate("SUM", arr)`; `function toString` (combined with itself)) |
| struct_esc_a.pdf | 1 (400x400) | Document script referring to a global `doubleInput_2` spelled `doubleInput_\u0032` |
| struct_arr_b.pdf | 1 (400x400) | `function f` summing `fl.getArray()` values in a loop (renamed when combined with struct_scope_a) |
| struct_dynfield_b.pdf / struct_tplfield_b.pdf | 1 (400x400) | A field `output` and scripts that don't clash with struct_scope_a: `getField(k)`; `` getField(`output`) `` and `resetForm(["output"])` |
| struct_obs_*.pdf | 1 (400x400) | A field `output` whose calculation, with no clashing script names, reads `event.targetName`, `.name`, an alias, `.doc`, `getArray()[0].name`, `this["getField"]`; and one only setting `hidden` / `readonly` |
| struct_reset_a/b/c.pdf | 1 (400x400) | `this.resetForm()` with no list; a has `input`, b `input` and `other`, c no fields |
| struct_comma_a/b/c.pdf | 1 (400x400) | A field `input,other`; b reads it with `getField("input,other")`, c lists it in `AFSimple_Calculate("SUM", "input,other")` |
| struct_tplsum_b.pdf | 1 (400x400) | `output`, `other`, and `total` summing them with ``AFSimple_Calculate("SUM", `output,other`)`` |
| struct_resetoa_a.pdf / struct_evalreset_a.pdf | 1 (400x400) | A field `input`; `this.resetForm()` in the open action, the page's open action and a link; `eval("this.resetForm()")` in its calculation |
| struct_oaname_a/b.pdf | 1 (400x400) | `function f` in both; a's open action reads `f_2` |
| struct_bookmark_a.pdf | 1 (400x400) | A field `input` and a bookmark running `this.resetForm()` |
| struct_declopen_a.pdf / struct_declnext_b.pdf | 1 (400x400) | `function f` declared in the open action; in a named script's `/Next` action (with a calculation calling it) |
| struct_free_a/b.pdf | 1 (400x400) | `var total = 5` with a calculation reading it; a calculation reading `total` without declaring it (`typeof total === "undefined" ? 7 : total`) |
| struct_scroll_a/b.pdf | 1 (400x400) | A calculation `typeof scrollbars === "undefined" ? 7 : 1`; b also declares `var scrollbars;` |
| struct_order_b.pdf / struct_order2_b.pdf / struct_reorder_b.pdf / struct_calcfirst_b.pdf / struct_needapp_b.pdf | 1 (400x400) | Named scripts helpers1 `var f = 5;` and helpers0 reading `f` (directly; through a function it calls; reorder: the other way round), calling `calculateNow()`, or nothing with `/NeedAppearances true`; a calculation reading `f` |
| struct_tax_a/b.pdf / struct_taxtrig_a.pdf / struct_taxneed_a.pdf | 1 (400x400) | A named script `var TAX = 0.1;` (b: `0.08`; trig: then `calculateNow();`; need: `/NeedAppearances true`) and a calculation `event.value = 100 * TAX;` |
| struct_stdmath_a/b.pdf / struct_stdparse_a/b.pdf | 1 (400x400) | `var Math;` (a: reading `Math.PI`; b: `typeof Math === "undefined" ? 7 : Math.PI`); `var parseInt;` and `parseInt("7")` |
| struct_std{Intl,Uint8Array,WeakRef,border,position,cursor}_a/b.pdf | 1 (400x400) | `var Intl;` (and so on, Acrobat's `border`, `position`, `cursor` too) with a calculation; a calculation `typeof Intl === "undefined" ? 7 : 1` |
