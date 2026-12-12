/**
 * 抓「视觉小说全库」（含没打折的），给 Galgame 页签用。
 *
 * 坑 1：Steam 的 search 接口在不带 supportedlang 时，会按界面语言（l=schinese）过滤，
 *       结果只剩「支持中文的视觉小说」（实测只有 399 条），远小于真实数量。
 *       所以这里按多个语言各抓一遍取并集。
 * 坑 2：只用 Visual Novel(3799) 标签会把欧美 AVG / 解谜 / 拼图 / 画集都收进来，
 *       所以要求「视觉小说 + Anime(4085)」同时命中。
 *       万一这个组合被 Steam 改了语义（抓到的条数断崖式下跌），自动退回只用 3799。
 *
 * 产物 data/vn.json：{ mode, updatedAt, total, items: ["appid|名字|价格", ...] }
 * 用法：node scripts/build-vn.mjs [--max-pages 40]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fetchTagCatalog } from '../lib/steam.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf('--' + k);
  return i >= 0 ? args[i + 1] : d;
};

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const DATA = path.join(ROOT, 'data');
const OUT = path.join(DATA, 'vn.json');

// 视觉小说 + Anime：只按 3799 会把欧美 AVG、解谜、画集这类也当成 galgame
// 视觉小说 + Anime，排掉动作/格斗/解谜/角色扮演（这些也常被视觉小说标签误收）
// 视觉小说 + Anime + 恋爱模拟（负标签 Steam 不认，实测无效）
const TAG = arg('tag', '3799,4085,9551');
const FALLBACKS = (arg('fallback-tag', '3799,4085;3799') || '').split(';').filter(Boolean);
const MIN_ITEMS = Number(arg('min-items', '300')) || 300;
const MAX_PAGES = Number(arg('max-pages', '40')) || 40;
const LANGS = (arg('langs', 'japanese,english,schinese') || 'japanese,english,schinese').split(',');

let totalSeen = 0;

async function collect(tag) {
  const byId = new Map();
  for (const lang of LANGS) {
    console.log(`抓 tag=${tag} supportedlang=${lang}`);
    try {
      const r = await fetchTagCatalog({
        tags: tag,
        supportedLang: lang,
        maxPages: MAX_PAGES,
        onProgress: (p) => {
          if (p.done % 5 === 0) process.stdout.write(`  ${p.done}/${p.total} 页（${p.found} 个）\r`);
        },
      });
      totalSeen = Math.max(totalSeen, r.total || 0);
      let added = 0;
      for (const it of r.items) {
        if (!byId.has(it.appid)) {
          byId.set(it.appid, it);
          added++;
        }
      }
      console.log(`  这一轮 ${r.items.length} 条，新增 ${added}，累计 ${byId.size}`);
    } catch (e) {
      console.log(`  失败：${e.message}`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return byId;
}

let byId = await collect(TAG);
for (const fb of FALLBACKS) {
  if (byId.size >= MIN_ITEMS) break;
  console.log(`⚠️ 只抓到 ${byId.size} 条（少于 ${MIN_ITEMS}），标签组合可能有问题 → 退回 ${fb} 再抓一遍`);
  const again = await collect(fb);
  if (again.size > byId.size) byId = again;
}

if (!byId.size) {
  console.error('一条都没抓到，保留上一次的 vn.json');
  process.exit(1);
}

const lines = [...byId.values()].map(
  (it) => it.appid + '|' + String(it.name || '').replace(/\|/g, '／') + '|' + (Number.isFinite(it.finalPrice) ? it.finalPrice : '')
);

fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(
  OUT,
  JSON.stringify({ mode: 'tag:' + TAG, langs: LANGS, updatedAt: Date.now(), total: totalSeen, items: lines })
);
console.log(`\n写出 ${OUT}：${lines.length} 条（多语言并集）`);
