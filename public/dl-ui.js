/* 穗织工坊 · 下载中心（App 内下载 / 进度 / 目录设置 / 返回键与滑动切换） */
(function () {
  'use strict';

  var LS_DIR_ASKED = 'steam-lows.dlAsked';

  /** 每次现取插件：页面脚本可能比 Capacitor 桥先执行 */
  function getPlug() {
    try {
      var C = window.Capacitor;
      return (C && C.Plugins && C.Plugins.ScreenLingo) || null;
    } catch (e) {
      return null;
    }
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n <= 0) return '';
    if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return Math.round(n / 1024) + ' KB';
  }

  // ---------- 简易对话框 ----------
  function dialog(opts) {
    return new Promise(function (resolve) {
      var wrap = document.createElement('div');
      wrap.className = 'sz-dlg-mask';
      wrap.innerHTML =
        '<div class="sz-dlg">' +
        '<h3>' + esc(opts.title || '') + '</h3>' +
        (opts.text ? '<p class="hint">' + esc(opts.text) + '</p>' : '') +
        (opts.input ? '<input class="sz-dlg-input" type="text" value="' + esc(opts.inputValue || '') + '" placeholder="' + esc(opts.placeholder || '') + '">' : '') +
        '<div class="sz-dlg-actions">' +
        '<button class="btn ghost" data-r="0">' + esc(opts.cancelText || '取消') + '</button>' +
        '<button class="btn primary" data-r="1">' + esc(opts.okText || '确定') + '</button>' +
        '</div></div>';
      document.body.appendChild(wrap);
      var input = wrap.querySelector('.sz-dlg-input');
      if (input) setTimeout(function () { input.focus(); }, 50);
      wrap.addEventListener('click', function (e) {
        var b = e.target.closest('[data-r]');
        if (!b) return;
        var ok = b.getAttribute('data-r') === '1';
        var val = input ? input.value.trim() : '';
        wrap.remove();
        resolve(ok ? (input ? val : true) : null);
      });
    });
  }

  // ---------- 下载目录 ----------
  var folderName = '';

  function currentDir() {
    return new Promise(function (resolve) {
      if (folderName) return resolve(folderName);
      if (!getPlug() || !getPlug().getDownloadDir) return resolve('穗织工坊');
      getPlug().getDownloadDir()
        .then(function (r) {
          folderName = (r && r.dir) || '穗织工坊';
          resolve(folderName);
        })
        .catch(function () { resolve('穗织工坊'); });
    });
  }

  /** 打开系统文件夹选择器，选完就固定下到这里 */
  async function pickFolder() {
    var p = getPlug();
    if (!p || !p.pickFolder) {
      var nd = await dialog({
        title: '下载到哪个文件夹',
        text: '输入「下载」下面的子目录名',
        input: true,
        inputValue: folderName || '穗织工坊',
        okText: '保存',
      });
      if (nd) {
        folderName = nd;
        try { localStorage.setItem(LS_DIR_ASKED, '1'); } catch (e) {}
        updateDirLabels();
      }
      return;
    }
    try {
      var r = await p.pickFolder();
      if (r && r.name) {
        folderName = r.name;
        try { localStorage.setItem(LS_DIR_ASKED, '1'); } catch (e) {}
        updateDirLabels();
      }
    } catch (e) {
      // 用户取消选择器：什么都不做
    }
  }

  /** 确保用户已经选了保存文件夹（SAF）。没选就弹系统选择器。
   *  为什么需要：选了文件夹之后下载走 App 自己的线程（可以取消、带进度），
   *  不会经过华为/系统「下载管理器」——那边取消任务会弹「文件受 DRM 保护」。 */
  async function ensureSaf() {
    var p = getPlug();
    if (!p || !p.getDownloadDir) return false;
    try {
      var r = await p.getDownloadDir();
      if (r && r.custom) return true;
    } catch (e) {}
    try { await p.pickFolder(); } catch (e) { return false; }
    try {
      var r2 = await p.getDownloadDir();
      return !!(r2 && r2.custom);
    } catch (e) { return false; }
  }
  window.szEnsureSaf = ensureSaf;

  function updateDirLabels() {
    var txt = '…/' + (folderName || '穗织工坊') + '/';
    var a = document.getElementById('dl-modal-dir');
    if (a) a.textContent = txt;
    var b = document.getElementById('dl-modal-dir2');
    if (b) b.textContent = txt;
  }

  async function ensureDirAsked() {
    var asked = '';
    try { asked = localStorage.getItem(LS_DIR_ASKED) || ''; } catch (e) {}
    var dir = await currentDir();
    if (asked === '1') return dir;
    var change = await dialog({
      title: '下载位置',
      text: '文件默认保存到「下载/' + dir + '/」。要改下载位置吗？',
      okText: '要改',
      cancelText: '用默认',
    });
    if (change) {
      await pickFolder();
    } else {
      try { localStorage.setItem(LS_DIR_ASKED, '1'); } catch (e) {}
    }
    return (await currentDir());
  }

  // ---------- 顶部下载条 ----------
  var bar = null;
  var barTimer = null;

  function ensureBar() {
    if (bar) return bar;
    bar = document.getElementById('dl-bar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'dl-bar';
      bar.className = 'dl-bar';
      bar.hidden = true;
      document.body.appendChild(bar);
    }
    return bar;
  }

  // 速度：每 2 秒采样一次，用增量算，比系统给的不可靠字段稳
  var SPEED = {};
  function annotateSpeed(items) {
    var now = Date.now();
    (items || []).forEach(function (it) {
      var prev = SPEED[it.id];
      if (prev && now > prev.at && it.bytes >= prev.bytes) {
        var dt = (now - prev.at) / 1000;
        if (dt >= 0.5) it.speed = (it.bytes - prev.bytes) / dt;
      }
      SPEED[it.id] = { bytes: it.bytes, at: now };
    });
    return items;
  }
  function fmtSpeed(bps) {
    if (!bps || bps <= 0) return '';
    if (bps >= 1048576) return (bps / 1048576).toFixed(1) + ' MB/s';
    if (bps >= 1024) return Math.round(bps / 1024) + ' KB/s';
    return Math.round(bps) + ' B/s';
  }

  function statusText(it) {
    if (it.status === 8) return '已完成';
    if (it.status === 16) return '失败';
    if (it.status === 4) return '已暂停';
    if (it.status === 2) return '等待中';
    var sp = fmtSpeed(it.speed);
    if (it.total > 0) return Math.floor((it.bytes / it.total) * 100) + '%' + (sp ? ' · ' + sp : '');
    return sp || '下载中';
  }

  function renderBar(items) {
    var el = ensureBar();
    var active = (items || []).filter(function (x) { return x.status === 1 || x.status === 2 || x.status === 4; });
    if (!active.length) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.innerHTML = active.slice(0, 2).map(function (it) {
      var pct = it.total > 0 ? Math.min(100, Math.round((it.bytes / it.total) * 100)) : 0;
      return '<div class="dl-bar-row">' +
        '<span class="dl-bar-name">正在下载：' + esc(it.title || '文件') + '</span>' +
        '<span class="dl-bar-pct">' + statusText(it) + '</span>' +
        '<span class="dl-bar-track"><i style="width:' + (pct || 4) + '%"></i></span>' +
        '</div>';
    }).join('');
  }

  async function refresh() {
    if (!getPlug() || !getPlug().listDownloads) return;
    try {
      var r = await getPlug().listDownloads();
      var raw = annotateSpeed((r && r.items) || []);
      var items = mergeDlLog(raw);
      renderBar(raw);
      var modal = document.getElementById('dl-modal-body');
      if (modal && !document.getElementById('dl-modal').hidden) renderList(modal, items);
    } catch (e) {}
  }

  async function removeDownload(id) {
    // 本地记录的条目（log::名字）只删记录，不碰系统下载
    if (String(id).indexOf('log::') === 0) {
      dropFromDlLog(String(id).slice(5));
      return;
    }
    var p = getPlug();
    try {
      if (p && p.removeDownload) await p.removeDownload({ id: String(id) });
    } catch (e) {}
    setTimeout(refresh, 300);
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-del]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    var id = b.getAttribute('data-del');
    // 先在界面上把这行去掉，避免「点了没反应」的观感
    var row = b.closest('.dl-row');
    if (row) row.style.opacity = '0.4';
    b.disabled = true;
    removeDownload(id).then(function () {
      if (row && row.parentNode) row.parentNode.removeChild(row);
    });
  });

  function startPolling() {
    if (barTimer) return;
    barTimer = setInterval(refresh, 2000);
    refresh();
  }

  // ---------- 下载中心弹窗 ----------
  function renderList(box, items) {
    if (!items.length) {
      box.innerHTML = '<p class="hint">还没有下载记录。</p>';
      return;
    }
    box.innerHTML = items.map(function (it) {
      var pct = it.total > 0 ? Math.min(100, Math.round((it.bytes / it.total) * 100)) : 0;
      var label = it.status === 8 ? '已完成' : it.status === 16 ? '失败' : it.status === 4 ? '已暂停'
        : (pct + '%' + (fmtSpeed(it.speed) ? ' · ' + fmtSpeed(it.speed) : ''));
      return '<div class="dl-row" data-row="' + esc(it.id) + '">' +
        '<div class="dl-row-top"><b>' + esc(it.title || '文件') + '</b><span>' + esc(label) + '</span>' +
        '<button class="dl-x" type="button" data-del="' + esc(it.id) + '" title="删除">×</button></div>' +
        '<div class="dl-track"><i style="width:' + (it.status === 8 ? 100 : (pct || 3)) + '%"></i></div>' +
        '<div class="dl-row-sub">' + esc(fmtBytes(it.bytes)) + (it.total > 0 ? ' / ' + esc(fmtBytes(it.total)) : '') + '</div>' +
        '</div>';
    }).join('');
  }

  async function openCenter() {
    var m = document.getElementById('dl-modal');
    if (!m) return;
    if (!m.hidden) return;
    m.hidden = false;
    if (typeof pushView === 'function') pushView('dl', function () { m.hidden = true; });
    var box = document.getElementById('dl-modal-body');
    if (box) box.innerHTML = '<p class="hint">读取中…</p>';
    await currentDir();
    updateDirLabels();
    var body = document.getElementById('dl-modal-body');
    if (body && !document.getElementById('dl-page-head')) {
      var head = document.createElement('div');
      head.className = 'dl-page-head';
      head.id = 'dl-page-head';
      head.innerHTML = '<b>下载中心</b><span class="hint" id="dl-modal-dir2">下载/' + dir + '/</span>';
      var card = m.querySelector('.modal-card');
      if (card) card.insertBefore(head, card.firstChild);
    }
    refresh();
  }

  function closeCenter() {
    var m = document.getElementById('dl-modal');
    if (!m || m.hidden) return;
    // 直接关掉 + 把返回栈/历史各退一格。
    // 不用 history.back()：它会落到「Galgame 页签」那条历史状态上，
    // popstate 一处理就变成切页签，看起来像「点 × 回到首页」。
    m.hidden = true;
    try { if (window.szPopView) window.szPopView(); } catch (e) {}
    try { if (window.szSyncHistory) window.szSyncHistory(); } catch (e) {}
  }

  // ---------- 对外：下载入口 ----------
  window.szDownload = async function (url, name) {
    if (!url) return;
    if (!getPlug() || !getPlug().download) {
      window.open(url, '_blank');
      return { ok: true, fallback: true };
    }
    await ensureDirAsked();
    await ensureSaf();   // 能选 SAF 就别走系统下载管理器（那边取消会弹 DRM 报错）
    var r = await getPlug().download({ url: url, name: name || '' });
    startPolling();
    refresh();
    return r;
  };

  window.szOpenDownloads = openCenter;

  // ---------- 内置浏览器：所有外链都开在 App 内 ----------
  var webOpen = false;

  function szOpenUrl(url, title) {
    if (!url) return;
    var p = getPlug();
    if (p && p.openWeb) {
      webOpen = true;
      p.openWeb({ url: url, title: title || '' }).catch(function () {
        webOpen = false;
        window.open(url, '_blank');
      });
      return;
    }
    window.open(url, '_blank');
  }
  window.szOpenUrl = szOpenUrl;
  window.szCloseWeb = function () {
    var p = getPlug();
    webOpen = false;
    if (p && p.closeWeb) p.closeWeb().catch(function () {});
  };

  // 页面里所有 target=_blank / 外链点击 → 走内置浮层
  document.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (!/^https?:\/\//i.test(href)) return;
    // 真·文件直链不拦（交给下载/系统）
    if (/\.(7z|zip|rar|apk|iso)(\?|$)/i.test(href)) return;
    e.preventDefault();
    e.stopPropagation();
    szOpenUrl(href, a.textContent || '');
  }, true);

  // ---------- Galgame 子导航（作品库 / 识图 / 下载） ----------
  function setGalsub(which) {
    var gal = document.getElementById('gal-page');
    var img = document.getElementById('img-page');
    var rep = document.getElementById('report-page');
    if (!gal || !img) return;
    if (which === 'dl') {
      try { openCenter(); } catch (e) {}
    } else {
      gal.hidden = which !== 'lib';
      img.hidden = which !== 'img';
      if (rep) rep.hidden = which !== 'report';
      if (which === 'img' || which === 'report') {
        // 和作品库页一样，把雷达这边的列表块藏起来（直接从子导航进来的情况）
        ['\.tabs', '\.toolbar', '\.stats', '#grid', '#empty', '\.sentinel', '#btn-more', '#notice', '\.foot']
          .forEach(function (sel) {
            var el = document.querySelector(sel);
            if (el) el.style.display = 'none';
          });
        try { window.scrollTo(0, 0); } catch (e) {}
      }
    }
    var btns = document.querySelectorAll('[data-galsub]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-galsub') === which);
    }
  }
  window.szGalsub = setGalsub;

  document.addEventListener('click', function (e) {
    var sub = e.target.closest('[data-galsub]');
    if (sub) {
      e.preventDefault();
      setGalsub(sub.getAttribute('data-galsub'));
      return;
    }
    // 切到别的页签时，把 Galgame 的两个子页一起收起来（否则会残留在屏幕上）
    var b = e.target.closest('.mode-btn');
    if (!b) return;
    var gal = document.getElementById('gal-page');
    var img = document.getElementById('img-page');
    if (b.dataset.mode !== 'galgame') {
      if (gal) gal.hidden = true;
      if (img) img.hidden = true;
      var rep = document.getElementById('report-page');
      if (rep) rep.hidden = true;
    } else {
      // 从别的页签回到 Galgame：默认落在作品库（子导航也跟着高亮）
      setGalsub('lib');
    }
  });

  // ---------- 下载记录（下载中心自己记一份，系统记录丢了也能看到） ----------
  var DL_LOG_KEY = 'steam-lows.dlLog';
  function readDlLog() {
    try {
      var a = JSON.parse(localStorage.getItem(DL_LOG_KEY) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }
  function writeDlLog(a) {
    try { localStorage.setItem(DL_LOG_KEY, JSON.stringify(a.slice(0, 60))); } catch (e) {}
  }
  window.szRecordDownload = function (name, url) {
    name = String(name || '').trim();
    if (!name) return;
    var a = readDlLog().filter(function (x) { return x && x.name !== name; });
    a.unshift({ name: name, url: String(url || ''), at: Date.now() });
    writeDlLog(a);
    setTimeout(refresh, 400);
  };

  // 系统记录 + 本地记录合并（同名的以系统记录为准）
  function mergeDlLog(items) {
    var log = readDlLog();
    var have = {};
    (items || []).forEach(function (x) { have[String(x.title || '')] = 1; });
    var extra = [];
    log.forEach(function (x) {
      if (!x || !x.name || have[x.name]) return;
      extra.push({ id: 'log::' + x.name, title: x.name, status: 8, bytes: 0, total: 0, logged: 1, at: x.at });
    });
    return (items || []).concat(extra);
  }
  function dropFromDlLog(name) {
    writeDlLog(readDlLog().filter(function (x) { return x && x.name !== name; }));
  }

  // ---------- 返回键 + 滑动切换 ----------
  // 规则：不再压「根状态」。没有可退的东西时，返回键交给系统（= 退出 App）。
  //   打开子页 / 切页签 → pushState；返回键 / 滑动右滑 → history.back() → popstate 统一处理
  var MODES = ['deals', 'translate', 'galgame'];
  var mode = 'deals';
  window.__szMode = mode;

  var views = [];

  function pushView(name, onBack) {
    views.push({ name: name, onBack: onBack });
    try { history.pushState({ szView: name }, ''); } catch (e) {}
  }
  function popView() {
    var v = views.pop();
    if (v && v.onBack) {
      try { v.onBack(); } catch (e) {}
      return true;
    }
    return false;
  }
  window.szPushView = pushView;
  window.szPopView = popView;
  window.szGoBack = function () { try { history.back(); } catch (e) { popView(); } };

  // 手动关掉子页后，把历史栈也退回一格（但不再触发一次 popView）
  var suppressPop = 0;
  window.szSyncHistory = function () {
    try {
      if (!history.state || !history.state.szView) return;
      suppressPop++;
      history.back();
    } catch (e) { suppressPop = Math.max(0, suppressPop - 1); }
  };

  function anyModalOpen() {
    var ids = ['dl-modal', 'settings', 'modal'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el && !el.hidden) return el;
    }
    return null;
  }

  function closeAnyModal() {
    var el = anyModalOpen();
    if (!el) return false;
    el.hidden = true;
    return true;
  }

  function switchMode(name, push) {
    var b = document.querySelector('.mode-btn[data-mode="' + name + '"]');
    if (!b) return false;
    b.click();
    mode = name;
    window.__szMode = name;
    if (push) {
      try { history.pushState({ szTab: name }, ''); } catch (e) {}
    }
    return true;
  }

  function goNextMode() {
    var i = MODES.indexOf(mode);
    if (i >= 0 && i < MODES.length - 1) return switchMode(MODES[i + 1], true);
    return false;
  }

  /** 统一的「返回」：有可退的东西才回退；没有就返回 false（交给系统退出） */
  function back() {
    if (webOpen) { window.szCloseWeb(); return true; }
    if (views.length > 0) { try { history.back(); } catch (e) { popView(); } return true; }
    if (anyModalOpen()) { closeAnyModal(); return true; }
    if (mode !== 'deals') { switchMode('deals', false); return true; }
    return false;
  }
  window.szBack = back;
  window.szAtRoot = function () { return views.length === 0 && !anyModalOpen() && mode === 'deals'; };

  window.addEventListener('popstate', function (e) {
    if (suppressPop > 0) { suppressPop--; return; }
    var st = e && e.state ? e.state : null;

    // 0) 雷达的详情弹窗 / 设置弹窗：先关掉（它们用 replaceState，不进返回栈）
    var modal = document.getElementById('modal');
    if (modal && !modal.hidden) {
      if (window.szCloseDetail) window.szCloseDetail(); else modal.hidden = true;
      return;
    }
    var stEl = document.getElementById('settings');
    if (stEl && !stEl.hidden) { stEl.hidden = true; return; }

    // 1) 子页面（详情 / 会社页 / 下载中心）
    if (st && st.szView) {
      if (!popView()) {
        // 栈和历史不同步（手动关过一层）→ 兜底把还开着的那层关掉，别让返回键空跑
        var ov0 = document.getElementById('brand-overlay');
        if (ov0 && !ov0.hidden) { ov0.hidden = true; return; }
        var dv = document.getElementById('gal-detail');
        if (dv && !dv.hidden) {
          // 走正规 popView：它会复位作品库里的 detailPushed，不然下次点书返回键又失灵
          try { window.szPopView(); } catch (err) {}
          dv.hidden = true;
          var lst = document.getElementById('gal-list');
          if (lst) lst.hidden = false;
          return;
        }
        var bv = document.getElementById('brand-view');
        if (bv && !bv.hidden) { bv.hidden = true; return; }
      }
      return;
    }
    // 1.5) 还开着子视图（详情 / 会社页 / 下载中心），而历史已经退到不是它的状态 → 把最上面那层关掉
    if (views.length > 0) {
      popView();
      return;
    }

    // 2) 页签：按历史里记的那个页签恢复（不能一律退回雷达，否则从 Galgame 里关弹窗会跳回首页）
    if (st && st.szTab) {
      if (st.szTab !== mode) switchMode(st.szTab, false);
      return;
    }
    if (mode !== 'deals') {
      switchMode('deals', false);
      return;
    }
    // 3) 浮层还开着（历史里没有对应状态）→ 直接关掉
    var ov = document.getElementById('brand-overlay');
    if (ov && !ov.hidden) { ov.hidden = true; return; }
    var dv2 = document.getElementById('gal-detail');
    if (dv2 && !dv2.hidden) {
      try { window.szPopView(); } catch (err) {}
      dv2.hidden = true;
      var lst2 = document.getElementById('gal-list');
      if (lst2) lst2.hidden = false;
      return;
    }
    // 4) 已经在根上：什么都不做，让系统处理（Capacitor 会退出 App）
  });

  // 页签点击：切到别的页签时压一格，这样返回键能退回雷达
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.mode-btn');
    if (b && b.dataset.mode) {
      var next = b.dataset.mode;
      if (next !== mode) {
        if (next !== 'deals') {
          try { history.pushState({ szTab: next }, ''); } catch (err) {}
        }
        mode = next;
        window.__szMode = next;
      }
    }
  });

  // 滑动切页：门槛 140px，且必须横向为主、期间页面没滚动
  var sx = 0, sy = 0, st = 0, tracking = false, startY = 0;
  function inHorizontalScroller(el) {
    for (var i = 0; el && i < 8; i++, el = el.parentElement) {
      try {
        var cs = getComputedStyle(el);
        if (cs && (cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 8) return true;
      } catch (e) {}
    }
    return false;
  }
  document.addEventListener('touchstart', function (e) {
    if (!e.touches || e.touches.length !== 1) { tracking = false; return; }
    var tt = e.touches[0];
    sx = tt.clientX; sy = tt.clientY; st = Date.now();
    startY = window.scrollY || 0;
    tracking = !inHorizontalScroller(e.target);
  }, { passive: true });

  document.addEventListener('touchend', function (e) {
    if (!tracking) return;
    tracking = false;
    if (!e.changedTouches || !e.changedTouches.length) return;
    var tt = e.changedTouches[0];
    var dx = tt.clientX - sx;
    var dy = tt.clientY - sy;
    var dt = Date.now() - st;
    if (dt > 700) return;
    if (Math.abs(dx) < 140) return;
    if (Math.abs(dy) > Math.abs(dx) * 0.6) return;
    if (Math.abs((window.scrollY || 0) - startY) > 24) return;
    var tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (dx > 0) back();
    else goNextMode();
  }, { passive: true });

  // ---------- 启动 ----------
  function boot() {
    // 顶部那个「⬇下载」入口已经去掉：下载中心现在从 Galgame 页签的子导航进
    // 关闭按钮 + 遮罩都要绑（之前只绑了第一个，正好是遮罩，所以 × 没反应）
    Array.prototype.forEach.call(document.querySelectorAll('[data-close-dl]'), function (el) {
      el.addEventListener('click', closeCenter);
    });
    var setDir = document.getElementById('dl-set-dir');
    if (setDir) {
      setDir.addEventListener('click', async function () {
        await pickFolder();
      });
    }
    if (getPlug() && getPlug().listDownloads) startPolling();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
