import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  parseDocument,
  outlineOf,
  documentHeadings,
  outlinePerfStats,
  toggleMarkdownTaskDueDate,
  inspectInlineSemanticSpans,
  formatLocalIsoDate,
} from '../src/markdown.js';

test('v0.11.42 P0: outlineOf & documentHeadings use per-block WeakMap cache + prefix-sum section word aggregation', () => {
  outlinePerfStats.blockScanCount = 0;
  outlinePerfStats.blockCacheHits = 0;

  const md = [
    '# 第一章 总览',
    '',
    '这是第一章的导语段落，包含中文与 English tokens 测试统计。',
    '',
    '## 1.1 子章节细节',
    '',
    '子章节包含 42 个测试数字与说明。',
    '',
    '# 第二章 实践',
    '',
    '第二章独立段落，后续修改本段时第一章与 1.1 区块完全命中缓存。',
  ].join('\n');

  const parsedA = parseDocument(md);
  const headingsA1 = documentHeadings(parsedA.doc);
  assert.equal(headingsA1.length, 3);

  const outlineA1 = outlineOf(parsedA);
  assert.equal(outlineA1.length, 3);
  assert.ok(outlineA1[0].sectionWords >= outlineA1[1].sectionWords, 'H1 section words aggregate nested H2 section');
  assert.ok(outlineA1[1].sectionWords > 5);
  assert.ok(outlineA1[2].sectionWords > 5);
  assert.ok(outlineA1[0].sectionMinutes >= 1);

  const hitsBefore = outlinePerfStats.blockCacheHits;
  // Mutate only the last paragraph in Chapter 2 while preserving the first 5 top-level block Node instances
  const editedTail = parseDocument('第二章已更新，增加了更多示例内容与 2026 年度复盘结论。');
  const nextChildren = [];
  for (let i = 0; i < parsedA.doc.childCount - 1; i++) {
    nextChildren.push(parsedA.doc.child(i));
  }
  nextChildren.push(editedTail.doc.child(0));
  const nextDoc = parsedA.doc.type.create(null, nextChildren);
  const nextMd = md.replace('第二章独立段落，后续修改本段时第一章与 1.1 区块完全命中缓存。', '第二章已更新，增加了更多示例内容与 2026 年度复盘结论。');
  const nextParsed = { ...parseDocument(nextMd), doc: nextDoc };

  const outlineA2 = outlineOf(nextParsed);
  assert.ok(outlinePerfStats.blockCacheHits > hitsBefore, 'Unchanged blocks must hit blockHeadingsCache / blockWordStats');
  assert.equal(outlineA2[0].sectionWords, outlineA1[0].sectionWords, 'Unchanged Chapter 1 section word count stays identical');
  assert.equal(outlineA2[1].sectionWords, outlineA1[1].sectionWords, 'Unchanged 1.1 section word count stays identical');
  assert.notEqual(outlineA2[2].sectionWords, outlineA1[2].sectionWords, 'Edited Chapter 2 section word count updates');
});

test('v0.11.42 P1-3: toggleMarkdownTaskDueDate adds, updates, and removes 📅 YYYY-MM-DD tag while ignoring non-tasks and code fences', () => {
  const md = [
    '# 任务计划',
    '',
    '- [ ] 完成表格首列冻结升级',
    '  附带子行备注',
    '- [x] 整理历史归档 📅 2026-12-01',
    '- 普通无复选框列表项',
    '',
    '```markdown',
    '- [ ] 围栏代码里的假待办',
    '```',
  ].join('\n');

  // 1. Add due date on Task 1 (even when cursor sits on its indented continuation line!)
  const subLineCursor = md.indexOf('附带子行备注') + 2;
  const added = toggleMarkdownTaskDueDate(md, subLineCursor, '2026-12-10');
  assert.ok(added);
  assert.equal(added.action, 'added');
  assert.ok(added.source.includes('- [ ] 完成表格首列冻结升级 📅 2026-12-10\n  附带子行备注'));

  // 2. Toggle again with the same date removes the tag cleanly
  const task1Cursor = added.source.indexOf('完成表格首列冻结升级') + 3;
  const removed = toggleMarkdownTaskDueDate(added.source, task1Cursor, '2026-12-10');
  assert.ok(removed);
  assert.equal(removed.action, 'removed');
  assert.equal(removed.source, md);

  // 3. Toggle on a task with an older date updates it to today's date
  const task2Cursor = md.indexOf('整理历史归档') + 2;
  const updated = toggleMarkdownTaskDueDate(md, task2Cursor, '2026-12-10');
  assert.ok(updated);
  assert.equal(updated.action, 'updated');
  assert.ok(updated.source.includes('- [x] 整理历史归档 📅 2026-12-10'));
  assert.ok(!updated.source.includes('2026-12-01'));

  // 4. Plain bullet item and fenced code block return null
  assert.equal(toggleMarkdownTaskDueDate(md, md.indexOf('普通无复选框列表项') + 2, '2026-12-10'), null);
  assert.equal(toggleMarkdownTaskDueDate(md, md.indexOf('围栏代码里的假待办') + 2, '2026-12-10'), null);
  assert.match(formatLocalIsoDate(new Date(2026, 11, 10)), /^2026-12-10$/);
});

test('v0.11.42 P1-3: inspectInlineSemanticSpans detects 📅 YYYY-MM-DD due-date badges outside code blocks', () => {
  const md = [
    '- [ ] 提交发版验收 📅 2026-12-10',
    '- [ ] 行内代码 `📅 2026-12-10` 不应识别为徽章',
    '',
    '```text',
    '📅 2026-12-10',
    '```',
  ].join('\n');
  const parsed = parseDocument(md);
  const spans = inspectInlineSemanticSpans(parsed.doc);
  const dueMarks = spans.marks.filter(m => m.kind === 'due-date');
  assert.equal(dueMarks.length, 1);
  assert.equal(dueMarks[0].text, '2026-12-10');
});

test('v0.11.42 Source bundle & native contract audit: lazy-load invariant, image window sibling/rotate hooks, sticky first col & due-today wiring', async () => {
  const [inkletJs, tableViewportJs, nativeCs] = await Promise.all([
    readFile(new URL('../src/inklet.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/table-viewport.js', import.meta.url), 'utf8'),
    readFile(new URL('../../native/InkletApp.cs', import.meta.url), 'utf8'),
  ]);

  // Dynamic import lazy-loading boundaries MUST stay intact
  assert.match(inkletJs, /import\('\.\/smart-paste\.js'\)/);
  assert.match(inkletJs, /import\('\.\/export-document\.js'\)/);
  assert.match(inkletJs, /import\('\.\/speech-reader\.js'\)/);
  assert.doesNotMatch(inkletJs, /^import\s+.*from\s+['"]\.\/source-editor\.js['"]/m);

  // Release notes top version & 16..26 char constraint
  const topMatch = /\['0\.11\.42',\s*'([^']+)',\s*'2026-12-10'\]/.exec(inkletJs);
  assert.ok(topMatch, '0.11.42 release note present');
  assert.ok(topMatch[1].length >= 16 && topMatch[1].length <= 26, `Summary length ${topMatch[1].length} within 16..26`);

  // P0, P1-1, P1-2, P1-3 wiring checks
  assert.match(inkletJs, /__inkletOutlineStats/);
  assert.match(inkletJs, /cmd:table-freeze-col/);
  assert.match(inkletJs, /cmd:task-due-today/);
  assert.match(tableViewportJs, /stickyFirstCol/);
  assert.match(tableViewportJs, /scrolledX/);
  assert.match(nativeCs, /StepSibling/);
  assert.match(nativeCs, /Rotate90Clockwise/);
  assert.match(nativeCs, /command == "stepImageWindow"/);
  assert.match(nativeCs, /command == "rotateImageWindow"/);
});
