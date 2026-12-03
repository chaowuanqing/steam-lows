"""从 public/icons/icon-512.png 生成安卓要用的图：

  assets/android/mipmap-<density>/ic_launcher.png         方形图标（48/72/96/144/192）
  assets/android/mipmap-<density>/ic_launcher_round.png   圆形图标
  assets/android/mipmap-<density>/ic_launcher_foreground.png  自适应图标前景（108/162/216/324/432，留安全边）
  assets/android/splash/<density>/splash.png              启动图（深色底 + 居中 logo）

CI 里 cap add android 之后由 scripts/android-brand.mjs 拷进 android 工程。

用法：python scripts/make-android-icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "public" / "icons" / "icon-512.png"
OUT = ROOT / "assets" / "android"
BG = (10, 14, 19, 255)  # #0a0e13

DENSITY = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}

# 启动图尺寸（跟 Capacitor 6 的模板一致，竖屏 + 横屏各档）
SPLASH = {
    "drawable/splash.png": (480, 320),
    "drawable-land-mdpi/splash.png": (480, 320),
    "drawable-land-hdpi/splash.png": (800, 480),
    "drawable-land-xhdpi/splash.png": (1280, 720),
    "drawable-land-xxhdpi/splash.png": (1600, 960),
    "drawable-land-xxxhdpi/splash.png": (1920, 1280),
    "drawable-port-mdpi/splash.png": (320, 480),
    "drawable-port-hdpi/splash.png": (480, 800),
    "drawable-port-xhdpi/splash.png": (720, 1280),
    "drawable-port-xxhdpi/splash.png": (960, 1600),
    "drawable-port-xxxhdpi/splash.png": (1280, 1920),
}


def circle_mask(size: int) -> Image.Image:
    big = size * 4
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, big - 1, big - 1), fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def rounded(img: Image.Image) -> Image.Image:
    out = Image.new("RGBA", img.size, (0, 0, 0, 0))
    out.paste(img, (0, 0), circle_mask(img.size[0]))
    return out


def foreground(base: Image.Image, px: int) -> Image.Image:
    """自适应图标前景：内容只占中间约 55%，四周透明，避免被系统裁成圆/方时切掉。"""
    canvas = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    inner = max(1, int(px * 0.55))
    logo = base.resize((inner, inner), Image.LANCZOS)
    off = (px - inner) // 2
    canvas.paste(logo, (off, off), logo)
    return canvas


def splash(base: Image.Image, w: int, h: int) -> Image.Image:
    canvas = Image.new("RGBA", (w, h), BG)
    inner = max(32, int(min(w, h) * 0.26))
    logo = base.resize((inner, inner), Image.LANCZOS)
    canvas.paste(logo, ((w - inner) // 2, (h - inner) // 2), logo)
    return canvas


def main() -> None:
    if not SRC.exists():
        raise SystemExit(f"找不到源图：{SRC}")
    base = Image.open(SRC).convert("RGBA")
    rnd = rounded(base)

    for name, scale in DENSITY.items():
        d = OUT / f"mipmap-{name}"
        d.mkdir(parents=True, exist_ok=True)
        launcher = int(48 * scale)
        fg = int(108 * scale)
        base.resize((launcher, launcher), Image.LANCZOS).save(d / "ic_launcher.png", optimize=True)
        rnd.resize((launcher, launcher), Image.LANCZOS).save(d / "ic_launcher_round.png", optimize=True)
        foreground(base, fg).save(d / "ic_launcher_foreground.png", optimize=True)
        print(f"  mipmap-{name}  {launcher}px / fg {fg}px")

    for rel, (w, h) in SPLASH.items():
        p = OUT / "splash" / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        splash(base, w, h).save(p, optimize=True)
    print(f"  splash        {len(SPLASH)} 张")

    print(f"完成：{OUT}")


if __name__ == "__main__":
    main()
