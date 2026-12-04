/**
 * 把固定签名注入 cap add android 现生成的原生工程。
 *
 * 顺序：npx cap add android → node scripts/android-brand.mjs → node scripts/android-sign.mjs → gradle
 * （android/ 不进仓库，所以签名配置不能手改，只能每次构建现场打补丁）
 *
 * CI 里读 4 个 Secret：
 *   ANDROID_KEYSTORE_BASE64 / ANDROID_KEYSTORE_PASSWORD / ANDROID_KEY_ALIAS / ANDROID_KEY_PASSWORD
 * 本地读：
 *   secrets/suizhi.keystore + secrets/keystore.properties（make-keystore.mjs 生成）
 *
 * 注入后 debug 和 release 两个 buildType 都用这把钥匙 —— 于是每个版本的签名都一样，
 * 新版可以直接覆盖安装，不用卸载。
 *
 * 用法：
 *   node scripts/android-sign.mjs                 # CI / 本地都行；没密钥时报错退出
 *   node scripts/android-sign.mjs --allow-missing # 没密钥就跳过（本地临时构建用，会退回随机 debug 签名）
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const ALLOW_MISSING = args.includes('--allow-missing');
const dirArg = args.indexOf('--dir');
const ANDROID = path.resolve(ROOT, dirArg >= 0 ? args[dirArg + 1] : 'android');
const GRADLE = path.join(ANDROID, 'app', 'build.gradle');

const BEGIN = '// >>> suizhi-sign BEGIN';
const END = '// <<< suizhi-sign END';

const env = process.env;
const ALIAS = (env.ANDROID_KEY_ALIAS || '').trim() || 'suizhi';
const STORE_PASS = env.ANDROID_KEYSTORE_PASSWORD || '';
const KEY_PASS = env.ANDROID_KEY_PASSWORD || STORE_PASS;

if (!fs.existsSync(GRADLE)) {
  console.error(`找不到 ${GRADLE}`);
  console.error('先跑一遍：npx cap add android');
  process.exit(1);
}

// ---- 1. 拿到密钥库：环境变量（CI）优先，其次本地 secrets/ ----
const base64 = (env.ANDROID_KEYSTORE_BASE64 || '').trim();
const localKeystore = path.join(ROOT, 'secrets', 'suizhi.keystore');
const localProps = path.join(ROOT, 'secrets', 'keystore.properties');

let storePass = STORE_PASS;
let keyPass = KEY_PASS;
let alias = ALIAS;
let source = '';

if (!storePass && fs.existsSync(localProps)) {
  const txt = fs.readFileSync(localProps, 'utf8');
  const pick = (k) => (txt.match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1]?.trim() || '';
  storePass = pick('storePassword');
  keyPass = pick('keyPassword') || storePass;
  alias = pick('keyAlias') || alias;
}

const hasKey = Boolean(base64) || fs.existsSync(localKeystore);
if (!hasKey || !storePass) {
  const msg = !hasKey
    ? '没有密钥库：既没有 ANDROID_KEYSTORE_BASE64，也没有 secrets/suizhi.keystore'
    : '有密钥库但没找到口令：ANDROID_KEYSTORE_PASSWORD 与 secrets/keystore.properties 都没有';
  if (ALLOW_MISSING) {
    console.log(`::warning::${msg} —— 跳过固定签名，本次用随机 debug 签名（版本之间不能覆盖安装）`);
    stripMarker();
    process.exit(0);
  }
  console.error(`[x] ${msg}`);
  console.error('   本地先跑一次：node scripts/make-keystore.mjs');
  console.error('   CI 里要配 4 个 Secret（见 交接说明.md §4.5），或者临时加 --allow-missing 跳过。');
  process.exit(1);
}

// 写进原生工程（android/ 本身不进仓库，用完就丢）
const ksDir = path.join(ANDROID, 'keystore');
fs.mkdirSync(ksDir, { recursive: true });
const ksOut = path.join(ksDir, 'suizhi.keystore');
if (base64) {
  fs.writeFileSync(ksOut, Buffer.from(base64, 'base64'));
  source = 'ANDROID_KEYSTORE_BASE64';
} else {
  fs.copyFileSync(localKeystore, ksOut);
  source = 'secrets/suizhi.keystore';
}

const propsOut = path.join(ANDROID, 'keystore.properties');
fs.writeFileSync(
  propsOut,
  `storeFile=keystore/suizhi.keystore\n` +
    `storePassword=${storePass}\n` +
    `keyAlias=${alias}\n` +
    `keyPassword=${keyPass}\n`
);

// ---- 2. 给 app/build.gradle 补 signingConfig（可重复执行，先删旧块再加）----
const BLOCK = `${BEGIN} —— 由 scripts/android-sign.mjs 生成，勿手改
def suizhiPropsFile = new File(rootProject.projectDir, 'keystore.properties')
if (suizhiPropsFile.exists()) {
    def suizhiProps = new Properties()
    suizhiPropsFile.withInputStream { suizhiProps.load(it) }
    android {
        signingConfigs {
            suizhi {
                storeFile new File(rootProject.projectDir, suizhiProps['storeFile'])
                storePassword suizhiProps['storePassword']
                keyAlias suizhiProps['keyAlias']
                keyPassword suizhiProps['keyPassword']
            }
        }
        buildTypes {
            debug { signingConfig signingConfigs.suizhi }
            release { signingConfig signingConfigs.suizhi }
        }
    }
} else {
    logger.warn('keystore.properties 不存在：本次用 Gradle 默认的随机 debug 签名')
}
${END}`;

function stripMarker() {
  if (!fs.existsSync(GRADLE)) return;
  let g = fs.readFileSync(GRADLE, 'utf8');
  const i = g.indexOf(BEGIN);
  const j = g.indexOf(END);
  if (i >= 0 && j > i) {
    fs.writeFileSync(GRADLE, (g.slice(0, i) + g.slice(j + END.length)).replace(/\n{3,}/g, '\n\n'));
  }
}

let gradle = fs.readFileSync(GRADLE, 'utf8');
const i = gradle.indexOf(BEGIN);
const j = gradle.indexOf(END);
if (i >= 0 && j > i) gradle = gradle.slice(0, i) + gradle.slice(j + END.length); // 去掉旧的
gradle = gradle.trimEnd() + '\n\n' + BLOCK + '\n';
fs.writeFileSync(GRADLE, gradle);

// ---- 3. 回执 ----
const sha = crypto.createHash('sha256').update(fs.readFileSync(ksOut)).digest('hex');
console.log('固定签名已注入');
console.log(`  来源    ${source}`);
console.log(`  密钥库  ${path.relative(ROOT, ksOut)}（${fs.statSync(ksOut).size} 字节，SHA-256 ${sha.slice(0, 16)}…）`);
console.log(`  alias   ${alias}`);
console.log(`  配置    ${path.relative(ROOT, propsOut)}`);
console.log(`  补丁    ${path.relative(ROOT, GRADLE)}（debug + release 都用这把钥匙）`);
