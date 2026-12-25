// 把内置 ONS（OnscripterYuri）引擎接进 Capacitor 安卓工程。
// 输入：ons-engine/onsyuri.apk（CI 构建时从 YuriSizuku/OnscripterYuri 固定版本下载）
// 输出：ons-engine/classes.dex、ons-engine/jniLibs/<abi>/*.so，并改 AndroidManifest / build.gradle
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ANDROID = path.join(ROOT, 'android');
const GRADLE = path.join(ANDROID, 'app', 'build.gradle');
const MANIFEST = path.join(ANDROID, 'app', 'src', 'main', 'AndroidManifest.xml');
const ONS = path.join(ROOT, 'ons-engine');
const APK = path.join(ONS, 'onsyuri.apk');
const RAW = path.join(ONS, 'raw');

if (!fs.existsSync(APK)) {
  console.error('[ons] 缺少 ons-engine/onsyuri.apk，先下载 OnscripterYuri 运行时 APK');
  process.exit(1);
}
if (!fs.existsSync(GRADLE) || !fs.existsSync(MANIFEST)) {
  console.error('[ons] 找不到 android 工程，先跑 npx cap add android');
  process.exit(1);
}
if (!fs.existsSync(path.join(ROOT, 'kr-engine', 'jniLibs'))) {
  console.error('[ons] 需要先接入 kr-engine（用于共享新版 libSDL2.so）');
  process.exit(1);
}

const py = process.platform === 'win32' ? 'python' : 'python3';
let r = spawnSync(py, [path.join(__dirname, 'ons-extract.py'), APK, RAW], { stdio: 'inherit' });
if (r.status !== 0) { console.error('[ons] 解压 OnscripterYuri APK 失败'); process.exit(1); }

// ---------- 1. dex ----------
const dexSrc = path.join(RAW, 'classes.dex');
if (!fs.existsSync(dexSrc)) { console.error('[ons] OnscripterYuri APK 里没有 classes.dex'); process.exit(1); }
fs.copyFileSync(dexSrc, path.join(ONS, 'classes.dex'));

// ---------- 2. jniLibs：ONS 的 libSDL2.so 更新（2.26.3），KR 和 ONS 共用它 ----------
const jniDst = path.join(ONS, 'jniLibs');
fs.rmSync(jniDst, { recursive: true, force: true });
for (const abi of ['arm64-v8a', 'armeabi-v7a']) {
  const srcAbi = path.join(RAW, 'lib', abi);
  if (!fs.existsSync(srcAbi)) { console.error('[ons] APK 缺少 ' + abi + ' 原生库'); process.exit(1); }
  fs.mkdirSync(path.join(jniDst, abi), { recursive: true });
  for (const f of fs.readdirSync(srcAbi)) {
    if (f.endsWith('.so')) fs.copyFileSync(path.join(srcAbi, f), path.join(jniDst, abi, f));
  }
  // 避免和 KR 的旧版 libSDL2.so 重名：删掉 KR 目录里的旧版
  const krSdl = path.join(ROOT, 'kr-engine', 'jniLibs', abi, 'libSDL2.so');
  if (fs.existsSync(krSdl)) {
    fs.rmSync(krSdl, { force: true });
    console.log('[ons] 移除 KR 旧版 ' + abi + '/libSDL2.so，改用 ONS 自带新版');
  }
}

// ---------- 3. build.gradle：加 ons-engine/jniLibs ----------
let gradle = fs.readFileSync(GRADLE, 'utf8');
if (!gradle.includes('ons-engine/jniLibs')) {
  const anchor = "jniLibs.srcDirs += [rootProject.file('../kr-engine/jniLibs')]";
  if (gradle.includes(anchor)) {
    gradle = gradle.replace(anchor, anchor + "\n            jniLibs.srcDirs += [rootProject.file('../ons-engine/jniLibs')]");
    fs.writeFileSync(GRADLE, gradle);
    console.log('[ons] build.gradle 已加 ons-engine/jniLibs');
  } else {
    console.warn('[ons] 没找到 kr-engine jniLibs 锚点，跳过 gradle 修改');
  }
}

// ---------- 4. AndroidManifest：ONScripter activity ----------
let m = fs.readFileSync(MANIFEST, 'utf8');
if (!m.includes('com.yuri.onscripter.ONScripter')) {
  if (!m.includes('</application>')) { console.error('[ons] Manifest 找不到 </application>'); process.exit(1); }
  const activity = `
        <!-- 内置 ONS（OnscripterYuri）引擎；在独立进程运行，避免和 KR 抢 SDL 状态 -->
        <activity
            android:name="com.yuri.onscripter.ONScripter"
            android:configChanges="screenSize|orientation|keyboardHidden"
            android:exported="false"
            android:label="@string/app_name"
            android:process=":ons"
            android:screenOrientation="sensorLandscape"
            android:theme="@style/AppTheme.NoActionBar" />
`;
  m = m.replace('</application>', activity + '\n    </application>');
  fs.writeFileSync(MANIFEST, m);
  console.log('[ons] AndroidManifest 已加 ONScripter');
}

// ---------- 5. 许可证说明放 assets/licenses ----------
const licDir = path.join(ANDROID, 'app', 'src', 'main', 'assets', 'licenses');
fs.mkdirSync(licDir, { recursive: true });
fs.writeFileSync(path.join(licDir, 'ONScripterYuri.txt'),
  'ONScripter Yuri (OnscripterYuri)\nSource: https://github.com/YuriSizuku/OnscripterYuri\nVersion: v0.7.7beta\nLicense: GPL-2.0\nBased on ONScripter-Jh by jh10001 / ONScripter by Studio O.G.A.\n');

console.log('[ons] 内置 ONS 运行时已接入（arm64-v8a / armeabi-v7a）');
