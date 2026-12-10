let highlighter;
let loading;
const listeners = new Set();
export const codeLanguages = [
  ['plaintext', 'Plain Text'], ['javascript', 'JavaScript'], ['typescript', 'TypeScript'], ['python', 'Python'],
  ['java', 'Java'], ['csharp', 'C#'], ['cpp', 'C / C++'], ['go', 'Go'], ['rust', 'Rust'], ['sql', 'SQL'],
  ['json', 'JSON'], ['xml', 'HTML / XML'], ['css', 'CSS'], ['bash', 'Shell'], ['yaml', 'YAML'], ['markdown', 'Markdown'],
  ['diff', 'Diff / Patch'], ['ansi', 'ANSI / Log'],
];
const aliases = { js: 'javascript', ts: 'typescript', py: 'python', cs: 'csharp', 'c#': 'csharp', c: 'cpp', 'c++': 'cpp', sh: 'bash', shell: 'bash', html: 'xml', yml: 'yaml', text: 'plaintext', txt: 'plaintext', patch: 'diff', gitdiff: 'diff', udiff: 'diff', log: 'ansi', terminal: 'ansi', console: 'ansi' };
export const codeColorDefaults = { keyword: '#9A365C', string: '#337448', comment: '#6B7867', number: '#99622B', function: '#286B91', type: '#73579D' };
export const codeColorLabels = { keyword: '关键字', string: '字符串', comment: '注释', number: '数字', function: '函数', type: '类型' };
const cache = new Map();
let cacheTotalBytes = 0;
let cacheHits = 0;
let cacheMisses = 0;
let cacheEvictions = 0;
export const CODE_CACHE_MAX_ENTRIES = 96;
export const CODE_CACHE_MAX_BYTES = 1024 * 1024; // 1 MB adaptive byte budget
const codeBlockNodeCache = new WeakMap();
export const codeBlockPerfStats = { codeBlockScanCount: 0, codeBlockCacheHits: 0 };
if (typeof window !== 'undefined') window.__inkletCodeBlockPerfStats = codeBlockPerfStats;

function estimateCacheEntryBytes(key, spans) {
  return key.length * 2 + (Array.isArray(spans) ? spans.length * 32 : 0);
}

function getCachedSpans(key) {
  const entry = cache.get(key);
  if (!entry) {
    cacheMisses++;
    return null;
  }
  cacheHits++;
  cache.delete(key);
  cache.set(key, entry);
  return entry.spans;
}

function setCachedSpans(key, spans, maxBytes = CODE_CACHE_MAX_BYTES, maxEntries = CODE_CACHE_MAX_ENTRIES) {
  if (cache.has(key)) {
    const prev = cache.get(key);
    cacheTotalBytes = Math.max(0, cacheTotalBytes - prev.bytes);
    cache.delete(key);
  }
  const bytes = estimateCacheEntryBytes(key, spans);
  if (bytes > maxBytes) return spans;
  cache.set(key, { spans, bytes });
  cacheTotalBytes += bytes;
  while (cache.size > maxEntries || (cacheTotalBytes > maxBytes && cache.size > 1)) {
    const oldestKey = cache.keys().next().value;
    const oldest = cache.get(oldestKey);
    cache.delete(oldestKey);
    cacheTotalBytes = Math.max(0, cacheTotalBytes - (oldest?.bytes || 0));
    cacheEvictions++;
  }
  return spans;
}

export function trimCodeHighlightCache(maxEntries = 32, maxBytes = 256 * 1024) {
  const safeEntries = Math.max(0, Math.floor(Number(maxEntries) || 0));
  const safeBytes = Math.max(0, Math.floor(Number(maxBytes) || 0));
  let evicted = 0;
  while (cache.size > safeEntries || (cacheTotalBytes > safeBytes && cache.size > 0)) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = cache.get(oldestKey);
    cache.delete(oldestKey);
    cacheTotalBytes = Math.max(0, cacheTotalBytes - (oldest?.bytes || 0));
    cacheEvictions++;
    evicted++;
  }
  return { evicted, size: cache.size, bytes: cacheTotalBytes };
}

export function getCodeHighlightCacheStats() {
  return {
    size: cache.size,
    entries: cache.size,
    bytes: cacheTotalBytes,
    hits: cacheHits,
    misses: cacheMisses,
    evictions: cacheEvictions,
  };
}

export function clearCodeHighlightCache() {
  cache.clear();
  cacheTotalBytes = 0;
}

if (typeof window !== 'undefined') {
  window.__inkletCodeHighlightCacheStats = getCodeHighlightCacheStats;
}

export function prepareCodeHighlighting() {
  if (!loading) loading = import('./code-highlighting-engine.js').then(module => {
    highlighter = module;
    for (const listener of listeners) listener();
    return module;
  }).catch(error => { loading = null; throw error; });
  return loading;
}

export function onCodeHighlightingReady(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function collectLineSpec(spec, targetSet) {
  if (!spec) return;
  const parts = String(spec).split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const rangeMatch = /^(\d+)\s*(?:-|\.\.)\s*(\d+)$/.exec(trimmed);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      const start = Math.max(1, Math.min(a, b));
      const end = Math.min(5000, Math.max(a, b));
      for (let line = start; line <= end; line++) targetSet.add(line);
    } else if (/^\d+$/.test(trimmed)) {
      const line = Number(trimmed);
      if (line >= 1 && line <= 5000) targetSet.add(line);
    }
  }
}

export function normalizeLanguage(value) {
  const raw = String(value || '').trim();
  if (!raw) return 'plaintext';
  const head = raw.replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0] || 'plaintext';
  if (/^(?:hl|lines|highlight|hl_lines|linenos|line-numbers|showlinenumbers|start|startline|title|wrap|softwrap|wordwrap|nowrap)(?:=|$)/i.test(head)) return 'plaintext';
  const name = head.toLowerCase();
  return aliases[name] || name;
}

export function parseCodeFenceMeta(params) {
  const raw = String(params || '').trim();
  const language = normalizeLanguage(raw);
  const highlightedLines = new Set();
  const braceMatches = raw.matchAll(/\{([^}]+)\}/g);
  for (const match of braceMatches) collectLineSpec(match[1], highlightedLines);
  const attrMatches = raw.matchAll(/(?:^|\s)(?:hl|lines|highlight|hl_lines)=(?:"([^"]+)"|'([^']+)'|([^\s{}]+))/gi);
  for (const match of attrMatches) collectLineSpec(match[1] || match[2] || match[3], highlightedLines);
  const startMatch = /(?:^|\s)(?:linenos|start|startline)=(\d+)/i.exec(raw);
  const startLine = startMatch ? Math.max(1, Math.min(99999, Number(startMatch[1]) || 1)) : 1;
  const showLineNumbers = startMatch !== null || /(?:^|\s|\{)(?:linenos|line-numbers|showlinenumbers)(?:\s|\}|$)/i.test(raw);
  const titleMatch = /(?:^|\s)title=(?:"([^"]+)"|'([^']+)'|([^\s{]+))/i.exec(raw);
  const title = titleMatch ? (titleMatch[1] || titleMatch[2] || titleMatch[3] || '') : '';
  const cleanedForTokens = raw.replace(/title=(?:"[^"]*"|'[^']*'|[^\s{]+)/gi, ' ');
  let softWrap = null;
  if (/(?:^|\s|\{)(?:nowrap|wrap=(?:false|0|off))(?:\s|\}|$)/i.test(cleanedForTokens)) {
    softWrap = false;
  } else if (/(?:^|\s|\{)(?:wrap|softwrap|wordwrap|wrap=(?:true|1|on))(?:\s|\}|$)/i.test(cleanedForTokens)) {
    softWrap = true;
  }
  return { language, rawMeta: raw, highlightedLines, showLineNumbers, startLine, title, softWrap };
}

export function formatCodeWithLineNumbers(text, startLine = 1) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  const lines = normalized.endsWith('\n') && normalized.length > 0 ? normalized.slice(0, -1).split('\n') : normalized.split('\n');
  const base = Math.max(1, Math.floor(Number(startLine) || 1));
  const maxNum = base + Math.max(0, lines.length - 1);
  const padWidth = Math.max(1, String(maxNum).length);
  return lines.map((line, index) => `${String(base + index).padStart(padWidth, ' ')} | ${line}`).join('\n');
}

export function stripCodeLineNumberPrefixes(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const nonEmpty = lines.filter(l => l.trim().length > 0);
  if (nonEmpty.length === 0) return normalized;
  const pipePattern = /^\s*\d{1,6}\s*[|│]\s?/;
  if (nonEmpty.every(l => pipePattern.test(l))) {
    return lines.map(l => l.replace(pipePattern, '')).join('\n');
  }
  const tabPattern = /^\s*\d{1,6}\t/;
  if (nonEmpty.every(l => tabPattern.test(l))) {
    return lines.map(l => l.replace(tabPattern, '')).join('\n');
  }
  return normalized;
}

export function replaceCodeFenceLanguage(params, nextLanguage) {
  const normalizedNext = nextLanguage === 'plaintext' ? '' : String(nextLanguage || '').trim();
  const raw = String(params || '').trim();
  if (!raw) return normalizedNext;
  const braceStart = raw.indexOf('{');
  const spaceStart = raw.search(/\s/);
  if (braceStart === 0) return normalizedNext ? `${normalizedNext} ${raw}` : raw;
  const firstToken = raw.replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0] || '';
  if (/^(?:hl|lines|highlight|hl_lines|linenos|line-numbers|showlinenumbers|start|startline|title|wrap|softwrap|wordwrap|nowrap)(?:=|$)/i.test(firstToken)) {
    return normalizedNext ? `${normalizedNext} ${raw}` : raw;
  }
  let splitAt = -1;
  if (braceStart > 0 && (spaceStart === -1 || braceStart < spaceStart)) splitAt = braceStart;
  else if (spaceStart > 0) splitAt = spaceStart;
  if (splitAt === -1) return normalizedNext;
  const restRaw = raw.slice(splitAt);
  const restTrimmed = restRaw.trim();
  if (!restTrimmed) return normalizedNext;
  const separator = /^\s/.test(restRaw) || !restTrimmed.startsWith('{') ? ' ' : '';
  return `${normalizedNext || 'plaintext'}${separator}${restTrimmed}`;
}

export function serializeHighlightedLineSpec(lineNumbers) {
  const nums = [...new Set(
    [...(lineNumbers || [])]
      .map(n => Math.floor(Number(n)))
      .filter(n => Number.isFinite(n) && n >= 1 && n <= 5000)
  )].sort((a, b) => a - b);
  if (!nums.length) return '';
  const ranges = [];
  let start = nums[0];
  let prev = nums[0];
  for (let i = 1; i < nums.length; i++) {
    const cur = nums[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      ranges.push(start === prev ? String(start) : `${start}-${prev}`);
      start = cur;
      prev = cur;
    }
  }
  ranges.push(start === prev ? String(start) : `${start}-${prev}`);
  return ranges.join(',');
}

export function replaceCodeFenceHighlightedLines(params, nextLinesSet) {
  const raw = String(params || '').trim();
  const spec = serializeHighlightedLineSpec(nextLinesSet);
  const preservedBraces = [];
  let withoutHl = raw.replace(/\{([^}]*)\}/g, (full, inner) => {
    const tokens = String(inner || '').split(/[,\s]+/).map(t => t.trim()).filter(Boolean);
    const nonLineTokens = tokens.filter(t => !/^(?:\d+|\d+\s*(?:-|\.\.)\s*\d+)$/.test(t));
    if (nonLineTokens.length) preservedBraces.push(`{${nonLineTokens.join(' ')}}`);
    return ' ';
  });
  withoutHl = withoutHl.replace(/(?:^|\s)(?:hl|lines|highlight|hl_lines)=(?:"[^"]*"|'[^']*'|[^\s{}]+)/gi, ' ');
  const baseParts = withoutHl.replace(/\s+/g, ' ').trim();
  const out = [];
  if (baseParts) out.push(baseParts);
  for (const b of preservedBraces) out.push(b);
  if (spec) out.push(`{${spec}}`);
  return out.join(' ');
}

export function toggleCodeFenceHighlightedLine(params, lineNumber, anchorLine = null) {
  const meta = parseCodeFenceMeta(params);
  const nextSet = new Set(meta.highlightedLines);
  const target = Math.max(1, Math.min(5000, Math.floor(Number(lineNumber) || 1)));
  if (Number.isInteger(anchorLine) && anchorLine >= 1 && anchorLine <= 5000 && anchorLine !== target) {
    const lo = Math.min(anchorLine, target);
    const hi = Math.max(anchorLine, target);
    let allActive = true;
    for (let l = lo; l <= hi; l++) {
      if (!nextSet.has(l)) { allActive = false; break; }
    }
    for (let l = lo; l <= hi; l++) {
      if (allActive) nextSet.delete(l);
      else nextSet.add(l);
    }
  } else if (nextSet.has(target)) {
    nextSet.delete(target);
  } else {
    nextSet.add(target);
  }
  return replaceCodeFenceHighlightedLines(params, nextSet);
}

export function replaceCodeFenceTitle(params, nextTitle) {
  const raw = String(params || '').trim();
  const cleanTitle = String(nextTitle ?? '').replace(/[\r\n]+/g, ' ').replace(/"/g, "'").trim();
  const withoutTitle = raw.replace(/(?:^|\s)title=(?:"[^"]*"|'[^']*'|[^\s{]+)/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!cleanTitle) return withoutTitle;
  const formattedTitle = /[\s{}]/.test(cleanTitle) ? `title="${cleanTitle}"` : `title="${cleanTitle}"`;
  if (!withoutTitle) return formattedTitle;
  const braceIdx = withoutTitle.indexOf('{');
  if (braceIdx === 0) return `${formattedTitle} ${withoutTitle}`;
  if (braceIdx > 0) {
    const before = withoutTitle.slice(0, braceIdx).trim();
    const after = withoutTitle.slice(braceIdx).trim();
    return `${before} ${formattedTitle} ${after}`.replace(/\s+/g, ' ').trim();
  }
  return `${withoutTitle} ${formattedTitle}`;
}

export function inspectCodeBlockDecorations(cbNode) {
  if (!cbNode || typeof cbNode !== 'object') {
    return { language: 'plaintext', spans: [], meta: parseCodeFenceMeta('') };
  }
  const highlighterReady = Boolean(highlighter);
  const cached = codeBlockNodeCache.get(cbNode);
  if (cached && cached.highlighterReady === highlighterReady) {
    codeBlockPerfStats.codeBlockCacheHits++;
    return cached.value;
  }
  codeBlockPerfStats.codeBlockScanCount++;
  const rawParams = cbNode.attrs?.params || '';
  const rawText = cbNode.textContent || '';
  const meta = parseCodeFenceMeta(rawParams);
  const spans = codeSpans(rawText, rawParams);
  const value = { language: meta.language, spans, meta };
  codeBlockNodeCache.set(cbNode, { highlighterReady, value });
  return value;
}

export function codePalette(language, settings = {}) {
  const colors = { ...codeColorDefaults, ...settings.default, ...settings[normalizeLanguage(language)] };
  for (const name of Object.keys(colors)) if (!/^#[0-9a-f]{6}$/i.test(colors[name])) colors[name] = codeColorDefaults[name];
  return colors;
}

export function codeStyle(language, settings = {}) {
  return Object.entries(codePalette(language, settings)).map(([name, color]) => `--code-${name}:${color}`).join(';');
}

const ANSI_SGR_RE = /(?:\x1b|\\x1b|\\u001b|\\033|␛)\[([0-9;]*)m/gi;
const ANSI_FG_MAP = {
  30: 'ansi-fg-black', 31: 'ansi-fg-red', 32: 'ansi-fg-green', 33: 'ansi-fg-yellow',
  34: 'ansi-fg-blue', 35: 'ansi-fg-magenta', 36: 'ansi-fg-cyan', 37: 'ansi-fg-white',
  90: 'ansi-fg-bright-black', 91: 'ansi-fg-red', 92: 'ansi-fg-green', 93: 'ansi-fg-yellow',
  94: 'ansi-fg-blue', 95: 'ansi-fg-magenta', 96: 'ansi-fg-cyan', 97: 'ansi-fg-white',
};
const ANSI_BG_MAP = {
  41: 'ansi-bg-red', 42: 'ansi-bg-green', 43: 'ansi-bg-yellow',
  44: 'ansi-bg-blue', 45: 'ansi-bg-magenta', 46: 'ansi-bg-cyan',
};
const ANSI_HEX_COLORS = {
  'ansi-fg-black': '#4B5563',
  'ansi-fg-bright-black': '#6B7280',
  'ansi-fg-red': '#DC2626',
  'ansi-fg-green': '#16A34A',
  'ansi-fg-yellow': '#CA8A04',
  'ansi-fg-blue': '#2563EB',
  'ansi-fg-magenta': '#9333EA',
  'ansi-fg-cyan': '#0891B2',
  'ansi-fg-white': '#64748B',
};

export function parseAnsiAndLogSpans(text, { hideEscapeSequences = true } = {}) {
  const src = String(text || '');
  if (!src) return [];
  const spans = [];
  let hasAnsi = false;
  ANSI_SGR_RE.lastIndex = 0;
  let state = { fg: null, bg: null, bold: false, dim: false, italic: false, underline: false };
  const stateClasses = () => {
    const cls = [];
    if (state.fg) cls.push(state.fg);
    if (state.bg) cls.push(state.bg);
    if (state.bold) cls.push('ansi-bold');
    if (state.dim) cls.push('ansi-dim');
    if (state.italic) cls.push('ansi-italic');
    if (state.underline) cls.push('ansi-underline');
    return cls.join(' ');
  };
  let cursor = 0;
  let match;
  while ((match = ANSI_SGR_RE.exec(src)) !== null) {
    hasAnsi = true;
    const activeCls = stateClasses();
    if (match.index > cursor && activeCls) {
      spans.push({ from: cursor, to: match.index, className: activeCls });
    }
    if (hideEscapeSequences) {
      spans.push({ from: match.index, to: match.index + match[0].length, className: 'ansi-escape-seq' });
    }
    const codes = (match[1] || '0').split(';').map(part => (part === '' ? 0 : Number(part)));
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (code === 0) state = { fg: null, bg: null, bold: false, dim: false, italic: false, underline: false };
      else if (code === 1) state.bold = true;
      else if (code === 2) state.dim = true;
      else if (code === 3) state.italic = true;
      else if (code === 4) state.underline = true;
      else if (code === 22) { state.bold = false; state.dim = false; }
      else if (code === 23) state.italic = false;
      else if (code === 24) state.underline = false;
      else if (code === 39) state.fg = null;
      else if (code === 49) state.bg = null;
      else if (code === 38 || code === 48) {
        if (codes[i + 1] === 5) i += 2;
        else if (codes[i + 1] === 2) i += 4;
      } else if (ANSI_FG_MAP[code]) state.fg = ANSI_FG_MAP[code];
      else if (ANSI_BG_MAP[code]) state.bg = ANSI_BG_MAP[code];
    }
    cursor = match.index + match[0].length;
  }
  const tailCls = stateClasses();
  if (hasAnsi) {
    if (cursor < src.length && tailCls) {
      spans.push({ from: cursor, to: src.length, className: tailCls });
    }
    return spans;
  }
  const logRe = /(\b\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b)|(\b(?:FATAL|ERROR|ERR|FAIL|FAILED|CRITICAL)\b|\[(?:FATAL|ERROR|ERR|FAIL)\])|(\b(?:WARN|WARNING)\b|\[(?:WARN|WARNING)\])|(\b(?:INFO|SUCCESS|PASS|PASSED|OK)\b|\[(?:INFO|OK|PASS)\])|(\b(?:DEBUG|TRACE)\b|\[(?:DEBUG|TRACE)\])/g;
  let logMatch;
  while ((logMatch = logRe.exec(src)) !== null) {
    const from = logMatch.index;
    const to = from + logMatch[0].length;
    if (logMatch[1]) spans.push({ from, to, className: 'ansi-dim' });
    else if (logMatch[2]) spans.push({ from, to, className: 'ansi-fg-red ansi-bold' });
    else if (logMatch[3]) spans.push({ from, to, className: 'ansi-fg-yellow ansi-bold' });
    else if (logMatch[4]) spans.push({ from, to, className: 'ansi-fg-green' });
    else if (logMatch[5]) spans.push({ from, to, className: 'ansi-fg-bright-black' });
  }
  return spans;
}

export function stripAnsiSequences(text) {
  return String(text || '').replace(/(?:\x1b|\\x1b|\\u001b|\\033|␛)\[[0-9;]*m/gi, '');
}

const SHELL_PROMPT_RAW_LANGS = new Set([
  'bash', 'sh', 'zsh', 'shell', 'fish', 'ksh',
  'console', 'terminal', 'powershell', 'pwsh', 'ps1', 'cmd', 'bat', 'dos',
]);

const PROMPT_PREFIX_PATTERNS = [
  /^(\s*)PS(?:\s+[A-Za-z]:[^\r\n>]*|\s+~[^\r\n>]*)?>\s+/,
  /^(\s*)[A-Za-z]:\\[^\r\n>]*>\s+/,
  /^(\s*)(?:[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+(?:[:\s][^\r\n$#%]*)?\s*)?[$%]\s+/,
  /^(\s*)>>>\s+/,
];

export function isShellPromptLanguage(languageOrParams) {
  const raw = String(languageOrParams || '').trim();
  if (!raw) return false;
  const head = raw.replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0]?.toLowerCase() || '';
  if (SHELL_PROMPT_RAW_LANGS.has(head)) return true;
  const norm = normalizeLanguage(raw);
  return norm === 'bash' || norm === 'powershell';
}

function matchPromptLine(line) {
  for (const re of PROMPT_PREFIX_PATTERNS) {
    const m = re.exec(line);
    if (m) return { indent: m[1] || '', rest: line.slice(m[0].length) };
  }
  return null;
}

export function hasShellPromptLines(text, languageOrParams = 'bash') {
  if (!text) return false;
  const rawStr = String(languageOrParams ?? '').trim();
  const rawHead = rawStr.replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0]?.toLowerCase() || '';
  const allowPythonRepl = rawHead === 'python' || rawHead === 'py' || rawHead === 'pycon';
  const allowUnfencedExplicit = rawStr === '';
  if (!isShellPromptLanguage(rawStr) && !allowPythonRepl && !allowUnfencedExplicit) return false;
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    if (!line.trim()) continue;
    if (allowPythonRepl) {
      if (/^\s*>>>\s+\S/.test(line)) return true;
    } else if (allowUnfencedExplicit) {
      // Unlabeled fenced blocks only trigger for unambiguous PowerShell / CMD drive / user@host$ prompts
      if (
        /^(\s*)PS(?:\s+[A-Za-z]:[^\r\n>]*|\s+~[^\r\n>]*)?>\s+\S/.test(line) ||
        /^(\s*)[A-Za-z]:\\[^\r\n>]*>\s+\S/.test(line) ||
        /^(\s*)[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+[:\s][^\r\n$#%]*[$%]\s+\S/.test(line)
      ) {
        return true;
      }
    } else {
      const m = matchPromptLine(line);
      if (m && m.rest.trim().length > 0) return true;
    }
  }
  return false;
}

export function stripShellPrompts(text, languageOrParams = 'bash') {
  const cleanSrc = stripAnsiSequences(String(text ?? '').replace(/\r\n/g, '\n'));
  const lines = cleanSrc.split('\n');
  const rawHead = String(languageOrParams || '').replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0]?.toLowerCase() || '';
  const isPythonRepl = rawHead === 'python' || rawHead === 'py' || rawHead === 'pycon';
  const isTranscriptSession = rawHead === 'console' || rawHead === 'terminal' || isPythonRepl;

  let promptCount = 0;
  const parsed = lines.map(line => {
    if (isPythonRepl) {
      const mPy = /^(\s*)(?:>>>|\.\.\.)\s?(.*)$/.exec(line);
      if (mPy) {
        if (line.trimStart().startsWith('>>>')) promptCount++;
        return { kind: 'prompt', text: (mPy[1] || '') + (mPy[2] || '') };
      }
      return { kind: 'other', text: line };
    }
    const m = matchPromptLine(line);
    if (m && m.rest.trim().length > 0) {
      promptCount++;
      return { kind: 'prompt', text: m.indent + m.rest };
    }
    return { kind: 'other', text: line };
  });

  if (promptCount === 0) return cleanSrc;

  const out = [];
  let inContinuation = false;
  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i];
    const trimmed = item.text.trim();
    if (item.kind === 'prompt') {
      out.push(item.text);
      inContinuation = /\\$|`$/.test(trimmed);
      continue;
    }
    if (inContinuation) {
      const contClean = item.text.replace(/^(\s*)(?:>>|>)\s?/, '$1');
      out.push(contClean);
      inContinuation = /\\$|`$/.test(contClean.trim());
      continue;
    }
    if (isTranscriptSession) {
      if (!trimmed) continue;
      if (!isPythonRepl && trimmed.startsWith('#')) out.push(item.text);
      // Omit command stdout lines in console/terminal/repl session transcripts
      continue;
    }
    out.push(item.text);
  }
  return out.join('\n').replace(/\n+$/, match => (cleanSrc.endsWith('\n') ? '\n' : ''));
}

export function codeSpans(text, language, budgetOptions = null) {
  language = normalizeLanguage(language);
  if (language === 'plaintext' || text.length > 200000) return [];
  const maxBytes = budgetOptions?.maxBytes || CODE_CACHE_MAX_BYTES;
  const maxEntries = budgetOptions?.maxEntries || CODE_CACHE_MAX_ENTRIES;
  if (language === 'ansi') {
    const key = 'ansi\0' + text;
    const hit = getCachedSpans(key);
    if (hit) return hit;
    const result = parseAnsiAndLogSpans(text);
    return setCachedSpans(key, result, maxBytes, maxEntries);
  }
  if (!highlighter) { prepareCodeHighlighting().catch(() => {}); return []; }
  const key = language + '\0' + text;
  const hit = getCachedSpans(key);
  if (hit) return hit;
  let result;
  try { result = highlighter.highlightCode(text, language); }
  catch { return []; }
  return setCachedSpans(key, result, maxBytes, maxEntries);
}

const DIFF_META_PREFIX_RE = /^(?:diff --git |index [0-9a-f]+\.\.[0-9a-f]+|--- |\+\+\+ |@@ |\s*\\ No newline at end of file)/;

export function classifyDiffLines(rawText) {
  const lines = String(rawText || '').split('\n');
  return lines.map(line => {
    if (line.startsWith('@@')) return 'hunk';
    if (line.startsWith('+++') || line.startsWith('---')) return 'meta';
    if (line.startsWith('+')) return 'add';
    if (line.startsWith('-')) return 'del';
    return null;
  });
}

export function hasDiffChanges(rawText, language = 'diff') {
  if (normalizeLanguage(language) !== 'diff') return false;
  const classes = classifyDiffLines(rawText);
  return classes.some(k => k === 'add' || k === 'del');
}

export function findDiffChangeGroupStartLines(rawText) {
  const classes = classifyDiffLines(rawText);
  const starts = [];
  let inChangeRun = false;
  for (let i = 0; i < classes.length; i++) {
    const k = classes[i];
    if (k === 'add' || k === 'del') {
      if (!inChangeRun) {
        starts.push(i + 1); // 1-based line number
        inChangeRun = true;
      }
    } else {
      inChangeRun = false;
    }
  }
  return starts;
}

export function extractDiffNewCode(rawText) {
  const cleanSrc = String(rawText ?? '').replace(/\r\n/g, '\n');
  const hadTrailingNewline = cleanSrc.endsWith('\n') && cleanSrc.length > 0;
  const body = hadTrailingNewline ? cleanSrc.slice(0, -1) : cleanSrc;
  const lines = body.split('\n');
  const classes = classifyDiffLines(body);
  const hasAnyDiffMarker = classes.some(Boolean);
  if (!hasAnyDiffMarker) return cleanSrc;
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kind = classes[i];
    if (kind === 'del' || kind === 'hunk' || kind === 'meta' || DIFF_META_PREFIX_RE.test(line)) {
      continue;
    }
    if (kind === 'add') {
      out.push(line.slice(1));
    } else if (line.startsWith(' ')) {
      out.push(line.slice(1));
    } else {
      out.push(line);
    }
  }
  const joined = out.join('\n');
  return hadTrailingNewline ? joined + '\n' : joined;
}

export function colorForClass(className, palette) {
  if (!className) return null;
  for (const part of String(className).split(/\s+/)) {
    if (ANSI_HEX_COLORS[part]) return ANSI_HEX_COLORS[part];
  }
  if (/ansi-dim/.test(className)) return palette?.comment || '#6B7867';
  if (/hljs-addition/.test(className)) return palette.string;
  if (/hljs-deletion/.test(className)) return palette.keyword;
  if (/hljs-meta/.test(className)) return palette.function;
  if (/hljs-(comment|quote)/.test(className)) return palette.comment;
  if (/hljs-(string|regexp)/.test(className)) return palette.string;
  if (/hljs-(number|literal)/.test(className)) return palette.number;
  if (/hljs-(keyword|selector-tag|doctag)/.test(className)) return palette.keyword;
  if (/hljs-(type|built_in)/.test(className)) return palette.type;
  if (/hljs-(title|name)/.test(className)) return palette.function;
  return null;
}

export const CODE_LANGUAGE_EXTENSIONS = {
  javascript: '.js',
  typescript: '.ts',
  python: '.py',
  java: '.java',
  csharp: '.cs',
  cpp: '.cpp',
  go: '.go',
  rust: '.rs',
  sql: '.sql',
  json: '.json',
  xml: '.xml',
  css: '.css',
  bash: '.sh',
  yaml: '.yaml',
  markdown: '.md',
  diff: '.patch',
  ansi: '.log',
  plaintext: '.txt',
};

const RAW_HEAD_EXTENSIONS = {
  jsx: '.jsx',
  tsx: '.tsx',
  mjs: '.mjs',
  cjs: '.cjs',
  c: '.c',
  h: '.h',
  hpp: '.hpp',
  html: '.html',
  htm: '.html',
  svg: '.svg',
  yml: '.yml',
  powershell: '.ps1',
  pwsh: '.ps1',
  ps1: '.ps1',
  cmd: '.cmd',
  bat: '.bat',
  toml: '.toml',
  ini: '.ini',
  dockerfile: 'Dockerfile',
};

function sanitizeSnippetBasename(name) {
  const cleaned = String(name || '')
    .replace(/^.*[\\/]/, '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return cleaned.slice(0, 96);
}

export function inferCodeSnippetFilename(rawParams = '', rawText = '', fallbackStem = 'snippet') {
  const meta = parseCodeFenceMeta(rawParams);
  const rawHead = String(rawParams || '').replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0]?.toLowerCase() || '';
  const normLang = meta.language || 'plaintext';

  let ext = RAW_HEAD_EXTENSIONS[rawHead] || CODE_LANGUAGE_EXTENSIONS[normLang] || '.txt';
  if (normLang === 'xml' && ext === '.xml' && /<!doctype\s+html|<html[\s>]/i.test(String(rawText || ''))) {
    ext = '.html';
  }

  if (meta.title) {
    const candidate = sanitizeSnippetBasename(meta.title);
    if (candidate) {
      if (/^dockerfile(?:\.[a-z0-9_-]+)?$/i.test(candidate) || /\.[a-z0-9]{1,10}$/i.test(candidate)) {
        return candidate;
      }
      if (ext === 'Dockerfile') return 'Dockerfile';
      return `${candidate}${ext}`;
    }
  }

  if (ext === 'Dockerfile') return 'Dockerfile';
  const safeStem = sanitizeSnippetBasename(fallbackStem).replace(/\.[a-z0-9]{1,10}$/i, '') || 'snippet';
  return `${safeStem}${ext}`;
}

export function chooseSafeBacktickFence(codeText = '') {
  const matches = String(codeText || '').match(/`{3,}/g);
  if (!matches) return '```';
  let maxLen = 3;
  for (const m of matches) {
    if (m.length >= maxLen) maxLen = m.length + 1;
  }
  return '`'.repeat(maxLen);
}

export function formatCodeBlockAsCollapsible(rawText = '', rawParams = '', options = {}) {
  const meta = parseCodeFenceMeta(rawParams);
  const rawHead = String(rawParams || '').replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0]?.toLowerCase() || '';
  const activeLang = normalizeLanguage(meta.language);
  const cleanCode = activeLang === 'ansi' ? stripAnsiSequences(String(rawText || '')) : String(rawText || '');
  const trimmedCode = cleanCode.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  const lineCount = Math.max(1, trimmedCode.split('\n').length);
  const fenceLang = rawHead || (activeLang !== 'plaintext' ? activeLang : '');
  const fence = chooseSafeBacktickFence(trimmedCode);
  const langLabel = (rawHead || (activeLang === 'plaintext' ? 'TEXT' : activeLang)).toUpperCase();
  const customSummary = String(options.summary || '').trim();
  const rawSummary = customSummary
    || (meta.title ? `${meta.title} (${langLabel} · ${lineCount} 行)` : `${langLabel} 代码片段（${lineCount} 行）`);
  const safeSummary = rawSummary.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const openAttr = options.open ? ' open' : '';
  return `<details${openAttr}>\n<summary>${safeSummary}</summary>\n\n${fence}${fenceLang}\n${trimmedCode}\n${fence}\n</details>`;
}

export function formatCodeBlockAsBlockquote(rawText = '', rawParams = '') {
  const meta = parseCodeFenceMeta(rawParams);
  const rawHead = String(rawParams || '').replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0]?.toLowerCase() || '';
  const activeLang = normalizeLanguage(meta.language);
  const cleanCode = activeLang === 'ansi' ? stripAnsiSequences(String(rawText || '')) : String(rawText || '');
  const trimmedCode = cleanCode.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  const fenceLang = rawHead || (activeLang !== 'plaintext' ? activeLang : '');
  const fence = chooseSafeBacktickFence(trimmedCode);
  const lines = [`${fence}${fenceLang}`, ...trimmedCode.split('\n'), fence];
  if (meta.title) {
    lines.unshift(`**${meta.title}**`, '');
  }
  return lines.map(line => (line.length > 0 ? `> ${line}` : '>')).join('\n');
}
