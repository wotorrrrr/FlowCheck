// 版本号只在这里算一次，界面、APK、package.json 都跟着它走。
//
// 谁是权威：GitHub 上打的 tag。
//   当前提交正好有 tag（v1.0.1 / 1.0.1）→ 用它，号前面那个 v 不算进去。
//   没 tag（或者这台机器根本不是 git 仓库）→ 用 version.json 里的数。
//
// 所以发版流程是：先在 GitHub 上打 tag，再回本地 build，版本自己就对上，
// 不需要谁去改 state.js、build.gradle、package.json 三个地方。

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

function git(args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return '';
  }
}

// 1.0 → 10000，1.0.1 → 10001，1.2.3 → 10203
// 定的规则，别再手写 versionCode，安卓要求它只增不减，按号算就不会倒退。
export function toCode(version) {
  const [a = 0, b = 0, c = 0] = String(version)
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  return a * 10000 + b * 100 + c;
}

// 本地不是 git 仓库时，tag 只能从这儿读：
// ship.mjs 打完 tag 会写一份 `.tag-cache.json`（同时 `--from-github` 也能拉一次）。
// 为什么要这份缓存：构建不该依赖网络，断网也要能打出跟 tag 对得上的号。
const CACHE = path.join(root, '.tag-cache.json');

function readTagCache() {
  try {
    const c = JSON.parse(fs.readFileSync(CACHE, 'utf8'));
    const v = String(c.version || '').replace(/^v/, '');
    return /^\d+(\.\d+){1,2}$/.test(v) ? v : '';
  } catch {
    return '';
  }
}

export function resolveVersion() {
  const base = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
  let version = String(base.version || '1.0').replace(/^v/, '');
  let source = 'version.json';

  if (git(['rev-parse', '--is-inside-work-tree']) === '') {
    // 不是 git 仓库：先认打完 tag 时留下的缓存，没有才退回 version.json。
    // 退回 version.json 只是兜底——它跟 tag 对不上，只适合自测构建。
    const cached = readTagCache();
    if (cached) {
      return { version: cached, code: toCode(cached), source: 'tag v' + cached + '（本地缓存，这台机器不是 git 仓库）' };
    }
    return { version, code: toCode(version), source: 'version.json（这台机器还不是 git 仓库，也没缓存 tag）' };
  }

  const ok = (t) => /^\d+(\.\d+){1,2}$/.test(t);

  // 当前提交正好有 tag：这是发版构建，用它
  const exact = git(['describe', '--tags', '--exact-match', 'HEAD']).replace(/^v/, '');
  if (ok(exact)) {
    return { version: exact, code: toCode(exact), source: 'tag ' + exact };
  }

  // 打过 tag、但之后又提交了：沿用最近的 tag，别退回 version.json。
  // 退回去会让版本号比已经发出去的还小，手机上装不上（安卓不认 versionCode 变小）。
  const near = git(['describe', '--tags', '--abbrev=0']).replace(/^v/, '');
  if (ok(near)) {
    return { version: near, code: toCode(near), source: '最近 tag ' + near + '（之后还有未发版的提交）' };
  }

  return { version, code: toCode(version), source };
}

// 把算出来的版本落到三处消费方手里：界面、安卓、package.json
export function writeVersion() {
  const v = resolveVersion();

  const gen = path.join(root, 'src/app/version.gen.js');
  const genBody =
    '// 由 tools/version.mjs 生成，别手改；改版本请改 version.json 或在 GitHub 打 tag。\n' +
    `export const VERSION = '${v.version}';\n` +
    `export const VERSION_SOURCE = '${v.source.replace(/'/g, "\\'")}';\n`;
  if (!fs.existsSync(gen) || fs.readFileSync(gen, 'utf8') !== genBody) {
    fs.writeFileSync(gen, genBody);
  }

  // 安卓构建时读这个文件（build.gradle 里），省得再敲一遍号
  fs.writeFileSync(
    path.join(root, 'build-version.json'),
    JSON.stringify({ version: v.version, code: v.code }, null, 2) + '\n'
  );

  // npm 的 version 字段照旧对一下，免得以后看 package.json 被骗
  const pkgPath = path.join(root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const semver = /^\d+\.\d+\.\d+$/.test(v.version) ? v.version : v.version + '.0';
  if (pkg.version !== semver) {
    pkg.version = semver;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  }

  return v;
}

// 从 GitHub 拉一次最新 tag，写进缓存。没网时不用它——ship.mjs 打完 tag 会自己写。
export async function syncFromGithub(repo = 'wotorrrrr/FlowCheck') {
  const res = await fetch(`https://api.github.com/repos/${repo}/tags?per_page=50`, {
    headers: { 'user-agent': 'flowcheck-version', accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error('GitHub 回了 ' + res.status);
  const list = await res.json();
  const tags = (Array.isArray(list) ? list : [])
    .map((t) => String(t && t.name ? t.name : '').replace(/^v/, ''))
    .filter((v) => /^\d+(\.\d+){1,2}$/.test(v));
  if (!tags.length) throw new Error('仓库里没有可用的版本 tag');
  tags.sort((a, b) => toCode(b) - toCode(a));
  const version = tags[0];
  fs.writeFileSync(
    CACHE,
    JSON.stringify({ version, tag: 'v' + version, fetchedAt: new Date().toISOString() }, null, 2) + '\n'
  );
  return version;
}

// 直接跑：node tools/version.mjs [--from-github] [--repo=owner/name]
if (process.argv[1] && process.argv[1].endsWith('version.mjs')) {
  const argv = process.argv.slice(2);
  const repoArg = argv.find((a) => a.startsWith('--repo='));
  const repo = repoArg ? repoArg.slice('--repo='.length) : 'wotorrrrr/FlowCheck';
  if (argv.includes('--from-github')) {
    try {
      const v = await syncFromGithub(repo);
      console.log('已从 GitHub 读到最新 tag v' + v + '，写进 .tag-cache.json');
    } catch (e) {
      console.log('拉 tag 失败：' + e.message + '（没网就等 ship.mjs 打完 tag 自动写）');
      process.exitCode = 1;
    }
  }
  const v = writeVersion();
  console.log(`版本 ${v.version}  (versionCode ${v.code})  来源：${v.source}`);
}
