// Background removal for lifted/copied pieces, off the main thread.
import { removeBackgroundData } from './raster.js';

self.onmessage = (e) => {
  const { id, rgba, W, H, opts } = e.data;
  try {
    const r = removeBackgroundData(rgba, W, H, opts);
    self.postMessage({ id, ...r }, r.data ? [r.data.buffer] : []);
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
