// The appearance switch: a sun or a moon in the title bar, View ▸ Light Appearance (js/theme.js does
// the rest). The window's own background follows, for what shows before a page paints (main/theme.js).
import { registerFeature } from '../features.js';
import { ICONS } from '../icons.js';

const T = window.lassoTheme;
function shown(ctx, b) {
  const light = T.get() === 'light', to = light ? 'Dark appearance' : 'Light appearance';
  b.innerHTML = light ? ICONS.moon : ICONS.sun;
  b.title = to;
  b.setAttribute('aria-label', to);
  ctx.setMenuChecked('view.light', light);
  ctx.host.feat('appearance', T.get()).catch(() => {});
}
registerFeature({
  id: 'theme',
  menu: [{ menu: 'View', label: 'Light Appearance', cmd: 'view.light', checked: T.get() === 'light' }],
  commands: { 'view.light': () => T.set(T.get() === 'light' ? 'dark' : 'light') },
  noDoc: ['view.light'],
  init(ctx) {
    const b = document.createElement('button');
    b.className = 'ib';
    b.id = 'theme-btn';
    b.dataset.cmd = 'view.light';
    b.dataset.keep = '';
    document.getElementById('tb-end').append(b);
    window.addEventListener('appearance', () => shown(ctx, b));
    shown(ctx, b);
  },
});
