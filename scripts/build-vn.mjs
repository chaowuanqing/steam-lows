/**
 * 抓「视觉小说全库」（含没打折的），给 Galgame 页签用。
 *
 * 坑：Steam 的 search 接口在不带 supportedlang 时，会按界面语言（l=schinese）过滤，
 * 结果只剩「支持中文的视觉小说」（实测只有 399 条），远小于真实数量。
 * 所以这里按多个语言各抓一遍取并集。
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
const TAG = '3799,4085'; // Visual Novel + Anime
const MAX_PAGES = Number(arg('max-pages', '40')) || 40;
const LANGS = (arg('langs', 'japanese,english,schinese') || 'japanese,english,schinese').split(',');

const byId = new Map();
let totalSeen = 0;

for (const lang of LANGS) {
  console.log(`抓 tag=${TAG} supportedlang=${lang}`);
  try {
    const r = await fetchTagCatalog({
      tags: TAG,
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
