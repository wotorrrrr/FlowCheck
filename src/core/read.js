// 总入口：给一个文件，还一张配方。
// 输出照着 ARCHITECTURE.md 第 3 节的 Recipe 契约来，字段名不改。

import { detect, KIND, makeBufferedReader } from './format.js';
import { readPng } from './png.js';
import { readJpeg, sniffPlainText } from './jpeg.js';
import { readWebp } from './webp.js';
import { parseComfy, parseWorkflow, parseLoose } from './comfyui.js';
import { parseA1111, looksLikeA1111 } from './a1111.js';
import { looksLikeNovelAi, parseNovelAi } from './novelai.js';
import { modelRef } from './naming.js';

export const STATUS = {
  FOUND: 'found',
  PARTIAL: 'partial',
  MISSING: 'missing',
  UNSUPPORTED: 'unsupported',
  ERROR: 'error',
};

function emptyRecipe(status, warnings = []) {
  return {
    status,
    source: 'none',
    format: null,
    checkpoint: null,
    loras: [],
    positive: '',
    negative: '',
    steps: null,
    extras: {},
    rawChunks: {},
    warnings,
  };
}

// 从一堆文本块里挑出"最像配方"的那一段
function pickPayload(texts, sniffed) {
  const t = texts || {};

  if (t.prompt && typeof t.prompt === 'string') {
    try {
      const obj = parseLoose(t.prompt);
      if (obj && typeof obj === 'object') return { kind: 'comfy', payload: obj };
    } catch (e) { /* 继续往下试 */ }
  }

  for (const key of ['parameters', 'Parameters']) {
    if (t[key] && looksLikeA1111(t[key])) return { kind: 'a1111', payload: t[key] };
  }

  // NovelAI：Comment 块里是一段 JSON，键名自成一套（prompt / uc / scale）
  if (typeof t.Comment === 'string') {
    try {
      const obj = JSON.parse(t.Comment);
      if (looksLikeNovelAi(obj)) return { kind: 'novelai', payload: obj };
    } catch (e) { /* 不是 JSON 就往下走 */ }
  }

  for (const key of ['UserComment', 'ImageDescription', 'XMP']) {
    const v = t[key];
    if (!v) continue;
    if (looksLikeA1111(v)) return { kind: 'a1111', payload: v };
    const trimmed = v.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const obj = parseLoose(trimmed);
        if (obj && typeof obj === 'object') return { kind: 'comfy', payload: obj };
      } catch (e) { /* 忽略 */ }
    }
  }

  if (sniffed && looksLikeA1111(sniffed)) return { kind: 'a1111', payload: sniffed };

  // 只有界面版记录（少了执行时的真实参数），先按退化处理
  if (t.workflow) return { kind: 'workflowOnly', payload: t.workflow };

  return null;
}

export async function readRecipe(file, options = {}) {
  const read = makeBufferedReader(file);
  const result = { format: null, recipe: null, texts: {}, warnings: [], bytesRead: 0 };

  try {
    const head = await read(0, 32);
    const kind = detect(head);
    result.format = kind;

    let texts = {};
    let payload = null;

    if (kind === KIND.PNG) {
      const r = await readPng(file, read);
      texts = r.texts;
      result.bytesRead = r.bytesRead;
      result.stoppedAt = r.stoppedAt;
      if (r.width && r.height) { result.width = r.width; result.height = r.height; }
      payload = pickPayload(texts, null);
    } else if (kind === KIND.JPEG) {
      const r = await readJpeg(file, read);
      texts = r.texts;
      result.warnings.push(...(r.warnings || []));
      payload = pickPayload(texts, null);
      if (!payload) {
        const sniffed = await sniffPlainText(file, read);
        if (sniffed) { payload = { kind: 'a1111', payload: sniffed }; result.warnings.push('参数是在文件尾部找到的'); }
      }
    } else if (kind === KIND.WEBP) {
      const r = await readWebp(file, read);
      texts = r.texts;
      payload = pickPayload(texts, null);
      if (!payload) {
        const sniffed = await sniffPlainText(file, read);
        if (sniffed) payload = { kind: 'a1111', payload: sniffed };
      }
    } else {
      // 不认识的容器，最后试一次明文扫描
      const sniffed = await sniffPlainText(file, read);
      if (sniffed) payload = { kind: 'a1111', payload: sniffed };
    }

    // 去掉读坏的空键
    for (const k of Object.keys(texts)) if (texts[k] == null) delete texts[k];
    result.texts = texts;

    if (!payload) {
      const hasAny = Object.keys(texts).length > 0;
      result.recipe = emptyRecipe(hasAny ? STATUS.UNSUPPORTED : STATUS.MISSING);
      return result;
    }

    if (payload.kind === 'workflowOnly') {
      // 只有界面版记录也试着读一次：能读出多少算多少，读不出才退回旧行为
      const wf = parseWorkflow(payload.payload);
      if (wf) {
        const rec = toRecipe(wf, 'comfyui', 'ui');
        if (result.width && result.height) {
          rec.extras.width = result.width;
          rec.extras.height = result.height;
        }
        result.recipe = rec;
        return result;
      }
      const r = emptyRecipe(STATUS.PARTIAL, ['这张图只存了界面版的记录，参数可能不全']);
      r.source = 'ui';
      r.format = 'comfyui';
      result.recipe = r;
      return result;
    }

    let parsed = null;
    if (payload.kind === 'comfy') {
      parsed = parseComfy(payload.payload);
      if (parsed) {
        result.recipe = toRecipe(parsed, 'comfyui', 'api');
        // 文件头读出来的尺寸优先 —— 但预设里明写了出图尺寸时除外（D-48 / P-14）：
        // 图片像素是「结果」（可能被放大过），卡上要写的是「参数」，照它复现才对。
        if (result.width && result.height && !parsed.widthFromPreset) {
          result.recipe.extras.width = result.width;
          result.recipe.extras.height = result.height;
        }
        return result;
      }
    } else if (payload.kind === 'novelai') {
      parsed = parseNovelAi(payload.payload);
      if (parsed) { result.recipe = toRecipe(parsed, 'novelai', 'api'); return result; }
    } else {
      parsed = parseA1111(payload.payload);
      if (parsed) { result.recipe = toRecipe(parsed, 'a1111', 'api'); return result; }
    }

    result.recipe = emptyRecipe(STATUS.UNSUPPORTED, ['读到了东西，但认不出是什么格式']);
    return result;
  } catch (e) {
    const r = emptyRecipe(STATUS.ERROR, ['文件读不了：' + (e && e.message ? e.message : String(e))]);
    result.recipe = r;
    return result;
  }
}

function toRecipe(p, format, source) {
  const warnings = [...(p.warnings || [])];
  const checkpoint = p.checkpointName ? modelRef(p.checkpointName) : null;

  if (!checkpoint) warnings.push('这张图里没写底模');
  if (!p.positive) warnings.push('没读到正向提示词');

  const missingCore = !checkpoint || (!p.positive && p.steps == null);
  const status = missingCore ? STATUS.PARTIAL : STATUS.FOUND;

  const extras = { ...(p.extras || {}) };
  if (p.cfg != null) extras.cfg = p.cfg;
  if (p.sampler) extras.sampler = p.sampler;
  if (p.seed != null) extras.seed = p.seed;
  if (p.width != null) extras.width = p.width;
  if (p.height != null) extras.height = p.height;
  if (format === 'comfyui' && p.nodeCount != null) extras.nodeCount = p.nodeCount;

  return {
    status,
    source,
    format,
    checkpoint,
    loras: (p.loras || []).map((l, i) => ({
      name: l.name,
      strengthModel: l.strengthModel == null ? null : Number(l.strengthModel),
      strengthClip: l.strengthClip == null ? null : Number(l.strengthClip),
      order: i,
    })),
    positive: p.positive || '',
    negative: p.negative || '',
    steps: p.steps == null ? null : Number(p.steps),
    extras,
    rawChunks: {},
    warnings,
  };
}

export { modelRef };
