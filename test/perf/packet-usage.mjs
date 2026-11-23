// LS_USAGE_FILE=/tmp/fixture.pdf node test/driver.mjs test/perf/packet-usage.mjs
import { copyFileSync } from 'node:fs';
import { makeEditPacket } from '../gen/make_editpacket.mjs';
import { makeScans } from '../gen/make_scans.mjs';
import { memoryNow, openDoc, procs, scrollThrough } from './usage.mjs';
import { TMP } from '../tmp.mjs';

export function cpuBetween(before, after) {
  const start = new Map(before.map(({ pid, cpu }) => [pid, cpu]));
  const cpu = {};
  for (const p of after) cpu[p.name] = (cpu[p.name] || 0) + p.cpu - (start.get(p.pid) || 0);
  cpu.app = Object.values(cpu).reduce((sum, n) => sum + n, 0);
  return Object.fromEntries(Object.entries(cpu).map(([name, n]) => [name, +n.toFixed(2)]));
}

export default async ({ launch }) => {
  const file = process.env.LS_USAGE_FILE || (process.env.LS_USAGE_SCAN
    ? await makeScans(TMP + 'scan500.pdf')
    : await makeEditPacket(TMP + 'editpacket-mixed1200.pdf'));
  const t = await launch(undefined, { dpr: 2, userData: TMP + 'packet-usage-profile' });
  const row = async (state, data = {}) => {
    const mem = await memoryNow(t);
    if (!mem.renderer || !mem.main) throw new Error('Physical footprint is unavailable');
    console.log(JSON.stringify({ state, mem, ...data }));
  };
  const quiet = () => t.win.waitForFunction(() => window.__ls.quiet() && !window.__lsEditBoxes.busy(), null, { polling: 50, timeout: 240000 });
  await openDoc(t, file);
  await t.eval(() => window.__ls.setZoom(1));
  await row('open');
  await quiet();
  const first = await procs(t);
  const stall = await scrollThrough(t);
  const scrolled = await procs(t);
  await row('scroll', { cpu: cpuBetween(first, scrolled), stall });
  await t.win.waitForTimeout(60000);
  const rested = await procs(t);
  await row('rest', { cpu: cpuBetween(scrolled, rested) });
  await t.tool('text');
  await quiet();
  await row('edit', { boxes: await t.eval(() => window.__lsEditBoxes.layers()) });
  await t.tool('move');
  for (const n of [2, 3]) {
    const copy = TMP + `usage-tab-${n}.pdf`;
    copyFileSync(file, copy);
    await openDoc(t, copy);
    await t.eval(() => window.__ls.setZoom(1));
    await quiet();
    await scrollThrough(t);
    await quiet();
    await row(`${n} tabs`);
  }
};
