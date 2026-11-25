import { fileURLToPath } from 'node:url';
// Runs every scenario in test/scenarios (s* and p*; not dbg_*/tut_*) and reports pass/fail.
// node test/run.mjs [--shard i/n] [name-substring ...]
//   --shard i/n   run every n-th scenario starting at the i-th (1-based), with its own
//                 temp/profile folder (LP_TMP_SUFFIX), so n shards can run side by side.
//   names         only scenarios whose file name contains one of them;
//                 !name leaves out those whose name contains it (heavy corpus
//                 probes, to run alone).
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const dir = fileURLToPath(new URL('./scenarios/', import.meta.url));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const args = process.argv.slice(2);
let shard = null;
const si = args.indexOf('--shard');
if (si >= 0) {
  const m = /^(\d+)\/(\d+)$/.exec(args.splice(si, 2)[1] || '');
  const [i, n] = m ? [+m[1], +m[2]] : [0, 0];
  if (!(n >= 1 && i >= 1 && i <= n)) {
    console.error('--shard i/n: two whole numbers with 1 <= i <= n');
    process.exit(2);
  }
  shard = { i, n };
  env.LP_TMP_SUFFIX = `-s${i}`;
}
let files = readdirSync(dir).filter((f) => /^[sp]\d.*\.mjs$/.test(f)).sort();
const want = args.filter((a) => !a.startsWith('!')), skip = args.filter((a) => a.startsWith('!')).map((a) => a.slice(1));
if (want.length) files = files.filter((f) => want.some((a) => f.includes(a)));
if (skip.length) files = files.filter((f) => !skip.some((a) => f.includes(a)));
if (shard) files = files.filter((_, k) => k % shard.n === shard.i - 1);
if (!files.length) {
  console.error('no scenario matches ' + JSON.stringify(process.argv.slice(2)));
  process.exit(2);
}
let failed = 0;
for (const f of files) {
  const t0 = Date.now();
  const r = spawnSync('node', [fileURLToPath(new URL('./driver.mjs', import.meta.url)), dir + f], { env, encoding: 'utf8', timeout: 1800000 });
  const bad = r.status !== 0 || /SCENARIO FAILED|pageerror|\[error\]/.test(r.stdout + r.stderr);
  if (bad) failed++;
  console.log(`${bad ? 'FAIL' : 'ok  '} ${f} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  if (bad) console.log((r.stdout + r.stderr).split('\n').slice(-15).join('\n'));
}
console.log(failed ? `${failed} scenario(s) failed` : `all ${files.length} scenarios passed`);
process.exit(failed ? 1 : 0);
