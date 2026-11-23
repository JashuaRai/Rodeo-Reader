# Fixtures for p263/p265 (post/kept-layer review r5): image files opened as documents,
# portrait and landscape, declaring 72 and 300 dpi. One line "Confirm the shipping
# schedule" and one "Verify warehouse delivery", Arial 60 px.
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[1] / 'fixtures'
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', 60)
for orient, size in (('portrait', (1080, 1440)), ('landscape', (1440, 1080))):
    for dpi in (72, 300):
        w, h = size
        im = Image.new('L', size, 255)
        d = ImageDraw.Draw(im)
        x, y = int(w * .15), int(h * .32)
        for word in 'Confirm the shipping schedule'.split():
            d.text((x, y), word, font=font, fill=0)
            x += round(font.getlength(word + ' '))
        d.text((int(w * .15), y + 120), 'Verify warehouse delivery', font=font, fill=0)
        im.save(root / f'post_image_{orient}_{dpi}.png', dpi=(dpi, dpi))
