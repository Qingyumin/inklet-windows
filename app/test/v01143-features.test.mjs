import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseDocument,
  inspectInlineSemanticSpans,
  inlineSpansPerfStats,
  toggleMarkdownTaskListAll,
  toggleTableCellCodeWrap,
} from '../src/markdown.js';

test('v0.11.43 P0: inspectInlineSemanticSpans caches relative spans per top-level block via WeakMap and shifts positions accurately', () => {
  inlineSpansPerfStats.blockScanCount = 0;
  inlineSpansPerfStats.blockCacheHits = 0;

  const md = [
    '# 性能与行内语义测试',
    '',
    '第一段包含 ==重点标记== 与化学式 H~2~O 以及幂运算 x^2^ 和脚注引用[^fn1]。',
    '',
    '- [ ] 待办截止项 📅 2026-12-10',
    '',
    '```js',
    'const fake = "==notMark== ^notSup^ ~notSub~ 📅 2026-12-10 [^fn1]";',
    '```',
    '',
    '[^fn1]: 这是第一条脚注的完整定义说明。',
    '',
    '最后一段普通文本，后续仅修改此段落以验证前序顶层区块全部 O(1) 命中缓存。',
  ].join('\n');

  const parsed1 = parseDocument(md);
  const spans1 = inspectInlineSemanticSpans(parsed1.doc);

  assert.equal(spans1.definitions.size, 1);
  assert.equal(spans1.definitions.get('fn1')?.contentText, '这是第一条脚注的完整定义说明。');
  assert.equal(spans1.references.length, 1);
  assert.equal(spans1.references[0].id, 'fn1');
  assert.equal(parsed1.doc.textBetween(spans1.references[0].from, spans1.references[0].to), '[^fn1]');

  const byKind = Object.fromEntries(spans1.marks.map(m => [m.kind, m]));
  assert.equal(byKind.mark?.text, '重点标记');
  assert.equal(parsed1.doc.textBetween(byKind.mark.contentFrom, byKind.mark.contentTo), '重点标记');
  assert.equal(byKind.sub?.text, '2');
  assert.equal(byKind.sup?.text, '2');
  assert.equal(byKind['due-date']?.text, '2026-12-10');
  assert.equal(spans1.marks.length, 4, 'Code block content must not leak fake marks');

  // Prepend a longer paragraph at the top and keep existing middle blocks by Node identity
  // to verify both WeakMap cache hit AND dynamic +blockOffset shifting!
  const prependedBlock = parseDocument('新增导语区块，长度故意增加以偏移后续所有区块的绝对坐标！').doc.child(0);
  const editedLastBlock = parseDocument('最后一段已编辑，新增 ==第二处高亮== 验证增量扫描。').doc.child(0);
  const nextChildren = [prependedBlock];
  for (let i = 0; i < parsed1.doc.childCount - 1; i++) {
    nextChildren.push(parsed1.doc.child(i));
  }
  nextChildren.push(editedLastBlock);
  const nextDoc = parsed1.doc.type.create(null, nextChildren);

  const scansBefore = inlineSpansPerfStats.blockScanCount;
  const hitsBefore = inlineSpansPerfStats.blockCacheHits;
  const spans2 = inspectInlineSemanticSpans(nextDoc);

  const newScans = inlineSpansPerfStats.blockScanCount - scansBefore;
  const newHits = inlineSpansPerfStats.blockCacheHits - hitsBefore;
  assert.equal(newScans, 2, 'Only the 2 new/edited blocks are scanned');
  assert.equal(newHits, parsed1.doc.childCount - 1, 'All unchanged blocks hit blockInlineSpansCache in O(1)');

  const shiftDelta = prependedBlock.nodeSize;
  assert.equal(spans2.references[0].from, spans1.references[0].from + shiftDelta);
  assert.equal(nextDoc.textBetween(spans2.references[0].from, spans2.references[0].to), '[^fn1]');
  assert.equal(spans2.definitions.get('fn1')?.markerFrom, spans1.definitions.get('fn1').markerFrom + shiftDelta);
  const marks2 = spans2.marks.filter(m => m.kind === 'mark');
  assert.equal(marks2.length, 2);
  assert.equal(nextDoc.textBetween(marks2[0].contentFrom, marks2[0].contentTo), '重点标记');
  assert.equal(nextDoc.textBetween(marks2[1].contentFrom, marks2[1].contentTo), '第二处高亮');
});

test('v0.11.43 P1-1: toggleMarkdownTaskListAll checks all pending tasks or resets all when 100% completed, isolated per list block', () => {
  const md = [
    '# 迭代清单',
    '',
    '- [ ] 完成行内缓存',
    '  补充边界单测',
    '- [x] 完成表格代码列',
    '- [ ] 完成棋盘格背景',
    '',
    '分隔段落',
    '',
    '- [ ] 第二组独立任务不应被波及',
    '',
    '```markdown',
    '- [ ] 代码围栏内假任务',
    '```',
  ].join('\n');

  const cursorInFirstList = md.indexOf('补充边界单测') + 2;
  const step1 = toggleMarkdownTaskListAll(md, cursorInFirstList);
  assert.ok(step1);
  assert.equal(step1.checked, true);
  assert.equal(step1.count, 2);
  assert.equal(step1.total, 3);
  assert.ok(step1.source.includes('- [x] 完成行内缓存\n  补充边界单测\n- [x] 完成表格代码列\n- [x] 完成棋盘格背景'));
  assert.ok(step1.source.includes('- [ ] 第二组独立任务不应被波及'), 'Second task list stays untouched');
  assert.ok(step1.source.includes('```markdown\n- [ ] 代码围栏内假任务\n```'), 'Fenced code block stays untouched');

  // Toggle again when 3/3 are checked -> resets all 3 to unchecked
  const step2 = toggleMarkdownTaskListAll(step1.source, cursorInFirstList);
  assert.ok(step2);
  assert.equal(step2.checked, false);
  assert.equal(step2.count, 3);
  assert.equal(step2.total, 3);
  assert.ok(step2.source.includes('- [ ] 完成行内缓存\n  补充边界单测\n- [ ] 完成表格代码列\n- [ ] 完成棋盘格背景'));
});

test('v0.11.43 P1-2: toggleTableCellCodeWrap wraps, unwraps, skips placeholders, and escapes embedded backticks cleanly', () => {
  assert.equal(toggleTableCellCodeWrap(''), null);
  assert.equal(toggleTableCellCodeWrap('   '), null);
  assert.equal(toggleTableCellCodeWrap('—'), null);
  assert.equal(toggleTableCellCodeWrap('--'), null);
  assert.equal(toggleTableCellCodeWrap('-'), null);

  assert.equal(toggleTableCellCodeWrap('MATNR'), '`MATNR`');
  assert.equal(toggleTableCellCodeWrap('  order_id  '), '`order_id`');
  assert.equal(toggleTableCellCodeWrap('`MATNR`'), 'MATNR');
  assert.equal(toggleTableCellCodeWrap('a`b'), '``a`b``');
  assert.equal(toggleTableCellCodeWrap('``a`b``'), 'a`b');
});

test('v0.11.43 Source bundle & native contract audit: lazy-load boundary, backdrop cycling, task toggle-all & table code-column wiring', async () => {
  const [inkletJs, richEditorJs, nativeCs] = await Promise.all([
    readFile(new URL('../src/inklet.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8'),
    readFile(new URL('../../native/InkletApp.cs', import.meta.url), 'utf8'),
  ]);

  assert.match(inkletJs, /import\('\.\/smart-paste\.js'\)/);
  assert.match(inkletJs, /import\('\.\/export-document\.js'\)/);
  assert.match(inkletJs, /import\('\.\/speech-reader\.js'\)/);
  assert.doesNotMatch(inkletJs, /^import\s+.*from\s+['"]\.\/source-editor\.js['"]/m);

  const topMatch = /\['0\.11\.43',\s*'([^']+)',\s*'2026-12-10'\]/.exec(inkletJs);
  assert.ok(topMatch, '0.11.43 release note present');
  assert.ok(topMatch[1].length >= 16 && topMatch[1].length <= 26, `Summary length ${topMatch[1].length} within 16..26`);

  assert.match(inkletJs, /cmd:task-toggle-all/);
  assert.match(inkletJs, /cmd:table-code-column/);
  assert.match(inkletJs, /diagram-backdrop/);
  assert.match(richEditorJs, /toggleAllTaskListItems/);
  assert.match(richEditorJs, /toggleActiveTableColumnCodeWrap/);
  assert.match(nativeCs, /CycleBackdropMode/);
  assert.match(nativeCs, /command == "cycleImageWindowBackdrop"/);
  assert.match(nativeCs, /backdropMode = BackdropMode/);
});
