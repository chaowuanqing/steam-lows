/* Galgame 启动：内置 KiriKiri2（KR）游戏管理 */
(function () {
  'use strict';
  var loading = false;

  function getPlugin() {
    try {
      return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo;
    } catch (e) { return null; }
  }
  function byId(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function setStatus(text, warn) {
    var el = byId('kr-status');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'hint' + (warn ? ' warn' : '');
  }
  function render(data) {
    var box = byId('kr-list');
    if (!box) return;
    var games = (data && data.games) || [];
    if (!games.length) {
      box.innerHTML = '<div class="kr-empty"><b>还没有导入 KR 游戏</b><p>点上面「导入 KR 游戏文件夹」，选解压好的 KR 游戏目录（里面有 data.xp3 / *.xp3）。</p></div>';
      return;
    }
    box.innerHTML = games.map(function (g) {
      return '<div class="kr-item">' +
        '<div class="kr-item-main"><div class="kr-item-name"><b>' + esc(g.name || g.id) + '</b><span class="kr-tag">KR 内置</span></div>' +
        '<div class="kr-path">' + esc(g.path || '') + '</div></div>' +
        '<div class="kr-item-actions">' +
        '<button class="btn primary" type="button" data-kr-launch="' + esc(g.id) + '">启动</button>' +
        '<button class="btn ghost" type="button" data-kr-shortcut="' + esc(g.id) + '">快捷方式</button>' +
        '<button class="btn ghost" type="button" data-kr-del="' + esc(g.id) + '">删除</button>' +
        '</div></div>';
    }).join('');
  }
  async function refresh() {
    var box = byId('kr-list');
    var p = getPlugin();
    if (!p || !p.krList) {
      if (box) box.innerHTML = '<div class="kr-empty"><b>仅手机版支持启动</b><p>网页版没有内置 KR 引擎；请用安卓 App。</p></div>';
      setStatus('网页版不可用', true);
      return;
    }
    if (loading) return;
    loading = true;
    setStatus('读取中…');
    try {
      var d = await p.krList();
      render(d);
      setStatus(d && d.available ? '内置 KR 引擎已就绪' : '当前设备不支持内置 KR 引擎', !(d && d.available));
    } catch (e) {
      render({ games: [] });
      setStatus('读取失败：' + ((e && e.message) || e), true);
    } finally {
      loading = false;
    }
  }
  async function pick() {
    var p = getPlugin();
    if (!p || !p.pickKrGame) { setStatus('仅手机版支持导入', true); return; }
    var btn = byId('kr-pick-btn');
    if (btn && btn.disabled) return;
    if (btn) btn.disabled = true;
    setStatus('请在系统文件夹选择器里选 KR 游戏文件夹…');
    try {
      var g = await p.pickKrGame();
      setStatus('导入完成：' + ((g && g.name) || 'KR 游戏') + '，正在刷新…');
      await refresh();
    } catch (e) {
      setStatus('导入失败：' + ((e && e.message) || e), true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  async function pickArchive() {
    var p = getPlugin();
    if (!p || !p.pickKrArchive) { setStatus('仅手机版支持导入压缩包', true); return; }
    var btn = byId('kr-archive-btn');
    if (btn && btn.disabled) return;
    if (btn) btn.disabled = true;
    setStatus('请选择 galgame 压缩包（zip / rar / 7z）…');
    try {
      var g = await p.pickKrArchive();
      setStatus('安装完成：' + ((g && g.name) || 'KR 游戏') + '，正在刷新…');
      await refresh();
    } catch (e) {
      setStatus('安装失败：' + ((e && e.message) || e), true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  async function shortcut(id) {
    var p = getPlugin();
    if (!p || !p.krShortcut) { setStatus('仅手机版支持创建快捷方式', true); return; }
    setStatus('正在请求添加到桌面…');
    try {
      await p.krShortcut({ id: id });
      setStatus('已请求创建快捷方式，请在系统弹窗里点「添加」');
    } catch (e) {
      setStatus('创建快捷方式失败：' + ((e && e.message) || e), true);
    }
  }
  async function launch(id, btn) {
    var p = getPlugin();
    if (!p || !p.krLaunch) { setStatus('仅手机版支持启动', true); return; }
    if (btn) btn.disabled = true;
    setStatus('正在启动 KR 引擎…');
    try {
      await p.krLaunch({ id: id });
      setStatus('已启动，返回游戏后可以再点启动');
    } catch (e) {
      setStatus('启动失败：' + ((e && e.message) || e), true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  async function remove(id) {
    var p = getPlugin();
    if (!p || !p.krRemove) return;
    if (!window.confirm('删除这个导入的游戏副本？只会删穗织工坊里复制的副本，不会删你原来的文件夹。')) return;
    try {
      await p.krRemove({ id: id });
      setStatus('已删除');
      await refresh();
    } catch (e) {
      setStatus('删除失败：' + ((e && e.message) || e), true);
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    var p0 = getPlugin();
    if (p0 && p0.addListener) {
      try {
        p0.addListener('krImport', function (ev) {
          if (ev && ev.text) setStatus(ev.text);
        });
      } catch (e) {}
    }
    var archiveBtn = byId('kr-archive-btn');
    if (archiveBtn) archiveBtn.addEventListener('click', pickArchive);
    var pickBtn = byId('kr-pick-btn');
    if (pickBtn) pickBtn.addEventListener('click', pick);
    var refreshBtn = byId('kr-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', refresh);
    var box = byId('kr-list');
    if (box) {
      box.addEventListener('click', function (e) {
        var lb = e.target.closest ? e.target.closest('[data-kr-launch]') : null;
        if (lb) { launch(lb.getAttribute('data-kr-launch'), lb); return; }
        var sb = e.target.closest ? e.target.closest('[data-kr-shortcut]') : null;
        if (sb) { shortcut(sb.getAttribute('data-kr-shortcut')); return; }
        var db = e.target.closest ? e.target.closest('[data-kr-del]') : null;
        if (db) { remove(db.getAttribute('data-kr-del')); }
      });
    }
    refresh();
    document.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('.mode-btn[data-mode="launch"]')) setTimeout(refresh, 250);
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && window.__szMode === 'launch') refresh();
    });
    window.szKrRefresh = refresh;
  });
})();
