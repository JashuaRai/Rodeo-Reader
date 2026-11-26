// The search for a printed page's blanks, off the main thread (features/form.js).
import { detectFormFields } from './form-detect.js';

onmessage = ({ data: { id, pixels, width, height, pw, ph, words } }) => {
  postMessage({ id, fields: detectFormFields(new Uint8ClampedArray(pixels), width, height, pw, ph, words) });
};
