import { S, VERSION, AUTHOR, GH_USER, REPO, UPD_URL, RELEASE_URL } from './state.js';
import { M } from './icons.js';
import { L, Lw } from './i18n.js';
import {
  fmtBytes, timeOf, dayLabel, groupNum, hashLike, thumbUrl,
} from './util.js';
import { historyShots } from './db.js';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const topBrand = (name, actions = []) => `
<div class="top"><div class="brand"><span class="logo"></span>${esc(name)}</div>
${actions.map((a) => `<button class="ib" data-act="${a.act}" aria-label="${esc(a.label || '')}">${M(a.icon)}</button>`).join('')}</div>`;

const topBack = (title = '', actions = []) => `
<div class="top" style="padding-left:6px">
  <button class="ib" data-act="back" aria-label="${L('aria.back')}">${M('arrow_back')}</button>
  <div class="ttl">${esc(title)}</div>
  ${actions.map((a) => `<button class="ib" data-act="${a.act}" aria-label="${esc(a.label || '')}">${M(a.icon)}</button>`).join('')}
</div>`;

const dock = (act, withFab = true) => `
<div class="dockwrap">
  <div class="dock">
    <div class="dbtn ${act === 1 ? 'on' : ''}" data-act="tab-boards" role="button" aria-label="${L('nav.boards')}">${M('grid_view')}</div>
    <div class="dbtn ${act === 0 ? 'on' : ''}" data-act="tab-home" role="button" aria-label="${L('nav.home')}">${M('home')}</div>
    <div class="dbtn ${act === 2 ? 'on' : ''}" data-act="tab-set" role="button" aria-label="${L('nav.set')}">${M('settings')}</div>
  </div>
  ${withFab ? `<button class="fab" data-act="pick" aria-label="${L('aria.pick')}">${M('add')}</button>` : ''}
</div>`;

/* 缩略图：有图就显示，没图给一个淡淡的占位图标，不用假照片糊弄。
   配方标记靠形状分：有配方圆点、无配方短横线 —— 撞色时才分得出来。 */
function thumbBox(shot, cls = '', style = '', act = '', dot = true) {
  const url = shot && shot.thumb ? thumbUrl(shot) : '';
  const inner = url
    ? `<img src="${url}" alt="" loading="lazy" decoding="async">`
    : `<span class="ph">${M('image', 's20')}</span>`;
  const mark = dot && shot ? `<i class="dot ${shot.hasRecipe ? '' : 'off'}"></i>` : '';
  return `<div class="thumb ${cls}" ${style ? `style="${style}"` : ''} ${act ? `data-act="${act}" data-arg="${shot ? shot.id : ''}"` : ''}>${inner}${mark}</div>`;
}

export const V = {};

/* ============ 首页 ============ */
/* P-02（落 P-01）：整块不再滚动，改成三段 —— 标语 / 弹性选图区 / 缩略图行。
   缩略图行搬出滚动区、钉在导航上方（padding-bottom 走 --dock-space）。
   格数 = 图数 + 1（那个「更多」格），上限 4 张图 + 1 格 = 5 格，
   正好卡在 recent.slice(0,4) 上；0 张时整块不渲染，选图区自然变高。 */
V.home = () => {
  const recent = historyShots(S.shots).slice(0, 4);
  return `
${topBrand('FlowCheck', [{ act: 'open-history', icon: 'history', label: L('aria.history') }])}
<div class="homebody ${recent.length ? '' : 'nostrip'}">
  <div class="greet">
    <p class="greet-a">${L('home.hi')}</p>
    <p class="greet-b">${L('home.line')}</p>
  </div>
  <div class="picker" id="picker" role="button" data-act="pick" aria-label="${L('aria.pick')}">${M('add', 'plus')}</div>
  ${recent.length ? `<div class="recblock">
    <div class="rec-label"><span class="l">${L('home.recent')}</span></div>
    <div class="recstrip">
      ${recent.map((h) => thumbBox(h, '', '', 'open-shot')).join('')}
      <div class="thumb morecell" data-act="open-history" aria-label="${L('aria.history')}">
        <div class="imgstack"><i></i><i></i><i></i></div>
      </div>
    </div>
  </div>` : ''}
</div>
${dock(0, false)}`;
};

/* ============ 历史 ============ */
V.history = () => {
  const groups = [];
  const seen = new Map();
  const list = historyShots(S.shots);
  for (const s of list) {
    const g = dayLabel(s.addedAt);
    if (!seen.has(g)) { seen.set(g, []); groups.push(g); }
    seen.get(g).push(s);
  }
  const body = groups.map((g) => `
  <div style="margin:20px 0 8px"><span class="l">${esc(g)}</span></div>
  <div class="card">
    ${seen.get(g).map((h) => `
      <div class="row" data-act="open-shot" data-arg="${h.id}">
        ${thumbBox(h, '', 'width:46px;height:46px;flex:0 0 auto', '')}
        <div class="row-main">
          <div class="mono" style="font-size:var(--fs-m);color:var(--ink);
            overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(h.name)}</div>
          <div class="m mono" style="margin-top:4px">${timeOf(h.addedAt)} · ${h.w && h.h ? h.w + '×' + h.h : '—'}</div>
        </div>
        <span class="m" style="color:var(--ink3);flex:0 0 auto">${h.hasRecipe ? '' : L('history.none')}</span>
        ${M('chevron_right', 's18')}
      </div>`).join('')}
  </div>`).join('');

  return `
${topBack(L('history.title'), list.length ? [{ act: 'clear-hist', icon: 'delete_sweep', label: L('aria.clear') }] : [])}
<div class="scroll" style="padding-bottom:40px">
  ${list.length ? body : `<div class="hollow">${M('history', 's20')}<span class="m">${L('history.empty')}</span></div>`}
</div>`;
};

/* ============ 读图中 ============ */
V.parsing = () => {
  const st = S.parseStep;
  const one = st >= 1 ? 'done' : 'now';
  const two = st >= 2 ? 'done' : (st === 1 ? 'now' : '');
  const three = st >= 3 ? 'now' : '';
  const icon = (cls) => cls === 'done' ? M('check', 's16') : cls === 'now' ? M('graphic_eq', 's16') : M('radio_button_unchecked', 's16');
  const cur = S.pending && S.pending.url ? S.pending.url : '';
  return `
<div class="top" style="padding-left:6px"><button class="ib" data-act="cancel-parse" aria-label="${L('aria.cancel')}">${M('close')}</button></div>
<div class="scroll" style="display:flex;flex-direction:column;align-items:center;justify-content:center;padding-bottom:80px">
  <div class="thumb" style="width:150px;height:150px;flex:0 0 auto">
    ${cur ? `<img src="${cur}" alt="">` : `<span class="ph">${M('image', 's20')}</span>`}
    <div class="scanline" style="position:absolute;inset:0"></div>
  </div>
  <div class="m" style="margin-top:16px;max-width:250px;text-align:center;
    overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(S.pending ? S.pending.name : '')}</div>
  <div class="steps">
    <div class="step ${one}"><span class="mono idx">01</span>${icon(one)}${L('parsing.s1')}</div>
    <div class="step ${two}"><span class="mono idx">02</span>${icon(two)}${L('parsing.s2')}</div>
    <div class="step ${three}"><span class="mono idx">03</span>${icon(three)}${L('parsing.s3')}</div>
  </div>
</div>`;
};

/* ============ 结果 ============ */
function checkpointBlock(cp) {
  if (!cp) return `<div class="dv"><span style="color:var(--ink3)">${L('result.noModel')}</span></div>`;
  const bits = [];
  if (cp.family && cp.family !== cp.displayName) bits.push(esc(cp.family));
  if (cp.version) bits.push('v' + esc(cp.version).replace(/^v/i, ''));
  if (cp.precision) bits.push(esc(cp.precision));
  const isHash = hashLike(cp.displayName);
  const sub = isHash ? L('result.hashHint') : bits.join(' · ');
  return `<div class="dv"><div class="cp mono">${esc(cp.fullName)}</div>
    ${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>`;
}

V.result = () => {
  const c = S.current;
  if (!c) return V.home();
  const r = c.recipe || {};
  const e = r.extras || {};
  const w = e.width || c.shot.w, h = e.height || c.shot.h;
  const tag = r.status === 'found'
    ? `<span class="tag">${L('result.complete')}</span>`
    : `<span class="tag warn">${L('result.partial')}</span>`;
  const prm = [];
  if (r.steps != null) prm.push(L('result.steps', { n: r.steps }));
  if (e.cfg != null) prm.push('CFG ' + e.cfg);
  if (e.sampler) prm.push(e.sampler);

  const loraHtml = (r.loras || []).length
    ? r.loras.map((l) => {
      const s = l.strengthModel;
      const pct = s == null ? 0 : Math.min(100, Math.abs(s) * 100);
      const clipDiff = l.strengthClip != null && s != null && Math.abs(l.strengthClip - s) > 0.001;
      return `<div class="lora">
        <div class="lora-top"><span class="nm mono">${esc(l.name)}</span>
        <span class="st mono">${s == null ? '—' : esc(s)}${clipDiff ? ` <span style="color:var(--ink3);font-weight:400">/ ${esc(l.strengthClip)}</span>` : ''}</span></div>
        <div class="ltrack"><i style="width:${pct}%"></i></div>
      </div>`;
    }).join('')
    : `<div class="b" style="color:var(--ink3)">${L('result.noLora')}</div>`;

  const kv = [
    [L('kv.steps'), r.steps == null ? '—' : r.steps],
    [L('kv.cfg'), e.cfg == null ? '—' : e.cfg],
    [L('kv.sampler'), e.sampler || '—'],
    [L('kv.seed'), e.seed == null ? '—' : groupNum(e.seed)],
    [L('kv.size'), w && h ? w + '×' + h : '—'],
    [L('kv.format'), c.shot.format || '—'],
  ];
  if (e.nodeCount) kv.push([L('kv.nodes'), e.nodeCount]);
  if (r.source === 'a1111') kv.push([L('kv.from'), L('kv.srcText')]);
  if (r.source === 'comfyui') kv.push([L('kv.from'), 'ComfyUI']);

  const note = c.shot.note || '';

  return `
${topBack('', [{ act: 'sheet-result', icon: 'more_horiz', label: L('aria.more') }])}
<div class="scroll" style="padding-top:0">
  <div class="hero" data-act="view-image">${c.url ? `<img src="${c.url}" alt="">` : `<span class="ph">${M('image', 's20')}</span>`}</div>

  <div class="meta">
    <span class="mono">${w && h ? w + ' × ' + h : '—'}</span><i></i>
    <span class="mono">${esc(c.shot.format || '—')}</span><i></i>
    <span class="mono">${fmtBytes(c.shot.size)}</span>
    ${tag}
  </div>

  <div style="margin:24px 0 8px;display:flex;justify-content:space-between;align-items:center">
    <span class="l">${L('result.note')}</span>
    <button class="ib" style="width:34px;height:34px" data-act="edit-note" aria-label="${L('aria.note')}">${M('edit', 's18')}</button>
  </div>
  <div class="card" style="padding:12px" data-act="edit-note">
    <div class="b" style="color:${note ? 'var(--ink)' : 'var(--ink3)'};display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${note ? esc(note) : L('result.notePh')}</div>
  </div>

  <div style="margin:24px 0 8px;display:flex;justify-content:space-between;align-items:center">
    <span class="l">${L('result.recipe')}</span>
    <button class="ib" style="width:34px;height:34px" data-act="copy" aria-label="${L('aria.copy')}">${M('content_copy', 's18')}</button>
  </div>
  <div class="ds">
    <div class="drow">
      <span class="dk">${L('result.base')}</span>
      ${checkpointBlock(r.checkpoint)}
    </div>
    <div class="drow">
      <span class="dk">${L('result.lora')}</span>
      <div class="dv">${loraHtml}</div>
    </div>
    <div class="drow">
      <span class="dk">${L('result.pos')}</span>
      <div class="dv">
        ${r.positive ? `<div class="pr ${S.promptOpen ? 'open' : ''}" data-act="toggle-prompt">${esc(r.positive)}</div>
        ${r.positive.length > 60 ? `<div class="promptmore" data-act="toggle-prompt">${S.promptOpen ? L('result.less') : L('result.more')}${M(S.promptOpen ? 'expand_less' : 'expand_more', 's16')}</div>` : ''}`
      : `<span style="color:var(--ink3)">${L('result.notRead')}</span>`}
      </div>
    </div>
    <div class="drow">
      <span class="dk">${L('result.neg')}</span>
      <div class="dv"><div class="pr neg ${S.negOpen ? 'open' : ''}" ${r.negative ? 'data-act="toggle-neg"' : ''}>${r.negative ? esc(r.negative) : `<span style="color:var(--ink3)">${L('result.empty')}</span>`}</div>
        ${r.negative && r.negative.length > 60 ? `<div class="promptmore" data-act="toggle-neg">${S.negOpen ? L('result.less') : L('result.more')}${M(S.negOpen ? 'expand_less' : 'expand_more', 's16')}</div>` : ''}</div>
    </div>
  </div>

  <div class="card" style="margin-top:8px">
    <div class="row" data-act="toggle-params">
      <div class="row-main"><span class="b" style="color:var(--ink)">${L('result.params')}</span></div>
      <span class="mono" style="font-size:var(--fs-m);color:var(--ink2)">${prm.join(' · ') || '—'}</span>
      ${M(S.params ? 'expand_less' : 'expand_more', 's18')}
    </div>
    ${S.params ? `<div class="kv" style="border-top:1px solid var(--line)">
      ${kv.map(([k, v]) => `<div><div class="k">${esc(k)}</div><div class="v mono">${esc(v)}</div></div>`).join('')}
    </div>` : ''}
  </div>

  ${(r.warnings || []).length ? `<div class="hint" style="margin-top:16px">
    ${r.warnings.map((x) => '· ' + esc(Lw(x))).join('<br>')}</div>` : ''}
</div>
<div class="bottom"><button class="btn" data-act="save">${L('result.save')}${M('arrow_forward', 's18')}</button></div>`;
};

/* ============ 无配方 ============ */
V.empty = () => {
  const c = S.current;
  if (!c) return V.home();
  const r = c.recipe || {};
  const w = c.shot.w, h = c.shot.h;
  // HEIC 是另一回事：不是"信息被压掉"，是这个格式本身就没法读
  const isHeic = String(c.shot.format || '').toUpperCase() === 'HEIC' || /\.hei[cf]$/i.test(c.shot.name || '');
  const r1 = r.status === 'unsupported'
    ? ['empty.compressT', 'empty.compressS']
    : ['empty.r1t', 'empty.r1s'];
  const reasons = [r1, ['empty.r2t', 'empty.r2s'], ['empty.r3t', 'empty.r3s']];
  const headline = isHeic ? L('empty.heicTitle') : L('empty.title');
  const lede = isHeic ? L('empty.heicSub') : L('empty.sub');
  return `
${topBack('', [{ act: 'sheet-empty', icon: 'more_horiz', label: L('aria.more') }])}
<div class="scroll" style="padding-top:0">
  <div class="hero cover" style="height:262px" data-act="view-image">
    ${c.url ? `<img src="${c.url}" alt="" style="opacity:.55">` : ''}
    <span class="stamp mono">${L('empty.stamp')}</span>
  </div>

  <div class="meta">
    <span class="mono">${w && h ? w + ' × ' + h : '—'}</span><i></i>
    <span class="mono">${esc(c.shot.format || '—')}</span><i></i>
    <span class="mono">${fmtBytes(c.shot.size)}</span>
  </div>

  <div class="d" style="margin-top:24px">${headline}</div>
  <div class="b" style="margin-top:8px">${esc(lede)}</div>

  ${isHeic ? '' : `<div style="margin:24px 0 4px"><span class="l">${L('empty.why')}</span></div>
  <div class="numlist">
    ${reasons.map(([t, s2], i) => `<div class="row">
        <span class="nidx mono">${String(i + 1).padStart(2, '0')}</span>
        <div class="row-main">
          <div class="b" style="color:var(--ink)">${L(t)}</div>
          <div class="m" style="margin-top:4px">${L(s2)}</div>
        </div>
      </div>`).join('')}
  </div>`}

  <button class="linkline" style="margin-top:4px" data-act="to-explain">
    <span>${L('empty.readmore')}</span>${M('arrow_forward', 's16')}</button>

  <button class="linkline" style="margin-top:16px" data-act="pick-file">
    ${M('refresh', 's16')}<span>${L('empty.pickfile')}</span></button>
</div>
<div class="bottom"><button class="btn ghost" data-act="tab-home">${L('empty.again')}</button></div>`;
};

/* ============ 说明 ============ */
V.explain = () => `
${topBack('')}
<div class="scroll" style="padding-bottom:32px">
  <div class="d" style="margin:8px 0 12px">${L('explain.title')}</div>
  <div class="b">${esc(L('explain.body'))}</div>

  <div style="margin:24px 0 8px"><span class="l">${L('explain.keep')}</span></div>
  <div class="ds">
    ${['explain.k1', 'explain.k2', 'explain.k3'].map((k) => `
      <div class="row" style="cursor:default">
        <div style="width:17px;color:var(--acc)">${M('check', 's16')}</div>
        <div class="row-main"><span class="b" style="color:var(--ink)">${esc(L(k))}</span></div>
      </div>`).join('')}
  </div>

  <div style="margin:24px 0 8px"><span class="l">${L('explain.lost')}</span></div>
  <div class="ds">
    <div class="row" style="cursor:default">
      <div style="width:17px">${M('close', 's16')}</div>
      <div class="row-main"><span class="b" style="color:var(--ink)">${esc(L('explain.l1'))}</span></div>
    </div>
  </div>

  <div class="m" style="margin-top:20px">${esc(L('explain.tip'))}</div>

  <div class="hint" style="margin-top:24px;padding-top:16px;border-top:1px solid var(--line)">
    ${esc(L('explain.privacy'))}
  </div>
</div>`;

/* ============ 图板 ============ */
const boardShots = (id) => S.shots.filter((s) => s.boardId === id);

// 封面按张数变：1 张铺满、2 张对半、3 张以上拼 2×2（不够就循环填，不留空格）
function coverCells(list) {
  const n = list.length;
  const count = n === 0 ? 4 : n <= 2 ? n : 4;
  const cells = [];
  for (let i = 0; i < count; i++) {
    const s = n ? list[i % n] : null;
    const url = s && s.thumb ? thumbUrl(s) : '';
    cells.push(`<div>${url ? `<img src="${url}" alt="" loading="lazy" decoding="async">` : ''}</div>`);
  }
  return cells.join('');
}
const coverCls = (n) => (n === 1 ? 'solo' : n === 2 ? 'duo' : '');

V.boards = () => {
  const list = S.boards.filter((b) => S.chip === 'all' || S.chip === b.id);
  const counts = new Map();
  for (const s of S.shots) if (s.boardId) counts.set(s.boardId, (counts.get(s.boardId) || 0) + 1);

  return `
${topBrand(L('boards.title'), [
    { act: 'open-search', icon: 'search', label: L('aria.search') },
    { act: 'toggle-grid', icon: S.grid ? 'view_bars' : 'grid_view', label: L('aria.layout') },
    { act: 'new-board', icon: 'add', label: L('aria.newBoard') },
  ])}
<div class="scroll" style="padding-bottom:140px">
  ${S.boards.length ? `<div class="chips">
    <button class="chip ${S.chip === 'all' ? 'on' : ''}" data-act="chip" data-arg="all">${L('boards.all')}</button>
    ${S.boards.map((b) => `<button class="chip ${S.chip === b.id ? 'on' : ''}" data-act="chip" data-arg="${b.id}">${esc(b.name)}</button>`).join('')}
  </div>` : ''}

  ${!S.boards.length ? `<div class="hollow">${M('grid_view', 's20')}
    <span class="m">${L('boards.empty')}</span>
    <button class="btn ghost" style="width:auto;padding:0 16px;height:40px;margin-top:4px" data-act="new-board">${L('boards.newOne')}</button>
  </div>` : S.grid ? `
  <div class="bgrid">
    ${list.map((b) => {
      const bs = boardShots(b.id);
      return `<div data-act="open-board" data-arg="${b.id}" style="cursor:pointer">
        <div class="bcover ${coverCls(bs.length)}">${coverCells(bs)}</div>
        <div class="bname">${esc(b.name)}</div>
        <div class="bnum mono">${L('boards.count', { n: counts.get(b.id) || 0 })}</div>
      </div>`;
    }).join('')}
  </div>` : `
  <div class="card" style="margin-top:12px">
    ${list.map((b) => {
      const bs = boardShots(b.id);
      const s0 = bs[0];
      return `<div class="row" data-act="open-board" data-arg="${b.id}">
        ${s0 ? thumbBox(s0, '', 'width:38px;height:38px;flex:0 0 auto', '', false)
          : `<div class="thumb" style="width:38px;height:38px;flex:0 0 auto"><span class="ph">${M('grid_view', 's16')}</span></div>`}
        <div class="row-main">
          <div class="b" style="color:var(--ink)">${esc(b.name)}</div>
          <div class="m" style="margin-top:4px">${L('boards.count', { n: counts.get(b.id) || 0 })}</div>
        </div>
        ${M('chevron_right', 's18')}
      </div>`;
    }).join('')}
  </div>`}
</div>
${dock(1, true)}`;
};

V.board = () => {
  const b = S.boards.find((x) => x.id === S.d.id) || S.boards[0];
  if (!b) return V.boards();
  const bs = boardShots(b.id);
  const left = [], right = [];
  bs.forEach((s, i) => (i % 2 ? right : left).push(s));
  const cell = (s) => {
    const url = s.thumb ? thumbUrl(s) : '';
    const ratio = s.w && s.h ? Math.max(0.6, Math.min(1.6, s.h / s.w)) : 1;
    return `<div class="thumb" style="aspect-ratio:1/${ratio.toFixed(2)}" data-act="open-shot" data-arg="${s.id}">
      ${url ? `<img src="${url}" alt="" loading="lazy" decoding="async">` : `<span class="ph">${M('image', 's20')}</span>`}
      <i class="dot ${s.hasRecipe ? '' : 'off'}"></i></div>`;
  };
  return `
${topBack(b.name, [{ act: 'sheet-board', icon: 'more_horiz', label: L('aria.more') }])}
<div class="scroll" style="padding-top:0;padding-bottom:32px">
  ${bs.length ? `<div class="masonry">
    <div>${left.map(cell).join('')}</div>
    <div>${right.map(cell).join('')}</div>
  </div>` : `<div class="hollow">${M('image', 's20')}<span class="m">${L('boards.blank')}</span>
    <div class="hint" style="max-width:230px">${L('boards.blankHint')}</div></div>`}
</div>`;
};

/* ============ 搜索 ============ */
// 找的是"我记得有这么一张"，所以文件名、备注、底模、LoRA、提示词、尺寸、图板名全进索引。
// 空格分开多个词时每个词都要命中 —— 和搜索框的直觉一致。
const norm = (s) => String(s == null ? '' : s).toLowerCase();

function shotHay(shot) {
  const r = shot.recipe || {};
  const cp = r.checkpoint || {};
  const parts = [
    shot.name, shot.note, shot.format,
    cp.fullName, cp.displayName, cp.family,
    (r.loras || []).map((l) => l.name).join(' '),
    r.positive, r.negative,
    shot.w && shot.h ? `${shot.w}x${shot.h}` : '',
  ];
  const b = S.boards.find((x) => x.id === shot.boardId);
  if (b) parts.push(b.name);
  return norm(parts.filter(Boolean).join(' '));
}

function searchHits(q) {
  const words = norm(q).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const all = (hay) => words.every((w) => hay.includes(w));
  const boards = S.boards.filter((b) =>
    all(norm(b.name)) || S.shots.some((s) => s.boardId === b.id && all(shotHay(s))));
  const shots = S.shots.filter((s) => all(shotHay(s)));
  return { boards, shots };
}

const secLabel = (t, n) => `
  <div style="margin:20px 0 8px;display:flex;justify-content:space-between;align-items:baseline">
    <span class="l">${t}</span>
    <span class="mono" style="font-size:var(--fs-m);color:var(--ink3)">${n}</span>
  </div>`;

export function searchBody() {
  const hits = searchHits(S.q);
  if (!hits) {
    return `<div class="hollow">${M('search', 's20')}
      <span class="m" style="max-width:250px;text-align:center">${L('search.hint')}</span></div>`;
  }
  if (!hits.boards.length && !hits.shots.length) {
    return `<div class="hollow">${M('search', 's20')}
      <span class="m">${L('search.none')}</span></div>`;
  }
  const bHtml = hits.boards.length ? secLabel(L('search.boards'), hits.boards.length) + `
    <div class="card">${hits.boards.map((b) => {
    const bs = boardShots(b.id);
    const s0 = bs.find((s) => s.thumb);
    return `<div class="row" data-act="open-board" data-arg="${b.id}">
      ${s0 ? thumbBox(s0, '', 'width:38px;height:38px;flex:0 0 auto', '', false)
      : `<div class="thumb" style="width:38px;height:38px;flex:0 0 auto"><span class="ph">${M('grid_view', 's16')}</span></div>`}
      <div class="row-main">
        <div class="b" style="color:var(--ink)">${esc(b.name)}</div>
        <div class="m" style="margin-top:4px">${L('boards.count', { n: bs.length })}</div>
      </div>
      ${M('chevron_right', 's18')}
    </div>`;
  }).join('')}</div>` : '';

  const sHtml = hits.shots.length ? secLabel(L('search.shots'), hits.shots.length) + `
    <div class="sgrid">${hits.shots.map((s) => `
      <div class="thumb" style="aspect-ratio:1" data-act="open-shot" data-arg="${s.id}">
        ${s.thumb ? `<img src="${thumbUrl(s)}" alt="" loading="lazy" decoding="async">`
      : `<span class="ph">${M('image', 's20')}</span>`}
        <i class="dot ${s.hasRecipe ? '' : 'off'}"></i>
      </div>`).join('')}</div>` : '';

  return bHtml + sHtml;
}

V.search = () => `
<div class="top" style="padding-left:6px;gap:6px">
  <button class="ib" data-act="back" aria-label="${L('aria.back')}">${M('arrow_back')}</button>
  <input id="sbox" class="sbox" type="text" inputmode="search" autocomplete="off" spellcheck="false"
    placeholder="${L('search.ph')}" value="${esc(S.q)}" aria-label="${L('search.ph')}">
  <button class="ib" data-act="search-clear" aria-label="${L('search.clear')}" style="${S.q ? '' : 'visibility:hidden'}">${M('close')}</button>
</div>
<div class="scroll" style="padding-bottom:32px"><div id="sres">${searchBody()}</div></div>`;

// 关于页那行 GitHub。
// 网页里正常可点（就是个普通链接）；APK 里做成灰字不可点 —— 不是因为没有联网权限了
// （D-41 已经给了 INTERNET，只用于查版本号），而是 Capacitor 的 WebView 里
// <a target=_blank> 不会交给系统浏览器，只会在 WebView 内部把应用自己套进一个网页。
// 真要外开得走 @capacitor/browser 的 Browser.open（版本行那个「用浏览器打开」就是那么做的）。
function repoRow() {
  const label = L('set.repo');
  const name = esc(REPO.replace(/^https:\/\/github\.com\//, ''));
  if (S.native) {
    return `<div class="row" style="cursor:default">
      <div class="row-main"><div class="b" style="color:var(--ink)">${label}</div></div>
      <span class="mono" style="font-size:var(--fs-m);color:var(--ink3)">${name}</span>
    </div>`;
  }
  return `<a class="row" href="${esc(REPO)}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit">
      <div class="row-main"><div class="b" style="color:var(--ink)">${label}</div></div>
      <span class="mono" style="font-size:var(--fs-m);color:var(--ink2)">${name}</span>
      ${M('chevron_right', 's18')}
    </a>`;
}

/* ============ 设置 ============ */
/* 关于页的「检查更新」：四个状态就地展开，不弹窗、不转圈、不蒙层（UI 的 P-09 回单）。
   版本行右边那串字就是状态，点一下 = 查一次；整页照常能点。 */
function updBlock() {
  const u = S.upd || { state: 'idle' };
  if (u.state !== 'new' && u.state !== 'fail') return '';
  if (u.state === 'fail') {
    return `<div class="row updblock" style="display:block;cursor:default">
      <div class="b" style="color:var(--ink)">${L('set.updFail')}</div>
      <div class="mono" data-act="copy-url" style="margin-top:8px;font-size:var(--fs-l);
        color:var(--ink2);word-break:break-all">${esc(UPD_URL)}</div>
    </div>`;
  }
  // 有新版本：APK 给按钮（Browser.open 交给系统浏览器），网页给链接（它本身就是浏览器）
  return `<div class="row updblock" style="display:block;cursor:default">
    <div class="b" style="color:var(--ink)">${L('set.updNewTitle', { v: esc(u.version || '') })}</div>
    ${S.native
    ? `<button class="btn" style="height:44px;margin-top:12px" data-act="open-release">${L('set.updOpen')}</button>`
    : `<a class="btn" href="${esc(RELEASE_URL)}" target="_blank" rel="noopener"
         style="height:44px;margin-top:12px;text-decoration:none">${L('set.updDownload')}</a>`}
    <div class="m" style="margin-top:8px;color:var(--ink3)">${L('set.updHint')}</div>
  </div>`;
}

const updRight = () => {
  const u = S.upd || { state: 'idle' };
  const map = {
    idle: [L('set.checkUpd'), 'var(--ink3)', true],
    checking: [L('set.updChecking'), 'var(--ink3)', false],
    latest: [L('set.updLatest'), 'var(--ink3)', false],
    new: [L('set.updNew'), 'var(--acc)', false],
    fail: [L('set.checkUpd'), 'var(--ink3)', true],
  };
  const [text, color, arrow] = map[u.state] || map.idle;
  return `<span class="mono" style="font-size:var(--fs-m);color:${color};white-space:nowrap">${text}</span>
    ${arrow ? M('chevron_right', 's18') : ''}`;
};

V.settings = () => `
${topBrand(L('set.title'), [])}
<div class="scroll" style="padding-bottom:var(--dock-space)">

  <div style="margin:4px 0 8px"><span class="l">${L('set.look')}</span></div>
  <div class="card">
    <div class="row" style="cursor:default">
      <div class="row-main">
        <div class="b" style="color:var(--ink)">${L('set.theme')}</div>
      </div>
      <div class="seg">
        <div class="${S.skin === 'dark' ? 'on' : ''}" data-act="skin" data-arg="dark">${M('dark_mode', 's16')}${L('set.dark')}</div>
        <div class="${S.skin === 'light' ? 'on' : ''}" data-act="skin" data-arg="light">${M('light_mode', 's16')}${L('set.light')}</div>
      </div>
    </div>
    <div class="row" style="cursor:default">
      <div class="row-main">
        <div class="b" style="color:var(--ink)">${L('set.lang')}</div>
      </div>
      <div class="seg">
        <div class="${S.lang === 'zh' ? 'on' : ''}" data-act="lang" data-arg="zh">中文</div>
        <div class="${S.lang === 'en' ? 'on' : ''}" data-act="lang" data-arg="en">English</div>
      </div>
    </div>
    <div class="row" style="cursor:default">
      <div class="row-main">
        <div class="b" style="color:var(--ink)">${L('set.mono')}</div>
      </div>
      <button class="tog" data-act="toggle-mono" aria-label="${L('aria.mono')}"
        style="background:${S.mono ? 'var(--acc)' : 'var(--s3)'}">
        <i style="left:${S.mono ? '21px' : '3px'};background:${S.mono ? 'var(--acc-ink)' : 'var(--ink2)'}"></i>
      </button>
    </div>
  </div>

  <div style="margin:24px 0 8px"><span class="l">${L('set.storage')}</span></div>
  <div class="card">
    <div class="row" style="cursor:default">
      <div class="row-main">
        <div class="b" style="color:var(--ink)">${L('set.usage')}</div>
        <div class="m" style="margin-top:4px">${L('set.records', { n: S.cache.count })}</div>
      </div>
      <span class="mono" style="font-size:var(--fs-m);color:var(--ink2)">${fmtBytes(S.cache.bytes)}</span>
    </div>
    <div class="row" data-act="ask-cache">
      <div class="row-main">
        <div class="b" style="color:var(--ink)">${L('set.clearThumb')}</div>
        <div class="m" style="margin-top:4px">${L('set.clearThumbSub')}</div>
      </div>
      <span style="color:var(--acc)">${M('delete_sweep', 's20')}</span>
    </div>
    <div class="row" data-act="ask-wipe">
      <div class="row-main">
        <div class="b" style="color:var(--danger)">${L('set.wipe')}</div>
        <div class="m" style="margin-top:4px">${L('set.wipeSub')}</div>
      </div>
      <span style="color:var(--danger)">${M('delete', 's20')}</span>
    </div>
  </div>

  <div style="margin:24px 0 8px"><span class="l">${L('set.about')}</span></div>
  <div class="card">
    <div class="row" data-act="check-upd">
      <div class="row-main">
        <div class="b" style="color:var(--ink)">FlowCheck</div>
        <div class="m" style="margin-top:4px">${L('set.version', { v: VERSION })}</div>
      </div>
      ${updRight()}
    </div>
    ${updBlock()}
    <div class="row" style="cursor:default">
      <div class="row-main">
        <div class="b" style="color:var(--ink)">${L('set.author')}</div>
      </div>
      <span style="font-size:var(--fs-b);color:var(--ink)">${esc(AUTHOR)}</span>
      <span class="mono" style="font-size:var(--fs-m);color:var(--ink3)">@${esc(GH_USER)}</span>
    </div>
    ${repoRow()}
    <div class="row" data-act="to-explain">
      <div class="row-main"><div class="b" style="color:var(--ink)">${L('set.why')}</div></div>
      ${M('chevron_right', 's18')}
    </div>
  </div>

  <div class="m" style="color:var(--ink3);line-height:1.75;margin-top:16px;padding:0 2px">${L('set.legal', { a: esc(AUTHOR) })}</div>
</div>
${dock(2, false)}`;

export { topBrand, topBack, dock, thumbBox, esc };