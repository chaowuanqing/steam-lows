/*
 * 静态版数据适配层（只在没有后端时生效）
 * 部署到 GitHub Pages 时，页面靠这份脚本把 /api/* 的请求接到 data/latest.json 上，
 * 前端代码一行都不用改。本地开着 node 服务时，这个脚本自动让路。
 */
(function () {
  'use strict';

  var DATA = null;
  var READY = false;

  /*
   * 打包成 APK 时（Capacitor 壳），页面 origin 是 https://localhost，
   * 本地没有 data/ 目录，数据必须去线上取。网站在 Pages 上时仍然走同目录的 data/。
   */
  var REMOTE_BASE = 'https://suizhi-web.pages.dev/';
  var IN_APP = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.protocol === 'https:';
  var DATA_BASE = (IN_APP || location.hostname === 'app.local') ? REMOTE_BASE : './';
  var FIRST_TABS = { all: 1, low: 1, week: 1, popular: 1, cheap: 1, free: 1, tie: 1, near: 1, gal: 1 };
  var FIRST_PAGE_MAX = 6;
  var FIRST_PAGES = {};
  // 周报要用绝对地址去 Pages 拉 data/weekly.json（GitHub Pages 带 CORS *）
  try { window.szDataBase = DATA_BASE; } catch (e) {}

  // 「我的」页里的数据更新开关（localStorage，启动时读）
  function lsOn(k) {
    try { return localStorage.getItem(k) === '1'; } catch (e) { return false; }
  }
  function fallbackWifi() {
    try {
      var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (!c) return true;
      if (c.type) return c.type === 'wifi' || c.type === 'ethernet';
      return true;  // effectiveType 在 Wi-Fi 下也常是 4g，区分不了，不拦
    } catch (e) { return true; }
  }
  function checkWifi(cb) {
    try {
      var p = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo;
      if (p && p.isWifi) {
        p.isWifi().then(function (r) { cb(!(r && r.wifi === false)); }).catch(function () { cb(fallbackWifi()); });
        return;
      }
    } catch (e) {}
    cb(fallbackWifi());
  }
  var RANK = { newLow: 0, tieLow: 1, nearLow: 2, first: 3, normal: 4 };
  var WEEK = 7 * 86400000;

  // 带超时的 fetch：网络卡住时别让首屏一直转圈
  function fetchTimeout(url, opts, ms) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms || 12000);
    var o = {};
    if (opts) for (var k in opts) o[k] = opts[k];
    o.signal = ctrl.signal;
    return fetch(url, o).then(function (r) {
      clearTimeout(timer);
      return r;
    }, function (e) {
      clearTimeout(timer);
      throw e;
    });
  }

  // 查询逻辑（去重 / 筛选 / 中文+模糊搜索 / 排序）都在这份共用模块里，
  // 和本地后端的 lib/engine.mjs 用同一套代码，保证线上搜到的和本地一样。
  // 万一 query.js 没加载成功（老缓存），退化成一个"只分页"的兜底，页面不至于白屏。
  var Q = window.SZQuery || {
    query: function (p) {
      var items = (p.items || []).slice();
      var pageSize = Math.min(120, Math.max(12, Number(p.pageSize) || 48));
      var page = Math.max(1, Number(p.page) || 1);
      return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page: page, pageSize: pageSize };
    },
    counts: function (items) {
      var c = { all: (items || []).length, deals: 0, newLow: 0, tieLow: 0, nearLow: 0, first: 0, atLow: 0, weekNew: 0, popular: 0, cheap: 0, free: 0 };
      for (var i = 0; i < (items || []).length; i++) {
        var it = items[i];
        if (c[it.status] != null) c[it.status]++;
        if (it.atLow) c.atLow++;
      }
      return c;
    },
  };

  function json(obj) {
    return new Response(JSON.stringify(obj), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  function tier(it) {
    if ((it.originalPrice || 0) > 60000) return 4;
    var n = it.reviewCount || 0;
    return n >= 500 ? 0 : n >= 100 ? 1 : n >= 20 ? 2 : 3;
  }

  function buildState() {
    var items = DATA.items;
    // 首屏快数据里已经带了算好的 counts（那会儿没有全量数据，不能重算）
    var c = DATA.partial && DATA.counts ? JSON.parse(JSON.stringify(DATA.counts)) : Q.counts(items);
    // Galgame 页签的数字要把「没打折的」也算进去（列表就是这么显示的）
    return Promise.all([loadVN(), loadJP()]).then(function (r) {
      var vn = r[0];
      var merged = mergeVN(mergeVN(items, vn), JP_ITEMS).filter(function (x) { return x.gal; });
      c.gal = Q.collapseSeries(Q.dropNoise(merged), 4).length;
      return {
      updatedAt: DATA.updatedAt,
      currency: DATA.currency || 'CNY',
      currencySymbol: DATA.currencySymbol || '¥',
      archive: {
        firstAt: DATA.firstAt || null,
        days: DATA.days || 1,
        refreshes: DATA.refreshes || 0,
        gamesTracked: DATA.totalGames || items.length,
      },
      counts: c,
      // 首屏只带 deals 快数据时 items.length 只是“雷达里那几条”，总特惠数用 counts.all
      totalSpecials: (c && c.all) || items.length,
      refresh: { running: false, phase: '', done: 0, total: 0, error: null },
      config: { cc: 'cn', refreshHours: DATA.refreshHours || 6, autoRefresh: false, hasItadKey: false },
      itad: { hasKey: false, country: 'CN', gamesWithLow: DATA.itadCount || 0 },
      lanUrls: [],
      staticMode: true,
      };
    });
  }

  // 全库目录（19 万条）：只在搜索落空时才懒加载，别拖慢首屏
  var CATALOG = null;
  var catalogPromise = null;

  function loadCatalog() {
    if (catalogPromise) return catalogPromise;
    catalogPromise = fetchTimeout(DATA_BASE + 'data/catalog.json', { cache: 'default' }, 15000)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (j) {
        // 紧凑行格式 "appid|名字|价格"：用 prepareCatalog 一次性预归一化，
        // 不建 19 万个对象（手机内存扛不住、也慢）
        var rows = (j.items || []).filter(function (x) { return typeof x === 'string'; });
        CATALOG = Q.prepareCatalog(rows);
        CATALOG.updatedAt = j.updatedAt || null;
        return CATALOG;
      })
      .catch(function () {
        CATALOG = { n: 0, lines: [], appids: new Int32Array(0), norms: [], names: [], prices: [] };
        return CATALOG;
      });
    return catalogPromise;
  }

  function catalogSearch(q, limit) {
    if (!q) return { items: [], total: 0 };
    return loadCatalog().then(function (prep) {
      var items = Q.searchCatalogIndex(prep, q, limit || 12);
      return { items: items, total: items.length, updatedAt: prep.updatedAt || null };
    });
  }


  // galgame 全库（含没打折的）：Galgame 页签要能看到它们，标「未打折」
  var VN = null;
  var vnPromise = null;

  function loadVN() {
    if (vnPromise) return vnPromise;
    vnPromise = fetchTimeout(DATA_BASE + 'data/vn.json', { cache: 'default' }, 12000)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (j) {
        var list = [];
        var rows = j.items || [];
        for (var i = 0; i < rows.length; i++) {
          var row = rows[i];
          if (typeof row !== 'string') continue;
          var a = row.indexOf('|');
          var b = row.lastIndexOf('|');
          var appid = Number(row.slice(0, a));
          var name = row.slice(a + 1, b);
          var priceStr = row.slice(b + 1);
          if (!appid || !name) continue;
          list.push({
            appid: appid,
            name: name,
            finalPrice: priceStr === '' ? null : Number(priceStr),
            originalPrice: priceStr === '' ? null : Number(priceStr),
            discount: 0,
            status: 'none',
            atLow: false,
            gal: 1,
            offSale: 1,
            reviewCount: 0,
            reviewPercent: 0,
            capsule: 'https://cdn.akamai.steamstatic.com/steam/apps/' + appid + '/header.jpg',
          });
        }
        VN = list;
        return VN;
      })
      .catch(function () {
        VN = [];
        return VN;
      });
    return vnPromise;
  }

  /** 把「未打折的 galgame」并进特惠数据（已在特惠里的不重复） */
  function mergeVN(items, vn) {
    if (!vn || !vn.length) return items;
    var have = Object.create(null);
    for (var i = 0; i < items.length; i++) have[items[i].appid] = 1;
    var out = items.slice();
    for (var j = 0; j < vn.length; j++) if (!have[vn[j].appid]) out.push(vn[j]);
    return out;
  }


  // 「日本作品」：data/vn-jp.json 是「视觉小说标签 + 支持日语」的那批作品
  // 里面既有 appid 列表（打标记用），也有 "appid|名字|价格" 原始行（当作没打折的 galgame 补充源）
  var jpPromise = null;
  var JP = null;      // Set<appid>
  var JP_ITEMS = [];  // 补充进 Galgame 页签的条目
  function loadJP() {
    if (jpPromise) return jpPromise;
    jpPromise = fetchTimeout(DATA_BASE + 'data/vn-jp.json', { cache: 'default' }, 12000)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (j) {
        JP = new Set(j.appids || []);
        JP_ITEMS = [];
        for (var i = 0; i < (j.items || []).length; i++) {
          var row = j.items[i];
          if (typeof row !== 'string') continue;
          var a = row.indexOf('|');
          var b = row.lastIndexOf('|');
          var appid = Number(row.slice(0, a));
          var name = row.slice(a + 1, b);
          var priceStr = row.slice(b + 1);
          if (!appid || !name) continue;
          var price = priceStr === '' ? null : Number(priceStr);
          JP_ITEMS.push({
            appid: appid,
            name: name,
            finalPrice: price,
            originalPrice: price,
            discount: 0,
            status: 'none',
            atLow: false,
            gal: 1,
            jp: 1,
            offSale: 1,
            reviewCount: 0,
            reviewPercent: 0,
          });
          if (!JP.has(appid)) JP.add(appid);
        }
        return JP;
      })
      .catch(function () {
        JP = new Set();
        JP_ITEMS = [];
        return JP;
      });
    return jpPromise;
  }

  function markJP(items) {
    if (!JP || !JP.size) return items;
    for (var i = 0; i < items.length; i++) if (JP.has(items[i].appid)) items[i].jp = 1;
    return items;
  }

  // 当前特卖活动（data/events.json 由 CI 抓取）
  var evPromise = null;
  function loadEvents() {
    if (evPromise) return evPromise;
    evPromise = fetchTimeout(DATA_BASE + 'data/events.json', { cache: 'default' }, 12000)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .catch(function () {
        return { events: [] };
      });
    return evPromise;
  }

  function buildEvents() {
    return loadEvents().then(function (j) {
      var byId = Object.create(null);
      for (var i = 0; i < DATA.items.length; i++) byId[DATA.items[i].appid] = DATA.items[i];
      var events = (j.events || []).map(function (ev) {
        var ids = ev.appids || [];
        var games = [];
        for (var k = 0; k < ids.length; k++) {
          var it = byId[ids[k]];
          if (it) games.push(it);
        }
        games.sort(function (a, b) {
          return (b.discount || 0) - (a.discount || 0) || (b.reviewCount || 0) - (a.reviewCount || 0);
        });
        return {
          slug: ev.slug,
          name: ev.name,
          url: ev.url,
          cover: ev.cover || '',
          endsAt: ev.endsAt || 0,
          total: ids.length,
          onSale: games.length,
          games: games.slice(0, 120),
        };
      });
      events.sort(function (a, b) {
        return (b.onSale || 0) - (a.onSale || 0);
      });
      return { updatedAt: j.updatedAt || null, events: events };
    });
  }

  function listFrom(p, items) {
    var r = Q.query({
      items: items,
      tab: p.tab || 'deals',
      q: p.q || '',
      sort: p.sort || 'smart',
      minDiscount: p.minDiscount || 0,
      maxPrice: p.maxPrice || 0,
      onlyWithLow: p.onlyWithLow === '1' || p.onlyWithLow === true,
      jpOnly: p.jpOnly === '1' || p.jpOnly === true,
      page: p.page,
      pageSize: p.pageSize,
      now: Date.now(),
    });
    r.updatedAt = DATA.updatedAt;
    r.currency = DATA.currency;
    r.currencySymbol = DATA.currencySymbol;
    return r;
  }

  function buildList(p) {
    // Galgame 页签要带上「没打折的」全库作品 → 需要异步读一次 vn.json + vn-jp.json
    var isGal = (p.tab || 'deals') === 'gal';
    var viaVN = isGal ? loadVN() : Promise.resolve(null);
    // 打「日本作品」标记（第一次懒加载 vn-jp.json，之后就是内存里的 Set）
    return Promise.all([viaVN, loadJP()]).then(function (r) {
      var vn = r[0];
      var items = DATA.items;
      if (isGal) {
        items = mergeVN(items, vn);
        items = mergeVN(items, JP_ITEMS); // 支持日语的视觉小说也当「没打折的 galgame」补进来
      }
      return listFrom(p, markJP(items));
    });
  }

  function loadFirstPage(tab, page, qs) {
    var key = tab + '-' + page;
    if (FIRST_PAGES[key]) return FIRST_PAGES[key];
    FIRST_PAGES[key] = fetchTimeout(DATA_BASE + 'data/first-' + tab + '-' + page + '.json', { cache: 'default' }, 8000)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (j) {
        j.currency = j.currency || DATA.currency;
        j.currencySymbol = j.currencySymbol || DATA.currencySymbol;
        return j;
      })
      .catch(function () {
        delete FIRST_PAGES[key];
        return ensureFull().then(function () { return buildList(qs); });
      });
    return FIRST_PAGES[key];
  }

  // 价格历史按 appid % 4 分片（单文件约 11MB）；Cloudflare Pages 单文件上限 25MiB，整份 44MB 传不上去
  var HIST_SHARDS = null, HIST_SHARD_PROMISES = null;
  function loadHistShard(appid) {
    if (!HIST_SHARDS) HIST_SHARDS = {};
    if (!HIST_SHARD_PROMISES) HIST_SHARD_PROMISES = {};
    var n = Math.abs(Number(appid) || 0) % 4;
    if (HIST_SHARDS[n]) return Promise.resolve(HIST_SHARDS[n]);
    if (HIST_SHARD_PROMISES[n]) return HIST_SHARD_PROMISES[n];
    HIST_SHARD_PROMISES[n] = fetchTimeout(DATA_BASE + 'data/hist-' + n + '.json', { cache: 'default' }, 15000)
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { var o = (j && j.points) || {}; HIST_SHARDS[n] = o; return o; })
      .catch(function () { HIST_SHARDS[n] = {}; return HIST_SHARDS[n]; });
    return HIST_SHARD_PROMISES[n];
  }
  function buildGame(appid, histPoints) {
    var it = null;
    for (var i = 0; i < DATA.items.length; i++) if (DATA.items[i].appid === appid) { it = DATA.items[i]; break; }
    if (!it) return null;
    var pts = histPoints;
    return {
      item: it,
      history: (pts && pts.length > 1) ? pts : (it.low ? [[new Date(it.firstSeen || DATA.updatedAt).toISOString(), it.finalPrice, it.discount]] : []),
      stat: {
        firstSeen: it.firstSeen,
        seen: it.seen || 1,
        low: it.low,
        lowAt: it.lowAt,
        lowDiscount: it.discount,
        maxDiscount: it.discount,
        basePrice: it.originalPrice,
        itadLow: it.itadLow == null ? null : it.itadLow,
        itadLowAt: it.itadLowAt == null ? null : it.itadLowAt,
        itadLowShop: it.itadLow ? 'Steam' : null,
        itadAt: null,
      },
      currency: DATA.currency,
      currencySymbol: DATA.currencySymbol,
    };
  }

  function handle(input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var path = url.split('?')[0];
    var qs = {};
    var qIdx = url.indexOf('?');
    if (qIdx >= 0) {
      url.substring(qIdx + 1).split('&').forEach(function (kv) {
        var i = kv.indexOf('=');
        if (i > 0) qs[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1));
      });
    }

    if (path === '/api/state') return Promise.resolve(buildState()).then(json);
    if (path === '/api/events') return buildEvents().then(json);

    // 首屏快数据：史低雷达整份 + 其它页签预生成的首屏 24 条；搜索/翻页/细节才等全量
    if (DATA && DATA.partial) {
      var tb = qs.tab || 'deals';
      var pno = Number(qs.page || 1) || 1;
      if (path === '/api/list' && FIRST_TABS[tb] && pno >= 1 && pno <= FIRST_PAGE_MAX && !qs.q
          && !(Number(qs.minDiscount) > 0) && !(Number(qs.maxPrice) > 0)
          && qs.jpOnly !== '1' && (!qs.sort || qs.sort === 'smart')) {
        return loadFirstPage(tb, pno, qs).then(json);
      }
      var needFull = false;
      if (path === '/api/list') {
        if (tb !== 'deals' || qs.q || Number(qs.minDiscount) > 0 || Number(qs.maxPrice) > 0 || qs.jpOnly === '1') needFull = true;
      } else if (path === '/api/catalog-search' || path.indexOf('/api/game/') === 0 || path === '/api/watch') {
        needFull = true;
      }
      if (needFull) {
        return ensureFull().then(function () {
          return handle(input, init);
        });
      }
    }
    if (path === '/api/list') return Promise.resolve(buildList(qs)).then(json);
    if (path === '/api/catalog-search') {
      // 全库目录搜索是异步的（要懒加载 catalog.json），这里单独返回 Promise
      return catalogSearch((qs.q || '').trim(), Number(qs.limit) || 12).then(json);
    }
    if (path.indexOf('/api/game/') === 0) {
      var gid = Number(path.split('/')[3]);
      return loadHistShard(gid).then(function (hp) {
        var g = buildGame(gid, hp && hp[gid]);
        return g ? json(g) : json({ error: '没有这个游戏的数据' });
      });
    }
    if (path === '/api/refresh') return json({ started: false, status: { running: false }, staticMode: true });
    if (path === '/api/enrich') return json({ ok: false, reason: 'static' });
    if (path === '/api/weekly') return json({ weeks: [] });
    if (path === '/api/config') return json({ cc: 'cn', refreshHours: DATA.refreshHours || 6, itadKey: '', itad: { hasKey: false } });
    if (path === '/api/export.csv') return new Response('appid,name,discount\n', { headers: { 'Content-Type': 'text/csv' } });
    return json({ error: 'static mode: ' + path });
  }

  // 先试着连本地服务：连得上就让路（本地开发 / 电脑本机用）
  // 注意：这里必须用 origFetch，不能用被替换过的 window.fetch，
  // 否则会绕回自己的拦截器、等自己的 ready，形成死锁（静态站白屏）。
  function probeLocal() {
    return new Promise(function (resolve) {
      var ctrl = new AbortController();
      var timer = setTimeout(function () { ctrl.abort(); resolve(false); }, 1200);
      origFetch('/api/state', { signal: ctrl.signal })
        .then(function (r) { clearTimeout(timer); resolve(r.ok); })
        .catch(function () { clearTimeout(timer); resolve(false); });
    });
  }

  function loadData() {
    // 不要用 no-store：那会让每次进入都重新下载整个 7MB 数据文件。
    // 用默认缓存策略，配合下面的数据版本号做“变了才重下”。
    return fetchTimeout(DATA_BASE + 'data/latest.json', { cache: 'default' }, 20000).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function markStaticUi() {
    try {
      var btn = document.getElementById('btn-refresh');
      if (btn) {
        btn.disabled = true;
        btn.title = '静态版：数据由 GitHub Actions 每 6 小时更新一次';
        btn.innerHTML = '<span class="dot"></span>自动更新';
      }
      var exportBtn = document.getElementById('btn-export');
      if (exportBtn) exportBtn.style.display = 'none';
    } catch (e) {}
  }

  var origFetch = window.fetch.bind(window);
  var mode = null; // 'local' 有后端 | 'static' 纯静态

  // 首屏快数据：只含「史低雷达」那份（几十 KB），先让页面出来；
  // 全量数据（6MB+）在后台继续加载，切到别的页签时再等它。
  var fullPromise = null;
  function ensureFull() {
    if (fullPromise) return fullPromise;
    fullPromise = loadData()
      .then(function (d) {
        DATA = d;
        DATA.partial = false;
        try { window.dispatchEvent(new Event('full-ready')); } catch (e) {}
        return d;
      })
      .catch(function (e) {
        console.warn('全量数据加载失败（先用首屏数据顶着）', e);
        return DATA;
      });
    return fullPromise;
  }

  function loadFast(cacheMode) {
    return fetchTimeout(DATA_BASE + 'data/deals.json', { cache: cacheMode || 'default' }, 10000)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .catch(function () {
        return null;
      });
  }

  // 先把快数据装上，再在后台补全量
  // 数据更新策略（在「我的」页里切换，下次启动生效）：
  //   - 仅 Wi-Fi 自动更新：当前不是 Wi-Fi 时，快数据用缓存，不自动拉全量
  //   - 省流量模式：永远不自动拉全量，等用户搜索 / 进作品库时再按需加载
  function bootStatic(resolve) {
    var wifiOnly = lsOn('steam-lows.wifiOnly');
    var saver = lsOn('steam-lows.dataSaver');
    return new Promise(function (done) {
      if (!wifiOnly || saver) done(true);
      else checkWifi(done);
    }).then(function (isWifi) {
      var mobile = wifiOnly && !isWifi;
      var allowFull = !saver && !mobile;
      return loadFast(mobile ? 'force-cache' : 'default').then(function (fast) {
        if (fast && fast.items && fast.items.length) {
          DATA = fast;
          DATA.partial = true;
          mode = 'static';
          resolve('static');
          markStaticUiSoon(0);
          try { window.dispatchEvent(new Event('static-ready')); } catch (e) {}
          // 全量 latest.json 20MB 很拖手机：不在启动时自动拉/解析，等用户进「全部特惠 / 搜索 / 作品详情 / Galgame」再按需加载
          return;
        }
        // 没有快数据（老版本产物）→ 老老实实等全量
        return ensureFull().then(function () {
          mode = 'static';
          resolve('static');
          markStaticUiSoon(0);
          try { window.dispatchEvent(new Event('static-ready')); } catch (e) {}
        });
      });
    });
  }

  var ready = new Promise(function (resolve) {
    // APK 壳里没有后端，也不用去探活（WebView 的本地服务器对未知路径的响应不可靠），
    // 直接按静态模式加载线上数据。
    if (IN_APP) {
      bootStatic(resolve).catch(function (e) {
        console.warn('壳内数据加载失败（没网？）', e);
        mode = 'local';
        resolve('local');
      });
      return;
    }
    probeLocal().then(function (alive) {
      if (alive) {
        mode = 'local';
        resolve('local');
        return;
      }
      bootStatic(resolve)
        .then(function () {
          if ('serviceWorker' in navigator && location.protocol !== 'file:' && !IN_APP) {
            navigator.serviceWorker.register('./sw.js').catch(function () {});
          }
        })
        .catch(function (e) {
          console.warn('静态数据加载失败，退回直连', e);
          mode = 'local';
          resolve('local');
        });
    });
  });

  // 关键：立刻接管 fetch，并把 /api/* 请求挂起等 mode 确定，
  // 否则 app.js 启动时的第一批请求会先打到网络上然后 404。
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/api/') !== 0) return origFetch(input, init);
    return ready.then(function (m) {
      if (m === 'static') return handle(input, init);
      return origFetch(input, init);
    });
  };

  function markStaticUiSoon(delay) {
    setTimeout(markStaticUi, 600 + (delay || 0));
  }
})();
