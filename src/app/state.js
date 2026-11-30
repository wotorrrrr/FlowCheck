// 全部界面状态。渲染是「整页重画」，409 个小屏页面，这样最不容易出错。
export const S = {
  view: 'home',
  stack: [],
  d: {},
  params: false,
  promptOpen: false,
  negOpen: false,
  grid: true,
  chip: 'all',
  q: '',
  skin: 'dark',
  mono: true,
  lang: 'zh',
  shots: [],
  boards: [],
  current: null,
  cache: { count: 0, bytes: 0 },
  pending: null,
  parseStep: 0,
  // 检查更新：idle 没查过 / checking 正在查 / latest 已是最新 / new 有新版本 / fail 连不上
  upd: { state: 'idle' },
  standalone: false,
  native: false,
};

// 版本号不在这里写死：由 tools/version.mjs 按 GitHub tag（或 version.json）生成到 version.gen.js。
// 界面从 state.js 拿到它，所以引用处不用改。
export { VERSION } from './version.gen.js';

// 关于页署的名字。改这一处就够，界面 / meta / package.json 都从这里对。
export const AUTHOR = 'wotor';

// 源码地址。仓库建好后填这里，关于页会自动多一行「源码」；
// 留空就整行不出现，不会出现点不开的死链。
// 显示名和 GitHub 账号是两件事：署名可以随便，账号少一个字母就是 404。
export const GH_USER = 'wotorrrrr';

// 仓库地址。用用户实际建的仓库名 FlowCheck（大小写照抄，别改成小写）。
export const REPO = `https://github.com/${GH_USER}/FlowCheck`;

// 检查更新读的那一份：仓库根的 build-version.json（npm run build 自动写，push 即更新）。
// 为什么不用 Release 附件：要人工上传，会漏；Pages 不伺服仓库根的 json（实测返回 404 HTML）。
// 见 DECISIONS D-41 第 6 条。比对里面的 code（整数），不比字符串版本号。
export const UPD_URL = `https://raw.githubusercontent.com/${GH_USER}/FlowCheck/main/build-version.json`;

// 有新版本时去这儿下载。下载和安装都在系统浏览器 / 系统安装器里完成（D-41 第 2 条）。
export const RELEASE_URL = `https://github.com/${GH_USER}/FlowCheck/releases/latest`;
