// 本地预览用的小服务器。不能直接双击 dist/index.html 打开 ——
// file:// 下浏览器不给用 IndexedDB 和 Service Worker，功能会缺一半。
// 用法：npm run serve   然后打开 http://127.0.0.1:8788/

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const DIST = path.resolve(import.meta.dirname, 'dist');
const PORT = Number(process.env.PORT || 8788);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('还没有 dist/，先跑 npm run build');
  process.exit(1);
}

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let file = path.join(DIST, decodeURIComponent(u.pathname));
  if (u.pathname === '/' || u.pathname === '') file = path.join(DIST, 'index.html');
  if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('没有这个文件'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(buf);
  });
}).listen(PORT, '127.0.0.1', () => {
  console.log('打开 http://127.0.0.1:' + PORT + '/');
});
