import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { parseDocument, wordStatistics, detailedDocumentStatistics, inspectCalloutNode } from '../src/markdown.js';
import { createWord } from '../src/export-document.js';

test('v0.11.31 P0: wordStatistics and detailedDocumentStatistics fast-path scanning & WeakMap memoization on 200k+ char documents', () => {
  const section = [
    '## 第 1 章 性能优化与轻量架构验证',
    '',
    '这是一段用于超长文档性能测试的中文与 English 混合段落，包含版本号 2026 与精确统计指标 99.95%。',
    '',
    '- 列表条目 Alpha 100',
    '- 列表条目 Beta 200',
    '',
  ].join('\n');
  const repeatCount = 1900; // ~220,000+ characters
  const largeSource = '# 墨点二十万字长文压测\n\n' + Array.from({ length: repeatCount }, () => section).join('\n');
  assert.ok(largeSource.length >= 200000, `Expected >=200k chars, got ${largeSource.length}`);

  const parsed = parseDocument(largeSource);
  const t0 = performance.now();
  const stats1 = wordStatistics(parsed.doc);
  const firstMs = performance.now() - t0;

  const t1 = performance.now();
  const stats2 = wordStatistics(parsed.doc);
  const cachedMs = performance.now() - t1;

  assert.strictEqual(stats1, stats2, 'wordStatistics returns memoized result for identical ProseMirror doc');
  assert.ok(stats1.han > 50000);
  assert.ok(stats1.letters > 10000);
  assert.ok(stats1.numbers > 5000);
  assert.equal(stats1.total, stats1.han + stats1.letters + stats1.numbers);
  assert.ok(firstMs < 500, `First scan should be fast (<500ms), took ${firstMs.toFixed(1)}ms`);
  assert.ok(cachedMs < 2, `Memoized lookup should be <2ms, took ${cachedMs.toFixed(3)}ms`);

  const detail1 = detailedDocumentStatistics(largeSource, parsed.doc, { from: 0, to: 42 });
  const detail2 = detailedDocumentStatistics(largeSource, parsed.doc, { from: 0, to: 10 });
  assert.equal(detail1.total, stats1.total);
  assert.equal(detail1.lines, detail2.lines);
  assert.ok(detail1.headings >= repeatCount + 1);
  assert.ok(detail1.selection && detail1.selection.total > 0);
});

test('v0.11.31 P1-1: inspectCalloutNode exposes exact typeWordFrom/typeWordTo and collapsible [+-] metadata', () => {
  const md = [
    '> [!NOTE] 架构约束说明',
    '> 保持纯粹单文档轻量定位。',
    '',
    '> [!WARNING]- 默认折叠的风险提示',
    '> 折叠正文第一行。',
    '',
    '> [!CAUTION] 单行紧凑警告正文',
  ].join('\n');

  const parsed = parseDocument(md);
  const bq0 = parsed.doc.child(0);
  let pos = 0;
  const c0 = inspectCalloutNode(bq0, pos);
  assert.equal(c0.type, 'note');
  assert.equal(c0.title, '架构约束说明');
  assert.equal(c0.customTitle, true);
  assert.equal(c0.collapsible, false);
  assert.equal(c0.defaultCollapsed, false);
  assert.equal(parsed.doc.textBetween(c0.typeWordFrom, c0.typeWordTo), 'NOTE');

  pos += bq0.nodeSize;
  const bq1 = parsed.doc.child(1);
  const c1 = inspectCalloutNode(bq1, pos);
  assert.equal(c1.type, 'warning');
  assert.equal(c1.title, '默认折叠的风险提示');
  assert.equal(c1.collapsible, true);
  assert.equal(c1.defaultCollapsed, true);
  assert.equal(parsed.doc.textBetween(c1.typeWordFrom, c1.typeWordTo), 'WARNING');

  pos += bq1.nodeSize;
  const bq2 = parsed.doc.child(2);
  const c2 = inspectCalloutNode(bq2, pos);
  assert.equal(c2.type, 'caution');
  assert.equal(c2.hasSeparateBody, false);
  assert.equal(parsed.doc.textBetween(c2.typeWordFrom, c2.typeWordTo), 'CAUTION');
});

test('v0.11.31 P1-1: inklet.css matches .rich-pane[data-paper-mode="dark"] for callout, task checkbox & mark dark-theme parity', async () => {
  const css = await readFile(new URL('../src/inklet.css', import.meta.url), 'utf8');
  assert.match(css, /\.rich-pane\[data-paper-mode="dark"\] #rich-editor \.ProseMirror blockquote\.callout-note/);
  assert.match(css, /\.rich-pane\[data-paper-mode="dark"\] #rich-editor \.ProseMirror blockquote\.callout-caution/);
  assert.match(css, /\.rich-pane\[data-paper-mode="dark"\] #rich-editor \.ProseMirror \.task-list-checkbox/);
  assert.match(css, /\.rich-pane\[data-paper-mode="dark"\] #rich-editor \.ProseMirror mark\.markdown-inline-mark/);
});

test('v0.11.31 P1-1: createWord exports GFM Alert callouts with colored left border/shading and strips raw [!TYPE] syntax', async () => {
  const md = [
    '# Word 提示块导出测试',
    '',
    '> [!IMPORTANT] 核心发布门禁',
    '> 所有自动化测试必须 100% 通过后方可打包。',
    '',
    '> [!TIP]',
    '> 默认标题技巧说明。',
  ].join('\n');

  const parsed = parseDocument(md);
  const b64 = await createWord({
    title: 'v01131-docx',
    doc: parsed.doc,
    images: new Map(),
    graphics: new Map(),
    colors: {},
    highlights: [],
    pageOptions: { includeHighlights: true },
  });
  assert.ok(typeof b64 === 'string' && b64.length > 1000);
  const zip = await JSZip.loadAsync(Buffer.from(b64, 'base64'));
  const docXml = await zip.file('word/document.xml').async('string');
  assert.ok(docXml.includes('[IMPORTANT] '), 'Contains formatted [IMPORTANT] callout badge');
  assert.ok(docXml.includes('核心发布门禁'), 'Contains custom callout title');
  assert.ok(docXml.includes('8B5CF6'), 'Contains purple IMPORTANT border hex color');
  assert.ok(docXml.includes('22C55E'), 'Contains green TIP border hex color');
  assert.ok(!docXml.includes('[!IMPORTANT]'), 'Strips raw [!IMPORTANT] markdown marker');
  assert.ok(!docXml.includes('[!TIP]'), 'Strips raw [!TIP] markdown marker');
});
