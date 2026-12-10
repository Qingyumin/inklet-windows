import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DocumentSession, paintHighlights } from '../../core/document.mjs';
import { parseDocument, isTableBodyRowEmpty, findEmptyTableBodyRowIndices, inspectTaskListNode } from '../src/markdown.js';
import { inferCodeSnippetFilename } from '../src/code-highlighting.js';

test('v0.11.37 P0: DocumentSession.replaceBatch single-pass slice builder matches exact replacements, preserves highlights, and supports lossless undo/redo across 500+ changes', () => {
  const lines = [];
  for (let i = 0; i < 600; i++) {
    lines.push(`Line ${i}: foo_token is active in block ${i}.`);
  }
  const initialSource = lines.join('\n');
  const session = new DocumentSession(initialSource);

  // Paint two highlights: one untouched, one after several replacements
  const h1From = initialSource.indexOf('Line 0:');
  const h2From = initialSource.indexOf('block 599');
  session.highlights = paintHighlights([], h1From, h1From + 7, 'yellow', 0.3);
  session.highlights = paintHighlights(session.highlights, h2From, h2From + 9, 'green', 0.3);

  const changes = [];
  let searchPos = 0;
  while (true) {
    const idx = initialSource.indexOf('foo_token', searchPos);
    if (idx < 0) break;
    changes.push({ from: idx, to: idx + 'foo_token'.length, insert: 'replaced_long_identifier_token' });
    searchPos = idx + 'foo_token'.length;
  }
  assert.equal(changes.length, 600);

  const t0 = performance.now();
  const changed = session.replaceBatch(changes);
  const elapsedMs = performance.now() - t0;
  assert.equal(changed, true);
  assert.ok(elapsedMs < 250, `Single-pass 600 replacements should be ultra-fast (<250ms), took ${elapsedMs.toFixed(1)}ms`);
  assert.ok(!session.source.includes('foo_token'));
  assert.equal((session.source.match(/replaced_long_identifier_token/g) || []).length, 600);

  // Verify highlight mapping accuracy
  assert.equal(session.highlights.length, 2);
  assert.equal(session.source.slice(session.highlights[0].from, session.highlights[0].to), 'Line 0:');
  assert.equal(session.source.slice(session.highlights[1].from, session.highlights[1].to), 'block 599');

  // Verify exact undo & redo across >8 batch threshold
  const afterReplace = session.source;
  assert.equal(session.undo(), true);
  assert.equal(session.source, initialSource);
  assert.equal(session.source.slice(session.highlights[1].from, session.highlights[1].to), 'block 599');

  assert.equal(session.redo(), true);
  assert.equal(session.source, afterReplace);
  assert.equal(session.source.slice(session.highlights[1].from, session.highlights[1].to), 'block 599');

  // Overlapping changes must still throw RangeError
  assert.throws(() => session.replaceBatch([
    { from: 2, to: 8, insert: 'a' },
    { from: 5, to: 10, insert: 'b' },
  ]), RangeError);
});

test('v0.11.37 P1-1: isTableBodyRowEmpty & findEmptyTableBodyRowIndices accurately identify blank GFM table data rows while preserving media/text rows', () => {
  const parsed = parseDocument([
    '| 模块 | 负责人 | 状态 |',
    '| :--- | :---: | ---: |',
    '| 核心引擎 | 张三 | 正常 |',
    '|   |   |   |',
    '| 渲染层 |   | 待定 |',
    '| | | |',
  ].join('\n'));
  const tableNode = parsed.doc.firstChild;
  assert.equal(tableNode.type.name, 'table');
  assert.equal(isTableBodyRowEmpty(tableNode.child(1)), false);
  assert.equal(isTableBodyRowEmpty(tableNode.child(2)), true);
  assert.equal(isTableBodyRowEmpty(tableNode.child(3)), false);
  assert.equal(isTableBodyRowEmpty(tableNode.child(4)), true);
  assert.deepEqual(findEmptyTableBodyRowIndices(tableNode), [2, 4]);
});

test('v0.11.37 P1-2: inspectTaskListNode computes completion ratio, sort readiness, and prune readiness accurately', () => {
  const unsorted = parseDocument([
    '- [x] 已完成架构评审',
    '- [ ] 实现单趟替换引擎',
    '- [X] 补充单元测试',
    '- [ ] 打包真机验收',
  ].join('\n'));
  const listNode = unsorted.doc.firstChild;
  const stats = inspectTaskListNode(listNode, 0);
  assert.ok(stats);
  assert.equal(stats.total, 4);
  assert.equal(stats.completed, 2);
  assert.equal(stats.pending, 2);
  assert.equal(stats.percent, 50);
  assert.equal(stats.canSort, true);
  assert.equal(stats.canPrune, true);

  const sorted = parseDocument([
    '- [ ] 实现单趟替换引擎',
    '- [ ] 打包真机验收',
    '- [x] 已完成架构评审',
    '- [x] 补充单元测试',
  ].join('\n'));
  const sortedStats = inspectTaskListNode(sorted.doc.firstChild, 0);
  assert.equal(sortedStats.canSort, false, 'Already-sorted task list disables redundant sort button');
  assert.equal(sortedStats.canPrune, true);

  const plainBullets = parseDocument('- 普通条目一\n- 普通条目二');
  assert.equal(inspectTaskListNode(plainBullets.doc.firstChild, 0), null);
});

test('v0.11.37 P1-3: inferCodeSnippetFilename infers clean filenames from fence title or language extensions', () => {
  assert.equal(inferCodeSnippetFilename('ts title="src/utils/parser.ts"', 'export const x = 1;', 'doc'), 'parser.ts');
  assert.equal(inferCodeSnippetFilename('python title="build_helper"', 'print(1)', 'doc'), 'build_helper.py');
  assert.equal(inferCodeSnippetFilename('rust linenos {1-3}', 'fn main() {}', 'CargoGuide'), 'CargoGuide.rs');
  assert.equal(inferCodeSnippetFilename('diff', '--- a/x\n+++ b/x\n+new', 'changes'), 'changes.patch');
  assert.equal(inferCodeSnippetFilename('xml', '<!DOCTYPE html><html></html>', 'index'), 'index.html');
  assert.equal(inferCodeSnippetFilename('xml', '<configuration></configuration>', 'pom'), 'pom.xml');
  assert.equal(inferCodeSnippetFilename('dockerfile', 'FROM alpine:3.20', 'deploy'), 'Dockerfile');
  assert.equal(inferCodeSnippetFilename('pwsh', 'Get-Process', 'check-env'), 'check-env.ps1');
  assert.equal(inferCodeSnippetFilename('', 'plain notes', 'readme:draft*1'), 'readme_draft_1.txt');
});

test('v0.11.37 source invariants: outline structure memoization, table clear/compact rows, task list progress/sort/prune, snippet export, lazy bundle invariant & 0.11.37 summary length', async () => {
  const docSrc = await readFile(new URL('../../core/document.mjs', import.meta.url), 'utf8');
  assert.match(docSrc, /deltaAccum/, 'DocumentSession.replaceBatch uses single-pass delta accumulator');

  const richSrc = await readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8');
  assert.match(richSrc, /clearActiveTableRow\s*\(/, 'RichEditor implements clearActiveTableRow');
  assert.match(richSrc, /compactActiveTableEmptyRows\s*\(/, 'RichEditor implements compactActiveTableEmptyRows');
  assert.match(richSrc, /sortTaskListCompleted\s*\(/, 'RichEditor implements sortTaskListCompleted');
  assert.match(richSrc, /pruneTaskListCompleted\s*\(/, 'RichEditor implements pruneTaskListCompleted');
  assert.match(richSrc, /inferCodeSnippetFilename\s*\(/, 'RichEditor uses inferCodeSnippetFilename');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/source-editor\.js['"]/, 'RichEditor keeps source-editor lazy');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/export-document\.js['"]/, 'RichEditor keeps export-document lazy');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/code-highlighting-engine\.js['"]/, 'RichEditor keeps code-highlighting-engine lazy');

  const inkletSrc = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  assert.match(inkletSrc, /computeOutlineStructureKey\s*\(/, 'inklet.js memoizes outline DOM structure');
  assert.match(inkletSrc, /table-clear-row/, 'inklet.js wires table-clear-row');
  assert.match(inkletSrc, /table-compact-empty-rows/, 'inklet.js wires table-compact-empty-rows');
  assert.match(inkletSrc, /task-sort-completed/, 'inklet.js wires task-sort-completed');
  assert.match(inkletSrc, /task-prune-completed/, 'inklet.js wires task-prune-completed');
  assert.match(inkletSrc, /saveSnippet/, 'inklet.js wires saveSnippet bridge command');

  const match = inkletSrc.match(/\['0\.11\.37',\s*'([^']+)',\s*'([^']+)'\]/);
  assert.ok(match, 'inklet.js contains 0.11.37 releaseNotes entry');
  const summary = match[1];
  assert.ok(summary.length >= 16 && summary.length <= 26, `0.11.37 summary length must be 16..26, got ${summary.length}: "${summary}"`);
});
