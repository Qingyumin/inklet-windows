using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;

namespace Inklet {
    public sealed class OpenHistoryEntry {
        public string Id { get; set; }
        public string Path { get; set; }
        public string Name { get; set; }
        public string OpenedAt { get; set; }
    }

    public sealed class ReadingPosition {
        public string Path { get; set; }
        public string Hash { get; set; }
        public int SourcePosition { get; set; }
        public string Heading { get; set; }
        public int HeadingLevel { get; set; }
        public int HeadingOccurrence { get; set; }
        public double BlockProgress { get; set; }
        public bool HasTextAnchor { get; set; }
        public double TextProgress { get; set; }
        public string ActivePane { get; set; }
        public double FallbackScrollTop { get; set; }
        public string UpdatedAt { get; set; }
    }

    public sealed class ReadingHistory {
        private readonly string directory;
        private readonly object sync = new object();
        private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 2 * 1024 * 1024 };
        private List<ReadingPosition> cachedEntries;
        private long cachedWriteTicks = -1;
        private long cachedLength = -1;
        public const int MaximumEntries = 500;
        public ReadingHistory(string dataDirectory) { directory = dataDirectory; }

        private static bool Valid(ReadingPosition entry) {
            DateTimeOffset timestamp;
            if (entry == null || String.IsNullOrWhiteSpace(entry.Path) || entry.SourcePosition < 0 || entry.SourcePosition > 24 * 1024 * 1024) return false;
            if (entry.HeadingLevel < 0 || entry.HeadingLevel > 6 || entry.HeadingOccurrence < 0 || entry.HeadingOccurrence > 100000) return false;
            if (entry.Heading != null && entry.Heading.Length > 512) return false;
            if (Double.IsNaN(entry.BlockProgress) || Double.IsInfinity(entry.BlockProgress) || entry.BlockProgress < 0 || entry.BlockProgress > 1) return false;
            if (Double.IsNaN(entry.TextProgress) || Double.IsInfinity(entry.TextProgress) || entry.TextProgress < 0 || entry.TextProgress > 1) return false;
            if (Double.IsNaN(entry.FallbackScrollTop) || Double.IsInfinity(entry.FallbackScrollTop) || entry.FallbackScrollTop < 0 || entry.FallbackScrollTop > 1000000000) return false;
            if (entry.ActivePane != "source" && entry.ActivePane != "rich") return false;
            if (!DateTimeOffset.TryParse(entry.UpdatedAt, CultureInfo.InvariantCulture, DateTimeStyles.None, out timestamp)) return false;
            if (!String.IsNullOrEmpty(entry.Hash) && (entry.Hash.Length != 64 || entry.Hash.Any(character => !Uri.IsHexDigit(character)))) return false;
            try {
                string extension = System.IO.Path.GetExtension(entry.Path);
                if (!System.IO.Path.IsPathRooted(entry.Path) || (!extension.Equals(".md", StringComparison.OrdinalIgnoreCase) && !extension.Equals(".markdown", StringComparison.OrdinalIgnoreCase))) return false;
                entry.Path = System.IO.Path.GetFullPath(entry.Path);
                return true;
            } catch (ArgumentException) { return false; }
        }

        private List<ReadingPosition> ReadAll() {
            string primary = System.IO.Path.Combine(directory, "reading-positions.json");
            var primaryInfo = new FileInfo(primary);
            if (cachedEntries != null && primaryInfo.Exists && primaryInfo.LastWriteTimeUtc.Ticks == cachedWriteTicks && primaryInfo.Length == cachedLength) {
                return cachedEntries;
            }
            foreach (string file in new[] { primary, System.IO.Path.Combine(directory, ".inklet-backups", "reading-positions.json.bak") }) {
                if (!File.Exists(file)) continue;
                try {
                    var info = new FileInfo(file);
                    if (info.Length > 2 * 1024 * 1024) continue;
                    var entries = json.Deserialize<List<ReadingPosition>>(File.ReadAllText(file, Encoding.UTF8));
                    if (entries != null) {
                        var result = entries.Where(Valid).GroupBy(entry => entry.Path, StringComparer.OrdinalIgnoreCase).Select(group => group.First()).Take(MaximumEntries).ToList();
                        if (String.Equals(file, primary, StringComparison.OrdinalIgnoreCase)) {
                            cachedEntries = result;
                            cachedWriteTicks = info.LastWriteTimeUtc.Ticks;
                            cachedLength = info.Length;
                        }
                        return result;
                    }
                } catch (IOException) { } catch (UnauthorizedAccessException) { } catch (ArgumentException) { } catch (InvalidOperationException) { }
            }
            cachedEntries = null;
            cachedWriteTicks = -1;
            cachedLength = -1;
            return new List<ReadingPosition>();
        }

        public ReadingPosition Read(string path) {
            if (String.IsNullOrWhiteSpace(path)) return null;
            path = System.IO.Path.GetFullPath(path);
            lock (sync) return ReadAll().FirstOrDefault(entry => String.Equals(entry.Path, path, StringComparison.OrdinalIgnoreCase));
        }

        public void Record(ReadingPosition entry) {
            if (entry == null || String.IsNullOrWhiteSpace(entry.Path)) throw new ArgumentException("Reading position requires a saved Markdown path.");
            entry.Path = System.IO.Path.GetFullPath(entry.Path);
            entry.UpdatedAt = DateTimeOffset.UtcNow.ToString("O");
            if (!Valid(entry)) throw new ArgumentException("Invalid reading position.");
            lock (sync) {
                var entries = ReadAll();
                entries.RemoveAll(previous => String.Equals(previous.Path, entry.Path, StringComparison.OrdinalIgnoreCase));
                entries.Insert(0, entry);
                if (entries.Count > MaximumEntries) entries.RemoveRange(MaximumEntries, entries.Count - MaximumEntries);
                string primary = System.IO.Path.Combine(directory, "reading-positions.json");
                FileStore.AtomicWrite(primary, new UTF8Encoding(false).GetBytes(json.Serialize(entries)), true);
                var info = new FileInfo(primary);
                cachedEntries = entries;
                cachedWriteTicks = info.Exists ? info.LastWriteTimeUtc.Ticks : -1;
                cachedLength = info.Exists ? info.Length : -1;
            }
        }
    }

    public sealed class OpenHistory {
        private readonly string directory;
        private readonly object sync = new object();
        private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 2 * 1024 * 1024 };
        private List<OpenHistoryEntry> cachedEntries;
        private long cachedWriteTicks = -1;
        private long cachedLength = -1;
        public const int MaximumEntries = 200;

        public string DirectoryPath { get { return directory; } }
        public OpenHistory(string dataDirectory) { directory = dataDirectory; }

        private List<OpenHistoryEntry> ReadCached() {
            string primary = System.IO.Path.Combine(directory, "open-history.json");
            var primaryInfo = new FileInfo(primary);
            if (cachedEntries != null && primaryInfo.Exists && primaryInfo.LastWriteTimeUtc.Ticks == cachedWriteTicks && primaryInfo.Length == cachedLength) {
                return cachedEntries;
            }
            foreach (string file in new[] { primary, System.IO.Path.Combine(directory, ".inklet-backups", "open-history.json.bak") }) {
                if (!File.Exists(file)) continue;
                try {
                    var info = new FileInfo(file);
                    if (info.Length > 2 * 1024 * 1024) continue;
                    var entries = json.Deserialize<List<OpenHistoryEntry>>(File.ReadAllText(file, Encoding.UTF8));
                    if (entries == null) continue;
                    var result = entries.Where(entry => Valid(entry)).Take(MaximumEntries).ToList();
                    if (String.Equals(file, primary, StringComparison.OrdinalIgnoreCase)) {
                        cachedEntries = result;
                        cachedWriteTicks = info.LastWriteTimeUtc.Ticks;
                        cachedLength = info.Length;
                    }
                    return result;
                } catch (IOException) { } catch (UnauthorizedAccessException) { } catch (ArgumentException) { } catch (InvalidOperationException) { }
            }
            cachedEntries = null;
            cachedWriteTicks = -1;
            cachedLength = -1;
            return new List<OpenHistoryEntry>();
        }

        public List<OpenHistoryEntry> Read() {
            lock (sync) return new List<OpenHistoryEntry>(ReadCached());
        }

        private static bool Valid(OpenHistoryEntry entry) {
            DateTimeOffset timestamp;
            if (entry == null || String.IsNullOrWhiteSpace(entry.Id) || String.IsNullOrWhiteSpace(entry.Path) || String.IsNullOrWhiteSpace(entry.Name)) return false;
            if (!DateTimeOffset.TryParse(entry.OpenedAt, CultureInfo.InvariantCulture, DateTimeStyles.None, out timestamp)) return false;
            try {
                string extension = System.IO.Path.GetExtension(entry.Path);
                if (!System.IO.Path.IsPathRooted(entry.Path) || (!extension.Equals(".md", StringComparison.OrdinalIgnoreCase) && !extension.Equals(".markdown", StringComparison.OrdinalIgnoreCase))) return false;
                entry.Path = System.IO.Path.GetFullPath(entry.Path);
                return true;
            } catch (ArgumentException) { return false; }
        }

        public void Record(string path) {
            path = System.IO.Path.GetFullPath(path);
            var entry = new OpenHistoryEntry { Id = Guid.NewGuid().ToString("N"), Path = path, Name = System.IO.Path.GetFileName(path), OpenedAt = DateTimeOffset.UtcNow.ToString("O") };
            if (!Valid(entry)) return;
            lock (sync) {
                var entries = new List<OpenHistoryEntry>(ReadCached());
                entries.Insert(0, entry);
                if (entries.Count > MaximumEntries) entries.RemoveRange(MaximumEntries, entries.Count - MaximumEntries);
                string primary = System.IO.Path.Combine(directory, "open-history.json");
                FileStore.AtomicWrite(primary, new UTF8Encoding(false).GetBytes(json.Serialize(entries)), true);
                var info = new FileInfo(primary);
                cachedEntries = entries;
                cachedWriteTicks = info.Exists ? info.LastWriteTimeUtc.Ticks : -1;
                cachedLength = info.Exists ? info.Length : -1;
            }
        }

        public string Resolve(string id) {
            OpenHistoryEntry entry;
            lock (sync) entry = ReadCached().FirstOrDefault(candidate => candidate.Id == id);
            if (entry == null) throw new IOException("该历史记录已不存在，请刷新列表。");
            if (!File.Exists(entry.Path)) throw new FileNotFoundException("原地址无该文件。\n" + entry.Path, entry.Path);
            return entry.Path;
        }
    }

    public sealed class SnapshotSummary {
        public string Id { get; set; }
        public string SavedAt { get; set; }
        public string Hash { get; set; }
        public int Characters { get; set; }
        public int Lines { get; set; }
        public string Label { get; set; }
    }

    public static class SnapshotHistory {
        private static readonly object Sync = new object();
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
        public const int MaxSnapshotsPerFile = 25;

        private static string BucketDirectory(string rootDataDir, string filePath) {
            string normalized = Path.GetFullPath(filePath).ToLowerInvariant();
            string key = FileStore.TextHash(normalized).Substring(0, 24);
            return Path.Combine(rootDataDir, "snapshots", key);
        }

        private static int CountLines(string text) {
            if (String.IsNullOrEmpty(text)) return 1;
            int count = 1;
            for (int i = 0; i < text.Length; i++) if (text[i] == '\n') count++;
            return count;
        }

        private static List<SnapshotSummary> ReadIndexUnsafe(string bucketDir) {
            string indexPath = Path.Combine(bucketDir, "index.json");
            if (!File.Exists(indexPath)) return new List<SnapshotSummary>();
            try {
                var info = new FileInfo(indexPath);
                if (info.Length > 2 * 1024 * 1024) return new List<SnapshotSummary>();
                var list = Json.Deserialize<List<SnapshotSummary>>(File.ReadAllText(indexPath, Encoding.UTF8));
                return list ?? new List<SnapshotSummary>();
            } catch {
                return new List<SnapshotSummary>();
            }
        }

        public static bool HasAnySnapshot(string rootDataDir, string filePath) {
            if (String.IsNullOrWhiteSpace(rootDataDir) || String.IsNullOrWhiteSpace(filePath)) return false;
            string bucketDir = BucketDirectory(rootDataDir, filePath);
            lock (Sync) {
                if (!Directory.Exists(bucketDir)) return false;
                var entries = ReadIndexUnsafe(bucketDir);
                for (int i = 0; i < entries.Count; i++) {
                    var item = entries[i];
                    if (item != null && !String.IsNullOrWhiteSpace(item.Id) && File.Exists(Path.Combine(bucketDir, item.Id + ".gz"))) {
                        return true;
                    }
                }
                return false;
            }
        }

        public static SnapshotSummary Record(string rootDataDir, string filePath, string text, string label = "本地保存", string precomputedHash = null, bool alreadyNormalizedLf = false) {
            if (String.IsNullOrWhiteSpace(rootDataDir) || String.IsNullOrWhiteSpace(filePath) || text == null) return null;
            if (text.Length > 8 * 1024 * 1024) return null; // Protect AppData disk space on huge files
            string normalizedText = alreadyNormalizedLf || text.IndexOf("\r\n", StringComparison.Ordinal) < 0 ? text : text.Replace("\r\n", "\n");
            string hash = !String.IsNullOrEmpty(precomputedHash) ? precomputedHash : FileStore.TextHash(normalizedText);
            string bucketDir = BucketDirectory(rootDataDir, filePath);
            lock (Sync) {
                Directory.CreateDirectory(bucketDir);
                var entries = ReadIndexUnsafe(bucketDir);
                if (entries.Count > 0 && entries[0].Hash == hash) return entries[0];
                string id = DateTimeOffset.UtcNow.ToString("yyyyMMddHHmmssfff", CultureInfo.InvariantCulture) + "-" + Guid.NewGuid().ToString("N").Substring(0, 8);
                var summary = new SnapshotSummary {
                    Id = id,
                    SavedAt = DateTimeOffset.UtcNow.ToString("O"),
                    Hash = hash,
                    Characters = normalizedText.Length,
                    Lines = CountLines(normalizedText),
                    Label = String.IsNullOrWhiteSpace(label) ? "本地保存" : label
                };
                string gzPath = Path.Combine(bucketDir, id + ".gz");
                using (var ms = new MemoryStream()) {
                    byte[] raw = Utf8.GetBytes(normalizedText);
                    using (var gzip = new System.IO.Compression.GZipStream(ms, System.IO.Compression.CompressionLevel.Fastest, true)) {
                        gzip.Write(raw, 0, raw.Length);
                    }
                    FileStore.AtomicWrite(gzPath, ms.ToArray());
                }
                entries.Insert(0, summary);
                if (entries.Count > MaxSnapshotsPerFile) {
                    for (int i = MaxSnapshotsPerFile; i < entries.Count; i++) {
                        string staleGz = Path.Combine(bucketDir, entries[i].Id + ".gz");
                        try { if (File.Exists(staleGz)) File.Delete(staleGz); } catch { }
                    }
                    entries.RemoveRange(MaxSnapshotsPerFile, entries.Count - MaxSnapshotsPerFile);
                }
                FileStore.AtomicWrite(Path.Combine(bucketDir, "index.json"), Utf8.GetBytes(Json.Serialize(entries)), true);
                return summary;
            }
        }

        public static List<SnapshotSummary> List(string rootDataDir, string filePath) {
            if (String.IsNullOrWhiteSpace(rootDataDir) || String.IsNullOrWhiteSpace(filePath)) return new List<SnapshotSummary>();
            string bucketDir = BucketDirectory(rootDataDir, filePath);
            lock (Sync) {
                if (!Directory.Exists(bucketDir)) return new List<SnapshotSummary>();
                return ReadIndexUnsafe(bucketDir).Where(item => item != null && !String.IsNullOrWhiteSpace(item.Id) && File.Exists(Path.Combine(bucketDir, item.Id + ".gz"))).ToList();
            }
        }

        public static Dictionary<string, object> ReadContent(string rootDataDir, string filePath, string id) {
            if (String.IsNullOrWhiteSpace(rootDataDir) || String.IsNullOrWhiteSpace(filePath) || String.IsNullOrWhiteSpace(id)) throw new IOException("快照标识无效。");
            if (id.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || id.Contains("..")) throw new IOException("快照标识不合法。");
            string bucketDir = BucketDirectory(rootDataDir, filePath);
            SnapshotSummary summary;
            byte[] compressed;
            lock (Sync) {
                summary = ReadIndexUnsafe(bucketDir).FirstOrDefault(item => item.Id == id);
                string gzPath = Path.Combine(bucketDir, id + ".gz");
                if (summary == null || !File.Exists(gzPath)) throw new FileNotFoundException("该历史版本快照已过期或不存在。");
                compressed = File.ReadAllBytes(gzPath);
            }
            string text;
            using (var input = new MemoryStream(compressed))
            using (var gzip = new System.IO.Compression.GZipStream(input, System.IO.Compression.CompressionMode.Decompress))
            using (var reader = new StreamReader(gzip, Encoding.UTF8)) {
                text = reader.ReadToEnd();
            }
            return new Dictionary<string, object> {
                { "id", summary.Id },
                { "savedAt", summary.SavedAt },
                { "hash", summary.Hash },
                { "characters", summary.Characters },
                { "lines", summary.Lines },
                { "label", summary.Label },
                { "text", text }
            };
        }
    }

    public static class AnnotationStore {
        private static readonly object Sync = new object();
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };

        public static string EntryPath(string rootDataDir, string filePath) {
            string normalized = Path.GetFullPath(filePath).ToLowerInvariant();
            string key = FileStore.TextHash(normalized).Substring(0, 24);
            return Path.Combine(rootDataDir, "annotations", key + ".json");
        }

        public static bool HasMarks(IDictionary<string, object> annotations) {
            if (annotations == null || !annotations.ContainsKey("marks")) return false;
            var marks = annotations["marks"] as System.Collections.IEnumerable;
            if (marks == null || marks is string) return false;
            foreach (object item in marks) {
                if (item != null) return true;
            }
            return false;
        }

        public static object Read(string rootDataDir, string filePath) {
            if (String.IsNullOrWhiteSpace(filePath)) return null;
            string fullPath = Path.GetFullPath(filePath);
            if (!String.IsNullOrWhiteSpace(rootDataDir)) {
                string centralized = EntryPath(rootDataDir, fullPath);
                lock (Sync) {
                    if (File.Exists(centralized)) {
                        try { return Json.DeserializeObject(File.ReadAllText(centralized, Utf8)); }
                        catch { }
                    }
                }
            }
            string legacySidecar = fullPath + ".inklet.json";
            if (File.Exists(legacySidecar)) {
                try {
                    var parsed = Json.DeserializeObject(File.ReadAllText(legacySidecar, Utf8));
                    var dict = parsed as IDictionary<string, object>;
                    if (!String.IsNullOrWhiteSpace(rootDataDir) && HasMarks(dict)) {
                        try { Save(rootDataDir, fullPath, dict); } catch { }
                    }
                    return parsed;
                } catch { }
            }
            return null;
        }

        public static void Save(string rootDataDir, string filePath, IDictionary<string, object> annotations) {
            if (String.IsNullOrWhiteSpace(filePath)) return;
            string fullPath = Path.GetFullPath(filePath);
            bool hasMarks = HasMarks(annotations);
            if (!String.IsNullOrWhiteSpace(rootDataDir)) {
                string centralized = EntryPath(rootDataDir, fullPath);
                lock (Sync) {
                    if (hasMarks) {
                        var payload = new Dictionary<string, object>(annotations, StringComparer.Ordinal);
                        payload["version"] = 1;
                        payload["path"] = fullPath;
                        payload["updatedAt"] = DateTimeOffset.UtcNow.ToString("O");
                        FileStore.AtomicWrite(centralized, Utf8.GetBytes(Json.Serialize(payload)), false);
                    } else if (File.Exists(centralized)) {
                        try { File.Delete(centralized); } catch { }
                    }
                }
            }
            string legacySidecar = fullPath + ".inklet.json";
            if (File.Exists(legacySidecar)) {
                try { File.Delete(legacySidecar); } catch { }
            }
            string legacySidecarBackup = Path.Combine(Path.GetDirectoryName(fullPath) ?? "", ".inklet-backups", Path.GetFileName(fullPath) + ".inklet.json.bak");
            if (File.Exists(legacySidecarBackup)) {
                try { File.Delete(legacySidecarBackup); } catch { }
            }
        }

        public static void Relocate(string rootDataDir, string oldPath, string newPath) {
            if (String.IsNullOrWhiteSpace(rootDataDir) || String.IsNullOrWhiteSpace(oldPath) || String.IsNullOrWhiteSpace(newPath)) return;
            string oldFull = Path.GetFullPath(oldPath);
            string newFull = Path.GetFullPath(newPath);
            if (String.Equals(oldFull, newFull, StringComparison.OrdinalIgnoreCase)) return;
            string oldEntry = EntryPath(rootDataDir, oldFull);
            string newEntry = EntryPath(rootDataDir, newFull);
            lock (Sync) {
                if (File.Exists(oldEntry)) {
                    try {
                        var dict = Json.DeserializeObject(File.ReadAllText(oldEntry, Utf8)) as Dictionary<string, object>;
                        if (dict != null) {
                            dict["path"] = newFull;
                            dict["updatedAt"] = DateTimeOffset.UtcNow.ToString("O");
                            FileStore.AtomicWrite(newEntry, Utf8.GetBytes(Json.Serialize(dict)), false);
                        } else {
                            Directory.CreateDirectory(Path.GetDirectoryName(newEntry));
                            if (File.Exists(newEntry)) File.Delete(newEntry);
                            File.Move(oldEntry, newEntry);
                        }
                        if (File.Exists(oldEntry)) File.Delete(oldEntry);
                    } catch { }
                }
            }
        }

        public static void Delete(string rootDataDir, string targetPath) {
            if (String.IsNullOrWhiteSpace(rootDataDir) || String.IsNullOrWhiteSpace(targetPath)) return;
            string entry = EntryPath(rootDataDir, targetPath);
            lock (Sync) {
                if (File.Exists(entry)) {
                    try { File.Delete(entry); } catch { }
                }
            }
        }

        public static List<Dictionary<string, object>> ListAll(string rootDataDir, string folderFilter = null) {
            var results = new List<Dictionary<string, object>>();
            if (String.IsNullOrWhiteSpace(rootDataDir)) return results;
            string dir = Path.Combine(rootDataDir, "annotations");
            if (!Directory.Exists(dir)) return results;
            string normalizedFilter = String.IsNullOrWhiteSpace(folderFilter)
                ? null
                : Path.GetFullPath(folderFilter).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            lock (Sync) {
                foreach (string file in Directory.GetFiles(dir, "*.json")) {
                    try {
                        var dict = Json.DeserializeObject(File.ReadAllText(file, Utf8)) as Dictionary<string, object>;
                        if (dict == null || !HasMarks(dict)) continue;
                        string docPath = dict.ContainsKey("path") ? Convert.ToString(dict["path"]) : "";
                        if (normalizedFilter != null && !docPath.StartsWith(normalizedFilter, StringComparison.OrdinalIgnoreCase) && !String.Equals(docPath, folderFilter, StringComparison.OrdinalIgnoreCase)) {
                            continue;
                        }
                        results.Add(dict);
                    } catch { }
                }
            }
            return results;
        }
    }
}