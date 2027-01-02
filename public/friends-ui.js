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
    friends: [], incoming: [], outgoing: [], unread: 0, groups: [], groupUnread: 0,
    tab: 'friends', chat: null, pollTimer: null, loading: false,
    stickers: [], stickersLoaded: false, stickersOpen: false,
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
  async function apiForm(path, fd) {
    var acc = getAcc();
    var headers = {};
    if (acc && acc.token) headers.Authorization = 'Bearer ' + acc.token;
    var r;
    try { r = await fetch(API + path, { method: 'POST', headers: headers, body: fd }); }
    catch (e) { throw new Error('连不上账号服务（检查网络）'); }
    var t = await r.text(); var d = null;
    try { d = JSON.parse(t); } catch (e) {}
    if (!d) throw new Error('服务返回不对（HTTP ' + r.status + '）');
    if (!r.ok || d.error) throw new Error(d.error || ('HTTP ' + r.status));
    return d;
  }
  function compressChatImage(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onerror = function () { reject(new Error('读取图片失败')); };
      fr.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('图片打不开')); };
        img.onload = function () {
          try {
            var max = 1600, w = img.width, h = img.height;
            if (w > max || h > max) { var s = Math.min(max / w, max / h); w = Math.round(w * s); h = Math.round(h * s); }
            var c = document.createElement('canvas'); c.width = w; c.height = h;
            c.getContext('2d').drawImage(img, 0, 0, w, h);
            c.toBlob(function (b) { resolve(b || file); }, 'image/jpeg', 0.84);
          } catch (e) { reject(e); }
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }
  function displayName(u) {
    if (!u) return '?';
    var nm = u.remark ? (u.remark + '（' + (u.name || ('#' + u.serial)) + '）') : (u.name || ('用户 #' + u.serial));
    var ex = [];
    if (u.serial) ex.push('#' + u.serial);
    if (u.level) ex.push('Lv.' + u.level);
    return nm + (ex.length ? ' · ' + ex.join(' ') : '');
  }
  function levelLabel(u) {
    if (!u) return '';
    return 'Lv.' + (u.level || 1) + ' ' + (u.levelName || '线头');
  }
  function avatarHTML(u) {
    var inner = (u && u.avatar)
      ? '<img src="' + esc(u.avatar) + '" alt="">'
      : '<span class="fr-ava">' + esc(String((u && u.name) || displayName(u)).slice(0, 1).toUpperCase()) + '</span>';
    return '<span class="user-avatar-link" data-user-profile="' + esc((u && u.serial) || '') + '">' + inner + '</span>';
  }
  function itemHTML(u, kind) {
    var acts = '';
    if (kind === 'friend') {
      acts = '<button class="btn primary" type="button" data-fr-open="' + u.serial + '">私聊</button>' +
        '<button class="btn ghost" type="button" data-fr-meta="' + u.serial + '">备注</button>' +
        '<button class="btn ghost" type="button" data-fr-remove="' + u.serial + '">删除</button>';
    } else if (kind === 'incoming') {
      acts = '<button class="btn primary" type="button" data-fr-accept="' + u.requestId + '">同意</button>' +
        '<button class="btn ghost" type="button" data-fr-reject="' + u.requestId + '">拒绝</button>';
    } else if (kind === 'outgoing') {
      acts = '<button class="btn ghost" type="button" data-fr-remove="' + u.serial + '">取消申请</button>';
    }
    var sub = '编号 #' + u.serial + (kind === 'friend' && u.grp ? ' · 分组：' + u.grp : '') + (kind === 'friend' && u.blocked ? ' · 已拉黑' : '') + (kind === 'incoming' ? ' · ' + timeAgo(u.at) : kind === 'outgoing' ? ' · 等待对方同意' : '');
    var un = kind === 'friend' ? Number(u.unread || 0) : 0;
    var av = '<span class="fr-item-ava">' + avatarHTML(u) +
      (un > 0 ? '<i class="fr-unread-dot">' + (un > 99 ? '99+' : un) + '</i>' : '') + '</span>';
    return '<div class="fr-item">' + av +
      '<div class="fr-item-main"><div class="fr-item-name">' + esc(displayName(u)) +
      '<span class="fr-lv">' + esc(levelLabel(u)) + '</span></div>' +
      '<div class="fr-item-sub">' + esc(sub) + '</div></div>' + acts + '</div>';
  }
  var GPREF_KEY = 'sz_group_prefs_v1';
  var gPrefs = {};
  try { gPrefs = JSON.parse(localStorage.getItem(GPREF_KEY) || '{}') || {}; } catch (e) { gPrefs = {}; }
  function gPref(gid) { return gPrefs[String(gid)] || {}; }
  function gPrefSet(gid, k, v) {
    var o = gPrefs[String(gid)] || (gPrefs[String(gid)] = {});
    if (v) o[k] = 1; else delete o[k];
    try { localStorage.setItem(GPREF_KEY, JSON.stringify(gPrefs)); } catch (e) {}
  }
  function groupAvaHTML(c) {
    if (c && c.hasAvatar) return '<img class="fr-group-ava-img" src="' + esc(API + '/api/groups/avatar?id=' + c.id + '&v=' + encodeURIComponent(c.avatarV || '')) + '" alt="">';
    return '<span class="fr-group-ava">群</span>';
  }
  function groupItemHTML(g) {
    var pf = gPref(g.id);
    var un = Number(g.unread || 0);
    return '<div class="fr-item fr-item-group">' +
      '<span class="fr-item-ava">' + groupAvaHTML(g) + (un > 0 ? '<i class="fr-unread-dot">' + (un > 99 ? '99+' : un) + '</i>' : '') + '</span>' +
      '<div class="fr-item-main"><div class="fr-item-name">' + (pf.pin ? '📌 ' : '') + esc(g.name || '群聊') + (g.owner ? '<span class="fr-lv">群主</span>' : '') + (pf.mute ? '<span class="fr-lv">免打扰</span>' : '') + '</div>' +
      '<div class="fr-item-sub">' + Number(g.memberCount || 0) + ' 人 · 群号 ' + esc(g.id) + (g.lastSummary ? ' · ' + esc(g.lastSummary) : '') + '</div></div>' +
      '<button class="btn ghost" type="button" data-fr-gpin="' + g.id + '">' + (pf.pin ? '取消置顶' : '置顶') + '</button>' +
      '<button class="btn ghost" type="button" data-fr-gmute="' + g.id + '">' + (pf.mute ? '取消免打扰' : '免打扰') + '</button>' +
      '<button class="btn primary" type="button" data-fr-gopen="' + g.id + '">打开</button>' +
      '<button class="btn ghost" type="button" data-fr-gleave="' + g.id + '">退出</button>' +
      '</div>';
  }
  function openGroupMembers() {
    var c = state.chat;
    if (!c || !c.group) return;
    var old = document.getElementById('fr-gmembers-mask'); if (old) old.remove();
    var canManage = c.owner || c.myRole === 'admin';
    var rows = (c.members || []).map(function (u) {
      var tags = (u.owner ? '群主' : (u.admin ? '管理员' : '')) + (Number(u.mutedUntil || 0) > Date.now() ? ' · 禁言中' : '');
      var acts = '';
      if (c.owner && !u.owner) acts += '<button class="btn ghost" type="button" data-gm-admin="' + u.serial + '" data-gm-on="' + (u.admin ? '0' : '1') + '">' + (u.admin ? '取消管理' : '设为管理') + '</button>';
      if (canManage && !u.owner) {
        acts += '<button class="btn ghost" type="button" data-gm-mute="' + u.serial + '">' + (Number(u.mutedUntil || 0) > Date.now() ? '解除禁言' : '禁言10分钟') + '</button>';
        acts += '<button class="btn ghost" type="button" data-gm-kick="' + u.serial + '">踢出</button>';
      }
      return '<div style="display:flex;gap:6px;align-items:center;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.08)">' +
        '<div style="flex:1;min-width:0"><b>' + esc(displayName(u)) + '</b> <span class="hint">#' + esc(u.serial) + (tags ? ' · ' + tags : '') + '</span></div>' + acts + '</div>';
    }).join('');
    var html = '<div id="fr-gmembers-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;max-height:80vh;overflow:auto;min-width:280px">' +
      '<b>群成员（' + (c.members || []).length + '）</b>' +
      (c.muting ? '' : '') + rows +
      '<div style="margin-top:10px"><button class="btn ghost" type="button" id="fr-gmembers-close">关闭</button></div>' +
      '</div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('fr-gmembers-close').addEventListener('click', function () { var m = document.getElementById('fr-gmembers-mask'); if (m) m.remove(); });
    var mk = document.getElementById('fr-gmembers-mask');
    if (mk) mk.addEventListener('click', async function (ev) {
      var b = ev.target.closest ? ev.target.closest('button') : null;
      if (!b) return;
      var ch = state.chat; if (!ch || !ch.group) return;
      var uid = Number(b.getAttribute('data-gm-kick') || b.getAttribute('data-gm-mute') || b.getAttribute('data-gm-admin') || 0);
      try {
        var mr;
        if (b.hasAttribute('data-gm-kick')) mr = await api('/api/groups/kick', 'POST', { groupId: ch.id, userId: uid });
        else if (b.hasAttribute('data-gm-mute')) {
          var tu = null; for (var mi = 0; mi < (ch.members || []).length; mi++) if (ch.members[mi].serial === uid) { tu = ch.members[mi]; break; }
          var mutedNow = tu && Number(tu.mutedUntil || 0) > Date.now();
          mr = await api('/api/groups/mute', 'POST', { groupId: ch.id, userId: uid, minutes: mutedNow ? 0 : 10 });
        } else mr = await api('/api/groups/admin', 'POST', { groupId: ch.id, userId: uid, admin: b.getAttribute('data-gm-on') === '1' });
        setMsg(mr.message || '已操作');
        var mk0 = document.getElementById('fr-gmembers-mask'); if (mk0) mk0.remove();
        await openGroup(ch.id);
        openGroupMembers();
      } catch (ex) { setMsg(ex.message, true); }
    });
  }
  function openFriendMeta(u) {
    var old = document.getElementById('fr-meta-mask'); if (old) old.remove();
    var html = '<div id="fr-meta-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;min-width:280px;max-width:92vw">' +
      '<b>好友备注 · ' + esc(u.name || ('#' + u.serial)) + '</b>' +
      '<div style="margin:8px 0"><label>备注 <input id="fr-meta-remark" maxlength="20" value="' + esc(u.remark || '') + '"></label></div>' +
      '<div style="margin:8px 0"><label>分组 <input id="fr-meta-grp" maxlength="20" value="' + esc(u.grp || '') + '"></label></div>' +
      '<div style="margin:8px 0"><label><input type="checkbox" id="fr-meta-block"' + (u.blocked ? ' checked' : '') + '> 拉黑（双方都不能再私聊）</label></div>' +
      '<div style="margin-top:12px;display:flex;gap:8px"><button class="btn primary" type="button" id="fr-meta-save">保存</button><button class="btn ghost" type="button" id="fr-meta-cancel">取消</button></div>' +
      '</div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('fr-meta-cancel').addEventListener('click', function () { var m = document.getElementById('fr-meta-mask'); if (m) m.remove(); });
    document.getElementById('fr-meta-save').addEventListener('click', async function () {
      try {
        var rm = document.getElementById('fr-meta-remark').value;
        var gr = document.getElementById('fr-meta-grp').value;
        var bl = document.getElementById('fr-meta-block').checked;
        var rr = await api('/api/friends/remark', 'POST', { serial: u.serial, remark: rm, grp: gr, blocked: bl });
        setMsg(rr.message || '已保存');
        var mm = document.getElementById('fr-meta-mask'); if (mm) mm.remove();
        await reload();
      } catch (ex) { setMsg(ex.message, true); }
    });
  }
  function openChatSearch() {
    var ch = state.chat; if (!ch || ch.group) return;
    var old = document.getElementById('fr-search-mask'); if (old) old.remove();
    var html = '<div id="fr-search-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;max-height:80vh;overflow:auto;min-width:300px">' +
      '<b>搜索聊天记录</b>' +
      '<div style="margin:8px 0;display:flex;gap:6px"><input id="fr-searchq" maxlength="60" placeholder="关键词"><button class="btn primary" type="button" id="fr-searchgo">搜索</button><button class="btn ghost" type="button" id="fr-searchclose">关闭</button></div>' +
      '<div id="fr-searchres" class="hint"></div>' +
      '</div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('fr-searchclose').addEventListener('click', function () { var m = document.getElementById('fr-search-mask'); if (m) m.remove(); });
    document.getElementById('fr-searchgo').addEventListener('click', async function () {
      var qv = document.getElementById('fr-searchq').value.trim();
      var rb = document.getElementById('fr-searchres');
      if (!qv) { rb.textContent = '输入关键词'; return; }
      rb.textContent = '搜索中…';
      try {
        var d = await api('/api/friends/messages?with=' + ch.serial + '&q=' + encodeURIComponent(qv), 'GET');
        var msgs = d.messages || [];
        rb.innerHTML = msgs.length ? msgs.map(function (m) {
          var who = m.mine ? '我' : (ch.name || '对方');
          return '<div style="padding:4px 0;border-bottom:1px solid rgba(255,255,255,.08)">' + esc(who) + '：' + (m.recalled ? '<i>消息已撤回</i>' : esc(m.content || '')) + ' <span class="hint">' + esc(timeAgo(m.at)) + '</span></div>';
        }).join('') : '没搜到包含「' + esc(qv) + '」的消息';
      } catch (ex) { rb.textContent = '搜索失败：' + ex.message; }
    });
  }
  function groupCreateHTML() {
    var opts = state.friends.map(function (u) {
      return '<label class="fr-gmember-opt"><input type="checkbox" data-fr-gmember="' + u.serial + '"> ' + esc(displayName(u)) + ' #' + u.serial + '</label>';
    }).join('');
    return '<div class="fr-group-new">' +
      '<b>新建群聊</b>' +
      '<div class="fr-group-new-row"><input id="fr-group-name" maxlength="30" placeholder="群名（1~30 字）"><button class="btn primary" type="button" id="fr-group-create">创建</button></div>' +
      (state.friends.length ? '<div class="fr-group-members">' + opts + '</div>' : '<p class="hint">先加好友，才能拉人进群。</p>') +
      '<div class="fr-group-new-row"><input id="fr-group-find" maxlength="40" placeholder="按群号 / 群名搜群"><button class="btn ghost" type="button" id="fr-group-find-btn">搜索群</button></div>' +
      '<div id="fr-group-find-result" class="hint"></div>' +
      '</div>';
  }
  function renderList() {
    var box = $('#fr-body');
    if (!box) return;
    if (!getAcc()) { box.innerHTML = '<p class="hint">请先在账号卡片登录，才能使用好友功能。</p>'; updateUnread(); return; }
    var fUn = Number(state.unread || 0), gUn = Number(state.groupUnread || 0);
    var fDot = fUn > 0 ? '<i class="fr-unread-dot fr-tab-dot">' + (fUn > 99 ? '99+' : fUn) + '</i>' : '';
    var gDot = gUn > 0 ? '<i class="fr-unread-dot fr-tab-dot">' + (gUn > 99 ? '99+' : gUn) + '</i>' : '';
    var h = '<div class="fr-tabs">' +
      '<button class="btn ' + (state.tab === 'friends' ? 'primary' : 'ghost') + '" type="button" data-fr-tab="friends">好友（' + state.friends.length + '）' + fDot + '</button>' +
      '<button class="btn ' + (state.tab === 'groups' ? 'primary' : 'ghost') + '" type="button" data-fr-tab="groups">群聊（' + state.groups.length + '）' + gDot + '</button>' +
      '<button class="btn ' + (state.tab === 'incoming' ? 'primary' : 'ghost') + '" type="button" data-fr-tab="incoming">新申请（' + state.incoming.length + '）</button>' +
      '<button class="btn ' + (state.tab === 'outgoing' ? 'primary' : 'ghost') + '" type="button" data-fr-tab="outgoing">已发出（' + state.outgoing.length + '）</button>' +
      '</div>';
    if (state.tab === 'friends') {
      h += state.friends.length ? state.friends.map(function (u) { return itemHTML(u, 'friend'); }).join('') : '<p class="hint">还没有好友。在上面输入对方编号申请吧。</p>';
    } else if (state.tab === 'groups') {
      var gs2 = state.groups.slice().sort(function (a, b) { return (gPref(b.id).pin ? 1 : 0) - (gPref(a.id).pin ? 1 : 0); });
      h += groupCreateHTML() + (gs2.length ? gs2.map(groupItemHTML).join('') : '<p class="hint">还没有群聊。起个群名、勾选好友就能建群。</p>');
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
    if (state.unread || state.groupUnread) parts.push('未读消息 ' + (state.unread + state.groupUnread));
    el.textContent = parts.length ? '· ' + parts.join(' · ') : '';
    var fb = $('#fr-forum-badge');
    var total = state.incoming.length + state.unread + state.groupUnread;
    if (fb) { fb.textContent = total > 0 ? String(total) : ''; fb.hidden = total <= 0; }
    // 底栏「论坛」红点：和版主待审数合并显示
    window.__szFriendBadge = total;
    if (window.szRefreshForumNavBadge) { try { window.szRefreshForumNavBadge(); } catch (e) {} }
  }
  function fmtSize(n) {
    n = Number(n || 0);
    if (n >= 1048576) return (n / 1048576).toFixed(1) + 'MB';
    if (n >= 1024) return Math.round(n / 1024) + 'KB';
    return n + 'B';
  }
  function msgMediaHTML(media) {
    if (!media || !media.length) return '';
    return '<div class="fr-msg-media">' + media.map(function (a) {
      if (a.type === 'video') {
        return '<video class="fr-media-video" controls playsinline webkit-playsinline preload="none" src="' + esc(a.url) + '"' +
          (a.poster ? ' poster="' + esc(a.poster) + '"' : '') + '></video>';
      }
      if (a.type === 'file') {
        return '<a class="fr-media-file" href="' + esc(a.url) + '" target="_blank" rel="noopener" data-fr-file="' + esc(a.url) + '" data-fr-fname="' + esc(a.name || '') + '">' +
          '<span class="fr-file-icon">📎</span><span class="fr-file-name">' + esc(a.name || '文件') + '</span>' +
          '<span class="fr-file-size">' + esc(fmtSize(a.size)) + '</span></a>';
      }
      var acts = '<div class="fr-media-acts">' +
        '<button type="button" data-fr-fav="' + esc(a.url) + '">☆ 收藏</button>' +
        '<button type="button" data-fr-dl="' + esc(a.url) + '" data-fr-fname="' + esc(a.name || '') + '">⬇ 保存</button></div>';
      if (a.type === 'sticker') {
        return '<div class="fr-media-cell fr-sticker-cell"><button class="fr-media-sticker" type="button" data-fr-img="' + esc(a.url) + '"><img src="' + esc(a.url) + '" alt="表情"></button>' + acts + '</div>';
      }
      // 聊天图片不懒加载：隐藏面板/滚动容器里懒加载常常一直不显示
      return '<div class="fr-media-cell"><button class="fr-media-img" type="button" data-fr-img="' + esc(a.url) + '"><img src="' + esc(a.url) + '" alt="图片"></button>' + acts + '</div>';
    }).join('') + '</div>';
  }
  function messageHTML(m) {
    var acc = getAcc();
    var myName = (acc && acc.user && acc.user.name) || '我';
    var myAv = acc && acc.user && acc.user.avatar;
    var otherName = state.chat && state.chat.group
      ? (m.sender ? displayName(m.sender) : '群友')
      : (state.chat ? displayName(state.chat) : '好友');
    var otherAv = state.chat && state.chat.group ? (m.sender && m.sender.avatar) : (state.chat && state.chat.avatar);
    var name = m.mine ? myName : otherName;
    var av = m.mine ? myAv : otherAv;
    var avHtml = av ? '<img src="' + esc(av) + '" alt="">' : '<span class="fr-ava">' + esc(String(name).slice(0, 1).toUpperCase()) + '</span>';
    var avSerial = m.mine ? (acc && acc.user && acc.user.serial) : ((m.sender && m.sender.serial) || (state.chat && state.chat.serial) || '');
    var atMe = false;
    try { if (!m.mine && m.content && (m.content.indexOf('@我') >= 0 || (myName && m.content.indexOf('@' + myName) >= 0))) atMe = true; } catch (e) {}
    var recalled = !!m.recalled;
    var quote = '';
    if (!recalled && m.replyToSnippet) {
      quote = '<div class="fr-msg-quote" style="opacity:.75;font-size:12px;border-left:2px solid #6cf;padding-left:6px;margin-bottom:4px">' +
        '引用 ' + esc(m.replyToName || '') + '：' + esc(m.replyToSnippet) + '</div>';
    }
    var body = recalled
      ? '<i>消息已撤回</i>'
      : (m.content ? esc(m.content).replace(/\n/g, '<br>') : '') + msgMediaHTML(m.media);
    var actions = '';
    if (!recalled && state.chat && !state.chat.group) {
      actions = '<span class="fr-msg-act">' +
        '<button type="button" class="fr-msg-btn" data-fr-quote="' + m.id + '" title="引用回复">引用</button>' +
        (m.mine ? '<button type="button" class="fr-msg-btn" data-fr-recall="' + m.id + '" title="撤回">撤回</button>' : '') +
        '</span>';
    }
    return '<div class="fr-msg-row' + (m.mine ? ' me' : '') + (atMe ? ' fr-msg-at' : '') + '"' + (m.id ? ' data-fr-mid="' + m.id + '"' : '') + '>' +
      '<span class="fr-msg-ava"><span class="user-avatar-link" data-user-profile="' + esc(avSerial) + '">' + avHtml + '</span></span>' +
      '<div class="fr-msg-col"><div class="fr-msg-name">' + esc(name) + '</div>' +
      '<div class="fr-bubble"' + (atMe ? ' style="box-shadow:0 0 0 2px #ffb347"' : '') + '>' + quote + body +
      '<div class="fr-msg-time">' + esc(timeAgo(m.at)) + '</div>' + actions + '</div></div></div>';
  }
  function renderPreview() {
    var box = $('#fr-chat-preview');
    if (!box) return;
    var files = (state.chat && state.chat.files) || [];
    if (!files.length) { box.innerHTML = ''; return; }
    box.innerHTML = files.map(function (f, i) {
      var u = '';
      try { if (/^image\//.test(f.type || '')) u = URL.createObjectURL(f); } catch (e) {}
      return '<div class="forum-preview-item">' +
        (u ? '<img src="' + u + '" alt="">' : '<span class="fr-file-icon">' + (/^video\//.test(f.type || '') ? '🎬' : '📎') + '</span>') +
        '<button type="button" data-fr-rmfile="' + i + '">×</button><span>' + esc(f.name) + '</span></div>';
    }).join('');
  }
  function renderStickers() {
    var box = $('#fr-sticker-panel');
    if (!box) return;
    if (!state.stickers.length) {
      box.innerHTML = '<p class="hint">还没有收藏表情。在聊天图片上点「☆ 收藏」就会出现在这里。</p>';
      return;
    }
    box.innerHTML = '<div class="fr-sticker-grid">' + state.stickers.map(function (s) {
      return '<div class="fr-sticker-cell"><button class="fr-sticker-item" type="button" data-fr-sticker="' + esc(s.url) + '"><img src="' + esc(s.url) + '" alt="表情"></button>' +
        '<button class="fr-sticker-del" type="button" data-fr-unfav="' + esc(s.url) + '" aria-label="取消收藏">×</button></div>';
    }).join('') + '</div>';
  }
  async function loadStickers(force) {
    if (state.stickersLoaded && !force) { renderStickers(); return; }
    try {
      var d = await api('/api/friends/stickers', 'GET');
      state.stickers = d.items || [];
      state.stickersLoaded = true;
      renderStickers();
    } catch (e) { setMsg('读取表情失败：' + e.message, true); }
  }
  function downloadImage(url, name) {
    if (!url) return;
    var p = null;
    try { p = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo; } catch (e) {}
    if (p && p.saveImageUrl) {
      setMsg('保存图片到相册中…');
      try {
        p.saveImageUrl({ url: url, name: name || ('穗织工坊_' + Date.now() + '.jpg') }).then(function (r) {
          setMsg('已保存到相册：' + ((r && r.path) || '图片'));
        }).catch(function (e) { setMsg('保存失败：' + ((e && e.message) || e), true); });
      } catch (e) { setMsg('保存失败：' + e.message, true); }
      return;
    }
    var a = document.createElement('a');
    a.href = url; a.download = name || 'image.jpg'; a.target = '_blank'; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    setMsg('已打开图片，长按保存到相册');
  }
  function renderChat() {
    var box = $('#fr-body');
    if (!box || !state.chat) return;
    var c = state.chat;
    if (!c.files) c.files = [];
    var chatTitle = c.group
      ? ('<div class="fr-chat-title"><b>' + esc(c.name || '群聊') + '</b> <span class="fr-lv">群聊 · ' + Number((c.members || []).length || 1) + ' 人</span></div>')
      : ('<div class="fr-chat-title"><b>' + esc(displayName(c)) + '</b> <span class="fr-lv">' + esc(levelLabel(c)) + '</span></div>');
    var noticeBar = '';
    if (c.group) {
      noticeBar = '<div class="fr-group-notice" style="padding:4px 8px;font-size:13px">' +
        (c.notice ? '<b>群公告：</b>' + esc(c.notice) : '<span class="hint">还没有群公告</span>') +
        ((c.owner || c.myRole === 'admin') ? ' <button class="btn ghost" type="button" data-fr-gnotice="1">' + (c.notice ? '改公告' : '写公告') + '</button>' : '') +
        (c.owner ? ' <button class="btn ghost" type="button" data-fr-gopenjoin="' + (c.openJoin ? '0' : '1') + '">' + (c.openJoin ? '关闭群号加入' : '允许群号加入') + '</button>' : '') +
      (c.owner ? ' <label class="btn ghost" style="display:inline-flex;align-items:center;font-size:12px;padding:4px 10px">换群头像<input type="file" id="fr-group-avatar-file" accept="image/*" hidden></label>' : '') +
        ' <button class="btn ghost" type="button" data-fr-gmembers="1">成员 ' + (c.members || []).length + '</button>' +
        '</div>';
    }
    var inviteHTML = '';
    if (c.group) {
      var outside = state.friends.filter(function (u) { return !(c.members || []).some(function (m) { return m.serial === u.serial; }); });
      inviteHTML = '<div class="fr-group-invite-row">' +
        (outside.length
          ? '<select id="fr-group-invite">' + outside.map(function (u) { return '<option value="' + u.serial + '">' + esc(displayName(u)) + ' #' + u.serial + '</option>'; }).join('') + '</select>' +
            '<button class="btn ghost" type="button" id="fr-group-invite-btn">邀请进群</button>'
          : '<span class="hint">好友都已在群里</span>') +
        '</div>';
    }
    var h = '<div class="fr-chat">' +
      '<div class="fr-chat-head"><span class="fr-chat-ava">' + (c.group ? groupAvaHTML(c) : avatarHTML(c)) + '</span>' +
      chatTitle +
      (!c.group ? '<button class="btn ghost" type="button" id="fr-chat-search-btn">搜记录</button>' : '') +
      '<button class="btn ghost" type="button" data-fr-back="1">← 返回</button></div>' + inviteHTML + noticeBar +
      '<div class="fr-chat-body" id="fr-chat-body">' + (c.messages.length ? c.messages.map(messageHTML).join('') : '<p class="hint">还没有消息，打个招呼吧～</p>') + '</div>' +
      '<div class="fr-chat-tools">' +
      '<label class="fr-pick-btn"><input type="file" id="fr-chat-img" accept="image/*" multiple>🖼 图片</label>' +
      '<label class="fr-pick-btn"><input type="file" id="fr-chat-vid" accept="video/*">🎬 视频</label>' +
      '<label class="fr-pick-btn"><input type="file" id="fr-chat-any" multiple>📎 文件</label>' +
      '<button class="fr-pick-btn" type="button" id="fr-sticker-toggle">😊 表情</button>' +
      '</div>' +
      '<div id="fr-sticker-panel" class="fr-sticker-panel" hidden></div>' +
      '<div id="fr-chat-quote" class="hint" style="padding:2px 8px"' + (c.quote ? '' : ' hidden') + '>' + (c.quote ? ('引用 ' + esc(c.quote.name) + '：' + esc(c.quote.snippet) + ' <button class="btn ghost" type="button" id="fr-quote-cancel">取消</button>') : '') + '</div>' +
      '<div id="fr-chat-preview" class="forum-preview"></div>' +
      '<div class="fr-chat-input"><textarea id="fr-chat-text" maxlength="1000" placeholder="输入消息…"></textarea>' +
      '<button class="btn primary" type="button" id="fr-chat-send">发送</button></div>' +
      '<p class="hint" id="fr-chat-status"></p>' +
      '</div>';
    box.innerHTML = h;
    var body = $('#fr-chat-body');
    if (body) body.scrollTop = body.scrollHeight;
    if (body && c.firstUnread) {
      var fu = body.querySelector('[data-fr-mid="' + c.firstUnread + '"]');
      if (fu && fu.scrollIntoView) { try { fu.scrollIntoView({ block: 'center' }); } catch (e) {} }
    }
    renderPreview();
    var sp = $('#fr-sticker-panel');
    if (sp && state.stickersOpen) { sp.hidden = false; renderStickers(); }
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
      var d = c.group
        ? await api('/api/groups/messages?groupId=' + c.id + '&after=' + (c.after || 0) + '&_=' + Date.now(), 'GET')
        : await api('/api/friends/messages?with=' + c.serial + '&after=' + (c.after || 0), 'GET');
      if (!state.chat || (c.group ? (state.chat.id !== c.id || !state.chat.group) : state.chat.serial !== c.serial)) return;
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
      refreshFriendSummary();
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
      try {
        var gd = await api('/api/groups?_=' + Date.now(), 'GET');
        state.groups = gd.groups || [];
        state.groupUnread = Number(gd.unread || 0);
      } catch (ge) {}
      if (state.chat) {
        // 返回时保持好友列表刷新；聊天中只更新头部资料
        if (!state.chat.group) {
          for (var i = 0; i < state.friends.length; i++) {
            if (state.friends[i].serial === state.chat.serial) { state.chat.avatar = state.friends[i].avatar; state.chat.level = state.friends[i].level; state.chat.levelName = state.friends[i].levelName; break; }
          }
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
  async function searchFriend() {
    var inp = $('#fr-add-serial');
    var serial = Number((inp && inp.value || '').replace(/\D/g, ''));
    var out = $('#fr-search-result');
    if (!serial) { setMsg('填对方编号（数字）', true); return; }
    if (out) out.innerHTML = '<p class="hint">搜索中…</p>';
    try {
      var d = await api('/api/friends/search?serial=' + serial + '&_=' + Date.now(), 'GET');
      var u = d.user;
      if (!u) throw new Error('没有这个用户');
      var act = '';
      if (d.status === 'friend') act = '<button class="btn ghost" type="button" data-fr-open="' + u.serial + '">已是好友 · 私聊</button>';
      else if (d.status === 'outgoing') act = '<span class="hint">已申请，等待对方同意</span>';
      else if (d.status === 'incoming') act = '<button class="btn primary" type="button" data-fr-incoming="' + u.serial + '">对方已申请 · 同意</button>';
      else act = '<button class="btn primary" type="button" data-fr-adduser="' + u.serial + '">加好友</button>';
      if (out) out.innerHTML = '<div class="fr-item fr-search-item">' +
        '<span class="fr-item-ava">' + avatarHTML(u) + '</span>' +
        '<div class="fr-item-main"><div class="fr-item-name">' + esc(displayName(u)) + '<span class="fr-lv">' + esc(levelLabel(u)) + '</span></div>' +
        '<div class="fr-item-sub">编号 #' + esc(u.serial) + '</div></div>' + act + '</div>';
      setMsg('');
    } catch (e) {
      if (out) out.innerHTML = '';
      setMsg(e.message || '没有这个用户', true);
    }
  }
  async function openChat(serial) {
    var u = null;
    for (var i = 0; i < state.friends.length; i++) if (state.friends[i].serial === serial) { u = state.friends[i]; break; }
    if (!u) { await reload(); for (var j = 0; j < state.friends.length; j++) if (state.friends[j].serial === serial) { u = state.friends[j]; break; } }
    if (!u) { setMsg('好友不存在或已删除', true); renderList(); return; }
    state.chat = { serial: u.serial, name: u.name || '', avatar: u.avatar || '', level: u.level, levelName: u.levelName, messages: [], after: 0, files: [], quote: null, firstUnread: 0 };
    state.stickersOpen = false;
    state.tab = 'friends';
    setMsg('');
    var box = $('#fr-body');
    if (box) box.innerHTML = '<p class="hint">读取聊天记录…</p>';
    try {
      var d = await api('/api/friends/messages?with=' + serial, 'GET');
      if (!state.chat || state.chat.serial !== serial) return;
      state.chat.messages = d.messages || [];
      state.chat.firstUnread = d.firstUnread || 0;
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
  async function openGroup(groupId) {
    groupId = Number(groupId) || 0;
    if (!groupId) return;
    state.chat = { group: true, id: groupId, name: '', members: [], messages: [], after: 0, files: [], firstUnread: 0, quote: null };
    state.stickersOpen = false;
    setMsg('');
    var box = $('#fr-body');
    if (box) box.innerHTML = '<p class="hint">读取群聊记录…</p>';
    try {
      var d = await api('/api/groups/messages?groupId=' + groupId + '&_=' + Date.now(), 'GET');
      if (!state.chat || !state.chat.group || state.chat.id !== groupId) return;
      state.chat.name = (d.group && d.group.name) || '群聊';
      state.chat.hasAvatar = !!(d.group && d.group.hasAvatar);
      state.chat.avatarV = (d.group && d.group.avatarV) || '';
      state.chat.firstUnread = d.firstUnread || 0;
      state.chat.owner = !!(d.group && d.group.owner);
      state.chat.notice = (d.group && d.group.notice) || '';
      state.chat.openJoin = !!(d.group && d.group.openJoin);
      state.chat.myRole = (d.group && d.group.myRole) || 'member';
      state.chat.mutedUntil = (d.group && d.group.mutedUntil) || 0;
      state.chat.members = d.members || [];
      state.chat.messages = d.messages || [];
      state.chat.after = state.chat.messages.length ? state.chat.messages[state.chat.messages.length - 1].id : 0;
      renderChat();
      startPoll();
    } catch (e) {
      setMsg('读取群聊失败：' + e.message, true);
      state.chat = null;
      renderList();
    }
  }
  async function uploadGroupAvatar(file) {
    if (!file || !state.chat || !state.chat.group) return;
    try {
      setMsg('正在处理群头像…');
      var blob = await new Promise(function (resolve, reject) {
        var fr = new FileReader();
        fr.onerror = function () { reject(new Error('读取图片失败')); };
        fr.onload = function () {
          var img = new Image();
          img.onerror = function () { reject(new Error('图片打不开')); };
          img.onload = function () {
            try {
              var size = 200, w = img.width, h = img.height;
              var s = Math.min(size / w, size / h);
              w = Math.max(1, Math.round(w * s)); h = Math.max(1, Math.round(h * s));
              var c = document.createElement('canvas'); c.width = w; c.height = h;
              c.getContext('2d').drawImage(img, 0, 0, w, h);
              c.toBlob(function (b) { resolve(b); }, 'image/jpeg', 0.82);
            } catch (e) { reject(e); }
          };
          img.src = fr.result;
        };
        fr.readAsDataURL(file);
      });
      if (!blob) throw new Error('处理图片失败');
      var dataUrl = await new Promise(function (resolve, reject) {
        var fr2 = new FileReader();
        fr2.onerror = function () { reject(new Error('读取图片失败')); };
        fr2.onload = function () { resolve(fr2.result); };
        fr2.readAsDataURL(blob);
      });
      if (String(dataUrl).length > 600000) throw new Error('图片太大了，换一张小一点的');
      await api('/api/groups/avatar', 'POST', { groupId: state.chat.id, data: dataUrl });
      state.chat.hasAvatar = true;
      state.chat.avatarV = String(Date.now());
      setMsg('群头像已更新');
      renderChat();
    } catch (e) { setMsg('换群头像失败：' + ((e && e.message) || e), true); }
  }
  async function sendMessage() {
    if (!state.chat) return;
    var ta = $('#fr-chat-text');
    var text = ta ? ta.value.trim() : '';
    var files = state.chat.files || [];
    if (!text && !files.length) return;
    var btn = $('#fr-chat-send');
    var st = $('#fr-chat-status');
    if (btn) btn.disabled = true;
    try {
      var media = [];
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
        if (st) st.textContent = '上传 ' + (i + 1) + '/' + files.length + '：' + f.name;
        var up = f;
        if (/^image\//.test(f.type || '') && f.type !== 'image/gif') {
          try { up = await compressChatImage(f); } catch (e) { up = f; }
        }
        var isImg = /^image\//.test(f.type || ''), isVid = /^video\//.test(f.type || '');
        var cap = isImg ? 5 : (isVid ? 15 : 20);
        if (up.size > cap * 1024 * 1024) throw new Error((isImg ? '图片不能超过 5MB' : (isVid ? '视频不能超过 15MB' : '文件不能超过 20MB')) + '：' + f.name);
        var fd = new FormData();
        fd.append('file', up, f.name);
        if (!state.chat.group) fd.append('serial', String(state.chat.serial));
        var ud = await apiForm('/api/friends/upload', fd);
        media.push({ url: ud.url, type: ud.type, mime: ud.mime, size: ud.size, name: ud.name || f.name });
      }
      if (st) st.textContent = '发送中…';
      var d = state.chat.group
        ? await api('/api/groups/message', 'POST', { groupId: state.chat.id, content: text, media: media })
        : await api('/api/friends/message', 'POST', { serial: state.chat.serial, content: text, media: media, replyToId: (state.chat.quote && state.chat.quote.id) || 0 });
      if (ta) ta.value = '';
      state.chat.files = [];
      state.chat.quote = null;
      renderPreview();
      var qbar = $('#fr-chat-quote'); if (qbar) { qbar.hidden = true; qbar.innerHTML = ''; }
      if (st) st.textContent = '';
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
    } catch (e) {
      if (st) { st.textContent = '发送失败：' + e.message; st.className = 'hint warn'; }
      setMsg('发送失败：' + e.message, true);
    }
    finally { if (btn) btn.disabled = false; }
  }

  async function sendSticker(url) {
    if (!state.chat || !url) return;
    try {
      var d = state.chat.group
        ? await api('/api/groups/message', 'POST', { groupId: state.chat.id, content: '', media: [{ url: url, type: 'sticker' }] })
        : await api('/api/friends/message', 'POST', { serial: state.chat.serial, content: '', media: [{ url: url, type: 'sticker' }] });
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
      setMsg('表情已发送');
    } catch (e) { setMsg('发送表情失败：' + e.message, true); }
  }
  function pickChatFiles(list, allowAny) {
    if (!state.chat) return;
    var files = state.chat.files || (state.chat.files = []);
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      if (files.length >= 9) { setMsg('一次最多发 9 个附件', true); break; }
      var type = f.type || '';
      if (!allowAny && !/^(image|video)\//.test(type)) { setMsg('这里只能选图片或视频，其他文件用「文件」按钮', true); continue; }
      if (/^image\//.test(type) && f.size > 20 * 1024 * 1024) { setMsg('图片太大：' + f.name, true); continue; }
      if (/^video\//.test(type) && f.size > 15 * 1024 * 1024) { setMsg('视频不能超过 15MB：' + f.name, true); continue; }
      if (!/^image\//.test(type) && !/^video\//.test(type) && f.size > 20 * 1024 * 1024) { setMsg('文件不能超过 20MB：' + f.name, true); continue; }
      if (/^video\//.test(type) && files.some(function (x) { return /^video\//.test(x.type || ''); })) { setMsg('一次最多发 1 个视频', true); continue; }
      files.push(f);
    }
    renderPreview();
  }
  function bind() {
    var card = $('#friends-card');
    if (!card) return;
    card.addEventListener('click', async function (e) {
      // 聊天里的图片/文件
      var imgBtn = e.target.closest ? e.target.closest('[data-fr-img]') : null;
      if (imgBtn) {
        var grid = imgBtn.closest('.fr-msg-media');
        var urls = [];
        if (grid) Array.prototype.forEach.call(grid.querySelectorAll('[data-fr-img]'), function (x) { urls.push(x.getAttribute('data-fr-img')); });
        var idx = urls.indexOf(imgBtn.getAttribute('data-fr-img'));
        if (window.szForumViewImage) window.szForumViewImage(urls, idx < 0 ? 0 : idx);
        return;
      }
      var fileLink = e.target.closest ? e.target.closest('[data-fr-file]') : null;
      if (fileLink) {
        var p = null;
        try { p = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo; } catch (er) {}
        if (p && p.openWeb) {
          e.preventDefault();
          try { p.openWeb({ url: fileLink.getAttribute('data-fr-file'), title: fileLink.getAttribute('data-fr-fname') || '文件' }); } catch (er) {}
        }
        return;
      }
      var favBtn = e.target.closest ? e.target.closest('[data-fr-fav]') : null;
      if (favBtn) {
        var favUrl = favBtn.getAttribute('data-fr-fav');
        try {
          var fd = await api('/api/friends/stickers', 'POST', { url: favUrl });
          setMsg(fd.message || '已收藏为表情');
          favBtn.textContent = '★ 已收藏';
          state.stickersLoaded = false;
          if (state.stickersOpen) loadStickers(true);
        } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      var dlBtn = e.target.closest ? e.target.closest('[data-fr-dl]') : null;
      if (dlBtn) {
        downloadImage(dlBtn.getAttribute('data-fr-dl'), dlBtn.getAttribute('data-fr-fname') || '');
        return;
      }
      var unfavBtn = e.target.closest ? e.target.closest('[data-fr-unfav]') : null;
      if (unfavBtn) {
        try {
          await api('/api/friends/stickers/remove', 'POST', { url: unfavBtn.getAttribute('data-fr-unfav') });
          state.stickers = state.stickers.filter(function (s) { return s.url !== unfavBtn.getAttribute('data-fr-unfav'); });
          renderStickers();
          setMsg('已取消收藏');
        } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      var stickerBtn = e.target.closest ? e.target.closest('[data-fr-sticker]') : null;
      if (stickerBtn) { sendSticker(stickerBtn.getAttribute('data-fr-sticker')); return; }
      var t = e.target.closest ? e.target.closest('button') : null;
      if (!t) return;
      if (t.id === 'fr-sticker-toggle') {
        state.stickersOpen = !state.stickersOpen;
        var sp = $('#fr-sticker-panel');
        if (sp) sp.hidden = !state.stickersOpen;
        if (state.stickersOpen) loadStickers(false);
        return;
      }
      if (t.hasAttribute('data-fr-rmfile')) {
        if (state.chat && state.chat.files) { state.chat.files.splice(Number(t.getAttribute('data-fr-rmfile')), 1); renderPreview(); }
        return;
      }
      if (t.id === 'fr-add-btn') { searchFriend(); return; }
      if (t.hasAttribute('data-fr-adduser')) {
        var addSerial = Number(t.getAttribute('data-fr-adduser'));
        t.disabled = true;
        try {
          var ad = await api('/api/friends/request', 'POST', { serial: addSerial });
          setMsg(ad.message || '好友申请已发送');
          var outEl = $('#fr-search-result');
          if (outEl) outEl.innerHTML = '';
          await reload();
        } catch (ex) { setMsg(ex.message, true); }
        finally { t.disabled = false; }
        return;
      }
      if (t.hasAttribute('data-fr-incoming')) {
        try {
          var ai = await api('/api/friends/accept', 'POST', { serial: Number(t.getAttribute('data-fr-incoming')) });
          setMsg(ai.message || '已同意');
          var outEl2 = $('#fr-search-result'); if (outEl2) outEl2.innerHTML = '';
          await reload();
        } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.hasAttribute('data-fr-tab')) {
        state.tab = t.getAttribute('data-fr-tab');
        renderList();
        return;
      }
      if (t.id === 'fr-group-create') {
        var gn = $('#fr-group-name');
        var name = gn ? String(gn.value || '').trim() : '';
        if (!name) { setMsg('先填群名', true); return; }
        var cbs = card.querySelectorAll('[data-fr-gmember]:checked');
        var members = [];
        for (var ci = 0; ci < cbs.length; ci++) members.push(Number(cbs[ci].getAttribute('data-fr-gmember')));
        t.disabled = true;
        try {
          var cg = await api('/api/groups/create', 'POST', { name: name, members: members });
          setMsg(cg.message || '群聊已创建');
          state.tab = 'groups';
          await reload();
        } catch (ex) { setMsg(ex.message, true); }
        finally { t.disabled = false; }
        return;
      }
      if (t.hasAttribute('data-fr-quote')) {
        if (!state.chat || state.chat.group) return;
        var qid = Number(t.getAttribute('data-fr-quote'));
        var qm = null; for (var qi = 0; qi < (state.chat.messages || []).length; qi++) if (state.chat.messages[qi].id === qid) { qm = state.chat.messages[qi]; break; }
        if (!qm) return;
        var qname = qm.mine ? ((getAcc() && getAcc().user && getAcc().user.name) || '我') : (state.chat.name || '对方');
        state.chat.quote = { id: qid, name: qname, snippet: String(qm.content || '').slice(0, 60) || '[附件]' };
        var qbar = $('#fr-chat-quote');
        if (qbar) { qbar.hidden = false; qbar.innerHTML = '引用 ' + esc(state.chat.quote.name) + '：' + esc(state.chat.quote.snippet) + ' <button class="btn ghost" type="button" id="fr-quote-cancel">取消</button>'; }
        return;
      }
      if (t.id === 'fr-quote-cancel') { if (state.chat) state.chat.quote = null; var qb2 = $('#fr-chat-quote'); if (qb2) { qb2.hidden = true; qb2.innerHTML = ''; } return; }
      if (t.hasAttribute('data-fr-recall')) {
        if (!state.chat || state.chat.group) return;
        var rid = Number(t.getAttribute('data-fr-recall'));
        try {
          await api('/api/friends/recall', 'POST', { id: rid });
          var rms = state.chat.messages || [];
          for (var ri = 0; ri < rms.length; ri++) if (rms[ri].id === rid) { rms[ri].recalled = true; rms[ri].content = ''; rms[ri].media = []; break; }
          renderChat();
        } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.id === 'fr-chat-search-btn') { openChatSearch(); return; }
      if (t.hasAttribute('data-fr-meta')) {
        var mserial = Number(t.getAttribute('data-fr-meta'));
        var mu = null; for (var fi = 0; fi < (state.friends || []).length; fi++) if (state.friends[fi].serial === mserial) { mu = state.friends[fi]; break; }
        if (mu) openFriendMeta(mu);
        return;
      }
      if (t.hasAttribute('data-fr-gpin')) { var gp = t.getAttribute('data-fr-gpin'); gPrefSet(gp, 'pin', !gPref(gp).pin); renderList(); return; }
      if (t.hasAttribute('data-fr-gmute')) { var gm = t.getAttribute('data-fr-gmute'); gPrefSet(gm, 'mute', !gPref(gm).mute); renderList(); return; }
      if (t.id === 'fr-group-find-btn') {
        var fq = ($('#fr-group-find') || {}).value || '';
        fq = String(fq).trim();
        var fr = $('#fr-group-find-result');
        if (!fq) { setMsg('输入群号或群名', true); return; }
        if (fr) fr.innerHTML = '搜索中…';
        try {
          var fd = await api('/api/groups/find?q=' + encodeURIComponent(fq), 'GET');
          var gl = fd.groups || [];
          if (fr) fr.innerHTML = gl.length ? ('<div class="gal-tags">' + gl.map(function (x) {
            return '<button class="gal-tag" type="button" data-fr-gjoin="' + x.id + '" title="' + (x.openJoin ? '可加入' : '未开群号加入') + '">#' + x.id + ' ' + esc(x.name) + '（' + x.memberCount + '人' + (x.openJoin ? '' : ' · 需群主开启') + '）' + (x.owner ? ' · 你创建的' : '') + '</button>';
          }).join(' ') + '</div>') : '没搜到群。';
        } catch (ex) { if (fr) fr.textContent = '搜索失败：' + ex.message; }
        return;
      }
      if (t.hasAttribute('data-fr-gjoin')) {
        try { var jr = await api('/api/groups/join', 'POST', { groupId: Number(t.getAttribute('data-fr-gjoin')) }); setMsg(jr.message || '已加入群聊'); await reload(); } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.hasAttribute('data-fr-gnotice')) {
        if (!state.chat || !state.chat.group) return;
        var nv = window.prompt('群公告（最多 300 字）', state.chat.notice || '');
        if (nv == null) return;
        try { var nr = await api('/api/groups/notice', 'POST', { groupId: state.chat.id, notice: nv }); setMsg(nr.message || '公告已更新'); await openGroup(state.chat.id); } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.hasAttribute('data-fr-gopenjoin')) {
        if (!state.chat || !state.chat.group) return;
        var op = t.getAttribute('data-fr-gopenjoin') === '1';
        try { var ojr = await api('/api/groups/openjoin', 'POST', { groupId: state.chat.id, open: op }); setMsg(ojr.message || '已设置'); await openGroup(state.chat.id); } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.hasAttribute('data-fr-gmembers')) { openGroupMembers(); return; }
      if (t.hasAttribute('data-gm-kick') || t.hasAttribute('data-gm-mute') || t.hasAttribute('data-gm-admin')) {
        if (!state.chat || !state.chat.group) return;
        var uid = Number(t.getAttribute('data-gm-kick') || t.getAttribute('data-gm-mute') || t.getAttribute('data-gm-admin') || 0);
        try {
          var mr;
          if (t.hasAttribute('data-gm-kick')) { mr = await api('/api/groups/kick', 'POST', { groupId: state.chat.id, userId: uid }); }
          else if (t.hasAttribute('data-gm-mute')) {
            var tu = null; var mems = state.chat.members || [];
            for (var mi = 0; mi < mems.length; mi++) if (mems[mi].serial === uid) { tu = mems[mi]; break; }
            var mutedNow = tu && Number(tu.mutedUntil || 0) > Date.now();
            mr = await api('/api/groups/mute', 'POST', { groupId: state.chat.id, userId: uid, minutes: mutedNow ? 0 : 10 });
          } else {
            mr = await api('/api/groups/admin', 'POST', { groupId: state.chat.id, userId: uid, admin: t.getAttribute('data-gm-on') === '1' });
          }
          setMsg(mr.message || '已操作');
          var mk = document.getElementById('fr-gmembers-mask'); if (mk) mk.remove();
          await openGroup(state.chat.id);
          openGroupMembers();
        } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.hasAttribute('data-fr-gopen')) { openGroup(t.getAttribute('data-fr-gopen')); return; }
      if (t.hasAttribute('data-fr-gleave')) {
        if (!window.__frGroupLeaveArm || window.__frGroupLeaveArm !== t.getAttribute('data-fr-gleave')) {
          window.__frGroupLeaveArm = t.getAttribute('data-fr-gleave');
          setMsg('再点一次「退出」确认退出这个群', true);
          setTimeout(function () { window.__frGroupLeaveArm = 0; }, 5000);
          return;
        }
        window.__frGroupLeaveArm = 0;
        try { var lg = await api('/api/groups/leave', 'POST', { groupId: Number(t.getAttribute('data-fr-gleave')) }); setMsg(lg.message || '已退出群聊'); await reload(); } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.id === 'fr-group-invite-btn') {
        var gsel = $('#fr-group-invite');
        var gs = gsel ? Number(gsel.value) : 0;
        if (!gs || !state.chat || !state.chat.group) return;
        try {
          var ig = await api('/api/groups/invite', 'POST', { groupId: state.chat.id, serial: gs });
          setMsg(ig.message || '已邀请');
          await openGroup(state.chat.id);
        } catch (ex) { setMsg(ex.message, true); }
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
    card.addEventListener('change', function (e) {
      var el = e.target;
      if (!el || !el.files) return;
      if (el.id === 'fr-chat-img') { if (el.files.length) pickChatFiles([].slice.call(el.files), false); el.value = ''; }
      else if (el.id === 'fr-chat-vid') { if (el.files.length) pickChatFiles([].slice.call(el.files), false); el.value = ''; }
      else if (el.id === 'fr-chat-any') { if (el.files.length) pickChatFiles([].slice.call(el.files), true); el.value = ''; }
      else if (el.id === 'fr-group-avatar-file') { if (el.files.length) uploadGroupAvatar(el.files[0]); el.value = ''; }
    });
    // 聊天图片如果第一次加载失败（媒体刚上传还在传播），自动等一下重试，避免一直破图
    card.addEventListener('error', function (e) {
      var img = e.target;
      if (!img || img.tagName !== 'IMG' || !img.closest || !img.closest('.fr-media-img')) return;
      var n = Number(img.getAttribute('data-retry') || 0);
      if (n >= 4) return;
      img.setAttribute('data-retry', String(n + 1));
      var base = String(img.getAttribute('src') || '').split('?')[0];
      setTimeout(function () { img.src = base + '?r=' + Date.now(); }, 1200 + n * 800);
    }, true);
    // 聊天记录滚到顶/底时别再带着整个好友界面一起滑
    var lastTouchY = null;
    card.addEventListener('touchstart', function (e) {
      if (e.target.closest && e.target.closest('#fr-chat-body') && e.touches && e.touches[0]) lastTouchY = e.touches[0].clientY;
      else lastTouchY = null;
    }, { passive: true });
    card.addEventListener('touchmove', function (e) {
      var body = e.target.closest ? e.target.closest('#fr-chat-body') : null;
      if (!body || !e.touches || !e.touches[0] || e.touches.length !== 1 || lastTouchY == null) return;
      var y = e.touches[0].clientY, dy = y - lastTouchY;
      var atTop = body.scrollTop <= 0;
      var atBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 1;
      if ((atTop && dy > 0) || (atBottom && dy < 0)) e.preventDefault();
      lastTouchY = y;
    }, { passive: false });
    card.addEventListener('touchend', function () { lastTouchY = null; }, { passive: true });
  }
  async function refreshFriendSummary() {
    if (!getAcc()) {
      state.friends = []; state.incoming = []; state.outgoing = []; state.unread = 0;
      updateUnread();
      return;
    }
    try {
      var d = await api('/api/friends', 'GET');
      state.friends = d.friends || [];
      state.incoming = d.incoming || [];
      state.outgoing = d.outgoing || [];
      state.unread = Number(d.unread || 0);
      try {
        var gd2 = await api('/api/groups?_=' + Date.now(), 'GET');
        state.groups = gd2.groups || [];
        state.groupUnread = Number(gd2.unread || 0);
      } catch (ge) {}
      // 不在聊天里且好友面板可见时刷新列表
      if (!state.chat) {
        var panel = $('#forum-friends-panel');
        if (panel && !panel.hidden) renderList();
        else updateUnread();
      } else {
        updateUnread();
      }
    } catch (e) {}
  }
  document.addEventListener('DOMContentLoaded', function () {
    bind();
    setTimeout(refreshFriendSummary, 2000);
    setInterval(function () { if (!document.hidden) refreshFriendSummary(); }, 30000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshFriendSummary(); });
  });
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
  window.szFriendsOpenGroup = async function (groupId) {
    groupId = Number(groupId) || 0;
    if (!groupId) return;
    if (!getAcc()) { renderList(); return; }
    state.tab = 'groups';
    await reload();
    await openGroup(groupId);
  };
})();
