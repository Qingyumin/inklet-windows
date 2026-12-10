const pending = new Map();
const assets = new Map();
let sequence = 0;
let fileHandle;
let directoryHandle;
let fileStamp;
let activeDocumentId = null;
const browserDocuments = new Map();
let sessionDatabase;
export const desktop = !!window.chrome?.webview;

let mockMountedFolder = null;
const browserSnapshots = new Map();

async function recordBrowserSnapshot(filePath, text, label = '本地保存') {
  if (!filePath || text == null) return null;
  const normKey = normalizeMockSlash(filePath).toLowerCase();
  const normalizedText = String(text).replace(/\r\n/g, '\n');
  const hash = await digest(normalizedText);
  const list = browserSnapshots.get(normKey) || [];
  if (list.length > 0 && list[0].hash === hash) return { ...list[0], text: undefined };
  const lines = normalizedText ? normalizedText.split('\n').length : 1;
  const entry = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
    savedAt: new Date().toISOString(),
    hash,
    characters: normalizedText.length,
    lines,
    label,
    text: normalizedText,
  };
  list.unshift(entry);
  if (list.length > 25) list.length = 25;
  browserSnapshots.set(normKey, list);
  const { text: _omit, ...summary } = entry;
  return summary;
}

function normalizeMockSlash(p) {
  return String(p || '').replaceAll('\\', '/').replace(/\/+/g, '/').replace(/\/$/, '');
}

function getMockVault() {
  if (typeof window === 'undefined' || !window.__INKLET_MOCK_FOLDER__) return null;
  return window.__INKLET_MOCK_FOLDER__;
}

function listMockDirectory(rootPath, dirPath) {
  const vault = getMockVault();
  if (!vault) throw new Error('此操作需要 Inklet 桌面版。');
  const normRoot = normalizeMockSlash(rootPath || vault.rootPath);
  const normDir = normalizeMockSlash(dirPath || normRoot);
  if (normDir !== normRoot && !normDir.startsWith(normRoot + '/')) {
    throw new Error('目标路径超出了当前打开的文件夹范围。');
  }
  const prefix = normDir + '/';
  const ignoredDirs = new Set(['.git', 'node_modules', '.vs', 'bin', 'obj', 'dist', 'build', '.inklet-backups']);
  const dirSet = new Set(Array.isArray(vault.directories) ? vault.directories.map(normalizeMockSlash) : []);
  const filesMap = vault.files || {};
  for (const filePath of Object.keys(filesMap)) {
    const normFile = normalizeMockSlash(filePath);
    let idx = normFile.indexOf('/', normRoot.length);
    while (idx > 0) {
      dirSet.add(normFile.slice(0, idx));
      idx = normFile.indexOf('/', idx + 1);
    }
  }
  const subDirs = [];
  for (const d of dirSet) {
    if (!d.startsWith(prefix)) continue;
    const rest = d.slice(prefix.length);
    if (!rest || rest.includes('/')) continue;
    if (rest.startsWith('.') || ignoredDirs.has(rest)) continue;
    let hasChildren = false;
    for (const childD of dirSet) { if (childD.startsWith(d + '/')) { hasChildren = true; break; } }
    if (!hasChildren) {
      for (const fp of Object.keys(filesMap)) { if (normalizeMockSlash(fp).startsWith(d + '/')) { hasChildren = true; break; } }
    }
    subDirs.push({ name: rest, path: d, kind: 'directory', hasChildren });
  }
  subDirs.sort((a, b) => a.name.localeCompare(b.name));

  const files = [];
  for (const [rawFp, text] of Object.entries(filesMap)) {
    const fp = normalizeMockSlash(rawFp);
    if (!fp.startsWith(prefix)) continue;
    const rest = fp.slice(prefix.length);
    if (!rest || rest.includes('/')) continue;
    if (rest.startsWith('.') || rest.endsWith('.inklet.json')) continue;
    if (!/\.(md|markdown|mdown|mkd|txt)$/i.test(rest)) continue;
    files.push({ name: rest, path: fp, kind: 'file', size: String(text || '').length });
  }
  files.sort((a, b) => a.name.localeCompare(b.name));
  const rootName = normRoot.split('/').pop() || normRoot;
  return { rootPath: normRoot, rootName, path: normDir, entries: [...subDirs, ...files], truncated: false };
}

function openMockFileIntoBrowser(normFilePath) {
  const vault = getMockVault();
  const filesMap = vault?.files || {};
  let foundKey = Object.keys(filesMap).find(k => normalizeMockSlash(k) === normFilePath);
  if (!foundKey) throw new Error('文件不存在：' + normFilePath);
  for (const candidate of browserDocuments.values()) {
    if (normalizeMockSlash(candidate.path) === normFilePath) {
      return { documents: [{ id: candidate.id, name: candidate.name, path: candidate.path }] };
    }
  }
  const id = crypto.randomUUID().replaceAll('-', '');
  const name = normFilePath.split('/').pop();
  browserDocuments.set(id, { id, name, path: normFilePath, handle: null, stamp: null, mockBacked: true });
  return { documents: [{ id, name, path: normFilePath }] };
}

export function selectDocument(id) {
  activeDocumentId = id;
  if (!desktop && id && !browserDocuments.has(id)) browserDocuments.set(id, { id, name: '未命名.md', path: null, handle: null, stamp: null });
}

async function sessionStorageOperation(mode, id, value) {
  if (!sessionDatabase) sessionDatabase = new Promise((resolve, reject) => {
    const request = indexedDB.open('inklet.workspace', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sessions');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const database = await sessionDatabase;
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('sessions', mode === 'read' ? 'readonly' : 'readwrite');
    const store = transaction.objectStore('sessions');
    const request = mode === 'read' ? store.get(id) : mode === 'delete' ? store.delete(id) : store.put(value, id);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('文档缓存写入已取消。'));
  });
}

export async function digest(text) {
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buffer)].map(value => value.toString(16).padStart(2, '0')).join('');
}

if (desktop) window.chrome.webview.addEventListener('message', event => {
  const message = event.data;
  if (message.event) { window.dispatchEvent(new CustomEvent('inklet:' + message.event, { detail: message.data })); return; }
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id);
  if (message.error) request.reject(new Error(message.error));
  else request.resolve(message.result);
});

async function writeFile(handle, text) {
  const writer = await handle.createWritable();
  try { await writer.write(text); await writer.close(); }
  catch (error) { await writer.abort().catch(() => {}); throw error; }
}

async function browserCall(command, args) {
  const documentId = args.documentId || activeDocumentId;
  const owner = browserDocuments.get(documentId);
  if (command === 'hello') {
    return { settings: JSON.parse(localStorage.getItem('inklet.settings') || '{}'), document: null, recent: [], workspace: true };
  }
  if (command === 'workspaceList') return [...browserDocuments.values()].map(({ id, name, path }) => ({ id, name, path }));
  if (command === 'activateDocument') { selectDocument(documentId); return true; }
  if (command === 'storeSession') {
    await sessionStorageOperation('write', documentId, args.snapshot);
    return { documentId, revision: args.snapshot.session.revision, persisted: true };
  }
  if (command === 'readSession') return sessionStorageOperation('read', documentId);
  if (command === 'releaseDocument' || command === 'cancelClose') return true;
  if (command === 'closeDocuments') {
    for (const id of args.ids) {
      await sessionStorageOperation('delete', id);
      browserDocuments.delete(id);
      for (const [key, url] of assets) if (key.startsWith(id + ':')) { URL.revokeObjectURL(url); assets.delete(key); }
    }
    return true;
  }
  if (command === 'history') return [];
  if (command === 'snapshots') {
    const snapPath = args.path || owner?.path;
    if (!snapPath) return [];
    const normKey = normalizeMockSlash(snapPath).toLowerCase();
    return (browserSnapshots.get(normKey) || []).map(({ text: _omit, ...summary }) => summary);
  }
  if (command === 'readSnapshot') {
    const snapPath = args.path || owner?.path;
    if (!snapPath) throw new Error('当前文档尚未保存，暂无本地历史快照。');
    const normKey = normalizeMockSlash(snapPath).toLowerCase();
    const found = (browserSnapshots.get(normKey) || []).find(item => item.id === args.id);
    if (!found) throw new Error('该历史版本快照已过期或不存在。');
    return { ...found };
  }
  if (command === 'recordSnapshot') {
    const snapPath = args.path || owner?.path;
    if (!snapPath) throw new Error('请先将文档保存到本地，即可开启版本时光机。');
    return recordBrowserSnapshot(snapPath, args.text || '', args.label || '手动存点');
  }
  if (command === 'open') {
    const handles = await window.showOpenFilePicker({ multiple: true, types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown', '.txt'] } }] });
    const documents = [];
    for (const handle of handles) {
      let existing;
      for (const candidate of browserDocuments.values()) if (candidate.handle && await candidate.handle.isSameEntry(handle)) { existing = candidate; break; }
      if (!existing) {
        const id = crypto.randomUUID().replaceAll('-', '');
        existing = { id, name: handle.name, path: 'browser:' + id + '/' + handle.name, handle, stamp: null };
        browserDocuments.set(id, existing);
      }
      documents.push({ id: existing.id, name: existing.name, path: existing.path });
    }
    return { documents };
  }
  if (command === 'loadDocument') {
    if (!owner) throw new Error('文档已关闭。');
    if (owner.mockBacked) {
      const vault = getMockVault();
      const normPath = normalizeMockSlash(owner.path);
      const rawKey = Object.keys(vault?.files || {}).find(k => normalizeMockSlash(k) === normPath);
      const text = String((rawKey ? vault.files[rawKey] : '') || '').replace(/\r\n/g, '\n');
      if (!(browserSnapshots.get(normPath.toLowerCase())?.length)) {
        await recordBrowserSnapshot(owner.path, text, '打开时基线');
      }
      return { id: owner.id, name: owner.name, path: owner.path, text, hash: await digest(text), annotations: null };
    }
    if (!owner.handle) return { id: owner.id, name: owner.name, path: null, text: '' };
    const file = await owner.handle.getFile();
    const text = (await file.text()).replace(/\r\n/g, '\n');
    owner.stamp = { modified: file.lastModified, size: file.size };
    const cached = JSON.parse(localStorage.getItem('inklet.marks.' + owner.id) || 'null');
    if (owner.path && !(browserSnapshots.get(normalizeMockSlash(owner.path).toLowerCase())?.length)) {
      await recordBrowserSnapshot(owner.path, text, '打开时基线');
    }
    return { id: owner.id, name: file.name, path: owner.path, text, hash: await digest(text), annotations: cached };
  }
  if (command === 'new') {
    const id = crypto.randomUUID().replaceAll('-', '');
    browserDocuments.set(id, { id, name: '未命名.md', path: null, handle: null, stamp: null });
    return { id, name: '未命名.md', text: '', placeholder: args.placeholder === true };
  }
  if (command === 'save') {
    if (!owner) throw new Error('文档已关闭。');
    if (owner.mockBacked && !args.saveAs) {
      const vault = getMockVault();
      const normPath = normalizeMockSlash(owner.path);
      if (vault?.files) vault.files[normPath] = args.text;
      await recordBrowserSnapshot(owner.path, args.text, '保存版本');
      const hash = await digest(args.text);
      return { documentId, path: owner.path, name: owner.name, hash };
    }
    const handle = !owner.handle || args.saveAs ? await window.showSaveFilePicker({ suggestedName: args.name || 'Untitled.md', types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }] }) : owner.handle;
    for (const candidate of browserDocuments.values()) if (candidate.id !== documentId && candidate.handle && await candidate.handle.isSameEntry(handle)) throw new Error('目标文件已在工作空间打开，请选择其他文件名。');
    if (owner.stamp && !args.saveAs) {
      const file = await handle.getFile();
      if (file.lastModified !== owner.stamp.modified || file.size !== owner.stamp.size) throw new Error('磁盘文件已被其他程序修改，请另存为以保留双方内容。');
    }
    await writeFile(handle, args.text);
    const hash = await digest(args.text);
    localStorage.setItem('inklet.marks.' + owner.id, JSON.stringify({ ...args.annotations, textHash: hash }));
    const file = await handle.getFile();
    owner.handle = handle; owner.name = handle.name; owner.path = 'browser:' + owner.id + '/' + handle.name;
    owner.stamp = { modified: file.lastModified, size: file.size };
    await recordBrowserSnapshot(owner.path, args.text, '保存版本');
    return { documentId, path: owner.path, name: owner.name, hash };
  }
  if (command === 'importImage') {
    if (!owner) throw new Error('文档已关闭。');
    const mode = args.folderMode || 'inklet';
    const docStem = (owner.name || 'Untitled.md').replace(/\.(md|markdown|txt)$/i, '').replace(/[\\/:*?"<>|]/g, '').trim() || 'assets';
    const dirName = mode === 'assets' ? 'assets' : mode === 'doc-assets' ? `${docStem}.assets` : '.inklet-assets';
    const bytes = Uint8Array.from(atob(args.data), character => character.charCodeAt(0));
    const blob = new Blob([bytes], { type: args.mime });
    const ext = args.mime === 'image/jpeg' ? 'jpg' : args.mime.split('/')[1];
    const name = (await digest(args.data)).slice(0, 20) + '.' + ext;
    const path = dirName + '/' + name;
    if (owner.mockBacked) {
      const vault = getMockVault();
      const docDir = normalizeMockSlash(owner.path).replace(/\/[^/]+$/, '');
      if (vault) {
        vault.binaryAssets = vault.binaryAssets || {};
        vault.binaryAssets[docDir + '/' + path] = { mime: args.mime, data: args.data, size: bytes.length };
      }
      assets.set(documentId + ':' + path, URL.createObjectURL(blob));
      return { path, name: args.name };
    }
    if (!owner.directoryHandle) owner.directoryHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
    const folder = await owner.directoryHandle.getDirectoryHandle(dirName, { create: true });
    const handle = await folder.getFileHandle(name, { create: true });
    await writeFile(handle, blob);
    assets.set(documentId + ':' + path, URL.createObjectURL(blob));
    return { path, name: args.name };
  }
  if (command === 'scanOrphanAssets') {
    if (!owner || !owner.path) throw new Error('请先保存当前 Markdown 文档，再执行资源目录扫描。');
    const mode = args.folderMode || 'inklet';
    const docStem = (owner.name || 'Untitled.md').replace(/\.(md|markdown|txt)$/i, '').replace(/[\\/:*?"<>|]/g, '').trim() || 'assets';
    const folder = mode === 'assets' ? 'assets' : mode === 'doc-assets' ? `${docStem}.assets` : '.inklet-assets';
    const vault = getMockVault();
    if (owner.mockBacked && vault) {
      const docDir = normalizeMockSlash(owner.path).replace(/\/[^/]+$/, '');
      const assetDir = docDir + '/' + folder;
      const activeRefs = new Set((args.references || []).map(r => {
        try { return normalizeMockSlash(docDir + '/' + decodeURIComponent(String(r || '')).replace(/^\.\//, '')); } catch { return ''; }
      }).filter(Boolean));
      const siblingTexts = [];
      for (const [k, v] of Object.entries(vault.files || {})) {
        const nk = normalizeMockSlash(k);
        if (nk === normalizeMockSlash(owner.path)) continue;
        if (nk.replace(/\/[^/]+$/, '') === docDir && /\.(md|markdown|mdown|mkd|txt)$/i.test(nk)) {
          const override = args.openSiblingSources && args.openSiblingSources[k];
          siblingTexts.push(String(override !== undefined ? override : v || ''));
        }
      }
      const binaryAssets = vault.binaryAssets || {};
      const orphans = [];
      let totalFiles = 0;
      let referencedCount = 0;
      let orphanBytes = 0;
      for (const [fullKey, meta] of Object.entries(binaryAssets)) {
        const nk = normalizeMockSlash(fullKey);
        if (!nk.startsWith(assetDir + '/')) continue;
        const fileName = nk.slice(assetDir.length + 1);
        if (fileName.includes('/')) continue;
        if (!/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(fileName)) continue;
        totalFiles++;
        const relPath = folder + '/' + fileName;
        let isReferenced = activeRefs.has(nk);
        if (!isReferenced) {
          for (const st of siblingTexts) {
            if (st.includes(relPath) || st.includes(fileName)) { isReferenced = true; break; }
          }
        }
        if (isReferenced) referencedCount++;
        else {
          const sz = Number(meta?.size || 0);
          orphanBytes += sz;
          orphans.push({ path: relPath, name: fileName, size: sz });
        }
      }
      return { folder, totalFiles, referencedCount, orphanCount: orphans.length, orphanBytes, orphans };
    }
    throw new Error('扫描本地图片资源请使用 Inklet 桌面版。');
  }
  if (command === 'deleteOrphanAssets') {
    if (!owner || !owner.path) throw new Error('请先保存当前 Markdown 文档，再执行资源清理。');
    const mode = args.folderMode || 'inklet';
    const docStem = (owner.name || 'Untitled.md').replace(/\.(md|markdown|txt)$/i, '').replace(/[\\/:*?"<>|]/g, '').trim() || 'assets';
    const folder = mode === 'assets' ? 'assets' : mode === 'doc-assets' ? `${docStem}.assets` : '.inklet-assets';
    const vault = getMockVault();
    if (owner.mockBacked && vault) {
      const docDir = normalizeMockSlash(owner.path).replace(/\/[^/]+$/, '');
      const assetDir = docDir + '/' + folder;
      const binaryAssets = vault.binaryAssets || {};
      let deletedCount = 0;
      let freedBytes = 0;
      const deletedPaths = [];
      for (const rel of (args.paths || [])) {
        const cleanRel = String(rel || '').replaceAll('\\', '/').replace(/^\.\//, '');
        if (!cleanRel.startsWith(folder + '/') || cleanRel.includes('..')) {
          throw new Error('仅允许清理当前归档目录内的未引用图片资源：' + rel);
        }
        const targetFull = assetDir + '/' + cleanRel.slice(folder.length + 1);
        const matchKey = Object.keys(binaryAssets).find(k => normalizeMockSlash(k) === targetFull);
        if (matchKey) {
          freedBytes += Number(binaryAssets[matchKey]?.size || 0);
          delete binaryAssets[matchKey];
          deletedCount++;
          deletedPaths.push(cleanRel);
        }
      }
      return { folder, deletedCount, freedBytes, deletedPaths };
    }
    throw new Error('清理本地图片资源请使用 Inklet 桌面版。');
  }
  if (command === 'settings') { localStorage.setItem('inklet.settings', JSON.stringify(args)); return true; }
  if (command === 'readAsset') {
    const url = assetUrl(args.path, documentId);
    if (!url) throw new Error('浏览器预览无法读取此本地图片，请使用桌面版导出。');
    const response = await fetch(url);
    if (!response.ok) throw new Error('图片读取失败。');
    const blob = await response.blob();
    const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
    return { mime: blob.type, data: dataUrl.split(',')[1] };
  }
  if (command === 'export') {
    const mockExportHook = typeof window !== 'undefined' ? window.__INKLET_MOCK_EXPORT__ : null;
    if (typeof mockExportHook === 'function') {
      return await mockExportHook(args);
    }
    if (args.format === 'pdf') throw new Error('PDF 导出请使用 Inklet 桌面版。');
    const mime = args.format === 'html' ? 'text/html'
      : args.format === 'svg' ? 'image/svg+xml'
      : args.format === 'png' ? 'image/png'
      : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const blob = args.format === 'html' ? new Blob([args.html], { type: mime })
      : args.format === 'svg' ? new Blob([args.svg], { type: mime })
      : new Blob([Uint8Array.from(atob(args.data), character => character.charCodeAt(0))], { type: mime });
    const name = args.name.replace(/\.(md|markdown|txt)$/i, '') + '.' + args.format;
    if (typeof window.showSaveFilePicker === 'function') {
      const handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: args.format.toUpperCase(), accept: { [mime]: ['.' + args.format] } }] });
      await writeFile(handle, blob);
      return { path: handle.name, format: args.format };
    }
    const downloadUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 5000);
    return { path: name, format: args.format };
  }
  if (command === 'state' || command === 'draft' || command === 'searchState') return true;
  if (command === 'checkUpdate') {
    const mock = typeof window !== 'undefined' ? window.__INKLET_MOCK_UPDATE__ : null;
    if (mock && mock.latestVersion) {
      return {
        hasUpdate: true,
        currentVersion: '0.11.20',
        releasePageUrl: 'https://qingyumin.github.io/inklet/',
        manifest: {
          productId: 'inklet',
          currentVersion: '0.11.20',
          latestVersion: mock.latestVersion,
          publishedAt: mock.publishedAt || '2026-12-01',
          summary: mock.summary || '新增软件说明在线更新与启动自动一键升级弹窗',
          exeUrl: mock.exeUrl || 'https://qingyumin.github.io/releases/inklet/Inklet-Windows-x64.zip',
          webUrl: mock.webUrl || 'https://qingyumin.github.io/inklet/',
          sizeBytes: mock.sizeBytes || 4980736,
          sha256: mock.sha256 || 'E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855',
          hasSignature: true,
          canSelfUpdate: mock.canSelfUpdate !== false,
          notes: Array.isArray(mock.notes) && mock.notes.length ? mock.notes : [mock.summary || '常规体验优化与安全更新']
        }
      };
    }
    return {
      hasUpdate: false,
      currentVersion: '0.11.20',
      releasePageUrl: 'https://qingyumin.github.io/inklet/',
      manifest: null
    };
  }
  if (command === 'applyUpdate') {
    const mock = typeof window !== 'undefined' ? window.__INKLET_MOCK_UPDATE__ : null;
    if (mock && mock.failReason) {
      return { ok: false, error: mock.failReason, releasePageUrl: 'https://qingyumin.github.io/inklet/' };
    }
    window.dispatchEvent(new CustomEvent('inklet:updateProgress', { detail: { stage: '正在连接高速更新节点并下载更新包...', percent: 32 } }));
    await new Promise(resolve => setTimeout(resolve, 40));
    window.dispatchEvent(new CustomEvent('inklet:updateProgress', { detail: { stage: '正在核验 RSA-2048 签名与 SHA-256 摘要...', percent: 82 } }));
    await new Promise(resolve => setTimeout(resolve, 40));
    window.dispatchEvent(new CustomEvent('inklet:updateProgress', { detail: { stage: '正在原子替换新版程序与前端资源包...', percent: 96 } }));
    return {
      ok: true,
      updatedVersion: args?.latestVersion || (mock && mock.latestVersion) || '0.11.20',
      relaunching: Boolean(mock && mock.relaunching)
    };
  }
  if (command === 'openFolder') {
    const vault = getMockVault();
    if (!vault) throw new Error('打开本地文件夹请使用 Inklet 桌面版。');
    mockMountedFolder = normalizeMockSlash(args.path || vault.rootPath);
    return listMockDirectory(mockMountedFolder, mockMountedFolder);
  }
  if (command === 'closeFolder') {
    mockMountedFolder = null;
    return true;
  }
  if (command === 'listDirectory') {
    if (!mockMountedFolder) throw new Error('当前尚未打开任何文件夹。');
    return listMockDirectory(mockMountedFolder, args.path || mockMountedFolder);
  }
  if (command === 'openPath') {
    const normPath = normalizeMockSlash(args.path);
    if (mockMountedFolder && normPath !== mockMountedFolder && !normPath.startsWith(mockMountedFolder + '/')) {
      throw new Error('目标路径超出了当前打开的文件夹范围。');
    }
    return openMockFileIntoBrowser(normPath);
  }
  if (command === 'createFolderEntry') {
    const vault = getMockVault();
    if (!vault || !mockMountedFolder) throw new Error('请先打开一个文件夹。');
    const parent = normalizeMockSlash(args.parentPath || mockMountedFolder);
    if (parent !== mockMountedFolder && !parent.startsWith(mockMountedFolder + '/')) throw new Error('目标路径超出了当前打开的文件夹范围。');
    let cleanName = String(args.name || '').trim();
    if (!cleanName || /[\\/:*?"<>|]/.test(cleanName) || cleanName === '.' || cleanName === '..') throw new Error('名称包含非法字符或为空。');
    const isDir = args.kind === 'directory';
    if (!isDir && !/\.(md|markdown|mdown|mkd|txt)$/i.test(cleanName)) cleanName += '.md';
    const fullPath = parent + '/' + cleanName;
    vault.directories = vault.directories || [];
    vault.files = vault.files || {};
    if (isDir) {
      if (vault.directories.map(normalizeMockSlash).includes(fullPath)) throw new Error('同名文件夹已存在。');
      vault.directories.push(fullPath);
      return { entry: { name: cleanName, path: fullPath, kind: 'directory', hasChildren: false }, opened: null };
    }
    if (Object.keys(vault.files).some(k => normalizeMockSlash(k) === fullPath)) throw new Error('同名文档已存在。');
    const titleStem = cleanName.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '');
    vault.files[fullPath] = args.content !== undefined && args.content !== null ? args.content : `# ${titleStem}\n\n`;
    const opened = args.open === false ? null : openMockFileIntoBrowser(fullPath);
    return { entry: { name: cleanName, path: fullPath, kind: 'file' }, opened };
  }
  if (command === 'renameFolderEntry') {
    const vault = getMockVault();
    if (!vault || !mockMountedFolder) throw new Error('请先打开一个文件夹。');
    const oldPath = normalizeMockSlash(args.path);
    if (oldPath === mockMountedFolder || !oldPath.startsWith(mockMountedFolder + '/')) throw new Error('不允许重命名根文件夹或越界路径。');
    let cleanName = String(args.newName || '').trim();
    if (!cleanName || /[\\/:*?"<>|]/.test(cleanName)) throw new Error('名称包含非法字符或为空。');
    const parent = oldPath.slice(0, oldPath.lastIndexOf('/'));
    const isFile = Object.keys(vault.files || {}).some(k => normalizeMockSlash(k) === oldPath);
    if (isFile && !/\.(md|markdown|mdown|mkd|txt)$/i.test(cleanName)) {
      const oldExt = (oldPath.match(/\.[^./]+$/) || ['.md'])[0];
      cleanName += oldExt;
    }
    const newPath = parent + '/' + cleanName;
    if (isFile) {
      const rawKey = Object.keys(vault.files).find(k => normalizeMockSlash(k) === oldPath);
      const val = vault.files[rawKey];
      delete vault.files[rawKey];
      vault.files[newPath] = val;
    } else {
      vault.directories = (vault.directories || []).map(d => {
        const nd = normalizeMockSlash(d);
        if (nd === oldPath) return newPath;
        if (nd.startsWith(oldPath + '/')) return newPath + nd.slice(oldPath.length);
        return d;
      });
      const nextFiles = {};
      for (const [k, v] of Object.entries(vault.files || {})) {
        const nk = normalizeMockSlash(k);
        if (nk.startsWith(oldPath + '/')) nextFiles[newPath + nk.slice(oldPath.length)] = v;
        else nextFiles[k] = v;
      }
      vault.files = nextFiles;
    }
    const relocated = [];
    for (const doc of browserDocuments.values()) {
      const dp = normalizeMockSlash(doc.path);
      if (dp === oldPath) {
        doc.path = newPath;
        doc.name = cleanName;
        relocated.push({ id: doc.id, name: doc.name, path: doc.path });
      } else if (dp.startsWith(oldPath + '/')) {
        doc.path = newPath + dp.slice(oldPath.length);
        doc.name = doc.path.split('/').pop();
        relocated.push({ id: doc.id, name: doc.name, path: doc.path });
      }
    }
    return { entry: { name: cleanName, path: newPath, oldPath, kind: isFile ? 'file' : 'directory' }, relocated };
  }
  if (command === 'deleteFolderEntry') {
    const vault = getMockVault();
    if (!vault || !mockMountedFolder) throw new Error('请先打开一个文件夹。');
    const targetPath = normalizeMockSlash(args.path);
    if (targetPath === mockMountedFolder || !targetPath.startsWith(mockMountedFolder + '/')) throw new Error('不允许删除根文件夹或越界路径。');
    const closedIds = [];
    for (const [id, doc] of [...browserDocuments.entries()]) {
      const dp = normalizeMockSlash(doc.path);
      if (dp === targetPath || dp.startsWith(targetPath + '/')) {
        closedIds.push(id);
        browserDocuments.delete(id);
      }
    }
    for (const k of Object.keys(vault.files || {})) {
      const nk = normalizeMockSlash(k);
      if (nk === targetPath || nk.startsWith(targetPath + '/')) delete vault.files[k];
    }
    vault.directories = (vault.directories || []).filter(d => {
      const nd = normalizeMockSlash(d);
      return nd !== targetPath && !nd.startsWith(targetPath + '/');
    });
    return { deleted: { path: targetPath }, closedIds };
  }
  if (command === 'rebindImage') {
    if (typeof window !== 'undefined' && window.__INKLET_MOCK_REBIND_IMAGE__) {
      const mockPath = String(window.__INKLET_MOCK_REBIND_IMAGE__).trim();
      return { path: mockPath, resolvedPath: mockPath };
    }
    throw new Error('此操作需要 Inklet 桌面版。');
  }
  if (command === 'revealInExplorer') {
    let resolved = args?.path || '';
    if (!resolved && args?.imageRef) {
      const activeDoc = activeDocumentId && browserDocuments.get(activeDocumentId);
      const docDir = activeDoc?.path ? normalizeMockSlash(activeDoc.path).replace(/\/[^/]+$/, '') : (mockMountedFolder || '');
      const cleanRef = String(args.imageRef).replaceAll('\\', '/').replace(/^\.\//, '');
      resolved = docDir ? `${docDir}/${cleanRef}` : cleanRef;
    }
    if (!resolved) resolved = mockMountedFolder || '';
    if (typeof window !== 'undefined') window.__INKLET_LAST_REVEAL_PATH__ = resolved;
    return { revealedPath: resolved, launched: false };
  }
  if (command === 'saveSnippet') {
    const filename = String(args?.filename || 'snippet.txt').trim() || 'snippet.txt';
    const text = String(args?.text ?? '');
    if (typeof window !== 'undefined') {
      window.__INKLET_LAST_SAVED_SNIPPET__ = { filename, text, targetPath: args?.targetPath || null };
      if (typeof window.__INKLET_MOCK_SAVE_SNIPPET__ === 'function') {
        return await window.__INKLET_MOCK_SAVE_SNIPPET__({ filename, text, targetPath: args?.targetPath || null });
      }
      if (window.__INKLET_MOCK_SAVE_SNIPPET__ === true || args?.targetPath) {
        return { path: args?.targetPath || filename, name: filename, bytes: new TextEncoder().encode(text).length };
      }
    }
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { path: filename, name: filename, bytes: blob.size };
  }
  if (command === 'openImageWindow') {
    if (typeof window !== 'undefined') {
      window.__INKLET_LAST_OPEN_IMAGE_WINDOW__ = {
        path: args?.path || '',
        alt: args?.alt || '',
        images: Array.isArray(args?.images) ? args.images : [],
        index: Number.isInteger(args?.index) ? args.index : 0,
      };
    }
    return { opened: false, fallback: true };
  }
  if (command === 'cycleImageWindowBackdrop') {
    return { opened: false, fallback: true, backdropMode: 'theme' };
  }
  if (command === 'external') {
    if (typeof window !== 'undefined') window.__INKLET_LAST_EXTERNAL_URL__ = args?.url || '';
    return true;
  }
  if (command === 'print') { window.print(); return true; }
  throw new Error('此操作需要 Inklet 桌面版。');
}

export function call(command, args = {}) {
  args = { documentId: activeDocumentId, ...args };
  if (!desktop) return browserCall(command, args);
  if (command === 'hello' && typeof window !== 'undefined' && window.__INKLET_BOOT_HELLO__) {
    const bootPayload = window.__INKLET_BOOT_HELLO__;
    delete window.__INKLET_BOOT_HELLO__;
    return Promise.resolve(bootPayload);
  }
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    window.chrome.webview.postMessage({ id, command, args });
  });
}

export function assetUrl(source, documentId = activeDocumentId) {
  if (assets.has(documentId + ':' + source)) return assets.get(documentId + ':' + source);
  if (/^data:image\/(png|jpeg|webp|gif|bmp);base64,/i.test(source)) return source;
  if (/^(https?:|javascript:|data:|\/\/)/i.test(source)) return '';
  if (desktop) return 'https://inklet-files.local/image?' + new URLSearchParams({ document: documentId || '', path: source.replaceAll('\\', '/') });
  const vault = getMockVault();
  const owner = documentId ? browserDocuments.get(documentId) : null;
  if (vault?.binaryAssets && owner?.mockBacked && owner?.path) {
    const cleanRel = String(source || '').replaceAll('\\', '/').replace(/^\.\//, '');
    if (!cleanRel.includes('..')) {
      const docDir = normalizeMockSlash(owner.path).replace(/\/[^/]+$/, '');
      const fullTarget = cleanRel.includes(':') || cleanRel.startsWith('/') ? normalizeMockSlash(cleanRel) : `${docDir}/${cleanRel}`;
      const matchKey = Object.keys(vault.binaryAssets).find(k => normalizeMockSlash(k) === fullTarget);
      const entry = matchKey ? vault.binaryAssets[matchKey] : null;
      if (typeof entry === 'string') return entry.startsWith('data:') ? entry : `data:image/png;base64,${entry}`;
      if (entry?.data) return `data:${entry.mime || 'image/png'};base64,${entry.data}`;
    }
  }
  return source.startsWith('/samples/') ? source : '';
}