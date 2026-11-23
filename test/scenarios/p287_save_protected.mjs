// Saving an edited password-protected document (review r3, item 2): opened with its password,
// edited (page 2 rotated, a typed word, an erase), saved through File > Save (it asks for a new
// name): the file is built from the unlocked copy, so it passes qpdf --check, is not
// encrypted, keeps its links, form fields and rotation, its text equals the same edits saved
// from the unprotected file, and the Save message says it was saved without the password.
// RC4-40, RC4-128, AES-128 and AES-256.
import { execSync, execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { root, assert, install, labeled, qpdfOk } from './lib_organize.mjs';

const forms = root + 'test/fixtures/struct_forms.pdf', rot = TMP + 'p287_rot.pdf';
const CIPHERS = [['rc4-40', '40'], ['rc4-128', '128 --use-aes=n'], ['aes-128', '128 --use-aes=y'], ['aes-256', '256']];
const annots = (tt) => tt.eval(async () => {
  const out = { rot: window.__ls.doc.pages.map((p) => p.pdfPage.rotate).join(), Widget: 0, Link: 0 };
  for (const p of window.__ls.doc.pages) for (const a of await p.pdfPage.getAnnotations()) out[a.subtype] = (out[a.subtype] || 0) + 1;
  return out;
});
const text = (p) => execFileSync('pdftotext', ['-layout', p, '-']).toString();

// open `file` (answering its password if it has one), make the three edits, Save to `out`;
// returns the Save message
async function editAndSave(launch, file, password, out) {
  const t = await launch(await labeled(TMP + 'org12.pdf', 'Page', 12));
  await t.idle();
  await install(t);
  await t.eval((p) => { window.__ls.openPath(p); }, file);
  if (password) {
    await t.win.waitForSelector('#modal-root input[type=password]', { timeout: 10000 });
    await t.win.fill('#modal-root input', password);
    await t.win.click('#modal-root [data-ok]');
  }
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.views.get(window.__ls.current)?.paintedAt, null, { timeout: 20000 });
  await t.idle(500);
  // close the first tab, so the protected one is the only one
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(200);
  await t.eval(() => window.__ls.features.runCommand('closeTab'));
  await t.idle(500);
  // page 2 rotated
  await t.eval(() => { window.__ls.setPageSelection([window.__ls.doc.pages[1]]); return window.__ls.run('rotatePage'); });
  await t.idle(300);
  // a typed word on page 1, in blank space
  const { w, h } = await t.eval(() => ({ w: window.__ls.doc.pages[0].width, h: window.__ls.doc.pages[0].height }));
  await t.tool('addtext'); // (w5-i: a new box comes from Add Text)
  const c = await t.pt(0, w * 0.5, h * 0.8);
  await t.win.mouse.click(c.x, c.y);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 20000 });
  await t.win.keyboard.type('TYPEDWORD', { delay: 15 });
  await t.win.keyboard.press('Escape');
  await t.idle(300);
  // an erase: a small blank area on page 1
  await t.tool('marquee');
  await t.drag(0, [[w * 0.8, h * 0.9], [w * 0.9, h * 0.95]]);
  await t.key('Backspace');
  await t.idle(300);
  await t.tool('move');
  const edits = await t.eval(() => ({ rot: window.__ls.doc.pages[1].userRotation, typed: window.__ls.doc.pages[0].objects.some((o) => o.kind === 'text'), layers: window.__ls.doc.pages[0].layers.length }));
  assert(edits.rot === 90 && edits.typed && edits.layers > 0, 'test setup: the three edits: ' + JSON.stringify(edits));
  await t.app.evaluate(({ dialog }, p) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })), out);
  await t.eval((cmd) => window.__ls.run(cmd), password ? 'save' : 'saveAs'); // (Save asks for a name for a protected file; the reference needs Save As)
  await t.win.waitForFunction(() => document.querySelector('#modal-root .modal h2')?.textContent.startsWith('Saved'), null, { timeout: 30000 }).catch(() => {});
  const msg = await t.eval(() => document.querySelector('#modal-root .modal h2')?.textContent || '');
  const errs = t.errors().filter((l) => !/Invalid object ref|parse invalid object|Indexing all PDF objects/.test(l));
  await t.close();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
  return msg;
}
export default async ({ launch }) => {
  execSync(`qpdf --rotate=+90:1 "${forms}" "${rot}"`);
  const refOut = TMP + 'p287_ref_out.pdf';
  const refMsg = await editAndSave(launch, rot, null, refOut);
  assert(!/password/i.test(refMsg), 'the unprotected save says nothing about a password: ' + refMsg);
  const tr = await launch(refOut);
  await tr.idle();
  const want = await annots(tr);
  await tr.close();
  assert(want.Widget > 0 && want.Link > 0 && want.rot === '90,90', 'reference: ' + JSON.stringify(want));
  const wantText = text(refOut);
  assert(/TYPEDWORD/.test(wantText) && /KEEP ME/.test(wantText), 'reference text');
  const failed = [];
  for (const [name, args] of CIPHERS) {
    try {
      const prot = TMP + `p287_${name}.pdf`, out = TMP + `p287_${name}_out.pdf`;
      execSync(`qpdf --allow-weak-crypto --encrypt sample-user sample-owner ${args} -- "${rot}" "${prot}"`);
      const msg = await editAndSave(launch, prot, 'sample-user', out);
      assert(/Saved without the file's password/.test(msg), `${name}: the Save message: ${msg}`);
      assert(qpdfOk(out), `${name}: qpdf --check`);
      assert(/not encrypted/.test(execSync(`qpdf --show-encryption "${out}"`).toString()), `${name}: saved without encryption`);
      const t2 = await launch(out);
      await t2.idle();
      const got = await annots(t2);
      await t2.close();
      assert(got.Widget === want.Widget && got.Link === want.Link && got.rot === want.rot, `${name}: links, fields, rotation: ` + JSON.stringify({ got, want }));
      assert(text(out) === wantText, `${name}: text differs from the unprotected save`);
      console.log(`p287 ${name}: ok (${msg})`);
    } catch (e) {
      failed.push(e.message);
    }
  }
  assert(!failed.length, 'protected saves failed:\n' + failed.join('\n'));
};
