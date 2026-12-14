/**
 * 把品牌资源塞进 cap add android 生成出来的原生工程。
 *
 * 为什么要这一步：android/ 是每次构建临时生成的（不进仓库），
 * 系统图标、启动图、图标底色都得在生成之后覆盖一遍，否则装出来是 Capacitor 的默认外观。
 *
 * 用法：
 *   node scripts/android-brand.mjs            # 处理 ./android
 *   node scripts/android-brand.mjs --dir android
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'assets', 'android');

const args = process.argv.slice(2);
const dirArg = args.indexOf('--dir');
const ANDROID = path.resolve(ROOT, dirArg >= 0 ? args[dirArg + 1] : 'android');
const RES = path.join(ANDROID, 'app', 'src', 'main', 'res');
const APP_NAME = '穗织工坊';
const ICON_BG = '#0a0e13';

if (!fs.existsSync(RES)) {
  console.error(`找不到原生工程：${RES}`);
  console.error('先跑一遍：npx cap add android');
  process.exit(1);
}

let copied = 0;
function copyInto(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  copied++;
}

// 1. 各密度的图标（方形 / 圆形 / 自适应前景）
for (const d of fs.readdirSync(SRC).filter((n) => n.startsWith('mipmap-'))) {
  const dstDir = path.join(RES, d);
  if (!fs.existsSync(dstDir)) continue;
  for (const f of fs.readdirSync(path.join(SRC, d))) {
    copyInto(path.join(SRC, d, f), path.join(dstDir, f));
  }
}

// 2. 启动图（按原生工程里的相对路径一一对应）
const splashRoot = path.join(SRC, 'splash');
if (fs.existsSync(splashRoot)) {
  const walk = (dir, rel = '') => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? path.join(rel, e.name) : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else {
        const target = path.join(RES, r);
        if (fs.existsSync(target)) copyInto(path.join(dir, e.name), target);
      }
    }
  };
  walk(splashRoot);
}

// 3. 自适应图标的底色（默认是白色，跟深色壳不搭）
fs.writeFileSync(
  path.join(RES, 'values', 'ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${ICON_BG}</color>
</resources>
`
);

// 4. 应用名（cap add 一般已经写对了，这里兜底，防止哪天配置掉了）
const strings = path.join(RES, 'values', 'strings.xml');
if (fs.existsSync(strings)) {
  let xml = fs.readFileSync(strings, 'utf8');
  const before = xml;
  xml = xml.replace(/<string name="app_name">[^<]*<\/string>/, `<string name="app_name">${APP_NAME}</string>`);
  xml = xml.replace(/<string name="title_activity_main">[^<]*<\/string>/, `<string name="title_activity_main">${APP_NAME}</string>`);
  if (xml !== before) fs.writeFileSync(strings, xml);
}

// 5. 版本号（version.json 是唯一来源，网页和 APK 都吃它）
const versionFile = path.join(ROOT, 'version.json');
const gradleFile = path.join(ANDROID, 'app', 'build.gradle');
if (fs.existsSync(versionFile) && fs.existsSync(gradleFile)) {
  const v = JSON.parse(fs.readFileSync(versionFile, 'utf8'));
  let gradle = fs.readFileSync(gradleFile, 'utf8');
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${v.code}`);
  gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${v.name}"`);
  fs.writeFileSync(gradleFile, gradle);
  console.log(`  版本 ${v.name}（${v.code}）`);
}

console.log(`品牌资源已写入：${RES}`);
console.log(`  覆盖 ${copied} 个文件（图标 + 启动图）`);
console.log(`  图标底色 ${ICON_BG}，应用名 ${APP_NAME}`);

// 文件页要「打开任意位置的本地文件」：给 Capacitor 自带的 FileProvider 补上根路径
// （android/ 每次构建都重新生成，所以必须在这里补，不能手改 android/）
const filePathsXml = path.join(ANDROID, 'app', 'src', 'main', 'res', 'xml', 'file_paths.xml');
if (fs.existsSync(filePathsXml)) {
  fs.writeFileSync(
    filePathsXml,
    `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="my_cache_images" path="." />
    <external-files-path name="sz_external_files" path="." />
    <files-path name="sz_files" path="." />
    <root-path name="sz_root" path="/" />
</paths>
`
  );
  console.log('已补 FileProvider 路径（文件页打开文件用）');
}
// Android 10 上用传统 File API 浏览 /storage/emulated/0：
// 没有「所有文件访问」（API 30+才有），必须开 legacy 存储 + READ_EXTERNAL_STORAGE
// （android/ 每次构建重新生成，所以在这里补 <application android:requestLegacyExternalStorage="true">）
const appManifest = path.join(ANDROID, 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(appManifest)) {
  let mf = fs.readFileSync(appManifest, 'utf8');
  if (mf.includes('<application') && !mf.includes('requestLegacyExternalStorage')) {
    mf = mf.replace('<application', '<application android:requestLegacyExternalStorage="true"');
    fs.writeFileSync(appManifest, mf);
    console.log('已加 requestLegacyExternalStorage（Android 10 文件页用）');
  }
}