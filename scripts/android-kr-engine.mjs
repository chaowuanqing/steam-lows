// 把内置 KiriKiri2（KR）运行时接进 Capacitor 的安卓工程。
// 运行时文件放在仓库根 kr-engine/（CI 构建时会从 galgame-hub 固定提交下载）：
//   kr-engine/assets, kr-engine/jniLibs, kr-engine/classes2.dex, kr-engine/licenses
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ANDROID = path.join(ROOT, 'android');
const GRADLE = path.join(ANDROID, 'app', 'build.gradle');
const MANIFEST = path.join(ANDROID, 'app', 'src', 'main', 'AndroidManifest.xml');
const RUNTIME = path.join(ROOT, 'kr-engine');

for (const need of ['assets', 'jniLibs', 'classes2.dex']) {
  if (!fs.existsSync(path.join(RUNTIME, need))) {
    console.error('[kr] 缺少 kr-engine/' + need + '，先下载内置 KR 运行时');
    process.exit(1);
  }
}
if (!fs.existsSync(GRADLE) || !fs.existsSync(MANIFEST)) {
  console.error('[kr] 找不到 android 工程，先跑 npx cap add android');
  process.exit(1);
}

// ---------- 1. build.gradle：assets / jniLibs / legacy packaging ----------
let gradle = fs.readFileSync(GRADLE, 'utf8');
if (!gradle.includes('kr-engine/assets')) {
  gradle = gradle.trimEnd() + `

// >>> suizhi-kr-engine BEGIN（scripts/android-kr-engine.mjs）
android {
    sourceSets {
        main {
            assets.srcDirs += [rootProject.file('../kr-engine/assets')]
            jniLibs.srcDirs += [rootProject.file('../kr-engine/jniLibs')]
        }
    }
    packagingOptions {
        jniLibs {
            useLegacyPackaging true
        }
    }
}
// <<< suizhi-kr-engine END
`;
  fs.writeFileSync(GRADLE, gradle);
  console.log('[kr] 已给 build.gradle 加上引擎 assets / jniLibs');
}

// ---------- 2. AndroidManifest：KR2Activity + lib_name + largeHeap ----------
let m = fs.readFileSync(MANIFEST, 'utf8');
let changed = false;
if (!m.includes('org.tvp.kirikiri2.KR2Activity')) {
  const activity = `
        <!-- 内置 Kirikiroid2 运行时（类在 classes*.dex，原生库在 jniLibs） -->
        <meta-data
            android:name="android.app.lib_name"
            android:value="game" />

        <activity
            android:name="org.tvp.kirikiri2.KR2Activity"
            android:configChanges="keyboardHidden|orientation|screenLayout|screenSize|smallestScreenSize|uiMode|density|fontScale|locale|layoutDirection"
            android:exported="false"
            android:label="@string/app_name"
            android:process=":kirikiri2"
            android:screenOrientation="sensorLandscape"
            android:taskAffinity="com.chaowuanqing.suizhi.kirikiri"
            android:theme="@android:style/Theme.NoTitleBar.Fullscreen"
            android:windowSoftInputMode="adjustPan" />
`;
  if (!m.includes('</application>')) {
    console.error('[kr] AndroidManifest 里找不到 </application>');
    process.exit(1);
  }
  m = m.replace('</application>', activity + '\n    </application>');
  changed = true;
}
if (!m.includes('android:largeHeap=')) {
  m = m.replace(/<application\b/, '<application\n        android:largeHeap="true"');
  changed = true;
}
if (!m.includes('android:extractNativeLibs=')) {
  m = m.replace(/<application\b/, '<application\n        android:extractNativeLibs="true"');
  changed = true;
}
if (!m.includes('0x00020000')) {
  m = m.replace('<application', '    <uses-feature android:glEsVersion="0x00020000" android:required="true" />\n\n    <application');
  changed = true;
}
if (changed) {
  fs.writeFileSync(MANIFEST, m);
  console.log('[kr] 已把 KR2Activity / 原生库标记写进 AndroidManifest');
} else {
  console.log('[kr] AndroidManifest 已经有 KR 配置');
}

// ---------- 3. 开源许可一并放进 APK assets ----------
const licSrc = path.join(RUNTIME, 'licenses');
const licDst = path.join(ANDROID, 'app', 'src', 'main', 'assets', 'licenses');
if (fs.existsSync(licSrc)) {
  fs.mkdirSync(licDst, { recursive: true });
  for (const f of fs.readdirSync(licSrc)) {
    const from = path.join(licSrc, f);
    if (fs.statSync(from).isFile()) fs.copyFileSync(from, path.join(licDst, f));
  }
}

console.log('[kr] 内置 KR 运行时已接入（arm64-v8a / armeabi-v7a）');
