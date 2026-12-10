import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseDocument,
  inspectTaskListNode,
  inspectTaskListSubtree,
  taskListPerfStats,
  isAffixEligibleTableCellText,
  hasTableCellAffix,
  applyTableCellAffix,
} from '../src/markdown.js';
import { stripCodeLineNumberPrefixes } from '../src/code-highlighting.js';

test('v0.11.44 P0: inspectTaskListSubtree caches task-list summary, nested tasks, and embedded code_blocks per list node via WeakMap', () => {
  taskListPerfStats.listScanCount = 0;
  taskListPerfStats.listCacheHits = 0;

  const md = [
    '# 多清单缓存基准',
    '',
    '- [x] 主任务 A',
    '- [ ] 主任务 B',
    '  - [x] 子任务 B1',
    '  - [ ] 子任务 B2',
    '  ```js',
    '  const nested = 42;',
    '  ```',
    '',
    '普通段落',
    '',
    '- [ ] 第二清单 1',
    '- [ ] 第二清单 2',
    '- [x] 第二清单 3',
  ].join('\n');

  const parsed1 = parseDocument(md);
  const firstList = parsed1.doc.child(1);
  const secondList = parsed1.doc.child(3);
  assert.equal(firstList.type.name, 'bullet_list');
  assert.equal(secondList.type.name, 'bullet_list');

  const sub1 = inspectTaskListSubtree(firstList);
  const sub2 = inspectTaskListSubtree(secondList);

  assert.equal(taskListPerfStats.listScanCount, 2);
  assert.equal(taskListPerfStats.listCacheHits, 0);

  // First list has 1 root summary (2 tasks) + 1 nested list summary (2 tasks), 4 total task items, and 1 nested code_block
  assert.equal(sub1.lists.length, 2);
  assert.equal(sub1.lists[0].summary.total, 2);
  assert.equal(sub1.lists[0].summary.completed, 1);
  assert.equal(sub1.lists[1].summary.total, 2);
  assert.equal(sub1.items.length, 4);
  assert.equal(sub1.codeBlocks.length, 1);
  assert.equal(sub1.codeBlocks[0].node.textContent.trim(), 'const nested = 42;');

  // Verify relative charPos matches actual 'x' / ' ' in doc when shifted by list position!
  let list1Pos = 0;
  parsed1.doc.forEach((child, offset) => {
    if (child === firstList) list1Pos = offset;
  });
  for (const item of sub1.items) {
    const absChar = list1Pos + item.relCharPos;
    const ch = parsed1.doc.textBetween(absChar, absChar + 1);
    assert.equal(ch, item.checked ? 'x' : ' ');
  }

  // Prepend a heading block and edit only the middle paragraph: both lists preserve Node identity and hit WeakMap in O(1)!
  const prepended = parseDocument('## 新增前言导读章节').doc.child(0);
  const editedPara = parseDocument('普通段落已修改，两个任务列表节点引用完全不变。').doc.child(0);
  const nextDoc = parsed1.doc.type.create(null, [
    prepended,
    parsed1.doc.child(0),
    firstList,
    editedPara,
    secondList,
  ]);

  const scansBefore = taskListPerfStats.listScanCount;
  const hitsBefore = taskListPerfStats.listCacheHits;

  const hit1 = inspectTaskListSubtree(nextDoc.child(2));
  const hit2 = inspectTaskListSubtree(nextDoc.child(4));
  assert.equal(hit1, sub1);
  assert.equal(hit2, sub2);
  assert.equal(taskListPerfStats.listScanCount - scansBefore, 0, 'Zero rescans on unchanged list nodes');
  assert.equal(taskListPerfStats.listCacheHits - hitsBefore, 2, 'Both list nodes hit WeakMap cache');

  // Summary cache on inspectTaskListNode also returns identical object regardless of shifted position
  assert.equal(inspectTaskListNode(firstList, 10), inspectTaskListNode(firstList, 250));
});

test('v0.11.44 P1-1: stripCodeLineNumberPrefixes strips accidental pipe or tab gutter prefixes while leaving normal numeric code untouched', () => {
  const numberedPipe = ' 1 | const a = 1;\n 2 | const b = 2;\n10 | return a + b;';
  assert.equal(stripCodeLineNumberPrefixes(numberedPipe), 'const a = 1;\nconst b = 2;\nreturn a + b;');

  const numberedTab = '1\talpha()\n2\tbeta()';
  assert.equal(stripCodeLineNumberPrefixes(numberedTab), 'alpha()\nbeta()');

  const normalCode = 'const matrix = [\n  100,\n  200,\n];';
  assert.equal(stripCodeLineNumberPrefixes(normalCode), normalCode);
});

test('v0.11.44 P1-2: applyTableCellAffix wraps, strips, and skips blanks or placeholders cleanly', () => {
  assert.equal(isAffixEligibleTableCellText(''), false);
  assert.equal(isAffixEligibleTableCellText('   '), false);
  assert.equal(isAffixEligibleTableCellText('—'), false);
  assert.equal(isAffixEligibleTableCellText('--'), false);
  assert.equal(isAffixEligibleTableCellText('-'), false);
  assert.equal(isAffixEligibleTableCellText('98.5'), true);

  assert.equal(applyTableCellAffix('—', '￥', ''), null);
  assert.equal(applyTableCellAffix('1,280', '￥', '', 'wrap'), '￥1,280');
  assert.equal(applyTableCellAffix('￥1,280', '￥', '', 'wrap'), '￥1,280', 'Does not double-prefix already affixed cell in wrap mode');
  assert.equal(applyTableCellAffix('￥1,280', '￥', '', 'strip'), '1,280');
  assert.equal(applyTableCellAffix('98.5', '', '%', 'auto'), '98.5%');
  assert.equal(applyTableCellAffix('98.5%', '', '%', 'auto'), '98.5');
  assert.equal(applyTableCellAffix('120', '(', ' ms)', 'wrap'), '(120 ms)');
  assert.equal(hasTableCellAffix('(120 ms)', '(', ' ms)'), true);
  assert.equal(applyTableCellAffix('(120 ms)', '(', ' ms)', 'strip'), '120');
});

test('v0.11.44 Source bundle & contract audit: lazy-load boundary, 0.11.44 release note, code line-number persistence, table affix & outline fold-all wiring', async () => {
  const [inkletJs, richEditorJs, autoUpdaterCs] = await Promise.all([
    readFile(new URL('../src/inklet.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8'),
    readFile(new URL('../../native/AutoUpdater.cs', import.meta.url), 'utf8'),
  ]);

  assert.match(inkletJs, /import\('\.\/smart-paste\.js'\)/);
  assert.match(inkletJs, /import\('\.\/export-document\.js'\)/);
  assert.match(inkletJs, /import\('\.\/speech-reader\.js'\)/);
  assert.doesNotMatch(inkletJs, /^import\s+.*from\s+['"]\.\/source-editor\.js['"]/m);

  const topMatch = /\['0\.11\.44',\s*'([^']+)',\s*'2026-12-10'\]/.exec(inkletJs);
  assert.ok(topMatch, '0.11.44 release note present');
  assert.ok(topMatch[1].length >= 16 && topMatch[1].length <= 26, `Summary length ${topMatch[1].length} within 16..26`);

  assert.match(inkletJs, /outline-toggle-fold-all/);
  assert.match(inkletJs, /cmd:outline-toggle-fold-all/);
  assert.match(inkletJs, /table-affix-column/);
  assert.match(inkletJs, /cmd:table-affix-column/);
  assert.match(inkletJs, /cmd:code-toggle-linenos/);
  assert.match(richEditorJs, /codeBlockLineNumberOverrides/);
  assert.match(richEditorJs, /applyActiveTableColumnAffix/);
  assert.match(richEditorJs, /inspectTaskListSubtree/);
  assert.match(autoUpdaterCs, /CurrentAppVersion = "0\.11\.\d+"/);
});
