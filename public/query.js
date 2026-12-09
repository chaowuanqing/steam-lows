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

  /**
   * 明显不是「游戏本体」的那一类：原声集 / 美术集 / 皮肤服装包 / DLC / 季票…
   * 雷达首页不该被这些淹掉（Train Sim World 一个系列能刷出 100 多张卡）。
   * 想找这些的人去「全部特惠」。
   */
  var NOISE = /(soundtrack|sound track|original score|original sound|\bost\b|artbook|art book|art pack|digital art|art collection|material book|fan ?book|setting(s)? book|visual book|add-?on|season pass|expansion pass|\bdlc\b|supporter pack|costume|outfit pack|livery|skin pack|starter pack|booster pack|character pack|weapon pack|route add|美术集|画集|设定集|原画集|资料集|原声带|\bdemo\b|playtest)/i;

  function isNoise(it) {
    return NOISE.test(String((it && it.name) || ''));
  }

  function dropNoise(items) {
    var out = [];
    for (var i = 0; i < items.length; i++) if (!isNoise(items[i])) out.push(items[i]);
    return out;
  }

  /** 系列前缀：'Train Sim World® 7: xxx Add-On' → 'train sim world 7' */
  function seriesKey(name) {
    var s = String(name || '');
    var i = s.search(/[:：]| - | – /);
    var p = (i > 0 ? s.slice(0, i) : s).replace(/[®™]/g, '').trim();
    return p.length >= 6 ? p.toLowerCase() : '';
  }

  /**
   * 同一系列刷屏的折叠：一组里只留最划算的一张，标「系列 N 个」。
   * 只折叠 3 条以上的组，免得把「本体 + 一个 DLC」也吃掉。
   */
  function collapseSeries(items, minCount) {
    var need = minCount || 3;
    var groups = Object.create(null);
    var order = [];
    var solo = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var k = seriesKey(it.name);
      if (!k) { solo.push(it); continue; }
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(it);
    }
    var out = solo.slice();
    for (var g = 0; g < order.length; g++) {
      var list = groups[order[g]];
      if (list.length < need) {
        for (var j = 0; j < list.length; j++) out.push(list[j]);
        continue;
      }
      var best = list[0];
      for (var m = 1; m < list.length; m++) {
        var a = list[m];
        var better = (RANK[a.status] || 9) < (RANK[best.status] || 9) ||
          ((RANK[a.status] || 9) === (RANK[best.status] || 9) &&
            ((a.discount || 0) > (best.discount || 0) ||
              ((a.discount || 0) === (best.discount || 0) && (a.finalPrice || 0) < (best.finalPrice || 0))));
        if (better) best = a;
      }
      best.seriesCount = list.length;
      out.push(best);
    }
    return out;
  }

  /** 页签筛选 */
  function tabFilter(items, tab) {
    if (!tab || tab === 'all' || tab === 'deals' || tab === 'gal' || tab === 'watch') return items.slice();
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
    // ---- galgame / 视觉小说 ----
    '千恋万花': 'senren banka',
    '魔女的夜宴': 'sanoba witch',
    '苍之彼方的四重奏|苍彼': 'aokana',
    '缘之空|悠之空': 'yosuga',
    '白色相簿': 'white album',
    '秋之回忆': 'memories off',
    '命运石之门|石头门': 'steins gate',
    '月姬': 'tsukihime',
    '命运之夜|fate': 'fate stay night',
    '团子大家族|clannad': 'clannad',
    '雪之少女|kanon': 'kanon',
    '青空|air': 'air',
    'little busters|リトルバスターズ': 'little busters',
    'rewrite|改写': 'rewrite',
    '灰色的果实|灰色的迷宫|灰色的乐园': 'grisaia',
    '传颂之物': 'utawarerumono',
    '夏日口袋|summer pockets': 'summer pockets',
    '樱之诗': 'sakura no uta',
    '巧克力与香子兰|艹猫': 'nekopara',
    '星之梦|planetarian': 'planetarian',
    '纸上的魔法使': 'kamigakari',
    '景之海': 'apeiria',
    '9-nine': '9-nine',
    '梦色转校生|梦境转校生': 'yumeutsutsu',
    '灰姑娘': 'cinderella',
    '与你相恋的恋爱': 'koikari',
    '恋爱绮谭': 'love paradox',
    '三色绘恋': 'tricolour lovestory',
    '高考恋爱一百天': 'gaokao love',
    '不恋爱就出不去的房间': 'no exit',
    '美少女万华镜': 'majokoi',
    '恋姬': 'koihime',
    '海猫鸣泣之时|海猫': 'umineko',
    '寒蝉鸣泣之时|寒蝉': 'higurashi',
    '妄想学生会': 'seitokai',
    'ef': 'ef a fairy tale',
    'eden': 'eden they were only two',
    '夜明前的琉璃色': 'yoakena',
    '初雪樱': 'hatsuyuki sakura',
    '时钟机关的ley-line': 'ley-line',
    '魔法使之夜|魔夜': 'witch on the holy night',
    '月影魅像': 'tsukikage',
    '春开，意遥遥|阿特拉克': 'harumade',
    '晴霁之后定是菜花盛开的好天气': 'hare',
    'if 之诗': 'if',

    // ---- 常见 Steam 名作 ----
    '艾尔登法环': 'elden ring',
    '黑神话': 'black myth',
    '杀戮尖塔': 'slay the spire',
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
    '怪物猎人': 'monster hunter',
    '黑暗之魂|黑魂': 'dark souls',
    '古墓丽影': 'tomb raider',
    '刺客信条': 'assassins creed',
    '孤岛惊魂': 'far cry',
    '看门狗': 'watch dogs',
    '幽灵行动': 'ghost recon',
    '细胞分裂': 'splinter cell',
    '模拟人生': 'the sims',
    '模拟城市': 'simcity',
    '双点医院': 'two point hospital',
    '监狱建筑师': 'prison architect',
    '异星工厂': 'factorio',
    '无人深空': 'no mans sky',
    '放逐之城': 'banished',
    '我的战争': 'this war of mine',
    '群星': 'stellaris',
    '帝国时代': 'age of empires',
    '星际拓荒': 'outer wilds',
    '传送门': 'portal',
    '半条命|半衰期': 'half-life',
    '军团要塞': 'team fortress',
    '胡闹厨房': 'overcooked',
    '人类一败涂地': 'human fall flat',
    '糖豆人': 'fall guys',
    '恐鬼症': 'phasmophobia',
    '小小梦魇': 'little nightmares',
    '蔚蓝': 'celeste',
    '传说之下|undertale': 'undertale',
    '以撒的结合': 'binding of isaac',
    '挺进地牢': 'enter the gungeon',
    '怪物火车': 'monster train',
    '骰子地下城': 'dicey dungeons',
    '潜伏|sunless': 'sunless',
    '异度神剑': 'xenoblade',
    '牧场物语': 'story of seasons',
    '符文工厂': 'rune factory',
    '女神异闻录5|p5': 'persona 5',
    '真女神转生': 'shin megami',
    '勇者斗恶龙': 'dragon quest',
    '幻想水浒传': 'suikoden',
    '伊苏': 'ys',
    '轨迹|英雄传说': 'trails',
    '闪之轨迹': 'trails of cold steel',
    '空之轨迹': 'trails in the sky',
    '炼金工房|炼金术士': 'atelier',
    '尼尔自动人形|尼尔机械纪元': 'nier',
    '龙腾世纪': 'dragon age',
    '质量效应': 'mass effect',
    '戴森球': 'dyson sphere',
    '饥荒联机|饥荒联机版': 'don\u2019t starve together',
  };

  /** 把查询扩展成别名的等价写法（中→英、英→中都要，不然搜 senren 找不到「千恋＊万花」） */
  function aliasTerms(q) {
    var out = [];
    if (!q) return out;
    for (var k in ALIAS) {
      if (!Object.prototype.hasOwnProperty.call(ALIAS, k)) continue;
      var keys = k.split('|');
      var value = norm(ALIAS[k]);
      var hit = false;
      for (var i = 0; i < keys.length; i++) {
        var kk = norm(keys[i]);
        if (kk && (q.indexOf(kk) >= 0 || kk.indexOf(q) >= 0)) {
          if (value) out.push(value);
          hit = true;
          break;
        }
      }
      if (hit || !value) continue;
      // 反向：查英文名能找到中文名的条目（Steam 中国区的名字常常只有中文）
      if (value.indexOf(q) >= 0 && q.length >= 4) {
        for (var j = 0; j < keys.length; j++) {
          var ck = norm(keys[j]);
          if (ck) out.push(ck);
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
    // 「杀戮尖塔2」这种：别名只能换成 slay the spire，得再给带 2 的加权，否则老作压过续作
    var tailDigits = (String(rawQuery).trim().match(/(\d+)\s*$/) || [])[1] || '';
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
        if (hay.indexOf(alts[a]) >= 0) {
          it._score = tailDigits && hay.indexOf(tailDigits) >= 0 ? 1.42 : 1.3;
          out.push(it);
          hitAlias = true;
          break;
        }
      }
      if (hitAlias) continue;
      var d = dice(q, norm(it.name));
      // 模糊只是兜底（漏打字母、顺序颠倒），阈值必须够严：
      // 0.42 会把「LAMUNATION」糊成 ABLATION / Revelation / La-Mulana 一堆无关游戏，
      // 结果用户以为搜到了，其实是垃圾。
      var need = q.length <= 4 ? 0.72 : q.length <= 8 ? 0.66 : 0.72;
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
    if (tab === 'gal' && (!sort || sort === 'smart')) {
      // galgame 分区默认按知名度排；没打折的排在有特惠的后面
      arr.sort(function (a, b) {
        return (a.offSale ? 1 : 0) - (b.offSale ? 1 : 0) ||
          (b.reviewCount || 0) - (a.reviewCount || 0) ||
          b.discount - a.discount ||
          a.finalPrice - b.finalPrice;
      });
    } else if (tab === 'popular') {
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

    if (tab === 'gal') {
      // galgame 分区：Steam 的 Visual Novel 标签（抓取时打上 gal 标记）
      items = items.filter(function (it) { return !!it.gal; });
      items = dropNoise(items);
      items = collapseSeries(items, 4);
    } else if (tab === 'deals') {
      // 默认只保留真降价的：没降价的游戏不该占着雷达首页；
      // 再去掉 OST/DLC/皮肤这类杂项，最后把同系列刷屏的折起来
      items = dropNoise(filterDeals(items));
      items = collapseSeries(items, 3);
    } else {
      items = tabFilter(items, tab);
    }

    var q = String(p.q == null ? '' : p.q).trim();
    var searching = false;
    if (q) {
      items = search(items, q);
      searching = true;
    }

    if (Number(p.minDiscount) > 0) items = items.filter(function (it) { return it.discount >= Number(p.minDiscount); });
    if (Number(p.maxPrice) > 0) items = items.filter(function (it) { return it.finalPrice <= Number(p.maxPrice) * 100; });
    if (p.onlyWithLow) items = items.filter(function (it) { return it.status !== 'first'; });
    // 「日本作品」：只留支持日语的视觉小说（vn-jp 标记）
    if (p.jpOnly) items = items.filter(function (it) { return !!it.jp; });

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
    var c = { all: list.length, deals: 0, gal: 0, newLow: 0, tieLow: 0, nearLow: 0, first: 0, atLow: 0, weekNew: 0, popular: 0, cheap: 0, free: 0 };
    var now = Date.now();
    var dealList = [];
    var galList = [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (it.status === 'newLow' || it.status === 'tieLow') dealList.push(it);
      if (it.gal) galList.push(it);
      if (c[it.status] != null) c[it.status]++;
      if (it.atLow) c.atLow++;
      if (it.status === 'newLow' && (it.lowAt || 0) >= now - WEEK) c.weekNew++;
      if ((it.reviewCount || 0) >= 1000) c.popular++;
      if (it.finalPrice > 0 && it.finalPrice <= 1000) c.cheap++;
      if (it.discount >= 100) c.free++;
    }
    // 页签上的数字必须和点进去看到的一致：同样过一遍去噪和系列折叠
    c.deals = collapseSeries(dropNoise(dealList), 3).length;
    c.gal = collapseSeries(dropNoise(galList), 4).length;
    return c;
  }

  /**
   * 全库目录（19 万条）的搜索。
   * 不能像普通列表那样建 19 万个对象 —— 手机上内存扛不住、也慢。
   * 做法：只留字符串行 "appid|名字|价格"，一次性预归一化名字，之后在字符串上扫。
   *   精确命中 ~5ms，没命中再走模糊兜底（按长度粗筛后才算 Dice）
   */
  function prepareCatalog(lines) {
    var n = lines.length;
    var appids = new Int32Array(n);
    var norms = new Array(n);
    var names = new Array(n);
    var prices = new Array(n);
    for (var i = 0; i < n; i++) {
      var line = lines[i];
      var a = line.indexOf('|');
      var b = line.lastIndexOf('|');
      appids[i] = Number(line.slice(0, a)) || 0;
      names[i] = line.slice(a + 1, b);
      var p = line.slice(b + 1);
      prices[i] = p === '' ? null : Number(p);
      norms[i] = norm(names[i]);
    }
    return { lines: lines, appids: appids, norms: norms, names: names, prices: prices, n: n };
  }

  function searchCatalogIndex(prep, rawQuery, limit) {
    var q = norm(rawQuery);
    var out = [];
    if (!q || !prep || !prep.n) return out;
    var max = Math.max(1, Math.min(50, limit || 12));
    var words = String(rawQuery).trim().toLowerCase().split(/\s+/).filter(Boolean).map(norm);
    var i;
    // 1) 精确子串（中文/英文/数字都走这条）
    for (i = 0; i < prep.n; i++) {
      var hay = prep.norms[i];
      var all = true;
      for (var w = 0; w < words.length; w++) {
        if (hay.indexOf(words[w]) < 0) { all = false; break; }
      }
      if (all) {
        out.push({ idx: i, score: 1.5 });
        if (out.length >= 200) break; // 够多了，后面按顺序取
      }
    }
    // 2) 中文查询 → 英文别名（千恋万花 → senren，杀戮尖塔 → slay the spire）
    if (out.length < max) {
      var alts = aliasTerms(q);
      var tailDigits = (String(rawQuery).trim().match(/(\d+)\s*$/) || [])[1] || '';
      if (alts.length) {
        for (i = 0; i < prep.n; i++) {
          var hn = prep.norms[i];
          for (var m = 0; m < alts.length; m++) {
            if (hn.indexOf(alts[m]) >= 0) {
              // 续作（带结尾数字）优先
              out.push({ idx: i, score: tailDigits && hn.indexOf(tailDigits) >= 0 ? 1.42 : 1.3 });
              break;
            }
          }
          if (out.length >= 200) break;
        }
      }
    }
    // 3) 没凑够就模糊兜底（先按名字长度粗筛，省掉大部分 Dice）
    if (out.length < max) {
      var tol = Math.max(4, q.length * 0.8);
      for (i = 0; i < prep.n; i++) {
        var h = prep.norms[i];
        if (Math.abs(h.length - q.length) > tol) continue;
        var d = dice(q, h);
        if (d >= 0.5) out.push({ idx: i, score: d });
      }
    }
    out.sort(function (a, b) { return b.score - a.score || a.idx - b.idx; });
    var seen = Object.create(null);
    var res = [];
    for (i = 0; i < out.length && res.length < max; i++) {
      var id = prep.appids[out[i].idx];
      if (!id || seen[id]) continue;
      seen[id] = 1;
      res.push({
        appid: id,
        name: prep.names[out[i].idx],
        finalPrice: prep.prices[out[i].idx],
        discount: 0,
        catalog: 1,
        _score: out[i].score,
      });
    }
    return res;
  }

  return {
    norm: norm, dice: dice, dedupe: dedupe, filterDeals: filterDeals,
    dropNoise: dropNoise, isNoise: isNoise, collapseSeries: collapseSeries, seriesKey: seriesKey,
    tabFilter: tabFilter, search: search, sortList: sortList, query: query, counts: counts,
    prepareCatalog: prepareCatalog, searchCatalogIndex: searchCatalogIndex,
    RANK: RANK,
  };
});
