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

  var SOURCES = [
    'https://raw.githubusercontent.com/chaowuanqing/steam-lows/main/version.json',
    'https://cdn.jsdelivr.net/gh/chaowuanqing/steam-lows@main/version.json',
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
      '有新版本 <b>v' + version + '</b>（当前 v' + current + '）· 到 GitHub Actions 下载最新 APK 覆盖安装';
  }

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
        if (data && data.name && newer(data.name, current)) show(data.name);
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
