// 跑真图 + 假图，逐条比对期望值。
// 用法：node test/run.mjs [额外的图片目录]

import fs from 'fs';
import path from 'path';
import { readRecipe, STATUS, modelRef } from '../src/core/read.js';

function fakeFile(p) {
  const buf = fs.readFileSync(p);
  return {
    size: buf.length,
    slice: (a, b) => {
      const s = buf.subarray(a, b);
      return { arrayBuffer: async () => s.buffer.slice(s.byteOffset, s.byteOffset + s.length) };
    },
  };
}

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const FIX = path.join(here, 'fixtures');

const CASES = [
  { f: 'a1111-jpeg.jpg', status: STATUS.FOUND, model: 'anythingV3', loras: 2, steps: 28, neg: true },
  { f: 'a1111-jpeg-desc.jpg', status: STATUS.FOUND, model: 'anythingV3', loras: 2, steps: 28, neg: true },
  { f: 'a1111-jpeg-noneg.jpg', status: STATUS.FOUND, model: 'flux1-dev', loras: 0, steps: 20, neg: false },
  { f: 'a1111-jpeg-ascii.jpg', status: STATUS.FOUND, model: 'flux1-dev', loras: 0, steps: 20, neg: false },
  { f: 'a1111-webp.webp', status: STATUS.FOUND, model: 'anythingV3', loras: 2, steps: 28, neg: true },
  { f: 'a1111-webp-xmp.webp', status: STATUS.FOUND, model: 'flux1-dev', loras: 0, steps: 20, neg: false },
  { f: 'plain-jpeg.jpg', status: STATUS.MISSING, model: null, loras: 0, steps: null, neg: false },
  { f: 'plain-webp.webp', status: STATUS.MISSING, model: null, loras: 0, steps: null, neg: false },
];

let pass = 0;
let fail = 0;
const problems = [];

function check(cond, msg) {
  if (cond) { pass++; return true; }
  fail++;
  problems.push(msg);
  return false;
}

// ARCHITECTURE.md 4.1 给的三个例子，必须一模一样
const NAMING = [
  ['krea2_v1.2_fp16.safetensors', { version: 'v1.2', family: 'krea2', precision: 'fp16' }],
  ['Anima_Base_1.0.safetensors', { version: '1.0', family: 'Anima_Base', precision: null }],
  ['my_own_model_final.safetensors', { version: null, family: 'my_own_model_final', precision: null }],
  ['Krea-2\\krea2_turbo_int8_convrot.safetensors', { version: null, family: 'krea2_turbo_convrot', precision: 'int8' }],
];

console.log('=== 底模名字拆解 ===');
for (const [name, want] of NAMING) {
  const got = modelRef(name);
  const ok = check(got.version === want.version, `版本 ${name}: 应为 ${want.version}，实际 ${got.version}`)
    && check(got.family === want.family, `家族 ${name}: 应为 ${want.family}，实际 ${got.family}`)
    && check(got.precision === want.precision, `精度 ${name}: 应为 ${want.precision}，实际 ${got.precision}`);
  console.log((ok ? '✓' : '✗'), name.padEnd(46), 'v' + got.version, '|', got.family, '|', got.precision);
}

console.log('\n=== 假图（A1111 纯文本 / 网图）===');for (const c of CASES) {
  const p = path.join(FIX, c.f);
  if (!fs.existsSync(p)) { console.log('缺失', c.f); continue; }
  const t0 = Date.now();
  const r = await readRecipe(fakeFile(p));
  const rec = r.recipe;
  const ok = check(rec.status === c.status, `${c.f}: 状态应为 ${c.status}，实际 ${rec.status}`)
    && check((rec.checkpoint ? rec.checkpoint.displayName : null) === c.model, `${c.f}: 底模应为 ${c.model}，实际 ${rec.checkpoint && rec.checkpoint.displayName}`)
    && check(rec.loras.length === c.loras, `${c.f}: 加料应为 ${c.loras} 个，实际 ${rec.loras.length}`)
    && check((rec.steps ?? null) === c.steps, `${c.f}: 步数应为 ${c.steps}，实际 ${rec.steps}`)
    && check(!!rec.negative === c.neg, `${c.f}: 反向有无不符`);

  console.log(
    (ok ? '✓' : '✗'),
    c.f.padEnd(24),
    rec.status.padEnd(11),
    (rec.checkpoint ? rec.checkpoint.displayName : '—').padEnd(14),
    'L' + rec.loras.length,
    '步' + (rec.steps ?? '—'),
    (Date.now() - t0) + 'ms',
    c.neg === !!rec.negative ? '' : '(反向不符)'
  );
}

const extraDirs = process.argv.slice(2);
for (const dir of extraDirs) {
  if (!fs.existsSync(dir)) continue;
  console.log(`\n=== 真图：${dir} ===`);
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(png|jpe?g|webp)$/i.test(e.name)) files.push(p);
    }
  })(dir);

  let found = 0;
  for (const f of files) {
    const t0 = Date.now();
    const r = await readRecipe(fakeFile(f));
    const rec = r.recipe;
    if (rec.status === STATUS.FOUND || rec.status === STATUS.PARTIAL) found++;
    check(rec.status === STATUS.FOUND, `${path.basename(f)}: 应为 found，实际 ${rec.status}`);
    check(rec.checkpoint != null, `${path.basename(f)}: 没读到底模`);
    console.log(
      (rec.status === STATUS.FOUND ? '✓' : '✗'),
      path.basename(f).padEnd(26),
      rec.status.padEnd(8),
      (rec.checkpoint ? rec.checkpoint.displayName.slice(0, 30) : '—').padEnd(31),
      'v' + (rec.checkpoint && rec.checkpoint.version ? rec.checkpoint.version : '—'),
      'L' + String(rec.loras.length).padStart(2),
      '步' + String(rec.steps ?? '—').padStart(3),
      (Date.now() - t0) + 'ms'
    );
  }
  console.log(`读通 ${found} / ${files.length}`);
}

console.log(`\n${fail === 0 ? '全部通过' : '有问题'}：${pass} 项通过，${fail} 项失败`);
if (problems.length) problems.forEach((p) => console.log('  -', p));
process.exit(fail === 0 ? 0 : 1);
