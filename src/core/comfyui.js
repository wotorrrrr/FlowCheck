// ComfyUI 的配方是一段 JSON（存在 PNG 的 prompt 块里）。
//
// 关键原则：不认节点名字，只认数据形状。
// 别人的机器上装的是别的插件、节点起的是别的名字，只要字段还叫 ckpt_name / lora_name /
// steps，就该读得出来。认不出的节点不报错，记一条提醒就跳过。

const MODEL_KEY = /^(ckpt_name|unet_name|model_name|base_model|checkpoint|checkpoint_name)$/i;
const LORA_KEY = /^lora(_name|_file)?(_\d+)?$/i;

// 强字段：一看就是提示词本身
const TEXT_KEY = /^(text|text_g|text_l|text_positive|text_negative|positive|negative|prompt|prompt_text|clip_l|t5xxl|提示词|正向|反向)$/i;
// 弱字段：只在「顺着提示词连线追过来」的节点上认（PrimitiveString 之类把字放在 value / string 里）
const TEXT_SOFT = /^(value|string|text_value|content)$/i;
// 同一段提示词被拆成两半写的字段（Flux / SDXL），要拼起来
const PAIR_KEYS = ['text_g', 'text_l', 'clip_l', 't5xxl'];
const SEED_KEY = /^(seed|noise_seed|rand_seed)$/i;

const MODEL_EXT = /\.(safetensors|ckpt|pt|pth|gguf|bin)$/i;

export const cleanName = (s) =>
  String(s || '').replace(/\\/g, '/').split('/').pop().replace(MODEL_EXT, '');

// ComfyUI 写出来的 JSON 里会混进 NaN / Infinity（Python 放行，浏览器直接报错）
export function parseLoose(raw) {
  try {
    return JSON.parse(raw);
  } catch (e) {
    const cleaned = raw.replace(/([:,\[]\s*)(-?Infinity|NaN)(?=\s*[,}\]])/g, '$1null');
    return JSON.parse(cleaned);
  }
}

function uniqJoin(list) {
  const out = [];
  for (const s of list) {
    const t = String(s || '').trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out.join('\n');
}

// 读一个节点上写的字。side 用来区分正向/负向（同一节点上可能两个字段都有）。
// soft=true 时才认 value / string 这类弱字段。
function textOf(node, side = '', soft = false) {
  const inp = (node && node.inputs) || {};
  const hit = [];
  for (const [k, v] of Object.entries(inp)) {
    if (typeof v !== 'string' || !v.trim()) continue;
    const strong = TEXT_KEY.test(k);
    if (!strong && !(soft && TEXT_SOFT.test(k))) continue;
    if (side === 'positive' && /negative|反向/i.test(k)) continue;
    if (side === 'negative' && /positive|正向/i.test(k)) continue;
    hit.push([k.toLowerCase(), v.trim()]);
  }
  if (!hit.length) return '';

  // Flux 的 clip_l + t5xxl、SDXL 的 text_g + text_l 是同一段词的两半，拼起来才算完整
  const pairs = hit.filter(([k]) => PAIR_KEYS.includes(k))
    .sort((a, b) => PAIR_KEYS.indexOf(a[0]) - PAIR_KEYS.indexOf(b[0]));
  if (pairs.length > 1) return uniqJoin(pairs.map((p) => p[1]));

  return hit.reduce((best, cur) => (cur[1].length > best.length ? cur[1] : best), '');
}

function isLink(v) {
  return Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'number';
}

// 文本框里写什么就读出什么，一个字节都不动（D-47 / P-11）。
// 以前这里会把结构化 JSON 拆开只留 summary.caption，items 那一半（1,060 字）就这么丢了；
// 复制出去要能直接粘回 ComfyUI，所以整段原样输出。别再加缩进、换行、trim。
const literalText = (s) => (typeof s === 'string' ? s : String(s == null ? '' : s));

// 拼接节点上方那个下拉写的是人话（「逗号+空格」），换成真分隔符
function sepOf(node) {
  const s = String(((node && node.inputs) || {}).separator || '');
  if (/换行|newline|\\n/i.test(s)) return '\n';
  if (/空格|space/i.test(s) && !/逗号|comma/i.test(s)) return ' ';
  return ', ';
}

// 把一个输入口的值读成文字：直接是字就读字，是连线就追到上游（最多 5 层）
function readLiteral(prompt, v, depth = 0) {
  if (typeof v === 'string') return literalText(v);
  if (!isLink(v) || depth >= 5) return '';
  const node = prompt[v[0]];
  if (!node) return '';
  const inp = node.inputs || {};

  // 文本联结（text2 / text3 / text_1…）要按序号拼起来
  const segs = Object.entries(inp)
    .filter(([k]) => /^text_?\d+$/i.test(k))
    .sort((a, b) => Number(a[0].replace(/\D/g, '')) - Number(b[0].replace(/\D/g, '')));
  if (segs.length > 1) {
    const parts = segs.map(([, vv]) => readLiteral(prompt, vv, depth + 1)).filter(Boolean);
    return parts.join(sepOf(node));
  }

  const t = textOf(node, '', true);
  if (t) return literalText(t);

  for (const [k, vv] of Object.entries(inp)) {
    if (isLink(vv) && (TEXT_KEY.test(k) || TEXT_SOFT.test(k))) return readLiteral(prompt, vv, depth + 1);
  }
  return '';
}

// 一个节点上到底写了什么字：优先看拼接节点的各段，其次看普通文本字段
// D-48 / P-14：latent 的宽高不是数字而是连线时，顺着它找到预设节点。
// 节点里存的是 resolution_json 字符串，里面还有一层 JSON：{"width":1216,"height":1024}。
// 只认数据形状（宽高两条线指向同一个写 resolution_json 的节点），不认节点名。
function presetSize(prompt, node) {
  const inp = (node && node.inputs) || {};
  if (!isLink(inp.width) || !isLink(inp.height) || inp.width[0] !== inp.height[0]) return null;
  const upstream = prompt[inp.width[0]];
  if (!upstream) return null;
  const raw = (upstream.inputs || {}).resolution_json;
  if (raw == null) return null;
  let obj = raw;
  try { if (typeof raw === 'string') obj = JSON.parse(raw); } catch (e) { return null; }
  const w = Number(obj && obj.width), h = Number(obj && obj.height);
  return (w > 0 && h > 0) ? { w, h } : null;
}

function nodeText(prompt, node, side, soft) {
  const inp = (node && node.inputs) || {};
  const segs = Object.entries(inp)
    .filter(([k]) => /^text_?\d+$/i.test(k))
    .sort((a, b) => Number(a[0].replace(/\D/g, '')) - Number(b[0].replace(/\D/g, '')));
  if (segs.length > 1) {
    const parts = segs.map(([, v]) => readLiteral(prompt, v, 1)).filter(Boolean);
    if (parts.length) return parts.join(sepOf(node));
  }
  return textOf(node, side, soft);
}

// 从 KSampler 的一个出口往上追，穿过 LoRA、Conditioning* 这些中间节点，
// 找到真正写字的那一段。
//
// 两种追法都要走：
//   ① conditioning 类连线（正向 → 条件节点 → 再往上的条件节点）
//   ② 文字类连线（CLIPTextEncode.text 接了 PrimitiveString，字在上游节点的 value 里）
//      这一种以前没跟，结果就是「加料读到了、提示词是空的」。
//
// 取**离采样器最近**的那一层写字节点（depth 最小），同层再比长度。
// 以前是「越深越优先」，会出事：LoraManager 这类节点自己带一段 <lora:…> 文字，
// 而正负两个编码器的 clip 都接到它上面，于是顺着 clip 一路往上反而把标签串当成了提示词。
// 所以 clip 这条线不追——clip 是文本编码器的输入，字不会长在它后面。
function resolveText(prompt, link, side = '') {
  if (!isLink(link)) return '';
  const visited = new Set();
  const queue = [{ id: link[0], depth: 0, soft: false }];
  let best = { text: '', depth: Infinity };

  while (queue.length && visited.size < 400) {
    const { id, depth, soft } = queue.shift();
    if (visited.has(id)) continue;
    visited.add(id);
    const node = prompt[id];
    if (!node) continue;

    const ct = String(node.class_type || '');
    if (ct === 'ConditioningZeroOut') continue; // 明确写了"负向为空"

    const t = nodeText(prompt, node, side, soft);
    if (t && depth < best.depth) best = { text: t, depth };
    else if (t && depth === best.depth && t.length > best.text.length) best = { text: t, depth };

    const inp = node.inputs || {};
    for (const [k, v] of Object.entries(inp)) {
      if (!isLink(v)) continue;
      if (/conditioning|positive|negative/i.test(k)) {
        // 只在条件相关的入口上继续追，不去追模型和文本编码器
        queue.push({ id: v[0], depth: depth + 1, soft: false });
      } else if (TEXT_KEY.test(k) || TEXT_SOFT.test(k)) {
        // 文字本身是连线 → 追到上游，并允许那边用 value / string 这类弱字段
        queue.push({ id: v[0], depth: depth + 1, soft: true });
      }
    }
  }

  return best.text;
}

// 种子也常常是连线（CR Seed / RandomNoise），顺着追几层拿到数字
function resolveSeed(prompt, v, depth = 0) {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && !isNaN(Number(v))) return Number(v);
  if (isLink(v) && depth < 6) {
    const node = prompt[v[0]];
    if (!node) return null;
    const inp = node.inputs || {};
    for (const [k, vv] of Object.entries(inp)) {
      if (SEED_KEY.test(k)) return resolveSeed(prompt, vv, depth + 1);
    }
    // PrimitiveInt 这类节点把数字放在 value 里
    if (typeof inp.value === 'number' && isFinite(inp.value)) return inp.value;
  }
  return null;
}


export function parseComfy(promptJson) {
  const prompt = typeof promptJson === 'string' ? parseLoose(promptJson) : promptJson;
  if (!prompt || typeof prompt !== 'object') return null;

  const entries = Object.entries(prompt);
  const loras = [];
  const warnings = [];
  const modelCand = [];
  const fallbackFiles = [];
  const unknownNodes = new Set();

  let steps = null;
  let sampler = '';
  let cfg = null;
  let seed = null;
  let width = null;
  let height = null;
  let widthFromPreset = false;
  let positive = '';
  let negative = '';
  let samplerNode = null;

  for (const [id, node] of entries) {
    const ct = String(node.class_type || '');
    const inp = node.inputs || {};

    if (inp.positive && inp.negative) samplerNode = samplerNode || { id, node };

    for (const [k, v] of Object.entries(inp)) {
      if (typeof v === 'string' && MODEL_KEY.test(k) && MODEL_EXT.test(v)) {
        modelCand.push({ name: v, pri: /ckpt/i.test(k) ? 0 : /unet/i.test(k) ? 1 : 2 });
      }
      if (typeof v === 'string' && MODEL_EXT.test(v) && !/lora/i.test(k)) fallbackFiles.push(v);

      // 一串加料塞在一个框里（LoraManager 这类）
      if (Array.isArray(v) && v.length && v.every((x) => x && typeof x === 'object' && ('name' in x || 'lora' in x))) {
        for (const l of v) {
          const nm = l.name || l.lora;
          if (!nm) continue;
          const s = l.strength != null ? l.strength : l.clipStrength != null ? l.clipStrength : l.weight;
          loras.push({
            name: cleanName(nm),
            strengthModel: s != null ? Number(s) : null,
            strengthClip: l.clipStrength != null ? Number(l.clipStrength) : (s != null ? Number(s) : null),
          });
        }
      }

      // 名字和力度分两个字段写（含 lora_name_1 / strength_1 这种堆栈）
      if (typeof v === 'string' && LORA_KEY.test(k) && v.trim()) {
        const suf = (k.match(/_(\d+)$/) || ['', ''])[1];
        const S = suf ? '_' + suf : '';
        // 堆栈里被关掉的那一路不列（CR LoRA Stack 用 switch_N: On/Off）
        const sw = inp['switch' + S];
        if (sw != null && /^(off|false|0|no|关)$/i.test(String(sw).trim())) continue;

        const keys = ['strength' + S, 'strength_model' + S, 'lora_strength' + S,
          'weight' + S, 'model_weight' + S];
        let s = null;
        for (const key of keys) {
          if (inp[key] != null && !isNaN(Number(inp[key]))) { s = Number(inp[key]); break; }
        }
        let sc = null;
        for (const clipKey of ['strength_clip' + S, 'clip_weight' + S]) {
          if (inp[clipKey] != null && !isNaN(Number(inp[clipKey]))) { sc = Number(inp[clipKey]); break; }
        }
        loras.push({ name: cleanName(v), strengthModel: s, strengthClip: sc != null ? sc : s });
      }

      // 写成 <lora:名字:0.4:0.4> 一行字
      if (typeof v === 'string' && v.indexOf('<lora:') !== -1) {
        const re = /<lora:([^:>]+):(-?[\d.]+)(?::(-?[\d.]+))?>/gi;
        let m;
        while ((m = re.exec(v))) {
          loras.push({
            name: cleanName(m[1]),
            strengthModel: Number(m[2]),
            strengthClip: m[3] != null ? Number(m[3]) : Number(m[2]),
          });
        }
      }

      if (k === 'steps' && typeof v === 'number' && steps == null) steps = v;
      if (k === 'sampler_name' && typeof v === 'string' && !sampler) sampler = v;
      if (k === 'cfg' && typeof v === 'number' && cfg == null) cfg = v;
      // 种子常常接的是连线（CR Seed / RandomNoise），顺着追
      if (SEED_KEY.test(k) && seed == null) {
        const s = resolveSeed(prompt, v);
        if (s != null) seed = s;
      }
      if (k === 'width' && typeof v === 'number' && width == null) width = v;
      if (k === 'height' && typeof v === 'number' && height == null) height = v;
    }

    if (!ct) warnings.push('有一个节点没有类型，跳过了');
    else if (!/^(KSampler|CLIPTextEncode|CheckpointLoader|UNETLoader|VAELoader|CLIPLoader|SaveImage|PreviewImage|EmptyLatentImage|EmptySD3LatentImage)/.test(ct)) {
      unknownNodes.add(ct);
    }
  }

  if (samplerNode) {
    positive = resolveText(prompt, samplerNode.node.inputs.positive, 'positive');
    negative = resolveText(prompt, samplerNode.node.inputs.negative, 'negative');
  } else {
    // 没有单个节点同时带 positive / negative（SamplerCustom 那套常见），
    // 就分开找：谁有 positive 出口就当正向，谁有 negative 出口就当负向
    let posLink = null;
    let negLink = null;
    for (const [, node] of entries) {
      const inp = node.inputs || {};
      if (!posLink && isLink(inp.positive)) posLink = inp.positive;
      if (!negLink && isLink(inp.negative)) negLink = inp.negative;
      if (posLink && negLink) break;
    }
    if (posLink) {
      positive = resolveText(prompt, posLink, 'positive');
      negative = negLink ? resolveText(prompt, negLink, 'negative') : '';
    } else {
      warnings.push('没找到采样节点，提示词可能读不全');
      // 兜底：所有文本字段里最长的当正向（这一路允许认 value / string）
      let longest = '';
      for (const [, node] of entries) {
        const t = textOf(node, '', true);
        if (t.length > longest.length) longest = t;
      }
      positive = longest;
    }
  }

  if (!width) {
    for (const [, node] of entries) {
      const inp = node.inputs || {};
      if (typeof inp.width === 'number' && typeof inp.height === 'number') {
        width = inp.width; height = inp.height; break;
      }
    }
  }

  // D-48：宽高是连线时，取预设里设的分辨率（出图尺寸），不是存盘的图片像素。
  // 这一段只在上面的字面规则没读到时才走，所以原来 398 张的取值一个数都不会变。
  if (!widthFromPreset) {
    for (const [, node] of entries) {
      const ps = presetSize(prompt, node);
      if (ps) { width = ps.w; height = ps.h; widthFromPreset = true; break; }
    }
  }

  if (modelCand.length) {
    modelCand.sort((a, b) => a.pri - b.pri);
  }
  const modelName = modelCand.length ? modelCand[0].name : (fallbackFiles[0] || '');

  const seen = new Set();
  const uniq = loras.filter((l) => {
    const k = l.name + '|' + l.strengthModel;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  if (!modelName) warnings.push('没找到底模');
  if (unknownNodes.size) warnings.push(`${unknownNodes.size} 种自定义节点没认出来，不影响已读到的部分`);

  return {
    positive,
    negative,
    checkpointName: modelName,
    loras: uniq,
    steps,
    sampler,
    cfg,
    seed,
    width,
    height,
    widthFromPreset,   // read.js 据此别用图片像素盖掉预设值（D-48）
    nodeCount: entries.length,
    unknownNodes: [...unknownNodes],
    warnings,
  };
}

// ── 只存了界面版记录的图 ────────────────────────────────────────────
// 有些图（被别的工具重存过、或者保存时没勾「记录执行参数」）PNG 里只有 workflow 块，
// 那是编辑器的画布结构：nodes 带 widgets_values，连线单独一张表。
// 这里把它翻译成执行版的形状，再交给 parseComfy，好处是两边只有一套读取逻辑。
//
// 只做能确定的事：widget.name 齐全且个数对得上就按名字对；对不上只对少数认识的
// 节点按固定顺序兜底（KSampler 的种子后面夹了个「生成后动作」下拉，位置会错开）。
export function parseWorkflow(wfJson) {
  const wf = typeof wfJson === 'string' ? parseLoose(wfJson) : wfJson;
  if (!wf || !Array.isArray(wf.nodes)) return null;

  const links = new Map();
  for (const l of wf.links || []) {
    if (Array.isArray(l)) links.set(l[0], { from: String(l[1]), slot: Number(l[2]) || 0 });
    else if (l && l.id != null) links.set(l.id, { from: String(l.origin_id), slot: Number(l.origin_slot) || 0 });
  }

  const pseudo = {};
  for (const n of wf.nodes) {
    if (!n || n.id == null) continue;
    const type = String(n.type || '');
    const inputs = {};
    const wv = Array.isArray(n.widgets_values) ? n.widgets_values : null;
    const withWidget = (n.inputs || []).filter((i) => i && i.widget && i.widget.name);

    if (wv && withWidget.length && withWidget.length === wv.length) {
      withWidget.forEach((i, idx) => { inputs[i.widget.name] = wv[idx]; });
    } else if (wv) {
      if (/CLIPTextEncode$/i.test(type) && typeof wv[0] === 'string') inputs.text = wv[0];
      else if (/CheckpointLoaderSimple$/i.test(type)) inputs.ckpt_name = wv[0];
      else if (/^UNETLoader$/i.test(type)) inputs.unet_name = wv[0];
      else if (/^LoraLoader$/i.test(type)) {
        inputs.lora_name = wv[0]; inputs.strength_model = wv[1]; inputs.strength_clip = wv[2];
      } else if (/^KSampler$/i.test(type)) {
        // [种子, 生成后动作, 步数, CFG, 采样器, 调度器, 降噪]
        inputs.seed = wv[0]; inputs.steps = wv[2]; inputs.cfg = wv[3]; inputs.sampler_name = wv[4];
      }
    }

    for (const i of n.inputs || []) {
      if (!i || i.link == null || !i.name) continue;
      const L = links.get(i.link);
      if (L) inputs[i.name] = [L.from, L.slot];
    }

    pseudo[String(n.id)] = { class_type: type, inputs };
  }

  const parsed = parseComfy(pseudo);
  if (!parsed) return null;
  parsed.warnings.unshift('这张图只存了界面版记录，参数是从界面记录推的');
  return parsed;
}

