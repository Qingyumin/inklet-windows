using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;
using Microsoft.Win32;
using Inklet;

public static class FileStoreTests {
    private static int checks;
    private static void Assert(bool condition, string name) {
        if (!condition) throw new Exception("FAIL: " + name);
        checks++;
        Console.WriteLine("PASS: " + name);
    }
    private static void VerifyWorkspace(string root) {
        var host = new FileStore(Path.Combine(root, "workspace-profile"));
        var workspace = new WorkspaceStore(host);
        string firstPath = Path.Combine(root, "first.md"), secondPath = Path.Combine(root, "second.md");
        File.WriteAllText(firstPath, "first"); File.WriteAllText(secondPath, "second");
        var first = workspace.Add(firstPath); var second = workspace.Add(secondPath);
        Assert(workspace.Add(firstPath.ToUpperInvariant()).Id == first.Id && workspace.Documents.Length == 2, "workspace deduplicates Windows paths without opening another buffer");
        Assert(!first.Loaded && !second.Loaded, "workspace file list is lazy");
        workspace.Load(first.Id); workspace.Load(second.Id);
        var retried = (Dictionary<string, object>)workspace.Load(second.Id);
        Assert((string)retried["text"] == "second", "a cancelled activation may reload a clean target without losing another buffer");
        workspace.Store(first.Id).SaveRecovery(new Dictionary<string, object> { { "documentId", first.Id }, { "revision", 1 }, { "text", "first draft" } });
        workspace.MarkDirty(first.Id, true);
        bool dirtyReloadBlocked = false;
        try { workspace.Load(first.Id); } catch (IOException) { dirtyReloadBlocked = true; }
        Assert(dirtyReloadBlocked, "dirty loaded documents cannot be replaced by an accidental disk reload");
        workspace.Store(second.Id).SaveRecovery(new Dictionary<string, object> { { "documentId", second.Id }, { "revision", 2 }, { "text", "second draft" } });
        workspace.MarkDirty(second.Id, true);
        Assert(workspace.Store(first.Id).DataDirectory != workspace.Store(second.Id).DataDirectory, "each document has a separate recovery directory");
        bool blocked = false;
        try { workspace.Save(first.Id, secondPath, "wrong", new Dictionary<string, object>(), new string[0]); } catch (IOException) { blocked = true; }
        Assert(blocked && File.ReadAllText(secondPath) == "second", "save as cannot overwrite another open document");
        workspace.Save(first.Id, firstPath, "first saved", new Dictionary<string, object>(), new string[0]);
        Assert(workspace.Store(second.Id).Recovery() != null && File.ReadAllText(secondPath) == "second", "saving one file preserves another file's recovery and contents");
        var restarted = new WorkspaceStore(new FileStore(host.DataDirectory));
        Assert(restarted.Documents.Length == 1 && restarted.Documents[0].Id == second.Id, "restart discovers unsaved documents without restoring clean sessions");
        blocked = false;
        try { workspace.Close(new[] { first.Id, second.Id }, false); } catch (IOException) { blocked = true; }
        Assert(blocked && workspace.Documents.Length == 2, "close all is cancelled while any file remains dirty");
        workspace.Close(new[] { first.Id }, false);
        Assert(workspace.Store(second.Id).Recovery() != null, "closing one file does not delete another recovery journal");
        workspace.Close(new[] { second.Id }, true);
        Assert(new WorkspaceStore(new FileStore(host.DataDirectory)).Documents.Length == 0, "normal close does not reopen the previous workspace");
        var cached = workspace.Add(firstPath); workspace.Load(cached.Id);
        var snapshot = new Dictionary<string, object> {
            { "version", 1 }, { "documentId", cached.Id }, { "savedRevision", 0 },
            { "info", new Dictionary<string, object> { { "name", "first.md" }, { "path", firstPath }, { "hash", FileStore.TextHash("first saved") } } },
            { "session", new Dictionary<string, object> { { "source", "cache draft" }, { "revision", 3 }, { "past", new object[0] } } },
            { "annotations", new { marks = new[] { new { from = 0, to = 5, color = "blue", quote = "cache" } } } }
        };
        var acknowledged = (Dictionary<string, object>)host.Json.DeserializeObject(host.Json.Serialize(workspace.SaveSession(cached.Id, snapshot)));
        Assert((bool)acknowledged["persisted"] && (string)acknowledged["documentId"] == cached.Id && Convert.ToInt32(acknowledged["revision"]) == 3, "cold storage acknowledges the matching document and revision");
        var stored = (Dictionary<string, object>)workspace.ReadSession(cached.Id);
        Assert((string)((Dictionary<string, object>)stored["session"])["source"] == "cache draft", "cold storage retains document state without reading the disk original");
        var restartedCache = new WorkspaceStore(new FileStore(host.DataDirectory));
        var restoredCache = (Dictionary<string, object>)restartedCache.Load(cached.Id);
        Assert((string)restoredCache["text"] == "cache draft" && restoredCache["annotations"] != null, "cold storage preserves recovery text and annotations after restart");
        string cachePath = Path.Combine(workspace.Store(cached.Id).DataDirectory, "session.json");
        File.WriteAllText(cachePath, File.ReadAllText(cachePath).Replace("cache draft", "wrong draft"));
        blocked = false;
        try { workspace.ReadSession(cached.Id); } catch (IOException) { blocked = true; }
        Assert(blocked, "corrupt cold storage is rejected without loading mismatched content");
        workspace.Close(new[] { cached.Id }, true);
        string longProfile = Path.Combine(root, new string('p', Math.Max(8, 125 - root.Length)));
        var longWorkspace = new WorkspaceStore(new FileStore(longProfile));
        var longDraft = longWorkspace.Add(null); longWorkspace.Load(longDraft.Id);
        string imageData = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
        var picture = (Dictionary<string, object>)host.Json.DeserializeObject(host.Json.Serialize(longWorkspace.Store(longDraft.Id).ImportImage(imageData, "image/png")));
        Assert(File.Exists(FileStore.ResolveAsset(longWorkspace.Store(longDraft.Id).SourceDirectory, (string)picture["path"])), "isolated draft image writes keep long profile paths within native path limits");
    }
    private static void VerifyWindowOwnership(string root) {
        var shared = new WorkspaceStore(new FileStore(Path.Combine(root, "window-profile")));
        var source = shared.ForWindow(Guid.NewGuid().ToString("N"));
        var destination = shared.ForWindow(Guid.NewGuid().ToString("N"));
        var document = source.Add(null); source.Load(document.Id);
        var sourceStore = source.Store(document.Id);
        sourceStore.SaveRecovery(new Dictionary<string, object> { { "text", "unsaved window draft" }, { "documentId", document.Id }, { "revision", 4 } });
        source.MarkDirty(document.Id, true);
        var sibling = destination.Add(null); destination.Load(sibling.Id);
        Assert(source.Documents.Length == 1 && destination.Documents.Length == 1, "windows list only their own documents");
        bool rejected = false;
        try { destination.Close(new[] { document.Id }, true); } catch (IOException) { rejected = true; }
        Assert(rejected && source.Documents.Length == 1, "a window cannot close another window's document");
        source.StageMove(document.Id, destination);
        Assert(source.Documents.Length == 1 && destination.Documents.Length == 2, "staged move keeps the source until target acknowledgement");
        rejected = false;
        try { destination.MarkDirty(document.Id, false); } catch (IOException) { rejected = true; }
        Assert(rejected, "staged target cannot write or clear the source draft");
        source.CancelMove(document.Id, destination);
        Assert(source.Documents.Length == 1 && destination.Documents.Length == 1 && sourceStore.Recovery() != null, "failed window creation rolls ownership back without clearing recovery");
        source.StageMove(document.Id, destination); source.CommitMove(document.Id, destination);
        Assert(source.Documents.Length == 0 && destination.Documents.Length == 2, "acknowledged move transfers ownership exactly once");
        Assert(Object.ReferenceEquals(sourceStore, destination.Store(document.Id)), "window transfer preserves the file baseline and draft image directory");
        source.Close(new string[0], false);
        Assert(destination.Store(document.Id).Recovery() != null, "closing the source window preserves the transferred draft");
        destination.Close(new[] { sibling.Id }, false);
        Assert(destination.Documents.Length == 1, "closing a sibling document leaves the moved document intact");
        destination.Close(new[] { document.Id }, true);
    }
    private static void VerifyRelativeImageAccess(string root) {
        string project = Path.Combine(root, "image-project");
        string documents = Path.Combine(project, "docs", "chapter");
        string images = Path.Combine(project, "images");
        Directory.CreateDirectory(documents); Directory.CreateDirectory(images);
        string document = Path.Combine(documents, "reference.md");
        File.WriteAllText(document, "# Images");
        string name = "P02 #100% \u4e2d.svg";
        string image = Path.Combine(images, name);
        File.WriteAllText(image, "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"80\" height=\"40\"><rect width=\"80\" height=\"40\" fill=\"green\"/></svg>");
        var store = new FileStore(Path.Combine(root, "relative-image-profile"));
        store.Open(document);
        string reference = "../../images/" + Uri.EscapeDataString(name);
        var result = (Dictionary<string, object>)store.Json.DeserializeObject(store.Json.Serialize(store.ReadImage(reference)));
        Assert((string)result["mime"] == "image/svg+xml" && Convert.FromBase64String((string)result["data"]).Length == File.ReadAllBytes(image).Length, "parent SVG images render automatically without an authorization step");
        Assert(store.ResolveImagePath(reference) == image, "relative image references resolve against the Markdown directory");
        Assert(store.ResolveImagePath(image) == image && store.ResolveImagePath(new Uri(image).AbsoluteUri) == image, "absolute local and file URI images resolve without directory grants");
        Assert(store.ResolveImagePath("../../../outside.png") == Path.Combine(root, "outside.png"), "local image reads may reference other local directories");
        var other = new FileStore(Path.Combine(root, "other-image-profile")); other.Open(document);
        Assert(other.ReadImage(reference) != null, "reopening a document does not require image authorization");
        bool blocked = false;
        try { store.ReadImage("https://example.invalid/image.png"); } catch (IOException) { blocked = true; }
        Assert(blocked, "automatic local access does not enable background network downloads");
        blocked = false;
        try { store.ReadImage(document); } catch (IOException) { blocked = true; }
        Assert(blocked, "image loading does not expose non-image files");
        string sibling = Path.Combine(project, "docs", "other"); Directory.CreateDirectory(sibling);
        string copied = Path.Combine(sibling, "copy.md");
        store.Save(copied, "# Images", new Dictionary<string, object>(), new[] { reference });
        Assert(File.Exists(copied) && store.ResolveImagePath(reference) == image, "save as preserves parent references when they still resolve to the same image");
        blocked = false;
        string distant = Path.Combine(root, "other-project", "docs", "copy.md");
        try { store.Save(distant, "Wrong", new Dictionary<string, object>(), new[] { reference }); } catch (IOException) { blocked = true; }
        Assert(blocked && !File.Exists(distant), "automatic image reads do not permit writes outside the chosen save destination");
        blocked = false;
        try { store.Save(copied, new string('x', 24 * 1024 * 1024) + "\n", new Dictionary<string, object>(), new string[0]); } catch (IOException) { blocked = true; }
        Assert(blocked && File.ReadAllText(copied) == "# Images", "oversized saved Markdown is rejected before overwriting the previous document");
        store.New();
        Assert(File.ReadAllText(document) == "# Images", "reading relative images does not rewrite the Markdown document");
    }
    public static int Main() {
        string root = Path.Combine(Path.GetTempPath(), "Inklet-tests-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try {
            VerifyWorkspace(root);
            VerifyWindowOwnership(root);
            VerifyRelativeImageAccess(root);
            var store = new FileStore(Path.Combine(root, "profile"));
            string document = Path.Combine(root, "notes.md");
            File.WriteAllText(document, "# Title\r\n\r\nOriginal\r\n", new UTF8Encoding(true));
            store.Open(document);
            store.Save(document, "# Title\n\nUpdated\n", new Dictionary<string, object> { { "marks", new object[0] } }, new string[0]);
            Assert(File.ReadAllText(document).Contains("\r\n"), "preserves CRLF");
            Assert(File.ReadAllBytes(document)[0] == 239, "preserves UTF-8 BOM");
            Assert(File.ReadAllText(Path.Combine(root, ".inklet-backups", "notes.md.bak")).Contains("Original"), "retains previous source backup");
            Assert(!File.Exists(document + ".inklet.json"), "zero sidecar clutter: saving without marks does not create .inklet.json next to .md");
            store.Save(document, "# Title\n\nUpdated\n", new Dictionary<string, object> {
                { "marks", new object[] { new Dictionary<string, object> { { "from", 0 }, { "to", 7 }, { "color", "yellow" }, { "quote", "# Title" } } } }
            }, new string[0]);
            Assert(!File.Exists(document + ".inklet.json"), "zero sidecar clutter: saving with marks stores annotations in centralized AppData without creating .inklet.json next to .md");
            Assert(File.Exists(AnnotationStore.EntryPath(Path.Combine(root, "profile"), document)), "centralized AnnotationStore entry saved in profile/annotations");
            var reopenedWithMarks = store.Open(document);
            Assert(reopenedWithMarks["annotations"] != null, "reopening document restores centralized annotations seamlessly");
            File.WriteAllText(document, "External edit");
            bool conflict = false;
            try { store.Save(document, "Wrong", new Dictionary<string, object>(), new string[0]); } catch (IOException) { conflict = true; }
            Assert(conflict && File.ReadAllText(document) == "External edit", "external edits are not overwritten");
            string originalStamp = store.CurrentStamp;
            var external = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(store.ReadExternal(document)));
            Assert((string)external["text"] == "External edit", "reads external document without saving it");
            Assert(store.CurrentStamp == originalStamp, "external preview does not advance the save baseline");
            Assert(!store.AcceptExternal(document, "wrong-stamp"), "rejects an unrecognized external snapshot");
            store.SaveRecovery(new Dictionary<string, object> { { "text", "discarded local draft" } });
            Assert(store.AcceptExternal(document, (string)external["stamp"]), "adopts only the external snapshot displayed by the editor");
            Assert(store.Recovery() == null, "accepting disk contents clears the discarded recovery draft");
            Assert(store.CurrentStamp == store.Stamp(document) && !store.HasBom, "accepted snapshot updates stamp and file encoding metadata");
            Assert(store.ReadExternal(document) == null, "unchanged disk content produces no reload");
            File.WriteAllText(document, "External second edit");
            external = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(store.ReadExternal(document)));
            File.WriteAllText(document, "External third edit");
            Assert(store.AcceptExternal(document, (string)external["stamp"]), "can acknowledge a displayed snapshot while disk changes again");
            bool racingConflict = false;
            try { store.Save(document, "Do not overwrite third edit", new Dictionary<string, object>(), new string[0]); } catch (IOException) { racingConflict = true; }
            Assert(racingConflict && File.ReadAllText(document) == "External third edit", "a newer disk write remains protected after snapshot acknowledgement");
            Assert(store.ReadExternal(Path.Combine(root, "other.md")) == null, "external reads cannot switch the current document");
            bool blocked = false;
            try { FileStore.ResolveAsset(root, "../escape.png"); } catch (IOException) { blocked = true; }
            Assert(blocked, "blocks asset path traversal");
            store.New();
            byte[] image = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==");
            var imported = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(store.ImportImage(Convert.ToBase64String(image), "image/png")));
            string relative = (string)imported["path"];
            Assert(File.Exists(FileStore.ResolveAsset(store.SourceDirectory, relative)), "draft image stored locally");
            string destination = Path.Combine(root, "new-folder", "saved.md");
            store.Save(destination, "![picture](" + relative + ")", new Dictionary<string, object>(), new[] { relative });
            Assert(File.Exists(FileStore.ResolveAsset(Path.GetDirectoryName(destination), relative)), "first save migrates draft image");
            var importedSharedAssets = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(store.ImportImage(Convert.ToBase64String(image), "image/png", "assets")));
            string sharedRelative = (string)importedSharedAssets["path"];
            Assert(sharedRelative.StartsWith("assets/", StringComparison.Ordinal) && File.Exists(FileStore.ResolveAsset(store.SourceDirectory, sharedRelative)), "assets folderMode stores image inside ./assets/ directory");
            var importedDocAssets = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(store.ImportImage(Convert.ToBase64String(image), "image/png", "doc-assets")));
            string docAssetsRelative = (string)importedDocAssets["path"];
            Assert(docAssetsRelative.StartsWith("saved.assets/", StringComparison.Ordinal) && File.Exists(FileStore.ResolveAsset(store.SourceDirectory, docAssetsRelative)), "doc-assets folderMode stores image inside ./<doc>.assets/ directory");
            string imageName = "\u6D41\u7A0B \u793A\u610F 100%.png";
            File.WriteAllBytes(Path.Combine(store.SourceDirectory, imageName), image);
            var exportedImage = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(store.ReadImage(Uri.EscapeDataString(imageName))));
            Assert((string)exportedImage["data"] == Convert.ToBase64String(image), "exports a real image with encoded Chinese spaces and percent signs");
            Assert((string)exportedImage["mime"] == "image/png", "export image retains its actual MIME type");
            string missingImageName = "\u5360\u4F4D\uFF1AMD\u8F6CWord\u65F6\u7531\u6A21\u677F\u5C01\u9762\u5E26\u5165";
            string missingImageMessage = "";
            try { store.ReadImage(Uri.EscapeDataString(missingImageName)); } catch (IOException error) { missingImageMessage = error.Message; }
            Assert(missingImageMessage.Contains(missingImageName) && !missingImageMessage.Contains("%E"), "missing image errors show a readable original path");
            bool exportBlocked = false;
            try { store.ReadImage("%2e%2e/escape.png"); } catch (IOException) { exportBlocked = true; }
            Assert(exportBlocked, "image export still blocks encoded directory traversal");
            store.SaveRecovery(new Dictionary<string, object> { { "text", "unsaved" } });
            Assert(store.Recovery() != null, "recovery survives serialization");
            store.SaveRecovery(new Dictionary<string, object> { { "text", "newer draft" } });
            File.WriteAllText(Path.Combine(store.DataDirectory, "recovery.json"), "{truncated");
            var recovered = (Dictionary<string, object>)new FileStore(store.DataDirectory).Recovery();
            Assert((string)recovered["text"] == "unsaved", "corrupt latest snapshot falls back to the previous durable copy");
            Assert((bool)recovered["recoveredPreviousSnapshot"], "fallback recovery is explicitly identified");
            store.ClearRecovery();
            Assert(store.Recovery() == null, "saved recovery is cleared");
            Assert(!File.Exists(Path.Combine(store.DataDirectory, ".inklet-backups", "recovery.json.bak")), "discard removes the fallback copy too");
            store.SaveRecovery(new Dictionary<string, object> { { "text", "start" }, { "documentId", "journal-test" }, { "revision", 1 } });
            store.AppendRecovery(new Dictionary<string, object> {
                { "documentId", "journal-test" }, { "baseRevision", 1 }, { "revision", 2 },
                { "change", new Dictionary<string, object> { { "from", 5 }, { "to", 5 }, { "insert", " durable" } } }
            });
            File.AppendAllText(Path.Combine(store.DataDirectory, "recovery.jsonl"), "{torn", Encoding.UTF8);
            recovered = (Dictionary<string, object>)new FileStore(store.DataDirectory).Recovery();
            Assert((string)recovered["text"] == "start durable", "journal replays acknowledged input after process restart");
            Assert((bool)recovered["recoveredPartialJournal"], "torn journal tail retains the last valid state");
            var wrongBase = store.Json.Deserialize<Dictionary<string, object>>(store.Json.Serialize(store.AppendRecovery(new Dictionary<string, object> {
                { "documentId", "other-document" }, { "baseRevision", 1 }, { "revision", 2 },
                { "change", new Dictionary<string, object> { { "from", 0 }, { "to", 0 }, { "insert", "wrong" } } }
            })));
            Assert((bool)wrongBase["needsSnapshot"], "stale or foreign document deltas require a new snapshot");
            store.ClearRecovery();
            string registryPath = @"Software\Inklet\Tests\" + Guid.NewGuid().ToString("N");
            try {
                using (var sandbox = Registry.CurrentUser.CreateSubKey(registryPath)) {
                    using (var previous = sandbox.CreateSubKey(@"Software\Classes\.md")) previous.SetValue("", "Existing.Markdown");
                    string executable = Path.Combine(root, "Inklet.exe");
                    File.Copy(System.Reflection.Assembly.GetExecutingAssembly().Location, executable);
                    File.WriteAllBytes(Path.Combine(root, ShellIntegration.DocumentIconName), image);
                    ShellIntegration.Register(sandbox, executable);
                    using (var association = sandbox.OpenSubKey(@"Software\Classes\Inklet.Markdown\shell\open\command")) {
                        Assert((string)association.GetValue("") == "\"" + executable + "\" \"%1\"", "association quotes executable and document path");
                    }
                    using (var previous = sandbox.OpenSubKey(@"Software\Classes\.md")) Assert((string)previous.GetValue("") == "Existing.Markdown", "registration preserves existing default application");
                    using (var userChoice = sandbox.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.md\UserChoice")) Assert(userChoice == null, "registration does not write protected UserChoice");
                    using (var capability = sandbox.OpenSubKey(@"Software\Inklet\Capabilities\FileAssociations")) Assert((string)capability.GetValue(".md") == ShellIntegration.ProgId, "Markdown capability points to registered ProgID");
                    using (var documentIcon = sandbox.OpenSubKey(@"Software\Classes\Inklet.Markdown\DefaultIcon")) Assert((string)documentIcon.GetValue("") == "\"" + Path.Combine(root, "Markdown.ico") + "\",0", "Markdown files use their own document icon");
                    using (var application = sandbox.OpenSubKey(@"Software\Inklet\Capabilities")) Assert((string)application.GetValue("ApplicationIcon") == "\"" + executable + "\",0", "the application keeps its original logo icon");
                    Assert(!ShellIntegration.RefreshRegistration(sandbox, executable), "correct registration does not rewrite itself on every launch");
                    using (var old = sandbox.CreateSubKey(@"Software\Classes\Inklet.Markdown\shell\open\command")) old.SetValue("", "\"" + Path.Combine(root, "missing-old", "Inklet.exe") + "\" \"%1\"");
                    Assert(ShellIntegration.RefreshRegistration(sandbox, executable), "a relocated or removed old version is replaced by the launched version");
                    using (var association = sandbox.OpenSubKey(@"Software\Classes\Inklet.Markdown\shell\open\command")) Assert((string)association.GetValue("") == "\"" + executable + "\" \"%1\"", "registration repair targets the launched executable");
                    Assert(ShellIntegration.CanUpgradeRegistration("0.5.0.0", "0.6.1.0") && !ShellIntegration.CanUpgradeRegistration("0.6.1.0", "0.5.0.0"), "older versions cannot downgrade an existing association");
                    Assert(ShellIntegration.CanForwardVersion("0.6.1.0", "0.6.1.0") && !ShellIntegration.CanForwardVersion("0.5.0.0", "0.6.1.0"), "file forwarding requires the same application version");
                    using (var fresh = sandbox.CreateSubKey("Unregistered")) Assert(!ShellIntegration.RefreshRegistration(fresh, executable), "startup repair does not claim file types that were never registered");
                }
            } finally { Registry.CurrentUser.DeleteSubKeyTree(registryPath, false); }
            string resourceFile = Path.Combine(root, "Inklet.resources");
            using (var archive = ZipFile.Open(resourceFile, ZipArchiveMode.Create)) {
                using (var writer = new StreamWriter(archive.CreateEntry("index.html").Open())) writer.Write("<h1>Inklet</h1>");
                using (var writer = new StreamWriter(archive.CreateEntry("assets\\worker.js").Open())) writer.Write("self.onmessage = () => {};");
            }
            using (var resources = new ResourcePack(resourceFile)) {
                string mime;
                using (var content = resources.Open("index.html", out mime)) {
                    Assert(mime.StartsWith("text/html"), "packed HTML retains its content type");
                    using (var reader = new StreamReader(content)) Assert(reader.ReadToEnd() == "<h1>Inklet</h1>", "packed resource bytes are decompressed without disk extraction");
                }
                using (var content = resources.Open("assets/worker.js", out mime)) Assert(content != null && mime.StartsWith("text/javascript"), "packed workers are available with script MIME type");
                Assert(resources.Open("../notes.md", out mime) == null && resources.Open("assets\\worker.js", out mime) == null, "packed resource lookup rejects path traversal");
                Assert(resources.Open("missing.js", out mime) == null, "missing packed resources are not substituted silently");
            }
            var historyStore = new FileStore(Path.Combine(root, "history-profile"));
            string historyFile = Path.Combine(root, "History with spaces.md");
            File.WriteAllText(historyFile, "# Original history file", new UTF8Encoding(false));
            historyStore.Open(historyFile);
            var historyEntries = new OpenHistory(historyStore.DataDirectory).Read();
            Assert(historyEntries.Count == 1 && historyEntries[0].Path == historyFile, "successful Markdown opens persist original paths");
            DateTimeOffset openedAt;
            Assert(DateTimeOffset.TryParse(historyEntries[0].OpenedAt, out openedAt), "history records include a valid timestamp");
            historyStore.Open(historyStore.History.Resolve(historyEntries[0].Id));
            Assert(historyStore.History.Read().Count == 2, "reopening from history records a new visit");
            File.Move(historyFile, historyFile + ".moved");
            bool missingHistory = false;
            try { historyStore.History.Resolve(historyEntries[0].Id); } catch (FileNotFoundException error) { missingHistory = error.Message.StartsWith("原地址无该文件。"); }
            Assert(missingHistory && historyStore.History.Read().Count == 2, "moved history files report their original location without deleting history");
            Assert(historyStore.CurrentPath == historyFile, "failed history lookup does not switch the current document");
            File.WriteAllText(Path.Combine(historyStore.DataDirectory, "open-history.json"), "{broken");
            Assert(historyStore.History.Read().Count == 1, "history can fall back to its previous valid copy");
            var historySeed = new List<OpenHistoryEntry>();
            for (int index = 0; index <= OpenHistory.MaximumEntries; index++) historySeed.Add(new OpenHistoryEntry { Id = "entry-" + index, Path = historyFile, Name = "History with spaces.md", OpenedAt = DateTimeOffset.UtcNow.ToString("O") });
            File.WriteAllText(Path.Combine(historyStore.DataDirectory, "open-history.json"), historyStore.Json.Serialize(historySeed));
            File.Move(historyFile + ".moved", historyFile);
            historyStore.Open(historyFile);
            historyEntries = historyStore.History.Read();
            Assert(historyEntries.Count == OpenHistory.MaximumEntries && !historyEntries[0].Id.StartsWith("entry-"), "history retains the newest 200 visits after another successful open");
            string invalidHistoryFile = Path.Combine(root, "Invalid history.md");
            File.WriteAllBytes(invalidHistoryFile, new byte[] { 255, 254, 0 });
            bool rejectedHistoryFile = false;
            try { historyStore.Open(invalidHistoryFile); } catch (IOException) { rejectedHistoryFile = true; }
            Assert(rejectedHistoryFile && historyStore.CurrentPath == historyFile && historyStore.History.Read()[0].Id == historyEntries[0].Id, "failed document opens neither record a visit nor switch the document");
            var emptyHistoryStore = new FileStore(Path.Combine(root, "corrupt-history-profile"));
            File.WriteAllText(Path.Combine(emptyHistoryStore.DataDirectory, "open-history.json"), "not json");
            Assert(emptyHistoryStore.History.Read().Count == 0, "corrupt history without a backup does not prevent startup");
            var readingProfile = new FileStore(Path.Combine(root, "reading-profile"));
            var readingHistory = new ReadingHistory(readingProfile.DataDirectory);
            var firstReading = new ReadingPosition { Path = historyFile, Hash = FileStore.TextHash("original"), SourcePosition = 120, Heading = "Chapter", HeadingLevel = 2, HeadingOccurrence = 0, BlockProgress = 0.4, ActivePane = "rich", FallbackScrollTop = 500 };
            Assert(readingHistory.Read(historyFile) == null, "new documents have no reading position");
            readingHistory.Record(firstReading);
            Assert(readingHistory.Read(historyFile.ToUpperInvariant()).SourcePosition == 120, "reading positions use case-insensitive full Windows paths");
            var secondReading = new ReadingPosition { Path = invalidHistoryFile, SourcePosition = 30, Heading = "Other", HeadingLevel = 1, BlockProgress = 0, ActivePane = "source", FallbackScrollTop = 10 };
            readingHistory.Record(secondReading);
            firstReading.SourcePosition = 240; readingHistory.Record(firstReading);
            Assert(new ReadingHistory(readingProfile.DataDirectory).Read(historyFile).SourcePosition == 240 && readingHistory.Read(invalidHistoryFile).SourcePosition == 30, "reading history persists independent latest positions per file");
            Assert(readingProfile.Json.Deserialize<List<ReadingPosition>>(File.ReadAllText(Path.Combine(readingProfile.DataDirectory, "reading-positions.json"))).Count == 2, "reading visits update an existing record rather than append duplicate paths");
            bool invalidReading = false;
            try { readingHistory.Record(new ReadingPosition { Path = historyFile, SourcePosition = -1, ActivePane = "rich" }); } catch (ArgumentException) { invalidReading = true; }
            Assert(invalidReading && readingHistory.Read(historyFile).SourcePosition == 240, "invalid reading metadata cannot overwrite a valid position");
            File.WriteAllText(Path.Combine(readingProfile.DataDirectory, "reading-positions.json"), "{broken");
            Assert(readingHistory.Read(historyFile).SourcePosition == 120, "reading history recovers its preceding atomic backup");
            Assert(readingHistory.Read(Path.Combine(root, "different", Path.GetFileName(historyFile))) == null, "same filename in another folder does not inherit reading state");
            var sessionStore = new FileStore(Path.Combine(root, "session-profile"));
            Assert(sessionStore.ReadLastDocumentPath() == null, "first launch has no remembered document");
            sessionStore.Open(historyFile);
            Assert(sessionStore.ReadLastDocumentPath() == historyFile, "upgrades can fall back to their existing open history");
            sessionStore.RememberLastDocument();
            Assert(new FileStore(sessionStore.DataDirectory).ReadLastDocumentPath() == historyFile, "last closed file survives a new store instance");
            string savedAsPath = Path.Combine(root, "Session saved as.md");
            sessionStore.Save(savedAsPath, "# Saved as", new Dictionary<string, object>(), new string[0]);
            Assert(sessionStore.ReadLastDocumentPath() == historyFile, "changing documents alone does not overwrite the last closed state");
            sessionStore.RememberLastDocument();
            Assert(new FileStore(sessionStore.DataDirectory).ReadLastDocumentPath() == savedAsPath, "closing after save-as remembers the new file path");
            File.Move(savedAsPath, savedAsPath + ".moved");
            Assert(sessionStore.ReadLastDocumentPath() == savedAsPath, "missing last documents retain their original path for a startup warning");
            sessionStore.New(); sessionStore.RememberLastDocument();
            Assert(new FileStore(sessionStore.DataDirectory).ReadLastDocumentPath() == null, "closing an empty document does not reopen an older history entry");
            File.WriteAllText(Path.Combine(sessionStore.DataDirectory, "last-document.json"), "{broken");
            Assert(sessionStore.ReadLastDocumentPath() == null, "corrupt last-document metadata does not prevent startup");
            string diagnosticsDirectory = Path.Combine(root, "diagnostic-profile");
            var diagnostics = new RuntimeDiagnostics(diagnosticsDirectory);
            var diagnostic = new RuntimeDiagnostic { AppVersion = "test", WebViewVersion = "test-runtime", Kind = "RenderProcessExited", Reason = "Crashed", ExitCode = unchecked((int)0x80000003), Dirty = true, DocumentLength = 4000, SearchActive = true, QueryLength = 5, MatchCount = 20 };
            diagnostics.Append(diagnostic);
            var diagnosticData = historyStore.Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(diagnostics.LogPath));
            Assert((string)diagnosticData["ExitCodeHex"] == "0x80000003", "diagnostic logs preserve signed native exit codes as hexadecimal");
            Assert(diagnosticData.ContainsKey("TimeUtc") && diagnosticData.ContainsKey("WebViewVersion") && diagnosticData.ContainsKey("QueryLength"), "diagnostic records contain timestamp, runtime and numeric search context");
            Assert(!diagnosticData.ContainsKey("Text") && !diagnosticData.ContainsKey("Path") && !diagnosticData.ContainsKey("Query"), "diagnostic schema excludes document text, paths and search terms");
            File.WriteAllText(diagnostics.LogPath, new string('x', RuntimeDiagnostics.MaximumBytes));
            diagnostics.Append(diagnostic);
            Assert(new FileInfo(diagnostics.LogPath).Length < RuntimeDiagnostics.MaximumBytes && File.Exists(diagnostics.LogPath + ".previous"), "diagnostic logs rotate at the configured size limit");
            Assert(SpeechService.GenerateSecMsGecV2(1700000000.0) == "2CD23A2CA0B2595A-F3C846C370E05F9CC83ACC5F995C5F5D87A4D0F14CE8936A0F902E64099E38A2" &&
                SpeechService.GenerateSecMsGecV2(1794000123.0) == "6EA6AF6A0550F520-17E5A544A1EFE811EA5248AFBD9780637964201A6D3A15ADE53A30AB9D066A4F", "speech token generator matches Edge Neural TTS v2 vectors");
            string ssml = SpeechService.FormatSsml("A & B <C>", "zh-CN-YunyangNeural", "1.25", "-6Hz");
            Assert(ssml.Contains("voice name='zh-CN-YunyangNeural'") && ssml.Contains("rate='+25%'") && ssml.Contains("pitch='-6Hz'") && ssml.Contains("A &amp; B &lt;C&gt;"), "speech SSML escapes XML entities and normalizes voice, rate and pitch");
            string multiSsml = SpeechService.FormatSsml("中英混读测试", "en-US-AvaMultilingualNeural", "1.0", "+4Hz");
            Assert(multiSsml.Contains("voice name='en-US-AvaMultilingualNeural'") && multiSsml.Contains("xml:lang='zh-CN'") && multiSsml.Contains("pitch='+4Hz'"), "multilingual neural voice keeps zh-CN reading context");
            string twSsml = SpeechService.FormatSsml("书卷朗读", "zh-TW-HsiaoChenNeural", "1.0");
            Assert(twSsml.Contains("xml:lang='zh-TW'"), "traditional Chinese voice uses zh-TW xml:lang");
            Assert(AutoUpdater.IsVersionNewer("0.11.19", "0.11.20") && !AutoUpdater.IsVersionNewer("0.11.20", "0.11.20") && !AutoUpdater.IsVersionNewer("0.11.20", "0.11.19"), "AutoUpdater compares semantic versions accurately");
            string updateTestDir = Path.Combine(root, "update-sandbox");
            Directory.CreateDirectory(updateTestDir);
            string dummyExe = Path.Combine(updateTestDir, "Inklet.exe");
            string dummyRes = Path.Combine(updateTestDir, "Inklet.resources");
            File.WriteAllBytes(dummyExe, new byte[] { 0x4D, 0x5A, 0x01, 0x02 });
            File.WriteAllText(dummyRes, "old-resources");
            string zipPayloadPath = Path.Combine(updateTestDir, "Inklet-9.9.9-Windows-x64.zip");
            using (var zip = ZipFile.Open(zipPayloadPath, ZipArchiveMode.Create)) {
                var e1 = zip.CreateEntry("Inklet-9.9.9/Inklet.exe");
                using (var s = e1.Open()) { byte[] b = new byte[2048]; b[0] = 0x4D; b[1] = 0x5A; b[2] = 0x99; s.Write(b, 0, b.Length); }
                var e2 = zip.CreateEntry("Inklet-9.9.9/Inklet.resources");
                using (var w = new StreamWriter(e2.Open())) w.Write("new-resources-9.9.9");
            }
            string zipSha = AutoUpdater.ComputeFileSha256Upper(zipPayloadPath);
            string manifestPath = Path.Combine(updateTestDir, "version.json");
            File.WriteAllText(manifestPath, "{\"productId\":\"inklet\",\"latestVersion\":\"9.9.9\",\"publishedAt\":\"2026-12-01\",\"summary\":\"新增软件说明在线更新与启动自动一键升级\",\"exeUrl\":\"" + zipPayloadPath.Replace("\\", "\\\\") + "\",\"sha256\":\"" + zipSha + "\",\"notes\":[\"软件说明新增在线更新检测与自动提示开关\",\"启动自动检测新版本并弹出玉露绿毛玻璃一键更新弹窗\"]}", Encoding.UTF8);
            var parsedManifest = AutoUpdater.CheckForUpdate("0.11.19", manifestPath);
            Assert(parsedManifest != null && parsedManifest.LatestVersion == "9.9.9" && parsedManifest.Changelog.Count == 2, "AutoUpdater parses local and remote version.json manifests");
            string applyErr;
            bool applied = AutoUpdater.DownloadVerifyAndApplyUpdate(parsedManifest, dummyExe, false, null, null, out applyErr);
            Assert(applied && String.IsNullOrEmpty(applyErr) && File.ReadAllBytes(dummyExe)[2] == 0x99 && File.ReadAllText(dummyRes) == "new-resources-9.9.9", "AutoUpdater atomically extracts and replaces Inklet.exe and Inklet.resources from portable zip");
            AutoUpdater.CleanupStaleUpdateBackups(updateTestDir);
            Assert(Directory.GetFiles(updateTestDir, "*.old_*").Length == 0, "AutoUpdater cleans up backup files on next startup");
            string cleanProfileDir = Path.Combine(root, "clean-startup-profile");
            var cleanStore = new FileStore(cleanProfileDir);
            var cleanWorkspace = new WorkspaceStore(cleanStore);
            var cleanUntitled = cleanWorkspace.Add(null);
            cleanWorkspace.Load(cleanUntitled.Id);
            Assert(!Directory.Exists(Path.Combine(cleanProfileDir, "drafts")) && !Directory.Exists(Path.Combine(cleanProfileDir, "workspace", cleanUntitled.Id)), "startup and untitled placeholder load do not create empty draft or workspace directories");
            Directory.CreateDirectory(Path.Combine(cleanProfileDir, "drafts", "orphan-empty-draft"));
            Directory.CreateDirectory(Path.Combine(cleanProfileDir, "workspace", "00000000000000000000000000000000", "draft"));
            cleanStore.CleanupOrphanDrafts();
            cleanWorkspace.CleanupOrphanFolders();
            Assert(Directory.GetDirectories(Path.Combine(cleanProfileDir, "drafts")).Length == 0 && Directory.GetDirectories(Path.Combine(cleanProfileDir, "workspace")).Length == 0, "background storage cleanup removes orphan empty draft and workspace folders");

            // P1-1: FolderExplorer lazy listing, path-traversal guard, create, rename, delete, and workspace relocation
            string vaultRoot = Path.Combine(root, "knowledge-vault");
            Directory.CreateDirectory(vaultRoot);
            Directory.CreateDirectory(Path.Combine(vaultRoot, ".git"));
            Directory.CreateDirectory(Path.Combine(vaultRoot, "node_modules"));
            Directory.CreateDirectory(Path.Combine(vaultRoot, "01-Notes"));
            File.WriteAllText(Path.Combine(vaultRoot, "README.md"), "# Vault\n");
            File.WriteAllText(Path.Combine(vaultRoot, "README.md.inklet.json"), "{}");
            File.WriteAllBytes(Path.Combine(vaultRoot, "logo.png"), new byte[] { 137, 80, 78, 71 });
            File.WriteAllText(Path.Combine(vaultRoot, "01-Notes", "chapter-1.md"), "# Chapter 1\n");

            var rootListing = FolderExplorer.ListDirectory(vaultRoot);
            var rootEntries = (object[])rootListing["entries"];
            Assert(Convert.ToString(rootListing["rootName"]) == "knowledge-vault" && rootEntries.Length == 2, "FolderExplorer lists subfolders and markdown files while ignoring .git, node_modules, .inklet.json, and binary assets");
            var firstEntry = (Dictionary<string, object>)rootEntries[0];
            var secondEntry = (Dictionary<string, object>)rootEntries[1];
            Assert(Convert.ToString(firstEntry["kind"]) == "directory" && Convert.ToString(firstEntry["name"]) == "01-Notes" &&
                   Convert.ToString(secondEntry["kind"]) == "file" && Convert.ToString(secondEntry["name"]) == "README.md",
                   "FolderExplorer sorts directories first followed by markdown files");

            bool blockedTraversal = false;
            try { FolderExplorer.EnsureWithinRoot(vaultRoot, @"..\outside.md"); } catch (IOException) { blockedTraversal = true; }
            Assert(blockedTraversal, "FolderExplorer blocks path traversal outside the mounted root");

            bool blockedRootDelete = false;
            try { FolderExplorer.DeleteEntry(vaultRoot, vaultRoot); } catch (IOException) { blockedRootDelete = true; }
            Assert(blockedRootDelete, "FolderExplorer refuses to delete the mounted root directory itself");

            var createdEntry = FolderExplorer.CreateEntry(vaultRoot, Path.Combine(vaultRoot, "01-Notes"), "draft-idea");
            string createdFilePath = Convert.ToString(createdEntry["path"]);
            Assert(File.Exists(createdFilePath) && Path.GetFileName(createdFilePath) == "draft-idea.md" && File.ReadAllText(createdFilePath).StartsWith("# draft-idea"),
                   "FolderExplorer creates UTF-8 markdown files with automatic .md extension");

            var folderWorkspace = new WorkspaceStore(new FileStore(Path.Combine(root, "folder-ws-profile")));
            var openChap = folderWorkspace.Add(Path.Combine(vaultRoot, "01-Notes", "chapter-1.md"));
            folderWorkspace.Load(openChap.Id);
            var renamedFile = FolderExplorer.RenameEntry(vaultRoot, openChap.Path, "chapter-one");
            var relocatedDocs = folderWorkspace.RelocatePath(Convert.ToString(renamedFile["oldPath"]), Convert.ToString(renamedFile["path"]));
            Assert(relocatedDocs.Length == 1 && openChap.Name == "chapter-one.md" && openChap.Path.EndsWith("chapter-one.md") &&
                   folderWorkspace.Store(openChap.Id).CurrentPath == openChap.Path,
                   "FolderExplorer rename updates open workspace document and FileStore CurrentPath");

            var renamedFolder = FolderExplorer.RenameEntry(vaultRoot, Path.Combine(vaultRoot, "01-Notes"), "01-Archive");
            folderWorkspace.RelocatePath(Convert.ToString(renamedFolder["oldPath"]), Convert.ToString(renamedFolder["path"]));
            Assert(openChap.Path == Path.Combine(vaultRoot, "01-Archive", "chapter-one.md"), "FolderExplorer directory rename relocates nested open documents");

            string[] affectedBeforeDelete = folderWorkspace.FindOpenIdsUnder(Path.Combine(vaultRoot, "01-Archive"));
            Assert(affectedBeforeDelete.Length == 1 && affectedBeforeDelete[0] == openChap.Id, "WorkspaceStore finds open documents inside a folder slated for deletion");
            folderWorkspace.Close(affectedBeforeDelete, true);
            FolderExplorer.DeleteEntry(vaultRoot, Path.Combine(vaultRoot, "01-Archive"));
            Assert(!Directory.Exists(Path.Combine(vaultRoot, "01-Archive")), "FolderExplorer deletes subfolder cleanly after closing open documents");

            // P2-1: ExportService.ResolvePdfPageSetup (A4/Letter/A3/B5, landscape, margins, header/footer)
            var defaultPdfSetup = ExportService.ResolvePdfPageSetup(new Dictionary<string, object>(), "默认文档");
            Assert(defaultPdfSetup.PageSize == "A4" && !defaultPdfSetup.Landscape && Math.Abs(defaultPdfSetup.PageWidth - 8.2677) < 0.01 &&
                   Math.Abs(defaultPdfSetup.MarginTop - 0.7087) < 0.01 && !defaultPdfSetup.HeaderAndFooter,
                   "ExportService defaults to A4 portrait with normal 18mm margins and no header/footer");

            var customPdfSetup = ExportService.ResolvePdfPageSetup(new Dictionary<string, object> {
                { "pageSize", "Letter" },
                { "orientation", "landscape" },
                { "margins", "narrow" },
                { "headerAndFooter", true },
                { "title", "季度架构评审" }
            }, "fallback");
            Assert(customPdfSetup.PageSize == "Letter" && customPdfSetup.Landscape &&
                   Math.Abs(customPdfSetup.PageWidth - 8.5) < 0.01 && Math.Abs(customPdfSetup.PageHeight - 11.0) < 0.01 &&
                   Math.Abs(customPdfSetup.MarginLeft - 0.4724) < 0.01 && customPdfSetup.MarginTop >= 0.65 &&
                   customPdfSetup.HeaderAndFooter && customPdfSetup.HeaderTitle == "季度架构评审",
                   "ExportService resolves Letter landscape with narrow side margins and bumped top/bottom margins for header/footer");

            var a3PdfSetup = ExportService.ResolvePdfPageSetup(new Dictionary<string, object> { { "pageSize", "A3" }, { "margins", "wide" } }, "A3Doc");
            Assert(a3PdfSetup.PageSize == "A3" && Math.Abs(a3PdfSetup.PageWidth - 11.6929) < 0.01 && Math.Abs(a3PdfSetup.MarginLeft - 0.9843) < 0.01,
                   "ExportService resolves A3 dimensions and wide 25mm margins");

            // P2-2: FileStore.ScanOrphanAssets & DeleteOrphanAssets (protecting active + sibling + open dirty sibling references)
            string assetVaultDir = Path.Combine(root, "p2-asset-vault");
            Directory.CreateDirectory(assetVaultDir);
            string mainDocPath = Path.Combine(assetVaultDir, "main.md");
            string siblingDocPath = Path.Combine(assetVaultDir, "sibling.md");
            string dirtySiblingPath = Path.Combine(assetVaultDir, "dirty-sibling.md");
            string inkletAssetsDir = Path.Combine(assetVaultDir, ".inklet-assets");
            Directory.CreateDirectory(inkletAssetsDir);

            byte[] pngHeader = new byte[] { 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13 };
            File.WriteAllBytes(Path.Combine(inkletAssetsDir, "used-main.png"), pngHeader);
            File.WriteAllBytes(Path.Combine(inkletAssetsDir, "used-sibling.png"), pngHeader);
            File.WriteAllBytes(Path.Combine(inkletAssetsDir, "used-dirty.png"), pngHeader);
            File.WriteAllBytes(Path.Combine(inkletAssetsDir, "orphan-1.png"), pngHeader);
            File.WriteAllBytes(Path.Combine(inkletAssetsDir, "orphan-2.jpg"), new byte[] { 255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1 });
            File.WriteAllBytes(Path.Combine(assetVaultDir, "outside-keep.png"), pngHeader);

            File.WriteAllText(mainDocPath, "# Main\n\n![](.inklet-assets/used-main.png)\n");
            File.WriteAllText(siblingDocPath, "# Sibling\n\n![](.inklet-assets/used-sibling.png)\n");
            File.WriteAllText(dirtySiblingPath, "# Dirty on disk without ref\n");

            var assetStore = new FileStore(Path.Combine(root, "p2-asset-profile"));
            assetStore.Open(mainDocPath);

            var scanResult = assetStore.ScanOrphanAssets(
                "inklet",
                new[] { ".inklet-assets/used-main.png" },
                new Dictionary<string, string> { { dirtySiblingPath, "# Unsaved tab\n\n![](.inklet-assets/used-dirty.png)\n" } }
            );
            Assert(Convert.ToInt32(scanResult["totalFiles"]) == 5 &&
                   Convert.ToInt32(scanResult["referencedCount"]) == 3 &&
                   Convert.ToInt32(scanResult["orphanCount"]) == 2,
                   "ScanOrphanAssets accurately distinguishes active, saved sibling, and unsaved open sibling references from true orphans");

            bool blockedOutsideDelete = false;
            try { assetStore.DeleteOrphanAssets("inklet", new[] { "outside-keep.png" }); } catch (IOException) { blockedOutsideDelete = true; }
            Assert(blockedOutsideDelete && File.Exists(Path.Combine(assetVaultDir, "outside-keep.png")),
                   "DeleteOrphanAssets rejects deletion outside the managed asset folder");

            var delResult = assetStore.DeleteOrphanAssets("inklet", new[] { ".inklet-assets/orphan-1.png", ".inklet-assets/orphan-2.jpg" });
            Assert(Convert.ToInt32(delResult["deletedCount"]) == 2 &&
                   !File.Exists(Path.Combine(inkletAssetsDir, "orphan-1.png")) &&
                   !File.Exists(Path.Combine(inkletAssetsDir, "orphan-2.jpg")) &&
                   File.Exists(Path.Combine(inkletAssetsDir, "used-main.png")) &&
                   File.Exists(Path.Combine(inkletAssetsDir, "used-sibling.png")) &&
                   File.Exists(Path.Combine(inkletAssetsDir, "used-dirty.png")),
                   "DeleteOrphanAssets deletes only selected orphan assets while keeping referenced images intact");

            // SnapshotHistory Time Machine tests
            string snapDataRoot = Path.Combine(root, "snapshot-profile");
            string snapTargetDoc = Path.Combine(root, "time-machine.md");
            File.WriteAllText(snapTargetDoc, "# Version 1\n\nInitial baseline.");
            var snapStore = new FileStore(snapDataRoot);
            snapStore.Open(snapTargetDoc);
            var initialSnaps = SnapshotHistory.List(snapDataRoot, snapTargetDoc);
            Assert(initialSnaps.Count == 1 && initialSnaps[0].Label == "打开时基线", "Open automatically records initial baseline snapshot without cluttering document folder");
            Assert(!Directory.Exists(Path.Combine(root, "snapshots")), "Snapshots are stored strictly inside AppData profile directory, zero sidecar clutter");
            snapStore.Save(snapTargetDoc, "# Version 2\n\nUpdated paragraph.\n", new Dictionary<string, object>(), new string[0]);
            var afterSaveSnaps = SnapshotHistory.List(snapDataRoot, snapTargetDoc);
            Assert(afterSaveSnaps.Count == 2 && afterSaveSnaps[0].Label == "保存版本", "Save records compressed snapshot in reverse chronological order");
            // Duplicate save deduplication
            snapStore.Save(snapTargetDoc, "# Version 2\n\nUpdated paragraph.\n", new Dictionary<string, object>(), new string[0]);
            Assert(SnapshotHistory.List(snapDataRoot, snapTargetDoc).Count == 2, "Identical consecutive saves are deduplicated");
            var readSnapV1 = SnapshotHistory.ReadContent(snapDataRoot, snapTargetDoc, initialSnaps[0].Id);
            Assert(Convert.ToString(readSnapV1["text"]) == "# Version 1\n\nInitial baseline.", "SnapshotHistory decompresses exact historical version text");

            // v0.11.31 P1-3: ResolveImagePath for local relative/subfolder assets used by revealInExplorer(imageRef)
            string revealVault = Path.Combine(root, "v01131-reveal-vault");
            Directory.CreateDirectory(Path.Combine(revealVault, "assets"));
            string revealDocPath = Path.Combine(revealVault, "chapter.md");
            string revealImgPath = Path.Combine(revealVault, "assets", "diagram.png");
            File.WriteAllBytes(revealImgPath, pngHeader);
            File.WriteAllText(revealDocPath, "# Chapter\n\n![图](assets/diagram.png)\n");
            var revealStore = new FileStore(Path.Combine(root, "v01131-reveal-profile"));
            revealStore.Open(revealDocPath);
            Assert(revealStore.ResolveImagePath("assets/diagram.png") == revealImgPath &&
                   revealStore.ResolveImagePath("./assets/diagram.png") == revealImgPath,
                   "v0.11.31 ResolveImagePath resolves relative local image paths for revealInExplorer");
            bool blockedHttpReveal = false;
            try { revealStore.ResolveImagePath("https://example.com/remote.png"); } catch (IOException) { blockedHttpReveal = true; }
            Assert(blockedHttpReveal, "v0.11.31 ResolveImagePath rejects remote URLs safely");

            // v0.11.32 P1-2: FormatReboundImageReference computes clean forward-slash relative path without creating sidecar files
            string rebindImgSameFolder = Path.Combine(revealVault, "fixed name.png");
            File.WriteAllBytes(rebindImgSameFolder, pngHeader);
            string relSub = revealStore.FormatReboundImageReference(revealImgPath);
            string relEscaped = revealStore.FormatReboundImageReference(rebindImgSameFolder);
            Assert(relSub == "assets/diagram.png", "v0.11.32 FormatReboundImageReference returns clean relative path for subfolder asset");
            Assert(relEscaped == "fixed%20name.png", "v0.11.32 FormatReboundImageReference encodes spaces cleanly for Markdown compatibility");
            bool blockedMissingRebind = false;
            try { revealStore.FormatReboundImageReference(Path.Combine(revealVault, "missing-404.png")); } catch (FileNotFoundException) { blockedMissingRebind = true; }
            Assert(blockedMissingRebind, "v0.11.32 FormatReboundImageReference rejects missing files cleanly");

            // v0.11.37 .. v0.11.64: AutoUpdater.CurrentAppVersion matches 0.11.64, IsVersionNewer orders 0.11.64 > 0.11.63, ReadImage resolves sibling assets, snippet atomic write leaves CurrentPath untouched, & zero .inklet* sidecars
            Assert(AutoUpdater.CurrentAppVersion == "0.11.64", "v0.11.64 AutoUpdater.CurrentAppVersion equals 0.11.64");
            Assert(AutoUpdater.IsVersionNewer("0.11.63", "0.11.64"), "v0.11.64 IsVersionNewer orders 0.11.64 newer than 0.11.63");
            Assert(!AutoUpdater.IsVersionNewer("0.11.64", "0.11.63"), "v0.11.64 IsVersionNewer rejects downgrade to 0.11.63");
            Assert(AutoUpdater.IsVersionNewer("0.11.9", "0.11.64"), "v0.11.64 multi-digit minor patch semver comparison orders 0.11.64 > 0.11.9");
            object readImgPayload = revealStore.ReadImage("assets/diagram.png");
            object readImgSibling = revealStore.ReadImage("fixed%20name.png");
            Assert(readImgPayload != null, "v0.11.49 ReadImage resolves local image asset payload for InkletImageWindow");
            Assert(readImgSibling != null, "v0.11.49 ReadImage resolves URL-encoded sibling image asset for InkletImageWindow prev/next & backdrop switching");
            string snippetOut = Path.Combine(revealVault, "exported-snippet.py");
            byte[] snippetBytes = new UTF8Encoding(false).GetBytes("def greet(name: str) -> str:\n    return f'Hello, {name}!'\n");
            FileStore.AtomicWrite(snippetOut, snippetBytes);
            Assert(File.Exists(snippetOut) && File.ReadAllText(snippetOut, Encoding.UTF8).Contains("def greet"), "v0.11.37 FileStore.AtomicWrite writes UTF-8 code snippet cleanly");
            Assert(revealStore.CurrentPath == revealDocPath, "v0.11.37 snippet export does not mutate active FileStore.CurrentPath");
            string[] sidecarEntries = Directory.GetFileSystemEntries(revealVault, ".inklet*");
            Assert(sidecarEntries.Length == 0, "v0.11.49 user document directory contains zero .inklet* sidecar clutter");

            // v0.11.61 Zero-Sidecar Legacy Migration & CLI/MCP Engine tests
            string legacyDoc = Path.Combine(revealVault, "legacy-annotated.md");
            File.WriteAllText(legacyDoc, "# Legacy Doc\n\nImportant sentence to review.\n");
            File.WriteAllText(legacyDoc + ".inklet.json", "{\"version\":1,\"marks\":[{\"from\":14,\"to\":23,\"color\":\"green\",\"quote\":\"Important\",\"note\":\"Legacy note\"}]}");
            var openedLegacy = revealStore.Open(legacyDoc);
            Assert(openedLegacy["annotations"] != null && File.Exists(AnnotationStore.EntryPath(revealStore.History.DirectoryPath, legacyDoc)),
                   "Opening a document with a legacy .inklet.json automatically migrates marks to centralized AnnotationStore");
            revealStore.Save(legacyDoc, "# Legacy Doc\n\nImportant sentence to review.\n", (IDictionary<string, object>)openedLegacy["annotations"], new string[0]);
            Assert(!File.Exists(legacyDoc + ".inklet.json"), "Saving automatically removes legacy .inklet.json sidecar after centralizing");

            string cliMode;
            Assert(CliEngine.IsHeadlessInvocation(new[] { "--mcp" }, out cliMode) && cliMode == "mcp", "CliEngine detects --mcp invocation");
            Assert(CliEngine.IsHeadlessInvocation(new[] { "--cli", "inspect", legacyDoc }, out cliMode) && cliMode == "cli", "CliEngine detects --cli invocation");
            var inspected = CliEngine.InspectDocument(revealStore.History.DirectoryPath, legacyDoc);
            Assert(Convert.ToBoolean(inspected["ok"]) && Convert.ToInt32(inspected["marksCount"]) == 1 && !Convert.ToBoolean(inspected["hasLegacySidecarFile"]),
                   "CliEngine.InspectDocument returns outline, stats, and centralized marks with zero legacy sidecar");
            var addedMark = CliEngine.AddMark(revealStore.History.DirectoryPath, legacyDoc, "sentence", "blue", "AI review note", 1);
            Assert(Convert.ToBoolean(addedMark["ok"]) && Convert.ToInt32(addedMark["totalMarks"]) == 2 && !Convert.ToBoolean(addedMark["sidecarCreated"]),
                   "CliEngine.AddMark adds highlight and review note without creating sidecar file");
            var preflight = CliEngine.PreflightCheck(revealDocPath);
            Assert(Convert.ToBoolean(preflight["passed"]) && Convert.ToInt32(preflight["issueCount"]) == 0,
                   "CliEngine.PreflightCheck validates existing local images cleanly");

            Console.WriteLine("INKLET_FILE_TESTS_OK " + checks);
            return 0;
        } catch (Exception error) {
            Console.Error.WriteLine(error);
            return 1;
        } finally { Directory.Delete(root, true); }
    }
}