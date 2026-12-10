import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  prepareCodeHighlighting,
  codeSpans,
  getCodeHighlightCacheStats,
  clearCodeHighlightCache,
  hasDiffChanges,
  findDiffChangeGroupStartLines,
  extractDiffNewCode,
} from '../src/code-highlighting.js';
import {
  yieldToMain,
  createCooperativeBudget,
} from '../src/export-document.js';
import { parseDocument, serializeTableColumns } from '../src/markdown.js';
import {
  extractEquationTag,
  numberedEquations,
  equationReferenceRanges,
} from '../src/section-references.js';

test('v0.11.35 P0-1: byte-budgeted syntax highlight LRU cache refreshes recency on hit and evicts oldest entries within byte & entry caps', async () => {
  await prepareCodeHighlighting();
  clearCodeHighlightCache();
  assert.equal(getCodeHighlightCacheStats().size, 0);
  assert.equal(getCodeHighlightCacheStats().bytes, 0);

  const budget = { maxEntries: 3, maxBytes: 4096 };
  codeSpans('const alpha = 1;', 'js', budget);
  codeSpans('const beta = 2;', 'js', budget);
  codeSpans('const gamma = 3;', 'js', budget);
  assert.equal(getCodeHighlightCacheStats().size, 3);

  // Touch alpha so beta becomes least-recently-used
  codeSpans('const alpha = 1;', 'js', budget);
  codeSpans('const delta = 4;', 'js', budget);

  const statsAfter = getCodeHighlightCacheStats();
  assert.equal(statsAfter.size, 3);
  assert.ok(statsAfter.bytes > 0 && statsAfter.bytes <= 4096);

  // Byte cap enforcement
  clearCodeHighlightCache();
  const tinyByteBudget = { maxEntries: 10, maxBytes: 480 };
  codeSpans('function firstBlock() { return 100 + 200; }', 'js', tinyByteBudget);
  const b1 = getCodeHighlightCacheStats().bytes;
  assert.ok(b1 > 0 && b1 <= 480);
  codeSpans('function secondBlock() { return 300 + 400; }', 'js', tinyByteBudget);
  assert.ok(getCodeHighlightCacheStats().bytes <= 480);
  assert.equal(getCodeHighlightCacheStats().size, 1);
  clearCodeHighlightCache();
});

test('v0.11.35 P0-2: createCooperativeBudget & yieldToMain cooperate smoothly and honor AbortSignal cancellation immediately', async () => {
  let yieldCount = 0;
  const budget = createCooperativeBudget(null, 0, () => { yieldCount++; });
  await budget.maybeYield();
  await budget.maybeYield();
  assert.ok(yieldCount >= 1);

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => yieldToMain(controller.signal), err => err?.name === 'AbortError');
  const abortedBudget = createCooperativeBudget(controller.signal, 12);
  assert.throws(() => abortedBudget.check(), err => err?.name === 'AbortError');
});

test('v0.11.35 P1-1: serializeTableColumns extracts single column as clean newline list and multi-column selection as TSV', () => {
  const { doc } = parseDocument([
    '| 模块 | 状态 | 耗时 |',
    '| :--- | :---: | ---: |',
    '| 启动器 | 通过 | 12ms |',
    '| 导出器 | 通过 | 18ms |',
  ].join('\n'));
  const tableNode = doc.firstChild;
  assert.equal(tableNode.type.name, 'table');

  const single = serializeTableColumns(tableNode, [0], { includeHeader: true });
  assert.equal(single, '模块\n启动器\n导出器');
  assert.equal(serializeTableColumns(tableNode, [0], { includeHeader: false }), '启动器\n导出器');

  const multi = serializeTableColumns(tableNode, [0, 2], { includeHeader: true });
  assert.equal(multi, '模块\t耗时\n启动器\t12ms\n导出器\t18ms');
});

test('v0.11.35 P1-2: diff/patch fence helpers detect diff changes, strip deletions/headers/+ prefixes for clean new code, and locate hunk groups', () => {
  const sampleDiff = [
    'diff --git a/src/app.js b/src/app.js',
    'index 1111111..2222222 100644',
    '--- a/src/app.js',
    '+++ b/src/app.js',
    '@@ -10,4 +10,5 @@',
    ' const port = 3000;',
    '-const legacy = true;',
    '+const modern = true;',
    '+const ready = true;',
    ' export { port };',
    '@@ -30,2 +31,2 @@',
    '-console.log("old");',
    '+console.log("new");',
  ].join('\n');

  assert.equal(hasDiffChanges(sampleDiff, 'diff'), true);
  assert.equal(hasDiffChanges(sampleDiff, 'patch'), true);
  assert.equal(hasDiffChanges('const x = 1;\nconst y = 2;', 'js'), false);

  assert.equal(
    extractDiffNewCode(sampleDiff),
    [
      'const port = 3000;',
      'const modern = true;',
      'const ready = true;',
      'export { port };',
      'console.log("new");',
    ].join('\n'),
  );

  const groups = findDiffChangeGroupStartLines(sampleDiff);
  assert.deepEqual(groups, [7, 12]);
});

test('v0.11.35 P1-3: extractEquationTag, numberedEquations & equationReferenceRanges parse \\tag{...} and intra-document equation references cleanly', () => {
  const tagInfo = extractEquationTag('E = mc^2 \\tag{2.1}');
  assert.deepEqual(tagInfo, {
    tag: '2.1',
    cleanTex: 'E = mc^2',
    rawTex: 'E = mc^2 \\tag{2.1}',
  });

  const { doc } = parseDocument([
    '# 能量与动量推导',
    '',
    '根据质能关系式 (2.1)、公式（A-1）以及英文 Eq. (2.1) 与 \\eqref{A-1} 可得（注意代码块 `式 (2.1)` 与不存在的 式 (9.9) 不应误触发）：',
    '',
    '$$',
    'E = mc^2 \\tag{2.1}',
    '$$',
    '',
    '$$',
    'p = \\gamma m v \\tag*{A-1}',
    '$$',
  ].join('\n'));

  const eqMap = numberedEquations(doc);
  assert.equal(eqMap.size, 2);
  assert.equal(eqMap.get('2.1')?.cleanTex, 'E = mc^2');
  assert.equal(eqMap.get('A-1')?.cleanTex, 'p = \\gamma m v');

  const refs = equationReferenceRanges(doc, eqMap);
  assert.deepEqual(refs.map(r => r.tag), ['2.1', 'A-1', '2.1', 'A-1']);
});

test('v0.11.35 source invariants: sticky wide/narrow table header, table-copy-column & table-clear-column, diff clean copy & jump, equation reference & 0.11.35 summary length', async () => {
  const tvSrc = await readFile(new URL('../src/table-viewport.js', import.meta.url), 'utf8');
  assert.match(tvSrc, /syncStickyHeaders\s*\(/, 'TableViewport implements syncStickyHeaders for wide scrolling tables');
  assert.match(tvSrc, /--table-sticky-y/, 'TableViewport updates --table-sticky-y CSS variable');

  const richSrc = await readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8');
  assert.match(richSrc, /exportActiveTableColumn\s*\(/, 'RichEditor implements exportActiveTableColumn');
  assert.match(richSrc, /clearActiveTableColumn\s*\(/, 'RichEditor implements clearActiveTableColumn');
  assert.match(richSrc, /dataset\.codeAction\s*=\s*'copy-diff-new'/, 'code_block nodeView exposes copy-diff-new button');
  assert.match(richSrc, /dataset\.codeAction\s*=\s*'jump-change'/, 'code_block nodeView exposes jump-change button');
  assert.match(richSrc, /dataset\.mathAction\s*=\s*'copy-eq-ref'/, 'math_block nodeView exposes copy-eq-ref tag badge');

  const inkletSrc = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  assert.match(inkletSrc, /table-copy-column/, 'inklet.js wires table-copy-column');
  assert.match(inkletSrc, /table-clear-column/, 'inklet.js wires table-clear-column');
  assert.match(inkletSrc, /jumpToEquationByTag/, 'inklet.js wires jumpToEquationByTag');

  const match = inkletSrc.match(/\['0\.11\.35',\s*'([^']+)',\s*'([^']+)'\]/);
  assert.ok(match, 'inklet.js contains 0.11.35 releaseNotes entry');
  const summary = match[1];
  assert.ok(summary.length >= 16 && summary.length <= 26, `0.11.35 summary length must be 16..26, got ${summary.length}: "${summary}"`);
});
