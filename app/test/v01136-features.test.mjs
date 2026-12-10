import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { selectWindowedSearchMatches } from '../src/search-engine.js';
import { parseDocument, serializeTableRows } from '../src/markdown.js';
import { parseCodeFenceMeta, normalizeLanguage, replaceCodeFenceLanguage } from '../src/code-highlighting.js';

test('v0.11.36 P0: selectWindowedSearchMatches binary-searches viewport window and always preserves offscreen selected match', () => {
  const matches = [];
  for (let i = 0; i < 1200; i++) {
    matches.push({ from: i * 100, to: i * 100 + 6 });
  }

  // Below threshold: returns all matches with current flag marked
  const small = selectWindowedSearchMatches(matches.slice(0, 80), {
    windowFrom: 200,
    windowTo: 800,
    selectedIndex: 75,
    threshold: 160,
  });
  assert.equal(small.length, 80);
  assert.equal(small[75].current, true);
  assert.equal(small[0].current, undefined);

  // Above threshold with offscreen selectedIndex (#950 at pos 95000) while viewing [20000, 22500]
  const windowed = selectWindowedSearchMatches(matches, {
    windowFrom: 20000,
    windowTo: 22500,
    selectedIndex: 950,
    threshold: 160,
    maxDecorated: 320,
  });
  // Matches overlapping [20000, 22500]: 200..224 (25 matches) + #950 offscreen = 26 matches
  assert.equal(windowed.length, 26);
  assert.equal(windowed[0].from, 20000);
  assert.equal(windowed[24].from, 22400);
  const current = windowed.find(m => m.current);
  assert.ok(current, 'offscreen active match is included');
  assert.equal(current.from, 95000);

  // When selectedIndex is inside the window, it is marked in-place without duplication
  const inWin = selectWindowedSearchMatches(matches, {
    windowFrom: 50000,
    windowTo: 51000,
    selectedIndex: 505,
    threshold: 160,
    maxDecorated: 320,
  });
  assert.equal(inWin.length, 10);
  assert.equal(inWin.filter(m => m.current).length, 1);
  assert.equal(inWin.find(m => m.current).from, 50500);

  // Honors maxDecorated cap while still keeping offscreen selectedIndex
  const capped = selectWindowedSearchMatches(matches, {
    windowFrom: 0,
    windowTo: 90000,
    selectedIndex: 1150,
    threshold: 160,
    maxDecorated: 50,
  });
  assert.equal(capped.length, 50);
  assert.equal(capped[capped.length - 1].from, 115000);
  assert.equal(capped[capped.length - 1].current, true);
});

test('v0.11.36 P1-2: serializeTableRows extracts single row or multi-row selection as clean TSV', () => {
  const parsed = parseDocument([
    '| 模块 | 延迟 | 负责人 |',
    '| :--- | ---: | :---: |',
    '| 检索分窗 | 1.2ms | 林墨 |',
    '| 大纲联动 | 0.8ms | 苏砚 |',
    '| 表格复行 | 0.5ms | 周行 |',
  ].join('\n'));
  const tableNode = parsed.doc.firstChild;
  assert.equal(tableNode.type.name, 'table');

  assert.equal(serializeTableRows(tableNode, [1]), '检索分窗\t1.2ms\t林墨');
  assert.equal(serializeTableRows(tableNode, [3, 1]), '检索分窗\t1.2ms\t林墨\n表格复行\t0.5ms\t周行');
  assert.equal(serializeTableRows(tableNode, [0]), '模块\t延迟\t负责人');
  assert.equal(serializeTableRows(tableNode, [99, -1]), '');
});

test('v0.11.36 P1-3: parseCodeFenceMeta, normalizeLanguage & replaceCodeFenceLanguage support wrap / softwrap / nowrap metadata cleanly', () => {
  const metaWrap = parseCodeFenceMeta('json wrap title="payload.json"');
  assert.equal(metaWrap.language, 'json');
  assert.equal(metaWrap.softWrap, true);
  assert.equal(metaWrap.title, 'payload.json');

  const metaSoftWrap = parseCodeFenceMeta('markdown {softwrap} linenos');
  assert.equal(metaSoftWrap.language, 'markdown');
  assert.equal(metaSoftWrap.softWrap, true);
  assert.equal(metaSoftWrap.showLineNumbers, true);

  const metaNoWrap = parseCodeFenceMeta('ts nowrap {2-4}');
  assert.equal(metaNoWrap.language, 'typescript');
  assert.equal(metaNoWrap.softWrap, false);
  assert.deepEqual([...metaNoWrap.highlightedLines], [2, 3, 4]);

  const metaPlainWrap = parseCodeFenceMeta('wrap');
  assert.equal(metaPlainWrap.language, 'plaintext');
  assert.equal(metaPlainWrap.softWrap, true);

  const metaDefault = parseCodeFenceMeta('python title="wrap-helper.py"');
  assert.equal(metaDefault.language, 'python');
  assert.equal(metaDefault.softWrap, null);

  assert.equal(normalizeLanguage('wrap'), 'plaintext');
  assert.equal(normalizeLanguage('nowrap'), 'plaintext');
  assert.equal(replaceCodeFenceLanguage('wrap', 'yaml'), 'yaml wrap');
  assert.equal(replaceCodeFenceLanguage('json wrap title="a.json"', 'yaml'), 'yaml wrap title="a.json"');
});

test('v0.11.36 source invariants: windowed search, source foldAllBlocks/unfoldAllBlocks, table-copy-row & table-duplicate-row, wrap override memory, inline code Alt+Click copy & 0.11.36 summary length', async () => {
  const richSrc = await readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8');
  assert.match(richSrc, /visibleSourceWindow\s*\(/, 'RichEditor implements visibleSourceWindow');
  assert.match(richSrc, /scheduleSearchWindowRefresh\s*\(/, 'RichEditor implements scheduleSearchWindowRefresh');
  assert.match(richSrc, /exportActiveTableRow\s*\(/, 'RichEditor implements exportActiveTableRow');
  assert.match(richSrc, /duplicateActiveTableRow\s*\(/, 'RichEditor implements duplicateActiveTableRow');
  assert.match(richSrc, /codeBlockWrapOverrides/, 'RichEditor persists per-block softWrap overrides');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/source-editor\.js['"]/, 'RichEditor keeps source-editor lazy');
  assert.doesNotMatch(richSrc, /from\s+['"]\.\/export-document\.js['"]/, 'RichEditor keeps export-document lazy');

  const srcEditor = await readFile(new URL('../src/source-editor.js', import.meta.url), 'utf8');
  assert.match(srcEditor, /foldAllBlocks\s*\(/, 'SourceEditor implements foldAllBlocks');
  assert.match(srcEditor, /unfoldAllBlocks\s*\(/, 'SourceEditor implements unfoldAllBlocks');
  assert.match(srcEditor, /selectWindowedSearchMatches\s*\(/, 'SourceEditor uses selectWindowedSearchMatches');

  const inkletSrc = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  assert.match(inkletSrc, /table-copy-row/, 'inklet.js wires table-copy-row');
  assert.match(inkletSrc, /table-duplicate-row/, 'inklet.js wires table-duplicate-row');
  assert.match(inkletSrc, /__lastCopiedInlineCode/, 'inklet.js wires Alt+Click inline code quick copy');

  const match = inkletSrc.match(/\['0\.11\.36',\s*'([^']+)',\s*'([^']+)'\]/);
  assert.ok(match, 'inklet.js contains 0.11.36 releaseNotes entry');
  const summary = match[1];
  assert.ok(summary.length >= 16 && summary.length <= 26, `0.11.36 summary length must be 16..26, got ${summary.length}: "${summary}"`);
});
