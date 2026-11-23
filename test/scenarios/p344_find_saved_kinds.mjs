// p263's matrix (Find in the session equals Find on the normal Save and on Export
// Flattened reopened, per page; highlights on their words), over more page kinds
// (post/kept-layer review r5), in three files (each under the runner's 600 s):
// p344 image files opened as documents (portrait and landscape, 72, 150 and 300 dpi),
// p346 and p347 a clean scan rotated in the app before and after Recognize Text, and on
// each text typed beside, above and between recognized words, each then undone. Phrases: every
// recognized word and pair of neighbours, and each typed word with its neighbours.
import { runKinds } from './lib_session_saved.mjs';

const TYPE = [[0, 'beside', 'today'], [0, 'above', 'urgent'], [0, 'between', 'extra']];
const KINDS = [
  { file: 'post_fresh_image.png', pages: [0], auto: true, act: [0], type: TYPE },
  { file: 'post_image_portrait_72.png', pages: [0], auto: true, type: TYPE },
  { file: 'post_image_portrait_300.png', pages: [0], auto: true, rotate: 'before' },
  { file: 'post_image_landscape_72.png', pages: [0], auto: true, rotate: 'after' },
  { file: 'post_image_landscape_300.png', pages: [0], auto: true, act: [0], type: TYPE },
];

export default async (env) => {
  const fails = await runKinds(env, KINDS, 'p344');
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p344 ok');
};
