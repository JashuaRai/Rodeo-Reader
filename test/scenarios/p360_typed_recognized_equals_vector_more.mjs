// p359 over 40 more seeded layouts (post/kept-layer review r8, invariant b).
import { typedEquality } from './p359_typed_recognized_equals_vector.mjs';

export default async (env) => {
  const fails = await typedEquality(env, Array.from({ length: 40 }, (_, i) => 36001 + i));
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p360 ok');
};
