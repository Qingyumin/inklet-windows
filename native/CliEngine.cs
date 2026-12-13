using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace Inklet {
    public static class CliEngine {
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AttachConsole(int dwProcessId);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GetStdHandle(int nStdHandle);
        private const int ATTACH_PARENT_PROCESS = -1;
        private const int STD_OUTPUT_HANDLE = -11;

        public static bool IsHeadlessInvocation(string[] args, out string mode) {
            mode = null;
            if (args == null || args.Length == 0) return false;
            for (int i = 0; i < args.Length; i++) {
                string arg = args[i];
                if (arg == "--mcp") { mode = "mcp"; return true; }
                if (arg == "--cli") { mode = "cli"; return true; }
                if (arg == "--version" || arg == "-v") { mode = "version"; return true; }
                if (arg == "--help" || arg == "-h") { mode = "help"; return true; }
            }
            string first = args[0];
            if (first == "inspect" || first == "marks" || first == "snapshots" || first == "preflight" || first == "format-cjk" || first == "export-wechat" || first == "mcp" || first == "version" || first == "help") {
                mode = first == "mcp" ? "mcp" : "cli";
                return true;
            }
            return false;
        }

        public static int Run(string[] args, string defaultProfile) {
            IntPtr stdOut = GetStdHandle(STD_OUTPUT_HANDLE);
            if (stdOut == IntPtr.Zero || stdOut == new IntPtr(-1)) {
                try { AttachConsole(ATTACH_PARENT_PROCESS); } catch { }
            }
            try {
                Console.OutputEncoding = Utf8;
                Console.InputEncoding = Utf8;
            } catch { }

            string profile = defaultProfile;
            var filtered = new List<string>();
            bool mcpMode = false;
            for (int i = 0; i < args.Length; i++) {
                if (args[i] == "--profile" && i + 1 < args.Length) {
                    profile = Path.GetFullPath(args[++i]);
                } else if (args[i] == "--mcp" || (filtered.Count == 0 && args[i] == "mcp")) {
                    mcpMode = true;
                } else if (args[i] == "--cli") {
                    // skip marker flag
                } else {
                    filtered.Add(args[i]);
                }
            }

            if (mcpMode) {
                return RunMcpServer(profile);
            }

            if (filtered.Count == 0 || filtered[0] == "--help" || filtered[0] == "-h" || filtered[0] == "help") {
                WriteJson(GetHelpCatalog(profile));
                return 0;
            }

            if (filtered[0] == "--version" || filtered[0] == "-v" || filtered[0] == "version") {
                WriteJson(new Dictionary<string, object> {
                    { "name", "Inklet 墨点" },
                    { "version", AutoUpdater.CurrentAppVersion },
                    { "profile", profile },
                    { "cli", true },
                    { "mcp", true }
                });
                return 0;
            }

            try {
                string cmd = filtered[0];
                string[] rest = filtered.Skip(1).ToArray();
                object result = DispatchCommand(profile, cmd, rest);
                WriteJson(result);
                return 0;
            } catch (Exception ex) {
                WriteJson(new Dictionary<string, object> {
                    { "ok", false },
                    { "error", ex.Message },
                    { "type", ex.GetType().Name }
                });
                return 1;
            }
        }

        private static void WriteJson(object payload) {
            string serialized = Json.Serialize(payload);
            using (var stdout = Console.OpenStandardOutput()) {
                byte[] bytes = Utf8.GetBytes(serialized + "\n");
                stdout.Write(bytes, 0, bytes.Length);
                stdout.Flush();
            }
        }

        public static Dictionary<string, object> GetHelpCatalog(string profile) {
            return new Dictionary<string, object> {
                { "ok", true },
                { "name", "Inklet 墨点 CLI & MCP Engine" },
                { "version", AutoUpdater.CurrentAppVersion },
                { "profile", profile },
                { "zeroSidecarStorage", Path.Combine(profile, "annotations") },
                { "commands", new object[] {
                    new Dictionary<string, object> { { "command", "Inklet.exe --version" }, { "description", "输出当前版本号及 CLI/MCP 能力状态" } },
                    new Dictionary<string, object> { { "command", "Inklet.exe --cli inspect <file.md>" }, { "description", "读取文档元信息、章节大纲、字数统计、关联五色高亮批注与历史快照概览" } },
                    new Dictionary<string, object> { { "command", "Inklet.exe --cli marks list [file.md|--folder <dir>]" }, { "description", "列出单篇文档或整个文件夹下的五色荧光笔高亮与行内审阅批注（零伴生文件集中存储）" } },
                    new Dictionary<string, object> { { "command", "Inklet.exe --cli marks add <file.md> --quote <text> [--color yellow|green|blue|pink|purple] [--note <review>]" }, { "description", "为文档指定文本片段添加五色荧光笔高亮或 AI 审阅批注" } },
                    new Dictionary<string, object> { { "command", "Inklet.exe --cli marks clear <file.md>" }, { "description", "清空指定文档的高亮与审阅批注（并自动清理历史遗留 .inklet.json 伴生文件）" } },
                    new Dictionary<string, object> { { "command", "Inklet.exe --cli snapshots list <file.md>" }, { "description", "列出文档的本地历史版本时光机快照清单" } },
                    new Dictionary<string, object> { { "command", "Inklet.exe --cli snapshots read <file.md> --id <snapshotId>" }, { "description", "读取指定历史快照的完整 Markdown 原文" } },
                    new Dictionary<string, object> { { "command", "Inklet.exe --cli preflight <file.md>" }, { "description", "执行文档规范预检（失效本地图片、空链接、未闭合代码块、空表头检查）" } },
                    new Dictionary<string, object> { { "command", "Inklet.exe --cli format-cjk <file.md> [--write]" }, { "description", "执行中西文与数字间距智能盘古排版（保留代码块、行内代码与 URL 不变）" } },
                    new Dictionary<string, object> { { "command", "Inklet.exe --cli export-wechat <file.md> [--out <out.html>] [--title <title>]" }, { "description", "将 Markdown 渲染为内嵌高清 Base64 图片与一键剪贴板富文本复制栏的微信公众号 HTML" } },
                    new Dictionary<string, object> { { "command", "Inklet.exe --mcp" }, { "description", "启动标准 Model Context Protocol (MCP stdio JSON-RPC 2.0) 服务端，供 Claude / Cursor / VS Code / DSH 直接连接" } }
                } }
            };
        }

        private static string GetOption(string[] args, string flag, string defaultValue = null) {
            for (int i = 0; i < args.Length; i++) {
                if (String.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length) {
                    return args[i + 1];
                }
            }
            return defaultValue;
        }

        private static bool HasFlag(string[] args, string flag) {
            return args.Any(a => String.Equals(a, flag, StringComparison.OrdinalIgnoreCase));
        }

        private static string GetFirstPositional(string[] args) {
            for (int i = 0; i < args.Length; i++) {
                if (args[i].StartsWith("--", StringComparison.Ordinal)) {
                    if (args[i] == "--write") continue;
                    i++;
                    continue;
                }
                return args[i];
            }
            return null;
        }

        public static object DispatchCommand(string profile, string cmd, string[] args) {
            if (cmd == "inspect") {
                string target = GetFirstPositional(args) ?? GetOption(args, "--file");
                if (String.IsNullOrWhiteSpace(target)) throw new ArgumentException("请提供要检查的 Markdown 文件路径。");
                return InspectDocument(profile, target);
            }
            if (cmd == "marks") {
                string sub = args.Length > 0 && !args[0].StartsWith("--", StringComparison.Ordinal) ? args[0] : "list";
                string[] subArgs = args.Length > 0 && !args[0].StartsWith("--", StringComparison.Ordinal) ? args.Skip(1).ToArray() : args;
                if (sub == "list") {
                    string folder = GetOption(subArgs, "--folder");
                    string file = GetFirstPositional(subArgs) ?? GetOption(subArgs, "--file");
                    return ListMarks(profile, file, folder);
                }
                if (sub == "add") {
                    string file = GetFirstPositional(subArgs) ?? GetOption(subArgs, "--file");
                    string quote = GetOption(subArgs, "--quote");
                    string color = GetOption(subArgs, "--color", "yellow");
                    string note = GetOption(subArgs, "--note", "");
                    int occurrence = 1;
                    Int32.TryParse(GetOption(subArgs, "--occurrence", "1"), out occurrence);
                    return AddMark(profile, file, quote, color, note, Math.Max(1, occurrence));
                }
                if (sub == "clear") {
                    string file = GetFirstPositional(subArgs) ?? GetOption(subArgs, "--file");
                    if (String.IsNullOrWhiteSpace(file)) throw new ArgumentException("请提供文件路径。");
                    AnnotationStore.Save(profile, Path.GetFullPath(file), new Dictionary<string, object> { { "marks", new object[0] } });
                    return new Dictionary<string, object> { { "ok", true }, { "path", Path.GetFullPath(file) }, { "cleared", true } };
                }
                throw new ArgumentException("未知的 marks 子命令: " + sub);
            }
            if (cmd == "snapshots") {
                string sub = args.Length > 0 && !args[0].StartsWith("--", StringComparison.Ordinal) ? args[0] : "list";
                string[] subArgs = args.Length > 0 && !args[0].StartsWith("--", StringComparison.Ordinal) ? args.Skip(1).ToArray() : args;
                string file = GetFirstPositional(subArgs) ?? GetOption(subArgs, "--file");
                if (String.IsNullOrWhiteSpace(file)) throw new ArgumentException("请提供文件路径。");
                string full = Path.GetFullPath(file);
                if (sub == "list") {
                    var list = SnapshotHistory.List(profile, full);
                    return new Dictionary<string, object> {
                        { "ok", true },
                        { "path", full },
                        { "count", list.Count },
                        { "snapshots", list }
                    };
                }
                if (sub == "read") {
                    string id = GetOption(subArgs, "--id");
                    if (String.IsNullOrWhiteSpace(id)) throw new ArgumentException("请通过 --id 指定快照 ID。");
                    var content = SnapshotHistory.ReadContent(profile, full, id);
                    content["ok"] = true;
                    content["path"] = full;
                    return content;
                }
                throw new ArgumentException("未知的 snapshots 子命令: " + sub);
            }
            if (cmd == "preflight") {
                string target = GetFirstPositional(args) ?? GetOption(args, "--file");
                if (String.IsNullOrWhiteSpace(target)) throw new ArgumentException("请提供要预检的 Markdown 文件路径。");
                return PreflightCheck(target);
            }
            if (cmd == "format-cjk") {
                string target = GetFirstPositional(args) ?? GetOption(args, "--file");
                if (String.IsNullOrWhiteSpace(target)) throw new ArgumentException("请提供要排版的 Markdown 文件路径。");
                bool writeInPlace = HasFlag(args, "--write");
                return FormatCjkDocument(profile, target, writeInPlace);
            }
            if (cmd == "export-wechat") {
                string target = GetFirstPositional(args) ?? GetOption(args, "--file");
                if (String.IsNullOrWhiteSpace(target)) throw new ArgumentException("请提供要导出的 Markdown 文件路径。");
                string output = GetOption(args, "--out");
                string title = GetOption(args, "--title");
                return ExportWeChatHtml(target, output, title);
            }
            throw new ArgumentException("未知命令: " + cmd + "。请使用 --help 查看支持的命令。");
        }

        public static Dictionary<string, object> InspectDocument(string profile, string filePath) {
            string full = Path.GetFullPath(filePath);
            var store = new FileStore(profile);
            var opened = store.Open(full);
            string text = Convert.ToString(opened["text"]) ?? "";
            string[] lines = text.Split('\n');

            var outline = new List<Dictionary<string, object>>();
            bool inFence = false;
            for (int i = 0; i < lines.Length; i++) {
                string line = lines[i];
                if (Regex.IsMatch(line, @"^\s*(`{3,}|~{3,})")) {
                    inFence = !inFence;
                    continue;
                }
                if (inFence) continue;
                var m = Regex.Match(line, @"^(#{1,6})\s+(.+?)\s*$");
                if (m.Success) {
                    outline.Add(new Dictionary<string, object> {
                        { "level", m.Groups[1].Value.Length },
                        { "title", m.Groups[2].Value.Trim() },
                        { "line", i + 1 }
                    });
                }
            }

            int cjkCount = Regex.Matches(text, @"[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]").Count;
            int latinWords = Regex.Matches(text, @"[A-Za-z0-9_]+(?:['’-][A-Za-z0-9_]+)*").Count;
            int totalWords = cjkCount + latinWords;

            var annotationsObj = opened["annotations"] as IDictionary<string, object>;
            var marksList = new List<object>();
            if (annotationsObj != null && annotationsObj.ContainsKey("marks") && annotationsObj["marks"] is IEnumerable && !(annotationsObj["marks"] is string)) {
                foreach (object m in (IEnumerable)annotationsObj["marks"]) {
                    if (m != null) marksList.Add(m);
                }
            }

            var snapshots = SnapshotHistory.List(profile, full);
            bool hasLegacySidecar = File.Exists(full + ".inklet.json");

            return new Dictionary<string, object> {
                { "ok", true },
                { "path", full },
                { "name", Path.GetFileName(full) },
                { "hash", opened["hash"] },
                { "characters", text.Length },
                { "lines", lines.Length },
                { "cjkCharacters", cjkCount },
                { "latinWords", latinWords },
                { "totalWords", totalWords },
                { "estimatedReadingMinutes", Math.Max(1, (int)Math.Ceiling(totalWords / 350.0)) },
                { "outline", outline },
                { "marksCount", marksList.Count },
                { "marks", marksList },
                { "snapshotsCount", snapshots.Count },
                { "hasLegacySidecarFile", hasLegacySidecar },
                { "text", text }
            };
        }

        public static Dictionary<string, object> ListMarks(string profile, string filePath, string folderPath) {
            if (!String.IsNullOrWhiteSpace(filePath)) {
                string full = Path.GetFullPath(filePath);
                var raw = AnnotationStore.Read(profile, full) as IDictionary<string, object>;
                var marks = new List<object>();
                if (raw != null && raw.ContainsKey("marks") && raw["marks"] is IEnumerable && !(raw["marks"] is string)) {
                    foreach (object item in (IEnumerable)raw["marks"]) {
                        if (item != null) marks.Add(item);
                    }
                }
                return new Dictionary<string, object> {
                    { "ok", true },
                    { "path", full },
                    { "count", marks.Count },
                    { "textHash", raw != null && raw.ContainsKey("textHash") ? raw["textHash"] : null },
                    { "marks", marks }
                };
            }
            var entries = AnnotationStore.ListAll(profile, folderPath);
            return new Dictionary<string, object> {
                { "ok", true },
                { "folder", folderPath != null ? Path.GetFullPath(folderPath) : null },
                { "documentCount", entries.Count },
                { "documents", entries }
            };
        }

        public static Dictionary<string, object> AddMark(string profile, string filePath, string quote, string color, string note, int occurrence) {
            if (String.IsNullOrWhiteSpace(filePath)) throw new ArgumentException("请提供目标 Markdown 文件路径。");
            if (String.IsNullOrEmpty(quote)) throw new ArgumentException("请提供要高亮的原文片段 (--quote)。");
            string full = Path.GetFullPath(filePath);
            if (!File.Exists(full)) throw new FileNotFoundException("文件不存在。", full);

            string rawText = File.ReadAllText(full, Utf8).Replace("\r\n", "\n");
            int searchFrom = 0;
            int foundIndex = -1;
            for (int k = 0; k < occurrence; k++) {
                foundIndex = rawText.IndexOf(quote, searchFrom, StringComparison.Ordinal);
                if (foundIndex < 0) break;
                searchFrom = foundIndex + Math.Max(1, quote.Length);
            }
            if (foundIndex < 0) throw new IOException("在文档中未找到匹配的原文片段: " + quote);

            string validColor = (color ?? "yellow").Trim().ToLowerInvariant();
            if (validColor != "yellow" && validColor != "green" && validColor != "blue" && validColor != "pink" && validColor != "purple") {
                validColor = "yellow";
            }

            var existing = AnnotationStore.Read(profile, full) as IDictionary<string, object>;
            var marks = new List<Dictionary<string, object>>();
            if (existing != null && existing.ContainsKey("marks") && existing["marks"] is IEnumerable && !(existing["marks"] is string)) {
                foreach (object item in (IEnumerable)existing["marks"]) {
                    var dict = item as IDictionary<string, object>;
                    if (dict != null) marks.Add(new Dictionary<string, object>(dict));
                }
            }

            int fromPos = foundIndex;
            int toPos = foundIndex + quote.Length;
            var matched = marks.FirstOrDefault(m => Convert.ToInt32(m["from"]) == fromPos && Convert.ToInt32(m["to"]) == toPos);
            if (matched != null) {
                matched["color"] = validColor;
                matched["quote"] = quote;
                if (!String.IsNullOrWhiteSpace(note)) matched["note"] = note.Trim();
            } else {
                var newMark = new Dictionary<string, object> {
                    { "from", fromPos },
                    { "to", toPos },
                    { "color", validColor },
                    { "quote", quote }
                };
                if (!String.IsNullOrWhiteSpace(note)) newMark["note"] = note.Trim();
                marks.Add(newMark);
            }

            marks.Sort((a, b) => Convert.ToInt32(a["from"]).CompareTo(Convert.ToInt32(b["from"])));
            string textHash = FileStore.TextHash(rawText);
            var payload = new Dictionary<string, object> {
                { "version", 1 },
                { "textHash", textHash },
                { "marks", marks }
            };
            AnnotationStore.Save(profile, full, payload);

            return new Dictionary<string, object> {
                { "ok", true },
                { "path", full },
                { "from", fromPos },
                { "to", toPos },
                { "color", validColor },
                { "quote", quote },
                { "note", note ?? "" },
                { "totalMarks", marks.Count },
                { "sidecarCreated", File.Exists(full + ".inklet.json") }
            };
        }

        public static Dictionary<string, object> PreflightCheck(string filePath) {
            string full = Path.GetFullPath(filePath);
            if (!File.Exists(full)) throw new FileNotFoundException("文件不存在。", full);
            string baseDir = Path.GetDirectoryName(full) ?? "";
            string text = File.ReadAllText(full, Utf8).Replace("\r\n", "\n");
            string[] lines = text.Split('\n');

            var issues = new List<Dictionary<string, object>>();
            bool inFence = false;
            int fenceStartLine = 0;

            for (int i = 0; i < lines.Length; i++) {
                string line = lines[i];
                var fenceMatch = Regex.Match(line, @"^\s*(`{3,}|~{3,})");
                if (fenceMatch.Success) {
                    if (!inFence) { inFence = true; fenceStartLine = i + 1; }
                    else { inFence = false; }
                    continue;
                }
                if (inFence) continue;

                foreach (Match imgMatch in Regex.Matches(line, @"!\[([^\]]*)\]\(([^)]+)\)")) {
                    string alt = imgMatch.Groups[1].Value;
                    string rawTarget = imgMatch.Groups[2].Value.Trim();
                    string pathPart = Regex.Replace(rawTarget, @"\s+""[^""]*""\s*$", "").Trim();
                    if (pathPart.StartsWith("<") && pathPart.EndsWith(">")) pathPart = pathPart.Substring(1, pathPart.Length - 2);
                    if (String.IsNullOrWhiteSpace(pathPart)) {
                        issues.Add(new Dictionary<string, object> { { "type", "empty-image" }, { "severity", "error" }, { "line", i + 1 }, { "message", "图片引用路径为空" } });
                    } else if (!pathPart.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                               !pathPart.StartsWith("https://", StringComparison.OrdinalIgnoreCase) &&
                               !pathPart.StartsWith("data:", StringComparison.OrdinalIgnoreCase)) {
                        string decoded = Uri.UnescapeDataString(pathPart).Replace('/', Path.DirectorySeparatorChar);
                        string resolved = Path.IsPathRooted(decoded) ? decoded : Path.GetFullPath(Path.Combine(baseDir, decoded));
                        if (!File.Exists(resolved)) {
                            issues.Add(new Dictionary<string, object> {
                                { "type", "missing-image" },
                                { "severity", "error" },
                                { "line", i + 1 },
                                { "target", pathPart },
                                { "alt", alt },
                                { "message", "本地图片不存在: " + pathPart }
                            });
                        }
                    }
                }

                foreach (Match linkMatch in Regex.Matches(line, @"(?<!!)\[([^\]]+)\]\(\s*\)")) {
                    issues.Add(new Dictionary<string, object> {
                        { "type", "empty-link" },
                        { "severity", "warning" },
                        { "line", i + 1 },
                        { "text", linkMatch.Groups[1].Value },
                        { "message", "超链接地址为空: [" + linkMatch.Groups[1].Value + "]()" }
                    });
                }
            }

            if (inFence) {
                issues.Add(new Dictionary<string, object> {
                    { "type", "unclosed-fence" },
                    { "severity", "error" },
                    { "line", fenceStartLine },
                    { "message", "代码块围栏未闭合（起始于第 " + fenceStartLine + " 行）" }
                });
            }

            return new Dictionary<string, object> {
                { "ok", true },
                { "path", full },
                { "passed", issues.Count == 0 },
                { "issueCount", issues.Count },
                { "issues", issues }
            };
        }

        public static Dictionary<string, object> FormatCjkDocument(string profile, string filePath, bool writeInPlace) {
            string full = Path.GetFullPath(filePath);
            if (!File.Exists(full)) throw new FileNotFoundException("文件不存在。", full);
            string original = File.ReadAllText(full, Utf8).Replace("\r\n", "\n");
            string[] lines = original.Split('\n');
            bool inFence = false;

            for (int i = 0; i < lines.Length; i++) {
                string line = lines[i];
                if (Regex.IsMatch(line, @"^\s*(`{3,}|~{3,})")) {
                    inFence = !inFence;
                    continue;
                }
                if (inFence) continue;
                lines[i] = FormatCjkLineOutsideInlineCode(line);
            }

            string formatted = String.Join("\n", lines);
            bool changed = !String.Equals(original, formatted, StringComparison.Ordinal);
            if (writeInPlace && changed) {
                var store = new FileStore(profile);
                var opened = store.Open(full);
                var annotations = opened["annotations"] as IDictionary<string, object> ?? new Dictionary<string, object>();
                store.Save(full, formatted, annotations, new string[0]);
            }

            return new Dictionary<string, object> {
                { "ok", true },
                { "path", full },
                { "changed", changed },
                { "written", writeInPlace && changed },
                { "text", formatted }
            };
        }

        private static string FormatCjkLineOutsideInlineCode(string line) {
            var parts = Regex.Split(line, @"(`+[^`]*`+|https?://\S+|!\[[^\]]*\]\([^)]*\)|\[[^\]]*\]\([^)]*\))");
            for (int i = 0; i < parts.Length; i += 2) {
                string s = parts[i];
                s = Regex.Replace(s, @"([\u4e00-\u9fff\u3040-\u30ff])([A-Za-z0-9])", "$1 $2");
                s = Regex.Replace(s, @"([A-Za-z0-9])([\u4e00-\u9fff\u3040-\u30ff])", "$1 $2");
                parts[i] = s;
            }
            return String.Join("", parts);
        }

        public static Dictionary<string, object> ExportWeChatHtml(string filePath, string outPath, string customTitle) {
            string full = Path.GetFullPath(filePath);
            if (!File.Exists(full)) throw new FileNotFoundException("文件不存在。", full);
            string baseDir = Path.GetDirectoryName(full) ?? "";
            string rawMd = File.ReadAllText(full, Utf8).Replace("\r\n", "\n");
            string docTitle = !String.IsNullOrWhiteSpace(customTitle) ? customTitle : Path.GetFileNameWithoutExtension(full);

            int embeddedImages = 0;
            var htmlBody = new StringBuilder();
            htmlBody.Append("<section class=\"rendered-article\" id=\"wechat-article\" style=\"max-width:720px;margin:0 auto;padding:28px 22px 42px;background:#ffffff;color:#273444;font-family:'Microsoft YaHei','PingFang SC','Noto Sans SC',sans-serif;font-size:16px;line-height:1.9;\">");

            string[] lines = rawMd.Split('\n');
            bool inFence = false;
            var fenceBuf = new List<string>();
            for (int i = 0; i < lines.Length; i++) {
                string line = lines[i];
                if (Regex.IsMatch(line, @"^\s*(`{3,}|~{3,})")) {
                    if (!inFence) { inFence = true; fenceBuf.Clear(); }
                    else {
                        inFence = false;
                        htmlBody.Append("<pre style=\"margin:16px 0;padding:14px 16px;background:#0f172a;color:#f8fafc;border-radius:8px;overflow-x:auto;font-family:Consolas,monospace;font-size:13.5px;line-height:1.65;\"><code><span leaf=\"\">")
                                .Append(HtmlEscape(String.Join("\n", fenceBuf)))
                                .Append("</span></code></pre>\n");
                    }
                    continue;
                }
                if (inFence) { fenceBuf.Add(line); continue; }
                if (String.IsNullOrWhiteSpace(line)) continue;

                var hMatch = Regex.Match(line, @"^(#{1,3})\s+(.+?)\s*$");
                if (hMatch.Success) {
                    int level = hMatch.Groups[1].Value.Length;
                    string hText = RenderInlineWeChat(hMatch.Groups[2].Value.Trim());
                    if (level == 1) htmlBody.Append("<h1 style=\"font-size:25px;line-height:1.48;margin:0 0 22px;font-weight:700;color:#111827;\">").Append(hText).Append("</h1>\n");
                    else if (level == 2) htmlBody.Append("<h2 style=\"font-size:20px;line-height:1.55;margin:34px 0 14px;padding:0 0 8px;border-bottom:2px solid #dbeafe;color:#1e3a8a;font-weight:700;\">").Append(hText).Append("</h2>\n");
                    else htmlBody.Append("<h3 style=\"font-size:17.5px;line-height:1.55;margin:24px 0 10px;padding-left:10px;border-left:3.5px solid #2563eb;color:#1e293b;font-weight:700;\">").Append(hText).Append("</h3>\n");
                    continue;
                }

                var imgOnly = Regex.Match(line.Trim(), @"^!\[([^\]]*)\]\(([^)]+)\)$");
                if (imgOnly.Success) {
                    string alt = imgOnly.Groups[1].Value;
                    string src = imgOnly.Groups[2].Value.Trim();
                    string dataUri = ResolveImageAsDataUri(baseDir, src, ref embeddedImages);
                    htmlBody.Append("<figure style=\"margin:24px 0 18px;text-align:center;\"><img src=\"")
                            .Append(HtmlEscape(dataUri))
                            .Append("\" alt=\"").Append(HtmlEscape(alt))
                            .Append("\" style=\"display:block;width:100%;max-width:100%;height:auto;margin:0 auto 8px;border:1px solid #dbe3ec;border-radius:8px;\" />");
                    if (!String.IsNullOrWhiteSpace(alt)) {
                        htmlBody.Append("<figcaption style=\"font-size:12.5px;line-height:1.7;color:#64748b;text-align:center;\"><span leaf=\"\">")
                                .Append(HtmlEscape(alt)).Append("</span></figcaption>");
                    }
                    htmlBody.Append("</figure>\n");
                    continue;
                }

                htmlBody.Append("<p style=\"font-size:16px;line-height:1.92;margin:15px 0;color:#273444;overflow-wrap:anywhere;\">")
                        .Append(RenderInlineWeChat(line.Trim()))
                        .Append("</p>\n");
            }
            htmlBody.Append("</section>");

            string finalOut = !String.IsNullOrWhiteSpace(outPath) ? Path.GetFullPath(outPath) : Path.Combine(baseDir, Path.GetFileNameWithoutExtension(full) + ".wechat.html");
            string fullHtml = "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"UTF-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>" + HtmlEscape(docTitle) + "</title></head><body style=\"margin:0;background:#f1f5f9;\">" + htmlBody.ToString() + "</body></html>";
            FileStore.AtomicWrite(finalOut, Utf8.GetBytes(fullHtml), false);

            return new Dictionary<string, object> {
                { "ok", true },
                { "sourcePath", full },
                { "outputPath", finalOut },
                { "embeddedImages", embeddedImages }
            };
        }

        private static string ResolveImageAsDataUri(string baseDir, string src, ref int embeddedImages) {
            if (src.StartsWith("data:", StringComparison.OrdinalIgnoreCase) || src.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || src.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) {
                return src;
            }
            string decoded = Uri.UnescapeDataString(src).Replace('/', Path.DirectorySeparatorChar);
            string resolved = Path.IsPathRooted(decoded) ? decoded : Path.GetFullPath(Path.Combine(baseDir, decoded));
            if (!File.Exists(resolved)) return src;
            string ext = Path.GetExtension(resolved).ToLowerInvariant();
            string mime = ext == ".jpg" || ext == ".jpeg" ? "image/jpeg" : ext == ".gif" ? "image/gif" : ext == ".webp" ? "image/webp" : ext == ".svg" ? "image/svg+xml" : "image/png";
            embeddedImages++;
            return "data:" + mime + ";base64," + Convert.ToBase64String(File.ReadAllBytes(resolved));
        }

        private static string RenderInlineWeChat(string text) {
            if (String.IsNullOrEmpty(text)) return "";
            var sb = new StringBuilder();
            int idx = 0;
            var tokenRegex = new Regex(@"(`[^`]+`|\*\*[^*]+\*\*)" );
            foreach (Match m in tokenRegex.Matches(text)) {
                if (m.Index > idx) {
                    sb.Append("<span leaf=\"\">").Append(HtmlEscape(text.Substring(idx, m.Index - idx))).Append("</span>");
                }
                string token = m.Value;
                if (token.StartsWith("`") && token.EndsWith("`")) {
                    sb.Append("<code style=\"font-family:Consolas,monospace;font-size:.92em;background:#eff6ff;color:#1d4ed8;padding:2px 5px;border-radius:4px;\"><span leaf=\"\">")
                      .Append(HtmlEscape(token.Substring(1, token.Length - 2)))
                      .Append("</span></code>");
                } else if (token.StartsWith("**") && token.EndsWith("**")) {
                    sb.Append("<strong style=\"font-weight:700;color:#1e3a8a;\"><span leaf=\"\">")
                      .Append(HtmlEscape(token.Substring(2, token.Length - 4)))
                      .Append("</span></strong>");
                }
                idx = m.Index + m.Length;
            }
            if (idx < text.Length) {
                sb.Append("<span leaf=\"\">").Append(HtmlEscape(text.Substring(idx))).Append("</span>");
            }
            return sb.ToString();
        }

        private static string HtmlEscape(string value) {
            if (String.IsNullOrEmpty(value)) return "";
            return value.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\"", "&quot;");
        }

        // Standard Model Context Protocol (MCP) stdio JSON-RPC 2.0 Server
        public static int RunMcpServer(string profile) {
            using (var reader = new StreamReader(Console.OpenStandardInput(), Utf8)) {
                string line;
                while ((line = reader.ReadLine()) != null) {
                    if (String.IsNullOrWhiteSpace(line)) continue;
                    Dictionary<string, object> req;
                    try {
                        req = Json.Deserialize<Dictionary<string, object>>(line);
                    } catch {
                        continue;
                    }
                    if (req == null) continue;
                    string method = req.ContainsKey("method") ? Convert.ToString(req["method"]) : "";
                    bool hasId = req.ContainsKey("id");
                    object id = hasId ? req["id"] : null;
                    var @params = req.ContainsKey("params") ? req["params"] as IDictionary<string, object> : null;

                    if (!hasId) continue; // Notification such as notifications/initialized

                    try {
                        object result = HandleMcpMethod(profile, method, @params);
                        WriteJson(new Dictionary<string, object> {
                            { "jsonrpc", "2.0" },
                            { "id", id },
                            { "result", result }
                        });
                    } catch (Exception ex) {
                        WriteJson(new Dictionary<string, object> {
                            { "jsonrpc", "2.0" },
                            { "id", id },
                            { "error", new Dictionary<string, object> {
                                { "code", -32000 },
                                { "message", ex.Message }
                            } }
                        });
                    }
                }
            }
            return 0;
        }

        private static object HandleMcpMethod(string profile, string method, IDictionary<string, object> @params) {
            if (method == "initialize") {
                return new Dictionary<string, object> {
                    { "protocolVersion", "2024-11-05" },
                    { "capabilities", new Dictionary<string, object> {
                        { "tools", new Dictionary<string, object>() }
                    } },
                    { "serverInfo", new Dictionary<string, object> {
                        { "name", "inklet-mcp" },
                        { "version", AutoUpdater.CurrentAppVersion }
                    } }
                };
            }
            if (method == "ping") {
                return new Dictionary<string, object>();
            }
            if (method == "tools/list") {
                return new Dictionary<string, object> {
                    { "tools", GetMcpToolsSchema() }
                };
            }
            if (method == "tools/call") {
                string toolName = @params != null && @params.ContainsKey("name") ? Convert.ToString(@params["name"]) : "";
                var toolArgs = @params != null && @params.ContainsKey("arguments") ? @params["arguments"] as IDictionary<string, object> : new Dictionary<string, object>();
                object toolPayload = ExecuteMcpTool(profile, toolName, toolArgs ?? new Dictionary<string, object>());
                return new Dictionary<string, object> {
                    { "content", new object[] {
                        new Dictionary<string, object> {
                            { "type", "text" },
                            { "text", Json.Serialize(toolPayload) }
                        }
                    } },
                    { "isError", false }
                };
            }
            throw new InvalidOperationException("Unsupported MCP method: " + method);
        }

        private static object[] GetMcpToolsSchema() {
            return new object[] {
                new Dictionary<string, object> {
                    { "name", "inklet_read_document" },
                    { "description", "读取本地 Markdown 文档全文、标题大纲、字数统计、关联的五色荧光笔高亮、行内审阅批注与历史版本快照数（零伴生文件架构）。" },
                    { "inputSchema", new Dictionary<string, object> {
                        { "type", "object" },
                        { "properties", new Dictionary<string, object> {
                            { "path", new Dictionary<string, object> { { "type", "string" }, { "description", "Markdown 文档路径" } } }
                        } },
                        { "required", new[] { "path" } }
                    } }
                },
                new Dictionary<string, object> {
                    { "name", "inklet_list_annotations" },
                    { "description", "列出单篇 Markdown 文档或整个工作空间文件夹下的五色荧光笔高亮与行内审阅批注，便于 AI 根据用户的批注意见精准改稿。" },
                    { "inputSchema", new Dictionary<string, object> {
                        { "type", "object" },
                        { "properties", new Dictionary<string, object> {
                            { "path", new Dictionary<string, object> { { "type", "string" }, { "description", "可选：指定单篇 Markdown 文档路径" } } },
                            { "folder", new Dictionary<string, object> { { "type", "string" }, { "description", "可选：按文件夹路径过滤跨文档高亮与批注" } } }
                        } }
                    } }
                },
                new Dictionary<string, object> {
                    { "name", "inklet_add_annotation" },
                    { "description", "在指定 Markdown 文档中按原文引用锚点添加五色荧光笔高亮（yellow/green/blue/pink/purple）与行内审阅批注，存储在 AppData 中心库，不在用户目录产生 .inklet.json 额外文件。" },
                    { "inputSchema", new Dictionary<string, object> {
                        { "type", "object" },
                        { "properties", new Dictionary<string, object> {
                            { "path", new Dictionary<string, object> { { "type", "string" }, { "description", "Markdown 文档路径" } } },
                            { "quote", new Dictionary<string, object> { { "type", "string" }, { "description", "要高亮的精确原文文字" } } },
                            { "color", new Dictionary<string, object> { { "type", "string" }, { "description", "颜色：yellow | green | blue | pink | purple" } } },
                            { "note", new Dictionary<string, object> { { "type", "string" }, { "description", "可选：行内审阅批注内容" } } },
                            { "occurrence", new Dictionary<string, object> { { "type", "integer" }, { "description", "可选：第几次出现（默认 1）" } } }
                        } },
                        { "required", new[] { "path", "quote" } }
                    } }
                },
                new Dictionary<string, object> {
                    { "name", "inklet_preflight_check" },
                    { "description", "对 Markdown 文档执行导出前规范预检（检测缺失的本地图片、空链接、未闭合代码块围栏）。" },
                    { "inputSchema", new Dictionary<string, object> {
                        { "type", "object" },
                        { "properties", new Dictionary<string, object> {
                            { "path", new Dictionary<string, object> { { "type", "string" }, { "description", "Markdown 文档路径" } } }
                        } },
                        { "required", new[] { "path" } }
                    } }
                },
                new Dictionary<string, object> {
                    { "name", "inklet_list_snapshots" },
                    { "description", "列出或读取指定 Markdown 文档的本地历史版本时光机快照。" },
                    { "inputSchema", new Dictionary<string, object> {
                        { "type", "object" },
                        { "properties", new Dictionary<string, object> {
                            { "path", new Dictionary<string, object> { { "type", "string" }, { "description", "Markdown 文档路径" } } },
                            { "snapshotId", new Dictionary<string, object> { { "type", "string" }, { "description", "可选：传入快照 ID 则直接读取该历史版本的完整原文" } } }
                        } },
                        { "required", new[] { "path" } }
                    } }
                },
                new Dictionary<string, object> {
                    { "name", "inklet_format_cjk" },
                    { "description", "对 Markdown 文档执行中西文与数字间距智能盘古排版（自动跳过代码块、行内代码与 URL）。" },
                    { "inputSchema", new Dictionary<string, object> {
                        { "type", "object" },
                        { "properties", new Dictionary<string, object> {
                            { "path", new Dictionary<string, object> { { "type", "string" }, { "description", "Markdown 文档路径" } } },
                            { "write", new Dictionary<string, object> { { "type", "boolean" }, { "description", "是否直接写回原文件并自动记录版本快照（默认 false）" } } }
                        } },
                        { "required", new[] { "path" } }
                    } }
                },
                new Dictionary<string, object> {
                    { "name", "inklet_export_wechat_html" },
                    { "description", "将本地 Markdown 文档导出为内嵌高清 Base64 图片与完整微信内联样式的 HTML 文件。" },
                    { "inputSchema", new Dictionary<string, object> {
                        { "type", "object" },
                        { "properties", new Dictionary<string, object> {
                            { "path", new Dictionary<string, object> { { "type", "string" }, { "description", "Markdown 文档路径" } } },
                            { "outPath", new Dictionary<string, object> { { "type", "string" }, { "description", "可选：输出的 HTML 路径" } } },
                            { "title", new Dictionary<string, object> { { "type", "string" }, { "description", "可选：文档标题" } } }
                        } },
                        { "required", new[] { "path" } }
                    } }
                }
            };
        }

        private static object ExecuteMcpTool(string profile, string name, IDictionary<string, object> args) {
            string path = args.ContainsKey("path") && args["path"] != null ? Convert.ToString(args["path"]) : null;
            if (name == "inklet_read_document") return InspectDocument(profile, path);
            if (name == "inklet_list_annotations") {
                string folder = args.ContainsKey("folder") && args["folder"] != null ? Convert.ToString(args["folder"]) : null;
                return ListMarks(profile, path, folder);
            }
            if (name == "inklet_add_annotation") {
                string quote = args.ContainsKey("quote") ? Convert.ToString(args["quote"]) : "";
                string color = args.ContainsKey("color") ? Convert.ToString(args["color"]) : "yellow";
                string note = args.ContainsKey("note") ? Convert.ToString(args["note"]) : "";
                int occ = args.ContainsKey("occurrence") && args["occurrence"] != null ? Convert.ToInt32(args["occurrence"]) : 1;
                return AddMark(profile, path, quote, color, note, Math.Max(1, occ));
            }
            if (name == "inklet_preflight_check") return PreflightCheck(path);
            if (name == "inklet_list_snapshots") {
                string snapId = args.ContainsKey("snapshotId") && args["snapshotId"] != null ? Convert.ToString(args["snapshotId"]) : null;
                string full = Path.GetFullPath(path);
                if (!String.IsNullOrWhiteSpace(snapId)) {
                    var content = SnapshotHistory.ReadContent(profile, full, snapId);
                    content["ok"] = true;
                    content["path"] = full;
                    return content;
                }
                var list = SnapshotHistory.List(profile, full);
                return new Dictionary<string, object> { { "ok", true }, { "path", full }, { "count", list.Count }, { "snapshots", list } };
            }
            if (name == "inklet_format_cjk") {
                bool write = args.ContainsKey("write") && args["write"] != null && Convert.ToBoolean(args["write"]);
                return FormatCjkDocument(profile, path, write);
            }
            if (name == "inklet_export_wechat_html") {
                string outPath = args.ContainsKey("outPath") && args["outPath"] != null ? Convert.ToString(args["outPath"]) : null;
                string title = args.ContainsKey("title") && args["title"] != null ? Convert.ToString(args["title"]) : null;
                return ExportWeChatHtml(path, outPath, title);
            }
            throw new ArgumentException("Unknown Inklet MCP tool: " + name);
        }
    }
}
