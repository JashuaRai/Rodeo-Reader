// Finds the blanks of a printed form (no fields of its own) in a picture of the page: the space
// above a writing line, the empty part of a table cell, a checkbox, the gap after "Label:" (`words`).
// `data` is RGBA, width x height; the page is pageWidth x pageHeight points. Returns
// [{ x, y, w, h, kind: 'text' | 'check', rule }] in points, in reading order. `rule`: it stands on
// an open line (the text sits on the line, not in the middle of a box).
export function detectFormFields(data, width, height, pageWidth, pageHeight, words = []) {
  const u = width / pageWidth; // pixels per point
  const px = (pt) => Math.max(1, Math.round(pt * u));
  const N = width * height, lum = new Uint8Array(N), hist = new Uint32Array(256);
  for (let i = 0, k = 0; i < N; i++, k += 4) hist[(lum[i] = (data[k] * 77 + data[k + 1] * 150 + data[k + 2] * 29) >> 8)]++;
  let paper = 255;
  for (let v = 254; v > 128; v--) if (hist[v] > hist[paper]) paper = v;
  const dark = paper * 0.72; // (a light gray rule counts, a shaded cell doesn't)
  const ink = new Uint8Array(N);
  for (let i = 0; i < N; i++) ink[i] = lum[i] < dark ? 1 : 0;

  // Straight strokes: runs of ink along a row, joined to the runs they touch on the next rows (a
  // scan's rule steps from row to row). step: along the stroke, side: across it.
  function strokes(along, across, step, side, minRun) {
    const list = [], gap = px(0.8);
    let open = [];
    for (let j = 0; j < across; j++) {
      const now = [];
      for (let i = 0; i < along; ) {
        if (!ink[j * side + i * step]) { i++; continue; }
        const a = i;
        let b = i;
        for (; i < along && i - b <= gap; i++) if (ink[j * side + i * step]) b = i;
        if (b - a + 1 < minRun) continue;
        const hits = open.filter((s) => s.ra <= b + 2 && s.rb >= a - 2);
        const s = hits[0] || { a, b, top: j, bottom: j, n: 0, yl: j, yr: j };
        for (const o of hits.slice(1)) { // two pieces meet
          if (o.a < s.a) s.yl = o.yl;
          if (o.b > s.b) s.yr = o.yr;
          s.a = Math.min(s.a, o.a); s.b = Math.max(s.b, o.b); s.top = Math.min(s.top, o.top); s.n += o.n;
          o.dead = true;
          const k = now.indexOf(o);
          if (k >= 0) now.splice(k, 1);
        }
        if (a <= s.a) s.yl = j;
        if (b >= s.b) s.yr = j;
        if (a < s.a || !s.n) s.a = Math.min(s.a, a);
        s.b = Math.max(s.b, b);
        s.bottom = j;
        s.n += b - a + 1;
        s.na = Math.min(s.nj === j ? s.na : a, a);
        s.nb = Math.max(s.nj === j ? s.nb : b, b);
        s.nj = j;
        if (!now.includes(s)) now.push(s);
        if (!hits.length) list.push(s);
      }
      for (const s of now) (s.ra = s.na), (s.rb = s.nb);
      open = now;
    }
    return list.filter((s) => !s.dead && s.n / (s.b - s.a + 1) <= px(4) && s.bottom - s.top <= px(3.5) + (s.b - s.a) * 0.03);
  }
  const H = strokes(width, height, 1, width, px(5)), V = strokes(height, width, width, 1, px(5));
  const isInk = (x, y) => x >= 0 && y >= 0 && x < width && y < height && ink[y * width + x];
  // ink of a region, as a share
  const share = (x0, y0, x1, y1) => {
    let n = 0, c = 0;
    for (let y = Math.max(0, y0 | 0); y <= Math.min(height - 1, y1 | 0); y++) for (let x = Math.max(0, x0 | 0); x <= Math.min(width - 1, x1 | 0); x++) (n += ink[y * width + x]), c++;
    return c ? n / c : 1;
  };
  // the lighter tone of a region (a line's or a letter's pixels in it don't count)
  const shade = (x0, y0, x1, y1) => {
    const tones = [];
    for (let y = y0 | 0; y <= y1; y += 2) for (let x = x0 | 0; x <= x1; x += 3) tones.push(lum[y * width + x]);
    return tones.length ? tones.sort((p, q) => p - q)[(tones.length * 0.7) | 0] : paper;
  };
  // an upright stroke at x (within a little) that covers y0..y1
  const at = Array.from({ length: width + 1 }, () => null); // its x -> the strokes there
  for (const s of V) for (let x = s.top; x <= s.bottom; x++) (at[x] ||= []).push(s);
  const upright = (x, y0, y1, slack = px(2)) => {
    for (let q = Math.max(0, x - slack); q <= x + slack; q++) if (at[q]?.some((s) => s.a <= y0 + px(1.5) && s.b >= y1 - px(1.5))) return true;
    return false;
  };
  // a cell's wall on a line at y: it reaches the line, and it is no bracket
  const wall = (x, y, slack = px(2)) => {
    for (let q = Math.max(0, x - slack); q <= x + slack; q++) if (at[q]?.some((s) => s.a <= y - px(7.5) && s.b >= y - px(0.8) && (s.b - s.a >= px(24) || s.bottom - s.top <= px(1)))) return true;
    return false;
  };
  const out = [];
  const overlaps = (a, b, part = 0.35) => {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 && w * h > Math.min(a.w * a.h, b.w * b.h) * part;
  };
  const add = (x0, y0, x1, y1, kind, rule = false) => {
    const f = { x: x0 / u, y: y0 / u, w: (x1 - x0) / u, h: (y1 - y0) / u, kind, rule };
    if (!out.some((o) => overlaps(o, f))) out.push(f);
  };

  // ---------- checkboxes: four straight sides, nothing inside ----------
  const sides = V.filter((s) => s.b - s.a <= px(22) && s.n / (s.b - s.a + 1) <= px(1.5)).sort((p, q) => p.top - q.top);
  for (const l of sides) for (const r of sides) {
    const w = r.top - l.bottom;
    if (w < px(4.4)) continue;
    if (w > px(20)) break;
    const y0 = Math.max(l.a, r.a), y1 = Math.min(l.b, r.b), h = y1 - y0;
    if (h < px(5.5) || Math.abs(l.a - r.a) > px(2) || Math.abs(l.b - r.b) > px(2)) continue;
    const ratio = (r.bottom - l.top) / h;
    if (ratio < 0.75 || ratio > 1.35) continue;
    const row = (y) => { // a side along y: solid but for rounded corners
      for (let d = -px(1); d <= px(1); d++) if (share(l.bottom, y + d, r.top, y + d) > 0.72) return true;
      return false;
    };
    if (!row(y0 + 1) || !row(y1 - 1)) continue;
    const m = px(1.4), beside = Math.max(px(2.2), h * 0.32);
    if (share(l.bottom + m, y0 + m + px(0.6), r.top - m, y1 - m - px(0.6)) > 0.03) continue;
    // a letter (D, O) is round, and has others right beside it
    const corner = (x, y) => share(x, y, x + 1, y + 1) > 0.7;
    const t = Math.min(l.a, r.a), b = Math.max(l.b, r.b) - 1;
    const square = corner(l.top, t) + corner(r.bottom - 1, t) + corner(l.top, b) + corner(r.bottom - 1, b);
    const bulge = (x) => share(x, y0 + h * 0.3, x, y1 - h * 0.3) > 0.5;
    const round = bulge(l.top - 1) + bulge(r.bottom + 1);
    if (round === 2 || (round && square < 3)) continue;
    if (square < 4 && (share(l.top - beside, y0, l.top - 2, y1) > 0.06 || share(r.bottom + 2, y0, r.bottom + beside, y1) > 0.06)) continue;
    add(l.top, y0, r.bottom, y1, 'check');
  }

  // ---------- writing lines and cells ----------
  const rules = H.filter((s) => s.b - s.a >= px(12));
  let left = width, right = 0;
  for (const r of rules) (left = Math.min(left, r.a)), (right = Math.max(right, r.b));
  const CAP = px(64), LOW = px(7);
  const rise = new Int32Array(width);
  const yAt = (r, x) => Math.round(r.yl + ((r.yr - r.yl) * (x - r.a)) / Math.max(1, r.b - r.a));
  for (const r of rules) {
    // how far up from the line each column stays empty
    for (let x = r.a; x <= r.b; x++) {
      let y = Math.min(yAt(r, x), r.bottom), k = 0;
      while (k < px(4) && (isInk(x, y) || isInk(x, y - 1))) (y--, k++);
      if (k >= px(4)) { rise[x] = 0; continue; }
      let n = 0;
      while (n < CAP && y - n > 0 && !ink[(y - n) * width + x]) n++;
      rise[x] = n;
    }
    // a speck on the paper is not print: a short break with next to no ink beside open columns
    for (let x = r.a + 1; x < r.b; x++) {
      if (rise[x] >= LOW) continue;
      let e = x;
      while (e < r.b && rise[e] < LOW) e++;
      const y = yAt(r, x);
      if (e - x <= px(1.3) && rise[x - 1] >= LOW && rise[e] >= LOW && share(x, y - CAP / 3, e - 1, y - px(1.5)) < 0.1) for (let q = x; q < e; q++) rise[q] = Math.min(rise[x - 1], rise[e]);
      x = e;
    }
    const mid = (r.a + r.b) / 2;
    const ends = (dir) => [r.a, r.b].filter((x) => upright(x, dir < 0 ? yAt(r, x) - px(7) : yAt(r, x) + px(1), dir < 0 ? yAt(r, x) - px(1) : yAt(r, x) + px(7))).length;
    const boxTop = ends(1) > 0 && ends(-1) === 0;
    const near = (lo, hi, fits) => rules.some((o) => o !== r && Math.abs(yAt(o, mid) - yAt(r, mid)) > lo && Math.abs(yAt(o, mid) - yAt(r, mid)) <= hi && fits(o));
    const twin = near(1, px(4.5), (o) => Math.min(o.b, r.b) - Math.max(o.a, r.a) > (r.b - r.a) * 0.6);
    const sibling = near(px(8), px(34), (o) => Math.abs(o.a - r.a) <= px(5) && Math.abs(o.b - r.b) <= px(5));
    const wide = r.b - r.a >= (right - left) * 0.93, divider = twin || (wide && !sibling);
    // its bays: from upright to upright, or the whole line
    const cuts = [r.a];
    for (let x = r.a; x <= r.b; x++) if (rise[x] >= CAP || rise[x] < LOW) {
      if (rise[x] < LOW && wall(x, yAt(r, x), 0) && x - cuts.at(-1) > px(3)) cuts.push(x);
    }
    if (r.b - cuts.at(-1) > px(3)) cuts.push(r.b);
    for (let c = 1; c < cuts.length; c++) bay(r, cuts[c - 1], cuts[c], divider, boxTop, wide);
  }
  function bay(r, from, to, divider, boxTop, wide) {
    const y = yAt(r, (from + to) / 2);
    const lSide = wall(from, yAt(r, from)), rSide = wall(to, yAt(r, to));
    const closed = lSide && rSide, open = !lSide && !rSide;
    if (open && (divider || boxTop || (wide && rise[from + px(2)] < LOW))) return;
    let first = null; // where print first stands on it
    const free = [];
    // ink standing on it taller than a line of print: it is signed
    const signed = (a, b) => {
      for (let q = y - px(2.5); q > y - px(13); q--) if (!share(a, q, b, q)) return false;
      return true;
    };
    for (let x = from; x <= to; ) {
      const empty = rise[x] >= LOW, a = x;
      while (x <= to && rise[x] >= LOW === empty) x++;
      if (empty && x - a >= px(9)) free.push([a, x - 1]);
      else if (!empty && first == null && a > from + px(3) && x - a > px(1)) first = a;
      if (!empty && a > from + px(3) && x < to - px(3) && !wall(a, y, 0) && x - a > px(3) && signed(a, x - 1)) return;
    }
    // print in the middle of an otherwise empty line: a heading, a caption, or it is filled in
    let last = to;
    while (last > from && rise[last] >= LOW) last--;
    if (first != null && free[0]?.[0] < first && (first - from > px(36) || (to - last < px(6) && free.at(-1)[1] < first))) return;
    if (open && free.length > 4) return; // (a grainy page)
    for (const [a, b] of free) {
      const w = b - a + 1, yh = yAt(r, (a + b) / 2);
      if (w < px(open ? 13 : 9)) continue;
      const alone = a - from <= px(4) && to - b <= px(4);
      if (!alone && w < (to - from) * (open ? 0.3 : 0.5)) continue;
      const hs = Array.from(rise.subarray(a, b + 1)).sort((p, q) => p - q);
      let h = hs[Math.floor(hs.length * 0.03)]; // the height most of its columns share
      if (h >= CAP && !open) while (h < yh && h < px(500) && share(a + 2, yh - h, b - 2, yh - h) < 0.01) h++;
      // letters that line up look like a rule: their stems hang under it
      if (w < px(60)) {
        let stems = 0;
        for (let x = a; x <= b; x++) {
          let n = 0;
          while (n <= px(3) && isInk(x, yAt(r, x) + n)) n++;
          if (n > px(2.6) || !(n || isInk(x, yAt(r, x) - 1) || isInk(x, yAt(r, x) + 1))) stems++;
        }
        if (stems > w * 0.16 || share(a, r.bottom + px(1.2), b, r.bottom + px(3.6)) > 0.25) continue;
      }
      if (h < px(closed ? 8 : open && w < px(40) ? 8 : 7)) continue;
      const ceiling = share(a + 1, yh - h - px(1.6), b - 1, yh - h) > 0.4;
      if (open && !ceiling && w >= px(60) && h < px(9.5)) continue; // (print stands just above the line: it is filled in)
      if (closed && w < px(16) && h < px(20) && w / h > 0.6 && w / h < 1.6 && ceiling) { add(a, yh - h, b, yh, 'check'); continue; }
      if (!open && !alone && !ceiling) continue; // the rest of a paragraph's last line
      if (h >= CAP && closed && !ceiling && w > (right - left) * 0.8) continue; // a frame round the page
      if (!open && !ceiling) { // under a label: a paragraph is no label
        let top = yh - h;
        const limit = top - px(30);
        while (top > limit && share(a, top, b, top) < 0.8) top--;
        if (top <= limit && h > px(22)) continue;
      }
      const box = closed || (ceiling && !open), top = box ? h : Math.min(h - px(1), px(14)), inset = px(0.6);
      if (shade(a + inset, yh - top + inset, b - inset, yh - inset * 2) < paper - (alone ? 14 : 4)) continue; // shaded: not for writing
      add(a + (lSide ? inset : 0), yh - top + inset, b - (rSide ? inset : 0), yh - inset, 'text', !box);
    }
  }

  // ---------- "Label:" with room after it ----------
  // `words`: the page's printed text, [{ x, y, w, h, text, box }] in points (none on a plain
  // scan). box: it is a checkbox character
  for (const t of words) {
    if (t.box) add(t.x * u, (t.y + t.h * 0.1) * u, (t.x + t.h * 0.72) * u, (t.y + t.h * 0.82) * u, 'check');
    if (!/[^)][:#]\s*$/.test(t.text) || t.text.trim().length > 32) continue;
    const before = words.some((o) => o !== t && Math.abs(o.y + o.h - t.y - t.h) < 2 && o.x < t.x && t.x - o.x - o.w < 6 && o.text.length + t.text.length > 32);
    if (before) continue;
    const x0 = (t.x + t.w + 2) * u | 0, y0 = (t.y + t.h * 0.12) * u | 0, y1 = (t.y + t.h * 0.92) * u | 0;
    let x1 = x0;
    while (x1 < Math.min(width - px(18), Math.max(right, x0 + px(60)), x0 + px(220)) && share(x1, y0, x1, y1) < 0.05) x1++;
    // (what follows is another label, a line or the margin, not this one's value)
    if (words.some((o) => Math.abs(o.x * u - x1) < px(4) && Math.abs(o.y + o.h / 2 - t.y - t.h / 2) < t.h * 0.5 && !/[:#]\s*$/.test(o.text))) continue;
    if (x1 < width && share(x1, y0, x1, y1) >= 0.05) x1 -= px(3);
    if (x1 - x0 >= px(40)) add(x0, y0 - t.h * 0.2 * u, x1, y1 + t.h * 0.2 * u, 'text');
  }
  const seen = out.slice().sort((p, q) => p.y + p.h - q.y - q.h);
  // reading order: rows by their bottoms, then left to right
  const rows = [];
  for (const f of seen) {
    const row = rows.find((g) => Math.abs(g.y - (f.y + f.h)) <= 4);
    if (row) row.list.push(f);
    else rows.push({ y: f.y + f.h, list: [f] });
  }
  return rows.flatMap((g) => g.list.sort((p, q) => p.x - q.x));
}
