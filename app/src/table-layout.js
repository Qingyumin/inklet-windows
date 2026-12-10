import { TableMap } from 'prosemirror-tables';

const profiles = new WeakMap();
const widthDistributions = new WeakMap();
export const LARGE_TABLE_SAMPLE_THRESHOLD = 400;
export const tableLayoutStats = {
  profileBuilds: 0,
  widthComputeCount: 0,
  widthCacheHits: 0,
};

function textUnits(text) {
  let total = 0;
  for (const character of text) total += /[\u2e80-\u9fff\uac00-\ud7af\uff01-\uff60]/u.test(character) ? 1 : /\s/u.test(character) ? .3 : .56;
  return total;
}

function quantile(values, fraction) {
  const position = (values.length - 1) * fraction;
  const lower = Math.floor(position);
  return values.length ? values[lower] + (values[Math.ceil(position)] - values[lower]) * (position - lower) : 0;
}

export function selectSampleRows(height) {
  if (height <= LARGE_TABLE_SAMPLE_THRESHOLD) {
    const all = [];
    for (let r = 0; r < height; r++) all.push(r);
    return all;
  }
  const picked = new Set();
  const headEnd = Math.min(height, 65);
  for (let r = 0; r < headEnd; r++) picked.add(r);
  const tailStart = Math.max(1, height - 32);
  for (let r = tailStart; r < height; r++) picked.add(r);
  const midStart = headEnd;
  const midEnd = tailStart;
  if (midEnd > midStart) {
    const targetMid = 64;
    const step = Math.max(1, (midEnd - midStart) / targetMid);
    for (let i = 0; i < targetMid; i++) {
      const r = Math.min(midEnd - 1, Math.floor(midStart + i * step));
      picked.add(r);
    }
  }
  return [...picked].sort((a, b) => a - b);
}

export function profile(table) {
  if (profiles.has(table)) return profiles.get(table);
  const map = TableMap.get(table);
  const columns = Array.from({ length: map.width }, () => ({ lengths: [], tokens: [], header: 0, fixed: null }));
  const seen = new Set();
  const sampleRows = selectSampleRows(map.height);
  for (const row of sampleRows) {
    const rowBase = row * map.width;
    for (let col = 0; col < map.width; col++) {
      const index = rowBase + col;
      const position = map.map[index];
      if (seen.has(position)) continue;
      seen.add(position);
      const cell = table.nodeAt(position);
      if (!cell) continue;
      const first = col;
      const span = cell.attrs.colspan || 1;
      const text = cell.textContent.trim();
      const units = /^(?:-|—|–|n\/a|null)?$/i.test(text) ? 0 : textUnits(text) / span;
      const token = Math.min(24, text.split(/[\s/;,:，。；、|]+/u).reduce((maximum, word) => Math.max(maximum, textUnits(word)), 0)) / span;
      for (let offset = 0; offset < span; offset++) {
        const column = columns[first + offset];
        if (!column) continue;
        if (row === 0 && cell.type.name === 'table_header') column.header = Math.max(column.header, units);
        else { column.lengths.push(Math.min(units, 160)); column.tokens.push(units ? token : 0); }
        if (cell.attrs.colwidth?.[offset]) column.fixed = cell.attrs.colwidth[offset];
      }
    }
  }
  const result = columns.map(column => {
    const lengths = column.lengths.sort((left, right) => left - right);
    const upper = quantile(lengths, .75);
    const cutoff = Math.max(8, upper * 2);
    const average = lengths.reduce((sum, length) => sum + Math.min(length, cutoff), 0) / Math.max(1, lengths.length);
    const typical = average * .5 + quantile(lengths, .5) * .25 + upper * .25;
    const frequent = lengths.filter(length => length >= 12).length / Math.max(1, lengths.length);
    return { header: column.header, fixed: column.fixed, typical, frequent, token: quantile(column.tokens.sort((left, right) => left - right), .5), sampledRows: sampleRows.length, totalRows: map.height };
  });
  profiles.set(table, result);
  tableLayoutStats.profileBuilds++;
  return result;
}

export function tableColumnWidths(table, availableWidth = 720, fontSize = 14) {
  const safeWidth = Number.isFinite(availableWidth) ? Math.round(availableWidth) : 720;
  const safeFont = Number.isFinite(fontSize) ? Math.round(fontSize * 10) / 10 : 14;
  if (table && typeof table === 'object') {
    const cacheKey = `${safeWidth}:${safeFont}`;
    let perTable = widthDistributions.get(table);
    if (perTable?.has(cacheKey)) {
      tableLayoutStats.widthCacheHits++;
      return perTable.get(cacheKey);
    }
    const columns = profile(table);
    if (!columns.length) return [];
    tableLayoutStats.widthComputeCount++;
    const minimums = columns.map(column => column.fixed || Math.max(58, 24 + Math.max(Math.min(column.header, 8), Math.min(column.token, 5), Math.min(12, Math.sqrt(column.typical) * (1 + .45 * column.frequent))) * safeFont));
    const preferred = columns.map((column, index) => column.fixed || Math.max(minimums[index], 24 + Math.min(34, Math.max(Math.min(column.header, 12), column.token, Math.sqrt(column.typical) * (2.6 + 1.1 * column.frequent))) * safeFont));
    const minimumTotal = minimums.reduce((sum, width) => sum + width, 0);
    const target = Math.max(minimumTotal, safeWidth);
    let remaining = target - minimumTotal;
    const widths = minimums.slice();
    const demands = preferred.map((width, index) => columns[index].fixed ? 0 : width - minimums[index]);
    const demandTotal = demands.reduce((sum, width) => sum + width, 0);
    if (demandTotal > 0) {
      const allotted = Math.min(remaining, demandTotal);
      for (let index = 0; index < widths.length; index++) widths[index] += allotted * demands[index] / demandTotal;
      remaining -= allotted;
    }
    const flexible = columns.map((column, index) => column.fixed ? 0 : preferred[index]);
    const flexibleTotal = flexible.reduce((sum, width) => sum + width, 0);
    if (remaining > 0 && flexibleTotal > 0) for (let index = 0; index < widths.length; index++) widths[index] += remaining * flexible[index] / flexibleTotal;
    const rounded = widths.map(width => Math.round(width));
    if (!perTable) {
      perTable = new Map();
      widthDistributions.set(table, perTable);
    } else if (perTable.size >= 8) {
      perTable.delete(perTable.keys().next().value);
    }
    perTable.set(cacheKey, rounded);
    return rounded;
  }
  return [];
}