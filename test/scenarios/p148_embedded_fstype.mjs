// The embedding policy applies to a PDF's own embedded fonts as found in the
// file: Carlito embedded with its OS/2 fsType set to no-subsetting (0x100) or
// restricted (2) is not re-embedded when its text is edited (the object is
// saved as a picture); editable (8) is, and the subset keeps fsType 8. The
// flags are those of the font the edited text uses: in one file with both an
// editable and a no-subsetting Carlito under the same name, each page's edit
// follows its own font's flags.
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, py, pdftext } from '../pdfcheck.mjs';
import { pageInfo } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const root = new URL('../..', import.meta.url).pathname;

function fixture(fs) {
  const out = `${TMP}p148_fstype_${fs}.pdf`;
  if (existsSync(out)) return out;
  execFileSync(root + 'test/.venv/bin/python', ['-c', `import sys,io,struct,pikepdf
from fontTools.ttLib import TTFont
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont as RLFont
pdfmetrics.registerFont(RLFont('Carlito', sys.argv[1]))
c=canvas.Canvas(sys.argv[2]+'.tmp.pdf',pagesize=(612,792))
c.setFont('Carlito',14)
c.drawString(72,700,'Custom glyphs abcdefg here')
c.save()
# the embedded font program's OS/2 fsType, as another producer would leave it
p=pikepdf.open(sys.argv[2]+'.tmp.pdf')
n=0
for obj in p.objects:
  if isinstance(obj,pikepdf.Dictionary) and '/FontFile2' in obj:
    s=obj.FontFile2
    tt=TTFont(io.BytesIO(s.read_bytes()))
    tt['OS/2'].fsType=int(sys.argv[3])
    b=io.BytesIO(); tt.save(b)
    s.write(b.getvalue()); n+=1
assert n
p.save(sys.argv[2])`, root + 'renderer/fonts/Carlito-Regular.ttf', out, String(fs)]);
  return out;
}

// both fixtures' pages in one file, in this order
function combined(order) {
  const out = `${TMP}p148_both_${order.join('_')}.pdf`;
  execFileSync(root + 'test/.venv/bin/python', ['-c', `import sys,pikepdf
p=pikepdf.new()
for f in sys.argv[2:]:
  p.pages.extend(pikepdf.open(f).pages)
names=set(str(f.BaseFont) for pg in p.pages for f in pg.Resources.Font.values() if '/FontDescriptor' in f or '/DescendantFonts' in f)
assert names=={'/AAAAAA+Carlito'}, names
p.save(sys.argv[1])`, out, ...order.map(fixture)]);
  return out;
}

export default async ({ launch, OUT }) => {
  for (const order of [[0x100, 8], [8, 0x100]]) {
    const src = combined(order);
    for (const [i, fs] of order.entries()) {
      const t = await launch(src);
      await t.tool('text');
      await t.eval((i) => { const c = window.__ls.toClient(i, 0, 87); document.getElementById('viewport').scrollBy(0, c.y - 300); }, i);
      await t.idle(150);
      await t.click(i, 110, 87);
      assert(await t.selectText('abcdefg'), 'no abcdefg in the editor');
      await t.type('gfedcba');
      await t.key('Escape');
      const out = `${OUT}p148_both_${order.join('_')}_${i}.pdf`;
      await t.save(out);
      await t.close();
      qpdfCheck(out);
      const info = pageInfo(out, i + 1);
      const ours = Object.values(info.fonts).filter((f) => f.subtype === '/Type0' && /OpenType/.test(f.file || ''));
      console.log('both', order, 'page', i + 1, 'fsType', fs, JSON.stringify(ours.map((f) => f.base)), 'images', info.images);
      if (fs === 8) assert(ours.length === 1, `page ${i + 1} of [${order}]: the editable font's edit is not real text`);
      else assert(!ours.length && info.images >= 1, `page ${i + 1} of [${order}]: the no-subsetting font was re-embedded`);
    }
  }

  for (const [fs, real] of [[0x100, false], [2, false], [8, true]]) {
    const t = await launch(fixture(fs));
    await t.tool('text');
    await t.click(0, 110, 87);
    assert(await t.selectText('abcdefg'), 'no abcdefg in the editor');
    await t.type('gfedcba');
    await t.key('Escape');
    const fam = await t.eval(() => window.__ls.doc.pages[0].objects[0]?.lines[0].runs[0].style.family);
    assert(/^"?lsr-/.test(fam || ''), 'not edited in the embedded font: ' + fam);
    const out = `${OUT}p148_fstype_${fs}.pdf`;
    await t.save(out);
    qpdfCheck(out);
    const info = pageInfo(out, 1);
    const ours = Object.values(info.fonts).filter((f) => f.subtype === '/Type0' && /OpenType/.test(f.file || ''));
    console.log(fs, JSON.stringify(ours.map((f) => f.base)), 'images', info.images);
    assert(pdftext(out).includes('gfedcba'), `fsType ${fs}: the edit is not searchable`);
    if (real) {
      assert(ours.length === 1, `fsType ${fs}: not saved as real text`);
      const kept = py(`import sys,json,io,pikepdf
from fontTools.ttLib import TTFont
p=pikepdf.open(sys.argv[1])
for k,f in p.pages[0].Resources.Font.items():
  if '/DescendantFonts' in f: print(json.dumps(TTFont(io.BytesIO(f.DescendantFonts[0].FontDescriptor.FontFile3.read_bytes()))['OS/2'].fsType))`, out);
      assert(kept === fs, `the subset says fsType ${kept}, the source font ${fs}`);
    } else assert(!ours.length && info.images >= 1, `fsType ${fs}: re-embedded against its flags`);
    await t.close();
  }
};
