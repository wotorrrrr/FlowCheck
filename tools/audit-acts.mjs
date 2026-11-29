// 找出模板里挂着的按钮动作，和 main.js 里真正接住的分支做对账。
// 目的：不允许出现"看着能点、点了没反应"的按钮。
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const views = read('src/app/views.js');
const main = read('src/app/main.js');
const card = read('src/app/card.js');
const html = read('index.html');

const acts = new Set();
for (const src of [views, main, card, html]) {
  for (const m of src.matchAll(/data-act="([a-z-]+)"/g)) acts.add(m[1]);
  for (const m of src.matchAll(/act:\s*'([a-z-]+)'/g)) acts.add(m[1]);
}

const cases = new Set();
for (const m of main.matchAll(/case '([a-z-]+)':/g)) cases.add(m[1]);

// data-dlg / data-sheet / data-board 是三套独立的分支，同样对一遍
const dlg = new Set([...`${views}${main}`.matchAll(/data-dlg="([a-z]+)"/g)].map((m) => m[1]));
const dlgOk = /dataset\.dlg === 'ok'/.test(main) && /dataset\.dlg/.test(main);

const sheetItems = new Set([...`${views}${main}`.matchAll(/data-sheet="([a-z]+)"/g)].map((m) => m[1]));
// 只在 runSheet 函数体里找分支，不然会把 t.id === 'sbox' 这种也当成弹层项
const rsFrom = main.indexOf('async function runSheet');
const rsTo = main.indexOf('拖拽', rsFrom);
const runSheet = main.slice(rsFrom, rsTo > 0 ? rsTo : undefined);
const sheetDone = new Set([...runSheet.matchAll(/id === '([a-z]+)'/g)].map((m) => m[1]));

const dead = [...acts].filter((a) => !cases.has(a));
const unused = [...cases].filter((a) => !acts.has(a));
const sheetDead = [...sheetItems].filter((a) => !sheetDone.has(a));
const sheetUnused = [...sheetDone].filter((a) => !sheetItems.has(a));

const pad = (s, n) => String(s).padEnd(n, ' ');
console.log(`动作总数 ${acts.size} / 处理分支 ${cases.size}`);
console.log('');
console.log(pad('死按钮（有 data-act 但没分支）', 34), dead.length ? dead.join(' ') : '无');
console.log(pad('空分支（有分支但没入口）', 34), unused.length ? unused.join(' ') : '无');
console.log(pad('弹层项死项', 34), sheetDead.length ? sheetDead.join(' ') : '无');
console.log(pad('弹层空项', 34), sheetUnused.length ? sheetUnused.join(' ') : '无');
console.log(pad('对话框按钮', 34), dlgOk ? `有（${[...dlg].join('/')}）` : '缺处理');

const bad = dead.length + unused.length + sheetDead.length + (dlgOk ? 0 : 1);
process.exit(bad ? 1 : 0);
