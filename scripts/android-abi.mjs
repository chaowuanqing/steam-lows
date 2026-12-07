// 只保留手机用得上的 ABI（arm64-v8a / armeabi-v7a）
// 目的：砍掉 x86 / x86_64 的 ML Kit .so（约 9MB），APK 从 ~24MB 降到 ~15MB，传输更不容易断
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GRADLE = path.join(ROOT, 'android', 'app', 'build.gradle');

if (!fs.existsSync(GRADLE)) {
  console.error('没找到 android/app/build.gradle，先跑 npx cap add android');
  process.exit(1);
}

let src = fs.readFileSync(GRADLE, 'utf8');
if (/abiFilters/.test(src)) {
  console.log('abiFilters 已经有了，跳过');
  process.exit(0);
}

const anchor = /defaultConfig\s*\{/;
if (!anchor.test(src)) {
  console.error('build.gradle 里没有 defaultConfig');
  process.exit(1);
}

src = src.replace(anchor, `defaultConfig {
        ndk {
            abiFilters 'arm64-v8a', 'armeabi-v7a'
        }`);

fs.writeFileSync(GRADLE, src);
console.log('已加上 abiFilters：arm64-v8a / armeabi-v7a');
