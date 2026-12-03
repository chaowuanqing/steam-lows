"""用你自己设计的一张大图，生成全套图标（网页 / PWA / 桌面 exe / APK）

用法：
    1. 把设计稿存成  设计稿.png（1024×1024 或更大的正方形，PNG 透明底最好）
       放在 steam-lows 目录下
    2. 双击「生成图标.cmd」或运行：python scripts/replace-icons.py
    3. 会自动覆盖：
         public/icons/icon-192.png
         public/icons/icon-512.png
         public/icons/icon-512-maskable.png
         launcher/app.ico
    4. 再双击「推送到GitHub.cmd」上传，Actions 跑完图标就更新了

设计建议：
    - 主体图案居中，四周留 10% 空白（maskable 版会自动加内边距）
    - 别用大面积纯白，深色底更配这个界面
    - APK/PWA 上一般显示成圆角或圆形，四角别放关键内容
"""
import os
import sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_CANDIDATES = [
    os.path.join(ROOT, "设计稿.png"),
    os.path.join(ROOT, "设计稿.jpg"),
    os.path.join(ROOT, "icon.png"),
    os.path.join(ROOT, "icon-src.png"),
]


def find_source():
    for p in SRC_CANDIDATES:
        if os.path.exists(p):
            return p
    return None


def fit_square(im, size, pad_ratio=0.0, bg=None):
    """等比缩放并居中，pad_ratio 是四周留白比例（0.1 = 每边留 10%）"""
    im = im.convert("RGBA")
    inner = int(size * (1 - pad_ratio * 2))
    w, h = im.size
    scale = min(inner / w, inner / h)
    nw, nh = max(1, int(w * scale)), max(1, int(h * scale))
    im = im.resize((nw, nh), Image.LANCZOS)

    canvas = Image.new("RGBA", (size, size), bg if bg else (0, 0, 0, 0))
    canvas.paste(im, ((size - nw) // 2, (size - nh) // 2), im)
    return canvas


def main():
    src = find_source()
    if not src:
        print("没找到设计稿。")
        print("把图片存成下面任意一个名字，放在 " + ROOT)
        for p in SRC_CANDIDATES:
            print("  " + os.path.basename(p))
        sys.exit(1)

    im = Image.open(src)
    print("源图：%s  %dx%d" % (os.path.basename(src), im.size[0], im.size[1]))

    out_dir = os.path.join(ROOT, "public", "icons")
    os.makedirs(out_dir, exist_ok=True)

    targets = [
        ("icon-192.png", 192, 0.0),
        ("icon-512.png", 512, 0.0),
        ("icon-512-maskable.png", 512, 0.12),  # maskable 要留安全区
    ]
    for name, size, pad in targets:
        img = fit_square(im, size, pad)
        path = os.path.join(out_dir, name)
        img.save(path)
        print("  [ok] %s (%dx%d)" % (name, size, size))

    # 桌面 exe 的图标
    ico_dir = os.path.join(ROOT, "launcher")
    os.makedirs(ico_dir, exist_ok=True)
    base = fit_square(im, 256, 0.02)
    base.save(
        os.path.join(ico_dir, "app.ico"),
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print("  [ok] launcher/app.ico")

    print("\n完成。接下来：")
    print("  1. 双击「推送到GitHub.cmd」上传（等 Actions 跑完，网站图标就换了）")
    print("  2. 想让 SteamLows.exe 也换图标：双击 launcher 里的编译命令，或叫我重新编译")


if __name__ == "__main__":
    main()
