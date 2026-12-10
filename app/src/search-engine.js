function compileSearchExpression(query, { sensitive = false, regex = false } = {}) {
  const flags = sensitive ? 'gu' : 'giu';
  if (regex) {
    try {
      return { expression: new RegExp(query, flags), error: null };
    } catch (err) {
      return { expression: null, error: err?.message || '无效正则表达式' };
    }
  }
  return { expression: new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags), error: null };
}

export const SEARCH_SCOPES = ['all', 'code', 'table', 'heading'];
export const SEARCH_SCOPE_LABELS = {
  all: '全文',
  code: '仅代码',
  table: '仅表格',
  heading: '仅标题',
};

let lastStructuralScopesCache = { source: null, scopes: null };

export function computeMarkdownStructuralScopes(source) {
  const src = String(source ?? '');
  if (lastStructuralScopesCache.source === src && lastStructuralScopesCache.scopes) {
    return lastStructuralScopesCache.scopes;
  }
  const code = [];
  const table = [];
  const heading = [];

  let pos = 0;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceStart = 0;
  let tableStart = -1;
  let tableEnd = -1;

  while (pos <= src.length) {
    const nl = src.indexOf('\n', pos);
    const lineEnd = nl < 0 ? src.length : nl;
    const rawLine = src.slice(pos, lineEnd);
    const clean = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const nextPos = nl < 0 ? src.length + 1 : nl + 1;

    const fm = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(clean);
    if (fm) {
      if (tableStart >= 0) {
        table.push({ from: tableStart, to: tableEnd });
        tableStart = -1;
      }
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
        fenceStart = pos;
      } else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen) {
        code.push({ from: fenceStart, to: lineEnd });
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      pos = nextPos;
      continue;
    }

    if (inFence) {
      pos = nextPos;
      continue;
    }

    // Inline code spans on non-fenced lines
    const inlineCodeRe = /(`+)([^`]*?)\1/g;
    let cm;
    while ((cm = inlineCodeRe.exec(clean)) !== null) {
      code.push({ from: pos + cm.index, to: pos + cm.index + cm[0].length });
    }

    // ATX headings (# .. ######)
    if (/^[ \t]{0,3}#{1,6}[ \t]+\S/.test(clean)) {
      if (tableStart >= 0) {
        table.push({ from: tableStart, to: tableEnd });
        tableStart = -1;
      }
      heading.push({ from: pos, to: lineEnd });
      pos = nextPos;
      continue;
    }

    // Markdown pipe table rows
    const trimmed = clean.trim();
    const isTableRow = trimmed.includes('|') && (trimmed.startsWith('|') || trimmed.endsWith('|') || /^[^|`]+\|[^|]+/.test(trimmed));
    if (isTableRow) {
      if (tableStart < 0) tableStart = pos;
      tableEnd = lineEnd;
    } else if (tableStart >= 0) {
      table.push({ from: tableStart, to: tableEnd });
      tableStart = -1;
    }

    pos = nextPos;
  }

  if (inFence) {
    code.push({ from: fenceStart, to: src.length });
  }
  if (tableStart >= 0) {
    table.push({ from: tableStart, to: tableEnd });
  }

  code.sort((a, b) => a.from - b.from);
  const scopes = { code, table, heading };
  lastStructuralScopesCache = { source: src, scopes };
  return scopes;
}

function isMatchInsideRanges(from, to, ranges) {
  if (!ranges || !ranges.length) return false;
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const r = ranges[mid];
    if (r.to < to) {
      lo = mid + 1;
    } else if (r.from > from) {
      hi = mid - 1;
    } else {
      return from >= r.from && to <= r.to;
    }
  }
  return false;
}

export function filterSearchMatchesByScope(source, matches, scope = 'all') {
  const norm = String(scope || 'all').toLowerCase();
  if (!SEARCH_SCOPES.includes(norm) || norm === 'all' || !Array.isArray(matches) || !matches.length) {
    return Array.isArray(matches) ? matches : [];
  }
  const scopes = computeMarkdownStructuralScopes(source);
  const targetRanges = scopes[norm] || [];
  if (!targetRanges.length) return [];
  return matches.filter(m => isMatchInsideRanges(m.from, m.to, targetRanges));
}

export function nextSearchScope(currentScope = 'all') {
  const idx = SEARCH_SCOPES.indexOf(String(currentScope || 'all').toLowerCase());
  return SEARCH_SCOPES[(idx + 1) % SEARCH_SCOPES.length];
}

export function searchText(source, query, { sensitive = false, whole = false, regex = false, scope = 'all', limit = 5000 } = {}) {
  if (!query) return { matches: [], count: 0, error: null, scope: scope || 'all' };
  const { expression, error } = compileSearchExpression(query, { sensitive, regex });
  if (error || !expression) return { matches: [], count: 0, error, scope: scope || 'all' };
  const normScope = SEARCH_SCOPES.includes(String(scope || 'all').toLowerCase())
    ? String(scope || 'all').toLowerCase()
    : 'all';
  const scopeRanges = normScope !== 'all' ? (computeMarkdownStructuralScopes(source)[normScope] || []) : null;
  if (scopeRanges && scopeRanges.length === 0) {
    return { matches: [], count: 0, error: null, scope: normScope };
  }
  const matches = [];
  let count = 0;
  const isWord = character => !!character && /[\p{L}\p{N}_]/u.test(character);
  let found;
  let guardSteps = 0;
  const maxSteps = Math.max(200000, (typeof source === 'string' ? source.length : 0) + 100);
  while ((found = expression.exec(source)) !== null) {
    if (++guardSteps > maxSteps) break;
    const from = found.index;
    const length = found[0].length;
    if (length === 0) {
      expression.lastIndex = from + (source.codePointAt(from) > 0xffff ? 2 : 1);
      if (expression.lastIndex > source.length) break;
      continue;
    }
    const to = from + length;
    if (!whole || (!isWord(source[from - 1]) && !isWord(source[to]))) {
      if (!scopeRanges || isMatchInsideRanges(from, to, scopeRanges)) {
        count++;
        if (matches.length < limit) matches.push({ from, to });
      }
    }
  }
  return { matches, count, error: null, scope: normScope };
}

export function formatReplacement(source, match, replacement, query, { sensitive = false, regex = false } = {}) {
  const rep = String(replacement ?? '');
  if (!regex || !query || !match) return rep;
  const { expression, error } = compileSearchExpression(query, { sensitive, regex: true });
  if (error || !expression) return rep;
  const slice = String(source || '').slice(match.from, match.to);
  const singleFlags = sensitive ? 'u' : 'iu';
  try {
    const single = new RegExp(query, singleFlags);
    const execResult = single.exec(slice);
    if (!execResult || execResult.index !== 0 || execResult[0].length !== slice.length) {
      return slice.replace(single, rep);
    }
    return slice.replace(single, rep);
  } catch {
    return rep;
  }
}

export function searchWorkspaceDocuments(documents, query, options = {}) {
  if (!query || !Array.isArray(documents)) return { groups: [], totalMatches: 0, error: null };
  const { error } = compileSearchExpression(query, options);
  if (error) return { groups: [], totalMatches: 0, error };
  const groups = [];
  let totalMatches = 0;
  const perDocLimit = options.perDocLimit || 50;
  for (const doc of documents) {
    const text = String(doc?.text || '');
    if (!text) continue;
    const res = searchText(text, query, { ...options, limit: perDocLimit });
    if (res.count <= 0) continue;
    totalMatches += res.count;
    const hits = res.matches.map(m => {
      const lineBefore = text.lastIndexOf('\n', Math.max(0, m.from - 1));
      const lineNumber = text.slice(0, m.from).split('\n').length;
      const snippetStart = Math.max(lineBefore + 1, m.from - 24);
      const lineAfter = text.indexOf('\n', m.to);
      const snippetEnd = Math.min(lineAfter < 0 ? text.length : lineAfter, m.to + 32);
      const prefix = (snippetStart > lineBefore + 1 ? '…' : '') + text.slice(snippetStart, m.from).replace(/\s+/g, ' ');
      const highlight = text.slice(m.from, m.to).replace(/\s+/g, ' ');
      const suffix = text.slice(m.to, snippetEnd).replace(/\s+/g, ' ') + (lineAfter >= 0 && snippetEnd < lineAfter ? '…' : '');
      return { from: m.from, to: m.to, lineNumber, prefix, highlight, suffix };
    });
    groups.push({
      id: doc.id,
      name: doc.name || '未命名.md',
      path: doc.path || null,
      count: res.count,
      hits,
    });
  }
  return { groups, totalMatches, error: null };
}

export function groupSearchMatches(matches, headings) {
  const groups = [];
  let headingIndex = -1;
  for (const [index, match] of matches.entries()) {
    while (headingIndex + 1 < headings.length && headings[headingIndex + 1].from <= match.from) headingIndex++;
    let group = groups.at(-1);
    if (!group || group.headingIndex !== headingIndex) {
      const heading = headings[headingIndex];
      group = { headingIndex, title: heading?.text || (heading ? '未命名标题' : '文档开头'), level: heading?.level || 0, firstMatch: index, lastMatch: index, count: 0 };
      groups.push(group);
    }
    group.lastMatch = index;
    group.count++;
  }
  return groups;
}

function contextSnippet(source, match) {
  if (typeof source !== 'string' || !match) return '';
  return source.slice(Math.max(0, match.from - 16), Math.min(source.length, match.to + 16)).replace(/\s+/g, ' ');
}

export function captureSearchCursor(source, matches, count, index) {
  const match = matches?.[index];
  if (!match || index < 0) return null;
  const next = matches[index + 1] || null;
  return {
    index,
    from: match.from,
    to: match.to,
    count: Number.isInteger(count) ? count : matches.length,
    context: contextSnippet(source, match),
    nextContext: next ? contextSnippet(source, next) : null,
    touched: false,
    consumed: false,
  };
}

export function mapSearchCursor(cursor, change) {
  if (!cursor || !change) return cursor;
  const delta = (change.insert?.length || 0) - (change.to - change.from);
  if (change.to <= cursor.from) {
    return { ...cursor, from: cursor.from + delta, to: cursor.to + delta };
  }
  if (change.from >= cursor.to) {
    return cursor;
  }
  return { ...cursor, touched: true };
}

export function resolveSearchCursor(source, matches, count, cursor) {
  if (!cursor || !matches?.length) return null;
  const total = Number.isInteger(count) ? count : matches.length;
  if (!cursor.touched && !cursor.consumed) {
    const exact = matches.findIndex(item => item.from === cursor.from && item.to === cursor.to);
    if (exact >= 0) return captureSearchCursor(source, matches, total, exact);
  }
  const index = Math.min(Math.max(0, cursor.index), matches.length);
  const candidate = matches[index];
  const candidateContext = candidate ? contextSnippet(source, candidate) : null;
  if (cursor.consumed) {
    if (candidate && candidateContext === cursor.context && total > cursor.count) {
      return captureSearchCursor(source, matches, total, index);
    }
    return { ...cursor, index, count: total, touched: false, consumed: true };
  }
  if (total < cursor.count && cursor.touched) {
    const shifted = !candidate
      || (cursor.nextContext && candidateContext === cursor.nextContext && candidateContext !== cursor.context)
      || (candidateContext !== cursor.context && candidate.from > cursor.from);
    if (shifted) {
      return { ...cursor, index, count: total, touched: false, consumed: true };
    }
  }
  const resolvedIndex = Math.min(cursor.index, matches.length - 1);
  return captureSearchCursor(source, matches, total, resolvedIndex);
}

export function stepSearchCursor(cursor, matchesLength, direction) {
  if (!matchesLength || matchesLength <= 0) return -1;
  if (!cursor || cursor.index < 0 || (!cursor.consumed && cursor.index >= matchesLength)) {
    return direction > 0 ? 0 : matchesLength - 1;
  }
  if (cursor.consumed) {
    if (direction > 0) return cursor.index < matchesLength ? cursor.index : 0;
    return (Math.min(cursor.index, matchesLength) - 1 + matchesLength) % matchesLength;
  }
  return (cursor.index + direction + matchesLength) % matchesLength;
}

export function selectWindowedSearchMatches(matches, {
  windowFrom = 0,
  windowTo = Infinity,
  selectedIndex = -1,
  currentMatch = null,
  threshold = 160,
  maxDecorated = 320,
} = {}) {
  if (!Array.isArray(matches) || matches.length === 0) return [];
  const resolvedCurrent = currentMatch || (selectedIndex >= 0 && selectedIndex < matches.length ? matches[selectedIndex] : null);
  if (matches.length <= threshold || !Number.isFinite(windowTo) || windowTo <= windowFrom) {
    const capped = matches.length <= maxDecorated ? matches : matches.slice(0, maxDecorated);
    const out = capped.map((m, idx) => (idx === selectedIndex || (resolvedCurrent && m.from === resolvedCurrent.from && m.to === resolvedCurrent.to))
      ? (m.current ? m : { ...m, current: true })
      : m);
    if (resolvedCurrent && !out.some(m => m.from === resolvedCurrent.from && m.to === resolvedCurrent.to)) {
      out.push(resolvedCurrent.current ? resolvedCurrent : { ...resolvedCurrent, current: true });
    }
    return out;
  }

  // Binary search first match where match.to > windowFrom
  let lo = 0;
  let hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (matches[mid].to <= windowFrom) lo = mid + 1;
    else hi = mid;
  }
  const startIdx = lo;

  // Binary search first match where match.from >= windowTo
  lo = startIdx;
  hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (matches[mid].from < windowTo) lo = mid + 1;
    else hi = mid;
  }
  let endIdx = lo;

  const hasOffscreenCurrent = Boolean(
    resolvedCurrent && (
      selectedIndex < startIdx ||
      selectedIndex >= endIdx ||
      resolvedCurrent.to <= windowFrom ||
      resolvedCurrent.from >= windowTo
    )
  );
  const windowBudget = hasOffscreenCurrent ? Math.max(1, maxDecorated - 1) : maxDecorated;
  if (endIdx - startIdx > windowBudget) {
    endIdx = startIdx + windowBudget;
  }

  const out = [];
  let includedCurrent = false;
  for (let i = startIdx; i < endIdx; i++) {
    const m = matches[i];
    const isCurrent = i === selectedIndex || Boolean(resolvedCurrent && m.from === resolvedCurrent.from && m.to === resolvedCurrent.to);
    if (isCurrent) includedCurrent = true;
    out.push(isCurrent ? (m.current ? m : { ...m, current: true }) : m);
  }
  if (resolvedCurrent && !includedCurrent) {
    out.push(resolvedCurrent.current ? resolvedCurrent : { ...resolvedCurrent, current: true });
  }
  return out;
}