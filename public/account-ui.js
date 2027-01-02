/* 账号系统（「我的」页）：随机数字账号 + 密码登录；注册后设昵称；可绑邮箱改密码；云同步本地清单/星标/开关。
 * 后端：worker/suizhi-relay.js 的 /api/auth/*、/api/me、/api/profile、/api/email、/api/sync（Cloudflare D1）。 */
(function () {
  'use strict';

  var API = 'https://suizhi-relay.pages.dev';
  try {
    var ov = localStorage.getItem('steam-lows.accountApi');
    if (ov) API = ov;
  } catch (e) {}
  API = String(API).replace(/\/+$/, '');

  var KEY_ACC = 'steam-lows.account';
  var $ = function (s) { return document.querySelector(s); };
  // 等级：丝线(经验) 1 线头 → 2 指结 → 3 牵线 → 4 同心 → 5 结缘
  var LEVELS = [
    { level: 1, name: '线头', min: 0 },
    { level: 2, name: '指结', min: 50 },
    { level: 3, name: '牵线', min: 200 },
    { level: 4, name: '同心', min: 600 },
    { level: 5, name: '结缘', min: 1500 },
  ];
  function levelOf(xp) {
    xp = Math.max(0, Number(xp || 0));
    var idx = 0;
    for (var i = 0; i < LEVELS.length; i++) if (xp >= LEVELS[i].min) idx = i;
    return { cur: LEVELS[idx], next: LEVELS[idx + 1] || null, xp: xp, idx: idx };
  }

  // ---------- 主题色（整站配色：背景/卡片/边框/文字/强调都用同一个色相） ----------
  var THEME_KEY = 'steam-lows.themeColor';
  var THEME_PAL_KEY = 'steam-lows.themePalette';
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), h = 0, s = 0, l = (max + min) / 2;
    var d = max - min;
    if (d) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return [h, s, l];
  }
  function hslToRgb(h, s, l) {
    h = ((h % 1) + 1) % 1; s = Math.max(0, Math.min(1, s)); l = Math.max(0, Math.min(1, l));
    if (!s) { var c = Math.round(l * 255); return [c, c, c]; }
    function hue2rgb(p, q, t) {
      t = ((t % 1) + 1) % 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    }
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    return [Math.round(hue2rgb(p, q, h + 1 / 3) * 255), Math.round(hue2rgb(p, q, h) * 255), Math.round(hue2rgb(p, q, h - 1 / 3) * 255)];
  }
  function hslHex(h, s, l) {
    var c = hslToRgb(h, s, l);
    return '#' + c.map(function (v) { return v.toString(16).padStart(2, '0'); }).join('');
  }
  function hslRgbStr(h, s, l) {
    var c = hslToRgb(h, s, l);
    return c[0] + ',' + c[1] + ',' + c[2];
  }
  function buildThemePalette(color) {
    var n = parseInt(color.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    var hsl = rgbToHsl(r, g, b), h = hsl[0], s = hsl[1], l = hsl[2];
    // 背景/卡片按所选颜色的色相染成深色系；饱和度按选中颜色的浓度给，灰/白也会保持中性深色
    var bgS = Math.min(0.52, 0.10 + s * 0.42);
    var txtS = Math.min(0.28, s * 0.28);
    var accentLum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    var deepL = Math.max(0.20, Math.min(0.42, l * 0.52));
    var pal = {
      '--bg': hslHex(h, bgS, 0.055),
      '--bg-soft': hslHex(h, bgS * 0.95, 0.085),
      '--input-bg': hslHex(h, bgS * 0.9, 0.072),
      '--card': hslHex(h, bgS * 0.88, 0.115),
      '--card-2': hslHex(h, bgS * 0.85, 0.155),
      '--line': hslHex(h, Math.min(0.5, bgS * 0.85 + 0.04), 0.24),
      '--text': hslHex(h, txtS, 0.93),
      '--muted': hslHex(h, txtS * 0.8, 0.63),
      '--dim': hslHex(h, txtS * 0.8, 0.48),
      '--bg-rgb': hslRgbStr(h, bgS, 0.055),
      '--accent': color,
      '--accent-2': color,
      '--accent-deep': hslHex(h, Math.min(1, Math.max(0.25, s)), deepL),
      '--accent-rgb': r + ',' + g + ',' + b,
      '--accent-fg': accentLum > 0.62 ? '#08131d' : '#ffffff',
    };
    return pal;
  }
  function applyThemeColor(color, save) {
    color = String(color || '').trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) return false;
    color = color.toLowerCase();
    var pal = buildThemePalette(color);
    var st = document.documentElement.style;
    Object.keys(pal).forEach(function (k) { st.setProperty(k, pal[k]); });
    try {
      localStorage.setItem(THEME_PAL_KEY, JSON.stringify(pal));
      if (save) localStorage.setItem(THEME_KEY, color);
    } catch (e) {}
    Array.prototype.forEach.call(document.querySelectorAll('.theme-swatch'), function (b) {
      b.classList.toggle('active', String(b.getAttribute('data-theme')).toLowerCase() === color);
    });
    var custom = $('#theme-custom'); if (custom) custom.value = color;
    return true;
  }
  function initThemeUi() {
    var saved = '';
    try { saved = localStorage.getItem(THEME_KEY) || ''; } catch (e) {}
    if (/^#[0-9a-fA-F]{6}$/.test(saved)) applyThemeColor(saved, false);
    else {
      var cur = '';
      try { cur = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(); } catch (e) {}
      applyThemeColor(cur || '#66c0f4', false);
    }
  }

  function getAcc() {
    try {
      var o = JSON.parse(localStorage.getItem(KEY_ACC) || 'null');
      return o && o.token ? o : null;
    } catch (e) { return null; }
  }
  function setAcc(o) {
    try {
      if (o) localStorage.setItem(KEY_ACC, JSON.stringify(o));
      else localStorage.removeItem(KEY_ACC);
    } catch (e) {}
  }
  // 每个账号的清单/星标分开：未登录用 guest，登录后用 u:<账号>
  function dataScope() {
    var a = getAcc();
    if (a && a.user && a.user.account) return 'u:' + a.user.account;
    return 'guest';
  }
  function galKey() { return 'steam-lows.galList.' + dataScope(); }
  function watchKey() { return 'steam-lows.watch.v1.' + dataScope(); }
  function reloadScopeUi() {
    if (window.szReloadWatch) { try { window.szReloadWatch(); } catch (e) {} }
    if (window.szGalReload) { try { window.szGalReload(); } catch (e) {} }
    renderMePlays();
    if (window.szFriendsShow) { try { window.szFriendsShow(); } catch (e) {} }
    if (window.szNotifyRefresh) { try { window.szNotifyRefresh(); } catch (e) {} }
  }

  function setMsg(sel, text, warn) {
    var el = $(sel);
    if (!el) return;
    el.textContent = text || '';
    el.className = 'hint' + (warn ? ' warn' : '');
  }

  async function api(path, method, body) {
    var headers = { 'Content-Type': 'application/json' };
    var a = getAcc();
    if (a && a.token) headers['Authorization'] = 'Bearer ' + a.token;
    var r;
    try {
      r = await fetch(API + path, {
        method: method || 'GET',
        headers: headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new Error('连不上账号服务（检查网络，或者中转还没部署）');
    }
    var t = await r.text();
    var d = null;
    try { d = JSON.parse(t); } catch (e) {}
    if (!d) throw new Error('账号服务返回不对（HTTP ' + r.status + '），可能中转还没更新');
    if (!r.ok || d.error) throw new Error(d.error || ('HTTP ' + r.status));
    return d;
  }

  // ---------- 云同步的数据 ----------
  function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { return {}; }
  }
  function flagOn(key) {
    try { return localStorage.getItem(key) === '1'; } catch (e) { return false; }
  }
  function setFlag(key, on) {
    try {
      if (on) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
    } catch (e) {}
  }
  function collectLocal() {
    return {
      v: 1,
      galList: readJson(galKey()),
      watch: readJson(watchKey()),
      flags: {
        wifiOnly: flagOn('steam-lows.wifiOnly'),
        dataSaver: flagOn('steam-lows.dataSaver'),
      },
    };
  }
  // 本地清单/状态改动后自动上传云端（别人主页/换设备看到的才是最新的）
  var cloudPushTimer = null;
  window.szCloudPushSoon = function () {
    if (!getAcc()) return;
    if (cloudPushTimer) clearTimeout(cloudPushTimer);
    cloudPushTimer = setTimeout(function () {
      cloudPushTimer = null;
      api('/api/sync', 'PUT', { data: collectLocal() }).catch(function () {});
    }, 1200);
  };
  function mergeGal(localGal, cloudGal) {
    var out = {};
    var keys = {};
    Object.keys(localGal || {}).forEach(function (k) { keys[k] = 1; });
    Object.keys(cloudGal || {}).forEach(function (k) { keys[k] = 1; });
    Object.keys(keys).forEach(function (k) {
      var x = localGal && localGal[k];
      var y = cloudGal && cloudGal[k];
      if (!x) out[k] = y;
      else if (!y) out[k] = x;
      else out[k] = (Number(y.at || 0) >= Number(x.at || 0)) ? y : x;
    });
    return out;
  }
  function applyCloud(cloud) {
    cloud = cloud || {};
    var local = collectLocal();
    var gal = mergeGal(local.galList, cloud.galList || {});
    // 星标按 appid：云端覆盖本地（新设备登录时云端就是全部）
    var watch = Object.assign({}, local.watch || {}, cloud.watch || {});
    try { localStorage.setItem(galKey(), JSON.stringify(gal)); } catch (e) {}
    try { localStorage.setItem(watchKey(), JSON.stringify(watch)); } catch (e) {}
    if (cloud.flags) {
      setFlag('steam-lows.wifiOnly', !!cloud.flags.wifiOnly);
      setFlag('steam-lows.dataSaver', !!cloud.flags.dataSaver);
    }
    return { v: 1, galList: gal, watch: watch, flags: cloud.flags || local.flags };
  }

  async function afterLogin(user, token, msg) {
    setAcc({ token: token, user: user });
    render();
    setMsg('#acc-msg', msg || '');
    setMsg('#acc-login-msg', '');
    setMsg('#acc-sync-msg', '正在同步云端数据…');
    try {
      var r = await api('/api/sync', 'GET');
      if (r.data) {
        var merged = applyCloud(r.data);
        await api('/api/sync', 'PUT', { data: merged });
        setMsg('#acc-sync-msg', '已同步：' + Object.keys(merged.galList || {}).length + ' 部作品清单、' + Object.keys(merged.watch || {}).length + ' 个星标');
      } else {
        await api('/api/sync', 'PUT', { data: collectLocal() });
        setMsg('#acc-sync-msg', '云端还没有数据，已把本地数据上传');
      }
    } catch (e) {
      setMsg('#acc-sync-msg', '云同步失败：' + e.message, true);
    }
    reloadScopeUi();
  }

  function render() {
    var acc = getAcc();
    var out = $('#acc-logged-out');
    var inn = $('#acc-logged-in');
    if (!out || !inn) return;
    out.hidden = !!acc;
    inn.hidden = !acc;
    if (!acc) return;
    var u = acc.user || {};
    var a = $('#acc-show-account'); if (a) a.textContent = u.account || '–';
    var lv = levelOf(u.xp);
    var lvName = u.levelName || lv.cur.name;
    var lvNo = u.level || lv.cur.level;
    var s = $('#acc-show-serial'); if (s) s.textContent = u.serial ? '编号 #' + u.serial + ' · Lv.' + lvNo + ' ' + lvName + '（按注册顺序）' : '';
    // 等级 + 进度 + 还差多少
    var ln = $('#acc-level-name'); if (ln) ln.textContent = 'Lv.' + lvNo + ' ' + lvName;
    var lx = $('#acc-level-xp'); if (lx) lx.textContent = lv.xp + ' 丝线';
    var lf = $('#acc-level-fill');
    var lnext = $('#acc-level-next');
    if (lnext) {
      if (lv.next) {
        var curMin = lv.cur.min, nextMin = lv.next.min;
        var pct = Math.max(0, Math.min(100, ((lv.xp - curMin) / (nextMin - curMin)) * 100));
        if (lf) lf.style.width = pct.toFixed(1) + '%';
        lnext.textContent = '还差 ' + Math.max(0, nextMin - lv.xp) + ' 丝线升到 ' + lv.next.level + ' 级「' + lv.next.name + '」';
      } else {
        if (lf) lf.style.width = '100%';
        lnext.textContent = '已满级（Lv.5 结缘 ✦）';
      }
    }
    var n = $('#acc-name'); if (n && document.activeElement !== n) n.value = u.name || '';
    var nm = $('#acc-name-msg');
    if (nm) nm.textContent = u.pendingName ? '昵称审核中：' + u.pendingName + '（通过后生效；点「撤回昵称申请」可取消）' : '';
    var nc = $('#acc-name-cancel'); if (nc) nc.hidden = !u.pendingName;
    var av = u.avatar || '';
    var img = $('#acc-avatar-img'), empty = $('#acc-avatar-empty');
    if (img && empty) {
      if (av) {
        if (img.getAttribute('src') !== av) img.src = av;
        img.hidden = false; empty.hidden = true;
      } else {
        img.hidden = true; img.removeAttribute('src');
        empty.hidden = false;
        empty.textContent = String(u.name || u.account || '?').slice(0, 1).toUpperCase();
      }
    }
    var am = $('#acc-avatar-msg');
    if (am) {
      am.textContent = u.avatarPending ? '新头像审核中，通过后显示（点「移除头像」可撤回）' : 'jpg / png，选完可以自己裁剪；新头像要审核通过才显示';
      am.className = 'hint';
    }
    var sh = u.show || { posts: true, likes: true, comments: true, works: true };
    var sp = $('#acc-show-posts'); if (sp) sp.checked = sh.posts !== false;
    var sl = $('#acc-show-likes'); if (sl) sl.checked = sh.likes !== false;
    var sc = $('#acc-show-comments'); if (sc) sc.checked = sh.comments !== false;
    var sw = $('#acc-show-works'); if (sw) sw.checked = sh.works !== false;
  }

  // 打开「我的」页时重新拉一次 /api/me：管理员通过/驳回昵称头像后不用重启 App 也能看到
  async function refreshUser() {
    var acc = getAcc();
    if (!acc || !acc.token) { render(); return; }
    try {
      var d = await api('/api/me', 'GET');
      var a = getAcc();
      if (a && a.token && d && d.user) {
        a.user = d.user;
        setAcc(a);
        render();
        reloadScopeUi();
      }
    } catch (e) {
      if (/还没登录|HTTP 401|\b401\b/.test(e.message || '')) {
        setAcc(null);
        render();
        reloadScopeUi();
        setMsg('#acc-msg', '登录已过期，请重新登录', true);
      }
    }
  }
  window.szAccRefresh = refreshUser;

  // ---------- 头像裁剪（拖动 + 缩放 + 旋转 90°） ----------
  var cropState = { img: null, zoom: 1, ox: 0, oy: 0, rotate: 0, dragging: false, lastX: 0, lastY: 0 };
  function cropMetrics() {
    var cv = $('#acc-crop-canvas');
    var img = cropState.img;
    if (!cv || !img) return null;
    var W = cv.width, H = cv.height;
    var rot = ((cropState.rotate % 360) + 360) % 360;
    var rad = rot * Math.PI / 180;
    var ca = Math.abs(Math.cos(rad)), sa = Math.abs(Math.sin(rad));
    var rw = img.width * ca + img.height * sa;
    var rh = img.width * sa + img.height * ca;
    var base = Math.max(W / rw, H / rh);
    var scale = base * cropState.zoom;
    return { cv: cv, W: W, H: H, rot: rot, rw: rw, rh: rh, scale: scale, dw: rw * scale, dh: rh * scale };
  }
  function drawCrop() {
    var m = cropMetrics();
    if (!m) return;
    var x = m.cv.getContext('2d');
    var img = cropState.img;
    x.clearRect(0, 0, m.W, m.H);
    x.save();
    x.translate(m.W / 2 + cropState.ox, m.H / 2 + cropState.oy);
    x.rotate(m.rot * Math.PI / 180);
    x.drawImage(img, -img.width * m.scale / 2, -img.height * m.scale / 2, img.width * m.scale, img.height * m.scale);
    x.restore();
    var d = $('#acc-crop-deg'); if (d) d.textContent = m.rot + '°';
    var rs = $('#acc-crop-rot'); if (rs) rs.value = String(m.rot);
  }
  function clampCrop() {
    var m = cropMetrics();
    if (!m) return;
    var maxX = Math.max(0, (m.dw - m.W) / 2), maxY = Math.max(0, (m.dh - m.H) / 2);
    cropState.ox = Math.max(-maxX, Math.min(maxX, cropState.ox));
    cropState.oy = Math.max(-maxY, Math.min(maxY, cropState.oy));
  }
  function openCrop(file) {
    if (!file || !/^image\//.test(file.type)) { setMsg('#acc-avatar-msg', '只能选图片', true); return; }
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        cropState = { img: img, zoom: 1, ox: 0, oy: 0, rotate: 0, dragging: false, lastX: 0, lastY: 0 };
        var m = $('#acc-avatar-crop'); if (m) m.hidden = false;
        var z = $('#acc-crop-zoom'); if (z) z.value = '1';
        var rs = $('#acc-crop-rot'); if (rs) rs.value = '0';
        var d = $('#acc-crop-deg'); if (d) d.textContent = '0°';
        setMsg('#acc-crop-msg', '');
        drawCrop();
      };
      img.onerror = function () { setMsg('#acc-avatar-msg', '图片打不开', true); };
      img.src = fr.result;
    };
    fr.onerror = function () { setMsg('#acc-avatar-msg', '读取图片失败', true); };
    fr.readAsDataURL(file);
  }
  function rotateCrop(delta) {
    if (!cropState.img) return;
    cropState.rotate = ((cropState.rotate + delta) % 360 + 360) % 360;
    cropState.ox = 0; cropState.oy = 0;
    clampCrop(); drawCrop();
  }
  function setCropAngle(deg) {
    if (!cropState.img) return;
    cropState.rotate = ((Number(deg || 0) % 360) + 360) % 360;
    cropState.ox = 0; cropState.oy = 0;
    clampCrop(); drawCrop();
  }
  function closeCrop() {
    var m = $('#acc-avatar-crop'); if (m) m.hidden = true;
    cropState.img = null;
  }

  // ---------- 注册时的账号卡图片（账号 + 密码，可保存） ----------
  var cardDataUrl = '', cardAccount = '';
  function renderAccountCard(account, password, serial, name, levelLabel) {
    var W = 900, H = 560;
    var c = document.createElement('canvas');
    c.width = W; c.height = H;
    var x = c.getContext('2d');
    var cssVar = function (nm, fb) { try { return getComputedStyle(document.documentElement).getPropertyValue(nm).trim() || fb; } catch (e) { return fb; } };
    var tBg = cssVar('--bg', '#0b1220'), tCard = cssVar('--card', '#102033'), tCard2 = cssVar('--card-2', '#14283d');
    var tAccent = cssVar('--accent', '#66c0f4'), tAccRgb = cssVar('--accent-rgb', '102,192,244');
    var tText = cssVar('--text', '#e6edf5'), tMuted = cssVar('--muted', '#8b9bb0'), tDim = cssVar('--dim', '#66788d');
    var g = x.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, tBg); g.addColorStop(0.55, tCard); g.addColorStop(1, tCard2);
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.fillStyle = 'rgba(' + tAccRgb + ',.10)'; x.beginPath(); x.arc(790, 70, 190, 0, Math.PI * 2); x.fill();
    x.fillStyle = 'rgba(164,208,7,.07)'; x.beginPath(); x.arc(90, 520, 210, 0, Math.PI * 2); x.fill();
    x.fillStyle = 'rgba(' + tAccRgb + ',.5)'; x.fillRect(56, 130, W - 112, 2);
    x.fillStyle = tText; x.font = 'bold 34px "Microsoft YaHei", "PingFang SC", sans-serif';
    x.fillText('穗织工坊 · 账号卡', 56, 86);
    x.fillStyle = tMuted; x.font = '18px "Microsoft YaHei", "PingFang SC", sans-serif';
    x.fillText('注册时生成，请保存这张图片', 56, 118);
    x.fillStyle = tMuted; x.font = '18px "Microsoft YaHei", sans-serif'; x.fillText('账号', 56, 190);
    x.fillStyle = tAccent; x.font = 'bold 50px Consolas, "Microsoft YaHei", monospace'; x.fillText(String(account), 56, 244);
    x.fillStyle = tMuted; x.font = '18px "Microsoft YaHei", sans-serif'; x.fillText('密码', 56, 316);
    x.fillStyle = tText; x.font = 'bold 50px Consolas, "Microsoft YaHei", monospace'; x.fillText(String(password), 56, 370);
    x.fillStyle = tMuted; x.font = '18px "Microsoft YaHei", sans-serif'; x.fillText('编号', 640, 190);
    x.fillStyle = '#ffd479'; x.font = 'bold 34px "Microsoft YaHei", sans-serif'; x.fillText('#' + serial, 640, 236);
    if (levelLabel) {
      var lvW = x.measureText('#' + serial).width;
      x.fillStyle = tAccent; x.font = 'bold 19px "Microsoft YaHei", sans-serif';
      x.fillText(levelLabel, 640 + lvW + 8, 236);
    }
    x.fillStyle = tMuted; x.font = '17px "Microsoft YaHei", sans-serif';
    x.fillText('昵称：' + (name || '（未设置）'), 56, 424);
    x.fillStyle = tMuted; x.font = '17px "Microsoft YaHei", sans-serif';
    x.fillText('请妥善保存：忘记密码没法用邮箱找回，登录后可用原密码修改。', 56, 462);
    x.fillStyle = tDim; x.font = '15px "Microsoft YaHei", sans-serif';
    x.fillText('穗织工坊 · ' + new Date().toLocaleDateString(), 56, 505);
    return c.toDataURL('image/png');
  }
  function showAccountCardImage(account, password, serial, name, levelLabel) {
    cardAccount = account;
    cardDataUrl = renderAccountCard(account, password, serial, name, levelLabel);
    var img = $('#acc-card-img'); if (img) img.src = cardDataUrl;
    var m = $('#acc-img-modal'); if (m) m.hidden = false;
    setMsg('#acc-img-msg', '');
  }
  function closeAccountCardImage() {
    var m = $('#acc-img-modal'); if (m) m.hidden = true;
  }
  function saveAccountCardImage() {
    if (!cardDataUrl) return;
    var msg = $('#acc-img-msg');
    var b64 = cardDataUrl.split(',')[1] || '';
    var name = '穗织工坊账号卡_' + cardAccount + '.png';
    var p = null;
    try { p = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo; } catch (e) {}
    if (p && p.saveImage) {
      if (msg) { msg.textContent = '保存中…'; msg.className = 'hint'; }
      p.saveImage({ data: b64, name: name }).then(function (r) {
        if (msg) { msg.textContent = '已保存到相册：' + ((r && r.path) || '图片'); msg.className = 'hint'; }
      }).catch(function (e) {
        if (msg) { msg.textContent = '保存失败：' + ((e && e.message) || e); msg.className = 'hint warn'; }
      });
      return;
    }
    var a = document.createElement('a');
    a.href = cardDataUrl;
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    if (msg) { msg.textContent = '已开始保存图片（浏览器可能问保存到哪）'; msg.className = 'hint'; }
  }

  // ---------- 「我的」页：玩过记录（和作品库/云同步共用当前账号的 steam-lows.galList.u:<账号>） ----------
  function escAttr(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function proxyImg(url) {
    url = String(url || '');
    if (!/^https?:\/\//.test(url)) return url;
    if (!/vndb\.org/.test(url)) return url;
    return 'https://suizhi-relay.pages.dev/api/img?u=' + encodeURIComponent(url);
  }
  function fmtDay(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function renderMePlays() {
    var stats = $('#me-plays-stats');
    var box = $('#me-plays-recent');
    if (!stats || !box) return;
    var all = readJson(galKey());
    var ids = Object.keys(all || {});
    var cnt = { want: 0, playing: 0, done: 0, allclear: 0 }, rates = [];
    var statusLabel = { want: '想玩', playing: '在玩', done: '玩过', allclear: '全线通关' };
    ids.forEach(function (id) {
      var it = all[id] || {};
      if (cnt[it.status] != null) cnt[it.status]++;
      if (it.rating) rates.push(Number(it.rating));
    });
    var avg = rates.length ? (rates.reduce(function (a, b) { return a + b; }, 0) / rates.length).toFixed(1) : '–';
    stats.textContent = '全部 ' + ids.length + ' 部 · 想玩 ' + cnt.want + ' · 在玩 ' + cnt.playing + ' · 玩过 ' + cnt.done +
      (cnt.allclear ? ' · 全线通关 ' + cnt.allclear : '') +
      (rates.length ? ' · 平均评分 ' + avg + ' 星' : '');
    var doneIds = ids.slice().sort(function (a, b) {
      return ((all[a].addedAt || all[a].at) || 0) - ((all[b].addedAt || all[b].at) || 0);
    });
    if (!doneIds.length) {
      box.innerHTML = '<p class="hint">作品清单还是空的。打开一部作品，点「想玩 / 在玩 / 玩过 / 全线通关」就会记录在这里。</p>';
      return;
    }
    var html = '';
    doneIds.forEach(function (id) {
      var it = all[id] || {};
      var cover = it.cover
        ? '<img decoding="async" loading="lazy" src="' + escAttr(proxyImg(it.cover)) + '" alt="">'
        : '<span class="gal-mylist-noimg">?</span>';
      var meta = [statusLabel[it.status] || '', it.dev || '', it.rating ? it.rating + ' 星' : ''].filter(Boolean).join(' · ');
      html += '<button class="gal-mylist-item" type="button" data-me-play="' + escAttr(id) + '">' + cover +
        '<span class="gal-mylist-body"><b>' + escAttr(it.zh || it.title || id) + '</b>' +
        '<small>' + escAttr(meta) + '</small>' +
        (it.note ? '<small>' + escAttr(it.note) + '</small>' : '') + '</span></button>';
    });
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('[data-me-play]'), function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-me-play');
        var btn = document.querySelector('.mode-btn[data-mode="galgame"]');
        if (btn) btn.click();
        if (window.szOpenReportVn) window.szOpenReportVn(id);
      });
    });
  }
  window.szPlaysRender = renderMePlays;

  function bind() {
    var card = $('#acc-card');
    // 主题色按钮（在 #theme-card 里，不在 #acc-card 内，所以先绑）
    Array.prototype.forEach.call(document.querySelectorAll('.theme-swatch'), function (b) {
      b.addEventListener('click', function () {
        var c = b.getAttribute('data-theme');
        if (applyThemeColor(c, true)) setMsg('#theme-msg', '主题色已改为 ' + c);
      });
    });
    var themeCustom = $('#theme-custom');
    if (themeCustom) {
      themeCustom.addEventListener('input', function () {
        if (applyThemeColor(themeCustom.value, true)) setMsg('#theme-msg', '主题色已改为 ' + themeCustom.value);
      });
    }
    if (!card) return;

    Array.prototype.forEach.call(document.querySelectorAll('[data-close-acc-img]'), function (el) {
      el.addEventListener('click', closeAccountCardImage);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        var m = $('#acc-img-modal');
        if (m && !m.hidden) closeAccountCardImage();
        var c = $('#acc-avatar-crop');
        if (c && !c.hidden) closeCrop();
      }
    });
    var saveImgBtn = $('#acc-save-img');
    if (saveImgBtn) saveImgBtn.addEventListener('click', saveAccountCardImage);
    var closeImgBtn = $('#acc-close-img');
    if (closeImgBtn) closeImgBtn.addEventListener('click', closeAccountCardImage);

    Array.prototype.forEach.call(card.querySelectorAll('[data-acc-tab]'), function (b) {
      b.addEventListener('click', function () {
        var tab = b.getAttribute('data-acc-tab');
        Array.prototype.forEach.call(card.querySelectorAll('[data-acc-tab]'), function (x) {
          x.classList.toggle('active', x === b);
        });
        var lb = $('#acc-login-box'); if (lb) lb.hidden = tab !== 'login';
        var rb = $('#acc-register-box'); if (rb) rb.hidden = tab !== 'register';
        setMsg('#acc-msg', '');
      });
    });

    var loginBtn = $('#acc-login-btn');
    if (loginBtn) loginBtn.addEventListener('click', async function () {
      var account = ($('#acc-login-account') || {}).value || '';
      var pw = ($('#acc-login-password') || {}).value || '';
      account = account.trim();
      if (!/^\d{6,12}$/.test(account)) { setMsg('#acc-msg', '账号是数字，填注册时给你的那个', true); return; }
      if (!pw) { setMsg('#acc-msg', '填上密码', true); return; }
      loginBtn.disabled = true;
      setMsg('#acc-msg', '登录中…');
      try {
        var d = await api('/api/auth/login', 'POST', { account: account, password: pw });
        if (!d.token) throw new Error('账号服务还没部署（中转没更新）');
        var p = $('#acc-login-password'); if (p) p.value = '';
        await afterLogin(d.user, d.token);
      } catch (e) {
        setMsg('#acc-msg', e.message, true);
      } finally { loginBtn.disabled = false; }
    });

    var regBtn = $('#acc-register-btn');
    if (regBtn) regBtn.addEventListener('click', async function () {
      var pw = (($('#acc-reg-password') || {}).value || '');
      var pw2 = (($('#acc-reg-password2') || {}).value || '');
      if (pw.length < 6 || pw.length > 64) { setMsg('#acc-msg', '密码 6~64 位', true); return; }
      if (pw !== pw2) { setMsg('#acc-msg', '两次密码不一样', true); return; }
      regBtn.disabled = true;
      setMsg('#acc-msg', '注册中…');
      try {
        var d = await api('/api/auth/register', 'POST', { password: pw });
        if (!d.token) throw new Error('账号服务还没部署（中转没更新）');
        var p1 = $('#acc-reg-password'); if (p1) p1.value = '';
        var p2 = $('#acc-reg-password2'); if (p2) p2.value = '';
        // 第一次注册：生成一张带账号密码的图片，用户可保存（没有邮箱找回）
        showAccountCardImage(d.user.account, pw, d.user.serial || 0, '', 'Lv.1 线头');
        await afterLogin(d.user, d.token, '注册成功！账号 ' + d.user.account + '（编号 #' + d.user.serial + '）');
        var nm = $('#acc-name'); if (nm) nm.focus();
      } catch (e) {
        setMsg('#acc-msg', e.message, true);
      } finally { regBtn.disabled = false; }
    });

    var avatarBtn = $('#acc-avatar-btn');
    var avatarFile = $('#acc-avatar-file');
    if (avatarBtn && avatarFile) {
      avatarBtn.addEventListener('click', function () { avatarFile.click(); });
      avatarFile.addEventListener('change', function () {
        var f = avatarFile.files && avatarFile.files[0];
        avatarFile.value = '';
        if (f) openCrop(f);
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll('[data-close-crop]'), function (el) {
      el.addEventListener('click', closeCrop);
    });
    var cropCancel = $('#acc-crop-cancel');
    if (cropCancel) cropCancel.addEventListener('click', closeCrop);
    var cropZoom = $('#acc-crop-zoom');
    if (cropZoom) cropZoom.addEventListener('input', function () {
      cropState.zoom = Number(cropZoom.value) || 1; clampCrop(); drawCrop();
    });
    var cropRotL = $('#acc-crop-rot-l');
    if (cropRotL) cropRotL.addEventListener('click', function () { rotateCrop(-15); });
    var cropRotR = $('#acc-crop-rot-r');
    if (cropRotR) cropRotR.addEventListener('click', function () { rotateCrop(15); });
    var cropRotReset = $('#acc-crop-rot-reset');
    if (cropRotReset) cropRotReset.addEventListener('click', function () { setCropAngle(0); });
    var cropRotSlider = $('#acc-crop-rot');
    if (cropRotSlider) cropRotSlider.addEventListener('input', function () { setCropAngle(cropRotSlider.value); });
    var cropCanvas = $('#acc-crop-canvas');
    if (cropCanvas) {
      cropCanvas.addEventListener('pointerdown', function (e) {
        if (!cropState.img) return;
        cropState.dragging = true; cropState.lastX = e.clientX; cropState.lastY = e.clientY;
        try { cropCanvas.setPointerCapture(e.pointerId); } catch (er) {}
        e.preventDefault();
      });
      cropCanvas.addEventListener('pointermove', function (e) {
        if (!cropState.dragging || !cropState.img) return;
        var r = cropCanvas.getBoundingClientRect();
        var k = r.width ? cropCanvas.width / r.width : 1;
        cropState.ox += (e.clientX - cropState.lastX) * k;
        cropState.oy += (e.clientY - cropState.lastY) * k;
        cropState.lastX = e.clientX; cropState.lastY = e.clientY;
        clampCrop(); drawCrop();
        e.preventDefault();
      });
      var endDrag = function () { cropState.dragging = false; };
      cropCanvas.addEventListener('pointerup', endDrag);
      cropCanvas.addEventListener('pointercancel', endDrag);
    }
    var cropOk = $('#acc-crop-ok');
    if (cropOk) cropOk.addEventListener('click', async function () {
      if (!cropState.img) return;
      var dataUrl;
      try {
        // 逐步降质量/缩小尺寸，保证不同图片都能压进后端上限（约 300KB）
        var q = 0.86;
        dataUrl = cropCanvas.toDataURL('image/jpeg', q);
        while (dataUrl.length > 300000 && q > 0.4) {
          q -= 0.1;
          dataUrl = cropCanvas.toDataURL('image/jpeg', q);
        }
        if (dataUrl.length > 300000) {
          var small = document.createElement('canvas'); small.width = 192; small.height = 192;
          small.getContext('2d').drawImage(cropCanvas, 0, 0, 192, 192);
          q = 0.8;
          dataUrl = small.toDataURL('image/jpeg', q);
          while (dataUrl.length > 300000 && q > 0.4) { q -= 0.1; dataUrl = small.toDataURL('image/jpeg', q); }
        }
        if (dataUrl.length > 400000) throw new Error('头像压缩后还是太大，请换一张小一点的图片');
      } catch (e) { setMsg('#acc-crop-msg', '生成失败：' + e.message, true); return; }
      cropOk.disabled = true;
      setMsg('#acc-crop-msg', '提交审核中…');
      try {
        var d = await api('/api/avatar', 'PUT', { avatar: dataUrl });
        var acc = getAcc(); if (acc) { acc.user = d.user || acc.user; setAcc(acc); }
        closeCrop();
        render();
        setMsg('#acc-avatar-msg', d.message || '头像已提交审核，通过后显示');
      } catch (e) {
        if (/还没登录|HTTP 401|\b401\b/.test(e.message || '')) { setAcc(null); render(); reloadScopeUi(); setMsg('#acc-msg', '登录已过期，请重新登录', true); }
        setMsg('#acc-crop-msg', '提交失败：' + e.message, true);
      }
      finally { cropOk.disabled = false; }
    });
    var avatarClear = $('#acc-avatar-clear');
    if (avatarClear) avatarClear.addEventListener('click', async function () {
      try {
        var d = await api('/api/avatar', 'PUT', { avatar: '' });
        var acc = getAcc(); if (acc) { acc.user = d.user; setAcc(acc); }
        render();
        setMsg('#acc-avatar-msg', d.message || '头像已移除');
      } catch (e) {
        if (/还没登录|HTTP 401|\b401\b/.test(e.message || '')) { setAcc(null); render(); reloadScopeUi(); setMsg('#acc-msg', '登录已过期，请重新登录', true); }
        setMsg('#acc-avatar-msg', e.message, true);
      }
    });

    var saveName = $('#acc-save-name');
    if (saveName) saveName.addEventListener('click', async function () {
      var name = (($('#acc-name') || {}).value || '').trim();
      if (!name) { setMsg('#acc-login-msg', '昵称不能为空', true); return; }
      saveName.disabled = true;
      try {
        var d = await api('/api/profile', 'PUT', { name: name });
        var acc = getAcc(); if (acc) { acc.user = d.user; setAcc(acc); }
        render();
        setMsg('#acc-login-msg', d.pending ? (d.message || '昵称已提交审核，通过后生效') : (d.message || '昵称已保存'));
      } catch (e) {
        if (/还没登录|HTTP 401|\b401\b/.test(e.message || '')) { setAcc(null); render(); reloadScopeUi(); setMsg('#acc-msg', '登录已过期，请重新登录', true); }
        setMsg('#acc-login-msg', e.message, true);
      }
      finally { saveName.disabled = false; }
    });
    var nameCancel = $('#acc-name-cancel');
    if (nameCancel) nameCancel.addEventListener('click', async function () {
      var acc = getAcc(); if (!acc || !acc.user) return;
      nameCancel.disabled = true;
      try {
        var d = await api('/api/profile', 'PUT', { name: acc.user.name || '' });
        if (d.user) { acc.user = d.user; setAcc(acc); }
        render();
        setMsg('#acc-login-msg', d.message || '已撤回昵称申请');
      } catch (e) { setMsg('#acc-login-msg', e.message, true); }
      finally { nameCancel.disabled = false; }
    });

    var logout = $('#acc-logout');
    if (logout) logout.addEventListener('click', async function () {
      try { await api('/api/auth/logout', 'POST', {}); } catch (e) {}
      setAcc(null);
      render();
      reloadScopeUi();
      setMsg('#acc-msg', '已退出登录');
      setMsg('#acc-login-msg', '');
    });

    var cwToggle = $('#acc-changepw-toggle');
    var cwBox = $('#acc-changepw-box');
    if (cwToggle && cwBox) cwToggle.addEventListener('click', function () {
      cwBox.hidden = !cwBox.hidden;
      if (!cwBox.hidden) { var o = $('#acc-oldpw'); if (o) o.focus(); }
    });
    var changePw = $('#acc-changepw');
    if (changePw) changePw.addEventListener('click', async function () {
      var oldPw = (($('#acc-oldpw') || {}).value || '');
      var newPw = (($('#acc-newpw') || {}).value || '');
      var newPw2 = (($('#acc-newpw2') || {}).value || '');
      if (!oldPw) { setMsg('#acc-login-msg', '填原密码', true); return; }
      if (newPw.length < 6 || newPw.length > 64) { setMsg('#acc-login-msg', '新密码 6~64 位', true); return; }
      if (newPw !== newPw2) { setMsg('#acc-login-msg', '两次新密码不一样', true); return; }
      changePw.disabled = true;
      try {
        var d = await api('/api/auth/changepw', 'POST', { oldPassword: oldPw, password: newPw });
        var o = $('#acc-oldpw'); if (o) o.value = '';
        var n1 = $('#acc-newpw'); if (n1) n1.value = '';
        var n2 = $('#acc-newpw2'); if (n2) n2.value = '';
        if (cwBox) cwBox.hidden = true;
        setAcc(null);
        render();
        reloadScopeUi();
        setMsg('#acc-msg', d.message || '密码已改，请重新登录');
      } catch (e) { setMsg('#acc-login-msg', e.message, true); }
      finally { changePw.disabled = false; }
    });

    var cardOpen = $('#acc-card-open');
    var cardBox = $('#acc-cardbox');
    if (cardOpen && cardBox) cardOpen.addEventListener('click', function () {
      cardBox.hidden = !cardBox.hidden;
      if (!cardBox.hidden) { var p = $('#acc-card-pw'); if (p) p.focus(); }
    });
    var cardSave2 = $('#acc-card-save2');
    if (cardSave2) cardSave2.addEventListener('click', async function () {
      var pw = (($('#acc-card-pw') || {}).value || '');
      if (!pw) { setMsg('#acc-card-msg', '先输入当前密码', true); return; }
      cardSave2.disabled = true;
      setMsg('#acc-card-msg', '正在生成…');
      try {
        await api('/api/auth/checkpw', 'POST', { password: pw });
        var acc = getAcc(); if (!acc) throw new Error('还没登录');
        var lvNow = levelOf(acc.user.xp);
        showAccountCardImage(acc.user.account, pw, acc.user.serial || 0, acc.user.name || '',
          'Lv.' + (acc.user.level || lvNow.cur.level) + ' ' + (acc.user.levelName || lvNow.cur.name));
        saveAccountCardImage();
        setMsg('#acc-card-msg', '已生成并开始保存（也可以在弹窗里再点保存图片）');
      } catch (e) { setMsg('#acc-card-msg', e.message, true); }
      finally { cardSave2.disabled = false; }
    });

    var delBtn = $('#acc-delete');
    if (delBtn) {
      var delArmed = false, delTimer = null;
      delBtn.addEventListener('click', async function () {
        var pw = (($('#acc-del-pw') || {}).value || '');
        if (!delArmed) {
          if (!pw) { setMsg('#acc-login-msg', '先输入密码', true); return; }
          delArmed = true;
          delBtn.textContent = '再点一次确认注销';
          setMsg('#acc-login-msg', '注销后不可恢复：10 秒内再点一次确认');
          clearTimeout(delTimer);
          delTimer = setTimeout(function () { delArmed = false; delBtn.textContent = '注销账号'; }, 10000);
          return;
        }
        clearTimeout(delTimer); delArmed = false; delBtn.textContent = '注销账号';
        if (!pw) { setMsg('#acc-login-msg', '先输入密码', true); return; }
        delBtn.disabled = true;
        try {
          await api('/api/auth/delete', 'POST', { password: pw });
          var acc = getAcc();
          if (acc && acc.user && acc.user.account) {
            try {
              localStorage.removeItem('steam-lows.galList.u:' + acc.user.account);
              localStorage.removeItem('steam-lows.watch.v1.u:' + acc.user.account);
            } catch (e) {}
          }
          setAcc(null);
          render();
          reloadScopeUi();
          setMsg('#acc-msg', '账号已注销');
          setMsg('#acc-login-msg', '');
          var d = $('#acc-del-pw'); if (d) d.value = '';
        } catch (e) { setMsg('#acc-login-msg', e.message, true); }
        finally { delBtn.disabled = false; }
      });
    }

    var pull = $('#acc-cloud-pull');
    if (pull) pull.addEventListener('click', async function () {
      pull.disabled = true;
      setMsg('#acc-sync-msg', '读取云端…');
      try {
        var r = await api('/api/sync', 'GET');
        if (!r.data) { setMsg('#acc-sync-msg', '云端还没有数据，先点「上传到云端」'); return; }
        var merged = applyCloud(r.data);
        await api('/api/sync', 'PUT', { data: merged });
        reloadScopeUi();
        setMsg('#acc-sync-msg', '已同步：' + Object.keys(merged.galList || {}).length + ' 部作品清单、' + Object.keys(merged.watch || {}).length + ' 个星标');
      } catch (e) { setMsg('#acc-sync-msg', '同步失败：' + e.message, true); }
      finally { pull.disabled = false; }
    });

    var push = $('#acc-cloud-push');
    if (push) push.addEventListener('click', async function () {
      push.disabled = true;
      setMsg('#acc-sync-msg', '上传中…');
      try {
        var d = await api('/api/sync', 'PUT', { data: collectLocal() });
        setMsg('#acc-sync-msg', '已上传到云端（' + new Date(d.updatedAt).toLocaleString() + '）');
      } catch (e) { setMsg('#acc-sync-msg', '上传失败：' + e.message, true); }
      finally { push.disabled = false; }
    });
  }

  function bindShow() {
    var btn = $('#acc-save-show');
    if (!btn) return;
    btn.addEventListener('click', async function () {
      btn.disabled = true;
      try {
        var d = await api('/api/profile/privacy', 'PUT', {
          posts: !!($('#acc-show-posts') || {}).checked,
          likes: !!($('#acc-show-likes') || {}).checked,
          comments: !!($('#acc-show-comments') || {}).checked,
          works: !!($('#acc-show-works') || {}).checked,
        });
        var a = getAcc();
        if (a && a.user) { a.user.show = d.show || a.user.show; setAcc(a); }
        setMsg('#acc-show-msg', d.message || '主页展示设置已保存');
        render();
      } catch (e) { setMsg('#acc-show-msg', e.message, true); }
      finally { btn.disabled = false; }
    });
  }

  function init() {
    initThemeUi();
    bind();
    bindShow();
    render();
    renderMePlays();
    if (getAcc()) refreshUser();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
