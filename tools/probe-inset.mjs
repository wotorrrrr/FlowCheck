/* 安全区探针：把「系统条把浮起导航顶起来」这件事量出来。
 *
 * 为什么单独一个工具：网页里 env(safe-area-inset-*) 恒为 0，
 * 所以 shot.mjs 那套四档屏高永远量不出「真机缩略图压在导航下」。
 * 2026-11-30 真机上就是这么漏的：dock 抬了 42，占位没抬，压 30px。
 *
 * 用 CDP 的 Emulation.setSafeAreaInsets 直接给浏览器塞 42/41 的安全区，
 * 于是 env() 真的变成非 0，和真机同一个路径；拿不到这个能力时退回注入
 * --dock-lift（两边读的是同一个变量，等效）。
 *
 *   node tools/probe-inset.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9347;
const DIST = path.resolve(import.meta.dirname, '../dist');
const OUT = path.resolve(import.meta.dirname, '../shots');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 这台机实测：状态栏 42、三键导航 41（360×800 CSS）
const TOP = 42;
const BOTTOM = 41;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let f = path.join(DIST, decodeURIComponent(u.pathname));
  if (u.pathname === '/' || u.pathname === '') f = path.join(DIST, 'index.html');
  if (!path.resolve(f).startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  fs.readFile(f, (err, buf) => {
    if (err) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
    res.end(buf);
  });
});
await new Promise((r) => server.listen(8796, '127.0.0.1', r));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fci-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`, '--window-size=430,932', 'about:blank'], { stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) break; } catch {} await sleep(200); }
const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
let id = 0; const pend = new Map(); const errors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params }));
  setTimeout(() => { if (pend.has(i)) { pend.delete(i); rej(new Error('timeout ' + method)); } }, 20000);
});
const evalx = async (e) => {
  const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
};
const shot = async (name) => {
  await sleep(260);
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(data, 'base64'));
};

let fails = 0;
const ok = (cond, label) => { console.log(`  ${cond ? '✓' : '✗'} ${label}`); if (!cond) fails++; };

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 2, mobile: true });

// 1) 塞安全区：优先用真 env()
let mode = 'cdp';
let insets = null;
try {
  await send('Emulation.setSafeAreaInsets', { insets: { top: TOP, bottom: BOTTOM, left: 0, right: 0 } });
  insets = { top: TOP, bottom: BOTTOM };
} catch (e) {
  mode = 'var';
}

await send('Page.navigate', { url: 'http://127.0.0.1:8796/' });
await sleep(1300);

if (mode === 'var') {
  // 退化路径：直接给变量赋值，env() 仍为 0
  await evalx(`document.body.style.setProperty('--dock-lift','${BOTTOM}px'); true`);
  await sleep(120);
}

const geom = () => evalx(`(() => {
  const q = (s) => document.querySelector(s);
  const dock = q('.dockwrap'); const strip = q('.recstrip'); const block = q('.recblock');
  const cs = getComputedStyle(document.body);
  const r = (e) => e ? e.getBoundingClientRect() : null;
  const d = r(dock), s = r(strip), b = r(block);
  const cell = strip && strip.children[0] ? +strip.children[0].getBoundingClientRect().width.toFixed(1) : null;
  return {
    vh: innerHeight,
    lift: cs.getPropertyValue('--dock-lift').trim(),
    // --dock-space 里带 calc，computedStyle 不会替你算数；量 recblock 的 padding 才是最终 px
    space: b ? getComputedStyle(block).paddingBottom : null,
    dockTop: d && +d.top.toFixed(1),
    dockBottom: d && +d.bottom.toFixed(1),
    stripTop: s && +s.top.toFixed(1),
    stripBottom: s && +s.bottom.toFixed(1),
    cell,
    blockBottom: b && +b.bottom.toFixed(1),
    gap: d && s ? +(d.top - s.bottom).toFixed(1) : null,
  };
})()`);

// 首屏没有历史时 .recblock 根本不存在。这里不造历史、不碰 IndexedDB，
// 只往 .homebody 里塞一组用**真实类名**的占位块 —— 要验的是 CSS 的账，不是图片解码。
const seedStrip = () => evalx(`(() => {
  if (document.querySelector('.recstrip')) return 'already';
  const body = document.querySelector('.homebody');
  if (!body) return 'no-homebody';
  body.classList.remove('nostrip');
  const rb = document.createElement('div');
  rb.className = 'recblock';
  rb.innerHTML = '<div class="rec-label"><span class="l">最近看过</span></div><div class="recstrip"></div>';
  const strip = rb.querySelector('.recstrip');
  for (let i = 0; i < 4; i++) {
    const d = document.createElement('div');
    d.className = 'thumb';
    d.innerHTML = '<span class="ph"></span>';
    strip.appendChild(d);
  }
  const more = document.createElement('div');
  more.className = 'thumb morecell';
  more.innerHTML = '<div class="imgstack"><i></i><i></i><i></i></div>';
  strip.appendChild(more);
  body.appendChild(rb);
  return 'seeded';
})()`);

console.log(`\n安全区探针 · 360×800 · ${mode === 'cdp' ? '真 env()（Emulation.setSafeAreaInsets）' : '退化：注入 --dock-lift'}`);
console.log('  ' + (await seedStrip()));
await sleep(120);

const g = await geom();
console.log(`  视口 ${g.vh} · --dock-lift ${g.lift} · --dock-space ${g.space}`);
console.log(`  dock ${g.dockTop}..${g.dockBottom} · 缩略图 ${g.stripTop}..${g.stripBottom}（每格 ${g.cell}）`);
console.log(`  缩略图底 → 导航顶：${g.gap}px`);

ok(Math.abs(parseFloat(g.lift) - BOTTOM) < 1.5, `导航被系统条抬起 ${BOTTOM}px（实测 --dock-lift = ${g.lift}）`);
ok(Math.abs(parseFloat(g.space) - (81 + BOTTOM)) < 1.5, `占位跟着抬：recblock 的 padding-bottom 应为 ${81 + BOTTOM}（实测 ${g.space}）`);
ok(g.gap >= 11 && g.gap <= 13, `缩略图与导航的缝 = --dock-gap 12（实测 ${g.gap}）`);
ok(g.stripBottom <= g.vh - BOTTOM - 6, `缩略图整排在系统条以上（底边 ${g.stripBottom}，系统条顶 ${g.vh - BOTTOM}）`);
ok(g.cell >= 56, `每格 ≥56（实测 ${g.cell}）`);
await shot('30-首页-安全区-修复后');

// 2) 复现旧写法：占位回到写死的 81，看探针能不能抓到
await evalx(`document.body.style.setProperty('--dock-space','calc(13px + 56px + 12px)'); true`);
await sleep(200);
const bad = await geom();
console.log(`\n  复现旧写法（--dock-space 写死 81）→ 缝 ${bad.gap}px`);
ok(bad.gap < 0, `旧写法能被探针抓到：缝变负 ${bad.gap}px（压在导航下 ${Math.abs(bad.gap)}px）`);
await shot('30b-首页-安全区-复现旧写法');

// 3) 设置页最后一行也不能钻到导航下
await evalx(`document.body.style.removeProperty('--dock-space'); true`);
await sleep(120);
await evalx(`document.querySelector('[data-act="tab-set"]').click(); true`);
await sleep(500);
const set = await evalx(`(() => {
  const sc = document.querySelector('.scroll');
  if (!sc) return { missing: 'scroll' };
  sc.scrollTop = sc.scrollHeight;
  const d = document.querySelector('.dockwrap').getBoundingClientRect();
  const rows = [...document.querySelectorAll('.scroll .row')];
  const last = rows[rows.length - 1].getBoundingClientRect();
  return { padBottom: getComputedStyle(sc).paddingBottom, lastBottom: +last.bottom.toFixed(1), dockTop: +d.top.toFixed(1), gap: +(d.top - last.bottom).toFixed(1), scrollTop: sc.scrollTop };
})()`);
await sleep(200);
console.log(`\n  设置页滚到底：最后一行底 ${set.lastBottom} · 导航顶 ${set.dockTop} · 缝 ${set.gap}px（padding-bottom ${set.padBottom}）`);
ok(set.gap >= 10, `设置页滚到底，最后一行不被导航压（缝 ${set.gap}px）`);
await shot('31-设置-安全区-滚到底');

console.log('\n控制台错误：' + (errors.length ? '\n  ' + errors.join('\n  ') : '无'));
console.log(fails ? `\n✗ ${fails} 条没过` : '\n✓ 全部通过');

chrome.kill(); server.close();
setTimeout(() => process.exit(fails ? 1 : 0), 200);
