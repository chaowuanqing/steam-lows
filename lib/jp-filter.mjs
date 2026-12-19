// 「日本作品」筛选的产地过滤。
// vn-jp.json 的来源是「视觉小说标签 + 支持日语」，会把台gal / 国gal / 韩gal / 欧美视觉小说
// （只要带了日语本地化）也抓进来。这里按 Steam appdetails 的「开发商」做一次产地过滤：
// 开发商全都落在 NON_JP_DEVS 里 → 不是日本作品，丢弃。混合开发商（如 sprite / NekoNyan Ltd.）
// 只要有一个不在名单里就保留，避免误伤日本原作。
// 名单来自 2026-12-20 对当时全部 399 条的逐条核对（VNDB olang + 开发商人工确认）；
// 以后发现新的非日本开发商，往数组里加一行即可。
// 注意：Steam appdetails 不支持一次查多个 appid（逗号分隔会返回 null），只能逐个查，
// 所以查过的结果按 appid 缓存在 data/vn-jp-dev.json（CI 里靠 actions/cache 续命）。
import fs from 'node:fs';
import path from 'node:path';

export const NON_JP_DEVS = [
  '0x0Real Studio', '从从从从从心丶', '华东理工大学创客空间', '火鸡头工作室', '九芽川 Ninth Leaf',
  '开心茶房', '空木社', '快樂怪物', '烂荔枝', '磷光工作室', '零创游戏(ZerocreationGame)',
  '卢隆工作室', '念绣科技', '庆庆侠', '囚生症制作组', '紳士吉娃', '土豆花制作组',
  '养蛋人 Egg Hatcher', '致意',
  'AFOG', 'Aikasa Collective', 'Akaba Studio', 'Alkinoy', 'Alright Peaches Studio',
  'AlterStaff Inc.', 'Anime Aqua Games', 'Anime Aqua Studio', 'AsicxArt', 'AURORA Games',
  'BanzaiProject', 'Berutta Studio', 'BishuiYu Game', 'Blink Hydrate ブリンク', 'Bone Nail',
  'BYYONI Entertainment', 'Catos Game', 'Cometsoft Inc.', 'Comfy Company', 'CUTE ANIME GIRLS',
  'Deer Dream Studios', 'DigitalDream', 'Domii Entertainment', 'Drunken Kitten', 'DSGame',
  'duskstudio', 'ebi-hime', 'Erotes Studio', 'Eyeguys', 'FallingDay', 'Fif', 'Fontainebleau',
  'Four Leaf Studios', 'Foy', 'Furry Dreams Lab', 'FUTU Studio', 'Galdra Studios', 'GameGate',
  'gcBronze', 'GOCORE', 'Habom Studio', 'Hollowmend', 'Hunny Bunny Studio', 'Hyein Go',
  'Inky Dreams', 'JasminsSummer Project', 'Jrock-studio', 'KONEKO', 'KXMstudio', 'lamb of game',
  'leaves', 'Lemonade Flashbang', 'Level-Buster Studio', 'Lightbulb Crew', 'Lil Hentai Games',
  'Lorenzo Redaelli', 'Love Conquers All Games', 'LuLuLuna Studio', 'Lumiere Entertainment Inc.',
  'MacKotGames', 'MAHOUMAIDEN', 'Maker製造機', 'MANATIME', 'MaouCat Studio / 魔王貓工作室',
  'Marcos Arroyo', 'Medice', 'Minsu Ock', 'Mk-II', 'Modern Visual Arts Laboratory', 'MONRA',
  'MouseKKK', 'Narrator', 'NBDR Games', 'Nefferinthia', 'Nekoday', 'NeoNight', 'Noisy Fish',
  'Nozori Games', 'Orca Layout', 'Pikselnesia', 'Pimp Studios', 'Pomodoro Lab', "Poop's",
  'Psyop', 'Raccoon Nest', 'Radical Phi', 'Renka', 'Romantic Room', 'Sad Panda Studios',
  'SEO INSEOK', 'Seona Lee', 'Shoujo City Developer', 'SimonCreative', 'Smilegate STOVE',
  'SOFTSTAR ENTERTAINMENT', 'Sohyeon Jeon', 'Sounding Stone / 老奉毊', 'Soviet Games',
  'Spacelight Studio', 'StationWorks', 'STORIA', 'Storytaco', 'Studio Klondike', 'Sujin Ri',
  'Sunseeker Games', 'TALESSHOP Co., Ltd.', 'TamikiP', 'TBF', 'Team Nekojishi', 'Team Salvato',
  'TERNOX', 'TetraScope', 'Tong Li Publishing Co.', 'Topping Palette', 'Tora Creatives',
  'Two and a Half Studios', 'U-Secret Studio', 'UrbanWanderer', 'Vifth Floor', 'Vioser',
  'Winged Cloud', 'Wisageni Studio', 'Xihe Animation', 'Xso', 'Yunjeong Yun',
];

const NON_JP = new Set(NON_JP_DEVS.map((s) => s.trim()));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** 查一个 app 的开发商；返回 null 表示这次没查到（下次再查） */
async function fetchDevs(appid, log) {
  const url = 'https://store.steampowered.com/api/appdetails?appids=' + appid + '&cc=cn&l=schinese';
  for (let t = 0; t < 6; t++) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
      });
      if (r.status === 429) {
        if (log) log(`  appdetails 被限流，等 20 秒重试（${appid}）`);
        await sleep(20000);
        continue;
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const d = j && j[appid] && j[appid].data;
      return d ? (d.developers || []).map((s) => String(s).trim()) : [];
    } catch (e) {
      if (t === 5) {
        if (log) log(`  appdetails 失败（${appid}）：${e.message}`);
        return null;
      }
      await sleep(2000 * (t + 1));
    }
  }
  return null;
}

/** 按开发商过滤掉非日本作品；查不到的默认保留（不误删） */
export async function filterJpOrigin(items, { cacheFile, delayMs = 1300, log = console.log } = {}) {
  let cache = {};
  if (cacheFile) {
    try {
      const j = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (j && typeof j === 'object') cache = j;
    } catch (e) {}
  }
  const ids = items.map((it) => String(it.appid));
  const todo = ids.filter((id) => !Array.isArray(cache[id]));
  if (todo.length) log(`  产地过滤：要查 ${todo.length} 个开发商（缓存命中 ${ids.length - todo.length}）`);
  for (let i = 0; i < todo.length; i++) {
    const id = todo[i];
    try {
      cache[id] = await fetchDevs(id, log);
    } catch (e) {
      cache[id] = null;
    }
    if ((i + 1) % 25 === 0) log(`  产地过滤：已查 ${i + 1}/${todo.length}`);
    await sleep(delayMs);
  }
  if (cacheFile && todo.length) {
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile, JSON.stringify(cache));
    } catch (e) {}
  }
  const kept = [];
  const dropped = [];
  for (const it of items) {
    const d = cache[String(it.appid)];
    if (Array.isArray(d) && d.length && d.every((x) => NON_JP.has(String(x).trim()))) {
      dropped.push(it);
    } else {
      kept.push(it);
    }
  }
  log(`  产地过滤：${items.length} → ${kept.length}（去掉 ${dropped.length} 个非日本作品）`);
  if (dropped.length) {
    log('  去掉的（前 20 个）：' + dropped.slice(0, 20).map((x) => x.name).join(' / '));
  }
  return kept;
}
