// 参数卡：把一张图的配方画成一张可以发出去的图。
// 全在本机用 canvas 画，不联网、不上传。
// 高度不写死：先按内容画在一张长画布上，量出用到哪儿，再裁掉多余的黑边。

import { L } from './i18n.js';

const W = 1080;
const PAD = 56;
const IMG_H = 720;
const MIN_H = 1200;

function wrapLines(ctx, text, maxW) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  const lines = [];
  let line = '';
  for (const ch of s) {
    if (ctx.measureText(line + ch).width <= maxW) { line += ch; continue; }
    const sp = line.lastIndexOf(' ');
    // 能在词边界断就在词边界断，英文读起来才不像被腰斩
    if (sp > 0 && line.length - sp <= 24) {
      lines.push(line.slice(0, sp));
      line = line.slice(sp + 1) + ch;
    } else {
      lines.push(line);
      line = ch;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function clampLines(ctx, lines, maxW, maxLines) {
  if (lines.length <= maxLines) return lines;
  const out = lines.slice(0, maxLines);
  let last = out[maxLines - 1];
  while (ctx.measureText(last + '…').width > maxW && last.length > 1) last = last.slice(0, -1);
  out[maxLines - 1] = last + '…';
  return out;
}

const SANS = '500 26px system-ui, -apple-system, "PingFang SC", "Noto Sans CJK SC", sans-serif';
const MONO = '500 46px ui-monospace, Menlo, Consolas, monospace';
const MONO_S = '400 32px ui-monospace, Menlo, Consolas, monospace';
const MONO_XS = '400 28px ui-monospace, Menlo, Consolas, monospace';

export async function renderCard({ shot, recipe, image }) {
  const r = recipe || {};
  const e = r.extras || {};
  const loras = (r.loras || []).slice(0, 4);

  // 先画在一张够长的画布上
  const tall = 2200;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = tall;
  const ctx = cv.getContext('2d');

  ctx.fillStyle = '#0A0A0A';
  ctx.fillRect(0, 0, W, tall);

  if (image) {
    const iw = image.width || image.naturalWidth || 1;
    const ih = image.height || image.naturalHeight || 1;
    const scale = Math.max(W / iw, IMG_H / ih);
    const dw = iw * scale, dh = ih * scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, IMG_H);
    ctx.clip();
    ctx.drawImage(image, (W - dw) / 2, (IMG_H - dh) / 2, dw, dh);
    ctx.restore();
    const g = ctx.createLinearGradient(0, IMG_H - 220, 0, IMG_H);
    g.addColorStop(0, 'rgba(10,10,10,0)');
    g.addColorStop(1, 'rgba(10,10,10,1)');
    ctx.fillStyle = g;
    ctx.fillRect(0, IMG_H - 220, W, 220);
  } else {
    ctx.fillStyle = '#141414';
    ctx.fillRect(0, 0, W, IMG_H);
  }

  const maxW = W - PAD * 2;
  let y = IMG_H + 52;

  // 底模
  ctx.fillStyle = '#7E7E7E';
  ctx.font = SANS;
  ctx.fillText(L('card.base'), PAD, y);
  y += 54;
  ctx.fillStyle = '#F2F2F2';
  ctx.font = MONO;
  for (const ln of clampLines(ctx, wrapLines(ctx, r.checkpoint ? r.checkpoint.fullName : L('card.noModel'), maxW), maxW, 2)) {
    ctx.fillText(ln, PAD, y); y += 58;
  }
  y += 16;

  // 加料
  if (loras.length) {
    ctx.fillStyle = '#7E7E7E';
    ctx.font = SANS;
    ctx.fillText(L('card.lora'), PAD, y);
    y += 52;
    for (const l of loras) {
      ctx.fillStyle = '#D8D8D8';
      ctx.font = MONO_S;
      const nmMax = maxW - 120;
      let nm = l.name;
      while (ctx.measureText(nm).width > nmMax && nm.length > 4) nm = nm.slice(0, -1);
      if (nm !== l.name) nm = nm.slice(0, -1) + '…';
      ctx.fillText(nm, PAD, y);
      const sv = l.strengthModel == null ? '—' : String(l.strengthModel);
      ctx.fillStyle = '#F2FF59';
      ctx.font = '600 32px ui-monospace, Menlo, Consolas, monospace';
      ctx.fillText(sv, W - PAD - ctx.measureText(sv).width, y);
      y += 46;
    }
    y += 12;
  }

  // 提示词
  if (r.positive) {
    ctx.fillStyle = '#7E7E7E';
    ctx.font = SANS;
    ctx.fillText(L('card.pos'), PAD, y);
    y += 48;
    ctx.fillStyle = '#AFAFAF';
    ctx.font = '400 30px system-ui, -apple-system, "PingFang SC", "Noto Sans CJK SC", sans-serif';
    for (const ln of clampLines(ctx, wrapLines(ctx, r.positive, maxW), maxW, 3)) {
      ctx.fillText(ln, PAD, y); y += 44;
    }
    y += 20;
  }

  // 参数一行
  const prm = [];
  if (r.steps != null) prm.push(L('result.steps', { n: r.steps }));
  if (e.cfg != null) prm.push('CFG ' + e.cfg);
  if (e.sampler) prm.push(e.sampler);
  if (e.width && e.height) prm.push(e.width + '×' + e.height);
  if (prm.length) {
    ctx.fillStyle = '#8A8A8A';
    ctx.font = MONO_XS;
    ctx.fillText(clampLines(ctx, wrapLines(ctx, prm.join('   ·   '), maxW), maxW, 1)[0] || '', PAD, y);
  }

  // 裁到内容高度
  const H = Math.max(MIN_H, Math.round(y + 150));
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const o = out.getContext('2d');
  o.drawImage(cv, 0, 0, W, H, 0, 0, W, H);

  // 页脚
  const fy = H - 54;
  const s = 20, x0 = PAD, y0 = fy - 18;
  o.fillStyle = '#F2FF59';
  o.beginPath();
  o.moveTo(x0 + 6, y0);
  o.lineTo(x0 + s - 4, y0);
  o.quadraticCurveTo(x0 + s, y0, x0 + s, y0 + 4);
  o.lineTo(x0 + s, y0 + s - 6);
  o.quadraticCurveTo(x0 + s, y0 + s, x0 + s - 6, y0 + s);
  o.lineTo(x0 + 4, y0 + s);
  o.quadraticCurveTo(x0, y0 + s, x0, y0 + s - 4);
  o.lineTo(x0, y0 + 4);
  o.quadraticCurveTo(x0, y0, x0 + 6, y0);
  o.fill();
  o.fillStyle = '#0A0A0A';
  o.beginPath();
  o.arc(x0 + s, y0 + s, 7, 0, Math.PI * 2);
  o.fill();

  o.fillStyle = '#F2F2F2';
  o.font = '600 26px system-ui, -apple-system, "PingFang SC", "Noto Sans CJK SC", sans-serif';
  o.fillText('FlowCheck', x0 + s + 12, fy);
  o.fillStyle = '#5E5E5E';
  o.font = '400 22px ui-monospace, Menlo, Consolas, monospace';
  const tail = (shot && shot.name) || '';
  if (tail) {
    let t = tail;
    while (o.measureText(t).width > 400 && t.length > 6) t = t.slice(1);
    o.fillText(t, W - PAD - o.measureText(t).width, fy);
  }

  return new Promise((res) => out.toBlob(res, 'image/png'));
}
