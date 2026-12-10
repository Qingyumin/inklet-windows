import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ReplaceStep } from 'prosemirror-transform';
import { Slice, Fragment } from 'prosemirror-model';
import {
  parseDocument,
  outlineOf,
  documentHeadings,
  inspectInlineSemanticSpans,
  findRangeByProsePos,
  findLastRangeBySourcePos,
  findRangeByPosition,
  applyPlainTextParsedPatch,
} from '../src/markdown.js';
import {
  parseCodeFenceMeta,
  normalizeLanguage,
  replaceCodeFenceLanguage,
  formatCodeWithLineNumbers,
} from '../src/code-highlighting.js';
import { tsvToMarkdownTable } from '../src/smart-paste.js';
import { shortcutCommands, commandFromEvent } from '../../core/shortcuts.mjs';

test('v0.11.33 P0: O(log N) range binary search helpers match linear scan across 400-block document and WeakMap caches return identical references', () => {
  const blocks = [];
  for (let i = 0; i < 400; i++) {
    blocks.push(i % 10 === 0 ? `## 章节 ${i}\n\n段落 ${i} 内容包含 \`inlineCode_${i}\` 与普通文本。` : `第 ${i} 段正文用于验证二分区间定位准确性。`);
  }
  const source = blocks.join('\n\n');
  const parsed = parseDocument(source);

  assert.equal(documentHeadings(parsed.doc), documentHeadings(parsed.doc), 'documentHeadings memoizes per ProseMirror doc');
  assert.equal(inspectInlineSemanticSpans(parsed.doc), inspectInlineSemanticSpans(parsed.doc), 'inspectInlineSemanticSpans memoizes per ProseMirror doc');

  for (let idx = 0; idx < parsed.ranges.length; idx += 17) {
    const r = parsed.ranges[idx];
    assert.equal(findRangeByPosition(parsed.ranges, r.position), r);
    const midProse = Math.floor((r.position + 1 + r.end - 1) / 2);
    assert.equal(findRangeByProsePos(parsed.ranges, midProse), r);
    const midSource = Math.floor((r.from + r.to) / 2);
    const linear = [...parsed.ranges].reverse().find(item => midSource >= item.from && midSource <= item.to) || null;
    assert.equal(findLastRangeBySourcePos(parsed.ranges, midSource), linear);
  }

  const outline = outlineOf(parsed);
  assert.ok(outline.length === 40);
  assert.ok(outline[0].sectionWords > 0, 'outline entries include sectionWords');
  assert.ok(outline[0].sectionMinutes >= 1, 'outline entries include sectionMinutes');
});

test('v0.11.33 P0: applyPlainTextParsedPatch fast-paths plain paragraph typing and safely rejects Markdown syntax triggers', () => {
  const initial = '# 标题一\n\n第一段初始纯文本内容。\n\n## 标题二\n\n第二段末尾章节内容。';
  const parsed = parseDocument(initial);
  const paraRange = parsed.ranges[1];
  const insertProsePos = paraRange.position + 5;
  const plainSlice = new Slice(Fragment.from(parsed.doc.type.schema.text('新增词语')), 0, 0);
  const stepPlain = new ReplaceStep(insertProsePos, insertProsePos, plainSlice);
  const resPlain = stepPlain.apply(parsed.doc);
  assert.ok(!resPlain.failed);

  const insertSrcOffset = paraRange.from + 4;
  const nextSource = initial.slice(0, insertSrcOffset) + '新增词语' + initial.slice(insertSrcOffset);
  const patched = applyPlainTextParsedPatch(parsed, resPlain.doc, nextSource, {
    from: insertSrcOffset,
    to: insertSrcOffset,
    insert: '新增词语',
  }, stepPlain);

  assert.ok(patched, 'plain text insertion in paragraph uses incremental patch');
  const fullReparsed = parseDocument(nextSource);
  assert.deepEqual(patched.ranges, fullReparsed.ranges, 'patched ranges match full re-parse 1:1');
  assert.deepEqual(outlineOf(patched), outlineOf(fullReparsed), 'patched outline matches full re-parse 1:1');

  const syntaxSlice = new Slice(Fragment.from(parsed.doc.type.schema.text('**bold**')), 0, 0);
  const stepSyntax = new ReplaceStep(insertProsePos, insertProsePos, syntaxSlice);
  const resSyntax = stepSyntax.apply(parsed.doc);
  const rejected = applyPlainTextParsedPatch(parsed, resSyntax.doc, initial.slice(0, insertSrcOffset) + '**bold**' + initial.slice(insertSrcOffset), {
    from: insertSrcOffset,
    to: insertSrcOffset,
    insert: '**bold**',
  }, stepSyntax);
  assert.equal(rejected, null, 'Markdown syntax characters trigger full re-parse');
});

test('v0.11.33 P1-1: parseCodeFenceMeta supports start=N / linenos=N line offset and formatCodeWithLineNumbers aligns multi-digit gutters', () => {
  const m1 = parseCodeFenceMeta('python start=42 {43-44} title="worker.py"');
  assert.equal(m1.language, 'python');
  assert.equal(m1.startLine, 42);
  assert.equal(m1.showLineNumbers, true);
  assert.equal(m1.title, 'worker.py');

  const m2 = parseCodeFenceMeta('linenos=98');
  assert.equal(m2.language, 'plaintext');
  assert.equal(m2.startLine, 98);
  assert.equal(m2.showLineNumbers, true);
  assert.equal(normalizeLanguage('start=10'), 'plaintext');
  assert.equal(replaceCodeFenceLanguage('start=10 hl=1', 'ts'), 'ts start=10 hl=1');

  const numbered = formatCodeWithLineNumbers('alpha\nbeta\ngamma\n', 99);
  assert.equal(numbered, ' 99 | alpha\n100 | beta\n101 | gamma');
});

test('v0.11.33 P1-2: tsvToMarkdownTable handles Excel quoted multiline cells and infers right-alignment (---:) for numeric/currency/percentage columns', () => {
  const excelTsv = [
    '模块\t编号\tQ4 营收\t增长率',
    '"核心引擎\n(含增量解析)"\t0012\t¥12,450.50\t+18.4%',
    '"导出管线 ""Pro"""\t0019\t¥8,300.00\t-2.1%',
  ].join('\r\n');

  const md = tsvToMarkdownTable(excelTsv);
  assert.ok(md, 'Excel TSV converts to Markdown table');
  const lines = md.split('\n');
  assert.equal(lines.length, 4);
  assert.equal(lines[1], '| --- | --- | ---: | ---: |', 'numeric/currency/percent columns get ---: while leading-zero ID stays ---');
  assert.match(lines[2], /核心引擎<br>\(含增量解析\)/, 'multiline quoted cell converts embedded newline to <br>');
  assert.match(lines[3], /导出管线 "Pro"/, 'escaped double quotes unescape cleanly');
});

test('v0.11.33 P1-3 & releaseNotes invariants: Ctrl+Alt+B toggle-bookmark shortcut and 16..26 char release summary', async () => {
  const bmCmd = shortcutCommands.find(c => c.id === 'toggle-bookmark');
  assert.ok(bmCmd, 'toggle-bookmark registered in shortcutCommands');
  assert.equal(bmCmd.shortcut, 'Ctrl+Alt+B');
  assert.equal(commandFromEvent({ key: 'b', code: 'KeyB', ctrlKey: true, altKey: true }), 'toggle-bookmark');

  const inkletJs = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  const match = /\['0\.11\.33',\s*'([^']+)',\s*'(\d{4}-\d{2}-\d{2})'\]/.exec(inkletJs);
  assert.ok(match, 'inklet.js contains 0.11.33 releaseNotes entry');
  const summary = match[1];
  assert.ok(summary.length >= 16 && summary.length <= 26, `0.11.33 summary length must be 16..26, got ${summary.length}: "${summary}"`);
});
