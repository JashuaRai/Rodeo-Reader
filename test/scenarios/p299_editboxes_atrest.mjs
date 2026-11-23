// W4-H: the hover with the pointer at rest after each of a list of actions (p299 section 10); the checks live in p299_editboxes_review4.mjs.
import run from './p299_editboxes_review4.mjs';
export default (args) => {
  process.env.P299_ONLY = '10';
  return run(args);
};
