import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseDocument,
  transposeTableNode,
  serializeTableNodeAsMarkdown,
  normalizeSmartPasteUrl,
  applySmartUrlToMarkdownSelection,
  canSmartWrapSelectedTextWithUrl,
  unwrapBlockquoteNodeContent,
  schema,
  richChange,
} from '../src/markdown.js';
import { findBlockIndexAtContentY } from '../src/scroll-sync.js';

test('v0.11.39 P0: findBlockIndexAtContentY performs exact O(log N) Float64Array binary search across monotonically non-decreasing block tops', () => {
  const tops = new Float64Array([24, 140, 295, 510, 860, 1240]);
  assert.equal(findBlockIndexAtContentY(tops, 0), 0, 'Above first block clamps to 0');
  assert.equal(findBlockIndexAtContentY(tops, 24), 0, 'Exact top of block 0 returns 0');
  assert.equal(findBlockIndexAtContentY(tops, 139.9), 0, 'Just before block 1 returns 0');
  assert.equal(findBlockIndexAtContentY(tops, 140), 1, 'Exact top of block 1 returns 1');
  assert.equal(findBlockIndexAtContentY(tops, 650), 3, 'Middle of block 3 returns 3');
  assert.equal(findBlockIndexAtContentY(tops, 9999), 5, 'Past last block returns last index');
  assert.equal(findBlockIndexAtContentY(new Float64Array([]), 100), 0, 'Empty array returns 0 safely');
});

test('v0.11.39 P1-1: transposeTableNode transposes R x C rectangular table to C x R while preserving inline marks and round-tripping cleanly', () => {
  const md = [
    '| 指标 | Q1 | Q2 | Q3 |',
    '| :--- | ---: | ---: | ---: |',
    '| **营收** | 120 | 150 | 180 |',
    '| *毛利* | 45 | 60 | 78 |',
  ].join('\n');
  const parsed = parseDocument(md);
  const origTable = parsed.doc.firstChild;
  assert.equal(origTable.type.name, 'table');
  assert.equal(origTable.childCount, 3);
  assert.equal(origTable.child(0).childCount, 4);

  const transposed = transposeTableNode(origTable);
  assert.ok(transposed, 'Rectangular 3x4 table transposes to 4x3');
  assert.equal(transposed.childCount, 4);
  assert.equal(transposed.child(0).childCount, 3);
  assert.equal(transposed.child(0).child(0).type.name, 'table_header');
  assert.equal(transposed.child(0).child(1).textContent, '营收');
  assert.equal(transposed.child(0).child(2).textContent, '毛利');
  assert.equal(transposed.child(1).child(0).type.name, 'table_cell');
  assert.equal(transposed.child(1).child(0).textContent, 'Q1');
  assert.equal(transposed.child(3).child(2).textContent, '78');

  // Double transpose restores original R x C matrix dimensions & inline marks!
  const restored = transposeTableNode(transposed);
  assert.ok(restored);
  assert.equal(restored.childCount, 3);
  assert.equal(restored.child(0).childCount, 4);
  const serializedRestored = serializeTableNodeAsMarkdown(restored);
  assert.match(serializedRestored, /\*\*营收\*\*/);
  assert.match(serializedRestored, /\*毛利\*/);

  // Single-column table (3x1) safely refuses transpose when origCols < 2
  const singleCol = parseDocument('| 单列 |\n| --- |\n| A |\n| B |').doc.firstChild;
  assert.equal(transposeTableNode(singleCol), null);
});

test('v0.11.39 P1-2: normalizeSmartPasteUrl & applySmartUrlToMarkdownSelection wrap plain text and update existing Markdown links cleanly', () => {
  assert.equal(normalizeSmartPasteUrl('https://qingyumin.github.io/inklet/'), 'https://qingyumin.github.io/inklet/');
  assert.equal(normalizeSmartPasteUrl('  <https://example.com/docs?id=1>  '), 'https://example.com/docs?id=1');
  assert.equal(normalizeSmartPasteUrl('www.github.com/Qingyumin'), 'https://www.github.com/Qingyumin');
  assert.equal(normalizeSmartPasteUrl('mailto:team@example.com'), 'mailto:team@example.com');
  assert.equal(normalizeSmartPasteUrl('#核心架构章节'), '#核心架构章节');
  assert.equal(normalizeSmartPasteUrl('not a url with spaces'), null);
  assert.equal(normalizeSmartPasteUrl('https://'), null);

  assert.equal(canSmartWrapSelectedTextWithUrl('墨点官方文档', 'https://qingyumin.github.io/inklet/'), 'https://qingyumin.github.io/inklet/');
  assert.equal(canSmartWrapSelectedTextWithUrl('https://old.example.com', 'https://new.example.com'), null, 'Bare URL text is replaced directly rather than wrapped');

  const wrapped = applySmartUrlToMarkdownSelection('**墨点官网**', 'www.example.com/inklet');
  assert.deepEqual(wrapped, {
    markdown: '[**墨点官网**](https://www.example.com/inklet)',
    updatedExisting: false,
    url: 'https://www.example.com/inklet',
  });

  const updated = applySmartUrlToMarkdownSelection('[旧版指南](https://old.example.com/v1)', '<https://new.example.com/v2>');
  assert.deepEqual(updated, {
    markdown: '[旧版指南](https://new.example.com/v2)',
    updatedExisting: true,
    url: 'https://new.example.com/v2',
  });
});

test('v0.11.39 P1-3: unwrapBlockquoteNodeContent strips standard blockquote and [!TYPE] Callout markers cleanly back to top-level blocks', () => {
  const plainQuoteMd = '> 第一段引用内容\n>\n> 第二段 **加粗** 引用内容';
  const parsedPlain = parseDocument(plainQuoteMd);
  const plainBlocks = unwrapBlockquoteNodeContent(parsedPlain.doc.firstChild);
  assert.ok(plainBlocks);
  assert.equal(plainBlocks.length, 2);
  assert.equal(plainBlocks[0].textContent, '第一段引用内容');
  assert.equal(plainBlocks[1].textContent, '第二段 加粗 引用内容');

  const calloutMd = '> [!WARNING]\n> 部署前请先核验 SHA-256 签名摘要。';
  const parsedCallout = parseDocument(calloutMd);
  const calloutBlocks = unwrapBlockquoteNodeContent(parsedCallout.doc.firstChild);
  assert.ok(calloutBlocks);
  assert.equal(calloutBlocks.length, 1);
  assert.equal(calloutBlocks[0].textContent, '部署前请先核验 SHA-256 签名摘要。');

  const nextDoc = schema.node('doc', null, calloutBlocks);
  const diff = richChange(calloutMd, parsedCallout.doc, nextDoc, parsedCallout.ranges);
  const patchedMd = calloutMd.slice(0, diff.from) + diff.insert + calloutMd.slice(diff.to);
  assert.equal(patchedMd.trim(), '部署前请先核验 SHA-256 签名摘要。');
});

test('v0.11.39 source invariants: Float64Array scroll geometry cache, table transpose & unify align, smart URL paste, quote unwrap/merge, lazy chunks & 0.11.39 summary length', async () => {
  const scrollSrc = await readFile(new URL('../src/scroll-sync.js', import.meta.url), 'utf8');
  assert.match(scrollSrc, /new Float64Array\(/, 'scroll-sync.js caches block offsets in Float64Array');
  assert.match(scrollSrc, /ensureRichGeometry\s*\(/, 'scroll-sync.js implements ensureRichGeometry');
  assert.match(scrollSrc, /ResizeObserver/, 'scroll-sync.js invalidates geometry via ResizeObserver');
  assert.match(scrollSrc, /__inkletScrollGeometryStats/, 'scroll-sync.js exposes scroll geometry stats');

  const richSrc = await readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8');
  assert.match(richSrc, /transposeActiveTable\s*\(/, 'RichEditor implements transposeActiveTable');
  assert.match(richSrc, /setAllColumnsAlignment\s*\(/, 'RichEditor implements setAllColumnsAlignment');
  assert.match(richSrc, /pasteSmartUrlOnSelection\s*\(/, 'RichEditor implements pasteSmartUrlOnSelection');
  assert.match(richSrc, /unwrapActiveBlockquote\s*\(/, 'RichEditor implements unwrapActiveBlockquote');
  assert.match(richSrc, /mergeAdjacentBlockquotes\s*\(/, 'RichEditor implements mergeAdjacentBlockquotes');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/source-editor\.js['"]/, 'RichEditor keeps source-editor lazy');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/export-document\.js['"]/, 'RichEditor keeps export-document lazy');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/smart-paste\.js['"]/, 'RichEditor keeps smart-paste lazy');

  const inkletSrc = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  assert.match(inkletSrc, /table-transpose/, 'inklet.js wires table-transpose');
  assert.match(inkletSrc, /table-unify-align/, 'inklet.js wires table-unify-align');
  assert.match(inkletSrc, /quote-unwrap/, 'inklet.js wires quote-unwrap');
  assert.match(inkletSrc, /quote-merge/, 'inklet.js wires quote-merge');

  const match = inkletSrc.match(/\['0\.11\.39',\s*'([^']+)',\s*'([^']+)'\]/);
  assert.ok(match, 'inklet.js contains 0.11.39 releaseNotes entry');
  const summary = match[1];
  assert.ok(summary.length >= 16 && summary.length <= 26, `0.11.39 summary length must be 16..26, got ${summary.length}: "${summary}"`);
});
