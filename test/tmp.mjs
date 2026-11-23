// Per-checkout temp folder, so several checkouts can run tests at once without sharing files.
// LP_TMP_SUFFIX (set by `run.mjs --shard`) gives parallel runs in one checkout their own folder.
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname;
export const TMP = `${process.env.LP_TMP_ROOT || '/tmp'}/lp-${createHash('sha1').update(root).digest('hex').slice(0, 8)}${process.env.LP_TMP_SUFFIX || ''}/`;
mkdirSync(TMP, { recursive: true });
