"""Generate raster fixtures: photo_sign.jpg, screenshot.png, signature_photo.jpg,
signature_clean.png, poster.png. Usage: make_images.py OUT_DIR"""
import sys, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = sys.argv[1]
rng = np.random.default_rng(42)  # deterministic output
SUP = "/System/Library/Fonts/Supplemental"


def font(path, size, index=0):
    return ImageFont.truetype(path, size, index=index)


def vgrad(w, h, top, bottom):
    t = np.linspace(0, 1, h)[:, None, None]
    return (np.array(top) * (1 - t) + np.array(bottom) * t) * np.ones((1, w, 1))


def to_img(a):
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def noise(img, sigma):
    a = np.asarray(img).astype(float)
    a += rng.normal(0, sigma, a.shape[:2])[..., None]
    return to_img(a)


# ---------------------------------------------------------------- photo with sign
def photo_sign():
    w, h = 2400, 1600
    sky = vgrad(w, h, (70, 120, 190), (205, 222, 236))
    img = to_img(sky)
    # soft clouds
    cl = Image.new("L", (w, h), 0); d = ImageDraw.Draw(cl)
    for _ in range(26):
        x, y = rng.integers(0, w), rng.integers(0, 800)
        rx, ry = rng.integers(120, 380), rng.integers(40, 110)
        d.ellipse((x - rx, y - ry, x + rx, y + ry), fill=int(rng.integers(90, 200)))
    cl = cl.filter(ImageFilter.GaussianBlur(60))
    img = Image.composite(Image.new("RGB", (w, h), (248, 248, 250)), img, cl)
    # distant blurred tree line + ground
    d = ImageDraw.Draw(img)
    for _ in range(70):
        x = rng.integers(-100, w); r = rng.integers(60, 160)
        g = tuple(int(v) for v in rng.integers([40, 80, 40], [70, 120, 70]))
        d.ellipse((x - r, 1030 - r, x + r, 1030 + r), fill=g)
    img = img.filter(ImageFilter.GaussianBlur(6))
    ground = to_img(vgrad(w, 520, (96, 112, 70), (130, 118, 92)))
    img.paste(ground, (0, 1080))
    # storefront wall on the right
    d = ImageDraw.Draw(img)
    d.rectangle((1500, 380, 2400, 1180), fill=(178, 92, 70))
    for yy in range(380, 1180, 34):  # brick courses
        d.line((1500, yy, 2400, yy), fill=(150, 78, 60), width=3)
    d.rectangle((1640, 640, 2260, 1180), fill=(58, 64, 72))  # window
    d.rectangle((1660, 660, 2240, 1160), fill=(92, 112, 128))
    d.rectangle((1500, 440, 2400, 560), fill=(30, 52, 40))   # awning band
    d.text((1950, 500), "MAPLE STREET BAKERY", font=font(f"{SUP}/Arial Bold.ttf", 64),
           fill=(240, 226, 190), anchor="mm")
    # sign on post
    d.rectangle((760, 900, 790, 1380), fill=(70, 60, 52))
    d.rounded_rectangle((420, 560, 1130, 920), radius=26, fill=(250, 250, 244), outline=(30, 30, 30), width=10)
    d.rounded_rectangle((452, 592, 1098, 888), radius=16, fill=(176, 26, 32))
    d.text((775, 690), "OPEN", font=font(f"{SUP}/Arial Bold.ttf", 140), fill="white", anchor="mm")
    d.text((775, 815), "9AM - 5PM", font=font(f"{SUP}/Arial Bold.ttf", 96), fill="white", anchor="mm")
    d.text((775, 1000), "Mon - Sat", font=font(f"{SUP}/Arial.ttf", 48), fill=(250, 250, 250), anchor="mm")
    # slight lens softness, vignette, sensor noise
    img = img.filter(ImageFilter.GaussianBlur(1.2))
    yy, xx = np.mgrid[0:h, 0:w]
    v = 1 - 0.28 * (((xx - w / 2) / (w / 2)) ** 2 + ((yy - h / 2) / (h / 2)) ** 2) / 2
    img = to_img(np.asarray(img) * v[..., None])
    img = noise(img, 4)
    img.save(os.path.join(OUT, "photo_sign.jpg"), quality=90)


# ---------------------------------------------------------------- app screenshot
def screenshot():
    w, h = 1400, 900
    sf = "/System/Library/Fonts/SFNS.ttf"
    f13, f15, f20 = font(sf, 13), font(sf, 15), font(sf, 22)
    img = Image.new("RGB", (w, h), (246, 246, 248)); d = ImageDraw.Draw(img)
    d.rectangle((0, 0, w, 52), fill=(232, 232, 236))
    for i, col in enumerate([(255, 95, 87), (254, 188, 46), (40, 200, 64)]):
        d.ellipse((18 + i * 22, 19, 32 + i * 22, 33), fill=col)
    d.text((w / 2, 26), "Invoices — Brightline Facility Services", font=f15, fill=(40, 40, 40), anchor="mm")
    # sidebar
    d.rectangle((0, 52, 240, h), fill=(236, 238, 242))
    for i, label in enumerate(["Dashboard", "Invoices", "Customers", "Payments", "Reports", "Settings"]):
        y = 80 + i * 40
        if label == "Invoices":
            d.rounded_rectangle((12, y - 10, 228, y + 22), 8, fill=(0, 122, 255))
        d.text((32, y), label, font=f15, fill="white" if label == "Invoices" else (50, 50, 55))
    # toolbar buttons
    d.text((268, 76), "Invoices", font=f20, fill=(20, 20, 24))
    for x, label, prim in [(1020, "Export CSV", False), (1150, "New Invoice", True)]:
        d.rounded_rectangle((x, 70, x + 120, 102), 8, fill=(0, 122, 255) if prim else "white",
                            outline=None if prim else (200, 200, 206))
        d.text((x + 60, 86), label, font=f13, fill="white" if prim else (30, 30, 30), anchor="mm")
    d.rounded_rectangle((268, 116, 700, 146), 8, fill="white", outline=(210, 210, 215))
    d.text((282, 123), "Search invoices", font=f13, fill=(150, 150, 155))
    # table panel
    d.rounded_rectangle((268, 164, 1372, 860), 10, fill="white", outline=(222, 222, 228))
    heads = [("Invoice #", 290), ("Customer", 440), ("Date", 760), ("Status", 920), ("Amount", 1340)]
    for t, x in heads:
        d.text((x, 186), t, font=f13, fill=(120, 120, 128), anchor="ra" if t == "Amount" else "la")
    rows = [("INV-2026-1047", "Oakridge Pediatric Associates", "Oct 15, 2026", "Unpaid", "$7,304.19"),
            ("INV-2026-1046", "Marston Medical Supply", "Oct 12, 2026", "Paid", "$12,480.00"),
            ("INV-2026-1045", "Calder Freight", "Oct 09, 2026", "Overdue", "$8,214.60"),
            ("INV-2026-1044", "Northwind Analytics", "Oct 03, 2026", "Paid", "$2,950.75"),
            ("INV-2026-1043", "Harborview Logistics", "Sep 28, 2026", "Paid", "$4,118.20"),
            ("INV-2026-1042", "Riverside Dental Group", "Sep 22, 2026", "Unpaid", "$1,675.00")]
    colors = {"Paid": ((220, 245, 228), (28, 128, 60)), "Unpaid": ((255, 243, 214), (160, 110, 0)),
              "Overdue": ((253, 225, 225), (190, 30, 30))}
    for i, r in enumerate(rows):
        y = 230 + i * 56
        d.line((280, y - 16, 1360, y - 16), fill=(236, 236, 240))
        d.text((290, y), r[0], font=f15, fill=(0, 100, 210))
        d.text((440, y), r[1], font=f15, fill=(30, 30, 34))
        d.text((760, y), r[2], font=f15, fill=(80, 80, 86))
        bg, fg = colors[r[3]]
        d.rounded_rectangle((920, y - 4, 1010, y + 22), 11, fill=bg)
        d.text((965, y + 9), r[3], font=f13, fill=fg, anchor="mm")
        d.text((1340, y), r[4], font=f15, fill=(30, 30, 34), anchor="ra")
    d.text((290, 820), "6 invoices  ·  Outstanding: $17,193.79", font=f13, fill=(120, 120, 128))
    img.save(os.path.join(OUT, "screenshot.png"))


# ---------------------------------------------------------------- signature
def catmull(pts, n=24):
    p = np.array(pts, float)
    p = np.vstack([p[0], p, p[-1]])
    out = []
    for i in range(1, len(p) - 2):
        p0, p1, p2, p3 = p[i - 1], p[i], p[i + 1], p[i + 2]
        for t in np.linspace(0, 1, n, endpoint=False):
            t2, t3 = t * t, t * t * t
            out.append(0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(p[-2])
    return np.array(out)


SIG_STROKES = [  # "J. Rai" scrawl, 1600x700 canvas coordinates
    [(300, 200), (370, 175), (450, 170), (395, 200), (370, 300), (350, 420), (310, 510), (250, 540),
     (205, 500), (240, 450), (330, 430)],
    [(452, 468), (458, 474), (452, 478)],
    [(565, 210), (555, 330), (545, 470)],
    [(548, 230), (620, 180), (700, 200), (705, 270), (640, 315), (575, 325), (620, 340), (680, 410),
     (735, 465), (790, 455), (840, 395), (800, 375), (770, 420), (790, 465), (840, 440), (860, 395),
     (865, 450), (900, 470), (935, 400), (950, 455), (1000, 462), (1060, 430)],
    [(948, 330), (955, 322), (960, 333)],
    [(200, 580), (480, 600), (800, 590), (1100, 555), (1350, 505)],
]


def signature_mask(w, h, scale=2):
    m = Image.new("L", (w * scale, h * scale), 0); d = ImageDraw.Draw(m)
    for k, s in enumerate(SIG_STROKES):
        pts = catmull(s) * scale
        n = len(pts)
        seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
        for i in range(n - 1):
            taper = min(1.0, (i + 1) / 6, (n - i) / 8)
            speed = np.clip(seg[i] / (scale * 6), 0.4, 2.5)
            r = scale * (2.2 + 3.2 * taper / speed ** 0.5) * (0.8 if k == len(SIG_STROKES) - 1 else 1)
            x0, y0 = pts[i]; x1, y1 = pts[i + 1]
            d.line((x0, y0, x1, y1), fill=255, width=int(2 * r))
            d.ellipse((x1 - r, y1 - r, x1 + r, y1 + r), fill=255)
    return m.resize((w, h), Image.LANCZOS)


def signature():
    w, h = 1600, 700
    mask = signature_mask(w, h)
    clean = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    clean.putalpha(mask)
    clean.save(os.path.join(OUT, "signature_clean.png"))

    yy, xx = np.mgrid[0:h, 0:w]
    light = 0.80 + 0.17 * (xx / w) + 0.06 * np.sin(yy / h * 3.0)  # lamp from the right
    paper = np.stack([236 * light, 232 * light, 222 * light], -1)
    fiber = np.asarray(Image.fromarray(rng.normal(128, 40, (h // 4, w // 4)).astype(np.uint8))
                       .resize((w, h), Image.BICUBIC).filter(ImageFilter.GaussianBlur(2)), float) - 128
    paper += fiber[..., None] * 0.06
    ink = np.array([28, 48, 140], float)
    a = (np.asarray(mask.filter(ImageFilter.GaussianBlur(0.8)), float) / 255)[..., None]
    a *= 0.85 + 0.15 * rng.random((h, w, 1))  # pen pressure / ink density variation
    out = paper * (1 - a) + ink * light[..., None] * a
    img = noise(to_img(out), 5).filter(ImageFilter.GaussianBlur(0.5))
    img.save(os.path.join(OUT, "signature_photo.jpg"), quality=88)


# ---------------------------------------------------------------- poster
def poster():
    w, h = 1080, 1350
    yy, xx = np.mgrid[0:h, 0:w]
    t = ((xx / w) * 0.4 + (yy / h) * 0.6)[..., None]
    a = np.array([72, 30, 140]) * (1 - t) + np.array([250, 120, 60]) * t
    img = to_img(a); d = ImageDraw.Draw(img, "RGBA")
    d.ellipse((560, 120, 1000, 560), fill=(255, 214, 80, 230))
    d.ellipse((620, 180, 940, 500), outline=(255, 255, 255, 160), width=6)
    av = "/System/Library/Fonts/Avenir Next.ttc"
    d.text((80, 640), "SUMMER", font=font(av, 150, 0), fill="white")
    d.text((80, 800), "JAZZ NIGHTS", font=font(av, 118, 0), fill="white")
    d.text((84, 960), "Fridays in August  ·  7:30 PM", font=font(av, 46, 0), fill=(255, 240, 220))
    body = ("Live music on the Riverside Park lawn featuring the Delia Moss Quartet,\n"
            "the Eastside Brass Collective, and guest vocalist Ray Okonjo.\n"
            "Free admission. Food trucks open at 6:00 PM. Bring a blanket!")
    d.multiline_text((84, 1060), body, font=font(av, 26, 0), fill=(255, 255, 255, 235), spacing=10)
    d.text((84, 1260), "riversideparkevents.org", font=font(av, 24, 0), fill=(255, 255, 255, 200))
    img.save(os.path.join(OUT, "poster.png"))


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    photo_sign(); screenshot(); signature(); poster()
