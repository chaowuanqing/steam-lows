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
      galList: readJson('steam-lows.galList'),
      watch: readJson('steam-lows.watch.v1'),
      flags: {
        wifiOnly: flagOn('steam-lows.wifiOnly'),
        dataSaver: flagOn('steam-lows.dataSaver'),
      },
    };
  }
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
    try { localStorage.setItem('steam-lows.galList', JSON.stringify(gal)); } catch (e) {}
    try { localStorage.setItem('steam-lows.watch.v1', JSON.stringify(watch)); } catch (e) {}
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
    var s = $('#acc-show-serial'); if (s) s.textContent = u.serial ? '编号 #' + u.serial + '（按注册顺序）' : '';
    var n = $('#acc-name'); if (n && document.activeElement !== n) n.value = u.name || '';
    var e = $('#acc-email'); if (e && document.activeElement !== e) e.value = u.email || '';
  }

  function bind() {
    var card = $('#acc-card');
    if (!card) return;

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
        await afterLogin(d.user, d.token, '注册成功！账号 ' + d.user.account + '（编号 #' + d.user.serial + '），记好账号和密码');
        var nm = $('#acc-name'); if (nm) nm.focus();
      } catch (e) {
        setMsg('#acc-msg', e.message, true);
      } finally { regBtn.disabled = false; }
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
        setMsg('#acc-login-msg', '昵称已保存' + (d.user.name ? '：' + d.user.name : ''));
      } catch (e) { setMsg('#acc-login-msg', e.message, true); }
      finally { saveName.disabled = false; }
    });

    var saveEmail = $('#acc-save-email');
    if (saveEmail) saveEmail.addEventListener('click', async function () {
      var email = (($('#acc-email') || {}).value || '').trim();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setMsg('#acc-login-msg', '邮箱格式不对', true); return; }
      saveEmail.disabled = true;
      try {
        var d = await api('/api/email', 'PUT', { email: email });
        var acc = getAcc(); if (acc) { acc.user = d.user; setAcc(acc); }
        render();
        setMsg('#acc-login-msg', email ? '邮箱已绑定，以后可以用它改密码' : '邮箱已清空');
      } catch (e) { setMsg('#acc-login-msg', e.message, true); }
      finally { saveEmail.disabled = false; }
    });

    var logout = $('#acc-logout');
    if (logout) logout.addEventListener('click', async function () {
      try { await api('/api/auth/logout', 'POST', {}); } catch (e) {}
      setAcc(null);
      render();
      setMsg('#acc-msg', '已退出登录');
      setMsg('#acc-login-msg', '');
    });

    var sendCode = $('#acc-forgot-send');
    if (sendCode) sendCode.addEventListener('click', async function () {
      var account = ((($('#acc-forgot-account') || {}).value) || '').trim();
      if (!/^\d{6,12}$/.test(account)) { setMsg('#acc-msg', '先填账号', true); return; }
      sendCode.disabled = true;
      setMsg('#acc-msg', '正在发验证码…');
      try {
        var d = await api('/api/auth/forgot', 'POST', { account: account });
        setMsg('#acc-msg', d.message || '验证码已发到绑定邮箱');
      } catch (e) { setMsg('#acc-msg', e.message, true); }
      finally { sendCode.disabled = false; }
    });

    var resetBtn = $('#acc-forgot-reset');
    if (resetBtn) resetBtn.addEventListener('click', async function () {
      var account = ((($('#acc-forgot-account') || {}).value) || '').trim();
      var code = ((($('#acc-forgot-code') || {}).value) || '').trim();
      var pw = (($('#acc-forgot-password') || {}).value) || '';
      if (!/^\d{6,12}$/.test(account)) { setMsg('#acc-msg', '先填账号', true); return; }
      if (!/^\d{6}$/.test(code)) { setMsg('#acc-msg', '验证码是 6 位数字', true); return; }
      if (pw.length < 6 || pw.length > 64) { setMsg('#acc-msg', '新密码 6~64 位', true); return; }
      resetBtn.disabled = true;
      try {
        var d = await api('/api/auth/reset', 'POST', { account: account, code: code, password: pw });
        var p = $('#acc-forgot-password'); if (p) p.value = '';
        var c = $('#acc-forgot-code'); if (c) c.value = '';
        setMsg('#acc-msg', d.message || '密码已改，请重新登录');
      } catch (e) { setMsg('#acc-msg', e.message, true); }
      finally { resetBtn.disabled = false; }
    });

    var changePw = $('#acc-changepw');
    if (changePw) changePw.addEventListener('click', async function () {
      var oldPw = (($('#acc-oldpw') || {}).value || '');
      var newPw = (($('#acc-newpw') || {}).value || '');
      if (!oldPw) { setMsg('#acc-login-msg', '填原密码', true); return; }
      if (newPw.length < 6 || newPw.length > 64) { setMsg('#acc-login-msg', '新密码 6~64 位', true); return; }
      changePw.disabled = true;
      try {
        var d = await api('/api/auth/changepw', 'POST', { oldPassword: oldPw, password: newPw });
        setAcc(null);
        render();
        setMsg('#acc-msg', d.message || '密码已改，请重新登录');
      } catch (e) { setMsg('#acc-login-msg', e.message, true); }
      finally { changePw.disabled = false; }
    });

    var pull = $('#acc-cloud-pull');
    if (pull) pull.addEventListener('click', async function () {
      pull.disabled = true;
      setMsg('#acc-sync-msg', '读取云端…');
      try {
        var r = await api('/api/sync', 'GET');
        if (!r.data) { setMsg('#acc-sync-msg', '云端还没有数据，先点「上传到云端」'); return; }
        var merged = applyCloud(r.data);
        await api('/api/sync', 'PUT', { data: merged });
        setMsg('#acc-sync-msg', '已同步：' + Object.keys(merged.galList || {}).length + ' 部作品清单、' + Object.keys(merged.watch || {}).length + ' 个星标（刷新页面后清单/星标会显示）');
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

  function init() {
    bind();
    render();
    if (getAcc()) {
      // 有登录记录就校验一下（过期/被清掉了就退回未登录）
      api('/api/me', 'GET').then(function (d) {
        var acc = getAcc();
        if (acc && d.user) {
          acc.user = d.user;
          setAcc(acc);
          render();
        }
      }).catch(function (e) {
        if (/还没登录|401|HTTP 401/.test(e.message)) {
          setAcc(null);
          render();
        }
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
