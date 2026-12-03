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
  var REMOTE_BASE = 'https://chaowuanqing.github.io/steam-lows/';
  var IN_APP = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.protocol === 'https:';
  var DATA_BASE = IN_APP ? REMOTE_BASE : './';
  var RANK = { newLow: 0, tieLow: 1, nearLow: 2, first: 3, normal: 4 };
  var WEEK = 7 * 86400000;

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
    var c = { newLow: 0, tieLow: 0, nearLow: 0, first: 0, normal: 0, atLow: 0, weekNew: 0, popular: 0, cheap: 0, free: 0 };
    var now = Date.now();
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      c[it.status] = (c[it.status] || 0) + 1;
      if (it.atLow) c.atLow++;
      if (it.status === 'newLow' && (it.lowAt || 0) >= now - WEEK) c.weekNew++;
      if ((it.reviewCount || 0) >= 1000) c.popular++;
      if (it.finalPrice > 0 && it.finalPrice <= 1000) c.cheap++;
      if (it.discount >= 100) c.free++;
    }
    return {
      updatedAt: DATA.updatedAt,
      currency: DATA.currency || 'CNY',
      currencySymbol: DATA.currencySymbol || '¥',
      archive: {
        firstAt: DATA.firstAt || null,
        days: DATA.days || 1,
        refreshes: DATA.refreshes || 0,
        gamesTracked: items.length,
      },
      counts: c,
      totalSpecials: items.length,
      refresh: { running: false, phase: '', done: 0, total: 0, error: null },
      config: { cc: 'cn', refreshHours: DATA.refreshHours || 6, autoRefresh: false, hasItadKey: false },
      itad: { hasKey: false, country: 'CN', gamesWithLow: DATA.itadCount || 0 },
      lanUrls: [],
      staticMode: true,
    };
  }

  function buildList(p) {
    var items = DATA.items.slice();
    var tab = p.tab || 'all';
    var q = (p.q || '').trim().toLowerCase();
    var sort = p.sort || 'smart';
    var minDiscount = Number(p.minDiscount || 0);
    var maxPrice = Number(p.maxPrice || 0);

    if (q) {
      var words = q.split(/\s+/);
      items = items.filter(function (it) {
        var hay = (it.name + ' ' + it.appid).toLowerCase();
        return words.every(function (w) { return hay.indexOf(w) >= 0; });
      });
    }
    if (minDiscount > 0) items = items.filter(function (it) { return it.discount >= minDiscount; });
    if (maxPrice > 0) items = items.filter(function (it) { return it.finalPrice <= maxPrice * 100; });

    if (tab === 'low') items = items.filter(function (it) { return it.atLow === true; });
    else if (tab === 'week') items = items.filter(function (it) { return it.status === 'newLow' && (it.lowAt || 0) >= Date.now() - WEEK; });
    else if (tab === 'tie') items = items.filter(function (it) { return it.status === 'tieLow'; });
    else if (tab === 'near') items = items.filter(function (it) { return it.status === 'nearLow'; });
    else if (tab === 'popular') items = items.filter(function (it) { return (it.reviewCount || 0) >= 1000; });
    else if (tab === 'cheap') items = items.filter(function (it) { return it.finalPrice > 0 && it.finalPrice <= 1000; });
    else if (tab === 'free') items = items.filter(function (it) { return it.discount >= 100 || (it.finalPrice === 0 && it.discount >= 99); });

    if (tab === 'popular') {
      items.sort(function (a, b) {
        return (b.atLow ? 1 : 0) - (a.atLow ? 1 : 0) || b.discount - a.discount || (b.reviewCount || 0) - (a.reviewCount || 0);
      });
    } else if (tab === 'cheap' || tab === 'free') {
      if (sort === 'price') items.sort(function (a, b) { return a.finalPrice - b.finalPrice || b.discount - a.discount; });
      else items.sort(function (a, b) { return tier(a) - tier(b) || a.finalPrice - b.finalPrice || b.discount - a.discount; });
    } else if (sort === 'discount') items.sort(function (a, b) { return b.discount - a.discount || a.finalPrice - b.finalPrice; });
    else if (sort === 'price') items.sort(function (a, b) { return a.finalPrice - b.finalPrice; });
    else if (sort === 'newest') items.sort(function (a, b) { return (b.lowAt || 0) - (a.lowAt || 0); });
    else if (sort === 'review') items.sort(function (a, b) { return (b.reviewPercent || 0) - (a.reviewPercent || 0); });
    else if (sort === 'name') items.sort(function (a, b) { return a.name.localeCompare(b.name, 'zh-CN'); });
    else {
      items.sort(function (a, b) {
        return (RANK[a.status] || 9) - (RANK[b.status] || 9) || tier(a) - tier(b) ||
          b.discount * (0.45 + 0.55 * ((b.reviewPercent || 60) / 100)) - a.discount * (0.45 + 0.55 * ((a.reviewPercent || 60) / 100));
      });
    }

    var pageSize = Math.min(120, Math.max(12, Number(p.pageSize) || 48));
    var page = Math.max(1, Number(p.page) || 1);
    return {
      items: items.slice((page - 1) * pageSize, page * pageSize),
      total: items.length,
      page: page,
      pageSize: pageSize,
      updatedAt: DATA.updatedAt,
      currency: DATA.currency,
      currencySymbol: DATA.currencySymbol,
    };
  }

  function buildGame(appid) {
    var it = null;
    for (var i = 0; i < DATA.items.length; i++) if (DATA.items[i].appid === appid) { it = DATA.items[i]; break; }
    if (!it) return null;
    return {
      item: it,
      history: it.low ? [[new Date(it.firstSeen || DATA.updatedAt).toISOString(), it.finalPrice, it.discount]] : [],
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

    if (path === '/api/state') return json(buildState());
    if (path === '/api/list') return json(buildList(qs));
    if (path.indexOf('/api/game/') === 0) {
      var g = buildGame(Number(path.split('/')[3]));
      return g ? json(g) : json({ error: '没有这个游戏的数据' });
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
    return fetch(DATA_BASE + 'data/latest.json', { cache: 'default' }).then(function (r) {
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
      var settings = document.getElementById('btn-settings');
      if (settings) settings.style.display = 'none';
      var exportBtn = document.getElementById('btn-export');
      if (exportBtn) exportBtn.style.display = 'none';
    } catch (e) {}
  }

  var origFetch = window.fetch.bind(window);
  var mode = null; // 'local' 有后端 | 'static' 纯静态
  var ready = new Promise(function (resolve) {
    // APK 壳里没有后端，也不用去探活（WebView 的本地服务器对未知路径的响应不可靠），
    // 直接按静态模式加载线上数据。
    if (IN_APP) {
      loadData()
        .then(function (d) {
          DATA = d;
          mode = 'static';
          resolve('static');
          markStaticUiSoon(0);
          try { window.dispatchEvent(new Event('static-ready')); } catch (e) {}
        })
        .catch(function (e) {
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
      loadData()
        .then(function (d) {
          DATA = d;
          mode = 'static';
          resolve('static');
          markStaticUiSoon(0);
          if ('serviceWorker' in navigator && location.protocol !== 'file:' && !IN_APP) {
            navigator.serviceWorker.register('./sw.js').catch(function () {});
          }
          try { window.dispatchEvent(new Event('static-ready')); } catch (e) {}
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
