/* 屏幕翻译页（与「史低雷达」同级的一个页面）。
 * 只有在 APK 里（Capacitor 注入 ScreenLingo 插件）才真的能用。
 */
(function () {
  'use strict';

  var page = document.getElementById('tr-page');
  var switcher = document.getElementById('mode-switch');
  if (!page || !switcher) return;

  var permEl = document.getElementById('tr-perm');
  var statusEl = document.getElementById('tr-status');
  var stepsEl = document.getElementById('tr-steps');
  var startBtn = document.getElementById('tr-start');
  var stopBtn = document.getElementById('tr-stop');
  var capBtn = document.getElementById('tr-cap');
  var capStopBtn = document.getElementById('tr-cap-stop');

  var DEALS_NODES = ['.tabs', '.toolbar', '.stats', '#grid', '#empty', '.sentinel', '#btn-more', '#notice'];
  var TOP_NODES = ['#btn-export', '#btn-refresh', '#btn-settings'];

  function plugin() {
    return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo) || null;
  }

  function setStatus(text, warn) {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.className = 'hint' + (warn ? ' warn' : '');
  }

  function setPerm(text, ok, action) {
    if (!permEl) return;
    permEl.className = 'tr-perm' + (ok ? ' ok' : '');
    permEl.innerHTML = '';
    var dot = document.createElement('i');
    dot.className = 'tr-dot';
    var span = document.createElement('span');
    span.textContent = text;
    permEl.appendChild(dot);
    permEl.appendChild(span);
    if (!ok && action) {
      var b = document.createElement('button');
      b.className = 'btn ghost tr-act';
      b.textContent = '去授权';
      b.addEventListener('click', action);
      permEl.appendChild(b);
    }
  }

  function setMode(mode) {
    var translate = mode === 'translate';
    page.hidden = !translate;
    DEALS_NODES.forEach(function (sel) {
      var el = document.querySelector(sel);
      if (el) el.style.display = translate ? 'none' : '';
    });
    TOP_NODES.forEach(function (sel) {
      var el = document.querySelector(sel);
      if (el) el.style.display = translate ? 'none' : '';
    });
    Array.prototype.forEach.call(switcher.querySelectorAll('.mode-btn'), function (b) {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
    if (translate) refresh();
  }

  switcher.addEventListener('click', function (e) {
    var b = e.target.closest('.mode-btn');
    if (b) setMode(b.dataset.mode);
  });

  function refresh() {
    var p = plugin();
    if (stepsEl) stepsEl.innerHTML = '';

    if (!p) {
      setPerm('当前不是 App 环境', false);
      setStatus('屏幕翻译要读别的应用，只能在 App 里用。', true);
      [startBtn, stopBtn, capBtn, capStopBtn].forEach(function (b) {
        if (b) b.disabled = true;
      });
      return;
    }

    p.status()
      .then(function (st) {
        setPerm(
          st.overlay ? '悬浮窗权限已给' : '需要「显示在其他应用上层」',
          !!st.overlay,
          function () {
            p.openOverlaySettings();
          }
        );

        if (capBtn) capBtn.disabled = !st.overlay || !!st.capturing;
        if (capStopBtn) capStopBtn.disabled = !st.capturing;
        if (startBtn) startBtn.disabled = !st.accessibility;
        if (stopBtn) stopBtn.disabled = !st.running;

        if (stepsEl) {
          var li1 = document.createElement('li');
          li1.className = 'tr-step' + (st.accessibility ? ' ok' : '');
          li1.innerHTML = '<i class="tr-mark">' + (st.accessibility ? '✓' : '✗') + '</i><span>无障碍服务'
            + (st.accessibility ? '已开启' : '未开启') + '</span>';
          if (!st.accessibility) {
            var b = document.createElement('button');
            b.className = 'btn ghost tr-act';
            b.textContent = '去开启';
            b.addEventListener('click', function () {
              p.openAccessibilitySettings();
            });
            li1.appendChild(b);
          }
          stepsEl.appendChild(li1);
        }

        var info = [];
        if (st.capturing) info.push('识别中 · ' + (st.debug || ''));
        else if (st.running) info.push('无障碍翻译中');
        else info.push('未开始');
        setStatus(info.join(''));
      })
      .catch(function (e) {
        setStatus('读不到状态：' + (e && e.message ? e.message : e), true);
      });
  }

  function guard(fn) {
    return function () {
      var p = plugin();
      if (!p) {
        setStatus('只能在 App 里用', true);
        return;
      }
      fn(p);
    };
  }

  if (capBtn) {
    capBtn.addEventListener(
      'click',
      guard(function (p) {
        setStatus('等系统授权…');
        p.requestCapture()
          .then(function () {
            setStatus('已开始，切到游戏里看看');
            setTimeout(refresh, 900);
            // 边用边刷新状态，方便看到「抓到几帧 / 认出几行」
            var timer = setInterval(function () {
              if (page.hidden) return clearInterval(timer);
              refresh();
            }, 2500);
          })
          .catch(function (e) {
            setStatus((e && e.message) || '启动失败', true);
          });
      })
    );
  }

  if (capStopBtn) {
    capStopBtn.addEventListener(
      'click',
      guard(function (p) {
        p.stopCapture()
          .then(refresh)
          .catch(refresh);
      })
    );
  }

  if (startBtn) {
    startBtn.addEventListener(
      'click',
      guard(function (p) {
        p.start()
          .then(refresh)
          .catch(function (e) {
            setStatus((e && e.message) || '启动失败', true);
          });
      })
    );
  }

  if (stopBtn) {
    stopBtn.addEventListener(
      'click',
      guard(function (p) {
        p.stop()
          .then(refresh)
          .catch(refresh);
      })
    );
  }

  if (location.hash === '#translate') setMode('translate');
})();
