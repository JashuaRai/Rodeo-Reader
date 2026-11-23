// Decoded pictures to the GPU, off the main thread (pdfengine.js lsToGpu): a software bitmap in,
// a GPU one with the same pixels out (or the same one back, if that can't be done). putImageData,
// not drawImage of the bitmap: that leaves each picture in the GPU's image cache (250 MB of them
// after a scroll). In tiles of one size: a GPU context keeps every transfer buffer it has needed,
// and pictures of many sizes left it 400 MB of them (tiles are taken again and again).
const TW = 1020, TH = 512; // 2 MB, a transfer buffer's own unit
self.onmessage = ({ data: { id, bitmap } }) => {
  let out = bitmap;
  try {
    const w = bitmap.width, h = bitmap.height, read = new OffscreenCanvas(w, h), g = read.getContext('2d', { willReadFrequently: true });
    g.drawImage(bitmap, 0, 0);
    const c = new OffscreenCanvas(w, h), k = c.getContext('2d');
    for (let y = 0; y < h; y += TH) for (let x = 0; x < w; x += TW) k.putImageData(g.getImageData(x, y, Math.min(TW, w - x), Math.min(TH, h - y)), x, y);
    read.width = read.height = 0;
    out = c.transferToImageBitmap();
    bitmap.close();
  } catch {
    out = bitmap;
  }
  self.postMessage({ id, bitmap: out }, [out]);
};
