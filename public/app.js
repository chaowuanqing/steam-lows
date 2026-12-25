/* Steam 史低雷达 —— 前端逻辑 */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const STATUS_LABEL = {
    newLow: '新史低',
    tieLow: '平史低',
    nearLow: '接近史低',
    first: '首次入档',
    normal: '',
  };

  const S = {
    tab: 'deals',
    q: '',
    sort: 'smart',
    page: 1,
    pageSize: 48,
    minDiscount: 0,
    maxPrice: 0,
    jpOnly: false,
    items: [],
    total: 0,
    loading: false,
    finished: false,
    state: null,
    currencySymbol: '¥',
    pollTimer: null,
    eventList: [],
  };

  // 每个账号的清单/星标分开存：未登录用 guest，登录后用 u:<账号>
  function accScope() {
    try {
      const a = JSON.parse(localStorage.getItem('steam-lows.account') || 'null');
      if (a && a.token && a.user && a.user.account) return 'u:' + a.user.account;
    } catch {}
    return 'guest';
  }
  function scopedKey(base) { return base + '.' + accScope(); }
  // 旧版只有一个全局 key：启动时把它迁到「当前身份」的 key，然后删掉旧 key，避免不同账号混用
  ['steam-lows.galList', 'steam-lows.watch.v1'].forEach((base) => {
    try {
      const nk = scopedKey(base);
      if (!localStorage.getItem(nk)) {
        const old = localStorage.getItem(base);
        if (old != null) localStorage.setItem(nk, old);
      }
      localStorage.removeItem(base);
    } catch {}
  });
  const LS_WATCH = 'steam-lows.watch.v1';
  const readWatch = () => {
    try {
      return JSON.parse(localStorage.getItem(scopedKey(LS_WATCH)) || '{}');
    } catch {
      return {};
    }
  };
  const writeWatch = (w) => {
    try {
      localStorage.setItem(scopedKey(LS_WATCH), JSON.stringify(w));
    } catch {}
  };
  let watch = readWatch();
  // 登录/退出/云同步后，让内存里的星标重新按当前账号读一遍
  window.szReloadWatch = function () {
    watch = readWatch();
    try {
      if (S.tab === 'watch') renderWatch();
    } catch {}
    const el = $('#c-watch');
    if (el) el.textContent = Object.keys(watch).length;
  };

  // ---------- 封面图降级：header 缺图时依次换 CDN/尺寸，最后显示占位 ----------
  // 数据里不再存 capsule URL（19k 条能省 2MB+），统一按 appid 拼 Steam 的老 CDN 地址
  // 卡片用 231x87 小图（约为 header 的 1/4 体积），失败再走 IMG_FALLBACK 换 header
  const capsuleOf = (it) =>
    it.capsule || `https://cdn.cloudflare.steamstatic.com/steam/apps/${it.appid}/capsule_231x87.jpg`;
  const IMG_FALLBACK = [
    (id) => `https://shared.cdn.queniuqe.com/store_item_assets/steam/apps/${id}/capsule_616x353.jpg`,
    (id) => `https://shared.cdn.queniuqe.com/store_item_assets/steam/apps/${id}/capsule_231x87.jpg`,
    (id) => `https://cdn.akamai.steamstatic.com/steam/apps/${id}/header.jpg`,
  ];
  window.szImgErr = function (img, appid) {
    const n = Number(img.dataset.fb || 0);
    if (n < IMG_FALLBACK.length) {
      img.dataset.fb = String(n + 1);
      img.src = IMG_FALLBACK[n](appid);
      return;
    }
    const alt = img.getAttribute('alt') || '';
    const box = img.parentElement;
    img.remove();
    if (box) {
      box.classList.add('img-none');
      const ph = document.createElement('div');
      ph.className = 'img-placeholder';
      ph.textContent = alt.slice(0, 26);
      box.appendChild(ph);
    }
  };

  // ---------- 工具 ----------
  function money(cents, sym) {
    const c = Number(cents || 0);
    const v = c / 100;
    const s = c % 100 === 0 ? String(v) : v.toFixed(2);
    return (sym || S.currencySymbol) + s;
  }
  function timeAgo(ts) {
    if (!ts) return '还没数据';
    const d = Date.now() - ts;
    if (d < 60000) return '刚刚更新';
    if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前更新';
    if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前更新';
    return Math.floor(d / 86400000) + ' 天前更新';
  }
  function fmtDate(ts) {
    if (!ts) return '–';
    const d = new Date(ts);
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }
  function fmtFull(ts) {
    if (!ts) return '–';
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function fmtCount(n) {
    if (!n) return '';
    if (n >= 10000) return (n / 10000).toFixed(n >= 100000 ? 0 : 1) + '万';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
    return String(n);
  }
  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 2200);
  }
  async function api(path, opt) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const r = await fetch(path, Object.assign({}, opt || {}, { signal: ctrl.signal }));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('网络超时，请检查网络后重试');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- 状态区 ----------
  function renderState(st) {
    S.state = st;
    if (st.currencySymbol) S.currencySymbol = st.currencySymbol;
    const c = st.counts || {};
    const a = st.archive || {};
    $('#stat-days').textContent = a.days || 0;
    $('#stat-total').textContent = st.totalSpecials || 0;
    $('#stat-newlow').textContent = c.newLow || 0;
    $('#stat-tielow').textContent = c.tieLow || 0;
    $('#stat-tracked').textContent = a.gamesTracked || 0;

    $('#c-all').textContent = st.totalSpecials || 0;
    $('#c-deals').textContent = c.deals || 0;
    $('#c-gal').textContent = c.gal || 0;
    $('#c-low').textContent = c.atLow || 0;
    $('#c-week').textContent = c.weekNew || 0;
    $('#c-popular').textContent = c.popular || 0;
    $('#c-cheap').textContent = c.cheap || 0;
    $('#c-free').textContent = c.free || 0;    $('#c-tie').textContent = c.tieLow || 0;
    $('#c-near').textContent = c.nearLow || 0;
    $('#c-watch').textContent = Object.keys(watch).length;
    // 数字和列表对不上（页签有数字但列表空）时自动补拉一次
    if (S.tab === 'deals' && S.items.length === 0 && Number(c.deals || 0) > 0 && !S.loading && !S.q && !S.minDiscount && !S.maxPrice) {
      setTimeout(() => { if (S.tab === 'deals' && S.items.length === 0) load(true); }, 80);
    }

    $('#subtitle').textContent = `档案第 ${a.days || 0} 天 · ${timeAgo(st.updatedAt)}`;
    renderFreshness(st.updatedAt);
    $('#foot-first').textContent = a.firstAt ? fmtFull(a.firstAt) : '今天';
    $('#foot-hours').textContent = (st.config && st.config.refreshHours) || 6;
    if (st.lanUrls && st.lanUrls.length) {
      $('#foot-lan').innerHTML =
        '手机访问：<b>' + st.lanUrls.map((u) => esc(u)).join('</b> / <b>') + '</b>（同一个 WiFi，扫码或直接输）';
      const qr = $('#foot-qr');
      if (qr) {
        qr.src = '/qr.png?t=' + Math.floor((st.updatedAt || 0) / 1000);
        qr.hidden = false;
      }
    }

    // 提示条
    const notice = $('#notice');
    if (!a.days || a.days <= 1) {
      notice.hidden = false;
      notice.className = 'notice';
      notice.innerHTML =
        '<b>档案正在建立（第 1 天）。</b>「史低 / 新史低」要拿历史价格来比，所以今天先把在售特惠全部存档 —— ' +
        '默认这一页只显示<b>正处在史低</b>的游戏，其他的去「全部特惠」页签看。' +
        '<br>每天自动刷新一次，一周后就能看到第一份「本周新史低」清单。' +
        '<br>想<b>立刻</b>看到权威史低：点右上角 <b>⚙</b> 填一个免费的 IsThereAnyDeal key，卡片会带 <b>ITAD</b> 标签。';
    } else if ((c.newLow || 0) === 0) {
      notice.hidden = false;
      notice.className = 'notice';
      notice.innerHTML = `<b>这一轮没有刷新纪录的史低。</b>档案已经积累了 ${a.days} 天，共 ${a.refreshes} 次快照；` +
        `当前有 <b>${(c.tieLow || 0)}</b> 款游戏正处在史低价。`;
    } else {
      notice.hidden = true;
    }
  }

  // 会社按钮（事件委托，列表重渲染也不用重新绑）
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.brand-chip');
    if (b) {
      e.preventDefault();
      toggleBrand(b);
    }
  });

  // ---------- 列表 ----------
  function skeleton(n = 12) {
    return Array.from({ length: n })
      .map(
        () =>
          '<div class="skeleton"><div class="sk-img"></div><div class="sk-line"></div><div class="sk-line short"></div></div>'
      )
      .join('');
  }

  function cardHTML(it) {
    const atLow = it.atLow || it.status === 'newLow' || it.status === 'tieLow';
    const srcTag = it.lowSource === 'itad' ? '<span class="source-tag">ITAD</span>' : '';
    const isFree = it.discount >= 100 || (it.finalPrice === 0 && it.discount >= 99);
    const offSale = !!it.offSale;
    let hint = '';
    if (offSale) {
      hint = '当前没有特惠 · 点开看 Steam 页';
    } else if (isFree) {
      hint = `限时免费领取 · 原价 <b>${money(it.originalPrice)}</b>`;
    } else if (it.status === 'newLow') {
      const drop = it.prevLow && it.prevLow > it.finalPrice ? it.prevLow - it.finalPrice : 0;
      hint = drop
        ? `比原史低再降 <b>${money(drop)}</b>`
        : `刷新史低 <b>${money(it.low)}</b>`;
    } else if (it.status === 'tieLow') {
      hint = `平史低 <b>${money(it.low)}</b> · ${fmtDate(it.lowAt)}`;
    } else if (it.status === 'nearLow') {
      hint = `史低 <b>${money(it.low)}</b>`;
    } else if (it.status === 'first') {
      hint = `首次入档 · 档案第 ${S.state?.archive?.days || 1} 天`;
    } else {
      hint = `史低 <b>${money(it.low)}</b>`;
    }
    hint += srcTag;
    const dupNote = it.dupes ? `<span class="source-tag" title="Steam 上同名同折扣的其他条目已合并">同名合并 ${it.dupes}</span>` : '';
    const starred = !!watch[it.appid];
    const badgeStatus = offSale ? 'none' : isFree ? 'free' : it.status === 'normal' && it.atLow ? 'tieLow' : it.status;
    const badgeLabel = offSale ? '未打折' : isFree ? '喜加一' : it.status === 'normal' && it.atLow ? '史低' : STATUS_LABEL[it.status] || '';
    const discBadge = offSale || !it.discount ? '' : `<span class="discount-badge">-${it.discount}%</span>`;
    return `<article class="card" data-appid="${it.appid}" tabindex="0">
      <div class="card-img">
        <img loading="lazy" decoding="async" fetchpriority="low" src="${esc(capsuleOf(it))}" alt="${esc(it.name)}"
             onerror="szImgErr(this, ${it.appid})">
        ${discBadge}
        <span class="status-badge s-${badgeStatus}">${badgeLabel}</span>
        <button class="star ${starred ? 'on' : ''}" data-star="${it.appid}" title="加入关注">★</button>
      </div>
      <div class="card-body">
        <div class="card-name" title="${esc(it.name)}">${esc(it.name)}</div>
        <div class="card-meta">
          ${it.reviewText ? `<span>${esc(it.reviewText)}${it.reviewPercent ? ' ' + it.reviewPercent + '%' : ''}${it.reviewCount ? ' · ' + fmtCount(it.reviewCount) : ''}</span>` : ''}
          ${it.release ? `<span>${esc(it.release)}</span>` : ''}
        </div>
        <div class="price-row">
          <span class="price-now">${isFree ? '免费' : it.finalPrice == null ? '—' : money(it.finalPrice)}</span>
          ${offSale ? '' : `<span class="price-old">${money(it.originalPrice)}</span>`}
        </div>
        <div class="low-hint"><span>${hint}</span>${dupNote}</div>
        <div class="brand-line"><button class="brand-chip" type="button" data-brand="${esc(it.name)}">会社</button>${S.tab === 'gal' ? `<button class="gal-jump" type="button" data-galname="${esc(it.name)}">作品库</button>` : ''}<span class="brand-text"></span></div>
      </div>
    </article>`;
  }

  // ---------- 会社标签：原地查 VNDB，不跳页面 ----------
  const BRAND_INFO_CACHE = new Map();

  function brandPanelHTML(info) {
    if (!info || !info.devs || !info.devs.length) {
      return '<div class="brand-panel"><div class="brand-empty">VNDB 里没查到会社</div></div>';
    }
    const devs = info.devs
      .slice(0, 3)
      .map((d) => `<span class="brand-dev">${esc(d.name)}</span>`)
      .join('');
    const works = (info.works || [])
      .slice(0, 12)
      .map((w) => {
        const meta = [w.released ? String(w.released).slice(0, 4) : '', w.rating ? Number(w.rating).toFixed(1) : '']
          .filter(Boolean)
          .join(' · ');
        return `<a class="brand-work" href="https://vndb.org/${esc(w.id)}" target="_blank" rel="noopener">${esc(w.title)}${meta ? '<i>' + meta + '</i>' : ''}</a>`;
      })
      .join('');
    return `<div class="brand-panel"><div class="brand-devs">${devs}<span class="brand-count">${(info.works || []).length} 部作品</span></div>${works ? '<div class="brand-works">' + works + '</div>' : ''}</div>`;
  }

  // 会社名解析队列（并发 3，避免一次打几十个 VNDB 请求）
  const BRAND_Q = [];
const BRAND_LIMIT = 10;      // 一页最多解析 10 张卡的会社，避免把 VNDB 打到 429
let brandJobs = 0;
  let brandRunning = 0;
  const BRAND_NAME_CACHE = new Map();

  function pumpBrandQueue() {
    while (brandRunning < 3 && BRAND_Q.length) {
      const job = BRAND_Q.shift();
      brandRunning++;
      Promise.resolve()
        .then(() => (window.szBrandLookup ? window.szBrandLookup(job.name) : null))
        .then((info) => {
          const rawDev = info && info.devs && info.devs[0] ? info.devs[0].name : '';
          const dev = rawDev && window.szZhBrand ? window.szZhBrand(rawDev) : rawDev;
          if (dev) {
            BRAND_NAME_CACHE.set(job.name, dev);
            job.btn.textContent = '会社 · ' + (window.szZhBrand ? window.szZhBrand(rawDev) : dev);
            job.btn.dataset.brandRaw = rawDev || dev;
            job.btn.title = '看这家会社的全部作品';
          } else {
            // 没查到是哪家会社的作品：不标会社
            job.btn.remove();
          }
          // 作品名：VNDB 有官中就用官中
          var zh = info && info.zhTitle;
          if (zh) {
            var card = job.btn.closest ? job.btn.closest('.card') : null;
            var nameEl = card && card.querySelector('.card-name');
            if (nameEl) nameEl.textContent = zh;
          }
        })
        .catch(() => { job.btn.textContent = '会社'; })
        .finally(() => { brandRunning--; setTimeout(pumpBrandQueue, 120); });
    }
  }

  function queueBrandResolve(btn) {
    const name = btn.dataset.brand || '';
    if (!name || btn.dataset.queued) return;
    btn.dataset.queued = '1';
    if (BRAND_NAME_CACHE.has(name)) {
      btn.textContent = BRAND_NAME_CACHE.get(name);
      btn.dataset.brand = BRAND_NAME_CACHE.get(name);
      return;
    }
    // 一页最多解析 BRAND_LIMIT 张，剩下的保持「会社」不查（防止 VNDB 429）
    if (brandJobs >= BRAND_LIMIT) return;
    brandJobs++;
    BRAND_Q.push({ btn, name });
    pumpBrandQueue();
  }

  async function toggleBrand(btn) {
    const name = btn.dataset.brandRaw || btn.dataset.brand || '';
    if (!name) return;
    // 会社页在作品库里（App 内新一页），不跳浏览器、也不回到搜索
    if (window.szOpenBrand) window.szOpenBrand(name);
  }

  function renderList(append, from) {
    if (!append) brandJobs = 0;
    const grid = $('#grid');
    if (!append) grid.innerHTML = '';
    const start = append ? Math.max(0, Number(from) || 0) : 0;
    // 单张卡片出错不该把整页弄空
    const html = S.items
      .slice(start)
      .map((it) => {
        try {
          return cardHTML(it);
        } catch (e) {
          console.warn('卡片渲染失败', it && it.appid, e);
          return '';
        }
      })
      .join('');
    if (append) grid.insertAdjacentHTML('beforeend', html);
    else grid.innerHTML = html;

    // 自动把「会社」按钮换成会社名（后台排队，点之前就已经显示好了）
    if (grid) {
      grid.querySelectorAll('.brand-chip').forEach((b) => queueBrandResolve(b));
    }

    $('#empty').hidden = S.items.length > 0;
    $('#btn-more').hidden = S.finished || S.items.length === 0;
    if (S.items.length === 0) renderEmpty();
  }

  function renderEmpty() {
    const el = $('#empty');
    let h = '<h3>这里还没有内容</h3>';
    if (S.tab === 'watch') {
      h += '<p>点卡片右下角的 ★ 把感兴趣的加进来，之后就在这一页看它们的价格。</p>';
    } else if (S.tab === 'free') {
      h += '<p>现在没有正在限时免费领取的游戏。</p>';
      h += '<p>Steam 的「喜加一」通常一两周一波，出现时会自动出现在这里（原价 X → 免费）。</p>';
    } else if (S.tab === 'popular') {
      h += '<p>还没有攒到热门游戏的评测数。</p>';
      h += '<p>评测数来自 Steam 搜索页，完整刷新一轮后这一页就有了。</p>';
    } else if (S.tab === 'cheap') {
      h += '<p>当前筛选下没有 ≤¥10 的游戏，放宽一下价格条件试试。</p>';
    } else if (S.tab === 'events') {
      h += '<p>现在没有抓到进行中的特卖活动。</p>';
      h += '<p>这一页由每天一次的抓取填充；Steam 没有大促的时候会比较空。</p>';
    } else if (S.tab === 'gal') {
      h += '<p>现在没有打折的 galgame。</p>';
      h += '<p>这一页只收 Steam 打了「视觉小说」标签、并且正在特惠的作品，等下一波特惠再来看看。</p>';
    } else if (S.tab === 'deals') {
      const days = S.state?.archive?.days || 1;
      h += `<p>现在没有「正处在史低」的游戏。</p>`;
      h += `<p>档案才第 ${days} 天，价格要多抓几轮才有得比 —— 没降价的不再往雷达上堆了，想看全部特惠点上面那个页签。</p>`;
    } else if (S.tab === 'week' || S.tab === 'low' || S.tab === 'tie' || S.tab === 'near') {
      const days = S.state?.archive?.days || 1;
      h += `<p>档案才第 ${days} 天，还没有能对比的历史价格。</p>`;
      h += '<p>先看「全部特惠」，按「折扣最高」排；每天自动刷新，一周后就有的比了。</p>';
    } else if (S.q) {
      // 搜不到时要说清楚为什么：雷达只收录「正在打折」的游戏，没打折的搜不到是正常的
      h += `<p>没有匹配「${esc(S.q)}」的结果。</p>`;
      h += `<p>这一页只收录<b>正在打折</b>的游戏；如果它这会儿没有特惠，就搜不到 —— 没打折的游戏这里不存。</p>`;
      h += `<p><a class="btn" href="https://store.steampowered.com/search/?term=${encodeURIComponent(
        S.q
      )}" target="_blank" rel="noopener">去 Steam 商店搜「${esc(S.q)}」</a></p>`;
    } else if (S.minDiscount || S.maxPrice) {
      h += '<p>当前筛选条件下没有结果，放宽一下折扣/价格条件。</p>';
    } else {
      h += '<p>还没有数据。点右上角「刷新」抓一次。</p>';
    }
    el.innerHTML = h;
  }

  /**
   * 搜不到时的兜底：去「全库目录」里找（含没在打折的游戏）。
   * 雷达只放特惠，但用户想搜什么游戏都应该有个交代。
   * primary=true：列表里全是"糊出来的相似项"，直接清掉换成目录结果，
   * 否则用户以为 ABLATION 那种就是他搜的 LAMUNATION。
   */
  async function showCatalogResults(q, primary) {
    const el = $('#empty');
    try {
      const d = await api('/api/catalog-search?q=' + encodeURIComponent(q) + '&limit=24');
      if (!d.items || !d.items.length) return;
      // 列表里已有的就别重复显示
      const have = {};
      for (const it of S.items) have[it.appid] = 1;
      const items = d.items.filter((it) => !have[it.appid]);
      if (!items.length) return;
      if (primary) {
        S.items = [];
        S.total = 0;
        $('#grid').innerHTML = '';
        $('#btn-more').hidden = true;
        el.hidden = false;
      }
      const rows = items
        .slice(0, 12)
        .map((it) => {
          const priceText = it.finalPrice == null || it.finalPrice === '' ? '去 Steam 看' : money(it.finalPrice);
          const disc = it.discount > 0 ? '<b>-' + it.discount + '%</b> ' : '';
          return `<a class="off-sale-item" href="https://store.steampowered.com/app/${it.appid}/" target="_blank" rel="noopener">
            <span class="osi-name">${esc(it.name)}</span>
            <span class="osi-price">${disc}${priceText}</span>
          </a>`;
        })
        .join('');
      const title = primary
        ? `「${esc(q)}」现在没有特惠`
        : `「${esc(q)}」还有这些（当前没在特惠）`;
      el.innerHTML =
        `<h3>${title}</h3>` +
        (primary ? `<p>雷达只收录<b>正在打折</b>的游戏。下面是在 Steam 库里找到的同名作品，当前不是特惠价：</p>` : '') +
        `<div class="off-sale-list">${rows}</div>` +
        `<p class="hint"><a class="btn ghost" href="https://store.steampowered.com/search/?term=${encodeURIComponent(
          q
        )}" target="_blank" rel="noopener">去 Steam 商店搜「${esc(q)}」</a></p>`;
      el.hidden = false;
    } catch (e) {
      // 兜底失败就保持原来的空状态文案
    }
  }

  let loadSeq = 0;
  async function load(reset = false) {
    if (S.tab === 'translate') return; // 屏幕翻译页不拉列表
    if (S.tab === 'events') {
      await renderEvents();
      return;
    }
    if (!reset && (S.loading || S.finished)) return;
    const mySeq = ++loadSeq;
    if (reset) {
      S.page = 1;
      S.items = [];
      S.finished = false;
      $('#grid').innerHTML = skeleton(12);
      $('#empty').hidden = true;
    }
    S.loading = true;
    const reqTab = S.tab;
    const reqQ = S.q;
    try {
      // 搜索时跨全部特惠搜（不然在「史低雷达」里搜一个没降价的游戏会搜不到）
      const tabForQuery = reqQ.trim() ? 'all' : reqTab;
      const q = new URLSearchParams({
        tab: tabForQuery,
        q: reqQ,
        sort: S.sort,
        page: String(S.page),
        pageSize: String(S.pageSize),
        minDiscount: String(S.minDiscount),
        maxPrice: String(S.maxPrice),
        jpOnly: S.jpOnly ? '1' : '0',
      });
      const data = await api('/api/list?' + q.toString());
      if (mySeq !== loadSeq) return; // 期间又点了别的页签/筛选：丢弃旧结果
      S.total = data.total || 0;
      if (data.currencySymbol) S.currencySymbol = data.currencySymbol;
      const before = S.items.length;
      S.items = reset ? data.items : S.items.concat(data.items);
      S.finished = S.items.length >= S.total || data.items.length === 0;
      renderList(!reset, before);
      if (reset && reqQ.trim()) {
        // 列表里没有的（没打折的）也从全库目录捞出来垫在下面
        showCatalogResults(reqQ.trim(), S.items.length === 0);
      }
      if (S.tab === 'watch') renderWatch();
      // 首屏快数据没接上时兜底重试一次，避免出现「页签数字 6 但列表空」的假空状态
      if (reset && reqTab === 'deals' && !reqQ && !S.minDiscount && !S.maxPrice && S.items.length === 0 && !window.__dealsRetry) {
        window.__dealsRetry = 1;
        setTimeout(() => { window.__dealsRetry = 0; load(true); }, 1200);
      }
    } catch (e) {
      if (mySeq === loadSeq) {
        if (reset) {
          $('#grid').innerHTML = '';
          const em = $('#empty');
          if (em) {
            em.hidden = false;
            em.innerHTML = '<h3>读取失败</h3><p>' + esc(e.message || '网络错误') + '</p>' +
              '<p><button class="btn primary" type="button" id="load-retry">重新加载</button></p>';
            const rb = document.getElementById('load-retry');
            if (rb) rb.addEventListener('click', () => location.reload());
          }
        }
        toast('读取失败：' + e.message);
      }
    } finally {
      if (mySeq === loadSeq) {
        S.loading = false;
        if (S.reloadQueued) {
          S.reloadQueued = false;
          setTimeout(() => { load(true); }, 0);
        }
      }
    }
  }

  function renderWatch() {
    const list = Object.values(watch).sort((a, b) => (b.lowAt || 0) - (a.lowAt || 0));
    S.items = list;
    S.total = list.length;
    S.finished = true;
    $('#grid').innerHTML = list.map(cardHTML).join('');
    $('#empty').hidden = list.length > 0;
    $('#btn-more').hidden = true;
    if (!list.length) renderEmpty();
  }

  // ---------- 活动（当前 Steam 特卖） ----------
  function leftText(endsAt) {
    if (!endsAt) return '';
    const ms = endsAt * 1000 - Date.now();
    if (ms <= 0) return '已结束';
    const d = Math.floor(ms / 86400000);
    if (d >= 1) return '还剩 ' + d + ' 天';
    return '还剩 ' + Math.max(1, Math.floor(ms / 3600000)) + ' 小时';
  }

  function evCardHTML(ev) {
    const left = leftText(ev.endsAt);
    const has = (ev.games || []).length > 0;
    return `<article class="ev-card">
      <div class="ev-top">
        <b class="ev-name">${esc(ev.name)}</b>
        ${left ? `<span class="ev-left">${esc(left)}</span>` : ''}
      </div>
      <p class="ev-meta">${
        has
          ? `参与 ${ev.total || 0} 款 · 其中正在特惠 <b>${ev.onSale || 0}</b> 款`
          : '这一场活动的游戏列表没抓到（Steam 用的是动态页面），点右边去活动页看'
      }</p>
      <div class="ev-actions">
        ${has ? `<button class="btn primary" type="button" data-event="${esc(ev.slug)}">看这些特惠</button>` : ''}
        <a class="btn ghost" href="${esc(ev.url)}" target="_blank" rel="noopener">去活动页</a>
      </div>
    </article>`;
  }

  async function renderEvents() {
    const grid = $('#grid');
    S.items = [];
    S.total = 0;
    S.finished = true;
    $('#btn-more').hidden = true;
    $('#empty').hidden = true;
    grid.innerHTML = skeleton(4);
    let d;
    try {
      d = await api('/api/events');
    } catch (e) {
      grid.innerHTML = '';
      toast('活动读取失败：' + e.message);
      return;
    }
    const events = (d && d.events) || [];
    if (!events.length) {
      grid.innerHTML = '';
      renderEmpty();
      return;
    }
    S.eventList = events;
    grid.innerHTML = events.map(evCardHTML).join('');
    Array.prototype.forEach.call(grid.querySelectorAll('[data-event]'), (btn) => {
      btn.addEventListener('click', () => openEvent(btn.getAttribute('data-event')));
    });
  }

  function openEvent(slug) {
    const ev = (S.eventList || []).find((x) => x.slug === slug);
    if (!ev) return;
    S.items = ev.games || [];
    S.total = S.items.length;
    S.finished = true;
    renderList(false);
    $('#empty').hidden = S.items.length > 0;
    $('#btn-more').hidden = true;
    const grid = $('#grid');
    grid.insertAdjacentHTML(
      'afterbegin',
      `<div class="ev-back"><button class="btn ghost" type="button" id="ev-back">← 返回活动列表</button><b>${esc(ev.name)}</b></div>`
    );
    const back = document.getElementById('ev-back');
    if (back) back.addEventListener('click', () => renderEvents());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ---------- 详情 ----------
  function drawChart(canvas, points, sym) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 600;
    const h = canvas.clientHeight || 110;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    const pts = points.filter((p) => Number.isFinite(p[1]));
    if (pts.length < 2) {
      ctx.fillStyle = '#4e5f70';
      ctx.font = '12px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('档案点还不够，多刷新几天就有曲线了', w / 2, h / 2);
      return;
    }
    const xs = pts.map((p) => new Date(p[0]).getTime());
    const ys = pts.map((p) => p[1] / 100);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys) * 0.92;
    const maxY = Math.max(...ys) * 1.04;
    const px = (x) => 8 + ((x - minX) / Math.max(1, maxX - minX)) * (w - 16);
    const py = (y) => h - 10 - ((y - minY) / Math.max(0.01, maxY - minY)) * (h - 26);

    // 网格
    ctx.strokeStyle = 'rgba(255,255,255,.05)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 3; i++) {
      const y = 10 + (i * (h - 26)) / 2;
      ctx.beginPath();
      ctx.moveTo(8, y);
      ctx.lineTo(w - 8, y);
      ctx.stroke();
    }

    // 面积
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(102,192,244,.28)');
    grad.addColorStop(1, 'rgba(102,192,244,0)');
    ctx.beginPath();
    ctx.moveTo(px(xs[0]), h - 4);
    pts.forEach((p, i) => ctx.lineTo(px(xs[i]), py(p[1] / 100)));
    ctx.lineTo(px(xs[xs.length - 1]), h - 4);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // 折线
    ctx.beginPath();
    pts.forEach((p, i) => {
      const x = px(xs[i]);
      const y = py(p[1] / 100);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.strokeStyle = '#66c0f4';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // 最低点
    let lowIdx = 0;
    for (let i = 1; i < pts.length; i++) if (pts[i][1] < pts[lowIdx][1]) lowIdx = i;
    const lx = px(xs[lowIdx]);
    const ly = py(pts[lowIdx][1] / 100);
    ctx.beginPath();
    ctx.arc(lx, ly, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#ff6a3d';
    ctx.fill();
    ctx.fillStyle = '#ffb39a';
    ctx.font = '11px system-ui';
    ctx.textAlign = lx > w - 60 ? 'right' : 'left';
    ctx.fillText(money(pts[lowIdx][1], sym), lx + (lx > w - 60 ? -8 : 8), Math.max(12, ly - 8));
  }

  // 雷达详情弹窗：自己是一屏（返回键 / × 都回到特惠列表原来那一屏）
  let detailScreenOpen = false;

  function hideRadarDetail() {
    const m = $('#modal');
    if (m) m.hidden = true;
    document.body.style.overflow = '';
    detailScreenOpen = false;
    try {
      history.replaceState(null, '', location.pathname + location.search);
    } catch {}
  }

  async function openDetail(appid) {
    const modal = $('#modal');
    const body = $('#modal-body');
    if (!detailScreenOpen && window.szOpenScreen) {
      detailScreenOpen = true;
      window.szOpenScreen(
        'radarGame',
        function () {
          const m = $('#modal');
          if (m) m.hidden = false;
          document.body.style.overflow = 'hidden';
        },
        hideRadarDetail
      );
    }
    body.innerHTML = '<div style="padding:40px;text-align:center;color:#8b9bb0">读取中…</div>';
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    try {
      history.replaceState(null, '', '#' + appid);
    } catch {}
    try {
      const d = await api('/api/game/' + appid);
      const it = d.item;
      const st = d.stat || {};
      const sym = d.currencySymbol || S.currencySymbol;
      if (!it) {
        body.innerHTML =
          '<div style="padding:40px;text-align:center">这款游戏本轮没有特惠数据。<br><br>' +
          `<a class="btn primary" href="https://store.steampowered.com/app/${appid}/" target="_blank" rel="noopener">去 Steam 看看</a></div>`;
        return;
      }
      const statusTag = STATUS_LABEL[it.status]
        ? `<span class="tag ${it.status === 'newLow' ? 'hot' : it.status === 'tieLow' ? 'cool' : ''}">${STATUS_LABEL[it.status]}</span>`
        : '';
      const lowGap =
        it.low && it.low < it.finalPrice ? `比史低高 ${money(it.finalPrice - it.low, sym)}（${((it.finalPrice / it.low - 1) * 100).toFixed(1)}%）` : '正处在史低价';
      body.innerHTML = `
        <div class="detail-hero"><img src="${esc(capsuleOf(it))}" alt="${esc(it.name)}" onerror="szImgErr(this, ${it.appid})"></div>
        <div class="detail-body">
          <h2>${esc(it.name)}</h2>
          <div class="detail-tags">
            ${statusTag}
            ${it.reviewText ? `<span class="tag">${esc(it.reviewText)}${it.reviewPercent ? ' ' + it.reviewPercent + '%' : ''}</span>` : ''}
            ${it.release ? `<span class="tag">${esc(it.release)}</span>` : ''}
            <span class="tag">AppID ${it.appid}</span>
          </div>
          <div class="detail-price">
            <span class="now">${money(it.finalPrice, sym)}</span>
            <span class="old">${money(it.originalPrice, sym)}</span>
            <span class="pct">-${it.discount}%</span>
          </div>
          <div class="detail-stats">
            <div><b>${st.low != null ? money(st.low, sym) : '–'}</b><span>史低价${it.lowSource === 'itad' ? '（ITAD）' : ''}</span></div>
            <div><b>${fmtDate(st.lowAt || st.itadLowAt)}</b><span>最低价出现</span></div>
            <div><b>${st.itadLow != null ? money(st.itadLow, sym) : '–'}</b><span>ITAD 史低（Steam）</span></div>
            <div><b>${st.maxDiscount || it.discount}%</b><span>档案最大折扣</span></div>
            <div><b>${st.seen || 1}</b><span>被观测次数</span></div>
            <div><b>${fmtDate(st.firstSeen)}</b><span>首次入档</span></div>
          </div>
          <p style="font-size:12.5px;color:#8b9bb0;margin:0 0 14px">${lowGap}</p>
          <div class="chart-wrap">
            <h4>档案价格曲线（${(d.history || []).length} 个点）</h4>
            <canvas id="chart"></canvas>
          </div>
          <div class="detail-actions">
            <a class="btn primary" href="https://store.steampowered.com/app/${it.appid}/" target="_blank" rel="noopener">在 Steam 打开</a>
            <button class="btn" id="detail-star">${watch[it.appid] ? '★ 已关注' : '☆ 关注'}</button>
            <button class="btn" id="detail-copy">复制链接</button>
          </div>
        </div>`;
      drawChart($('#chart'), d.history || [], sym);
      $('#detail-star').onclick = () => {
        toggleStar(it);
        $('#detail-star').textContent = watch[it.appid] ? '★ 已关注' : '☆ 关注';
      };
      $('#detail-copy').onclick = async () => {
        const url = `https://store.steampowered.com/app/${it.appid}/`;
        try {
          await navigator.clipboard.writeText(url);
          toast('链接已复制');
        } catch {
          toast(url);
        }
      };
    } catch (e) {
      body.innerHTML = `<div style="padding:40px;text-align:center">读取失败：${esc(e.message)}</div>`;
    }
  }

  function closeDetail() {
    if (window.szCloseScreen && window.szCloseScreen('radarGame')) return;
    hideRadarDetail();
  }
  window.szCloseDetail = closeDetail;

  function toggleStar(it) {
    if (watch[it.appid]) delete watch[it.appid];
    else watch[it.appid] = { ...it, starAt: Date.now() };
    writeWatch(watch);
    $('#c-watch').textContent = Object.keys(watch).length;
    $$(`[data-star="${it.appid}"]`).forEach((b) => b.classList.toggle('on', !!watch[it.appid]));
    toast(watch[it.appid] ? '已加入关注' : '已取消关注');
  }

  // ---------- 刷新 ----------
  async function startRefresh() {
    const btn = $('#btn-refresh');
    if (btn.disabled) return;
    btn.disabled = true;
    btn.innerHTML = '<span class="dot"></span>刷新中';
    try {
      await api('/api/refresh', { method: 'POST' });
      pollRefresh();
    } catch (e) {
      toast('刷新失败：' + e.message);
      resetRefreshBtn();
    }
  }

  function resetRefreshBtn() {
    const btn = $('#btn-refresh');
    btn.disabled = false;
    btn.innerHTML = '<span class="dot"></span>刷新';
  }

  function pollRefresh() {
    clearInterval(S.pollTimer);
    const bar = $('#progress-bar');
    bar.classList.add('active');
    S.pollTimer = setInterval(async () => {
      try {
        const st = await api('/api/refresh');
        if (st.total) bar.style.width = Math.min(96, (st.done / st.total) * 100) + '%';
        if (!st.running) {
          clearInterval(S.pollTimer);
          bar.style.width = '100%';
          setTimeout(() => {
            bar.classList.remove('active');
            bar.style.width = '0';
          }, 500);
          resetRefreshBtn();
          if (st.error) toast('刷新出错：' + st.error);
          else toast('刷新完成');
          await Promise.all([loadState(), load(true)]);
        }
      } catch {}
    }, 1500);
  }

  async function loadState() {
    try {
      const st = await api('/api/state');
      renderState(st);
      if (st.refresh && st.refresh.running) {
        $('#progress-bar').classList.add('active');
        if (st.refresh.total) $('#progress-bar').style.width = Math.min(96, (st.refresh.done / st.refresh.total) * 100) + '%';
        pollRefresh();
      }
      return st;
    } catch (e) {
      $('#subtitle').textContent = '服务没连上，确认本地服务在跑';
      return null;
    }
  }

  // ---------- 我的页（设置 / 数据更新 / 存储占用 / 致谢） ----------
  const LS_WIFI = 'steam-lows.wifiOnly';
  const LS_SAVER = 'steam-lows.dataSaver';

  // 测试致谢名单：以后加人直接往这个数组里加昵称（按展示顺序）
  const THANKS_NAMES = ['林虎三', '黑塔Sana转圈圈', '超级无敌究极厉害纯洁无瑕正人君子之人——小亮之丛亮喵'];
  function renderThanks() {
    const ul = $('#thanks-list');
    if (!ul) return;
    ul.innerHTML = THANKS_NAMES.map((n) => `<li>${esc(n)}</li>`).join('');
  }

  function fmtWhen(ts) {
    if (!ts) return '–';
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function renderFreshness(updatedAt) {
    const stale = !updatedAt || Date.now() - updatedAt > 12 * 3600 * 1000;
    const text = updatedAt ? `数据更新于 ${fmtWhen(updatedAt)}（${timeAgo(updatedAt)}）` : '数据更新时间未知';
    const a = $('#data-freshness');
    if (a) {
      a.textContent = text;
      a.className = stale ? 'hint warn' : '';
    }
    const b = $('#me-data-status');
    if (b) {
      b.textContent = text + (stale ? ' —— 超过 12 小时没更新了' : '');
      b.className = 'hint' + (stale ? ' warn' : '');
    }
  }

  function fmtStorage(n) {
    n = Number(n) || 0;
    if (n <= 0) return '0 KB';
    if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MB';
    return Math.round(n / 1024) + ' KB';
  }

  function localStorageUsage() {
    let total = 0;
    const d = { detail: 0, report: 0, other: 0 };
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        const v = localStorage.getItem(k) || '';
        const n = (k.length + v.length) * 2;
        total += n;
        if (k.indexOf('steam-lows.titleZh:') === 0 || k.indexOf('steam-lows.descZh:') === 0 ||
            k.indexOf('steam-lows.tagzh') === 0 || k.indexOf('steam-lows.steam:') === 0 ||
            k.indexOf('steam-lows.steamdesc:') === 0 || k.indexOf('steam-lows.vn:') === 0 ||
            k.indexOf('steam-lows.brand:') === 0 || k.indexOf('steam-lows.producerId:') === 0) d.detail += n;
        else if (k.indexOf('steam-lows.weekly:') === 0 || k.indexOf('steam-lows.collab:') === 0) d.report += n;
        else d.other += n;
      }
    } catch (e) {}
    return { total, d };
  }

  async function loadMeStorage() {
    const box = $('#me-storage');
    if (!box) return;
    const u = localStorageUsage();
    let line = `本地记录约 ${fmtStorage(u.total)}（翻译/详情缓存 ${fmtStorage(u.d.detail)}，报告缓存 ${fmtStorage(u.d.report)}，其它 ${fmtStorage(u.d.other)}）`;
    try {
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (est && est.usage != null) line += ` · 应用缓存约 ${fmtStorage(est.usage)}`;
      }
    } catch (e) {}
    box.textContent = line;
  }

  function clearAppCache() {
    const prefixes = [
      'steam-lows.titleZh:', 'steam-lows.descZh:', 'steam-lows.tagzh', 'steam-lows.steam:',
      'steam-lows.steamdesc:', 'steam-lows.vn:', 'steam-lows.brand:', 'steam-lows.producerId:',
      'steam-lows.weekly:', 'steam-lows.collab:',
    ];
    let n = 0;
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        if (prefixes.some((p) => k.indexOf(p) === 0)) keys.push(k);
      }
      keys.forEach((k) => { localStorage.removeItem(k); n++; });
    } catch (e) {}
    try {
      if ('caches' in window) caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).catch(() => {});
    } catch (e) {}
    toast(`已清理 ${n} 项缓存`);
    loadMeStorage();
  }

  function clearDlRecords() {
    try {
      localStorage.removeItem('steam-lows.dlLog');
      localStorage.removeItem('steam-lows.dlPending');
    } catch (e) {}
    toast('已清空本地下载记录（下载的文件没删）');
    loadMeStorage();
  }

  async function loadMe() {
    renderThanks();
    try {
      const w = $('#me-wifi-only');
      if (w) w.checked = localStorage.getItem(LS_WIFI) === '1';
      const s = $('#me-data-saver');
      if (s) s.checked = localStorage.getItem(LS_SAVER) === '1';
    } catch (e) {}
    renderFreshness(S.state && S.state.updatedAt);
    loadMeStorage();
    if (window.szPlaysRender) {
      try { window.szPlaysRender(); } catch (e) {}
    }
    if (window.szAccRefresh) {
      try { window.szAccRefresh(); } catch (e) {}
    }
    if (window.szNotifyRefresh) {
      try { window.szNotifyRefresh(); } catch (e) {}
    }
    try {
      const c = await api('/api/config');
      const keyEl = $('#itad-key');
      if (keyEl) {
        keyEl.value = '';
        keyEl.placeholder = c.itadKey ? '已保存（***），重新粘贴可覆盖' : '粘贴 key（留空 = 只用本地档案）';
      }
      const cty = $('#itad-country');
      if (cty) cty.value = (c.itadCountry || c.cc || 'cn').toLowerCase();
      const st = $('#settings-status');
      if (st) st.textContent = c.itad && c.itad.hasKey
        ? `已启用 ITAD · 地区 ${(c.itad.country || '').toUpperCase()} · 已拿到 ${c.itad.gamesWithLow || 0} 款游戏的权威史低`
        : '还没启用 ITAD。填 key 保存后，打开游戏详情或在下面点「补一轮史低」即可生效。';
    } catch (e) {
      const st = $('#settings-status');
      if (st) st.textContent = '读取设置失败：' + e.message;
    }
  }
  window.szMeShow = loadMe;

  async function saveSettings() {
    const key = $('#itad-key').value.trim();
    const country = $('#itad-country').value;
    const body = { itadCountry: country };
    if (key) body.itadKey = key;
    try {
      await api('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      toast('已保存');
      await loadState();
      const c = await api('/api/config');
      if (c.itad && c.itad.hasKey) {
        $('#settings-status').textContent = '已启用。正在后台补这一页的史低…（也可以点下面的按钮补一批）';
        api('/api/enrich', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"limit":12}' })
          .then(() => load(true))
          .catch(() => {});
      } else {
        $('#settings-status').textContent = '还没填 key。';
      }
    } catch (e) {
      toast('保存失败：' + e.message);
    }
  }

  async function enrichBatch() {
    const btn = $('#settings-enrich');
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '补全中…（每款约 0.7 秒）';
    try {
      const r = await api('/api/enrich', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"limit":60}' });
      if (r.reason === 'no-key') toast('先填 ITAD key');
      else toast(`补完 ${r.checked} 款，找到史低 ${r.found} 款`);
      await loadState();
      await load(true);
      $('#settings-status').textContent = r.reason
        ? '还没启用 ITAD。'
        : `已补 ${r.checked} 款，其中 ${r.found} 款有 ITAD 史低。列表已按新数据重排。`;
    } catch (e) {
      toast('补全失败：' + e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  }

  // ---------- 事件 ----------
  // 「日本作品」筛选只在 Galgame 页签出现
  function syncGalChips() {
    const chip = $('#jp-chip');
    if (!chip) return;
    chip.hidden = S.tab !== 'gal';
    if (S.tab !== 'gal' && S.jpOnly) {
      S.jpOnly = false;
      chip.classList.remove('active');
    } else {
      chip.classList.toggle('active', !!S.jpOnly);
    }
  }

  function bind() {
    $('#tabs').addEventListener('click', (e) => {
      const t = e.target.closest('.tab');
      if (!t) return;
      $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
      S.tab = t.dataset.tab;
      syncGalChips();
      try {
        window.dispatchEvent(new CustomEvent('app:tab', { detail: S.tab }));
      } catch (err) {}
      if (S.tab === 'translate') return;
      if (S.tab === 'watch') {
        renderWatch();
        return;
      }
      $('#grid').innerHTML = skeleton(8);
      load(true);
    });

    let qTimer = null;
    $('#search').addEventListener('input', (e) => {      clearTimeout(qTimer);
      const v = e.target.value;
      qTimer = setTimeout(() => {
        S.q = v;
        if (S.tab === 'watch') {
          $$('.tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === 'all'));
          S.tab = 'all';
        }
        load(true);
      }, 300);
    });

    $('#sort').addEventListener('change', (e) => {
      S.sort = e.target.value;
      load(true);
    });

    for (const id of ['#discount-chips', '#price-chips']) {
      $(id).addEventListener('click', (e) => {
        const c = e.target.closest('.chip');
        if (!c) return;
        $$('.chip', $(id)).forEach((x) => x.classList.toggle('active', x === c));
        const key = $(id).dataset.key;
        S[key] = Number(c.dataset.v);
        load(true);
      });
    }

    // 日本作品筛选（只在 Galgame 页签可用）
    const jpChip = $('#jp-chip');
    if (jpChip) {
      jpChip.addEventListener('click', () => {
        S.jpOnly = !S.jpOnly;
        jpChip.classList.toggle('active', S.jpOnly);
        load(true);
      });
    }

    $('#grid').addEventListener('click', (e) => {
      const galBtn = e.target.closest('[data-galname]');
      if (galBtn) {
        e.stopPropagation();
        const nm = galBtn.getAttribute('data-galname') || '';
        if (nm && window.szGotoGalgame) window.szGotoGalgame(nm);
        return;
      }
      const star = e.target.closest('[data-star]');
      if (star) {
        e.stopPropagation();
        const appid = Number(star.dataset.star);
        const it = S.items.find((x) => x.appid === appid) || watch[appid];
        if (it) toggleStar(it);
        return;
      }
      const card = e.target.closest('.card');
      if (card) openDetail(card.dataset.appid);
    });

    $('#grid').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const card = e.target.closest('.card');
      if (card) openDetail(card.dataset.appid);
    });

    $('#modal').addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) closeDetail();
    });
    $('#settings-save').addEventListener('click', saveSettings);
    $('#settings-enrich').addEventListener('click', enrichBatch);
    const wifiCb = $('#me-wifi-only');
    if (wifiCb) {
      wifiCb.addEventListener('change', () => {
        try {
          if (wifiCb.checked) localStorage.setItem(LS_WIFI, '1');
          else localStorage.removeItem(LS_WIFI);
        } catch (e) {}
        toast('已保存，下次启动生效');
      });
    }
    const saverCb = $('#me-data-saver');
    if (saverCb) {
      saverCb.addEventListener('change', () => {
        try {
          if (saverCb.checked) localStorage.setItem(LS_SAVER, '1');
          else localStorage.removeItem(LS_SAVER);
        } catch (e) {}
        toast('已保存，下次启动生效');
      });
    }
    const clearCacheBtn = $('#me-clear-cache');
    if (clearCacheBtn) clearCacheBtn.addEventListener('click', clearAppCache);
    const clearDlBtn = $('#me-clear-dl');
    if (clearDlBtn) clearDlBtn.addEventListener('click', clearDlRecords);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!$('#modal').hidden) closeDetail();
      }
    });

    $('#btn-refresh').addEventListener('click', startRefresh);
    $('#btn-export').addEventListener('click', () => {
      location.href = '/api/export.csv';
    });
    $('#btn-more').addEventListener('click', () => {
      S.page++;
      load(false);
    });

    // 无限滚动
    const io = new IntersectionObserver(
      (ents) => {
        if (ents[0].isIntersecting && !S.finished && !S.loading && S.tab !== 'watch') {
          S.page++;
          load(false);
        }
      },
      { rootMargin: '600px' }
    );
    io.observe($('#sentinel'));

    // 回到前台时顺手更新一下头部时间
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) loadState();
    });
  }

  // ---------- 启动 ----------
  async function boot() {
    bind();
    syncGalChips();
    // 首屏用的是「史低雷达」快数据，全量数据到位后把头部数字修正一下
    window.addEventListener('full-ready', () => {
      loadState().catch(() => {});
      // 全量数据到位后把当前列表也重拉一遍，避免首屏快数据/全量数据衔接时计数和列表对不上
      if (S.tab !== 'watch' && S.tab !== 'translate' && S.tab !== 'events') {
        if (S.loading) S.reloadQueued = true;
        else load(true);
      }
    });
    // 调试信息（也方便用户反馈问题）：视口宽度 / 像素比 / 版本
    const dbg = document.getElementById('vp');
    if (dbg) dbg.textContent = `${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio}x`;

    const st = await loadState();
    if (!st) {
      $('#grid').innerHTML = '';
      const em = $('#empty');
      if (em) {
        em.hidden = false;
        em.innerHTML = '<h3>数据没加载出来</h3><p>检查网络后点下面重试。</p>' +
          '<p><button class="btn primary" type="button" id="boot-retry">重新加载</button></p>';
        const rb = document.getElementById('boot-retry');
        if (rb) rb.addEventListener('click', () => location.reload());
      }
      const sn = $('#notice');
      if (sn) sn.hidden = true;
      return;
    }
    if (st && !st.updatedAt) {
      $('#grid').innerHTML = skeleton(12);
      $('#notice').hidden = false;
      $('#notice').className = 'notice';
      $('#notice').innerHTML = '<b>还没有价格档案。</b>点右上角「刷新」抓取一轮 Steam 特惠（全量约 3–6 分钟）。';
      return;
    }
    await load(true);

    // 支持直接分享 / 打开某个游戏：http://localhost:8787/#1091500
    const m = location.hash.match(/^#(\d+)$/);
    if (m) openDetail(m[1]);

    // APK 壳里（https://localhost）不注册 SW：资源本来就在本地，缓存只会让升级后还是旧代码
    const IN_APP = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.protocol === 'https:';
    if ('serviceWorker' in navigator && location.protocol !== 'file:' && !IN_APP) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }

  window.addEventListener('error', (e) => {
    const n = document.getElementById('notice');
    if (n) {
      n.hidden = false;
      n.className = 'notice warn';
      n.textContent = '页面脚本出错：' + (e.message || e.error);
    }
  });

  boot();
})();
