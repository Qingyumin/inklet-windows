import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { parseDocument, outlineOf, sourcePosition, prosePosition } from '../src/markdown.js';
import { normalizeLanguage, classifyDiffLines } from '../src/code-highlighting.js';
import { computeSubBlockLineRatio } from '../src/scroll-sync.js';
import { createWord } from '../src/export-document.js';

test('v0.11.28 P0: outlineOf WeakMap cache and O(log N) sourcePosition/prosePosition roundtrip on 100k+ char document', () => {
  const sections = [];
  for (let i = 1; i <= 200; i++) {
    sections.push(`## 第 ${i} 节 架构性能与大文档双向同步测试`);
    sections.push(`这是第 ${i} 节的正文段落，包含丰富的中文排版与内联 \`code_${i}\` 标记，用于验证十万字级文档的二分查找精度与低延迟表现。`.repeat(9));
  }
  const largeMd = sections.join('\n\n') + '\n';
  assert.ok(largeMd.length > 100000, `Expected >100k chars, got ${largeMd.length}`);

  const parsed = parseDocument(largeMd);
  const firstOutline = outlineOf(parsed);
  const secondOutline = outlineOf(parsed);
  assert.equal(firstOutline.length, 200);
  // WeakMap returns exact same array reference on repeated calls without re-traversing
  assert.equal(firstOutline, secondOutline);

  // Verify roundtrip accuracy across beginning, middle, and tail runs
  for (const probeRatio of [0.02, 0.25, 0.5, 0.78, 0.97]) {
    const targetOffset = Math.floor(largeMd.length * probeRatio);
    const pmPos = prosePosition(parsed, targetOffset);
    const backOffset = sourcePosition(parsed, pmPos);
    assert.ok(Math.abs(backOffset - targetOffset) <= 80, `Roundtrip drift too high: ${backOffset} vs ${targetOffset}`);
  }
});

test('v0.11.28 P0: computeSubBlockLineRatio calculates precise intra-block line ratio for long code blocks and tables', () => {
  const md = [
    '# 标题',
    '',
    '```javascript',
    ...Array.from({ length: 41 }, (_, i) => `const line_${i} = ${i};`),
    '```',
    '',
  ].join('\n');
  const blockFrom = md.indexOf('```javascript');
  const blockTo = md.lastIndexOf('```') + 3;
  const blockSlice = md.slice(blockFrom, blockTo);

  const firstLineIdx = md.indexOf('const line_0') - blockFrom;
  const midLineIdx = md.indexOf('const line_20') - blockFrom;
  const lastLineIdx = md.indexOf('const line_40') - blockFrom;

  const rStart = computeSubBlockLineRatio(blockSlice, firstLineIdx);
  const rMid = computeSubBlockLineRatio(blockSlice, midLineIdx);
  const rEnd = computeSubBlockLineRatio(blockSlice, lastLineIdx);

  assert.ok(rStart < 0.1, `Expected start ratio < 0.1, got ${rStart}`);
  assert.ok(rMid > 0.42 && rMid < 0.58, `Expected mid ratio ~0.5, got ${rMid}`);
  assert.ok(rEnd > 0.88, `Expected end ratio > 0.88, got ${rEnd}`);
});

test('v0.11.28 P1: diff / patch language normalization and line-level addition/deletion/hunk classification', () => {
  assert.equal(normalizeLanguage('diff'), 'diff');
  assert.equal(normalizeLanguage('patch'), 'diff');
  assert.equal(normalizeLanguage('gitdiff'), 'diff');
  assert.equal(normalizeLanguage('udiff {1-3}'), 'diff');

  const sampleDiff = [
    'diff --git a/src/app.js b/src/app.js',
    '--- a/src/app.js',
    '+++ b/src/app.js',
    '@@ -12,4 +12,5 @@ function boot() {',
    '   const ready = true;',
    '-  const legacy = true;',
    '+  const zeroFlash = true;',
    '+  return zeroFlash;',
  ].join('\n');

  const kinds = classifyDiffLines(sampleDiff);
  assert.deepEqual(kinds, [null, 'meta', 'meta', 'hunk', null, 'del', 'add', 'add']);
});

test('v0.11.28 P1: inklet.js lazy-loads rich-share.js so initial startup bundle excludes share-card runtime', async () => {
  const source = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /^import\s+\{[^}]*\}\s+from\s+['"]\.\/rich-share\.js['"]/m);
  assert.match(source, /import\(['"]\.\/rich-share\.js['"]\)/);
});

test('v0.11.28 P1: createWord renders reading highlight shading in DOCX when highlights are provided and omits when empty', async () => {
  const md = '# 导出高亮测试\n\n这是一段包含关键结论与次要说明的正文内容。\n';
  const parsed = parseDocument(md);
  const target = '关键结论';
  const from = md.indexOf(target);
  const to = from + target.length;
  const highlights = [{
    from,
    to,
    color: 'yellow',
    opacity: 0.42,
    proseFrom: prosePosition(parsed, from),
    proseTo: prosePosition(parsed, to),
  }];

  const withHlB64 = await createWord({
    title: '导出高亮测试',
    doc: parsed.doc,
    images: new Map(),
    graphics: new Map(),
    colors: {},
    highlights,
    pageOptions: { includeHighlights: true },
  });
  const zipWith = await JSZip.loadAsync(Buffer.from(withHlB64, 'base64'));
  const xmlWith = await zipWith.file('word/document.xml').async('string');
  assert.match(xmlWith, /w:shd[^>]*w:fill=/);

  const withoutHlB64 = await createWord({
    title: '导出高亮测试',
    doc: parsed.doc,
    images: new Map(),
    graphics: new Map(),
    colors: {},
    highlights,
    pageOptions: { includeHighlights: false },
  });
  const zipWithout = await JSZip.loadAsync(Buffer.from(withoutHlB64, 'base64'));
  const xmlWithout = await zipWithout.file('word/document.xml').async('string');
  assert.doesNotMatch(xmlWithout, /w:shd/);
});
