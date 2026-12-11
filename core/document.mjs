export const highlightColors = {
  yellow: '#F4CE46',
  green: '#82C895',
  blue: '#72B8EC',
  pink: '#EC9CB4',
  orange: '#EFA464',
};

export function highlightStyle(mark) {
  const color = highlightColors[mark.color] || highlightColors.yellow;
  return `background-color:rgba(${parseInt(color.slice(1, 3), 16)},${parseInt(color.slice(3, 5), 16)},${parseInt(color.slice(5), 16)},${mark.opacity || 0.3});border-radius:2px`;
}

export function replaceText(source, change) {
  const { from, to, insert } = change;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > source.length || typeof insert !== 'string') {
    throw new RangeError('Invalid document change');
  }
  return source.slice(0, from) + insert + source.slice(to);
}

export function minimalChange(before, after) {
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > from && endAfter > from && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  return { from, to: endBefore, insert: after.slice(from, endAfter) };
}

export function mapHighlights(highlights, change, previousSource = '') {
  const delta = change.insert.length - (change.to - change.from);
  const mapPosition = (position, association) => {
    if (position < change.from || (position === change.from && association < 0)) return position;
    if (position > change.to || (position === change.to && association > 0)) return position + delta;
    return change.from + (association > 0 ? change.insert.length : 0);
  };
  const usedInsertSpans = [];
  const isSpanAvailable = (start, end) => !usedInsertSpans.some(s => start < s.end && end > s.start);
  const findCandidatesInInsert = (needle, expectedOffset, prefix = '', suffix = '') => {
    if (!needle) return -1;
    let bestIdx = -1;
    let bestScore = -Infinity;
    let searchPos = 0;
    while (searchPos <= change.insert.length - needle.length) {
      const idx = change.insert.indexOf(needle, searchPos);
      if (idx < 0) break;
      const end = idx + needle.length;
      if (isSpanAvailable(idx, end)) {
        let score = -Math.abs(idx - expectedOffset);
        if (prefix) {
          const actualPrefix = change.insert.slice(Math.max(0, idx - prefix.length), idx);
          if (actualPrefix === prefix) score += 10000;
          else if (actualPrefix.trim() && prefix.trim() && actualPrefix.trim() === prefix.trim()) score += 4000;
        }
        if (suffix) {
          const actualSuffix = change.insert.slice(end, end + suffix.length);
          if (actualSuffix === suffix) score += 10000;
          else if (actualSuffix.trim() && suffix.trim() && actualSuffix.trim() === suffix.trim()) score += 4000;
        }
        if (score > bestScore) {
          bestScore = score;
          bestIdx = idx;
        }
      }
      searchPos = idx + 1;
    }
    return bestIdx;
  };
  return highlights.map(mark => {
    if (previousSource && change.from < change.to && change.insert.length > 0 && mark.from < change.to && mark.to > change.from) {
      const overlapFrom = Math.max(mark.from, change.from);
      const overlapTo = Math.min(mark.to, change.to);
      const rawQuote = previousSource.slice(overlapFrom, overlapTo);
      const cleanQuote = rawQuote.replace(/^(?:\*\*|__|~~|\*|_)+|(?:\*\*|__|~~|\*|_)+$/g, '').replace(/^`+|`+$/g, '');
      const lineStart = Math.max(change.from, previousSource.lastIndexOf('\n', Math.max(0, overlapFrom - 1)) + 1);
      const nextNl = previousSource.indexOf('\n', overlapTo);
      const lineEnd = nextNl < 0 ? change.to : Math.min(change.to, nextNl);
      const rowPrefix = previousSource.slice(lineStart, overlapFrom);
      const rowSuffix = previousSource.slice(overlapTo, lineEnd);
      const expectedOffset = overlapFrom - change.from;
      for (const candidate of [rawQuote, cleanQuote]) {
        if (!candidate) continue;
        const bestIdx = findCandidatesInInsert(candidate, expectedOffset, rowPrefix, rowSuffix);
        if (bestIdx >= 0) {
          const newFrom = mark.from < change.from ? mark.from : change.from + bestIdx;
          const newTo = mark.to > change.to ? mark.to + delta : change.from + bestIdx + candidate.length;
          if (newFrom < newTo) {
            usedInsertSpans.push({ start: bestIdx, end: bestIdx + candidate.length });
            return { ...mark, from: newFrom, to: newTo };
          }
        }
      }
    }
    return {
      ...mark,
      from: mapPosition(mark.from, 1),
      to: mapPosition(mark.to, -1),
    };
  }).filter(mark => mark.from < mark.to);
}

function joinHighlightNotes(firstNote, secondNote) {
  const a = typeof firstNote === 'string' ? firstNote.trim() : '';
  const b = typeof secondNote === 'string' ? secondNote.trim() : '';
  if (!a) return b;
  if (!b || a === b) return a;
  return `${a}；${b}`;
}

export function mergeAdjacentHighlights(highlights) {
  if (!Array.isArray(highlights) || highlights.length <= 1) return Array.isArray(highlights) ? highlights.slice() : [];
  const sorted = [...highlights]
    .filter(m => m && Number.isInteger(m.from) && Number.isInteger(m.to) && m.to > m.from)
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const merged = [];
  for (const mark of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && prev.color === mark.color && prev.to >= mark.from) {
      const combinedNote = joinHighlightNotes(prev.note, mark.note);
      const nextMark = {
        ...prev,
        to: Math.max(prev.to, mark.to),
      };
      if (combinedNote) nextMark.note = combinedNote;
      else delete nextMark.note;
      merged[merged.length - 1] = nextMark;
    } else {
      const copy = { ...mark };
      if (typeof copy.note === 'string') {
        const trimmed = copy.note.trim();
        if (trimmed) copy.note = trimmed;
        else delete copy.note;
      } else {
        delete copy.note;
      }
      merged.push(copy);
    }
  }
  return merged;
}

export function paintHighlights(highlights, from, to, color, opacity = 0.3, note = undefined) {
  if (to <= from) return highlights;
  const output = [];
  const overlappedNotes = [];
  for (const mark of highlights) {
    if (mark.to <= from || mark.from >= to) output.push(mark);
    else {
      if (typeof mark.note === 'string' && mark.note.trim()) overlappedNotes.push(mark.note.trim());
      if (mark.from < from) output.push({ ...mark, to: from });
      if (mark.to > to) output.push({ ...mark, from: to });
    }
  }
  if (color && highlightColors[color]) {
    const newMark = { from, to, color, opacity: Math.max(0.15, Math.min(0.5, opacity)) };
    const resolvedNote = note !== undefined
      ? (typeof note === 'string' ? note.trim() : '')
      : overlappedNotes.reduce((acc, item) => joinHighlightNotes(acc, item), '');
    if (resolvedNote) newMark.note = resolvedNote;
    output.push(newMark);
  }
  return mergeAdjacentHighlights(output.sort((first, second) => first.from - second.from));
}

export function setHighlightNote(highlights, from, to, note) {
  if (!Array.isArray(highlights) || !highlights.length) return highlights;
  const cleanNote = typeof note === 'string' ? note.trim() : '';
  let targetIdx = highlights.findIndex(m => m.from === from && m.to === to);
  if (targetIdx < 0) {
    targetIdx = highlights.findIndex(m => m.from <= from && m.to >= to && (from < to ? true : m.from <= from && m.to >= from));
  }
  if (targetIdx < 0 && from < to) {
    targetIdx = highlights.findIndex(m => m.from < to && m.to > from);
  }
  if (targetIdx < 0) return highlights;
  return highlights.map((m, idx) => {
    if (idx !== targetIdx) return m;
    const copy = { ...m };
    if (cleanNote) copy.note = cleanNote;
    else delete copy.note;
    return copy;
  });
}

export function batchRecolorHighlights(highlights, targetColor, filterColor = 'all', opacity = null) {
  if (!Array.isArray(highlights) || !highlights.length || !highlightColors[targetColor]) return highlights;
  const updated = highlights.map(m => {
    if (filterColor && filterColor !== 'all' && m.color !== filterColor) return m;
    const next = { ...m, color: targetColor };
    if (Number.isFinite(opacity)) next.opacity = Math.max(0.15, Math.min(0.5, opacity));
    return next;
  });
  return mergeAdjacentHighlights(updated);
}

export function nudgeHighlightBoundary(highlights, from, to, edge, delta, sourceLength) {
  if (!Array.isArray(highlights) || !highlights.length || !Number.isInteger(delta) || delta === 0) return highlights;
  const maxLen = Math.max(0, Number(sourceLength) || 0);
  let targetIdx = highlights.findIndex(m => m.from === from && m.to === to);
  if (targetIdx < 0) {
    targetIdx = highlights.findIndex(m => m.from <= from && m.to >= to);
  }
  if (targetIdx < 0) return highlights;
  const target = highlights[targetIdx];
  const nextFrom = edge === 'start'
    ? Math.max(0, Math.min(target.to - 1, target.from + delta))
    : target.from;
  const nextTo = edge === 'end'
    ? Math.max(target.from + 1, Math.min(maxLen, target.to + delta))
    : target.to;
  if (nextFrom === target.from && nextTo === target.to) return highlights;
  const withoutTarget = highlights.filter((_, idx) => idx !== targetIdx);
  return paintHighlights(withoutTarget, nextFrom, nextTo, target.color, target.opacity, target.note || '');
}

export function serializeHighlights(source, highlights) {
  return highlights.map(mark => {
    const entry = {
      ...mark,
      quote: source.slice(mark.from, mark.to),
      prefix: source.slice(Math.max(0, mark.from - 32), mark.from),
      suffix: source.slice(mark.to, mark.to + 32),
    };
    if (typeof mark.note === 'string' && mark.note.trim()) entry.note = mark.note.trim();
    else delete entry.note;
    return entry;
  });
}

export function restoreHighlights(source, saved, unchanged = false) {
  const highlights = [];
  const unresolved = [];
  for (const mark of Array.isArray(saved) ? saved : []) {
    if (!mark || !highlightColors[mark.color] || typeof mark.quote !== 'string' || !mark.quote) continue;
    const opacity = Math.max(0.15, Math.min(0.5, Number(mark.opacity) || 0.3));
    const note = typeof mark.note === 'string' && mark.note.trim() ? mark.note.trim() : undefined;
    if (unchanged && source.slice(mark.from, mark.to) === mark.quote) {
      const restored = { from: mark.from, to: mark.to, color: mark.color, opacity };
      if (note) restored.note = note;
      highlights.push(restored);
      continue;
    }
    const candidates = [];
    const allOccurrences = [];
    let position = source.indexOf(mark.quote);
    while (position >= 0) {
      allOccurrences.push(position);
      const prefixMatches = !mark.prefix || source.slice(Math.max(0, position - mark.prefix.length), position) === mark.prefix;
      const suffixMatches = !mark.suffix || source.slice(position + mark.quote.length, position + mark.quote.length + mark.suffix.length) === mark.suffix;
      if (prefixMatches && suffixMatches) candidates.push(position);
      if (candidates.length > 1) break;
      position = source.indexOf(mark.quote, position + 1);
    }
    const resolvedPos = candidates.length === 1
      ? candidates[0]
      : (candidates.length === 0 && allOccurrences.length === 1 ? allOccurrences[0] : -1);
    if (resolvedPos >= 0) {
      const restored = { from: resolvedPos, to: resolvedPos + mark.quote.length, color: mark.color, opacity };
      if (note) restored.note = note;
      highlights.push(restored);
    } else unresolved.push(mark);
  }
  return { highlights: mergeAdjacentHighlights(highlights), unresolved };
}

export class DocumentSession {
  constructor(source = '') {
    this.source = source;
    this.highlights = [];
    this.unresolved = [];
    this.past = [];
    this.future = [];
    this.revision = 0;
  }

  snapshot() {
    return { source: this.source, highlights: this.highlights, unresolved: this.unresolved, past: this.past, future: this.future, revision: this.revision };
  }

  static restore(snapshot) {
    if (!snapshot || typeof snapshot.source !== 'string' || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
      !['highlights', 'unresolved', 'past', 'future'].every(key => Array.isArray(snapshot[key]))) throw new Error('Invalid document session');
    return Object.assign(new DocumentSession(), snapshot);
  }

  replace(change, { record = true } = {}) {
    const previous = this.source;
    const next = replaceText(previous, change);
    if (previous === next) return false;
    const beforeMarks = this.highlights;
    const afterMarks = mapHighlights(beforeMarks, change, previous);
    if (record) this.record({
      change,
      inverse: { from: change.from, to: change.from + change.insert.length, insert: previous.slice(change.from, change.to) },
      beforeMarks,
      afterMarks,
    });
    this.source = next;
    this.highlights = afterMarks;
    this.revision++;
    return true;
  }

  paint(from, to, color, opacity, note = undefined) {
    if (from < 0 || to > this.source.length || to <= from) return false;
    const beforeMarks = this.highlights;
    const afterMarks = paintHighlights(beforeMarks, from, to, color, opacity, note);
    if (JSON.stringify(beforeMarks) === JSON.stringify(afterMarks)) return false;
    this.record({ beforeMarks, afterMarks });
    this.highlights = afterMarks;
    this.revision++;
    return true;
  }

  paintRanges(ranges, color, opacity = 0.3, note = undefined) {
    if (!Array.isArray(ranges) || !ranges.length) return false;
    const beforeMarks = this.highlights;
    let current = beforeMarks;
    for (const r of ranges) {
      if (!r || !Number.isInteger(r.from) || !Number.isInteger(r.to)) continue;
      const from = Math.max(0, Math.min(this.source.length, r.from));
      const to = Math.max(0, Math.min(this.source.length, r.to));
      if (to <= from) continue;
      current = paintHighlights(current, from, to, color, opacity, note);
    }
    if (JSON.stringify(beforeMarks) === JSON.stringify(current)) return false;
    this.record({ beforeMarks, afterMarks: current });
    this.highlights = current;
    this.revision++;
    return true;
  }

  setNote(from, to, note) {
    const beforeMarks = this.highlights;
    const afterMarks = setHighlightNote(beforeMarks, from, to, note);
    if (JSON.stringify(beforeMarks) === JSON.stringify(afterMarks)) return false;
    this.record({ beforeMarks, afterMarks });
    this.highlights = afterMarks;
    this.revision++;
    return true;
  }

  batchRecolor(targetColor, filterColor = 'all', opacity = null) {
    const beforeMarks = this.highlights;
    const afterMarks = batchRecolorHighlights(beforeMarks, targetColor, filterColor, opacity);
    if (JSON.stringify(beforeMarks) === JSON.stringify(afterMarks)) return false;
    this.record({ beforeMarks, afterMarks });
    this.highlights = afterMarks;
    this.revision++;
    return true;
  }

  nudgeBoundary(from, to, edge, delta) {
    const beforeMarks = this.highlights;
    const afterMarks = nudgeHighlightBoundary(beforeMarks, from, to, edge, delta, this.source.length);
    if (JSON.stringify(beforeMarks) === JSON.stringify(afterMarks)) return false;
    this.record({ beforeMarks, afterMarks });
    this.highlights = afterMarks;
    this.revision++;
    return true;
  }

  replaceBatch(changes, restoredAnnotations = null) {
    if (!Array.isArray(changes) || !changes.length) return false;
    const asc = [...changes].sort((first, second) => first.from - second.from);
    const original = this.source;
    const srcLen = original.length;
    const parts = [];
    const forwardChanges = [];
    const inverseChanges = [];
    let cursor = 0;
    for (let i = 0; i < asc.length; i++) {
      const ch = asc[i];
      const { from, to, insert } = ch;
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > srcLen || typeof insert !== 'string') {
        throw new RangeError('Invalid document change');
      }
      if (from < cursor) throw new RangeError('Overlapping document changes');
      if (from > cursor) parts.push(original.slice(cursor, from));
      if (insert) parts.push(insert);
      forwardChanges.push({ from, to, insert });
      // Each sequential inverse step runs from left to right after prior forward steps have already been reverted
      inverseChanges.push({ from, to: from + insert.length, insert: original.slice(from, to) });
      cursor = to;
    }
    if (cursor < srcLen) parts.push(original.slice(cursor));
    const source = parts.join('');
    if (source === original) return false;
    const beforeMarks = this.highlights;
    let marks = beforeMarks;
    if (marks.length > 0 && !restoredAnnotations?.highlights) {
      let curSrc = original;
      for (let i = forwardChanges.length - 1; i >= 0; i--) {
        const ch = forwardChanges[i];
        marks = mapHighlights(marks, ch, curSrc);
        curSrc = replaceText(curSrc, ch);
      }
    }
    const ordered = forwardChanges.slice().reverse();
    const afterMarks = restoredAnnotations?.highlights || marks;
    const afterUnresolved = restoredAnnotations?.unresolved || this.unresolved;
    this.record({ changes: ordered, inverseChanges, beforeMarks, afterMarks, beforeUnresolved: this.unresolved, afterUnresolved });
    this.source = source;
    this.highlights = afterMarks;
    this.unresolved = afterUnresolved;
    this.revision++;
    return true;
  }

  record(entry) {
    this.past.push(entry);
    if (this.past.length > 300) this.past.shift();
    this.future = [];
  }

  undo() {
    const entry = this.past.pop();
    if (!entry) return false;
    if (entry.inverse) this.source = replaceText(this.source, entry.inverse);
    if (entry.inverseChanges) {
      if (entry.inverseChanges.length > 8) {
        const parts = [];
        let cursorInNew = 0;
        let deltaAccum = 0;
        for (const ch of entry.inverseChanges) {
          const curFrom = ch.from + deltaAccum;
          const curTo = ch.to + deltaAccum;
          if (curFrom > cursorInNew) parts.push(this.source.slice(cursorInNew, curFrom));
          if (ch.insert) parts.push(ch.insert);
          cursorInNew = curTo;
          deltaAccum += (ch.to - ch.from) - ch.insert.length;
        }
        if (cursorInNew < this.source.length) parts.push(this.source.slice(cursorInNew));
        this.source = parts.join('');
      } else {
        for (const change of entry.inverseChanges) this.source = replaceText(this.source, change);
      }
    }
    this.highlights = entry.beforeMarks;
    if (entry.beforeUnresolved) this.unresolved = entry.beforeUnresolved;
    this.future.push(entry);
    this.revision++;
    return true;
  }

  redo() {
    const entry = this.future.pop();
    if (!entry) return false;
    if (entry.change) this.source = replaceText(this.source, entry.change);
    if (entry.changes) {
      if (entry.changes.length > 8) {
        const asc = [...entry.changes].sort((a, b) => a.from - b.from);
        const parts = [];
        let cursor = 0;
        for (const ch of asc) {
          if (ch.from > cursor) parts.push(this.source.slice(cursor, ch.from));
          if (ch.insert) parts.push(ch.insert);
          cursor = ch.to;
        }
        if (cursor < this.source.length) parts.push(this.source.slice(cursor));
        this.source = parts.join('');
      } else {
        for (const change of entry.changes) this.source = replaceText(this.source, change);
      }
    }
    this.highlights = entry.afterMarks;
    if (entry.afterUnresolved) this.unresolved = entry.afterUnresolved;
    this.past.push(entry);
    this.revision++;
    return true;
  }
}