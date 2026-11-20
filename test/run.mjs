// Runs every scenario in test/scenarios (s* and p*; not dbg_*/tut_*) and reports pass/fail.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const dir = new URL('./scenarios/', import.meta.url).pathname;
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
let failed = 0;
for (const f of readdirSync(dir).filter((f) => /^[sp]\d.*\.mjs$/.test(f)).sort()) {
  const t0 = Date.now();
  const r = spawnSync('node', [new URL('./driver.mjs', import.meta.url).pathname, dir + f], { env, encoding: 'utf8', timeout: 600000 });
  const bad = r.status !== 0 || /SCENARIO FAILED|pageerror|\[error\]/.test(r.stdout + r.stderr);
  if (bad) failed++;
  console.log(`${bad ? 'FAIL' : 'ok  '} ${f} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  if (bad) console.log((r.stdout + r.stderr).split('\n').slice(-15).join('\n'));
}
console.log(failed ? `${failed} scenario(s) failed` : 'all scenarios passed');
process.exit(failed ? 1 : 0);
