// 用无头 Chrome 真的把界面跑一遍，顺便截图。
// 直接驱动 CDP，不装 playwright，省 300MB 依赖。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9333;
const URL_BASE = 'http://127.0.0.1:8788/';
const OUT = path.resolve(import.meta.dirname, '../shots');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 自带一个静态服务：外部起后台进程会被沙箱收走
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};
const DIST = path.resolve(import.meta.dirname, '../dist');
// 测试素材不在 dist 里（构建会清空），走 /fx/ 前缀直接读 test/fixtures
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
await new Promise((r) => server.listen(8788, '127.0.0.1', r));

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.events = [];
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
      } else if (m.method) {
        this.events.push(m);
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
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error((d.exception && d.exception.description) || d.text);
    }
    return r.result && r.result.value;
  }
  async shot(name) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
    console.log('  截图', name + '.png');
  }
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-'));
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
    } catch (e) { /* 还没起来 */ }
    await sleep(200);
  }
  throw new Error('Chrome 没起来');
}

const errors = [];
let cdp;

try {
  const v = await waitVersion();
  console.log('Chrome', v.Browser);

  const t = await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(URL_BASE)}`, { method: 'PUT' });
  const target = await t.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  cdp = new CDP(ws);

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
  await cdp.send('Page.navigate', { url: URL_BASE });
  await sleep(1300);

  const click = (sel) => cdp.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('找不到 ' + ${JSON.stringify(sel)}); el.click(); return true; })()`);
  const scrollEnd = () => cdp.eval(`(() => { const s = document.querySelector('.scroll'); if (s) s.scrollTop = s.scrollHeight; return s ? s.scrollTop : 0; })()`);
  const drop = (file) => cdp.eval(`(async () => {
    const res = await fetch('${file}');
    const blob = await res.blob();
    const f = new File([blob], '${file.split('/').pop()}', { type: blob.type, lastModified: Date.now() });
    const dt = new DataTransfer();
    dt.items.add(f);
    document.getElementById('shell').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return f.size;
  })()`);

  // 弹窗两颗数：危险按钮不该看得见描边（透明 = 视觉 0），弹窗底要比卡片提一档并带投影（P-04 判据）
  const dlgGeo = () => cdp.eval(`(() => {
    const ok = document.querySelector('#dlg .ok');
    const dlg = document.getElementById('dlg');
    if (!ok || !dlg) return { missing: true };
    const a = getComputedStyle(ok), b = getComputedStyle(dlg);
    const hidden = /rgba\\(0, 0, 0, 0\\)|transparent/.test(a.borderTopColor);
    return {
      dangerBtnBorder: hidden ? '0（1px 透明）' : a.borderTopWidth + ' ' + a.borderTopColor,
      dangerBtnBg: a.backgroundColor,
      dialogBg: b.backgroundColor,
      dialogShadow: /none/.test(b.boxShadow) ? 'none' : 'has',
    };
  })()`);

  // 先切深色：这是产品的主视觉
  await click('[data-act="tab-set"]');
  await sleep(300);
  await click('[data-act="skin"][data-arg="dark"]');
  await sleep(300);
  await click('[data-act="tab-home"]');
  await sleep(400);
  await cdp.shot('01-首页');

  // D-50：空首页（还没有任何历史）时，选图区不能被浮起导航压住。
  // 之前把让位只写在缩略图行上，没历史就没有那一行，加号就掉到导航底下。
  const emptyHome = async (tag) => {
    const g = await cdp.eval(`(() => {
      const p = document.querySelector('.picker').getBoundingClientRect();
      const d = document.querySelector('.dockwrap').getBoundingClientRect();
      return { pickerBottom: Math.round(p.bottom), dockTop: Math.round(d.top), gap: Math.round(d.top - p.bottom) };
    })()`);
    console.log('  ' + tag + ' 空首页：', JSON.stringify(g));
    if (g.gap < 8) throw new Error(tag + ' 空首页加号被导航挡住：' + JSON.stringify(g));
  };
  await emptyHome('430×932');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 2, mobile: true });
  await cdp.send('Page.reload', { ignoreCache: false });
  await sleep(1300);
  await emptyHome('375×667');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
  await cdp.send('Page.reload', { ignoreCache: false });
  await sleep(1300);

  console.log('drop 有配方', await drop('fx/a1111-jpeg.jpg'));
  await sleep(380);
  await cdp.shot('02-读图中');
  await sleep(1700);
  await cdp.shot('03-结果-上半');
  await click('[data-act="toggle-params"]');
  await sleep(300);
  await scrollEnd();
  await sleep(300);
  await cdp.shot('04-结果-下半');

  // 更多弹层 + 生成参数卡（真的走一次下载）
  const DL = path.join(OUT, 'downloads');
  fs.mkdirSync(DL, { recursive: true });
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
  await cdp.eval(`document.querySelector('.scroll').scrollTop = 0`);
  await sleep(200);
  await click('[data-act="sheet-result"]');
  await sleep(400);
  await cdp.shot('04b-更多弹层');
  // 深色下的删除框（P-04：按钮边框 0、弹窗浮起来）
  await cdp.eval(`document.querySelector('[data-sheet="del"]').click()`);
  await sleep(350);
  console.log('  删除框（深色）：', JSON.stringify(await dlgGeo()));
  await cdp.shot('04c-删除弹窗-深色');
  await cdp.eval(`document.querySelector('[data-dlg="no"]').click()`);
  await sleep(300);
  await click('[data-act="sheet-result"]');
  await sleep(400);
  await cdp.eval(`document.querySelector('[data-sheet="card"]').click()`);
  await sleep(2000);
  const files = fs.readdirSync(DL);
  console.log('  下载目录：', files.length ? files.join(', ') : '（空）');

  // 保存 → 没有板先进新建流程
  await click('[data-act="save"]');
  await sleep(400);
  await cdp.shot('05-新建图板弹窗');
  await cdp.eval(`document.getElementById('dinput').value = '晨雾与站台'`);
  await click('[data-dlg="ok"]');
  await sleep(1500);
  await cdp.shot('06-图板页');
  await cdp.eval(`document.querySelector('[data-act="open-board"]').click()`);
  await sleep(500);
  await cdp.shot('06b-板内');
  await click('[data-act="back"]');
  await sleep(300);

  // 再看一次保存弹层（这时有板了）
  await click('[data-act="tab-home"]');
  await sleep(300);
  await drop('fx/a1111-jpeg.jpg');
  await sleep(1800);
  await click('[data-act="save"]');
  await sleep(400);
  await cdp.shot('07-保存到图板');
  await cdp.eval(`document.getElementById('ovl').click()`);
  await sleep(250);
  await click('[data-act="back"]');
  await sleep(300);

  // 两档屏高的首屏（P-02 验收）：375×667 = 小屏 SE，430×932 = 大屏 Pro Max。
  // 量的是「缩略图整排可见、与导航的间距、每格是不是正方形」—— 被压扁或贴脸就是骨架没落对。
  const view = [[375, 667, '20-首页-375x667'], [430, 932, '21-首页-430x932']];
  for (const [w, h, tag] of view) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    await cdp.send('Page.reload', { ignoreCache: false });
    await sleep(1500);
    const g = await cdp.eval(`(() => {
      const strip = document.querySelector('.recstrip');
      const dock = document.querySelector('.dockwrap');
      const pick = document.querySelector('.picker');
      const body = document.querySelector('.homebody');
      if (!strip || !dock || !pick) return { missing: true };
      const cells = [...strip.children].map((e) => {
        const r = e.getBoundingClientRect();
        return Math.round(r.width) + '×' + Math.round(r.height);
      });
      const s = strip.getBoundingClientRect(), d = dock.getBoundingClientRect(), p = pick.getBoundingClientRect();
      return {
        cells, gapToDock: Math.round(d.top - s.bottom),
        picker: Math.round(p.width) + '×' + Math.round(p.height),
        firstScreenOverflow: body.scrollHeight - body.clientHeight,
        vh: innerHeight,
      };
    })()`);
    console.log('  ' + tag + ' 首屏：', JSON.stringify(g));
    await cdp.shot(tag);
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 430, height: 932, deviceScaleFactor: 2, mobile: true });
  await cdp.send('Page.reload', { ignoreCache: false });
  await sleep(1500);

  // D-50 端到端：清空历史只抹痕迹，图板里的图必须还在，由用户自己去图板里删
  await drop('fx/a1111-jpeg.jpg');
  await sleep(1700);
  await click('[data-act="back"]');
  await sleep(300);
  await click('[data-act="open-history"]');
  await sleep(400);
  await click('[data-act="clear-hist"]');
  await sleep(350);
  await click('[data-dlg="ok"]');
  await sleep(700);
  const afterClear = await cdp.eval(`(() => ({
    empty: !!document.querySelector('.hollow'),
    rows: document.querySelectorAll('[data-act="open-shot"]').length,
  }))()`);
  console.log('  清空历史后：', JSON.stringify(afterClear));
  await click('[data-act="back"]');
  await sleep(300);
  await click('[data-act="tab-boards"]');
  await sleep(400);
  await click('[data-act="open-board"]');
  await sleep(500);
  const boardCount = await cdp.eval(`document.querySelectorAll('.masonry .thumb').length`);
  console.log('  清空历史后图板里的图：', boardCount);
  if (!afterClear.empty || afterClear.rows !== 0 || boardCount !== 1) {
    throw new Error('清空历史把图板里的图删了：' + JSON.stringify({ afterClear, boardCount }));
  }
  await click('[data-act="back"]');
  await sleep(300);
  await click('[data-act="tab-home"]');
  await sleep(300);
  // 历史被清空了，后面的删除弹层检查还要一条"有配方"的历史，补回来
  await drop('fx/a1111-jpeg.jpg');
  await sleep(1700);
  await click('[data-act="back"]');
  await sleep(300);

  // 无配方
  await sleep(300);
  console.log('drop 无配方', await drop('fx/plain-jpeg.jpg'));
  await sleep(1900);
  await cdp.shot('08-无配方');

  await click('[data-act="back"]');
  await sleep(300);
  await click('[data-act="open-history"]');
  await sleep(500);
  await cdp.shot('09-历史');

  await click('[data-act="back"]');
  await sleep(300);
  await click('[data-act="tab-boards"]');
  await sleep(400);
  await cdp.shot('10-图板');

  // 搜索：图板页右上角放大镜 → 敲字 → 结果分「图板 / 图片」两块
  await click('[data-act="open-search"]');
  await sleep(400);
  await cdp.shot('10b-搜索-空');
  const typing = async (v) => {
    await cdp.eval(`(() => {
      const i = document.getElementById('sbox');
      i.focus(); i.value = ${JSON.stringify(v)};
      i.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(420);
  };
  const countHits = () => cdp.eval(`({
    boards: document.querySelectorAll('#sres .card .row').length,
    shots: document.querySelectorAll('#sres .sgrid .thumb').length,
    none: /没有找到|Nothing found/.test((document.getElementById('sres') || {}).textContent || '')
  })`);
  for (const [q, tag] of [['站台', '10c-搜索-图板名'], ['anything', '10d-搜索-底模名'], ['zzz不存在', '10e-搜索-空结果']]) {
    await typing(q);
    console.log(`  搜「${q}」：`, JSON.stringify(await countHits()));
    await cdp.shot(tag);
  }
  await click('[data-act="search-clear"]');
  await sleep(300);
  const cleared = await cdp.eval(`({ v: document.getElementById('sbox').value, hint: /敲个字|Try a word/.test(document.getElementById('sres').textContent) })`);
  console.log('  清空后：', JSON.stringify(cleared));
  // 点一条搜索结果，看能不能真的进去
  await typing('anything');
  await cdp.eval(`(() => { const a = document.querySelector('#sres .sgrid .thumb'); if (a) a.click(); return !!a; })()`);
  await sleep(600);
  const opened = await cdp.eval(`({ view: !!document.querySelector('.hero'), chart: !!document.querySelector('.ltrack') })`);
  console.log('  点搜索结果进结果页：', JSON.stringify(opened));
  await click('[data-act="back"]');
  await sleep(400);
  await click('[data-act="back"]');
  await sleep(300);

  await click('[data-act="tab-set"]');
  await sleep(400);
  await cdp.shot('11-设置-深色');
  await scrollEnd();
  await sleep(300);
  await cdp.shot('11b-设置-关于');
  await cdp.eval(`document.querySelector('.scroll').scrollTop = 0`);
  await sleep(200);

  await click('[data-act="skin"][data-arg="light"]');
  await sleep(400);
  await cdp.shot('12-设置-浅色');
  await click('[data-act="tab-home"]');
  await sleep(400);
  await cdp.shot('13-首页-浅色');

  // 浅色下的删除框：和深色同一套量法，深浅各弹一次才算验完（P-04）。
  // 挑一张「有配方」的（带圆点那格），否则会进无配方页，那儿没有删除弹层。
  await cdp.eval(`(() => {
    const list = [...document.querySelectorAll('.recstrip [data-act="open-shot"]')];
    const el = list.find((e) => e.querySelector('.dot:not(.off)')) || list[0];
    el.click();
  })()`);
  await sleep(800);
  await click('[data-act="sheet-result"]');
  await sleep(400);
  await cdp.eval(`document.querySelector('[data-sheet="del"]').click()`);
  await sleep(350);
  console.log('  删除框（浅色）：', JSON.stringify(await dlgGeo()));
  await cdp.shot('13b-删除弹窗-浅色');
  await cdp.eval(`document.querySelector('[data-dlg="no"]').click()`);
  await sleep(250);
  await cdp.eval(`document.getElementById('ovl').click()`);
  await sleep(300);
  await click('[data-act="back"]');
  await sleep(350);

  await click('[data-act="tab-set"]');
  await sleep(300);
  await cdp.eval(`(() => { const rows = [...document.querySelectorAll('[data-act="to-explain"]')]; rows[rows.length-1].click(); })()`);
  await sleep(500);
  await cdp.shot('14-说明');

  // 英文：同一批屏换语言，看排版和断行
  await click('[data-act="back"]');
  await sleep(300);
  await click('[data-act="tab-set"]');
  await sleep(300);
  await click('[data-act="lang"][data-arg="en"]');
  await sleep(400);
  await cdp.shot('16-设置-英文-浅色');
  await click('[data-act="skin"][data-arg="dark"]');
  await sleep(300);
  await cdp.shot('16b-设置-英文-深色');
  await scrollEnd();
  await sleep(300);
  await cdp.shot('16c-设置-英文-关于');
  await cdp.eval(`document.querySelector('.scroll').scrollTop = 0`);
  await sleep(200);
  await click('[data-act="tab-home"]');
  await sleep(400);
  await cdp.shot('17-首页-英文');
  // 第一张是没配方的对照图，取第二张有配方的
  await cdp.eval(`(() => { const a = document.querySelectorAll('.recstrip [data-act="open-shot"]'); (a[1] || a[0]).click(); })()`);
  await sleep(600);
  await cdp.shot('18-结果-英文');
  await click('[data-act="toggle-params"]');
  await sleep(300);
  await cdp.eval(`document.querySelector('.scroll').scrollTop = 9999`);
  await sleep(300);
  await cdp.shot('18b-结果-英文-参数');
  await cdp.eval(`document.querySelector('.scroll').scrollTop = 0`);
  await sleep(200);
  await click('[data-act="sheet-result"]');
  await sleep(400);
  await cdp.shot('18c-弹层-英文');
  await cdp.eval(`document.getElementById('ovl').click()`);
  await sleep(250);
  await click('[data-act="back"]');
  await sleep(300);
  await click('[data-act="tab-boards"]');
  await sleep(400);
  await cdp.shot('19-图板-英文');

  // 英文下的搜索框：placeholder 更长，看会不会挤
  await click('[data-act="open-search"]');
  await sleep(450);
  await cdp.shot('19b-搜索-英文-空');
  await cdp.eval(`(() => {
    const i = document.getElementById('sbox');
    i.value = 'anything';
    i.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(420);
  await cdp.shot('19c-搜索-英文-命中');
  await click('[data-act="back"]');
  await sleep(300);

  // 断网验证：Service Worker 有没有真的把整页钉在本地
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await cdp.send('Page.reload', { ignoreCache: false });
  await sleep(1800);
  const offlineOk = await cdp.eval(`(() => ({
    brand: (document.querySelector('.top .brand') || {}).textContent || '',
    hasPicker: !!document.querySelector('.picker'),
    shots: (document.querySelectorAll('.thumb').length)
  }))()`);
  console.log('  断网后页面：', JSON.stringify(offlineOk));
  await cdp.shot('15-断网');

  for (const e of cdp.events) {
    if (e.method === 'Runtime.exceptionThrown') {
      const d = e.params.exceptionDetails;
      errors.push('异常：' + ((d.exception && d.exception.description) || d.text));
    }
    if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') {
      errors.push('console.error：' + e.params.args.map((a) => a.value || a.description || '').join(' '));
    }
    if (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') {
      errors.push('日志：' + e.params.entry.text);
    }
  }
  console.log('\n控制台错误：' + (errors.length ? '\n  ' + errors.join('\n  ') : '无'));
} catch (e) {
  console.log('出错：', e.message);
  process.exitCode = 1;
} finally {
  try { chrome.kill(); } catch (e) { /* 忽略 */ }
  try { server.close(); } catch (e) { /* 忽略 */ }
  setTimeout(() => process.exit(process.exitCode || 0), 300);
}
