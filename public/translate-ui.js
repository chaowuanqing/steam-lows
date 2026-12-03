/* 屏幕翻译页：挂在「屏幕翻译」页签下，和其他页签同级。
 * 只有在 APK 里（Capacitor 注入 ScreenLingo 插件）才真的能用；网页版会提示去装 App。
 */
(function () {
  'use strict';

  var page = document.getElementById('tr-page');
  if (!page) return;

  var stepsEl = document.getElementById('tr-steps');
  var statusEl = document.getElementById('tr-status');
  var startBtn = document.getElementById('tr-start');
  var stopBtn = document.getElementById('tr-stop');
  var capBtn = document.getElementById('tr-cap');
  var capStopBtn = document.getElementById('tr-cap-stop');

  function plugin() {
    return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo) || null;
  }

  function setStatus(text, warn) {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.className = 'hint' + (warn ? ' warn' : '');
  }

  function row(ok, label, actionText, onAction) {
    var li = document.createElement('li');
    li.className = 'tr-step' + (ok ? ' ok' : '');
    var mark = document.createElement('i');
    mark.className = 'tr-mark';
    mark.textContent = ok ? '✓' : '✗';
    var span = document.createElement('span');
    span.textContent = label;
    li.appendChild(mark);
    li.appendChild(span);
    if (actionText) {
      var b = document.createElement('button');
      b.className = 'btn ghost tr-act';
      b.textContent = actionText;
      b.addEventListener('click', onAction);
      li.appendChild(b);
    }
    return li;
  }

  function refresh() {
    if (!stepsEl) return;
    stepsEl.innerHTML = '';

    var p = plugin();
    if (!p) {
      setStatus('网页版没有这个能力：屏幕翻译要读别的应用，只能在 App 里用。', true);
      [startBtn, stopBtn, capBtn, capStopBtn].forEach(function (b) {
        if (b) b.disabled = true;
      });
      return;
    }

    p.status()
      .then(function (st) {
        stepsEl.appendChild(
          row(
            !!st.accessibility,
            st.accessibility ? '无障碍服务已开启' : '无障碍服务未开启',
            '去开启',
            function () {
              p.openAccessibilitySettings();
            }
          )
        );
        stepsEl.appendChild(
          row(
            !!st.overlay,
            st.overlay ? '悬浮窗权限已给' : '悬浮窗权限未给（截屏模式必须）',
            '去授权',
            function () {
              p.openOverlaySettings();
            }
          )
        );

        if (startBtn) startBtn.disabled = !st.accessibility;
        if (stopBtn) stopBtn.disabled = !st.running;
        if (capBtn) capBtn.disabled = !st.overlay || !!st.capturing;
        if (capStopBtn) capStopBtn.disabled = !st.capturing;

        var lines = [];
        if (st.running) lines.push('无障碍翻译进行中');
        if (st.capturing) {
          var r = st.region || {};
          lines.push('截屏翻译进行中（区域 ' + r.left + '–' + r.right + '% / ' + r.top + '–' + r.bottom + '%）');
        }
        if (!lines.length) lines.push('准备就绪');
        setStatus(lines.join('；'));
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

  if (startBtn) {
    startBtn.addEventListener(
      'click',
      guard(function (p) {
        setStatus('启动中…');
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

  if (capBtn) {
    capBtn.addEventListener(
      'click',
      guard(function (p) {
        setStatus('等系统授权…');
        p.requestCapture()
          .then(function () {
            setStatus('已开始：切到游戏里试试（译文会出现在对话框下方）');
            setTimeout(refresh, 800);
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

  // 页签切换：进入翻译页时显示，离开时隐藏列表区
  var listNodes = ['.stats', '.toolbar', '#grid', '#empty', '.sentinel', '#btn-more'];
  function showPage(on) {
    page.hidden = !on;
    listNodes.forEach(function (sel) {
      var el = document.querySelector(sel);
      if (el) el.style.display = on ? 'none' : '';
    });
    if (on) refresh();
  }

  window.addEventListener('app:tab', function (e) {
    showPage(e.detail === 'translate');
  });

  // 直接带着 #translate 进来
  if (location.hash === '#translate') showPage(true);
})();
