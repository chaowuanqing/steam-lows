/* 功能自检：长按左下角的 build 标记打开（也可以直接访问 #selftest）
 * 目的：一眼看出「哪个按钮点了会没反应」——插件没注入 / 接口不通 / 方法没注册，全列出来。
 */
(function () {
  'use strict';

  var RELAY = 'https://suizhi-relay.pages.dev';
  var results = [];

  function plug() {
    try { return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo; } catch (e) { return null; }
  }

  function add(name, ok, detail) {
    results.push({ name: name, ok: ok, detail: detail || '' });
  }

  function withTimeout(promise, ms, label) {
    return Promise.race([
      promise,
      new Promise(function (_, reject) {
        setTimeout(function () { reject(new Error((label || '请求') + ' 超时 ' + ms + 'ms')); }, ms);
      }),
    ]);
  }

  async function runChecks() {
    results = [];

    // 1. 页面脚本
    add('作品库脚本', typeof window.szOpenBrand === 'function', 'window.szOpenBrand');
    add('下载中心脚本', typeof window.szDownload === 'function', 'window.szDownload');
    add('内置浏览器', typeof window.szOpenUrl === 'function', 'window.szOpenUrl');
    add('返回栈', typeof window.szBack === 'function', 'window.szBack');
    add('统一界面栈', typeof window.szOpenScreen === 'function' && typeof window.szCloseScreen === 'function', 'szOpenScreen / szCloseScreen');
    add('会社浮层 ×', !!document.getElementById('brand-ov-x'), '#brand-ov-x');

    // 2. 原生插件
    var p = plug();
    add('原生插件 ScreenLingo', !!p, p ? '已注入' : '没有注入（所有原生功能都会点了没反应）');
    var methods = ['download', 'listDownloads', 'getDownloadDir', 'setDownloadDir', 'pickFolder', 'removeDownload', 'deleteDownloadedFile', 'openWeb', 'closeWeb'];
    methods.forEach(function (m) {
      add('插件方法 ' + m, !!(p && typeof p[m] === 'function'), p ? (typeof p[m]) : '无插件');
    });

    // 文件页 / 统一导航栈
    add('文件页脚本', typeof window.szFilesOpen === 'function' && typeof window.szFilesBack === 'function', '打开 / 返回钩子');
    add('统一导航栈', typeof window.szOpenScreen === 'function' && typeof window.szCloseScreen === 'function' && typeof window.szTopScreen === 'function', 'szOpenScreen / szCloseScreen / szTopScreen');
    add('文件页插件方法', !!(p && typeof p.fsList === 'function' && typeof p.fsArchiveList === 'function' && typeof p.fsExtract === 'function' && typeof p.fsCopy === 'function'),
      p ? ['fsList', 'fsArchiveList', 'fsExtract', 'fsCopy'].filter(function (m) { return typeof p[m] === 'function'; }).join(', ') : '无插件');

    // 3. 下载目录
    if (p && p.getDownloadDir) {
      try {
        var d = await withTimeout(p.getDownloadDir(), 4000, '读取下载目录');
        add('读取下载目录', true, '下载/' + ((d && d.dir) || '?') + '/');
      } catch (e) {
        add('读取下载目录', false, String(e && e.message || e));
      }
    }

    // 4. 下载列表
    if (p && p.listDownloads) {
      try {
        var l = await withTimeout(p.listDownloads(), 4000, '读取下载列表');
        add('读取下载列表', true, ((l && l.items && l.items.length) || 0) + ' 条记录');
      } catch (e) {
        add('读取下载列表', false, String(e && e.message || e));
      }
    }

    // 5. 中转（标签翻译）
    try {
      var r1 = await withTimeout(fetch(RELAY + '/api/tagzh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: ['Test'] }),
      }).then(function (r) { return r.json(); }), 12000, '中转');
      add('中转 /api/tagzh', !!(r1 && r1.map), JSON.stringify(r1).slice(0, 60));
    } catch (e) {
      add('中转 /api/tagzh', false, String(e && e.message || e));
    }

    // 6. VNDB
    try {
      var r2 = await withTimeout(fetch('https://api.vndb.org/kana/vn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filters: ['id', '=', 'v17'], fields: 'id,title', results: 1 }),
      }).then(function (r) { return r.text(); }), 12000, 'VNDB');
      var ok2 = /"id"\s*:\s*"v17"/.test(r2);
      add('VNDB 接口', ok2, r2.slice(0, 60));
    } catch (e) {
      add('VNDB 接口', false, String(e && e.message || e));
    }

    // 7. 图片代理
    try {
      var r3 = await withTimeout(fetch(RELAY + '/api/img?u=' + encodeURIComponent('https://t.vndb.org/cv/17/17.jpg')), 12000, '图片代理');
      add('图片代理 /api/img', r3.ok && /^image\//.test(r3.headers.get('content-type') || ''), r3.status + ' ' + (r3.headers.get('content-type') || ''));
    } catch (e) {
      add('图片代理 /api/img', false, String(e && e.message || e));
    }

    // 8. Steam 目录
    try {
      var r4 = await withTimeout(fetch('/api/catalog-search?q=' + encodeURIComponent('CLANNAD') + '&limit=1').then(function (r) { return r.json(); }), 12000, 'Steam 目录');
      add('Steam 价格目录', !!(r4 && r4.items), ((r4 && r4.items && r4.items.length) || 0) + ' 条');
    } catch (e) {
      add('Steam 价格目录', false, String(e && e.message || e));
    }

    // 9. 真红小站
    try {
      var r5 = await withTimeout(fetch(RELAY + '/api/shinnku?q=' + encodeURIComponent('CLANNAD')).then(function (r) { return r.json(); }), 15000, '真红小站');
      add('真红小站文件', !!(r5 && r5.items && r5.items.length), ((r5 && r5.items && r5.items.length) || 0) + ' 条');
    } catch (e) {
      add('真红小站文件', false, String(e && e.message || e));
    }

    // 9b. 稻荷GAL（和上面同一个中转，顺手一起测）
    try {
      var r6 = await withTimeout(fetch(RELAY + '/api/inari?q=' + encodeURIComponent('CLANNAD')).then(function (r) { return r.json(); }), 15000, '稻荷GAL');
      add('稻荷GAL 结果', !!(r6 && r6.results && r6.results.length), ((r6 && r6.results && r6.results.length) || 0) + ' 个结果');
    } catch (e) {
      add('稻荷GAL 结果', false, String(e && e.message || e));
    }

    // 10. 样式能力
    var insetOk = false;
    try { insetOk = CSS.supports('inset', '0'); } catch (e) {}
    add('样式 inset 支持', insetOk, insetOk ? '支持' : '不支持（已用四边写法兼容，无需担心）');

    render();
  }

  function render() {
    var box = document.getElementById('selftest-body');
    if (!box) return;
    var bad = results.filter(function (r) { return !r.ok; });
    var html = '<p class="hint">' + (bad.length ? '❌ ' + bad.length + ' 项异常 / 共 ' + results.length + ' 项' : '✅ 全部 ' + results.length + ' 项正常') + '</p>';
    html += '<div class="st-list">';
    results.forEach(function (r) {
      html += '<div class="st-row"><span class="st-dot ' + (r.ok ? 'ok' : 'bad') + '"></span>' +
        '<b>' + esc(r.name) + '</b><small>' + esc(r.detail) + '</small></div>';
    });
    html += '</div>';

    // 最近 JS 报错（index.html 最前面有捕获器）
    var errs = (window.__szErrors || []).slice(-8);
    if (errs.length) {
      html += '<h4 style="margin:14px 0 6px">最近 JS 报错（' + errs.length + '）</h4>' +
        '<div class="hint" style="font-size:11.5px;line-height:1.6">' +
        errs.map(function (e) {
          return esc(new Date(e.t).toLocaleTimeString() + ' · ' + e.kind + ' · ' + e.msg);
        }).join('<br>') +
        '</div>';
    }
    box.innerHTML = html;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function open() {
    var m = document.getElementById('selftest');
    if (!m) {
      m = document.createElement('div');
      m.id = 'selftest';
      m.className = 'modal';
      m.innerHTML =
        '<div class="modal-backdrop" data-st-close></div>' +
        '<div class="modal-card">' +
        '<button class="modal-close" type="button" data-st-close>×</button>' +
        '<h2>功能自检</h2>' +
        '<p class="hint">长按 build 标记可再次打开。异常项会说明是哪一环断了。</p>' +
        '<div class="st-actions"><button class="btn primary" type="button" id="st-again">重新检测</button>' +
        '<button class="btn ghost" type="button" id="st-copy">复制结果</button></div>' +
        '<div id="selftest-body"><p class="hint">检测中…</p></div>' +
        '</div>';
      document.body.appendChild(m);
      Array.prototype.forEach.call(m.querySelectorAll('[data-st-close]'), function (b) {
        b.addEventListener('click', function () { m.hidden = true; });
      });
      m.querySelector('#st-again').addEventListener('click', function () { runChecks(); });
      m.querySelector('#st-copy').addEventListener('click', function () {
        var txt = results.map(function (r) { return (r.ok ? '[OK] ' : '[FAIL] ') + r.name + ' — ' + r.detail; }).join('\n');
        if (navigator.clipboard) navigator.clipboard.writeText(txt);
      });
    }
    m.hidden = false;
    runChecks();
  }

  // 触发：长按 build 标记 / #selftest
  function bind() {
    var stamp = document.getElementById('sz-build');
    if (stamp && !stamp.dataset.stBound) {
      stamp.dataset.stBound = '1';
      var timer = null;
      var start = function () { timer = setTimeout(open, 700); };
      var cancel = function () { if (timer) clearTimeout(timer); timer = null; };
      stamp.addEventListener('touchstart', start, { passive: true });
      stamp.addEventListener('touchend', cancel);
      stamp.addEventListener('touchmove', cancel);
      stamp.addEventListener('mousedown', start);
      stamp.addEventListener('mouseup', cancel);
      stamp.addEventListener('mouseleave', cancel);
      stamp.title = '长按可做功能自检';
    }
    if (location.hash === '#selftest') open();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
  window.addEventListener('hashchange', function () { if (location.hash === '#selftest') open(); });

  window.szSelfTest = open;
})();
