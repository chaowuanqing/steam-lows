/* Galgame 作品库：搜作品名 → 作品信息（VNDB）+ Steam 价格 + 下载入口。
 *
 * 数据来源：
 *   - 作品信息：VNDB 公共 API（api.vndb.org/kana，POST JSON，CORS 是 *，浏览器/WebView 能直连，不用 key）
 *   - Steam 价格：本站自己的全库目录（/api/catalog-search，和雷达同一份数据）
 *   - 下载链接：留给「下载站」，地址模板存在 localStorage，站还没定就先空着
 *
 * 另外暴露 window.szGotoGalgame(name)：别处按作品名跳过来直接看。
 */
(function () {
  'use strict';

  var page = document.getElementById('gal-page');
  var switcher = document.getElementById('mode-switch');
  if (!page || !switcher) return;

  var input = document.getElementById('gal-q');
  var goBtn = document.getElementById('gal-go');
  var statusEl = document.getElementById('gal-status');
  var listEl = document.getElementById('gal-list');
  var detailEl = document.getElementById('gal-detail');
  var DEALS_NODES = ['.tabs', '.toolbar', '.stats', '#grid', '#empty', '.sentinel', '#btn-more', '#notice', '.foot'];
  var TOP_NODES = ['#btn-export', '#btn-refresh', '#btn-settings'];

  var VNDB = 'https://api.vndb.org/kana/vn';
  var SEARCH_FIELDS =
    'id,title,alttitle,titles{lang,title},released,rating,votecount,image.url,developers{id,name},platforms,length_minutes';
  var DETAIL_FIELDS =
    'id,title,alttitle,titles{lang,title,latin,official,main},description,image.url,screenshots{url},' +
    'released,rating,votecount,length_minutes,platforms,developers{id,name},' +
    'tags{id,name,rating,spoiler,category},extlinks{url,label},relations{id,relation,title}';

  var busy = false;
  var lastQuery = '';

  // ---------- 中文名：会社 / 标签 / 类型 ----------
  // 键是「归一化后的会社名」（去掉 Co., Ltd. / 标点 / 空格），见 normBrand()
  var ZH_BRANDS = {
    'nitroplus': 'N+ 氮正',
    'nitrochiral': 'N+ BL',
    'nitroorigin': 'N+ 起源',
    'alicesoft': 'A 社',
    'key': 'Key 社',
    'mages': 'MAGES.',
    'capcom': '卡普空',
    'typemoon': '型月',
    '07thexpansion': '07th',
    'frontwing': '前翼社',
    'yuzusoft': '柚子社',
    'palette': '调色板社',
    'spikechunsoft': 'Spike Chunsoft',
    'nekoworks': '猫社',
    'innocentgrey': '灰社',
    'leaf': 'Leaf',
    'overdrive': 'OVERDRIVE',
    'minatosoft': 'みなとそふと',
    'aquaplus': 'AQUAPLUS',
    'sting': 'STING',
    'akabeisoft2': '赤社',
    'sprite': 'Sprite',
    'makura': '枕社',
    'otomate': 'Otomate',
    'do': 'D.O.',
    'kid': 'KID',
    'pulltop': 'PULLTOP',
    'torotororesistance': 'ToroToro',
    'smee': 'SMEE',
    'sagaplanets': 'SAGA PLANETS',
    'purplesoftware': '紫社',
    'qruppo': 'Qruppo',
    'toneworks': "tone work's",
    'circus': '马戏团',
    'asaproject': 'ASa Project',
    'fuguriya': '百合屋',
    'keroq': 'KeroQ',
    'ge': 'âge',
    'anchor': 'aNCHOR',
    'novect': 'NOVECT',
    'stagenana': 'Stage-nana',
    'clockup': 'CLOCKUP',
    'favorite': 'FAVORITE',
    'flyingshine': '飞闪',
    'navel': 'Navel',
    'greenwood': '绿木',
    'minori': 'minori',
    'teamgrisgris': 'GrisGris',
    'moonstone': '月石',
    'alcot': 'ALcot',
    'august': '八月社',
    'laplacian': '拉普拉斯',
    'akatsukiworks': '晓社',
    'unisonshiftblossom': 'UnisonShift',
    'blackcyc': 'BlackCyc',
    'liarsoft': '骗子社',
    'wingedcloud': '云翼',
    'teamsalvato': 'Salvato',
    'fourleafstudios': '四叶',
    'hulotte': '猫头鹰社',
    'lumpofsugar': '方糖社',
    'hooksoft': '钩子社',
    'eushully': 'E 社',
    'madosoft': '窗子社',
    'windmill': '风车社',
    'applique': 'Applique',
    'whirlpool': '漩涡社',
    'cuffs': 'Cuffs',
    'chuablesoft': 'Chuable',
    'baseson': 'BaseSon',
    'lose': 'Lose',
    'sdrproject': 'SDR',
    'designfactory': 'Design Factory',
    'regista': 'Regista',
    'redflagship': '红旗舰',
    'gemdrops': 'Gemdrops',
    'shiravune': 'Shiravune',
    'pulltoplatte': 'PULLTOP Latte',
    'light': "Light",
    'chunsoft': "Chunsoft",
    'teambaldrhead': "Baldr 组",
    'azarashisoft': "海豹社",
    'railsoft': "raiL-soft",
    'waffle': "华夫社",
    'holicworks': "Holic",
    'milkfactory': "奶厂",
    'koeitecmoholdings': "光荣特库摩",
    'sega': "世嘉",
    'hunex': "HuneX",
    'giga': "戏画",
    'illusion': "I 社",
    'kogadostudio': "工画堂",
    'hibikiworks': "响社",
    'argonauts': "Argonauts",
    'escude': "Escu:de",
    'nekonekosoft': "猫猫社",
    'softhouseseal': "海豹软件",
    'tgl': "TGL",
    'rune': "Rune",
    'playm': "Playm",
    'silkys': "Silky's",
    'troll': "Troll",
    'kurumi': "胡桃",
    'nina': "Nina",
    'strikes': "Strikes",
    'gungnir': "Gungnir",
  };

  // 中文俗称来自「galgame会社一览.md」（键社/叶社/柚子社/酸柚子…），覆盖上面的旧写法
  Object.assign(ZH_BRANDS, {
    "typemoon": "型月",
    "key": "键社",
    "leaf": "叶社",
    "aquaplus": "叶水",
    "alicesoft": "A 社",
    "eushully": "E 社",
    "illusion": "I 社",
    "ゆずソフト": "柚子社",
    "yuzusoftsour": "酸柚子",
    "august": "八月社",
    "lumpofsugar": "方糖社",
    "circus": "马戏团",
    "ねこねこソフト": "猫猫社",
    "minori": "中二社",
    "liarsoft": "骗子社",
    "ケロq": "青蛙社",
    "枕": "枕社",
    "ういんどみる": "风车社",
    "まどそふと": "窗社",
    "ぱじゃまソフト": "睡衣社",
    "palette": "调色板社",
    "コットンソフト": "棉花社",
    "akabeisoft2": "赤社",
    "暁works": "晓社",
    "innocentgrey": "IG社",
    "giga": "戏画",
    "nitroplus": "N+",
    "アージュ": "age",
    "elf": "妖精社",
    "工画堂スタジオ": "工画堂",
    "07thexpansion": "07 社",
    "sprite": "雪碧社",
    "ホエール": "鲸社",
    "オーバーフロー": "Overflow",
    "サガプラ": "SAGA PLANETS",
    "akatsukiworks": "晓社",
    "novectacle": "NOVECT",
    "夜のひつじ": "夜羊社",
    "脳内彼女": "脑内彼女",
  });

  // 日文名会社的俗称（公司一览里用的是 VNDB 显示的日文名，键必须和它一致；
  // 之前只有罗马字键，导致这些「海豹社 / 奶厂 / Silky's…」在会社一览里还是日文）
  Object.assign(ZH_BRANDS, {
    "あざらしそふと": "海豹社",
    "みるくふぁくとりー": "奶厂",
    "ユニゾンシフト": "UnisonShift",
    "シルキーズ": "Silky's",
    "ルネ": "Rune",
    "アイル": "AIL",
    "エスクード": "Escu:de",
    "オトメイト": "Otomate",
    "コーエー": "光荣",
    "シーズウェア": "C's ware",
    "アーベル": "Abel",
    "アナスタシア": "アナスタシア",
    "ソフトハウスキャラ": "ソフトハウスキャラ",
    "みなとそふと": "みなとそふと",
    "みなとカーニバル": "みなとカーニバル",
    "パレット": "调色板社",
    // 2026-12-15 会社一览新增
    "あかべぇそふとすりぃ": "AKABEiSOFT3",
    "akabeisoft3": "AKABEiSOFT3",
    "cabbagesoft": "包菜社",
    "marmalade": "妈妈累",
    "nameless": "Nameless",
    "animalherb": "Animal Herb",
    "とらいあんぐる": "Triangle!",
    "土豆花制作組": "土豆花制作组",
  });

  /** 会社中文名：有官方/俗称就用，没有就原名称 */
  function normBrand(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/co\.,?\s*ltd\.?|co\.,?\s*ltd|inc\.?|llc|k\.k\.|corporation|company|limited/g, ' ')
      .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]/g, '');
  }

  function zhBrand(name) {
    var raw = String(name || '').trim();
    if (!raw) return '';
    return ZH_BRANDS[normBrand(raw)] || raw;
  }
  window.szZhBrand = zhBrand;

  var ZH_TAGS = {
    'moe': '萌', 'yuri': '百合', 'guro': '猎奇', 'school life': '学园', 'romance': '恋爱',
    'comedy': '喜剧', 'drama': '剧情', 'fantasy': '奇幻', 'science fiction': '科幻',
    'mystery': '悬疑', 'horror': '恐怖', 'nukige': '拔作', 'nakige': '泣系',
    'harem': '后宫', 'netorare': 'NTR', 'tsundere': '傲娇', 'yandere': '病娇',
    'slice of life': '日常', 'female protagonist': '女主视角', 'male protagonist': '男主视角',
    'multiple endings': '多结局', 'kinetic novel': '线性小说', 'imouto': '妹妹',
    'older sister': '姐姐', 'childhood friend': '青梅竹马', 'teacher': '教师',
    'idol': '偶像', 'music': '音乐', 'historical': '历史', 'war': '战争',
    'military': '军事', 'vampire': '吸血鬼', 'ninja': '忍者', 'samurai': '武士',
    'magic': '魔法', 'time travel': '时间旅行', 'revenge': '复仇', 'betrayal': '背叛',
    'cute': '可爱', 'oyakodon': '母女', 'sisters': '姐妹', 'trap': '伪娘',
    'loli': '萝莉', 'twins': '双胞胎', 'catgirl': '猫娘', 'maid': '女仆',
    'swimsuit': '泳装', 'glasses': '眼镜', 'bloomers': '运动短裤', 'gothic': '哥特',
    'detective': '侦探', 'food': '美食', 'sports': '运动', 'politics': '政治',
    'tokusatsu': '特摄', 'sci-fi': '科幻', 'game': '游戏题材', 'miko': '巫女',
    'sexual content': '成人向', 'adv': '文字冒险', 'nvl': '视觉小说', 'visual novel': '视觉小说', 'high school': '高中', 'middle school': '初中',
    'fighting heroine': '战斗女主', 'sword combat': '剑戟', 'imouto-type heroine': '妹系女主',
    'modern day japan': '现代日本', 'japanese-style setting': '和风', 'female heroine': '女主',
    'male protagonist only': '纯男主', 'protagonist with a face': '有脸主角',
    'wealthy heroine': '千金', 'tsundere heroine': '傲娇女主', 'yandere heroine': '病娇女主',
    'childhood friend heroine': '青梅女主', 'teacher heroine': '教师女主',
    'idol heroine': '偶像女主', 'catgirl heroine': '猫娘女主', 'monster girl': '怪物娘',
    'magical girl': '魔法少女', 'demon girl': '恶魔娘', 'angel': '天使',
    'school swimsuit': '死库水', 'uniform': '制服', 'maid heroine': '女仆',
    'sisters': '姐妹', 'parent and child': '亲子', 'marriage': '婚姻',
    'pure love story': '纯爱', 'love triangle': '三角恋', 'childhood promise': '儿时约定',
    'tragedy': '悲剧', 'death of loved one': '角色死亡', 'amnesia': '失忆',
    'time travel': '时间旅行', 'parallel world': '平行世界', 'isekai': '异世界',
    'post-apocalypse': '末世', 'cyberpunk': '赛博朋克', 'steampunk': '蒸汽朋克',
    'detective work': '推理', 'murder mystery': '凶案推理', 'serial killer': '连环杀手',
    'ghost': '幽灵', 'youkai': '妖怪', 'shrine maiden': '巫女', 'onmyouji': '阴阳师',
    'sword wielding protagonist': '用剑主角', 'gunfights': '枪战', 'martial arts': '武术',
    'band': '乐队', 'idol group': '偶像团体', 'sports club': '运动社团',
    'cooking': '料理', 'farming': '种田', 'management': '经营',
    'multiple protagonists': '多主角', 'route branching': '分线', 'bad endings': '坏结局',
    'happy ending': '好结局', 'no sexual content': '全年龄', 'all ages': '全年龄',
    'voiced protagonist': '主角配音', 'partially voiced': '部分配音', 'only sexual content': '纯色情',
    'short game': '短篇', 'long game': '长篇', 'episodic': '分章',
    'reader protagonist': '读者视角', 'group of friends': '群像',
    'japanese voice': '日配', 'chinese translation': '中文化', 'english translation': '英化',
    'built-in walkthrough': '内置攻略', 'unlockable epilogue': '可解锁尾声', 'curse': '诅咒',
    'multiple route mystery': '多路线谜团', 'sex with protagonist only': '仅主角有性描写',
    'multiple ending songs': '多结局歌曲', 'kinetic novel': '线性小说', 'otome game': '乙女游戏',
    'love triangle': '三角恋', 'educational': '教育', 'gamer protagonist': '玩家主角',
    'nakige': '泣系', 'utsuge': '郁系', 'denpa': '电波', 'chuunibyou': '中二',
    'cross-dressing': '伪娘', 'gender bender': '性别转换', 'bodyswap': '换身',
    'arranged marriage': '联姻', 'royalty': '王族', 'fantasy world': '幻想世界',
    'university': '大学', 'workplace': '职场', 'hospital': '医院', 'village': '乡村',
    'city life': '都市', 'summer': '夏天', 'winter': '冬天', 'beach': '海边',
    'festival': '祭典', 'trips': '旅行', 'food': '美食', 'music club': '音乐社团',
    'ghost protagonist': '幽灵主角', 'amnesiac protagonist': '失忆主角',
    'multiple ending songs': '多结局歌曲', 'only sexual content': '纯色情',
  };

  /** 标签中文名：词典里有就用中文，没有就保留原名 */
  function zhTag(name) {
    var raw = String(name || '').trim();
    if (!raw) return '';
    var key = raw.toLowerCase();
    if (ZH_TAGS[key]) return ZH_TAGS[key];
    var m = /^(.+?)-type heroine$/.exec(key);
    if (m) return (ZH_TAGS[m[1]] || m[1]) + '系女主';
    m = /^(.+?) heroine$/.exec(key);
    if (m) return (ZH_TAGS[m[1]] || m[1]) + '女主';
    m = /^(.+?) protagonist$/.exec(key);
    if (m) return (ZH_TAGS[m[1]] || m[1]) + '主角';
    return raw;
  }

  var TAGZH_PREFIX = 'steam-lows.tagzh:';
  var tagZhQueue = [];
  var tagZhTimer = null;

  function tagZhCached(en) {
    try { return localStorage.getItem(TAGZH_PREFIX + en) || ''; } catch (e) { return ''; }
  }

  function tagZhPut(map) {
    Object.keys(map || {}).forEach(function (en) {
      var zh = String(map[en] || '').trim();
      if (zh && zh !== en) {
        try { localStorage.setItem(TAGZH_PREFIX + en, zh); } catch (e) {}
      }
    });
  }

  /** 未知标签攒一批，200ms 后一次请求中转翻译 */
  function requestTagZh(tags, done) {
    tags.forEach(function (en) { if (tagZhQueue.indexOf(en) < 0) tagZhQueue.push(en); });
    if (done) tagZhQueue._cb = done;
    if (tagZhTimer) return;
    tagZhTimer = setTimeout(function () {
      var batch = tagZhQueue.slice(0, 20);
      tagZhQueue = [];
      tagZhTimer = null;
      fetch(RELAY_BASE + '/api/tagzh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: batch }),
      })
        .then(function (r) { return r.json(); })
        .then(function (j) { tagZhPut(j && j.map); })
        .catch(function () {
          // 翻译失败不静默：把这一批再排一次队，下次打开详情还能补上
          batch.forEach(function (en) {
            if (tagZhQueue.indexOf(en) < 0) tagZhQueue.push(en);
          });
        });
    }, 200);
  }

  // 能当「类型」展示的高层标签
  var GENRE_KEYS = ['yuri', 'guro', 'nukige', 'nakige', 'moe', 'romance', 'harem', 'netorare',
    'slice of life', 'school life', 'fantasy', 'science fiction', 'mystery', 'horror', 'comedy', 'drama'];

  function genreTags(vn) {
    var out = [];
    (vn && vn.tags ? vn.tags : []).forEach(function (tg) {
      var k = String(tg.name || '').toLowerCase();
      if (GENRE_KEYS.indexOf(k) >= 0) {
        var zh = ZH_TAGS[k] || tg.name;
        if (out.indexOf(zh) < 0) out.push(zh);
      }
    });
    return out.slice(0, 5);
  }

  /** 官中名优先：VNDB titles 里的 zh-Hans / zh-Hant，其次日文原名，最后 title */
  function zhName(vn) {
    var list = (vn && vn.titles) || [];
    var zhHans = '', zhHant = '', ja = '';
    for (var i = 0; i < list.length; i++) {
      var lang = String(list[i].lang || '');
      if (!zhHans && /^zh[-_]?hans/i.test(lang)) zhHans = list[i].title || '';
      if (!zhHant && /^zh[-_]?hant/i.test(lang)) zhHant = list[i].title || '';
      if (!ja && lang === 'ja') ja = list[i].title || '';
    }
    return { zh: zhHans || zhHant || '', ja: ja, main: zhHans || zhHant || ja || (vn && vn.title) || '' };
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function setStatus(text, warn) {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.className = 'hint' + (warn ? ' warn' : '');
  }

  // ---------- 页面切换 ----------
  function showGal() {
    page.hidden = false;
    var tr = document.getElementById('tr-page');
    if (tr) tr.hidden = true;
    DEALS_NODES.forEach(function (sel) {
      var el = document.querySelector(sel);
      if (el) el.style.display = 'none';
    });
    TOP_NODES.forEach(function (sel) {
      var el = document.querySelector(sel);
      if (el) el.style.display = 'none';
    });
  }

  switcher.addEventListener('click', function (e) {
    var btn = e.target.closest('.mode-btn');
    if (!btn) return;
    if (btn.dataset.mode === 'galgame') showGal();
    else page.hidden = true;
  });

  // ---------- 带重试的 JSON 请求（VNDB 有频率限制，429 会返回纯文本） ----------
  var szJsonQueue = 0;

  function szJson(url, body, tries) {
    tries = tries == null ? 2 : tries;
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    })
      .then(function (r) {
        return r.text().then(function (txt) {
          if (r.status === 429 || /Too Many Requests/i.test(txt.slice(0, 40))) {
            if (tries > 0) {
              return new Promise(function (res) { setTimeout(res, 1200 + Math.random() * 800); })
                .then(function () { return szJson(url, body, tries - 1); });
            }
            throw new Error('VNDB 请求太频繁，请稍等几秒再试');
          }
          if (!r.ok) throw new Error('HTTP ' + r.status);
          try {
            return JSON.parse(txt);
          } catch (e) {
            throw new Error('VNDB 返回异常：' + txt.slice(0, 30));
          }
        });
      })
      .catch(function (e) {
        if (tries > 0 && /fetch|network|Failed/i.test(String(e && e.message))) {
          return new Promise(function (res) { setTimeout(res, 800); })
            .then(function () { return szJson(url, body, tries - 1); });
        }
        throw e;
      });
  }

  // ---------- VNDB ----------
  function vndb(query) {
    var body = {
      filters: ['search', '=', query],
      fields: SEARCH_FIELDS,
      sort: 'searchrank',
      results: 10,
    };
    return szJson(VNDB, body);
  }

  // ---- 模糊搜索：原标题 / 去符号 / 全半角 / 拆词，逐个试 ----
  function normalizeQuery(q) {
    return String(q || '')
      .replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[\u3000-\u303F\uFF00-\uFFEF]/g, ' ')
      .replace(/[\s*・･!！?？:：;；~〜\-—–_/\\|()\[\]{}<>、,，.。'"]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function queryVariants(q) {
    var out = [];
    function add(v) {
      v = String(v || '').trim();
      if (v && out.indexOf(v) < 0) out.push(v);
    }
    add(q);
    var n = normalizeQuery(q);
    add(n);
    add(String(n).replace(/\s+/g, ''));
    var parts = n.split(' ').filter(function (w) { return w.length >= 2; });
    if (parts.length > 1) add(parts.slice(0, 3).join(' '));
    return out.slice(0, 4);
  }

  function vndbSearchRaw(query, limit) {
    return szJson(VNDB, {
        filters: ['search', '=', query],
        fields: SEARCH_FIELDS,
        sort: 'searchrank',
        results: limit || 10,
      })
      
      .then(function (j) { return (j && j.results) || []; });
  }

  /** 依次用几种写法搜，合并去重 */
  function vndbSmart(q, limit) {
    var variants = queryVariants(q);
    var seen = {};
    var out = [];
    var err = null;
    function step(i) {
      if (i >= variants.length || out.length >= 6) return Promise.resolve(out);
      return vndbSearchRaw(variants[i], limit)
        .then(function (list) {
          list.forEach(function (it) {
            if (!it || !it.id || seen[it.id]) return;
            seen[it.id] = 1;
            it._q = variants[i];
            out.push(it);
          });
          if (out.length) return out;
          return step(i + 1);
        })
        .catch(function (e) {
          err = err || e;
          return step(i + 1);
        });
    }
    return step(0).then(function (res) {
      if (res.length) return res;
      // 再按角色名找：很多人只记得角色（亚托莉 / Saber / 古河渚）
      return vndbByCharacter(q).catch(function () { return []; }).then(function (byChar) {
        if (byChar && byChar.length) return byChar;
        if (err) throw err;
        return [];
      });
    });
  }

  /** 按角色名找作品：先搜角色，再列出登场作品 */
  function vndbByCharacter(q) {
    return szJson('https://api.vndb.org/kana/character', { filters: ['search', '=', q], fields: 'id,name', results: 3 })
      .then(function (j) {
        var ch = (j && j.results && j.results[0]) || null;
        if (!ch) return [];
        return szJson(VNDB, {
            filters: ['character', '=', ['id', '=', ch.id]],
            fields: SEARCH_FIELDS,
            sort: 'rating',
            reverse: true,
            results: 20,
          })
          
          .then(function (j2) {
            var list = (j2 && j2.results) || [];
            list.forEach(function (it) { it._q = q; it._byCharacter = ch.name; });
            return list;
          });
      })
      .catch(function () { return []; });
  }

  /** 按会社（开发商）拿全部作品 */
  function vndbByDeveloper(devId, limit) {
    return szJson(VNDB, {
        filters: ['developer', '=', ['id', '=', devId]],
        fields: SEARCH_FIELDS,
        sort: 'rating',
        reverse: true,
        results: limit || 40,
      })
      
      .then(function (j) { return (j && j.results) || []; });
  }

  var VN_CACHE_PREFIX = 'steam-lows.vn:';
  var VN_CACHE_MS = 12 * 60 * 60 * 1000;

  function vnCacheGet(id) {
    try {
      var raw = localStorage.getItem(VN_CACHE_PREFIX + id);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !o.t || Date.now() - o.t > VN_CACHE_MS) return null;
      return o.v;
    } catch (e) { return null; }
  }

  function vnCachePut(id, vn) {
    try { localStorage.setItem(VN_CACHE_PREFIX + id, JSON.stringify({ t: Date.now(), v: vn })); } catch (e) {}
  }

  var RELAY_TRANSLATE = [
    'https://suizhi-relay.pages.dev/api/translate',
    'https://suizhi-image-fn.netlify.app/api/translate',
  ];

  function needsTranslate(s) {
    s = String(s || '');
    if (!s) return false;
    if (/[\u3040-\u30FF]/.test(s)) return true;
    var zh = (s.match(/[\u4e00-\u9fff]/g) || []).length;
    return zh < s.length * 0.15;
  }

  /** 调中转把简介翻成中文；结果按 VN id 缓存 */
  function translateDescription(vnId, text) {
    var key = 'steam-lows.descZh:' + vnId;
    try {
      var hit = localStorage.getItem(key);
      if (hit) return Promise.resolve(hit);
    } catch (e) {}
    var body = JSON.stringify({ text: String(text).slice(0, 1200) });
    var i = 0;
    function next() {
      if (i >= RELAY_TRANSLATE.length) return Promise.reject(new Error('翻译中转都不通'));
      var url = RELAY_TRANSLATE[i++];
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body,
      })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        })
        .then(function (j) {
          var out = String((j && j.text) || '').trim();
          if (!out) throw new Error('空译文');
          try { localStorage.setItem(key, out); } catch (e) {}
          return out;
        })
        .catch(function () { return next(); });
    }
    return next();
  }

  function vndbDetail(id) {
    var cached = vnCacheGet(id);
    if (cached) return Promise.resolve(cached);
    return szJson(VNDB, { filters: ['id', '=', id], fields: DETAIL_FIELDS, results: 1 })
      
      .then(function (j) {
        var vn = (j.results && j.results[0]) || null;
        if (vn) vnCachePut(id, vn);
        return vn;
      });
  }

  // ---------- Steam 价格 ----------
  function steamCacheGet(q) {
    try {
      var raw = localStorage.getItem('steam-lows.steam:' + q);
      if (!raw) return undefined;
      var o = JSON.parse(raw);
      if (!o || Date.now() - o.t > 6 * 60 * 60 * 1000) return undefined;
      return o.v;
    } catch (e) { return undefined; }
  }

  function steamCachePut(q, v) {
    try { localStorage.setItem('steam-lows.steam:' + q, JSON.stringify({ t: Date.now(), v: v })); } catch (e) {}
  }

  function steamLookup(names) {
    var tried = [];
    function attempt(i) {
      if (i >= names.length) return Promise.resolve(null);
      var q = String(names[i] || '').trim();
      if (!q) return attempt(i + 1);
      tried.push(q);
      var cached = steamCacheGet(q);
      if (cached !== undefined) return Promise.resolve(cached);
      return fetch('/api/catalog-search?q=' + encodeURIComponent(q) + '&limit=5')
        .then(function (r) {
          return r.json();
        })
        .then(function (j) {
          var items = (j && j.items) || [];
          // 取名字最像的那条（去掉符号后比较）
          var norm = function (s) {
            return String(s || '')
              .toLowerCase()
              .replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
          };
          var target = norm(q);
          // 字符二元组相似度：和搜索词差太远的条目一律不认，
          // 否则「千恋＊万花」会被兜底到某款不相干的游戏（价格、简介全错）
          function dice(a, b) {
            if (!a || !b) return 0;
            if (a === b) return 1;
            var bag = {}, hit = 0, total = 0;
            for (var x = 0; x < b.length - 1; x++) bag[b.substr(x, 2)] = (bag[b.substr(x, 2)] || 0) + 1;
            for (var y = 0; y < a.length - 1; y++) {
              var bg = a.substr(y, 2);
              total++;
              if (bag[bg]) { bag[bg]--; hit++; }
            }
            var t2 = Math.max(1, b.length - 1);
            return (2 * hit) / (total + t2);
          }
          var best = null, bestScore = 0;
          for (var k = 0; k < items.length; k++) {
            var n = norm(items[k].name);
            var sc;
            if (n === target) sc = 1;
            else if (n.indexOf(target) >= 0 || target.indexOf(n) >= 0) {
              var mn = Math.min(n.length, target.length), mx = Math.max(n.length, target.length);
              sc = (mx > 0 && mn / mx >= 0.75) ? 0.92 : 0.5;
            } else sc = dice(n, target);
            if (sc > bestScore) { bestScore = sc; best = items[k]; }
          }
          // 0.75 以上才认（0.6 会把 a(t)rium 匹配成 Notrium / Atrium Mortis 这类不相干游戏，价格全错）
          if (best && best.appid && bestScore >= 0.8) {
            best._query = q;
            best._match = Math.round(bestScore * 100);
            return best;
          }
          return attempt(i + 1);
        })
        .catch(function () {
          return attempt(i + 1);
        });
    }
    return attempt(0);
  }

  function money(v) {
    // 全库目录（catalog.json）和 Steam 价格都是「分」（8800 = ¥88），国区人民币
    if (v == null || v === '') return '价格未知';
    var cents = Number(v);
    if (!isFinite(cents) || cents < 0) return '价格未知';
    if (cents === 0) return '免费';
    return '¥' + (cents / 100).toFixed(2).replace(/\.00$/, '');
  }

  // ---------- 会社一览（不用搜索） ----------
  // 会社一览：只收 galgame 会社（CAPCOM / SEGA / 光荣 / Spike Chunsoft 这类综合发行商已剔除），
  // 顺序按「国内玩家熟悉程度」排，热门在前。新增会社前先用 VNDB producer 搜一下能不能查到作品。
  // 会社一览：来自「galgame会社一览.md」（T0 → T1 → 乙女 → 老牌，共 110 家），
  // 每一家都用 VNDB producer 搜过、确认有作品才收进来。
  var BRAND_LIST = [
    "TYPE-MOON",
    "Key",
    "Leaf",
    "AQUAPLUS",
    "AliceSoft",
    "Eushully",
    "ILLUSION",
    "ゆずソフト",
    "YUZUSOFTSOUR",
    "AUGUST",
    "Lump of Sugar",
    "CIRCUS",
    "ねこねこソフト",
    "minori",
    "Liar-soft",
    "ケロQ",
    "枕",
    "ういんどみる",
    "まどそふと",
    "ぱじゃまソフト",
    "Palette",
    "コットンソフト",
    "AKABEiSOFT2",
    "暁Works",
    "Innocent Grey",
    "GIGA",
    "Nitroplus",
    "アージュ",
    "elf",
    "工画堂スタジオ",
    "07th Expansion",
    "sprite",
    "Navel",
    "ホエール",
    "オーバーフロー",
    "F&C",
    "サガプラ",
    "ALcot",
    "あかべぇそふとすりぃ",
    "Cabbage Soft",
    "MARMALADE",
    "Nameless",
    "AXL",
    "BaseSon",
    "CUBE",
    "CRYSTALiA",
    "Ensemble",
    "FAVORITE",
    "feng",
    "Frontwing",
    "HOOKSOFT",
    "SMEE",
    "tone work's",
    "HULOTTE",
    "ASa Project",
    "Clochette",
    "MOONSTONE",
    "Fizz",
    "Lilith",
    "Guilty",
    "Lose",
    "Lass",
    "PULLTOP",
    "みなとそふと",
    "みなとカーニバル",
    "脳内彼女",
    "蛇ノ道ハ蛇ソフト",
    "ユニゾンシフト",
    "みるくふぁくとりー",
    "シルキーズ",
    "アトリエかぐや",
    "TinkerBell",
    "Xuse",
    "Studio e.go!",
    "ソフトハウスキャラ",
    "でぼの巣製作所",
    "ルネ",
    "アイル",
    "エスクード",
    "アナスタシア",
    "Purple Software",
    "Qruppo",
    "あざらしそふと",
    "Caramel Box",
    "CROWD",
    "D.O.",
    "G.J?",
    "Norn",
    "ZION",
    "PULLTOP LATTE",
    "Lime",
    "Lime vert",
    "Sphere",
    "PALETTE QUALIA",
    "Nitro+CHiRAL",
    "KineticNovel",
    "Lillian",
    "ブルゲLIGHT",
    "LAPIS BLUe.",
    "ブルゲON DEMAND",
    "ういんどみるOasis",
    "fairys",
    "AMEDEO",
    "Kur-Mar-Ter",
    "ocelot",
    "mana",
    "pekoe",
    "5pb.",
    // 中国 / 台湾 / 同人（VNDB producer 逐个验证过有作品，见 2026-12 会社一览 md）
    "橘子班",
    "Never Knows Best",
    "绘恋制作组",
    "Nekoday",
    "零创游戏",
    "Erotes Studio",
    "Narrator",
    "STORIA",
    "5R",
    "youth-bloom",
    "DreaMory",
    "夜のひつじ",
    "Novectacle",
    "TABINOMICHI",
    "ねこバナナ",
    "STUDIO・HOMMAGE",
    "CHARON",
    "トトメトリ",
    "TARHS Entertainment",
    "しおねこむしスタジオ",
    "しらたまこ",
    "八名木",
    "とらいあんぐる！",
    "Animal Herb",
    "土豆花制作組",
    "オトメイト",
    "QuinRose",
    "Rejet",
    "honeybee",
    "Daisy2",
    "Tennenouji",
    "コーエー",
    "KONAMI",
    "シーズウェア",
    "アーベル",
    "Overflow",
    "システムソフト",
    "ツァイト",
    "メイビー",
    "日本物産",
    "ナグザット",
    "ビデオシステム",
    "テクノポリスソフト",
  ];
  var BRAND_OPEN_KEY = 'steam-lows.brandOpen';
  var PRODUCER_ID_KEY = 'steam-lows.producerId:';

  function recentBrands() {
    try {
      var arr = JSON.parse(localStorage.getItem(BRAND_OPEN_KEY) || '[]');
      return Array.isArray(arr) ? arr.slice(0, 8) : [];
    } catch (e) { return []; }
  }

  function pushRecentBrand(name) {
    try {
      var arr = recentBrands().filter(function (x) { return x !== name; });
      arr.unshift(name);
      localStorage.setItem(BRAND_OPEN_KEY, JSON.stringify(arr.slice(0, 8)));
    } catch (e) {}
  }

  /** 会社名 → VNDB producer id；带重试 + 兜底（用作品反查开发商） */
  function producerIdOf(name) {
    var raw = String(name || '').trim();
    if (!raw) return Promise.resolve(null);
    var key = PRODUCER_ID_KEY + raw;
    try {
      var hit = localStorage.getItem(key);
      if (hit) return Promise.resolve(hit);
    } catch (e) {}

    function save(id) {
      try { localStorage.setItem(key, id); } catch (e) {}
      return id;
    }

    function byProducer(n) {
      return szJson('https://api.vndb.org/kana/producer', {
        filters: ['search', '=', n],
        fields: 'id,name',
        results: 8,
      }).then(function (j) {
        var list = (j && j.results) || [];
        var exact = null;
        for (var k = 0; k < list.length; k++) {
          if (String(list[k].name || '').toLowerCase() === n.toLowerCase()) { exact = list[k]; break; }
        }
        var picked = exact || list[0];
        return picked ? picked.id : null;
      });
    }

    // 兜底：拿同名作品的开发商
    function byWork(n) {
      return szJson(VNDB, { filters: ['search', '=', n], fields: 'id,title,developers{id,name}', results: 8 })
        .then(function (j) {
          var list = (j && j.results) || [];
          var want = n.toLowerCase().replace(/[^a-z0-9]/g, '');
          for (var k = 0; k < list.length; k++) {
            var devs = list[k].developers || [];
            for (var d = 0; d < devs.length; d++) {
              var nm = String(devs[d].name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
              if (nm === want) return devs[d].id;
            }
          }
          // 没有完全同名的，就取第一条作品的第一个开发商
          if (list[0] && list[0].developers && list[0].developers[0]) return list[0].developers[0].id;
          return null;
        });
    }

    var variants = [raw];
    var stripped = raw.replace(/[\s·・]*(社|公司|工作室|制作组|团队)$/g, '').trim();
    if (stripped && stripped !== raw) variants.push(stripped);
    var latin = latinBrand(raw);
    if (latin && variants.indexOf(latin) < 0) variants.push(latin);

    function step(idx) {
      if (idx >= variants.length) {
        return byWork(raw).catch(function () { return null; }).then(function (id) {
          return id ? save(id) : null;
        });
      }
      return byProducer(variants[idx])
        .then(function (id) {
          if (id) return save(id);
          return step(idx + 1);
        })
        .catch(function () { return step(idx + 1); });
    }

    return step(0).catch(function () { return null; });
  }

  /** 搜任意会社（VNDB producer 搜索） */
  /** 会社搜索候选：原样 + 中文俗称反查出来的拉丁/日文原名（「柚子社」也能搜到 Yuzusoft） */
  function brandCandidates(q) {
    var out = [q];
    var low = String(q || '').toLowerCase();
    var keys = Object.keys(ZH_BRANDS);
    for (var i = 0; i < keys.length; i++) {
      var zh = String(ZH_BRANDS[keys[i]] || '').toLowerCase();
      if (!zh) continue;
      if (zh === low || zh.indexOf(low) >= 0) {
        for (var k = 0; k < BRAND_LIST.length; k++) {
          if (normBrand(BRAND_LIST[k]) === keys[i]) {
            if (out.indexOf(BRAND_LIST[k]) < 0) out.push(BRAND_LIST[k]);
            break;
          }
        }
        if (out.indexOf(keys[i]) < 0) out.push(keys[i]);
      }
    }
    return out.slice(0, 5);
  }

  function searchBrands(q) {
    q = String(q || '').trim();
    var box = document.getElementById('gal-brand-result');
    if (!box) return;
    if (!q) { box.innerHTML = ''; return; }
    box.innerHTML = '<p class="hint">搜索中…</p>';
    var cands = brandCandidates(q);
    var tried = 0;
    function next() {
      if (tried >= cands.length) {
        box.innerHTML = '<p class="hint">VNDB 里没搜到「' + esc(q) + '」。</p>';
        return;
      }
      var c = cands[tried++];
      szJson('https://api.vndb.org/kana/producer', {
        filters: ['search', '=', c],
        fields: 'id,name,original',
        results: 12,
      })
        .then(function (j) {
          var list = (j && j.results) || [];
          if (!list.length) { next(); return; }
          box.innerHTML = '<div class="gal-brand-chips">' + list.map(function (p) {
            return '<button class="gal-brand-chip" type="button" data-brand-name="' + esc(p.name) + '">' +
              esc(zhBrand(p.name)) + (p.original && p.original !== p.name ? '<i>' + esc(p.original) + '</i>' : '') +
              '</button>';
          }).join('') + '</div>';
          Array.prototype.forEach.call(box.querySelectorAll('[data-brand-name]'), function (b) {
            b.addEventListener('click', function () { openBrand(b.getAttribute('data-brand-name')); });
          });
        })
        .catch(function (e) { box.innerHTML = '<p class="hint warn">搜索失败：' + esc(e.message || e) + '</p>'; });
    }
    next();
  }

  var GENRE_LIST = ['纯爱', '废萌', '拔作', '泣系', '百合', '后宫', 'NTR', '猎奇', '日常', '学园', '奇幻', '科幻', '悬疑', '恐怖', '喜剧', '剧情'];
  // 中文类型 → VNDB 标签 id（多个 id = 同时满足）。
  // 以前是按英文名去搜标签，VNDB 根本没有「Moe」这个标签，所以「废萌」必然报错；这里改成写死 id。
  var GENRE_TAGS = {
    '恋爱': ['g96'],            // Romance（详情页的类型 chip 就叫「恋爱」）
    '萌': ['g96', 'g104', 'g454'], // 萌 = 废萌那套（详情页 chip 叫「萌」）
    '纯爱': ['g96'],            // Romance
    '废萌': ['g96', 'g104', 'g454'], // 恋爱 + 喜剧 + 日常（VNDB 没有 Moe 标签，这是最接近废萌的组合）
    '拔作': ['g214'],           // Nukige
    '泣系': ['g596'],           // Nakige
    '百合': ['g97'],            // Girl x Girl Romance
    '后宫': ['g434'],           // Harem Ending
    'NTR': ['g513'],            // Netorare
    '猎奇': ['g162'],           // Guro
    '日常': ['g454'],           // Slice of Life
    '学园': ['g47'],            // School
    '奇幻': ['g2'],             // Fantasy
    '科幻': ['g105'],           // Science Fiction
    '悬疑': ['g19'],            // Mystery
    '恐怖': ['g7'],             // Horror
    '喜剧': ['g104'],           // Comedy
    '剧情': ['g147'],           // Drama
  };
  // 每个类型可以额外「排除」的标签：废萌要的是轻松日常，恐怖/悬疑/剧情/拔作/猎奇/泣系/NTR 都不算
  var GENRE_NOT = {
    '废萌': ['g7', 'g19', 'g147', 'g214', 'g162', 'g596', 'g513'],
    '萌': ['g7', 'g19', 'g147', 'g214', 'g162', 'g596', 'g513'],
  };
  var GENRE_EN = {
    '恋爱': 'Romance', '萌': 'Romance',
    '纯爱': 'Romance', '废萌': 'Romance', '拔作': 'Nukige', '泣系': 'Nakige', '百合': 'Yuri',
    '后宫': 'Harem', 'NTR': 'Netorare', '猎奇': 'Guro', '日常': 'Slice of Life',
    '学园': 'School', '奇幻': 'Fantasy', '科幻': 'Science Fiction', '悬疑': 'Mystery',
    '恐怖': 'Horror', '喜剧': 'Comedy', '剧情': 'Drama',
  };

  /** 把标签 id 列表拼成 VNDB 过滤条件（多个 AND；notIds 用 != 排除） */
  function genreFilter(ids, notIds) {
    var parts = [];
    (ids || []).forEach(function (id) { if (id) parts.push(['tag', '=', id]); });
    (notIds || []).forEach(function (id) { if (id) parts.push(['tag', '!=', id]); });
    if (!parts.length) return null;
    return parts.length === 1 ? parts[0] : ['and'].concat(parts);
  }

  /** 按类型列作品：先把中文类型换成 VNDB 标签 id，再查作品 */
  /** 类型也开新界面（复用会社浮层）：100 一页 + 加载更多 */
  var GENRE_OVERLAY_SEQ = 0;

  function openGenre(zh) {
    var en = GENRE_EN[zh] || zh;
    var fixed = GENRE_TAGS[zh] || null;
    var notFixed = GENRE_NOT[zh] || null;
    var seq = ++GENRE_OVERLAY_SEQ;
    if (!brandOv) { return openGenreInline(zh); }
    if (window.szOpenScreen) {
      window.szOpenScreen('brandOv',
        function () { var el = document.getElementById('brand-overlay'); if (el) el.hidden = false; },
        function () { var el = document.getElementById('brand-overlay'); if (el) el.hidden = true; });
    }
    brandOv.hidden = false;
    if (brandOvTitle) brandOvTitle.textContent = '类型 · ' + zh;
    if (brandOvMeta) brandOvMeta.textContent = '读取中…';
    if (brandOvList) brandOvList.innerHTML = '<p class="hint">正在找「' + esc(zh) + '」类作品…</p>';

    // 有写死的标签 id 就直接用；没有才按名字去 VNDB 搜（兜底）
    function resolveFilter() {
      var f = genreFilter(fixed, notFixed);
      if (f) return Promise.resolve(f);
      function findTag(attempt) {
        var name = attempt === 0 ? en : (attempt === 1 ? String(en).split(' ')[0] : zh);
        return szJson('https://api.vndb.org/kana/tag', { filters: ['search', '=', name], fields: 'id,name', results: 3 })
          .then(function (j) {
            var tag = (j && j.results && j.results[0]) || null;
            if (tag) return genreFilter([tag.id]);
            if (attempt < 2) return findTag(attempt + 1);
            throw new Error('VNDB 里没有「' + zh + '」对应的标签');
          });
      }
      return findTag(0);
    }

    resolveFilter()
      .then(function (tagFilter) {
        var all = [];
        var hasMore = true;
        function loadPage(page) {
          return szJson(VNDB, {
            filters: tagFilter,
            fields: SEARCH_FIELDS,
            sort: 'rating',
            reverse: true,
            results: 100,
            page: page,
          }).then(function (j) {
            if (seq !== GENRE_OVERLAY_SEQ) return;
            var list = (j && j.results) || [];
            hasMore = list.length === 100;
            all = all.concat(list);
            if (brandOvMeta) brandOvMeta.textContent = '共 ' + all.length + ' 部' + (hasMore ? '（还有更多）' : '');
            fillBrandWorks(all, brandOvList, brandOvMeta, {
              hasMore: hasMore,
              onMore: function () {
                loadPage(Math.floor(all.length / 100) + 1).catch(function (e) {
                  if (brandOvList) brandOvList.insertAdjacentHTML('beforeend', '<p class="hint warn">加载失败：' + esc(e.message || e) + '</p>');
                });
              },
            });
          });
        }
        return loadPage(1);
      })
      .catch(function (e) {
        if (seq !== GENRE_OVERLAY_SEQ) return;
        if (brandOvMeta) brandOvMeta.textContent = '';
        if (brandOvList) brandOvList.innerHTML = '<p class="hint warn">读类型失败：' + esc(e.message || e) +
          '<br><span class="hint">过几秒再点一次；还是不行就换个类型看看（VNDB 偶尔限流）。</span></p>';
      });
  }

  /** 没有浮层时的退路：仍然写进作品库列表 */
  function openGenreInline(zh) {
    var en = GENRE_EN[zh] || zh;
    var fixedFilter = genreFilter(GENRE_TAGS[zh], GENRE_NOT[zh]);
    listEl.hidden = false;
    listEl.innerHTML = '<p class="hint">正在找「' + esc(zh) + '」类作品…</p>';
    setStatus('类型：' + zh);
    (fixedFilter
      ? Promise.resolve(fixedFilter)
      : szJson('https://api.vndb.org/kana/tag', { filters: ['search', '=', en], fields: 'id,name', results: 3 })
          .then(function (j) {
            var tag = (j && j.results && j.results[0]) || null;
            if (!tag) throw new Error('没有对应标签');
            return genreFilter([tag.id]);
          }))
      .then(function (filter) {
        return szJson(VNDB, { filters: filter, fields: SEARCH_FIELDS, sort: 'rating', reverse: true, results: 40 });
      })
      .then(function (j2) {
        var list = (j2 && j2.results) || [];
        renderList(list);
        setStatus('「' + zh + '」共 ' + list.length + ' 部');
      })
      .catch(function (e) {
        listEl.innerHTML = '';
        setStatus('读类型失败：' + (e.message || e), true);
      });
  }

  function renderGenrePanel() {
    if (!brandPanel) return;
    var html = '<div class="gal-brand-group"><b>按类型找</b><div class="gal-brand-chips">' +
      GENRE_LIST.map(function (g) {
        return '<button class="gal-brand-chip" type="button" data-genre="' + esc(g) + '">' + esc(g) + '</button>';
      }).join('') + '</div></div>' +
      '<p class="hint">类型来自 VNDB 标签，按评分排序；每页 100 部，可以点「加载更多」。</p>';
    brandPanel.innerHTML = html;
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-genre]'), function (b) {
      b.addEventListener('click', function () { openGenre(b.getAttribute('data-genre')); });
    });
  }

  /** 会社分组：按 BRAND_LIST 的顺序切段（和那张 145 家清单的分层一致） */
  function brandGroups() {
    var marks = {
      'ALcot': '中坚 / T1',
      'Lime': '子品牌 / 姊妹品牌',
      '橘子班': '中国 / 台湾 / 同人',
      'オトメイト': '乙女 / BL',
      'シーズウェア': '老牌 / 已解散',
    };
    var groups = [];
    var cur = { title: '名社 / T0', names: [] };
    BRAND_LIST.forEach(function (n) {
      if (marks[n]) {
        if (cur.names.length) groups.push(cur);
        cur = { title: marks[n], names: [] };
      }
      cur.names.push(n);
    });
    if (cur.names.length) groups.push(cur);
    return groups;
  }

  function renderBrandPanel() {
    if (!brandPanel) return;
    var recent = recentBrands();
    var html = '<div class="gal-brand-search">' +
      '<input id="gal-brand-q" type="search" placeholder="搜会社（任意会社，中英文都行）" autocomplete="off">' +
      '<button class="btn primary" type="button" id="gal-brand-go">搜索</button>' +
      '</div><div id="gal-brand-result"></div>';
    if (recent.length) {
      html += '<div class="gal-brand-group"><b>最近看过</b><div class="gal-brand-chips">' +
        recent.map(function (n) {
          return '<button class="gal-brand-chip recent" type="button" data-brand-name="' + esc(n) + '">' + esc(zhBrand(n)) + '</button>';
        }).join('') + '</div></div>';
    }
    html += '<div class="gal-brand-group"><b>筛选下面的会社（不联网）</b>' +
      '<input class="gal-brand-filter" id="gal-brand-filter" type="search" placeholder="输入名字 / 俗称过滤" autocomplete="off"></div>';
    brandGroups().forEach(function (g) {
      html += '<div class="gal-brand-group" data-gtitle="' + esc(g.title) + '">' +
        '<b>' + esc(g.title) + ' <small class="hint">' + g.names.length + ' 家</small></b>' +
        '<div class="gal-brand-chips">' +
        g.names.map(function (n) {
          return '<button class="gal-brand-chip" type="button" data-brand-name="' + esc(n) + '"' +
            ' data-key="' + esc((zhBrand(n) + ' ' + n).toLowerCase()) + '" title="' + esc(n) + '">' +
            esc(zhBrand(n)) + '</button>';
        }).join('') + '</div></div>';
    });
    html += '<p class="hint">会社数据来自 VNDB；点一个会社就会列出它的全部作品（按评分排序）。共 ' + BRAND_LIST.length + ' 家，名字优先用中文俗称，原名可以悬停看。</p>';
    brandPanel.innerHTML = html;
    var bq = document.getElementById('gal-brand-q');
    var bgo = document.getElementById('gal-brand-go');
    if (bgo) bgo.addEventListener('click', function () { searchBrands(bq && bq.value); });
    if (bq) bq.addEventListener('keydown', function (e) { if (e.key === 'Enter') searchBrands(bq.value); });

    var bf = document.getElementById('gal-brand-filter');
    if (bf) {
      bf.addEventListener('input', function () {
        var q = String(bf.value || '').trim().toLowerCase();
        Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-gtitle]'), function (g) {
          var any = false;
          Array.prototype.forEach.call(g.querySelectorAll('.gal-brand-chip'), function (c) {
            var show = !q || String(c.getAttribute('data-key') || '').indexOf(q) >= 0;
            c.style.display = show ? '' : 'none';
            if (show) any = true;
          });
          g.style.display = any ? '' : 'none';
        });
      });
    }

    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-brand-name]'), function (b) {
      b.addEventListener('click', function () {
        openBrand(b.getAttribute('data-brand-name'));
      });
    });
  }

  function openBrandInline(name) {
    if (!name) return;
    pushRecentBrand(name);
    if (brandPanel) brandPanel.hidden = true;
    if (brandToggleBtn) brandToggleBtn.textContent = '会社一览';
    detailEl.hidden = true;
    listEl.innerHTML = '<p class="hint">正在找「' + esc(name) + '」…</p>';
    setStatus('会社：' + name);
    producerIdOf(name)
      .then(function (pid) {
        if (!pid) throw new Error('VNDB 里没找到这家会社：' + esc(zhBrand(name)));
        return vndbByDeveloper(pid, 40);
      })
      .then(function (list) {
        renderList(list || []);
        setStatus('「' + name + '」共 ' + (list || []).length + ' 部' + ((list || []).length >= 40 ? '（显示前 40 部）' : ''));
      })
      .catch(function (e) {
        listEl.innerHTML = '';
        setStatus('读会社作品失败：' + (e.message || e), true);
      });
  }

  // ---------- 会社页（独立一页，不回到搜索，也不开浏览器） ----------
  var brandView = document.getElementById('brand-view');
  var brandListEl = document.getElementById('brand-list');
  var brandTitleEl = document.getElementById('brand-title');
  var brandMetaEl = document.getElementById('brand-meta');
  var brandBackBtn = document.getElementById('brand-back');

  function showBrandView(on) {
    if (!brandView) return;
    brandView.hidden = !on;
    if (listEl) listEl.hidden = on;
    if (detailEl && on) detailEl.hidden = true;
    var search = document.querySelector('.gal-search');
    if (search) search.style.display = on ? 'none' : '';
    var bar = document.querySelector('.gal-brand-bar');
    if (bar) bar.style.display = on ? 'none' : '';
    if (brandPanel) brandPanel.hidden = true;
  }

  /** VNDB 图床国内慢 → 走中转代理（中转有缓存，第二张开始秒开） */
  function imgProxy(url) {
    url = String(url || '');
    if (!/^https?:\/\//.test(url)) return url;
    if (!/vndb\.org/.test(url)) return url;
    return RELAY_BASE + '/api/img?u=' + encodeURIComponent(url);
  }

  function brandWorkHTML(vn) {
    var zh = zhName(vn).zh;
    var title = zh || vn.title || vn.alttitle || '';
    var meta = [vn.released ? String(vn.released).slice(0, 4) : '', vn.rating ? '评分 ' + Number(vn.rating).toFixed(1) : '']
      .filter(Boolean)
      .join(' · ');
    var img = vn.image && vn.image.url
      ? '<img decoding="async" loading="lazy" src="' + esc(imgProxy(vn.image.url)) + '" alt="">'
      : '<span class="brand-noimg">?</span>';
    return '<button class="brand-card" type="button" data-vn="' + esc(vn.id) + '">' +
      img +
      '<span class="brand-card-body"><b>' + esc(title) + '</b><small>' + esc(meta) + '</small></span>' +
      '</button>';
  }

  /** 把「枕社」这种中文/俗称换回 VNDB 里的拉丁名；换不到就原样返回 */
  var ZH2LATIN = null;
  function buildZh2Latin() {
    if (ZH2LATIN) return ZH2LATIN;
    ZH2LATIN = {};
    var keys = Object.keys(ZH_BRANDS);
    for (var i = 0; i < keys.length; i++) {
      var zh = String(ZH_BRANDS[keys[i]] || '').trim();
      if (!zh) continue;
      ZH2LATIN[zh] = keys[i];                    // 归一化键
    }
    // 常见别名
    ZH2LATIN['柚子社'] = ZH2LATIN['柚子社'] || 'yuzusoft';
    ZH2LATIN['窗子社'] = ZH2LATIN['窗子社'] || 'madosoft';
    ZH2LATIN['枕社'] = ZH2LATIN['枕社'] || 'makura';
    return ZH2LATIN;
  }

  /** 中文名 → 拉丁原名；能反查就返回拉丁名，否则原样 */
  function latinBrand(name) {
    var raw = String(name || '').trim();
    if (!raw) return '';
    if (!/[\u4e00-\u9fff]/.test(raw)) return raw;
    var map = buildZh2Latin();
    var hit = map[raw];
    if (!hit) {
      // 「N+ 氮正」这种带前缀的也试一下
      var keys = Object.keys(map);
      for (var i = 0; i < keys.length; i++) {
        if (raw.indexOf(keys[i]) >= 0 || keys[i].indexOf(raw) >= 0) { hit = map[keys[i]]; break; }
      }
    }
    if (!hit) return raw;
    // 归一化键还原不了原文，用 BRAND_LIST / 词典找原名
    var list = typeof BRAND_LIST !== 'undefined' ? BRAND_LIST : [];
    for (var k = 0; k < list.length; k++) {
      if (normBrand(list[k]) === hit) return list[k];
    }
    return raw;
  }

  function openBrand(name) {
    name = latinBrand(String(name || '').trim());
    if (!name) return;
    pushRecentBrand(name);
    // 会社页就是那个全屏浮层；不再额外压一层（原来多压的一层会让返回键第一次「没反应」）
    openBrandOverlay(name);
  }

  // ---------- 会社浮层（独立一屏，不依赖作品库页签） ----------
  var brandOv = document.getElementById('brand-overlay');
  var brandOvList = document.getElementById('brand-ov-list');
  var brandOvTitle = document.getElementById('brand-ov-title');
  var brandOvMeta = document.getElementById('brand-ov-meta');
  var brandOvBack = document.getElementById('brand-ov-back');

  // 打开子视图前保存作品库列表，返回时原样还原（避免下面残留上一次的结果）
  var listSnapshot = null;

  function snapshotList() {
    if (!listEl) return;
    listSnapshot = { html: listEl.innerHTML, status: statusEl ? statusEl.textContent : '' };
  }

  function restoreList() {
    if (!listEl || !listSnapshot) return;
    listEl.hidden = false;
    listEl.innerHTML = listSnapshot.html;
    if (statusEl) statusEl.textContent = listSnapshot.status;
    listSnapshot = null;
    // 还原后重新挂点击 + 价格懒加载
    Array.prototype.forEach.call(listEl.querySelectorAll('[data-vn]'), function (b) {
      b.addEventListener('click', function () { openDetail(b.getAttribute('data-vn')); });
    });
  }

  /** 往浮层里铺一页作品，并挂上「加载更多」 */
  function fillBrandWorks(list, box, metaEl, pager) {
    if (!box) return;
    var html = '<div class="brand-grid">' + list.map(brandWorkHTML).join('') + '</div>';
    if (pager && pager.hasMore) html += '<button class="brand-ov-more" type="button" id="brand-more">加载更多（每页 100 部）</button>';
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('[data-vn]'), function (b) {
      b.addEventListener('click', function () {
        if (brandOv) brandOv.hidden = true;
        openDetail(b.getAttribute('data-vn'));
      });
    });
    var more = box.querySelector('#brand-more');
    if (more && pager && pager.onMore) more.addEventListener('click', function () { more.disabled = true; more.textContent = '加载中…'; pager.onMore(); });
  }

  function openBrandOverlay(name) {
    if (!brandOv) { showBrandView(true); return; }
    if (window.szOpenScreen) {
      window.szOpenScreen('brandOv',
        function () { var el = document.getElementById('brand-overlay'); if (el) el.hidden = false; },
        function () { var el = document.getElementById('brand-overlay'); if (el) el.hidden = true; });
    }
    brandOv.hidden = false;
    if (brandOvTitle) brandOvTitle.textContent = zhBrand(name);
    if (brandOvMeta) brandOvMeta.textContent = '读取中…';
    if (brandOvList) brandOvList.innerHTML = '<p class="hint">正在读「' + esc(zhBrand(name)) + '」的作品…</p>';

    producerIdOf(name)
      .then(function (pid) {
        if (!pid) throw new Error('VNDB 里没找到这家会社：' + esc(zhBrand(name)));
        var all = [];
        var hasMore = true;
        function loadPage(page) {
          return szJson(VNDB, {
            filters: ['developer', '=', ['id', '=', pid]],
            fields: SEARCH_FIELDS,
            sort: 'rating',
            reverse: true,
            results: 100,
            page: page,
          }).then(function (j) {
            var list = (j && j.results) || [];
            hasMore = list.length === 100;
            all = all.concat(list);
            if (brandOvMeta) brandOvMeta.textContent = '共 ' + all.length + ' 部' + (hasMore ? '（还有更多）' : '');
            fillBrandWorks(all, brandOvList, brandOvMeta, {
              hasMore: hasMore,
              onMore: function () {
                loadPage(Math.floor(all.length / 100) + 1).catch(function (e) {
                  if (brandOvList) brandOvList.insertAdjacentHTML('beforeend', '<p class="hint warn">加载失败：' + esc(e.message || e) + '</p>');
                });
              },
            });
          });
        }
        return loadPage(1);
      })
      .catch(function (e) {
        if (brandOvMeta) brandOvMeta.textContent = '';
        if (brandOvList) brandOvList.innerHTML = '<p class="hint warn">读取失败：' + esc(e.message || e) + '</p>';
      });
  }

  if (brandOvBack) {
    brandOvBack.addEventListener('click', function () {
      // 统一走返回栈：关掉这一屏，回到点进会社之前那一屏（作品库 / 详情 / 周报…）
      if (window.szCloseScreen && window.szCloseScreen('brandOv')) return;
      if (brandOv) brandOv.hidden = true;
    });
  }
  var brandOvX = document.getElementById('brand-ov-x');
  if (brandOvX) {
    brandOvX.addEventListener('click', function () {
      if (window.szCloseScreen && window.szCloseScreen('brandOv')) return;
      if (brandOv) brandOv.hidden = true;
    });
  }

  window.szOpenBrand = openBrand;

  if (brandBackBtn) {
    brandBackBtn.addEventListener('click', function () {
      if (window.szCloseScreen && window.szCloseScreen('brand')) return;
      showBrandView(false);
      if (listEl) listEl.hidden = false;
    });
  }
  var brandViewX = document.getElementById('brand-view-x');
  if (brandViewX) {
    brandViewX.addEventListener('click', function () {
      if (window.szCloseScreen && window.szCloseScreen('brand')) return;
      showBrandView(false);
      if (listEl) listEl.hidden = false;
    });
  }

  // ---------- 喵喵盘（OpenList）直接出文件 ----------
  var MMPAN = 'https://pan.mmpan.top';

  function fmtSize(n) {
    n = Number(n) || 0;
    if (!n) return '';
    if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return Math.round(n / 1024) + ' KB';
  }

  /** 在喵喵盘里搜文件（OpenList 公开 API，带 CORS） */
  function mmpanSearch(keyword) {
    return fetch(MMPAN + '/api/fs/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent: '/', keywords: keyword, scope: 0, page: 1, per_page: 20 }),
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var list = (j && j.data && j.data.content) || [];
        return list.filter(function (x) { return x && !x.is_dir && x.name; });
      });
  }

  /** 依次试几个关键词，合并去重（日文原名里的 ＊ 常常搜不到） */
  function mmpanSearchMulti(keywords) {
    var out = [];
    var seen = {};
    var i = 0;
    function next() {
      if (i >= keywords.length || out.length >= 12) return Promise.resolve(out);
      var k = keywords[i++];
      return mmpanSearch(k)
        .then(function (list) {
          list.forEach(function (f) {
            var key = String(f.parent || '') + '/' + f.name;
            if (seen[key]) return;
            seen[key] = 1;
            out.push(f);
          });
          if (out.length >= 5) return out;   // 攒够 5 个就不再换关键词
          return next();
        })
        .catch(function () {
          return next();
        });
    }
    return next();
  }

  /** 拿某个文件的直链（签名 URL，几小时后失效，所以点的时候再取） */
  function mmpanFileUrl(item) {
    var path = String(item.parent || '/').replace(/\/$/, '') + '/' + item.name;
    return fetch(MMPAN + '/api/fs/get', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: path }),
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var d = (j && j.data) || {};
        return d.raw_url || '';
      });
  }

  // ---------- 给史低雷达用：按游戏名查会社 + 会社作品 ----------
  var BRAND_CACHE = 'steam-lows.brand:';

  function lsGetJson(key) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) || null : null;
    } catch (e) { return null; }
  }

  function lsSetJson(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {}
  }

  /**
   * 返回 { devs:[{id,name}], works:[{id,title,released,rating}], vn:{id,title} }
   * 会社取不到时 devs 为空数组（雷达那边显示"没查到会社"）
   */
  window.szBrandLookup = function (name) {
    name = String(name || '').trim();
    if (!name) return Promise.resolve({ devs: [], works: [] });
    var key = BRAND_CACHE + name;
    var hit = lsGetJson(key);
    if (hit) return Promise.resolve(hit);

    return vndbSmart(name, 3)
      .then(function (list) {
        if (!list || !list.length) return { devs: [], works: [] };
        var vn = list[0];
        var devs = (vn.developers || []).map(function (d) { return { id: d.id, name: d.name }; });
        var base = {
          devs: devs, works: [],
          vn: { id: vn.id, title: vn.title },
          zhTitle: zhName(vn).zh || '',
          jaTitle: zhName(vn).ja || '',
        };
        if (!devs.length) {
          return vndbDetail(vn.id).then(function (full) {
            base.devs = ((full && full.developers) || []).map(function (d) { return { id: d.id, name: d.name }; });
            return base;
          });
        }
        return vndbByDeveloper(devs[0].id, 20)
          .then(function (works) {
            base.works = (works || []).map(function (w) {
              return { id: w.id, title: w.title || w.alttitle, released: w.released, rating: w.rating };
            });
            return base;
          })
          .catch(function () { return base; });
      })
      .then(function (res) {
        lsSetJson(key, res);
        return res;
      })
      .catch(function () { return { devs: [], works: [] }; });
  };

  // ---------- Steam 官方简介（有中文就用，不再机翻） ----------
  function hasChinese(s) {
    s = String(s || '');
    var zh = (s.match(/[\u4e00-\u9fff]/g) || []).length;
    return zh >= 8 && zh >= s.length * 0.2;
  }

  function fetchSteamDesc(appid) {
    if (!appid) return Promise.resolve('');
    var key = 'steam-lows.steamdesc:' + appid;
    try {
      var hit = localStorage.getItem(key);
      if (hit !== null) return Promise.resolve(hit);
    } catch (e) {}
    var url = RELAY_BASE + '/api/steamdesc?appid=' + encodeURIComponent(appid);
    return fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var d = String((j && (j.short_description || j.detailed_description)) || '').trim();
        try { localStorage.setItem(key, d); } catch (e) {}
        return d;
      })
      .catch(function () { return ''; });
  }

  // ---------- 统一规则：一个站最多 PC/模拟器/直装 各 1 条 + 补丁 2 条 ----------
  function classifyFileName(name) {
    var n = String(name || '').toLowerCase();
    if (/\.apk$/i.test(n) || /直装/.test(name)) return 'apk';
    if (/patch|补丁|修正|汉化补丁/i.test(name)) return 'patch';
    if (/【\s*kr\s*】|\[\s*kr\s*\]|（\s*kr\s*）|\(\s*kr\s*\)|【\s*krkr\s*】|krkr|krkrz|kirikiri|模拟器|ons|tyrano|renpy|安卓模拟/i.test(name)) return 'krkr';
    return 'pc';
  }

  /** 从一串文件里挑：pc / krkr / apk 各一个，补丁最多 2 个 */
  function pickTopFiles(list, classify) {
    var out = { pc: null, krkr: null, apk: null, patches: [] };
    for (var i = 0; i < list.length; i++) {
      var c = classify(list[i]);
      if (c === 'patch') {
        if (out.patches.length < 2) out.patches.push(list[i]);
      } else if (!out[c]) {
        out[c] = list[i];
      }
    }
    return out;
  }

  function pickedList(p) {
    return [p.pc, p.krkr, p.apk, p.patches[0], p.patches[1]].filter(Boolean);
  }

  // ---------- 真红小站（shinnku）：直链下载 ----------
  var SHINNKU_LABEL = { pc: 'PC', krkr: '模拟器', apk: '直装', patch: '补丁', other: '其他' };

  /** 走原生 DownloadManager（App 内下载，不打开浏览器）；网页版退化成新标签 */
  /** 下载文件名没有扩展名时，从 URL 补上（站点给的名字往往只有标题，保存下来打不开/无法识别） */
  function ensureDlExt(name, url) {
    name = String(name || '').trim();
    if (!name) return '';
    if (/\.(zip|rar|7z|apk|iso|tar\.gz|tgz|exe|bin|img|pdf|mp4|mkv|wav|mp3|flac)$/i.test(name)) return name;
    var u = String(url || '').split('?')[0].split('#')[0];
    var m = /\.(zip|rar|7z|apk|iso|tar\.gz|tgz|exe|bin|img|pdf|mp4|mkv|wav|mp3|flac)$/i.exec(u);
    if (m) return name + m[0].toLowerCase();
    return name;
  }
  function nativeDownload(url, name) {
    name = ensureDlExt(name, url);
    if (typeof window.szNativeDownload === 'function') return window.szNativeDownload(url, name);
    var C = window.Capacitor;
    if (C && C.Plugins && C.Plugins.ScreenLingo && C.Plugins.ScreenLingo.download) {
      // 不再强制弹「选择保存文件夹」：没选过文件夹就用系统 DownloadManager（后台也能下）；
      // 要换位置去下载中心点「更改位置」，选过之后原生会自动走 SAF。
      return C.Plugins.ScreenLingo.download({ url: url, name: name || '' }).then(function (r) {
        // 下载完成后才记进本地记录（szTrackDownload 会等系统确认成功再落账）
        try { if (r && r.id && window.szTrackDownload) window.szTrackDownload(r.id, name, url); } catch (e) {}
        // 详情页这里的下载不经过 szDownload：手动把进度条轮询叫起来
        try { if (window.szStartPolling) window.szStartPolling(); } catch (e) {}
        return r;
      });
    }
    window.open(url, '_blank');
    return Promise.resolve({ ok: true, fallback: true });
  }

  /** 归一化：去掉符号空白，只留文字/数字，用来比文件名和标题 */
  function normText(s) {
    return String(s || '').toLowerCase()
      .replace(/[\s\u3000·・:：\-–—_'"“”‘’()（）\[\]【】!！?？,，.。~～]/g, '');
  }

  /** 二元组相似度（0~1） */
  function diceScore(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return a.indexOf(b) >= 0 || b.indexOf(a) >= 0 ? 0.9 : 0;
    var bag = {}, hit = 0;
    for (var i = 0; i < b.length - 1; i++) {
      var k = b.substr(i, 2);
      bag[k] = (bag[k] || 0) + 1;
    }
    for (var j = 0; j < a.length - 1; j++) {
      var t = a.substr(j, 2);
      if (bag[t]) { bag[t]--; hit++; }
    }
    return (2 * hit) / ((a.length - 1) + (b.length - 1));
  }

  /** 短标题（ExE / 月姫 这类）用「包含」会误伤别的作品（Baldr Force Exe 也含 exe），只认文件名主干 */
  function titleCoreText(name) {
    var t = String(name || '')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/【[^】]*】/g, ' ')
      .replace(/（[^）]*）/g, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\.(7z|zip|rar|apk|iso|tar\.gz|exe|torrent)$/i, ' ');
    return normText(t);
  }

  /** 站内搜索是模糊的：真红小站搜「千恋万花」能返回 40 条别的作品。按文件名和作品名做相关性过滤 */
  function titleRelevant(name, queries) {
    var n = normText(name);
    if (!n) return false;
    var core = null;
    for (var i = 0; i < queries.length; i++) {
      var q = normText(queries[i]);
      if (!q) continue;
      if (q.length <= 4) {
        // 短关键词只认文件名主干（去掉 [会社][日期] 与括号注释后）等于它 / 以它开头
        if (core === null) core = titleCoreText(name);
        if (core === q || core.indexOf(q) === 0) return true;
        continue;
      }
      if (n.indexOf(q) >= 0) return true;
      if (diceScore(n, q) >= 0.5) return true;
    }
    return false;
  }

  /** 把一组标题（中文名/日文名/英文名/别名）展开成站点能搜的关键词，去重后最多 10 个 */
  function siteQueries(list) {
    var out = [];
    (list || []).forEach(function (q) {
      if (q == null) return;
      var s = String(q).trim();
      if (!s || s === 'null' || s === 'undefined') return;
      siteQueryVariants(s).forEach(function (v) {
        if (v && out.indexOf(v) < 0) out.push(v);
      });
    });
    return out.slice(0, 14);
  }

  /** 站点搜索用的标题变体：千恋＊万花 → 千恋万花；ExE → E×E（真红小站里叫 E×E（エグゼ）） */
  function siteQueryVariants(q) {
    var out = [];
    function push(v) {
      v = String(v || '')
        .replace(/\u3000/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (v && out.indexOf(v) < 0) out.push(v);
    }
    function add(v) {
      v = String(v || '')
        .replace(/[＊*☆★×✕✖・･:：'"”“]/g, '')     // 千恋＊万花 → 千恋万花
        .replace(/\u3000/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (v && out.indexOf(v) < 0) out.push(v);
    }
    // 只留汉字/假名/字母数字：不管标题里塞了什么符号，都能还原成站里存的名字
    function bare(v) {
      return String(v || '').replace(/[^\u3040-\u30ff\u4e00-\u9fffA-Za-z0-9]/g, '');
    }
    var s = String(q || '').trim();
    push(q);
    add(q);
    if (/\s/.test(String(q || ''))) { add(String(q).replace(/\s+/g, '')); }
    add(String(q).replace(/[\uFF01-\uFF5E]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); }));
    // 短英文标题补「E×E」写法：VNDB 标题写 ExE，站点里收录的是 E×E（エグゼ）
    var mx = s.match(/^(.+?)[xX](.+)$/);
    if (mx && /^[A-Za-z0-9]+$/.test(mx[1] + mx[2]) && (mx[1] + mx[2]).length <= 6) push(mx[1] + '×' + mx[2]);
    if (/^[A-Za-z0-9]{2,6}$/.test(s)) {
      var x = '';
      for (var i = 0; i < s.length; i++) x += (i ? '×' : '') + s[i];
      push(x);
    }
    add(bare(q));
    var strippedQ = String(q).replace(/[（(【\[].*?[）)】\]]/g, '');
    var plainLen = String(q).replace(/[＊*☆★×✕✖・･:：'"”“\s\u3000]/g, '').length;
    var strippedLen = String(strippedQ).replace(/[＊*☆★×✕✖・･:：'"”“\s\u3000]/g, '').length;
    if (strippedQ !== String(q) && strippedLen >= 4 && strippedLen >= Math.ceil(plainLen * 0.7)) add(strippedQ);
    add(String(q).split(/[／\/·・\-–—〜〜～]/)[0]);
    return out.slice(0, 6);
  }

  // ---------- 资源结果缓存（6 小时内同一站点+关键词不重复请求）+ 带超时重试的 fetch ----------
  var RES_CACHE_TTL = 6 * 3600 * 1000;
  function resCacheKey(site, q) { return 'sz.res.' + site + ':' + q; }
  function resCacheGet(site, q) {
    try {
      var o = JSON.parse(localStorage.getItem(resCacheKey(site, q)) || 'null');
      if (o && Date.now() - o.t < RES_CACHE_TTL) return o.v;
    } catch (e) {}
    return null;
  }
  function resCachePut(site, q, v) {
    try { localStorage.setItem(resCacheKey(site, q), JSON.stringify({ t: Date.now(), v: v })); } catch (e) {}
  }
  function resCacheClear() {
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('sz.res.') === 0) keys.push(k);
      }
      keys.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
  }
  function fetchJsonRetry(url, opts) {
    function once() {
      return new Promise(function (resolve, reject) {
        var done = false;
        var timer = setTimeout(function () { if (!done) { done = true; reject(new Error('请求超时')); } }, 15000);
        fetch(url, opts || {}).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.json();
        }).then(function (j) {
          if (done) return;
          done = true; clearTimeout(timer); resolve(j);
        }, function (e) {
          if (done) return;
          done = true; clearTimeout(timer); reject(e);
        });
      });
    }
    return once().catch(function () { return once(); });
  }

  function renderShinnku(list, box, idx) {
    if (!box) return;
    // list 可以是「已经展开好的关键词数组」，也可以是单个标题
    var queries = Array.isArray(list) ? list : siteQueryVariants(String(list || ''));
    var use = idx == null ? 0 : idx;
    var q = queries[use] || '';
    if (!q) return;
    box.innerHTML = '<p class="hint">正在查真红小站…</p>';
    var ck = resCacheGet('shinnku', q);
    (ck ? Promise.resolve(ck) : fetchJsonRetry(RELAY_BASE + '/api/shinnku?q=' + encodeURIComponent(q)).then(function (jj) { resCachePut('shinnku', q, jj); return jj; }))
      .then(function (j) {
        if (j && j.error) throw new Error(j.error);
        var raw = (j && j.items) || [];
        // 只要文件名里真的含作品名（或高度相似）的，别把站里模糊搜出来的别的作品当结果
        var items = raw.filter(function (it) { return titleRelevant(it.name, queries); });
        if (!items.length && raw.length) {
          if (use + 1 < queries.length) { renderShinnku(queries, box, use + 1); return; }
          showSiteSec(box, false);
          box.innerHTML = '<p class="hint">真红小站里搜到 ' + raw.length + ' 条，但没有一条是「' + esc(q) + '」。' +
            '<a href="https://www.shinnku.com/search?q=' + encodeURIComponent(q) + '" target="_blank" rel="noopener">去站里搜</a></p>';
          return;
        }
        // 一个站只显示 2~3 个文件：PC / 模拟器 / 直装 各取一个，补丁最多 2 个
        var pick = [];
        ['pc', 'krkr', 'apk'].forEach(function (c) {
          for (var i = 0; i < items.length; i++) {
            if (items[i].category === c) { pick.push(items[i]); break; }
          }
        });
        var patches = items.filter(function (x) { return x.category === 'patch'; }).slice(0, 2);

        // 分类字段缺失/对不上时，按文件名自己挑，保证「有结果就一定看得到文件」
        if (!pick.length && items.length) {
          for (var k = 0; k < items.length && pick.length < 3; k++) {
            var cand = items[k];
            if (!cand || !cand.url) continue;
            cand.category = cand.category || 'auto';
            pick.push(cand);
          }
        }
        if (!pick.length && !patches.length) {
          if (use + 1 < queries.length) { renderShinnku(queries, box, use + 1); return; }
          showSiteSec(box, false);
          box.innerHTML = '<p class="hint">真红小站里没搜到「' + esc(q) + '」(' + items.length + ' 条原始结果)。' +
            '<a href="https://www.shinnku.com/search?q=' + encodeURIComponent(q) + '" target="_blank" rel="noopener">去站里搜</a></p>';
          return;
        }
        var html = '<p class="hint">命中 ' + items.length + ' 条</p>';
        pick.forEach(function (it) {
          html += '<div class="gal-file">' +
            '<span class="gal-file-tag">' + esc(SHINNKU_LABEL[it.category] || (typeof classifyFileName === 'function' ? classifyFileName(it.name) : '文件')) + '</span>' +
            '<span class="gal-file-name">' + esc(it.name) + '</span>' +
            '<span class="gal-file-size">' + esc(it.size) + '</span>' +
            '<button class="btn primary gal-file-btn" type="button" data-dl="1">下载</button>' +
            '</div>';
        });
        if (patches.length) {
          html += '<p class="hint" style="margin:6px 0 2px">补丁</p>';
          patches.forEach(function (it) {
            html += '<div class="gal-file">' +
              '<span class="gal-file-tag patch">补丁</span>' +
              '<span class="gal-file-name">' + esc(it.name) + '</span>' +
              '<span class="gal-file-size">' + esc(it.size) + '</span>' +
              '<button class="btn gal-file-btn" type="button" data-dl="1">下载</button>' +
              '</div>';
          });
        }
        box.innerHTML = html;
        showSiteSec(box, true);

        var all = pick.concat(patches);
        Array.prototype.forEach.call(box.querySelectorAll('[data-dl]'), function (btn, idx) {
          btn.addEventListener('click', function () {
            var it = all[idx];
            if (!it) return;
            btn.disabled = true;
            btn.textContent = '已加入…';
            nativeDownload(it.url, it.name)
              .then(function () {
                setStatus('已交给系统下载：' + it.name + '（通知栏看进度，文件在「下载」目录）');
                setTimeout(function () { btn.disabled = false; btn.textContent = '下载'; }, 1500);
              })
              .catch(function (e) {
                btn.disabled = false;
                btn.textContent = '下载';
                setStatus('下载失败：' + (e.message || e), true);
              });
          });
        });
      })
      .catch(function (e) {
        showSiteSec(box, true);
        box.innerHTML = '<p class="hint warn">真红小站查询失败：' + esc(e.message || e) + '（检查网络后可点「重新抓取」重试）</p>';
      });
  }

  // ---------- 稻荷GAL：直接出资源（中转解析） ----------
  var RELAY_BASE = 'https://suizhi-relay.pages.dev';
  var RELAY_FALLBACK = 'https://suizhi-image-fn.netlify.app';

  /** 网盘链接（百度/夸克/迅雷/UC/移动/阿里/蓝奏/123 等）：不要显示，只留直链 */
  function isPanUrl(u) {
    u = String(u || '').toLowerCase();
    if (!u) return false;
    return /pan\.(baidu|quark|xunlei)\.(com|cn)|yun\.139\.com|cloud\.189\.cn|aliyundrive\.com|alipan\.com|123pan\.com|1drv\.ms|lanzou[a-z]?\.com|drive\.uc\.cn|(^|\/\/)(www\.)?uc\.cn|mega\.nz|115\.com|mypikpak\.com|pikpak\.com|share\.mmyacg/.test(u);
  }
  var PAN_PROVIDERS = { baidu: 1, quark: 1, uc: 1, xunlei: 1, caiyun: 1, aliyun: 1, lanzou: 1, '123pan': 1, mega: 1, pikpak: 1, other: 1 };

  /** 直链的显示名：优先用文件名（URL 最后一段解码），否则用 域名+路径；不截断，完整显示 */
  function shortLinkLabel(u) {
    u = String(u || '');
    var base = '';
    try { base = decodeURIComponent(String(new URL(u).pathname || '').split('/').pop() || ''); } catch (e) {}
    if (base && base !== '/') return base;
    try {
      var x = new URL(u);
      return x.hostname + (x.pathname === '/' ? '' : x.pathname);
    } catch (e) {}
    return u;
  }

  function inariItemsHtml(detail, queries) {
    if (!detail || !detail.items || !detail.items.length) {
      return '<p class="hint">这个作品在稻荷GAL 上没解析到可下载的资源（可能资源是登录/积分才能看）。</p>';
    }
    var items = detail.items.slice();
    // 稻荷GAL 偶尔也会把别的作品的文件带出来：能匹配上作品名的优先
    if (queries && queries.length) {
      var rel = items.filter(function (it) { return titleRelevant(it.title, queries); });
      if (rel.length) items = rel;
    }
    // 只留非网盘链接（网盘资源不显示）
    items = items.map(function (it) {
      var links = (it.links || []).filter(function (u) { return u && !isPanUrl(u); });
      return links.length ? Object.assign({}, it, { links: links }) : null;
    }).filter(Boolean);
    if (!items.length) return '<p class="hint">稻荷GAL 上只有网盘资源（网盘不显示）。</p>';
    detail = Object.assign({}, detail, { items: items });
    var html = '';
    var topInari = pickTopFiles(detail.items, function (it) {
      var n = (it.type || '') + ' ' + (it.title || '');
      if (/补丁|patch/i.test(n)) return 'patch';
      if (/apk|直装/i.test(n)) return 'apk';
      if (/krkr|模拟器|ons/i.test(n)) return 'krkr';
      return 'pc';
    });
    pickedList(topInari).forEach(function (it) {
      var meta = [it.type, it.size, it.downloads ? '下载 ' + it.downloads : ''].filter(Boolean).join(' · ');
      var cat = /补丁|patch/i.test((it.type || '') + it.title) ? 'patch'
        : (/apk|直装/i.test((it.type || '') + it.title) ? 'apk'
        : (/krkr|模拟器|ons/i.test((it.type || '') + it.title) ? 'krkr' : 'pc'));
      var label = cat === 'patch' ? '补丁' : (cat === 'apk' ? '直装' : (cat === 'krkr' ? '模拟器' : 'PC'));
      var direct = it.links && it.links[0] && /\.(7z|zip|rar|apk|iso|tar\.gz)(\?|$)/i.test(it.links[0]);
      html += '<div class="gal-file">' +
        '<span class="gal-file-tag' + (cat === 'patch' ? ' patch' : '') + '">' + esc(label) + '</span>' +
        '<span class="gal-file-name">' + esc(it.title) + '</span>' +
        '<span class="gal-file-size">' + esc(meta) + '</span>' +
        (direct
          ? '<button class="btn primary gal-file-btn" type="button" data-idl="' + esc(it.links[0]) + '" data-iname="' + esc(it.title) + '">下载</button>'
          : '<a class="btn gal-file-btn" href="' + esc(it.links[0]) + '" target="_blank" rel="noopener">打开</a>') +
        '</div>';
      if (it.passwords && it.passwords.length) {
        html += '<p class="hint">解压/提取码：' + esc(it.passwords.join(' / ')) + '</p>';
      }
    });
    return html;
  }

  /** 稻荷GAL 里如果是真·文件直链，就用系统下载；网盘链接照旧点开 */
  function bindInariDownloads(scope) {
    if (!scope) return;
    Array.prototype.forEach.call(scope.querySelectorAll('[data-idl]'), function (b) {
      if (b.dataset.bound) return;
      b.dataset.bound = '1';
      b.addEventListener('click', function () {
        var url = b.getAttribute('data-idl');
        var name = b.getAttribute('data-iname') || '';
        if (!url) return;
        b.disabled = true;
        b.textContent = '已加入…';
        nativeDownload(url, name)
          .then(function () {
            setStatus('已交给系统下载：' + name);
            setTimeout(function () { b.disabled = false; b.textContent = '下载'; }, 1500);
          })
          .catch(function (e) {
            b.disabled = false;
            b.textContent = '下载';
            setStatus('下载失败：' + (e.message || e), true);
          });
      });
    });
  }

  function renderInari(list, box, idx) {
    if (!box) return;
    var queries = Array.isArray(list) ? list : siteQueryVariants(String(list || ''));
    var use = idx == null ? 0 : idx;
    var q = queries[use] || '';
    if (!q) return;
    box.innerHTML = '<p class="hint">正在查稻荷GAL…</p>';
    var url = RELAY_BASE + '/api/inari?q=' + encodeURIComponent(q);
    var ck = resCacheGet('inari', q);
    (ck ? Promise.resolve(ck) : fetchJsonRetry(url).then(function (jj) { resCachePut('inari', q, jj); return jj; }))
      .then(function (j) {
        if (j && j.error) throw new Error(j.error);
        if (!j || !j.results || !j.results.length) {
          if (use + 1 < queries.length) { renderInari(queries, box, use + 1); return; }
          showSiteSec(box, false);
          box.innerHTML = '<p class="hint">稻荷GAL 里没搜到「' + esc(q) + '」。' +
            '<a href="https://inarigal.com/?search=' + encodeURIComponent(q) + '" target="_blank" rel="noopener">去站里搜</a></p>';
          return;
        }
        // 只统计能直链下载的资源；只有网盘资源的也当没搜到（不显示站名）
        var hasInariItems = !!(j.detail && j.detail.items && j.detail.items.some(function (it) {
          return it && (it.links || []).some(function (u) { return u && !isPanUrl(u); });
        }));
        if (!hasInariItems) {
          showSiteSec(box, false);
          if (use + 1 < queries.length) { renderInari(queries, box, use + 1); return; }
          return;
        }
        showSiteSec(box, true);
        var html = '<div class="gal-tags gal-inari-picks">';
        j.results.slice(0, 6).forEach(function (r, i) {
          html += '<button class="gal-tag gal-inari-pick" type="button" data-iid="' + esc(r.id) + '">' +
            esc(r.name || ('#' + r.id)) + '</button>';
        });
        html += '</div>';
        html += '<div id="gal-inari-items">' + inariItemsHtml(j.detail, queries) + '</div>';
        box.innerHTML = html;

        bindInariDownloads(box);
        Array.prototype.forEach.call(box.querySelectorAll('[data-iid]'), function (b) {
          b.addEventListener('click', function () {
            var id = b.getAttribute('data-iid');
            var itemsBox = box.querySelector('#gal-inari-items');
            if (!id || !itemsBox) return;
            itemsBox.innerHTML = '<p class="hint">读取资源…</p>';
            var dck = resCacheGet('inari', 'id:' + id);
            (dck ? Promise.resolve(dck) : fetchJsonRetry(RELAY_BASE + '/api/inari?id=' + encodeURIComponent(id)).then(function (dd) { resCachePut('inari', 'id:' + id, dd); return dd; }))
              .then(function (d) {
                itemsBox.innerHTML = inariItemsHtml(d, queries);
                bindInariDownloads(itemsBox);
              })
              .catch(function (e) {
                itemsBox.innerHTML = '<p class="hint warn">读取失败：' + esc(e.message || e) + '</p>';
              });
          });
        });
      })
      .catch(function (e) {
        showSiteSec(box, true);
        box.innerHTML = '<p class="hint warn">稻荷GAL 查询失败：' + esc(e.message || e) + '（检查网络后可点「重新抓取」重试）</p>';
      });
  }

  // ---------- 一起萌 LetMoe：公开 API，直接出资源（直链 / 网盘 + 提取码） ----------
  var LETMOE = 'https://www.letmoe.com';
  var LETMOE_PROVIDER = {
    direct: '直链', baidu: '百度网盘', quark: '夸克', uc: 'UC网盘', xunlei: '迅雷', caiyun: '移动云盘',
    aliyun: '阿里云盘', lanzou: '蓝奏云', '123pan': '123云盘', other: '其他链接',
  };

  /** 原生 GET 拿 JSON（插件 httpGet 不受 CORS 限制）；网页端退回 fetch */
  function nativeGetJson(url) {
    var C = window.Capacitor;
    var P = C && C.Plugins && C.Plugins.ScreenLingo;
    if (P && P.httpGet) {
      return P.httpGet({ url: url }).then(function (r) {
        var st = (r && r.status) || 0;
        var body = (r && r.body) || '';
        if (st >= 400) throw new Error('HTTP ' + st);
        try { return JSON.parse(body); } catch (e) { throw new Error('返回的不是 JSON'); }
      });
    }
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function letmoeMirrorUrl(m) {
    var u = String((m && (m.url_or_s3_key || m.url)) || '');
    if (!u) return '';
    try { return new URL(u).href; } catch (e) { return u; }
  }

  function renderLetmoe(list, box, idx) {
    if (!box) return;
    var queries = Array.isArray(list) ? list : siteQueryVariants(String(list || ''));
    var use = idx == null ? 0 : idx;
    var q = queries[use] || '';
    if (!q) return;
    box.innerHTML = '<p class="hint">正在查一起萌 LetMoe…</p>';
    var lck = resCacheGet('letmoe', q);
    (lck ? Promise.resolve(lck) : nativeGetJson(LETMOE + '/api/v1/search?type=game&q=' + encodeURIComponent(q) + '&content_limit=all').then(function (jj) { resCachePut('letmoe', q, jj); return jj; }))
      .then(function (j) {
        var items = (j && j.data && j.data.items) || [];
        var rel = items.filter(function (it) { return it && titleRelevant(it.name, queries); });
        var pick = rel.length ? rel[0] : (items.length ? items[0] : null);
        if (!pick) {
          if (use + 1 < queries.length) { renderLetmoe(queries, box, use + 1); return; }
          showSiteSec(box, false);
          return;
        }
        return nativeGetJson(LETMOE + '/api/v1/games/' + encodeURIComponent(pick.work_id) + '/resources?content_limit=all')
          .then(function (rj) {
            var res = (rj && rj.data && rj.data.items) || [];
            res = res.filter(function (it) {
              return it && !it.download_blocked_at && !it.download_blocked_by_owner;
            }).slice(0, 5);
            if (!res.length) {
              if (use + 1 < queries.length) { renderLetmoe(queries, box, use + 1); return; }
              showSiteSec(box, false);
              return;
            }
            // 并行取各个资源的真实下载源（快一点，慢网也不会拖成一串）
            var jobs = res.map(function (it) {
              return nativeGetJson(LETMOE + '/api/v1/resources/' + encodeURIComponent(it.id) + '/reveal?content_limit=all')
                .then(function (vj) {
                  var mirrors = ((vj && vj.data && vj.data.mirrors) || []).filter(function (m) {
                    if (!m) return false;
                    var u = letmoeMirrorUrl(m);
                    // 只显示直链；网盘链接（百度/夸克/迅雷/UC/移动…）不显示
                    return u && !isPanUrl(u);
                  });
                  return mirrors.length ? { it: it, mirrors: mirrors } : null;
                })
                .catch(function () { return null; });
            });
            return Promise.all(jobs).then(function (arr) {
              var found = arr.filter(Boolean);
              if (!found.length) {
                if (use + 1 < queries.length) { renderLetmoe(queries, box, use + 1); return; }
                showSiteSec(box, false);
                return;
              }
              var html = '<p class="hint">找到 ' + found.length + ' 个直链资源</p>';
              found.forEach(function (row) {
                var it = row.it;
                var meta = [it.file_size_text, (it.platform || []).join(' / '), it.version_label].filter(Boolean).join(' · ');
                html += '<div class="gal-file">' +
                  '<span class="gal-file-tag">' + esc(it.resource_type === 'patch' ? '补丁' : '游戏') + '</span>' +
                  '<span class="gal-file-name">' + esc(it.title || it.game_name || pick.name) + '</span>' +
                  '<span class="gal-file-size">' + esc(meta) + '</span>' +
                  '</div>';
                row.mirrors.forEach(function (m) {
                  var u = letmoeMirrorUrl(m);
                  var label = LETMOE_PROVIDER[m.provider] || (m.kind === 's3' || m.kind === 'direct' ? '直链' : (m.provider || '链接'));
                  var pwd = m.extract_code || ((/[?&]pwd=([A-Za-z0-9]+)/.exec(u) || [])[1] || '');
                  var isFile = /\.(7z|zip|rar|apk|iso|tar\.gz)(\?|$)/i.test(u);
                  html += '<div class="gal-file gal-file-sub">' +
                    '<span class="gal-file-tag">' + esc(label) + '</span>' +
                    '<a class="gal-file-link" href="' + esc(u) + '" target="_blank" rel="noopener" title="' + esc(u) + '">' + esc(shortLinkLabel(u)) + '</a>' +
                    (pwd ? '<span class="gal-file-size">提取码 ' + esc(pwd) + '</span>' : '') +
                    (isFile ? '<button class="btn primary gal-file-btn" type="button" data-lm-dl="1" data-url="' + esc(u) + '" data-name="' + esc(it.title || '') + '">下载</button>' : '') +
                    '</div>';
                });
              });
              box.innerHTML = html;
              showSiteSec(box, true);
              Array.prototype.forEach.call(box.querySelectorAll('[data-lm-dl]'), function (btn) {
                btn.addEventListener('click', function () {
                  var u = btn.getAttribute('data-url');
                  var nm = btn.getAttribute('data-name') || '';
                  if (!u) return;
                  btn.disabled = true;
                  btn.textContent = '已加入…';
                  nativeDownload(u, nm)
                    .then(function () {
                      setStatus('已交给系统下载：' + nm);
                      setTimeout(function () { btn.disabled = false; btn.textContent = '下载'; }, 1500);
                    })
                    .catch(function (e) {
                      btn.disabled = false;
                      btn.textContent = '下载';
                      setStatus('下载失败：' + (e.message || e), true);
                    });
                });
              });
            });
          });
      })
      .catch(function (e) {
        if (use + 1 < queries.length) { renderLetmoe(queries, box, use + 1); return; }
        showSiteSec(box, true);
        box.innerHTML = '<p class="hint warn">一起萌 LetMoe 查询失败：' + esc((e && e.message) || e || '网络错误') + '（检查网络后可点「重新抓取」重试）</p>';
      });
  }

  // ---------- 鲲 Galgame 补丁（moyu.moe）：公开 API，补丁/存档（网盘 + 直链） ----------
  var MOYU = 'https://www.moyu.moe';
  var MOYU_TYPE = { fix: '修正', manual: '汉化', other: '其他', save: '存档' };

  function renderMoyu(list, box, idx) {
    if (!box) return;
    var queries = Array.isArray(list) ? list : siteQueryVariants(String(list || ''));
    var use = idx == null ? 0 : idx;
    var q = queries[use] || '';
    if (!q) return;
    box.innerHTML = '<p class="hint">正在查鲲 Galgame 补丁…</p>';
    var mck = resCacheGet('moyu', q);
    (mck ? Promise.resolve(mck) : nativeGetJson(MOYU + '/api/v1/search?keywords=' + encodeURIComponent(q) + '&type=resource&page=1&limit=12').then(function (jj) { resCachePut('moyu', q, jj); return jj; }))
      .then(function (j) {
        var items = (j && j.data && j.data.items) || [];
        var rel = items.filter(function (it) { return it && titleRelevant(it.name, queries); }).slice(0, 6);
        if (!rel.length) {
          if (use + 1 < queries.length) { renderMoyu(queries, box, use + 1); return; }
          showSiteSec(box, false);
          return;
        }
        var out = [];
        return Promise.all(rel.map(function (it) {
          return nativeGetJson(MOYU + '/api/v1/resource/' + encodeURIComponent(it.id))
            .then(function (dj) {
              var r = (dj && dj.data && dj.data.resource) || {};
              var content = String(r.content || '').trim();
              var urls = [];
              var re = /https?:\/\/[^\s"'<>]+/g;
              var m;
              while ((m = re.exec(content))) urls.push(m[0]);
              urls = urls.map(function (x) { try { return new URL(x).href; } catch (e) { return x; } });
              // 只显示直链；网盘链接不显示
              urls = urls.filter(function (x) { return x && !isPanUrl(x); });
              if (!urls.length && r.s3_key) {
                urls.push('https://oss.moyu.moe/' + String(r.s3_key).split('/').map(encodeURIComponent).join('/'));
              }
              if (urls.length) out.push({ it: it, r: r, urls: urls });
            })
            .catch(function () {});
        })).then(function () {
          if (!out.length) {
            if (use + 1 < queries.length) { renderMoyu(queries, box, use + 1); return; }
            showSiteSec(box, false);
            return;
          }
          var html = '<p class="hint">找到 ' + out.length + ' 个补丁资源</p>';
          out.forEach(function (row) {
            var r = row.r;
            var types = (r.type || []).map(function (t) { return MOYU_TYPE[t] || t; }).join(' / ');
            var meta = [r.size, types, (r.platform || []).join(' / ')].filter(Boolean).join(' · ');
            var isSave = (r.type || []).indexOf('save') >= 0;
            html += '<div class="gal-file">' +
              '<span class="gal-file-tag">' + esc(isSave ? '存档' : '补丁') + '</span>' +
              '<span class="gal-file-name">' + esc(r.name || row.it.name || '') + '</span>' +
              '<span class="gal-file-size">' + esc(meta) + '</span>' +
              '</div>';
            row.urls.forEach(function (u) {
              var isFile = /\.(7z|zip|rar|apk|iso|tar\.gz)(\?|$)/i.test(u);
              var host = '';
              try { host = new URL(u).hostname || ''; } catch (e) {}
              var label = /moyu\.moe$/i.test(host) ? '直链'
                : (/baidu/i.test(host) ? '百度网盘'
                : (/quark/i.test(host) ? '夸克'
                : (/yun\.139/i.test(host) ? '移动云盘'
                : (/lanzou/i.test(host) ? '蓝奏云' : '链接'))));
              html += '<div class="gal-file gal-file-sub">' +
                '<span class="gal-file-tag">' + esc(label) + '</span>' +
                '<a class="gal-file-link" href="' + esc(u) + '" target="_blank" rel="noopener" title="' + esc(u) + '">' + esc(shortLinkLabel(u)) + '</a>' +
                (r.code ? '<span class="gal-file-size">提取码 ' + esc(r.code) + '</span>' : '') +
                (isFile ? '<button class="btn primary gal-file-btn" type="button" data-my-dl="1" data-url="' + esc(u) + '" data-name="' + esc(r.name || '') + '">下载</button>' : '') +
                '</div>';
            });
            if (r.password) html += '<p class="hint">解压密码：' + esc(r.password) + '</p>';
          });
          box.innerHTML = html;
          showSiteSec(box, true);
          Array.prototype.forEach.call(box.querySelectorAll('[data-my-dl]'), function (btn) {
            btn.addEventListener('click', function () {
              var u = btn.getAttribute('data-url');
              var nm = btn.getAttribute('data-name') || '';
              if (!u) return;
              btn.disabled = true;
              btn.textContent = '已加入…';
              nativeDownload(u, nm)
                .then(function () {
                  setStatus('已交给系统下载：' + nm);
                  setTimeout(function () { btn.disabled = false; btn.textContent = '下载'; }, 1500);
                })
                .catch(function (e) {
                  btn.disabled = false;
                  btn.textContent = '下载';
                  setStatus('下载失败：' + (e.message || e), true);
                });
            });
          });
        });
      })
      .catch(function (e) {
        if (use + 1 < queries.length) { renderMoyu(queries, box, use + 1); return; }
        showSiteSec(box, true);
        box.innerHTML = '<p class="hint warn">鲲 Galgame 补丁查询失败：' + esc((e && e.message) || e || '网络错误') + '（检查网络后可点「重新抓取」重试）</p>';
      });
  }

  /** 抓完一轮后把「哪些站这次没查成」汇总到下载区提示里（跨站诊断：不再静默当没搜到） */
  function summarizeDlSites() {
    var hint = document.getElementById('gal-dl-hint');
    if (!hint) return;
    var base = '只显示直链资源（网盘链接不显示）；没列出来就是暂时没搜到。';
    var names = [];
    Array.prototype.forEach.call(document.querySelectorAll('#gal-dl .gal-site-sec'), function (sec) {
      if (sec.hidden) return;
      if (sec.querySelector('.hint.warn')) {
        var h4 = sec.querySelector('h4');
        names.push(h4 ? h4.textContent : '下载站');
      }
    });
    if (names.length) hint.innerHTML = esc(base) + '<br><span class="hint warn">这些站点这次没查成：' + esc(names.join('、')) + '（检查网络后可点「重新抓取」重试）</span>';
    else hint.textContent = base;
  }

  /** 下载站区块：有下载链接才显示网站名（标题 + 内容），没搜到就整块藏着 */
  function showSiteSec(box, on) {
    if (!box || !box.closest) return;
    var sec = box.closest('.gal-site-sec');
    if (sec) sec.hidden = !on;
  }

  // ---------- 渲染 ----------
  function renderList(items) {
    // 详情页可能把列表藏起来了（openDetail），这里统一放出来，避免搜完还是一片空白
    // 详情那一屏要一起从返回栈里摘掉，否则按返回会退到一个看不见的详情
    if (detailOpen && window.szCloseScreen) {
      try { window.szCloseScreen('vn'); } catch (e) {}
    }
    detailOpen = false;
    if (listEl) listEl.hidden = false;
    if (!items.length) {
      listEl.innerHTML = '<p class="hint">没搜到。试试日文原名、英文名，或者 VNDB ID（例如 v19073）。</p>';
      detailEl.hidden = true;
      return;
    }
    var html = '<div class="gal-cards">';
    var myRecs = galListAll();
    items.forEach(function (it) {
      var dev = (it.developers && it.developers.length ? zhBrand(it.developers[0].name) : '') || '';
      var rec = myRecs[it.id];
      var badge = rec && rec.status
        ? '<span class="gal-card-badge">' + esc(GAL_STATUS_LABEL[rec.status] || '') + (rec.rating ? ' · ' + rec.rating + ' 星' : '') + '</span>'
        : '';
      html +=
        '<button class="gal-card" type="button" data-vn="' + esc(it.id) +
        '" data-title="' + esc(it.alttitle || it.title || '') + '" data-title2="' + esc(it.title || '') + '">' +
        (it.image && it.image.url
          ? '<img decoding="async" loading="lazy" src="' + esc(imgProxy(it.image.url)) + '" alt="">'
          : '<span class="gal-noimg">?</span>') +
        '<span class="gal-card-body">' +
        '<b>' + esc((function () {
          var n = zhName(it);
          return n.zh || it.title || it.alttitle || '';
        })()) + '</b>' + badge +
        (it.alttitle && it.alttitle !== it.title ? '<i>' + esc(it.alttitle) + '</i>' : '') +
        '<small>' +
        esc([dev, it.released || '', it.rating ? '评分 ' + Number(it.rating).toFixed(1) : ''].filter(Boolean).join(' · ')) +
        '</small>' +
        '<em class="gal-card-price" data-price="pending">…</em>' +
        '</span></button>';
    });
    html += '</div>';
    listEl.innerHTML = html;
    detailEl.hidden = true;
    Array.prototype.forEach.call(listEl.querySelectorAll('[data-vn]'), function (b) {
      b.addEventListener('click', function () {
        openDetail(b.getAttribute('data-vn'));
      });
    });

    // 每张卡异步补一个人民币价格：只在卡片进入视口时才查（否则一次 40 个请求会卡好几秒）
    function fillCardPrice(card) {
      if (!card || card.dataset.priceDone) return;
      card.dataset.priceDone = '1';
      var names = [card.getAttribute('data-title'), card.getAttribute('data-title2')].filter(Boolean);
      steamLookup(names)
        .then(function (hit) {
          var el = card.querySelector('.gal-card-price');
          if (!el) return;
          if (hit && hit.finalPrice > 0) {
            el.textContent = money(hit.finalPrice);
            el.title = 'Steam：' + hit.name;
          } else {
            el.textContent = '';
            el.hidden = true;
          }
        })
        .catch(function () {});
    }

    var cards = Array.prototype.slice.call(listEl.querySelectorAll('.gal-card'));
    if (window.IntersectionObserver) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) {
            io.unobserve(en.target);
            fillCardPrice(en.target);
          }
        });
      }, { rootMargin: '200px' });
      cards.forEach(function (c) { io.observe(c); });
      cards.slice(0, 4).forEach(fillCardPrice);
    } else {
      cards.slice(0, 8).forEach(fillCardPrice);
    }

    // eslint-disable-next-line no-unused-vars
    Array.prototype.forEach.call([], function (card) {
      var names = [card.getAttribute('data-title'), card.getAttribute('data-title2')].filter(Boolean);
      steamLookup(names)
        .then(function (hit) {
          var el = card.querySelector('.gal-card-price');
          if (!el) return;
          if (hit && hit.finalPrice > 0) {
            el.textContent = money(hit.finalPrice);
            el.title = 'Steam：' + hit.name;
          } else {
            el.textContent = '';
            el.hidden = true;
            el.removeAttribute('data-price');
          }
        })
        .catch(function () {
          var el = card.querySelector('.gal-card-price');
          if (el) el.textContent = '';
        });
    });
    // 链接里带 &galopen=1 时自动展开第一个
    try {
      if (/[?&]galopen=1/.test(location.search) && !window.__galAutoOpened) {
        window.__galAutoOpened = true;
        openDetail(items[0].id);
      }
    } catch (e) {}
  }

  function cleanDescription(text) {
    var s = String(text || '');
    s = s.replace(/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/g, '$2 ($1)');
    s = s.replace(/\[\/?(b|i|u|s|quote|spoiler|code|raw)\]/g, '');
    s = s.replace(/\[spoiler\][\s\S]*?\[\/spoiler\]/g, '');
    s = s.replace(/\n{3,}/g, '\n\n');
    return s.trim();
  }

  // ---------- 详情页：自己是一屏，返回 / × 都回到「点进来之前那一屏」 ----------
  var detailOpen = false;

  function detailBarHTML() {
    return '<div class="view-bar">' +
      '<button class="btn ghost view-back" type="button" data-galback="vn">← 返回</button>' +
      '<button class="view-x" type="button" data-galback="vn" title="关闭" aria-label="关闭">×</button>' +
      '</div>';
  }

  function showDetailScreen() {
    var gal = document.getElementById('gal-page');
    var rep = document.getElementById('report-page');
    if (gal) gal.hidden = false;
    if (rep) rep.hidden = true;
    if (brandPanel) brandPanel.hidden = true;
    if (brandView) brandView.hidden = true;
    if (brandOv) brandOv.hidden = true;
    if (listEl) listEl.hidden = true;
    detailEl.hidden = false;
    try { window.scrollTo(0, 0); } catch (e) {}
  }

  function hideDetailScreen() {
    // 只是被上一层盖住：内容留着，回来还是原样
    detailEl.hidden = true;
  }

  function destroyDetailScreen() {
    detailEl.hidden = true;
    detailEl.innerHTML = '';
    detailOpen = false;
    detailSeq++;   // 关掉后，还在路上的旧响应不要往空壳里写
  }

  var detailSeq = 0;

  function openDetail(id) {
    var seq = ++detailSeq;
    // 详情是返回栈里的一层：从会社浮层进来，返回就回会社浮层；从周报进来就回周报。
    if (!detailOpen && window.szOpenScreen) {
      detailOpen = true;
      window.szOpenScreen('vn', showDetailScreen, hideDetailScreen, destroyDetailScreen);
    } else {
      showDetailScreen();
    }
    detailEl.innerHTML = detailBarHTML() + '<p class="hint">读取作品资料…</p>';
    vndbDetail(id)
      .then(function (vn) {
        if (seq !== detailSeq) return;   // 已经点了别的作品，丢掉这次的旧响应
        if (!vn) throw new Error('没读到作品资料');
        return renderDetail(vn);
      })
      .catch(function (e) {
        if (seq !== detailSeq) return;
        detailEl.innerHTML = detailBarHTML() + '<p class="hint warn">读取失败：' + esc(e.message || e) + '</p>';
      });
  }

  // ---------- 作品库：我的清单（想玩 / 在玩 / 玩过 + 评分，本地保存） ----------
  // ★ 每个用户单独一份：未登录用 guest，登录后用 u:<账号>（和账号云同步、其他账号互不相通）
  var GAL_STATUS_LABEL = { want: '想玩', playing: '在玩', done: '玩过', allclear: '全线通关' };
  function galScope() {
    try {
      var a = JSON.parse(localStorage.getItem('steam-lows.account') || 'null');
      if (a && a.token && a.user && a.user.account) return 'u:' + a.user.account;
    } catch (e) {}
    return 'guest';
  }
  function galListStorageKey() { return 'steam-lows.galList.' + galScope(); }
  function galListAll() {
    var o = lsGetJson(galListStorageKey());
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  }
  function galListSave(all) {
    lsSetJson(galListStorageKey(), all);
    try { if (window.szCloudPushSoon) window.szCloudPushSoon(); } catch (e) {}
  }
  function galVnInfo(vn, mainTitle) {
    var dev = '';
    try { if (vn.developers && vn.developers.length) dev = zhBrand(vn.developers[0].name || '') || vn.developers[0].name || ''; } catch (e) {}
    return {
      id: String(vn.id),
      title: vn.title || '',
      zh: mainTitle || vn.title || '',
      cover: vn.image && vn.image.url ? vn.image.url : '',
      dev: dev,
    };
  }
  function galFmtDay(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    return (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate();
  }
  function galDateValue(ts) {
    if (!ts) return '';
    var d = new Date(Number(ts));
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function galDateTs(v) {
    if (!v) return 0;
    var t = new Date(String(v) + 'T12:00:00').getTime();
    return isNaN(t) ? 0 : t;
  }
  function galSetStatus(vn, mainTitle, status) {
    var all = galListAll();
    var id = String(vn.id);
    if (!status) {
      delete all[id];
      galListSave(all);
      return;
    }
    var old = all[id] || {};
    var info = galVnInfo(vn, mainTitle);
    var now = Date.now();
    var item = {
      id: info.id, title: info.title, zh: info.zh, cover: info.cover, dev: old.dev || info.dev || '',
      status: status, rating: old.rating || 0, note: old.note || '',
      progress: old.progress || 0, rounds: old.rounds || 0, hours: old.hours || 0,
      startedAt: old.startedAt || 0, finishedAt: old.finishedAt || 0,
      addedAt: old.addedAt || old.at || now,
      at: old.at || now, updatedAt: now,
    };
    if (status === 'playing' && !item.startedAt) item.startedAt = now;
    if ((status === 'done' || status === 'allclear') && !item.finishedAt) item.finishedAt = now;
    all[id] = item;
    galListSave(all);
  }
  function galSetRating(vn, mainTitle, n) {
    var all = galListAll();
    var id = String(vn.id);
    var old = all[id];
    if (!old) {
      if (!n) return;
      galSetStatus(vn, mainTitle, 'want');
      old = all[id] = galListAll()[id];
      if (!old) return;
    }
    old.rating = (old.rating === n) ? 0 : n;   // 再点一次同一颗星取消
    old.addedAt = old.addedAt || old.at || Date.now();
    old.updatedAt = Date.now();
    galListSave(all);
  }
  function galSetNote(vn, mainTitle, note) {
    var all = galListAll();
    var id = String(vn.id);
    var old = all[id];
    if (!old) {
      galSetStatus(vn, mainTitle, 'playing');
      old = all[id] = galListAll()[id];
      if (!old) return;
    }
    old.note = String(note || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    old.addedAt = old.addedAt || old.at || Date.now();
    old.updatedAt = Date.now();
    galListSave(all);
  }
  function renderMyListBtns(vn, mainTitle) {
    var box = document.getElementById('gal-mylist-btns');
    if (!box) return;
    function paint() {
      var it = galListAll()[String(vn.id)] || null;
      var st = it && it.status ? it.status : '';
      var html = '<div class="tr-actions gal-list-btns">' +
        [['want', '想玩'], ['playing', '在玩'], ['done', '玩过'], ['allclear', '全线通关']].map(function (x) {
          return '<button class="btn ' + (st === x[0] ? 'primary' : 'ghost') + ' gal-list-btn" type="button" data-galstatus="' + x[0] + '">' + x[1] + '</button>';
        }).join(' ') +
        (st ? ' <button class="btn ghost gal-list-btn" type="button" data-galstatus="">移除</button>' : '') +
        '</div>' +
        (it
          ? '<div class="gal-date-row"><label>开始时间 <input type="date" data-galdate="startedAt" value="' + esc(galDateValue(it.startedAt)) + '"></label>' +
            '<label>玩过时间 <input type="date" data-galdate="finishedAt" value="' + esc(galDateValue(it.finishedAt)) + '"></label>' +
            '<span class="hint">不改就用默认（加入时自动记录）</span></div>' +
            '<div class="gal-date-row"><label>进度 <input type="number" min="0" max="100" data-galfield="progress" value="' + esc(it.progress || 0) + '">%</label>' +
            '<label>周目 <input type="number" min="0" max="99" data-galfield="rounds" value="' + esc(it.rounds || 0) + '"></label>' +
            '<label>时长 <input type="number" min="0" step="0.5" data-galfield="hours" value="' + esc(it.hours || 0) + '">小时</label></div>'
          : '') +
        '<p class="hint">评分和通关感想在下面「评分与通关感想」里写，所有人可见。</p>';
      box.innerHTML = html;
      Array.prototype.forEach.call(box.querySelectorAll('[data-galstatus]'), function (b) {
        b.addEventListener('click', function () {
          galSetStatus(vn, mainTitle, b.getAttribute('data-galstatus'));
          paint();
          setStatus(b.getAttribute('data-galstatus') ? '已加入我的清单：' + GAL_STATUS_LABEL[b.getAttribute('data-galstatus')] : '已从我的清单移除');
        });
      });
      Array.prototype.forEach.call(box.querySelectorAll('[data-galdate]'), function (inp) {
        inp.addEventListener('change', function () {
          var all = galListAll();
          var id = String(vn.id);
          var cur = all[id];
          if (!cur) return;
          cur[inp.getAttribute('data-galdate')] = galDateTs(inp.value);
          cur.addedAt = cur.addedAt || cur.at || Date.now();
          cur.updatedAt = Date.now();
          galListSave(all);
          setStatus('时间已保存');
        });
      });
      Array.prototype.forEach.call(box.querySelectorAll('[data-galfield]'), function (inp) {
        inp.addEventListener('change', function () {
          var all = galListAll();
          var id = String(vn.id);
          var cur = all[id];
          if (!cur) return;
          var f = inp.getAttribute('data-galfield');
          var v = Number(inp.value || 0) || 0;
          if (f === 'progress') v = Math.max(0, Math.min(100, Math.round(v)));
          if (f === 'rounds') v = Math.max(0, Math.min(99, Math.round(v)));
          cur[f] = v;
          cur.updatedAt = Date.now();
          galListSave(all);
          setStatus('已保存');
        });
      });
    }
    paint();
  }

  // ---------- 作品库：公开评分 / 通关感想（所有人可见，走中转 /api/gal/reviews） ----------
  function galReviewBoxHTML(vnId) {
    return '<div class="gal-review">' +
      '<div class="gal-review-head"><b>大家的评分</b><span class="hint" id="gal-review-avg"></span></div>' +
      '<div class="hint" id="gal-review-dist" style="font-size:12px"></div>' +
      '<div class="gal-review-mine" id="gal-review-mine">' +
      '<div class="gal-stars" id="gal-review-stars">评分：' + [1,2,3,4,5].map(function (n) {
        return '<button class="gal-star" type="button" data-greview-rate="' + n + '" aria-label="' + n + '星">★</button>';
      }).join('') + '</div>' +
      '<div class="gal-note-row"><input class="gal-note-input" id="gal-review-note" type="text" maxlength="500" placeholder="写通关感想（最多 500 字，所有人可见）">' +
      '<label class="gal-anon"><input type="checkbox" id="gal-review-anon"> 匿名发送</label>' +
      '<button class="btn ghost gal-note-btn" type="button" id="gal-review-save">发布</button>' +
      '<button class="btn ghost gal-note-btn" type="button" id="gal-review-withdraw" hidden>撤回重发</button></div>' +
      '<p class="hint" id="gal-review-msg"></p></div>' +
      '<div id="gal-review-list" class="gal-review-list"><p class="hint">读取中…</p></div>' +
      '</div>';
  }
  function bindGalReview(vn) {
    var box = document.getElementById('gal-review-box');
    if (!box) return;
    var vnId = String(vn.id);
    var stateRv = { rating: 0, note: '', loaded: false, anon: false };
    function acc() {
      try { var a = JSON.parse(localStorage.getItem('steam-lows.account') || 'null'); return a && a.token ? a : null; } catch (e) { return null; }
    }
    async function saveReview(extra) {
      var a = acc();
      if (!a) { var m = document.getElementById('gal-review-msg'); if (m) { m.textContent = '请先登录（我的 → 账号）后再评分/写感想'; m.className = 'hint warn'; } return; }
      var noteEl = document.getElementById('gal-review-note');
      var note = extra && extra.note != null ? extra.note : (noteEl ? noteEl.value.trim() : '');
      var rating = extra && extra.rating != null ? extra.rating : stateRv.rating;
      var anonEl = document.getElementById('gal-review-anon');
      var anon = anonEl ? !!anonEl.checked : !!stateRv.anon;
      var msg = document.getElementById('gal-review-msg');
      try {
        if (msg) { msg.textContent = (extra && extra.withdraw) ? '撤回中…' : '发布中…'; msg.className = 'hint'; }
        var r = await fetch(RELAY_BASE + '/api/gal/reviews', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + a.token },
          body: JSON.stringify(extra && extra.withdraw ? { vnId: vnId, withdraw: true } : { vnId: vnId, rating: rating, note: note, anon: anon }),
        });
        var d = await r.json().catch(function () { return null; });
        if (!r.ok || !d || d.error) throw new Error((d && d.error) || ('HTTP ' + r.status));
        if (msg) { msg.textContent = d.message || '已保存'; msg.className = 'hint'; }
        if (extra && extra.withdraw) { stateRv.rating = 0; if (noteEl) { noteEl.value = ''; delete noteEl.dataset.edited; } }
        load();
      } catch (e) {
        if (msg) { msg.textContent = '发布失败：' + e.message; msg.className = 'hint warn'; }
      }
    }
    function paintStars(n) {
      Array.prototype.forEach.call(box.querySelectorAll('[data-greview-rate]'), function (b) {
        b.classList.toggle('on', Number(b.getAttribute('data-greview-rate')) <= n);
      });
    }
    function load() {
      var accNow = acc();
      var headers = {};
      if (accNow && accNow.token) headers.Authorization = 'Bearer ' + accNow.token;
      fetch(RELAY_BASE + '/api/gal/reviews?vnId=' + encodeURIComponent(vnId), { headers: headers })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d || d.error) throw new Error((d && d.error) || '读取失败');
          var list = document.getElementById('gal-review-list');
          var avg = document.getElementById('gal-review-avg');
          if (avg) avg.textContent = (d.ratedCount ? '平均 ' + d.avg + ' 星 · ' + d.ratedCount + ' 人评分' : '还没有人评分') + (d.total ? ' · ' + d.total + ' 条感想' : '');
          var distEl = document.getElementById('gal-review-dist');
          if (distEl) {
            var dd = d.dist || [];
            distEl.innerHTML = d.ratedCount ? [5, 4, 3, 2, 1].map(function (s) {
              var n = Number(dd[s - 1] || 0);
              return '<span style="display:inline-block;min-width:56px">' + s + '★ ' + n + '</span>';
            }).join('') : '';
          }
          if (d.mine) {
            stateRv.rating = Number(d.mine.rating || 0);
            stateRv.anon = !!d.mine.anon;
            var ne = document.getElementById('gal-review-note');
            if (ne && !ne.dataset.edited) ne.value = d.mine.note || '';
            var an = document.getElementById('gal-review-anon');
            if (an) an.checked = !!d.mine.anon;
            paintStars(stateRv.rating);
            var wb = document.getElementById('gal-review-withdraw');
            if (wb) wb.hidden = false;
          } else { stateRv.rating = 0; stateRv.anon = false; paintStars(0); var wb2 = document.getElementById('gal-review-withdraw'); if (wb2) wb2.hidden = true; }
          var mineBox = document.getElementById('gal-review-mine');
          if (mineBox && !acc()) mineBox.classList.add('gal-review-nologin');
          if (!d.items || !d.items.length) {
            if (list) list.innerHTML = '<p class="hint">还没有人写评分/感想，来写第一条吧。</p>';
            return;
          }
          if (list) list.innerHTML = d.items.map(function (x) {
            var av = x.avatar ? '<img src="' + esc(x.avatar) + '" alt="" data-user-profile="' + esc(x.serial || '') + '">' : '';
            var stars = x.rating ? '★'.repeat(x.rating) + '☆'.repeat(5 - x.rating) : '未评分';
            var nm = x.anonymous ? '匿名' : (x.name || ('用户 #' + x.serial));
            return '<div class="gal-review-item"><div class="gal-review-user">' + av +
              '<b>' + esc(nm) + '</b>' +
              (x.anonymous ? '' : '<span class="fr-lv">#' + esc(x.serial) + ' · Lv.' + (x.level || 1) + ' ' + esc(x.levelName || '') + '</span>') +
              '<span class="gal-review-stars">' + stars + '</span>' +
              '<span class="hint">' + galFmtDay(x.at) + '</span></div>' +
              (x.note ? '<p class="gal-review-note">' + esc(x.note) + '</p>' : '') +
              '<div class="gal-review-like" style="margin-top:4px"><button class="btn ghost" type="button" data-grlike="' + x.id + '">' + (x.liked ? '♥ 有用' : '♡ 有用') + ' ' + (x.likes || 0) + '</button>' +
              ' <button class="btn ghost" type="button" data-grreply="' + x.id + '">回复</button></div>' +
              ((x.replies && x.replies.length) ? '<div class="gal-review-replies">' + x.replies.map(function (rp) {
                return '<div class="hint" style="margin:3px 0 0 10px">↳ <b>' + esc(rp.name || ('用户 #' + rp.serial)) + '</b>：' + esc(rp.content) + ' <span style="opacity:.6">' + galFmtDay(rp.at) + '</span></div>';
              }).join('') + '</div>' : '') + '</div>';
          }).join('');
          if (list) Array.prototype.forEach.call(list.querySelectorAll('img'), function (im) { im.onerror = function () { im.style.display = 'none'; }; });
        })
        .catch(function (e) {
          var list = document.getElementById('gal-review-list');
          if (list) list.innerHTML = '<p class="hint warn">感想读取失败：' + esc(e.message) + '</p>';
        });
    }
    Array.prototype.forEach.call(box.querySelectorAll('[data-greview-rate]'), function (b) {
      b.addEventListener('click', function () {
        var n = Number(b.getAttribute('data-greview-rate'));
        stateRv.rating = (stateRv.rating === n) ? 0 : n;
        paintStars(stateRv.rating);
        saveReview({ rating: stateRv.rating });
      });
    });
    var noteEl = document.getElementById('gal-review-note');
    if (noteEl) noteEl.addEventListener('input', function () { noteEl.dataset.edited = '1'; });
    var anonEl = document.getElementById('gal-review-anon');
    if (anonEl) anonEl.addEventListener('change', function () { stateRv.anon = !!anonEl.checked; });
    var btn = document.getElementById('gal-review-save');
    if (btn) btn.addEventListener('click', function () { saveReview({}); });
    var wb = document.getElementById('gal-review-withdraw');
    if (wb) wb.addEventListener('click', function () { saveReview({ withdraw: true }); });
    box.addEventListener('click', function (e) {
      var rb = e.target.closest ? e.target.closest('[data-grreply]') : null;
      if (rb) {
        if (!acc()) { var m0 = document.getElementById('gal-review-msg'); if (m0) { m0.textContent = '请先登录后再回复'; m0.className = 'hint warn'; } return; }
        var rvid = Number(rb.getAttribute('data-grreply'));
        var txt = window.prompt('回复这条感想（300 字以内）', '');
        if (txt == null) return;
        txt = String(txt).trim();
        if (!txt) return;
        fetch(RELAY_BASE + '/api/gal/review-reply', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + acc().token }, body: JSON.stringify({ reviewId: rvid, content: txt }) })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && d.error) { var m1 = document.getElementById('gal-review-msg'); if (m1) { m1.textContent = d.error; m1.className = 'hint warn'; } return; }
            load();
          })
          .catch(function () {});
        return;
      }
      var b = e.target.closest ? e.target.closest('[data-grlike]') : null;
      if (!b) return;
      if (!acc()) { var m = document.getElementById('gal-review-msg'); if (m) { m.textContent = '请先登录后再点赞'; m.className = 'hint warn'; } return; }
      var rid = Number(b.getAttribute('data-grlike'));
      b.disabled = true;
      fetch(RELAY_BASE + '/api/gal/review-like', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + acc().token }, body: JSON.stringify({ reviewId: rid }) })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          b.disabled = false;
          if (d && d.error) { var m2 = document.getElementById('gal-review-msg'); if (m2) { m2.textContent = d.error; m2.className = 'hint warn'; } return; }
          load();
        })
        .catch(function () { b.disabled = false; });
    });
    load();
  }
  var myListFilter = 'all';
  var myListSort = 'join';
  var myListDev = '';
  // 补全清单里缺封面的 VNDB 条目（CSV 导入 / 本地导入的作品清单没有封面）
  var myListFilling = false;
  function galFillCovers() {
    if (myListFilling) return Promise.resolve();
    var all = galListAll();
    var ids = Object.keys(all).filter(function (id) { return /^v\d+$/i.test(id) && all[id] && !all[id].cover; });
    if (!ids.length) { setStatus('封面已经齐了（没有可补的）'); return Promise.resolve(); }
    myListFilling = true;
    var got = 0, fail = 0;
    return new Promise(function (resolve) {
      (function next(i) {
        if (i >= ids.length) {
          galListSave(all);
          myListFilling = false;
          setStatus('封面补全完成：' + got + ' 部找到封面' + (fail ? '，' + fail + ' 部没查到' : ''));
          renderMyListPanel();
          resolve();
          return;
        }
        var id = ids[i];
        if (i % 5 === 0) setStatus('正在补全封面 ' + (i + 1) + '/' + ids.length + '…');
        szJson(VNDB, { filters: ['id', '=', id], fields: 'id,title,image.url,developers{name}', results: 1 }).then(function (j) {
          var vn = j && j.results && j.results[0];
          var it = all[id] || {};
          if (vn) {
            if (vn.image && vn.image.url) { it.cover = vn.image.url; got++; } else fail++;
            if (!it.dev) { try { it.dev = (vn.developers && vn.developers[0] && (zhBrand(vn.developers[0].name || '') || vn.developers[0].name)) || ''; } catch (e) {} }
            it.updatedAt = Date.now();
            all[id] = it;
          } else fail++;
        }).catch(function () { fail++; }).then(function () {
          setTimeout(function () { next(i + 1); }, 200);
        });
      })(0);
    });
  }
  function galCsvEscape(s) { s = String(s == null ? '' : s); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function galListExportCsv() {
    var all = galListAll();
    var rows = [['id','title','zh','dev','status','rating','note','progress','rounds','hours','startedAt','finishedAt','addedAt']];
    Object.keys(all).forEach(function (id) {
      var it = all[id] || {};
      rows.push([it.id || id, it.title || '', it.zh || '', it.dev || '', it.status || '', it.rating || 0, it.note || '', it.progress || 0, it.rounds || 0, it.hours || 0,
        it.startedAt ? new Date(it.startedAt).toISOString().slice(0, 10) : '', it.finishedAt ? new Date(it.finishedAt).toISOString().slice(0, 10) : '', it.addedAt ? new Date(it.addedAt).toISOString().slice(0, 10) : '']);
    });
    var csv = '\ufeff' + rows.map(function (r) { return r.map(galCsvEscape).join(','); }).join('\r\n');
    try {
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'suizhi-gal-list-' + new Date().toISOString().slice(0, 10) + '.csv';
      document.body.appendChild(a); a.click();
      setTimeout(function () { try { URL.revokeObjectURL(a.href); a.remove(); } catch (e) {} }, 800);
      setStatus('已导出 CSV（' + (rows.length - 1) + ' 部）');
    } catch (e) { setStatus('导出失败：' + (e.message || e), true); }
  }
  function galDownloadText(name, text) {
    try {
      var blob = new Blob(['\ufeff' + text], { type: 'text/plain;charset=utf-8' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
      setTimeout(function () { try { URL.revokeObjectURL(a.href); a.remove(); } catch (e) {} }, 800);
    } catch (e) { setStatus('导出失败：' + (e.message || e), true); }
  }
  function galListExportVndb() {
    var all = galListAll();
    var lines = Object.keys(all).filter(function (id) { return /^v\d+$/.test(id); }).map(function (id) { return 'https://vndb.org/' + id; });
    galDownloadText('suizhi-gal-vndb-' + new Date().toISOString().slice(0, 10) + '.txt', lines.join('\n') + '\n');
    setStatus('已导出 VNDB 链接（' + lines.length + ' 条）');
  }
  function galListExportTitles() {
    var all = galListAll();
    var lines = Object.keys(all).map(function (id) { var it = all[id] || {}; return [it.zh || it.title || id, GAL_STATUS_LABEL[it.status] || '', it.rating || '', it.note || ''].join('\t'); });
    galDownloadText('suizhi-gal-bangumi-' + new Date().toISOString().slice(0, 10) + '.txt', '标题\t状态\t评分\t备注\n' + lines.join('\n') + '\n');
    setStatus('已导出标题文本（' + lines.length + ' 条，可粘贴到 Bangumi 等）');
  }
  function openVndbImport() {
    var old = document.getElementById('gal-vndb-mask'); if (old) old.remove();
    var html = '<div id="gal-vndb-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;min-width:300px">' +
      '<b>导入 VNDB 链接</b><div class="hint">粘贴 VNDB 链接或 id（每行一个，如 https://vndb.org/v83 或 v83）</div>' +
      '<div style="margin:6px 0"><textarea id="gal-vndb-text" style="width:100%;min-height:120px;background:#0d141c;color:#e8f1ff;border:1px solid #2a3a4c;border-radius:8px;padding:8px"></textarea></div>' +
      '<div style="display:flex;gap:8px"><button class="btn primary" type="button" id="gal-vndb-go">导入</button><button class="btn ghost" type="button" id="gal-vndb-cancel">取消</button></div>' +
      '<div class="hint" id="gal-vndb-msg"></div></div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('gal-vndb-cancel').addEventListener('click', function () { var m = document.getElementById('gal-vndb-mask'); if (m) m.remove(); });
    document.getElementById('gal-vndb-go').addEventListener('click', function () {
      var msg = document.getElementById('gal-vndb-msg');
      var txt = document.getElementById('gal-vndb-text').value || '';
      var ids = []; var re = /v(\d+)/ig; var mm; while ((mm = re.exec(txt))) { var id = 'v' + mm[1]; if (ids.indexOf(id) < 0) ids.push(id); }
      if (!ids.length) { msg.textContent = '没找到 VNDB id（形如 v83）'; return; }
      msg.textContent = '正在读取 ' + ids.length + ' 部作品…';
      var all = galListAll(); var added = 0;
      (function next(i) {
        if (i >= ids.length) { galListSave(all); msg.textContent = '完成：新加入 ' + added + ' 部'; renderMyListPanel(); return; }
        var vid = ids[i];
        if (all[vid]) { next(i + 1); return; }
        szJson(VNDB, { filters: ['id', '=', vid], fields: 'id,title,titles{lang,title},image.url,developers{name}', results: 1 }).then(function (j) {
          var vn = j && j.results && j.results[0];
          if (vn) {
            var info = galVnInfo(vn, '');
            all[vid] = { id: vid, title: info.title || '', zh: info.zh || '', cover: info.cover || '', dev: info.dev || '', status: 'want', rating: 0, note: '', progress: 0, rounds: 0, hours: 0, startedAt: 0, finishedAt: 0, addedAt: Date.now(), at: Date.now(), updatedAt: Date.now() };
            added++;
          }
          next(i + 1);
        }).catch(function () { next(i + 1); });
      })(0);
    });
  }
  // 导入 Bangumi 清单（粘贴标题文本；逐条 VNDB 搜索匹配后加入本地清单）
  function openBangumiImport() {
    var old = document.getElementById('gal-bgm-mask'); if (old) old.remove();
    var html = '<div id="gal-bgm-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;min-width:300px">' +
      '<b>导入 Bangumi 清单</b>' +
      '<div class="hint">每行一部：<b>标题</b>，或 <b>标题[TAB]状态[TAB]评分[TAB]备注</b>（和「导出标题文本」格式一致，可以粘回来）。<br>状态可写：想玩/在看/在玩/玩过/看过/全线通关（或 want/playing/done/allclear）；评分 1~10（Bangumi）或 1~5 星都行。</div>' +
      '<div style="margin:6px 0"><textarea id="gal-bgm-text" style="width:100%;min-height:120px;background:#0d141c;color:#e8f1ff;border:1px solid #2a3a4c;border-radius:8px;padding:8px"></textarea></div>' +
      '<div style="display:flex;gap:8px"><button class="btn primary" type="button" id="gal-bgm-go">导入</button><button class="btn ghost" type="button" id="gal-bgm-cancel">取消</button></div>' +
      '<div class="hint" id="gal-bgm-msg"></div></div></div>';
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('gal-bgm-cancel').addEventListener('click', function () { var m = document.getElementById('gal-bgm-mask'); if (m) m.remove(); });
    document.getElementById('gal-bgm-go').addEventListener('click', function () {
      var msg = document.getElementById('gal-bgm-msg');
      var txt = document.getElementById('gal-bgm-text').value || '';
      var rows = [];
      txt.split(/\r?\n/).forEach(function (ln) {
        ln = String(ln || '').replace(/^\ufeff/, '').trim();
        if (!ln) return;
        var cols = String(ln).split(/\t/);
        var title = String(cols[0] || '').trim();
        if (!title) return;
        if (title === '标题' && cols.length > 1) return;
        var stTxt = String(cols[1] || '').trim().toLowerCase();
        var st = 'want';
        if (/全线通关|全通|allclear/.test(stTxt)) st = 'allclear';
        else if (/玩过|看过|已完|done|finish|complete/.test(stTxt)) st = 'done';
        else if (/在玩|在看|playing|play/.test(stTxt)) st = 'playing';
        var rating = Number(String(cols[2] || '').replace(/[^\d.]/g, '')) || 0;
        if (rating > 5) rating = Math.round(rating / 2);
        if (rating < 0) rating = 0; if (rating > 5) rating = 5;
        var note = String(cols[3] || '').trim().slice(0, 200);
        rows.push({ title: title, status: st, rating: rating, note: note });
      });
      if (!rows.length) { msg.textContent = '没识别到标题（每行一个标题就行）'; return; }
      if (rows.length > 60) rows.length = 60;
      var all = galListAll();
      var added = 0, skipped = 0, missed = [];
      var goBtn = document.getElementById('gal-bgm-go'); if (goBtn) goBtn.disabled = true;
      (function next(i) {
        if (i >= rows.length) {
          galListSave(all);
          msg.textContent = '完成：新加入 ' + added + ' 部，已有跳过 ' + skipped + ' 部' + (missed.length ? ('，没匹配到 ' + missed.length + ' 部：' + missed.slice(0, 5).join('、') + (missed.length > 5 ? '…' : '')) : '');
          if (goBtn) goBtn.disabled = false;
          renderMyListPanel();
          return;
        }
        var r = rows[i];
        msg.textContent = '查询 ' + (i + 1) + '/' + rows.length + '：' + r.title;
        vndbSmart(r.title).then(function (list) {
          var vn = (list && list[0]) || null;
          if (!vn) { missed.push(r.title); return next(i + 1); }
          if (all[vn.id]) { skipped++; return next(i + 1); }
          var info = galVnInfo(vn, '');
          all[vn.id] = { id: vn.id, title: info.title || '', zh: info.zh || '', cover: info.cover || '', dev: info.dev || '', status: r.status, rating: r.rating || 0, note: r.note || '', progress: 0, rounds: 0, hours: 0, startedAt: 0, finishedAt: 0, addedAt: Date.now(), at: Date.now(), updatedAt: Date.now() };
          added++;
          next(i + 1);
        }).catch(function () { missed.push(r.title); next(i + 1); });
      })(0);
    });
  }
  function galCsvParse(text) {
    var rows = []; var row = []; var cur = ''; var inQ = false;
    text = String(text || '').replace(/^\ufeff/, '');
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (inQ) { if (ch === '"') { if (text.charAt(i + 1) === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch; }
      else if (ch === '"') inQ = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text.charAt(i + 1) === '\n') i++; row.push(cur); cur = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; }
      else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); if (row.length > 1 || row[0] !== '') rows.push(row); }
    return rows;
  }
  function galListImportCsv(text) {
    var rows = galCsvParse(text);
    if (!rows.length) { setStatus('CSV 是空的', true); return; }
    var head = rows[0].map(function (x) { return String(x).trim().toLowerCase(); });
    var hasHead = head.indexOf('id') >= 0;
    var all = galListAll(); var n = 0;
    for (var i = hasHead ? 1 : 0; i < rows.length; i++) {
      var r = rows[i], o = null;
      if (hasHead) { o = {}; for (var k = 0; k < head.length; k++) o[head[k]] = r[k]; } else { o = { id: r[0], title: r[1], zh: r[2], dev: r[3], status: r[4], rating: r[5], note: r[6], progress: r[7], rounds: r[8], hours: r[9], startedAt: r[10], finishedAt: r[11], addedAt: r[12] }; }
      var id = String(o.id || '').trim(); if (!id) continue;
      var old = all[id] || {};
      // 新条目（VNDB id）与已有同名条目（本地占位 loc* / 之前错配的条目）重名时，替换旧条目并继承加入时间/进度
      (function () {
        var zhKey = String(o.zh || '').trim().toLowerCase();
        var tiKey = String(o.title || '').trim().toLowerCase();
        if (!zhKey && !tiKey) return;
        for (var kk in all) {
          if (kk === id || !all[kk]) continue;
          var cc = all[kk];
          if ((zhKey && String(cc.zh || '').trim().toLowerCase() === zhKey) || (tiKey && String(cc.title || '').trim().toLowerCase() === tiKey)) {
            old = Object.assign({}, cc, old);
            delete all[kk];
            break;
          }
        }
      })();
      var stRaw = String(o.status || '').trim();
    if (/全线通关|全通|allclear/i.test(stRaw)) stRaw = 'allclear';
    else if (/玩过|看过|已完/.test(stRaw)) stRaw = 'done';
    else if (/在玩|在看|进行/.test(stRaw)) stRaw = 'playing';
    else if (/想玩|想看/.test(stRaw)) stRaw = 'want';
    var st = ['want', 'playing', 'done', 'allclear'].indexOf(stRaw) >= 0 ? stRaw : (old.status || 'want');
      all[id] = {
        id: id, title: o.title || old.title || '', zh: o.zh || old.zh || o.title || '', cover: o.cover || old.cover || '', dev: o.dev || old.dev || '',
        status: st, rating: Number(o.rating || 0) || 0, note: o.note || old.note || '',
        progress: Number(o.progress || 0) || 0, rounds: Number(o.rounds || 0) || 0, hours: Number(o.hours || 0) || 0,
        startedAt: o.startedAt ? galDateTs(String(o.startedAt).slice(0, 10)) : (old.startedAt || 0),
        finishedAt: o.finishedAt ? galDateTs(String(o.finishedAt).slice(0, 10)) : (old.finishedAt || 0),
        addedAt: old.addedAt || old.at || (o.addedAt ? galDateTs(String(o.addedAt).slice(0, 10)) : (Date.now() + i)),
        at: old.at || old.addedAt || Date.now(), acAt: (st === 'allclear' ? (old.acAt || (Date.now() + i)) : (old.acAt || 0)), updatedAt: Date.now()
      };
      n++;
    }
    galListSave(all);
    setStatus('已导入 ' + n + ' 部作品，正在补全封面…');
    renderMyListPanel();
    try { galFillCovers(); } catch (e) {}
  }
  function galShowReport() {
    var all = galListAll(); var ids = Object.keys(all);
    var year = new Date().getFullYear();
    var doneYear = 0, byMonth = {}, totalHours = 0, rated = 0, sumRating = 0, want = 0, playing = 0, done = 0, allclear = 0;
    ids.forEach(function (id) {
      var it = all[id] || {};
      if (it.status === 'want') want++; else if (it.status === 'playing') playing++; else if (it.status === 'done') done++; else if (it.status === 'allclear') { done++; allclear++; }
      if ((it.status === 'done' || it.status === 'allclear') && it.finishedAt && new Date(it.finishedAt).getFullYear() === year) { doneYear++; var m = new Date(it.finishedAt).getMonth() + 1; byMonth[m] = (byMonth[m] || 0) + 1; }
      totalHours += Number(it.hours || 0) || 0;
      if (Number(it.rating || 0) > 0) { rated++; sumRating += Number(it.rating); }
    });
    var months = '';
    for (var m = 1; m <= 12; m++) months += '<span style="display:inline-block;width:38px;text-align:center">' + (byMonth[m] || 0) + '</span>';
    var monLabels = '';
    for (var m2 = 1; m2 <= 12; m2++) monLabels += '<span style="display:inline-block;width:38px;text-align:center;font-size:11px;opacity:.6">' + m2 + '月</span>';
    var html = '<div id="gal-report-mask" style="position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.6);z-index:9999;display:flex;align-items:center;justify-content:center">' +
      '<div style="background:#111a24;color:#e8f1ff;border-radius:12px;padding:14px 16px;max-width:92vw;max-height:80vh;overflow:auto;min-width:300px">' +
      '<b>' + year + ' 年度报告</b>' +
      '<div style="margin:8px 0">清单共 ' + ids.length + ' 部：想玩 ' + want + ' · 在玩 ' + playing + ' · 玩过 ' + done + (allclear ? '（其中全线通关 ' + allclear + '）' : '') + '</div>' +
      '<div>' + year + ' 年玩了 ' + doneYear + ' 部 · 累计记录时长 ' + totalHours + ' 小时 · 平均评分 ' + (rated ? (sumRating / rated).toFixed(1) : '—') + '</div>' +
      '<div style="margin-top:10px;white-space:nowrap;overflow-x:auto">' + months + '</div>' +
      '<div style="white-space:nowrap;overflow-x:auto">' + monLabels + '</div>' +
      '<div style="margin-top:12px"><button class="btn ghost" id="gal-report-close" type="button">关闭</button></div>' +
      '</div></div>';
    var oldM = document.getElementById('gal-report-mask'); if (oldM) oldM.remove();
    document.body.insertAdjacentHTML('beforeend', html);
    document.getElementById('gal-report-close').addEventListener('click', function () { var mm = document.getElementById('gal-report-mask'); if (mm) mm.remove(); });
  }
  function renderMyListPanel() {
    if (!brandPanel) return;
    var all = galListAll();
    var allIds = Object.keys(all).sort(function (a, b) {
      var x = all[a] || {}, y = all[b] || {};
      if (myListSort === 'brand') {
        var da = String(x.dev || ''), db = String(y.dev || '');
        if (da !== db) return da.localeCompare(db, 'zh');
      }
      return (x.addedAt || x.at || 0) - (y.addedAt || y.at || 0);
    });
    var cnt = { want: 0, playing: 0, done: 0, allclear: 0 };
    allIds.forEach(function (id) { var s = all[id].status; if (s === 'allclear') { cnt.done++; cnt.allclear++; } else if (cnt[s] != null) cnt[s]++; });
    var ids = myListFilter === 'all' ? allIds : allIds.filter(function (id) { var s = all[id] && all[id].status; return myListFilter === 'done' ? (s === 'done' || s === 'allclear') : s === myListFilter; });
    if (myListDev) ids = ids.filter(function (id) { return all[id] && String(all[id].dev || '').toLowerCase().indexOf(myListDev.toLowerCase()) >= 0; });
    if (myListFilter === 'allclear') {
      ids = ids.slice().sort(function (a, b) {
        var x = all[a] || {}, y = all[b] || {};
        if (myListSort === 'brand') { var da = String(x.dev || ''), db = String(y.dev || ''); if (da !== db) return da.localeCompare(db, 'zh'); }
        return (x.acAt || x.addedAt || x.at || 0) - (y.acAt || y.addedAt || y.at || 0);
      });
    }
    var tabs = [['all', '全部', allIds.length], ['want', '想玩', cnt.want], ['playing', '在玩', cnt.playing], ['done', '玩过', cnt.done], ['allclear', '全线通关', cnt.allclear]].map(function (x) {
      return '<button class="btn ' + (myListFilter === x[0] ? 'primary' : 'ghost') + '" type="button" data-mylist-filter="' + x[0] + '">' + x[1] + ' ' + x[2] + '</button>';
    }).join(' ');
    var sortBar = '<div class="gal-mylist-tabs"><span class="hint">排序：</span>' +
      '<button class="btn ' + (myListSort === 'join' ? 'primary' : 'ghost') + '" type="button" data-mylist-sort="join">加入顺序（序号）</button>' +
      '<button class="btn ' + (myListSort === 'brand' ? 'primary' : 'ghost') + '" type="button" data-mylist-sort="brand">按会社</button></div>';
    var html = '<div class="gal-brand-group"><b>我的清单 <small class="hint">' + allIds.length + ' 部（想玩 ' + cnt.want + ' · 在玩 ' + cnt.playing + ' · 玩过 ' + cnt.done + (cnt.allclear ? ' · 全线通关 ' + cnt.allclear : '') + '）</small></b>' +
      '<div class="gal-mylist-tabs"><button class="btn ghost" type="button" data-mylist-export="1">导出 CSV</button>' +
      '<button class="btn ghost" type="button" data-mylist-import="1">导入 CSV</button>' +
      '<button class="btn ghost" type="button" data-mylist-bgm="1">导入 Bangumi 清单</button>' +
      '<button class="btn ghost" type="button" data-mylist-fill="1">补全封面</button>' +
      '<button class="btn ghost" type="button" data-mylist-vndbout="1">导出 VNDB 链接</button>' +
      '<button class="btn ghost" type="button" data-mylist-txtout="1">导出标题文本</button>' +
      '<button class="btn ghost" type="button" data-mylist-vndbin="1">导入 VNDB</button>' +
      '<button class="btn ghost" type="button" data-mylist-report="1">年度报告</button>' +
      '<input type="search" data-mylist-dev="1" placeholder="按会社筛选" value="' + esc(myListDev) + '" style="max-width:130px;background:#0d141c;color:#e8f1ff;border:1px solid #2a3a4c;border-radius:8px;padding:6px 8px"></div>' +
      '<div class="gal-mylist-tabs">' + tabs + '</div>' + sortBar;
    if (!ids.length) {
      html += '<p class="hint">这个分类下还没有作品（空清单也能用上面的导入按钮）。</p>';
    } else {
      html += '<div class="gal-mylist">';
      ids.forEach(function (id, idx) {
        var it = all[id] || {};
        var cover = it.cover ? esc(imgProxy(it.cover)) : '';
        var label = GAL_STATUS_LABEL[it.status] || '';
        var meta = [];
        if (it.dev) meta.push(it.dev);
        if (label) meta.push(label);
        if ((it.status === 'done' || it.status === 'allclear') && it.finishedAt) meta.push(galFmtDay(it.finishedAt) + ' ' + (it.status === 'allclear' ? '全线通关' : '玩过'));
        if (Number(it.progress || 0) > 0) meta.push('进度 ' + it.progress + '%');
        if (Number(it.rounds || 0) > 0) meta.push(it.rounds + ' 周目');
        if (Number(it.hours || 0) > 0) meta.push('时长 ' + it.hours + 'h');
        html += '<button class="gal-mylist-item" type="button" data-mylist-id="' + esc(id) + '">' +
          '<span class="gal-mylist-seq">#' + (idx + 1) + '</span>' +
          (cover ? '<img decoding="async" loading="lazy" src="' + cover + '" alt="">' : '<span class="gal-mylist-noimg">?</span>') +
          '<span class="gal-mylist-body"><b>' + esc(it.zh || it.title || id) + '</b>' +
          (it.title && it.title !== it.zh ? '<small>' + esc(it.title) + '</small>' : '') +
          '<i>' + esc(meta.join(' · ')) + '</i>' +
          '</span></button>';
      });
      html += '</div>';
    }
    html += '</div>';
    brandPanel.innerHTML = html;
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-mylist-export]'), function (b) { b.addEventListener('click', galListExportCsv); });
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-mylist-vndbout]'), function (b) { b.addEventListener('click', galListExportVndb); });
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-mylist-txtout]'), function (b) { b.addEventListener('click', galListExportTitles); });
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-mylist-vndbin]'), function (b) { b.addEventListener('click', openVndbImport); });
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-mylist-bgm]'), function (b) { b.addEventListener('click', openBangumiImport); });
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-mylist-fill]'), function (b) { b.addEventListener('click', function () { galFillCovers(); }); });
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-mylist-report]'), function (b) { b.addEventListener('click', galShowReport); });
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-mylist-import]'), function (b) {
      b.addEventListener('click', function () {
        var inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.csv,text/csv,text/plain';
        inp.addEventListener('change', function () {
          var f = inp.files && inp.files[0]; if (!f) return;
          var fr = new FileReader();
          fr.onload = function () { try { galListImportCsv(String(fr.result || '')); } catch (e) { setStatus('导入失败：' + (e.message || e), true); } };
          fr.onerror = function () { setStatus('读文件失败', true); };
          fr.readAsText(f, 'utf-8');
        });
        inp.click();
      });
    });
    var devInp = brandPanel.querySelector ? brandPanel.querySelector('[data-mylist-dev]') : null;
    if (devInp) devInp.addEventListener('change', function () { myListDev = String(devInp.value || '').trim(); renderMyListPanel(); });
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-mylist-sort]'), function (b) {
      b.addEventListener('click', function () {
        myListSort = b.getAttribute('data-mylist-sort') || 'join';
        renderMyListPanel();
      });
    });
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-mylist-filter]'), function (b) {
      b.addEventListener('click', function () {
        myListFilter = b.getAttribute('data-mylist-filter') || 'all';
        renderMyListPanel();
      });
    });
    Array.prototype.forEach.call(brandPanel.querySelectorAll('[data-mylist-id]'), function (b) {
      b.addEventListener('click', function () {
        brandPanel.hidden = true;
        var mt = document.getElementById('gal-mylist-toggle');
        if (mt) mt.textContent = '我的清单';
        openDetail(b.getAttribute('data-mylist-id'));
      });
    });
  }

  function renderRelated(vn) {
    var box = document.getElementById('gal-related');
    if (!box) return;
    var rel = (vn.relations || []).filter(function (x) { return x && x.id; });
    var relHtml = rel.map(function (x) {
      return '<button class="gal-tag" type="button" data-related-id="' + esc(x.id) + '" title="' + esc(x.relation || '') + '">' +
        esc(x.title || x.id) + (x.relation ? ' <small>' + esc(x.relation) + '</small>' : '') + '</button>';
    }).join(' ');
    var devs = vn.developers || [];
    box.innerHTML = (rel.length ? '<div class="hint">系列 / 相关：</div><div class="gal-tags" id="gal-related-list">' + relHtml + '</div>' : '') +
      '<div class="hint" style="margin-top:6px">同会社作品：</div><div class="gal-tags" id="gal-same-dev"><span class="hint">读取中…</span></div>' +
      '<div class="hint" style="margin-top:6px">同标签作品：</div><div class="gal-tags" id="gal-same-tag"><span class="hint">读取中…</span></div>';
    function bindRelated(id) {
      var el = document.getElementById(id);
      if (!el) return;
      Array.prototype.forEach.call(el.querySelectorAll('[data-related-id]'), function (b) {
        b.addEventListener('click', function () { openDetail(b.getAttribute('data-related-id')); });
      });
    }
    bindRelated('gal-related-list');
    if (!devs.length) { var sd0 = document.getElementById('gal-same-dev'); if (sd0) sd0.innerHTML = '<span class="hint">这个作品没标会社</span>'; }
    else {
      vndbByDeveloper(devs[0].id, 12).then(function (list) {
        var same = (list || []).filter(function (x) { return x && x.id !== vn.id; }).slice(0, 6);
        var el = document.getElementById('gal-same-dev');
        if (!el) return;
        el.innerHTML = same.length ? same.map(function (x) {
          return '<button class="gal-tag" type="button" data-related-id="' + esc(x.id) + '">' + esc(x.title || x.id) + (x.rating ? ' ★' + Number(x.rating).toFixed(1) : '') + '</button>';
        }).join(' ') : '<span class="hint">没找到同会社的其他作品</span>';
        bindRelated('gal-same-dev');
      }).catch(function () { var el2 = document.getElementById('gal-same-dev'); if (el2) el2.innerHTML = '<span class="hint">同会社作品读取失败</span>'; });
    }
    var tagIds = (vn.tags || []).filter(function (t) { return t && !t.spoiler && t.id; })
      .sort(function (a, b) { return (b.rating || 0) - (a.rating || 0); }).slice(0, 1).map(function (t) { return t.id; });
    if (!tagIds.length) { var st0 = document.getElementById('gal-same-tag'); if (st0) st0.innerHTML = '<span class="hint">这个作品没有标签</span>'; return; }
    szJson(VNDB, { filters: ['tag', '=', tagIds[0]], fields: SEARCH_FIELDS, sort: 'rating', reverse: true, results: 12 })
      .then(function (j) {
        var list2 = ((j && j.results) || []).filter(function (x) { return x && x.id !== vn.id; }).slice(0, 6);
        var el3 = document.getElementById('gal-same-tag');
        if (!el3) return;
        el3.innerHTML = list2.length ? list2.map(function (x) {
          return '<button class="gal-tag" type="button" data-related-id="' + esc(x.id) + '">' + esc(x.title || x.id) + (x.rating ? ' ★' + Number(x.rating).toFixed(1) : '') + '</button>';
        }).join(' ') : '<span class="hint">没找到同标签的其他作品</span>';
        bindRelated('gal-same-tag');
      }).catch(function () { var el4 = document.getElementById('gal-same-tag'); if (el4) el4.innerHTML = '<span class="hint">同标签作品读取失败</span>'; });
  }

  function renderDetail(vn) {
    var titles = vn.titles || [];
    var zh = '';
    var ja = '';
    for (var i = 0; i < titles.length; i++) {
      if (!zh && /^zh/i.test(titles[i].lang || '')) zh = titles[i].title;
      // 优先日文原名（main 标记不一定在日文上）
      if (!ja && titles[i].lang === 'ja') ja = titles[i].title;
    }
    var zhOfficial = zhName(vn).zh;
    var mainTitle = zhOfficial || ja || vn.title || '';
    var devList = vn.developers || [];
    var dev = devList.map(function (d) { return d.name; }).join('、');
    var tags = (vn.tags || [])
      .filter(function (t) { return !t.spoiler; })
      .sort(function (a, b) { return (b.rating || 0) - (a.rating || 0); })
      .slice(0, 8)
      .map(function (t) { return t.name; });

    var shots = (vn.screenshots || []).slice(0, 2).map(function (s) { return s.url; }).filter(Boolean);
    var html = '';

    html += '<div class="gal-detail-head">';
    if (vn.image && vn.image.url) html += '<img class="gal-cover" src="' + esc(imgProxy(vn.image.url)) + '" alt="">';
    html += '<div class="gal-detail-title">';
    html += '<h3>' + esc(mainTitle || vn.title || '') + '</h3>';
    if (zh && zh !== mainTitle) html += '<p class="gal-zh">' + esc(zh) + '</p>';
    if (vn.alttitle && vn.alttitle !== mainTitle) html += '<p class="hint">' + esc(vn.alttitle) + '</p>';
    var meta = [];
    if (dev) meta.push(dev);
    if (vn.released) meta.push(vn.released);
    if (vn.rating) meta.push('评分 ' + Number(vn.rating).toFixed(1) + '/' + (vn.votecount || 0) + '人');
    if (vn.length_minutes) meta.push('约 ' + Math.round(vn.length_minutes / 60) + ' 小时');
    if (meta.length) html += '<p class="hint">' + esc(meta.join(' · ')) + '</p>';
    if (devList.length) {
      html += '<div class="gal-tags gal-dev-tags">' + devList.map(function (d) {
        return '<button class="gal-tag gal-dev" type="button" data-dev="' + esc(d.id) + '" data-devname="' + esc(d.name) + '">会社 · ' + esc(zhBrand(d.name)) + '</button>';
      }).join('') + '</div>';
    }
    html += '</div></div>';

    // 我的清单（想玩 / 在玩 / 玩过）
    html += '<div class="gal-section"><h4>我的清单</h4><div id="gal-mylist-btns"></div></div>';
    // 评分与通关感想（公开，所有人可见）
    html += '<div class="gal-section"><h4>评分与通关感想 <small class="hint">所有人可见</small></h4><div id="gal-review-box">' + galReviewBoxHTML(vn.id) + '</div></div>';

    // Steam 价格
    html += '<div class="gal-section"><h4>Steam 价格</h4><div id="gal-steam"><p class="hint">查价格…</p></div></div>';

    // 下载入口
    html += '<div class="gal-section"><h4>下载</h4><div id="gal-dl"></div></div>';

    // 周边：不抓数据（各站都有反爬），直接给一排「按作品名去搜」的入口
    var jpQ = ja || mainTitle || vn.title || '';
    var cnQ = zh || mainTitle || vn.title || '';
    var goods = [
      ['駿河屋', 'https://www.suruga-ya.jp/search?search_word=' + encodeURIComponent(jpQ)],
      ['AmiAmi', 'https://www.amiami.jp/top/search/list?s_keywords=' + encodeURIComponent(jpQ)],
      ['Getchu', 'https://www.getchu.com/php/search.phtml?search_title=' + encodeURIComponent(jpQ)],
      ['淘宝', 'https://s.taobao.com/search?q=' + encodeURIComponent(cnQ)],
      ['闲鱼', 'https://www.goofish.com/search?q=' + encodeURIComponent(cnQ)],
    ];
    html += '<div class="gal-section"><h4>周边</h4><div class="tr-actions">' +
      goods.map(function (g) {
        return '<a class="btn ghost" href="' + esc(g[1]) + '" target="_blank" rel="noopener">' + esc(g[0]) + '</a>';
      }).join(' ') +
      '</div><p class="hint">手办 / 挂画 / CD 这些没有公开接口，这里给的是直达搜索：日本站搜日文原名，淘宝/闲鱼搜中文名。</p></div>';

    // 简介
    var desc = cleanDescription(vn.description);
    if (desc) {
      html += '<div class="gal-section"><h4>简介</h4><p class="gal-desc">' + esc(desc).replace(/\n/g, '<br>') + '</p></div>';
    }

    // 类型（废萌 / 猎奇 / 百合 …）
    var genres = genreTags(vn);
    if (genres.length) {
      html += '<div class="gal-section"><h4>类型</h4><div class="gal-tags gal-genres">' +
        genres.map(function (g) {
          return '<button class="gal-tag gal-genre" type="button" data-genre="' + esc(g) + '">' + esc(g) + '</button>';
        }).join('') + '</div></div>';
    }

    // 标签（中文优先）
    if (tags.length) {
      var unknown = [];
      var tagHtml = tags.map(function (tg) {
        var zh = zhTag(tg);
        if (zh === tg) {
          var cached = tagZhCached(tg);
          if (cached) zh = cached;
          else unknown.push(tg);
        }
        return '<span class="gal-tag" title="' + esc(tg) + '">' + esc(zh) + '</span>';
      }).join('');
      html += '<div class="gal-section"><h4>标签</h4><div class="gal-tags" id="gal-tag-box">' + tagHtml + '</div></div>';
      if (unknown.length) {
        requestTagZh(unknown, function () {
          var box = document.getElementById('gal-tag-box');
          if (!box) return;
          box.innerHTML = tags.map(function (tg) {
            var zh = zhTag(tg);
            if (zh === tg) zh = tagZhCached(tg) || tg;
            return '<span class="gal-tag" title="' + esc(tg) + '">' + esc(zh) + '</span>';
          }).join('');
        });
      }
    }

    // 截图
    if (shots.length) {
      html += '<div class="gal-section"><h4>截图</h4><div class="gal-shots">' +
        shots.map(function (u) { return '<img decoding="async" loading="lazy" src="' + esc(imgProxy(u)) + '" alt="" loading="lazy">'; }).join('') + '</div></div>';
    }

    // 外链
    var links = '<a class="btn ghost" href="https://vndb.org/' + esc(vn.id) + '" target="_blank" rel="noopener">VNDB</a>';
    (vn.extlinks || []).slice(0, 3).forEach(function (l) {
      links += ' <a class="btn ghost" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.label || '官网') + '</a>';
    });
    html += '<div class="gal-section"><h4>链接</h4><div class="tr-actions">' + links + '</div></div>';

    html += '<div class="gal-section"><h4>相关作品</h4><div id="gal-related"><p class="hint">读取中…</p></div></div>';
    detailEl.innerHTML = detailBarHTML() + html;
    renderMyListBtns(vn, mainTitle);
    try { renderRelated(vn); } catch (e) {}
    bindGalReview(vn);

    // 类型标签：点一下按这个类型列作品（走「类型一览」那套标签 id）
    Array.prototype.forEach.call(detailEl.querySelectorAll('[data-genre]'), function (b) {
      b.addEventListener('click', function () {
        var g = b.getAttribute('data-genre');
        if (g) openGenre(g);
      });
    });

    // 会社标签：打开独立的「会社页」（不回到搜索、不开浏览器）
    Array.prototype.forEach.call(detailEl.querySelectorAll('[data-dev]'), function (b) {
      b.addEventListener('click', function () {
        var devName = b.getAttribute('data-devname') || '';
        if (devName && window.szOpenBrand) window.szOpenBrand(devName);
      });
    });

    // 简介翻成中文（异步，失败就保留原文）
    if (desc && needsTranslate(desc)) {
      var descEl = detailEl.querySelector('.gal-desc');
      if (descEl) {
        descEl.setAttribute('data-zh', 'pending');
        translateDescription(vn.id, desc)
          .then(function (zhText) {
            if (!zhText) return;
            if (descEl.getAttribute('data-official') === '1') return;   // 已经有 Steam 官中，别覆盖
            descEl.innerHTML = esc(zhText).replace(/\n/g, '<br>') +
              '<span class="hint">（VNDB 简介机翻；有 Steam 官中简介时自动用官中）</span>';
            descEl.removeAttribute('data-zh');
          })
          .catch(function () {
            descEl.removeAttribute('data-zh');
          });
      }
    }

    // Steam 价格（异步填）
    var names = [mainTitle, vn.title, zh, vn.alttitle].filter(Boolean);
    steamLookup(names).then(function (hit) {
      var box = document.getElementById('gal-steam');
      if (!box) return;
      if (!hit) {
        // Steam 没有价格就不显示这一块
        var section = box.closest ? box.closest('.gal-section') : null;
        if (section) section.hidden = true;
        else box.innerHTML = '';
        return;
      }
      var price = money(hit.finalPrice);
      box.innerHTML =
        '<p class="gal-price">' + esc(price) +
        (hit._match && hit._match < 100 ? ' <span class="hint">（按「' + esc(hit._query) + '」匹配，名称相似 ' + hit._match + '%）</span>' : '') + '</p>' +
        '<p class="hint">' + esc(hit.name) + '</p>' +
        '<div class="tr-actions">' +
        '<a class="btn ghost" href="https://store.steampowered.com/app/' + esc(hit.appid) + '" target="_blank" rel="noopener">Steam 商店</a>' +
        '<button class="btn" type="button" id="gal-jump-radar" data-name="' + esc(hit.name) + '">雷达里看史低</button>' +
        '<button class="btn primary" type="button" id="gal-jump-dl">⬇ 下载游戏文件</button>' +
        '</div>' +
        '<div class="hint" style="margin-top:6px">同价位在售：</div><div class="gal-tags" id="gal-same-price"></div>' +
        '<div class="hint" style="margin-top:6px">价格历史：</div><div id="gal-price-hist"><span class="hint">读取中…</span></div>';
      var jump = document.getElementById('gal-jump-radar');
      if (jump) {
        jump.addEventListener('click', function () {
          if (window.szGotoRadar) window.szGotoRadar(jump.getAttribute('data-name'));
        });
      }
      var jumpDl = document.getElementById('gal-jump-dl');
      if (jumpDl) {
        jumpDl.addEventListener('click', function () {
          var sec = detailEl.querySelector('.gal-dl-section') || document.getElementById('gal-dl');
          if (sec) {
            var top = sec.getBoundingClientRect().top + window.scrollY - 60;
            window.scrollTo({ top: top, behavior: 'smooth' });
          }
          setStatus('往下就是可下载的游戏文件');
        });
      }

      fetch('/api/game/' + hit.appid).then(function (r) { return r.json(); }).then(function (j) {
        var el = document.getElementById('gal-price-hist');
        if (!el) return;
        var pts = ((j && j.history) || []).filter(function (x) { return x && x.length >= 3; });
        if (pts.length < 2) { el.innerHTML = '<span class="hint">价格历史点还不多（每天记一个点，跑几天就有曲线了）</span>'; return; }
        var prices = pts.map(function (x) { return Number(x[1]) || 0; });
        var min = Math.min.apply(null, prices), max = Math.max.apply(null, prices);
        var span = Math.max(1, max - min);
        var w = 280, h = 70, pad = 6;
        var step = (w - pad * 2) / Math.max(1, pts.length - 1);
        var d = pts.map(function (x, i) {
          var px = pad + i * step, py = h - pad - (Number(x[1]) - min) / span * (h - pad * 2);
          return (i ? 'L' : 'M') + px.toFixed(1) + ' ' + py.toFixed(1);
        }).join(' ');
        var last = pts[pts.length - 1];
        el.innerHTML = '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:' + w + 'px;max-width:100%;height:' + h + 'px;background:rgba(255,255,255,.05);border-radius:6px">' +
          '<path d="' + d + '" fill="none" stroke="#7fd3ff" stroke-width="2"/>' +
          '<text x="' + pad + '" y="13" font-size="10" fill="#9bc">高 ' + esc(money(max)) + '</text>' +
          '<text x="' + pad + '" y="' + (h - 3) + '" font-size="10" fill="#9bc">低 ' + esc(money(min)) + '</text>' +
          '</svg><div class="hint" style="font-size:11px">共 ' + pts.length + ' 个价格点 · 最近 ' + esc(String(last[0]).slice(0, 10)) + ' ' + esc(money(last[1])) + ' -' + (last[2] || 0) + '%</div>';
      }).catch(function () { var el2 = document.getElementById('gal-price-hist'); if (el2) el2.innerHTML = '<span class="hint">价格历史读取失败</span>'; });

      var cmpPrice = Number(hit.finalPrice);
      if (cmpPrice > 0) {
        fetch('/api/list?tab=deals&maxPrice=' + Math.round(cmpPrice * 1.25) + '&minDiscount=20&pageSize=24&sort=smart')
          .then(function (r) { return r.json(); })
          .then(function (j) {
            var items = (j && j.items) || [];
            var lo = cmpPrice * 0.75, hi = cmpPrice * 1.25;
            var near = items.filter(function (it) { return it && it.appid !== hit.appid && Number(it.finalPrice) >= lo && Number(it.finalPrice) <= hi && Number(it.discount || 0) >= 20; }).slice(0, 4);
            var el = document.getElementById('gal-same-price');
            if (!el) return;
            if (!near.length) { el.innerHTML = '<span class="hint">暂时没有同价位在售作品</span>'; return; }
            el.innerHTML = near.map(function (it) {
              return '<button class="gal-tag" type="button" data-sp-appid="' + esc(it.appid) + '" data-sp-name="' + esc(it.name || '') + '">' + esc(it.name || ('#' + it.appid)) + ' · ' + esc(money(it.finalPrice)) + ' -' + (it.discount || 0) + '%</button>';
            }).join(' ');
            Array.prototype.forEach.call(el.querySelectorAll('[data-sp-appid]'), function (b) {
              b.addEventListener('click', function () { if (window.szGotoRadar) window.szGotoRadar(b.getAttribute('data-sp-name')); });
            });
          }).catch(function () {});
      }

      // 有 Steam 官中简介就用它（比机翻准），没有才继续用上面的机翻
      var descBox = detailEl.querySelector('.gal-desc');
      if (descBox && hit.appid) {
        fetchSteamDesc(hit.appid).then(function (zhDesc) {
          if (!hasChinese(zhDesc)) return;
          descBox.setAttribute('data-official', '1');
          descBox.removeAttribute('data-zh');
          descBox.innerHTML = esc(zhDesc).replace(/\n/g, '<br>') +
            '<span class="hint">（Steam 官方中文简介）</span>';
        });
      }
    });

    // 下载入口：几个下载站自动搜，搜到才显示（不再放手动跳转按钮）
    var dlBox = document.getElementById('gal-dl');
    var q = mainTitle || vn.title || '';
    var dl = '';
    dl += '<p class="hint" id="gal-dl-hint">只显示直链资源（网盘链接不显示）；没列出来就是暂时没搜到。</p>';
    dl += '<div class="gal-dl-actions"><button class="btn ghost" type="button" id="gal-dl-refresh">重新抓取</button> <button class="btn ghost" type="button" id="gal-dl-feedback">缺资源 / 报错反馈</button></div>';
    dl += '<div class="gal-site-sec" id="gal-files-sec" hidden><h4 class="gal-sub">喵喵盘</h4><div id="gal-files" class="gal-files"><p class="hint">正在查喵喵盘里的文件…</p></div></div>';
    dl += '<div class="gal-site-sec" id="gal-shinnku-sec" hidden><h4 class="gal-sub">真红小站</h4><div id="gal-shinnku" class="gal-files"><p class="hint">正在查真红小站…</p></div></div>';
    dl += '<div class="gal-site-sec" id="gal-inari-sec" hidden><h4 class="gal-sub">稻荷GAL</h4><div id="gal-inari" class="gal-files"><p class="hint">正在查稻荷GAL…</p></div></div>';
    dl += '<div class="gal-site-sec" id="gal-letmoe-sec" hidden><h4 class="gal-sub">一起萌 LetMoe</h4><div id="gal-letmoe" class="gal-files"><p class="hint">正在查一起萌…</p></div></div>';
    dl += '<div class="gal-site-sec" id="gal-moyu-sec" hidden><h4 class="gal-sub">鲲 Galgame 补丁</h4><div id="gal-moyu" class="gal-files"><p class="hint">正在查鲲补丁…</p></div></div>';
    dlBox.innerHTML = dl;
    // 中文名 / 日文名 / 英文名 / 别名 都拿去试：像「变态监狱」这种只在日文名收录的站才搜得到
    var queries = siteQueries([mainTitle, ja, vn.title, zh, vn.alttitle]);
    var dlRefreshBtn = document.getElementById('gal-dl-refresh');
    if (dlRefreshBtn) dlRefreshBtn.addEventListener('click', function () {
      resCacheClear();
      var dh = document.getElementById('gal-dl-hint'); if (dh) dh.textContent = '只显示直链资源（网盘链接不显示）；没列出来就是暂时没搜到。';
      renderShinnku(queries, document.getElementById('gal-shinnku'));
      renderInari(queries, document.getElementById('gal-inari'));
      renderLetmoe(queries, document.getElementById('gal-letmoe'));
      renderMoyu(queries, document.getElementById('gal-moyu'));
      setTimeout(summarizeDlSites, 16000);
      setStatus('已清空缓存，正在重新抓取…');
    });
    var dlFeedbackBtn = document.getElementById('gal-dl-feedback');
    if (dlFeedbackBtn) dlFeedbackBtn.addEventListener('click', function () {
      var note = window.prompt('缺什么资源 / 哪一项不对？写一句就行（会发给管理员）', '');
      if (note == null) return;
      var payload = JSON.stringify({
        vn: vn.id || '', title: mainTitle || vn.title || '', zh: zh || '', ja: ja || '',
        queries: queries, note: String(note || '').slice(0, 300), url: location.href
      });
      dlFeedbackBtn.disabled = true;
      fetch(RELAY_BASE + '/api/resource-feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload })
        .then(function (r) { return r.json(); })
        .then(function (jj) {
          dlFeedbackBtn.disabled = false;
          if (jj && jj.error) { setStatus('反馈失败：' + jj.error, true); return; }
          setStatus('已反馈，谢谢！管理员会补规则');
        })
        .catch(function (e) { dlFeedbackBtn.disabled = false; setStatus('反馈失败：' + (e.message || e), true); });
    });
    renderShinnku(queries, document.getElementById('gal-shinnku'));
    renderInari(queries, document.getElementById('gal-inari'));
    renderLetmoe(queries, document.getElementById('gal-letmoe'));
    renderMoyu(queries, document.getElementById('gal-moyu'));
    setTimeout(summarizeDlSites, 16000);

    // 喵喵盘：直接列文件和直链（先用日文原名，不行再用去掉符号的 / 中文名 / 英文名）
    var filesBox = document.getElementById('gal-files');
    var kw = [];
    // 关键词也用统一变体：日文原名里的 ＊／・ 在网盘里通常没有
    queries.concat([zh, vn.title])
      .filter(Boolean)
      .forEach(function (k) {
        k = String(k).trim();
        if (k && kw.indexOf(k) < 0) kw.push(k);
      });
    mmpanSearchMulti(kw)
      .then(function (list) {
        if (!filesBox) return;
        // 只留文件名跟作品名对得上的（不然会冒出 Efate、NULL.3const.gz 这种 1 KB 垃圾文件）
        var rel = list.filter(function (f) { return f && titleRelevant(f.name, queries); });
        if (!rel.length) {
          showSiteSec(filesBox, false);
          filesBox.innerHTML = '<p class="hint">喵喵盘里没搜到「' + esc(q) + '」的文件。</p>';
          return;
        }
        var top = pickTopFiles(rel, function (f) { return classifyFileName(f.name); });
        var chosen = pickedList(top);
        var html = '<p class="hint">找到 ' + rel.length + ' 个文件（只列 PC / 模拟器 / 直装 各一条）</p>';
        chosen.forEach(function (f, i) {
          var cat = classifyFileName(f.name);
          var label = cat === 'patch' ? '补丁' : (cat === 'apk' ? '直装' : (cat === 'krkr' ? '模拟器' : 'PC'));
          html +=
            '<div class="gal-file">' +
            '<span class="gal-file-tag' + (cat === 'patch' ? ' patch' : '') + '">' + esc(label) + '</span>' +
            '<span class="gal-file-name">' + esc(f.name) + '</span>' +
            '<span class="gal-file-size">' + esc(fmtSize(f.size)) + '</span>' +
            '<button class="btn primary gal-file-btn" type="button" data-file="' + i + '">下载</button>' +
            '</div>';
        });
        filesBox.innerHTML = html;
        showSiteSec(filesBox, true);
        Array.prototype.forEach.call(filesBox.querySelectorAll('[data-file]'), function (b) {
          b.addEventListener('click', function () {
            var f = chosen[Number(b.getAttribute('data-file'))];
            if (!f) return;
            b.disabled = true;
            b.textContent = '取直链…';
            mmpanFileUrl(f)
              .then(function (url) {
                if (!url) {
                  b.disabled = false;
                  b.textContent = '下载';
                  setStatus('没拿到直链（可能这文件要登录）', true);
                  return;
                }
                b.textContent = '已加入…';
                return nativeDownload(url, f.name).then(function () {
                  setStatus('已交给系统下载：' + f.name);
                  setTimeout(function () { b.disabled = false; b.textContent = '下载'; }, 1500);
                });
              })
              .catch(function (e) {
                b.disabled = false;
                b.textContent = '下载';
                setStatus('取直链失败：' + (e.message || e), true);
              });
          });
        });
      })
      .catch(function (e) {
        showSiteSec(filesBox, true);
        if (filesBox) filesBox.innerHTML = '<p class="hint warn">喵喵盘查询失败：' + esc(e.message || e) + '（检查网络后可点「重新抓取」重试）</p>';
      });
  }

  // ---------- 搜索入口 ----------
  function search(q) {
    q = String(q || '').trim();
    if (!q) {
      setStatus('先输入作品名', true);
      return;
    }
    if (busy) return;
    busy = true;
    lastQuery = q;
    goBtn.disabled = true;
    setStatus('搜索中…');
    if (detailOpen && window.szCloseScreen) {
      try { window.szCloseScreen('vn'); } catch (e) {}
    }
    detailEl.hidden = true;
    listEl.innerHTML = '';

    vndbSmart(q)
      .then(function (list) {
        renderList(list || []);
        var how = list && list[0] && list[0]._q && list[0]._q !== q ? '（按「' + list[0]._q + '」模糊匹配）' : '';
        setStatus('搜到 ' + (list || []).length + ' 个结果' + how);
      })
      .catch(function (e) {
        setStatus('搜索失败：' + (e.message || e) + '（VNDB 需要联网；国内偶尔要重试）', true);
      })
      .then(function () {
        busy = false;
        goBtn.disabled = false;
      });
  }

  var brandPanel = document.getElementById('gal-brand-panel');
  var brandToggleBtn = document.getElementById('gal-brand-toggle');
  var genreToggleBtn = document.getElementById('gal-genre-toggle');
  var mylistToggleBtn = document.getElementById('gal-mylist-toggle');
  var bdayToggleBtn = document.getElementById('gal-birthday-toggle');
  var birthdayPanel = document.getElementById('gal-birthday-panel');
  function resetOtherPanelBtns(which) {
    if (brandToggleBtn && which !== 'brand') brandToggleBtn.textContent = '会社一览';
    if (genreToggleBtn && which !== 'genre') genreToggleBtn.textContent = '类型一览';
    if (mylistToggleBtn && which !== 'mylist') mylistToggleBtn.textContent = '我的清单';
    if (bdayToggleBtn && which !== 'birthday') bdayToggleBtn.textContent = '🎂 角色生日';
  }
  function pad2(n) { n = Number(n) || 1; return (n < 10 ? '0' : '') + n; }
  function birthdayDefaultDate() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function renderBirthdayPanel(dateStr) {
    if (!birthdayPanel) return;
    dateStr = dateStr || birthdayDefaultDate();
    var ps = dateStr.split('-');
    var m = Number(ps[1]) || (new Date().getMonth() + 1);
    var d = Number(ps[2]) || new Date().getDate();
    birthdayPanel.innerHTML = '<div class="gal-brand-group"><b>🎂 Galgame 角色生日</b>' +
      '<div class="gal-birthday-bar"><input type="date" id="gal-birthday-date" value="' + esc(dateStr) + '">' +
      '<span class="hint" id="gal-birthday-info">读取中…</span></div>' +
      '<div id="gal-birthday-list"><p class="hint">正在查 ' + m + ' 月 ' + d + ' 日过生日的角色…</p></div>' +
      '<p class="hint">生日数据来自 VNDB；点日期可以看别的日子。</p></div>';
    var dateEl = document.getElementById('gal-birthday-date');
    if (dateEl) dateEl.addEventListener('change', function () { renderBirthdayPanel(dateEl.value); });
    var list = document.getElementById('gal-birthday-list');
    var info = document.getElementById('gal-birthday-info');
    fetch(RELAY_BASE + '/api/birthdays?month=' + m + '&day=' + d)
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || data.error) throw new Error((data && data.error) || '读取失败');
        var items = data.items || [];
        if (info) info.textContent = m + ' 月 ' + d + ' 日 · 共 ' + items.length + ' 位角色';
        if (!items.length) {
          if (list) list.innerHTML = '<p class="hint">这一天没有找到过生日的 Galgame 角色。</p>';
          return;
        }
        if (list) list.innerHTML = '<div class="gal-birthday-list">' + items.map(function (c) {
          var zh = c.zhName || c.name || c.original || '';
          var orig = c.original || '';
          var img = c.image && c.image.url ? imgProxy(c.image.url) : '';
          var works = (c.vns || []).slice(0, 3).map(function (v) {
            return '<button class="gal-birthday-work" type="button" data-birthday-vn="' + esc(v.id) + '">' + esc(v.zhTitle || v.title || v.alttitle || v.id) + '</button>';
          }).join('');
          return '<div class="gal-birthday-item">' +
            (img ? '<img loading="lazy" decoding="async" src="' + esc(img) + '" alt="">' : '<span class="gal-mylist-noimg">?</span>') +
            '<div class="gal-birthday-body"><b data-zh-for="' + esc(c.id) + '">' + esc(zh) + '</b>' +
            (orig && orig !== zh ? '<small class="gal-birthday-orig">' + esc(orig) + '</small>' : '') +
            (works ? '<div class="gal-birthday-works">' + works + '</div>' : '') + '</div></div>';
        }).join('') + '</div>';
        if (list) {
          Array.prototype.forEach.call(list.querySelectorAll('[data-birthday-vn]'), function (b) {
            b.addEventListener('click', function () {
              var vnId = b.getAttribute('data-birthday-vn');
              if (birthdayPanel) birthdayPanel.hidden = true;
              if (bdayToggleBtn) bdayToggleBtn.textContent = '🎂 角色生日';
              if (vnId) openDetail(vnId);
            });
          });
          // 含假名的名字：后台慢慢补中文名（服务端会缓存到 D1）
          var need = items.filter(function (c) { return c.needZh; });
          var qi = 0;
          function fillOne() {
            if (qi >= need.length) return;
            var c = need[qi++];
            fetch(RELAY_BASE + '/api/char-zh?id=' + encodeURIComponent(c.id) + '&name=' + encodeURIComponent(c.original || c.name || '') + '&month=' + m + '&day=' + d)
              .then(function (r) { return r.json(); })
              .then(function (d) {
                if (!d || !d.zh) return;
                var b = list.querySelector('[data-zh-for="' + c.id + '"]');
                if (b) b.textContent = d.zh;
                var card = b && b.closest ? b.closest('.gal-birthday-item') : null;
                var origEl = card ? card.querySelector('.gal-birthday-orig') : null;
                if (origEl) origEl.style.display = (d.zh === (c.original || '')) ? 'none' : '';
              })
              .catch(function () {})
              .then(function () { setTimeout(fillOne, 80); });
          }
          for (var wi = 0; wi < 2; wi++) fillOne();
        }
      })
      .catch(function (e) {
        if (list) list.innerHTML = '<p class="hint warn">角色生日读取失败：' + esc(e.message) + '</p>';
      });
  }
  if (genreToggleBtn) {
    genreToggleBtn.addEventListener('click', function () {
      if (!brandPanel) return;
      var willShow = brandPanel.hidden || brandPanel.getAttribute('data-mode') !== 'genre';
      resetOtherPanelBtns('genre');
      if (birthdayPanel) birthdayPanel.hidden = true;
      if (willShow) {
        renderGenrePanel();
        brandPanel.setAttribute('data-mode', 'genre');
      }
      brandPanel.hidden = !willShow;
      genreToggleBtn.textContent = willShow ? '收起类型' : '类型一览';
    });
  }

  if (brandToggleBtn) {
    brandToggleBtn.addEventListener('click', function () {
      if (!brandPanel) return;
      var willShow = brandPanel.hidden || brandPanel.getAttribute('data-mode') !== 'brand';
      resetOtherPanelBtns('brand');
      if (birthdayPanel) birthdayPanel.hidden = true;
      if (willShow) { renderBrandPanel(); brandPanel.setAttribute('data-mode', 'brand'); }
      brandPanel.hidden = !willShow;
      brandToggleBtn.textContent = willShow ? '收起会社一览' : '会社一览';
    });
  }

  if (mylistToggleBtn) {
    mylistToggleBtn.addEventListener('click', function () {
      if (!brandPanel) return;
      var willShow = brandPanel.hidden || brandPanel.getAttribute('data-mode') !== 'mylist';
      resetOtherPanelBtns('mylist');
      if (birthdayPanel) birthdayPanel.hidden = true;
      if (willShow) {
        renderMyListPanel();
        brandPanel.setAttribute('data-mode', 'mylist');
      }
      brandPanel.hidden = !willShow;
      mylistToggleBtn.textContent = willShow ? '收起我的清单' : '我的清单';
    });
  }
  if (bdayToggleBtn && birthdayPanel) {
    bdayToggleBtn.addEventListener('click', function () {
      var willShow = birthdayPanel.hidden;
      resetOtherPanelBtns('birthday');
      if (brandPanel) brandPanel.hidden = true;
      if (willShow) renderBirthdayPanel();
      birthdayPanel.hidden = !willShow;
      bdayToggleBtn.textContent = willShow ? '收起角色生日' : '🎂 角色生日';
    });
  }

  if (goBtn) goBtn.addEventListener('click', function () { search(input && input.value); });
  if (input) {
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') search(input.value);
    });
  }

  // 周报里点会社 → 打开会社浮层；关掉后回到周报
  window.szOpenReportBrand = function (name) {
    name = String(name || '').trim();
    if (!name) return;
    if (window.szOpenBrand) window.szOpenBrand(name);
  };

  // 周报里点作品卡片 → 打开作品详情；关掉后回到周报（不再跳到作品库）
  window.szOpenReportVn = function (id) {
    id = String(id || '').trim();
    if (!id) return;
    openDetail(id);
  };

  // 切账号 / 云同步后，把作品库里的「我的清单」面板按当前账号重画（各账号互不相通）
  window.szGalReload = function () {
    try {
      if (brandPanel && !brandPanel.hidden && brandPanel.getAttribute('data-mode') === 'mylist') renderMyListPanel();
    } catch (e) {}
  };

  // 按作品名跳过来：当成「进入作品库」这一屏，返回能退回上一屏
  window.szGotoGalgame = function (name) {
    name = String(name || '').trim();
    if (!name) return;
    var btn = switcher.querySelector('.mode-btn[data-mode="galgame"]');
    if (btn && window.__szMode !== 'galgame') btn.click();
    if (input) input.value = name;
    // 子页切到作品库（记进返回栈）
    if (window.szGalsub) window.szGalsub('lib', true);
    search(name);
  };

  // 详情页顶部的「← 返回」和右上角「×」：关掉这一屏，回到点进来之前那一屏
  if (detailEl) {
    detailEl.addEventListener('click', function (e) {
      var b = e.target.closest('[data-galback]');
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      if (window.szCloseScreen && window.szCloseScreen(b.getAttribute('data-galback'))) return;
      detailEl.hidden = true;
      if (listEl) listEl.hidden = false;
    });
  }

  // 支持直接用链接打开：?galq=千恋万花（可加 &galopen=1 自动打开第一个结果）
  var params = null;
  try {
    params = new URLSearchParams(location.search);
  } catch (e) {
    params = null;
  }
  var autoQ = params ? params.get('galq') || '' : '';

  if (location.hash === '#galgame' || autoQ) {
    var b = switcher.querySelector('[data-mode="galgame"]');
    if (b) b.click();
  }
  if (autoQ) {
    if (input) input.value = autoQ;
    search(autoQ);
  }
})();
