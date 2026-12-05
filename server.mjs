// Steam 史低雷达 —— 本地服务（静态站 + JSON API）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  ROOT,
  loadConfig,
  saveConfig,
  refreshOnce,
  queryList,
  getGame,
  getState,
  getWeeklyList,
  exportCsv,
  isStale,
  refreshStatus,
  enrichNow,
  flushArchive,
  itadStatus,
  searchCatalog,
} from './lib/engine.mjs';
import { identifyImage } from './lib/image-search.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const cfg = loadConfig();
const PORT = cfg.port;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendFile(res, file, cache = 'no-cache') {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cache,
    });
    fs.createReadStream(file).pipe(res);
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e6) req.destroy();
    });
    req.on('end', () => resolve(data));
  });
}

// 本机局域网地址（手机用）
function lanAddrs() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const it of list || []) {
      if (it.family === 'IPv4' && !it.internal) out.push(it.address);
    }
  }
  return out;
}

// 给手机扫的二维码（尽力而为：拿不到就用 public/qr.png 里已有的那张）
async function ensureQr() {
  const ip = lanAddrs()[0];
  if (!ip) return;
  const target = path.join(PUBLIC, 'qr.png');
  try {
    const url =
      'https://api.qrserver.com/v1/create-qr-code/?size=420x420&margin=12&data=' +
      encodeURIComponent('http://' + ip + ':' + PORT + '/');
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    fs.writeFileSync(target, Buffer.from(await r.arrayBuffer()));
    console.log('  手机扫码：http://' + ip + ':' + PORT + '/');
  } catch {
    if (fs.existsSync(target)) console.log('  手机访问：http://' + ip + ':' + PORT + '/');
  }
}

// 后台刷新（同一时刻只跑一个）
let refreshTimer = null;
function triggerRefresh(trigger) {
  if (refreshStatus().running) return false;
  refreshOnce({ trigger }).then((r) => {
    if (r.ok) console.log(`[refresh] ${r.fetched} 个特惠，新史低 ${r.newLow} 个，用时 ${(r.durationMs / 1000).toFixed(1)}s`);
    else console.log('[refresh] 失败：', r.error || r.message);
  });
  return true;
}

const server = http.createServer(async (req, res) => {  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  try {
    if (p === '/api/state') {
      const st = getState();
      st.itad = itadStatus();
      st.lanUrls = lanAddrs().map((ip) => 'http://' + ip + ':' + PORT);
      return sendJson(res, 200, st);
    }
    if (p === '/api/client-info') {
      console.log('[client]', url.searchParams.get('w'), 'x', url.searchParams.get('h'), 'dpr', url.searchParams.get('dpr'), 'sw', url.searchParams.get('sw'));
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/enrich') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '用 POST' });
      const body = await readBody(req);
      let limit = 40;
      try {
        limit = Number(JSON.parse(body || '{}').limit) || 40;
      } catch {}
      const list = queryList({ tab: 'all', pageSize: 120, page: 1 }).items.slice(0, Math.min(120, limit));
      const ids = list.map((x) => x.appid);
      const r = await enrichNow(ids, { budget: ids.length });
      return sendJson(res, 200, { ...r, requested: ids.length, itad: itadStatus() });
    }
    if (p === '/api/image-search') {
      // 上传图片认作品：body 是图片二进制（前端先压到 1.5MB 以内）
      if (req.method !== 'POST') return sendJson(res, 405, { error: '用 POST' });
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const buf = Buffer.concat(chunks);
      if (!buf.length) return sendJson(res, 400, { error: '没有收到图片' });
      if (buf.length > 8 * 1024 * 1024) return sendJson(res, 413, { error: '图片太大' });
      const mode = url.searchParams.get('mode') || 'auto';
      const r = await identifyImage(buf, {
        mode,
        base: process.env.VISION_BASE || '',
        key: process.env.VISION_KEY || '',
        model: process.env.VISION_MODEL || '',
      });
      return sendJson(res, 200, r);
    }
    if (p === '/api/catalog-search') {
      // 全库目录搜索：雷达只放特惠，但用户想搜什么游戏都能搜到（没打折的标"未在特惠中"）
      const q = url.searchParams.get('q') || '';
      return sendJson(res, 200, searchCatalog(q, Number(url.searchParams.get('limit')) || 12));
    }
    if (p === '/api/list') {
      const q = Object.fromEntries(url.searchParams.entries());
      const data = queryList(q);
      // 顺手给这一页补 ITAD 史低（不阻塞返回，补完下次刷新页面就能看到）
      if (itadStatus().hasKey && data.items.length) {
        const ids = data.items.slice(0, 10).map((x) => x.appid);
        setImmediate(() => {
          enrichNow(ids, { budget: 10 }).catch(() => {});
        });
      }
      return sendJson(res, 200, data);
    }
    if (p.startsWith('/api/game/')) {
      const appid = Number(p.split('/')[3]);
      // 详情页同步补一次，确保打开就能看到权威史低
      if (itadStatus().hasKey && appid) {
        try {
          await Promise.race([enrichNow([appid], { budget: 1 }), new Promise((r) => setTimeout(r, 6000))]);
        } catch {}
      }
      const g = getGame(appid);
      if (!g) return sendJson(res, 404, { error: '没有这个游戏的数据' });
      return sendJson(res, 200, g);
    }
    if (p === '/api/weekly') {
      return sendJson(res, 200, getWeeklyList(url.searchParams.get('week')));
    }
    if (p === '/api/refresh') {
      if (req.method === 'POST') {
        const started = triggerRefresh('manual');
        return sendJson(res, 200, { started, status: refreshStatus() });
      }
      return sendJson(res, 200, refreshStatus());
    }
    if (p === '/api/export.csv') {
      const csv = exportCsv();
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="steam-lows.csv"',
        'Cache-Control': 'no-store',
      });
      return res.end('\ufeff' + csv);
    }
    if (p === '/api/config') {
      if (req.method === 'POST') {
        const body = await readBody(req);
        let patch = {};
        try {
          patch = JSON.parse(body || '{}');
        } catch {}
        const next = saveConfig(patch);
        return sendJson(res, 200, {
          ok: true,
          config: { ...next, itadKey: next.itadKey ? '***' : '' },
        });
      }
      const c = loadConfig();
      return sendJson(res, 200, { ...c, itadKey: c.itadKey ? '***' : '', itad: itadStatus() });
    }

    // 静态文件
    if (p === '/' || p === '/index.html') {
      return sendFile(res, path.join(PUBLIC, 'index.html'));
    }
    const safe = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
    const file = path.join(PUBLIC, safe);
    if (!file.startsWith(PUBLIC)) {
      res.writeHead(403);
      return res.end('403');
    }
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      return sendFile(res, file, p.startsWith('/icons/') ? 'public, max-age=86400' : 'no-cache');
    }
    // SPA 回退
    return sendFile(res, path.join(PUBLIC, 'index.html'));
  } catch (e) {
    console.error('[error]', e);
    return sendJson(res, 500, { error: String(e && e.message ? e.message : e) });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const ifaces = os.networkInterfaces();
  const lan = [];
  for (const list of Object.values(ifaces)) {
    for (const it of list || []) {
      if (it.family === 'IPv4' && !it.internal) lan.push(it.address);
    }
  }
  console.log('');
  console.log('  Steam 史低雷达 已启动');
  console.log('  电脑：  http://localhost:' + PORT);
  for (const ip of lan) console.log('  手机：  http://' + ip + ':' + PORT + '   （同一个 WiFi）');
  console.log('');

  // 启动时数据过期就后台刷一次
  if (isStale()) {
    console.log('  数据已过期，后台刷新中…');
    triggerRefresh('startup');
  }
  ensureQr();

  // 定时刷新
  const cfg2 = loadConfig();
  if (cfg2.autoRefresh) {
    setInterval(
      () => {
        if (isStale()) triggerRefresh('schedule');
      },
      Math.max(5, cfg2.refreshHours * 60) * 60 * 1000
    );
  }
});

process.on('SIGINT', () => {
  try {
    flushArchive();
  } catch {}
  console.log('\n  已退出');
  process.exit(0);
});
