// 小工具：数字格式化、缩略图、剪贴板、配方文本。

import { L } from './i18n.js';

export const fmtBytes = (n) => {
  if (n == null) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
};

export const pad2 = (n) => String(n).padStart(2, '0');
export const timeOf = (ts) => { const d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };

export function dayLabel(ts) {
  const d = new Date(ts); const now = new Date();
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((b - a) / 86400000);
  if (diff <= 0) return L('day.today');
  if (diff === 1) return L('day.yday');
  if (diff < 7) return L('day.ndays', { n: diff });
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export const extOf = (file) => {
  const n = (file && file.name) || '';
  const m = n.match(/\.([a-z0-9]+)$/i);
  return m ? m[1].toUpperCase() : '';
};

export function formatTag(file, detected) {
  const k = String(detected || '').toLowerCase();
  if (k.includes('png')) return 'PNG';
  if (k.includes('jpeg') || k.includes('jpg')) return 'JPG';
  if (k.includes('webp')) return 'WEBP';
  if (k.includes('gif')) return 'GIF';
  const e = extOf(file);
  return e || '—';
}

// 底模名长得像哈希：8–16 位纯十六进制，没有扩展名
export const hashLike = (s) => /^[0-9a-f]{6,20}$/i.test(String(s || '').trim());

// 缩略图：长边压到 max，存成 JPEG。原图不存 —— 一张几 MB，存十张就把配额吃光。
export async function makeThumb(file, max = 640, quality = 0.82) {
  const bmp = await loadBitmap(file);
  if (!bmp) return null;
  const w0 = bmp.width, h0 = bmp.height;
  const scale = Math.min(1, max / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', quality));
  return blob;
}

export async function loadBitmap(file) {
  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(file);
      return bmp;
    }
  } catch (e) { /* 换下面那条路 */ }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

export async function sizeOf(file) {
  const bmp = await loadBitmap(file);
  if (!bmp) return { w: null, h: null };
  const w = bmp.width || bmp.naturalWidth;
  const h = bmp.height || bmp.naturalHeight;
  if (bmp.close) bmp.close();
  return { w, h };
}

// 缩略图 URL 缓存：同一条记录不要反复建地址，否则内存里会堆一堆 blob URL
const urlCache = new Map();
export function thumbUrl(shot) {
  if (!shot || !shot.thumb) return '';
  const hit = urlCache.get(shot.id);
  if (hit && hit.blob === shot.thumb) return hit.url;
  if (hit) URL.revokeObjectURL(hit.url);
  const url = URL.createObjectURL(shot.thumb);
  urlCache.set(shot.id, { blob: shot.thumb, url });
  return url;
}
export function dropThumbUrl(id) {
  const hit = urlCache.get(id);
  if (hit) { URL.revokeObjectURL(hit.url); urlCache.delete(id); }
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    // 老浏览器和不安全来源（file://）走这条
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e2) { return false; }
  }
}

const nz = (v) => (v == null || v === '' ? null : v);

const Lc = (k, v) => L(k, v);

export function recipeText(recipe, meta = {}) {
  if (!recipe) return '';
  const L = [];
  if (meta.name) L.push(meta.name);
  if (recipe.checkpoint) L.push(Lc('copy.base') + recipe.checkpoint.fullName);
  if (recipe.loras && recipe.loras.length) {
    L.push(Lc('copy.lora') + recipe.loras.map((l) => `${l.name} ${l.strengthModel == null ? '' : l.strengthModel}`.trim()).join(' / '));
  }
  if (recipe.positive) L.push(Lc('copy.pos') + recipe.positive);
  if (recipe.negative) L.push(Lc('copy.neg') + recipe.negative);
  const e = recipe.extras || {};
  const prm = [];
  if (recipe.steps != null) prm.push(Lc('result.steps', { n: recipe.steps }));
  if (e.cfg != null) prm.push('CFG ' + e.cfg);
  if (e.sampler) prm.push(e.sampler);
  if (e.seed != null) prm.push(Lc('kv.seed') + ' ' + e.seed);
  if (e.width && e.height) prm.push(e.width + '×' + e.height);
  if (prm.length) L.push(Lc('copy.params') + prm.join(' · '));
  if (meta.source === 'a1111') L.push('(' + Lc('kv.from') + ' A1111)');
  return L.join('\n');
}

export const pl = (v) => nz(v) == null ? '—' : String(v);

// 数字加千分位，种子那种长数字好读一点
export const groupNum = (v) => {
  if (v == null) return '—';
  const s = String(v);
  if (!/^\d{5,}$/.test(s)) return s;
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
};
