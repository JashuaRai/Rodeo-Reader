// Installed font files for the text writer (renderer/js/textpdf.js), through
// bin/lsfont (native/font.swift, CoreText): the face macOS picks for a family
// + bold + italic, or for a PostScript / full name, as standalone sfnt bytes,
// and the system fallback font for each character of a string.
//
// Inputs come from PDF font names, so they are checked: names up to 128
// printable characters, fallback text up to 1024 UTF-16 units. Font files
// over 64 MB are refused. Results are cached up to 256 MB of font bytes and
// 512 entries (least recently used go first); a failure is remembered for 30 s only, so a
// busy or crashed helper is tried again.
const fs = require('node:fs');
const path = require('node:path');

const MAX_NAME = 128, MAX_TEXT = 1024, MAX_FILE = 64 * 1024 * 1024;
const CACHE_BYTES = (+process.env.LS_FONT_CACHE_MB || 256) * 1024 * 1024;
const RETRY_MS = +process.env.LS_FONT_RETRY_MS || 30000;
const CACHE_ENTRIES = +process.env.LS_FONT_CACHE_ENTRIES || 512; // (failures and fallback lists hold no bytes)

const okName = (s) => typeof s === 'string' && s.length > 0 && s.length <= MAX_NAME && !/[\u0000-\u001f\u007f]/.test(s);

exports.register = (api) => {
  const helper = () => process.env.LS_FONT_HELPER || api.resourcePath('lsfont');
  const cache = new Map(); // key -> { value: Promise, bytes, failedAt }
  let total = 0;
  const evict = () => {
    for (const [k, e] of cache) {
      if (total <= CACHE_BYTES && cache.size <= CACHE_ENTRIES) break;
      total -= e.bytes;
      cache.delete(k);
    }
  };
  const once = (key, fn) => {
    const hit = cache.get(key);
    if (hit && !(hit.failedAt && Date.now() - hit.failedAt > RETRY_MS)) {
      cache.delete(key); // most recently used goes last
      cache.set(key, hit);
      return hit.value;
    }
    if (hit) (total -= hit.bytes), cache.delete(key);
    const e = { bytes: 0, failedAt: 0 };
    cache.set(key, e);
    evict();
    e.value = fn().then(
      (v) => {
        if (v == null) e.failedAt = Date.now();
        e.bytes = v?.bytes?.length || 0;
        if (cache.get(key) === e) (total += e.bytes), evict();
        return v;
      },
      () => ((e.failedAt = Date.now()), null),
    );
    return e.value;
  };
  // { ps, family, bold, italic, weight, bytes } or null when nothing matches
  const fontFile = (args) => once(JSON.stringify(args), async () => {
    const dir = api.tmpDir();
    try {
      const file = path.join(dir, 'face.otf');
      const out = await api.run(helper(), [...args, file], { timeout: 30000 });
      if (fs.statSync(file).size > MAX_FILE) return null;
      const info = JSON.parse(String(out));
      return { ...info, bytes: new Uint8Array(fs.readFileSync(file)) };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  api.handle('font-face', (_e, family, bold, italic) => (okName(family) ? fontFile(['face', family, bold ? '1' : '0', italic ? '1' : '0']) : null));
  api.handle('font-name', (_e, name) => (okName(name) ? fontFile(['name', name]) : null));
  // PostScript name of the font macOS falls back to, per UTF-16 unit of `text`
  api.handle('font-fallback', (_e, base, text) => {
    if (!okName(base) || typeof text !== 'string' || !text.length || text.length > MAX_TEXT) return null;
    return once(JSON.stringify(['fallback', base, text]), async () => JSON.parse(String(await api.run(helper(), ['fallback', base, text], { timeout: 30000 }))));
  });
  // (for tests) what the cache holds
  api.handle('font-cache-stats', () => ({ entries: cache.size, held: total, limit: CACHE_BYTES, entryLimit: CACHE_ENTRIES }));
};
