// 打包：把样式和脚本全部内联进一个 index.html。
// 为什么内联：整个程序只有一个文件，离线缓存、发给别人、塞进 APK 都只需要管这一个文件。

import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { writeVersion } from './tools/version.mjs';

const root = path.resolve(import.meta.dirname);
const dist = path.join(root, 'dist');

// 先定版本：有 tag 用 tag，没有用 version.json。界面和 APK 都吃这一个数。
const ver = writeVersion();

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

const res = await esbuild.build({
  entryPoints: [path.join(root, 'src/app/main.js')],
  bundle: true,
  format: 'iife',
  target: ['es2020', 'chrome90', 'safari14'],
  minify: true,
  write: false,
  outdir: dist,
  legalComments: 'none',
  charset: 'utf8',
  logLevel: 'info',
});

let js = '';
let css = '';
for (const f of res.outputFiles) {
  if (f.path.endsWith('.css')) css = f.text;
  else js = f.text;
}

// </script> 若出现在字符串里会提前闭合脚本，转义掉
js = js.replace(/<\/script/gi, '<\\/script');

const tpl = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const stamp = `<!-- 构建于 ${new Date().toISOString()} -->`;
const html = tpl
  .replace('/*__CSS__*/', () => css)
  .replace('/*__JS__*/', () => js)
  .replace('</head>', () => stamp + '\n</head>');

fs.writeFileSync(path.join(dist, 'index.html'), html);

// 静态资源
const pub = path.join(root, 'public');
for (const name of fs.readdirSync(pub)) {
  const from = path.join(pub, name);
  const to = path.join(dist, name);
  fs.cpSync(from, to, { recursive: true });
}

const kb = (n) => (n / 1024).toFixed(1) + ' KB';
console.log('');
console.log('dist/index.html ' + kb(Buffer.byteLength(html)) + '  (脚本 ' + kb(js.length) + ' / 样式 ' + kb(css.length) + ')');
console.log('版本 ' + ver.version + '（' + ver.source + '）');
console.log('已就绪：dist/');
