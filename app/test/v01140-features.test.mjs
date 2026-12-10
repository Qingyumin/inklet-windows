import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseDocument,
  normalizeCodeBlockIndentation,
  canFormatStructuredCodeLanguage,
  formatStructuredCodeSnippet,
  shiftMarkdownSectionHeadings,
} from '../src/markdown.js';
import { tableColumnWidths, tableLayoutStats } from '../src/table-layout.js';

test('v0.11.40 P0: tableColumnWidths memoizes column width distributions by (table, availableWidth, fontSize) via WeakMap', () => {
  const md = [
    '| 模块 | 负责人 | Q1 指标 | 交付状态 |',
    '| :--- | :--- | ---: | :--- |',
    '| 表格合帧引擎 | 研发一组 | 1280 | 已完成 |',
    '| 代码美化工具 | 研发二组 | 960 | 验证中 |',
  ].join('\n');
  const parsed = parseDocument(md);
  const tableNode = parsed.doc.firstChild;
  assert.equal(tableNode.type.name, 'table');

  const baseComputes = tableLayoutStats.widthComputeCount;
  const baseHits = tableLayoutStats.widthCacheHits;

  const first = tableColumnWidths(tableNode, 720, 14);
  assert.equal(first.length, 4);
  assert.equal(tableLayoutStats.widthComputeCount, baseComputes + 1);

  const second = tableColumnWidths(tableNode, 720, 14);
  assert.strictEqual(second, first, 'Identical (tableNode, width, fontSize) returns memoized array instance');
  assert.equal(tableLayoutStats.widthCacheHits, baseHits + 1);
  assert.equal(tableLayoutStats.widthComputeCount, baseComputes + 1);

  const wider = tableColumnWidths(tableNode, 960, 14);
  assert.equal(wider.length, 4);
  assert.equal(tableLayoutStats.widthComputeCount, baseComputes + 2);
});

test('v0.11.40 P1-2: normalizeCodeBlockIndentation strips common leading margin, expands tabs, and trims trailing spaces', () => {
  const rawIndented = [
    '    function calc(items) {   ',
    '\t  const total = items.length;\t',
    '      return total;',
    '    }',
  ].join('\n');
  const normalized = normalizeCodeBlockIndentation(rawIndented, 2);
  assert.equal(normalized, [
    'function calc(items) {',
    'const total = items.length;',
    '  return total;',
    '}',
  ].join('\n'));

  const alreadyClean = 'const a = 1;\nconst b = 2;';
  assert.equal(normalizeCodeBlockIndentation(alreadyClean, 2), alreadyClean);
});

test('v0.11.40 P1-2: formatStructuredCodeSnippet pretty-prints JSON and YAML with 2-space indent and rejects malformed input cleanly', () => {
  assert.equal(canFormatStructuredCodeLanguage('json'), true);
  assert.equal(canFormatStructuredCodeLanguage('yaml'), true);
  assert.equal(canFormatStructuredCodeLanguage('yml'), true);
  assert.equal(canFormatStructuredCodeLanguage('python'), false);

  const compactJson = '{"name":"inklet","version":"0.11.40","features":["table","code"]}';
  const prettyJson = formatStructuredCodeSnippet(compactJson, 'json');
  assert.equal(prettyJson, JSON.stringify(JSON.parse(compactJson), null, 2));
  assert.equal(formatStructuredCodeSnippet('{broken: json', 'json'), null);

  const messyYaml = 'app:   inklet\nfeatures:\n  -   table\n  -   code\n';
  const cleanYaml = formatStructuredCodeSnippet(messyYaml, 'yaml');
  assert.ok(cleanYaml && cleanYaml.includes('app: inklet') && cleanYaml.includes('- table'));
});

test('v0.11.40 P1-3: shiftMarkdownSectionHeadings cascades promote/demote across nested subheadings while ignoring fenced code comments and clamping H1..H6', () => {
  const doc = [
    '# 文档总纲',
    '',
    '## 核心设计',
    '正文说明',
    '```bash',
    '# 注释行不应被当作标题升降级',
    'echo ok',
    '```',
    '### 子模块 A',
    '#### 细则 A1',
    '## 后续同级章节',
  ].join('\n');

  const targetCursor = doc.indexOf('## 核心设计') + 3;
  const demoted = shiftMarkdownSectionHeadings(doc, targetCursor, 1);
  assert.ok(demoted);
  assert.equal(demoted.shiftedCount, 3);
  assert.equal(demoted.rootNextLevel, 3);
  assert.match(demoted.source, /^# 文档总纲/m);
  assert.match(demoted.source, /^### 核心设计/m);
  assert.match(demoted.source, /^#### 子模块 A/m);
  assert.match(demoted.source, /^##### 细则 A1/m);
  assert.match(demoted.source, /^# 注释行不应被当作标题升降级/m);
  assert.match(demoted.source, /^## 后续同级章节/m);

  const promotedBack = shiftMarkdownSectionHeadings(demoted.source, demoted.source.indexOf('### 核心设计') + 2, -1);
  assert.ok(promotedBack);
  assert.equal(promotedBack.source, doc);

  // H1 cannot promote above H1
  assert.equal(shiftMarkdownSectionHeadings(doc, 0, -1), null);
});

test('v0.11.40 source invariants: TableViewport coalesced rAF mount & viewSort reuse, duplicate check & fill blanks, code format/normalize, section shift, lazy chunks & 0.11.40 summary length', async () => {
  const viewportSrc = await readFile(new URL('../src/table-viewport.js', import.meta.url), 'utf8');
  assert.match(viewportSrc, /scheduleInitialMount\s*\(/, 'TableViewport batches initial table mounts via rAF');
  assert.match(viewportSrc, /viewSortReuseHits/, 'TableViewport tracks in-place view-sort DOM reuse hits');
  assert.match(viewportSrc, /applyDuplicateColumnOverlay\s*\(/, 'TableViewport implements duplicate column overlay');
  assert.match(viewportSrc, /__inkletTableViewportStats/, 'TableViewport exposes perf diagnostics');

  const richSrc = await readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8');
  assert.match(richSrc, /toggleActiveColumnDuplicateCheck\s*\(/, 'RichEditor implements toggleActiveColumnDuplicateCheck');
  assert.match(richSrc, /fillActiveTableBlankCells\s*\(/, 'RichEditor implements fillActiveTableBlankCells');
  assert.match(richSrc, /formatActiveCodeBlock\s*\(/, 'RichEditor implements formatActiveCodeBlock');
  assert.match(richSrc, /normalizeActiveCodeBlockIndent\s*\(/, 'RichEditor implements normalizeActiveCodeBlockIndent');
  assert.match(richSrc, /shiftActiveSectionHeadingLevels\s*\(/, 'RichEditor implements shiftActiveSectionHeadingLevels');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/source-editor\.js['"]/, 'RichEditor keeps source-editor lazy');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/export-document\.js['"]/, 'RichEditor keeps export-document lazy');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/smart-paste\.js['"]/, 'RichEditor keeps smart-paste lazy');

  const inkletSrc = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  assert.match(inkletSrc, /table-highlight-duplicates/, 'inklet.js wires table-highlight-duplicates');
  assert.match(inkletSrc, /table-fill-blanks/, 'inklet.js wires table-fill-blanks');
  assert.match(inkletSrc, /code-format/, 'inklet.js wires code-format');
  assert.match(inkletSrc, /code-normalize-indent/, 'inklet.js wires code-normalize-indent');
  assert.match(inkletSrc, /heading-promote-section/, 'inklet.js wires heading-promote-section');
  assert.match(inkletSrc, /heading-demote-section/, 'inklet.js wires heading-demote-section');

  const match = inkletSrc.match(/\['0\.11\.40',\s*'([^']+)',\s*'([^']+)'\]/);
  assert.ok(match, 'inklet.js contains 0.11.40 releaseNotes entry');
  const summary = match[1];
  assert.ok(summary.length >= 16 && summary.length <= 26, `0.11.40 summary length must be 16..26, got ${summary.length}: "${summary}"`);
});
