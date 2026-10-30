// Combining PDFs with forms: a field name already used by an earlier source
// gets a suffix (both fields keep their own values), and widgets on pages left
// out of the output are dropped from their field.
import { qpdfCheck, addSource, py } from '../pdfcheck.mjs';
const root = new URL('../../', import.meta.url).pathname;
const fields = (pdf) => py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);pages=[pg.obj.objgen for pg in p.pages]
out=[]
for f in p.Root.AcroForm.Fields:
  kids=f.Kids if '/Kids' in f else [f]
  out.append(dict(name=str(f.T),value=str(f.get('/V','')),pages=[pages.index(k.P.objgen) if '/P' in k and k.P.objgen in pages else None for k in kids]))
print(json.dumps(out))`, pdf);
export default async ({ launch }) => {
  let t = await launch('test/fixtures/struct_forms.pdf');
  await addSource(t, root + 'test/fixtures/struct_forms.pdf', [0, 1]);
  let out = '/tmp/ls_s58a.pdf';
  await t.save(out);
  qpdfCheck(out);
  const a = fields(out);
  console.log(JSON.stringify(a));
  const names = a.map((f) => f.name);
  if (new Set(names).size !== names.length) throw new Error('duplicate field names: ' + names);
  if (names.sort().join() !== 'erase,erase_2,keep,keep_2,page2,page2_2') throw new Error('field names: ' + names);
  const where = Object.fromEntries(a.map((f) => [f.name, f.pages.join()]));
  if (where.keep !== '0' || where.keep_2 !== '2' || where.page2 !== '1' || where.page2_2 !== '3') throw new Error('fields not on their own pages: ' + JSON.stringify(where));
  await t.close();

  t = await launch('test/fixtures/struct_kids.pdf');
  await t.eval(() => { window.__ls.doc.pages = window.__ls.doc.pages.slice(0, 1); });
  out = '/tmp/ls_s58b.pdf';
  await t.save(out);
  qpdfCheck(out);
  const b = fields(out);
  console.log(JSON.stringify(b));
  if (b.length !== 1 || b[0].pages.join() !== '0' || b[0].value !== 'BOTH PAGES') throw new Error('widget of the removed page kept: ' + JSON.stringify(b));
  console.log('ok merged forms');
};
