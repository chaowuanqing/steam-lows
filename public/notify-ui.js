/* 消息通知设置 + 系统通知（像微信/QQ 一样，不在软件里显示通知列表）
 * 手机 App：交给原生 NotifyService 后台轮询弹系统通知；网页版：页面开着时用浏览器 Notification。 */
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
    lastId: 0, account: '', busy: false, timer: null,
  };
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
      return { enabled: o.enabled !== false, reply: o.reply !== false, friend: o.friend !== false, audit: o.audit !== false };
    } catch (e) { return { enabled: true, reply: true, friend: true, audit: true }; }
  }
  function saveCfg() { try { localStorage.setItem(CFG_KEY, JSON.stringify(state.cfg)); } catch (e) {} }
  function setMsg(text, warn) {
    var el = $('#notify-msg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'hint' + (warn ? ' warn' : '');
  }
  function catOf(type) {
    if (type === 'reply') return 'reply';
    if (type === 'friend_msg' || type === 'friend_req') return 'friend';
    return 'audit';
  }
  function allowed(type) { return !!state.cfg.enabled && !!state.cfg[catOf(type)]; }
  function syncAccount() {
    var acc = getAcc();
    var id = acc && acc.user && acc.user.account ? String(acc.user.account) : '';
    if (id !== state.account) {
      state.account = id;
      state.lastId = Number(localStorage.getItem('steam-lows.notifyLastId:' + id) || 0) || 0;
    }
  }
  function saveLastId() { try { localStorage.setItem('steam-lows.notifyLastId:' + state.account, String(state.lastId)); } catch (e) {} }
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
  function renderConfigUi() {
    var map = { '#notify-enabled': 'enabled', '#notify-reply': 'reply', '#notify-friend': 'friend', '#notify-audit': 'audit' };
    Object.keys(map).forEach(function (sel) {
      var el = $(sel);
      if (el) el.checked = !!state.cfg[map[sel]];
    });
  }
  function systemNotify(it) {
    if (getPlugin()) return; // App 由原生后台服务弹系统通知
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
      var n = new Notification(it.title || '穗织工坊', { body: it.body || '', tag: 'sz-' + it.id, icon: 'icons/icon-192.png' });
      n.onclick = function () { try { window.focus(); } catch (e) {} n.close(); };
    } catch (e) {}
  }
  async function api(path) {
    var acc = getAcc();
    var headers = {};
    if (acc && acc.token) headers.Authorization = 'Bearer ' + acc.token;
    var r = await fetch(API + path, { headers: headers });
    var t = await r.text(); var d = null;
    try { d = JSON.parse(t); } catch (e) {}
    if (!d || !r.ok || d.error) throw new Error((d && d.error) || ('HTTP ' + r.status));
    return d;
  }
  async function poll() {
    if (state.busy) return;
    syncAccount();
    if (!state.cfg.enabled || !getAcc()) return;
    if (getPlugin() && document.hidden) return; // App 后台交给原生服务
    state.busy = true;
    try {
      var d = await api('/api/notifications?after=' + state.lastId);
      var items = d.items || [];
      if (!items.length) return;
      var maxId = items[items.length - 1].id;
      if (state.lastId > 0) {
        items.forEach(function (it) {
          if (it.id > state.lastId && it.at && Date.now() - it.at < 120000 && allowed(it.type)) systemNotify(it);
        });
      }
      if (maxId > state.lastId) { state.lastId = maxId; saveLastId(); }
    } catch (e) {}
    finally { state.busy = false; }
  }
  function bind() {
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
          if (!getPlugin() && typeof Notification !== 'undefined') {
            if (Notification.permission === 'default') {
              try {
                Notification.requestPermission().then(function (p) {
                  setMsg(p === 'granted' ? '系统通知已开启' : '浏览器没有允许通知，请在浏览器设置里允许', p !== 'granted');
                });
              } catch (e) {}
            } else if (Notification.permission !== 'granted') {
              setMsg('浏览器通知被拒绝，请在浏览器/系统设置里允许通知', true);
            } else setMsg('系统通知已开启');
          } else {
            setMsg('系统通知已开启（需要允许手机通知权限；部分手机还需允许后台运行）');
          }
          poll();
        } else {
          setMsg(key === 'enabled' ? '通知已关闭' : '通知设置已保存');
        }
      });
    });
  }
  function switchMode(name) {
    var b = document.querySelector('.mode-btn[data-mode="' + name + '"]');
    if (b) b.click();
  }
  function navigate(link) {
    link = String(link || '');
    if (link.indexOf('forum:') === 0) {
      var pid = Number(link.slice(6)) || 0;
      if (window.szForumOpenPost) window.szForumOpenPost(pid); else switchMode('forum');
    } else if (link.indexOf('friends:') === 0) {
      var serial = Number(link.slice(8)) || 0;
      if (window.szForumOpenFriends) window.szForumOpenFriends(serial); else switchMode('forum');
    } else if (link.indexOf('group:') === 0) {
      var gid = Number(link.slice(6)) || 0;
      if (window.szForumOpenFriends) window.szForumOpenFriends(0); else switchMode('forum');
      setTimeout(function () { if (gid && window.szFriendsOpenGroup) window.szFriendsOpenGroup(gid); }, 550);
    } else if (link === 'admin') {
      if (window.szForumOpenAdmin) window.szForumOpenAdmin(); else switchMode('forum');
    } else {
      switchMode('me');
    }
  }
  function checkPendingLink() {
    var p = getPlugin();
    if (!p || !p.getPendingLink) return;
    try {
      p.getPendingLink().then(function (r) {
        var link = r && r.link ? String(r.link) : '';
        if (link) navigate(link);
      }).catch(function () {});
    } catch (e) {}
  }
  document.addEventListener('DOMContentLoaded', function () {
    state.cfg = loadCfg();
    renderConfigUi();
    bind();
    syncAccount();
    syncNative();
    setTimeout(poll, 2500);
    setTimeout(checkPendingLink, 600);
    state.timer = setInterval(function () {
      if (!getPlugin() || !document.hidden) poll();
    }, 30000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        state.cfg = loadCfg(); renderConfigUi(); syncNative(); poll();
        setTimeout(checkPendingLink, 300);
      }
    });
  });
  window.szNotifyRefresh = function () {
    state.cfg = loadCfg();
    renderConfigUi();
    syncAccount();
    syncNative();
    poll();
  };
})();
