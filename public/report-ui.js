/* Galgame 周报
 * 每周一刷新一次：日系新作 / 即将发售 / 近 30 天热门 / Steam 这周的 galgame 折扣。
 * 数据源：VNDB 公共 API（olang=ja 过滤掉欧美 AVN）+ 本站 /api/list（雷达的全量数据）。
 * 缓存：localStorage 按「周一日期」存一份，12 小时内不重复请求。
 */
(function () {
  'use strict';

  var page = document.getElementById('report-page');
  if (!page) return;

  var body = document.getElementById('report-body');
  var buildEl = document.getElementById('report-build');
  var RELAY = 'https://suizhi-relay.pages.dev';
  var VNDB = 'https://api.vndb.org/kana/vn';
  var CACHE_PREFIX = 'steam-lows.weekly:';
  var CACHE_MS = 12 * 60 * 60 * 1000;
  var LOADED = false;

  var FIELDS = 'id,title,alttitle,released,rating,votecount,image.url,developers{name},titles{lang,title}';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function shortDate(s) {
    s = String(s || '');
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    return m ? m[2] + '/' + m[3] : s;
  }

  /** 本周一 00:00 */
  function weekStart(now) {
    var d = new Date(now || Date.now());
    d.setHours(0, 0, 0, 0);
    var wd = (d.getDay() + 6) % 7;   // 周一=0
    d.setDate(d.getDate() - wd);
    return d;
  }

  function weekKey() {
    var d = weekStart();
    return 'steam-lows.weekly:' + ymd(d);
  }

  function cacheGet() {
    try {
      var raw = localStorage.getItem(weekKey());
      if (!raw) return null;
      var j = JSON.parse(raw);
      if (!j || !j.at || Date.now() - j.at > CACHE_MS) return null;
      return j.data;
    } catch (e) { return null; }
  }

  function cachePut(data) {
    try {
      localStorage.setItem(weekKey(), JSON.stringify({ at: Date.now(), data: data }));
    } catch (e) {}
  }

  function vndb(filters, sort, reverse, results) {
    var t0 = Date.now();
    return fetch(VNDB, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filters: filters, fields: FIELDS, sort: sort, reverse: !!reverse, results: results || 12 }),
    })
      .then(function (r) { return r.text().then(function (txt) {
        if (r.status === 429) throw new Error('VNDB 限流');
        try { return JSON.parse(txt); } catch (e) { throw new Error('VNDB 返回异常'); }
      }); })
      .then(function (j) { j._ms = Date.now() - t0; return j; });
  }

  function zhTitle(vn) {
    var zh = '', ja = '';
    (vn.titles || []).forEach(function (t) {
      var lang = String(t.lang || '');
      if (!zh && /^zh/i.test(lang)) zh = t.title || '';
      if (!ja && lang === 'ja') ja = t.title || '';
    });
    return zh || ja || vn.title || '';
  }

  function imgUrl(u) {
    if (!u) return '';
    if (!/vndb\.org/.test(u)) return u;
    return RELAY + '/api/img?u=' + encodeURIComponent(u);
  }

  function vnCard(vn) {
    var meta = [];
    if (vn.released) meta.push(shortDate(vn.released));
    if (vn.rating) meta.push('评分 ' + Number(vn.rating).toFixed(1));
    else if (vn.votecount) meta.push(vn.votecount + ' 人评');
    var dev = (vn.developers && vn.developers[0] && vn.developers[0].name) || '';
    if (dev) meta.push(dev);
    var img = vn.image && vn.image.url
      ? '<img loading="lazy" decoding="async" src="' + esc(imgUrl(vn.image.url)) + '" alt="">'
      : '<span class="brand-noimg">?</span>';
    return '<button class="brand-card" type="button" data-vn="' + esc(vn.id) + '">' + img +
      '<span class="brand-card-body"><b>' + esc(zhTitle(vn)) + '</b><small>' + esc(meta.join(' · ')) + '</small></span>' +
      '</button>';
  }

  function steamCard(it) {
    var price = it.finalPrice == null ? '—' : (it.finalPrice === 0 ? '免费' : '¥' + (it.finalPrice / 100).toFixed(2).replace(/\.00$/, ''));
    var meta = [];
    if (it.discount) meta.push('-' + it.discount + '%');
    if (it.reviewCount) meta.push(it.reviewCount + ' 评');
    return '<a class="brand-card" href="https://store.steampowered.com/app/' + esc(it.appid) + '/" target="_blank" rel="noopener">' +
      '<img loading="lazy" decoding="async" src="' + esc(it.capsule || '') + '" alt="">' +
      '<span class="brand-card-body"><b>' + esc(it.name) + '</b><small>' + esc(meta.join(' · ')) + ' · ' + esc(price) + '</small></span>' +
      '</a>';
  }

  function section(title, note, innerHtml) {
    return '<div class="report-sec"><h3>' + esc(title) + (note ? ' <span class="hint">' + esc(note) + '</span>' : '') + '</h3>' +
      (innerHtml || '<p class="hint">这一栏目暂时没有内容。</p>') + '</div>';
  }

  function grid(list) {
    if (!list || !list.length) return '';
    return '<div class="brand-grid">' + list.join('') + '</div>';
  }

  function render(data) {
    var ws = weekStart();
    var we = new Date(ws.getTime() + 6 * 86400000);
    var today = new Date();
    var html = '';

    html += section('本周新作', (data.freshNote ? data.freshNote + ' · ' : '') + shortDate(ymd(ws)) + '–' + shortDate(ymd(we)), grid((data.fresh || []).map(vnCard)));
    html += section('即将发售', '未来 30 天', grid((data.upcoming || []).map(vnCard)));
    html += section('近期热门', '近 30 天，按评分人数', grid((data.hot || []).map(vnCard)));
    html += section('Steam 这周的 galgame 折扣', '史低雷达里的 galgame', grid((data.deals || []).map(steamCard)));

    if (data.errors && data.errors.length) {
      html += '<p class="hint warn">部分数据没取到：' + esc(data.errors.join('；')) + '</p>';
    }
    html += '<p class="hint">周报每周一自动刷新；数据来自 VNDB（只取日系作品）和本站的史低雷达。' +
      '点作品卡片可以直接看简介、标签和下载。</p>';

    body.innerHTML = html;
    if (buildEl) {
      buildEl.textContent = '本周 ' + ymd(ws) + ' 起 · 生成于 ' + new Date(data.at || Date.now()).toLocaleString('zh-CN', { hour12: false });
    }

    Array.prototype.forEach.call(body.querySelectorAll('[data-vn]'), function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-vn');
        if (id && window.szOpenReportVn) window.szOpenReportVn(id);
      });
    });
  }

  function load() {
    if (LOADED) return;
    LOADED = true;
    var cached = cacheGet();
    if (cached) { render(cached); return; }
    if (body) body.innerHTML = '<p class="hint">读取本周情报…</p>';

    var ws = weekStart();
    var we = new Date(ws.getTime() + 6 * 86400000);
    var today = new Date();
    var in30 = new Date(today.getTime() + 30 * 86400000);
    var back30 = new Date(today.getTime() - 30 * 86400000);
    var errors = [];

    // 本周日系新作常常只有个位数，太少就放宽到近两周，免得周报第一栏空着
    var freshNote = '';
    var pFresh = vndb(['and', ['released', '>=', ymd(ws)], ['released', '<=', ymd(we)], ['olang', '=', 'ja']], 'released', true, 12)
      .then(function (j) {
        var list = j.results || [];
        if (list.length >= 3) return list;
        var back = new Date(ws.getTime() - 7 * 86400000);
        return vndb(['and', ['released', '>=', ymd(back)], ['released', '<=', ymd(we)], ['olang', '=', 'ja']], 'released', true, 12)
          .then(function (j2) {
            freshNote = '近两周';
            return (j2.results || []).concat(list.filter(function (v) { return !(j2.results || []).some(function (x) { return x.id === v.id; }); }));
          })
          .catch(function () { return list; });
      })
      .catch(function (e) { errors.push('本周新作：' + (e.message || e)); return []; });

    var pUp = vndb(['and', ['released', '>=', ymd(new Date(today.getTime() + 86400000))], ['released', '<=', ymd(in30)], ['olang', '=', 'ja']], 'released', false, 12)
      .then(function (j) { return j.results || []; })
      .catch(function (e) { errors.push('即将发售：' + (e.message || e)); return []; });

    var pHot = vndb(['and', ['released', '>=', ymd(back30)], ['olang', '=', 'ja']], 'votecount', true, 12)
      .then(function (j) { return j.results || []; })
      .catch(function (e) { errors.push('近期热门：' + (e.message || e)); return []; });

    var pDeals = fetch('/api/list?tab=gal&page=1&pageSize=12&sort=discount')
      .then(function (r) { return r.json(); })
      .then(function (j) { return (j && j.items) || []; })
      .catch(function (e) { errors.push('Steam 折扣：' + (e.message || e)); return []; });

    Promise.all([pFresh, pUp, pHot, pDeals]).then(function (r) {
      var data = { at: Date.now(), fresh: r[0], upcoming: r[1], hot: r[2], deals: r[3], errors: errors, freshNote: freshNote };
      cachePut(data);
      render(data);
    });
  }

  // 子导航切到「报告」时再加载（省流量）
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-galsub="report"]');
    if (!b) return;
    setTimeout(load, 60);
  });

  // 直接打开报告页（比如刷新后停在这个子页）时也加载
  if (page && !page.hidden) load();
  window.szLoadReport = load;
})();
