import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  schema,
  parseDocument,
  prosePosition,
  sourcePosition,
  richChange,
} from '../src/markdown.js';

test('v0.11.51 P0: live-to-parsed and parsed-to-live block alignment accurately translates positions across unserialized empty paragraphs', () => {
  const source = [
    '# 迭代二 V2.0 拆行与自动选批',
    '',
    '### 边界问题一：纯零量关单',
    '',
    '👉 **推荐【方案 A】**：纯零量关单只提交 1 行 `0` 即可；拆了多行一起过账时，每一条参与过账的子行都必须有实际正数数量，多余的空子行红灯提示删掉或】】取消勾选。',
    '',
    '---',
    '',
    '### 边界问题二：批次拆分',
  ].join('\n');

  const parsed = parseDocument(source);
  assert.equal(parsed.doc.childCount, 5);

  // Build a live ProseMirror doc with an extra empty paragraph inserted before the recommendation paragraph (simulating pressing Enter in #rich-editor)
  const emptyPara = schema.nodes.paragraph.create();
  const liveChildren = [
    parsed.doc.child(0),
    parsed.doc.child(1),
    emptyPara,
    parsed.doc.child(2),
    parsed.doc.child(3),
    parsed.doc.child(4),
  ];
  const liveDoc = schema.nodes.doc.create(null, liveChildren);
  assert.equal(liveDoc.childCount, 6);
  assert.equal(liveDoc.content.size, parsed.doc.content.size + 2);

  // richChange serializes empty paragraphs to '', so nextSource remains identical to source
  const change = richChange(source, parsed.doc, liveDoc, parsed.ranges);
  assert.equal(change.from, change.to);
  assert.equal(change.insert, '');

  // Verify the recommendation paragraph's source span maps to parsed prose positions, and shifts by +2 in liveDoc
  const paraText = '👉 **推荐【方案 A】**：纯零量关单只提交 1 行 `0` 即可；拆了多行一起过账时，每一条参与过账的子行都必须有实际正数数量，多余的空子行红灯提示删掉或】】取消勾选。';
  const srcFrom = source.indexOf(paraText);
  const srcTo = srcFrom + paraText.length;
  assert.ok(srcFrom > 0);

  const parsedFrom = prosePosition(parsed, srcFrom);
  const parsedTo = prosePosition(parsed, srcTo);
  assert.ok(parsedFrom < parsedTo);

  // In parsed.doc, parsedFrom..parsedTo extracts the plain text of the recommendation paragraph
  const extractedParsed = parsed.doc.textBetween(parsedFrom, parsedTo, '');
  assert.ok(extractedParsed.startsWith('👉 推荐【方案 A】'));
  assert.ok(extractedParsed.endsWith('】】取消勾选。'));

  // In liveDoc, the same paragraph starts at parsedFrom + 2 and ends at parsedTo + 2
  const extractedLive = liveDoc.textBetween(parsedFrom + 2, parsedTo + 2, '');
  assert.equal(extractedLive, extractedParsed);
  assert.equal(sourcePosition(parsed, parsedFrom, 1), srcFrom);
  assert.equal(sourcePosition(parsed, parsedTo, -1), srcTo);
});

test('v0.11.51 Source bundle & contract audit: release note 0.11.51 (16..26 chars), AutoUpdater 0.11.51, live doc alignment & highlight toggle', async () => {
  const [inkletJs, richEditorJs, autoUpdaterCs] = await Promise.all([
    readFile(new URL('../src/inklet.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8'),
    readFile(new URL('../../native/AutoUpdater.cs', import.meta.url), 'utf8'),
  ]);

  const m = /\['0\.11\.51',\s*'([^']+)',\s*'2026-12-11'\]/.exec(inkletJs);
  assert.ok(m, '0.11.51 release note present');
  assert.ok(m[1].length >= 16 && m[1].length <= 26, `0.11.51 summary "${m[1]}" length ${m[1].length} within 16..26`);

  assert.match(richEditorJs, /alignLiveBlocks\(doc\)/);
  assert.match(richEditorJs, /canAlignLiveDoc\(doc\)/);
  assert.match(richEditorJs, /parsedPosToLivePos\(doc,\s*parsedPos\)/);
  assert.match(richEditorJs, /livePosToParsedPos\(doc,\s*livePos\)/);
  assert.match(richEditorJs, /resolveLiveProsePos\(doc,\s*sourceOffset\)/);
  assert.match(inkletJs, /const targetColor = activeExact \? null : color/);
  assert.match(autoUpdaterCs, /CurrentAppVersion = "0\.11\.\d+"/);
});
