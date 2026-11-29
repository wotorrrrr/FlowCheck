// 底模名字拆解。ARCHITECTURE.md 4.1 定的规则：
// 图片里没有"版本号"这个字段，只有文件名。版本是从文件名里认出来的，认不出就留空，
// 不写"未知版本"，不猜。

const EXT = /\.(safetensors|ckpt|pt|pth|gguf|bin)$/i;

export function modelRef(fullName) {
  const raw = String(fullName || '').trim();
  if (!raw) return null;

  const base = raw.replace(/\\/g, '/').split('/').pop();
  const displayName = base.replace(EXT, '');
  let rest = displayName;

  // 1. 认版本：v1.2 / v1_2 / 1.0 / v2，前后要有分隔符，免得把 krea2 的 2 当成版本
  let version = null;
  const verRe = /(?:^|[_\-\s])(v?\d+(?:[._]\d+)*)(?=$|[_\-\s])/i;
  const m = rest.match(verRe);
  if (m) {
    version = m[1].replace(/_/g, '.');
    rest = rest.slice(0, m.index) + rest.slice(m.index + m[0].length);
  }

  // 2. 认精度
  let precision = null;
  const precRe = /(?:^|[_\-\s])(fp16|bf16|fp32|fp8(?:_e4m3fn|_e5m2)?|int8|int4|q4_k_m|q8_0|gguf)(?=$|[_\-\s])/i;
  const mp = rest.match(precRe);
  if (mp) {
    precision = mp[1].toLowerCase();
    rest = rest.slice(0, mp.index) + rest.slice(mp.index + mp[0].length);
  }

  // 3. 剩下的就是家族名，把多余的分隔符收掉
  const family = rest.replace(/[\s_\-]{2,}/g, (run) => run[0]).replace(/^[\s_\-]+|[\s_\-]+$/g, '').trim() || displayName;

  return { fullName: base, displayName, version, family, precision };
}
