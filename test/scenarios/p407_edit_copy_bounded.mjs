// A long Edit Text session: the edit copy keeps what it read of the last 150 pages used, not of every
// page (it grew for as long as the Text tool was used, towards the 4 GB the page's heap may have).
// A page it let go reads the same again; one inside the bound keeps its lists.
import { makeEditPacket } from '../gen/make_editpacket.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const t = await launch(await makeEditPacket(TMP + 'editpacket190.pdf', 190));
  const r = await t.eval(async () => {
    const { textOpBoxes, editPage } = await import('./js/pdfengine.js');
    const pages = window.__ls.doc.pages;
    const plain = (b) => JSON.stringify(b.map((x) => [x.op, x.x0, x.y0, x.x1, x.y1, x.ord, x.form, x.allUni]));
    const first = plain(await textOpBoxes(pages[2]));
    for (const p of pages) await textOpBoxes(p);
    await new Promise((r) => setTimeout(r, 500));
    // (asked for oldest last: looking at one uses it)
    const kept = [];
    for (const i of [189, 120, 60, 2]) {
      const p2 = await editPage(pages[i]);
      kept.push([i, !!p2._lsTextOps, p2._intentStates.size]);
    }
    return { kept, same: plain(await textOpBoxes(pages[2])) === first };
  });
  console.log('p407', JSON.stringify(r));
  const errs = t.errors();
  await t.close();
  const bad = r.kept.filter(([i, ops, lists]) => (i >= 45) !== (ops && lists > 0));
  if (bad.length) throw new Error('pages kept or let go wrongly: ' + JSON.stringify(r.kept));
  if (!r.same) throw new Error('a page let go did not read the same again');
  if (errs.length) throw new Error(errs.join('\n'));
};
