// Combining PDFs with forms: a field name already used by an earlier source
// gets a suffix (both fields keep their own values) and that source's scripts
// follow the new names; document JavaScript is kept and merged (a function a
// later source declares again is renamed there, as an identifier on the
// script's syntax tree and only where it resolves to the global; in a
// document whose scripts don't parse or leave the plain subset the renamer
// handles no global is renamed, only field names follow, and Save shows a
// warning) and
// every other name tree and /AF is merged too; /CO merges in source order
// and loses fields that are gone (an empty one stays); widgets on pages left
// out of the output are dropped from their field.
import { qpdfCheck, addSource, addPatches, py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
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
  let out = `${TMP}ls_s58a.pdf`;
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
  out = `${TMP}ls_s58b.pdf`;
  await t.save(out);
  qpdfCheck(out);
  const b = fields(out);
  console.log(JSON.stringify(b));
  if (b.length !== 1 || b[0].pages.join() !== '0' || b[0].value !== 'BOTH PAGES') throw new Error('widget of the removed page kept: ' + JSON.stringify(b));
  await t.close();

  const calc = (pdf) => py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);af=p.Root.AcroForm
print(json.dumps(dict(fields={str(f.T):dict(v=str(f.V),js=str(f.AA.C.JS) if '/AA' in f else None) for f in af.Fields},co=[str(f.T) for f in af.get('/CO',[])],coInFields=all(any(c.objgen==f.objgen for f in af.Fields) for c in af.get('/CO',[])))))`, pdf);
  t = await launch('test/fixtures/struct_calc_a.pdf');
  await addSource(t, root + 'test/fixtures/struct_calc_b.pdf');
  out = `${TMP}ls_s58c.pdf`;
  await t.save(out);
  qpdfCheck(out);
  const c = calc(out);
  console.log(JSON.stringify(c));
  const f = c.fields;
  if (f.input?.v !== '5' || f.input_2?.v !== '7') throw new Error('values mixed up: ' + JSON.stringify(f));
  if (f.output.js !== 'event.value = this.getField("input").value * 2;') throw new Error('first source script changed: ' + f.output.js);
  if (f.output_2.js !== 'event.value = this.getField("input_2").value * 2;') throw new Error('renamed source script still reads the old field: ' + f.output_2.js);
  if (f.total_2.js !== 'AFSimple_Calculate("SUM", new Array ("input_2", "output_2"));') throw new Error('AFSimple field list not renamed: ' + f.total_2.js);
  if (c.co.join() !== 'output,total,output_2,total_2' || !c.coInFields) throw new Error('/CO not merged: ' + c.co);
  await t.close();

  // a calculated field baked away by an edit leaves /CO
  t = await launch('test/fixtures/struct_calc_a.pdf');
  await addPatches(t, 0, [{ x: 40, y: 160, w: 220, h: 50 }]); // over 'output' (pdf y 300-330)
  out = `${TMP}ls_s58d.pdf`;
  await t.save(out);
  qpdfCheck(out);
  const d = calc(out);
  console.log(JSON.stringify(d));
  if ('output' in d.fields || d.co.join() !== 'total' || !d.coInFields) throw new Error('/CO keeps a removed field: ' + JSON.stringify(d));
  await t.close();

  const docjs = (pdf) => py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);r=p.Root;af=r.AcroForm
js=r.Names.JavaScript.Names if '/Names' in r and '/JavaScript' in r.Names else []
print(json.dumps(dict(js={str(js[i]):str(js[i+1].JS) for i in range(0,len(js),2)},open='/OpenAction' in r,aa='/AA' in r,
  fields={str(f.T):str(f.AA.C.JS) if '/AA' in f else None for f in af.Fields},co=[str(f.T) for f in af.CO] if '/CO' in af else None)))`, pdf);
  const fx = (f) => root + 'test/fixtures/' + f;
  t = await launch('test/fixtures/struct_docjs_b.pdf');
  out = `${TMP}ls_s58e.pdf`;
  await t.save(out);
  qpdfCheck(out);
  const one = docjs(out);
  console.log(JSON.stringify(one));
  if (!one.js.helpers || !one.open || !one.aa) throw new Error('document JavaScript / open / close actions dropped: ' + JSON.stringify(one));
  if (!Array.isArray(one.co) || one.co.length) throw new Error('empty /CO not kept: ' + one.co);
  await t.close();
  t = await launch('test/fixtures/struct_docjs_a.pdf');
  await addSource(t, fx('struct_docjs_b.pdf'));
  out = `${TMP}ls_s58f.pdf`;
  await t.save(out);
  qpdfCheck(out);
  const two = docjs(out);
  console.log(JSON.stringify(two));
  if (two.js.helpers !== 'function doubleInput() { return this.getField("input").value * 2; }') throw new Error('first document script changed: ' + two.js.helpers);
  if (two.js['helpers (2)'] !== 'function doubleInput_2() { return this.getField("input_2").value * 2; }') throw new Error('second document script not merged/renamed: ' + two.js['helpers (2)']);
  if (two.fields.output !== 'event.value = doubleInput();' || two.fields.output_2 !== 'event.value = doubleInput_2();') throw new Error('calculations call the wrong helper: ' + JSON.stringify(two.fields));
  if (two.fields.total_2 !== 'AFSimple_Calculate("SUM", new Array ("output_2", "SUM_2"));') throw new Error('operation name renamed or field list not: ' + two.fields.total_2);
  await t.close();

  // a new name is clear of names a script spells with escapes too
  t = await launch('test/fixtures/struct_esc_a.pdf');
  await addSource(t, fx('struct_docjs_b.pdf'));
  out = `${TMP}ls_s58esc.pdf`;
  await t.save(out);
  qpdfCheck(out);
  const esc = docjs(out);
  if (esc.js['helpers (2)'] !== 'function doubleInput_3() { return this.getField("input").value * 2; }' || esc.fields.output !== 'event.value = doubleInput_3();') throw new Error('renamed to a name a script spells with an escape: ' + JSON.stringify(esc));
  await t.close();

  // a loop over getArray() values is renamed
  t = await launch('test/fixtures/struct_scope_a.pdf');
  await addSource(t, fx('struct_arr_b.pdf'));
  out = `${TMP}ls_s58arr.pdf`;
  await t.save(out);
  const arr = docjs(out);
  if (arr.js['helpers (2)'] !== 'function f_2(){ var fl = this.getField("output_2"); var a = fl.getArray(); var total = 0; for (var i = 0; i < a.length; i++) total += a[i].value; return total; }' || arr.fields.output_2 !== 'event.value = f_2();' || t.logs.some((l) => /Combined form scripts may conflict/.test(l))) throw new Error('getArray() loop not renamed: ' + JSON.stringify(arr));
  await t.close();

  // field names a script builds at run time can't follow a renamed field:
  // Save warns, also when no script name clashes; literal ones follow, also
  // in a template and a resetForm list
  for (const [file, want] of [['struct_dynfield_b.pdf', 'var k = "output"; function show(){ return getField(k).value; }'], ['struct_tplfield_b.pdf', 'function show(){ return getField(`output_2`).value; } function clear(){ this.resetForm(["output_2"]); }']]) {
    t = await launch('test/fixtures/struct_scope_a.pdf');
    await addSource(t, fx(file));
    out = `${TMP}ls_s58` + file;
    await t.save(out);
    const got = docjs(out);
    const warned = t.logs.some((l) => /Combined form fields were renamed \(output\), but a script may not follow: getField\(\.\.\.\) with a computed name/.test(l));
    if (got.js['helpers (2)'] !== want || warned !== file.startsWith('struct_dyn') || t.logs.some((l) => /Combined form scripts may conflict/.test(l))) throw new Error(`${file}: ${JSON.stringify(got.js)} warned ${warned}`);
    await t.close();
  }

  // with no clashing script names, a renamed field's scripts get the same
  // checks: what observes its name warns, setting its look doesn't
  for (const tag of ['targetname', 'name', 'alias', 'doc', 'arrname', 'computed', 'toggle']) {
    t = await launch('test/fixtures/struct_scope_a.pdf');
    await addSource(t, fx(`struct_obs_${tag}.pdf`));
    out = `${TMP}ls_s58obs_${tag}.pdf`;
    await t.save(out);
    const got = docjs(out);
    const warned = t.logs.some((l) => /Combined form fields were renamed \(output\), but a script may not follow/.test(l));
    if (warned !== (tag !== 'toggle') || !('output_2' in got.fields)) throw new Error(`obs ${tag}: warned ${warned} ${JSON.stringify(got.fields)}`);
    if (tag === 'toggle' && got.fields.output_2 !== 'this.getField("output_2").hidden = true; this.getField("output_2").readonly = true;') throw new Error('field look not renamed: ' + got.fields.output_2);
    await t.close();
  }

  // resetForm() with no list resets only its own document's fields once
  // forms are combined (a document without fields can't: Save warns)
  t = await launch('test/fixtures/struct_reset_a.pdf');
  await addSource(t, fx('struct_reset_b.pdf'));
  await addSource(t, fx('struct_reset_c.pdf'));
  out = `${TMP}ls_s58reset.pdf`;
  await t.save(out);
  const rs = docjs(out);
  const rsWarned = t.logs.some((l) => /may not follow the combined form: resetForm\(\) with no list would reset the other forms/.test(l));
  if (rs.js.helpers !== 'function clearA(){ this.resetForm(["input"]); }' || rs.js['helpers (2)'] !== 'function clearB(){ this.resetForm(["input_2", "other"]); }' || rs.js['helpers (3)'] !== 'function clearC(){ this.resetForm(); }' || !rsWarned) throw new Error('resetForm() not limited to its document: ' + JSON.stringify(rs.js) + ' warned ' + rsWarned);
  await t.close();

  // ... and a field baked away by an edit isn't listed
  t = await launch('test/fixtures/struct_reset_a.pdf');
  await addSource(t, fx('struct_reset_b.pdf'));
  const k = (await t.eval(() => window.__ls.doc.pages[1].width)) / 400;
  await addPatches(t, 1, [{ x: 40 * k, y: 115 * k, w: 120 * k, h: 40 * k }]); // over 'other' (pdf y 250-280)
  out = `${TMP}ls_s58resetbaked.pdf`;
  await t.save(out);
  const rb = docjs(out);
  if (rb.js['helpers (2)'] !== 'function clearB(){ this.resetForm(["input_2"]); }' || 'other' in rb.fields) throw new Error('baked field still reset: ' + JSON.stringify(rb));
  await t.close();

  // and in every action of the first document: open action, page open action, link
  t = await launch('test/fixtures/struct_resetoa_a.pdf');
  await addSource(t, fx('struct_reset_b.pdf'));
  out = `${TMP}ls_s58resetoa.pdf`;
  await t.save(out);
  const oa = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);pg=p.pages[0].obj
print(json.dumps([str(p.Root.OpenAction.JS),str(pg.AA.O.JS),[str(a.A.JS) for a in pg.Annots if a.Subtype=='/Link'][0]]))`, out);
  if (oa.join('|') !== Array(3).fill('this.resetForm(["input"]);').join('|')) throw new Error('first document actions not kept to its fields: ' + JSON.stringify(oa));
  await t.close();

  // ... and in its bookmarks
  t = await launch('test/fixtures/struct_bookmark_a.pdf');
  await addSource(t, fx('struct_reset_b.pdf'));
  out = `${TMP}ls_s58bookmark.pdf`;
  await t.save(out);
  const bm = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);print(json.dumps(str(p.Root.Outlines.First.A.JS)))`, out);
  if (bm !== 'this.resetForm(["input"]);') throw new Error('bookmark reset not kept to its document: ' + bm);
  await t.close();

  // a new name is clear of names the first document's open action uses
  t = await launch('test/fixtures/struct_oaname_a.pdf');
  await addSource(t, fx('struct_oaname_b.pdf'));
  out = `${TMP}ls_s58oaname.pdf`;
  await t.save(out);
  const on = docjs(out);
  if (on.js['helpers (2)'] !== 'function f_3(){return 20;}' || on.fields.output_2 !== 'event.value = f_3();') throw new Error('renamed to a name the open action uses: ' + JSON.stringify(on));
  await t.close();

  // globals declared outside a named script's own text clash too: the first
  // document's open action, a later named script's /Next action
  t = await launch('test/fixtures/struct_declopen_a.pdf');
  await addSource(t, fx('struct_oaname_b.pdf'));
  out = `${TMP}ls_s58declopen.pdf`;
  await t.save(out);
  const dop = docjs(out);
  if (dop.js.helpers !== 'function f_2(){return 20;}' || dop.fields.output_2 !== 'event.value = f_2();') throw new Error('global from the open action not seen: ' + JSON.stringify(dop));
  await t.close();
  t = await launch('test/fixtures/struct_jsx_a.pdf');
  await addSource(t, fx('struct_declnext_b.pdf'));
  out = `${TMP}ls_s58declnext.pdf`;
  await t.save(out);
  const dn = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);n=p.Root.Names.JavaScript.Names
print(json.dumps([str(n[3].Next.JS),[str(f.AA.C.JS) for f in p.Root.AcroForm.Fields if str(f.T)=='output_2'][0]]))`, out);
  if (dn.join('|') !== 'function f_2(){return 7;}|event.value = f_2();') throw new Error('global from a /Next action not seen: ' + JSON.stringify(dn));
  await t.close();

  // a global one source declares and another reads without declaring it:
  // declared later, the declaration is renamed and each keeps seeing what it
  // saw alone; read later, the read can't safely be renamed (it might be the
  // viewer's own): nothing is renamed and Save warns
  for (const [first, second, want, warn] of [
    ['struct_free_a.pdf', 'struct_free_b.pdf', { js: ['var total = 5;'], result: 'event.value = total;', result_2: 'event.value = typeof total === "undefined" ? 7 : total;' }, true],
    ['struct_free_b.pdf', 'struct_free_a.pdf', { js: ['var total_2 = 5;'], result: 'event.value = typeof total === "undefined" ? 7 : total;', result_2: 'event.value = total_2;' }, false],
  ]) {
    t = await launch('test/fixtures/' + first);
    await addSource(t, fx(second));
    out = `${TMP}ls_s58free.pdf`;
    await t.save(out);
    const fr = docjs(out);
    const got = { js: Object.values(fr.js), result: fr.fields.result, result_2: fr.fields.result_2 };
    const warned = t.logs.some((l) => /Combined form scripts may conflict: total \(it reads a name another document declares\)/.test(l));
    if (JSON.stringify(got) !== JSON.stringify(want) || warned !== warn) throw new Error(`${first} + ${second}: ${JSON.stringify(got)} warned ${warned}`);
    if (warn) {
      await t.close();
      continue;
    }
    const vm = await import('node:vm');
    const c = vm.createContext({ event: {} });
    for (const js of got.js) vm.runInContext(js, c);
    const vals = ['result', 'result_2'].map((k) => (vm.runInContext(got[k], c), c.event.value));
    if (vals.join() !== '7,5') throw new Error(`${first} + ${second} runs ${vals}`);
    await t.close();
  }

  // a host name no list has: a later var without a value keeps the host's
  // value alone, so it can't be renamed; read later, it isn't either
  for (const [first, second] of [['struct_scroll_a.pdf', 'struct_scroll_b.pdf'], ['struct_scroll_b.pdf', 'struct_scroll_a.pdf']]) {
    t = await launch('test/fixtures/' + first);
    await addSource(t, fx(second));
    out = `${TMP}ls_s58scroll.pdf`;
    await t.save(out);
    const sc2 = JSON.stringify(docjs(out));
    if (sc2.includes('scrollbars_2') || !t.logs.some((l) => /Combined form scripts may conflict: scrollbars/.test(l))) throw new Error(`${first} + ${second}: ${sc2}`);
    await t.close();
  }

  // a var another document script reads (or calls a function reading it), in
  // a source whose document scripts start calculations or with
  // NeedAppearances, can't be renamed whatever order scripts run in: Save warns
  for (const file of ['struct_order_b.pdf', 'struct_order2_b.pdf', 'struct_reorder_b.pdf', 'struct_calcfirst_b.pdf', 'struct_needapp_b.pdf']) {
    t = await launch('test/fixtures/struct_scope_a.pdf');
    await addSource(t, fx(file));
    out = `${TMP}ls_s58order.pdf`;
    await t.save(out);
    const od = JSON.stringify(docjs(out));
    if (od.includes('f_2') || !t.logs.some((l) => /Combined form scripts may conflict: f \(f may keep a value the viewer gives it until set\)/.test(l))) throw new Error(`${file}: ${od}`);
    await t.close();
  }

  // ... but a constant one in a document script, read by field calculations, is
  t = await launch('test/fixtures/struct_tax_a.pdf');
  await addSource(t, fx('struct_tax_b.pdf'));
  out = `${TMP}ls_s58tax.pdf`;
  await t.save(out);
  const tx = docjs(out);
  if (JSON.stringify([tx.js.rates, tx.js['rates (2)'], tx.fields.price, tx.fields.price_2]) !== JSON.stringify(['var TAX = 0.1;', 'var TAX_2 = 0.08;', 'event.value = 100 * TAX;', 'event.value = 100 * TAX_2;']) || t.logs.some((l) => /Combined form/.test(l))) throw new Error('constant var not renamed: ' + JSON.stringify(tx));
  {
    const vm = await import('node:vm');
    const c = vm.createContext({ event: {} });
    for (const js of [tx.js.rates, tx.js['rates (2)']]) vm.runInContext(js, c);
    const vals = [tx.fields.price, tx.fields.price_2].map((js) => (vm.runInContext(js, c), Math.round(c.event.value)));
    if (vals.join() !== '10,8') throw new Error('constant var renamed wrongly: ' + vals);
  }
  await t.close();

  // ... unless another source's document script starts calculations or its
  // form has NeedAppearances: they can run this one's before it is set
  for (const first of ['struct_taxtrig_a.pdf', 'struct_taxneed_a.pdf']) {
    t = await launch('test/fixtures/' + first);
    await addSource(t, fx('struct_tax_b.pdf'));
    out = `${TMP}ls_s58taxother.pdf`;
    await t.save(out);
    const to = JSON.stringify(docjs(out));
    if (to.includes('TAX_2') || !t.logs.some((l) => /Combined form scripts may conflict: TAX/.test(l))) throw new Error(`${first} + struct_tax_b.pdf: ${to}`);
    await t.close();
  }

  // a standard name one document binds (var Math;) isn't renamed in either:
  // Save warns
  for (const [first, second, name] of [['struct_stdmath_a.pdf', 'struct_stdmath_b.pdf', 'Math'], ['struct_stdmath_b.pdf', 'struct_stdmath_a.pdf', 'Math'], ['struct_stdparse_a.pdf', 'struct_stdparse_b.pdf', 'parseInt'], ...['Intl', 'Uint8Array', 'WeakRef', 'border', 'position', 'cursor'].flatMap((g) => [[`struct_std${g}_a.pdf`, `struct_std${g}_b.pdf`, g], [`struct_std${g}_b.pdf`, `struct_std${g}_a.pdf`, g]])]) {
    t = await launch('test/fixtures/' + first);
    await addSource(t, fx(second));
    out = `${TMP}ls_s58std.pdf`;
    await t.save(out);
    const sd = docjs(out);
    const text = JSON.stringify(sd);
    if (text.includes(name + '_2') || !t.logs.some((l) => /Combined form scripts may (conflict|affect)/.test(l))) throw new Error(`${first} + ${second}: ${text}`);
    await t.close();
  }

  // the first document's scripts are checked too once another brings a form
  // (alone, nothing is said)
  for (const merge of [false, true]) {
    t = await launch('test/fixtures/struct_evalreset_a.pdf');
    if (merge) await addSource(t, fx('struct_reset_b.pdf'));
    out = `${TMP}ls_s58evalreset.pdf`;
    await t.save(out);
    const warned = t.logs.some((l) => /Combined form scripts may affect the other combined forms/.test(l));
    if (warned !== merge) throw new Error(`eval reset in the first document, merged ${merge}: warned ${warned}`);
    await t.close();
  }

  // a template field list is a list too
  t = await launch('test/fixtures/struct_scope_a.pdf');
  await addSource(t, fx('struct_tplsum_b.pdf'));
  out = `${TMP}ls_s58tplsum.pdf`;
  await t.save(out);
  const ts = docjs(out);
  if (ts.fields.total !== 'AFSimple_Calculate("SUM", `output_2,other`);') throw new Error('template field list not followed: ' + JSON.stringify(ts.fields));
  await t.close();

  // a field name with a comma is one name to getField; in an AFSimple_Calculate
  // string list it can't be told apart: Save warns
  for (const [file, want, warn] of [['struct_comma_b.pdf', 'event.value = this.getField("input,other_2").value;', false], ['struct_comma_c.pdf', 'AFSimple_Calculate("SUM", "input,other");', true]]) {
    t = await launch('test/fixtures/struct_comma_a.pdf');
    await addSource(t, fx(file));
    out = `${TMP}ls_s58` + file;
    await t.save(out);
    const cm = docjs(out);
    const warned = t.logs.some((l) => /a field whose name has a comma/.test(l));
    if (cm.fields.result !== want || !('input,other_2' in cm.fields) || warned !== warn) throw new Error(`${file}: ${JSON.stringify(cm.fields)} warned ${warned}`);
    await t.close();
  }

  // a clashing toString (a name objects look up themselves) is not renamed
  t = await launch('test/fixtures/struct_bail_reserved.pdf');
  await addSource(t, fx('struct_bail_reserved.pdf'));
  out = `${TMP}ls_s58res.pdf`;
  await t.save(out);
  const res = docjs(out);
  if (res.js['helpers (2)'] !== 'function toString(){return "x";} var result=1;' || !t.logs.some((l) => /toString is a name objects or the document use/.test(l))) throw new Error('clashing toString renamed or no warning: ' + JSON.stringify(res.js));
  await t.close();

  // colliding top-level names: renamed as identifiers, not as properties or keys
  t = await launch('test/fixtures/struct_js_a.pdf');
  await addSource(t, fx('struct_js_b.pdf'));
  out = `${TMP}ls_s58g.pdf`;
  await t.save(out);
  qpdfCheck(out);
  const j = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);r=p.Root;n=r.Names
pairs=lambda t:[str(t.Names[i]) for i in range(0,len(t.Names),2)]
print(json.dumps(dict(js=[str(n.JavaScript.Names[i+1].JS) for i in range(0,len(n.JavaScript.Names),2)],
  calc={str(f.T):str(f.AA.C.JS) for f in r.AcroForm.Fields if '/AA' in f},
  files=pairs(n.EmbeddedFiles),ap=pairs(n.AP) if '/AP' in n else [],af=len(r.get('/AF',[])))))`, out);
  console.log(JSON.stringify(j));
  if (j.js[1] !== 'function twice_2() { return 20; } var obj = { twice: 7 }; // twice()') throw new Error('second script renamed wrongly: ' + j.js[1]);
  const vm = await import('node:vm');
  const values = { input: 5, input_2: 9 };
  const ctxJs = vm.createContext({ event: {}, getField: (n) => ({ value: values[n] }) });
  for (const js of j.js) vm.runInContext(js.replaceAll('this.getField', 'getField'), ctxJs);
  const run = (name) => (vm.runInContext(j.calc[name], ctxJs), ctxJs.event.value);
  const got = [run('output'), run('output_2')];
  if (got.join() !== '10,27') throw new Error('calculations give ' + got + ', expected 10,27');
  if (j.files.join() !== 'notes.txt,notes.txt (2)' || j.ap.join() !== 'stampB' || j.af !== 1) throw new Error('name trees / associated files not merged: ' + JSON.stringify(j));
  await t.close();

  // what a regex renamer breaks: regex after if(...), ${...}, a call in
  // another function, shorthand {g}; and a new name must not be one a script uses
  t = await launch('test/fixtures/struct_jsx_a.pdf');
  await addSource(t, fx('struct_jsx_b.pdf'));
  out = `${TMP}ls_s58h.pdf`;
  await t.save(out);
  qpdfCheck(out);
  const x = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);r=p.Root;n=r.Names.JavaScript.Names
print(json.dumps(dict(js=[str(n[i+1].JS) for i in range(0,len(n),2)],calc={str(f.T):str(f.AA.C.JS) for f in r.AcroForm.Fields if '/AA' in f})))`, out);
  console.log(JSON.stringify(x));
  const cx = vm.createContext({ event: {} });
  for (const js of x.js) vm.runInContext(js, cx);
  const calcs = ['output', 'output_2'].map((k) => (vm.runInContext(x.calc[k], cx), cx.event.value));
  const got2 = [calcs.join(), cx.g, cx.r1, cx.r2, cx.r3].join(' | ');
  if (got2 !== '10,119 | 1 | 20 | <20[20]> | 7,20,20') throw new Error('combined scripts run wrong: ' + got2);
  if (!x.js[1].includes('function h(){return f_3();}')) throw new Error('call inside another function not renamed: ' + x.js[1]);
  if (!/\bf_3\(/.test(x.calc.output_2)) throw new Error('new name not clear of names in use: ' + x.calc.output_2);
  await t.close();

  // parsed, not tokenized: what the old tokenizer missed runs the same after renaming;
  // a document whose script doesn't parse is left exactly as it was
  t = await launch('test/fixtures/struct_jsx_a.pdf');
  await addSource(t, fx('struct_jsy_b.pdf'));
  await addSource(t, fx('struct_jsz.pdf'));
  out = `${TMP}ls_s58i.pdf`;
  await t.save(out);
  qpdfCheck(out);
  const y = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);r=p.Root;n=r.Names.JavaScript.Names
print(json.dumps(dict(js=[str(n[i+1].JS) for i in range(0,len(n),2)],calc={str(f.T):str(f.AA.C.JS) for f in r.AcroForm.Fields if '/AA' in f})))`, out);
  console.log(JSON.stringify(y));
  if (y.js[2] !== 'function f(){return 30;} var = ;' || y.calc.output_3 !== 'event.value = f();') throw new Error('unparseable document changed: ' + JSON.stringify(y));
  const cy = vm.createContext({ event: {} });
  for (const js of y.js.slice(0, 2)) vm.runInContext(js, cy);
  const ys = ['output', 'output_2'].map((k) => (vm.runInContext(y.calc[k], cy), cy.event.value));
  if ([ys.join(), cy.r3].join(' | ') !== '10,20 | true,f,3,4,6,5') throw new Error('parsed renames run wrong: ' + [ys.join(), cy.r3].join(' | '));
  await t.close();

  // scope: only what resolves to the global is renamed (parameters and catch
  // bindings of the same name are not)
  t = await launch('test/fixtures/struct_scope_a.pdf');
  await addSource(t, fx('struct_scope_b.pdf'));
  out = `${TMP}ls_s58j.pdf`;
  await t.save(out);
  const sc = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);r=p.Root;n=r.Names.JavaScript.Names
print(json.dumps(dict(js=[str(n[i+1].JS) for i in range(0,len(n),2)],calc={str(f.T):str(f.AA.C.JS) for f in r.AcroForm.Fields if '/AA' in f})))`, out);
  console.log(JSON.stringify(sc));
  const cs = vm.createContext({ event: {} });
  for (const js of sc.js) vm.runInContext(js, cs);
  const sv = ['output', 'output_2'].map((k) => (vm.runInContext(sc.calc[k], cs), cs.event.value));
  if ([sv.join(), cs.r].join(' | ') !== '11,22 | 7,5,20,2') throw new Error('scoped renames run wrong: ' + [sv.join(), cs.r].join(' | '));
  await t.close();
  // eval can see any name: that document isn't renamed, and Save says so
  t = await launch('test/fixtures/struct_scope_a.pdf');
  await addSource(t, fx('struct_scope_c.pdf'));
  out = `${TMP}ls_s58k.pdf`;
  await t.save(out);
  const ev = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);n=p.Root.Names.JavaScript.Names
print(json.dumps([str(n[i+1].JS) for i in range(0,len(n),2)]))`, out);
  if (ev[1] !== 'var f = 30; var r2 = eval("f");') throw new Error('script using eval renamed: ' + ev[1]);
  if (!t.logs.some((l) => /Combined form scripts may conflict/.test(l))) throw new Error('no warning about the unrenamed clash');
  await t.close();

  // in scripts outside the subset the renamer handles no identifier changes,
  // only getField("output") follows the renamed field, with a warning; through
  // Save (commands.save) it's a message that stays up
  for (const name of ['defaults', 'strict', 'computedthis', 'indirecteval', 'destructuring', 'forof', 'getter', 'klass', 'alias', 'globalthis', 'catchpattern', 'viewer', 'fields', 'dynkey', 'dynname', 'method', 'jsx', 'jsy', 'proto', 'protoset', 'appkey', 'apptimer', 'constructed', 'ctor', 'fname', 'fstring', 'ftostring', 'fjoin', 'fconcat', 'falias', 'ftypeof', 'fcond', 'fhelper', 'fhelpernum', 'fnarg', 'asgstring', 'asgarg', 'asgarray', 'asgobject', 'asgreturn', 'asgchain', 'asgseq', 'asgarrow', 'thisprop', 'escaped', 'strescape', 'coerce', 'forin', 'spread', 'fieldvalue', 'source', 'fieldalias', 'fieldassign', 'eventkey', 'eventsource', 'inalias', 'inevent', 'inop', 'deleteop', 'arrname', 'arrdoc', 'arridx', 'arralias', 'blockvar', 'uninit', 'readfirst', 'selfinit', 'calcnow', 'fieldwritefirst', 'purethrow', 'coerceprefix', 'coerceunary', 'targetname', 'alerttarget', 'eventunknown', 'fieldkey', 'fieldconcat', 'fieldtemplate', 'resetkey', 'sumvar']) {
    t = await launch('test/fixtures/struct_scope_a.pdf');
    await addSource(t, fx(`struct_bail_${name}.pdf`));
    out = `${TMP}ls_s58_bail_${name}.pdf`;
    let shown = null;
    if (name === 'defaults') {
      await t.eval((p) => { window.__ls.doc.savePath = p; }, out);
      if (!(await t.eval(() => window.__ls.commands.save()))) throw new Error('save failed');
      shown = await t.eval(() => ({ modal: document.querySelector('#modal-root .modal h2')?.textContent || '', toast: document.getElementById('toast').textContent }));
    } else await t.save(out);
    const before = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);n=p.Root.Names.JavaScript.Names
print(json.dumps([str(n[i+1].JS) for i in range(0,len(n),2)]))`, fx(`struct_bail_${name}.pdf`))[0];
    const after = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);n=p.Root.Names.JavaScript.Names
print(json.dumps([str(n[i+1].JS) for i in range(0,len(n),2)]))`, out)[1];
    if (after !== before.replace('getField("output")', 'getField("output_2")')) throw new Error(`${name}: script outside the subset changed: ${after}`);
    if (name === 'fields' && after === before) throw new Error('fields: getField("output") did not follow the renamed field');
    if (!t.logs.some((l) => /Combined form scripts may conflict/.test(l))) throw new Error(`${name}: no warning`);
    if (shown && (!/Combined form scripts may conflict/.test(shown.modal) || !/^Saved /.test(shown.toast))) throw new Error('Save did not show the warning: ' + JSON.stringify(shown));
    await t.close();
  }
  console.log('ok merged forms');
};
