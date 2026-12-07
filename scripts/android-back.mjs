// 让安卓返回键走网页里的 window.szBack()
// Capacitor 默认用 webView.canGoBack() 判断，行为不稳定；这里直接接管 onBackPressed。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const cfgPath = path.join(ROOT, 'capacitor.config.json');
let appId = 'com.chaowuanqing.screeningo';
try {
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  if (cfg && cfg.appId) appId = cfg.appId;
} catch (e) {}

const main = path.join(ROOT, 'android', 'app', 'src', 'main', 'java', ...appId.split('.'), 'MainActivity.java');
if (!fs.existsSync(main)) {
  console.error('找不到 MainActivity.java：' + main);
  process.exit(1);
}

let src = fs.readFileSync(main, 'utf8');
if (src.includes('szBack')) {
  console.log('返回键钩子已存在，跳过');
  process.exit(0);
}

// 在最后一个 } 之前插入 onBackPressed
const hook = `
    @Override
    public void onBackPressed() {
        // 先问网页：还有子页面就退一格，否则交给系统（退出 App）
        try {
            this.bridge.getWebView().evaluateJavascript(
                "(function(){try{return !!(window.szBack && window.szBack());}catch(e){return false;}})()",
                value -> {
                    if (!"true".equals(value)) {
                        runOnUiThread(() -> MainActivity.super.onBackPressed());
                    }
                });
        } catch (Throwable e) {
            super.onBackPressed();
        }
    }
`;

const idx = src.lastIndexOf('}');
if (idx < 0) {
  console.error('MainActivity 结构异常');
  process.exit(1);
}
src = src.slice(0, idx) + hook + src.slice(idx);
fs.writeFileSync(main, src);
console.log('已接管返回键：' + path.basename(main));
