using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

namespace SuizhiWorkshop
{
    /// <summary>
    /// 穗织工坊 · 电脑版启动器
    /// 双击 → 用 Edge / Chrome 的 --app 模式打开线上站点（没有地址栏的独立窗口）。
    /// 不依赖 Node，不需要本地服务；电脑能上网就能用。
    /// </summary>
    internal static class Program
    {
        private const string Url = "https://chaowuanqing.github.io/steam-lows/";

        [STAThread]
        private static void Main(string[] args)
        {
            bool test = Array.IndexOf(args, "--test") >= 0;
            string browser = FindBrowser();

            if (test)
            {
                string log = "URL=" + Url + Environment.NewLine +
                             "BROWSER=" + (browser ?? "(none)") + Environment.NewLine;
                try { File.WriteAllText(Path.Combine(Path.GetTempPath(), "suizhi-pc-test.txt"), log); } catch { }
                return;
            }

            try
            {
                if (browser != null)
                {
                    Process.Start(new ProcessStartInfo(browser,
                        "--app=" + Url + " --window-size=1280,900 --window-position=80,60"));
                    return;
                }
                // 没有 Edge/Chrome 就用默认浏览器
                Process.Start(new ProcessStartInfo(Url) { UseShellExecute = true });
            }
            catch (Exception e)
            {
                MessageBox.Show(
                    "打不开穗织工坊：\n" + e.Message + "\n\n可以直接在浏览器访问：\n" + Url,
                    "穗织工坊", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private static string FindBrowser()
        {
            string[] paths =
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    @"Google\Chrome\Application\chrome.exe"),
            };
            foreach (string p in paths)
            {
                try { if (File.Exists(p)) return p; } catch { }
            }
            return null;
        }
    }
}
