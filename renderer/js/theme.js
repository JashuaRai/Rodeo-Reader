// The appearance: dark (the default) or light, one setting for the app, remembered. A classic script
// in the page's head, so the first paint has it; a change in any window (features/theme.js's button
// or View menu item) reaches the others through the shared storage's event. Only tokens.css's values
// change with it.
(() => {
  const KEY = 'appearance', root = document.documentElement;
  const read = () => { try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; } };
  const apply = (t = read()) => {
    if (root.dataset.theme === t) return;
    // (at once: no control fades from one set to the other)
    root.classList.add('theming');
    root.dataset.theme = t;
    void root.offsetWidth;
    root.classList.remove('theming');
    window.dispatchEvent(new Event('appearance'));
  };
  apply();
  window.addEventListener('storage', (e) => (e.key === KEY || e.key === null) && apply());
  window.lassoTheme = {
    get: () => root.dataset.theme,
    set: (t) => { try { localStorage.setItem(KEY, t); } catch {} apply(t); },
  };
})();
