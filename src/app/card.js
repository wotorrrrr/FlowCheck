// 卡片：把一张图的配方画成可以发出去的图（D-42 / P-07，版式按 D-47 / P-13）。
//   ① 参数卡（永远第 1 张）：图 + 底模 + 加料 + 提示词 3 行摘要 + 参数行 + 种子 +「全文见第 2 张」
//      参数卡永不拆页，加料再多只长高（P-12）。
//   ② 提示词卡（1~N 张）：单栏满宽 968；正向先，一页接一页；正向排完反向才另起一张。
//      每张都带顶部小字与页脚 n/N；一页高夹在 1080~1350，超了才断页。
// 全在本机用 canvas 画，不联网、不上传。
// 取值全部来自 design-system/tokens.json 的 card 段（卡是另一种介质：界面 1dp = 卡上 3px）。

import { L } from './i18n.js';

const W = 1080;          // canvas.width
const PAD = 56;          // canvas.padding
const H_MIN = 1080;      // 提示词卡一页的下限
const H_MAX = 1350;      // 上限，超了才接下一页
const IMG_H = 640;       // 参数卡图高（加了两行内容，从 720 收到 640，保持「图占卡面 51%」）
const FOOT_H = 96;       // 两张卡同一套页脚
const PARA_MIN = 1200;   // 参数卡下限（高随内容）

// 提示词卡单栏满宽：1080 - 56×2 = 968（P-13；原来的 460×2 + 48 缝作废）
const COL_W = W - PAD * 2;
const LH = 44;           // 正文行高（30/44 ≈ 1.47）
const BODY = 30;

// 顶部：PAD + 那行小字 + 20 + 发丝线 1 + 两栏上沿 28
const HEAD_TOP = PAD;
const HEAD_LINE = 36;
const TOP = HEAD_TOP + HEAD_LINE + 20 + 1 + 28;   // 141
const LABEL_H = 36 + 12;                          // 栏标签 + 下间距
const BOTTOM_PAD = PAD;

const C = {
  bg: '#0A0A0A',
  ink: '#F2F2F2',
  lora: '#D8D8D8',
  full: '#D8D8D8',
  sum: '#AFAFAF',
  neg: '#9E9E9E',
  label: '#7E7E7E',
  param: '#8A8A8A',
  foot: '#5E5E5E',
  acc: '#F2FF59',
  line: '#1E1E1E',
  track: '#1C1C1C',
};

const SANS = (px, w = 400) => `${w} ${px}px system-ui, -apple-system, "PingFang SC", "Noto Sans CJK SC", sans-serif`;
const MONO = (px, w = 500) => `${w} ${px}px ui-monospace, Menlo, Consolas, monospace`;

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

// 一行里超宽就打省略号（底模名、顶部那行小字都靠它）
function ellipsis(ctx, text, maxW) {
  let t = String(text || '');
  if (ctx.measureText(t).width <= maxW) return t;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

// 页脚：两张卡一行不差 —— 品牌标 + FlowCheck / 文件名 / 页码
function drawFooter(ctx, h, fileName, pno) {
  const top = h - FOOT_H;
  ctx.fillStyle = C.line;
  ctx.fillRect(0, top, W, 1);

  const s = 20;
  const x0 = PAD;
  const y0 = top + (FOOT_H - s) / 2;
  ctx.fillStyle = C.acc;
  ctx.beginPath();
  ctx.moveTo(x0 + 6, y0);
  ctx.lineTo(x0 + s - 4, y0);
  ctx.quadraticCurveTo(x0 + s, y0, x0 + s, y0 + 4);
  ctx.lineTo(x0 + s, y0 + s - 6);
  ctx.quadraticCurveTo(x0 + s, y0 + s, x0 + s - 6, y0 + s);
  ctx.lineTo(x0 + 4, y0 + s);
  ctx.quadraticCurveTo(x0, y0 + s, x0, y0 + s - 4);
  ctx.lineTo(x0, y0 + 4);
  ctx.quadraticCurveTo(x0, y0, x0 + 6, y0);
  ctx.fill();
  // 右下角那个缺角，靠底色「咬」出来
  ctx.fillStyle = C.bg;
  ctx.beginPath();
  ctx.arc(x0 + s, y0 + s, 7, 0, Math.PI * 2);
  ctx.fill();

  const base = top + FOOT_H / 2 + 9;   // 26px 视觉居中
  ctx.fillStyle = C.ink;
  ctx.font = SANS(26, 600);
  ctx.fillText('FlowCheck', x0 + s + 12, base);
  const brandRight = x0 + s + 12 + ctx.measureText('FlowCheck').width;

  ctx.font = MONO(22, 400);
  const pnoW = pno ? ctx.measureText(pno).width : 0;
  if (pno) {
    ctx.fillStyle = C.label;
    ctx.fillText(pno, W - PAD - pnoW, base);
  }
  if (fileName) {
    ctx.fillStyle = C.foot;
    const right = W - PAD - pnoW - (pno ? 20 : 0);
    const room = Math.min(520, right - brandRight - 16);
    const t = ellipsis(ctx, fileName, Math.max(60, room));
    ctx.fillText(t, right - ctx.measureText(t).width, base);
  }
}

function newCanvas(h) {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, h);
  return { cv, ctx };
}

const toBlob = (cv) => new Promise((res) => cv.toBlob(res, 'image/png'));

/* ---------------- 参数卡 ---------------- */
/* 参数卡永不拆页，加料再多只长高（D-47 / P-12）。
   先画在一张够长的画布上，量出用到哪儿再裁 —— 高度随内容，不靠一行行加数字，
   改文案或加一行也不会把内容顶到页脚外面。
   加料不截断（D-46）：有几个画几个，画布按个数先留够高度。 */
const TALL = 2400;
const LORA_BLOCK = 61;   // 一行名字 + 力度条占的高度：39 + 6 + 4 + 12

function drawParam({ recipe, image, total, fileName }) {
  const r = recipe || {};
  const e = r.extras || {};
  const loras = r.loras || [];
  const maxW = W - PAD * 2;

  // 加料多的时候 2400 装不下，先按个数把画布留够
  const needH = TALL + Math.max(0, loras.length - 4) * LORA_BLOCK;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = needH;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, needH);

  // 图：铺满 640 高，底部渐隐进底色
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

  // 基线规则：基线 = 行顶 + 字号（26 → +26，46 → +46…），行距按 1.4 倍字号留。
  let y = IMG_H + 48;

  // 底模：卡上唯一的大字，一行，超了打省略号
  ctx.fillStyle = C.label;
  ctx.font = SANS(26);
  ctx.fillText(L('card.base'), PAD, y + 26);
  y += 36 + 8;
  ctx.fillStyle = C.ink;
  ctx.font = MONO(46);
  ctx.fillText(ellipsis(ctx, r.checkpoint ? r.checkpoint.fullName : L('card.noModel'), maxW), PAD, y + 46);
  y += 58 + 28;

  // 加料：名字左、力度右，下面一条 4px 力度条（和界面里的 ltrack 同构）
  if (loras.length) {
    ctx.fillStyle = C.label;
    ctx.font = SANS(26);
    ctx.fillText(L('card.lora'), PAD, y + 26);
    y += 36 + 12;
    for (const l of loras) {
      ctx.fillStyle = C.lora;
      ctx.font = MONO(28, 400);
      ctx.fillText(ellipsis(ctx, l.name, maxW - 120), PAD, y + 28);
      const sv = l.strengthModel == null ? '—' : String(l.strengthModel);
      ctx.fillStyle = C.acc;
      ctx.font = MONO(28, 600);
      ctx.fillText(sv, W - PAD - ctx.measureText(sv).width, y + 28);

      // 力度条放在文字下方 6px，不压字
      const trY = y + 39 + 6;
      const pct = l.strengthModel == null ? 0 : Math.max(0, Math.min(1, Math.abs(l.strengthModel)));
      ctx.fillStyle = C.track;
      ctx.fillRect(PAD, trY, maxW, 4);
      if (pct > 0) {
        ctx.fillStyle = C.acc;
        ctx.fillRect(PAD, trY, Math.round(maxW * pct), 4);
      }
      y += 39 + 6 + 4 + 12;
    }
    y += 24;
  }

  // 提示词摘要：固定 3 行，超了打省略号。这一口是「名片」，全本在第 2 张
  if (r.positive) {
    ctx.fillStyle = C.label;
    ctx.font = SANS(26);
    ctx.fillText(L('card.pos'), PAD, y + 26);
    y += 36 + 8;
    ctx.fillStyle = C.sum;
    ctx.font = SANS(BODY);
    for (const ln of clampLines(ctx, wrapLines(ctx, r.positive, maxW), maxW, 3)) {
      ctx.fillText(ln, PAD, y + 30);
      y += LH;
    }
    y += 24;
  }

  // 参数行：一行机器数
  const prm = [];
  if (r.steps != null) prm.push(L('result.steps', { n: r.steps }));
  if (e.cfg != null) prm.push('CFG ' + e.cfg);
  if (e.sampler) prm.push(e.sampler);
  if (e.width && e.height) prm.push(e.width + '×' + e.height);
  ctx.fillStyle = C.param;
  ctx.font = MONO(28, 400);
  ctx.fillText(prm.length ? ellipsis(ctx, prm.join('   ·   '), maxW) : '—', PAD, y + 28);
  y += 39 + 20;

  // 种子：单独一行，比参数行大一档。复现靠它，所以它不该和 CFG 一样小。
  // 标签和数字按基线对齐（不同字号不能各画各的）。
  ctx.fillStyle = C.label;
  ctx.font = SANS(26);
  const seedLabel = L('card.seed');
  ctx.fillText(seedLabel, PAD, y + 40);
  ctx.fillStyle = C.ink;
  ctx.font = MONO(40);
  const seedVal = e.seed == null ? '—' : String(e.seed);
  ctx.fillText(seedVal, PAD + ctx.measureText(seedLabel).width + 20, y + 40);
  y += 40 + 24;

  // 防漏发：最小档灰字，紧贴页脚上方
  if (total > 1) {
    ctx.fillStyle = C.param;
    ctx.font = SANS(26);
    ctx.fillText(L('card.tell'), PAD, y + 26);
    y += 36;
  }

  // 裁到内容高度（下限 1200），页脚画在裁好的那张上
  const h = Math.max(PARA_MIN, Math.round(y + 24 + FOOT_H));
  const out = document.createElement('canvas');
  out.width = W; out.height = h;
  const o = out.getContext('2d');
  o.drawImage(cv, 0, 0, W, h, 0, 0, W, h);
  drawFooter(o, h, fileName, '1/' + total);
  return out;
}

/* ---------------- 提示词卡 ---------------- */
// 一页能装几行：页高 − 顶 − 栏标签 − 页脚 − 底，除行高
const capFor = (h) => Math.max(1, Math.floor((h - (TOP + LABEL_H + FOOT_H + BOTTOM_PAD)) / LH));

function drawPromptPage({ r, lines, label, h, total, index, fileName }) {
  const { cv, ctx } = newCanvas(h);

  // 顶部那行小字：底模 · N 步 · CFG x · sampler（脱开参数卡单看也知道配什么模型）
  const e = r.extras || {};
  const parts = [r.checkpoint ? r.checkpoint.fullName : L('card.noModel')];
  if (r.steps != null) parts.push({ b: L('result.steps', { n: r.steps }) });
  if (e.cfg != null) parts.push('CFG ' + e.cfg);
  if (e.sampler) parts.push(e.sampler);

  let x = PAD;
  const maxX = W - PAD;
  const baseY = HEAD_TOP + 26;
  for (let i = 0; i < parts.length; i++) {
    const text = typeof parts[i] === 'string' ? parts[i] : parts[i].b;
    const seg = text + (i < parts.length - 1 ? ' · ' : '');
    ctx.font = typeof parts[i] === 'string' ? MONO(26, 400) : MONO(26, 600);
    const wSeg = ctx.measureText(seg).width;
    if (x + wSeg > maxX) {
      // 放不下就收尾，宁可少一节也不让文字出界
      ctx.fillStyle = C.param;
      ctx.font = MONO(26, 400);
      ctx.fillText('…', maxX - ctx.measureText('…').width, baseY);
      break;
    }
    ctx.fillStyle = typeof parts[i] === 'string' ? C.param : C.lora;
    ctx.fillText(seg, x, baseY);
    x += wSeg;
  }

  // 发丝线
  const lineY = HEAD_TOP + HEAD_LINE + 20;
  ctx.fillStyle = C.line;
  ctx.fillRect(0, lineY, W, 1);

  // 单栏满宽：这一张只画一种提示词（正向或反向）。「是正向还是反向、是不是续页」
  // 由调用方在 label 里定好，所以正向的续页绝不会夹进反向的字。
  ctx.fillStyle = C.label;
  ctx.font = SANS(26);
  ctx.fillText(label, PAD, TOP);
  ctx.fillStyle = label.startsWith(L('result.neg')) ? C.neg : C.full;
  ctx.font = SANS(BODY);
  let y = TOP + LABEL_H;
  for (const ln of lines) {
    ctx.fillText(ln, PAD, y + 30);
    y += LH;
  }

  drawFooter(ctx, h, fileName, index + '/' + total);
  return cv;
}

/**
 * 画整套卡：参数卡 1 张 + 提示词卡 1~N 张。
 * 参数卡 1 张 + 正向页 1~N 张 + 反向页 1~M 张（正向排完反向才另起，均为单栏满宽）。
 * @returns {Promise<Blob[]>} 页码按整套连号：1/N、2/N … N/N
 */
export async function renderCard({ shot, recipe, image }) {
  const r = recipe || {};
  const fileName = (shot && shot.name) || '';

  // 先量行数：单栏 968 宽，30/44
  const probe = document.createElement('canvas').getContext('2d');
  probe.font = SANS(BODY);
  const pos = r.positive ? wrapLines(probe, r.positive, COL_W) : [];
  const neg = r.negative ? wrapLines(probe, r.negative, COL_W) : [];

  // 按高度分页，不按行数猜：页高 = clamp(内容, 1080, 1350)，超过 1350 才开新页
  const perPage = capFor(H_MAX);
  const pages = [];
  const addPages = (lines, baseLabel) => {
    if (!lines.length) return;  // 反向为空就不出空卡，也不出占位卡
    for (let k = 0; k < lines.length; k += perPage) {
      const chunk = lines.slice(k, k + perPage);
      const h = Math.min(H_MAX, Math.max(H_MIN, TOP + LABEL_H + chunk.length * LH + FOOT_H + BOTTOM_PAD));
      pages.push({ lines: chunk, label: baseLabel + (k ? L('card.cont') : ''), h });
    }
  };
  addPages(pos, L('result.pos'));
  addPages(neg, L('result.neg'));

  const total = 1 + pages.length;
  const out = [toBlob(drawParam({ recipe: r, image, total, fileName }))];
  pages.forEach((p, k) => {
    out.push(toBlob(drawPromptPage({
      r, lines: p.lines, label: p.label,
      h: p.h, total, index: k + 2, fileName,
    })));
  });
  return Promise.all(out);
}
