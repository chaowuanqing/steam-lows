/* 识图页：上传图片 → 认出它出自哪部 galgame（支持同人图/二创/P图）。
 *
 * 反查服务（SauceNAO / IQDB / 视觉模型）都没有 CORS 头，浏览器不能直连，
 * 所以要走一个中转：优先用设置里填的 Worker 地址，其次用本地 node 服务的 /api/image-search。
 */
(function () {
  'use strict';

  var page = document.getElementById('img-page');
  var switcher = document.getElementById('mode-switch');
  var drop = document.getElementById('img-drop');
  var fileInput = document.getElementById('img-file');
  var preview = document.getElementById('img-preview');
  var hint = document.getElementById('img-hint');
  var statusEl = document.getElementById('img-status');
  var resultEl = document.getElementById('img-result');
  var goBtn = document.getElementById('img-go');
  var clearBtn = document.getElementById('img-clear');
  var proxyEl = document.getElementById('img-proxy');
  var proxySave = document.getElementById('img-proxy-save');
  var modeEl = document.getElementById('img-mode');
  if (!page || !drop) return;

  var LS_PROXY = 'steam-lows.imageProxy';
  var LS_MODE = 'steam-lows.imageMode';
  var DEALS_NODES = ['.tabs', '.toolbar', '.stats', '#grid', '#empty', '.sentinel', '#btn-more', '#notice', '.foot'];
  var TOP_NODES = ['#btn-export', '#btn-refresh', '#btn-settings'];

  var currentBlob = null;
  var busy = false;

  function setStatus(text, warn) {
    statusEl.textContent = text || '';
    statusEl.className = 'hint' + (warn ? ' warn' : '');
  }

  // 内置的识图中转服务（Netlify Function）。用户清空设置时回落到它。
  var DEFAULT_PROXY = 'https://suizhi-image-fn.netlify.app/api/identify';

  function apiBase() {
    try {
      var v = (localStorage.getItem(LS_PROXY) || '').trim().replace(/\/+$/, '');
      return v || DEFAULT_PROXY;
    } catch (e) {
      return DEFAULT_PROXY;
    }
  }

  // ---------- 页面切换 ----------
  switcher.addEventListener('click', function (e) {
    var btn = e.target.closest('.mode-btn');
    if (!btn) return;
    var isImage = btn.dataset.mode === 'image';
    page.hidden = !isImage;
    if (isImage) {
      // translate-ui.js 的 setMode 会把列表区显示出来，这里再盖回去
      DEALS_NODES.forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.style.display = 'none';
      });
      TOP_NODES.forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.style.display = 'none';
      });
    }
  });

  // ---------- 选图 ----------
  function showFile(file) {
    if (!file || !/^image\//.test(file.type)) {
      setStatus('请选一张图片', true);
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setStatus('图片太大了（>12MB），换一张小点的', true);
      return;
    }
    compress(file)
      .then(function (blob) {
        currentBlob = blob;
        preview.src = URL.createObjectURL(blob);
        preview.hidden = false;
        hint.hidden = true;
        setStatus('已选好，点「识别」');
        resultEl.innerHTML = '';
      })
      .catch(function () {
        setStatus('读取图片失败', true);
      });
  }

  /** 压到长边 1600、JPEG 0.85：上传快，识别精度也够 */
  function compress(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var max = 1600;
        var w = img.width;
        var h = img.height;
        var scale = Math.min(1, max / Math.max(w, h));
        var cw = Math.round(w * scale);
        var ch = Math.round(h * scale);
        var canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        canvas.getContext('2d').drawImage(img, 0, 0, cw, ch);
        canvas.toBlob(
          function (blob) {
            blob ? resolve(blob) : reject(new Error('压缩失败'));
          },
          'image/jpeg',
          0.85
        );
      };
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    });
  }

  drop.addEventListener('click', function () {
    fileInput.click();
  });

  fileInput.addEventListener('change', function () {
    if (fileInput.files && fileInput.files[0]) showFile(fileInput.files[0]);
  });

  ['dragenter', 'dragover'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) {
      e.preventDefault();
      drop.classList.add('over');
    });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) {
      e.preventDefault();
      drop.classList.remove('over');
    });
  });
  drop.addEventListener('drop', function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) showFile(f);
  });

  // 直接粘贴
  document.addEventListener('paste', function (e) {
    if (page.hidden) return;
    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.indexOf('image') === 0) {
        var f = items[i].getAsFile();
        if (f) {
          showFile(f);
          e.preventDefault();
          return;
        }
      }
    }
  });

  clearBtn.addEventListener('click', function () {
    currentBlob = null;
    preview.hidden = true;
    preview.removeAttribute('src');
    hint.hidden = false;
    resultEl.innerHTML = '';
    setStatus('');
  });

  // ---------- 识别 ----------
  /** auto = 反查 + 模型并行；vision = 只问模型（快，1~2 秒）；search = 只反查 */
  function currentMode() {
    var m = '';
    if (modeEl) m = modeEl.value;
    if (!m) {
      try { m = localStorage.getItem(LS_MODE) || ''; } catch (e) {}
    }
    return m === 'vision' || m === 'search' ? m : 'auto';
  }

  function endpoint() {
    var explicit = '';
    try { explicit = (localStorage.getItem(LS_PROXY) || '').trim(); } catch (e) {}
    var mode = currentMode();
    // 本机开发时用本地后端，线上走内置的中转服务
    if (!explicit && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      return '/api/image-search?mode=' + mode;
    }
    var base = apiBase();
    return (base ? base : '/api/image-search') + '?mode=' + mode;
  }

  function identify() {
    if (!currentBlob) {
      setStatus('先选一张图', true);
      return;
    }
    if (busy) return;
    busy = true;
    goBtn.disabled = true;
    setStatus(currentMode() === 'vision' ? '问模型…（1~2 秒）' : '识别中…（反查可能要几秒）');
    resultEl.innerHTML = '';

    fetch(endpoint(), { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: currentBlob })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        render(data);
        setStatus('');
      })
      .catch(function (err) {
        setStatus(
          '识别失败：' + (err.message || err) + '。网页版需要在「识图服务地址」里填中转地址（见下面的说明）。',
          true
        );
      })
      .then(function () {
        busy = false;
        goBtn.disabled = false;
      });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------- 跳到雷达看价格 ----------
  // 把「识别出来的作品名」丢进雷达的搜索框，用户就能直接看价格 / 史低
  function gotoRadar(name) {
    name = String(name || '').trim();
    if (!name) return;
    // 切回「史低雷达」模式（translate-ui.js 的 setMode 会把列表节点恢复显示）
    var modeBtn = document.querySelector('#mode-switch .mode-btn[data-mode="deals"]');
    if (modeBtn) modeBtn.click();
    page.hidden = true;
    // 切到「全部特惠」标签，避免游戏没打折时搜不到
    var tabAll = document.querySelector('#tabs .tab[data-tab="all"]');
    if (tabAll) tabAll.click();
    var s = document.getElementById('search');
    if (s) {
      s.value = name;
      // app.js 的 input 监听有 300ms 防抖，直接派发即可
      s.dispatchEvent(new Event('input', { bubbles: true }));
    }
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      window.scrollTo(0, 0);
    }
  }
  window.szGotoRadar = gotoRadar;

  // 从「模型判断」文本 / 反查标题里抠出作品名
  function cleanName(str) {
    var s = String(str || '').split('\n')[0];
    s = s.replace(/^\s*\d+\s*[).、．:：]\s*/, '');          // 1) / 1. 这种序号
    s = s.replace(/\s*[（(][^（()）]{0,40}[）)]\s*$/, '');   // 先去掉结尾的小括号注释
    s = s.replace(/^[\s「『“"'《（(【\[-]+/, '');            // 前置引号括号
    s = s.replace(/[\s」』”"'》”）)】\]]+$/, '');            // 后置引号括号
    s = s.replace(/[。，、；;,.!！?？：:]+$/, '');           // 结尾标点
    return s.trim();
  }

  function jumpCandidates(matches, vision) {
    var out = [];
    var push = function (v) {
      var n = cleanName(String(v == null ? '' : v).split(/\s*\/\s*/)[0]);
      if (!n || n.length < 2 || n.length > 60) return;
      if (/不确定|未知|无法判断|无法确定|不知道/i.test(n)) return;
      if (out.indexOf(n) < 0) out.push(n);
    };
    if (matches && matches.length) {
      var t = String(matches[0].title || '');
      push(t.split(/\s*\/\s*/)[0]); // SauceNAO 常见 "中文名 / English name"
    }
    // 中转（v1.00.14 起）会直接给清洗好的 work，优先用它；老服务只给 text，退回取第一行
    if (vision) {
      if (vision.work) push(vision.work);
      else if (vision.text) push(vision.text);
    }
    return out.slice(0, 2);
  }

  function render(data) {
    var html = '';
    var matches = (data && data.matches) || [];
    var vision = data && data.vision;

    if (matches.length) {
      html += '<h3 class="img-h">反查命中</h3><div class="img-list">';
      matches.forEach(function (m) {
        html +=
          '<a class="img-hit" href="' + esc(m.url || '#') + '" target="_blank" rel="noopener">' +
          (m.thumb ? '<img src="' + esc(m.thumb) + '" alt="" loading="lazy">' : '<span class="img-noimg">?</span>') +
          '<span class="img-hit-body">' +
          '<b>' + esc(m.title || '（没有标题）') + '</b>' +
          '<i>' + (m.similarity ? m.similarity + '% · ' : '') + esc(m.source || m.index || '') + '</i>' +
          '</span></a>';
      });
      html += '</div>';
      html += '<p class="hint">来源是 SauceNAO 这类图站索引（Pixiv / Twitter / Danbooru / E-Hentai 等）。' +
        '相似度高（80%+）基本就是同一张图；点进去能看到原图页面。</p>';
    }

    if (vision && vision.text) {
      var badge = vision.model ? '<i class="img-model">' + esc(vision.model) + '</i>' : '';
      html += '<h3 class="img-h">模型判断' + badge + '</h3><div class="img-vision">' + esc(vision.text).replace(/\n/g, '<br>') + '</div>';
    }

    var unknown = vision && (vision.unknown || (!vision.text && !vision.work));
    if (!matches.length && !(vision && vision.text)) {
      html += '<p class="hint">没认出来。</p>';
      if (unknown) {
        html += '<p class="hint">图站索引里没有这张图，模型也说不确定 —— 多半是冷门作品、同人原创、AI 图，或者被裁得太小。</p>';
      } else {
        html += '<p class="hint">图站索引里没有这张图，模型也没给出结论。</p>';
      }
      html += '<p class="hint"><b>能提高命中率的做法</b>：① 用游戏里的<b>原尺寸截图</b>（别缩、别加滤镜）；' +
        '② 尽量截<b>角色 / CG 本身</b>，不要把整屏 UI 一起截进去；' +
        '③ 换「只问模型」再试一次（两边结论不同时，两个都看看）。</p>';
    }

    // 认出作品名 → 直接跳雷达看价格
    var cands = jumpCandidates(matches, vision);
    if (cands.length) {
      html += '<h3 class="img-h">看这个作品的价格</h3><div class="img-jump">';
      cands.forEach(function (n) {
        html += '<button class="btn primary" type="button" data-jump="' + esc(n) + '">雷达里看「' + esc(n) + '」</button>';
      });
      html += '</div>';
    }

    // 知道作品名就能直接去 Steam 看
    var steamName = (vision && vision.work) || '';
    if (!steamName && matches.length) {
      var t0 = matches[0].title || '';
      if (t0 && !/原图$|命中$/.test(t0)) steamName = t0;
    }
    if (steamName) {
      html +=
        '<p class="hint">想买/看看这个作品：' +
        '<a class="btn ghost" target="_blank" rel="noopener" href="https://store.steampowered.com/search/?term=' +
        encodeURIComponent(steamName) + '">在 Steam 搜「' + esc(steamName) + '」</a></p>';
    }

    // 诊断信息：默认收起，但把「用了什么/花了多久」写在摘要里，出问题一眼能看出是哪条腿
    var diag = [];
    if (data && typeof data.ms === 'number') diag.push('服务端耗时 ' + data.ms + 'ms');
    if (vision && vision.model) diag.push('模型 ' + vision.model);
    if (data && data.hasSauce === false && matches.length === 0) diag.push('SauceNAO 走免 key 的网页查询（限速较低）');
    if (data && data.errors && data.errors.length) diag.push.apply(diag, data.errors);
    if (diag.length) {
      html += '<details class="img-err"><summary>诊断信息（' + diag.length + ' 条）</summary><pre>' +
        esc(diag.join('\n')) + '</pre></details>';
    }

    resultEl.innerHTML = html;
    Array.prototype.forEach.call(resultEl.querySelectorAll('[data-jump]'), function (b) {
      b.addEventListener('click', function () {
        gotoRadar(b.getAttribute('data-jump'));
      });
    });
  }

  goBtn.addEventListener('click', identify);

  // ---------- 识别方式 ----------
  try {
    var savedMode = localStorage.getItem(LS_MODE);
    if (savedMode && modeEl) modeEl.value = savedMode;
  } catch (e) {}
  if (modeEl) {
    modeEl.addEventListener('change', function () {
      try { localStorage.setItem(LS_MODE, modeEl.value); } catch (e) {}
      setStatus(
        modeEl.value === 'vision' ? '只问模型：不反查，1~2 秒出结果'
          : modeEl.value === 'search' ? '只反查：不花模型额度，命中的图才有结果'
            : '自动：反查和模型同时跑'
      );
    });
  }

  // ---------- 中转地址 ----------
  try {
    var saved = localStorage.getItem(LS_PROXY);
    if (saved && proxyEl) proxyEl.value = saved;
  } catch (e) {}
  if (proxySave) {
    proxySave.addEventListener('click', function () {
      var v = (proxyEl.value || '').trim().replace(/\/+$/, '');
      try {
        if (v) localStorage.setItem(LS_PROXY, v);
        else localStorage.removeItem(LS_PROXY);
      } catch (e) {}
      setStatus(v ? '已保存识图服务地址' : '已清空（会用本地服务）');
    });
  }

  if (location.hash === '#image') {
    var btn = switcher.querySelector('[data-mode="image"]');
    if (btn) btn.click();
  }
})();
