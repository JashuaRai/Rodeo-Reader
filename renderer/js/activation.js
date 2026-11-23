// A press that activates the window: the button went down while the window was not focused
// (main.js acceptFirstMouse lets it through to the page). It may start what changes nothing until
// a deliberate gesture is completed; any other press only activates the window, as if it had never
// reached the page (app.js says which, `activation.passes`). docs/ARCHITECTURE.md "Drags and dialogs".
// Imported first by app.js, so its listeners come before every other.
export const activation = {
  passes: () => false, // set by app.js: may this pointerdown go on?
  now: false, // the press under way (or just released) activated the window
};
let focusAt = -Infinity, eating = false, presses = 0;
window.addEventListener('focus', (e) => e.isTrusted && e.target === window && (focusAt = performance.now()), true);
// macOS can focus the window before it hands over the press, or after. An event carries the time the
// button went down, so a press made before the focus came is one that activates, however late it is
// handled; 50 ms for a press stamped on arrival. (Only within a second of the focus: a synthetic
// press can carry any time.)
const activates = (e) => !document.hasFocus() || (e.timeStamp <= focusAt + 50 && performance.now() - focusAt < 1000);
const eat = (e) => {
  e.preventDefault();
  e.stopImmediatePropagation();
};
window.addEventListener('pointerdown', (e) => {
  // (macOS hands only the main button's press to an inactive window because of acceptFirstMouse)
  presses++;
  activation.now = e.button === 0 && activates(e);
  eating = activation.now && !activation.passes(e);
  if (eating) eat(e);
}, true);
// (over once the release's own click has been dispatched)
const over = () => {
  const n = presses;
  setTimeout(() => n === presses && (eating = activation.now = false));
};
for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, over, true);
for (const type of ['mousedown', 'pointerup', 'mouseup', 'click', 'dblclick', 'contextmenu', 'dragstart', 'selectstart']) {
  window.addEventListener(type, (e) => eating && eat(e), { capture: true, passive: false });
}
