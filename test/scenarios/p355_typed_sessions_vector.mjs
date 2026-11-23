// Seeded sessions on typed boxes on a vector page (post/kept-layer review r7 hardening;
// lib_typed_sessions.mjs says what each session does and checks). LP_SEED=<seed> runs one.
import { typedSessions } from './lib_typed_sessions.mjs';

export default async (env) => {
  const fails = await typedSessions(env, { file: 'post_vector_page.pdf', ocr: false, seeds: Array.from({ length: 12 }, (_, i) => 35501 + i), tag: 'p355' });
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p355 ok');
};
