/**
 * 抓 Steam 当前正在进行的「特卖活动」（/specials 页 + 各活动页里的游戏）。
 *
 * 产物 data/events.json：
 *   { updatedAt, events: [ { slug, name, url, endsAt, cover, appids: [..] } ] }
 *
 * 难点：活动页里的游戏卡片是 JS 动态加载的，静态 HTML 里常常一个 appid 都没有。
 * 所以按三级兜底：
 *   1) 活动页 HTML 里的 data-ds-appid / /app/ 链接（有时有 "精选" 那部分）
 *   2) 活动页里「查看全部」的搜索链接（?publisher= / ?developer=），直接抓 Steam 搜索接口
 *   3) 都没有就只保留活动本身（名字 + 结束时间 + 活动页链接），前端会提示点活动页
 *
 * 用法：node scripts/build-events.mjs [--max-events 10] [--max-appids 300]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fetchSearchPage } from '../lib/steam.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf('--' + k);
  return i >= 0 ? args[i + 1] : d;
};

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const DATA = path.join(ROOT, 'data');
const OUT = path.join(DATA, 'events.json');

const MAX_EVENTS = Number(arg('max-events', '10')) || 10;
const MAX_APPIDS = Number(arg('max-appids', '300')) || 300;
const DEBUG = args.includes('--debug');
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

function appidsFromHtml(html, limit) {
  const ids = [];
  const seen = new Set();
  const add = (v) => {
    const n = Number(v);
    if (!n || n < 10 || seen.has(n)) return;
    seen.add(n);
    ids.push(n);
  };
  let m;
  const reDs = /data-ds-appid="([\d,]+)"/g;
  while ((m = reDs.exec(html)) && ids.length < limit) {
    for (const part of m[1].split(',')) add(part);
  }
  if (ids.length < limit) {
    const reApp = /store\.steampowered\.com\/app\/(\d+)/g;
    while ((m = reApp.exec(html)) && ids.length < limit) add(m[1]);
  }
  if (ids.length < limit) {
    const reJson = /"appid"\s*:\s*(\d{3,9})/g;
    while ((m = reJson.exec(html)) && ids.length < limit) add(m[1]);
  }
  return ids;
}

/** 活动页里「查看全部」的搜索链接：publisher / developer */
function searchLinks(html) {
  const out = [];
  const re = /https?:\/\/store\.steampowered\.com\/search\/\?([^"'\s>]+)/g;
  let m;
  while ((m = re.exec(html))) {
    const qs = decodeEntities(m[1]);
    const p = /(?:^|&)publisher=([^&]+)/.exec(qs);
    const d = /(?:^|&)developer=([^&]+)/.exec(qs);
    if (p) out.push({ type: 'publisher', value: decodeURIComponent(p[1]) });
    else if (d) out.push({ type: 'developer', value: decodeURIComponent(d[1]) });
    if (out.length >= 4) break;
  }
  return out;
}

/** 从活动页里找 clan account id / sale id（Steam 的 ajax 接口要这两个） */
function saleIds(html) {
  const out = { clan: '', sale: '' };
  for (const re of [
    /clan_accountid["'=:\s]+(\d{4,})/i,
    /"clanSteamID"\s*:\s*"?(\d{4,})/i,
    /data-clanid="(\d+)"/i,
  ]) {
    const m = re.exec(html);
    if (m) {
      out.clan = m[1];
      break;
    }
  }
  for (const re of [/"saleID"\s*:\s*"?(\d{4,})/i, /sale_id["'=:\s]+(\d{4,})/i, /"saleid"\s*:\s*"?(\d{4,})/i]) {
    const m = re.exec(html);
    if (m) {
      out.sale = m[1];
      break;
    }
  }
  return out;
}

/** 试试 Steam 活动页的 ajax 接口能不能直接拿到商品列表 */
async function trySaleAjax(ids, debug) {
  if (!ids.clan) return [];
  const candidates = [
    `https://store.steampowered.com/saleaction/ajaxgetitemlist?clan_accountid=${ids.clan}${ids.sale ? '&sale_id=' + ids.sale : ''}&cc=${CC}&l=${LANG}&start=0&count=100`,
    `https://store.steampowered.com/saleaction/ajaxgetitemlist?clan_accountid=${ids.clan}&cc=${CC}&l=${LANG}&start=0&count=100`,
    `https://store.steampowered.com/sale/${ids.sale || ''}?cc=${CC}&l=${LANG}&infinite=1&start=0&count=100`,
  ];
  for (const url of candidates) {
    try {
      const txt = await get(url, 1);
      if (!txt) continue;
      const ids2 = appidsFromHtml(txt, MAX_APPIDS);
      if (debug) console.log(`      ajax ${url.slice(0, 90)} → ${txt.length} 字节, ${ids2.length} 个 appid`);
      if (ids2.length) return ids2;
    } catch (e) {
      if (debug) console.log(`      ajax 失败 ${url.slice(0, 70)}: ${e.message}`);
    }
  }
  return [];
}

function parseEventPage(html, slug) {
  let name = '';
  const og = /<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i.exec(html);
  if (og) name = decodeEntities(og[1]).trim();
  if (!name) {
    const t = /<title>([^<]+)<\/title>/i.exec(html);
    if (t) name = decodeEntities(t[1]).replace(/\s*on Steam\s*$/i, '').trim();
  }

  let endsAt = 0;
  for (const re of [
    /data-ds-end-time="(\d{10})"/i,
    /"end_time"\s*:\s*(\d{10})/,
    /"endDate"\s*:\s*"?(\d{10})/,
    /"saleEndDate"\s*:\s*"?(?:(\d{10})|\d{4}-\d{2}-\d{2})/,
  ]) {
    const m = re.exec(html);
    if (m && m[1]) {
      endsAt = Number(m[1]);
      if (endsAt) break;
    }
  }
  if (!endsAt) {
    // 宽松兜底：页面上任何像 10 位时间戳、且落在未来 60 天内的数字
    const now = Math.floor(Date.now() / 1000);
    const reAny = /\b(1[7-9]\d{8})\b/g;
    let m;
    while ((m = reAny.exec(html))) {
      const v = Number(m[1]);
      if (v > now && v < now + 60 * 86400) {
        endsAt = v;
        break;
      }
    }
  }

  let cover = '';
  const img = /<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i.exec(html);
  if (img) cover = img[1];

  return {
    slug,
    name: name || slug,
    url: `https://store.steampowered.com/sale/${slug}`,
    endsAt,
    cover,
    appids: appidsFromHtml(html, MAX_APPIDS),
    links: searchLinks(html),
  };
}

/** 用 publisher/developer 搜索补游戏列表 */
async function crawlByFilter(link) {
  const ids = [];
  const seen = new Set();
  const count = 100;
  for (let p = 0; p < 3 && ids.length < MAX_APPIDS; p++) {
    let page;
    try {
      page = await fetchSearchPage({
        start: p * count,
        count,
        cc: CC,
        lang: LANG,
        keepUndiscounted: false, // 只要正在打折的
        publisher: link.type === 'publisher' ? link.value : '',
        developer: link.type === 'developer' ? link.value : '',
      });
    } catch (e) {
      console.log(`      搜索失败（${link.type}=${link.value}）：${e.message}`);
      break;
    }
    for (const it of page.items) {
      if (!seen.has(it.appid)) {
        seen.add(it.appid);
        ids.push(it.appid);
      }
    }
    if (page.items.length < count) break;
    await new Promise((r) => setTimeout(r, 800));
  }
  return ids;
}

/** 从活动名里猜发行商：KONAMI Publisher Sale 2026 → KONAMI */
function publisherGuesses(name, slug) {
  const out = [];
  const cut = String(name || '')
    .replace(/\s*(Publisher|Publishers|Pub|Developer)\s*Sale\s*\d{0,4}$/i, '')
    .replace(/\s*(出版商|发行商|开发商)\s*(促销|特卖|周末)\s*\d{0,4}$/i, '')
    .replace(/\s*(Festival|Fest|Sale)\s*\d{0,4}$/i, '')
    .replace(/\s*\d{4}$/, '')
    .trim();
  if (cut && cut.length >= 2) out.push(cut);
  // slug 里也常带：konamipublishersale2026 → 先去掉固定词
  const s = String(slug || '')
    .replace(/publishersale\d{0,4}$/i, '')
    .replace(/pub\s*sale\d{0,4}$/i, '')
    .replace(/festival\d{0,4}$/i, '')
    .replace(/\d{4}$/, '');
  if (s && s.length >= 3 && !out.includes(s)) out.push(s);
  return out.slice(0, 3);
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
if (slugs.length < 3) {
  try {
    const home = await get(`https://store.steampowered.com/?cc=${CC}&l=${LANG}`);
    for (const s of findSaleSlugs(home)) if (!slugs.includes(s)) slugs.push(s);
  } catch (e) {
    console.error('首页兜底失败：', e.message);
  }
}
const BLACKLIST = /^(free|new|specials|dailydeal|weeklongdeals|publisher|developers|tags|about|news)$/i;
slugs = slugs.filter((s) => !BLACKLIST.test(s)).slice(0, MAX_EVENTS);
console.log('找到活动：', slugs.join(', ') || '(无)');

const events = [];
for (const slug of slugs) {
  try {
    const html = await get(`https://store.steampowered.com/sale/${slug}?cc=${CC}&l=${LANG}`);
    const ev = parseEventPage(html, slug);
    const ids = saleIds(html);
    if (DEBUG) console.log(`      page ${html.length} 字节 | clan=${ids.clan || '-'} sale=${ids.sale || '-'} | 直取 ${ev.appids.length} 个`);
    // 兜底 0：Steam 活动页的 ajax 接口
    if (ev.appids.length < 10) {
      const more = await trySaleAjax(ids, DEBUG);
      if (more.length) {
        console.log(`      ajax 补到 ${more.length} 款`);
        for (const id of more) if (!ev.appids.includes(id)) ev.appids.push(id);
      }
    }
    // 兜底 1：活动页里的「查看全部」搜索链接
    if (ev.appids.length < 10 && ev.links.length) {
      for (const link of ev.links) {
        const more = await crawlByFilter(link);
        if (more.length) {
          console.log(`      ${link.type}=${link.value} 补到 ${more.length} 款`);
          for (const id of more) if (!ev.appids.includes(id)) ev.appids.push(id);
        }
        if (ev.appids.length >= MAX_APPIDS) break;
      }
    }
    // 兜底 2：从活动名 / slug 里猜发行商，再用 Steam 搜索的 publisher / developer 过滤
    if (ev.appids.length < 10) {
      for (const guess of publisherGuesses(ev.name, slug)) {
        for (const type of ['publisher', 'developer']) {
          const more = await crawlByFilter({ type, value: guess });
          if (more.length) {
            console.log(`      猜 ${type}=${guess} 补到 ${more.length} 款`);
            for (const id of more) if (!ev.appids.includes(id)) ev.appids.push(id);
            if (ev.appids.length >= MAX_APPIDS) break;
          }
        }
        if (ev.appids.length >= 10) break;
      }
    }
    console.log(
      `  ${ev.slug}: ${ev.name} | ${ev.appids.length} 款${ev.endsAt ? ' | 结束 ' + new Date(ev.endsAt * 1000).toISOString().slice(0, 16) : ''}`
    );
    delete ev.links;
    ev.appids = ev.appids.slice(0, MAX_APPIDS);
    events.push(ev);
  } catch (e) {
    console.log(`  ${slug} 失败：${e.message}`);
  }
  await new Promise((r) => setTimeout(r, 700 + Math.random() * 600));
}

if (!events.length) {
  console.error('一个活动都没抓到，保留上一次的 events.json');
  process.exit(1);
}

fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ updatedAt: Date.now(), count: events.length, events }, null, 0));
const totalGames = events.reduce((n, e) => n + e.appids.length, 0);
console.log(`\n写出 ${OUT}：${events.length} 个活动 / ${totalGames} 个游戏条目`);
if (!totalGames) console.log('⚠️ 活动游戏一个都没抓到（活动页是 JS 渲染的），前端只会显示活动名 + 去活动页');
