import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlToMarkdown, tsvToMarkdownTable, isPositionInsideCodeFence, smartPasteMarkdown } from '../src/smart-paste.js';

test('htmlToMarkdown converts rich headings, inline styles, links, and task lists into GFM Markdown', () => {
  const html = `
    <html><body>
      <h2>Sprint Overview</h2>
      <p>Ship <strong>Smart Paste</strong> with <em>zero</em> <del>manual</del> <mark>cleanup</mark>, H<sub>2</sub>O and x<sup>2</sup>, plus <a href="https://example.com/docs">Docs</a>.</p>
      <ul>
        <li><input type="checkbox" checked> Completed parser</li>
        <li><input type="checkbox"> Run Playwright suite</li>
      </ul>
    </body></html>
  `;
  const md = htmlToMarkdown(html);
  assert.match(md, /## Sprint Overview/);
  assert.match(md, /\*\*Smart Paste\*\*/);
  assert.match(md, /\*zero\*/);
  assert.match(md, /~~manual~~/);
  assert.match(md, /==cleanup==/);
  assert.match(md, /H~2~O/);
  assert.match(md, /x\^2\^/);
  assert.match(md, /\[Docs\]\(https:\/\/example\.com\/docs\)/);
  assert.match(md, /- \[x\] Completed parser/);
  assert.match(md, /- \[ \] Run Playwright suite/);
});

test('htmlToMarkdown converts HTML tables with alignment and escapes cell pipes', () => {
  const html = `
    <table>
      <thead>
        <tr>
          <th style="text-align:left">Module</th>
          <th style="text-align:center">Status</th>
          <th style="text-align:right">Score</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>A | Core</td>
          <td align="center"><strong>PASS</strong></td>
          <td align="right">99.5</td>
        </tr>
      </tbody>
    </table>
  `;
  const md = htmlToMarkdown(html);
  assert.match(md, /\| Module \| Status \| Score \|/);
  assert.match(md, /\| :--- \| :---: \| ---: \|/);
  assert.match(md, /\| A \\\| Core \| \*\*PASS\*\* \| 99\.5 \|/);
});

test('htmlToMarkdown preserves fenced code blocks with detected language', () => {
  const html = `<pre><code class="language-typescript">const total: number = items.length;\nconsole.log(total);</code></pre>`;
  const md = htmlToMarkdown(html);
  assert.equal(md, '```typescript\nconst total: number = items.length;\nconsole.log(total);\n```');
});

test('smartPasteMarkdown skips IDE syntax-colored div/span wrappers without semantic tags', () => {
  const vscodeClipboardHtml = `<div style="color:#d4d4d4;background-color:#1e1e1e;font-family:Consolas;"><div><span style="color:#569cd6;">const</span> <span style="color:#9cdcfe;">x</span> = <span style="color:#b5cea8;">42</span>;</div></div>`;
  const plain = 'const x = 42;';
  assert.deepEqual(smartPasteMarkdown({ html: vscodeClipboardHtml, plain }), {
    converted: false,
    kind: 'plain',
    markdown: plain,
  });
});

test('tsvToMarkdownTable and smartPasteMarkdown convert Excel/Sheets TSV grids into GFM tables', () => {
  const tsv = 'Metric\tQ1\tQ2\nRevenue\t1200\t1580\nMargin\t32%\t36%\n';
  const tableMd = tsvToMarkdownTable(tsv);
  assert.equal(
    tableMd,
    [
      '| Metric | Q1 | Q2 |',
      '| --- | ---: | ---: |',
      '| Revenue | 1200 | 1580 |',
      '| Margin | 32% | 36% |',
    ].join('\n')
  );
  assert.deepEqual(smartPasteMarkdown({ html: '', plain: tsv }), {
    converted: true,
    kind: 'tsv',
    markdown: tableMd,
  });
  // Single line with tabs (e.g. indented code) should not become a table
  assert.equal(tsvToMarkdownTable('\tconst indented = true;'), null);
});

test('isPositionInsideCodeFence detects fenced code blocks accurately', () => {
  const doc = '# Title\n\nParagraph text\n\n```python\ndef hello():\n    pass\n```\n\nOutside again';
  assert.equal(isPositionInsideCodeFence(doc, doc.indexOf('Paragraph')), false);
  assert.equal(isPositionInsideCodeFence(doc, doc.indexOf('def hello')), true);
  assert.equal(isPositionInsideCodeFence(doc, doc.indexOf('Outside again')), false);
});
