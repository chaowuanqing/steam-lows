/* 文件页（工具箱 → 文件）：浏览 / 解压 / 压缩 / 删除 / 重命名
 *
 * 原生能力在 ScreenLingo 插件里（FsManager.java）：
 *   fsRoots / fsList / fsMkdir / fsRename / fsDelete / fsOpen
 *   fsArchiveList / fsExtract / fsZip / fsJob / fsJobCancel
 *
 * 返回规则：在文件页里，返回键先「回上一级 / 退出压缩包预览」，到根目录才关掉这一屏。
 */
(function () {
  'use strict';

  var page = document.getElementById('files-page');
  if (!page) return;

  var listEl = document.getElementById('fs-list');
  var pathEl = document.getElementById('fs-path');
  var statusEl = document.getElementById('fs-status');
  var permEl = document.getElementById('fs-perm');
  var permGo = document.getElementById('fs-perm-go');
  var tools2 = document.getElementById('fs-tools2');
  var arcBar = document.getElementById('fs-arc-bar');
  var arcName = document.getElementById('fs-arc-name');
  var jobBox = document.getElementById('fs-job');
  var jobText = document.getElementById('fs-job-text');
  var jobBar = document.getElementById('fs-job-bar');
  var jobCancel = document.getElementById('fs-job-cancel');

  var sortBtn = document.getElementById('fs-sort');
  var upBtn = document.getElementById('fs-up');
  var rootsBtn = document.getElementById('fs-roots');
  var refreshBtn = document.getElementById('fs-refresh');
  var newBtn = document.getElementById('fs-newdir');
  var renameBtn = document.getElementById('fs-rename');
  var batchBtn = document.getElementById('fs-batchrename');
  var copyBtn = document.getElementById('fs-copyto');
  var moveBtn = document.getElementById('fs-moveto');
  var zipBtn = document.getElementById('fs-zip');
  var delBtn = document.getElementById('fs-del');
  var selAllBtn = document.getElementById('fs-selall');
  var searchEl = document.getElementById('fs-search');
  var arcAllBtn = document.getElementById('fs-arc-all');
  var arcSelBtn = document.getElementById('fs-arc-sel');
  var arcToBtn = document.getElementById('fs-arc-to');
  var arcBackBtn = document.getElementById('fs-arc-back');

  var LS_PATH = 'steam-lows.fsPath';
  var opened = false;
  var onCloseCb = null;
  var roots = null;
  var state = {
    path: '',
    parent: '',
    items: [],
    visible: [],
    sel: {},
    query: '',
    sort: 'name',
    mode: 'dir',       // dir | archive
    arc: null,         // { path, pw, items }
    busy: false,
    seq: 0,
    jobId: '',
  };
  var jobTimer = null;
  var jobRate = null;
  var pressTimer = null;
  var pressItem = null;
  var ignoreClickUntil = 0;

  // ---------------------------------------------------------------- 小工具

  function plug() {
    try {
      var C = window.Capacitor;
      return (C && C.Plugins && C.Plugins.ScreenLingo) || null;
    } catch (e) {
      return null;
    }
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtSize(n) {
    n = Number(n) || 0;
    if (n <= 0) return '';
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }

  function fmtEta(sec) {
    sec = Number(sec) || 0;
    if (sec <= 0) return '';
    if (sec < 60) return Math.ceil(sec) + ' 秒';
    if (sec < 3600) return Math.floor(sec / 60) + ' 分 ' + Math.round(sec % 60) + ' 秒';
    return (sec / 3600).toFixed(1) + ' 小时';
  }

  function fmtTime(ms) {
    try {
      var d = new Date(Number(ms) || 0);
      if (!d.getTime()) return '';
      function p(x) { return (x < 10 ? '0' : '') + x; }
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    } catch (e) {
      return '';
    }
  }

  function setStatus(text, warn) {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.className = 'hint' + (warn ? ' warn' : '');
  }

  function baseName(name) {
    return String(name || '').replace(/\.(tar\.gz|tar\.bz2|tar\.xz|tgz|tbz2|tbz|txz|zip|7z|rar|tar|gz|bz2|xz)$/i, '');
  }

  function joinPath(dir, name) {
    if (!dir) return name;
    return (dir.charAt(dir.length - 1) === '/' ? dir : dir + '/') + name;
  }

  function hasSel() { return Object.keys(state.sel).length > 0; }
  function selectedPaths() { return Object.keys(state.sel); }

  // ---------------------------------------------------------------- 对话框

  function dialog(opts) {
    return new Promise(function (resolve) {
      var wrap = document.createElement('div');
      wrap.className = 'sz-dlg-mask';
      wrap.innerHTML =
        '<div class="sz-dlg">' +
        '<h3>' + esc(opts.title || '') + '</h3>' +
        (opts.text ? '<p class="hint">' + esc(opts.text) + '</p>' : '') +
        (opts.input
          ? '<input class="sz-dlg-input" type="text" value="' + esc(opts.value || '') + '" placeholder="' + esc(opts.placeholder || '') + '">'
          : '') +
        '<div class="sz-dlg-actions">' +
        '<button class="btn ghost" data-r="0">' + esc(opts.cancelText || '取消') + '</button>' +
        '<button class="btn primary" data-r="1">' + esc(opts.okText || '确定') + '</button>' +
        '</div></div>';
      document.body.appendChild(wrap);
      var input = wrap.querySelector('.sz-dlg-input');
      if (input) setTimeout(function () { try { input.focus(); input.select(); } catch (e) {} }, 60);
      function finish(ok) {
        var val = input ? input.value.trim() : '';
        wrap.remove();
        resolve(ok ? (input ? val : true) : null);
      }
      wrap.addEventListener('click', function (e) {
        var b = e.target.closest('[data-r]');
        if (b) { finish(b.getAttribute('data-r') === '1'); return; }
        if (e.target === wrap) finish(false);
      });
      if (input) {
        input.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') finish(true);
          if (e.key === 'Escape') finish(false);
        });
      }
    });
  }

  // ---------------------------------------------------------------- 权限

  async function refreshPerm() {
    var p = plug();
    if (!p || !permEl) return true;
    try {
      var r = await p.fsAllFiles();
      var granted = !!(r && r.granted);
      permEl.hidden = granted;
      return granted;
    } catch (e) {
      permEl.hidden = false;
      return false;
    }
  }

  if (permGo) {
    permGo.addEventListener('click', async function () {
      var p = plug();
      if (!p || !p.fsRequestAllFiles) return;
      setStatus('授权完回到这里会自动刷新');
      try { await p.fsRequestAllFiles(); } catch (e) {}
      waitGrant();
    });
  }

  // 授权返回后轮询一下：Android 10 的运行时权限弹窗不会让页面失焦，
  // visibilitychange 不一定触发，所以这里自己等
  var grantTimer = null;
  function waitGrant() {
    if (grantTimer) return;
    var tries = 0;
    grantTimer = setInterval(async function () {
      tries++;
      var ok = await refreshPerm();
      if (ok || tries >= 25) {
        clearInterval(grantTimer);
        grantTimer = null;
        if (ok && opened) prepare(true);
      }
    }, 800);
  }

  // ---------------------------------------------------------------- 目录

  function sortItems(items) {
    var arr = items.slice();
    arr.sort(function (a, b) {
      if (!!a.dir !== !!b.dir) return a.dir ? -1 : 1;
      if (state.sort === 'size') return (Number(b.size) || 0) - (Number(a.size) || 0);
      if (state.sort === 'time') return (Number(b.time) || 0) - (Number(a.time) || 0);
      return String(a.name || '').toLowerCase() < String(b.name || '').toLowerCase() ? -1 : 1;
    });
    return arr;
  }

  async function openAt(path) {
    var p = plug();
    if (!p) { setStatus('文件管理只能在 App 里用', true); return; }
    var seq = ++state.seq;
    state.mode = 'dir';
    state.arc = null;
    state.sel = {};
    state.query = '';
    if (searchEl) searchEl.value = '';
    setStatus('读取中…');
    try {
      var r = await p.fsList({ path: path });
      if (seq !== state.seq) return;
      state.path = r.path || path;
      state.parent = r.parent || '';
      state.items = r.items || [];
      try { localStorage.setItem(LS_PATH, state.path); } catch (e) {}
      paint();
      setStatus('');
    } catch (e) {
      if (seq !== state.seq) return;
      setStatus(String((e && e.message) || e), true);
      state.items = [];
      paint();
    }
  }

  /** 按搜索词过滤后的列表（文件夹模式会先排序） */
  function visibleItems() {
    var items = state.mode === 'archive'
      ? (state.arc ? state.arc.items : [])
      : sortItems(state.items);
    var q = state.query;
    if (q) {
      items = items.filter(function (it) {
        return String(it.name || '').toLowerCase().indexOf(q) >= 0;
      });
    }
    return items;
  }

  function paint() {
    updateButtons();
    var items = visibleItems();
    state.visible = items;
    if (!items.length) {
      listEl.innerHTML = state.query
        ? '<p class="hint">没有匹配「' + esc(state.query) + '」的文件。</p>'
        : '<p class="hint">这里什么都没有。</p>';
      if (pathEl) pathEl.textContent = state.path || '/';
      return;
    }
    var html = '';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var sel = state.sel[it.path] ? ' sel' : '';
      var icon = it.dir ? '📁' : (it.archive ? '🗜️' : '📄');
      var meta = it.dir ? '文件夹' : (it.archive ? '压缩包 · ' + fmtSize(it.size) : fmtSize(it.size));
      html += '<button class="fs-row' + sel + '" type="button" data-i="' + i + '">' +
        '<span class="fs-ic">' + icon + '</span>' +
        '<span class="fs-name">' + esc(it.name) + '</span>' +
        '<span class="fs-meta">' + esc(meta) + '</span>' +
        '<span class="fs-time">' + esc(fmtTime(it.time)) + '</span>' +
        '</button>';
    }
    listEl.innerHTML = html;
    if (pathEl) pathEl.textContent = state.path || '/';
  }

  function paintArchive() {
    updateButtons();
    var items = visibleItems();
    state.visible = items;
    var html = '';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var sel = state.sel[it.name] ? ' sel' : '';
      var icon = it.dir ? '📁' : '📄';
      html += '<button class="fs-row' + sel + '" type="button" data-a="' + i + '">' +
        '<span class="fs-ic">' + icon + '</span>' +
        '<span class="fs-name">' + esc(it.name) + '</span>' +
        '<span class="fs-meta">' + esc(it.dir ? '文件夹' : fmtSize(it.size)) + '</span>' +
        '</button>';
    }
    listEl.innerHTML = html || (state.query
      ? '<p class="hint">压缩包里没有匹配「' + esc(state.query) + '」的条目。</p>'
      : '<p class="hint">这个压缩包是空的。</p>');
    if (pathEl) pathEl.textContent = (state.arc ? state.arc.path : '') + '（压缩包）';
    if (arcName) arcName.textContent = state.arc ? state.arc.path.split('/').pop() : '';
  }

  function updateButtons() {
    var isArc = state.mode === 'archive';
    if (arcBar) arcBar.hidden = !isArc;
    if (tools2) tools2.hidden = isArc;
  }

  function openRootDir() {
    return state.path && state.parent && state.path !== '/';
  }

  /** 当前是不是某个存储根目录（到这儿就不许再往上走到 /） */
  function atStorageRoot(p) {
    var list = rootList();
    for (var i = 0; i < list.length; i++) {
      if (list[i].path === p) return true;
    }
    return false;
  }

  function goUp() {
    if (state.mode === 'archive') { exitArchive(); return; }
    var cur = String(state.path || '');
    if (!cur || cur === '/') { setStatus('已经到手机根目录了'); return; }
    if (state.parent && state.path !== state.parent) {
      openAt(state.parent);
      return;
    }
    // 兜底：自己算父目录（一直可以退到 /）
    var s = cur.replace(/\/+$/, '');
    var i = s.lastIndexOf('/');
    var par = i > 0 ? s.slice(0, i) : '/';
    if (par !== cur) openAt(par);
    else setStatus('已经到手机根目录了');
  }

  // ---------------------------------------------------------------- 打开 / 进入

  async function enterDir(path) {
    await openAt(path);
  }

  async function openFile(path) {
    var p = plug();
    if (!p) return;
    try {
      await p.fsOpen({ path: path });
    } catch (e) {
      setStatus('打不开：' + String((e && e.message) || e), true);
    }
  }

  async function openArchive(path) {
    var p = plug();
    if (!p) return;
    setStatus('读取压缩包…');
    try {
      var r = await p.fsArchiveList({ path: path, password: '' });
      var pw = '';
      if (r && r.encrypted) {
        pw = await dialog({
          title: '这个压缩包有密码',
          text: '输入密码后继续',
          input: true,
          placeholder: '密码',
          okText: '确定',
        });
        if (pw == null) { setStatus(''); return; }
        r = await p.fsArchiveList({ path: path, password: pw });
        if (r && r.encrypted) { setStatus('密码不对，或者读不了这个包', true); return; }
      }
      state.mode = 'archive';
      state.arc = { path: path, pw: pw || '', items: (r && r.items) || [] };
      state.sel = {};
      paintArchive();
      setStatus('');
    } catch (e) {
      setStatus('读取失败：' + String((e && e.message) || e), true);
    }
  }

  function exitArchive() {
    state.mode = 'dir';
    state.arc = null;
    state.sel = {};
    state.query = '';
    if (searchEl) searchEl.value = '';
    openAt(state.path);
  }

  // ---------------------------------------------------------------- 选择

  function toggleSel(key) {
    if (!key) return;
    if (state.sel[key]) delete state.sel[key];
    else state.sel[key] = true;
  }

  function currentKey(it) {
    return state.mode === 'archive' ? it.name : it.path;
  }

  function toggleAll() {
    var items = visibleItems();
    var allOn = items.length > 0;
    for (var i = 0; i < items.length; i++) {
      if (!state.sel[currentKey(items[i])]) { allOn = false; break; }
    }
    state.sel = {};
    if (!allOn) {
      for (var j = 0; j < items.length; j++) state.sel[currentKey(items[j])] = true;
    }
    if (state.mode === 'archive') paintArchive(); else paint();
  }

  // ---------------------------------------------------------------- 点击 / 长按

  listEl.addEventListener('click', function (e) {
    if (Date.now() < ignoreClickUntil) return;
    var row = e.target.closest('[data-i],[data-a]');
    if (!row) return;
    if (state.mode === 'archive') {
      var ai = Number(row.getAttribute('data-a'));
      var a = state.visible[ai];
      if (!a) return;
      if (hasSel()) toggleSel(a.name);
      else if (!a.dir) toggleSel(a.name);
      paintArchive();
      return;
    }
    var i = Number(row.getAttribute('data-i'));
    var it = state.visible[i];
    if (!it) return;
    if (hasSel()) { toggleSel(it.path); paint(); return; }
    if (it.dir) enterDir(it.path);
    else if (it.archive) openArchive(it.path);
    else openFile(it.path);
  });

  listEl.addEventListener('touchstart', function (e) {
    var row = e.target.closest('[data-i],[data-a]');
    if (!row) return;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(function () {
      ignoreClickUntil = Date.now() + 700;
      if (state.mode === 'archive') {
        var ai = Number(row.getAttribute('data-a'));
        var a = state.visible[ai];
        if (a) { toggleSel(a.name); paintArchive(); }
      } else {
        var i = Number(row.getAttribute('data-i'));
        var it = state.visible[i];
        if (it) { toggleSel(it.path); paint(); }
      }
    }, 450);
  }, { passive: true });

  ['touchend', 'touchmove', 'touchcancel'].forEach(function (ev) {
    listEl.addEventListener(ev, function () { clearTimeout(pressTimer); }, { passive: true });
  });

  // ---------------------------------------------------------------- 任务进度

  function stopJobPoll() {
    if (jobTimer) { clearInterval(jobTimer); jobTimer = null; }
  }

  function startJobPoll(id) {
    stopJobPoll();
    state.jobId = id;
    if (jobBox) jobBox.hidden = false;
    if (jobBar) jobBar.style.width = '0%';
    if (jobText) jobText.textContent = '处理中…';
    jobRate = { at: Date.now(), bytes: 0, done: 0, speedB: 0, speedCount: 0 };
    var p = plug();
    jobTimer = setInterval(async function () {
      if (!p || !p.fsJob) return;
      var r;
      try { r = await p.fsJob({ id: id }); } catch (e) { return; }
      if (!r) return;
      if (r.status === 'running') {
        var pct = -1;
        var bd = Number(r.bytesDone) || 0, bt = Number(r.bytesTotal) || 0;
        var dn = Number(r.done) || 0, tt = Number(r.total) || 0;
        var now = Date.now();
        if (jobRate && now - jobRate.at >= 250) {
          var dt = (now - jobRate.at) / 1000;
          if (bt > 0 && bd >= jobRate.bytes) {
            var inst = (bd - jobRate.bytes) / dt;
            if (inst > 0) jobRate.speedB = jobRate.speedB > 0 ? jobRate.speedB * 0.65 + inst * 0.35 : inst;
          }
          if (tt > 0 && dn >= jobRate.done) {
            var inst2 = (dn - jobRate.done) / dt;
            if (inst2 > 0) jobRate.speedCount = jobRate.speedCount > 0 ? jobRate.speedCount * 0.65 + inst2 * 0.35 : inst2;
          }
          jobRate.at = now; jobRate.bytes = bd; jobRate.done = dn;
        }
        if (tt > 0) pct = Math.min(99, Math.round((dn / tt) * 100));
        else if (bt > 0) pct = Math.min(99, Math.round((bd / bt) * 100));
        if (jobBar) jobBar.style.width = (pct >= 0 ? pct : 15) + '%';
        if (jobText) {
          var line = r.current ? '正在处理：' + r.current : '处理中…';
          if (tt > 0) line += '（' + dn + '/' + tt + '）';
          else if (bt > 0) line += '（' + fmtSize(bd) + ' / ' + fmtSize(bt) + '）';
          var eta = '';
          if (bt > 0 && bd < bt && jobRate.speedB > 0) eta = fmtEta((bt - bd) / jobRate.speedB);
          else if (tt > 0 && dn < tt && jobRate.speedCount > 0) eta = fmtEta((tt - dn) / jobRate.speedCount);
          if (eta) line += ' · 预计剩余 ' + eta;
          jobText.textContent = line;
        }
        return;
      }
      stopJobPoll();
      if (jobBox) jobBox.hidden = true;
      if (r.status === 'done') {
        setStatus('完成');
        if (state.mode === 'archive') { /* 预览里解压完留在预览 */ }
        else openAt(state.path);
      } else if (r.status === 'canceled') {
        setStatus('已取消', true);
      } else {
        setStatus('失败：' + (r.message || '未知错误'), true);
      }
    }, 500);
  }

  if (jobCancel) {
    jobCancel.addEventListener('click', async function () {
      var p = plug();
      if (p && p.fsJobCancel && state.jobId) {
        try { await p.fsJobCancel({ id: state.jobId }); } catch (e) {}
      }
    });
  }

  // ---------------------------------------------------------------- 解压 / 压缩

  function destForArchive(arcPath) {
    var idx = arcPath.lastIndexOf('/');
    var dir = idx > 0 ? arcPath.slice(0, idx) : '/';
    var name = arcPath.slice(idx + 1);
    return joinPath(dir, baseName(name) || '解压');
  }

  async function doExtract(names, destOverride) {
    var p = plug();
    if (!p || !state.arc) return;
    var dest = destOverride || destForArchive(state.arc.path);
    setStatus('解压到 ' + dest);
    try {
      var r = await p.fsExtract({
        path: state.arc.path,
        dest: dest,
        password: state.arc.pw || '',
        names: names || [],
      });
      startJobPoll(r.job);
    } catch (e) {
      setStatus('解压失败：' + String((e && e.message) || e), true);
    }
  }

  if (arcAllBtn) arcAllBtn.addEventListener('click', function () { doExtract([]); });
  if (arcSelBtn) {
    arcSelBtn.addEventListener('click', function () {
      var names = selectedPaths();
      if (!names.length) { setStatus('先长按选几个文件', true); return; }
      doExtract(names);
    });
  }
  if (arcToBtn) {
    arcToBtn.addEventListener('click', async function () {
      if (!state.arc) return;
      var dest = await pickDir('解压到哪个文件夹');
      if (!dest) return;
      doExtract(selectedPaths(), dest);
    });
  }
  if (arcBackBtn) arcBackBtn.addEventListener('click', function () { exitArchive(); });

  async function doZip(paths) {
    var p = plug();
    if (!p || !paths.length) return;
    var def = paths.length === 1 ? baseName(paths[0].split('/').pop()) + '.zip' : '打包.zip';
    var name = await dialog({ title: '压缩成 zip', text: '压缩包名字', input: true, value: def, okText: '开始' });
    if (!name) return;
    if (!/\.zip$/i.test(name)) name += '.zip';
    var dest = joinPath(state.path, name);
    try {
      var r = await p.fsZip({ paths: paths, dest: dest });
      setStatus('压缩到 ' + dest);
      startJobPoll(r.job);
    } catch (e) {
      setStatus('压缩失败：' + String((e && e.message) || e), true);
    }
  }

  // ---------------------------------------------------------------- 选目标文件夹

  function pickDir(title) {
    return new Promise(async function (resolve) {
      var p = plug();
      if (!p) { resolve(null); return; }
      var cur = state.path;
      var wrap = document.createElement('div');
      wrap.className = 'sz-dlg-mask';
      wrap.innerHTML =
        '<div class="sz-dlg fs-pick">' +
        '<h3>' + esc(title) + '</h3>' +
        '<div class="fs-pick-bar">' +
        '<button class="btn ghost" type="button" data-pick="up">← 上级</button>' +
        '<span class="hint" data-pick="path"></span>' +
        '</div>' +
        '<div class="fs-pick-list" data-pick="list"></div>' +
        '<div class="sz-dlg-actions">' +
        '<button class="btn ghost" type="button" data-pick="cancel">取消</button>' +
        '<button class="btn primary" type="button" data-pick="here">选这个文件夹</button>' +
        '</div></div>';
      document.body.appendChild(wrap);
      var pathEl = wrap.querySelector('[data-pick="path"]');
      var listBox = wrap.querySelector('[data-pick="list"]');
      var upBtn = wrap.querySelector('[data-pick="up"]');

      function close(val) {
        wrap.remove();
        resolve(val);
      }
      function parentOf(p2) {
        var s = String(p2 || '').replace(/\/+$/, '');
        var i = s.lastIndexOf('/');
        return i > 0 ? s.slice(0, i) : s;
      }
      async function load(path) {
        listBox.innerHTML = '<p class="hint">读取中…</p>';
        try {
          var r = await p.fsList({ path: path });
          cur = r.path || path;
          pathEl.textContent = cur;
          var dirs = (r.items || []).filter(function (x) { return x.dir; });
          listBox.innerHTML = dirs.length
            ? dirs.map(function (d) {
                return '<button class="fs-row" type="button" data-pick="dir" data-path="' + esc(d.path) + '">' +
                  '<span class="fs-ic">📁</span><span class="fs-name">' + esc(d.name) + '</span></button>';
              }).join('')
            : '<p class="hint">没有子文件夹</p>';
          upBtn.disabled = cur === '/' || !r.parent || r.parent === cur;
        } catch (e) {
          cur = path;
          pathEl.textContent = cur;
          listBox.innerHTML = '<p class="hint warn">读不了：' + esc(String((e && e.message) || e)) + '</p>';
          upBtn.disabled = cur === '/';
        }
      }
      wrap.addEventListener('click', function (e) {
        if (e.target === wrap) { close(null); return; }
        var b = e.target.closest('[data-pick]');
        if (!b) return;
        var act = b.getAttribute('data-pick');
        if (act === 'cancel') close(null);
        else if (act === 'here') close(cur);
        else if (act === 'up') load(parentOf(cur));
        else if (act === 'dir') {
          var d = b.getAttribute('data-path');
          if (d) load(d);
        }
      });
      load(cur);
    });
  }

  async function copyOrMove(mode) {
    if (state.mode === 'archive') { setStatus('压缩包里不能复制/移动', true); return; }
    var paths = selectedPaths();
    if (!paths.length) { setStatus('先长按选文件（或点全选）', true); return; }
    var dest = await pickDir(mode === 'move' ? '移动到哪个文件夹' : '复制到哪个文件夹');
    if (!dest) return;
    var p = plug();
    if (!p || !p.fsCopy) return;
    try {
      var r = await p.fsCopy({ paths: paths, dest: dest, mode: mode });
      setStatus((mode === 'move' ? '移动' : '复制') + '到 ' + dest);
      state.sel = {};
      startJobPoll(r.job);
    } catch (e) {
      setStatus((mode === 'move' ? '移动' : '复制') + '失败：' + String((e && e.message) || e), true);
    }
  }

  if (copyBtn) copyBtn.addEventListener('click', function () { copyOrMove('copy'); });
  if (moveBtn) moveBtn.addEventListener('click', function () { copyOrMove('move'); });

  if (upBtn) upBtn.addEventListener('click', function () { if (state.mode === 'archive') exitArchive(); else goUp(); });
  if (refreshBtn) refreshBtn.addEventListener('click', function () { if (state.mode === 'archive') paintArchive(); else openAt(state.path); });
  if (selAllBtn) selAllBtn.addEventListener('click', toggleAll);

  if (searchEl) {
    searchEl.addEventListener('input', function () {
      state.query = String(searchEl.value || '').trim().toLowerCase();
      if (state.mode === 'archive') paintArchive(); else paint();
    });
  }

  if (sortBtn) {
    sortBtn.addEventListener('click', function () {
      state.sort = state.sort === 'name' ? 'size' : (state.sort === 'size' ? 'time' : 'name');
      sortBtn.textContent = '排序：' + (state.sort === 'name' ? '名称' : state.sort === 'size' ? '大小' : '时间');
      if (state.mode === 'dir') paint();
    });
  }

  if (newBtn) {
    newBtn.addEventListener('click', async function () {
      if (state.mode === 'archive') return;
      var p = plug();
      if (!p) return;
      var name = await dialog({ title: '新建文件夹', input: true, value: '新建文件夹', okText: '创建' });
      if (!name) return;
      try {
        var np = joinPath(state.path, name);
        await p.fsMkdir({ path: np });
        setStatus('已创建：' + name);
        // 建完直接进去，省一步
        openAt(np);
      } catch (e) {
        setStatus('创建失败：' + String((e && e.message) || e), true);
      }
    });
  }

  if (renameBtn) {
    renameBtn.addEventListener('click', async function () {
      if (state.mode === 'archive') { setStatus('压缩包里不能重命名', true); return; }
      var paths = selectedPaths();
      if (paths.length !== 1) { setStatus('先长按选一个文件再重命名', true); return; }
      var p = plug();
      if (!p) return;
      var path = paths[0];
      var old = path.split('/').pop();
      var name = await dialog({ title: '重命名', input: true, value: old, okText: '改名' });
      if (!name || name === old) return;
      try {
        await p.fsRename({ path: path, name: name });
        state.sel = {};
        setStatus('已重命名');
        openAt(state.path);
      } catch (e) {
        setStatus('重命名失败：' + String((e && e.message) || e), true);
      }
    });
  }

  if (batchBtn) {
    batchBtn.addEventListener('click', async function () {
      if (state.mode === 'archive') { setStatus('压缩包里不能批量重命名', true); return; }
      var paths = selectedPaths();
      if (paths.length < 2) { setStatus('先长按选至少 2 个文件（或点全选）', true); return; }
      var base = await dialog({
        title: '批量重命名 ' + paths.length + ' 项',
        text: '会命名成「名字 (1)、名字 (2)…」，扩展名不变',
        input: true,
        value: '新名字',
        okText: '开始',
      });
      if (!base) return;
      var p = plug();
      if (!p) return;
      var okN = 0, failN = 0;
      for (var i = 0; i < paths.length; i++) {
        var oldName = paths[i].split('/').pop();
        var dot = oldName.lastIndexOf('.');
        var ext = dot > 0 ? oldName.slice(dot) : '';
        var nm = base + ' (' + (i + 1) + ')' + ext;
        try {
          await p.fsRename({ path: paths[i], name: nm });
          okN++;
        } catch (e) {
          failN++;
        }
      }
      state.sel = {};
      setStatus('批量重命名：' + okN + ' 成功' + (failN ? '，' + failN + ' 失败' : ''));
      openAt(state.path);
    });
  }

  if (zipBtn) {
    zipBtn.addEventListener('click', function () {
      if (state.mode === 'archive') { setStatus('先在目录里选文件', true); return; }
      var paths = selectedPaths();
      if (!paths.length) { setStatus('先长按选文件（或点全选）', true); return; }
      doZip(paths);
    });
  }

  if (delBtn) {
    delBtn.addEventListener('click', async function () {
      if (state.mode === 'archive') { setStatus('压缩包里不能删文件', true); return; }
      var paths = selectedPaths();
      if (!paths.length) { setStatus('先长按选文件（或点全选）', true); return; }
      var ok = await dialog({
        title: '删除 ' + paths.length + ' 项',
        text: '删了就找不回来了，确定吗？',
        okText: '删除',
        cancelText: '算了',
      });
      if (!ok) return;
      var p = plug();
      if (!p) return;
      try {
        var r = await p.fsDelete({ paths: paths });
        state.sel = {};
        setStatus('删除了 ' + ((r && r.deleted) || 0) + ' 项' + (r && r.errors && r.errors.length ? '（部分失败）' : ''));
        openAt(state.path);
      } catch (e) {
        setStatus('删除失败：' + String((e && e.message) || e), true);
      }
    });
  }

  if (rootsBtn) {
    rootsBtn.addEventListener('click', async function () {
      var p = plug();
      if (!p) return;
      if (!roots) {
        try { roots = await p.fsRoots(); } catch (e) { roots = null; }
      }
      var list = rootList();
      roots = { roots: list, allFiles: !!(roots && roots.allFiles) };
      if (!list.length) { setStatus('读不到存储位置', true); return; }
      var html = '<div class="fs-roots">' + list.map(function (r, i) {
        return '<button class="btn ghost fs-root-item" type="button" data-r="' + i + '">' +
          esc(r.name) + '<small>' + esc(r.path) + '</small></button>';
      }).join('') + '</div>';
      var wrap = document.createElement('div');
      wrap.className = 'sz-dlg-mask';
      wrap.innerHTML = '<div class="sz-dlg"><h3>去哪里</h3>' + html +
        '<div class="sz-dlg-actions"><button class="btn ghost" data-r="-1">取消</button></div></div>';
      document.body.appendChild(wrap);
      wrap.addEventListener('click', function (e) {
        var b = e.target.closest('[data-r]');
        if (!b) return;
        var idx = Number(b.getAttribute('data-r'));
        wrap.remove();
        if (idx >= 0 && list[idx]) openAt(list[idx].path);
      });
    });
  }

  // ---------------------------------------------------------------- 返回键 / 打开

  window.szFilesBack = function () {
    if (!opened) return false;
    // 只有「文件」这一屏在最上面时才处理，别把下面那层还开着的弹窗越过去
    try {
      if (window.szTopScreen && window.szTopScreen() !== 'tool:files') return false;
    } catch (e) {}
    if (state.mode === 'archive') { exitArchive(); return true; }
    if (state.path && state.path !== '/') { goUp(); return true; }
    if (window.szCloseScreen) { window.szCloseScreen('tool:files'); return true; }
    return false;
  };

  /** 由 dl-ui 的导航栈在 show/hide 里调用（文件页自己也作为「工具箱子页」的一屏） */
  window.szFilesShow = function () {
    opened = true;
    page.hidden = false;
    prepare();
  };
  window.szFilesHide = function () {
    opened = false;
    page.hidden = true;
    state.sel = {};
  };
  window.szFilesRefresh = function () {
    if (!opened) return;
    prepare(true);
  };

  var prepared = false;
  var preparing = false;
  var DEFAULT_ROOTS = [
    { name: '内部存储', path: '/storage/emulated/0' },
    { name: '内部存储', path: '/sdcard' },
  ];

  function rootList() {
    var list = (roots && roots.roots) || [];
    return list.length ? list : DEFAULT_ROOTS;
  }

  var autoAsked = false;

  async function prepare(force) {
    if (preparing) return;
    if (prepared && !force) { refreshPerm(); return; }
    preparing = true;
    prepared = true;
    try {
      var p = plug();
      if (!p) { setStatus('文件管理只能在 App 里用', true); return; }

      var granted = await refreshPerm();
      if (!granted) {
        // 没授权：第一次进来自动申请（Android 11+ 跳授权页 / Android 10 弹系统权限框）
        setStatus('使用文件功能需要授权：' + (autoAsked ? '点上面的「去授权」' : '正在打开授权页…'), true);
        if (!autoAsked) {
          autoAsked = true;
          try { await p.fsRequestAllFiles(); } catch (e) {}
          waitGrant();
        }
        return;
      }

      var err = '';
      if (!roots) {
        try {
          roots = await p.fsRoots();
        } catch (e) {
          err = String((e && e.message) || e);
        }
      }
      var list = rootList();
      roots = { roots: list, allFiles: !!(roots && roots.allFiles) };

      var saved = '';
      try { saved = localStorage.getItem(LS_PATH) || ''; } catch (e) {}
      var start = saved || (list[0] && list[0].path) || '';
      // 优先落在「下载/穗织工坊」
      if (!saved) {
        var dl = '';
        for (var i = 0; i < list.length; i++) if (list[i].name === '穗织工坊下载') dl = list[i].path;
        if (dl) start = dl;
      }
      // 存的目录/下载目录可能已经不在了（删了、SD 卡拔了）→ 退回第一个存储根
      if (start) {
        var exists = false;
        try {
          await p.fsList({ path: start });
          exists = true;
        } catch (e) {
          if (!err) err = String((e && e.message) || e);
        }
        if (!exists) start = (list[0] && list[0].path) || start;
      }
      if (start) {
        if (err) setStatus('存储列表读不到（' + err + '），先用内部存储试试', true);
        openAt(start);
      } else {
        setStatus('读不到存储位置' + (err ? '：' + err : ''), true);
      }
    } finally {
      preparing = false;
    }
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden || !opened) return;
    refreshPerm().then(function (ok) {
      if (ok && !state.items.length) {
        if (state.path) openAt(state.path);
        else prepare(true);
      }
    });
  });

  // 首次加载时先把权限条的状态拿一下（不进文件页也没关系）
  if (plug()) refreshPerm();
})();
