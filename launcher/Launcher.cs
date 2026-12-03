using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace SteamLows
{
    // Steam 史低雷达 · 桌面启动器
    // 双击 = 后台起 node 服务 + 用 Chrome/Edge 的 --app 模式开一个没有地址栏的独立窗口
    // 关掉窗口 = 服务一起退出
    internal static class Program
    {
        private const int Port = 8787;
        private static string _baseDir;
        private static Process _node;
        private static readonly StringBuilder _log = new StringBuilder();

        private static void Log(string s)
        {
            _log.AppendLine(DateTime.Now.ToString("HH:mm:ss") + "  " + s);
            try
            {
                string dir = Path.Combine(_baseDir ?? ".", "data");
                Directory.CreateDirectory(dir);
                File.WriteAllText(Path.Combine(dir, "launcher.log"), _log.ToString(), Encoding.UTF8);
            }
            catch { }
        }

        [STAThread]
        private static void Main(string[] args)
        {
            bool testMode = Array.IndexOf(args, "--test") >= 0;
            _baseDir = AppDomain.CurrentDomain.BaseDirectory;
            Log("启动，目录=" + _baseDir);

            // 已经在跑就不重复起
            bool alreadyUp = PortOpen(Port);
            Log("端口 " + Port + " 已监听=" + alreadyUp);

            if (!alreadyUp)
            {
                string nodeExe = FindNode();
                if (nodeExe == null)
                {
                    Fail("没找到 Node.js。\n\n请先装一个：https://nodejs.org\n装完再双击本程序。", testMode);
                    return;
                }
                string serverJs = Path.Combine(_baseDir, "server.mjs");
                if (!File.Exists(serverJs))
                {
                    Fail("找不到 server.mjs，请把本程序放在 steam-lows 文件夹里。", testMode);
                    return;
                }

                try
                {
                    Log("node=" + nodeExe);
                    var psi = new ProcessStartInfo(nodeExe, "\"" + serverJs + "\"");
                    psi.WorkingDirectory = _baseDir;
                    psi.UseShellExecute = false;
                    psi.CreateNoWindow = true;
                    psi.RedirectStandardOutput = true;
                    psi.RedirectStandardError = true;
                    psi.StandardOutputEncoding = Encoding.UTF8;
                    psi.StandardErrorEncoding = Encoding.UTF8;
                    _node = Process.Start(psi);

                    string logPath = Path.Combine(_baseDir, "data", "app.log");
                    try { Directory.CreateDirectory(Path.Combine(_baseDir, "data")); } catch { }
                    if (File.Exists(logPath)) { }
                    var logWriter = new StreamWriter(logPath, false, Encoding.UTF8) { AutoFlush = true };
                    _node.OutputDataReceived += (s, e) => { if (e.Data != null) logWriter.WriteLine(e.Data); };
                    _node.ErrorDataReceived += (s, e) => { if (e.Data != null) logWriter.WriteLine("[err] " + e.Data); };
                    _node.BeginOutputReadLine();
                    _node.BeginErrorReadLine();
                }
                catch (Exception ex)
                {
                    Fail("启动服务失败：" + ex.Message, testMode);
                    return;
                }

                // 等端口起来
                bool ok = false;
                for (int i = 0; i < 100; i++)
                {
                    if (PortOpen(Port)) { ok = true; break; }
                    Thread.Sleep(200);
                }
                if (!ok)
                {
                    KillNode();
                    Log("等服务超时");
                    Fail("服务 20 秒内没起来。\n\n可以双击同目录下的 start.cmd 看具体报错，\n或者把 data\\launcher.log 发给丛鱼。", testMode);
                    return;
                }
                Log("服务已就绪");
            }

            if (testMode)
            {
                Console.WriteLine("SERVER_UP=" + PortOpen(Port));
                KillNode();
                return;
            }

            string browser = FindBrowser();
            string url = "http://localhost:" + Port + "/";
            Log("浏览器=" + (browser ?? "默认"));
            Process app;
            if (browser != null)
            {
                string profile = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "SteamLows", "profile");
                var bpsi = new ProcessStartInfo(browser,
                    "--app=" + url + " --window-size=1366,900 --user-data-dir=\"" + profile + "\" --no-first-run --no-default-browser-check");
                bpsi.UseShellExecute = false;
                app = Process.Start(bpsi);
            }
            else
            {
                // 没有 Chrome/Edge 就用默认浏览器（会带地址栏，但能用）
                app = Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            Log("窗口已打开 pid=" + (app == null ? "null" : app.Id.ToString()));

            if (app != null)
            {
                try { app.WaitForExit(); } catch { }
            }

            KillNode();
        }

        private static void KillNode()
        {
            try
            {
                if (_node != null && !_node.HasExited)
                {
                    _node.Kill();
                    _node.WaitForExit(3000);
                }
            }
            catch { }
        }

        private static void Fail(string msg, bool console)
        {
            if (console) Console.WriteLine("ERROR: " + msg.Replace("\n", " "));
            else MessageBox.Show(msg, "Steam 史低雷达", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }

        private static bool PortOpen(int port)
        {
            try
            {
                using (var c = new TcpClient())
                {
                    var ar = c.BeginConnect(IPAddress.Loopback, port, null, null);
                    if (!ar.AsyncWaitHandle.WaitOne(400)) return false;
                    c.EndConnect(ar);
                    return true;
                }
            }
            catch { return false; }
        }

        private static string FindNode()
        {
            string[] candidates =
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    @"Programs\nodejs\node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                    @".dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"),
            };
            foreach (var p in candidates)
                if (File.Exists(p)) return p;

            // PATH 里找
            string path = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (var dir in path.Split(';'))
            {
                if (string.IsNullOrWhiteSpace(dir)) continue;
                try
                {
                    string p = Path.Combine(dir.Trim(), "node.exe");
                    if (File.Exists(p)) return p;
                }
                catch { }
            }
            return null;
        }

        private static string FindBrowser()
        {
            string[] candidates =
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                    @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                    @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                    @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                    @"Microsoft\Edge\Application\msedge.exe"),
            };
            foreach (var p in candidates)
                if (File.Exists(p)) return p;
            return null;
        }
    }
}
