// Two saves in a row where the first one's encoding is slow: the newer save's
// content must end up on disk, and the document is clean.
import { copyFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
const root = new URL('../..', import.meta.url).pathname;
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = '/tmp/ls-s23/';
const pngSize = (f) => { const b = readFileSync(f); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

export default async ({ launch }) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  copyFileSync(root + 'test/fixtures/signature_clean.png', dir + 'sig.png');
  const [w, h] = pngSize(dir + 'sig.png');
  const t = await launch(dir + 'sig.png');
  // any save dialog (older builds always asked) answers with the opened file
  await t.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })), dir + 'sig.png');
  // hold the first encode until released
  await t.eval(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (cb, ...a) {
      if (window.held) return toBlob.call(this, cb, ...a);
      window.held = () => toBlob.call(this, cb, ...a);
    };
    window.first = window.__ls.commands.save();
  });
  await t.win.waitForFunction(() => !!window.held);
  await t.eval(() => { const a = window.__ls; window.rot = a.commands.rotatePage(); window.second = a.commands.save(); });
  await t.win.waitForTimeout(1500); // the second save gets every chance to finish first
  await t.eval(async () => { window.held(); await Promise.all([window.first, window.rot, window.second]); });
  assert(String(pngSize(dir + 'sig.png')) === String([h, w]), `rotated (newer) save is on disk: ${pngSize(dir + 'sig.png')}`);
  const s = await t.eval(() => ({ rot: window.__ls.current.userRotation, clean: window.__ls.history.stateId === window.__ls.savedTop }));
  assert(s.rot === 90 && s.clean, 'clean after both saves: ' + JSON.stringify(s));
  console.log('s23 ok');
};
