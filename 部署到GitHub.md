# 部署到 GitHub Pages + 打包 APK（详细版）

目标：把这个项目变成**一个公开网址**，GitHub 的服务器每 6 小时自动抓一次数据、自动发布。
之后你的电脑关机、断网、重装都没关系，手机和朋友的 APK 都能正常用。

预计动手时间：**20 分钟**（其中 10 分钟是等 Actions 跑）。

---

## 0. 准备

| 需要 | 怎么弄 |
|---|---|
| GitHub 账号 | <https://github.com/signup>，免费 |
| Git | 本机没装，先装：在 PowerShell 里跑 `winget install --id Git.Git -e`，或下载 <https://git-scm.com/download/win> |
| 装完验证 | **重开一个** PowerShell 窗口，`git --version` 能打印版本号就行 |

装完第一次用，配两行身份（提交记录里显示的名字，随便写）：

```powershell
git config --global user.name "你的名字"
git config --global user.email "你的邮箱@example.com"
```

---

## 1. 把项目变成 git 仓库并提交

```powershell
cd C:\Users\20253\Documents\deepseek-harness\default-workspace\steam-lows
git init
git add .
git commit -m "Steam 史低雷达"
```

`.gitignore` 已经把 `data/`（价格档案）和 `dist/`（打包产物）排除了，所以这一步只会提交源码，几 MB。

> 如果你想把现在这份 1 天的档案一起带走：先编辑 `.gitignore`，把 `data/` 那一行删掉，再执行
> `git add data/archive.json data/latest.json`。档案约 10MB，一次性。**不带也能用**，只是 CI 要从零攒。

---

## 2. 在 GitHub 建仓库

网页操作：

1. 右上角 **+ → New repository**
2. Repository name：`steam-lows`（随便，但 URL 会用它）
3. 选 **Public**（Actions 分钟数无限；私有仓库每月 2000 分钟也够，但更紧）
4. **不要**勾 "Add a README file"、".gitignore"、"license"（会和本地文件打架）
5. Create repository

建完页面会显示地址，形如：

```
https://github.com/你的用户名/steam-lows.git
```

---

## 3. 推送上去

```powershell
git branch -M main
git remote add origin https://github.com/你的用户名/steam-lows.git
git push -u origin main
```

### 认证怎么过（会弹窗问账号密码）

GitHub 早就不认账号密码了，**密码位置要填 Personal Access Token**：

1. GitHub 右上角头像 → **Settings** → 左下 **Developer settings** → **Personal access tokens** → **Tokens (classic)**
2. **Generate new token (classic)** → Note 随便 → Expiration 选 90 天 → 勾 **`repo`**（整个大类）
3. 生成后**立刻复制**（只显示一次）
4. 回到命令行：Username 填你的用户名，**Password 粘贴这个 token**

> 嫌麻烦的替代方案：装 **GitHub Desktop**（<https://desktop.github.com>），登录后
> "Add existing repository" 选这个文件夹，点 Publish repository，一次搞定，不用碰 token。

推成功的标志：`main -> main` 之类的输出，网页刷新能看到一排文件。

---

## 4. 打开 Pages

仓库页面 → **Settings** → 左侧 **Pages** → **Build and deployment**

- **Source** 选 **GitHub Actions**（不要选 "Deploy from a branch"）
- 不需要填别的

---

## 5. 手动跑第一次

仓库 → **Actions** 标签 → 左侧「**更新史低数据并发布**」→ 右边 **Run workflow** → 分支选 `main` → 绿色按钮。

点进去看进度，四个步骤大概耗时：

| 步骤 | 耗时 | 说明 |
|---|---|---|
| 取回价格档案 | 5 秒 | 第一次没有缓存，显示 "Cache not found"，正常 |
| 抓取一轮 | **8–15 分钟** | 约 190 个请求，抓 1.7 万条；这是最慢的一步 |
| 打包静态站 | 5 秒 | 生成 dist/ |
| 发布 Pages | 1 分钟 | 部署到 CDN |

跑完在 Actions 页面的 **deploy** 步骤里能看到地址：

```
https://你的用户名.github.io/steam-lows/
```

---

## 6. 验证

电脑上打开那个地址，应该看到：

- 标题下面写「档案第 N 天 · X 分钟前更新」
- 右上角按钮是灰的「**自动更新**」（不是「刷新」）—— 说明它认出了自己跑在静态站上
- 17,000+ 条特惠、九个页签都能点

**空白/报错怎么办**：

1. F12 打开控制台，看有没有 `data/latest.json 404` → 说明打包那步失败，回去看 Actions 日志
2. 页面一直转圈 → 看 Actions 是不是还没跑完
3. 手机打开空白 → 手机浏览器强刷一次（缓存了旧 service worker）

---

## 7. 手机安装（不装 APK 也能用）

- **Android Chrome**：⋮ → **安装应用** / 添加到主屏幕
- **iOS Safari**：分享 → **添加到主屏幕**

装上就是独立图标 + 全屏窗口，和原生 App 没差别，**电脑关着也照常打开**。

---

## 8. 打包 APK（PWABuilder）

1. 打开 <https://www.pwabuilder.com>
2. 输入 `https://你的用户名.github.io/steam-lows/` → **Start**
3. 等它分析完，看两个关键项：
   - **Manifest** 应该绿（名字、图标、start_url 都有）
   - **Service Worker** 应该绿（离线缓存）
4. 点 **Package for stores** → **Android**
5. 选项：
   - **Package ID**：`com.你的名字.steamlows`（**定下来就别改**，改了算另一个 App，没法覆盖升级）
   - **App name**：Steam 史低雷达
   - **Version**：1.0.0
   - **Signing**：选 **Create new**（PWABuilder 帮你生成签名密钥）
6. 它会给你一个 zip，里面有：
   - `*.apk` —— 直接能装
   - `*.aab` —— 上架 Google Play 用（你不用管）
   - `signing.keystore` + `signing-key-info.txt` —— **务必自己存好**，以后升级同一个 App 要用它重新签名

### 发给别人

- 微信/QQ 直接发 `.apk` 会被拦 → **压成 zip**，或者传网盘（百度网盘/蓝奏云）发链接
- 对方下载后：文件管理里点开 → 允许「未知来源安装」→ 安装
- 如果对方之前装过不同签名的版本：先卸载旧的再装

---

## 9. 日常维护

### 改刷新频率

`.github/workflows/pages.yml` 里这行，**是 UTC 时间**（北京时间 -8 小时）：

```yaml
- cron: '17 */6 * * *'   # 每 6 小时（UTC 的 :17 分）
```

### 换地区 / 币种（默认国区 CNY）

CI 每次都会重建 `data/`，所以配置要跟着提交上去：

1. 把 `.gitignore` 里 `data/` 改成只忽略档案：
   ```
   data/archive.json
   data/latest.json
   data/state.json
   data/weekly/
   data/*.log
   ```
2. 提交 `data/config.json`（把 `"cc": "cn"` 改成 `us` 等）

### 加 ITAD key（要公开仓库就千万别写进文件）

1. 仓库 **Settings → Secrets and variables → Actions → New repository secret**
2. Name：`ITAD_KEY`，Value：你的 key
3. workflow 的「抓取一轮」步骤前加一行，把 key 写进 config：

```yaml
      - name: 写入 ITAD key
        if: ${{ secrets.ITAD_KEY != '' }}
        run: |
          node -e "const fs=require('fs');const p='data/config.json';let c={};try{c=JSON.parse(fs.readFileSync(p))}catch(e){};c.itadKey=process.env.K;c.itadCountry='cn';fs.writeFileSync(p,JSON.stringify(c))"
        env:
          K: ${{ secrets.ITAD_KEY }}
```

> 注意：CI 每次的档案在缓存里，ITAD 补全的数据也会跟着缓存走，所以会一直累积。

### 看档案长了多少

站点页脚「史低判定基于本地价格档案（X 起）」和左上角「档案第 N 天」。
也可以 Actions → 该次运行 → 日志里「打包静态站」会打印 `档案第 N 天`。

---

## 10. 常见错误对照

| 现象 | 原因 | 解决 |
|---|---|---|
| Actions 红叉，日志 `fetch failed` | Steam 限流 GitHub 的 IP | workflow 已内置重试；还失败就等下一轮，或手动重跑 |
| Actions 红叉，`没有 data/latest.json` | 抓取没成功就进了打包 | 同上，确认抓取步骤成功 |
| Pages 地址 404 | Source 没选 GitHub Actions，或者部署还没跑完 | Settings → Pages 检查 |
| 页面能开但没数据 | `data/latest.json` 没生成 | Actions 日志里看打包步骤 |
| 手机打开是白屏 | 旧 service worker 缓存 | 手机浏览器设置里清站点数据，或改地址加 `?v=2` |
| APK 装不上 | 未知来源没开 / 签名冲突 | 开权限；卸载旧版本 |
| `git push` 报 403 | token 没勾 repo 或过期 | 重新生成 token |

---

## 附：本地不部署也能验证静态版

```powershell
node scripts/build-static.mjs
# 用任意静态服务器起 dist/：
python -m http.server 8788 -d dist
# 打开 http://localhost:8788/ —— 拿不到后端时会自动切到 data/latest.json
```
