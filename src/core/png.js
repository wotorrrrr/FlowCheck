// PNG：配方存在 tEXt / zTXt / iTXt 三种文本块里。
// 文本块按规范可以写在 IDAT 前后任何位置，所以遇到 IDAT 只是跳过块体继续走，
// 不读图像数据、只读块头，4K 图也就几十 KB。

import { latin1, utf8, u32, inflate } from './format.js';

const TEXT_CHUNKS = { tEXt: 1, zTXt: 1, iTXt: 1 };

function splitNul(bytes, from) {
  for (let i = from; i < bytes.length; i++) {
    if (bytes[i] === 0) return [bytes.subarray(from, i), bytes.subarray(i + 1)];
  }
  return [bytes.subarray(from), new Uint8Array(0)];
}

export async function readPng(file, read) {
  const texts = {};
  const chunks = [];
  let pos = 8;
  let bytesRead = 8;
  let stoppedAt = 'end';
  let guard = 0;
  let width = null;
  let height = null;

  // 尺寸从文件头读，不从 JSON 读 —— 图片的实际尺寸比工作流里写的靠得住
  const ihdr = await read(8, 16);
  if (ihdr.length >= 16 && latin1(ihdr.subarray(4, 8)) === 'IHDR') {
    width = (ihdr[8] << 24 | ihdr[9] << 16 | ihdr[10] << 8 | ihdr[11]) >>> 0;
    height = (ihdr[12] << 24 | ihdr[13] << 16 | ihdr[14] << 8 | ihdr[15]) >>> 0;
  }

  while (pos + 8 <= file.size) {
    const hdr = await read(pos, 8);
    bytesRead += 8;
    if (hdr.length < 8) { stoppedAt = 'truncated'; break; }

    const len = u32(hdr, 0, false);
    const type = latin1(hdr.subarray(4, 8));

    // 图像数据里不夹文本块，但 tEXt 可能写在 IDAT 之后（部分优化器、Photoshop 会这样）。
    // 跳过整块：只挪指针，不读那几 MB 的像素
    if (type === 'IDAT') { pos += 12 + len; continue; }
    if (type === 'IEND') { stoppedAt = 'IEND'; break; }

    if (++guard > 4000) { stoppedAt = 'guard'; break; }
    if (len > 64 * 1024 * 1024) { pos += 12 + len; continue; }

    chunks.push(type);

    if (TEXT_CHUNKS[type]) {
      const data = await read(pos + 8, len);
      bytesRead += len;
      try {
        const [kw, rest] = splitNul(data, 0);
        const key = latin1(kw);

        if (type === 'tEXt') {
          texts[key] = utf8(rest);
        } else if (type === 'zTXt') {
          texts[key] = utf8(await inflate(rest.subarray(1)));
        } else {
          // iTXt：关键字 \0 压缩标记(1) 压缩方法(1) 语言\0 译名\0 正文
          const compressed = rest[0] === 1;
          const [, r2] = splitNul(rest, 2);
          const p2 = rest.length - r2.length;
          const [, r3] = splitNul(rest, p2);
          const p3 = rest.length - r3.length;
          const body = rest.subarray(p3);
          texts[key] = utf8(compressed ? await inflate(body) : body);
        }
      } catch (e) {
        // 单块坏了就跳过，不中断整张图
        texts[latin1(splitNul(data, 0)[0])] = null;
      }
    }

    pos += 12 + len;
    bytesRead += 4;
  }

  return { texts, chunks, bytesRead, stoppedAt, width, height };
}
