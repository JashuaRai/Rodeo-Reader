const svg = (d, extra = '') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;

export const ICONS = {
  move: svg('<path d="M6 3.5l12 7.2-5.3 1.4-2.6 5.4z"/><path d="M12.6 12.2l4.6 6.3"/>'),
  lasso: svg('<ellipse cx="13" cy="9" rx="8" ry="5" stroke-dasharray="3 2.2"/><path d="M7.5 12.6c-1.6 1.4-1.4 3.6.6 4.3"/><path d="M8.3 17c.6 1.6-.2 3-1.6 3.5"/>'),
  marquee: svg('<rect x="4" y="5" width="16" height="14" rx="1" stroke-dasharray="3 2.2"/>'),
  wand: svg('<path d="M4 20l11-11"/><path d="M13.5 7.5l3 3"/><path d="M18 3v3M16.5 4.5h3M20 9v2M19 10h2M10 3v2M9 4h2"/>'),
  heal: svg('<path d="M15.5 4.5l4 4-9.5 9.5H6l-2.5-2.5z"/><path d="M12 8l4 4"/><path d="M10 18h10"/>'),
  text: svg('<path d="M5 6V4.5h14V6"/><path d="M12 4.5v15"/><path d="M9 19.5h6"/>'),
  addtext: svg('<path d="M3.5 6V4.5h11V6"/><path d="M9 4.5v15"/><path d="M6.5 19.5h5"/><path d="M18 11v8M14 15h8"/>'),
  sign: svg('<path d="M3 16c1.6-4 3.4-4.4 4.2-1.6.8 2.8 2.2 2.8 3.6-.2 1-2.2 2.2-2 2.6.2.3 1.6 1.4 1.8 2.6.6"/><path d="M3 20h18"/><path d="M17 3.5l3 3-5 5h-3v-3z"/>'),
  image: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="9.5" r="1.6"/><path d="M4 17l5-5 4 4 2.5-2.5L20 18"/>'),
  hand: svg('<path d="M8 12V6.5a1.5 1.5 0 013 0V11"/><path d="M11 10.5V5a1.5 1.5 0 013 0v5.5"/><path d="M14 10.5V6.5a1.5 1.5 0 013 0V14c0 3.6-2.6 6.5-6 6.5-2.2 0-3.6-1-4.8-2.6L4 14.3a1.4 1.4 0 012.1-1.8L8 14"/>'),
  undo: svg('<path d="M9 7L4.5 11.5 9 16"/><path d="M5 11.5h9a5 5 0 010 10h-2"/>', 'transform="translate(0,-2)"'),
  redo: svg('<path d="M15 7l4.5 4.5L15 16"/><path d="M19 11.5h-9a5 5 0 000 10h2"/>', 'transform="translate(0,-2)"'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  minus: svg('<path d="M5 12h14"/>'),
};

export function applyIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) el.innerHTML = ICONS[el.dataset.icon] || '';
}
