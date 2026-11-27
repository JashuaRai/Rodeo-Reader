// Combine Files (File > Combine Files…, the start screen, Organize Pages' strip), as Acrobat does it:
// the files picked go into a staging tab "Combine Files" and every page shows in Organize Pages'
// grid (organize.js, its combine mode), where pages are dragged into order, rotated, deleted and
// more files added, each one Undo step. Combine makes that tab the new unsaved document "Combined";
// Cancel closes it, nothing asked. Files are read by the app's own readers (host.loadFile,
// pagesFromFile: the reader Open and Insert Pages from File use), so Save copies each page with
// pdf-lib (text, recognized text, links, forms, rotation). Bookmarks are not carried over.
import { registerFeature, emit } from '../features.js';
import { Doc } from '../model.js';
import { sourceBytes } from '../pdfengine.js';
import { decryptPdf } from '../decrypt.js';

let ctx;
let starting = false;
let seq = 0;
const plural = (n, w = 'page') => `${n} ${w}${n === 1 ? '' : 's'}`;
const reason = (e) => String(e?.message || e || '').replace(/^Error invoking remote method '[^']+': /, '').replace(/^(Error: )+/, '').replace(/\.$/, '');

// "all" / "" -> every page; else "1-5, 8, 12-" (1-based; "12-" to the end, "-3" from the
// start). Returns { pages: [0-based indices] } or { error }. (Organize's Pages field)
export function parseRange(text, count) {
  const s = String(text ?? '').trim().toLowerCase();
  if (!s || s === 'all') return { pages: Array.from({ length: count }, (_, i) => i) };
  const pages = [];
  for (const part of s.split(',').map((x) => x.trim())) {
    if (!part) continue;
    // a page ("8") or a range ("1-5", "12-", "-3"); nothing else (not "1 2")
    const m = /^(?:(\d+)|(\d*)\s*-\s*(\d*))$/.exec(part);
    if (!m || (m[1] == null && !m[2] && !m[3])) return { error: `"${part}" is not a page or a range (use forms like 1-5, 8, 12-, separated by commas)` };
    const a = m[1] != null ? +m[1] : m[2] ? +m[2] : 1, b = m[1] != null ? a : m[3] ? +m[3] : count;
    if (a < 1 || b < 1) return { error: 'Pages start at 1.' };
    if (a > count || b > count) return { error: `Page ${Math.max(a, b)} is past the end (${plural(count)}).` };
    if (a > b) return { error: `${part}: the first page comes after the last.` };
    for (let i = a; i <= b; i++) pages.push(i - 1);
  }
  return pages.length ? { pages } : { error: 'No pages in the range.' };
}

// The grid labels each run of a file's pages with the file's name (doc.combining.names: a
// page's source key, or an image's source, to the name it came in under).
export const fileKey = (p) => p.source.key || p.source;

// the files' pages, in the order picked; a file that can't be read is left out and said
async function readFiles(paths, names) {
  const pages = [], sources = [], failed = [];
  for (const path of paths) {
    const name = path.split('/').pop();
    try {
      const f = await ctx.host.loadFile(path);
      if (ctx.app.combineFailOn === name) throw new Error('Test read failure.'); // tests
      const got = await ctx.pageOps.pagesFromFile(f, null, sources); // (a protected PDF: asked for, copied from an unlocked copy)
      for (const p of got) names.set(fileKey(p), name);
      pages.push(...got);
    } catch (e) {
      const why = reason(e).replace(`${name} is `, 'it is ').replace(/\.? ?Nothing was added$/, ''); // (pagesFromFile's words are for one file)
      failed.push(`${name}: ${/ENOENT/.test(why) ? 'the file was not found' : why || 'it could not be read'}`);
    }
  }
  return { pages, sources, failed };
}
const drop = (sources) => sources.forEach((s) => s.pdf?.loadingTask?.destroy?.());
const sayFailed = (failed) => failed.length && ctx.toast(`Left out ${failed.join('; ')}.`, 5000);

async function start(paths = null) {
  if (starting) return;
  starting = true;
  try {
    if (ctx.app.doc && !(await ctx.pageOps.settleText())) return; // the front document as shown, its text edit finished (refused: it stays open)
    paths ??= await ctx.host.openDialog({ multi: true });
    ctx.app.testPicked?.();
    if (!paths?.length) return;
    const names = new Map();
    const { pages, sources, failed } = await ctx.busy('Reading files…', () => readFiles(paths, names));
    if (!pages.length) return drop(sources), ctx.toast(`Nothing to combine. ${failed.join('; ')}.`, 5000);
    const t = await ctx.mutate(() => {
      const nd = new Doc();
      nd.name = 'Combine Files';
      nd.kind = 'pdf';
      nd.pages = pages;
      nd.sources = sources;
      nd.combining = { names }; // (organize.js shows it in its combine mode; app.js: never Edited)
      return ctx.pageOps.addBuiltTab(nd);
    });
    if (!t) return drop(sources);
    await ctx.pageOps.bringForward(t);
    sayFailed(failed);
    return t;
  } finally {
    starting = false;
  }
}

// the staging tab in front, or nothing
const staging = () => (ctx.app.doc?.combining ? ctx.app.doc : null);

// every other open document's pages, as shown (unsaved edits included), at the end
async function addOpen() {
  const doc = staging();
  if (!doc) return;
  await ctx.mutate(() => {}); // (their queued edits land first, as Save waits for the queue)
  const tabs = ctx.app.tabs.filter((t) => t.doc && !t.doc.combining);
  if (!tabs.length) return ctx.toast('No other documents are open.');
  // a protected file's pages are copied from an unlocked copy of their own (the tab keeps its own)
  const unlocked = new Map(); // source key -> its unlocked record
  for (const t of tabs) {
    for (const src of t.doc.sources) {
      if (!src.pdf || unlocked.has(src.key)) continue;
      const locked = src.pdf._lsPassword != null || (await src.pdf.getMetadata().catch(() => null))?.info?.EncryptFilterName;
      if (!locked) continue;
      try {
        const raw = await sourceBytes(src), bytes = await decryptPdf(raw, src.pdf._lsPassword ?? '');
        if (bytes !== raw) unlocked.set(src.key, { ...src, key: `${src.key}~unlocked${++seq}`, bytes });
      } catch (e) {
        return ctx.toast(`${t.doc.name} is password protected and could not be unlocked for copying (${reason(e)}). Nothing was added.`, 5000);
      }
    }
  }
  // the copies are made in the edit's slot, into this staging tab only, from the tabs still open
  // (one closed meanwhile has let its readers go)
  let from = 0;
  const added = await ctx.pageOps.appendPages(doc, () => {
    const pages = [], sources = new Map();
    for (const t of tabs.filter((t) => ctx.app.tabs.includes(t))) {
      from++;
      for (const src of t.doc.sources) sources.set(src.key, unlocked.get(src.key) || src);
      for (const p of t.doc.pages) {
        const q = ctx.pageOps.copyPage(p), u = unlocked.get(q.source.key);
        if (u) q.source = { ...q.source, key: u.key, bytes: u.bytes };
        doc.combining.names.set(fileKey(q), t.doc.name);
        pages.push(q);
      }
    }
    const keys = new Set(pages.map((p) => p.source.key));
    return { pages, sources: [...sources.values()].filter((s) => keys.has(s.key)) };
  });
  if (added) ctx.toast(`Added ${plural(added.length)} from ${plural(from, 'open document')}.`);
  return added;
}

// the staging tab becomes the document: unsaved, so Save (and closing) asks where
async function finish() {
  const doc = staging();
  if (!doc) return;
  await ctx.mutate(() => {});
  if (doc.combining == null) return;
  doc.combining = null;
  doc.name = 'Combined';
  ctx.app.updateTitle();
  emit('combine-done', doc); // (organize.js: back to the page view, at its first page)
  ctx.toast(`Combined ${plural(doc.pages.length)} into a new document.`);
  return doc;
}
const cancel = () => staging() && ctx.runCommand('closeTab');

registerFeature({
  id: 'combine',
  menu: [{ menu: 'File', label: 'Combine Files…', cmd: 'combine.open', separatorBefore: true }],
  commands: {
    'combine.open': (c, arg) => ctx.guard(() => start(arg?.paths))(),
    'combine.addOpen': () => ctx.guard(addOpen)(),
    'combine.finish': () => ctx.guard(finish)(),
    'combine.cancel': () => cancel(),
  },
  noDoc: ['combine.open'],
  init(c) {
    ctx = c;
    // Save on the staging tab combines first, then asks where, as for any new document
    for (const name of ['save', 'saveAs']) {
      const orig = c._tables.commands[name];
      c._tables.commands[name] = async (arg) => (staging() && !(await finish()) ? undefined : orig(arg));
    }
    window.__lsCombine = { start, addOpen, finish, cancel, staging, parseRange }; // tests
  },
});
