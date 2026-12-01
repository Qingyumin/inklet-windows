using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;

namespace Inklet {
    public sealed class ResourcePack : IDisposable {
        private readonly ZipArchive archive;
        private readonly Dictionary<string, ZipArchiveEntry> entries = new Dictionary<string, ZipArchiveEntry>(StringComparer.Ordinal);
        private readonly Dictionary<string, byte[]> cache;
        private readonly object gate = new object();
        private bool disposed;
        private static readonly object sharedGate = new object();
        private static string sharedPath;
        private static long sharedTicks = -1;
        private static Dictionary<string, byte[]> sharedCache;
        private static readonly Dictionary<string, string> contentTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
            { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" },
            { ".css", "text/css; charset=utf-8" }, { ".json", "application/json; charset=utf-8" },
            { ".png", "image/png" }, { ".jpg", "image/jpeg" }, { ".jpeg", "image/jpeg" },
            { ".svg", "image/svg+xml" }, { ".ico", "image/x-icon" }, { ".woff", "font/woff" },
            { ".woff2", "font/woff2" }, { ".wasm", "application/wasm" }, { ".txt", "text/plain; charset=utf-8" },
        };

        public ResourcePack(string fileName) {
            string fullPath = Path.GetFullPath(fileName);
            long ticks = new FileInfo(fullPath).LastWriteTimeUtc.Ticks;
            lock (sharedGate) {
                if (sharedCache != null && String.Equals(sharedPath, fullPath, StringComparison.OrdinalIgnoreCase) && sharedTicks == ticks) {
                    cache = sharedCache;
                } else {
                    cache = new Dictionary<string, byte[]>(StringComparer.Ordinal);
                    sharedPath = fullPath;
                    sharedTicks = ticks;
                    sharedCache = cache;
                }
            }
            archive = ZipFile.OpenRead(fullPath);
            foreach (var entry in archive.Entries) {
                string name = entry.FullName.Replace('\\', '/');
                if (!name.EndsWith("/", StringComparison.Ordinal)) entries[name] = entry;
            }
        }

        public static void WarmUp(string fileName) {
            try {
                if (!File.Exists(fileName)) return;
                using (var pack = new ResourcePack(fileName)) pack.Preload();
            } catch { }
        }

        public void Preload() {
            lock (gate) {
                if (disposed) return;
                foreach (var pair in entries) {
                    if (pair.Value.Length > 32 * 1024 * 1024) continue;
                    lock (cache) { if (cache.ContainsKey(pair.Key)) continue; }
                    byte[] bytes = ReadEntryBytes(pair.Value);
                    lock (cache) cache[pair.Key] = bytes;
                }
            }
        }

        private static byte[] ReadEntryBytes(ZipArchiveEntry entry) {
            int length = (int)entry.Length;
            byte[] buffer = new byte[length];
            using (var source = entry.Open()) {
                int offset = 0;
                while (offset < length) {
                    int read = source.Read(buffer, offset, length - offset);
                    if (read <= 0) break;
                    offset += read;
                }
            }
            return buffer;
        }

        public Stream Open(string resource, out string contentType) {
            contentType = "application/octet-stream";
            if (String.IsNullOrEmpty(resource)) resource = "index.html";
            if (resource.StartsWith("/", StringComparison.Ordinal) || resource.IndexOf('\\') >= 0 || resource.IndexOf(':') >= 0 || resource.IndexOf('\0') >= 0) return null;
            foreach (string segment in resource.Split('/')) if (segment == ".." || segment == ".") return null;
            string knownType;
            if (contentTypes.TryGetValue(Path.GetExtension(resource), out knownType)) contentType = knownType;
            byte[] cached;
            lock (cache) {
                if (cache.TryGetValue(resource, out cached)) return new MemoryStream(cached, false);
            }
            lock (gate) {
                if (disposed) return null;
                lock (cache) {
                    if (cache.TryGetValue(resource, out cached)) return new MemoryStream(cached, false);
                }
                ZipArchiveEntry entry;
                if (!entries.TryGetValue(resource, out entry) || entry.Length > 32 * 1024 * 1024) return null;
                byte[] bytes = ReadEntryBytes(entry);
                lock (cache) cache[resource] = bytes;
                return new MemoryStream(bytes, false);
            }
        }

        public void Dispose() {
            lock (gate) {
                if (disposed) return;
                disposed = true;
                archive.Dispose();
            }
        }
    }
}