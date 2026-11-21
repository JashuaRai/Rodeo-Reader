// Two saves of the same file (through a symlink and its target, through both
// write routes) can't let the older one win: when a newer save has started
// before an older one commits, the older one fails with a clear message and
// the file holds the newer bytes. Saves one after the other both succeed.
import { symlinkSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const target = TMP + 'p145_target.pdf', link = TMP + 'p145_link.pdf';
  rmSync(link, { force: true });
  writeFileSync(target, 'original');
  symlinkSync(target, link);
  const t = await launch(null);
  const run = (steps) => t.eval(async (steps) => {
    const enc = (s) => new TextEncoder().encode(s);
    const log = [];
    const tokens = {};
    for (const [what, who, path, body] of steps) {
      try {
        if (what === 'open') tokens[who] = await window.host.feat('save-open', path);
        else if (what === 'chunk') await window.host.feat('save-chunk', tokens[who], enc(body));
        else if (what === 'close') await window.host.feat('save-close', tokens[who], true);
        else if (what === 'write') await window.host.writeFile(path, enc(body));
        log.push([who, what, 'ok']);
      } catch (e) {
        log.push([who, what, String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')]);
      }
    }
    return log;
  }, steps);

  // 1. chunked A starts, one-call B (through the link) writes and commits, A closes
  let log = await run([['open', 'A', target], ['chunk', 'A', '', 'AAAA'], ['write', 'B', link, 'BBBB'], ['close', 'A']]);
  console.log(JSON.stringify(log));
  assert(log[2][2] === 'ok', 'the newer save failed: ' + JSON.stringify(log));
  assert(/newer save/.test(log[3][2]), 'the older save did not fail clearly: ' + JSON.stringify(log));
  assert(readFileSync(target, 'latin1') === 'BBBB', 'the older save overwrote the newer');
  // 2. both chunked: A opens, B opens through the link and commits, A closes
  log = await run([['open', 'A', target], ['open', 'B', link], ['chunk', 'B', '', 'BB2'], ['close', 'B'], ['chunk', 'A', '', 'AA2'], ['close', 'A']]);
  console.log(JSON.stringify(log));
  assert(log[3][2] === 'ok' && /newer save/.test(log[5][2]), 'chunked race: ' + JSON.stringify(log));
  assert(readFileSync(target, 'latin1') === 'BB2', 'the older chunked save won');
  // 3. B opened later but A commits first: A started before B, so A loses
  log = await run([['open', 'A', target], ['open', 'B', link], ['chunk', 'A', '', 'AA3'], ['close', 'A'], ['chunk', 'B', '', 'BB3'], ['close', 'B']]);
  console.log(JSON.stringify(log));
  assert(/newer save/.test(log[3][2]) && log[5][2] === 'ok' && readFileSync(target, 'latin1') === 'BB3', 'order by start: ' + JSON.stringify(log));
  // 4. one after the other: both fine, the file is the last
  log = await run([['write', 'A', target, 'A4'], ['open', 'B', link], ['chunk', 'B', '', 'B4'], ['close', 'B'], ['write', 'C', link, 'C4']]);
  assert(log.every((l) => l[2] === 'ok') && readFileSync(target, 'latin1') === 'C4', 'sequential saves: ' + JSON.stringify(log));
  // finished saves leave no 'destroyed' listeners on the window behind
  const listeners = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.listenerCount('destroyed'));
  const before = await listeners();
  await run([['open', 'D', target], ['chunk', 'D', '', 'D5'], ['close', 'D'], ['open', 'E', target], ['chunk', 'E', '', 'E5'], ['close', 'E']]);
  assert((await listeners()) === before, `listeners grew from ${before} to ${await listeners()}`);
  // no temp files left next to the target
  const left = (await import('node:fs')).readdirSync(TMP).filter((f) => f.includes('p145_target.pdf') && f.endsWith('.lasso-tmp'));
  assert(!left.length, 'temp files left: ' + left);
  assert(!t.errors().length, t.errors().join('\n'));
};
