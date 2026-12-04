// 生成「全库目录」data/catalog.json：让搜索能搜到**没在打折**的游戏。
//
// 为什么只抓 galgame 全库：全量 Steam 目录约 12 万条、要爬 1200 页，
// 每天跑一次也容易被 Steam 限流；先把这个用户最常搜的库做全（Visual Novel 标签 3799）。
// 其他品类：命中不了时会提示"去 Steam 搜"，或者以后再扩标签。
//
// 用法：node scripts/build-catalog.mjs [--tag 3799] [--max-pages 400]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchTagCatalog } from '../lib/steam.mjs';
import { loadConfig, ROOT } from '../lib/engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(ROOT, 'data');

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf('--' + k);
  return i >= 0 ? args[i + 1] : d;
};
const TAG = arg('tag', '3799'); // 3799 = Visual Novel
const MAX_PAGES = Number(arg('max-pages', '400')) || 400;

const cfg = loadConfig();
console.log(`抓全库目录：tag=${TAG}（Visual Novel）· 地区 ${cfg.cc} / 语言 ${cfg.lang}`);

const t0 = Date.now();
const r = await fetchTagCatalog({
  tags: TAG,
  cc: cfg.cc,
  lang: cfg.lang,
  maxPages: MAX_PAGES,
  onProgress: (p) => {
    if (p.done % 5 === 0) process.stdout.write(`  已抓 ${p.done}/${p.total} 页（${p.found} 个）\r`);
  },
});
console.log(`\n抓到 ${r.items.length} 个（Steam 说 tag 下共 ${r.total} 个），用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);

if (!r.items.length) {
  console.error('一个都没抓到，先不写文件（避免用空目录覆盖线上旧数据）');
  process.exit(1);
}

// 紧凑存法：[appid, name, price, discount, reviewPercent, reviewCount]
// 用数组而不是对象，12k 条能省掉一半体积
const items = r.items.map((it) => [
  it.appid,
  it.name,
  it.finalPrice,
  it.discount || 0,
  it.reviewPercent || 0,
  it.reviewCount || 0,
]);

const out = {
  updatedAt: Date.now(),
  tag: TAG,
  note: 'Visual Novel 全库（含未打折），只用于搜索兜底',
  total: r.total,
  items,
};

fs.mkdirSync(DATA, { recursive: true });
const file = path.join(DATA, 'catalog.json');
fs.writeFileSync(file, JSON.stringify(out));
const kb = (fs.statSync(file).size / 1024).toFixed(0);
console.log(`写入 ${file}（${kb} KB，${items.length} 条）`);
