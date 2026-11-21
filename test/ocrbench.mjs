// The speed/background test document: N dense letter pages at 300 dpi, built once per checkout.
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from './tmp.mjs';
const root = new URL('..', import.meta.url).pathname;
export function benchPdf(n = 40, skew = 0) {
  const f = `${TMP}ocr_bench_${n}${skew ? `_skew${skew}` : ''}.pdf`;
  if (!existsSync(f)) execFileSync(root + 'test/.venv/bin/python', [root + 'test/gen/make_ocr_scans.py', 'bench', f, String(n), String(skew)]);
  return f;
}
