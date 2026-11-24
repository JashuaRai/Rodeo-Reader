import { readFileSync, writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/invoice.pdf', { userData: `${TMP}lp-test-profile-` + Date.now() });
  const Y = (y) => 792 - y;
  // total
  await t.tool('text');
  await t.click(0, 525, Y(377));
  console.log('total:', JSON.stringify(await t.editorText()));
  await t.selectText('$7,304.19');
  await t.type('$12,480.00');
  await t.key('Escape');
  const o = await t.eval(() => { const ob = window.__ls.doc.pages[0].objects.at(-1); return { align: ob.align, right: ob.x + ob.w, label: ob.style.label }; });
  console.log('total obj', JSON.stringify(o));
  await t.shotRect('s5a_total', 0, 380, Y(425), 190, 65);
  // draw a signature in the modal
  await t.tool('sign');
  { const c = await t.pt(0, 300, 300); await t.win.mouse.click(c.x, c.y); } // no signature yet -> opens modal
  await t.win.waitForSelector('.sig-pad');
  const box = await t.win.locator('.sig-pad').boundingBox();
  const P = (fx, fy) => [box.x + fx * box.width, box.y + fy * box.height];
  const stroke = async (pts) => {
    await t.win.mouse.move(...P(...pts[0]));
    await t.win.mouse.down();
    for (const p of pts.slice(1)) await t.win.mouse.move(...P(...p), { steps: 3 });
    await t.win.mouse.up();
  };
  const wave = Array.from({ length: 30 }, (_, i) => [0.1 + i * 0.022, 0.55 + 0.18 * Math.sin(i / 2.2) - i * 0.004]);
  await stroke(wave);
  await stroke([[0.25, 0.3], [0.27, 0.5], [0.24, 0.72], [0.2, 0.78]]);
  await stroke([[0.12, 0.8], [0.4, 0.74], [0.85, 0.7]]);
  await t.win.screenshot({ path: OUT + 's5b_modal.png' });
  await t.win.click('[data-act=save]');
  await t.idle(500);
  // stamp it on the signature line, and twice more
  await t.click(0, 220, Y(112));
  await t.tool('sign'); // (each click places one)
  await t.click(0, 450, Y(150));
  await t.tool('sign');
  await t.click(0, 450, Y(230));
  const n = await t.eval(() => window.__ls.doc.pages[0].objects.filter((o) => o.signature).length);
  console.log('stamps:', n);
  await t.shotRect('s5c_stamped', 0, 40, Y(260), 540, 200);
  // photo cleanup of the signature photo
  const b64 = readFileSync('test/fixtures/signature_photo.jpg').toString('base64');
  const png = await t.eval(async (b64) => {
    const { cleanSignature } = await import('./js/signature.js');
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    const out = cleanSignature(bmp, { strength: 0.5, ink: 'original' });
    const c = document.createElement('canvas'); c.width = out.width; c.height = out.height;
    const x = c.getContext('2d'); x.fillStyle = '#ffd'; x.fillRect(0, 0, c.width, c.height); x.drawImage(out, 0, 0);
    return c.toDataURL('image/png').split(',')[1];
  }, b64);
  writeFileSync(OUT + 's5d_cleaned_sig.png', Buffer.from(png, 'base64'));
  await t.save(`${TMP}ls_s5.pdf`);
  console.log(t.errors().join('\n'));
  await t.close();
};
