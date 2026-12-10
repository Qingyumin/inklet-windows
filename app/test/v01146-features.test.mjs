import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseDocument,
  serializeTableNodeAsMarkdown,
  inspectTableStructure,
  tablePerfStats,
  deduplicateTableColumnRows,
  inspectCalloutNode,
  nextCalloutFoldModifier,
  formatCalloutHeaderSyntax,
} from '../src/markdown.js';
import {
  chooseSafeBacktickFence,
  formatCodeBlockAsCollapsible,
  formatCodeBlockAsBlockquote,
} from '../src/code-highlighting.js';

test('v0.11.46 P0: inspectTableStructure caches table structure, relative header/body cell offsets, and duplicate cell descriptors via WeakMap', () => {
  tablePerfStats.tableScanCount = 0;
  tablePerfStats.tableCacheHits = 0;

  const md = [
    '# 多表格按块缓存基准',
    '',
    '| 服务名 | 端口 | 状态 |',
    '| --- | --- | --- |',
    '| Auth-API | 8080 | 运行中 |',
    '| — | — | — |',
    '| auth-api | 8081 | 备用 |',
    '| Order-Svc | 9090 | 运行中 |',
    '',
    '中间正文段落',
    '',
    '> [!NOTE] 引用块内嵌表格',
    '>',
    '> | 指标 | 数值 |',
    '> | --- | --- |',
    '> | 延迟 | 12ms |',
    '> | 延迟 | 15ms |',
  ].join('\n');

  const parsed1 = parseDocument(md);
  const topTable = parsed1.doc.child(1);
  const quoteBlock = parsed1.doc.child(3);
  const nestedTable = quoteBlock.child(1);
  assert.equal(topTable.type.name, 'table');
  assert.equal(nestedTable.type.name, 'table');

  const struct1 = inspectTableStructure(topTable);
  const struct2 = inspectTableStructure(nestedTable);

  assert.equal(tablePerfStats.tableScanCount, 2);
  assert.equal(tablePerfStats.tableCacheHits, 0);

  assert.equal(struct1.rowCount, 5);
  assert.equal(struct1.colCount, 3);
  assert.equal(struct1.hasMergedCells, false);
  // Column 0 ("Auth-API" and "auth-api" normalize to same key, "—" is ignored)
  assert.equal(struct1.columns[0].duplicateCount, 2);
  assert.equal(struct1.columns[0].duplicateGroupCount, 1);
  assert.equal(struct1.columns[0].duplicateCells.length, 2);
  assert.deepEqual(struct1.columns[0].duplicateCells.map(c => c.rowIndex), [1, 3]);
  // Column 2 ("运行中" appears twice)
  assert.equal(struct1.columns[2].duplicateCount, 2);
  assert.equal(struct1.columns[2].duplicateCells.length, 2);

  assert.equal(struct2.rowCount, 3);
  assert.equal(struct2.colCount, 2);
  assert.equal(struct2.columns[0].duplicateCount, 2);

  // Edit only the middle paragraph: both table nodes keep identity and hit WeakMap in O(1)
  const editedPara = parseDocument('中间正文段落已更新，上下两个表格节点保持不变。').doc.child(0);
  const nextDoc = parsed1.doc.type.create(null, [
    parsed1.doc.child(0),
    topTable,
    editedPara,
    quoteBlock,
  ]);

  const scansBefore = tablePerfStats.tableScanCount;
  const hitsBefore = tablePerfStats.tableCacheHits;

  const hitTop = inspectTableStructure(nextDoc.child(1));
  const hitNested = inspectTableStructure(nextDoc.child(3).child(1));
  assert.equal(hitTop, struct1);
  assert.equal(hitNested, struct2);
  assert.equal(tablePerfStats.tableScanCount - scansBefore, 0, 'Zero rescans on unchanged table nodes');
  assert.equal(tablePerfStats.tableCacheHits - hitsBefore, 2, 'Both table nodes hit WeakMap cache');
});

test('v0.11.46 P1-1: deduplicateTableColumnRows keeps first occurrence of unique values, preserves non-empty blank-key rows, removes all-empty rows, and keeps >=1 body row', () => {
  const md = [
    '| 模块编码 | 负责人 | 备注 |',
    '| --- | --- | --- |',
    '| Core_Engine | 张三 | 首发保留 |',
    '|   |   |   |',
    '| core_engine | 李四 | 重复项移除 |',
    '| — | 王五 | 占位符键但非全空行保留 |',
    '| Table_Tools | 赵六 | 唯一项保留 |',
    '| TABLE_TOOLS | 孙七 | 重复项移除 |',
  ].join('\n');

  const parsed = parseDocument(md);
  const tableNode = parsed.doc.child(0);
  const deduped = deduplicateTableColumnRows(tableNode, 0);
  assert.ok(deduped, 'Deduplication should return result when duplicates/empty rows exist');
  assert.equal(deduped.removedDuplicateCount, 2);
  assert.equal(deduped.removedEmptyRowCount, 1);
  assert.equal(deduped.totalRemovedCount, 3);
  assert.equal(deduped.keptBodyRowCount, 3);
  assert.equal(deduped.uniqueValueCount, 2);

  const serialized = serializeTableNodeAsMarkdown(deduped.tableNode);
  assert.match(serialized, /\| Core_Engine \| 张三 \| 首发保留 \|/);
  assert.match(serialized, /\| — \| 王五 \| 占位符键但非全空行保留 \|/);
  assert.match(serialized, /\| Table_Tools \| 赵六 \| 唯一项保留 \|/);
  assert.doesNotMatch(serialized, /重复项移除/);

  // Re-running on already deduplicated table returns null
  assert.equal(deduplicateTableColumnRows(deduped.tableNode, 0), null);
});

test('v0.11.46 P1-2 & P1-3: callout fold/title syntax helpers and code block <details> / blockquote formatters', () => {
  assert.equal(nextCalloutFoldModifier(''), '+');
  assert.equal(nextCalloutFoldModifier('+'), '-');
  assert.equal(nextCalloutFoldModifier('-'), '');
  assert.equal(formatCalloutHeaderSyntax('note', '+', '发布前必读'), '[!NOTE]+ 发布前必读');
  assert.equal(formatCalloutHeaderSyntax('warning', '-', ''), '[!WARNING]-');

  const calloutDoc = parseDocument('> [!TIP]+ 自定义技巧标题\n> 第二行正文内容').doc;
  const info = inspectCalloutNode(calloutDoc.child(0), 0);
  assert.equal(info.type, 'tip');
  assert.equal(info.foldSign, '+');
  assert.equal(info.customTitle, true);
  assert.equal(info.title, '自定义技巧标题');
  assert.ok(info.titleFrom < info.titleTo);

  // Code block as <details> collapsible & blockquote
  assert.equal(chooseSafeBacktickFence('const a = 1;'), '```');
  assert.equal(chooseSafeBacktickFence('Here is ```nested``` fence'), '````');

  const detailsSnippet = formatCodeBlockAsCollapsible(
    'const x = 10;\nconst y = 20;',
    'ts title="math.ts" linenos {1}',
  );
  assert.match(detailsSnippet, /^<details>\n<summary>math\.ts \(TS · 2 行\)<\/summary>\n\n```ts\nconst x = 10;\nconst y = 20;\n```\n<\/details>$/);

  const quoteSnippet = formatCodeBlockAsBlockquote(
    'SELECT id, name\nFROM users;',
    'sql',
  );
  assert.equal(
    quoteSnippet,
    ['> ```sql', '> SELECT id, name', '> FROM users;', '> ```'].join('\n'),
  );
});

test('v0.11.46 Source bundle & contract audit: lazy-load boundary, 0.11.46 release note, table structure cache, column dedup, callout fold/rename & code details copy wiring', async () => {
  const [inkletJs, richEditorJs, autoUpdaterCs] = await Promise.all([
    readFile(new URL('../src/inklet.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8'),
    readFile(new URL('../../native/AutoUpdater.cs', import.meta.url), 'utf8'),
  ]);

  assert.match(inkletJs, /import\('\.\/smart-paste\.js'\)/);
  assert.match(inkletJs, /import\('\.\/export-document\.js'\)/);
  assert.match(inkletJs, /import\('\.\/speech-reader\.js'\)/);
  assert.doesNotMatch(inkletJs, /^import\s+.*from\s+['"]\.\/source-editor\.js['"]/m);

  const topMatch = /\['0\.11\.46',\s*'([^']+)',\s*'2026-12-10'\]/.exec(inkletJs);
  assert.ok(topMatch, '0.11.46 release note present');
  assert.ok(topMatch[1].length >= 16 && topMatch[1].length <= 26, `Summary length ${topMatch[1].length} within 16..26`);

  assert.match(inkletJs, /table-dedup-column/);
  assert.match(inkletJs, /cmd:table-dedup-column/);
  assert.match(inkletJs, /cmd:callout-default-fold/);
  assert.match(inkletJs, /cmd:callout-rename-title/);
  assert.match(inkletJs, /cmd:code-copy-details/);
  assert.match(inkletJs, /cmd:code-copy-quote/);
  assert.match(richEditorJs, /inspectTableStructure/);
  assert.match(richEditorJs, /deduplicateActiveTableColumn/);
  assert.match(richEditorJs, /cycleCalloutDefaultFold/);
  assert.match(richEditorJs, /startCalloutTitleInlineRename/);
  assert.match(richEditorJs, /copyAsCollapsible/);
  assert.match(autoUpdaterCs, /CurrentAppVersion = "0\.11\.\d+"/);
});
