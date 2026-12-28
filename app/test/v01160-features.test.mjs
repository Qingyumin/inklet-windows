import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DocumentSession,
  minimalChange,
  restoreHighlights,
  serializeHighlights,
} from '../../core/document.mjs';
import {
  computeLineDiff,
} from '../../core/typography.mjs';
import {
  parseDocument,
  outlineOf,
  findParentHeadingForOffset,
  stepHighlightNavigationIndex,
  computeScrollbarMarkerTicks,
  formatWorkspaceHighlightsAsMarkdown,
} from '../src/markdown.js';

test('v0.11.55 P0: stepHighlightNavigationIndex sequentially navigates forward/backward with wrap-around across highlights and bookmarks', () => {
  const items = [
    { kind: 'bookmark', from: 15, to: 15, label: '前言书签' },
    { kind: 'highlight', from: 60, to: 85, color: 'yellow', note: '关键架构结论' },
    { kind: 'highlight', from: 140, to: 170, color: 'green', note: '延迟指标' },
  ];

  // From position 0, forward jumps to index 0 (15)
  const step1 = stepHighlightNavigationIndex(items, 0, 1);
  assert.equal(step1.index, 0);
  assert.equal(step1.item.from, 15);

  // From inside item 0 (15), forward jumps to index 1 (60)
  const step2 = stepHighlightNavigationIndex(items, 15, 1);
  assert.equal(step2.index, 1);
  assert.equal(step2.item.from, 60);

  // From after last item (200), forward wraps around to index 0 (15)
  const stepWrapNext = stepHighlightNavigationIndex(items, 200, 1);
  assert.equal(stepWrapNext.index, 0);

  // From position 15, backward wraps around to index 2 (140)
  const stepWrapPrev = stepHighlightNavigationIndex(items, 15, -1);
  assert.equal(stepWrapPrev.index, 2);
  assert.equal(stepWrapPrev.item.from, 140);
});

test('v0.11.56 P0: table cell highlights & notes preserve zero-drift when table rows are sorted or reordered even with duplicate cell text', () => {
  const beforeTable = [
    '# 性能基准表',
    '',
    '| 模块 | 状态 | 耗时 |',
    '| --- | --- | --- |',
    '| Zeta 模块 | 正常 | 45ms |',
    '| Alpha 模块 | 正常 | 12ms |',
    '| Beta 模块 | 异常 | 88ms |',
  ].join('\n');

  const session = new DocumentSession(beforeTable);
  const zetaStatusPos = beforeTable.indexOf('正常', beforeTable.indexOf('Zeta 模块'));
  const alphaStatusPos = beforeTable.indexOf('正常', beforeTable.indexOf('Alpha 模块'));
  const betaTimePos = beforeTable.indexOf('88ms');

  assert.ok(session.paint(zetaStatusPos, zetaStatusPos + 2, 'yellow', 0.3, 'Zeta 状态批注'));
  assert.ok(session.paint(alphaStatusPos, alphaStatusPos + 2, 'green', 0.3, 'Alpha 状态批注'));
  assert.ok(session.paint(betaTimePos, betaTimePos + 4, 'pink', 0.3, 'Beta 耗时告警'));
  assert.equal(session.highlights.length, 3);

  // Sort table ascending by first column: Alpha -> Beta -> Zeta
  const afterTable = [
    '# 性能基准表',
    '',
    '| 模块 | 状态 | 耗时 |',
    '| --- | --- | --- |',
    '| Alpha 模块 | 正常 | 12ms |',
    '| Beta 模块 | 异常 | 88ms |',
    '| Zeta 模块 | 正常 | 45ms |',
  ].join('\n');

  const diff = minimalChange(beforeTable, afterTable);
  session.replace(diff);

  assert.equal(session.highlights.length, 3);
  const newAlphaStatusPos = afterTable.indexOf('正常', afterTable.indexOf('Alpha 模块'));
  const newBetaTimePos = afterTable.indexOf('88ms');
  const newZetaStatusPos = afterTable.indexOf('正常', afterTable.indexOf('Zeta 模块'));

  const alphaHl = session.highlights.find(h => h.color === 'green');
  const betaHl = session.highlights.find(h => h.color === 'pink');
  const zetaHl = session.highlights.find(h => h.color === 'yellow');

  assert.ok(alphaHl, 'Alpha highlight preserved');
  assert.equal(alphaHl.from, newAlphaStatusPos);
  assert.equal(alphaHl.note, 'Alpha 状态批注');

  assert.ok(betaHl, 'Beta highlight preserved');
  assert.equal(betaHl.from, newBetaTimePos);
  assert.equal(betaHl.note, 'Beta 耗时告警');

  assert.ok(zetaHl, 'Zeta highlight preserved without colliding onto Alpha row');
  assert.equal(zetaHl.from, newZetaStatusPos);
  assert.equal(zetaHl.note, 'Zeta 状态批注');
});

test('v0.11.57 P0: findParentHeadingForOffset and computeScrollbarMarkerTicks map chapter badges and proportional scrollbar rail ticks', () => {
  const source = [
    '# 第一章 绪论',
    '',
    '绪论段落内容与第一处重点。',
    '',
    '## 1.1 核心架构',
    '',
    '核心架构详细说明与第二处重点标记。',
  ].join('\n');

  const headings = outlineOf(parseDocument(source));
  const pos1 = source.indexOf('第一处重点');
  const pos2 = source.indexOf('第二处重点标记');

  const h1 = findParentHeadingForOffset(headings, pos1);
  const h2 = findParentHeadingForOffset(headings, pos2);
  assert.equal(h1?.text, '第一章 绪论');
  assert.equal(h2?.text, '1.1 核心架构');

  const ticks = computeScrollbarMarkerTicks({
    sourceLength: source.length,
    highlights: [
      { from: pos1, to: pos1 + 5, color: 'yellow', note: '重点一' },
      { from: pos2, to: pos2 + 7, color: 'blue', note: '重点二' },
    ],
    bookmarks: [
      { from: pos2, line: 7, label: '架构书签' },
    ],
    headings,
  });

  assert.equal(ticks.length, 3);
  assert.equal(ticks[0].kind, 'highlight');
  assert.equal(ticks[0].chapter, '第一章 绪论');
  assert.ok(ticks[0].percent >= 1 && ticks[0].percent <= 99);
  assert.ok(ticks.some(t => t.kind === 'bookmark' && t.label === '架构书签' && t.chapter === '1.1 核心架构'));
});

test('v0.11.58 P0: computeLineDiff contextLines=0 changed-lines-only mode and snapshot highlight restoration preview', () => {
  const oldSnap = [
    '# 标题',
    '第一行不变',
    '第二行不变',
    '第三行旧内容：核心指标 99%',
    '第四行不变',
    '第五行不变',
  ].join('\n');
  const currentDoc = [
    '# 标题',
    '第一行不变',
    '第二行不变',
    '第三行新内容：核心指标 99%',
    '第四行不变',
    '第五行不变',
  ].join('\n');

  const diffWithCtx = computeLineDiff(oldSnap, currentDoc, 2);
  const diffOnlyChanges = computeLineDiff(oldSnap, currentDoc, 0);

  assert.ok(diffWithCtx.rows.some(r => r.type === 'equal'), 'contextLines=2 includes unchanged context rows');
  assert.equal(diffOnlyChanges.rows.filter(r => r.type === 'equal').length, 0, 'contextLines=0 omits all unchanged context rows');
  assert.equal(diffOnlyChanges.added, 1);
  assert.equal(diffOnlyChanges.removed, 1);

  const curSession = new DocumentSession(currentDoc);
  const metricPos = currentDoc.indexOf('核心指标 99%');
  curSession.paint(metricPos, metricPos + 8, 'yellow', 0.3, '关键 SLA 指标');
  const serialized = serializeHighlights(currentDoc, curSession.highlights);
  const restoredInOld = restoreHighlights(oldSnap, serialized);
  assert.equal(restoredInOld.highlights.length, 1);
  assert.equal(oldSnap.slice(restoredInOld.highlights[0].from, restoredInOld.highlights[0].to), '核心指标 99%');
  assert.equal(restoredInOld.highlights[0].note, '关键 SLA 指标');
});

test('v0.11.60 P0: formatWorkspaceHighlightsAsMarkdown aggregates highlights, notes, and bookmarks across multiple documents', () => {
  const doc1Source = '# 规范 A\n\n第一篇文档的核心规范条款。';
  const doc2Source = '# 设计 B\n\n## 2.1 接口\n\n第二篇文档的高可用接口契约。';

  const md = formatWorkspaceHighlightsAsMarkdown([
    {
      name: '规范A.md',
      path: 'C:/docs/规范A.md',
      source: doc1Source,
      headings: outlineOf(parseDocument(doc1Source)),
      highlights: [
        { from: doc1Source.indexOf('核心规范条款'), to: doc1Source.indexOf('核心规范条款') + 6, color: 'yellow', note: '必须遵守' },
      ],
      bookmarks: [
        { from: 0, line: 1, label: '开篇书签' },
      ],
    },
    {
      name: '设计B.md',
      path: 'C:/docs/设计B.md',
      source: doc2Source,
      headings: outlineOf(parseDocument(doc2Source)),
      highlights: [
        { from: doc2Source.indexOf('高可用接口契约'), to: doc2Source.indexOf('高可用接口契约') + 7, color: 'green', note: '幂等设计' },
      ],
      bookmarks: [],
    },
  ]);

  assert.match(md, /# 工作区跨文档高亮与批注汇总/);
  assert.match(md, /共收录 \*\*2\*\* 篇文档 · \*\*2\*\* 处荧光高亮 · \*\*1\*\* 处页内书签/);
  assert.match(md, /## 《规范A》/);
  assert.match(md, /开篇书签/);
  assert.match(md, /> 核心规范条款/);
  assert.match(md, /> \*\*批注\*\*：必须遵守/);
  assert.match(md, /## 《设计B》/);
  assert.match(md, /§ 2\.1 接口/);
  assert.match(md, /> 高可用接口契约/);
  assert.match(md, /> \*\*批注\*\*：幂等设计/);
});

test('v0.11.60 Source bundle & contract audit: release notes 0.11.55..0.11.60 (16..26 chars), AutoUpdater 0.11.60, interactive HTML Book reader & Workspace Marks Hub', async () => {
  const [inkletJs, exportDocJs, autoUpdaterCs] = await Promise.all([
    readFile(new URL('../src/inklet.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/export-document.js', import.meta.url), 'utf8'),
    readFile(new URL('../../native/AutoUpdater.cs', import.meta.url), 'utf8'),
  ]);

  for (const ver of ['0.11.55', '0.11.56', '0.11.57', '0.11.58', '0.11.59', '0.11.60', '0.11.61', '0.11.62', '0.11.63', '0.11.64', '0.11.65']) {
    const rx = new RegExp(`\\['${ver.replace(/\./g, '\\.')}',\\s*'([^']+)',\\s*'2026-12-(?:1[236]|23|28)'\\]`);
    const m = rx.exec(inkletJs);
    assert.ok(m, `${ver} release note present`);
    assert.ok(m[1].length >= 16 && m[1].length <= 26, `${ver} summary "${m[1]}" length ${m[1].length} within 16..26`);
  }

  assert.match(exportDocJs, /ink-reader-hl-bar/);
  assert.match(exportDocJs, /ink-hl-note-popover/);
  assert.match(inkletJs, /workspace-marks-dialog/);
  assert.match(inkletJs, /scrollbar-marker-rail/);
  assert.match(inkletJs, /snapshot-view-mode-btn/);
  assert.match(inkletJs, /\/inklet-dark\.png\?v=transparent-20261009/);
  assert.match(autoUpdaterCs, /CurrentAppVersion = "0\.11\.\d+"/);
});
