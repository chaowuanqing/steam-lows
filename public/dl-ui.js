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
  var pollTimer = null;
  var polling = false;
  var idleRounds = 0;
  var lastActive = 0;       // 上次刷新时还在下载的数量
  var lastActiveIds = [];   // 上次还在下载的 id（用来挑出「刚下完/刚失败」的那条）
  var barHoldUntil = 0;     // 刚下完：进度条多停 2.5 秒显示「已完成」
  var barHoldItems = null;
  var lastListRender = 0;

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

  function isActive(it) {
    return it && (it.status === 1 || it.status === 2 || it.status === 4);
  }

  function pctOf(it) {
    var total = Number(it.total) || 0;
    if (total <= 0) return -1;                       // 不知道总大小
    var b = Math.min(Number(it.bytes) || 0, total);
    return Math.max(0, Math.min(100, (b / total) * 100));
  }

  // 速度：按两次采样的字节差算，再做指数平滑（新的 35% + 旧的 65%），看起来不跳
  var SPEED = {};

  // 刚删掉的下载：2 分钟内不再显示。系统 DownloadManager 有时删了还留一条
  // 记录，刷新出来就会变成「已完成」，看着像失败的文件自己下完了。
  var REMOVED = {};
  function isRemoved(id) {
    var key = String(id);
    var at = REMOVED[key];
    if (!at) return false;
    if (Date.now() - at > 120000) { delete REMOVED[key]; return false; }
    return true;
  }
  function annotateSpeed(items) {
    var now = Date.now();
    (items || []).forEach(function (it) {
      var bytes = Number(it.bytes) || 0;
      var prev = SPEED[it.id];
      if (prev && now > prev.at) {
        var dt = (now - prev.at) / 1000;
        if (dt >= 0.2) {
          var inst = (bytes - prev.bytes) / dt;
          if (!isFinite(inst) || inst < 0) inst = 0;
          var base = Number(prev.speed) || 0;
          if (inst > 0) it.speed = base > 0 ? base * 0.65 + inst * 0.35 : inst;
          else if (base > 0) it.speed = base * 0.85;   // 卡住了慢慢掉到 0，不突然归零
        }
      }
      SPEED[it.id] = { bytes: bytes, at: now, speed: Number(it.speed) || (prev && prev.speed) || 0 };
    });
    return items;
  }

  function fmtSpeed(bps) {
    if (!bps || bps <= 0) return '';
    if (bps >= 1048576) return (bps / 1048576).toFixed(1) + ' MB/s';
    if (bps >= 1024) return Math.round(bps / 1024) + ' KB/s';
    return Math.round(bps) + ' B/s';
  }

  function fmtEta(it) {
    var total = Number(it.total) || 0;
    var bytes = Number(it.bytes) || 0;
    var sp = Number(it.speed) || 0;
    if (total <= 0 || sp <= 0) return '';
    var sec = Math.max(0, (total - bytes) / sp);
    if (sec < 1) return '';
    if (sec < 60) return '预计剩余 ' + Math.ceil(sec) + ' 秒';
    if (sec < 3600) return '预计剩余 ' + Math.floor(sec / 60) + ' 分 ' + Math.round(sec % 60) + ' 秒';
    return '预计剩余 ' + (sec / 3600).toFixed(1) + ' 小时';
  }

  function statusText(it) {
    if (it.status === 8) return '已完成';
    if (it.status === 16) return '失败';
    if (it.status === 4) return '已暂停';
    if (it.status === 2) return '等待中';
    var pct = pctOf(it);
    var parts = [];
    if (pct >= 0) parts.push(Math.floor(pct) + '%');
    var sp = fmtSpeed(it.speed);
    if (sp) parts.push(sp);
    var eta = fmtEta(it);
    if (eta) parts.push(eta);
    return parts.join(' · ') || '下载中';
  }

  function barRow(it) {
    var pct = pctOf(it);
    var indet = pct < 0 && isActive(it);
    var fail = it.status === 16 ? ' fail' : '';
    return '<div class="dl-bar-row">' +
      '<span class="dl-bar-name">' + esc(it.title || '文件') + '</span>' +
      '<span class="dl-bar-pct">' + esc(statusText(it)) + '</span>' +
      '<span class="dl-bar-track' + (indet ? ' indet' : '') + fail + '">' +
      '<i style="width:' + (pct < 0 ? 35 : pct) + '%"></i></span>' +
      '</div>';
  }

  function renderBar(items) {
    var el = ensureBar();
    var active = (items || []).filter(isActive);
    var now = Date.now();

    if (active.length) {
      lastActive = active.length;
      lastActiveIds = active.map(function (x) { return String(x.id); });
      barHoldItems = null;
      el.hidden = false;
      var more = active.length > 2
        ? '<div class="dl-bar-more">还有 ' + (active.length - 2) + ' 个在下</div>'
        : '';
      el.innerHTML = active.slice(0, 2).map(barRow).join('') + more;
      return;
    }

    // 刚结束：只挑「刚才还在下载」的那几条（完成或失败），把进度条停 2.5 秒再收
    if (lastActive) {
      var done = (items || []).filter(function (x) {
        if (!x) return false;
        if (x.status !== 8 && x.status !== 16) return false;
        return lastActiveIds.indexOf(String(x.id)) >= 0;
      }).slice(0, 2);
      lastActive = 0;
      lastActiveIds = [];
      barHoldItems = done.length ? done : null;
      barHoldUntil = now + 2500;
      if (barHoldItems) {
        el.hidden = false;
        el.innerHTML = barHoldItems.map(barRow).join('');
        return;
      }
    }
    if (barHoldItems && now < barHoldUntil) {
      el.hidden = false;
      el.innerHTML = barHoldItems.map(barRow).join('');
      return;
    }
    barHoldItems = null;
    el.hidden = true;
  }

  // ---------- 下载完成后才记入本地记录（没抓到/失败的不记，不显得「下完了」） ----------
  var PENDING_KEY = 'steam-lows.dlPending';
  function readPending() {
    try {
      var a = JSON.parse(localStorage.getItem(PENDING_KEY) || '{}');
      return a && typeof a === 'object' && !Array.isArray(a) ? a : {};
    } catch (e) { return {}; }
  }
  function writePending(a) {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(a)); } catch (e) {}
  }
  /** 记下「这个 id 正在下」，等它真的完成后才写进下载记录 */
  function trackDownload(id, name, url) {
    id = String(id || '');
    name = String(name || '').trim();
    if (!id || !name) return;
    var p = readPending();
    p[id] = { name: name, url: String(url || ''), at: Date.now() };
    writePending(p);
    setTimeout(refresh, 500);
  }
  window.szTrackDownload = trackDownload;

  /** 把已完成的 pending 落成记录，失败的直接丢掉 */
  function settlePending(raw) {
    var p = readPending();
    var changed = false;
    var now = Date.now();
    (raw || []).forEach(function (it) {
      var key = String(it.id);
      var e = p[key];
      if (!e) return;
      if (it.status === 8) {
        window.szRecordDownload(e.name, e.url);
        try { var rc0 = JSON.parse(localStorage.getItem('sz_dl_retry') || '{}') || {}; if (rc0[e.name]) { delete rc0[e.name]; localStorage.setItem('sz_dl_retry', JSON.stringify(rc0)); } } catch (e2) {}
        delete p[key];
        changed = true;
      } else if (it.status === 16) {
        // 失败自动重试：同一个名字最多自动重下 2 次
        try {
          var rc = JSON.parse(localStorage.getItem('sz_dl_retry') || '{}') || {};
          var cnt = Number(rc[e.name] || 0);
          if (cnt < 2 && e.url && window.szNativeDownload) {
            rc[e.name] = cnt + 1;
            localStorage.setItem('sz_dl_retry', JSON.stringify(rc));
            (function (u, nm) { setTimeout(function () { try { window.szNativeDownload(u, nm); } catch (e3) {} }, 1500); })(e.url, e.name);
          } else if (rc[e.name]) {
            delete rc[e.name];
            localStorage.setItem('sz_dl_retry', JSON.stringify(rc));
          }
        } catch (e2) {}
        delete p[key];
        changed = true;
      }
    });
    Object.keys(p).forEach(function (k) {
      if (!p[k] || now - (Number(p[k].at) || 0) > 86400000) { delete p[k]; changed = true; }
    });
    if (changed) writePending(p);
  }

  async function refresh() {
    if (!getPlug() || !getPlug().listDownloads) return;
    try {
      var r = await getPlug().listDownloads();
      var raw = annotateSpeed((r && r.items) || []).filter(function (x) { return !isRemoved(x.id); });
      settlePending(raw);
      var items = mergeDlLog(raw).filter(function (x) { return !isRemoved(x.id); });
      renderBar(raw);
      try { dlAutoImport(raw); } catch (e) {}
      try { dlPump(); } catch (e) {}
      var box = document.getElementById('dl-modal-body');
      var modal = document.getElementById('dl-modal');
      if (box && modal && !modal.hidden && Date.now() - lastListRender > 900) {
        lastListRender = Date.now();
        renderList(box, items);
      }
    } catch (e) {}
  }

  /**
   * 删除下载条目。
   * deleteFile=false：只删记录，本地文件保留；
   * deleteFile=true：删记录 + 删本地文件。
   */
  async function removeDownload(id, deleteFile, title) {
    var key = String(id);
    var name = String(title || '').trim();
    // 本地记录的条目（log::名字）只删记录，不碰系统下载
    if (key.indexOf('log::') === 0) {
      var logName = key.slice(5);
      if (deleteFile) {
        var p0 = getPlug();
        try {
          if (p0 && p0.deleteDownloadedFile) {
            await p0.deleteDownloadedFile({ name: logName, dir: (await currentDir()) || '' });
          }
        } catch (e) {}
      }
      dropFromDlLog(logName);
      return;
    }
    REMOVED[key] = Date.now();
    if (name) dropFromDlLog(name);
    var p = getPlug();
    try {
      if (p && p.removeDownload) await p.removeDownload({ id: key, deleteFile: !!deleteFile });
    } catch (e) {}
    setTimeout(refresh, 300);
  }

  function doRemoveRow(id, deleteFile, row, title) {
    if (row) row.style.opacity = '0.4';
    removeDownload(id, deleteFile, title).then(function () {
      if (row && row.parentNode) row.parentNode.removeChild(row);
    });
  }

  document.addEventListener('click', function (e) {
    var hb = e.target.closest ? e.target.closest('[data-dl-hash]') : null;
    if (hb) {
      (async function () {
        var p = getPlug();
        if (!p || !p.fileHash) { alert('当前版本不支持校验'); return; }
        var nm = hb.getAttribute('data-dl-hash') || '';
        var dir = await currentDir();
        var path = '/storage/emulated/0/Download/' + (dir ? dir + '/' : '') + nm;
        try {
          var r = await p.fileHash({ path: path });
          alert('文件：' + nm + '\n大小：' + fmtBytes(Number(r.size || 0)) + '\nSHA-256：\n' + (r.sha256 || ''));
        } catch (ex) { alert('校验失败：' + ((ex && ex.message) || ex)); }
      })();
      return;
    }
    var rb = e.target.closest('[data-del-record]');
    var fb = e.target.closest('[data-del-file]');
    if (!rb && !fb) return;
    e.preventDefault();
    e.stopPropagation();
    var btn = rb || fb;
    var id = btn.getAttribute(rb ? 'data-del-record' : 'data-del-file');
    var row = btn.closest('.dl-row');
    var title = row && row.querySelector('b') ? row.querySelector('b').textContent : '';
    if (fb) {
      // 删本地文件：先确认，避免手滑把文件删掉
      dialog({
        title: '删除本地文件',
        text: '会同时删除「' + (title || '这个文件') + '」的记录和本地文件，确定吗？',
        okText: '删除',
        cancelText: '取消',
      }).then(function (ok) {
        if (ok) doRemoveRow(id, true, row, title);
      });
    } else {
      doRemoveRow(id, false, row, title);
    }
  });

  /** 自适应轮询：下载中 600ms，刚结束 400ms，闲着 3 秒；闲太久就停，下次下载再启 */
  function schedulePoll() {
    if (pollTimer) clearTimeout(pollTimer);
    var hold = barHoldUntil > Date.now();
    var delay;
    if (lastActive > 0) {
      idleRounds = 0;
      delay = 600;
    } else if (hold) {
      idleRounds = 0;
      delay = 400;
    } else {
      idleRounds++;
      if (idleRounds > 20) {            // 1 分钟左右没动静就停
        polling = false;
        pollTimer = null;
        return;
      }
      delay = 3000;
    }
    pollTimer = setTimeout(function () {
      refresh().then(schedulePoll);
    }, delay);
  }

  function startPolling() {
    if (polling) {
      refresh();
      return;
    }
    polling = true;
    idleRounds = 0;
    refresh().then(schedulePoll);
  }
  window.szStartPolling = startPolling;

  // ---------- 下载设置：仅 Wi-Fi / 并发（排队）/ 下载完自动解压导入 ----------
  var DL_PREF_KEY = 'sz_dl_prefs';
  function dlPrefs() {
    var d0 = { wifiOnly: false, concurrency: 1, autoImport: false, limitKbps: 0 };
    try { var o = JSON.parse(localStorage.getItem(DL_PREF_KEY) || 'null') || {}; for (var k in d0) if (typeof o[k] === typeof d0[k]) d0[k] = o[k]; } catch (e) {}
    if (!(d0.concurrency >= 1 && d0.concurrency <= 4)) d0.concurrency = 1;
    return d0;
  }
  function dlSavePrefs(p) { try { localStorage.setItem(DL_PREF_KEY, JSON.stringify(p)); } catch (e) {} }
  function dlQueue() { try { var a = JSON.parse(localStorage.getItem('sz_dl_queue') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function dlQueueSet(a) { try { localStorage.setItem('sz_dl_queue', JSON.stringify(a || [])); } catch (e) {} }
  function dlActiveCount(items) { return (items || []).filter(function (x) { return x && (x.status === 1 || x.status === 2 || x.status === 4); }).length; }
  async function dlPump() {
    var p = getPlug(); if (!p || !p.download || !p.listDownloads) return;
    var q = dlQueue(); if (!q.length) return;
    var items = []; try { var r = await p.listDownloads(); items = (r && r.items) || []; } catch (e) {}
    var prefs = dlPrefs();
    var active = dlActiveCount(items);
    while (q.length && active < prefs.concurrency) {
      var job = q.shift();
      try {
        var rr = await p.download({ url: job.url, name: job.name || '' });
        if (rr && rr.id && window.szTrackDownload) { try { window.szTrackDownload(rr.id, job.name, job.url); } catch (e) {} }
        active++;
        try { if (window.szStartPolling) window.szStartPolling(); } catch (e) {}
      } catch (e) {}
    }
    dlQueueSet(q);
  }
  window.szDlPump = dlPump;
  window.szNativeDownload = async function (url, name) {
    var p = getPlug();
    if (!p || !p.download) { window.open(url, '_blank'); return { ok: true, fallback: true }; }
    var prefs = dlPrefs();
    if (prefs.wifiOnly && p.isWifi) {
      var w = null;
      try { w = await p.isWifi(); } catch (e) {}
      if (w && w.wifi === false) throw new Error('已开启「仅 Wi-Fi 下载」：当前不是 Wi-Fi，切到 Wi-Fi 或到下载中心设置里关掉');
    }
    var items = [];
    try { if (p.listDownloads) { var r = await p.listDownloads(); items = (r && r.items) || []; } } catch (e) {}
    var active = dlActiveCount(items);
    if (active >= prefs.concurrency) {
      var q = dlQueue(); q.push({ url: url, name: name || '', at: Date.now() }); dlQueueSet(q);
      try { if (window.szStartPolling) window.szStartPolling(); } catch (e) {}
      return { ok: true, queued: true };
    }
    var res = await p.download({ url: url, name: name || '' });
    if (res && res.id && window.szTrackDownload) { try { window.szTrackDownload(res.id, name, url); } catch (e) {} }
    try { if (window.szStartPolling) window.szStartPolling(); } catch (e) {}
    return res;
  };
  var autoImportBusy = false;
  async function dlAutoImport(raw) {
    if (autoImportBusy) return;
    var prefs = dlPrefs();
    if (!prefs.autoImport) return;
    var p = getPlug();
    if (!p || !p.krImportArchivePath) return;
    var done = []; try { done = JSON.parse(localStorage.getItem('sz_dl_imported') || '[]'); } catch (e) { done = []; }
    var dir = await currentDir();
    for (var i = 0; i < (raw || []).length; i++) {
      var it = raw[i];
      if (!it || it.status !== 8) continue;
      var nm = String(it.title || '');
      if (!/\.(7z|zip|rar|iso|tar\.gz|tgz)$/i.test(nm)) continue;
      if (done.indexOf(nm) >= 0) continue;
      var path = '/storage/emulated/0/Download/' + (dir ? dir + '/' : '') + nm;
      done.push(nm); try { localStorage.setItem('sz_dl_imported', JSON.stringify(done.slice(-50))); } catch (e) {}
      autoImportBusy = true;
      try { await p.krImportArchivePath({ path: path, name: nm.replace(/\.(7z|zip|rar|iso|tar\.gz|tgz)$/i, ''), password: '' }); } catch (e) {}
      autoImportBusy = false;
      break;
    }
  }
  function applyDlPrefs() {
    try { var p = getPlug(); if (p && p.setDlSpeedLimit) p.setDlSpeedLimit({ kbps: Number(dlPrefs().limitKbps) || 0 }); } catch (e) {}
  }
  window.__szApplyDlPrefs = applyDlPrefs;
  try { setTimeout(applyDlPrefs, 1500); } catch (e) {}
  function openDlSettings() {
    var old = document.getElementById('dl-settings-mask'); if (old) old.remove();
    var pr = dlPrefs();
    var html = '<div id="dl-settings-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;min-width:280px">' +
      '<b>下载设置</b>' +
      '<div style="margin:8px 0"><label><input type="checkbox" id="dlp-wifi"' + (pr.wifiOnly ? ' checked' : '') + '> 仅 Wi-Fi 下载（非 Wi-Fi 拒绝新下载）</label></div>' +
      '<div style="margin:8px 0"><label><input type="checkbox" id="dlp-auto"' + (pr.autoImport ? ' checked' : '') + '> 下载完自动解压导入（zip / 7z / rar → 启动列表）</label></div>' +
      '<div style="margin:8px 0"><label>同时下载数 <select id="dlp-conc"><option value="1"' + (pr.concurrency === 1 ? ' selected' : '') + '>1（排队）</option><option value="2"' + (pr.concurrency === 2 ? ' selected' : '') + '>2</option><option value="3"' + (pr.concurrency === 3 ? ' selected' : '') + '>3</option></select></label></div>' +
      '<div style="margin:8px 0"><label>限速（仅「自选文件夹」下载生效） <select id="dlp-limit">' +
      [0, 512, 1024, 2048].map(function (v) { return '<option value="' + v + '"' + (pr.limitKbps === v ? ' selected' : '') + '>' + (v ? v + ' KB/s' : '不限速') + '</option>'; }).join('') +
      '</select></label></div>' +
      '<div style="display:flex;gap:8px"><button class="btn primary" type="button" id="dlp-save">保存</button><button class="btn ghost" type="button" id="dlp-cancel">取消</button></div>' +
      '<div class="hint" style="margin-top:6px">超出的任务会排队，等前一个下完自动开始；自动导入只在文件下到「下载/子目录」时生效。</div>' +
      '</div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('dlp-cancel').addEventListener('click', function () { var m = document.getElementById('dl-settings-mask'); if (m) m.remove(); });
    document.getElementById('dlp-save').addEventListener('click', function () {
      var np = { wifiOnly: document.getElementById('dlp-wifi').checked, autoImport: document.getElementById('dlp-auto').checked, concurrency: Number(document.getElementById('dlp-conc').value) || 1, limitKbps: Number(document.getElementById('dlp-limit').value) || 0 };
      dlSavePrefs(np);
      applyDlPrefs();
      var m = document.getElementById('dl-settings-mask'); if (m) m.remove();
    });
  }
  document.addEventListener('click', function (e) {
    var sb = e.target.closest ? e.target.closest('#dl-settings-btn') : null;
    if (sb) { openDlSettings(); return; }
  });

  // ---------- 下载中心弹窗 ----------
  function renderList(box, items) {
    if (!items.length) {
      box.innerHTML = '<p class="hint">还没有下载记录。</p>';
      return;
    }
    // 重绘时保住滚动位置，不然看列表时每 1 秒被拉回顶部
    var card = box.closest ? box.closest('.modal-card') : null;
    var top = card ? card.scrollTop : 0;

    box.innerHTML = items.map(function (it) {
      var pct = pctOf(it);
      var indet = pct < 0 && isActive(it);
      var fail = it.status === 16 ? ' fail' : '';
      var width = it.status === 8 ? 100 : (pct < 0 ? 35 : pct);
      var label = statusText(it);
      var total = Number(it.total) || 0;
      var bytes = Number(it.bytes) || 0;
      var sub = fmtBytes(bytes) + (total > 0 ? ' / ' + fmtBytes(total) : '');
      var eta = (it.status === 1) ? fmtEta(it) : '';
      if (eta) sub += ' · ' + eta;
      if (it.status === 8 && !bytes) sub = '';

      return '<div class="dl-row" data-row="' + esc(it.id) + '">' +
        '<div class="dl-row-top"><b>' + esc(it.title || '文件') + '</b><span>' + esc(label) + '</span>' +
        '<span class="dl-acts">' +
        (it.status === 8 ? '<button class="dl-del" type="button" data-dl-hash="' + esc(it.title || '') + '" title="计算本地文件 SHA-256">校验</button>' : '') +
        '<button class="dl-del" type="button" data-del-record="' + esc(it.id) + '" title="只删这条记录，本地文件保留">删记录</button>' +
        '<button class="dl-del danger" type="button" data-del-file="' + esc(it.id) + '" title="删记录并删除本地文件">删文件</button>' +
        '</span></div>' +
        '<div class="dl-track' + (indet ? ' indet' : '') + fail + '"><i style="width:' + width + '%"></i></div>' +
        '<div class="dl-row-sub">' + esc(sub) + '</div>' +
        '</div>';
    }).join('');

    if (card) card.scrollTop = top;
  }

  async function openCenter() {
    var m = document.getElementById('dl-modal');
    if (!m) return;
    if (!m.hidden) return;
    // 进返回栈：关掉时回到「点下载之前那一屏」
    openScreen('dl',
      function () {
        var el = document.getElementById('dl-modal');
        if (el) el.hidden = false;
      },
      function () {
        var el = document.getElementById('dl-modal');
        if (el) el.hidden = true;
      });
    m.hidden = false;
    var box = document.getElementById('dl-modal-body');
    if (box) box.innerHTML = '<p class="hint">读取中…</p>';
    var dir = await currentDir();
    updateDirLabels();
    var body = document.getElementById('dl-modal-body');
    var head = document.getElementById('dl-page-head');
    if (body && !head) {
      head = document.createElement('div');
      head.className = 'dl-page-head';
      head.id = 'dl-page-head';
      head.innerHTML = '<b>下载中心</b><span class="hint" id="dl-modal-dir2">下载/' + esc(dir) + '/</span><button class="btn ghost" type="button" id="dl-settings-btn">设置</button>';
      var card = m.querySelector('.modal-card');
      if (card) card.insertBefore(head, card.firstChild);
    } else if (head) {
      var sub = head.querySelector('#dl-modal-dir2');
      if (sub) sub.textContent = '下载/' + dir + '/';
    }
    lastListRender = 0;   // 重新打开时列表立刻画一次
    startPolling();
  }

  function closeCenter() {
    var m = document.getElementById('dl-modal');
    // 统一走返回栈：关掉这一层，下面那屏（作品库 / 报告…）原样回来
    if (window.szCloseScreen && window.szCloseScreen('dl')) return;
    if (!m || m.hidden) return;
    m.hidden = true;
  }

  // ---------- 对外：下载入口 ----------
  /** 从链接里猜文件名（解码 + 去掉查询串） */
  function fileNameFromUrl(url) {
    try {
      var u = new URL(url, location.href);
      var segs = (u.pathname || '').split('/').filter(Boolean);
      var last = segs.length ? decodeURIComponent(segs[segs.length - 1]) : '';
      if (!last) last = (u.hostname || 'file').replace(/\./g, '-');
      last = last.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
      return last || '下载文件';
    } catch (e) {
      return '下载文件';
    }
  }

  window.szDownload = async function (url, name) {
    if (!url) return;
    name = String(name || '').trim() || fileNameFromUrl(url);
    if (!getPlug() || !getPlug().download) {
      window.open(url, '_blank');
      return { ok: true, fallback: true };
    }
    // 不再每次弹「选择保存文件夹」：
    //   之前 ensureSaf() 会在没选过文件夹时强制弹系统选择器（每下载一次弹一次）。
    //   现在默认交给系统下载管理器（后台也能下），想换位置去下载中心点「更改位置」，
    //   选过一次之后 download() 会自动走 SAF，也不用再问。
    var r = await window.szNativeDownload(url, name);
    startPolling();
    refresh();
    return r;
  };

  /** 下载中心里「粘贴链接 → 下载」 */
  async function downloadFromUrl() {
    var input = document.getElementById('dl-url');
    var status = document.getElementById('dl-url-status');
    function say(text, warn) {
      if (!status) return;
      status.textContent = text || '';
      status.className = 'hint' + (warn ? ' warn' : '');
    }
    var url = (input && input.value ? input.value : '').trim();
    if (!url) { say('先粘贴一个下载链接', true); return; }
    if (!/^https?:\/\//i.test(url)) { say('链接要以 http:// 或 https:// 开头', true); return; }
    var name = fileNameFromUrl(url);
    var go = document.getElementById('dl-url-go');
    if (go) go.disabled = true;
    say('开始下载：' + name);
    try {
      var r = await window.szDownload(url, name);
      if (r && r.fallback) say('网页版没法直接下载，已经在浏览器里打开了', true);
      else say('已加入下载：' + name + '（进度看下面列表 / 顶部进度条）');
      if (input) input.value = '';
    } catch (e) {
      say('下载失败：' + ((e && e.message) || e), true);
    } finally {
      if (go) go.disabled = false;
      refresh();
    }
  }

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

  // ---------- Galgame 子导航（作品库 / 报告 / 下载） ----------
  // 子页只是「换一块内容」；返回栈统一在下面管理
  var RADAR_NODES = ['.tabs', '.toolbar', '.stats', '#grid', '#empty', '.sentinel', '#btn-more', '#notice', '.foot'];
  var TOP_NODES = ['#btn-export', '#btn-refresh', '#btn-settings'];

  function applyGalsub() {
    var gal = document.getElementById('gal-page');
    var rep = document.getElementById('report-page');
    if (!gal) return;
    var inGal = mode === 'galgame';
    gal.hidden = !inGal || galsub !== 'lib';
    if (rep) rep.hidden = !inGal || galsub !== 'report';
    // 雷达那套列表块和 Galgame 不是一个页面，在 Galgame 里一律收着
    if (inGal) {
      var trPage = document.getElementById('tr-page');
      if (trPage) trPage.hidden = true;
      var filesPage = document.getElementById('files-page');
      if (filesPage) filesPage.hidden = true;
      RADAR_NODES.forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.style.display = 'none';
      });
      TOP_NODES.forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.style.display = '';
      });
    }
    var btns = document.querySelectorAll('[data-galsub]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-galsub') === galsub);
    }
  }

  /** 「我的」页：显示设置/数据/缓存，其它页签收起来 */
  function applyMe() {
    var me = document.getElementById('me-page');
    if (me) me.hidden = mode !== 'me';
    if (mode === 'me') {
      var tr = document.getElementById('tr-page');
      if (tr) tr.hidden = true;
      var filesPage = document.getElementById('files-page');
      if (filesPage) filesPage.hidden = true;
      RADAR_NODES.forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.style.display = 'none';
      });
      TOP_NODES.forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.style.display = 'none';
      });
      if (window.szMeShow) {
        try { window.szMeShow(); } catch (e) {}
      }
    } else if (mode === 'tools' && tool !== 'files') {
      // 「我的」页把页脚也藏了，回工具箱时放出来（translate-ui 的恢复列表里没有 .foot）
      var foot = document.querySelector('.foot');
      if (foot) foot.style.display = '';
    }
  }

  /** 论坛页 */
  function applyForum() {
    var fp = document.getElementById('forum-page');
    if (fp) fp.hidden = mode !== 'forum';
    if (mode === 'forum') {
      var tr = document.getElementById('tr-page');
      if (tr) tr.hidden = true;
      var fpg = document.getElementById('files-page');
      if (fpg) fpg.hidden = true;
      RADAR_NODES.forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.style.display = 'none';
      });
      TOP_NODES.forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.style.display = 'none';
      });
      if (window.szForumShow) {
        try { window.szForumShow(); } catch (e) {}
      }
    }
  }

  /** Galgame 启动页 */
  function applyLaunch() {
    var lp = document.getElementById('launch-page');
    if (lp) lp.hidden = mode !== 'launch';
    if (mode === 'launch') {
      var tr = document.getElementById('tr-page');
      if (tr) tr.hidden = true;
      var fp = document.getElementById('files-page');
      if (fp) fp.hidden = true;
      RADAR_NODES.forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.style.display = 'none';
      });
      TOP_NODES.forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.style.display = 'none';
      });
    }
  }

  /** 关掉作品库上层的所有浮层/详情（会社浮层、会社页、作品详情），避免切子页后残留 */
  function closeGalOverlays() {
    if (!window.szCloseScreen) return;
    // brandOv 在最上面时会连同它上面的 vn 一起出栈
    ['brandOv', 'brand', 'vn'].forEach(function (n) {
      try { window.szCloseScreen(n); } catch (e) {}
    });
    var ov = document.getElementById('brand-overlay');
    if (ov) ov.hidden = true;
  }

  /** 切子页。push=true 表示这是用户点的，要记进返回栈（返回键能退回上一子页） */
  function setGalsub(which, push) {
    if (which === 'dl') { try { openCenter(); } catch (e) {} return; }
    if (which !== 'lib' && which !== 'report') return;
    // 切子页/回作品库先把上层收干净：详情、会社浮层、会社页
    closeGalOverlays();
    var dv0 = document.getElementById('gal-detail');
    if (dv0) dv0.hidden = true;
    var bv0 = document.getElementById('brand-view');
    if (bv0) bv0.hidden = true;
    var prev = galsub;
    galsub = which;
    applyGalsub();
    if (galsub === 'lib' && mode === 'galgame') {
      var dv = document.getElementById('gal-detail');
      var lst = document.getElementById('gal-list');
      var bv = document.getElementById('brand-view');
      if (dv) dv.hidden = true;
      if (bv) bv.hidden = true;
      if (lst) lst.hidden = false;
      var search = document.querySelector('.gal-search');
      if (search) search.style.display = '';
      var bar = document.querySelector('.gal-brand-bar');
      if (bar) bar.style.display = '';
    }
    if (push && prev !== which) {
      openScreen('gsub:' + which,
        function () { galsub = which; applyGalsub(); },
        function () { galsub = prev; applyGalsub(); },
        null,
        noCover);
    }
  }
  window.szGalsub = setGalsub;

  // ---------- 工具箱子页（史低雷达 / 屏幕翻译 / 文件） ----------
  function ensureFilesClosed() {
    if (tool === 'files' && window.szCloseScreen) {
      try { window.szCloseScreen('tool:files'); } catch (e) {}
    }
  }

  function applyTool() {
    var nav = document.getElementById('tools-subnav');
    if (nav) nav.hidden = mode !== 'tools';
    var btns = document.querySelectorAll('[data-tool]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-tool') === tool);
    }
    var filesPage = document.getElementById('files-page');
    if (filesPage) filesPage.hidden = mode !== 'tools' || tool !== 'files';
    var videoPage = document.getElementById('video-page');
    if (videoPage) videoPage.hidden = mode !== 'tools' || tool !== 'video';
    if (mode !== 'tools') return;
    var isFiles = tool === 'files' || tool === 'video';
    if (isFiles) {
      var trPage = document.getElementById('tr-page');
      if (trPage) trPage.hidden = true;
      RADAR_NODES.concat(TOP_NODES).forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.style.display = 'none';
      });
      return;
    }
    if (window.szTranslatePage) {
      window.szTranslatePage(tool === 'translate');
      return;
    }
    // 兜底（translate-ui 还没加载时）
    var tr = document.getElementById('tr-page');
    var translate = tool === 'translate';
    if (tr) tr.hidden = !translate;
    RADAR_NODES.concat(TOP_NODES).forEach(function (sel) {
      var el = document.querySelector(sel);
      if (el) el.style.display = translate ? 'none' : '';
    });
  }

  /** 切工具箱子页。push=true 记进返回栈（返回键能退回上一子页） */
  function setTool(which, push) {
    if (which !== 'deals' && which !== 'translate' && which !== 'files' && which !== 'video') return;
    if (which === tool) {
      // 再点一次同一个子页：文件页重新读一遍目录
      if (which === 'files' && window.szFilesRefresh) window.szFilesRefresh();
      return;
    }
    // 从文件页切走：先把文件那一屏关掉（它的 hide 会把高亮退回上一个）
    if (tool === 'files' && window.szCloseScreen) {
      try { window.szCloseScreen('tool:files'); } catch (e) {}
    }
    var prev = tool;
    tool = which;
    applyTool();
    if (push) {
      openScreen('tool:' + which,
        function () {
          tool = which;
          applyTool();
          if (which === 'files' && window.szFilesShow) window.szFilesShow();
        },
        function () {
          if (which === 'files' && window.szFilesHide) window.szFilesHide();
          tool = prev;
          applyTool();
        },
        null,
        noCover);
    } else if (which === 'files' && window.szFilesShow) {
      window.szFilesShow();
    }
  }
  window.szTool = setTool;

  function applyModeActive() {
    var btns = document.querySelectorAll('.mode-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-mode') === mode);
    }
    applyLaunch();
  }

  document.addEventListener('click', function (e) {
    var sub = e.target.closest('[data-galsub]');
    if (sub) {
      e.preventDefault();
      setGalsub(sub.getAttribute('data-galsub'), true);
      return;
    }
    var tb = e.target.closest('[data-tool]');
    if (tb) {
      e.preventDefault();
      setTool(tb.getAttribute('data-tool'), true);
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

  // ---------- 统一导航栈：返回 / × 都回到「点进来之前那一屏」 ----------
  // 每进入一个新界面 = 栈里压一层 + 浏览器历史压一格；
  // 关闭（× / 返回键 / 右滑）= 弹掉最上面一层，把下面那层原样放回来。
  var MODES = ['tools', 'launch', 'galgame', 'forum', 'me'];
  var mode = 'tools';
  var galsub = 'lib';
  var tool = 'deals';
  window.__szMode = mode;

  var screens = [];      // [{ name, show, hide }]
  var pushed = 0;        // 我们自己压过的历史格数
  var suppressPop = 0;   // 自己调 history.back() 时，popstate 不要重复处理
  var programmatic = false;

  function topScreen() { return screens.length ? screens[screens.length - 1] : null; }
  function call(fn) { try { if (fn) fn(); } catch (e) {} }

  /** 进入一屏。
   *  show：显示自己
   *  hide：这一屏被关掉（出栈）时还原自己造成的状态（比如把页签切回来）
   *  destroy（可选）：出栈时清内容
   *  cover（可选）：只是被新的一屏盖住时做什么；不传就默认调用 hide。
   *    ★ 页签 / 子页（tab:/tool:/gsub:）的 cover 必须是空函数：
   *      被盖住不等于退出，之前用 hide 在这里把 mode/tool 切回去，
   *      导致点任何按钮都「先跳回上一页再跳过来」，看起来就是乱跳转。 */
  function openScreen(name, show, hide, destroy, cover) {
    var prev = topScreen();
    if (prev) {
      if (typeof prev.cover === 'function') call(prev.cover);
      else call(prev.hide);
    }
    var e = { name: String(name || ''), show: show, hide: hide, destroy: destroy, cover: cover };
    screens.push(e);
    call(e.show);
    try { history.pushState({ szScreen: screens.length }, ''); pushed++; } catch (err) {}
    return e;
  }
  window.szOpenScreen = openScreen;

  /** 页签 / 子页被盖住时什么都不做（退出时才由 hide 还原） */
  function noCover() {}

  function dropScreen() {
    var e = screens.pop();
    if (!e) return null;
    call(e.hide);
    call(e.destroy);
    return e;
  }

  function goBackOneHistory() {
    if (pushed <= 0) return;
    suppressPop++;
    pushed--;
    try { history.back(); } catch (err) { suppressPop = Math.max(0, suppressPop - 1); pushed++; }
  }

  /** 关闭指定那一屏（连同它上面的层），回到点进来之前那一屏 */
  function closeScreen(name) {
    var idx = -1;
    for (var i = screens.length - 1; i >= 0; i--) { if (screens[i].name === name) { idx = i; break; } }
    if (idx < 0) return false;
    var backs = screens.length - idx;
    while (screens.length > idx) dropScreen();
    var t = topScreen();
    if (t) call(t.show); else restoreBase();
    for (var k = 0; k < backs; k++) goBackOneHistory();
    return true;
  }
  window.szCloseScreen = closeScreen;

  /** 最上面那一屏叫什么（文件页判断自己是不是在最上面用） */
  window.szTopScreen = function () {
    var t = topScreen();
    return t ? t.name : '';
  };

  /** 关掉最上面一屏（× 按钮用） */
  window.szCloseTop = function () {
    var t = topScreen();
    if (!t) return false;
    return closeScreen(t.name);
  };

  /** 还开着、却没进栈的界面（老状态 / 兜底）：关掉它 */
  function closeLeftovers() {
    var changed = false;
    var ids = ['modal', 'settings', 'dl-modal', 'brand-overlay', 'gal-detail', 'brand-view'];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (el && !el.hidden) { el.hidden = true; changed = true; }
    }
    if (changed) {
      document.body.style.overflow = '';
      restoreBase();
    }
    return changed;
  }

  /** 切页签（程序内调用）。push=true 会记进返回栈 */
  function switchMode(name, push) {
    var b = document.querySelector('.mode-btn[data-mode="' + name + '"]');
    if (!b) return false;
    if (name === mode) return true;
    ensureFilesClosed();
    if (mode === 'galgame') closeGalOverlays();
    var prev = mode;
    programmatic = true;
    try { b.click(); } finally { programmatic = false; }
    mode = name;
    window.__szMode = name;
    applyTool();
    applyGalsub();
    applyForum();
    applyMe();
    applyModeActive();
    if (push) {
      openScreen('tab:' + name,
        function () { switchMode(name, false); },
        function () { switchMode(prev, false); },
        null,
        noCover);
    }
    return true;
  }

  function goNextMode() {
    var i = MODES.indexOf(mode);
    if (i >= 0 && i < MODES.length - 1) return switchMode(MODES[i + 1], true);
    return false;
  }

  /** 把「底下的页面」按当前状态重新摆好（页签 + Galgame 子页） */
  function restoreBase() {
    var b = document.querySelector('.mode-btn[data-mode="' + mode + '"]');
    if (b) {
      programmatic = true;
      try { b.click(); } finally { programmatic = false; }
    }
    applyTool();
    applyGalsub();
    applyForum();
    applyMe();
    applyModeActive();
    if (mode === 'galgame' && galsub === 'lib') {
      var dv = document.getElementById('gal-detail');
      var lst = document.getElementById('gal-list');
      var bv = document.getElementById('brand-view');
      var ovR = document.getElementById('brand-overlay');
      if (ovR) ovR.hidden = true;
      if (dv) dv.hidden = true;
      if (bv) bv.hidden = true;
      if (lst) lst.hidden = false;
      var search = document.querySelector('.gal-search');
      if (search) search.style.display = '';
      var bar = document.querySelector('.gal-brand-bar');
      if (bar) bar.style.display = '';
    }
    document.body.style.overflow = '';
  }
  window.szRestoreBase = restoreBase;

  /** 统一的「返回」：有东西可退就退一格；没有就返回 false（交给系统退出） */
  function back() {
    if (webOpen) { window.szCloseWeb(); return true; }
    // 启动页里自己弹的浮层（清理垃圾、切 exe、文件选择器等）：先关浮层，不要退出上一级页面
    try {
      var ev = new CustomEvent('szBackOverlay', { cancelable: true });
      if (!window.dispatchEvent(ev)) return true;
    } catch (e) {}
    // 文件页：先按「上一级 / 退出压缩包预览」，到最上面才关掉这一屏
    try {
      if (window.szFilesBack && window.szFilesBack()) return true;
    } catch (e) {}
    if (screens.length > 0) { try { history.back(); } catch (e) {} return true; }
    if (closeLeftovers()) return true;
    return false;
  }
  window.szBack = back;
  window.szAtRoot = function () { return screens.length === 0 && mode === 'tools' && tool === 'deals'; };

  // 兼容旧接口（galgame-ui 老代码可能还在用）
  window.szPushView = function (name, onBack) { return openScreen(name, null, onBack); };
  window.szPopView = function () { return window.szCloseTop(); };
  window.szSyncHistory = function () {};
  window.szGoBack = function () { window.szBack(); };

  window.addEventListener('popstate', function () {
    if (suppressPop > 0) { suppressPop--; return; }
    if (pushed > 0) pushed--;
    var t = topScreen();
    if (t) {
      dropScreen();
      var nt = topScreen();
      if (nt) call(nt.show); else restoreBase();
      return;
    }
    if (closeLeftovers()) return;
    // 已经在根上：什么都不做，让系统处理（Capacitor 会退出 App）
  });

  // 页签点击：用户点的要记进返回栈（返回键回到上一页签）
  document.addEventListener('click', function (e) {
    if (programmatic) return;
    var b = e.target.closest('.mode-btn');
    if (!b || !b.dataset.mode) return;
    if (b.dataset.mode === mode) {
      // 已经在这个页签上再点一次：把子页重新摆好（否则报告页会和作品库叠在一起）
      if (mode === 'galgame') applyGalsub();
      if (mode === 'tools') applyTool();
      if (mode === 'forum') applyForum();
      if (mode === 'me') applyMe();
      return;
    }
    ensureFilesClosed();
    if (mode === 'galgame') closeGalOverlays();
    var prev = mode;
    mode = b.dataset.mode;
    window.__szMode = mode;
    applyTool();
    applyGalsub();
    applyForum();
    applyMe();
    applyModeActive();
    openScreen('tab:' + mode,
      function () { switchMode(mode, false); } ,
      function () { switchMode(prev, false); },
      null,
      noCover);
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
    // 链接下载：粘贴直链 → 直接进下载列表
    var urlGo = document.getElementById('dl-url-go');
    if (urlGo) urlGo.addEventListener('click', downloadFromUrl);
    var urlInput = document.getElementById('dl-url');
    if (urlInput) {
      urlInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          downloadFromUrl();
        }
      });
    }
    if (getPlug() && getPlug().listDownloads) startPolling();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
