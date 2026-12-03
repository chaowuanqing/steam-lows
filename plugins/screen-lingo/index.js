/* 屏幕翻译插件的 JS 侧。
 * 页面里也可以直接调 window.Capacitor.Plugins.ScreenLingo（原生注入的代理）。
 * 网页版（浏览器里）没有这个能力，available() 会返回 false。
 */
const P = () => (typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenLingo) || null;

export function available() {
  return !!P();
}

export async function status() {
  const p = P();
  if (!p) throw new Error('仅 APK 内可用');
  return p.status();
}

export async function start() {
  const p = P();
  if (!p) throw new Error('仅 APK 内可用');
  return p.start();
}

export async function stop() {
  const p = P();
  if (!p) throw new Error('仅 APK 内可用');
  return p.stop();
}

export default { available, status, start, stop };
