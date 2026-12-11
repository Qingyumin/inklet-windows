import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseDocument,
  serializeTableNodeAsMarkdown,
  applyBlockRangeParsedPatch,
  blockPatchPerfStats,
  numberTableColumnRows,
  extractTaskListItemsMarkdown,
  renumberDocumentFootnotes,
  extractHeadingSectionMarkdown,
  formatImageAsMarkdownOrHtml,
  inspectDocumentExportPreflight,
  outlineOf,
} from '../src/markdown.js';
import {
  codeSpans,
  prepareCodeHighlighting,
  getCodeHighlightCacheStats,
  trimCodeHighlightCache,
  replaceCodeFenceTitle,
  inspectCodeBlockDecorations,
  codeBlockPerfStats,
} from '../src/code-highlighting.js';
import {
  SEARCH_SCOPES,
  SEARCH_SCOPE_LABELS,
  computeMarkdownStructuralScopes,
  filterSearchMatchesByScope,
  nextSearchScope,
  searchText,
} from '../src/search-engine.js';

test('v0.11.47 P0: inspectCodeBlockDecorations caches code block decorations per ProseMirror node via WeakMap', async () => {
  await prepareCodeHighlighting();
  const md = [
    '# 代码块缓存验证',
    '',
    '```javascript {2} title="app.js"',
    'const a = 1;',
    'const b = a + 2;',
    'console.log(b);',
    '```',
  ].join('\n');
  const parsed = parseDocument(md);
  let cbNode = null;
  parsed.doc.descendants(node => {
    if (node.type.name === 'code_block' && !cbNode) cbNode = node;
  });
  assert.ok(cbNode, 'found code_block node');

  const beforeScan = codeBlockPerfStats.codeBlockScanCount;
  const beforeHit = codeBlockPerfStats.codeBlockCacheHits;

  const first = inspectCodeBlockDecorations(cbNode);
  assert.equal(codeBlockPerfStats.codeBlockScanCount, beforeScan + 1);
  assert.equal(codeBlockPerfStats.codeBlockCacheHits, beforeHit);
  assert.equal(first.language, 'javascript');
  assert.equal(first.meta.title, 'app.js');
  assert.ok(first.meta.highlightedLines.has(2), 'line 2 highlighted in meta');
  assert.ok(Array.isArray(first.spans) && first.spans.length > 0, 'syntax highlight spans extracted');

  const second = inspectCodeBlockDecorations(cbNode);
  assert.equal(second, first);
  assert.equal(codeBlockPerfStats.codeBlockScanCount, beforeScan + 1);
  assert.equal(codeBlockPerfStats.codeBlockCacheHits, beforeHit + 1);
});

test('v0.11.47 P1-1..P1-3: numberTableColumnRows, extractTaskListItemsMarkdown, and replaceCodeFenceTitle', () => {
  const tableMd = [
    '| 序号 | 模块 | 状态 |',
    '| --- | --- | --- |',
    '| - | 缓存层 | 完成 |',
    '| - | 表格列 | 完成 |',
    '| - | 任务项 | 进行中 |',
  ].join('\n');
  const parsedTable = parseDocument(tableMd);
  const tableNode = parsedTable.doc.firstChild;
  const plainRes = numberTableColumnRows(tableNode, 0, { start: 1, step: 1, mode: 'plain' });
  assert.equal(plainRes.changed, true);
  assert.equal(plainRes.updatedCount, 3);
  const plainOut = serializeTableNodeAsMarkdown(plainRes.tableNode);
  assert.match(plainOut, /\| 1 \| 缓存层 \| 完成 \|/);
  assert.match(plainOut, /\| 3 \| 任务项 \| 进行中 \|/);

  const paddedRes = numberTableColumnRows(tableNode, 0, { start: 1, step: 1, mode: 'padded', padWidth: 2 });
  assert.equal(paddedRes.changed, true);
  const paddedOut = serializeTableNodeAsMarkdown(paddedRes.tableNode);
  assert.match(paddedOut, /\| 01 \| 缓存层 \| 完成 \|/);
  assert.match(paddedOut, /\| 03 \| 任务项 \| 进行中 \|/);

  const taskMd = [
    '- [x] 已完成架构设计',
    '- [ ] 待实现增量补丁',
    '- [ ] 待编写回归测试',
    '- [x] 已完成性能基线',
  ].join('\n');
  const parsedTask = parseDocument(taskMd);
  const listNode = parsedTask.doc.firstChild;
  const pendingRes = extractTaskListItemsMarkdown(listNode, 'pending');
  assert.equal(pendingRes.count, 2);
  assert.equal(pendingRes.markdown, '- [ ] 待实现增量补丁\n- [ ] 待编写回归测试');

  const completedRes = extractTaskListItemsMarkdown(listNode, 'completed');
  assert.equal(completedRes.count, 2);
  assert.equal(completedRes.markdown, '- [x] 已完成架构设计\n- [x] 已完成性能基线');

  assert.equal(replaceCodeFenceTitle('{1,3} title="old.js"', 'new-file.ts'), 'title="new-file.ts" {1,3}');
  assert.equal(replaceCodeFenceTitle('{1-2}', 'config.json'), 'title="config.json" {1-2}');
  assert.equal(replaceCodeFenceTitle('title="remove.js" {2}', ''), '{2}');
});

test('v0.11.48 P0: applyBlockRangeParsedPatch remaps parsed ranges/runs in O(B) for single-block edits', () => {
  const md = [
    '# 第一章 标题',
    '',
    '这是第一段原始文字。',
    '',
    '## 第二节 子标题',
    '',
    '这是第二段保持不变的文字。',
  ].join('\n');
  const parsed = parseDocument(md);
  const nextMd = md.replace('这是第一段原始文字。', '这是第一段修改并加长后的新文字内容！');
  const nextParsedFull = parseDocument(nextMd);

  const changeFrom = md.indexOf('这是第一段原始文字。');
  const changeTo = changeFrom + '这是第一段原始文字。'.length;
  const insertText = '这是第一段修改并加长后的新文字内容！';

  const beforeHits = blockPatchPerfStats.patchHits;
  const patched = applyBlockRangeParsedPatch(parsed, nextParsedFull.doc, nextMd, {
    from: changeFrom,
    to: changeTo,
    insert: insertText,
  });
  assert.ok(patched, 'patched parsed model returned');
  assert.equal(blockPatchPerfStats.patchHits, beforeHits + 1);
  assert.equal(patched.ranges.length, nextParsedFull.ranges.length);
  for (let i = 0; i < patched.ranges.length; i++) {
    assert.equal(patched.ranges[i].from, nextParsedFull.ranges[i].from);
    assert.equal(patched.ranges[i].to, nextParsedFull.ranges[i].to);
  }
});

test('v0.11.48 P1-1..P1-3: renumberDocumentFootnotes, extractHeadingSectionMarkdown, and formatImageAsMarkdownOrHtml', () => {
  const fnMd = [
    '正文先引用第二个脚注[^5]，随后再引用第一个脚注[^2]，再次复用[^5]。',
    '',
    '[^2]: 原先编号为 2 的注文',
    '[^5]: 原先编号为 5 的注文',
  ].join('\n');
  const renum = renumberDocumentFootnotes(fnMd);
  assert.equal(renum.changed, true);
  assert.equal(renum.count, 2);
  assert.match(renum.source, /正文先引用第二个脚注\[\^1\]，随后再引用第一个脚注\[\^2\]，再次复用\[\^1\]。/);
  assert.match(renum.source, /\[\^1\]: 原先编号为 5 的注文/);
  assert.match(renum.source, /\[\^2\]: 原先编号为 2 的注文/);

  const secMd = [
    '# 总览',
    '',
    '导语内容。',
    '',
    '## 核心特性',
    '',
    '核心段落一。',
    '',
    '### 子特性 A',
    '',
    '子特性详情。',
    '',
    '## 后续章节',
    '',
    '后续内容。',
  ].join('\n');
  const parsedSec = parseDocument(secMd);
  const headings = outlineOf(parsedSec);
  const targetH2 = headings.find(h => h.text === '核心特性');
  const extracted = extractHeadingSectionMarkdown(secMd, parsedSec, targetH2);
  assert.ok(extracted);
  assert.match(extracted.markdown, /^## 核心特性/);
  assert.match(extracted.markdown, /### 子特性 A/);
  assert.doesNotMatch(extracted.markdown, /## 后续章节/);

  const htmlImg = formatImageAsMarkdownOrHtml({ src: 'assets/arch.png', alt: '架构图', title: '系统架构 #w=75&align=left' }, 'html');
  assert.equal(htmlImg, '<img src="assets/arch.png" alt="架构图" title="系统架构" width="75%" data-align="left" />');
  const mdImg = formatImageAsMarkdownOrHtml({ src: 'assets/arch.png', alt: '架构图', title: '系统架构 #w=75&align=left' }, 'markdown');
  assert.equal(mdImg, '![架构图](assets/arch.png "系统架构 #w=75&align=left")');
});

test('v0.11.49 P0 & P1-1..P1-3: trimCodeHighlightCache, scoped searchText, and inspectDocumentExportPreflight', async () => {
  await prepareCodeHighlighting();
  for (let i = 0; i < 12; i++) {
    codeSpans(`const item_${i} = ${i} * 2;\nconsole.log(item_${i});`, 'javascript');
  }
  const beforeStats = getCodeHighlightCacheStats();
  assert.ok(beforeStats.size >= 12);
  const trimRes = trimCodeHighlightCache(4, 1024 * 64);
  assert.ok(trimRes.evicted >= 8);
  const afterStats = getCodeHighlightCacheStats();
  assert.ok(afterStats.size <= 4);

  const scopedMd = [
    '# 标题中的 target 关键字',
    '',
    '普通段落里的 target 不应在代码块或表格模式下命中。',
    '',
    '```python',
    'def run_target():',
    '    return "target"',
    '```',
    '',
    '| 列名 | 值 |',
    '| --- | --- |',
    '| target_cell | 100 |',
  ].join('\n');

  const allHits = searchText(scopedMd, 'target', { scope: 'all' });
  const codeHits = searchText(scopedMd, 'target', { scope: 'code' });
  const tableHits = searchText(scopedMd, 'target', { scope: 'table' });
  const headingHits = searchText(scopedMd, 'target', { scope: 'heading' });

  assert.equal(allHits.count, 5);
  assert.equal(codeHits.count, 2);
  assert.equal(tableHits.count, 1);
  assert.equal(headingHits.count, 1);
  assert.equal(nextSearchScope('all'), 'code');
  assert.equal(nextSearchScope('code'), 'table');
  assert.equal(nextSearchScope('table'), 'heading');
  assert.equal(nextSearchScope('heading'), 'all');
  assert.deepEqual(SEARCH_SCOPES, ['all', 'code', 'table', 'heading']);
  assert.equal(SEARCH_SCOPE_LABELS.code, '仅代码');

  const dirtyExportMd = [
    '# 导言',
    '',
    '这里有一个[空链接]()和一个断链锚点[跳到不存在章节](#non-existent-heading)，以及未定义脚注[^99]。',
    '',
    '```javascript',
    'const unclosed = true;',
  ].join('\n');
  const preflight = inspectDocumentExportPreflight(dirtyExportMd);
  assert.equal(preflight.clean, false);
  assert.equal(preflight.emptyLinkCount, 1);
  assert.equal(preflight.brokenAnchorCount, 1);
  assert.equal(preflight.missingFootnoteCount, 1);
  assert.equal(preflight.unclosedFenceCount, 1);
  assert.equal(preflight.totalIssues, 4);

  const cleanPreflight = inspectDocumentExportPreflight('# 正常章节\n\n跳转到[正常章节](#正常章节)。\n');
  assert.equal(cleanPreflight.clean, true);
  assert.equal(cleanPreflight.totalIssues, 0);
});

test('v0.11.49 Source bundle & contract audit: release notes 0.11.47..0.11.49, 16..26 chars, and feature wiring', async () => {
  const [inkletJs, richEditorJs, autoUpdaterCs] = await Promise.all([
    readFile(new URL('../src/inklet.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8'),
    readFile(new URL('../../native/AutoUpdater.cs', import.meta.url), 'utf8'),
  ]);

  for (const ver of ['0.11.49', '0.11.48', '0.11.47']) {
    const re = new RegExp(`\\['${ver.replace(/\./g, '\\.')}',\\s*'([^']+)',\\s*'2026-12-10'\\]`);
    const m = re.exec(inkletJs);
    assert.ok(m, `${ver} release note present`);
    assert.ok(m[1].length >= 16 && m[1].length <= 26, `${ver} summary "${m[1]}" length ${m[1].length} within 16..26`);
  }

  assert.match(inkletJs, /table-number-column/);
  assert.match(inkletJs, /task-copy-pending/);
  assert.match(inkletJs, /code-rename-title/);
  assert.match(inkletJs, /footnote-renumber/);
  assert.match(inkletJs, /outline-copy-section/);
  assert.match(inkletJs, /image-copy-html/);
  assert.match(inkletJs, /search-scope-cycle/);
  assert.match(inkletJs, /section-focus-lock/);
  assert.match(inkletJs, /export-preflight-check/);
  assert.match(richEditorJs, /inspectCodeBlockDecorations/);
  assert.match(richEditorJs, /applyBlockRangeParsedPatch/);
  assert.match(richEditorJs, /toggleSectionFocusLock/);
  assert.match(autoUpdaterCs, /CurrentAppVersion = "0\.11\.\d+"/);
});
