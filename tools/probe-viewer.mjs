// 诊断：详情页大图 + 全屏看图。
// 走真实交互：放一张有配方的图 → 进结果页 → 点开全屏 → 截图 → 点一下退出 → 下滑退出。
// 三种比例测大图布局（换 img 的 src，不碰解析逻辑）。
// 用法：node tools/probe-viewer.mjs

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9335;
const URL_BASE = 'http://127.0.0.1:8790/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};
const DIST = path.resolve(import.meta.dirname, '../dist');
const FIX = path.resolve(import.meta.dirname, '../test/fixtures');
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/fx/')) {
    const f = path.join(FIX, path.basename(u.pathname));
    fs.readFile(f, (err, buf) => {
      if (err) { res.writeHead(404); res.end('no'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
      res.end(buf);
    });
    return;
  }
  let f = path.join(DIST, decodeURIComponent(u.pathname));
  if (u.pathname === '/' || u.pathname === '') f = path.join(DIST, 'index.html');
  if (!f.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  fs.readFile(f, (err, buf) => {
    if (err) { res.writeHead(404); res.end('no'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
    res.end(buf);
  });
});
await new Promise((r) => server.listen(8790, '127.0.0.1', r));

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); rej(new Error('timeout ' + method)); } }, 20000);
    });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
    return r.result && r.result.value;
  }
  async shot(name) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const dir = path.resolve(import.meta.dirname, '../shots');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name + '.png'), Buffer.from(r.data, 'base64'));
    console.log('  截图', name + '.png');
  }
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fcv-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
  '--no-default-browser-check', '--disable-extensions',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=430,932', 'about:blank',
], { stdio: 'ignore' });

async function waitVersion() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch (e) { /* 等 */ }
    await sleep(200);
  }
  throw new Error('Chrome 没起来');
}

let bad = 0;
const ok = (cond, label, extra = '') => {
  if (!cond) bad++;
  console.log(`  ${cond ? '✓' : '✗'} ${label}${extra ? '  ' + extra : ''}`);
};

try {
  await waitVersion();
  const t = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(URL_BASE)}`, { method: 'PUT' });
  const target = await t.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
  await cdp.send('Page.navigate', { url: URL_BASE });
  await sleep(1500);

  // 固定深色：这是主视觉
  await cdp.eval(`document.querySelector('[data-act="tab-set"]').click()`);
  await sleep(250);
  await cdp.eval(`document.querySelector('[data-act="skin"][data-arg="dark"]').click()`);
  await sleep(250);
  await cdp.eval(`document.querySelector('[data-act="tab-home"]').click()`);
  await sleep(350);

  // 真实流程：这张 JPEG 带 A1111 参数，能进「读到了配方」的结果页
  const dropFile = (file) => cdp.eval(`(async () => {
    const res = await fetch('${file}');
    const blob = await res.blob();
    const f = new File([blob], '${file.split('/').pop()}', { type: blob.type, lastModified: Date.now() });
    const dt = new DataTransfer();
    dt.items.add(f);
    document.getElementById('shell').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return f.size;
  })()`);

  console.log('【真实流程】');
  await dropFile('fx/a1111-jpeg.jpg');
  await sleep(2100);
  const onResult = await cdp.eval(`(() => {
    const h = document.querySelector('.hero');
    return { view: !!h, act: h ? h.dataset.act : null, lora: !!document.querySelector('.ltrack'), url: (document.querySelector('.hero img') || {}).src || '' };
  })()`);
  console.log('  落在哪个页面：', JSON.stringify({ view: onResult.view, act: onResult.act, lora: onResult.lora }));
  ok(onResult.view && onResult.lora, '进的是结果页（读到了配方）');
  ok(onResult.act === 'view-image', '大图挂上了全屏入口');
  await cdp.shot('v0-详情页-真实');

  // 大图布局：三种比例。只换 src，测的是 CSS，跟解析无关
  const setHero = (w, h, label) => cdp.eval(`(async () => {
    const cv = document.createElement('canvas');
    cv.width = ${w}; cv.height = ${h};
    const g = cv.getContext('2d');
    const lg = g.createLinearGradient(0, 0, ${w}, ${h});
    lg.addColorStop(0, '#c2410c'); lg.addColorStop(.5, '#f2ff59'); lg.addColorStop(1, '#1e3a8a');
    g.fillStyle = lg; g.fillRect(0, 0, ${w}, ${h});
    g.strokeStyle = '#fff'; g.lineWidth = 6; g.strokeRect(3, 3, ${w} - 6, ${h} - 6);
    g.fillStyle = '#000'; g.font = 'bold 72px sans-serif';
    g.fillText('${label}', 32, 110);
    const img = document.querySelector('.hero img');
    img.src = cv.toDataURL('image/png');
    await img.decode();
    return true;
  })()`);

  const measure = () => cdp.eval(`(() => {
    const h = document.querySelector('.hero');
    const i = h && h.querySelector('img');
    if (!i) return { noImg: true };
    const r = i.getBoundingClientRect(), hr = h.getBoundingClientRect();
    return {
      natural: i.naturalWidth + 'x' + i.naturalHeight,
      shown: Math.round(r.width) + 'x' + Math.round(r.height),
      hero: Math.round(hr.width) + 'x' + Math.round(hr.height),
      ratioShown: +(r.width / r.height).toFixed(3),
      ratioReal: +(i.naturalWidth / i.naturalHeight).toFixed(3),
    };
  })()`);

  console.log('\n【大图布局：整图不裁】');
  for (const c of [{ w: 832, h: 1216, n: '竖图' }, { w: 1920, h: 1080, n: '横图' }, { w: 512, h: 2048, n: '超长图' }]) {
    await setHero(c.w, c.h, c.n);
    await sleep(280);
    const m = await measure();
    const drift = Math.abs(m.ratioShown / m.ratioReal - 1);
    console.log(`  ${c.n} ${c.w}×${c.h} → 显示 ${m.shown} / 容器 ${m.hero}`);
    ok(m.natural === `${c.w}x${c.h}`, `${c.n} 换图成功`);
    ok(drift < 0.03, `${c.n} 显示比例等于原比例（没裁没拉伸）`,
      `${m.ratioShown} vs ${m.ratioReal}，偏差 ${(drift * 100).toFixed(1)}%`);
    ok(+m.hero.split('x')[1] <= 600, `${c.n} 高度没占死整屏`, m.hero);
    await cdp.shot(`v1-${c.n}-详情`);
  }

  // 换一张大图来看全屏（测试素材只有 64×96，直接看会误判成「全屏没铺开」）
  await cdp.eval(`document.querySelector('[data-act="back"]').click()`);
  await sleep(400);
  const dropBig = (w, h) => cdp.eval(`(async () => {
    const cv = document.createElement('canvas');
    cv.width = ${w}; cv.height = ${h};
    const g = cv.getContext('2d');
    const lg = g.createLinearGradient(0, 0, ${w}, ${h});
    lg.addColorStop(0, '#c2410c'); lg.addColorStop(.5, '#f2ff59'); lg.addColorStop(1, '#1e3a8a');
    g.fillStyle = lg; g.fillRect(0, 0, ${w}, ${h});
    g.strokeStyle = '#fff'; g.lineWidth = 8; g.strokeRect(4, 4, ${w} - 8, ${h} - 8);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
    const f = new File([blob], 'big-' + ${w} + 'x' + ${h} + '.png', { type: 'image/png', lastModified: Date.now() });
    const dt = new DataTransfer();
    dt.items.add(f);
    document.getElementById('shell').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return f.size;
  })()`);
  await dropBig(832, 1216);
  await sleep(2200);

  console.log('\n【全屏看图】');
  const landed = await cdp.eval(`(() => {
    const h = document.querySelector('.hero');
    return { act: h ? h.dataset.act : null, thumb: (h.querySelector('img') || {}).naturalWidth || 0 };
  })()`);
  console.log('  当前页：', JSON.stringify(landed));
  await cdp.eval(`document.querySelector('.hero').click()`);
  await sleep(450);
  const vb = await cdp.eval(`(() => {
    const v = document.getElementById('viewer');
    const i = v.querySelector('img');
    const r = i ? i.getBoundingClientRect() : null;
    return {
      on: v.classList.contains('on'),
      count: (v.querySelector('.vcount') || {}).textContent || '',      shown: r ? Math.round(r.width) + 'x' + Math.round(r.height) : null,
      natural: i ? i.naturalWidth + 'x' + i.naturalHeight : null,
      inside: r ? (r.width <= innerWidth + 1 && r.height <= innerHeight + 1) : false,
      covers: r ? (r.height >= innerHeight - 4 || r.width >= innerWidth - 4) : false,
      bg: getComputedStyle(v).backgroundColor,
      zIndex: getComputedStyle(v).zIndex,
    };
  })()`);
  console.log('  ', JSON.stringify(vb));
  ok(vb.on === true, '点一下就能全屏打开');
  ok(vb.count === '', '顶上没有多余文字（1/1 已去掉）', JSON.stringify(vb.count));
  ok(vb.inside, '整图落在屏幕内（不裁）', vb.shown);
  ok(vb.covers, '大图铺到屏幕边（不是小方块）', vb.shown + ' / 屏 ' + '430x932');
  ok(vb.bg === 'rgb(0, 0, 0)', '背景纯黑', vb.bg);
  ok(+vb.zIndex >= 100, '盖在所有东西上面', 'z-index ' + vb.zIndex);
  await cdp.shot('v2-全屏-竖图');

  // 点页面中间（图片所在处）应该退出
  await cdp.eval(`(() => {
    const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return el.tagName;
  })()`);
  await sleep(350);
  ok((await cdp.eval(`document.getElementById('viewer').classList.contains('on')`)) === false, '再点一下退出');

  // 点空白（图片之外的边角）也应该退出
  await cdp.eval(`document.querySelector('.hero').click()`);
  await sleep(400);
  await cdp.eval(`(() => {
    const el = document.elementFromPoint(8, 8) || document.getElementById('viewer');
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return el.tagName;
  })()`);
  await sleep(350);
  ok((await cdp.eval(`document.getElementById('viewer').classList.contains('on')`)) === false, '点空白处也退出');

  // 下滑退出
  console.log('\n【下滑退出】');
  await cdp.eval(`document.querySelector('.hero').click()`);
  await sleep(400);
  const swiped = await cdp.eval(`(() => {
    const v = document.getElementById('viewer');
    const mk = (type, y) => new TouchEvent(type, {
      bubbles: true, cancelable: true,
      touches: type === 'touchend' ? [] : [new Touch({ identifier: 1, target: v, clientX: 200, clientY: y })],
      changedTouches: [new Touch({ identifier: 1, target: v, clientX: 200, clientY: y })],
    });
    v.dispatchEvent(mk('touchstart', 200));
    v.dispatchEvent(mk('touchend', 360));
    return v.classList.contains('on');
  })()`);
  ok(swiped === false, '下滑 160px 退出');

  await sleep(300);
  const leftover = await cdp.eval(`(() => {
    const v = document.getElementById('viewer');
    return { on: v.classList.contains('on'), html: v.innerHTML.length, back: !!document.querySelector('.hero') };
  })()`);
  console.log('  退出后：', JSON.stringify(leftover));
  ok(leftover.on === false && leftover.html === 0, '退出后查看层清空了');
  ok(leftover.back === true, '退出后还在原来那一页');

  // 注：上面这张是 canvas 造的图，没有配方，所以走的正是「读不出配方」那页的入口，
  // 那个页面的大图也能点开全屏这一条，已经由 landed.act 验过了。

  console.log(`\n${bad === 0 ? '全部通过' : bad + ' 项失败'}`);
} catch (e) {
  console.error('出错：', e.message);
  bad++;
} finally {
  server.close();
}

process.exit(bad === 0 ? 0 : 1);
