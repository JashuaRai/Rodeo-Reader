// A made-up document and two saved signatures (a few strokes on a transparent and on a white ground)
// for the signature scenarios (p458, p459).
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';

export async function signSetup(name) {
  const doc = await PDFDocument.create(), f = await doc.embedFont(StandardFonts.Helvetica);
  for (let k = 0; k < 3; k++) {
    const p = doc.addPage([612, 792]);
    for (let i = 0; i < 6; i++) p.drawText(`Made up line number ${i} on page ${k + 1}`, { x: 60, y: 720 - i * 15, size: 11, font: f });
    p.drawText('Signed:', { x: 60, y: 200, size: 11, font: f });
  }
  const file = `${TMP}${name}.pdf`;
  writeFileSync(file, await doc.save());
  // asymmetric on purpose: the heavy mark is at the left end, so a turn can be told from its mirror
  const pics = [['sigA', '(0, 0, 0, 0)', 300, 100], ['sigB', '(255, 255, 255, 255)', 160, 100]].map(([id, ground, w, h]) => {
    const png = `${TMP}${name}_${id}.png`;
    execFileSync(new URL('../.venv/bin/python', import.meta.url).pathname, ['-c', `
from PIL import Image, ImageDraw
im = Image.new('RGBA', (${w}, ${h}), ${ground}); d = ImageDraw.Draw(im); ink = (20, 30, 120, 255)
d.rectangle([4, 4, 34, ${h} - 4], fill=ink)
d.line([(40, 70), (80, 20), (110, 80), (${w} - 30, 30), (${w} - 6, 60)], fill=ink, width=7)
im.save('${png}')`]);
    return { id, png: 'data:image/png;base64,' + readFileSync(png).toString('base64'), widthPt: 150 };
  });
  const userData = TMP + 'profile-' + name;
  rmSync(userData, { recursive: true, force: true });
  mkdirSync(userData, { recursive: true });
  writeFileSync(userData + '/signatures.json', JSON.stringify(pics));
  return { file, userData };
}

export const signState = (t) => t.eval(() => {
  const a = window.__ls, o = a.selObj && a.selObj.page.objects.find((x) => x.id === a.selObj.id);
  return {
    tool: a.tool, button: [...document.querySelectorAll('#tools .tool.active')].map((b) => b.dataset.tool).join(), ghosts: document.querySelectorAll('.ghost').length,
    n: a.doc.pages.reduce((s, p) => s + p.objects.length, 0), sel: o ? { id: o.id, signature: o.signature, x: o.x, y: o.y, w: o.w, h: o.h, rot: o.rot || 0 } : null,
    handles: [...document.querySelectorAll('.sel-box .h')].map((e) => e.dataset.h).sort().join(), head: document.querySelector('#panel h3')?.textContent || '',
    acts: [...document.querySelectorAll('#panel [data-pcmd]')].map((b) => b.dataset.pcmd), undo: a.history.undoStack.length, vp: document.getElementById('viewport').className,
    cursor: getComputedStyle(document.querySelector('.page')).cursor,
  };
});
