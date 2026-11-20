// Per-checkout temp folder, so several checkouts can run tests at once without sharing files.
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname;
export const TMP = `/tmp/lp-${createHash('sha1').update(root).digest('hex').slice(0, 8)}/`;
mkdirSync(TMP, { recursive: true });
