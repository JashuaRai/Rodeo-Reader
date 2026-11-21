// In-place rich text editor for text objects. Works in page units inside a
// wrapper scaled by the zoom, so computed styles read back directly in units.
import { layoutText, withBox, primaryStyle } from './render.js';
import { quote } from './fonts.js';

const rgbToHex = (s) => {
  const m = s.match(/\d+(\.\d+)?/g);
  if (!m) return '#000000';
  return '#' + m.slice(0, 3).map((v) => Math.round(+v).toString(16).padStart(2, '0')).join('');
};

function styleCss(st) {
  return [
    `font-family:${st.family}`,
    `font-size:${st.size}px`,
    `font-weight:${st.weight || 400}`,
    `font-style:${st.italic ? 'italic' : 'normal'}`,
    `color:${st.color || '#000'}`,
    `letter-spacing:${st.spacing || 0}px`,
    `word-spacing:${st.wordSpacing || 0}px`,
    st.underline ? 'text-decoration:underline' : '',
    st.stroke > 0 ? `-webkit-text-stroke:${st.stroke}px currentColor` : '',
  ].filter(Boolean).join(';');
}

function readStyle(el) {
  const cs = getComputedStyle(el);
  const n = (v) => (v === 'normal' ? 0 : parseFloat(v) || 0);
  return {
    family: cs.fontFamily,
    size: parseFloat(cs.fontSize),
    weight: parseInt(cs.fontWeight, 10) || 400,
    italic: cs.fontStyle === 'italic' || cs.fontStyle.startsWith('oblique'),
    color: rgbToHex(cs.color),
    spacing: n(cs.letterSpacing),
    wordSpacing: n(cs.wordSpacing),
    underline: cs.textDecorationLine.includes('underline'),
    ...(parseFloat(cs.webkitTextStrokeWidth) > 0 ? { stroke: parseFloat(cs.webkitTextStrokeWidth) } : {}),
  };
}

const sameStyle = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Rotated text turns about its box center, and the box grows as you type; what
// stays put is its anchor (first baseline at ax), wherever the center goes.
export function anchorOf(obj) {
  const lay = layoutText(obj);
  const p = { x: obj.ax, y: obj.y + lay.baseOff };
  if (!obj.rot) return p;
  const c = { x: lay.x + lay.w / 2, y: lay.y + lay.h / 2 };
  const a = (obj.rot * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  return { x: c.x + (p.x - c.x) * cos - (p.y - c.y) * sin, y: c.y + (p.x - c.x) * sin + (p.y - c.y) * cos };
}

export function keepAnchor(obj, at) {
  const now = anchorOf(obj);
  return withBox({ ...obj, ax: obj.ax + at.x - now.x, y: obj.y + at.y - now.y });
}

export function parseEditor(root, fallbackStyle) {
  const lines = [];
  let cur = null;
  const newLine = (dx = 0, jw = 0, fromBlock = null) => {
    // a block nested directly inside the block that just opened reuses its
    // still-empty line (sibling empty blocks are real blank lines)
    if (fromBlock && cur && cur.fromBlock === fromBlock.parentNode && !cur.runs.length) {
      cur.dx = dx;
      if (jw) cur.jw = jw;
      return;
    }
    cur = { dx, runs: [] };
    if (jw) cur.jw = jw;
    if (fromBlock) cur.fromBlock = fromBlock;
    lines.push(cur);
  };
  let afterBlock = false;
  const addText = (text, el) => {
    if (!cur || afterBlock) newLine(afterBlock ? 0 : 0);
    afterBlock = false;
    const style = readStyle(el);
    const last = cur.runs[cur.runs.length - 1];
    if (last && sameStyle(last.style, style)) last.text += text;
    else cur.runs.push({ text, style });
  };
  const isBlock = (n) => n.nodeType === 1 && /^(DIV|P|LI|H\d)$/.test(n.tagName);
  // nothing follows n in its block (Chromium wraps a blank line's <br> in a span)
  const endsBlock = (n) => {
    while (!n.nextSibling && !isBlock(n.parentNode)) n = n.parentNode;
    return !n.nextSibling;
  };
  const walk = (node, parentEl) => {
    for (const ch of node.childNodes) {
      if (ch.nodeType === 3) {
        // a literal newline in the text is a line break
        ch.textContent.split('\n').forEach((part, k) => {
          if (k) newLine(cur?.dx || 0);
          if (part) addText(part, parentEl);
        });
      } else if (ch.nodeType === 1) {
        if (ch.tagName === 'BR') {
          // a trailing <br> inside a line just keeps an empty line open
          const isLast = endsBlock(ch);
          if (!isLast) newLine(cur?.dx || 0);
        } else if (isBlock(ch)) {
          newLine(parseFloat(ch.dataset.dx || '0') || 0, parseFloat(ch.dataset.jw || '0') || 0, ch);
          afterBlock = false;
          walk(ch, ch);
          afterBlock = true; // text after a nested block starts a new line
        } else walk(ch, ch);
      }
    }
  };
  walk(root, root);
  if (!lines.length) newLine(0);
  for (const ln of lines) {
    delete ln.fromBlock;
    ln.runs = ln.runs.filter((r) => r.text);
    if (!ln.runs.length) ln.runs.push({ text: '', style: fallbackStyle || readStyle(root) });
  }
  return lines;
}

export class TextEditor {
  constructor(app) {
    this.app = app;
    this.active = null; // {page, view, obj, wrap, el, startedNew}
  }

  get isOpen() {
    return !!this.active;
  }

  open(page, view, obj, { fresh = false } = {}) {
    this.close(true);
    const wrap = document.createElement('div');
    wrap.className = 'editor-wrap';
    Object.assign(wrap.style, { position: 'absolute', left: 0, top: 0, width: page.width + 'px', height: page.height + 'px', transformOrigin: '0 0', pointerEvents: 'none' });
    const el = document.createElement('div');
    el.className = 'text-editor';
    el.contentEditable = 'true';
    el.spellcheck = false;
    el.style.pointerEvents = 'auto';
    wrap.appendChild(el);
    view.inner.appendChild(wrap);
    this.active = { page, view, obj, wrap, el, fresh, original: obj.original, anchor: obj.rot ? anchorOf(obj) : null };
    this.render(obj);
    this.active.baseline = JSON.stringify(parseEditor(el, obj.style));
    el.addEventListener('paste', (e) => {
      // plain text only: pasted HTML would bring foreign fonts and layout
      e.preventDefault();
      e.stopPropagation();
      const text = this.app.hiddenMode ? this.app.testClip.text : e.clipboardData.getData('text/plain'); // tests never read the real clipboard
      document.execCommand('insertText', false, text || '');
    });
    this.updateZoom();
    view.hideObject(obj.id, true);
    el.addEventListener('input', () => this.reposition());
    el.addEventListener('keydown', (e) => {
      // Escape/Enter while composing (IME) belong to the composition
      if (!(e.isComposing || e.keyCode === 229) && (e.key === 'Escape' || (e.key === 'Enter' && e.metaKey))) {
        e.preventDefault();
        e.stopPropagation();
        this.app.commitText();
      }
      e.stopPropagation();
    });
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.focus();
    // put the caret at the end
    const sel = getSelection();
    sel.selectAllChildren(el);
    if (!fresh) this.caretToEnd();
    this.app.renderPanel();
  }

  // At the end of the last line, inside it (an empty trailing line too): an
  // IME composition started between blocks loses track of its own text.
  caretToEnd() {
    const line = this.active.el.lastElementChild || this.active.el;
    const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let last = null;
    while (w.nextNode()) last = w.currentNode;
    if (last) getSelection().collapse(last, last.length);
    else getSelection().collapse(line, 0);
  }

  // Back into the box (focus drifted away): the caret where it was, or at the
  // end if the selection went elsewhere.
  refocus() {
    const { el } = this.active;
    const inside = el.contains(getSelection().anchorNode);
    el.focus();
    if (!inside) this.caretToEnd();
  }

  render(obj) {
    const { el } = this.active;
    const prim = primaryStyle(obj);
    el.style.cssText += ';' + styleCss(prim);
    el.style.lineHeight = obj.lineHeight + 'px';
    el.style.textAlign = obj.align;
    el.style.filter = obj.softness > 0 ? `blur(${obj.softness}px)` : '';
    el.innerHTML = '';
    for (const ln of obj.lines) {
      const d = document.createElement('div');
      d.dataset.dx = ln.dx || 0;
      if (ln.jw) d.dataset.jw = ln.jw;
      if (obj.align === 'left' && ln.dx) d.style.paddingLeft = ln.dx + 'px';
      for (const r of ln.runs) {
        if (!r.text) continue;
        const s = document.createElement('span');
        s.style.cssText = styleCss(r.style);
        s.textContent = r.text;
        d.appendChild(s);
      }
      if (!d.childNodes.length) d.appendChild(document.createElement('br'));
      el.appendChild(d);
    }
    this.reposition();
  }

  // Anchor: left edge, right edge or center stays put while typing.
  reposition() {
    const a = this.active;
    if (!a) return;
    const { el, obj, page } = a;
    const lay = layoutText(obj);
    // rotated: turn about the anchor, placed where the text's anchor is
    const ax = a.anchor ? a.anchor.x : obj.ax;
    el.style.top = (a.anchor ? a.anchor.y - lay.baseOff : obj.y) + 'px';
    el.style.left = el.style.right = '';
    el.style.transform = obj.rot ? `rotate(${obj.rot}deg)` : '';
    el.style.transformOrigin = a.anchor ? `${obj.align === 'right' ? '100%' : obj.align === 'center' ? '50%' : '0'} ${lay.baseOff}px` : '';
    if (obj.align === 'right') el.style.right = page.width - ax + 'px';
    else if (obj.align === 'center') {
      el.style.left = ax + 'px';
      el.style.transform = `translateX(-50%)` + (obj.rot ? ` rotate(${obj.rot}deg)` : '');
    } else el.style.left = ax + 'px';
    el.style.minHeight = lay.h + 'px';
  }

  updateZoom() {
    if (this.active) this.active.wrap.style.transform = `scale(${this.app.zoom})`;
  }

  hasSelection() {
    const s = getSelection();
    return s.rangeCount && !s.isCollapsed && this.active?.el.contains(s.anchorNode);
  }

  // Apply a style to the selection, or to everything when nothing is selected.
  applyStyle(patch) {
    const a = this.active;
    if (!a) return;
    a.dirtyProps = true;
    if (this.hasSelection() && !patch.toggle) {
      document.execCommand('styleWithCSS', false, true);
      if (patch.family) document.execCommand('fontName', false, patch.family);
      if (patch.color) document.execCommand('foreColor', false, patch.color);
      if ('weight' in patch) document.execCommand('bold');
      if ('italic' in patch) document.execCommand('italic');
      if ('underline' in patch) document.execCommand('underline');
      if (patch.size) {
        document.execCommand('styleWithCSS', false, false);
        document.execCommand('fontSize', false, '7');
        for (const f of a.el.querySelectorAll('font[size="7"]')) {
          f.removeAttribute('size');
          f.style.fontSize = patch.size + 'px';
        }
      }
    } else {
      const lines = parseEditor(a.el);
      for (const ln of lines) for (const r of ln.runs) Object.assign(r.style, patch.toggle ? patch.toggle(r.style) : patch);
      a.obj = { ...a.obj, lines };
      if (patch.size && !patch.keepLineHeight) {
        const ratio = patch.size / (a.obj.style.size || patch.size);
        a.obj.lineHeight *= ratio;
      }
      a.obj.style = { ...a.obj.style, ...(patch.toggle ? patch.toggle(a.obj.style) : patch) };
      this.render(a.obj);
    }
    a.el.focus();
  }

  setObjProps(props) {
    const a = this.active;
    if (!a) return;
    a.dirtyProps = true;
    const lines = parseEditor(a.el, a.obj.style);
    let obj = { ...a.obj, lines, ...props };
    if (props.align && props.align !== a.obj.align) {
      const lay = layoutText({ ...a.obj, lines });
      obj.ax = props.align === 'right' ? lay.x + lay.w : props.align === 'center' ? lay.x + lay.w / 2 : lay.x;
      obj.lines = lines.map((l) => ({ ...l, dx: 0 }));
      if (a.anchor) {
        // the anchor moves along the rotated baseline to the new edge
        const d = obj.ax - a.obj.ax, r = ((obj.rot || 0) * Math.PI) / 180;
        a.anchor = { x: a.anchor.x + d * Math.cos(r), y: a.anchor.y + d * Math.sin(r) };
      }
    }
    a.obj = obj;
    this.render(obj);
  }

  currentStyle() {
    const a = this.active;
    if (!a) return null;
    const s = getSelection();
    let el = a.el.querySelector('span') || a.el;
    if (s.rangeCount && a.el.contains(s.anchorNode)) el = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement;
    return readStyle(el);
  }

  // Returns {obj, changed} and tears down the DOM.
  close(commit = true) {
    const a = this.active;
    if (!a) return null;
    let obj = a.obj;
    if (commit) {
      const lines = parseEditor(a.el, a.obj.style);
      obj = withBox({ ...a.obj, lines });
      if (a.anchor) obj = keepAnchor(obj, a.anchor);
    }
    a.wrap.remove();
    a.view.hideObject(a.obj.id, false);
    this.active = null;
    const empty = obj.lines.every((l) => l.runs.every((r) => !r.text.trim()));
    const texts = (lines) => lines.map((l) => l.runs.map((r) => r.text).join('')).join('\n');
    const changed = texts(obj.lines) !== texts(JSON.parse(a.original || '[]')) || (commit && JSON.stringify(obj.lines) !== a.baseline);
    return { obj, changed: commit && (changed || !!a.dirtyProps), empty, page: a.page, fresh: a.fresh, anchor: a.anchor };
  }
}

export { quote, styleCss, readStyle }; // styleCss, readStyle: search replaces text the way the editor round-trips it
