// ComfyUI 的配方是一段 JSON（存在 PNG 的 prompt 块里）。
//
// 关键原则：不认节点名字，只认数据形状。
// 别人的机器上装的是别的插件、节点起的是别的名字，只要字段还叫 ckpt_name / lora_name /
// steps，就该读得出来。认不出的节点不报错，记一条提醒就跳过。

const MODEL_KEY = /^(ckpt_name|unet_name|model_name|base_model|checkpoint|checkpoint_name)$/i;
const LORA_KEY = /^lora(_name|_file)?(_\d+)?$/i;
const TEXT_KEY = /^(text|text_g|text_l|positive|negative|prompt|prompt_text|提示词|正向|反向)$/i;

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

function textOf(node) {
  const inp = (node && node.inputs) || {};
  let best = '';
  for (const [k, v] of Object.entries(inp)) {
    if (typeof v === 'string' && TEXT_KEY.test(k) && v.length > best.length) best = v;
  }
  return best;
}

function isLink(v) {
  return Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'number';
}

// 从 KSampler 的一个出口往上追，穿过 LoRA、Conditioning* 这些中间节点，
// 找到真正写字的那一段。取走得最深的那条（离写字的地方最近）。
function resolveText(prompt, link) {
  if (!isLink(link)) return '';
  const visited = new Set();
  const queue = [{ id: link[0], depth: 0 }];
  let best = { text: '', depth: -1 };

  while (queue.length && visited.size < 400) {
    const { id, depth } = queue.shift();
    if (visited.has(id)) continue;
    visited.add(id);
    const node = prompt[id];
    if (!node) continue;

    const ct = String(node.class_type || '');
    if (ct === 'ConditioningZeroOut') continue; // 明确写了"负向为空"

    const t = textOf(node);
    if (t && depth > best.depth) best = { text: t, depth };
    else if (t && depth === best.depth && t.length > best.text.length) best = { text: t, depth };

    const inp = node.inputs || {};
    for (const [k, v] of Object.entries(inp)) {
      if (!isLink(v)) continue;
      // 只在条件相关的入口上继续追，不去追模型和文本编码器
      if (/conditioning|positive|negative|^clip$/i.test(k)) {
        queue.push({ id: v[0], depth: depth + 1 });
      }
    }
  }

  return best.text;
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
        const keys = ['strength' + (suf ? '_' + suf : ''), 'strength_model' + (suf ? '_' + suf : ''),
          'lora_strength' + (suf ? '_' + suf : ''), 'weight' + (suf ? '_' + suf : '')];
        let s = null;
        for (const key of keys) {
          if (inp[key] != null && !isNaN(Number(inp[key]))) { s = Number(inp[key]); break; }
        }
        let sc = null;
        const clipKey = 'strength_clip' + (suf ? '_' + suf : '');
        if (inp[clipKey] != null && !isNaN(Number(inp[clipKey]))) sc = Number(inp[clipKey]);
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
      if (k === 'seed' && (typeof v === 'number' || typeof v === 'string') && seed == null) seed = v;
      if (k === 'width' && typeof v === 'number' && width == null) width = v;
      if (k === 'height' && typeof v === 'number' && height == null) height = v;
    }

    if (!ct) warnings.push('有一个节点没有类型，跳过了');
    else if (!/^(KSampler|CLIPTextEncode|CheckpointLoader|UNETLoader|VAELoader|CLIPLoader|SaveImage|PreviewImage|EmptyLatentImage|EmptySD3LatentImage)/.test(ct)) {
      unknownNodes.add(ct);
    }
  }

  if (samplerNode) {
    positive = resolveText(prompt, samplerNode.node.inputs.positive);
    negative = resolveText(prompt, samplerNode.node.inputs.negative);
  } else {
    warnings.push('没找到采样节点，提示词可能读不全');
    // 兜底：所有文本字段里最长的当正向
    let longest = '';
    for (const [, node] of entries) {
      const t = textOf(node);
      if (t.length > longest.length) longest = t;
    }
    positive = longest;
  }

  if (!width && samplerNode) {
    for (const [, node] of entries) {
      const inp = node.inputs || {};
      if (typeof inp.width === 'number' && typeof inp.height === 'number') {
        width = inp.width; height = inp.height; break;
      }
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
    nodeCount: entries.length,
    unknownNodes: [...unknownNodes],
    warnings,
  };
}
