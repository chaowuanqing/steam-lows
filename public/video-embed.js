/* 视频链接 → 可播放视频：论坛自动嵌入 + 工具箱「链接转视频」共用 */
(function () {
  'use strict';
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function parseVideoUrl(raw) {
    var s = String(raw || '').trim();
    if (!/^(https?:)?\/\//i.test(s)) return null;
    var full = s.indexOf('//') === 0 ? 'https:' + s : s;
    var u;
    try { u = new URL(full); } catch (e) { return null; }
    var host = u.hostname.toLowerCase().replace(/^www\./, '');
    var path = u.pathname || '';
    var q = u.searchParams || new URLSearchParams(u.search);
    // 直接视频文件
    if (/\.(mp4|webm|m3u8|ogv|ogg|mov)(\?|#|$)/i.test(path)) {
      return { type: 'video', src: full };
    }
    // B 站：BV / av
    if (/(^|\.)bilibili\.com$/.test(host)) {
      var bv = (path.match(/\/video\/(BV[0-9A-Za-z]+)/) || [])[1] || q.get('bvid') || '';
      var av = (path.match(/\/video\/av(\d+)/i) || [])[1] || q.get('aid') || '';
      if (bv) return { type: 'iframe', src: 'https://player.bilibili.com/player.html?bvid=' + encodeURIComponent(bv) + '&page=1&high_quality=1&danmaku=0', title: 'Bilibili 视频' };
      if (av) return { type: 'iframe', src: 'https://player.bilibili.com/player.html?aid=' + encodeURIComponent(av) + '&page=1&high_quality=1&danmaku=0', title: 'Bilibili 视频' };
      return null;
    }
    // YouTube
    if (host === 'youtu.be') {
      var yid = path.replace(/^\/+/, '').split('/')[0];
      if (/^[A-Za-z0-9_-]{6,20}$/.test(yid)) return { type: 'iframe', src: 'https://www.youtube.com/embed/' + encodeURIComponent(yid), title: 'YouTube 视频' };
    }
    if (/(^|\.)youtube\.com$/.test(host) || /(^|\.)youtube-nocookie\.com$/.test(host)) {
      var yid2 = q.get('v') || (path.match(/\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{6,20})/) || [])[1] || '';
      if (yid2) return { type: 'iframe', src: 'https://www.youtube.com/embed/' + encodeURIComponent(yid2), title: 'YouTube 视频' };
    }
    // Vimeo
    if (/(^|\.)vimeo\.com$/.test(host)) {
      var vid = (path.match(/\/(\d{5,})/) || [])[1] || '';
      if (vid) return { type: 'iframe', src: 'https://player.vimeo.com/video/' + encodeURIComponent(vid), title: 'Vimeo 视频' };
    }
    // 腾讯视频
    if (/(^|\.)v\.qq\.com$/.test(host)) {
      var tvid = (path.match(/\/x\/page\/([A-Za-z0-9]+)\.html/) || [])[1] || q.get('vid') || '';
      if (tvid) return { type: 'iframe', src: 'https://v.qq.com/txp/iframe/player.html?vid=' + encodeURIComponent(tvid), title: '腾讯视频' };
    }
    // 优酷
    if (/(^|\.)youku\.com$/.test(host)) {
      var yku = (path.match(/\/id_([A-Za-z0-9=_-]+)/) || [])[1] || (path.match(/embed\/([A-Za-z0-9=_-]+)/) || [])[1] || '';
      if (yku) return { type: 'iframe', src: 'https://player.youku.com/embed/' + encodeURIComponent(yku), title: '优酷视频' };
    }
    // Dailymotion
    if (/(^|\.)dailymotion\.com$/.test(host)) {
      var dmid = (path.match(/\/video\/([A-Za-z0-9]+)/) || [])[1] || (path.match(/\/embed\/video\/([A-Za-z0-9]+)/) || [])[1] || '';
      if (dmid) return { type: 'iframe', src: 'https://www.dailymotion.com/embed/video/' + encodeURIComponent(dmid), title: 'Dailymotion 视频' };
    }
    return null;
  }
  function embedHTML(v) {
    if (!v) return '';
    if (v.type === 'video') {
      return '<div class="forum-embed"><video class="forum-video" controls playsinline webkit-playsinline preload="metadata" src="' + esc(v.src) + '"></video></div>';
    }
    return '<div class="forum-embed"><iframe src="' + esc(v.src) + '" title="' + esc(v.title || '视频') + '" loading="lazy" frameborder="0" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="no-referrer"></iframe></div>';
  }
  /* 把文字换行、链接都处理掉；视频链接在下面追加播放器 */
  function contentWithVideo(text) {
    var lines = String(text == null ? '' : text).split('\n');
    var re = /https?:\/\/[^\s<>"']+/g;
    return lines.map(function (line) {
      var out = '';
      var embeds = [];
      var last = 0;
      var m;
      while ((m = re.exec(line))) {
        out += esc(line.slice(last, m.index));
        var raw = m[0];
        try {
          var v = parseVideoUrl(raw);
          out += '<a href="' + esc(raw) + '" target="_blank" rel="noopener">' + esc(raw) + '</a>';
          if (v) embeds.push(embedHTML(v));
        } catch (e) { out += esc(raw); }
        last = m.index + raw.length;
      }
      out += esc(line.slice(last));
      if (embeds.length) out += '<div class="forum-embeds">' + embeds.join('') + '</div>';
      return out;
    }).join('<br>');
  }
  window.szVideoParse = parseVideoUrl;
  window.szVideoEmbedHTML = function (url) {
    var v = parseVideoUrl(url);
    return v ? embedHTML(v) : '';
  };
  window.szContentWithVideo = contentWithVideo;

  function bindTool() {
    var input = document.getElementById('tl-url');
    var btn = document.getElementById('tl-go');
    var msg = document.getElementById('tl-msg');
    var out = document.getElementById('tl-result');
    if (!input || !btn || !out) return;
    function go() {
      var url = String(input.value || '').trim();
      if (!url) { if (msg) { msg.textContent = '先粘贴一个视频链接'; msg.className = 'hint warn'; } return; }
      if (!/^(https?:)?\/\//i.test(url)) { if (msg) { msg.textContent = '链接要以 http:// 或 https:// 开头'; msg.className = 'hint warn'; } return; }
      var html = window.szVideoEmbedHTML(url);
      if (!html) {
        if (msg) { msg.textContent = '没认出这个视频链接。支持 B 站 BV/av、YouTube、腾讯视频、优酷、Vimeo、Dailymotion，以及以 .mp4/.webm 等结尾的直链。'; msg.className = 'hint warn'; }
        out.innerHTML = '';
        return;
      }
      if (msg) { msg.textContent = '已转换，可直接播放'; msg.className = 'hint'; }
      out.innerHTML = html;
    }
    btn.addEventListener('click', go);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindTool);
  else bindTool();
})();
