/* 屏幕翻译面板：只有在 APK 里（Capacitor 注入 ScreenLingo 插件）才真的能用。
 * 网页版会显示「请在 App 内使用」。
 */
(function () {
  'use strict';

  var plugin = function () {
    return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo) || null;
  };

  var btn = document.getElementById('btn-translate');
  var panel = document.getElementById('translate-panel');
  if (!btn || !panel) return;

  var stepsEl = document.getElementById('tr-steps');
  var statusEl = document.getElementById('tr-status');
  var startBtn = document.getElementById('tr-start');
  var stopBtn = document.getElementById('tr-stop');
  var capBtn = document.getElementById('tr-cap');
  var capStopBtn = document.getElementById('tr-cap-stop');

  function open() {
    panel.hidden = false;
    refresh();
  }

  function close() {
    panel.hidden = true;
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
    var p = plugin();
    if (!stepsEl) return;
    stepsEl.innerHTML = '';

    if (!p) {
      setStatus('网页版没有这个能力：屏幕翻译要读别的应用，只能在 APK 里用。', true);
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
        if (!lines.length) {
          lines.push(st.overlay || st.accessibility ? '准备就绪' : '先把无障碍或悬浮窗权限打开');
        }
        setStatus(lines.join('；'));
      })
      .catch(function (e) {
        setStatus('读不到状态：' + (e && e.message ? e.message : e), true);
      });
  }

  btn.addEventListener('click', open);
  panel.addEventListener('click', function (e) {
    if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-close-translate')) close();
  });

  function guard(fn) {
    return function () {
      var p = plugin();
      if (!p) return;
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
})();
