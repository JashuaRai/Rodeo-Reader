// Runs are written as the browser draws them: text objects are drawn without
// kerning or optional ligatures (f-textedit's layout: fontKerning 'none',
// textRendering 'optimizeSpeed'; integ: these cases used to expect ligature
// glyphs and an AAT-ligature picture), so ligature fonts come out one glyph
// per letter, and runs this can't reproduce (right-to-left text, bidi
// overrides) stay pictures.
// The run checker itself must reject a misplaced or wrong glyph.
import { qpdfCheck, py } from '../pdfcheck.mjs';
import { parity, textBounds, pageInfo, textIn, pdfkitCheck } from '../realtext.mjs';
import { addObjects } from './p132_realtext_styles.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export const CASES = [
  { text: 'office affine official ffi ffl', fam: 'Carlito', real: true },
  { text: 'AV To Waffle Yo', fam: 'Times New Roman', real: true },
  { text: 'office first AV To', fam: 'Helvetica Neue', real: true },
  { text: 'office affine official ffi ffl', fam: 'Apple Chancery', real: true },
  { text: 'abc ‮def ghi', fam: 'Arial', real: false },
  { text: 'abc שלום def', fam: 'Arial', real: false },
];
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle();
  await addObjects(t, CASES, 1, 60, 60);
  await t.idle();

  // the checker: true for the shaped run, false once one glyph of a 12 pt word
  // moves 2 px (at the check's scale), is swapped or is missing; colour plays
  // no part (both drawings are black shapes), so near-white text is judged
  // like black text
  const self = await t.eval(async () => {
    const { _test } = await import('./js/textpdf.js');
    if (!_test.shapeRun) return null; // (a build without the checker)
    const { familyStyle } = await import('./js/fonts.js');
    const r0 = window.__ls.doc.pages[1].objects[0].lines[0].runs[0];
    const g0 = await _test.shapeRun(r0);
    const r = { text: 'office', style: { ...familyStyle('Carlito'), size: 12, color: '#000000' } };
    const g = await _test.shapeRun(r);
    const S = Math.max(1, Math.min(8, 32 / 12)), px2 = 2 / S;
    const out = { n: g0.length, chars: [...r0.text].length, ok: await _test.runMatches(r, g) };
    out.moved = await _test.runMatches(r, g.map((x, i) => (i === 1 ? { ...x, x: x.x + px2 } : x)));
    out.swapped = await _test.runMatches(r, g.map((x, i) => (i === 0 ? { ...x, gid: g[1].gid } : i === 1 ? { ...x, gid: g[0].gid } : x))); // ('o' and 'f': without ligatures glyphs 1 and 2 are both 'f')
    out.missing = await _test.runMatches(r, g.filter((_, i) => i !== 1));
    const white = { ...r, style: { ...r.style, color: '#fdfdfd' } };
    out.nearWhite = await _test.runMatches(white, await _test.shapeRun(white));
    return out;
  });
  const out = OUT + 'p135_shaping.pdf';
  await t.save(out);
  qpdfCheck(out);
  const info = pageInfo(out, 2);
  const pictures = CASES.filter((c) => !c.real).length;
  assert(info.images === pictures, `expected ${pictures} pictures, got ${info.images}`);
  // ligature glyphs map back to their letters
  const multi = py(`import sys,json,pikepdf,re
p=pikepdf.open(sys.argv[1]);out=[]
for k,f in p.pages[1].Resources.Font.items():
  if '/ToUnicode' not in f or '/DescendantFonts' not in f: continue
  for a,b in re.findall(rb'<([0-9A-F]{4})> <([0-9A-F]+)>', f.ToUnicode.read_bytes()):
    s=bytes.fromhex(b.decode()).decode('utf-16-be')
    if len(s)>1: out.append(s)
print(json.dumps(out))`, out);
  console.log('ligatures', JSON.stringify(multi));
  assert(!multi.length, 'ligature glyphs written, the screen draws none: ' + JSON.stringify(multi));
  const bounds = await textBounds(t, 1);
  const found = textIn(out, 2, bounds);
  CASES.forEach((c, k) => {
    if (c.real) assert(found[k].replace(/\s+/g, '') === c.text.replace(/\s+/g, ''), `extraction of "${c.text}": "${found[k]}"`);
  });
  pdfkitCheck(out, { 2: CASES.filter((c) => c.real).map((c) => c.text) });
  for (const [k, r] of bounds.entries()) {
    const p = await parity(t, out, 1, r, 4, 60, OUT + 'p135_' + k);
    console.log(k, CASES[k].fam, CASES[k].real ? 'text' : 'picture', JSON.stringify(p));
    assert(p.share < (CASES[k].real ? 0.002 : 0.01), `object ${k} differs from the screen: ${JSON.stringify(p)}`);
  }
  console.log('checker', JSON.stringify(self));
  assert(self, 'no run checker');
  assert(self.ok && !self.moved && !self.swapped && !self.missing, 'run checker: ' + JSON.stringify(self));
  assert(self.nearWhite, 'near-white text judged differently from black: ' + JSON.stringify(self));
  assert(self.n === self.chars, 'Carlito run was shaped with ligatures the screen does not draw: ' + JSON.stringify(self));
  assert(!t.errors().length, t.errors().join('\n'));
};
