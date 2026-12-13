/* Galgame 周报
 * 每周一刷新一次：
 *   本周新作 / 本周汉化 / 即将发售 / 本周活跃会社 / 近 30 天热门 / Steam 本周折扣 / 正在进行的特卖
 * 数据源：VNDB 公共 API（vn + release，一律 olang=ja 只留日系）+ 本站 /api/list、/api/events。
 * 缓存：localStorage 按「周一日期」存一份，12 小时内不重复请求。
 */
(function () {
  'use strict';

  var page = document.getElementById('report-page');
  if (!page) return;

  var body = document.getElementById('report-body');
  var buildEl = document.getElementById('report-build');
  var RELAY = 'https://suizhi-relay.pages.dev';
  var VN_URL = 'https://api.vndb.org/kana/vn';
  var REL_URL = 'https://api.vndb.org/kana/release';
  var CACHE_MS = 12 * 60 * 60 * 1000;
  var LOADED = false;

  var VN_FIELDS = 'id,title,alttitle,released,rating,votecount,image.url,developers{name},titles{lang,title}';
  var REL_FIELDS = 'id,title,released,languages{lang,title},vns{id,title,alttitle,olang,image.url,titles{lang,title}},producers{id,name}';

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
  function weekStart(now) {
    var d = new Date(now || Date.now());
    d.setHours(0, 0, 0, 0);
    var wd = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - wd);
    return d;
  }
  function weekKey() { return 'steam-lows.weekly:' + ymd(weekStart()); }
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
    try { localStorage.setItem(weekKey(), JSON.stringify({ at: Date.now(), data: data })); } catch (e) {}
  }

  function postJson(url, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(function (r) {
      return r.text().then(function (txt) {
        if (r.status === 429) throw new Error('VNDB 限流');
        var j;
        try { j = JSON.parse(txt); } catch (e) { throw new Error('VNDB 返回异常'); }
        if (j && j.error) throw new Error(j.error);
        return j;
      });
    });
  }

  function vndb(filters, sort, reverse, results) {
    return postJson(VN_URL, { filters: filters, fields: VN_FIELDS, sort: sort, reverse: !!reverse, results: results || 12 });
  }
  function releases(filters, results) {
    return postJson(REL_URL, {
      filters: filters,
      fields: REL_FIELDS,
      sort: 'released',
      reverse: true,
      results: results || 20,
    });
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
  /** 会社名中文化：作品库那边有 ZH_BRANDS 词典，能借就借 */
  function zhBrandOf(name) {
    try {
      if (window.szZhBrand) return window.szZhBrand(name);
    } catch (e) {}
    return name;
  }

  function jpTitle(vn) {
    var ja = '';
    (vn.titles || []).forEach(function (t) { if (!ja && t.lang === 'ja') ja = t.title || ''; });
    return ja || vn.alttitle || vn.title || '';
  }

  /** 原生 HTTP GET（插件里新加的 httpGet）；桌面/网页退回 fetch */
  function nativeGet(url) {
    var C = window.Capacitor;
    var P = C && C.Plugins && C.Plugins.ScreenLingo;
    if (P && P.httpGet) return P.httpGet({ url: url });
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      return r.text().then(function (t) { return { status: r.status, body: t }; });
    });
  }

  function deHtml(s) {
    return String(s || '')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** 从百度结果页里抠出标题 + 链接 */
  function parseBaidu(html) {
    var out = [];
    var re = /<h3[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    var m;
    while ((m = re.exec(html)) && out.length < 5) {
      var title = deHtml(m[2]);
      if (!title || title.length < 4) continue;
      out.push({ title: title, url: m[1] });
    }
    return out;
  }

  /** 判断一条周边结果是什么性质：同人二创 / 官方手办 / 官方通贩 / 普通资讯 */
  function goodsKind(title) {
    var t = String(title || '');
    if (/联动|コラボ|联名|合作|咖啡厅|カフェ|快闪|期间限定|期间店/.test(t)) return 'collab';
    if (/同人|二创|自制|谷子|代购|二手|闲鱼|盗版|仿制|拼团/.test(t)) return 'fan';
    if (/Hpoi|手办维基/.test(t)) return 'figure';       // 手办库 = 正规厂商商品
    if (/公式|オフィシャル|官方|通贩|POP ?UP|予約|预约|正版|店头|特典/.test(t)) return 'official';
    return 'info';
  }

  var KIND_LABEL = { collab: '联动', figure: '手办', official: '官方', info: '资讯', fan: '二创' };

  /** 联动结果缓存：同一周同一部作品 24 小时内只抓一次（百度页面 2MB，很费流量） */
  var COLLAB_TTL = 24 * 60 * 60 * 1000;
  function collabCacheKey(title) {
    return 'steam-lows.collab:' + ymd(weekStart()) + ':' + title;
  }
  function collabCacheGet(title) {
    try {
      var raw = localStorage.getItem(collabCacheKey(title));
      if (!raw) return null;
      var j = JSON.parse(raw);
      if (!j || !j.at || Date.now() - j.at > COLLAB_TTL) return null;
      return j.items || null;
    } catch (e) { return null; }
  }
  function collabCachePut(title, items) {
    try { localStorage.setItem(collabCacheKey(title), JSON.stringify({ at: Date.now(), items: items })); } catch (e) {}
  }
  /** 过期也拿来用：百度抽风时至少还有上一次的结果 */
  function collabCacheGetAny(title) {
    try {
      var raw = localStorage.getItem(collabCacheKey(title));
      if (!raw) return null;
      var j = JSON.parse(raw);
      return (j && j.items) || null;
    } catch (e) { return null; }
  }

  /** 只查联动：搜「作品名 联动 コラボ」，留标题像联动的 */
  function fetchCollab(title) {
    var cached = collabCacheGet(title);
    if (cached) return Promise.resolve(cached);
    var url = 'https://www.baidu.com/s?wd=' + encodeURIComponent(title + ' 联动 コラボ');
    return nativeGet(url)
      .then(function (r) { return parseBaidu(r && r.body ? r.body : ''); })
      .then(function (items) {
        var out = [];
        var seen = {};
        items.forEach(function (it) {
          var k = String(it.title || '').replace(/\s+/g, '');
          if (!k || seen[k]) return;
          if (goodsKind(it.title) !== 'collab') return;
          seen[k] = 1;
          out.push(it);
        });
        var res = out.slice(0, 4);
        collabCachePut(title, res);
        return res;
      })
      .catch(function () { return collabCacheGetAny(title) || []; });
  }

  /** 抓「周边」和「联动」两组结果，合并去重后按官方/二创分开 */
  function fetchGoods(title) {
    var u1 = 'https://www.baidu.com/s?wd=' + encodeURIComponent(title + ' 周边');
    var u2 = 'https://www.baidu.com/s?wd=' + encodeURIComponent(title + ' 联动 コラボ');
    function grab(u) {
      return nativeGet(u)
        .then(function (r) { return parseBaidu(r && r.body ? r.body : ''); })
        .catch(function () { return collabCacheGetAny(title) || []; });
    }
    return Promise.all([grab(u1), grab(u2)]).then(function (rs) {
      var seen = {};
      var all = [];
      rs[0].concat(rs[1]).forEach(function (it) {
        var key = String(it.title || '').replace(/\s+/g, '');
        if (!key || seen[key]) return;
        seen[key] = 1;
        all.push({ title: it.title, url: it.url, kind: goodsKind(it.title) });
      });
      var rank = { collab: 0, figure: 1, official: 2, info: 3, fan: 4 };
      all.sort(function (a, b) { return (rank[a.kind] || 9) - (rank[b.kind] || 9); });
      var official = all.filter(function (x) { return x.kind !== 'fan'; }).slice(0, 3);
      var fan = all.filter(function (x) { return x.kind === 'fan'; }).slice(0, 2);
      return { official: official, fan: fan };
    });
  }

  function imgUrl(u) {
    if (!u) return '';
    if (!/vndb\.org/.test(u)) return u;
    return RELAY + '/api/img?u=' + encodeURIComponent(u);
  }
  function cover(u) {
    return u ? '<img loading="lazy" decoding="async" src="' + esc(imgUrl(u)) + '" alt="">'
      : '<span class="brand-noimg">?</span>';
  }

  function vnCard(vn) {
    var meta = [];
    if (vn.released) meta.push(shortDate(vn.released));
    if (vn.rating) meta.push('评分 ' + Number(vn.rating).toFixed(1));
    else if (vn.votecount) meta.push(vn.votecount + ' 人评');
    var dev = (vn.developers && vn.developers[0] && vn.developers[0].name) || '';
    if (dev) meta.push(zhBrandOf(dev));
    return '<button class="brand-card" type="button" data-vn="' + esc(vn.id) + '">' + cover(vn.image && vn.image.url) +
      '<span class="brand-card-body"><b>' + esc(zhTitle(vn)) + '</b><small>' + esc(meta.join(' · ')) + '</small></span></button>';
  }

  function steamCard(it) {
    var price = it.finalPrice == null ? '—' : (it.finalPrice === 0 ? '免费' : '¥' + (it.finalPrice / 100).toFixed(2).replace(/\.00$/, ''));
    var meta = [];
    if (it.discount) meta.push('-' + it.discount + '%');
    if (it.reviewCount) meta.push(it.reviewCount + ' 评');
    return '<a class="brand-card" href="https://store.steampowered.com/app/' + esc(it.appid) + '/" target="_blank" rel="noopener">' +
      cover(it.capsule) + '<span class="brand-card-body"><b>' + esc(it.name) + '</b><small>' +
      esc(meta.join(' · ') + ' · ' + price) + '</small></span></a>';
  }

  function animCard(item) {
    var t = item.title || {};
    var name = t.native || t.romaji || '';
    var d = item.startDate || {};
    var meta = [];
    if (d.year) meta.push(d.year + (d.month ? '-' + pad(d.month) : '') + (d.day ? '-' + pad(d.day) : ''));
    else meta.push('未定档');
    var studio = (item.studios && item.studios.nodes && item.studios.nodes[0] && item.studios.nodes[0].name) || '';
    if (studio) meta.push(studio);
    // 跳 Bangumi（有中文条目和中文简介），AniList 那个页面是纯英文的
    var href = 'https://bgm.tv/subject_search/' + encodeURIComponent(name);
    return '<a class="brand-card" href="' + esc(href) + '" target="_blank" rel="noopener">' +
      cover(item.coverImage && item.coverImage.large) +
      '<span class="brand-card-body"><b>' + esc(name) + '</b><small>' + esc(meta.join(' · ')) + '</small></span></a>';
  }

  function rankCard(it) {
    var price = it.finalPrice == null ? '' : (it.finalPrice === 0 ? '免费' : '¥' + (it.finalPrice / 100).toFixed(2).replace(/\.00$/, ''));
    var meta = [];
    if (it.rank) meta.push('#' + it.rank);
    if (it.discount) meta.push('-' + it.discount + '%');
    if (price) meta.push(price);
    return '<a class="brand-card" href="https://store.steampowered.com/app/' + esc(it.appid) + '/" target="_blank" rel="noopener">' +
      '<span class="brand-card-body"><b>' + esc(it.name) + '</b><small>' + esc(meta.join(' · ')) + '</small></span></a>';
  }

  function releaseCard(item) {
    // 一条 release 可能挂多个 VN，取第一个
    var vn = item._vn || (item.vns && item.vns[0]) || {};
    var langs = (item.languages || []).map(function (l) { return l.lang; });
    var tag = langs.indexOf('zh-Hans') >= 0 ? '简中' : (langs.indexOf('zh-Hant') >= 0 ? '繁中' : '中文');
    var meta = [shortDate(item.released), tag];
    var prod = (item.producers && item.producers[0] && item.producers[0].name) || '';
    if (prod) meta.push(zhBrandOf(prod));
    // 作品名优先官中，其次日文原名，最后才是 VNDB 的英文标题
    var title = zhTitle(vn) || item.title;
    return '<button class="brand-card" type="button" data-vn="' + esc(vn.id || '') + '">' + cover(vn.image && vn.image.url) +
      '<span class="brand-card-body"><b>' + esc(title) + '</b><small>' + esc(meta.join(' · ')) + '</small></span></button>';
  }

  function section(title, note, inner) {
    return '<div class="report-sec"><h3>' + esc(title) + (note ? ' <span class="hint">' + esc(note) + '</span>' : '') + '</h3>' +
      (inner || '<p class="hint">这一栏目暂时没有内容。</p>') + '</div>';
  }
  function grid(list) {
    if (!list || !list.length) return '';
    return '<div class="brand-grid">' + list.join('') + '</div>';
  }

  function companyChips(list) {
    var map = {};
    for (var i = 0; i < list.length; i++) {
      var devs = (list[i] && list[i].developers) || [];
      for (var k = 0; k < devs.length; k++) {
        if (!devs[k] || !devs[k].name) continue;
        map[devs[k].name] = (map[devs[k].name] || 0) + 1;
      }
    }
    var arr = Object.keys(map).map(function (n) { return { name: n, n: map[n] }; })
      .sort(function (a, b) { return b.n - a.n; })
      .slice(0, 12);
    if (!arr.length) return '';
    return '<div class="gal-tags">' + arr.map(function (c) {
      return '<button class="gal-tag" type="button" data-brand-name="' + esc(c.name) + '">' +
        esc(zhBrandOf(c.name)) + (c.n > 1 ? ' ×' + c.n : '') + '</button>';
    }).join('') + '</div>';
  }

  function eventsHtml(events) {
    if (!events || !events.length) return '';
    return '<div class="gal-tags">' + events.slice(0, 8).map(function (ev) {
      var n = (ev.appids || []).length;
      return '<span class="gal-tag gal-genre">' + esc(ev.name || '特卖') + (n ? ' · ' + n + ' 款' : '') + '</span>';
    }).join('') + '</div>';
  }

  function render(data) {
    var ws = weekStart();
    var we = new Date(ws.getTime() + 6 * 86400000);
    var fresh = data.fresh || [];
    var cn = data.cn || [];
    var html = '';

    // 概览
    var stat = [];
    stat.push('新作 <b>' + fresh.length + '</b>');
    stat.push('汉化 <b>' + cn.length + '</b>');
    stat.push('即将发售 <b>' + (data.upcoming || []).length + '</b>');
    stat.push('折扣 <b>' + (data.deals || []).length + '</b>');
    html += '<p class="report-stats">' + stat.join(' · ') + '</p>';

    html += section('本周新作', (data.freshNote ? data.freshNote + ' · ' : '') + shortDate(ymd(ws)) + '–' + shortDate(ymd(we)), grid(fresh.map(vnCard)));

    html += section('本周汉化', '日系作品的中文版 / 中文补丁', grid(cn.map(releaseCard)));

    if ((data.cnMore || []).length) {
      html += section('近期汉化', '近半年出的中文版（本周那几条不重复）', grid((data.cnMore || []).map(releaseCard)));
    }

    var anime = data.anime || [];
    if (anime.length) {
      html += section('Galgame 改编动画', '正在播 / 待播，按热度', grid(anime.map(animCard)));
    }

    html += section('即将发售', '未来 30 天', grid((data.upcoming || []).map(vnCard)));

    if ((data.tba || []).length) {
      html += section('新作预告', '还没定档，按关注人数', grid((data.tba || []).map(vnCard)));
    }

    var chips = companyChips(fresh.concat(data.upcoming || []));
    if (chips) html += section('本周活跃会社', '点会社名看全部作品', chips);

    html += section('近期热门', '近 30 天，按评分人数', grid((data.hot || []).map(vnCard)));

    html += section('Steam 这周的 galgame 折扣', '史低雷达里的 galgame', grid((data.deals || []).map(steamCard)));

    // 联动情报：百度搜「作品名 联动 コラボ」，只留标题像联动的（周边功能已按用户要求删掉）
    // 本周全部新作都要查联动（最多 8 部，再多百度会限流/太费流量）
    var collabList = (fresh.length ? fresh : (data.hot || [])).slice(0, 8);
    if (collabList.length) {
      var rows = collabList.map(function (v) {
        return '<div class="collab-row" data-collab="' + esc(zhTitle(v)) + '">' +
          '<b>' + esc(zhTitle(v)) + '</b><div class="collab-news"><span class="hint">查联动…</span></div></div>';
      }).join('');
      html += section('本周联动', '本周作品的联动情报（咖啡厅 / POP UP / 联名 / 期间店）',
        '<p class="hint" id="collab-sum">正在查 ' + collabList.length + ' 部作品…</p><div class="collab-rows">' + rows + '</div>');
    }

    var wk = data.weekly || {};
    if (wk.sales && wk.sales.length) {
      html += section('Steam galgame 榜单', '这周 Steam 上卖得动的 galgame', grid(wk.sales.map(rankCard)));
    }
    if (wk.newReleases && wk.newReleases.length) {
      html += section('Steam 新上架 galgame', '这周在 Steam 上架/开卖的', grid(wk.newReleases.map(rankCard)));
    }

    var evHtml = eventsHtml(data.events);
    if (evHtml) html += section('正在进行的特卖', 'Steam 活动', evHtml);

    if (data.errors && data.errors.length) {
      html += '<p class="hint warn">部分数据没取到：' + esc(data.errors.join('；')) + '</p>';
    }
    html += '<p class="hint">周报每周一自动刷新；数据来自 VNDB（只取日系作品）和本站的史低雷达。点卡片可以直接看简介、标签和下载。</p>';

    body.innerHTML = html;
    if (buildEl) {
      buildEl.textContent = '本周 ' + ymd(ws) + ' 起 · 生成于 ' +
        new Date(data.at || Date.now()).toLocaleString('zh-CN', { hour12: false });
    }

    Array.prototype.forEach.call(body.querySelectorAll('[data-vn]'), function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-vn');
        if (id && window.szOpenReportVn) window.szOpenReportVn(id);
      });
    });
    // 联动：本周全部新作逐个查（并发 2，避免被百度限流），查完更新汇总
    (function () {
      var rows = Array.prototype.slice.call(body.querySelectorAll('.collab-row'));
      var sum = document.getElementById('collab-sum');
      var idx = 0, active = 0, total = 0, finished = 0;
      function done() {
        finished++;
        if (sum && finished >= rows.length) {
          sum.textContent = total ? ('共找到 ' + total + ' 条联动') : '这一周没搜到联动';
        }
      }
      function next() {
        while (active < 2 && idx < rows.length) {
          var row = rows[idx++];
          var q = row.getAttribute('data-collab') || '';
          var box = row.querySelector('.collab-news');
          if (!q || !box) { done(); continue; }
          active++;
          fetchCollab(q).then(function (b, qq, r) {
            return function (items) {
              if (!items.length) { b.innerHTML = '<span class="hint">没搜到（百度限流时可能抓不到）</span>'; }
              else {
                b.innerHTML = items.map(function (it) {
                  return '<a class="collab-item" href="' + esc(it.url) + '" target="_blank" rel="noopener">' + esc(it.title) + '</a>';
                }).join('');
              }
              total += items.length;
            };
          }(box, q, row)).catch(function () {}).then(function () {
            active--;
            done();
            setTimeout(next, 300);
          });
        }
      }
      next();
    })();

    Array.prototype.forEach.call(body.querySelectorAll('[data-brand-name]'), function (btn) {
      btn.addEventListener('click', function () {
        var nm = btn.getAttribute('data-brand-name');
        if (nm && window.szOpenReportBrand) window.szOpenReportBrand(nm);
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
    var freshNote = '';

    // 本周新作（日系）；不足 3 条放宽到近两周
    var pFresh = vndb(['and', ['released', '>=', ymd(ws)], ['released', '<=', ymd(we)], ['olang', '=', 'ja']], 'released', true, 12)
      .then(function (j) {
        var list = j.results || [];
        if (list.length >= 3) return list;
        var back = new Date(ws.getTime() - 7 * 86400000);
        return vndb(['and', ['released', '>=', ymd(back)], ['released', '<=', ymd(we)], ['olang', '=', 'ja']], 'released', true, 12)
          .then(function (j2) {
            freshNote = '近两周';
            var seen = {};
            var out = [];
            (j2.results || []).concat(list).forEach(function (v) {
              if (!seen[v.id]) { seen[v.id] = 1; out.push(v); }
            });
            return out;
          })
          .catch(function () { return list; });
      })
      .catch(function (e) { errors.push('本周新作：' + (e.message || e)); return []; });

    // 本周汉化：中文发行（含补丁），只要 VN 原作是日文
    var cnRange = ['and', ['released', '>=', ymd(ws)], ['released', '<=', ymd(we)]];
    var pCN = Promise.all([
      releases(cnRange.concat([['lang', '=', 'zh-Hans']]), 20).catch(function () { return { results: [] }; }),
      releases(cnRange.concat([['lang', '=', 'zh-Hant']]), 20).catch(function () { return { results: [] }; }),
    ]).then(function (r) {
      var seen = {};
      var out = [];
      r[0].results.concat(r[1].results).forEach(function (rel) {
        if (!rel) return;
        var vns = rel.vns || [];
        var ja = null;
        for (var i = 0; i < vns.length; i++) if (vns[i].olang === 'ja') { ja = vns[i]; break; }
        if (!ja) return;            // 只要日系原作
        if (seen[ja.id]) return;    // 同一作品常有「本体 / 去码版 / 补丁」好几条，按作品去重
        seen[ja.id] = 1;
        rel._vn = ja;
        out.push(rel);
      });
      return out;
    }).catch(function (e) { errors.push('本周汉化：' + (e.message || e)); return []; });

    // 近半年汉化（用户说「全部汉化」，只列本周太少）
    var back180 = new Date(today.getTime() - 180 * 86400000);
    var pCNMore = Promise.all([
      releases(['and', ['released', '>=', ymd(back180)], ['released', '<=', ymd(today)], ['lang', '=', 'zh-Hans']], 60).catch(function () { return { results: [] }; }),
      releases(['and', ['released', '>=', ymd(back180)], ['released', '<=', ymd(today)], ['lang', '=', 'zh-Hant']], 60).catch(function () { return { results: [] }; }),
    ]).then(function (r) {
      var seen = {};
      var out = [];
      r[0].results.concat(r[1].results).forEach(function (rel) {
        if (!rel) return;
        var vns = rel.vns || [];
        var ja = null;
        for (var i = 0; i < vns.length; i++) if (vns[i].olang === 'ja') { ja = vns[i]; break; }
        if (!ja || seen[ja.id]) return;
        seen[ja.id] = 1;
        rel._vn = ja;
        out.push(rel);
      });
      return out.sort(function (a, b) { return String(b.released).localeCompare(String(a.released)); });
    }).catch(function () { return []; });

    var pUp = vndb(['and', ['released', '>=', ymd(new Date(today.getTime() + 86400000))], ['released', '<=', ymd(in30)], ['olang', '=', 'ja']], 'released', false, 12)
      .then(function (j) { return j.results || []; })
      .catch(function (e) { errors.push('即将发售：' + (e.message || e)); return []; });

    // 新作预告：还没定发售日的日系作品（VNDB 里 released 为空），按关注人数排
    var pTba = vndb(['and', ['released', '=', null], ['olang', '=', 'ja']], 'votecount', true, 12)
      .then(function (j) { return j.results || []; })
      .catch(function () { return []; });

    var pHot = vndb(['and', ['released', '>=', ymd(back30)], ['olang', '=', 'ja']], 'votecount', true, 12)
      .then(function (j) { return j.results || []; })
      .catch(function (e) { errors.push('近期热门：' + (e.message || e)); return []; });

    var pDeals = fetch('/api/list?tab=gal&page=1&pageSize=12&sort=discount')
      .then(function (r) { return r.json(); })
      .then(function (j) { return (j && j.items) || []; })
      .catch(function (e) { errors.push('Steam 折扣：' + (e.message || e)); return []; });

    // galgame 改编动画：AniList 支持 CORS，直接查（source=VISUAL_NOVEL）
    var pAnime = fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        // isAdult:false + 只留 TV/剧场/网络放送：不然按热度排会全是里番 OVA
        query: 'query { Page(perPage: 20) { media(type: ANIME, source: VISUAL_NOVEL, isAdult: false, ' +
          'format_in: [TV, TV_SHORT, MOVIE, ONA], status_in: [RELEASING, NOT_YET_RELEASED], sort: POPULARITY_DESC) { ' +
          'id title { romaji native } coverImage { large } startDate { year month day } siteUrl season seasonYear ' +
          'studios { nodes { name } } popularity } } }',
      }),
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var p = (j && j.data && j.data.Page) || {};
        var list = p.media || [];
        // AniList 上有「占位条目」：没定档、没制作公司、挂了好几年（野良猫2 就是这种），
        // 只认「有开播日期」或「已经有制作公司」的
        return list.filter(function (m) {
          var y = m.startDate && m.startDate.year;
          var hasStudio = !!(m.studios && m.studios.nodes && m.studios.nodes.length);
          return !!y || hasStudio;
        });
      })
      .catch(function () { return []; });

    // Steam galgame 榜单（CI 里生成，随 Pages 发出来）
    var dBASE = window.szDataBase || 'https://chaowuanqing.github.io/steam-lows/';
    var pWeekly = fetch(dBASE + 'data/weekly.json')
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });

    var pEvents = fetch('/api/events')
      .then(function (r) { return r.json(); })
      .then(function (j) { return (j && j.events) || []; })
      .catch(function () { return []; });

    Promise.all([pFresh, pCN, pUp, pHot, pDeals, pEvents, pAnime, pWeekly, pCNMore, pTba]).then(function (r) {
      var data = {
        at: Date.now(), freshNote: freshNote,
        fresh: r[0], cn: r[1], upcoming: r[2], hot: r[3], deals: r[4], events: r[5],
        anime: r[6] || [], weekly: r[7] || null, tba: r[9] || [],
        cnMore: (function () {
          var weekIds = {};
          (r[1] || []).forEach(function (x) { if (x && x._vn) weekIds[x._vn.id] = 1; });
          return (r[8] || []).filter(function (x) { return !(x && x._vn && weekIds[x._vn.id]); }).slice(0, 24);
        })(),
        errors: errors,
      };
      cachePut(data);
      render(data);
    });
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-galsub="report"]');
    if (!b) return;
    setTimeout(load, 60);
  });

  if (page && !page.hidden) load();
  window.szLoadReport = load;
})();
