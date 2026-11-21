"""Synthetic JPEGs for the decoder comparison (p118): gray and colour scan-like
pages and a photo-like image, baseline / progressive, 4:2:0 / 4:4:4 chroma.
python make_jpegs.py <outdir>  -> <name>.jpg and <name>.pillow.png (libjpeg decode)."""
import sys, os, numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
rng = np.random.default_rng(7)
W, H = 850, 1100  # 100 dpi letter: big enough for structure, small enough to compare fast

def font(size):
    for f in ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc']:
        if os.path.exists(f):
            return ImageFont.truetype(f, size)
    return ImageFont.load_default()

def paper(color=True):
    a = np.full((H, W, 3), 246, np.float32)
    a += rng.normal(0, 3, (H, W, 1))  # paper grain
    if color:
        a[..., 2] -= 6  # slightly warm
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))

def text_page(color):
    im = paper(color)
    d = ImageDraw.Draw(im)
    if color:
        d.rectangle([40, 30, W - 40, 110], fill=(30, 70, 150))  # letterhead band
        d.text((60, 50), 'CARE CENTER  DAILY SKILLED NOTE', fill=(255, 255, 255), font=font(30))
        d.rectangle([60, 400, 520, 430], fill=(255, 240, 90))  # highlighter
        d.ellipse([600, 820, 780, 1000], outline=(200, 30, 40), width=6)  # red stamp
        d.text((625, 890), 'REVIEWED', fill=(200, 30, 40), font=font(26))
    f = font(18)
    for i in range(30):
        d.text((60, 150 + i * 26), 'Resident tolerated therapy well, vitals stable, plan continue %d' % i, fill=(20, 20, 25), font=f)
    # handwriting-like strokes in blue ink
    pts = [(80 + k * 6, 960 + 12 * np.sin(k / 3)) for k in range(70)]
    d.line(pts, fill=(25, 40, 160) if color else (40, 40, 40), width=3)
    im = im.filter(ImageFilter.GaussianBlur(0.6))  # scanner softness
    return im if color else im.convert('L')

def photo():
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    a = np.stack([128 + 100 * np.sin(x / 90), 128 + 90 * np.cos(y / 70), 128 + 80 * np.sin((x + y) / 120)], -1)
    a += rng.normal(0, 8, a.shape)
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(im)
    d.rectangle([200, 300, 500, 600], fill=(220, 30, 30))  # hard saturated edges
    d.ellipse([450, 500, 750, 800], fill=(20, 180, 60))
    return im

imgs = {'gray_scan': text_page(False), 'color_scan': text_page(True), 'photo': photo()}
for name, im in imgs.items():
    variants = [('base', dict(progressive=False)), ('prog', dict(progressive=True))]
    for vname, kw in variants:
        subs = [None] if im.mode == 'L' else [('420', 2), ('444', 0)]
        for sub in subs:
            tag = f'{name}_{vname}' + (f'_{sub[0]}' if sub else '')
            p = os.path.join(out, tag + '.jpg')
            args = dict(quality=85, optimize=True, **kw)
            if sub:
                args['subsampling'] = sub[1]
            im.save(p, 'JPEG', **args)
            Image.open(p).convert('RGB').save(os.path.join(out, tag + '.pillow.png'))
print('\n'.join(sorted(f for f in os.listdir(out) if f.endswith('.jpg'))))
