/* 检查有没有新版本：拉仓库里的 version.json，比当前版本新就在顶部提示。
 * 两个源，raw.githubusercontent 在国内常被墙，所以加了 jsDelivr 兜底。
 */
(function () {
  'use strict';

  var bar = document.getElementById('update-bar');
  if (!bar) return;

  var verEl = document.querySelector('.ver');
  var current = verEl ? (verEl.textContent || '').replace(/^v/i, '').trim() : '';
  if (!current) return;

  // 源按「国内能不能通」排序：Pages 和 App 自己拉数据同一个域名（最稳），
  // 其次 jsDelivr，最后 raw.githubusercontent（国内常被墙）。
  var SOURCES = [
    'https://suizhi-web.pages.dev/version.json',
    'https://chaowuanqing.github.io/steam-lows/version.json',
    'https://cdn.jsdelivr.net/gh/chaowuanqing/steam-lows@main/version.json',
    'https://raw.githubusercontent.com/chaowuanqing/steam-lows/main/version.json',
  ];

  function parse(v) {
    return String(v || '')
      .replace(/^v/i, '')
      .split('.')
      .map(function (x) {
        return parseInt(x, 10) || 0;
      });
  }

  function newer(remote, local) {
    var a = parse(remote);
    var b = parse(local);
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      var x = a[i] || 0;
      var y = b[i] || 0;
      if (x > y) return true;
      if (x < y) return false;
    }
    return false;
  }

  function show(version) {
    bar.hidden = false;
    bar.innerHTML =
      '有新版本 <b>v' + version + '</b>（当前 v' + current + '）· 到 QQ 群 <b>913371373</b> 下最新安装包，覆盖安装即可';
  }

  // 每个源最多等 6 秒；某个源挂了就换下一个
  function tryFetch(index) {
    if (index >= SOURCES.length) return;
    var done = false;
    var timer = setTimeout(function () {
      if (!done) tryFetch(index + 1);
    }, 6000);

    fetch(SOURCES[index], { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        done = true;
        clearTimeout(timer);
        if (!data || !data.name) return;
        // 已经有人先拿到结果并显示了就别重复改
        if (!bar.hidden) return;
        // 只提示「已经做完发布」的版本：version.json 里 released 不为 true 的（开发中的版本）一律不提示
        if (data.released !== true) return;
        if (newer(data.name, current)) show(data.name);
      })
      .catch(function () {
        done = true;
        clearTimeout(timer);
        tryFetch(index + 1);
      });
  }

  // 进 App 后过 3 秒再查，别和首屏数据抢带宽
  setTimeout(function () {
    tryFetch(0);
  }, 3000);
})();
