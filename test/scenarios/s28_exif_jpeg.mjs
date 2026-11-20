// JPEGs with mirrored/rotated EXIF orientation (2, 4, 5, 7, plus 6): Save in
// place writes upright pixels, and reopening shows the same picture, same size.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
const root = new URL('../..', import.meta.url).pathname;
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = `${TMP}ls-s28/`;
// little-endian EXIF APP1 with a single Orientation tag
const app1 = (o) => Buffer.from('ffe10022' + '457869660000' + '49492a0008000000' + '0100' + '120103000100' + '0000' + o + '00' + '0000' + '00000000', 'hex');

export default async ({ launch }) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  const jpg = readFileSync(root + 'test/fixtures/signature_photo.jpg');
  // size + a coarse 8x8 colour grid of what's on screen
  const look = (t) => t.eval(() => {
    const c = window.__ls.current.source.canvas, g = document.createElement('canvas');
    g.width = g.height = 8;
    g.getContext('2d').drawImage(c, 0, 0, 8, 8);
    return { w: c.width, h: c.height, px: [...g.getContext('2d').getImageData(0, 0, 8, 8).data] };
  });
  const dims = {};
  for (const o of ['02', '04', '05', '07', '06']) {
    const f = `${dir}o${o}.jpg`;
    writeFileSync(f, Buffer.concat([jpg.subarray(0, 2), app1(o), jpg.subarray(2)]));
    let t = await launch(f);
    await t.app.evaluate(({ dialog }) => (dialog.showSaveDialog = async () => { throw new Error('unexpected dialog'); }));
    const before = await look(t);
    dims[o] = [before.w, before.h];
    assert(await t.eval(() => window.__ls.commands.save()), `orientation ${o}: save`);
    await t.close();
    t = await launch(f, { timeout: 90000 }); // reopening can be slow when other runs load the machine
    const after = await look(t);
    await t.close();
    const d = before.px.reduce((n, v, i) => n + Math.abs(v - after.px[i]), 0) / before.px.length;
    assert(before.w === after.w && before.h === after.h && d < 6, `orientation ${o}: reopened differently ${JSON.stringify({ before: [before.w, before.h], after: [after.w, after.h], d })}`);
  }
  // the tag really applied: 5/6/7 turn the picture on its side, 2/4 don't
  for (const o of ['05', '06', '07']) assert(String(dims[o]) === String([...dims['02']].reverse()), 'orientation applied: ' + JSON.stringify(dims));
  console.log('s28 ok', JSON.stringify(dims));
};
