import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EditorState } from 'prosemirror-state';
import {
  parseDocument,
  computeMinimalDocReplacement,
  serializeMarkdownBlockCached,
  formatNumericTableCellValue,
  richChange,
} from '../src/markdown.js';

test('v0.11.38 P0: computeMinimalDocReplacement isolates minimal changed block span and patches ProseMirror doc identically to full reparse', () => {
  const blocksA = [
    '# 文档标题',
    '前言第一段内容不变。',
    '```js\nconst keepNodeView = 42;\n```',
    '中间待编辑段落：旧版本文字。',
    '| 列A | 列B |\n| :--- | ---: |\n| 数据1 | 100 |',
    '结尾总结段落不变。',
  ].join('\n\n');

  const blocksB = [
    '# 文档标题',
    '前言第一段内容不变。',
    '```js\nconst keepNodeView = 42;\n```',
    '中间待编辑段落：新版本文字已更新！\n\n新增插入子段落。',
    '| 列A | 列B |\n| :--- | ---: |\n| 数据1 | 100 |',
    '结尾总结段落不变。',
  ].join('\n\n');

  const parsedA = parseDocument(blocksA);
  const parsedB = parseDocument(blocksB);

  assert.equal(computeMinimalDocReplacement(parsedA.doc, parsedA.doc), null, 'Identical docs produce null diff');

  const diff = computeMinimalDocReplacement(parsedA.doc, parsedB.doc);
  assert.ok(diff, 'Modified doc produces minimal diff');
  assert.equal(diff.prefixBlocks, 3, 'First 3 blocks (# heading, intro, code fence) untouched');
  assert.equal(diff.suffixBlocks, 2, 'Last 2 blocks (table, outro) untouched');
  assert.equal(diff.replacedPrevBlocks, 1, 'Only 1 previous block replaced');
  assert.equal(diff.insertedBlocks.length, 2, '2 new blocks inserted in place');

  const stateA = EditorState.create({ doc: parsedA.doc });
  const patchedState = stateA.apply(stateA.tr.replaceWith(diff.fromPos, diff.toPos, diff.insertedBlocks));
  assert.equal(patchedState.doc.eq(parsedB.doc), true, 'Incremental transaction produces exact same ProseMirror doc as full parse');
  assert.equal(patchedState.doc.child(2), stateA.doc.child(2), 'Untouched code_block node reference is preserved identically');
  assert.equal(patchedState.doc.child(5), stateA.doc.child(4), 'Untouched trailing paragraph node reference is preserved identically');
});

test('v0.11.38 P0: serializeMarkdownBlockCached caches serialized table output in WeakMap and keeps richChange fast', () => {
  const md = [
    '# 标题',
    '',
    '| 指标 | 数值 |',
    '| :--- | ---: |',
    '| 吞吐量 | 12,800 |',
    '| 延迟 | 1.4ms |',
    '',
    '尾部说明旧文。',
  ].join('\n');
  const parsed1 = parseDocument(md);
  const tableNode = parsed1.doc.child(1);
  assert.equal(tableNode.type.name, 'table');

  const firstSerialized = serializeMarkdownBlockCached(tableNode);
  const secondSerialized = serializeMarkdownBlockCached(tableNode);
  assert.equal(firstSerialized, secondSerialized);
  assert.match(firstSerialized, /吞吐量/);

  const parsed2 = parseDocument(md.replace('尾部说明旧文。', '尾部说明新文。'));
  const change = richChange(md, parsed1.doc, parsed2.doc, parsed1.ranges);
  assert.ok(change);
  assert.equal(md.slice(change.from, change.to), '旧');
  assert.equal(change.insert, '新');
  const patchedMd = md.slice(0, change.from) + change.insert + md.slice(change.to);
  assert.equal(patchedMd, md.replace('尾部说明旧文。', '尾部说明新文。'));
});

test('v0.11.38 P1-1: formatNumericTableCellValue formats thousands with currency/sign/decimals/percent while skipping 4-digit years and leading-zero IDs', () => {
  assert.equal(formatNumericTableCellValue('1234567'), '1,234,567');
  assert.equal(formatNumericTableCellValue('1234567.89'), '1,234,567.89');
  assert.equal(formatNumericTableCellValue('-98765.4'), '-98,765.4');
  assert.equal(formatNumericTableCellValue('+42000'), '+42,000');
  assert.equal(formatNumericTableCellValue('￥1280000.50'), '￥1,280,000.50');
  assert.equal(formatNumericTableCellValue('$ 54321'), '$54,321');
  assert.equal(formatNumericTableCellValue('1234.5%'), '1,234.5%');
  assert.equal(formatNumericTableCellValue('12,34,567'), '1,234,567', 'Re-normalizes irregular comma grouping');
  // Safeguards: years, small numbers, leading-zero codes, non-numeric strings
  assert.equal(formatNumericTableCellValue('2026'), '2026', 'Plain 4-digit year must not become 2,026');
  assert.equal(formatNumericTableCellValue('1998'), '1998', 'Plain 4-digit year 1998 preserved');
  assert.equal(formatNumericTableCellValue('$2026'), '$2,026', 'Currency-prefixed 2026 formats as currency');
  assert.equal(formatNumericTableCellValue('2026.50'), '2,026.50', 'Decimal 2026.50 formats as numeric');
  assert.equal(formatNumericTableCellValue('001920'), '001920', 'Leading-zero identifier code preserved');
  assert.equal(formatNumericTableCellValue('999'), '999', '3-digit integer unchanged');
  assert.equal(formatNumericTableCellValue('v0.11.38'), 'v0.11.38', 'Version string untouched');
  assert.equal(formatNumericTableCellValue('2026-12-09'), '2026-12-09', 'ISO date untouched');
});

test('v0.11.38 source invariants: syncFromSource incremental bridge, table-format-numbers, table-swap-header, link-tools inline popover, lazy bundle invariant & 0.11.38 summary length', async () => {
  const mdSrc = await readFile(new URL('../src/markdown.js', import.meta.url), 'utf8');
  assert.match(mdSrc, /serializedBlockCache\s*=\s*new WeakMap/, 'markdown.js caches serialized blocks via WeakMap');
  assert.match(mdSrc, /export function computeMinimalDocReplacement/, 'markdown.js exports computeMinimalDocReplacement');
  assert.match(mdSrc, /export function formatNumericTableCellValue/, 'markdown.js exports formatNumericTableCellValue');

  const richSrc = await readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8');
  assert.match(richSrc, /syncFromSource\s*\(/, 'RichEditor implements incremental syncFromSource');
  assert.match(richSrc, /formatActiveTableColumnNumbers\s*\(/, 'RichEditor implements formatActiveTableColumnNumbers');
  assert.match(richSrc, /swapActiveTableHeaderWithFirstRow\s*\(/, 'RichEditor implements swapActiveTableHeaderWithFirstRow');
  assert.match(richSrc, /updateLinkAtRange\s*\(/, 'RichEditor implements updateLinkAtRange');
  assert.match(richSrc, /removeLinkMarkAtRange\s*\(/, 'RichEditor implements removeLinkMarkAtRange');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/source-editor\.js['"]/, 'RichEditor keeps source-editor lazy');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/export-document\.js['"]/, 'RichEditor keeps export-document lazy');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/code-highlighting-engine\.js['"]/, 'RichEditor keeps code-highlighting-engine lazy');

  const inkletSrc = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  assert.match(inkletSrc, /table-format-numbers/, 'inklet.js wires table-format-numbers');
  assert.match(inkletSrc, /table-swap-header/, 'inklet.js wires table-swap-header');
  assert.match(inkletSrc, /id="link-tools"/, 'inklet.js renders #link-tools floating popover');
  assert.match(inkletSrc, /enterLinkInlineEdit\s*\(/, 'inklet.js implements enterLinkInlineEdit');

  const match = inkletSrc.match(/\['0\.11\.38',\s*'([^']+)',\s*'([^']+)'\]/);
  assert.ok(match, 'inklet.js contains 0.11.38 releaseNotes entry');
  const summary = match[1];
  assert.ok(summary.length >= 16 && summary.length <= 26, `0.11.38 summary length must be 16..26, got ${summary.length}: "${summary}"`);
});
