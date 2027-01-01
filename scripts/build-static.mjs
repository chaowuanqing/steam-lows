// 把 public/ + 最新数据 打包成可直接丢到 GitHub Pages / 任意静态托管的 dist/
// 用法：
//   node scripts/build-static.mjs                          → dist/（带数据，给网页用）
//   node scripts/build-static.mjs --out www --no-data      → www/（不带数据，给 APK 壳用，数据从线上取）
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');

const args = process.argv.slice(2);
const getArg = (k, d) => {
  const i = args.indexOf('--' + k);
  return i >= 0 ? args[i + 1] : d;
};
const OUT = getArg('out', 'dist');
const NO_DATA = args.includes('--no-data');
const DIST = path.resolve(ROOT, OUT);

const KEEP = [
  // capsule（封面 URL）不打包：19k 条能省 2MB+，前端按 appid 拼 Steam 老 CDN 地址
  'appid', 'name', 'discount', 'finalPrice', 'originalPrice',
  'reviewPercent', 'reviewCount', 'reviewText', 'release',
  'low', 'lowAt', 'prevLow', 'lowSource', 'status', 'atLow',
  'firstSeen', 'seen', 'gal',
];

function rmrf(p) {
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === 'mobile-preview.html') continue; // 本地调试用，不发到线上
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// ---------- 1. 拷贝静态资源 ----------
rmrf(DIST);
copyDir(PUB, DIST);

// ---------- 1.5 注入 build 时间（App 里能看到，方便确认装的是哪一版） ----------
{
  const idxPath = path.join(DIST, 'index.html');
  if (fs.existsSync(idxPath)) {
    const stamp = 'build ' + new Date().toISOString().slice(5, 16).replace('T', ' ');
    let idx = fs.readFileSync(idxPath, 'utf8');
    if (idx.includes('__SZ_BUILD__')) {
      fs.writeFileSync(idxPath, idx.replace('__SZ_BUILD__', stamp));
    }
  }
}

// ---------- 2. 生成 data/latest.json ----------
let days = 1;
let itadCount = 0;
let compact = [];
let dataFile = null;
let catalogCount = 0;
let vnCount = 0;
let jpCount = 0;
let evCount = 0;
let weeklyCount = 0;
let dealsCount = 0;

/** 在 Node 里加载 public/query.js（和页面同一套筛选/排序逻辑，避免两边不一致） */
function loadQueryForBuild() {
  const code = fs.readFileSync(path.join(ROOT, 'public', 'query.js'), 'utf8');
  const ctx = { window: {}, console, Int32Array };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx.window.SZQuery;
}

if (!NO_DATA) {
  const latest = readJson(path.join(DATA, 'latest.json'), null);
  if (!latest) {
    console.error('没有 data/latest.json，先跑一次 node scripts/refresh.mjs');
    process.exit(1);
  }
  const archiveRaw = readJson(path.join(DATA, 'archive.json'), null);
  // 没有 archive.json（比如快速发布没带缓存）时，用 latest.json 里已有的档案信息兜底，绝不把档案清零
  const archive = {
    games: (archiveRaw && archiveRaw.games) || {},
    firstAt: (archiveRaw && archiveRaw.firstAt) || latest.firstAt || null,
    refreshes: (archiveRaw && archiveRaw.refreshes != null ? archiveRaw.refreshes : latest.refreshes) || 0,
  };
  days = archive.firstAt ? Math.max(1, Math.floor((Date.now() - archive.firstAt) / 86400000) + 1) : 1;
  for (const g of Object.values(archive.games || {})) if (g.itadLow != null) itadCount++;

  compact = latest.items.map((it) => {
    const o = {};
    for (const k of KEEP) if (it[k] !== undefined) o[k] = it[k];
    // 图片 URL 去掉 ?t= 缓存参数，每个省十几字节，1.7 万条能省 200KB+
    if (o.capsule) o.capsule = o.capsule.replace(/\?t=\d+$/, '');
    return o;
  });

  const outData = {
    updatedAt: latest.updatedAt,
    currency: latest.currency,
    currencySymbol: latest.currencySymbol,
    firstAt: archive.firstAt || null,
    days,
    refreshes: archive.refreshes || 0,
    refreshHours: 6,
    itadCount,
    items: compact,
  };
  fs.mkdirSync(path.join(DIST, 'data'), { recursive: true });
  dataFile = path.join(DIST, 'data', 'latest.json');
  fs.writeFileSync(dataFile, JSON.stringify(outData));

  // 价格历史点（archive.points，每天最多一个点）：给详情页「价格历史曲线」用
  // 按 appid % 4 分片（hist-0..3.json），每片约 11MB；整份 hist.json 44MB 超过 Cloudflare Pages 单文件 25MiB 上限，
  // 会让 wrangler pages deploy 整个失败（suizhi-web 数据停在旧版）。客户端 api-shim 按同样规则取片。
  try {
    const SHARDS = 4;
    const buckets = [];
    for (let n = 0; n < SHARDS; n++) buckets.push({});
    let histGames = 0;
    for (const [id, g] of Object.entries(archive.games || {})) {
      if (!g || !Array.isArray(g.points) || g.points.length <= 1) continue;
      const pts = g.points.length > 240 ? g.points.slice(-240) : g.points;
      buckets[Math.abs(Number(id) || 0) % SHARDS][id] = pts;
      histGames++;
    }
    for (let n = 0; n < SHARDS; n++) {
      if (!Object.keys(buckets[n]).length) continue;
      fs.writeFileSync(path.join(DIST, 'data', 'hist-' + n + '.json'), JSON.stringify({ updatedAt: latest.updatedAt, points: buckets[n] }));
    }
    // 清理旧的大文件，避免它跟着 dist 一起上传把 Cloudflare Pages 部署顶掉
    const oldHist = path.join(DIST, 'data', 'hist.json');
    if (fs.existsSync(oldHist)) fs.rmSync(oldHist);
    if (histGames) console.log('[hist] 价格历史点：' + histGames + ' 个游戏（分 ' + SHARDS + ' 片）');
  } catch (e) { console.warn('[hist] 生成失败：' + e.message); }

  // galgame 全库（含没打折的）：给「Galgame」页签补充未在特惠中的作品
  const vnSrc = path.join(DATA, 'vn.json');
  if (fs.existsSync(vnSrc)) {
    const raw = readJson(vnSrc, null);
    if (raw && Array.isArray(raw.items) && raw.items.length) {
      fs.writeFileSync(
        path.join(DIST, 'data', 'vn.json'),
        JSON.stringify({ updatedAt: raw.updatedAt, total: raw.total, items: raw.items })
      );
      vnCount = raw.items.length;
    }
  }

  // ---------- 首屏快数据 data/deals.json ----------
  // 默认页签是「史低雷达」（几百条）。把这一份单独打包，
  // 一进来先下它（几十 KB），不用等整个 6MB 的 latest.json。
  {
    const Q = loadQueryForBuild();
    // 统计口径要和在页面里一致：gal 的数字要算上「没打折的」
    let vnItems = [];
    const vnRaw = readJson(path.join(DATA, 'vn.json'), null);
    if (vnRaw && Array.isArray(vnRaw.items)) {
      for (const row of vnRaw.items) {
        if (typeof row !== 'string') continue;
        const a = row.indexOf('|');
        const b = row.lastIndexOf('|');
        const appid = Number(row.slice(0, a));
        const name = row.slice(a + 1, b);
        const p = row.slice(b + 1);
        if (!appid || !name) continue;
        vnItems.push({
          appid,
          name,
          finalPrice: p === '' ? null : Number(p),
          originalPrice: p === '' ? null : Number(p),
          discount: 0,
          status: 'none',
          atLow: false,
          gal: 1,
          offSale: 1,
          reviewCount: 0,
          reviewPercent: 0,
        });
      }
    }
    const counts = Q.counts(compact);
    if (vnItems.length) {
      const have = new Set(compact.map((x) => x.appid));
      const merged = vnItems.filter((x) => !have.has(x.appid));
      counts.gal = Q.collapseSeries(Q.dropNoise(compact.filter((x) => x.gal).concat(merged)), 4).length;
    }

    // 史低雷达整份（分页取，Q 每页最多 120）
    const dealsItems = [];
    let dealsTotal = 0;
    for (let page = 1; page <= 30; page++) {
      const r = Q.query({
        items: compact,
        tab: 'deals',
        q: '',
        sort: 'smart',
        page,
        pageSize: 120,
        now: Date.now(),
      });
      dealsTotal = r.total;
      for (const it of r.items) dealsItems.push(it);
      if (dealsItems.length >= r.total || !r.items.length) break;
    }

    const fast = {
      updatedAt: latest.updatedAt,
      currency: latest.currency,
      currencySymbol: latest.currencySymbol,
      firstAt: archive.firstAt || null,
      days,
      refreshes: archive.refreshes || 0,
      refreshHours: 6,
      itadCount,
      counts,
      partial: true,
      totalGames: compact.length,
      items: dealsItems,
      total: dealsTotal,
    };
    fs.writeFileSync(path.join(DIST, 'data', 'deals.json'), JSON.stringify(fast));
    dealsCount = dealsItems.length;
    console.log('  data/deals.json  首屏快数据 ' + dealsItems.length + ' 条');

    // Galgame 页签：把 vn.json + vn-jp.json 里没打折的作品合进来（和 api-shim 的 mergeVN 一致）
    let galItems = compact.slice();
    let have = new Set(compact.map((x) => x.appid));
    for (const it of vnItems) if (!have.has(it.appid)) { have.add(it.appid); galItems.push(it); }
    const jpRaw = readJson(path.join(DATA, 'vn-jp.json'), null);
    const jpSet = new Set((jpRaw && jpRaw.appids) || []);
    if (jpRaw && Array.isArray(jpRaw.items)) {
      for (const row of jpRaw.items) {
        if (typeof row !== 'string') continue;
        const a = row.indexOf('|');
        const b = row.lastIndexOf('|');
        const appid = Number(row.slice(0, a));
        const name = row.slice(a + 1, b);
        const p = row.slice(b + 1);
        if (!appid || !name) continue;
        jpSet.add(appid);
        if (have.has(appid)) continue;
        have.add(appid);
        galItems.push({
          appid, name, finalPrice: p === '' ? null : Number(p), originalPrice: p === '' ? null : Number(p),
          discount: 0, status: 'none', atLow: false, gal: 1, jp: 1, offSale: 1, reviewCount: 0, reviewPercent: 0,
        });
      }
    }
    for (const it of galItems) if (jpSet.has(it.appid)) it.jp = 1;

    // 其它雷达页签预生成前 6 页（每页 24 条）：点页签、连续加载更多都不下载/解析 20MB 全量
    const firstTabs = ['all', 'low', 'week', 'popular', 'cheap', 'free', 'tie', 'near', 'gal'];
    const FIRST_PAGE_COUNT = 6;
    for (const tab of firstTabs) {
      const baseItems = tab === 'gal' ? galItems : compact;
      for (let page = 1; page <= FIRST_PAGE_COUNT; page++) {
        const r = Q.query({
          items: baseItems, tab, q: '', sort: 'smart', page, pageSize: 24, now: Date.now(),
        });
        fs.writeFileSync(path.join(DIST, 'data', 'first-' + tab + '-' + page + '.json'), JSON.stringify({
          updatedAt: latest.updatedAt, currency: latest.currency, currencySymbol: latest.currencySymbol,
          total: r.total, page, pageSize: 24, items: r.items,
        }));
      }
    }
    console.log('  data/first-*.json  预生成 ' + firstTabs.length + ' 个页签 × ' + FIRST_PAGE_COUNT + ' 页（' + firstTabs.join('/') + '）');
  }

  // 「日本作品」筛选：Steam「视觉小说」标签 + 支持日语的作品（单独跑一次 build-catalog 产出）
  const jpSrc = path.join(DATA, 'vn-jp.json');
  if (fs.existsSync(jpSrc)) {
    const raw = readJson(jpSrc, null);
    if (raw && Array.isArray(raw.items) && raw.items.length) {
      const appids = [];
      for (const line of raw.items) {
        if (typeof line !== 'string') continue;
        const id = Number(line.slice(0, line.indexOf('|')));
        if (id) appids.push(id);
      }
      fs.writeFileSync(
        path.join(DIST, 'data', 'vn-jp.json'),
        // items 保留「appid|名字|价格」原始行：页面把这份当成「没打折的 galgame」补充源，
        // 这样 1296 款支持日语的作品才能都出现在 Galgame 页签里（不只是 vn.json 那几百条）
        JSON.stringify({ updatedAt: raw.updatedAt || null, total: appids.length, appids: appids, items: raw.items })
      );
      jpCount = appids.length;
    }
  }

  // 当前特卖活动（活动名 + 参与游戏）
  const evSrc = path.join(DATA, 'events.json');
  if (fs.existsSync(evSrc)) {
    const raw = readJson(evSrc, null);
    if (raw && Array.isArray(raw.events) && raw.events.length) {
      fs.writeFileSync(path.join(DIST, 'data', 'events.json'), JSON.stringify(raw));
      evCount = raw.events.length;
    }
  }

  // Steam 每周榜单（CI 里由 scripts/build-weekly.mjs 生成）
  const weeklySrc = path.join(DATA, 'weekly.json');
  if (fs.existsSync(weeklySrc)) {
    const raw = readJson(weeklySrc, null);
    if (raw && (Array.isArray(raw.sales) || Array.isArray(raw.newReleases))) {
      fs.writeFileSync(path.join(DIST, 'data', 'weekly.json'), JSON.stringify(raw));
      weeklyCount = (raw.sales || []).length;
    }
  }

  const catalogSrc = path.join(DATA, 'catalog.json');
  if (fs.existsSync(catalogSrc)) {
    const raw = readJson(catalogSrc, null);
    if (raw && Array.isArray(raw.items) && raw.items.length) {
      fs.writeFileSync(
        path.join(DIST, 'data', 'catalog.json'),
        JSON.stringify({
          mode: raw.mode || 'full',
          updatedAt: raw.updatedAt,
          total: raw.total,
          items: raw.items,
        })
      );
      catalogCount = raw.items.length;
    }
  }
}

// ---------- 3. 改 index.html：相对路径 + 注入适配层 + 版本号 ----------
const VERSION = readJson(path.join(ROOT, 'version.json'), { name: '1.0.0', code: 1 });
let html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
html = html.split('v1.00.00').join('v' + VERSION.name);
html = html
  .replace(/href="\/manifest\.webmanifest"/, 'href="manifest.webmanifest"')
  .replace(/href="\/icons\//g, 'href="icons/')
  .replace(/href="\/style\.css[^"]*"/, 'href="style.css"')
  .replace(/src="\/icons\//g, 'src="icons/')
  .replace(/src="\/app\.js[^"]*"/, 'src="api-shim.js"></script>\n<script src="app.js"')
  .replace(/src="\/splash\.js[^"]*"/, 'src="splash.js"')
  .replace(/src="\/query\.js[^"]*"/, 'src="query.js"')
  .replace(/src="\/translate-ui\.js[^"]*"/, 'src="translate-ui.js"')
  .replace(/src="\/file-ui\.js[^"]*"/, 'src="file-ui.js"')
  .replace(/src="\/update-check\.js[^"]*"/, 'src="update-check.js"')
  .replace(/<link rel="icon" href="\/icons\/icon-192\.png">/g, '<link rel="icon" href="icons/icon-192.png">');

// 兜底：把残留的绝对路径改成相对
html = html.replace(
  /"(?:\/)(style\.css|app\.js|query\.js|sw\.js|manifest\.webmanifest|translate-ui\.js|update-check\.js|file-ui\.js|icons\/)/g,
  '"$1"'
);

// 再兜一层：任何 /xxx.js（带不带 ?v= 都行）都改成同目录相对路径。
// 之前 dl-ui / galgame-ui / report-ui / selftest 漏了重写，Pages 上加载 404（网页版那些功能全挂）。
html = html.replace(/src="\/([A-Za-z0-9_.-]+\.js)(\?[^"]*)?"/g, 'src="$1"');
fs.writeFileSync(path.join(DIST, 'index.html'), html);

// ---------- 3.5 version.json 一起发出去：更新提示多一个「国内能通」的源 ----------
try {
  fs.copyFileSync(path.join(ROOT, 'version.json'), path.join(DIST, 'version.json'));
} catch (e) {}

// ---------- 4. manifest：改成相对作用域 ----------
const mfPath = path.join(DIST, 'manifest.webmanifest');
const mf = readJson(mfPath, null);
if (mf) {
  mf.start_url = './';
  mf.scope = './';
  if (Array.isArray(mf.icons)) mf.icons = mf.icons.map((i) => ({ ...i, src: i.src.replace(/^\//, '') }));
  fs.writeFileSync(mfPath, JSON.stringify(mf, null, 2));
}

// ---------- 5. 静态版 service worker（相对路径、网络优先） ----------
fs.writeFileSync(
  path.join(DIST, 'sw.js'),
  `/* 静态版 SW：网络优先，断网回退缓存 */
const CACHE = 'steam-lows-static-v1';
const SHELL = ['./', 'index.html', 'style.css', 'query.js', 'app.js', 'api-shim.js', 'manifest.webmanifest', 'icons/icon-192.png'];self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;

  // 数据文件：先用缓存（秒开），同时后台悄悄更新，下次进来就是新的
  if (u.pathname.endsWith('/data/latest.json')) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const cached = await c.match(e.request);
      const network = fetch(e.request)
        .then((r) => { if (r && r.ok) c.put(e.request, r.clone()).catch(() => {}); return r; })
        .catch(() => null);
      return cached || (await network) || new Response('{}', { status: 503 });
    })());
    return;
  }

  e.respondWith(
    fetch(e.request)
      .then((r) => { if (r && r.ok) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)).catch(() => {}); } return r; })
      .catch(() => caches.match(e.request))
  );
});
`
);

// ---------- 6. 报告 ----------
const kb = (p) => (fs.statSync(p).size / 1024).toFixed(0);
console.log(OUT + '/ 已生成');
console.log('  index.html        ' + kb(path.join(DIST, 'index.html')) + ' KB');
if (dataFile) {
  console.log('  data/latest.json  ' + kb(dataFile) + ' KB（' + compact.length + ' 条，档案第 ' + days + ' 天，ITAD ' + itadCount + ' 条）');
} else {
  console.log('  数据             未打包（--no-data，运行时从线上取）');
}
console.log('  其他资源          已复制');
if (vnCount) console.log('  data/vn.json     ' + vnCount + ' 条（galgame 全库，含未打折）');
if (jpCount) console.log('  data/vn-jp.json  ' + jpCount + ' 条（支持日语的视觉小说，用于「日本作品」筛选）');
if (evCount) console.log('  data/events.json ' + evCount + ' 个正在进行的特卖活动');
if (weeklyCount) console.log('  data/weekly.json ' + weeklyCount + ' 条 Steam 榜单');
if (catalogCount) console.log('  数据/目录       ' + catalogCount + ' 条（未打折也能搜到）');
if (NO_DATA) console.log('用途：Capacitor 的 webDir（npx cap sync android）');
else console.log('部署：把 dist/ 整目录推到仓库（或用 Actions 发 Pages）即可');