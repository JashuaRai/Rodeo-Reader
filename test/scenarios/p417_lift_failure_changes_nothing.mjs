// A lasso or rectangle lift whose picture cannot be made (the fill of the hole fails, or its worker
// dies; a render fails) changes nothing: the printed text it held is still on the page and in the
// saved file, no Undo step, not Edited, the selection still there, and it is said. The next lift of
// the same selection works. The same for Erase.
// (Before: the patches that take the text off the page were in, its text objects never landed.)
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { assert } from './lib_editboxes.mjs';
import { mouse } from './lib_marquee.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
  // textured artwork (a fill from the texture around it) with text printed on it
  const W = 400, H = 200, raw = Buffer.alloc(W * H * 3);
  let s = 7;
  for (let i = 0; i < W * H; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const x = i % W, y = (i / W) | 0, n = (s >> 16) % 60, b = ((x >> 4) + (y >> 4)) & 1 ? 190 : 120;
    raw.set([b + n, b, 140 + n], i * 3);
  }
  const ppm = TMP + 'p417.ppm';
  writeFileSync(ppm, Buffer.concat([Buffer.from(`P6 ${W} ${H} 255\n`), raw]));
  execFileSync('sips', ['-s', 'format', 'png', ppm, '--out', TMP + 'p417.png'], { stdio: 'ignore' });
  p.drawImage(await d.embedPng((await import('node:fs')).readFileSync(TMP + 'p417.png')), { x: 60, y: 560, width: 400, height: 200 });
  p.drawText('Printed on the artwork', { x: 150, y: 660, size: 14, font: f });
  p.drawText('A line elsewhere', { x: 60, y: 300, size: 11, font: f });
  const src = TMP + 'p417.pdf';
  writeFileSync(src, await d.save());
  const t = await launch(src, { userData: TMP + 'profile-p417' }), m = await mouse(t);
  const state = () => t.eval(() => { const a = window.__ls, p = a.doc.pages[0]; return JSON.stringify({ layers: p.layers.length, objects: p.objects.length, undo: a.history.undoStack.length, dirty: a.features.docDirty(a.doc), sel: !!a.sel }); });
  const toast = () => t.eval(() => (document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').textContent));
  const text = async () => { const o = TMP + 'p417_out.pdf'; await t.save(o); return execFileSync('pdftotext', [o, '-']).toString().replace(/\s+/g, ' '); };
  await t.idle();
  // the texture fill's worker fails in each way; a render of the page fails
  await t.eval(async () => {
    window.__fail = '';
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (msg, ...rest) {
      if (msg?.hole && window.__fail === 'error') return void setTimeout(() => this.onmessage({ data: { id: msg.id, error: 'made-up failure' } }));
      if (msg?.hole && window.__fail === 'died') return void setTimeout(() => (this.onerror ? this.onerror(new ErrorEvent('error', { message: 'made-up death' })) : 0));
      return post.call(this, msg, ...rest);
    };
    const { testGates } = await import('./js/render.js');
    testGates.work = async () => { if (window.__fail === 'render') throw new Error('made-up render failure'); };
  });
  const R = [140, 112, 320, 142]; // all of the text, and artwork round it
  const select = async () => { await m.fresh('marquee'); await m.drag(await m.client(0, R[0], R[1]), await m.client(0, R[2], R[3])); await m.done(); };
  const move = async () => {
    const A = await m.client(0, 200, 130), B = await m.client(0, 220, 260);
    await m.ev('mouseMoved', A, 0); await m.ev('mousePressed', A, 1);
    for (const k of [0.3, 0.6, 1]) (await m.ev('mouseMoved', [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k], 1), await t.win.waitForTimeout(40));
    await m.ev('mouseReleased', B, 0);
    await Promise.race([m.done(), new Promise((_, no) => setTimeout(() => no(new Error('the drop never ends')), 15000))]);
    await t.idle(200);
  };
  for (const how of ['error', 'died', 'render']) for (const what of ['move', 'erase']) {
    await select();
    const s0 = await state();
    await t.eval((how) => { document.querySelector('#toast').hidden = true; window.__fail = how; }, how);
    if (what === 'move') await move();
    else { await t.eval(() => window.__ls.run('delete')); await t.idle(300); }
    await t.eval(() => (window.__fail = ''));
    assert((await state()) === s0, `${how}, ${what}: the page is as it was: ${await state()} / ${s0}`);
    assert(/wrong|could not|failed/i.test(await toast()), `${how}, ${what}: said: ` + (await toast()));
    assert(/Printed on the artwork/.test(await text()), `${how}, ${what}: the printed text is in the saved file`);
  }
  // (the text itself can't be taken as text: the same, never a picture of it)
  const broken = (on) => t.eval((on) => {
    const L = window.__ls.doc.pages[0]._textModel.lines.filter((l) => /Printed/.test(l.text ?? l.chars?.map((c) => c.ch ?? c.text).join('') ?? ''));
    for (const l of L.length ? L : window.__ls.doc.pages[0]._textModel.lines) {
      if (on) (l._b = l.block), Object.defineProperty(l, 'block', { configurable: true, enumerable: true, get() { throw new Error('made-up text failure'); } });
      else Object.defineProperty(l, 'block', { configurable: true, enumerable: true, writable: true, value: l._b });
    }
  }, on);
  await broken(true);
  await select();
  const sT = await state();
  await t.eval(() => (document.querySelector('#toast').hidden = true));
  await move();
  await broken(false);
  assert((await state()) === sT && /wrong/i.test(await toast()), 'text not taken as text: nothing changes: ' + (await state()) + (await toast()));
  await select();
  const n0 = JSON.parse(await state()).undo;
  await move();
  const s1 = JSON.parse(await state());
  assert(s1.objects === 2 && s1.undo === n0 + 1, 'the next lift works: ' + JSON.stringify(s1));
  assert((await text()).split('Printed on the artwork').length === 2, 'its text once');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert(JSON.parse(await state()).objects === 0 && JSON.parse(await state()).layers === 0, 'Undo');
  await t.close();
};
