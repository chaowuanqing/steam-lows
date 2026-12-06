/* Galgame 作品库：搜作品名 → 作品信息（VNDB）+ Steam 价格 + 下载入口。
 *
 * 数据来源：
 *   - 作品信息：VNDB 公共 API（api.vndb.org/kana，POST JSON，CORS 是 *，浏览器/WebView 能直连，不用 key）
 *   - Steam 价格：本站自己的全库目录（/api/catalog-search，和雷达同一份数据）
 *   - 下载链接：留给「下载站」，地址模板存在 localStorage，站还没定就先空着
 *
 * 另外暴露 window.szGotoGalgame(name)：识图认出作品后可以跳过来直接看。
 */
(function () {
  'use strict';

  var page = document.getElementById('gal-page');
  var switcher = document.getElementById('mode-switch');
  if (!page || !switcher) return;

  var input = document.getElementById('gal-q');
  var goBtn = document.getElementById('gal-go');
  var statusEl = document.getElementById('gal-status');
  var listEl = document.getElementById('gal-list');
  var detailEl = document.getElementById('gal-detail');
  var sitesBox = document.getElementById('gal-sites');
  var siteSaveBtn = document.getElementById('gal-site-save');
  var siteResetBtn = document.getElementById('gal-site-reset');
  var siteStatusEl = document.getElementById('gal-site-status');

  var LS_SITES = 'steam-lows.galSites';

  // 默认三个下载站：站点自己的搜索页；网址不对就在设置里改
  var DEFAULT_SITES = [
    { name: '稻荷GAL', url: 'https://inarigal.moe/?keyword={query}' },
    { name: 'TouchGal', url: 'https://touchgal.top/games?keyword={query}' },
    { name: '喵喵盘', url: 'https://pan.mmpan.top/search?keyword={query}' },
  ];
  var DEALS_NODES = ['.tabs', '.toolbar', '.stats', '#grid', '#empty', '.sentinel', '#btn-more', '#notice', '.foot'];
  var TOP_NODES = ['#btn-export', '#btn-refresh', '#btn-settings'];

  var VNDB = 'https://api.vndb.org/kana/vn';
  var SEARCH_FIELDS =
    'id,title,alttitle,released,rating,votecount,image.url,developers.name,platforms,length_minutes';
  var DETAIL_FIELDS =
    'id,title,alttitle,titles{lang,title,latin,official,main},description,image.url,screenshots{url},' +
    'released,rating,votecount,length_minutes,platforms,developers{id,name},' +
    'tags{id,name,rating,spoiler,category},extlinks{url,label}';

  var busy = false;
  var lastQuery = '';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function setStatus(text, warn) {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.className = 'hint' + (warn ? ' warn' : '');
  }

  // ---------- 页面切换 ----------
  function showGal() {
    page.hidden = false;
    var tr = document.getElementById('tr-page');
    var img = document.getElementById('img-page');
    if (tr) tr.hidden = true;
    if (img) img.hidden = true;
    DEALS_NODES.forEach(function (sel) {
      var el = document.querySelector(sel);
      if (el) el.style.display = 'none';
    });
    TOP_NODES.forEach(function (sel) {
      var el = document.querySelector(sel);
      if (el) el.style.display = 'none';
    });
  }

  switcher.addEventListener('click', function (e) {
    var btn = e.target.closest('.mode-btn');
    if (!btn) return;
    if (btn.dataset.mode === 'galgame') showGal();
    else page.hidden = true;
  });

  // ---------- VNDB ----------
  function vndb(query) {
    var body = {
      filters: ['search', '=', query],
      fields: SEARCH_FIELDS,
      sort: 'searchrank',
      results: 10,
    };
    return fetch(VNDB, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(function (r) {
      if (!r.ok) throw new Error('VNDB HTTP ' + r.status);
      return r.json();
    });
  }

  function vndbDetail(id) {
    return fetch(VNDB, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filters: ['id', '=', id], fields: DETAIL_FIELDS, results: 1 }),
    })
      .then(function (r) {
        if (!r.ok) throw new Error('VNDB HTTP ' + r.status);
        return r.json();
      })
      .then(function (j) {
        return (j.results && j.results[0]) || null;
      });
  }

  // ---------- Steam 价格 ----------
  function steamLookup(names) {
    var tried = [];
    function attempt(i) {
      if (i >= names.length) return Promise.resolve(null);
      var q = String(names[i] || '').trim();
      if (!q) return attempt(i + 1);
      tried.push(q);
      return fetch('/api/catalog-search?q=' + encodeURIComponent(q) + '&limit=5')
        .then(function (r) {
          return r.json();
        })
        .then(function (j) {
          var items = (j && j.items) || [];
          // 取名字最像的那条（去掉符号后比较）
          var norm = function (s) {
            return String(s || '')
              .toLowerCase()
              .replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
          };
          var target = norm(q);
          var best = null;
          for (var k = 0; k < items.length; k++) {
            var n = norm(items[k].name);
            if (n === target || n.indexOf(target) >= 0 || target.indexOf(n) >= 0) {
              best = items[k];
              break;
            }
          }
          if (!best && items.length) best = items[0];
          if (best && best.appid) {
            best._query = q;
            return best;
          }
          return attempt(i + 1);
        })
        .catch(function () {
          return attempt(i + 1);
        });
    }
    return attempt(0);
  }

  function money(v) {
    if (v == null || v === '' || Number(v) <= 0) return '价格未知';
    return '¥' + Number(v).toFixed(2).replace(/\.00$/, '');
  }

  // ---------- 下载站配置 ----------
  /** 读站点列表：没存过就用默认三个 */
  function loadSites() {
    try {
      var raw = localStorage.getItem(LS_SITES);
      if (raw) {
        var arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length) {
          return arr
            .filter(function (s) { return s && s.url; })
            .map(function (s) { return { name: String(s.name || ''), url: String(s.url) }; });
        }
      }
    } catch (e) {}
    return DEFAULT_SITES.map(function (s) { return { name: s.name, url: s.url }; });
  }

  function saveSites(list) {
    try {
      localStorage.setItem(LS_SITES, JSON.stringify(list));
      return true;
    } catch (e) {
      return false;
    }
  }

  /** 设置区：三个站点各两行（名称 + 模板） */
  function renderSiteForm() {
    if (!sitesBox) return;
    var list = loadSites();
    var html = '';
    list.forEach(function (s, i) {
      html +=
        '<label class="field"><span>站点 ' + (i + 1) + ' 名称</span>' +
        '<input type="text" data-site-name="' + i + '" value="' + esc(s.name) + '" autocomplete="off"></label>' +
        '<label class="field"><span>搜索地址模板</span>' +
        '<input type="text" data-site-url="' + i + '" value="' + esc(s.url) + '" autocomplete="off" spellcheck="false"></label>';
    });
    sitesBox.innerHTML = html;
    if (siteStatusEl) siteStatusEl.textContent = '当前 ' + list.length + ' 个站点（改了记得点保存）';
  }

  function readSiteForm() {
    if (!sitesBox) return null;
    var names = sitesBox.querySelectorAll('[data-site-name]');
    var urls = sitesBox.querySelectorAll('[data-site-url]');
    var out = [];
    for (var i = 0; i < urls.length; i++) {
      var url = String(urls[i].value || '').trim();
      if (!url) continue;
      out.push({ name: String((names[i] && names[i].value) || '').trim() || ('站点 ' + (i + 1)), url: url });
    }
    return out;
  }

  /** 用模板生成链接 */
  function siteLink(tpl, title, vnid) {
    return String(tpl || '')
      .replace(/\{query\}/g, encodeURIComponent(title || ''))
      .replace(/\{id\}/g, encodeURIComponent(vnid || ''));
  }

  // ---------- 渲染 ----------
  function renderList(items) {
    if (!items.length) {
      listEl.innerHTML = '<p class="hint">没搜到。试试日文原名、英文名，或者 VNDB ID（例如 v19073）。</p>';
      detailEl.hidden = true;
      return;
    }
    var html = '<div class="gal-cards">';
    items.forEach(function (it) {
      var dev = (it.developers && it.developers.length ? it.developers[0].name : '') || '';
      html +=
        '<button class="gal-card" type="button" data-vn="' + esc(it.id) + '">' +
        (it.image && it.image.url
          ? '<img src="' + esc(it.image.url) + '" alt="" loading="lazy">'
          : '<span class="gal-noimg">?</span>') +
        '<span class="gal-card-body">' +
        '<b>' + esc(it.title || it.alttitle || '') + '</b>' +
        (it.alttitle && it.alttitle !== it.title ? '<i>' + esc(it.alttitle) + '</i>' : '') +
        '<small>' +
        esc([dev, it.released || '', it.rating ? '评分 ' + Number(it.rating).toFixed(1) : ''].filter(Boolean).join(' · ')) +
        '</small>' +
        '</span></button>';
    });
    html += '</div>';
    listEl.innerHTML = html;
    detailEl.hidden = true;
    Array.prototype.forEach.call(listEl.querySelectorAll('[data-vn]'), function (b) {
      b.addEventListener('click', function () {
        openDetail(b.getAttribute('data-vn'));
      });
    });
    // 链接里带 &galopen=1 时自动展开第一个
    try {
      if (/[?&]galopen=1/.test(location.search) && !window.__galAutoOpened) {
        window.__galAutoOpened = true;
        openDetail(items[0].id);
      }
    } catch (e) {}
  }

  function cleanDescription(text) {
    var s = String(text || '');
    s = s.replace(/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/g, '$2 ($1)');
    s = s.replace(/\[\/?(b|i|u|s|quote|spoiler|code|raw)\]/g, '');
    s = s.replace(/\[spoiler\][\s\S]*?\[\/spoiler\]/g, '');
    s = s.replace(/\n{3,}/g, '\n\n');
    return s.trim();
  }

  function openDetail(id) {
    detailEl.hidden = false;
    detailEl.innerHTML = '<p class="hint">读取作品资料…</p>';
    vndbDetail(id)
      .then(function (vn) {
        if (!vn) throw new Error('没读到作品资料');
        return renderDetail(vn);
      })
      .catch(function (e) {
        detailEl.innerHTML = '<p class="hint warn">读取失败：' + esc(e.message || e) + '</p>';
      });
  }

  function renderDetail(vn) {
    var titles = vn.titles || [];
    var zh = '';
    var ja = '';
    for (var i = 0; i < titles.length; i++) {
      if (!zh && /^zh/i.test(titles[i].lang || '')) zh = titles[i].title;
      // 优先日文原名（main 标记不一定在日文上）
      if (!ja && titles[i].lang === 'ja') ja = titles[i].title;
    }
    var mainTitle = ja || vn.title || '';
    var dev = (vn.developers || []).map(function (d) { return d.name; }).join('、');
    var tags = (vn.tags || [])
      .filter(function (t) { return !t.spoiler; })
      .sort(function (a, b) { return (b.rating || 0) - (a.rating || 0); })
      .slice(0, 8)
      .map(function (t) { return t.name; });

    var shots = (vn.screenshots || []).slice(0, 2).map(function (s) { return s.url; }).filter(Boolean);
    var html = '';

    html += '<div class="gal-detail-head">';
    if (vn.image && vn.image.url) html += '<img class="gal-cover" src="' + esc(vn.image.url) + '" alt="">';
    html += '<div class="gal-detail-title">';
    html += '<h3>' + esc(mainTitle || vn.title || '') + '</h3>';
    if (zh && zh !== mainTitle) html += '<p class="gal-zh">' + esc(zh) + '</p>';
    if (vn.alttitle && vn.alttitle !== mainTitle) html += '<p class="hint">' + esc(vn.alttitle) + '</p>';
    var meta = [];
    if (dev) meta.push(dev);
    if (vn.released) meta.push(vn.released);
    if (vn.rating) meta.push('评分 ' + Number(vn.rating).toFixed(1) + '/' + (vn.votecount || 0) + '人');
    if (vn.length_minutes) meta.push('约 ' + Math.round(vn.length_minutes / 60) + ' 小时');
    if (meta.length) html += '<p class="hint">' + esc(meta.join(' · ')) + '</p>';
    html += '</div></div>';

    // Steam 价格
    html += '<div class="gal-section"><h4>Steam 价格</h4><div id="gal-steam"><p class="hint">查价格…</p></div></div>';

    // 下载入口
    html += '<div class="gal-section"><h4>下载</h4><div id="gal-dl"></div></div>';

    // 简介
    var desc = cleanDescription(vn.description);
    if (desc) {
      html += '<div class="gal-section"><h4>简介</h4><p class="gal-desc">' + esc(desc).replace(/\n/g, '<br>') + '</p></div>';
    }

    // 标签
    if (tags.length) {
      html += '<div class="gal-section"><h4>标签</h4><div class="gal-tags">' +
        tags.map(function (t) { return '<span class="gal-tag">' + esc(t) + '</span>'; }).join('') + '</div></div>';
    }

    // 截图
    if (shots.length) {
      html += '<div class="gal-section"><h4>截图</h4><div class="gal-shots">' +
        shots.map(function (u) { return '<img src="' + esc(u) + '" alt="" loading="lazy">'; }).join('') + '</div></div>';
    }

    // 外链
    var links = '<a class="btn ghost" href="https://vndb.org/' + esc(vn.id) + '" target="_blank" rel="noopener">VNDB</a>';
    (vn.extlinks || []).slice(0, 3).forEach(function (l) {
      links += ' <a class="btn ghost" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.label || '官网') + '</a>';
    });
    html += '<div class="gal-section"><h4>链接</h4><div class="tr-actions">' + links + '</div></div>';

    detailEl.innerHTML = html;

    // Steam 价格（异步填）
    var names = [mainTitle, vn.title, zh, vn.alttitle].filter(Boolean);
    steamLookup(names).then(function (hit) {
      var box = document.getElementById('gal-steam');
      if (!box) return;
      if (!hit) {
        box.innerHTML = '<p class="hint">Steam 全库目录里没找到这个作品（可能没上 Steam）。</p>';
        return;
      }
      var price = money(hit.finalPrice);
      box.innerHTML =
        '<p class="gal-price">' + esc(price) +
        (hit._query ? ' <span class="hint">（按「' + esc(hit._query) + '」匹配到）</span>' : '') + '</p>' +
        '<p class="hint">' + esc(hit.name) + '</p>' +
        '<div class="tr-actions">' +
        '<a class="btn ghost" href="https://store.steampowered.com/app/' + esc(hit.appid) + '" target="_blank" rel="noopener">Steam 商店</a>' +
        '<button class="btn" type="button" id="gal-jump-radar" data-name="' + esc(hit.name) + '">雷达里看史低</button>' +
        '</div>';
      var jump = document.getElementById('gal-jump-radar');
      if (jump) {
        jump.addEventListener('click', function () {
          if (window.szGotoRadar) window.szGotoRadar(jump.getAttribute('data-name'));
        });
      }
    });

    // 下载入口：每个站点一个按钮（模板见设置）
    var dlBox = document.getElementById('gal-dl');
    var q = mainTitle || vn.title || '';
    var sites = loadSites();
    if (sites.length) {
      var dl = '<div class="tr-actions">';
      sites.forEach(function (s) {
        dl += '<a class="btn" href="' + esc(siteLink(s.url, q, vn.id)) + '" target="_blank" rel="noopener">在「' + esc(s.name) + '」搜索</a>';
      });
      dl += '</div>';
      dl += '<p class="hint">点开是各站自己的搜索结果页；某个站打不开或搜不到，可以在下面「下载站设置」里改模板。</p>';
      dlBox.innerHTML = dl;
    } else {
      dlBox.innerHTML = '<p class="hint">没配置下载站。展开下面的「下载站设置」填一下。</p>';
    }
  }

  // ---------- 搜索入口 ----------
  function search(q) {
    q = String(q || '').trim();
    if (!q) {
      setStatus('先输入作品名', true);
      return;
    }
    if (busy) return;
    busy = true;
    lastQuery = q;
    goBtn.disabled = true;
    setStatus('搜索中…');
    detailEl.hidden = true;
    listEl.innerHTML = '';

    vndb(q)
      .then(function (j) {
        renderList((j && j.results) || []);
        setStatus('搜到 ' + ((j && j.results) || []).length + ' 个结果');
      })
      .catch(function (e) {
        setStatus('搜索失败：' + (e.message || e) + '（VNDB 需要联网；国内偶尔要重试）', true);
      })
      .then(function () {
        busy = false;
        goBtn.disabled = false;
      });
  }

  if (goBtn) goBtn.addEventListener('click', function () { search(input && input.value); });
  if (input) {
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') search(input.value);
    });
  }

  // 识图那边认出作品名后跳过来
  window.szGotoGalgame = function (name) {
    name = String(name || '').trim();
    if (!name) return;
    var btn = switcher.querySelector('.mode-btn[data-mode="galgame"]');
    if (btn) btn.click();
    if (input) input.value = name;
    search(name);
  };

  // ---------- 下载站配置 ----------
  if (siteSaveBtn) {
    siteSaveBtn.addEventListener('click', function () {
      var list = readSiteForm();
      if (!list || !list.length) {
        if (siteStatusEl) siteStatusEl.textContent = '至少要留一个站点的地址';
        return;
      }
      var ok = saveSites(list);
      if (siteStatusEl) siteStatusEl.textContent = ok ? '已保存 ' + list.length + ' 个站点' : '保存失败（存储空间？）';
      renderSiteForm();
    });
  }
  if (siteResetBtn) {
    siteResetBtn.addEventListener('click', function () {
      try { localStorage.removeItem(LS_SITES); } catch (e) {}
      renderSiteForm();
      if (siteStatusEl) siteStatusEl.textContent = '已恢复默认三个站点';
    });
  }
  renderSiteForm();

  // 支持直接用链接打开：?galq=千恋万花（可加 &galopen=1 自动打开第一个结果）
  var params = null;
  try {
    params = new URLSearchParams(location.search);
  } catch (e) {
    params = null;
  }
  var autoQ = params ? params.get('galq') || '' : '';

  if (location.hash === '#galgame' || autoQ) {
    var b = switcher.querySelector('[data-mode="galgame"]');
    if (b) b.click();
  }
  if (autoQ) {
    if (input) input.value = autoQ;
    search(autoQ);
  }
})();
