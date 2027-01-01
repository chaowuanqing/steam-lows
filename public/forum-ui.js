/* 论坛页（/api/forum/*）：发帖/回帖/回复回复/图片视频/举报/审核后台/申诉 */
(function () {
  'use strict';
  var API = 'https://suizhi-relay.pages.dev';
  var CATS = [['all', '全部'], ['chat', '综合讨论'], ['help', '求助/报 Bug'], ['dl', '资源交流'], ['show', '玩过晒图'], ['appeal', '申诉'], ['announce', '公告']];
  var CATNAME = {};
  CATS.forEach(function (c) { CATNAME[c[0]] = c[1]; });
  var ROLE_NAME = { owner: '神主', mod: '版主' };
  var state = {
    tab: 'all', page: 1, items: [], total: 0, loading: false,
    view: 'list', postId: 0, post: null, replies: [],
    me: null, role: 'user', loggedIn: false, notices: [], pendingCount: 0, reportCount: 0,
    files: [], report: null, composeCat: 'chat', replyTo: null, q: '',
  };
  // 内存缓存：切页签/重进论坛/回列表先用上次内容渲染，再后台刷新；网络慢也不白屏
  var cache = {
    lists: {},          // tab -> { items, total, at }
    details: {},        // postId -> { post, replies, at }
    meData: null, meAt: 0, mePromise: null,
  };
  function clearForumCache(id) {
    cache.lists = {};
    if (id) delete cache.details[id];
  }
  function getMe(force) {
    if (!force && cache.meData && Date.now() - cache.meAt < 20000) return Promise.resolve(cache.meData);
    if (cache.mePromise) return cache.mePromise;
    cache.mePromise = api('/api/forum/me', 'GET').then(function (d) {
      cache.meData = d; cache.meAt = Date.now(); cache.mePromise = null; return d;
    }).catch(function (e) {
      cache.mePromise = null;
      if (cache.meData) return cache.meData;
      throw e;
    });
    return cache.mePromise;
  }
  var $ = function (s) { return document.querySelector(s); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function timeAgo(ts) {
    if (!ts) return '';
    var d = Date.now() - ts;
    if (d < 60000) return '刚刚';
    if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前';
    if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前';
    if (d < 30 * 86400000) return Math.floor(d / 86400000) + ' 天前';
    var x = new Date(ts);
    var y = new Date();
    if (x.getFullYear() === y.getFullYear()) return (x.getMonth() + 1) + '-' + x.getDate();
    return x.getFullYear() + '-' + (x.getMonth() + 1) + '-' + x.getDate();
  }
  function getAcc() {
    try { var o = JSON.parse(localStorage.getItem('steam-lows.account') || 'null'); return o && o.token ? o : null; } catch (e) { return null; }
  }
  function setMsg(text, warn) {
    var el = $('#forum-msg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'hint' + (warn ? ' warn' : '');
  }
  async function api(path, method, body, isForm) {
    var acc = getAcc();
    var headers = {};
    if (acc && acc.token) headers.Authorization = 'Bearer ' + acc.token;
    if (body && !isForm) headers['Content-Type'] = 'application/json';
    var r;
    try {
      r = await fetch(API + path, {
        method: method || 'GET', headers: headers,
        body: body == null ? undefined : (isForm ? body : JSON.stringify(body)),
      });
    } catch (e) { throw new Error('连不上论坛服务'); }
    var t = await r.text(); var d = null;
    try { d = JSON.parse(t); } catch (e) {}
    if (!d) throw new Error('论坛服务返回不对（HTTP ' + r.status + '）');
    if (!r.ok || d.error) throw new Error(d.error || ('HTTP ' + r.status));
    return d;
  }
  function authorName(a) {
    if (!a) return '?';
    var nm = a.name || ('用户 #' + a.serial);
    var extra = [];
    if (a.serial) extra.push('#' + a.serial);
    if (a.level) extra.push('Lv.' + a.level);
    return nm + (extra.length ? ' · ' + extra.join(' ') : '');
  }
  function roleBadge(a) {
    if (!a || !ROLE_NAME[a.role]) return '';
    return '<span class="forum-role ' + a.role + '">' + ROLE_NAME[a.role] + '</span>';
  }
  function avatarHTML(a) {
    if (!a) return '';
    var inner = a.avatar
      ? '<img class="forum-avatar" src="' + esc(a.avatar) + '" alt="">'
      : '<span class="forum-avatar forum-avatar-empty">' + esc(String(a.name || authorName(a)).slice(0, 1).toUpperCase()) + '</span>';
    return '<span class="user-avatar-link" data-user-profile="' + esc(a.serial || '') + '">' + inner + '</span>';
  }
  /* 图片用按钮包起来，点开走站内看图器（不跳外链、不变大图撑破版面） */
  function mediaHTML(media) {
    if (!media || !media.length) return '';
    var imgs = media.filter(function (m) { return m.type !== 'video'; });
    var vids = media.filter(function (m) { return m.type === 'video'; });
    var h = '';
    if (imgs.length) {
      h += '<div class="forum-media-grid' + (imgs.length === 1 ? ' forum-media-single' : '') + '">' + imgs.map(function (m, i) {
        return '<button class="forum-media-btn" type="button" data-fimg="' + i + '" aria-label="查看图片">' +
          '<img loading="lazy" src="' + esc(m.url) + '" alt=""></button>';
      }).join('') + '</div>';
    }
    vids.forEach(function (m) {
      // 不预加载（preload=none）：视频走 Pages 不支持 Range，预加载会卡很久才出画面；点播放再加载
      var poster = m.poster || (imgs.length ? imgs[0].url : '');
      h += '<div class="forum-video-wrap"><video class="forum-video" controls playsinline webkit-playsinline preload="none"' +
        (poster ? ' poster="' + esc(poster) + '"' : '') +
        ' src="' + esc(m.url) + '"></video></div>';
    });
    return h;
  }
  function canMod() { return state.role === 'owner' || state.role === 'mod'; }
  function contentHTML(s) {
    if (window.szContentWithVideo) return window.szContentWithVideo(s || '');
    return esc(s || '').replace(/\n/g, '<br>');
  }

  function renderTop() {
    var top = $('#forum-top');
    if (!top) return;
    var detail = state.view === 'detail';
    var friendsView = state.view === 'friends';
    top.hidden = detail;
    var notice = $('#forum-notice');
    if (notice) notice.hidden = detail;
    // 好友面板（从「我的」挪到论坛里）
    var fp = $('#forum-friends-panel');
    if (fp) fp.hidden = !friendsView;
    var fbody = $('#forum-body');
    if (fbody) fbody.hidden = friendsView;
    if (detail) return;
    var h = '<div class="forum-bar"><div class="forum-tabs">';
    CATS.forEach(function (c) {
      h += '<button class="btn ' + (state.view === 'list' && state.tab === c[0] ? 'primary' : 'ghost') + '" type="button" data-fcat="' + c[0] + '">' + c[1] + '</button>';
    });
    h += '</div><div class="forum-bar-actions">';
    if (state.loggedIn) {
      var frN = Number(window.__szFriendBadge || 0);
      h += '<button class="btn ' + (friendsView ? 'primary' : 'ghost') + '" type="button" data-fact="friends">好友 <span class="forum-badge" id="fr-forum-badge"' + (frN > 0 ? '' : ' hidden') + '>' + (frN > 0 ? String(frN) : '') + '</span></button>';
    }
    if (state.loggedIn) h += '<button class="btn ghost" type="button" data-fact="profile">我的账号</button>';
    if (state.loggedIn) h += '<button class="btn ' + (state.view === 'mine' ? 'primary' : 'ghost') + '" type="button" data-fact="mine">我的发布</button>';
    h += '<button class="btn ' + (state.view === 'compose' ? 'primary' : 'ghost') + '" type="button" data-fact="compose">＋ 发帖</button>';
    if (canMod()) {
      var n = Number(state.pendingCount || 0) + Number(state.reportCount || 0);
      h += '<button class="btn ' + (state.view === 'admin' ? 'primary' : 'ghost') + '" type="button" data-fact="admin">审核后台' +
        (n > 0 ? ' <span class="forum-badge">' + n + '</span>' : '') + '</button>';
    }
    h += '</div></div>';
    if (state.view !== 'mine' && state.view !== 'admin') {
      h += '<div class="forum-search" style="display:flex;gap:6px;align-items:center;padding:4px 0">' +
        '<input id="forum-search-q" type="search" maxlength="40" placeholder="搜帖子标题 / 内容" value="' + esc(state.q || '') + '" style="flex:1;min-width:120px;background:#0d141c;color:#e8f1ff;border:1px solid #2a3a4c;border-radius:8px;padding:8px 10px">' +
        '<button class="btn ghost" type="button" data-fact="search">搜索</button>' +
        (state.q ? '<button class="btn ghost" type="button" data-fact="clearsearch">清空</button>' : '') +
        '</div>';
    }
    top.innerHTML = h;
  }
  var modNavCount = 0;
  function updateForumNavBadge() {
    var btn = document.querySelector('.mode-btn[data-mode="forum"]');
    if (!btn) return;
    var n = Number(modNavCount || 0) + Number(window.__szFriendBadge || 0);
    var b = btn.querySelector('.nav-badge');
    if (n > 0) {
      if (!b) { b = document.createElement('span'); b.className = 'nav-badge'; btn.appendChild(b); }
      b.textContent = n > 99 ? '99+' : String(n);
    } else if (b) {
      b.remove();
    }
  }
  function setNavBadge(n) {
    modNavCount = Number(n || 0);
    updateForumNavBadge();
  }
  window.szRefreshForumNavBadge = updateForumNavBadge;
  function renderNotice() {
    var box = $('#forum-notice');
    if (!box) return;
    var h = '';
    if (canMod()) {
      var n = Number(state.pendingCount || 0) + Number(state.reportCount || 0);
      if (n > 0) h += '<div class="forum-notice">审核提醒：还有 <b>' + n + '</b> 条待审核/待处理举报，点上面「审核后台」处理。</div>';
    }
    if (state.notices && state.notices.length) {
      var names = { warn: '警告', mute: '禁言', ban: '封禁', unmute: '解除禁言', unban: '解除封禁' };
      h += '<div class="forum-notice">' + state.notices.slice(0, 3).map(function (x) {
        return '<div>管理员' + esc(names[x.action] || x.action) + '：' + esc(x.detail || '') + ' <span class="hint">' + timeAgo(x.at) + '</span></div>';
      }).join('') + '</div>';
    }
    box.innerHTML = h;
    if (state.view === 'detail') box.hidden = true;
  }

  function applyMeData(d) {
    state.loggedIn = !!d.loggedIn;
    state.role = d.role || 'user';
    state.me = d.user || null;
    state.notices = d.notices || [];
    state.pendingCount = Number(d.pendingCount || 0);
    state.reportCount = Number(d.reportCount || 0);
    setNavBadge(canMod() ? (state.pendingCount + state.reportCount) : 0);
    // 同步「我的」页缓存的昵称/头像，管理员通过后不用重启也能看到
    if (d.loggedIn && d.user) {
      try {
        var acc = getAcc();
        if (acc && acc.token) { acc.user = d.user; localStorage.setItem('steam-lows.account', JSON.stringify(acc)); }
      } catch (e) {}
    }
  }
  async function loadMe() {
    try {
      var d = await getMe(false);
      applyMeData(d);
    } catch (e) {
      state.loggedIn = false; state.role = 'user'; state.me = null;
      state.pendingCount = 0; state.reportCount = 0;
      setNavBadge(0);
    }
    renderTop();
    renderNotice();
    // 详情先渲染了（那时还没拿到登录态），登录态到了补一下回复框
    if (state.view === 'detail' && state.post && state.loggedIn && !state.post.locked && !$('#forum-reply-text')) renderDetail();
  }
  async function refreshBadge(force) {
    if (!getAcc()) { setNavBadge(0); return; }
    try {
      var d = await getMe(!!force);
      applyMeData(d);
      if (state.view !== 'detail') renderTop();
    } catch (e) {}
  }
  function cardHTML(p) {
    var vids = (p.media || []).filter(function (m) { return m.type === 'video'; });
    var imgs = (p.media || []).filter(function (m) { return m.type !== 'video'; });
    var hasVid = vids.length > 0;
    var thumbs = [];
    if (hasVid) {
      // 视频封面优先用自己截的封面；没有就用帖子第一张配图，并在图上叠播放按钮
      if (vids[0].poster) thumbs.push({ url: vids[0].poster, vid: true });
      else if (imgs.length) { thumbs.push({ url: imgs[0].url, vid: true }); imgs = imgs.slice(1); }
      else thumbs.push({ url: '', vid: true });
    }
    imgs.slice(0, Math.max(0, 3 - thumbs.length)).forEach(function (m) { thumbs.push({ url: m.url, vid: false }); });
    var thumbsHtml = '';
    if (thumbs.length) {
      thumbsHtml = '<div class="forum-thumbs">' + thumbs.map(function (t) {
        return '<span class="forum-thumb">' + (t.url ? '<img loading="lazy" src="' + esc(t.url) + '" alt="">' : '<span class="forum-thumb-empty">视频</span>') +
          (t.vid ? '<i class="forum-play-badge">▶</i>' : '') + '</span>';
      }).join('') + '</div>';
    }
    return '<button class="forum-card" type="button" data-fopen="' + p.id + '">' +
      '<div class="forum-card-head"><span class="forum-cat">' + esc(CATNAME[p.category] || p.category) + '</span>' +
      (p.pinned ? '<span class="forum-pin">置顶</span>' : '') +
      (p.locked ? '<span class="forum-pin">已锁</span>' : '') +
      '<b class="forum-card-title">' + esc(p.title) + '</b></div>' +
      '<p class="forum-card-text">' + esc(p.content || '') + '</p>' +
      thumbsHtml +
      '<div class="forum-card-meta">' + avatarHTML(p.author) + '<span class="forum-author">' + esc(authorName(p.author)) + roleBadge(p.author) + '</span>' +
      '<span class="forum-meta-dot">·</span><span>' + timeAgo(p.created_at) + '</span>' +
      '<span class="forum-meta-dot">·</span><span>' + (p.reply_count || 0) + ' 回复</span><span class="forum-meta-dot">·</span><span>♥ ' + (p.likes || 0) + '</span><span class="forum-meta-dot">·</span><span>' + (p.views || 0) + ' 浏览</span></div>' +
      '</button>';
  }
  var DRAFT_KEY = 'sz_forum_drafts';
  function draftList() { try { var a = JSON.parse(localStorage.getItem(DRAFT_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function draftSave(list) { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(list)); } catch (e) {} }
  function renderDrafts() {
    var box = document.getElementById('forum-drafts'); if (!box) return;
    var list = draftList();
    if (!list.length) { box.innerHTML = ''; return; }
    box.innerHTML = '草稿箱（' + list.length + '）：' + list.map(function (x) {
      return '<span style="margin-right:6px"><button class="btn ghost" type="button" data-fact="draft-load" data-draft-id="' + x.id + '">' + esc(x.title || '(无标题)') + ' · ' + timeAgo(x.at) + '</button><button class="btn ghost" type="button" data-fact="draft-del" data-draft-id="' + x.id + '">×</button></span>';
    }).join('');
  }
  function openEditPost() {
    var p = state.post; if (!p) return;
    var old = document.getElementById('forum-edit-mask'); if (old) old.remove();
    var html = '<div id="forum-edit-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;width:560px">' +
      '<b>编辑帖子</b>' +
      '<div style="margin:6px 0"><input id="forum-edit-title" maxlength="80" value="' + esc(p.title || '') + '" style="width:100%"></div>' +
      '<div style="margin:6px 0"><textarea id="forum-edit-text" maxlength="5000" style="width:100%;min-height:140px">' + esc(p.content || '') + '</textarea></div>' +
      '<div style="display:flex;gap:8px"><button class="btn primary" type="button" id="forum-edit-save">保存</button><button class="btn ghost" type="button" id="forum-edit-cancel">取消</button></div>' +
      '</div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('forum-edit-cancel').addEventListener('click', function () { var m = document.getElementById('forum-edit-mask'); if (m) m.remove(); });
    document.getElementById('forum-edit-save').addEventListener('click', async function () {
      try {
        var ttl = document.getElementById('forum-edit-title').value.trim();
        var cnt = document.getElementById('forum-edit-text').value.trim();
        if (!ttl) { setMsg('标题不能为空', true); return; }
        var r = await api('/api/forum/edit', 'POST', { id: p.id, title: ttl, content: cnt, media: p.media || [] });
        var m = document.getElementById('forum-edit-mask'); if (m) m.remove();
        setMsg(r.message || '已保存');
        clearForumCache(p.id);
        await openDetail(p.id, true);
      } catch (ex) { setMsg('保存失败：' + ex.message, true); }
    });
  }
  function openShareCard() {
    var p = state.post; if (!p) return;
    var old = document.getElementById('forum-share-mask'); if (old) old.remove();
    var link = location.href.split('#')[0] + '#forum:' + p.id;
    var cv = document.createElement('canvas'); cv.width = 720; cv.height = 420;
    var g = cv.getContext('2d');
    var grad = g.createLinearGradient(0, 0, 720, 420); grad.addColorStop(0, '#14263a'); grad.addColorStop(1, '#0d1620');
    g.fillStyle = grad; g.fillRect(0, 0, 720, 420);
    g.fillStyle = '#7fd3ff'; g.font = 'bold 20px sans-serif'; g.fillText('穗织工坊 · 论坛', 40, 56);
    g.fillStyle = '#ffffff'; g.font = 'bold 30px sans-serif';
    var title = String(p.title || ''); var lines = []; var cur = '';
    for (var i = 0; i < title.length; i++) { cur += title[i]; if (g.measureText(cur).width > 640) { lines.push(cur.slice(0, -1)); cur = title[i]; } }
    if (cur) lines.push(cur);
    lines.slice(0, 2).forEach(function (l, j) { g.fillText(l, 40, 112 + j * 42); });
    g.font = '18px sans-serif'; g.fillStyle = '#cfe3f5';
    var raw = String(p.content || '').replace(/\s+/g, ' ');
    g.fillText(raw.slice(0, 46), 40, 222);
    if (raw.length > 46) g.fillText(raw.slice(46, 92) + (raw.length > 92 ? '…' : ''), 40, 250);
    g.fillStyle = '#8ab'; g.font = '16px sans-serif';
    g.fillText('作者：' + ((p.author && (p.author.name || ('用户 #' + p.author.serial))) || '') + ' · ' + new Date(p.created_at || Date.now()).toLocaleDateString(), 40, 300);
    g.fillText('♥ ' + (p.likes || 0) + ' · ' + (p.views || 0) + ' 浏览', 40, 330);
    g.fillStyle = '#7fd3ff'; g.font = '14px monospace'; g.fillText(link.slice(0, 80), 40, 390);
    var url = '';
    try { url = cv.toDataURL('image/png'); } catch (e) {}
    var html = '<div id="forum-share-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.7);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:12px;max-width:94vw;max-height:90vh;overflow:auto">' +
      '<b>分享卡片</b>' + (url ? '<img src="' + url + '" style="width:100%;max-width:560px;border-radius:8px;display:block;margin:8px 0">' : '') +
      '<div style="display:flex;gap:8px"><button class="btn primary" type="button" id="forum-share-copy">复制链接</button><button class="btn ghost" type="button" id="forum-share-close">关闭</button></div>' +
      '</div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('forum-share-close').addEventListener('click', function () { var m = document.getElementById('forum-share-mask'); if (m) m.remove(); });
    document.getElementById('forum-share-copy').addEventListener('click', function () {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link);
        else { var ta = document.createElement('textarea'); ta.value = link; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
        setMsg('链接已复制');
      } catch (e) {}
    });
  }
  function renderList() {
    var body = $('#forum-body');
    if (!body) return;
    if (!state.items.length) {
      body.innerHTML = '<div class="forum-empty"><p class="hint">' + (state.q ? '没有搜到「' + esc(state.q) + '」相关的帖子。' : '这个分类还没有帖子。') + '</p><button class="btn primary" type="button" data-fact="compose">＋ 发第一条</button></div>';
    } else {
      body.innerHTML = '<div class="forum-list">' + state.items.map(cardHTML).join('') + '</div>' +
        (state.items.length < state.total ? '<button class="btn more" type="button" data-fact="more">加载更多（' + state.items.length + '/' + state.total + '）</button>' : '');
    }
  }
  var listSeq = 0;
  async function loadList(reset) {
    var seq = ++listSeq;
    var tab = state.tab;
    var listKey = tab + '|' + (state.q || '');
    if (reset) {
      state.page = 1; state.view = 'list'; state.report = null; state.replyTo = null;
      var c = cache.lists[listKey];
      if (c) { state.items = c.items.slice(); state.total = c.total; }
      else state.items = [];
      renderTop();
      // 有缓存先用缓存渲染，不白屏；没有缓存才显示“读取帖子…”
      if (state.items.length) renderList();
      else $('#forum-body').innerHTML = '<p class="hint">读取帖子…</p>';
    } else {
      renderTop();
    }
    state.loading = true;
    try {
      var d = await api('/api/forum/posts?category=' + encodeURIComponent(tab) + '&page=' + state.page + '&limit=20' + (state.q ? '&q=' + encodeURIComponent(state.q) : ''));
      if (seq !== listSeq || state.view !== 'list' || state.tab !== tab) return;
      state.total = d.total || 0;
      state.items = reset ? d.items : state.items.concat(d.items);
      cache.lists[listKey] = { items: state.items.slice(), total: state.total, at: Date.now() };
      renderList();
    } catch (e) {
      setMsg('读取帖子失败：' + e.message, true);
      if (seq === listSeq && !state.items.length) $('#forum-body').innerHTML = '<p class="hint warn">读取失败：' + esc(e.message) + '</p>';
    } finally { if (seq === listSeq) state.loading = false; }
  }

  function replyTargetHTML() {
    var rt = state.replyTo;
    if (!rt) return '';
    return '<div class="forum-reply-target"><span>回复 <b>@' + esc(rt.name) + '</b></span>' +
      '<button class="btn ghost" type="button" data-fact="reply-cancel">取消</button></div>';
  }
  function renderReplyTarget() {
    var box = $('#forum-reply-target');
    if (box) {
      box.innerHTML = replyTargetHTML();
      box.hidden = !state.replyTo;
    }
    var tx = $('#forum-reply-text');
    if (tx) tx.placeholder = state.replyTo ? ('回复 @' + state.replyTo.name + '…（可加图片/视频）') : '写回复…（可加图片/视频）';
  }
  function renderDetail() {
    var p = state.post;
    var body = $('#forum-body');
    if (!body) return;
    if (!p) { body.innerHTML = ''; return; }
    var acc = getAcc();
    var mine = acc && acc.user && acc.user.serial === p.author.serial;
    var mod = canMod();
    var h = '<div class="forum-detail-bar"><button class="btn ghost" type="button" data-fact="back">← 返回列表</button></div>';
    h += '<article class="forum-post">';
    h += '<div class="forum-post-head"><span class="forum-cat">' + esc(CATNAME[p.category] || p.category) + '</span>' + (p.pinned ? '<span class="forum-pin">置顶</span>' : '') + (p.locked ? '<span class="forum-pin">已锁</span>' : '') + (p.status !== 'published' ? '<span class="forum-pin">' + esc(p.status) + '</span>' : '') + '</div>';
    h += '<h3 class="forum-post-title">' + esc(p.title) + '</h3>';
    h += '<div class="forum-card-meta">' + avatarHTML(p.author) + '<span class="forum-author">' + esc(authorName(p.author)) + roleBadge(p.author) + '</span><span class="forum-meta-dot">·</span><span>' + timeAgo(p.created_at) + '</span><span class="forum-meta-dot">·</span><span>' + (p.views || 0) + ' 浏览</span>' + (p.edited ? '<span class="forum-meta-dot">·</span><span>已编辑</span>' : '') + '</div>';
    h += '<div class="forum-text">' + contentHTML(p.content) + '</div>' + mediaHTML(p.media);
    h += '<div class="forum-actions">';
    h += '<button class="btn ghost forum-like-btn" type="button" data-flike="' + p.id + '">' + (p.liked ? '♥ 已赞' : '♡ 点赞') + ' ' + (p.likes || 0) + '</button>';
    h += '<button class="btn ghost" type="button" data-ffav="' + p.id + '">' + (p.fav ? '★ 已收藏' : '☆ 收藏') + '</button>';
    h += '<button class="btn ghost" type="button" data-ffollow="' + p.id + '">' + (p.follow ? '🔔 已关注' : '🔔 关注') + '</button>';
    h += '<button class="btn ghost" type="button" data-fshare="' + p.id + '">分享卡片</button>';
    if (mine) h += '<button class="btn ghost" type="button" data-fedit="' + p.id + '">编辑</button>';
    if (state.loggedIn && !mine) h += '<button class="btn ghost" type="button" data-freport="post:' + p.id + '">举报</button>';
    if (mine || mod) h += '<button class="btn ghost" type="button" data-fdel="post:' + p.id + '">删除</button>';
    if (mod) {
      h += '<button class="btn ghost" type="button" data-fadm="post:' + p.id + ':' + (p.pinned ? 'unpin' : 'pin') + '">' + (p.pinned ? '取消置顶' : '置顶') + '</button>';
      h += '<button class="btn ghost" type="button" data-fadm="post:' + p.id + ':' + (p.locked ? 'unlock' : 'lock') + '">' + (p.locked ? '解锁' : '锁定') + '</button>';
      h += '<button class="btn ghost" type="button" data-fadm="post:' + p.id + ':' + (p.status === 'published' ? 'hide' : 'approve') + '">' + (p.status === 'published' ? '隐藏' : '通过/恢复') + '</button>';
    }
    h += '</div>';
    if (state.report) h += reportBoxHTML();
    h += '</article>';
    h += '<h4 class="forum-replies-title">回复（' + state.replies.length + '）</h4>';
    if (!state.replies.length) h += '<p class="hint forum-no-reply">还没有回复，来抢沙发吧。</p>';
    state.replies.forEach(function (r) {
      var rMine = acc && acc.user && acc.user.serial === r.author.serial;
      var rt = r.replyTo;
      h += '<div class="forum-reply" data-reply-id="' + r.id + '">' +
        '<div class="forum-reply-head">' + avatarHTML(r.author) + '<b class="forum-author">' + esc(authorName(r.author)) + '</b>' + roleBadge(r.author) +
        '<span class="forum-meta-dot">·</span><span>' + timeAgo(r.created_at) + '</span>' +
        (r.status !== 'published' ? '<span class="forum-pin">' + esc(r.status) + '</span>' : '') + '</div>' +
        (rt ? '<div class="forum-reply-to">回复 <b>@' + esc(rt.name || ('用户 #' + rt.id)) + '</b>' + (rt.snippet ? '：<span>' + esc(rt.snippet) + '</span>' : '') + '</div>' : '') +
        '<div class="forum-text">' + contentHTML(r.content) + '</div>' + mediaHTML(r.media) +
        '<div class="forum-actions">' +
        (state.loggedIn && !p.locked && r.status === 'published' ? '<button class="btn ghost" type="button" data-freply="' + r.id + '">回复</button>' : '') +
        (state.loggedIn && !rMine ? '<button class="btn ghost" type="button" data-freport="reply:' + r.id + '">举报</button>' : '') +
        ((rMine || mod) ? '<button class="btn ghost" type="button" data-fdel="reply:' + r.id + '">删除</button>' : '') +
        (mod && r.status !== 'published' ? '<button class="btn ghost" type="button" data-fadm="reply:' + r.id + ':approve">通过</button>' : '') + '</div></div>';
    });
    if (p.locked) h += '<p class="hint">这个帖子已锁定，不能回帖。</p>';
    else if (!state.loggedIn) h += '<p class="hint">登录后才能回帖。<button class="btn ghost" type="button" data-fact="gologin">去登录</button></p>';
    else h += '<div class="forum-compose-box forum-reply-box" id="forum-reply-box">' +
      '<div class="forum-reply-target" id="forum-reply-target" hidden></div>' +
      '<textarea id="forum-reply-text" maxlength="3000" placeholder="写回复…（可加图片/视频）"></textarea>' +
      '<div class="forum-file-row"><label class="forum-pick"><input type="file" id="forum-reply-files" accept="image/*,video/*" multiple><span>＋ 图片 / 视频</span></label><span class="hint">图片≤5MB · 视频≤15MB · 最多 1 个视频</span></div>' +
      '<div id="forum-reply-preview" class="forum-preview"></div>' +
      '<div class="forum-actions"><button class="btn primary" type="button" data-fact="reply">发表回复</button></div></div>';
    if (state.replyTo && !state.replies.some(function (x) { return x.id === state.replyTo.id; })) state.replyTo = null;
    body.innerHTML = h;
    renderReplyTarget();
    renderPreviews('#forum-reply-preview');
  }
  function reportBoxHTML() {
    var t = state.report;
    return '<div class="forum-report-box"><b>举报这条' + (t.type === 'reply' ? '回复' : '帖子') + '</b>' +
      '<select id="forum-report-reason"><option>广告/引流</option><option>辱骂攻击</option><option>色情</option><option>政治敏感</option><option>诈骗</option><option>其他</option></select>' +
      '<button class="btn primary" type="button" data-fact="report-do">确认举报</button>' +
      '<button class="btn ghost" type="button" data-fact="report-cancel">取消</button>' +
      '<p class="hint">被 10 个不同用户举报会自动隐藏，等管理员审核。</p></div>';
  }
  var detailSeq = 0;
  async function openDetail(id, keep) {
    var changed = state.view !== 'detail' || state.postId !== id;
    state.view = 'detail'; state.postId = id;
    if (changed) { state.files = []; state.replyTo = null; state.report = null; }
    if (!keep) setMsg('');
    renderTop();
    var c = cache.details[id];
    if (changed) {
      if (c) {
        // 先显示上次打开的帖子/回复，再后台刷新
        state.post = c.post; state.replies = c.replies || [];
        renderDetail();
      } else {
        state.post = null; state.replies = [];
        $('#forum-body').innerHTML = '<p class="hint">读取帖子…</p>';
      }
    }
    if (c && Date.now() - c.at < 15000) return;
    var seq = ++detailSeq;
    try {
      var d = await api('/api/forum/post?id=' + id);
      if (seq !== detailSeq || state.view !== 'detail' || state.postId !== id) return;
      cache.details[id] = { post: d.post, replies: d.replies || [], at: Date.now() };
      state.post = d.post; state.replies = d.replies || [];
      // 用户正在写回复/选了文件时，后台刷新只更新数据不重绘，免得把输入清掉
      var ta = $('#forum-reply-text');
      var hasDraft = !!(ta && ta.value && ta.value.trim()) || !!(state.files && state.files.length);
      if (!hasDraft) renderDetail();
    } catch (e) {
      if (seq !== detailSeq || state.view !== 'detail' || state.postId !== id) return;
      if (!state.post) {
        setMsg('读取失败：' + e.message, true);
        state.view = 'list';
        loadList(true);
      } else setMsg('刷新失败：' + e.message, true);
    }
  }

  /* ---------- 站内看图器 ---------- */
  var viewer = { list: [], index: 0, scale: 1, x: 0, y: 0, pinchStart: 0, pinchScale: 1, pointers: {} };
  function viewerEl() { return document.getElementById('forum-viewer'); }
  function applyViewerTransform() {
    var img = document.getElementById('forum-viewer-img');
    if (img) img.style.transform = 'translate(' + viewer.x + 'px,' + viewer.y + 'px) scale(' + viewer.scale + ')';
    var c = document.getElementById('forum-viewer-count');
    if (c) c.textContent = viewer.list.length ? ((viewer.index + 1) + ' / ' + viewer.list.length) : '';
    var prev = document.querySelector('[data-fvprev]');
    var next = document.querySelector('[data-fvnext]');
    if (prev) prev.hidden = viewer.list.length <= 1;
    if (next) next.hidden = viewer.list.length <= 1;
  }
  function showViewerImage() {
    var img = document.getElementById('forum-viewer-img');
    if (!img) return;
    viewer.scale = 1; viewer.x = 0; viewer.y = 0; viewer.pointers = {}; viewer.pinchStart = 0;
    img.src = viewer.list[viewer.index] || '';
    img.style.transform = '';
    applyViewerTransform();
  }
  function openViewer(list, index) {
    if (!list || !list.length) return;
    viewer.list = list; viewer.index = index || 0;
    var el = viewerEl(); if (!el) return;
    el.hidden = false;
    document.body.classList.add('forum-viewer-open');
    showViewerImage();
  }
  function closeViewer() {
    var el = viewerEl(); if (el) el.hidden = true;
    document.body.classList.remove('forum-viewer-open');
    var img = document.getElementById('forum-viewer-img'); if (img) img.removeAttribute('src');
  }
  function viewerNav(d) {
    if (viewer.list.length < 2) return;
    viewer.index = (viewer.index + d + viewer.list.length) % viewer.list.length;
    showViewerImage();
  }
  function viewerZoom(f) {
    viewer.scale = Math.max(1, Math.min(5, viewer.scale * f));
    if (viewer.scale === 1) { viewer.x = 0; viewer.y = 0; }
    applyViewerTransform();
  }
  function bindViewer() {
    var el = viewerEl();
    if (!el) return;
    el.addEventListener('click', function (e) {
      var t = e.target;
      if (t === el || (t.closest && t.closest('[data-fvclose]'))) { closeViewer(); return; }
      if (t.closest && t.closest('[data-fvprev]')) { viewerNav(-1); return; }
      if (t.closest && t.closest('[data-fvnext]')) { viewerNav(1); return; }
      if (t.closest && t.closest('[data-fvzoomin]')) { viewerZoom(1.4); return; }
      if (t.closest && t.closest('[data-fvzoomout]')) { viewerZoom(1 / 1.4); return; }
      if (t.closest && t.closest('[data-fvreset]')) { viewer.scale = 1; viewer.x = 0; viewer.y = 0; applyViewerTransform(); return; }
    });
    var img = document.getElementById('forum-viewer-img');
    if (!img) return;
    img.addEventListener('dblclick', function () {
      if (viewer.scale > 1) { viewer.scale = 1; viewer.x = 0; viewer.y = 0; }
      else { viewer.scale = 2; }
      applyViewerTransform();
    });
    function dist() {
      var k = Object.keys(viewer.pointers);
      if (k.length < 2) return 0;
      var a = viewer.pointers[k[0]], b = viewer.pointers[k[1]];
      return Math.sqrt(Math.pow(a.x - b.x, 2) + Math.pow(a.y - b.y, 2));
    }
    img.addEventListener('pointerdown', function (e) {
      viewer.pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { img.setPointerCapture(e.pointerId); } catch (er) {}
      if (Object.keys(viewer.pointers).length === 2) { viewer.pinchStart = dist(); viewer.pinchScale = viewer.scale; }
      e.preventDefault();
    });
    img.addEventListener('pointermove', function (e) {
      if (!viewer.pointers[e.pointerId]) return;
      var prev = viewer.pointers[e.pointerId];
      var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      viewer.pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var n = Object.keys(viewer.pointers).length;
      if (n === 2 && viewer.pinchStart) {
        var d = dist();
        if (d > 0) {
          viewer.scale = Math.max(1, Math.min(5, viewer.pinchScale * (d / viewer.pinchStart)));
          if (viewer.scale === 1) { viewer.x = 0; viewer.y = 0; }
          applyViewerTransform();
        }
      } else if (n === 1 && viewer.scale > 1) {
        viewer.x += dx; viewer.y += dy;
        applyViewerTransform();
      }
    });
    function up(e) {
      delete viewer.pointers[e.pointerId];
      if (Object.keys(viewer.pointers).length < 2) viewer.pinchStart = 0;
    }
    img.addEventListener('pointerup', up);
    img.addEventListener('pointercancel', up);
    img.addEventListener('wheel', function (e) {
      e.preventDefault();
      viewerZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    }, { passive: false });
    document.addEventListener('keydown', function (e) {
      if (el.hidden) return;
      if (e.key === 'Escape') closeViewer();
      else if (e.key === 'ArrowLeft') viewerNav(-1);
      else if (e.key === 'ArrowRight') viewerNav(1);
    });
  }

  /* ---------- 发帖 / 文件预览 ---------- */
  function renderPreviews(sel) {
    var box = $(sel);
    if (!box) return;
    if (!state.files.length) { box.innerHTML = ''; return; }
    box.innerHTML = state.files.map(function (f, i) {
      var u = URL.createObjectURL(f);
      var isV = /^video\//.test(f.type || '');
      return '<div class="forum-preview-item">' + (isV ? '<video src="' + u + '" muted></video>' : '<img src="' + u + '" alt="">') +
        '<button type="button" data-fremove="' + i + '">×</button><span>' + esc(f.name) + '</span></div>';
    }).join('');
  }
  function pickFiles(files) {
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (state.files.length >= 9) { setMsg('最多选 9 个文件', true); break; }
      if (!/^(image|video)\//.test(f.type || '')) { setMsg('只能选图片或视频：' + f.name, true); continue; }
      if (/^video\//.test(f.type) && f.size > 15 * 1024 * 1024) { setMsg('视频不能超过 15MB：' + f.name, true); continue; }
      if (/^video\//.test(f.type) && state.files.filter(function (x) { return /^video\//.test(x.type); }).length >= 1) { setMsg('一次最多选 1 个视频', true); continue; }
      state.files.push(f);
    }
  }
  function loadingFileToJpeg(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onerror = function () { reject(new Error('读取图片失败')); };
      fr.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('图片打不开')); };
        img.onload = function () {
          try {
            var max = 1600;
            var w = img.width, h = img.height;
            if (w > max || h > max) { var s = Math.min(max / w, max / h); w = Math.round(w * s); h = Math.round(h * s); }
            var c = document.createElement('canvas'); c.width = w; c.height = h;
            var x = c.getContext('2d'); x.drawImage(img, 0, 0, w, h);
            c.toBlob(function (b) { resolve(b || file); }, 'image/jpeg', 0.84);
          } catch (e) { reject(e); }
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }
  // 从视频里截一帧当封面（video 上传前生成，上传后作为 media.poster 保存）
  function videoPosterBlob(file) {
    return new Promise(function (resolve) {
      var url = '';
      try { url = URL.createObjectURL(file); } catch (e) { resolve(null); return; }
      var v = document.createElement('video');
      var done = false, blob = null, timer = null;
      function finish() {
        if (done) return; done = true;
        if (timer) clearTimeout(timer);
        try { URL.revokeObjectURL(url); } catch (e) {}
        resolve(blob);
      }
      timer = setTimeout(finish, 7000);
      v.preload = 'auto';
      v.muted = true;
      v.playsInline = true;
      v.webkitPlaysInline = true;
      v.src = url;
      v.onloadeddata = function () { try { v.currentTime = 0.1; } catch (e) {} };
      v.onseeked = function () {
        try {
          var max = 640;
          var w = v.videoWidth || 640, h = v.videoHeight || 360;
          if (w > max) { h = Math.round(h * max / w); w = max; }
          if (!w || !h) { finish(); return; }
          var c = document.createElement('canvas'); c.width = w; c.height = h;
          c.getContext('2d').drawImage(v, 0, 0, w, h);
          c.toBlob(function (b) { blob = b; finish(); }, 'image/jpeg', 0.82);
        } catch (e) { finish(); }
      };
      v.onerror = function () { finish(); };
      try { v.load(); } catch (e) { finish(); }
    });
  }
  async function uploadPicked() {
    var out = [];
    for (var i = 0; i < state.files.length; i++) {
      var f = state.files[i];
      var upFile = f;
      if (/^image\//.test(f.type) && f.type !== 'image/gif') {
        setMsg('压缩图片 ' + (i + 1) + '/' + state.files.length + '…');
        upFile = await loadingFileToJpeg(f);
      }
      if (upFile.size > (f.type.indexOf('video/') === 0 ? 15 : 5) * 1024 * 1024) throw new Error((f.type.indexOf('video/') === 0 ? '视频不能超过 15MB' : '图片不能超过 5MB') + '：' + f.name);
      var posterUrl = '';
      if (f.type.indexOf('video/') === 0) {
        setMsg('生成视频封面…');
        try {
          var pb = await videoPosterBlob(f);
          if (pb) {
            var pfd = new FormData(); pfd.append('file', pb, 'poster.jpg');
            var pd = await api('/api/forum/upload', 'POST', pfd, true);
            if (pd && pd.url) posterUrl = pd.url;
          }
        } catch (e) {}
      }
      setMsg('上传 ' + (i + 1) + '/' + state.files.length + '…');
      var fd = new FormData(); fd.append('file', upFile, f.name);
      var d = await api('/api/forum/upload', 'POST', fd, true);
      out.push({ url: d.url, type: d.type, mime: d.mime, size: d.size, poster: posterUrl || undefined });
    }
    return out;
  }

  function statusLabel(s) {
    return s === 'pending' ? '审核中' : s === 'published' ? '已发布' : s === 'hidden' ? '已隐藏' : s === 'deleted' ? '已删除' : String(s || '');
  }
  async function renderMine() {
    state.view = 'mine'; renderTop();
    var body = $('#forum-body');
    body.innerHTML = '<p class="hint">读取我的发布…</p>';
    try {
      var d = await api('/api/forum/mine', 'GET');
      var h = '';
      if (d.pendingName) h += '<div class="forum-notice">昵称审核中：<b>' + esc(d.pendingName) + '</b>（通过后生效）</div>';
      if (d.avatarPending) h += '<div class="forum-notice">新头像审核中，通过后显示</div>';
      h += '<h4 class="forum-replies-title">我发过的帖子（' + d.posts.length + '）</h4>';
      if (!d.posts.length) h += '<p class="hint">还没发过帖子。</p>';
      d.posts.forEach(function (p) {
        h += '<div class="forum-admin-item"><div class="forum-card-meta"><span class="forum-cat">' + esc(CATNAME[p.category] || p.category) + '</span>' +
          '<span class="forum-pin">' + statusLabel(p.status) + '</span><span>' + timeAgo(p.created_at) + '</span><span>' + (p.reply_count || 0) + ' 回复</span></div>' +
          '<b>' + esc(p.title) + '</b><div class="forum-text">' + contentHTML(p.content) + '</div>' + mediaHTML(p.media) +
          '<div class="forum-actions"><button class="btn ghost" type="button" data-fopen="' + p.id + '">查看</button>' +
          '<button class="btn ghost" type="button" data-fdel="post:' + p.id + '">删除</button></div></div>';
      });
      h += '<h4 class="forum-replies-title">我发过的回复（' + d.replies.length + '）</h4>';
      if (!d.replies.length) h += '<p class="hint">还没回过帖。</p>';
      d.replies.forEach(function (r) {
        h += '<div class="forum-admin-item"><div class="forum-card-meta"><span class="forum-cat">' + esc(r.postTitle || '帖子已删除') + '</span>' +
          '<span class="forum-pin">' + statusLabel(r.status) + '</span><span>' + timeAgo(r.created_at) + '</span></div>' +
          (r.replyToName ? '<div class="forum-reply-to">回复 <b>@' + esc(r.replyToName) + '</b></div>' : '') +
          '<div class="forum-text">' + contentHTML(r.content) + '</div>' + mediaHTML(r.media) +
          '<div class="forum-actions"><button class="btn ghost" type="button" data-fopen="' + r.postId + '">查看帖子</button>' +
          '<button class="btn ghost" type="button" data-fdel="reply:' + r.id + '">删除</button></div></div>';
      });
      body.innerHTML = h;
      if (d.posts.some(function (p) { return p.status === 'pending'; }) || d.replies.some(function (r) { return r.status === 'pending'; })) {
        setMsg('有内容正在等待管理员审核，通过后才会公开显示。');
      }
    } catch (e) { body.innerHTML = '<p class="hint warn">读取失败：' + esc(e.message) + '</p>'; }
  }

  function renderCompose() {
    state.view = 'compose';
    state.replyTo = null;
    renderTop();
    var body = $('#forum-body');
    if (!state.loggedIn) {
      body.innerHTML = '<p class="hint">请先登录再发帖。<button class="btn ghost" type="button" data-fact="gologin">去登录</button></p>';
      return;
    }
    var opts = CATS.filter(function (c) { return c[0] !== 'all'; }).map(function (c) {
      return '<option value="' + c[0] + '"' + (state.composeCat === c[0] ? ' selected' : '') + '>' + c[1] + '</option>';
    }).join('');
    body.innerHTML = '<div class="forum-compose-box">' +
      '<label class="field"><span>分类</span><select id="forum-compose-cat">' + opts + '</select></label>' +
      '<label class="field"><span>标题（最多 80 字）</span><input id="forum-compose-title" type="text" maxlength="80" placeholder="标题"></label>' +
      '<div id="forum-drafts" class="hint"></div>' +
      '<label class="field"><span>内容（支持换行，最多 5000 字）</span><textarea id="forum-compose-text" maxlength="5000" placeholder="写点什么…"></textarea></label>' +
      '<div class="forum-file-row"><label class="forum-pick"><input type="file" id="forum-compose-files" accept="image/*,video/*" multiple><span>＋ 图片 / 视频</span></label><span class="hint">图片≤5MB · 视频≤15MB · 最多 1 个视频 · 图片/视频不机审；纯文字带链接/联系方式会转审核</span></div>' +
      '<div id="forum-compose-preview" class="forum-preview"></div>' +
      '<div class="forum-actions"><button class="btn primary" type="button" data-fact="submit-post">发布</button><button class="btn ghost" type="button" data-fact="save-draft">存草稿</button><button class="btn ghost" type="button" data-fact="back">取消</button></div>' +
      '<p class="hint">被禁言时只能在「申诉」区发帖；申诉帖需要管理员通过。</p></div>';
    state.files = [];
    renderPreviews('#forum-compose-preview');
    renderDrafts();
  }

  /* ---------- 审核后台 ---------- */
  function adminItemHTML(kind, row, reports) {
    var title = kind === 'post' ? row.title : ('回复 #' + row.id + (row.postId ? '（帖子 #' + row.postId + '）' : ''));
    var content = kind === 'post' ? row.content : row.content;
    var h = '<div class="forum-admin-item">';
    h += '<div class="forum-card-meta">' + avatarHTML(row.author) + '<span>' + esc(authorName(row.author)) + roleBadge(row.author) + '</span><span>' + timeAgo(row.created_at) + '</span>' +
      (reports ? '<span class="forum-pin">被举报 ' + reports + ' 次</span>' : '') + (row.modFlags ? '<span class="forum-pin">机审：' + esc(row.modFlags) + '</span>' : '') + '<span class="forum-pin">' + esc(row.status) + '</span></div>';
    h += '<b>' + esc(title) + '</b>' + (row.replyToName ? '<div class="forum-reply-to">回复 <b>@' + esc(row.replyToName) + '</b></div>' : '') +
      '<div class="forum-text">' + contentHTML(content) + '</div>' + mediaHTML(row.media);
    h += '<div class="forum-actions">';
    h += '<button class="btn primary" type="button" data-fadm="' + kind + ':' + row.id + ':approve">通过/恢复</button>';
    h += '<button class="btn ghost" type="button" data-fadm="' + kind + ':' + row.id + ':hide">隐藏</button>';
    h += '<button class="btn ghost" type="button" data-fadm="' + kind + ':' + row.id + ':delete">删除</button>';
    if (kind === 'post') {
      h += '<button class="btn ghost" type="button" data-fadm="post:' + row.id + ':' + (row.pinned ? 'unpin' : 'pin') + '">' + (row.pinned ? '取消置顶' : '置顶') + '</button>';
      h += '<button class="btn ghost" type="button" data-fadm="post:' + row.id + ':' + (row.locked ? 'unlock' : 'lock') + '">' + (row.locked ? '解锁' : '锁定') + '</button>';
    }
    h += '</div></div>';
    return h;
  }
  async function openAdmin() {
    state.view = 'admin'; renderTop(); setMsg('');
    var body = $('#forum-body');
    body.innerHTML = '<p class="hint">读取审核队列…</p>';
    try {
      var q = await api('/api/forum/admin/queue', 'GET');
      var logs = await api('/api/forum/admin/logs', 'GET');
      var words = await api('/api/forum/admin/words', 'GET');
      var h = '';
      if (!q.pendingPosts.length && !q.pendingReplies.length && !q.reported.length && !(q.pendingNames || []).length && !(q.pendingAvatars || []).length) {
        h += '<p class="hint">当前没有待审核或待处理举报。</p>';
      }
      h += '<h4 class="forum-replies-title">待审核帖子（' + q.pendingPosts.length + '）</h4>' + (q.pendingPosts.length ? q.pendingPosts.map(function (x) { return adminItemHTML('post', x, 0); }).join('') : '<p class="hint">无</p>');
      h += '<h4 class="forum-replies-title">待审核回复（' + q.pendingReplies.length + '）</h4>' + (q.pendingReplies.length ? q.pendingReplies.map(function (x) { return adminItemHTML('reply', x, 0); }).join('') : '<p class="hint">无</p>');
      h += '<h4 class="forum-replies-title">待审核昵称（' + ((q.pendingNames || []).length) + '）</h4>';
      h += (q.pendingNames || []).length ? q.pendingNames.map(function (x) {
        return '<div class="forum-admin-item"><div class="forum-card-meta"><span>编号 #' + x.id + ' · 账号 ' + esc(x.account) + '</span></div>' +
          '<div>当前：<b>' + esc(x.name || '（未设置）') + '</b> → 申请改为：<b>' + esc(x.pendingName) + '</b></div>' +
          '<div class="forum-actions"><button class="btn primary" type="button" data-fadm="name:' + x.id + ':approve">通过</button>' +
          '<button class="btn ghost" type="button" data-fadm="name:' + x.id + ':reject">驳回</button></div></div>';
      }).join('') : '<p class="hint">无</p>';
      h += '<h4 class="forum-replies-title">待审核头像（' + ((q.pendingAvatars || []).length) + '）</h4>';
      h += (q.pendingAvatars || []).length ? q.pendingAvatars.map(function (x) {
        return '<div class="forum-admin-item"><div class="forum-card-meta"><span>编号 #' + x.id + ' · 账号 ' + esc(x.account) + ' · ' + esc(x.name || '（无昵称）') + '</span></div>' +
          '<div class="forum-avatar-review">' + (x.avatar ? '<img src="' + esc(x.avatar) + '" alt="当前"><span>→</span>' : '<span class="hint">当前无头像 →</span>') +
          '<img src="' + esc(x.pendingAvatar) + '" alt="新头像"></div>' +
          '<div class="forum-actions"><button class="btn primary" type="button" data-fadm="avatar:' + x.id + ':approve">通过</button>' +
          '<button class="btn ghost" type="button" data-fadm="avatar:' + x.id + ':reject">驳回</button></div></div>';
      }).join('') : '<p class="hint">无</p>';
      h += '<h4 class="forum-replies-title">被举报（' + q.reported.length + '）</h4>' + (q.reported.length ? q.reported.map(function (r) {
        return '<div class="forum-reported-wrap"><div class="hint">举报原因：' + esc(r.reasons || '') + '</div>' + adminItemHTML(r.targetType, r.row, r.reports) + '</div>';
      }).join('') : '<p class="hint">无</p>');
      h += '<h4 class="forum-replies-title">用户处罚</h4>';
      h += '<div class="forum-compose-box">' +
        '<label class="field"><span>对方账号（8 位数字；也可只填下面的编号）</span><input id="forum-user-account" type="text" inputmode="numeric" maxlength="12" placeholder="例如 72194084"></label>' +
        '<label class="field"><span>对方编号（不知道账号时填编号，如 721）</span><input id="forum-user-serial" type="text" inputmode="numeric" maxlength="8" placeholder="可留空"></label>' +
        '<label class="field"><span>操作</span><select id="forum-user-action">' +
        '<option value="warn">警告</option><option value="mute">禁言</option><option value="ban">封号</option><option value="unmute">解除禁言</option><option value="unban">解除封禁</option>' +
        (state.role === 'owner' ? '<option value="role-mod">设为版主</option><option value="role-user">取消版主</option>' : '') +
        '</select></label>' +
        '<label class="field"><span>时长（禁言/封号用）</span><select id="forum-user-days"><option value="1">1 天</option><option value="7">7 天</option><option value="30">30 天</option><option value="0">永久</option></select></label>' +
        '<label class="field"><span>原因（会记入日志并通知对方）</span><input id="forum-user-reason" type="text" maxlength="100" placeholder="原因"></label>' +
        '<div class="forum-actions"><button class="btn primary" type="button" data-fact="user-action">执行</button></div></div>';
      h += '<h4 class="forum-replies-title">机审敏感词（自定义；内置词表也在生效）</h4>';
      h += '<div class="forum-compose-box"><div class="forum-word-add">' +
        '<input id="forum-word-input" type="text" maxlength="20" placeholder="加一个敏感词，例如 加微信 / 刷单">' +
        '<select id="forum-word-kind"><option value="block">直接拦截</option><option value="review">转人工审核</option></select>' +
        '<button class="btn primary" type="button" data-fact="word-add">添加</button></div>' +
        '<div class="forum-word-list">' + (words.items || []).map(function (w) {
          return '<span class="forum-word">' + esc(w.word) + '（' + (w.kind === 'block' ? '拦截' : '审核') + '）<button type="button" data-fact="word-del" data-word-id="' + w.id + '">×</button></span>';
        }).join('') + '</div>' +
        '<p class="hint">内置违规词（广告/色情/赌博/辱骂等）直接拦截；链接、手机号、QQ/微信、引流词会标「机审」并转人工审核；审核队列里能看到每条内容的机审标记。</p></div>';
      h += '<h4 class="forum-replies-title">审核日志（最近 100 条）</h4><div class="forum-logs">' + (logs.items || []).map(function (l) {
        return '<div>' + timeAgo(l.created_at) + ' · ' + esc(l.actor) + ' · ' + esc(l.action) + ' ' + esc(l.targetType) + '#' + l.targetId + (l.detail ? '：' + esc(l.detail) : '') + '</div>';
      }).join('') + '</div>';
      body.innerHTML = h;
    } catch (e) {
      body.innerHTML = '<p class="hint warn">没有权限或读取失败：' + esc(e.message) + '</p>';
    }
  }

  /* ---------- 事件 ---------- */
  async function doAction(act) {
    var parts = act.split(':');
    if (parts[0] === 'post' || parts[0] === 'reply' || parts[0] === 'name' || parts[0] === 'avatar') {
      var tt = parts[0], id = Number(parts[1]), action = parts[2];
      if (action === 'delete' && !window.szForumNoConfirm && (tt === 'post' || tt === 'reply')) {
        if (!window.__fdelArm || window.__fdelArm !== tt + ':' + id) {
          window.__fdelArm = tt + ':' + id;
          setMsg('再点一次「删除」确认（' + (tt === 'post' ? '帖子' : '回复') + '）', true);
          setTimeout(function () { window.__fdelArm = ''; }, 5000);
          return;
        }
        window.__fdelArm = '';
      }
      try {
        var d = await api('/api/forum/admin/action', 'POST', { action: action, targetType: tt, targetId: id });
        setMsg(d.message || '已处理');
        clearForumCache(state.postId);
        cache.details = {};
        cache.meAt = 0;
        refreshBadge(true);
        if (state.view === 'admin') openAdmin();
        else if (state.view === 'detail' && (action === 'lock' || action === 'unlock' || action === 'pin' || action === 'unpin')) openDetail(state.postId);
        else if (state.view === 'detail' && (action === 'hide' || action === 'delete')) { state.view = 'list'; loadList(true); }
        else loadList(true);
      } catch (e) { setMsg(e.message, true); }
    }
  }
  async function deleteOwn(tt, id) {
    if (!window.__fdelArm || window.__fdelArm !== tt + ':' + id) {
      window.__fdelArm = tt + ':' + id;
      setMsg('再点一次「删除」确认', true);
      setTimeout(function () { window.__fdelArm = ''; }, 5000);
      return;
    }
    window.__fdelArm = '';
    try {
      var d = await api('/api/forum/delete', 'POST', { targetType: tt, targetId: id });
      setMsg(d.message || '已删除');
      clearForumCache(state.postId);
      cache.details = {};
      if (tt === 'post') { state.view = 'list'; loadList(true); }
      else openDetail(state.postId);
    } catch (e) { setMsg(e.message, true); }
  }

  document.addEventListener('DOMContentLoaded', function () { bind(); bindViewer(); });
  function bind() {
    var page = $('#forum-page');
    if (!page) return;
    page.addEventListener('click', async function (e) {
      var t = e.target.closest ? e.target.closest('button, a') : null;
      if (!t) return;
      // 看图
      if (t.hasAttribute('data-fimg')) {
        var grid = t.closest('.forum-media-grid');
        if (grid) {
          var urls = [];
          Array.prototype.forEach.call(grid.querySelectorAll('img'), function (im) { urls.push(im.getAttribute('src')); });
          openViewer(urls, Number(t.getAttribute('data-fimg')) || 0);
        }
        return;
      }
      if (t.hasAttribute('data-fcat')) {
        state.tab = t.getAttribute('data-fcat'); state.report = null; state.view = 'list'; setMsg(''); renderTop(); loadList(true); return;
      }
      var act = t.getAttribute('data-fact');
      if (act === 'compose') { state.files = []; state.composeCat = 'chat'; setMsg(''); renderCompose(); return; }
      if (act === 'search') { state.q = String((($('#forum-search-q') || {}).value) || '').trim(); state.view = 'list'; state.page = 1; setMsg(''); loadList(true); return; }
      if (act === 'clearsearch') { state.q = ''; loadList(true); return; }
      if (act === 'save-draft') {
        var dcat = ($('#forum-compose-cat') || {}).value || 'chat';
        var dttl = ($('#forum-compose-title') || {}).value || '';
        var dcnt = ($('#forum-compose-text') || {}).value || '';
        if (!dttl.trim() && !dcnt.trim()) { setMsg('草稿是空的', true); return; }
        var dl = draftList();
        dl.unshift({ id: Date.now(), cat: dcat, title: dttl.trim().slice(0, 80), content: dcnt.slice(0, 5000), at: Date.now() });
        if (dl.length > 20) dl.length = 20;
        draftSave(dl); renderDrafts(); setMsg('草稿已保存');
        return;
      }
      if (act === 'draft-load') {
        var did = Number(t.getAttribute('data-draft-id') || 0);
        var drow = null; var dls = draftList(); for (var di = 0; di < dls.length; di++) if (dls[di].id === did) { drow = dls[di]; break; }
        if (!drow) return;
        var ci = $('#forum-compose-cat'); if (ci) ci.value = drow.cat || 'chat';
        var ti = $('#forum-compose-title'); if (ti) ti.value = drow.title || '';
        var tx = $('#forum-compose-text'); if (tx) tx.value = drow.content || '';
        setMsg('已载入草稿：' + (drow.title || '(无标题)'));
        return;
      }
      if (act === 'draft-del') {
        var dd = Number(t.getAttribute('data-draft-id') || 0);
        draftSave(draftList().filter(function (x) { return x.id !== dd; }));
        renderDrafts();
        return;
      }
      if (act === 'friends') {
        state.view = 'friends'; state.report = null; state.replyTo = null; setMsg('');
        renderTop();
        if (window.szFriendsShow) { try { window.szFriendsShow(); } catch (e) {} }
        return;
      }
      if (act === 'mine') { setMsg(''); renderMine(); return; }
      if (act === 'admin') { openAdmin(); return; }
      if (act === 'back') { state.view = 'list'; state.report = null; state.replyTo = null; setMsg(''); loadList(true); return; }
      if (act === 'gologin') { var mb = document.querySelector('.mode-btn[data-mode="me"]'); if (mb) mb.click(); return; }
      if (act === 'profile') {
        var mb2 = document.querySelector('.mode-btn[data-mode="me"]'); if (mb2) mb2.click();
        var card = document.querySelector('#acc-card'); if (card && card.scrollIntoView) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
        return;
      }
      if (act === 'more') { state.page++; loadList(false); return; }
      if (act === 'reply-cancel') { state.replyTo = null; renderReplyTarget(); return; }
      if (act === 'report-cancel') { state.report = null; if (state.view === 'detail') openDetail(state.postId); return; }
      if (act === 'report-do') {
        if (!state.report) return;
        var reasonEl = $('#forum-report-reason');
        try {
          var d = await api('/api/forum/report', 'POST', { targetType: state.report.type, targetId: state.report.id, reason: reasonEl ? reasonEl.value : '其他' });
          state.report = null;
          setMsg(d.message || '已举报');
          clearForumCache(state.postId);
          if (d.hidden && state.view === 'detail') { state.view = 'list'; loadList(true); }
          else if (state.view === 'detail') openDetail(state.postId);
        } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (act === 'reply') {
        var tx = $('#forum-reply-text');
        var content = tx ? tx.value.trim() : '';
        if (!content && !state.files.length) { setMsg('写点内容再回帖', true); return; }
        t.disabled = true;
        try {
          var media = state.files.length ? await uploadPicked() : [];
          setMsg('提交中…');
          var payload = { postId: state.postId, content: content, media: media };
          if (state.replyTo) payload.replyTo = state.replyTo.id;
          var d = await api('/api/forum/reply', 'POST', payload);
          state.files = []; state.replyTo = null; if (tx) tx.value = '';
          var keepMsg = d.message || (d.status === 'pending' ? '回复已提交审核，通过后显示' : '已回复');
          clearForumCache(state.postId);
          cache.meAt = 0;
          await openDetail(state.postId, true);
          setMsg(keepMsg);
        } catch (ex) { setMsg('回复失败：' + ex.message, true); }
        finally { t.disabled = false; }
        return;
      }
      if (act === 'submit-post') {
        var cat = ($('#forum-compose-cat') || {}).value || 'chat';
        var title = ($('#forum-compose-title') || {}).value || '';
        var content = ($('#forum-compose-text') || {}).value || '';
        if (!title.trim()) { setMsg('标题不能为空', true); return; }
        if (!content.trim()) { setMsg('内容不能为空', true); return; }
        t.disabled = true;
        try {
          var media = state.files.length ? await uploadPicked() : [];
          setMsg('发布中…');
          var d = await api('/api/forum/post', 'POST', { category: cat, title: title, content: content, media: media });
          state.files = [];
          try { draftSave(draftList().filter(function (x) { return String(x.content || '').trim() !== String(content || '').trim(); })); } catch (e) {}
          setMsg(d.message || '已发布');
          clearForumCache();
          cache.details = {};
          cache.meAt = 0;
          if (d.status === 'published' && d.id) { openDetail(d.id, true); }
          else { await renderMine(); setMsg(d.message || '已提交，等待管理员审核，可在「我的发布」查看'); }
        } catch (ex) { setMsg('发布失败：' + ex.message, true); }
        finally { t.disabled = false; }
        return;
      }
      if (act === 'word-add') {
        var wi = (($('#forum-word-input') || {}).value || '').trim();
        var wk = (($('#forum-word-kind') || {}).value || 'block');
        if (!wi) { setMsg('先输入敏感词', true); return; }
        try {
          await api('/api/forum/admin/words', 'POST', { action: 'add', word: wi, kind: wk });
          setMsg('已添加：' + wi);
          openAdmin();
        } catch (ex) { setMsg('添加失败：' + ex.message, true); }
        return;
      }
      if (act === 'word-del') {
        var wid = Number(t.getAttribute('data-word-id') || 0);
        try {
          await api('/api/forum/admin/words', 'POST', { action: 'delete', id: wid });
          setMsg('已删除敏感词');
          openAdmin();
        } catch (ex) { setMsg('删除失败：' + ex.message, true); }
        return;
      }
      if (act === 'user-action') {
        var account = (($('#forum-user-account') || {}).value || '').trim();
        var serial = (($('#forum-user-serial') || {}).value || '').trim();
        var actionSel = (($('#forum-user-action') || {}).value || 'warn');
        var days = (($('#forum-user-days') || {}).value || '0');
        var reason = (($('#forum-user-reason') || {}).value || '');
        var body = { action: actionSel, days: Number(days), reason: reason };
        if (account) body.account = account;
        if (serial) body.serial = Number(serial);
        if (actionSel === 'role-mod') { body.action = 'role'; body.role = 'mod'; }
        else if (actionSel === 'role-user') { body.action = 'role'; body.role = 'user'; }
        if (!account && !serial) { setMsg('填对方账号或编号', true); return; }
        t.disabled = true;
        try {
          var d = await api('/api/forum/admin/user', 'POST', body);
          setMsg(d.message || '已执行');
          cache.meAt = 0;
          refreshBadge(true);
          openAdmin();
        } catch (ex) { setMsg('操作失败：' + ex.message, true); }
        finally { t.disabled = false; }
        return;
      }
      if (t.hasAttribute('data-freply')) {
        var rid = Number(t.getAttribute('data-freply'));
        var target = null;
        for (var ri = 0; ri < state.replies.length; ri++) { if (state.replies[ri].id === rid) { target = state.replies[ri]; break; } }
        if (target) {
          state.replyTo = { id: target.id, name: authorName(target.author) };
          renderReplyTarget();
          var box = $('#forum-reply-box'); if (box && box.scrollIntoView) box.scrollIntoView({ block: 'center', behavior: 'smooth' });
          var ta = $('#forum-reply-text'); if (ta) ta.focus();
        }
        return;
      }
      if (t.hasAttribute('data-fopen')) { openDetail(Number(t.getAttribute('data-fopen'))); return; }
      if (t.hasAttribute('data-ffav')) {
        if (!state.loggedIn) { setMsg('请先登录后再收藏', true); return; }
        try { var fr = await api('/api/forum/fav', 'POST', { postId: Number(t.getAttribute('data-ffav')) }); if (state.post) state.post.fav = !!fr.fav; setMsg(fr.message || ''); renderDetail(); } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.hasAttribute('data-ffollow')) {
        if (!state.loggedIn) { setMsg('请先登录后再关注', true); return; }
        try { var fo = await api('/api/forum/follow', 'POST', { postId: Number(t.getAttribute('data-ffollow')) }); if (state.post) state.post.follow = !!fo.follow; setMsg(fo.message || ''); renderDetail(); } catch (ex) { setMsg(ex.message, true); }
        return;
      }
      if (t.hasAttribute('data-fshare')) { openShareCard(); return; }
      if (t.hasAttribute('data-fedit')) { openEditPost(); return; }
      if (t.hasAttribute('data-flike')) {
        if (!state.loggedIn) { setMsg('请先登录后再点赞', true); return; }
        try {
          var lr = await api('/api/forum/like', 'POST', { postId: Number(t.getAttribute('data-flike')) });
          if (state.post) { state.post.liked = !!lr.liked; state.post.likes = Number(lr.likes || 0); }
          renderDetail();
        } catch (ex) { setMsg('点赞失败：' + ex.message, true); }
        return;
      }
      if (t.hasAttribute('data-freport')) {
        var p = t.getAttribute('data-freport').split(':');
        state.report = { type: p[0], id: Number(p[1]) };
        renderDetail();
        return;
      }
      if (t.hasAttribute('data-fdel')) {
        var q = t.getAttribute('data-fdel').split(':');
        deleteOwn(q[0], Number(q[1]));
        return;
      }
      if (t.hasAttribute('data-fadm')) { doAction(t.getAttribute('data-fadm')); return; }
      if (t.hasAttribute('data-fremove')) {
        var idx = Number(t.getAttribute('data-fremove'));
        state.files.splice(idx, 1);
        renderPreviews(state.view === 'detail' ? '#forum-reply-preview' : '#forum-compose-preview');
        renderReplyTarget();
        return;
      }
    });
    page.addEventListener('change', function (e) {
      var el = e.target;
      if (!el) return;
      if (el.id === 'forum-compose-files' || el.id === 'forum-reply-files') {
        if (el.files && el.files.length) pickFiles([].slice.call(el.files));
        el.value = '';
        renderPreviews(el.id === 'forum-compose-files' ? '#forum-compose-preview' : '#forum-reply-preview');
      }
    });
  }

  window.szForumShow = function () {
    // 不先等 /me 回来：有缓存时立刻渲染上次的列表/帖子，网络请求在后台刷新
    var meP = loadMe();
    if (state.view === 'detail' && state.postId) {
      openDetail(state.postId, true);
    } else if (state.view === 'friends') {
      renderTop();
      if (window.szFriendsShow) { try { window.szFriendsShow(); } catch (e) {} }
    } else if (state.view === 'compose') {
      meP.then(function () { if (state.view === 'compose') renderCompose(); });
    } else if (state.view === 'admin') {
      openAdmin();
      meP.then(function () { if (state.view === 'admin') renderTop(); });
    } else if (state.view === 'mine') {
      renderMine();
      meP.then(function () { if (state.view === 'mine') renderTop(); });
    } else {
      loadList(true);
    }
    return meP;
  };
  // 供通知/好友跳转用
  function goForumMode() {
    var mb = document.querySelector('.mode-btn[data-mode="forum"]');
    if (mb && !mb.classList.contains('active')) { mb.click(); return false; }
    return true;
  }
  window.szForumOpenPost = function (id) {
    id = Number(id) || 0;
    if (!id) return;
    state.view = 'detail'; state.postId = id; state.post = null; state.replies = [];
    state.report = null; state.replyTo = null; state.files = [];
    if (!goForumMode()) return; // 切模式后 szForumShow 会按 state 打开详情
    openDetail(id);
  };
  window.szForumOpenFriends = function (serial) {
    state.view = 'friends'; state.report = null; state.replyTo = null; setMsg('');
    if (!goForumMode()) {
      setTimeout(function () { if (serial && window.szFriendsOpenChat) window.szFriendsOpenChat(serial); }, 450);
      return;
    }
    renderTop();
    if (window.szFriendsShow) { try { window.szFriendsShow(); } catch (e) {} }
    if (serial) setTimeout(function () { if (window.szFriendsOpenChat) window.szFriendsOpenChat(serial); }, 450);
  };
  window.szForumOpenAdmin = function () {
    state.view = 'admin';
    if (!goForumMode()) return;
    openAdmin();
  };
  window.szForumViewImage = function (list, index) { openViewer(list || [], Number(index) || 0); };
  // 版主/超管：未审核时有红点提醒（进 App 和每 60 秒刷新一次）
  try {
    setTimeout(refreshBadge, 2500);
    setInterval(function () { if (!document.hidden) refreshBadge(); }, 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshBadge(); });
  } catch (e) {}
})();
