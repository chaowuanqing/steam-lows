// 把 Winlator 运行时（Wine + Box64 + XServer + 原生渲染库 + rootfs 资源）内置进穗织工坊。
// 来源：wowmancode/vst-bridge-android 固定提交（它已经完整导入了 brunodev85/winlator 运行时）
// 生成 android/winlator-runtime 库模块，并让 app / screen-lingo 插件依赖它。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ANDROID = path.join(ROOT, 'android');
const MODULE = path.join(ANDROID, 'winlator-runtime');
const COMMIT = 'b09be5fa91805c195da25084e532b66622c232e0';
const URL = `https://codeload.github.com/wowmancode/vst-bridge-android/tar.gz/${COMMIT}`;
const SRCROOT = `/tmp/vst-bridge-android-${COMMIT}/app/src/main`;

function sh(cmd, args) {
  const r = execFileSync(cmd, args, { stdio: 'inherit' });
  return r;
}
function copyDir(src, dst) {
  if (!fs.existsSync(src)) throw new Error('missing ' + src);
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

if (!fs.existsSync(ANDROID)) {
  console.error('[winlator] 缺少 android 工程，请先 npx cap add android');
  process.exit(1);
}

// 下载含完整 Winlator 运行时的参考工程（缓存到 /tmp）
const tarball = '/tmp/vst-bridge-android.tar.gz';
if (!fs.existsSync(SRCROOT)) {
  console.log('[winlator] 下载 Winlator runtime 源包…');
  sh('curl', ['-fsSL', '--retry', '5', '--retry-delay', '3', URL, '-o', tarball]);
  sh('tar', ['-xzf', tarball, '-C', '/tmp']);
}
for (const need of ['java/com/winlator', 'res', 'cpp', 'assets']) {
  if (!fs.existsSync(path.join(SRCROOT, need))) {
    console.error('[winlator] 源包里缺 ' + need);
    process.exit(1);
  }
}

fs.rmSync(MODULE, { recursive: true, force: true });
copyDir(path.join(SRCROOT, 'java/com/winlator'), path.join(MODULE, 'src/main/java/com/winlator'));
copyDir(path.join(SRCROOT, 'res'), path.join(MODULE, 'src/main/res'));
copyDir(path.join(SRCROOT, 'cpp'), path.join(MODULE, 'src/main/cpp'));
copyDir(path.join(SRCROOT, 'assets'), path.join(MODULE, 'src/main/assets'));

fs.writeFileSync(path.join(MODULE, 'src/main/AndroidManifest.xml'), `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application>
        <activity
            android:name="com.winlator.MainActivity"
            android:exported="false"
            android:theme="@style/AppThemeDark"
            android:screenOrientation="sensor"
            android:configChanges="keyboard|keyboardHidden|orientation|screenSize|screenLayout|smallestScreenSize|density|navigation" />
        <activity
            android:name="com.winlator.XServerDisplayActivity"
            android:exported="false"
            android:theme="@style/AppThemeFullscreenDark"
            android:supportsPictureInPicture="true"
            android:launchMode="singleTask"
            android:configChanges="keyboard|keyboardHidden|orientation|screenSize|screenLayout|smallestScreenSize|density|navigation"
            android:screenOrientation="sensorLandscape" />
        <activity
            android:name="com.winlator.ControlsEditorActivity"
            android:exported="false"
            android:theme="@style/AppThemeFullscreenDark"
            android:screenOrientation="sensorLandscape" />
        <activity
            android:name="com.winlator.ExternalControllerBindingsActivity"
            android:exported="false"
            android:theme="@style/AppThemeDark"
            android:screenOrientation="sensor" />
    </application>
</manifest>
`);

fs.writeFileSync(path.join(MODULE, 'build.gradle'), `apply plugin: 'com.android.library'

android {
    namespace 'com.winlator'
    compileSdk 35
    ndkVersion '24.0.8215888'

    defaultConfig {
        minSdk 26
        targetSdk 34
        ndk { abiFilters 'arm64-v8a' }
    }

    compileOptions {
        sourceCompatibility JavaVersion.VERSION_17
        targetCompatibility JavaVersion.VERSION_17
    }

    externalNativeBuild {
        cmake {
            path 'src/main/cpp/CMakeLists.txt'
            version '3.22.1'
        }
    }

    packaging {
        jniLibs { useLegacyPackaging true }
    }

    lint { abortOnError false }
}

dependencies {
    implementation 'androidx.appcompat:appcompat:1.6.1'
    implementation 'androidx.preference:preference:1.2.1'
    implementation 'com.google.android.material:material:1.4.0'
    implementation 'com.github.luben:zstd-jni:1.5.2-3@aar'
    implementation 'org.tukaani:xz:1.10'
    implementation 'org.apache.commons:commons-compress:1.27.1'
}
`);

// Winlator 源码里用 switch(资源 id)（如 R.id.container_list），AGP 8 默认非 final R 会报 constant expression required
const props = path.join(ANDROID, 'gradle.properties');
if (fs.existsSync(props)) {
  let p = fs.readFileSync(props, 'utf8');
  if (!/android\.nonFinalResIds\s*=/.test(p)) p += '\nandroid.nonFinalResIds=false\nandroid.nonTransitiveRClass=false\n';
  fs.writeFileSync(props, p);
}

// 提升 app minSdk 到 26（Winlator runtime 要求 Android 8+）
const vars = path.join(ANDROID, 'variables.gradle');
if (fs.existsSync(vars)) {
  let v = fs.readFileSync(vars, 'utf8');
  v = v.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 26');
  fs.writeFileSync(vars, v);
}

// settings.gradle 加模块
const settings = path.join(ANDROID, 'settings.gradle');
let s = fs.readFileSync(settings, 'utf8');
if (!/['\"]:winlator-runtime['\"]/.test(s)) {
  s = s.trimEnd() + "\ninclude ':winlator-runtime'\n";
  fs.writeFileSync(settings, s);
}
// app 依赖（插到最后一个 dependencies {，即 module 级依赖，不是 buildscript 的）
function addProjectDep(file) {
  let t = fs.readFileSync(file, 'utf8');
  if (t.includes("project(':winlator-runtime')")) return;
  const anchor = 'dependencies {';
  const idx = t.lastIndexOf(anchor);
  if (idx < 0) throw new Error('no dependencies block in ' + file);
  t = t.slice(0, idx + anchor.length) + "\n    implementation project(':winlator-runtime')" + t.slice(idx + anchor.length);
  fs.writeFileSync(file, t);
}
addProjectDep(path.join(ANDROID, 'app', 'build.gradle'));
addProjectDep(path.join(ROOT, 'plugins', 'screen-lingo', 'android', 'build.gradle'));

// 许可证/来源说明
const licDir = path.join(ANDROID, 'app', 'src', 'main', 'assets', 'licenses');
fs.mkdirSync(licDir, { recursive: true });
fs.writeFileSync(path.join(licDir, 'WinlatorRuntime.txt'),
  'Winlator runtime (Wine, Box64, XServer, Mesa/DXVK/VKD3D, rootfs, assets)\n' +
  'Source: https://github.com/brunodev85/winlator\n' +
  'Imported via: https://github.com/wowmancode/vst-bridge-android commit ' + COMMIT + '\n' +
  'License: LGPL-2.1 (Winlator); component licenses retained in assets/runtime and project licenses.\n' +
  'Corresponding source: see the URL above.\n');

console.log('[winlator] 运行时模块已生成：' + MODULE);
