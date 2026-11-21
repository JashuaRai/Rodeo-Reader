// The main-process font service (main/fonts.js): names from PDFs are checked
// (length, control characters) and fallback text is bounded; a failure (here
// the helper missing) is retried after it expires instead of being cached for
// good; cached font bytes stay under their limit.
import { symlinkSync, rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const root = new URL('../..', import.meta.url).pathname;

export default async ({ launch }) => {
  const flaky = TMP + 'p140-lsfont';
  rmSync(flaky, { force: true });
  process.env.LS_FONT_HELPER = flaky;
  process.env.LS_FONT_RETRY_MS = '400';
  process.env.LS_FONT_CACHE_MB = '1';
  process.env.LS_FONT_CACHE_ENTRIES = '12';
  const t = await launch(null);
  for (const k of ['LS_FONT_HELPER', 'LS_FONT_RETRY_MS', 'LS_FONT_CACHE_MB', 'LS_FONT_CACHE_ENTRIES']) delete process.env[k];
  const call = (...a) => t.eval((a) => window.host.feat(...a).then((v) => (v && v.bytes ? { ps: v.ps, n: v.bytes.length } : v)), a);

  // 1. the helper is missing: null, and still null right away (remembered)
  assert((await call('font-face', 'Helvetica', false, false)) === null, 'a font without a helper');
  symlinkSync(root + 'bin/lsfont', flaky);
  assert((await call('font-face', 'Helvetica', false, false)) === null, 'the failure was not remembered at all');
  // ... and retried once it expires
  await new Promise((r) => setTimeout(r, 600));
  const h = await call('font-face', 'Helvetica', false, false);
  assert(h && h.ps === 'Helvetica' && h.n > 1000, 'failure never retried: ' + JSON.stringify(h));

  // 2. inputs are checked
  for (const bad of [['font-face', 'x'.repeat(5000), false, false], ['font-face', 'Hel\u0001vetica', false, false], ['font-name', ''], ['font-fallback', 'Helvetica', 'a'.repeat(5000)], ['font-face', 42, false, false]]) {
    assert((await call(...bad)) === null, 'accepted ' + JSON.stringify(bad).slice(0, 60));
  }
  const fb = await call('font-fallback', 'Helvetica', 'a中');
  assert(Array.isArray(fb) && fb.length === 2, 'fallback: ' + JSON.stringify(fb));

  // 3. cached bytes stay under the limit (1 MB here)
  for (const fam of ['Times New Roman', 'Georgia', 'Verdana', 'Arial']) assert(await call('font-face', fam, false, false), fam);
  const stats = await call('font-cache-stats');
  console.log(JSON.stringify(stats));
  assert(stats.held <= stats.limit && stats.limit === 1024 * 1024, 'font cache over its limit: ' + JSON.stringify(stats));
  // and entries stay bounded too (failed lookups and fallback lists hold no bytes)
  for (let i = 0; i < 20; i++) await call('font-fallback', 'Helvetica', String.fromCodePoint(0x4e00 + i));
  for (let i = 0; i < 10; i++) await call('font-face', 'No Such Family ' + i, false, false);
  const st2 = await call('font-cache-stats');
  console.log(JSON.stringify(st2));
  assert(st2.entries <= st2.entryLimit && st2.entryLimit === 12, 'font cache entries unbounded: ' + JSON.stringify(st2));
  assert(!t.errors().length, t.errors().join('\n'));
};
