using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;

namespace Inklet {
    public sealed class WorkspaceDocument {
        public string Id, Path, Name;
        public bool Dirty, Loaded, Recovered;
        internal string Owner, IncomingOwner;
        internal FileStore Store;
        public object Info() { return new { id = Id, path = Path, name = Name, dirty = Dirty, recovered = Recovered }; }
    }

    public sealed class WorkspaceStore {
        private readonly FileStore host;
        private readonly string directory;
        private readonly Dictionary<string, WorkspaceDocument> documents = new Dictionary<string, WorkspaceDocument>();
        private readonly string owner;
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        public WorkspaceStore(FileStore hostStore) {
            host = hostStore;
            directory = Path.Combine(host.DataDirectory, "workspace");
            Directory.CreateDirectory(directory);
            string manifest = Path.Combine(directory, "index.json");
            if (!File.Exists(manifest)) return;
            var index = host.Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(manifest, Utf8));
            if (Convert.ToInt32(index["version"]) != 1) throw new IOException("工作空间记录版本不支持，原恢复数据已保留。");
            foreach (Dictionary<string, object> item in (IEnumerable)index["documents"]) {
                string id = Convert.ToString(item["id"]);
                ValidateId(id);
                string folder = Path.Combine(directory, id);
                if (!File.Exists(Path.Combine(folder, "recovery.json")) && !File.Exists(Path.Combine(folder, ".inklet-backups", "recovery.json.bak"))) continue;
                documents[id] = new WorkspaceDocument { Id = id, Path = item["path"] as string, Name = Convert.ToString(item["name"]), Dirty = true, Recovered = true };
            }
        }
        private static void ValidateId(string id) {
            Guid parsed;
            if (id == null || id.Length != 32 || !Guid.TryParseExact(id, "N", out parsed)) throw new IOException("文档身份无效。");
        }
        private WorkspaceStore(WorkspaceStore shared, string windowId) {
            host = shared.host; directory = shared.directory; documents = shared.documents; owner = windowId;
        }
        public WorkspaceStore ForWindow(string windowId) {
            ValidateId(windowId);
            return new WorkspaceStore(this, windowId);
        }
        private bool Visible(WorkspaceDocument item) { return owner == null || item.Owner == owner || item.IncomingOwner == owner; }
        public WorkspaceDocument[] Documents { get { return documents.Values.Where(Visible).ToArray(); } }
        public object[] List() { return Documents.Select(item => item.Info()).ToArray(); }
        public void ClaimRecovered() {
            if (owner == null) return;
            foreach (var item in documents.Values.Where(item => item.Owner == null)) item.Owner = owner;
        }
        public WorkspaceDocument FindPath(string path) {
            string full = Path.GetFullPath(path);
            return documents.Values.FirstOrDefault(item => String.Equals(item.Path, full, StringComparison.OrdinalIgnoreCase));
        }
        public string OwnerOf(string id) { return Get(id).Owner; }
        public WorkspaceDocument Get(string id) {
            WorkspaceDocument item;
            if (id == null || !documents.TryGetValue(id, out item) || !Visible(item)) throw new IOException("文档已关闭或不属于当前窗口。");
            return item;
        }
        public void EnsureWritable(string id) {
            var item = Get(id);
            if (item.IncomingOwner != null) throw new IOException("文档正在移交窗口，请稍后再试。");
            if (owner != null && item.Owner != owner) throw new IOException("当前窗口不能修改此文档。");
        }
        public void StageMove(string id, WorkspaceStore destination) {
            EnsureWritable(id);
            if (!Object.ReferenceEquals(documents, destination.documents) || destination.owner == null || destination.owner == owner) throw new IOException("目标窗口无效。");
            Get(id).IncomingOwner = destination.owner;
        }
        public void CommitMove(string id, WorkspaceStore destination) {
            var item = Get(id);
            if (!Object.ReferenceEquals(documents, destination.documents) || item.IncomingOwner != destination.owner) throw new IOException("文档移交状态已失效。");
            item.Owner = destination.owner; item.IncomingOwner = null;
        }
        public void CancelMove(string id, WorkspaceStore destination) {
            var item = Get(id);
            if (Object.ReferenceEquals(documents, destination.documents) && item.IncomingOwner == destination.owner) item.IncomingOwner = null;
        }
        public FileStore Store(string id) {
            var item = Get(id);
            if (item.Store == null) item.Store = new FileStore(Path.Combine(directory, id), host.DataDirectory, true, host.History);
            return item.Store;
        }
        private void WriteIndex(IEnumerable<WorkspaceDocument> entries) {
            FileStore.AtomicWrite(Path.Combine(directory, "index.json"), Utf8.GetBytes(host.Json.Serialize(new { version = 1, documents = entries.Select(item => item.Info()).ToArray() })), true);
        }
        public WorkspaceDocument Add(string path) {
            if (path != null) {
                path = Path.GetFullPath(path);
                var existing = documents.Values.FirstOrDefault(item => String.Equals(item.Path, path, StringComparison.OrdinalIgnoreCase));
                if (existing != null) {
                    if (!Visible(existing)) throw new IOException("文件已在其他窗口打开。");
                    return existing;
                }
                var info = new FileInfo(path);
                if (!info.Exists) throw new FileNotFoundException("文件不存在。", path);
                if (info.Length > 24 * 1024 * 1024) throw new IOException("当前版本支持不超过 24 MB 的 Markdown 文件。");
            }
            var document = new WorkspaceDocument { Id = Guid.NewGuid().ToString("N"), Path = path, Name = path == null ? "未命名.md" : Path.GetFileName(path), Owner = owner };
            documents.Add(document.Id, document);
            try { WriteIndex(documents.Values); } catch { documents.Remove(document.Id); throw; }
            return document;
        }
        public Dictionary<string, object> Load(string id) {
            var item = Get(id);
            if (item.Loaded && item.Dirty && !item.Recovered) throw new IOException("文档已有未保存内容，请恢复已有会话。");
            Dictionary<string, object> data;
            if (item.Recovered) {
                var file = Store(id);
                var recovery = file.Recovery() as Dictionary<string, object>;
                if (recovery == null) throw new IOException("恢复副本无法读取，原数据已保留。");
                file.Recover(recovery);
                item.Path = file.CurrentPath;
                recovery["path"] = item.Path; recovery["id"] = id; recovery["restored"] = true;
                data = recovery;
            } else if (item.Path == null) {
                data = new Dictionary<string, object> {
                    { "id", id },
                    { "name", item.Name },
                    { "path", null },
                    { "text", "" }
                };
            } else {
                var file = Store(id);
                var opened = file.Open(item.Path);
                opened["id"] = id;
                data = opened;
            }
            item.Loaded = true;
            return data;
        }
        public void MarkDirty(string id, bool dirty) {
            EnsureWritable(id);
            var item = Get(id);
            if (item.Dirty == dirty) return;
            bool previous = item.Dirty;
            item.Dirty = dirty;
            try { WriteIndex(documents.Values); } catch { item.Dirty = previous; throw; }
        }
        public void ValidateDestination(string id, string path) {
            EnsureWritable(id);
            path = Path.GetFullPath(path);
            if (documents.Values.Any(item => item.Id != id && String.Equals(item.Path, path, StringComparison.OrdinalIgnoreCase))) throw new IOException("目标文件已在工作空间打开，请先切换到该文件处理，或选择其他文件名。");
        }
        public Dictionary<string, object> Save(string id, string path, string text, IDictionary<string, object> annotations, IEnumerable<string> resources) {
            ValidateDestination(id, path);
            var saved = Store(id).Save(path, text, annotations, resources);
            var item = Get(id);
            item.Path = Convert.ToString(saved["path"]); item.Name = Convert.ToString(saved["name"]); item.Dirty = false; item.Recovered = false;
            WriteIndex(documents.Values);
            saved["documentId"] = id;
            return saved;
        }
        public object SaveSession(string id, Dictionary<string, object> snapshot) {
            EnsureWritable(id);
            if (Convert.ToString(snapshot["documentId"]) != id || Convert.ToInt32(snapshot["version"]) != 1) throw new IOException("会话与文档不匹配。");
            var session = (Dictionary<string, object>)snapshot["session"];
            var info = (Dictionary<string, object>)snapshot["info"];
            long revision = Convert.ToInt64(session["revision"]);
            bool dirty = Convert.ToInt64(snapshot["savedRevision"]) != revision;
            string json = host.Json.Serialize(snapshot);
            byte[] bytes = Utf8.GetBytes(host.Json.Serialize(new { version = 1, data = json, checksum = FileStore.TextHash(json) }));
            string destination = Path.Combine(Store(id).DataDirectory, "session.json");
            long total = Directory.GetFiles(directory, "session.json", SearchOption.AllDirectories).Where(path => path != destination).Sum(path => new FileInfo(path).Length);
            if (bytes.Length > 64 * 1024 * 1024 || total + bytes.Length > 512L * 1024 * 1024) throw new IOException("文档缓存已达到保护上限，请保存并关闭部分文件后再试；当前内容未释放。");
            FileStore.AtomicWrite(destination, bytes);
            if (dirty) Store(id).SaveRecovery(new Dictionary<string, object> {
                { "documentId", id }, { "revision", revision }, { "text", session["source"] },
                { "name", info["name"] }, { "path", info["path"] }, { "hash", info["hash"] },
                { "annotations", snapshot.ContainsKey("annotations") ? snapshot["annotations"] : null }
            });
            MarkDirty(id, dirty);
            Store(id).ReleaseRecoveryCache();
            return new { persisted = true, documentId = id, revision = revision };
        }
        public object ReadSession(string id) {
            Get(id);
            string path = Path.Combine(Store(id).DataDirectory, "session.json");
            if (!File.Exists(path)) throw new IOException("文档缓存不存在，未覆盖当前文档。");
            var envelope = host.Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path, Utf8));
            string json = Convert.ToString(envelope["data"]);
            if (FileStore.TextHash(json) != Convert.ToString(envelope["checksum"])) throw new IOException("文档缓存校验失败，原数据已保留。");
            var snapshot = host.Json.Deserialize<Dictionary<string, object>>(json);
            if (Convert.ToString(snapshot["documentId"]) != id) throw new IOException("文档缓存身份不匹配。");
            return snapshot;
        }
        public void Close(string[] ids, bool discard) {
            foreach (string id in ids) {
                EnsureWritable(id);
                if (Get(id).Dirty && !discard) throw new IOException("仍有未保存文档，关闭已取消。");
            }
            var selected = new HashSet<string>(ids);
            WriteIndex(documents.Values.Where(item => !selected.Contains(item.Id)));
            foreach (string id in ids) {
                documents.Remove(id);
                string docFolder = Path.Combine(directory, id);
                if (Directory.Exists(docFolder)) {
                    try { Directory.Delete(docFolder, true); } catch (DirectoryNotFoundException) { } catch (IOException) { } catch (UnauthorizedAccessException) { }
                }
            }
        }
        public void CleanupOrphanFolders() {
            if (!Directory.Exists(directory)) return;
            var activeIds = new HashSet<string>(documents.Keys, StringComparer.OrdinalIgnoreCase);
            try {
                foreach (string folder in Directory.GetDirectories(directory)) {
                    string name = Path.GetFileName(folder);
                    if (activeIds.Contains(name)) continue;
                    if (File.Exists(Path.Combine(folder, "recovery.json")) || File.Exists(Path.Combine(folder, ".inklet-backups", "recovery.json.bak"))) continue;
                    try { Directory.Delete(folder, true); } catch { }
                }
            } catch { }
        }
        public WorkspaceDocument ImportLegacyRecovery() {
            var recovery = host.Recovery() as Dictionary<string, object>;
            if (recovery == null) return null;
            var item = Add(null);
            item.Name = recovery.ContainsKey("name") ? Convert.ToString(recovery["name"]) : "未命名.md";
            item.Path = recovery.ContainsKey("path") ? recovery["path"] as string : null;
            recovery["documentId"] = item.Id;
            Store(item.Id).Recover(recovery);
            Store(item.Id).SaveRecovery(recovery);
            MarkDirty(item.Id, true); item.Recovered = true;
            host.ClearRecovery();
            return item;
        }
        public object[] RelocatePath(string oldPath, string newPath) {
            if (String.IsNullOrWhiteSpace(oldPath) || String.IsNullOrWhiteSpace(newPath)) return new object[0];
            string sourceFull = Path.GetFullPath(oldPath);
            string targetFull = Path.GetFullPath(newPath);
            string sourcePrefix = sourceFull.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string targetPrefix = targetFull.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            var updated = new List<object>();
            foreach (var item in documents.Values) {
                if (String.IsNullOrEmpty(item.Path)) continue;
                string updatedPath = null;
                if (String.Equals(item.Path, sourceFull, StringComparison.OrdinalIgnoreCase)) updatedPath = targetFull;
                else if (item.Path.StartsWith(sourcePrefix, StringComparison.OrdinalIgnoreCase)) updatedPath = targetPrefix + item.Path.Substring(sourcePrefix.Length);
                if (updatedPath == null) continue;
                string oldDocPath = item.Path;
                item.Path = updatedPath;
                item.Name = Path.GetFileName(updatedPath);
                if (item.Store != null) item.Store.RelocatePath(updatedPath);
                try { AnnotationStore.Relocate(host.History.DirectoryPath, oldDocPath, updatedPath); } catch { }
                updated.Add(item.Info());
            }
            if (updated.Count > 0) WriteIndex(documents.Values);
            return updated.ToArray();
        }
        public string[] FindOpenIdsUnder(string targetPath) {
            if (String.IsNullOrWhiteSpace(targetPath)) return new string[0];
            string full = Path.GetFullPath(targetPath);
            string prefix = full.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            return documents.Values
                .Where(item => Visible(item) && !String.IsNullOrEmpty(item.Path) &&
                    (String.Equals(item.Path, full, StringComparison.OrdinalIgnoreCase) ||
                     item.Path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)))
                .Select(item => item.Id)
                .ToArray();
        }
    }

    public static class FolderExplorer {
        private static readonly HashSet<string> IgnoredDirectories = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
            ".git", ".svn", ".hg", "node_modules", ".vs", ".idea", "bin", "obj", "dist", "build", ".inklet-backups", "__pycache__", ".venv", "venv"
        };
        private static readonly HashSet<string> MarkdownExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
            ".md", ".markdown", ".mdown", ".mkd", ".txt"
        };
        private static readonly UTF8Encoding Utf8NoBom = new UTF8Encoding(false, true);

        public static string NormalizeRoot(string rootPath) {
            if (String.IsNullOrWhiteSpace(rootPath)) throw new IOException("文件夹路径为空。");
            if (rootPath.StartsWith(@"\\", StringComparison.Ordinal)) throw new IOException("暂不支持网络共享路径，请选择本机文件夹。");
            string full = Path.GetFullPath(rootPath).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            if (full.Length == 2 && full[1] == ':') full += Path.DirectorySeparatorChar;
            if (!Directory.Exists(full)) throw new DirectoryNotFoundException("所选文件夹不存在。");
            return full;
        }

        public static string EnsureWithinRoot(string rootPath, string candidatePath, bool allowRootItself = false) {
            string normalizedRoot = NormalizeRoot(rootPath);
            if (String.IsNullOrWhiteSpace(candidatePath)) {
                if (allowRootItself) return normalizedRoot;
                throw new IOException("目标路径不能为空。");
            }
            string full = Path.GetFullPath(Path.IsPathRooted(candidatePath) ? candidatePath : Path.Combine(normalizedRoot, candidatePath))
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            if (full.Length == 2 && full[1] == ':') full += Path.DirectorySeparatorChar;
            if (String.Equals(full, normalizedRoot, StringComparison.OrdinalIgnoreCase)) {
                if (allowRootItself) return normalizedRoot;
                throw new IOException("不能直接修改或删除工作区根文件夹。");
            }
            string rootPrefix = normalizedRoot.EndsWith(Path.DirectorySeparatorChar.ToString(), StringComparison.Ordinal)
                ? normalizedRoot
                : normalizedRoot + Path.DirectorySeparatorChar;
            if (!full.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase)) {
                throw new IOException("目标路径超出了当前打开的文件夹范围。");
            }
            string check = Directory.Exists(full) ? full : Path.GetDirectoryName(full);
            while (!String.IsNullOrEmpty(check) && check.Length >= normalizedRoot.Length) {
                if (Directory.Exists(check)) {
                    var attrs = File.GetAttributes(check);
                    if ((attrs & FileAttributes.ReparsePoint) != 0 && !String.Equals(check, normalizedRoot, StringComparison.OrdinalIgnoreCase)) {
                        throw new IOException("不允许访问文件夹内的符号链接或挂载点。");
                    }
                }
                if (String.Equals(check, normalizedRoot, StringComparison.OrdinalIgnoreCase)) break;
                check = Path.GetDirectoryName(check);
            }
            if (File.Exists(full) && (File.GetAttributes(full) & FileAttributes.ReparsePoint) != 0) {
                throw new IOException("不允许操作符号链接文件。");
            }
            return full;
        }

        public static void ValidateEntryName(string name) {
            if (String.IsNullOrWhiteSpace(name)) throw new IOException("名称不能为空。");
            string trimmed = name.Trim();
            if (trimmed == "." || trimmed == "..") throw new IOException("名称无效。");
            if (trimmed.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || trimmed.IndexOf('/') >= 0 || trimmed.IndexOf('\\') >= 0) {
                throw new IOException("名称包含系统不支持的特殊字符。");
            }
        }

        public static string NormalizeMarkdownFileName(string name) {
            ValidateEntryName(name);
            string trimmed = name.Trim();
            string ext = Path.GetExtension(trimmed);
            if (String.IsNullOrEmpty(ext)) return trimmed + ".md";
            if (!MarkdownExtensions.Contains(ext)) throw new IOException("仅支持创建 .md / .markdown / .txt 文档。");
            return trimmed;
        }

        public static Dictionary<string, object> ListDirectory(string rootPath, string directoryPath = null, int maxEntries = 500) {
            string normalizedRoot = NormalizeRoot(rootPath);
            string targetDir = String.IsNullOrWhiteSpace(directoryPath)
                ? normalizedRoot
                : EnsureWithinRoot(normalizedRoot, directoryPath, true);
            if (!Directory.Exists(targetDir)) throw new DirectoryNotFoundException("目标目录不存在。");

            var items = new List<object>();
            bool truncated = false;
            int limit = Math.Max(20, Math.Min(2000, maxEntries));

            var subDirs = new List<DirectoryInfo>();
            try {
                foreach (var dir in new DirectoryInfo(targetDir).EnumerateDirectories()) {
                    if (String.IsNullOrEmpty(dir.Name) || dir.Name.StartsWith(".", StringComparison.Ordinal)) continue;
                    if (IgnoredDirectories.Contains(dir.Name)) continue;
                    var attrs = dir.Attributes;
                    if ((attrs & (FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint)) != 0) continue;
                    subDirs.Add(dir);
                }
            } catch (UnauthorizedAccessException) { }

            subDirs.Sort((a, b) => StringComparer.CurrentCultureIgnoreCase.Compare(a.Name, b.Name));
            foreach (var dir in subDirs) {
                if (items.Count >= limit) { truncated = true; break; }
                items.Add(new Dictionary<string, object> {
                    { "name", dir.Name },
                    { "path", dir.FullName },
                    { "kind", "directory" }
                });
            }

            if (!truncated) {
                var files = new List<FileInfo>();
                try {
                    foreach (var file in new DirectoryInfo(targetDir).EnumerateFiles()) {
                        if (String.IsNullOrEmpty(file.Name) || file.Name.StartsWith(".", StringComparison.Ordinal)) continue;
                        if (file.Name.EndsWith(".inklet.json", StringComparison.OrdinalIgnoreCase)) continue;
                        if (!MarkdownExtensions.Contains(file.Extension)) continue;
                        var attrs = file.Attributes;
                        if ((attrs & (FileAttributes.Hidden | FileAttributes.System | FileAttributes.ReparsePoint)) != 0) continue;
                        files.Add(file);
                    }
                } catch (UnauthorizedAccessException) { }

                files.Sort((a, b) => StringComparer.CurrentCultureIgnoreCase.Compare(a.Name, b.Name));
                foreach (var file in files) {
                    if (items.Count >= limit) { truncated = true; break; }
                    items.Add(new Dictionary<string, object> {
                        { "name", file.Name },
                        { "path", file.FullName },
                        { "kind", "file" },
                        { "size", file.Length }
                    });
                }
            }

            string folderName = Path.GetFileName(normalizedRoot.TrimEnd(Path.DirectorySeparatorChar));
            if (String.IsNullOrEmpty(folderName)) folderName = normalizedRoot;
            return new Dictionary<string, object> {
                { "rootPath", normalizedRoot },
                { "rootName", folderName },
                { "directoryPath", targetDir },
                { "entries", items.ToArray() },
                { "truncated", truncated }
            };
        }

        public static Dictionary<string, object> CreateEntry(string rootPath, string parentDirectory, string name, string kind = "file", string initialContent = null) {
            string normalizedRoot = NormalizeRoot(rootPath);
            string parentFull = String.IsNullOrWhiteSpace(parentDirectory)
                ? normalizedRoot
                : EnsureWithinRoot(normalizedRoot, parentDirectory, true);
            if (!Directory.Exists(parentFull)) throw new DirectoryNotFoundException("上级目录不存在。");

            if (String.Equals(kind, "directory", StringComparison.OrdinalIgnoreCase)) {
                ValidateEntryName(name);
                string trimmed = name.Trim();
                string fullDir = EnsureWithinRoot(normalizedRoot, Path.Combine(parentFull, trimmed), false);
                if (Directory.Exists(fullDir) || File.Exists(fullDir)) throw new IOException("同名文件或文件夹已存在。");
                Directory.CreateDirectory(fullDir);
                return new Dictionary<string, object> { { "name", trimmed }, { "path", fullDir }, { "kind", "directory" } };
            }

            string fileName = NormalizeMarkdownFileName(name);
            string fullFile = EnsureWithinRoot(normalizedRoot, Path.Combine(parentFull, fileName), false);
            if (File.Exists(fullFile) || Directory.Exists(fullFile)) throw new IOException("同名文件已存在，请换一个名称。");
            string title = Path.GetFileNameWithoutExtension(fileName);
            string body = initialContent != null ? initialContent : ("# " + title + "\n\n");
            FileStore.AtomicWrite(fullFile, Utf8NoBom.GetBytes(body));
            return new Dictionary<string, object> { { "name", fileName }, { "path", fullFile }, { "kind", "file" } };
        }

        public static Dictionary<string, object> RenameEntry(string rootPath, string targetPath, string newName) {
            string normalizedRoot = NormalizeRoot(rootPath);
            string sourceFull = EnsureWithinRoot(normalizedRoot, targetPath, false);
            string parentDir = Path.GetDirectoryName(sourceFull);
            if (String.IsNullOrEmpty(parentDir)) throw new IOException("无法重命名根目录。");

            if (Directory.Exists(sourceFull)) {
                ValidateEntryName(newName);
                string trimmed = newName.Trim();
                string destDir = EnsureWithinRoot(normalizedRoot, Path.Combine(parentDir, trimmed), false);
                if (String.Equals(sourceFull, destDir, StringComparison.OrdinalIgnoreCase) && Path.GetFileName(sourceFull) == trimmed) {
                    return new Dictionary<string, object> { { "oldPath", sourceFull }, { "path", sourceFull }, { "name", trimmed }, { "kind", "directory" } };
                }
                if (!String.Equals(sourceFull, destDir, StringComparison.OrdinalIgnoreCase) && (Directory.Exists(destDir) || File.Exists(destDir))) {
                    throw new IOException("目标名称已被占用。");
                }
                if (String.Equals(sourceFull, destDir, StringComparison.OrdinalIgnoreCase)) {
                    string tempDir = Path.Combine(parentDir, ".inklet-rename-" + Guid.NewGuid().ToString("N"));
                    Directory.Move(sourceFull, tempDir);
                    Directory.Move(tempDir, destDir);
                } else {
                    Directory.Move(sourceFull, destDir);
                }
                return new Dictionary<string, object> { { "oldPath", sourceFull }, { "path", destDir }, { "name", trimmed }, { "kind", "directory" } };
            }

            if (!File.Exists(sourceFull)) throw new FileNotFoundException("待重命名的文件不存在。", sourceFull);
            string finalName = NormalizeMarkdownFileName(newName);
            string destFile = EnsureWithinRoot(normalizedRoot, Path.Combine(parentDir, finalName), false);
            if (String.Equals(sourceFull, destFile, StringComparison.OrdinalIgnoreCase) && Path.GetFileName(sourceFull) == finalName) {
                return new Dictionary<string, object> { { "oldPath", sourceFull }, { "path", sourceFull }, { "name", finalName }, { "kind", "file" } };
            }
            if (!String.Equals(sourceFull, destFile, StringComparison.OrdinalIgnoreCase) && (File.Exists(destFile) || Directory.Exists(destFile))) {
                throw new IOException("目标文件名已存在。");
            }
            if (String.Equals(sourceFull, destFile, StringComparison.OrdinalIgnoreCase)) {
                string tempFile = Path.Combine(parentDir, ".inklet-rename-" + Guid.NewGuid().ToString("N") + ".tmp");
                File.Move(sourceFull, tempFile);
                File.Move(tempFile, destFile);
            } else {
                File.Move(sourceFull, destFile);
            }
            string oldSidecar = sourceFull + ".inklet.json";
            string newSidecar = destFile + ".inklet.json";
            if (File.Exists(oldSidecar) && !File.Exists(newSidecar)) {
                try { File.Move(oldSidecar, newSidecar); } catch { }
            }
            return new Dictionary<string, object> { { "oldPath", sourceFull }, { "path", destFile }, { "name", finalName }, { "kind", "file" } };
        }

        public static Dictionary<string, object> DeleteEntry(string rootPath, string targetPath) {
            string normalizedRoot = NormalizeRoot(rootPath);
            string full = EnsureWithinRoot(normalizedRoot, targetPath, false);
            if (Directory.Exists(full)) {
                Directory.Delete(full, true);
                return new Dictionary<string, object> { { "deletedPath", full }, { "kind", "directory" } };
            }
            if (!File.Exists(full)) throw new FileNotFoundException("待删除的文件不存在。", full);
            File.Delete(full);
            string sidecar = full + ".inklet.json";
            if (File.Exists(sidecar)) {
                try { File.Delete(sidecar); } catch { }
            }
            return new Dictionary<string, object> { { "deletedPath", full }, { "kind", "file" } };
        }
    }
}