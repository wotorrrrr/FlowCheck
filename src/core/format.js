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

// 带缓冲的读法：一次要一大段，块头从内存里切。
//
// 为什么必须这样：手机上「向系统要一次数据」是跨进程的，几十毫秒起步。
// PNG 是按块走的，一块要读一次头 —— 24MB 的图，PIL 存的切 381 块，
// 安卓/很多 App 存的切 3000～6000 块。按块一次一次要，48KB 的数据能拖成几分钟。
// 预读 512KB 之后，同样的图只要 48 次请求（D-56）。
const WINDOW = 512 * 1024;

export function makeBufferedReader(file, window = WINDOW) {
  const direct = makeReader(file);
  let buf = null;
  let from = 0;
  let to = 0;
  let loads = 0;

  async function fill(off, need) {
    const size = Math.max(window, need);
    const end = Math.min(off + size, file.size);
    buf = await direct(off, end - off);
    from = off;
    to = off + buf.length;
    loads++;
  }

  const read = async (off, len) => {
    const end = Math.min(off + len, file.size);
    if (end <= off) return new Uint8Array(0);
    // 要的这段不在手里才去要，顺序扫块头时几乎每次都能命中
    if (!buf || off < from || end > to) await fill(off, end - off);
    if (!buf) return new Uint8Array(0);
    return buf.subarray(off - from, Math.min(end, to) - from);
  };

  read.stats = () => ({ loads, bytes: buf ? buf.length : 0 });
  return read;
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
