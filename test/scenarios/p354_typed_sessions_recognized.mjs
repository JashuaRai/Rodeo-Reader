// Seeded sessions on typed boxes on a recognized page (post/kept-layer review r7 hardening;
// lib_typed_sessions.mjs says what each session does and checks). LP_SEED=<seed> runs one.
import { typedSessions } from './lib_typed_sessions.mjs';

export default async (env) => {
  const fails = await typedSessions(env, { file: 'post_fresh_clean.pdf', ocr: true, seeds: Array.from({ length: 12 }, (_, i) => 35401 + i), tag: 'p354' });
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p354 ok');
};
