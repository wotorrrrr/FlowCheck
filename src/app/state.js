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
