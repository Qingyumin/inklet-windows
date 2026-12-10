import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseDocument,
  inspectCalloutNode,
  offsetCalloutDescriptor,
  inspectBlockquoteSubtree,
  calloutPerfStats,
  transformTableCellCase,
  nextTableColumnCaseMode,
} from '../src/markdown.js';
import {
  parseCodeFenceMeta,
  serializeHighlightedLineSpec,
  replaceCodeFenceHighlightedLines,
  toggleCodeFenceHighlightedLine,
} from '../src/code-highlighting.js';

test('v0.11.45 P0: inspectBlockquoteSubtree caches callout descriptors, nested callouts, tables, task lists, and code_blocks via WeakMap', () => {
  calloutPerfStats.quoteScanCount = 0;
  calloutPerfStats.quoteCacheHits = 0;

  const md = [
    '# 提示块与引用块按块缓存基准',
    '',
    '> [!IMPORTANT] 核心发布门禁',
    '> 请确认构建产物与校验值一致。',
    '>',
    '> | 指标 | 阈值 |',
    '> | --- | --- |',
    '> | 冷启动 | < 2000ms |',
    '>',
    '> - [x] 编译原生壳',
    '> - [ ] 运行全量回归',
    '>',
    '> ```bash',
    '> ./build.ps1 -Version 0.11.45',
    '> ```',
    '',
    '中间正文段落',
    '',
    '> [!TIP]- 默认折叠提示',
    '> 展开后可查看补充说明。',
  ].join('\n');

  const parsed1 = parseDocument(md);
  const firstQuote = parsed1.doc.child(1);
  const secondQuote = parsed1.doc.child(3);
  assert.equal(firstQuote.type.name, 'blockquote');
  assert.equal(secondQuote.type.name, 'blockquote');

  const sub1 = inspectBlockquoteSubtree(firstQuote);
  const sub2 = inspectBlockquoteSubtree(secondQuote);

  assert.equal(calloutPerfStats.quoteScanCount, 2);
  assert.equal(calloutPerfStats.quoteCacheHits, 0);

  assert.equal(sub1.callouts.length, 1);
  assert.equal(sub1.callouts[0].base.type, 'important');
  assert.equal(sub1.callouts[0].base.title, '核心发布门禁');
  assert.equal(sub1.tables.length, 1);
  assert.equal(sub1.lists.length, 1);
  assert.equal(sub1.codeBlocks.length, 1);
  assert.match(sub1.codeBlocks[0].node.textContent, /0\.11\.45/);

  assert.equal(sub2.callouts.length, 1);
  assert.equal(sub2.callouts[0].base.type, 'tip');
  assert.equal(sub2.callouts[0].base.defaultCollapsed, true);

  // Verify offsetCalloutDescriptor matches direct inspectCalloutNode at shifted positions
  let q1Pos = 0;
  parsed1.doc.forEach((child, offset) => {
    if (child === firstQuote) q1Pos = offset;
  });
  const shifted = offsetCalloutDescriptor(sub1.callouts[0].base, q1Pos);
  const direct = inspectCalloutNode(firstQuote, q1Pos);
  assert.deepEqual(shifted, direct);

  // Prepend a new heading and edit only the middle paragraph: both blockquotes keep Node identity and hit WeakMap in O(1)
  const prepended = parseDocument('## 新增前言导读').doc.child(0);
  const editedPara = parseDocument('中间正文段落已编辑，上下两个提示块节点完全不变。').doc.child(0);
  const nextDoc = parsed1.doc.type.create(null, [
    prepended,
    parsed1.doc.child(0),
    firstQuote,
    editedPara,
    secondQuote,
  ]);

  const scansBefore = calloutPerfStats.quoteScanCount;
  const hitsBefore = calloutPerfStats.quoteCacheHits;

  const hit1 = inspectBlockquoteSubtree(nextDoc.child(2));
  const hit2 = inspectBlockquoteSubtree(nextDoc.child(4));
  assert.equal(hit1, sub1);
  assert.equal(hit2, sub2);
  assert.equal(calloutPerfStats.quoteScanCount - scansBefore, 0, 'Zero rescans on unchanged blockquote nodes');
  assert.equal(calloutPerfStats.quoteCacheHits - hitsBefore, 2, 'Both blockquote nodes hit WeakMap cache');
});

test('v0.11.45 P1-1: transformTableCellCase and nextTableColumnCaseMode handle UPPER/lower/Title/trim while skipping blanks & placeholders', () => {
  assert.equal(transformTableCellCase('', 'upper'), null);
  assert.equal(transformTableCellCase('   ', 'upper'), null);
  assert.equal(transformTableCellCase('—', 'upper'), null);
  assert.equal(transformTableCellCase('--', 'lower'), null);
  assert.equal(transformTableCellCase('-', 'title'), null);

  assert.equal(transformTableCellCase('  inklet_core  v2 ', 'upper'), 'INKLET_CORE V2');
  assert.equal(transformTableCellCase('INKLET_CORE V2', 'lower'), 'inklet_core v2');
  assert.equal(transformTableCellCase('inklet desktop studio', 'title'), 'Inklet Desktop Studio');
  assert.equal(transformTableCellCase('  中文   English   混排  ', 'trim'), '中文 English 混排');

  // Cycling order: mixed -> upper -> lower -> title -> upper
  assert.equal(nextTableColumnCaseMode(['alpha_Key', 'beta_Key']), 'upper');
  assert.equal(nextTableColumnCaseMode(['ALPHA_KEY', 'BETA_KEY']), 'lower');
  assert.equal(nextTableColumnCaseMode(['alpha key', 'beta key']), 'title');
  assert.equal(nextTableColumnCaseMode(['Alpha Key', 'Beta Key']), 'upper');
});

test('v0.11.45 P1-2: serializeHighlightedLineSpec, replaceCodeFenceHighlightedLines & toggleCodeFenceHighlightedLine merge contiguous ranges cleanly', () => {
  assert.equal(serializeHighlightedLineSpec([]), '');
  assert.equal(serializeHighlightedLineSpec([3, 1, 5, 4, 3]), '1,3-5');
  assert.equal(serializeHighlightedLineSpec([2, 3, 4, 7, 9, 10]), '2-4,7,9-10');

  assert.equal(
    replaceCodeFenceHighlightedLines('ts title="app.ts" linenos', [1, 3, 4, 5]),
    'ts title="app.ts" linenos {1,3-5}'
  );
  assert.equal(
    replaceCodeFenceHighlightedLines('ts {1,3-5} title="app.ts" linenos', [2, 4]),
    'ts title="app.ts" linenos {2,4}'
  );
  assert.equal(
    replaceCodeFenceHighlightedLines('ts {1,3-5} title="app.ts"', []),
    'ts title="app.ts"'
  );

  // Single click toggle + Shift+Click range toggle
  const step1 = toggleCodeFenceHighlightedLine('js linenos', 2);
  assert.equal(step1, 'js linenos {2}');

  const step2 = toggleCodeFenceHighlightedLine(step1, 5, 2);
  assert.equal(step2, 'js linenos {2-5}');
  const meta = parseCodeFenceMeta(step2);
  assert.deepEqual([...meta.highlightedLines].sort((a, b) => a - b), [2, 3, 4, 5]);

  const step3 = toggleCodeFenceHighlightedLine(step2, 3);
  assert.equal(step3, 'js linenos {2,4-5}');
});

test('v0.11.45 Source bundle & contract audit: lazy-load boundary, 0.11.45 release note, blockquote cache, table case, code gutter highlight & task pending filter wiring', async () => {
  const [inkletJs, richEditorJs, autoUpdaterCs] = await Promise.all([
    readFile(new URL('../src/inklet.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8'),
    readFile(new URL('../../native/AutoUpdater.cs', import.meta.url), 'utf8'),
  ]);

  assert.match(inkletJs, /import\('\.\/smart-paste\.js'\)/);
  assert.match(inkletJs, /import\('\.\/export-document\.js'\)/);
  assert.match(inkletJs, /import\('\.\/speech-reader\.js'\)/);
  assert.doesNotMatch(inkletJs, /^import\s+.*from\s+['"]\.\/source-editor\.js['"]/m);

  const topMatch = /\['0\.11\.45',\s*'([^']+)',\s*'2026-12-10'\]/.exec(inkletJs);
  assert.ok(topMatch, '0.11.45 release note present');
  assert.ok(topMatch[1].length >= 16 && topMatch[1].length <= 26, `Summary length ${topMatch[1].length} within 16..26`);

  assert.match(inkletJs, /table-case-column/);
  assert.match(inkletJs, /cmd:table-case-upper/);
  assert.match(inkletJs, /cmd:code-clear-highlights/);
  assert.match(inkletJs, /cmd:task-filter-pending/);
  assert.match(richEditorJs, /inspectBlockquoteSubtree/);
  assert.match(richEditorJs, /applyActiveTableColumnCaseTransform/);
  assert.match(richEditorJs, /toggleCodeFenceHighlightedLine/);
  assert.match(richEditorJs, /toggleTaskListPendingFilter/);
  assert.match(autoUpdaterCs, /CurrentAppVersion = "0\.11\.\d+"/);
});
