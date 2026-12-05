// 图片识别（服务端）：本地 node 服务用。线上静态站没有后端，走 Cloudflare Worker（worker/image-search.js）。
// 目前包含：IQDB 免 key 反查 + 可选的视觉模型识别（二创/同人/P图靠这个）。

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0';

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

/** IQDB：免 key，索引的是 danbooru / konachan / e-hentai 这些图站 */
export async function iqdbSearch(buf) {
  const fd = new FormData();
  fd.append('file', new Blob([buf]), 'image.jpg');
  const r = await fetch('https://iqdb.org/', { method: 'POST', body: fd, headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('IQDB HTTP ' + r.status);
  const html = await r.text();
  if (/No relevant matches|no matches found/i.test(html)) return [];
  const out = [];
  for (const b of html.split('<div class="pages">').slice(1)) {
    const sim = Number((b.match(/class="similarity">(\d+)%/) || [])[1] || 0);
    if (!sim || sim < 70) continue;
    const href = (b.match(/<a href="([^"]+)"[^>]*>\s*<img/) || [])[1];
    const thumb = (b.match(/<img[^>]*src="([^"]+)"/) || [])[1];
    const alt = decodeEntities((b.match(/<img[^>]*alt="([^"]*)"/) || [])[1] || '');
    out.push({
      similarity: sim,
      title: (alt || 'IQDB 命中').slice(0, 120),
      source: 'IQDB',
      url: href || 'https://iqdb.org/',
      thumb,
      index: 'iqdb',
    });
    if (out.length >= 8) break;
  }
  return out;
}

/** 视觉模型：认二创 / 同人 / P 图。需要 OpenAI 兼容的多模态接口 */
export async function visionIdentify(buf, { base, key, model }) {
  if (!base || !key) return null;
  const prompt =
    '这是一张美术作品，可能出自日本的 galgame / 视觉小说，也可能是同人图、二创或修图。' +
    '请判断它出自哪部作品：\n' +
    '1) 先给作品中文名（没有就用原名），不确定就写“不确定”；\n' +
    '2) 再给画面里的角色名（知道的话）；\n' +
    '3) 最后一句说明依据（画风/服装/构图）。\n' +
    '不要编造：不确定就明确说不确定。';
  const body = {
    model: model || 'gpt-4o-mini',
    max_tokens: 300,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + buf.toString('base64') } },
        ],
      },
    ],
  };
  const r = await fetch(base.replace(/\/$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify(body),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error('视觉模型 HTTP ' + r.status + ' ' + txt.slice(0, 120));
  const j = JSON.parse(txt);
  const text = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  return text ? { text: String(text).trim() } : null;
}

/** 一起跑：先反查，没结果再上视觉模型 */
export async function identifyImage(buf, opts = {}) {
  const out = { matches: [], vision: null, errors: [] };
  try {
    out.matches = await iqdbSearch(buf);
  } catch (e) {
    out.errors.push('iqdb: ' + e.message);
  }
  const wantVision = opts.mode === 'vision' || out.matches.length === 0;
  if (wantVision) {
    try {
      out.vision = await visionIdentify(buf, opts);
    } catch (e) {
      out.errors.push('vision: ' + e.message);
    }
  }
  return out;
}
