import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import {
  parseDocument,
  outlineOf,
  wordStatistics,
  detailedDocumentStatistics,
  prosePosition,
  sourcePosition,
} from '../src/markdown.js';

function assertStrictRunInvariants(source, parsed) {
  let prevSrcTo = 0;
  let prevProseEnd = 0;
  for (let i = 0; i < parsed.runs.length; i++) {
    const r = parsed.runs[i];
    assert.equal(
      source.slice(r.from, r.to),
      r.text,
      `run[${i}] slice mismatch at [${r.from}, ${r.to}]: expected ${JSON.stringify(r.text)}`,
    );
    assert.ok(r.from >= prevSrcTo, `run[${i}] source offset regressed: ${r.from} < ${prevSrcTo}`);
    assert.ok(r.position >= prevProseEnd, `run[${i}] prose offset regressed: ${r.position} < ${prevProseEnd}`);
    prevSrcTo = r.to;
    prevProseEnd = r.position + r.text.length;
  }
}

test('v0.11.65 P0: O(N) block/row-scoped run mapper preserves 1:1 slices across escaped pipes, HTML entities, inline HTML tags, and softbreaks', () => {
  const md = [
    '# 第一章 货物移动总览',
    '',
    '第一行包含 **加粗** 与 `MIGO_BAPI` 代码，',
    '第二行软换行继续，含实体 &amp; &lt;TAG&gt; &#39;quote&#39; 与 <span style="color:#d93025;font-weight:700">关键红字</span> 标记。',
    '',
    '| 字段编码 | 允许枚举值 | 校验说明 | 备注 |',
    '| :--- | :--- | :--- | :--- |',
    '| `BWART` | `101\\|102\\|103\\|105\\|106` | 移动类型分支 A\\|B\\|C 必填 | <span style="background:#fef7e0;color:#b06000">高频核心</span> 后接普通文本 |',
    '| `SOBKZ` | `E\\|K\\|O\\|Q\\|W` | 特殊库存 &amp; 寄售结算 \\| 订单库存 | 含 `code` 与 **bold** 混排 |',
    '| `KZBEW` | `B\\|F\\|L` | 采购订单\\|生产订单\\|交货单标识 | 末尾锚点测试 |',
    '',
    '> [!IMPORTANT] 注意事项',
    '> 引用块内部同样包含表格与行内样式：',
    '>',
    '> | 子项 | 表达式 |',
    '> | --- | --- |',
    '> | 规则一 | X\\|Y\\|Z 联合判定 |',
  ].join('\n');

  const parsed = parseDocument(md);
  assertStrictRunInvariants(md, parsed);

  const markerOffset = md.indexOf('末尾锚点测试');
  const prosePos = prosePosition(parsed, markerOffset);
  const roundTripOffset = sourcePosition(parsed, prosePos);
  assert.equal(roundTripOffset, markerOffset, 'sourcePosition <-> prosePosition round-trips exact char offset after escaped pipes & entities');
});

test('v0.11.65 P0: Synthetic 600k-char 120-table SRS document parses in < 500ms with 100% exact run slices', () => {
  const sections = [];
  for (let s = 1; s <= 120; s++) {
    const rows = [
      `## ${s}. 业务规则表与字段映射章节 ${s}`,
      '',
      `本节描述模块 \`MFG-INV-${String(s).padStart(4, '0')}\` 的核心过账控制逻辑、会计凭证联动及库存地点级校验规则，确保在高并发批次处理下数据严丝合缝。`,
      '',
      '| 序号 | 字段名 | 数据类型 | 取值范围 | 业务规则详细描述 |',
      '| --- | --- | --- | --- | --- |',
    ];
    for (let r = 1; r <= 36; r++) {
      rows.push(
        `| ${r} | \`MAT_FIELD_${s}_${r}\` | \`VARCHAR(32)\` | \`101\\|102\\|261\\|311\` | 当工厂等于 \`5461\` 且移动标识满足条件 ${s}.${r} 时，执行批次特征与评估类型联动检查并记录审计轨迹说明文本。 |`,
      );
    }
    rows.push('');
    sections.push(rows.join('\n'));
  }
  const bigMd = sections.join('\n');
  assert.ok(bigMd.length >= 550000, `synthetic doc size ${bigMd.length} >= 550k chars`);

  const t0 = performance.now();
  const parsed = parseDocument(bigMd);
  const parseMs = performance.now() - t0;

  const t1 = performance.now();
  const outline = outlineOf(parsed);
  const outlineMs = performance.now() - t1;

  const t2 = performance.now();
  const stats = wordStatistics(parsed.doc);
  const detail = detailedDocumentStatistics(bigMd, parsed.doc);
  const statsMs = performance.now() - t2;

  assert.ok(parseMs < 500, `expected 600k-char 120-table parseDocument < 500ms, got ${parseMs.toFixed(1)}ms`);
  assert.ok(outlineMs < 80, `expected outlineOf < 80ms, got ${outlineMs.toFixed(1)}ms`);
  assert.ok(statsMs < 50, `expected word+detail stats < 50ms, got ${statsMs.toFixed(1)}ms`);
  assert.equal(outline.length, 120);
  assert.equal(detail.tables, 120);
  assert.ok(stats.total > 200000);
  assertStrictRunInvariants(bigMd, parsed);
});

test('v0.11.65 Real-world benchmark: optional external 950k+ char Markdown file parses in < 600ms with zero slice drift', async t => {
  const benchPath = process.env.INKLET_LARGE_BENCH_FILE || '';
  if (!benchPath || !existsSync(benchPath)) {
    t.skip('Set INKLET_LARGE_BENCH_FILE to run optional external large-file benchmark');
    return;
  }
  const raw = await readFile(benchPath, 'utf8');
  const source = raw.replace(/\r\n/g, '\n');

  const t0 = performance.now();
  const parsed = parseDocument(source);
  const parseMs = performance.now() - t0;

  const t1 = performance.now();
  const outline = outlineOf(parsed);
  const outlineMs = performance.now() - t1;

  const t2 = performance.now();
  const ws = wordStatistics(parsed.doc);
  const ds = detailedDocumentStatistics(source, parsed.doc);
  const statsMs = performance.now() - t2;

  assert.ok(parseMs < 600, `expected external large-file parseDocument < 600ms, got ${parseMs.toFixed(2)}ms`);
  assert.ok(outlineMs < 80, `expected outlineOf < 80ms, got ${outlineMs.toFixed(2)}ms`);
  assert.ok(statsMs < 50, `expected stats < 50ms, got ${statsMs.toFixed(2)}ms`);
  assert.ok(outline.length > 0 && ds.tables > 0 && ws.total > 0);
  assertStrictRunInvariants(source, parsed);
});

test('v0.11.65 Architecture contract: split static/table decorations, fast placeholder col count, batched fitColumns, and Fast GZip snapshots', async () => {
  const [richEditorJs, tableViewportJs, openHistoryCs] = await Promise.all([
    readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/table-viewport.js', import.meta.url), 'utf8'),
    readFile(new URL('../../native/OpenHistory.cs', import.meta.url), 'utf8'),
  ]);

  assert.match(richEditorJs, /staticDecorationCache/);
  assert.match(richEditorJs, /refreshTables\(\)/);
  assert.match(richEditorJs, /buildTableDecorations\(/);
  assert.match(tableViewportJs, /fastTableColumnCount\(/);
  assert.match(tableViewportJs, /fitColumnsBatch\(/);
  assert.match(tableViewportJs, /this\.editor\.refreshTables/);
  assert.match(openHistoryCs, /CompressionLevel\.Fastest/);
  assert.match(openHistoryCs, /HasAnySnapshot\(/);
});
