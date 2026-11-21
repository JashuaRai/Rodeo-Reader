// Accelerators for feature menus and keys. One parser for both sides: main.js requires
// this file and the renderer imports it, so they agree on what a key is and on which
// accelerators are bare (no ⌘/Ctrl: typing in a text box, handled by the renderer).
// Maps, not object literals: a token like "constructor" must not find Object.prototype
const MODS = new Map(Object.entries({
  cmdorctrl: 'CmdOrCtrl', commandorcontrol: 'CmdOrCtrl', mod: 'CmdOrCtrl',
  cmd: 'Cmd', command: 'Cmd', meta: 'Cmd', super: 'Cmd',
  ctrl: 'Ctrl', control: 'Ctrl',
  alt: 'Alt', option: 'Alt',
  shift: 'Shift',
}));
const ORDER = ['CmdOrCtrl', 'Cmd', 'Ctrl', 'Alt', 'Shift'];
const NAMED = new Map(Object.entries({
  space: 'Space', tab: 'Tab', enter: 'Enter', return: 'Enter', escape: 'Escape', esc: 'Escape',
  backspace: 'Backspace', delete: 'Delete', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown',
}));
const PUNCT = "=-[];',./\\`";
const GLYPH = new Map(Object.entries({ Space: 'Space', Tab: '⇥', Enter: '↩', Escape: '⎋', Backspace: '⌫', Delete: '⌦', Up: '↑', Down: '↓', Left: '←', Right: '→', Home: '↖', End: '↘', PageUp: '⇞', PageDown: '⇟' }));

// parseAccel(' CmdOrCtrl + shift+k ') -> { electron: 'CmdOrCtrl+Shift+K', combo: 'Mod+Shift+k',
// bare: false, hint: '⇧K' }, or null when the accelerator is not supported. Keys: A-Z, 0-9,
// F1-F24, the named keys above and = - [ ] ; ' , . / \ `. Each modifier at most once.
export function parseAccel(s) {
  if (typeof s !== 'string' || !s.trim()) return null;
  const parts = s.split('+').map((p) => p.trim());
  const tok = parts.pop();
  const mods = new Set();
  for (const p of parts) {
    const m = MODS.get(p.toLowerCase());
    if (!m || mods.has(m)) return null;
    mods.add(m);
  }
  let key;
  if (/^[a-z0-9]$/i.test(tok) || /^f([1-9]|1\d|2[0-4])$/i.test(tok)) key = tok.toUpperCase();
  else if (NAMED.has(tok.toLowerCase())) key = NAMED.get(tok.toLowerCase());
  else if (tok.length === 1 && PUNCT.includes(tok)) key = tok;
  else return null;
  const order = ORDER.filter((m) => mods.has(m));
  const bare = !mods.has('CmdOrCtrl') && !mods.has('Cmd') && !mods.has('Ctrl');
  const combo = [!bare && 'Mod', mods.has('Alt') && 'Alt', mods.has('Shift') && 'Shift', key.length === 1 ? key.toLowerCase() : key].filter(Boolean).join('+');
  const hint = (mods.has('Alt') ? '⌥' : '') + (mods.has('Shift') ? '⇧' : '') + (GLYPH.get(key) || key);
  return { electron: [...order, key].join('+'), combo, bare, hint };
}

// The combo string (parseAccel's `combo` form) of a keydown. Letters, digits and
// punctuation by physical key, so ⌥ combos work.
const CODE_PUNCT = new Map(Object.entries({ Equal: '=', Minus: '-', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`' }));
const KEY_NAMED = new Map(Object.entries({ ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Esc: 'Escape' }));
export function comboOf(e) {
  const m = /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code || '');
  const key = m ? (m[1] || m[2]).toLowerCase() : CODE_PUNCT.get(e.code) || KEY_NAMED.get(e.key) || (e.key.length === 1 ? e.key.toLowerCase() : e.key);
  return [e.metaKey || e.ctrlKey ? 'Mod' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+');
}
