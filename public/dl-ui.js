/* 穗织工坊 · 下载中心（App 内下载 / 进度 / 目录设置 / 返回键与滑动切换） */
(function () {
  'use strict';

  var LS_DIR_ASKED = 'steam-lows.dlAsked';
  var plugin = null;
  try {
    var C = window.Capacitor;
    plugin = C && C.Plugins && C.Plugins.ScreenLingo;
  } catch (e) {}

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
  function currentDir() {
    return new Promise(function (resolve) {
      if (!plugin || !plugin.getDownloadDir) return resolve('穗织工坊');
      plugin.getDownloadDir().then(function (r) { resolve((r && r.dir) || '穗织工坊'); }).catch(function () { resolve('穗织工坊'); });
    });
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
      var nd = await dialog({
        title: '下载到哪个文件夹',
        text: '输入「下载」下面的子目录名（例如 穗织工坊/Galgame）',
        input: true,
        inputValue: dir,
        placeholder: '穗织工坊',
        okText: '保存',
      });
      if (nd && plugin && plugin.setDownloadDir) {
        await plugin.setDownloadDir({ dir: nd }).catch(function () {});
      }
    }
    try { localStorage.setItem(LS_DIR_ASKED, '1'); } catch (e) {}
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

  function statusText(it) {
    if (it.status === 8) return '已完成';
    if (it.status === 16) return '失败';
    if (it.status === 4) return '已暂停';
    if (it.status === 2) return '等待中';
    if (it.total > 0) return Math.floor((it.bytes / it.total) * 100) + '%';
    return '下载中';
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
    if (!plugin || !plugin.listDownloads) return;
    try {
      var r = await plugin.listDownloads();
      renderBar((r && r.items) || []);
      var modal = document.getElementById('dl-modal-body');
      if (modal && !document.getElementById('dl-modal').hidden) renderList(modal, (r && r.items) || []);
    } catch (e) {}
  }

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
      var label = it.status === 8 ? '已完成' : it.status === 16 ? '失败' : it.status === 4 ? '已暂停' : (pct + '%');
      return '<div class="dl-row">' +
        '<div class="dl-row-top"><b>' + esc(it.title || '文件') + '</b><span>' + esc(label) + '</span></div>' +
        '<div class="dl-track"><i style="width:' + (it.status === 8 ? 100 : (pct || 3)) + '%"></i></div>' +
        '<div class="dl-row-sub">' + esc(fmtBytes(it.bytes)) + (it.total > 0 ? ' / ' + esc(fmtBytes(it.total)) : '') + '</div>' +
        '</div>';
    }).join('');
  }

  async function openCenter() {
    var m = document.getElementById('dl-modal');
    if (!m) return;
    m.hidden = false;
    var box = document.getElementById('dl-modal-body');
    if (box) box.innerHTML = '<p class="hint">读取中…</p>';
    var dir = await currentDir();
    var dirEl = document.getElementById('dl-modal-dir');
    if (dirEl) dirEl.textContent = '下载/' + dir + '/';
    refresh();
  }

  function closeCenter() {
    var m = document.getElementById('dl-modal');
    if (m) m.hidden = true;
  }

  // ---------- 对外：下载入口 ----------
  window.szDownload = async function (url, name) {
    if (!url) return;
    if (!plugin || !plugin.download) {
      window.open(url, '_blank');
      return { ok: true, fallback: true };
    }
    await ensureDirAsked();
    var r = await plugin.download({ url: url, name: name || '' });
    startPolling();
    refresh();
    return r;
  };

  window.szOpenDownloads = openCenter;

  // ---------- 返回键 + 滑动切换 ----------
  var stack = [];
  function pushView(name, onBack) {
    stack.push({ name: name, onBack: onBack });
    try { history.pushState({ szView: name }, ''); } catch (e) {}
  }
  function popView() {
    var v = stack.pop();
    if (v && v.onBack) {
      try { v.onBack(); } catch (e) {}
      return true;
    }
    return false;
  }
  window.szPushView = pushView;
  window.szPopView = popView;
  window.addEventListener('popstate', function () {
    if (!popView()) {
      // 没有可返回的视图：留在当前页
      try { history.pushState({ szRoot: 1 }, ''); } catch (e) {}
    }
  });
  try { history.pushState({ szRoot: 1 }, ''); } catch (e) {}

  // 左右滑动：左→右 返回上一界面；右→左 下一个界面
  var sx = 0, sy = 0, st = 0;
  document.addEventListener('touchstart', function (e) {
    if (!e.touches || e.touches.length !== 1) return;
    var t = e.touches[0];
    sx = t.clientX; sy = t.clientY; st = Date.now();
  }, { passive: true });
  document.addEventListener('touchend', function (e) {
    if (!e.changedTouches || !e.changedTouches.length) return;
    var t = e.changedTouches[0];
    var dx = t.clientX - sx;
    var dy = t.clientY - sy;
    if (Date.now() - st > 900) return;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
    if (dx > 0) {
      // 左 → 右：返回
      if (popView()) return;
      var m = document.getElementById('dl-modal');
      if (m && !m.hidden) { closeCenter(); return; }
    } else {
      // 右 → 左：下一个界面
      var btns = Array.prototype.slice.call(document.querySelectorAll('.mode-btn'));
      var cur = btns.findIndex(function (b) { return b.classList.contains('active'); });
      if (cur >= 0 && cur < btns.length - 1) btns[cur + 1].click();
    }
  }, { passive: true });

  // ---------- 启动 ----------
  function boot() {
    var btn = document.getElementById('dl-open');
    if (btn) btn.addEventListener('click', openCenter);
    var close = document.querySelector('[data-close-dl]');
    if (close) close.addEventListener('click', closeCenter);
    var setDir = document.getElementById('dl-set-dir');
    if (setDir) {
      setDir.addEventListener('click', async function () {
        var dir = await currentDir();
        var nd = await dialog({
          title: '更改下载位置',
          text: '输入「下载」下面的子目录名',
          input: true,
          inputValue: dir,
          okText: '保存',
        });
        if (nd && plugin && plugin.setDownloadDir) {
          await plugin.setDownloadDir({ dir: nd });
          var el = document.getElementById('dl-modal-dir');
          if (el) el.textContent = '下载/' + nd + '/';
        }
      });
    }
    if (plugin && plugin.listDownloads) startPolling();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
