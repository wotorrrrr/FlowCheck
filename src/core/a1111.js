// A1111 / Forge 的纯文本格式。网上和 C 站上的图大多是这种：
//
//   一个女孩, 白裙子, <lora:styleA:0.7>
//   Negative prompt: blurry, lowres
//   Steps: 28, Sampler: DPM++ 2M Karras, CFG scale: 7, Seed: 12345,
//   Size: 832x1216, Model hash: ab12cd34, Model: anythingV3, Clip skip: 2
//
// 它不是 JSON，就是几行字，所以按行读。

function splitRespectQuotes(s) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') q = !q;
    if (c === ',' && !q) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function looksLikeA1111(text) {
  if (!text || typeof text !== 'string') return false;
  return /Steps:\s*\d+/i.test(text) && /(Sampler:|CFG scale:|Seed:)/i.test(text);
}

export function parseA1111(text) {
  if (!looksLikeA1111(text)) return null;

  // XMP 里那段会包着 XML，把标签剥掉再按行读
  let t = text;
  if (/<rdf:|<x:xmpmeta|<dc:/i.test(t)) {
    const li = t.match(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/);
    if (li) t = li[1];
    t = t.replace(/<!\[CDATA\[|\]\]>/g, '');
    // <lora:a:0.7> 长得也像标签，剥标签前先摘出来，剥完再放回去，不然加料全丢
    const keep = [];
    t = t.replace(/<(?:lora|lyco):[^>]*>/gi, (m) => { keep.push(m); return '\u0001' + (keep.length - 1) + '\u0001'; });
    t = t.replace(/<[^>]+>/g, '');
    t = t.replace(/\u0001(\d+)\u0001/g, (m, i) => keep[Number(i)]);
  }

  t = t.replace(/\r\n/g, '\n').trim();
  const lines = t.split('\n');

  let setIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^\s*Steps:\s*\d+/i.test(lines[i])) { setIdx = i; break; }
  }
  if (setIdx === -1) {
    const m = t.match(/Steps:\s*\d+[\s\S]*$/i);
    if (!m) return null;
    setIdx = lines.length - 1;
    lines[setIdx] = m[0];
  }

  const settingsLine = lines.slice(setIdx).join(' ').trim();
  const bodyLines = lines.slice(0, setIdx);

  let negIdx = -1;
  for (let i = 0; i < bodyLines.length; i++) {
    if (/^\s*Negative prompt:/i.test(bodyLines[i])) { negIdx = i; break; }
  }

  let positive = '';
  let negative = '';

  if (negIdx === -1) {
    positive = bodyLines.join('\n').trim();
  } else {
    positive = bodyLines.slice(0, negIdx).join('\n').trim();
    const firstNeg = bodyLines[negIdx].replace(/^\s*Negative prompt:\s*/i, '');
    negative = [firstNeg].concat(bodyLines.slice(negIdx + 1)).join('\n').trim();
  }

  const settings = {};
  for (const part of splitRespectQuotes(settingsLine)) {
    const i = part.indexOf(':');
    if (i === -1) continue;
    settings[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }

  const loras = [];
  const tagRe = /<lora:([^:>]+):(-?[\d.]+)(?::(-?[\d.]+))?>/gi;
  let m;
  while ((m = tagRe.exec(positive + ' ' + negative))) {
    loras.push({ name: m[1].trim(), strengthModel: Number(m[2]), strengthClip: m[3] != null ? Number(m[3]) : Number(m[2]) });
  }

  const warnings = [];
  const model = settings['model'] || '';
  if (!model && settings['model hash']) {
    warnings.push('这张图只记了模型的指纹，没记名字，认不出用的是哪个底模');
  }

  const num = (k) => {
    const v = settings[k];
    if (v == null) return null;
    const n = Number(v);
    return isNaN(n) ? null : n;
  };

  let width = null;
  let height = null;
  if (settings['size'] && /^\d+x\d+$/i.test(settings['size'])) {
    const [w, h] = settings['size'].toLowerCase().split('x');
    width = Number(w); height = Number(h);
  }

  const extras = {};
  for (const [k, v] of Object.entries(settings)) {
    if (['steps', 'sampler', 'cfg scale', 'seed', 'size', 'model', 'model hash', 'negative prompt'].includes(k)) continue;
    extras[k] = v;
  }

  return {
    positive,
    negative,
    checkpointName: model,
    loras,
    steps: num('steps'),
    sampler: settings['sampler'] || '',
    cfg: num('cfg scale'),
    seed: settings['seed'] != null ? settings['seed'] : null,
    width,
    height,
    extras,
    warnings,
    raw: settingsLine,
  };
}
