// 跑真图 + 假图，逐条比对期望值。
// 用法：node test/run.mjs [额外的图片目录]

import fs from 'fs';
import path from 'path';
import { readRecipe, STATUS, modelRef } from '../src/core/read.js';
import { parseComfy, parseWorkflow } from '../src/core/comfyui.js';
import { historyShots, keptOnHistoryClear, droppedOnHistoryClear } from '../src/app/db.js';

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

// ── 各种写法的配方（都没有图片，直接喂 JSON）────────────────────────
// 这几类以前读不出来，现在必须一直读得出来。
const LORA_STD = {
  '90': { class_type: 'LoraLoader', inputs: { lora_name: 'style_a.safetensors', strength_model: 0.8, strength_clip: 0.8, model: ['60', 0], clip: ['61', 0] } },
  '60': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'base.safetensors' } },
};

// P-11 原文回归：summary.caption 不能吃掉 items，整段必须一字不差（D-47）
const JSON_LITERAL = '{"summary":{"caption":"a candy shop under white cumulus clouds"},'
  + '"items":[{"label":"two sailor-uniform girls","bbox":[-336,-368,480,-16],"bbox_format":"yxyx"}],'
  + '"note":"keep every byte"}';
const FORMS = [
  {
    name: '标准 CLIPTextEncode（text 直接写字）',
    wf: {
      '3': { class_type: 'KSampler', inputs: { positive: ['6', 0], negative: ['7', 0], seed: 1, steps: 28, cfg: 7 } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: 'a girl driving a car, anime style', clip: ['4', 0] } },
      '7': { class_type: 'CLIPTextEncode', inputs: { text: 'bad hands', clip: ['4', 0] } },
      ...LORA_STD,
    },
    pos: ['a girl driving a car'], neg: ['bad hands'], loras: 1, seed: 1,
  },
  {
    name: 'Flux 双文本（clip_l + t5xxl）',
    wf: {
      '3': { class_type: 'KSampler', inputs: { positive: ['8', 0], negative: ['9', 0], seed: 2, steps: 20 } },
      '8': { class_type: 'FluxGuidance', inputs: { conditioning: ['6', 0], guidance: 3.5 } },
      '6': { class_type: 'CLIPTextEncodeFlux', inputs: { clip_l: 'anime girl driving', t5xxl: 'masterpiece, detailed background, car interior', clip: ['4', 0] } },
      '9': { class_type: 'CLIPTextEncodeFlux', inputs: { clip_l: '', t5xxl: '', clip: ['4', 0] } },
      ...LORA_STD,
    },
    pos: ['anime girl driving', 'masterpiece'], neg: [], loras: 1, seed: 2,
  },
  {
    name: '提示词接的是连线（PrimitiveString 的 value）',
    wf: {
      '3': { class_type: 'KSampler', inputs: { positive: ['6', 0], negative: ['7', 0], seed: 3, steps: 8 } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: ['11', 0], clip: ['4', 0] } },
      '11': { class_type: 'PrimitiveStringMultiline', inputs: { value: 'a girl getting dressed, rim lighting' } },
      '7': { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['6', 0] } },
      ...LORA_STD,
    },
    pos: ['a girl getting dressed'], neg: [], loras: 1, seed: 3,
  },
  {
    name: '字段名 text_positive / text_negative',
    wf: {
      '3': { class_type: 'KSampler', inputs: { positive: ['6', 0], negative: ['7', 0], seed: 4, steps: 30 } },
      '6': { class_type: 'SomeTextNode', inputs: { text_positive: 'city at night, neon' } },
      '7': { class_type: 'SomeTextNode', inputs: { text_negative: 'blurry, lowres' } },
      ...LORA_STD,
    },
    pos: ['city at night'], neg: ['blurry'], loras: 1, seed: 4,
  },
  {
    name: 'SamplerCustom（正负向在两个节点上）',
    wf: {
      '10': { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['12', 0], guider: ['13', 0] } },
      '13': { class_type: 'CFGGuider', inputs: { positive: ['6', 0], negative: ['7', 0], cfg: 7 } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: 'wide shot, mountains', clip: ['4', 0] } },
      '7': { class_type: 'CLIPTextEncode', inputs: { text: 'watermark', clip: ['4', 0] } },
      ...LORA_STD,
    },
    pos: ['wide shot'], neg: ['watermark'], loras: 1, seed: null,
  },
  {
    name: '种子接的是 PrimitiveInt',
    wf: {
      '3': { class_type: 'KSampler', inputs: { positive: ['6', 0], negative: ['7', 0], seed: ['28', 0], steps: 8 } },
      '28': { class_type: 'PrimitiveInt', inputs: { value: 203198923109561 } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: 'portrait, soft light', clip: ['4', 0] } },
      '7': { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['6', 0] } },
      ...LORA_STD,
    },
    pos: ['portrait'], neg: [], loras: 1, seed: 203198923109561,
  },
  {
    name: 'CR LoRA Stack（model_weight_N + switch 关掉一路）',
    wf: {
      '3': { class_type: 'KSampler', inputs: { positive: ['6', 0], negative: ['7', 0], seed: 5, steps: 8 } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: 'a girl', clip: ['4', 0] } },
      '7': { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['6', 0] } },
      '80': {
        class_type: 'CR LoRA Stack',
        inputs: {
          switch_1: 'On', lora_name_1: 'a.safetensors', model_weight_1: 0.28, clip_weight_1: 0.16,
          switch_2: 'On', lora_name_2: 'b.safetensors', model_weight_2: 0.85, clip_weight_2: 0.89,
          switch_3: 'Off', lora_name_3: 'c.safetensors', model_weight_3: 0.35, clip_weight_3: 0.58,
        },
      },
      '60': { class_type: 'UNETLoader', inputs: { unet_name: 'base.safetensors' } },
    },
    pos: ['a girl'], neg: [], loras: 2, seed: 5, loraStrengths: [0.28, 0.85],
  },
  {
    name: '正向接在上游带 LoRA 标签的节点上（别被 clip 带跑）',
    wf: {
      '3': { class_type: 'KSampler', inputs: { positive: ['4', 0], negative: ['5', 0], seed: 6, steps: 50, cfg: 3.5 } },
      '4': { class_type: 'CLIPTextEncode', inputs: { text: ['112', 0], clip: ['109', 1] } },
      '5': { class_type: 'CLIPTextEncode', inputs: { text: 'worst quality, watermark', clip: ['109', 1] } },
      '112': { class_type: 'PrimitiveStringMultiline', inputs: { value: 'two girls on a bench, summer light' } },
      '109': { class_type: 'Lora Loader (LoraManager)', inputs: { text: '<lora:style_a:0.20> <lora:style_b:0.60>', clip: ['61', 0] } },
      '60': { class_type: 'UNETLoader', inputs: { unet_name: 'base.safetensors' } },
    },
    pos: ['two girls on a bench'], neg: ['worst quality'], loras: 2, seed: 6,
  },
  {
    name: '文本联结节点（结构化 JSON + 触发词拼起来）',
    wf: {
      '3': { class_type: 'KSampler', inputs: { positive: ['4', 0], negative: ['5', 0], seed: 7, steps: 50 } },
      '4': { class_type: 'CLIPTextEncode', inputs: { text: ['112', 0], clip: ['109', 1] } },
      '5': { class_type: 'CLIPTextEncode', inputs: { text: 'bad anatomy', clip: ['109', 1] } },
      '112': { class_type: 'DanbooruTextConcat', inputs: { separator: '逗号+空格', text2: ['127', 0], text3: ['111', 0] } },
      '127': { class_type: 'CR Text', inputs: { text: '{"summary":{"caption":"a candy shop under white cumulus clouds, two sailor-uniform girls"}}' } },
      '111': { class_type: 'PrimitiveStringMultiline', inputs: { value: '@painterly cine,@softglow_anime' } },
      '109': { class_type: 'Lora Loader (LoraManager)', inputs: { text: '<lora:style_a:0.20>', clip: ['61', 0] } },
      '60': { class_type: 'UNETLoader', inputs: { unet_name: 'base.safetensors' } },
    },
    pos: ['a candy shop under white cumulus clouds', '@painterly cine'], neg: ['bad anatomy'], loras: 1, seed: 7,
  },
  {
    name: '结构化 JSON 提示词原样输出（P-11 / D-47）',
    wf: {
      '3': { class_type: 'KSampler', inputs: { positive: ['6', 0], negative: ['7', 0], seed: 8, steps: 50 } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: ['127', 0], clip: ['61', 0] } },
      '7': { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['6', 0] } },
      '127': { class_type: 'CR Text', inputs: { text: JSON_LITERAL } },
      '60': { class_type: 'UNETLoader', inputs: { unet_name: 'base.safetensors' } },
    },
    pos: ['"bbox":[-336,-368,480,-16]', '"note":"keep every byte"'], neg: [], loras: 0, seed: 8,
    exact: JSON_LITERAL,
  },
  {
    name: 'ResolutionPreset 的 resolution_json（P-14 / D-48）',
    wf: {
      '3': { class_type: 'KSampler', inputs: { positive: ['6', 0], negative: ['7', 0], seed: 9, steps: 50 } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: 'a preset sized image', clip: ['61', 0] } },
      '7': { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['6', 0] } },
      '5': { class_type: 'EmptyFlux2LatentImage', inputs: { width: ['108', 0], height: ['108', 1], batch_size: 1 } },
      '108': { class_type: 'ResolutionPreset', inputs: { resolution_json: '{"version":1,"width":1216,"height":1024}' } },
      '60': { class_type: 'UNETLoader', inputs: { unet_name: 'base.safetensors' } },
    },
    pos: ['preset sized'], neg: [], loras: 0, seed: 9, size: [1216, 1024],
  },
];

console.log('\n=== 各种写法的配方 ===');
for (const c of FORMS) {
  const r = parseComfy(c.wf);
  let ok = true;
  for (const s of c.pos) ok = check(r.positive.includes(s), `${c.name}: 正向应有「${s}」，实际「${r.positive.slice(0, 60)}」`) && ok;
  for (const s of c.neg) ok = check(r.negative.includes(s), `${c.name}: 负向应有「${s}」，实际「${r.negative.slice(0, 60)}」`) && ok;
  if (!c.neg.length) ok = check(!r.negative, `${c.name}: 负向应为空，实际「${r.negative.slice(0, 40)}」`) && ok;
  ok = check(r.loras.length === c.loras, `${c.name}: 加料应为 ${c.loras} 个，实际 ${r.loras.length}`) && ok;
  ok = check((r.seed ?? null) === c.seed, `${c.name}: 种子应为 ${c.seed}，实际 ${r.seed}`) && ok;
  if (c.exact) {
    ok = check(r.positive === c.exact, `${c.name}: 正向必须等于原文，实际 ${r.positive.length} 字`) && ok;
    ok = check(Buffer.byteLength(r.positive, 'utf8') === Buffer.byteLength(c.exact, 'utf8'),
      `${c.name}: 字节数必须一致`) && ok;
  }
  if (c.size) {
    ok = check(r.width === c.size[0] && r.height === c.size[1],
      `${c.name}: 尺寸应为 ${c.size.join('×')}，实际 ${r.width}×${r.height}`) && ok;
  }
  if (c.loraStrengths) {
    const got = r.loras.map((l) => l.strengthModel);
    ok = check(JSON.stringify(got) === JSON.stringify(c.loraStrengths), `${c.name}: 力度应为 ${c.loraStrengths}，实际 ${got}`) && ok;
  }
  console.log((ok ? '✓' : '✗'), c.name.padEnd(38), 'L' + r.loras.length, '种子' + (r.seed ?? '—'));
}

// 只有界面版记录的图（没有 prompt 块，只有 workflow 块）
const UI_WF = {
  nodes: [
    {
      id: 3, type: 'KSampler', widgets_values: [123456, 'randomize', 28, 7, 'euler', 'normal', 1],
      inputs: [
        { name: 'model', type: 'MODEL', link: 4, widget: { name: 'model' } },
        { name: 'positive', type: 'CONDITIONING', link: 1 },
        { name: 'negative', type: 'CONDITIONING', link: 2 },
        { name: 'latent_image', type: 'LATENT', link: 3 },
      ],
    },
    { id: 6, type: 'CLIPTextEncode', widgets_values: ['a girl standing by the window, backlight'], inputs: [] },
    { id: 7, type: 'CLIPTextEncode', widgets_values: ['ugly, deformed'], inputs: [] },
    { id: 5, type: 'EmptyLatentImage', widgets_values: [832, 1216, 1], inputs: [] },
    { id: 4, type: 'CheckpointLoaderSimple', widgets_values: ['anima_base.safetensors'], inputs: [] },
  ],
  links: [
    [1, 6, 0, 3, 1, 'CONDITIONING'],
    [2, 7, 0, 3, 2, 'CONDITIONING'],
    [3, 5, 0, 3, 3, 'LATENT'],
    [4, 4, 0, 3, 0, 'MODEL'],
  ],
};
{
  const r = parseWorkflow(UI_WF);
  const ok = check(r && r.positive.includes('a girl standing'), `界面版记录: 没读到正向，实际「${r && r.positive}」`)
    && check(r && r.negative.includes('ugly'), '界面版记录: 没读到负向')
    && check(r && modelRef(r.checkpointName).displayName === 'anima_base', `界面版记录: 底模应为 anima_base，实际 ${r && r.checkpointName}`)
    && check(r && r.steps === 28, `界面版记录: 步数应为 28，实际 ${r && r.steps}`);
  console.log((ok ? '✓' : '✗'), '界面版记录（只有 workflow 块）', r ? 'L' + r.loras.length : 'null');
}

// ── 容器边角：XMP、IDAT 之后的文本块、NovelAI ────────────────────────
// 这三种以前都读不出来（或读出来是假的），各留一条盯着
console.log('\n=== 容器边角 ===');

const A1111_TAIL = 'a girl in a white dress, <lora:style_a:0.7>\n'
  + 'Negative prompt: blurry, lowres\n'
  + 'Steps: 28, Sampler: DPM++ 2M Karras, CFG scale: 7, Seed: 12345, Size: 832x1216, Model: anythingV3';

const be32 = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const pngChunk = (type, data) => Buffer.concat([be32(data.length), Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
const pngText = (k, v) => pngChunk('tEXt', Buffer.concat([Buffer.from(k + '\0', 'latin1'), Buffer.from(v, 'utf8')]));
const bytesFile = (buf) => ({
  size: buf.length,
  slice: (a, b) => {
    const s = buf.subarray(a, b);
    return { arrayBuffer: async () => s.buffer.slice(s.byteOffset, s.byteOffset + s.length) };
  },
});
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IHDR = pngChunk('IHDR', Buffer.concat([be32(832), be32(1216), Buffer.from([8, 6, 0, 0, 0])]));
const PNG_IDAT = pngChunk('IDAT', Buffer.alloc(4096));
const PNG_IEND = pngChunk('IEND', Buffer.alloc(0));

// 1) JPEG：参数写在 XMP 段里，不在 EXIF 里
{
  const ns = 'http://ns.adobe.com/xap/1.0/\0';
  const xml = '<?xpacket begin=""?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
    + ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
    + '  <rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/">\n'
    + '   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">' + A1111_TAIL + '</rdf:li></rdf:Alt></dc:description>\n'
    + '  </rdf:Description>\n </rdf:RDF>\n</x:xmpmeta>\n<?xpacket end="w"?>';
  const seg = Buffer.from(ns + xml, 'latin1');
  const len = seg.length + 2;
  const jpg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe1, (len >> 8) & 255, len & 255]),
    seg,
    Buffer.from([0xff, 0xd9]),
  ]);
  const rec = (await readRecipe(bytesFile(jpg))).recipe;
  const ok = check(
    rec.status === STATUS.FOUND && rec.steps === 28
      && !!rec.checkpoint && rec.checkpoint.displayName === 'anythingV3'
      && rec.positive.includes('white dress') && rec.loras.length === 1,
    `JPEG 的 XMP: 应为 found / anythingV3 / 28 步 / 1 个加料，实际 ${rec.status} / ${rec.checkpoint ? rec.checkpoint.displayName : '—'} / ${rec.steps} 步 / ${rec.loras.length} 个`,
  );
  console.log((ok ? '✓' : '✗'), 'JPEG 参数写在 XMP 里'.padEnd(30), rec.status, rec.checkpoint ? rec.checkpoint.displayName : '—');
}

// 2) PNG：tEXt 写在 IDAT 之后（规范允许），不能读到图像数据就收工
{
  const png = Buffer.concat([PNG_SIG, PNG_IHDR, PNG_IDAT, pngText('parameters', A1111_TAIL), PNG_IEND]);
  const rec = (await readRecipe(bytesFile(png))).recipe;
  const ok = check(
    rec.status === STATUS.FOUND && rec.steps === 28
      && !!rec.checkpoint && rec.checkpoint.displayName === 'anythingV3'
      && rec.positive.includes('white dress'),
    `PNG 的 tEXt 在 IDAT 之后: 应为 found / anythingV3 / 28 步，实际 ${rec.status} / ${rec.checkpoint ? rec.checkpoint.displayName : '—'} / ${rec.steps ?? '—'} 步`,
  );
  console.log((ok ? '✓' : '✗'), 'PNG 的 tEXt 在 IDAT 之后'.padEnd(30), rec.status, rec.checkpoint ? rec.checkpoint.displayName : '—');
}

// 3) NovelAI：Comment 块是 JSON，键名是 prompt / uc / scale
{
  const json = JSON.stringify({
    prompt: '1girl, masterpiece, silver hair', uc: 'bad hands, lowres',
    steps: 28, sampler: 'k_euler_ancestral', seed: 1234567, scale: 5,
    cfg_rescale: 0, noise_schedule: 'native', width: 832, height: 1216,
  });
  const png = Buffer.concat([PNG_SIG, PNG_IHDR, pngText('Software', 'NovelAI'), pngText('Comment', json), PNG_IDAT, PNG_IEND]);
  const rec = (await readRecipe(bytesFile(png))).recipe;
  // 他们不写底模名字，所以必然缺底模 → partial
  const ok = check(
    rec.status === STATUS.PARTIAL && rec.steps === 28 && rec.extras.cfg === 5
      && rec.negative.includes('bad hands') && rec.positive.includes('masterpiece'),
    `NovelAI: 应为 partial / 28 步 / CFG 5，实际 ${rec.status} / ${rec.steps ?? '—'} 步 / CFG ${rec.extras.cfg ?? '—'}`,
  );
  console.log((ok ? '✓' : '✗'), 'NovelAI 的 Comment 块'.padEnd(30), rec.status, '步' + (rec.steps ?? '—'), 'CFG' + (rec.extras.cfg ?? '—'));
}

const extraDirs = process.argv.slice(2);for (const dir of extraDirs) {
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

// ---- 清空历史只抹痕迹，图板里的留下（D-50） ----
{
  const rec = (id, boardId, hist) => ({ id, boardId, hist });
  const list = [
    rec('未进图板', null),          // 老数据没 hist，默认算历史
    rec('图板A', 'b1'),             // 在图板里，是历史也是图板图
    rec('已退历史', 'b2', false),   // 上次清过历史，图板里还留着
    rec('无板退史', null, false),
  ];
  check(historyShots(list).map((s) => s.id).join(',') === '未进图板,图板A',
    '历史视图应排除 hist:false 的记录');
  check(keptOnHistoryClear(list).map((s) => s.id).join(',') === '图板A,已退历史',
    '清空历史应保留所有在图板里的图');
  check(keptOnHistoryClear(list).every((s) => s.hist === false),
    '保留下来的图板图必须退出历史');
  check(droppedOnHistoryClear(list).map((s) => s.id).join(',') === '未进图板,无板退史',
    '只有没进图板的记录才真删');
}

console.log(`\n${fail === 0 ? '全部通过' : '有问题'}：${pass} 项通过，${fail} 项失败`);
if (problems.length) problems.forEach((p) => console.log('  -', p));
process.exit(fail === 0 ? 0 : 1);
