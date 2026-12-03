// In-place rich text editor for text objects. Works in page units inside a
// wrapper scaled by the zoom, so computed styles read back directly in units.
import { lostRelease } from './activation.js';
import { layoutText, leadGap, withBox, primaryStyle, renderPristine, objectBounds, runWidth } from './render.js';
import { quote, restyled } from './fonts.js';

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
    st.underline ? `text-decoration:underline${st.ulColor ? ' ' + st.ulColor : ''};text-underline-offset:${st.ulY != null ? st.ulY + 'px' : 'auto'};text-decoration-thickness:${st.ulT != null ? st.ulT + 'px' : 'auto'};text-decoration-skip-ink:${st.ulY != null ? 'none' : 'auto'}` : '',
    // (always said: both are inherited, and the box's own style is its first run's)
    `-webkit-text-stroke:${st.stroke > 0 ? st.stroke : 0}px ${st.strokeColor || 'currentColor'}`,
    `-webkit-text-fill-color:${st.hollow ? 'transparent' : 'currentColor'}`,
    `text-shadow:${st.strike?.length ? st.strike.map(([x, y]) => `${x}px ${y}px 0 currentColor`).join(',') : 'none'}`,
    st.rise ? `vertical-align:${st.rise}px` : '',
  ].filter(Boolean).join(';');
}

function readStyle(el) {
  const editor = el.closest('.ink-preview:not(.read-native-ink)');
  editor?.classList.add('read-native-ink');
  const cs = getComputedStyle(el);
  const n = (v) => (v === 'normal' ? 0 : parseFloat(v) || 0);
  const style = {
    family: cs.fontFamily,
    size: parseFloat(cs.fontSize),
    weight: parseInt(cs.fontWeight, 10) || 400,
    italic: cs.fontStyle === 'italic' || cs.fontStyle.startsWith('oblique'),
    color: rgbToHex(cs.color),
    spacing: n(cs.letterSpacing),
    wordSpacing: n(cs.wordSpacing),
    underline: cs.textDecorationLine.includes('underline'),
    // (an underline as the page drew it: its own place, thickness and colour)
    ...(cs.textDecorationLine.includes('underline') && /px$/.test(cs.textUnderlineOffset) && /px$/.test(cs.textDecorationThickness) ? {
      ulY: parseFloat(cs.textUnderlineOffset),
      ulT: parseFloat(cs.textDecorationThickness),
      ...(cs.textDecorationColor !== cs.color ? { ulColor: rgbToHex(cs.textDecorationColor) } : {}),
    } : {}),
    ...(parseFloat(cs.webkitTextStrokeWidth) > 0 ? {
      stroke: parseFloat(cs.webkitTextStrokeWidth),
      ...(cs.webkitTextStrokeColor !== cs.color ? { strokeColor: rgbToHex(cs.webkitTextStrokeColor) } : {}),
      ...(cs.webkitTextFillColor === 'rgba(0, 0, 0, 0)' ? { hollow: true } : {}),
    } : {}),
    ...(cs.textShadow !== 'none' ? { strike: [...cs.textShadow.matchAll(/(-?[\d.e-]+)px (-?[\d.e-]+)px 0px/g)].map((m) => [+m[1], +m[2]]) } : {}),
    ...(/px$/.test(cs.verticalAlign) && parseFloat(cs.verticalAlign) ? { rise: parseFloat(cs.verticalAlign) } : {}),
  };
  editor?.classList.remove('read-native-ink');
  return style;
}

const MAC = /Mac/.test(navigator.platform);
const sameStyle = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// the same text whatever line ends a clipboard gives it
// a tab becomes four spaces: one definition of its advance for the editor and layoutText
export const untab = (s) => s.replace(/\t/g, '    ');
const clipKey = (s) => s.replace(/\r\n?/g, '\n').replace(/\s+$/, '');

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

// The editor's content as lines of runs. One block (div) is one hard line,
// or with `wrap` one paragraph, split here into the lines the browser wrapped
// it into (soft lines; a wrapped line keeps its hanging break space). The
// wrap is read from the glyph boxes: a new line starts where the next
// character sits left of the previous one and at least half a line lower, in
// the text's own frame (`angle`: its total turn on screen, degrees;
// `pitch`: the line height in CSS px).
export function parseEditor(root, fallbackStyle, { wrap = false, angle = 0, pitch = 0, lead = 0 } = {}) {
  const lines = [];
  let cur = null;
  const newLine = (dx = 0, jw = 0, fromBlock = null, rest = dx, inset = 0, just = false, lh = 0) => {
    // a block nested directly inside the block that just opened reuses its
    // still-empty line (sibling empty blocks are real blank lines)
    if (fromBlock && cur && cur.fromBlock === fromBlock.parentNode && !cur.runs.length) {
      cur.dx = dx;
      cur.rest = rest;
      if (inset) cur.inset = inset;
      else delete cur.inset;
      if (just) cur.just = true;
      else delete cur.just;
      if (lh) cur.lh = lh;
      else delete cur.lh;
      if (jw) cur.jw = jw;
      return;
    }
    cur = { dx, runs: [], segs: [], rest };
    if (inset) cur.inset = inset; // (a paragraph's own narrower column, textmodel.js paragraphs)
    if (lh) cur.lh = lh; // (lines with a line spacing of their own)
    if (just) cur.just = true; // (a justified paragraph in a block that isn't)
    if (jw) cur.jw = jw;
    if (fromBlock) cur.fromBlock = fromBlock;
    lines.push(cur);
  };
  let afterBlock = false;
  const addText = (text, el, node, off) => {
    if (!cur || afterBlock) newLine(cur?.dx || 0, 0, null, cur?.rest ?? cur?.dx ?? 0, cur?.inset, cur?.just, cur?.lh);
    afterBlock = false;
    const style = readStyle(el);
    const last = cur.runs[cur.runs.length - 1];
    if (last && sameStyle(last.style, style)) last.text += text;
    else cur.runs.push({ text, style });
    cur.segs.push({ node, off, len: text.length });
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
        let off = 0;
        ch.textContent.split('\n').forEach((part, k) => {
          if (k) newLine(cur?.dx || 0, 0, null, cur?.rest ?? cur?.dx ?? 0, cur?.inset, cur?.just, cur?.lh);
          if (part) addText(part, parentEl, ch, off);
          off += part.length + 1;
        });
      } else if (ch.nodeType === 1) {
        if (ch.tagName === 'BR') {
          // a trailing <br> inside a line just keeps an empty line open
          const isLast = endsBlock(ch);
          // (a blank line's look is its <br>'s: the line box the editor shows, r4)
          if (cur && !cur.runs.length && !cur.blank) cur.blank = readStyle(parentEl);
          if (!isLast) newLine(cur?.dx || 0, 0, null, cur?.rest ?? cur?.dx ?? 0, cur?.inset, cur?.just, cur?.lh);
        } else if (isBlock(ch)) {
          const dx = parseFloat(ch.dataset.dx || '0') || 0;
          newLine(dx, parseFloat(ch.dataset.jw || '0') || 0, ch, ch.dataset.rest != null ? parseFloat(ch.dataset.rest) || 0 : dx, parseFloat(ch.dataset.inset || '0') || 0, !!ch.dataset.just, parseFloat(ch.dataset.lh || '0') || 0);
          const gap = parseFloat(ch.dataset.gap || '0') || 0;
          if (gap) cur.gap = gap;
          else delete cur.gap;
          afterBlock = false;
          walk(ch, ch);
          afterBlock = true; // text after a nested block starts a new line
        } else walk(ch, ch);
      }
    }
  };
  walk(root, root);
  if (!lines.length) newLine(0);
  const out = [];
  for (const ln of lines) {
    const pieces = wrap ? visualLines(ln, angle, ln.lh && lead ? (pitch * ln.lh) / lead : pitch) : [ln];
    for (const pc of pieces) {
      delete pc.fromBlock;
      delete pc.segs;
      if (!wrap) delete pc.rest, delete pc.inset, delete pc.just;
      pc.runs = pc.runs.filter((r) => r.text);
      if (!pc.runs.length) pc.runs.push({ text: '', style: pc.blank || fallbackStyle || readStyle(root) });
      delete pc.blank;
      out.push(pc);
    }
  }
  return out;
}

// `o` as a box with a width to wrap to. A box of fixed lines: every line stays a hard line at its
// own start, the width its widest line's.
export function asWrapped(o) {
  if (o.wrap) return o;
  return { ...o, wrap: layoutText(o).w, lines: o.lines.map(({ jw, soft, ...l }) => ({ ...l, rest: l.dx || 0 })) };
}

function enableWrap(el) {
  Object.assign(el.style, { whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
  for (const block of el.children) block.dataset.rest = block.dataset.dx || 0;
}

function wrapRoom({ obj, el, page }) {
  if (obj.wrap) return null;
  const before = el.scrollWidth;
  if (obj.rot) return { before, width: before + 1 };
  const right = page.width - obj.ax;
  const available = obj.align === 'right' ? obj.ax : obj.align === 'center' ? 2 * Math.min(obj.ax, right) : right;
  return { before, width: Math.min(available - 0.5, obj.lines.length > 1 ? before + 1 : Infinity) };
}
// the width to wrap to for limits W apart: a box of fixed lines at its own width gets a hair more, so
// that its widest line fits in it
export const wrapAt = (o, W) => (!o.wrap && W > layoutText(o).w - 0.01 && W < layoutText(o).w + 0.5 ? layoutText(o).w + 0.5 : W);
// a width drag's two edges: never narrower than minW, and (an upright box) the dragged one not past
// the page's edge, where its handle couldn't be taken any more (a box already past it: no further)
export function limits(side, L, R, { L0, R0, minW, page, zoom }) {
  const m = page ? 14 / zoom : 0;
  if (side === 'w') return [Math.min(page ? Math.max(L, Math.min(L0, m)) : L, R0 - minW), R0];
  return [L0, Math.max(page ? Math.min(R, Math.max(R0, page.width - m)) : R, L0 + minW)];
}
// a paragraph's own narrower column when its box goes from width W0 to W: it keeps its width until
// the box's limit reaches it; a wider box gives it the room too
export const insetAt = (inset, W0, W) => Math.max(0, (inset || 0) - Math.max(0, W0 - W));
// what a paragraph's every line carries: its own narrower column, its own justification, its own line spacing
const own = (ln) => ({ ...(ln.inset ? { inset: ln.inset } : {}), ...(ln.just ? { just: true } : {}), ...(ln.lh ? { lh: ln.lh } : {}) });
// justified lines at the width the box gives them now (a justified block's, or a justified paragraph's)
const stretched = (lines, obj) => (!obj.wrap ? lines : lines.map((l) => {
  if (obj.align !== 'justify' && !l.just) return l;
  const { jw, ...rest } = l;
  return l.soft ? { ...rest, jw: obj.wrap - (l.inset || 0) - (l.dx || 0) } : rest;
}));
// A justified line's runs without its stretch (as the editor holds them: the browser stretches).
const unstretched = (ln) => ln.runs.map((r) => ({ ...r, style: { ...r.style, wordSpacing: (r.style.wordSpacing || 0) - ln.tw } }));
// The lines an edit leaves as they were (read off the editor as when it opened) are the ones it
// opened with, every space as printed; on a justified line it changed, what comes before the change
// is, and the spaces after it alone make up the width. set: { lines (as opened), parsed (as read then) }
function asSet(lines, set, parsed) {
  const key = (l) => JSON.stringify([l.runs, !!l.soft]), A = set.parsed.map(key), B = parsed.map(key), n = A.length, m = B.length;
  let p = 0, e = 0;
  while (p < n && p < m && A[p] === B[p]) p++;
  while (e < n - p && e < m - p && A[n - 1 - e] === B[m - 1 - e]) e++;
  const back = (ln, o) => ({ ...ln, runs: o.runs, ...(o.tw != null ? { tw: o.tw } : {}), ...(o.jw ? { jw: o.jw } : {}) });
  return lines.map((ln, i) => {
    if (i < p) return back(ln, set.lines[i]);
    if (i >= m - e) return back(ln, set.lines[n - m + i]);
    // A rewrap stretches the affected lines as a group. Keep the printed prefix only
    // for an edit confined to a single line.
    const o = i === p && p === n - e - 1 && p === m - e - 1 ? set.lines[p] : null;
    return o?.tw != null && ln.jw && ln.soft ? partSet(ln, o, set.parsed[p], parsed[p]) : ln;
  });
}
function partSet(ln, o, was, now) {
  const chars = (L) => L.runs.flatMap((r) => { const s = JSON.stringify(r.style); return [...r.text].map((c) => c + s); });
  const a = chars(was), b = chars(now);
  let q = 0;
  while (q < a.length && q < b.length && a[q] === b[q]) q++;
  const slice = (runs, from, to) => {
    let at = 0;
    return runs.flatMap((r) => {
      const c = [...r.text], t = c.slice(Math.max(0, from - at), Math.max(0, to - at)).join('');
      at += c.length;
      return t ? [{ ...r, text: t }] : [];
    });
  };
  // (a run's width without the spaces the line ends with, which hang)
  const width = (runs) => {
    let w = 0, end = 0;
    for (const r of runs) {
      const t = r.text.replace(/ +$/, '');
      if (t) end = w + runWidth({ ...r, text: t });
      w += runWidth(r);
    }
    return end;
  };
  const pre = slice(o.runs, 0, q), rest = slice(ln.runs, q, Infinity), target = width(o.runs);
  const left = (rest.map((r) => r.text).join('').replace(/ +$/, '').match(/ /g) || []).length, size = o.runs[0]?.style.size || 10;
  const d = target - width([...pre, ...rest]), tw = left ? d / left : 0;
  if (left ? tw < -0.12 * size : d < -0.05) return ln; // (no room after the change: the whole line takes it up)
  return { ...ln, jw: o.jw, tw: o.tw, runs: [...pre, ...rest.map((r) => ({ ...r, style: { ...r.style, wordSpacing: (r.style.wordSpacing || 0) + tw } }))] };
}
// Cut one hard line at the browser's wraps.
function visualLines(ln, angle, pitch) {
  const cuts = [];
  const a = (angle * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const range = document.createRange();
  let pos = 0, prev = null;
  for (const s of ln.segs) {
    for (let i = 0; i < s.len; i++) {
      const c = s.node.data.charCodeAt(s.off + i);
      if (c >= 0xdc00 && c <= 0xdfff) continue; // second half of a pair
      range.setStart(s.node, s.off + i);
      range.setEnd(s.node, s.off + i + (c >= 0xd800 && c <= 0xdbff ? 2 : 1));
      const r = range.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      const p = { x: cx * cos + cy * sin, y: -cx * sin + cy * cos };
      if (prev && p.x < prev.x && p.y - prev.y > 0.5 * pitch) cuts.push(pos + i);
      prev = p;
    }
    pos += s.len;
  }
  if (!cuts.length) return [{ ...ln }];
  const pieces = [];
  let at = 0, k = 0, piece = { dx: ln.dx, rest: ln.rest, runs: [], ...(ln.gap ? { gap: ln.gap } : {}), ...own(ln) };
  if (ln.jw) piece.jw = ln.jw;
  for (const r of ln.runs) {
    let text = r.text;
    while (k < cuts.length && cuts[k] < at + text.length) {
      const n = cuts[k] - at;
      if (n > 0) piece.runs.push({ text: text.slice(0, n), style: r.style });
      piece.soft = true;
      pieces.push(piece);
      piece = { dx: ln.rest ?? ln.dx, runs: [], ...own(ln) };
      text = text.slice(n);
      at += n;
      k++;
    }
    if (text) piece.runs.push({ text, style: r.style });
    at += text.length;
  }
  pieces.push(piece);
  return pieces;
}

// ponytail: only for an editor that isn't laid out: words fill each line by
// canvas widths (the browser's own line breaking may differ at the margin)
export function greedyWrap(lines, W) {
  return lines.flatMap((ln) => {
    const toks = [];
    for (const r of ln.runs) for (const m of r.text.match(/\S+\s*|\s+/g) || []) toks.push({ text: m, style: r.style });
    const out = [];
    let cur = { dx: ln.dx, rest: ln.rest, runs: [], ...own(ln) }, w = 0;
    for (const t of toks) {
      const avail = W - (ln.inset || 0) - (out.length ? ln.rest ?? ln.dx : ln.dx);
      if (cur.runs.length && w + runWidth({ ...t, text: t.text.trimEnd() }) > avail) {
        cur.soft = true;
        out.push(cur);
        cur = { dx: ln.rest ?? ln.dx, runs: [], ...own(ln) };
        w = 0;
      }
      const last = cur.runs.at(-1);
      if (last?.style === t.style) last.text += t.text;
      else cur.runs.push({ ...t });
      w += runWidth(t);
    }
    if (!cur.runs.length) cur.runs = ln.runs;
    out.push(cur);
    return out;
  });
}

// the paragraph properties a close compares (text and runs are compared as parsed)
const propsOf = (o) => JSON.stringify([o.ax, o.wrap, o.align, o.lineHeight, o.softness, o.rot]);
const intersects = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const lineRect = (ln) => {
  if (!ln.angle) return { x: ln.x, y: ln.top, w: ln.w, h: ln.bottom - ln.top };
  const c = Math.cos(ln.angle), s = Math.sin(ln.angle);
  const pts = [[ln.x, ln.top], [ln.x + ln.w, ln.top], [ln.x, ln.bottom], [ln.x + ln.w, ln.bottom]].map(([u, v]) => [u * c - v * s, u * s + v * c]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};

// A line's runs, cut where a marker waits in it, and the indices of the runs that start at one.
function cutRuns(ln) {
  const runs = [], at = [];
  let n = 0;
  for (const r of ln.runs) {
    let from = 0;
    for (const h of ln.held) {
      const k = h.at - n;
      if (k < 0 || k >= r.text.length) continue;
      if (k > from) runs.push({ ...r, text: r.text.slice(from, k) });
      at.push(runs.length);
      from = k;
    }
    runs.push(from ? { ...r, text: r.text.slice(from) } : r);
    n += r.text.length;
  }
  return { runs, at };
}

// The editor's content for an object: one block per hard line, or with a
// wrap width one per paragraph (a run of soft lines and the line ending it).
export function fillEditor(el, obj) {
  const prim = obj.style || primaryStyle(obj); // the paragraph's default, as layoutText's strut
  const just = obj.align === 'justify', left = just || obj.align === 'left';
  // (an underline, an outline, its colours and a double strike reach every run inside: the box's own only where all its runs have it)
  const runs = obj.lines.flatMap((l) => l.runs).filter((r) => r.text), all = (k) => runs.every((r) => String(r.style[k] || 0) === String(prim[k] || 0));
  el.style.cssText += ';' + styleCss({ ...prim, ...(all('underline') && all('ulY') && all('ulColor') ? {} : { underline: false }), ...(all('stroke') && all('strokeColor') && all('hollow') ? {} : { stroke: 0, strokeColor: null, hollow: false }), ...(all('strike') ? {} : { strike: null }) });
  el.style.lineHeight = obj.lineHeight + 'px';
  el.style.textAlign = obj.align;
  el.style.textAlignLast = just ? 'left' : '';
  el.style.whiteSpace = obj.wrap ? 'pre-wrap' : '';
  el.style.overflowWrap = obj.wrap ? 'break-word' : '';
  el.innerHTML = '';
  // wrapped: one block per paragraph (a run of soft lines and the line ending it)
  const blocks = [];
  for (let ln of obj.lines) {
    const b = blocks.at(-1);
    // justified: the browser stretches a wrapped paragraph's spaces itself; what a space has of its own it keeps
    if (obj.wrap && ln.soft && ln.tw != null && (just || ln.just)) ln = { ...ln, runs: unstretched(ln) };
    // (a marker that waits inside the line: the text from there on sits in such a wrapper too)
    const { runs: cut, at: waits } = obj.wrap && ln.held ? cutRuns(ln) : { runs: ln.runs, at: [] };
    if (obj.wrap && b?.open) {
      // (a wrapped line with its own space above it: the paragraph's text from here on sits in a
      // wrapper, inline, so the paragraph flows as one; showTails shows the space while the
      // line starts there, r4)
      if (ln.gap) b.tails.add(b.runs.length);
      for (const k of waits) b.tails.add(b.runs.length + k);
      b.runs.push(...cut);
      b.open = !!ln.soft;
    } else blocks.push({ dx: ln.dx || 0, rest: ln.rest ?? ln.dx ?? 0, inset: ln.inset || 0, just: !!ln.just, soft: !!ln.soft, jw: ln.jw, lh: ln.lh || 0, gap: blocks.length ? ln.gap || 0 : 0, tails: new Set(waits), runs: [...cut], open: !!ln.soft });
  }
  for (const [k, b] of blocks.entries()) {
    const d = document.createElement('div');
    d.dataset.dx = b.dx;
    if (b.lh) (d.dataset.lh = b.lh), (d.style.lineHeight = b.lh + 'px'); // (a line spacing of its own)
    const lead = k ? leadGap(prim, blocks[k - 1].lh || obj.lineHeight, b.lh || obj.lineHeight) : 0;
    if (b.gap) d.dataset.gap = b.gap; // (the line's own extra space above it, w5-i r1)
    if (b.gap + lead) d.style.marginTop = b.gap + lead + 'px';
    if (obj.wrap) {
      d.dataset.rest = b.rest;
      // (a paragraph narrower than the box: never less than a few words wide when the box is made narrow)
      if (b.inset) d.dataset.inset = b.inset;
      if (b.just && left) Object.assign(d.style, { textAlign: 'justify' }), (d.dataset.just = 1);
      if (left && b.inset) d.style.paddingRight = `max(0px, min(${b.inset}px, calc(100% - ${b.rest + 4 * prim.size}px)))`;
      if (left && (b.dx || b.rest)) Object.assign(d.style, { paddingLeft: b.rest + 'px', textIndent: b.dx - b.rest + 'px' });
    } else {
      if (b.jw) d.dataset.jw = b.jw;
      if (left && b.dx) d.style.paddingLeft = b.dx + 'px';
    }
    let into = d;
    for (const [i, r] of b.runs.entries()) {
      if (b.tails.has(i)) into = into.appendChild(Object.assign(document.createElement('span'), { className: 'ln-tail' }));
      if (!r.text) continue;
      const s = document.createElement('span');
      s.style.cssText = styleCss(r.style);
      s.textContent = r.text;
      into.appendChild(s);
    }
    if (!d.childNodes.length) d.appendChild(document.createElement('br'));
    el.appendChild(d);
  }
}

// The width the browser gives each line of `obj` on its own (trailing spaces left out), units.
export function shownWidths(obj) {
  const host = document.createElement('div');
  host.className = 'text-editor';
  Object.assign(host.style, { position: 'absolute', left: '-100000px', top: '0', visibility: 'hidden', outline: 'none', width: 'max-content' });
  for (const ln of obj.lines) {
    const d = host.appendChild(document.createElement('span'));
    Object.assign(d.style, { display: 'block', width: 'max-content', whiteSpace: 'pre' });
    const last = ln.runs.findLastIndex((r) => r.text.trim());
    ln.runs.forEach((r, i) => {
      if (i > last) return;
      const s = d.appendChild(document.createElement('span'));
      s.style.cssText = styleCss(r.style);
      s.textContent = i === last ? r.text.trimEnd() : r.text;
    });
  }
  document.body.append(host);
  const out = [...host.children].map((d) => d.getBoundingClientRect().width);
  host.remove();
  return out;
}

// The lines `obj` wraps into at its wrap width, as the editor would show
// them: the same blocks in a hidden copy of the editor, read back the same way.
export function reflowLines(obj) {
  const host = document.createElement('div');
  host.className = 'text-editor';
  Object.assign(host.style, { left: '-100000px', top: '0', visibility: 'hidden', outline: 'none' });
  fillEditor(host, obj);
  host.style.width = obj.wrap + 'px';
  document.body.appendChild(host);
  const lines = parseEditor(host, obj.style, { wrap: true, angle: 0, pitch: obj.lineHeight, lead: obj.lineHeight });
  host.remove();
  return stretched(lines, obj);
}

// Which lines of a text keep their own place after it changed (an editing session, a re-wrap):
// one mapping of the original lines' starts into the final text, whatever the edits were
// (w5-i r3). The two texts (lines joined, a hard break as "\n") are compared by words; each
// original line start is a marker between characters:
// - text typed at a line's start goes after its marker (the line still starts there);
// - a deletion removes the markers strictly inside it; a marker at its end survives and wins
//   over one at its start (the text that follows is that line's text); otherwise the one at the
//   start stays.
// A final line that starts exactly at a surviving marker takes that original line's own space
// above it (`gap`) and, for fixed lines (fixed: the object has no wrap width), its own start
// (`dx`); any other line (made by Enter, or by re-wrapping) takes the paragraph's normal
// leading. The first line keeps the block's position. Nothing else decides a gap. A marker with a
// gap that no line starts at (the box is narrower or wider now) waits on the line it lies in
// (`held`: its place in that line's text), for the width where a line starts there again.
export function mapLines(before, lines, fixed = false, tracked = null) {
  if (!before?.length) return lines;
  const text = (l) => l.runs.map((r) => r.text).join('');
  const join = (L) => {
    let s = '';
    const starts = [];
    L.forEach((l, i) => {
      starts.push(s.length);
      s += text(l) + (i < L.length - 1 && !l.soft ? '\n' : '');
    });
    return { s, starts };
  };
  const A = join(before), B = join(lines);
  const cut = (s) => {
    const out = [];
    for (const m of s.matchAll(/\n|[^\S\n]+|\S+/g)) out.push({ t: m[0], at: m.index });
    return out;
  };
  const ta = cut(A.s), tb = cut(B.s);
  // matched tokens: the common start and end, and a longest common run of words in between
  let p0 = 0;
  while (p0 < ta.length && p0 < tb.length && ta[p0].t === tb[p0].t) p0++;
  let e = 0;
  while (e < ta.length - p0 && e < tb.length - p0 && ta[ta.length - 1 - e].t === tb[tb.length - 1 - e].t) e++;
  const pairs = [];
  for (let k = 0; k < p0; k++) pairs.push([k, k]);
  const n = ta.length - p0 - e, m = tb.length - p0 - e;
  if (n > 0 && m > 0 && n * m <= 4e6) {
    // ponytail: plain LCS table over the changed middle (a few hundred words); past 4M cells it is one changed stretch
    const T = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) T[x][y] = ta[p0 + x].t === tb[p0 + y].t ? T[x + 1][y + 1] + 1 : Math.max(T[x + 1][y], T[x][y + 1]);
    for (let x = 0, y = 0; x < n && y < m; ) {
      if (ta[p0 + x].t === tb[p0 + y].t) pairs.push([p0 + x++, p0 + y++]);
      else if (T[x + 1][y] >= T[x][y + 1]) x++;
      else y++;
    }
  }
  for (let k = e; k > 0; k--) pairs.push([ta.length - k, tb.length - k]);
  // the changed stretches between matched tokens (character offsets), and the matched tokens
  const posA = (k) => (k < ta.length ? ta[k].at : A.s.length), posB = (k) => (k < tb.length ? tb[k].at : B.s.length);
  const same = [], change = [];
  let ka = 0, kb = 0;
  for (const [x, y] of [...pairs, [ta.length, tb.length]]) {
    if (x > ka || y > kb) change.push([posA(ka), posA(x), posB(kb), posB(y)]);
    if (x < ta.length) same.push([ta[x].at, ta[x].at + ta[x].t.length, tb[y].at]);
    (ka = x + 1), (kb = y + 1);
  }
  const kept = markersOf(before), marks = kept.map((m) => m.pos);
  const where = (p) => {
    for (const [a0, a1, b0, b1] of change) {
      if (a0 < p && p < a1) return -1; // (inside a deletion)
      if (p === a0 && a0 < a1 && b0 === b1 && marks.includes(a1)) return -1; // (the marker at the deletion's end wins)
      if (p === a0) return b0; // (typed text goes after it)
      if (p === a1) return b1;
    }
    for (const [a0, a1, b0] of same) if (a0 <= p && p < a1) return b0 + (p - a0);
    return p === A.s.length ? B.s.length : -1;
  };
  const at = new Map();
  // (the markers carried through the editing session itself, when it could follow every edit:
  // a text alone can't tell an Enter at a line's end from one at the next line's start)
  if (tracked) for (const m of tracked) at.set(m.pos, m);
  else for (const m of kept) {
    const q = where(m.pos);
    if (q >= 0) at.set(q, m);
  }
  return lines.map((ln, i) => {
    const { gap, held, ...rest } = ln, from = B.starts[i], to = from + text(ln).length;
    void [gap, held];
    const wait = fixed ? [] : [...at].filter(([q, m]) => m.gap && q > from && q < to).sort((p, q) => p[0] - q[0]).map(([q, m]) => ({ at: q - from, gap: m.gap }));
    if (wait.length) rest.held = wait;
    const o = i ? at.get(from) : undefined;
    if (!o) return rest;
    const out = o.gap ? { ...rest, gap: o.gap } : rest;
    return fixed && o.dx != null ? { ...out, dx: o.dx } : out;
  });
}
// The markers of an object's lines: where every line but the first starts, and those that wait in
// one (held): { k, pos, gap, dx }, by their place in the lines' joined text.
function markersOf(lines) {
  const out = [];
  let n = 0;
  lines.forEach((l, i) => {
    if (i) out.push({ k: i, pos: n, gap: l.gap || 0, dx: l.dx ?? null });
    for (const h of l.held || []) out.push({ k: i, pos: n + h.at, gap: h.gap, dx: null });
    n += l.runs.reduce((s, r) => s + r.text.length, 0) + (i < lines.length - 1 && !l.soft ? 1 : 0);
  });
  return out;
}

// The editor's text as offsets (the text mapLines compares): its blocks joined by "\n", a <br>
// that isn't its block's last child counted as "\n". segs: where each text node and <br> starts.
function editorModel(el) {
  const segs = [];
  let n = 0, ok = true;
  [...el.childNodes].forEach((b, bi) => {
    if (b.nodeType !== 1 || !/^(DIV|P)$/.test(b.tagName)) return void (ok = false);
    if (bi) n += 1;
    segs.push({ node: b, at: n, len: 0 });
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let x = w.nextNode(); x; x = w.nextNode()) {
      if (x.nodeType === 3) segs.push({ node: x, at: n, len: x.data.length }), (n += x.data.length);
      else if (x.tagName === 'BR') {
        let y = x;
        while (!y.nextSibling && y.parentNode !== b) y = y.parentNode;
        if (y.nextSibling) segs.push({ node: x, at: n, len: 1 }), (n += 1);
      } else if (/^(DIV|P)$/.test(x.tagName)) ok = false; // (a block inside a block: not followed)
    }
  });
  let text = '';
  for (const g of segs) text += g.node.nodeType === 3 ? g.node.data : g.len ? '\n' : g.at && text.length < g.at ? '\n' : '';
  return { segs, text, ok };
}
// a selection point as an offset in that text
function offsetIn(m, node, off) {
  for (const g of m.segs) if (g.node === node && node.nodeType === 3) return g.at + Math.min(off, g.len);
  const r = document.createRange();
  try { r.setStart(node, off); } catch { return null; }
  for (const g of m.segs) if (r.comparePoint(g.node, 0) >= 0) return g.at;
  return m.text.length;
}
// One edit's change, [a, b) of the old text replaced by s: from the two texts, bounded by the
// selection the edit started from (sel: [s0, s1], or null): the change can't start after s0 and
// takes in all of [s0, s1). That tells an Enter at a line's end from one at the next one's start.
function changeOf(t0, t1, sel) {
  let pre = 0;
  while (pre < t0.length && pre < t1.length && t0[pre] === t1[pre]) pre++;
  if (sel) pre = Math.min(pre, sel[0]);
  let suf = 0;
  while (suf < t0.length - pre && suf < t1.length - pre && t0[t0.length - 1 - suf] === t1[t1.length - 1 - suf]) suf++;
  if (sel) suf = Math.min(suf, t0.length - sel[1]);
  return { a: pre, b: t0.length - suf, s: t1.slice(pre, t1.length - suf) };
}
// the markers after a change (the rules in mapLines). t0: the text before it. In a block that
// wraps, a line joined onto the one before it (its hard break deleted) is that paragraph's text
// from then on, so its marker goes with the break: the space above a paragraph never comes back
// inside another one, where a wrap happens to fall on it and the open editor shows none. And a
// blank gap (blank or more) is part of what it lies between: a deletion, or text typed over a
// selection, that takes the break before it takes the gap too; the line that comes up has the
// place, so the space above, of the line it comes up to.
function moveMarks(marks, { a, b, s }, t0, wraps, blank) {
  // A selection ending at the next paragraph can leave its line break in place.
  const removedBreak = b > a && t0[b - 1] === '\n' && !s.endsWith('\n');
  const up = removedBreak && marks.find((m) => m.pos === b && m.gap >= blank);
  if (up) {
    const at = !s && marks.find((m) => m.pos === a), gap = at ? at.gap : 0;
    marks = marks.map((m) => (m === up ? { ...m, gap } : m));
  }
  const joined = wraps && removedBreak && (s || (a > 0 && t0[a - 1] !== '\n'));
  if (joined) marks = marks.filter((m) => m.pos !== b);
  const pure = b > a && !s, atEnd = pure && marks.some((m) => m.pos === b);
  const out = [];
  for (const m of marks) {
    if (m.pos > a && m.pos < b) continue;
    if (m.pos === a && atEnd) continue;
    if (m.pos === a) out.push(m);
    else if (m.pos === b) out.push({ ...m, pos: a + s.length });
    else out.push(m.pos > b ? { ...m, pos: m.pos + s.length - (b - a) } : m);
  }
  return out;
}
// Follows the original line starts through an editing session (w5-i r3): each input's change
// from the text before it and the selection it started from (Undo and Redo put back the markers
// with the text: TextEditor.snapshot). null marks: lost track (mapLines' diff decides).
// Gapped lines' wrappers back in place (showTails); false when none was shown.
function flat(el) {
  const on = el.querySelectorAll('[data-shift]');
  for (const w of on) {
    delete w.dataset.shift;
    Object.assign(w.style, { position: '', top: '', paddingBottom: '' });
  }
  return on.length > 0;
}
// lineStarts(): the offsets (editorModel's text) where the visual lines start, read with the
// paragraph as one flowing block.
// lead(a, b): how much lower block b sits below block a where their line spacings differ.
function trackLines(el, lines, lineStarts, wraps, lead, blankGap, closeGap) {
  const m0 = editorModel(el);
  let t = '';
  // (each marker carries its line's own space above it and start: nothing refers back to a line
  // array that a panel change (alignment, font, size) rebuilds, r4)
  const marks = markersOf(lines);
  lines.forEach((l, i) => {
    t += l.runs.map((r) => r.text).join('') + (i < lines.length - 1 && !l.soft ? '\n' : '');
  });
  const tr = { marks: m0.ok && m0.text === t ? marks : null, text: t, pending: null };
  // the change an edit makes is taken at the edit itself (beforeinput: its own target range, or
  // the selection then; a paste, cut or drop: the selection then), never at a key press that
  // makes no edit (an arrow, Home, End): a snapshot no input follows is dropped (r4)
  const snap = (e) => {
    if (!tr.marks) return;
    const m = editorModel(el);
    let range = null;
    const rs = e.type === 'beforeinput' && e.getTargetRanges ? e.getTargetRanges() : [];
    const r = rs[0] || (getSelection().rangeCount && el.contains(getSelection().anchorNode) ? getSelection().getRangeAt(0) : null);
    if (r) {
      const x = offsetIn(m, r.startContainer, r.startOffset), y = offsetIn(m, r.endContainer, r.endOffset);
      if (x != null && y != null) {
        range = [Math.min(x, y), Math.max(x, y)];
        const [a, b] = range;
        // Replacing the end of one line keeps the next section's break when the
        // selection reaches its start. Explicit joins and multi-line edits still work.
        if (e.inputType === 'insertText' && !e.isComposing && a < b - 1 && m.text[b - 1] === '\n' &&
            a > m.text.lastIndexOf('\n', b - 2) + 1 && tr.marks.some((k) => k.pos === b && k.gap >= blankGap())) {
          const end = m.segs.findLast((g) => g.node.nodeType === 3 && g.at + g.len === b - 1);
          if (end) {
            getSelection().setBaseAndExtent(r.startContainer, r.startOffset, end.node, end.len);
            range[1] = b - 1;
          }
        }
      }
    }
    const p = (tr.pending = { text: m.text, sel: range });
    setTimeout(() => tr.pending === p && (tr.pending = null), 0);
  };
  for (const type of ['beforeinput', 'paste', 'cut', 'drop']) el.addEventListener(type, snap, true);
  // Backspace at the start of a line with space above it takes the space (the line comes up to the
  // one above); Delete at the end of the line above the same. They join the lines only then.
  el.addEventListener('beforeinput', (e) => {
    const back = /^delete\w*Backward$/.test(e.inputType), sel = getSelection();
    if ((!back && !/^delete\w*Forward$/.test(e.inputType)) || !sel.isCollapsed || !tr.marks) return;
    const m = editorModel(el), at = offsetIn(m, sel.anchorNode, sel.anchorOffset);
    const k = at != null && m.ok && tr.marks.find((x) => x.pos === (back ? at : at + 1) && x.gap > 0.16 * blankGap());
    if (!k || m.text[k.pos - 1] !== '\n') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeGap(k.pos);
  }, true);
  // an edit runs on the paragraph as it is, one flowing block (its gapped lines' wrappers inline);
  // what they show is worked out again after it (or at once, when no input follows)
  el.addEventListener('beforeinput', () => {
    if (!flat(el)) return;
    setTimeout(() => tr.show(), 0);
  }, true);
  el.addEventListener('input', (e) => {
    const p = tr.pending;
    tr.pending = null;
    if (!tr.marks) return;
    const m = editorModel(el);
    if (!m.ok) return void (tr.marks = null);
    const t0 = p?.text ?? tr.text, t1 = m.text;
    if (t0 === t1) return void ((tr.text = t1), showGaps(m));
    const marks1 = moveMarks(tr.marks, changeOf(t0, t1, p?.sel || null), t0, wraps(), blankGap());
    tr.marks = marks1;
    tr.text = t1;
    showGaps(m);
  });
  // (the editor shows each block's own space above it from the marker at its start: a line Enter
  // made doesn't keep the copy of its source line's margin the browser gives it)
  const showGaps = (m) => {
    const grow = showTails(m);
    for (const g of m.segs) {
      if (g.node.nodeType !== 1 || g.len || !/^(DIV|P)$/.test(g.node.tagName) || g.node.parentNode !== el) continue;
      const k = g.at ? tr.marks.find((x) => x.pos === g.at) : null, gap = k ? k.gap : 0;
      const prev = g.node.previousElementSibling, top = gap + (grow.get(prev) || 0) + (prev ? lead(prev, g.node) : 0);
      g.node.style.marginTop = top ? top + 'px' : '';
      if (gap) g.node.dataset.gap = gap;
      else delete g.node.dataset.gap;
    }
  };
  // inside a wrapping paragraph: the text from a wrapper that starts a visual line at a marker
  // with a gap on is drawn that much lower (relative positioning: the layout, so every break,
  // stays that of one flowing paragraph), what follows the wrapper in the paragraph too (a line
  // joined onto it lands there). Returns how much lower each paragraph ends: the next block's
  // margin has it (showGaps)
  const showTails = (m) => {
    flat(el);
    const tails = [...el.querySelectorAll('.ln-tail')], at = new Map();
    for (const w of tails) {
      const g = m.segs.find((g) => g.node.nodeType === 3 && g.len && w.contains(g.node)), k = g && tr.marks.find((x) => x.pos === g.at && x.gap);
      if (k) at.set(w, k);
    }
    if (!at.size) return new Map();
    const starts = lineStarts(), shift = new Map(), grow = new Map();
    for (const [w, k] of at) {
      if (!starts.has(k.pos)) continue;
      const block = w.closest('.text-editor > *'), after = [];
      for (let x = w; x !== block; x = x.parentNode) for (let s = x.nextSibling; s; s = s.nextSibling) after.push(s);
      // (text with no element to move: the line has no space of its own from here on, shown or committed)
      if (after.some((s) => s.nodeType === 3 && s.data)) {
        tr.marks = tr.marks.map((x) => (x === k ? { ...x, gap: 0 } : x));
        continue;
      }
      for (const e of [w, ...after.filter((s) => s.nodeType === 1)]) shift.set(e, (shift.get(e) || 0) + k.gap);
      grow.set(block, (grow.get(block) || 0) + k.gap);
    }
    for (const [e, v] of shift) (e.dataset.shift = 1), Object.assign(e.style, { position: 'relative', top: v + 'px' });
    for (const [b, v] of grow) if (b === el.lastElementChild && v > 0) (b.dataset.shift = 1), (b.style.paddingBottom = v + 'px');
    return grow;
  };
  tr.flat = () => flat(el);
  tr.show = () => tr.marks && showGaps(editorModel(el));
  return tr;
}

const RING = 3; // the open box's outline (styles.css .text-editor: 1 px, 2 px out), CSS px
const shownLines = {}; // (a canvas for shownLines' font measures)
export class TextEditor {
  constructor(app) {
    this.app = app;
    this.active = null; // {page, view, obj, wrap, box, el, startedNew}
  }

  get isOpen() {
    return !!this.active;
  }

  open(page, view, obj, { fresh = false, source = null } = {}) {
    this.close(true);
    const wrap = document.createElement('div');
    wrap.className = 'editor-wrap';
    Object.assign(wrap.style, { position: 'absolute', left: 0, top: 0, width: page.width + 'px', height: page.height + 'px', transformOrigin: '0 0', pointerEvents: 'none' });
    // the box carries the position and turn; the text and its side handles sit in it
    const box = document.createElement('div');
    box.className = 'text-box';
    box.style.position = 'absolute';
    const el = document.createElement('div');
    el.className = 'text-editor';
    el.contentEditable = 'true';
    // the system spell checker, while editing only (Edit > Check Spelling While Typing)
    el.spellcheck = this.app.spelling !== false;
    Object.assign(el.style, { pointerEvents: 'auto', position: 'relative' });
    box.appendChild(el);
    // the width handles: at the middle of each side and at the corners (a corner is its side's)
    for (const at of ['w', 'e', 'nw', 'ne', 'sw', 'se']) {
      const h = document.createElement('div'), side = at.includes('w') ? 'w' : 'e';
      h.className = 'tb-h ed-h ' + at;
      h.dataset.side = side;
      h.title = 'Drag to change the box width';
      h.addEventListener('pointerdown', (e) => this.sideDrag(e, side));
      h.addEventListener('mousedown', (e) => e.preventDefault()); // (the caret and the selection stay)
      box.appendChild(h);
    }
    wrap.appendChild(box);
    view.inner.appendChild(wrap);
    // where the text was when it opened: what it covers there isn't new
    const own = obj.w ? objectBounds(obj) : { x: obj.ax, y: obj.y, w: 0.1, h: 0.1 };
    this.active = { page, view, obj, wrap, box, el, fresh, original: obj.original, anchor: obj.rot ? anchorOf(obj) : null, own, opened: { ...obj, lines: structuredClone(obj.lines) } };
    this.updateZoom(); // (before the first reading of its lines: wraps are read from the glyph boxes, on screen)
    this.render(obj);
    if (obj.wrap && !fresh) this.keepOriginalLines();
    this.active.lines0 = this.active.obj.lines; // (the lines as opened, for the whole session: r4)
    // (the original line starts through the session, r3; the visual lines' starts for showTails)
    this.active.track = trackLines(el, this.active.obj.lines, () => {
      const at = new Set();
      if (this.active?.el !== el) return at; // (a late show, after this edit closed)
      const lines = this.parse();
      let n = 0;
      lines.forEach((l, i) => (at.add(n), (n += l.runs.reduce((k, r) => k + r.text.length, 0) + (i < lines.length - 1 && !l.soft ? 1 : 0))));
      return at;
    }, () => !!this.active?.obj.wrap, (p, n) => this.leadOf(p, n), () => 0.5 * ((this.active?.obj.style || primaryStyle(this.active.obj)).size || 10), (pos) => this.changeSpacing((st) => ({ ...st, marks: st.marks.map((m) => (m.pos === pos ? { ...m, gap: 0 } : m)) })));
    this.active.track.show();
    const parsed = this.parse(), text = (ln) => ln.runs.map((r) => r.text).join('');
    this.active.baseline = JSON.stringify(parsed);
    const o1 = this.active.obj; // (what it opened with, for the lines an edit doesn't touch: asSet)
    this.active.set = parsed.length === o1.lines.length && parsed.every((l, i) => text(l) === text(o1.lines[i])) ? { lines: o1.lines, parsed: JSON.parse(this.active.baseline), wrap: o1.wrap, align: o1.align } : null;
    this.active.props0 = propsOf(this.active.obj);
    // copying from a paragraph remembers its runs, so pasting that text in
    // the app keeps them (the clipboard itself gets the native copy)
    const remember = () => {
      const runs = this.selectionRuns();
      this.app.textClip = runs && { key: clipKey(getSelection().toString()), runs };
    };
    el.addEventListener('copy', remember);
    el.addEventListener('cut', remember);
    el.addEventListener('paste', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = this.app.hiddenMode ? this.app.testClip.text : e.clipboardData.getData('text/plain'); // tests never read the real clipboard
      this.pasteText(text);
    });
    // (each change's step: TextEditor.step; registered after trackLines', whose own is the capture)
    let roomBeforeTyping;
    el.addEventListener('beforeinput', (e) => {
      roomBeforeTyping = null;
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
        e.preventDefault();
        return void this.undo(e.inputType === 'historyRedo');
      }
      const del = /^delete/.test(e.inputType), typed = /^insert(Text|CompositionText|Paragraph|LineBreak)$/.test(e.inputType);
      if (typed) roomBeforeTyping = wrapRoom(this.active);
      const caret = getSelection().isCollapsed;
      this.step(e.isComposing ? 'compose' : typed && caret ? 'type' : del && caret && !/Drag|Cut/.test(e.inputType) ? 'type delete' : /Drag|Drop/.test(e.inputType) ? 'drop' : typed ? 'type over' : e.inputType);
      const S = this.active.steps;
      if (!/^(type|type delete|compose|drop)$/.test(S.kind)) S.kind = typed ? 'type' : null; // (typing on after typing over a selection is the same run)
    });
    el.addEventListener('compositionend', () => this.endStep());
    for (const type of ['paste', 'cut']) el.addEventListener(type, () => (this.step(type), this.endStep()), true);
    this.updateZoom();
    if (!fresh) {
      this.active.preserveInk = true;
      this.active.raster = !!obj.rasterScale;
      this.active.source = source;
      this.updateInkPreview();
    } else view.hideObject(obj.id, true);
    el.addEventListener('input', () => {
      if (this.active?.pendingSize) this.fixSizes();
      if (this.active?.steps) this.active.steps.at = this.selKey();
      if (!this.wrapOverflow(roomBeforeTyping)) this.reposition();
      roomBeforeTyping = null;
      this.checkOverlapSoon();
    });
    el.addEventListener('keydown', (e) => {
      // a live drag (a width handle): Escape goes on to cancel it, ⌘Z / ⇧⌘Z
      // cancel it too (the app's rule for every drag), other keys wait
      if (this.app.drag) {
        if (e.key === 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') this.app.run(e.shiftKey ? 'redo' : 'undo');
        return;
      }
      // Escape/Enter while composing (IME) belong to the composition
      const ime = e.isComposing || e.keyCode === 229;
      if (!ime && (e.key === 'Escape' || (e.key === 'Enter' && e.metaKey))) {
        e.preventDefault();
        e.stopPropagation();
        this.app.finishText();
      }
      if (!ime && (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') (e.preventDefault(), this.undo(e.shiftKey, true));
      // ⌘B ⌘I ⌘U, ⌘⇧> and ⌘⇧< (size): the selection, or what is typed next
      // (⌃B, ⌃H... are caret keys on macOS: only ⌘ there)
      const mod = (MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey) && !e.altKey;
      const k = e.code === 'Period' ? '>' : e.code === 'Comma' ? '<' : e.key.toLowerCase();
      if (!ime && mod && !e.shiftKey && ['b', 'i', 'u'].includes(k)) {
        e.preventDefault();
        this.applyStyle({ b: { bold: 1 }, i: { italic: 1 }, u: { underline: 1 } }[k]);
        this.app.renderPanel();
      } else if (!ime && mod && e.shiftKey && (k === '>' || k === '<')) {
        e.preventDefault();
        const size = this.currentStyle().size;
        this.applyStyle({ size: Math.max(1, Math.round(size + (k === '>' ? 1 : -1))) });
        this.app.renderPanel();
      }
      e.stopPropagation();
    });
    // the panel follows the caret (not while one of its own fields is in use)
    const onSel = () => {
      const a = this.active;
      if (!a || !a.el.contains(getSelection().anchorNode)) return;
      this.saveSelection();
      if (document.activeElement === a.el && !a.panelQueued) {
        a.panelQueued = true;
        requestAnimationFrame(() => {
          a.panelQueued = false;
          if (this.active !== a || document.activeElement !== a.el) return;
          const key = JSON.stringify(this.spacingState()) + JSON.stringify([this.currentStyle(), this.styleStates()]);
          if (key !== a.panelKey) (a.panelKey = key), this.app.renderPanel();
        });
      }
    };
    document.addEventListener('selectionchange', onSel);
    this.active.offSel = () => document.removeEventListener('selectionchange', onSel);
    el.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      // (the browser takes a press's place in whole pixels: one that rounds off the box selects nothing)
      this.selectDrag(e, !el.contains(document.elementFromPoint(Math.floor(e.clientX), Math.floor(e.clientY))));
    });
    el.focus({ preventScroll: true });
    // put the caret at the end
    const sel = getSelection();
    sel.selectAllChildren(el);
    if (!fresh) this.caretToEnd();
    // the page as it was, to see what grown text runs into
    const a = this.active;
    renderPristine(page, page.workScale).then((c) => this.active === a && ((a.pristine = c), this.checkOverlapSoon())).catch(() => {});
    this.app.renderPanel();
  }

  // A press in the text, followed until its button is up. The browser's own drag selection stops
  // at the pointer's last place over the text: the page around it is user-select: none, and there
  // it updates nothing (with the page selectable it would go by the DOM's order, not by where the
  // pointer is). So from the first move off the text the selection is made here, from where the
  // browser started it (after it had that move). `own`: from the press on (the box's outline,
  // app.js: the browser starts nothing there).
  selectDrag(e, own = false) {
    const a = this.active, { el } = a, sel = getSelection(), id = e.pointerId;
    if (e.button !== 0) return;
    const off = new AbortController(), on = (type, fn) => window.addEventListener(type, fn, { capture: true, signal: off.signal });
    a.press = off; // (the latest press)
    const start = this.pointAt(e.clientX, e.clientY); // (now: the view may scroll while it is held)
    let behind = false; // the last move was still queued at the release (activation.js lostRelease)
    let last = null, from = null, held = null, count = 1; // (from: where it starts, once made here; held: what the press selected or met selected)
    const put = () => {
      if (this.active !== a) off.abort();
      if (off.signal.aborted || !last || !sel.rangeCount || (!from && !behind && el.contains(document.elementFromPoint(last.x, last.y)))) return;
      if (!from) {
        const r = sel.getRangeAt(0), same = held && !r.compareBoundaryPoints(Range.START_TO_START, held) && !r.compareBoundaryPoints(Range.END_TO_END, held);
        if (same && !r.collapsed && count === 1 && !e.shiftKey) return; // (a press on selected text: not yet known to be a drag of it or a new selection)
        from = start && count === 1 && !e.shiftKey ? [start.node, start.offset] : [sel.anchorNode, sel.anchorOffset];
      }
      const p = this.pointAt(last.x, last.y);
      if (!p || !el.contains(from[0])) return;
      let base = from, end = [p.node, p.offset];
      if (count > 1 && held) {
        // (a double or triple press: what it selected stays in)
        const side = held.comparePoint(...end);
        base = side < 0 ? [held.endContainer, held.endOffset] : [held.startContainer, held.startOffset];
        if (!side) end = [held.endContainer, held.endOffset];
      }
      sel.setBaseAndExtent(...base, ...end);
    };
    // The browser places a press and a drag in the text itself, by the box's place rounded to whole
    // pixels, up to half a pixel from where the glyphs are drawn: an end that came out one character
    // off is put right at the release (any other end stays, with its side of a line's wrap).
    const settle = () => {
      if (this.active !== a || a.press !== off || !sel.rangeCount || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) return;
      const fix = (n, o, p) => {
        const r = document.createRange();
        if (!p) return null;
        r.setStart(n, o);
        if (r.comparePoint(p.node, p.offset) < 0) r.setStart(p.node, p.offset);
        else r.setEnd(p.node, p.offset);
        return r.toString().length === 1 ? [p.node, p.offset] : null;
      };
      const a0 = [sel.anchorNode, sel.anchorOffset], f0 = [sel.focusNode, sel.focusOffset];
      const f1 = fix(...f0, last ? this.pointAt(last.x, last.y) : start), a1 = e.shiftKey || sel.isCollapsed ? null : fix(...a0, start);
      if (sel.isCollapsed) f1 && sel.collapse(...f1);
      else if (a1 || f1) sel.setBaseAndExtent(...(a1 || a0), ...(f1 || f0));
    };
    el.setPointerCapture(id);
    if (own) {
      el.focus({ preventScroll: true });
      if (start && e.shiftKey && el.contains(sel.anchorNode)) sel.extend(start.node, start.offset);
      else if (start) sel.collapse(start.node, start.offset);
      from = [sel.anchorNode, sel.anchorOffset];
    }
    on('mousedown', (ev) => (own ? ev.preventDefault() : (count = ev.detail))); // (own: the focus stays in the text)
    on('pointermove', (ev) => {
      if (ev.pointerId !== id) return;
      if (!(ev.buttons & 1)) return (behind = true), lostRelease(ev, off, () => off.abort()); // (a release we never saw, or right behind)
      if (!last && sel.rangeCount) held = sel.getRangeAt(0).cloneRange();
      last = { x: ev.clientX, y: ev.clientY };
      setTimeout(put);
    });
    on('mousemove', (ev) => from && ev.preventDefault()); // (the browser's is off by then)
    on('scroll', () => setTimeout(put)); // (the browser scrolls while the pointer is past the view's edge)
    on('pointerup', (ev) => {
      if (ev.pointerId !== id) return;
      // (the release is the drag's last point; the browser's own selection ends at its last move)
      if (!last && behind && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 2 && sel.rangeCount) held = sel.getRangeAt(0).cloneRange(), (last = {});
      if (last) last = { x: ev.clientX, y: ev.clientY };
      put();
      off.abort();
      if (!from && count === 1) setTimeout(settle); // (after the browser had the release)
    });
    for (const type of ['pointercancel', 'dragstart', 'beforeinput']) on(type, () => off.abort()); // (the selected text is being dragged; the text changes)
  }

  // The caret at the place in the text nearest a client point (Shift: the selection to there).
  placeCaret(x, y, extend = false) {
    const p = this.pointAt(x, y), sel = getSelection();
    if (!p) return;
    if (extend && this.active.el.contains(sel.anchorNode)) sel.extend(p.node, p.offset);
    else sel.collapse(p.node, p.offset);
  }

  // Is the client point on the open box or its outline?
  onBox(x, y) {
    const f = this.boxFrame(), p = f.to(x, y);
    return Math.abs(p.x) <= f.w / 2 + RING && Math.abs(p.y) <= f.h / 2 + RING;
  }
  // Where the client point lies about the open box's edge (its drawn outline, `out` px off the text at
  // each side): px outside it, negative inside; null: on the text or between it and the outline.
  edgeDist(x, y, [ox, oy]) {
    const f = this.boxFrame(), p = f.to(x, y), dx = Math.abs(p.x) - f.w / 2, dy = Math.abs(p.y) - f.h / 2;
    if (dx <= RING && dy <= oy / 2) return null;
    return dx > ox || dy > oy ? Math.hypot(Math.max(0, dx - ox), Math.max(0, dy - oy)) : Math.max(dx - ox, dy - oy);
  }
  // The open box moved (page units): its text, caret and undo steps stay.
  moveBy(dx, dy) {
    const a = this.active;
    if (!dx && !dy) return;
    this.step('move');
    a.at0 ||= [a.obj.ax, a.obj.y];
    a.obj = { ...a.obj, ax: a.obj.ax + dx, y: a.obj.y + dy, ...(a.obj.x != null && { x: a.obj.x + dx }) };
    if (a.anchor) a.anchor = { x: a.anchor.x + dx, y: a.anchor.y + dy };
    this.reposition();
    this.endStep();
    this.checkOverlapSoon();
  }
  // the open box's own frame (turned text): its size, client px, and a client point from its middle
  boxFrame() {
    const { el, obj, page } = this.active, r = el.getBoundingClientRect(), cs = getComputedStyle(el), z = this.app.zoom;
    const t = (((obj.rot || 0) + (page.userRotation || 0)) * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
    const mx = (r.left + r.right) / 2, my = (r.top + r.bottom) / 2;
    return { w: parseFloat(cs.width) * z, h: parseFloat(cs.height) * z, to: (x, y) => ({ x: (x - mx) * cos + (y - my) * sin, y: (y - my) * cos - (x - mx) * sin }) };
  }
  // The place in the text for a client point, on the box or anywhere around it: above the box
  // the text's start, below it its end, else on the nearest line, between the two glyphs (as
  // drawn) nearest the point; left of a line its start, right of it its end. null: no text.
  pointAt(x, y) {
    const { el, obj } = this.active, f = this.boxFrame(), p = f.to(x, y), z = this.app.zoom;
    const lines = [], range = document.createRange(), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let block = null, prev = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const br = n.nodeName === 'BR';
      if (n.nodeType !== 3 && !br) continue;
      let b = n;
      while (b.parentNode !== el) b = b.parentNode;
      const size = parseFloat(getComputedStyle(br ? n : n.parentNode).fontSize) * z;
      for (let i = 0; i < (br ? 1 : n.data.length); i++) {
        const pair = !br && /[\ud800-\udbff]/.test(n.data[i]) ? 2 : 1;
        if (!br) range.setStart(n, i), range.setEnd(n, i + pair);
        const r = (br ? n : range).getBoundingClientRect();
        if (!br && !r.width && !r.height) continue;
        const c = f.to((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        const at = br ? [...n.parentNode.childNodes].indexOf(n) : i;
        if (b !== block || c.y - prev.y > 0.5 * (+b.dataset.lh || obj.lineHeight) * z) lines.push({ g: [], y: c.y, size: 0 });
        const ln = lines.at(-1);
        ln.g.push((prev = { node: br ? n.parentNode : n, at, end: br ? at : i + pair, x: c.x, y: c.y, ch: br ? '' : n.data[i] }));
        if (size > ln.size) (ln.size = size), (ln.y = c.y); // (a raised mark doesn't say where its line is)
        block = b;
        i += pair - 1;
      }
    }
    if (!lines.length) return null;
    const first = lines[0].g[0], last = lines.at(-1).g.at(-1);
    if (p.y < -f.h / 2 - RING) return { node: first.node, offset: first.at };
    if (p.y > f.h / 2 + RING) return { node: last.node, offset: last.end };
    const far = (l) => Math.abs(p.y - l.y) - 0.6 * l.size;
    const ln = lines.reduce((m, l) => (far(l) < far(m) ? l : m));
    const best = ln.g.reduce((m, c) => (Math.abs(p.x - c.x) < Math.abs(p.x - m.x) ? c : m));
    const rtl = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(best.ch); // (a right-to-left letter's start is its right side)
    return { node: best.node, offset: p.x > best.x !== rtl ? best.end : best.at };
  }

  // The selected text as runs (a paragraph break between blocks is '\n').
  selectionRuns() {
    const a = this.active, sel = getSelection();
    if (!a || !sel.rangeCount || sel.isCollapsed || !a.el.contains(sel.anchorNode)) return null;
    const range = sel.getRangeAt(0), runs = [];
    // block by block (an empty block is an empty line), its text in the range
    let first = true;
    for (const b of a.el.children) {
      if (!range.intersectsNode(b)) continue;
      if (!first) runs.push({ text: '\n' });
      first = false;
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        if (!range.intersectsNode(n)) continue;
        const text = n.data.slice(n === range.startContainer ? range.startOffset : 0, n === range.endContainer ? range.endOffset : n.data.length);
        if (text) runs.push({ text, style: readStyle(n.parentElement) });
      }
    }
    return runs.some((r) => r.style) ? runs : null;
  }

  // Bold, italic, underline as they are: of the selection (true, false, or 'mixed' where it spans
  // both), with no selection of what is typed next (the browser's typing style).
  styleStates() {
    const st = (this.selectionRuns() || []).filter((r) => r.style && r.text.trim()).map((r) => r.style), one = {};
    for (const [k, is] of [['bold', (s) => s.weight >= 600], ['italic', (s) => s.italic], ['underline', (s) => s.underline]]) {
      const n = st.filter(is).length;
      one[k] = n && n < st.length ? 'mixed' : k !== 'underline' && st.length ? !!n : document.queryCommandState(k);
    }
    return one;
  }

  // Text copied here keeps its runs. Plain text takes the caret's style,
  // or the body style when replacing a selection that starts in a bold label.
  pasteText(text, clip = this.app.textClip) {
    if (!text) return;
    const room = wrapRoom(this.active);
    if (clip?.key === clipKey(text)) this.insertRuns(clip.runs);
    else {
      const styles = this.selectionRuns()?.filter((r) => r.style && r.text.trim()).map((r) => r.style);
      const heavy = (s) => s.weight >= 600 || s.stroke > 0 || s.strike?.length;
      const body = styles?.length && heavy(styles[0]) && styles.find((s) => !heavy(s));
      if (body) {
        const parts = text.replace(/\r\n?/g, '\n').split(/(\n)/).filter(Boolean);
        this.insertRuns(parts.map((text) => ({ text, style: body })));
      } else document.execCommand('insertText', false, untab(text));
    }
    this.wrapOverflow(room);
  }

  typeText(text) {
    const room = wrapRoom(this.active);
    document.execCommand('insertText', false, text);
    this.wrapOverflow(room);
  }

  wrapOverflow(room) {
    const a = this.active;
    if (!room || !a || a.obj.wrap || room.width < 2 || a.el.scrollWidth <= Math.max(room.before, Math.ceil(room.width))) return false;
    enableWrap(a.el);
    a.obj = { ...asWrapped(a.obj), wrap: room.width };
    this.reposition();
    a.track?.show();
    this.checkOverlapSoon();
    return true;
  }

  insertRuns(runs) {
    const a = this.active, at = getSelection().anchorNode, inJust = at && (at.nodeType === 1 ? at : at.parentElement).closest('[data-just]');
    const just = a.obj.wrap && (a.obj.align === 'justify' || inJust);
    for (const r of runs) {
      if (r.text === '\n') document.execCommand('insertParagraph');
      else {
        const css = styleCss(just ? { ...r.style, wordSpacing: 0 } : r.style);
        document.execCommand('insertHTML', false, `<span data-pasted-run style="${esc(css)}">${esc(untab(r.text))}</span>`);
        // Chromium can strip text-shadow: none when inserting into a double-struck run.
        for (const span of a.el.querySelectorAll('[data-pasted-run]')) {
          span.style.cssText = css;
          span.removeAttribute('data-pasted-run');
        }
      }
    }
    a.track?.show();
    this.reposition();
  }

  // The lines a commit would give now: as the editor shows them, each line's own place from the
  // markers the session carried when they followed every edit and the editor's text is the parsed
  // lines' text, else from the texts compared (r3); against the lines as opened (r4).
  current(parsed = this.parse()) {
    const a = this.active, tr = a.track;
    const joined = parsed.map((l, i) => l.runs.map((r) => r.text).join('') + (i < parsed.length - 1 && !l.soft ? '\n' : '')).join('');
    const tracked = tr?.marks && editorModel(a.el).text === joined ? tr.marks : null;
    this.lastMapping = tracked ? 'tracked' : 'diff'; // (tests)
    // a justified paragraph's wrapped lines are stretched to the box
    const lines = stretched(mapLines(a.lines0 || a.obj.lines, parsed, !a.obj.wrap, tracked), a.obj);
    return a.set && a.set.wrap === a.obj.wrap && a.set.align === a.obj.align ? asSet(lines, a.set, parsed) : lines;
  }
  // (tests) each visual line's first glyph box, client px: what the editor shows now
  shownLines() {
    const a = this.active, out = [], range = document.createRange();
    let prev = null;
    const w = document.createTreeWalker(a.el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      for (let i = 0; i < n.data.length; i++) {
        range.setStart(n, i);
        range.setEnd(n, i + 1);
        const r = range.getBoundingClientRect();
        if (!r.width && !r.height) continue;
        // (a new visual line: well below the glyph before, or back to the left and below it; a
        // raised or lowered mark stays on its line)
        const h = prev && prev.bottom - prev.top, down = prev && r.top - prev.top;
        if (!prev || down > 0.6 * h || (r.left < prev.left - 0.5 && down > 0.3 * h)) {
          // (its baseline: the glyph box's bottom less the font's descent, scaled to the box)
          const st = getComputedStyle(n.parentElement), g = (shownLines.ctx ||= document.createElement('canvas').getContext('2d'));
          g.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
          const mt = g.measureText(n.data[i]), k = r.height / (mt.fontBoundingBoxAscent + mt.fontBoundingBoxDescent);
          out.push({ top: r.top, bottom: r.bottom, left: r.left, base: r.bottom - mt.fontBoundingBoxDescent * k });
        }
        prev = r;
      }
    }
    return out;
  }
  // (tests) the baselines a commit now would give, page units
  previewLines() {
    const a = this.active;
    const lines = this.current();
    return layoutText(withBox({ ...a.obj, lines })).lines.map((l, i) => ({ base: l.baseline, x: l.x, text: lines[i].runs.map((r) => r.text).join('') }));
  }

  // The lines as the editor shows them now.
  parse() {
    const a = this.active;
    // an editor that isn't laid out (its page view hidden) has no glyph boxes
    // to read wraps from: its paragraphs are wrapped by canvas widths instead
    const blind = a.obj.wrap && !a.el.getClientRects().length;
    const hideInk = a.el.classList.contains('ink-preview');
    if (hideInk) a.el.classList.add('read-native-ink');
    try {
      const lines = parseEditor(a.el, a.obj.style, { wrap: !!a.obj.wrap && !blind, angle: (a.obj.rot || 0) + (a.page.userRotation || 0), pitch: a.obj.lineHeight * this.app.zoom, lead: a.obj.lineHeight });
      return blind ? greedyWrap(lines, a.obj.wrap) : lines;
    } finally {
      if (hideInk) a.el.classList.remove('read-native-ink');
    }
  }

  // Opening a paragraph must not move its text: where the browser wraps a
  // line differently from the original (a word that fits in our font but
  // didn't in the PDF's), that line end becomes a hard one; a line that no
  // longer fits widens the box.
  keepOriginalLines() {
    const a = this.active;
    const text = (ln) => ln.runs.map((r) => r.text).join('');
    for (let k = 0; k < 2 * a.obj.lines.length + 4; k++) {
      const got = this.parse(), want = a.obj.lines;
      const i = want.findIndex((ln, j) => text(ln) !== text(got[j] || { runs: [] }));
      if (i < 0) break;
      const g = text(got[i] || { runs: [] }), w = text(want[i]);
      if (g.length > w.length && want[i].soft) {
        const runs = [...want[i].runs], r = runs.at(-1);
        runs[runs.length - 1] = { ...r, text: r.text.replace(/ $/, '') };
        const { soft, jw, ...hard } = want[i];
        const next = { ...want[i + 1], rest: want[i + 1].soft ? want[i + 2]?.dx ?? 0 : want[i + 1].dx || 0 };
        a.obj = { ...a.obj, lines: want.map((ln, j) => (j === i ? { ...hard, runs } : j === i + 1 ? next : ln)) };
      } else {
        // (the other paragraphs keep their own width)
        const d = 0.25 * (want[i].runs[0]?.style.size || 10);
        let from = i, to = i;
        while (from > 0 && want[from - 1].soft) from--;
        while (want[to].soft && to < want.length - 1) to++;
        a.obj = { ...a.obj, wrap: a.obj.wrap + d, lines: want.map((ln, j) => (j >= from && j <= to ? ln : { ...ln, inset: (ln.inset || 0) + d })) };
      }
      this.render(a.obj);
    }
    a.original = JSON.stringify(a.obj.lines);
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
    el.focus({ preventScroll: true });
    if (!inside) this.caretToEnd();
  }

  // The selection as character offsets into the text, and back: a re-render
  // (a style or alignment change) keeps the caret where it was.
  selOffsets() {
    const { el } = this.active, sel = getSelection();
    if (!sel.rangeCount || !el.contains(sel.anchorNode)) return null;
    const r = sel.getRangeAt(0), at = (node, off) => {
      const pre = document.createRange();
      pre.selectNodeContents(el);
      pre.setEnd(node, off);
      return pre.toString().length;
    };
    return [at(r.startContainer, r.startOffset), at(r.endContainer, r.endOffset)];
  }
  setSelOffsets(o) {
    const { el } = this.active;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), pos = [];
    let n, seen = 0;
    while ((n = w.nextNode())) {
      for (const k of [0, 1]) if (pos[k] == null && o[k] <= seen + n.data.length) pos[k] = [n, o[k] - seen];
      seen += n.data.length;
    }
    if (!pos[0]) return;
    const sel = getSelection();
    sel.setBaseAndExtent(...pos[0], ...(pos[1] || pos[0]));
    this.saveSelection();
  }

  render(obj) {
    const { el } = this.active;
    const keep = this.selOffsets();
    fillEditor(el, obj);
    el.style.filter = !this.active.raster && obj.softness > 0 && obj.softness !== (this.active.opened.softness || 0) ? `blur(${obj.softness}px)` : '';
    this.active.track?.show(); // (each block's own space from the markers, r4)
    if (keep) this.setSelOffsets(keep);
    this.reposition();
  }

  // Anchor: left edge, right edge or center stays put while typing.
  reposition() {
    const a = this.active;
    if (!a) return;
    const { box, el, obj, page } = a;
    const lay = layoutText(obj);
    // rotated: turn about the anchor, placed where the text's anchor is
    const ax = a.anchor ? a.anchor.x : obj.ax;
    box.style.top = (a.anchor ? a.anchor.y - lay.baseOff : obj.y) + 'px';
    box.style.left = box.style.right = '';
    box.style.transform = obj.rot ? `rotate(${obj.rot}deg)` : '';
    box.style.transformOrigin = a.anchor ? `${obj.align === 'right' ? '100%' : obj.align === 'center' ? '50%' : '0'} ${lay.baseOff}px` : '';
    if (obj.align === 'right') box.style.right = page.width - ax + 'px';
    else if (obj.align === 'center') {
      box.style.left = ax + 'px';
      box.style.transform = `translateX(-50%)` + (obj.rot ? ` rotate(${obj.rot}deg)` : '');
    } else box.style.left = ax + 'px';
    el.style.width = obj.wrap ? obj.wrap + 'px' : '';
    el.style.minHeight = (obj.lines[0]?.lh || obj.lineHeight) + 'px'; // (an empty box's; its text gives it the rest)
    if (a.preserveInk && !a.previewFrame) a.previewFrame = requestAnimationFrame(() => {
      a.previewFrame = 0;
      if (this.active === a) this.updateInkPreview();
    });
  }

  updateInkPreview() {
    const a = this.active, parsed = this.parse();
    const unchanged = JSON.stringify(parsed) === a.baseline && !this.propsChanged();
    const original = unchanged && a.source ? (a.pristinePreview ||= { id: a.obj.id, obj: null, source: a.source }) : null;
    a.el.classList.toggle('ink-preview', a.raster || unchanged);
    if (!a.raster) {
      if (a.showingOriginal === unchanged) return;
      a.showingOriginal = unchanged;
      a.view.showTextPreview(original);
      a.view.hideObject(a.obj.id, !unchanged);
    } else if (unchanged) {
      a.view.showTextPreview(original);
    } else {
      const draft = this.draftObject(parsed);
      const obj = draft.lines.some((l) => l.runs.some((r) => r.text.trim())) ? this.app.rasterDraft(draft, a.anchor) : null;
      a.view.showTextPreview({ id: a.obj.id, obj });
    }
  }

  // Dragging a side handle sets the wrap width; the other side stays put.
  // A pure drag (app.drag): only the open editor changes until it's
  // committed, and a cancelled drag (Escape, a lost pointer) puts the width back.
  sideDrag(e, side) {
    e.preventDefault();
    e.stopPropagation();
    const a = this.active, app = this.app;
    if (!a || e.button !== 0 || app.drag) return;
    // (no pointer capture here: the app's drag takes it for the viewport at the
    // first move, and a capture lost on the way would cancel the drag)
    const o0 = a.obj, anchor0 = a.anchor, el = a.el;
    // a box of fixed lines gets a width to wrap to with the first move: the markup as it is, every
    // line a hard line at its own start (asWrapped)
    const fixed = { ...o0, lines: this.current() }, w = asWrapped(fixed), W0 = w.wrap;
    const L0 = w.align === 'right' ? w.ax - W0 : w.align === 'center' ? w.ax - W0 / 2 : w.ax, R0 = L0 + W0;
    const r = ((o0.rot || 0) * Math.PI) / 180;
    const minW = 3 * (primaryStyle(w).size || 10);
    const insets = [...el.children].map((b) => [b, parseFloat(b.dataset.inset || '0') || 0, b.style.paddingRight]).filter((x) => x[1]);
    // the pointer along the text's baseline, in the units of ax
    const frameX = (u) => (anchor0 ? o0.ax + (u.x - anchor0.x) * Math.cos(r) + (u.y - anchor0.y) * Math.sin(r) : u.x);
    // where on the handle it was grabbed: the edge keeps that distance
    const x0 = frameX(a.view.toUnits(e.clientX, e.clientY));
    let moved = false, g = null, lines = null;
    const unwrap = () => {
      if (o0.wrap) return;
      Object.assign(el.style, { whiteSpace: '', overflowWrap: '' });
      for (const b of el.children) delete b.dataset.rest;
    };
    const setInsets = (W) => {
      for (const [b, inset] of insets) {
        const n = insetAt(inset, W0, W);
        if (n) b.dataset.inset = n;
        else delete b.dataset.inset;
        b.style.paddingRight = n ? `max(0px, min(${n}px, calc(100% - ${(parseFloat(b.dataset.rest || '0') || 0) + 4 * (w.style?.size || 10)}px)))` : '';
      }
    };
    // (the box's top, and how far down its text may reach: the page's bottom, or where it already was)
    const top0 = w.y, floor = Math.max(a.page.height, top0 + el.offsetHeight) + 1;
    const end = () => (g?.end(), lines?.end());
    app.drag = {
      pointerId: e.pointerId,
      ownerPage: a.page,
      editorWidth: true,
      move: (ev) => {
        if (this.active !== a) return;
        let d = frameX(a.view.toUnits(ev.clientX, ev.clientY)) - x0;
        if (!moved && Math.abs(d) * app.zoom < 4) return; // (a click changes nothing)
        if (!moved) {
          moved = true;
          this.step('width'); // (before the box is made one that wraps)
          a.track?.flat();
          if (!o0.wrap) enableWrap(el);
          if (!o0.rot) g = app.guideKit?.startGuides(a.page, a.view, { x: L0, y: w.y, w: W0, h: el.offsetHeight }, new Set([w.id]));
          lines = app.guideKit?.edgeLines();
        }
        const edge = (side === 'e' ? R0 : L0) + d;
        if (g) d += g.edges([edge], [], ev).dx;
        // (the text at a width: its height; narrower makes it taller, and it stays on the page: the
        // narrowest width whose text still ends there)
        const lim = (d) => limits(side, L0 + (side === 'w' ? d : 0), R0 + (side === 'e' ? d : 0), { L0, R0, minW, page: o0.rot ? null : a.page, zoom: app.zoom });
        const fits = (d) => {
          const [L, R] = lim(d);
          setInsets(R - L);
          el.style.width = wrapAt(fixed, R - L) + 'px';
          el.style.minHeight = '';
          return top0 + el.offsetHeight <= floor;
        };
        if (!o0.rot && !fits(d)) {
          let good = 0, bad = d;
          for (let i = 0; i < 8; i++) (fits((good + bad) / 2) ? (good = (good + bad) / 2) : (bad = (good + bad) / 2));
          d = good;
        }
        const [L, R] = lim(d);
        const ax = w.align === 'right' ? R : w.align === 'center' ? (L + R) / 2 : L;
        if (anchor0) a.anchor = { x: anchor0.x + (ax - o0.ax) * Math.cos(r), y: anchor0.y + (ax - o0.ax) * Math.sin(r) };
        a.obj = { ...w, ax, wrap: wrapAt(fixed, R - L) };
        setInsets(R - L);
        this.reposition();
        a.track?.show(); // (re-wrapped: which lines start at a marker)
        this.checkOverlapSoon();
        const c = el.getBoundingClientRect(), p = a.view.toUnits(c.left, c.top), q = a.view.toUnits(c.right, c.bottom);
        const b = o0.rot ? { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x), h: Math.abs(q.y - p.y) } : { x: L, y: Math.min(p.y, q.y), w: R - L, h: Math.abs(q.y - p.y) };
        lines?.place(a.view, b, g?.hits(b, ev, [side === 'w' ? 'l' : 'r']) || null, true);
      },
      up: (ev) => {
        end();
        this.endStep();
        if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return app.openOtherTextAt?.(e, a);
      },
      cancel: () => {
        end();
        if (this.active !== a || !moved) return;
        this.endStep();
        a.track?.flat();
        unwrap();
        for (const [b, inset, pad] of insets) (b.dataset.inset = inset), (b.style.paddingRight = pad);
        a.obj = o0;
        a.anchor = anchor0;
        this.reposition();
        a.track?.show();
        this.checkOverlapSoon();
      },
    };
  }

  // A soft tint on the box while the text covers other page content (text,
  // objects, ink) it didn't cover when it opened. Once per frame.
  checkOverlapSoon() {
    const a = this.active;
    if (!a || a.overlapQueued) return;
    a.overlapQueued = true;
    requestAnimationFrame(() => {
      a.overlapQueued = false;
      if (this.active !== a) return;
      a.el.classList.toggle('overlap', this.overlaps());
      const off = this.offPage();
      if (off !== !!a.offPage) (a.offPage = off), this.app.renderPanel();
      a.el.classList.toggle('offpage', off);
    });
  }

  // does the box reach past the page's edge?
  offPage() {
    const { el, view, page } = this.active, br = el.getBoundingClientRect();
    const pts = [[br.left, br.top], [br.right, br.bottom]].map(([x, y]) => view.toUnits(x, y));
    const x0 = Math.min(pts[0].x, pts[1].x), x1 = Math.max(pts[0].x, pts[1].x), y0 = Math.min(pts[0].y, pts[1].y), y1 = Math.max(pts[0].y, pts[1].y);
    return x0 < -0.5 || y0 < -0.5 || x1 > page.width + 0.5 || y1 > page.height + 0.5;
  }

  overlaps() {
    const a = this.active, { page, view } = a;
    const br = a.el.getBoundingClientRect();
    const pts = [[br.left, br.top], [br.right, br.top], [br.left, br.bottom], [br.right, br.bottom]].map(([x, y]) => view.toUnits(x, y));
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const box = { x: Math.min(...xs) + 0.5, y: Math.min(...ys) + 0.5, w: Math.max(...xs) - Math.min(...xs) - 1, h: Math.max(...ys) - Math.min(...ys) - 1 };
    const own = a.own;
    const fresh = (r) => intersects(r, box) && !intersects(r, own);
    for (const o of page.objects) if (o.id !== a.obj.id && o.w && fresh(objectBounds(o))) return true;
    for (const ln of page._textModel?.lines || []) if (fresh(lineRect(ln)) && !page.layers.some((l) => l.srcLines?.includes(ln.id))) return true;
    // ink outside where the text was, and outside earlier erase patches
    const c = a.pristine;
    if (!c) return false;
    const s = c.width / page.width;
    const strips = [
      { x: box.x, y: box.y, w: box.w, h: own.y - box.y },
      { x: box.x, y: own.y + own.h, w: box.w, h: box.y + box.h - own.y - own.h },
      { x: box.x, y: Math.max(box.y, own.y), w: own.x - box.x, h: Math.min(box.y + box.h, own.y + own.h) - Math.max(box.y, own.y) },
      { x: own.x + own.w, y: Math.max(box.y, own.y), w: box.x + box.w - own.x - own.w, h: Math.min(box.y + box.h, own.y + own.h) - Math.max(box.y, own.y) },
    ];
    const g = c.getContext('2d', { willReadFrequently: true });
    const patches = page.layers.filter((l) => l.kind === 'patch');
    for (const st of strips) {
      const x0 = Math.max(0, Math.floor(st.x * s)), y0 = Math.max(0, Math.floor(st.y * s));
      const x1 = Math.min(c.width, Math.ceil((st.x + st.w) * s)), y1 = Math.min(c.height, Math.ceil((st.y + st.h) * s));
      if (x1 <= x0 || y1 <= y0) continue;
      const d = g.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      let n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = ((y - y0) * (x1 - x0) + (x - x0)) * 4;
        if (d[i] + d[i + 1] + d[i + 2] > 480) continue;
        const ux = (x + 0.5) / s, uy = (y + 0.5) / s;
        if (patches.some((l) => ux >= l.x && ux <= l.x + l.w && uy >= l.y && uy <= l.y + l.h)) continue;
        if (++n >= 4) return true;
      }
    }
    return false;
  }

  updateZoom() {
    if (!this.active) return;
    this.active.wrap.style.transform = `scale(${this.app.zoom})`;
    this.active.wrap.style.setProperty('--iz', 1 / this.app.zoom); // handles keep their screen size
  }

  hasSelection() {
    const s = getSelection();
    return s.rangeCount && !s.isCollapsed && this.active?.el.contains(s.anchorNode);
  }

  // Put the editor's last selection back (a panel field took the focus).
  restoreSelection() {
    const a = this.active;
    // (the text has the focus: its selection now is the one, the last saved may be older: a
    // selection's event comes a frame later, or late in a busy page)
    if (document.activeElement === a.el && getSelection().rangeCount && a.el.contains(getSelection().anchorNode)) return this.saveSelection();
    a.el.focus({ preventScroll: true });
    if (a.range && a.el.contains(a.range.startContainer)) {
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(a.range);
    }
  }

  // Apply a style to the selection, or with no selection to what is typed
  // next (the browser's typing style). `toggle` patches flip bold, italic or
  // underline; `all: true` restyles the whole text (letter spacing).
  applyStyle(patch) {
    const a = this.active;
    if (!a) return;
    this.step(patch.all ? 'all' : `style ${Object.keys(patch)}`);
    if (!patch.all && !patch.color) this.endStep();
    if (patch.all) {
      const lines = this.current(); // (each line's own place kept, r4)
      for (const ln of lines) for (const r of ln.runs) Object.assign(r.style, patch.toggle ? patch.toggle(r.style) : patch.set);
      a.obj = { ...a.obj, lines, style: { ...a.obj.style, ...(patch.toggle ? patch.toggle(a.obj.style) : patch.set) } };
      this.render(a.obj);
      a.el.focus({ preventScroll: true });
      return this.checkOverlapSoon();
    }
    a.track?.flat(); // (the edit runs on the paragraph as one flowing block)
    this.restoreSelection();
    document.execCommand('styleWithCSS', false, true);
    if (patch.family) document.execCommand('fontName', false, patch.family);
    if (patch.color) document.execCommand('foreColor', false, patch.color);
    if (patch.bold) document.execCommand('bold');
    if (patch.italic) document.execCommand('italic');
    if (patch.underline) this.ownUnderlines(), document.execCommand('underline');
    if (patch.bold || patch.italic) this.refit();
    if (patch.size) {
      // (the browser only knows seven sizes: mark with one, then set ours)
      // (set first: the command's own input event already converts)
      a.pendingSize = patch.size;
      document.execCommand('styleWithCSS', false, false);
      document.execCommand('fontSize', false, '7');
      this.fixSizes();
    }
    a.track?.show();
    this.saveSelection();
    this.checkOverlapSoon();
  }

  // (a box that is all underlined has the line itself too, and no run could be without: onto the runs)
  ownUnderlines() {
    const { el } = this.active, css = /underline/.test(el.style.textDecorationLine) && el.style.textDecoration;
    if (!css) return;
    const bare = this.textNodes().filter((n) => { for (let p = n.parentElement; p !== el; p = p.parentElement) if (/underline/.test(p.style.textDecorationLine)) return false; return true; });
    el.style.textDecoration = '';
    this.styleNodes(bare.map((n) => [n, { textDecoration: css }]));
  }
  textNodes() {
    const w = document.createTreeWalker(this.active.el, NodeFilter.SHOW_TEXT), out = [];
    while (w.nextNode()) out.push(w.currentNode);
    return out;
  }
  // [[text node, styles]]: each on an element of its own, the selection kept
  styleNodes(list) {
    const { el } = this.active, sel = getSelection(), at = el.contains(sel.anchorNode) ? [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset] : null;
    let moved = false;
    for (const [n, css] of list) {
      let s = n.parentElement;
      if (s.childNodes.length > 1 || s === el || /^(DIV|P)$/.test(s.tagName) || s.className === 'ln-tail') {
        s = document.createElement('span');
        n.replaceWith(s);
        s.append(n);
        moved = true;
      }
      Object.assign(s.style, css);
    }
    if (moved && at && document.activeElement === el) sel.setBaseAndExtent(...at);
  }

  // After bold or italic went on or off: text in a face that has the one style only (a page's own)
  // gets the stack that draws it in the new one, text the change didn't touch has its own already.
  // With no selection what is typed next the same. The first time the faces are looked for, and
  // this runs again when they are here.
  refit() {
    const a = this.active, wait = [], hits = [], sel = getSelection();
    for (const n of this.textNodes()) {
      const cs = getComputedStyle(n.parentElement), f = restyled(cs.fontFamily, parseInt(cs.fontWeight, 10) >= 600, cs.fontStyle !== 'normal');
      if (f?.then) wait.push(f);
      // (an outline or a second strike in its own colour was its bold too)
      else if (f) hits.push([n, { fontFamily: f.of(n.data), ...(f.unbold && cs.webkitTextFillColor !== 'rgba(0, 0, 0, 0)' ? { webkitTextStrokeWidth: '0px', textShadow: 'none' } : {}) }]);
    }
    if (hits.length) {
      a.track?.flat();
      this.styleNodes(hits);
      a.track?.show();
      this.saveSelection();
      this.reposition();
      this.checkOverlapSoon();
    }
    if (sel.isCollapsed && document.activeElement === a.el && a.el.contains(sel.anchorNode)) {
      const f = restyled(document.queryCommandValue('fontName'), document.queryCommandState('bold'), document.queryCommandState('italic'));
      if (f?.then) wait.push(f);
      else if (f) document.execCommand('styleWithCSS', false, true), document.execCommand('fontName', false, f.of());
    }
    const wasPending = !!a.fontRefit;
    if (wait.length) {
      const fitting = Promise.all(wait).then(() => {
        if (this.active !== a || a.fontRefit !== fitting) return;
        this.refit();
        this.app.renderPanel();
      }).finally(() => {
        if (this.active === a && a.fontRefit === fitting) {
          a.fontRefit = null;
          this.app.textFontChanged();
        }
      });
      a.fontRefit = fitting;
    } else a.fontRefit = null;
    if (wasPending !== !!a.fontRefit) this.app.textFontChanged();
  }

  waitForFont() {
    const a = this.active;
    if (a?.fontRefit) return (async () => {
      while (this.active === a && a.fontRefit) await a.fontRefit;
    })();
    return null;
  }

  // Text marked with the browser's size 7 gets the size asked for.
  fixSizes() {
    const a = this.active;
    for (const f of a.el.querySelectorAll('font[size="7"]')) {
      f.removeAttribute('size');
      f.style.fontSize = a.pendingSize + 'px';
    }
  }

  saveSelection() {
    const a = this.active, sel = getSelection();
    if (a && sel.rangeCount && a.el.contains(sel.anchorNode)) a.range = sel.getRangeAt(0).cloneRange();
  }

  // Indent the paragraphs the selection touches by `d` (left and justified text).
  indent(d) {
    const a = this.active;
    if (!a || !['left', 'justify'].includes(a.obj.align)) return;
    this.restoreSelection();
    const sel = getSelection();
    if (!sel.rangeCount) return;
    this.step('indent');
    this.endStep();
    const range = sel.getRangeAt(0), model = editorModel(a.el);
    for (const b of a.el.children) {
      if (!range.intersectsNode(b)) continue;
      const dx = parseFloat(b.dataset.dx || '0') || 0, rest = b.dataset.rest != null ? parseFloat(b.dataset.rest) || 0 : dx;
      const k = Math.max(d, -Math.min(dx, rest)); // never left of the box
      b.dataset.dx = dx + k;
      // (the line that starts this block: its own start is now this, r4)
      const at = model.segs.find((g) => g.node === b)?.at, mk = at != null && a.track?.marks?.find((x) => x.pos === at);
      if (mk && mk.dx != null) mk.dx = dx + k;
      if (a.obj.wrap) Object.assign(b.style, { paddingLeft: rest + k + 'px', textIndent: dx - rest + 'px' }), (b.dataset.rest = rest + k);
      else b.style.paddingLeft = dx + k + 'px';
    }
    this.reposition();
    this.checkOverlapSoon();
  }

  // ---------- line spacing and space before ----------
  // Both belong to the editor's blocks (a line of its own, or a wrapped paragraph): the line
  // spacing in the block (data-lh; the box's own where it has none), the space above in the marker
  // at its start. They change in place, so the text, the selection and the browser's own undo
  // stay as they are; the steps back are kept in the marker's history (trackLines), in order
  // with the typing.
  leadOf(prev, node) {
    const o = this.active?.obj;
    return o ? leadGap(o.style || primaryStyle(o), +prev.dataset.lh || o.lineHeight, +node.dataset.lh || o.lineHeight) : 0;
  }
  // the blocks the selection touches, or the one at the caret
  spacingBlocks() {
    const a = this.active, sel = getSelection(), { el } = a;
    const r = document.activeElement === el && sel.rangeCount && el.contains(sel.anchorNode) ? sel.getRangeAt(0) : a.range;
    if (!r || !el.contains(r.startContainer)) return [...el.children].slice(-1);
    const hit = [...el.children].filter((b) => r.intersectsNode(b));
    // (a selection that ends just before a line's first character doesn't touch that line)
    if (hit.length > 1) {
      const pre = document.createRange();
      pre.selectNodeContents(hit.at(-1));
      pre.setEnd(r.endContainer, r.endOffset);
      if (!pre.toString() && hit.at(-1).textContent) hit.pop();
    }
    return hit;
  }
  // { lh, sb } of those blocks (null: they differ), the type size the line spacing is a multiple
  // of, first: only the box's first line (nothing above it to have space to)
  spacingState() {
    const a = this.active, B = this.spacingBlocks(), one = (v) => (v.length && v.every((x) => Math.abs(x - v[0]) < 0.05) ? v[0] : null);
    const above = B.filter((b) => b !== a.el.firstElementChild);
    const s = B[0]?.querySelector('span'), size = parseFloat(getComputedStyle(s || B[0] || a.el).fontSize);
    return { lh: one(B.map((b) => +b.dataset.lh || a.obj.lineHeight)), sb: above.length ? one(above.map((b) => +b.dataset.gap || 0)) : 0, size, first: !above.length };
  }
  // kind 'lh' (line spacing, at least 0.8 of the type) or 'sb' (space before, at least 0), units
  setSpacing(kind, v) {
    const a = this.active;
    if (!a?.track?.marks) return;
    const B = this.spacingBlocks(), all = [...a.el.children], model = editorModel(a.el);
    const startOf = (b) => model.segs.find((g) => g.node === b).at;
    if (kind === 'lh') {
      const sizes = B.flatMap((b) => [...b.querySelectorAll('span')]).filter((x) => x.textContent).map((x) => parseFloat(getComputedStyle(x).fontSize));
      v = Math.max(v, 0.8 * Math.max(...(sizes.length ? sizes : [a.obj.style?.size || 10])));
      // (a wrapped paragraph's lines are then that far apart, each: none with a space of its own)
      const inside = B.map((b) => [startOf(b), startOf(b) + b.textContent.length]);
      this.changeSpacing((st) => ({
        ...st,
        marks: st.marks.map((m) => (m.gap && inside.some(([x, y]) => m.pos > x && m.pos <= y && model.text[m.pos - 1] !== '\n') ? { ...m, gap: 0 } : m)),
        ...(B.length === all.length ? { L: v, lh: all.map(() => 0) } : { lh: st.lh.map((x, i) => (B.includes(all[i]) ? (Math.abs(v - st.L) < 1e-6 ? 0 : v) : x)) }),
      }));
    } else {
      v = Math.max(0, v);
      const at = B.filter((b) => b !== all[0]).map(startOf);
      this.changeSpacing((st) => ({ ...st, marks: [...st.marks.map((m) => (at.includes(m.pos) ? { ...m, gap: v } : m)), ...at.filter((p) => !st.marks.some((m) => m.pos === p)).map((pos) => ({ k: null, pos, gap: v, dx: null }))].sort((x, y) => x.pos - y.pos) }));
    }
  }
  // one step: f(state) gives the state after it, { marks, lh: per block, L: the box's own }
  changeSpacing(f) {
    const a = this.active, tr = a?.track;
    if (!tr?.marks) return;
    const st0 = { marks: tr.marks, lh: [...a.el.children].map((b) => +b.dataset.lh || 0), L: a.obj.lineHeight }, st = f(st0);
    if (JSON.stringify(st0) === JSON.stringify(st)) return this.restoreSelection();
    this.step('spacing');
    this.endStep();
    this.saveSelection();
    const base0 = layoutText({ ...a.obj, lines: this.current() }).baseOff;
    tr.marks = st.marks;
    [...a.el.children].forEach((b, i) => {
      if (st.lh[i]) (b.dataset.lh = st.lh[i]), (b.style.lineHeight = st.lh[i] + 'px');
      else delete b.dataset.lh, (b.style.lineHeight = '');
    });
    a.el.style.lineHeight = st.L + 'px';
    a.obj = { ...a.obj, lineHeight: st.L };
    tr.show();
    // (the box's first line keeps its place)
    a.obj = { ...a.obj, lines: this.current() };
    a.obj = { ...a.obj, y: a.obj.y + base0 - layoutText(a.obj).baseOff };
    this.reposition();
    tr.show(); // (the box is where it is now: which wrapped lines show a space)
    this.restoreSelection();
    this.checkOverlapSoon();
  }

  // ---------- Undo and Redo while the text is open ----------
  // One list of steps for everything that changes the open text: typing (a run of it is one
  // step, until the caret goes elsewhere), Enter, pastes, the inspector's controls, the width
  // handles. A step is the whole editor as it was before: its markup, the selection, the line
  // markers and the object. (The browser's own undo knows only its own edits, and forgets them
  // when a control rebuilds the text: it isn't used.)
  snapshot() {
    const a = this.active, sel = getSelection();
    const path = (n, o) => { const out = [o]; for (; n !== a.el; n = n.parentNode) out.unshift([...n.parentNode.childNodes].indexOf(n)); return out; };
    const at = sel.rangeCount && a.el.contains(sel.anchorNode) && a.el.contains(sel.focusNode) ? [path(sel.anchorNode, sel.anchorOffset), path(sel.focusNode, sel.focusOffset)] : null;
    const shown = a.track?.flat();
    const st = { html: a.el.innerHTML, css: a.el.style.cssText, sel: at, marks: a.track?.marks ?? null, text: a.track?.text, obj: a.obj, anchor: a.anchor };
    if (shown) a.track.show();
    return st;
  }
  sameStep(x, y) {
    return x.html === y.html && x.marks === y.marks && x.obj === y.obj && JSON.stringify(x.anchor) === JSON.stringify(y.anchor);
  }
  // Before a change of `kind`: what Undo goes back to. A change of the same kind right after
  // (typing on at the same place, a slider still being dragged) belongs to the step before it.
  step(kind) {
    const a = this.active;
    if (!a) return;
    const S = (a.steps ||= { undo: [], redo: [], kind: null, at: null });
    if (S.kind === kind && (!/^type/.test(kind) || S.at === this.selKey())) return;
    S.undo.push(this.snapshot());
    if (S.undo.length > 500) S.undo.shift();
    S.redo = [];
    S.kind = kind;
  }
  endStep() {
    if (this.active?.steps) this.active.steps.kind = null;
  }
  selKey() {
    return JSON.stringify(this.selOffsets()) + this.active.el.childElementCount;
  }
  // Undo (or Redo) in the open text; nothing to go back to is nothing.
  undo(redo = false, key = false) {
    const a = this.active, S = a?.steps;
    // (one press of ⌘Z can come as the key and as the menu's command)
    const last = this.undone, t = performance.now();
    this.undone = { key, t };
    if (!S || (last && last.key !== key && t - last.t < 60)) return;
    const now = this.snapshot();
    let to = null;
    // (a step that changed nothing, a key with nothing to delete, isn't one)
    while (!to && (redo ? S.redo : S.undo).length) {
      const e = (redo ? S.redo : S.undo).pop();
      if (!this.sameStep(e, now)) to = e;
    }
    if (!to) return;
    (redo ? S.undo : S.redo).push(now);
    S.kind = null;
    a.el.style.cssText = to.css;
    a.el.innerHTML = to.html;
    a.obj = to.obj;
    a.anchor = to.anchor;
    if (a.track) (a.track.marks = to.marks), (a.track.text = to.text);
    this.updateZoom();
    this.reposition();
    a.track?.show();
    if (to.sel) {
      const node = (path) => path.slice(0, -1).reduce((n, k) => n?.childNodes[k], a.el), [x, y] = to.sel.map((q) => [node(q), q.at(-1)]);
      a.el.focus({ preventScroll: true });
      if (x[0] && y[0]) getSelection().setBaseAndExtent(...x, ...y);
      this.saveSelection();
    }
    this.checkOverlapSoon();
    this.app.renderPanel();
  }

  setObjProps(props) {
    const a = this.active;
    if (!a) return;
    this.step(Object.keys(props).join());
    if (props.align) this.endStep();
    let lines = this.current(); // (each line's own place kept, r4)
    let obj = { ...a.obj, lines, ...props };
    if (props.align && props.align !== a.obj.align) {
      const lay = layoutText({ ...a.obj, lines });
      obj.ax = props.align === 'right' ? lay.x + lay.w : props.align === 'center' ? lay.x + lay.w / 2 : lay.x;
      obj.lines = lines = lines.map(({ just, tw, ...l }) => (tw != null && obj.wrap && l.soft ? { ...l, runs: unstretched({ runs: l.runs, tw }) } : l)); // (one alignment for the whole box now)
      // a paragraph keeps its indents (they apply when it's left or justified)
      if (!obj.wrap) {
        obj.lines = lines.map((l) => ({ ...l, dx: 0 }));
        for (const mk of a.track?.marks || []) if (mk.dx != null) mk.dx = 0; // (fixed lines' starts go with it, r4)
      }
      if (a.anchor) {
        // the anchor moves along the rotated baseline to the new edge
        const d = obj.ax - a.obj.ax, r = ((obj.rot || 0) * Math.PI) / 180;
        a.anchor = { x: a.anchor.x + d * Math.cos(r), y: a.anchor.y + d * Math.sin(r) };
      }
    }
    a.obj = obj;
    this.render(obj);
    this.checkOverlapSoon();
  }

  currentStyle() {
    const a = this.active;
    if (!a) return null;
    const s = getSelection(), run = this.selectionRuns()?.find((r) => r.style && r.text.trim());
    if (run) return run.style; // (a selection may start at the end of the run before)
    let el = a.el.querySelector('span') || a.el;
    if (s.rangeCount && a.el.contains(s.anchorNode)) el = s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement;
    const st = readStyle(el);
    // (with the caret in the text, the font of what is typed next)
    return document.activeElement === a.el && s.isCollapsed ? { ...st, family: document.queryCommandValue('fontName') || st.family } : st;
  }

  draftObject(parsed) {
    const a = this.active, draft = withBox({ ...a.obj, lines: this.current(parsed) });
    return a.anchor ? keepAnchor(draft, a.anchor) : draft;
  }

  propsChanged() {
    const a = this.active;
    return propsOf(a.obj) !== a.props0 || !!a.dirtyProps || (!!a.at0 && (a.obj.ax !== a.at0[0] || a.obj.y !== a.at0[1]));
  }

  // Returns {obj, changed} and tears down the DOM. accept(obj, active): asked about a changed object
  // before that; on its false the editor stays open, and so does what close returns.
  close(commit = true, accept = null) {
    const a = this.active;
    if (!a) return null;
    let obj = a.obj, parsed = null;
    if (commit) {
      parsed = this.parse();
      obj = this.draftObject(parsed);
      // (the first line's top stays where it is, as the editor shows it while typing: its baseline
      // moves only when its own line box changes, a size or a raised mark in it, r3)
    }
    const empty = obj.lines.every((l) => l.runs.every((r) => !r.text.trim()));
    const texts = (lines) => lines.map((l) => l.runs.map((r) => r.text).join('')).join('\n');
    const changed = texts(obj.lines) !== texts(JSON.parse(a.original || '[]')) || (commit && JSON.stringify(parsed) !== a.baseline);
    const edited = commit && (changed || this.propsChanged());
    if (edited && !empty && accept && !accept(obj, a)) return false;
    a.offSel?.();
    a.wrap.remove();
    if (a.previewFrame) cancelAnimationFrame(a.previewFrame);
    if (a.preserveInk) a.view.showTextPreview(null);
    if (!a.raster) a.view.hideObject(a.obj.id, false);
    this.active = null;
    if (a.fontRefit) this.app.textFontChanged();
    // (dirtyProps: a test's "commit anyway")
    return { obj, changed: edited, empty, page: a.page, fresh: a.fresh, anchor: a.anchor, amend: !!a.amend, amendFrom: a.amendFrom, amendFresh: !!a.amendFresh };
  }
}

export { quote };
