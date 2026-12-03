// IsThereAnyDeal 接入：查某款游戏在 Steam 商店的「历史最低价」
// 需要免费 API key：https://isthereanydeal.com/apps/my/ 注册后拿到
// ITAD 的 price.amount 是所在地区（country）的货币金额（元），这里统一转成分

const BASE = 'https://api.isthereanydeal.com';
const STEAM_SHOP_ID = 61; // ITAD 里 Steam 商店的 id

let CFG = { key: '', country: 'CN' };

export function init(cfg = {}) {
  CFG = {
    key: String(cfg.itadKey || '').trim(),
    country: String(cfg.itadCountry || cfg.cc || 'CN').toUpperCase().replace('UK', 'GB'),
  };
  return CFG;
}

export function hasKey() {
  return !!CFG.key;
}

export function status() {
  return { hasKey: !!CFG.key, country: CFG.country };
}

class Limiter {
  constructor(gapMs = 650) {
    this.gap = gapMs;
    this.last = 0;
  }
  async wait() {
    const d = this.last + this.gap - Date.now();
    if (d > 0) await new Promise((r) => setTimeout(r, d));
    this.last = Date.now();
  }
}
const limiter = new Limiter();

async function call(method, path, body, retries = 2) {
  if (!CFG.key) throw new Error('NO_KEY');
  const url = BASE + path + (path.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(CFG.key);
  for (let t = 0; t <= retries; t++) {
    await limiter.wait();
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'steam-lows/1.0 (personal use)' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      if (res.status === 401 || res.status === 403) {
        const err = new Error('KEY_INVALID');
        err.detail = text.slice(0, 200);
        throw err;
      }
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 3000 * (t + 1)));
        continue;
      }
      if (!res.ok) {
        const err = new Error('HTTP ' + res.status);
        err.detail = text.slice(0, 200);
        throw err;
      }
      return JSON.parse(text);
    } catch (e) {
      if (e.message === 'KEY_INVALID' || e.message === 'NO_KEY') throw e;
      if (t === retries) throw e;
      await new Promise((r) => setTimeout(r, 1200 * (t + 1)));
    }
  }
}

/** Steam appid → ITAD game id（UUID） */
export async function lookupByAppid(appid) {
  const j = await call('GET', '/games/lookup/v1?appid=' + encodeURIComponent(appid));
  if (!j || !j.found || !j.game || !j.game.id) return null;
  return { id: j.game.id, title: j.game.title };
}

/** 批量查历史最低价 → { [itadId]: {price, currency, cut, at, shop} } */
export async function historyLow(itadIds) {
  if (!itadIds.length) return {};
  const body = itadIds.map((id) => ({ id, country: CFG.country, shops: [STEAM_SHOP_ID], since: null }));
  const arr = await call('POST', '/games/historylow/v1', body);
  const out = {};
  for (const row of Array.isArray(arr) ? arr : []) {
    const low = row && row.low;
    if (!low || !low.price) continue;
    const amount = Number(low.price.amount);
    if (!Number.isFinite(amount)) continue;
    out[row.id] = {
      price: Math.round(amount * 100),
      currency: low.price.currency || 'CNY',
      cut: Number(low.cut) || 0,
      at: low.timestamp ? Date.parse(low.timestamp) : null,
      shop: 'Steam',
    };
  }
  return out;
}

/**
 * 给一批 appid 补史低：结果写进 archive.games[appid].itadLow，已缓存的跳过
 * @param {number[]} appids
 * @param {{games: Record<string, any>}} archive
 */
export async function enrichGames(appids, archive, { maxAgeDays = 7, budget = 24 } = {}) {
  const result = { checked: 0, found: 0, errors: [], skipped: true };
  if (!CFG.key) return result;
  const now = Date.now();
  const todo = [];
  for (const appid of appids) {
    const g = archive.games[appid];
    if (!g) continue;
    if (g.itadAt && now - g.itadAt < maxAgeDays * 86400000) continue;
    todo.push(appid);
    if (todo.length >= budget) break;
  }
  if (!todo.length) return result;
  result.skipped = false;

  for (const appid of todo) {
    const g = archive.games[appid];
    try {
      const hit = await lookupByAppid(appid);
      result.checked++;
      g.itadAt = now;
      if (hit) {
        g.itadId = hit.id;
        result.found++;
      } else {
        g.itadMissing = true;
      }
    } catch (e) {
      result.errors.push(`lookup ${appid}: ${e.message}`);
      if (e.message === 'KEY_INVALID' || e.message === 'NO_KEY') break;
    }
  }

  const ids = todo.map((a) => archive.games[a]?.itadId).filter(Boolean);
  if (ids.length) {
    try {
      const lows = await historyLow(ids);
      for (const appid of todo) {
        const g = archive.games[appid];
        if (!g || !g.itadId || !lows[g.itadId]) continue;
        const l = lows[g.itadId];
        g.itadLow = l.price;
        g.itadLowAt = l.at;
        g.itadLowShop = l.shop;
        g.itadCurrency = l.currency;
      }
    } catch (e) {
      result.errors.push('historylow: ' + e.message);
    }
  }
  return result;
}
