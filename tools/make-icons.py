# 生成应用图标。青柠色圆角方块，右下角咬掉一口 —— 和界面里的字标记号同构。
# 用法：python tools/make-icons.py
import os
from PIL import Image, ImageDraw

BG = (10, 10, 10, 255)
ACC = (242, 255, 89, 255)
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'public', 'icons')
os.makedirs(OUT, exist_ok=True)


def make(size, inset, radius_ratio=0.345, bite_ratio=0.41):
    # 4 倍超采样再缩，边缘才干净（PIL 没有抗锯齿的圆角矩形填充）
    s = size * 4
    img = Image.new('RGBA', (s, s), BG)
    d = ImageDraw.Draw(img)
    pad = int(s * inset)
    r = int((s - pad * 2) * radius_ratio)
    d.rounded_rectangle([pad, pad, s - pad, s - pad], radius=r, fill=ACC)
    # 咬掉右下角
    b = int((s - pad * 2) * bite_ratio)
    cx, cy = s - pad, s - pad
    d.ellipse([cx - b, cy - b, cx + b, cy + b], fill=BG)
    return img.resize((size, size), Image.LANCZOS)


make(512, 0.25).save(os.path.join(OUT, 'icon-512.png'))
make(192, 0.25).save(os.path.join(OUT, 'icon-192.png'))
make(512, 0.29).save(os.path.join(OUT, 'icon-maskable-512.png'))
make(180, 0.26).save(os.path.join(OUT, 'apple-touch-icon.png'))
print('图标已生成 ->', OUT)
for f in sorted(os.listdir(OUT)):
    print('  ', f, os.path.getsize(os.path.join(OUT, f)) // 1024, 'KB')
