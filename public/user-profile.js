/* 用户主页：点任意头像打开；显示等级/名字/编号 + 最近帖子、点赞、评论、作品清单（可被对方关闭展示） */
(function () {
  'use strict';
  var API = 'https://suizhi-relay.pages.dev';
  try { var ov = localStorage.getItem('steam-lows.accountApi'); if (ov) API = ov; } catch (e) {}
  API = String(API).replace(/\/+$/, '');
  function $(s) { return document.querySelector(s); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function getAcc() { try { var a = JSON.parse(localStorage.getItem('steam-lows.account') || 'null'); return a && a.token ? a : null; } catch (e) { return null; } }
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
  function ensure() {
    var o = $('#user-profile-overlay');
    if (o) return o;
    o = document.createElement('div');
    o.id = 'user-profile-overlay';
    o.className = 'user-profile-overlay';
    o.hidden = true;
    o.innerHTML = '<div class="user-profile-card"><button class="user-profile-close" type="button" aria-label="关闭">×</button><div id="user-profile-body"><p class="hint">读取中…</p></div></div>';
    document.body.appendChild(o);
    o.addEventListener('click', function (e) { if (e.target === o) o.hidden = true; });
    var x = o.querySelector('.user-profile-close');
    if (x) x.addEventListener('click', function () { o.hidden = true; });
    return o;
  }
  function postList(arr, emptyText) {
    if (!arr || !arr.length) return '<p class="hint">' + esc(emptyText) + '</p>';
    return '<div class="up-list">' + arr.map(function (p) {
      return '<button class="up-item" type="button" data-up-post="' + esc(p.id) + '">' +
        '<b>' + esc(p.title || ('帖子 #' + p.id)) + '</b>' +
        '<small>' + (p.content ? esc(String(p.content).slice(0, 70)) : '') + '</small>' +
        '<span>' + timeAgo(p.createdAt || p.likedAt) + ' · ♥ ' + (p.likes || 0) + ' · ' + (p.replyCount || 0) + ' 回复</span></button>';
    }).join('') + '</div>';
  }
  function commentList(arr) {
    if (!arr || !arr.length) return '<p class="hint">还没有评论</p>';
    return '<div class="up-list">' + arr.map(function (c) {
      return '<button class="up-item" type="button" data-up-post="' + esc(c.postId) + '">' +
        '<b>回复：' + esc(c.postTitle || ('帖子 #' + c.postId)) + '</b>' +
        '<small>' + esc(String(c.content || '').slice(0, 90)) + '</small>' +
        '<span>' + timeAgo(c.createdAt) + '</span></button>';
    }).join('') + '</div>';
  }
  function worksList(arr) {
    if (!arr || !arr.length) return '<p class="hint">作品清单是空的</p>';
    return '<div class="up-works">' + arr.map(function (w, i) {
      var cov = String(w.cover || '');
      if (/^https?:\/\//.test(cov) && /vndb\.org/.test(cov)) cov = 'https://suizhi-relay.pages.dev/api/img?u=' + encodeURIComponent(cov);
      return '<div class="up-work"><span class="up-work-seq">#' + (i + 1) + '</span>' +
        (cov ? '<img loading="lazy" src="' + esc(cov) + '" alt="">' : '<span class="up-work-noimg">?</span>') +
        '<span class="up-work-main"><b>' + esc(w.zh || w.title || w.id) + '</b>' +
        '<small>' + esc([w.dev || '', w.status === 'want' ? '想玩' : w.status === 'playing' ? '在玩' : w.status === 'done' ? '玩过' : (w.status === 'allclear' ? '全线通关' : ''), w.rating ? w.rating + ' 星' : ''].filter(Boolean).join(' · ')) + '</small></span></div>';
    }).join('') + '</div>';
  }
  async function openUserProfile(serial) {
    serial = Number(serial) || 0;
    if (!serial) return;
    var o = ensure();
    var body = o.querySelector('#user-profile-body');
    o.hidden = false;
    body.innerHTML = '<p class="hint">读取用户主页…</p>';
    try {
      var headers = {};
      var a = getAcc();
      if (a && a.token) headers.Authorization = 'Bearer ' + a.token;
      var r = await fetch(API + '/api/user/profile?serial=' + serial + '&_=' + Date.now(), { headers: headers });
      var d = await r.json().catch(function () { return null; });
      if (!r.ok || !d || d.error) throw new Error((d && d.error) || ('HTTP ' + r.status));
      var u = d.user || {};
      var h = '<div class="up-head">' +
        (u.avatar ? '<img class="up-avatar" src="' + esc(u.avatar) + '" alt="">' : '<span class="up-avatar up-avatar-empty">' + esc(String(u.name || '?').slice(0, 1)) + '</span>') +
        '<div class="up-head-main"><b class="up-name">' + esc(u.name || ('用户 #' + serial)) + '</b>' +
        '<span class="up-meta">编号 #' + esc(u.serial || serial) + ' · Lv.' + (u.level || 1) + ' ' + esc(u.levelName || '') + (u.role && u.role !== 'user' ? ' · ' + esc(u.role === 'owner' ? '超管' : '版主') : '') + '</span></div></div>';
      h += '<div class="up-sec"><b>最近发过的帖子</b>' + (d.hidden && d.hidden.posts ? '<p class="hint">对方关闭了帖子展示</p>' : postList(d.posts, '还没有发过帖子')) + '</div>';
      h += '<div class="up-sec"><b>点赞的帖子</b>' + (d.hidden && d.hidden.likes ? '<p class="hint">对方关闭了点赞展示</p>' : postList(d.likes, '还没有点赞过帖子')) + '</div>';
      h += '<div class="up-sec"><b>评论过的帖子</b>' + (d.hidden && d.hidden.comments ? '<p class="hint">对方关闭了评论展示</p>' : commentList(d.comments)) + '</div>';
      h += '<div class="up-sec"><b>作品清单</b>' + (d.hidden && d.hidden.works ? '<p class="hint">对方关闭了作品清单展示</p>' : worksList(d.works)) + '</div>';
      if (d.isMe) h += '<p class="hint">这是你自己的主页；这些展示项可在「我的 → 账号 → 主页展示」里开关。</p>';
      body.innerHTML = h;
      Array.prototype.forEach.call(body.querySelectorAll('[data-up-post]'), function (b) {
        b.addEventListener('click', function () {
          var pid = Number(b.getAttribute('data-up-post')) || 0;
          o.hidden = true;
          if (window.szForumOpenPost) window.szForumOpenPost(pid);
        });
      });
      Array.prototype.forEach.call(body.querySelectorAll('img'), function (im) { im.onerror = function () { im.style.display = 'none'; }; });
    } catch (e) {
      body.innerHTML = '<p class="hint warn">读取主页失败：' + esc(e.message) + '</p>';
    }
  }
  window.szOpenUserProfile = openUserProfile;
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('[data-user-profile]') : null;
    if (!a) return;
    var s = Number(a.getAttribute('data-user-profile'));
    if (!s) return;
    e.preventDefault();
    e.stopPropagation();
    openUserProfile(s);
  }, true);
})();
