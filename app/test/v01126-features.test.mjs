import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInteractiveHtmlDocument } from '../src/export-document.js';
import { rankCommandPaletteItems } from '../src/command-palette.js';
import { commandFromEvent } from '../../core/shortcuts.mjs';

test('v0.11.26: buildInteractiveHtmlDocument generates self-contained book reader shell with TOC, search, and 3 themes', () => {
  const html = buildInteractiveHtmlDocument({
    title: '架构白皮书 <2026>',
    sanitized: '<h1 id="ch-1">第一章 导言</h1><p>正文内容。</p><h2 id="ch-1-1">1.1 背景</h2><p>细节描述。</p>',
    headings: [
      { id: 'ch-1', level: 1, text: '第一章 导言' },
      { id: 'ch-1-1', level: 2, text: '1.1 背景' },
    ],
    pageCss: '@page{size:A4 portrait;margin:18mm}',
    customFonts: '',
  });

  assert.match(html, /<title>架构白皮书 &lt;2026&gt;<\/title>/);
  assert.match(html, /script-src 'unsafe-inline'/);
  assert.match(html, /id="ink-reader-toc"/);
  assert.match(html, /id="ink-toc-filter"/);
  assert.match(html, /id="ink-doc-search"/);
  assert.match(html, /data-theme-pick="paper"/);
  assert.match(html, /data-theme-pick="sepia"/);
  assert.match(html, /data-theme-pick="dark"/);
  assert.match(html, /href="#ch-1-1"/);
});

test('v0.11.26: rankCommandPaletteItems supports @ mark jump prefix and prioritizes highlight marks over headings', () => {
  const items = [
    { id: 'cmd:save', category: '文件与目录', label: '保存文档', keywords: 'save' },
    { id: 'heading:0', category: '大纲跳转', label: 'H1 · 预算清单', keywords: '预算清单' },
    { id: 'mark:m1', category: '标记跳转', label: '[淡黄] 预算清单重点', keywords: 'mark yellow 预算清单' },
    { id: 'mark:m2', category: '标记跳转', label: '[青绿] 性能指标', keywords: 'mark green 性能指标' },
  ];

  // Empty query hides both 大纲跳转 and 标记跳转 so command list stays clean
  const defaultList = rankCommandPaletteItems(items, '');
  assert.deepEqual(defaultList.map(x => x.id), ['cmd:save']);

  // Bare `@` lists highlight marks first, then headings, excluding regular commands
  const bareAt = rankCommandPaletteItems(items, '@');
  assert.equal(bareAt[0].id, 'mark:m1');
  assert.equal(bareAt[1].id, 'mark:m2');
  assert.equal(bareAt[2].id, 'heading:0');
  assert.equal(bareAt.some(x => x.id === 'cmd:save'), false);

  // `@预算` ranks highlight mark above same-text heading
  const filteredAt = rankCommandPaletteItems(items, '@预算');
  assert.equal(filteredAt[0].id, 'mark:m1');
  assert.equal(filteredAt[1].id, 'heading:0');
});

test('v0.11.26: Ctrl+Shift+F maps to format-typography shortcut command', () => {
  const cmd = commandFromEvent({
    ctrlKey: true,
    metaKey: false,
    shiftKey: true,
    altKey: false,
    key: 'F',
    code: 'KeyF',
    isComposing: false,
  });
  assert.equal(cmd, 'format-typography');
});
