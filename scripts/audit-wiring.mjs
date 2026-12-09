// 转接自查：UI 元素 → JS 绑定 → 插件方法 → 构建产物，全链路对齐检查
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'C:\\Users\\20253\\Documents\\deepseek-harness\\default-workspace\\steam-lows';
const PUB = path.join(ROOT, 'public');
const JAVA = path.join(ROOT, 'plugins', 'screen-lingo', 'android', 'src', 'main', 'java', 'com', 'chaowuanqing', 'screeningo', 'ScreenLingoPlugin.java');

const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const jsFiles = fs.readdirSync(PUB).filter((f) => f.endsWith('.js'));
const allJs = Object.fromEntries(jsFiles.map((f) => [f, fs.readFileSync(path.join(PUB, f), 'utf8')]));
const java = fs.readFileSync(JAVA, 'utf8');

// 1) HTML 里的 id / class
const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

// 2) JS 里引用的 id
const problems = [];
const dynamicallyCreated = new Set();      // 由 JS 创建的元素
for (const [f, src] of Object.entries(allJs)) {
  for (const m of src.matchAll(/createElement\([^)]*\)[\s\S]{0,80}?\.id\s*=\s*'([^']+)'/g)) dynamicallyCreated.add(m[1]);
  for (const m of src.matchAll(/\bid="([a-zA-Z0-9_-]+)"/g)) dynamicallyCreated.add(m[1]);
}
for (const [f, src] of Object.entries(allJs)) {
  const refs = new Set();
  for (const m of src.matchAll(/getElementById\('([^']+)'\)/g)) refs.add(m[1]);
  for (const m of src.matchAll(/querySelector\('#([a-zA-Z0-9_-]+)/g)) refs.add(m[1]);
  for (const id of refs) {
    if (htmlIds.has(id) || dynamicallyCreated.has(id)) continue;
    // 可选元素（有 if (el) 保护）不算断点
    const guarded = new RegExp('if\\s*\\(\\s*\\w+\\s*\\)[^;]{0,80}' + id).test(src) || src.includes("getElementById('" + id + "')");
    if (id === 'vp') continue;   // 调试用，可缺
    problems.push(`${f}: 引用了不存在的元素 #${id}`);
  }
}

// 3) JS 调用的插件方法
const javaMethods = new Set(
  [...java.matchAll(/@PluginMethod\s*(?:\([^)]*\))?\s*\n\s*public\s+(?:void|boolean|String|int)\s+(\w+)\s*\(/g)].map((m) => m[1])
);
const calledPluginMethods = new Set();
for (const [f, src] of Object.entries(allJs)) {
  for (const m of src.matchAll(/Plugins\.ScreenLingo/g)) {}
  for (const m of src.matchAll(/getPlug\(\)\s*\.?\s*(\w+)\(/g)) calledPluginMethods.add(m[1]);
  for (const m of src.matchAll(/Plugins\.ScreenLingo\.(\w+)\(/g)) calledPluginMethods.add(m[1]);
  for (const m of src.matchAll(/\bplugin\.(\w+)\(/g)) calledPluginMethods.add(m[1]);
  for (const m of src.matchAll(/\bp\.(\w+)\(/g)) calledPluginMethods.add(m[1]);
}
for (const m of calledPluginMethods) {
  if (!javaMethods.has(m)) {
    const line = (allJs['app.js'] + allJs['galgame-ui.js'] + allJs['dl-ui.js'] + allJs['image-ui.js'] + allJs['translate-ui.js']);
    const isPluginCall = new RegExp('(getPlug\\(\\)|Plugins\\.ScreenLingo|Capacitor\\.Plugins\\.ScreenLingo|plugin)\\.?' + m).test(line);
    if (isPluginCall) problems.push(`JS 调用了插件方法 ${m}()，但 Java 里没有 @PluginMethod`);
  }
}

// 4) 插件方法有没有被 UI 用到（注册了但没接）
const unused = [...javaMethods].filter((m) => !calledPluginMethods.has(m));

// 5) 构建产物是否包含所有 public 文件
const wwwDir = path.join(ROOT, 'www');
let wwwMissing = [];
if (fs.existsSync(wwwDir)) {
  for (const f of fs.readdirSync(PUB)) {
    if (!fs.existsSync(path.join(wwwDir, f))) wwwMissing.push(f);
  }
}

// 6) index.html 脚本引用是否都存在
const scriptRefs = [...html.matchAll(/<script src="\/([^"?]+)/g)].map((m) => m[1]);
const missingScripts = scriptRefs.filter((s) => !fs.existsSync(path.join(PUB, s)));

console.log('==== 转接自查 ====');
console.log('HTML 元素 id:', htmlIds.size);
console.log('JS 文件:', jsFiles.join(', '));
console.log('Java @PluginMethod:', [...javaMethods].join(', '));
console.log('JS 调用到的插件方法:', [...calledPluginMethods].join(', '));
console.log('');
console.log(problems.length ? '❌ 断点：\n - ' + problems.join('\n - ') : '✅ 元素/方法接线没有断点');
console.log(unused.length ? 'ℹ️ 注册了但界面没用到的方法: ' + unused.join(', ') : '');
console.log(missingScripts.length ? '❌ HTML 引用了不存在的脚本: ' + missingScripts.join(', ') : '✅ 脚本引用齐全');
console.log(wwwMissing.length ? '⚠️ www/ 里缺: ' + wwwMissing.join(', ') : '✅ www/ 与 public/ 一致');
