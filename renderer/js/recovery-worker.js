// A canvas's pixels as PNG bytes, off the main thread (features/recovery.js).
self.onmessage = async (e) => {
  const { id, bmp } = e.data;
  try {
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d', { willReadFrequently: true });
    g.globalCompositeOperation = 'copy';
    g.drawImage(bmp, 0, 0);
    bmp.close();
    const bytes = await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer();
    self.postMessage({ id, bytes }, [bytes]);
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
