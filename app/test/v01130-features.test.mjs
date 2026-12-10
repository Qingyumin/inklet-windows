import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseDocument, fragmentTarget, inspectFragmentPreview, formatHighlightsAsMarkdown } from '../src/markdown.js';
import { normalizeLanguage, parseAnsiAndLogSpans, stripAnsiSequences, colorForClass } from '../src/code-highlighting.js';
import { getRenderCacheStats } from '../src/renderers.js';

test('v0.11.30 P0: renderers.js exposes bounded LRU cache stats and shared scrollRoot observer plumbing', async () => {
  const stats = getRenderCacheStats();
  assert.equal(stats.maxSize, 240);
  assert.equal(typeof stats.size, 'number');
  assert.equal(typeof stats.hits, 'number');
  assert.equal(typeof stats.misses, 'number');

  const renderersSrc = await readFile(new URL('../src/renderers.js', import.meta.url), 'utf8');
  assert.match(renderersSrc, /function sharedObserverFor\(root\)/);
  assert.match(renderersSrc, /function touchCache\(key, entry\)/);
});

test('v0.11.30 P1-1: fragmentTarget & inspectFragmentPreview resolve GitHub heading slugs, Chinese headings, and broken anchors', () => {
  const md = [
    '# 系统总览',
    '',
    '欢迎阅读系统总览引文段落，可通过 [跳转到底层架构](#底层架构与缓存策略) 预览下文。',
    '',
    '## 底层架构与缓存策略',
    '',
    '本节详细阐述视口优先 IntersectionObserver 调度器与 240 项真 LRU 缓存淘汰机制。',
    '',
    '### Duplicate Section',
    '',
    'First duplicate section body.',
    '',
    '### Duplicate Section',
    '',
    'Second duplicate section body.',
  ].join('\n');

  const parsed = parseDocument(md);
  const posCn = fragmentTarget(parsed.doc, '#底层架构与缓存策略');
  assert.ok(Number.isInteger(posCn) && posCn > 0);

  const previewCn = inspectFragmentPreview(parsed.doc, '#底层架构与缓存策略');
  assert.equal(previewCn.found, true);
  assert.equal(previewCn.badge, 'H2');
  assert.equal(previewCn.title, '底层架构与缓存策略');
  assert.match(previewCn.excerpt, /视口优先 IntersectionObserver 调度器/);

  const previewDup2 = inspectFragmentPreview(parsed.doc, '#duplicate-section-1');
  assert.equal(previewDup2.found, true);
  assert.equal(previewDup2.badge, 'H3');
  assert.match(previewDup2.excerpt, /Second duplicate section body/);

  const broken = inspectFragmentPreview(parsed.doc, '#不存在的锚点');
  assert.equal(broken.found, false);
  assert.match(broken.excerpt, /未找到页内锚点 #不存在的锚点/);
});

test('v0.11.30 P1-2: ANSI SGR escape sequences and plain log levels produce non-destructive spans and clean stripped copy', () => {
  assert.equal(normalizeLanguage('ansi'), 'ansi');
  assert.equal(normalizeLanguage('log'), 'ansi');
  assert.equal(normalizeLanguage('console'), 'ansi');
  assert.equal(normalizeLanguage('terminal'), 'ansi');

  const rawAnsi = '\x1b[1;32m[PASS]\x1b[0m Build succeeded in \x1b[36m412ms\x1b[0m\n\\x1b[31m[ERROR]\\x1b[0m Connection refused';
  const spans = parseAnsiAndLogSpans(rawAnsi);
  assert.ok(spans.some(s => s.className === 'ansi-escape-seq'));
  assert.ok(spans.some(s => s.className.includes('ansi-fg-green') && s.className.includes('ansi-bold')));
  assert.ok(spans.some(s => s.className.includes('ansi-fg-cyan')));
  assert.ok(spans.some(s => s.className.includes('ansi-fg-red')));

  const clean = stripAnsiSequences(rawAnsi);
  assert.equal(clean, '[PASS] Build succeeded in 412ms\n[ERROR] Connection refused');
  assert.equal(colorForClass('ansi-fg-red ansi-bold', {}), '#DC2626');
  assert.equal(colorForClass('ansi-fg-green', {}), '#16A34A');

  const plainLog = '2026-12-08 20:30:00 [INFO] Server ready\n2026-12-08 20:30:05 [ERROR] Disk full';
  const logSpans = parseAnsiAndLogSpans(plainLog);
  assert.ok(logSpans.some(s => s.className.includes('ansi-fg-green')));
  assert.ok(logSpans.some(s => s.className.includes('ansi-fg-red')));
});

test('v0.11.30 P1-3: formatHighlightsAsMarkdown groups reading highlights under nearest headings cleanly', () => {
  const source = [
    '前言导读核心观点句。',
    '',
    '# 第一章 启动性能',
    '',
    '首屏按需拆包降低了 32.2% 的脚本解析开销。',
    '',
    '## 1.2 视口优先渲染',
    '',
    '共享观察器优先水合当前视口内的流程图与数学公式。',
  ].join('\n');

  const hIntroFrom = source.indexOf('核心观点句');
  const h1From = source.indexOf('降低了 32.2%');
  const h2From = source.indexOf('优先水合当前视口');

  const md = formatHighlightsAsMarkdown({
    source,
    title: '架构白皮书.md',
    highlights: [
      { from: h2From, to: h2From + 16, color: 'green' },
      { from: hIntroFrom, to: hIntroFrom + 5, color: 'yellow' },
      { from: h1From, to: h1From + 15, color: 'blue' },
    ],
    colorLabels: { yellow: '明黄', green: '嫩绿', blue: '晴蓝' },
  });

  assert.match(md, /^# 架构白皮书 · 阅读高亮摘录/m);
  assert.match(md, /## 引言摘录[\s\S]*> 核心观点句 \*（明黄）\*/);
  assert.match(md, /## 第一章 启动性能[\s\S]*> 降低了 32\.2% 的脚本解析 \*（晴蓝）\*/);
  assert.match(md, /## 1\.2 视口优先渲染[\s\S]*> 优先水合当前视口内的流程图与数学 \*（嫩绿）\*/);
});
