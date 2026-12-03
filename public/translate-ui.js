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
    if (!ok && actionText) {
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
      setStatus('网页版没有这个能力：屏幕翻译要读取别的应用，只能在 APK 里用。', true);
      if (startBtn) startBtn.disabled = true;
      if (stopBtn) stopBtn.disabled = true;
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
            st.overlay ? '悬浮窗权限已给' : '悬浮窗权限未给',
            '去授权',
            function () {
              p.openOverlaySettings();
            }
          )
        );
        var ready = !!st.accessibility;
        if (startBtn) startBtn.disabled = !ready;
        if (stopBtn) stopBtn.disabled = !st.running;
        setStatus(
          st.running
            ? '正在翻译：切到别的应用试试（这一版只处理标准控件文字，游戏画面等 OCR 版本）'
            : ready
            ? '准备就绪，点「开始」'
            : '先把无障碍服务打开',
          false
        );
      })
      .catch(function (e) {
        setStatus('读不到状态：' + (e && e.message ? e.message : e), true);
      });
  }

  btn.addEventListener('click', open);
  panel.addEventListener('click', function (e) {
    if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-close-translate')) close();
  });

  if (startBtn) {
    startBtn.addEventListener('click', function () {
      var p = plugin();
      if (!p) return;
      setStatus('启动中…');
      p.start()
        .then(function () {
          refresh();
        })
        .catch(function (e) {
          setStatus((e && e.message) || '启动失败', true);
        });
    });
  }

  if (stopBtn) {
    stopBtn.addEventListener('click', function () {
      var p = plugin();
      if (!p) return;
      p.stop()
        .then(function () {
          refresh();
        })
        .catch(function () {
          refresh();
        });
    });
  }
})();
