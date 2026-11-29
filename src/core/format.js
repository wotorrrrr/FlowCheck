// 按容器格式分派。只看文件头几个字节，不看扩展名
// （网图被改名成 .png 实际是 JPEG 的情况很常见）

export const KIND = {
  PNG: 'png',
  JPEG: 'jpeg',
  WEBP: 'webp',
  GIF: 'gif',
  AVIF: 'avif',
  OTHER: 'other',
};

export function detect(bytes) {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return KIND.PNG;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return KIND.JPEG;
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return KIND.WEBP;
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return KIND.GIF;
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return KIND.AVIF;
  return KIND.OTHER;
}

// 文件对象（浏览器 File / 测试里的假对象）统一按"切片读"处理，
// 不把整张图读进内存
export function makeReader(file) {
  return async function read(off, len) {
    const end = Math.min(off + len, file.size);
    if (end <= off) return new Uint8Array(0);
    const ab = await file.slice(off, end).arrayBuffer();
    return new Uint8Array(ab);
  };
}

export function toBytes(u8) {
  return u8;
}

export function latin1(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

export function utf8(bytes) {
  try { return new TextDecoder('utf-8').decode(bytes); }
  catch (e) { return latin1(bytes); }
}

export function u16(b, i, le) {
  return le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1];
}

export function u32(b, i, le) {
  return le
    ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0
    : ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
}

export async function inflate(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('这台设备不支持解压');
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
