"""Draws the facade textures for Old Dhaka's buildings.

Run:  python3 tools/make_textures.py   (needs Pillow and numpy)
Writes PNGs to textures/. Every texture repeats left to right without a seam,
and one texture is one window bay wide (3 m) and one storey high (3.1 m),
except the shop front, which is one storey of 3.6 m.
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(__file__), '..', 'textures')
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(1971)


def periodic_noise(h, w, scale, seed):
    """Smooth noise that wraps at the edges (blurred white noise, done with FFT)."""
    r = np.random.default_rng(seed)
    n = r.standard_normal((h, w))
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.fftfreq(w)[None, :]
    g = np.exp(-((fx ** 2 + fy ** 2) * (scale ** 2)))
    out = np.real(np.fft.ifft2(np.fft.fft2(n) * g))
    out -= out.min()
    out /= out.max() + 1e-9
    return out


def to_img(arr):
    return Image.fromarray(np.clip(arr * 255, 0, 255).astype(np.uint8), 'RGB')


def plaster_base(h, w, base, seed, sills=()):
    """Worn whitewash: fine grain, big blotches, and black monsoon streaks running down."""
    fine = periodic_noise(h, w, 1.2, seed)
    blot = periodic_noise(h, w, 40, seed + 1)
    mid = periodic_noise(h, w, 10, seed + 2)
    img = np.ones((h, w, 3)) * np.array(base)[None, None, :]
    shade = 0.82 + 0.10 * blot + 0.06 * mid + 0.05 * fine
    img *= shade[:, :, None]
    # vertical rain streaks: random columns, stronger near the top, fading down
    r = np.random.default_rng(seed + 3)
    streak = np.zeros((h, w))
    drips = [(int(r.integers(0, w)), int(r.integers(0, h // 4)), r.uniform(0.04, 0.16)) for _ in range(int(w / 40))]
    # heavier stains run down from under each window sill and sunshade
    for (sx0, sx1, sy) in sills:
        for _ in range(7):
            drips.append((int(r.integers(sx0, sx1)), sy, r.uniform(0.25, 0.45)))
    for (x, start, strength) in drips:
        width = r.integers(3, 12)
        length = r.integers(h // 5, h // 2)
        ys = np.arange(start, min(h, start + length))
        fade = np.linspace(1, 0, len(ys)) ** 0.7
        for dx in range(-width, width + 1):
            xx = (x + dx) % w
            streak[ys, xx] = np.maximum(streak[ys, xx], strength * fade * (1 - abs(dx) / (width + 1)))
    streak = np.array(Image.fromarray((streak * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2))) / 255.0
    img *= (1 - streak * 0.75)[:, :, None]
    # damp patch near the floor line
    damp = np.clip(1 - np.linspace(0, 1, h) * 6, 0, 1)[::-1][:, None] * (0.6 + 0.4 * blot)
    img *= (1 - 0.18 * damp)[:, :, None]
    return img


def draw_window(d, box, shutter, style, seed):
    """A window with a painted frame and either open louvred shutters or an iron grille."""
    r = np.random.default_rng(seed)
    x0, y0, x1, y1 = box
    # sunshade slab above the window (very common in Old Dhaka)
    d.rectangle([x0 - 22, y0 - 26, x1 + 22, y0 - 12], fill=(150, 146, 138))
    d.rectangle([x0 - 22, y0 - 12, x1 + 22, y0 - 8], fill=(70, 66, 62))
    # frame
    d.rectangle([x0 - 8, y0 - 8, x1 + 8, y1 + 8], fill=tuple(int(c * 0.8) for c in shutter))
    # dark room behind
    d.rectangle([x0, y0, x1, y1], fill=(28, 26, 27))
    if style == 'louvre':
        # two closed louvred shutters
        mid = (x0 + x1) // 2
        for (a, b) in ((x0, mid - 2), (mid + 2, x1)):
            d.rectangle([a, y0, b, y1], fill=shutter)
            for y in range(y0 + 6, y1 - 4, 9):
                d.line([a + 4, y, b - 4, y], fill=tuple(int(c * 0.62) for c in shutter), width=3)
            d.rectangle([a, y0, b, y1], outline=tuple(int(c * 0.55) for c in shutter), width=3)
        # one shutter left ajar, showing the room
        if r.random() < 0.5:
            d.rectangle([mid + 2, y0, x1, y1], fill=(34, 31, 30))
    else:
        # glass with curtain and a box grille
        d.rectangle([x0, y0, x1, y1], fill=(56, 62, 66))
        cur = tuple(int(v) for v in r.integers(90, 200, 3))
        d.rectangle([x0, y0, x0 + (x1 - x0) * 0.4, y1], fill=cur)
        for x in range(x0, x1 + 1, 16):
            d.line([x, y0, x, y1], fill=(54, 58, 52), width=4)
        for y in range(y0, y1 + 1, 22):
            d.line([x0, y, x1, y], fill=(54, 58, 52), width=4)
    # sill
    d.rectangle([x0 - 14, y1 + 8, x1 + 14, y1 + 18], fill=(168, 162, 152))


def plaster_texture(name, seed, shutters, styles):
    W, H = 1024, 512  # two bays wide, one storey high
    sills = []
    for i in range(2):
        cx = 256 + i * 512
        sills += [(cx - 100, cx + 100, 418), (cx - 110, cx + 110, 96)]
    img = plaster_base(H, W, (0.93, 0.91, 0.86), seed, sills)
    im = to_img(img)
    d = ImageDraw.Draw(im)
    for i in range(2):
        cx = 256 + i * 512
        draw_window(d, (cx - 92, 120, cx + 92, 400), shutters[i], styles[i], seed + 10 + i)
    # floor slab line and its stain
    d.rectangle([0, H - 22, W, H - 10], fill=(176, 170, 160))
    d.rectangle([0, H - 10, W, H], fill=(120, 114, 106))
    im = im.filter(ImageFilter.GaussianBlur(0.6))
    im.save(os.path.join(OUT, name), optimize=True)


def brick_texture():
    """Old exposed brick with a lime-washed arched window, like Old Dhaka's older houses."""
    W, H = 512, 512
    mortar = (0.62, 0.58, 0.52)
    img = np.ones((H, W, 3)) * np.array(mortar)[None, None, :]
    bw, bh = 64, 22  # brick and course size in pixels
    r = np.random.default_rng(11)
    for row in range(H // bh + 1):
        off = (bw // 2) * (row % 2)
        for col in range(-1, W // bw + 1):
            x0 = col * bw + off + 2
            y0 = row * bh + 2
            base = np.array([0.58, 0.30, 0.22]) * r.uniform(0.75, 1.15) + r.normal(0, 0.03, 3)
            for xx in range(x0, x0 + bw - 4):
                xw = xx % W
                img[y0:min(H, y0 + bh - 4), xw] = base
    grain = periodic_noise(H, W, 1.0, 12)
    soot = periodic_noise(H, W, 30, 13)
    img *= (0.85 + 0.15 * grain)[:, :, None]
    img *= (1 - 0.35 * soot ** 2)[:, :, None]
    im = to_img(img)
    d = ImageDraw.Draw(im)
    cx = 256
    # arched opening with a lime surround
    d.rectangle([cx - 104, 150, cx + 104, 430], fill=(214, 204, 186))
    d.pieslice([cx - 104, 46, cx + 104, 254], 180, 360, fill=(214, 204, 186))
    d.rectangle([cx - 80, 170, cx + 80, 410], fill=(30, 28, 28))
    d.pieslice([cx - 80, 70, cx + 80, 230], 180, 360, fill=(30, 28, 28))
    for x in range(cx - 80, cx + 81, 20):
        d.line([x, 150, x, 410], fill=(60, 66, 58), width=4)
    d.rectangle([cx - 110, 430, cx + 110, 444], fill=(150, 140, 126))
    d.rectangle([0, H - 14, W, H], fill=(96, 70, 58))
    im.filter(ImageFilter.GaussianBlur(0.5)).save(os.path.join(OUT, 'brick.png'), optimize=True)


def shop_texture():
    """Ground-floor shop: signboard band, half-open rolling shutter, goods inside."""
    W, H = 1024, 600  # two bays (6 m) by 3.6 m
    img = plaster_base(H, W, (0.86, 0.84, 0.80), 21)
    im = to_img(img)
    d = ImageDraw.Draw(im)
    r = np.random.default_rng(22)
    boards = [(198, 40, 40), (24, 92, 160), (30, 130, 70), (230, 180, 30), (120, 40, 120), (240, 120, 30)]
    for i in range(2):
        x0, x1 = i * 512 + 24, i * 512 + 488
        col = boards[int(r.integers(0, len(boards)))]
        # signboard with blocks standing in for lettering
        d.rectangle([x0, 30, x1, 140], fill=col)
        d.rectangle([x0, 30, x1, 140], outline=(250, 246, 236), width=5)
        # shapes like Bangla lettering: words hang from a top line (matra)
        x = x0 + 30
        ink = (255, 255, 250)
        while x < x1 - 90:
            word = int(r.integers(70, 150))
            d.rectangle([x, 60, x + word, 67], fill=ink)
            gx = x + 6
            while gx < x + word - 14:
                gw = int(r.integers(16, 26))
                kind = int(r.integers(0, 3))
                if kind == 0:
                    d.arc([gx, 66, gx + gw, 106], 270, 180, fill=ink, width=6)
                elif kind == 1:
                    d.line([gx + gw - 4, 66, gx + gw - 4, 110], fill=ink, width=6)
                    d.arc([gx - 2, 74, gx + gw - 4, 104], 90, 270, fill=ink, width=6)
                else:
                    d.ellipse([gx + 2, 80, gx + gw - 2, 104], outline=ink, width=6)
                    d.line([gx + gw // 2, 66, gx + gw // 2, 80], fill=ink, width=6)
                gx += gw + 4
            x += word + int(r.integers(22, 34))
        # shop opening
        d.rectangle([x0, 160, x1, H - 30], fill=(36, 32, 30))
        open_to = int(r.integers(260, 420))
        # goods on shelves in the open part
        for y in range(open_to, H - 40, 46):
            for gx in range(x0 + 10, x1 - 10, 30):
                g = r.integers(60, 200, 3) * 0.55 + 95 * 0.45  # muted, like goods in shade
                g = tuple(int(v) for v in g)
                d.rectangle([gx, y + 6, gx + 22, y + 38], fill=g)
            d.rectangle([x0, y + 40, x1, y + 44], fill=(90, 70, 50))
        # rolling shutter, pulled down to open_to
        d.rectangle([x0, 160, x1, open_to], fill=(150, 152, 150))
        for y in range(166, open_to, 12):
            d.line([x0, y, x1, y], fill=(104, 106, 104), width=4)
        d.rectangle([x0, open_to - 10, x1, open_to], fill=(80, 82, 80))
        # rust streaks
        for _ in range(3):
            rx = int(r.integers(x0, x1))
            d.line([rx, 170, rx, open_to - 12], fill=(128, 104, 84), width=2)
    d.rectangle([0, H - 30, W, H], fill=(110, 104, 96))
    im.filter(ImageFilter.GaussianBlur(0.6)).save(os.path.join(OUT, 'shop.png'), optimize=True)


def roof_texture():
    W, H = 512, 512
    a = periodic_noise(H, W, 1.0, 31)
    b = periodic_noise(H, W, 25, 32)
    c = periodic_noise(H, W, 6, 33)
    v = 0.48 + 0.12 * b + 0.06 * c + 0.05 * a
    img = np.stack([v, v * 0.98, v * 0.95], axis=2)
    img *= (1 - 0.3 * (b > 0.7))[:, :, None]  # dark damp patches
    to_img(img).save(os.path.join(OUT, 'roof.png'), optimize=True)


if __name__ == '__main__':
    plaster_texture('plaster-a.png', 41, [(70, 120, 90), (64, 104, 140)], ['louvre', 'grille'])
    plaster_texture('plaster-b.png', 51, [(122, 86, 58), (70, 120, 90)], ['grille', 'louvre'])
    brick_texture()
    shop_texture()
    roof_texture()
    print('written to', os.path.abspath(OUT))
