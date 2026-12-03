/* 开幕动画：首次进入显示一次，点任意处/按任意键可跳过 */
(function () {
  'use strict';

  var el = document.getElementById('splash');
  if (!el) return;

  var KEY = 'steam-lows.splash.v1';
  var force = /[?&]splash=1/.test(location.search);
  var skip = false;
  try {
    skip = sessionStorage.getItem(KEY) === '1';
  } catch (e) {}

  if (skip && !force) {
    el.parentNode && el.parentNode.removeChild(el);
    return;
  }

  var done = false;
  var timer = null;

  function finish() {
    if (done) return;
    done = true;
    if (timer) clearTimeout(timer);
    try {
      sessionStorage.setItem(KEY, '1');
    } catch (e) {}
    el.classList.add('hide');
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 600);
    document.removeEventListener('keydown', finish);
  }

  el.hidden = false;

  // 老版本 WebView 对 position:fixed 的兜底：直接给像素尺寸，
  // 免得屏幕尺寸还没确定时开屏图只画左上角一块。
  function fit() {
    var w = document.documentElement.clientWidth || window.innerWidth || 0;
    var h = document.documentElement.clientHeight || window.innerHeight || 0;
    if (w > 0) el.style.width = w + 'px';
    if (h > 0) el.style.height = h + 'px';
    el.style.top = '0px';
    el.style.left = '0px';
  }
  fit();
  window.addEventListener('resize', fit);
  // 进度条走完（约 1.9s）+ 一点余量
  timer = setTimeout(finish, 2300);
  el.addEventListener('click', finish, { once: true });
  el.addEventListener('touchstart', finish, { once: true, passive: true });
  document.addEventListener('keydown', finish);
})();
