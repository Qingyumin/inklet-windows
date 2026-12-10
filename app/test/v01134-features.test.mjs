import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  isShellPromptLanguage,
  hasShellPromptLines,
  stripShellPrompts,
} from '../src/code-highlighting.js';
import { parseTsvGrid } from '../src/smart-paste.js';

test('v0.11.34 P1-2: isShellPromptLanguage & hasShellPromptLines detect bash/powershell/cmd/python REPL prompts accurately without false positives on plain JS/SQL', () => {
  assert.equal(isShellPromptLanguage('bash'), true);
  assert.equal(isShellPromptLanguage('powershell title="deploy.ps1"'), true);
  assert.equal(isShellPromptLanguage('console'), true);
  assert.equal(isShellPromptLanguage('javascript'), false);

  assert.equal(hasShellPromptLines('$ pnpm install\n$ pnpm test', 'bash'), true);
  assert.equal(hasShellPromptLines('PS C:\\App> dotnet build -c Release', 'powershell'), true);
  assert.equal(hasShellPromptLines('C:\\Tools> dir /b', ''), true);
  assert.equal(hasShellPromptLines('>>> import math\n>>> math.sqrt(16)\n4.0', 'python'), true);

  // Plain scripts without prompt prefixes should NOT show strip-prompt button
  assert.equal(hasShellPromptLines('const $el = document.querySelector("#app");\nexport default $el;', 'js'), false);
  assert.equal(hasShellPromptLines('echo "hello world"\npnpm run build', 'bash'), false);
});

test('v0.11.34 P1-2: stripShellPrompts strips POSIX $, user@host$, PS>, C:\\>, Python >>>/... while preserving continuations and dropping session stdout', () => {
  const bashSession = [
    '# 安装与测试',
    'dev@ubuntu:~/inklet$ npm ci \\',
    '>   --prefer-offline',
    'added 142 packages in 2s',
    'dev@ubuntu:~/inklet$ npm test',
    'PASS all suites',
  ].join('\n');
  assert.equal(
    stripShellPrompts(bashSession, 'console'),
    '# 安装与测试\nnpm ci \\\n  --prefer-offline\nnpm test',
  );

  const psSnippet = [
    'PS D:\\Inklet> powershell -NoProfile `',
    '>> -File tools/build.ps1',
    'PS D:\\Inklet> node tools/verify-desktop.mjs',
  ].join('\n');
  assert.equal(
    stripShellPrompts(psSnippet, 'pwsh'),
    'powershell -NoProfile `\n-File tools/build.ps1\nnode tools/verify-desktop.mjs',
  );

  const pyRepl = [
    '>>> def add(a, b):',
    '...     return a + b',
    '>>> add(3, 4)',
    '7',
  ].join('\n');
  assert.equal(
    stripShellPrompts(pyRepl, 'python'),
    'def add(a, b):\n    return a + b\nadd(3, 4)',
  );
});

test('v0.11.34 P1-1: parseTsvGrid parses multi-row tab-separated spreadsheet cells and quoted newlines cleanly', () => {
  const raw = 'Q1\t1280\t+12.5%\r\n"Q2\n(预估)"\t1560\t+21.8%\r\n';
  const grid = parseTsvGrid(raw);
  assert.ok(grid);
  assert.equal(grid.length, 2);
  assert.deepEqual(grid[0], ['Q1', '1280', '+12.5%']);
  assert.deepEqual(grid[1], ['Q2\n(预估)', '1560', '+21.8%']);
});

test('v0.11.34 P0 + P1 source invariants: code gutter memoization & collapsed cap, scroll-sync richIndex cache, table column move + TSV grid fill, interactive footnote popover & 0.11.34 summary length', async () => {
  const richSrc = await readFile(new URL('../src/rich-editor.js', import.meta.url), 'utf8');
  assert.match(richSrc, /COLLAPSED_RENDER_CAP\s*=\s*36/, 'collapsed code blocks cap rendered gutter/highlight lines');
  assert.match(richSrc, /lastSyncSignature/, 'code_block nodeView memoizes gutter & highlight DOM sync signature');
  assert.match(richSrc, /moveActiveTableColumn\s*\(/, 'rich-editor implements moveActiveTableColumn');
  assert.match(richSrc, /pasteTsvGridIntoActiveTable\s*\(/, 'rich-editor implements pasteTsvGridIntoActiveTable');
  assert.match(richSrc, /Alt-Shift-ArrowLeft/, 'table column move uses Alt-Shift-ArrowLeft to preserve Alt+Left jump history');
  assert.match(richSrc, /dataset\.codeAction\s*=\s*'copy-clean-cmd'/, 'terminal code block exposes copy-clean-cmd button');
  assert.match(richSrc, /getFootnoteCitationCount\s*\(/, 'rich-editor tracks footnote citation counts');

  const syncSrc = await readFile(new URL('../src/scroll-sync.js', import.meta.url), 'utf8');
  assert.match(syncSrc, /_richIndexCache/, 'ScrollSynchronizer memoizes richIndex viewport binary search');

  const inkletSrc = await readFile(new URL('../src/inklet.js', import.meta.url), 'utf8');
  assert.match(inkletSrc, /appendMissingFootnoteDefinition/, 'inklet.js supports one-click missing footnote definition creation');
  assert.match(inkletSrc, /column-move-left/, 'inklet.js wires column-move-left action');
  assert.match(inkletSrc, /lastOutlineFollowState/, 'followOutline throttles redundant sub-3px layout reads');

  const match = inkletSrc.match(/\['0\.11\.34',\s*'([^']+)',\s*'([^']+)'\]/);
  assert.ok(match, 'inklet.js contains 0.11.34 releaseNotes entry');
  const summary = match[1];
  assert.ok(summary.length >= 16 && summary.length <= 26, `0.11.34 summary length must be 16..26, got ${summary.length}: "${summary}"`);
});
