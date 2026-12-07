import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMarkdownTypography, computeLineDiff } from './typography.mjs';

test('formatMarkdownTypography spaces CJK and Latin/numbers cleanly while preserving punctuation', () => {
  const input = '##第一章\n在Windows11系统中使用Inklet阅读Markdown文档，提升98%效率。\n-支持GFM表格\n';
  const result = formatMarkdownTypography(input);
  assert.equal(result.changed, true);
  assert.equal(
    result.text,
    '## 第一章\n在 Windows11 系统中使用 Inklet 阅读 Markdown 文档，提升 98% 效率。\n- 支持 GFM 表格\n'
  );
});

test('formatMarkdownTypography strictly protects YAML frontmatter, code fences, inline code, math, and URLs', () => {
  const input = [
    '---',
    'title: 中文Title不加空格',
    'tags: [Vue3框架, Node20]',
    '---',
    '',
    '行内代码 `const 变量a = 123` 与公式 $E=mc^2+能量$ 不受影响。',
    '链接 [访问GitHub仓库](https://github.com/Qingyumin/中文路径NoSpace) 仅美化标题。',
    '',
    '```js',
    'const 中文变量Name = "测试Value123";',
    '```',
    '',
    '$$',
    '\\text{中文Math123} = x_1 + y_2',
    '$$',
  ].join('\n');

  const result = formatMarkdownTypography(input);
  assert.ok(result.text.includes('title: 中文Title不加空格'));
  assert.ok(result.text.includes('`const 变量a = 123`'));
  assert.ok(result.text.includes('$E=mc^2+能量$'));
  assert.ok(result.text.includes('[访问 GitHub 仓库](https://github.com/Qingyumin/中文路径NoSpace)'));
  assert.ok(result.text.includes('const 中文变量Name = "测试Value123";'));
  assert.ok(result.text.includes('\\text{中文Math123} = x_1 + y_2'));
});

test('computeLineDiff computes compact contextual hunks accurately', () => {
  const oldDoc = '# 标题\n第一段保持不变\n旧的第二段\n结尾不变';
  const newDoc = '# 标题\n第一段保持不变\n新的第二段\n新增第三段\n结尾不变';
  const diff = computeLineDiff(oldDoc, newDoc, 1);
  assert.equal(diff.identical, false);
  assert.equal(diff.removed, 1);
  assert.equal(diff.added, 2);
  assert.ok(diff.rows.some(r => r.type === 'remove' && r.text === '旧的第二段'));
  assert.ok(diff.rows.some(r => r.type === 'add' && r.text === '新增第三段'));
});
