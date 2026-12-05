// 生成「全库目录」data/catalog.json：让搜索能搜到**没在打折**的游戏。
//
// 两种模式：
//   node scripts/build-catalog.mjs           # 全量（category1=998，约 19 万条 / 1900 页，默认）
//   node scripts/build-catalog.mjs --tag 3799 --max-pages 40   # 只抓某个标签（调试/兜底用）
//
// 存法（紧凑，别改客户端就不认识）：
//   { mode, updatedAt, total, items: ["appid|名字|价格分", ...] }
// 为什么用字符串行：19 万条如果存 json 对象会撑到 20MB+，字符串行 gzip 后 ~1.5MB，
// 解析后也省内存（手机上要能跑）。
//
// 断点续跑：每 200 页落盘一次；中途被限流也不会丢掉已有结果。
import fs from 'node:fs';
import path from 'node:path';
import { fetchFullCatalog, fetchTagCatalog } from '../lib/steam.mjs';
import { loadConfig, ROOT } from '../lib/engine.mjs';

const DATA = path.join(ROOT, 'data');
const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf('--' + k);
  return i >= 0 ? args[i + 1] : d;
};
const TAG = arg('tag', '');
const MAX_PAGES = Number(arg('max-pages', TAG ? '400' : '2400')) || (TAG ? 400 : 2400);
const SUPPORTED_LANG = arg('supported-lang', '');
const CONCURRENCY = Number(arg('concurrency', '3')) || 3;
// --out 默认 data/catalog.json；抓 galgame 全库时写 data/vn.json（只给分区用，体积小）
const FILE = path.join(DATA, arg('out', 'catalog.json'));

const cfg = loadConfig();

function toLines(items) {
  const out = [];
  for (const it of items) {
    if (!it || !it.name) continue;
    // 名字里不能有 | 和换行，否则解析会错位
    const name = String(it.name).replace(/\|/g, '/').replace(/[\r\n]+/g, ' ').trim();
    if (!name) continue;
    out.push(it.appid + '|' + name + '|' + (Number.isFinite(it.finalPrice) ? it.finalPrice : ''));
  }
  return out;
}

let written = 0;
function writeFile(items, meta) {
  const lines = toLines(items);
  if (!lines.length) return 0;
  fs.mkdirSync(DATA, { recursive: true });
  const payload = {
    mode: meta.mode,
    updatedAt: Date.now(),
    total: meta.total || lines.length,
    items: lines,
  };
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(payload));
  fs.renameSync(FILE + '.tmp', FILE);
  written = lines.length;
  const kb = (fs.statSync(FILE).size / 1024).toFixed(0);
  console.log(`  落盘 ${written} 条（${kb} KB）`);
  return written;
}

const t0 = Date.now();

if (!TAG) {
  console.log(`全量模式：地区 ${cfg.cc} / 语言 ${cfg.lang} / 并发 ${CONCURRENCY} / 最多 ${MAX_PAGES} 页`);
  let knownTotal = 0;
  const r = await fetchFullCatalog({
    cc: cfg.cc,
    lang: cfg.lang,
    maxPages: MAX_PAGES,
    concurrency: CONCURRENCY,
    checkpointEvery: 200,
    onCheckpoint: (items) => writeFile(items, { mode: 'full', total: knownTotal }),
    onProgress: (p) => {
      knownTotal = (p.total || 0) * 100;
      if (p.done % 20 === 0) process.stdout.write(`  ${p.done}/${p.total} 页（${p.found} 个）\r`);
    },
  });
  writeFile(r.items, { mode: 'full', total: r.total });
  console.log(
    `\n完成：${written} 条 · 用时 ${((Date.now() - t0) / 1000).toFixed(0)}s` +
      (r.stopped ? ' · ⚠️ 中途被限流，结果是部分数据（下次跑会覆盖）' : '')
  );
  if (r.errors.length) console.log('错误（前几条）：\n  ' + r.errors.slice(0, 5).join('\n  '));
} else {
  console.log(`标签模式：tag=${TAG}${SUPPORTED_LANG ? ' · 语言=' + SUPPORTED_LANG : ''} · 最多 ${MAX_PAGES} 页`);
  const r = await fetchTagCatalog({
    tags: TAG,
    cc: cfg.cc,
    lang: cfg.lang,
    maxPages: MAX_PAGES,
    supportedLang: SUPPORTED_LANG,
    onProgress: (p) => {
      if (p.done % 5 === 0) process.stdout.write(`  ${p.done}/${p.total} 页（${p.found} 个）\r`);
    },
  });
  writeFile(r.items, { mode: 'tag:' + TAG, total: r.total });
  console.log(`\n完成：${written} 条 · 用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

if (!written) {
  console.error('一条都没抓到，没写文件（保留上一次的目录）');
  process.exit(1);
}
