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
  var sourceImage = null;   // 解码后的原图，用来做「自动裁黑边 / 二次裁剪」
  var busy = false;

  function setStatus(text, warn) {
    statusEl.textContent = text || '';
    statusEl.className = 'hint' + (warn ? ' warn' : '');
  }

  // 内置的识图中转服务（Cloudflare Pages，2026-12 从 Netlify 迁过来）。用户清空设置时回落到它。
  var DEFAULT_PROXY = 'https://suizhi-relay.pages.dev/api/identify';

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
    loadImage(file)
      .then(function (img) {
        sourceImage = img;
        return blobFromImage(img, 1600, 0.85);
      })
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

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    });
  }

  /** 把图片按给定区域裁出来并压成 JPEG（长边 1600、q0.85） */
  function blobFromImage(img, maxEdge, quality, rect) {
    return new Promise(function (resolve, reject) {
      var w = img.width;
      var h = img.height;
      var r = rect || { x: 0, y: 0, w: 1, h: 1 };
      var sw = Math.max(1, Math.round(w * r.w));
      var sh = Math.max(1, Math.round(h * r.h));
      var sx = Math.round(w * r.x);
      var sy = Math.round(h * r.y);
      var scale = Math.min(1, (maxEdge || 1600) / Math.max(sw, sh));
      var cw = Math.max(1, Math.round(sw * scale));
      var ch = Math.max(1, Math.round(sh * scale));
      var canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      canvas.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
      canvas.toBlob(
        function (blob) {
          blob ? resolve(blob) : reject(new Error('压缩失败'));
        },
        'image/jpeg',
        quality || 0.85
      );
    });
  }

  /**
   * 找纯色边框（黑边 / 白边）。
   *
   * 为什么值得做：实测同一张图上下加一圈黑边，SauceNAO 的相似度从 92% 掉到 62%（判定线以下）；
   * 手机截游戏窗口基本都带黑边，所以上传前先把它裁掉，命中率提升最大。
   *
   * 做法：缩到 160px 宽做采样，看四条边是不是「整行/整列都接近某个背景色」，
   * 一路往里推；单边最多裁掉 45%，避免把正常画面裁没。
   */
  function detectFrame(img) {
    var full = { x: 0, y: 0, w: 1, h: 1, trimmed: false };
    try {
      var aw = 160;
      var ah = Math.max(1, Math.round((img.height * aw) / img.width));
      var c = document.createElement('canvas');
      c.width = aw;
      c.height = ah;
      var ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, aw, ah);
      var data = ctx.getImageData(0, 0, aw, ah).data;
      var px = function (x, y) {
        var i = (y * aw + x) * 4;
        return [data[i], data[i + 1], data[i + 2]];
      };

      // 四角必须是「同一种颜色」，否则说明没有统一的边框
      var cs = [px(0, 0), px(aw - 1, 0), px(0, ah - 1), px(aw - 1, ah - 1)];
      var bg = [0, 0, 0];
      for (var k = 0; k < 4; k++) {
        bg[0] += cs[k][0] / 4;
        bg[1] += cs[k][1] / 4;
        bg[2] += cs[k][2] / 4;
      }
      for (var k2 = 0; k2 < 4; k2++) {
        var d = Math.abs(cs[k2][0] - bg[0]) + Math.abs(cs[k2][1] - bg[1]) + Math.abs(cs[k2][2] - bg[2]);
        if (d > 60) return full;
      }

      var tol = 30;
      var near = function (x, y) {
        var p = px(x, y);
        return (
          Math.abs(p[0] - bg[0]) <= tol && Math.abs(p[1] - bg[1]) <= tol && Math.abs(p[2] - bg[2]) <= tol
        );
      };
      var rowBorder = function (y) {
        var n = 0;
        for (var x = 0; x < aw; x++) if (near(x, y)) n++;
        return n / aw >= 0.92;
      };
      var colBorder = function (x) {
        var n = 0;
        for (var y = 0; y < ah; y++) if (near(x, y)) n++;
        return n / ah >= 0.92;
      };

      var top = 0;
      while (top < ah * 0.45 && rowBorder(top)) top++;
      var bottom = 0;
      while (bottom < ah * 0.45 && rowBorder(ah - 1 - bottom)) bottom++;
      var left = 0;
      while (left < aw * 0.45 && colBorder(left)) left++;
      var right = 0;
      while (right < aw * 0.45 && colBorder(aw - 1 - right)) right++;

      if (!left && !right && !top && !bottom) return full;
      var rw = (aw - left - right) / aw;
      var rh = (ah - top - bottom) / ah;
      if (rw < 0.2 || rh < 0.2) return full;
      // 只裁掉一点点（<5%）就别裁了：重新编码一次反而会掉几个点的相似度
      if (1 - rw * rh < 0.05) return full;
      return { x: left / aw, y: top / ah, w: rw, h: rh, trimmed: true };
    } catch (e) {
      return full;
    }
  }

  drop.addEventListener('click', function () {
    fileInput.click();
  });

  fileInput.addEventListener('change', function () {
    if (fileInput.files && fileInput.files[0]) showFile(fileInput.files[0]);
    // 关键：不把 value 清掉，第二次选「同一张图」浏览器不会触发 change，看起来就像卡死了
    fileInput.value = '';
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
    sourceImage = null;
    if (fileInput) fileInput.value = '';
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

  function endpoint(mode) {
    var m = mode || currentMode();
    var base = apiBase();
    // 注意：Capacitor 壳里 location.hostname 也是 localhost，
    // 所以这里不能再按 hostname 判断"本地开发"，一律走中转（要改就在设置里填地址）。
    return (base || DEFAULT_PROXY) + '?mode=' + m;
  }

  // 备用中转：主站打不开（网络 / DNS / 证书）时自动再试一次
  var RELAYS = [
    'https://suizhi-relay.pages.dev/api/identify',
    'https://suizhi-image-fn.netlify.app/api/identify',
  ];

  function withMode(url, mode) {
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'mode=' + encodeURIComponent(mode || 'auto');
  }

  function postOnce(url, blob, mode) {
    const t0 = Date.now();
    return fetch(withMode(url, mode), {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: blob,
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json().then(function (j) {
        j._via = url;
        j._ms = Date.now() - t0;
        return j;
      });
    });
  }

  /** 合并多个中转的结果：命中列表去重合并，模型结论取信息最多的那个 */
  function mergeRelays(list) {
    if (list.length === 1) return list[0];
    var out = {
      matches: [], vision: null, errors: [], mode: list[0].mode, limited: false,
      hasSauce: false, hasVision: false, _via: list[0]._via,
      _ms: Math.min.apply(null, list.map(function (x) { return Number(x._ms) || 99999; })),
    };
    var seen = {};
    var vs = 0;
    list.forEach(function (r) {
      (r.matches || []).forEach(function (m) {
        var k = String(m.url || '') + '|' + String(m.title || '');
        if (seen[k]) return;
        seen[k] = 1;
        out.matches.push(m);
      });
      (r.errors || []).forEach(function (e) {
        if (out.errors.indexOf(e) < 0) out.errors.push(e);
      });
      if (r.limited) out.limited = true;
      if (r.hasSauce) out.hasSauce = true;
      if (r.hasVision) out.hasVision = true;
      var v = r.vision;
      if (v) {
        var sc = (v.work ? 4 : 0) + (v.character ? 4 : 0) + (v.look ? 1 : 0) + (v.unknown ? 0 : 1);
        if (!out.vision || sc > vs) { out.vision = v; vs = sc; }
      }
    });
    out.matches.sort(function (a, b) { return (Number(b.similarity) || 0) - (Number(a.similarity) || 0); });
    out.matches = out.matches.slice(0, 8);
    return out;
  }

  // 两个默认中转并发都问一遍（主站 SauceNAO 的 key 限速 429 时，备用站的免 key 网页查询还能出结果；
  // 以后哪个站升级了（例如加了 Yandex 以图搜图）不用改前端就能用上）
  function request(blob, mode) {
    var first = endpoint(mode).replace(/[\/]+$/, '');
    var urls = [first];
    RELAYS.forEach(function (u) {
      if (u !== first && urls.indexOf(u) < 0) urls.push(u);
    });
    return Promise.all(urls.map(function (u) {
      return postOnce(u, blob, mode).then(function (j) {
        return { ok: true, j: j };
      }, function (e) {
        return { ok: false, u: u, e: e };
      });
    })).then(function (list) {
      var ok = list.filter(function (x) { return x.ok; });
      var errs = list.filter(function (x) { return !x.ok; }).map(function (x) {
        return shortHost(x.u) + ': ' + (x.e.message || x.e);
      });
      if (!ok.length) throw new Error(errs.join(' / ') || '请求失败');
      return mergeRelays(ok.map(function (x) { return x.j; }));
    });
  }

  function shortHost(u) {
    try { return new URL(u).host; } catch (e) { return String(u).slice(0, 24); }
  }

  /**
   * 识别流程（提高命中率的关键）：
   *   ① 先把纯色黑边/白边裁掉再查（实测整屏截图带黑边：92% → 62%，直接判不中）；
   *   ② 第一次没命中，再自动用「居中裁 60%」查一次（只走反查，不重复调模型）；
   *   ③ 两次的结论合并展示：模型判断用第一次的，命中结果用第二次的。
   */
  // ---------- 台词兜底：本地 OCR → 用台词去搜 ----------
  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var s = String(fr.result || '');
        resolve(s.slice(s.indexOf(',') + 1));
      };
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
  }

  function hasKana(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0x3041 && c <= 0x30FF) n++;
    }
    return n;
  }

  /** 从 OCR 结果里挑「最像台词」的一行（含假名、够长） */
  function pickQuote(text) {
    var lines = String(text || '').split(/\r?\n/);
    var best = '';
    var bestScore = 0;
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (t.length < 6) continue;
      var k = hasKana(t);
      if (!k) continue;
      var score = t.length + k * 2;
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return best;
  }

  function searchLinks(q) {
    var enc = encodeURIComponent(q);
    return {
      bing: 'https://cn.bing.com/search?q=%22' + enc + '%22',
      baidu: 'https://www.baidu.com/s?wd=%22' + enc + '%22',
    };
  }

  // ---------- 结果缓存（同一张图不重复打 SauceNAO） ----------
  var LS_CACHE = 'steam-lows.imageCache';

  function cacheAll() {
    try {
      return JSON.parse(localStorage.getItem(LS_CACHE) || '{}') || {};
    } catch (e) {
      return {};
    }
  }

  function cacheGet(fp) {
    var c = cacheAll();
    var hit = c[fp];
    if (!hit || !hit.data) return null;
    if (Date.now() - (hit.at || 0) > 7 * 24 * 3600 * 1000) return null;
    return hit.data;
  }

  function cachePut(fp, data) {
    try {
      var c = cacheAll();
      c[fp] = { at: Date.now(), data: data };
      var keys = Object.keys(c);
      if (keys.length > 15) {
        keys.sort(function (a, b) {
          return (c[a].at || 0) - (c[b].at || 0);
        });
        while (keys.length > 15) delete c[keys.shift()];
      }
      localStorage.setItem(LS_CACHE, JSON.stringify(c));
    } catch (e) {
      // 存不下就算了
    }
  }

  /** 图指纹：缩到 16×16 采样做 FNV 哈希，只用来当缓存 key */
  function fingerprint(img) {
    try {
      var c = document.createElement('canvas');
      c.width = 16;
      c.height = 16;
      var ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, 16, 16);
      var d = ctx.getImageData(0, 0, 16, 16).data;
      var h = 0x811c9dc5;
      for (var i = 0; i < d.length; i += 4) {
        h ^= d[i] | (d[i + 1] << 8) | (d[i + 2] << 16);
        h = (h * 0x01000193) >>> 0;
      }
      return h.toString(36) + '-' + img.width + 'x' + img.height;
    } catch (e) {
      return '';
    }
  }

  /** 中转把「被 SauceNAO 限速」写进 errors，这里认出来 */
  function isRateLimited(data) {
    var errs = (data && data.errors) || [];
    for (var i = 0; i < errs.length; i++) {
      if (/限速|429|rate limit/i.test(String(errs[i]))) return true;
    }
    return false;
  }

  function identify() {
    if (!currentBlob) {
      setStatus('先选一张图', true);
      return;
    }
    if (busy) return;
    busy = true;
    goBtn.disabled = true;
    resultEl.innerHTML = '';

    var mode = currentMode();
    var frame = sourceImage ? detectFrame(sourceImage) : { x: 0, y: 0, w: 1, h: 1, trimmed: false };

    // 同一张图查过就直接给结果（省 SauceNAO 的限速额度）
    var fp = sourceImage ? fingerprint(sourceImage) : '';
    var cached = fp ? cacheGet(fp) : null;
    if (cached) {
      render(cached);
      setStatus('这张图之前查过，直接用上次的结果（想重查点「清空」再选一次）');
      busy = false;
      goBtn.disabled = false;
      return;
    }

    var first = frame.trimmed && sourceImage
      ? blobFromImage(sourceImage, 1600, 0.85, frame)
      : Promise.resolve(currentBlob);

    setStatus(
      mode === 'vision'
        ? '问模型…（1~2 秒）'
        : frame.trimmed
        ? '识别中…（已自动裁掉黑边）'
        : '识别中…（反查可能要几秒）'
    );

    first
      .then(function (blob) {
        return request(blob, mode).then(function (data) {
          var hit = (data.matches || []).length > 0;
          if (hit || mode === 'vision' || !sourceImage) {
            if (frame.trimmed) data.trimmed = true;
            return data;
          }
          // 被 SauceNAO 限速了：等 6 秒重试一次（限速是「每分钟」级别的，缓一下常常就好了）
          if (isRateLimited(data)) {
            setStatus('SauceNAO 被限速，6 秒后自动重试一次…');
            return new Promise(function (resolve) {
              setTimeout(resolve, 6000);
            }).then(function () {
              return request(blob, mode);
            }).then(function (retry) {
              if (!isRateLimited(retry)) return retry;
              retry.limited = true;
              return retry;
            });
          }
          // 没命中：换个框（居中 60%）再试一次
          setStatus('第一次没命中，换个框再试…');
          var inner = {
            x: frame.x + frame.w * 0.2,
            y: frame.y + frame.h * 0.2,
            w: frame.w * 0.6,
            h: frame.h * 0.6,
          };
          return blobFromImage(sourceImage, 1600, 0.85, inner)
            .then(function (b2) {
              return request(b2, 'search');
            })
            .then(function (d2) {
              d2.vision = d2.vision || data.vision;               // 模型结论用第一次的
              d2.errors = (data.errors || []).concat(d2.errors || []);
              d2.attempts = 2;
              d2.trimmed = frame.trimmed;
              return d2;
            });
        });
      })
      .then(function (data) {
        render(data);
        // 图站没命中、模型也没给出作品 → 自动读台词去搜（不用再点按钮）
        if (data && !(data.matches || []).length && !(data.vision && data.vision.work) && !data.limited) {
          setTimeout(function () { runQuoteSearch(true); }, 200);
        }
        if (data && !data.limited && fp && ((data.matches || []).length || (data.vision && data.vision.text))) {
          cachePut(fp, data);
        }
        setStatus(data && data.limited ? '被 SauceNAO 限速了（免费额度），等一分钟再试；这次先给模型那边的结果' : '');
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

  /** 用截图里的台词去搜：本地 ML Kit OCR → 挑最长的一句 → Bing/百度 */
  function runQuoteSearch(auto) {
    var p = plugin();
    if (!p || !p.ocrImage) {
      setStatus('这一版没有 OCR 能力（要装新版 APK）', true);
      return;
    }
    if (!currentBlob) {
      setStatus('先选一张图', true);
      return;
    }
    var box = document.getElementById('img-quote-box');
    if (box) box.innerHTML = '<p class="hint">正在识别截图里的文字…</p>';
    blobToBase64(currentBlob)
      .then(function (b64) {
        return p.ocrImage({ image: b64 });
      })
      .then(function (r) {
        var quote = pickQuote(r && r.text);
        if (!box) return;
        if (!quote) {
          box.innerHTML = '<p class="hint">没识别到能用来搜索的台词（立绘/纯图没有文字，这条办法帮不上）。</p>';
          return;
        }
        var links = searchLinks(quote);
        box.innerHTML =
          '<p class="hint">识别到的台词：<b>' + esc(quote) + '</b></p>' +
          '<div class="tr-actions">' +
          '<a class="btn primary" href="' + links.bing + '" target="_blank" rel="noopener">Bing 搜这句</a>' +
          '<a class="btn" href="' + links.baidu + '" target="_blank" rel="noopener">百度搜这句</a>' +
          '</div>' +
          '<p class="hint">搜到结果后，把作品名填进「作品库」就能看资料和价格。</p>';
      })
      .catch(function (e) {
        if (box) box.innerHTML = '<p class="hint warn">OCR 失败：' + esc(e.message || e) + '</p>';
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
    // 切回「工具箱 → 史低雷达」（translate-ui.js 的 setMode 会把列表节点恢复显示）
    var modeBtn = document.querySelector('#mode-switch .mode-btn[data-mode="tools"]');
    if (modeBtn) modeBtn.click();
    if (window.szTool) window.szTool('deals', true);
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

  // 判断一段文字是不是「外观描述」而不是作品/角色名
  function looksLikeFeature(s) {
    var v = String(s || '').trim();
    if (!v) return true;
    if (/^(特征|特点|外观|描述|说明)\s*[:：]/.test(v)) return true;
    if (v.length > 24 && /[，,、；;]/.test(v)) return true;
    return false;
  }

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

  /** 缩略图走中转代理（SauceNAO 的图床国内直连经常超时） */
  function thumbSrc(u) {
    u = String(u || '');
    if (!/^https?:\/\//.test(u)) return u;
    if (!/saucenao\.com/.test(u)) return u;
    return 'https://suizhi-relay.pages.dev/api/img?u=' + encodeURIComponent(u);
  }

  function jumpCandidates(matches, vision) {
    var out = [];
    var push = function (v) {
      var n = cleanName(String(v == null ? '' : v).split(/\s*\/\s*/)[0]);
      if (!n || n.length < 2 || n.length > 60) return;
      if (/不确定|未知|无法判断|无法确定|不知道/i.test(n)) return;
      if (looksLikeFeature(n)) return;
      if (out.indexOf(n) < 0) out.push(n);
    };
    if (matches && matches.length) {
      var t = String(matches[0].title || '');
      push(t.split(/\s*\/\s*/)[0]); // SauceNAO 常见 "中文名 / English name"
    }
    // 中转（v1.00.14 起）会直接给清洗好的 work，优先用它；老服务只给 text，退回取第一行
    if (vision) {
      if (vision.work) push(vision.work);
      if (vision.character) push(vision.character);
    }
    return out.slice(0, 2);
  }

  // ---------- 命中标题中文化 ----------
  var TITLE_ZH_PREFIX = 'steam-lows.titleZh:';

  function needZhTitle(s) {
    s = String(s || '');
    if (!s) return false;
    if (/[\u3040-\u30FF]/.test(s)) return true;
    var zh = (s.match(/[\u4e00-\u9fff]/g) || []).length;
    return zh === 0 && /[A-Za-z]/.test(s);
  }

  function zhTitleCached(s) {
    try { return localStorage.getItem(TITLE_ZH_PREFIX + s) || ''; } catch (e) { return ''; }
  }

  function zhTitleSave(s, zh) {
    try { localStorage.setItem(TITLE_ZH_PREFIX + s, zh); } catch (e) {}
  }

  function translateTitle(s) {
    var cached = zhTitleCached(s);
    if (cached) return Promise.resolve(cached);
    var urls = [
      'https://suizhi-relay.pages.dev/api/translate',
      'https://suizhi-image-fn.netlify.app/api/translate',
    ];
    var body = JSON.stringify({ text: '把下面的作品标题翻译成简体中文，只输出译文，不要解释：' + s });
    var i = 0;
    function next() {
      if (i >= urls.length) return Promise.resolve('');
      var u = urls[i++];
      return fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          var out = String((j && j.text) || '').trim();
          if (!out) throw new Error('empty');
          zhTitleSave(s, out);
          return out;
        })
        .catch(function () { return next(); });
    }
    return next();
  }

  function localizeHitTitles(matches) {
    (matches || []).slice(0, 5).forEach(function (m) {
      var raw = String(m.title || '');
      if (!needZhTitle(raw)) return;
      var el = document.querySelector('[data-hit-title]');
      translateTitle(raw).then(function (zh) {
        if (!zh) return;
        Array.prototype.forEach.call(document.querySelectorAll('[data-hit-title]'), function (b) {
          if (b.textContent === raw) b.textContent = zh;
        });
      });
    });
  }

  // ---------- 外观特征 → VNDB 候选角色（图站没命中时的兜底） ----------
  // VNDB API 有 CORS，前端可以直接查，不用中转。模型给的外观描述（发色/发型/瞳色/服装）
  // 映射成 VNDB 的人物标签（trait），筛出候选角色（带头像和作品），点一下就能去作品库看。
  var VNDB_LOOK_CACHE = {};
  var VNDB_LOOK_TRAITS = {
    hairColor: [
      [/深色|黑/, ['i4']],
      [/深蓝|藏青/, ['i4', 'i7', 'i9']],
      [/蓝/, ['i7']],
      [/紫/, ['i9']],
      [/银|灰/, ['i956', 'i11']],
      [/白/, ['i11']],
      [/金|黄/, ['i5']],
      [/粉|桃/, ['i8']],
      [/红/, ['i10']],
      [/绿/, ['i50']],
      [/棕|褐|茶/, ['i6']],
      [/橙|橘/, ['i1305']],
    ],
    eyes: [
      [/紫/, ['i114']],
      [/蓝/, ['i110']],
      [/黑|深色/, ['i109']],
      [/红/, ['i115']],
      [/绿/, ['i112']],
      [/金|黄|琥珀/, ['i108']],
      [/粉/, ['i727']],
      [/灰/, ['i111']],
      [/棕|褐/, ['i53']],
    ],
    clothes: [
      // 只把「制服/校服」当硬条件（领带/领结/衬衫放到打分里，不然会漏人）
      [/制服|校服|水手服/, ['i62', 'i3377', 'i1723']],
    ],
    neck: [
      // 「领带」和「领结」在 VNDB 里有好几种叫法（Necktie / Ribbon Tie / Loose ...），都算命中
      [/领带|领结|蝴蝶结|缎带/, ['i157', 'i3378', 'i998', 'i999', 'i1463', 'i3376']],
    ],
  };

  function parseLook(look) {
    var parts = String(look || '').split(/[，,。;；、\/\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    function pick(re) {
      return parts.filter(function (p) { return re.test(p); }).join(' ');
    }
    var hairT = pick(/头发|发型|发色|长发|短发|辫|马尾|卷发|直发|刘海/);
    var eyeT = pick(/瞳孔|眼睛|眼眸/);
    var clothT = pick(/制服|校服|水手服|衣服|衬衫|领带|领结|蝴蝶结|缎带|外套|连衣裙|裙/);
    function collect(map, txt) {
      var out = [];
      map.forEach(function (pair) {
        if (pair[0].test(txt)) pair[1].forEach(function (id) { if (out.indexOf(id) < 0) out.push(id); });
      });
      return out;
    }
    var hairStyle = [];
    if (/双马尾|双尾|双尾辫/.test(hairT)) hairStyle.push('i19');
    else if (/马尾/.test(hairT)) hairStyle.push('i18');
    if (/辫|麻花/.test(hairT)) ['i426', 'i2401', 'i2350', 'i1437', 'i1436'].forEach(function (id) { hairStyle.push(id); });
    if (/侧马尾/.test(hairT)) hairStyle.push('i850');
    var length = '';
    if (/长|腰|及腰|长发/.test(hairT)) length = 'long';
    else if (/短发|短头/.test(hairT)) length = 'short';
    return {
      hairColor: collect(VNDB_LOOK_TRAITS.hairColor, hairT),
      hairStyle: hairStyle,
      length: length,
      eyes: collect(VNDB_LOOK_TRAITS.eyes, eyeT),
      clothes: collect(VNDB_LOOK_TRAITS.clothes, clothT),
      neck: collect(VNDB_LOOK_TRAITS.neck, clothT),
    };
  }

  function traitGroup(ids) {
    if (ids.length === 1) return ['trait', '=', ids[0]];
    return ['or'].concat(ids.map(function (id) { return ['trait', '=', id]; }));
  }

  function vndbLookup(look) {
    if (VNDB_LOOK_CACHE[look]) return Promise.resolve(VNDB_LOOK_CACHE[look]);
    var g = parseLook(look);
    var base = [];
    if (g.hairColor.length) base.push(traitGroup(g.hairColor));
    if (g.hairStyle.length) base.push(traitGroup(g.hairStyle));
    if (!base.length && g.clothes.length) base.push(traitGroup(g.clothes));
    if (!base.length) return Promise.resolve([]);
    var vnF = ['vn', '=', ['released', '>=', '2015-01-01']];
    var plans = [];
    if (g.clothes.length) plans.push(['and'].concat(base, [traitGroup(g.clothes), vnF]));
    plans.push(['and'].concat(base, [vnF]));
    if (g.hairColor.length) plans.push(['and', traitGroup(g.hairColor), vnF]);
    if (g.hairStyle.length) plans.push(['and', traitGroup(g.hairStyle), vnF]);

    function post(filters, page) {
      return fetch('https://api.vndb.org/kana/character', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filters: filters,
          fields: 'id,name,original,image.url,vns{id,title,rating,released,role},traits{id}',
          results: 100,
          page: page || 1,
        }),
      }).then(function (r) {
        if (!r.ok) throw new Error('VNDB HTTP ' + r.status);
        return r.json();
      });
    }
    function fetchAll(filters, page, acc) {
      return post(filters, page).then(function (j) {
        var list = acc.concat(j.results || []);
        if (!(j.results || []).length) return list;
        if (j.more && page < 3) return fetchAll(filters, page + 1, list);
        return list;
      });
    }
    function tryPlan(i) {
      if (i >= plans.length) return Promise.resolve([]);
      return fetchAll(plans[i], 1, []).then(function (list) {
        if (!list.length) return tryPlan(i + 1);
        return list;
      }).catch(function () { return tryPlan(i + 1); });
    }
    return tryPlan(0).then(function (list) {
      list.forEach(function (c) {
        var tids = (c.traits || []).map(function (t) { return t.id; });
        var eyeHit = g.eyes.filter(function (id) { return tids.indexOf(id) >= 0; }).length;
        var neckHit = (g.neck || []).filter(function (id) { return tids.indexOf(id) >= 0; }).length;
        var lenHit = 0;
        if (g.length === 'long' && (tids.indexOf('i22') >= 0 || tids.indexOf('i23') >= 0)) lenHit = 1;
        if (g.length === 'short' && tids.indexOf('i29') >= 0) lenHit = 1;
        var maxR = 0, latest = 0, titles = [];
        (c.vns || []).forEach(function (v) {
          if ((v.rating || 0) > maxR) maxR = v.rating || 0;
          var y = Number(String(v.released || '').slice(0, 4)) || 0;
          if (y > latest) latest = y;
          if (v.title && titles.indexOf(v.title) < 0) titles.push(v.title);
        });
        c._score = eyeHit * 3 + neckHit * 1.5 + lenHit * 0.8 + maxR / 30 +
          Math.max(0, latest - 2015) * 0.12 + (c.image && c.image.url ? 0.3 : 0);
        c._titles = titles.slice(0, 4);
      });
      list.sort(function (a, b) { return (b._score || 0) - (a._score || 0); });
      VNDB_LOOK_CACHE[look] = list;
      return list;
    });
  }

  function runVndbLookup(data) {
    var box = document.getElementById('img-vndb');
    if (!box || box.getAttribute('data-done')) return;
    var look = data && data.vision && data.vision.look ? String(data.vision.look) : '';
    if (look.length < 3) return;
    box.setAttribute('data-done', '1');
    box.innerHTML = '<h3 class="img-h">按外貌去 VNDB 找角色</h3><p class="hint">图站没命中，正在用模型描述的发色/发型/服装筛候选…</p>';
    vndbLookup(look).then(function (list) {
      if (!list.length) {
        box.innerHTML = '<h3 class="img-h">按外貌去 VNDB 找角色</h3><p class="hint">VNDB 里没找到外貌相近的角色。</p>';
        return;
      }
      var html = '<h3 class="img-h">按外貌去 VNDB 找角色<i class="img-model">' + list.length + ' 个候选</i></h3>' +
        '<p class="hint">这些人发色/发型/服装和这张图相近，长得一样的那个就是；点一下看她的作品。</p><div class="img-cand-grid">';
      list.forEach(function (c, i) {
        var img = c.image && c.image.url ? String(c.image.url) : '';
        if (img.indexOf('//') === 0) img = 'https:' + img;
        var name = c.name || c.original || '';
        var work = (c._titles && c._titles[0]) || '';
        html += '<button class="img-cand" type="button" data-ci="' + i + '">' +
          (img ? '<img loading="lazy" decoding="async" src="' + esc(img) + '" alt="">' : '<span class="img-noimg">?</span>') +
          '<span class="img-cand-t"><b>' + esc(name) + '</b><small>' + esc(work) + '</small></span></button>';
      });
      html += '</div><div id="img-cand-detail"></div>';
      box.innerHTML = html;
      Array.prototype.forEach.call(box.querySelectorAll('[data-ci]'), function (b) {
        b.addEventListener('click', function () {
          var c = list[Number(b.getAttribute('data-ci'))];
          var d = box.querySelector('#img-cand-detail');
          if (!d || !c) return;
          var h = '<div class="img-vision"><div class="img-v-row"><span class="img-v-k">角色</span><b>' +
            esc((c.name || '') + (c.original && c.original !== c.name ? ' / ' + c.original : '')) + '</b></div>';
          if (c._titles && c._titles.length) {
            h += '<div class="img-v-row"><span class="img-v-k">作品</span><b>' + esc(c._titles.join(' / ')) + '</b></div>';
          }
          h += '</div><div class="img-jump">';
          (c._titles || []).slice(0, 4).forEach(function (t) {
            h += '<button class="btn primary" type="button" data-cjump="' + esc(t) + '">雷达里看「' + esc(t) + '」</button>' +
              '<button class="btn" type="button" data-cgal="' + esc(t) + '">作品资料「' + esc(t) + '」</button>';
          });
          h += '</div>';
          d.innerHTML = h;
          Array.prototype.forEach.call(d.querySelectorAll('[data-cjump]'), function (x) {
            x.addEventListener('click', function () { gotoRadar(x.getAttribute('data-cjump')); });
          });
          Array.prototype.forEach.call(d.querySelectorAll('[data-cgal]'), function (x) {
            x.addEventListener('click', function () {
              var n = x.getAttribute('data-cgal');
              if (window.szGotoGalgame) window.szGotoGalgame(n);
              else setStatus('作品库还没准备好，稍后再试', true);
            });
          });
        });
      });
    }).catch(function (e) {
      box.innerHTML = '<h3 class="img-h">按外貌去 VNDB 找角色</h3><p class="hint">VNDB 暂时查不了：' + esc(e.message || e) + '</p>';
    });
  }

  function render(data) {
    var html = '';
    var matches = (data && data.matches) || [];
    var vision = data && data.vision;

    if (matches.length) {
      html += '<h3 class="img-h">反查命中</h3><div class="img-list">';
      matches.forEach(function (m, idx) {
        html +=
          '<a class="img-hit" href="' + esc(m.url || '#') + '" target="_blank" rel="noopener" data-hit="' + idx + '">' +
          (m.thumb ? '<img decoding="async" loading="lazy" src="' + esc(thumbSrc(m.thumb)) + '" alt="">' : '<span class="img-noimg">?</span>') +
          '<span class="img-hit-body">' +
          '<b data-hit-title="' + idx + '">' + esc(m.title || '（没有标题）') + '</b>' +
          '<i>' + (m.similarity ? m.similarity + '% · ' : '') + esc(m.source || m.index || '') + '</i>' +
          '</span></a>';
      });
      html += '</div>';
      html += '<p class="hint">来源是 SauceNAO 这类图站索引（Pixiv / Twitter / Danbooru / E-Hentai 等）。' +
        '相似度高（80%+）基本就是同一张图；点进去能看到原图页面。</p>';
    }

    // 模型结果：只给结论（作品 / 角色），不展示模型对外貌的描述
    var vWork = vision && vision.work ? cleanName(vision.work) : '';
    var vChar = vision && vision.character ? cleanName(vision.character) : '';
    if (vision && (vWork || vChar)) {
      var badge2 = vision.model ? '<i class="img-model">' + esc(vision.model) + '</i>' : '';
      html += '<h3 class="img-h">识别结果' + badge2 + '</h3>';
      html += '<div class="img-vision">';
      if (vWork) html += '<div class="img-v-row"><span class="img-v-k">作品</span><b>' + esc(vWork) + '</b></div>';
      if (vChar) html += '<div class="img-v-row"><span class="img-v-k">角色</span><b>' + esc(vChar) + '</b></div>';
      html += '</div>';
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
      // 图站没这张图时，试试「认字」：OCR 台词 → 用台词去搜
      html += '<div class="tr-actions"><button class="btn primary" type="button" id="img-quote">用截图里的台词去搜</button></div>';
      html += '<div id="img-quote-box"></div>';
    }

    // 图站没命中：用模型给的外观特征去 VNDB 找候选角色
    if (!matches.length && vision && vision.look) {
      html += '<div id="img-vndb"></div>';
    }

    // 这次识别做了哪些「提高命中率」的动作
    var tried = [];
    if (data && data.trimmed) tried.push('已自动裁掉纯色边框（黑边/白边）');
    if (data && data.attempts === 2) tried.push('第一次没命中，已自动换框（居中 60%）再查一次');
    if (tried.length) html += '<p class="hint">' + esc(tried.join('；')) + '</p>';

    // 认出作品名 → 直接跳雷达看价格 / 跳作品库看资料
    var cands = jumpCandidates(matches, vision);
    if (cands.length) {
      html += '<h3 class="img-h">认出来了，下一步</h3><div class="img-jump">';
      cands.forEach(function (n) {
        html += '<button class="btn primary" type="button" data-jump="' + esc(n) + '">雷达里看「' + esc(n) + '」</button>';
      });
      // 去 Galgame 库看作品资料（简介 / 下载 / Steam 价格）
      html += '<button class="btn" type="button" data-gal="' + esc(cands[0]) + '">看作品资料「' + esc(cands[0]) + '」</button>';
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

    if (data && data.limited) {
      html += '<p class="hint warn">SauceNAO 被限速了（免费额度约 4 次/分）：等一分钟再点「识别」；' +
        '同一张图再查会直接用缓存，不再占用额度。</p>';
    }

    // 诊断信息：默认收起，但把「用了什么/花了多久」写在摘要里，出问题一眼能看出是哪条腿
    var diag = [];
    if (data && typeof data.ms === 'number') diag.push('服务端耗时 ' + data.ms + 'ms');
    if (vision && vision.model) diag.push('模型 ' + vision.model);
    if (data && data._via) diag.push('中转：' + shortHost(data._via) + (data._ms ? '（' + data._ms + 'ms）' : ''));
    if (data && data.errors && data.errors.length) diag.push('错误：' + data.errors.join('；').slice(0, 200));
    if (data && data.hasSauce === false && matches.length === 0) diag.push('SauceNAO 走免 key 的网页查询（限速较低）');
    if (data && data.errors && data.errors.length) diag.push.apply(diag, data.errors);
    if (diag.length) {
      html += '<details class="img-err"><summary>诊断信息（' + diag.length + ' 条）</summary><pre>' +
        esc(diag.join('\n')) + '</pre></details>';
    }

    resultEl.innerHTML = html;
    localizeHitTitles(matches);
    Array.prototype.forEach.call(resultEl.querySelectorAll('[data-jump]'), function (b) {
      b.addEventListener('click', function () {
        gotoRadar(b.getAttribute('data-jump'));
      });
    });
    var quoteBtn = resultEl.querySelector('#img-quote');
    if (quoteBtn) quoteBtn.addEventListener('click', runQuoteSearch);

    // 去 Galgame 库看作品资料
    Array.prototype.forEach.call(resultEl.querySelectorAll('[data-gal]'), function (b) {
      b.addEventListener('click', function () {
        var name = b.getAttribute('data-gal');
        if (window.szGotoGalgame) window.szGotoGalgame(name);
        else setStatus('作品库还没准备好，稍后再试', true);
      });
    });
    if (!matches.length) setTimeout(function () { runVndbLookup(data); }, 0);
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
