"""生成测试用的假图：带 A1111 参数的 JPEG / WebP，以及没参数的对照图。

真图不该进仓库（体积大、还带着自己的提示词），所以这里现场拼几张出来。
只用来验证"读得出来 / 读不出来"这两件事，不验证画质。
"""
import os
import struct
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), "fixtures")
os.makedirs(OUT, exist_ok=True)

SAMPLE = (
    "a girl standing in a field of sunflowers, <lora:styleA:0.7> <lora:softlight:0.35>, best quality\n"
    "Negative prompt: blurry, lowres, watermark\n"
    "Steps: 28, Sampler: DPM++ 2M Karras, CFG scale: 7, Seed: 1234567890, "
    "Size: 832x1216, Model hash: ab12cd34, Model: anythingV3, Clip skip: 2, "
    'Lora hashes: "styleA: 111aaa, softlight: 222bbb", Version: v1.9.4'
)

NO_NEG = (
    "landscape, mountains at dusk, cinematic\n"
    "Steps: 20, Sampler: Euler a, CFG scale: 5.5, Seed: 42, Size: 1024x1024, Model: flux1-dev"
)


def build_tiff(desc=None, user_comment=None):
    """手搓一个最小 EXIF（II 小端）：IFD0 里放 ImageDescription 和 ExifIFD 指针，
    ExifIFD 里放 UserComment。够验证解码路径就行。"""
    entries0 = []
    if desc is not None:
        entries0.append((0x010E, 2, desc.encode("utf-8") + b"\x00"))
    entries0.append((0x8769, 4, None))  # 占位，一会儿填 ExifIFD 偏移

    ifd0_size = 2 + 12 * len(entries0) + 4
    data_off = 8 + ifd0_size

    # IFD0 的外部数据
    blobs = []
    off = data_off
    fixed = []
    for tag, typ, val in entries0:
        if val is None:
            fixed.append((tag, typ, None, 0))
            continue
        if len(val) <= 4:
            fixed.append((tag, typ, val.ljust(4, b"\x00"), 0))
        else:
            fixed.append((tag, typ, struct.pack("<I", off), len(val)))
            blobs.append(val)
            off += len(val)
        if off % 2:
            blobs.append(b"\x00")
            off += 1

    # ExifIFD
    exif_entries = []
    if user_comment is not None:
        exif_entries.append((0x9286, 7, user_comment))
    exif_off = off
    ifd1_size = 2 + 12 * len(exif_entries) + 4
    data1_off = exif_off + ifd1_size
    blobs2 = []
    off2 = data1_off
    fixed1 = []
    for tag, typ, val in exif_entries:
        if len(val) <= 4:
            fixed1.append((tag, typ, val.ljust(4, b"\x00"), 0))
        else:
            fixed1.append((tag, typ, struct.pack("<I", off2), len(val)))
            blobs2.append(val)
            off2 += len(val)
        if off2 % 2:
            blobs2.append(b"\x00")
            off2 += 1

    out = bytearray(b"II\x2a\x00" + struct.pack("<I", 8))
    out += struct.pack("<H", len(fixed))
    for tag, typ, val, count in fixed:
        if tag == 0x8769:
            out += struct.pack("<HHI", tag, typ, 1) + struct.pack("<I", exif_off)
        else:
            out += struct.pack("<HHI", tag, typ, count) + val
    out += struct.pack("<I", 0)
    for b in blobs:
        out += b

    out += struct.pack("<H", len(fixed1))
    for tag, typ, val, count in fixed1:
        out += struct.pack("<HHI", tag, typ, count) + val
    out += struct.pack("<I", 0)
    for b in blobs2:
        out += b

    return bytes(out)


def img(size=(64, 96), color=(120, 90, 60)):
    return Image.new("RGB", size, color)


def save(name, image, exif=None, fmt="JPEG", **kw):
    p = os.path.join(OUT, name)
    if exif is not None:
        image.save(p, fmt, exif=exif, **kw)
    else:
        image.save(p, fmt, **kw)
    print(f"{name:28s} {(os.path.getsize(p)/1024):6.1f} KB")


uc = b"UNICODE\x00" + SAMPLE.encode("utf-16-be")
uc2 = b"UNICODE\x00" + NO_NEG.encode("utf-16-be")

save("a1111-jpeg.jpg", img(), build_tiff(user_comment=uc), "JPEG", quality=92)
save("a1111-jpeg-desc.jpg", img(), build_tiff(desc=SAMPLE), "JPEG", quality=92)
save("a1111-jpeg-noneg.jpg", img((80, 80), (30, 60, 120)), build_tiff(user_comment=uc2), "JPEG", quality=92)
save("a1111-jpeg-ascii.jpg", img((50, 50), (10, 10, 10)),
     build_tiff(user_comment=b"ASCII\x00\x00\x00" + NO_NEG.encode("ascii")), "JPEG", quality=92)

# 微信 / 截图 那类：一点参数都没有
save("plain-jpeg.jpg", img((72, 72), (200, 180, 140)), None, "JPEG", quality=85)

# WebP 两种装法
save("a1111-webp.webp", img(), build_tiff(user_comment=uc), "WEBP", quality=90)
xmp = (
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    '<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:description>'
    '<rdf:Alt><rdf:li xml:lang="x-default">' + NO_NEG.replace("\n", "&#10;") + "</rdf:li></rdf:Alt>"
    "</dc:description></rdf:Description></rdf:RDF></x:xmpmeta>"
)
save("a1111-webp-xmp.webp", img((56, 56), (90, 120, 90)), None, "WEBP", quality=90, xmp=xmp.encode())
save("plain-webp.webp", img((64, 64), (240, 240, 240)), None, "WEBP", quality=80)

print("\n输出目录:", OUT)
