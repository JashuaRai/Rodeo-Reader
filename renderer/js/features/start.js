// The start screen's recent files (an empty window or a new tab): eight rows, the Mac's own list
// (main/recent.js: names and folders, nothing looked up on disk). What is known of a file besides, its
// first page, its page count and when it was last open here, was noted while it was open. A click opens
// the file in this tab, as Open does.
import { registerFeature } from '../features.js';
import { ICONS } from '../icons.js';

const KEY = 'recentInfo', KEEP = 24, W = 68, H = 88; // (a picture of 34 x 44, at two pixels each)
let ctx;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };

// the first page as its thumbnail already shows it: nothing is drawn for this
function picture(doc) {
  const t = doc === ctx.app.doc && document.querySelector('#thumbs .thumb'), c = t?._thumb?.page === doc.pages[0] && t.querySelector('canvas');
  if (!c || c.width < 20) return null;
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const g = out.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.drawImage(c, 0, 0, W, (c.height * W) / c.width);
  return out.toDataURL('image/jpeg', 0.8);
}
// (once it has its picture; with or without one as it closes or is saved)
const seen = new WeakSet();
function note(doc, last = false) {
  const path = doc?.path;
  if (!path || (seen.has(doc) && !last)) return;
  const pic = picture(doc);
  if (!pic && !last) return;
  seen.add(doc);
  const all = read(), was = all[path] || {};
  all[path] = { pages: doc.pages.length, at: Date.now(), pic: pic || was.pic || null };
  const paths = Object.keys(all).sort((a, b) => all[b].at - all[a].at).slice(0, KEEP);
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(paths.map((p) => [p, all[p]])))); } catch {}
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
    const b = el('button', 'recent-row'), i = info[f.path] || {}, pic = el('span', 'recent-pic'), what = el('span', 'what');
    b.title = f.path;
    if (i.pic) pic.append(Object.assign(document.createElement('img'), { src: i.pic, alt: '' }));
    else pic.innerHTML = ICONS.file;
    what.append(el('span', 'name', f.name), el('span', 'folder', f.folder.split('/').filter((x) => x && x !== '~').slice(-2).join(' / ') || 'Home'));
    b.append(pic, what, el('span', 'pages', i.pages ? `${i.pages.toLocaleString('en-US')} page${i.pages === 1 ? '' : 's'}` : ''), el('span', 'when', when(i.at)));
    b.onclick = () => ctx.guard(() => ctx.app.openExternal(f.path))();
    return b;
  }));
}

registerFeature({
  id: 'start',
  init(c) {
    ctx = c;
    for (const ev of ['tab-switch', 'doc-close']) c.on(ev, () => void show());
    // (no work of its own: noted when something else has happened and the thumbnail is there by then)
    for (const ev of ['tab-switch', 'page-current', 'tool', 'stage']) c.on(ev, () => note(c.app.doc));
    c.on('doc-closing', (doc) => !seen.has(doc) && note(doc, true));
    c.on('saved', (doc) => note(doc, true));
    window.addEventListener('pagehide', () => note(c.app.doc));
    void show();
  },
});
