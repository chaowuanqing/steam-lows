/* 消息通知：帖子回复/好友消息/审核结果与待办；轮询 + 应用内提醒 + 网页通知 + 安卓后台服务设置 */
(function () {
  'use strict';
  var API = 'https://suizhi-relay.pages.dev';
  try {
    var ov = localStorage.getItem('steam-lows.accountApi');
    if (ov) API = ov;
  } catch (e) {}
  API = String(API).replace(/\/+$/, '');
  var CFG_KEY = 'steam-lows.notify';
  var $ = function (s) { return document.querySelector(s); };
  var state = {
    cfg: { enabled: true, reply: true, friend: true, audit: true },
    items: [], unread: 0, lastId: 0, account: '',
    timer: null, toastTimer: null, busy: false,
  };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function getAcc() {
    try { var o = JSON.parse(localStorage.getItem('steam-lows.account') || 'null'); return o && o.token ? o : null; } catch (e) { return null; }
  }
  function getPlugin() {
    try {
      if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo) return window.Capacitor.Plugins.ScreenLingo;
    } catch (e) {}
    return null;
  }
  function loadCfg() {
    try {
      var o = JSON.parse(localStorage.getItem(CFG_KEY) || '{}') || {};
      return {
        enabled: o.enabled !== false,
        reply: o.reply !== false,
        friend: o.friend !== false,
        audit: o.audit !== false,
      };
    } catch (e) { return { enabled: true, reply: true, friend: true, audit: true }; }
  }
  function saveCfg() {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(state.cfg)); } catch (e) {}
  }
  function lastKey() { return 'steam-lows.notifyLastId:' + state.account; }
  function setMsg(text, warn) {
    var el = $('#notify-msg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'hint' + (warn ? ' warn' : '');
  }
  function timeAgo(ts) {
    if (!ts) return '';
    var d = Date.now() - ts;
    if (d < 60000) return '刚刚';
    if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前';
    if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前';
    if (d < 30 * 86400000) return Math.floor(d / 86400000) + ' 天前';
    var x = new Date(ts);
    return (x.getMonth() + 1) + '-' + x.getDate();
  }
  function catOf(type) {
    if (type === 'reply') return 'reply';
    if (type === 'friend_msg' || type === 'friend_req') return 'friend';
    if (type === 'audit' || type === 'review') return 'audit';
    return 'audit';
  }
  function allowed(type) {
    if (!state.cfg.enabled) return false;
    return !!state.cfg[catOf(type)];
  }
  async function api(path, method, body) {
    var acc = getAcc();
    var headers = { 'Content-Type': 'application/json' };
    if (acc && acc.token) headers.Authorization = 'Bearer ' + acc.token;
    var r = await fetch(API + path, { method: method || 'GET', headers: headers, body: body ? JSON.stringify(body) : undefined });
    var t = await r.text(); var d = null;
    try { d = JSON.parse(t); } catch (e) {}
    if (!d) throw new Error('服务返回不对（HTTP ' + r.status + '）');
    if (!r.ok || d.error) throw new Error(d.error || ('HTTP ' + r.status));
    return d;
  }
  function syncAccount() {
    var acc = getAcc();
    var id = acc && acc.user && acc.user.account ? String(acc.user.account) : '';
    if (id !== state.account) {
      state.account = id;
      state.lastId = Number(localStorage.getItem('steam-lows.notifyLastId:' + id) || 0) || 0;
      state.items = [];
      state.unread = 0;
    }
  }
  function saveLastId() {
    try { localStorage.setItem(lastKey(), String(state.lastId)); } catch (e) {}
  }
  function syncNative() {
    var p = getPlugin();
    if (!p || !p.setNotifySettings) return;
    var acc = getAcc();
    try {
      p.setNotifySettings({
        token: acc && acc.token ? acc.token : '',
        enabled: !!state.cfg.enabled && !!acc,
        reply: !!state.cfg.reply,
        friend: !!state.cfg.friend,
        audit: !!state.cfg.audit,
        base: API,
      }).catch(function () {});
    } catch (e) {}
  }
  function setMeBadge(n) {
    var btn = document.querySelector('.mode-btn[data-mode="me"]');
    if (!btn) return;
    var b = btn.querySelector('.nav-badge');
    if (n > 0) {
      if (!b) { b = document.createElement('span'); b.className = 'nav-badge'; btn.appendChild(b); }
      b.textContent = n > 99 ? '99+' : String(n);
    } else if (b) b.remove();
  }
  function renderConfigUi() {
    var map = { '#notify-enabled': 'enabled', '#notify-reply': 'reply', '#notify-friend': 'friend', '#notify-audit': 'audit' };
    Object.keys(map).forEach(function (sel) {
      var el = $(sel);
      if (el) el.checked = !!state.cfg[map[sel]];
    });
  }
  function renderBadge() {
    var b = $('#notify-badge');
    if (b) b.textContent = state.unread > 0 ? '· ' + state.unread + ' 条未读' : '';
    setMeBadge(state.unread);
  }
  function renderList() {
    var box = $('#notify-list');
    if (!box) return;
    if (!getAcc()) { box.innerHTML = '<p class="hint">登录后就能收到通知。</p>'; renderBadge(); return; }
    if (!state.items.length) { box.innerHTML = '<p class="hint">暂无通知</p>'; renderBadge(); return; }
    var arr = state.items.slice().sort(function (a, b) { return b.id - a.id; }).slice(0, 30);
    box.innerHTML = arr.map(function (it) {
      return '<button class="notify-item' + (it.read ? '' : ' unread') + '" type="button" data-notify-id="' + it.id + '" data-notify-link="' + esc(it.link || '') + '">' +
        '<span class="notify-dot"></span><span class="notify-main"><b>' + esc(it.title || '通知') + '</b>' +
        '<span class="notify-body">' + esc(it.body || '') + '</span>' +
        '<span class="notify-time">' + esc(timeAgo(it.at)) + '</span></span></button>';
    }).join('');
    renderBadge();
  }
  function showToast(title, body, link) {
    var el = $('#notify-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'notify-toast';
      el.className = 'notify-toast';
      document.body.appendChild(el);
    }
    el.dataset.link = link || '';
    el.innerHTML = '<b>' + esc(title || '新通知') + '</b><span>' + esc(body || '') + '</span>';
    el.hidden = false;
    el.onclick = function () {
      el.hidden = true;
      navigate(link || '');
    };
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { el.hidden = true; }, 5000);
  }
  function alertItem(it) {
    if (!allowed(it.type)) return;
    showToast(it.title, it.body, it.link);
    // 网页版：页面在后台时用系统通知（安卓 App 由原生后台服务负责）
    if (!getPlugin() && typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) {
      try {
        var n = new Notification(it.title || '穗织工坊', { body: it.body || '', tag: 'sz-' + it.id });
        n.onclick = function () { window.focus(); navigate(it.link || ''); n.close(); };
      } catch (e) {}
    }
  }
  function navigate(link) {
    link = String(link || '');
    if (link.indexOf('forum:') === 0) {
      var pid = Number(link.slice(6)) || 0;
      if (window.szForumOpenPost) window.szForumOpenPost(pid);
      else switchMode('forum');
      return;
    }
    if (link.indexOf('friends:') === 0) {
      var serial = Number(link.slice(8)) || 0;
      if (window.szForumOpenFriends) window.szForumOpenFriends(serial);
      else switchMode('forum');
      return;
    }
    if (link === 'admin') {
      if (window.szForumOpenAdmin) window.szForumOpenAdmin();
      else switchMode('forum');
      return;
    }
    switchMode('me');
    var card = link === 'me' ? $('#acc-card') : null;
    if (card && card.scrollIntoView) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  function switchMode(name) {
    var b = document.querySelector('.mode-btn[data-mode="' + name + '"]');
    if (b) b.click();
  }
  async function markRead(id) {
    if (!id) return;
    try { await api('/api/notifications/read', 'POST', { id: id }); } catch (e) {}
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === id && !state.items[i].read) { state.items[i].read = true; state.unread = Math.max(0, state.unread - 1); }
    }
    renderList();
  }
  async function markAllRead() {
    try { await api('/api/notifications/read', 'POST', { all: true }); } catch (e) { setMsg('操作失败：' + e.message, true); return; }
    state.items.forEach(function (x) { x.read = true; });
    state.unread = 0;
    renderList();
    setMsg('已全部标为已读');
  }
  async function poll(opts) {
    opts = opts || {};
    if (state.busy) return;
    syncAccount();
    syncNative();
    if (!getAcc()) { state.items = []; state.unread = 0; renderList(); return; }
    state.busy = true;
    try {
      var after = opts.list ? state.lastId : state.lastId;
      var d = await api('/api/notifications?after=' + after, 'GET');
      var items = d.items || [];
      state.unread = Number(d.unread || 0);
      var hadBaseline = state.lastId > 0;
      if (items.length) {
        var maxId = items[items.length - 1].id;
        if (!hadBaseline) {
          // 第一次拉：把旧的当基线，不弹一堆旧提醒
          state.lastId = maxId;
          saveLastId();
        } else {
          items.forEach(function (it) {
            if (it.id > state.lastId && it.at && Date.now() - it.at < 120000 && allowed(it.type)) alertItem(it);
          });
          if (maxId > state.lastId) { state.lastId = maxId; saveLastId(); }
        }
      }
      if (opts.list) state.items = items;
      else if (items.length) state.items = state.items.concat(items).slice(-50);
      else if (!state.items.length) {
        // 没有新通知但需要展示历史：列表请求时用 after=0 再拿一次
      }
      if (opts.list && !items.length) state.items = [];
      renderList();
    } catch (e) {
      if (/请先登录|HTTP 401|\b401\b/.test(e.message || '')) { state.items = []; state.unread = 0; renderList(); }
      else if (opts.list) setMsg('读取通知失败：' + e.message, true);
    } finally { state.busy = false; }
  }
  async function loadList() {
    syncAccount();
    if (!getAcc()) { renderList(); return; }
    try {
      var d = await api('/api/notifications?after=0', 'GET');
      var items = d.items || [];
      state.items = items;
      state.unread = Number(d.unread || 0);
      if (items.length) {
        var maxId = items[items.length - 1].id;
        if (maxId > state.lastId) { state.lastId = maxId; saveLastId(); }
      }
      renderList();
    } catch (e) {
      if (/请先登录|HTTP 401|\b401\b/.test(e.message || '')) { state.items = []; state.unread = 0; renderList(); }
      else setMsg('读取通知失败：' + e.message, true);
    }
  }
  function tick() {
    if (document.hidden) return;
    if (!state.cfg.enabled) return;
    poll({}).then(function () { if (!state.items.length) loadList(); });
  }
  function bind() {
    var card = $('#notify-card');
    if (!card) return;
    var map = { '#notify-enabled': 'enabled', '#notify-reply': 'reply', '#notify-friend': 'friend', '#notify-audit': 'audit' };
    Object.keys(map).forEach(function (sel) {
      var el = $(sel);
      if (!el) return;
      el.addEventListener('change', function () {
        var key = map[sel];
        state.cfg[key] = !!el.checked;
        saveCfg();
        renderConfigUi();
        syncNative();
        if (key === 'enabled' && el.checked) {
          if (!getPlugin() && typeof Notification !== 'undefined' && Notification.permission === 'default') {
            try { Notification.requestPermission(); } catch (e) {}
          }
          setMsg('通知已开启');
          poll({});
        } else {
          setMsg(key === 'enabled' ? '通知已关闭' : '已保存设置');
        }
      });
    });
    card.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('button') : null;
      if (!t) return;
      if (t.id === 'notify-all-read') { markAllRead(); return; }
      if (t.hasAttribute('data-notify-id')) {
        var id = Number(t.getAttribute('data-notify-id'));
        var link = t.getAttribute('data-notify-link') || '';
        markRead(id);
        navigate(link);
      }
    });
  }
  document.addEventListener('DOMContentLoaded', function () {
    state.cfg = loadCfg();
    renderConfigUi();
    bind();
    syncAccount();
    renderList();
    syncNative();
    loadList();
    state.timer = setInterval(tick, 20000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { renderConfigUi(); tick(); }
      else syncNative();
    });
  });
  window.addEventListener('pagehide', syncNative);
  window.szNotifyRefresh = function () { state.cfg = loadCfg(); renderConfigUi(); syncNative(); loadList(); };
})();
