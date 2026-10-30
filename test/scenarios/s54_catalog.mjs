// Document-level entries survive Save: document info, form field values, output intents, language, viewer
// preferences, XMP metadata, bookmarks and named destinations (pointing at the
// output pages), page labels (only while the pages are unchanged).
import { qpdfCheck, py, addPatches } from '../pdfcheck.mjs';
const check = (pdf) => py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);r=p.Root
o={k:(k in r) for k in ['/OutputIntents','/Lang','/ViewerPreferences','/Metadata','/PageLabels','/MarkInfo','/Outlines']}
pages=[pg.obj.objgen for pg in p.pages]
def at(d): return pages.index(d[0].objgen) if isinstance(d[0], pikepdf.Dictionary) and d[0].objgen in pages else None
o['dest']=at(r.Names.Dests.Names[1]) if '/Names' in r else None
o['outline']=at(r.Outlines.First.Dest) if '/Outlines' in r else None
o['title']=str(p.docinfo.get('/Title',''))
o['keep']=str(next((f.get('/V','') for f in r.AcroForm.Fields if str(f.T)=='keep'), '')) if '/AcroForm' in r else ''
print(json.dumps(o))`, pdf);
export default async ({ launch }) => {
  const t = await launch('test/fixtures/struct_forms.pdf');
  await addPatches(t, 0, [{ x: 300, y: 20, w: 20, h: 20 }]);
  await t.save('/tmp/ls_s54a.pdf');
  await t.save('/tmp/ls_s54f.pdf', true);
  await t.eval(() => { const d = window.__ls.doc; d.pages = d.pages.slice(1); });
  await t.save('/tmp/ls_s54b.pdf');
  for (const f of ['a', 'f', 'b']) qpdfCheck(`/tmp/ls_s54${f}.pdf`);
  const a = check('/tmp/ls_s54a.pdf'), f = check('/tmp/ls_s54f.pdf'), b = check('/tmp/ls_s54b.pdf');
  console.log(JSON.stringify({ a, f, b }));
  for (const [name, r] of [['save', a], ['flattened', f]]) {
    for (const k of ['/OutputIntents', '/Lang', '/ViewerPreferences', '/Metadata', '/PageLabels']) if (!r[k]) throw new Error(`${name}: ${k} dropped`);
    if (r['/MarkInfo']) throw new Error(`${name}: /MarkInfo kept without a structure tree`);
  }
  if (a.title !== 'Structure fixture' || b.title !== 'Structure fixture') throw new Error('document title lost: ' + a.title);
  if (a.keep !== 'KEEP ME') throw new Error('form field value lost: ' + a.keep);
  if (a.dest !== 1 || a.outline !== 1) throw new Error(`named destination / bookmark lost or not on output page 2: ${a.dest} ${a.outline}`);
  if (b['/PageLabels']) throw new Error('page labels kept after a page was removed');
  if (!b['/OutputIntents'] || !b['/Lang']) throw new Error('catalog entries lost after removing a page');
  console.log('ok catalog entries');
};
