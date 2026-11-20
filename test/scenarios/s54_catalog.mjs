// Document-level entries survive Save: document info, form field values, output intents, language, viewer
// preferences, XMP metadata, bookmarks and named destinations (pointing at the
// output pages), page labels (only while the pages are unchanged); open
// actions and links to a page that was removed go (also by name); a later
// document's renamed named destinations are followed by its own links, and its
// links to a destination it lost go; links to other files and the web stay.
import { qpdfCheck, py, addPatches, addSource } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const root = new URL('../../', import.meta.url).pathname;
const check = (pdf) => py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);r=p.Root
o={k:(k in r) for k in ['/OutputIntents','/Lang','/ViewerPreferences','/Metadata','/PageLabels','/MarkInfo','/Outlines']}
pages=[pg.obj.objgen for pg in p.pages]
def at(d): return pages.index(d[0].objgen) if isinstance(d[0], pikepdf.Dictionary) and d[0].objgen in pages else None
o['dest']=at(r.Names.Dests.Names[1]) if '/Names' in r else None
o['outline']=at(r.Outlines.First.Dest) if '/Outlines' in r else None
o['title']=str(p.docinfo.get('/Title',''))
oa=r.get('/OpenAction')
o['open']=None if oa is None else (pages.index(oa[0].objgen) if isinstance(oa[0], pikepdf.Dictionary) and oa[0].objgen in pages else 'dead')
o['links']=[sum(1 for a in pg.obj.get('/Annots',[]) if a.get('/Subtype')=='/Link' and '/A' in a and a.A.get('/S')=='/GoTo') for pg in p.pages]
o['keep']=str(next((f.get('/V','') for f in r.AcroForm.Fields if str(f.T)=='keep'), '')) if '/AcroForm' in r else ''
print(json.dumps(o))`, pdf);
export default async ({ launch }) => {
  let t = await launch('test/fixtures/struct_forms.pdf');
  await addPatches(t, 0, [{ x: 300, y: 20, w: 20, h: 20 }]);
  await t.save(`${TMP}ls_s54a.pdf`);
  await t.save(`${TMP}ls_s54f.pdf`, true);
  await t.eval(() => { const d = window.__ls.doc; d.pages = d.pages.slice(1); });
  await t.save(`${TMP}ls_s54b.pdf`);
  for (const f of ['a', 'f', 'b']) qpdfCheck(`${TMP}ls_s54${f}.pdf`);
  const a = check(`${TMP}ls_s54a.pdf`), f = check(`${TMP}ls_s54f.pdf`), b = check(`${TMP}ls_s54b.pdf`);
  console.log(JSON.stringify({ a, f, b }));
  for (const [name, r] of [['save', a], ['flattened', f]]) {
    for (const k of ['/OutputIntents', '/Lang', '/ViewerPreferences', '/Metadata', '/PageLabels']) if (!r[k]) throw new Error(`${name}: ${k} dropped`);
    if (r['/MarkInfo']) throw new Error(`${name}: /MarkInfo kept without a structure tree`);
  }
  if (a.title !== 'Structure fixture' || b.title !== 'Structure fixture') throw new Error('document title lost: ' + a.title);
  if (a.keep !== 'KEEP ME') throw new Error('form field value lost: ' + a.keep);
  // page 1 removed: the open action and the link to it go, nothing points at null
  if (a.open !== 0 || b.open !== null) throw new Error(`open action: ${a.open} / after removing its page ${b.open}`);
  if (a.links.join() !== '0,1' || b.links.join() !== '0') throw new Error('link to a removed page kept: ' + b.links);
  if (a.dest !== 1 || a.outline !== 1) throw new Error(`named destination / bookmark lost or not on output page 2: ${a.dest} ${a.outline}`);
  if (b['/PageLabels']) throw new Error('page labels kept after a page was removed');
  if (!b['/OutputIntents'] || !b['/Lang']) throw new Error('catalog entries lost after removing a page');
  await t.close();

  // named destinations: a later document's renamed keys are followed by its links
  const dests = (pdf) => py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);r=p.Root;pages=[pg.obj.objgen for pg in p.pages]
at=lambda d:pages.index(d[0].objgen) if isinstance(d,pikepdf.Array) and isinstance(d[0],pikepdf.Dictionary) and d[0].objgen in pages else None
nt=r.Names.Dests.Names if '/Names' in r and '/Dests' in r.Names else []
links=[[str(a.A.D) if '/A' in a else str(a.Dest) for a in pg.obj.get('/Annots',[])] for pg in p.pages]
oa=r.get('/OpenAction')
print(json.dumps(dict(tree={str(nt[i]):at(nt[i+1]) for i in range(0,len(nt),2)},dict={str(k)[1:]:at(v) for k,v in r.get('/Dests',{}).items()},links=links,open=str(oa.D) if oa is not None else None)))`, pdf);
  t = await launch('test/fixtures/struct_dest_a.pdf');
  await addSource(t, root + 'test/fixtures/struct_dest_b.pdf', [0, 1]);
  await t.save(`${TMP}ls_s54c.pdf`);
  qpdfCheck(`${TMP}ls_s54c.pdf`);
  const m = dests(`${TMP}ls_s54c.pdf`);
  console.log(JSON.stringify(m));
  if (JSON.stringify(m.tree) !== '{"target":1,"target (2)":3}' || JSON.stringify(m.dict) !== '{"chapter":1,"chapter (2)":3}') throw new Error('destinations not merged: ' + JSON.stringify(m));
  if (JSON.stringify(m.links) !== '[["target","/chapter"],[],["target (2)","/chapter (2)"],[]]') throw new Error("second document's links don't follow its renamed destinations: " + JSON.stringify(m.links));
  if (m.open !== 'target') throw new Error('open action: ' + m.open);
  await t.close();
  // the named page removed: the named open action and the links to it go
  t = await launch('test/fixtures/struct_dest_a.pdf');
  await t.eval(() => { window.__ls.doc.pages = window.__ls.doc.pages.slice(0, 1); });
  await t.save(`${TMP}ls_s54d.pdf`);
  qpdfCheck(`${TMP}ls_s54d.pdf`);
  const g = dests(`${TMP}ls_s54d.pdf`);
  console.log(JSON.stringify(g));
  if (g.open !== null || g.links[0].length || Object.keys(g.tree).length || Object.keys(g.dict).length) throw new Error('named destinations to a removed page kept: ' + JSON.stringify(g));
  await t.close();
  // the second document comes without its named page: its links go, never to the first document's 'target'
  t = await launch('test/fixtures/struct_dest_a.pdf');
  await addSource(t, root + 'test/fixtures/struct_dest_b.pdf', [0]);
  await t.save(`${TMP}ls_s54e.pdf`);
  const h = dests(`${TMP}ls_s54e.pdf`);
  console.log(JSON.stringify(h));
  if (JSON.stringify(h.links) !== '[["target","/chapter"],[],[]]' || JSON.stringify(h.tree) !== '{"target":1}') throw new Error('dead link retargeted to another document: ' + JSON.stringify(h));
  await t.close();
  // links to other files and the web survive an unchanged Save
  t = await launch('test/fixtures/struct_remote.pdf');
  await t.save(`${TMP}ls_s54f.pdf`);
  const remote = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);print(json.dumps([str(a.A.S) for a in p.pages[0].obj.get('/Annots',[])]))`, `${TMP}ls_s54f.pdf`);
  if (remote.join() !== '/GoToR,/URI,/Launch') throw new Error('external links dropped: ' + remote);
  console.log('ok catalog entries');
};
