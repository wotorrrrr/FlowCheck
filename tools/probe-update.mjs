// 诊断：关于页「检查更新」的四个状态到底走到没走到。
// 用法：node tools/probe-update.mjs
//
// 为什么不用真网络：这个接口在国内时通时不通，靠它验「已是最新 / 有新版本」不可复现。
// 这里用 CDP 的 Fetch 域拦下 build-version.json，按需返回「同号 / 更高号 / 直接失败 / 慢 1.5 秒」，
// 四种状态都能确定性地走一遍，而且不用改线上文件、不用在代码里留测试开关。
// 截图画在 web/shots/ 下（该目录不进仓库）。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9345;
const URL_BASE = 'http://127.0.0.1:8793/';
const OUT = path.resolve(import.meta.dirname, '../shots');
// 当前版本从构建产物里读，不写死 —— 版本一涨这里不用跟着改
const CUR = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../build-version.json'), 'utf8'));
const NEW_VER = (() => {
  const [a, b] = String(CUR.version).split('.').map((n) => parseInt(n, 10) || 0);
  return `${a}.${b + 1}.0`;
})();
const NEW_CODE = CUR.code + 1;
const DIST = path.resolve(import.meta.dirname, '../dist');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};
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
await new Promise((r) => server.listen(8793, '127.0.0.1', r));

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.errors = [];
    this.onPaused = null;
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
      } else if (m.method === 'Fetch.requestPaused' && this.onPaused) {
        this.onPaused(m.params);
      } else if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        this.errors.push('异常：' + ((d.exception && d.exception.description) || d.text));
      } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        this.errors.push('console.error：' + m.params.args.map((a) => a.value || a.description || '').join(' '));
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
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
  }
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fcu-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
  '--no-default-browser-check', `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`, '--window-size=430,932', 'about:blank',
], { stdio: 'ignore' });

let cdp;
const fails = [];
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fails.push(msg); };

try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) break; } catch (e) { /* 还没起来 */ }
    await sleep(200);
  }
  const t = await (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(URL_BASE)}`, { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  cdp = new CDP(ws);

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
  await cdp.send('Page.navigate', { url: URL_BASE });
  await sleep(1200);

  // 拦截 build-version.json：mode 决定这次怎么回
  let mode = { kind: 'ok', body: { version: CUR.version, code: CUR.code } };
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*build-version.json*' }] });
  cdp.onPaused = async (p) => {
    const m = mode;
    if (m.kind === 'slow') await sleep(1500);
    if (m.kind === 'fail') {
      await cdp.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'ConnectionRefused' });
      return;
    }
    const body = Buffer.from(JSON.stringify(m.body)).toString('base64');
    await cdp.send('Fetch.fulfillRequest', {
      requestId: p.requestId,
      responseCode: 200,
      responseHeaders: [
        { name: 'Content-Type', value: 'application/json' },
        { name: 'Access-Control-Allow-Origin', value: '*' },
        { name: 'Cache-Control', value: 'no-store' },
      ],
      body,
    });
  };

  // 进设置页底部（关于）
  await cdp.eval(`document.querySelector('[data-act="tab-set"]').click()`);
  await sleep(400);
  await cdp.eval(`(() => { const s = document.querySelector('.scroll'); s.scrollTop = s.scrollHeight; return s.scrollTop; })()`);
  await sleep(300);
  const rightText = () => cdp.eval(`(() => {
    const row = document.querySelector('[data-act="check-upd"]');
    return row ? (row.querySelector('span.mono') || {}).textContent : null;
  })()`);
  const blockText = () => cdp.eval(`(() => {
    const row = document.querySelector('[data-act="check-upd"]');
    const next = row && row.nextElementSibling;
    return next && next.classList.contains('row') ? next.textContent.replace(/\\s+/g, ' ').trim() : '';
  })()`);
  const shellKind = () => cdp.eval(`(() => {
    const b = document.querySelector('.updblock');
    if (!b) return 'none';
    if (b.querySelector('[data-act="open-release"]')) return 'button';
    if (b.querySelector('a[href*="releases"]')) return 'link';
    return 'none';
  })()`);

  console.log(`\n壳：网页（真浏览器，S.native = false）· 当前版本 ${CUR.version}（code ${CUR.code}）· 假造的更高版本 ${NEW_VER}（code ${NEW_CODE}）`);

  // ① 没查过
  const idle = await rightText();
  ok(/检查更新|Check for updates/.test(idle || ''), `没查过时右侧是「检查更新」（实测：${idle}）`);
  await cdp.shot('22-检查更新-未查');

  // ② 检查中：慢 1.5 秒回，先看到「正在查…」
  mode = { kind: 'slow', body: { version: CUR.version, code: CUR.code } };
  await cdp.eval(`document.querySelector('[data-act="check-upd"]').click()`);
  await sleep(400);
  const checking = await rightText();
  ok(/正在查|Checking/.test(checking || ''), `检查中右侧换「正在查…」（实测：${checking}）`);
  const noOverlay = await cdp.eval(`!document.getElementById('ovl').classList.contains('on') && !document.querySelector('.dialog.on')`);
  ok(noOverlay, '检查中不弹层、不蒙层（页面上没有 overlay/dialog 打开）');
  await cdp.shot('22b-检查更新-检查中');
  await sleep(1800);

  // ③ 已是最新：远端 code 与当前一致
  mode = { kind: 'ok', body: { version: CUR.version, code: CUR.code } };
  await cdp.eval(`document.querySelector('[data-act="check-upd"]').click()`);
  await sleep(600);
  const latest = await rightText();
  ok(/已是最新|Up to date/.test(latest || ''), `同号时落「已是最新版本」（实测：${latest}）`);
  ok((await cdp.eval(`!document.querySelector('.updblock')`)), '已是最新时不展开任何内容');
  await cdp.shot('22c-检查更新-已是最新');

  // ④ 有新版本：远端 code 比当前大（不动线上文件，也不动代码里的判断）
  mode = { kind: 'ok', body: { version: NEW_VER, code: NEW_CODE } };
  await cdp.eval(`document.querySelector('[data-act="check-upd"]').click()`);
  await sleep(600);
  const hasNew = await rightText();
  const blk = await blockText();
  ok(/有新版本|Update available/.test(hasNew || ''), `高号时右侧换「有新版本」（实测：${hasNew}）`);
  ok(blk.includes(NEW_VER), `展开块里带新版本号 ${NEW_VER}（实测：${blk.slice(0, 40)}…）`);
  ok(/浏览器|browser/.test(blk), '展开块里有一行「下载和安装都在浏览器里完成」');
  const kind = await shellKind();
  ok(kind === 'link', `网页壳出的是链接不是按钮（实测：${kind}）`);
  await cdp.shot('22d-检查更新-新版-网页');

  // ⑤ 连不上：请求直接失败
  mode = { kind: 'fail' };
  await cdp.eval(`document.querySelector('[data-act="check-upd"]').click()`);
  await sleep(700);
  const failBlk = await blockText();
  const backIdle = await rightText();
  ok(/没连上|Could not reach/.test(failBlk), `失败落「没连上，稍后再试」（实测：${failBlk.slice(0, 30)}…）`);
  ok(/build-version\.json/.test(failBlk), '失败时给出可复制的地址');
  ok(/检查更新|Check for updates/.test(backIdle || ''), `失败后右侧回到「检查更新」，可以再点（实测：${backIdle}）`);
  const noErrWords = !/错误|失败|error|failed|失败/i.test(failBlk);
  ok(noErrWords, '文案里没有「网络错误 / 请求失败」这类词');
  await cdp.shot('22e-检查更新-连不上');

  console.log('\n控制台错误：' + (cdp.errors.length ? '\n  ' + cdp.errors.join('\n  ') : '无'));

  // 「按钮 vs 链接」这处差异在浏览器里伪不出来（@capacitor/core 会把 window.Capacitor 覆盖掉），
  // 直接在 Node 里渲染同一个模板比：S.native 两种取值各出一份设置页 HTML。
  console.log('\n两种壳的入口（模板级，S.native 分别取 false / true）');
  const views = await import(pathToFileURL(path.resolve(import.meta.dirname, '../src/app/views.js')).href);
  const { S } = await import(pathToFileURL(path.resolve(import.meta.dirname, '../src/app/state.js')).href);
  const page = (native) => {
    S.native = native;
    S.upd = { state: 'new', version: NEW_VER };
    return views.V.settings();
  };
  const webHtml = page(false);
  const apkHtml = page(true);
  ok(webHtml.includes('releases/latest') && !webHtml.includes('data-act="open-release"'),
    '网页壳：给「去 GitHub 下载」链接，没有按钮');
  ok(webHtml.includes('去 GitHub 下载') && webHtml.includes('下载和安装都在浏览器里完成'),
    '网页壳文案：去 GitHub 下载 + 下载和安装都在浏览器里完成');
  ok(apkHtml.includes('data-act="open-release"') && !apkHtml.includes('releases/latest'),
    'APK 壳：给「用浏览器打开」按钮（走 Browser.open），不摆裸链接');
  ok(apkHtml.includes('用浏览器打开') && apkHtml.includes('下载和安装都在浏览器里完成'),
    'APK 壳文案：用浏览器打开 + 下载和安装都在浏览器里完成');
} catch (e) {
  console.log('出错：', e.message);
  process.exitCode = 1;
} finally {
  try { chrome.kill(); } catch (e) { /* 忽略 */ }
  try { server.close(); } catch (e) { /* 忽略 */ }
  console.log(fails.length ? `\n${fails.length} 项没通过` : '\n全部通过');
  setTimeout(() => process.exit(fails.length || process.exitCode ? 1 : 0), 300);
}
