import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState, EditorSelection } from '@codemirror/state';
import { buildExportPageCss, resolveWordPageSection } from '../src/export-document.js';
import { extractEmbeddedImages } from '../src/embedded-images.js';
import { wrapSelectionWithPair, AUTO_PAIR_MAP } from '../src/source-editor.js';

test('P2-1: buildExportPageCss and resolveWordPageSection generate accurate @page rules and DOCX page sections', () => {
  const defaultCss = buildExportPageCss();
  assert.match(defaultCss, /@page\{size:A4 portrait;margin:18mm\}/);
  assert.equal(defaultCss.includes('@bottom-center'), false);

  const customCss = buildExportPageCss({
    pageSize: 'Letter',
    orientation: 'landscape',
    margins: 'narrow',
    headerAndFooter: true,
  });
  assert.match(customCss, /@page\{size:letter landscape;margin:12mm\}/);
  assert.match(customCss, /@bottom-center\{content:counter\(page\)/);

  const b5WideCss = buildExportPageCss({
    pageSize: 'B5',
    orientation: 'landscape',
    margins: 'wide',
  });
  assert.match(b5WideCss, /@page\{size:250mm 176mm;margin:25mm\}/);

  const wordPortrait = resolveWordPageSection({ pageSize: 'A4', orientation: 'portrait', margins: 'normal' });
  assert.equal(wordPortrait.size.width, 11906);
  assert.equal(wordPortrait.size.height, 16838);
  assert.equal(wordPortrait.size.orientation, 'portrait');
  assert.equal(wordPortrait.margin.top, 1020);

  const wordLandscape = resolveWordPageSection({ pageSize: 'A3', orientation: 'landscape', margins: 'wide' });
  assert.equal(wordLandscape.size.width, 23811);
  assert.equal(wordLandscape.size.height, 16838);
  assert.equal(wordLandscape.size.orientation, 'landscape');
  assert.equal(wordLandscape.margin.left, 1418);
});

test('P2-2: extractEmbeddedImages extracts Base64 data-URI images once per unique URI and rewrites Markdown cleanly', async () => {
  const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const source = [
    '# 内嵌图片提取验证',
    '',
    `![架构图](data:image/png;base64,${tinyPngBase64})`,
    '',
    '重复引用的同一张图片也只写入磁盘一次：',
    '',
    `![架构图副本](data:image/png;base64,${tinyPngBase64})`,
    '',
    '普通本地图片保持不变：',
    '',
    '![原有本地图](assets/existing.png)',
  ].join('\n');

  const importedCalls = [];
  const result = await extractEmbeddedImages(source, {
    folderMode: 'assets',
    importImage: async payload => {
      importedCalls.push(payload);
      return { path: `assets/hash_${importedCalls.length}.png` };
    },
  });

  assert.equal(importedCalls.length, 1);
  assert.equal(importedCalls[0].mime, 'image/png');
  assert.equal(importedCalls[0].folderMode, 'assets');
  assert.equal(result.extracted, 1);
  assert.equal(result.occurrences, 2);
  assert.equal(result.issues.length, 0);
  assert.equal(result.source.includes('data:image/png;base64,'), false);
  assert.match(result.source, /!\[架构图\]\(assets\/hash_1\.png\)/);
  assert.match(result.source, /!\[架构图副本\]\(assets\/hash_1\.png\)/);
  assert.match(result.source, /!\[原有本地图\]\(assets\/existing\.png\)/);
});

test('P2-3: wrapSelectionWithPair wraps non-empty selections in ASCII and CJK pairs while preserving inner selection', () => {
  assert.equal(AUTO_PAIR_MAP['('], ')');
  assert.equal(AUTO_PAIR_MAP['`'], '`');
  assert.equal(AUTO_PAIR_MAP['「'], '」');

  // Empty cursor returns null so normal typing proceeds untouched
  const emptyState = EditorState.create({
    doc: 'Hello Inklet',
    selection: EditorSelection.cursor(5),
  });
  assert.equal(wrapSelectionWithPair(emptyState, '*'), null);

  // Non-empty selection wraps with pair and keeps inner text selected for chaining (e.g. **bold**)
  const selectedState = EditorState.create({
    doc: 'Hello Inklet World',
    selection: EditorSelection.range(6, 12), // "Inklet"
  });
  const firstWrap = wrapSelectionWithPair(selectedState, '*');
  assert.ok(firstWrap);
  const afterFirst = selectedState.update(firstWrap).state;
  assert.equal(afterFirst.doc.toString(), 'Hello *Inklet* World');
  assert.equal(afterFirst.sliceDoc(afterFirst.selection.main.from, afterFirst.selection.main.to), 'Inklet');

  // Chaining a second '*' produces **Inklet**!
  const secondWrap = wrapSelectionWithPair(afterFirst, '*');
  const afterSecond = afterFirst.update(secondWrap).state;
  assert.equal(afterSecond.doc.toString(), 'Hello **Inklet** World');
  assert.equal(afterSecond.sliceDoc(afterSecond.selection.main.from, afterSecond.selection.main.to), 'Inklet');

  // CJK bracket pair wrapping
  const cjkWrap = wrapSelectionWithPair(selectedState, '「');
  const afterCjk = selectedState.update(cjkWrap).state;
  assert.equal(afterCjk.doc.toString(), 'Hello 「Inklet」 World');
});
