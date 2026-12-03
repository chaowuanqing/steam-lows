"""生成 PWA 图标（192 / 512 / maskable 512）—— 深色底 + ¥ + 向下箭头"""
import os
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "icons")
os.makedirs(OUT, exist_ok=True)

FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\arialbd.ttf",
]


def load_font(size):
    for p in FONT_CANDIDATES:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                continue
    return ImageFont.load_default()


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make(size, maskable=False):
    S = size
    base = (10, 14, 19)
    img = Image.new("RGB", (S, S), base)

    # 渐变
    top = (22, 48, 74)
    bot = (8, 12, 17)
    grad = Image.new("RGB", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        gd.line([(0, y), (S, y)], fill=lerp(top, bot, y / max(1, S - 1)))

    mask = Image.new("L", (S, S), 0)
    md = ImageDraw.Draw(mask)
    pad = 0 if maskable else int(S * 0.045)
    radius = int(S * 0.5) if maskable else int(S * 0.21)
    md.rounded_rectangle([pad, pad, S - 1 - pad, S - 1 - pad], radius=radius, fill=255)
    img.paste(grad, (0, 0), mask)

    d = ImageDraw.Draw(img)

    # ¥
    scale = 0.40 if maskable else 0.44
    font = load_font(int(S * scale))
    txt = "¥"
    bbox = d.textbbox((0, 0), txt, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    cy_text = S * (0.42 if not maskable else 0.40)
    d.text((S / 2 - tw / 2 - bbox[0], cy_text - th / 2 - bbox[1]), txt, font=font, fill=(234, 244, 255))

    # 绿色向下箭头
    cx = S * 0.5
    hw = S * (0.10 if maskable else 0.115)
    tip_y = S * (0.80 if maskable else 0.84)
    head_h = hw * 1.45
    shaft_w = hw * 0.50
    shaft_top = tip_y - head_h - S * 0.10
    pts = [
        (cx, tip_y),
        (cx - hw, tip_y - head_h),
        (cx - shaft_w, tip_y - head_h),
        (cx - shaft_w, shaft_top),
        (cx + shaft_w, shaft_top),
        (cx + shaft_w, tip_y - head_h),
        (cx + hw, tip_y - head_h),
    ]
    d.polygon(pts, fill=(164, 208, 7))

    name = f"icon-{size}{'-maskable' if maskable else ''}.png"
    path = os.path.join(OUT, name)
    img.save(path)
    print("wrote", path, img.size)


make(192)
make(512)
make(512, maskable=True)
