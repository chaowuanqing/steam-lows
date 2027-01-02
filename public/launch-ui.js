/* Galgame 启动：内置 KiriKiri2（KR）游戏管理 */
(function () {
  'use strict';
  var loading = false;

  function getPlugin() {
    try {
      return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo;
    } catch (e) { return null; }
  }
  function byId(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function setStatus(text, warn) {
    var el = byId('kr-status');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'hint' + (warn ? ' warn' : '');
  }
  // ---------- 启动作品图片：用作品库（VNDB）的封面，没有就用默认图 ----------
  var DEFAULT_COVER = 'icons/icon-192.png';
  var COVER_KEY = 'sz_kr_covers_v1';
  var covers = {};
  var coverQueue = [];
  var coverBusy = false;
  var coverSeen = {};
  try { covers = JSON.parse(localStorage.getItem(COVER_KEY) || '{}') || {}; } catch (e) { covers = {}; }
  function saveCovers() { try { localStorage.setItem(COVER_KEY, JSON.stringify(covers)); } catch (e) {} }
  // ---------- 游玩时长统计（近似：点「启动」到下次回到 App 之间的时间） ----------
  var PLAY_KEY = 'sz_play_stats_v1';
  var playStats = {};
  try { playStats = JSON.parse(localStorage.getItem(PLAY_KEY) || '{}') || {}; } catch (e) { playStats = {}; }
  var coverTargetName = '';
  function savePlayStats() { try { localStorage.setItem(PLAY_KEY, JSON.stringify(playStats)); } catch (e) {} }
  function fmtDuration(ms) {
    ms = Math.max(0, Number(ms) || 0);
    var m = Math.floor(ms / 60000);
    if (m < 60) return m + ' 分钟';
    var h = Math.floor(m / 60);
    if (h < 100) return h + ' 小时 ' + (m % 60) + ' 分钟';
    return Math.floor(h / 24) + ' 天 ' + (h % 24) + ' 小时';
  }
  function playRec(id, name) {
    var r = playStats[id];
    if (!r) { r = playStats[id] = { name: name || '', totalMs: 0, count: 0, last: 0 }; }
    if (name) r.name = name;
    return r;
  }
  function playStart(g) {
    if (!g || !g.id) return;
    try {
      var r = playRec(g.id, g.name || '');
      r.count = (r.count || 0) + 1;
      r.last = Date.now();
      localStorage.setItem('sz_play_pending', JSON.stringify({ id: g.id, name: g.name || '', ts: Date.now() }));
      savePlayStats();
    } catch (e) {}
  }
  function playClose() {
    try {
      var raw = localStorage.getItem('sz_play_pending');
      if (!raw) return;
      var p = JSON.parse(raw);
      localStorage.removeItem('sz_play_pending');
      var dt = Date.now() - (p.ts || 0);
      if (!(dt > 1000) || dt > 24 * 3600 * 1000) return;
      var r = playRec(p.id, p.name || '');
      r.totalMs = (r.totalMs || 0) + dt;
      r.last = Date.now();
      savePlayStats();
    } catch (e) {}
  }
  function showPlayStats() {
    var list = Object.keys(playStats).map(function (id) { return Object.assign({ id: id }, playStats[id]); })
      .filter(function (x) { return (x.totalMs || 0) > 0; });
    var recent = list.slice().sort(function (a, b) { return (b.last || 0) - (a.last || 0); }).slice(0, 8);
    var rank = list.slice().sort(function (a, b) { return (b.totalMs || 0) - (a.totalMs || 0); }).slice(0, 8);
    var m = document.getElementById('play-stats-mask');
    if (m) m.remove();
    var html = '<div id="play-stats-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;max-height:80vh;overflow:auto;min-width:260px">' +
      '<b>游玩统计</b>' +
      '<div style="margin:8px 0 4px;opacity:.8">累计时长排行</div>' +
      (rank.length ? rank.map(function (x, i) { return '<div>' + (i + 1) + '. ' + esc(x.name || x.id) + ' — ' + fmtDuration(x.totalMs) + '</div>'; }).join('') : '<div>还没有记录</div>') +
      '<div style="margin:10px 0 4px;opacity:.8">最近玩过</div>' +
      (recent.length ? recent.map(function (x) { return '<div>' + esc(x.name || x.id) + ' — ' + fmtDuration(x.totalMs) + '</div>'; }).join('') : '<div>—</div>') +
      '<div style="margin-top:12px"><button class="btn ghost" id="play-stats-close" type="button">关闭</button></div>' +
      '</div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('play-stats-close').addEventListener('click', function () { var mm = document.getElementById('play-stats-mask'); if (mm) mm.remove(); });
  }
  window.szShowPlayStats = showPlayStats;
  // ---------- 补丁管理（记录每个游戏装过的补丁：名称 / 版本 / 时间 / 来源） ----------
  var PATCH_KEY = 'sz_patch_log_v1';
  var patchLog = {};
  try { patchLog = JSON.parse(localStorage.getItem(PATCH_KEY) || '{}') || {}; } catch (e) { patchLog = {}; }
  function savePatchLog() { try { localStorage.setItem(PATCH_KEY, JSON.stringify(patchLog)); } catch (e) {} }
  function patchKey(gameId, target) { return gameId ? ('id:' + gameId) : ('t:' + String(target || '')); }
  function patchVersionOf(name) {
    var s = String(name || '');
    var m = /[vV]\s*(\d+(?:\.\d+){1,3})/.exec(s) || /(\d+\.\d+(?:\.\d+){0,2})/.exec(s);
    return m ? m[1] : '';
  }
  function patchListOf(key) { return patchLog[key] || []; }
  function addPatchRecord(key, name, path) {
    var arr = patchLog[key] || (patchLog[key] = []);
    var rec = { name: name || '', version: patchVersionOf(name), path: path || '', time: Date.now() };
    arr.unshift(rec);
    if (arr.length > 50) arr.length = 50;
    savePatchLog();
    return rec;
  }
  function closePatchMgr() { var m = document.getElementById('patch-mgr-mask'); if (m) m.remove(); }
  function openPatchManager(gid, target, gname) {
    closePatchMgr();
    var p = getPlugin();
    var key = patchKey(gid, target);
    function tsOf(t) { var d = new Date(t); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
    function paint(items, native) {
      var arr = items || [];
      var rows = arr.map(function (r, i) {
        var acts = '';
        if (native) {
          if (r.state === 'enabled') acts += '<button class="btn ghost" type="button" data-pm-state="' + esc(r.id) + '" data-pm-to="disabled">停用</button>';
          else acts += '<button class="btn ghost" type="button" data-pm-state="' + esc(r.id) + '" data-pm-to="enabled">启用</button>';
          acts += '<button class="btn ghost" type="button" data-pm-rm="' + esc(r.id) + '">卸载</button>';
        } else {
          acts += '<button class="btn ghost" type="button" data-pm-del="' + i + '">移除记录</button>';
        }
        return '<div style="display:flex;gap:6px;align-items:center;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.08)">' +
          '<div style="flex:1;min-width:0"><div style="word-break:break-all">' + (i + 1) + '. ' + esc(r.name || '补丁') + ((r.version || patchVersionOf(r.name || '')) ? '（v' + esc(r.version || patchVersionOf(r.name || '')) + '）' : '') +
          (native ? ' <span class="hint">' + (r.state === 'enabled' ? '已启用' : '已停用') + (r.fileCount ? ' · ' + r.fileCount + ' 文件' : '') + (r.backedUp ? ' · 备份 ' + r.backedUp : '') + '</span>' : '') + '</div>' +
          '<div style="font-size:12px;opacity:.6">' + (r.time ? tsOf(r.time) : tsOf(r.at || 0)) + ' 安装' + ((r.conflicts && r.conflicts.length) ? ' · 与 ' + esc((r.conflicts || []).join('、')) + ' 有重叠文件' : '') + '</div></div>' +
          acts + '</div>';
      }).join('');
      var html = '<div id="patch-mgr-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
        '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;max-height:80vh;overflow:auto;min-width:280px">' +
        '<b>补丁管理 · ' + esc(gname || '') + '</b>' +
        '<div style="margin:8px 0;opacity:.8">已装补丁（' + arr.length + ' 条）</div>' +
        (arr.length ? rows : '<div style="opacity:.7">还没有从这个游戏装过补丁</div>') +
        '<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap">' +
        '<button class="btn primary" type="button" id="pm-install">安装新补丁…</button>' +
        '<button class="btn ghost" type="button" id="pm-close">关闭</button></div>' +
        '<div style="margin-top:8px;font-size:12px;opacity:.55">' + (native ? '安装时自动备份被覆盖的原文件；停用/卸载会还原原文件；启用会重新覆盖；与已启用补丁有相同文件、且内容不同才标出冲突（内容一样的重复覆盖不算）。' : '支持 zip / rar / 7z，直接解压覆盖到游戏目录；「移除记录」只是清掉记录（不会还原被覆盖的文件）。重复装同名补丁会提示冲突。') + '</div>' +
        '</div></div>';
      closePatchMgr();
      document.body.insertAdjacentHTML('beforeend', html);
      var m = document.getElementById('patch-mgr-mask');
      document.getElementById('pm-close').addEventListener('click', closePatchMgr);
      document.getElementById('pm-install').addEventListener('click', function () { closePatchMgr(); pickPatch(target, gid); });
      Array.prototype.forEach.call(m.querySelectorAll('[data-pm-del]'), function (b) {
        b.addEventListener('click', function () {
          var i = parseInt(b.getAttribute('data-pm-del'), 10) || 0;
          var a2 = patchListOf(key).slice(); a2.splice(i, 1);
          if (a2.length) patchLog[key] = a2; else delete patchLog[key];
          savePatchLog(); openPatchManager(gid, target, gname);
        });
      });
      Array.prototype.forEach.call(m.querySelectorAll('[data-pm-state]'), function (b) {
        b.addEventListener('click', async function () {
          try { await p.patchSetState({ id: b.getAttribute('data-pm-state'), state: b.getAttribute('data-pm-to') }); openPatchManager(gid, target, gname); } catch (e) { setStatus('操作失败：' + ((e && e.message) || e), true); }
        });
      });
      Array.prototype.forEach.call(m.querySelectorAll('[data-pm-rm]'), function (b) {
        b.addEventListener('click', async function () {
          if (!window.confirm('卸载这个补丁并还原被覆盖的原文件？')) return;
          try { await p.patchRemove({ id: b.getAttribute('data-pm-rm') }); openPatchManager(gid, target, gname); } catch (e) { setStatus('卸载失败：' + ((e && e.message) || e), true); }
        });
      });
    }
    if (p && p.patchList) {
      p.patchList({}).then(function (r) {
        var its = (r && r.items) || [];
        its = its.filter(function (x) { return x && x.target && (x.target === target || String(target || '').indexOf(x.target) === 0); });
        paint(its, true);
      }).catch(function () { paint(patchListOf(key), false); });
    } else {
      paint(patchListOf(key), false);
    }
  }
  function coverName(g) {
    var n = String((g && g.name) || '').trim();
    return n;
  }
  function coverProxy(raw) {
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return 'https://suizhi-relay.pages.dev/api/img?u=' + encodeURIComponent(raw);
    return raw;
  }
  function coverSrc(g) {
    var n = coverName(g);
    if (Object.prototype.hasOwnProperty.call(covers, n) && covers[n]) return coverProxy(covers[n]);
    return DEFAULT_COVER;
  }
  window.szKrCoverErr = function (img) {
    img.onerror = null;
    img.src = DEFAULT_COVER;
  };
  function updateCoverDom(name, raw) {
    var imgs = document.querySelectorAll('#kr-list img[data-kr-cover]');
    for (var i = 0; i < imgs.length; i++) {
      if (imgs[i].getAttribute('data-kr-cover') !== name) continue;
      imgs[i].onerror = function () { this.onerror = null; this.src = DEFAULT_COVER; };
      imgs[i].src = raw ? coverProxy(raw) : DEFAULT_COVER;
    }
  }
  function cleanCoverName(name) {
    var s = String(name || '').replace(/\.[A-Za-z0-9]{2,5}$/, '').trim();
    s = s.replace(/[\[【（(].*?[\]】）)]/g, ' ').replace(/\s+/g, ' ').trim();
    return s || String(name || '').trim();
  }
  function fetchCover(g) {
    var name = coverName(g);
    if (!name) return Promise.resolve();
    if (Object.prototype.hasOwnProperty.call(covers, name)) return Promise.resolve();
    if (coverSeen[name]) return Promise.resolve();
    coverSeen[name] = 1;
    var q = cleanCoverName(name);
    var ctrl = new AbortController();
    var tm = setTimeout(function () { ctrl.abort(); }, 8000);
    return fetch('https://api.vndb.org/kana/vn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filters: ['search', '=', q], fields: 'image.url', results: 1 }),
      signal: ctrl.signal,
    }).then(function (r) {
      clearTimeout(tm);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      var it = j && j.results && j.results[0];
      var u = it && it.image && it.image.url ? it.image.url : '';
      covers[name] = u;
      saveCovers();
      updateCoverDom(name, u);
    }).catch(function () {
      clearTimeout(tm);
      delete coverSeen[name];
    });
  }
  function queueCovers(games) {
    for (var i = 0; i < games.length; i++) {
      var g = games[i];
      if (!coverName(g)) continue;
      if (Object.prototype.hasOwnProperty.call(covers, coverName(g))) continue;
      if (coverSeen[coverName(g)]) continue;
      coverQueue.push(g);
    }
    if (coverBusy) return;
    coverBusy = true;
    (async function () {
      while (coverQueue.length) {
        var g = coverQueue.shift();
        try { await fetchCover(g); } catch (e) {}
        await new Promise(function (r) { setTimeout(r, 300); });
      }
      coverBusy = false;
      if (coverQueue.length) { queueCovers([]); }
    })();
  }
  var lastGames = [];
  var lastKrDir = '';
  function render(data, winData) {
    var box = byId('kr-list');
    if (!box) return;
    var krGames = (data && data.games) || [];
    var wGames = ((winData && winData.games) || []).map(function (g) {
      return Object.assign({}, g, { win: true, engine: 'win' });
    });
    var games = krGames.concat(wGames);
    lastGames = games;
    if (!games.length) {
      box.innerHTML = '<div class="kr-empty"><b>还没有导入游戏</b><p>点上面「导入压缩包」或「导入游戏文件夹」，可导入 KR / ONS / Windows 游戏；Windows 也支持在下面导入 exe / 压缩包。</p></div>';
      return;
    }
    box.innerHTML = games.map(function (g) {
      if (g.win) {
        return '<div class="kr-item">' +
          '<img class="kr-thumb" loading="lazy" decoding="async" alt="" src="' + esc(coverSrc(g)) + '" data-kr-cover="' + esc(coverName(g)) + '" onerror="szKrCoverErr(this)">' +
          '<div class="kr-item-main"><div class="kr-item-name"><b>' + esc(g.name || g.exe || 'Windows 游戏') + '</b><span class="kr-tag">Windows 内置</span></div>' +
          '<div class="kr-path">' + esc(g.path || '') + (g.exists === false ? '（文件不见了）' : '') + '</div></div>' +
          '<div class="kr-item-actions">' +
          '<button class="btn primary" type="button" data-win-launch="' + esc(g.id) + '">启动</button>' +
          '<button class="btn ghost" type="button" data-kr-saves="' + esc(g.id) + '">存档</button>' +
          '<button class="btn ghost" type="button" data-win-exe="' + esc(g.id) + '">切 exe</button>' +
          '<button class="btn ghost" type="button" data-space="' + esc(g.id) + '">空间</button>' +
          '<button class="btn ghost" type="button" data-win-args="' + esc(g.id) + '">参数</button>' +
          '<button class="btn ghost" type="button" data-win-patch="' + esc(g.id) + '" data-win-target="' + esc(g.path || '') + '">补丁</button>' +
          '<button class="btn ghost" type="button" data-kr-cover-edit="' + esc(encodeURIComponent(coverName(g))) + '">封面</button>' +
          '<button class="btn ghost" type="button" data-win-del="' + esc(g.id) + '">删除</button>' +
          '</div></div>';
      }
      var isOns = g.engine === 'ons';
      var enc = (g.enc === 'gbk' || g.enc === 'sjis' || g.enc === 'utf8') ? g.enc : 'sjis';
      var tag = isOns ? ('ONS 内置 · ' + enc.toUpperCase()) : 'KR 内置';
      return '<div class="kr-item">' +
        '<img class="kr-thumb" loading="lazy" decoding="async" alt="" src="' + esc(coverSrc(g)) + '" data-kr-cover="' + esc(g.name || '') + '" onerror="szKrCoverErr(this)">' +
        '<div class="kr-item-main"><div class="kr-item-name"><b>' + esc(g.name || g.id) + '</b><span class="kr-tag">' + tag + '</span></div>' +
        '<div class="kr-path">' + esc(g.path || '') + (playStats[g.id] && playStats[g.id].totalMs ? ' · 已玩 ' + esc(fmtDuration(playStats[g.id].totalMs)) : '') + '</div></div>' +
        '<div class="kr-item-actions">' +
        '<button class="btn primary" type="button" data-kr-launch="' + esc(g.id) + '">启动</button>' +
        '<button class="btn ghost" type="button" data-kr-shortcut="' + esc(g.id) + '">快捷方式</button>' +
        (isOns ? '<button class="btn ghost" type="button" data-kr-enc="' + esc(g.id) + '">编码</button>' : '') +
        '<button class="btn ghost" type="button" data-kr-cover-edit="' + esc(encodeURIComponent(coverName(g))) + '">封面</button>' +
        '<button class="btn ghost" type="button" data-kr-saves="' + esc(g.id) + '">存档</button>' +
        '<button class="btn ghost" type="button" data-space="' + esc(g.id) + '">空间</button>' +
        '<button class="btn ghost" type="button" data-kr-entry="' + esc(g.id) + '" data-kr-entrydir="' + esc(g.path || '') + '">换启动文件</button>' +
        '<button class="btn ghost" type="button" data-kr-patch="' + esc(g.id) + '" data-kr-target="' + esc(g.path || '') + '">补丁</button>' +
        '<button class="btn ghost" type="button" data-kr-del="' + esc(g.id) + '">删除</button>' +
        '</div></div>';
    }).join('');
    queueCovers(krGames.concat(wGames));
    var inst = (winData && winData.installed) || {};
    if (inst.builtin) winSetStatus(inst.ready ? '内置 Windows 引擎已就绪（Wine + Box64 + XServer）' : '内置 Windows 引擎会在第一次启动时自动初始化');
  }
  async function refresh() {
    var box = byId('kr-list');
    var p = getPlugin();
    if (!p || !p.krList) {
      if (box) box.innerHTML = '<div class="kr-empty"><b>仅手机版支持启动</b><p>网页版没有内置 KR 引擎；请用安卓 App。</p></div>';
      setStatus('网页版不可用', true);
      return;
    }
    if (loading) return;
    loading = true;
    setStatus('读取中…');
    try {
      var d = await p.krList();
      lastKrDir = (d && d.dir) || lastKrDir;
      var w = null;
      if (p.winList) { try { w = await p.winList(); } catch (e) {} }
      render(d, w);
      var krOk = !!(d && d.available);
      var onsOk = !!(d && d.onsAvailable);
      if (krOk || onsOk) {
        setStatus('内置引擎已就绪：' + (krOk ? 'KR' : '') + (krOk && onsOk ? ' / ' : '') + (onsOk ? 'ONS' : ''));
      } else {
        setStatus('当前设备不支持内置 KR / ONS 引擎', true);
      }
    } catch (e) {
      render({ games: [] }, null);
      setStatus('读取失败：' + ((e && e.message) || e), true);
    } finally {
      loading = false;
    }
  }
  // ---------- 应用内文件浏览器（需要「所有文件访问」权限，不再只能看到下载目录） ----------
  var pickerState = { mode: 'dir', path: '', parent: '', patchTarget: '', entryGameId: '' };
  function fmtSize(n) {
    n = Number(n || 0);
    if (n >= 1073741824) return (n / 1073741824).toFixed(1) + 'GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + 'MB';
    if (n >= 1024) return Math.round(n / 1024) + 'KB';
    return n + 'B';
  }
  function ensurePicker() {
    var m = byId('kr-picker');
    if (m) return m;
    m = document.createElement('div');
    m.id = 'kr-picker';
    m.className = 'kr-picker';
    m.hidden = true;
    m.innerHTML = '<div class="kr-picker-card">' +
      '<div class="kr-picker-head"><b id="kr-picker-title">选择</b><button class="btn ghost" type="button" id="kr-picker-close">关闭</button></div>' +
      '<div class="kr-picker-path" id="kr-picker-path"></div>' +
      '<div class="kr-picker-roots" id="kr-picker-roots"></div>' +
      '<div class="kr-picker-pass" id="kr-picker-pass-wrap"><input id="kr-picker-pass" type="password" autocomplete="off" placeholder="压缩包密码（没有就留空）"></div>' +
      '<div class="kr-picker-list" id="kr-picker-list"></div>' +
      '<div class="kr-picker-foot"><button class="btn ghost" type="button" id="kr-picker-up">← 上级</button>' +
      '<button class="btn primary" type="button" id="kr-picker-here">选这个文件夹</button></div>' +
      '</div>';
    document.body.appendChild(m);
    byId('kr-picker-close').addEventListener('click', function () { m.hidden = true; });
    byId('kr-picker-up').addEventListener('click', function () { if (pickerState.parent) loadPickerPath(pickerState.parent); });
    byId('kr-picker-here').addEventListener('click', chooseFolder);
    byId('kr-picker-list').addEventListener('click', function (e) {
      var d = e.target.closest ? e.target.closest('[data-kr-pdir]') : null;
      if (d) { loadPickerPath(d.getAttribute('data-kr-pdir')); return; }
      var f = e.target.closest ? e.target.closest('[data-kr-pfile]') : null;
      if (f) {
        if (pickerState.mode === 'exe') winImport(f.getAttribute('data-kr-pfile'), f.getAttribute('data-kr-pname') || '');
        else if (pickerState.mode === 'winarchive') winImportArchive(f.getAttribute('data-kr-pfile'), f.getAttribute('data-kr-pname') || '');
        else if (pickerState.mode === 'patch') { if (pickerState.autoPatch) autoPatchVisit(f.getAttribute('data-kr-pfile'), f.getAttribute('data-kr-pname') || ''); else applyPatch(f.getAttribute('data-kr-pfile'), f.getAttribute('data-kr-pname') || ''); }
        else if (pickerState.mode === 'saverestore') restoreSaveZip(f.getAttribute('data-kr-pfile'), f.getAttribute('data-kr-pname') || '');
        else if (pickerState.mode === 'krentry') manualEntryImport(f.getAttribute('data-kr-pfile') || '');
        else if (pickerState.mode === 'setentry') setEntryFile(f.getAttribute('data-kr-pfile') || '');
        else chooseArchive(f.getAttribute('data-kr-pfile'), f.getAttribute('data-kr-pname') || '');
      }
    });
    byId('kr-picker-roots').addEventListener('click', function (e) {
      var r = e.target.closest ? e.target.closest('[data-kr-root]') : null;
      if (r) loadPickerPath(r.getAttribute('data-kr-root'));
    });
    m.addEventListener('click', function (e) { if (e.target === m) m.hidden = true; });
    return m;
  }
  function renderPickerRoots(roots) {
    var box = byId('kr-picker-roots');
    if (!box) return;
    box.innerHTML = (roots || []).map(function (r) {
      return '<button class="kr-root-btn" type="button" data-kr-root="' + esc(r.path) + '">' + esc(r.name || r.path) + '</button>';
    }).join('');
  }
  async function loadPickerPath(path) {
    var p = getPlugin();
    var list = byId('kr-picker-list');
    if (!list) return;
    list.innerHTML = '<p class="hint">读取中…</p>';
    try {
      var r = await p.fsList({ path: path });
      pickerState.path = r.path || path;
      pickerState.parent = r.parent || '';
      var pe = byId('kr-picker-path');
      if (pe) pe.textContent = pickerState.path;
      var items = r.items || [];
      var html = '';
      items.forEach(function (it) {
        if (it.dir) {
          html += '<button class="kr-pick-row" type="button" data-kr-pdir="' + esc(it.path) + '"><span class="kr-pick-ico">📁</span><span>' + esc(it.name) + '</span></button>';
        } else if ((pickerState.mode === 'file' || pickerState.mode === 'winarchive' || pickerState.mode === 'patch' || pickerState.mode === 'saverestore') && (it.archive || /\.(zip|rar|7z|tar|gz|bz2|xz|tgz)$/i.test(it.name || ''))) {
          html += '<button class="kr-pick-row" type="button" data-kr-pfile="' + esc(it.path) + '" data-kr-pname="' + esc(it.name) + '">' +
            '<span class="kr-pick-ico">📦</span><span>' + esc(it.name) + '</span><span class="kr-pick-size">' + esc(fmtSize(it.size)) + '</span></button>';
        } else if ((pickerState.mode === 'krentry' || pickerState.mode === 'setentry') && !it.dir) {
          html += '<button class="kr-pick-row" type="button" data-kr-pfile="' + esc(it.path) + '" data-kr-pname="' + esc(it.name) + '">' +
            '<span class="kr-pick-ico">📄</span><span>' + esc(it.name) + '</span><span class="kr-pick-size">' + esc(fmtSize(it.size)) + '</span></button>';
        } else if (pickerState.mode === 'exe' && /\.(exe|bat)$/i.test(it.name || '')) {
          html += '<button class="kr-pick-row" type="button" data-kr-pfile="' + esc(it.path) + '" data-kr-pname="' + esc(it.name) + '">' +
            '<span class="kr-pick-ico">🪟</span><span>' + esc(it.name) + '</span><span class="kr-pick-size">' + esc(fmtSize(it.size)) + '</span></button>';
        }
      });
      if (!html) html = '<p class="hint">这个文件夹里没有可选项。</p>';
      list.innerHTML = html;
    } catch (e) {
      list.innerHTML = '<p class="hint warn">读取失败：' + esc((e && e.message) || e) + '</p>';
    }
  }
  async function openPicker(mode, startPath) {
    var p = getPlugin();
    if (!p || !p.fsList) { setStatus('仅手机版支持导入', true); return; }
    try {
      if (p.fsAllFiles) {
        var all = await p.fsAllFiles();
        if (!all || !all.granted) {
          setStatus('需要「所有文件访问」权限才能浏览手机里的游戏文件夹。正在打开授权页，允许后回来再点一次导入。', true);
          if (p.fsRequestAllFiles) { try { await p.fsRequestAllFiles(); } catch (e) {} }
          return;
        }
      }
      pickerState.mode = mode;
      var m = ensurePicker();
      byId('kr-picker-title').textContent = mode === 'dir' ? '选择游戏文件夹（KR / ONS / Windows）' : (mode === 'exe' ? '选择 Windows 游戏 exe' : (mode === 'patch' ? '选择补丁压缩包（zip / rar / 7z）' : (mode === 'saverestore' ? '选择存档备份 zip' : ((mode === 'krentry' || mode === 'setentry') ? '手动选择启动文件（.xp3 / .exe / nscript.dat 等）' : (mode === 'winarchive' ? '选择 Windows 游戏压缩包' : '选择 galgame 压缩包')))));
      byId('kr-picker-here').hidden = mode !== 'dir';
      var pwWrap = byId('kr-picker-pass-wrap');
      if (pwWrap) pwWrap.hidden = !(mode === 'file' || mode === 'winarchive' || mode === 'patch');
      var pwEl = byId('kr-picker-pass');
      if (pwEl) pwEl.value = '';
      m.hidden = false;
      setStatus('');
      var roots = await p.fsRoots();
      renderPickerRoots((roots && roots.roots) || []);
      var list = (roots && roots.roots) || [];
      if (startPath) await loadPickerPath(startPath);
      else if (list.length) await loadPickerPath(list[0].path);
    } catch (e) {
      setStatus('打开文件浏览器失败：' + ((e && e.message) || e), true);
    }
  }
  function guessGameForPatch(patchName) {
    var pn = String(patchName || '').replace(/\.[A-Za-z0-9]{2,5}$/, '');
    function simp(s) { return String(s || '').toLowerCase().replace(/[\s\u3000·・:：\-–—_'"“”‘’()（）\[\]【】!！?？,，.。~～＊*×✕★☆]/g, ''); }
    var pnS = simp(pn); if (!pnS) return null;
    var best = null, bs = 0;
    for (var i = 0; i < lastGames.length; i++) {
      var g = lastGames[i]; var gn = simp(g.name || ''); if (!gn) continue;
      var sc = 0;
      if (pnS.indexOf(gn) >= 0) sc = Math.min(1, gn.length / Math.max(4, pnS.length) + 0.4);
      else if (gn.indexOf(pnS) >= 0) sc = 0.7;
      else {
        var hit = 0; for (var k = 0; k < gn.length - 1; k++) { if (pnS.indexOf(gn.substr(k, 2)) >= 0) hit++; }
        sc = (2 * hit) / Math.max(1, (gn.length - 1) + (pnS.length - 1)) * 0.8;
      }
      if (sc > bs) { bs = sc; best = g; }
    }
    return bs >= 0.35 ? best : null;
  }
  async function autoPatchVisit(path, name) {
    var g = guessGameForPatch(name || path);
    if (!g) { setStatus('没能从文件名识别出是哪个游戏：请到该游戏卡片点「补丁」再选这个压缩包', true); return; }
    pickerState.patchTarget = g.path || '';
    pickerState.patchKey = patchKey(g.id, g.path || '');
    setStatus('识别为：' + (g.name || '') + '，正在安装补丁…');
    await applyPatch(path, name);
  }
  async function pickPatch(target, gameId) {
    pickerState.autoPatch = false;
    pickerState.patchTarget = target || '';
    pickerState.patchKey = patchKey(gameId || '', target || '');
    openPicker('patch');
  }
  function pickPatchAuto() {
    pickerState.autoPatch = true;
    pickerState.patchTarget = '';
    pickerState.patchKey = '';
    openPicker('patch');
  }
  async function applyPatch(path, name) {
    var p = getPlugin();
    if (!p || (!p.krImportPatch && !p.patchApply)) { setStatus('当前版本不支持补丁安装', true); return; }
    var pwEl = byId('kr-picker-pass');
    var password = pwEl ? pwEl.value : '';
    var target = pickerState.patchTarget || '';
    var m = byId('kr-picker');
    if (m) m.hidden = true;
    setStatus('正在安装补丁…');
    try {
      var r = null;
      if (p.patchApply) r = await p.patchApply({ path: path, target: target, password: password || '', name: name || '' });
      else r = await p.krImportPatch({ path: path, target: target, password: password || '' });
      if (pickerState.patchKey) addPatchRecord(pickerState.patchKey, name || '', path || '');
      setStatus((r && r.message) || '补丁已自动安装');
      await refresh();
    } catch (e) {
      setStatus('安装补丁失败：' + ((e && e.message) || e), true);
    }
  }
  // ---------- 存档管理（KR / ONS 存档目录 kr/save/<id>） ----------
  function krSafeName(s) {
    s = String(s == null ? '' : s).trim() || 'KR游戏';
    s = s.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
    if (s.length > 60) s = s.substring(0, 60);
    return s || 'KR游戏';
  }
  function saveDirOf(g) {
    if (!lastKrDir || !g || !g.id || g.win) return '';
    return lastKrDir + '/save/' + krSafeName(g.id);
  }
  async function waitFsJob(job) {
    var p = getPlugin();
    if (!job) return { status: 'error', message: '没有任务 id' };
    for (var i = 0; i < 1800; i++) {
      await new Promise(function (r) { setTimeout(r, 400); });
      var j = await p.fsJob({ id: job });
      if (j && j.status && j.status !== 'running') return j;
    }
    return { status: 'timeout', message: '等待超时' };
  }
  async function openWinSaveManager(g) {
    var p = getPlugin();
    if (!p || !p.winSaveInfo) { window.alert('当前版本不支持 Windows 存档管理'); return; }
    var old = document.getElementById('save-mgr-mask'); if (old) old.remove();
    var info = null;
    try { info = await p.winSaveInfo({}); } catch (e) { setStatus('查找 Windows 存档目录失败：' + ((e && e.message) || e), true); return; }
    var dirs = (info && info.dirs) || [];
    var rows = dirs.map(function (d, i) {
      return '<div style="padding:4px 0;border-bottom:1px solid rgba(255,255,255,.08)">' +
        '<div style="word-break:break-all"><b>' + esc(d.label) + '</b></div>' +
        '<div class="hint" style="font-size:11px;word-break:break-all">' + esc(d.path) + '</div>' +
        '<div style="margin-top:4px"><button class="btn ghost" type="button" data-wsave-bak="' + i + '">备份此目录</button> ' +
        '<button class="btn ghost" type="button" data-wsave-res="' + i + '">恢复到此处…</button> ' +
        '<button class="btn ghost" type="button" data-wsave-cup="' + i + '">传到云端</button> ' +
        '<span class="hint" data-wsave-size="' + i + '"></span></div></div>';
    }).join('');
    var html = '<div id="save-mgr-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;max-height:80vh;overflow:auto;min-width:300px">' +
      '<b>Windows 存档 · ' + esc(g.name || '') + '</b>' +
      '<div class="hint" style="font-size:11px;word-break:break-all">容器 rootfs：' + esc((info && info.root) || '') + '</div>' +
      '<div class="hint">找到的常见存档目录（Wine 容器 C 盘）：</div>' +
      (rows || '<p class="hint">还没找到容器里的存档目录（先启动一次 Windows 游戏让它创建容器）</p>') +
      '<div style="margin-top:8px"><button class="btn ghost" type="button" id="save-close">关闭</button> <button class="btn ghost" type="button" id="wsave-cloud-list">云端存档…</button></div>' +
      '<div class="hint" id="save-mgr-msg"></div></div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('save-close').addEventListener('click', function () { var m = document.getElementById('save-mgr-mask'); if (m) m.remove(); });
    var mk = document.getElementById('save-mgr-mask');
    dirs.forEach(function (d, i) {
      p.dirStats({ path: d.path }).then(function (r) {
        var el = mk.querySelector('[data-wsave-size="' + i + '"]');
        if (el) el.textContent = fmtSize(Number((r && r.bytes) || 0)) + ' · ' + ((r && r.files) || 0) + ' 个文件';
      }).catch(function () {});
    });
    mk.addEventListener('click', async function (ev) {
      var b = ev.target.closest ? ev.target.closest('button') : null; if (!b) return;
      var msg = document.getElementById('save-mgr-msg');
      var bi = b.getAttribute('data-wsave-bak'); var ri = b.getAttribute('data-wsave-res');
      if (bi != null) {
        var d = dirs[Number(bi)];
        try {
          var stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 13);
          var dest = '/storage/emulated/0/Download/穗织工坊Win存档_' + krSafeName(g.name || g.id) + '_' + stamp + '.zip';
          if (msg) msg.textContent = '正在压缩该目录…';
          var z = await p.fsZip({ paths: [d.path], dest: dest });
          var j = await waitFsJob(z && z.job);
          if (msg) msg.textContent = (j && j.status === 'done' ? '已备份：' : '备份结果(' + (j && j.status) + ')：') + dest;
        } catch (e) { if (msg) msg.textContent = '备份失败：' + ((e && e.message) || e); }
        return;
      }
      if (ri != null) {
        var d2 = dirs[Number(ri)];
        var m = document.getElementById('save-mgr-mask'); if (m) m.remove();
        pickerState.saveRestoreDir = d2.path;
        pickerState.saveRestoreGame = g.name || '';
        openPicker('saverestore');
        return;
      }
      var ci = b.getAttribute('data-wsave-cup');
      if (ci != null) {
        var d3 = dirs[Number(ci)];
        var tk0 = ''; try { var acc = JSON.parse(localStorage.getItem('steam-lows.account') || 'null'); tk0 = acc && acc.token ? acc.token : ''; } catch (e) {}
        if (!tk0) { if (msg) msg.textContent = '云端存档需要先登录账号（我的 → 账号）'; return; }
        try {
          var stamp0 = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 13);
          var dest0 = '/storage/emulated/0/Download/穗织工坊Win云端_' + d3.label.replace(/[\/:*?"<>|s]+/g, '_') + '_' + stamp0 + '.zip';
          if (msg) msg.textContent = '正在压缩…';
          var z0 = await p.fsZip({ paths: [d3.path], dest: dest0 });
          var j0 = await waitFsJob(z0 && z0.job);
          if (!j0 || j0.status !== 'done') { if (msg) msg.textContent = '压缩失败：' + ((j0 && j0.message) || ''); return; }
          if (msg) msg.textContent = '正在上传到云端…';
          var rd0 = await p.fsReadBase64({ path: dest0 });
          var r0 = await fetch('https://suizhi-relay.pages.dev/api/saves/upload', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk0 },
            body: JSON.stringify({ gameKey: g.id + '_win', name: d3.label + '|' + stamp0 + '.zip', data: rd0 && rd0.data })
          });
          var dj0 = await r0.json().catch(function () { return null; });
          if (!r0.ok || !dj0 || dj0.error) throw new Error((dj0 && dj0.error) || ('HTTP ' + r0.status));
          if (msg) msg.textContent = dj0.message || '已上传到云端';
        } catch (e) { if (msg) msg.textContent = '上传失败：' + ((e && e.message) || e); }
        return;
      }
    });
    var cloudBtn = document.getElementById('wsave-cloud-list');
    if (cloudBtn) cloudBtn.addEventListener('click', async function () {
      var msg = document.getElementById('save-mgr-msg');
      var tk = ''; try { var acc2 = JSON.parse(localStorage.getItem('steam-lows.account') || 'null'); tk = acc2 && acc2.token ? acc2.token : ''; } catch (e) {}
      if (!tk) { if (msg) msg.textContent = '云端存档需要先登录账号（我的 → 账号）'; return; }
      try {
        if (msg) msg.textContent = '读取云端存档列表…';
        var rr = await fetch('https://suizhi-relay.pages.dev/api/saves/list?gameKey=' + encodeURIComponent(g.id + '_win'), { headers: { Authorization: 'Bearer ' + tk } });
        var rj = await rr.json().catch(function () { return null; });
        if (!rr.ok || !rj || rj.error) throw new Error((rj && rj.error) || ('HTTP ' + rr.status));
        var items = rj.items || [];
        var old2 = document.getElementById('wsave-cloud-mask'); if (old2) old2.remove();
        var rows2 = items.map(function (x) {
          var lbl = String(x.name || '').split('|')[0];
          var d4 = null; for (var k = 0; k < dirs.length; k++) if (dirs[k].label === lbl) { d4 = dirs[k]; break; }
          return '<div style="display:flex;gap:6px;align-items:center;padding:4px 0;border-bottom:1px solid rgba(255,255,255,.08)">' +
            '<div style="flex:1;min-width:0;word-break:break-all">' + esc(lbl) + ' <span class="hint">' + fmtSize(Number(x.size || 0)) + ' · ' + new Date(x.at).toLocaleString() + '</span></div>' +
            (d4 ? '<button class="btn ghost" type="button" data-wcloud-get="' + x.id + '" data-wcloud-label="' + esc(lbl) + '">恢复到该目录</button>' : '<span class="hint">目录已不存在</span>') +
            '<button class="btn ghost" type="button" data-wcloud-del="' + x.id + '">删除</button></div>';
        }).join('');
        var html2 = '<div id="wsave-cloud-mask" style="position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
          '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;max-height:80vh;overflow:auto;min-width:280px">' +
          '<b>Windows 云端存档 · ' + esc(g.name || '') + '</b>' + (rows2 || '<p class="hint">云端还没有这个游戏的 Windows 存档</p>') +
          '<div style="margin-top:8px"><button class="btn ghost" type="button" id="wsave-cloud-close">关闭</button></div></div></div>';
        document.body.insertAdjacentHTML('beforeend', html2);
        document.getElementById('wsave-cloud-close').addEventListener('click', function () { var m2 = document.getElementById('wsave-cloud-mask'); if (m2) m2.remove(); });
        var mk2 = document.getElementById('wsave-cloud-mask');
        mk2.addEventListener('click', async function (ev2) {
          var gb2 = ev2.target.closest ? ev2.target.closest('[data-wcloud-get]') : null;
          var db2 = ev2.target.closest ? ev2.target.closest('[data-wcloud-del]') : null;
          if (gb2) {
            var lbl = gb2.getAttribute('data-wcloud-label') || '';
            var d5 = null; for (var k2 = 0; k2 < dirs.length; k2++) if (dirs[k2].label === lbl) { d5 = dirs[k2]; break; }
            if (!d5) return;
            try {
              if (msg) msg.textContent = '下载云端存档并恢复…';
              var r2 = await fetch('https://suizhi-relay.pages.dev/api/saves/download?id=' + gb2.getAttribute('data-wcloud-get'), { headers: { Authorization: 'Bearer ' + tk } });
              var j2 = await r2.json().catch(function () { return null; });
              if (!r2.ok || !j2 || j2.error) throw new Error((j2 && j2.error) || ('HTTP ' + r2.status));
              var tp = '/storage/emulated/0/Download/穗织工坊Win云端恢复_' + stampOf() + '.zip';
              await p.fsWriteBase64({ path: tp, data: j2.data });
              var ex = await p.fsExtract({ path: tp, dest: d5.path });
              var jj = await waitFsJob(ex && ex.job);
              if (msg) msg.textContent = (jj && jj.status === 'done') ? ('已恢复到：' + lbl) : ('恢复失败：' + ((jj && jj.message) || ''));
            } catch (e) { if (msg) msg.textContent = '恢复失败：' + ((e && e.message) || e); }
            return;
          }
          if (db2) {
            try { await fetch('https://suizhi-relay.pages.dev/api/saves/delete', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk }, body: JSON.stringify({ id: Number(db2.getAttribute('data-wcloud-del')) }) }); db2.closest('div').remove(); } catch (e) {}
          }
        });
      } catch (e) { if (msg) msg.textContent = '读取云端列表失败：' + ((e && e.message) || e); }
    });
  }
  function stampOf() { return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 13); }
  async function openSaveManager(gid) {
    var g = null;
    for (var i = 0; i < lastGames.length; i++) if (lastGames[i].id === gid) { g = lastGames[i]; break; }
    if (!g) return;
    var p = getPlugin();
    if (g.win) { openWinSaveManager(g); return; }
    var dir = saveDirOf(g);
    if (!dir) { setStatus('还读不到存档目录，先点「刷新列表」再来', true); return; }
    var old = document.getElementById('save-mgr-mask'); if (old) old.remove();
    var files = null;
    try { var r = await p.fsList({ path: dir }); files = (r && r.items) || []; } catch (e) { files = null; }
    var listHtml = '';
    if (!files) listHtml = '<p class="hint warn">读不到存档文件夹：' + esc(dir) + '（可能还没玩过 / 还没存过档）</p>';
    else if (!files.length) listHtml = '<p class="hint">这个游戏的存档文件夹还是空的（还没玩过 / 没存过档）。</p>';
    else {
      var total = 0;
      listHtml = files.map(function (f) {
        if (!f.dir) total += Number(f.size || 0);
        return '<div style="padding:3px 0;border-bottom:1px solid rgba(255,255,255,.08)">' + (f.dir ? '📁 ' : '📄 ') + esc(f.name) + ' <span class="hint">' + (f.dir ? '' : fmtSize(Number(f.size || 0))) + '</span></div>';
      }).join('');
      listHtml += '<p class="hint">共 ' + files.length + ' 项，合计 ' + fmtSize(total) + '</p>';
    }
    var html = '<div id="save-mgr-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;max-height:80vh;overflow:auto;min-width:280px">' +
      '<b>存档管理 · ' + esc(g.name || '') + '</b>' +
      '<div class="hint" style="font-size:12px;word-break:break-all">存档目录：' + esc(dir) + '</div>' +
      '<div style="margin:6px 0">' + listHtml + '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
      '<button class="btn primary" type="button" id="save-backup">备份到手机（zip）</button>' +
      '<button class="btn ghost" type="button" id="save-restore">从备份恢复…</button>' +
      '<button class="btn ghost" type="button" id="save-cloud-up">上传到云端</button>' +
      '<button class="btn ghost" type="button" id="save-cloud-down">云端恢复…</button>' +
      '<button class="btn ghost" type="button" id="save-close">关闭</button></div>' +
      '<div class="hint" id="save-mgr-msg" style="margin-top:6px"></div></div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('save-close').addEventListener('click', function () { var m = document.getElementById('save-mgr-mask'); if (m) m.remove(); });
    document.getElementById('save-backup').addEventListener('click', async function () {
      var msg = document.getElementById('save-mgr-msg');
      try {
        if (!files || !files.length) { if (msg) msg.textContent = '没有存档可备份'; return; }
        var stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 13);
        var dest = '/storage/emulated/0/Download/穗织工坊存档_' + krSafeName(g.name || g.id) + '_' + stamp + '.zip';
        if (msg) msg.textContent = '正在压缩备份…';
        var z = await p.fsZip({ paths: files.map(function (f) { return f.path; }), dest: dest });
        var j = await waitFsJob(z && z.job);
        if (msg) msg.textContent = (j && j.status === 'done' ? '已备份：' : '备份结果(' + (j && j.status) + ')：') + dest + (j && j.message ? ' ' + j.message : '');
      } catch (e) { if (msg) msg.textContent = '备份失败：' + ((e && e.message) || e); }
    });
    document.getElementById('save-restore').addEventListener('click', function () {
      var m = document.getElementById('save-mgr-mask'); if (m) m.remove();
      pickerState.saveRestoreDir = dir;
      pickerState.saveRestoreGame = g.name || '';
      openPicker('saverestore');
    });
    function saveToken() {
      try { var a = JSON.parse(localStorage.getItem('steam-lows.account') || 'null'); return a && a.token ? a.token : ''; } catch (e) { return ''; }
    }
    document.getElementById('save-cloud-up').addEventListener('click', async function () {
      var msg = document.getElementById('save-mgr-msg');
      var tk = saveToken();
      if (!tk) { if (msg) msg.textContent = '云端存档需要先登录账号（我的 → 账号）'; return; }
      try {
        if (!files || !files.length) { if (msg) msg.textContent = '没有存档可上传'; return; }
        var stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 13);
        var dest = '/storage/emulated/0/Download/穗织工坊云端_' + krSafeName(g.name || g.id) + '_' + stamp + '.zip';
        if (msg) msg.textContent = '正在压缩…';
        var z = await p.fsZip({ paths: files.map(function (f) { return f.path; }), dest: dest });
        var j = await waitFsJob(z && z.job);
        if (!j || j.status !== 'done') { if (msg) msg.textContent = '压缩失败：' + ((j && j.message) || ''); return; }
        if (msg) msg.textContent = '正在上传到云端…';
        var rd = await p.fsReadBase64({ path: dest });
        var r = await fetch('https://suizhi-relay.pages.dev/api/saves/upload', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk },
          body: JSON.stringify({ gameKey: g.id, name: krSafeName(g.name || g.id) + '_' + stamp + '.zip', data: rd && rd.data })
        });
        var dj = await r.json().catch(function () { return null; });
        if (!r.ok || !dj || dj.error) throw new Error((dj && dj.error) || ('HTTP ' + r.status));
        if (msg) msg.textContent = dj.message || '已上传到云端';
      } catch (e) { if (msg) msg.textContent = '上传失败：' + ((e && e.message) || e); }
    });
    document.getElementById('save-cloud-down').addEventListener('click', async function () {
      var msg = document.getElementById('save-mgr-msg');
      var tk = saveToken();
      if (!tk) { if (msg) msg.textContent = '云端存档需要先登录账号（我的 → 账号）'; return; }
      try {
        if (msg) msg.textContent = '正在读取云端存档列表…';
        var r = await fetch('https://suizhi-relay.pages.dev/api/saves/list?gameKey=' + encodeURIComponent(g.id), { headers: { Authorization: 'Bearer ' + tk } });
        var dj = await r.json().catch(function () { return null; });
        if (!r.ok || !dj || dj.error) throw new Error((dj && dj.error) || ('HTTP ' + r.status));
        var items = dj.items || [];
        var old = document.getElementById('save-cloud-mask'); if (old) old.remove();
        var rows = items.map(function (x) {
          var d = new Date(x.at);
          return '<div style="display:flex;gap:6px;align-items:center;padding:4px 0;border-bottom:1px solid rgba(255,255,255,.08)">' +
            '<div style="flex:1;min-width:0;word-break:break-all">' + esc(x.name) + ' <span class="hint">' + fmtSize(Number(x.size || 0)) + ' · ' + d.toLocaleString() + '</span></div>' +
            '<button class="btn ghost" type="button" data-save-cloud-get="' + x.id + '" data-save-cloud-name="' + esc(x.name) + '">恢复</button>' +
            '<button class="btn ghost" type="button" data-save-cloud-del="' + x.id + '">删除</button></div>';
        }).join('');
        var html = '<div id="save-cloud-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
          '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;max-height:80vh;overflow:auto;min-width:280px">' +
          '<b>云端存档 · ' + esc(g.name || '') + '</b>' +
          (rows || '<p class="hint">云端还没有这个游戏的存档</p>') +
          '<div style="margin-top:8px"><button class="btn ghost" type="button" id="save-cloud-close">关闭</button></div></div></div>';
        document.body.insertAdjacentHTML('beforeend', html);
        document.getElementById('save-cloud-close').addEventListener('click', function () { var m = document.getElementById('save-cloud-mask'); if (m) m.remove(); });
        var mk = document.getElementById('save-cloud-mask');
        mk.addEventListener('click', async function (ev) {
          var gb = ev.target.closest ? ev.target.closest('[data-save-cloud-get]') : null;
          var db = ev.target.closest ? ev.target.closest('[data-save-cloud-del]') : null;
          if (gb) {
            try {
              if (msg) msg.textContent = '正在下载云端存档并恢复…';
              var rr = await fetch('https://suizhi-relay.pages.dev/api/saves/download?id=' + gb.getAttribute('data-save-cloud-get'), { headers: { Authorization: 'Bearer ' + tk } });
              var rj = await rr.json().catch(function () { return null; });
              if (!rr.ok || !rj || rj.error) throw new Error((rj && rj.error) || ('HTTP ' + rr.status));
              var tmpPath = '/storage/emulated/0/Download/穗织工坊云端恢复_' + krSafeName(g.name || g.id) + '.zip';
              await p.fsWriteBase64({ path: tmpPath, data: rj.data });
              var x = await p.fsExtract({ path: tmpPath, dest: dir });
              var jj = await waitFsJob(x && x.job);
              if (jj && jj.status === 'done') { if (msg) msg.textContent = '已从云端恢复存档'; var m2 = document.getElementById('save-cloud-mask'); if (m2) m2.remove(); }
              else if (msg) msg.textContent = '恢复失败：' + ((jj && jj.message) || '');
            } catch (e) { if (msg) msg.textContent = '云端恢复失败：' + ((e && e.message) || e); }
            return;
          }
          if (db) {
            try { await fetch('https://suizhi-relay.pages.dev/api/saves/delete', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk }, body: JSON.stringify({ id: Number(db.getAttribute('data-save-cloud-del')) }) });
              db.closest('div').remove();
            } catch (e) {}
          }
        });
      } catch (e) { if (msg) msg.textContent = '读取云端列表失败：' + ((e && e.message) || e); }
    });
  }
  async function restoreSaveZip(path, name) {
    var p = getPlugin();
    var dir = pickerState.saveRestoreDir || '';
    if (!dir) return;
    var m = byId('kr-picker'); if (m) m.hidden = true;
    setStatus('正在恢复存档：' + (name || '') + ' → ' + (pickerState.saveRestoreGame || ''));
    try {
      var x = await p.fsExtract({ path: path, dest: dir });
      var j = await waitFsJob(x && x.job);
      if (j && j.status === 'done') setStatus('存档已恢复：' + (pickerState.saveRestoreGame || ''));
      else setStatus('恢复失败：' + ((j && j.message) || (j && j.status) || '未知错误'), true);
    } catch (e) { setStatus('恢复失败：' + ((e && e.message) || e), true); }
  }
  async function chooseFolder() {
    var p = getPlugin();
    if (!p || !p.krImportFolderPath) { setStatus('当前版本不支持导入文件夹', true); return; }
    var path = pickerState.path;
    if (!path) return;
    var m = byId('kr-picker');
    if (m) m.hidden = true;
    setStatus('正在导入文件夹…');
    try {
      var g = await p.krImportFolderPath({ path: path });
      setStatus((g && g.message) ? (g.message + '，正在刷新…') : ('导入完成：' + ((g && g.name) || 'KR 游戏') + '，正在刷新…'));
      await refresh();
    } catch (e) {
      var msg = String((e && e.message) || e);
      if (/没找到|手动选择|没识别/.test(msg)) {
        setStatus('没识别到启动文件：请在下面的文件列表里手动点选要启动的文件（.xp3 / .exe / nscript.dat 等）', true);
        openPicker('krentry', path);
      } else {
        setStatus('导入失败：' + msg, true);
      }
    }
  }
  async function manualEntryImport(fp) {
    var p = getPlugin();
    if (!p || !p.krImportFolderPath) { setStatus('当前版本不支持手动选择启动文件', true); return; }
    var dir = pickerState.path || '';
    var m = byId('kr-picker'); if (m) m.hidden = true;
    setStatus('正在用选中的启动文件导入…');
    try {
      var g = await p.krImportFolderPath({ path: dir, entry: fp });
      setStatus((g && g.message) ? (g.message + '，正在刷新…') : ('导入完成：' + ((g && g.name) || '游戏') + '，正在刷新…'));
      await refresh();
    } catch (e) {
      setStatus('导入失败：' + ((e && e.message) || e), true);
    }
  }
  async function pickEntry(id, dir) {
    pickerState.entryGameId = id || '';
    openPicker('setentry', dir || '');
  }
  async function setEntryFile(fp) {
    var p = getPlugin();
    if (!p || !p.krSetEntry) { setStatus('当前版本不支持更换启动文件', true); return; }
    var m = byId('kr-picker'); if (m) m.hidden = true;
    setStatus('正在更换启动文件…');
    try {
      var r = await p.krSetEntry({ id: pickerState.entryGameId, path: fp });
      setStatus('启动文件已更换' + (r && r.engine ? '（' + (r.engine === 'win' ? 'Windows' : r.engine.toUpperCase()) + '）' : ''));
      await refresh();
    } catch (e) {
      setStatus('更换失败：' + ((e && e.message) || e), true);
    }
  }
  async function chooseArchive(path, name) {
    var p = getPlugin();
    if (!p || !p.krImportArchivePath) { setStatus('当前版本不支持导入压缩包', true); return; }
    var pwEl = byId('kr-picker-pass');
    var password = pwEl ? pwEl.value : '';
    var m = byId('kr-picker');
    if (m) m.hidden = true;
    setStatus(password ? '正在用密码解压压缩包…' : '正在解压压缩包…');
    try {
      var g = await p.krImportArchivePath({ path: path, name: name || '', password: password || '' });
      setStatus('安装完成：' + ((g && g.name) || '游戏') + '，正在刷新…');
      await refresh();
    } catch (e) {
      setStatus('安装失败：' + ((e && e.message) || e), true);
    }
  }
  // ---------- Windows 原生（外置 Winlator/盖世） ----------
  var winGames = [];
  function winSetStatus(text, warn) {
    var el = byId('win-status');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'hint' + (warn ? ' warn' : '');
  }
  async function winRefresh() { return refresh(); }
  async function winPick() {
    var p = getPlugin();
    if (!p || !p.winImportExe) { winSetStatus('仅手机版支持', true); return; }
    openPicker('exe');
  }
  async function winPickArchive() { openPicker('winarchive'); }
  async function winImportArchive(path, name) {
    var p = getPlugin();
    if (!p || !p.krImportArchivePath) { winSetStatus('当前版本不支持导入压缩包', true); return; }
    var pwEl = byId('kr-picker-pass');
    var password = pwEl ? pwEl.value : '';
    var m = byId('kr-picker');
    if (m) m.hidden = true;
    winSetStatus('正在解压 Windows 压缩包…');
    try {
      var g = await p.krImportArchivePath({ path: path, name: name || '', password: password || '' });
      winSetStatus('导入完成：' + ((g && g.name) || 'Windows 游戏'));
      await refresh();
    } catch (e) {
      winSetStatus('导入失败：' + ((e && e.message) || e), true);
    }
  }
  async function winImport(path, name) {
    var p = getPlugin();
    var m = byId('kr-picker');
    if (m) m.hidden = true;
    winSetStatus('正在导入 exe…');
    try {
      var g = await p.winImportExe({ path: path, name: name || '' });
      winSetStatus('已导入：' + ((g && g.name) || 'Windows 游戏'));
      await refresh();
    } catch (e) {
      winSetStatus('导入失败：' + ((e && e.message) || e), true);
    }
  }
  async function winInstall() {
    var p = getPlugin();
    if (!p || !p.winInstallEngine) { winSetStatus('仅手机版支持', true); return; }
    winSetStatus('正在打开内置 Windows 管理器…');
    try {
      var r = await p.winInstallEngine();
      winSetStatus('已打开内置 Windows 管理器：完成初始化并创建容器后回来点启动');
      await winRefresh();
    } catch (e) {
      winSetStatus('打开 Windows 管理器失败：' + ((e && e.message) || e), true);
    }
  }
  function winArgsMap() {
    try { var m = JSON.parse(localStorage.getItem('sz_win_args_v1') || '{}'); return m && typeof m === 'object' ? m : {}; } catch (e) { return {}; }
  }
  function editWinArgs(id) {
    var m = winArgsMap();
    var cur = m[id] || '';
    var nv = window.prompt('启动参数（拼在 exe 后面传给 winhandler，例如 -window）', cur);
    if (nv == null) return;
    nv = String(nv).trim();
    if (nv) m[id] = nv; else delete m[id];
    try { localStorage.setItem('sz_win_args_v1', JSON.stringify(m)); } catch (e) {}
    winSetStatus(nv ? '启动参数已保存：' + nv : '已清空启动参数');
  }
  function openSpaceModal(gid) {
    var p = getPlugin();
    if (!p || !p.dirStats) { setStatus('当前版本不支持查看占用空间', true); return; }
    var g = null; for (var i = 0; i < lastGames.length; i++) if (lastGames[i].id === gid) { g = lastGames[i]; break; }
    if (!g) return;
    var dir = g.win ? (g.dir || '') : (g.path || '');
    if (!dir) { setStatus('这个游戏没有目录信息', true); return; }
    var old = document.getElementById('space-mgr-mask'); if (old) old.remove();
    var html = '<div id="space-mgr-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;max-height:80vh;overflow:auto;min-width:300px">' +
      '<b>占用空间 · ' + esc(g.name || '') + '</b>' +
      '<div class="hint" style="font-size:12px;word-break:break-all">目录：' + esc(dir) + '</div>' +
      '<div id="space-mgr-info"><p class="hint">统计中…</p></div>' +
      '<div style="margin-top:10px"><button class="btn ghost" type="button" id="space-mgr-close">关闭</button> <button class="btn ghost" type="button" id="space-mgr-clean">一键清理垃圾（.log/.tmp/.dmp/Thumbs.db）</button></div>' +
      '</div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('space-mgr-close').addEventListener('click', function () { var m = document.getElementById('space-mgr-mask'); if (m) m.remove(); });
  document.getElementById('space-mgr-clean').addEventListener('click', async function () {
    var box = document.getElementById('space-mgr-info');
    if (!box) return;
    box.innerHTML = '<p class="hint">扫描垃圾文件中…</p>';
    var found = [];
    async function walk(d, depth) {
      if (depth > 5 || found.length > 200) return;
      var r = null;
      try { r = await p.fsList({ path: d }); } catch (e) { return; }
      var its = (r && r.items) || [];
      for (var i = 0; i < its.length; i++) {
        var it = its[i];
        var fp = it.path || (String(d).replace(/\/+$/, '') + '/' + it.name);
        if (it.dir) await walk(fp, depth + 1);
        else if (/\.(log|tmp|dmp)$/i.test(it.name || '') || /^(thumbs\.db|\.ds_store)$/i.test(it.name || '')) found.push(fp);
      }
    }
    await walk(dir, 0);
    if (!found.length) { box.innerHTML = '<p class="hint">没有找到可清理的垃圾文件（.log / .tmp / .dmp / Thumbs.db）。</p>'; return; }
    if (!window.confirm('找到 ' + found.length + ' 个垃圾文件，删除？' + String.fromCharCode(10) + found.slice(0, 12).join(String.fromCharCode(10)) + (found.length > 12 ? String.fromCharCode(10) + '…' : ''))) { load(); return; }
    try { await p.fsDelete({ paths: found }); box.innerHTML = '<p class="hint">已清理 ' + found.length + ' 个文件</p>'; } catch (e) { box.innerHTML = '<p class="hint warn">清理失败：' + esc((e && e.message) || e) + '</p>'; return; }
    load();
  });
    async function load() {
      var box = document.getElementById('space-mgr-info');
      if (!box) return;
      box.innerHTML = '<p class="hint">统计中…</p>';
      try {
        var r = await p.dirStats({ path: dir });
        var top = (r && r.top) || [];
        var listHtml = top.map(function (x) {
          return '<div style="display:flex;gap:6px;align-items:center;padding:3px 0;border-bottom:1px solid rgba(255,255,255,.08)">' +
            '<div style="flex:1;min-width:0;word-break:break-all">' + esc(x.name) + ' <span class="hint">' + fmtSize(Number(x.size || 0)) + '</span></div>' +
            '<button class="btn ghost" type="button" data-space-del="' + esc(x.path) + '">删除</button></div>';
        }).join('');
        box.innerHTML = '<p><b>合计 ' + fmtSize(Number((r && r.bytes) || 0)) + '</b> <span class="hint">' + ((r && r.files) || 0) + ' 个文件</span></p>' +
          '<div class="hint">最大的文件（点删除会真的删文件，请确认）：</div>' + (listHtml || '<p class="hint">空</p>');
        Array.prototype.forEach.call(box.querySelectorAll('[data-space-del]'), function (b) {
          b.addEventListener('click', async function () {
            var fp = b.getAttribute('data-space-del');
            if (!window.confirm('真的删除这个文件？' + String.fromCharCode(10) + fp)) return;
            try {
              await p.fsDelete({ paths: [fp] });
              load();
            } catch (e) { box.insertAdjacentHTML('beforeend', '<p class="hint warn">删除失败：' + esc((e && e.message) || e) + '</p>'); }
          });
        });
      } catch (e) { box.innerHTML = '<p class="hint warn">统计失败：' + esc((e && e.message) || e) + '</p>'; }
    }
    load();
  }
  async function openWinExePicker(gid) {
    var p = getPlugin();
    if (!p || !p.winExes) { winSetStatus('当前版本不支持切换 exe', true); return; }
    var g = null; for (var i = 0; i < lastGames.length; i++) if (lastGames[i].id === gid) { g = lastGames[i]; break; }
    try {
      var r = await p.winExes({ id: gid });
      var items = (r && r.items) || [];
      var old = document.getElementById('win-exe-mask'); if (old) old.remove();
      var rows = items.map(function (x) {
        return '<div style="display:flex;gap:6px;align-items:center;padding:4px 0;border-bottom:1px solid rgba(255,255,255,.08)">' +
          '<div style="flex:1;min-width:0;word-break:break-all"><b>' + esc(x.name) + '</b>' + (x.current ? ' <span class="hint">（当前）</span>' : '') +
          '<div class="hint" style="font-size:12px">' + esc(x.path) + ' · ' + fmtSize(Number(x.size || 0)) + '</div></div>' +
          '<button class="btn ghost" type="button" data-win-choose-exe="' + esc(x.path) + '">用这个</button></div>';
      }).join('');
      var html = '<div id="win-exe-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
        '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;max-height:80vh;overflow:auto;min-width:300px">' +
        '<b>选择启动 exe · ' + esc((g && g.name) || '') + '</b>' +
        '<div class="hint">目录：' + esc((r && r.dir) || '') + '</div>' +
        (rows || '<p class="hint">没找到 exe 文件</p>') +
        '<div style="margin-top:10px"><button class="btn ghost" type="button" id="win-exe-close">关闭</button></div>' +
        '</div></div>';
      document.body.insertAdjacentHTML('beforeend', html);
      document.getElementById('win-exe-close').addEventListener('click', function () { var m = document.getElementById('win-exe-mask'); if (m) m.remove(); });
      var mk = document.getElementById('win-exe-mask');
      mk.addEventListener('click', async function (ev) {
        var b = ev.target.closest ? ev.target.closest('[data-win-choose-exe]') : null;
        if (!b) return;
        try {
          var rr = await p.winSetExe({ id: gid, path: b.getAttribute('data-win-choose-exe') });
          winSetStatus('已切换启动 exe：' + ((rr && rr.name) || ''));
          var m2 = document.getElementById('win-exe-mask'); if (m2) m2.remove();
          await refresh();
        } catch (ex) { winSetStatus('切换失败：' + ((ex && ex.message) || ex), true); }
      });
    } catch (e) { winSetStatus('查找 exe 失败：' + ((e && e.message) || e), true); }
  }
  async function winCancelSetup() {
    var p = getPlugin();
    if (!p || !p.winCancelSetup) return;
    var cb = byId('win-cancel-btn');
    if (cb) cb.disabled = true;
    winSetStatus('正在取消初始化…');
    try { await p.winCancelSetup(); }
    catch (e) { winSetStatus('取消失败：' + ((e && e.message) || e), true); if (cb) cb.disabled = false; }
  }
  async function winLaunch(id) {
    var p = getPlugin();
    if (!p || !p.winLaunch) { winSetStatus('仅手机版支持', true); return; }
    winSetStatus('正在准备 Windows 引擎，首次启动会自动解压运行环境并创建容器，可能需要几分钟…');
    var cb = byId('win-cancel-btn'); if (cb) { cb.hidden = false; cb.disabled = false; }
    var g1 = null;
    for (var wj = 0; wj < lastGames.length; wj++) if (lastGames[wj].id === id) { g1 = lastGames[wj]; break; }
    playStart(g1 || { id: id });
    try {
      var wargs = winArgsMap()[id] || '';
      var r = await p.winLaunch({ id: id, args: wargs });
      winSetStatus((r && r.message) || '已用内置 Windows 引擎启动');
    } catch (e) {
      winSetStatus('启动失败：' + ((e && e.message) || e), true);
    } finally {
      if (cb) { cb.hidden = true; cb.disabled = false; }
    }
  }
  async function winOpenApp() {
    var p = getPlugin();
    if (!p || !p.winOpenApp) return;
    try {
      await p.winOpenApp();
      winSetStatus('已打开 Winlator/盖世');
    } catch (e) { winSetStatus('打开失败：' + ((e && e.message) || e), true); }
  }
  async function winRemove(id) {
    var p = getPlugin();
    if (!p || !p.winRemove) return;
    if (!window.confirm('从列表移除这个 Windows 游戏？不会删除文件。')) return;
    try {
      await p.winRemove({ id: id });
      winSetStatus('已移除');
      await winRefresh();
    } catch (e) { winSetStatus('移除失败：' + ((e && e.message) || e), true); }
  }
  async function pick() { openPicker('dir'); }
  async function pickArchive() { openPicker('file'); }
  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      try {
        var fr = new FileReader();
        fr.onload = function () { resolve(String(fr.result || '')); };
        fr.onerror = function () { reject(new Error('读取封面失败')); };
        fr.readAsDataURL(blob);
      } catch (e) { reject(e); }
    });
  }
  async function cycleEnc(id) {
    var p = getPlugin();
    if (!p || !p.krSetOnsEnc) { setStatus('当前版本不支持切换编码', true); return; }
    var g = null;
    for (var i = 0; i < lastGames.length; i++) if (lastGames[i].id === id) { g = lastGames[i]; break; }
    var cur = (g && (g.enc === 'gbk' || g.enc === 'sjis' || g.enc === 'utf8')) ? g.enc : 'sjis';
    var next = cur === 'sjis' ? 'gbk' : (cur === 'gbk' ? 'utf8' : 'sjis');
    try {
      await p.krSetOnsEnc({ id: id, enc: next });
      setStatus('ONS 编码已切换为 ' + next.toUpperCase() + '，重新点「启动」试一下');
      await refresh();
    } catch (e) {
      setStatus('切换编码失败：' + ((e && e.message) || e), true);
    }
  }
  async function shortcut(id) {
    var p = getPlugin();
    if (!p || !p.krShortcut) { setStatus('仅手机版支持创建快捷方式', true); return; }
    setStatus('正在准备快捷方式图标…');
    var icon = '';
    try {
      var g = null;
      for (var i = 0; i < lastGames.length; i++) if (lastGames[i].id === id) { g = lastGames[i]; break; }
      var url = coverSrc(g || {});
      var r = await fetch(url, { cache: 'default' });
      if (r.ok) {
        var blob = await r.blob();
        if (blob && blob.size > 0 && blob.size < 1500000) icon = await blobToDataUrl(blob);
      }
    } catch (e) {}
    setStatus('正在请求添加到桌面…');
    try {
      await p.krShortcut({ id: id, icon: icon });
      setStatus('已请求创建快捷方式，请在系统弹窗里点「添加」');
    } catch (e) {
      setStatus('创建快捷方式失败：' + ((e && e.message) || e), true);
    }
  }
  async function launch(id, btn) {
    var p = getPlugin();
    if (!p || !p.krLaunch) { setStatus('仅手机版支持启动', true); return; }
    var g0 = null;
    for (var gi = 0; gi < lastGames.length; gi++) if (lastGames[gi].id === id) { g0 = lastGames[gi]; break; }
    playStart(g0 || { id: id });
    if (btn) btn.disabled = true;
    setStatus('正在启动引擎…');
    try {
      await p.krLaunch({ id: id });
      setStatus('已启动，返回游戏后可以再点启动');
    } catch (e) {
      setStatus('启动失败：' + ((e && e.message) || e), true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  async function remove(id) {
    var p = getPlugin();
    if (!p || !p.krRemove) return;
    if (!window.confirm('从启动列表里移除这个游戏？文件夹导入只移出列表，不会删你原来的文件；压缩包解压出的副本会删掉。')) return;
    try {
      await p.krRemove({ id: id });
      setStatus('已删除');
      await refresh();
    } catch (e) {
      setStatus('删除失败：' + ((e && e.message) || e), true);
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    try { playClose(); } catch (e) {}
    var coverInput = document.createElement('input');
    coverInput.type = 'file'; coverInput.accept = 'image/*'; coverInput.style.display = 'none';
    document.body.appendChild(coverInput);
    coverInput.addEventListener('change', function () {
      var f = coverInput.files && coverInput.files[0];
      coverInput.value = '';
      if (!f || !coverTargetName) return;
      var fr = new FileReader();
      fr.onload = function () {
        var img = new Image();
        img.onload = function () {
          try {
            var max = 480;
            var s = Math.min(1, max / Math.max(img.width, img.height));
            var w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
            var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
            cv.getContext('2d').drawImage(img, 0, 0, w, h);
            var data = cv.toDataURL('image/jpeg', 0.82);
            covers[coverTargetName] = data; saveCovers(); updateCoverDom(coverTargetName, data);
            setStatus('封面已更新：' + coverTargetName);
          } catch (e) { setStatus('设置封面失败：' + (e.message || e), true); }
        };
        img.onerror = function () { setStatus('这张图片读不出来', true); };
        img.src = fr.result;
      };
      fr.onerror = function () { setStatus('选图片失败', true); };
      fr.readAsDataURL(f);
    });
    var playStatsBtn = byId('kr-playstats-btn');
    if (playStatsBtn) playStatsBtn.addEventListener('click', showPlayStats);
    var p0 = getPlugin();
    if (p0 && p0.addListener) {
      try {
        p0.addListener('krImport', function (ev) {
          if (ev && ev.text) setStatus(ev.text);
        });
        p0.addListener('winSetup', function (ev) {
          if (ev && ev.text) winSetStatus(ev.text);
        });
      } catch (e) {}
    }
    var archiveBtn = byId('kr-archive-btn');
    if (archiveBtn) archiveBtn.addEventListener('click', pickArchive);
    var patchAutoBtn = byId('kr-patch-auto-btn');
    if (patchAutoBtn) patchAutoBtn.addEventListener('click', pickPatchAuto);
    var pickBtn = byId('kr-pick-btn');
    if (pickBtn) pickBtn.addEventListener('click', pick);
    var refreshBtn = byId('kr-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', refresh);
    var winPickBtn = byId('win-pick-btn');
    if (winPickBtn) winPickBtn.addEventListener('click', winPick);
    var winArchiveBtn = byId('win-archive-btn');
    if (winArchiveBtn) winArchiveBtn.addEventListener('click', winPickArchive);
    var winInstallBtn = byId('win-install-btn');
    if (winInstallBtn) winInstallBtn.addEventListener('click', winInstall);
    var winCancelBtn = byId('win-cancel-btn');
    if (winCancelBtn) winCancelBtn.addEventListener('click', winCancelSetup);
    var winAppBtn = byId('win-app-btn');
    if (winAppBtn) winAppBtn.addEventListener('click', winOpenApp);
    var winBox = byId('win-list');
    if (winBox) {
      winBox.addEventListener('click', function (e) {
        var lb = e.target.closest ? e.target.closest('[data-win-launch]') : null;
        if (lb) { winLaunch(lb.getAttribute('data-win-launch')); return; }
        var db = e.target.closest ? e.target.closest('[data-win-del]') : null;
        if (db) { winRemove(db.getAttribute('data-win-del')); }
      });
    }
    var box = byId('kr-list');
    if (box) {
      box.addEventListener('click', function (e) {
        var lb = e.target.closest ? e.target.closest('[data-kr-launch]') : null;
        if (lb) { launch(lb.getAttribute('data-kr-launch'), lb); return; }
        var sb = e.target.closest ? e.target.closest('[data-kr-shortcut]') : null;
        if (sb) { shortcut(sb.getAttribute('data-kr-shortcut')); return; }
        var eb = e.target.closest ? e.target.closest('[data-kr-enc]') : null;
        if (eb) { cycleEnc(eb.getAttribute('data-kr-enc')); return; }
        var svb = e.target.closest ? e.target.closest('[data-kr-saves]') : null;
        if (svb) { openSaveManager(svb.getAttribute('data-kr-saves')); return; }
        var cbe = e.target.closest ? e.target.closest('[data-kr-cover-edit]') : null;
        if (cbe) { coverTargetName = decodeURIComponent(cbe.getAttribute('data-kr-cover-edit') || ''); coverInput.click(); return; }
        var ke = e.target.closest ? e.target.closest('[data-kr-entry]') : null;
        if (ke) { pickEntry(ke.getAttribute('data-kr-entry'), ke.getAttribute('data-kr-entrydir') || ''); return; }
        var kp = e.target.closest ? e.target.closest('[data-kr-patch]') : null;
        if (kp) { var kid = kp.getAttribute('data-kr-patch'); var kn = ''; for (var ki = 0; ki < lastGames.length; ki++) if (lastGames[ki].id === kid) { kn = lastGames[ki].name || ''; break; } openPatchManager(kid, kp.getAttribute('data-kr-target') || '', kn); return; }
        var wex = e.target.closest ? e.target.closest('[data-win-exe]') : null;
        if (wex) { openWinExePicker(wex.getAttribute('data-win-exe')); return; }
        var spb = e.target.closest ? e.target.closest('[data-space]') : null;
        if (spb) { openSpaceModal(spb.getAttribute('data-space')); return; }
        var warg = e.target.closest ? e.target.closest('[data-win-args]') : null;
        if (warg) { editWinArgs(warg.getAttribute('data-win-args')); return; }
        var wp = e.target.closest ? e.target.closest('[data-win-patch]') : null;
        if (wp) { var wid = wp.getAttribute('data-win-patch'); var wn = ''; for (var wj2 = 0; wj2 < lastGames.length; wj2++) if (lastGames[wj2].id === wid) { wn = lastGames[wj2].name || ''; break; } openPatchManager(wid, wp.getAttribute('data-win-target') || '', wn); return; }
        var wl = e.target.closest ? e.target.closest('[data-win-launch]') : null;
        if (wl) { winLaunch(wl.getAttribute('data-win-launch')); return; }
        var wd = e.target.closest ? e.target.closest('[data-win-del]') : null;
        if (wd) { winRemove(wd.getAttribute('data-win-del')); return; }
        var db = e.target.closest ? e.target.closest('[data-kr-del]') : null;
        if (db) { remove(db.getAttribute('data-kr-del')); }
      });
    }
    document.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('.mode-btn[data-mode="launch"]')) setTimeout(function () { refresh(); winRefresh(); }, 250);
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      try { playClose(); } catch (e) {}
      if (window.__szMode === 'launch') { refresh(); winRefresh(); }
    });
    window.szKrRefresh = refresh;
    if (window.__szMode === 'launch') { refresh(); winRefresh(); }
  });
  // 全面屏返回手势：先关启动页自己弹的浮层（清理垃圾 / 切 exe / 选择文件），不要直接退出上一级页面
  window.addEventListener('szBackOverlay', function (e) {
    var closed = false;
    ['space-mgr-mask', 'win-exe-mask', 'fr-gmembers-mask'].forEach(function (id) {
      var m = document.getElementById(id);
      if (m) { m.remove(); closed = true; }
    });
    var pick = document.getElementById('kr-picker');
    if (pick && !pick.hidden) { pick.hidden = true; closed = true; }
    if (closed && e && e.preventDefault) e.preventDefault();
  });
})();
