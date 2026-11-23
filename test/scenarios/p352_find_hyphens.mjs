// Words broken at a line end (post/kept-layer review r7, older major 4; the release too):
// by a soft hyphen (pdf.js dropped it from the page's text, so `inspection` wasn't found),
// by a hyphen (`re-` / `view`), a compound at its own hyphen (`follow-` / `up`, found as
// `followup` and as `follow-up`), a hyphen before a capital (`Anglo-` / `Saxon`). Each is
// found joined and with its hyphen, on a vector page, a painted page over a scan and a
// scan (both recognized), in typed boxes on a vector and a recognized page, in the session
// and in the normal Save and Export Flattened reopened, each highlight on its two parts
// (lib_session_saved.mjs). Fails on a15503a.
import { runKinds, typeAt } from './lib_session_saved.mjs';

const PH = ['inspection', 'routine inspection', 'inspection complete', 'review', 're-view', 'review the file', 'followup', 'follow-up', 'follow-up visit', 'AngloSaxon', 'Anglo-Saxon', 'Anglo-Saxon era'];
const all = Object.fromEntries(PH.map((q) => [q, 1]));
const TYPED = ['inspection', 'inspection complete', 'AngloSaxon', 'Anglo-Saxon', 'Anglo-Saxon era'];
const typed = async (t) => {
  await typeAt(t, 0, { x: 300, y: 470 }, 'routine inspec­\ntion complete');
  await typeAt(t, 0, { x: 300, y: 540 }, 'the Anglo-\nSaxon era');
};
const KINDS = [
  { file: 'post_hyphens', pages: [0, 1, 2], phrases: PH, expect: all },
  { file: 'post_vector_page', pages: [0], ocr: false, phrases: TYPED, pre: typed, expect: Object.fromEntries(TYPED.map((q) => [q, 1])) },
  { file: 'post_fresh_clean', pages: [0], phrases: TYPED, pre: typed, expect: Object.fromEntries(TYPED.map((q) => [q, 1])) },
];

export default async (env) => {
  const fails = await runKinds(env, KINDS, 'p352');
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p352 ok');
};
