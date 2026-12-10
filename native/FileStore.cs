using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace Inklet {
    public sealed class FileStore {
        public readonly string DataDirectory;
        public readonly OpenHistory History;
        public readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024, RecursionLimit = 128 };
        public string CurrentPath { get; private set; }
        public string CurrentStamp { get; private set; }
        public string LineEnding { get; private set; }
        public bool HasBom { get; private set; }
        private string draftDirectory;
        private readonly bool isolatedDocument;
        private Dictionary<string, object> recoveryState;
        private bool journalIncomplete;
        private int journalRecords;
        private DiskSnapshot pendingExternal;
        private sealed class DiskSnapshot {
            public string Path, Stamp, Text, TextHashValue, Ending;
            public bool Bom;
            public object Annotations;
            public object Payload() { return new { name = System.IO.Path.GetFileName(Path), path = Path, text = Text, hash = TextHashValue ?? TextHash(Text), stamp = Stamp, annotations = Annotations }; }
        }
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        private string RawSourceDirectory { get { return CurrentPath == null ? draftDirectory : Path.GetDirectoryName(CurrentPath); } }
        public string SourceDirectory {
            get {
                if (CurrentPath == null) {
                    Directory.CreateDirectory(draftDirectory);
                    return draftDirectory;
                }
                return Path.GetDirectoryName(CurrentPath);
            }
        }

        public FileStore(string dataDirectory, string historyDirectory = null, bool isolatedDocument = false, OpenHistory sharedHistory = null) {
            DataDirectory = Path.GetFullPath(dataDirectory);
            if (!isolatedDocument) Directory.CreateDirectory(DataDirectory);
            History = sharedHistory ?? new OpenHistory(historyDirectory ?? DataDirectory);
            this.isolatedDocument = isolatedDocument;
            draftDirectory = isolatedDocument ? Path.Combine(DataDirectory, "draft") : Path.Combine(DataDirectory, "drafts", Guid.NewGuid().ToString("N"));
            LineEnding = "\n";
        }

        public static string Hash(byte[] bytes) {
            using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
        }
        public static string TextHash(string text) { return Hash(Utf8.GetBytes(text)); }
        public string Stamp(string path) { return File.Exists(path) ? Hash(File.ReadAllBytes(path)) : null; }

        public void RememberLastDocument() {
            AtomicWrite(Path.Combine(DataDirectory, "last-document.json"), Utf8.GetBytes(Json.Serialize(new { version = 1, path = CurrentPath })));
        }

        public string ReadLastDocumentPath() {
            string statePath = Path.Combine(DataDirectory, "last-document.json");
            if (!File.Exists(statePath)) return History.Read().Select(entry => entry.Path).FirstOrDefault();
            try {
                if (new FileInfo(statePath).Length > 65536) return null;
                var state = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(statePath, Utf8));
                object value;
                if (state == null || !state.TryGetValue("path", out value)) return null;
                string path = value as string;
                return String.IsNullOrWhiteSpace(path) || !Path.IsPathRooted(path) ? null : Path.GetFullPath(path);
            } catch (IOException) { } catch (UnauthorizedAccessException) { } catch (ArgumentException) { } catch (InvalidOperationException) { } catch (NotSupportedException) { }
            return null;
        }

        public static void AtomicWrite(string path, byte[] bytes, bool backup = false) {
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path)));
            string temporary = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(path)), ".inklet-" + Guid.NewGuid().ToString("N") + ".tmp");
            try {
                using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                    stream.Write(bytes, 0, bytes.Length);
                    stream.Flush(true);
                }
                if (File.Exists(path)) {
                    string backupPath = null;
                    if (backup) {
                        string folder = Path.Combine(Path.GetDirectoryName(path), ".inklet-backups");
                        Directory.CreateDirectory(folder);
                        backupPath = Path.Combine(folder, Path.GetFileName(path) + ".bak");
                    }
                    File.Replace(temporary, path, backupPath);
                } else File.Move(temporary, path);
            } finally { if (File.Exists(temporary)) File.Delete(temporary); }
        }

        private DiskSnapshot ReadSnapshot(string path) {
            path = Path.GetFullPath(path);
            var info = new FileInfo(path);
            if (!info.Exists) throw new FileNotFoundException("文件不存在。", path);
            if (info.Length > 24 * 1024 * 1024) throw new IOException("当前版本支持不超过 24 MB 的 Markdown 文件。");
            byte[] bytes = File.ReadAllBytes(path);
            bool bom = bytes.Length >= 3 && bytes[0] == 239 && bytes[1] == 187 && bytes[2] == 191;
            string text;
            try { text = Utf8.GetString(bytes, bom ? 3 : 0, bytes.Length - (bom ? 3 : 0)); }
            catch (DecoderFallbackException) { throw new IOException("文件不是有效的 UTF-8 编码，请先转换编码后打开。"); }
            if (text.IndexOf('\0') >= 0) throw new IOException("该文件包含二进制内容。");
            object annotations = null;
            string annotationPath = path + ".inklet.json";
            if (File.Exists(annotationPath)) {
                try { annotations = Json.DeserializeObject(File.ReadAllText(annotationPath, Utf8)); }
                catch { annotations = null; }
            }
            string stamp = Hash(bytes);
            bool hasCrLf = text.IndexOf("\r\n", StringComparison.Ordinal) >= 0;
            string normalizedText = hasCrLf ? text.Replace("\r\n", "\n") : text;
            string textHash = (!bom && !hasCrLf) ? stamp : TextHash(normalizedText);
            return new DiskSnapshot { Path = path, Stamp = stamp, Bom = bom, Ending = hasCrLf ? "\r\n" : "\n", Text = normalizedText, TextHashValue = textHash, Annotations = annotations };
        }

        private void AdoptSnapshot(DiskSnapshot snapshot) {
            CurrentPath = snapshot.Path;
            CurrentStamp = snapshot.Stamp;
            HasBom = snapshot.Bom;
            LineEnding = snapshot.Ending;
        }

        public void RelocatePath(string newPath) {
            CurrentPath = String.IsNullOrEmpty(newPath) ? null : Path.GetFullPath(newPath);
            pendingExternal = null;
        }

        public Dictionary<string, object> Open(string path) {
            DiskSnapshot snapshot = ReadSnapshot(path);
            AdoptSnapshot(snapshot);
            pendingExternal = null;
            string historyWarning = null;
            try { History.Record(snapshot.Path); }
            catch (IOException) { historyWarning = "文件已打开，但历史记录保存失败。"; }
            catch (UnauthorizedAccessException) { historyWarning = "文件已打开，但历史记录没有写入权限。"; }
            try {
                if (SnapshotHistory.List(History.DirectoryPath, snapshot.Path).Count == 0) {
                    SnapshotHistory.Record(History.DirectoryPath, snapshot.Path, snapshot.Text, "打开时基线");
                }
            } catch { }
            return new Dictionary<string, object> {
                { "name", Path.GetFileName(snapshot.Path) },
                { "path", snapshot.Path },
                { "text", snapshot.Text },
                { "hash", snapshot.TextHashValue ?? TextHash(snapshot.Text) },
                { "annotations", snapshot.Annotations },
                { "historyWarning", historyWarning }
            };
        }

        public object ReadExternal(string path) {
            if (CurrentPath == null || !String.Equals(CurrentPath, path, StringComparison.OrdinalIgnoreCase)) return null;
            DiskSnapshot snapshot = ReadSnapshot(CurrentPath);
            if (snapshot.Stamp == CurrentStamp) return null;
            pendingExternal = snapshot;
            return snapshot.Payload();
        }

        public bool AcceptExternal(string path, string stamp) {
            if (pendingExternal == null || !String.Equals(CurrentPath, path, StringComparison.OrdinalIgnoreCase) ||
                !String.Equals(pendingExternal.Path, path, StringComparison.OrdinalIgnoreCase) || pendingExternal.Stamp != stamp) return false;
            AdoptSnapshot(pendingExternal);
            pendingExternal = null;
            ClearRecovery();
            return true;
        }

        public void New() {
            pendingExternal = null;
            CurrentPath = null;
            CurrentStamp = null;
            HasBom = false;
            LineEnding = "\n";
            draftDirectory = isolatedDocument ? Path.Combine(DataDirectory, "draft") : Path.Combine(DataDirectory, "drafts", Guid.NewGuid().ToString("N"));
            ClearRecovery();
        }

        public static string ResolveAsset(string directory, string relative) {
            return ResolveAssetWithin(directory, relative, directory);
        }

        private static string ResolveAssetWithin(string directory, string relative, string authorizedDirectory) {
            relative = Uri.UnescapeDataString(relative).Replace('/', Path.DirectorySeparatorChar);
            if (Path.IsPathRooted(relative) || relative.IndexOf(':') >= 0) throw new IOException("只允许访问文档目录内的图片。");
            string root = Path.GetFullPath(authorizedDirectory).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string full = Path.GetFullPath(Path.Combine(directory, relative));
            if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new IOException("图片路径超出了文档目录。");
            string current = Path.GetDirectoryName(full);
            while (current.Length >= root.TrimEnd(Path.DirectorySeparatorChar).Length) {
                if (Directory.Exists(current) && (File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) throw new IOException("图片目录不能是符号链接。");
                current = Path.GetDirectoryName(current);
                if (current == null) break;
            }
            if (File.Exists(full) && (File.GetAttributes(full) & FileAttributes.ReparsePoint) != 0) throw new IOException("图片不能是符号链接。");
            return full;
        }

        public string ResolveImagePath(string reference) {
            if (String.IsNullOrWhiteSpace(reference)) throw new IOException("图片路径为空。");
            string path;
            if (reference.StartsWith("file:", StringComparison.OrdinalIgnoreCase)) {
                Uri uri;
                if (!Uri.TryCreate(reference, UriKind.Absolute, out uri) || !uri.IsFile || uri.IsUnc) throw new IOException("不自动访问网络图片路径。");
                path = uri.LocalPath;
            } else path = Uri.UnescapeDataString(reference).Replace('/', Path.DirectorySeparatorChar);
            if (path.StartsWith(@"\\", StringComparison.Ordinal)) throw new IOException("不自动访问网络共享或设备图片路径，请先将图片复制到本机。");
            int colon = path.IndexOf(':');
            if (colon >= 0 && (colon != 1 || !Char.IsLetter(path[0]) || path.Length < 3 || path[2] != Path.DirectorySeparatorChar || path.IndexOf(':', 2) >= 0)) throw new IOException("仅支持相对或绝对本地图片路径。");
            if (path.StartsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal)) path = Path.Combine(Path.GetPathRoot(RawSourceDirectory), path.TrimStart(Path.DirectorySeparatorChar));
            return Path.GetFullPath(Path.IsPathRooted(path) ? path : Path.Combine(RawSourceDirectory, path));
        }

        public object ImportImage(string base64, string mime, string folderMode = null) {
            if (base64.Length > 36 * 1024 * 1024) throw new IOException("图片不能超过 25 MB。");
            var extensions = new Dictionary<string, string> { { "image/png", ".png" }, { "image/jpeg", ".jpg" }, { "image/webp", ".webp" }, { "image/gif", ".gif" }, { "image/bmp", ".bmp" } };
            if (!extensions.ContainsKey(mime)) throw new IOException("不支持的图片格式。");
            byte[] bytes = Convert.FromBase64String(base64);
            if (bytes.Length < 12 || bytes.Length > 25 * 1024 * 1024) throw new IOException("图片数据无效或过大。");
            bool valid = mime == "image/png" ? bytes[0] == 137 && bytes[1] == 80 && bytes[2] == 78 && bytes[3] == 71 :
                mime == "image/jpeg" ? bytes[0] == 255 && bytes[1] == 216 :
                mime == "image/gif" ? Encoding.ASCII.GetString(bytes, 0, 3) == "GIF" :
                mime == "image/bmp" ? bytes[0] == 66 && bytes[1] == 77 :
                Encoding.ASCII.GetString(bytes, 0, 4) == "RIFF" && Encoding.ASCII.GetString(bytes, 8, 4) == "WEBP";
            if (!valid) throw new IOException("图片内容与格式不一致。");
            string folder = ResolveManagedAssetFolderName(folderMode, CurrentPath);
            string relative = folder + "/" + Hash(bytes).Substring(0, 24) + extensions[mime];
            string destination = ResolveAsset(SourceDirectory, relative);
            if (!File.Exists(destination)) AtomicWrite(destination, bytes);
            return new { path = relative };
        }

        public string FormatReboundImageReference(string selectedFilePath) {
            if (String.IsNullOrWhiteSpace(selectedFilePath)) throw new IOException("图片路径为空。");
            string fullTarget = Path.GetFullPath(selectedFilePath);
            if (!File.Exists(fullTarget)) throw new FileNotFoundException("所选图片文件不存在。", fullTarget);
            string ext = Path.GetExtension(fullTarget).ToLowerInvariant();
            var allowed = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg" };
            if (!allowed.Contains(ext)) throw new IOException("不支持的图片格式：" + ext);
            string baseDir = Path.GetFullPath(RawSourceDirectory).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string rootBase = Path.GetPathRoot(baseDir);
            string rootTarget = Path.GetPathRoot(fullTarget);
            if (!String.IsNullOrWhiteSpace(CurrentPath) && String.Equals(rootBase, rootTarget, StringComparison.OrdinalIgnoreCase)) {
                var baseUri = new Uri(baseDir);
                var targetUri = new Uri(fullTarget);
                string rel = Uri.UnescapeDataString(baseUri.MakeRelativeUri(targetUri).ToString());
                if (!String.IsNullOrWhiteSpace(rel) && !rel.StartsWith("../../../", StringComparison.Ordinal)) {
                    return rel.Replace(" ", "%20");
                }
            }
            return fullTarget.Replace('\\', '/').Replace(" ", "%20");
        }

        public object ReadImage(string relative) {
            string path = ResolveImagePath(relative);
            var types = new Dictionary<string, string> { { ".png", "image/png" }, { ".jpg", "image/jpeg" }, { ".jpeg", "image/jpeg" }, { ".gif", "image/gif" }, { ".webp", "image/webp" }, { ".bmp", "image/bmp" }, { ".svg", "image/svg+xml" } };
            string extension = Path.GetExtension(path).ToLowerInvariant();
            string display = Uri.UnescapeDataString(relative);
            if (!types.ContainsKey(extension)) throw new IOException("不支持的图片格式：" + display + "。支持 PNG、JPEG、GIF、WebP、BMP 和 SVG。");
            if (!File.Exists(path)) throw new IOException("图片文件不存在：" + display);
            if (new FileInfo(path).Length > 32 * 1024 * 1024) throw new IOException("图片超过 32 MB：" + display);
            return new { mime = types[extension], data = Convert.ToBase64String(File.ReadAllBytes(path)) };
        }

        public Dictionary<string, object> Save(string path, string text, IDictionary<string, object> annotations, IEnumerable<string> resources) {
            path = Path.GetFullPath(path);
            bool same = String.Equals(path, CurrentPath, StringComparison.OrdinalIgnoreCase);
            string expected = same ? CurrentStamp : Stamp(path);
            if (same && Stamp(path) != expected) throw new IOException("磁盘文件已被修改或删除。请另存为，或重新打开文件后比较。");
            string destinationDirectory = Path.GetDirectoryName(path);
            if (!String.Equals(RawSourceDirectory, destinationDirectory, StringComparison.OrdinalIgnoreCase)) {
                foreach (string resource in resources.Distinct()) {
                    if (String.IsNullOrEmpty(resource) || resource.StartsWith("data:", StringComparison.OrdinalIgnoreCase) || resource.Contains("://")) continue;
                    string original = ResolveImagePath(resource);
                    if (!File.Exists(original)) continue;
                    string destination;
                    try { destination = ResolveAsset(destinationDirectory, resource); }
                    catch (IOException) {
                        string referenced = Path.GetFullPath(Path.Combine(destinationDirectory, Uri.UnescapeDataString(resource).Replace('/', Path.DirectorySeparatorChar)));
                        if (String.Equals(original, referenced, StringComparison.OrdinalIgnoreCase)) continue;
                        throw new IOException("另存位置改变了父目录图片的相对路径，请保持资料目录结构；未向目标目录外复制图片。");
                    }
                    byte[] bytes = File.ReadAllBytes(original);
                    if (File.Exists(destination) && Hash(File.ReadAllBytes(destination)) != Hash(bytes)) throw new IOException("目标目录中存在不同内容的同名图片，请选择其他保存目录。");
                    if (!File.Exists(destination)) AtomicWrite(destination, bytes);
                }
            }
            if (Stamp(path) != expected) throw new IOException("保存前发现文件已变化，未覆盖磁盘内容。");
            string diskText = LineEnding == "\r\n" ? text.Replace("\r\n", "\n").Replace("\n", "\r\n") : text;
            byte[] contents = new UTF8Encoding(HasBom).GetBytes(diskText);
            if (HasBom) contents = new byte[] { 239, 187, 191 }.Concat(contents).ToArray();
            if (contents.Length > 24 * 1024 * 1024) throw new IOException("保存后的MD超过24MiB上限，请减少内容、压缩图片或关闭内嵌模式。");
            AtomicWrite(path, contents, true);
            CurrentPath = path;
            CurrentStamp = Hash(contents);
            string hash = (!HasBom && LineEnding != "\r\n") ? CurrentStamp : TextHash(text);
            annotations["textHash"] = hash;
            AtomicWrite(path + ".inklet.json", Utf8.GetBytes(Json.Serialize(annotations)), true);
            try { SnapshotHistory.Record(History.DirectoryPath, path, text, "保存版本"); } catch { }
            ClearRecovery();
            return new Dictionary<string, object> {
                { "name", Path.GetFileName(path) },
                { "path", path },
                { "hash", hash }
            };
        }

        public void SaveRecovery(IDictionary<string, object> payload) {
            payload = new Dictionary<string, object>(payload);
            payload["assetDirectory"] = RawSourceDirectory;
            payload["lineEnding"] = LineEnding;
            payload["hasBom"] = HasBom;
            string data = Json.Serialize(payload);
            var envelope = new { format = "InkletRecoveryV1", data = data, checksum = TextHash(data) };
            AtomicWrite(Path.Combine(DataDirectory, "recovery.json"), Utf8.GetBytes(Json.Serialize(envelope)), true);
            string journal = Path.Combine(DataDirectory, "recovery.jsonl");
            if (File.Exists(journal)) File.Delete(journal);
            recoveryState = new Dictionary<string, object>(payload);
            journalRecords = 0;
            journalIncomplete = false;
        }

        private Dictionary<string, object> ApplyRecoveryDelta(Dictionary<string, object> previous, IDictionary<string, object> delta) {
            if (previous == null || !previous.ContainsKey("documentId") || !delta.ContainsKey("documentId") || Convert.ToString(previous["documentId"]) != Convert.ToString(delta["documentId"])) return null;
            if (!previous.ContainsKey("revision") || !delta.ContainsKey("baseRevision") || Convert.ToInt64(previous["revision"]) != Convert.ToInt64(delta["baseRevision"])) return null;
            if (Convert.ToInt64(delta["revision"]) <= Convert.ToInt64(delta["baseRevision"])) return null;
            var change = (IDictionary<string, object>)delta["change"];
            string text = Convert.ToString(previous["text"]);
            int from = Convert.ToInt32(change["from"]);
            int to = Convert.ToInt32(change["to"]);
            string insert = Convert.ToString(change["insert"]);
            if (from < 0 || to < from || to > text.Length) return null;
            var next = new Dictionary<string, object>(previous);
            next["text"] = text.Substring(0, from) + insert + text.Substring(to);
            foreach (string key in new[] { "revision", "annotations", "name", "path", "hash", "assetDirectory", "lineEnding", "hasBom" }) {
                if (delta.ContainsKey(key)) next[key] = delta[key];
            }
            return next;
        }

        public object AppendRecovery(IDictionary<string, object> payload) {
            if (recoveryState == null) recoveryState = Recovery() as Dictionary<string, object>;
            payload = new Dictionary<string, object>(payload);
            payload["assetDirectory"] = RawSourceDirectory;
            payload["lineEnding"] = LineEnding;
            payload["hasBom"] = HasBom;
            var next = ApplyRecoveryDelta(recoveryState, payload);
            if (next == null) return new { needsSnapshot = true };
            string journal = Path.Combine(DataDirectory, "recovery.jsonl");
            if (journalIncomplete || journalRecords >= 100 || (File.Exists(journal) && new FileInfo(journal).Length > 4 * 1024 * 1024)) {
                SaveRecovery(next);
            } else {
                Directory.CreateDirectory(DataDirectory);
                string data = Json.Serialize(payload);
                byte[] bytes = Utf8.GetBytes(Json.Serialize(new { data = data, checksum = TextHash(data) }) + "\n");
                using (var stream = new FileStream(journal, FileMode.Append, FileAccess.Write, FileShare.Read, 4096, FileOptions.WriteThrough)) {
                    stream.Write(bytes, 0, bytes.Length);
                    stream.Flush(true);
                }
                recoveryState = next;
                journalRecords++;
            }
            return new { persisted = true, documentId = payload["documentId"], revision = payload["revision"] };
        }
        public object Recovery() {
            string[] candidates = { Path.Combine(DataDirectory, "recovery.json"), Path.Combine(DataDirectory, ".inklet-backups", "recovery.json.bak") };
            foreach (string path in candidates) {
                if (!File.Exists(path)) continue;
                try {
                    var stored = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path, Utf8));
                    if (stored.ContainsKey("format")) {
                        if (Convert.ToString(stored["format"]) != "InkletRecoveryV1") continue;
                        string data = Convert.ToString(stored["data"]);
                        if (TextHash(data) != Convert.ToString(stored["checksum"])) continue;
                        stored = Json.Deserialize<Dictionary<string, object>>(data);
                    }
                    if (!stored.ContainsKey("text") || !(stored["text"] is string)) continue;
                    if (path == candidates[1]) stored["recoveredPreviousSnapshot"] = true;
                    string journal = Path.Combine(DataDirectory, "recovery.jsonl");
                    journalIncomplete = false;
                    journalRecords = 0;
                    if (File.Exists(journal)) {
                        using (var reader = new StreamReader(journal, Utf8)) {
                            string line;
                            while ((line = reader.ReadLine()) != null) {
                                try {
                                    var frame = Json.Deserialize<Dictionary<string, object>>(line);
                                    string data = Convert.ToString(frame["data"]);
                                    if (TextHash(data) != Convert.ToString(frame["checksum"])) throw new IOException();
                                    var delta = Json.Deserialize<Dictionary<string, object>>(data);
                                    if (stored.ContainsKey("documentId") && Convert.ToString(stored["documentId"]) == Convert.ToString(delta["documentId"]) && Convert.ToInt64(delta["revision"]) <= Convert.ToInt64(stored["revision"])) continue;
                                    var next = ApplyRecoveryDelta(stored, delta);
                                    if (next == null) throw new IOException();
                                    stored = next;
                                    journalRecords++;
                                } catch { journalIncomplete = true; break; }
                            }
                        }
                    }
                    if (journalIncomplete) stored["recoveredPartialJournal"] = true;
                    recoveryState = stored;
                    return stored;
                } catch { }
            }
            return null;
        }
        public void ClearRecovery() {
            foreach (string path in new[] { Path.Combine(DataDirectory, "recovery.json"), Path.Combine(DataDirectory, ".inklet-backups", "recovery.json.bak"), Path.Combine(DataDirectory, "recovery.jsonl") }) {
                if (File.Exists(path)) File.Delete(path);
            }
            recoveryState = null;
            journalRecords = 0;
            journalIncomplete = false;
        }
        public void ReleaseRecoveryCache() { recoveryState = null; pendingExternal = null; }
        public void Recover(IDictionary<string, object> recovery) {
            object value;
            CurrentPath = null;
            CurrentStamp = null;
            string originalPath = recovery.TryGetValue("path", out value) ? value as string : null;
            if (!String.IsNullOrEmpty(originalPath) && File.Exists(originalPath)) {
                var opened = Open(originalPath);
                string expectedHash = recovery.TryGetValue("hash", out value) ? value as string : null;
                if (expectedHash != Convert.ToString(opened["hash"])) {
                    CurrentPath = null;
                    CurrentStamp = null;
                }
            }
            if (recovery.TryGetValue("assetDirectory", out value) && value is string && Directory.Exists((string)value)) draftDirectory = (string)value;
            if (recovery.TryGetValue("lineEnding", out value)) LineEnding = Convert.ToString(value) == "\r\n" ? "\r\n" : "\n";
            if (recovery.TryGetValue("hasBom", out value) && value is bool) HasBom = (bool)value;
        }
        public static string ResolveManagedAssetFolderName(string folderMode, string documentPath) {
            if (String.Equals(folderMode, "assets", StringComparison.OrdinalIgnoreCase)) return "assets";
            if (String.Equals(folderMode, "doc-assets", StringComparison.OrdinalIgnoreCase)) {
                string baseName = String.IsNullOrEmpty(documentPath) ? "assets" : Path.GetFileNameWithoutExtension(documentPath);
                char[] invalid = Path.GetInvalidFileNameChars();
                string safeName = new string((baseName ?? "assets").Where(ch => !invalid.Contains(ch)).ToArray()).Trim();
                return String.IsNullOrEmpty(safeName) ? "assets" : (safeName + ".assets");
            }
            return ".inklet-assets";
        }

        private static readonly HashSet<string> SupportedAssetExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
            ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg"
        };

        public Dictionary<string, object> ScanOrphanAssets(string folderMode, IEnumerable<string> activeReferences, IDictionary<string, string> unsavedOpenDocsByPath = null) {
            if (String.IsNullOrEmpty(CurrentPath) || !File.Exists(CurrentPath)) {
                throw new IOException("请先保存当前 Markdown 文档，再执行资源目录扫描。");
            }
            string docDir = Path.GetDirectoryName(CurrentPath);
            string folderName = ResolveManagedAssetFolderName(folderMode, CurrentPath);
            string assetDir = ResolveAsset(docDir, folderName);
            if (!Directory.Exists(assetDir)) {
                return new Dictionary<string, object> {
                    { "folder", folderName },
                    { "totalFiles", 0 },
                    { "referencedCount", 0 },
                    { "orphanCount", 0 },
                    { "orphanBytes", 0L },
                    { "orphans", new object[0] }
                };
            }
            var referencedFullPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (activeReferences != null) {
                foreach (string rawRef in activeReferences) {
                    if (String.IsNullOrWhiteSpace(rawRef)) continue;
                    try {
                        string resolved = ResolveImagePath(rawRef.Trim());
                        referencedFullPaths.Add(resolved);
                    } catch { }
                }
            }
            var siblingRawContents = new List<string>();
            var markdownExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { ".md", ".markdown", ".mdown", ".mkd", ".txt" };
            foreach (string siblingFile in Directory.GetFiles(docDir)) {
                if (String.Equals(siblingFile, CurrentPath, StringComparison.OrdinalIgnoreCase)) continue;
                if (!markdownExtensions.Contains(Path.GetExtension(siblingFile))) continue;
                try {
                    string content = null;
                    if (unsavedOpenDocsByPath != null) {
                        foreach (var kv in unsavedOpenDocsByPath) {
                            if (String.Equals(kv.Key, siblingFile, StringComparison.OrdinalIgnoreCase)) {
                                content = kv.Value;
                                break;
                            }
                        }
                    }
                    if (content == null) {
                        var fi = new FileInfo(siblingFile);
                        if (fi.Length <= 16 * 1024 * 1024) content = File.ReadAllText(siblingFile, Encoding.UTF8);
                    }
                    if (!String.IsNullOrEmpty(content)) {
                        siblingRawContents.Add(content);
                        try { siblingRawContents.Add(Uri.UnescapeDataString(content)); } catch { }
                    }
                } catch { }
            }

            var orphans = new List<object>();
            int totalFiles = 0;
            int referencedCount = 0;
            long orphanBytes = 0;
            string normalizedDocDir = Path.GetFullPath(docDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;

            foreach (string file in Directory.GetFiles(assetDir)) {
                string ext = Path.GetExtension(file);
                if (!SupportedAssetExtensions.Contains(ext)) continue;
                var info = new FileInfo(file);
                if ((info.Attributes & FileAttributes.ReparsePoint) != 0) continue;
                totalFiles++;
                string fullFile = Path.GetFullPath(file);
                string relPath = fullFile.Substring(normalizedDocDir.Length).Replace(Path.DirectorySeparatorChar, '/');
                string fileName = Path.GetFileName(fullFile);

                bool isReferenced = referencedFullPaths.Contains(fullFile);
                if (!isReferenced && siblingRawContents.Count > 0) {
                    foreach (string sibContent in siblingRawContents) {
                        if (sibContent.IndexOf(relPath, StringComparison.OrdinalIgnoreCase) >= 0 ||
                            sibContent.IndexOf(fileName, StringComparison.OrdinalIgnoreCase) >= 0) {
                            isReferenced = true;
                            break;
                        }
                    }
                }
                if (isReferenced) {
                    referencedCount++;
                } else {
                    orphanBytes += info.Length;
                    orphans.Add(new Dictionary<string, object> {
                        { "path", relPath },
                        { "name", fileName },
                        { "size", info.Length }
                    });
                }
            }

            return new Dictionary<string, object> {
                { "folder", folderName },
                { "totalFiles", totalFiles },
                { "referencedCount", referencedCount },
                { "orphanCount", orphans.Count },
                { "orphanBytes", orphanBytes },
                { "orphans", orphans.ToArray() }
            };
        }

        public Dictionary<string, object> DeleteOrphanAssets(string folderMode, IEnumerable<string> relativePathsToDelete) {
            if (String.IsNullOrEmpty(CurrentPath) || !File.Exists(CurrentPath)) {
                throw new IOException("请先保存当前 Markdown 文档，再执行资源清理。");
            }
            string docDir = Path.GetDirectoryName(CurrentPath);
            string folderName = ResolveManagedAssetFolderName(folderMode, CurrentPath);
            string assetDir = ResolveAsset(docDir, folderName);
            string assetDirPrefix = Path.GetFullPath(assetDir).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            int deletedCount = 0;
            long freedBytes = 0;
            var deletedPaths = new List<string>();

            if (Directory.Exists(assetDir) && relativePathsToDelete != null) {
                foreach (string rel in relativePathsToDelete) {
                    if (String.IsNullOrWhiteSpace(rel)) continue;
                    string full = ResolveAsset(docDir, rel);
                    if (!full.StartsWith(assetDirPrefix, StringComparison.OrdinalIgnoreCase)) {
                        throw new IOException("仅允许清理当前归档目录内的未引用图片资源：" + rel);
                    }
                    if (!SupportedAssetExtensions.Contains(Path.GetExtension(full))) {
                        throw new IOException("不允许删除非图片类型文件：" + rel);
                    }
                    if (File.Exists(full)) {
                        var fi = new FileInfo(full);
                        if ((fi.Attributes & FileAttributes.ReparsePoint) != 0) continue;
                        long len = fi.Length;
                        File.Delete(full);
                        deletedCount++;
                        freedBytes += len;
                        deletedPaths.Add(rel.Replace('\\', '/'));
                    }
                }
                try {
                    if (!Directory.EnumerateFileSystemEntries(assetDir).Any()) Directory.Delete(assetDir, false);
                } catch { }
            }
            return new Dictionary<string, object> {
                { "folder", folderName },
                { "deletedCount", deletedCount },
                { "freedBytes", freedBytes },
                { "deletedPaths", deletedPaths.ToArray() }
            };
        }

        public void CleanupOrphanDrafts() {
            string draftsRoot = Path.Combine(DataDirectory, "drafts");
            if (!Directory.Exists(draftsRoot)) return;
            try {
                foreach (string folder in Directory.GetDirectories(draftsRoot)) {
                    if (String.Equals(folder, draftDirectory, StringComparison.OrdinalIgnoreCase)) continue;
                    try {
                        if (!Directory.EnumerateFileSystemEntries(folder).Any()) Directory.Delete(folder, false);
                    } catch { }
                }
            } catch { }
        }
    }
}