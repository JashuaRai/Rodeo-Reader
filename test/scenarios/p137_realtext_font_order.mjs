// The document's embedded font comes first: a PDF whose embedded font has its
// own outlines under an installed PostScript name (Carlito's glyphs named
// ArialMT here) is edited and saved with those embedded glyphs, not the
// installed Arial's, on screen and in the file.
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, py } from '../pdfcheck.mjs';
import { parity, textBounds } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const root = new URL('../..', import.meta.url).pathname;

export default async ({ launch, OUT }) => {
  const src = TMP + 'p137_custom_arial.pdf';
  if (!existsSync(src)) {
    execFileSync(root + 'test/.venv/bin/python', ['-c', `import sys
from fontTools.ttLib import TTFont
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont as RLFont
f=TTFont(sys.argv[1])
for r in f['name'].names:
  if r.nameID in (1,16): r.string='Arial'
  elif r.nameID==4: r.string='Arial'
  elif r.nameID==6: r.string='ArialMT'
f.save(sys.argv[2]+'.ttf')
pdfmetrics.registerFont(RLFont('ArialMT', sys.argv[2]+'.ttf'))
c=canvas.Canvas(sys.argv[2],pagesize=(612,792))
c.setFont('ArialMT',14)
c.drawString(72,700,'Custom glyphs abcdefg here')
c.save()`, root + 'renderer/fonts/Carlito-Regular.ttf', src]);
  }
  const t = await launch(src);
  await t.tool('text');
  await t.click(0, 110, 87);
  const fam = await t.eval(() => window.__ls.editor.active?.obj?.lines[0].runs[0].style.family);
  console.log('style family', fam);
  assert(/^"lsr-/.test(fam || ''), 'the embedded font is not first in the stack: ' + fam);
  assert(await t.selectText('abcdefg'), 'no abcdefg in the editor');
  await t.type('gfedcba');
  await t.key('Escape');
  const out = OUT + 'p137_font_order.pdf';
  await t.save(out);
  qpdfCheck(out);
  // the saved glyphs' advances are Carlito's, not Arial's
  const w = py(`import sys,json,re,pikepdf
from fontTools.ttLib import TTFont
car=TTFont(sys.argv[2]);ari=TTFont('/System/Library/Fonts/Supplemental/Arial.ttf')
def adv(t,ch): return t['hmtx'][t.getBestCmap()[ord(ch)]][0]*1000/t['head'].unitsPerEm
p=pikepdf.open(sys.argv[1]);res={}
for k,f in p.pages[0].Resources.Font.items():
  if '/DescendantFonts' not in f: continue
  W=f.DescendantFonts[0].W[1]
  for code,uni in re.findall(rb'<([0-9A-F]{4})> <([0-9A-F]+)>', f.ToUnicode.read_bytes()):
    s=bytes.fromhex(uni.decode()).decode('utf-16-be')
    if s in 'abcdefg' and len(s)==1 and code!=b'0000': res[s]=[float(W[int(code,16)-1]),adv(car,s),adv(ari,s)]
print(json.dumps(res))`, out, root + 'renderer/fonts/Carlito-Regular.ttf');
  console.log(JSON.stringify(w));
  assert(Object.keys(w).length >= 5, 'edited letters not saved as real text: ' + JSON.stringify(w));
  for (const [ch, [saved, carlito, arial]] of Object.entries(w)) assert(Math.abs(saved - carlito) < 1 && Math.abs(saved - arial) > 5, `"${ch}" saved with advance ${saved} (Carlito ${carlito}, Arial ${arial})`);
  for (const r of await textBounds(t, 0)) {
    const p = await parity(t, out, 0, r, 4);
    console.log('parity', JSON.stringify(p));
    assert(p.share < 0.002, 'saved text differs from the screen: ' + JSON.stringify(p));
  }
  assert(!t.errors().length, t.errors().join('\n'));
};
