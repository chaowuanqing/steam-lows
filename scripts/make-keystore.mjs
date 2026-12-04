/**
 * 生成固定签名用的 keystore（**只跑一次**，之后一直用同一个，别删）。
 *
 * 为什么需要：cap add android 每次构建都现生成原生工程，debug 包默认用 CI runner
 * 上自动生成的 ~/.android/debug.keystore —— 每个 runner 的钥匙都不一样，于是每个版本
 * 的签名都不同，安卓就要求先卸载旧版才能装新版（数据全丢）。
 * 固定一把自己的钥匙，签名就永远一致，以后直接覆盖安装。
 *
 * 产出：
 *   secrets/suizhi.keystore          ← 私钥本体（已在 .gitignore 里，永远不进仓库）
 *   secrets/keystore.properties      ← 口令（同上，不进仓库）
 *   secrets/keystore.base64.txt      ← 给 GitHub Secret 用的单行 base64
 *
 * 用法：
 *   node scripts/make-keystore.mjs                  # 口令自动生成
 *   node scripts/make-keystore.mjs --password xxx   # 自己指定（字母数字，别带符号）
 *   node scripts/make-keystore.mjs --force          # 覆盖已有的（**会让旧版装不上**，慎用）
 *   node scripts/make-keystore.mjs --out D:/x/y.keystore
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf('--' + k);
  return i >= 0 ? args[i + 1] : d;
};

const ALIAS = arg('alias', 'suizhi');
const OUT = path.resolve(ROOT, arg('out', 'secrets/suizhi.keystore'));
const FORCE = args.includes('--force');
const DNAME = 'CN=Suizhi Workshop, OU=chaowuanqing, O=chaowuanqing, L=Beijing, ST=Beijing, C=CN';
const VALIDITY = 10950; // 30 年

// 口令只允许字母数字：写进 keystore.properties 时不用转义，CI 里也不会被 shell 吃掉
const genPassword = () => {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 24 }, () => chars[crypto.randomInt(chars.length)]).join('');
};
const PASSWORD = arg('password', '') || genPassword();

/** 找 keytool：JAVA_HOME → 常见安装目录 → PATH */
function findKeytool() {
  const exe = process.platform === 'win32' ? 'keytool.exe' : 'keytool';
  const cands = [];
  if (process.env.JAVA_HOME) cands.push(path.join(process.env.JAVA_HOME, 'bin', exe));
  for (const base of ['C:/Program Files/Java', 'C:/Program Files/Eclipse Adoptium', 'C:/Program Files/Android/Android Studio/jbr']) {
    try {
      for (const d of fs.readdirSync(base)) {
        cands.push(path.join(base, d, 'bin', exe), path.join(base, d, 'contents', 'bin', exe), path.join(base, d, 'jre', 'bin', exe));
      }
    } catch {}
  }
  cands.push('C:/Program Files/Android/Android Studio/jbr/bin/keytool.exe');
  for (const c of cands) if (fs.existsSync(c)) return c;
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', [exe], { encoding: 'utf8' });
    const first = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
    if (first) return first;
  } catch {}
  return null;
}

const b64Of = (file) => fs.readFileSync(file).toString('base64');

function report(keystore, note) {
  const base64 = b64Of(keystore);
  const outDir = path.dirname(keystore);
  const b64File = path.join(outDir, 'keystore.base64.txt');
  fs.writeFileSync(b64File, base64 + '\n');

  console.log('');
  console.log('=== 密钥库 ===');
  console.log(`  文件      ${keystore}`);
  console.log(`  大小      ${fs.statSync(keystore).size} 字节`);
  console.log(`  SHA-256   ${crypto.createHash('sha256').update(fs.readFileSync(keystore)).digest('hex')}`);
  console.log(`  alias     ${ALIAS}`);
  console.log(`  base64    ${b64File}（${base64.length} 字符）`);
  if (note) console.log(`  说明      ${note}`);
  console.log('');
  console.log('=== 去 GitHub 加 4 个 Secret（Settings → Secrets and variables → Actions）===');
  console.log('  ANDROID_KEYSTORE_BASE64    = keystore.base64.txt 的整行内容');
  console.log('  ANDROID_KEYSTORE_PASSWORD  = 见 secrets/keystore.properties');
  console.log('  ANDROID_KEY_ALIAS          = ' + ALIAS);
  console.log('  ANDROID_KEY_PASSWORD       = 同 ANDROID_KEYSTORE_PASSWORD');
  console.log('');
  console.log('或者用脚本一次设完：node scripts/gh-secrets.mjs --repo chaowuanqing/steam-lows --token ghp_xxx');
}

const keytool = findKeytool();
if (!keytool) {
  console.error('[x] 找不到 keytool。装个 JDK 17+（或把 JAVA_HOME 指过去）再跑。');
  process.exit(1);
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });

if (fs.existsSync(OUT) && !FORCE) {
  console.log(`已经存在：${OUT}`);
  console.log('沿用现有的（同一把钥匙才能覆盖安装）。要重做加 --force —— 注意那样旧版就装不上了，必须先卸载。');
  report(OUT, '沿用已有密钥库');
  process.exit(0);
}

console.log(`用 ${keytool} 生成 RSA-2048（PKCS12，有效期 ${VALIDITY} 天）…`);
const keytoolArgs = [
  '-genkeypair', '-v',
  '-keystore', OUT,
  '-storetype', 'PKCS12',
  '-keyalg', 'RSA',
  '-keysize', '2048',
  '-validity', String(VALIDITY),
  '-alias', ALIAS,
  '-storepass', PASSWORD,
  '-keypass', PASSWORD,
  '-dname', DNAME,
];
try {
  execFileSync(keytool, keytoolArgs, { stdio: ['ignore', 'ignore', 'pipe'] });
} catch (e) {
  // 沙箱里 spawn 外部程序可能报 EPERM：把命令原样给出来，让人在终端里自己跑一次
  if (e.code === 'EPERM' || e.code === 'EACCES') {
    console.error(`[x] 这个终端不让脚本起 keytool（${e.code}）。`);
    console.error('    把下面这条命令复制到终端里跑一次，然后再回来跑本脚本（会识别已有的密钥库）：\n');
    const quote = (s) => (/[\s"]/.test(s) ? `"${s}"` : s);
    console.error(`  ${quote(keytool)} ${keytoolArgs.map(quote).join(' ')}`);
    console.error(`\n  口令是：${PASSWORD}`);
    console.error(`  跑完把 secrets/keystore.properties 写好：storeFile=suizhi.keystore / storePassword=${PASSWORD} / keyAlias=${ALIAS} / keyPassword=${PASSWORD}`);
    process.exit(1);
  }
  throw e;
}

// 口令落在同一目录，和密钥库一起被 .gitignore 挡住
const propsFile = path.join(path.dirname(OUT), 'keystore.properties');
fs.writeFileSync(
  propsFile,
  `storeFile=${path.relative(path.dirname(OUT), OUT).replace(/\\/g, '/')}\n` +
    `storePassword=${PASSWORD}\n` +
    `keyAlias=${ALIAS}\n` +
    `keyPassword=${PASSWORD}\n`
);

report(OUT, `口令已写进 ${propsFile}`);
console.log('⚠️ 这两个文件（.keystore / .properties）别删也别传给别人；丢了的话以后只能换钥匙重装。');
