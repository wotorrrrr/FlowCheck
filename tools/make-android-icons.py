# 生成安卓的图标和启动图。形状和网页图标同一套：青柠色圆角方块，右下角咬一口。
# 用法：python tools/make-android-icons.py
import os
from PIL import Image, ImageDraw, ImageChops

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, '..', 'android', 'app', 'src', 'main', 'res')

BG = (10, 10, 10, 255)
ACC = (242, 255, 89, 255)


def mark(size, bg=None, inset=0.0):
    """画一个 mark。bg=None 表示透明底。inset 是四周留白比例。"""
    s = size * 4
    img = Image.new('RGBA', (s, s), bg if bg else (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = int(s * inset)
    r = int((s - pad * 2) * 0.345)
    d.rounded_rectangle([pad, pad, s - pad, s - pad], radius=r, fill=ACC)
    b = int((s - pad * 2) * 0.41)
    cx, cy = s - pad, s - pad
    d.ellipse([cx - b, cy - b, cx + b, cy + b], fill=bg if bg else (0, 0, 0, 0))
    # 透明底时，"咬掉"的地方要用掩膜挖空，不能涂黑
    if bg is None:
        mask = Image.new('L', (s, s), 255)
        md = ImageDraw.Draw(mask)
        md.ellipse([cx - b, cy - b, cx + b, cy + b], fill=0)
        img.putalpha(ImageChops.multiply(img.getchannel('A'), mask))
    return img.resize((size, size), Image.LANCZOS)


DENS = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}

for name, k in DENS.items():
    folder = os.path.join(RES, 'mipmap-' + name)
    os.makedirs(folder, exist_ok=True)
    px = int(48 * k)
    mark(px, BG, 0.07).save(os.path.join(folder, 'ic_launcher.png'))
    # 圆形图标：先画方形，再用圆裁剪
    sq = mark(px, BG, 0.07)
    m = Image.new('L', (px * 4, px * 4), 0)
    ImageDraw.Draw(m).ellipse([0, 0, px * 4 - 1, px * 4 - 1], fill=255)
    m = m.resize((px, px), Image.LANCZOS)
    sq.putalpha(m)
    sq.save(os.path.join(folder, 'ic_launcher_round.png'))
    # 自适应图标的前景层：108dp 画布，内容收在中间安全区
    fg = int(108 * k)
    mark(fg, None, 0.245).save(os.path.join(folder, 'ic_launcher_foreground.png'))

# 启动图：用 layer-list + 居中的前景图，不拉伸（见 drawable/splash.xml）
png = os.path.join(RES, 'drawable', 'splash.png')
if os.path.exists(png):
    os.remove(png)

print('安卓图标已生成')

# 顺手核对一下尺寸
for name, k in DENS.items():
    f = os.path.join(RES, 'mipmap-' + name, 'ic_launcher.png')
    print('  ', name, Image.open(f).size)
