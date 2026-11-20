// OCR scoring for the p15x scenarios: OCR words against known words (synthetic
// ground truth, or a file's existing text layer), matched by box overlap.
export function lev(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length];
}
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const norm = (s) => s.normalize('NFC').replace(/[.,;:]+$/, '');

// truth: [{ text, x, y, w, h }]; got: page.ocr lines (or [{ words }]).
// Each truth word is compared with the text of the OCR words overlapping it;
// agreement = 1 - edit distance / length, summed over characters.
export function score(truth, got) {
  const words = got.flatMap((l) => l.words);
  let chars = 0, agree = 0, exact = 0;
  const centerErr = [];
  for (const t of truth) {
    const tt = norm(t.text);
    const hits = words.filter((w) => overlap(w, t) > 0.3 * Math.min(w.w * w.h, t.w * t.h));
    const s = norm(hits.sort((a, b) => a.x - b.x || a.y - b.y).map((w) => w.text).join(''));
    chars += tt.length;
    agree += Math.max(0, tt.length - lev(tt, s));
    if (s === tt) exact++;
    if (hits.length === 1) centerErr.push(Math.hypot(hits[0].x + hits[0].w / 2 - (t.x + t.w / 2), hits[0].y + hits[0].h / 2 - (t.y + t.h / 2)));
  }
  centerErr.sort((a, b) => a - b);
  return { words: truth.length, exact, chars, agree, ratio: chars ? agree / chars : 1, centerMedian: centerErr[centerErr.length >> 1] ?? null };
}
