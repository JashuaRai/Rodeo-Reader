// New text in installed fonts, every style the screen draws, saved as real
// text: each object's saved pixels match the screen; text extraction returns
// the typed words (CJK and Cyrillic through the system fallback fonts); an
// emoji object stays a picture with its invisible text layer.
import { qpdfCheck, py } from '../pdfcheck.mjs';
import { parity, textBounds, pageInfo, textIn, pdfkitCheck } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export const SPECS = [
  { text: 'Helvetica plain 0123', fam: 'Helvetica' },
  { text: 'Times bold italic Waffle', fam: 'Times New Roman', bold: true, italic: true },
  { text: 'Arial red underlined', fam: 'Arial', color: '#c81e1e', underline: true },
  { text: 'Georgia half opacity', fam: 'Georgia', opacity: 0.5 },
  { text: 'Faint twenty percent', fam: 'Arial', opacity: 0.2 },
  { text: 'Rotated Verdana thirty', fam: 'Verdana', rot: 30, x: 340 },
  { text: 'Tracked Menlo text', fam: 'Menlo', spacing: 1.2 },
  { text: 'Wide word spacing here', fam: 'Gill Sans', wordSpacing: 6 },
  { text: 'Stroked Futura', fam: 'Futura', stroke: 0.6 },
  { text: 'Chancery fake bold slant', fam: 'Apple Chancery', bold: true, italic: true },
  { text: 'Mixed 中文 Привет Ελλάδα', fam: 'Helvetica Neue' },
  { text: 'Carlito bundled AV To', fam: 'Carlito', bold: true },
  { text: 'Times and Courier faces', fam: 'Times', runs: [['Times and ', false], ['Courier', false, 'Courier'], [' faces', true]] },
  { text: 'Unknown family uses generic', fam: 'No Such Face Anywhere' },
  // one line, three runs: a bold word, then a fallback-only character
  { text: 'Runs: plain bold ✓ end', fam: 'Times New Roman', runs: [['Runs: plain ', false], ['bold', true], [' ✓ end', false]] },
];
export async function addObjects(t, specs, page = 0, y0 = 60, step = 40) {
  return t.eval(async ([specs, page, y0, step]) => {
    const { familyStyle, preloadFonts } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { withBox } = await import('./js/render.js');
    await preloadFonts();
    const p = window.__ls.doc.pages[page];
    const objs = specs.map((s, i) => {
      const style = { ...familyStyle(s.fam, s.bold, s.italic), size: s.size || 16, color: s.color || '#111111', ...(s.spacing ? { spacing: s.spacing } : {}), ...(s.wordSpacing ? { wordSpacing: s.wordSpacing } : {}), ...(s.underline ? { underline: true } : {}), ...(s.stroke ? { stroke: s.stroke } : {}) };
      const o = newTextObject(s.x ?? 40, y0 + i * step, style);
      const runs = s.runs ? s.runs.map(([text, bold, fam]) => ({ text, style: { ...style, ...familyStyle(fam || s.fam, bold, s.italic) } })) : [{ text: s.text, style }];
      return withBox({ ...o, rot: s.rot || 0, opacity: s.opacity ?? 1, lines: [{ dx: 0, runs }] });
    });
    // fonts load lazily: draw once, wait for them, then compose
    for (const o of objs) for (const r of o.lines[0].runs) await document.fonts.load(`${r.style.italic ? 'italic ' : ''}${r.style.weight} 16px ${r.style.family}`, r.text).catch(() => {});
    p.objects = [...p.objects, ...objs.map(withBox)];
    window.__ls.features.refresh(p);
    return objs.length;
  }, [specs, page, y0, step]);
}
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  // on a blank page inserted after page 1 (page 2 of the saved file)
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle();
  const bi = await t.eval(() => window.__ls.doc.pages.findIndex((p) => p.source.type === 'blank'));
  assert(bi === 1, 'blank page at ' + bi);
  await addObjects(t, [...SPECS, { text: 'Emoji 😀 stays a picture', fam: 'Helvetica' }, { text: 'Near white text', fam: 'Helvetica', color: '#fafafa' }], 1, 50, 44);
  await t.idle();
  const out = OUT + 'p132_styles.pdf';
  await t.save(out);
  qpdfCheck(out);
  const info = pageInfo(out, 2);
  const ours = Object.values(info.fonts).filter((f) => f.subtype === '/Type0' && /OpenType/.test(f.file || ''));
  console.log(ours.map((f) => f.base).join(' '));
  assert(info.images === 1, 'expected only the emoji object as an image, got ' + info.images);
  const bounds = await textBounds(t, 1);
  // each object's words inside its own box (pdfplumber spaces out rotated
  // letters: compared without whitespace)
  const found = textIn(out, 2, bounds);
  SPECS.forEach((s, k) => assert(found[k].replace(/\s+/g, '').includes(s.text.replace(/\s+/g, '')), `text extraction misses "${s.text}": got "${found[k]}"`));
  pdfkitCheck(out, { 2: SPECS.filter((s) => !s.rot).map((s) => s.text) }, { 2: 4000 });
  // the ink check of the PDFKit checker can fail: a page of near-white text only
  {
    const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
    const d = await PDFDocument.create();
    const pg = d.addPage([612, 792]);
    pg.drawText('Faint only', { x: 72, y: 700, size: 30, font: await d.embedFont(StandardFonts.Helvetica), color: rgb(0.98, 0.98, 0.98) });
    const faint = OUT + 'p132_faint_control.pdf';
    (await import('node:fs')).writeFileSync(faint, await d.save());
    let threw = false;
    try { pdfkitCheck(faint, {}, { 1: 100 }); } catch { threw = true; }
    assert(threw, 'the PDFKit ink check passed a page with no visible ink');
  }
  let worst = 0;
  for (const [k, r] of bounds.entries()) {
    const p = await parity(t, out, 1, r, 4, 60, OUT + 'p132_' + k);
    console.log(k, (SPECS[k] || { text: 'emoji' }).text, JSON.stringify(p));
    // (the near-white object can't be compared by pixels: checked below)
    if (k === SPECS.length + 1) {
      assert(p.faint, 'a near-white object passed the pixel comparison: ' + JSON.stringify(p));
      continue;
    }
    worst = Math.max(worst, p.share);
    // (the emoji object is a 450 dpi picture, resampled here)
    assert(p.share < (SPECS[k] ? 0.002 : 0.01), `object ${k} differs from the screen: ${JSON.stringify(p)}`);
  }
  // the near-white object: real text, in its color, with its words
  const nw = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);cs=p.pages[1].obj.Contents
cs=list(cs) if isinstance(cs,pikepdf.Array) else [cs]
print(json.dumps(any(b'0.9804 0.9804 0.9804 rg' in c.read_bytes() for c in cs)))`, out);
  assert(nw, 'the near-white text was not written in its color');
  assert(found[SPECS.length + 1]?.replace(/\s+/g, '') === 'Nearwhitetext' || pageInfo(out, 2).text.includes('Near white text'), 'the near-white text does not extract');
  // the checker itself: with every real-text object made invisible (Tr 3),
  // each must fail
  const blanked = OUT + 'p132_blanked.pdf';
  py(`import sys,json,pikepdf,re
p=pikepdf.open(sys.argv[1])
for c in p.pages[1].obj.Contents if isinstance(p.pages[1].obj.Contents,pikepdf.Array) else [p.pages[1].obj.Contents]:
  b=c.read_bytes()
  if b'/LsF' in b: c.write(re.sub(rb'(/LsF[^ ]* [0-9.]+ Tf )[02] Tr',rb'\\g<1>3 Tr',b))
p.save(sys.argv[2]);print(1)`, out, blanked);
  for (const [k, r] of bounds.entries()) {
    if (!SPECS[k]) continue;
    const p = await parity(t, blanked, 1, r, 4);
    assert(p.share >= 0.002, `the checker passed blanked object ${k} (${SPECS[k].text}): ${JSON.stringify(p)}`);
  }
  assert(!t.errors().length, t.errors().join('\n'));
  console.log('ok, worst share', worst);
};
