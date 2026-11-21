// A scan the page classifier can't reach (four forms deep) makes Save survey the
// page as before (integ review r2, finding 6): a stamp over it is saved as a
// picture like on any scan, not as real text. (Page 15: one the app hasn't surveyed.)
import { execFileSync } from 'node:child_process';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev2_placements.pdf');
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { tl: 'PROBEMARK' }, margins: { top: 2, left: 40 / 72 }, size: 18, from: 15, to: 15 }));
  await t.idle(300);
  const out = OUT + 'p255.pdf';
  await t.save(out);
  const r = JSON.parse(execFileSync(new URL('../.venv/bin/python', import.meta.url).pathname, ['-c', `import sys,json,pikepdf
pdf=pikepdf.open(sys.argv[1]); pg=pdf.pages[14]
x=pg.obj.Resources.get('/XObject') or {}
print(json.dumps({'images':sum(1 for k,v in x.items() if v.get('/Subtype')=='/Image')}))`, out], { encoding: 'utf8' }));
  console.log(JSON.stringify(r));
  assert(r.images === 1, 'the stamp over the deep scan was not saved as a picture: ' + JSON.stringify(r));
  await t.close();
};
