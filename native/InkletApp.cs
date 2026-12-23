using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("Inklet 墨点")]
[assembly: System.Reflection.AssemblyProduct("Inklet")]
[assembly: System.Reflection.AssemblyCompany("泰安市岱岳区清云智数企业管理咨询工作室")]
[assembly: System.Reflection.AssemblyCopyright("版权所有 © 2026 泰安市岱岳区清云智数企业管理咨询工作室。保留所有权利。")]
[assembly: System.Reflection.AssemblyVersion("0.11.64.0")]
[assembly: System.Reflection.AssemblyFileVersion("0.11.64.0")]

namespace Inklet {
    public struct NativeWindowTheme {
        public Color BaseColor;
        public Color TextColor;
        public Color PaperColor;
        public bool IsDark;

        public static NativeWindowTheme Resolve(Dictionary<string, object> settings) {
            string interfaceTheme = "jade";
            if (settings != null && settings.ContainsKey("interfaceTheme") && settings["interfaceTheme"] != null) {
                interfaceTheme = Convert.ToString(settings["interfaceTheme"]).Trim().ToLowerInvariant();
            }
            bool dark = false;
            Color baseColor = Color.FromArgb(216, 234, 223);
            Color textColor = Color.FromArgb(37, 75, 60);
            switch (interfaceTheme) {
                case "white": baseColor = Color.FromArgb(245, 246, 248); textColor = Color.FromArgb(54, 67, 76); break;
                case "orange": baseColor = Color.FromArgb(255, 226, 198); textColor = Color.FromArgb(112, 71, 45); break;
                case "blue": baseColor = Color.FromArgb(220, 236, 255); textColor = Color.FromArgb(50, 88, 115); break;
                case "graphite": baseColor = Color.FromArgb(32, 35, 38); textColor = Color.FromArgb(237, 240, 242); dark = true; break;
                case "pine": baseColor = Color.FromArgb(28, 40, 37); textColor = Color.FromArgb(231, 239, 235); dark = true; break;
                case "plum": baseColor = Color.FromArgb(42, 37, 40); textColor = Color.FromArgb(240, 233, 236); dark = true; break;
                case "candy": baseColor = Color.FromArgb(247, 221, 234); textColor = Color.FromArgb(112, 75, 100); break;
                case "mint": baseColor = Color.FromArgb(218, 241, 229); textColor = Color.FromArgb(53, 93, 77); break;
                case "lemon": baseColor = Color.FromArgb(248, 239, 201); textColor = Color.FromArgb(98, 92, 48); break;
                case "peach": baseColor = Color.FromArgb(251, 222, 214); textColor = Color.FromArgb(118, 82, 71); break;
                case "sage": baseColor = Color.FromArgb(221, 227, 221); textColor = Color.FromArgb(70, 91, 80); break;
                case "mist": baseColor = Color.FromArgb(221, 227, 230); textColor = Color.FromArgb(70, 92, 103); break;
                case "rose": baseColor = Color.FromArgb(232, 221, 221); textColor = Color.FromArgb(103, 81, 86); break;
                case "stone": baseColor = Color.FromArgb(228, 225, 220); textColor = Color.FromArgb(88, 90, 80); break;
                default: baseColor = Color.FromArgb(216, 234, 223); textColor = Color.FromArgb(37, 75, 60); break;
            }
            string paperKey = "white";
            if (settings != null) {
                bool rich = !settings.ContainsKey("rich") || Convert.ToBoolean(settings["rich"]);
                string targetKey = rich ? "rightTheme" : "leftTheme";
                if (settings.ContainsKey(targetKey) && settings[targetKey] != null) paperKey = Convert.ToString(settings[targetKey]).Trim().ToLowerInvariant();
            }
            Color paperColor = Color.White;
            switch (paperKey) {
                case "gray": paperColor = Color.FromArgb(243, 244, 246); break;
                case "cyan": paperColor = Color.FromArgb(232, 239, 235); break;
                case "ink": paperColor = Color.FromArgb(238, 241, 245); break;
                case "paper": paperColor = Color.FromArgb(243, 243, 237); break;
                case "ink-paper": paperColor = Color.FromArgb(229, 233, 231); break;
                case "graphite": paperColor = Color.FromArgb(32, 35, 38); break;
                case "pine": paperColor = Color.FromArgb(28, 40, 37); break;
                case "plum": paperColor = Color.FromArgb(42, 37, 40); break;
            }
            return new NativeWindowTheme { BaseColor = baseColor, TextColor = textColor, PaperColor = paperColor, IsDark = dark };
        }
    }

    public sealed class InkletApplication : ApplicationContext {
        public readonly FileStore Store;
        public readonly WorkspaceStore Workspace;
        public readonly ReadingHistory Reading;
        public readonly SemaphoreSlim Messages = new SemaphoreSlim(1, 1);
        public readonly string Profile, DebugPort;
        public UpdateManifestInfo PendingUpdate;
        private bool startupUpdateProbed;
        private readonly List<InkletWindow> windows = new List<InkletWindow>();
        private readonly string settingsPath;
        private Dictionary<string, object> settings = new Dictionary<string, object>();
        private InkletWindow activeWindow;
        private Task<CoreWebView2Environment> environment;
        private int browserProcessId;
        private readonly Dictionary<string, WindowTransfer> transfers = new Dictionary<string, WindowTransfer>();
        private sealed class WindowTransfer {
            public string Token, DocumentId;
            public InkletWindow Source, Target;
            public bool Ready;
            public System.Windows.Forms.Timer Timer;
        }
        public InkletApplication(string profile, string file, string port, bool isDefaultProfile = false) {
            Profile = profile; DebugPort = port;
            Environment();
            string resourceArchive = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Inklet.resources");
            Task.Run(() => ResourcePack.WarmUp(resourceArchive));
            Store = new FileStore(profile);
            Reading = new ReadingHistory(profile);
            Workspace = new WorkspaceStore(Store);
            Workspace.ImportLegacyRecovery();
            settingsPath = Path.Combine(profile, "settings.json");
            if (File.Exists(settingsPath)) {
                try { settings = Store.Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(settingsPath)) ?? settings; }
                catch (IOException) { } catch (ArgumentException) { } catch (InvalidOperationException) { }
            }
            CreateWindow(file, true);
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string exePath = Application.ExecutablePath;
            Task.Run(() => {
                try { AutoUpdater.CleanupStaleUpdateBackups(baseDir); } catch { }
                try { Store.CleanupOrphanDrafts(); } catch { }
                try { Workspace.CleanupOrphanFolders(); } catch { }
                if (isDefaultProfile) {
                    try {
                        if (ShellIntegration.RefreshRegistration(Registry.CurrentUser, exePath)) ShellIntegration.NotifyAssociationChange();
                    } catch { }
                }
            });
        }
        public Task<CoreWebView2Environment> Environment() {
            if (environment == null) {
                var options = new CoreWebView2EnvironmentOptions {
                    AdditionalBrowserArguments = "--disable-renderer-accessibility --disable-features=AccessibilityBlockFlowIterator,AccessibilityPruneRedundantInlineConnectivity" +
                        (String.IsNullOrEmpty(DebugPort) ? "" : " --remote-debugging-port=" + DebugPort + " --remote-debugging-address=127.0.0.1")
                };
                environment = CoreWebView2Environment.CreateAsync(null, Path.Combine(Profile, "webview"), options);
            }
            return environment;
        }
        public object Settings() { return new Dictionary<string, object>(settings); }
        public bool SeparateWindows {
            get { object value; return settings.TryGetValue("separateWindows", out value) && value is bool && (bool)value; }
        }
        public bool AutoCheckUpdateEnabled {
            get { object value; return !settings.TryGetValue("autoCheckUpdate", out value) || !(value is bool) || (bool)value; }
        }
        public void ReleaseAllResourcesForUpdate() {
            foreach (var window in windows.ToArray()) window.ReleaseResourcesForUpdate();
        }
        public void ScheduleStartupUpdateProbe(InkletWindow targetWindow) {
            if (startupUpdateProbed) return;
            startupUpdateProbed = true;
            if (!AutoCheckUpdateEnabled) return;
            string customManifest = System.Environment.GetEnvironmentVariable("INKLET_UPDATE_MANIFEST_URL");
            string forceProbe = System.Environment.GetEnvironmentVariable("INKLET_ENABLE_UPDATE_PROBE");
            if (!String.IsNullOrEmpty(DebugPort) && String.IsNullOrEmpty(customManifest) && forceProbe != "1") return;
            Task.Run(() => {
                Thread.Sleep(String.IsNullOrEmpty(customManifest) ? 900 : 120);
                UpdateManifestInfo found = AutoUpdater.CheckForUpdate();
                if (found == null) return;
                PendingUpdate = found;
                var recipient = (targetWindow != null && !targetWindow.IsDisposed) ? targetWindow : activeWindow;
                if (recipient == null || recipient.IsDisposed || !recipient.IsHandleCreated) return;
                try {
                    recipient.BeginInvoke(new Action(() => {
                        if (recipient.IsDisposed) return;
                        recipient.SendEvent("updateAvailable", new {
                            hasUpdate = true,
                            autoPopup = true,
                            currentVersion = AutoUpdater.CurrentAppVersion,
                            releasePageUrl = AutoUpdater.ProductAnchorUrl,
                            manifest = found.ToDictionary(AutoUpdater.CurrentAppVersion)
                        });
                    }));
                } catch { }
            });
        }
        public void RelaunchAfterSelfUpdate() {
            var timer = new System.Windows.Forms.Timer { Interval = 180 };
            timer.Tick += (sender, args) => {
                timer.Stop();
                timer.Dispose();
                foreach (var window in windows.ToArray()) window.ForceCloseForUpdate();
                Program.ReleaseSingleInstanceMutex();
                try {
                    string exePath = Application.ExecutablePath;
                    string defaultProfile = Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.LocalApplicationData), "Inklet");
                    string arguments = String.Equals(Profile, defaultProfile, StringComparison.OrdinalIgnoreCase)
                        ? "--relaunch-from-update"
                        : "--relaunch-from-update --profile \"" + Profile + "\"";
                    Process.Start(new ProcessStartInfo {
                        FileName = exePath,
                        Arguments = arguments,
                        WorkingDirectory = Path.GetDirectoryName(exePath) ?? "",
                        UseShellExecute = true
                    });
                } catch { }
                ExitThread();
            };
            timer.Start();
        }
        public void SaveSettings(Dictionary<string, object> values, InkletWindow source) {
            var next = new Dictionary<string, object>(values);
            next.Remove("documentId");
            FileStore.AtomicWrite(settingsPath, Encoding.UTF8.GetBytes(Store.Json.Serialize(next)));
            settings = next;
            foreach (var window in windows) {
                if (!window.IsDisposed) window.ApplyNativeWindowTheme();
            }
            foreach (var window in windows.Where(window => window != source && window.FrontendReady)) window.SendEvent("settingsChanged", Settings());
        }
        public void Activated(InkletWindow window) { if (!window.IsDisposed) activeWindow = window; }
        public void RecordBrowserProcessId(uint pid) { if (pid > 0) browserProcessId = (int)pid; }
        public void WaitForBrowserShutdown() {
            if (browserProcessId <= 0) return;
            try {
                using (var proc = Process.GetProcessById(browserProcessId)) {
                    if (!proc.WaitForExit(String.IsNullOrEmpty(DebugPort) ? 1500 : 400) && !String.IsNullOrEmpty(DebugPort)) {
                        try { proc.Kill(); proc.WaitForExit(500); } catch { }
                    }
                }
            } catch { }
            browserProcessId = 0;
        }
        public void ForgetWindow(InkletWindow window) {
            windows.Remove(window);
            if (activeWindow == window) activeWindow = windows.LastOrDefault();
            if (windows.Count == 0) ExitThread();
        }
        public InkletWindow CreateWindow(string file, bool claimRecovery = false, string transferToken = null, Dictionary<string, object> snapshot = null) {
            string id = Guid.NewGuid().ToString("N");
            var scoped = Workspace.ForWindow(id);
            if (claimRecovery) scoped.ClaimRecovered();
            var window = new InkletWindow(this, scoped, file, id, transferToken, snapshot);
            windows.Add(window);
            window.FormClosed += (sender, args) => {
                CancelTransfers(window, "窗口已关闭，文档移交已取消。");
                ForgetWindow(window);
            };
            if (activeWindow != null) {
                var area = Screen.FromControl(activeWindow).WorkingArea;
                window.StartPosition = FormStartPosition.Manual;
                window.Location = new Point(Math.Max(area.Left, Math.Min(activeWindow.Left + 36, area.Right - window.Width)), Math.Max(area.Top, Math.Min(activeWindow.Top + 36, area.Bottom - window.Height)));
            }
            if (transferToken == null) window.Show();
            return window;
        }
        public object PrepareTransfer(InkletWindow source, string id, string token, Dictionary<string, object> snapshot, Point? dropPoint) {
            Guid parsed;
            if (!Guid.TryParseExact(token, "N", out parsed) || transfers.ContainsKey(token)) throw new IOException("窗口移交请求无效。");
            source.Documents.EnsureWritable(id);
            var target = CreateWindow(null, false, token, snapshot);
            var transfer = new WindowTransfer { Token = token, DocumentId = id, Source = source, Target = target, Timer = new System.Windows.Forms.Timer { Interval = 45000 } };
            try {
                source.Documents.StageMove(id, target.Documents);
                transfers.Add(token, transfer);
                transfer.Timer.Tick += (sender, args) => CancelTransfer(transfer, "新窗口未能及时就绪，原窗口中的文档已保留。");
                transfer.Timer.Start();
                if (dropPoint.HasValue) {
                    var point = dropPoint.Value;
                    var area = Screen.FromPoint(point).WorkingArea;
                    target.StartPosition = FormStartPosition.Manual;
                    target.Location = new Point(Math.Max(area.Left, Math.Min(point.X - target.Width / 4, area.Right - target.Width)), Math.Max(area.Top, Math.Min(point.Y - 36, area.Bottom - target.Height)));
                }
                target.Show();
                return new { token = token, documentId = id, pending = true, targetWindowId = target.WindowId };
            } catch {
                if (transfers.ContainsKey(token)) CancelTransfer(transfer, "新窗口创建失败，原文档已保留。");
                else { target.AbortIncoming(); transfer.Timer.Dispose(); }
                throw;
            }
        }
        public void TransferReady(InkletWindow target, string token) {
            WindowTransfer transfer;
            if (!transfers.TryGetValue(token, out transfer) || transfer.Target != target) throw new IOException("窗口移交请求已取消。");
            transfer.Ready = true;
            transfer.Source.SendEvent("detachReady", new { token = token, documentId = transfer.DocumentId });
        }
        public object CommitTransfer(InkletWindow source, string token) {
            WindowTransfer transfer;
            if (!transfers.TryGetValue(token, out transfer) || transfer.Source != source || !transfer.Ready || !transfer.Target.FrontendReady) throw new IOException("新窗口尚未就绪，原文档未移除。");
            source.Documents.CommitMove(transfer.DocumentId, transfer.Target.Documents);
            transfers.Remove(token); transfer.Timer.Dispose();
            transfer.Target.CompleteIncoming();
            source.RefreshWatchers(); transfer.Target.RefreshWatchers();
            return new { moved = true, documentId = transfer.DocumentId, targetWindowId = transfer.Target.WindowId };
        }
        private void CancelTransfer(WindowTransfer transfer, string message) {
            if (!transfers.Remove(transfer.Token)) return;
            transfer.Timer.Dispose();
            transfer.Source.Documents.CancelMove(transfer.DocumentId, transfer.Target.Documents);
            transfer.Target.AbortIncoming();
            transfer.Source.SendEvent("detachCancelled", new { token = transfer.Token, message = message });
        }
        public bool CancelTransfers(InkletWindow window, string message) {
            var pending = transfers.Values.Where(item => item.Source == window || item.Target == window).ToArray();
            foreach (var transfer in pending) CancelTransfer(transfer, message);
            return pending.Length > 0;
        }
        public object OpenPaths(InkletWindow source, IEnumerable<string> paths) {
            var local = new List<object>();
            var failures = new List<string>();
            var pathList = paths.ToList();
            for (int i = 0; i < pathList.Count; i++) {
                string path = pathList[i];
                try {
                    var existing = Workspace.FindPath(path);
                    if (existing != null) {
                        var target = windows.FirstOrDefault(window => window.WindowId == Workspace.OwnerOf(existing.Id));
                        if (target == source) local.Add(existing.Info());
                        else if (target != null) target.SelectDocument(existing.Id);
                        else throw new IOException("此文件留有待恢复会话，请重新启动后恢复，未覆盖原草稿。");
                    } else if (SeparateWindows) CreateWindow(path);
                    else {
                        var added = source.Documents.Add(path);
                        if (i == pathList.Count - 1 && !added.Loaded && !String.IsNullOrEmpty(added.Path)) {
                            try {
                                var fileInfo = new FileInfo(added.Path);
                                if (fileInfo.Exists && fileInfo.Length <= 2 * 1024 * 1024) {
                                    var loaded = source.Documents.Load(added.Id);
                                    try { loaded["readingPosition"] = Reading.Read(added.Path); } catch { }
                                    local.Add(loaded);
                                } else local.Add(added.Info());
                            } catch { local.Add(added.Info()); }
                        } else local.Add(added.Info());
                    }
                } catch (IOException error) { failures.Add(Path.GetFileName(path) + ": " + error.Message); }
                catch (UnauthorizedAccessException) { failures.Add(Path.GetFileName(path) + ": 没有读取权限。"); }
            }
            source.RefreshWatchers();
            return new { documents = local.ToArray(), warnings = failures.ToArray() };
        }
        public void OpenExternal(string path) {
            var target = activeWindow != null && !activeWindow.IsDisposed ? activeWindow : windows.LastOrDefault();
            if (target == null) { CreateWindow(String.IsNullOrWhiteSpace(path) ? null : path); return; }
            target.QueueOpen(path);
        }
    }

    public sealed class InkletWindow : Form {
        private readonly InkletApplication application;
        public readonly string WindowId;
        public WorkspaceStore Documents { get { return workspace; } }
        public bool FrontendReady { get { return frontendReady && !pageFailed && !IsDisposed; } }
        private string incomingToken;
        private Dictionary<string, object> incomingSnapshot;
        private bool draggingDocument;
        private readonly WebView2 browser = new WebView2();
        private ResourcePack resources;
        private readonly FileStore store;
        private readonly WorkspaceStore workspace;
        private string activeDocumentId;
        private bool workspaceReady;
        private bool closeRequested;
        private readonly RuntimeDiagnostics diagnostics;
        private readonly string startupFile;
        private bool dirty;
        private bool allowClose;
        private bool working;
        private readonly List<FileSystemWatcher> watchers = new List<FileSystemWatcher>();
        private readonly List<InkletImageWindow> openImageWindows = new List<InkletImageWindow>();
        private FileSystemWatcher folderWatcher;
        private readonly HashSet<string> externalChanges = new HashSet<string>();
        private readonly System.Windows.Forms.Timer externalTimer = new System.Windows.Forms.Timer { Interval = 260 };
        private readonly System.Windows.Forms.Timer folderWatchTimer = new System.Windows.Forms.Timer { Interval = 320 };
        private int watchGeneration;
        private string mountedFolderPath;
        private readonly SemaphoreSlim messages;
        private readonly System.Web.Script.Serialization.JavaScriptSerializer messageJson = new System.Web.Script.Serialization.JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024, RecursionLimit = 128 };
        private readonly string windowIdentity;
        private readonly Dictionary<string, string> openRequests = new Dictionary<string, string>();
        private IntPtr registeredWindow;
        private Task<object> initialHelloTask;
        private bool initialHtmlServed;
        private bool frontendReady;
        private bool initialized;
        private bool pageFailed;
        private string webViewVersion;
        private int documentLength;
        private bool searchActive;
        private int searchQueryLength;
        private int searchMatchCount;
        [DllImport("user32.dll")] private static extern uint GetDpiForSystem();
        [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        private static int ColorToColorRef(Color color) {
            return color.R | (color.G << 8) | (color.B << 16);
        }

        public void ApplyNativeWindowTheme() {
            var theme = NativeWindowTheme.Resolve(application.Settings() as Dictionary<string, object>);
            BackColor = theme.BaseColor;
            try { browser.DefaultBackgroundColor = theme.BaseColor; } catch { }
            if (IsHandleCreated && Handle != IntPtr.Zero) {
                try {
                    int darkValue = theme.IsDark ? 1 : 0;
                    if (DwmSetWindowAttribute(Handle, 20, ref darkValue, sizeof(int)) != 0) {
                        DwmSetWindowAttribute(Handle, 19, ref darkValue, sizeof(int));
                    }
                    int captionColor = ColorToColorRef(theme.BaseColor);
                    int textColor = ColorToColorRef(theme.TextColor);
                    DwmSetWindowAttribute(Handle, 35, ref captionColor, sizeof(int));
                    DwmSetWindowAttribute(Handle, 36, ref textColor, sizeof(int));
                } catch { }
            }
            foreach (var imgWin in openImageWindows.ToArray()) {
                if (imgWin != null && !imgWin.IsDisposed) imgWin.ApplyTheme(theme);
            }
        }

        protected override void OnHandleCreated(EventArgs e) {
            base.OnHandleCreated(e);
            ApplyNativeWindowTheme();
        }

        public InkletWindow(InkletApplication context, WorkspaceStore documents, string file, string windowId, string transferToken = null, Dictionary<string, object> transferSnapshot = null) {
            application = context;
            WindowId = windowId;
            incomingToken = transferToken;
            incomingSnapshot = transferSnapshot;
            store = context.Store;
            workspace = documents;
            messages = context.Messages;
            diagnostics = new RuntimeDiagnostics(store.DataDirectory);
            startupFile = file;
            windowIdentity = ShellIntegration.Identity(context.Profile);
            Text = "Inklet 墨点";
            double scale = 1;
            try { scale = GetDpiForSystem() / 96.0; } catch { }
            var available = Screen.PrimaryScreen.WorkingArea;
            ClientSize = new Size(Math.Min((int)(1380 * scale), available.Width - 100), Math.Min((int)(880 * scale), available.Height - 120));
            MinimumSize = new Size(Math.Min((int)(820 * scale), available.Width - 100), Math.Min((int)(570 * scale), available.Height - 120));
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.Dpi;
            string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Inklet.ico");
            if (File.Exists(iconPath)) Icon = new Icon(iconPath);
            browser.Dock = DockStyle.Fill;
            ApplyNativeWindowTheme();
            Controls.Add(browser);
            Shown += async (sender, args) => {
                registeredWindow = Handle;
                ShellIntegration.SetProp(registeredWindow, windowIdentity, new IntPtr(1));
                ShellIntegration.SetProp(registeredWindow, "InkletWindow-" + WindowId, new IntPtr(1));
                await Initialize();
            };
            FormClosing += OnClosing;
            externalTimer.Tick += (sender, args) => {
                externalTimer.Stop();
                if (working) { externalTimer.Start(); return; }
                if (frontendReady && !pageFailed) {
                    foreach (string id in externalChanges.ToArray()) {
                        var document = workspace.Documents.FirstOrDefault(item => item.Id == id);
                        if (document != null) Notify("externalChange", new { documentId = id, path = document.Path });
                    }
                }
                externalChanges.Clear();
            };
            folderWatchTimer.Tick += (sender, args) => {
                folderWatchTimer.Stop();
                if (working) { folderWatchTimer.Start(); return; }
                if (frontendReady && !pageFailed && !String.IsNullOrEmpty(mountedFolderPath) && Directory.Exists(mountedFolderPath)) {
                    Notify("folderTreeChanged", new { rootPath = mountedFolderPath });
                }
            };
            Activated += (sender, args) => {
                application.Activated(this);
                if (frontendReady && activeDocumentId != null) QueueExternalChange(watchGeneration, activeDocumentId);
            };
        }

        protected override void WndProc(ref Message message) {
            if (message.Msg == ShellIntegration.CopyDataMessage && message.LParam != IntPtr.Zero) {
                var data = (ShellIntegration.CopyData)Marshal.PtrToStructure(message.LParam, typeof(ShellIntegration.CopyData));
                if (data.Tag == ShellIntegration.MessageTag && data.Data != IntPtr.Zero && data.Length >= 2 && data.Length <= 64002 && data.Length % 2 == 0) {
                    string path = Marshal.PtrToStringUni(data.Data, data.Length / 2 - 1);
                    BeginInvoke(new Action(() => application.OpenExternal(path)));
                    message.Result = new IntPtr(1);
                    return;
                }
            }
            base.WndProc(ref message);
        }

        public void QueueOpen(string path) {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Show(); Activate();
            ShellIntegration.SetForegroundWindow(Handle);
            if (String.IsNullOrWhiteSpace(path)) return;
            if (openRequests.Count >= 32) return;
            string id = Guid.NewGuid().ToString("N");
            openRequests[id] = path;
            if (frontendReady) Notify("openRequest", new { id = id });
        }
        public void SendEvent(string name, object data = null) { Notify(name, data); }
        public void SelectDocument(string id) {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Show(); Activate(); ShellIntegration.SetForegroundWindow(Handle);
            if (FrontendReady) Notify("selectDocument", new { documentId = id });
        }
        public void RefreshWatchers() { Watch(); }
        public void CompleteIncoming() {
            incomingToken = null; incomingSnapshot = null;
            Notify("detachCommitted");
        }
        public void AbortIncoming() {
            incomingToken = null; incomingSnapshot = null; allowClose = true;
            if (IsHandleCreated && !IsDisposed) BeginInvoke(new Action(Close));
            else { if (!IsDisposed) Dispose(); application.ForgetWindow(this); }
        }
        public void ReleaseResourcesForUpdate() {
            if (resources != null) {
                try { resources.Dispose(); } catch { }
                resources = null;
            }
        }
        public void ForceCloseForUpdate() {
            allowClose = true;
            ReleaseResourcesForUpdate();
            if (registeredWindow != IntPtr.Zero) {
                try { ShellIntegration.RemoveProp(registeredWindow, windowIdentity); } catch { }
                try { ShellIntegration.RemoveProp(registeredWindow, "InkletWindow-" + WindowId); } catch { }
                registeredWindow = IntPtr.Zero;
            }
            if (IsHandleCreated && !IsDisposed) {
                try { Close(); } catch { }
            }
        }
        private object DragDocument(string id) {
            workspace.EnsureWritable(id);
            if ((Control.MouseButtons & MouseButtons.Left) == 0) return new { outside = false };
            bool outside = false;
            Point point = Cursor.Position;
            QueryContinueDragEventHandler continuing = (sender, args) => {
                if (args.EscapePressed) { outside = false; args.Action = DragAction.Cancel; }
                else if ((args.KeyState & 1) == 0) {
                    point = Cursor.Position;
                    outside = !Bounds.Contains(point);
                    args.Action = DragAction.Drop;
                }
            };
            draggingDocument = true;
            QueryContinueDrag += continuing;
            try { DoDragDrop(new DataObject("Inklet.Document", id), DragDropEffects.Move); }
            finally { QueryContinueDrag -= continuing; draggingDocument = false; }
            return new { outside = outside, x = point.X, y = point.Y };
        }

        private Task<object> EnsureInitialHelloPayloadAsync() {
            if (initialHelloTask == null) {
                initialHelloTask = Task.Run(() => {
                    object settings = application.Settings();
                    object document = null;
                    object startupWarning = null;
                    if (!workspaceReady) {
                        workspaceReady = true;
                        if (incomingSnapshot != null) activeDocumentId = Convert.ToString(incomingSnapshot["documentId"]);
                        else if (!String.IsNullOrEmpty(startupFile)) {
                            try { activeDocumentId = workspace.Add(startupFile).Id; }
                            catch (IOException error) { startupWarning = new { message = error.Message, path = startupFile }; }
                            catch (UnauthorizedAccessException) { startupWarning = new { message = "没有读取此文件的权限。", path = startupFile }; }
                        }
                        if (activeDocumentId == null && workspace.Documents.Length > 0) activeDocumentId = workspace.Documents[0].Id;
                        bool placeholder = activeDocumentId == null;
                        if (placeholder) activeDocumentId = workspace.Add(null).Id;
                        var opened = incomingSnapshot != null ? new Dictionary<string, object>((Dictionary<string, object>)incomingSnapshot["info"]) :
                            workspace.Load(activeDocumentId);
                        opened["id"] = activeDocumentId;
                        opened["placeholder"] = placeholder;
                        object openedPathObj;
                        string openedPath = opened.TryGetValue("path", out openedPathObj) ? openedPathObj as string : null;
                        try { opened["readingPosition"] = openedPath == null ? null : application.Reading.Read(openedPath); } catch { }
                        document = opened;
                        Watch();
                    }
                    if (mountedFolderPath == null) {
                        var settingsDict = settings as Dictionary<string, object>;
                        object lastFolderObj;
                        if (settingsDict != null && settingsDict.TryGetValue("lastOpenedFolder", out lastFolderObj) && lastFolderObj is string) {
                            string candidateFolder = (string)lastFolderObj;
                            if (!String.IsNullOrWhiteSpace(candidateFolder) && Directory.Exists(candidateFolder)) {
                                try { mountedFolderPath = FolderExplorer.NormalizeRoot(candidateFolder); } catch { mountedFolderPath = null; }
                            }
                        }
                    }
                    object initialFolderPayload = null;
                    if (!String.IsNullOrEmpty(mountedFolderPath)) {
                        try { initialFolderPayload = FolderExplorer.ListDirectory(mountedFolderPath); }
                        catch { mountedFolderPath = null; }
                    }
                    Watch();
                    return (object)(new { settings = settings, document = document, documents = workspace.List(), mountedFolder = initialFolderPayload, session = incomingSnapshot, transfer = incomingToken, workspace = true, multipleWindows = true, windowId = WindowId, recovery = (object)null, startupWarning = startupWarning, appVersion = AutoUpdater.CurrentAppVersion, releasePageUrl = AutoUpdater.ProductAnchorUrl });
                });
            }
            return initialHelloTask;
        }

        private async Task Initialize() {
            try {
                var preloadTask = EnsureInitialHelloPayloadAsync();
                var environment = await application.Environment();
                if (IsDisposed || Disposing || allowClose) return;
                await browser.EnsureCoreWebView2Async(environment);
                if (IsDisposed || Disposing || allowClose) return;
                var core = browser.CoreWebView2;
                try { application.RecordBrowserProcessId(core.BrowserProcessId); } catch { }
                webViewVersion = environment.BrowserVersionString;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDevToolsEnabled = !String.IsNullOrEmpty(application.DebugPort);
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.IsPinchZoomEnabled = false;
                core.Settings.AreDefaultScriptDialogsEnabled = false;
                resources = new ResourcePack(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Inklet.resources"));
                core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
                core.WebResourceRequested += ResourceRequested;
                core.WebMessageReceived += MessageReceived;
                core.NavigationStarting += (sender, args) => {
                    Uri uri;
                    if (pageFailed || !Uri.TryCreate(args.Uri, UriKind.Absolute, out uri) || uri.Host != "inklet.local" || uri.Scheme != "https") args.Cancel = true;
                };
                core.NewWindowRequested += (sender, args) => { args.Handled = true; };
                core.PermissionRequested += (sender, args) => { args.State = CoreWebView2PermissionState.Deny; };
                core.DownloadStarting += (sender, args) => { args.Cancel = true; };
                core.ProcessFailed += ProcessFailed;
                try {
                    string bootSettingsJson = messageJson.Serialize(application.Settings());
                    await core.AddScriptToExecuteOnDocumentCreatedAsync("window.__INKLET_BOOT_SETTINGS__ = " + bootSettingsJson + ";");
                } catch { }
                initialized = true;
                core.Navigate("https://inklet.local/index.html?window=" + WindowId);
            } catch (Exception error) {
                if (IsDisposed || Disposing || allowClose) return;
                if (incomingToken != null) { application.CancelTransfers(this, "新窗口启动失败：" + error.Message); return; }
                InkletNativeDialog.Show(
                    this,
                    "无法启动 Inklet 墨点",
                    "运行环境",
                    "请确认便携包文件已完整解压，并且当前系统已安装 Microsoft Edge WebView2 Runtime。",
                    "故障详情：" + error.Message,
                    "我知道了",
                    null,
                    null);
            }
        }

        private static string EscapeInlineScriptJson(string json) {
            if (String.IsNullOrEmpty(json)) return "null";
            return json.Replace("</", "<\\/").Replace("<!--", "<\\!--").Replace("\u2028", "\\u2028").Replace("\u2029", "\\u2029");
        }

        private void ResourceRequested(object sender, CoreWebView2WebResourceRequestedEventArgs args) {
            Uri uri;
            if (!Uri.TryCreate(args.Request.Uri, UriKind.Absolute, out uri)) return;
            if (uri.Scheme == "blob" || uri.Scheme == "data") return;
            if (uri.Host == "inklet.local" && uri.Scheme == "https") {
                try {
                    string contentType;
                    string name = Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/'));
                    Stream content = resources.Open(name, out contentType);
                    if (content != null) {
                        if ((String.IsNullOrEmpty(name) || String.Equals(name, "index.html", StringComparison.OrdinalIgnoreCase)) && !initialHtmlServed) {
                            initialHtmlServed = true;
                            try {
                                string html;
                                using (var reader = new StreamReader(content, Encoding.UTF8, true)) {
                                    html = reader.ReadToEnd();
                                }
                                string settingsJson = EscapeInlineScriptJson(messageJson.Serialize(application.Settings()));
                                var inlineScript = new StringBuilder();
                                inlineScript.Append("<script>window.__INKLET_BOOT_SETTINGS__=").Append(settingsJson).Append(";");
                                var pendingHello = initialHelloTask;
                                if (pendingHello != null) {
                                    bool ready = pendingHello.IsCompleted;
                                    if (!ready) {
                                        try { ready = pendingHello.Wait(60); } catch { ready = false; }
                                    }
                                    if (ready && pendingHello.Status == TaskStatus.RanToCompletion) {
                                        initialHelloTask = null;
                                        string helloJson = EscapeInlineScriptJson(messageJson.Serialize(pendingHello.Result));
                                        inlineScript.Append("window.__INKLET_BOOT_HELLO__=").Append(helloJson).Append(";");
                                    }
                                }
                                inlineScript.Append("</script>");
                                int markerIndex = html.IndexOf("<!-- INKLET_BOOT_INJECT -->", StringComparison.Ordinal);
                                if (markerIndex >= 0) {
                                    html = html.Substring(0, markerIndex) + inlineScript.ToString() + html.Substring(markerIndex + "<!-- INKLET_BOOT_INJECT -->".Length);
                                } else {
                                    int headCloseIndex = html.IndexOf("</head>", StringComparison.OrdinalIgnoreCase);
                                    if (headCloseIndex >= 0) html = html.Insert(headCloseIndex, inlineScript.ToString());
                                }
                                content = new MemoryStream(Encoding.UTF8.GetBytes(html), false);
                            } catch {
                                content = resources.Open(name, out contentType);
                            }
                        }
                        string caching = name.StartsWith("assets/", StringComparison.Ordinal) ? "public, max-age=31536000, immutable" : "no-store";
                        args.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(content, 200, "OK", "Content-Type: " + contentType + "\r\nCache-Control: " + caching + "\r\nX-Content-Type-Options: nosniff");
                        return;
                    }
                } catch (IOException) { }
                args.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(new byte[0]), 404, "Not found", "Content-Type: text/plain");
                return;
            }
            if (uri.Host == "inklet-files.local" && uri.Scheme == "https") {
                try {
                    string relative = uri.AbsolutePath.TrimStart('/');
                    string documentId;
                    if (uri.AbsolutePath == "/image") {
                        var query = System.Web.HttpUtility.ParseQueryString(uri.Query, Encoding.UTF8);
                        documentId = query["document"];
                        relative = query["path"];
                        if (String.IsNullOrEmpty(documentId) || String.IsNullOrEmpty(relative)) throw new IOException("图片请求缺少文档或路径。");
                    } else {
                        int separator = relative.IndexOf('/');
                        if (separator <= 0) throw new IOException("文档图片缺少身份。");
                        documentId = relative.Substring(0, separator);
                        relative = relative.Substring(separator + 1);
                    }
                    var owner = workspace.Store(documentId);
                    string path = owner.ResolveImagePath(relative);
                    string extension = Path.GetExtension(path).ToLowerInvariant();
                    var types = new Dictionary<string, string> { { ".png", "image/png" }, { ".jpg", "image/jpeg" }, { ".jpeg", "image/jpeg" }, { ".webp", "image/webp" }, { ".gif", "image/gif" }, { ".bmp", "image/bmp" }, { ".svg", "image/svg+xml" } };
                    if (!types.ContainsKey(extension) || !File.Exists(path) || new FileInfo(path).Length > 32 * 1024 * 1024) throw new IOException();
                    var stream = new MemoryStream(File.ReadAllBytes(path), false);
                    args.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(stream, 200, "OK", "Content-Type: " + types[extension] + "\r\nAccess-Control-Allow-Origin: https://inklet.local\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'");
                    return;
                } catch { }
            }
            args.Response = browser.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(new byte[0]), 403, "Blocked", "Content-Type: text/plain");
        }

        private static string StringValue(IDictionary<string, object> values, string key, string fallback = "") {
            object value;
            return values.TryGetValue(key, out value) && value != null ? Convert.ToString(value) : fallback;
        }
        private static bool BooleanValue(IDictionary<string, object> values, string key) {
            object value;
            return values.TryGetValue(key, out value) && value is bool && (bool)value;
        }
        private static int CountValue(IDictionary<string, object> values, string key) {
            int value;
            return Int32.TryParse(StringValue(values, key), out value) ? Math.Max(0, Math.Min(24 * 1024 * 1024, value)) : 0;
        }
        private bool RecordDiagnostic(string kind, string reason, int? exitCode) {
            try {
                diagnostics.Append(new RuntimeDiagnostic {
                    AppVersion = Application.ProductVersion, WebViewVersion = webViewVersion,
                    Kind = kind, Reason = reason, ExitCode = exitCode, Dirty = dirty,
                    DocumentLength = documentLength, SearchActive = searchActive,
                    QueryLength = searchQueryLength, MatchCount = searchMatchCount
                });
                return true;
            } catch (IOException) { return false; } catch (UnauthorizedAccessException) { return false; }
        }
        private void ProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs args) {
            bool logged = RecordDiagnostic(args.ProcessFailedKind.ToString(), args.Reason.ToString(), args.ExitCode);
            if (args.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited && args.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited) return;
            if (pageFailed) return;
            pageFailed = true;
            frontendReady = false;
            if (application.CancelTransfers(this, "新窗口渲染失败，原文档已保留。") && incomingToken == null && allowClose) return;
            InkletNativeDialog.Show(
                this,
                "编辑页面进程已异常退出",
                "草稿保护",
                "请关闭并重新打开 Inklet 墨点，系统将自动尝试恢复最后已落盘的草稿；最近尚未落盘的输入可能无法恢复。",
                logged ? "故障日志仅保存在本机（不含正文或查找词）：\n" + diagnostics.LogPath : "本次故障日志未能写入本机目录。",
                "确定",
                null,
                null);
        }
        private void Reply(object message) {
            if (!initialized || IsDisposed || pageFailed) return;
            try { browser.CoreWebView2.PostWebMessageAsJson(messageJson.Serialize(message)); }
            catch (InvalidOperationException) { } catch (COMException) { }
        }
        private void Notify(string name, object data = null) {
            Reply(new { @event = name, data = data });
        }
        private async void MessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs eventArgs) {
            Uri source;
            if (!Uri.TryCreate(eventArgs.Source, UriKind.Absolute, out source) || source.Host != "inklet.local" || source.Scheme != "https") return;
            object id = null;
            Dictionary<string, object> request;
            string command;
            Dictionary<string, object> args;
            try {
                request = messageJson.Deserialize<Dictionary<string, object>>(eventArgs.WebMessageAsJson);
                id = request["id"];
                command = Convert.ToString(request["command"]);
                args = request.ContainsKey("args") ? (Dictionary<string, object>)request["args"] : new Dictionary<string, object>();
            } catch (Exception error) {
                Reply(new { id = id, error = error.Message });
                return;
            }
            if (command == "synthesizeSpeech") {
                try {
                    string text = StringValue(args, "text");
                    string voice = StringValue(args, "voice");
                    string rate = StringValue(args, "rate");
                    string pitch = StringValue(args, "pitch", "+0Hz");
                    string provider = StringValue(args, "provider", "edge");
                    string endpoint = StringValue(args, "endpoint", "");
                    string model = StringValue(args, "model", "");
                    string customVoice = StringValue(args, "customVoice", "");
                    string apiKey = StringValue(args, "apiKey", "");
                    object speechResult = await Task.Run(() => SpeechService.SynthesizeAsync(text, voice, rate, pitch, provider, endpoint, model, customVoice, apiKey));
                    Reply(new { id = id, result = speechResult });
                } catch (Exception error) {
                    Reply(new { id = id, error = error.Message });
                }
                return;
            }
            await messages.WaitAsync();
            try {
                object result = await Execute(command, args);
                Reply(new { id = id, result = result });
            } catch (Exception error) {
                Reply(new { id = id, error = error.Message });
            } finally { messages.Release(); }
        }

        private async Task<object> Execute(string command, Dictionary<string, object> args) {
            string documentId = StringValue(args, "documentId");
            if (command == "dragDocument") return DragDocument(documentId);
            if (command == "detachDocument") {
                workspace.EnsureWritable(documentId);
                var snapshot = (Dictionary<string, object>)args["snapshot"];
                await Task.Run(() => workspace.SaveSession(documentId, snapshot));
                Point? dropPoint = null;
                object pointValue;
                if (args.TryGetValue("dropPoint", out pointValue) && pointValue is Dictionary<string, object>) {
                    var point = (Dictionary<string, object>)pointValue;
                    int horizontal, vertical;
                    if (Int32.TryParse(StringValue(point, "x"), out horizontal) && Int32.TryParse(StringValue(point, "y"), out vertical)) dropPoint = new Point(horizontal, vertical);
                }
                return application.PrepareTransfer(this, documentId, StringValue(args, "token"), snapshot, dropPoint);
            }
            if (command == "commitDetach") return application.CommitTransfer(this, StringValue(args, "token"));
            if (command == "cancelDetach") { application.CancelTransfers(this, "窗口移交已取消，原文档已保留。"); return true; }
            if (command == "windowBounds") {
                Point origin = browser.PointToScreen(Point.Empty);
                return new { x = origin.X, y = origin.Y, width = browser.ClientSize.Width, height = browser.ClientSize.Height, left = Bounds.Left, top = Bounds.Top, right = Bounds.Right, bottom = Bounds.Bottom };
            }
            if (command == "workspaceList") return workspace.List();
            if (command == "readReadingPosition") return await Task.Run(() => application.Reading.Read(workspace.Get(documentId).Path));
            if (command == "saveReadingPosition") {
                object value;
                if (!args.TryGetValue("position", out value)) throw new ArgumentException("Reading position is required.");
                var point = store.Json.Deserialize<ReadingPosition>(store.Json.Serialize(value));
                point.Path = workspace.Get(documentId).Path;
                await Task.Run(() => application.Reading.Record(point));
                return true;
            }
            if (command == "loadDocument") {
                var loaded = await Task.Run(() => {
                    var doc = workspace.Load(documentId);
                    object pathObj;
                    string docPath = doc.TryGetValue("path", out pathObj) ? pathObj as string : null;
                    try { doc["readingPosition"] = docPath == null ? null : application.Reading.Read(docPath); } catch { }
                    return doc;
                });
                Watch();
                return loaded;
            }
            if (command == "activateDocument") {
                workspace.Get(documentId);
                activeDocumentId = documentId;
                return true;
            }
            if (command == "storeSession") return await Task.Run(() => workspace.SaveSession(documentId, (Dictionary<string, object>)args["snapshot"]));
            if (command == "readSession") return await Task.Run(() => workspace.ReadSession(documentId));
            if (command == "releaseDocument") { workspace.Store(documentId).ReleaseRecoveryCache(); return true; }
            if (command == "closeDocuments") {
                string[] ids = ((IEnumerable)args["ids"]).Cast<object>().Select(Convert.ToString).ToArray();
                workspace.Close(ids, BooleanValue(args, "discard"));
                if (ids.Contains(activeDocumentId)) activeDocumentId = null;
                Watch();
                return true;
            }
            if (command == "finishClose") {
                if (workspace.Documents.Any(item => item.Dirty)) throw new IOException("仍有未保存文档，未退出。");
                workspace.Close(workspace.Documents.Select(item => item.Id).ToArray(), false);
                allowClose = true;
                BeginInvoke(new Action(Close));
                return true;
            }
            if (command == "cancelClose") { closeRequested = false; return true; }
            if (command == "ready") {
                frontendReady = true;
                if (incomingToken != null) application.TransferReady(this, incomingToken);
                foreach (string id in openRequests.Keys) Notify("openRequest", new { id = id });
                application.ScheduleStartupUpdateProbe(this);
                return true;
            }
            if (command == "dismissOpen") { openRequests.Remove(StringValue(args, "id")); return true; }
            if (command == "history") return store.History.Read();
            if (command == "snapshots") {
                string snapPath = StringValue(args, "path");
                if (String.IsNullOrWhiteSpace(snapPath) && !String.IsNullOrEmpty(documentId)) {
                    try { snapPath = workspace.Get(documentId).Path; } catch { }
                }
                if (String.IsNullOrWhiteSpace(snapPath)) return new object[0];
                return await Task.Run(() => SnapshotHistory.List(store.DataDirectory, snapPath));
            }
            if (command == "readSnapshot") {
                string snapPath = StringValue(args, "path");
                if (String.IsNullOrWhiteSpace(snapPath) && !String.IsNullOrEmpty(documentId)) {
                    try { snapPath = workspace.Get(documentId).Path; } catch { }
                }
                if (String.IsNullOrWhiteSpace(snapPath)) throw new IOException("当前文档尚未保存，暂无本地历史快照。");
                string snapId = StringValue(args, "id");
                return await Task.Run(() => SnapshotHistory.ReadContent(store.DataDirectory, snapPath, snapId));
            }
            if (command == "recordSnapshot") {
                string snapPath = StringValue(args, "path");
                if (String.IsNullOrWhiteSpace(snapPath) && !String.IsNullOrEmpty(documentId)) {
                    try { snapPath = workspace.Get(documentId).Path; } catch { }
                }
                if (String.IsNullOrWhiteSpace(snapPath)) throw new IOException("请先将文档保存到本地，即可开启版本时光机。");
                string snapText = StringValue(args, "text", "");
                string snapLabel = StringValue(args, "label", "手动存点");
                return await Task.Run(() => SnapshotHistory.Record(store.DataDirectory, snapPath, snapText, snapLabel));
            }
            if (command == "openHistory") {
                try {
                    string path = store.History.Resolve(StringValue(args, "id"));
                    return application.OpenPaths(this, new[] { path });
                } catch (FileNotFoundException error) { return new { missing = true, path = error.FileName }; }
            }
            if (command == "openRequested") {
                string id = StringValue(args, "id");
                string path;
                if (!openRequests.TryGetValue(id, out path)) throw new IOException("打开请求已失效，请重新选择文件。");
                openRequests.Remove(id);
                return application.OpenPaths(this, new[] { path });
            }
            if (command == "registerDefault") {
                ShellIntegration.Register(Registry.CurrentUser, Application.ExecutablePath);
                ShellIntegration.NotifyAssociationChange();
                Process.Start(new ProcessStartInfo(ShellIntegration.DefaultAppsUri) { UseShellExecute = true });
                return true;
            }
            if (command == "hello") {
                if (initialHelloTask != null) {
                    var pending = initialHelloTask;
                    initialHelloTask = null;
                    return await pending;
                }
                object settings = application.Settings();
                object document = null;
                object startupWarning = null;
                if (!workspaceReady) {
                    workspaceReady = true;
                    if (incomingSnapshot != null) activeDocumentId = Convert.ToString(incomingSnapshot["documentId"]);
                    else if (!String.IsNullOrEmpty(startupFile)) {
                        try { activeDocumentId = workspace.Add(startupFile).Id; }
                        catch (IOException error) { startupWarning = new { message = error.Message, path = startupFile }; }
                        catch (UnauthorizedAccessException) { startupWarning = new { message = "没有读取此文件的权限。", path = startupFile }; }
                    }
                    if (activeDocumentId == null && workspace.Documents.Length > 0) activeDocumentId = workspace.Documents[0].Id;
                    bool placeholder = activeDocumentId == null;
                    if (placeholder) activeDocumentId = workspace.Add(null).Id;
                    var opened = incomingSnapshot != null ? new Dictionary<string, object>((Dictionary<string, object>)incomingSnapshot["info"]) :
                        await Task.Run(() => workspace.Load(activeDocumentId));
                    opened["id"] = activeDocumentId;
                    opened["placeholder"] = placeholder;
                    object openedPathObj;
                    string openedPath = opened.TryGetValue("path", out openedPathObj) ? openedPathObj as string : null;
                    try { opened["readingPosition"] = openedPath == null ? null : application.Reading.Read(openedPath); } catch { }
                    document = opened;
                    Watch();
                }
                if (mountedFolderPath == null) {
                    var settingsDict = settings as Dictionary<string, object>;
                    object lastFolderObj;
                    if (settingsDict != null && settingsDict.TryGetValue("lastOpenedFolder", out lastFolderObj) && lastFolderObj is string) {
                        string candidateFolder = (string)lastFolderObj;
                        if (!String.IsNullOrWhiteSpace(candidateFolder) && Directory.Exists(candidateFolder)) {
                            try { mountedFolderPath = FolderExplorer.NormalizeRoot(candidateFolder); } catch { mountedFolderPath = null; }
                        }
                    }
                }
                object initialFolderPayload = null;
                if (!String.IsNullOrEmpty(mountedFolderPath)) {
                    try { initialFolderPayload = await Task.Run(() => FolderExplorer.ListDirectory(mountedFolderPath)); }
                    catch { mountedFolderPath = null; }
                }
                Watch();
                return new { settings = settings, document = document, documents = workspace.List(), mountedFolder = initialFolderPayload, session = incomingSnapshot, transfer = incomingToken, workspace = true, multipleWindows = true, windowId = WindowId, recovery = (object)null, startupWarning = startupWarning, appVersion = AutoUpdater.CurrentAppVersion, releasePageUrl = AutoUpdater.ProductAnchorUrl };
            }
            if (command == "settings") {
                application.SaveSettings(args, this);
                return true;
            }
            if (command == "state") {
                if (incomingToken != null) return true;
                bool currentDirty = BooleanValue(args, "dirty");
                if (!String.IsNullOrEmpty(documentId) && workspace.Documents.Any(item => item.Id == documentId)) workspace.MarkDirty(documentId, currentDirty);
                dirty = workspace.Documents.Any(item => item.Dirty);
                documentLength = CountValue(args, "characters");
                if (documentId == activeDocumentId) Text = (currentDirty ? "* " : "") + StringValue(args, "name", "未命名.md") + " - Inklet 墨点";
                return true;
            }
            if (command == "searchState") {
                searchActive = BooleanValue(args, "active");
                searchQueryLength = CountValue(args, "queryLength");
                searchMatchCount = CountValue(args, "matches");
                if (BooleanValue(args, "failed")) RecordDiagnostic("SearchWorkerFailed", "WorkerError", null);
                return true;
            }
            if (command == "draft") {
                workspace.EnsureWritable(documentId);
                await Task.Run(() => workspace.Store(documentId).SaveRecovery(args));
                workspace.MarkDirty(documentId, true);
                return new { persisted = true, documentId = documentId, revision = args["revision"] };
            }
            if (command == "draftDelta") {
                workspace.EnsureWritable(documentId);
                object result = await Task.Run(() => workspace.Store(documentId).AppendRecovery(args));
                workspace.MarkDirty(documentId, true);
                return result;
            }
            if (command == "new") {
                var item = workspace.Add(null);
                var result = workspace.Load(item.Id);
                result["placeholder"] = BooleanValue(args, "placeholder");
                return result;
            }
            if (command == "recover") {
                workspace.EnsureWritable(documentId);
                workspace.Store(documentId).Recover(args);
                args["path"] = workspace.Store(documentId).CurrentPath;
                Watch();
                return args;
            }
            if (command == "open") {
                using (var dialog = new OpenFileDialog { Title = "打开 Markdown", Filter = "Markdown 文档|*.md;*.markdown;*.txt|所有文件|*.*", CheckFileExists = true, Multiselect = true }) {
                    if (dialog.ShowDialog(this) != DialogResult.OK) return null;
                    return application.OpenPaths(this, dialog.FileNames);
                }
            }
            if (command == "openPath") {
                string targetPath = StringValue(args, "path");
                if (String.IsNullOrWhiteSpace(targetPath)) throw new IOException("文件路径不能为空。");
                if (!String.IsNullOrEmpty(mountedFolderPath)) {
                    targetPath = FolderExplorer.EnsureWithinRoot(mountedFolderPath, targetPath, false);
                } else {
                    targetPath = Path.GetFullPath(targetPath);
                }
                return application.OpenPaths(this, new[] { targetPath });
            }
            if (command == "openFolder") {
                string explicitPath = StringValue(args, "path");
                if (String.IsNullOrWhiteSpace(explicitPath)) {
                    using (var dialog = new FolderBrowserDialog {
                        Description = "选择要在 Inklet 墨点中打开的 Markdown 文件夹",
                        ShowNewFolderButton = true,
                        SelectedPath = !String.IsNullOrEmpty(mountedFolderPath) && Directory.Exists(mountedFolderPath) ? mountedFolderPath : ""
                    }) {
                        if (dialog.ShowDialog(this) != DialogResult.OK || String.IsNullOrWhiteSpace(dialog.SelectedPath)) return null;
                        explicitPath = dialog.SelectedPath;
                    }
                }
                string normalized = await Task.Run(() => FolderExplorer.NormalizeRoot(explicitPath));
                var listing = await Task.Run(() => FolderExplorer.ListDirectory(normalized));
                mountedFolderPath = normalized;
                var nextSettings = application.Settings() as Dictionary<string, object> ?? new Dictionary<string, object>();
                nextSettings["lastOpenedFolder"] = normalized;
                application.SaveSettings(nextSettings, this);
                Watch();
                return listing;
            }
            if (command == "closeFolder") {
                mountedFolderPath = null;
                var nextSettings = application.Settings() as Dictionary<string, object> ?? new Dictionary<string, object>();
                nextSettings["lastOpenedFolder"] = null;
                application.SaveSettings(nextSettings, this);
                Watch();
                return true;
            }
            if (command == "listDirectory") {
                if (String.IsNullOrEmpty(mountedFolderPath)) throw new IOException("当前尚未打开任何文件夹。");
                string dirPath = StringValue(args, "path", mountedFolderPath);
                int maxEntries = CountValue(args, "maxEntries");
                if (maxEntries <= 0) maxEntries = 500;
                return await Task.Run(() => FolderExplorer.ListDirectory(mountedFolderPath, dirPath, maxEntries));
            }
            if (command == "createFolderEntry") {
                if (String.IsNullOrEmpty(mountedFolderPath)) throw new IOException("请先打开一个文件夹。");
                string parentDir = StringValue(args, "parentPath", mountedFolderPath);
                string entryName = StringValue(args, "name");
                string kind = StringValue(args, "kind", "file");
                string content = args.ContainsKey("content") && args["content"] is string ? (string)args["content"] : null;
                var created = await Task.Run(() => FolderExplorer.CreateEntry(mountedFolderPath, parentDir, entryName, kind, content));
                object openResult = null;
                if (String.Equals(Convert.ToString(created["kind"]), "file", StringComparison.OrdinalIgnoreCase) && (!args.ContainsKey("open") || BooleanValue(args, "open"))) {
                    openResult = application.OpenPaths(this, new[] { Convert.ToString(created["path"]) });
                }
                return new { entry = created, opened = openResult };
            }
            if (command == "renameFolderEntry") {
                if (String.IsNullOrEmpty(mountedFolderPath)) throw new IOException("请先打开一个文件夹。");
                string targetPath = StringValue(args, "path");
                string newName = StringValue(args, "newName");
                var renamed = await Task.Run(() => FolderExplorer.RenameEntry(mountedFolderPath, targetPath, newName));
                string oldFull = Convert.ToString(renamed["oldPath"]);
                string newFull = Convert.ToString(renamed["path"]);
                try { AnnotationStore.Relocate(store.History.DirectoryPath, oldFull, newFull); } catch { }
                var relocated = workspace.RelocatePath(oldFull, newFull);
                Watch();
                return new { entry = renamed, relocated = relocated };
            }
            if (command == "deleteFolderEntry") {
                if (String.IsNullOrEmpty(mountedFolderPath)) throw new IOException("请先打开一个文件夹。");
                string targetPath = StringValue(args, "path");
                string checkedPath = FolderExplorer.EnsureWithinRoot(mountedFolderPath, targetPath, false);
                string[] affectedIds = workspace.FindOpenIdsUnder(checkedPath);
                if (affectedIds.Length > 0) {
                    workspace.Close(affectedIds, true);
                    if (affectedIds.Contains(activeDocumentId)) activeDocumentId = null;
                }
                var deleted = await Task.Run(() => FolderExplorer.DeleteEntry(mountedFolderPath, checkedPath));
                try { AnnotationStore.Delete(store.History.DirectoryPath, checkedPath); } catch { }
                Watch();
                return new { deleted = deleted, closedIds = affectedIds };
            }
            if (command == "revealInExplorer") {
                string imageRef = StringValue(args, "imageRef");
                string targetPath = StringValue(args, "path");
                if (!String.IsNullOrWhiteSpace(imageRef)) {
                    var owner = workspace.Store(documentId);
                    targetPath = owner.ResolveImagePath(imageRef);
                } else if (String.IsNullOrWhiteSpace(targetPath)) {
                    if (!String.IsNullOrEmpty(documentId)) {
                        try { targetPath = workspace.Get(documentId).Path; } catch { }
                    }
                    if (String.IsNullOrWhiteSpace(targetPath)) targetPath = mountedFolderPath;
                } else if (!String.IsNullOrEmpty(mountedFolderPath)) {
                    try { targetPath = FolderExplorer.EnsureWithinRoot(mountedFolderPath, targetPath, true); }
                    catch { targetPath = Path.GetFullPath(targetPath); }
                } else {
                    targetPath = Path.GetFullPath(targetPath);
                }
                if (String.IsNullOrWhiteSpace(targetPath)) throw new IOException("当前草稿尚未保存到本地磁盘。");
                bool captureOnly = Environment.GetEnvironmentVariable("INKLET_TEST_CAPTURE_EXPLORER") == "1";
                if (File.Exists(targetPath)) {
                    if (captureOnly) return new { revealedPath = targetPath, launched = false };
                    Process.Start(new ProcessStartInfo("explorer.exe", "/select,\"" + targetPath + "\"") { UseShellExecute = true });
                    return new { revealedPath = targetPath, launched = true };
                }
                if (Directory.Exists(targetPath)) {
                    if (captureOnly) return new { revealedPath = targetPath, launched = false };
                    Process.Start(new ProcessStartInfo("explorer.exe", "\"" + targetPath + "\"") { UseShellExecute = true });
                    return new { revealedPath = targetPath, launched = true };
                }
                throw new FileNotFoundException("目标路径不存在。", targetPath);
            }
            if (command == "save") {
                workspace.EnsureWritable(documentId);
                working = true;
                try {
                    var owner = workspace.Store(documentId);
                    string path = owner.CurrentPath;
                    if (path == null || BooleanValue(args, "saveAs")) {
                        using (var dialog = new SaveFileDialog { Title = "保存 Markdown", Filter = "Markdown 文档|*.md", FileName = StringValue(args, "name", "未命名.md"), DefaultExt = "md", AddExtension = true, OverwritePrompt = true }) {
                            if (dialog.ShowDialog(this) != DialogResult.OK) return null;
                            path = dialog.FileName;
                        }
                    }
                    var annotations = args.ContainsKey("annotations") ? (Dictionary<string, object>)args["annotations"] : new Dictionary<string, object>();
                    var resources = args.ContainsKey("resources") ? ((IEnumerable)args["resources"]).Cast<object>().Select(Convert.ToString).ToArray() : new string[0];
                    object saved = await Task.Run(() => workspace.Save(documentId, path, StringValue(args, "text"), annotations, resources));
                    Watch();
                    return saved;
                } finally { working = false; }
            }
            if (command == "importImage") { workspace.EnsureWritable(documentId); return workspace.Store(documentId).ImportImage(StringValue(args, "data"), StringValue(args, "mime"), StringValue(args, "folderMode")); }
            if (command == "rebindImage") {
                workspace.EnsureWritable(documentId);
                var targetStore = workspace.Store(documentId);
                string testPath = Environment.GetEnvironmentVariable("INKLET_TEST_REBIND_IMAGE");
                string chosenFile = null;
                if (!String.IsNullOrWhiteSpace(testPath)) {
                    chosenFile = testPath.Trim();
                } else {
                    string initDir = String.IsNullOrEmpty(targetStore.CurrentPath) ? null : Path.GetDirectoryName(targetStore.CurrentPath);
                    using (var dialog = new OpenFileDialog {
                        Title = "重新定位本地图片文件",
                        Filter = "图片文件|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.svg|所有文件|*.*",
                        CheckFileExists = true,
                        Multiselect = false,
                        InitialDirectory = Directory.Exists(initDir) ? initDir : null
                    }) {
                        if (dialog.ShowDialog(this) != DialogResult.OK) return null;
                        chosenFile = dialog.FileName;
                    }
                }
                string relRef = targetStore.FormatReboundImageReference(chosenFile);
                return new { path = relRef, resolvedPath = Path.GetFullPath(chosenFile) };
            }
            if (command == "scanOrphanAssets") {
                var targetStore = workspace.Store(documentId);
                string folderMode = StringValue(args, "folderMode", "inklet");
                var activeRefs = args.ContainsKey("references") && args["references"] is IEnumerable
                    ? ((IEnumerable)args["references"]).Cast<object>().Select(Convert.ToString).ToArray()
                    : new string[0];
                var openDocsMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                if (args.ContainsKey("openSiblingSources") && args["openSiblingSources"] is IDictionary<string, object>) {
                    foreach (var kv in (IDictionary<string, object>)args["openSiblingSources"]) {
                        if (!String.IsNullOrWhiteSpace(kv.Key) && kv.Value != null) openDocsMap[kv.Key] = Convert.ToString(kv.Value);
                    }
                }
                return await Task.Run(() => targetStore.ScanOrphanAssets(folderMode, activeRefs, openDocsMap));
            }
            if (command == "deleteOrphanAssets") {
                workspace.EnsureWritable(documentId);
                var targetStore = workspace.Store(documentId);
                string folderMode = StringValue(args, "folderMode", "inklet");
                var paths = args.ContainsKey("paths") && args["paths"] is IEnumerable
                    ? ((IEnumerable)args["paths"]).Cast<object>().Select(Convert.ToString).ToArray()
                    : new string[0];
                return await Task.Run(() => targetStore.DeleteOrphanAssets(folderMode, paths));
            }
            if (command == "readAsset") return workspace.Store(documentId).ReadImage(StringValue(args, "path"));
            if (command == "openImageWindow") {
                string rawPath = StringValue(args, "path");
                string altText = StringValue(args, "alt", "图片预览");
                var owner = workspace.Store(documentId);
                var theme = NativeWindowTheme.Resolve(application.Settings() as Dictionary<string, object>);
                var loaded = ResolveImageWindowAsset(owner, rawPath, altText);
                if (loaded == null || loaded.RawBytes == null || loaded.RawBytes.Length == 0) throw new IOException("无法读取图片内容。");
                var siblingList = new List<ImageSiblingSpec>();
                int requestedIndex = -1;
                if (args.ContainsKey("index") && args["index"] != null) {
                    try { requestedIndex = Convert.ToInt32(args["index"]); } catch { requestedIndex = -1; }
                }
                if (args.ContainsKey("images") && args["images"] is IEnumerable && !(args["images"] is string)) {
                    foreach (object itemObj in (IEnumerable)args["images"]) {
                        var itemDict = itemObj as IDictionary<string, object>;
                        if (itemDict == null) continue;
                        string sPath = itemDict.ContainsKey("path") && itemDict["path"] != null ? Convert.ToString(itemDict["path"]) : (itemDict.ContainsKey("src") && itemDict["src"] != null ? Convert.ToString(itemDict["src"]) : null);
                        string sAlt = itemDict.ContainsKey("alt") && itemDict["alt"] != null ? Convert.ToString(itemDict["alt"]) : "图片";
                        if (!String.IsNullOrWhiteSpace(sPath)) siblingList.Add(new ImageSiblingSpec { RawPath = sPath, Alt = sAlt });
                    }
                }
                if (siblingList.Count == 0) {
                    siblingList.Add(new ImageSiblingSpec { RawPath = rawPath, Alt = altText });
                    requestedIndex = 0;
                } else if (requestedIndex < 0 || requestedIndex >= siblingList.Count) {
                    requestedIndex = siblingList.FindIndex(s => String.Equals(s.RawPath, rawPath, StringComparison.OrdinalIgnoreCase));
                    if (requestedIndex < 0) {
                        siblingList.Add(new ImageSiblingSpec { RawPath = rawPath, Alt = altText });
                        requestedIndex = siblingList.Count - 1;
                    }
                }
                Func<ImageSiblingSpec, LoadedImageAsset> assetLoader = spec => ResolveImageWindowAsset(owner, spec.RawPath, spec.Alt);
                openImageWindows.RemoveAll(w => w == null || w.IsDisposed);
                if (!String.IsNullOrEmpty(loaded.LocalFilePath)) {
                    var existing = openImageWindows.FirstOrDefault(w => String.Equals(w.LocalFilePath, loaded.LocalFilePath, StringComparison.OrdinalIgnoreCase));
                    if (existing != null) {
                        existing.UpdateSiblingContext(siblingList.ToArray(), requestedIndex, assetLoader);
                        existing.BringViewerToFront();
                        return existing.DescribeState();
                    }
                }
                bool headlessTest = Environment.GetEnvironmentVariable("INKLET_TEST_HEADLESS_IMAGE_WINDOW") == "1";
                var viewer = new InkletImageWindow(application, theme, loaded, siblingList.ToArray(), requestedIndex, assetLoader, headlessTest);
                openImageWindows.Add(viewer);
                viewer.FormClosed += (s, e) => openImageWindows.Remove(viewer);
                viewer.ShowViewer(this);
                return viewer.DescribeState();
            }
            if (command == "stepImageWindow") {
                openImageWindows.RemoveAll(w => w == null || w.IsDisposed);
                string targetId = StringValue(args, "viewerId", null);
                var viewer = !String.IsNullOrEmpty(targetId)
                    ? openImageWindows.FirstOrDefault(w => String.Equals(w.ViewerId, targetId, StringComparison.OrdinalIgnoreCase))
                    : openImageWindows.LastOrDefault();
                if (viewer == null) throw new IOException("当前没有已打开的图片预览窗口。");
                int delta = 1;
                if (args.ContainsKey("delta") && args["delta"] != null) {
                    try { delta = Convert.ToInt32(args["delta"]); } catch { delta = 1; }
                }
                viewer.StepSibling(delta);
                return viewer.DescribeState();
            }
            if (command == "rotateImageWindow") {
                openImageWindows.RemoveAll(w => w == null || w.IsDisposed);
                string targetId = StringValue(args, "viewerId", null);
                var viewer = !String.IsNullOrEmpty(targetId)
                    ? openImageWindows.FirstOrDefault(w => String.Equals(w.ViewerId, targetId, StringComparison.OrdinalIgnoreCase))
                    : openImageWindows.LastOrDefault();
                if (viewer == null) throw new IOException("当前没有已打开的图片预览窗口。");
                viewer.Rotate90Clockwise();
                return viewer.DescribeState();
            }
            if (command == "cycleImageWindowBackdrop") {
                openImageWindows.RemoveAll(w => w == null || w.IsDisposed);
                string targetId = StringValue(args, "viewerId", null);
                var viewer = !String.IsNullOrEmpty(targetId)
                    ? openImageWindows.FirstOrDefault(w => String.Equals(w.ViewerId, targetId, StringComparison.OrdinalIgnoreCase))
                    : openImageWindows.LastOrDefault();
                if (viewer == null) throw new IOException("当前没有已打开的图片预览窗口。");
                viewer.CycleBackdropMode();
                return viewer.DescribeState();
            }
            if (command == "getOpenImageWindows") {
                openImageWindows.RemoveAll(w => w == null || w.IsDisposed);
                return openImageWindows.Select(w => w.DescribeState()).ToArray();
            }
            if (command == "closeOpenImageWindows") {
                var snapshot = openImageWindows.Where(w => w != null && !w.IsDisposed).ToArray();
                openImageWindows.Clear();
                foreach (var w in snapshot) {
                    try { w.Close(); w.Dispose(); } catch { }
                }
                return new { closedCount = snapshot.Length };
            }
            if (command == "readExternal") return await Task.Run(() => workspace.Store(documentId).ReadExternal(StringValue(args, "path")));
            if (command == "acceptExternal") {
                workspace.EnsureWritable(documentId);
                bool accepted = workspace.Store(documentId).AcceptExternal(StringValue(args, "path"), StringValue(args, "stamp"));
                if (accepted) workspace.MarkDirty(documentId, false);
                return accepted;
            }
            if (command == "export") return await ExportService.Export(this, browser, workspace.Store(documentId), args);
            if (command == "saveSnippet") {
                var targetStore = workspace.Store(documentId);
                string content = StringValue(args, "text", "");
                string suggestedName = StringValue(args, "filename", "snippet.txt");
                string chosenPath = StringValue(args, "targetPath", null);
                if (String.IsNullOrWhiteSpace(chosenPath)) {
                    string envTestPath = Environment.GetEnvironmentVariable("INKLET_TEST_SNIPPET_EXPORT_PATH");
                    if (!String.IsNullOrWhiteSpace(envTestPath)) chosenPath = envTestPath;
                }
                if (String.IsNullOrWhiteSpace(chosenPath)) {
                    string safeFileName = Path.GetFileName(suggestedName ?? "snippet.txt");
                    foreach (char invalid in Path.GetInvalidFileNameChars()) safeFileName = safeFileName.Replace(invalid, '_');
                    if (String.IsNullOrWhiteSpace(safeFileName)) safeFileName = "snippet.txt";
                    string ext = Path.GetExtension(safeFileName);
                    string filter = String.IsNullOrEmpty(ext)
                        ? "所有文件 (*.*)|*.*"
                        : String.Format("代码文件 (*{0})|*{0}|所有文件 (*.*)|*.*", ext);
                    string initDir = String.IsNullOrEmpty(targetStore.CurrentPath) ? null : Path.GetDirectoryName(targetStore.CurrentPath);
                    using (var dialog = new SaveFileDialog {
                        Title = "导出代码片段为独立文件",
                        FileName = safeFileName,
                        Filter = filter,
                        DefaultExt = String.IsNullOrEmpty(ext) ? "" : ext.TrimStart('.'),
                        AddExtension = !String.IsNullOrEmpty(ext),
                        InitialDirectory = !String.IsNullOrEmpty(initDir) && Directory.Exists(initDir) ? initDir : null
                    }) {
                        if (dialog.ShowDialog(this) != DialogResult.OK) return null;
                        chosenPath = dialog.FileName;
                    }
                }
                string fullOut = Path.GetFullPath(chosenPath);
                string parentDir = Path.GetDirectoryName(fullOut);
                if (!String.IsNullOrEmpty(parentDir)) Directory.CreateDirectory(parentDir);
                byte[] utf8Bytes = new UTF8Encoding(false).GetBytes(content ?? "");
                await Task.Run(() => FileStore.AtomicWrite(fullOut, utf8Bytes));
                return new { path = fullOut, name = Path.GetFileName(fullOut), bytes = utf8Bytes.Length };
            }
            if (command == "checkUpdate") {
                bool manual = BooleanValue(args, "manual");
                string customUrl = StringValue(args, "manifestUrl", null);
                UpdateManifestInfo found = await Task.Run(() => AutoUpdater.CheckForUpdate(AutoUpdater.CurrentAppVersion, customUrl, manual ? 5500 : 4500));
                if (found != null) application.PendingUpdate = found;
                return new {
                    hasUpdate = found != null,
                    currentVersion = AutoUpdater.CurrentAppVersion,
                    releasePageUrl = AutoUpdater.ProductAnchorUrl,
                    manifest = found != null ? (object)found.ToDictionary(AutoUpdater.CurrentAppVersion) : null
                };
            }
            if (command == "applyUpdate") {
                string customUrl = StringValue(args, "manifestUrl", null);
                bool skipRelaunch = BooleanValue(args, "skipRelaunch");
                UpdateManifestInfo targetManifest = application.PendingUpdate;
                if (targetManifest == null || !String.IsNullOrEmpty(customUrl)) {
                    targetManifest = await Task.Run(() => AutoUpdater.CheckForUpdate(AutoUpdater.CurrentAppVersion, customUrl, 5500));
                }
                if (targetManifest == null) {
                    return new {
                        ok = false,
                        error = "未获取到有效的新版更新清单，请点击前往官方发布页手动下载。",
                        releasePageUrl = AutoUpdater.ProductAnchorUrl
                    };
                }
                string updateError = "";
                string exePath = Application.ExecutablePath;
                bool ok = await Task.Run(() => AutoUpdater.DownloadVerifyAndApplyUpdate(
                    targetManifest,
                    exePath,
                    false,
                    (stageText, pct) => {
                        if (!IsDisposed && IsHandleCreated) {
                            try {
                                BeginInvoke(new Action(() => {
                                    if (!IsDisposed) Notify("updateProgress", new { stage = stageText, percent = pct });
                                }));
                            } catch { }
                        }
                    },
                    () => {
                        if (!IsDisposed && IsHandleCreated) {
                            try { Invoke(new Action(application.ReleaseAllResourcesForUpdate)); }
                            catch { application.ReleaseAllResourcesForUpdate(); }
                        } else {
                            application.ReleaseAllResourcesForUpdate();
                        }
                    },
                    out updateError));

                if (!ok) {
                    return new {
                        ok = false,
                        error = updateError,
                        releasePageUrl = String.IsNullOrEmpty(targetManifest.WebUrl) ? AutoUpdater.ProductAnchorUrl : targetManifest.WebUrl
                    };
                }
                if (!skipRelaunch) {
                    application.RelaunchAfterSelfUpdate();
                }
                return new {
                    ok = true,
                    updatedVersion = targetManifest.LatestVersion,
                    relaunching = !skipRelaunch
                };
            }
            if (command == "external") {
                Uri uri;
                if (!Uri.TryCreate(StringValue(args, "url"), UriKind.Absolute, out uri) || (uri.Scheme != "https" && uri.Scheme != "http")) throw new IOException("不支持的链接。");
                Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
                return true;
            }
            throw new IOException("未知的本地操作。");
        }

        private void QueueExternalChange(int generation, string documentId) {
            if (IsDisposed || !IsHandleCreated) return;
            try {
                BeginInvoke(new Action(() => {
                    if (IsDisposed || generation != watchGeneration) return;
                    externalChanges.Add(documentId);
                    externalTimer.Stop(); externalTimer.Start();
                }));
            } catch (InvalidOperationException) { }
        }

        private void QueueFolderTreeChange(int generation) {
            if (IsDisposed || !IsHandleCreated) return;
            try {
                BeginInvoke(new Action(() => {
                    if (IsDisposed || generation != watchGeneration) return;
                    folderWatchTimer.Stop();
                    folderWatchTimer.Start();
                }));
            } catch (InvalidOperationException) { }
        }

        private void Watch() {
            int generation = ++watchGeneration;
            externalTimer.Stop();
            folderWatchTimer.Stop();
            foreach (var watcher in watchers) watcher.Dispose();
            watchers.Clear();
            if (folderWatcher != null) {
                try { folderWatcher.Dispose(); } catch { }
                folderWatcher = null;
            }
            foreach (var group in workspace.Documents.Where(item => item.Path != null).GroupBy(item => Path.GetDirectoryName(item.Path), StringComparer.OrdinalIgnoreCase)) {
                if (!Directory.Exists(group.Key)) continue;
                var entries = group.ToArray();
                var watcher = new FileSystemWatcher(group.Key) { NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.FileName };
                FileSystemEventHandler changed = (sender, args) => {
                    foreach (var item in entries.Where(item => String.Equals(item.Path, args.FullPath, StringComparison.OrdinalIgnoreCase))) QueueExternalChange(generation, item.Id);
                };
                watcher.Changed += changed; watcher.Deleted += changed; watcher.Created += changed;
                watcher.Renamed += (sender, args) => {
                    foreach (var item in entries.Where(item => String.Equals(item.Path, args.FullPath, StringComparison.OrdinalIgnoreCase) || String.Equals(item.Path, args.OldFullPath, StringComparison.OrdinalIgnoreCase))) QueueExternalChange(generation, item.Id);
                };
                watcher.Error += (sender, args) => { foreach (var item in entries) QueueExternalChange(generation, item.Id); };
                watcher.EnableRaisingEvents = true;
                watchers.Add(watcher);
            }
            if (!String.IsNullOrEmpty(mountedFolderPath) && Directory.Exists(mountedFolderPath)) {
                try {
                    folderWatcher = new FileSystemWatcher(mountedFolderPath) {
                        IncludeSubdirectories = true,
                        NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName
                    };
                    FileSystemEventHandler folderHandler = (sender, args) => {
                        string name = args.Name ?? "";
                        if (name.EndsWith(".inklet.json", StringComparison.OrdinalIgnoreCase) || name.EndsWith(".tmp", StringComparison.OrdinalIgnoreCase)) return;
                        QueueFolderTreeChange(generation);
                    };
                    folderWatcher.Created += folderHandler;
                    folderWatcher.Deleted += folderHandler;
                    folderWatcher.Renamed += (sender, args) => QueueFolderTreeChange(generation);
                    folderWatcher.EnableRaisingEvents = true;
                } catch {
                    if (folderWatcher != null) { try { folderWatcher.Dispose(); } catch { } folderWatcher = null; }
                }
            }
        }
        private void OnClosing(object sender, FormClosingEventArgs args) {
            if (draggingDocument) { args.Cancel = true; return; }
            if (application.CancelTransfers(this, "窗口关闭操作取消了文档移交，原文档已保留。")) { args.Cancel = !allowClose; return; }
            if (allowClose || pageFailed || !frontendReady) return;
            args.Cancel = true;
            if (closeRequested) return;
            closeRequested = true;
            Notify("closeWorkspace");
        }
        private LoadedImageAsset ResolveImageWindowAsset(FileStore owner, string rawPath, string altText) {
            byte[] imageBytes = null;
            string mimeType = "image/png";
            string localFilePath = null;
            if (rawPath != null && rawPath.StartsWith("data:image/", StringComparison.OrdinalIgnoreCase)) {
                int commaIdx = rawPath.IndexOf(',');
                if (commaIdx > 0) {
                    string header = rawPath.Substring(5, commaIdx - 5);
                    int semi = header.IndexOf(';');
                    mimeType = semi > 0 ? header.Substring(0, semi) : header;
                    string payload = rawPath.Substring(commaIdx + 1);
                    if (header.IndexOf("base64", StringComparison.OrdinalIgnoreCase) >= 0) {
                        imageBytes = Convert.FromBase64String(payload);
                    } else {
                        imageBytes = Encoding.UTF8.GetBytes(Uri.UnescapeDataString(payload));
                    }
                }
            } else {
                localFilePath = owner.ResolveImagePath(rawPath);
                if (!File.Exists(localFilePath)) throw new FileNotFoundException("图片文件不存在。", localFilePath);
                var readObj = owner.ReadImage(rawPath);
                var dict = messageJson.Deserialize<Dictionary<string, object>>(messageJson.Serialize(readObj));
                mimeType = Convert.ToString(dict["mime"]);
                imageBytes = Convert.FromBase64String(Convert.ToString(dict["data"]));
            }
            return new LoadedImageAsset {
                RawPath = rawPath ?? "",
                Alt = String.IsNullOrWhiteSpace(altText) ? "图片预览" : altText.Trim(),
                LocalFilePath = localFilePath,
                MimeType = String.IsNullOrWhiteSpace(mimeType) ? "image/png" : mimeType.ToLowerInvariant(),
                RawBytes = imageBytes
            };
        }

        protected override void Dispose(bool disposing) {
            if (disposing) {
                if (registeredWindow != IntPtr.Zero) ShellIntegration.RemoveProp(registeredWindow, windowIdentity);
                if (registeredWindow != IntPtr.Zero) ShellIntegration.RemoveProp(registeredWindow, "InkletWindow-" + WindowId);
                foreach (var imgWin in openImageWindows.ToArray()) {
                    if (imgWin != null && !imgWin.IsDisposed) {
                        try { imgWin.Close(); imgWin.Dispose(); } catch { }
                    }
                }
                openImageWindows.Clear();
                foreach (var watcher in watchers) watcher.Dispose();
                if (folderWatcher != null) { try { folderWatcher.Dispose(); } catch { } folderWatcher = null; }
                externalTimer.Dispose();
                folderWatchTimer.Dispose();
                browser.Dispose();
                if (resources != null) resources.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    public sealed class InkletNativeDialog : Form {
        [DllImport("user32.dll")] private static extern bool ReleaseCapture();
        [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);
        [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        private readonly string dialogTitle;
        private readonly string badgeText;
        private readonly string mainMessage;
        private readonly string subMessage;
        private readonly Icon appIcon;
        private Rectangle closeRect;
        private bool closeHovered;

        private InkletNativeDialog(string title, string badge, string message, string detail, string primaryText, string secondaryText, Action onSecondary) {
            dialogTitle = title ?? "Inklet 墨点";
            badgeText = badge ?? "安全提示";
            mainMessage = message ?? "";
            subMessage = detail ?? "";
            Text = dialogTitle;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ShowInTaskbar = true;
            TopMost = true;
            DoubleBuffered = true;
            BackColor = Color.FromArgb(247, 251, 248);
            Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular);
            ClientSize = new Size(476, String.IsNullOrEmpty(subMessage) ? 236 : 278);

            try {
                Icon extracted = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (extracted != null) {
                    Icon = extracted;
                    appIcon = new Icon(extracted, new Size(24, 24));
                }
            } catch { }

            int footerTop = ClientSize.Height - 58;
            var primaryBtn = CreateStyledButton(primaryText ?? "确定", true);
            primaryBtn.Location = new Point(ClientSize.Width - 22 - primaryBtn.Width, footerTop + 12);
            primaryBtn.Click += (s, e) => { DialogResult = DialogResult.OK; Close(); };
            Controls.Add(primaryBtn);
            AcceptButton = primaryBtn;

            if (!String.IsNullOrEmpty(secondaryText)) {
                var secondaryBtn = CreateStyledButton(secondaryText, false);
                secondaryBtn.Location = new Point(primaryBtn.Left - 10 - secondaryBtn.Width, footerTop + 12);
                secondaryBtn.Click += (s, e) => {
                    try { if (onSecondary != null) onSecondary(); } catch { }
                    DialogResult = DialogResult.Cancel;
                    Close();
                };
                Controls.Add(secondaryBtn);
                CancelButton = secondaryBtn;
            }

            closeRect = new Rectangle(ClientSize.Width - 42, 13, 28, 28);
            KeyPreview = true;
            KeyDown += (s, e) => {
                if (e.KeyCode == Keys.Escape) { DialogResult = DialogResult.Cancel; Close(); }
            };
        }

        protected override CreateParams CreateParams {
            get {
                CreateParams cp = base.CreateParams;
                cp.ClassStyle |= 0x00020000; // CS_DROPSHADOW
                return cp;
            }
        }

        protected override void OnHandleCreated(EventArgs e) {
            base.OnHandleCreated(e);
            try { ShellIntegration.SetProp(Handle, "InkletNativeDialog", new IntPtr(1)); } catch { }
            try {
                int preference = 2; // DWMWCP_ROUND
                DwmSetWindowAttribute(Handle, 33, ref preference, sizeof(int));
            } catch { }
            UpdateRoundedRegion();
        }

        protected override void OnResize(EventArgs e) {
            base.OnResize(e);
            UpdateRoundedRegion();
        }

        private void UpdateRoundedRegion() {
            if (ClientSize.Width <= 0 || ClientSize.Height <= 0) return;
            using (GraphicsPath path = CreateRoundRect(new Rectangle(0, 0, ClientSize.Width, ClientSize.Height), 14)) {
                Region = new Region(path);
            }
        }

        private static Button CreateStyledButton(string label, bool primary) {
            var btn = new Button {
                Text = label,
                AutoSize = false,
                Size = new Size(Math.Max(92, TextRenderer.MeasureText(label, new Font("Microsoft YaHei UI", 9.25f, primary ? FontStyle.Bold : FontStyle.Regular)).Width + 28), 34),
                FlatStyle = FlatStyle.Flat,
                Cursor = Cursors.Hand,
                Font = new Font("Microsoft YaHei UI", 9.25f, primary ? FontStyle.Bold : FontStyle.Regular),
                BackColor = primary ? Color.FromArgb(46, 112, 89) : Color.FromArgb(255, 255, 255),
                ForeColor = primary ? Color.White : Color.FromArgb(58, 86, 70),
                UseVisualStyleBackColor = false
            };
            btn.FlatAppearance.BorderSize = 1;
            btn.FlatAppearance.BorderColor = primary ? Color.FromArgb(36, 92, 73) : Color.FromArgb(196, 214, 203);
            btn.FlatAppearance.MouseOverBackColor = primary ? Color.FromArgb(56, 128, 102) : Color.FromArgb(238, 245, 241);
            btn.FlatAppearance.MouseDownBackColor = primary ? Color.FromArgb(38, 96, 76) : Color.FromArgb(228, 238, 232);
            return btn;
        }

        protected override void OnMouseMove(MouseEventArgs e) {
            base.OnMouseMove(e);
            bool overClose = closeRect.Contains(e.Location);
            if (overClose != closeHovered) {
                closeHovered = overClose;
                Cursor = overClose ? Cursors.Hand : Cursors.Default;
                Invalidate(closeRect);
            }
        }

        protected override void OnMouseLeave(EventArgs e) {
            base.OnMouseLeave(e);
            if (closeHovered) {
                closeHovered = false;
                Cursor = Cursors.Default;
                Invalidate(closeRect);
            }
        }

        protected override void OnMouseDown(MouseEventArgs e) {
            base.OnMouseDown(e);
            if (e.Button == MouseButtons.Left) {
                if (closeRect.Contains(e.Location)) {
                    DialogResult = DialogResult.Cancel;
                    Close();
                    return;
                }
                if (e.Y <= 54) {
                    ReleaseCapture();
                    SendMessage(Handle, 0x00A1, 0x0002, 0);
                }
            }
        }

        protected override void OnPaint(PaintEventArgs e) {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;

            int w = ClientSize.Width;
            int h = ClientSize.Height;
            int headerH = 54;
            int footerTop = h - 58;

            using (var headerBrush = new LinearGradientBrush(new Rectangle(0, 0, w, headerH), Color.FromArgb(241, 248, 244), Color.FromArgb(232, 243, 237), 90f)) {
                g.FillRectangle(headerBrush, 0, 0, w, headerH);
            }
            using (var footerBrush = new SolidBrush(Color.FromArgb(240, 247, 243))) {
                g.FillRectangle(footerBrush, 0, footerTop, w, h - footerTop);
            }
            using (var linePen = new Pen(Color.FromArgb(212, 226, 217), 1f)) {
                g.DrawLine(linePen, 0, headerH, w, headerH);
                g.DrawLine(linePen, 0, footerTop, w, footerTop);
            }

            int leftX = 22;
            if (appIcon != null) {
                g.DrawIcon(appIcon, new Rectangle(leftX, 15, 24, 24));
                leftX += 32;
            } else {
                using (var dotBrush = new SolidBrush(Color.FromArgb(46, 112, 89))) {
                    g.FillEllipse(dotBrush, leftX, 19, 16, 16);
                }
                leftX += 24;
            }

            using (var titleFont = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Bold)) {
                Size titleSize = TextRenderer.MeasureText(g, dialogTitle, titleFont, new Size(320, 28), TextFormatFlags.NoPadding);
                TextRenderer.DrawText(g, dialogTitle, titleFont, new Point(leftX, 17), Color.FromArgb(38, 78, 58), TextFormatFlags.NoPadding);
                leftX += titleSize.Width + 10;
            }

            if (!String.IsNullOrEmpty(badgeText)) {
                using (var badgeFont = new Font("Microsoft YaHei UI", 8.25f, FontStyle.Bold)) {
                    Size badgeSize = TextRenderer.MeasureText(g, badgeText, badgeFont, new Size(120, 20), TextFormatFlags.NoPadding);
                    Rectangle pillRect = new Rectangle(leftX, 17, badgeSize.Width + 14, 20);
                    using (GraphicsPath pillPath = CreateRoundRect(pillRect, 10))
                    using (var pillFill = new SolidBrush(Color.FromArgb(220, 237, 228)))
                    using (var pillBorder = new Pen(Color.FromArgb(174, 207, 190), 1f)) {
                        g.FillPath(pillFill, pillPath);
                        g.DrawPath(pillBorder, pillPath);
                    }
                    TextRenderer.DrawText(g, badgeText, badgeFont, new Rectangle(pillRect.X, pillRect.Y + 1, pillRect.Width, pillRect.Height), Color.FromArgb(44, 108, 84), TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
                }
            }

            if (closeHovered) {
                using (GraphicsPath closeBg = CreateRoundRect(closeRect, 6))
                using (var hoverBrush = new SolidBrush(Color.FromArgb(220, 233, 225))) {
                    g.FillPath(hoverBrush, closeBg);
                }
            }
            using (var closePen = new Pen(Color.FromArgb(92, 118, 103), 1.6f)) {
                int cx = closeRect.X + closeRect.Width / 2;
                int cy = closeRect.Y + closeRect.Height / 2;
                g.DrawLine(closePen, cx - 5, cy - 5, cx + 5, cy + 5);
                g.DrawLine(closePen, cx + 5, cy - 5, cx - 5, cy + 5);
            }

            Rectangle bodyRect = new Rectangle(24, headerH + 18, w - 48, 66);
            using (var bodyFont = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular)) {
                TextRenderer.DrawText(g, mainMessage, bodyFont, bodyRect, Color.FromArgb(48, 71, 55), TextFormatFlags.WordBreak | TextFormatFlags.Top | TextFormatFlags.Left);
            }

            if (!String.IsNullOrEmpty(subMessage)) {
                Rectangle cardRect = new Rectangle(22, headerH + 88, w - 44, footerTop - (headerH + 88) - 16);
                using (GraphicsPath cardPath = CreateRoundRect(cardRect, 9))
                using (var cardFill = new SolidBrush(Color.FromArgb(236, 244, 239)))
                using (var cardBorder = new Pen(Color.FromArgb(204, 222, 211), 1f)) {
                    g.FillPath(cardFill, cardPath);
                    g.DrawPath(cardBorder, cardPath);
                }
                Rectangle subTextRect = new Rectangle(cardRect.X + 14, cardRect.Y + 10, cardRect.Width - 28, cardRect.Height - 20);
                using (var subFont = new Font("Microsoft YaHei UI", 9f, FontStyle.Regular)) {
                    TextRenderer.DrawText(g, subMessage, subFont, subTextRect, Color.FromArgb(62, 96, 77), TextFormatFlags.WordBreak | TextFormatFlags.VerticalCenter | TextFormatFlags.Left);
                }
            }

            using (GraphicsPath borderPath = CreateRoundRect(new Rectangle(0, 0, w - 1, h - 1), 14))
            using (var borderPen = new Pen(Color.FromArgb(174, 198, 184), 1.2f)) {
                g.DrawPath(borderPen, borderPath);
            }
        }

        private static GraphicsPath CreateRoundRect(Rectangle rect, int radius) {
            int d = radius * 2;
            GraphicsPath path = new GraphicsPath();
            path.AddArc(rect.X, rect.Y, d, d, 180, 90);
            path.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
            path.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        public static DialogResult Show(IWin32Window owner, string title, string badge, string message, string detail, string primaryText, string secondaryText, Action onSecondary) {
            try {
                Application.EnableVisualStyles();
            } catch { }
            using (var dlg = new InkletNativeDialog(title, badge, message, detail, primaryText, secondaryText, onSecondary)) {
                if (owner != null) {
                    dlg.StartPosition = FormStartPosition.CenterParent;
                    return dlg.ShowDialog(owner);
                }
                return dlg.ShowDialog();
            }
        }
    }

    public sealed class ImageSiblingSpec {
        public string RawPath { get; set; }
        public string Alt { get; set; }
    }

    public sealed class LoadedImageAsset {
        public string RawPath { get; set; }
        public string Alt { get; set; }
        public string LocalFilePath { get; set; }
        public string MimeType { get; set; }
        public byte[] RawBytes { get; set; }
    }

    public sealed class InkletImageWindow : Form {
        [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        private sealed class RasterCanvasPanel : Panel {
            public RasterCanvasPanel() {
                DoubleBuffered = true;
                SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            }
        }

        public readonly string ViewerId = Guid.NewGuid().ToString("N");
        public string LocalFilePath { get; private set; }
        public string RawImagePath { get; private set; }
        public string MimeType { get; private set; }
        public string AltTitle { get; private set; }
        public int CurrentIndex { get; private set; }
        public int RotationDegrees { get; private set; }
        public string BackdropMode { get; private set; }

        private readonly InkletApplication application;
        private byte[] rawBytes;
        private readonly bool headlessTestMode;
        private bool useWebVector;
        private NativeWindowTheme currentTheme;
        private ImageSiblingSpec[] siblingImages;
        private Func<ImageSiblingSpec, LoadedImageAsset> siblingLoader;

        private Image rasterImage;
        private int naturalWidth;
        private int naturalHeight;
        private double zoomFactor = 1.0;
        private bool fitToWindow = true;
        private Point panOffset = Point.Empty;
        private bool panning;
        private Point panMouseStart;
        private Point panOffsetStart;

        private readonly Panel topBar = new Panel { Height = 44, Dock = DockStyle.Top };
        private readonly FlowLayoutPanel controlsFlow = new FlowLayoutPanel { Dock = DockStyle.Right, AutoSize = true, WrapContents = false, FlowDirection = FlowDirection.LeftToRight, Padding = new Padding(4, 7, 10, 5) };
        private readonly Label infoLabel = new Label { Dock = DockStyle.Fill, AutoEllipsis = true, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(14, 0, 8, 0) };
        private readonly RasterCanvasPanel canvas = new RasterCanvasPanel { Dock = DockStyle.Fill };
        private WebView2 svgBrowser;
        private TextBox svgSourceBox;
        private bool showingSvgSource;

        private Button prevBtn;
        private Button counterBtn;
        private Button nextBtn;
        private Button rotateBtn;
        private Button backdropBtn;
        private Button zoomOutBtn;
        private Button zoomBadgeBtn;
        private Button zoomInBtn;
        private Button fitBtn;
        private Button actualBtn;
        private Button sourceBtn;
        private Button copyBtn;
        private Button revealBtn;

        public InkletImageWindow(InkletApplication app, NativeWindowTheme theme, string altText, string localFilePath, string mimeType, byte[] bytes, bool headlessTest)
            : this(app, theme, new LoadedImageAsset {
                RawPath = localFilePath ?? "",
                Alt = String.IsNullOrWhiteSpace(altText) ? "图片预览" : altText.Trim(),
                LocalFilePath = localFilePath,
                MimeType = String.IsNullOrWhiteSpace(mimeType) ? "image/png" : mimeType.ToLowerInvariant(),
                RawBytes = bytes
            }, new[] { new ImageSiblingSpec { RawPath = localFilePath ?? "", Alt = altText ?? "图片预览" } }, 0, null, headlessTest) { }

        public InkletImageWindow(InkletApplication app, NativeWindowTheme theme, LoadedImageAsset initialAsset, ImageSiblingSpec[] siblings, int initialIndex, Func<ImageSiblingSpec, LoadedImageAsset> loader, bool headlessTest) {
            application = app;
            currentTheme = theme;
            headlessTestMode = headlessTest;
            BackdropMode = "theme";
            siblingImages = (siblings != null && siblings.Length > 0) ? siblings : new[] { new ImageSiblingSpec { RawPath = initialAsset.RawPath, Alt = initialAsset.Alt } };
            CurrentIndex = Math.Max(0, Math.Min(siblingImages.Length - 1, initialIndex));
            siblingLoader = loader;

            KeyPreview = true;
            ShowInTaskbar = !headlessTest;
            StartPosition = headlessTest ? FormStartPosition.Manual : FormStartPosition.CenterParent;
            if (headlessTest) {
                ShowWithoutActivationFlag = true;
                Location = new Point(-32000, -32000);
            }

            string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Inklet.ico");
            if (File.Exists(iconPath)) {
                try { Icon = new Icon(iconPath); } catch { }
            }

            svgSourceBox = new TextBox {
                Multiline = true,
                ReadOnly = true,
                ScrollBars = ScrollBars.Both,
                WordWrap = false,
                Dock = DockStyle.Fill,
                Visible = false,
                Font = new Font("Consolas", 9.5f, FontStyle.Regular),
                BorderStyle = BorderStyle.None
            };
            Controls.Add(svgSourceBox);

            canvas.Paint += OnCanvasPaint;
            canvas.MouseWheel += OnCanvasMouseWheel;
            canvas.MouseDown += OnCanvasMouseDown;
            canvas.MouseMove += OnCanvasMouseMove;
            canvas.MouseUp += OnCanvasMouseUp;
            canvas.Resize += (s, e) => { if (fitToWindow) RecalculateFitZoom(); canvas.Invalidate(); };
            Controls.Add(canvas);

            BuildToolbar();
            Controls.Add(topBar);

            ApplyLoadedAsset(initialAsset, true);
            ApplyTheme(currentTheme);
        }

        public void UpdateSiblingContext(ImageSiblingSpec[] siblings, int index, Func<ImageSiblingSpec, LoadedImageAsset> loader) {
            if (siblings != null && siblings.Length > 0) {
                siblingImages = siblings;
                CurrentIndex = Math.Max(0, Math.Min(siblingImages.Length - 1, index));
            }
            if (loader != null) siblingLoader = loader;
            SyncSiblingControls();
            UpdateToolbarLabels();
        }

        private void ApplyLoadedAsset(LoadedImageAsset asset, bool resizeInitialWindow) {
            if (rasterImage != null) {
                try { rasterImage.Dispose(); } catch { }
                rasterImage = null;
            }
            RotationDegrees = 0;
            showingSvgSource = false;
            fitToWindow = true;
            panOffset = Point.Empty;

            RawImagePath = asset.RawPath ?? "";
            AltTitle = String.IsNullOrWhiteSpace(asset.Alt) ? "图片预览" : asset.Alt.Trim();
            LocalFilePath = asset.LocalFilePath;
            MimeType = String.IsNullOrWhiteSpace(asset.MimeType) ? "image/png" : asset.MimeType.ToLowerInvariant();
            rawBytes = asset.RawBytes ?? new byte[0];

            string fileLabel = !String.IsNullOrEmpty(LocalFilePath) ? Path.GetFileName(LocalFilePath) : AltTitle;
            string indexBadge = (siblingImages != null && siblingImages.Length > 1) ? String.Format(" [{0}/{1}]", CurrentIndex + 1, siblingImages.Length) : "";
            Text = fileLabel + indexBadge + " — Inklet 图片独立预览";

            bool isSvg = MimeType.Contains("svg") || (!String.IsNullOrEmpty(LocalFilePath) && LocalFilePath.EndsWith(".svg", StringComparison.OrdinalIgnoreCase));
            bool isWebp = MimeType.Contains("webp") || (!String.IsNullOrEmpty(LocalFilePath) && LocalFilePath.EndsWith(".webp", StringComparison.OrdinalIgnoreCase));
            naturalWidth = 0;
            naturalHeight = 0;
            if (!isSvg && !isWebp && rawBytes.Length > 0) {
                try {
                    rasterImage = Image.FromStream(new MemoryStream(rawBytes, false));
                    naturalWidth = rasterImage.Width;
                    naturalHeight = rasterImage.Height;
                } catch {
                    rasterImage = null;
                }
            }
            useWebVector = rasterImage == null;

            if (resizeInitialWindow) {
                var working = Screen.PrimaryScreen.WorkingArea;
                int targetW = naturalWidth > 0 ? Math.Min(Math.Max(naturalWidth + 96, 680), Math.Max(720, working.Width - 160)) : Math.Min(980, working.Width - 160);
                int targetH = naturalHeight > 0 ? Math.Min(Math.Max(naturalHeight + 132, 480), Math.Max(520, working.Height - 140)) : Math.Min(700, working.Height - 140);
                ClientSize = new Size(targetW, targetH);
                MinimumSize = new Size(560, 360);
            }

            if (svgSourceBox != null) {
                svgSourceBox.Visible = false;
                svgSourceBox.Text = isSvg ? SafeDecodeUtf8(rawBytes) : "";
            }
            if (sourceBtn != null) {
                sourceBtn.Visible = isSvg;
                sourceBtn.Text = "源码";
            }
            if (revealBtn != null) {
                revealBtn.Visible = !String.IsNullOrEmpty(LocalFilePath) && File.Exists(LocalFilePath);
            }

            if (useWebVector && !headlessTestMode && application != null) {
                canvas.Visible = false;
                if (svgBrowser == null) {
                    svgBrowser = new WebView2 { Dock = DockStyle.Fill };
                    Controls.Add(svgBrowser);
                    svgBrowser.BringToFront();
                    topBar.SendToBack();
                }
                svgBrowser.Visible = true;
                if (IsHandleCreated) {
                    var _ = InitializeVectorWebViewAsync();
                } else {
                    Shown += async (s, e) => await InitializeVectorWebViewAsync();
                }
            } else {
                if (svgBrowser != null) svgBrowser.Visible = false;
                canvas.Visible = true;
            }

            SyncSiblingControls();
            RecalculateFitZoom();
            UpdateToolbarLabels();
            canvas.Invalidate();
        }

        private static string SafeDecodeUtf8(byte[] bytes) {
            if (bytes == null || bytes.Length == 0) return "";
            try { return Encoding.UTF8.GetString(bytes); } catch { return ""; }
        }

        private void SyncSiblingControls() {
            bool multi = siblingImages != null && siblingImages.Length > 1;
            if (prevBtn != null) { prevBtn.Visible = multi; prevBtn.Enabled = multi; }
            if (nextBtn != null) { nextBtn.Visible = multi; nextBtn.Enabled = multi; }
            if (counterBtn != null) {
                counterBtn.Visible = multi;
                counterBtn.Text = multi ? String.Format("{0} / {1}", CurrentIndex + 1, siblingImages.Length) : "1 / 1";
            }
        }

        public bool StepSibling(int delta) {
            if (siblingImages == null || siblingImages.Length <= 1 || siblingLoader == null) return false;
            int count = siblingImages.Length;
            int nextIdx = ((CurrentIndex + delta) % count + count) % count;
            var spec = siblingImages[nextIdx];
            var nextAsset = siblingLoader(spec);
            if (nextAsset == null || nextAsset.RawBytes == null || nextAsset.RawBytes.Length == 0) return false;
            CurrentIndex = nextIdx;
            ApplyLoadedAsset(nextAsset, false);
            return true;
        }

        public void Rotate90Clockwise() {
            RotationDegrees = (RotationDegrees + 90) % 360;
            if (rasterImage != null) {
                try {
                    rasterImage.RotateFlip(RotateFlipType.Rotate90FlipNone);
                    naturalWidth = rasterImage.Width;
                    naturalHeight = rasterImage.Height;
                } catch { }
            }
            if (fitToWindow) RecalculateFitZoom();
            ApplyWebZoomIfNeeded();
            UpdateToolbarLabels();
            canvas.Invalidate();
        }

        private static readonly string[] BackdropModes = new[] { "theme", "checker", "dark", "light" };

        private static string BackdropLabelFor(string mode) {
            if (mode == "checker") return "背景: 棋盘";
            if (mode == "dark") return "背景: 深黑";
            if (mode == "light") return "背景: 纯白";
            return "背景: 主题";
        }

        private string CssBackdropForWeb() {
            if (BackdropMode == "checker") {
                return "repeating-conic-gradient(#d8dedc 0% 25%, #f4f7f6 0% 50%) 50% / 20px 20px";
            }
            if (BackdropMode == "dark") return "#14181a";
            if (BackdropMode == "light") return "#ffffff";
            return String.Format("#{0:X2}{1:X2}{2:X2}", currentTheme.PaperColor.R, currentTheme.PaperColor.G, currentTheme.PaperColor.B);
        }

        public void CycleBackdropMode() {
            int idx = Array.IndexOf(BackdropModes, BackdropMode);
            BackdropMode = BackdropModes[(idx + 1) % BackdropModes.Length];
            if (backdropBtn != null) backdropBtn.Text = BackdropLabelFor(BackdropMode);
            ApplyWebBackdropIfNeeded();
            UpdateToolbarLabels();
            canvas.Invalidate();
        }

        private void ApplyWebBackdropIfNeeded() {
            if (svgBrowser == null || svgBrowser.CoreWebView2 == null) return;
            try {
                string cssBg = CssBackdropForWeb().Replace("'", "\\'");
                svgBrowser.CoreWebView2.ExecuteScriptAsync("document.documentElement.style.background='" + cssBg + "';document.body.style.background='" + cssBg + "';");
            } catch { }
        }

        private bool ShowWithoutActivationFlag;
        protected override bool ShowWithoutActivation {
            get { return ShowWithoutActivationFlag || base.ShowWithoutActivation; }
        }

        protected override void OnHandleCreated(EventArgs e) {
            base.OnHandleCreated(e);
            ApplyDwmCaptionTheme();
        }

        private void ApplyDwmCaptionTheme() {
            if (!IsHandleCreated || Handle == IntPtr.Zero) return;
            try {
                int darkValue = currentTheme.IsDark ? 1 : 0;
                if (DwmSetWindowAttribute(Handle, 20, ref darkValue, sizeof(int)) != 0) {
                    DwmSetWindowAttribute(Handle, 19, ref darkValue, sizeof(int));
                }
                int captionColor = currentTheme.BaseColor.R | (currentTheme.BaseColor.G << 8) | (currentTheme.BaseColor.B << 16);
                int textColor = currentTheme.TextColor.R | (currentTheme.TextColor.G << 8) | (currentTheme.TextColor.B << 16);
                DwmSetWindowAttribute(Handle, 35, ref captionColor, sizeof(int));
                DwmSetWindowAttribute(Handle, 36, ref textColor, sizeof(int));
            } catch { }
        }

        public void ApplyTheme(NativeWindowTheme theme) {
            currentTheme = theme;
            BackColor = theme.PaperColor;
            topBar.BackColor = theme.BaseColor;
            infoLabel.ForeColor = theme.TextColor;
            canvas.BackColor = theme.PaperColor;
            if (svgSourceBox != null) {
                svgSourceBox.BackColor = theme.IsDark ? Color.FromArgb(26, 31, 34) : Color.FromArgb(250, 252, 251);
                svgSourceBox.ForeColor = theme.IsDark ? Color.FromArgb(228, 236, 232) : Color.FromArgb(36, 52, 44);
            }
            Color btnBg = theme.IsDark ? Color.FromArgb(46, 56, 52) : Color.FromArgb(255, 255, 255);
            Color btnFg = theme.TextColor;
            Color btnBorder = theme.IsDark ? Color.FromArgb(74, 90, 84) : Color.FromArgb(188, 208, 197);
            foreach (Control ctrl in controlsFlow.Controls) {
                var btn = ctrl as Button;
                if (btn == null) continue;
                btn.BackColor = btnBg;
                btn.ForeColor = btnFg;
                btn.FlatAppearance.BorderColor = btnBorder;
            }
            ApplyDwmCaptionTheme();
            canvas.Invalidate();
        }

        private Button MakeToolButton(string text, int minWidth, EventHandler onClick) {
            var btn = new Button {
                Text = text,
                AutoSize = false,
                Size = new Size(Math.Max(minWidth, TextRenderer.MeasureText(text, new Font("Microsoft YaHei UI", 8.75f)).Width + 18), 28),
                FlatStyle = FlatStyle.Flat,
                Cursor = Cursors.Hand,
                Margin = new Padding(3, 0, 3, 0),
                Font = new Font("Microsoft YaHei UI", 8.75f, FontStyle.Regular),
                UseVisualStyleBackColor = false
            };
            btn.FlatAppearance.BorderSize = 1;
            btn.Click += onClick;
            return btn;
        }

        private void BuildToolbar() {
            infoLabel.Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold);
            prevBtn = MakeToolButton("◀ 上一张", 68, (s, e) => StepSibling(-1));
            counterBtn = MakeToolButton("1 / 1", 52, (s, e) => StepSibling(1));
            nextBtn = MakeToolButton("下一张 ▶", 68, (s, e) => StepSibling(1));
            rotateBtn = MakeToolButton("↻ 旋转90°", 76, (s, e) => Rotate90Clockwise());
            backdropBtn = MakeToolButton(BackdropLabelFor(BackdropMode), 76, (s, e) => CycleBackdropMode());
            zoomOutBtn = MakeToolButton("−", 32, (s, e) => SetManualZoom(zoomFactor / 1.25));
            zoomBadgeBtn = MakeToolButton("100%", 58, (s, e) => SetManualZoom(1.0));
            zoomInBtn = MakeToolButton("+", 32, (s, e) => SetManualZoom(zoomFactor * 1.25));
            fitBtn = MakeToolButton("适应窗口", 72, (s, e) => { fitToWindow = true; panOffset = Point.Empty; RecalculateFitZoom(); ApplyWebZoomIfNeeded(); UpdateToolbarLabels(); canvas.Invalidate(); });
            actualBtn = MakeToolButton("1:1", 44, (s, e) => SetManualZoom(1.0));
            sourceBtn = MakeToolButton("源码", 52, (s, e) => ToggleSvgSourceView());
            sourceBtn.Visible = false;
            copyBtn = MakeToolButton("复制图片", 72, (s, e) => CopyImageToSystemClipboard());
            revealBtn = MakeToolButton("定位文件", 72, (s, e) => {
                if (String.IsNullOrEmpty(LocalFilePath) || !File.Exists(LocalFilePath)) return;
                if (Environment.GetEnvironmentVariable("INKLET_TEST_CAPTURE_EXPLORER") == "1") return;
                try { Process.Start(new ProcessStartInfo("explorer.exe", "/select,\"" + LocalFilePath + "\"") { UseShellExecute = true }); } catch { }
            });
            revealBtn.Visible = false;
            controlsFlow.Controls.AddRange(new Control[] {
                prevBtn, counterBtn, nextBtn, rotateBtn, backdropBtn,
                zoomOutBtn, zoomBadgeBtn, zoomInBtn, fitBtn, actualBtn,
                sourceBtn, copyBtn, revealBtn
            });
            topBar.Controls.Add(infoLabel);
            topBar.Controls.Add(controlsFlow);
        }

        private async Task InitializeVectorWebViewAsync() {
            if (svgBrowser == null || IsDisposed) return;
            try {
                var env = await application.Environment();
                if (IsDisposed) return;
                await svgBrowser.EnsureCoreWebView2Async(env);
                if (IsDisposed) return;
                var core = svgBrowser.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                string dataUri = "data:" + MimeType + ";base64," + Convert.ToBase64String(rawBytes);
                string bgCss = CssBackdropForWeb();
                string html = "<!doctype html><html><head><meta charset=\"utf-8\"><style>"
                    + "html,body{margin:0;height:100%;background:" + bgCss + ";display:grid;place-items:center;overflow:auto;}"
                    + "img{max-width:94vw;max-height:88vh;object-fit:contain;transform-origin:center center;transition:transform .12s ease;transform:rotate(" + RotationDegrees + "deg);}"
                    + "</style></head><body><img id=\"v\" src=\"" + dataUri + "\"/></body></html>";
                core.NavigateToString(html);
            } catch { }
        }

        private void ApplyWebZoomIfNeeded() {
            if (svgBrowser == null || svgBrowser.CoreWebView2 == null) return;
            try {
                if (fitToWindow) {
                    svgBrowser.CoreWebView2.ExecuteScriptAsync("var el=document.getElementById('v');if(el){el.style.maxWidth='94vw';el.style.maxHeight='88vh';el.style.width='auto';el.style.transform='rotate(" + RotationDegrees + "deg)';}");
                } else {
                    int pct = (int)Math.Round(zoomFactor * 100);
                    svgBrowser.CoreWebView2.ExecuteScriptAsync("var el=document.getElementById('v');if(el){el.style.maxWidth='none';el.style.maxHeight='none';el.style.width='" + pct + "%';el.style.transform='rotate(" + RotationDegrees + "deg)';}");
                }
            } catch { }
        }

        private void ToggleSvgSourceView() {
            if (svgSourceBox == null) return;
            showingSvgSource = !showingSvgSource;
            svgSourceBox.Visible = showingSvgSource;
            if (svgBrowser != null) svgBrowser.Visible = !showingSvgSource;
            if (sourceBtn != null) sourceBtn.Text = showingSvgSource ? "预览" : "源码";
        }

        private void CopyImageToSystemClipboard() {
            try {
                if (rasterImage != null) {
                    Clipboard.SetImage(rasterImage);
                } else if (svgSourceBox != null && !String.IsNullOrEmpty(svgSourceBox.Text)) {
                    Clipboard.SetText(svgSourceBox.Text);
                }
            } catch { }
        }

        public void SetManualZoom(double nextZoom) {
            fitToWindow = false;
            zoomFactor = Math.Max(0.25, Math.Min(4.0, nextZoom));
            ApplyWebZoomIfNeeded();
            UpdateToolbarLabels();
            canvas.Invalidate();
        }

        private void RecalculateFitZoom() {
            if (!fitToWindow) return;
            if (rasterImage == null || naturalWidth <= 0 || naturalHeight <= 0) {
                zoomFactor = 1.0;
                return;
            }
            int availW = Math.Max(120, canvas.ClientSize.Width - 40);
            int availH = Math.Max(120, canvas.ClientSize.Height - 40);
            double scale = Math.Min(1.0, Math.Min((double)availW / naturalWidth, (double)availH / naturalHeight));
            zoomFactor = Math.Max(0.1, scale);
        }

        private void UpdateToolbarLabels() {
            int pct = (int)Math.Round(zoomFactor * 100.0);
            if (zoomBadgeBtn != null) zoomBadgeBtn.Text = pct + "%";
            string filePart = !String.IsNullOrEmpty(LocalFilePath) ? Path.GetFileName(LocalFilePath) : AltTitle;
            string dimPart = (naturalWidth > 0 && naturalHeight > 0) ? String.Format(" · {0}×{1} px", naturalWidth, naturalHeight) : (MimeType.Contains("svg") ? " · SVG 矢量图" : "");
            string rotPart = RotationDegrees != 0 ? String.Format(" · {0}°", RotationDegrees) : "";
            string sizePart = rawBytes != null ? String.Format(" · {0:0.#} KB", Math.Max(0.1, rawBytes.Length / 1024.0)) : "";
            infoLabel.Text = filePart + dimPart + rotPart + sizePart;
        }

        private void PaintCanvasBackdrop(Graphics g, Rectangle rect) {
            if (BackdropMode == "checker") {
                int cell = 14;
                using (var bLight = new SolidBrush(Color.FromArgb(244, 247, 246)))
                using (var bDark = new SolidBrush(Color.FromArgb(214, 222, 219))) {
                    g.FillRectangle(bLight, rect);
                    for (int y = 0; y < rect.Height; y += cell) {
                        int rowIdx = y / cell;
                        for (int x = (rowIdx % 2) * cell; x < rect.Width; x += cell * 2) {
                            g.FillRectangle(bDark, x, y, Math.Min(cell, rect.Width - x), Math.Min(cell, rect.Height - y));
                        }
                    }
                }
                return;
            }
            if (BackdropMode == "dark") {
                g.Clear(Color.FromArgb(20, 24, 26));
                return;
            }
            if (BackdropMode == "light") {
                g.Clear(Color.White);
                return;
            }
            g.Clear(currentTheme.PaperColor);
        }

        private void OnCanvasPaint(object sender, PaintEventArgs e) {
            PaintCanvasBackdrop(e.Graphics, canvas.ClientRectangle);
            if (rasterImage == null) {
                string fallbackLabel = !String.IsNullOrEmpty(LocalFilePath) ? Path.GetFileName(LocalFilePath) : AltTitle;
                if (RotationDegrees != 0) fallbackLabel += String.Format(" ({0}°)", RotationDegrees);
                Color fg = BackdropMode == "dark" ? Color.FromArgb(230, 236, 233) : (BackdropMode == "light" || BackdropMode == "checker" ? Color.FromArgb(36, 52, 44) : currentTheme.TextColor);
                TextRenderer.DrawText(e.Graphics, fallbackLabel, Font, canvas.ClientRectangle, fg, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
                return;
            }
            int drawW = Math.Max(1, (int)Math.Round(naturalWidth * zoomFactor));
            int drawH = Math.Max(1, (int)Math.Round(naturalHeight * zoomFactor));
            int x = (canvas.ClientSize.Width - drawW) / 2 + panOffset.X;
            int y = (canvas.ClientSize.Height - drawH) / 2 + panOffset.Y;
            e.Graphics.InterpolationMode = zoomFactor >= 2.0 ? InterpolationMode.NearestNeighbor : InterpolationMode.HighQualityBicubic;
            e.Graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            e.Graphics.DrawImage(rasterImage, new Rectangle(x, y, drawW, drawH));
        }

        private void OnCanvasMouseWheel(object sender, MouseEventArgs e) {
            double factor = e.Delta > 0 ? 1.15 : (1.0 / 1.15);
            SetManualZoom(zoomFactor * factor);
        }

        private void OnCanvasMouseDown(object sender, MouseEventArgs e) {
            canvas.Focus();
            if (e.Button == MouseButtons.Left) {
                panning = true;
                panMouseStart = e.Location;
                panOffsetStart = panOffset;
                canvas.Cursor = Cursors.SizeAll;
            }
        }

        private void OnCanvasMouseMove(object sender, MouseEventArgs e) {
            if (!panning) return;
            panOffset = new Point(panOffsetStart.X + (e.X - panMouseStart.X), panOffsetStart.Y + (e.Y - panMouseStart.Y));
            canvas.Invalidate();
        }

        private void OnCanvasMouseUp(object sender, MouseEventArgs e) {
            if (panning) {
                panning = false;
                canvas.Cursor = Cursors.Default;
            }
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData) {
            if (keyData == Keys.Left && siblingImages != null && siblingImages.Length > 1 && !(svgSourceBox != null && svgSourceBox.Visible && svgSourceBox.Focused)) {
                StepSibling(-1);
                return true;
            }
            if (keyData == Keys.Right && siblingImages != null && siblingImages.Length > 1 && !(svgSourceBox != null && svgSourceBox.Visible && svgSourceBox.Focused)) {
                StepSibling(1);
                return true;
            }
            if (keyData == Keys.R && !(svgSourceBox != null && svgSourceBox.Visible && svgSourceBox.Focused)) {
                Rotate90Clockwise();
                return true;
            }
            if (keyData == Keys.B && !(svgSourceBox != null && svgSourceBox.Visible && svgSourceBox.Focused)) {
                CycleBackdropMode();
                return true;
            }
            return base.ProcessCmdKey(ref msg, keyData);
        }

        protected override void OnKeyDown(KeyEventArgs e) {
            base.OnKeyDown(e);
            if (e.KeyCode == Keys.Escape) {
                e.Handled = true;
                Close();
            } else if (e.Control && (e.KeyCode == Keys.Add || e.KeyCode == Keys.Oemplus)) {
                e.Handled = true;
                SetManualZoom(zoomFactor * 1.25);
            } else if (e.Control && (e.KeyCode == Keys.Subtract || e.KeyCode == Keys.OemMinus)) {
                e.Handled = true;
                SetManualZoom(zoomFactor / 1.25);
            } else if (e.Control && e.KeyCode == Keys.D0) {
                e.Handled = true;
                SetManualZoom(1.0);
            }
        }

        public void ShowViewer(Form ownerWindow) {
            if (headlessTestMode) {
                Show();
                return;
            }
            Show();
            BringToFront();
            Activate();
        }

        public void BringViewerToFront() {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            if (!headlessTestMode) {
                Show();
                BringToFront();
                Activate();
            }
        }

        public object DescribeState() {
            return new {
                opened = !IsDisposed,
                viewerId = ViewerId,
                title = Text,
                alt = AltTitle,
                path = RawImagePath,
                localPath = LocalFilePath,
                mime = MimeType,
                naturalWidth = naturalWidth,
                naturalHeight = naturalHeight,
                rotationDegrees = RotationDegrees,
                backdropMode = BackdropMode,
                currentIndex = CurrentIndex,
                imageCount = siblingImages != null ? siblingImages.Length : 1,
                zoomPercent = (int)Math.Round(zoomFactor * 100.0),
                fitToWindow = fitToWindow,
                useWebVector = useWebVector
            };
        }

        protected override void Dispose(bool disposing) {
            if (disposing) {
                if (rasterImage != null) { try { rasterImage.Dispose(); } catch { } rasterImage = null; }
                if (svgBrowser != null) { try { svgBrowser.Dispose(); } catch { } svgBrowser = null; }
                if (svgSourceBox != null) { try { svgSourceBox.Dispose(); } catch { } svgSourceBox = null; }
            }
            base.Dispose(disposing);
        }
    }

    public static class Program {
        private static Mutex instanceMutex;
        private static bool instanceMutexOwned;
        [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr context);
        public static void ReleaseSingleInstanceMutex() {
            if (instanceMutex != null) {
                if (instanceMutexOwned) {
                    try { instanceMutex.ReleaseMutex(); } catch { }
                    instanceMutexOwned = false;
                }
                try { instanceMutex.Close(); } catch { }
                try { instanceMutex.Dispose(); } catch { }
                instanceMutex = null;
            }
        }
        [STAThread]
        public static void Main(string[] args) {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Inklet");
            string defaultProfile = profile;
            string cliMode;
            if (CliEngine.IsHeadlessInvocation(args, out cliMode)) {
                Environment.ExitCode = CliEngine.Run(args, defaultProfile);
                return;
            }
            string file = null;
            string port = null;
            bool repairAssociation = false;
            bool relaunchFromUpdate = false;
            for (int index = 0; index < args.Length; index++) {
                if (args[index] == "--repair-association") repairAssociation = true;
                else if (args[index] == "--relaunch-from-update") relaunchFromUpdate = true;
                else if (args[index] == "--profile" && index + 1 < args.Length) profile = Path.GetFullPath(args[++index]);
                else if (args[index] == "--debug-port" && index + 1 < args.Length) {
                    int value;
                    if (Int32.TryParse(args[++index], out value) && value >= 1024 && value <= 65535) port = value.ToString();
                } else if (File.Exists(args[index])) file = Path.GetFullPath(args[index]);
            }
            bool isDefaultProfile = String.Equals(profile, defaultProfile, StringComparison.OrdinalIgnoreCase);
            if (repairAssociation) {
                if (isDefaultProfile) {
                    try {
                        if (ShellIntegration.RefreshRegistration(Registry.CurrentUser, Application.ExecutablePath)) ShellIntegration.NotifyAssociationChange();
                    } catch (Exception error) {
                        if (!(error is IOException) && !(error is UnauthorizedAccessException) && !(error is System.Security.SecurityException)) throw;
                        Environment.ExitCode = 1;
                    }
                }
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool created = false;
            string identity = ShellIntegration.Identity(profile);
            int maxWaitMs = relaunchFromUpdate ? 5000 : 350;
            int waitedMs = 0;
            while (true) {
                instanceMutex = new Mutex(true, "Local\\" + identity, out created);
                if (created) break;
                try {
                    if (instanceMutex.WaitOne(120, false)) {
                        created = true;
                        break;
                    }
                } catch (AbandonedMutexException) {
                    created = true;
                    break;
                } catch { }
                waitedMs += 120;
                if (waitedMs >= maxWaitMs) break;
                try { instanceMutex.Close(); instanceMutex.Dispose(); } catch { }
                instanceMutex = null;
                Thread.Sleep(80);
            }
            using (instanceMutex) {
                instanceMutexOwned = created;
                if (!created) {
                    if (!ShellIntegration.ForwardOpen(identity, file)) {
                        DialogResult result = InkletNativeDialog.Show(
                            null,
                            "检测到运行中的 Inklet 窗口",
                            "未保存草稿保护",
                            "已有 Inklet 窗口来自不同版本，或尚未完全就绪。为保护您的未保存手稿，系统不会强制关闭已有窗口或跨版本覆盖。",
                            "✓ 建议先在已有窗口中保存并关闭文档，再打开当前新版本。",
                            "切换至已有窗口",
                            "稍后处理",
                            null);
                        if (result == DialogResult.OK) ShellIntegration.FocusExistingWindow(identity);
                    }
                    return;
                }
                var app = new InkletApplication(profile, file, port, isDefaultProfile);
                try { Application.Run(app); }
                finally {
                    app.WaitForBrowserShutdown();
                    ReleaseSingleInstanceMutex();
                }
            }
        }
    }
}