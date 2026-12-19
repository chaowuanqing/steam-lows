// Steam 商店特惠抓取与解析
// 数据源：store.steampowered.com/search/results/?specials=1&infinite=1
// 返回的是带 HTML 列表的 JSON，价格精确到分（data-price-final），币种随 cc 变化。

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CURRENCY_BY_CC = {
  cn: { code: 'CNY', symbol: '¥' },
  us: { code: 'USD', symbol: '$' },
  hk: { code: 'HKD', symbol: 'HK$' },
  tw: { code: 'TWD', symbol: 'NT$' },
  jp: { code: 'JPY', symbol: '¥' },
  eu: { code: 'EUR', symbol: '€' },
  uk: { code: 'GBP', symbol: '£' },
};

export function currencyFor(cc) {
  return CURRENCY_BY_CC[String(cc || 'cn').toLowerCase()] || { code: 'CNY', symbol: '¥' };
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toCents(text) {
  // "¥279.00" / "$19.99" / "HK$ 108.00" / "¥ 1,980" -> cents
  const m = String(text || '').match(/([\d.,]+)/);
  if (!m) return null;
  let raw = m[1];
  // 去掉千分位（同时兼容 1.234,56 这种欧式写法）
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw)) raw = raw.replace(/\./g, '').replace(',', '.');
  else raw = raw.replace(/,/g, '');
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

/** 解析一页搜索结果 HTML，抽出条目
 *  keepUndiscounted=true 时保留没打折的商品（给「全库目录」用，价格取原价）
 */
export function parseItems(html, { keepUndiscounted = false } = {}) {
  const items = [];
  if (!html) return items;
  // 每条以 <a href="https://store.steampowered.com/..."> 开头，appid 就在同一个 <a> 上
  const chunks = html.split('<a href="https://store.steampowered.com/').slice(1);
  for (const c of chunks) {
    const appid = (c.match(/data-ds-appid="(\d+)"/) || [])[1];
    if (!appid) continue; // 只收 App，跳过 bundle / package
    if (!/data-ds-itemkey="App_\d+"/.test(c)) continue;
    // 一条内容到下一个 <a href= 之前（split 已经切好）

    const name = decodeEntities((c.match(/<span class="title">([\s\S]*?)<\/span>/) || [])[1]);
    if (!name) continue;

    const capsule = (c.match(/search_capsule"><img src="([^"]+)"/) || [])[1] || '';
    const discount = Number((c.match(/data-discount="(\d+)"/) || [])[1] || 0);
    if (!discount && !keepUndiscounted) continue; // 特惠列表里只要真在打折的

    const finalAttr = (c.match(/data-price-final="(\d+)"/) || [])[1];
    let finalPrice = finalAttr != null ? Number(finalAttr) : null;
    if (finalPrice == null) {
      const finalText = decodeEntities((c.match(/discount_final_price">([^<]+)</) || [])[1]);
      // 100% 折扣（限时免费领取）在中文页面上显示成「免费」
      finalPrice = /免费|Free/i.test(finalText) ? 0 : toCents(finalText);
    }
    if (finalPrice == null) continue;

    let originalPrice = toCents(decodeEntities((c.match(/discount_original_price">([^<]+)</) || [])[1]));
    if (!originalPrice && discount > 0 && discount < 100) {
      originalPrice = Math.round(finalPrice / (1 - discount / 100));
    }
    if (!originalPrice) originalPrice = finalPrice; // 没打折时原价就是现价

    const reviewHtml = decodeEntities(
      (c.match(/search_review_summary[^>]*data-tooltip-html="([^"]*)"/) || [])[1] || ''
    );
    const reviewText = (reviewHtml.split('<br')[0] || '').trim();
    const reviewPercent = Number((reviewHtml.match(/(\d+)%/) || [])[1] || 0) || null;
    const reviewCount =
      Number(
        ((reviewHtml.match(/此游戏的\s*([\d,]+)\s*篇用户评测/) ||
          reviewHtml.match(/of the ([\d,]+) user reviews/)) || [])[1]?.replace(/,/g, '') || 0
      ) || null;

    const release = decodeEntities((c.match(/search_released responsive_secondrow">([\s\S]*?)<\/div>/) || [])[1]);

    items.push({
      appid: Number(appid),
      name,
      capsule,
      discount,
      finalPrice,
      originalPrice,
      reviewPercent,
      reviewCount,
      reviewText: reviewText || '',
      release,
    });
  }
  return items;
}

async function fetchWithRetry(url, { tries = 4, timeoutMs = 30000, signal, onStatus } = {}) {
  let lastErr;
  for (let t = 0; t < tries; t++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs);
    const onAbort = () => ctrl.abort(new Error('aborted'));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': UA,
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          Accept: 'application/json,text/html;q=0.9,*/*;q=0.8',
          'Accept-Encoding': 'gzip, deflate, br',
        },
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const e = new Error('HTTP ' + res.status);
        e.status = res.status;
        throw e;
      }
      return await res.text();
    } catch (e) {
      lastErr = e;
      if (signal?.aborted) throw e;
      // 被限流就多等一会儿
      const wait = e.status === 429 || e.status === 503 ? 4000 * (t + 1) : 700 * (t + 1);
      if (onStatus) onStatus(e);
      await new Promise((r) => setTimeout(r, wait));
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }
  throw lastErr || new Error('fetch failed');
}

export async function fetchSearchPage({ start, count = 100, cc = 'cn', lang = 'schinese', signal, onStatus, maxPrice = '', tags = '', category1 = '', keepUndiscounted = false, supportedLang = '', publisher = '', developer = '' }) {
  const url =
    'https://store.steampowered.com/search/results/?query&start=' +
    start +
    '&count=' + count +
    (keepUndiscounted ? '' : '&specials=1') +
    (maxPrice ? '&maxprice=' + encodeURIComponent(maxPrice) : '') +
    (tags ? '&tags=' + encodeURIComponent(tags) : '') +
    (category1 ? '&category1=' + encodeURIComponent(category1) : '') +
    (publisher ? '&publisher=' + encodeURIComponent(publisher) : '') +
    (developer ? '&developer=' + encodeURIComponent(developer) : '') +
    (supportedLang ? '&supportedlang=' + encodeURIComponent(supportedLang) : '') +
    '&infinite=1&cc=' + encodeURIComponent(cc) +
    '&l=' + encodeURIComponent(lang);
  const text = await fetchWithRetry(url, { signal, tries: 5, onStatus });
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Steam 返回的不是 JSON（可能被限流），稍后重试');
  }
  if (!json || json.success !== 1) throw new Error('Steam 搜索接口返回异常');
  return {
    total: Number(json.total_count || 0),
    html: json.results_html || '',
    items: parseItems(json.results_html || '', { keepUndiscounted }),
  };
}

/**
 * 抓「全量游戏目录」：category1=998（只要游戏，不含 DLC/原声/软件），**不管打不打折**。
 * 约 19 万条 / 1900+ 页，必须支持断点续跑（onCheckpoint 每 N 页回调一次，调用方负责落盘）。
 */
export async function fetchFullCatalog({
  cc = 'cn',
  lang = 'schinese',
  maxPages = 2400,
  concurrency = 3,
  onProgress,
  onCheckpoint,
  checkpointEvery = 200,
} = {}) {
  const count = 100;
  const first = await fetchSearchPage({ start: 0, count, cc, lang, category1: '998', keepUndiscounted: true });
  const byId = new Map();
  for (const it of first.items) byId.set(it.appid, it);
  const total = first.total || 0;
  const pages = Math.min(maxPages, Math.max(1, Math.ceil(total / count)));
  console.log(`全量目录：Steam 说 ${total} 个游戏 → ${pages} 页`);

  let next = 1;
  let done = 1;
  let consecutiveFail = 0;
  let stopped = false;
  const errors = [];

  async function worker() {
    while (!stopped) {
      const p = next++;
      if (p >= pages) return;
      try {
        // 限流友好的节奏：3 路并发 + 每个请求之间歇一下
        await new Promise((r) => setTimeout(r, 250 + Math.random() * 300));
        const page = await fetchSearchPage({ start: p * count, count, cc, lang, category1: '998', keepUndiscounted: true });
        for (const it of page.items) byId.set(it.appid, it);
        consecutiveFail = 0;
      } catch (e) {
        consecutiveFail++;
        errors.push(`p${p}: ${e.message}`);
        if (consecutiveFail >= 10) {
          stopped = true;
          errors.push('aborted: 连续 10 页失败，多半被 Steam 限流，先落盘再说');
          return;
        }
      }
      done++;
      if (onProgress) onProgress({ done, total: pages, found: byId.size });
      if (onCheckpoint && done % checkpointEvery === 0) {
        try {
          await onCheckpoint([...byId.values()]);
        } catch (e) {
          errors.push('checkpoint: ' + e.message);
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
  return { items: [...byId.values()], total, pages, stopped, errors: errors.slice(0, 20), requested: pages };
}

/**
 * 抓「全库目录」：某个 Steam 标签下的所有游戏，**不管打不打折**。
 * 用来让搜索能搜到原价游戏（雷达只放特惠，但用户想搜什么都能搜到）。
 */
export async function fetchTagCatalog({ tags, cc = 'cn', lang = 'schinese', maxPages = 400, signal, onProgress, supportedLang = '', publisher = '', developer = '' } = {}) {
  const count = 100;
  const byId = new Map();
  let total = 0;
  for (let p = 0; p < maxPages; p++) {
    if (signal?.aborted) break;
    const page = await fetchSearchPage({ start: p * count, count, cc, lang, signal, tags, keepUndiscounted: true, supportedLang, publisher, developer });
    total = page.total || total;
    for (const it of page.items) byId.set(it.appid, it);
    if (onProgress) onProgress({ phase: 'catalog', tag: tags, done: p + 1, total: Math.max(1, Math.ceil(total / count)), found: byId.size });
    if (page.items.length < count) break;
    await new Promise((r) => setTimeout(r, 500 + Math.random() * 400));
  }
  return { items: [...byId.values()], total };
}

/**
 * 按 Steam 标签抓一批特惠的 appid（用来给「galgame 分区」打标记）。
 * Visual Novel 的标签 id 是 3799。只关心有没有，不关心价格。
 */
export async function fetchTaggedAppids({ tags, cc = 'cn', lang = 'schinese', maxPages = 15, signal, onProgress } = {}) {
  const count = 100;
  const appids = new Set();
  let total = 0;
  for (let p = 0; p < maxPages; p++) {
    if (signal?.aborted) break;
    const page = await fetchSearchPage({ start: p * count, count, cc, lang, signal, tags });
    total = page.total || total;
    for (const it of page.items) appids.add(it.appid);
    if (onProgress) onProgress({ phase: 'tag', tag: tags, done: p + 1, total: Math.max(1, Math.ceil(total / count)), found: appids.size });
    if (page.items.length < count) break;
    await new Promise((r) => setTimeout(r, 500 + Math.random() * 300));
  }
  return { appids, total };
}

/**
 * 抓全量特惠
 * @param {{cc?:string, lang?:string, maxPages?:number, concurrency?:number, onProgress?:Function, signal?:AbortSignal}} opt
 */
export async function fetchSpecials(opt = {}) {
  const {
    cc = 'cn',
    lang = 'schinese',
    maxPages = 0,
    concurrency = 2,
    onProgress = () => {},
    signal,
  } = opt;

  const count = 100;
  // ★ 只抓「游戏」(category1=998)：不抓 DLC / 原声 / 视频 / 软件。
  // 大促期间全量 specials 约 11 万条（约 1100 页），只算游戏约 6.7 万条，
  // 少三成请求量，雷达里也不会冒出原声带和扩展包。
  const first = await fetchSearchPage({ start: 0, count, cc, lang, signal, category1: '998' });
  const all = new Map();
  for (const it of first.items) all.set(it.appid, it);

  const total = first.total;
  const totalPages = Math.max(1, Math.ceil(total / count));
  const pages = maxPages > 0 ? Math.min(totalPages, maxPages) : totalPages;
  onProgress({ phase: 'fetch', done: 1, total: pages, found: all.size });

  let next = 1;
  let done = 1;
  const failed = [];
  const errors = [];

  async function fetchOne(p) {
    // 大促期间特惠条目会从 ~1 万涨到 ~10 万（约 1000 页）：每页等 0.5-1 秒串行会超过 40 分钟。
    // 缩短单页间隔 + 多路并发（由调用方传 concurrency），失败仍走下面的重试逻辑。
    await new Promise((r) => setTimeout(r, 250 + Math.random() * 300));
    const page = await fetchSearchPage({ start: p * count, count, cc, lang, signal, category1: '998' });
    for (const it of page.items) if (!all.has(it.appid)) all.set(it.appid, it);
  }

  let consecutiveFail = 0;
  let stopped = false;

  async function worker() {
    while (!stopped) {
      const p = next++;
      if (p >= pages) return;
      if (signal?.aborted) return;
      try {
        await fetchOne(p);
        consecutiveFail = 0;
      } catch (e) {
        failed.push(p);
        errors.push(`p${p}: ${e.message}`);
        consecutiveFail++;
        onProgress({ phase: 'fetch-error', page: p, message: e.message });
        // 连续失败说明多半被 Steam 拦了，别再硬刷
        if (consecutiveFail >= 6) {
          stopped = true;
          errors.push('aborted: 连续 6 次连不上 Steam，可能被限流，先停下来');
          return;
        }
      }
      done++;
      onProgress({ phase: 'fetch', done, total: pages, found: all.size });
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));

  // 第二轮：把失败的页逐个补回来（这次慢一点、串行）
  if (failed.length && !signal?.aborted && !stopped) {
    onProgress({ phase: 'retry', done: 0, total: failed.length, found: all.size });
    const again = [];
    let i = 0;
    for (const p of failed.sort((a, b) => a - b)) {
      if (signal?.aborted) break;
      try {
        await new Promise((r) => setTimeout(r, 800));
        const page = await fetchSearchPage({ start: p * count, count, cc, lang, signal, category1: '998' });
        for (const it of page.items) if (!all.has(it.appid)) all.set(it.appid, it);
      } catch (e) {
        again.push(p);
        errors.push(`retry p${p}: ${e.message}`);
      }
      i++;
      onProgress({ phase: 'retry', done: i, total: failed.length, found: all.size });
    }
    failed.length = 0;
    failed.push(...again);
  }

  // 单独再扫一遍「限时免费」：喜加一不一定出现在普通特惠列表里
  const freePromos = [];
  if (!stopped && !signal?.aborted) {
    try {
      for (let p = 0; p < 2; p++) {
        const page = await fetchSearchPage({ start: p * 50, count: 50, cc, lang, signal, maxPrice: 'free', category1: '998' });
        for (const it of page.items) {
          if (!all.has(it.appid)) {
            all.set(it.appid, it);
            freePromos.push(it);
          }
        }
        if (page.items.length < 50) break;
      }
    } catch (e) {
      errors.push('free promos: ' + e.message);
    }
  }

  return {
    total,
    items: [...all.values()],
    freePromos,
    pages,
    failedPages: failed.length,
    stopped,
    errors: errors.slice(0, 20),
    currency: currencyFor(cc),
    cc,
  };
}
