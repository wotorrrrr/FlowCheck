// 静态自检：找出「点了没反应」和「图标是空的」这两类低级错误。
// 这两类在浏览器里不会报错，只会静默失效，所以必须机器扫一遍。

import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const iconsSrc = read('src/app/icons.js');
const iconNames = new Set([...iconsSrc.matchAll(/^\s{2}([a-z_]+):\s*'/gm)].map((m) => m[1]));

const views = read('src/app/views.js');
const main = read('src/app/main.js');

let bad = 0;
const fail = (msg) => { console.log('  ✗ ' + msg); bad++; };

// 1. 图标
const usedIcons = new Set();
for (const m of (views + main).matchAll(/M\('([a-z_]+)'/g)) usedIcons.add(m[1]);
for (const n of usedIcons) if (!iconNames.has(n)) fail(`图标不存在：${n}`);

// 2. data-act → switch 分支
const acts = new Set();
for (const m of views.matchAll(/data-act="([a-z-]+)"/g)) acts.add(m[1]);
const cases = new Set([...main.matchAll(/case '([a-z-]+)':/g)].map((m) => m[1]));
for (const a of acts) if (!cases.has(a)) fail(`按钮动作没有实现：${a}`);

// 3. data-sheet → runSheet
const sheets = new Set([...main.matchAll(/data-sheet="([a-z]+)"/g)].map((m) => m[1]));
const handled = new Set([
  ...[...main.matchAll(/id === '([a-z]+)'/g)].map((m) => m[1]),
  ...[...main.matchAll(/if \(id === '([a-z]+)'\)/g)].map((m) => m[1]),
]);
for (const s of sheets) if (!handled.has(s)) fail(`弹层项没有实现：${s}`);

// 4. 导出/导入是否对得上
const coreFiles = fs.readdirSync(path.join(root, 'src/core'));
for (const f of coreFiles) {
  const src = read('src/core/' + f);
  for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*'\.\/([a-z0-9]+)\.js'/g)) {
    const target = read('src/core/' + m[2] + '.js');
    for (const name of m[1].split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
      const re = new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|class)\\s+${name}\\b|export\\s*\\{[^}]*\\b${name}\\b`);
      if (!re.test(target)) fail(`${f} 导入了 ${name}，但 ${m[2]}.js 没导出`);
    }
  }
}

console.log(`图标 ${usedIcons.size} 个 / 按钮动作 ${acts.size} 个 / 弹层项 ${sheets.size} 个`);
console.log(bad ? `\n${bad} 个问题` : '\n全部对得上');
process.exit(bad ? 1 : 0);
