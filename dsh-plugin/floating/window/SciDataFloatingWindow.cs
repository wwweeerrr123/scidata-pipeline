// SciData 系统级数据面板 · 原生窗口宿主（WinForms 无边框 + WebView2）
//
// Compiled on first use by the DSH plugin host with the in-box .NET Framework
// csc.exe (C# 5 compatible on purpose), then launched detached so the panel
// keeps living after the DSH window is closed or minimised.
//
// Responsibilities:
//   - borderless per-monitor-DPI window, always-on-top by default, Win11 round corners
//   - native move (JS title bar -> WM_NCLBUTTONDOWN HTCAPTION), 7px edge resize
//   - pin / minimise / maximise (working-area constrained) / collapse to title bar
//   - dock to screen working area: left / right / top / bottom / fill / centre
//   - persist bounds + flags to window-state.json; restore on next launch
//     (validated against all screens so a disconnected monitor never hides it)
//   - close (×) hides to the system tray instead of exiting, so the panel can
//     always be restored (tray icon / DSH 「数据面板」 tab); the host writes
//     `show.request` and this process polls it to restore a hidden/minimised
//     window. Choosing "退出数据面板" in the tray menu really exits.
//   - serve the read-only loopback page in WebView2 and relay control messages
//
// The window never touches data: everything it shows comes from the detached
// read-only loopback server.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SciDataFloating
{
    internal sealed class LaunchArgs
    {
        public string Url;
        public string StatePath;
        public string UserDataDir;
        public string LogPath;
        public string Title;
        public string ShowFlagPath;

        public static LaunchArgs Parse(string[] args)
        {
            LaunchArgs parsed = new LaunchArgs();
            parsed.Title = "SciData 数据面板 · 只读实时审计";
            for (int i = 0; i < args.Length; i++)
            {
                string flag = args[i];
                string value = i + 1 < args.Length ? args[i + 1] : null;
                if (flag == "--url") { parsed.Url = value; i++; }
                else if (flag == "--state") { parsed.StatePath = value; i++; }
                else if (flag == "--ud") { parsed.UserDataDir = value; i++; }
                else if (flag == "--log") { parsed.LogPath = value; i++; }
                else if (flag == "--title") { parsed.Title = value; i++; }
                else if (flag == "--showflag") { parsed.ShowFlagPath = value; i++; }
            }
            return parsed;
        }
    }

    internal static class Program
    {
        // 0.3.9: the single-instance mutex is scoped to this profile's state
        // file (for example the desktop profile vs. an isolated web profile)
        // instead of a session-wide constant. A second DSH profile or a stray
        // test window can no longer make this window exit silently and leave
        // the DSH 「数据面板」 tab stuck on the blurred CSS fallback.
        private static string InstanceKey(string statePath)
        {
            string normalized = (statePath ?? "").Trim().Replace('/', '\\').ToLowerInvariant();
            if (normalized.Length == 0) return "default";
            uint hash = 2166136261u;
            unchecked
            {
                for (int i = 0; i < normalized.Length; i++)
                {
                    hash ^= normalized[i];
                    hash *= 16777619u;
                }
            }
            return hash.ToString("x8");
        }

        [STAThread]
        private static void Main(string[] args)
        {
            LaunchArgs parsed = LaunchArgs.Parse(args);
            bool createdNew;
            string mutexName = "Local\\SciDataFloatingWindowHost_" + InstanceKey(parsed.StatePath);
            using (Mutex mutex = new Mutex(true, mutexName, out createdNew))
            {
                if (!createdNew)
                {
                    return;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new FloatingForm(parsed));
            }
        }
    }

    internal sealed class FloatingForm : Form
    {
        // ---- native interop ----
        private const int WM_NCHITTEST = 0x0084;
        private const int WM_GETMINMAXINFO = 0x0024;
        private const int WM_CLOSE = 0x0010;
        private const int WM_EXITSIZEMOVE = 0x0232;
        private const int WM_NCLBUTTONDOWN = 0x00A1;
        private const int HTCAPTION = 2;
        private const int HTLEFT = 10;
        private const int HTRIGHT = 11;
        private const int HTTOP = 12;
        private const int HTTOPLEFT = 13;
        private const int HTTOPRIGHT = 14;
        private const int HTBOTTOM = 15;
        private const int HTBOTTOMLEFT = 16;
        private const int HTBOTTOMRIGHT = 17;
        private const uint MONITOR_DEFAULTTONEAREST = 2;
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT { public int X; public int Y; }

        [StructLayout(LayoutKind.Sequential)]
        private struct MINMAXINFO
        {
            public POINT ptReserved;
            public POINT ptMaxSize;
            public POINT ptMaxPosition;
            public POINT ptMinTrackSize;
            public POINT ptMaxTrackSize;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

        [StructLayout(LayoutKind.Sequential)]
        private struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);

        [DllImport("user32.dll")]
        private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        [DllImport("user32.dll")]
        private static extern uint GetDpiForWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint flags);

        [DllImport("user32.dll")]
        private static extern int GetWindowLong(IntPtr hWnd, int index);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        private const int SW_RESTORE = 9;

        private readonly LaunchArgs args;
        private WebView2 web;
        private NotifyIcon tray;
        private ContextMenuStrip trayMenu;
        private System.Windows.Forms.Timer showTimer;
        private string lastShowToken = "";
        private bool hidden;
        private bool exiting;
        private bool serverShutdownNotified;
        private bool balloonShown;
        private bool webReady;
        private bool initialized;
        private bool collapsed;
        private bool topmost = true;
        private bool maximized;
        private double scale = 1.0;
        private Rectangle collapsedRestore = Rectangle.Empty;
        private DateTime navStarted = DateTime.MinValue;
        private double firstPaintMs = -1;
        private double navToReadyMs = -1;

        public FloatingForm(LaunchArgs parsed)
        {
            args = parsed;
            Text = parsed.Title ?? "SciData 数据面板";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            KeyPreview = true;
            BackColor = Color.FromArgb(10, 14, 22);
            DoubleBuffered = true;
            TopMost = true;
            ShowInTaskbar = true;
            Log("launch url=" + (parsed.Url ?? "") + " state=" + (parsed.StatePath ?? "") + " showflag=" + (parsed.ShowFlagPath ?? ""));
        }

        // ---------------- logging ----------------

        private void Log(string message)
        {
            try
            {
                if (string.IsNullOrEmpty(args.LogPath)) return;
                string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff", CultureInfo.InvariantCulture) + "  " + message + Environment.NewLine;
                File.AppendAllText(args.LogPath, line, Encoding.UTF8);
            }
            catch { }
        }

        // ---------------- bounds & state ----------------

        private void ComputeScale()
        {
            int dpi = 96;
            try
            {
                uint windowDpi = GetDpiForWindow(this.Handle);
                if (windowDpi >= 72 && windowDpi <= 480) dpi = (int)windowDpi;
            }
            catch { dpi = 96; }
            if (dpi == 96)
            {
                try { if (this.DeviceDpi > 0) dpi = this.DeviceDpi; } catch { }
            }
            scale = dpi / 96.0;
            if (scale < 0.5 || scale > 4.0) scale = 1.0;
        }

        private Rectangle DefaultBounds()
        {
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            int w = (int)Math.Round(1200 * scale);
            int h = (int)Math.Round(800 * scale);
            if (w > wa.Width - 24) w = wa.Width - 24;
            if (h > wa.Height - 24) h = wa.Height - 24;
            return new Rectangle(wa.Left + (wa.Width - w) / 2, wa.Top + (wa.Height - h) / 2, w, h);
        }

        private static bool IsVisibleOnSomeScreen(Rectangle bounds)
        {
            Rectangle visible = new Rectangle(bounds.X, bounds.Y, Math.Max(200, bounds.Width), Math.Max(80, bounds.Height));
            foreach (Screen screen in Screen.AllScreens)
            {
                Rectangle wa = screen.WorkingArea;
                int x = Math.Max(visible.Left, wa.Left);
                int y = Math.Max(visible.Top, wa.Top);
                int right = Math.Min(visible.Right, wa.Right);
                int bottom = Math.Min(visible.Bottom, wa.Bottom);
                if (right - x >= 160 && bottom - y >= 64)
                {
                    return true;
                }
            }
            return false;
        }

        private bool TryLoadState(out Rectangle bounds, out bool loadedTopmost, out bool loadedMaximized, out bool loadedCollapsed)
        {
            bounds = Rectangle.Empty;
            loadedTopmost = true;
            loadedMaximized = false;
            loadedCollapsed = false;
            if (string.IsNullOrEmpty(args.StatePath)) return false;
            try
            {
                if (!File.Exists(args.StatePath)) return false;
                string text = File.ReadAllText(args.StatePath, Encoding.UTF8);
                int x, y, w, h;
                if (!TryInt(text, "x", out x) || !TryInt(text, "y", out y) || !TryInt(text, "width", out w) || !TryInt(text, "height", out h)) return false;
                if (w < 200 || h < 60) return false;
                loadedTopmost = !Regex.IsMatch(text, "\"topmost\"\\s*:\\s*false");
                loadedMaximized = Regex.IsMatch(text, "\"maximized\"\\s*:\\s*true");
                loadedCollapsed = Regex.IsMatch(text, "\"collapsed\"\\s*:\\s*true");
                bounds = new Rectangle(x, y, w, h);
                return true;
            }
            catch (Exception ex)
            {
                Log("load state failed: " + ex.Message);
                return false;
            }
        }

        private static bool TryInt(string text, string key, out int value)
        {
            value = 0;
            Match match = Regex.Match(text, "\"" + key + "\"\\s*:\\s*(-?\\d+)");
            if (!match.Success) return false;
            return int.TryParse(match.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out value);
        }

        private static bool TryBool(string text, string key, out bool value)
        {
            value = false;
            Match matchTrue = Regex.Match(text, "\"" + key + "\"\\s*:\\s*true");
            if (matchTrue.Success) { value = true; return true; }
            Match matchFalse = Regex.Match(text, "\"" + key + "\"\\s*:\\s*false");
            if (matchFalse.Success) { value = false; return true; }
            return false;
        }

        private static string Esc(string s)
        {
            if (s == null) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private void PersistState()
        {
            if (string.IsNullOrEmpty(args.StatePath)) return;
            try
            {
                Rectangle b;
                if (collapsed && collapsedRestore.Width > 0) b = collapsedRestore;
                else if (WindowState == FormWindowState.Normal) b = Bounds;
                else b = RestoreBounds;
                Screen screen = Screen.FromHandle(this.Handle);
                StringBuilder sb = new StringBuilder();
                sb.Append("{");
                sb.Append("\"pid\":").Append(Process.GetCurrentProcess().Id.ToString(CultureInfo.InvariantCulture)).Append(",");
                sb.Append("\"hwnd\":").Append(this.Handle.ToInt64().ToString(CultureInfo.InvariantCulture)).Append(",");
                sb.Append("\"x\":").Append(b.X.ToString(CultureInfo.InvariantCulture)).Append(",");
                sb.Append("\"y\":").Append(b.Y.ToString(CultureInfo.InvariantCulture)).Append(",");
                sb.Append("\"width\":").Append(b.Width.ToString(CultureInfo.InvariantCulture)).Append(",");
                sb.Append("\"height\":").Append(b.Height.ToString(CultureInfo.InvariantCulture)).Append(",");
                sb.Append("\"topmost\":").Append(topmost ? "true" : "false").Append(",");
                sb.Append("\"collapsed\":").Append(collapsed ? "true" : "false").Append(",");
                sb.Append("\"maximized\":").Append((WindowState == FormWindowState.Maximized || maximized) ? "true" : "false").Append(",");
                sb.Append("\"hidden\":").Append((hidden || !Visible) ? "true" : "false").Append(",");
                sb.Append("\"dpr\":").Append(scale.ToString("0.###", CultureInfo.InvariantCulture)).Append(",");
                sb.Append("\"screenWidth\":").Append(screen.Bounds.Width.ToString(CultureInfo.InvariantCulture)).Append(",");
                sb.Append("\"screenHeight\":").Append(screen.Bounds.Height.ToString(CultureInfo.InvariantCulture)).Append(",");
                sb.Append("\"firstPaintMs\":").Append(firstPaintMs >= 0 ? firstPaintMs.ToString("0.##", CultureInfo.InvariantCulture) : "null").Append(",");
                sb.Append("\"navToReadyMs\":").Append(navToReadyMs >= 0 ? navToReadyMs.ToString("0.##", CultureInfo.InvariantCulture) : "null").Append(",");
                sb.Append("\"url\":\"").Append(Esc(args.Url ?? "")).Append("\",");
                sb.Append("\"updatedAt\":\"").Append(DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture)).Append("\"");
                sb.Append("}");
                string tmp = args.StatePath + ".tmp";
                File.WriteAllText(tmp, sb.ToString(), new UTF8Encoding(false));
                File.Copy(tmp, args.StatePath, true);
                try { File.Delete(tmp); } catch { }
            }
            catch (Exception ex)
            {
                Log("persist state failed: " + ex.Message);
            }
        }

        // ---------------- window lifecycle ----------------

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try
            {
                int preference = 2; // DWMWCP_ROUND
                DwmSetWindowAttribute(this.Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref preference, sizeof(int));
            }
            catch { }
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            ComputeScale();
            int border = (int)Math.Round(5 * scale);
            if (border < 3) border = 3;
            Padding = new Padding(border);
            MinimumSize = new Size((int)(420 * scale), (int)(240 * scale));

            Rectangle restored;
            bool loadedTopmost, loadedMaximized, loadedCollapsed;
            if (TryLoadState(out restored, out loadedTopmost, out loadedMaximized, out loadedCollapsed) && IsVisibleOnSomeScreen(restored))
            {
                Bounds = restored;
            }
            else
            {
                Bounds = DefaultBounds();
            }
            topmost = loadedTopmost;
            TopMost = topmost;
            collapsed = false;
            maximized = false;
            initialized = true;

            if (loadedCollapsed)
            {
                CollapseWindow();
            }
            else if (loadedMaximized)
            {
                MaximizeWindow();
            }
            InitTray();
            InitShowRequestWatch();
            PersistState();
            StartWebView();
        }

        // ---------------- tray + restore-to-show (0.3.5) ----------------

        private void InitTray()
        {
            try
            {
                trayMenu = new ContextMenuStrip();
                ToolStripMenuItem openItem = new ToolStripMenuItem("打开数据面板");
                openItem.Click += delegate { RestoreFromHidden("tray-menu"); };
                ToolStripMenuItem exitItem = new ToolStripMenuItem("退出数据面板");
                exitItem.Click += delegate { ExitFromTray(); };
                trayMenu.Items.Add(openItem);
                trayMenu.Items.Add(exitItem);
                tray = new NotifyIcon();
                tray.Icon = SystemIcons.Application;
                tray.Text = "SciData 数据面板 · 只读实时审计";
                tray.ContextMenuStrip = trayMenu;
                tray.Visible = true;
                tray.DoubleClick += delegate { RestoreFromHidden("tray-doubleclick"); };
                tray.MouseClick += delegate(object sender, MouseEventArgs e)
                {
                    if (e.Button == MouseButtons.Left) RestoreFromHidden("tray-click");
                };
            }
            catch (Exception ex)
            {
                Log("InitTray failed: " + ex.Message);
            }
        }

        private void InitShowRequestWatch()
        {
            if (string.IsNullOrEmpty(args.ShowFlagPath)) return;
            try
            {
                if (File.Exists(args.ShowFlagPath))
                {
                    lastShowToken = (File.ReadAllText(args.ShowFlagPath, Encoding.UTF8) ?? "").Trim();
                }
            }
            catch { }
            showTimer = new System.Windows.Forms.Timer();
            showTimer.Interval = 220;
            showTimer.Tick += delegate { PollShowRequest(); };
            showTimer.Start();
        }

        private void PollShowRequest()
        {
            if (exiting || string.IsNullOrEmpty(args.ShowFlagPath)) return;
            try
            {
                if (!File.Exists(args.ShowFlagPath)) return;
                string token = (File.ReadAllText(args.ShowFlagPath, Encoding.UTF8) ?? "").Trim();
                if (token.Length == 0 || token == lastShowToken) return;
                lastShowToken = token;
                Log("show flag changed token=" + token);
                RestoreFromHidden("show-request");
            }
            catch (Exception ex)
            {
                Log("PollShowRequest failed: " + ex.Message);
            }
        }

        private void HideToTray()
        {
            if (exiting) return;
            if (hidden) return;
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            hidden = true;
            Hide();
            PersistState();
            Log("hide-to-tray");
            if (tray != null && !balloonShown)
            {
                balloonShown = true;
                try
                {
                    tray.ShowBalloonTip(3500, "SciData 数据面板", "面板已收起到系统托盘 · 双击托盘图标或再次点击 DSH「数据面板」标签即可恢复。", ToolTipIcon.Info);
                }
                catch { }
            }
        }

        private void RestoreFromHidden(string reason)
        {
            bool wasHidden = hidden;
            hidden = false;
            try
            {
                if (!Visible) Show();
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                ShowWindow(this.Handle, SW_RESTORE);
                ApplyTopMost();
                Activate();
                SetForegroundWindow(this.Handle);
                BringToFront();
            }
            catch (Exception ex)
            {
                Log("RestoreFromHidden failed: " + ex.Message);
            }
            PersistState();
            SendStateToPage();
            if (wasHidden) Log("restore-from-tray reason=" + reason);
        }

        private void NotifyServerShutdown()
        {
            if (serverShutdownNotified) return;
            serverShutdownNotified = true;
            try
            {
                if (string.IsNullOrEmpty(args.Url)) return;
                string target = args.Url.TrimEnd('/') + "/api/shutdown";
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(target);
                request.Method = "POST";
                request.Timeout = 800;
                request.ReadWriteTimeout = 800;
                request.ContentLength = 0;
                request.Proxy = null;
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    Log("shutdown request status=" + (int)response.StatusCode);
                }
            }
            catch (Exception ex)
            {
                Log("shutdown request skipped: " + ex.Message);
            }
        }

        private void ExitFromTray()
        {
            exiting = true;
            try { if (showTimer != null) { showTimer.Stop(); showTimer.Dispose(); showTimer = null; } } catch { }
            try { if (tray != null) { tray.Visible = false; tray.Dispose(); tray = null; } } catch { }
            try { if (trayMenu != null) { trayMenu.Dispose(); trayMenu = null; } } catch { }
            NotifyServerShutdown();
            try { PersistState(); } catch { }
            try { Close(); } catch { }
            try { Application.Exit(); } catch { }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            ApplyTopMost();
            PersistState();
        }

        // TopMost is applied explicitly through Win32: some environments drop
        // the managed TopMost flag when a borderless form first shows.
        private void ApplyTopMost()
        {
            try
            {
                IntPtr insertAfter = topmost ? new IntPtr(-1) : new IntPtr(-2); // HWND_TOPMOST / HWND_NOTOPMOST
                const uint SWP_NOSIZE = 0x0001;
                const uint SWP_NOMOVE = 0x0002;
                const uint SWP_NOACTIVATE = 0x0010;
                SetWindowPos(this.Handle, insertAfter, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                Log("ApplyTopMost topmost=" + (topmost ? "true" : "false") + " exStyle=0x" + GetWindowLong(this.Handle, -20).ToString("X"));
            }
            catch (Exception ex)
            {
                Log("ApplyTopMost failed: " + ex.Message);
            }
        }

        private void StartWebView()
        {
            try
            {
                if (string.IsNullOrEmpty(args.Url))
                {
                    ShowFallback("缺少 --url 参数，无法加载 SciData 数据面板。");
                    return;
                }
                if (!string.IsNullOrEmpty(args.UserDataDir))
                {
                    Directory.CreateDirectory(args.UserDataDir);
                }
                InitWebViewAsync();
            }
            catch (Exception ex)
            {
                Log("StartWebView failed: " + ex);
                ShowFallback("WebView2 初始化失败：" + ex.Message);
            }
        }

        private async void InitWebViewAsync()
        {
            try
            {
                string ud = string.IsNullOrEmpty(args.UserDataDir) ? null : args.UserDataDir;
                CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, ud);
                web = new WebView2();
                web.Dock = DockStyle.Fill;
                web.DefaultBackgroundColor = Color.FromArgb(10, 14, 22);
                Controls.Add(web);
                await web.EnsureCoreWebView2Async(environment);
                CoreWebView2 core = web.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.IsBuiltInErrorPageEnabled = true;
                core.WebMessageReceived += OnWebMessage;
                core.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e)
                {
                    navStarted = DateTime.UtcNow;
                    Log("NavigationStarting " + e.Uri);
                };
                core.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs e)
                {
                    Log("NavigationCompleted ok=" + e.IsSuccess + " status=" + e.WebErrorStatus);
                };
                core.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e)
                {
                    e.Handled = true;
                };
                webReady = true;
                core.Navigate(args.Url);
            }
            catch (Exception ex)
            {
                Log("InitWebViewAsync failed: " + ex);
                ShowFallback("WebView2 运行时不可用：" + ex.Message);
            }
        }

        private void ShowFallback(string message)
        {
            Label label = new Label();
            label.Dock = DockStyle.Fill;
            label.ForeColor = Color.FromArgb(232, 238, 248);
            label.BackColor = Color.FromArgb(10, 14, 22);
            label.TextAlign = ContentAlignment.MiddleCenter;
            label.Text = message;
            Controls.Add(label);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            Log("OnFormClosing reason=" + e.CloseReason + " exiting=" + (exiting ? "true" : "false"));
            if (!exiting && e.CloseReason != CloseReason.WindowsShutDown)
            {
                // 0.3.5: × hides to the system tray instead of destroying the
                // panel; it can always be restored from the tray or the DSH
                // 「数据面板」 tab. Only the tray menu's 退出 really exits.
                e.Cancel = true;
                HideToTray();
                return;
            }
            try { if (showTimer != null) { showTimer.Stop(); showTimer.Dispose(); showTimer = null; } } catch { }
            try { if (tray != null) { tray.Visible = false; tray.Dispose(); tray = null; } } catch { }
            NotifyServerShutdown();
            PersistState();
            base.OnFormClosing(e);
        }

        // ---------------- WndProc: resize border + maximize bounds ----------------

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_CLOSE && !exiting)
            {
                // 0.3.5: every attempt to close the window (title-bar × if it
                // ever reaches Win32, Alt+F4, external WM_CLOSE, taskkill
                // without /F) hides it to the tray instead of exiting.
                Log("WM_CLOSE -> hide to tray");
                HideToTray();
                m.Result = IntPtr.Zero;
                return;
            }
            if (m.Msg == WM_GETMINMAXINFO && !collapsed)
            {
                try
                {
                    MINMAXINFO mmi = (MINMAXINFO)Marshal.PtrToStructure(m.LParam, typeof(MINMAXINFO));
                    IntPtr monitor = MonitorFromWindow(this.Handle, MONITOR_DEFAULTTONEAREST);
                    MONITORINFO info = new MONITORINFO();
                    info.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
                    if (GetMonitorInfo(monitor, ref info))
                    {
                        mmi.ptMaxPosition.X = info.rcWork.Left - info.rcMonitor.Left;
                        mmi.ptMaxPosition.Y = info.rcWork.Top - info.rcMonitor.Top;
                        mmi.ptMaxSize.X = info.rcWork.Right - info.rcWork.Left;
                        mmi.ptMaxSize.Y = info.rcWork.Bottom - info.rcWork.Top;
                        mmi.ptMaxTrackSize.X = info.rcWork.Right - info.rcWork.Left;
                        mmi.ptMaxTrackSize.Y = info.rcWork.Bottom - info.rcWork.Top;
                        Marshal.StructureToPtr(mmi, m.LParam, true);
                    }
                }
                catch (Exception ex)
                {
                    Log("WM_GETMINMAXINFO failed: " + ex.Message);
                }
                m.Result = IntPtr.Zero;
                return;
            }
            if (m.Msg == WM_NCHITTEST && WindowState == FormWindowState.Normal && !collapsed)
            {
                long lp = m.LParam.ToInt64();
                int screenX = (short)(lp & 0xFFFF);
                int screenY = (short)((lp >> 16) & 0xFFFF);
                Point p = PointToClient(new Point(screenX, screenY));
                int border = (int)Math.Round(7 * scale);
                if (border < 4) border = 4;
                bool left = p.X < border;
                bool right = p.X >= ClientSize.Width - border;
                bool top = p.Y < border;
                bool bottom = p.Y >= ClientSize.Height - border;
                if (top && left) { m.Result = (IntPtr)HTTOPLEFT; return; }
                if (top && right) { m.Result = (IntPtr)HTTOPRIGHT; return; }
                if (bottom && left) { m.Result = (IntPtr)HTBOTTOMLEFT; return; }
                if (bottom && right) { m.Result = (IntPtr)HTBOTTOMRIGHT; return; }
                if (left) { m.Result = (IntPtr)HTLEFT; return; }
                if (right) { m.Result = (IntPtr)HTRIGHT; return; }
                if (top) { m.Result = (IntPtr)HTTOP; return; }
                if (bottom) { m.Result = (IntPtr)HTBOTTOM; return; }
            }
            if (m.Msg == WM_EXITSIZEMOVE)
            {
                base.WndProc(ref m);
                PersistState();
                SendStateToPage();
                return;
            }
            base.WndProc(ref m);
        }

        // ---------------- actions ----------------

        private void SendStateToPage()
        {
            if (!webReady || web == null || web.CoreWebView2 == null) return;
            try
            {
                string json = "{\"type\":\"state\",\"topmost\":" + (topmost ? "true" : "false")
                    + ",\"maximized\":" + (WindowState == FormWindowState.Maximized ? "true" : "false")
                    + ",\"collapsed\":" + (collapsed ? "true" : "false")
                    + ",\"hidden\":" + ((hidden || !Visible) ? "true" : "false") + "}";
                web.CoreWebView2.PostWebMessageAsJson(json);
            }
            catch (Exception ex)
            {
                Log("PostWebMessage failed: " + ex.Message);
            }
        }

        private void MaximizeWindow()
        {
            if (collapsed) ExpandWindow();
            if (WindowState != FormWindowState.Maximized)
            {
                WindowState = FormWindowState.Maximized;
            }
            maximized = true;
            Padding = new Padding(0);
            PersistState();
            SendStateToPage();
        }

        private void RestoreWindow()
        {
            if (WindowState == FormWindowState.Maximized)
            {
                WindowState = FormWindowState.Normal;
            }
            maximized = false;
            int border = (int)Math.Round(5 * scale);
            if (border < 3) border = 3;
            Padding = new Padding(border);
            PersistState();
            SendStateToPage();
        }

        private void CollapseWindow()
        {
            if (collapsed) return;
            if (WindowState != FormWindowState.Normal)
            {
                WindowState = FormWindowState.Normal;
                maximized = false;
            }
            int border = (int)Math.Round(5 * scale);
            if (border < 3) border = 3;
            Padding = new Padding(border);
            collapsedRestore = Bounds;
            collapsed = true;
            MinimumSize = new Size((int)(360 * scale), (int)(28 * scale));
            int height = (int)Math.Round(44 * scale);
            Bounds = new Rectangle(Bounds.X, Bounds.Y, Math.Max((int)(380 * scale), Bounds.Width), height);
            PersistState();
        }

        private void ExpandWindow()
        {
            if (!collapsed) return;
            collapsed = false;
            MinimumSize = new Size((int)(420 * scale), (int)(240 * scale));
            Rectangle r = collapsedRestore;
            if (r.Width < (int)(480 * scale) || r.Height < (int)(260 * scale))
            {
                r = new Rectangle(r.X, r.Y, (int)(1000 * scale), (int)(680 * scale));
            }
            if (!IsVisibleOnSomeScreen(r))
            {
                r = DefaultBounds();
            }
            Bounds = r;
            PersistState();
        }

        private Rectangle CurrentScreenWorkArea()
        {
            return Screen.FromHandle(this.Handle).WorkingArea;
        }

        private void DockWindow(string value)
        {
            if (collapsed) ExpandWindow();
            if (WindowState == FormWindowState.Maximized)
            {
                WindowState = FormWindowState.Normal;
                maximized = false;
            }
            int border = (int)Math.Round(5 * scale);
            if (border < 3) border = 3;
            Padding = new Padding(border);
            Rectangle wa = CurrentScreenWorkArea();
            string mode = value ?? "";
            if (mode == "left")
            {
                Bounds = new Rectangle(wa.Left, wa.Top, wa.Width / 2, wa.Height);
            }
            else if (mode == "right")
            {
                Bounds = new Rectangle(wa.Left + wa.Width / 2, wa.Top, wa.Width - wa.Width / 2, wa.Height);
            }
            else if (mode == "top")
            {
                Bounds = new Rectangle(wa.Left, wa.Top, wa.Width, wa.Height / 2);
            }
            else if (mode == "bottom")
            {
                Bounds = new Rectangle(wa.Left, wa.Top + wa.Height / 2, wa.Width, wa.Height - wa.Height / 2);
            }
            else if (mode == "fill")
            {
                Bounds = new Rectangle(wa.Left, wa.Top, wa.Width, wa.Height);
            }
            else
            {
                Rectangle def = DefaultBounds();
                Bounds = def;
            }
            PersistState();
            SendStateToPage();
        }

        private void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string text;
            try
            {
                text = e.TryGetWebMessageAsString();
            }
            catch
            {
                text = e.WebMessageAsJson;
            }
            if (string.IsNullOrEmpty(text)) return;
            try
            {
                if (Regex.IsMatch(text, "\"type\"\\s*:\\s*\"ready\""))
                {
                    Match match = Regex.Match(text, "\"firstPaintMs\"\\s*:\\s*([0-9.]+)");
                    if (match.Success)
                    {
                        firstPaintMs = double.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture);
                    }
                    if (navStarted != DateTime.MinValue)
                    {
                        navToReadyMs = (DateTime.UtcNow - navStarted).TotalMilliseconds;
                    }
                    Log("page ready firstPaintMs=" + firstPaintMs.ToString("0.##", CultureInfo.InvariantCulture) + " navToReadyMs=" + navToReadyMs.ToString("0.##", CultureInfo.InvariantCulture));
                    PersistState();
                    SendStateToPage();
                    return;
                }
                if (Regex.IsMatch(text, "\"type\"\\s*:\\s*\"theme\""))
                {
                    bool light = Regex.IsMatch(text, "\"theme\"\\s*:\\s*\"light\"");
                    if (web != null)
                    {
                        web.DefaultBackgroundColor = light ? Color.FromArgb(238, 241, 247) : Color.FromArgb(10, 14, 22);
                        BackColor = light ? Color.FromArgb(238, 241, 247) : Color.FromArgb(10, 14, 22);
                    }
                    return;
                }
                if (!Regex.IsMatch(text, "\"type\"\\s*:\\s*\"ctl\"")) return;
                Match actionMatch = Regex.Match(text, "\"action\"\\s*:\\s*\"([a-z]+)\"");
                if (!actionMatch.Success) return;
                string action = actionMatch.Groups[1].Value;
                string value = "";
                Match valueMatch = Regex.Match(text, "\"value\"\\s*:\\s*\"([a-z]+)\"");
                if (valueMatch.Success) value = valueMatch.Groups[1].Value;
                bool flag = Regex.IsMatch(text, "\"value\"\\s*:\\s*true") || Regex.IsMatch(text, "\"collapsed\"\\s*:\\s*true");
                bool flagFalse = Regex.IsMatch(text, "\"value\"\\s*:\\s*false") || Regex.IsMatch(text, "\"collapsed\"\\s*:\\s*false");

                if (action == "drag")
                {
                    ReleaseCapture();
                    SendMessage(this.Handle, WM_NCLBUTTONDOWN, (IntPtr)HTCAPTION, IntPtr.Zero);
                    return;
                }
                if (action == "pin")
                {
                    if (flag) topmost = true;
                    else if (flagFalse) topmost = false;
                    else topmost = !topmost;
                    TopMost = topmost;
                    ApplyTopMost();
                    PersistState();
                    SendStateToPage();
                    return;
                }
                if (action == "minimize")
                {
                    WindowState = FormWindowState.Minimized;
                    return;
                }
                if (action == "maximize")
                {
                    bool wantMaximize = flag ? true : (flagFalse ? false : (WindowState != FormWindowState.Maximized));
                    if (wantMaximize) MaximizeWindow(); else RestoreWindow();
                    return;
                }
                if (action == "collapse")
                {
                    bool wantCollapse = flag ? true : (flagFalse ? false : !collapsed);
                    if (wantCollapse) CollapseWindow(); else ExpandWindow();
                    SendStateToPage();
                    return;
                }
                if (action == "dock")
                {
                    DockWindow(value);
                    return;
                }
                if (action == "close")
                {
                    HideToTray();
                    return;
                }
            }
            catch (Exception ex)
            {
                Log("OnWebMessage failed: " + ex + " raw=" + text);
            }
        }
    }
}