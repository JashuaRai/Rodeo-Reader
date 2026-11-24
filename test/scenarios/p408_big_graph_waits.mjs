// A packet of many small objects (links, 160 a page): reading the file for its fonts (a first edit) and
// writing it (Save) are work, not waiting. Each pause they take is a timer of 4 ms at least; at one
// per 100 objects read and 50 written a 400,000-object packet waited 17 s for a click's editor.
import { makePacket } from '../gen/make_packet.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const t = await launch(await makePacket(TMP + 'p408-200.pdf', 200, { objects: 160 }));
  await t.idle(1000);
  const r = await t.eval(async (out) => {
    const a = window.__ls, { loadShared } = await import('./js/pdfsource.js'), { sourceBytes } = await import('./js/pdfengine.js');
    const bytes = await sourceBytes(a.doc.sources[0]), real = window.setTimeout;
    let pauses = 0;
    window.setTimeout = (f, ms, ...x) => (ms || pauses++, real(f, ms, ...x));
    const timed = async (f) => {
      pauses = 0;
      const t0 = performance.now();
      const value = await f();
      return { value, pauses, ms: Math.round(performance.now() - t0) };
    };
    const read = await timed(() => loadShared(bytes)), objects = read.value.context.enumerateIndirectObjects().length;
    const write = await timed(() => a.writeDoc(out, {}).catch((e) => String(e)));
    window.setTimeout = real;
    return { objects, read: [read.pauses, read.ms], write: [write.pauses, write.ms, typeof write.value === 'string' ? write.value : ''] };
  }, TMP + 'p408-out.pdf');
  console.log('p408', JSON.stringify(r));
  await t.close();
  if (r.objects < 60000) throw new Error('the fixture is too small: ' + r.objects);
  if (r.read[0] > r.objects / 1000) throw new Error(`reading ${r.objects} objects paused ${r.read[0]} times`);
  if (r.write[0] > r.objects / 150) throw new Error(`a Save of ${r.objects} objects paused ${r.write[0]} times`);
};
