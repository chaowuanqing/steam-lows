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
  var endpointEl = document.getElementById('tr-endpoint');
  var keyEl = document.getElementById('tr-key');
  var modelEl = document.getElementById('tr-model');
  var saveBtn = document.getElementById('tr-save');
  var cfgStatusEl = document.getElementById('tr-cfg-status');
  var crashBox = document.getElementById('tr-crash-box');
  var crashEl = document.getElementById('tr-crash');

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
    if (translate) {
      refresh();
    }
  }

  // 工具箱里的「史低雷达 / 屏幕翻译」子页由 dl-ui 的导航层调用
  window.szTranslatePage = function (on) {
    setMode(on ? 'translate' : 'tools');
  };

  switcher.addEventListener('click', function (e) {
    var b = e.target.closest('.mode-btn');
    if (b) setMode(b.dataset.mode === 'translate' ? 'translate' : 'tools');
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

  function loadConfig(p) {
    if (!endpointEl) return;
    p.getTranslateConfig()
      .then(function (c) {
        endpointEl.value = c.endpoint || '';
        modelEl.value = c.model || '';
        if (cfgStatusEl) {
          cfgStatusEl.textContent = c.hasKey
            ? '已填 Key：翻译走你的接口'
            : '未填 Key：用免费接口（每天约 1000 词，玩得多建议填 Key）';
        }
        if (keyEl) keyEl.placeholder = c.hasKey ? '已保存（留空=不改）' : 'sk-...';
      })
      .catch(function () {});
  }

  function loadRunLog(p) {
    if (!crashBox) return;
    p.getRunLog()
      .then(function (r) {
        var text = '';
        if (r && r.crash && r.crash.trim()) text += '【上次崩溃】\n' + r.crash.trim() + '\n\n';
        if (r && r.text && r.text.trim()) text += '【运行日志】\n' + r.text.trim();
        if (text) {
          crashBox.hidden = false;
          crashEl.textContent = text;
        } else {
          crashEl.textContent = '（还没有日志：先开始一次翻译再看）';
        }
      })
      .catch(function () {});
  }

  if (saveBtn) {
    saveBtn.addEventListener(      'click',
      guard(function (p) {
        var payload = {
          endpoint: endpointEl ? endpointEl.value.trim() : '',
          model: modelEl ? modelEl.value.trim() : '',
        };
        var typed = keyEl ? keyEl.value.trim() : '';
        if (typed) payload.apiKey = typed;
        p.setTranslateConfig(payload)
          .then(function () {
            if (cfgStatusEl) cfgStatusEl.textContent = '已保存';
            if (keyEl) keyEl.value = '';
            loadConfig(p);
          })
          .catch(function (e) {
            if (cfgStatusEl) cfgStatusEl.textContent = '保存失败：' + (e && e.message ? e.message : e);
          });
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

  // 只在展开时才去读原生（少一次页面打开时的原生调用，闪退概率更低）
  var cfgDetails = document.getElementById('tr-cfg');
  if (cfgDetails) {
    cfgDetails.addEventListener('toggle', function () {
      var p = plugin();
      if (cfgDetails.open && p) loadConfig(p);
    });
  }
  if (crashBox) {
    crashBox.addEventListener('toggle', function () {
      var p = plugin();
      if (crashBox.open && p) loadRunLog(p);
    });
  }

  // ---------- 翻译框位置（认哪一块 / 译文贴哪） ----------
  var lay = {
    details: document.getElementById('tr-layout'),
    top: document.getElementById('lay-top'),
    topV: document.getElementById('lay-top-v'),
    bottom: document.getElementById('lay-bottom'),
    bottomV: document.getElementById('lay-bottom-v'),
    left: document.getElementById('lay-left'),
    leftV: document.getElementById('lay-left-v'),
    right: document.getElementById('lay-right'),
    rightV: document.getElementById('lay-right-v'),
    mode: document.getElementById('lay-mode'),
    offset: document.getElementById('lay-offset'),
    offsetV: document.getElementById('lay-offset-v'),
    save: document.getElementById('lay-save'),
    preview: document.getElementById('lay-preview'),
    reset: document.getElementById('lay-reset'),
    status: document.getElementById('lay-status'),
  };

  var LAY_DEFAULT = { left: 4, top: 60, right: 96, bottom: 98, subtitleMode: 0, subtitleOffset: 0 };
  var LAY_PRESETS = {
    bottom: { left: 4, top: 60, right: 96, bottom: 98 },
    middle: { left: 4, top: 32, right: 96, bottom: 76 },
    top: { left: 4, top: 2, right: 96, bottom: 46 },
    full: { left: 2, top: 2, right: 98, bottom: 98 },
  };

  function layStatus(text, warn) {
    if (!lay.status) return;
    lay.status.textContent = text || '';
    lay.status.className = 'hint' + (warn ? ' warn' : '');
  }

  function layNum(el) {
    return el ? Number(el.value) : 0;
  }

  function paintLayLabels() {
    if (lay.topV) lay.topV.textContent = layNum(lay.top) + '%';
    if (lay.bottomV) lay.bottomV.textContent = layNum(lay.bottom) + '%';
    if (lay.leftV) lay.leftV.textContent = layNum(lay.left) + '%';
    if (lay.rightV) lay.rightV.textContent = layNum(lay.right) + '%';
    if (lay.offsetV) lay.offsetV.textContent = layNum(lay.offset) + '%';
  }

  function setLayUi(cfg) {
    if (!cfg) return;
    var c = {
      left: typeof cfg.left === 'number' ? cfg.left : LAY_DEFAULT.left,
      top: typeof cfg.top === 'number' ? cfg.top : LAY_DEFAULT.top,
      right: typeof cfg.right === 'number' ? cfg.right : LAY_DEFAULT.right,
      bottom: typeof cfg.bottom === 'number' ? cfg.bottom : LAY_DEFAULT.bottom,
      subtitleMode: typeof cfg.subtitleMode === 'number' ? cfg.subtitleMode : 0,
      subtitleOffset: typeof cfg.subtitleOffset === 'number' ? cfg.subtitleOffset : 0,
    };
    if (lay.left) lay.left.value = c.left;
    if (lay.top) lay.top.value = c.top;
    if (lay.right) lay.right.value = c.right;
    if (lay.bottom) lay.bottom.value = c.bottom;
    if (lay.mode) lay.mode.value = String(c.subtitleMode);
    if (lay.offset) lay.offset.value = c.subtitleOffset;
    paintLayLabels();
  }

  /** 从界面读数，顺手把非法组合掰回合法（宽高至少 5%） */
  function readLayUi() {
    var top = Math.min(95, Math.max(0, layNum(lay.top)));
    var bottom = Math.min(100, Math.max(5, layNum(lay.bottom)));
    var left = Math.min(95, Math.max(0, layNum(lay.left)));
    var right = Math.min(100, Math.max(5, layNum(lay.right)));
    if (bottom - top < 5) bottom = Math.min(100, top + 5);
    if (right - left < 5) right = Math.min(100, left + 5);
    return {
      left: left,
      top: top,
      right: right,
      bottom: bottom,
      subtitleMode: lay.mode ? Number(lay.mode.value) || 0 : 0,
      subtitleOffset: Math.min(40, Math.max(-40, layNum(lay.offset))),
    };
  }

  var LAY_MODE_TEXT = ['识别区域上方', '识别区域下方', '屏幕顶部', '屏幕底部'];

  function loadLayoutUi(p) {
    p.getLayout()
      .then(function (cfg) {
        setLayUi(cfg);
        layStatus('当前：' + (cfg.top + '%~' + cfg.bottom + '%') + ' · 译文在' +
          (LAY_MODE_TEXT[cfg.subtitleMode] || LAY_MODE_TEXT[0]));
      })
      .catch(function () {
        layStatus('读不到当前设置（先给悬浮窗权限）', true);
      });
  }

  function applyLayout(p) {
    var cfg = readLayUi();
    return p.setLayout(cfg)
      .then(function (saved) {
        setLayUi(saved);
        layStatus('已保存：识别 ' + saved.top + '%~' + saved.bottom + '% · 译文在' +
          (LAY_MODE_TEXT[saved.subtitleMode] || LAY_MODE_TEXT[0]));
      })
      .catch(function (e) {
        layStatus('保存失败：' + (e && e.message ? e.message : e), true);
      });
  }

  ['top', 'bottom', 'left', 'right', 'offset'].forEach(function (k) {
    if (lay[k]) lay[k].addEventListener('input', paintLayLabels);
  });

  Array.prototype.forEach.call(document.querySelectorAll('.lay-btn'), function (b) {
    b.addEventListener('click', function () {
      var preset = LAY_PRESETS[b.dataset.preset];
      if (!preset) return;
      if (lay.left) lay.left.value = preset.left;
      if (lay.top) lay.top.value = preset.top;
      if (lay.right) lay.right.value = preset.right;
      if (lay.bottom) lay.bottom.value = preset.bottom;
      paintLayLabels();
      layStatus('已套用「' + b.textContent + '」，点「保存并生效」或「预览」');
    });
  });

  if (lay.save) {
    lay.save.addEventListener('click', guard(function (p) {
      applyLayout(p);
    }));
  }

  if (lay.preview) {
    lay.preview.addEventListener('click', guard(function (p) {
      var cfg = readLayUi();
      layStatus('先保存，再画预览框…');
      p.setLayout(cfg)
        .then(function () {
          setLayUi(readLayUi());
          return p.previewLayout({ subtitleMode: cfg.subtitleMode, subtitleOffset: cfg.subtitleOffset });
        })
        .then(function () {
          layStatus('屏幕上会出现两个虚线框（蓝=识别区域，绿=译文位置），5 秒后消失');
        })
        .catch(function (e) {
          layStatus('预览失败：' + (e && e.message ? e.message : e) + '（先给悬浮窗权限）', true);
        });
    }));
  }

  if (lay.reset) {
    lay.reset.addEventListener('click', guard(function (p) {
      setLayUi(LAY_DEFAULT);
      applyLayout(p);
    }));
  }

  if (lay.details) {
    lay.details.addEventListener('toggle', function () {
      var p = plugin();
      if (lay.details.open && p) loadLayoutUi(p);
    });
  }

  if (location.hash === '#translate') setMode('translate');
})();
