// The r7 typed sessions on generated layouts (post/kept-layer review r8, invariant b): two
// to five boxes on one baseline, stacked, overlapping, wrapped or turned, style runs anywhere,
// on a recognized page (lib_typed_sessions.mjs, lib_typed_layouts.mjs). LP_SEED=<seed> runs one.
import { typedSessions } from './lib_typed_sessions.mjs';

export default async (env) => {
  const fails = await typedSessions(env, { file: 'post_fresh_clean.pdf', ocr: true, seeds: [36101, 36102, 36103, 36104, 36105, 36106, 36107, 36108, 36109, 36112, 36113, 36120], tag: 'p361', layoutMode: true });
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p361 ok');
};
