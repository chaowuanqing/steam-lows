// 把 kr-engine/classes2.dex 合进 Gradle 产出的 APK，然后 zipalign + 用固定 keystore 重签。
// CI: node scripts/android-kr-merge.mjs
// 本地: node scripts/android-kr-merge.mjs [base.apk] [out.apk]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ANDROID = path.join(ROOT, 'android');
// 注意：ONS 的 dex 放前面，让它自带的 org.libsdl.app.SDLActivity（2.26.3）优先；
// KR 的 classes2.dex 里也有同名 SDLActivity，放后面避免把 ONS 的覆盖掉。
const ENGINE_DEXES = [
  path.join(ROOT, 'ons-engine', 'classes.dex'),
  path.join(ROOT, 'kr-engine', 'classes2.dex'),
];
const BASE_APK = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(ANDROID, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const OUT_APK = process.argv[3] ? path.resolve(process.argv[3]) : BASE_APK;

for (const dex of ENGINE_DEXES) {
  if (!fs.existsSync(dex)) {
    console.error('[merge] 找不到引擎 dex: ' + dex);
    process.exit(1);
  }
}
if (!fs.existsSync(BASE_APK)) {
  console.error('[kr-merge] 找不到 APK: ' + BASE_APK);
  process.exit(1);
}

function findAndroidHome() {
  for (const c of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, process.env.ANDROID_SDK_DIR]) {
    if (c && fs.existsSync(c)) return c;
  }
  const local = path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
  if (fs.existsSync(local)) return local;
  throw new Error('找不到 Android SDK，请设置 ANDROID_HOME');
}
function findTool(home, name) {
  const dir = path.join(home, 'build-tools');
  if (!fs.existsSync(dir)) throw new Error('找不到 build-tools: ' + dir);
  const versions = fs.readdirSync(dir).sort().reverse();
  for (const v of versions) {
    for (const suffix of ['', '.bat', '.exe']) {
      const p = path.join(dir, v, name + suffix);
      if (fs.existsSync(p)) return p;
    }
  }
  throw new Error('找不到工具 ' + name);
}
function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('命令失败：' + cmd + ' ' + args.join(' '));
}

const ksProps = path.join(ANDROID, 'keystore.properties');
if (!fs.existsSync(ksProps)) {
  console.error('[kr-merge] 找不到 android/keystore.properties（先跑 scripts/android-sign.mjs）');
  process.exit(1);
}
const props = {};
for (const line of fs.readFileSync(ksProps, 'utf8').split(/\r?\n/)) {
  const i = line.indexOf('=');
  if (i > 0) props[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}
const ksPath = path.join(ANDROID, props.storeFile);
if (!fs.existsSync(ksPath)) {
  console.error('[kr-merge] 找不到 keystore: ' + ksPath);
  process.exit(1);
}

const home = findAndroidHome();
const zipalign = findTool(home, 'zipalign');
const apksigner = findTool(home, 'apksigner');
const work = path.join(ANDROID, 'app', 'build', 'outputs', 'apk', 'debug', '.kr-merge');
fs.mkdirSync(work, { recursive: true });
const aligned = path.join(work, 'with-kr-aligned.apk');
const signed = path.join(work, 'with-kr-signed.apk');

const py = process.platform === 'win32' ? 'python' : 'python3';
let curApk = BASE_APK;
for (let i = 0; i < ENGINE_DEXES.length; i++) {
  const next = path.join(work, 'with-engine-' + i + '.apk');
  run(py, [path.join(__dirname, 'apk-add-dex.py'), curApk, ENGINE_DEXES[i], next]);
  curApk = next;
}
run(zipalign, ['-f', '-P', '16', '4', curApk, aligned]);
run(apksigner, [
  'sign',
  '--ks', ksPath,
  '--ks-key-alias', props.keyAlias,
  '--ks-pass', 'pass:' + props.storePassword,
  '--key-pass', 'pass:' + (props.keyPassword || props.storePassword),
  '--min-sdk-version', '26',
  '--v1-signing-enabled', 'false',
  '--v2-signing-enabled', 'true',
  '--v3-signing-enabled', 'true',
  '--out', signed,
  aligned,
]);
run(apksigner, ['verify', '--verbose', '--min-sdk-version', '26', signed]);
fs.copyFileSync(signed, OUT_APK);
console.log('[kr-merge] 已合并引擎 dex 并重新签名：' + OUT_APK);
