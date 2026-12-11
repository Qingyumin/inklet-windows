import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DocumentSession,
  paintHighlights,
  mergeAdjacentHighlights,
  setHighlightNote,
  batchRecolorHighlights,
  nudgeHighlightBoundary,
  serializeHighlights,
  restoreHighlights,
} from '../../core/document.mjs';
import {
  parseDocument,
  outlineOf,
  formatHighlightsAsMarkdown,
  extractSourceHighlightSubranges,
} from '../src/markdown.js';

test('v0.11.52 P0: highlight notes bind, persist across serialize/restore, support batchRecolor and Markdown note excerpt output', () => {
  const source = [
    '# 第一章 系统总览',
    '',
    '这是第一段核心结论文字，还有第二处重点说明。',
    '',
    '## 1.1 详细设计',
    '',
    '子章节的重要技术指标与约束条件。',
  ].join('\n');

  const session = new DocumentSession(source);
  const idx1 = source.indexOf('第一段核心结论');
  const idx2 = source.indexOf('重要技术指标');
  assert.ok(session.paint(idx1, idx1 + 7, 'yellow', 0.3, '核心结论需在评审会确认'));
  assert.ok(session.paint(idx2, idx2 + 6, 'green', 0.3));

  assert.equal(session.highlights.length, 2);
  assert.equal(session.highlights[0].note, '核心结论需在评审会确认');
  assert.equal(session.highlights[1].note, undefined);

  // Update note on second highlight and verify undo/redo
  assert.ok(session.setNote(idx2, idx2 + 6, '指标上限 50ms'));
  assert.equal(session.highlights[1].note, '指标上限 50ms');
  assert.ok(session.undo());
  assert.equal(session.highlights[1].note, undefined);
  assert.ok(session.redo());
  assert.equal(session.highlights[1].note, '指标上限 50ms');

  // Serialize and restore
  const serialized = serializeHighlights(source, session.highlights);
  assert.equal(serialized[0].note, '核心结论需在评审会确认');
  assert.equal(serialized[1].note, '指标上限 50ms');
  const restored = restoreHighlights(source, serialized, true);
  assert.equal(restored.highlights.length, 2);
  assert.equal(restored.highlights[0].note, '核心结论需在评审会确认');
  assert.equal(restored.highlights[1].note, '指标上限 50ms');

  // Filtered batchRecolor only changes yellow -> pink
  assert.ok(session.batchRecolor('pink', 'yellow', 0.35));
  assert.equal(session.highlights[0].color, 'pink');
  assert.equal(session.highlights[0].note, '核心结论需在评审会确认');
  assert.equal(session.highlights[1].color, 'green');

  // Markdown excerpt output includes note blockquote
  const parsed = parseDocument(source);
  const md = formatHighlightsAsMarkdown({
    source,
    highlights: session.highlights,
    title: '架构规范',
    headings: outlineOf(parsed),
  });
  assert.match(md, /> 第一段核心结论/);
  assert.match(md, /> \*\*批注\*\*：核心结论需在评审会确认/);
  assert.match(md, /> \*\*批注\*\*：指标上限 50ms/);
});

test('v0.11.53 P0: multi-block highlight range slicing, lossless adjacent same-color merging, and boundary nudge', () => {
  const source = [
    '# 跨块高亮测试',
    '',
    '- 列表第一项内容',
    '- 列表第二项内容',
    '',
    '> 引用块第一段',
    '>',
    '> 引用块第二段',
  ].join('\n');

  const parsed = parseDocument(source);
  const listStart = source.indexOf('列表第一项');
  const quoteEnd = source.indexOf('引用块第二段') + '引用块第二段'.length;

  const subranges = extractSourceHighlightSubranges(parsed, listStart, quoteEnd);
  assert.equal(subranges.length, 4);
  assert.equal(source.slice(subranges[0].from, subranges[0].to), '列表第一项内容');
  assert.equal(source.slice(subranges[1].from, subranges[1].to), '列表第二项内容');
  assert.equal(source.slice(subranges[2].from, subranges[2].to), '引用块第一段');
  assert.equal(source.slice(subranges[3].from, subranges[3].to), '引用块第二段');

  const session = new DocumentSession(source);
  assert.ok(session.paintRanges(subranges, 'blue', 0.3));
  assert.equal(session.highlights.length, 4);

  // Adjacent same-color highlights merge losslessly and preserve notes
  const para = '这是一段连续测试文字用于验证相邻同色合并与边界微调。';
  const s2 = new DocumentSession(para);
  s2.paint(0, 4, 'yellow', 0.3, '前段批注');
  s2.paint(4, 10, 'yellow', 0.3, '后段批注');
  assert.equal(s2.highlights.length, 1);
  assert.equal(s2.highlights[0].from, 0);
  assert.equal(s2.highlights[0].to, 10);
  assert.equal(s2.highlights[0].note, '前段批注；后段批注');

  // Nudge start and end boundaries
  assert.ok(s2.nudgeBoundary(0, 10, 'end', 2));
  assert.equal(s2.highlights[0].from, 0);
  assert.equal(s2.highlights[0].to, 12);
  assert.equal(s2.highlights[0].note, '前段批注；后段批注');
  assert.ok(s2.nudgeBoundary(0, 12, 'start', 1));
  assert.equal(s2.highlights[0].from, 1);
  assert.equal(s2.highlights[0].to, 12);
});

test('v0.11.54 Source bundle & contract audit: release notes 0.11.52..0.11.54 (16..26 chars), AutoUpdater 0.11.54, export summary table & linked hover', async () => {
  const [inkletJs, exportDocJs, autoUpdaterCs] = await Promise.all([
    readFile(new URL('../src/inklet.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/export-document.js', import.meta.url), 'utf8'),
    readFile(new URL('../../native/AutoUpdater.cs', import.meta.url), 'utf8'),
  ]);

  for (const ver of ['0.11.52', '0.11.53', '0.11.54']) {
    const rx = new RegExp(`\\['${ver.replace(/\./g, '\\.')}',\\s*'([^']+)',\\s*'2026-12-11'\\]`);
    const m = rx.exec(inkletJs);
    assert.ok(m, `${ver} release note present`);
    assert.ok(m[1].length >= 16 && m[1].length <= 26, `${ver} summary "${m[1]}" length ${m[1].length} within 16..26`);
  }

  assert.match(exportDocJs, /appendHighlightSummaryToExportBody/);
  assert.match(exportDocJs, /export-highlight-summary-table/);
  assert.match(exportDocJs, /高亮与批注汇总索引/);
  assert.match(inkletJs, /reading-highlight-linked-hover/);
  assert.match(inkletJs, /export-include-highlight-summary/);
  assert.match(autoUpdaterCs, /CurrentAppVersion = "0\.11\.\d+"/);
});
