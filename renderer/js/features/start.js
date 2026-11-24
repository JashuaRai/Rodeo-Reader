// The start screen's recent files (an empty window or a new tab): eight rows, the Mac's own list
// (main/recent.js: names and folders, nothing looked up on disk). A file's page count and when it was
// last open here were noted while it was open; nothing of what is in it is kept or shown. A click opens
// the file in this tab, as Open does.
import { registerFeature } from '../features.js';
import { ICONS } from '../icons.js';

const KEY = 'recentInfo', KEEP = 24;
let ctx;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
// (page count and time alone are ever written: what an earlier version kept besides goes with it)
function write(all) {
  const paths = Object.keys(all).sort((a, b) => all[b].at - all[a].at).slice(0, KEEP);
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(paths.map((p) => [p, { pages: all[p].pages, at: all[p].at }])))); } catch {}
}
function note(doc) {
  if (doc?.path) write({ ...read(), [doc.path]: { pages: doc.pages.length, at: Date.now() } });
}

function when(at) {
  if (!at) return '';
  const d = new Date(at), day = (x) => new Date(x).setHours(0, 0, 0, 0), days = Math.round((day(Date.now()) - day(at)) / 864e5);
  if (days <= 0) return 'Today, ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
const el = (tag, cls, text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
async function show() {
  if (ctx.app.doc) return;
  const files = await ctx.host.feat('recent-files').catch(() => []), info = read();
  document.getElementById('recent').hidden = !files.length;
  document.getElementById('recent-list').replaceChildren(...files.map((f) => {
    const b = el('button', 'recent-row'), i = info[f.path] || {}, icon = el('span', 'recent-icon'), what = el('span', 'what');
    b.title = f.path;
    icon.innerHTML = ICONS.file;
    what.append(el('span', 'name', f.name), el('span', 'folder', f.folder.split('/').filter((x) => x && x !== '~').slice(-2).join(' / ') || 'Home'));
    b.append(icon, what, el('span', 'pages', i.pages ? `${i.pages.toLocaleString('en-US')} page${i.pages === 1 ? '' : 's'}` : ''), el('span', 'when', when(i.at)));
    b.onclick = () => ctx.guard(() => ctx.app.openExternal(f.path))();
    return b;
  }));
}

registerFeature({
  id: 'start',
  init(c) {
    ctx = c;
    write(read()); // (at launch: anything else once stored with it is removed)
    c.on('doc-open', note);
    c.on('saved', note);
    for (const ev of ['tab-switch', 'doc-close']) c.on(ev, () => void show());
    void show();
  },
});
