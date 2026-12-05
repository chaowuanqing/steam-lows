/**
 * 「上传图片认 galgame」的中转服务（Cloudflare Worker）
 *
 * 为什么需要它：SauceNAO / IQDB / 视觉模型都没有 CORS 头，浏览器/WebView 直接调会被挡；
 * 静态站（GitHub Pages）没有后端，所以必须要有一个中转。这个文件就是那个中转。
 *
 * 部署（免费，5 分钟）：
 *   1. Cloudflare 后台 → Workers & Pages → Create → Worker，把本文件内容整个粘进去，Deploy
 *   2. Settings → Variables → 加（可选，见下）：
 *        SAUCENAO_KEY    SauceNAO 的 API key（saucenao.com 免费注册，每天有限额）
 *        VISION_BASE     视觉模型的 OpenAI 兼容地址，例如 https://api.deepseek.com/v1（需支持图片）
 *        VISION_KEY      对应 key
 *        VISION_MODEL    例如 gpt-4o-mini / qwen-vl-plus / glm-4v
 *   3. 记下 Worker 地址（https://xxx.yyy.workers.dev），回到 App/网页 → 设置 → 识图服务地址 粘进去
 *
 * 请求：POST <worker>?mode=auto|search|vision  body = 图片二进制（image/*）
 * 返回：{ matches: [{similarity,title,source,url,thumb}], vision: {text,raw}, errors: [] }
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

// ---------- SauceNAO ----------
async function sauceNao(buf, key) {
  if (!key) return [];
  const fd = new FormData();
  fd.append('file', new Blob([buf]), 'image.jpg');
  fd.append('db', '999');
  fd.append('output_type', '2');
  fd.append('api_key', key);
  const r = await fetch('https://saucenao.com/search.php', { method: 'POST', body: fd });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  if (j.header && j.header.status < 0) throw new Error(j.header.message || 'saucenao error');
  const out = [];
  for (const it of j.results || []) {
    const d = it.data || {};
    const sim = Number(it.header && it.header.similarity) || 0;
    if (sim < 45) continue; // 太低的多半是误判
    out.push({
      similarity: sim,
      title: String(d.title || d.jp_name || d.eng_name || '').slice(0, 120),
      source: [d.material, d.characters].filter(Boolean).join(' / ').slice(0, 120),
      // pixiv / danbooru / twitter 之类的出处链接
      url: d.ext_urls && d.ext_urls.length ? d.ext_urls[0] : `https://saucenao.com/search.php?url=${encodeURIComponent(it.header.thumbnail || '')}`,
      thumb: it.header && it.header.thumbnail,
      index: (it.header && it.header.index_name) || '',
    });
  }
  return out.slice(0, 8);
}

// ---------- IQDB（免 key 兜底） ----------
function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

async function iqdb(buf) {
  const fd = new FormData();
  fd.append('file', new Blob([buf]), 'image.jpg');
  const r = await fetch('https://iqdb.org/', { method: 'POST', body: fd });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const html = await r.text();
  if (/No relevant matches|no matches found/i.test(html)) return [];
  const out = [];
  // 每条结果：<td class="similarity">NN%</td> ... <a href="来源页">缩略图</a> ... 出处/尺寸
  const blocks = html.split('<div class="pages">').slice(1);
  for (const b of blocks) {
    const sim = Number((b.match(/class="similarity">(\d+)%/) || [])[1] || 0);
    const href = (b.match(/<a href="([^"]+)"[^>]*>\s*<img/) || [])[1];
    const alt = decodeEntities((b.match(/<img[^>]*alt="([^"]*)"/) || [])[1] || '');
    if (!sim) continue;
    out.push({
      similarity: sim,
      title: (alt || 'IQDB 命中').slice(0, 120),
      source: 'IQDB',
      url: href || 'https://iqdb.org/',
      thumb: (b.match(/<img[^>]*src="([^"]+)"/) || [])[1],
      index: 'iqdb',
    });
    if (out.length >= 8) break;
  }
  return out.filter((x) => x.similarity >= 70);
}

// ---------- 视觉模型：认二创/同人/P图 ----------
async function visionIdentify(buf, env) {
  if (!env.VISION_BASE || !env.VISION_KEY) return null;
  const b64 = base64(buf);
  const model = env.VISION_MODEL || 'gpt-4o-mini';
  const prompt =
    '这是一张美术作品，可能出自日本的 galgame / 视觉小说，也可能是同人图、二创或修图。' +
    '请判断它出自哪部作品：\n' +
    '1) 先说作品的中文名（没有官方中文名就用原名），能确定就给出，不确定就写“不确定”；\n' +
    '2) 再说画面里的角色名（知道的话）；\n' +
    '3) 最后用一句话说明依据（画风/服装/构图等）。\n' +
    '不要编造：不确定就明确说不确定。';
  const body = {
    model,
    max_tokens: 300,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } },
        ],
      },
    ],
  };
  const r = await fetch(`${env.VISION_BASE.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.VISION_KEY}` },
    body: JSON.stringify(body),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error('视觉模型 HTTP ' + r.status + ' ' + txt.slice(0, 120));
  const j = JSON.parse(txt);
  const text = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  return text ? { text: String(text).trim() } : null;
}

function base64(buf) {
  let bin = '';
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);

    // 可选防盗用：配了 ALLOW_ORIGIN（逗号分隔的域名）后，只允许这些页面调用。
    // 不配就是任何来源都能用 —— 地址一旦公开，别人能拿它烧你的 SAUCENAO / VISION 额度。
    if (env.ALLOW_ORIGIN) {
      const origin = request.headers.get('Origin') || '';
      const allow = env.ALLOW_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
      const ok = allow.some((a) => origin === a || (a.startsWith('*.') && origin.endsWith(a.slice(1))));
      if (!ok) return json({ error: '来源不在白名单', origin }, 403);
    }

    if (request.method !== 'POST') return json({ error: '用 POST 上传图片' }, 405);

    const mode = url.searchParams.get('mode') || 'auto';
    let buf;
    try {
      buf = await request.arrayBuffer();
    } catch {
      return json({ error: '读取图片失败' }, 400);
    }
    if (!buf.byteLength) return json({ error: '没有收到图片' }, 400);
    if (buf.byteLength > 8 * 1024 * 1024) return json({ error: '图片太大（>8MB）' }, 413);

    const out = { matches: [], vision: null, errors: [] };

    if (mode !== 'vision') {
      try {
        out.matches = await sauceNao(buf, env.SAUCENAO_KEY);
      } catch (e) {
        out.errors.push('saucenao: ' + e.message);
      }
      if (!out.matches.length) {
        try {
          out.matches = await iqdb(buf);
        } catch (e) {
          out.errors.push('iqdb: ' + e.message);
        }
      }
    }

    // 反查没结果（或用户强制）→ 用视觉模型认二创/同人/P图
    const wantVision = mode === 'vision' || out.matches.length === 0;
    if (wantVision && env.VISION_BASE && env.VISION_KEY) {
      try {
        out.vision = await visionIdentify(buf, env);
      } catch (e) {
        out.errors.push('vision: ' + e.message);
      }
    }

    out.mode = mode;
    out.hasVision = Boolean(env.VISION_BASE && env.VISION_KEY);
    out.hasSauce = Boolean(env.SAUCENAO_KEY);
    return json(out);
  },
};
