using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace Inklet {
    public sealed class UpdateManifestInfo {
        public string ProductId = "inklet";
        public string LatestVersion = "";
        public string PublishedAt = "";
        public string Summary = "";
        public string ExeUrl = "";
        public string FallbackExeUrl = "";
        public string WebUrl = "";
        public string RepoUrl = "";
        public long SizeBytes = 0;
        public string Sha256 = "";
        public string RsaSignature = "";
        public List<string> Changelog = new List<string>();

        public Dictionary<string, object> ToDictionary(string currentVersion) {
            return new Dictionary<string, object> {
                { "productId", ProductId },
                { "currentVersion", currentVersion },
                { "latestVersion", LatestVersion },
                { "publishedAt", PublishedAt },
                { "summary", Summary },
                { "exeUrl", ExeUrl },
                { "fallbackExeUrl", FallbackExeUrl },
                { "webUrl", String.IsNullOrEmpty(WebUrl) ? AutoUpdater.ProductAnchorUrl : WebUrl },
                { "repoUrl", RepoUrl },
                { "sizeBytes", SizeBytes },
                { "sha256", Sha256 },
                { "rsaSignature", RsaSignature },
                { "hasSignature", !String.IsNullOrEmpty(RsaSignature) },
                { "canSelfUpdate", !String.IsNullOrEmpty(ExeUrl) && !String.IsNullOrEmpty(Sha256) },
                { "notes", Changelog }
            };
        }
    }

    public static class AutoUpdater {
        public const string CurrentAppVersion = "0.11.25";
        public const string ProductId = "inklet";
        public const string ProductAnchorUrl = "https://qingyumin.github.io/inklet/";

        public static readonly string[] DefaultManifestEndpoints = new string[] {
            "https://qingyumin.github.io/releases/inklet/version.json",
            "https://raw.githubusercontent.com/Qingyumin/Qingyumin.github.io/main/releases/inklet/version.json",
            "https://cdn.jsdelivr.net/gh/Qingyumin/Qingyumin.github.io@main/releases/inklet/version.json"
        };

        public const string AuthorRsaPublicKeyXml =
            "<RSAKeyValue><Modulus>vXYD5Dbb3pu7J3nzutznvDtcpByz45Gk9aVaYTePyS2D4e+W7Pa7GihrGl53YgAkIJDW/YxsLg9cpJ2nn2R2gyc22TAI4rgyiML5BOcDeYe7Rnt1KYyLz7sTZJxWrFNbFRex6PwTluh2XFPRoAMv+95C4tkfTkt044fv/HGZvgme993TbWgDTdnAHGHIxYXzsus58lwIYpiXD6v71s5/sWcrQE9Qae3aL2WbrRenMVIv9oeqNAFdY/HFf0vQTTo2xobHI6gda8C2YKCCJnz6rifSFa0zRa2w3rw4BwceKr/4hSJUyjxpkEKkrk00mD3vsHpd//sb8YoIfAXB9ILCkQ==</Modulus><Exponent>AQAB</Exponent></RSAKeyValue>";

        private static void EnsureTls12Enabled() {
            try {
                ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072 | (SecurityProtocolType)768 | SecurityProtocolType.Tls;
            } catch { }
        }

        public static void CleanupStaleUpdateBackups(string baseDir) {
            try {
                if (String.IsNullOrEmpty(baseDir) || !Directory.Exists(baseDir)) return;
                foreach (string oldFile in Directory.GetFiles(baseDir, "*.old_*")) {
                    try { File.Delete(oldFile); } catch { }
                }
                foreach (string newFile in Directory.GetFiles(baseDir, "*.new_*")) {
                    try { File.Delete(newFile); } catch { }
                }
            } catch { }
        }

        public static UpdateManifestInfo CheckForUpdate(string currentVersion = null, string customManifestUrl = null, int timeoutMsPerEndpoint = 4500) {
            EnsureTls12Enabled();
            string effectiveCurrent = String.IsNullOrEmpty(currentVersion) ? CurrentAppVersion : currentVersion;
            string envUrl = Environment.GetEnvironmentVariable("INKLET_UPDATE_MANIFEST_URL");
            string envCurrent = Environment.GetEnvironmentVariable("INKLET_UPDATE_CURRENT_VERSION");
            if (!String.IsNullOrEmpty(envCurrent)) effectiveCurrent = envCurrent;

            string[] endpoints;
            if (!String.IsNullOrEmpty(customManifestUrl)) {
                endpoints = new string[] { customManifestUrl };
            } else if (!String.IsNullOrEmpty(envUrl)) {
                endpoints = new string[] { envUrl };
            } else {
                endpoints = DefaultManifestEndpoints;
            }

            foreach (string rawUrl in endpoints) {
                if (String.IsNullOrEmpty(rawUrl)) continue;
                try {
                    string json = FetchText(rawUrl, timeoutMsPerEndpoint);
                    if (String.IsNullOrEmpty(json)) continue;
                    UpdateManifestInfo info = ParseManifestJson(json);
                    if (info != null && !String.IsNullOrEmpty(info.LatestVersion)) {
                        if (!String.IsNullOrEmpty(info.ProductId) &&
                            !String.Equals(info.ProductId, ProductId, StringComparison.OrdinalIgnoreCase)) {
                            continue;
                        }
                        if (IsVersionNewer(effectiveCurrent, info.LatestVersion)) {
                            return info;
                        }
                        if (!String.IsNullOrEmpty(customManifestUrl)) {
                            return null;
                        }
                    }
                } catch { }
            }
            return null;
        }

        private static string FetchText(string rawUrl, int timeoutMs) {
            if (File.Exists(rawUrl)) {
                return File.ReadAllText(rawUrl, Encoding.UTF8);
            }
            Uri parsed;
            if (Uri.TryCreate(rawUrl, UriKind.Absolute, out parsed) && parsed.IsFile) {
                return File.ReadAllText(parsed.LocalPath, Encoding.UTF8);
            }
            string bustUrl = rawUrl + (rawUrl.IndexOf('?') >= 0 ? "&" : "?") + "r=" + Guid.NewGuid().ToString("N").Substring(0, 8);
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(bustUrl);
            req.Method = "GET";
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.UserAgent = "Inklet-AutoUpdater/" + CurrentAppVersion + " (Windows NT; Native)";
            req.CachePolicy = new System.Net.Cache.RequestCachePolicy(System.Net.Cache.RequestCacheLevel.NoCacheNoStore);
            req.Headers["Cache-Control"] = "no-cache, no-store, must-revalidate";
            req.Headers["Pragma"] = "no-cache";

            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse()) {
                if ((int)resp.StatusCode < 200 || (int)resp.StatusCode >= 300) return null;
                using (Stream s = resp.GetResponseStream()) {
                    if (s == null) return null;
                    using (StreamReader sr = new StreamReader(s, Encoding.UTF8)) {
                        return sr.ReadToEnd();
                    }
                }
            }
        }

        public static UpdateManifestInfo ParseManifestJson(string jsonText) {
            if (String.IsNullOrWhiteSpace(jsonText)) return null;
            try {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                Dictionary<string, object> root = serializer.Deserialize<Dictionary<string, object>>(jsonText);
                if (root == null) return null;

                UpdateManifestInfo info = new UpdateManifestInfo {
                    ProductId = GetDictStr(root, "productId", ProductId),
                    LatestVersion = GetDictStr(root, "latestVersion", GetDictStr(root, "version", "")),
                    PublishedAt = GetDictStr(root, "publishedAt", GetDictStr(root, "date", "")),
                    Summary = GetDictStr(root, "summary", ""),
                    ExeUrl = GetDictStr(root, "exeUrl", GetDictStr(root, "portableUrl", GetDictStr(root, "downloadUrl", GetDictStr(root, "url", "")))),
                    FallbackExeUrl = GetDictStr(root, "fallbackExeUrl", ""),
                    WebUrl = GetDictStr(root, "webUrl", ProductAnchorUrl),
                    RepoUrl = GetDictStr(root, "repoUrl", "https://github.com/Qingyumin/inklet-windows"),
                    SizeBytes = GetDictLong(root, "sizeBytes", 0),
                    Sha256 = GetDictStr(root, "sha256", ""),
                    RsaSignature = GetDictStr(root, "rsaSignature", GetDictStr(root, "signature", ""))
                };

                ReadStringList(root, "changelog", info.Changelog);
                if (info.Changelog.Count == 0) {
                    ReadStringList(root, "notes", info.Changelog);
                }
                if (info.Changelog.Count == 0 && !String.IsNullOrEmpty(info.Summary)) {
                    info.Changelog.Add(info.Summary);
                }
                return info;
            } catch {
                return null;
            }
        }

        private static void ReadStringList(Dictionary<string, object> dict, string key, List<string> target) {
            object raw;
            if (!dict.TryGetValue(key, out raw) || raw == null) return;
            IEnumerable enumerable = raw as IEnumerable;
            if (enumerable == null || raw is string) return;
            foreach (object item in enumerable) {
                string line = Convert.ToString(item);
                if (!String.IsNullOrWhiteSpace(line)) target.Add(line.Trim());
            }
        }

        private static string GetDictStr(Dictionary<string, object> dict, string key, string fallback) {
            object val;
            if (dict.TryGetValue(key, out val) && val != null) {
                string s = Convert.ToString(val);
                if (!String.IsNullOrWhiteSpace(s)) return s.Trim();
            }
            return fallback;
        }

        private static long GetDictLong(Dictionary<string, object> dict, string key, long fallback) {
            object val;
            if (dict.TryGetValue(key, out val) && val != null) {
                long parsed;
                if (Int64.TryParse(Convert.ToString(val), out parsed)) return parsed;
            }
            return fallback;
        }

        public static bool IsVersionNewer(string currentVersion, string candidateVersion) {
            int[] cur = ParseVersionParts(currentVersion);
            int[] cand = ParseVersionParts(candidateVersion);
            int maxLen = Math.Max(cur.Length, cand.Length);
            for (int i = 0; i < maxLen; i++) {
                int a = i < cur.Length ? cur[i] : 0;
                int b = i < cand.Length ? cand[i] : 0;
                if (b > a) return true;
                if (b < a) return false;
            }
            return false;
        }

        private static int[] ParseVersionParts(string versionStr) {
            if (String.IsNullOrEmpty(versionStr)) return new int[] { 0, 0, 0 };
            string cleaned = versionStr.Trim();
            if (cleaned.StartsWith("v", StringComparison.OrdinalIgnoreCase)) cleaned = cleaned.Substring(1).Trim();
            int dashIdx = cleaned.IndexOf('-');
            if (dashIdx > 0) cleaned = cleaned.Substring(0, dashIdx);
            string[] tokens = cleaned.Split('.');
            List<int> nums = new List<int>();
            for (int i = 0; i < tokens.Length; i++) {
                int v;
                if (Int32.TryParse(tokens[i].Trim(), out v) && v >= 0) nums.Add(v);
                else nums.Add(0);
            }
            while (nums.Count < 3) nums.Add(0);
            return nums.ToArray();
        }

        public static string ComputeFileSha256Upper(string filePath) {
            if (String.IsNullOrEmpty(filePath) || !File.Exists(filePath)) return "";
            using (FileStream fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (SHA256 sha = SHA256.Create()) {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("X2"));
                return sb.ToString();
            }
        }

        public static string BuildSignaturePayload(string productId, string version, string sha256Upper) {
            return String.Format("{0}|{1}|{2}",
                (productId ?? ProductId).Trim().ToLowerInvariant(),
                (version ?? "").Trim(),
                (sha256Upper ?? "").Trim().ToUpperInvariant());
        }

        public static bool VerifyRsaSignature(
            string productId,
            string version,
            string sha256Upper,
            string base64Signature,
            string publicKeyXml = null) {
            if (String.IsNullOrEmpty(version) || String.IsNullOrEmpty(sha256Upper) || String.IsNullOrEmpty(base64Signature))
                return false;
            try {
                string keyXml = String.IsNullOrEmpty(publicKeyXml) ? AuthorRsaPublicKeyXml : publicKeyXml;
                byte[] payloadBytes = Encoding.UTF8.GetBytes(BuildSignaturePayload(productId, version, sha256Upper));
                byte[] sigBytes = Convert.FromBase64String(base64Signature.Trim());
                using (RSACryptoServiceProvider rsa = new RSACryptoServiceProvider(2048)) {
                    rsa.PersistKeyInCsp = false;
                    rsa.FromXmlString(keyXml);
                    using (SHA256 sha = SHA256.Create()) {
                        return rsa.VerifyData(payloadBytes, sha, sigBytes);
                    }
                }
            } catch {
                return false;
            }
        }

        public static bool DownloadVerifyAndApplyUpdate(
            UpdateManifestInfo manifest,
            string targetExePath,
            bool requireAuthorRsa,
            Action<string, int> onProgress,
            Action beforeReplaceResources,
            out string errorMessage) {
            errorMessage = "";
            if (manifest == null || String.IsNullOrEmpty(manifest.ExeUrl) || String.IsNullOrEmpty(manifest.Sha256)) {
                errorMessage = "更新清单缺少直链包地址或 SHA-256 校验值，请打开官方发布页下载。";
                return false;
            }

            if (requireAuthorRsa || !String.IsNullOrEmpty(manifest.RsaSignature)) {
                if (!VerifyRsaSignature(manifest.ProductId, manifest.LatestVersion, manifest.Sha256, manifest.RsaSignature, AuthorRsaPublicKeyXml)) {
                    errorMessage = "新版 RSA-2048 数字签名核验未通过，已安全拦截本次更新。";
                    return false;
                }
            }

            EnsureTls12Enabled();
            string targetDir = Path.GetDirectoryName(targetExePath);
            if (String.IsNullOrEmpty(targetDir)) {
                errorMessage = "无法解析当前程序所在目录。";
                return false;
            }

            if (onProgress != null) onProgress("正在连接高速更新节点并下载更新包...", 12);

            string tempDownloadPath = Path.Combine(targetDir, "Inklet.pkg.new_" + Process.GetCurrentProcess().Id);
            List<string> candidateList = new List<string>();
            if (!String.IsNullOrEmpty(manifest.ExeUrl)) candidateList.Add(manifest.ExeUrl);
            if (!String.IsNullOrEmpty(manifest.LatestVersion)) {
                string rawGitHubUrl = "https://raw.githubusercontent.com/Qingyumin/Qingyumin.github.io/main/releases/inklet/Inklet-" + manifest.LatestVersion.Trim() + "-Windows-x64.zip";
                if (!candidateList.Contains(rawGitHubUrl)) candidateList.Add(rawGitHubUrl);
            }
            if (!String.IsNullOrEmpty(manifest.FallbackExeUrl) && !candidateList.Contains(manifest.FallbackExeUrl)) {
                candidateList.Add(manifest.FallbackExeUrl);
            }
            string[] candidateUrls = candidateList.ToArray();
            string expectedSha = manifest.Sha256.Trim().ToUpperInvariant();

            bool downloaded = false;
            bool shaVerified = false;
            for (int u = 0; u < candidateUrls.Length; u++) {
                try {
                    if (File.Exists(tempDownloadPath)) File.Delete(tempDownloadPath);
                    string dlUrl = candidateUrls[u];
                    if (dlUrl.StartsWith("http", StringComparison.OrdinalIgnoreCase) && expectedSha.Length >= 8) {
                        dlUrl += (dlUrl.IndexOf('?') >= 0 ? "&" : "?") + "sha=" + expectedSha.Substring(0, 8);
                    }
                    DownloadBinary(dlUrl, tempDownloadPath, 25000, manifest.SizeBytes, onProgress);
                    if (File.Exists(tempDownloadPath) && new FileInfo(tempDownloadPath).Length > 64) {
                        downloaded = true;
                        string candidateSha = ComputeFileSha256Upper(tempDownloadPath);
                        if (String.Equals(candidateSha, expectedSha, StringComparison.Ordinal)) {
                            shaVerified = true;
                            break;
                        }
                    }
                } catch { }
            }

            if (!downloaded) {
                try { if (File.Exists(tempDownloadPath)) File.Delete(tempDownloadPath); } catch { }
                errorMessage = "下载新版更新包超时或受网络限制，请点击左下方前往官方发布页下载。";
                return false;
            }

            try {
                if (onProgress != null) onProgress("正在核验 SHA-256 哈希摘要与 RSA-2048 签名...", 78);

                if (!shaVerified) {
                    string actualSha = ComputeFileSha256Upper(tempDownloadPath);
                    if (!String.Equals(actualSha, expectedSha, StringComparison.Ordinal)) {
                        errorMessage = "下载文件 SHA-256 哈希校验不一致，已安全中止更新并清理临时文件。";
                        return false;
                    }
                }

                byte[] header = new byte[4];
                int readBytes;
                using (FileStream fs = new FileStream(tempDownloadPath, FileMode.Open, FileAccess.Read, FileShare.Read)) {
                    readBytes = fs.Read(header, 0, 4);
                }
                if (readBytes < 2) {
                    errorMessage = "下载的更新包内容过短，已安全中止。";
                    return false;
                }

                bool isZip = header[0] == 0x50 && header[1] == 0x4B;
                bool isPeExe = header[0] == 0x4D && header[1] == 0x5A;
                if (!isZip && !isPeExe) {
                    errorMessage = "下载文件并非合法的 Inklet 便携包或 Windows 可执行程序，已自动丢弃。";
                    return false;
                }

                if (onProgress != null) onProgress("正在原子替换新版程序与前端资源包...", 90);
                if (beforeReplaceResources != null) {
                    try { beforeReplaceResources(); } catch { }
                }

                if (isZip) {
                    return ApplyZipPackageUpdate(tempDownloadPath, targetDir, targetExePath, out errorMessage);
                } else {
                    return ApplySingleExeUpdate(tempDownloadPath, targetExePath, out errorMessage);
                }
            } finally {
                try { if (File.Exists(tempDownloadPath)) File.Delete(tempDownloadPath); } catch { }
            }
        }

        private static bool ApplySingleExeUpdate(string tempDownloadPath, string targetExePath, out string errorMessage) {
            errorMessage = "";
            string backupOldPath = MoveToBackup(targetExePath);
            try {
                File.Move(tempDownloadPath, targetExePath);
                return true;
            } catch (Exception moveEx) {
                RestoreFromBackup(targetExePath, backupOldPath);
                errorMessage = "替换新版可执行文件失败：" + moveEx.Message;
                return false;
            }
        }

        private static bool ApplyZipPackageUpdate(string zipFilePath, string targetDir, string targetExePath, out string errorMessage) {
            errorMessage = "";
            string exeName = Path.GetFileName(targetExePath);
            string resourcesPath = Path.Combine(targetDir, "Inklet.resources");
            string exeBackup = null;
            string resourcesBackup = null;

            try {
                using (ZipArchive archive = ZipFile.OpenRead(zipFilePath)) {
                    ZipArchiveEntry exeEntry = null;
                    string prefix = "";
                    foreach (ZipArchiveEntry entry in archive.Entries) {
                        string normalized = entry.FullName.Replace('\\', '/');
                        if (String.Equals(normalized, exeName, StringComparison.OrdinalIgnoreCase) ||
                            String.Equals(normalized, "Inklet.exe", StringComparison.OrdinalIgnoreCase)) {
                            exeEntry = entry;
                            prefix = "";
                            break;
                        }
                        if (normalized.EndsWith("/" + exeName, StringComparison.OrdinalIgnoreCase) ||
                            normalized.EndsWith("/Inklet.exe", StringComparison.OrdinalIgnoreCase)) {
                            exeEntry = entry;
                            int slash = normalized.LastIndexOf('/');
                            prefix = normalized.Substring(0, slash + 1);
                            break;
                        }
                    }

                    if (exeEntry == null) {
                        errorMessage = "更新压缩包内未找到 Inklet.exe 主程序。";
                        return false;
                    }

                    exeBackup = MoveToBackup(targetExePath);
                    if (File.Exists(resourcesPath)) {
                        resourcesBackup = MoveToBackup(resourcesPath);
                    }

                    foreach (ZipArchiveEntry entry in archive.Entries) {
                        string normalized = entry.FullName.Replace('\\', '/');
                        if (normalized.EndsWith("/", StringComparison.Ordinal)) continue;
                        if (!String.IsNullOrEmpty(prefix)) {
                            if (!normalized.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue;
                            normalized = normalized.Substring(prefix.Length);
                        }
                        if (String.IsNullOrEmpty(normalized) || normalized.IndexOf("..", StringComparison.Ordinal) >= 0) continue;

                        string destRelative = normalized.Replace('/', Path.DirectorySeparatorChar);
                        if (String.Equals(destRelative, "Inklet.exe", StringComparison.OrdinalIgnoreCase)) {
                            destRelative = exeName;
                        }
                        string destPath = Path.Combine(targetDir, destRelative);
                        string destParent = Path.GetDirectoryName(destPath);
                        if (!String.IsNullOrEmpty(destParent)) Directory.CreateDirectory(destParent);

                        try {
                            entry.ExtractToFile(destPath, true);
                        } catch (IOException) {
                            if (String.Equals(destPath, targetExePath, StringComparison.OrdinalIgnoreCase) ||
                                String.Equals(destPath, resourcesPath, StringComparison.OrdinalIgnoreCase)) {
                                throw;
                            }
                        } catch (UnauthorizedAccessException) {
                            if (String.Equals(destPath, targetExePath, StringComparison.OrdinalIgnoreCase) ||
                                String.Equals(destPath, resourcesPath, StringComparison.OrdinalIgnoreCase)) {
                                throw;
                            }
                        }
                    }
                }
                return true;
            } catch (Exception ex) {
                RestoreFromBackup(targetExePath, exeBackup);
                RestoreFromBackup(resourcesPath, resourcesBackup);
                errorMessage = "解压并替换新版组件失败：" + ex.Message;
                return false;
            }
        }

        private static string MoveToBackup(string filePath) {
            if (String.IsNullOrEmpty(filePath) || !File.Exists(filePath)) return null;
            string backupPath = filePath + ".old_up";
            if (File.Exists(backupPath)) {
                try { File.Delete(backupPath); }
                catch { backupPath = filePath + ".old_" + DateTime.UtcNow.Ticks; }
            }
            File.Move(filePath, backupPath);
            return backupPath;
        }

        private static void RestoreFromBackup(string originalPath, string backupPath) {
            if (String.IsNullOrEmpty(originalPath) || String.IsNullOrEmpty(backupPath)) return;
            try {
                if (!File.Exists(originalPath) && File.Exists(backupPath)) {
                    File.Move(backupPath, originalPath);
                }
            } catch { }
        }

        private static void DownloadBinary(string url, string savePath, int timeoutMs, long expectedBytes, Action<string, int> onProgress) {
            if (File.Exists(url)) {
                File.Copy(url, savePath, true);
                if (onProgress != null) onProgress("本地更新包读取完成...", 72);
                return;
            }
            Uri parsed;
            if (Uri.TryCreate(url, UriKind.Absolute, out parsed) && parsed.IsFile) {
                File.Copy(parsed.LocalPath, savePath, true);
                if (onProgress != null) onProgress("本地更新包读取完成...", 72);
                return;
            }

            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.UserAgent = "Inklet-AutoUpdater/" + CurrentAppVersion;

            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse()) {
                if ((int)resp.StatusCode < 200 || (int)resp.StatusCode >= 300)
                    throw new IOException("HTTP " + (int)resp.StatusCode);
                long total = resp.ContentLength > 0 ? resp.ContentLength : expectedBytes;
                using (Stream netStream = resp.GetResponseStream())
                using (FileStream outFs = new FileStream(savePath, FileMode.Create, FileAccess.Write, FileShare.None)) {
                    byte[] buffer = new byte[32768];
                    long received = 0;
                    int lastPercent = 15;
                    int read;
                    while (netStream != null && (read = netStream.Read(buffer, 0, buffer.Length)) > 0) {
                        outFs.Write(buffer, 0, read);
                        received += read;
                        if (onProgress != null && total > 0) {
                            int pct = 15 + (int)Math.Min(58, (received * 58) / total);
                            if (pct >= lastPercent + 4) {
                                lastPercent = pct;
                                onProgress(String.Format("正在安全下载更新包 ({0:F1} MB / {1:F1} MB)...", received / 1048576.0, total / 1048576.0), pct);
                            }
                        }
                    }
                }
            }
        }
    }
}
