// 把 Winlator 安装包内置进 APK assets（用户点「安装内置 Winlator」时弹系统安装器）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'win-engine', 'winlator.apk');
const ANDROID = path.join(ROOT, 'android');
const DST = path.join(ANDROID, 'app', 'src', 'main', 'assets', 'winlator.apk');
if (!fs.existsSync(SRC)) { console.error('[win] 缺少 win-engine/winlator.apk'); process.exit(1); }
if (!fs.existsSync(ANDROID)) { console.error('[win] 找不到 android 工程'); process.exit(1); }
fs.mkdirSync(path.dirname(DST), { recursive: true });
fs.copyFileSync(SRC, DST);
const lic = path.join(ANDROID, 'app', 'src', 'main', 'assets', 'licenses');
fs.mkdirSync(lic, { recursive: true });
fs.writeFileSync(path.join(lic, 'Winlator.txt'),
  'Winlator (com.winlator)\nSource: https://github.com/brunodev85/winlator\nVersion: v11.2.0\nLicense: LGPL-2.1\nBundled as an APK asset for optional installation; not modified.\n');
console.log('[win] 内置 Winlator APK 已复制到 assets (' + (fs.statSync(DST).size / 1048576).toFixed(1) + 'MB)');
