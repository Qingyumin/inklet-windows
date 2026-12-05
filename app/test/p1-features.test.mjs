import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDocument,
  serializer,
  detailedDocumentStatistics,
  extractTableMatrix,
  serializeTableMatrixAsTsv,
  serializeTableMatrixAsCsv,
  serializeTableNodeAsMarkdown,
} from '../src/markdown.js';
import { fuzzyMatchScore, rankCommandPaletteItems } from '../src/command-palette.js';
import { commandFromEvent } from '../../core/shortcuts.mjs';

test('P1-2: GFM table column alignments (:---, :---:, ---:) round-trip losslessly and export TSV/CSV', () => {
  const md = [
    '| 模块 | 状态 | 耗时(ms) | 备注 |',
    '| :--- | :---: | ---: | --- |',
    '| 解析器 | 通过 | 12 | 含 "引号,逗号" |',
    '| 渲染器 | 稳定 | 8 | 正常 |',
  ].join('\n');

  const { doc } = parseDocument(md);
  const tableNode = doc.firstChild;
  assert.equal(tableNode.type.name, 'table');

  const headerRow = tableNode.child(0);
  assert.equal(headerRow.child(0).attrs.textAlign, 'left');
  assert.equal(headerRow.child(1).attrs.textAlign, 'center');
  assert.equal(headerRow.child(2).attrs.textAlign, 'right');
  assert.equal(headerRow.child(3).attrs.textAlign, null);

  const roundTrip = serializer.serialize(doc);
  assert.match(roundTrip, /\|\s*:---\s*\|\s*:---:\s*\|\s*---:\s*\|\s*---\s*\|/);

  const matrix = extractTableMatrix(tableNode);
  assert.equal(matrix.length, 3);
  assert.deepEqual(matrix[0], ['模块', '状态', '耗时(ms)', '备注']);
  assert.equal(matrix[1][3], '含 "引号,逗号"');

  const tsv = serializeTableMatrixAsTsv(matrix);
  assert.equal(tsv.split('\n')[0], '模块\t状态\t耗时(ms)\t备注');
  assert.match(tsv, /解析器\t通过\t12\t含 "引号,逗号"/);

  const csv = serializeTableMatrixAsCsv(matrix);
  assert.match(csv, /"含 ""引号,逗号"""/);

  const tableMd = serializeTableNodeAsMarkdown(tableNode);
  assert.match(tableMd, /:---:/);
  assert.match(tableMd, /---:/);
});

test('P1-3: detailedDocumentStatistics computes Han, English words, reading/speaking minutes, and selection slice', () => {
  const source = [
    '# 第一章 架构概览',
    '',
    'Inklet 墨点支持 GFM Table 与 Smart Paste 智能粘贴，响应延迟小于 15 ms。',
    '',
    '| 指标 | 数值 |',
    '| --- | --- |',
    '| FPS | 60 |',
    '',
    '```js',
    'const ok = true;',
    '```',
  ].join('\n');

  const { doc } = parseDocument(source);
  const fullStats = detailedDocumentStatistics(source, doc, { from: 0, to: 0 });
  assert.equal(fullStats.headings, 1);
  assert.equal(fullStats.tables, 1);
  assert.equal(fullStats.codeBlocks, 1);
  assert.ok(fullStats.han >= 18);
  assert.ok(fullStats.englishWords >= 6);
  assert.equal(fullStats.readingMinutes, 1);
  assert.equal(fullStats.speakingMinutes, 1);
  assert.equal(fullStats.selection, null);

  const selStart = source.indexOf('Inklet 墨点');
  const selEnd = selStart + 'Inklet 墨点'.length;
  const withSelection = detailedDocumentStatistics(source, doc, { from: selStart, to: selEnd });
  assert.ok(withSelection.selection);
  assert.equal(withSelection.selection.han, 2);
  assert.equal(withSelection.selection.englishWords, 1);
  assert.equal(withSelection.selection.charsWithoutSpaces, 8);
  assert.equal(withSelection.selection.charsWithSpaces, 9);
});

test('P1-3: Command Palette fuzzy ranking, recent-command priority, and # heading jump mode', () => {
  assert.equal(commandFromEvent({ key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true }), 'command-palette');
  assert.equal(commandFromEvent({ key: 'k', code: 'KeyK', ctrlKey: true }), 'command-palette');
  assert.equal(commandFromEvent({ key: 'p', code: 'KeyP', ctrlKey: true }), 'print');

  const catalog = [
    { id: 'cmd:open', category: '文件与目录', label: '打开本地文件…', keywords: 'open file' },
    { id: 'cmd:open-folder', category: '文件与目录', label: '打开本地文件夹目录…', keywords: 'open folder directory 目录树' },
    { id: 'cmd:share-card', category: '导出与分享', label: '生成高清分享长图卡片…', keywords: 'share card png 海报' },
    { id: 'heading:0:0', category: '大纲跳转', label: 'H1 · 核心特性设计', keywords: '# heading 核心特性设计', isHeading: true },
    { id: 'heading:1:42', category: '大纲跳转', label: 'H2 · 性能基准测试', keywords: '# heading 性能基准测试', isHeading: true },
  ];

  // Empty query prioritizes recent non-heading commands and hides raw headings until searched
  const emptyRanked = rankCommandPaletteItems(catalog, '', ['cmd:share-card']);
  assert.equal(emptyRanked[0].id, 'cmd:share-card');
  assert.equal(emptyRanked.some(item => item.isHeading), false);

  // '#' prefix switches to outline heading jump mode
  const allHeadings = rankCommandPaletteItems(catalog, '#');
  assert.equal(allHeadings.length, 2);
  assert.ok(allHeadings.every(item => item.isHeading));

  const filteredHeading = rankCommandPaletteItems(catalog, '# 基准');
  assert.equal(filteredHeading.length, 1);
  assert.equal(filteredHeading[0].id, 'heading:1:42');

  // Fuzzy keyword search matches folder command
  const folderHits = rankCommandPaletteItems(catalog, 'folder 目录');
  assert.equal(folderHits[0].id, 'cmd:open-folder');
  assert.ok(fuzzyMatchScore('shcard', 'share card png') > 0);
});
