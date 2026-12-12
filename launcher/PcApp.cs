using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SuizhiWorkshop
{
    /// <summary>
    /// 穗织工坊 · 电脑版（真·独立程序）
    /// 用 WebView2 直接加载随程序附带的网页，不打开浏览器、不显示网址；
    /// 网页资源通过虚拟域名 https://app.local/ 映射到程序目录下的 www 文件夹。
    /// </summary>
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm());
        }
    }

    internal sealed class MainForm : Form
    {
        private readonly WebView2 _web;
        private readonly string _baseDir;

        public MainForm()
        {
            _baseDir = AppDomain.CurrentDomain.BaseDirectory;

            Text = "穗织工坊 · Steam 史低 + Galgame 情报";
            Width = 1280;
            Height = 900;
            MinimumSize = new Size(900, 640);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(16, 20, 28);
            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            _web = new WebView2 { Dock = DockStyle.Fill };
            Controls.Add(_web);

            Load += async (s, e) => await InitAsync();
        }

        private async System.Threading.Tasks.Task InitAsync()
        {
            string www = Path.Combine(_baseDir, "www");
            string cache = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "SuizhiWorkshop", "WebView2");

            try
            {
                if (!File.Exists(Path.Combine(www, "index.html")))
                {
                    MessageBox.Show("找不到 www 文件夹（应该和 exe 放在一起）。", "穗织工坊",
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                    Close();
                    return;
                }

                var env = await CoreWebView2Environment.CreateAsync(null, cache);
                await _web.EnsureCoreWebView2Async(env);
                var core = _web.CoreWebView2;

                core.SetVirtualHostNameToFolderMapping("app.local", www, CoreWebView2HostResourceAccessKind.Allow);
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsZoomControlEnabled = true;

                core.Navigate("https://app.local/index.html");
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "启动失败：\n" + ex.Message + "\n\n多半是这台电脑没装 WebView2 运行时。\n" +
                    "装一下再试：https://go.microsoft.com/fwlink/p/?LinkId=2124703",
                    "穗织工坊", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }
    }
}
