import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseDocument, parseImageLayout, formatImageLayout } from '../src/markdown.js';
import { parseCodeFenceMeta, normalizeLanguage, replaceCodeFenceLanguage } from '../src/code-highlighting.js';
import { profile, selectSampleRows, LARGE_TABLE_SAMPLE_THRESHOLD } from '../src/table-layout.js';
import { computeTableColumnStatsFromNode } from '../src/rich-editor.js';
import { TableMap } from 'prosemirror-tables';

test('v0.11.32 P0: selectSampleRows stratified sampling and profile() + computeTableColumnStatsFromNode WeakMap memoization on 550-row table', () => {
  const smallRows = selectSampleRows(120);
  assert.equal(smallRows.length, 120);

  const sampled = selectSampleRows(600);
  assert.ok(sampled.length < 200, `Expected stratified sample < 200 rows, got ${sampled.length}`);
  assert.equal(sampled[0], 0);
  assert.equal(sampled[sampled.length - 1], 599);
  assert.ok(LARGE_TABLE_SAMPLE_THRESHOLD >= 350);

  const lines = [
    '| 模块编号 | 服务名称与长描述说明 | 请求量 | 耗时(ms) |',
    '| :--- | :--- | ---: | ---: |',
  ];
  for (let i = 1; i <= 550; i++) {
    lines.push(`| M-${String(i).padStart(4, '0')} | 核心单文档渲染管线组件节点_${i} | ${i * 10} | ${(i * 1.5).toFixed(1)} |`);
  }
  const parsed = parseDocument(lines.join('\n'));
  const tableNode = parsed.doc.child(0);
  assert.equal(tableNode.type.name, 'table');
  assert.equal(tableNode.childCount, 551);

  const t0 = performance.now();
  const prof1 = profile(tableNode);
  const firstProfileMs = performance.now() - t0;
  const t1 = performance.now();
  const prof2 = profile(tableNode);
  const cachedProfileMs = performance.now() - t1;

  assert.strictEqual(prof1, prof2, 'profile(tableNode) returns WeakMap cached object');
  assert.equal(prof1.length, 4);
  assert.equal(prof1[0].sampledRows, sampled.length < 551 ? selectSampleRows(551).length : 551);
  assert.ok(firstProfileMs < 150, `Stratified profile on 550 rows should be <150ms, took ${firstProfileMs.toFixed(2)}ms`);
  assert.ok(cachedProfileMs < 1, `Cached profile lookup should be <1ms, took ${cachedProfileMs.toFixed(3)}ms`);

  const map = TableMap.get(tableNode);
  const s0 = performance.now();
  const colStats1 = computeTableColumnStatsFromNode(tableNode, 2, map);
  const firstStatsMs = performance.now() - s0;
  const s1 = performance.now();
  const colStats2 = computeTableColumnStatsFromNode(tableNode, 2, map);
  const cachedStatsMs = performance.now() - s1;

  assert.strictEqual(colStats1, colStats2, 'computeTableColumnStatsFromNode returns WeakMap cached stats');
  assert.equal(colStats1.count, 550);
  assert.equal(colStats1.min, 10);
  assert.equal(colStats1.max, 5500);
  assert.equal(colStats1.sum, (10 + 5500) * 550 / 2);
  assert.ok(firstStatsMs < 120, `First 550-row column stats scan <120ms, took ${firstStatsMs.toFixed(2)}ms`);
  assert.ok(cachedStatsMs < 1, `Cached column stats lookup <1ms, took ${cachedStatsMs.toFixed(3)}ms`);
});

test('v0.11.32 P1-1: parseCodeFenceMeta supports {1,3-5}, hl=1,3-5, lines="2, 4..6", reversed ranges, and preserves language switching', () => {
  const m1 = parseCodeFenceMeta('js {1,3-5} title="app.js"');
  assert.equal(m1.language, 'javascript');
  assert.equal(m1.title, 'app.js');
  assert.deepEqual([...m1.highlightedLines].sort((a, b) => a - b), [1, 3, 4, 5]);

  const m2 = parseCodeFenceMeta('python hl=2,6-4 linenos');
  assert.equal(m2.language, 'python');
  assert.equal(m2.showLineNumbers, true);
  assert.deepEqual([...m2.highlightedLines].sort((a, b) => a - b), [2, 4, 5, 6]);

  const m3 = parseCodeFenceMeta('ts lines="1, 3..5" title=\'core.ts\'');
  assert.equal(m3.language, 'typescript');
  assert.equal(m3.title, 'core.ts');
  assert.deepEqual([...m3.highlightedLines].sort((a, b) => a - b), [1, 3, 4, 5]);

  const mBare = parseCodeFenceMeta('hl=1,3');
  assert.equal(mBare.language, 'plaintext');
  assert.equal(normalizeLanguage('lines=2-4'), 'plaintext');
  assert.deepEqual([...mBare.highlightedLines].sort((a, b) => a - b), [1, 3]);

  assert.equal(replaceCodeFenceLanguage('hl=1,3', 'rust'), 'rust hl=1,3');
  assert.equal(replaceCodeFenceLanguage('python hl=2,4-6 title="demo.py"', 'go'), 'go hl=2,4-6 title="demo.py"');
});

test('v0.11.32 P1-2: parseImageLayout and formatImageLayout support 25%, 50%, 75%, 80%, and 100% widths', () => {
  const layout25 = parseImageLayout('架构缩略图 #w=25&align=left');
  assert.equal(layout25.customized, true);
  assert.equal(layout25.width, 25);
  assert.equal(layout25.align, 'left');
  assert.equal(layout25.cleanTitle, '架构缩略图');

  const formatted25 = formatImageLayout('示意图', { width: 25, align: 'center' });
  assert.equal(formatted25, '示意图 #w=25&align=center');

  const formatted75 = formatImageLayout(formatted25, { width: 75, align: 'right' });
  assert.equal(formatted75, '示意图 #w=75&align=right');

  const formattedDefault = formatImageLayout(formatted75, { width: 80, align: 'center' });
  assert.equal(formattedDefault, '示意图');
});

test('v0.11.32 releaseNotes entry length & CSS sticky code toolbar / 25% image selector invariants', async () => {
  const inkletJs = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  const match = /\['0\.11\.32',\s*'([^']+)',\s*'(\d{4}-\d{2}-\d{2})'\]/.exec(inkletJs);
  assert.ok(match, 'inklet.js contains 0.11.32 releaseNotes entry');
  const summary = match[1];
  assert.ok(summary.length >= 16 && summary.length <= 26, `0.11.32 summary length must be 16..26, got ${summary.length}: "${summary}"`);

  const css = await readFile(new URL('../src/inklet.css', import.meta.url), 'utf8');
  assert.match(css, /\.rich-pane\s+\.document-image\[data-image-width="25"\]/);
  assert.match(css, /\.code-block-shell:not\(\.code-block-collapsed\)\s*>\s*\.code-block-toolbar[\s\S]*?position:\s*sticky/);
});
