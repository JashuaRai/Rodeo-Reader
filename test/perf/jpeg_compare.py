"""Compare JPEG decodes (p118): for every <tag>.jpg in a folder, the pdf.js
renders <tag>.webcodecs.png / <tag>.software.png (pdf.js with and without the
browser's decoder) and the app's own paths <tag>.accurate.png / <tag>.display.png
(render.js renderAccurate / renderFresh) against the references
<tag>.pillow.png (libjpeg) and <tag>.cg.png (CoreGraphics, sips).
Prints JSON: per tag and decoder, max / mean / p99.9 absolute channel difference
per reference, and where differences over 16 are (share on chroma edges, on
luma edges)."""
import sys, os, json, numpy as np
from PIL import Image

d = sys.argv[1]
def load(p):
    return np.asarray(Image.open(p).convert('RGB'), np.int16)
def edges(a):
    gx = np.abs(np.diff(a, axis=1, prepend=a[:, :1]))
    gy = np.abs(np.diff(a, axis=0, prepend=a[:1]))
    e = np.maximum(gx, gy)
    # dilate by 2 px (an 8x8 block's upsampling reaches that far)
    m = e > 0
    for _ in range(2):
        m = m | np.roll(m, 1, 0) | np.roll(m, -1, 0) | np.roll(m, 1, 1) | np.roll(m, -1, 1)
    return e, m
out = {}
for f in sorted(os.listdir(d)):
    if not f.endswith('.jpg'):
        continue
    tag = f[:-4]
    refs = {r: load(os.path.join(d, f'{tag}.{r}.png')) for r in ('pillow', 'cg') if os.path.exists(os.path.join(d, f'{tag}.{r}.png'))}
    pil = refs['pillow'].astype(np.float32)
    Y = 0.299 * pil[..., 0] + 0.587 * pil[..., 1] + 0.114 * pil[..., 2]
    Cb, Cr = pil[..., 2] - Y, pil[..., 0] - Y
    ye, _ = edges(Y)
    ce, _ = edges(np.abs(Cb) + np.abs(Cr))
    luma_edge = ye > 24
    chroma_edge = ce > 24
    for k in (luma_edge, chroma_edge):
        for _ in range(2):
            k |= np.roll(k, 1, 0) | np.roll(k, -1, 0) | np.roll(k, 1, 1) | np.roll(k, -1, 1)
    row = {'refs_pillow_vs_cg': None}
    if 'cg' in refs and refs['cg'].shape == refs['pillow'].shape:
        dd = np.abs(refs['cg'] - refs['pillow'])
        row['refs_pillow_vs_cg'] = {'max': int(dd.max()), 'mean': round(float(dd.mean()), 3)}
    for dec in ('webcodecs', 'software', 'accurate', 'display'):
        p = os.path.join(d, f'{tag}.{dec}.png')
        if not os.path.exists(p):
            continue
        a = load(p)
        r = {}
        for name, ref in refs.items():
            if ref.shape != a.shape:
                r[name] = {'shape': [list(a.shape), list(ref.shape)]}
                continue
            dd = np.abs(a - ref)
            big = dd.max(-1) > 16
            r[name] = {'max': int(dd.max()), 'mean': round(float(dd.mean()), 3), 'p999': int(np.percentile(dd, 99.9)), 'over16': int(big.sum()),
                       'over16_on_chroma_edges': round(float((big & chroma_edge).sum() / max(1, big.sum())), 3),
                       'over16_on_luma_edges': round(float((big & luma_edge).sum() / max(1, big.sum())), 3)}
        row[dec] = r
    out[tag] = row
print(json.dumps(out))
