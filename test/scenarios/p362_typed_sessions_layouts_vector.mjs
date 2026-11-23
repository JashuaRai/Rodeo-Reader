// The r7 typed sessions on generated layouts (post/kept-layer review r8, invariant b): two
// to five boxes on one baseline, stacked, overlapping, wrapped or turned, style runs anywhere,
// on a vector page (lib_typed_sessions.mjs, lib_typed_layouts.mjs). LP_SEED=<seed> runs one.
import { typedSessions } from './lib_typed_sessions.mjs';

export default async (env) => {
  const fails = await typedSessions(env, { file: 'post_vector_page.pdf', ocr: false, seeds: [36201, 36202, 36203, 36204, 36205, 36206, 36207, 36208, 36209, 36211, 36212, 36216], tag: 'p362', layoutMode: true });
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p362 ok');
};
