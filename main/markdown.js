// Markdown tabs (renderer/js/features/markdown.js): a text file's bytes, and drafts. A draft is a
// tab's unsaved text, on disk while it is unsaved; one no living window owns was left by a crash and
// comes back. A window that closes takes its drafts with it: they were saved, or given up.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

exports.register = (api) => {
  const dir = path.join(api.app.getPath('userData'), 'Markdown drafts');
  const draftFile = (p) => path.join(dir, crypto.createHash('sha256').update(p).digest('hex') + '.json');
  const owner = new Map(); // draft file -> its window's webContents
  const seen = new WeakSet();
  const drop = (f, wc) => owner.get(f) === wc && (owner.delete(f), fs.rmSync(f, { force: true }));
  function own(f, wc) {
    owner.set(f, wc);
    if (seen.has(wc)) return;
    seen.add(wc);
    let crashed = false;
    wc.once('render-process-gone', () => (crashed = true));
    wc.once('destroyed', () => { for (const [x, w] of owner) if (w === wc) crashed ? owner.delete(x) : drop(x, wc); });
  }
  const load = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

  api.handle('text-read', (_e, p) => fs.promises.readFile(p));
  // { text, disk }: the unsaved text and what the file held; null: nothing unsaved
  api.handle('md-draft', (e, p, draft) => {
    const f = draftFile(p);
    if (!draft) return void drop(f, e.sender);
    own(f, e.sender);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(f + '.tmp', JSON.stringify({ path: p, ...draft }), { mode: 0o600 });
    fs.renameSync(f + '.tmp', f);
  });
  // the draft a crash left of file `p`, this window's from now on
  api.handle('md-orphan', (e, p) => {
    const f = draftFile(p), d = !owner.has(f) && load(f);
    if (d) own(f, e.sender);
    return d || null;
  });
  api.handle('md-orphans', () => {
    const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.json')).map((n) => path.join(dir, n)) : [];
    return all.filter((f) => !owner.has(f)).map((f) => load(f)?.path).filter(Boolean);
  });
};
