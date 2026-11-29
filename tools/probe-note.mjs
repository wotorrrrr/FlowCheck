// 诊断：备注到底能不能编辑。
// 走真实交互：放图 → 进结果页 → 点备注 → 打字 → 确定，每步打印现场状态。
// 用法：node tools/probe-note.mjs

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9334;
const URL_BASE = 'http://127.0.0.1:8789/';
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
await new Promise((r) => server.listen(8789, '127.0.0.1', r));

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.events = [];
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
      } else if (m.method) this.events.push(m);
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
  async shot(name) {
    const r = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const dir = path.resolve(import.meta.dirname, "../shots");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name + ".png"), Buffer.from(r.data, "base64"));
    console.log("  截图", name + ".png");
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
    return r.result && r.result.value;
  }
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fcp-'));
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
    console.log('等 Chrome 起来', i);
    await sleep(200);
  }
  throw new Error('Chrome 没起来');
}

const out = [];
const say = (s) => { out.push(s); console.log(s); };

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
  await sleep(1400);

  const drop = (file) => cdp.eval(`(async () => {
    const res = await fetch('${file}');
    const blob = await res.blob();
    const f = new File([blob], '${file.split('/').pop()}', { type: blob.type, lastModified: Date.now() });
    const dt = new DataTransfer();
    dt.items.add(f);
    document.getElementById('shell').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return f.size;
  })()`);

  // 先切深色，这是产品的主视觉
  await cdp.eval(`(() => { document.querySelector('[data-act="tab-set"]').click(); return true; })()`);
  await sleep(300);
  await cdp.eval(`(() => { document.querySelector('[data-act="skin"][data-arg="dark"]').click(); return true; })()`);
  await sleep(300);
  await cdp.eval(`(() => { document.querySelector('[data-act="tab-home"]').click(); return true; })()`);
  await sleep(400);

  await drop('fx/a1111-jpeg.jpg');  await sleep(2200);

  say('=== ① 结果页上备注块长什么样 ===');
  say(await cdp.eval(`(() => {
    const cards = [...document.querySelectorAll('[data-act="edit-note"]')];
    return JSON.stringify(cards.map(el => ({
      tag: el.tagName, cls: el.className, act: el.dataset.act,
      text: (el.textContent || '').trim().slice(0, 30),
      pointer: getComputedStyle(el).pointerEvents,
      w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height),
    })), null, 1);
  })()`));

  say('=== ② 点一下备注卡片（真实点击，打在最上层元素上）===');
  say(await cdp.eval(`(() => {
    const card = document.querySelector('[data-act="edit-note"]');
    if (!card) return '没有备注块';
    const r = card.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const top = document.elementFromPoint(x, y);
    return JSON.stringify({
      卡片位置: [Math.round(x), Math.round(y)],
      该点最上层元素: top ? top.tagName + '.' + top.className : null,
      最上层是否在卡片内: top ? card.contains(top) : false,
      最上层最近动作: top && top.closest('[data-act]') ? top.closest('[data-act]').dataset.act : null,
    }, null, 1);
  })()`));

  const cardSel = `[...document.querySelectorAll('[data-act="edit-note"]')].find(e => e.tagName === 'DIV')`;
  await cdp.eval(`(() => { const c = ${cardSel}; if (!c) throw new Error('没找到备注卡'); c.click(); return true; })()`);
  await sleep(400);

  say('=== ③ 点完弹窗状态 ===');
  say(await cdp.eval(`(() => {
    const ovl = document.getElementById('ovl'), dlg = document.getElementById('dlg'), inp = document.getElementById('dinput');
    const cs = (e) => e ? getComputedStyle(e) : null;
    return JSON.stringify({
      ovl: ovl ? ovl.className : '(没有 #ovl)',
      dlg: dlg ? dlg.className : '(没有 #dlg)',
      dlgHTML: dlg ? dlg.innerHTML.replace(/\\s+/g,' ').slice(0,180) : null,
      输入框存在: !!inp,
      输入框值: inp ? inp.value : null,
      输入框属性: inp ? { placeholder: inp.placeholder, readonly: inp.readOnly, disabled: inp.disabled } : null,
      输入框样式: inp ? { pointer: cs(inp).pointerEvents, userSelect: cs(inp).userSelect, zIndex: cs(inp).zIndex, opacity: cs(inp).opacity, display: cs(inp).display, height: cs(inp).height } : null,
      输入框尺寸: inp ? [Math.round(inp.getBoundingClientRect().width), Math.round(inp.getBoundingClientRect().height)] : null,
      焦点在哪: document.activeElement ? document.activeElement.tagName + '#' + document.activeElement.id : null,
    }, null, 1);
  })()`));

  say('=== ④ 试着往输入框里打字 ===');
  await cdp.eval(`(() => { const i = document.getElementById('dinput'); if (i) i.focus(); return true; })()`);
  try { await cdp.send('Input.insertText', { text: '测试备注ABC' }); } catch (e) { say('insertText 失败: ' + e.message); }
  await sleep(200);
  say(await cdp.eval(`(() => { const i = document.getElementById('dinput'); return i ? '输入后 value=' + JSON.stringify(i.value) : '输入框没了'; })()`));

  await cdp.shot('20-备注-弹窗');

  say('=== ⑤ 点「确定」看是否保存 ===');
  await cdp.eval(`(() => { const ok = document.querySelector('[data-dlg="ok"]'); if (ok) ok.click(); return !!ok; })()`);
  await sleep(700);
  say(await cdp.eval(`(() => {
    const card = [...document.querySelectorAll('[data-act="edit-note"]')].find(e => e.tagName === 'DIV');
    const ovl = document.getElementById('ovl');
    const toast = document.getElementById('toast');
    return JSON.stringify({ 弹窗还开着: ovl ? ovl.className.includes('on') : null, 备注区文字: card ? card.textContent.trim() : null, 提示: toast ? toast.textContent : null }, null, 1);
  })()`));
} catch (e) {
  say('出错: ' + e.message);
} finally {
  chrome.kill();
  server.close();
  fs.writeFileSync(path.join(os.tmpdir(), 'probe-note.txt'), out.join('\n'), 'utf8');
  process.exit(0);
}
