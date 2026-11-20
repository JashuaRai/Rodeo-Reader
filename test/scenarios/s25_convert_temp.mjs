// Office (LibreOffice) and HEIC/TIFF (sips) conversions: several at once all
// work, and none leave their temp folder behind, on success or failure.
import { readdirSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
const root = new URL('../..', import.meta.url).pathname;
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = `${TMP}ls-s25/`;

export default async ({ launch }) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  execSync(`sips -s format tiff "${root}test/fixtures/signature_clean.png" --out "${dir}sig.tiff"`, { stdio: 'ignore' });
  writeFileSync(dir + 'broken.tiff', 'not an image');
  const t = await launch(null);
  const tmp = await t.app.evaluate(() => process.getBuiltinModule('os').tmpdir());
  const lassoDirs = () => readdirSync(tmp).filter((x) => x.startsWith('lasso-'));
  const before = new Set(lassoDirs());
  const files = ['word_letter.docx', 'slides.pptx', 'notes.txt', 'memo.rtf'].map((f) => root + 'test/fixtures/' + f).concat([dir + 'sig.tiff', dir + 'broken.tiff']);
  const res = await t.eval((files) => Promise.all(files.map((f) => host.loadFile(f).then((r) => ({ f, kind: r.kind, size: r.bytes.length }), (e) => ({ f, error: e.message })))), files);
  for (const r of res.slice(0, 5)) assert(!r.error && r.size > 100, 'converted: ' + JSON.stringify(r));
  assert(res[5].error, 'broken TIFF fails');
  const left = lassoDirs().filter((x) => !before.has(x));
  assert(!left.length, 'temp folders left: ' + left);
  console.log('s25 ok', JSON.stringify(res.map((r) => r.kind || 'error')));
};
