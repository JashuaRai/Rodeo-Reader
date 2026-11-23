// W4-H: a Text click waiting on its font match, and a control outside the page (p299 section 22); the checks live in p299_editboxes_review4.mjs.
import run from './p299_editboxes_review4.mjs';
export default (args) => {
  process.env.P299_ONLY = '22';
  process.env.P299_STAGE = 'matching';
  return run(args);
};
