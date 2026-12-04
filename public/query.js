/*
 * 史低雷达的查询核心（去重 / 筛选 / 搜索 / 排序）
 *
 * 为什么单独一个文件：线上是纯静态站（api-shim.js 在浏览器里算），
 * 本地是 node 后端（lib/engine.mjs 里算），两边必须一模一样，
 * 否则「本地能搜到、线上搜不到」。所以逻辑只写这一份：
 *   - 浏览器：挂在 window.SZQuery
 *   - node：CommonJS 导出
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SZQuery = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var RANK = { newLow: 0, tieLow: 1, nearLow: 2, first: 3, normal: 4 };
  var WEEK = 7 * 86400000;

  // 标点/空白：搜索时一律去掉，避免「艾尔登 法环」「Half-Life」这种差异
  var PUNCT = /[\s\u00a0\-_.,:;!?'"`~@#$%^&*()+=\[\]{}<>\/\\|、。，：；！？“”‘’（）【】《》…·—～&]/g;

  /** 归一化：全角转半角（数字/字母）→ 小写 → 去商标符号 → 去标点空白 */
  function norm(s) {
    var t = String(s == null ? '' : s);
    // 全角 ASCII（！～）与全角空格
    t = t.replace(/[\uff01-\uff5e]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xfee0);
    }).replace(/\u3000/g, ' ');
    t = t.toLowerCase().replace(/[®™©]/g, '');
    // 罗马数字/常见版本次缀不影响搜索
    t = t.replace(/(standard edition|deluxe edition|complete edition|goty edition|definitive edition)/g, '');
    return t.replace(PUNCT, '');
  }

  /** 两字切片，用于模糊比对 */
  function bigrams(s) {
    if (s.length < 2) return s ? [s] : [];
    var out = [];
    for (var i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
    return out;
  }

  /** Dice 系数：0 完全不沾边，1 完全一样 */
  function dice(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    var A = bigrams(a), B = bigrams(b);
    if (!A.length || !B.length) return 0;
    var bag = Object.create(null), i;
    for (i = 0; i < B.length; i++) bag[B[i]] = (bag[B[i]] || 0) + 1;
    var hit = 0;
    for (i = 0; i < A.length; i++) {
      if (bag[A[i]]) { bag[A[i]]--; hit++; }
    }
    return (2 * hit) / (A.length + B.length);
  }

  /**
   * 同名去重：Steam 上不少「同一款游戏挂了几个 AppID」（同一张改造券 ×6、坤坤轮盘 ×3、
   * 同一个素材包换个 ID 再上架），列表里挨着出现就是一堆看着一样的卡片。
   * 归一化名字相同就合并成一张，保留最便宜的那条，并记下合并了几条（dupes）。
   */
  function dedupe(items) {
    var groups = Object.create(null);
    var out = [];
    for (var i = 0; i < items.length; i++) {
      // 克隆一份再用：dupes/_score 这些字段不能写回缓存里的原始数据，
      // 否则同一个对象被反复去重，dupes 会越叠越多（线上每次请求都加一次）
      var it = Object.assign({}, items[i]);
      var key = norm(it.name);
      if (!key) key = 'appid:' + it.appid;
      var prev = groups[key];
      if (!prev) {
        groups[key] = it;
        out.push(it);
        continue;
      }
      prev.dupes = (prev.dupes || 0) + 1;
      // 便宜的优先留（同一名字下），其次折扣更狠的
      var better = (it.finalPrice || 0) < (prev.finalPrice || 0) ||
        ((it.finalPrice || 0) === (prev.finalPrice || 0) && (it.discount || 0) > (prev.discount || 0));
      if (better) {
        var idx = out.indexOf(prev);
        if (idx >= 0) out[idx] = it;
        it.dupes = prev.dupes;
        groups[key] = it;
      }
    }
    return out;
  }

  /** 有降价信号的（真正处在史低 / 平史低）—— 默认只看这些 */
  function filterDeals(items) {
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var s = items[i].status;
      if (s === 'newLow' || s === 'tieLow') out.push(items[i]);
    }
    return out;
  }

  /** 页签筛选 */
  function tabFilter(items, tab) {
    if (!tab || tab === 'all' || tab === 'deals' || tab === 'watch') return items.slice();
    var now = Date.now();
    return items.filter(function (it) {
      if (tab === 'low') return it.atLow === true;
      if (tab === 'new') return it.status === 'newLow';
      if (tab === 'week') return it.status === 'newLow' && (it.lowAt || 0) >= now - WEEK;
      if (tab === 'tie') return it.status === 'tieLow';
      if (tab === 'near') return it.status === 'nearLow';
      if (tab === 'popular') return (it.reviewCount || 0) >= 1000;
      if (tab === 'cheap') return it.finalPrice > 0 && it.finalPrice <= 1000;
      if (tab === 'free') return it.discount >= 100 || (it.finalPrice === 0 && it.discount >= 99);
      return true;
    });
  }

  /**
   * 中文别名表：Steam 中国区的名字是「有汉化才有中文名」，不少名作只有英文名，
   * 中文搜「艾尔登法环」就搜不到 ELDEN RING。这里给常搜的那批补上别名。
   * key 是中文（可写多个写法，用 | 分隔），value 是英文关键字。
   */
  var ALIAS = {
    '艾尔登法环': 'elden ring',
    '黑神话': 'black myth',
    '空洞骑士': 'hollow knight',
    '星露谷物语|星露谷': 'stardew valley',
    '泰拉瑞亚': 'terraria',
    '我的世界': 'minecraft',
    '赛博朋克': 'cyberpunk',
    '巫师3|巫师三': 'witcher',
    '只狼': 'sekiro',
    '荒野大镖客|大表哥': 'red dead',
    '侠盗猎车手|给他爱': 'grand theft auto',
    '反恐精英|cs2': 'counter-strike',
    '双人成行': 'it takes two',
    '博德之门': 'baldur',
    '女神异闻录': 'persona',
    '最终幻想': 'final fantasy',
    '生化危机': 'resident evil',
    '尼尔机械纪元|尼尔': 'nier',
    '死亡搁浅': 'death stranding',
    '极乐迪斯科': 'disco elysium',
    '求生之路': 'left 4 dead',
    '饥荒': 'don\u2019t starve',
    '缺氧': 'oxygen not included',
    '城市天际线|天际线': 'cities skylines',
    '环世界': 'rimworld',
    '土豆兄弟': 'brotato',
    '吸血鬼幸存者': 'vampire survivors',
    '哈迪斯': 'hades',
    '戴森球计划': 'dyson sphere',
    '死亡细胞': 'dead cells',
    '潜水员戴夫': 'dave the diver',
    '幻兽帕鲁|帕鲁': 'palworld',
    '地心护核者|地心': 'core keeper',
    '森林之子': 'sons of the forest',
    '方舟生存进化|方舟': 'ark survival',
    '彩虹六号': 'rainbow six',
    '生化奇兵': 'bioshock',
    '上古卷轴': 'elder scrolls',
    '辐射4|辐射': 'fallout',
    '极品飞车': 'need for speed',
    '全面战争': 'total war',
    '如龙': 'yakuza',
    '仁王': 'nioh',
    '无主之地': 'borderlands',
    '使命召唤': 'call of duty',
    '战地': 'battlefield',
    '暗黑破坏神': 'diablo',
    '星际争霸': 'starcraft',
    '魔兽争霸': 'warcraft',
    '幽灵行者': 'ghostrunner',
    '动物井': 'animal well',
    '寂静岭': 'silent hill',
    '拳皇': 'king of fighters',
    '街头霸王': 'street fighter',
    '真三国无双': 'dynasty warriors',
    '三国志': 'three kingdoms',
    '太吾绘卷': 'the scroll of taiwu',
    '鬼谷八荒': 'tale of immortal',
    '暖雪': 'warm snow',
    '中国式家长': 'chinese parents',
  };

  /** 把中文查询扩展成可能对应的英文关键字 */
  function aliasTerms(q) {
    var out = [];
    if (!q) return out;
    for (var k in ALIAS) {
      if (!Object.prototype.hasOwnProperty.call(ALIAS, k)) continue;
      var keys = k.split('|');
      for (var i = 0; i < keys.length; i++) {
        var kk = norm(keys[i]);
        if (kk && (q.indexOf(kk) >= 0 || kk.indexOf(q) >= 0)) {
          var v = norm(ALIAS[k]);
          if (v) out.push(v);
          break;
        }
      }
    }
    return out;
  }

  /**
   * 搜索：中文、英文、AppID 都认。
   * 1) 先按「每个词都出现在名字/AppID 里」精确收（中文天然支持子串）
   * 2) 中文查不到时，用别名表换成英文再试一次
   * 3) 再不中，用 Dice 相似度兜底（少打一个字母、顺序颠倒都能捞回来）
   */
  function search(items, rawQuery) {
    var q = norm(rawQuery);
    if (!q) return items.slice();
    var digits = /^\d+$/.test(String(rawQuery).trim());
    var words = String(rawQuery).trim().toLowerCase().split(/\s+/).filter(Boolean);
    var alts = aliasTerms(q);
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (digits && String(it.appid).indexOf(String(rawQuery).trim()) === 0) {
        it._score = 2;
        out.push(it);
        continue;
      }
      var hay = norm(it.name) + ' ' + it.appid;
      var all = true;
      for (var w = 0; w < words.length; w++) {
        if (hay.indexOf(norm(words[w])) < 0) { all = false; break; }
      }
      if (all) {
        it._score = 1.5;
        out.push(it);
        continue;
      }
      // 别名：中文 → 英文
      var hitAlias = false;
      for (var a = 0; a < alts.length; a++) {
        if (hay.indexOf(alts[a]) >= 0) { it._score = 1.3; out.push(it); hitAlias = true; break; }
      }
      if (hitAlias) continue;
      var d = dice(q, norm(it.name));
      // 短查询容易糊到一堆不相关的游戏（"halflif" 会捞到 "Fuji Flip"），阈值收紧一点
      var need = q.length <= 4 ? 0.62 : q.length <= 8 ? 0.5 : 0.42;
      if (d >= need) {
        it._score = d;
        out.push(it);
      }
    }
    return out;
  }

  var QUALITY = function (it) {
    if ((it.originalPrice || 0) > 60000) return 4;
    var n = it.reviewCount || 0;
    return n >= 500 ? 0 : n >= 100 ? 1 : n >= 20 ? 2 : 3;
  };

  function score(it) {
    return (it.discount || 0) * (0.45 + 0.55 * ((it.reviewPercent || 60) / 100));
  }

  /** 排序（原地改数组副本） */
  function sortList(list, sort, tab) {
    var arr = list.slice();
    if (tab === 'popular') {
      arr.sort(function (a, b) {
        return (b.atLow ? 1 : 0) - (a.atLow ? 1 : 0) || b.discount - a.discount || (b.reviewCount || 0) - (a.reviewCount || 0);
      });
    } else if (tab === 'cheap' || tab === 'free') {
      if (sort === 'price') arr.sort(function (a, b) { return a.finalPrice - b.finalPrice || b.discount - a.discount; });
      else arr.sort(function (a, b) { return QUALITY(a) - QUALITY(b) || a.finalPrice - b.finalPrice || b.discount - a.discount; });
    } else if (sort === 'search') {
      arr.sort(function (a, b) { return (b._score || 0) - (a._score || 0) || (RANK[a.status] || 9) - (RANK[b.status] || 9); });
    } else if (sort === 'discount') arr.sort(function (a, b) { return b.discount - a.discount || a.finalPrice - b.finalPrice; });
    else if (sort === 'price') arr.sort(function (a, b) { return a.finalPrice - b.finalPrice; });
    else if (sort === 'newest') arr.sort(function (a, b) { return (b.lowAt || 0) - (a.lowAt || 0); });
    else if (sort === 'review') arr.sort(function (a, b) { return (b.reviewPercent || 0) - (a.reviewPercent || 0); });
    else if (sort === 'name') arr.sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'zh-CN'); });
    else {
      arr.sort(function (a, b) {
        return (RANK[a.status] || 9) - (RANK[b.status] || 9) || QUALITY(a) - QUALITY(b) ||
          score(b) - score(a) || (b.reviewCount || 0) - (a.reviewCount || 0);
      });
    }
    return arr;
  }

  /**
   * 一站式：去重 → 页签 → 搜索 → 价格条件 → 排序 → 分页
   * params: { items, tab, q, sort, minDiscount, maxPrice, onlyWithLow, page, pageSize }
   */
  function query(params) {
    var p = params || {};
    var tab = p.tab || 'deals';
    var items = dedupe(p.items || []);

    // 默认（deals）只保留真降价的：没降价的游戏不该占着雷达首页
    if (tab === 'deals') items = filterDeals(items);
    else items = tabFilter(items, tab);

    var q = String(p.q == null ? '' : p.q).trim();
    var searching = false;
    if (q) {
      items = search(items, q);
      searching = true;
    }

    if (Number(p.minDiscount) > 0) items = items.filter(function (it) { return it.discount >= Number(p.minDiscount); });
    if (Number(p.maxPrice) > 0) items = items.filter(function (it) { return it.finalPrice <= Number(p.maxPrice) * 100; });
    if (p.onlyWithLow) items = items.filter(function (it) { return it.status !== 'first'; });

    // 搜索时默认按相似度排（除非用户自己选了别的）
    var sort = p.sort || 'smart';
    if (searching && (!p.sort || p.sort === 'smart')) sort = 'search';
    var sorted = sortList(items, sort, tab);

    var pageSize = Math.min(120, Math.max(12, Number(p.pageSize) || 48));
    var page = Math.max(1, Number(p.page) || 1);
    return {
      items: sorted.slice((page - 1) * pageSize, page * pageSize),
      total: sorted.length,
      page: page,
      pageSize: pageSize,
    };
  }

  /** 给首页统计用的计数（去重后的口径，和列表一致） */
  function counts(items) {
    var list = dedupe(items);
    var c = { all: list.length, deals: 0, newLow: 0, tieLow: 0, nearLow: 0, first: 0, atLow: 0, weekNew: 0, popular: 0, cheap: 0, free: 0 };
    var now = Date.now();
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (it.status === 'newLow' || it.status === 'tieLow') c.deals++;
      if (c[it.status] != null) c[it.status]++;
      if (it.atLow) c.atLow++;
      if (it.status === 'newLow' && (it.lowAt || 0) >= now - WEEK) c.weekNew++;
      if ((it.reviewCount || 0) >= 1000) c.popular++;
      if (it.finalPrice > 0 && it.finalPrice <= 1000) c.cheap++;
      if (it.discount >= 100) c.free++;
    }
    return c;
  }

  return {
    norm: norm, dice: dice, dedupe: dedupe, filterDeals: filterDeals,
    tabFilter: tabFilter, search: search, sortList: sortList, query: query, counts: counts,
    RANK: RANK,
  };
});
