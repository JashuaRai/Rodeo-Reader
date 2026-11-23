// W4-H: every kind of drag cancelled mid-drag three ways (p299 section 18); the checks live in p299_editboxes_review4.mjs.
import run from './p299_editboxes_review4.mjs';
export default (args) => {
  process.env.P299_ONLY = '18';
  return run(args);
};
