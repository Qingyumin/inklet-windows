import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeLanguage, parseCodeFenceMeta, replaceCodeFenceLanguage } from '../src/code-highlighting.js';
import { parseDocument } from '../src/markdown.js';
import { interfaceThemes, paperThemes } from '../src/appearance.js';

test('v0.11.27: parseCodeFenceMeta extracts language, {1,3-5} line ranges, linenos flag, and title', () => {
  assert.equal(normalizeLanguage('js{1,3-5}'), 'javascript');
  assert.equal(normalizeLanguage('ts {2, 4-6} linenos title="demo.ts"'), 'typescript');
  assert.equal(normalizeLanguage(''), 'plaintext');

  const meta = parseCodeFenceMeta('ts {1, 3-5, 9} linenos title="app/main.ts"');
  assert.equal(meta.language, 'typescript');
  assert.equal(meta.showLineNumbers, true);
  assert.equal(meta.title, 'app/main.ts');
  assert.deepEqual([...meta.highlightedLines].sort((a, b) => a - b), [1, 3, 4, 5, 9]);

  const plainMeta = parseCodeFenceMeta('python');
  assert.equal(plainMeta.language, 'python');
  assert.equal(plainMeta.showLineNumbers, false);
  assert.equal(plainMeta.highlightedLines.size, 0);
});

test('v0.11.27: replaceCodeFenceLanguage preserves fence meta options when changing language', () => {
  assert.equal(replaceCodeFenceLanguage('js{1,3-5} linenos', 'typescript'), 'typescript{1,3-5} linenos');
  assert.equal(replaceCodeFenceLanguage('python {2-4} title="run.py"', 'rust'), 'rust {2-4} title="run.py"');
  assert.equal(replaceCodeFenceLanguage('javascript', 'plaintext'), '');
  assert.equal(replaceCodeFenceLanguage('javascript {1,2}', 'plaintext'), 'plaintext {1,2}');
});

test('v0.11.27: front_matter node preserves exact YAML entries and renders collapsible header + tag pills spec', () => {
  const md = '---\ntitle: 架构设计手记\ntags: [Markdown, 排版, 零闪烁]\nauthor: Inklet\n---\n\n# 正文标题\n';
  const parsed = parseDocument(md);
  const first = parsed.doc.firstChild;
  assert.equal(first.type.name, 'front_matter');
  assert.equal(first.attrs.entries.length, 3);
  assert.deepEqual(first.attrs.entries, [
    { key: 'title', value: '架构设计手记' },
    { key: 'tags', value: '[ Markdown, 排版, 零闪烁 ]' },
    { key: 'author', value: 'Inklet' },
  ]);

  const domSpec = first.type.spec.toDOM(first);
  assert.equal(domSpec[0], 'table');
  assert.equal(domSpec[1].class, 'front-matter-properties');
  // Uses caption rather than th/td so th and td counts/indices match entry rows 1:1
  const caption = domSpec[2];
  assert.equal(caption[0], 'caption');
  assert.equal(caption[1].class, 'front-matter-card-caption');
  // tbody has 3 rows, second row is tags kind
  const tbody = domSpec[3];
  assert.equal(tbody[0], 'tbody');
  assert.equal(tbody.length - 2, 3);
  assert.equal(tbody[3][1]['data-fm-kind'], 'tags');
});

test('v0.11.27: index.html pre-paint bootstrap palette covers all 15 interfaceThemes and 9 paperThemes', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<!-- INKLET_BOOT_INJECT -->/);
  assert.match(html, /__INKLET_BOOT_SETTINGS__/);
  for (const key of Object.keys(interfaceThemes)) {
    assert.ok(html.includes(`${key}:`), `index.html missing interfaceTheme key: ${key}`);
  }
  for (const key of Object.keys(paperThemes)) {
    const token = key.includes('-') ? `'${key}':` : `${key}:`;
    assert.ok(html.includes(token), `index.html missing paperTheme key: ${key}`);
  }
});
