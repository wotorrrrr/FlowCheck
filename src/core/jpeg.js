// JPEG：参数一般写在 EXIF 里。
// A1111 / Forge 放在 UserComment（0x9286），有的工具放在 ImageDescription（0x010E），
// 还有的塞在 XMP 里。这三个都试。

import { latin1, utf8, u16, u32 } from './format.js';

// XMP 段的开头是这段命名空间 + \0，后面才是 XML。
// 它比 16 字节长，所以判它的时候必须拿够长的头（以前只取 16 字节，这个分支从来没进去过）
const XMP_NS = 'http://ns.adobe.com/xap';

export function parseIfd(b, off, le, out) {
  if (off + 2 > b.length) return;
  const count = u16(b, off, le);
  if (count > 512) return;

  for (let i = 0; i < count; i++) {
    const e = off + 2 + i * 12;
    if (e + 12 > b.length) return;
    const tag = u16(b, e, le);
    const type = u16(b, e + 2, le);
    const num = u32(b, e + 4, le);
    const sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
    const unit = sizes[type] || 1;
    const total = unit * num;

    let start;
    if (total <= 4) start = e + 8;
    else start = u32(b, e + 8, le);
    if (start < 0 || start + total > b.length) continue;

    if (tag === 0x8769) {
      // 指向 Exif 子表
      const sub = u32(b, e + 8, le);
      parseIfd(b, sub, le, out);
    } else if (tag === 0x010e || tag === 0x9286 || tag === 0x9c9b || tag === 0x9c9c) {
      out.push({ tag, type, bytes: b.subarray(start, start + total) });
    }
  }
}

// UserComment 前面有 8 个字节说明编码方式，各家写得不一样，所以挨个试一遍，
// 谁解出来像参数就用谁
export function decodeLoose(bytes) {
  let body = bytes;
  if (body.length > 8) {
    const head = latin1(body.subarray(0, 8));
    if (/^(ASCII|UNICODE|JIS|UTF8)/i.test(head)) body = body.subarray(8);
    else if (body.subarray(0, 8).every((x) => x === 0)) body = body.subarray(8);
  }

  const candidates = [];
  // 打分只抽查前 2 万字就够判断「像不像文字」。
  // 以前是对整段 s.match(/../g) 生成一个和文字一样长的数组，
  // 而且排序里反复重算 —— 手机上几 MB 的备注能卡成秒级（D-56）。
  const scoreOf = (s) => {
    if (!s || s.length < 8) return -1;
    let score = 0;
    if (/Negative prompt:/i.test(s)) score += 6;
    if (/Steps:\s*\d+/i.test(s)) score += 6;
    if (/Sampler:/i.test(s)) score += 4;
    if (/Seed:\s*\d+/i.test(s)) score += 2;
    if (/["'][^"']{2,}/.test(s)) score += 2;      // ComfyUI 那种带引号
    const n = Math.min(s.length, 20000);
    let printable = 0;
    for (let i = 0; i < n; i++) {
      const c = s.charCodeAt(i);
      if ((c >= 0x20 && c <= 0x7e) || (c >= 0x3000 && c <= 0x9fff) || (c >= 0xff00 && c <= 0xffef)) printable++;
    }
    score += Math.min(4, printable / Math.max(1, n) * 4);
    return score;
  };

  const tryDecode = (fn) => {
    try {
      const s = fn();
      if (s && !/\uFFFD{3,}/.test(s)) candidates.push(s);
    } catch (e) { /* 忽略 */ }
  };

  tryDecode(() => new TextDecoder('utf-16be').decode(body));
  tryDecode(() => new TextDecoder('utf-16le').decode(body));
  tryDecode(() => new TextDecoder('utf-8').decode(body));
  tryDecode(() => latin1(body));

  const scored = candidates.map((s) => [scoreOf(s), s]).sort((a, b) => b[0] - a[0]);
  return scored.length ? scored[0][1].replace(/\u0000+$/, '').trim() : '';
}

export async function readJpeg(file, read) {
  const texts = {};
  const warnings = [];
  const chunks = [];
  let pos = 2;

  while (pos + 4 <= file.size) {
    const hdr = await read(pos, 4);
    if (hdr.length < 4) break;
    if (hdr[0] !== 0xff) break;

    const marker = hdr[1];
    if (marker === 0xd9 || marker === 0xda) break; // 图像数据开始，后面没有参数了

    const len = (hdr[2] << 8) | hdr[3];
    if (len < 2) break;
    chunks.push('FF' + marker.toString(16).toUpperCase());

    if (marker >= 0xe1 && marker <= 0xef) {
      const seg = await read(pos + 4, Math.min(len - 2, 4 * 1024 * 1024));
      const head = latin1(seg.subarray(0, 64));

      // EXIF 段有两种写法：带 "Exif\0\0" 头的，和直接就是 TIFF 块的（Pillow 就写这种）
      let tiff = null;
      if (head.startsWith('Exif')) tiff = seg.subarray(6);
      else if (head.startsWith('II*\u0000') || head.startsWith('MM\u0000*')) tiff = seg;

      if (tiff && tiff.length > 8) {
        const found = [];
        try {
          // 字节序必须从 TIFF 头里读，不能两种都试 —— 试错的那次会把垃圾当标签读进来
          const le = latin1(tiff.subarray(0, 2)) === 'II';
          parseIfd(tiff, u32(tiff, 4, le), le, found);
        } catch (e) {
          warnings.push('EXIF 读了一半就断了');
        }
        for (const f of found) {
          const text = decodeLoose(f.bytes);
          if (!text) continue;
          if (f.tag === 0x9286) texts.UserComment = text;
          else if (f.tag === 0x010e) texts.ImageDescription = text;
          else texts['0x' + f.tag.toString(16)] = text;
        }
      }

      // XMP 一般自己占一个 APP1 段，也可能跟在 EXIF 后面挤在同一段里。
      // 所以不能写成 else —— 有 EXIF 不等于没有 XMP，两张都要看
      const nsAt = head.indexOf(XMP_NS);
      if (nsAt !== -1) {
        let start = nsAt + XMP_NS.length;
        while (start < seg.length && (seg[start] === 0 || seg[start] === 0x20)) start++;
        texts.XMP = latin1(seg.subarray(start));
      }
    }

    pos += 2 + len;
  }

  return { texts, chunks, warnings };
}

// 最后一道兜底：有些容器我们没解析，但参数是明文的，直接在文件里找
export async function sniffPlainText(file, read, limit = 512 * 1024) {
  const buf = await read(0, Math.min(file.size, limit));
  const s = latin1(buf);
  for (const marker of ['Negative prompt:', 'Steps:']) {
    const i = s.indexOf(marker);
    if (i > -1) {
      const from = Math.max(0, s.lastIndexOf('\n', i) + 1);
      const tail = s.slice(from, from + 64 * 1024);
      // 截到文件尾部的杂物之前：控制字符，以及 XML 闭合标签。
      // 后者是给 XMP 兜底用的 —— 参数两端裹着 XML 时，不截会把 "</rdf:li>…" 拼进参数值里，
      // 底模字段就会变成一串标签残渣
      const cut = tail.search(/[\u0000-\u0008]|<\//);
      return (cut > -1 ? tail.slice(0, cut) : tail).trim();
    }
  }
  return '';
}
