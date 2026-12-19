// 价格档案引擎：抓取 → 归档 → 分类（新史低 / 平史低 / 史低 / 接近史低）
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { fetchSpecials, fetchTaggedAppids, currencyFor } from './steam.mjs';
import * as itad from './itad.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 查询逻辑和静态站共用一份（public/query.js），避免"本地能搜到、线上搜不到"
const require = createRequire(import.meta.url);
const Q = require('../public/query.js');

export const ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT, 'data');
const ARCHIVE_FILE = path.join(DATA_DIR, 'archive.json');
const LATEST_FILE = path.join(DATA_DIR, 'latest.json');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const WEEKLY_DIR = path.join(DATA_DIR, 'weekly');

const DEFAULT_CONFIG = {
  cc: 'cn',
  lang: 'schinese',
  refreshHours: 6,
  maxPages: 0, // 0 = 全量
  port: 8787,
  itadKey: '', // 可选：IsThereAnyDeal API key（填了详情页会额外查权威史低）
  autoRefresh: true,
};

function ensureDirs() {
  for (const d of [DATA_DIR, WEEKLY_DIR]) fs.mkdirSync(d, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, obj) {
  ensureDirs();
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
  fs.renameSync(tmp, file);
}

// ---------- 配置 ----------
export function loadConfig() {
  const cfg = { ...DEFAULT_CONFIG, ...readJson(CONFIG_FILE, {}) };
  if (!fs.existsSync(CONFIG_FILE)) writeJsonAtomic(CONFIG_FILE, cfg);
  itad.init(cfg);
  return cfg;
}

export function saveConfig(patch) {
  const cfg = { ...loadConfig(), ...patch };
  // 白名单 + 收敛
  const next = {
    cc: String(cfg.cc || 'cn').toLowerCase().slice(0, 4),
    lang: String(cfg.lang || 'schinese').slice(0, 16),
    refreshHours: Math.min(48, Math.max(1, Number(cfg.refreshHours) || 6)),
    maxPages: Math.max(0, Number(cfg.maxPages) || 0),
    port: Math.min(65535, Math.max(1024, Number(cfg.port) || 8787)),
    itadKey: String(cfg.itadKey || '').trim().slice(0, 120),
    itadCountry: String(cfg.itadCountry || cfg.cc || 'cn').toLowerCase().slice(0, 4),
    autoRefresh: cfg.autoRefresh !== false,
  };
  writeJsonAtomic(CONFIG_FILE, next);
  return next;
}

// ---------- 档案 ----------
export function loadArchive() {
  const cur = currencyFor(loadConfig().cc);
  const a = readJson(ARCHIVE_FILE, null);
  if (!a) {
    return {
      version: 1,
      currency: cur.code,
      currencySymbol: cur.symbol,
      firstAt: null,
      lastAt: null,
      refreshes: 0,
      games: {},
    };
  }
  if (a.currency !== cur.code) {
    // 币种切换：旧档案保留成备份，重新开档，避免把 ¥ 和 $ 混在一起比
    const backup = ARCHIVE_FILE.replace(/\.json$/, `.${a.currency}.bak.json`);
    try {
      fs.renameSync(ARCHIVE_FILE, backup);
    } catch {}
    return {
      version: 1,
      currency: cur.code,
      currencySymbol: cur.symbol,
      firstAt: null,
      lastAt: null,
      refreshes: 0,
      games: {},
    };
  }
  return a;
}

function saveArchive(a) {
  writeJsonAtomic(ARCHIVE_FILE, a);
}

// ---------- 内存快照 ----------
const mem = {
  archive: null,
  latest: null,
  state: null,
  refresh: { running: false, startedAt: 0, phase: '', done: 0, total: 0, found: 0, error: null },
  listeners: new Set(),
};

function broadcast(evt) {
  mem.refresh = { ...mem.refresh, ...evt };
  for (const fn of mem.listeners) {
    try {
      fn(mem.refresh);
    } catch {}
  }
}

export function onRefreshProgress(fn) {
  mem.listeners.add(fn);
  return () => mem.listeners.delete(fn);
}

function getArchive() {
  if (!mem.archive) mem.archive = loadArchive();
  return mem.archive;
}

function getLatest() {
  if (!mem.latest) {
    mem.latest = readJson(LATEST_FILE, null);
  }
  return mem.latest;
}

export function getState() {
  const cfg = loadConfig();
  const a = getArchive();
  const latest = getLatest();
  const days = a.firstAt ? Math.max(1, Math.floor((Date.now() - a.firstAt) / 86400000) + 1) : 0;
  // 口径和列表一致：同名去重后再数
  const counts = Q.counts(latest ? deriveAll(latest) : []);
  return {
    updatedAt: latest?.updatedAt || null,
    currency: a.currency,
    currencySymbol: a.currencySymbol,
    archive: {
      firstAt: a.firstAt,
      days,
      refreshes: a.refreshes,
      gamesTracked: Object.keys(a.games).length,
    },
    counts,
    totalSpecials: latest?.items?.length || 0,
    refresh: mem.refresh,
    config: { cc: cfg.cc, refreshHours: cfg.refreshHours, autoRefresh: cfg.autoRefresh, hasItadKey: !!cfg.itadKey },
  };
}

// ---------- 分类 ----------
const WEEK = 7 * 86400000;
const ITAD_RECENT = 14 * 86400000;

/**
 * 有 ITAD 史低时，用它覆盖档案判定（更权威：真·历史最低 + 发生时间）
 * 没配 key / 没查到 → 原样返回
 */
let itadVersion = 0;
let derivedCache = { key: null, items: null };

/** 把 ITAD 史低覆盖到列表上（带缓存，刷新数据或补到新史低时才重算） */
function deriveAll(latest) {
  const a = getArchive();
  const key = String(latest.updatedAt) + ':' + itadVersion + ':' + (a.refreshes || 0);
  if (derivedCache.items && derivedCache.key === key && derivedCache.items.length === latest.items.length) {
    return derivedCache.items;
  }
  const now = Date.now();
  const items = latest.items.map((it) => applyItad(it, a.games[it.appid], now));
  derivedCache = { key, items };
  return items;
}

function applyItad(it, entry, now) {
  if (!entry || entry.itadLow == null) return it;
  const price = it.finalPrice;
  let base = entry.itadLow;
  let baseAt = entry.itadLowAt || null;
  let src = 'itad';
  if (entry.low != null && entry.low < base) {
    base = entry.low;
    baseAt = entry.lowAt || null;
    src = 'archive';
  }
  let status = 'normal';
  let atLow = false;
  if (price < base) {
    status = 'newLow';
    atLow = true;
    base = price;
    baseAt = now;
    src = 'itad';
  } else if (price === base) {
    atLow = true;
    if (src === 'itad') status = baseAt && now - baseAt < ITAD_RECENT ? 'newLow' : 'tieLow';
    else status = 'tieLow';
  } else if (price <= Math.round(base * 1.1)) {
    status = 'nearLow';
  }
  return { ...it, status, atLow, low: base, lowAt: baseAt, lowSource: src };
}

export function itadStatus() {
  const a = getArchive();
  let n = 0;
  for (const g of Object.values(a.games)) if (g.itadLow != null) n++;
  return { ...itad.status(), gamesWithLow: n };
}

/** 给一批游戏补 ITAD 史低（写回档案，落盘做了节流） */
let archiveDirty = false;
let saveTimer = null;
function persistArchiveSoon() {
  archiveDirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!archiveDirty) return;
    archiveDirty = false;
    try {
      saveArchive(getArchive());
    } catch (e) {
      console.error('[archive] 保存失败', e.message);
    }
  }, 15000);
}

export async function enrichNow(appids, { budget = 24 } = {}) {
  const cfg = loadConfig();
  if (!cfg.itadKey) return { ok: false, reason: 'no-key' };
  const a = getArchive();
  const r = await itad.enrichGames(appids, a, { budget });
  if (!r.skipped) {
    mem.archive = a;
    itadVersion++;
    persistArchiveSoon();
  }
  return { ok: !r.errors.length, ...r };
}

export function flushArchive() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  archiveDirty = false;
  saveArchive(getArchive());
}

function isoWeekKey(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function classify(prev, item, now) {
  const price = item.finalPrice;
  if (!prev || prev.low == null) {
    return { status: 'first', low: price, lowAt: now, atLow: false, isNew: true };
  }
  const newEpisode = (prev.missed || 0) > 0; // 上一轮它不在特惠里 → 这是新的一场特惠
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  // 这个最低价至少"跨天"存在过，或者中间断过特惠，才算可信的史低
  const verified = newEpisode || (prev.lowAt || 0) < midnight.getTime();
  if (price < prev.low) {
    return { status: 'newLow', low: price, lowAt: now, atLow: true, isNew: true };
  }
  if (price === prev.low) {
    return {
      status: newEpisode ? 'tieLow' : 'normal', // 同一场特惠里没变，不算"新的平史低"
      low: prev.low,
      lowAt: prev.lowAt,
      atLow: verified,
      isNew: newEpisode,
    };
  }
  if (price <= Math.round(prev.low * 1.1)) {
    return { status: 'nearLow', low: prev.low, lowAt: prev.lowAt, atLow: false, isNew: newEpisode };
  }
  return { status: 'normal', low: prev.low, lowAt: prev.lowAt, atLow: false, isNew: newEpisode };
}

/** 执行一次全量刷新，返回概要 */
export async function refreshOnce({ trigger = 'manual', maxPages } = {}) {
  if (mem.refresh.running) return { ok: false, busy: true, message: '已经有刷新任务在跑' };
  const cfg = loadConfig();
  const startedAt = Date.now();
  mem.refresh = { running: true, startedAt, phase: 'starting', done: 0, total: 0, found: 0, error: null };

  try {
    const res = await fetchSpecials({
      cc: cfg.cc,
      lang: cfg.lang,
      maxPages: maxPages ?? cfg.maxPages,
      // 3 路并发：大促 ~1000 页时约 10 分钟（串行要 40+ 分钟，Pages 会超时）
      concurrency: 3,
      onProgress: (p) => broadcast(p),
    });
    if (!res.items.length) {
      throw new Error('一个特惠都没抓到：Steam 暂时连不上，等几分钟再刷新');
    }

    // galgame 分区：必须「视觉小说(3799) + Anime(4085)」两个标签同时命中。
    // 只按 3799 的话，欧美 AVG / 解谜 / 点选冒险 / 同人拼图都会被当成 galgame（用户反馈过）。
    let galAppids = new Set();
    const prevGal = new Set(((getLatest() || {}).items || []).filter((x) => x.gal).map((x) => x.appid));
    try {
      broadcast({ phase: 'archive', message: '正在标记 galgame 分区' });
      const gal = await fetchTaggedAppids({
        // 视觉小说 + Anime + 恋爱模拟。探针实测：Steam 搜索接口根本不认负标签
        //（tags=-19 和 excludedtags 都无效），只能靠再加正向标签收窄；
        // 3799+4085+9551 的前 300 条里已经看不到 Ghost Trick / 苍翼 / 夜下降生 这类
        tags: '3799,4085,9551',
        cc: cfg.cc,
        lang: cfg.lang,
        maxPages: 15,
        onProgress: (p) => broadcast(p),
      });
      const found = gal.appids || new Set();
      // 兜底：标签组合万一被 Steam 改了语义（或接口抽风），命中的 appid 会一下子缩水很多，
      // 这时候宁可沿用上一轮的标记，也不能把整个 galgame 分区清空。
      if (found.size < 5 || (prevGal.size > 80 && found.size < prevGal.size * 0.15)) {
        console.warn('[gal] 本轮只标记到 ' + found.size + ' 个（上一轮 ' + prevGal.size + ' 个），先沿用上一轮');
        galAppids = prevGal;
      } else {
        galAppids = found;
      }
    } catch (e) {
      console.error('[gal] 标签抓取失败，本轮回退到上一次的标记', e.message);
      for (const it of getLatest()?.items || []) if (it.gal) galAppids.add(it.appid);
    }

    broadcast({ phase: 'archive', message: `抓到 ${res.items.length} 个特惠，正在归档` });

    const a = getArchive();
    if (!a.firstAt) a.firstAt = startedAt;
    const now = Date.now();
    const games = a.games;
    const items = [];
    const newLowThisRun = [];
    const touched = new Set();

    for (const it of res.items) {
      const prev = games[it.appid];
      const prevLow = prev && prev.low != null ? prev.low : null;
      const cls = classify(prev, it, now);
      const entry = prev || { name: it.name, firstSeen: now, low: null, lowAt: null };
      entry.name = it.name;
      entry.lastSeen = now;
      entry.seen = (entry.seen || 0) + 1;
      entry.lastPrice = it.finalPrice;
      entry.lastAt = now;
      entry.basePrice = Math.max(entry.basePrice || 0, it.originalPrice || 0);
      entry.maxDiscount = Math.max(entry.maxDiscount || 0, it.discount || 0);
      if (entry.low == null || it.finalPrice < entry.low) {
        entry.low = it.finalPrice;
        entry.lowAt = now;
        entry.lowDiscount = it.discount;
      }
      // 价格点（每天最多一个点，保留最近 240 天）
      const points = entry.points || (entry.points = []);
      const lastPt = points[points.length - 1];
      const today = new Date(now).toISOString().slice(0, 10);
      if (!lastPt || lastPt[0].slice(0, 10) !== today) points.push([new Date(now).toISOString(), it.finalPrice, it.discount]);
      else points[points.length - 1] = [lastPt[0], it.finalPrice, it.discount];
      if (points.length > 240) points.splice(0, points.length - 240);
      entry.missed = 0;
      entry.gal = galAppids.has(it.appid) ? 1 : 0;
      games[it.appid] = entry;
      touched.add(it.appid);

      const out = {
        appid: it.appid,
        name: it.name,
        capsule: (it.capsule || '').replace('capsule_231x87', 'header'),
        discount: it.discount,
        finalPrice: it.finalPrice,
        originalPrice: it.originalPrice || entry.basePrice || 0,
        reviewPercent: it.reviewPercent,
        reviewCount: it.reviewCount,
        reviewText: it.reviewText,
        release: it.release,
        low: cls.low,
        lowAt: cls.lowAt,
        prevLow,
        lowDiscount: entry.lowDiscount || null,
        status: cls.status,
        atLow: cls.atLow,
        isNew: cls.isNew,
        seen: entry.seen,
        firstSeen: entry.firstSeen,
        historyCount: points.length,
        gal: entry.gal || 0,
      };
      items.push(out);
      if (cls.status === 'newLow') newLowThisRun.push(out);
    }

    // 这轮没出现在特惠里的游戏：记一次"缺席"，下次再见到就算新的一场特惠。
    // 只有完整抓取（没漏页、没被限流打断）才算数，否则缺席是假的。
    const complete = !res.stopped && (res.failedPages || 0) === 0 && res.pages >= Math.ceil(res.total / 100);
    if (complete) {
      for (const [id, g] of Object.entries(games)) {
        if (!touched.has(Number(id))) g.missed = (g.missed || 0) + 1;
      }
    }

    a.lastAt = now;
    a.refreshes = (a.refreshes || 0) + 1;
    a.currency = res.currency.code;
    a.currencySymbol = res.currency.symbol;
    saveArchive(a);

    // 按「值不值得看」排序：新史低 → 折扣力度 → 折后价
    // 如果这轮没抓全，就把上一次的快照并进来，别让列表突然少一大半
    let merged = items;
    if (!complete) {
      const prevLatest = getLatest();
      if (prevLatest?.items?.length) {
        const map = new Map(prevLatest.items.map((i) => [i.appid, i]));
        for (const it of items) map.set(it.appid, it);
        merged = [...map.values()];
      }
    }
    const rank = { newLow: 0, tieLow: 1, nearLow: 2, first: 3, normal: 4 };
    merged.sort(
      (x, y) =>
        (rank[x.status] ?? 9) - (rank[y.status] ?? 9) ||
        y.discount - x.discount ||
        x.finalPrice - y.finalPrice
    );

    const latest = {
      updatedAt: now,
      partial: !complete,
      currency: res.currency.code,
      currencySymbol: res.currency.symbol,
      total: merged.length,
      source: 'store.steampowered.com/search?specials=1&cc=' + cfg.cc,
      items: merged,
    };
    writeJsonAtomic(LATEST_FILE, latest);
    mem.latest = latest;
    mem.archive = a;

    // 每周成交记录
    const wk = isoWeekKey(new Date(now));
    const weekFile = path.join(WEEKLY_DIR, wk + '.json');
    const week = readJson(weekFile, { week: wk, createdAt: now, newLows: [] });
    const seenIds = new Set(week.newLows.map((x) => x.appid));
    for (const x of newLowThisRun) {
      if (seenIds.has(x.appid)) continue;
      week.newLows.push({
        appid: x.appid,
        name: x.name,
        at: now,
        price: x.finalPrice,
        currency: res.currency.code,
        discount: x.discount,
        prevLow: (() => {
          const g = a.games[x.appid];
          const pts = (g?.points || []).slice(0, -1);
          return pts.length ? Math.min(...pts.map((p) => p[1])) : null;
        })(),
      });
    }
    week.updatedAt = now;
    writeJsonAtomic(weekFile, week);

    const state = {
      lastRefreshAt: now,
      durationMs: now - startedAt,
      trigger,
      fetched: res.items.length,
      pages: res.pages,
    };
    writeJsonAtomic(STATE_FILE, state);

    broadcast({ running: false, phase: 'done', done: 1, total: 1, found: res.items.length, finishedAt: now });
    return {
      ok: true,
      fetched: res.items.length,
      failedPages: res.failedPages || 0,
      partial: !complete,
      newLow: newLowThisRun.length,
      durationMs: now - startedAt,
      week: wk,
    };
  } catch (e) {
    broadcast({ running: false, phase: 'error', error: String(e && e.message ? e.message : e) });
    return { ok: false, error: String(e && e.message ? e.message : e) };
  }
}

// ---------- 查询 ----------
export function queryList(params = {}) {
  const latest = getLatest();
  if (!latest) {
    return { items: [], total: 0, page: 1, pageSize: 48, updatedAt: null, empty: true };
  }
  // 去重 / 页签 / 中文+模糊搜索 / 排序 全在 public/query.js（和静态站共用）
  const r = Q.query({
    items: deriveAll(latest),
    tab: params.tab || 'deals',
    q: params.q || '',
    sort: params.sort || 'smart',
    minDiscount: params.minDiscount || 0,
    maxPrice: params.maxPrice || 0,
    onlyWithLow: params.onlyWithLow === true || params.onlyWithLow === '1',
    page: params.page,
    pageSize: params.pageSize,
  });
  return {
    items: r.items,
    total: r.total,
    page: r.page,
    pageSize: r.pageSize,
    updatedAt: latest.updatedAt,
    currency: latest.currency,
    currencySymbol: latest.currencySymbol,
  };
}

/** 目录缓存：data/catalog.json 只在第一次搜索落空时读一次 */
let catalogCache = null;

/**
 * 全库目录搜索（兜底用）：雷达只放特惠，这里能搜到**没在打折**的游戏。
 * 数据来自 scripts/build-catalog.mjs（Visual Novel 全库）。
 */
export function searchCatalog(keyword, limit = 12) {
  const q = String(keyword || '').trim();
  const empty = { items: [], total: 0, updatedAt: null };
  if (!q) return empty;
  if (catalogCache === null) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'catalog.json'), 'utf8'));
      // 紧凑行格式 "appid|名字|价格"；预归一化那一套和浏览器共用（Q.prepareCatalog）
      const rows = (raw.items || []).filter((x) => typeof x === 'string');
      catalogCache = Q.prepareCatalog(rows);
      catalogCache.updatedAt = raw.updatedAt || null;
    } catch {
      catalogCache = { n: 0, lines: [], appids: new Int32Array(0), norms: [], names: [], prices: [], updatedAt: null };
    }
  }
  if (!catalogCache.n) return empty;
  const items = Q.searchCatalogIndex(catalogCache, q, Math.max(1, Math.min(50, limit)));
  return { items, total: items.length, updatedAt: catalogCache.updatedAt };
}

export function getGame(appid) {
  const latest = getLatest();
  const a = getArchive();
  const entry = a.games[Number(appid)];
  let item = latest?.items?.find((x) => x.appid === Number(appid)) || null;
  if (item) item = applyItad(item, entry, Date.now());
  if (!item && !entry) return null;
  return {
    item: item || null,
    history: entry?.points || [],
    stat: entry
      ? {
          firstSeen: entry.firstSeen,
          seen: entry.seen,
          low: entry.low,
          lowAt: entry.lowAt,
          lowDiscount: entry.lowDiscount,
          maxDiscount: entry.maxDiscount,
          basePrice: entry.basePrice,
          itadLow: entry.itadLow ?? null,
          itadLowAt: entry.itadLowAt ?? null,
          itadLowShop: entry.itadLowShop ?? null,
          itadAt: entry.itadAt ?? null,
        }
      : null,
    currency: latest?.currency || a.currency,
    currencySymbol: latest?.currencySymbol || a.currencySymbol,
  };
}

export function getWeeklyList(weekKey) {
  ensureDirs();
  const files = fs.existsSync(WEEKLY_DIR) ? fs.readdirSync(WEEKLY_DIR).filter((f) => f.endsWith('.json')) : [];
  if (weekKey) {
    const f = path.join(WEEKLY_DIR, String(weekKey).replace(/[^\w-]/g, '') + '.json');
    return readJson(f, null);
  }
  const weeks = files
    .sort()
    .reverse()
    .map((f) => readJson(path.join(WEEKLY_DIR, f), null))
    .filter(Boolean);
  return { weeks: weeks.slice(0, 12) };
}

export function exportCsv() {
  const latest = getLatest();
  if (!latest) return 'appid,name,discount,finalPrice,originalPrice,status\n';
  const head = 'appid,name,discount_percent,final_price,original_price,low_price,status,low_at\n';
  const cur = (c) => (c / 100).toFixed(2);
  return (
    head +
    latest.items
      .map(
        (it) =>
          `${it.appid},"${String(it.name).replace(/"/g, '""')}",${it.discount},${cur(it.finalPrice)},${cur(
            it.originalPrice
          )},${cur(it.low ?? 0)},${it.status},${it.lowAt ? new Date(it.lowAt).toISOString() : ''}`
      )
      .join('\n')
  );
}

export function isStale() {
  const cfg = loadConfig();
  const latest = getLatest();
  if (!latest) return true;
  return Date.now() - latest.updatedAt > cfg.refreshHours * 3600 * 1000;
}

export function refreshStatus() {
  return mem.refresh;
}
