import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { parseDocument, serializer, schema } from '../src/markdown.js';
import { sanitizeInlineHtmlStyle, normalizeInlineHtmlTagSpec } from '../src/html-tables.js';

const USER_BENCHMARK_DOC = process.env.INKLET_BENCHMARK_MD || path.join(os.homedir(), 'Downloads', 'MFG-BD-2024-失败用例与PRD预期对比及API入出参校验清单.md');

test('v0.11.64 P0: Safe inline HTML formatting tags (<span style>, <font color>, <b>, <u>, <mark>, <kbd>, <sub>, <sup>) parse, stack with backtick code, and round-trip losslessly', () => {
  const sample = [
    '* **核查结论**：<span style="color:#dc2626;background-color:#fee2e2;font-weight:700;padding:1px 5px;border-radius:3px;"><font color="#dc2626"><b>PRD 文档仍为 V1.6.4（尚未刷新）</b></font></span>；含嵌套 `<span` 原样代码与 <span style="color:#dc2626;background-color:#fee2e2;padding:0 3px;border-radius:3px;"><font color="#dc2626"><b>不新增 `data` 中间层</b></font></span>。',
    '',
    '| 用例 | 参数校验点 | 预期说明 |',
    '| :--- | :--- | :--- |',
    '| `API_1004` | <span style="color:#dc2626;background-color:#fee2e2;font-weight:700;padding:1px 5px;border-radius:3px;"><font color="#dc2626"><b>传合法键 "P"</b></font></span> | 支持 <mark>高亮</mark>、<kbd>Ctrl+F</kbd>、<u>下划线</u>、H<sub>2</sub>O、10<sup>3</sup> |',
  ].join('\n');

  const parsed = parseDocument(sample);

  // Zero leaked HTML tag strings in non-code text nodes
  const leaked = [];
  let redBadgeNodes = 0;
  let dataCodeHasRedMark = false;
  parsed.doc.descendants(node => {
    if (!node.isText) return;
    const isCode = node.marks.some(m => m.type.name === 'code');
    if (!isCode && /<\/?(span|font|b|mark|kbd|u|sub|sup)\b/i.test(node.text)) {
      leaked.push(node.text);
    }
    const redMarks = node.marks.filter(m => m.type.name === 'html_inline' && /#dc2626/i.test(m.attrs.style || ''));
    if (redMarks.length) redBadgeNodes++;
    if (node.text === 'data' && isCode && redMarks.length >= 2) {
      dataCodeHasRedMark = true;
    }
  });

  assert.deepEqual(leaked, [], 'no inline HTML tags leak as literal text');
  assert.ok(redBadgeNodes >= 4, 'expected red badge text nodes in bullet item and table cell');
  assert.equal(dataCodeHasRedMark, true, 'nested backtick `data` inside <span...><font...><b>...</b></font></span> retains both code and html_inline marks');

  // Every source run maps strictly to outside HTML tag attributes
  for (const run of parsed.runs) {
    assert.equal(sample.slice(run.from, run.to), run.text);
    const before = sample.slice(Math.max(0, run.from - 24), run.from);
    assert.equal(/style="[^"]*$/.test(before), false, `run "${run.text}" must not match inside style="..." attribute`);
  }

  // Round-trip serialization preserves all inline HTML badges and inner backticks
  const serialized = serializer.serialize(parsed.doc);
  assert.match(serialized, /<span style="color:#dc2626;background-color:#fee2e2;font-weight:700;padding:1px 5px;border-radius:3px"><font color="#dc2626"><b>PRD 文档仍为 V1\.6\.4（尚未刷新）<\/b><\/font><\/span>/);
  assert.match(serialized, /<span style="color:#dc2626;background-color:#fee2e2;padding:0 3px;border-radius:3px"><font color="#dc2626"><b>不新增 `data` 中间层<\/b><\/font><\/span>/);
});

test('v0.11.64 P0: Styled HTML <pre style="..."><code>...</code></pre> blocks parse as html_pre with rich inner spans while plain <pre><code> stays code_block', () => {
  const richPreSource = [
    '<p><b>请求示例（Request）</b></p>',
    '<pre style="background:#f8fafc;border:1px solid #cbd5e1;border-left:4px solid #dc2626;padding:12px;border-radius:6px;overflow-x:auto;line-height:1.55;"><code>POST /api/mfg-bd/actions/UpdateBomUsage',
    '{',
    '  <span style="color:#dc2626;background-color:#fee2e2;font-weight:700;padding:0 3px;border-radius:3px;"><font color="#dc2626"><b>"bomUsageCode": "P"</b></font></span>',
    '}</code></pre>',
    '',
    '<pre><code>const plain = 1;\n</code></pre>',
  ].join('\n');

  const parsed = parseDocument(richPreSource);
  const htmlPreNodes = [];
  const codeBlockNodes = [];
  parsed.doc.descendants(node => {
    if (node.type.name === 'html_pre') htmlPreNodes.push(node);
    if (node.type.name === 'code_block') codeBlockNodes.push(node);
  });

  assert.equal(htmlPreNodes.length, 1, 'styled <pre><code> parsed as html_pre');
  assert.equal(codeBlockNodes.length, 1, 'plain <pre><code> kept as code_block');
  assert.match(htmlPreNodes[0].attrs.style, /border-left:4px solid #dc2626/);

  let foundHighlightedJsonKey = false;
  htmlPreNodes[0].descendants(node => {
    if (node.isText && node.text === '"bomUsageCode": "P"') {
      const hasRed = node.marks.some(m => m.type.name === 'html_inline' && /#dc2626/i.test(m.attrs.style || ''));
      const hasBold = node.marks.some(m => (m.type.name === 'html_inline' && m.attrs.tag === 'b') || m.type.name === 'strong');
      foundHighlightedJsonKey = hasRed && hasBold;
    }
  });
  assert.equal(foundHighlightedJsonKey, true, 'inner <span><font><b> inside <pre><code> preserves red highlight and bold');

  const roundTripped = serializer.serialize(parsed.doc);
  const reparsed = parseDocument(roundTripped);
  let rePreCount = 0;
  reparsed.doc.descendants(n => { if (n.type.name === 'html_pre') rePreCount++; });
  assert.equal(rePreCount, 1, 'html_pre round-trips cleanly');
});

test('v0.11.64 Security: sanitizeInlineHtmlStyle and inline HTML parser strip XSS vectors, url(), position:fixed, and unknown/script tags', () => {
  assert.equal(sanitizeInlineHtmlStyle('position:fixed;inset:0;z-index:999999;background:url(https://attacker.invalid/pixel);color:#dc2626'), 'color:#dc2626');
  assert.equal(sanitizeInlineHtmlStyle('background-image:url(javascript:alert(1));width:expression(alert(1))'), '');
  assert.equal(normalizeInlineHtmlTagSpec('script', () => ''), null);

  const hostile = 'Safe <span onclick="alert(1)" style="position:fixed;inset:0;color:#dc2626"><b>Red</b></span> and <script>alert(1)</script> and List<String>.';
  const parsed = parseDocument(hostile);
  let fullText = '';
  let redStyle = null;
  parsed.doc.descendants(node => {
    if (!node.isText) return;
    fullText += node.text;
    for (const m of node.marks) {
      if (m.type.name === 'html_inline' && m.attrs.style) redStyle = m.attrs.style;
    }
  });
  assert.equal(redStyle, 'color:#dc2626', 'safe color retained while position:fixed and onclick stripped');
  assert.match(fullText, /<script>alert\(1\)<\/script>/, 'disallowed <script> stays harmless literal text');
  assert.match(fullText, /List<String>/, 'generic type angle brackets stay literal text');
});

test('v0.11.64 Benchmark: full MFG-BD-2024 document (when present locally) parses all 33 styled <pre> blocks and 284 badge runs with zero leaked tags and zero run drift', t => {
  if (!fs.existsSync(USER_BENCHMARK_DOC)) {
    t.skip('Local user benchmark document not present in public CI export');
    return;
  }
  const src = fs.readFileSync(USER_BENCHMARK_DOC, 'utf8');
  const parsed = parseDocument(src);

  let htmlPreCount = 0;
  let badgeTextNodes = 0;
  const leaked = [];
  parsed.doc.descendants(node => {
    if (node.type.name === 'html_pre') htmlPreCount++;
    if (!node.isText) return;
    if (node.marks.some(m => m.type.name === 'html_inline' && /#dc2626/i.test(m.attrs.style || ''))) {
      badgeTextNodes++;
    }
    if (!node.marks.some(m => m.type.name === 'code') && /<\/?(span|font|pre|b|strong|code|p)\b/i.test(node.text)) {
      leaked.push(node.text.slice(0, 80));
    }
  });

  assert.equal(htmlPreCount, 33, 'all 33 styled <pre><code> blocks parsed as html_pre');
  assert.equal(badgeTextNodes, 284, 'all 284 red-highlighted inline text runs parsed');
  assert.deepEqual(leaked, [], 'zero leaked HTML tags in rendered document');

  for (const run of parsed.runs) {
    assert.equal(src.slice(run.from, run.to), run.text);
  }
});

test('v0.11.64 Source contract: export-document.js and rich-share.js exclude pre.html-pre-block from plain code_block highlighting and support html_inline in Word export', async () => {
  const [exportJs, richShareJs, inkletCss] = await Promise.all([
    readFile(new URL('../src/export-document.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/rich-share.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/inklet.css', import.meta.url), 'utf8'),
  ]);

  assert.match(exportJs, /pre:not\(\.html-pre-block\) > code/);
  assert.match(exportJs, /applyHtmlInlineMarkToDocxOptions/);
  assert.match(exportJs, /kind === 'html_pre'/);
  assert.match(richShareJs, /pre:not\(\.html-pre-block\) > code/);
  assert.match(inkletCss, /\.ProseMirror pre\.html-pre-block/);
});
