/* 好友 + 私聊（「我的」页）：通过编号申请好友、同意/拒绝、好友列表、聊天轮询 */
(function () {
  'use strict';
  var API = 'https://suizhi-relay.pages.dev';
  try {
    var ov = localStorage.getItem('steam-lows.accountApi');
    if (ov) API = ov;
  } catch (e) {}
  API = String(API).replace(/\/+$/, '');
  var $ = function (s) { return document.querySelector(s); };
  var state = {
    friends: [], incoming: [], outgoing: [], unread: 0,
    tab: 'friends', chat: null, pollTimer: null, loading: false,
  };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function getAcc() {
    try { var o = JSON.parse(localStorage.getItem('steam-lows.account') || 'null'); return o && o.token ? o : null; } catch (e) { return null; }
  }
  function setMsg(text, warn) {
    var el = $('#fr-msg');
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
    return (x.getMonth() + 1) + '-' + x.getDate() + ' ' + String(x.getHours()).padStart(2, '0') + ':' + String(x.getMinutes()).padStart(2, '0');
  }
  async function api(path, method, body) {
    var acc = getAcc();
    var headers = { 'Content-Type': 'application/json' };
    if (acc && acc.token) headers.Authorization = 'Bearer ' + acc.token;
    var r;
    try {
      r = await fetch(API + path, { method: method || 'GET', headers: headers, body: body ? JSON.stringify(body) : undefined });
    } catch (e) { throw new Error('连不上账号服务（检查网络）'); }
    var t = await r.text(); var d = null;
    try { d = JSON.parse(t); } catch (e) {}
    if (!d) throw new Error('服务返回不对（HTTP ' + r.status + '）');
    if (!r.ok || d.error) throw new Error(d.error || ('HTTP ' + r.status));
    return d;
  }
  function displayName(u) { return (u && (u.name || ('用户 #' + u.serial))) || '?'; }
  function levelLabel(u) {
    if (!u) return '';
    return 'Lv.' + (u.level || 1) + ' ' + (u.levelName || '线头');
  }
  function avatarHTML(u) {
    if (u && u.avatar) return '<img src="' + esc(u.avatar) + '" alt="">';
    return '<span class="fr-ava">' + esc(String(displayName(u)).slice(0, 1).toUpperCase()) + '</span>';
  }
  function itemHTML(u, kind) {
    var acts = '';
    if (kind === 'friend') {
      acts = '<button class="btn primary" type="button" data-fr-open="' + u.serial + '">私聊</button>' +
        '<button class="btn ghost" type="button" data-fr-remove="' + u.serial + '">删除</button>';
    } else if (kind === 'incoming') {
      acts = '<button class="btn primary" type="button" data-fr-accept="' + u.requestId + '">同意</button>' +
        '<button class="btn ghost" type="button" data-fr-reject="' + u.requestId + '">拒绝</button>';
    } else if (kind === 'outgoing') {
      acts = '<button class="btn ghost" type="button" data-fr-remove="' + u.serial + '">取消申请</button>';
    }
    var sub = '编号 #' + u.serial + (kind === 'incoming' ? ' · ' + timeAgo(u.at) : kind === 'outgoing' ? ' · 等待对方同意' : '');
    return '<div class="fr-item">' + avatarHTML(u) +
      '<div class="fr-item-main"><div class="fr-item-name">' + esc(displayName(u)) +
      '<span class="fr-lv">' + esc(levelLabel(u)) + '</span></div>' +
      '<div class="fr-item-sub">' + esc(sub) + '</div></div>' + acts + '</div>';
  }
  function renderList() {
    var box = $('#fr-body');
    if (!box) return;
    if (!getAcc()) { box.innerHTML = '<p class="hint">请先在账号卡片登录，才能使用好友功能。</p>'; updateUnread(); return; }
    var h = '<div class="fr-tabs">' +
      '<button class="btn ' + (state.tab === 'friends' ? 'primary' : 'ghost') + '" type="button" data-fr-tab="friends">好友（' + state.friends.length + '）</button>' +
      '<button class="btn ' + (state.tab === 'incoming' ? 'primary' : 'ghost') + '" type="button" data-fr-tab="incoming">新申请（' + state.incoming.length + '）</button>' +
      '<button class="btn ' + (state.tab === 'outgoing' ? 'primary' : 'ghost') + '" type="button" data-fr-tab="outgoing">已发出（' + state.outgoing.length + '）</button>' +
      '</div>';
    if (state.tab === 'friends') {
      h += state.friends.length ? state.friends.map(function (u) { return itemHTML(u, 'friend'); }).join('') : '<p class="hint">还没有好友。在上面输入对方编号申请吧。</p>';
    } else if (state.tab === 'incoming') {
      h += state.incoming.length ? state.incoming.map(function (u) { return itemHTML(u, 'incoming'); }).join('') : '<p class="hint">没有新的好友申请。</p>';
    } else {
      h += state.outgoing.length ? state.outgoing.map(function (u) { return itemHTML(u, 'outgoing'); }).join('') : '<p class="hint">还没发出过好友申请。</p>';
    }
    box.innerHTML = h;
    updateUnread();
  }
  function updateUnread() {
    var el = $('#fr-unread');
    if (!el) return;
    var parts = [];
    if (state.incoming.length) parts.push('新申请 ' + state.incoming.length);
    if (state.unread) parts.push('未读消息 ' + state.unread);
    el.textContent = parts.length ? '· ' + parts.join(' · ') : '';
    var fb = $('#fr-forum-badge');
    var total = state.incoming.length + state.unread;
    if (fb) { fb.textContent = total > 0 ? String(total) : ''; fb.hidden = total <= 0; }
  }
  function messageHTML(m) {
    return '<div class="fr-msg-row' + (m.mine ? ' me' : '') + '"><div class="fr-bubble">' +
      esc(m.content).replace(/\n/g, '<br>') + '<div class="fr-msg-time">' + esc(timeAgo(m.at)) + '</div></div></div>';
  }
  function renderChat() {
    var box = $('#fr-body');
    if (!box || !state.chat) return;
    var c = state.chat;
    var h = '<div class="fr-chat">' +
      '<div class="fr-chat-head"><button class="btn ghost" type="button" data-fr-back="1">← 返回</button>' +
      avatarHTML(c) + '<b>' + esc(displayName(c)) + ' <span class="fr-lv">' + esc(levelLabel(c)) + '</span></b></div>' +
      '<div class="fr-chat-body" id="fr-chat-body">' + (c.messages.length ? c.messages.map(messageHTML).join('') : '<p class="hint">还没有消息，打个招呼吧～</p>') + '</div>' +
      '<div class="fr-chat-input"><textarea id="fr-chat-text" maxlength="1000" placeholder="输入消息…"></textarea>' +
      '<button class="btn primary" type="button" id="fr-chat-send">发送</button></div>' +
      '</div>';
    box.innerHTML = h;
    var body = $('#fr-chat-body');
    if (body) body.scrollTop = body.scrollHeight;
    updateUnread();
  }
  function stopPoll() {
    if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  }
  function startPoll() {
    stopPoll();
    state.pollTimer = setInterval(function () {
      if (document.hidden || !state.chat) return;
      pullMessages();
    }, 3500);
  }
  async function pullMessages() {
    var c = state.chat;
    if (!c) return;
    try {
      var d = await api('/api/friends/messages?with=' + c.serial + '&after=' + (c.after || 0), 'GET');
      if (!state.chat || state.chat.serial !== c.serial) return;
      var msgs = d.messages || [];
      if (!msgs.length) return;
      var body = $('#fr-chat-body');
      var nearBottom = body ? (body.scrollHeight - body.scrollTop - body.clientHeight < 80) : true;
      for (var i = 0; i < msgs.length; i++) { c.messages.push(msgs[i]); if (msgs[i].id > c.after) c.after = msgs[i].id; }
      if (body) {
        // 去掉“还没有消息”占位
        var ph = body.querySelector('p.hint'); if (ph) ph.remove();
        body.insertAdjacentHTML('beforeend', msgs.map(messageHTML).join(''));
        if (nearBottom) body.scrollTop = body.scrollHeight;
      }
    } catch (e) { /* 轮询失败静默，下次再试 */ }
  }
  async function reload() {
    if (!getAcc()) { renderList(); return; }
    try {
      var d = await api('/api/friends', 'GET');
      state.friends = d.friends || [];
      state.incoming = d.incoming || [];
      state.outgoing = d.outgoing || [];
      state.unread = Number(d.unread || 0);
      if (state.chat) {
        // 返回时保持好友列表刷新；聊天中只更新头部资料
        for (var i = 0; i < state.friends.length; i++) {
          if (state.friends[i].serial === state.chat.serial) { state.chat.avatar = state.friends[i].avatar; state.chat.level = state.friends[i].level; state.chat.levelName = state.friends[i].levelName; break; }
        }
        renderChat();
      } else {
        renderList();
      }
    } catch (e) {
      if (/请先登录|401/.test(e.message || '')) renderList();
      else setMsg('读取好友失败：' + e.message, true);
    }
  }
  async function openChat(serial) {
    var u = null;
    for (var i = 0; i < state.friends.length; i++) if (state.friends[i].serial === serial) { u = state.friends[i]; break; }
    if (!u) { await reload(); for (var j = 0; j < state.friends.length; j++) if (state.friends[j].serial === serial) { u = state.friends[j]; break; } }
    if (!u) { setMsg('好友不存在或已删除', true); renderList(); return; }
    state.chat = { serial: u.serial, name: u.name || '', avatar: u.avatar || '', level: u.level, levelName: u.levelName, messages: [], after: 0 };
    state.tab = 'friends';
    setMsg('');
    var box = $('#fr-body');
    if (box) box.innerHTML = '<p class="hint">读取聊天记录…</p>';
    try {
      var d = await api('/api/friends/messages?with=' + serial, 'GET');
      if (!state.chat || state.chat.serial !== serial) return;
      state.chat.messages = d.messages || [];
      state.chat.after = state.chat.messages.length ? state.chat.messages[state.chat.messages.length - 1].id : 0;
      if (d.friend) { state.chat.name = d.friend.name || ''; state.chat.avatar = d.friend.avatar || ''; state.chat.level = d.friend.level; state.chat.levelName = d.friend.levelName; }
      state.unread = Math.max(0, state.unread - 0);
      state.unread = 0;
      renderChat();
      startPoll();
    } catch (e) {
      setMsg('读取聊天失败：' + e.message, true);
      state.chat = null;
      renderList();
    }
  }
  async function sendMessage() {
    if (!state.chat) return;
    var ta = $('#fr-chat-text');
    var text = ta ? ta.value.trim() : '';
    if (!text) return;
    var btn = $('#fr-chat-send');
    if (btn) btn.disabled = true;
    try {
      var d = await api('/api/friends/message', 'POST', { serial: state.chat.serial, content: text });
      if (ta) ta.value = '';
      if (d.message) {
        state.chat.messages.push(d.message);
        if (d.message.id > state.chat.after) state.chat.after = d.message.id;
        var body = $('#fr-chat-body');
        if (body) {
          var ph = body.querySelector('p.hint'); if (ph) ph.remove();
          body.insertAdjacentHTML('beforeend', messageHTML(d.message));
          body.scrollTop = body.scrollHeight;
        }
      }
    } catch (e) { setMsg('发送失败：' + e.message, true); }
    finally { if (btn) btn.disabled = false; }
  }

  function bind() {
    var card = $('#friends-card');
    if (!card) return;
    card.addEventListener('click', async function (e) {
      var t = e.target.closest ? e.target.closest('button') : null;
      if (!t) return;
      if (t.id === 'fr-add-btn') {
        var inp = $('#fr-add-serial');
        var serial = Number((inp && inp.value || '').replace(/\D/g, ''));
        if (!serial) { setMsg('填对方编号（数字）', true); return; }
        t.disabled = true;
        try {
          var d = await api('/api/friends/request', 'POST', { serial: serial });
          setMsg(d.message || '已发送申请');
          if (inp) inp.value = '';
          await reload();
        } catch (ex) { setMsg(ex.message, true); }
        finally { t.disabled = false; }
        return;
      }
      if (t.hasAttribute('data-fr-tab')) {
        state.tab = t.getAttribute('data-fr-tab');
        renderList();
        return;
      }
      if (t.hasAttribute('data-fr-open')) { openChat(Number(t.getAttribute('data-fr-open'))); return; }
      if (t.hasAttribute('data-fr-accept')) {
        try { var d1 = await api('/api/friends/accept', 'POST', { id: Number(t.getAttribute('data-fr-accept')) }); setMsg(d1.message || '已同意'); await reload(); } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.hasAttribute('data-fr-reject')) {
        try { var d2 = await api('/api/friends/reject', 'POST', { id: Number(t.getAttribute('data-fr-reject')) }); setMsg(d2.message || '已拒绝'); await reload(); } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.hasAttribute('data-fr-remove')) {
        var s = Number(t.getAttribute('data-fr-remove'));
        var isFriend = state.friends.some(function (x) { return x.serial === s; });
        if (isFriend && !window.__frArm) {
          window.__frArm = s;
          setMsg('再点一次「删除」确认（会同时清掉聊天入口）', true);
          setTimeout(function () { window.__frArm = 0; }, 5000);
          return;
        }
        window.__frArm = 0;
        try { var d3 = await api('/api/friends/remove', 'POST', { serial: s }); setMsg(d3.message || '已处理'); await reload(); } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.hasAttribute('data-fr-back')) {
        state.chat = null; stopPoll(); setMsg(''); await reload(); return;
      }
      if (t.id === 'fr-chat-send') { sendMessage(); return; }
    });
    card.addEventListener('keydown', function (e) {
      if (e.target && e.target.id === 'fr-chat-text' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        sendMessage();
      }
    });
  }
  document.addEventListener('DOMContentLoaded', bind);
  window.szFriendsShow = function () {
    if (state.chat) { pullMessages(); return; }
    reload();
  };
  window.szFriendsOpenChat = async function (serial) {
    serial = Number(serial) || 0;
    if (!serial) return;
    if (!getAcc()) { renderList(); return; }
    state.tab = 'friends';
    await reload();
    if (state.friends.some(function (u) { return u.serial === serial; })) {
      openChat(serial);
    } else {
      state.chat = null;
      renderList();
      setMsg('你们还不是好友（或者好友已被删除）', true);
    }
  };
})();
