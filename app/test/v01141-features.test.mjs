import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseDocument,
  wordStatistics,
  detailedDocumentStatistics,
  imageInsertion,
  moveMarkdownTaskLine,
} from '../src/markdown.js';

function applyChange(source, change) {
  return source.slice(0, change.from) + change.insert + source.slice(change.to);
}

test('v0.11.41 P0: wordStatistics and detailedDocumentStatistics reuse unchanged top-level ProseMirror block nodes via WeakMap', () => {
  const mdA = [
    '# 性能缓存基准章节',
    '',
    '第一段包含 123 个测试字符与 English words 用以核对增量字数统计。',
    '',
    '```python',
    'def compute(items):',
    '    return sum(items)',
    '```',
    '',
    '| 项目 | 数值 |',
    '| :--- | ---: |',
    '| 指标甲 | 100 |',
    '| 指标乙 | 250 |',
  ].join('\n');

  const parsedA = parseDocument(mdA);
  const statsA1 = wordStatistics(parsedA.doc);
  const statsA2 = wordStatistics(parsedA.doc);
  assert.deepEqual(statsA2, statsA1);
  assert.ok(statsA1.total > 20);

  const detailA1 = detailedDocumentStatistics(mdA, parsedA.doc);
  const detailA2 = detailedDocumentStatistics(mdA, parsedA.doc);
  assert.equal(detailA1.codeBlocks, 1);
  assert.equal(detailA1.tables, 1);
  assert.equal(detailA2.readingUnits, detailA1.readingUnits);

  // Replace only the second block (paragraph) while reusing heading, code_block, and table Node instances
  const parsedEdit = parseDocument('修改后的第二段新增了额外说明文字。');
  const nextChildren = [
    parsedA.doc.child(0),
    parsedEdit.doc.child(0),
    parsedA.doc.child(2),
    parsedA.doc.child(3),
  ];
  const nextDoc = parsedA.doc.type.create(null, nextChildren);
  const statsNext = wordStatistics(nextDoc);
  assert.notEqual(statsNext.han, statsA1.han);

  const nextMd = mdA.replace('第一段包含 123 个测试字符与 English words 用以核对增量字数统计。', '修改后的第二段新增了额外说明文字。');
  const detailNext = detailedDocumentStatistics(nextMd, nextDoc);
  assert.equal(detailNext.codeBlocks, 1);
  assert.equal(detailNext.tables, 1);
  assert.equal(detailNext.headings, 1);
  assert.notEqual(detailNext.readingUnits, detailA1.readingUnits);
});

test('v0.11.41 Image UX Fix 1: imageInsertion places Markdown image at exact gap/blank-line cursor offset instead of jumping above or to EOF', () => {
  // Case 1: Newly created .md template ("# 新建笔记\n\n") with cursor at the trailing blank line
  const freshTemplate = '# 新建笔记\n\n';
  const atFreshEnd = imageInsertion(freshTemplate, freshTemplate.length, freshTemplate.length, {
    src: 'assets/hero.png',
    alt: '封面图',
  });
  const textFresh = applyChange(freshTemplate, atFreshEnd.change);
  assert.ok(textFresh.includes('![封面图](assets/hero.png)'));
  assert.ok(textFresh.indexOf('# 新建笔记') < textFresh.indexOf('![封面图]'), 'Image must stay AFTER heading, never above it');

  // Case 2: Blank gap line between two paragraphs — image MUST land between P1 and P2, NOT jump to EOF or above P1
  const twoParas = '# 标题\n\n第一段文字\n\n\n第二段文字\n';
  const gapIndex = twoParas.indexOf('\n\n第二段文字') + 1; // middle blank line between P1 and P2
  const inGap = imageInsertion(twoParas, gapIndex, gapIndex, {
    src: 'assets/mid.png',
    alt: '中间插图',
  });
  const textInGap = applyChange(twoParas, inGap.change);
  const idxHeading = textInGap.indexOf('# 标题');
  const idxP1 = textInGap.indexOf('第一段文字');
  const idxImg = textInGap.indexOf('![中间插图](assets/mid.png)');
  const idxP2 = textInGap.indexOf('第二段文字');
  assert.ok(idxHeading < idxP1 && idxP1 < idxImg && idxImg < idxP2, `Expected H1 < P1 < Img < P2, got: ${JSON.stringify(textInGap)}`);

  // Case 3: Leading blank line at offset 0 inserts at top when cursor is explicitly placed at offset 0
  const leadingBlank = '\n# 标题在后\n';
  const atTop = imageInsertion(leadingBlank, 0, 0, { src: 'assets/top.png', alt: '顶部图' });
  const textAtTop = applyChange(leadingBlank, atTop.change);
  assert.ok(textAtTop.indexOf('![顶部图](assets/top.png)') < textAtTop.indexOf('# 标题在后'));
});

test('v0.11.41 P1-2: moveMarkdownTaskLine swaps adjacent task list items with continuation lines while respecting list boundaries and fenced code', () => {
  const md = [
    '# 迭代任务单',
    '',
    '- [ ] 任务一：修复光标插图',
    '  补充说明子行',
    '- [x] 任务二：浮窗新增剪切',
    '- [ ] 任务三：双击独立窗口预览',
    '',
    '```markdown',
    '- [ ] 代码块里的假任务不应触发',
    '```',
  ].join('\n');

  const cursorOnTask1 = md.indexOf('任务一') + 2;
  assert.equal(moveMarkdownTaskLine(md, cursorOnTask1, -1), null, 'First task item cannot move up');

  const movedDown = moveMarkdownTaskLine(md, cursorOnTask1, 1);
  assert.ok(movedDown);
  const idxTask2 = movedDown.source.indexOf('任务二');
  const idxTask1 = movedDown.source.indexOf('任务一');
  const idxSub1 = movedDown.source.indexOf('补充说明子行');
  const idxTask3 = movedDown.source.indexOf('任务三');
  assert.ok(idxTask2 < idxTask1 && idxTask1 < idxSub1 && idxSub1 < idxTask3, 'Task 1 + its indented continuation line moved below Task 2');

  const movedBackUp = moveMarkdownTaskLine(movedDown.source, movedDown.cursor, -1);
  assert.ok(movedBackUp);
  assert.equal(movedBackUp.source, md, 'Moving back up restores exact original Markdown');

  // Inside fenced code block -> null
  const cursorInFence = md.indexOf('假任务');
  assert.equal(moveMarkdownTaskLine(md, cursorInFence, -1), null);
});

test('v0.11.41 source invariants: WeakMap block stats cache, image select/cut/standalone window, table median & range, task move, code select-all & folded preview, and 0.11.41 summary length', async () => {
  const mdSrc = await readFile(new URL('../src/markdown.js', import.meta.url), 'utf8');
  assert.match(mdSrc, /blockWordStatsCache\s*=\s*new\s+WeakMap/, 'markdown.js caches per-block wordStatistics via WeakMap');
  assert.match(mdSrc, /blockDetailStatsCache\s*=\s*new\s+WeakMap/, 'markdown.js caches per-block detailedDocumentStatistics via WeakMap');

  const richSrc = await readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8');
  assert.match(richSrc, /medianText/, 'RichEditor table column stats compute medianText');
  assert.match(richSrc, /rangeText/, 'RichEditor table column stats compute rangeText');
  assert.match(richSrc, /moveTaskListItem\s*\(/, 'RichEditor implements moveTaskListItem');
  assert.match(richSrc, /dataset\.codeAction\s*=\s*'select-all'/, 'RichEditor code_block header provides select-all button');
  assert.match(richSrc, /data-code-folded-preview|codeFoldedPreview/, 'RichEditor code_block expand bar renders folded first-line preview');
  assert.match(richSrc, /insertImageAt\s*\(/, 'RichEditor implements cursor-accurate insertImageAt');
  assert.match(richSrc, /deleteImageAt\s*\(/, 'RichEditor implements undoable deleteImageAt');
  assert.match(richSrc, /imageOpenWindow/, 'RichEditor image dblclick invokes standalone window handler');

  const inkletSrc = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  assert.match(inkletSrc, /data-image-action="cut"/, 'inklet.js #image-tools includes cut button');
  assert.match(inkletSrc, /data-image-action="open-window"/, 'inklet.js #image-tools includes standalone window button');
  assert.match(inkletSrc, /data-image-action="svg-source"/, 'inklet.js #image-tools includes SVG source button');
  assert.match(inkletSrc, /cutActiveImage/, 'inklet.js implements cutActiveImage');
  assert.match(inkletSrc, /openStandaloneImageWindow/, 'inklet.js implements openStandaloneImageWindow');

  const nativeSrc = await readFile(new URL('../../native/InkletApp.cs', import.meta.url), 'utf8');
  assert.match(nativeSrc, /class\s+InkletImageWindow\s*:\s*Form/, 'InkletApp.cs defines standalone InkletImageWindow Form');
  assert.match(nativeSrc, /command\s*==\s*"openImageWindow"/, 'InkletApp.cs handles openImageWindow bridge command');

  const match = inkletSrc.match(/\['0\.11\.41',\s*'([^']+)',\s*'([^']+)'\]/);
  assert.ok(match, 'inklet.js contains 0.11.41 releaseNotes entry');
  const summary = match[1];
  assert.ok(summary.length >= 16 && summary.length <= 26, `0.11.41 summary length must be 16..26, got ${summary.length}: "${summary}"`);
});
