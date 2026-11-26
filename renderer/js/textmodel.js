// Finding text on a page (PDF text layer or OCR) and turning it into an
// editable text object that matches the original font, size, color and spacing.
import { textContent, baseViewport, textOpBoxes, renderRegion, renderWithout, acquireEdit, fontObject, isDingbats, dingbat, Util, OPS } from './pdfengine.js';
import { pdfFontStyle, pdfTextWidth, familyStyle, matchScannedFont, measure, cssFont, preloadFonts, glyphBox } from './fonts.js';
import { workRegion, renderPristine, rasterInfo, layoutText, withBox, drawLayers, rasterScaleAt, rasterAt, atSourceScale, primaryStyle, runWidth, textWidth, rasterizeObject, scanCoverage, inkCell } from './render.js';
import { makeCanvas, ctxOf, otsu, dilate, fillHole, hex, crossMin } from './raster.js';
import { uid } from './model.js';
import { lineCells, withScan } from './scanwords.js';
import { scanRules } from './scanrules.js';
import { keepAnchor, shownWidths } from './texteditor.js';

const median = (arr) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

// ---------- geometry ----------
// Rotated text is grouped, matched and laid out in a frame where it runs
// horizontally: page point -> frame point (rotate by -angle) and back.
const deskew = (x, y, a) => (a ? { x: x * Math.cos(a) + y * Math.sin(a), y: -x * Math.sin(a) + y * Math.cos(a) } : { x, y });
const reskew = (x, y, a) => deskew(x, y, -a);

// Page-space bounding box of a frame rectangle.
function pageRect(x, y, w, h, a) {
  if (!a) return { x, y, w, h };
  const pts = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([u, v]) => reskew(u, v, a));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
}
const pageBox = (ln) => pageRect(ln.x, ln.top, ln.w, ln.bottom - ln.top, ln.angle);

// Nearly horizontal is horizontal (a slightly skewed scan stays a scan);
// the rest share one angle per cluster so their frames line up.
function clusterAngles(list) {
  const rot = list.filter((o) => Math.abs(o.angle) > 0.035).sort((a, b) => a.angle - b.angle);
  for (const o of list) if (Math.abs(o.angle) <= 0.035) o.angle = 0;
  for (let i = 0; i < rot.length; ) {
    let j = i;
    while (j + 1 < rot.length && rot[j + 1].angle - rot[i].angle < 0.02) j++;
    const a = median(rot.slice(i, j + 1).map((o) => o.angle));
    for (let k = i; k <= j; k++) rot[k].angle = a;
    i = j + 1;
  }
}

// ---------- PDF text layer ----------
async function vectorLines(page, free) {
  if (page.source.type !== 'pdf') return [];
  const tc = await textContent(page.pdfPage);
  const vp = baseViewport(page.pdfPage);
  const items = [];
  for (const it of tc.items) {
    if (!('str' in it) || !it.str) continue;
    const tx = Util.transform(vp.transform, it.transform);
    const size = Math.hypot(tx[2], tx[3]);
    const angle = Math.atan2(tx[1], tx[0]);
    if (size < 1) continue;
    // rotated text must be a plain rotation (not sheared or mirrored)
    const sx = Math.hypot(tx[0], tx[1]);
    if (Math.abs(angle) > 0.035 && (Math.abs(tx[0] * tx[2] + tx[1] * tx[3]) > 0.05 * sx * size || tx[0] * tx[3] - tx[1] * tx[2] > 0)) continue;
    const st = tc.styles[it.fontName] || {};
    // (the width it is set at: Tz, or a text matrix wider or narrower than it is tall)
    const hs = Math.abs(sx / size - 1) < 0.01 ? 1 : Math.round((sx / size) * 1000) / 1000;
    items.push({
      str: it.str,
      px: tx[4],
      py: tx[5],
      angle,
      size,
      ...(hs === 1 ? {} : { hs }),
      w: it.width,
      font: it.fontName,
      asc: st.ascent > 0.3 && st.ascent < 1.3 ? st.ascent : 0.85,
      desc: st.descent < 0 && st.descent > -0.6 ? -st.descent : 0.22,
    });
  }
  if (!items.some((i) => i.str.trim())) return [];
  clusterAngles(items);
  const byAngle = new Map(), angles = items.map((it) => it.angle);
  for (const it of items) {
    const p = deskew(it.px, it.py, it.angle);
    it.x = p.x;
    it.base = p.y;
    if (!byAngle.has(it.angle)) byAngle.set(it.angle, []);
    byAngle.get(it.angle).push(it);
  }
  if (!angles.every((a) => a)) free.paper = await textFree(page);
  // (a check mark in ZapfDingbats reads as one; the page's fonts are known once it was drawn)
  for (const it of items) if (isDingbats(fontObject(page.pdfPage, it.font))) it.str = [...it.str].map((c) => (c === ' ' ? c : dingbat(c))).join('');
  return (await Promise.all([...byAngle].map(([angle, list]) => linesFrom(page, list, angle, angle ? null : free.paper)))).flat();
}

// Text drawn over itself at a small offset (a double strike, fake bold) is one text: its copies come
// as items that overlap, the copy whole or going on into the text after it ("Effective Date:" and
// "Effective Date: 07/02/2026", a little right of it). What a copy repeats is left out.
async function joinStrikes(page, band) {
  for (let i = 0; i < band.items.length; i++) {
    const a = band.items[i];
    if (!a.str.trim()) continue;
    for (let k = i + 1; k < band.items.length; k++) {
      const b = band.items[k], end = a.x + a.w, tol = STRIKE * a.size;
      if (b.x > end - 0.1 * a.size) break;
      if (!b.str.trim() || b.font !== a.font || Math.abs(b.size - a.size) > 0.01 * a.size || Math.abs(b.base - (b.rise || 0) - a.base + (a.rise || 0)) > tol) continue;
      const st = { ...(await pdfFontStyle(page, a.font)), size: a.size }, wa = a.w / (textWidth(a.str, st) || 1);
      const bs = b.str.replace(/\s+$/, '');
      // (b where a's own characters stand: at index n, measured as a's are)
      let n = -1;
      for (let p = a.str.indexOf(bs[0]); p >= 0 && n < 0; p = a.str.indexOf(bs[0], p + 1)) {
        const len = Math.min(a.str.trimEnd().length - p, bs.length);
        if (len > 0 && a.str.slice(p, p + len) === bs.slice(0, len) && Math.abs(a.x + textWidth(a.str.slice(0, p), st) * wa - b.x) <= tol) n = p;
      }
      if (n < 0) continue;
      const rest = b.str.slice(a.str.trimEnd().length - n);
      if (rest.trim()) (a.str = a.str.trimEnd() + rest), (a.w = b.x + b.w - a.x);
      band.items.splice(k--, 1);
    }
  }
}

async function linesFrom(page, items, angle, paper) {
  // 1) baseline bands
  items.sort((a, b) => a.base - b.base);
  const bands = [];
  for (const it of items) {
    const b = bands[bands.length - 1];
    if (b && Math.abs(it.base - b.base) < 0.3 * Math.min(it.size, b.size)) b.items.push(it);
    else bands.push({ base: it.base, size: it.size, items: [it] });
  }
  // Raised and lowered marks (footnote numbers, ordinals, units, subscripts)
  // belong to the line they sit on, as runs with their baseline offset (rise,
  // up is positive). A run of marks is one when: (a) its size is at most 0.85
  // of the line's; (b) its baseline is off the line's by 0.15 to 0.6 of the
  // line's size; (c) it overlaps the line's height; (d) it is attached: its
  // left edge within 0.15 em of the right edge of the line's glyphs or of a
  // mark already attached (marks in a row chain), or, at the start of a line,
  // its right edge within 0.6 em before the line's first glyph (a leading
  // footnote number and a space). Anything else stays its own line.
  for (const b of bands) {
    // a shallow mark can share its line's band: its own offset is kept
    const big = Math.max(...b.items.map((it) => it.size));
    const hb = median(b.items.filter((it) => it.size > 0.85 * big).map((it) => it.base));
    for (const it of b.items) {
      const off = hb - it.base;
      if (it.size <= 0.85 * big && Math.abs(off) >= 0.15 * big) Object.assign(it, { rise: off, base: hb });
    }
    b.base = hb;
    b.size = big;
  }
  // (each item on its own: the 0.15 em limit holds at every link of a chain,
  // so one gap over it ends the chain; a mark slightly overlapping the glyph
  // before it is attached too)
  // An attached mark can anchor another mark, but its host is already settled.
  // Looking up a new host from its snapped baseline can send it back and forth.
  for (let changed = true; changed; ) {
    changed = false;
    for (const b of bands) {
      for (const it of b.items.filter((x) => !x.rise && x.str.trim())) {
        const base = it.base, size = it.size;
        const hosts = bands.filter((h) => {
          if (h === b || !h.items.length || size > 0.85 * h.size) return false;
          const off = Math.abs(h.base - base);
          if (off < 0.15 * h.size || off > 0.6 * h.size) return false;
          if (!(base - 0.85 * size < h.base + 0.25 * h.size && base + 0.25 * size > h.base - 0.85 * h.size)) return false;
          // (glyphs only: pdf.js puts a whitespace item in a gap, it is no edge)
          const em = h.size, ink = h.items.filter((o) => o.str.trim()), body = ink.filter((o) => !o.rise);
          // right after a glyph of the line or a mark already attached (0.15 em, either side)
          const after = ink.some((o) => Math.abs(it.x - (o.x + o.w)) <= 0.15 * em);
          // right before a mark already attached (the chain limit, 0.15 em)
          const before = ink.some((o) => o.rise && Math.abs(o.x - (it.x + it.w)) <= 0.15 * em);
          // at the start of a line segment (nothing of the line ends within
          // 1.6 em before it): the next BODY glyph within 0.6 em (a leading
          // footnote number and a space)
          const leading = !ink.some((o) => o.x + o.w <= it.x + 0.15 * em && o.x + o.w > it.x - 1.6 * em)
            && body.some((o) => o.x >= it.x + it.w - 0.15 * em && o.x - (it.x + it.w) <= 0.6 * em);
          return after || before || leading;
        });
        // two lines qualify: a raised mark belongs to the line below it (a
        // footnote number sits at the top of its own line), a lowered one to
        // the line above
        const host = hosts.sort((p, q) => (base < p.base ? 0 : 1) - (base < q.base ? 0 : 1))[0];
        if (!host) continue;
        b.items.splice(b.items.indexOf(it), 1);
        host.items.push(Object.assign(it, { rise: host.base - it.base, base: host.base }));
        changed = true;
      }
    }
  }
  for (let i = bands.length - 1; i >= 0; i--) if (!bands[i].items.length) bands.splice(i, 1);
  for (const band of bands) band.items.sort((a, b) => a.x - b.x);
  for (const band of bands) await joinStrikes(page, band);
  // (a rule or a change of fill down through an item: pdf.js joined two cells' words into it)
  if (paper) for (const band of bands) if (band.items.some((it) => / /.test(it.str) && paper.walls(it.x, it.x + it.w, band.base, it.size).length)) {
    band.items = (await splitAtOps(page, band, 0.02)).flatMap((it) => splitAtWalls(it, paper, band.base));
  }
  const cuts = angle ? new Set() : await findColumns(page, bands);
  // 2) split bands into line segments at big horizontal gaps and column gutters
  const lines = [];
  for (const band of bands) {
    let cur = null;
    for (const it of band.items) {
      // whitespace items can span whole table gaps; they only hint at spaces
      if (!it.str.trim()) continue;
      const gap = cur ? it.x - cur.x1 : 0;
      // (cells: a rule down between two words, or one's fill ending there)
      const wall = cur && paper && gap > -0.1 * it.size && gap <= 1.6 * Math.max(it.size, cur.size) && paper.walls(cur.x1, it.x, band.base, Math.max(it.size, cur.size), true).length;
      if (!cur || gap > 1.6 * Math.max(it.size, cur.size) || gap < -0.5 * it.size || cuts.has(it) || wall) {
        if (cur) lines.push(cur);
        cur = { items: [], x0: it.x, x1: it.x, size: it.size };
      }
      cur.items.push(it);
      cur.x1 = Math.max(cur.x1, it.x + it.w);
      cur.size = Math.max(cur.size, it.size);
    }
    if (cur) lines.push(cur);
  }
  return lines
    .map((seg) => {
      const runs = [];
      let prevEnd = null;
      // (the line's usual gap between its pieces: words placed one by one have many)
      const gaps = seg.items.slice(1).map((it, i) => it.x - seg.items[i].x - seg.items[i].w).filter((g, i) => g > 0.12 * seg.items[i + 1].size);
      const usual = gaps.length >= 3 ? median(gaps) : 0;
      for (const it of seg.items) {
        let str = it.str;
        let r = runs[runs.length - 1];
        if (prevEnd !== null && it.x - prevEnd > 0.12 * it.size && r && !/\s$/.test(r.text) && !/^\s/.test(str)) {
          // (a gap where the font, size or rise changes, or a wide one, is a space of its own exact width, so
          // what follows stays where it is when the line is retyped)
          const gap = it.x - prevEnd;
          if (r.font !== it.font || r.hs !== it.hs || Math.abs(r.size - it.size) >= 0.01 || (r.rise || 0) !== (it.rise || 0) || (gap > 0.5 * it.size && gap > 1.8 * usual)) runs.push((r = { text: ' ', font: it.font, size: it.size, ...(it.hs && { hs: it.hs }), x: prevEnd, w: gap, gap: true }));
          else str = ' ' + str;
        }
        if (r && !r.gap && r.font === it.font && r.hs === it.hs && Math.abs(r.size - it.size) < 0.01 && (r.rise || 0) === (it.rise || 0)) {
          r.text += str;
          r.w = it.x + it.w - r.x;
        } else {
          // (set a little over the run before it, or a hair after: that run ends where this one starts)
          if (r && !r.gap && Math.abs(it.x - prevEnd) > 0.3 && Math.abs(it.x - prevEnd) < 0.3 * it.size) r.w = it.x - r.x;
          runs.push({ text: str, font: it.font, size: it.size, ...(it.hs && { hs: it.hs }), x: it.x, w: it.w, ...(it.rise ? { rise: it.rise } : {}) });
        }
        prevEnd = it.x + it.w;
      }
      // trim leading/trailing whitespace runs
      while (runs.length && !runs[runs.length - 1].text.trim()) runs.pop();
      while (runs.length && !runs[0].text.trim()) runs.shift();
      if (!runs.length) return null;
      runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, '');
      runs[0].text = runs[0].text.replace(/^\s+/, '');
      const counts = new Map();
      for (const r of runs) counts.set(r.font, (counts.get(r.font) || 0) + r.text.length);
      const domFont = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const base = median(seg.items.map((i) => i.base));
      const asc = Math.max(...seg.items.map((i) => i.asc));
      const desc = Math.max(...seg.items.map((i) => i.desc));
      return {
        id: uid(),
        source: 'vector',
        text: runs.map((r) => r.text).join(''),
        runs,
        domFont,
        x: runs[0].x,
        w: runs[runs.length - 1].x + runs[runs.length - 1].w - runs[0].x,
        baseline: base,
        size: seg.size,
        asc,
        desc,
        // (its attached marks, in its frame: their glyphs are this line's, for coreEdited and wordErased)
        marks: seg.items.filter((i) => i.rise && i.str.trim()).map((i) => ({ x0: i.x, x1: i.x + i.w, base: base - i.rise, size: i.size, y0: base - i.rise - i.size * i.asc, y1: base - i.rise + i.size * i.desc })),
        // (a raised or lowered mark reaches past the line's own type)
        top: Math.min(base - seg.size * asc, ...seg.items.map((i) => base - (i.rise || 0) - i.size * i.asc)),
        bottom: Math.max(base + seg.size * desc, ...seg.items.map((i) => base - (i.rise || 0) + i.size * i.desc)),
        angle,
      };
    })
    .filter(Boolean);
}

// Columns. A gutter is a whitespace channel down at least two consecutive
// lines: on each of them the text right of it starts after a gap that is a
// gutter on that line by itself, and the text left of it shares a left edge
// (within 0.35 em, ragged layouts included). The text right of it starts at
// the same x (left-aligned column) or ends at the same x (right-aligned, like
// numbers). A gap is a gutter when it's at least 0.45 em and wider than the
// line's own word space: a space written as a character has an exact width
// (font space + Tw), so any visible excess counts; words placed one by one need
// 1.5x their usual gap. Prose under a form field fails the left edge.
// Returns the items that start a new column.
// ponytail: horizontal text only; centered columns still need the 1.6 em gap
async function findColumns(page, bands) {
  const cuts = new Set();
  const words = (b) => b.items.filter((it) => it.str.trim());
  const gapped = bands.some((b) => words(b).some((it, i, its) => i && it.x - (its[i - 1].x + its[i - 1].w) > 0.45 * it.size));
  if (!gapped) return cuts;
  for (const b of bands) b.items = await splitAtOps(page, b);
  const styles = new Map();
  const styleOf = async (it) => {
    const key = `${it.font}|${it.hs || 1}`;
    if (!styles.has(key)) styles.set(key, await pdfFontStyle(page, it.font, it.hs));
    return { ...styles.get(key), size: it.size };
  };
  for (const b of bands) {
    const its = words(b);
    b.cands = [];
    if (its.length < 2) continue;
    // the word spaces of each stretch of the band between big gaps (a stretch is one column's line, or
    // several columns' with gutters in it): those its items have inside them, as wide as they are set,
    // and the gaps between words placed one by one
    const spaces = new Map(); // a stretch's first item -> { space, placed }
    for (let i = 0; i < its.length; ) {
      let j = i + 1, e = its[i].x + its[i].w;
      for (; j < its.length && its[j].x - e <= 1.6 * its[j].size; j++) e = Math.max(e, its[j].x + its[j].w);
      const part = its.slice(i, j), typed = [], alone = [];
      for (const it of part) {
        const st = await styleOf(it), n = (it.str.trim().match(/ /g) || []).length, sp = textWidth(' ', st);
        if (n) typed.push(...Array(n).fill(sp + Math.max(0, (it.w - textWidth(it.str.trim(), st)) / n)));
        else alone.push(sp);
      }
      const gaps = part.slice(1).map((it, k) => it.x - (part[k].x + part[k].w)).filter((g) => g > 0 && g < its[0].size);
      spaces.set(its[i], { space: median(typed.length ? typed : alone), placed: gaps.length >= 3 ? 1.5 * median(gaps) : 0 });
      i = j;
    }
    let start = its[0], end = its[0].x + its[0].w, cur = null, { space, placed } = spaces.get(its[0]);
    for (const [k, it] of its.slice(1).entries()) {
      const g = it.x - end;
      // (a list marker alone before the gap, "2." or "•", is its item's start, not a column: w4-h)
      const marker = its[k] === start && MARKER.test(start.str.trim());
      if (!marker && g >= Math.max(0.45 * it.size, space + 0.05 * it.size, placed)) b.cands.push((cur = { it, x: it.x, right: it.x + it.w, left: start.x, size: it.size }));
      else if (cur) cur.right = Math.max(cur.right, it.x + it.w);
      if (g > 1.6 * it.size) (start = it), ({ space, placed } = spaces.get(it) || { space, placed });
      end = Math.max(end, it.x + it.w);
    }
  }
  bands.forEach((band, i) => {
    for (const c of band.cands) {
      for (const key of ['x', 'right']) {
        let n = 1;
        for (const dir of [-1, 1]) {
          for (let j = i + dir, prev = band, pc = c; j >= 0 && j < bands.length; j += dir) {
            const b = bands[j];
            if (Math.abs(b.base - prev.base) > 2.5 * c.size) break;
            const d = b.cands.find((d) => Math.abs(d[key] - pc[key]) < 0.35 * c.size && Math.abs(d.left - pc.left) < 0.35 * c.size);
            if (!d) break;
            n++;
            prev = b;
            pc = d;
          }
        }
        if (n >= 2) cuts.add(c.it);
      }
    }
  });
  // A column whose text runs right up to the next one on one row (a gap of a fraction of
  // an em, under the gutter test): that row is cut where a text op starts at the x where a
  // neighbouring row (within 2.5 em) starts its second column after a gutter or a big gap,
  // when both rows start at the same left edge (w4-h: a table row read as one line made
  // a box across the column rule)
  const starts = bands.map((b) => {
    const its = words(b), out = [];
    let end = its[0] ? its[0].x + its[0].w : 0;
    for (const it of its.slice(1)) {
      if (cuts.has(it) || it.x - end > 1.6 * it.size) out.push({ x: it.x, left: its[0].x, size: it.size });
      end = Math.max(end, it.x + it.w);
    }
    return out;
  });
  for (const [i, band] of bands.entries()) {
    if (starts[i].length || !words(band).length) continue;
    const near = bands.flatMap((b, j) => (j !== i && Math.abs(b.base - band.base) <= 2.5 * band.size ? starts[j] : []));
    if (!near.length) continue;
    band.items = await splitAtOps(page, band, 0.1);
    const its = words(band);
    // (a line set word by word: each of its words starts an op, and one can start at that x; only a gap wider than its word spaces cuts it)
    const gaps = its.slice(1).map((it, k) => it.x - (its[k].x + its[k].w)), usual = gaps.length > 4 ? 1.2 * median(gaps) : 0;
    for (let k = 1; k < its.length; k++) {
      const it = its[k], gap = gaps[k - 1];
      if (gap > Math.max(0.1 * it.size, usual) && near.some((c) => Math.abs(c.x - it.x) < 0.35 * c.size && Math.abs(c.left - its[0].x) < 0.35 * c.size)) cuts.add(it);
    }
  }
  return cuts;
}

// pdf.js joins text closer than 0.6 em into one item with a space, so an item
// is cut where a text op starts after a real gap (0.4 em or more): one op is one string
// the producer wrote. Both sides of a cut lie where their glyphs are (a line's letter or word
// spacing, Tc, Tw or TJ, is part of it). The pieces join up again unless they turn out to be columns.
// ponytail: only on pages with some visible gap, which is where columns are
async function splitAtOps(page, band, minGap = 0.4) {
  const size = Math.max(...band.items.map((it) => it.size));
  const ops = (await textOpBoxes(page)).filter((b) => b.y0 < band.base && b.y1 > band.base - 0.5 * size).sort((a, b) => a.x0 - b.x0);
  const glyphs = band.items.some((it) => it.str.includes(' ')) ? opGlyphs(ops, band) : [];
  const out = [];
  const queue = [...band.items];
  while (queue.length) {
    const it = queue.shift();
    let cut = null;
    const at = it.str.includes(' ') ? itemGlyphs(it, glyphs) : null;
    if (at) {
      for (let k = it.str.indexOf(' '), n = 0, c = 0; k >= 0 && !cut; k = it.str.indexOf(' ', c)) {
        n += [...it.str.slice(c, k)].filter((q) => /\S/.test(q)).length;
        c = k + 1;
        const p = at[n - 1], g = at[n];
        if (p && g?.start && g.x - p.x - p.w >= minGap * it.size) cut = { k, x: g.x, w: p.x + p.w - it.x };
      }
    } else if (it.str.includes(' ')) {
      // (its glyphs aren't known: op boxes are approximate, and the cut's x is measured with its own font)
      const style = { ...(await pdfFontStyle(page, it.font, it.hs)), size: it.size };
      for (const op of ops) {
        if (op.x0 <= it.x + 0.3 * it.size || op.x0 >= it.x + it.w - 0.3 * it.size) continue;
        for (let k = it.str.indexOf(' '); k >= 0; k = it.str.indexOf(' ', k + 1)) {
          const x = it.x + it.w - textWidth(it.str.slice(k + 1), style), d = Math.abs(x - op.x0);
          const left = textWidth(it.str.slice(0, k).replace(/\s+$/, ''), style), gap = x - it.x - left;
          if (d < 0.3 * it.size && gap >= minGap * it.size && (!cut || d < cut.d)) cut = { k, d, x, w: left };
        }
        if (cut) break;
      }
    }
    if (!cut) {
      out.push(it);
      continue;
    }
    out.push({ ...it, str: it.str.slice(0, cut.k).replace(/\s+$/, ''), w: cut.w });
    queue.unshift({ ...it, str: it.str.slice(cut.k), x: cut.x, w: it.x + it.w - cut.x }); // keeps its space if they join up again
  }
  return out;
}
// The glyphs of a band's ops along its baseline, left to right: { u (one character), x, w, start (its
// op starts with it) }. A mark's own baseline differs: its items' glyphs aren't found, which is right.
function opGlyphs(ops, band) {
  const out = [];
  for (const b of ops) {
    const sp = opSpan(b);
    if (!sp || !sp.glyphs.length || Math.abs(sp.first[1] - band.base) > 0.3 * band.size) continue;
    let start = true;
    for (const { u, at, w } of sp.glyphs) {
      const c = [...u].filter((k) => /\S/.test(k));
      c.forEach((k, j) => (out.push({ u: k, x: at[0] + (w * j) / c.length, w: w / c.length, start }), (start = false)));
    }
  }
  return out.sort((p, q) => p.x - q.x);
}
// An item's own glyphs among them, one per character that isn't a space; null when they don't read as it does.
function itemGlyphs(it, glyphs) {
  const c = [...it.str].filter((k) => /\S/.test(k)), t = 0.05 * it.size;
  const g = glyphs.filter((q) => q.x >= it.x - t && q.x < it.x + it.w - t);
  return g.length === c.length && g.every((q, i) => q.u === c[i]) ? g : null;
}

// The page without its text, 1 px per unit: what bounds cells and boxes (rules, fills,
// pictures), however it was drawn.
async function textFree(page) {
  const c = await renderRegion(page.pdfPage, { scale: 1, filter: (i, ol) => ol.fnArray[i] !== OPS.showText });
  const W = c.width, H = c.height, d = ctxOf(c).getImageData(0, 0, W, H).data;
  const u32 = new Uint32Array(d.buffer);
  // the larger channel difference of two pixels of one row
  const diff = (y, x, q) => {
    const i = (y * W + x) * 4, j = (y * W + q) * 4, a = Math.abs(d[i] - d[j]), b = Math.abs(d[i + 1] - d[j + 1]), e = Math.abs(d[i + 2] - d[j + 2]);
    return a > b ? (a > e ? a : e) : b > e ? b : e;
  };
  // The x positions of the walls between x0 and x1 (units) beside text of `size` on the baseline:
  // a rule, solid or dashed, taller than the text's line (a drawn check box's side isn't), or an
  // edge where one cell's fill ends, over two and a half lines (a highlight's isn't).
  // gapOnly: between two words, dashed rules are looked for too.
  const walls = (x0, x1, base, size, gapOnly = false) => {
    const R = 4, out = [], a = Math.max(R, Math.floor(gapOnly ? x0 - 0.5 : x0 + 0.3 * size)), z = Math.min(W - R - 1, Math.ceil(gapOnly ? x1 + 0.5 : x1 - 0.3 * size));
    const row = (f) => Math.max(0, Math.min(H - 1, Math.round(base + f * size)));
    // (plain paper behind the words, most lines of most pages: nothing to look for)
    const plain = (y) => {
      const i = y * W;
      for (let x = a - R + i, v = u32[x], e = z + R + i; x <= e; x++) if (u32[x] !== v) return false;
      return true;
    };
    if (!gapOnly && plain(row(-0.3)) && plain(row(-0.9))) return out;
    const on = (y, x) => diff(y, x, x - R) > 24 && diff(y, x, x + R) > 24;
    const share = (f0, f1, test) => {
      const r0 = row(f0), r1 = row(f1);
      let n = 0;
      for (let y = r0; y <= r1; y++) if (test(y)) n++;
      return n / (r1 - r0 + 1);
    };
    for (let x = a; x <= z; x++) {
      let hit = [-0.9, -0.3, 0.25].every((f) => on(row(f), x) || on(row(f), x + 1)) && share(-1, 0.35, (y) => on(y, x) || on(y, x + 1)) >= 0.9;
      if (!hit && gapOnly) {
        // (dashes down the column: at least two of them and the gaps between, above and below)
        const r0 = row(-3), r1 = row(2);
        let n = 0, runs = 0, was = false;
        for (let y = r0; y <= r1; y++) {
          const h = on(y, x) || on(y, x + 1);
          if (h) n++;
          if (h && !was) runs++;
          was = h;
        }
        hit = runs >= 3 && n >= 0.3 * (r1 - r0 + 1) && share(-1, 0.35, (y) => on(y, x) || on(y, x + 1)) >= 0.2;
      }
      if (!hit) {
        const edge = (y) => diff(y, x - 2, x + 2) > 8 && diff(y, x - 2, x - 4) <= 4 && diff(y, x + 2, x + 4) <= 4;
        hit = [-1.4, -0.3, 0.8].filter((f) => edge(row(f))).length > 1 && share(-1.5, 0.9, edge) >= 0.8; // (a row's rule crosses it)
      }
      if (hit) {
        if (!out.length || x - out.at(-1) > 3) out.push(x);
      }
    }
    return out;
  };
  return { d, W, H, walls };
}
// An item with a wall in it, cut at the space nearest the wall (its place measured along the
// item's width).
function splitAtWalls(it, paper, base) {
  if (!/ /.test(it.str)) return [it];
  const at = paper.walls(it.x, it.x + it.w, base, it.size);
  const n = [...it.str].length;
  const out = [];
  let from = 0, x = it.x;
  for (const wx of at) {
    let best = null;
    for (let k = it.str.indexOf(' ', from + 1); k >= 0; k = it.str.indexOf(' ', k + 1)) {
      const sx = it.x + (it.w * (k + 0.5)) / n, d = Math.abs(sx - wx);
      if (it.str.slice(from, k).trim() && it.str.slice(k).trim() && (!best || d < best.d)) best = { k, d, sx };
    }
    if (!best || best.d > 1.2 * it.size) continue;
    out.push({ ...it, str: it.str.slice(from, best.k).trimEnd(), x, w: Math.min(best.sx, wx) - 0.3 * it.size - x });
    (from = best.k + 1), (x = Math.max(best.sx, wx) + 0.3 * it.size);
  }
  if (!out.length) return [it];
  out.push({ ...it, str: it.str.slice(from).trimStart(), x, w: it.x + it.w - x });
  return out;
}

// Drop lines whose glyphs aren't actually painted (OCR'd scans have invisible text).
async function visibleOnly(page, lines, free) {
  const s = 1;
  const full = await renderPristine(page, s);
  const none = (free.paper ||= await textFree(page));
  const W = full.width, H = full.height;
  const a = ctxOf(full).getImageData(0, 0, W, H).data;
  const b = none.d, hidden = [];
  const out = lines.filter((ln) => {
    const bx = pageBox(ln);
    const x0 = Math.max(0, Math.floor(bx.x)), x1 = Math.min(W, Math.ceil(bx.x + bx.w));
    const y0 = Math.max(0, Math.floor(bx.y)), y1 = Math.min(H, Math.ceil(bx.y + bx.h));
    let diff = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 30) diff++;
    }
    const shown = diff >= Math.max(2, (x1 - x0) * (y1 - y0) * 0.01);
    if (!shown) hidden.push(ln);
    return shown;
  });
  markBarriers(out, b, W, H);
  return [...out, ...(await savedScanLines(page, hidden, out))];
}

// The lines of a scan this app recognized and saved (ocrlayer.js, the typed words over a scan
// too): invisible text in its own glyphless font, whose ascent and descent are the recognized
// line's top and bottom. They are recognized lines, as they were before the Save, so the saved
// file has its boxes and a click reads no page again.
// Other PDF render-mode-3 layers on scanned pages are read from their word advances.
async function savedScanLines(page, hidden, shown) {
  const own = new Map();
  const ours = (f) => (own.has(f) || own.set(f, /LassoGlyphless/.test(fontObject(page.pdfPage, f)?.name || '')), own.get(f));
  const boxes = shown.map(pageBox), over = (a) => boxes.some((b) => b.x < a.x + a.w && a.x < b.x + b.w && b.y < a.y + a.h && a.y < b.y + b.h); // (print under it: that is the line)
  const found = hidden.filter((l) => l.runs.every((r) => r.gap || ours(r.font)) && !over(pageBox(l)));
  if (!found.length) return [];
  // its words as written, each where it is (pdf.js makes one item of a line's words, at the first
  // one's height; a line up to two degrees off level is written as level words in steps)
  const words = [];
  for (const b of await textOpBoxes(page)) {
    const t = (b.tr === 3 && b.allUni?.join('')) || '';
    if (!t.trim()) continue;
    const { m, x, y, fs, th } = b.geo, wide = (-b.allParts.reduce((u, v) => u + v, 0) / 1000) * fs * th;
    const q = [[x, y + 0.8 * fs], [x + wide, y + 0.8 * fs], [x + wide, y - 0.2 * fs], [x, y - 0.2 * fs]].map(([u, v]) => ({ x: u * m[0] + v * m[2] + m[4], y: u * m[1] + v * m[3] + m[5] }));
    const xs = q.map((p) => p.x), ys = q.map((p) => p.y);
    words.push({ text: t.trim(), q, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
  }
  const lines = found.map((l) => {
    const W = l.text.split(/\s+/), o = reskew(l.x, l.top, l.angle);
    let best = -1, d = l.size;
    for (let i = 0; i + W.length <= words.length; i++) {
      const e = Math.hypot(words[i].q[0].x - o.x, words[i].q[0].y - o.y);
      if (e < d && W.every((t, k) => words[i + k].text.normalize('NFKC') === t.normalize('NFKC'))) (best = i), (d = e);
    }
    const ws = best < 0 ? null : words.slice(best, best + W.length);
    const out = { id: l.id, source: 'ocr', layer: true, text: l.text, domFont: 'ocr', angle: l.angle, x: l.x, w: l.w, top: l.top, bottom: l.bottom, words: ws?.map(({ text, x, y, w, h }) => ({ text, x, y, w, h })) };
    if (ws && !l.angle && ws.length > 1) {
      const at = ws.map((w) => [(w.q[2].x + w.q[3].x) / 2, w.q[3].y]), n = at.length, mx = at.reduce((u, p) => u + p[0], 0) / n, my = at.reduce((u, p) => u + p[1], 0) / n;
      const sxx = at.reduce((u, p) => u + (p[0] - mx) ** 2, 0), k = sxx ? at.reduce((u, p) => u + (p[0] - mx) * (p[1] - my), 0) / sxx : 0;
      // (the box around the sloping line, as ocrLines has it)
      const ends = [l.x, l.x + l.w].map((x) => my + k * (x - mx)), h = l.bottom - l.top;
      (out.top = Math.min(...ends) - h), (out.bottom = Math.max(...ends));
      out.quad = [[l.x, ends[0] - h], [l.x + l.w, ends[1] - h], [l.x + l.w, ends[1]], [l.x, ends[0]]].map(([x, y]) => ({ x, y }));
    }
    return out;
  });
  for (const l of lines) (l.size = (l.bottom - l.top) * 0.72), (l.baseline = l.top + (l.bottom - l.top) * 0.8);
  return lines;
}

// What is drawn between two lines of one column (a ruled line, a cell's border, a picture)
// keeps them in separate boxes (stacks): `barred` on the upper line holds the lines below
// that something lies before. Read from the render without text the line reader already
// makes (d, 1 px per unit), so it costs no operator list and knows every way of drawing a
// rule. Compared with the paper behind each line's own words, so a background, a highlight
// or a scan behind both is nothing. A line's own underline (above 0.3 em under its baseline)
// is no rule.
// ponytail: upright text only; a table without rules whose cells differ only in shading has none
function markBarriers(lines, d, W, H) {
  const far = (p, q) => p - q > 24 || q - p > 24;
  const off = (x, y, c) => {
    const i = (y * W + x) * 4;
    return far(d[i], c[0]) || far(d[i + 1], c[1]) || far(d[i + 2], c[2]);
  };
  const clampX = (x) => Math.max(0, Math.min(W, Math.round(x))), clampY = (y) => Math.max(0, Math.min(H - 1, Math.round(y)));
  // (about a hundred points across is plenty for a rule, and keeps a dense page at a few ms)
  const step = (w, n = 100) => Math.max(1, Math.floor(w / n));
  // the paper behind a line's words, and how much of it isn't that colour
  const paper = new Map();
  const paperOf = (l) => {
    if (paper.has(l)) return paper.get(l);
    const x0 = clampX(l.x), x1 = Math.max(x0 + 1, clampX(l.x + l.w)), at = [];
    for (const f of [0.5, 0.3, 0.1]) for (let x = x0, y = clampY(l.baseline - f * l.size); x < x1 && x < W; x += step(x1 - x0, 25)) at.push([x, y]);
    const c = [0, 1, 2].map((k) => median(at.map(([x, y]) => d[(y * W + x) * 4 + k])));
    const p = { c, noise: at.filter(([x, y]) => off(x, y, c)).length / Math.max(1, at.length) };
    paper.set(l, p);
    return p;
  };
  // dashes or dots in a row, across what the two lines share and on past it on both sides: every
  // gap between them at most 1.5 em, 30% of the way drawn, thin (a picture isn't)
  const lum = (x, y) => { const i = (y * W + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
  const dashed = (y0, y1, x0, x1, size) => {
    const e0 = clampX(x0 - 3 * size), e1 = clampX(x1 + 3 * size), T = 4;
    for (let y = Math.max(T, y0); y <= Math.min(H - 1 - T, y1); y++) {
      let runs = 0, n = 0, was = false, last = -1, ok = true, first = -1;
      for (let x = e0; x < e1; x++) {
        const v = lum(x, y), h = Math.abs(v - lum(x, y - T)) > 20 && Math.abs(v - lum(x, y + T)) > 20;
        if (h) {
          if (last >= 0 && x - last > 1.5 * size && x > x0 && last < x1) ok = false;
          if (first < 0) first = x;
          last = x;
          n++;
          if (!was) runs++;
        }
        was = h;
      }
      if (ok && runs >= 3 && first <= x0 + 1 && last >= x1 - 1 && n >= 0.3 * (last - first + 1)) return true;
    }
    return false;
  };
  // the two lines on different fills, each running on past its words on both sides (cells; a
  // highlight ends with them)
  const fills = (a, b) => {
    const px = (x, y) => { const i = (clampY(y) * W + Math.max(0, Math.min(W - 1, Math.round(x)))) * 4; return [d[i], d[i + 1], d[i + 2]]; };
    const same = (p, q) => Math.max(...p.map((v, k) => Math.abs(v - q[k]))) <= 4;
    const over = (l, c) => same(px(l.x - 0.6 * l.size, l.baseline - 0.35 * l.size), c) && same(px(l.x + l.w + 0.6 * l.size, l.baseline - 0.35 * l.size), c);
    const pa = paperOf(a).c, pb = paperOf(b).c;
    return Math.max(...pa.map((v, k) => Math.abs(v - pb[k]))) > 8 && over(a, pa) && over(b, pb);
  };
  // two lines between the same four walls (rules, solid or dashed across; or the edges of a fill):
  // one cell's, whatever their sizes
  const oneCell = (a, b) => {
    const c = paperOf(a).c, size = Math.max(a.size, b.size), y0 = clampY(a.baseline - a.size), y1 = clampY(b.baseline + 0.3 * b.size);
    const col = (x) => {
      let n = 0;
      for (let y = y0; y <= y1; y++) if (off(x, y, c)) n++;
      return n >= 0.9 * (y1 - y0 + 1);
    };
    let x0 = clampX(Math.min(a.x, b.x)), x1 = Math.min(W - 1, clampX(Math.max(a.x + a.w, b.x + b.w)));
    const far0 = x0 - 6 * size;
    while (x0 > 0 && x0 > far0 && !col(x0)) x0--;
    while (x1 < W - 1 && !col(x1)) x1++;
    if (!col(x0) || !col(x1) || x1 === W - 1 || x0 === 0) return false;
    const row = (y) => {
      let n = 0, k = 0;
      for (let x = x0 + 2; x < x1 - 1; x += step(x1 - x0)) if ((k++, off(x, y, c))) n++;
      return k > 2 && n >= 0.4 * k;
    };
    const reach = 4 * size;
    let up = y0, dn = y1;
    while (up > 0 && y0 - up < reach && !row(up)) up--;
    while (dn < H - 1 && dn - y1 < reach && !row(dn)) dn++;
    return row(up) && row(dn);
  };
  const sorted = lines.filter((l) => !l.angle).sort((a, b) => a.baseline - b.baseline);
  sorted.forEach((a, i) => {
    let next = Infinity; // (the nearest line below that shares some of its width: only its row matters)
    for (let j = i + 1; j < sorted.length && sorted[j].baseline - a.baseline <= PITCH_MAX * Math.max(a.size, sorted[j].size); j++) {
      const b = sorted[j];
      if (b.baseline - a.baseline < 0.8 * Math.max(a.size, b.size)) continue;
      const x0 = clampX(Math.max(a.x, b.x)), x1 = clampX(Math.min(a.x + a.w, b.x + b.w));
      if (x1 - x0 < 2) continue;
      if (b.baseline > (next = Math.min(next, b.baseline)) + 0.5 * a.size) break;
      let y0 = Math.ceil(a.baseline + 0.3 * a.size), y1 = Math.floor(b.baseline - 0.75 * b.size);
      if (y1 < y0) y0 = y1 = Math.round((a.baseline + 0.3 * a.size + b.baseline - 0.75 * b.size) / 2);
      y0 = clampY(y0);
      y1 = clampY(y1);
      const pa = paperOf(a), pb = paperOf(b), noise = Math.max(pa.noise, pb.noise);
      const ux0 = clampX(Math.min(a.x, b.x)), ux1 = clampX(Math.max(a.x + a.w, b.x + b.w)), st = step(x1 - x0);
      let bar = false, sum = 0, all = 0;
      for (let y = y0; y <= y1 && !bar; y++) {
        let n = 0, k = 0;
        for (let x = ux0; x < ux1; x += st) {
          const hit = off(x, y, pa.c) && off(x, y, pb.c), inner = x >= x0 && x < x1;
          all++;
          if (hit) sum++;
          if (inner && (k++, hit)) n++;
        }
        bar = n >= (0.5 + noise) * k; // (a rule across what the two lines share)
      }
      if (!bar) bar = dashed(y0, y1, x0, x1, Math.max(a.size, b.size)) || fills(a, b);
      if (!bar && y1 - y0 >= 3) bar = sum >= (0.3 + noise) * all; // (a picture in the gap)
      if (bar) (a.barred ||= new Set()).add(b);
      const big = Math.max(a.size, b.size), dif = Math.abs(a.size - b.size) / big;
      if (!bar && dif > 0.15 && dif <= 0.4 && b.baseline - a.baseline <= 1.6 * big && oneCell(a, b)) (a.inCell ||= new Set()).add(b);
    }
  });
}

// ---------- OCR ----------
async function ocrLines(app, page) {
  // Recognize Text results (features/ocr.js) are already in page units
  const known = page.ocr;
  const res = known || (await window.host.ocr(await ocrPng(page)));
  const U = known ? (v) => v : (v, total) => v * total; // normalized -> units
  const lines = res.lines
    .filter((l) => l.text.trim())
    .map((l) => {
      const q = l.quad;
      const corners = [0, 2, 4, 6].map((i) => ({ x: U(q[i], page.width), y: U(q[i + 1], page.height) })); // tl tr br bl
      return {
        id: uid(),
        source: 'ocr',
        text: l.text,
        box: { x: U(l.x, page.width), y: U(l.y, page.height), w: U(l.w, page.width), h: U(l.h, page.height) },
        corners,
        angle: Math.atan2(corners[1].y - corners[0].y, corners[1].x - corners[0].x),
        words: known ? l.words : l.words?.map(({ text, x, y, w, h }) => ({ text, x: U(x, page.width), y: U(y, page.height), w: U(w, page.width), h: U(h, page.height) })),
        domFont: 'ocr',
        after: known && new Set(known.baseLayers), // layers already there when it was read
      };
    });
  clusterAngles(lines);
  for (const ln of lines) {
    let x = ln.box.x, w = ln.box.w, top = ln.box.y, bottom = ln.box.y + ln.box.h;
    if (ln.angle) {
      // rotated: the quad in the text's own frame
      const c = ln.corners.map((p) => deskew(p.x, p.y, ln.angle));
      x = Math.min(c[0].x, c[3].x);
      w = Math.max(c[1].x, c[2].x) - x;
      top = Math.min(c[0].y, c[1].y);
      bottom = Math.max(c[2].y, c[3].y);
    }
    const h = bottom - top;
    Object.assign(ln, { x, w, top, bottom, size: h * 0.72, baseline: top + h * 0.8, quad: ln.corners });
    delete ln.box;
    delete ln.corners;
  }
  return lines;
}

// Recognized lines taken as level (under two degrees, clusterAngles) whose scan slopes enough to
// matter along them (a third of a line's height): in their true frame, for the edit, so each
// word's ink is found where it is. Their outlines and grouping stay the level ones.
function tilted(lines) {
  if (lines.some((l) => l.angle || !l.quad)) return lines;
  const m = median(lines.map((l) => Math.atan2(l.quad[1].y - l.quad[0].y, l.quad[1].x - l.quad[0].x)));
  const hs = median(lines.map((l) => Math.hypot(l.quad[3].x - l.quad[0].x, l.quad[3].y - l.quad[0].y)));
  if (!(Math.abs(m) * Math.max(...lines.map((l) => l.w)) > 0.33 * hs)) return lines;
  return lines.map((l) => {
    const c = l.quad.map((p) => deskew(p.x, p.y, m)), x = Math.min(c[0].x, c[3].x), top = (c[0].y + c[1].y) / 2, bottom = (c[2].y + c[3].y) / 2, h = bottom - top;
    return { ...l, angle: m, x, w: Math.max(c[1].x, c[2].x) - x, top, bottom, size: h * 0.72, baseline: top + h * 0.8 };
  });
}

async function ocrPng(page) {
  const ws = page.workScale;
  const W = Math.round(page.width * ws), H = Math.round(page.height * ws);
  const k = Math.min(1, 3600 / Math.max(W, H));
  const comp = await workRegion(page, { x: 0, y: 0, w: W, h: H }, { whole: true }); // (a line an edit took is its object's, whatever of its ink shows)
  const c = makeCanvas(W * k, H * k);
  c.getContext('2d').drawImage(comp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

// An OCR layer can put each word at a slightly different height. Follow its baseline
// across the row and stop at gutters before grouping the rows into paragraphs.
function externalScanLines(words) {
  const items = words.map(({ text, tl, tr, bl, br }) => ({
    text, tl, tr, bl, br, angle: Math.atan2(tr[1] - tl[1], tr[0] - tl[0]),
  }));
  clusterAngles(items);
  const groups = new Map();
  for (const it of items) {
    const [tl, tr, bl, br] = [it.tl, it.tr, it.bl, it.br].map(([x, y]) => deskew(x, y, it.angle));
    const word = { text: it.text, x: tl.x, end: tr.x, top: tl.y, bottom: bl.y, rise: br.y - bl.y, h: bl.y - tl.y };
    if (!(word.h > 1 && word.end - word.x > 0.5)) continue;
    if (!groups.has(it.angle)) groups.set(it.angle, []);
    groups.get(it.angle).push(word);
  }
  const lines = [];
  for (const [angle, words] of groups) {
    const rows = [];
    for (const word of words.sort((a, b) => a.x - b.x)) {
      let best = null, dist = Infinity;
      for (const row of rows) {
        const prev = row.at(-1), gap = word.x - prev.end, h = Math.max(word.h, prev.h);
        if (gap < -0.15 * h || gap > 1.5 * h) continue;
        const d = Math.abs(word.bottom - prev.bottom - prev.rise);
        if (d < 0.38 * h && d + Math.max(0, gap) * 0.15 < dist) {
          best = row;
          dist = d + Math.max(0, gap) * 0.15;
        }
      }
      if (best) best.push(word);
      else rows.push([word]);
    }
    for (const row of rows) {
      const x = row[0].x, w = row.at(-1).end - x, h = median(row.map((v) => v.h));
      const tail = row.slice(-Math.max(1, Math.ceil(row.length / 3)));
      const head = row.slice(0, tail.length), dx = median(tail.map((v) => v.end)) - median(head.map((v) => v.x));
      const rise = median(tail.map((v) => v.bottom + v.rise)) - median(head.map((v) => v.bottom));
      const slope = dx > h ? Math.max(-0.035, Math.min(0.035, rise / dx)) : 0;
      const at = (u) => slope * (u - x);
      const low = median(row.map((v) => v.bottom - at(v.x)));
      const top = low - h + Math.min(0, at(x + w)), bottom = low + Math.max(0, at(x + w));
      const quad = [[x, low - h], [x + w, low - h + at(x + w)], [x + w, low + at(x + w)], [x, low]].map(([u, v]) => reskew(u, v, angle));
      const wordBoxes = row.map((v) => ({ text: v.text, ...pageRect(v.x, v.top, v.end - v.x, v.h, angle) }));
      lines.push({ source: 'ocr', layer: true, external: true, text: row.map((v) => v.text).join(' '), domFont: 'ocr', angle, x, w, top, bottom, size: h * 0.72, baseline: low - h * 0.2, quad, words: wordBoxes });
    }
  }
  return lines;
}

// ---------- grouping ----------
// Two steps. First the paragraphs (chainBlocks): chain each line to the nearest compatible
// line below it, then split chains where the gap jumps (paragraph breaks) so a paragraph has
// one line spacing. Recognized lines stop there: a box's lines are retyped in a matched face
// when one of them is edited, which on a scan shows. The file's own text goes on: paragraphs
// and lines that stack in one column are one block (stackBlocks), which is what a box is.
const PITCH = 2.4; // baseline to baseline, in the larger line's size: one blank line joins, two don't
const PITCH_MAX = 3.2; // (at most, where the page's own single spacing is loose: pitchLimit)
const INDENT = 3; // ems the left edges may differ by (4 at single spacing: a half-inch first-line indent at 9 pt)
const NUMERIC = /^[\s$€£¥\d.,%()+\-–:/#*]+$/;
function compatible(a, b) {
  if (a.source !== b.source || a.domFont !== b.domFont || a.angle !== b.angle) return false;
  // columns of amounts are edited cell by cell
  if (NUMERIC.test(a.text) || NUMERIC.test(b.text)) return false;
  const size = Math.max(a.size, b.size);
  // (OCR sizes come from box heights, which vary with ascenders and descenders)
  const scanProse = a.source === 'ocr' && Math.abs(a.x - b.x) < 0.6 * size && a.w >= 8 * size;
  if (Math.abs(a.size - b.size) > (scanProse ? 0.37 : a.source === 'ocr' ? 0.25 : 0.15) * size) return false;
  const gap = b.baseline - a.baseline;
  if (gap < 0.8 * size || gap > (scanProse && a.external ? 2.65 : 2.3) * size) return false;
  if (a.source === 'ocr' && /[.!?:]$/.test(a.text) &&
      (a.w < 16 * size || (!a.external && gap > 2 * size) || (a.external && a.w < 0.5 * b.w && a.words.length <= 7))) return false;
  const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  if (overlap < Math.min(a.w, b.w) * 0.3) return false;
  const leftOk = Math.abs(a.x - b.x) < 4 * size;
  const rightOk = Math.abs(a.x + a.w - (b.x + b.w)) < 0.5 * size;
  const centerOk = Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) < 0.5 * size;
  return leftOk || rightOk || centerOk;
}

// A list item's own marker ("2.", "a)", "•") split off by the column finder
// sits just left of the item's first line: the item starts a new block, or
// editing the item above would move this one away from its marker.
const LIST_START = /^\s*(?:[•●○◦▪■□►▸‣⁃*·–—-]|\(?(?:\d{1,3}|[a-zA-Z]|[ivxlcIVXLC]{1,5})[.)])\s/;
const MARKER = /^(?:[•●○◦▪■□►▸‣⁃*·–—-]|\(?(?:\d{1,3}|[a-zA-Z]|[ivxlcIVXLC]{1,5})[.)])$/;
function markedLines(lines) {
  const out = new Set(lines.filter((l) => LIST_START.test(l.text)));
  for (const m of lines) {
    if (!MARKER.test(m.text.trim())) continue;
    for (const b of lines) {
      if (b === m || b.angle !== m.angle || Math.abs(b.baseline - m.baseline) > 0.3 * b.size) continue;
      const gap = b.x - (m.x + m.w);
      if (gap > -0.1 * b.size && gap < 3 * b.size) out.add(b);
    }
  }
  return out;
}

function chainBlocks(lines, marked) {
  const sorted = [...lines].sort((a, b) => a.baseline - b.baseline || a.x - b.x);
  const next = new Map(), prev = new Map();
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    let best = null;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      if (b.baseline - a.baseline > (a.external ? 2.65 : 2.3) * Math.max(a.size, b.size)) break;
      if (prev.has(b) || !compatible(a, b)) continue;
      // nothing else may sit between them in the same column
      if (best && b.baseline - a.baseline >= best.baseline - a.baseline) continue;
      best = b;
    }
    if (best) {
      next.set(a, best);
      prev.set(best, a);
    }
  }
  const chains = sorted.filter((ln) => !prev.has(ln)).map((ln) => {
    const chain = [ln];
    while (next.has(chain[chain.length - 1])) chain.push(next.get(chain[chain.length - 1]));
    return chain;
  });
  // A full-width scan line can touch two columns. Require three left-aligned
  // lines in each column so split rows and paragraphs around quotes stay whole.
  const column = (lines) => lines.length > 2 && lines.every((l) => Math.abs(l.x - lines[0].x) < 0.6 * lines[0].size);
  const spans = (wide, line, own, end) => column(own) && chains.some((c) => {
    const other = c.at(end ? -1 : 0);
    return !c.includes(line) && other.angle === line.angle && Math.abs(other.baseline - line.baseline) < 0.7 * line.size &&
      (other.x >= line.x + line.w || other.x + other.w <= line.x) &&
      Math.min(wide.x + wide.w, other.x + other.w) - Math.max(wide.x, other.x) >= 0.3 * other.w &&
      column(end ? c.slice(-3) : c.slice(0, 3));
  });
  const blocks = [];
  for (const chain of chains) {
    const ln = chain[0];
    const gaps = chain.slice(1).map((l, i) => l.baseline - chain[i].baseline);
    const minGap = Math.min(...gaps), typical = ln.source === 'ocr' ? median(gaps) : minGap;
    let cur = [chain[0]];
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1], b = chain[i];
      const scanProse = a.source === 'ocr' && Math.abs(a.x - b.x) < 0.6 * a.size && a.w >= 8 * a.size;
      if (gaps[i - 1] > (scanProse ? Math.max(1.45 * minGap, 1.25 * typical) : 1.3 * minGap) || marked.has(b) ||
          (a.source === 'ocr' && (spans(a, b, chain.slice(i, i + 3), false) || spans(b, a, chain.slice(Math.max(0, i - 3), i), true)))) {
        blocks.push({ lines: cur });
        cur = [];
      }
      cur.push(chain[i]);
    }
    blocks.push({ lines: cur });
  }
  return blocks;
}

// May line b, below a, join the box whose last line a is? (blk: that box so far)
const shareFont = (a, b) => a.domFont === b.domFont || (a.runs || []).some((r) => (b.runs || []).some((q) => q.font === r.font));
function stacks(blk, a, b, para, limit) {
  if (a.angle !== b.angle || a.barred?.has(b) || a.alone || b.alone) return false;
  const size = Math.max(a.size, b.size), gap = b.baseline - a.baseline;
  if ((Math.abs(a.size - b.size) > 0.15 * size && !a.inCell?.has(b)) || gap < 0.8 * size || gap > limit * size) return false;
  if (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) < Math.min(a.w, b.w) * 0.3) return false;
  const tight = gap <= 1.6 * size, dl = Math.abs(a.x - b.x);
  const rightOk = Math.abs(a.x + a.w - (b.x + b.w)) < 0.5 * size, centerOk = Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) < 0.5 * size;
  if (NUMERIC.test(a.text) && NUMERIC.test(b.text) && dl > 0.5 * size && !rightOk && !(tight && centerOk)) return false; // (amounts that line up on no edge)
  // (the left edges agree, or b starts where an earlier line of the box did: a list's outer level)
  if (dl > (tight ? 4 : INDENT) * size && !blk.lines.some((l) => Math.abs(l.x - b.x) < 0.5 * size) && !(tight && (rightOk || centerOk))) return false;
  // (a right-aligned or centred paragraph only with lines aligned the same way: a block has one
  // alignment; one line alone says little about its own)
  const p = para.get(a), q = para.get(b);
  if (p === q) return true;
  const al = [p, q].map((k) => (k.lines.length > 1 ? k.align : null)), odd = al.find((k) => k && k !== 'left');
  if (!odd) return true;
  if (al.some((k) => k && k !== odd)) return false;
  const edge = (l) => (odd === 'right' ? l.x + l.w : l.x + l.w / 2);
  return Math.abs(edge(a) - edge(b)) <= 0.8;
}
// Another line inside the box the block would have with b: text of another column or cell.
// (a line printed over one of the block's own, fake bold, isn't)
function intruder(blk, b, sorted) {
  const L = [...blk.lines, b], x0 = Math.min(...L.map((l) => l.x)), x1 = Math.max(...L.map((l) => l.x + l.w)), top = L[0].baseline - 0.6 * L[0].size;
  return sorted.some((o) => {
    if (o.angle !== b.angle) return false;
    const y = o.baseline - 0.3 * o.size, t = 0.2 * o.size;
    if (y <= top || y >= b.baseline || o.x + o.w <= x0 + t || o.x >= x1 - t || L.includes(o)) return false;
    return !L.some((l) => Math.abs(l.baseline - o.baseline) < 0.4 * l.size && Math.min(l.x + l.w, o.x + o.w) - Math.max(l.x, o.x) > 0.3 * l.size);
  });
}
// How far down one blank line reaches on this page, in ems: twice its single spacing (what most
// lines of its paragraphs have, up to 1.6 em) and a little, never less than PITCH.
function pitchLimit(paras) {
  const single = paras.flatMap((p) => p.lines.slice(1).map((l, i) => (l.baseline - p.lines[i].baseline) / Math.max(l.size, p.lines[i].size))).filter((r) => r <= 1.6);
  return Math.max(PITCH, Math.min(PITCH_MAX, 2.1 * median(single)));
}
function stackBlocks(lines, paras, marked) {
  const limit = pitchLimit(paras);
  const para = new Map();
  for (const p of paras) for (const l of p.lines) para.set(l, p);
  const follows = (a, b) => para.get(a) === para.get(b) && para.get(a).lines.indexOf(b) === para.get(a).lines.indexOf(a) + 1;
  const sorted = [...lines].sort((a, b) => a.baseline - b.baseline || a.x - b.x);
  // (a full-width line over two columns: the paragraph step took the left one's lines with it)
  const heads = (a, b) => para.get(a).lines.at(-1) !== b && sorted.some((o) => Math.abs(o.baseline - b.baseline) < 0.4 * b.size && o.angle === b.angle && o.x < a.x + a.w && o.x + o.w > a.x && (o.x >= b.x + b.w || o.x + o.w <= b.x) && para.get(o).lines[0] === o && para.get(o).lines.length > 1);
  const runsOn = (a, b) => follows(a, b) && !heads(a, b);
  const blocks = [];
  let open = []; // the blocks b may still join, by their last line
  for (const b of sorted) {
    open = open.filter((k) => b.baseline - k.lines.at(-1).baseline <= PITCH_MAX * 1.2 * Math.max(b.size, k.lines.at(-1).size));
    // (the nearest above first; a paragraph's own next line joins it whatever lies beside it)
    const c = open.map((k) => [k, k.lines.at(-1)]).filter(([k, a]) => (follows(a, b) && !a.barred?.has(b)) || stacks(k, a, b, para, limit)).sort((p, q) => q[1].baseline - p[1].baseline);
    const hit = c.find(([k, a]) => runsOn(a, b) || !intruder(k, b, sorted));
    if (hit) hit[0].lines.push(b);
    else {
      const k = { lines: [b] };
      blocks.push(k);
      open.push(k);
    }
  }
  // the paragraphs inside each block (l.para): as the first step found them, and a line that
  // shares a font with the line before it at the block's own line spacing (a wrapped line
  // that happens to be mostly bold)
  for (const k of blocks) {
    const L = k.lines, gaps = L.slice(1).map((l, i) => l.baseline - L[i].baseline), min = Math.min(...gaps);
    L[0].para = 0;
    for (let i = 1; i < L.length; i++) {
      const a = L[i - 1], b = L[i];
      const same = follows(a, b) || (shareFont(a, b) && !marked.has(b) && !NUMERIC.test(a.text) && !NUMERIC.test(b.text) && gaps[i - 1] <= 1.3 * min && para.get(a).align === para.get(b).align);
      b.para = a.para + (same ? 0 : 1);
    }
    const ps = new Set(L.map((l) => para.get(l)));
    k.align = ps.size === 1 ? para.get(L[0]).align : [...ps].every((p) => p.align === 'left') ? 'left' : detectAlign(k, lines);
  }
  return blocks;
}

function groupBlocks(lines) {
  const marked = markedLines(lines);
  const of = (src) => chainBlocks(lines.filter((l) => (l.source === 'ocr') === src), marked);
  const ocr = of(true), paras = of(false);
  for (const b of [...ocr, ...paras]) b.align = detectAlign(b, lines);
  const blocks = [...stackBlocks(lines.filter((l) => l.source !== 'ocr'), paras, marked), ...ocr];
  for (const b of blocks) for (const l of b.lines) l.block = b;
  return blocks;
}

function detectAlign(b, all) {
  const L = b.lines;
  const near = (a, c, t) => Math.abs(a - c) < t;
  const size = L[0].size;
  if (L.length > 1) {
    const rest = L.slice(1);
    const lefts = rest.every((l) => near(l.x, rest[0].x, 0.5));
    const rights = L.every((l) => near(l.x + l.w, L[0].x + L[0].w, 0.8));
    const centers = L.every((l) => near(l.x + l.w / 2, L[0].x + L[0].w / 2, 0.8));
    const firstLeft = near(L[0].x, L[1].x, 0.5);
    if (rights && (!lefts || !firstLeft)) return 'right';
    if (lefts && L.length > 2) return 'left';
    if (centers && !lefts) return 'center';
    return 'left';
  }
  const ln = L[0];
  const neighbors = all.filter((o) => o !== ln && o.angle === ln.angle && Math.abs(o.baseline - ln.baseline) < 6 * size && Math.abs(o.baseline - ln.baseline) > 0.5 * size);
  const sameLeft = neighbors.some((o) => near(o.x, ln.x, 0.6));
  const sameRight = neighbors.some((o) => near(o.x + o.w, ln.x + ln.w, 0.6) && !near(o.x, ln.x, 2));
  if (sameRight && !sameLeft) return 'right';
  return 'left';
}

// A line's id names where it is and what it says, so a model read again (after the page
// left the view, or the warm list let it go) gives the same line the same id, and the
// record of which lines an edit took (a patch's srcLines, isConsumed) still matches it
// after Undo and Redo (w4-h r2). Identical lines at the same spot get a count.
function stableIds(lines) {
  const seen = new Map();
  for (const l of lines) {
    const key = [l.source === 'ocr' ? 'o' : 'v', Math.round(l.x * 10), Math.round(l.baseline * 10), Math.round((l.angle || 0) * 1000), l.text].join(':');
    const n = seen.get(key) || 0;
    seen.set(key, n + 1);
    l.id = n ? `${key}#${n}` : key;
  }
  return lines;
}

export async function getTextModel(app, page, { ocr = false } = {}) {
  if (!page._textModel) {
    const free = {};
    if (page.source.type === 'pdf' && !page._infoDone) await rasterInfo(page);
    const saved = page.scan && page.ocrWords?.length ? externalScanLines(page.ocrWords) : [];
    let lines = [];
    if (!saved.length || page.hasOtherText || page.vectorText?.length) {
      lines = await vectorLines(page, free);
      if (lines.length) lines = await visibleOnly(page, lines, free);
    }
    if (saved.length) {
      const printed = lines.map(pageBox);
      lines.push(...saved.filter((line) => {
        const a = pageBox(line);
        return !printed.some((b) => b.x < a.x + a.w && a.x < b.x + b.w && b.y < a.y + a.h && a.y < b.y + b.h);
      }));
    }
    page._textModel = { own: lines, lines: stableIds(lines), blocks: groupBlocks(lines), ocrDone: false };
  }
  const m = page._textModel;
  // Recognize Text results replace earlier OCR lines whenever page.ocr changes
  const known = page.ocr;
  if (!known && m.ocrOf) {
    // the results it used no longer apply (an undo took their pixels away)
    m.lines = stableIds(m.own);
    m.blocks = groupBlocks(m.lines);
    m.ocrDone = false;
    m.ocrOf = null;
  }
  if (known ? m.ocrOf !== known : ocr && !m.ocrDone) {
    const vec = known ? m.own.filter((l) => l.source !== 'ocr') : m.own; // (earlier OCR lines are replaced, Recognize Text's results replace a saved scan's lines too)
    const o = (await ocrLines(app, page)).filter((ol) => {
      const a = pageBox(ol);
      return !vec.some((vl) => {
        const b = pageBox(vl);
        return b.x < a.x + a.w && a.x < b.x + b.w && b.y < a.y + a.h && a.y < b.y + b.h;
      });
    });
    m.lines = stableIds([...vec, ...o]);
    m.blocks = groupBlocks(m.lines);
    m.ocrDone = true; // only after success, so a failed OCR can be retried
    m.ocrOf = known;
  }
  return m;
}

// Text model requests for a page, one after another: a second request waits
// for the first and finds its result, so every click and warm-up on a page
// sees the same lines (the same identities) while it loads.
export function hasPixelEdits(page) {
  return page.layers.some((l) => l.kind === 'patch' && !l.srcLines && l.canvas) || page.objects.some((o) => o.kind === 'image');
}

export function textModelFor(app, page, opts = {}) {
  page._tmBusy = (page._tmBusy || 0) + 1;
  const run = (page._tmChain || Promise.resolve()).catch(() => {}).then(async () => {
    const m = await getTextModel(app, page, opts);
    // Glyph ink is used to tell whether a pixel edit covered the original text.
    if (hasPixelEdits(page)) await readInk(page, m.lines);
    for (const f of modelListeners) try { f(page, m); } catch (err) { console.error(err); }
    return m;
  }).finally(() => {
    page._tmBusy--;
    // (the last read done: the chain lets go, so a dropped model isn't kept by a settled
    // promise, and a release asked for while it was being read happens now)
    if (page._tmChain === run && !page._tmBusy) {
      page._tmChain = null;
      if (page._dropWanted) releaseModel(app, page);
    }
  });
  page._tmChain = run;
  return run;
}

// The Text tool resting on a page: read its text before the click (the
// model, and on first use the PDF's edit copy), so the click is warm.
// A click meanwhile waits for this rather than reading the page twice.
// One warm-up at a time, and only the last few pages keep a warmed model: a
// page whose text was never edited drops it again (it's read again on a click).
const WARM_KEEP = 6;
const warmed = [];
let warming = null;
// A closed document's pages leave the warmed list (app.js forgetDoc), and a
// warm-up still running for one of them doesn't put it back (integ)
const forgotten = new WeakSet();
export function forgetWarmed(pages) {
  for (const p of pages) forgotten.add(p);
  for (let i = warmed.length - 1; i >= 0; i--) if (pages.has(warmed[i])) warmed.splice(i, 1);
}
export function warmText(app, page) {
  if (!page._textWarmed && !page._textWarm && !warming && page.source.type === 'pdf') {
    warming = page._textWarm = (async () => {
      const m = await textModelFor(app, page);
      await textOpBoxes(page); // opens the edit copy on first use
      // the page's fonts, matched and loaded (the editor and patches use them)
      const fonts = new Map(m.lines.flatMap((l) => (l.runs || []).filter((r) => r.font).map((r) => [`${r.font}|${r.hs}`, r])));
      for (const r of fonts.values()) await pdfFontStyle(page, r.font, r.hs);
      if (forgotten.has(page)) return;
      page._textWarmed = true;
      warmed.push(page);
      while (warmed.length > WARM_KEEP) {
        const old = warmed.shift();
        // (lines that an edit took are known by their ids: an edited page keeps its model)
        // (and the page in front, the one being edited, and one still being read keep theirs)
        if (old.layers.some((l) => l.srcLines) || old === app.current || app.editor?.active?.page === old || old._tmBusy) continue;
        old._textModel = null;
        old._textWarmed = false;
      }
    })().catch(() => {}).finally(() => (page._textWarm = warming = null));
  }
  return page._textWarm || null;
}

// The model of a page that left the view (editboxes.js): dropped by the warm list's own rule (an edited page, the page in front, the one
// being edited and one still being read keep theirs; a warmed page is the list's).
export function releaseModel(app, page) {
  if (page.source.type !== 'pdf' && !page.ocr) return; // (lines a click's OCR read on an image file are kept: reading them again runs OCR)
  if (page._textModel?.ocrDone && !page._textModel.ocrOf) return; // (and on a PDF scan: a model with a click's recognized lines lives as before w4-h)
  page._dropWanted = !!page._tmBusy; // (still being read: again when the read is done)
  if (warmed.includes(page) || page._textWarm || page.layers.some((l) => l.srcLines) || page === app.current || app.editor?.active?.page === page || page._tmBusy) return;
  page._textModel = null;
}

// The lines a click on `ln` opens: the run of untouched lines around it in its
// block (a line an earlier edit took, or one with erased or covered words, is
// a boundary the paragraph never reaches past), or just `ln` (⌥-click, or a
// line on its own). null when `ln` itself can't be retyped.
export function editableRun(page, ln, single = false) {
  const ok = (l) => !isConsumed(page, l) && !erasedPart(page, l);
  if (!ok(ln)) return null;
  if (single || !ln.block) return [ln];
  const L = ln.block.lines;
  let a = L.indexOf(ln), b = a;
  while (a > 0 && ok(L[a - 1])) a--;
  while (b < L.length - 1 && ok(L[b + 1])) b++;
  return L.slice(a, b + 1);
}

// Page-space box around some lines (a paragraph's outline).
export function linesBox(lines) {
  const bs = lines.map(pageBox);
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
}

// Has the user erased or covered a word of this line (a pixel edit's patch,
// by its own pixels, or a placed image over it)? Retyping the line would
// bring that word back. Three tests, any one refuses. The first needs no
// page pixels at all, so no ink it can't see slips past it: the user edited
// inside the line's core band or inside any of its glyphs' own boxes. The
// other two look at the original ink, for whatever is left: each glyph's own
// ink (where the content stream puts it), and each connected group of ink
// around the line, which needs no glyph positions (see readInk).
export function erasedPart(page, ln) {
  if (!hasPixelEdits(page)) return false;
  if (coreEdited(page, ln)) return true;
  if (!ln._ink) return false; // (read with the model: textModelFor)
  return ln._ink.some((g) => wordErased(page, g.box, g.ink)) || (ln._groups || []).some((g) => wordErased(page, g.box, g.ink));
}

// Is point (x, y) inside convex quad q (either winding)?
function inQuad(q, x, y) {
  let pos = true, neg = true;
  for (let i = 0; i < q.length; i++) {
    const p = q[i], n = q[(i + 1) % q.length], c = (n[0] - p[0]) * (y - p[1]) - (n[1] - p[1]) * (x - p[0]);
    if (c < 0) pos = false;
    if (c > 0) neg = false;
  }
  return pos || neg;
}
const quadBox = (q) => {
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};

// The areas no edit may touch: the line's core band, over its whole length
// (first word to last, gaps included: recognized words too), from 0.1 of its
// size below the baseline to 0.55 above it, in the line's own frame; and each
// glyph's own box (its outline's bounds in its own frame: capitals' tops,
// ascenders, descenders, accents, attached marks), or where the outline isn't
// known its advance at full height (recognized text: the line's box). True
// when any pixel the user edited there has a combined alpha of at least 0.5
// (their patches, and placed images; a 40% highlight doesn't count).
export function coreEdited(page, ln) {
  const band = [[ln.x, ln.baseline - 0.55 * ln.size], [ln.x + ln.w, ln.baseline - 0.55 * ln.size], [ln.x + ln.w, ln.baseline + 0.1 * ln.size], [ln.x, ln.baseline + 0.1 * ln.size]]
    .map(([u, v]) => { const p = reskew(u, v, ln.angle); return [p.x, p.y]; });
  const quads = [band, ...(ln._bounds || [])].map((q) => ({ q, b: quadBox(q) }));
  const hits = (c) => quads.filter(({ b }) => c.x < b.x + b.w && b.x < c.x + c.w && c.y < b.y + b.h && b.y < c.y + c.h);
  for (const o of page.objects) if (o.kind === 'image') {
    for (const { q, b } of hits(o)) {
      const x0 = Math.max(o.x, b.x), x1 = Math.min(o.x + o.w, b.x + b.w), y0 = Math.max(o.y, b.y), y1 = Math.min(o.y + o.h, b.y + b.h);
      for (let y = y0; y <= y1; y += 0.25) for (let x = x0; x <= x1; x += 0.25) if (inQuad(q, x, y)) return true;
    }
  }
  const patches = page.layers.filter((l) => l.kind === 'patch' && !l.srcLines && l.canvas && hits(l).length);
  for (const l of patches) {
    const c = l.canvas, sx = c.width / l.w, sy = c.height / l.h;
    let d = patchPixels.get(c);
    if (!d) patchPixels.set(c, (d = ctxOf(c).getImageData(0, 0, c.width, c.height).data));
    for (const { q, b } of hits(l)) {
      const X0 = Math.max(0, Math.floor((b.x - l.x) * sx)), X1 = Math.min(c.width, Math.ceil((b.x + b.w - l.x) * sx));
      const Y0 = Math.max(0, Math.floor((b.y - l.y) * sy)), Y1 = Math.min(c.height, Math.ceil((b.y + b.h - l.y) * sy));
      for (let Y = Y0; Y < Y1; Y++) for (let X = X0; X < X1; X++) {
        const a = d[(Y * c.width + X) * 4 + 3];
        if (!a) continue;
        const px = l.x + (X + 0.5) / sx, py = l.y + (Y + 0.5) / sy;
        if (!inQuad(q, px, py)) continue;
        // (two weak edits can add up: their combined alpha decides)
        if (a >= 128 || (patches.length > 1 && 1 - patches.reduce((k, o) => k * (1 - alphaOf(o, px, py)), 1) >= 0.5)) return true;
      }
    }
  }
  return false;
}
function alphaOf(l, px, py) {
  if (px < l.x || px >= l.x + l.w || py < l.y || py >= l.y + l.h) return 0;
  const c = l.canvas, d = patchPixels.get(c);
  const X = Math.min(c.width - 1, Math.floor(((px - l.x) / l.w) * c.width)), Y = Math.min(c.height - 1, Math.floor(((py - l.y) / l.h) * c.height));
  return d ? d[(Y * c.width + X) * 4 + 3] / 255 : 0;
}

// The one rule for "the user erased this text" (the export branch removes
// text from the saved file by the same rule: point this at its function when
// the two are joined). `box` is a word's or glyph's box (page units), `ink`
// the dark pixels of the original render inside it, as page-unit x, y pairs
// on a half-unit grid. It is erased when at least 60% of that ink lies under
// the user's pixel edits (their patches, and placed images) where their
// combined alpha is at least 0.5, or within one pixel of such a spot.
export function wordErased(page, box, ink) {
  if (!ink.length) return false;
  const covers = [...page.layers.filter((l) => l.kind === 'patch' && !l.srcLines && l.canvas), ...page.objects.filter((o) => o.kind === 'image')]
    .filter((c) => c.x < box.x + box.w + 1 && box.x - 1 < c.x + c.w && c.y < box.y + box.h + 1 && box.y - 1 < c.y + c.h);
  if (!covers.length) return false;
  // combined alpha of the edits at a page point: 1 - prod(1 - a)
  const alpha = (px, py) => {
    let keep = 1;
    for (const c of covers) {
      if (px < c.x || px >= c.x + c.w || py < c.y || py >= c.y + c.h) continue;
      if (c.kind !== 'patch') return 1;
      let d = patchPixels.get(c.canvas);
      if (!d) patchPixels.set(c.canvas, (d = ctxOf(c.canvas).getImageData(0, 0, c.canvas.width, c.canvas.height).data));
      const X = Math.min(c.canvas.width - 1, Math.floor(((px - c.x) / c.w) * c.canvas.width)), Y = Math.min(c.canvas.height - 1, Math.floor(((py - c.y) / c.h) * c.canvas.height));
      keep *= 1 - d[(Y * c.canvas.width + X) * 4 + 3] / 255;
    }
    return 1 - keep;
  };
  const px = 0.5; // the ink grid
  let gone = 0;
  for (let i = 0; i < ink.length; i += 2) {
    const x = ink[i], y = ink[i + 1];
    let under = alpha(x, y) >= 0.5;
    for (let dy = -px; !under && dy <= px; dy += px) for (let dx = -px; !under && dx <= px; dx += px) under = alpha(x + dx, y + dy) >= 0.5;
    if (under) gone++;
  }
  return gone / (ink.length / 2) >= 0.6;
}

// A box's background: its most common brightness (the median: paper under
// dark text, the fill under light text).
const background = (lum) => [...lum].sort((p, q) => p - q)[lum.length >> 1] ?? 255;

// A line's background: the median brightness of the ring around its box
// (between the box and the box grown by 0.3 of its size), so a dense glyph
// filling its own box is never mistaken for the paper.
function ringBackground(g, W, H, s, ln) {
  const b = pageBox(ln), m = 0.3 * ln.size;
  const X0 = Math.max(0, Math.floor((b.x - m) * s)), X1 = Math.min(W, Math.ceil((b.x + b.w + m) * s));
  const Y0 = Math.max(0, Math.floor((b.y - m) * s)), Y1 = Math.min(H, Math.ceil((b.y + b.h + m) * s));
  if (X1 <= X0 || Y1 <= Y0) return 255;
  const w = X1 - X0, d = g.getImageData(X0, Y0, w, Y1 - Y0).data, lum = [];
  const ix0 = b.x * s - X0, ix1 = (b.x + b.w) * s - X0, iy0 = b.y * s - Y0, iy1 = (b.y + b.h) * s - Y0;
  for (let y = 0; y < Y1 - Y0; y++) for (let x = 0; x < w; x++) {
    if (x >= ix0 && x < ix1 && y >= iy0 && y < iy1) continue;
    const i = (y * w + x) * 4;
    lum.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  }
  return lum.length ? background(lum) : 255;
}

// The connected groups of ink (8-connected pixels differing from the
// background by 60) around a line, from the page as the PDF draws it at 2 px
// a unit, measured in the line's own frame. Not text, so left out: a group
// reaching more than 0.3 of the size past the line's box (a rule, a border, a
// glyph of the next line), one wider than 2 sizes or taller than 1.6 sizes
// (no glyph is that big), one under 6 pixels (noise), one not touching the
// line's box, one that is wholly a mark another line has attached.
function inkGroups(g, W, H, s, ln, others = []) {
  const m = 0.3 * ln.size, big = 0.6 * ln.size; // (searched a little wider than allowed)
  const b = pageRect(ln.x - m - big, ln.top - m - big, ln.w + 2 * (m + big), ln.bottom - ln.top + 2 * (m + big), ln.angle);
  const X0 = Math.max(0, Math.floor(b.x * s)), X1 = Math.min(W, Math.ceil((b.x + b.w) * s));
  const Y0 = Math.max(0, Math.floor(b.y * s)), Y1 = Math.min(H, Math.ceil((b.y + b.h) * s));
  if (X1 <= X0 || Y1 <= Y0) return [];
  const w = X1 - X0, h = Y1 - Y0, d = g.getImageData(X0, Y0, w, h).data, lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) lum[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  const bg = ln._bg ?? background(lum), seen = new Uint8Array(w * h), out = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || Math.abs(lum[start] - bg) < 60) continue;
    const stack = [start], pix = [];
    seen[start] = 1;
    // (its extent in the line's frame, and on the page)
    let fx0 = Infinity, fx1 = -Infinity, fy0 = Infinity, fy1 = -Infinity, px0 = Infinity, px1 = -Infinity, py0 = Infinity, py1 = -Infinity;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      pix.push(i);
      const ux = (X0 + x + 0.5) / s, uy = (Y0 + y + 0.5) / s, f = deskew(ux, uy, ln.angle);
      fx0 = Math.min(fx0, f.x); fx1 = Math.max(fx1, f.x); fy0 = Math.min(fy0, f.y); fy1 = Math.max(fy1, f.y);
      px0 = Math.min(px0, ux); px1 = Math.max(px1, ux); py0 = Math.min(py0, uy); py1 = Math.max(py1, uy);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, j = ny * w + nx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || seen[j] || Math.abs(lum[j] - bg) < 60) continue;
        seen[j] = 1;
        stack.push(j);
      }
    }
    const e = 0.5 / s; // (pixel centres to pixel edges)
    fx0 -= e; fx1 += e; fy0 -= e; fy1 += e;
    if (pix.length < 6 || fx1 - fx0 > 2 * ln.size || fy1 - fy0 > 1.6 * ln.size) continue;
    if (fx0 < ln.x - m || fx1 > ln.x + ln.w + m || fy0 < ln.top - m || fy1 > ln.bottom + m) continue;
    // (it must touch the line's own box: the middle of the line's band)
    if (fx1 < ln.x || fx0 > ln.x + ln.w || fy1 < ln.top || fy0 > ln.bottom) continue;
    // (wholly a mark another line has attached: that line's ink)
    const corners = [[px0 - e, py0 - e], [px1 + e, py0 - e], [px1 + e, py1 + e], [px0 - e, py1 + e]];
    if (others.some((o) => o.marks.some((r) => corners.every(([cx, cy]) => { const f = deskew(cx, cy, o.angle); return f.x >= r.x0 - 0.5 && f.x <= r.x1 + 0.5 && f.y >= r.y0 - 0.5 && f.y <= r.y1 + 0.5; })))) continue;
    const ink = new Float32Array(pix.length * 2);
    pix.forEach((i, k) => ((ink[2 * k] = (X0 + (i % w) + 0.5) / s), (ink[2 * k + 1] = (Y0 + ((i / w) | 0) + 0.5) / s)));
    out.push({ box: { x: px0 - e, y: py0 - e, w: px1 - px0 + 2 * e, h: py1 - py0 + 2 * e }, ink });
  }
  return out;
}

// Each glyph's box and original ink (the page as the PDF draws it, at 2 px a
// unit), kept on its line for wordErased, and each glyph's own bounds
// (`_bounds`, quads) for coreEdited. A PDF's own glyphs come with their real
// quads from the content stream (the text matrix and each glyph's advance:
// turned text, /Rotate pages and narrow glyphs alike) and their outline's
// bounds from the font program; recognized text (OCR) has no glyphs, its
// characters are spread evenly over the line and its bounds are its box.
// (operators that paint: a Type3 procedure with none of them is blank)
const PAINTS = new Set(['constructPath', 'fill', 'eoFill', 'stroke', 'closeStroke', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke', 'shadingFill', 'paintImageXObject', 'paintInlineImageXObject', 'paintInlineImageXObjectGroup', 'paintImageMaskXObject', 'paintImageMaskXObjectGroup', 'paintImageMaskXObjectRepeat', 'paintImageXObjectRepeat', 'paintSolidColorImageMask', 'paintFormXObjectBegin', 'showText', 'showSpacedText'].map((n) => OPS[n]).filter((v) => v !== undefined));
export async function readInk(page, lines) {
  const todo = lines.filter((l) => !l._ink);
  if (!todo.length) return;
  const s = 2, c = await renderPristine(page, s), W = c.width, H = c.height, g = ctxOf(c);
  for (const ln of todo) ln._bg = ringBackground(g, W, H, s, ln);
  // the ink inside a convex quad (page units): pixels 60 away from its paper,
  // which is the brightness around the glyph inside its own cell (outside
  // its outline's bounds `tight`: a local fill), or else the line's ring
  const inkIn = (q, bg, tight) => {
    const r = quadBox(q);
    const X0 = Math.max(0, Math.floor(r.x * s)), X1 = Math.min(W, Math.ceil((r.x + r.w) * s));
    const Y0 = Math.max(0, Math.floor(r.y * s)), Y1 = Math.min(H, Math.ceil((r.y + r.h) * s));
    if (X1 <= X0 || Y1 <= Y0) return [];
    const d = g.getImageData(X0, Y0, X1 - X0, Y1 - Y0).data, rw = X1 - X0, lum = [], around = [];
    for (let i = 0; i < d.length; i += 4) lum.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    const ink = [], cand = [];
    for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) {
      const ux = (x + 0.5) / s, uy = (y + 0.5) / s;
      if (!inQuad(q, ux, uy)) continue;
      const v = lum[(y - Y0) * rw + (x - X0)];
      cand.push(ux, uy, v);
      if (tight && !inQuad(tight, ux, uy)) around.push(v);
    }
    const paper = around.length >= 8 ? background(around) : bg ?? background(lum);
    for (let i = 0; i < cand.length; i += 3) if (Math.abs(cand[i + 2] - paper) >= 60) ink.push(cand[i], cand[i + 1]);
    return ink;
  };
  // the PDF's glyphs, each to the line whose frame holds its middle
  const vector = todo.filter((l) => l.source === 'vector');
  if (vector.length) {
    for (const ln of vector) (ln._ink = []), (ln._bounds = []);
    for (const b of await textOpBoxes(page)) {
      if (!b.gl || !b.geo) continue;
      const { m, x, y, fs, th, asc, bbox } = b.geo, { parts, chars, procs, font } = b.gl;
      // (the font's declared box, FontBBox through the font matrix, when it is believable)
      const fb = bbox && bbox[3] > bbox[1] && bbox[3] - bbox[1] <= 3 && bbox[3] > 0.3 ? bbox : null;
      const at = (u, v) => [u * m[0] + v * m[2] + m[4], u * m[1] + v * m[3] + m[5]];
      // (a stroked outline paints half its width past it, in text space)
      const pad = b.stroke / 2 / (Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1);
      let pen = 0;
      parts.forEach((part, k) => {
        const u0 = x + (pen / 1000) * fs * th;
        pen -= part;
        if (chars[k] == null) return;
        // (a Type3 procedure that paints nothing: a blank glyph)
        if (procs[k] && !procs[k].fnArray.some((fn) => PAINTS.has(fn))) return;
        const u1 = x + (pen / 1000) * fs * th;
        const quad = (v0, v1) => [at(u0, y + v0 * fs), at(u1, y + v0 * fs), at(u1, y + v1 * fs), at(u0, y + v1 * fs)];
        let q = quad(-0.25, Math.max(asc, 0.75));
        const ob = glyphBox(font, chars[k]);
        if (ob?.length === 0) return; // (blank: nothing to erase)
        const tight = ob && [[ob[0], ob[1]], [ob[2], ob[1]], [ob[2], ob[3]], [ob[0], ob[3]]].map(([gx, gy]) => at(u0 + gx * fs * th + Math.sign(gx - (ob[0] + ob[2]) / 2) * pad, y + gy * fs + Math.sign(gy - (ob[1] + ob[3]) / 2) * pad));
        const cx = q.reduce((n, p) => n + p[0], 0) / 4, cy = q.reduce((n, p) => n + p[1], 0) / 4;
        // its line: the one it is an attached mark of, else the one whose frame holds its middle
        // (the glyph's own advance, without character spacing; its size by the text matrix's vertical scale)
        const own = b.gl.widths?.[k];
        let best = own ? markOwner(vector, at(u0, y), at(u0 + (own / 1000) * fs * th, y), Math.abs(fs) * Math.hypot(m[2], m[3])) : null;
        if (!best) {
          let bd = Infinity;
          for (const ln of vector) {
            const f = deskew(cx, cy, ln.angle), pd = 0.3 * ln.size;
            if (f.x < ln.x - pd || f.x > ln.x + ln.w + pd || f.y < ln.top - pd || f.y > ln.bottom + pd) continue;
            const dist = Math.abs(f.y - (ln.top + ln.bottom) / 2);
            if (dist < bd) (bd = dist), (best = ln);
          }
        }
        if (!best) return;
        // (no outline known: the larger of the font's declared box and the
        // line's full height; neither believable: the line's box grown by 0.3 size)
        if (!tight) {
          const la = (best.baseline - best.top) / best.size, ld = (best.bottom - best.baseline) / best.size;
          q = quad(Math.min(-0.25, -ld, fb ? fb[1] : 0), Math.max(asc, 0.75, la, fb ? fb[3] : 0));
          if (!fb && !best._grown) {
            best._grown = true;
            const r = 0.3 * best.size;
            best._bounds.push([[best.x - r, best.top - r], [best.x + best.w + r, best.top - r], [best.x + best.w + r, best.bottom + r], [best.x - r, best.bottom + r]].map(([u, v]) => { const p = reskew(u, v, best.angle); return [p.x, p.y]; }));
          }
        }
        best._bounds.push(tight || q);
        if (b.glyph?.[k] || !b.parts) best._ink.push({ box: quadBox(q), ink: inkIn(q, best._bg, tight) });
      });
    }
  }
  for (const ln of todo) ln._groups = inkGroups(g, W, H, s, ln, lines.filter((o) => o !== ln && o.marks?.length));
  for (const ln of todo) {
    // (no glyph of its own known, or recognized: the line's box at full height)
    if (ln.source === 'vector' && ln._bounds.length) continue;
    ln._bounds = [[[ln.x, ln.top], [ln.x + ln.w, ln.top], [ln.x + ln.w, ln.bottom], [ln.x, ln.bottom]].map(([u, v]) => { const p = reskew(u, v, ln.angle); return [p.x, p.y]; })];
  }
  for (const ln of todo.filter((l) => l.source !== 'vector')) {
    const out = [], ch = [...ln.text], n = ch.length || 1;
    ch.forEach((cc, k) => {
      if (!cc.trim()) return;
      const f0 = ln.x + (ln.w * k) / n, f1 = ln.x + (ln.w * (k + 1)) / n;
      const q = [[f0, ln.top], [f1, ln.top], [f1, ln.bottom], [f0, ln.bottom]].map(([u, v]) => { const p = reskew(u, v, ln.angle); return [p.x, p.y]; });
      out.push({ box: quadBox(q), ink: inkIn(q, ln._bg) });
    });
    ln._ink = out;
  }
}

// Lines erased by a previous edit (or largely covered by patches) can't be hit again.
const patchPixels = new WeakMap(); // a patch canvas's pixels, read once
export function isConsumed(page, ln) {
  const b = pageBox(ln);
  const area = b.w * b.h;
  for (const l of page.layers) {
    if (ln.after?.has(l)) continue; // (OCR read those pixels with it)
    if (l.srcLines?.includes(ln.id)) return true;
    const ix = Math.min(l.x + l.w, b.x + b.w) - Math.max(l.x, b.x);
    const iy = Math.min(l.y + l.h, b.y + b.h) - Math.max(l.y, b.y);
    // (a pixel edit's patch covers what it paints, not its rectangle's transparent margins)
    if (ix > 0 && iy > 0 && (ix * iy) / area > 0.5 && !l.srcLines && paintedShare(l, b) > 0.5) return true;
  }
  return false;
}
// The share of a page rect that patch `l` paints (its own pixels, sampled).
function paintedShare(l, b) {
  if (!l.canvas) return 1;
  let d = patchPixels.get(l.canvas);
  if (!d) patchPixels.set(l.canvas, (d = ctxOf(l.canvas).getImageData(0, 0, l.canvas.width, l.canvas.height).data));
  let hit = 0, n = 0;
  for (let i = 0; i < 12; i++) for (let j = 0; j < 4; j++) {
    const px = b.x + ((i + 0.5) / 12) * b.w, py = b.y + ((j + 0.5) / 4) * b.h;
    n++;
    if (px < l.x || px > l.x + l.w || py < l.y || py > l.y + l.h) continue;
    const X = Math.min(l.canvas.width - 1, Math.floor(((px - l.x) / l.w) * l.canvas.width)), Y = Math.min(l.canvas.height - 1, Math.floor(((py - l.y) / l.h) * l.canvas.height));
    if (d[(Y * l.canvas.width + X) * 4 + 3] > 128) hit++;
  }
  return hit / n;
}

// maxPad: the click's margin around a boxed line, at most this many page units (the Text
// tool passes 3 CSS px at the current zoom, so the margin never grows past 3 px zoomed in).
// Lines without a box (a single click's recognition) keep the release's margin.
// boxedOnly: lines Show Editable Boxes draws (hitBlock's first step), at their own box when
// maxPad is 0.
export function hitLine(page, model, px, py, maxPad = Infinity, boxedOnly = false) {
  let best = null, bestD = Infinity;
  for (const ln of model.lines) {
    const isBoxed = boxed(page, [ln]);
    if (boxedOnly && !isBoxed) continue;
    const pad = isBoxed ? Math.min(ln.size * 0.15, maxPad) : ln.size * 0.15;
    const { x: ux, y: uy } = deskew(px, py, ln.angle);
    if (ux < ln.x - pad || ux > ln.x + ln.w + pad || uy < ln.top - pad || uy > ln.bottom + pad) continue;
    const d = Math.abs(uy - (ln.top + ln.bottom) / 2);
    if (d < bestD && !isConsumed(page, ln)) {
      best = ln;
      bestD = d;
    }
  }
  return best;
}

// What a Text-tool click at (px, py) opens among the page's lines, in this order (the
// hover asks the same): an editable boxed line whose own box holds the point; else the upright boxes
// that contain the point as painted (boxPad around them, the border included: Show
// Editable Boxes draws these, editboxes.js), the nearest editable line among them, so a
// point inside a box never starts a new text box, whatever else lies under it; only then,
// for a point inside no box and no text object's margin (nearObject), hitLine with its
// outside margin (maxPad), which may find a line that won't open (a click there starts a
// new text box). Turned blocks (not a multiple of 90 degrees: their box is turned) open
// only on their lines; lines a click recognized on a page without Recognize Text (no box)
// come only in that last step, with the release's margin, as the release ordered them. (w4-h)
// A run Show Editable Boxes draws: not lines a single click recognized on a page without
// Recognize Text's results (those keep the release's behaviour and get no box)
export const boxed = (page, run) => !!page.ocr || run[0].source !== 'ocr' || !!run[0].layer;
export const upright = (run) => run.every((l) => Math.abs(Math.sin(2 * (l.angle || 0))) < 0.02);
// A run's box as drawn: upright, its page-space box (linesBox); turned, the rectangle in
// its own frame, { x, top, w, h, angle } (x, top in that frame: reskew to place it)
export function runFrame(run) {
  const a = run[0].angle || 0, x = Math.min(...run.map((l) => l.x)), top = Math.min(...run.map((l) => l.top));
  return { x, top, w: Math.max(...run.map((l) => l.x + l.w)) - x, h: Math.max(...run.map((l) => l.bottom)) - top, angle: a };
}
// (pad: the box as painted, 2 screen px around it, the border included)
function inRun(run, px, py, pad = 0) {
  if (upright(run)) {
    const b = linesBox(run);
    return px >= b.x - pad && px <= b.x + b.w + pad && py >= b.y - pad && py <= b.y + b.h + pad;
  }
  const f = runFrame(run), p = deskew(px, py, f.angle);
  return p.x >= f.x && p.x <= f.x + f.w && p.y >= f.top && p.y <= f.top + f.h;
}
export const reskewPoint = reskew;
// nearObject: whether a text object's outside margin covers the point (the Text tool's
// hitObject); it comes before a line's outside margin, after the boxes.
export function hitBlock(page, model, px, py, single = false, maxPad = Infinity, boxPad = 0, nearObject = null) {
  // (first: a boxed line whose own box holds the point; lines without a box, a single
  // click's recognition, come only at the end, after a text object's margin, as released)
  const under = hitLine(page, model, px, py, 0, true);
  if (under && editableRun(page, under, single)) return under;
  const inside = [];
  const seen = new Set();
  for (const l of model.lines) {
    if (seen.has(l) || isConsumed(page, l)) continue;
    const run = editableRun(page, l, single);
    if (!run) continue;
    for (const x of run) seen.add(x);
    if (boxed(page, run) && upright(run) && inRun(run, px, py, boxPad)) inside.push(run);
  }
  // (the nearest line: distance to its box, then to its middle height)
  let best = null, bd = Infinity;
  for (const x of inside.flat()) {
    const c = pageBox(x), dx = Math.max(c.x - px, 0, px - c.x - c.w), dy = Math.max(c.y - py, 0, py - c.y - c.h);
    const d = Math.hypot(dx, dy) + 1e-3 * Math.abs(py - (c.y + c.h / 2));
    if (d < bd) (bd = d), (best = x);
  }
  if (best) return best;
  if (nearObject?.()) return null;
  return hitLine(page, model, px, py, maxPad);
}
// The page's model if it describes the page now: its recognized lines come from the
// Recognize Text results the page has (none, a click's own, or page.ocr's); else null
// (an Undo or Redo changed page.ocr: the next read replaces the model). (w4-h)
export function freshModel(page) {
  const m = page._textModel;
  return m && (page.ocr ? m.ocrOf === page.ocr : !m.ocrOf) ? m : null;
}
// Called with (page, model) each time a read installs a page's model (textModelFor):
// Show Editable Boxes repaints that page and the hover under a resting pointer.
export const modelListeners = new Set();

// ---------- building the editable object ----------
function lumaOf(d, i) {
  return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
}

function snapRect(x, y, w, h, ws, W, H) {
  const x0 = Math.max(0, Math.floor(x * ws)), y0 = Math.max(0, Math.floor(y * ws));
  const x1 = Math.min(W, Math.ceil((x + w) * ws)), y1 = Math.min(H, Math.ceil((y + h) * ws));
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

// The spacing that gives a run the width it is printed at, whatever it takes: the face has the
// page's own letter widths (pdfFontStyle), so this is the page's own letter or word spacing.
function spacingFor(text, style, targetW, justified = false) {
  const measured = textWidth(text, style); // as runWidth lays it out
  const extra = targetW - measured;
  const n = [...text].length;
  const spaces = (text.match(/ /g) || []).length;
  const size = style.size;
  if (Math.abs(extra) < Math.min(0.4, 0.01 * size * Math.max(1, n / 10)) || targetW < 0.1 * measured) return {}; // (a font without widths)
  // stretched spaces only happen in justified paragraphs; elsewhere it's tracking
  if (justified && spaces && extra > 0 && extra / spaces < 0.8 * size) return { wordSpacing: extra / spaces };
  return { spacing: extra / n };
}

// The runs that put `text` (characters at xs along the line, null for spaces) where it is printed,
// from `pen` on, in a face drawn at its own widths: [{ text, spacing, wordSpacing }]. The letters'
// own spacing (Tc) and the spaces' (Tw) are told apart, one of each for the whole text; a word or a
// space set otherwise (a TJ displacement, kerned pairs) has its own, so no word starts or ends more
// than `tol` from its place. end: where what follows starts, when nothing lies between (else null);
// last: where the line ends, at its last piece (letters placed one by one have no spacing after the last).
function spread(text, style, xs, pen, end, last = null) {
  const ch = [...text], adv = ch.map((c) => textWidth(c, style)), tol = Math.max(0.05, 0.006 * style.size);
  const median = (v) => v.sort((a, b) => a - b)[(v.length - 1) >> 1] ?? 0, near0 = (v) => (Math.abs(v) < 0.002 * style.size ? 0 : v);
  const toks = [];
  ch.forEach((c, i) => (toks.length && toks.at(-1).sp === (xs[i] == null) ? (toks.at(-1).e = i + 1) : toks.push({ sp: xs[i] == null, s: i, e: i + 1 })));
  for (const t of toks) {
    t.n = t.e - t.s;
    t.w = adv.slice(t.s, t.e).reduce((a, b) => a + b, 0);
    if (!t.sp && t.n > 1) t.tc = (xs[t.e - 1] - xs[t.s] - (t.w - adv[t.e - 1])) / (t.n - 1);
  }
  const tc = near0(median(toks.flatMap((t) => (t.tc != null ? Array(t.n - 1).fill(t.tc) : []))));
  // (where the token after these spaces starts; null: nothing to reach)
  const goal = (k) => (toks[k + 1] ? xs[toks[k + 1].s] : end);
  const tw = near0(median(toks.flatMap((t, k) => {
    const p = toks[k - 1];
    return t.sp && p && goal(k) != null ? [(goal(k) - xs[p.e - 1] - adv[p.e - 1] - tc - t.w) / t.n - tc] : [];
  })));
  const out = [];
  const emit = (t, spacing, wordSpacing) => {
    const part = ch.slice(t.s, t.e).join(''), last = out.at(-1);
    if (last && last.spacing === spacing && (!t.sp || last.wordSpacing === wordSpacing || !last.sp)) (last.text += part), t.sp && ((last.wordSpacing = wordSpacing), (last.sp = true));
    else out.push({ text: part, spacing, wordSpacing: t.sp ? wordSpacing : tw, sp: t.sp });
    pen += t.w + t.n * (spacing + (t.sp ? wordSpacing : 0));
  };
  toks.forEach((t, k) => {
    if (t.sp) {
      const to = goal(k), w = t.w + t.n * (tc + tw);
      emit(t, tc, to == null || Math.abs(to - pen - w) <= 0.4 * tol ? tw : (to - pen - t.w) / t.n - tc); // (less than tol: what a word adds comes on top)
      return;
    }
    emit(t, t.tc == null || Math.abs((t.tc - tc) * (t.n - 1)) <= tol ? tc : t.tc, 0);
    // (what follows with no space between: the last letter's own spacing reaches it)
    const to = end ?? last;
    if (k === toks.length - 1 && to != null && Math.abs(to - pen) > (end == null ? Math.max(0.3, tol) : tol)) {
      const r = out.at(-1), c = [...r.text], l = c.pop();
      if (c.length) r.text = c.join('');
      else out.pop();
      out.push({ text: l, spacing: r.spacing + to - pen, wordSpacing: tw });
    }
  });
  return out;
}
// Where each character of a line (by index into its text; null for spaces) is drawn, { x, w }, from
// its ops' glyphs; null when they don't read as the line does.
function charSpans(ln, lineOps) {
  const at = lineOps.flatMap((o) => o.glyphs || [{ u: o.text, x: NaN, w: 0 }]).flatMap(({ u, x, w }) => {
    const c = [...u].filter((k) => /\S/.test(k));
    return c.map((k, i) => ({ k, x: x + (w * i) / c.length, w: w / c.length }));
  });
  let n = 0;
  const xs = [...ln.text].map((c) => (/\s/.test(c) ? null : at[n]?.k === c && Number.isFinite(at[n].x) ? at[n++] : (n = Infinity)));
  return n === at.length ? xs : null;
}

// Each text op belongs to the vector line whose middle is closest to it
// (on a tie, the one it overlaps most: neighbors across a narrow gutter).
// The line whose attached mark (raised or lowered) this text is, or null:
// the text from baseline point p0 to p1 (page units) at `size` is a mark when
// it sits on the mark's own baseline (within 0.15 of its size), has its size
// (within 10%), and spans no more than the mark's advance (0.3 either side).
// Never by where its middle falls: a letter under a deep subscript isn't it.
function markOwner(lines, p0, p1, size) {
  return lines.find((ln) => {
    const a = deskew(p0[0], p0[1], ln.angle), b = deskew(p1[0], p1[1], ln.angle);
    return ln.marks?.some((r) => Math.abs(a.y - r.base) <= 0.15 * r.size && Math.abs(b.y - r.base) <= 0.15 * r.size && Math.abs(size - r.size) <= 0.1 * r.size
      && Math.min(a.x, b.x) >= r.x0 - 0.3 && Math.max(a.x, b.x) <= r.x1 + 0.3);
  }) || null;
}
// Where an op's glyphs are along its baseline, page points: from its first glyph's start to its
// last glyph's own end (spacing, spaces and character spacing at either side left out), and
// where its pen starts; null when they aren't known.
function opSpan(b) {
  const g = b.geo;
  if (!g || !b.gl?.widths) return null;
  const at = (u) => [u * g.m[0] + g.y * g.m[2] + g.m[4], u * g.m[1] + g.y * g.m[3] + g.m[5]];
  let first = null, last = null, pen = 0;
  const glyphs = []; // (every glyph's pen position and width, page points, and what it reads as)
  b.gl.parts.forEach((part, k) => {
    const u0 = g.x + (pen / 1000) * g.fs * g.th, wd = b.gl.widths[k], u = b.allUni?.[k];
    pen -= part;
    if (u) glyphs.push({ u, at: at(u0), w: ((wd || 0) / 1000) * Math.abs(g.fs * g.th) * Math.hypot(g.m[0], g.m[1]) });
    if (!wd) return;
    if (first === null) first = u0;
    last = u0 + (wd / 1000) * g.fs * g.th;
  });
  return first === null ? null : { first: at(first), last: at(last), pen: b.els ? at(first) : at(g.x), glyphs, size: Math.abs(g.fs) * Math.hypot(g.m[2], g.m[3]) };
}
// One text operator can draw the words of several lines (a row's cells in one string, with wide
// spaces or a TJ's moves between): each line's glyphs are then an op of their own here, `els` the
// elements of the operator they are, so an edit takes exactly its glyphs out, and reads their
// paint. The other ops as they are.
function splitOps(ops, allLines) {
  const vec = allLines.filter((l) => l.source === 'vector'), out = [];
  for (const b of ops) {
    const g = b.geo, n = b.gl?.widths;
    if (!g || !n || !b.gl.parts) { out.push(b); continue; }
    const at = (u) => [u * g.m[0] + g.y * g.m[2] + g.m[4], u * g.m[1] + g.y * g.m[3] + g.m[5]];
    const size = Math.abs(g.fs) * Math.hypot(g.m[2], g.m[3]);
    const p0 = at(g.x), near = vec.filter((l) => Math.abs(deskew(p0[0], p0[1], l.angle).y - l.baseline) < 0.35 * Math.max(l.size, size));
    if (near.length < 2) { out.push(b); continue; }
    // (lines printed over each other: the one that has most of the operator)
    const sp = opSpan(b), ends = (l) => [sp.first, sp.last].map((p) => deskew(p[0], p[1], l.angle).x).sort((p, q) => p - q);
    const shares = (l) => { const [x0, x1] = ends(l); return Math.min(x1, l.x + l.w) - Math.max(x0, l.x); };
    if (sp) near.sort((p, q) => shares(q) - shares(p));
    const by = new Map();
    let pen = 0;
    b.gl.parts.forEach((part, k) => {
      const u0 = g.x + (pen / 1000) * g.fs * g.th, u1 = u0 + ((n[k] || 0) / 1000) * g.fs * g.th;
      pen -= part;
      if (!n[k]) return; // (a TJ's number, a space)
      const [mx, my] = at((u0 + u1) / 2);
      let best = null, bd = Infinity;
      for (const l of near) {
        const x = deskew(mx, my, l.angle).x, d = Math.max(l.x - x, x - l.x - l.w, 0);
        if (d < bd) (bd = d), (best = l);
      }
      if (!by.has(best)) by.set(best, { els: new Set(), u0, u1 });
      const e = by.get(best);
      e.els.add(k);
      e.u0 = Math.min(e.u0, u0, u1);
      e.u1 = Math.max(e.u1, u0, u1);
    });
    if (by.size < 2) { out.push(b); continue; }
    for (const { els, u0, u1 } of by.values()) {
      const only = (list) => list && list.map((v, k) => (els.has(k) ? v : null));
      const q = [at(u0), at(u1)], flat = Math.abs(q[0][1] - q[1][1]) < 0.01;
      out.push({ ...b, els, gl: { ...b.gl, widths: only(n) }, allUni: only(b.allUni), uni: only(b.uni), ...(flat ? { x0: Math.min(q[0][0], q[1][0]), x1: Math.max(q[0][0], q[1][0]) } : { y0: Math.min(q[0][1], q[1][1]), y1: Math.max(q[0][1], q[1][1]), ...(Math.abs(q[0][0] - q[1][0]) < 0.01 ? {} : { x0: Math.min(q[0][0], q[1][0]), x1: Math.max(q[0][0], q[1][0]) }) }) });
    }
  }
  return out;
}
// what renderWithout blanks for these ops: op -> its elements (null: all)
function blanked(parts) {
  const out = new Map();
  for (const b of parts) out.set(b.op, b.els ? (out.get(b.op) === null ? null : new Set([...(out.get(b.op) || []), ...b.els])) : null);
  return out;
}
// -> Map: the ops of `lines` (splitOps), each to its line
function opsForLines(ops, lines, allLines) {
  const mine = new Set(lines);
  const skip = new Map();
  for (const b of ops) {
    const sp = opSpan(b);
    const owner = sp && markOwner(allLines.filter((l) => l.source === 'vector'), sp.first, sp.last, sp.size);
    if (owner) {
      if (mine.has(owner)) skip.set(b, owner);
      continue;
    }
    let best = null, bd = Infinity, bov = -Infinity;
    for (const ln of allLines) {
      if (ln.source !== 'vector') continue;
      // rotated ops only have a page-space box: use its center in the line's frame
      const c = deskew((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, ln.angle);
      const x0 = ln.angle ? c.x : b.x0, x1 = ln.angle ? c.x : b.x1;
      if (x1 <= ln.x - 0.2 * ln.size || x0 >= ln.x + ln.w + 0.2 * ln.size) continue;
      if (!ln.angle && b.y1 - b.y0 > 3 * ln.size) continue;
      const d = Math.abs(c.y - (ln.top + ln.bottom) / 2);
      const ov = Math.min(x1, ln.x + ln.w) - Math.max(x0, ln.x);
      if (d < bd - 0.01 || (d < bd + 0.01 && ov > bov)) { bd = d; bov = ov; best = ln; }
    }
    if (best && mine.has(best) && bd < best.size) skip.set(b, best);
  }
  return skip;
}

const colorDist = (a, b) => [1, 3, 5].reduce((s, i) => s + Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)), 0);

// How an op's glyphs are painted: its outline's width (0: none), whether only the outline is
// (hollow), and the colours of its fill and its outline (null: not plain colours).
function paintOf(b) {
  const stroke = b.stroke || 0, hollow = stroke > 0 && (b.tr === 1 || b.tr === 5);
  return { stroke, hollow, fill: (hollow ? b.strokeColor : b.fillColor) || null, line: stroke > 0 && !hollow && b.strokeColor && b.strokeColor !== b.fillColor ? b.strokeColor : null };
}
// A line's text ops in its own frame, left to right: { b, x0, x1 (its glyphs), pen, base, text,
// stroke, strike }. A copy drawn over another (a double strike: the same text in the same face, at
// most an eighth of an em away) is no op of its own: its offset goes to the op under it (strike).
function opsOfLine(ops, ln) {
  const list = ops.map((b) => {
    const sp = opSpan(b), f = sp ? [sp.first, sp.last, sp.pen].map((p) => deskew(p[0], p[1], ln.angle)) : null;
    const c = f ? null : deskew((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, ln.angle);
    return { b, x0: f ? f[0].x : ln.angle ? c.x : b.x0, x1: f ? f[1].x : ln.angle ? c.x : b.x1, pen: f ? f[2].x : null, base: f ? f[0].y : null, size: sp?.size, glyphs: sp?.glyphs.map((q) => ({ u: q.u, x: deskew(q.at[0], q.at[1], ln.angle).x, w: q.w })), text: (b.allUni || []).map((u) => u || '').join(''), ...paintOf(b), strike: [] };
  }).sort((p, q) => p.x0 - q.x0 || p.b.op - q.b.op);
  const out = [];
  for (const o of list) {
    const under = o.base != null && o.text.trim() && o.b.tr !== 3 && out.find((u) => u.base != null && u.b.tr !== 3 && u.text.trim() === o.text.trim() && u.b.font === o.b.font && Math.abs(u.size - o.size) < 0.01 && Math.abs(o.x0 - u.x0) <= STRIKE * o.size && Math.abs(o.base - u.base) <= STRIKE * o.size);
    if (!under) out.push(o);
    else if (Math.hypot(o.x0 - under.x0, o.base - under.base) > 0.005 * o.size) under.strike.push([o.x0 - under.x0, o.base - under.base]);
  }
  return out;
}
const STRIKE = 0.125; // em: how far a copy drawn over its text to make it bold may be

// Where the paint changes along a line, even inside one pdf.js item ("BLACK RED" in two colors, a
// label made bold by its outline or by being drawn twice before its value in the same face):
// [{ at, x, color, stroke, strike }], `at` a character index into the line's text, the first at 0
// (color null: the runs' own). Each op's color is sampled where its glyphs are, and the cut goes
// after the glyphs the earlier ops drew, counted from the op list, so letter and word spacing
// (Tc, Tw, TJ) can't move it; the space an op starts with is its own. If the counts don't add up
// (ligatures, odd ToUnicode), the nearest measured character position is used, with the leftover
// width spread over the characters like Tc. null: no ops known.
// ponytail: rotated lines get one color per run (their outlines and copies are cut as any line's)
function paintCuts(ln, lineOps, colorOf, styles) {
  const same = (p, q) => Math.abs(p.stroke - q.stroke) < 0.01 && p.hollow === q.hollow && p.line === q.line && p.strike.length === q.strike.length && p.strike.every((d, i) => Math.hypot(d[0] - q.strike[i][0], d[1] - q.strike[i][1]) < 0.02);
  const segs = [];
  let before = 0;
  const shows = lineOps.filter((o) => o.text.trim());
  // (the colour the op says, where that is what shows: no opacity, nothing painted over it. An
  // outlined one's fill is hard to see, so its own word counts)
  const ownColor = (o) => {
    const seen = colorOf(ln.angle ? ln.x : o.x0, ln.angle ? ln.x + ln.w : o.x1);
    if (o.fill && (o.stroke || !seen || colorDist(o.fill, seen) < 60)) return [o.fill, true];
    return [ln.angle ? null : seen, false];
  };
  for (const o of shows) {
    const [color, exact] = ownColor(o), last = segs.at(-1);
    if (!last || (color && last.color && colorDist(color, last.color) >= (exact && last.exact ? 1 : 60)) || !same(o, last)) segs.push({ o, color, exact, stroke: o.stroke, hollow: o.hollow, line: o.line, strike: o.strike, before });
    else last.color ||= color;
    before += o.text.replace(/\s/g, '').length;
  }
  if (!segs.length) return null;
  const chars = [...ln.text];
  const shown = [];
  chars.forEach((c, i) => /\S/.test(c) && shown.push(i));
  let at;
  if (before === shown.length) at = (g) => {
    let i = shown[g.before] ?? chars.length;
    if (/^\s/.test(g.o.text)) while (i > 0 && /\s/.test(chars[i - 1])) i--;
    return i;
  };
  else {
    const xs = [];
    ln.runs.forEach((r, ri) => {
      const rc = [...r.text], st = { ...styles[ri], size: r.size };
      const extra = (r.w - textWidth(r.text, st)) / Math.max(1, rc.length);
      rc.forEach((_, k) => xs.push(r.x + textWidth(rc.slice(0, k).join(''), st) + k * extra));
    });
    at = (g) => xs.reduce((best, x, k) => (Math.abs(x - g.o.x0) < Math.abs(xs[best] - g.o.x0) ? k : best), 0);
  }
  return segs.map((g, i) => {
    const k = i ? at(g) : 0;
    return { at: k, x: i && /^\s/.test(g.o.text) && /\s/.test(chars[k] || '') ? g.o.pen : g.o.x0, color: g.color, stroke: g.stroke, hollow: g.hollow, line: g.line, strike: g.strike };
  });
}

// Runs with the style of the characters c0 to c1 changed by fn.
function styled(runs, c0, c1, fn) {
  const out = [];
  let n = 0;
  for (const r of runs) {
    const ch = [...r.text], a = Math.min(ch.length, Math.max(0, c0 - n)), b = Math.min(ch.length, Math.max(0, c1 - n));
    n += ch.length;
    for (const [s, e, on] of [[0, a, false], [a, b, true], [b, ch.length, false]]) if (e > s) out.push({ ...r, text: ch.slice(s, e).join(''), style: on ? fn(r.style) : r.style });
  }
  return out;
}

// The underlines of a line, read off the page without its text (canvas c, at px U.x, U.y): a thin
// rule just under the baseline that starts where one of its words starts and ends where one ends,
// touching nothing else. [{ c0, c1 (the characters over it), top, thick (units from the baseline),
// color, x0, x1, y0, y1 (its pixels in c), from (the row of paper over it) }]. A cell's rule or a
// line to write on starts or ends elsewhere, or goes on.
// ponytail: upright lines only
function underlines(c, U, ws, ln, spans) {
  if (ln.angle) return [];
  const size = ln.size, W = c.width, H = c.height, px = (v) => Math.round(v * ws);
  const T = Math.max(2, px(0.13 * size)) + 1, pad = px(0.6 * size);
  const X0 = Math.max(0, px(ln.x) - U.x - pad), X1 = Math.min(W, px(ln.x + ln.w) - U.x + pad);
  const Y0 = Math.max(T, px(ln.baseline + 0.03 * size) - U.y), Y1 = Math.min(H - T - 1, px(ln.baseline + 0.32 * size) - U.y);
  if (X1 - X0 < 4 || Y1 <= Y0) return [];
  const oy = Math.max(0, Y0 - px(0.4 * size) - T), h = Math.min(H, Y1 + px(0.4 * size) + T) - oy;
  const d = ctxOf(c).getImageData(X0, oy, X1 - X0, h).data, w = X1 - X0;
  const lum = (x, y) => { const i = ((y - oy) * w + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
  // (a pixel of a thin mark: unlike what lies over it and under it, the same way)
  const thin = (x, y) => { const v = lum(x, y), a = v - lum(x, y - T), b = v - lum(x, y + T); return (a < -24 && b < -24) || (a > 24 && b > 24); };
  const cols = new Uint8Array(w);
  for (let y = Y0; y <= Y1; y++) for (let x = 0; x < w; x++) if (thin(x, y)) cols[x] = 1;
  const out = [];
  for (let x = 0; x < w; x++) {
    if (!cols[x]) continue;
    let e = x;
    while (e < w && cols[e]) e++;
    const s = x;
    x = e;
    if (e - s < 0.5 * size * ws || s === 0 || e === w) continue;
    // its rows, each by how much of the rule's full darkness it has
    const rows = [];
    for (let y = Y0 - 1; y <= Y1 + 1; y++) {
      let n = 0;
      for (let k = s + 1; k < e - 1; k++) n += Math.abs(lum(k, y) - lum(k, Math.max(oy, Y0 - T)));
      rows.push({ y, v: n / Math.max(1, e - s - 2) });
    }
    const full = Math.max(...rows.map((q) => q.v)), on = rows.filter((q) => q.v > 0.08 * full);
    if (full < 24 || on.length !== on.at(-1).y - on[0].y + 1 || on.length > T) continue;
    const sum = on.reduce((n, q) => n + q.v / full, 0), mid = on.reduce((n, q) => n + ((q.y + 0.5) * q.v) / full, 0) / sum;
    // (a vertical rule at either end: a cell's or a box's)
    const tall = (k) => { let n = 0, m = 0; for (let y = on[0].y - px(0.3 * size); y <= on.at(-1).y + px(0.3 * size); y++) if (y >= oy && y < oy + h && (m++, Math.abs(lum(k, y) - lum(Math.max(0, s - 3), on[0].y - 2 < oy ? oy : on[0].y - 2)) > 24)) n++; return n > 0.5 * m; };
    if ([s - 2, s - 1, s, s + 1, e - 2, e - 1, e, e + 1].some((k) => k >= 0 && k < w && tall(k))) continue;
    // the words over it
    const u0 = (X0 + s + U.x) / ws, u1 = (X0 + e + U.x) / ws, tol = 0.2 * size;
    const starts = spans.map((q, i) => q && !spans[i - 1] && i), ends = spans.map((q, i) => q && !spans[i + 1] && i);
    const a = starts.filter((i) => Number.isInteger(i)).find((i) => Math.abs(spans[i].x - u0) <= tol), b = ends.filter((i) => Number.isInteger(i)).find((i) => Math.abs(spans[i].x + spans[i].w - u1) <= tol || (spans[i + 1] === null && u1 > spans[i].x + spans[i].w && u1 - spans[i].x - spans[i].w < 0.5 * size && !(spans[i + 2] && u1 > spans[i + 2].x + 0.1 * size)));
    if (a == null || b == null || b < a) continue;
    const at = ((on.find((q) => q.v === full).y - oy) * w + ((s + e) >> 1)) * 4;
    out.push({
      c0: a, c1: b + 1, top: (mid - sum / 2 + U.y) / ws - ln.baseline, thick: sum / ws, color: hex(d[at], d[at + 1], d[at + 2]),
      x0: X0 + s - 1, x1: X0 + e + 1, y0: on[0].y - 1, y1: on.at(-1).y + 2, from: on[0].y - 2,
    });
  }
  return out;
}

// justified: the lines (a Set) of justified paragraphs
// The renders an edit of some lines is cut from: the page without their glyphs (`bare`, `skip`) and as
// it is (`whole`), rectangles on ws's pixels. group: boxes taken from the page together (buildTextEdits),
// one render of each for all of them, without any of their glyphs (a neighbour's isn't painted back in).
async function editRenders(page, ws, bare, whole, skip, group) {
  const without = (rect, skip) => renderWithout(page, { scale: ws, rect, skip }), asIs = (rect) => renderRegion(page.pdfPage, { scale: ws, rect });
  if (!group) return Promise.all([without(bare, skip), asIs(whole)]);
  const R = group.rect, within = (r) => r.x >= R.x && r.y >= R.y && r.x + r.w <= R.x + R.w && r.y + r.h <= R.y + R.h;
  const cut = async (big, r) => {
    const c = makeCanvas(Math.round(r.w * ws), Math.round(r.h * ws));
    ctxOf(c).drawImage(await big, Math.round((R.x - r.x) * ws), Math.round((R.y - r.y) * ws));
    return c;
  };
  return Promise.all([
    within(bare) ? cut((group.bare ||= without(R, group.skip)), bare) : without(bare, group.skip),
    within(whole) ? cut((group.whole ||= asIs(R)), whole) : asIs(whole),
  ]);
}
async function vectorEdit(page, lines, allLines, justified, group = null) {
  const ws = page.workScale;
  const W = Math.round(page.width * ws), H = Math.round(page.height * ws);
  const ops = splitOps(await textOpBoxes(page), allLines);
  const skipAll = opsForLines(ops, lines, allLines);
  const geo = lines.map((ln) => {
    const pad = 0.2 * ln.size;
    const top = Math.min(ln.top, ln.baseline - ln.size * Math.max(ln.asc, 0.95));
    const bottom = Math.max(ln.bottom, ln.baseline + ln.size * Math.max(ln.desc, 0.3));
    const pr = pageRect(ln.x - pad, top, ln.w + 2 * pad, bottom - top, ln.angle);
    return { top, bottom, r: snapRect(pr.x, pr.y, pr.w, pr.h, ws, W, H) };
  });
  // the page with and without the edited lines' glyphs (all of them, or
  // overlapping patches would paint the other edited lines back in), one
  // render each for the whole paragraph (the one without a little further down: underlines)
  const U = { x: Math.min(...geo.map((g) => g.r.x)), y: Math.min(...geo.map((g) => g.r.y)) };
  U.w = Math.max(...geo.map((g) => g.r.x + g.r.w)) - U.x;
  U.h = Math.max(...geo.map((g) => g.r.y + g.r.h)) - U.y;
  const urect = { x: U.x / ws, y: U.y / ws, w: U.w / ws, h: U.h / ws };
  const [cleanAll, pristine] = await editRenders(page, ws, { ...urect, h: Math.min(H - U.y, U.h + Math.ceil(0.4 * Math.max(...lines.map((l) => l.size)) * ws)) / ws }, urect, blanked(skipAll.keys()), group);
  const patches = [];
  const outLines = [];
  // (the words' own underlines, out of the background before any line's patch is cut from it)
  const opsOf = lines.map((ln) => opsOfLine(ops.filter((b) => skipAll.get(b) === ln), ln)), spansOf = lines.map((ln, i) => charSpans(ln, opsOf[i]));
  const under = lines.map((ln, i) => (spansOf[i] ? underlines(cleanAll, U, ws, ln, spansOf[i]).filter((u) => u.y1 + U.y <= geo[i].r.y + geo[i].r.h) : []));
  for (const u of under.flat()) for (let y = u.y0; y < u.y1; y++) ctxOf(cleanAll).drawImage(cleanAll, u.x0, u.from, u.x1 - u.x0, 1, u.x0, y, u.x1 - u.x0, 1);
  for (const [li, ln] of lines.entries()) {
    const { top, bottom, r } = geo[li];
    const clean = makeCanvas(r.w, r.h);
    const cctx = ctxOf(clean);
    cctx.drawImage(cleanAll, r.x - U.x, r.y - U.y, r.w, r.h, 0, 0, r.w, r.h);
    const pd = ctxOf(pristine).getImageData(r.x - U.x, r.y - U.y, r.w, r.h).data;
    const cd = cctx.getImageData(0, 0, r.w, r.h).data;
    // patch pixels in the line's own frame (x along the baseline)
    const fx = new Float32Array(r.w * r.h), fyOf = new Float32Array(r.w * r.h), inLine = new Uint8Array(r.w * r.h);
    const cos = Math.cos(ln.angle), sin = Math.sin(ln.angle);
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
      const px = (r.x + x + 0.5) / ws, py = (r.y + y + 0.5) / ws, fy = -px * sin + py * cos;
      fx[y * r.w + x] = px * cos + py * sin;
      fyOf[y * r.w + x] = fy;
      inLine[y * r.w + x] = fy >= top && fy <= bottom ? 1 : 0;
    }
    // sample the color where the glyphs between x0 and x1 were: in the line's x-height band,
    // where no neighbour's descender or mark reaches (the lines of a block may differ in
    // colour); glyphs with no ink there (quotes, a raised mark) in the line's whole height
    const colorOf = (x0, x1) => colorIn(x0, x1, ln.baseline - 0.5 * ln.size, ln.baseline) ?? colorIn(x0, x1, top, bottom);
    const colorIn = (x0, x1, fy0, fy1) => {
      // a horizontal line only needs those columns
      const c0 = ln.angle ? 0 : Math.max(0, Math.floor(x0 * ws - r.x)), c1 = ln.angle ? r.w : Math.min(r.w, Math.ceil(x1 * ws - r.x));
      let maxD = 0;
      const px = [];
      for (let y = 0; y < r.h; y++) for (let x = c0; x < c1; x++) {
        const i = y * r.w + x;
        if (!inLine[i] || fx[i] < x0 || fx[i] > x1 || fyOf[i] < fy0 || fyOf[i] > fy1) continue;
        const d = Math.abs(pd[i * 4] - cd[i * 4]) + Math.abs(pd[i * 4 + 1] - cd[i * 4 + 1]) + Math.abs(pd[i * 4 + 2] - cd[i * 4 + 2]);
        if (d > 20) px.push([i * 4, d]);
        maxD = Math.max(maxD, d);
      }
      let sr = 0, sg = 0, sb = 0, n = 0;
      for (const [i, d] of px) if (d >= maxD * 0.8) { sr += pd[i]; sg += pd[i + 1]; sb += pd[i + 2]; n++; }
      return n ? hex(sr / n, sg / n, sb / n) : null;
    };
    const lineOps = opsOf[li], spans = spansOf[li];
    const bases = await Promise.all(ln.runs.map((run) => pdfFontStyle(page, run.font, run.hs)));
    const cuts = paintCuts(ln, lineOps, colorOf, bases);
    const runs = [], xs = spans?.map((s) => s && s.x) || null;
    let off = 0, pen = ln.x;
    const push = (text, style) => (runs.push({ text, style }), (pen += runWidth(runs.at(-1))));
    for (const [ri, run] of ln.runs.entries()) {
      // (the space before another face is the face's that drew it: the one before, when its string ends with it)
      const base = run.gap && ri && lineOps.some((o) => /\s$/.test(o.text) && Math.abs(o.x1 - run.x) < 0.05 * run.size) ? bases[ri - 1] : bases[ri];
      const rc = [...run.text], end = off + rc.length;
      // the run, cut where the paint changes
      const inRun = cuts ? cuts.filter((c, i) => c.at > off && c.at < end && c.at > (cuts[i - 1]?.at ?? -1)) : [];
      const first = cuts ? [...cuts].reverse().find((c) => c.at <= off) : null;
      const bounds = [{ ...first, at: off, x: run.x, color: first?.color ?? colorOf(run.x, run.x + run.w) }, ...inRun, { at: end, x: run.x + run.w }];
      const pieces = bounds.slice(0, -1).map((c, i) => ({ ...c, text: rc.slice(c.at - off, bounds[i + 1].at - off).join(''), end: bounds[i + 1].x, w: bounds[i + 1].x - c.x, last: i === bounds.length - 2 })).filter((pc) => pc.text);
      off = end;
      for (const pc of pieces) {
        const style = { ...base, size: run.size, color: pc.color || (run.gap && runs.at(-1)?.style.color) || '#000000', ...(run.rise ? { rise: run.rise } : {}) };
        // the same glyph outline as the original (fill and stroke text looks heavier), and its copies
        if (pc.stroke > 0) Object.assign(style, { stroke: pc.stroke, ...(pc.line ? { strokeColor: pc.line } : {}), ...(pc.hollow ? { hollow: true } : {}) });
        if (pc.strike?.length) style.strike = pc.strike;
        // (a face standing in for one the page doesn't carry, with other widths: drawn at the width
        // the page gives these letters; what is left is the page's own spacing)
        if (!run.gap && base.source !== 'embedded') {
          const nat = (await pdfTextWidth(page, run.font, pc.text)) * run.size * (run.hs || 1), face = textWidth(pc.text, style);
          if (nat && Math.abs(nat - face) > 0.05 * face) Object.assign(style, await pdfFontStyle(page, run.font, Math.round((run.hs || 1) * (nat / face) * 50) / 50));
        }
        // (a gap is its space's word spacing, so what is typed after it isn't spread out)
        const next = ln.runs[ri + 1], px = xs?.slice(pc.at, pc.at + [...pc.text].length);
        if (run.gap) push(pc.text, { ...style, wordSpacing: (xs ? pc.end - pen : pc.w) - textWidth(' ', style) });
        else if (px?.some((x) => x != null)) for (const q of spread(pc.text, style, px, pen, pc.last ? (next && !next.gap ? next.x : null) : pc.end, pc.last && !next ? Math.max(ln.x + ln.w, spans.at(-1).x + spans.at(-1).w) : null)) push(q.text, { ...style, ...(q.spacing ? { spacing: q.spacing } : {}), ...(q.wordSpacing ? { wordSpacing: q.wordSpacing } : {}) });
        else push(pc.text, { ...style, ...spacingFor(pc.text, style, pc.w, justified.has(ln)) });
      }
    }
    // (its underlines go with the words)
    for (const u of under[li]) {
      runs.splice(0, runs.length, ...styled(runs, u.c0, u.c1, (s) => ({ ...s, underline: true, ulY: u.top, ulT: u.thick, ...(colorDist(u.color, s.color) < 90 ? {} : { ulColor: u.color }) })));
    }
    // earlier edits in this area still apply on top of the cleaned background
    cctx.save();
    cctx.translate(-r.x, -r.y);
    drawLayers(cctx, page, ws);
    cctx.restore();
    patches.push({ kind: 'patch', id: uid(), x: r.x / ws, y: r.y / ws, w: r.w / ws, h: r.h / ws, canvas: clean, srcLines: [ln.id] });
    // (a justified line's stretch: what its spaces have on top of the font's, most of them; what one
    // has over it, a marker's gap, is its own)
    const sp = justified.has(ln) ? runs.flatMap((r) => (r.text.trim() ? Array((r.text.match(/ /g) || []).length).fill(r.style.wordSpacing || 0) : [])) : [];
    outLines.push({ ln, runs, ...(sp.length ? { tw: median(sp) } : {}) });
  }
  return { patches, outLines, softness: 0 };
}

// Scanned / image text: find the ink, match a font, inpaint the ink away.
// On scanned forms a bold label and its body may share one OCR line. Use the
// body's own ink for its font, then estimate the label's weight on that face.
function matchScanLabel(ln, ink, r, ws, options, match) {
  if (!match || !ln.external || !ln.words?.length) return match;
  const label = ln.words.findIndex((word) => /:$/.test(word.text)) + 1;
  if (!label || label > 5 || ln.words.length - label < 2 || ln.words.some((word) => /\s/.test(word.text))) return match;
  const { left, right, baseline, box: [x0, x1, y0, y1] } = options;
  const toX = (word, right) => Math.round(deskew(word.x + (right ? word.w : 0), word.y + word.h / 2, ln.angle).x * ws - r.x);
  const start = toX(ln.words[label], false), end = toX(ln.words[label - 1], true);
  if (end > start + 1 || start - left < 5 || right - start < 12) return match;
  const [name, body] = [ln.words.slice(0, label), ln.words.slice(label)].map((words) => words.map((w) => w.text).join(' '));
  const gap = Math.max(x0, Math.min(x1, Math.floor((start + end) / 2)));
  let bodyLeft = gap;
  for (; bodyLeft < right; bodyLeft++) {
    let present = false;
    for (let y = y0; y < y1; y++) if (ink[y * r.w + bodyLeft]) { present = true; break; }
    if (present) break;
  }
  const base = matchScannedFont(ink, r.w, r.h, body, { ...options, left: bodyLeft, box: [gap, x1, y0, y1] });
  if (!base || base.score < match.score - 0.13 || Math.abs(Math.log(base.sizePx / match.sizePx)) > 0.23) return match;

  const actual = (a, b) => {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = a; x < b; x++) n += ink[y * r.w + x] > 0;
    return n;
  };
  const canvas = makeCanvas(r.w, r.h), g = ctxOf(canvas);
  const drawn = (text, bold) => {
    g.clearRect(0, 0, r.w, r.h);
    g.font = cssFont(familyStyle(base.family, bold, base.italic), base.sizePx);
    g.fillText(text, 1 + g.measureText(text).actualBoundingBoxLeft, baseline);
    const data = g.getImageData(0, y0, r.w, y1 - y0).data;
    let n = 0;
    for (let i = 3; i < data.length; i += 4) n += data[i] / 255;
    return n;
  };
  const bodyRatio = actual(gap, x1) / Math.max(1, drawn(body, base.bold));
  const normal = drawn(name, false) * bodyRatio, heavy = drawn(name, true) * bodyRatio;
  const weight = actual(x0, gap);
  const bold = heavy > normal && weight > normal + 0.6 * (heavy - normal);
  const runs = [{ text: name + ' ', bold, italic: match.italic }, ...(base.runs || [{ text: base.text, italic: base.italic }]).map((run) => ({ ...run, bold: base.bold }))];
  return { ...base, text: runs.map((r) => r.text).join(''), runs };
}

async function rasterEdit(page, lines) {
  await preloadFonts();
  let lastYield = performance.now();
  const breathe = async () => {
    if (performance.now() - lastYield < 25) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
    lastYield = performance.now();
  };
  lines = await refineAngle(page, lines, breathe);
  // 1-bit print (a fax, a black-and-white scan, whatever its picture's format): redrawn on its own
  // pixels, and read from them where the page's work scale is coarser one way (a fax's: 204 x 98 dpi)
  const bits = await bitPrint(page, lines), own = bits && Math.max(bits.grid.sx / bits.grid.sy, bits.grid.sy / bits.grid.sx) > 1.3 && bits.scale > 1.05 * page.workScale;
  const ws = own ? bits.scale : page.workScale;
  const W = Math.round(page.width * ws), H = Math.round(page.height * ws);
  const patches = [];
  const outLines = [], scanLines = [];
  let preferred = null;
  let softSum = 0, rasterScale = null, bilevel = null, insetLines = 0;
  const grain = { sigma: 0, lift: 0 };
  for (const ln of lines) {
    await breathe();
    const lh = ln.bottom - ln.top;
    const box = { x: ln.x - 0.15 * lh, y: ln.top - 0.3 * lh, w: ln.w + 0.3 * lh, h: lh * 1.6 };
    const pb = pageRect(box.x, box.y, box.w, box.h, ln.angle);
    // retyped text is drawn at the raster source's resolution (vector outlines: 450 dpi)
    const ra = rasterAt(page, pb), rs = ra?.scale ?? null;
    rasterScale = bits ? bits.scale : rs ? Math.max(rasterScale || 0, rs) : rasterScale;
    const reg = snapRect(pb.x, pb.y, pb.w, pb.h, ws, W, H);
    const region = own ? await bitRegion(page, bits, reg, ws) : await workRegion(page, reg);
    const regImg = ctxOf(region).getImageData(0, 0, reg.w, reg.h);
    // r: where the text is measured, in work px of the line's own frame;
    // rotated text gets a deskewed copy of the region
    const r = ln.angle ? { x: Math.floor(box.x * ws), y: Math.floor(box.y * ws), w: Math.ceil(box.w * ws), h: Math.ceil(box.h * ws) } : reg;
    const img = ln.angle ? deskewRegion(region, reg, r, ln.angle) : regImg;
    const rules = bits ? null : await rulesAround(page, ln, ws, W, H);
    let d = img.data;
    if (rules) {
      d = new Uint8ClampedArray(d);
      for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
        const amount = rules(r.x + x, r.y + y);
        if (amount < 8) continue;
        const i = (y * r.w + x) * 4;
        for (let channel = 0; channel < 3; channel++) d[i + channel] += amount;
      }
    }
    // line box inside the region (work px)
    // (OCR boxes can clip a line's first or last mark, like a closing quote)
    const mx = 2 + Math.round(0.1 * lh * ws);
    const bx0 = Math.max(0, Math.round(ln.x * ws - r.x) - mx), bx1 = Math.min(r.w, Math.round((ln.x + ln.w) * ws - r.x) + mx);
    const by0 = Math.max(0, Math.round(ln.top * ws - r.y) - 2), by1 = Math.min(r.h, Math.round(ln.bottom * ws - r.y) + 2);
    const hist = new Uint32Array(256);
    let tot = 0;
    for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) {
      hist[Math.round(lumaOf(d, (y * r.w + x) * 4))]++;
      tot++;
    }
    const thr = otsu(hist, tot) + (own ? 0.5 : 0); // (two tones alone: the darker one is whole)
    let below = 0;
    for (let i = 0; i <= thr; i++) below += hist[i];
    const darkInk = below < tot / 2;
    // ink is also read a little past the OCR box's top and bottom: OCR boxes
    // can clip a line's ascenders or descenders, and the band below ends at
    // valleys, not at the box
    const pad = Math.round(0.3 * lh * ws), ey0 = Math.max(0, by0 - pad), ey1 = Math.min(r.h, by1 + pad);
    const ink = new Uint8ClampedArray(r.w * r.h);
    for (let y = ey0; y < ey1; y++) for (let x = bx0; x < bx1; x++) {
      const l = lumaOf(d, (y * r.w + x) * 4);
      if (darkInk ? l <= thr : l > thr) ink[y * r.w + x] = 255;
    }
    // long thin horizontal runs (a rule, the underline of the line above) are
    // not glyphs: they stay out of the metrics, and only this line's own
    // underline (in its descender zone) is erased with it
    const rule = new Uint8Array(r.w * r.h), longRun = Math.round(1.5 * lh * ws);
    for (let y = ey0; y < ey1; y++) for (let x = bx0; x < bx1; ) {
      let e = x;
      while (e < bx1 && ink[y * r.w + e]) e++;
      if (e - x >= longRun) for (let k = x; k < e; k++) (rule[y * r.w + k] = 1), (ink[y * r.w + k] = 0);
      x = Math.max(e, x + 1);
    }
    // metrics from the ink
    const rows = new Float32Array(r.h), cols = new Float32Array(r.w);
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (ink[y * r.w + x]) { rows[y]++; if (y >= by0 && y < by1) cols[x]++; }
    let left = bx0, right = bx1 - 1;
    while (left < right && !cols[left]) left++;
    while (right > left && !cols[right]) right--;
    // The line's band. Under tight leading (or past a big logo line) the OCR
    // box takes in the neighbors' ink, so its rows are split into bands at
    // the valleys between dense runs (the thinnest row between them), and the
    // band whose baseline is nearest OCR's, of those holding a fair share of
    // the ink, is this line. Its valleys bound everything below; the cap top
    // is where the text body hanging together above its baseline ends, so
    // accents and dots above a gap stay out of the measurements.
    let maxRow = 0;
    for (let y = ey0; y < ey1; y++) maxRow = Math.max(maxRow, rows[y]);
    const runs = [];
    for (let y = ey0; y < ey1; y++) {
      if (rows[y] < 0.25 * maxRow) continue;
      const last = runs[runs.length - 1];
      if (last && last.end === y - 1) {
        last.end = y;
        if (rows[y] > last.peak) { last.peak = rows[y]; last.at = y; }
      } else runs.push({ start: y, end: y, peak: rows[y], at: y, from: y });
    }
    // a valley is far thinner than the ink on both sides of it (a line's own
    // ascenders over its x-height are not two lines)
    const cuts = [];
    for (let i = 1; i < runs.length; i++) {
      let v = runs[i - 1].end + 1;
      for (let k = v; k < runs[i].start; k++) if (rows[k] < rows[v]) v = k;
      const prev = runs[i - 1], next = runs[i];
      // The flat tops and feet of typewriter letters can make two strong
      // peaks inside one OCR box, with only the thin stems between them.
      const sameBody = prev.from >= by0 && next.end < by1 && next.at - prev.at <= 0.6 * lh * ws;
      if (!sameBody && rows[v] <= 0.25 * Math.min(prev.peak, next.peak)) cuts.push(v);
      else {
        next.from = prev.from;
        if (prev.peak > next.peak) { next.peak = prev.peak; next.at = prev.at; }
      }
    }
    const ocrBase = Math.round(ln.baseline * ws - r.y);
    const bands = [ey0 - 1, ...cuts, ey1].slice(0, -1).map((v, i, arr) => {
      const lo = v + 1, hi = i + 1 < arr.length ? arr[i + 1] : ey1;
      let mass = 0, top = 0, pk = lo;
      for (let y = lo; y < hi; y++) (mass += rows[y]), rows[y] > top && ((top = rows[y]), (pk = y));
      // the body: the dense run holding the heaviest row (a neighbor's
      // ascenders or descenders across the valley are a run of their own)
      let body = pk, base = pk;
      while (body > lo && rows[body - 1] >= 0.25 * maxRow) body--;
      while (base < hi - 1 && rows[base + 1] >= 0.25 * maxRow) base++;
      while (body < pk && rows[body] < 0.4 * top) body++;
      while (base > pk && rows[base] < 0.4 * top) base--;
      return { lo, hi, mass, top, body, base: base + 1 };
    });
    const heaviest = Math.max(...bands.map((bd) => bd.mass));
    const band = bands.filter((bd) => bd.mass >= 0.3 * heaviest).sort((p, q) => Math.abs(p.base - ocrBase) - Math.abs(q.base - ocrBase))[0];
    const baseline = band.base;
    // the retyped line sits where most columns' ink ends (a line full of
    // descenders and parentheses has dense rows under its baseline too); a
    // deskewed rotated line can still lean a little, so it keeps its band's
    const bots = [];
    if (!ln.angle) for (let x = left; x <= right; x++) for (let y = band.hi - 1; y >= band.lo; y--) if (ink[y * r.w + x]) { bots.push(y + 1); break; }
    bots.sort((p, q) => p - q);
    const placeBase = bots.length ? Math.max(band.body + 1, Math.min(baseline, bots[bots.length >> 1])) : baseline;
    let capTop = baseline - 1;
    while (capTop > band.lo && rows[capTop - 1] > band.top * 0.05) capTop--;
    const bandLo = band.lo, bandHi = band.hi; // first and past-last rows of the band
    // a piece of ink is wholly this line's if it stays under the line above's
    // baseline and over the line below's body (its ascenders can rise past
    // the valley; a glyph merged with a neighbor's reaches into its body)
    const up = bands[bands.indexOf(band) - 1], dn = bands[bands.indexOf(band) + 1];
    // the matcher sees this line only, not the neighbors' ascenders/descenders
    // (and, as it was tuned on, no more than OCR's box)
    const textBox = [bx0, bx1, Math.max(bandLo, by0, Math.min(by1 - 1, capTop - 2)), Math.min(bandHi, by1)];
    // (no face may stand taller than the line's ink, or OCR's box)
    let inkLo = bandLo, inkHi = bandHi - 1;
    while (inkLo < inkHi && !rows[inkLo]) inkLo++;
    while (inkHi > inkLo && !rows[inkHi]) inkHi--;
    const inkH = Math.max(inkHi + 1 - inkLo, (ln.bottom - ln.top) * ws);
    const fontSample = { left, right: right + 1, baseline, inkTop: capTop, gray: d, box: textBox, inkH, preferred };
    const match = matchScanLabel(ln, ink, r, ws, fontSample, matchScannedFont(ink, r.w, r.h, ln.text, fontSample));
    if (match) preferred = match;
    const famStyle = match ? familyStyle(match.family, match.bold, match.italic) : familyStyle('Helvetica');
    // the retyped line's pen (symbols sit on their ink's bottom), and its size
    // kept clear of the neighbors' bodies
    const pen = placeBase - (match?.liftPx || 0);
    let size = match ? match.sizePx / ws : ln.size;
    {
      const c = makeCanvas(4, 4).getContext('2d');
      c.font = cssFont(famStyle, 100);
      const m = c.measureText(ln.text.trim()), upA = (m.actualBoundingBoxAscent * size * ws) / 100, dnD = (m.actualBoundingBoxDescent * size * ws) / 100;
      let f = 1;
      if (up && upA > 0) f = Math.min(f, (pen - up.base) / upA);
      if (dn && dnD > 0) f = Math.min(f, (dn.body - pen) / dnD);
      if (f > 0 && f < 1) size *= f;
    }
    // ink color: the darkest (or lightest) 40% of ink pixels
    const vals = [];
    for (let i = 0; i < ink.length; i++) if (ink[i]) vals.push(i);
    vals.sort((a, b) => (darkInk ? 1 : -1) * (lumaOf(d, a * 4) - lumaOf(d, b * 4)));
    const core = vals.slice(0, Math.max(1, Math.round(vals.length * 0.4)));
    let cr = 0, cg = 0, cb = 0;
    for (const i of core) { cr += d[i * 4]; cg += d[i * 4 + 1]; cb += d[i * 4 + 2]; }
    let color = core.length ? hex(cr / core.length, cg / core.length, cb / core.length) : '#000000';
    // softness: the blur that makes our own text, drawn at its resolution and
    // seen through the same work-scale pipeline (grain included), measure
    // like the scan's ink
    const g = darkInk ? inkGrain(d, ink, r.w, bx0, bx1, by0, by1, color, !bits && !ra?.bilevel && lines.length === 1) : { sigma: 0, lift: 0, paper: 0 };
    if (g.tones) grain.tones = g.tones;
    grain.sigma += g.sigma / lines.length;
    grain.lift += g.lift / lines.length;
    if (bits) {
      bilevel = 0.5; // (no gray edges, no blur or grain; the threshold that gives its ink weight: likeBits)
    } else if (ra?.bilevel) {
      // a 1-bit text layer: no gray edges, no blur or grain; the threshold
      // that gives our glyphs the scan's ink weight
      bilevel = (bilevel || 0) + inkCut(ln.text.trim(), { ...famStyle, size }, rs, inkWeight(ink, r.w, bx0, bx1, by0, by1, (i) => !!ink[i]) / ws) / lines.length;
    } else {
      // the scan's own blur, measured on its own glyph shapes (not on our
      // rendering, so the font match doesn't change it)
      const paperV = [], coreV = [];
      for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) (ink[y * r.w + x] ? coreV : paperV).push(lumaOf(d, (y * r.w + x) * 4));
      const med = (v) => v.sort((a, b) => a - b)[v.length >> 1] ?? 255;
      const inkL = coreV.sort((a, b) => a - b).slice(0, Math.max(1, Math.ceil(coreV.length * 0.4))).reduce((a, b) => a + b, 0) / Math.max(1, Math.ceil(coreV.length * 0.4));
      const paperL = med(paperV), lost = (px) => Math.max(0.3, blurLoss(ln.text.trim(), { ...famStyle, size }, rs, px));
      let soft = rs ? shapeBlur(d, r.w, r.h, [[bx0, bx1, by0, by1]], paperL, inkL, g) / ws : 0, full = inkL;
      // (a blur as wide as the strokes takes their peak too: the ink is darker than the scan's darkest
      // pixels, and shapeBlur's measure stops growing with it. How steep the strokes are for their
      // darkness, beside the matched face's, says it then)
      if (soft && darkInk && lost(soft * rs) < 0.9) {
        soft = Math.min(soft, slopeBlur(d, r.w, [bx0, bx1, by0, by1], paperL, ln.text.trim(), { ...famStyle, size }, ws) / ws);
        full = paperL - (paperL - inkL) / lost(soft * rs);
      }
      softSum += soft;
      if (full < inkL) color = shade(color, full - inkL);
      if ((g.tones || (g.paper >= 12 && coreV.length >= 100)) && Math.abs(rs - ws) < 0.001) {
        const count = (level) => [coreV, paperV].reduce((n, v) => {
          const k = v.findIndex((l) => l > level);
          return n + (k < 0 ? v.length : k);
        }, 0);
        const n = parseInt(color.slice(1), 16), inkColor = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
        const text = ln.text.trim(), style = { ...famStyle, size }, contrast = paperL - inkColor, cutoff = (paperL - inkL) / 2;
        const target = count(paperL - cutoff);
        if (g.tones) grain.edge = wornEdge(text, style, rs, soft * rs, g.tones, contrast, cutoff, target);
        else {
          const limit = cutoff / Math.max(1, contrast - g.lift), dark = count(paperL - 1.4 * cutoff);
          const inset = scanInset(text, style, rs, soft * rs, limit, target, dark);
          if (inset) {
            const fit = grain.inset ||= { amount: 0, pivot: 0, gain: 1 };
            fit.amount += inset.amount / lines.length;
            fit.pivot += (limit - fit.pivot) / ++insetLines;
            fit.gain += (inset.gain - 1) / lines.length;
          }
        }
      }
    }
    // erase: dilated ink, feathered
    // only this line's ink: what's connected to its cap-to-baseline rows,
    // within its band (descenders are; neighbors touching across a valley
    // aren't), plus the marks a third of a cap height above the cap row
    // (i-dots, accents, quotes) and just under the baseline (dots of ? ;,
    // commas) whose whole piece stays near the band; rotated lines the same,
    // in their frame
    const cap = baseline - capTop;
    const upper = Math.max(bandLo, ey0, capTop - Math.round(0.35 * cap)), seedEnd = Math.min(bandHi, baseline + Math.round(0.12 * cap));
    let pageInk;
    // (rotated lines take all the ink in their rows, so no further than OCR's box)
    if (ln.angle) pageInk = inkOnPage(regImg, reg, r, ln.angle, { bx0, bx1, by0: Math.max(upper, by0), by1: Math.min(by1, Math.max(bandHi, seedEnd)), thr, darkInk, rules });
    else {
      pageInk = lineInk(ink, r.w, r.h, { above: bandLo, below: bandHi, capTop, baseline, upper, seedEnd, boxTop: ey0, boxBottom: ey1, upBase: up?.base, dnBody: dn?.body });
      const zone = baseline + Math.round(0.45 * cap);
      for (let y = baseline; y < Math.min(ey1, zone); y++) for (let x = bx0; x < bx1; x++) if (rule[y * r.w + x]) pageInk[y * r.w + x] = 255;
    }
    const fill = dilate(pageInk, reg.w, reg.h, Math.max(2, Math.round(ws * 0.6)));
    // the widened mask never covers a neighbor's ink, or its soft edge
    if (!ln.angle) {
      const theirs = new Uint8ClampedArray(ink.length);
      for (let i = 0; i < ink.length; i++) if (ink[i] && !pageInk[i]) theirs[i] = 255;
      const near = dilate(theirs, reg.w, reg.h, 1);
      for (let i = 0; i < fill.length; i++) if (near[i] && !pageInk[i]) fill[i] = 0;
    }
    halo(regImg, pageInk, fill, { thr, darkInk, reach: Math.max(3, Math.min(24, Math.ceil((9 * ws) / (rs || ws)))) });
    const filled = fillHole(regImg, fill).image;
    const under = darkInk && rules && restoreRules(filled, regImg, fill, reg, ln.angle, rules);
    const pc = makeCanvas(reg.w, reg.h);
    ctxOf(pc).putImageData(filled, 0, 0);
    patches.push({ kind: 'patch', id: uid(), x: reg.x / ws, y: reg.y / ws, w: reg.w / ws, h: reg.h / ws, canvas: pc, srcLines: [ln.id], scan: { of: null, line: outLines.length, angle: ln.angle || 0, mask: fill, w: reg.w, h: reg.h } });
    const style = { ...famStyle, size, color };
    if (match?.wordSpacingPx) style.wordSpacing = match.wordSpacingPx / ws;
    const text = match?.text || ln.text.trim(); // with the scan's runs of spaces
    const fixedLn = { ...ln, x: (r.x + left) / ws, baseline: (r.y + pen) / ws, w: (right + 1 - left) / ws };
    // nudge x so the rendered ink starts where the scanned ink started
    const mctx = makeCanvas(4, 4).getContext('2d');
    mctx.font = cssFont(style, size * 10);
    const bearing = mctx.measureText(text).actualBoundingBoxLeft / 10;
    fixedLn.x += bearing;
    // the line's words and letters in the scan (columns, then the line's own frame)
    {
      const st = match?.runs ? { ...style, ...(match.runs[0].bold != null && { weight: match.runs[0].bold ? 700 : 400 }), italic: match.runs[0].italic } : style, em = size * ws, n = text.match(/\S+/g)?.length;
      const at = !ln.angle && ln.words?.length === n && (!ln.layer || ln.external) ? ln.words.map((w) => [w.x * ws - r.x, (w.x + w.w) * ws - r.x]) : null;
      const cells = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(text) ? null : lineCells(cols, left, right, text, (t) => runWidth({ text: t, style: st }), em, at && at.every((b, k) => !k || b[0] >= at[k - 1][0]) ? at : null);
      const px = (v) => (r.x + v) / ws;
      // a streak down through a word hides part of its letters: moved, the word is drawn again
      const torn = (q) => {
        if (!under || ln.angle) return false;
        for (let x = Math.max(0, Math.floor(q.ink[0][0])); x < Math.min(reg.w, q.ink.at(-1)[1]); x++) {
          let all = 0, hid = 0;
          for (let y = bandLo; y < bandHi; y++) if (fill[y * reg.w + x]) all++, hid += under[y * reg.w + x] > 0;
          if (all > 3 && hid > all * 0.7) return true;
        }
        return false;
      };
      scanLines.push(cells && {
        angle: ln.angle || 0,
        words: cells.map((q) => ({ x0: px(q.x0), x1: px(q.x1), ch: q.ch.map(px), ink: q.ink.map((v) => v.map(px)), torn: torn(q) })),
        base: baseOf(text, cells, ink, r, { lo: bandLo, hi: bandHi, em, pen, ws }),
        ink: { canvas: inkOnly(regImg, fill, color, bits ? bits.thr : null, under), x: reg.x / ws, y: reg.y / ws, w: reg.w / ws, h: reg.h / ws, angle: ln.angle || 0 },
      });
    }
    // a line with upright and italic words keeps both
    outLines.push({ ln: fixedLn, runs: match?.runs ? match.runs.map((r) => ({ text: r.text, style: { ...style, ...(r.bold != null && { weight: r.bold ? 700 : 400 }), italic: r.italic } })) : [{ text, style }] });
  }
  return { patches, outLines, scanLines, softness: lines.length && !bilevel ? softSum / lines.length : 0, rasterScale, bilevel, bits, texture: rasterScale && !bilevel && (grain.sigma >= 0.5 || grain.lift >= 1 || grain.tones || grain.inset) ? grain : null };
}

// Is the print of some lines 1-bit (two tones, no grey between them), as its picture has it? A
// picture is drawn smoothed on the page near its own resolution, which makes greys of it that it
// doesn't have; drawn at twice its resolution each of its pixels is a block of its own. { scale (the
// picture's finer pixels per unit), grid, canvas (the page there, at twice that), x, y, w, h }, or null.
async function bitPrint(page, lines) {
  const bs = lines.map((l) => pageBox(l)), e = Math.max(...lines.map((l) => l.bottom - l.top));
  const x0 = Math.max(0, Math.min(...bs.map((b) => b.x)) - e), y0 = Math.max(0, Math.min(...bs.map((b) => b.y)) - e);
  const ra = rasterAt(page, { x: x0, y: y0, w: Math.min(page.width, Math.max(...bs.map((b) => b.x + b.w)) + e) - x0, h: Math.min(page.height, Math.max(...bs.map((b) => b.y + b.h)) + e) - y0 }), g = ra?.grid;
  if (!g || page.source.type !== 'pdf') return null;
  const scale = Math.min(Math.max(g.sx, g.sy), 4200 / Math.max(page.width, page.height)), k = 2 * scale;
  const q = snapRect(x0, y0, Math.max(...bs.map((b) => b.x + b.w)) + e - x0, Math.max(...bs.map((b) => b.y + b.h)) + e - y0, scale, Math.round(page.width * scale), Math.round(page.height * scale));
  const box = { x: q.x / scale, y: q.y / scale, w: q.w / scale, h: q.h / scale };
  if (box.w * box.h * k * k > 60e6) return null;
  const canvas = await renderRegion(page.pdfPage, { scale: k, rect: box }), ctx = ctxOf(canvas);
  ctx.save();
  ctx.translate(-box.x * k, -box.y * k);
  drawLayers(ctx, page, k);
  ctx.restore();
  const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data, hist = new Uint32Array(256), n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) hist[Math.round(lumaOf(d, i))]++;
  const thr = otsu(hist, n);
  // the middle of each side of the threshold, and what lies between the two
  const mid = (a, b) => { let all = 0, k = a; for (let v = a; v <= b; v++) all += hist[v]; for (let m = 0; k < b && (m += hist[k]) < all / 2; ) k++; return [k, all]; };
  const [dark, nd] = mid(0, thr), [light, nl] = mid(thr + 1, 255), span = light - dark;
  if (span < 80 || !nd || !nl) return null;
  let grey = 0;
  for (let v = Math.ceil(dark + 0.25 * span); v <= light - 0.25 * span; v++) grey += hist[v];
  // PDF image masks are already one bit. PDF rendering can add gray around a
  // stencil's edges and its paper can be a separate grayscale image.
  const darkCore = hist.slice(Math.max(0, dark - 5), dark + 6).reduce((a, b) => a + b, 0);
  const stencil = ra.bilevel && nd < nl && darkCore >= 0.65 * nd && grey <= 0.45 * nd;
  return stencil || grey <= 0.08 * Math.min(nd, nl) ? { scale, grid: g, canvas, k, box, thr: (dark + light) / 2, darkInk: nd < nl } : null;
}
// (the page's pixels at the work scale of 1-bit print, from that)
async function bitRegion(page, bits, reg, ws) {
  const c = makeCanvas(reg.w, reg.h), ctx = ctxOf(c), b = bits.box, r = { x: reg.x / ws, y: reg.y / ws, w: reg.w / ws, h: reg.h / ws };
  if (r.x < b.x || r.y < b.y || r.x + r.w > b.x + b.w || r.y + r.h > b.y + b.h) {
    // (past it: a rotated line's corners)
    const big = await renderRegion(page.pdfPage, { scale: ws, rect: r });
    ctx.drawImage(big, 0, 0);
    ctx.translate(-reg.x, -reg.y);
    drawLayers(ctx, page, ws);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bits.canvas, (b.x - r.x) * ws, (b.y - r.y) * ws, b.w * ws, b.h * ws);
  return c;
}
// 1-bit print redrawn: the threshold at which the matched face's strokes are as thick as the scan's,
// and how ragged its edges are there (as many steps between ink and paper for its ink). On the scan's
// own pixels.
function likeBits(obj, bits, patches, of) {
  const K = scanCoverage(obj), g = bits.grid, d = ctxOf(bits.canvas).getImageData(0, 0, bits.canvas.width, bits.canvas.height).data;
  const read = (w, h, on) => {
    let n = 0, steps = 0, turns = 0, wide = 0, first = w, last = 0;
    for (let i = 1; i < w; i++) {
      let any = 0;
      for (let j = 1; j < h; j++) {
        const v = on(i, j);
        any |= v;
        n += v;
        const left = on(i - 1, j), up = on(i, j - 1);
        steps += (v !== left) + (v !== up);
        turns += v ^ left ^ up ^ on(i - 1, j - 1);
      }
      wide += any;
      if (any) (first = Math.min(first, i)), (last = i);
    }
    return { n, wide, span: last - first + 1, steps, turns };
  };
  // the ink of the lines: each one's own (its mask: not specks round it, nor its neighbours'); with
  // `boxed` all its recognized box has
  const scanned = (boxed) => {
    const all = patches.map((l, k) => {
      const b = boxed && !of[k].angle && of[k], i0 = Math.floor((l.x - g.ox) * g.sx), j0 = Math.floor((l.y - g.oy) * g.sy), w = Math.ceil(l.w * g.sx) + 1, h = Math.ceil(l.h * g.sy) + 1, scan = new Uint8Array(w * h);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const x = g.ox + (i0 + i + 0.5) / g.sx, y = g.oy + (j0 + j + 0.5) / g.sy, p = Math.floor(((x - l.x) / l.w) * l.scan.w), q = Math.floor(((y - l.y) / l.h) * l.scan.h);
        if (b ? x < b.x || x >= b.x + b.w || y < b.top || y >= b.bottom : p < 0 || q < 0 || p >= l.scan.w || q >= l.scan.h || !l.scan.mask[q * l.scan.w + p]) continue;
        const u = Math.floor((x - bits.box.x) * bits.k), v = Math.floor((y - bits.box.y) * bits.k);
        if (u < 0 || v < 0 || u >= bits.canvas.width || v >= bits.canvas.height) continue;
        const L = lumaOf(d, (v * bits.canvas.width + u) * 4);
        scan[j * w + i] = (bits.darkInk ? L <= bits.thr : L > bits.thr) ? 1 : 0;
      }
      return read(w, h, (i, j) => scan[j * w + i]);
    });
    const n = all.reduce((v, q) => v + q.n, 0);
    const steps = all.reduce((v, q) => v + q.steps, 0), turns = all.reduce((v, q) => v + q.turns, 0);
    return { n, wide: Math.max(...all.map((q) => q.wide)), span: Math.max(...all.map((q) => q.span)), steps: steps / Math.max(1, n), turns: turns / Math.max(1, steps) };
  };
  // the drawn glyphs' cells, read once for every cut: how many are ink up to exactly each, the same for
  // the heaviest cell of each column, and how wide they are at 0.5
  const cuts = [], rags = [];
  for (let c = 0.04; c <= 0.95; c += 0.02) cuts.push(c);
  for (let r = 0; r <= 0.5; r += 0.05) rags.push(r);
  const reached = (v) => {
    let lo = 0, hi = cuts.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (v >= cuts[m]) lo = m + 1;
      else hi = m;
    }
    return lo;
  };
  const cells = new Uint32Array(cuts.length + 1), columns = new Uint32Array(cuts.length + 1), top = new Float32Array(K.w);
  for (let j = 1; j < K.h; j++) for (let i = 1; i < K.w; i++) {
    const v = K.cov[j * K.w + i];
    cells[v ? reached(v) : 0]++;
    if (v > top[i]) top[i] = v;
  }
  let first = K.w, last = 0;
  for (let i = 1; i < K.w; i++) {
    columns[reached(top[i])]++;
    if (top[i] >= 0.5) (first = Math.min(first, i)), (last = i);
  }
  // as much ink; from a face that came out another width than the line (its ink was read wrong), as
  // much for each of its columns
  let want = scanned(false);
  const fits = Math.abs((last - first + 1) / Math.max(1, want.span) - 1) < 0.1;
  if (!fits) want = scanned(true);
  if (!want.n) return { bilevel: 0.5, rag: 0 };
  let cut = 0.5, rag = 0, err = Infinity, n = (K.w - 1) * (K.h - 1), wide = K.w - 1;
  cuts.forEach((c, k) => {
    n -= cells[k];
    wide -= columns[k];
    const e = fits ? Math.abs(n - want.n) : Math.abs(n / Math.max(1, wide) - want.n / want.wide);
    if (e < err) (err = e), (cut = c);
  });
  // Count ink, edges and corners for every rag in one pass. An odd number of
  // inked cells in a 2×2 square marks a corner rather than a straight edge.
  const masks = new Uint16Array(K.cov.length), all = (1 << rags.length) - 1, inks = new Uint32Array(all + 1), steps = new Uint32Array(all + 1), turns = new Uint32Array(all + 1);
  for (let j = 0, at = 0; j < K.h; j++) for (let i = 0; i < K.w; i++, at++) {
    const v = K.cov[at];
    let m = v >= 1 ? all : 0;
    if (v > 0 && v < 1) rags.forEach((r, k) => { if (inkCell(v, K.i0 + i, K.j0 + j, cut, r)) m |= 1 << k; });
    masks[at] = m;
    if (!i || !j) continue;
    inks[m]++;
    const left = masks[at - 1], up = masks[at - K.w];
    steps[m ^ left]++;
    steps[m ^ up]++;
    turns[m ^ left ^ up ^ masks[at - K.w - 1]]++;
  }
  err = Infinity;
  rags.forEach((r, k) => {
    let n = 0, s = 0, t = 0;
    for (let m = 1; m <= all; m++) if ((m >> k) & 1) (n += inks[m]), (s += steps[m]), (t += turns[m]);
    const step = s / Math.max(1, n), turn = t / Math.max(1, s);
    const e = Math.abs(step - want.steps) + 0.6 * Math.abs(turn - want.turns);
    if (e < err) (err = e), (rag = r);
  });
  return { bilevel: cut, rag };
}
// The blur (px) at which `text` drawn in `style` is as steep for its darkness as the scan's line in a
// box is (the sum of its squared slopes over that of its squared darkness, whatever its colour; the
// paper's grain taken off both).
function slopeBlur(d, w, [x0, x1, y0, y1], paper, text, style, scale) {
  const ratio = (at, W, H, sigma) => {
    let up = 0, down = 0;
    for (let y = 1; y < H; y++) for (let x = 1; x < W; x++) {
      const v = at(x, y), p = at(x - 1, y), q = at(x, y - 1);
      if (Math.max(v, p, q) < 5 * sigma) continue;
      up += Math.max(0, (v - p) ** 2 + (v - q) ** 2 - 4 * sigma * sigma);
      down += Math.max(0, v * v - sigma * sigma);
    }
    return up / Math.max(1, down);
  };
  const L = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) L.push(Math.abs(paper - lumaOf(d, (y * w + x) * 4)));
  const sigma = 1.48 * ([...L].sort((a, b) => a - b)[Math.floor(L.length * 0.25)] || 0) * 1.5, W = x1 - x0; // (of the paper alone: under half of the box)
  const want = ratio((x, y) => Math.max(0, paper - lumaOf(d, ((y0 + y) * w + x0 + x) * 4)), W, y1 - y0, Math.min(12, sigma));
  const drawn = (b) => {
    const c = drawnText(text, style, scale, b), q = ctxOf(c).getImageData(0, 0, c.width, c.height).data;
    return ratio((x, y) => 255 - q[(y * c.width + x) * 4], c.width, c.height, 1);
  };
  let lo = 0, hi = 4;
  if (drawn(0) <= want) return 0;
  for (let k = 0; k < 8; k++) {
    const b = (lo + hi) / 2;
    if (drawn(b) > want) lo = b;
    else hi = b;
  }
  return (lo + hi) / 2;
}
// Match how much ink is darker than half contrast after applying the sampled
// tones. Thin the partially covered edges when the new outline is too heavy.
function wornEdge(text, style, scale, blur, tones, contrast, cutoff, want) {
  const canvas = drawnText(text, style, scale, blur);
  const data = ctxOf(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
  const counts = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) counts[255 - data[i]]++;
  const mass = (edge) => {
    let n = 0;
    for (let a = 1; a < counts.length; a++) {
      if (!counts[a]) continue;
      const limit = contrast - cutoff / (a / 255) ** edge;
      let j = 0;
      while (j < tones.length && tones[j] < limit) j++;
      n += counts[a] * j;
    }
    return n / tones.length;
  };
  if (mass(1) <= want * 1.05) return 1;
  let lo = 1, hi = 2.4;
  for (let i = 0; i < 6; i++) {
    const mid = (lo + hi) / 2;
    if (mass(mid) > want) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// Thin strokes can still have fully covered pixels. Estimate a subpixel
// inset by counting which pixels fall below half contrast as the edge moves.
function scanInset(text, style, scale, blur, cutoff, want, dark) {
  if (cutoff <= 0 || cutoff >= 1 || want < 1) return null;
  const c = drawnText(text, style, scale, blur), { width: w, height: h } = c;
  const data = ctxOf(c).getImageData(0, 0, w, h).data;
  const alpha = Uint8Array.from({ length: w * h }, (_, i) => 255 - data[i * 4]);
  const limit = cutoff * 255, cuts = [];
  let solid = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] < limit) continue;
    const neighbor = crossMin(alpha, i, w);
    if (neighbor >= limit) solid++;
    else cuts.push((alpha[i] - limit) / (alpha[i] - neighbor));
  }
  if (solid + cuts.length < want * 1.12 || !cuts.length) return null;
  cuts.sort((a, b) => b - a);
  const at = Math.max(0, Math.min(cuts.length - 1, want - solid));
  const amount = Math.min(0.55, cuts[at]);
  if (amount <= 0) return null;
  // Restore the dark centers after moving the edge. Pivot at the half-contrast
  // contour so doing this does not widen the stroke again.
  const inside = [];
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] < limit) continue;
    inside.push(alpha[i] + amount * (crossMin(alpha, i, w) - alpha[i]));
  }
  inside.sort((a, b) => b - a);
  const q = inside[dark - 1] ?? 255;
  const gain = Math.max(1, Math.min(3, 0.4 * limit / Math.max(1, q - limit)));
  return { amount, gain };
}

// How dark (0-1) the darkest 40% of `text`'s ink still is, drawn at `scale` with `blur` px of blur.
function blurLoss(text, style, scale, blur) {
  const c = drawnText(text, style, scale, blur), d = ctxOf(c).getImageData(0, 0, c.width, c.height).data, v = [];
  for (let i = 0; i < d.length; i += 4) if (d[i] < 128) v.push(255 - d[i]);
  if (v.length < 10) return 1;
  v.sort((a, b) => b - a);
  const n = Math.max(1, Math.round(0.4 * v.length));
  return v.slice(0, n).reduce((a, b) => a + b, 0) / n / 255;
}
const shade = (color, by) => { const n = parseInt(color.slice(1), 16); return hex(...[n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, v + by)))); };
async function rulesAround(page, ln, ws, width, height) {
  const lh = ln.bottom - ln.top;
  const frame = { x: Math.floor((ln.x - 0.55 * lh) * ws), y: Math.floor((ln.top - 0.4 * lh) * ws), w: Math.ceil((ln.w + 1.1 * lh) * ws), h: Math.ceil(1.8 * lh * ws) };
  const p = pageRect(frame.x / ws, frame.y / ws, frame.w / ws, frame.h / ws, ln.angle);
  const bounds = snapRect(p.x, p.y, p.w, p.h, ws, width, height);
  const context = await workRegion(page, bounds);
  if (!ln.angle) Object.assign(frame, bounds);
  const img = ln.angle ? deskewRegion(context, bounds, frame, ln.angle) : ctxOf(context).getImageData(0, 0, frame.w, frame.h);
  const rules = scanRules(img, { x0: Math.round(ln.x * ws - frame.x), x1: Math.round((ln.x + ln.w) * ws - frame.x), y0: Math.round(ln.top * ws - frame.y), y1: Math.round(ln.bottom * ws - frame.y) }, ws / (page.ptPerUnit || 1)); // (pixels per point)
  return rules && ((x, y) => rules(x - frame.x, y - frame.y));
}

// Put the rule back in the erase patch. Moved letters only carry the ink
// darker than the background at a crossing.
function restoreRules(filled, source, mask, reg, angle, rules) {
  const bg = new Float32Array(mask.length);
  for (let y = 0; y < reg.h; y++) for (let x = 0; x < reg.w; x++) {
    const i = y * reg.w + x;
    if (!mask[i]) continue;
    const p = deskew(reg.x + x + 0.5, reg.y + y + 0.5, angle);
    const depth = rules(p.x - 0.5, p.y - 0.5);
    if (depth < 8) continue;
    const k = i * 4;
    for (let c = 0; c < 3; c++) filled.data[k + c] = Math.max(source.data[k + c], filled.data[k + c] - depth);
    bg[i] = Math.max(0.01, lumaOf(filled.data, k));
  }
  return bg;
}
// A line's ink alone, for what an edit moves of it: its pixels with the paper taken out.
function inkOnly(img, mask, color, thr, under) {
  const { width: w, height: h, data: d } = img, c = makeCanvas(w, h), ctx = ctxOf(c), im = ctx.createImageData(w, h), o = im.data;
  const n = parseInt(color.slice(1), 16), ci = [n >> 16, (n >> 8) & 255, n & 255], hist = new Uint32Array(256);
  let all = 0, paper = 255;
  for (let i = 0; i < w * h; i++) if (!mask[i]) hist[Math.round(lumaOf(d, i * 4))]++, all++;
  for (let v = 0, m = 0; v < 256; v++) if ((m += hist[v]) >= all / 2) { paper = v; break; }
  const ink = 0.299 * ci[0] + 0.587 * ci[1] + 0.114 * ci[2], span = paper - ink;
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || Math.abs(span) < 10) continue;
    const L = lumaOf(d, i * 4), bg = under?.[i] || paper;
    if (thr != null) {
      if (span > 0 ? L > thr : L <= thr) continue;
      for (let k = 0; k < 4; k++) o[i * 4 + k] = d[i * 4 + k];
      continue;
    }
    o[i * 4] = ci[0], o[i * 4 + 1] = ci[1], o[i * 4 + 2] = ci[2];
    o[i * 4 + 3] = 255 * Math.max(0, Math.min(1, (bg - L) / (bg - ink || span)));
  }
  ctx.putImageData(im, 0, 0);
  return c;
}
// Where a line's letters stand, by what their ink says: a line through the feet of the letters that
// have none under the baseline. x -> how far (units) under the pen's baseline, or null.
const FEET = /[A-PR-Za-fhiklmnorstuvwxz0-9]/;
function baseOf(text, cells, ink, r, { lo, hi, em, pen, ws }) {
  const pts = [], words = [...text.matchAll(/\S+/g)].map((m) => m[0]);
  const seen = new Uint8Array(ink.length);
  cells.forEach((q, k) => q.ink.forEach(([a, b], i) => {
    if (!FEET.test(words[k][i])) return;
    let foot = 0, area = 2;
    // Use the main stroke in the cell. A lone dark speck below it is common
    // on photocopies even when the text itself reads cleanly.
    for (let y = lo; y < hi; y++) for (let x = a; x < b; x++) {
      const first = y * r.w + x;
      if (!ink[first] || seen[first]) continue;
      const stack = [first];
      seen[first] = 1;
      let bottom = y;
      for (let j = 0; j < stack.length; j++) {
        const v = stack[j], yy = Math.floor(v / r.w), xx = v % r.w;
        bottom = Math.max(bottom, yy);
        for (let ny = Math.max(lo, yy - 1); ny < Math.min(hi, yy + 2); ny++) for (let nx = Math.max(a, xx - 1); nx < Math.min(b, xx + 2); nx++) {
          const next = ny * r.w + nx;
          if (ink[next] && !seen[next]) { seen[next] = 1; stack.push(next); }
        }
      }
      if (stack.length > area) { area = stack.length; foot = bottom + 1; }
    }
    if (foot) pts.push([(a + b) / 2, foot]);
  }));
  if (pts.length < 5) return null;
  const P = pts.filter((_, i) => pts.length <= 80 || i % Math.ceil(pts.length / 80) === 0), slopes = [];
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) if (Math.abs(P[j][0] - P[i][0]) > 2 * em) slopes.push((P[j][1] - P[i][1]) / (P[j][0] - P[i][0]));
  const s = slopes.length > 5 ? median(slopes) : 0, a = median(P.map(([x, y]) => y - s * x));
  if (Math.abs(s) > 0.06) return null;
  return (x) => Math.max(-0.2 * em, Math.min(0.2 * em, a + s * (x * ws - r.x) - pen)) / ws;
}

// What a scan's compression left around a line's ink (a JPEG's blocks are 8 pixels: specks a
// little off the paper, the letters' shapes in them) goes with the ink: pixels within `reach` of it
// that clearly aren't this paper join the mask. Not near any other ink.
function halo(img, ink, fill, { thr, darkInk, reach }) {
  const { width: W, height: H, data: d } = img, N = W * H;
  const lum = new Uint8Array(N), theirs = new Uint8ClampedArray(N);
  for (let i = 0; i < N; i++) {
    lum[i] = Math.round(lumaOf(d, i * 4));
    if ((darkInk ? lum[i] <= thr : lum[i] > thr) && !fill[i]) theirs[i] = 255;
  }
  const near = dilate(ink, W, H, reach), away = dilate(theirs, W, H, reach), beside = dilate(theirs, W, H, 2);
  const hist = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < N; i++) if (!near[i] && !away[i]) hist[lum[i]]++, n++;
  if (n < 100) return;
  const at = (q) => { let k = 0, v = 0; while (v < 255 && (k += hist[v]) < q * n) v++; return v; };
  // (the paper: its middle, and how far nearly all of it lies from it: its grain, or 0 when clean)
  const paper = at(0.5), t = Math.max(2, 1.3 * Math.max(paper - at(0.02), at(0.98) - paper));
  if (t > 40) return; // (a photo or shading: no one paper)
  const add = new Uint8ClampedArray(N);
  for (let i = 0; i < N; i++) if (near[i] && !fill[i] && !beside[i] && Math.abs(lum[i] - paper) > t) add[i] = 255;
  const grown = dilate(add, W, H, 1);
  for (let i = 0; i < N; i++) if (grown[i] && near[i] && !beside[i]) fill[i] = 255;
}

// Vision sometimes reports a horizontal box for a tilted field, especially a
// short amount. Test the ink inside that box before accepting a tilt.
async function inkAngle(page, ln) {
  const ws = page.workScale, lh = ln.bottom - ln.top;
  if (!ln.quad || ln.w < 1.5 * lh || ln.w * ws < 18 || (ln.text.match(/[\p{L}\p{N}]/gu) || []).length < 3) return 0;
  const pad = 1 / ws;
  const reg = snapRect(ln.x - pad, ln.top - pad, ln.w + 2 * pad, lh + 2 * pad, ws, Math.round(page.width * ws), Math.round(page.height * ws));
  const region = await workRegion(page, reg);
  const d = ctxOf(region).getImageData(0, 0, reg.w, reg.h).data;
  const { w, h } = reg;
  const values = new Uint8Array(w * h), hist = new Uint32Array(256);
  for (let i = 0; i < values.length; i++) {
    values[i] = Math.round(lumaOf(d, i * 4));
    hist[values[i]]++;
  }
  const thr = otsu(hist, values.length);
  let darkCount = 0, darkSum = 0, lightSum = 0;
  for (let i = 0; i <= thr; i++) { darkCount += hist[i]; darkSum += i * hist[i]; }
  for (let i = thr + 1; i < 256; i++) lightSum += i * hist[i];
  const lightCount = values.length - darkCount, darkInk = darkCount < lightCount;
  if (Math.min(darkCount, lightCount) < 24 || lightSum / lightCount - darkSum / darkCount < 24) return 0;

  const points = [], middle = (w - 1) / 2;
  const step = Math.max(1, Math.ceil(Math.sqrt(values.length / 48000)));
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    if ((values[y * w + x] <= thr) === darkInk) points.push(x - middle, y);
  }
  if (points.length < 48) return 0;
  const rad = Math.PI / 180, limit = 10, margin = Math.ceil(middle * Math.tan(limit * rad)) + 1;
  const rows = new Float64Array(h + 2 * margin + 2);
  const concentration = (deg) => {
    const slope = Math.tan(deg * rad);
    rows.fill(0);
    for (let i = 0; i < points.length; i += 2) {
      const y = points[i + 1] - slope * points[i] + margin, row = Math.floor(y), part = y - row;
      rows[row] += 1 - part;
      rows[row + 1] += part;
    }
    let score = 0;
    for (const n of rows) score += n * n;
    return score;
  };
  const level = concentration(0);
  let best = level, angle = 0;
  const tryAngle = (a) => {
    const score = concentration(a);
    if (score > best) { best = score; angle = a; }
  };
  for (let a = -limit; a <= limit; a++) if (a) tryAngle(a);
  const coarse = angle;
  for (let d = -0.75; d <= 0.75; d += 0.25) if (d && Math.abs(coarse + d) < limit) tryAngle(coarse + d);
  const radians = angle * rad;
  // Weak projections can come from noise or from the shapes of just a few letters.
  return best >= 1.09 * level && Math.abs(angle) < limit && w * Math.abs(Math.tan(radians)) > 1.5 ? radians : 0;
}

// OCR quads of rotated text can be degrees off. The true angle is the one whose
// deskewed ink piles up in the fewest rows; the block's lines share it.
async function refineAngle(page, lines, breathe) {
  const ws = page.workScale;
  const W = Math.round(page.width * ws), H = Math.round(page.height * ws);
  const alreadyAngled = !!lines[0].angle;
  const found = [];
  for (const ln of lines) {
    await breathe();
    if (!alreadyAngled) {
      found.push(await inkAngle(page, ln));
      continue;
    }
    const lh = ln.bottom - ln.top;
    const c = reskew(ln.x + ln.w / 2, (ln.top + ln.bottom) / 2, ln.angle);
    const R = Math.hypot(ln.w, lh) / 2 + lh;
    const reg = snapRect(c.x - R, c.y - R, 2 * R, 2 * R, ws, W, H);
    const region = await workRegion(page, reg);
    const d = ctxOf(region).getImageData(0, 0, reg.w, reg.h).data;
    const hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 4) hist[Math.round(lumaOf(d, i))]++;
    const thr = otsu(hist, reg.w * reg.h);
    let below = 0;
    for (let i = 0; i <= thr; i++) below += hist[i];
    const darkInk = below < (reg.w * reg.h) / 2;
    let best = null;
    for (let da = -0.07; da <= 0.0701; da += 0.005) {
      await breathe();
      const a = ln.angle + da, cc = deskew(c.x, c.y, a);
      const f = { x: Math.floor((cc.x - ln.w / 2) * ws), y: Math.floor((cc.y - lh) * ws), w: Math.ceil(ln.w * ws), h: Math.ceil(2 * lh * ws) };
      const img = deskewRegion(region, reg, f, a).data;
      let score = 0;
      for (let y = 0; y < f.h; y++) {
        let n = 0;
        for (let x = 0; x < f.w; x++) {
          const l = lumaOf(img, (y * f.w + x) * 4);
          if (darkInk ? l <= thr : l > thr) n++;
        }
        score += n * n;
      }
      if (!best || score > best.score) best = { score, a };
    }
    found.push(best.a);
  }
  const a = median(found);
  if (!alreadyAngled && (!a || found.filter((v) => v && Math.abs(v - a) < 0.035).length <= lines.length / 2)) return lines;
  // same centers, re-framed at the refined angle
  return lines.map((ln) => {
    const lh = ln.bottom - ln.top;
    const c = reskew(ln.x + ln.w / 2, (ln.top + ln.bottom) / 2, ln.angle);
    const cc = deskew(c.x, c.y, a);
    return { ...ln, angle: a, x: cc.x - ln.w / 2, top: cc.y - lh / 2, bottom: cc.y + lh / 2, baseline: cc.y + lh * 0.3 };
  });
}

// A line's own ink in a 0/255 mask, by connected (8-way) pieces of ink:
// - a piece in its cap-to-baseline rows is ours if it stays within its band
//   [above, below) give or take a tail (descenders, ascender tips), or at
//   least under the line above's baseline (upBase) and over the line below's
//   body (dnBody); one that
//   runs on into a neighbor (tight leading makes glyphs touch) gives only its
//   part inside the band, and only if it reaches the line's body (a
//   neighbor's descender dipping into our cap rows doesn't);
// - a mark in [upper, capTop) or [baseline, seedEnd) (i-dots, accents,
//   quotes; dots of ? ;, commas) is ours if it stays within reach of the band.
// Pieces cut by the edge of the window read (past the OCR box) go on into a
// neighbor, so they aren't.
function lineInk(ink, w, h, { above, below, capTop, baseline, upper, seedEnd, boxTop, boxBottom, upBase, dnBody }) {
  const out = new Uint8ClampedArray(w * h), seen = new Uint8Array(w * h), cap = baseline - capTop;
  const tail = Math.max(2, Math.round(0.2 * cap)), reach = Math.round(0.45 * cap), core = capTop + Math.round(0.4 * cap);
  const pieceAt = (i0) => {
    const px = [i0];
    seen[i0] = 1;
    let top = h, low = 0, seed = false, body = false, mark = false;
    for (let n = 0; n < px.length; n++) {
      const i = px[n], x = i % w, y = (i - x) / w;
      top = Math.min(top, y);
      low = Math.max(low, y);
      if (y >= capTop && y < baseline) seed = true;
      if (y >= core && y < baseline) body = true;
      if ((y >= upper && y < capTop) || (y >= baseline && y < seedEnd)) mark = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy, j = yy * w + xx;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h && ink[j] && !seen[j]) (seen[j] = 1), px.push(j);
      }
    }
    return { px, top, low, seed, body, mark, cut: top <= boxTop || low >= boxBottom - 1 };
  };
  for (let y = Math.min(upper, capTop); y < Math.max(baseline, seedEnd); y++) for (let x = 0; x < w; x++) {
    const i0 = y * w + x;
    if (!ink[i0] || seen[i0]) continue;
    const p = pieceAt(i0);
    const inside = !p.cut && p.top >= Math.min(above - tail, upBase ?? h) && p.low < Math.max(below + tail, dnBody ?? 0);
    if (p.seed && inside) for (const i of p.px) out[i] = 255;
    else if (p.seed && p.body) for (const i of p.px) { const yy = (i - (i % w)) / w; if (yy >= above && yy < below) out[i] = 255; }
    else if (!p.seed && p.mark && !p.cut && p.top >= capTop - reach && p.low < below) for (const i of p.px) out[i] = 255;
  }
  // past the valley above (under the line above's baseline): dots and accents
  // with this line's ink right under them
  if (upBase != null) for (let y = Math.max(upBase, capTop - reach); y < Math.min(upper, capTop); y++) for (let x = 0; x < w; x++) {
    const i0 = y * w + x;
    if (!ink[i0] || seen[i0]) continue;
    const p = pieceAt(i0);
    if (p.cut || p.top < upBase || p.low >= capTop) continue;
    if (p.px.some((i) => { for (let k = 1; k <= reach && i + k * w < out.length; k++) if (out[i + k * w]) return true; return false; })) for (const i of p.px) out[i] = 255;
  }
  return out;
}

// Frame rect f (work px, rotated by -angle) of a page region `reg` as pixels.
function deskewRegion(region, reg, f, angle) {
  const c = makeCanvas(f.w, f.h);
  const ctx = ctxOf(c);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, f.w, f.h);
  ctx.translate(-f.x, -f.y);
  ctx.rotate(-angle);
  ctx.translate(reg.x, reg.y);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(region, 0, 0);
  return ctx.getImageData(0, 0, f.w, f.h);
}

// The ink found in a deskewed frame, as a mask over the page region.
function inkOnPage(img, reg, f, angle, { bx0, bx1, by0, by1, thr, darkInk, rules }) {
  const ink = new Uint8ClampedArray(reg.w * reg.h);
  for (let y = 0; y < reg.h; y++) for (let x = 0; x < reg.w; x++) {
    const p = deskew(reg.x + x + 0.5, reg.y + y + 0.5, angle);
    const fx = p.x - f.x, fy = p.y - f.y;
    if (fx < bx0 || fx >= bx1 || fy < by0 || fy >= by1) continue;
    const l = lumaOf(img.data, (y * reg.w + x) * 4) + (rules?.(p.x - 0.5, p.y - 0.5) || 0);
    if (darkInk ? l <= thr : l > thr) ink[y * reg.w + x] = 255;
  }
  return ink;
}

// How blurred ink is: pixels partway between paper and ink, per solid ink
// pixel (levels: median paper, darkest 40% of the ink). Grows with blur.
function blurStat(d, w, x0, x1, y0, y1) {
  const ls = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) ls.push(lumaOf(d, (y * w + x) * 4));
  const hist = new Uint32Array(256);
  for (const l of ls) hist[Math.round(l)]++;
  const thr = otsu(hist, ls.length);
  const inkV = ls.filter((l) => l <= thr).sort((a, b) => a - b), bgV = ls.filter((l) => l > thr).sort((a, b) => a - b);
  if (inkV.length < 10 || bgV.length < 10) return 0;
  const bg = bgV[bgV.length >> 1];
  const core = inkV.slice(0, Math.ceil(inkV.length * 0.4));
  const inkL = core.reduce((a, b) => a + b, 0) / core.length;
  let mid = 0, solid = 0;
  for (const l of ls) {
    const t = (bg - l) / Math.max(1, bg - inkL);
    if (t >= 0.6) solid++;
    else if (t >= 0.2) mid++;
  }
  return mid / Math.max(1, solid);
}

// Gaussian blur (px at its own scale) that makes `draw(blur)` measure like
// the scan (`target`). The stat rises with blur until strokes stop having
// solid ink (~1.5 px), so this takes its first crossing, stepping up from 0.
function matchBlur(draw, target) {
  let blur = 0;
  for (let b = 0.25, prev = draw(0); b <= 2.01 && prev < target; b += 0.25) {
    const m = draw(b);
    if (m < prev) break;
    blur = m >= target ? b - 0.25 * ((m - target) / Math.max(1e-6, m - prev)) : b;
    prev = m;
  }
  return blur;
}

// `text` in `style`, black on white, at `scale` px/unit with `blur` px of blur.
function drawnText(text, style, scale, blur) {
  const H = Math.ceil(style.size * 1.6 * scale), W = Math.min(4000, Math.ceil((measure(text, style) + style.size) * scale));
  const c = makeCanvas(Math.max(4, W), Math.max(4, H)), ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.font = cssFont(style, style.size * scale);
  ctx.fillStyle = '#000';
  if (blur) ctx.filter = `blur(${blur}px)`;
  ctx.fillText(text, style.size * 0.5 * scale, style.size * 1.15 * scale);
  return c;
}

// Ink thickness (px of ink per px of inked line length) of the pixels `isInk`
// accepts in a box.
function inkWeight(_, w, x0, x1, y0, y1, isInk) {
  let n = 0, c0 = Infinity, c1 = -1;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (isInk(y * w + x)) (n++, (c0 = Math.min(c0, x)), (c1 = Math.max(c1, x)));
  return c1 >= c0 ? n / (c1 - c0 + 1) : 0;
}

// The alpha cut (0-1) at which `text` drawn at `scale` px/unit has `target`
// units of ink thickness, like the 1-bit layer it replaces.
function inkCut(text, style, scale, target) {
  const c = drawnText(text, style, scale, 0), d = ctxOf(c).getImageData(0, 0, c.width, c.height).data;
  let best = 0.5, err = Infinity;
  for (let cut = 0.1; cut <= 0.91; cut += 0.05) {
    const v = inkWeight(d, c.width, 0, c.width, 0, c.height, (i) => 255 - d[i * 4] >= cut * 255) / scale;
    if (Math.abs(v - target) < err) (err = Math.abs(v - target)), (best = cut);
  }
  return best;
}

// Grain of the scan's ink: luma spread inside the strokes and how much lighter
// their inside is than the ink color (the darkest ink). Too-thin strokes
// (no inside pixels) only give the spread of the darkest ink.
function inkGrain(d, ink, w, x0, x1, y0, y1, color, sampleWear = false) {
  const inside = [], all = [], paper = [], body = [];
  for (let y = Math.max(1, y0); y < y1 - 1; y++) for (let x = Math.max(1, x0); x < x1 - 1; x++) {
    const i = y * w + x, l = lumaOf(d, i * 4);
    const solid = ink[i - 1] === ink[i] && ink[i + 1] === ink[i] && ink[i - w] === ink[i] && ink[i + w] === ink[i];
    if (sampleWear && ink[i - 1] && ink[i + 1] && ink[i - w] && ink[i + w]) body.push(l);
    if (!ink[i]) {
      if (solid) paper.push(l);
      continue;
    }
    all.push(l);
    if (solid) inside.push(l);
  }
  const stats = (v) => {
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    return { m, sd: Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) };
  };
  const pd = paper.length >= 30 ? Math.min(40, stats(paper).sd) : 0;
  // (a soft edge's shading is no grain: what differs along a stroke is, taken from each inside pixel
  // and its two neighbours, across or down, whichever differ less. The darkest ink of a flat stroke
  // is lighter than its middle by its grain, never more: the rest of it is the edge's shading too)
  const rough = () => {
    let n = 0, sum = 0;
    for (let y = Math.max(1, y0); y < y1 - 1; y++) for (let x = Math.max(1, x0); x < x1 - 1; x++) {
      const i = y * w + x;
      if (!ink[i] || !ink[i - 1] || !ink[i + 1] || !ink[i - w] || !ink[i + w]) continue;
      const l = (k) => lumaOf(d, k * 4), v = Math.min(Math.abs(l(i - 1) + l(i + 1) - 2 * l(i)), Math.abs(l(i - w) + l(i + w) - 2 * l(i)));
      sum += v * v;
      n++;
    }
    return n ? Math.sqrt(sum / n / 6 / 0.363) : 0;
  };
  const n = parseInt(color.slice(1), 16), cl = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  if (inside.length >= 30) {
    const s = stats(inside), sigma = Math.min(40, s.sd, rough(), pd ? 1 + 2.5 * pd : 40);
    const g = { sigma, lift: Math.max(0, Math.min(80, s.m - cl, sigma)), paper: pd };
    // Worn toner has light specks inside strokes. A Gaussian grain loses
    // that tail, so sample the measured tones for strokes broad enough to read.
    if (body.length >= Math.max(150, all.length * 0.2)) {
      body.sort((a, b) => a - b);
      const mid = body[body.length >> 1], tail = mid + Math.max(45, 0.27 * (median(paper) - mid));
      if (body.filter((v) => v >= tail).length >= Math.max(8, body.length * 0.014)) {
        g.tones = Array.from({ length: 128 }, (_, i) => Math.round(body[Math.floor((i + 0.5) * body.length / 128)] - cl));
      }
    }
    return g;
  }
  if (all.length < 10) return { sigma: 0, lift: 0, paper: pd };
  all.sort((a, b) => a - b);
  return { sigma: Math.min(40, stats(all.slice(0, Math.ceil(all.length * 0.4))).sd), lift: 0, paper: pd };
}

// The look of the scan's text around `r`: its edge blur (work px), ink and
// paper grain, and ink tone, from text-like tiles (some ink on mostly clean
// paper; form lines and halftone fills would read as blur). null where there
// are too few. The tone is the median of stroke cores (ridges of the smoothed
// ink), not edges. The blur is found on the scan's own shapes: its ink cut at
// half contrast (where a symmetric blur leaves the edges) is blurred again
// until it measures like the scan, whatever the font size or stroke width.
async function scanTiles(page, r0) {
  const ws = page.workScale, pad = 54 / page.ptPerUnit;
  const W = Math.round(page.width * ws), H = Math.round(page.height * ws);
  const r = snapRect(r0.x - pad, r0.y - pad, r0.w + 2 * pad, r0.h + 2 * pad, ws, W, H);
  if (r.w < 8 || r.h < 8) return null;
  const n = r.w * r.h, d = ctxOf(await workRegion(page, r)).getImageData(0, 0, r.w, r.h).data;
  const L = new Float32Array(n), S = new Float32Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[Math.round((L[i] = lumaOf(d, i * 4)))]++;
  const thr = otsu(hist, n), ink = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) if (L[i] <= thr) ink[i] = 255;
  for (let y = 1; y < r.h - 1; y++) for (let x = 1; x < r.w - 1; x++) {
    let v = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v += L[(y + dy) * r.w + x + dx];
    S[y * r.w + x] = v / 9;
  }
  const median = (v) => v.sort((a, b) => a - b)[v.length >> 1];
  // paper: the bright mode, whatever Otsu made of a nearly blank region
  const paper = median(Array.from(L).filter((v, i) => !ink[i]));
  const T = Math.max(16, Math.round(ws * 10)), cores = [];
  let tiles = [];
  // a straight ink run across most of the tile: a rule or a shaded band's edge, not text
  const ruled = (x, y) => {
    for (let k = 0; k < T; k++) {
      let row = 0, col = 0, mr = 0, mc = 0;
      for (let j = 0; j < T; j++) {
        row = ink[(y + k) * r.w + x + j] ? row + 1 : 0;
        col = ink[(y + j) * r.w + x + k] ? col + 1 : 0;
        mr = Math.max(mr, row);
        mc = Math.max(mc, col);
      }
      if (mr >= 0.6 * T || mc >= 0.6 * T) return true;
    }
    return false;
  };
  for (let y = 1; y + T < r.h; y += T) for (let x = 1; x + T < r.w; x += T) {
    let k = 0;
    for (let yy = y; yy < y + T; yy++) for (let xx = x; xx < x + T; xx++) if (ink[yy * r.w + xx]) k++;
    if (k < 0.04 * T * T || k > 0.35 * T * T || ruled(x, y)) continue;
    const g = inkGrain(d, ink, r.w, x, x + T, y, y + T, '#000000');
    if (g.paper >= 12) continue;
    const core = [];
    for (let yy = y; yy < y + T; yy++) for (let xx = x; xx < x + T; xx++) {
      const i = yy * r.w + xx, v = S[i];
      if (ink[i] && ((v <= S[i - 1] && v <= S[i + 1]) || (v <= S[i - r.w] && v <= S[i + r.w]))) core.push(i);
    }
    const tone = core.length ? median(core.map((i) => L[i])) : 255;
    if (tone < paper - 40) tiles.push({ x, y, g, core, tone });
  }
  // text is the darkest ink around; dotted rules and halftone are lighter
  const darkest = Math.min(...tiles.map((t) => t.tone));
  tiles = tiles.filter((t) => t.tone <= (darkest + paper) / 2);
  for (const t of tiles) cores.push(...t.core);
  if (tiles.length < 3 || cores.length < 20) return null;
  const rgb = [0, 1, 2].map((c) => median(cores.map((i) => d[i * 4 + c])));
  const color = hex(...rgb), inkL = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
  const grain = { sigma: median(tiles.map((t) => t.g.sigma)), paper: median(tiles.map((t) => t.g.paper)) };
  grain.lift = Math.max(0, median(tiles.map((t) => inkGrain(d, ink, r.w, t.x, t.x + T, t.y, t.y + T, color).lift)));
  const blur = shapeBlur(d, r.w, r.h, tiles.map((t) => [t.x, t.x + T, t.y, t.y + T]), paper, inkL, grain);
  return { blur, grain, color };
}

// Edge blur (px) of the scan's ink in `boxes` ([x0, x1, y0, y1]), found on
// its own shapes: the ink cut at half contrast (where a symmetric blur leaves
// the edges) is blurred again, with the scan's grain, until it measures like
// the scan. So it doesn't depend on which font or size anything is drawn in.
// What comes back is the blur to add to our own drawing, whose antialiasing
// already accounts for ~0.55 px of it (measured: blur under ~0.3 px changes
// nothing on a canvas, and 0.55 makes retyped text match on synthetic scans).
function shapeBlur(d, w, h, boxes, paper, inkL, grain) {
  const median = (v) => v.sort((a, b) => a - b)[v.length >> 1];
  const statOf = (dd) => median(boxes.map(([x0, x1, y0, y1]) => blurStat(dd, w, x0, x1, y0, y1)));
  const sharp = makeCanvas(w, h), sx = ctxOf(sharp), si = sx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = lumaOf(d, i * 4) <= (paper + inkL) / 2 ? inkL : paper;
    si.data[i * 4] = si.data[i * 4 + 1] = si.data[i * 4 + 2] = v;
    si.data[i * 4 + 3] = 255;
  }
  sx.putImageData(si, 0, 0);
  const total = matchBlur((b) => {
    const c = makeCanvas(w, h), cx = ctxOf(c);
    cx.fillStyle = hex(paper, paper, paper);
    cx.fillRect(0, 0, w, h);
    if (b) cx.filter = `blur(${b}px)`;
    cx.drawImage(sharp, 0, 0);
    const dd = cx.getImageData(0, 0, w, h).data;
    let seed = 777;
    const rnd = () => ((seed = Math.imul(seed, 1103515245) + 12345), ((seed >>> 8) & 0xffff) / 65536 + 1e-6);
    for (let i = 0; i < dd.length; i += 4) {
      const a = Math.max(0, Math.min(1, (paper - dd[i]) / Math.max(1, paper - inkL))), e = Math.sqrt(-2 * Math.log(rnd())) * Math.cos(6.2832 * rnd());
      dd[i] = dd[i + 1] = dd[i + 2] = dd[i] + e * ((grain.sigma || 0) * a + (grain.paper || 0) * (1 - a));
    }
    return statOf(dd);
  }, statOf(d));
  return Math.sqrt(Math.max(0, total * total - 0.55 * 0.55));
}

// Blur (units) that makes a placed bitmap `o` (a signature) look like the
// raster source around it. 0 where there is no raster source or no ink nearby.
export async function scanSoftness(page, o) {
  if (!rasterScaleAt(page, o) || !o.canvas) return 0;
  const t = await scanTiles(page, o);
  return t ? t.blur / page.workScale : 0;
}

// How new text typed at `at` on raster content should look so it isn't
// pasted on: like the nearest retyped text on the page, else measured from
// the scan around it, else from the whole page (blur, grain, ink tone; a 1-bit
// layer stays 1-bit). {} on vector content.
export async function scanLook(page, at, style) {
  const rect = { x: at.x, y: at.y - style.size, w: style.size * 4, h: style.size * 1.2 };
  const ra = rasterAt(page, rect);
  if (!ra) return {};
  const dist = (o) => Math.hypot(o.x + o.w / 2 - at.x, o.y + o.h / 2 - at.y);
  const near = page.objects.filter((o) => o.kind === 'text' && o.rasterScale).sort((a, b) => dist(a) - dist(b))[0];
  if (near) return { rasterScale: near.grid ? near.rasterScale : ra.scale, ...(near.grid && { grid: near.grid, gridAligned: near.gridAligned, rag: near.rag }), softness: near.softness || 0, texture: near.texture || null, bilevel: near.bilevel || null, color: primaryStyle(near).color };
  const t = (await scanTiles(page, rect)) || (await scanTiles(page, { x: 0, y: 0, w: page.width, h: page.height }));
  if (ra.bilevel) return { rasterScale: ra.scale, bilevel: 0.5, color: t?.color };
  if (!t) return { rasterScale: ra.scale };
  const texture = t.grain.sigma >= 0.5 || t.grain.lift >= 1 ? { sigma: t.grain.sigma, lift: t.grain.lift } : null;
  return { rasterScale: ra.scale, softness: t.blur / page.workScale, texture, color: t.color };
}

// Is this paragraph justified? Three lines or more: equal right edges; two: a shorter last
// line (either way the wrapped lines' spaces must turn out stretched, below).
async function isJustified(page, lines, vector) {
  const R = lines.map((l) => l.x + l.w), Lf = lines.map((l) => l.x);
  const looks = lines.length > 2 ? R.slice(0, -1).every((r) => Math.abs(r - R[0]) < 1) && Lf.slice(1).every((l) => Math.abs(l - Lf[1]) < 1) : lines.length === 2 && R[1] < R[0] - lines[0].size;
  // equal right edges can be a coincidence; justified text has stretched spaces (two lines of a scan
  // say nothing: the words an edit leaves alone stay where they are)
  if (!vector || !looks) return looks && lines.length > 2;
  const ratios = [];
  for (const ln of lines.slice(0, -1)) {
    let nat = 0, sp = 0;
    for (const r of ln.runs) {
      nat += textWidth(r.text, { ...(await pdfFontStyle(page, r.font, r.hs)), size: r.size });
      sp += (r.text.match(/ /g) || []).length;
    }
    if (sp) ratios.push((ln.w - nat) / sp / ln.size);
  }
  return ratios.length > 0 && median(ratios) > 0.03;
}

// Create the erase patches + the editable text object for a set of lines.
// at: the line clicked. A box is only opened as printed (w6): a line whose text the browser would
// draw more than 1 pt off its printed width (a face that can't be matched) doesn't belong in a
// bigger box; it and its paragraph go back to the box they had without the stack, and the
// clicked line's own, smaller, box opens.
export const printedTest = { off: null }; // (tests: line text -> points its drawn width is off)
export async function buildTextEdit(page, lines, at = null) {
  const made = await buildEdit(page, lines, null, at);
  if (!at || lines.length < 2 || lines[0].source !== 'vector' || !page._textModel) return made;
  const w = shownWidths(made.obj);
  const bad = lines.filter((l, i) => Math.abs(w[i] + (printedTest.off?.(l.text) || 0) - l.w) > 1);
  if (!bad.length || bad.every((l) => l.alone)) return made;
  for (const l of bad) l.alone = true;
  const m = page._textModel;
  m.blocks = groupBlocks(m.lines);
  const run = editableRun(page, at);
  return run && run.length < lines.length ? buildEdit(page, run) : made;
}
// Several boxes (arrays of the page's own lines) taken from the page together (a lift, lifttext.js): as
// buildTextEdit makes each, from one render of the page.
export async function buildTextEdits(page, runs) {
  const ws = page.workScale, all = runs.flat(), allLines = page._textModel?.lines || all, ops = splitOps(await textOpBoxes(page), allLines);
  const bs = all.map((l) => ({ b: pageBox(l), e: l.size })), x = Math.min(...bs.map(({ b, e }) => b.x - e)), y = Math.min(...bs.map(({ b, e }) => b.y - e));
  const r = snapRect(x, y, Math.max(...bs.map(({ b, e }) => b.x + b.w + e)) - x, Math.max(...bs.map(({ b, e }) => b.y + b.h + e)) - y, ws, Math.round(page.width * ws), Math.round(page.height * ws));
  const group = { rect: { x: r.x / ws, y: r.y / ws, w: r.w / ws, h: r.h / ws }, skip: blanked(opsForLines(ops, all, allLines).keys()) };
  const out = [];
  for (const run of runs) out.push(await buildEdit(page, run, group));
  for (const big of [group.bare, group.whole]) if (big) (await big).width = 0;
  return out;
}
async function buildEdit(page, lines, group = null, clicked = null) {
  const vector = lines[0].source === 'vector';
  const allLines = page._textModel?.lines || lines;
  const sourceLines = lines;
  if (!vector) lines = tilted(lines);
  // the paragraphs of the block (l.para, stackBlocks), each justified or not
  const groups = [];
  lines.forEach((l, i) => (i && (l.para ?? 0) === (lines[i - 1].para ?? 0) ? groups.at(-1).push(i) : groups.push([i])));
  const justLines = new Set();
  for (const g of groups) if (await isJustified(page, g.map((i) => lines[i]), vector)) for (const i of g) justLines.add(lines[i]);
  const edit = vector ? await vectorEdit(page, lines, allLines, justLines, group) : await rasterEdit(page, lines);
  const { outLines, softness, rasterScale = null, texture = null, bilevel = null, bits = null } = edit;
  const patches = vector || bits ? edit.patches : edit.patches.map((l) => atSourceScale(page, l));
  const block = lines[0].block;
  const align = lines.length === (block?.lines.length || 1) ? block?.align || 'left' : 'left';
  const baselines = outLines.map((o) => o.ln.baseline);
  const gaps = baselines.slice(1).map((b, i) => b - baselines[i]);
  // A false OCR line can match ink on or below the following line. Keep the
  // clicked line with its neighbours only when their fitted baselines separate.
  const i = clicked ? sourceLines.indexOf(clicked) : -1;
  if (!vector && i >= 0) {
    const overlaps = (gap, k) => gap < 0.5 * Math.min(sourceLines[k].size, sourceLines[k + 1].size);
    const start = gaps.slice(0, i).findLastIndex(overlaps) + 1;
    const end = gaps.findIndex((gap, k) => k >= i && overlaps(gap, k));
    if (start || end >= 0) return buildEdit(page, sourceLines.slice(start, end < 0 ? undefined : end + 1), group, clicked);
  }
  const size0 = outLines[0].runs[0].style.size;
  const lefts = outLines.map((o) => o.ln.x);
  const rights = outLines.map((o) => o.ln.x + o.ln.w);
  // justified paragraph: every line but the last ends at the same right edge
  const just = (i) => align === 'left' && justLines.has(lines[i]);
  const ax = align === 'right' ? Math.max(...rights) : align === 'center' ? (Math.min(...lefts) + Math.max(...rights)) / 2 : Math.min(...lefts);
  const angle = outLines[0].ln.angle || 0;
  const grid = bits?.grid;
  const fractional = (v) => Math.abs(v - Math.round(v)) > 1e-5;
  const gridAligned = grid && Math.max(grid.sx, grid.sy) <= rasterScale * 1.000001 && (fractional(grid.ox * grid.sx) || fractional(grid.oy * grid.sy));
  let obj = {
    kind: 'text',
    id: uid(),
    ax,
    y: 0,
    align,
    lineHeight: size0 * 1.2,
    lines: outLines.map((o) => ({ dx: align === 'left' ? o.ln.x - ax : 0, runs: o.runs, ...(o.tw != null ? { tw: o.tw } : {}) })),
    style: outLines[0].runs[0].style,
    softness,
    rasterScale,
    texture,
    bilevel,
    ...(grid && { grid, rag: 0 }),
    ...(gridAligned && { gridAligned: true }),
    rot: (angle * 180) / Math.PI,
    opacity: 1,
    matched: true,
  };
  // (a justified paragraph's wrapped lines stretched as the editor will show them)
  obj = rejustify(paragraphs(obj, groups.map((g) => ({ lines: g, just: just(g[0]), widths: g.map((i) => outLines[i].ln.w) }))));
  // the line spacing: the box's (a wrapped paragraph's lines, else lines that aren't a blank line
  // apart), and that of lines set otherwise as their own (lh); a blank line is space before
  Object.assign(obj, spacings(obj, gaps, groups.length > 1 || vector, size0));
  // every line at its own baseline: where the source's leading is uneven (16, 20, 16 pt), a
  // line gets the difference as its own extra space above it (w5-i r1)
  if (obj.lines.length === outLines.length) {
    const L0 = layoutText(obj).lines;
    let shift = 0;
    obj.lines = obj.lines.map((ln, i) => {
      if (!i) return ln;
      const gap = baselines[i] - baselines[0] - (L0[i].baseline - L0[0].baseline) - shift;
      if (Math.abs(gap) < 0.01) return ln;
      shift += gap;
      return { ...ln, gap };
    });
  }
  const lay = layoutText(obj);
  obj.y = baselines[0] - lay.baseOff;
  // laid out in the text's frame: turn it back and pin its anchor in place
  if (angle) obj = keepAnchor(obj, reskew(ax, baselines[0], angle));
  obj.original = JSON.stringify(obj.lines);
  obj = withBox(obj);
  if (bits) Object.assign(obj, likeBits(obj, bits, patches, lines));
  if (edit.scanLines) {
    for (const l of patches) l.scan = { ...l.scan, of: obj.id };
    // (drawn as vectors, no scan's resolution: redrawn whole)
    if (rasterScale && obj.lines.length === outLines.length) obj = withScan(obj, edit.scanLines);
  }
  return { patches, obj };
}

// { lineHeight, lines }: the box's line spacing, and each line's own (lh) where it differs: a
// wrapped paragraph's is its lines' distance (their median); a line of its own has the box's, or
// its distance from the line above when that is less, or when the next one's or the last one's is
// the same (lines set alike); anything past 1.9 em is a blank line, space before the line.
function spacings(obj, gaps, split, size0) {
  const L = obj.lines, soft = (k) => !!L[k]?.soft, near = (a, b) => Math.abs(a - b) < 0.05;
  const size = (k) => Math.max(...L[k].runs.map((r) => r.style.size || 0)) || size0;
  const blank = (k) => !soft(k - 1) && gaps[k - 1] > 1.9 * size(k);
  if (!split || L.length !== gaps.length + 1) return { lineHeight: gaps.length ? median(gaps) : size0 * 1.2 };
  const wrapped = gaps.filter((_, i) => soft(i)), close = gaps.filter((_, i) => !blank(i + 1));
  const box = close.length ? median(wrapped.length ? wrapped : close) : size0 * 1.2;
  const lh = [];
  for (let k = 0; k < L.length; ) {
    let e = k; // (the paragraph's last line)
    while (soft(e) && e + 1 < L.length) e++;
    const d = gaps[k - 1];
    let v = box;
    if (e > k) v = median(gaps.slice(k, e));
    else if (!k || blank(k)) v = k ? lh[k - 1] : L.length > 1 && !blank(1) && !soft(1) && gaps[0] < box ? gaps[0] : box;
    else if (!near(d, box)) v = d < box || (k + 1 < L.length && !soft(k + 1) && near(gaps[k], d)) || (k > 1 && !soft(k - 2) && near(gaps[k - 2], d) && near(lh[k - 1], d)) ? d : lh[k - 1];
    for (; k <= e; k++) lh[k] = near(v, box) ? box : v;
  }
  return { lineHeight: box, lines: L.map((ln, k) => (lh[k] === box ? ln : { ...ln, lh: lh[k] })) };
}

// New text typed onto an empty spot.
export function newTextObject(ux, uy, style) {
  const obj = {
    kind: 'text',
    id: uid(),
    ax: ux,
    y: uy - style.size * 0.9,
    align: 'left',
    lineHeight: style.size * 1.2,
    lines: [{ dx: 0, runs: [{ text: '', style }] }],
    style,
    softness: 0,
    rot: 0,
    opacity: 1,
  };
  obj.original = JSON.stringify(obj.lines);
  return withBox(obj);
}

// Width of runs without their trailing spaces (which hang at a wrap).
function trimmedWidth(runs) {
  let w = 0, end = 0;
  for (const r of runs) {
    const t = r.text.replace(/ +$/, '');
    if (t) end = w + runWidth({ ...r, text: t });
    w += runWidth(r);
  }
  return end;
}

// Re-solve word spacing so edited justified lines keep their original width
// (a paragraph's wrapped lines: its wrap width, the way CSS justifies them in
// the editor, trailing spaces left out): the same on every space, on top of what
// each has of its own. A line that has its stretch (`tw`: the word spacing that
// justification gave its spaces) is as printed, or as solved before, and stays so.
export function rejustify(obj) {
  const lines = obj.lines.map((ln) => {
    if (!ln.jw || ln.tw != null) return ln;
    const { runs } = ln, natural = trimmedWidth(runs);
    const spaces = (runs.map((r) => r.text).join('').replace(/ +$/, '').match(/ /g) || []).length;
    const size = runs[0]?.style.size || 10;
    const ws = spaces ? (ln.jw - natural) / spaces : 0;
    if (!spaces || ws < -0.12 * size || (!obj.wrap && ws > 1.2 * size)) return ln;
    return { ...ln, tw: ws, runs: runs.map((r) => ({ ...r, style: { ...r.style, wordSpacing: (r.style.wordSpacing || 0) + ws } })) };
  });
  return { ...obj, lines };
}

// ---------- paragraphs ----------
// Which line ends of a block are wraps (soft) and which are real ends (hard):
// a break is a wrap only if the next line's first word would not have fit at
// the end of this line within the column, the next line is no list item,
// keeps the paragraph's left edge, and this line doesn't end a sentence well
// short of the edge. Wrapped lines keep their break space (it hangs, as in
// CSS pre-wrap) and the object gets the column as its wrap width. A block
// with no wraps stays a set of fixed lines (an address, a cell).
// A block's paragraphs, each wrapped or not on its own (paragraphize, in its own column as if it
// were the whole block), put together: every paragraph starts a hard line. The object's wrap
// width is the widest line's; a paragraph whose own column is narrower, so that it would wrap
// differently there, keeps the difference as its `inset` from the right. A block whose wrapped
// paragraphs are all justified is justified; in one that mixes them the justified paragraphs'
// lines say so themselves (`just`).
// groups: [{ lines: indices, just, widths }]
export function paragraphs(obj, groups) {
  const size = obj.style.size;
  const parts = groups.map((g) => {
    const L = g.lines.map((i) => obj.lines[i]), off = obj.align === 'left' ? Math.min(...L.map((l) => l.dx || 0)) : 0;
    const p = paragraphize({ ...obj, align: g.just ? 'justify' : obj.align, lines: L.map((l, k) => ({ ...l, dx: (l.dx || 0) - off, ...(g.just && k < L.length - 1 ? { jw: g.widths[k] } : {}) })) });
    return { ...g, off, plain: L, p, wraps: !!p.wrap };
  });
  if (parts.length === 1 && !parts[0].off) return parts[0].p;
  const wrapped = parts.filter((g) => g.wraps);
  if (!wrapped.length) return { ...obj, lines: parts.flatMap((g) => g.plain) };
  const all = wrapped.every((g) => g.just), align = all ? 'justify' : obj.align;
  const extent = (l) => (l.dx || 0) + trimmedWidth(l.runs);
  const wrap = Math.max(...parts.map((g) => (g.wraps ? g.off + g.p.wrap : Math.max(...g.plain.map(extent)) + 0.1)));
  const hangs = parts.filter((g) => g.wraps && LIST_START.test(lineText(g.plain[0]))).map((g) => [g.off + g.p.lines[0].dx, g.off + g.p.lines[0].rest]);
  const lines = parts.flatMap((g) => {
    // (a list item of one line wraps, when typing makes it, as its wrapped neighbours hang)
    if (!g.wraps) return g.plain.map((l) => ({ ...l, rest: (LIST_START.test(lineText(l)) && hangs.find(([d]) => Math.abs(d - l.dx) < 0.5 * size)?.[1]) || l.dx || 0 }));
    const own = g.off + g.p.wrap, L = g.p.lines.map((l) => ({ ...l, dx: (l.dx || 0) + g.off, ...(l.rest != null ? { rest: l.rest + g.off } : {}) }));
    const inset = wrap - own > 0.05 && (g.just || L.some((l, i) => l.soft && extent(l) + firstWord(L[i + 1]) + (/[-\s]$/.test(lineText(l)) ? runWidth({ ...l.runs.at(-1), text: ' ' }) : 0) <= wrap)) ? wrap - own : 0;
    return L.map((l) => ({ ...l, ...(inset ? { inset } : {}), ...(g.just && !all ? { just: true } : {}) }));
  });
  return { ...obj, align, lines, wrap };
}
const firstWord = (ln) => {
  let w = 0; // (a line's first word, across runs)
  for (const r of ln.runs) {
    const m = r.text.match(/^\S*/)[0];
    w += runWidth({ ...r, text: m });
    if (m.length < r.text.length) break;
  }
  return w;
};

const lineText = (ln) => ln.runs.map((r) => r.text).join('');
export function paragraphize(obj) {
  let L = obj.lines;
  if (L.length < 2) return obj;
  // every line after the first starting with a capital or a digit (and the
  // text isn't all capitals): an address, a list, a form: lines stay lines
  const all = L.map(lineText).join(' ');
  const caps = (all.match(/[a-z]/g) || []).length < 0.1 * (all.match(/[A-Za-z]/g) || []).length;
  const conts = L.slice(1).map(lineText).filter((t) => t.trim());
  if (!caps && conts.length && conts.every((t) => !/^\s*[a-z]/.test(t))) return obj;
  const just = obj.align === 'justify', left = just || obj.align === 'left';
  const set = L.some((ln) => ln.tw != null); // (printed lines, their spacing read off the page)
  if (just && !set) {
    // our font next to the PDF's, from the unstretched last line: as letter
    // spacing on every line, so words wrap where they did (the rest of each
    // line's width is the justification)
    const last = L.at(-1), chars = lineText(last).trim().length;
    const bare = last.runs.map((r) => ({ ...r, style: { ...r.style, spacing: 0, wordSpacing: 0 } }));
    const size0 = last.runs[0]?.style.size || 10;
    let sp = chars >= 15 ? (trimmedWidth(last.runs) - trimmedWidth(bare)) / chars : 0;
    if (Math.abs(sp) > 0.08 * size0) sp = 0;
    L = L.map((ln) => ({ ...ln, runs: ln.runs.map((r) => ({ ...r, style: { ...r.style, spacing: sp, wordSpacing: 0 } })) }));
  }
  const plain = (r, tw) => (just ? { ...r, style: { ...r.style, wordSpacing: set ? (r.style.wordSpacing || 0) - (tw || 0) : 0 } } : r);
  const nat = L.map((ln) => trimmedWidth(ln.runs.map((r) => plain(r, ln.tw))));
  const dx = L.map((ln) => (left ? ln.dx || 0 : 0));
  const size = Math.max(...L.flatMap((ln) => ln.runs.map((r) => r.style.size || 0)));
  // the column: its widest line as drawn (justified lines are stretched to it)
  const W = Math.max(...obj.lines.map((ln, i) => dx[i] + trimmedWidth(ln.runs))) + 0.1;
  // Nothing fits after the widest line, so its "didn't fit" says nothing. A
  // line clearly narrower than the widest of the others (the last line left
  // out: a wrapped paragraph's last line is short) that didn't take the next
  // word says the block is wrapped text (or it's justified); without that,
  // only a continuing sentence (the next line starts lowercase, or this one
  // ends with a comma or hyphen) is a wrap after a full line: an address
  // block's or a list's lines stay lines.
  const Wc = Math.max(...L.slice(0, -1).map((ln, i) => dx[i] + nat[i]));
  const full = (i) => dx[i] + nat[i] > 0.97 * Wc;
  const fits = (i) => {
    const t0 = lineText(L[i]), last = L[i].runs.at(-1);
    let fw = 0; // the next line's first word, across runs
    for (const r of L[i + 1].runs) {
      const m = r.text.match(/^\S*/)[0];
      fw += runWidth(plain({ ...r, text: m }, L[i + 1].tw));
      if (m.length < r.text.length) break;
    }
    const sp = /[-\s]$/.test(t0) ? 0 : runWidth(plain({ ...last, text: ' ' }, L[i].tw));
    return dx[i] + nat[i] + sp + fw <= W;
  };
  let evidence = just;
  for (let i = 0; i + 1 < L.length && !evidence; i++) if (!full(i) && !fits(i) && lineText(L[i]).trim() && lineText(L[i + 1]).trim()) evidence = true;
  // (three lines or more that all run as far as the next one's first word lets them, one of them
  // breaking off in a sentence: wrapped text, whatever else its lines begin or end with)
  if (!evidence && L.length > 2) {
    const breaks = L.slice(1).map((_, i) => i);
    evidence = breaks.every((i) => !fits(i) && lineText(L[i]).trim() && !LIST_START.test(lineText(L[i + 1])) && (!left || !i || Math.abs(dx[i + 1] - dx[1]) < 0.75))
      && breaks.some((i) => /^\s*[a-z]/.test(lineText(L[i + 1])) && !/[.!?:;,]["'”’)\]]?\s*$/.test(lineText(L[i])));
  }
  const soft = [];
  let start = 0; // first line of the current paragraph
  for (let i = 0; i + 1 < L.length; i++) {
    const t0 = lineText(L[i]), t1 = lineText(L[i + 1]);
    let ok = !!t0.trim() && !!t1.trim() && !LIST_START.test(t1);
    // the paragraph's other lines share one left edge (the first may differ)
    // (a scan's recognized lines wander a little; printed ones don't: they would be shown moved)
    if (ok && left && i > start && Math.abs(dx[i + 1] - dx[start + 1]) > (obj.rasterScale || obj.bilevel ? 0.5 * size : 0.75)) ok = false;
    if (ok) {
      if (fits(i)) ok = false; // it would have fit: a real line end
      else if (/[.!?:;]["'”’)\]]?$/.test(t0) && dx[i] + nat[i] < 0.8 * W) ok = false;
      else if (!evidence && full(i) && !(/^[a-z]/.test(t1) || /[,-]$/.test(t0.trim()))) ok = false;
    }
    soft.push(ok);
    if (!ok) start = i + 1;
  }
  if (!soft.some(Boolean)) return obj;
  // each paragraph's wrapped lines start at `rest` (hanging or first-line indents)
  const firsts = [];
  for (let i = 0; i < L.length; i++) if (!i || !soft[i - 1]) firsts.push(i);
  const pairs = firsts.filter((s) => soft[s]).map((s) => [dx[s], dx[s + 1]]);
  const lines = L.map((ln, i) => {
    // (a justified line that is no wrap keeps the stretch it is printed with)
    const out = just && !soft[i] && !soft[i - 1] ? { ...obj.lines[i] } : { ...ln };
    if (soft[i]) {
      out.soft = true;
      const runs = [...ln.runs], r = runs.at(-1);
      // (a soft hyphen at the wrap stays, with no space after it: the word is one, the editor
      // breaks it there with a hyphen as the page did, and when the paragraph re-wraps it is
      // whole wherever it goes, no hyphen left inside a line)
      if (!/[-\s\u00ad]$/.test(lineText(ln))) runs[runs.length - 1] = { ...r, text: r.text + ' ' };
      out.runs = runs;
    }
    delete out.jw;
    if (!soft[i]) delete out.tw;
    if (just && soft[i]) out.jw = W - dx[i];
    if (left && firsts.includes(i)) out.rest = soft[i] ? dx[i + 1] : (pairs.find((p) => Math.abs(p[0] - dx[i]) < 0.5 * size)?.[1] ?? dx[i]);
    return out;
  });
  return { ...obj, lines, wrap: W };
}
