
// 穗织工坊中转 · Cloudflare Pages（advanced mode）
let __ENV = {};
const process = { env: new Proxy({}, { get: (_t, k) => __ENV[k] }) };
function __fromB64(s) {
  const bin = atob(s || '');
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
function __fromStr(s) {
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xff;
  return u;
}
function __toB64(u8) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
  return btoa(s);
}
class __Bytes extends Uint8Array {
  toString(enc) {
    if (enc === 'base64') return __toB64(this);
    let s = '';
    for (let i = 0; i < this.length; i++) s += String.fromCharCode(this[i]);
    try { return decodeURIComponent(escape(s)); } catch (e) { return s; }
  }
}
const Buffer = {
  from(input, enc) {
    let u;
    if (typeof input === 'string') u = enc === 'base64' ? __fromB64(input) : __fromStr(input);
    else if (input instanceof Uint8Array) u = input;
    else if (input instanceof ArrayBuffer) u = new Uint8Array(input);
    else u = new Uint8Array(input);
    return new __Bytes(u);
  },
};

function __identifyModule() {
  const exports = {};
﻿/**
 * 穗织工坊 · 识图中转（Netlify Function）v3
 *
 * 上一版的问题：**只有视觉模型在干活**。
 *   - SauceNAO 必须配 key 才走（没 key 直接跳过）；
 *   - IQDB 要 10~17 秒才吐完 body，5 秒超时把它掐死；
 *   - ascii2d 被 Cloudflare 拦（403 challenge）。
 * 结果就是「认不出」= 模型没认出来 → 一切全靠模型猜。
 *
 * 这一版（v3）实测发现：**SauceNAO 网页版不带 key 也能查**（POST 图片到 search.php，返回 HTML），
 * 从 Netlify 机房 0.5~2 秒就回来。于是改成：
 *   ① SauceNAO 网页反查（免 key，主力）
 *   ② 视觉模型（glm-4v-plus → glm-4v-flash）并行，作为二次确认 / 给角色特征
 * 两条腿并行，总耗时约 2~4 秒；IQDB / ascii2d 都去掉（一个超时、一个被 Cloudflare 挡）。
 *
 * 请求：POST /api/identify?mode=auto|search|vision   body = 图片二进制
 * 调试：POST /api/identify?debug=1  返回各源状态与 HTML 片段
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const out = (statusCode, obj) => ({
  statusCode,
  headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify(obj),
});

const T = {
  sauceHtml: 12000,
  sauceJson: 9000,
  visionTotal: 10000,
  visionEach: 8000,
};

const DEFAULT_MODELS = 'glm-4v-plus,glm-4v-flash';

const VISION_PROMPT = [
  '这是日本 galgame / 视觉小说相关的美术图（可能是官图、同人图、二创或修图）。',
  '只输出一个 JSON 对象，不要代码块、不要解释、不要多余文字：',
  '{"work":"出自哪部作品（原名或常用中文名，认不出就空字符串）","character":"角色名（认不出就空字符串）","look":"一句话外观特征：发色/发型/瞳色/制服"}',
  '注意：确实认不出就把 work 和 character 留空，不要编造。',
].join('\n');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** 低于这个相似度就别当「命中」了（SauceNAO 认到同图通常 80%+） */
const MIN_SIM = 62;

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function stripTags(s) {
  return decodeEntities(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** 带超时的 fetch，**连 body 一起**限时 */
async function fetchText(url, opts = {}, ms = 8000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    const text = await r.text();
    return { ok: r.ok, status: r.status, text, url: r.url };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------- SauceNAO ----------------

/** 网页版反查（免 key）：POST 图片 → HTML 结果页 */
async function sauceNaoHtml(buf) {
  const fd = new FormData();
  fd.append('file', new Blob([buf]), 'image.jpg');
  fd.append('db', '999');
  const r = await fetchText('https://saucenao.com/search.php', {
    method: 'POST',
    body: fd,
    headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8' },
  }, T.sauceHtml);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  if (/Too many searches|rate limit|被禁止|Access Denied/i.test(r.text)) throw new Error('被 SauceNAO 限速了，过一会儿再试');
  if (/No results found|couldn't find any results|Insufficient image data/i.test(r.text)) return [];
  return parseSauceHtml(r.text);
}

function parseSauceHtml(html) {
  const list = [];
  const chunks = html.split('<table class="resulttable">').slice(1);
  for (const c of chunks) {
    const sim = Number((c.match(/resultsimilarityinfo">\s*([\d.]+)%/) || [])[1] || 0);
    if (!sim || sim < MIN_SIM) continue;

    // 命中哪个库：<img title="Index #35: Twitter - xxxx.jpg">
    const dbName = ((c.match(/title="Index #\d+:\s*([^-"]+?)\s*-/) || [])[1] || '').trim();
    let title = stripTags((c.match(/resulttitle"><strong>([\s\S]{0,300}?)<\/strong>/) || [])[1] || '');
    const creator = stripTags((c.match(/Creator\(s\):<\/strong>([\s\S]{0,140}?)<br/) || [])[1] || '');
    const ext = (c.match(/href="(https?:\/\/(?!saucenao\.com)[^"]+)"/) || [])[1];
    const thumb = (c.match(/data-src2="([^"]+)"/) || c.match(/data-src="([^"]+)"/) || [])[1];

    // Twitter 的标题是一串时间戳，没意义，换成「库名 + 原图」
    if (!title || /^\d{4}-\d{2}-\d{2}T/.test(title) || title.length < 3) {
      title = (dbName ? dbName + ' 原图' : 'SauceNAO 命中');
    }
    let host = '';
    try { host = ext ? new URL(ext).hostname.replace(/^www\./, '') : ''; } catch { host = ''; }

    list.push({
      similarity: sim,
      title: title.slice(0, 120),
      source: ['SauceNAO', dbName, creator].filter(Boolean).join(' · ').slice(0, 120),
      url: ext || 'https://saucenao.com/',
      thumb,
      index: host || 'saucenao',
    });
    if (list.length >= 8) break;
  }
  return list;
}

/** 配了 key 就走 JSON 接口（更稳、字段更全） */
async function sauceNaoJson(buf, key) {
  const fd = new FormData();
  fd.append('file', new Blob([buf]), 'image.jpg');
  fd.append('db', '999');
  fd.append('output_type', '2');
  fd.append('api_key', key);
  const r = await fetchText('https://saucenao.com/search.php', { method: 'POST', body: fd, headers: { 'User-Agent': UA } }, T.sauceJson);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = JSON.parse(r.text);
  if (j.header && j.header.status < 0) throw new Error(j.header.message || 'saucenao error');
  const list = [];
  for (const it of j.results || []) {
    const d = it.data || {};
    const sim = Number(it.header && it.header.similarity) || 0;
    if (sim < 45) continue;
    const idxName = String((it.header && it.header.index_name) || '');
    // "Index #41: Twitter - DoDAXJ8XkAEvoKB.jpg" → "Twitter"
    const idxShort = (() => {
      const m = /:\s*([^\-]+?)\s*(?:-|$)/.exec(idxName);
      return (m ? m[1] : idxName).replace(/^Index #\d+\s*:?\s*/i, '').trim();
    })();
    const author = String(d.author_name || d.author || d.creator || d.username || '').trim();
    const primary = String(d.title || d.jp_name || d.eng_name || d.source || '').trim();
    const title = primary || author || idxShort || 'SauceNAO';
    const source = [d.material, d.characters, author].filter(Boolean).join(' / ') || idxShort;
    list.push({
      similarity: sim,
      title: title.slice(0, 120),
      source: String(source).slice(0, 120),
      url: d.ext_urls && d.ext_urls.length ? d.ext_urls[0] : 'https://saucenao.com/',
      thumb: it.header && it.header.thumbnail,
      index: idxName || 'saucenao',
    });
  }
  return list.slice(0, 8);
}

// ---------------- 视觉模型 ----------------

const EMPTY_ANSWER = /^(不确定|不確定|不能确定|无法确定|无法判断|不知道|认不出|认不出来|无法识别|未知|无|没有|none|unknown|n\/a|null)$/i;

function tidy(line) {
  let s = String(line == null ? '' : line).trim();
  for (let i = 0; i < 3; i++) {
    const before = s;
    s = s.replace(/^\s*(?:第?\s*[0-9一二]\s*[行)）、.．:：]|作品(?:名|名称)?|标题|出典|原作|角色(?:名|名称)?|人物|外观(?:特征)?)\s*[:：]\s*/, '');
    s = s.replace(/^\s*[\s"'“”‘’《》「」『』【】]+/, '');
    s = s.replace(/[\s"'“”‘’《》「」『』【】]+$/, '');
    if (s === before) break;
  }
  return s.replace(/[。，、；;,.\s]+$/, '').trim();
}

/** 判断是不是「外观描述」而不是作品/角色名 */
function looksLikeFeatureText(s) {
  const v = String(s || '').trim();
  if (!v) return true;
  if (/^(特征|特点|外观|描述|说明)\s*[:：]/.test(v)) return true;
  if (/发色|发型|瞳色|眼睛|头发|服装|制服|衣|裙|帽|衬衫|外套|围巾|领结/.test(v)) return true;
  if (/^发色\s*[\/／]/.test(v)) return true;
  if (v.length > 20 && /[，,、；;]/.test(v)) return true;
  return false;
}

/** 清掉提示词模板被抄回来的内容 */
function cleanVisionField(s) {
  let v = String(s || '').trim();
  v = v.replace(/^\s*(作品|角色|特征|外观|特点)\s*[:：]\s*/, '');
  if (looksLikeFeatureText(v)) return '';
  if (/^(不确定|未知|认不出|不知道|none|unknown|n\/a|null)$/i.test(v)) return '';
  return v;
}

function parseVision(raw) {
  let text = String(raw || '').trim();
  if (!text) return null;

  // 优先按 JSON 解析（提示词就是让它输出 JSON）
  const jsonText = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const brace = jsonText.match(/\{[\s\S]*\}/);
  if (brace) {
    try {
      const o = JSON.parse(brace[0]);
      const work = cleanVisionField(tidy(String(o.work || '')));
      const character = cleanVisionField(tidy(String(o.character || '')));
      let look = tidy(String(o.look || ''));
      if (/^(发色|发型).*?(瞳色|眼睛).*?(制服|服装|衣服)?$/.test(look)) look = '';
      if ((work || character) && !/不确定|认不出|未知|unknown？?/i.test(work + character)) {
        return {
          work,
          character: character === work ? '' : character,
          look,
          text: [work, character ? '角色：' + character : '', look ? '特征：' + look : ''].filter(Boolean).join('\n'),
        };
      }
      if (look) return { work: '', character: '', look, text: '特征：' + look, unknown: true };
      return null;
    } catch {
      // 落到下面的逐行解析
    }
  }

  let work = '';
  let character = '';
  let look = '';

  const wm = text.match(/(?:作品(?:名|名称)?|出典|原作)\s*[:：]\s*([^\n]+)/);
  if (wm) work = wm[1];
  const cm = text.match(/(?:角色(?:名|名称)?|人物)\s*[:：]\s*([^\n]+)/);
  if (cm) character = cm[1];
  const lm = text.match(/(?:外观|特征|外貌)\s*[:：]\s*([^\n]+)/);
  if (lm) look = lm[1];

  if (!work || !look) {
    const lines = text.split(/\r?\n/).map(tidy).filter(Boolean);
    if (!work && lines[0] && !EMPTY_ANSWER.test(lines[0])) work = lines[0];
    if (!character && lines[1] && !EMPTY_ANSWER.test(lines[1])) character = lines[1];
    if (!look && lines[2]) look = lines[2];
  }

  // 模型爱把提示词里的括号原样抄回来：「作品名（不确定）」「角色名（未知）」
  const stripParen = (s) => tidy(String(s || '').replace(/[（(][^）)]{0,20}[）)]\s*$/, ''));
  work = cleanVisionField(stripParen(String(work).split(/\s*[\/／|｜]\s*/)[0]));
  character = stripParen(character).split(/\s*[\/／|｜]\s*/)[0];
  if (EMPTY_ANSWER.test(work) || /不确定|认不出/.test(work)) work = '';
  if (/^(作品名?|标题|出典|原作)$/.test(work)) work = '';
  if (EMPTY_ANSWER.test(character) || /不确定|认不出/.test(character) || character === work) character = '';
  if (/^(角色名?|角色名称|人物)$/.test(character)) character = '';
  if (look) look = tidy(look.replace(/^(外观|特征|外貌)\s*[:：]\s*/, ''));

  if (!work && !character) return null;
  return {
    work,
    character,
    look,
    text: [work, character ? '角色：' + character : '', look ? '特征：' + look : ''].filter(Boolean).join('\n'),
  };
}

async function visionIdentify(buf, errors) {
  const base = process.env.VISION_BASE;
  const key = process.env.VISION_KEY;
  if (!base || !key) {
    errors.push('vision: 没配 VISION_BASE / VISION_KEY');
    return null;
  }
  const models = String(process.env.VISION_MODELS || DEFAULT_MODELS)
    .split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  const url = base.replace(/\/$/, '') + '/chat/completions';
  const dataUrl = 'data:image/jpeg;base64,' + buf.toString('base64');
  const deadline = Date.now() + T.visionTotal;
  let sawAnswer = false;

  for (const model of models) {
    const left = deadline - Date.now();
    if (left < 1200) { errors.push('vision: 时间不够，跳过 ' + model); break; }
    const t0 = Date.now();
    try {
      const r = await fetchText(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({
          model,
          max_tokens: 300,
          temperature: 0.1,
          messages: [{ role: 'user', content: [
            { type: 'text', text: VISION_PROMPT },
            { type: 'image_url', image_url: { url: dataUrl } },
          ] }],
        }),
      }, Math.min(T.visionEach, left));
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + r.text.slice(0, 90));
      const j = JSON.parse(r.text);
      const choice = j.choices && j.choices[0];
      const content = choice && choice.message && choice.message.content;
      const parsed = parseVision(content);
      if (parsed) {
        parsed.model = model;
        parsed.ms = Date.now() - t0;
        return parsed;
      }
      const said = String(content == null ? '' : content).trim();
      if (said) {
        sawAnswer = true;
        errors.push('vision[' + model + ']: 认不出（' + said.replace(/\s+/g, ' ').slice(0, 24) + '）');
      } else {
        errors.push('vision[' + model + ']: 空回答 (' + (choice && choice.finish_reason) + ')');
      }
    } catch (e) {
      const aborted = e && (e.name === 'AbortError' || /abort/i.test(e.message || ''));
      errors.push('vision[' + model + ']: ' + (aborted ? '超时 ' + (Date.now() - t0) + 'ms' : e.message));
    }
  }
  if (sawAnswer) return { work: '', character: '', look: '', text: '', unknown: true };
  return null;
}

exports.handler = async (event) => {
  const started = Date.now();
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };

  if (process.env.ALLOW_ORIGIN) {
    const origin = (event.headers && (event.headers.origin || event.headers.Origin)) || '';
    const allow = process.env.ALLOW_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
    const ok = allow.some((a) => origin === a || (a.startsWith('*.') && origin.endsWith(a.slice(1))));
    if (!ok) return out(403, { error: '来源不在白名单', origin });
  }

  if (event.httpMethod !== 'POST') return out(405, { error: '用 POST 上传图片' });

  let buf = null;
  try {
    buf = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64') : Buffer.from(event.body || '', 'binary');
  } catch {
    return out(400, { error: '读取图片失败' });
  }
  if (!buf || !buf.length) return out(400, { error: '没有收到图片' });
  if (buf.length > 4.5 * 1024 * 1024) return out(413, { error: '图片太大（>4.5MB）' });

  const qs = event.queryStringParameters || {};
  const mode = qs.mode || 'auto';

  if (qs.debug === '1') {
    const t0 = Date.now();
    try {
      const r = await fetchText('https://saucenao.com/search.php', {
        method: 'POST',
        body: (() => { const fd = new FormData(); fd.append('file', new Blob([buf]), 'image.jpg'); fd.append('db', '999'); return fd; })(),
        headers: { 'User-Agent': UA },
      }, T.sauceHtml);
      const parsed = parseSauceHtml(r.text);
      return out(200, {
        saucenao: { status: r.status, ms: Date.now() - t0, len: r.text.length, parsed },
        sims: [...r.text.matchAll(/resultsimilarityinfo">\s*([\d.]+)%/g)].map((m) => Number(m[1])),
      });
    } catch (e) {
      return out(200, { saucenao: { err: e.message, ms: Date.now() - t0 } });
    }
  }

  const result = { matches: [], vision: null, errors: [] };

  const jobs = [];
  if (mode !== 'vision') {
    const key = process.env.SAUCENAO_KEY;
    jobs.push(
      (key ? sauceNaoJson(buf, key) : sauceNaoHtml(buf))
        .then((list) => { if (list.length) result.matches = list; })
        .catch((e) => result.errors.push('saucenao: ' + e.message))
    );
  }
  if (mode !== 'search') {
    jobs.push(visionIdentify(buf, result.errors).then((v) => { if (v) result.vision = v; }));
  }
  await Promise.all(jobs);

  result.mode = mode;
  result.ms = Date.now() - started;
  result.hasSauce = Boolean(process.env.SAUCENAO_KEY);
  result.hasVision = Boolean(process.env.VISION_BASE && process.env.VISION_KEY);
  return out(200, result);
};

  return exports;
}
function __translateModule() {
  const exports = {};
/**
 * 穗织工坊 · 译文中转（Netlify Function）
 *
 * 为什么需要它：App 里走免费接口时用的是 Bing / MyMemory，它们只做「逐句直译」，
 * 而且拿到的原文经常带 OCR 错字（地磁気→地球配気），翻出来就一塌糊涂。
 * 这里改用大模型翻：能按上下文纠正 OCR 错字、保留专有名词、处理拟声词/语气词。
 *
 * 请求：POST /api/translate   body = {"text":"…","to":"zh-Hans"}
 * 返回：{"text":"…", "model":"glm-4-flash", "ms":1234}
 *
 * 环境变量：VISION_BASE / VISION_KEY 复用识图那套；可选 TEXT_MODEL（默认 glm-4-flash）。
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const out = (statusCode, obj) => ({
  statusCode,
  headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify(obj),
});

const SYSTEM_PROMPT = [
  '你是日语到简体中文的翻译器，翻译的是 galgame / 视觉小说里的台词。',
  '原文来自屏幕 OCR，可能有错字、漏字、多出来的符号：请结合上下文推测原意再翻，不要逐字硬译。',
  '只输出中文译文：不要解释、不要保留日文、不要加引号、不要输出「无法翻译」。',
  '规则：拟声词/拟态词用自然的中文拟声词（ドン→咚、バシャッ→哗啦）；',
  '感叹词保留语气（あっ→啊、え？→诶？、うわ→哇）；短句也要翻，哪怕只有一个词；',
  '人名、作品名、地名保持原样不要意译。',
].join('\n');

async function fetchJson(url, opts, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    const text = await r.text();
    return { ok: r.ok, status: r.status, text };
  } finally {
    clearTimeout(timer);
  }
}

exports.handler = async (event) => {
  const started = Date.now();
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST') return out(405, { error: '用 POST' });

  let body = {};
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return out(400, { error: 'JSON 格式不对' });
  }

  const text = String(body.text || '').trim().slice(0, 600);
  if (!text) return out(400, { error: '没有收到文本' });

  const base = process.env.VISION_BASE;
  const key = process.env.VISION_KEY;
  if (!base || !key) return out(500, { error: '中转没配 VISION_BASE / VISION_KEY' });

  const model = process.env.TEXT_MODEL || 'glm-4-flash';
  let r;
  try {
    r = await fetchJson(
      base.replace(/\/$/, '') + '/chat/completions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({
          model,
          max_tokens: 500,
          temperature: 0.2,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: text },
          ],
        }),
      },
      8000
    );
  } catch (e) {
    return out(504, { error: '模型超时：' + (e.message || e) });
  }

  if (!r.ok) return out(502, { error: '模型 HTTP ' + r.status, detail: r.text.slice(0, 200) });

  let translated = '';
  try {
    const j = JSON.parse(r.text);
    translated = String((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').trim();
  } catch {
    return out(502, { error: '模型返回解析失败' });
  }
  if (!translated) return out(502, { error: '模型返回空' });

  return out(200, { text: translated, model, ms: Date.now() - started });
};

  return exports;
}
const IDENTIFY = __identifyModule();
const TRANSLATE = __translateModule();

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}

function stripTags(s) {
  return decodeEntities(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** 稻荷GAL：先 ?search= 拿搜索结果（JSON-LD ItemList），再抓详情页里的资源 */
async function inariSearch(q) {
  const url = 'https://inarigal.com/?search=' + encodeURIComponent(q);
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' } });
  if (!r.ok) throw new Error('搜索页 HTTP ' + r.status);
  const html = await r.text();
  const m = /"@type":"ItemList","itemListElement":(\[[\s\S]*?\])\}/.exec(html);
  const out = [];
  if (m) {
    try {
      const arr = JSON.parse(m[1]);
      for (const it of arr) {
        const id = /\/detail\/(\d+)/.exec(String(it.url || ''));
        if (id) out.push({ id: id[1], name: decodeEntities(String(it.name || '')) });
      }
    } catch (e) {}
  }
  if (!out.length) {
    const ids = [...html.matchAll(/href="\/detail\/(\d+)"/g)].map((x) => x[1]);
    for (const id of [...new Set(ids)].slice(0, 10)) out.push({ id, name: '' });
  }
  return out;
}

/** 解析详情页里的资源块 */
function parseInariDetail(html, detailId) {
  const blocks = html.split('data-resource-id="').slice(1);
  const items = [];
  for (const raw of blocks) {
    const idM = /^(\d+)"/.exec(raw);
    if (!idM) continue;
    const block = raw.slice(0, 6000);
    const title = (() => {
      const m = /<h3>([\s\S]*?)<\/h3>/.exec(block);
      return m ? stripTags(m[1]) : '';
    })();
    if (!title) continue;
    const size = (/大小\s*[:：]\s*([0-9.]+\s*[GMK]B?)/i.exec(block) || [])[1] || '';
    const downs = (/(下载次数|播放|浏览)\s*[:：]\s*(\d+)/.exec(block) || [])[2] || '';
    const type = (() => {
      const m = /text-inverted bg-inverted[^>]*>[\s\S]{0,200}?<!--\[--><!--\]--><!--\[-->(\w+)<!--\]-->/.exec(block);
      if (m) return m[1];
      const t2 = /(APK|KRKR|PC|ONS|ISO)/.exec(block);
      return t2 ? t2[1] : '';
    })();
    const rawLinks = [...block.matchAll(/https?:\/\/[^\s"'<>）)]+/g)].map((x) => x[0]);
    const links = [...new Set(rawLinks.filter((u) => /pan\.|quark|baidu|lanzou|aliyundrive|123pan|mega|onedrive|drive\.|xunlei|uc\.cn|115\./i.test(u)))];
    const pwd = [...new Set([...block.matchAll(/(?:pwd|密码|提取码)\s*[:：=]\s*([A-Za-z0-9]{2,12})/g)].map((x) => x[1]))];
    if (!links.length) continue;
    items.push({ id: idM[1], title, type, size, downloads: downs, links, passwords: pwd });
  }
  return { detailId, items };
}

async function inariDetail(id) {
  const r = await fetch('https://inarigal.com/detail/' + encodeURIComponent(id), { headers: { 'User-Agent': UA, Accept: 'text/html' } });
  if (!r.ok) throw new Error('详情页 HTTP ' + r.status);
  const html = await r.text();
  const title = (/<title>([^<]*)<\/title>/.exec(html) || [])[1] || '';
  const res = parseInariDetail(html, id);
  res.title = decodeEntities(title).replace(/\s*-\s*稻荷GAL\s*$/, '');
  return res;
}

function toResponse(res) {
  if (!res) return new Response(JSON.stringify({ error: 'handler 没返回' }), { status: 500, headers: CORS });
  return new Response(res.body || '', { status: res.statusCode || 200, headers: { ...CORS, ...(res.headers || {}) } });
}

// ================= 账号系统（D1：env.DB） =================
// 注册：随机 8 位数字账号 + 密码；id 自增就是注册顺序编号；昵称注册后自己设；可绑邮箱用来改密码。
const AUTH_TE = new TextEncoder();
function authJson(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
async function readJsonBody(request) {
  try {
    const t = await request.text();
    const j = JSON.parse(t || '{}');
    return j && typeof j === 'object' ? j : null;
  } catch (e) { return null; }
}
function bytesToHex(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i++) s += u8[i].toString(16).padStart(2, '0');
  return s;
}
function hexToBytes(hex) {
  const u = new Uint8Array(hex.length / 2);
  for (let i = 0; i < u.length; i++) u[i] = parseInt(hex.substr(i * 2, 2), 16);
  return u;
}
async function pbkdf2Hex(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey('raw', AUTH_TE.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(saltHex), iterations, hash: 'SHA-256' }, key, 256
  );
  return bytesToHex(new Uint8Array(bits));
}
async function makePassHash(pw) {
  const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const it = 100000;   // Cloudflare Workers 的 WebCrypto PBKDF2 上限就是 100000
  return 'pbkdf2$' + it + '$' + salt + '$' + (await pbkdf2Hex(pw, salt, it));
}
function safeEq(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
async function verifyPassHash(pw, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const h = await pbkdf2Hex(pw, parts[2], Number(parts[1]) || 100000);
  return safeEq(h, parts[3]);
}
function randHex(n) {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(n)));
}
function randAccount() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(10000000 + (a[0] % 90000000));
}
// 注册编号规则：从 1 开始找最小的空闲号（被占用 / 已注销跳过，可以复用被注销的编号）
async function nextFreeSerial(env) {
  const r = await env.DB.prepare('SELECT id FROM users ORDER BY id').all();
  let n = 1;
  for (const row of (r.results || [])) {
    const id = Number(row.id);
    if (id === n) n++;
    else if (id > n) break;
  }
  return n;
}
function nowIso() { return new Date().toISOString(); }
async function createSession(env, userId) {
  const token = randHex(24);
  const now = Date.now();
  await env.DB.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?,?,?,?)')
    .bind(token, userId, now + 30 * 86400000, now).run();
  return token;
}
async function authUser(request, env) {
  const h = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+([a-f0-9]{20,100})$/i.exec(h);
  if (!m) return null;
  const token = m[1].toLowerCase();
  const row = await env.DB.prepare(
    'SELECT u.id,u.account,u.name,u.email,u.pending_name,u.role,u.muted_until,u.banned_until,u.warn_count,u.created_at,u.last_login_at,s.expires_at,u.xp,' +
    ' u.show_posts,u.show_likes,u.show_comments,u.show_works,' +
    ' length(u.avatar) AS avatar_len, hex(substr(u.avatar,-8)) AS avatar_tail, length(u.avatar_pending) AS avatar_pending_len' +
    ' FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?'
  ).bind(token).first();
  if (!row) return null;
  const now = Date.now();
  if (Number(row.expires_at) < now) {
    await env.DB.prepare('DELETE FROM sessions WHERE token=?').bind(token).run();
    return null;
  }
  // 登录过 / 还在用就刷新「最近活动时间」；一年没动过的账号会在 purgeExpired 里被注销
  if (!Number(row.last_login_at) || now - Number(row.last_login_at) > 3600000) {
    await env.DB.prepare('UPDATE users SET last_login_at=? WHERE id=?').bind(now, row.id).run();
  }
  return {
    id: row.id, account: row.account, name: row.name || '',
    email: row.email || '',
    avatar: avatarPath(row.id, row.avatar_len, row.avatar_tail, false),
    avatar_pending: row.avatar_pending_len ? '1' : '',
    pending_name: row.pending_name || '', serial: row.id, token,
    role: row.role || 'user', muted_until: Number(row.muted_until || 0),
    banned_until: Number(row.banned_until || 0), warn_count: Number(row.warn_count || 0),
    xp: Number(row.xp || 0),
    show_posts: row.show_posts == null ? 1 : Number(row.show_posts),
    show_likes: row.show_likes == null ? 1 : Number(row.show_likes),
    show_comments: row.show_comments == null ? 1 : Number(row.show_comments),
    show_works: row.show_works == null ? 1 : Number(row.show_works),
  };
}
// 等级：由「丝线」(xp) 决定；1 线头 → 2 指结 → 3 牵线 → 4 同心 → 5 结缘
const XP_LEVELS = [
  { level: 1, name: '线头', min: 0 },
  { level: 2, name: '指结', min: 50 },
  { level: 3, name: '牵线', min: 200 },
  { level: 4, name: '同心', min: 600 },
  { level: 5, name: '结缘', min: 1500 },
];
function xpLevelInfo(xp) {
  xp = Math.max(0, Number(xp || 0));
  let idx = 0;
  for (let i = 0; i < XP_LEVELS.length; i++) if (xp >= XP_LEVELS[i].min) idx = i;
  const cur = XP_LEVELS[idx];
  const next = XP_LEVELS[idx + 1] || null;
  return {
    xp, level: cur.level, levelName: cur.name,
    nextLevel: next ? next.level : 0, nextLevelName: next ? next.name : '',
    nextXp: next ? next.min : 0, remainXp: next ? Math.max(0, next.min - xp) : 0,
  };
}
function cnDay() {
  // 按北京时间算「每天」（每天 0 点重置），不依赖服务器时区
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}
async function awardXp(env, userId, kind, amount) {
  const col = kind === 'post' ? 'xp_post_day' : kind === 'reply' ? 'xp_reply_day' : 'xp_open_day';
  const day = cnDay();
  try {
    const r = await env.DB.prepare(
      'UPDATE users SET xp=xp+?, ' + col + "=? WHERE id=? AND IFNULL(" + col + ",'')!=?"
    ).bind(amount, day, userId, day).run();
    return Number((r && r.meta && r.meta.changes) || 0) > 0;
  } catch (e) { return false; }
}
// 通知：写进 notifications 表，App 前台轮询/安卓后台服务/网页通知都靠它
async function notifyUser(env, userId, type, title, body, link, actorId) {
  try {
    if (!userId || (actorId && Number(userId) === Number(actorId))) return;
    await env.DB.prepare(
      'INSERT INTO notifications (user_id,type,title,body,link,actor_id,read_at,created_at) VALUES (?,?,?,?,?,?,0,?)'
    ).bind(Number(userId), String(type || ''), String(title || '').slice(0, 80), String(body || '').slice(0, 200), String(link || '').slice(0, 80), Number(actorId || 0), Date.now()).run();
  } catch (e) {}
}
async function notifyMods(env, type, title, body, link, actorId) {
  try {
    const r = await env.DB.prepare("SELECT id FROM users WHERE role IN ('mod','owner')").all();
    for (const u of (r.results || [])) await notifyUser(env, u.id, type, title, body, link, actorId);
  } catch (e) {}
}
function shortText(s, n) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, n || 60); }
// 头像不再以 base64 塞进每个 JSON 响应（帖子列表/详情/me 会涨到几 MB）：
// 统一改成短 URL，浏览器按 URL 里的版本号长期缓存，图片请求才由 worker 读出二进制
const RELAY_BASE = 'https://suizhi-relay.pages.dev';
function avatarPath(id, len, tail, pending) {
  if (!len) return '';
  return '/api/forum/avatar?id=' + id + (pending ? '&pending=1' : '') + '&v=' + len + (tail ? '-' + tail : '');
}
function publicAvatarUrl(av) {
  av = String(av || '');
  if (!av) return '';
  if (av.indexOf('data:') === 0) return '';
  if (av.charAt(0) === '/') return RELAY_BASE + av;
  return av;
}
function publicUser(u) {
  const lv = xpLevelInfo(u.xp);
  return {
    account: u.account, serial: u.serial, name: u.name || '', email: u.email || '',
    avatar: publicAvatarUrl(u.avatar), avatarPending: !!u.avatar_pending, pendingName: u.pending_name || '',
    role: u.role || 'user',
    mutedUntil: u.muted_until || 0, bannedUntil: u.banned_until || 0, warnCount: u.warn_count || 0,
    xp: lv.xp, level: lv.level, levelName: lv.levelName,
    nextLevel: lv.nextLevel, nextLevelName: lv.nextLevelName, nextXp: lv.nextXp, remainXp: lv.remainXp,
    show: {
      posts: u.show_posts == null ? true : !!Number(u.show_posts),
      likes: u.show_likes == null ? true : !!Number(u.show_likes),
      comments: u.show_comments == null ? true : !!Number(u.show_comments),
      works: u.show_works == null ? true : !!Number(u.show_works),
    },
  };
}
function isForumBanned(u) { return Number(u && u.banned_until || 0) > Date.now(); }
function isForumMuted(u) { return Number(u && u.muted_until || 0) > Date.now(); }
// 一年（365 天）没登录/没活动过的账号自动注销（下次有任何账号请求时顺手清掉）
const ACCOUNT_IDLE_MS = 365 * 86400000;
async function purgeExpired(env) {
  if (!env.DB) return;
  const cutoff = Date.now() - ACCOUNT_IDLE_MS;
  try {
    await env.DB.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE last_login_at < ?)').bind(cutoff).run();
    await env.DB.prepare('DELETE FROM user_data WHERE user_id IN (SELECT id FROM users WHERE last_login_at < ?)').bind(cutoff).run();
    await env.DB.prepare('DELETE FROM email_codes WHERE user_id IN (SELECT id FROM users WHERE last_login_at < ?)').bind(cutoff).run();
    await env.DB.prepare('DELETE FROM users WHERE last_login_at < ?').bind(cutoff).run();
  } catch (e) {}
}
function validEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 100;
}
async function sendMail(env, to, subject, text) {
  // 优先 Brevo（发件邮箱只要验证邮箱，不用域名）；没配就用 Resend
  if (env.BREVO_KEY) {
    const from = env.MAIL_FROM;
    if (!from) throw new Error('发信服务缺 MAIL_FROM（发件邮箱）');
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.BREVO_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { email: from, name: '穗织工坊' },
        to: [{ email: to }],
        subject, textContent: text,
      }),
    });
    if (!r.ok) throw new Error('发信失败 HTTP ' + r.status);
    return;
  }
  if (env.RESEND_KEY) {
    const from = env.MAIL_FROM || 'onboarding@resend.dev';
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text }),
    });
    if (!r.ok) throw new Error('发信失败 HTTP ' + r.status);
    return;
  }
  throw new Error('邮箱发送服务还没配置（BREVO_KEY 或 RESEND_KEY）');
}
/** 处理账号/同步接口；不是这些路径返回 null */
async function handleAuth(request, env, p) {
  const AUTH_PATHS = ['/api/auth/register', '/api/auth/login', '/api/auth/logout', '/api/auth/forgot',
    '/api/auth/reset', '/api/auth/changepw', '/api/auth/checkpw', '/api/auth/delete',
    '/api/me', '/api/profile', '/api/avatar', '/api/email', '/api/sync'];
  if (!AUTH_PATHS.includes(p)) return null;
  if (!env.DB) return authJson({ error: '账号数据库还没绑定（D1 变量 DB）' }, 503);
  const method = request.method.toUpperCase();
  try {
    await purgeExpired(env);
    if (p === '/api/auth/register' && method === 'POST') {
      const b = await readJsonBody(request);
      if (!b) return authJson({ error: '请求格式不对' }, 400);
      const pw = String(b.password || '');
      if (pw.length < 6 || pw.length > 64) return authJson({ error: '密码长度 6~64 位' }, 400);
      let account = '';
      let ok = false;
      for (let i = 0; i < 5; i++) {
        account = randAccount();
        const ex = await env.DB.prepare('SELECT id FROM users WHERE account=?').bind(account).first();
        if (!ex) { ok = true; break; }
      }
      if (!ok) return authJson({ error: '生成账号失败，请再试一次' }, 500);
      const pass = await makePassHash(pw);
      const now = Date.now();
      // 编号：从 1 开始找最小空闲号（注销/没用的号会补上）；并发撞了最多重试 5 次
      let userId = 0;
      for (let attempt = 0; attempt < 5; attempt++) {
        userId = await nextFreeSerial(env);
        try {
          await env.DB.prepare(
            'INSERT INTO users (id, account, name, email, pass_hash, created_at, last_login_at) VALUES (?,?,?,?,?,?,?)'
          ).bind(userId, account, '', null, pass, now, now).run();
          break;
        } catch (e) {
          userId = 0;
        }
      }
      if (!userId) return authJson({ error: '注册失败，请再试一次' }, 500);
      const token = await createSession(env, userId);
      return authJson({ ok: true, token, user: { account, serial: userId, name: '', email: '', avatar: '' } });
    }

    if (p === '/api/auth/login' && method === 'POST') {
      const b = await readJsonBody(request);
      if (!b) return authJson({ error: '请求格式不对' }, 400);
      const account = String(b.account || '').trim();
      const pw = String(b.password || '');
      if (!/^\d{6,12}$/.test(account) || !pw) return authJson({ error: '账号或密码不对' }, 403);
      const u = await env.DB.prepare(
        'SELECT id,account,name,email,pass_hash,created_at,last_login_at,pending_name,role,muted_until,banned_until,warn_count,xp,' +
        ' length(avatar) AS avatar_len, hex(substr(avatar,-8)) AS avatar_tail,' +
        " (CASE WHEN avatar_pending IS NOT NULL AND avatar_pending!='' THEN 1 ELSE 0 END) AS avatar_pending_flag" +
        ' FROM users WHERE account=?'
      ).bind(account).first();
      if (!u || !(await verifyPassHash(pw, u.pass_hash))) return authJson({ error: '账号或密码不对' }, 403);
      // 封禁不踢出账号：仍然可以登录/使用 App 和查看内容，只是论坛发帖/回帖等被限制
      const now = Date.now();
      await env.DB.prepare('UPDATE users SET last_login_at=? WHERE id=?').bind(now, u.id).run();
      const token = await createSession(env, u.id);
      return authJson({ ok: true, token, user: publicUser({ account: u.account, serial: u.id, name: u.name, email: u.email, avatar: avatarPath(u.id, u.avatar_len, u.avatar_tail, false), avatar_pending: u.avatar_pending_flag, pending_name: u.pending_name, role: u.role, muted_until: u.muted_until, banned_until: u.banned_until, warn_count: u.warn_count, xp: u.xp }) });
    }

    if (p === '/api/auth/logout' && method === 'POST') {
      const me = await authUser(request, env);
      if (me) await env.DB.prepare('DELETE FROM sessions WHERE token=?').bind(me.token).run();
      return authJson({ ok: true });
    }

    if (p === '/api/auth/forgot' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const account = String(b.account || '').trim();
      const u = account ? await env.DB.prepare('SELECT * FROM users WHERE account=?').bind(account).first() : null;
      if (!u) return authJson({ error: '账号不存在' }, 404);
      if (!u.email) return authJson({ error: '这个账号还没绑邮箱' }, 400);
      const code = String(100000 + Math.floor(Math.random() * 900000));
      const now = Date.now();
      await env.DB.prepare(
        'INSERT INTO email_codes (user_id, email, purpose, code, expires_at, used) VALUES (?,?,?,?,?,0)'
      ).bind(u.id, u.email, 'reset', code, now + 10 * 60000).run();
      try {
        await sendMail(env, u.email, '穗织工坊 · 改密码验证码', '你的验证码是 ' + code + '，10 分钟内有效。不是你本人操作请忽略。');
      } catch (e) {
        return authJson({ error: String(e && e.message || e) }, 503);
      }
      return authJson({ ok: true, message: '验证码已发到绑定的邮箱' });
    }

    if (p === '/api/auth/reset' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const account = String(b.account || '').trim();
      const code = String(b.code || '').trim();
      const pw = String(b.password || '');
      if (pw.length < 6 || pw.length > 64) return authJson({ error: '密码长度 6~64 位' }, 400);
      if (!/^\d{6}$/.test(code)) return authJson({ error: '验证码是 6 位数字' }, 400);
      const u = account ? await env.DB.prepare('SELECT * FROM users WHERE account=?').bind(account).first() : null;
      if (!u) return authJson({ error: '账号不存在' }, 404);
      const now = Date.now();
      const row = await env.DB.prepare(
        'SELECT * FROM email_codes WHERE user_id=? AND purpose=? AND code=? AND used=0 AND expires_at>? ORDER BY id DESC LIMIT 1'
      ).bind(u.id, 'reset', code, now).first();
      if (!row) return authJson({ error: '验证码不对或过期了' }, 400);
      await env.DB.prepare('UPDATE users SET pass_hash=? WHERE id=?').bind(await makePassHash(pw), u.id).run();
      await env.DB.prepare('UPDATE email_codes SET used=1 WHERE id=?').bind(row.id).run();
      await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id).run();
      return authJson({ ok: true, message: '密码已改，请用新密码登录' });
    }

    if (p === '/api/auth/changepw' && method === 'POST') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      const b = await readJsonBody(request) || {};
      const oldPw = String(b.oldPassword || '');
      const pw = String(b.password || '');
      if (pw.length < 6 || pw.length > 64) return authJson({ error: '密码长度 6~64 位' }, 400);
      const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(me.id).first();
      if (!u || !(await verifyPassHash(oldPw, u.pass_hash))) return authJson({ error: '原密码不对' }, 403);
      await env.DB.prepare('UPDATE users SET pass_hash=? WHERE id=?').bind(await makePassHash(pw), me.id).run();
      await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(me.id).run();
      return authJson({ ok: true, message: '密码已改，请重新登录' });
    }

    if (p === '/api/auth/checkpw' && method === 'POST') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      const b = await readJsonBody(request) || {};
      const u = await env.DB.prepare('SELECT pass_hash FROM users WHERE id=?').bind(me.id).first();
      if (!u || !(await verifyPassHash(String(b.password || ''), u.pass_hash))) return authJson({ error: '密码不对' }, 403);
      return authJson({ ok: true });
    }

    if (p === '/api/auth/delete' && method === 'POST') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      const b = await readJsonBody(request) || {};
      const u = await env.DB.prepare('SELECT pass_hash FROM users WHERE id=?').bind(me.id).first();
      if (!u || !(await verifyPassHash(String(b.password || ''), u.pass_hash))) return authJson({ error: '密码不对，没法注销' }, 403);
      await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(me.id).run();
      await env.DB.prepare('DELETE FROM user_data WHERE user_id=?').bind(me.id).run();
      await env.DB.prepare('DELETE FROM email_codes WHERE user_id=?').bind(me.id).run();
      await env.DB.prepare('DELETE FROM forum_replies WHERE user_id=?').bind(me.id).run();
      await env.DB.prepare('DELETE FROM forum_posts WHERE user_id=?').bind(me.id).run();
      await env.DB.prepare('DELETE FROM forum_reports WHERE reporter_id=?').bind(me.id).run();
      try {
        await env.DB.prepare('DELETE FROM friend_messages WHERE from_id=? OR to_id=?').bind(me.id, me.id).run();
        await env.DB.prepare('DELETE FROM friend_requests WHERE from_id=? OR to_id=?').bind(me.id, me.id).run();
        await env.DB.prepare('DELETE FROM chat_group_members WHERE user_id=?').bind(me.id).run();
        await env.DB.prepare('DELETE FROM chat_group_messages WHERE from_id=?').bind(me.id).run();
        await env.DB.prepare('DELETE FROM chat_group_messages WHERE group_id IN (SELECT id FROM chat_groups WHERE owner_id=?)').bind(me.id).run();
        await env.DB.prepare('DELETE FROM chat_group_members WHERE group_id IN (SELECT id FROM chat_groups WHERE owner_id=?)').bind(me.id).run();
        await env.DB.prepare('DELETE FROM chat_groups WHERE owner_id=?').bind(me.id).run();
        await env.DB.prepare('DELETE FROM notifications WHERE user_id=? OR actor_id=?').bind(me.id, me.id).run();
      } catch (e) {}
      await env.DB.prepare('DELETE FROM users WHERE id=?').bind(me.id).run();
      return authJson({ ok: true, message: '账号已注销' });
    }

    if (p === '/api/me' && method === 'GET') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      // 每天打开软件 +1 丝线（同一天只加一次；/api/me 是 App 启动/进「我的」时必调的）
      const gained = await awardXp(env, me.id, 'open', 1);
      if (gained) me.xp = Number(me.xp || 0) + 1;
      return authJson({ ok: true, user: publicUser(me), xpGained: gained ? 1 : 0 });
    }

    if (p === '/api/profile' && method === 'PUT') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      const b = await readJsonBody(request) || {};
      const name = String(b.name == null ? '' : b.name).replace(/\s+/g, ' ').trim().slice(0, 24);
      if (!name) {
        if (me.pending_name) {
          await env.DB.prepare("UPDATE users SET pending_name='' WHERE id=?").bind(me.id).run();
          me.pending_name = '';
          return authJson({ ok: true, user: publicUser(me), message: '已撤回待审核的昵称' });
        }
        return authJson({ error: '昵称不能为空' }, 400);
      }
      if (name === (me.name || '')) {
        // 填回当前昵称 = 撤回还在待审的昵称申请（有些用户以为卡在审核里改不了）
        if (me.pending_name) {
          await env.DB.prepare("UPDATE users SET pending_name='' WHERE id=?").bind(me.id).run();
          me.pending_name = '';
          return authJson({ ok: true, user: publicUser(me), message: '已撤回待审核的昵称，当前昵称不变' });
        }
        return authJson({ ok: true, user: publicUser(me), message: '昵称没变' });
      }
      const nmMod = await forumModerate(env, name);
      if (nmMod.block) {
        await notifyUser(env, me.id, 'audit', '昵称未通过机审', nmMod.block, 'me', 0);
        return authJson({ error: '昵称' + nmMod.block }, 400);
      }
      if (!nmMod.pending) {
        // 机审通过直接生效，不用其他审核人员再审
        await env.DB.prepare("UPDATE users SET name=?, pending_name='' WHERE id=?").bind(name, me.id).run();
        me.name = name; me.pending_name = '';
        return authJson({ ok: true, user: publicUser(me), message: '昵称已更新' });
      }
      // 昵称里的链接/数字/引流词转管理员人工审核
      await env.DB.prepare('UPDATE users SET pending_name=? WHERE id=?').bind(name, me.id).run();
      me.pending_name = name;
      await notifyMods(env, 'review', '有新的待审核昵称', (me.name || ('用户 #' + me.id)) + ' → ' + name, 'admin', me.id);
      return authJson({ ok: true, pending: true, user: publicUser(me), message: '昵称已提交审核，通过后生效' });
    }

    if (p === '/api/avatar' && method === 'PUT') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      const b = await readJsonBody(request) || {};
      const avatar = String(b.avatar == null ? '' : b.avatar).trim();
      if (!avatar) {
        // 移除头像直接生效
        await env.DB.prepare('UPDATE users SET avatar=NULL, avatar_pending=NULL WHERE id=?').bind(me.id).run();
        me.avatar = ''; me.avatar_pending = '';
        return authJson({ ok: true, user: publicUser(me), message: '头像已移除' });
      }
      if (avatar.length > 400000) return authJson({ error: '头像太大（压缩后不能超过约 300KB）' }, 413);
      if (!/^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+$/i.test(avatar)) return authJson({ error: '头像要是图片（base64 data URL）' }, 400);
      // 头像也要审核：先存 avatar_pending，管理员通过后才替换展示头像
      await env.DB.prepare('UPDATE users SET avatar_pending=? WHERE id=?').bind(avatar, me.id).run();
      me.avatar_pending = '1';
      await notifyMods(env, 'review', '有新的待审核头像', (me.name || ('用户 #' + me.id)) + ' 提交了新头像', 'admin', me.id);
      return authJson({ ok: true, pending: true, user: publicUser(me), message: '头像已提交审核，通过后显示' });
    }

    if (p === '/api/email' && method === 'PUT') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      const b = await readJsonBody(request) || {};
      const email = String(b.email || '').trim().toLowerCase();
      if (email && !validEmail(email)) return authJson({ error: '邮箱格式不对' }, 400);
      await env.DB.prepare('UPDATE users SET email=? WHERE id=?').bind(email || null, me.id).run();
      me.email = email;
      return authJson({ ok: true, user: publicUser(me) });
    }

    if (p === '/api/sync' && method === 'GET') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      const row = await env.DB.prepare('SELECT data, updated_at FROM user_data WHERE user_id=?').bind(me.id).first();
      let data = null;
      try { data = row ? JSON.parse(row.data) : null; } catch (e) {}
      return authJson({ ok: true, data, updatedAt: row ? row.updated_at : 0 });
    }

    if (p === '/api/sync' && method === 'PUT') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      const b = await readJsonBody(request);
      if (!b || !b.data || typeof b.data !== 'object') return authJson({ error: '数据格式不对' }, 400);
      const s = JSON.stringify(b.data);
      if (s.length > 200000) return authJson({ error: '数据太大了（上限 200KB）' }, 413);
      const now = Date.now();
      await env.DB.prepare(
        'INSERT INTO user_data (user_id, data, updated_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at'
      ).bind(me.id, s, now).run();
      return authJson({ ok: true, updatedAt: now });
    }
  } catch (e) {
    return authJson({ error: '服务器出错：' + String(e && e.message || e) }, 500);
  }
  return authJson({ error: '接口不存在' }, 404);
}

// ================= 论坛系统（/api/forum/*） =================
const FORUM_CATS = ['chat', 'help', 'dl', 'show', 'appeal', 'announce'];
const FORUM_MEDIA_RE = /^https:\/\/suizhi-forum-media\.pages\.dev\/media\/[A-Za-z0-9._-]+$/;
// 头像只传短 URL（不传 base64），带版本号方便浏览器缓存；头像是 users 表里的当前头像
const FORUM_AVATAR_SQL = "CASE WHEN u.avatar IS NOT NULL AND u.avatar!='' THEN '/api/forum/avatar?id='||u.id||'&v='||length(u.avatar)||'-'||hex(substr(u.avatar,-8)) ELSE '' END AS author_avatar";
const FORUM_BLOCK_WORDS = [
  // 广告 / 诈骗 / 引流
  '办理证件', '代开发票', '刷单', '兼职日结', '兼职刷单', '返利', '跑分', '代付', '洗钱', '黑产',
  '贷款秒批', '裸贷', '上门服务', '外围', '楼凤', '荐股', '股票群', '投资稳赚', '支付宝扫码', '收款码',
  '加微信', '加qq', '加v', '加vx', '联系qq', '联系微信', '微信同号', '扣扣', '代考', '办证', '黑客接单', '盗号',
  // 色情 / 低俗
  '色情', '黄片', '毛片', 'a片', '成人视频', '做爱', '性交', '裸聊', '裸照', '约炮', '嫖娼', '卖淫', '招嫖',
  '强奸', '迷奸', '幼女', '乱伦', '兽交', '射精', '中出', '无套',
  // 赌博 / 毒品 / 武器
  '博彩', '赌博', '六合彩', '百家乐', '时时彩', '棋牌充值', '威尼斯人', '冰毒', '海洛因', '大麻', '摇头丸',
  '毒品', '迷药', '春药', '枪支', '气枪', '卖枪', '子弹', '炸药', '恐怖袭击',
  // 常见辱骂
  '傻逼', '煞笔', '沙比', '傻b', '傻屄', '操你妈', '草泥马', '操你', '草你妈', '日你妈', '你妈死了', '死妈', '尼玛',
  '贱人', '婊子', '杂种', '畜生', '脑残', '智障', '傻狗', '狗东西', '废物东西', '混蛋', '王八蛋', '蠢货', '蠢猪',
  '他妈的', '妈的', '卧槽', '我操', '去死', '滚蛋', '二逼', '装逼', '狗屎',
  // 政治敏感（常见）
  '习近平', '共产党', '中共', '台独', '台湾独立', '藏独', '疆独', '港独', '东突', '六四', '天安门事件',
  '法轮功', '蒋介石', '汪精卫', '国民党', '反共', '颠覆政权', '分裂国家',
];
const FORUM_REVIEW_WORDS = ['加群', '群号', '私聊', '转账', '二维码', '扫码领', '低价出', '出售', '资源群', '点我头像', '提取码', '下载地址', '优惠券', '垃圾', '废物'];
const FORUM_REPORT_THRESHOLD = 10;

function forumRole(u) {
  return u && (u.role === 'owner' || u.role === 'mod') ? u.role : 'user';
}
// 去空格/标点、全角转半角、转小写后再匹配，防「傻 逼」「加 微 信」这种简单绕过
function forumNorm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\s\u3000]+/g, '')
    .replace(/[^\u4e00-\u9fa5a-z0-9]/g, '');
}
async function forumModerate(env, text) {
  const raw = String(text || '');
  const norm = forumNorm(raw);
  let extra = [];
  try {
    const r = await env.DB.prepare('SELECT word, kind FROM forum_words').all();
    extra = r.results || [];
  } catch (e) {}
  const blockList = FORUM_BLOCK_WORDS.concat(extra.filter((x) => x.kind === 'block').map((x) => x.word));
  for (const w of blockList) {
    const nw = forumNorm(w);
    if (nw && norm.includes(nw)) {
      return { block: '内容含有违规词「' + String(w).slice(0, 12) + '」，发不出去，请修改后再试', pending: false, flags: [] };
    }
  }
  const reviewList = FORUM_REVIEW_WORDS.concat(extra.filter((x) => x.kind !== 'block').map((x) => x.word));
  const flags = [];
  if (/(https?:\/\/|www\.[a-z0-9-]+|[a-z0-9-]+\.(?:com|cn|net|org|top|xyz|cc|me|io|site|shop|vip)\b)/i.test(raw)) flags.push('含链接/域名');
  if (/1[3-9]\d{9}/.test(raw.replace(/[\s-]/g, ''))) flags.push('含手机号');
  if (/(?:qq|扣扣|微信|vx|v信|威信)\s*[:：]?\s*\d{5,}/i.test(raw) || /(?:加群|群号|资源群)\D{0,4}\d{4,}/i.test(raw)) flags.push('含联系方式');
  for (const w of reviewList) {
    const nw = forumNorm(w);
    if (nw && norm.includes(nw)) { flags.push('含敏感词「' + w + '」'); break; }
  }
  if (/(.)\1{6,}/.test(raw)) flags.push('重复刷屏');
  return { block: '', pending: flags.length > 0, flags };
}
function parseMedia(raw) {
  let a = raw;
  if (typeof raw === 'string') { try { a = JSON.parse(raw); } catch (e) { a = []; } }
  if (!Array.isArray(a)) return [];
  const out = [];
  for (const m of a) {
    if (!m || typeof m !== 'object') continue;
    const url = String(m.url || '');
    if (!FORUM_MEDIA_RE.test(url)) continue;
    const type = m.type === 'video' ? 'video' : 'image';
    const item = { url, type, mime: String(m.mime || '').slice(0, 40), size: Number(m.size || 0) };
    if (type === 'video' && FORUM_MEDIA_RE.test(String(m.poster || ''))) item.poster = String(m.poster);
    out.push(item);
    if (out.length >= 9) break;
  }
  return out;
}
// 好友私聊附件：图片/视频/任意文件（≤9 个）
function parseFriendMedia(raw) {
  let a = raw;
  if (typeof raw === 'string') { try { a = JSON.parse(raw); } catch (e) { a = []; } }
  if (!Array.isArray(a)) return [];
  const out = [];
  for (const m of a) {
    if (!m || typeof m !== 'object') continue;
    const url = String(m.url || '');
    if (!FORUM_MEDIA_RE.test(url)) continue;
    const type = m.type === 'video' ? 'video' : (m.type === 'file' ? 'file' : (m.type === 'sticker' ? 'sticker' : 'image'));
    const item = {
      url, type, mime: String(m.mime || '').slice(0, 80), size: Number(m.size || 0),
      name: String(m.name || '').slice(0, 120),
    };
    if (type === 'video' && FORUM_MEDIA_RE.test(String(m.poster || ''))) item.poster = String(m.poster);
    out.push(item);
    if (out.length >= 9) break;
  }
  return out;
}
function forumAuthor(u) {
  const lv = xpLevelInfo(u.author_xp != null ? u.author_xp : u.xp);
  return {
    serial: u.user_id || u.id || 0, name: u.author_name || u.name || '',
    avatar: publicAvatarUrl(u.author_avatar || ''), role: u.author_role || u.role || 'user',
    level: lv.level, levelName: lv.levelName, xp: lv.xp,
  };
}
async function forumLog(env, actorId, action, targetType, targetId, detail) {
  try {
    await env.DB.prepare('INSERT INTO forum_logs (actor_id, action, target_type, target_id, detail, created_at) VALUES (?,?,?,?,?,?)')
      .bind(actorId, action, targetType || '', targetId || 0, String(detail || '').slice(0, 300), Date.now()).run();
  } catch (e) {}
}
async function forumNotices(env, uid) {
  const r = await env.DB.prepare("SELECT action, detail, created_at FROM forum_logs WHERE target_type='user' AND target_id=? ORDER BY id DESC LIMIT 5").bind(uid).all();
  return (r.results || []).map((x) => ({ action: x.action, detail: x.detail || '', at: x.created_at }));
}
async function forumUploadFile(env, file, userId, allowAny) {
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) return { error: '论坛上传服务还没配置（CF_API_TOKEN / CF_ACCOUNT_ID）' };
  const mime = String(file.type || '').toLowerCase();
  const isImage = /^image\/(jpeg|jpg|png|webp|gif)$/.test(mime);
  const isVideo = /^video\//.test(mime);
  const isFile = !isImage && !isVideo;
  if (isFile && !allowAny) return { error: '只能上传图片或视频' };
  const max = isImage ? 5 * 1024 * 1024 : (isVideo ? 15 * 1024 * 1024 : 20 * 1024 * 1024);
  if (Number(file.size || 0) > max) return { error: isImage ? '图片不能超过 5MB' : (isVideo ? '视频不能超过 15MB' : '文件不能超过 20MB') };
  const buf = new Uint8Array(await file.arrayBuffer());
  if (!buf.length) return { error: '文件是空的' };
  const extMap = {
    'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  };
  let ext = extMap[mime] || (isImage ? 'jpg' : (isVideo ? 'mp4' : 'bin'));
  if (isFile) {
    const fnm = String(file.name || '');
    const em = /\.([A-Za-z0-9]{1,8})$/.exec(fnm);
    if (em) ext = em[1].toLowerCase();
  }
  const outType = isImage ? 'image' : (isVideo ? 'video' : 'file');
  const fileName = String(file.name || '').slice(0, 120);
  const account = env.CF_ACCOUNT_ID;
  const project = env.MEDIA_PROJECT || 'suizhi-forum-media';
  const api = 'https://api.cloudflare.com/client/v4';
  const h = { Authorization: 'Bearer ' + env.CF_API_TOKEN };
  const dig = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  const hash = Array.from(dig).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  const path = '/media/' + Date.now().toString(36) + '-' + randHex(5) + '.' + ext;
  const b64 = __toB64(buf);
  try {
    const tRes = await fetch(api + '/accounts/' + account + '/pages/projects/' + project + '/upload-token', { headers: h });
    const tj = await tRes.json();
    const jwt = tj && tj.result && tj.result.jwt;
    if (!jwt) throw new Error('拿不到上传令牌');
    const up = await fetch(api + '/pages/assets/upload', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
      body: JSON.stringify([{ key: hash, value: b64, metadata: { contentType: mime }, base64: true }]),
    });
    if (!up.ok) throw new Error('上传资源失败 HTTP ' + up.status);
    await fetch(api + '/pages/assets/upsert-hashes', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + jwt, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hashes: [hash] }),
    });
    await env.DB.prepare('INSERT INTO forum_media (user_id, path, hash, mime, size, created_at) VALUES (?,?,?,?,?,?)')
      .bind(userId, path, hash, mime, buf.length, Date.now()).run();
    // 把所有媒体文件打进同一次部署，URL 统一走生产地址；内容寻址所以不会重复占空间
    for (let attempt = 0; attempt < 3; attempt++) {
      const rows = await env.DB.prepare('SELECT path, hash FROM forum_media ORDER BY id').all();
      const manifest = {};
      for (const row of (rows.results || [])) manifest[row.path] = row.hash;
      const fd = new FormData();
      fd.append('manifest', JSON.stringify(manifest));
      fd.append('branch', 'main');
      const dep = await fetch(api + '/accounts/' + account + '/pages/projects/' + project + '/deployments', {
        method: 'POST', headers: h, body: fd,
      });
      if (!dep.ok) throw new Error('部署媒体失败 HTTP ' + dep.status);
      const cntRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM forum_media').first();
      if (Number((cntRow && cntRow.n) || 0) === Object.keys(manifest).length) break;
    }
    // 上传后等媒体部署生效再返回（Pages 传播有几秒延迟，太早把 URL 发给聊天/帖子会显示破图）
    const finalUrl = 'https://' + project + '.pages.dev' + path;
    for (let i = 0; i < 12; i++) {
      try {
        const chk = await fetch(finalUrl, { method: 'HEAD' });
        if (chk.ok) break;
      } catch (e) {}
      await new Promise((r) => setTimeout(r, 700));
    }
    return { ok: true, url: finalUrl, type: outType, mime, size: buf.length, name: fileName };
  } catch (e) {
    try { await env.DB.prepare('DELETE FROM forum_media WHERE path=?').bind(path).run(); } catch (_) {}
    return { error: '上传失败：' + (e && e.message || e) };
  }
}

// ================= 云同步存档（/api/saves/*） =================
async function handleSaves(request, env, p) {
  if (p.indexOf('/api/saves/') !== 0) return null;
  if (!env.DB) return authJson({ error: '数据库还没绑定' }, 503);
  const method = request.method.toUpperCase();
  try {
    const me = await authUser(request, env);
    if (!me) return authJson({ error: '请先登录' }, 401);
    if (p === '/api/saves/list' && method === 'GET') {
      const vu = new URL(request.url);
      const gk = String(vu.searchParams.get('gameKey') || '').slice(0, 80);
      let rows;
      if (gk) rows = await env.DB.prepare('SELECT id,game_key,name,size,created_at FROM save_sync WHERE user_id=? AND game_key=? ORDER BY created_at DESC LIMIT 20').bind(me.id, gk).all();
      else rows = await env.DB.prepare('SELECT id,game_key,name,size,created_at FROM save_sync WHERE user_id=? ORDER BY created_at DESC LIMIT 50').bind(me.id).all();
      return authJson({ ok: true, items: (rows.results || []).map((x) => ({ id: x.id, gameKey: x.game_key, name: x.name, size: x.size, at: x.created_at })) });
    }
    if (p === '/api/saves/upload' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const gameKey = String(b.gameKey || '').slice(0, 80);
      const name = String(b.name || 'save.zip').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
      const data = String(b.data || '');
      if (!gameKey || !data) return authJson({ error: '缺少 gameKey 或数据' }, 400);
      if (data.length > 30000000) return authJson({ error: '存档压缩包太大了（上限约 22MB）' }, 400);
      const now = Date.now();
      // 大于 500KB（base64）的存档分块存到 save_chunks，避免 D1 单行/单值大小限制；小存档照旧整行存
      const CHUNK = 500000;
      let newId = 0;
      if (data.length <= CHUNK) {
        const ins = await env.DB.prepare('INSERT INTO save_sync (user_id,game_key,name,size,data,created_at) VALUES (?,?,?,?,?,?)').bind(me.id, gameKey, name, data.length, data, now).run();
        newId = (ins.meta && ins.meta.last_row_id) || 0;
      } else {
        const ins = await env.DB.prepare('INSERT INTO save_sync (user_id,game_key,name,size,data,created_at) VALUES (?,?,?,?,?,?)').bind(me.id, gameKey, name, data.length, '', now).run();
        newId = (ins.meta && ins.meta.last_row_id) || 0;
        const stmts = [];
        let seq = 0;
        for (let i = 0; i < data.length; i += CHUNK, seq++) {
          stmts.push(env.DB.prepare('INSERT INTO save_chunks (save_id,seq,data) VALUES (?,?,?)').bind(newId, seq, data.slice(i, i + CHUNK)));
        }
        for (let i = 0; i < stmts.length; i += 20) await env.DB.batch(stmts.slice(i, i + 20));
      }
      const old = await env.DB.prepare('SELECT id FROM save_sync WHERE user_id=? AND game_key=? ORDER BY id DESC LIMIT 3').bind(me.id, gameKey).all();
      const keep = (old.results || []).map((x) => x.id);
      if (keep.length === 3) {
        const dead = await env.DB.prepare('SELECT id FROM save_sync WHERE user_id=? AND game_key=? AND id NOT IN (' + keep.map(() => '?').join(',') + ')').bind(me.id, gameKey, ...keep).all();
        const deadIds = (dead.results || []).map((x) => x.id);
        for (const did of deadIds) await env.DB.prepare('DELETE FROM save_chunks WHERE save_id=?').bind(did).run();
        await env.DB.prepare('DELETE FROM save_sync WHERE user_id=? AND game_key=? AND id NOT IN (' + keep.map(() => '?').join(',') + ')').bind(me.id, gameKey, ...keep).run();
      }
      return authJson({ ok: true, message: '已上传到云端（保留最近 3 份）', name, size: data.length });
    }
    if (p === '/api/saves/download' && method === 'GET') {
      const vu = new URL(request.url);
      const id = parseInt(vu.searchParams.get('id') || '0', 10) || 0;
      if (!id) return authJson({ error: '缺少存档 id' }, 400);
      const row = await env.DB.prepare('SELECT id,game_key,name,size,data,created_at FROM save_sync WHERE id=? AND user_id=?').bind(id, me.id).first();
      if (!row) return authJson({ error: '存档不存在或不是你的' }, 404);
      let full = row.data;
      if (!full) {
        const cr = await env.DB.prepare('SELECT data FROM save_chunks WHERE save_id=? ORDER BY seq ASC').bind(row.id).all();
        full = (cr.results || []).map((x) => x.data).join('');
      }
      return authJson({ ok: true, id: row.id, gameKey: row.game_key, name: row.name, size: row.size, at: row.created_at, data: full });
    }
    if (p === '/api/saves/delete' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const id = parseInt(b.id || 0, 10) || 0;
      if (!id) return authJson({ error: '缺少 id' }, 400);
      const own = await env.DB.prepare('SELECT id FROM save_sync WHERE id=? AND user_id=?').bind(id, me.id).first();
      if (own) await env.DB.prepare('DELETE FROM save_chunks WHERE save_id=?').bind(id).run();
      await env.DB.prepare('DELETE FROM save_sync WHERE id=? AND user_id=?').bind(id, me.id).run();
      return authJson({ ok: true, message: '已删除云端存档' });
    }
  } catch (e) {
    return authJson({ error: '服务器出错：' + String(e && e.message || e) }, 500);
  }
  return authJson({ error: '接口不存在' }, 404);
}

async function handleForum(request, env, p) {
  if (p.indexOf('/api/forum/') !== 0) return null;
  if (!env.DB) return authJson({ error: '数据库还没绑定' }, 503);
  const method = request.method.toUpperCase();
  try {
    // 头像图片：GET /api/forum/avatar?id=<用户编号>&v=<版本>[&pending=1]
    // 只返回图片二进制；JSON 接口里只放短 URL，避免 base64 把列表/详情/me 撑大
    if (p === '/api/forum/avatar' && method === 'GET') {
      const vu = new URL(request.url);
      const uid = parseInt(vu.searchParams.get('id') || '0', 10) || 0;
      const pending = vu.searchParams.get('pending') === '1';
      if (!uid) return new Response('not found', { status: 404, headers: CORS });
      const row = await env.DB.prepare('SELECT avatar, avatar_pending FROM users WHERE id=?').bind(uid).first();
      const data = row ? (pending ? row.avatar_pending : row.avatar) : '';
      const m = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(String(data || ''));
      if (!m) return new Response('not found', { status: 404, headers: CORS });
      const bin = atob(m[2].replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Response(bytes, {
        status: 200,
        headers: { ...CORS, 'Content-Type': m[1], 'Cache-Control': 'public, max-age=31536000, immutable' },
      });
    }
    let me = null;
    // 公开的帖子列表不查登录态（少一次 D1 查询，列表更快）
    if (p !== '/api/forum/posts' || method !== 'GET') me = await authUser(request, env);

    if (p === '/api/forum/like' && method === 'POST') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      if (isForumMuted(me) || isForumBanned(me)) return authJson({ error: '当前账号被禁言/封禁，不能点赞' }, 403);
      const b = await readJsonBody(request) || {};
      const postId = parseInt(b.postId || 0, 10) || 0;
      if (!postId) return authJson({ error: '缺少帖子 id' }, 400);
      const post = await env.DB.prepare("SELECT id FROM forum_posts WHERE id=? AND status='published'").bind(postId).first();
      if (!post) return authJson({ error: '帖子不存在或还没发布' }, 404);
      const ex = await env.DB.prepare('SELECT post_id FROM forum_post_likes WHERE post_id=? AND user_id=?').bind(postId, me.id).first();
      if (ex) await env.DB.prepare('DELETE FROM forum_post_likes WHERE post_id=? AND user_id=?').bind(postId, me.id).run();
      else await env.DB.prepare('INSERT OR IGNORE INTO forum_post_likes (post_id,user_id,created_at) VALUES (?,?,?)').bind(postId, me.id, Date.now()).run();
      const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM forum_post_likes WHERE post_id=?').bind(postId).first();
      return authJson({ ok: true, liked: !ex, likes: Number((c && c.n) || 0) });
    }

    if (p === '/api/forum/fav' && method === 'POST') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      const b = await readJsonBody(request) || {};
      const postId = parseInt(b.postId || 0, 10) || 0;
      if (!postId) return authJson({ error: '缺少帖子 id' }, 400);
      const post = await env.DB.prepare("SELECT id FROM forum_posts WHERE id=? AND status='published'").bind(postId).first();
      if (!post) return authJson({ error: '帖子不存在' }, 404);
      const ex = await env.DB.prepare('SELECT post_id FROM forum_post_favs WHERE post_id=? AND user_id=?').bind(postId, me.id).first();
      if (ex) await env.DB.prepare('DELETE FROM forum_post_favs WHERE post_id=? AND user_id=?').bind(postId, me.id).run();
      else await env.DB.prepare('INSERT OR IGNORE INTO forum_post_favs (post_id,user_id,created_at) VALUES (?,?,?)').bind(postId, me.id, Date.now()).run();
      return authJson({ ok: true, fav: !ex, message: ex ? '已取消收藏' : '已收藏' });
    }

    if (p === '/api/forum/follow' && method === 'POST') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      const b = await readJsonBody(request) || {};
      const postId = parseInt(b.postId || 0, 10) || 0;
      if (!postId) return authJson({ error: '缺少帖子 id' }, 400);
      const post = await env.DB.prepare("SELECT id FROM forum_posts WHERE id=? AND status='published'").bind(postId).first();
      if (!post) return authJson({ error: '帖子不存在' }, 404);
      const ex = await env.DB.prepare('SELECT post_id FROM forum_post_follows WHERE post_id=? AND user_id=?').bind(postId, me.id).first();
      if (ex) await env.DB.prepare('DELETE FROM forum_post_follows WHERE post_id=? AND user_id=?').bind(postId, me.id).run();
      else await env.DB.prepare('INSERT OR IGNORE INTO forum_post_follows (post_id,user_id,created_at) VALUES (?,?,?)').bind(postId, me.id, Date.now()).run();
      return authJson({ ok: true, follow: !ex, message: ex ? '已取消关注' : '已关注，有新回复会通知你' });
    }

    if (p === '/api/forum/myfav' && method === 'GET') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      const vu = new URL(request.url);
      const type = vu.searchParams.get('type') === 'follow' ? 'follow' : 'fav';
      const table = type === 'follow' ? 'forum_post_follows' : 'forum_post_favs';
      const rows = await env.DB.prepare(
        'SELECT p.id, p.title, p.category, p.updated_at, p.created_at, u.name AS author_name, ' +
        "(SELECT COUNT(*) FROM forum_replies r WHERE r.post_id=p.id AND r.status='published') AS reply_count, f.created_at AS fav_at, " +
        "(SELECT MAX(r2.created_at) FROM forum_replies r2 WHERE r2.post_id=p.id AND r2.status='published') AS last_reply_at " +
        'FROM ' + table + ' f JOIN forum_posts p ON p.id=f.post_id JOIN users u ON u.id=p.user_id WHERE f.user_id=? ORDER BY COALESCE(last_reply_at, p.updated_at, f.created_at) DESC LIMIT 100'
      ).bind(me.id).all();
      const items = (rows.results || []).map((x) => ({
        id: x.id, title: x.title, category: x.category, updated_at: x.updated_at, created_at: x.created_at,
        authorName: x.author_name || '', replyCount: Number(x.reply_count || 0), favAt: x.fav_at,
        lastReplyAt: x.last_reply_at || 0, updated: Number(x.last_reply_at || 0) > Number(x.fav_at || 0),
      }));
      return authJson({ ok: true, type, items });
    }

    if (p === '/api/forum/edit' && method === 'POST') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      const b = await readJsonBody(request) || {};
      const id = parseInt(b.id || 0, 10) || 0;
      if (!id) return authJson({ error: '缺少帖子 id' }, 400);
      const post = await env.DB.prepare('SELECT * FROM forum_posts WHERE id=?').bind(id).first();
      if (!post || post.status === 'deleted') return authJson({ error: '帖子不存在' }, 404);
      if (post.user_id !== me.id) return authJson({ error: '只能编辑自己的帖子' }, 403);
      if (post.status === 'pending') return authJson({ error: '帖子还在审核，通过后才能编辑' }, 400);
      const title = String(b.title || '').trim().slice(0, 80);
      const content = String(b.content || '').trim().slice(0, 5000);
      const media = parseMedia(b.media);
      if (!title) return authJson({ error: '标题不能为空' }, 400);
      if (!content && !media.length) return authJson({ error: '写点内容或加图片/视频' }, 400);
      if (media.filter((m) => m.type === 'video').length > 1) return authJson({ error: '一个帖子最多 1 个视频' }, 400);
      const mod = media.length ? { block: '', pending: false, flags: [] } : await forumModerate(env, title + '\n' + content);
      if (mod.block) return authJson({ error: mod.block }, 400);
      const status = mod.pending ? 'pending' : 'published';
      const now = Date.now();
      await env.DB.prepare('UPDATE forum_posts SET title=?, content=?, media=?, status=?, mod_flags=?, updated_at=? WHERE id=?')
        .bind(title, content, JSON.stringify(media), status, mod.flags.join('；'), now, id).run();
      return authJson({ ok: true, message: status === 'published' ? '已保存修改' : '修改已提交，等待审核', status });
    }

    if (p === '/api/forum/posts' && method === 'GET') {
      const u = new URL(request.url);
      const cat = u.searchParams.get('category') || 'all';
      const page = Math.max(1, parseInt(u.searchParams.get('page') || '1', 10) || 1);
      const limit = Math.min(50, Math.max(1, parseInt(u.searchParams.get('limit') || '20', 10) || 20));
      const offset = (page - 1) * limit;
      const q = String(u.searchParams.get('q') || '').trim().slice(0, 60);
      let where = "p.status='published'";
      const args = [];
      if (cat !== 'all' && FORUM_CATS.includes(cat)) { where += ' AND p.category=?'; args.push(cat); }
      if (q) { where += ' AND (p.title LIKE ? OR p.content LIKE ?)'; args.push('%' + q + '%', '%' + q + '%'); }
      const rows = await env.DB.prepare(
        'SELECT p.*, u.name AS author_name, ' + FORUM_AVATAR_SQL + ', u.role AS author_role, u.xp AS author_xp, ' +
        "(SELECT COUNT(*) FROM forum_replies r WHERE r.post_id=p.id AND r.status='published') AS reply_count, " +
        "(SELECT COUNT(*) FROM forum_post_likes fl WHERE fl.post_id=p.id) AS like_count " +
        'FROM forum_posts p JOIN users u ON u.id=p.user_id WHERE ' + where +
        ' ORDER BY p.pinned DESC, p.created_at DESC LIMIT ? OFFSET ?'
      ).bind(...args, limit, offset).all();
      const items = (rows.results || []).map((x) => ({
        id: x.id, category: x.category, title: x.title, content: String(x.content || '').slice(0, 160),
        media: parseMedia(x.media), pinned: !!x.pinned, locked: !!x.locked, views: x.views,
        created_at: x.created_at, reply_count: x.reply_count, likes: Number(x.like_count || 0), author: forumAuthor(x),
      }));
      // 一页都没满说明后面没数据，不用再 COUNT 一次（少一次 D1 查询）
      let total = offset + items.length;
      if (items.length >= limit) {
        const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM forum_posts p WHERE ' + where).bind(...args).first();
        total = Number((count && count.n) || 0);
      }
      return authJson({ ok: true, items, total, page, limit });
    }

    if (p === '/api/forum/post' && method === 'GET') {
      const u = new URL(request.url);
      const id = parseInt(u.searchParams.get('id') || '0', 10) || 0;
      if (!id) return authJson({ error: '缺少帖子 id' }, 400);
      const post = await env.DB.prepare(
        'SELECT p.*, u.name AS author_name, ' + FORUM_AVATAR_SQL + ', u.role AS author_role, u.xp AS author_xp, ' +
        '(SELECT COUNT(*) FROM forum_post_likes fl WHERE fl.post_id=p.id) AS like_count FROM forum_posts p JOIN users u ON u.id=p.user_id WHERE p.id=?'
      ).bind(id).first();
      if (!post || post.status === 'deleted') return authJson({ error: '帖子不存在或已删除' }, 404);
      const isMod = me && forumRole(me) !== 'user';
      if (post.status !== 'published' && !(isMod || (me && me.id === post.user_id))) return authJson({ error: '帖子还没通过审核或已被隐藏' }, 404);
      if (post.status === 'published') await env.DB.prepare('UPDATE forum_posts SET views=views+1 WHERE id=?').bind(id).run();
      const likedRow = me ? await env.DB.prepare('SELECT post_id FROM forum_post_likes WHERE post_id=? AND user_id=?').bind(id, me.id).first() : null;
      const favRow = me ? await env.DB.prepare('SELECT post_id FROM forum_post_favs WHERE post_id=? AND user_id=?').bind(id, me.id).first() : null;
      const folRow = me ? await env.DB.prepare('SELECT post_id FROM forum_post_follows WHERE post_id=? AND user_id=?').bind(id, me.id).first() : null;
      const rbind = (isMod || !me) ? [id] : [id, me.id];
      const rwhere = isMod ? "r.status!='deleted'" : (me ? "(r.status='published' OR r.user_id=?)" : "r.status='published'");
      const repliesRows = await env.DB.prepare(
        'SELECT r.*, u.name AS author_name, ' + FORUM_AVATAR_SQL + ', u.role AS author_role, u.xp AS author_xp FROM forum_replies r JOIN users u ON u.id=r.user_id WHERE r.post_id=? AND ' +
        rwhere + ' ORDER BY r.created_at ASC LIMIT 300'
      ).bind(...rbind).all();
      const replies = (repliesRows.results || []).map((x) => ({
        id: x.id, content: x.content, media: parseMedia(x.media), status: x.status,
        created_at: x.created_at, author: forumAuthor(x),
        replyTo: x.reply_to_id ? {
          id: x.reply_to_id,
          name: x.reply_to_name || '',
          snippet: x.reply_to_snippet || '',
        } : null,
      }));
      return authJson({
        ok: true,
        post: {
          id: post.id, category: post.category, title: post.title, content: post.content, media: parseMedia(post.media),
          status: post.status, pinned: !!post.pinned, locked: !!post.locked, views: post.views,
          likes: Number(post.like_count || 0), liked: !!likedRow,
          fav: !!favRow, follow: !!folRow,
          edited: !!(post.updated_at && Number(post.updated_at) - Number(post.created_at) > 30000),
          updated_at: post.updated_at,
          created_at: post.created_at, author: forumAuthor(post),
        },
        replies,
      });
    }

    if (p === '/api/forum/me' && method === 'GET') {
      if (!me) return authJson({ ok: true, loggedIn: false, role: 'user', notices: [] });
      const role = forumRole(me);
      let pendingCount = 0, reportCount = 0;
      if (role !== 'user') {
        const c = await env.DB.prepare(
          "SELECT (SELECT COUNT(*) FROM forum_posts WHERE status='pending') + (SELECT COUNT(*) FROM forum_replies WHERE status='pending') + (SELECT COUNT(*) FROM users WHERE pending_name!='') + (SELECT COUNT(*) FROM users WHERE avatar_pending IS NOT NULL AND avatar_pending!='') AS pending, (SELECT COUNT(*) FROM forum_reports WHERE status='open') AS reports"
        ).first();
        pendingCount = Number((c && c.pending) || 0);
        reportCount = Number((c && c.reports) || 0);
      }
      // 每天打开软件 +1 丝线（论坛也会调 /me，和 /api/me 共用同一天的去重）
      if (await awardXp(env, me.id, 'open', 1)) me.xp = Number(me.xp || 0) + 1;
      return authJson({
        ok: true, loggedIn: true, user: publicUser(me), role,
        notices: await forumNotices(env, me.id), muted: isForumMuted(me), banned: isForumBanned(me),
        pendingCount, reportCount,
      });
    }

    if (p === '/api/forum/mine' && method === 'GET') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      const posts = await env.DB.prepare(
        "SELECT p.*, (SELECT COUNT(*) FROM forum_replies r WHERE r.post_id=p.id AND r.status='published') AS reply_count FROM forum_posts p WHERE p.user_id=? ORDER BY p.id DESC LIMIT 100"
      ).bind(me.id).all();
      const replies = await env.DB.prepare(
        'SELECT r.*, p.title AS post_title FROM forum_replies r LEFT JOIN forum_posts p ON p.id=r.post_id WHERE r.user_id=? ORDER BY r.id DESC LIMIT 100'
      ).bind(me.id).all();
      return authJson({
        ok: true,
        pendingName: me.pending_name || '', avatarPending: !!me.avatar_pending,
        posts: (posts.results || []).map((x) => ({
          id: x.id, category: x.category, title: x.title, content: String(x.content || '').slice(0, 120),
          media: parseMedia(x.media), status: x.status, created_at: x.created_at, reply_count: x.reply_count,
        })),
        replies: (replies.results || []).map((x) => ({
          id: x.id, postId: x.post_id, postTitle: x.post_title || '', content: String(x.content || '').slice(0, 120),
          media: parseMedia(x.media), status: x.status, created_at: x.created_at,
          replyToId: x.reply_to_id || 0, replyToName: x.reply_to_name || '',
        })),
      });
    }

    if (p === '/api/forum/post' && method === 'POST') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      if (isForumBanned(me)) return authJson({ error: '账号已被封禁，如有疑问请加 QQ 群 913371373 申诉' }, 403);
      const b = await readJsonBody(request) || {};
      const cat = FORUM_CATS.includes(b.category) ? b.category : 'chat';
      if (cat === 'announce' && forumRole(me) === 'user') return authJson({ error: '公告只有管理员能发' }, 403);
      if (isForumMuted(me) && cat !== 'appeal') return authJson({ error: '你已被禁言，暂时只能在「申诉」区发帖' }, 403);
      const title = String(b.title || '').trim().slice(0, 80);
      const content = String(b.content || '').trim().slice(0, 5000);
      if (!title) return authJson({ error: '标题不能为空' }, 400);
      const media = parseMedia(b.media);
      if (!content && !media.length) return authJson({ error: '写点内容或加图片/视频' }, 400);
      if (media.filter((m) => m.type === 'video').length > 1) return authJson({ error: '一个帖子最多 1 个视频' }, 400);
      // 带图片/视频的帖子不做机审（视频和图片不机审）；纯文字才走机审
      const mod = media.length ? { block: '', pending: false, flags: [] } : await forumModerate(env, title + '\n' + content);
      if (mod.block) {
        await notifyUser(env, me.id, 'audit', '帖子未通过机审', mod.block, '', 0);
        return authJson({ error: mod.block }, 400);
      }
      const now = Date.now();
      const last = await env.DB.prepare('SELECT id,created_at,title,content FROM forum_posts WHERE user_id=? ORDER BY id DESC LIMIT 1').bind(me.id).first();
      if (last && now - Number(last.created_at) < 15000) return authJson({ error: '发得太快了，稍等十几秒' }, 429);
      if (last && last.title === title && last.content === content && now - Number(last.created_at) < 600000) return authJson({ error: '不要重复发一样的内容' }, 400);
      // 机审通过直接发布（其他审核人员不用再审）；只有机审标记转人工、申诉帖始终待审
      const status = (cat === 'appeal' || mod.pending) ? 'pending' : 'published';
      const modFlags = mod.flags.join('；');
      const r = await env.DB.prepare('INSERT INTO forum_posts (user_id, category, title, content, media, status, mod_flags, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(me.id, cat, title, content, JSON.stringify(media), status, modFlags, now, now).run();
      const msg = status === 'published' ? '已发布' : (modFlags ? '机审标记：' + modFlags + '，已转人工审核' : '已提交，等待管理员审核');
      // 发帖 +5 丝线（每天一次）
      const gainedXp = (await awardXp(env, me.id, 'post', 5)) ? 5 : 0;
      if (gainedXp) me.xp = Number(me.xp || 0) + gainedXp;
      if (status === 'pending') {
        await notifyMods(env, 'review', '有新的待审核帖子', (me.name || ('用户 #' + me.id)) + '：' + shortText(title, 60), 'admin', me.id);
      }
      return authJson({ ok: true, id: r.meta && r.meta.last_row_id, status, modFlags, message: msg, xpGained: gainedXp, xp: Number(me.xp || 0) });
    }

    if (p === '/api/forum/reply' && method === 'POST') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      if (isForumBanned(me)) return authJson({ error: '账号已被封禁，如有疑问请加 QQ 群 913371373 申诉' }, 403);
      if (isForumMuted(me)) return authJson({ error: '你已被禁言，暂时不能回帖' }, 403);
      const b = await readJsonBody(request) || {};
      const postId = parseInt(b.postId || 0, 10) || 0;
      const post = await env.DB.prepare('SELECT * FROM forum_posts WHERE id=?').bind(postId).first();
      if (!post || post.status !== 'published') return authJson({ error: '帖子不存在或还没通过审核' }, 404);
      if (post.locked) return authJson({ error: '这个帖子已锁定，不能回帖' }, 403);
      const content = String(b.content || '').trim().slice(0, 3000);
      const media = parseMedia(b.media);
      if (!content && !media.length) return authJson({ error: '写点内容再回帖' }, 400);
      if (media.filter((m) => m.type === 'video').length > 1) return authJson({ error: '一个回复最多 1 个视频' }, 400);
      // 回复某一条回复（楼中楼）：记录被回复的回复 id + 当时昵称/内容摘录
      const replyToId = parseInt(b.replyTo || 0, 10) || 0;
      let replyToName = '', replyToSnippet = '', replyToUserId = 0;
      if (replyToId) {
        const tr = await env.DB.prepare(
          'SELECT r.id, r.post_id, r.content, r.status, r.user_id, u.name AS author_name FROM forum_replies r JOIN users u ON u.id=r.user_id WHERE r.id=?'
        ).bind(replyToId).first();
        if (!tr || tr.post_id !== postId || tr.status === 'deleted') return authJson({ error: '要回复的那条回复不存在或已删除' }, 404);
        replyToName = tr.author_name || ('用户 #' + tr.user_id);
        replyToSnippet = String(tr.content || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        replyToUserId = tr.user_id;
      }
      // 带图片/视频的回复不做机审；纯文字才走机审
      const mod = media.length ? { block: '', pending: false, flags: [] } : await forumModerate(env, content);
      if (mod.block) {
        await notifyUser(env, me.id, 'audit', '回复未通过机审', mod.block, '', 0);
        return authJson({ error: mod.block }, 400);
      }
      const now = Date.now();
      const last = await env.DB.prepare('SELECT created_at,content FROM forum_replies WHERE user_id=? ORDER BY id DESC LIMIT 1').bind(me.id).first();
      if (last && now - Number(last.created_at) < 8000) return authJson({ error: '回帖太快了，稍等几秒' }, 429);
      if (last && last.content === content && now - Number(last.created_at) < 300000) return authJson({ error: '不要重复回一样的内容' }, 400);
      // 机审通过直接发布；只有机审标记转人工
      const status = mod.pending ? 'pending' : 'published';
      const modFlags = mod.flags.join('；');
      const r = await env.DB.prepare('INSERT INTO forum_replies (post_id, user_id, content, media, status, mod_flags, created_at, reply_to_id, reply_to_name, reply_to_snippet) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(postId, me.id, content, JSON.stringify(media), status, modFlags, now, replyToId, replyToName, replyToSnippet).run();
      const msg = status === 'published' ? '已回复' : (modFlags ? '机审标记：' + modFlags + '，已转人工审核' : '已提交，等待管理员审核');
      // 回复 +3 丝线（每天一次）
      const gainedXp = (await awardXp(env, me.id, 'reply', 3)) ? 3 : 0;
      if (gainedXp) me.xp = Number(me.xp || 0) + gainedXp;
      const actorLabel = me.name || ('用户 #' + me.id);
      const excerpt = content ? shortText(content, 80) : '[图片/视频]';
      if (status === 'published') {
        // 帖子回复/回复的回复提醒（同一个人只发一条）
        const recips = {};
        if (post.user_id && post.user_id !== me.id) recips[post.user_id] = '有人回复了你的帖子';
        if (replyToUserId && replyToUserId !== me.id) recips[replyToUserId] = '有人回复了你的回复';
        for (const rid of Object.keys(recips)) {
          await notifyUser(env, rid, 'reply', recips[rid], actorLabel + '：' + excerpt, 'forum:' + postId, me.id);
        }
      } else if (status === 'pending') {
        await notifyMods(env, 'review', '有新的待审核回复', actorLabel + '：' + excerpt, 'admin', me.id);
      }
      return authJson({ ok: true, id: r.meta && r.meta.last_row_id, status, modFlags, message: msg, xpGained: gainedXp, xp: Number(me.xp || 0) });
    }

    if (p === '/api/forum/delete' && method === 'POST') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      const b = await readJsonBody(request) || {};
      const tt = b.targetType === 'reply' ? 'reply' : 'post';
      const id = parseInt(b.targetId || 0, 10) || 0;
      const table = tt === 'reply' ? 'forum_replies' : 'forum_posts';
      const row = await env.DB.prepare('SELECT * FROM ' + table + ' WHERE id=?').bind(id).first();
      if (!row) return authJson({ error: '内容不存在' }, 404);
      const mod = forumRole(me) !== 'user';
      if (row.user_id !== me.id && !mod) return authJson({ error: '只能删自己的内容' }, 403);
      await env.DB.prepare('UPDATE ' + table + " SET status='deleted' WHERE id=?").bind(id).run();
      await env.DB.prepare("UPDATE forum_reports SET status='resolved' WHERE target_type=? AND target_id=? AND status='open'").bind(tt, id).run();
      if (mod) await forumLog(env, me.id, 'delete', tt, id, '删帖/回复');
      return authJson({ ok: true, message: '已删除' });
    }

    if (p === '/api/forum/report' && method === 'POST') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      if (isForumBanned(me)) return authJson({ error: '账号已被封禁，如有疑问请加 QQ 群 913371373 申诉' }, 403);
      const b = await readJsonBody(request) || {};
      const tt = b.targetType === 'reply' ? 'reply' : 'post';
      const id = parseInt(b.targetId || 0, 10) || 0;
      const table = tt === 'reply' ? 'forum_replies' : 'forum_posts';
      const row = await env.DB.prepare('SELECT * FROM ' + table + ' WHERE id=?').bind(id).first();
      if (!row || row.status === 'deleted') return authJson({ error: '内容不存在' }, 404);
      if (row.user_id === me.id) return authJson({ error: '不能举报自己的内容' }, 400);
      const reason = String(b.reason || '其他').slice(0, 80);
      await env.DB.prepare('INSERT OR IGNORE INTO forum_reports (target_type,target_id,reporter_id,reason,status,created_at) VALUES (?,?,?,?,?,?)')
        .bind(tt, id, me.id, reason, 'open', Date.now()).run();
      const cnt = await env.DB.prepare("SELECT COUNT(*) AS n FROM forum_reports WHERE target_type=? AND target_id=? AND status='open'").bind(tt, id).first();
      const n = Number((cnt && cnt.n) || 0);
      let hidden = false;
      if (n >= FORUM_REPORT_THRESHOLD && row.status === 'published') {
        await env.DB.prepare('UPDATE ' + table + " SET status='hidden' WHERE id=?").bind(id).run();
        hidden = true;
        await forumLog(env, 0, 'auto_hide', tt, id, '举报达到 ' + n + ' 条，自动隐藏待人工审核');
        const pid = tt === 'reply' ? row.post_id : id;
        await notifyUser(env, row.user_id, 'audit', '你的' + (tt === 'reply' ? '回复' : '帖子') + '因被举报已暂时隐藏', '等待管理员审核，没问题会恢复显示', 'forum:' + pid, me.id);
        await notifyMods(env, 'review', '有内容被举报自动隐藏', (tt === 'reply' ? '回复 #' + id : '帖子 #' + id) + ' 被 ' + n + ' 个用户举报，已自动隐藏待审核', 'admin', me.id);
      }
      return authJson({ ok: true, reports: n, hidden, threshold: FORUM_REPORT_THRESHOLD, message: hidden ? '已收到举报，内容已暂时隐藏等待审核' : '已收到举报' });
    }

    if (p === '/api/forum/upload' && method === 'POST') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      if (isForumBanned(me)) return authJson({ error: '账号已被封禁，如有疑问请加 QQ 群 913371373 申诉' }, 403);
      if (isForumMuted(me)) return authJson({ error: '你已被禁言，暂时不能上传' }, 403);
      const form = await request.formData().catch(() => null);
      const file = form && form.get('file');
      if (!file || typeof file === 'string') return authJson({ error: '没收到文件' }, 400);
      const up = await forumUploadFile(env, file, me.id);
      if (up.error) return authJson({ error: up.error }, 400);
      return authJson(up);
    }

    if (p === '/api/forum/admin/queue' && method === 'GET') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      if (forumRole(me) === 'user') return authJson({ error: '没有权限' }, 403);
      const pendingPosts = await env.DB.prepare(
        "SELECT p.*, u.name AS author_name, " + FORUM_AVATAR_SQL + ", u.role AS author_role, u.xp AS author_xp FROM forum_posts p JOIN users u ON u.id=p.user_id WHERE p.status='pending' ORDER BY p.id DESC LIMIT 50"
      ).all();
      const pendingReplies = await env.DB.prepare(
        "SELECT r.*, u.name AS author_name, " + FORUM_AVATAR_SQL + ", u.role AS author_role, u.xp AS author_xp FROM forum_replies r JOIN users u ON u.id=r.user_id WHERE r.status='pending' ORDER BY r.id DESC LIMIT 50"
      ).all();
      const pendingNames = await env.DB.prepare(
        "SELECT id,account,name,pending_name FROM users WHERE pending_name!='' ORDER BY id ASC LIMIT 100"
      ).all();
      const pendingAvatars = await env.DB.prepare(
        "SELECT id,account,name," +
        " CASE WHEN avatar IS NOT NULL AND avatar!='' THEN '/api/forum/avatar?id='||id||'&v='||length(avatar)||'-'||hex(substr(avatar,-8)) ELSE '' END AS avatar_url," +
        " CASE WHEN avatar_pending IS NOT NULL AND avatar_pending!='' THEN '/api/forum/avatar?id='||id||'&pending=1&v='||length(avatar_pending)||'-'||hex(substr(avatar_pending,-8)) ELSE '' END AS pending_avatar_url" +
        " FROM users WHERE avatar_pending IS NOT NULL AND avatar_pending!='' ORDER BY id ASC LIMIT 50"
      ).all();
      const repRows = await env.DB.prepare(
        "SELECT target_type, target_id, COUNT(*) AS n, GROUP_CONCAT(DISTINCT reason) AS reasons FROM forum_reports WHERE status='open' GROUP BY target_type, target_id ORDER BY n DESC LIMIT 50"
      ).all();
      const reported = [];
      for (const rp of (repRows.results || [])) {
        const table = rp.target_type === 'reply' ? 'forum_replies' : 'forum_posts';
        const row = await env.DB.prepare('SELECT t.*, u.name AS author_name, ' + FORUM_AVATAR_SQL + ', u.role AS author_role, u.xp AS author_xp FROM ' + table + ' t JOIN users u ON u.id=t.user_id WHERE t.id=?').bind(rp.target_id).first();
        if (!row) continue;
        reported.push({
          targetType: rp.target_type, targetId: rp.target_id, reports: Number(rp.n), reasons: rp.reasons || '',
          row: {
            id: row.id, postId: row.post_id || 0, title: row.title || '', content: row.content || '',
            media: parseMedia(row.media), status: row.status, category: row.category || '',
            modFlags: row.mod_flags || '', created_at: row.created_at, author: forumAuthor(row),
            replyToId: row.reply_to_id || 0, replyToName: row.reply_to_name || '',
          },
        });
      }
      return authJson({
        ok: true,
        pendingPosts: (pendingPosts.results || []).map((x) => ({
          id: x.id, category: x.category, title: x.title, content: x.content, media: parseMedia(x.media),
          status: x.status, modFlags: x.mod_flags || '', created_at: x.created_at, author: forumAuthor(x),
        })),
        pendingReplies: (pendingReplies.results || []).map((x) => ({
          id: x.id, postId: x.post_id, content: x.content, media: parseMedia(x.media),
          status: x.status, modFlags: x.mod_flags || '', created_at: x.created_at, author: forumAuthor(x),
          replyToId: x.reply_to_id || 0, replyToName: x.reply_to_name || '',
        })),
        pendingNames: (pendingNames.results || []).map((x) => ({ id: x.id, account: x.account, name: x.name || '', pendingName: x.pending_name || '' })),
        pendingAvatars: (pendingAvatars.results || []).map((x) => ({ id: x.id, account: x.account, name: x.name || '', avatar: publicAvatarUrl(x.avatar_url), pendingAvatar: publicAvatarUrl(x.pending_avatar_url) })),
        reported,
      });
    }

    if (p === '/api/forum/admin/action' && method === 'POST') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      if (forumRole(me) === 'user') return authJson({ error: '没有权限' }, 403);
      const b = await readJsonBody(request) || {};
      const tt = ['post', 'reply', 'name', 'avatar'].includes(b.targetType) ? b.targetType : 'post';
      const id = parseInt(b.targetId || 0, 10) || 0;
      const action = String(b.action || '');
      if (tt === 'name' || tt === 'avatar') {
        const target = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();
        if (!target) return authJson({ error: '用户不存在' }, 404);
        let msg = '';
        if (action === 'approve') {
          if (tt === 'name') {
            await env.DB.prepare('UPDATE users SET name=pending_name, pending_name=\'\' WHERE id=?').bind(id).run();
            msg = '昵称已通过审核';
          } else {
            await env.DB.prepare('UPDATE users SET avatar=avatar_pending, avatar_pending=NULL WHERE id=?').bind(id).run();
            msg = '头像已通过审核';
          }
        } else if (action === 'hide' || action === 'delete' || action === 'reject') {
          if (tt === 'name') await env.DB.prepare("UPDATE users SET pending_name='' WHERE id=?").bind(id).run();
          else await env.DB.prepare('UPDATE users SET avatar_pending=NULL WHERE id=?').bind(id).run();
          msg = tt === 'name' ? '昵称审核已驳回' : '头像审核已驳回';
        } else return authJson({ error: '未知操作' }, 400);
        await forumLog(env, me.id, action, tt, id, msg);
        await forumLog(env, 0, 'notice', 'user', target.id, msg);
        const auditTitle = (tt === 'name' ? '昵称' : '头像') + (action === 'approve' ? '已通过审核' : '审核未通过');
        await notifyUser(env, target.id, 'audit', auditTitle,
          action === 'approve' ? '你的' + (tt === 'name' ? '昵称' : '头像') + '已经通过审核，现在生效了' : '你的' + (tt === 'name' ? '昵称申请' : '头像申请') + '被驳回，可以重新提交',
          'me', me.id);
        return authJson({ ok: true, message: msg });
      }
      const table = tt === 'reply' ? 'forum_replies' : 'forum_posts';
      const row = await env.DB.prepare('SELECT * FROM ' + table + ' WHERE id=?').bind(id).first();
      if (!row) return authJson({ error: '内容不存在' }, 404);
      if (action === 'approve' || action === 'restore') await env.DB.prepare('UPDATE ' + table + " SET status='published' WHERE id=?").bind(id).run();
      else if (action === 'hide') await env.DB.prepare('UPDATE ' + table + " SET status='hidden' WHERE id=?").bind(id).run();
      else if (action === 'delete') await env.DB.prepare('UPDATE ' + table + " SET status='deleted' WHERE id=?").bind(id).run();
      else if ((action === 'lock' || action === 'unlock') && tt === 'post') await env.DB.prepare('UPDATE forum_posts SET locked=? WHERE id=?').bind(action === 'lock' ? 1 : 0, id).run();
      else if ((action === 'pin' || action === 'unpin') && tt === 'post') await env.DB.prepare('UPDATE forum_posts SET pinned=? WHERE id=?').bind(action === 'pin' ? 1 : 0, id).run();
      else return authJson({ error: '未知操作' }, 400);
      if (['approve', 'hide', 'delete', 'restore'].includes(action)) {
        await env.DB.prepare("UPDATE forum_reports SET status='resolved' WHERE target_type=? AND target_id=? AND status='open'").bind(tt, id).run();
      }
      if (['approve', 'restore', 'hide', 'delete'].includes(action)) {
        const isPost = tt === 'post';
        const label = isPost ? '帖子' : '回复';
        const title = (action === 'approve' || action === 'restore') ? '你的' + label + '已通过审核' : (action === 'hide' ? '你的' + label + '被隐藏' : '你的' + label + '被删除');
        const body = isPost ? shortText(row.title, 60) : (shortText(row.content, 60) || '[图片/视频]');
        const pid = isPost ? id : row.post_id;
        await notifyUser(env, row.user_id, 'audit', title, body, 'forum:' + pid, me.id);
        if ((action === 'approve' || action === 'restore') && tt === 'reply') {
          // 回复通过审核后，提醒帖子作者/被回复的人
          const postRow = await env.DB.prepare('SELECT user_id FROM forum_posts WHERE id=?').bind(row.post_id).first();
          const recips = {};
          if (postRow && postRow.user_id && postRow.user_id !== row.user_id) recips[postRow.user_id] = '有人回复了你的帖子';
          if (row.reply_to_id) {
            const tr = await env.DB.prepare('SELECT user_id FROM forum_replies WHERE id=?').bind(row.reply_to_id).first();
            if (tr && tr.user_id && tr.user_id !== row.user_id) recips[tr.user_id] = '有人回复了你的回复';
          }
          for (const rid of Object.keys(recips)) {
            await notifyUser(env, rid, 'reply', recips[rid], shortText(row.content, 60) || '[图片/视频]', 'forum:' + row.post_id, row.user_id);
          }
        }
      }
      await forumLog(env, me.id, action, tt, id, String(b.reason || '').slice(0, 200));
      return authJson({ ok: true, message: '已处理' });
    }

    if (p === '/api/forum/admin/user' && method === 'POST') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      const myRole = forumRole(me);
      if (myRole === 'user') return authJson({ error: '没有权限' }, 403);
      const b = await readJsonBody(request) || {};
      const action = String(b.action || '');
      const targetAccount = String(b.account || '').trim();
      let target = null;
      if (targetAccount) target = await env.DB.prepare('SELECT * FROM users WHERE account=?').bind(targetAccount).first();
      else if (b.serial) target = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(parseInt(b.serial, 10) || 0).first();
      if (!target) return authJson({ error: '找不到这个用户（填对方账号）' }, 404);
      if (target.id === me.id) return authJson({ error: '不能对自己操作' }, 400);
      const targetRole = forumRole(target);
      if (targetRole === 'owner') return authJson({ error: '不能操作超级管理员' }, 403);
      if (myRole !== 'owner' && targetRole === 'mod') return authJson({ error: '版主不能处理其他版主' }, 403);
      const now = Date.now();
      const detail = String(b.reason || '').slice(0, 200);
      if (action === 'warn') {
        await env.DB.prepare('UPDATE users SET warn_count=warn_count+1 WHERE id=?').bind(target.id).run();
        await forumLog(env, me.id, 'warn', 'user', target.id, '警告：' + detail);
        return authJson({ ok: true, message: '已警告并记录' });
      }
      if (action === 'mute' || action === 'ban') {
        const days = Math.max(0, parseInt(b.days || '0', 10) || 0);
        const ms = days > 0 ? days * 86400000 : 100 * 365 * 86400000;
        const until = now + ms;
        if (action === 'mute') {
          await env.DB.prepare('UPDATE users SET muted_until=? WHERE id=?').bind(until, target.id).run();
          await forumLog(env, me.id, 'mute', 'user', target.id, (days > 0 ? days + ' 天' : '永久') + '：' + detail);
          return authJson({ ok: true, message: '已禁言，到 ' + new Date(until).toLocaleString() });
        }
        // 封禁只限制论坛发帖/回帖等，不删除 session（不把已登录的人踢出账号）
        await env.DB.prepare('UPDATE users SET banned_until=? WHERE id=?').bind(until, target.id).run();
        await forumLog(env, me.id, 'ban', 'user', target.id, (days > 0 ? days + ' 天' : '永久') + '：' + detail);
        await notifyUser(env, target.id, 'audit', '账号已被封禁', '封禁期间仍可登录和使用 App，但不能在论坛发帖/回帖/上传；' + (detail || '如有疑问请到申诉区'), 'me', me.id);
        return authJson({ ok: true, message: '已封禁（不会踢出账号）' });
      }
      if (action === 'unmute') {
        await env.DB.prepare('UPDATE users SET muted_until=0 WHERE id=?').bind(target.id).run();
        await forumLog(env, me.id, 'unmute', 'user', target.id, detail);
        return authJson({ ok: true, message: '已解除禁言' });
      }
      if (action === 'unban') {
        await env.DB.prepare('UPDATE users SET banned_until=0 WHERE id=?').bind(target.id).run();
        await forumLog(env, me.id, 'unban', 'user', target.id, detail);
        return authJson({ ok: true, message: '已解除封禁' });
      }
      if (action === 'role') {
        if (myRole !== 'owner') return authJson({ error: '只有超级管理员能任免版主' }, 403);
        const role = b.role === 'mod' ? 'mod' : 'user';
        await env.DB.prepare('UPDATE users SET role=? WHERE id=?').bind(role, target.id).run();
        await forumLog(env, me.id, 'setrole', 'user', target.id, (role === 'mod' ? '设为版主' : '取消版主') + (detail ? '：' + detail : ''));
        return authJson({ ok: true, message: role === 'mod' ? '已设为版主' : '已取消版主' });
      }
      return authJson({ error: '未知操作' }, 400);
    }

    if (p === '/api/forum/admin/words' && (method === 'GET' || method === 'POST')) {
      if (!me) return authJson({ error: '请先登录' }, 401);
      if (forumRole(me) === 'user') return authJson({ error: '没有权限' }, 403);
      if (method === 'POST') {
        const b = await readJsonBody(request) || {};
        const action = String(b.action || '');
        if (action === 'add') {
          const word = String(b.word || '').trim().slice(0, 20);
          if (!word) return authJson({ error: '敏感词不能为空' }, 400);
          const kind = b.kind === 'block' ? 'block' : 'review';
          await env.DB.prepare('INSERT OR IGNORE INTO forum_words (word, kind, created_at) VALUES (?,?,?)').bind(word, kind, Date.now()).run();
          await forumLog(env, me.id, 'word_add', 'word', 0, kind + '：' + word);
        } else if (action === 'delete') {
          const id = parseInt(b.id || 0, 10) || 0;
          await env.DB.prepare('DELETE FROM forum_words WHERE id=?').bind(id).run();
          await forumLog(env, me.id, 'word_del', 'word', id, '');
        } else return authJson({ error: '未知操作' }, 400);
      }
      const rows = await env.DB.prepare('SELECT id, word, kind, created_at FROM forum_words ORDER BY id DESC LIMIT 200').all();
      return authJson({ ok: true, items: rows.results || [] });
    }

    if (p === '/api/forum/admin/logs' && method === 'GET') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      if (forumRole(me) === 'user') return authJson({ error: '没有权限' }, 403);
      const rows = await env.DB.prepare(
        'SELECT l.*, u.name AS actor_name, u.id AS actor_serial FROM forum_logs l LEFT JOIN users u ON u.id=l.actor_id ORDER BY l.id DESC LIMIT 100'
      ).all();
      return authJson({
        ok: true,
        items: (rows.results || []).map((x) => ({
          id: x.id, action: x.action, targetType: x.target_type, targetId: x.target_id,
          detail: x.detail, created_at: x.created_at, actor: x.actor_name || ('#' + (x.actor_serial || 0)),
        })),
      });
    }
  } catch (e) {
    return authJson({ error: '服务器出错：' + (e && e.message || e) }, 500);
  }
  return authJson({ error: '接口不存在' }, 404);
}

// ================= 通知（/api/notifications） =================
async function handleNotifications(request, env, p) {
  if (p.indexOf('/api/notifications') !== 0) return null;
  if (!env.DB) return authJson({ error: '数据库还没绑定' }, 503);
  const method = request.method.toUpperCase();
  try {
    const me = await authUser(request, env);
    if (!me) return authJson({ error: '请先登录' }, 401);
    if (p === '/api/notifications' && method === 'GET') {
      const vu = new URL(request.url);
      const after = parseInt(vu.searchParams.get('after') || '0', 10) || 0;
      const limit = Math.min(100, Math.max(1, parseInt(vu.searchParams.get('limit') || '50', 10) || 50));
      let rows;
      if (after > 0) {
        rows = await env.DB.prepare('SELECT * FROM notifications WHERE user_id=? AND id>? ORDER BY id ASC LIMIT ?')
          .bind(me.id, after, limit).all();
      } else {
        rows = await env.DB.prepare(
          'SELECT * FROM (SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT ?) ORDER BY id ASC'
        ).bind(me.id, limit).all();
      }
      const unread = await env.DB.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read_at=0').bind(me.id).first();
      const items = (rows.results || []).map((x) => ({
        id: x.id, type: x.type, title: x.title || '', body: x.body || '', link: x.link || '',
        at: x.created_at, read: !!x.read_at,
      }));
      return authJson({ ok: true, items, unread: Number((unread && unread.n) || 0), lastId: items.length ? items[items.length - 1].id : after });
    }
    if (p === '/api/notifications/read' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const now = Date.now();
      if (b.all) {
        await env.DB.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at=0').bind(now, me.id).run();
      } else if (Array.isArray(b.ids) && b.ids.length) {
        const ids = b.ids.map((x) => parseInt(x, 10) || 0).filter(Boolean).slice(0, 100);
        if (ids.length) {
          await env.DB.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at=0 AND id IN (' + ids.map(() => '?').join(',') + ')')
            .bind(now, me.id, ...ids).run();
        }
      } else if (b.id) {
        await env.DB.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND id=? AND read_at=0').bind(now, me.id, parseInt(b.id, 10) || 0).run();
      }
      return authJson({ ok: true });
    }
  } catch (e) {
    return authJson({ error: '服务器出错：' + String(e && e.message || e) }, 500);
  }
  return authJson({ error: '接口不存在' }, 404);
}

// ================= 好友 + 私聊（/api/friends/*） =================
function friendProfile(u) {
  const lv = xpLevelInfo(u.xp);
  return {
    serial: u.id, account: u.account, name: u.name || '', role: u.role || 'user',
    avatar: publicAvatarUrl(avatarPath(u.id, u.avatar_len, u.avatar_tail, false)),
    xp: lv.xp, level: lv.level, levelName: lv.levelName,
    nextLevel: lv.nextLevel, nextLevelName: lv.nextLevelName, nextXp: lv.nextXp, remainXp: lv.remainXp,
  };
}
async function friendsUnread(env, meId) {
  try {
    const r = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM friend_messages m WHERE m.to_id=? AND m.read_at=0 AND EXISTS (SELECT 1 FROM friend_requests fr WHERE fr.status='accepted' AND ((fr.from_id=m.from_id AND fr.to_id=m.to_id) OR (fr.from_id=m.to_id AND fr.to_id=m.from_id)))"
    ).bind(meId).first();
    return Number((r && r.n) || 0);
  } catch (e) { return 0; }
}
async function areFriends(env, a, b) {
  const row = await env.DB.prepare(
    "SELECT id FROM friend_requests WHERE status='accepted' AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?)) LIMIT 1"
  ).bind(a, b, b, a).first();
  return !!row;
}
async function handleFriends(request, env, p) {
  if (p.indexOf('/api/friends/') !== 0 && p !== '/api/friends') return null;
  if (!env.DB) return authJson({ error: '数据库还没绑定' }, 503);
  const method = request.method.toUpperCase();
  try {
    const me = await authUser(request, env);
    if (!me) return authJson({ error: '请先登录' }, 401);
    const PROFILE_COLS = 'u.id,u.account,u.name,u.role,u.xp,u.last_login_at, length(u.avatar) AS avatar_len, hex(substr(u.avatar,-8)) AS avatar_tail';

    if (p === '/api/friends' && method === 'GET') {
      const rows = await env.DB.prepare(
        'SELECT ' + PROFILE_COLS + ', fr.updated_at AS since' +
        ' FROM friend_requests fr JOIN users u ON u.id = CASE WHEN fr.from_id=? THEN fr.to_id ELSE fr.from_id END' +
        " WHERE fr.status='accepted' AND (fr.from_id=? OR fr.to_id=?) ORDER BY fr.updated_at DESC"
      ).bind(me.id, me.id, me.id).all();
      const incoming = await env.DB.prepare(
        'SELECT ' + PROFILE_COLS + ', fr.id AS req_id, fr.created_at AS req_at' +
        ' FROM friend_requests fr JOIN users u ON u.id=fr.from_id' +
        " WHERE fr.to_id=? AND fr.status='pending' ORDER BY fr.created_at DESC LIMIT 50"
      ).bind(me.id).all();
      const outgoing = await env.DB.prepare(
        'SELECT ' + PROFILE_COLS + ', fr.id AS req_id, fr.created_at AS req_at' +
        ' FROM friend_requests fr JOIN users u ON u.id=fr.to_id' +
        " WHERE fr.from_id=? AND fr.status='pending' ORDER BY fr.created_at DESC LIMIT 50"
      ).bind(me.id).all();
      const unreadRows = await env.DB.prepare(
        'SELECT from_id, COUNT(*) AS n FROM friend_messages WHERE to_id=? AND read_at=0 GROUP BY from_id'
      ).bind(me.id).all();
      const unreadBy = {};
      for (const r of unreadRows.results || []) unreadBy[r.from_id] = Number(r.n) || 0;
      const metaRows = await env.DB.prepare('SELECT friend_id, remark, grp, blocked FROM friend_meta WHERE user_id=?').bind(me.id).all();
      const metaBy = {};
      for (const r of (metaRows.results || [])) metaBy[r.friend_id] = r;
      return authJson({
        ok: true,
        friends: (rows.results || []).map((x) => Object.assign(friendProfile(x), { since: x.since, unread: unreadBy[x.id] || 0,
          remark: (metaBy[x.id] && metaBy[x.id].remark) || '', grp: (metaBy[x.id] && metaBy[x.id].grp) || '', blocked: !!(metaBy[x.id] && metaBy[x.id].blocked) })),
        incoming: (incoming.results || []).map((x) => Object.assign(friendProfile(x), { requestId: x.req_id, at: x.req_at })),
        outgoing: (outgoing.results || []).map((x) => Object.assign(friendProfile(x), { requestId: x.req_id, at: x.req_at })),
        unread: await friendsUnread(env, me.id),
      });
    }

    if (p === '/api/friends/search' && method === 'GET') {
      const vu = new URL(request.url);
      const serial = parseInt(vu.searchParams.get('serial') || '0', 10) || 0;
      if (!serial) return authJson({ error: '填对方编号（数字）' }, 400);
      if (serial === me.id) return authJson({ error: '不能加自己为好友' }, 400);
      const u = await env.DB.prepare('SELECT ' + PROFILE_COLS + ' FROM users u WHERE u.id=?').bind(serial).first();
      if (!u) return authJson({ error: '没有这个编号的用户' }, 404);
      const fr = await env.DB.prepare(
        'SELECT status,from_id FROM friend_requests WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) LIMIT 1'
      ).bind(me.id, serial, serial, me.id).first();
      let status = 'none';
      if (fr && fr.status === 'accepted') status = 'friend';
      else if (fr && fr.status === 'pending') status = fr.from_id === me.id ? 'outgoing' : 'incoming';
      return authJson({ ok: true, user: friendProfile(u), status });
    }

    if (p === '/api/friends/request' && method === 'POST') {
      const b = await readJsonBody(request);
      if (!b) return authJson({ error: '请求格式不对' }, 400);
      const serial = parseInt(b.serial || 0, 10) || 0;
      if (!serial) return authJson({ error: '填对方编号（数字）' }, 400);
      if (serial === me.id) return authJson({ error: '不能加自己为好友' }, 400);
      const target = await env.DB.prepare('SELECT id,name FROM users WHERE id=?').bind(serial).first();
      if (!target) return authJson({ error: '没有这个编号的用户' }, 404);
      const ex = await env.DB.prepare(
        'SELECT * FROM friend_requests WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) LIMIT 1'
      ).bind(me.id, serial, serial, me.id).first();
      if (ex && ex.status === 'accepted') return authJson({ ok: true, status: 'accepted', message: '你们已经是好友了' });
      if (ex && ex.from_id === me.id && ex.status === 'pending') return authJson({ ok: true, status: 'pending', message: '已经申请过了，等对方同意' });
      if (ex && ex.to_id === me.id && ex.status === 'pending') {
        await env.DB.prepare("UPDATE friend_requests SET status='accepted', updated_at=? WHERE id=?").bind(Date.now(), ex.id).run();
        await notifyUser(env, serial, 'friend_req', '好友申请已通过', (me.name || ('用户 #' + me.id)) + ' 也向你申请过，你们已成为好友', 'friends:' + me.id, me.id);
        return authJson({ ok: true, status: 'accepted', message: '对方也向你发过申请，已自动成为好友' });
      }
      // 清除旧记录（被拒/取消），避免唯一约束冲突
      await env.DB.prepare('DELETE FROM friend_requests WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)')
        .bind(me.id, serial, serial, me.id).run();
      const now = Date.now();
      await env.DB.prepare("INSERT INTO friend_requests (from_id,to_id,status,created_at,updated_at) VALUES (?,?,'pending',?,?)")
        .bind(me.id, serial, now, now).run();
      await notifyUser(env, serial, 'friend_req', (me.name || ('用户 #' + me.id)) + ' 请求加你好友', '点开查看并处理好友申请', 'friends:' + me.id, me.id);
      return authJson({ ok: true, status: 'pending', message: '好友申请已发出，等对方同意' });
    }

    if (p === '/api/friends/accept' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const reqId = parseInt(b.id || 0, 10) || 0;
      const serial = parseInt(b.serial || 0, 10) || 0;
      let req = null;
      if (reqId) req = await env.DB.prepare("SELECT * FROM friend_requests WHERE id=? AND to_id=? AND status='pending'").bind(reqId, me.id).first();
      else if (serial) req = await env.DB.prepare("SELECT * FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'").bind(serial, me.id).first();
      if (!req) return authJson({ error: '没有这条好友申请' }, 404);
      await env.DB.prepare("UPDATE friend_requests SET status='accepted', updated_at=? WHERE id=?").bind(Date.now(), req.id).run();
      await notifyUser(env, req.from_id, 'friend_req', '好友申请已通过', (me.name || ('用户 #' + me.id)) + ' 同意了你的好友申请', 'friends:' + me.id, me.id);
      return authJson({ ok: true, message: '已同意好友申请' });
    }

    if (p === '/api/friends/reject' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const reqId = parseInt(b.id || 0, 10) || 0;
      const serial = parseInt(b.serial || 0, 10) || 0;
      let req = null;
      if (reqId) req = await env.DB.prepare("SELECT * FROM friend_requests WHERE id=? AND to_id=? AND status='pending'").bind(reqId, me.id).first();
      else if (serial) req = await env.DB.prepare("SELECT * FROM friend_requests WHERE from_id=? AND to_id=? AND status='pending'").bind(serial, me.id).first();
      if (!req) return authJson({ error: '没有这条好友申请' }, 404);
      await env.DB.prepare("UPDATE friend_requests SET status='rejected', updated_at=? WHERE id=?").bind(Date.now(), req.id).run();
      return authJson({ ok: true, message: '已拒绝' });
    }

    if (p === '/api/friends/remove' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const serial = parseInt(b.serial || 0, 10) || 0;
      if (!serial) return authJson({ error: '缺少对方编号' }, 400);
      await env.DB.prepare('DELETE FROM friend_requests WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)')
        .bind(me.id, serial, serial, me.id).run();
      return authJson({ ok: true, message: '已删除好友' });
    }

    if (p === '/api/friends/stickers' && method === 'GET') {
      const rows = await env.DB.prepare('SELECT id,url,created_at FROM chat_stickers WHERE user_id=? ORDER BY id DESC LIMIT 200').bind(me.id).all();
      return authJson({ ok: true, items: (rows.results || []).map((x) => ({ id: x.id, url: x.url, at: x.created_at })) });
    }
    if (p === '/api/friends/stickers' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const url = String(b.url || '');
      if (!FORUM_MEDIA_RE.test(url)) return authJson({ error: '只能收藏站内上传的图片/表情' }, 400);
      await env.DB.prepare('INSERT OR IGNORE INTO chat_stickers (user_id,url,created_at) VALUES (?,?,?)').bind(me.id, url, Date.now()).run();
      return authJson({ ok: true, message: '已收藏为表情' });
    }
    if (p === '/api/friends/stickers/remove' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const url = String(b.url || '');
      if (!url) return authJson({ error: '缺少表情地址' }, 400);
      await env.DB.prepare('DELETE FROM chat_stickers WHERE user_id=? AND url=?').bind(me.id, url).run();
      return authJson({ ok: true, message: '已取消收藏' });
    }

    if (p === '/api/friends/upload' && method === 'POST') {
      const form = await request.formData().catch(() => null);
      const file = form && form.get('file');
      if (!file || typeof file === 'string') return authJson({ error: '没收到文件' }, 400);
      const serial = parseInt((form.get('serial') || '0'), 10) || 0;
      if (serial && !(await areFriends(env, me.id, serial))) return authJson({ error: '你们还不是好友' }, 403);
      const up = await forumUploadFile(env, file, me.id, true);
      if (up.error) return authJson({ error: up.error }, 400);
      return authJson(up);
    }

    if (p === '/api/friends/recall' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const id = parseInt(b.id || 0, 10) || 0;
      if (!id) return authJson({ error: '缺少消息 id' }, 400);
      const row = await env.DB.prepare('SELECT * FROM friend_messages WHERE id=?').bind(id).first();
      if (!row) return authJson({ error: '消息不存在' }, 404);
      if (row.from_id !== me.id) return authJson({ error: '只能撤回自己发的消息' }, 403);
      await env.DB.prepare("UPDATE friend_messages SET recalled_at=?, content='', media='[]' WHERE id=?").bind(Date.now(), id).run();
      return authJson({ ok: true, message: '已撤回' });
    }

    if (p === '/api/friends/remark' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const serial = parseInt(b.serial || 0, 10) || 0;
      if (!serial) return authJson({ error: '缺少对方编号' }, 400);
      if (!(await areFriends(env, me.id, serial))) return authJson({ error: '你们还不是好友' }, 403);
      const old = await env.DB.prepare('SELECT * FROM friend_meta WHERE user_id=? AND friend_id=?').bind(me.id, serial).first() || {};
      const remark = b.remark == null ? (old.remark || '') : String(b.remark).replace(/\s+/g, ' ').trim().slice(0, 20);
      const grp = b.grp == null ? (old.grp || '') : String(b.grp).replace(/\s+/g, ' ').trim().slice(0, 20);
      const blocked = b.blocked == null ? (old.blocked ? 1 : 0) : (b.blocked ? 1 : 0);
      await env.DB.prepare('INSERT INTO friend_meta (user_id,friend_id,remark,grp,blocked,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(user_id,friend_id) DO UPDATE SET remark=excluded.remark, grp=excluded.grp, blocked=excluded.blocked, updated_at=excluded.updated_at')
        .bind(me.id, serial, remark, grp, blocked, Date.now()).run();
      return authJson({ ok: true, remark, grp, blocked: !!blocked, message: '已保存' });
    }

    if (p === '/api/friends/messages' && method === 'GET') {
      const vu = new URL(request.url);
      const withSerial = parseInt(vu.searchParams.get('with') || '0', 10) || 0;
      const after = parseInt(vu.searchParams.get('after') || '0', 10) || 0;
      const searchQ = String(vu.searchParams.get('q') || '').trim().slice(0, 100);
      if (!withSerial) return authJson({ error: '缺少对方编号' }, 400);
      if (!(await areFriends(env, me.id, withSerial))) return authJson({ error: '你们还不是好友' }, 403);
      let rows;
      if (searchQ) {
        rows = await env.DB.prepare(
          "SELECT * FROM friend_messages WHERE ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?)) AND content LIKE ? ORDER BY id DESC LIMIT 80"
        ).bind(me.id, withSerial, withSerial, me.id, '%' + searchQ + '%').all();
      } else if (after > 0) {
        rows = await env.DB.prepare(
          'SELECT * FROM friend_messages WHERE ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?)) AND id>? ORDER BY id ASC LIMIT 200'
        ).bind(me.id, withSerial, withSerial, me.id, after).all();
      } else {
        rows = await env.DB.prepare(
          'SELECT * FROM (SELECT * FROM friend_messages WHERE ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?)) ORDER BY id DESC LIMIT 100) ORDER BY id ASC'
        ).bind(me.id, withSerial, withSerial, me.id).all();
      }
      let firstUnread = 0;
      if (!searchQ) {
        try {
          const fu = await env.DB.prepare('SELECT MIN(id) AS id FROM friend_messages WHERE from_id=? AND to_id=? AND read_at=0').bind(withSerial, me.id).first();
          firstUnread = Number((fu && fu.id) || 0);
        } catch (e) {}
        await env.DB.prepare('UPDATE friend_messages SET read_at=? WHERE to_id=? AND from_id=? AND read_at=0')
          .bind(Date.now(), me.id, withSerial).run();
      }
      const other = await env.DB.prepare(
        'SELECT ' + PROFILE_COLS + ' FROM users u WHERE u.id=?'
      ).bind(withSerial).first();
      return authJson({
        ok: true,
        friend: other ? friendProfile(other) : null,
        firstUnread: firstUnread,
        messages: (rows.results || []).map((x) => ({
          id: x.id, from: x.from_id, mine: x.from_id === me.id,
          content: x.content || '', media: parseFriendMedia(x.media),
          at: x.created_at, read: !!x.read_at,
          recalled: !!x.recalled_at,
          replyToId: x.reply_to_id || 0, replyToName: x.reply_to_name || '', replyToSnippet: x.reply_to_snippet || '',
        })),
      });
    }

    if (p === '/api/friends/message' && method === 'POST') {
      const b = await readJsonBody(request);
      if (!b) return authJson({ error: '请求格式不对' }, 400);
      const serial = parseInt(b.serial || 0, 10) || 0;
      const content = String(b.content || '').trim().slice(0, 1000);
      const media = parseFriendMedia(b.media);
      if (!serial) return authJson({ error: '缺少对方编号' }, 400);
      if (!content && !media.length) return authJson({ error: '消息不能为空' }, 400);
      if (media.length > 9) return authJson({ error: '一次最多发 9 个附件' }, 400);
      if (!(await areFriends(env, me.id, serial))) return authJson({ error: '你们还不是好友' }, 403);
      const blockRows = await env.DB.prepare('SELECT user_id, blocked FROM friend_meta WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').bind(me.id, serial, serial, me.id).all();
      for (const br of (blockRows.results || [])) {
        if (br.blocked) return authJson({ error: Number(br.user_id) === me.id ? '你把对方拉黑了（在好友里取消拉黑才能发消息）' : '对方已拒收你的消息' }, 403);
      }
      let replyId = parseInt(b.replyToId || 0, 10) || 0, replyName = '', replySnip = '';
      if (replyId) {
        const rm = await env.DB.prepare('SELECT * FROM friend_messages WHERE id=? AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))').bind(replyId, me.id, serial, serial, me.id).first();
        if (!rm) replyId = 0;
        else {
          let nm = me.name || '我';
          if (rm.from_id !== me.id) {
            const ou = await env.DB.prepare('SELECT name FROM users WHERE id=?').bind(serial).first();
            nm = (ou && ou.name) || ('#' + serial);
          }
          replyName = nm;
          replySnip = shortText(String(rm.content || '').replace(/\s+/g, ' '), 60) || (rm.media && rm.media !== '[]' ? '[附件]' : '');
        }
      }
      // 带图片/视频/文件的私聊不做机审；纯文字才走机审
      if (!media.length) {
        const mod = await forumModerate(env, content);
        if (mod.block) return authJson({ error: mod.block }, 400);
      }
      const now = Date.now();
      const mediaJson = JSON.stringify(media);
      const r = await env.DB.prepare('INSERT INTO friend_messages (from_id,to_id,content,media,read_at,created_at,reply_to_id,reply_to_name,reply_to_snippet) VALUES (?,?,?,?,0,?,?,?,?)')
        .bind(me.id, serial, content, mediaJson, now, replyId, replyName, replySnip).run();
      let summary = '';
      if (content) summary = shortText(content, 80);
      else if (media.length) {
        const t0 = media[0];
        summary = t0.type === 'sticker' ? '[表情]' : (t0.type === 'image' ? '[图片]' : (t0.type === 'video' ? '[视频]' : ('[文件] ' + (t0.name || ''))));
        if (media.length > 1) summary += ' 等 ' + media.length + ' 个附件';
      }
      await notifyUser(env, serial, 'friend_msg', me.name || ('用户 #' + me.id), summary || '给你发来一条消息', 'friends:' + me.id, me.id);
      return authJson({
        ok: true,
        message: { id: r.meta && r.meta.last_row_id, from: me.id, mine: true, content, media, at: now, read: false, recalled: false, replyToId: replyId, replyToName: replyName, replyToSnippet: replySnip },
      });
    }
  } catch (e) {
    return authJson({ error: '服务器出错：' + String(e && e.message || e) }, 500);
  }
  return authJson({ error: '接口不存在' }, 404);
}

// ================= 好友群聊（/api/groups/*） =================
function groupProfileRow(row) {
  if (!row || !row.uid) return null;
  return friendProfile({
    id: row.uid, account: row.uaccount, name: row.uname, role: row.urole, xp: row.uxp,
    avatar_len: row.avatar_len, avatar_tail: row.avatar_tail,
  });
}
async function groupMember(env, groupId, userId) {
  return env.DB.prepare('SELECT * FROM chat_group_members WHERE group_id=? AND user_id=?').bind(groupId, userId).first();
}
async function handleGroups(request, env, p) {
  if (p.indexOf('/api/groups') !== 0) return null;
  if (!env.DB) return authJson({ error: '数据库还没绑好' }, 503);
  const method = request.method.toUpperCase();
  try {
    // 群头像图片：GET /api/groups/avatar?id=<群号>&v=<版本>（公开，<img> 直接加载）
    if (p === '/api/groups/avatar' && method === 'GET') {
      const vu = new URL(request.url);
      const gid = parseInt(vu.searchParams.get('id') || '0', 10) || 0;
      if (!gid) return new Response('not found', { status: 404, headers: CORS });
      const row = await env.DB.prepare('SELECT avatar FROM chat_groups WHERE id=?').bind(gid).first();
      const m = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(String((row && row.avatar) || ''));
      if (!m) return new Response('not found', { status: 404, headers: CORS });
      const bin = atob(m[2].replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Response(bytes, { status: 200, headers: { ...CORS, 'Content-Type': m[1], 'Cache-Control': 'public, max-age=31536000, immutable' } });
    }
    const me = await authUser(request, env);
    if (!me) return authJson({ error: '请先登录' }, 401);

    if (p === '/api/groups/avatar' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const groupId = parseInt(b.groupId || 0, 10) || 0;
      const data = String(b.data || '');
      if (!groupId) return authJson({ error: '缺少群号' }, 400);
      if (!/^data:image\/(png|jpeg|webp);base64,/.test(data)) return authJson({ error: '只支持 png / jpg / webp 图片' }, 400);
      if (data.length > 600000) return authJson({ error: '图片太大了（压到 300KB 以内）' }, 400);
      const g = await env.DB.prepare('SELECT id,owner_id FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      if (g.owner_id !== me.id) return authJson({ error: '只有群主能换群头像' }, 403);
      await env.DB.prepare('UPDATE chat_groups SET avatar=? WHERE id=?').bind(data, groupId).run();
      return authJson({ ok: true, message: '群头像已更新' });
    }

    if (p === '/api/groups' && method === 'GET') {
      const rows = await env.DB.prepare(
        'SELECT g.id, g.name, g.owner_id, g.created_at, g.notice, g.open_join, length(g.avatar) AS avlen, hex(substr(g.avatar,-8)) AS avtail, gm.last_read_id, gm.role AS myrole, gm.muted_until,' +
        ' (SELECT COUNT(*) FROM chat_group_members m2 WHERE m2.group_id=g.id) AS member_count,' +
        ' (SELECT COUNT(*) FROM chat_group_messages mm WHERE mm.group_id=g.id AND mm.id>gm.last_read_id AND mm.from_id!=gm.user_id) AS unread,' +
        ' (SELECT mm2.content FROM chat_group_messages mm2 WHERE mm2.group_id=g.id ORDER BY mm2.id DESC LIMIT 1) AS last_content,' +
        ' (SELECT mm3.media FROM chat_group_messages mm3 WHERE mm3.group_id=g.id ORDER BY mm3.id DESC LIMIT 1) AS last_media,' +
        ' (SELECT mm4.created_at FROM chat_group_messages mm4 WHERE mm4.group_id=g.id ORDER BY mm4.id DESC LIMIT 1) AS last_at' +
        ' FROM chat_group_members gm JOIN chat_groups g ON g.id=gm.group_id WHERE gm.user_id=? ORDER BY COALESCE(last_at, g.created_at) DESC LIMIT 100'
      ).bind(me.id).all();
      let total = 0;
      const groups = (rows.results || []).map((x) => {
        const un = Number(x.unread || 0);
        total += un;
        const lm = parseFriendMedia(x.last_media);
        let summary = x.last_content || '';
        if (!summary && lm.length) {
          const t0 = lm[0];
          summary = t0.type === 'sticker' ? '[表情]' : (t0.type === 'image' ? '[图片]' : (t0.type === 'video' ? '[视频]' : ('[文件] ' + (t0.name || ''))));
        }
        return {
          id: x.id, name: x.name, ownerId: x.owner_id, owner: x.owner_id === me.id,
          memberCount: Number(x.member_count || 0), unread: un, lastAt: x.last_at || x.created_at,
          lastSummary: shortText(summary, 60),
          notice: x.notice || '', openJoin: !!x.open_join, myRole: x.myrole || 'member',
          hasAvatar: Number(x.avlen || 0) > 0, avatarV: x.avtail || '',
          muted: Number(x.muted_until || 0) > Date.now(),
        };
      });
      return authJson({ ok: true, groups, unread: total });
    }

    if (p === '/api/groups/create' && method === 'POST') {
      const b = await readJsonBody(request);
      if (!b) return authJson({ error: '请求格式不对' }, 400);
      const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
      if (!name) return authJson({ error: '请填群名（1~30 字）' }, 400);
      const rawMembers = Array.isArray(b.members) ? b.members : [];
      const members = [];
      for (const x of rawMembers) {
        const s = parseInt(x || 0, 10) || 0;
        if (!s || s === me.id || members.includes(s)) continue;
        if (!(await areFriends(env, me.id, s))) return authJson({ error: '只能拉好友进群（编号 #' + s + ' 还不是好友）' }, 400);
        members.push(s);
        if (members.length >= 20) break;
      }
      const now = Date.now();
      const r = await env.DB.prepare('INSERT INTO chat_groups (name,owner_id,created_at) VALUES (?,?,?)').bind(name, me.id, now).run();
      const gid = r.meta && r.meta.last_row_id;
      await env.DB.prepare('INSERT INTO chat_group_members (group_id,user_id,joined_at,last_read_id) VALUES (?,?,?,0)').bind(gid, me.id, now).run();
      for (const s of members) {
        await env.DB.prepare('INSERT OR IGNORE INTO chat_group_members (group_id,user_id,joined_at,last_read_id) VALUES (?,?,?,0)').bind(gid, s, now).run();
        await notifyUser(env, s, 'group_invite', (me.name || ('用户 #' + me.id)) + ' 邀请你加入群聊', '群名：' + name, 'group:' + gid, me.id);
      }
      return authJson({ ok: true, id: gid, name, memberCount: members.length + 1, message: '群聊已创建' });
    }

    if (p === '/api/groups/invite' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const groupId = parseInt(b.groupId || 0, 10) || 0;
      const serial = parseInt(b.serial || 0, 10) || 0;
      if (!groupId || !serial) return authJson({ error: '缺少群或好友编号' }, 400);
      if (!(await groupMember(env, groupId, me.id))) return authJson({ error: '你不在这个群里' }, 403);
      if (!(await areFriends(env, me.id, serial))) return authJson({ error: '只能邀请你的好友' }, 403);
      const g = await env.DB.prepare('SELECT id,name FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      const ex = await groupMember(env, groupId, serial);
      if (ex) return authJson({ ok: true, message: '对方已经在群里了' });
      const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_group_members WHERE group_id=?').bind(groupId).first();
      if (Number(cnt && cnt.n || 0) >= 30) return authJson({ error: '群成员已满（最多 30 人）' }, 400);
      await env.DB.prepare('INSERT INTO chat_group_members (group_id,user_id,joined_at,last_read_id) VALUES (?,?,?,0)').bind(groupId, serial, Date.now()).run();
      await notifyUser(env, serial, 'group_invite', (me.name || ('用户 #' + me.id)) + ' 邀请你加入群聊', '群名：' + g.name, 'group:' + groupId, me.id);
      return authJson({ ok: true, message: '已邀请进群' });
    }

    if (p === '/api/groups/leave' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const groupId = parseInt(b.groupId || 0, 10) || 0;
      if (!groupId) return authJson({ error: '缺少群号' }, 400);
      const g = await env.DB.prepare('SELECT id,owner_id FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      if (!(await groupMember(env, groupId, me.id))) return authJson({ error: '你不在这个群里' }, 403);
      await env.DB.prepare('DELETE FROM chat_group_members WHERE group_id=? AND user_id=?').bind(groupId, me.id).run();
      if (g.owner_id === me.id) {
        const next = await env.DB.prepare('SELECT user_id FROM chat_group_members WHERE group_id=? ORDER BY joined_at ASC LIMIT 1').bind(groupId).first();
        if (next) await env.DB.prepare('UPDATE chat_groups SET owner_id=? WHERE id=?').bind(next.user_id, groupId).run();
        else {
          await env.DB.prepare('DELETE FROM chat_group_messages WHERE group_id=?').bind(groupId).run();
          await env.DB.prepare('DELETE FROM chat_groups WHERE id=?').bind(groupId).run();
        }
      }
      return authJson({ ok: true, message: '已退出群聊' });
    }

    if (p === '/api/groups/rename' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const groupId = parseInt(b.groupId || 0, 10) || 0;
      const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
      if (!groupId || !name) return authJson({ error: '缺少群号或群名' }, 400);
      const g = await env.DB.prepare('SELECT id,owner_id FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      if (g.owner_id !== me.id) return authJson({ error: '只有群主能改群名' }, 403);
      await env.DB.prepare('UPDATE chat_groups SET name=? WHERE id=?').bind(name, groupId).run();
      return authJson({ ok: true, message: '群名已修改' });
    }

    if (p === '/api/groups/notice' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const groupId = parseInt(b.groupId || 0, 10) || 0;
      const notice = String(b.notice || '').replace(/\r/g, '').trim().slice(0, 300);
      if (!groupId) return authJson({ error: '缺少群号' }, 400);
      const g = await env.DB.prepare('SELECT id,owner_id FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      const mem = await groupMember(env, groupId, me.id);
      if (!mem) return authJson({ error: '你不在这个群里' }, 403);
      if (g.owner_id !== me.id && mem.role !== 'admin') return authJson({ error: '只有群主/管理员能改群公告' }, 403);
      await env.DB.prepare('UPDATE chat_groups SET notice=? WHERE id=?').bind(notice, groupId).run();
      return authJson({ ok: true, notice, message: '群公告已更新' });
    }

    if (p === '/api/groups/openjoin' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const groupId = parseInt(b.groupId || 0, 10) || 0;
      if (!groupId) return authJson({ error: '缺少群号' }, 400);
      const g = await env.DB.prepare('SELECT id,owner_id FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      if (g.owner_id !== me.id) return authJson({ error: '只有群主能设置' }, 403);
      await env.DB.prepare('UPDATE chat_groups SET open_join=? WHERE id=?').bind(b.open ? 1 : 0, groupId).run();
      return authJson({ ok: true, openJoin: !!b.open, message: b.open ? '已允许群号加入' : '已关闭群号加入' });
    }

    if (p === '/api/groups/kick' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const groupId = parseInt(b.groupId || 0, 10) || 0;
      const userId = parseInt(b.userId || 0, 10) || 0;
      if (!groupId || !userId) return authJson({ error: '缺少群号或成员' }, 400);
      const g = await env.DB.prepare('SELECT id,owner_id FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      const mem = await groupMember(env, groupId, me.id);
      if (!mem) return authJson({ error: '你不在这个群里' }, 403);
      if (g.owner_id !== me.id && mem.role !== 'admin') return authJson({ error: '只有群主/管理员能踢人' }, 403);
      if (userId === g.owner_id) return authJson({ error: '不能踢群主' }, 400);
      await env.DB.prepare('DELETE FROM chat_group_members WHERE group_id=? AND user_id=?').bind(groupId, userId).run();
      await notifyUser(env, userId, 'group_kick', '你被移出了群聊', '群名：' + (g.name || ('#' + groupId)), 'group:' + groupId, me.id).catch(() => {});
      return authJson({ ok: true, message: '已移出群聊' });
    }

    if (p === '/api/groups/mute' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const groupId = parseInt(b.groupId || 0, 10) || 0;
      const userId = parseInt(b.userId || 0, 10) || 0;
      const minutes = Math.max(0, Math.min(43200, parseInt(b.minutes || 0, 10) || 0));
      if (!groupId || !userId) return authJson({ error: '缺少群号或成员' }, 400);
      const g = await env.DB.prepare('SELECT id,owner_id FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      const mem = await groupMember(env, groupId, me.id);
      if (!mem) return authJson({ error: '你不在这个群里' }, 403);
      if (g.owner_id !== me.id && mem.role !== 'admin') return authJson({ error: '只有群主/管理员能禁言' }, 403);
      if (userId === g.owner_id) return authJson({ error: '不能禁言群主' }, 400);
      const until = minutes > 0 ? (Date.now() + minutes * 60000) : 0;
      await env.DB.prepare('UPDATE chat_group_members SET muted_until=? WHERE group_id=? AND user_id=?').bind(until, groupId, userId).run();
      return authJson({ ok: true, mutedUntil: until, message: minutes > 0 ? ('已禁言 ' + minutes + ' 分钟') : '已解除禁言' });
    }

    if (p === '/api/groups/admin' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const groupId = parseInt(b.groupId || 0, 10) || 0;
      const userId = parseInt(b.userId || 0, 10) || 0;
      if (!groupId || !userId) return authJson({ error: '缺少群号或成员' }, 400);
      const g = await env.DB.prepare('SELECT id,owner_id FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      if (g.owner_id !== me.id) return authJson({ error: '只有群主能设管理员' }, 403);
      if (userId === g.owner_id) return authJson({ error: '群主不用设管理员' }, 400);
      await env.DB.prepare('UPDATE chat_group_members SET role=? WHERE group_id=? AND user_id=?').bind(b.admin ? 'admin' : 'member', groupId, userId).run();
      return authJson({ ok: true, message: b.admin ? '已设为管理员' : '已取消管理员' });
    }

    if (p === '/api/groups/find' && method === 'GET') {
      const vu = new URL(request.url);
      const q = String(vu.searchParams.get('q') || '').trim().slice(0, 40);
      if (!q) return authJson({ error: '输入群号或群名' }, 400);
      let rows;
      if (/^\d+$/.test(q)) {
        rows = await env.DB.prepare("SELECT g.id,g.name,g.open_join, g.owner_id,(SELECT COUNT(*) FROM chat_group_members m WHERE m.group_id=g.id) AS member_count FROM chat_groups g WHERE g.id=?").bind(parseInt(q, 10)).all();
      } else {
        rows = await env.DB.prepare("SELECT g.id,g.name,g.open_join, g.owner_id,(SELECT COUNT(*) FROM chat_group_members m WHERE m.group_id=g.id) AS member_count FROM chat_groups g WHERE g.name LIKE ? ORDER BY g.id DESC LIMIT 20").bind('%' + q + '%').all();
      }
      return authJson({ ok: true, groups: (rows.results || []).map((x) => ({ id: x.id, name: x.name, openJoin: !!x.open_join, memberCount: Number(x.member_count || 0), owner: x.owner_id === me.id })) });
    }

    if (p === '/api/groups/join' && method === 'POST') {
      const b = await readJsonBody(request) || {};
      const groupId = parseInt(b.groupId || 0, 10) || 0;
      if (!groupId) return authJson({ error: '缺少群号' }, 400);
      const g = await env.DB.prepare('SELECT id,name,owner_id,open_join FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      if (await groupMember(env, groupId, me.id)) return authJson({ ok: true, message: '你已经在这个群里了' });
      if (!g.open_join) return authJson({ error: '这个群没开群号加入，让群主开了再来（或让群友邀请你）' }, 403);
      const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM chat_group_members WHERE group_id=?').bind(groupId).first();
      if (Number(cnt && cnt.n || 0) >= 30) return authJson({ error: '群成员已满（最多 30 人）' }, 400);
      await env.DB.prepare('INSERT OR IGNORE INTO chat_group_members (group_id,user_id,joined_at,last_read_id) VALUES (?,?,?,0)').bind(groupId, me.id, Date.now()).run();
      await notifyUser(env, g.owner_id, 'group_join', (me.name || ('用户 #' + me.id)) + ' 加入了群聊', '群名：' + g.name, 'group:' + groupId, me.id).catch(() => {});
      return authJson({ ok: true, message: '已加入群聊：' + g.name });
    }

    if (p === '/api/groups/messages' && method === 'GET') {
      const vu = new URL(request.url);
      const groupId = parseInt(vu.searchParams.get('groupId') || '0', 10) || 0;
      const after = parseInt(vu.searchParams.get('after') || '0', 10) || 0;
      if (!groupId) return authJson({ error: '缺少群号' }, 400);
      if (!(await groupMember(env, groupId, me.id))) return authJson({ error: '你不在这个群里' }, 403);
      const g = await env.DB.prepare('SELECT id,name,owner_id,created_at,notice,open_join, length(avatar) AS avlen, hex(substr(avatar,-8)) AS avtail FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      const myMem = await groupMember(env, groupId, me.id);
      let rows;
      if (after > 0) {
        rows = await env.DB.prepare(
          'SELECT m.id AS mid,m.from_id,m.content,m.media,m.created_at AS mat, u.id AS uid,u.account AS uaccount,u.name AS uname,u.role AS urole,u.xp AS uxp, length(u.avatar) AS avatar_len, hex(substr(u.avatar,-8)) AS avatar_tail' +
          ' FROM chat_group_messages m LEFT JOIN users u ON u.id=m.from_id WHERE m.group_id=? AND m.id>? ORDER BY m.id ASC LIMIT 200'
        ).bind(groupId, after).all();
      } else {
        rows = await env.DB.prepare(
          'SELECT * FROM (SELECT m.id AS mid,m.from_id,m.content,m.media,m.created_at AS mat, u.id AS uid,u.account AS uaccount,u.name AS uname,u.role AS urole,u.xp AS uxp, length(u.avatar) AS avatar_len, hex(substr(u.avatar,-8)) AS avatar_tail' +
          ' FROM chat_group_messages m LEFT JOIN users u ON u.id=m.from_id WHERE m.group_id=? ORDER BY m.id DESC LIMIT 100) ORDER BY mid ASC'
        ).bind(groupId).all();
      }
      const msgs = (rows.results || []).map((x) => ({
        id: x.mid, from: x.from_id, mine: x.from_id === me.id, content: x.content || '',
        media: parseFriendMedia(x.media), at: x.mat, sender: groupProfileRow(x),
      }));
      if (msgs.length) {
        const maxId = msgs[msgs.length - 1].id;
        await env.DB.prepare('UPDATE chat_group_members SET last_read_id=CASE WHEN last_read_id<? THEN ? ELSE last_read_id END WHERE group_id=? AND user_id=?')
          .bind(maxId, maxId, groupId, me.id).run();
      }
      const prevRead = Number((myMem && myMem.last_read_id) || 0);
      const firstUnread = (msgs.find((mm) => mm.id > prevRead && !mm.mine) || {}).id || 0;
      const members = await env.DB.prepare(
        'SELECT m.user_id, m.joined_at, m.role AS mrole, m.muted_until, u.account, u.name, u.role, u.xp, length(u.avatar) AS avatar_len, hex(substr(u.avatar,-8)) AS avatar_tail' +
        ' FROM chat_group_members m JOIN users u ON u.id=m.user_id WHERE m.group_id=? ORDER BY m.joined_at ASC LIMIT 50'
      ).bind(groupId).all();
      return authJson({
        ok: true,
        group: { id: g.id, name: g.name, ownerId: g.owner_id, owner: g.owner_id === me.id, notice: g.notice || '', openJoin: !!g.open_join, hasAvatar: Number(g.avlen || 0) > 0, avatarV: g.avtail || '', myRole: (myMem && myMem.role) || 'member', mutedUntil: Number((myMem && myMem.muted_until) || 0) },
        members: (members.results || []).map((x) => Object.assign(friendProfile({ id: x.user_id, account: x.account, name: x.name, role: x.role, xp: x.xp, avatar_len: x.avatar_len, avatar_tail: x.avatar_tail }), { owner: x.user_id === g.owner_id, admin: x.mrole === 'admin', mutedUntil: Number(x.muted_until || 0), joinedAt: x.joined_at })),
        messages: msgs,
        firstUnread,
      });
    }

    if (p === '/api/groups/message' && method === 'POST') {
      const b = await readJsonBody(request);
      if (!b) return authJson({ error: '请求格式不对' }, 400);
      const groupId = parseInt(b.groupId || 0, 10) || 0;
      const content = String(b.content || '').trim().slice(0, 1000);
      const media = parseFriendMedia(b.media);
      if (!groupId) return authJson({ error: '缺少群号' }, 400);
      if (!content && !media.length) return authJson({ error: '消息不能为空' }, 400);
      if (media.length > 9) return authJson({ error: '一次最多发 9 个附件' }, 400);
      const myMem2 = await groupMember(env, groupId, me.id);
      if (!myMem2) return authJson({ error: '你不在这个群里' }, 403);
      if (Number(myMem2.muted_until || 0) > Date.now()) {
        const until = new Date(Number(myMem2.muted_until)).toLocaleString('zh-CN', { hour12: false });
        return authJson({ error: '你被禁言到 ' + until }, 403);
      }
      const g = await env.DB.prepare('SELECT id,name FROM chat_groups WHERE id=?').bind(groupId).first();
      if (!g) return authJson({ error: '群不存在' }, 404);
      if (!media.length) {
        const mod = await forumModerate(env, content);
        if (mod.block) return authJson({ error: mod.block }, 400);
      }
      const now = Date.now();
      const r = await env.DB.prepare('INSERT INTO chat_group_messages (group_id,from_id,content,media,created_at) VALUES (?,?,?,?,?)')
        .bind(groupId, me.id, content, JSON.stringify(media), now).run();
      let summary = content ? shortText(content, 80) : '';
      if (!summary && media.length) {
        const t0 = media[0];
        summary = t0.type === 'sticker' ? '[表情]' : (t0.type === 'image' ? '[图片]' : (t0.type === 'video' ? '[视频]' : ('[文件] ' + (t0.name || ''))));
        if (media.length > 1) summary += ' 等' + media.length + ' 个附件';
      }
      const mem = await env.DB.prepare('SELECT user_id FROM chat_group_members WHERE group_id=?').bind(groupId).all();
      for (const x of (mem.results || [])) {
        if (Number(x.user_id) === Number(me.id)) continue;
        await notifyUser(env, x.user_id, 'group_msg', (me.name || ('用户 #' + me.id)) + ' · ' + g.name, summary || '发来一条消息', 'group:' + groupId, me.id);
      }
      return authJson({
        ok: true,
        message: { id: r.meta && r.meta.last_row_id, from: me.id, mine: true, content, media, at: now, sender: friendProfile(Object.assign({}, me, { avatar_len: me.avatar ? 1 : 0, avatar_tail: '' })) },
      });
    }

    if (p === '/api/groups/upload' && method === 'POST') {
      const form = await request.formData().catch(() => null);
      const file = form && form.get('file');
      if (!file || typeof file === 'string') return authJson({ error: '没收文件' }, 400);
      const groupId = parseInt((form.get('groupId') || '0'), 10) || 0;
      if (groupId && !(await groupMember(env, groupId, me.id))) return authJson({ error: '你不在这个群里' }, 403);
      const up = await forumUploadFile(env, file, me.id, true);
      if (up.error) return authJson({ error: up.error }, 400);
      return authJson(up);
    }
  } catch (e) {
    return authJson({ error: '服务器出错：' + String(e && e.message || e) }, 500);
  }
  return authJson({ error: '接口不存在' }, 404);
}

// ================= 用户主页 / 隐私开关 =================
async function handleProfile(request, env, p) {
  if (p !== '/api/user/profile' && p !== '/api/profile/privacy') return null;
  if (!env.DB) return authJson({ error: '数据库还没绑好' }, 503);
  const method = request.method.toUpperCase();
  try {
    const me = await authUser(request, env);
    if (p === '/api/profile/privacy') {
      if (!me) return authJson({ error: '请先登录' }, 401);
      if (method === 'GET') {
        return authJson({ ok: true, show: {
          posts: me.show_posts !== 0, likes: me.show_likes !== 0,
          comments: me.show_comments !== 0, works: me.show_works !== 0,
        } });
      }
      if (method === 'PUT' || method === 'POST') {
        const b = await readJsonBody(request) || {};
        const cur = {
          posts: me.show_posts !== 0, likes: me.show_likes !== 0,
          comments: me.show_comments !== 0, works: me.show_works !== 0,
        };
        const next = {
          posts: b.posts == null ? cur.posts : !!b.posts,
          likes: b.likes == null ? cur.likes : !!b.likes,
          comments: b.comments == null ? cur.comments : !!b.comments,
          works: b.works == null ? cur.works : !!b.works,
        };
        await env.DB.prepare('UPDATE users SET show_posts=?,show_likes=?,show_comments=?,show_works=? WHERE id=?')
          .bind(next.posts ? 1 : 0, next.likes ? 1 : 0, next.comments ? 1 : 0, next.works ? 1 : 0, me.id).run();
        return authJson({ ok: true, message: '主页展示设置已保存', show: next });
      }
      return authJson({ error: '接口不存在' }, 404);
    }
    if (method !== 'GET') return authJson({ error: '接口不存在' }, 404);
    const vu = new URL(request.url);
    const serial = parseInt(vu.searchParams.get('serial') || '0', 10) || 0;
    if (!serial) return authJson({ error: '缺少用户编号' }, 400);
    const u = await env.DB.prepare(
      'SELECT u.id,u.account,u.name,u.role,u.xp,u.show_posts,u.show_likes,u.show_comments,u.show_works,' +
      ' length(u.avatar) AS avatar_len, hex(substr(u.avatar,-8)) AS avatar_tail FROM users u WHERE u.id=?'
    ).bind(serial).first();
    if (!u) return authJson({ error: '没有这个用户' }, 404);
    const isMe = !!(me && me.id === serial);
    const priv = {
      posts: u.show_posts == null ? true : !!Number(u.show_posts),
      likes: u.show_likes == null ? true : !!Number(u.show_likes),
      comments: u.show_comments == null ? true : !!Number(u.show_comments),
      works: u.show_works == null ? true : !!Number(u.show_works),
    };
    const allow = (k) => isMe || priv[k];
    const out = { ok: true, user: friendProfile(u), privacy: priv, isMe, hidden: {} };

    if (allow('posts')) {
      const rows = await env.DB.prepare(
        'SELECT p.id,p.category,p.title,p.content,p.created_at,' +
        ' (SELECT COUNT(*) FROM forum_replies r WHERE r.post_id=p.id AND r.status=\'published\') AS reply_count,' +
        ' (SELECT COUNT(*) FROM forum_post_likes fl WHERE fl.post_id=p.id) AS like_count' +
        " FROM forum_posts p WHERE p.user_id=? AND p.status='published' ORDER BY p.id DESC LIMIT 30"
      ).bind(serial).all();
      out.posts = (rows.results || []).map((x) => ({
        id: x.id, category: x.category, title: x.title, content: x.content, createdAt: x.created_at,
        replyCount: Number(x.reply_count || 0), likes: Number(x.like_count || 0),
      }));
    } else { out.posts = []; out.hidden.posts = true; }

    if (allow('likes')) {
      const rows = await env.DB.prepare(
        'SELECT p.id,p.category,p.title,p.content,p.created_at,fl.created_at AS liked_at,' +
        ' (SELECT COUNT(*) FROM forum_replies r WHERE r.post_id=p.id AND r.status=\'published\') AS reply_count,' +
        ' (SELECT COUNT(*) FROM forum_post_likes f2 WHERE f2.post_id=p.id) AS like_count' +
        " FROM forum_post_likes fl JOIN forum_posts p ON p.id=fl.post_id WHERE fl.user_id=? AND p.status='published' ORDER BY fl.created_at DESC LIMIT 30"
      ).bind(serial).all();
      out.likes = (rows.results || []).map((x) => ({
        id: x.id, category: x.category, title: x.title, content: x.content, createdAt: x.created_at,
        likedAt: x.liked_at, replyCount: Number(x.reply_count || 0), likes: Number(x.like_count || 0),
      }));
    } else { out.likes = []; out.hidden.likes = true; }

    if (allow('comments')) {
      const rows = await env.DB.prepare(
        'SELECT r.id,r.post_id,r.content,r.created_at,p.title AS post_title FROM forum_replies r JOIN forum_posts p ON p.id=r.post_id' +
        " WHERE r.user_id=? AND r.status='published' AND p.status='published' ORDER BY r.id DESC LIMIT 30"
      ).bind(serial).all();
      out.comments = (rows.results || []).map((x) => ({
        id: x.id, postId: x.post_id, postTitle: x.post_title || '', content: x.content, createdAt: x.created_at,
      }));
    } else { out.comments = []; out.hidden.comments = true; }

    if (allow('works')) {
      try {
        const row = await env.DB.prepare('SELECT data FROM user_data WHERE user_id=?').bind(serial).first();
        let d = null;
        if (row) { try { d = JSON.parse(row.data); } catch (e) {} }
        const g = (d && d.galList && typeof d.galList === 'object') ? d.galList : {};
        out.works = Object.keys(g).map((id) => {
          const it = g[id] || {};
          return {
            id: it.id || id, title: it.title || '', zh: it.zh || it.title || id, cover: it.cover || '',
            status: it.status || '', rating: Number(it.rating || 0), dev: it.dev || '',
            startedAt: Number(it.startedAt || 0), finishedAt: Number(it.finishedAt || 0),
            addedAt: Number(it.addedAt || it.at || 0),
          };
        }).sort((a, b) => a.addedAt - b.addedAt);
      } catch (e) { out.works = []; }
    } else { out.works = []; out.hidden.works = true; }

    return authJson(out);
  } catch (e) {
    return authJson({ error: '服务器出错：' + String(e && e.message || e) }, 500);
  }
}

// ================= Galgame 评分/通关感想（公开，所有人可见） =================
async function handleGal(request, env, p) {
  if (p !== '/api/gal/reviews' && p !== '/api/gal/review-like' && p !== '/api/gal/review-reply') return null;
  if (!env.DB) return authJson({ error: '数据库还没绑定' }, 503);
  const method = request.method.toUpperCase();
  try {
    if (p === '/api/gal/review-reply' && method === 'POST') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '请先登录' }, 401);
      const b = await readJsonBody(request) || {};
      const rid = parseInt(b.reviewId || 0, 10) || 0;
      const content = String(b.content || '').trim().slice(0, 300);
      if (!rid || !content) return authJson({ error: '缺少评价 id 或内容' }, 400);
      const rv = await env.DB.prepare('SELECT id FROM gal_reviews WHERE id=?').bind(rid).first();
      if (!rv) return authJson({ error: '评价不存在' }, 404);
      const mod = await forumModerate(env, content);
      if (mod.block) return authJson({ error: mod.block }, 400);
      const now = Date.now();
      const r = await env.DB.prepare('INSERT INTO gal_review_replies (review_id,user_id,content,created_at) VALUES (?,?,?,?)').bind(rid, me.id, content, now).run();
      return authJson({ ok: true, reply: { id: (r.meta && r.meta.last_row_id) || 0, serial: me.id, name: me.name || ('用户 #' + me.id), content, at: now } });
    }

    if (p === '/api/gal/review-like' && method === 'POST') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '请先登录' }, 401);
      const b = await readJsonBody(request) || {};
      const rid = parseInt(b.reviewId || 0, 10) || 0;
      if (!rid) return authJson({ error: '缺少评价 id' }, 400);
      const rv = await env.DB.prepare('SELECT id, user_id FROM gal_reviews WHERE id=?').bind(rid).first();
      if (!rv) return authJson({ error: '评价不存在' }, 404);
      const ex = await env.DB.prepare('SELECT review_id FROM gal_review_likes WHERE review_id=? AND user_id=?').bind(rid, me.id).first();
      if (ex) await env.DB.prepare('DELETE FROM gal_review_likes WHERE review_id=? AND user_id=?').bind(rid, me.id).run();
      else await env.DB.prepare('INSERT OR IGNORE INTO gal_review_likes (review_id,user_id,created_at) VALUES (?,?,?)').bind(rid, me.id, Date.now()).run();
      const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM gal_review_likes WHERE review_id=?').bind(rid).first();
      return authJson({ ok: true, liked: !ex, likes: Number((c && c.n) || 0) });
    }
    if (method === 'GET') {
      const u = new URL(request.url);
      const vnId = String(u.searchParams.get('vnId') || '').trim();
      if (!/^v\d+$/.test(vnId)) return authJson({ error: '缺少作品 id' }, 400);
      const rows = await env.DB.prepare(
        'SELECT r.id,r.user_id,r.rating,r.note,r.updated_at,r.anon,u.name,u.role,u.xp, length(u.avatar) AS avatar_len, hex(substr(u.avatar,-8)) AS avatar_tail' +
        ' FROM gal_reviews r JOIN users u ON u.id=r.user_id WHERE r.vn_id=? ORDER BY r.updated_at DESC LIMIT 100'
      ).bind(vnId).all();
      const items = (rows.results || []).map((x) => {
        const lv = xpLevelInfo(x.xp);
        if (Number(x.anon || 0)) {
          return {
            id: x.id, anonymous: true, serial: 0, name: '匿名', role: 'user', avatar: '',
            level: 0, levelName: '', rating: Number(x.rating || 0), note: x.note || '', at: x.updated_at,
          };
        }
        return {
          id: x.id, anonymous: false, serial: x.user_id, name: x.name || ('用户 #' + x.user_id), role: x.role || 'user',
          avatar: publicAvatarUrl(avatarPath(x.user_id, x.avatar_len, x.avatar_tail, false)),
          level: lv.level, levelName: lv.levelName,
          rating: Number(x.rating || 0), note: x.note || '', at: x.updated_at,
        };
      });
      const rated = items.filter((x) => x.rating > 0);
      const avg = rated.length ? Math.round((rated.reduce((s, x) => s + x.rating, 0) / rated.length) * 10) / 10 : 0;
      const dist = [0, 0, 0, 0, 0];
      for (const x of rated) { const r5 = Math.max(1, Math.min(5, Math.round(Number(x.rating)))); dist[r5 - 1]++; }
      let mine = null;
      const me = await authUser(request, env);
      const ids = items.map((x) => x.id);
      const likeBy = {};
      const myLiked = {};
      const repBy = {};
      if (ids.length) {
        const ph = ids.map(() => '?').join(',');
        const lk = await env.DB.prepare('SELECT review_id, COUNT(*) AS n FROM gal_review_likes WHERE review_id IN (' + ph + ') GROUP BY review_id').bind(...ids).all();
        for (const r of (lk.results || [])) likeBy[r.review_id] = Number(r.n || 0);
        if (me) {
          const ml = await env.DB.prepare('SELECT review_id FROM gal_review_likes WHERE user_id=? AND review_id IN (' + ph + ')').bind(me.id, ...ids).all();
          for (const r of (ml.results || [])) myLiked[r.review_id] = 1;
        }
      }
      for (const x of items) {
        x.likes = likeBy[x.id] || 0;
        x.liked = !!myLiked[x.id];
        x.mine = !!(me && !x.anonymous && x.serial === me.id);
      }
      if (ids.length) {
        const ph2 = ids.map(() => '?').join(',');
        const rp = await env.DB.prepare('SELECT p.id,p.review_id,p.user_id,p.content,p.created_at,u.name FROM gal_review_replies p JOIN users u ON u.id=p.user_id WHERE p.review_id IN (' + ph2 + ') ORDER BY p.id ASC LIMIT 500').bind(...ids).all();
        for (const x of (rp.results || [])) {
          (repBy[x.review_id] || (repBy[x.review_id] = [])).push({ id: x.id, serial: x.user_id, name: x.name || ('用户 #' + x.user_id), content: x.content || '', at: x.created_at });
        }
      }
      for (const x of items) x.replies = repBy[x.id] || [];
      if (me) {
        const r = await env.DB.prepare('SELECT rating,note,anon,updated_at FROM gal_reviews WHERE user_id=? AND vn_id=?').bind(me.id, vnId).first();
        if (r) mine = { rating: Number(r.rating || 0), note: r.note || '', anon: !!Number(r.anon || 0), at: r.updated_at };
      }
      return authJson({ ok: true, vnId, total: items.length, ratedCount: rated.length, avg, dist, items, mine });
    }
    if (method === 'POST') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '请先登录' }, 401);
      const b = await readJsonBody(request) || {};
      const vnId = String(b.vnId || '').trim();
      if (!/^v\d+$/.test(vnId)) return authJson({ error: '作品 id 不对' }, 400);
      if (b.withdraw) {
        await env.DB.prepare('DELETE FROM gal_reviews WHERE user_id=? AND vn_id=?').bind(me.id, vnId).run();
        return authJson({ ok: true, deleted: true, message: '已撤回评价，可以重新发布' });
      }
      const rating = Math.max(0, Math.min(5, parseInt(b.rating || 0, 10) || 0));
      const note = String(b.note || '').replace(/\s+/g, ' ').trim().slice(0, 500);
      const anon = b.anon ? 1 : 0;
      const mod = note ? await forumModerate(env, note) : { block: '', pending: false, flags: [] };
      if (mod.block) return authJson({ error: mod.block }, 400);
      const now = Date.now();
      if (!rating && !note) {
        await env.DB.prepare('DELETE FROM gal_reviews WHERE user_id=? AND vn_id=?').bind(me.id, vnId).run();
        return authJson({ ok: true, deleted: true, message: '已清除评分和感想' });
      }
      await env.DB.prepare(
        'INSERT INTO gal_reviews (user_id,vn_id,rating,note,anon,created_at,updated_at) VALUES (?,?,?,?,?,?,?)' +
        ' ON CONFLICT(user_id,vn_id) DO UPDATE SET rating=excluded.rating, note=excluded.note, anon=excluded.anon, updated_at=excluded.updated_at'
      ).bind(me.id, vnId, rating, note, anon, now, now).run();
      return authJson({ ok: true, message: '已保存（每个账号每部作品只能发一条，可撤回重发）', rating, note, anon: !!anon });
    }

  } catch (e) {
    return authJson({ error: '服务器出错：' + String(e && e.message || e) }, 500);
  }
  return authJson({ error: '接口不存在' }, 404);
}

// ================= Galgame 角色生日（VNDB，公开） =================
function birthdayVnZhTitle(v) {
  let zhHans = '', zhHant = '';
  for (const t of (v && v.titles) || []) {
    const lang = String(t.lang || '');
    if (!zhHans && /^zh[-_]?hans/i.test(lang)) zhHans = t.title || '';
    if (!zhHant && /^zh[-_]?hant/i.test(lang)) zhHant = t.title || '';
  }
  return zhHans || zhHant || (v && (v.title || v.alttitle)) || '';
}

const JP2ZH_PAIRS = '時时後后黒黑沢泽浜滨篠筱塚冢桜樱園园學学國国會会體体縣县廣广島岛濱滨邊边變变戰战戲戏擊击據据舊旧圓圆團团圖图壓压壞坏場场塊块夢梦裝装觀观實实寫写將将專专對对導导層层歲岁帶带幫帮幹干幾几庫库應应廢废開开異异當当發发盡尽監监盤盘確确禮礼種种稱称節节類类華华葉叶蘇苏蘭兰蟲虫術术衛卫見见規规覺觉記记訓训議议護护讀读讓让貝贝財财買买賣卖質质轉转輕轻輛辆輸输辦办辭辞農农運运過过達达遠远適适選选還还醫医釋释針针銀银錢钱錯错鍵键鏡镜長长門门閉闭問问間间關关陽阳陰阴隊队際际險险隨随難难電电靈灵靜静頂顶項项順顺預预領领頭头題题顏颜願愿風风飛飞飯饭馬马驗验驚惊魚鱼鳥鸟鳴鸣麥麦黃黄點点齊齐齒齿龍龙';
const JP2ZH_MAP = (() => { const m = {}; for (let i = 0; i + 1 < JP2ZH_PAIRS.length; i += 2) m[JP2ZH_PAIRS[i]] = JP2ZH_PAIRS[i + 1]; return m; })();
function jpToZhApprox(s) {
  let out = '';
  for (const ch of String(s || '').replace(/\s+/g, '')) out += (JP2ZH_MAP[ch] || ch);
  return out;
}
async function ensureBirthdayNames(env, items) {
  let cache = {};
  try {
    if (env && env.DB) {
      const rows = await env.DB.prepare('SELECT char_id, zh FROM gal_char_names').all();
      for (const r of rows.results || []) cache[r.char_id] = r.zh;
    }
  } catch (e) {}
  for (const c of items) {
    if (cache[c.id]) { c.zhName = cache[c.id]; continue; }
    const orig = String(c.original || '').trim();
    if (orig && !/[\u3040-\u30ff]/.test(orig)) {
      // 只有汉字/罗马字的：本地做简体转换即可当中文名，不用外部请求
      c.zhName = jpToZhApprox(orig);
    } else {
      // 含假名的名字：前端按需调 /api/char-zh 用 Bangumi 查中文名并缓存
      c.zhName = '';
      c.needZh = true;
    }
  }
}

async function handleCharZh(request, env, p) {
  if (p !== '/api/char-zh' || request.method !== 'GET') return null;
  const u = new URL(request.url);
  const id = String(u.searchParams.get('id') || '').trim();
  const name = String(u.searchParams.get('name') || '').trim();
  const bm = parseInt(u.searchParams.get('month') || '0', 10);
  const bd = parseInt(u.searchParams.get('day') || '0', 10);
  if (!/^c\d+$/.test(id) || !name) return authJson({ ok: false, zh: '', error: '参数不对' }, 400);
  try {
    if (env && env.DB) {
      const row = await env.DB.prepare('SELECT zh FROM gal_char_names WHERE char_id=?').bind(id).first();
      if (row && row.zh) return authJson({ ok: true, zh: row.zh });
    }
    const r = await fetch('https://api.bgm.tv/v0/search/characters', {
      method: 'POST',
      headers: { 'User-Agent': 'suizhi-workshop/1.0 (https://chaowuanqing.github.io/steam-lows/)', 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ keyword: name, filter: {} }),
    });
    if (!r.ok) throw new Error('Bangumi HTTP ' + r.status);
    const j = await r.json();
    let zh = '';
    let fallbackZh = '';
    let candidateId = 0;
    const norm = (s) => String(s || '').replace(/\s+/g, '');
    for (const x of (j.data || []).slice(0, 5)) {
      const aliases = [];
      let cn = '';
      for (const info of (x.infobox || [])) {
        if (info.key === '简体中文名') {
          if (typeof info.value === 'string') cn = String(info.value || '');
          else if (Array.isArray(info.value)) cn = info.value.map((v) => (v && v.v) || '').join('');
        }
        if (info.key === '别名' && Array.isArray(info.value)) {
          for (const a of info.value) if (a && a.v) aliases.push(String(a.v));
        }
      }
      if (!cn && !/[\u3040-\u30ff]/.test(String(x.name || '')) && /[\u3400-\u9fff]/.test(String(x.name || ''))) cn = String(x.name);
      const matched = x.name === name || norm(x.name) === norm(name) || aliases.includes(name) || aliases.some((a) => norm(a) === norm(name));
      if (!matched) continue;
      if (!candidateId) candidateId = x.id;
      if (!cn) continue;
      const dayOk = bm > 0 && bd > 0 && x.birth_mon === bm && x.birth_day === bd;
      if (dayOk) { zh = cn.replace(/\s+/g, ''); break; }
      if (!fallbackZh) fallbackZh = cn.replace(/\s+/g, '');
    }
    if (!zh) zh = fallbackZh;
    if (!zh && candidateId) {
      try {
        const dr = await fetch('https://api.bgm.tv/v0/characters/' + candidateId, {
          headers: { 'User-Agent': 'suizhi-workshop/1.0 (https://chaowuanqing.github.io/steam-lows/)', Accept: 'application/json' },
        });
        if (dr.ok) {
          const dj = await dr.json();
          let cn = String(dj.name_cn || '').trim();
          for (const info of (dj.infobox || [])) {
            if (info.key === '简体中文名') {
              if (typeof info.value === 'string') cn = cn || String(info.value || '');
              else if (Array.isArray(info.value)) cn = cn || info.value.map((v) => (v && v.v) || '').join('');
            }
          }
          if (!cn && !/[\u3040-\u30ff]/.test(String(dj.name || '')) && /[\u3400-\u9fff]/.test(String(dj.name || ''))) cn = String(dj.name);
          if (cn) zh = cn.replace(/\s+/g, '');
        }
      } catch (e) {}
    }
    if (zh && env && env.DB) {
      try {
        await env.DB.prepare('INSERT INTO gal_char_names (char_id,zh,updated_at) VALUES (?,?,?) ON CONFLICT(char_id) DO UPDATE SET zh=excluded.zh, updated_at=excluded.updated_at').bind(id, zh, Date.now()).run();
      } catch (e) {}
    }
    return authJson({ ok: !!zh, zh });
  } catch (e) {
    return authJson({ ok: false, zh: '', error: String(e && e.message || e) });
  }
}

async function handleBirthdays(request, env, p, ctx) {
  if (p !== '/api/birthdays' || request.method !== 'GET') return null;
  const vu = new URL(request.url);
  let m = parseInt(vu.searchParams.get('month') || '0', 10);
  let d = parseInt(vu.searchParams.get('day') || '0', 10);
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) {
    const dt = new Date(Date.now() + 8 * 3600000);
    m = dt.getUTCMonth() + 1; d = dt.getUTCDate();
  }
  let cache = null;
  let cacheKey = null;
  try {
    if (typeof caches !== 'undefined' && caches.default) {
      cache = caches.default;
      cacheKey = new Request('https://cache.suizhi.local/birthdays?m=' + m + '&d=' + d, { method: 'GET' });
      const hit = await cache.match(cacheKey);
      if (hit) return hit;
    }
  } catch (e) {}
  try {
    let all = [];
    for (let page = 1; page <= 3; page++) {
      const r = await fetch('https://api.vndb.org/kana/character', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Accept: 'application/json' },
        body: JSON.stringify({
          filters: ['birthday', '=', [m, d]],
          fields: 'id,name,original,birthday,image.url,vns{id,title,alttitle,role,titles{lang,title,official,main},rating,votecount}',
          results: 100, page,
        }),
      });
      if (!r.ok) throw new Error('VNDB HTTP ' + r.status);
      const j = await r.json();
      const list = j.results || [];
      all = all.concat(list);
      if (!j.more || !list.length) break;
    }
    for (const c of all) {
      const vns = (c.vns || []).slice().sort((a, b) => (a.role === 'primary' ? 0 : 1) - (b.role === 'primary' ? 0 : 1));
      let pop = 0;
      for (const v of vns) pop += Number(v && v.votecount) || 0;
      c._pop = pop;
      c.vns = vns.map((v) => ({ id: v.id, title: v.title, alttitle: v.alttitle || '', role: v.role || '', zhTitle: birthdayVnZhTitle(v) }));
    }
    // 热度排序：按角色关联作品在 VNDB 的评分人数总和，从高到低
    all.sort((a, b) => (b._pop || 0) - (a._pop || 0) || String(a.name || '').localeCompare(String(b.name || '')));
    for (const c of all) delete c._pop;
    await ensureBirthdayNames(env, all);
    const res = new Response(JSON.stringify({ ok: true, month: m, day: d, count: all.length, items: all }), {
      status: 200,
      headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=600' },
    });
    if (cache && cacheKey && ctx && ctx.waitUntil) {
      try { ctx.waitUntil(cache.put(cacheKey, res.clone())); } catch (e) {}
    }
    return res;
  } catch (e) {
    return new Response(JSON.stringify({ error: '角色生日读取失败：' + String(e && e.message || e) }), {
      status: 502, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
}

export default {
  async fetch(request, env, ctx) {
    __ENV = env || {};
    const url = new URL(request.url);
    const p = url.pathname.replace(/\/+$/, '');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    // 穗织工坊下载直链：由本域直接流式转发最新正式 Release 的 suizhi.apk，手机浏览器/应用内都能直接下
    if (p === '/download' || p === '/download.apk') {
      try {
        const fh = { 'User-Agent': 'suizhi-download' };
        // 不转发 Range：先保证手机自带下载器/应用内 probe 拿到的都是完整 200 响应
        const r = await fetch('https://github.com/chaowuanqing/steam-lows/releases/latest/download/suizhi.apk', { redirect: 'follow', headers: fh });
        if (!r.ok) return new Response('APK 暂时下载不了（上游返回 ' + r.status + '）', { status: 502, headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } });
        const hdrs = {
          ...CORS,
          'Content-Type': r.headers.get('content-type') || 'application/vnd.android.package-archive',
          'Content-Disposition': 'attachment; filename="suizhi.apk"',
          'Cache-Control': 'public, max-age=3600',
        };
        const cl = r.headers.get('content-length');
        if (cl) hdrs['Content-Length'] = cl;
        const cr = r.headers.get('content-range');
        if (cr) hdrs['Content-Range'] = cr;
        return new Response(r.body, { status: r.status, headers: hdrs });
      } catch (e) {
        return new Response('APK 下载代理失败：' + String(e && e.message || e), { status: 502, headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    }
    const bdayRes = await handleBirthdays(request, env, p, ctx);
    if (bdayRes) return bdayRes;
    const charZhRes = await handleCharZh(request, env, p);
    if (charZhRes) return charZhRes;
    const authRes = await handleAuth(request, env, p);
    if (authRes) return authRes;
    const galRes = await handleGal(request, env, p);
    if (galRes) return galRes;
    const notifyRes = await handleNotifications(request, env, p);
    if (notifyRes) return notifyRes;
    const savesRes = await handleSaves(request, env, p);
  if (savesRes) return savesRes;
  const friendsRes = await handleFriends(request, env, p);
    if (friendsRes) return friendsRes;
    const groupsRes = await handleGroups(request, env, p);
    if (groupsRes) return groupsRes;
    const profileRes = await handleProfile(request, env, p);
    if (profileRes) return profileRes;
    const forumRes = await handleForum(request, env, p);
    if (forumRes) return forumRes;

    // 调试用：只允许白名单站点的 HTML 探测（返回长度 + 片段）
    if (p === '/api/peek') {
      try {
        const target = url.searchParams.get('url') || '';
        const allow = ['www.shinnku.com', 'shinnku.com', 'www.galzy.moe', 'galzy.moe', 'www.lycorisgal.com', 'lycorisgal.com', 'shionlib.com'];
        let tu;
        try { tu = new URL(target); } catch (e) { return new Response(JSON.stringify({ error: 'bad url' }), { status: 400, headers: CORS }); }
        if (!allow.includes(tu.host)) return new Response(JSON.stringify({ error: 'host not allowed' }), { status: 403, headers: CORS });
        const r = await fetch(tu.toString(), { headers: { 'User-Agent': UA, Accept: 'text/html' } });
        const text = await r.text();
        const q = url.searchParams.get('grep') || '';
        const idx = q ? text.indexOf(q) : -1;
        return new Response(JSON.stringify({
          status: r.status, len: text.length,
          snippet: q && idx >= 0 ? text.slice(Math.max(0, idx - 400), idx + 600) : text.slice(0, 300),
        }), { status: 200, headers: CORS });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e && e.message || e) }), { status: 200, headers: CORS });
      }
    }

    // 标签英译中（一次一批，客户端会缓存）
    if (p === '/api/tagzh') {
      try {
        const raw = await request.text();
        let tags = [];
        try { tags = JSON.parse(raw).tags || []; } catch (e) {}
        tags = (Array.isArray(tags) ? tags : []).map((x) => String(x).slice(0, 40)).filter(Boolean).slice(0, 20);
        if (!tags.length) return new Response(JSON.stringify({ map: {} }), { status: 200, headers: CORS });
        const base = __ENV.VISION_BASE;
        const key = __ENV.VISION_KEY;
        if (!base || !key) return new Response(JSON.stringify({ map: {} }), { status: 200, headers: CORS });
        const body = {
          model: __ENV.TEXT_MODEL || 'glm-4-flash',
          temperature: 0.2,
          messages: [
            { role: 'system', content: '你是 Galgame 术语翻译。把用户给的 Visual Novel 标签名译成简洁中文（2~6 字，不要解释）。只输出 JSON 对象，键是原英文，值是中文。' },
            { role: 'user', content: JSON.stringify(tags) },
          ],
        };
        const r = await fetch(base + '/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
          body: JSON.stringify(body),
        });
        const j = await r.json();
        const text = (((j.choices || [])[0] || {}).message || {}).content || '';
        const brace = /\{[\s\S]*\}/.exec(text);
        let map = {};
        if (brace) { try { map = JSON.parse(brace[0]) || {}; } catch (e) {} }
        return new Response(JSON.stringify({ map }), { status: 200, headers: CORS });
      } catch (e) {
        return new Response(JSON.stringify({ map: {}, error: String(e && e.message || e) }), { status: 200, headers: CORS });
      }
    }

    // 图片代理：只允许 SauceNAO / VNDB 的图床，解决国内加载不出来的问题
    if (p === '/api/img') {
      try {
        const u = url.searchParams.get('u') || '';
        let pu;
        try { pu = new URL(u); } catch (e) { return new Response('bad url', { status: 400, headers: CORS }); }
        const allow = ['img3.saucenao.com', 'img1.saucenao.com', 't.vndb.org', 's.vndb.org'];
        if (!allow.includes(pu.host)) return new Response('host not allowed', { status: 403, headers: CORS });
        const r = await fetch(pu.toString(), { headers: { 'User-Agent': UA, Referer: 'https://saucenao.com/' } });
        if (!r.ok) return new Response('upstream ' + r.status, { status: 502, headers: CORS });
        const buf = await r.arrayBuffer();
        return new Response(buf, {
          status: 200,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Content-Type': r.headers.get('content-type') || 'image/jpeg',
            'Cache-Control': 'public, max-age=86400',
          },
        });
      } catch (e) {
        return new Response('proxy error', { status: 500, headers: CORS });
      }
    }

    // 真红小站（shinnku）：搜索页 SSR，直接给文件路径 + 直链
    if (p === '/api/shinnku') {
      try {
        const q = url.searchParams.get('q') || '';
        if (!q) return new Response(JSON.stringify({ error: '缺少 q' }), { status: 400, headers: CORS });
        const sr = await fetch('https://www.shinnku.com/search?q=' + encodeURIComponent(q), {
          headers: { 'User-Agent': UA, Accept: 'text/html' },
        });
        if (!sr.ok) throw new Error('搜索页 HTTP ' + sr.status);
        const html = await sr.text();
        const items = [];
        const re = /href="(\/files\/[^"]+)"[^>]*>([^<]{1,120})<\/a>[\s\S]{0,400}?文件路径：[\s\S]{0,60}?<!-- -->([^<]{1,200})<[\s\S]{0,300}?<span class="pr-2">([^<]{0,24})<\/span>([0-9.]+ ?[GMK]B)/g;
        let m;
        while ((m = re.exec(html))) {
          const link = m[1];
          const name = decodeEntities(m[2]).trim();
          const filePath = decodeEntities(m[3]).trim();
          const tag = decodeEntities(m[4]).trim();
          const size = m[5].trim();
          // 路径以 href 为准（文件路径文本里没有顶层目录，会拼出错误直链）
          const path = decodeURIComponent(link.replace(/^\/files\//, '')) || filePath;
          let category = 'other';
          if (/\/win\//i.test('/' + path)) category = 'pc';
          else if (/\/krkr\//i.test('/' + path)) category = 'krkr';
          else if (/\/apk\//i.test('/' + path)) category = 'apk';
          if (/补丁|patch/i.test(name)) category = 'patch';
          items.push({
            name, path, tag, size, category,
            url: 'https://zd.shinnku.top/file/' + path.split('/').map(encodeURIComponent).join('/'),
            page: 'https://www.shinnku.com' + link,
          });
        }
        return new Response(JSON.stringify({ q, total: items.length, items: items.slice(0, 40) }), { status: 200, headers: CORS });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e && e.message || e) }), { status: 200, headers: CORS });
      }
    }

    // 资源抓取反馈（缺资源 / 报错）：写进 forum_logs，管理员在后台日志能看到
    if (p === '/api/resource-feedback' && request.method === 'POST') {
      try {
        const b = await readJsonBody(request) || {};
        const detail = JSON.stringify({
          vn: String(b.vn || '').slice(0, 40),
          title: String(b.title || '').slice(0, 120),
          zh: String(b.zh || '').slice(0, 120),
          ja: String(b.ja || '').slice(0, 120),
          queries: Array.isArray(b.queries) ? b.queries.slice(0, 12).map(function (x) { return String(x).slice(0, 80); }) : [],
          note: String(b.note || '').slice(0, 300),
          url: String(b.url || '').slice(0, 200),
        });
        await env.DB.prepare('INSERT INTO forum_logs (actor_id, action, target_type, target_id, detail, created_at) VALUES (?,?,?,?,?,?)')
          .bind(0, 'resource_feedback', 'galgame', 0, detail, Date.now()).run();
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: CORS });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e && e.message || e) }), { status: 200, headers: CORS });
      }
    }

    // Steam 官方中文简介
    if (p === '/api/steamdesc') {
      try {
        const appid = url.searchParams.get('appid') || '';
        if (!/^[0-9]+$/.test(appid)) return new Response(JSON.stringify({ error: 'bad appid' }), { status: 400, headers: CORS });
        const r = await fetch('https://store.steampowered.com/api/appdetails?appids=' + appid + '&cc=cn&l=schinese', { headers: { 'User-Agent': UA } });
        const j = await r.json();
        const d = (j && j[appid] && j[appid].data) || {};
        return new Response(JSON.stringify({
          appid, name: d.name || '',
          short_description: d.short_description || '',
          detailed_description: d.detailed_description || '',
        }), { status: 200, headers: CORS });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e && e.message || e) }), { status: 200, headers: CORS });
      }
    }

    // 稻荷GAL：搜索 + 详情资源
    if (p === '/api/inari') {
      try {
        const q = url.searchParams.get('q') || '';
        const id = url.searchParams.get('id') || '';
        if (id) {
          const d = await inariDetail(id);
          return new Response(JSON.stringify(d), { status: 200, headers: CORS });
        }
        if (!q) return new Response(JSON.stringify({ error: '缺少 q' }), { status: 400, headers: CORS });
        const list = await inariSearch(q);
        if (!list.length) return new Response(JSON.stringify({ q, results: [], detail: null }), { status: 200, headers: CORS });
        // 取第一个结果的详情（名字最像的排前面由站点保证）
        const detail = await inariDetail(list[0].id).catch(() => null);
        return new Response(JSON.stringify({ q, results: list, detail }), { status: 200, headers: CORS });
      } catch (e) {
        return new Response(JSON.stringify({ error: String(e && e.message || e) }), { status: 200, headers: CORS });
      }
    }

    if (p === '/api/identify') {
      const buf = new Uint8Array(await request.arrayBuffer());
      const event = {
        httpMethod: request.method, path: p,
        headers: Object.fromEntries(request.headers),
        queryStringParameters: Object.fromEntries(url.searchParams),
        body: __toB64(buf), isBase64Encoded: true,
      };
      return toResponse(await IDENTIFY.handler(event));
    }
    if (p === '/api/translate') {
      const event = {
        httpMethod: request.method, path: p,
        headers: Object.fromEntries(request.headers),
        queryStringParameters: Object.fromEntries(url.searchParams),
        body: await request.text(), isBase64Encoded: false,
      };
      return toResponse(await TRANSLATE.handler(event));
    }
    return new Response(JSON.stringify({
      ok: true, service: 'suizhi-relay',
      endpoints: ['GET /api/inari?q=', 'POST /api/identify', 'POST /api/translate'],
      hasVision: Boolean(__ENV.VISION_BASE && __ENV.VISION_KEY),
      hasSauce: Boolean(__ENV.SAUCENAO_KEY),
    }), { status: 200, headers: CORS });
  },
};
