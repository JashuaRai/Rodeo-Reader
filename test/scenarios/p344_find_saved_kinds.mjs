// p263's matrix (Find in the session equals Find on the normal Save and on Export
// Flattened reopened, per page; highlights on their words), over more page kinds
// (post/kept-layer review r5), in three files (each under the runner's 600 s):
// p344 image files opened as documents (portrait and landscape, 72, 150 and 300 dpi),
// p346 and p347 a clean scan rotated in the app before and after Recognize Text, and on
// each text typed beside, above and between recognized words, each then undone. p344 also
// has painted text whose glyphs pdf.js reads as other characters: ligatures (fi, fl, ffi),
// small caps of two sizes, a soft hyphen at a line end, accents composed and decomposed, a
// letter-spaced capital heading (post_painted_forms), and review r6's heading with a
// ligature on a two-column scan. Phrases: every
// recognized word and pair of neighbours, and each typed word with its neighbours.
import { runKinds } from './lib_session_saved.mjs';

const TYPE = [[0, 'beside', 'today'], [0, 'above', 'urgent'], [0, 'between', 'extra']];
const GLYPHS = ['office', 'fice', 'file', 'floor', 'office file floor', 'report', 'summary', 'report summary', 'inspection', 'routine inspection', 'inspection complete', 'cafe', 'café', 'resume', 'résumé', 'cafe resume', 'annual', 'report', 'annual report', 'shipping schedule'];
const KINDS = [
  { file: 'post_fresh_image.png', pages: [0], auto: true, act: [0], type: TYPE },
  { file: 'post_image_portrait_72.png', pages: [0], auto: true, type: TYPE },
  { file: 'post_image_portrait_300.png', pages: [0], auto: true, rotate: 'before' },
  { file: 'post_image_landscape_72.png', pages: [0], auto: true, rotate: 'after' },
  { file: 'post_image_landscape_300.png', pages: [0], auto: true, act: [0], type: TYPE },
  // (review r6: painted text pdf.js reads as other characters than its glyphs, on a
  // recognized page and on a vector page; no hit may fall back to its item's share or whole)
  { file: 'post_painted_forms', pages: [0, 1, 2, 3], noFallback: true, act: [0], flatOpen: { 2: 'letter-spaced label carried whole', 3: 'letter-spaced label carried whole' }, phrases: GLYPHS },
  { file: 'post_two_column_table', pages: [0], redo: true, noFallback: true, phrases: ['office', 'Office of Emergency', 'fice', 'Management', 'Shipping schedule review'] },
];

export default async (env) => {
  const fails = await runKinds(env, KINDS, 'p344');
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p344 ok');
};
