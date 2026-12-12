/**
 * 每周情报：Steam 侧的 galgame 销量榜 / 新品榜
 *
 * 为什么放在 CI 跑：Steam 的 store API 在本地机器上连不上（ECONNRESET），
 * 而且浏览器里直接 fetch 会被 CORS 挡；CI 在 GitHub 的机器上跑，能拿到，
 * 落成 data/weekly.json 再随静态站发出去，App 从 Pages 拉（Pages 带 CORS *）。
 *
 * 产物：data/weekly.json
 *   { updatedAt, sales: [{appid,name,discount,finalPrice,rank}], newReleases: [...] }
 * 只保留「我们确认是 galgame」的 appid（vn.json / vn-jp.json 里的），免得榜单一堆乱七八糟的。
 *
 * 用法：node scripts/build-weekly.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const DATA = path.join(ROOT, 'data');
const OUT = path.join(DATA, 'weekly.json');

function readJson(p, d) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; }
}

/** 把 "appid|name|price" 行收成 Set */
function appidsFrom(file) {
  const set = new Set();
  const raw = readJson(file, null);
  if (!raw || !Array.isArray(raw.items)) return set;
  for (const line of raw.items) {
    if (typeof line !== 'string') continue;
    const id = Number(line.slice(0, line.indexOf('|')));
    if (id) set.add(id);
  }
  return set;
}

const galSet = new Set([...appidsFrom(path.join(DATA, 'vn.json')), ...appidsFrom(path.join(DATA, 'vn-jp.json'))]);
console.log('已知 galgame appid：' + galSet.size);

async function fetchJson(url, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; suizhi-weekly/1.0)' },
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
  throw last;
}

function pick(items, key) {
  const out = [];
  (items || []).forEach((it, i) => {
    const id = Number(it.id || it.appid || 0);
    if (!id || !galSet.has(id)) return;
    out.push({
      appid: id,
      name: String(it.name || ''),
      discount: Number(it.discount_percent || it.discount || 0),
      finalPrice: Number(it.final_price != null ? it.final_price : it.finalPrice || 0),
      rank: i + 1,
    });
  });
  return out.slice(0, 20);
}

try {
  const j = await fetchJson('https://store.steampowered.com/api/featuredcategories?cc=cn&l=schinese');
  const sales = pick(j && j.top_sellers && j.top_sellers.items, 'top_sellers');
  const newReleases = pick(j && j.new_releases && j.new_releases.items, 'new_releases');
  console.log(`top_sellers 命中 ${sales.length}，new_releases 命中 ${newReleases.length}`);
  if (!sales.length && !newReleases.length) {
    console.log('两个榜单都没命中 galgame，保留旧的 weekly.json');
    process.exit(0);
  }
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ updatedAt: Date.now(), source: 'steam-featuredcategories', sales, newReleases }));
  console.log('已写出 ' + OUT);
} catch (e) {
  console.log('Steam 榜单抓取失败（保留旧文件）：' + (e && e.message));
  process.exit(0);
}
