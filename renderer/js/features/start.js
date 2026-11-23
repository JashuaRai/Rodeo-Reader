// The start screen's recent files (an empty window or a new tab): eight rows of name and folder,
// the Mac's own list (main/recent.js). A click opens the file in this tab, as Open does.
import { registerFeature } from '../features.js';
import { ICONS } from '../icons.js';

async function show(ctx) {
  if (ctx.app.doc) return;
  const files = await ctx.host.feat('recent-files').catch(() => []);
  const list = document.getElementById('recent-list');
  document.getElementById('recent').hidden = !files.length;
  list.replaceChildren(...files.map((f) => {
    const b = document.createElement('button');
    b.className = 'recent-row';
    b.title = f.path;
    b.innerHTML = ICONS.file;
    for (const k of ['name', 'folder']) b.append(Object.assign(document.createElement('span'), { className: k, textContent: f[k] }));
    b.onclick = () => ctx.guard(() => ctx.app.openExternal(f.path))();
    return b;
  }));
}

registerFeature({
  id: 'start',
  on: { 'tab-switch': (ctx) => show(ctx), 'doc-close': (ctx) => show(ctx) },
  init: (ctx) => void show(ctx),
});
