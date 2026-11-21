// The fonts the text writer embeds: big character sets are split into
// subsets that stay valid (8,200 scattered CJK characters: every subset
// parses, its cmap maps every character to its glyph, ToUnicode gives them
// back); embedding permissions follow fsType (0, 4, 8 embed with the flags
// and copyright carried over; 2, 0x100, 0x200 stay pictures); subset tags are
// unique in the file, also against the fonts copied from the source.
import { qpdfCheck, py, pdftext } from '../pdfcheck.mjs';
import { pageInfo, pdfkitCheck } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const FS = [0, 4, 8, 2, 0x100, 0x200];

export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle();
  const cjk = await t.eval(async ({ FS }) => {
    const { familyStyle, appFamilies } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { withBox } = await import('./js/render.js');
    const p = window.__ls.doc.pages[1];
    const objs = [];
    const mk = (x, y, lines, style) => withBox({ ...newTextObject(x, y, style), lines: lines.map((text) => ({ dx: 0, runs: [{ text, style }] })) });
    // Carlito with its OS/2 fsType changed, registered as a document font
    const bytes = new Uint8Array(await (await fetch('fonts/Carlito-Regular.ttf')).arrayBuffer());
    const v = new DataView(bytes.buffer);
    let os2 = 0;
    for (let i = 0; i < v.getUint16(4); i++) if (String.fromCharCode(...bytes.subarray(12 + 16 * i, 16 + 16 * i)) === 'OS/2') os2 = v.getUint32(12 + 16 * i + 8);
    for (const [k, fs] of FS.entries()) {
      const b = bytes.slice();
      new DataView(b.buffer).setUint16(os2 + 8, fs);
      const fam = 'lsr-fstest-' + fs;
      const face = new FontFace(fam, b);
      await face.load();
      document.fonts.add(face);
      appFamilies.set(fam, { bytes: b, bold: false, italic: false, ps: 'Carlito-FsTest' + fs });
      const style = { family: `"${fam}", sans-serif`, weight: 400, italic: false, size: 12, color: '#000000' };
      objs.push(mk(40, 40 + k * 22, ['fsType ' + fs + ' sample text'], style));
    }
    // 8,200 scattered CJK characters (every other code point), 100 per line, in PingFang
    const chars = [];
    for (let c = 0x4e00; chars.length < 8200; c += 2) chars.push(String.fromCodePoint(c));
    const style = { ...familyStyle('PingFang SC'), size: 4, color: '#000000' };
    const lines = [];
    for (let i = 0; i < chars.length; i += 100) lines.push(chars.slice(i, i + 100).join(''));
    await document.fonts.load(`400 4px ${style.family}`, lines.join(''));
    objs.push(mk(40, 200, lines, { ...style, lineHeight: 5 }));
    objs[objs.length - 1].lineHeight = 6.5;
    // one run of 5,000 distinct characters (more than a subset holds) in one line
    const long = [];
    for (let c = 0x5e00; long.length < 5000; c++) long.push(String.fromCodePoint(c));
    const tiny = { ...style, size: 1 };
    await document.fonts.load(`400 1px ${style.family}`, long.join(''));
    objs.push(mk(40, 760, [long.join('')], tiny));
    p.objects = [...p.objects, ...objs.map(withBox)];
    window.__ls.features.refresh(p);
    return { first: chars[0], mid: chars[4100], last: chars[8199] };
  }, { FS });
  await t.idle();
  const out = OUT + 'p136_fonts.pdf';
  await t.save(out);
  qpdfCheck(out);
  const fonts = py(`import sys,json,io,re,pikepdf
from fontTools.ttLib import TTFont
p=pikepdf.open(sys.argv[1]);res=[];seen=set()
for pg in p.pages:
  for k,f in (pg.Resources.get('/Font') or {}).items():
    if f.objgen in seen: continue
    seen.add(f.objgen)
    base=str(f.get('/BaseFont'))
    item={'base':base,'type0':'/DescendantFonts' in f and '/FontFile3' in f.DescendantFonts[0].FontDescriptor}
    if item['type0']:
      d=f.DescendantFonts[0];fd=d.FontDescriptor
      raw=fd.FontFile3.read_bytes()
      tt=TTFont(io.BytesIO(raw))
      cmap=tt.getBestCmap() or {}
      order=tt.getGlyphOrder()
      n=tt['maxp'].numGlyphs
      tu=[x for x in re.findall(rb'<([0-9A-F]{4})> <([0-9A-F]+)>', f.ToUnicode.read_bytes()) if x[0]!=b'0000']
      bad=0
      for code,uni in tu:
        s=bytes.fromhex(uni.decode()).decode('utf-16-be')
        if len(s)==1 and s.strip() and order.index(cmap.get(ord(s),'.notdef'))!=int(code,16): bad+=1
      w=d.W[1]
      item.update(n=n,widths=len(w),tounicode=len(tu),badcmap=bad,fsType=tt['OS/2'].fsType,copyright=tt['name'].getDebugName(0))
    res.append(item)
print(json.dumps(res))`, out);
  const ours = fonts.filter((f) => f.type0);
  console.log(JSON.stringify(ours.map((f) => [f.base, f.n, f.badcmap, f.fsType])));
  // every subset sound
  for (const f of ours) {
    assert(f.n === f.widths + 1 && f.tounicode === f.n - 1, `${f.base}: ${f.n} glyphs, ${f.widths} widths, ${f.tounicode} ToUnicode entries`);
    assert(f.badcmap === 0, `${f.base}: cmap disagrees with ToUnicode for ${f.badcmap} glyphs`);
  }
  // the CJK text split over several PingFang subsets, each with PingFang's own flags
  const ping = ours.filter((f) => /PingFang/.test(f.base));
  assert(ping.length >= 5 && ping.every((f) => f.n <= 3001 && f.fsType === 4), 'PingFang subsets: ' + JSON.stringify(ping.map((f) => [f.n, f.fsType])));
  const txt = pdftext(out);
  for (const ch of Object.values(cjk)) assert(txt.includes(ch), 'CJK character not extracted: ' + ch.codePointAt(0).toString(16));
  pdfkitCheck(out, { 2: Object.values(cjk) });
  // fsType: 0, 4 and 8 embedded with their flags and the copyright; the rest pictures
  const carlitoCopyright = py(`import sys,json
from fontTools.ttLib import TTFont
print(json.dumps(TTFont(sys.argv[1])['name'].getDebugName(0)))`, 'renderer/fonts/Carlito-Regular.ttf');
  for (const fs of FS) {
    const f = ours.find((x) => x.base.endsWith('+Carlito-FsTest' + fs));
    if ([0, 4, 8].includes(fs)) {
      assert(f, `fsType ${fs}: not embedded`);
      assert(f.fsType === fs, `fsType ${fs}: the subset says ${f.fsType}`);
      assert(f.copyright === carlitoCopyright, `fsType ${fs}: copyright ${JSON.stringify(f.copyright)}`);
    } else assert(!f, `fsType ${fs}: embedded`);
  }
  const info = pageInfo(out, 2);
  // (the 5,000-character run is real text too)
  assert(info.images === 3, 'expected the three non-embeddable samples as pictures, got ' + info.images);
  // subset tags unique across the file (word_letter's copied fonts included)
  const tags = fonts.map((f) => f.base.match(/^\/([A-Z]{6})\+/)?.[1]).filter(Boolean);
  const dup = tags.filter((x, i) => tags.indexOf(x) !== i);
  assert(!dup.length, 'subset tags used twice: ' + dup.join(' '));
  assert(!t.errors().length, t.errors().join('\n'));
};
