import './styles.css';
import { S, VERSION, UPD_URL, RELEASE_URL } from './state.js';
import { V, searchBody } from './views.js';
import { M } from './icons.js';
import { db, uid } from './db.js';
import { readRecipe, STATUS } from '../core/read.js';
import {
  makeThumb, sizeOf, thumbUrl, dropThumbUrl, formatTag, copyText,
  recipeText, fmtBytes, loadBitmap, timeOf, dayLabel,
} from './util.js';
import { renderCard } from './card.js';
import { L, applyLang } from './i18n.js';
import { App as CapApp } from '@capacitor/app';

const $ = (id) => document.getElementById(id);
const app = () => $('app');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 渲染 ---------------- */

let lastView = null;

function render() {
  const host = app();
  const oldScroll = host.querySelector('.scroll');
  const sameView = lastView === S.view;
  const top = sameView && oldScroll ? oldScroll.scrollTop : 0;

  host.innerHTML = (V[S.view] || V.home)();

  const ns = host.querySelector('.scroll');
  if (ns) ns.scrollTop = top;

  if (!sameView) {
    host.classList.remove('in');
    void host.offsetWidth;
    host.classList.add('in');
    lastView = S.view;
  }
}

function go(view, d = {}) {
  S.stack.push({ v: S.view, d: S.d });
  S.view = view;
  S.d = d;
  S.params = false;
  S.promptOpen = false;
  S.negOpen = false;
  render();
}

function back() {
  closeAll();
  const p = S.stack.pop();
  if (p) { S.view = p.v; S.d = p.d; } else { S.view = 'home'; }
  S.params = false;
  S.promptOpen = false;
  render();
}

function tab(view) {
  closeAll();
  S.stack = [];
  S.d = {};
  S.q = '';
  S.view = view;
  S.params = false;
  S.promptOpen = false;
  render();
}

/* ---------------- 浮层 ---------------- */

function closeAll() {
  $('ovl').classList.remove('on');
  $('sheet').classList.remove('on');
  $('dlg').classList.remove('on');
  S.pending = null;
}

function openSheet(html) {
  $('sheet').innerHTML = `<div class="handle"></div>` + html;
  $('ovl').classList.add('on');
  $('sheet').classList.add('on');
}

/* 全屏看图：黑底整图、顶部计数、点任意处退出（下滑也退）。
   用的是手上已有的地址 —— 缩略图就是全部像素，原图本来就没存。 */
let vTimer = 0;
function openViewer(url) {
  if (!url) return;
  clearTimeout(vTimer);
  const v = $('viewer');
  v.innerHTML = `<img src="${url}" alt="">`;
  v.classList.add('on');
}
function closeViewer() {
  const v = $('viewer');
  if (!v || !v.classList.contains('on')) return;
  v.classList.remove('on');
  clearTimeout(vTimer);
  vTimer = setTimeout(() => { v.innerHTML = ''; }, 200);
}
// 下滑退出：起点和终点都在查看层上，纵向滑动超过 70px 才算
let vy0 = null;
document.addEventListener('touchstart', (e) => {
  if (!e.target.closest('#viewer')) return;
  vy0 = e.touches[0] ? e.touches[0].clientY : null;
}, { passive: true });
document.addEventListener('touchend', (e) => {
  if (vy0 == null) return;
  const t = e.changedTouches && e.changedTouches[0];
  const dy = t ? t.clientY - vy0 : 0;
  vy0 = null;
  if (dy > 70) closeViewer();
}, { passive: true });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeViewer();
});

function openDialog({ title, text, ok = L('common.ok'), cancel = L('common.cancel'), input = false, danger = false, onOk }) {
  // 是否要输入框，只看 input 传没传，**不看它有没有内容**。
  // 踩过：备注的提示文字被清成空串，input 就成了 ''，输入框整个不渲染，弹窗里打不了字。
  const withInput = input !== false && input !== undefined && input !== null;
  const ph = typeof input === 'string' ? input : '';
  $('dlg').innerHTML = `<h3>${title}</h3>${text ? `<p>${text}</p>` : ''}
    ${withInput ? `<input id="dinput" placeholder="${ph}" autocomplete="off">` : ''}
    <div class="acts"><div data-dlg="no">${cancel}</div>
    <div class="ok ${danger ? 'dg' : ''}" data-dlg="ok">${ok}</div></div>`;
  $('ovl').classList.add('on');
  $('dlg').classList.add('on');
  S.pending = onOk;
  if (withInput) setTimeout(() => $('dinput') && $('dinput').focus(), 60);
}

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 1800);
}

/* ---------------- 主题 / 设置 ---------------- */

const meed = (q) => window.matchMedia && window.matchMedia(q).matches;

function applySkin(k, save = true) {
  S.skin = k;
  document.body.dataset.skin = k;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', k === 'dark' ? '#090909' : '#FFFFFF');
  if (save) db.set('skin', k);
}

function applyMono(on, save = true) {
  S.mono = on;
  document.body.classList.toggle('nosans', !on);
  if (save) db.set('mono', on);
}

async function applyLanguage(k, save = true) {
  applyLang(k);
  if (save) db.set('lang', k);
}

async function refreshCache() {
  S.cache = await db.usage();
}

/* ---------------- 读图 ---------------- */

function setStep(n) { S.parseStep = n; if (S.view === 'parsing') render(); }

async function handleFile(file) {
  if (!file) return;
  if (!/^image\//.test(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name || '')) {
    toast(L('pick.notImage'));
    return;
  }

  if (S.current && S.current.liveUrl) {
    URL.revokeObjectURL(S.current.liveUrl);
    S.current.liveUrl = null;
  }

  const url = URL.createObjectURL(file);
  S.pending = { url, name: file.name };
  S.parseStep = 0;
  if (S.view !== 'parsing') { S.stack.push({ v: S.view, d: S.d }); S.view = 'parsing'; }
  render();

  const t0 = Date.now();
  await sleep(160);
  setStep(1);

  let res;
  try {
    res = await readRecipe(file);
  } catch (e) {
    res = { recipe: { status: STATUS.ERROR, source: 'none', loras: [], extras: {}, warnings: [L('err.read') + (e && e.message ? e.message : e)] } };
  }

  setStep(2);
  await sleep(140);
  setStep(3);

  const recipe = res.recipe || { status: STATUS.MISSING, loras: [], extras: {}, warnings: [] };
  const hasRecipe = recipe.status === STATUS.FOUND || recipe.status === STATUS.PARTIAL;

  let thumb = null;
  try { thumb = await makeThumb(file); } catch (e) { thumb = null; }

  let dims = { w: res.width || null, h: res.height || null };
  if (!dims.w || !dims.h) {
    try { dims = await sizeOf(file); } catch (e) { /* 读不出就算了 */ }
  }
  if (!dims.w) { dims.w = recipe.extras && recipe.extras.width || null; dims.h = recipe.extras && recipe.extras.height || null; }

  const fp = `${file.name}|${file.size}|${file.lastModified}`;
  const old = S.shots.find((s) => s.fp === fp);
  const shot = {
    id: old ? old.id : uid(),
    hist: true, // 每次解析都是一次新的"看过"；图板归属从旧记录继承（D-50）
    fp,
    name: file.name || L('file.untitled'),
    size: file.size || 0,
    type: file.type || '',
    format: formatTag(file, res.format),
    w: dims.w, h: dims.h,
    addedAt: Date.now(),
    hasRecipe,
    status: recipe.status,
    recipe,
    thumb,
    note: old ? old.note || '' : '',
    boardId: old ? old.boardId || null : null,
  };

  try { await db.putShot(shot); } catch (e) { console.warn('存历史失败', e); }
  S.shots = [shot, ...S.shots.filter((s) => s.id !== shot.id)];
  await refreshCache();

  if (Date.now() - t0 < 520) await sleep(520 - (Date.now() - t0));

  S.current = { shot, recipe, url: thumb ? thumbUrl(shot) : url, liveUrl: url, file };
  S.params = false;
  S.promptOpen = false;
  S.view = hasRecipe ? 'result' : 'empty';
  render();
}

function openShot(id) {
  const shot = S.shots.find((s) => s.id === id);
  if (!shot) return;
  if (S.current && S.current.liveUrl) { URL.revokeObjectURL(S.current.liveUrl); S.current.liveUrl = null; }
  S.current = {
    shot,
    recipe: shot.recipe || { status: STATUS.MISSING, loras: [], extras: {}, warnings: [] },
    url: shot.thumb ? thumbUrl(shot) : '',
    liveUrl: null,
    file: null,
  };
  S.params = false;
  S.promptOpen = false;
  if (S.view === 'parsing') { S.view = shot.hasRecipe ? 'result' : 'empty'; render(); return; }
  S.stack.push({ v: S.view, d: S.d });
  S.view = shot.hasRecipe ? 'result' : 'empty';
  render();
}

/* ---------------- 图板 ---------------- */

function boardSheet() {
  if (!S.boards.length) {
    openDialog({
      title: L('boards.first'), text: L('boards.firstBody'), input: L('boards.namePh'), ok: L('boards.createPut'),
      onOk: async () => {
        const n = ($('dinput') && $('dinput').value || '').trim();
        if (!n) { toast(L('boards.needName')); return; }
        const b = { id: uid(), name: n, createdAt: Date.now() };
        S.boards.push(b);
        await db.putBoard(b);
        await assignBoard(b);
      },
    });
    return;
  }
  openSheet(`<div class="sh-t">${L('boards.saveTo')}</div>
    <button class="item" data-board="new" style="color:var(--acc)">${M('add')}<div style="flex:1">${L('boards.new')}</div></button>
    ${S.boards.map((b) => {
    const bs = S.shots.filter((s) => s.boardId === b.id);
    return `<button class="item" data-board="${b.id}">
      <div class="covers ${bs.length === 1 ? 'solo' : bs.length === 2 ? 'duo' : ''}">${(bs.length ? (bs.length <= 2 ? bs : [0, 1, 2, 3].map((i) => bs[i % bs.length])) : [null, null, null, null]).map((s) => `<i>${s && s.thumb ? `<img src="${thumbUrl(s)}" alt="">` : ''}</i>`).join('')}</div>
      <div style="flex:1">${b.name}</div>
      <span class="mono" style="font-size:var(--fs-m);color:var(--ink3)">${bs.length}</span>
    </button>`;
  }).join('')}`);
}

async function assignBoard(b) {
  const c = S.current;
  if (!c) return;
  const shot = { ...c.shot, boardId: b.id };
  c.shot = shot;
  S.shots = S.shots.map((s) => (s.id === shot.id ? shot : s));
  await db.putShot(shot);
  closeAll();
  toast(L('boards.savedTo', { n: b.name }));
  setTimeout(() => { S.view = 'boards'; S.stack = []; render(); }, 700);
}

/* ---------------- 卡片（参数卡 + 提示词卡，一个入口出齐，D-42） ---------------- */

async function buildCards() {
  const c = S.current;
  if (!c) return [];
  let img = null;
  if (c.file) {
    try { img = await loadBitmap(c.file); } catch (e) { img = null; }
  }
  if (!img && c.shot.thumb) { try { img = await loadBitmap(c.shot.thumb); } catch (e) { img = null; } }
  return renderCard({ shot: c.shot, recipe: c.recipe, image: img });
}

// 文件名跟页码走：单张沿用旧名字，多张才带序号（-1、-2…），发过去顺序不会乱
function cardNames(base, n) {
  if (n <= 1) return [base + '-card.png'];
  return Array.from({ length: n }, (_, i) => `${base}-card-${i + 1}.png`);
}

function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

// 手机上的 WebView 不认 a[download]。三条路，按环境挑：
//   ① 装成 App（APK）：走系统文件+分享，写进缓存目录再调系统分享面板
//   ② 手机浏览器：能用 navigator.share 就分享，系统会让人选"存到相册"
//   ③ 电脑：老实下载
const mobileish = () => S.native || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(r.error || new Error('read failed'));
    r.readAsDataURL(blob);
  });
}

async function deliverNative(blobs, names) {
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const { Share } = await import('@capacitor/share');
  const uris = [];
  for (let i = 0; i < blobs.length; i++) {
    const data = await blobToBase64(blobs[i]);
    const out = await Filesystem.writeFile({ path: names[i], data, directory: Directory.Cache, recursive: true });
    uris.push(out.uri);
  }
  // 一次把整套发出去；系统分享面板里多选文件是它能做的事
  await Share.share({ title: 'FlowCheck', files: uris });
  return 'share';
}

/* 一次交付整套卡（可能是 1 张，也可能是 2~3 张）。
   能一次发多张就一次发；不能就逐张发，并说清「一起发出去才完整」。
   返回 { how, sent, total }：how = share / download / cancel。 */
async function deliver(blobs, names) {
  const all = blobs.filter(Boolean);
  if (!all.length) return { how: 'cancel', sent: 0, total: 0 };

  if (S.native) {
    try {
      await deliverNative(all, names);
      return { how: 'share', sent: all.length, total: all.length };
    } catch (e) {
      if (e && e.name === 'AbortError') return { how: 'cancel', sent: 0, total: all.length };
      // 插件没装上或系统拒了，退回下载，别让人以为点了没反应
      console.warn('原生分享失败，退回下载', e);
    }
  }

  if (mobileish() && navigator.canShare) {
    const files = all.map((b, i) => new File([b], names[i], { type: 'image/png' }));
    if (navigator.canShare({ files })) {
      try {
        await navigator.share({ files });
        return { how: 'share', sent: files.length, total: files.length };
      } catch (e) {
        if (e && e.name === 'AbortError') return { how: 'cancel', sent: 0, total: files.length };
      }
    }
    // 不支持多文件：逐张发，先说明一声「一起发才完整」
    if (files.length > 1) toast(L('sheet.cardNeedAll', { n: files.length }));
    let sent = 0;
    for (let i = 0; i < files.length; i++) {
      try {
        await navigator.share({ files: [files[i]] });
        sent++;
      } catch (e) {
        if (e && e.name === 'AbortError') break;
        break;
      }
    }
    if (sent === files.length) return { how: 'share', sent, total: files.length };
    // 有没发出去的就落到下载，至少别丢东西
    for (let i = sent; i < all.length; i++) saveBlob(all[i], names[i]);
    return { how: sent > 0 ? 'share' : 'download', sent, total: files.length };
  }

  all.forEach((b, i) => saveBlob(b, names[i]));
  return { how: 'download', sent: all.length, total: all.length };
}

/* ---------------- 检查更新（D-41 / P-10） ---------------- */
// 只查不装：读仓库根的 build-version.json，比对里面的 code（整数，不是版本号字符串）。
// 8 秒超时；失败只影响关于页这一块，不拖累别的功能。冷启动不查、后台不查。
const codeOf = (v) => {
  const [a = 0, b = 0, c = 0] = String(v).split('.').map((n) => parseInt(n, 10) || 0);
  return a * 10000 + b * 100 + c;   // 1.0.2 → 10002，和 tools/version.mjs 同一套规则
};

let updBusy = false;

async function checkUpdate() {
  if (updBusy) return;
  updBusy = true;
  S.upd = { state: 'checking' };
  if (S.view === 'settings') render();

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(UPD_URL, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error('http ' + res.status);
    const j = await res.json();
    const code = Number(j && j.code);
    if (!Number.isFinite(code)) throw new Error('bad body');
    const ver = String((j && j.version) || '');
    S.upd = code > codeOf(VERSION)
      ? { state: 'new', version: ver, code }
      : { state: 'latest', version: ver };
  } catch (e) {
    // 超时 / 断网 / GitHub 连不上都落这一句。不写「网络错误」「请求失败」——它不是用户做错了什么
    S.upd = { state: 'fail' };
  } finally {
    clearTimeout(timer);
    updBusy = false;
  }
  if (S.view === 'settings') render();
}

// 「用浏览器打开」只在 APK 出现：Browser.open 调的是系统 Custom Tab，
// <a target=_blank> 在 WebView 里只会把应用自己套进一个网页（这就是旧注释说的那件事）。
async function openRelease() {
  try {
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url: RELEASE_URL });
  } catch (e) {
    window.open(RELEASE_URL, '_blank', 'noopener');
  }
}

/* ---------------- 事件 ---------------- */

document.addEventListener('click', async (e) => {
  if (e.target.id === 'ovl') { closeAll(); return; }
  // 看图层在最上面：点哪儿都退，图片本身也算
  if (e.target.closest('#viewer')) { closeViewer(); return; }

  const bd = e.target.closest('[data-board]');
  if (bd) {
    const id = bd.dataset.board;
    if (id === 'new') {
      closeAll();
      setTimeout(() => openDialog({
        title: L('boards.new'), input: L('boards.namePh'), ok: L('boards.createPut'),
        onOk: async () => {
          const n = ($('dinput') && $('dinput').value || '').trim();
          if (!n) { toast(L('boards.needName')); return; }
          const b = { id: uid(), name: n, createdAt: Date.now() };
          S.boards.push(b);
          await db.putBoard(b);
          await assignBoard(b);
        },
      }), 140);
    } else {
      const b = S.boards.find((x) => x.id === id);
      if (b) await assignBoard(b);
    }
    return;
  }

  const sh = e.target.closest('[data-sheet]');
  if (sh) {
    const id = sh.dataset.sheet;
    closeAll();
    setTimeout(() => runSheet(id), 140);
    return;
  }

  const dg = e.target.closest('[data-dlg]');
  if (dg) {
    const ok = dg.dataset.dlg === 'ok';
    const fn = S.pending;
    if (ok && fn) fn();
    closeAll();
    return;
  }

  const el = e.target.closest('[data-act]');
  if (!el) return;
  const a = el.dataset.act;
  const arg = el.dataset.arg;

  switch (a) {
    case 'back': back(); break;
    case 'tab-home': tab('home'); break;
    case 'tab-boards': tab('boards'); break;
    case 'tab-set': tab('settings'); break;
    case 'to-explain': go('explain'); break;

    case 'pick': $('filepick').click(); break;
    case 'pick-file': $('filepick2').click(); break;
    case 'cancel-parse': back(); break;

    case 'open-history': go('history'); break;
    case 'open-shot': openShot(arg); break;
    case 'view-image': openViewer(S.current && S.current.url); break;

    case 'clear-hist':
      openDialog({
        title: L('history.clear'), text: L('history.clearSub'), ok: L('history.clearOk'), danger: true,
        onOk: async () => {
          // 只抹历史痕迹：图板里的图留着，退出历史即可（D-50）
          const { keep, drop } = await db.clearHistory();
          for (const s of drop) dropThumbUrl(s.id);
          S.shots = keep;
          await refreshCache();
          render();
          toast(L('history.cleared'));
        },
      });
      break;

    case 'open-board': go('board', { id: arg }); break;
    case 'open-search':
      go('search');
      setTimeout(() => { const i = $('sbox'); if (i) i.focus(); }, 130);
      break;
    case 'search-clear':
      S.q = '';
      if ($('sbox')) { $('sbox').value = ''; $('sbox').focus(); }
      if ($('sres')) $('sres').innerHTML = searchBody();
      break;
    case 'chip': S.chip = arg; render(); break;
    case 'toggle-grid': S.grid = !S.grid; render(); break;

    case 'new-board':
      openDialog({
        title: L('boards.new'), input: L('boards.namePh'), ok: L('boards.create'),
        onOk: async () => {
          const n = ($('dinput') && $('dinput').value || '').trim();
          if (!n) { toast(L('boards.needName')); return; }
          const b = { id: uid(), name: n, createdAt: Date.now() };
          S.boards.push(b);
          await db.putBoard(b);
          render();
          toast(L('boards.created'));
        },
      });
      break;

    case 'toggle-prompt': S.promptOpen = !S.promptOpen; render(); break;
    case 'toggle-params': S.params = !S.params; render(); break;
    case 'toggle-neg': S.negOpen = !S.negOpen; render(); break;

    case 'copy': {
      const t = recipeText(S.current && S.current.recipe, { name: S.current && S.current.shot.name });
      const ok = await copyText(t);
      toast(ok ? L('sheet.copiedShort') : L('common.copyFail'));
      break;
    }

    case 'check-upd': checkUpdate(); break;
    case 'open-release': openRelease(); break;
    case 'copy-url': {
      const ok = await copyText(UPD_URL);
      toast(ok ? L('common.copied') : L('common.copyFail'));
      break;
    }

    case 'save': boardSheet(); break;

    case 'edit-note': {
      const shot = S.current && S.current.shot;
      if (!shot) break;
      openDialog({
        title: L('note.title'), text: '', input: L('note.ph'),
        ok: L('note.ok'),
        onOk: async () => {
          const v = ($('dinput') && $('dinput').value || '').trim();
          const next = { ...shot, note: v };
          S.current.shot = next;
          S.shots = S.shots.map((s) => (s.id === next.id ? next : s));
          await db.putShot(next);
          render();
          toast(L('note.saved'));
        },
      });
      const inp = $('dinput');
      if (inp) inp.value = shot.note || '';
      break;
    }

    case 'sheet-result':
      openSheet(`<div class="sh-t">${L('sheet.this')}</div>
        <button class="item" data-sheet="copy">${M('content_copy')}<div style="flex:1">${L('sheet.copyAll')}</div></button>
        <button class="item" data-sheet="card">${M('image')}<div style="flex:1">${L('sheet.card')}</div></button>
        <button class="item" data-sheet="share">${M('ios_share')}<div style="flex:1">${L('sheet.share')}</div></button>
        <button class="item danger" data-sheet="del">${M('delete')}<div style="flex:1">${L('sheet.del')}</div></button>`);
      break;

    case 'sheet-empty':
      openSheet(`<div class="sh-t">${L('sheet.this')}</div>
        <button class="item" data-sheet="explain">${M('help')}<div style="flex:1">${L('sheet.why')}</div></button>
        <button class="item" data-sheet="fileagain">${M('refresh')}<div style="flex:1">${L('sheet.fileagain')}</div></button>
        <button class="item danger" data-sheet="del">${M('delete')}<div style="flex:1">${L('sheet.del')}</div></button>`);
      break;

    case 'sheet-board': {
      const b = S.boards.find((x) => x.id === S.d.id);
      if (!b) break;
      openSheet(`<div class="sh-t">${b.name}</div>
        <button class="item" data-sheet="rename">${M('edit')}<div style="flex:1">${L('boards.rename')}</div></button>
        <button class="item danger" data-sheet="delboard">${M('delete')}<div style="flex:1">${L('boards.delBoard')}</div></button>`);
      break;
    }

    case 'ask-cache':
      openDialog({
        title: L('set.clearAsk'),
        text: L('set.clearBody', { n: fmtBytes(S.cache.bytes) }),
        ok: L('set.clearOk'),
        onOk: async () => {
          for (const s of S.shots) dropThumbUrl(s.id);
          await db.clearThumbs();
          S.shots = S.shots.map((s) => ({ ...s, thumb: null }));
          await refreshCache();
          render();
          toast(L('set.cleared'));
        },
      });
      break;

    case 'ask-wipe':
      openDialog({
        title: L('set.wipeAsk'),
        text: L('set.wipeBody'),
        ok: L('set.wipeOk'), danger: true,
        onOk: async () => {
          for (const s of S.shots) dropThumbUrl(s.id);
          await db.clearShots();
          for (const b of S.boards) await db.delBoard(b.id);
          S.shots = [];
          S.boards = [];
          S.current = null;
          await refreshCache();
          tab('home');
          toast(L('history.cleared'));
        },
      });
      break;


    case 'skin': applySkin(arg); render(); break;
    case 'lang': applyLanguage(arg); render(); break;
    case 'toggle-mono': applyMono(!S.mono); render(); break;
  }
});

async function runSheet(id) {
  const c = S.current;
  if (id === 'copy') {
    const t = recipeText(c && c.recipe, { name: c && c.shot.name });
    const ok = await copyText(t);
    toast(ok ? L('sheet.copied') : L('common.copyFail'));
    return;
  }
  if (id === 'explain') { go('explain'); return; }
  if (id === 'fileagain') { $('filepick2').click(); return; }

  if (id === 'card' || id === 'share') {
    toast(L('sheet.cardGen'));
    const blobs = await buildCards();
    if (!blobs || !blobs.length) { toast(L('sheet.cardFail')); return; }
    const base = (c && c.shot.name ? c.shot.name.replace(/\.[^.]+$/, '') : 'flowcheck');
    const names = cardNames(base, blobs.length);
    const res = await deliver(blobs, names);
    const n = blobs.length;
    if (res.how === 'download') toast(n > 1 ? L('sheet.cardSavedN', { n }) : L('sheet.cardSaved'));
    else if (res.how === 'share') {
      if (res.sent < res.total) toast(L('sheet.cardPartial', { n: res.total - res.sent }));
      else toast(n > 1 ? L('sheet.cardSharedN', { n }) : L('sheet.cardShared'));
    }
    return;
  }

  if (id === 'rename') {
    const b = S.boards.find((x) => x.id === S.d.id);
    if (!b) return;
    openDialog({
      title: L('boards.rename'), input: L('boards.newName'), ok: L('common.ok'),
      onOk: async () => {
        const n = ($('dinput') && $('dinput').value || '').trim();
        if (!n) { toast(L('boards.needName')); return; }
        b.name = n;
        await db.putBoard(b);
        render();
        toast(L('boards.renamed'));
      },
    });
    const inp = $('dinput');
    if (inp) inp.value = b.name;
    return;
  }

  if (id === 'delboard') {
    const b = S.boards.find((x) => x.id === S.d.id);
    if (!b) return;
    openDialog({
      title: L('boards.delAsk'), text: L('boards.delBody'), ok: L('boards.delBoard'), danger: true,
      onOk: async () => {
        await db.delBoard(b.id);
        S.boards = S.boards.filter((x) => x.id !== b.id);
        S.shots = S.shots.map((s) => (s.boardId === b.id ? { ...s, boardId: null } : s));
        S.stack = [];
        S.view = 'boards';
        render();
        toast(L('boards.deleted'));
      },
    });
    return;
  }

  if (id === 'del') {
    openDialog({
      title: L('sheet.delAsk'), text: L('sheet.delBody'), ok: L('sheet.del'), danger: true,
      onOk: async () => {
        const shot = c && c.shot;
        if (shot) {
          await db.delShot(shot.id);
          dropThumbUrl(shot.id);
          S.shots = S.shots.filter((s) => s.id !== shot.id);
          S.current = null;
          await refreshCache();
        }
        back();
        toast(L('sheet.deleted'));
      },
    });
  }
}

/* ---------------- 拖拽 / 粘贴 ---------------- */

const shell = $('shell');

shell.addEventListener('dragover', (e) => {
  if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
  e.preventDefault();
  const p = $('picker');
  if (p) p.classList.add('drag');
});
shell.addEventListener('dragleave', () => {
  const p = $('picker');
  if (p) p.classList.remove('drag');
});
shell.addEventListener('drop', (e) => {
  if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
  e.preventDefault();
  const p = $('picker');
  if (p) p.classList.remove('drag');
  handleFile(e.dataTransfer.files[0]);
});

// 搜索框：输入时只重画结果区，输入框本身不动 —— 不然每敲一个字就丢焦点
let composing = false;
document.addEventListener('compositionstart', (e) => {
  if (e.target && e.target.id === 'sbox') composing = true;
});
document.addEventListener('compositionend', (e) => {
  if (!e.target || e.target.id !== 'sbox') return;
  composing = false;
  S.q = e.target.value;
  const box = $('sres');
  if (box) box.innerHTML = searchBody();
});
document.addEventListener('input', (e) => {
  const t = e.target;
  if (!t || t.id !== 'sbox' || composing) return;
  S.q = t.value;
  const box = $('sres');
  if (box) box.innerHTML = searchBody();
});

document.addEventListener('paste', (e) => {
  const items = (e.clipboardData && e.clipboardData.items) || [];
  for (const it of items) {
    if (it.type && it.type.startsWith('image/')) {
      const f = it.getAsFile();
      if (f) { handleFile(f); break; }
    }
  }
});

['filepick', 'filepick2'].forEach((id) => {
  const el = $(id);
  if (!el) return;
  el.addEventListener('change', () => {
    const f = el.files && el.files[0];
    el.value = '';
    if (f) handleFile(f);
  });
});

/* ---------------- 启动 ---------------- */

(async function boot() {
  // 主题：先按上次选的，没有就跟系统
  const skin = await db.get('skin', null);
  applySkin(skin || (meed('(prefers-color-scheme: light)') ? 'light' : 'dark'), false);
  const mono = await db.get('mono', true);
  applyMono(mono !== false, false);
  // 语言：没选过就跟系统；系统不是中文就用英文
  const saved = await db.get('lang', null);
  applyLanguage(saved || (/^zh/i.test(navigator.language || '') ? 'zh' : 'en'), false);

  S.standalone = meed('(display-mode: standalone)') || window.navigator.standalone === true;
  S.native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

  try {
    S.shots = await db.allShots();
    S.boards = await db.allBoards();
  } catch (e) {
    console.warn('读本地数据失败', e);
  }
  await refreshCache();
  render();

  // 安卓实体返回键：先关浮层，再退一屏，回到首页才真的退出
  const isNative = S.native;
  if (isNative) {
    CapApp.addListener('backButton', () => {
      // 全屏看图在最上面，先让它退，别直接退出 App
      if ($('viewer') && $('viewer').classList.contains('on')) { closeViewer(); return; }
      if ($('sheet').classList.contains('on') || $('dlg').classList.contains('on')) { closeAll(); return; }
      if (S.view !== 'home') { back(); return; }
      CapApp.exitApp();
    });
  }

  // 装成 APK 时不需要 Service Worker：文件本来就在本机，而且 APK 不申请联网权限，
  // 注册缓存反而多一层可能出错的东西。浏览器里才注册。
  if (!S.native && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    try { await navigator.serviceWorker.register('sw.js'); } catch (e) { /* 离线就降级 */ }
  }
})();
