// 命令行刷新：node scripts/refresh.mjs [--max-pages N]
import { refreshOnce, getState, loadConfig } from '../lib/engine.mjs';

const args = process.argv.slice(2);
const idx = args.indexOf('--max-pages');
const maxPages = idx >= 0 ? Number(args[idx + 1]) || 0 : undefined;

const cfg = loadConfig();
console.log(`地区 ${cfg.cc} / 语言 ${cfg.lang}${maxPages ? ` / 只抓 ${maxPages} 页` : ' / 全量'}`);

const t = Date.now();
const r = await refreshOnce({ trigger: 'cli', maxPages });
if (!r.ok) {
  console.error('刷新失败：', r.error || r.message);
  process.exit(1);
}
const s = getState();
console.log(`完成：${r.fetched} 个特惠，新史低 ${r.newLow} 个，用时 ${((Date.now() - t) / 1000).toFixed(1)}s`);
if (r.failedPages) console.log(`注意：有 ${r.failedPages} 页没抓到（Steam 限流），数据不完整，过会儿再刷一次就行`);
console.log(`档案：第 ${s.archive.days} 天，共 ${s.archive.refreshes} 次刷新，收录 ${s.archive.gamesTracked} 个游戏`);
console.log(`本周：${r.week}  状态统计：`, s.counts);
