// Recognition does not move a printed word's highlight (post/kept-layer review r8, invariant
// a): generated layouts, seeded (lib_layout_invariants.mjs says what is checked).
// LP_SEED=<seed> runs one file.
import { layoutInvariant } from './lib_layout_invariants.mjs';

export default async (env) => {
  const fails = await layoutInvariant(env, { seeds: [35601, 35602], pages: 40 });
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p356 ok');
};
