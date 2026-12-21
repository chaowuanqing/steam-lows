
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
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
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
    'SELECT u.id,u.account,u.name,u.email,u.avatar,u.created_at,u.last_login_at,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?'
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
    email: row.email || '', avatar: row.avatar || '', serial: row.id, token,
  };
}
function publicUser(u) {
  return { account: u.account, serial: u.serial, name: u.name || '', email: u.email || '', avatar: u.avatar || '' };
}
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
      const u = await env.DB.prepare('SELECT * FROM users WHERE account=?').bind(account).first();
      if (!u || !(await verifyPassHash(pw, u.pass_hash))) return authJson({ error: '账号或密码不对' }, 403);
      const now = Date.now();
      await env.DB.prepare('UPDATE users SET last_login_at=? WHERE id=?').bind(now, u.id).run();
      const token = await createSession(env, u.id);
      return authJson({ ok: true, token, user: publicUser({ account: u.account, serial: u.id, name: u.name, email: u.email, avatar: u.avatar }) });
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
      await env.DB.prepare('DELETE FROM users WHERE id=?').bind(me.id).run();
      return authJson({ ok: true, message: '账号已注销' });
    }

    if (p === '/api/me' && method === 'GET') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      return authJson({ ok: true, user: publicUser(me) });
    }

    if (p === '/api/profile' && method === 'PUT') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      const b = await readJsonBody(request) || {};
      const name = String(b.name == null ? '' : b.name).replace(/\s+/g, ' ').trim().slice(0, 24);
      if (!name) return authJson({ error: '昵称不能为空' }, 400);
      await env.DB.prepare('UPDATE users SET name=? WHERE id=?').bind(name, me.id).run();
      me.name = name;
      return authJson({ ok: true, user: publicUser(me) });
    }

    if (p === '/api/avatar' && method === 'PUT') {
      const me = await authUser(request, env);
      if (!me) return authJson({ error: '还没登录' }, 401);
      const b = await readJsonBody(request) || {};
      const avatar = String(b.avatar == null ? '' : b.avatar).trim();
      if (avatar) {
        if (avatar.length > 200000) return authJson({ error: '头像太大（压缩后不能超过约 200KB）' }, 413);
        if (!/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=\s]+$/.test(avatar)) return authJson({ error: '头像要是 png / jpg / webp 图片' }, 400);
      }
      await env.DB.prepare('UPDATE users SET avatar=? WHERE id=?').bind(avatar || null, me.id).run();
      me.avatar = avatar;
      return authJson({ ok: true, user: publicUser(me) });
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

export default {
  async fetch(request, env) {
    __ENV = env || {};
    const url = new URL(request.url);
    const p = url.pathname.replace(/\/+$/, '');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const authRes = await handleAuth(request, env, p);
    if (authRes) return authRes;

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
