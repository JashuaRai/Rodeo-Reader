// Installed font files for the text writer (renderer/js/textpdf.js), through
// bin/lsfont (native/font.swift, CoreText): the face macOS picks for a family
// + bold + italic, or for a PostScript / full name, as standalone sfnt bytes,
// and the system fallback font for each character of a string.
const fs = require('node:fs');
const path = require('node:path');

exports.register = (api) => {
  const cache = new Map();
  const once = (key, fn) => {
    if (!cache.has(key)) cache.set(key, fn().catch(() => null));
    return cache.get(key);
  };
  // { ps, family, bold, italic, weight, bytes } or null when nothing matches
  const fontFile = (args) => once(JSON.stringify(args), async () => {
    const dir = api.tmpDir();
    try {
      const file = path.join(dir, 'face.otf');
      const out = await api.run(api.resourcePath('lsfont'), [...args, file]);
      const info = JSON.parse(String(out));
      return { ...info, bytes: new Uint8Array(fs.readFileSync(file)) };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  api.handle('font-face', (_e, family, bold, italic) => fontFile(['face', String(family), bold ? '1' : '0', italic ? '1' : '0']));
  api.handle('font-name', (_e, name) => fontFile(['name', String(name)]));
  // PostScript name of the font macOS falls back to, per UTF-16 unit of `text`
  api.handle('font-fallback', (_e, base, text) => once(JSON.stringify(['fallback', base, text]), async () => {
    const out = await api.run(api.resourcePath('lsfont'), ['fallback', String(base), String(text)]);
    return JSON.parse(String(out));
  }));
};
