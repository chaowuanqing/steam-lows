# 穗织工坊（Steam 史低雷达）

一个**手机 / 电脑通用**的 Steam 特惠看板（PWA 网页应用），专门用来盯每周的 **新史低 / 史低 / 平史低**。

不用装 App：电脑上双击 `start.cmd` 起一个本地服务，手机连同一个 WiFi 打开局域网地址就能用，也可以"添加到主屏幕"。

---

## 能看到什么

- **当前 Steam 全部在售特惠**（默认国区人民币，可切地区/币种）
- 九个页签：全部特惠 / **史低** / 本周新史低 / **热门史低** / **价格最低** / **喜加一** / 平史低 / 接近史低 / 关注
  - **热门史低**：评测数 ≥1000 的游戏，先排正处在史低的，再按折扣力度（战地 / 极品飞车这类会靠前）
  - **价格最低**：≤¥10 的折扣，默认「口碑分层 + 价格」，同一个价位先给有评测数的；下拉选「价格最低」就是纯按价格排
  - **喜加一**：限时免费领取（100% off）。刷新时会额外扫一遍 Steam 的「免费」特惠列表，抓到就盖绿色「喜加一」徽章
- 每张卡片：折扣力度、现价、原价、好评率 + 评测数、发行年份、**档案史低价**
- 点卡片看详情：价格档案曲线、被观测次数、首次入档时间、最低价出现日期、ITAD 史低
- 搜索（游戏名或 AppID）、折扣筛选（≥50% / ≥75% / ≥90%）、价格上限、6 种排序
- 一键关注（★，存在本机浏览器），导出 CSV
- 手机端自动切换两列布局，底部生成主屏幕图标

## 快速开始

1. 双击 **`SteamLows.exe`**（推荐，像个真正的 App：没有地址栏、关窗就退出）
   或双击 `start.cmd`（黑窗口模式，方便看日志）
2. 第一次会自动抓一轮数据（约 3–8 分钟，一万七千条特惠），进度条在顶部

**SteamLows.exe 是什么**：一个 30KB 的桌面启动器（C# / WinForms，源码在 `launcher/Launcher.cs`）。
双击它会：后台起 node 服务（没有黑窗口）→ 等端口就绪 → 用 Chrome/Edge 的 `--app` 模式开一个独立窗口
→ 你关掉窗口时把服务一起关掉。它就是 `steam-lows` 目录里的一员，**别单独拷走**（要带着整个文件夹）。
想看它干了什么：`data/launcher.log`。

想要桌面图标：把 `Steam 史低雷达.lnk` 拖到桌面（或者右键 `SteamLows.exe` → 发送到 → 桌面快捷方式）。

**手机**：手机和电脑连同一个 WiFi，在手机浏览器输入启动窗口里打印的地址，形如
`http://192.168.1.5:8787`（网页最底下也有地址和二维码）。
iOS Safari 用「分享 → 添加到主屏幕」，Android Chrome 用「⋮ → 添加到主屏幕 / 安装应用」——
装上之后就是独立图标、全屏窗口，和原生 App 用起来一样（PWA）。

## 史低到底怎么判定的（请读这段）

Steam 官方**没有**"历史最低价"接口；SteamDB 有 Cloudflare 反爬，第三方价格站（CheapShark / IsThereAnyDeal）要么对本机限流、要么需要 API key。所以这个应用的做法是**自己攒价格档案**：

| 每次刷新时 | 判定 |
|---|---|
| 现价 **低于** 档案里的最低价 | 🟠 **新史低**（破纪录） |
| 现价 **等于** 档案最低价 | 🟢 **平史低** |
| 现价 ≤ 档案最低价 × 1.1 | 🟡 接近史低 |
| 这款游戏第一次被记录到打折 | ⚪ 首次入档（还下不了结论） |

- 每天/每 6 小时自动抓一次，把当时所有在售价格写进 `data/archive.json`
- **档案越久越准**；第 1 天只能"入档"，一周后就能出第一份「本周新史低」清单
- 每周的破纪录记录会单独存到 `data/weekly/2026-W49.json` 这种文件里，可以翻历史

如果你有 IsThereAnyDeal 的免费 API key，可以写进 `data/config.json` 的 `itadKey`（后续可用来交叉校验权威史低）。

## 目录结构

```
steam-lows/
├─ start.cmd              双击启动（起服务 + 开浏览器）
├─ 刷新一次.cmd           手动抓一轮
├─ server.mjs             HTTP 服务 + JSON API
├─ lib/
│  ├─ steam.mjs           Steam 特惠抓取与解析
│  └─ engine.mjs          价格档案、史低分类、查询
├─ public/                前端（PWA）
│  ├─ index.html / app.js / style.css
│  ├─ manifest.webmanifest / sw.js
│  └─ icons/
├─ data/                  运行时数据（自动生成）
│  ├─ config.json         配置
│  ├─ archive.json        价格档案（核心）
│  ├─ latest.json         最近一次的特惠快照
│  └─ weekly/             每周新史低记录
└─ scripts/
   ├─ refresh.mjs         命令行刷新
   └─ make_icons.py       重新生成图标
```

## 用网上的「真·史低」当基线（推荐，30 秒）

本机档案只能从今天开始攒。想**立刻**就有权威史低，接一个免费的 **IsThereAnyDeal** key：

1. 打开 <https://isthereanydeal.com/apps/my/>（登录后创建 app，复制 API key，免费）
2. 页面右上角 **⚙ 设置** → 粘贴 key → 选地区（默认中国/CNY）→ 保存
3. 点 **「补一轮史低」**（补当前榜单前 60 款），或者直接点开任意游戏详情——打开时就会现查

之后卡片上带 `ITAD` 小标签的，就是**按 ITAD 记录的 Steam 商店历史最低价**判定的：
现价 = 史低 → 🟢 平史低；史低点就在最近两周 → 🟠 新史低；现价 > 史低 → 显示差多少。

- 每款查到一次就缓存在 `data/archive.json`（字段 `itadLow` / `itadLowAt`），7 天内不重复查
- 浏览列表时，后台会顺手给这一页补 10 款（不阻塞页面）
- ITAD 限流约每分钟几十次，所以是「边用边补」，不是一次全量刷 1.7 万款
- 没填 key 就完全不影响，照旧用本地档案

## 部署到公网（GitHub Pages：免费、**电脑关机也能用**）

仓库里已经准备好 `.github/workflows/pages.yml`：每 6 小时在 GitHub 的服务器上跑一次抓取，
把结果打成静态站发到 Pages。价格档案存在 Actions 缓存里，**不进仓库、不占体积**。

1. 建一个 **public** 仓库，把整个 `steam-lows` 文件夹推上去：

```bash
cd steam-lows
git init
git add .
git commit -m "init"
git branch -M main
git remote add origin https://github.com/<你的用户名>/steam-lows.git
git push -u origin main
```

2. 仓库 **Settings → Pages → Source** 选 **GitHub Actions**
3. 打开 **Actions** 标签，手动跑一次「更新史低数据并发布」（之后每 6 小时自动跑）
4. 跑完地址就是 `https://<用户名>.github.io/steam-lows/` —— 手机打开、添加到主屏幕即可

> **为什么能关电脑**：抓取、存数据、发布全在 GitHub 的机器上，你的电脑只负责第一次 `git push`。
>
> **第一次是空的**：CI 从零开始攒档案，要一周才有「本周新史低」。想带上现在的档案，就把
> `.gitignore` 里的 `data/` 去掉，把 `data/archive.json` + `data/latest.json` 一起提交（一次性，约 10MB）。

**本地怎么验证静态版**：

```bash
node scripts/build-static.mjs          # 生成 dist/
python -m http.server 8788 -d dist     # 或者任何静态服务器
# 打开 http://localhost:8788/ ，它会在拿不到后端时自动切到 data/latest.json
```

## 打包成 APK（Capacitor 壳，GitHub Actions 自动打）

APK 是一条 **WebView 壳**：界面就是 `public/` 里这套页面，打包进 APK 本地加载，
所以**点开就是 App，没有浏览器地址栏，也不跳 Chrome**。数据仍然从线上取（不打包 7MB）。

**怎么出一个 APK**（不用装 Android Studio）：

1. 推一次代码到 `main`（改了 `public/`、`scripts/`、`package.json` 会自动触发）
2. 打开仓库 **Actions** → 「打包 APK（Capacitor 壳）」→ 等约 3–5 分钟
3. 在跑完的这次运行页面底部 **Artifacts** 下载 `suizhi-debug-apk.zip`，解压得到 `app-debug.apk`
4. 传到手机安装（要允许「未知来源」，微信会拦 APK，用网盘或数据线）

**为什么是 debug 包**：debug 包由 Gradle 自动签名（v1+v2+v3 都在），Android 11+ 直接能装；
release 包要自己用 keystore 签，而且 TWA 那套还要求域名根目录放 assetlinks —— 都不用折腾了。

**更新**：重新下载新 APK 覆盖安装即可，关注列表和设置不会丢。

**能力边界**（提前知道省得踩坑）：本质还是网页，所以没有系统推送/桌面小组件；
好处是改界面改文案**不用重新发版**，线上改完 App 里刷新就是新的。

## 配置 `data/config.json`

| 字段 | 说明 |
|---|---|
| `cc` | 地区/币种：`cn` `us` `hk` `tw` `jp` `eu` `uk`。**换币种会自动重开档案**（旧档备份成 `.bak.json`） |
| `lang` | 语言，默认 `schinese` |
| `refreshHours` | 自动刷新间隔，默认 12（一次全量要抓 190 页，太频繁会被 Steam 限流） |
| `maxPages` | 每次抓多少页，0 = 全量（约 190 页 / 1.7 万条） |
| `port` | 端口，默认 8787 |
| `autoRefresh` | 服务开着时是否自动刷新 |
| `itadKey` | 可选，IsThereAnyDeal API key |

## 关于刷新和限流

- 一次全量刷新 ≈ 190 个请求、**5–8 分钟**，进度条会走；期间页面可以正常用
- Steam 对连续大量请求会**临时拒绝连接**（表现为 `fetch failed` / 连接超时）。遇到了就**等 10–30 分钟**再点刷新，别连着猛刷
- 没抓全的那一轮不会污染档案：缺席统计只在「完整抓取」时才计入，列表也会和上一次的快照合并，不会突然少一大半

## 排序说明

默认「智能排序」= 值不值得看（史低优先）→ 有没有名气（评测数）→ 好评率 × 折扣，
会把「原价几万、卖 3 块钱」的凑数素材包压到后面。
评测数来自 Steam 搜索页，**如果某一轮抓取时没有这个字段**（比如只抓到部分页），排序会退化成按折扣排序，下次完整刷新后自动恢复。

## 在电脑上看手机效果

打开 `http://localhost:8787/mobile-preview.html`，同一页面里并排渲染 1080 / 390 / 744 三种宽度，改样式时不用真机来回切。


## 接口（想接别的东西可以用）

- `GET /api/state` 档案状态与各类计数
- `GET /api/list?tab=low&q=&sort=discount&page=1&pageSize=48&minDiscount=75&maxPrice=50`
- `GET /api/game/:appid` 单款游戏的档案与价格点
- `POST /api/refresh` 触发一次刷新（后台跑）
- `GET /api/weekly` 每周新史低记录
- `GET /api/export.csv` 导出

## 常见问题

**手机打不开？** 电脑防火墙要放行 Node（"专用网络"），并且两个设备在同一网段；公司/酒店 WiFi 常隔离设备。

**端口被占用？** 改 `data/config.json` 里的 `port`，重启。

**数据看着旧？** 点右上角「刷新」，或双击 `刷新一次.cmd`。

**"史低"页签是空的？** 档案第一天没有历史可比，攒够一天以上就有了。
