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

export function searchText(source, query, { sensitive = false, whole = false, regex = false, limit = 5000 } = {}) {
  if (!query) return { matches: [], count: 0, error: null };
  const { expression, error } = compileSearchExpression(query, { sensitive, regex });
  if (error || !expression) return { matches: [], count: 0, error };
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
      count++;
      if (matches.length < limit) matches.push({ from, to });
    }
  }
  return { matches, count, error: null };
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