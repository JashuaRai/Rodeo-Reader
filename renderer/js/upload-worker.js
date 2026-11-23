// Decoded pictures to the GPU, off the main thread (pdfengine.js lsToGpu): a software bitmap in,
// a GPU one with the same pixels out (or the same one back, if that can't be done). putImageData,
// not drawImage of the bitmap: that leaves each picture in the GPU's image cache (250 MB of them
// after a scroll).
self.onmessage = ({ data: { id, bitmap } }) => {
  let out = bitmap;
  try {
    const w = bitmap.width, h = bitmap.height, read = new OffscreenCanvas(w, h), g = read.getContext('2d', { willReadFrequently: true });
    g.drawImage(bitmap, 0, 0);
    const px = g.getImageData(0, 0, w, h);
    read.width = read.height = 0;
    const c = new OffscreenCanvas(w, h);
    c.getContext('2d').putImageData(px, 0, 0);
    out = c.transferToImageBitmap();
    bitmap.close();
  } catch {
    out = bitmap;
  }
  self.postMessage({ id, bitmap: out }, [out]);
};
