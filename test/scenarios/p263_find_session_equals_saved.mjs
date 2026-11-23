// Find in the session equals Find on the saved file (post/kept-layer): over a list of
// page kinds (a clean scan upright, turned 90, 180 and 270, skewed 15 and 30 degrees;
// a scan with painted labels, one drawn out of reading order; repeated image tiles; a
// kept layer in register, 10 pt above and below the print, split at accents, in two
// fonts, tightly spaced) and actions (Recognize Text, Redo, erase a word, erase part of
// a word, Undo), after each action the words Find has indexed for each page and the
// hits of each phrase are the same in the session, on the normal Save reopened and on
// Export Flattened reopened (Find in the session speaks for a normal Save; Export
// Flattened is held to it too, but for pages marked flatOpen where its rules differ).
// Each hit's highlight has its centre inside the printed word's box (lib_session_saved.mjs).
// Poppler's reading of each file is printed alongside (not asserted).
// The matrix goes on in p344 (images, pages rotated in the app, typed text) and p345
// (edits, recognition and saves while Find indexes; two documents at once).
import { runKinds } from './lib_session_saved.mjs';

const KINDS = [
  // (open: pages that still differ, reported, not failed; each is a known open finding)
  { file: 'post_rotations', pages: [0, 1, 2, 3, 4, 5], redo: false, act: [0, 1, 4], phrases: ['delivery schedule', 'schedule before', 'warehouse coordinator', 'review the delivery'] },
  { file: 'post_mixed_labels', pages: [0, 1], redo: true, act: [1], phrases: ['annual report', 'report annual', 'project status', 'silver market', 'market delivery'] },
  // (flatOpen: a page where Export Flattened differs by design, on that page and that save
  // only: a letter-spaced painted label is carried as one word, as p157 has it)
  { file: 'post_spacing', pages: [7, 8], redo: true, act: [], flatOpen: { 7: 'letter-spaced label carried whole' }, phrases: ['paid'] },
  { file: 'post_kept_offsets', pages: [0, 1, 2], redo: true, act: [1], phrases: ['silver lantern', 'silver silver', 'silver market', 'file this notice'] },
  { file: 'post_pieces', pages: [3, 5], redo: true, act: [3], phrases: ['depart', 'part'] },
  { file: 'post_tj_threshold', pages: [0, 1], redo: true, act: [1], phrases: ['silver silver', 'silver lantern'] },
  // (review r3 of 2e7f2ae)
  { file: 'post_small_skew', pages: null, redo: false, act: [0], phrases: ['schedule before', 'delivery schedule'] },
  { file: 'post_matrix_kept', pages: null, redo: true, act: [], phrases: ['keep this replacement', 'archived replacement'] },
  { file: 'post_painted_seams', pages: null, redo: true, act: [], phrases: ['silver market delivery', 'market delivery'] },
  { file: 'post_paragraph_gap', pages: null, redo: false, act: [], phrases: ['warehouse address change', 'address change'] },
];

export default async (env) => {
  const fails = await runKinds(env, KINDS, 'p263');
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p263 ok');
};
