import { embedDocumentImages } from '../src/embedded-images.js';
import { isImagePlaceholder } from '../src/image-references.js';
import { extractSpeechSegments, splitSpeechSentences, cleanSpeechText, speechVoices, normalizeSpeechVoice, normalizeSpeechRate, normalizeSpeechPitch } from '../src/speech-reader.js';

test('explicit image placeholders are preserved without reading files', async () => {
  const reference = '\u5360\u4f4d\uff1aMD\u8f6cWord\u65f6\u63d2\u5165';
  const source = '![Prototype](' + reference + ')\n\n![Another](placeholder:later)\n';
  const result = await embedDocumentImages(source, { readAsset: async () => { throw new Error('Placeholder must not be read'); } });
  assert.equal(result.source, source);
  assert.equal(result.placeholders, 2);
  assert.deepEqual(result.issues, []);
  assert.equal(isImagePlaceholder(encodeURIComponent(reference)), true);
  assert.equal(isImagePlaceholder('images/placeholder.png'), false);
});

test('confirmed missing images preserve references while valid images are embedded', async () => {
  const source = '# Keep\n\n![Good](good.png)\n\n![Missing](missing.png)\n\n![Again](missing.png)\n\n![Later](placeholder:later)\n';
  const reads = [];
  const result = await embedDocumentImages(source, { allowMissingImages: true, readAsset: async reference => {
    reads.push(reference);
    if (reference === 'missing.png') throw new Error('File is missing');
    return { mime: 'image/png', data: 'AQID' };
  } });
  assert.deepEqual(reads, ['good.png', 'missing.png']);
  assert.equal(result.images, 1);
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].path, 'missing.png');
  assert.equal(result.source, source.replace('good.png', 'data:image/png;base64,AQID'));
});

test('embedding failures decode paths and permit opt-in reference retention without bypassing document size limits', async () => {
  const source = '![Picture](broken%20image.png)';
  const result = await embedDocumentImages(source, { allowMissingImages: true, readAsset: async () => { throw new Error('Cannot decode'); } });
  assert.equal(result.issues[0].displayPath, 'broken image.png');
  assert.equal(result.source, source);
  const oversized = await embedDocumentImages('![A](a.png)', { allowMissingImages: true, maxBytes: 32, readAsset: async () => ({ mime: 'image/png', data: 'AQID'.repeat(30) }) });
  assert.equal(oversized.images, 0);
  assert.equal(oversized.issues.length, 1);
  await assert.rejects(embedDocumentImages('A'.repeat(100), { maxBytes: 32, allowMissingImages: true }), /上限/);
});

test('embedded image conversion leaves unrelated Markdown and image examples untouched', async () => {
  const source = '# Untouched *heading*\n\nA paragraph with **formatting**.\n\n![Picture](../images/picture.png)\n\n```md\n![Example](not-a-file.png)\n```\n\nEnd  \n';
  let reads = 0;
  const result = await embedDocumentImages(source, { readAsset: async reference => { reads++; assert.equal(reference, '../images/picture.png'); return { mime: 'image/png', data: 'AQID' }; } });
  assert.equal(reads, 1);
  assert.ok(result.source.startsWith('# Untouched *heading*\n\nA paragraph with **formatting**.\n\n'));
  assert.ok(result.source.includes('data:image/png;base64,AQID'));
  assert.ok(result.source.endsWith('```md\n![Example](not-a-file.png)\n```\n\nEnd  \n'));
  assert.equal(result.changes.length, 1);
});

test('embedded images reuse file reads and fail atomically on missing images or excessive size', async () => {
  let reads = 0;
  const source = '![A](a.png)\n\n![B](a.png)\n\n![Existing](data:image/png;base64,AQID)';
  const result = await embedDocumentImages(source, { readAsset: async () => { reads++; return { mime: 'image/png', data: 'AQID' }; } });
  assert.equal(reads, 1);
  assert.equal(result.images, 1);
  assert.equal((result.source.match(/data:image\/png;base64,AQID/g) || []).length, 3);
  await assert.rejects(embedDocumentImages('![A](missing.png)', { readAsset: async () => { throw new Error('missing'); } }), /missing/);
  await assert.rejects(embedDocumentImages('![A](a.png)', { maxBytes: 32, readAsset: async () => ({ mime: 'image/png', data: 'AQID'.repeat(30) }) }), /24MiB/);
});

test('embedded image conversion supports references, Windows paths and HTML table images without losing nodes', async () => {
  const source = '# Retained\n\n![Ref][picture]\n\n[picture]: file:///C:/images/a.png\n\n![Drive](C:/images/b.png)\n\n<table><tr><td><img src="../c.png" alt="Cell"></td></tr></table>\n';
  const result = await embedDocumentImages(source, { readAsset: async () => ({ mime: 'image/png', data: 'AQID' }) });
  const images = [];
  parseDocument(result.source).doc.descendants(node => { if (node.type.name === 'image') images.push(node.attrs.src); });
  assert.equal(images.length, 3);
  assert.ok(images.every(value => value === 'data:image/png;base64,AQID'));
  assert.ok(result.source.includes('[picture]: file:///C:/images/a.png'));
  assert.ok(result.source.startsWith('# Retained\n\n'));
});
import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from 'prosemirror-state';
import { parseDocument, richChange, plainTextChange, schema, serializer, sourcePosition, prosePosition, imageInsertion, wordStatistics, documentHeadings, outlineOf, fragmentTarget } from '../src/markdown.js';
import { DocumentSession, replaceText } from '../../core/document.mjs';
import { quoteFlowchartLabels } from '../src/renderers.js';
import { tableColumnWidths } from '../src/table-layout.js';

test('alphabetic lines retain visible source breaks without becoming numeric lists', () => {
  const source = 'A. **Load**: call `ListItems`.\nB. **Search**: keep filters.\nC. **Save**: preserve text.';
  const parsed = parseDocument(source);
  const breaks = [];
  parsed.doc.descendants(node => { if (node.type.name === 'hard_break') breaks.push(node.attrs.soft); });
  assert.equal(parsed.doc.firstChild.type.name, 'paragraph');
  assert.deepEqual(breaks, [true, true]);
  assert.equal(serializer.serialize(parsed.doc), source);
});

test('source breaks keep edited lines and leave ordinary numbered lists and code unchanged', () => {
  const source = 'A. First\nB. Second\nC. Third\n\n1. One\n2. Two\n\n```text\nA. Code\nB. Code\n```\n';
  const parsed = parseDocument(source);
  const position = parsed.doc.firstChild.textContent.indexOf('First') + 1;
  const next = EditorState.create({ doc: parsed.doc }).tr.insertText('Changed', position, position + 5).doc;
  const change = richChange(source, parsed.doc, next, parsed.ranges);
  assert.equal(replaceText(source, change), source.replace('First', 'Changed'));
  assert.equal(parsed.doc.child(1).type.name, 'ordered_list');
  assert.equal(parsed.doc.child(2).type.name, 'code_block');
  assert.equal(parsed.doc.child(2).textContent, 'A. Code\nB. Code');
});

test('HTML comments keep source metadata but do not become reading text', () => {
  const source = '<!-- markdownlint-disable MD033 -->\n\n<!-- PRD_METADATA_START\n{"name":"Example"}\nPRD_METADATA_END -->\n\n# Overview\n\nBody <!-- internal --> text.\n';
  const parsed = parseDocument(source);
  assert.equal(parsed.doc.child(0).type.name, 'html_comment');
  assert.equal(parsed.doc.child(1).type.name, 'html_comment');
  assert.ok(!parsed.doc.textContent.includes('PRD_METADATA'));
  assert.ok(!parsed.doc.textContent.includes('internal'));
  assert.ok(serializer.serialize(parsed.doc).includes('<!-- internal -->'));
  assert.ok(serializer.serialize(parsed.doc).includes('{"name":"Example"}'));
  const last = parsed.ranges.at(-1);
  const next = EditorState.create({ doc: parsed.doc }).tr.insertText('Updated ', last.position + 1).doc;
  assert.equal(replaceText(source, richChange(source, parsed.doc, next, parsed.ranges)), source.replace('Body ', 'Updated Body '));
  assert.equal(parsed.ranges.find(range => range.node.type.name === 'heading').from, source.indexOf('# Overview'));
});

test('HTML comment recognition preserves code examples, incomplete comments and pagebreaks', () => {
  assert.equal(parseDocument('```html\n<!-- Example -->\n```').doc.firstChild.textContent, '<!-- Example -->');
  assert.equal(parseDocument('Inline `<!-- Example -->` text.').doc.firstChild.textContent, 'Inline <!-- Example --> text.');
  assert.equal(parseDocument('<!-- unfinished\n\n# Still visible').doc.lastChild.type.name, 'heading');
  assert.equal(parseDocument('<!-- pagebreak -->').doc.firstChild.type.name, 'page_break');
});

test('HTML cover renders controlled titles and tables and leaves later source unchanged', () => {
  const cover = '<section id="cover" style="min-height:240mm;display:flex;page-break-after:always">\n<table><tr><th>Product</th><th>Level</th></tr><tr><td>FCore</td><td>Internal</td></tr></table>\n<a id="cover-title"></a>\n<h1 style="text-align:center">Goods movement</h1>\n<footer style="text-align:center"><p>Signature</p><strong>Company</strong><br>Footer</footer>\n</section>';
  const source = '<!-- metadata\n{"version":"V0.9"}\n-->\n\n' + cover + '\n\n<a id="1-overview"></a>\n\n# 1 Overview\n\nOriginal body.\n';
  const parsed = parseDocument(source);
  const node = parsed.doc.child(1);
  assert.equal(node.type.name, 'html_block');
  const nodes = []; node.descendants(child => { nodes.push(child); });
  assert.equal(nodes.filter(child => child.type.name === 'table').length, 1);
  assert.equal(nodes.find(child => child.type.name === 'heading').attrs.textAlign, 'center');
  assert.ok(nodes.some(child => child.attrs.pageBreakAfter));
  assert.ok(!node.textContent.includes('<section'));
  assert.ok(serializer.serialize(parsed.doc).includes(cover));
  assert.equal(parsed.doc.child(2).type.name, 'html_anchor');
  const paragraph = parsed.ranges.at(-1);
  const next = EditorState.create({ doc: parsed.doc }).tr.insertText('Changed', paragraph.position + 1, paragraph.position + 9).doc;
  assert.equal(replaceText(source, richChange(source, parsed.doc, next, parsed.ranges)), source.replace('Original body.', 'Changed body.'));
  assert.equal(parsed.ranges.find(range => range.node.type.name === 'heading').from, source.indexOf('# 1 Overview'));
});

test('safe HTML blocks omit active content and unsafe layout but retain semantic formatting', () => {
  const parsed = parseDocument('<div onclick="alert(1)" style="position:fixed;inset:0;background:url(https://example.invalid/a)"><script>window.attack=1</script><iframe src="https://example.invalid"></iframe><h2 align="center">Title</h2><p><strong>Bold</strong><br><a href="javascript:alert(1)">No action</a></p></div>');
  const content = []; parsed.doc.descendants(node => { if (node.type.name === 'heading' || node.type.name === 'paragraph') content.push(node); });
  assert.equal(parsed.doc.firstChild.type.name, 'html_block');
  assert.ok(!parsed.doc.textContent.includes('attack'));
  assert.equal(content[0].attrs.textAlign, 'center');
  assert.equal(content[1].firstChild.marks[0].type.name, 'strong');
  assert.equal(content[1].child(1).type.name, 'hard_break');
  assert.equal(content[1].lastChild.marks.length, 0);
  const dom = schema.nodes.html_block.spec.toDOM(parsed.doc.firstChild);
  assert.equal(dom[1].onclick, undefined);
  assert.equal(dom[1].style, undefined);
});

test('HTML headings and explicit fragment anchors navigate to their visible content', () => {
  const source = '<section><a id="cover"></a><h1 align="center">Cover</h1></section>\n\n<a id="chapter-1"></a>\n\n# Chapter one\n\nBody';
  const parsed = parseDocument(source);
  assert.deepEqual(documentHeadings(parsed.doc).map(item => item.text), ['Cover', 'Chapter one']);
  assert.deepEqual(outlineOf(parsed).map(item => item.from), [source.indexOf('Cover'), source.indexOf('# Chapter')]);
  assert.equal(sourcePosition(parsed, fragmentTarget(parsed.doc, '#cover')), source.indexOf('Cover'));
  assert.equal(sourcePosition(parsed, fragmentTarget(parsed.doc, '#chapter-1')), source.indexOf('Chapter one'));
  assert.equal(fragmentTarget(parsed.doc, '#unknown'), null);
  assert.equal(fragmentTarget(parseDocument('<a id="same"></a>\n\n<a id="same"></a>\n\n# Ambiguous').doc, '#same'), null);
});

test('HTML edits stay HTML while incomplete blocks, code and empty anchors retain their meaning', () => {
  const source = '<section><h1 align="center">Title</h1><p>Body</p><!-- retained --></section>\n\n# Following\n';
  const parsed = parseDocument(source);
  let position;
  parsed.doc.descendants((node, offset) => { if (node.isText && node.text === 'Title') position = offset; });
  const transaction = EditorState.create({ doc: parsed.doc }).tr.insertText('Updated', position, position + 5);
  assert.equal(plainTextChange(parsed, transaction), null);
  const updated = replaceText(source, richChange(source, parsed.doc, transaction.doc, parsed.ranges));
  assert.ok(updated.includes('<h1 style="text-align:center">Updated</h1>'));
  assert.ok(updated.includes('<!-- retained -->'));
  assert.equal(parseDocument(updated).doc.lastChild.textContent, 'Following');
  assert.equal(parseDocument('<section>\nUnclosed\n\n# Following').doc.lastChild.type.name, 'heading');
  assert.equal(parseDocument('```html\n<section>Example</section>\n```').doc.firstChild.type.name, 'code_block');
  assert.equal(parseDocument('First<br>Second').doc.firstChild.child(1).type.name, 'hard_break');
  const anchors = parseDocument('<a id="one"></a>\n\nBody <a name="two"></a>text.');
  assert.equal(anchors.doc.firstChild.type.name, 'html_anchor');
  assert.equal(anchors.doc.firstChild.attrs.id, 'one');
  assert.equal(anchors.doc.lastChild.child(1).type.name, 'html_anchor_inline');
  assert.equal(anchors.doc.textContent, 'Body text.');
  assert.ok(serializer.serialize(anchors.doc).includes('<a name="two"></a>'));
});

test('valid leading YAML front matter becomes one property-table node', () => {
  const source = '---\nname: html-offline-bundler\ndescription: "Makes CDN prototypes work offline"\ntags: [html, offline]\n---\n\n# Guide\n';
  const parsed = parseDocument(source);
  assert.equal(parsed.doc.firstChild.type.name, 'front_matter');
  assert.deepEqual(parsed.doc.firstChild.attrs.entries, [
    { key: 'name', value: 'html-offline-bundler' },
    { key: 'description', value: 'Makes CDN prototypes work offline' },
    { key: 'tags', value: '[ html, offline ]' },
  ]);
  assert.equal(parsed.ranges[0].from, 0);
  assert.equal(parsed.ranges[0].to, parsed.doc.firstChild.attrs.raw.length);
});

test('editing document content preserves front matter bytes exactly', () => {
  const header = '---\r\nname: skill\r\ndescription: "Keep: quotes and spacing"\r\n---\r\n\r\n';
  const source = header + '# Guide\r\n\r\nOriginal';
  const parsed = parseDocument(source);
  const paragraphPosition = parsed.ranges.at(-1).position;
  const replacement = schema.nodes.paragraph.create(null, schema.text('Changed'));
  const next = EditorState.create({ doc: parsed.doc }).tr.replaceWith(paragraphPosition, parsed.ranges.at(-1).end, replacement).doc;
  const change = richChange(source, parsed.doc, next, parsed.ranges);
  assert.ok(change);
  assert.ok(replaceText(source, change).startsWith(header));
});

test('malformed or non-leading YAML fences remain ordinary Markdown', () => {
  const malformed = parseDocument('---\nname: [broken\n---\n\nBody');
  assert.ok(!malformed.doc.content.content.some(node => node.type.name === 'front_matter'));
  const later = parseDocument('# Heading\n\n---\nname: later\n---\n');
  assert.ok(!later.doc.content.content.some(node => node.type.name === 'front_matter'));
  const fenced = parseDocument('```yaml\n---\nname: example\n---\n```');
  assert.ok(!fenced.doc.content.content.some(node => node.type.name === 'front_matter'));
});

test('adaptive table widths give prose room while keeping short fields compact', () => {
  const table = parseDocument('| ID | Type | Description |\n| --- | --- | --- |\n| 1 | date | This is a much longer explanation with many words that should receive more width. |\n| 2 | time | Another lengthy explanation about the business process and its validation rules. |').doc.firstChild;
  const widths = tableColumnWidths(table, 720, 14);
  assert.ok(widths[2] > widths[1] * 1.5);
  assert.ok(widths[1] > widths[0]);
  assert.ok(Math.abs(widths.reduce((sum, width) => sum + width, 0) - 720) < 3);
  assert.ok(tableColumnWidths(table, 120, 14).every(width => width >= 58));
});

test('adaptive columns support merged cells and preserve explicit widths', () => {
  const table = parseDocument('<table><tr><th colspan="2">Group</th><th>Notes</th></tr><tr><td>A</td><td>B</td><td>Long explanatory text for the notes column.</td></tr></table>').doc.firstChild;
  const widths = tableColumnWidths(table, 640);
  assert.equal(widths.length, 3);
  const cell = schema.nodes.table_cell.create({ colwidth: [112] }, schema.nodes.paragraph.create(null, schema.text('Fixed')));
  const manual = schema.nodes.table.create(null, schema.nodes.table_row.create(null, [cell, schema.nodes.table_cell.create(null, schema.nodes.paragraph.create(null, schema.text('Flexible contents')))]));
  assert.equal(tableColumnWidths(manual, 600)[0], 112);
});

test('adaptive widths favor sustained row content over one long default value', () => {
  const description = '生产订单字段说明包含业务含义校验条件和后续处理规则';
  const rows = Array.from({ length: 24 }, (_, index) => `| ${index + 1} | ${description} | ${index === 0 ? description.repeat(24) : '-'} |`);
  const header = '| 序号 | 说明 | 默认值 |\n|---|---|---|\n';
  const widths = tableColumnWidths(parseDocument(header + rows.join('\n')).doc.firstChild, 720);
  assert.ok(widths[1] > widths[2] * 2.5, JSON.stringify(widths));
  const repeated = tableColumnWidths(parseDocument(header + [...rows, ...rows].join('\n')).doc.firstChild, 720);
  assert.ok(widths.every((width, index) => Math.abs(width - repeated[index]) <= 2));
  const shortDefaults = tableColumnWidths(parseDocument(header + rows.map((row, index) => `| ${index + 1} | ${description} | - |`).join('\n')).doc.firstChild, 720);
  assert.ok(widths[2] - shortDefaults[2] <= 20);
});

test('adaptive widths reward columns with long content on most rows', () => {
  const description = '字段保存当前业务过程的完整说明并参与后续校验处理';
  const rows = Array.from({ length: 20 }, (_, index) => `| ${index + 1} | ${index < 16 ? description : '-'} | ${index < 2 ? description : '-'} |`);
  const table = parseDocument('| ID | Frequent | Occasional |\n|---|---|---|\n' + rows.join('\n')).doc.firstChild;
  const widths = tableColumnWidths(table, 720);
  assert.ok(widths[1] > widths[2] * 1.7, JSON.stringify(widths));
  assert.ok(Math.abs(widths.reduce((sum, width) => sum + width, 0) - 720) < 3);
});

test('Mermaid compatibility quotes only unsafe plain flowchart labels', () => {
  const source = 'flowchart TD\n G --> H[GenerateNumber order(+reservation)]\n H --> I{Continue (yes)?}\n';
  assert.equal(quoteFlowchartLabels(source), 'flowchart TD\n G --> H["GenerateNumber order(+reservation)"]\n H --> I{"Continue (yes)?"}\n');
  assert.equal(quoteFlowchartLabels('flowchart LR\n A[Safe] --> B[Done]'), 'flowchart LR\n A[Safe] --> B[Done]');
});

test('Mermaid compatibility leaves quoted labels and other shapes or diagram types unchanged', () => {
  for (const source of [
    'flowchart LR\n A["Text B[nested (label)]"] --> C["Done"]',
    'flowchart LR\n A[[Subroutine (label)]] --> B[/Input (value)/]',
    'flowchart LR\n A((Circle (text))) --> B[Done]',
    'flowchart LR\n A -->|Note B[edge (text)]| C[Done]',
    'sequenceDiagram\n A->>B: Data[Value (text)]',
    'flowchart LR\n %% A[Comment (text)]\n classDef style fill:red',
  ]) assert.equal(quoteFlowchartLabels(source), source);
});

test('tables, formulas and diagrams use real editor nodes', () => {
  const parsed = parseDocument('# Title\n\nText $x^2$ here.\n\n$$\ny=x+1\n$$\n\n| A | B |\n|---|---|\n| a | b |\n\n```mermaid\nflowchart LR\n A-->B\n```\n');
  assert.deepEqual(parsed.ranges.map(range => range.node.type.name), ['heading', 'paragraph', 'math_block', 'table', 'mermaid']);
  assert.equal(parsed.doc.child(1).child(1).type.name, 'math_inline');
  assert.equal(parsed.doc.child(3).child(1).child(0).firstChild.textContent, 'a');
  parsed.doc.check();
});

test('right-side edit preserves unrelated original Markdown formatting', () => {
  const source = '# Original\n\n_Keep this_  \n\nChange me\n\n```js\nconst x=1;\n```\n';
  const parsed = parseDocument(source);
  const state = EditorState.create({ doc: parsed.doc });
  const position = parsed.ranges[2].position + 1;
  const transaction = state.tr.insertText('Edited ', position);
  const change = richChange(source, parsed.doc, transaction.doc, parsed.ranges);
  assert.equal(replaceText(source, change), source.replace('Change me', 'Edited Change me'));
});

test('simple rich typing retains original inline delimiters', () => {
  const source = 'One _italic_ and **bold**.\n';
  const parsed = parseDocument(source);
  const position = prosePosition(parsed, source.indexOf('italic') + 2);
  const state = EditorState.create({ doc: parsed.doc });
  const transaction = state.tr.insertText('NEW', position);
  const change = plainTextChange(parsed, transaction);
  assert.ok(change);
  assert.equal(replaceText(source, change), 'One _itNEWalic_ and **bold**.\n');
});

test('table serialization survives a parse cycle', () => {
  const source = '| A | B |\n|---|---|\n| **hello** | a\\|b |\n';
  const parsed = parseDocument(source);
  assert.ok(parseDocument(serializer.serialize(parsed.doc)).doc.eq(parsed.doc));
});

test('position mapping follows text in headings, lists and table cells', () => {
  const source = '# Heading\n\n- first\n- second\n\n| A | B |\n|---|---|\n| red | blue |\n';
  const parsed = parseDocument(source);
  for (const word of ['Heading', 'first', 'second', 'red', 'blue']) {
    const offset = source.indexOf(word) + 1;
    assert.equal(sourcePosition(parsed, prosePosition(parsed, offset)), offset);
  }
});

test('empty documents remain editable and structural changes can replace all content', () => {
  const parsed = parseDocument('');
  parsed.doc.check();
  const next = schema.node('doc', null, [schema.node('paragraph', null, schema.text('Hello'))]);
  assert.equal(replaceText('', richChange('', parsed.doc, next, parsed.ranges)), 'Hello');
});

test('TOC and page-break markers become dedicated nodes without changing their source', () => {
  const source = '[toc]\n\n<!-- pagebreak -->\n\n# First\n\n## Child\n\n# First\n';
  const parsed = parseDocument(source);
  assert.deepEqual(parsed.ranges.map(range => range.node.type.name), ['toc', 'page_break', 'heading', 'heading', 'heading']);
  const headings = documentHeadings(parsed.doc);
  assert.deepEqual(headings.map(heading => heading.level), [1, 2, 1]);
  assert.equal(new Set(headings.map(heading => heading.id)).size, 3);
  const output = serializer.serialize(parsed.doc);
  assert.ok(output.startsWith('[toc]'));
  assert.ok(output.includes('<!-- pagebreak -->'));
  assert.ok(parseDocument(output).doc.eq(parsed.doc));
  assert.deepEqual(wordStatistics(parsed.doc), { han: 0, letters: 15, numbers: 0, total: 15 });
});

test('TOC markers inside code or normal links remain literal content', () => {
  const source = '```md\n[TOC]\n<!-- pagebreak -->\n```\n\nText [toc] here.\n\n[TOC](https://example.com)\n\n    [TOC]\n';
  const parsed = parseDocument(source);
  assert.ok(parsed.ranges.every(range => !['toc', 'page_break'].includes(range.node.type.name)));
});

test('raw HTML is displayed as text rather than executed', () => {
  const parsed = parseDocument('<script>alert(1)</script>');
  assert.equal(parsed.doc.textContent, '<script>alert(1)</script>');
});

test('merged HTML tables preserve their real cells and survive serialization', () => {
  const source = '| A | B |\n| --- | --- |\n| one | two |\n\n<table>\n<thead><tr><th colspan="2">Group</th></tr></thead>\n<tbody><tr><td>first</td><td>second</td></tr></tbody>\n</table>\n';
  const parsed = parseDocument(source);
  assert.equal(parsed.ranges.filter(range => range.node.type.name === 'table').length, 2);
  assert.equal(parsed.doc.child(1).firstChild.firstChild.attrs.colspan, 2);
  assert.equal(parsed.doc.child(1).attrs.format, 'html');
  assert.ok(!parsed.doc.textContent.includes('<th'));
  assert.ok(parseDocument(serializer.serialize(parsed.doc)).doc.eq(parsed.doc));
});

test('HTML table row spans and inline text are safe to edit and save', () => {
  const source = '# Keep\n\n<table><tr><th rowspan="2">Group</th><td><strong>A &amp; B</strong><br><code>x</code></td></tr><tr><td>second</td></tr></table>\n\n_Unchanged_\n';
  const parsed = parseDocument(source);
  assert.equal(parsed.doc.child(1).firstChild.firstChild.attrs.rowspan, 2);
  const state = EditorState.create({ doc: parsed.doc });
  const position = prosePosition(parsed, source.indexOf('second'));
  const transaction = state.tr.insertText('new ', position);
  assert.equal(plainTextChange(parsed, transaction), null);
  const updated = replaceText(source, richChange(source, parsed.doc, transaction.doc, parsed.ranges));
  assert.ok(updated.includes('rowspan="2"'));
  assert.ok(updated.endsWith('_Unchanged_\n'));
  assert.ok(updated.startsWith('# Keep\n\n'));
  assert.ok(parseDocument(updated).doc.eq(transaction.doc));
});

test('HTML tables cannot introduce scripts handlers styles or unsafe links', () => {
  const source = '<table onclick="attack()"><tr><td style="background:url(https://bad)"><script>attack()</script><iframe src="https://bad"></iframe><a href="javascript:attack()">Safe text</a><img src="https://bad/image" onerror="attack()"></td></tr></table>';
  const parsed = parseDocument(source);
  assert.equal(parsed.doc.firstChild.type.name, 'table');
  assert.equal(parsed.doc.textContent, 'Safe text');
  const output = serializer.serialize(parsed.doc);
  assert.ok(!/attack|javascript:|onclick|onerror|iframe|script|style=|https:\/\/bad/.test(output));
});

test('HTML text alignment inherits through tables and preserves paragraph overrides', () => {
  const source = '<table style="text-align:center;background:url(https://bad)"><tr><td><h2 align="center">Brand</h2><p>Company</p><p style="text-align:right">Rights</p></td><td align="left"><p>Local</p></td></tr></table>';
  const parsed = parseDocument(source);
  const row = parsed.doc.firstChild.firstChild;
  assert.equal(row.child(0).attrs.textAlign, 'center');
  assert.equal(row.child(1).attrs.textAlign, 'left');
  assert.equal(row.child(0).child(0).attrs.textAlign, 'center');
  assert.equal(row.child(0).child(2).attrs.textAlign, 'right');
  const serialized = serializer.serialize(parsed.doc);
  assert.ok(!serialized.includes('https://bad'));
  assert.ok(parseDocument(serialized).doc.eq(parsed.doc));
});

test('incomplete and nested tables retain source text without swallowing later blocks', () => {
  const source = '<table>\n<tr><td>incomplete\n\n## Later heading\n\n<table><tr><td>valid</td></tr></table>\n';
  const parsed = parseDocument(source);
  assert.ok(parsed.ranges.some(range => range.node.type.name === 'heading'));
  assert.equal(parsed.ranges.filter(range => range.node.type.name === 'table').length, 1);
  const nested = parseDocument('<table><tr><td><table><tr><td>nested</td></tr></table></td></tr></table>');
  assert.ok(nested.doc.textContent.includes('<table>'));
  const oversized = parseDocument('<table><tr><td colspan="256" rowspan="2">A</td></tr><tr><td colspan="256">B</td></tr></table>');
  assert.ok(oversized.doc.textContent.includes('<table>'));
});

test('word statistics count Han letters and numbers without Markdown syntax or link targets', () => {
  const source = '# \u4e2d\u6587 ABC 123\n\n[\u94fe\u63a5](https://example.com/path) **de** ![hidden](image123.png)\n\n| A | B |\n| --- | --- |\n| \u6c49 | 2 |\n\n```js\nx=4;\n```';
  assert.deepEqual(wordStatistics(parseDocument(source).doc), { han: 5, letters: 8, numbers: 5, total: 18 });
});

test('word statistics use Unicode code points and ignore punctuation and whitespace', () => {
  assert.deepEqual(wordStatistics(parseDocument('\u{20000}\u6c49 \u00e9\u{10400} \u0661\uff12 \ud83d\ude00 !?\n\n').doc), { han: 2, letters: 2, numbers: 2, total: 6 });
  assert.equal(wordStatistics(parseDocument('').doc).total, 0);
});

test('image insertion at the end of bold text never leaves visible Markdown delimiters', () => {
  const source = 'Intro **remember this**\n\n_Keep the next paragraph_\n';
  const offset = source.indexOf('this') + 4;
  const inserted = imageInsertion(source, offset, offset, { src: '.inklet-assets/image.png', alt: 'picture' });
  const updated = replaceText(source, inserted.change);
  const parsed = parseDocument(updated);
  assert.ok(!parsed.doc.textContent.includes('**'));
  assert.ok(updated.endsWith('_Keep the next paragraph_\n'));
  let images = 0;
  let bold = '';
  parsed.doc.descendants(node => {
    if (node.type.name === 'image') { images++; assert.equal(node.marks.length, 0); }
    if (node.isText && node.marks.some(mark => mark.type.name === 'strong')) bold += node.text;
  });
  assert.equal(images, 1);
  assert.equal(bold, 'remember this');
});

test('image insertion splits formatted text into balanced paragraphs', () => {
  for (const source of ['**before after**\n', '*before after*\n', '[before after](https://example.com)\n']) {
    const offset = source.indexOf('after');
    const inserted = imageInsertion(source, offset, offset, { src: 'image.png', alt: 'image [1]' });
    const parsed = parseDocument(replaceText(source, inserted.change));
    parsed.doc.check();
    assert.deepEqual(parsed.ranges.filter(range => range.node.textContent).map(range => range.node.textContent.trimEnd()), ['before', 'after']);
    assert.ok(parsed.ranges.some(range => range.node.childCount === 1 && range.node.firstChild.type.name === 'image'));
  }
});

test('successive image insertion preserves order and one-step undo source', () => {
  const initial = '**text**\n';
  const first = imageInsertion(initial, 6, 6, { src: 'first.png' });
  const afterFirst = replaceText(initial, first.change);
  const second = imageInsertion(afterFirst, first.cursor, first.cursor, { src: 'second.png' });
  const afterSecond = replaceText(afterFirst, second.change);
  const images = [];
  parseDocument(afterSecond).doc.descendants(node => { if (node.type.name === 'image') images.push(node.attrs.src); });
  assert.deepEqual(images, ['first.png', 'second.png']);
  const document = new DocumentSession(initial);
  document.replace(first.change);
  document.replace(second.change);
  document.undo();
  assert.equal(document.source, afterFirst);
  document.undo();
  assert.equal(document.source, initial);
});

test('inserting an image before a formula keeps the following block separate', () => {
  const source = 'Original **paragraph.**\n\n$$\nE=mc^2\n$$\n';
  const offset = source.indexOf('paragraph.') + 'paragraph.'.length;
  const result = imageInsertion(source, offset, offset, { src: 'image.png' });
  const parsed = parseDocument(replaceText(source, result.change));
  assert.deepEqual(parsed.ranges.map(range => range.node.type.name), ['paragraph', 'paragraph', 'math_block']);
});

test('speech segment extraction skips comments, front matter and Mermaid while splitting long paragraphs', () => {
  const longSentence = '这是一段用于书籍朗读测试的长句内容，验证分段器会在自然标点处切分。'.repeat(10);
  const source = '---\nname: demo\n---\n\n<!-- hidden comment -->\n\n# 第一章 导读\n\n' + longSentence + '\n\n```mermaid\nflowchart LR\n A-->B\n```\n\n| 字段 | 含义 |\n| --- | --- |\n| WERKS | 工厂 |\n';
  const parsed = parseDocument(source);
  const segments = extractSpeechSegments(parsed);
  assert.ok(segments.length >= 4);
  assert.equal(segments[0].text, '第一章 导读');
  assert.ok(segments.every(item => item.text.length <= 220 && !item.text.includes('flowchart') && !item.text.includes('hidden comment')));
  assert.ok(segments.some(item => item.text.includes('WERKS，工厂')));
  assert.equal(normalizeSpeechVoice('zh-CN-YunyangNeural'), 'zh-CN-YunyangNeural');
  assert.equal(normalizeSpeechVoice('en-US-AvaMultilingualNeural'), 'en-US-AvaMultilingualNeural');
  assert.equal(normalizeSpeechVoice('zh-TW-HsiaoChenNeural'), 'zh-TW-HsiaoChenNeural');
  assert.equal(normalizeSpeechVoice('unknown-voice'), 'zh-CN-YunxiNeural');
  assert.equal(speechVoices.length, 16);
  assert.equal(normalizeSpeechRate(1.25), 1.25);
  assert.equal(normalizeSpeechRate(9), 2);
  assert.equal(normalizeSpeechRate(0.1), 0.75);
  assert.equal(normalizeSpeechPitch('-6Hz'), '-6Hz');
  assert.equal(normalizeSpeechPitch('invalid'), '+0Hz');
  assert.ok(splitSpeechSentences(longSentence, 120).every(chunk => chunk.length <= 120));
});

test('speech prosody preprocessor prevents word splitting on inline pinyin, emphasis quotes, chapter numbers and technical symbols', () => {
  assert.equal(
    cleanSpeechText('# 第01卷·第01编·第04章 神农朝堂的惊天火并'),
    '第1卷，第1编，第4章 神农朝堂的惊天火并'
  );
  assert.equal(
    cleanSpeechText('神农氏的第八代天下共主——**炎帝榆罔（yú wǎng）**，坐上了宝座。'),
    '神农氏的第八代天下共主，炎帝榆罔，坐上了宝座。'
  );
  assert.equal(
    cleanSpeechText('跟在后面的“罴（pí，棕熊）族”壮汉们与“虎族”猎手把“垢（尘垢）”字左边的“土”吹走了，剩下一个“后”字。'),
    '跟在后面的罴族壮汉们与虎族猎手把垢字左边的土吹走了，剩下一个后字。'
  );
  assert.equal(
    cleanSpeechText('三、「不再设计、直接初始化」字段：把最早/最迟开始时间改为开始类日期+时间，详见 §5.2.17.4。'),
    '三、不再设计、直接初始化字段：把最早或最迟开始时间改为开始类日期加时间，详见第 5.2.17.4 节。'
  );
  const decimalSentence = '3.1 存在冲突或隐患、建议调整的初始化字段（7 项）。';
  assert.deepEqual(splitSpeechSentences(decimalSentence, 220), ['3.1 存在冲突或隐患、建议调整的初始化字段，7 项。']);
});

test('multi-line Setext headings keep block ranges and search runs aligned for later tables', () => {
  const source = [
    '继续',
    '',
    '---',
    '',
    'name: xerp-common-data-foundation',
    'description: "通用设计规范。"',
    '-----------------------------------------------------------------------------------------------------------------------------------------------------',
    '',
    '# 标题',
    '',
    '| 字段名 | 类型 | SAP 字段映射 |',
    '| --- | --- | --- |',
    '| reservation_record_type | string | AFFW-RSART |',
    '| reservation_type | string | AUFM-RSART |',
    '',
    '跨服务复合逻辑引用说明。',
    '',
  ].join('\n');
  const parsed = parseDocument(source);
  const firstMatch = source.indexOf('AFFW-RSART') + 5;
  const secondMatch = source.indexOf('AUFM-RSART') + 5;
  for (const offset of [firstMatch, secondMatch]) {
    const from = prosePosition(parsed, offset);
    const to = prosePosition(parsed, offset + 5);
    assert.equal(to - from, 5);
    assert.equal(parsed.doc.textBetween(from, to), 'RSART');
  }
});

test('non-persisted colwidth changes on Markdown tables do not dirty source or expand later richChange ranges', () => {
  const source = '# Heading\n\n| Path | Meaning |\n| --- | --- |\n| senderRequests[].objectNumber | COBRA-OBJNR |\n\nLater paragraph.\n';
  const parsed = parseDocument(source);
  const state = EditorState.create({ doc: parsed.doc });
  let cellPos = null;
  let cellNode = null;
  state.doc.descendants((node, pos) => {
    if (cellPos === null && node.type.name === 'table_header') {
      cellPos = pos;
      cellNode = node;
      return false;
    }
  });
  const colResized = state.apply(state.tr.setNodeMarkup(cellPos, null, { ...cellNode.attrs, colwidth: [180] }));
  assert.equal(richChange(source, parsed.doc, colResized.doc, parsed.ranges), null);
  assert.equal(colResized.doc.content.size, parsed.doc.content.size);
});

test('GitHub-style Callout blockquotes and Task List items parse, toggle, and serialize without escaping markers', async () => {
  const { inspectCalloutNode, inspectTaskItemNode } = await import('../src/markdown.js');
  const source = [
    '> [!NOTE]',
    '> 蓝色备注内容，支持 **加粗**。',
    '',
    '> [!TIP] 性能小贴士',
    '> 多行建议内容。',
    '',
    '> [!CAUTION] 单行高危提醒',
    '',
    '- [ ] 待办任务一',
    '- [x] 已完成任务二',
    '',
  ].join('\n');
  const parsed = parseDocument(source);
  const callouts = [];
  const tasks = [];
  parsed.doc.descendants((node, pos) => {
    if (node.type.name === 'blockquote') {
      const c = inspectCalloutNode(node, pos);
      if (c) callouts.push(c);
    }
    if (node.type.name === 'list_item') {
      const t = inspectTaskItemNode(node, pos);
      if (t) tasks.push(t);
    }
  });
  assert.equal(callouts.length, 3);
  assert.deepEqual(callouts.map(c => ({ type: c.type, title: c.title, customTitle: c.customTitle, hasSeparateBody: c.hasSeparateBody })), [
    { type: 'note', title: '备注', customTitle: false, hasSeparateBody: true },
    { type: 'tip', title: '性能小贴士', customTitle: true, hasSeparateBody: true },
    { type: 'caution', title: '警告', customTitle: false, hasSeparateBody: false },
  ]);
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].checked, false);
  assert.equal(tasks[1].checked, true);

  // Toggling task[0] via plainTextChange replaces only ' ' with 'x' in source
  const state = EditorState.create({ doc: parsed.doc });
  const toggleTr = state.tr.insertText('x', tasks[0].charPos, tasks[0].charPos + 1);
  const change = plainTextChange(parsed, toggleTr);
  assert.ok(change);
  const updatedSource = replaceText(source, change);
  assert.ok(updatedSource.includes('- [x] 待办任务一'));

  // Serializing Callouts and Task Lists preserves unescaped [!TYPE] and [ ] / [x]
  const serialized = serializer.serialize(parsed.doc);
  assert.ok(serialized.includes('> [!NOTE]'));
  assert.ok(serialized.includes('> [!TIP] 性能小贴士'));
  assert.ok(serialized.includes('> [!CAUTION] 单行高危提醒'));
  assert.ok(!serialized.includes('\\[!'));
  assert.ok(!serialized.includes('\\[ \\]'));
  assert.ok(!serialized.includes('\\[x\\]'));
});

test('image layout metadata parses, formats, and round-trips via richChange without breaking clean paths', async () => {
  const { parseImageLayout, formatImageLayout } = await import('../src/markdown.js');
  assert.deepEqual(parseImageLayout(null), { width: 80, align: 'center', cleanTitle: '', customized: false });
  assert.deepEqual(parseImageLayout('架构全景图'), { width: 80, align: 'center', cleanTitle: '架构全景图', customized: false });
  assert.deepEqual(parseImageLayout('#w=50&align=left'), { width: 50, align: 'left', cleanTitle: '', customized: true });
  assert.deepEqual(parseImageLayout('架构全景图 #w=100&align=right'), { width: 100, align: 'right', cleanTitle: '架构全景图', customized: true });

  assert.equal(formatImageLayout(null, { width: 80, align: 'center' }), null);
  assert.equal(formatImageLayout('架构全景图', { width: 80, align: 'center' }), '架构全景图');
  assert.equal(formatImageLayout(null, { width: 50, align: 'left' }), '#w=50&align=left');
  assert.equal(formatImageLayout('#w=50&align=left', { width: 100 }), '#w=100&align=left');
  assert.equal(formatImageLayout('#w=50&align=center', { width: 80 }), null);

  const source = '# 图表排版\n\n![流程图](assets/flow.png)\n\n尾段说明。\n';
  const parsed = parseDocument(source);
  let imagePos = null;
  let imageNode = null;
  parsed.doc.descendants((node, pos) => {
    if (node.type.name === 'image') { imagePos = pos; imageNode = node; }
  });
  assert.ok(imageNode);
  const nextTitle = formatImageLayout(imageNode.attrs.title, { width: 50, align: 'right' });
  const tr = EditorState.create({ doc: parsed.doc }).tr.setNodeMarkup(imagePos, null, { ...imageNode.attrs, title: nextTitle });
  const change = richChange(source, parsed.doc, tr.doc, parsed.ranges);
  const updated = replaceText(source, change);
  assert.ok(updated.includes('![流程图](assets/flow.png "#w=50&align=right")'));
});

test('inline semantic spans (footnotes, ==highlight==, ^sup^, ~sub~) parse with zero offset drift and round-trip cleanly', async () => {
  const { inspectInlineSemanticSpans } = await import('../src/markdown.js');
  const source = [
    '# 交叉引用与行内语义',
    '',
    '化学式 H~2~O 与质能方程 E=mc^2^ 包含 ==关键反应机理== 以及 ~~作废旧公式~~ 的文献引用[^1]与补充说明[^arch]。',
    '',
    '`代码内 ==不解析== ^2^ ~2~ [^1]`',
    '',
    '[^1]: 第一条权威文献出处说明。',
    '',
    '[^arch]: 架构演进补充脚注。',
    '',
  ].join('\n');
  const parsed = parseDocument(source);
  const spans = inspectInlineSemanticSpans(parsed.doc);
  assert.equal(spans.definitions.size, 2);
  assert.equal(spans.definitions.get('1')?.contentText, '第一条权威文献出处说明。');
  assert.equal(spans.definitions.get('arch')?.contentText, '架构演进补充脚注。');
  assert.deepEqual(spans.references.map(r => r.id), ['1', 'arch']);
  assert.deepEqual(spans.marks.map(m => ({ kind: m.kind, text: m.text })), [
    { kind: 'mark', text: '关键反应机理' },
    { kind: 'sup', text: '2' },
    { kind: 'sub', text: '2' },
  ]);

  // Verify zero offset drift for prosePosition <-> sourcePosition after all inline semantic tokens
  const targetWord = '文献引用';
  const srcOffset = source.indexOf(targetWord);
  const pmPos = prosePosition(parsed, srcOffset);
  assert.equal(sourcePosition(parsed, pmPos), srcOffset);

  // Verify serializer does not backslash-escape [^1], ^2^, ~2~, or ==...==
  const serialized = serializer.serialize(parsed.doc);
  assert.ok(serialized.includes('H~2~O'));
  assert.ok(serialized.includes('E=mc^2^'));
  assert.ok(serialized.includes('==关键反应机理=='));
  assert.ok(serialized.includes('[^1]'));
  assert.ok(serialized.includes('[^1]: 第一条权威文献出处说明。'));
});