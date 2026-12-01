// NovelAI：PNG 的 Comment 块里是一段 JSON，键名和 A1111 / ComfyUI 都不一样。
//
//   {"prompt":"1girl, masterpiece", "uc":"bad hands", "steps":28, "scale":5,
//    "sampler":"k_euler_ancestral", "seed":1234567, "width":832, "height":1216,
//    "noise_schedule":"native", "cfg_rescale":0}
//
// 正向是 prompt，负向是 uc，提示词强度是 scale（等于别家的 CFG）。
// 这套键名是他们自己定的，别拿 A1111 的字段名硬套。

function num(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return isNaN(n) ? null : n;
}

export function looksLikeNovelAi(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  // 有 prompt 还不够（ComfyUI 的 API 记录也叫 prompt），得有 uc / sampler / steps 才算
  if (typeof obj.prompt !== 'string') return false;
  return 'uc' in obj || 'sampler' in obj || 'steps' in obj || 'noise_schedule' in obj;
}

export function parseNovelAi(obj) {
  if (!looksLikeNovelAi(obj)) return null;

  // v4 把正向放在 v4_prompt.caption.base_caption；prompt 本身还是拼接后的整段，优先用它
  const caption = obj.v4_prompt && obj.v4_prompt.caption;
  const positive = obj.prompt || (caption && caption.base_caption) || '';
  const negative = typeof obj.uc === 'string' ? obj.uc : '';

  const extras = {};
  for (const k of ['cfg_rescale', 'noise_schedule', 'uncond_scale']) {
    if (obj[k] != null) extras[k] = obj[k];
  }

  return {
    positive,
    negative,
    // 他们不写底模名字，留着空 → 上层会提示「这张图里没写底模」
    checkpointName: typeof obj.model === 'string' ? obj.model : '',
    loras: [],                       // NovelAI 的加料写在 prompt 的文字里，没有权重语法
    steps: num(obj.steps),
    sampler: typeof obj.sampler === 'string' ? obj.sampler : '',
    cfg: num(obj.scale),
    seed: obj.seed != null ? String(obj.seed) : null,
    width: num(obj.width),
    height: num(obj.height),
    extras,
    warnings: [],
  };
}
