// WebP：RIFF 容器，参数放在 EXIF 或 XMP 块里。
// Civitai 下载的原图和一部分 A1111 导出是这种。

import { latin1, u32 } from './format.js';
import { parseIfd, decodeLoose } from './jpeg.js';

export async function readWebp(file, read) {
  const texts = {};
  const chunks = [];
  let pos = 12;

  while (pos + 8 <= file.size) {
    const hdr = await read(pos, 8);
    if (hdr.length < 8) break;
    const fourcc = latin1(hdr.subarray(0, 4));
    const len = u32(hdr, 4, true);
    chunks.push(fourcc);

    if (fourcc === 'EXIF' || fourcc === 'XMP ') {
      const seg = await read(pos + 8, Math.min(len, 4 * 1024 * 1024));

      if (fourcc === 'XMP ') {
        const s = latin1(seg);
        if (/Steps:|Negative prompt:|parameters/i.test(s)) texts.XMP = s;
      } else {
        const tiff = (seg.length > 6 && latin1(seg.subarray(0, 4)) === 'Exif') ? seg.subarray(6) : seg;
        const found = [];
        try {
          const le = latin1(tiff.subarray(0, 2)) === 'II';
          parseIfd(tiff, u32(tiff, 4, le), le, found);
        } catch (e) { /* 坏块跳过 */ }
        for (const f of found) {
          const text = decodeLoose(f.bytes);
          if (!text) continue;
          if (f.tag === 0x9286) texts.UserComment = text;
          else if (f.tag === 0x010e) texts.ImageDescription = text;
        }
      }
    }

    pos += 8 + len + (len & 1);
  }

  return { texts, chunks };
}
