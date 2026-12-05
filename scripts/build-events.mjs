/**
 * 抓 Steam 当前正在进行的「特卖活动」（/specials 页 + 各活动页里的游戏）。
 *
 * 产物 data/events.json：
 *   { updatedAt, events: [ { slug, name, url, endsAt, cover, appids: [..] } ] }
 *
 * 说明：Steam 的 HTML 结构会变，这里全部用宽松正则 + 兜底，
 * 任何一个活动解析失败都只跳过它，不影响整体。
 *
 * 用法：node scripts/build-events.mjs [--max-events 12] [--max-appids 300]
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf('--' + k);
  return i >= 0 ? args[i + 1] : d;
};

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const DATA = path.join(ROOT, 'data');
const OUT = path.join(DATA, 'events.json');

const MAX_EVENTS = Number(arg('max-events', '12')) || 12;
const MAX_APPIDS = Number(arg('max-appids', '300')) || 300;
const CC = 'cn';
const LANG = 'schinese';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36';

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6' },
        signal: AbortSignal.timeout(25000),
      });
      if (r.ok) return await r.text();
      if (i === tries - 1) throw new Error('HTTP ' + r.status);
    } catch (e) {
      if (i === tries - 1) throw e;
      await new Promise((x) => setTimeout(x, 2500 + i * 2000));
    }
  }
  return '';
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

/** 从 /specials 页里挖出所有活动链接 */
function findSaleSlugs(html) {
  const out = [];
  const seen = new Set();
  const re = /https?:\/\/store\.steampowered\.com\/sale\/([A-Za-z0-9_-]+)/g;
  let m;
  while ((m = re.exec(html))) {
    const slug = m[1];
    if (seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

/** 活动页里挖：名字、结束时间、封面、参与 appid */
function parseEventPage(html, slug) {
  let name = '';
  const og = /<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i.exec(html);
  if (og) name = decodeEntities(og[1]).trim();
  if (!name) {
    const t = /<title>([^<]+)<\/title>/i.exec(html);
    if (t) name = decodeEntities(t[1]).replace(/\s*on Steam\s*$/i, '').trim();
  }

  let endsAt = 0;
  for (const re of [/data-ds-end-time="(\d{10})"/i, /"end_time"\s*:\s*(\d{10})/, /ends?\s*(?:in|at)?[^0-9]{0,20}(\d{10})/i]) {
    const m = re.exec(html);
    if (m) {
      endsAt = Number(m[1]);
      if (endsAt) break;
    }
  }

  let cover = '';
  const img = /<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i.exec(html);
  if (img) cover = img[1];

  const ids = [];
  const seen = new Set();
  const add = (v) => {
    const n = Number(v);
    if (!n || n < 10 || seen.has(n)) return;
    seen.add(n);
    ids.push(n);
  };
  // 活动页里游戏卡片一般是 data-ds-appid="123" 或 "123,456"
  let m;
  const reDs = /data-ds-appid="([\d,]+)"/g;
  while ((m = reDs.exec(html)) && ids.length < MAX_APPIDS) {
    for (const part of m[1].split(',')) add(part);
  }
  if (ids.length < 20) {
    // 兜底：直接从商品链接里抓
    const reApp = /store\.steampowered\.com\/app\/(\d+)/g;
    while ((m = reApp.exec(html)) && ids.length < MAX_APPIDS) add(m[1]);
  }

  return { slug, name: name || slug, url: `https://store.steampowered.com/sale/${slug}`, endsAt, cover, appids: ids.slice(0, MAX_APPIDS) };
}

const listingUrl = `https://store.steampowered.com/specials/?cc=${CC}&l=${LANG}`;
console.log('抓活动列表：', listingUrl);
let listing = '';
try {
  listing = await get(listingUrl);
} catch (e) {
  console.error('活动列表抓取失败：', e.message);
}
let slugs = findSaleSlugs(listing);
// /specials 可能 302 到某个具体大促，本身链接少；再从首页补一些
if (slugs.length < 3) {
  try {
    const home = await get(`https://store.steampowered.com/?cc=${CC}&l=${LANG}`);
    for (const s of findSaleSlugs(home)) if (!slugs.includes(s)) slugs.push(s);
  } catch (e) {
    console.error('首页兜底失败：', e.message);
  }
}
// 首页里常混着常年存在的辅助页，过滤掉
const BLACKLIST = /^(free|new|specials|dailydeal|weeklongdeals|publisher|developers|tags|about|news)$/i;
slugs = slugs.filter((s) => !BLACKLIST.test(s)).slice(0, MAX_EVENTS);
console.log('找到活动：', slugs.join(', ') || '(无)');

const events = [];
for (const slug of slugs) {
  try {
    const html = await get(`https://store.steampowered.com/sale/${slug}?cc=${CC}&l=${LANG}`);
    const ev = parseEventPage(html, slug);
    console.log(
      `  ${ev.slug}: ${ev.name} | ${ev.appids.length} 款${ev.endsAt ? ' | 结束 ' + new Date(ev.endsAt * 1000).toISOString().slice(0, 16) : ''}`
    );
    if (ev.appids.length) events.push(ev);
  } catch (e) {
    console.log(`  ${slug} 失败：${e.message}`);
  }
  await new Promise((r) => setTimeout(r, 800 + Math.random() * 700));
}

if (!events.length) {
  console.error('一个活动都没抓到，保留上一次的 events.json');
  process.exit(1);
}

fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(
  OUT,
  JSON.stringify({ updatedAt: Date.now(), count: events.length, events }, null, 0)
);
const totalGames = events.reduce((n, e) => n + e.appids.length, 0);
console.log(`\n写出 ${OUT}：${events.length} 个活动 / ${totalGames} 个游戏条目`);
