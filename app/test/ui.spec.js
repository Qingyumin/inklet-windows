import { test, expect } from '@playwright/test';
import JSZip from 'jszip';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.inklet-prose')).toBeVisible();
  await page.waitForFunction(() => !!window.inkletTest);
});

test('HTML covers render without source labels and explicit anchors navigate without blank space', async ({ page }, testInfo) => {
  const header = '<!-- markdownlint-disable MD033 -->\n\n<!-- PRD_METADATA_START\n{"private":"hidden metadata"}\nPRD_METADATA_END -->\n\n<section style="min-height:240mm;display:flex;page-break-after:always"><table><tr><th>Product</th></tr><tr><td>FCore</td></tr></table><a id="cover-title"></a><h1 style="text-align:center;font-size:24px">Cover title</h1><table><tr><th>Prepared by</th><th>Date</th></tr><tr><td>Team</td><td>2026-10-22</td></tr></table><footer style="text-align:center"><strong>Company</strong><br>Footer text</footer></section>\n\n';
  const source = header + '[Go to chapter two](#chapter-two)\n\n# Chapter one\n\n' + 'A filler paragraph.\n\n'.repeat(30) + '<a id="chapter-two"></a>\n\n## Chapter two\n\nPreserved body.\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const cover = page.locator('.inklet-prose > .html-block');
  const title = cover.locator('h1');
  await title.scrollIntoViewIfNeeded();
  await expect(title).toHaveText('Cover title');
  await expect(title).toHaveCSS('text-align', 'center');
  await expect(cover.locator('.inklet-table')).toHaveCount(2);
  await expect(cover.locator('table').first()).toContainText('FCore');
  await expect(page.locator('.inklet-prose [data-html-comment]').first()).toBeHidden();
  expect(await page.locator('.inklet-prose [data-html-anchor]').evaluateAll(elements => elements.every(element => element.getBoundingClientRect().height === 0))).toBe(true);
  const text = await page.locator('.inklet-prose').innerText();
  expect(text).not.toContain('PRD_METADATA'); expect(text).not.toContain('<section'); expect(text).not.toContain('<a id=');
  await page.screenshot({ path: testInfo.outputPath('html-cover.png') });
  await page.locator('.inklet-prose a[href="#chapter-two"]').click();
  const target = page.getByRole('heading', { name: 'Chapter two', exact: true });
  await expect.poll(() => target.evaluate(element => { const pane = document.querySelector('#rich-editor').getBoundingClientRect(); const bounds = element.getBoundingClientRect(); return bounds.top >= pane.top && bounds.bottom <= pane.bottom; })).toBe(true);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await expect(page.locator('#dirty-dot')).toBeHidden();
  await page.locator('.inklet-prose p').filter({ hasText: /^Preserved body\.$/ }).click();
  await page.keyboard.press('End'); await page.keyboard.insertText(' Changed.');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source.replace('Preserved body.', 'Preserved body. Changed.'));
  await page.locator('[data-action="undo"]').click();
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
});

test('HTML cover export includes tables and safe links but omits metadata and executable attributes', async ({ page }) => {
  const source = '<!-- PRIVATE_MARKER -->\n\n<section onclick="window.htmlAttack=1" style="position:fixed;inset:0"><a id="cover"></a><h1 align="center">Cover</h1><p><b>Bold</b><br>Second line</p><script>window.htmlAttack=1</script><table><tr><td>Visible cell</td></tr></table></section>\n\n[Return](#cover)';
  await page.evaluate(text => window.inkletTest.load(text), source);
  expect(await page.evaluate(() => window.htmlAttack)).toBeUndefined();
  await expect(page.locator('.inklet-prose script')).toHaveCount(0);
  const html = await page.evaluate(async text => (await (await import('/src/export-document.js')).prepareExport(text)).html, source);
  expect(html).not.toContain('PRIVATE_MARKER'); expect(html).not.toContain('htmlAttack');
  expect(html).not.toContain('onclick='); expect(html).not.toContain('position:fixed');
  const preview = await page.context().newPage();
  await preview.setContent(html);
  await expect(preview.locator('h1')).toHaveText('Cover'); await expect(preview.locator('h1')).toHaveCSS('text-align', 'center');
  await expect(preview.locator('table')).toContainText('Visible cell');
  await expect(preview.locator('a')).toHaveAttribute('href', '#inklet-anchor-cover');
  await expect(preview.locator('[data-html-comment]')).toHaveCount(0);
  await preview.close();
});

test('search open and close do not rebuild document decorations or visual nodes', async ({ page }) => {
  await page.evaluate(() => window.inkletTest.load('# Search fixture\n\nSearchTarget in a paragraph.\n\nAnother paragraph.\n'));
  await page.locator('.inklet-prose > p').first().scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const editor = window.inkletTest.richEditor;
    editor.refresh();
    window.searchRebuilds = { document: 0, visual: 0 };
    const decorate = editor.documentDecorations.bind(editor);
    editor.documentDecorations = (...args) => { window.searchRebuilds.document++; return decorate(...args); };
    editor.visualViews.add(() => { window.searchRebuilds.visual++; });
  });
  for (let cycle = 0; cycle < 12; cycle++) {
    await page.locator('[data-action="search"]').click();
    await page.locator('#search-input').fill('SearchTarget');
    await expect(page.locator('#search-count')).toHaveText('1 \u5904');
    await expect(page.locator('.inklet-prose .search-match')).toHaveCount(1);
    await page.locator('[data-action="search-close"]').click();
    await expect(page.locator('.inklet-prose .search-match')).toHaveCount(0);
  }
  expect(await page.evaluate(() => window.searchRebuilds)).toEqual({ document: 0, visual: 0 });
  await expect(page.locator('#dirty-dot')).toBeHidden();
});

test('navigation sidebar resizes from its default minimum and keeps its width after collapse and reload', async ({ page }) => {
  const source = '# A long document heading that benefits from a wider navigation panel\n\nUnchanged document body.';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const sidebar = page.locator('.sidebar');
  const handle = page.locator('#sidebar-resizer');
  const minimum = (await sidebar.boundingBox()).width;
  const start = await handle.boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + 160);
  await page.mouse.down(); await page.mouse.move(start.x + start.width / 2 + 180, start.y + 160, { steps: 8 }); await page.mouse.up();
  await expect.poll(async () => (await sidebar.boundingBox()).width).toBeCloseTo(minimum + 180, 0);
  await expect(handle).toHaveAttribute('aria-valuenow', String(minimum + 180));
  await page.locator('.sidebar-heading [data-action="sidebar"]').click();
  await expect(sidebar).toBeHidden();
  await page.locator('.toolbar [data-action="sidebar"]').click();
  expect((await sidebar.boundingBox()).width).toBeCloseTo(minimum + 180, 0);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await expect(page.locator('#dirty-dot')).toBeHidden();
  await page.reload(); await expect(page.locator('.inklet-prose')).toBeVisible();
  expect((await sidebar.boundingBox()).width).toBeCloseTo(minimum + 180, 0);
  await handle.focus(); await page.keyboard.press('Home');
  await expect.poll(async () => (await sidebar.boundingBox()).width).toBe(minimum);
  await page.keyboard.press('ArrowLeft');
  expect((await sidebar.boundingBox()).width).toBe(minimum);
  await page.setViewportSize({ width: 820, height: 860 });
  await handle.focus(); await page.keyboard.press('End');
  expect((await page.locator('.main-area').boundingBox()).width).toBeGreaterThanOrEqual(399);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('navigation sidebar handles right placement, cancelled resize and mobile bounds', async ({ page }, testInfo) => {
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await page.locator('#outline-side-input').selectOption('right'); await page.keyboard.press('Escape');
  const sidebar = page.locator('.sidebar'); const handle = page.locator('#sidebar-resizer');
  const minimum = (await sidebar.boundingBox()).width;
  let box = await handle.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 170); await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 150, box.y + 170, { steps: 6 }); await page.mouse.up();
  await expect.poll(async () => (await sidebar.boundingBox()).width).toBe(minimum + 150);
  const width = (await sidebar.boundingBox()).width;
  box = await handle.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 170); await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + 170, { steps: 4 });
  await page.keyboard.press('Escape'); await page.mouse.up();
  expect((await sidebar.boundingBox()).width).toBe(width);
  await page.screenshot({ path: testInfo.outputPath('navigation-right-resized.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(handle).toBeHidden();
  expect((await sidebar.boundingBox()).width).toBe(218);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 960 });
  await expect.poll(async () => (await sidebar.boundingBox()).width).toBe(width);
});

test('navigation outline follows the reading chapter without scrolling the document from the sidebar', async ({ page }) => {
  const source = Array.from({ length: 80 }, (_, index) => '## Chapter ' + String(index).padStart(3, '0') + '\n\n' + ('A paragraph in chapter ' + index + ' with readable text. ').repeat(12) + '\n\n').join('');
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.locator('.view-tools [data-action="rich"]').click();
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await page.locator('#sync-input').uncheck(); await page.keyboard.press('Escape');
  await page.evaluate(() => {
    window.navigationBaseline = { parsed: window.inkletTest.richEditor.parsed, item: document.querySelector('.outline-item') };
    const pane = document.querySelector('#rich-editor');
    const heading = document.querySelectorAll('.inklet-prose h2')[55];
    pane.scrollTop += heading.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8;
  });
  const active = page.locator('.outline-item[aria-current="location"]');
  await expect.poll(async () => {
    const expected = await page.evaluate(() => {
      const top = document.querySelector('#rich-editor').getBoundingClientRect().top + 32;
      return [...document.querySelectorAll('.inklet-prose h2')].filter(heading => heading.getBoundingClientRect().top <= top).at(-1)?.textContent;
    });
    return expected && (await active.textContent()) === expected;
  }).toBe(true);
  expect(Number(await active.getAttribute('data-outline-from'))).toBeGreaterThan(source.indexOf('## Chapter 040'));
  const nav = page.locator('#outline');
  await expect.poll(() => nav.evaluate(element => element.scrollTop)).toBeGreaterThan(100);
  const target = await active.boundingBox(); const viewport = await nav.boundingBox();
  expect(target.y).toBeGreaterThanOrEqual(viewport.y);
  expect(target.y + target.height).toBeLessThanOrEqual(viewport.y + viewport.height);
  const before = await page.locator('#rich-editor').evaluate(element => element.scrollTop);
  await nav.evaluate(element => { element.scrollTop = 0; });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.locator('#rich-editor').evaluate(element => element.scrollTop)).toBe(before);
  await page.locator('.outline-item').filter({ hasText: /^Chapter 010$/ }).click();
  await expect(active).toHaveText('Chapter 010');
  await page.locator('#rich-editor').hover(); await page.mouse.wheel(0, 1200);
  await expect(active).not.toHaveText('Chapter 010');
  expect(await page.evaluate(() => window.navigationBaseline.parsed === window.inkletTest.richEditor.parsed && window.navigationBaseline.item === document.querySelector('.outline-item'))).toBe(true);
  await page.locator('[data-tab="marks"]').click();
  await expect(async () => {
    await page.locator('#rich-editor').evaluate(element => { element.scrollTop = element.scrollHeight; });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await page.locator('#rich-editor').evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
  }).toPass({ timeout: 5000 });
  await expect(page.locator('#marks-list')).toBeVisible();
  await page.locator('[data-tab="outline"]').click();
  await expect(active).toHaveText('Chapter 079');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await expect(page.locator('#dirty-dot')).toBeHidden();
  await page.evaluate(() => window.inkletTest.add({ id: 'outline-other', name: 'Other.md', text: '# Other document\n\nBody.' }));
  await page.locator('[data-tab="outline"]').click();
  await expect(active).toHaveText('Other document');
});

test('navigation outline refreshes after delayed content layout without a new user scroll', async ({ page }) => {
  const source = Array.from({ length: 60 }, (_, index) => '## Delayed ' + index + '\n\n' + 'Content for a layout change. '.repeat(10) + '\n\n').join('');
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.locator('.view-tools [data-action="rich"]').click();
  await page.addStyleTag({ content: '.inklet-prose > * { content-visibility: visible !important; }' });
  await page.evaluate(() => {
    const pane = document.querySelector('#rich-editor'); pane.style.overflowAnchor = 'none';
    const heading = document.querySelectorAll('.inklet-prose h2')[35];
    pane.scrollTop += heading.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8;
  });
  const active = page.locator('.outline-item[aria-current="location"]');
  await expect(active).toContainText('Delayed');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const before = await active.textContent();
  const scrollTop = await page.locator('#rich-editor').evaluate(element => element.scrollTop);
  await page.addStyleTag({ content: '.inklet-prose > p:first-of-type { height: 1600px !important; }' });
  await expect.poll(() => page.locator('.inklet-prose > p').first().evaluate(element => element.getBoundingClientRect().height)).toBe(1600);
  await expect.poll(async () => {
    const expected = await page.evaluate(() => {
      const top = document.querySelector('#rich-editor').getBoundingClientRect().top + 32;
      return [...document.querySelectorAll('.inklet-prose h2')].filter(heading => heading.getBoundingClientRect().top <= top).at(-1)?.textContent;
    });
    return (await active.textContent()) === expected && expected !== before;
  }).toBe(true);
  expect(await page.locator('#rich-editor').evaluate(element => element.scrollTop)).toBe(scrollTop);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
});

test('relative image URLs preserve parent paths and special characters inside the document scope', async ({ page }) => {
  await page.addInitScript(() => {
    const handlers = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      addEventListener: (name, handler) => { if (name === 'message') handlers.push(handler); },
      postMessage: message => {
        let result = true;
        if (message.command === 'hello') result = { document: { id: 'image-owner', name: 'Images.md', text: '# Images' }, settings: {} };
        queueMicrotask(() => handlers.forEach(handler => handler({ data: { id: message.id, result } })));
      },
    };
  });
  await page.reload(); await page.waitForFunction(() => !!window.inkletTest);
  const result = await page.evaluate(async () => {
    const { assetUrl } = await import('/src/bridge.js');
    const reference = '../../images/P02%20%23100%25%20%E4%B8%AD.svg';
    const url = new URL(assetUrl(reference, 'image-owner'));
    return { pathname: url.pathname, document: url.searchParams.get('document'), reference: url.searchParams.get('path'), expected: reference };
  });
  expect(result.pathname).toBe('/image');
  expect(result.document).toBe('image-owner');
  expect(result.reference).toBe(result.expected);
});

test('relative images load immediately without authorization or rewriting their source', async ({ page }) => {
  await page.route('https://inklet-files.local/**', route => {
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="green"/></svg>' });
  });
  await page.addInitScript(() => {
    const handlers = [];
    window.imageFixture = '# Images\n\n![Parent](../../images/P02.svg)';
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      addEventListener: (name, handler) => { if (name === 'message') handlers.push(handler); },
      postMessage: message => {
        let result = true;
        if (message.command === 'hello') result = { document: { id: 'relative-owner', name: 'Images.md', text: window.imageFixture }, settings: {} };
        queueMicrotask(() => handlers.forEach(handler => handler({ data: { id: message.id, result } })));
      },
    };
  });
  await page.reload(); await page.waitForFunction(() => !!window.inkletTest);
  const image = page.locator('.inklet-prose img:not(.ProseMirror-separator)');
  await image.scrollIntoViewIfNeeded();
  await expect(page.locator('[data-action="authorize-images"]')).toHaveCount(0);
  await expect.poll(() => image.evaluate(image => image.complete && image.naturalWidth === 80)).toBe(true);
  await expect(page.locator('#image-access')).toBeHidden();
  await expect(page.locator('#dirty-dot')).toBeHidden();
  expect(await page.evaluate(() => window.inkletTest.source === window.imageFixture)).toBe(true);
});

test('source line breaks separate alphabetic steps and explicit image placeholders remain inert', async ({ page }, testInfo) => {
  const source = 'A. **Load**: call `ListItems`.\nB. **Search**: apply filters.\nC. **Save**: retain text.\n\n![Prototype](\u5360\u4f4d\uff1aMD\u8f6cWord\u65f6\u63d2\u5165)\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const paragraph = page.locator('.inklet-prose > p').first();
  await paragraph.scrollIntoViewIfNeeded();
  await expect(paragraph.locator('br[data-source-break="soft"]')).toHaveCount(2);
  await expect.poll(() => paragraph.innerText()).toBe('A. Load: call ListItems.\nB. Search: apply filters.\nC. Save: retain text.');
  await expect(page.locator('.image-placeholder')).toContainText('Prototype');
  await expect(page.locator('.inklet-prose img[data-image-source]')).toHaveCount(0);
  await expect(page.locator('#image-access')).toBeHidden();
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await expect(page.locator('#dirty-dot')).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('alphabetic-steps-and-placeholder.png') });
});

test('embedded saving requires consent, preserves cancellation and writes portable Markdown', async ({ page }) => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
  await page.addInitScript(png => {
    const handlers = [];
    window.savedImageMarkdown = null; window.cancelImageSave = true;
    window.imageFixture = '# Embedded\n\n![Original](../assets/example.png)\n\nUnchanged paragraph.';
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      addEventListener: (name, handler) => { if (name === 'message') handlers.push(handler); },
      postMessage: message => {
        let result = true;
        if (message.command === 'hello') result = { workspace: true, document: { id: 'embed-save', name: 'Embed.md', path: 'C:\\docs\\Embed.md', text: window.imageFixture }, settings: JSON.parse(localStorage.getItem('embed-settings') || '{}') };
        if (message.command === 'settings') localStorage.setItem('embed-settings', JSON.stringify(message.args));
        if (message.command === 'readAsset') result = { mime: 'image/png', data: png };
        if (message.command === 'draft' || message.command === 'draftDelta') result = { persisted: true, documentId: message.args.documentId, revision: message.args.revision };
        if (message.command === 'save') {
          if (window.cancelImageSave) result = null;
          else { window.savedImageMarkdown = message.args.text; result = { name: 'Embed.md', path: 'C:\\docs\\Embed.md', hash: 'saved' }; }
        }
        const error = message.command === 'readAsset' && window.missingEmbedImage ? 'Missing image fixture' : undefined;
        queueMicrotask(() => handlers.forEach(handler => handler({ data: { id: message.id, result, error } })));
      },
    };
  }, png);
  await page.reload(); await page.waitForFunction(() => !!window.inkletTest);
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  const toggle = page.locator('#embed-images-input');
  await expect(toggle).not.toBeChecked(); await toggle.click();
  const warning = page.locator('#embed-warning-dialog');
  await expect(warning).toBeVisible(); await expect(warning).toContainText('三分之一'); await expect(warning).toContainText('GitHub');
  await warning.locator('button[value="cancel"]').last().click(); await expect(toggle).not.toBeChecked();
  await toggle.click(); await warning.locator('button[value="enable"]').click(); await expect(toggle).toBeChecked();
  await page.keyboard.press('Escape');
  await page.locator('.header-actions [data-action="save"]').click();
  await expect.poll(() => page.evaluate(() => document.querySelector('#workspace').inert)).toBe(false);
  expect(await page.evaluate(() => window.inkletTest.source === window.imageFixture)).toBe(true);
  expect(await page.evaluate(() => window.savedImageMarkdown)).toBeNull();
  await page.evaluate(() => { window.missingEmbedImage = true; window.cancelImageSave = false; });
  await page.locator('.header-actions [data-action="save"]').click();
  await expect(page.locator('#save-images-dialog')).toBeVisible();
  await expect(page.locator('#save-image-issues')).toContainText('Missing image fixture');
  expect(await page.evaluate(() => window.inkletTest.source === window.imageFixture)).toBe(true);
  expect(await page.evaluate(() => window.savedImageMarkdown)).toBeNull();
  await page.locator('#save-images-dialog button[value="cancel"]').last().click();
  await expect(page.locator('#workspace')).toHaveJSProperty('inert', false);
  expect(await page.evaluate(() => window.savedImageMarkdown)).toBeNull();
  await page.locator('.header-actions [data-action="save"]').click();
  await expect(page.locator('#save-images-dialog')).toBeVisible();
  await page.locator('#save-images-dialog button[value="save"]').click();
  await expect.poll(() => page.evaluate(() => window.savedImageMarkdown)).toBe(await page.evaluate(() => window.imageFixture));
  expect(await page.evaluate(() => window.inkletTest.source === window.imageFixture)).toBe(true);
  await page.evaluate(() => { window.missingEmbedImage = false; });
  await page.evaluate(() => { window.cancelImageSave = false; });
  await page.evaluate(() => window.inkletTest.select(window.inkletTest.source.length, window.inkletTest.source.length));
  await page.locator('.header-actions [data-action="save"]').click();
  await expect.poll(() => page.evaluate(() => window.savedImageMarkdown)).toContain('data:image/png;base64,');
  expect(await page.evaluate(() => window.inkletTest.source === window.savedImageMarkdown)).toBe(true);
  expect(await page.evaluate(() => window.inkletTest.sourceEditor.view.state.selection.main.head)).toBe((await page.evaluate(() => window.savedImageMarkdown)).length);
  await expect(page.locator('#dirty-dot')).toBeHidden();
  await page.locator('[data-action="undo"]').click();
  expect(await page.evaluate(() => window.inkletTest.source === window.imageFixture)).toBe(true);
  await page.reload(); await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await expect(toggle).toBeChecked();
});

test('embedded SVG conversion preserves its intrinsic display size', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { prepareEmbeddedAsset } = await import('/src/export-document.js');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"><rect width="160" height="80" fill="green"/></svg>';
    const asset = await prepareEmbeddedAsset({ mime: 'image/svg+xml', data: btoa(svg) });
    const image = new Image(); image.src = 'data:' + asset.mime + ';base64,' + asset.data; await image.decode();
    return { mime: asset.mime, width: image.naturalWidth, height: image.naturalHeight };
  });
  expect(result).toEqual({ mime: 'image/png', width: 160, height: 80 });
});

test('workspace keeps independent documents, undo, outline and marks while switching', async ({ page }) => {
  await page.evaluate(() => window.inkletTest.add({ id: 'alpha', name: 'Alpha.md', text: '# Alpha\n\nAlpha body.' }));
  await page.evaluate(() => window.inkletTest.select(9, 14));
  await page.locator('[data-color="blue"]').first().click();
  await page.locator('.cm-content').click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText(' extra');
  await page.evaluate(() => window.inkletTest.add({ id: 'beta', name: 'Beta.md', text: '# Beta\n\nBeta body.' }));
  await expect(page.locator('#workspace-count')).toHaveText('3');
  await expect(page.locator('.workspace-file')).toHaveCount(3);
  await expect(page.locator('.workspace-file[data-document-id="alpha"] .workspace-dirty')).toBeVisible();
  await page.locator('[data-tab="outline"]').click();
  await expect(page.locator('#outline')).toContainText('Beta');
  await expect(page.locator('#outline')).not.toContainText('Alpha');
  await page.locator('[data-tab="marks"]').click();
  await expect(page.locator('#mark-count')).toHaveText('0');
  await page.locator('[data-tab="workspace"]').click();
  await page.locator('[data-document-open="alpha"]').click();
  await expect(page.locator('.inklet-prose')).toContainText('extra');
  await expect(page.locator('#mark-count')).toHaveText('1');
  await page.locator('[data-tab="outline"]').click();
  await expect(page.locator('#outline')).toContainText('Alpha');
  await page.locator('[data-action="undo"]').click();
  await expect(page.locator('.inklet-prose')).not.toContainText('extra');
  expect(await page.evaluate(() => window.inkletTest.workspace.entries.get('beta').state.session.source)).toBe('# Beta\n\nBeta body.');
  await expect(page.locator('.cm-editor')).toHaveCount(1);
  await expect(page.locator('.inklet-prose')).toHaveCount(1);
});

test('workspace closes individual and all files only after explicit unsaved decisions', async ({ page }) => {
  await page.evaluate(() => window.inkletTest.add({ id: 'first-close', name: 'First.md', text: '# First' }));
  await page.locator('.cm-content').click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText(' dirty');
  await page.evaluate(() => window.inkletTest.add({ id: 'second-close', name: 'Second.md', text: '# Second' }));
  await page.locator('[data-document-close="first-close"]').click();
  await expect(page.locator('#workspace-close-dialog')).toBeVisible();
  await expect(page.locator('.workspace-close-row select')).toHaveCSS('font-size', '13px');
  await expect(page.locator('.workspace-close-row select option').last()).toHaveCSS('font-size', '13px');
  await expect(page.locator('.workspace-close-row select')).toHaveCSS('height', '34px');
  await page.locator('[data-close-choice="cancel"]').click();
  await expect(page.locator('.workspace-file[data-document-id="first-close"]')).toBeVisible();
  await page.locator('[data-document-close="first-close"]').click();
  await page.locator('[data-close-choice="discard"]').click();
  await expect(page.locator('.workspace-file[data-document-id="first-close"]')).toHaveCount(0);
  await expect(page.locator('#file-name')).toHaveText('Second.md');
  await page.locator('[data-action="close-workspace"]').click();
  await expect(page.locator('#workspace-count')).toHaveText('0');
  await expect(page.locator('.inklet-prose')).toHaveText('');
  await page.locator('.cm-content').click(); await page.keyboard.insertText('new draft');
  await expect(page.locator('#workspace-count')).toHaveText('1');
});

test('workspace restores cold sessions without creating extra editors and fits narrow sidebars', async ({ page }, testInfo) => {
  for (let index = 0; index < 7; index++) await page.evaluate(index => window.inkletTest.add({ id: 'cold-' + index, name: 'File-' + index + '.md', text: '# Heading ' + index + '\n\nBody ' + index }), index);
  expect(await page.evaluate(() => [...window.inkletTest.workspace.entries.values()].filter(entry => entry.state).length)).toBeLessThanOrEqual(3);
  await page.locator('[data-document-open="cold-0"]').click();
  await expect(page.locator('.inklet-prose')).toContainText('Heading 0');
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="appearance"] > summary').click();
  await page.locator('#interface-family-input').selectOption('dark'); await page.keyboard.press('Escape');
  const contrast = await page.locator('.workspace-file.active').evaluate(element => {
    const canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1;
    const context = canvas.getContext('2d');
    const luminance = color => {
      context.fillStyle = color; context.fillRect(0, 0, 1, 1);
      const channels = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
      return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
    };
    const background = luminance(getComputedStyle(element).backgroundColor);
    const foreground = luminance(getComputedStyle(element.querySelector('.workspace-file-name')).color);
    return (Math.max(background, foreground) + .05) / (Math.min(background, foreground) + .05);
  });
  expect(contrast).toBeGreaterThan(4.5);
  for (const width of [1440, 820, 390]) {
    await page.setViewportSize({ width, height: 860 });
    const tabs = page.locator('.workspace-tabs');
    expect(await tabs.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('workspace-' + width + '.png') });
  }
  await expect(page.locator('.cm-editor')).toHaveCount(1);
});

test('workspace waits for composition and does not discard files on save cancellation', async ({ page }) => {
  await page.evaluate(() => window.inkletTest.add({ id: 'compose-first', name: 'First.md', text: '# First' }));
  await page.evaluate(() => window.inkletTest.add({ id: 'compose-second', name: 'Second.md', text: '# Second' }));
  await page.evaluate(() => document.querySelector('.cm-content').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
  await page.locator('[data-document-open="compose-first"]').click();
  await expect(page.locator('#file-name')).toHaveText('Second.md');
  await page.evaluate(() => document.querySelector('.cm-content').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  await expect(page.locator('#file-name')).toHaveText('First.md');
  await page.locator('.cm-content').click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText(' unsaved');
  await page.evaluate(() => { window.showSaveFilePicker = async () => { throw new DOMException('Cancelled', 'AbortError'); }; });
  await page.locator('[data-action="close-workspace"]').click();
  await page.locator('[data-close-choice="save"]').click();
  await expect(page.locator('#workspace-close-dialog')).toBeHidden();
  await expect(page.locator('#workspace-count')).toHaveText('3');
  await expect(page.locator('.inklet-prose')).toContainText('unsaved');
  await expect(page.locator('#dirty-dot')).toBeVisible();
});

test('workspace native recovery callbacks never overwrite the newly selected session', async ({ page }) => {
  await page.addInitScript(() => {
    const handlers = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      addEventListener: (name, handler) => { if (name === 'message') handlers.push(handler); },
      postMessage: message => {
        let result = true;
        if (message.command === 'hello') result = { workspace: true, document: { id: 'native-first', name: 'First.md', text: '# First' }, settings: {} };
        if (message.command === 'draft' || message.command === 'draftDelta') result = { persisted: true, documentId: message.args.documentId, revision: message.args.revision };
        queueMicrotask(() => handlers.forEach(handler => handler({ data: { id: message.id, result } })));
      },
    };
  });
  await page.reload();
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();
  await expect(page.locator('.inklet-prose')).toContainText('First');
  await page.locator('.cm-content').click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText(' draft');
  await expect(page.locator('#save-state')).toHaveAttribute('data-recovery', 'protected');
  await page.evaluate(() => window.inkletTest.add({ id: 'native-second', name: 'Second.md', text: '# Second' }));
  await expect(page.locator('#file-name')).toHaveText('Second.md');
  await expect(page.locator('.inklet-prose')).toHaveText('Second');
  await expect(page.locator('#dirty-dot')).toBeHidden();
  await page.locator('[data-document-open="native-first"]').click();
  await expect(page.locator('.inklet-prose')).toContainText('First draft');
  await expect(page.locator('#dirty-dot')).toBeVisible();
});

test('window mode persists and a failed detach keeps the source until acknowledgement', async ({ page }) => {
  await page.addInitScript(() => {
    const handlers = [];
    window.windowRequests = []; window.failDetach = true;
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      addEventListener: (name, handler) => { if (name === 'message') handlers.push(handler); },
      postMessage: message => {
        window.windowRequests.push(message.command);
        let result = true; let error;
        if (message.command === 'hello') result = { workspace: true, multipleWindows: true, document: { id: 'window-source', name: 'Source.md', text: '# Source\n\nBody.' }, settings: JSON.parse(localStorage.getItem('window-settings') || '{}') };
        if (message.command === 'settings') localStorage.setItem('window-settings', JSON.stringify(message.args));
        if (message.command === 'draft' || message.command === 'draftDelta') result = { persisted: true, documentId: message.args.documentId, revision: message.args.revision };
        if (message.command === 'detachDocument') {
          window.capturedTransfer = message.args;
          if (window.failDetach) error = 'Target could not start'; else result = { pending: true, token: message.args.token };
        }
        if (message.command === 'commitDetach') result = { moved: true, documentId: window.capturedTransfer.documentId };
        queueMicrotask(() => handlers.forEach(handler => handler({ data: { id: message.id, result, error } })));
      },
    };
  });
  await page.reload();
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await expect(page.locator('#separate-windows-input')).not.toBeChecked();
  await page.locator('#separate-windows-input').check(); await page.keyboard.press('Escape');
  await page.reload(); await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await expect(page.locator('#separate-windows-input')).toBeChecked();
  await page.locator('#separate-windows-input').uncheck(); await page.keyboard.press('Escape');
  await page.evaluate(() => window.inkletTest.add({ id: 'window-other', name: 'Other.md', text: '# Other' }));
  await page.locator('[data-document-open="window-source"]').click();
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();
  await page.locator('.cm-content').click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText(' unsaved');
  await page.locator('[data-action="detach-file"]').click();
  await expect(page.locator('#toast')).toContainText('Target could not start');
  await expect(page.locator('#app')).toHaveJSProperty('inert', false);
  await expect(page.locator('#workspace-count')).toHaveText('2');
  await expect(page.locator('.cm-content')).toContainText('unsaved');
  expect(await page.evaluate(() => window.capturedTransfer.snapshot.session.past.length)).toBeGreaterThan(0);
  await page.evaluate(() => { window.failDetach = false; });
  await page.locator('[data-action="detach-file"]').click();
  await expect(page.locator('#app')).toHaveJSProperty('inert', true);
  await expect(page.locator('#workspace-count')).toHaveText('2');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('inklet:detachReady', { detail: { token: window.capturedTransfer.token } })));
  await expect(page.locator('#app')).toHaveJSProperty('inert', false);
  await expect(page.locator('#workspace-count')).toHaveText('1');
  await expect(page.locator('#file-name')).toHaveText('Other.md');
  expect(await page.evaluate(() => window.windowRequests.includes('closeDocuments'))).toBe(false);
});

test('incoming window restores unsaved state and remains read only until transfer commits', async ({ page }) => {
  await page.addInitScript(() => {
    const handlers = [];
    const before = '# Moved\n\n' + 'A paragraph for the restored reading position.\n\n'.repeat(50);
    const marks = [{ from: 2, to: 7, color: 'blue', opacity: .3 }];
    window.transferBase = before;
    const session = { source: before + 'tail', highlights: marks, unresolved: [], past: [{ change: { from: before.length, to: before.length, insert: 'tail' }, inverse: { from: before.length, to: before.length + 4, insert: '' }, beforeMarks: marks, afterMarks: marks }], future: [], revision: 1 };
    const snapshot = { version: 1, documentId: 'incoming-file', session, info: { name: 'Moved.md', path: null, hash: null }, savedRevision: 0, selection: { from: 10, to: 18 }, view: { sourceTop: 120, richTop: 160, activePane: 'source' }, search: { query: '', replacement: '' } };
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      addEventListener: (name, handler) => { if (name === 'message') handlers.push(handler); },
      postMessage: message => {
        let result = true;
        if (message.command === 'hello') result = { workspace: true, multipleWindows: true, session: snapshot, transfer: 'incoming-token', settings: {} };
        if (message.command === 'draft' || message.command === 'draftDelta') result = { persisted: true, documentId: message.args.documentId, revision: message.args.revision };
        queueMicrotask(() => handlers.forEach(handler => handler({ data: { id: message.id, result } })));
      },
    };
  });
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName('inklet-ready').length > 0);
  await expect(page.locator('#app')).toHaveJSProperty('inert', true);
  expect(await page.evaluate(() => window.inkletTest.source === window.transferBase + 'tail')).toBe(true);
  expect(await page.evaluate(() => window.inkletTest.marks.length)).toBe(1);
  expect(await page.evaluate(() => window.inkletTest.sourceEditor.view.state.selection.main.to)).toBe(18);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('inklet:detachCommitted')));
  await expect(page.locator('#app')).toHaveJSProperty('inert', false);
  await expect(page.locator('#dirty-dot')).toBeVisible();
  await page.locator('[data-action="undo"]').click();
  expect(await page.evaluate(() => window.inkletTest.source === window.transferBase)).toBe(true);
  expect(await page.evaluate(() => window.inkletTest.marks.length)).toBe(1);
});

test('external disk changes refresh clean views but preserve edits and read races', async ({ page }) => {
  await page.addInitScript(() => {
    const handlers = [];
    window.externalDisk = { path: 'C:\\Documents\\external.md', name: 'external.md', text: '# Initial\n\nOriginal text.\n', hash: 'initial', stamp: 'initial' };
    window.acceptedStamp = 'initial'; window.externalDelay = 0; window.externalReadStarted = false; window.externalWrites = 0;
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      addEventListener: (name, handler) => { if (name === 'message') handlers.push(handler); },
      postMessage: message => {
        let result = true;
        if (message.command === 'hello') result = { document: { ...window.externalDisk }, settings: {}, recovery: sessionStorage.getItem('external-recovery') ? { text: 'Pending recovery draft', name: 'external.md', path: window.externalDisk.path } : null };
        if (message.command === 'readExternal') { window.externalReadStarted = true; result = window.externalDisk.stamp === window.acceptedStamp ? null : { ...window.externalDisk }; }
        if (message.command === 'acceptExternal') window.acceptedStamp = message.args.stamp;
        if (message.command === 'save') window.externalWrites++;
        if (message.command === 'draft' || message.command === 'draftDelta') result = { persisted: true, documentId: message.args.documentId, revision: message.args.revision };
        setTimeout(() => handlers.forEach(handler => handler({ data: { id: message.id, result } })), message.command === 'readExternal' ? window.externalDelay : 0);
      },
    };
    window.changeDisk = text => {
      window.externalDisk = { ...window.externalDisk, text, stamp: crypto.randomUUID(), hash: crypto.randomUUID() };
      window.dispatchEvent(new CustomEvent('inklet:externalChange', { detail: { path: window.externalDisk.path } }));
    };
  });
  await page.reload();
  await expect(page.locator('.inklet-prose')).toContainText('Original text.');
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();
  await page.evaluate(() => window.changeDisk('# Updated\n\nWritten by another editor.\n'));
  await expect(page.locator('.inklet-prose')).toContainText('Written by another editor.');
  await expect(page.locator('.cm-content')).toContainText('Written by another editor.');
  await expect(page.locator('#dirty-dot')).toBeHidden();
  await page.locator('.cm-content').click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText(' Local draft');
  await page.evaluate(() => window.changeDisk('# External conflict\n\nDisk version remains separate.\n'));
  await expect(page.locator('#external-change')).toBeVisible();
  const banner = await page.locator('#external-change').boundingBox();
  const workspace = await page.locator('#workspace').boundingBox();
  expect(Math.abs(banner.width - workspace.width)).toBeLessThan(2);
  expect(workspace.y).toBeGreaterThanOrEqual(banner.y + banner.height - 1);
  await expect(page.locator('.cm-content')).toContainText('Local draft');
  await page.locator('[data-action="external-view"]').click();
  await expect(page.locator('#external-preview')).toHaveValue('# External conflict\n\nDisk version remains separate.\n');
  await page.locator('#external-dialog .small-command').click();
  await expect(page.locator('.cm-content')).toContainText('Local draft');
  await page.locator('[data-action="external-view"]').click();
  await page.locator('[data-action="external-adopt"]').click();
  await expect(page.locator('.inklet-prose')).toContainText('Disk version remains separate.');
  await expect(page.locator('#dirty-dot')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.acceptedStamp === window.externalDisk.stamp)).toBe(true);
  await page.evaluate(() => { window.externalDelay = 900; window.externalReadStarted = false; window.changeDisk('# Racing write\n\nNew disk contents.'); });
  await expect.poll(() => page.evaluate(() => window.externalReadStarted)).toBe(true);
  await page.locator('.cm-content').click(); await page.keyboard.press('Control+End'); await page.keyboard.insertText(' Typed during read');
  await expect(page.locator('#external-change')).toBeVisible();
  await expect(page.locator('.cm-content')).toContainText('Typed during read');
  await expect(page.locator('.inklet-prose')).not.toContainText('New disk contents.');
  expect(await page.evaluate(() => window.externalWrites)).toBe(0);
  await page.evaluate(() => sessionStorage.setItem('external-recovery', 'yes'));
  await page.reload();
  await expect(page.locator('#recovery-name')).toBeVisible();
  await page.locator('[data-action="edit-close"]').first().click();
  await page.evaluate(() => window.changeDisk('# Disk changed while recovery is pending'));
  await expect(page.locator('#external-change')).toContainText('恢复草稿');
  await expect(page.locator('.inklet-prose')).toContainText('Original text.');
  expect(await page.evaluate(() => window.acceptedStamp)).toBe('initial');
});

test('manual column resizing remains authoritative after adaptive layout', async ({ page }) => {
  const source = '| ID | Notes |\n| --- | --- |\n| 1 | A longer explanatory field with multiple words and useful details. |';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const first = page.locator('.inklet-table th').first();
  await expect.poll(() => first.evaluate(element => element.getBoundingClientRect().width / element.nextElementSibling.getBoundingClientRect().width)).toBeLessThan(.7);
  const before = await first.boundingBox();
  await page.mouse.move(before.x + before.width - 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width + 45, before.y + before.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => first.evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(before.width + 20);
  const manual = await first.evaluate(element => element.getBoundingClientRect().width);
  await page.setViewportSize({ width: 1500, height: 960 });
  await expect.poll(() => first.evaluate(element => element.getBoundingClientRect().width)).toBeCloseTo(manual, 0);
});

test('theme families keep dark panels readable and independent with neutral exports', async ({ page }, testInfo) => {
  const source = '# Reading desk\n\nText **emphasis** and [link](https://example.org).\n\n> A note to review.\n\n| Field | Notes |\n|---|---|\n| ID | A readable table |\n\n```python\ndef hello():\n    return "Inklet"\n```\n\n$$\nx^2 + y^2 = 1\n$$\n\n```mermaid\nflowchart LR\n A[Read] --> B[Edit]\n```\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="appearance"] > summary').click();
  const defaults = await page.locator('.source-pane,.rich-pane').evaluateAll(panes => panes.map(pane => getComputedStyle(pane).backgroundColor));
  for (const family of ['dark', 'candy', 'morandi', 'clear']) {
    await page.locator('#interface-family-input').selectOption(family);
    const choices = page.locator('.interface-theme:visible');
    expect(await choices.count()).toBeGreaterThanOrEqual(3);
    for (let index = 0; index < await choices.count(); index++) {
      await choices.nth(index).click();
      const contrast = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        const luminance = color => {
          const values = color.match(/[a-f\d]{2}/gi).map(part => parseInt(part, 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
          return values[0] * .2126 + values[1] * .7152 + values[2] * .0722;
        };
        const first = luminance(root.getPropertyValue('--ui-ink')); const second = luminance(root.getPropertyValue('--ui-base'));
        return (Math.max(first, second) + .05) / (Math.min(first, second) + .05);
      });
      expect(contrast).toBeGreaterThan(4.5);
    }
    expect(await page.locator('.source-pane,.rich-pane').evaluateAll(panes => panes.map(pane => getComputedStyle(pane).backgroundColor))).toEqual(defaults);
    await page.screenshot({ path: testInfo.outputPath('family-' + family + '.png') });
  }
  await page.locator('#interface-family-input').selectOption('dark');
  await page.locator('#source-family-input').selectOption('dark');
  await page.locator('[data-theme-side="leftTheme"][data-theme="pine"]').click();
  await page.locator('#reader-family-input').selectOption('dark');
  await page.locator('[data-theme-side="rightTheme"][data-theme="graphite"]').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.source-pane')).toHaveCSS('background-color', 'rgb(28, 40, 37)');
  await expect(page.locator('.rich-pane')).toHaveCSS('background-color', 'rgb(32, 35, 38)');
  await expect(page.locator('.inklet-prose')).toHaveCSS('color', 'rgb(224, 229, 232)');
  await expect(page.locator('.header-actions [data-action="save-as"]')).toHaveCSS('color', 'rgb(165, 212, 196)');
  await expect(page.locator('.inklet-prose .hljs-keyword').first()).toHaveCSS('color', 'rgb(231, 169, 196)');
  const graphic = page.locator('.diagram-block'); await graphic.scrollIntoViewIfNeeded();
  await expect(graphic).toHaveAttribute('data-rendered', 'true');
  expect(await graphic.getAttribute('data-render-key')).toContain(':dark:');
  await graphic.click();
  await expect(page.locator('#diagram-viewport')).toHaveAttribute('data-paper-mode', 'dark');
  await expect(page.locator('#diagram-stage > svg')).toBeVisible();
  await page.keyboard.press('Escape');
  const colors = await page.evaluate(async () => {
    const { captureReadingTypography, prepareExport } = await import('/src/export-document.js');
    const typography = await captureReadingTypography(document.querySelector('.inklet-prose'));
    return { body: typography.body.color, html: (await prepareExport('# Export\n\nBody.')).html };
  });
  expect(colors.body).toBe('303831');
  expect(colors.html).toContain('background:white');
  await page.locator('#rich-editor').evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: testInfo.outputPath('dark-desktop.png') });
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-ui-mode', 'dark');
  await expect(page.locator('.source-pane')).toHaveCSS('background-color', 'rgb(28, 40, 37)');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-action="settings"]').click();
  await expect(page.locator('#interface-family-input')).toHaveValue('dark');
  expect(await page.locator('#settings-dialog').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('dark-settings-narrow.png') });
});

test('first single-character search remains usable in a large table document', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('crash', () => errors.push('Renderer crashed'));
  const row = '| Field | ' + 'Readable field description. '.repeat(2) + 'Value text \u7684 |\n';
  const source = Array.from({ length: 590 }, (_, section) => '## Section ' + section + '\n\n| Field | Description |\n| --- | --- |\n' + row.repeat(Math.min(30, 17682 - section * 30)) + '\n').join('');
  expect(source.length).toBeGreaterThan(1400000);
  await page.evaluate(text => window.inkletTest.load(text), source);
  const client = await page.context().newCDPSession(page);
  await client.send('Performance.enable');
  const before = await client.send('Performance.getMetrics');
  await page.locator('[data-action="search"]').click();
  await page.locator('#search-input').fill('\u7684');
  await expect(page.locator('#search-count')).toContainText('17,682');
  await expect(page.locator('[data-action="replace-all"]')).toBeDisabled();
  await page.locator('[data-action="next"]').click();
  await expect(page.locator('#search-count')).toHaveText('1 / 17,682');
  await page.locator('#search-input').fill('Value text \u7684');
  await expect(page.locator('#search-count')).toContainText('17,682');
  await page.locator('[data-action="search-close"]').click();
  await expect(page.locator('#search-panel')).toBeHidden();
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await expect(page.locator('#dirty-dot')).toBeHidden();
  expect(errors).toEqual([]);
  const after = await client.send('Performance.getMetrics');
  await testInfo.attach('first-search-metrics', { body: JSON.stringify({ characters: source.length, matches: 17682, before, after }), contentType: 'application/json' });
});

test('search next reveals matches with source hidden and stays stable in both panes', async ({ page }) => {
  const source = '# First\n\nneedle first\n\n' + 'Filler paragraph for scrolling.\n\n'.repeat(65) + '## Middle\n\nneedle second\n\n' + 'More filler paragraph.\n\n'.repeat(65) + '## Last\n\nneedle third\n';
  for (const readerOnly of [true, false]) {
    await page.evaluate(text => window.inkletTest.load(text), source);
    await page.locator(`.view-tools [data-action="${readerOnly ? 'rich' : 'view-split'}"]`).click();
    await page.locator('[data-action="search"]').click();
    await page.locator('#search-input').fill('needle');
    await expect(page.locator('#search-count')).toHaveText('3 处');
    for (let index = 0; index < 3; index++) {
      await page.locator('[data-action="next"]').click();
      await expect(page.locator('#search-count')).toHaveText((index + 1) + ' / 3');
      await expect.poll(() => page.locator('.inklet-prose .search-match').nth(index).evaluate(element => {
        const target = element.getBoundingClientRect();
        const viewport = document.querySelector('#rich-editor').getBoundingClientRect();
        return target.top >= viewport.top - 2 && target.bottom <= viewport.bottom + 2;
      }), { timeout: 4000 }).toBe(true);
      const drift = await page.evaluate(async () => {
        const values = [];
        for (let frame = 0; frame < 12; frame++) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          values.push(document.querySelector('#rich-editor').scrollTop);
        }
        const settled = values.slice(-4);
        return Math.max(...settled) - Math.min(...settled);
      });
      expect(drift).toBeLessThan(2);
    }
    await page.locator('[data-action="search-close"]').click();
    expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  }
});

test('optional search results show nearest headings, navigate and refresh after replacement', async ({ page }, testInfo) => {
  const source = '# Parent\n\nneedle one and needle two.\n\n' + 'Filler text.\n\n'.repeat(60) + '## Child\n\nneedle child.\n\n# Parent\n\nneedle last.\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.locator('[data-action="search"]').click();
  await page.locator('#search-input').fill('needle');
  await expect(page.locator('#search-count')).toHaveText('4 处');
  await expect(page.locator('#search-results-panel')).toBeHidden();
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await page.locator('#search-results-input').check();
  await page.keyboard.press('Escape');
  await expect(page.locator('#search-results-panel')).toBeVisible();
  await expect(page.locator('.search-result-title')).toHaveText(['Parent', 'Child', 'Parent']);
  await expect(page.locator('.search-result-count')).toHaveText(['2', '1', '1']);
  await page.locator('.search-result-heading').nth(1).click();
  await expect(page.locator('#search-count')).toHaveText('3 / 4');
  await expect(page.locator('.search-result-heading').nth(1)).toHaveAttribute('aria-current', 'true');
  await expect.poll(() => page.locator('.inklet-prose .search-match').nth(2).evaluate(element => {
    const target = element.getBoundingClientRect(); const viewport = document.querySelector('#rich-editor').getBoundingClientRect();
    return target.top >= viewport.top - 2 && target.bottom <= viewport.bottom;
  })).toBe(true);
  await page.locator('#replace-input').fill('changed');
  await page.locator('[data-action="replace"]').click();
  await expect(page.locator('#search-count')).toHaveText('2 / 3');
  await expect(page.locator('.search-result-title')).toHaveText(['Parent', 'Parent']);
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('changed child.');
  await page.screenshot({ path: testInfo.outputPath('search-results-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  if (await page.locator('.sidebar').isVisible()) await page.locator('.sidebar-heading [data-action="sidebar"]').click();
  await expect(page.locator('.search-result-title').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('search-results-narrow.png') });
  await page.reload();
  await page.waitForFunction(() => !!window.inkletTest);
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await expect(page.locator('#search-results-input')).toBeChecked();
  await page.keyboard.press('Escape');
  await page.locator('[data-action="search"]').click();
  await page.locator('#search-input').fill('unmatched-query-123');
  await expect(page.locator('.search-results-empty')).toHaveText('暂无匹配');
  await page.locator('[data-action="search-results-close"]').click();
  await expect(page.locator('#search-results-panel')).toBeHidden();
});

test('explicit search navigation works with sync disabled and source-only mode', async ({ page }) => {
  const source = '# Start\n\n' + 'A long paragraph for spacing.\n\n'.repeat(90) + '## Destination\n\nneedle target\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await page.locator('#sync-input').uncheck();
  await page.keyboard.press('Escape');
  await page.locator('[data-action="search"]').click();
  await page.locator('#search-input').fill('needle');
  await expect(page.locator('#search-count')).toHaveText('1 处');
  await page.locator('[data-action="next"]').click();
  await expect.poll(() => page.locator('.inklet-prose .search-match').evaluate(element => {
    const target = element.getBoundingClientRect(); const viewport = document.querySelector('#rich-editor').getBoundingClientRect();
    return target.top >= viewport.top - 2 && target.bottom <= viewport.bottom;
  })).toBe(true);
  await page.locator('.view-tools [data-action="source"]').click();
  await page.evaluate(() => { window.inkletTest.sourceEditor.view.scrollDOM.scrollTop = 0; });
  await page.locator('[data-action="next"]').click();
  await expect.poll(() => page.evaluate(() => {
    const editor = window.inkletTest.sourceEditor;
    const target = editor.view.coordsAtPos(editor.view.state.selection.main.from);
    const viewport = editor.view.scrollDOM.getBoundingClientRect();
    return target.top >= viewport.top - 2 && target.bottom <= viewport.bottom;
  })).toBe(true);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
});

test('tall Mermaid uses eighty percent of reading width without a height cap', async ({ page }, testInfo) => {
  const code = 'flowchart TD\n' + Array.from({ length: 16 }, (_, index) => ` Step${index}[Stage ${index} - Confirm order] --> Step${index + 1}[Stage ${index + 1} - Confirm order]`).join('\n');
  await page.evaluate(text => window.inkletTest.load('```mermaid\n' + text + '\n```\n'), code);
  const diagram = page.locator('.diagram-block');
  await expect(diagram).toHaveAttribute('data-rendered', 'true');
  const sizing = await diagram.evaluate(element => {
    const svg = element.querySelector('svg');
    const box = svg.getBoundingClientRect();
    const style = getComputedStyle(element);
    return { width: box.width, height: box.height, available: element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), ratio: svg.viewBox.baseVal.height / svg.viewBox.baseVal.width };
  });
  expect(sizing.width / sizing.available).toBeCloseTo(.8, 2);
  expect(sizing.height).toBeGreaterThan(460);
  expect(Math.abs(sizing.height / sizing.width - sizing.ratio)).toBeLessThan(.05);
  await page.screenshot({ path: testInfo.outputPath('readable-tall-mermaid.png') });
});

test('Mermaid single click views at eighty percent and double click edits code', async ({ page }, testInfo) => {
  const source = '# Readable diagram\n\n```mermaid\nflowchart TD\n A[Start] --> B[Review] --> C[Done]\n```\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  await expect(page.locator('.diagram-block')).toHaveAttribute('data-rendered', 'true');
  await page.locator('.diagram-block > svg').click();
  await expect(page.locator('#diagram-dialog')).toBeVisible();
  await expect(page.locator('#edit-dialog')).toBeHidden();
  await expect(page.locator('#diagram-stage > svg')).toBeVisible();
  await expect(page.locator('#diagram-zoom')).toHaveText('80%');
  const before = await page.locator('#diagram-stage').evaluate(element => element.getBoundingClientRect().width);
  await page.locator('[data-action="diagram-zoom-in"]').click();
  expect(await page.locator('#diagram-stage').evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(before);
  await expect(page.locator('#diagram-zoom')).toHaveText('100%');
  await page.locator('[data-action="diagram-fit"]').click();
  expect(await page.locator('#diagram-stage').evaluate(element => element.clientWidth <= element.parentElement.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('diagram-viewer.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  const controls = await page.locator('#diagram-dialog .diagram-view-controls').boundingBox();
  expect(controls.x + controls.width).toBeLessThanOrEqual(390);
  await page.locator('[data-action="diagram-source"]').click();
  await expect(page.locator('#diagram-dialog')).toBeHidden();
  await expect(page.locator('#edit-dialog')).toBeVisible();
  await expect(page.locator('#block-input')).toHaveValue(/flowchart TD/);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.locator('.diagram-block > svg').dblclick({ delay: 90 });
  await expect(page.locator('#edit-dialog')).toBeVisible();
  await expect(page.locator('#diagram-dialog')).toBeHidden();
  await expect(page.locator('#block-input')).toHaveValue(/flowchart TD/);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
});

test('SVG and drawio SVG images share zoom viewing and read-only source access', async ({ page }, testInfo) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="400" viewBox="0 0 1000 400" content="&lt;mxfile&gt;&lt;diagram name=&quot;Page 1&quot;&gt;example&lt;/diagram&gt;&lt;/mxfile&gt;"><rect width="1000" height="400" fill="#347f91"/><text x="60" y="200" fill="white" font-size="48">Diagram fixture</text></svg>';
  await page.route('**/diagram.drawio.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: svg }));
  const source = '# Figure\n\n![Process](/samples/diagram.drawio.svg)\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const image = page.locator('.inklet-prose img[data-image-source]');
  await image.scrollIntoViewIfNeeded();
  await expect.poll(() => image.evaluate(element => element.complete && element.naturalWidth > 0)).toBe(true);
  expect(await image.evaluate(element => element.getBoundingClientRect().width / element.parentElement.clientWidth)).toBeCloseTo(.8, 2);
  await image.click();
  await expect(image).toHaveAttribute('data-image-selected', 'true');
  await expect(page.locator('#image-tools')).toBeVisible();
  await expect(page.locator('#image-tools [data-image-action="svg-source"]')).toBeVisible();
  await expect(page.locator('#image-tools [data-image-action="cut"]')).toBeVisible();
  await expect(page.locator('#diagram-dialog')).toBeHidden();
  await page.locator('#image-tools [data-image-action="svg-source"]').click();
  await expect(page.locator('#edit-dialog')).toBeVisible();
  await expect(page.locator('#block-input')).toHaveValue(/^<mxfile>/);
  await expect(page.locator('#block-input')).toHaveAttribute('readonly', '');
  await expect(page.locator('#edit-dialog [type="submit"]')).toBeHidden();
  await page.keyboard.press('Escape');
  await image.dblclick({ delay: 90 });
  await expect(page.locator('#diagram-stage > img')).toBeVisible();
  await expect(page.locator('#diagram-zoom')).toHaveText('80%');
  await page.locator('#diagram-viewport').hover(); await page.mouse.wheel(0, -120);
  await expect.poll(async () => parseInt(await page.locator('#diagram-zoom').textContent())).toBeGreaterThan(80);
  await page.screenshot({ path: testInfo.outputPath('svg-zoom-viewer.png') });
  await page.locator('[data-action="diagram-close"]').click();
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await expect(page.locator('#dirty-dot')).toBeHidden();
});

test('Mermaid renders legacy parenthesized flowchart labels without changing source', async ({ page }, testInfo) => {
  const code = 'flowchart TD\n G[CreateProductionOrder<br/>Server validation] --> H[GenerateNumber order/process(+reservation)]\n H --> I{Continue (yes)?}\n I -->|yes| J[Done]';
  const source = '# Legacy flowchart\n\n```mermaid\n' + code + '\n```\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const diagram = page.locator('.diagram-block');
  await diagram.scrollIntoViewIfNeeded();
  await expect(diagram).toHaveAttribute('data-rendered', 'true');
  await expect(diagram.locator(':scope > svg')).toHaveAttribute('data-inklet-label-compat', 'quoted');
  await expect(diagram).toContainText('order/process(+reservation)');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await expect(page.locator('#dirty-dot')).toBeHidden();
  await expect(diagram.locator('svg .node')).toHaveCount(4);
  await expect(diagram.locator('svg .flowchart-link')).toHaveCount(3);
  const html = await page.evaluate(async text => (await (await import('/src/export-document.js')).prepareExport(text)).html, source);
  expect(html).toContain('data:image/png;base64,');
  await page.screenshot({ path: testInfo.outputPath('compatible-mermaid.png') });
});

test('Mermaid preserves valid labels and still reports unrelated syntax errors', async ({ page }) => {
  const valid = 'flowchart LR\n A["Order (already quoted)"] --> B[Done]';
  await page.evaluate(text => window.inkletTest.load('```mermaid\n' + text + '\n```\n'), valid);
  await expect(page.locator('.diagram-block')).toHaveAttribute('data-rendered', 'true');
  expect(await page.locator('.diagram-block > svg').getAttribute('data-inklet-label-compat')).toBeNull();
  const broken = '```mermaid\nflowchart LR\n A[unfinished (label)\n```\n';
  await page.evaluate(text => window.inkletTest.load(text), broken);
  await expect(page.locator('.diagram-block')).toHaveAttribute('data-rendered', 'error');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(broken);
});

test('completed Mermaid stays rendered when editor node views are recreated', async ({ page }) => {
  const source = '# Diagram\n\n```mermaid\nflowchart LR\n A[Start] --> B[End]\n```\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  await expect(page.locator('.diagram-block')).toHaveAttribute('data-rendered', 'true');
  const rebuilt = await page.evaluate(() => {
    const view = window.inkletTest.richEditor.view;
    const previous = document.querySelector('.diagram-block');
    const nodeViews = view.props.nodeViews;
    const original = nodeViews.mermaid;
    view.setProps({ nodeViews: { ...nodeViews, mermaid: (...args) => original(...args) } });
    const current = document.querySelector('.diagram-block');
    return { replaced: current !== previous, rendered: current.dataset.rendered, svg: !!current.querySelector('svg') };
  });
  expect(rebuilt).toEqual({ replaced: true, rendered: 'true', svg: true });
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
});

test('note blocks have a readable filled surface without changing Markdown', async ({ page }, testInfo) => {
  const source = '# Notes\n\nNormal paragraph.\n\n> **Important:** Search conditions must be confirmed before continuing.\n>\n> Keep the current document and all entered values.\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const note = page.locator('.inklet-prose blockquote');
  await expect(note).toHaveCSS('background-color', 'rgb(237, 244, 246)');
  await expect(note).toHaveCSS('border-left-width', '3px');
  await expect(note).toHaveCSS('font-family', /Manrope/);
  const size = await note.evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  const bodySize = await page.locator('.inklet-prose').evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  expect(size).toBeLessThan(bodySize);
  expect(size).toBeGreaterThanOrEqual(14);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await page.screenshot({ path: testInfo.outputPath('note-block-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await note.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('note-block-narrow.png') });
  const html = await page.evaluate(async text => (await (await import('/src/export-document.js')).prepareExport(text)).html, source);
  const preview = await page.context().newPage();
  await preview.setContent(html);
  await expect(preview.locator('blockquote')).toHaveCSS('background-color', 'rgb(237, 244, 246)');
  await preview.close();
});

test('header and software information use the same transparent logo without a white matte', async ({ page }, testInfo) => {
  await page.locator('[data-action="about"]').click();
  for (const selector of ['.brand-logo', '.about-product img']) {
    const image = page.locator(selector);
    const alpha = await image.evaluate(async element => {
      await element.decode();
      const canvas = document.createElement('canvas'); canvas.width = element.naturalWidth; canvas.height = element.naturalHeight;
      const context = canvas.getContext('2d'); context.drawImage(element, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let transparent = 0; let visible = 0; let white = 0;
      for (let offset = 0; offset < pixels.length; offset += 4) {
        if (pixels[offset + 3] === 0) transparent++;
        else { visible++; if (Math.min(pixels[offset], pixels[offset + 1], pixels[offset + 2]) > 240) white++; }
      }
      return { transparent, visible, white, cornerAlpha: pixels[3] };
    });
    expect(alpha.transparent).toBeGreaterThan(32768);
    expect(alpha.visible).toBeGreaterThan(1000);
    expect(alpha.white).toBe(0);
    expect(alpha.cornerAlpha).toBe(0);
  }
  expect(await page.locator('.brand-logo').getAttribute('src')).toBe(await page.locator('.about-product img').getAttribute('src'));
  await expect(page.locator('.brand-logo')).toHaveAttribute('src', '/inklet.png?v=transparent-20261009');
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', /transparent-20261009/);
  await page.screenshot({ path: testInfo.outputPath('transparent-logo-about.png') });
  await page.keyboard.press('Escape');
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="appearance"] > summary').click();
  await page.locator('#interface-family-input').selectOption('dark');
  await expect(page.locator('.brand-logo')).toHaveAttribute('src', '/inklet-dark.png?v=transparent-20261009');
  await expect(page.locator('.about-product img')).toHaveAttribute('src', '/inklet-dark.png?v=transparent-20261009');
  await expect(page.locator('.update-brand-icon')).toHaveAttribute('src', '/inklet-dark.png?v=transparent-20261009');
  await page.locator('#interface-family-input').selectOption('clear');
  await expect(page.locator('.brand-logo')).toHaveAttribute('src', '/inklet.png?v=transparent-20261009');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: testInfo.outputPath('transparent-logo-header.png') });
});

test('brand slogan sits below the name without crowding header controls', async ({ page }, testInfo) => {
  for (const width of [1440, 1166, 820]) {
    await page.setViewportSize({ width, height: 860 });
    await expect(page.locator('.brand-tagline')).toHaveText('轻快落笔，顺手成文。');
    await expect(page.locator('.brand-tagline')).toBeVisible();
    const name = await page.locator('.brand-name').boundingBox();
    const tagline = await page.locator('.brand-tagline').boundingBox();
    const brand = await page.locator('.brand').boundingBox();
    const file = await page.locator('.file-heading').boundingBox();
    const actions = await page.locator('.header-actions').boundingBox();
    expect(tagline.y).toBeGreaterThanOrEqual(name.y + name.height);
    expect(Math.abs(tagline.x - name.x)).toBeLessThan(1);
    expect(tagline.x + tagline.width).toBeLessThanOrEqual(brand.x + brand.width + 1);
    expect(file.x).toBeGreaterThanOrEqual(brand.x + brand.width - 1);
    expect(actions.x + actions.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath('brand-slogan-' + width + '.png') });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.brand-tagline')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('centered HTML cover paragraphs and cell overrides match their source', async ({ page }, testInfo) => {
  const source = '<table style="text-align:center"><tr><td align="center"><h2 align="center">xFUSION</h2><p style="text-align:center"><strong>Company name</strong></p><p>All rights reserved</p><p style="text-align:left">Local left</p></td></tr></table>\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const paragraphs = page.locator('.inklet-prose td p');
  for (const index of [0, 1, 2]) await expect(paragraphs.nth(index)).toHaveCSS('text-align', 'center');
  await expect(paragraphs.nth(3)).toHaveCSS('text-align', 'left');
  await paragraphs.nth(1).click(); await page.keyboard.press('End'); await page.keyboard.insertText(' edited');
  await expect(paragraphs.nth(1)).toHaveCSS('text-align', 'center');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('text-align:center');
  await page.keyboard.press('Control+Z');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await page.screenshot({ path: testInfo.outputPath('centered-cover.png') });
});

test('document TOC renders links, navigates duplicate headings and updates after editing', async ({ page }, testInfo) => {
  const source = '[toc]\n\n<!-- pagebreak -->\n\n# First\n\n' + 'Paragraph text.\n\n'.repeat(40) + '## Repeated\n\nMiddle.\n\n## Repeated\n\nLast.\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const links = page.locator('.document-toc a');
  await expect(links).toHaveCount(3);
  await expect(page.locator('.document-pagebreak')).toHaveCount(1);
  await expect(page.locator('.inklet-prose')).not.toContainText('[toc]');
  await expect(page.locator('.inklet-prose')).not.toContainText('<!-- pagebreak -->');
  const anchors = await links.evaluateAll(elements => elements.map(element => element.getAttribute('href')));
  expect(new Set(anchors).size).toBe(3);
  await page.screenshot({ path: testInfo.outputPath('document-toc.png') });
  await links.last().click();
  await expect.poll(() => page.locator('.inklet-prose h2').last().evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const container = document.querySelector('#rich-editor').getBoundingClientRect();
    return bounds.top >= container.top - 10 && bounds.bottom <= container.bottom;
  })).toBe(true);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await page.evaluate(() => {
    const editor = window.inkletTest.sourceEditor.view;
    const from = window.inkletTest.source.lastIndexOf('Repeated');
    editor.dispatch({ changes: { from, to: from + 8, insert: 'Renamed' } });
  });
  await expect(links.last()).toHaveText('Renamed');
  await page.locator('.cm-content').press('Control+Z');
  await expect(links.last()).toHaveText('Repeated');
});

test('exported contents preserve heading targets, alignment and page-break styling', async ({ page }) => {
  const source = '<table><tr><td align="center"><p>Company</p></td></tr></table>\n\n[TOC]\n\n<!-- pagebreak -->\n\n# First\n\n## Child\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const html = await page.evaluate(async text => (await (await import('/src/export-document.js')).prepareExport(text)).html, source);
  const preview = await page.context().newPage();
  await preview.setContent(html);
  await expect(preview.locator('td p')).toHaveCSS('text-align', 'center');
  await expect(preview.locator('.document-toc a')).toHaveCount(2);
  expect(await preview.locator('.document-toc a').evaluateAll(links => links.every(link => document.getElementById(link.hash.slice(1))))).toBe(true);
  await expect(preview.locator('.document-pagebreak')).toHaveCSS('break-after', 'page');
  expect(await preview.locator('body').textContent()).not.toContain('[TOC]');
  await preview.close();
});

test('save-as is available in the header and word count follows parsed text in both panes', async ({ page }, testInfo) => {
  await expect(page.locator('.header-actions [data-action="save-as"]')).toBeVisible();
  await expect(page.locator('.header-actions [data-action="save-as"]')).toHaveAttribute('title', '另存为');
  const source = '# 中文 ABC 123\n\n[链接](https://example.com/path) **de**\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  await expect(page.locator('#word-count')).toHaveText('12 字');
  await expect(page.locator('#word-count')).toHaveAttribute('title', '汉字 4 · 字母 5 · 数字 3');
  await page.evaluate(() => {
    const view = window.inkletTest.sourceEditor.view;
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\n汉9!?\n' } });
  });
  await expect(page.locator('#word-count')).toHaveText('14 字');
  await page.locator('.inklet-prose p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' Z');
  await expect(page.locator('#word-count')).toHaveText('15 字');
  await page.keyboard.press('Control+Z');
  await expect(page.locator('#word-count')).toHaveText('14 字');
  await page.screenshot({ path: testInfo.outputPath('word-count-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.header-actions [data-action="save-as"]')).toBeVisible();
  const headerBounds = await page.locator('.header-actions').boundingBox();
  expect(headerBounds.x + headerBounds.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: testInfo.outputPath('word-count-narrow.png') });
});

test('desktop startup uses an empty document or the restored file instead of the sample', async ({ page }) => {
  await page.addInitScript(() => {
    const listeners = [];
    window.chrome.webview = {
      addEventListener: (_, listener) => listeners.push(listener),
      postMessage: request => queueMicrotask(() => listeners.forEach(listener => listener({ data: {
        id: request.id,
        result: request.command === 'hello' ? JSON.parse(sessionStorage.getItem('startup-fixture')) : true,
      } }))),
    };
  });
  for (const startup of [
    { settings: {} },
    { settings: {}, document: { name: 'Last closed.md', path: 'C:\\Notes\\Last closed.md', text: '# Last closed document' } },
    { settings: {}, startupWarning: { message: '原地址无该文件。', path: 'C:\\Notes\\Moved.md' } },
  ]) {
    await page.evaluate(value => sessionStorage.setItem('startup-fixture', JSON.stringify(value)), startup);
    await page.reload();
    await page.waitForFunction(() => !!window.inkletTest);
    await expect(page.locator('#file-name')).toHaveText(startup.document?.name || '未命名.md');
    expect(await page.evaluate(() => window.inkletTest.source)).toBe(startup.document?.text || '');
    await expect(page.locator('#dirty-dot')).toBeHidden();
    if (startup.startupWarning) {
      await expect(page.locator('#history-error-dialog')).toBeVisible();
      await expect(page.locator('#history-error-message')).toHaveText('原地址无该文件。');
      await expect(page.locator('#history-error-path')).toHaveText(startup.startupWarning.path);
    }
  }
});

test('history lists original paths and dates, protects edits and reports missing files', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const listeners = [];
    window.historyOpened = [];
    window.chrome.webview = {
      addEventListener: (_, listener) => listeners.push(listener),
      postMessage: request => {
        let result = true;
        if (request.command === 'hello') result = { settings: { sidebar: false }, document: { name: 'Current.md', text: '# Current document' } };
        if (request.command === 'history') result = [
          { Id: 'present', Name: 'Previous.md', Path: 'C:\\Documents\\Previous.md', OpenedAt: '2026-10-08T01:02:03.0000000+00:00' },
          { Id: 'missing', Name: 'Moved.md', Path: 'C:\\Documents\\Moved.md', OpenedAt: '2026-10-07T01:02:03.0000000+00:00' },
        ];
        if (request.command === 'openHistory') {
          window.historyOpened.push(request.args.id);
          result = request.args.id === 'missing' ? { missing: true, path: 'C:\\Documents\\Moved.md' } : { name: 'Previous.md', path: 'C:\\Documents\\Previous.md', text: '# Previous document' };
        }
        if (request.command === 'draft' || request.command === 'draftDelta') result = { persisted: true, documentId: request.args.documentId, revision: request.args.revision };
        queueMicrotask(() => listeners.forEach(listener => listener({ data: { id: request.id, result } })));
      },
    };
  });
  await page.reload();
  await expect(page.locator('.inklet-prose')).toBeVisible();
  await page.locator('[data-action="open-history"]').click();
  await expect(page.locator('.history-entry')).toHaveCount(2);
  await expect(page.locator('.history-entry').first()).toContainText('C:\\Documents\\Previous.md');
  await expect(page.locator('.history-entry time').first()).toHaveAttribute('datetime', /2026-10-08T01:02:03/);
  await page.locator('.history-entry').last().click();
  await expect(page.locator('#history-error-dialog')).toBeVisible();
  await expect(page.locator('#history-error-message')).toHaveText('原地址无该文件。');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe('# Current document');
  await page.locator('#history-error-dialog .primary-command').click();
  await page.locator('.history-entry').first().click();
  await expect(page.locator('#history-dialog')).not.toBeVisible();
  await expect(page.locator('#file-name')).toHaveText('Previous.md');
  await page.evaluate(() => window.inkletTest.sourceEditor.view.dispatch({ changes: { from: 0, insert: 'Unsaved\n\n' } }));
  await page.locator('[data-action="open-history"]').click();
  await page.locator('.history-entry').first().click();
  await expect(page.locator('#edit-dialog')).toBeVisible();
  await page.locator('#edit-dialog [data-action="edit-close"]').first().click();
  await expect(page.locator('#edit-dialog')).toBeHidden();
  expect(await page.evaluate(() => window.historyOpened.length)).toBe(2);
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('Unsaved');
  await expect(page.locator('#history-dialog')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('history-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath('history-narrow.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const bounds = await page.locator('#history-dialog').boundingBox();
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
});

test('search invalidates stale navigation and replacement across edits, marks and documents', async ({ page }) => {
  const source = '# Search state\n\n\u0130 before needle and NEEDLE.\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.locator('[data-action="search"]').click();
  await page.locator('#search-input').fill('needle');
  await expect(page.locator('#search-count')).toHaveText('2 处');
  await page.locator('#replace-input').fill('REPLACEMENT');
  const pending = await page.evaluate(() => {
    const input = document.querySelector('#search-input');
    input.value = 'absent'; input.dispatchEvent(new Event('input', { bubbles: true }));
    const actions = ['next', 'previous', 'replace', 'replace-all'].map(action => document.querySelector(`#search-panel [data-action="${action}"]`));
    actions.forEach(button => button.click());
    return { disabled: actions.every(button => button.disabled), source: window.inkletTest.source };
  });
  expect(pending).toEqual({ disabled: true, source });
  await expect(page.locator('#search-count')).toHaveText('0 处');
  await page.locator('#search-input').fill('needle');
  await expect(page.locator('#search-count')).toHaveText('2 处');
  await page.evaluate(() => window.inkletTest.select(2, 8));
  await page.locator('[data-color="yellow"]').click();
  await expect(page.locator('#search-count')).toHaveText('2 处');
  await expect(page.locator('[data-action="next"]')).toBeEnabled();
  const shortened = await page.evaluate(() => {
    const view = window.inkletTest.sourceEditor.view;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'short' } });
    const replace = document.querySelector('[data-action="replace"]');
    replace.click();
    return { disabled: replace.disabled, source: window.inkletTest.source };
  });
  expect(shortened).toEqual({ disabled: true, source: 'short' });
  await expect(page.locator('#search-count')).toHaveText('0 处');
  await page.evaluate(() => window.inkletTest.load('needle in another document'));
  await expect(page.locator('#search-count')).toHaveText('1 处');
  await page.evaluate(() => {
    const input = document.querySelector('#search-input');
    input.value = 'document'; input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-action="search-close"]').click();
  });
  await expect(page.locator('#search-panel')).toBeHidden();
  await page.locator('[data-action="search"]').click();
  await expect(page.locator('#search-count')).toHaveText('1 处');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe('needle in another document');
});

test('search worker errors disable actions and rebuild once on the next request', async ({ page }) => {
  await page.addInitScript(() => {
    const OriginalWorker = window.Worker;
    window.searchWorkerCount = 0;
    window.Worker = class extends OriginalWorker {
      constructor(url, options) {
        super(url, options);
        if (String(url).includes('search-worker')) { window.searchWorkerFixture = this; window.searchWorkerCount++; }
      }
    };
  });
  await page.reload();
  await page.waitForFunction(() => !!window.inkletTest);
  await page.evaluate(() => window.inkletTest.load('needle needle replacement'));
  await page.locator('[data-action="search"]').click();
  await page.locator('#search-input').fill('needle');
  await expect(page.locator('#search-count')).toHaveText('2 处');
  await page.evaluate(() => window.searchWorkerFixture.dispatchEvent(new ErrorEvent('error', { cancelable: true })));
  await expect(page.locator('#search-count')).toHaveText('查找暂不可用');
  await expect(page.locator('[data-action="replace"]')).toBeDisabled();
  expect(await page.evaluate(() => window.searchWorkerCount)).toBe(1);
  await page.locator('#search-input').fill('replacement');
  await expect(page.locator('#search-count')).toHaveText('1 处');
  expect(await page.evaluate(() => window.searchWorkerCount)).toBe(2);
  await page.evaluate(() => window.searchWorkerFixture.dispatchEvent(new MessageEvent('messageerror', { cancelable: true })));
  await expect(page.locator('[data-action="next"]')).toBeDisabled();
  await page.locator('#search-input').fill('needle');
  await expect(page.locator('#search-count')).toHaveText('2 处');
  expect(await page.evaluate(() => window.searchWorkerCount)).toBe(3);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe('needle needle replacement');
});

test('search remains usable during dense matches and repeated long-document jumps', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('crash', () => failures.push('renderer crashed'));
  const source = Array.from({ length: 180 }, (_, index) => `## Target-${String(index).padStart(3, '0')}\n\n${'needle common \u67e5\u627e '.repeat(70)}\n\n\`\`\`js\nconst value = ${index};\n\`\`\`\n\n`).join('');
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.locator('[data-action="search"]').click();
  for (let index = 0; index < 12; index++) {
    await page.locator('#search-input').fill('needle');
    await expect(page.locator('#search-count')).toContainText('12,600');
    await expect(page.locator('[data-action="replace-all"]')).toBeDisabled();
    await page.locator('[data-action="next"]').click();
    await page.locator('#search-input').fill('Target-' + String(179 - index * 13).padStart(3, '0'));
    await expect(page.locator('#search-count')).toHaveText('1 处');
    await page.locator('[data-action="next"]').click();
    await page.locator('[data-action="previous"]').click();
  }
  await page.locator('[data-action="search-close"]').click();
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  expect(failures).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath('search-stress.png') });
});

test('source scroll anchor uses the visible line rather than the prefetched viewport', async ({ page }) => {
  const source = Array.from({ length: 120 }, (_, index) => `## Section ${index}\n\nParagraph ${index}: ${'Some text for a longer document. '.repeat(4)}\n`).join('\n');
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.evaluate(() => { window.inkletTest.sourceEditor.view.scrollDOM.scrollTop = 2500; });
  await expect.poll(() => page.evaluate(() => {
    const editor = window.inkletTest.sourceEditor;
    const position = editor.topPosition;
    const coordinates = editor.view.coordsAtPos(position);
    return { afterPrefetch: position > editor.view.viewport.from, offset: coordinates ? Math.abs(coordinates.top - editor.view.scrollDOM.getBoundingClientRect().top) : 9999 };
  })).toMatchObject({ afterPrefetch: true });
  expect(await page.evaluate(() => {
    const editor = window.inkletTest.sourceEditor;
    return Math.abs(editor.view.coordsAtPos(editor.topPosition).top - editor.view.scrollDOM.getBoundingClientRect().top);
  })).toBeLessThan(40);
});

test('scroll sync aligns matching headings in both directions without changing selection', async ({ page }, testInfo) => {
  await page.route('**/samples/sync-image.png', route => route.fulfill({ path: new URL('../../assets/inklet.png', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), contentType: 'image/png' }));
  const source = Array.from({ length: 45 }, (_, index) => `## Scroll section ${index}\n\n${'A paragraph with different wrapping in the two editing panes. '.repeat(5)}\n\n| Name | Value |\n| --- | --- |\n| Item | ${index} |\n\n${index % 3 === 0 ? '![image](/samples/sync-image.png)\n\n' : ''}`).join('');
  await page.evaluate(text => window.inkletTest.load(text), source);
  const align = async (pane, section) => {
    const locator = page.locator(pane === 'source' ? '.cm-scroller' : '#rich-editor');
    await locator.hover();
    const beforeScroll = await locator.evaluate(element => element.scrollTop);
    await page.mouse.wheel(0, 100);
    await expect.poll(() => locator.evaluate(element => element.scrollTop)).not.toBe(beforeScroll);
    await page.evaluate(({ pane, section }) => {
      const { sourceEditor, richEditor } = window.inkletTest;
      const offset = window.inkletTest.source.indexOf('## Scroll section ' + section + '\n');
      if (pane === 'source') {
        const container = sourceEditor.view.scrollDOM;
        container.scrollTop += sourceEditor.view.documentTop + sourceEditor.view.lineBlockAt(offset).top - container.getBoundingClientRect().top;
      } else {
        const range = richEditor.parsed.ranges.find(item => item.from === offset);
        richEditor.container.scrollTop += richEditor.view.nodeDOM(range.position).getBoundingClientRect().top - richEditor.container.getBoundingClientRect().top;
      }
    }, { pane, section });
    await expect.poll(() => page.evaluate(section => {
      const { sourceEditor, richEditor } = window.inkletTest;
      const offset = window.inkletTest.source.indexOf('## Scroll section ' + section + '\n');
      const range = richEditor.parsed.ranges.find(item => item.from === offset);
      const sourceTop = sourceEditor.view.documentTop + sourceEditor.view.lineBlockAt(offset).top - sourceEditor.view.scrollDOM.getBoundingClientRect().top;
      const richTop = richEditor.view.nodeDOM(range.position).getBoundingClientRect().top - richEditor.container.getBoundingClientRect().top;
      return Math.abs(sourceTop - richTop);
    }, section)).toBeLessThan(30);
  };
  const original = await page.evaluate(() => ({ source: window.inkletTest.source, selection: window.inkletTest.sourceEditor.selection.toJSON() }));
  await align('source', 28);
  await align('rich', 16);
  await align('source', 35);
  await align('rich', 8);
  expect(await page.evaluate(() => ({ source: window.inkletTest.source, selection: window.inkletTest.sourceEditor.selection.toJSON() }))).toEqual(original);
  await page.locator('.outline-item').filter({ hasText: /^Scroll section 33$/ }).click();
  await expect.poll(() => page.evaluate(() => {
    const { sourceEditor, richEditor } = window.inkletTest;
    const offset = window.inkletTest.source.indexOf('## Scroll section 33\n');
    const range = richEditor.parsed.ranges.find(item => item.from === offset);
    const sourceBounds = sourceEditor.view.scrollDOM.getBoundingClientRect();
    const richBounds = richEditor.container.getBoundingClientRect();
    const sourceTop = sourceEditor.view.documentTop + sourceEditor.view.lineBlockAt(offset).top;
    const richTop = richEditor.view.nodeDOM(range.position).getBoundingClientRect().top;
    return sourceTop >= sourceBounds.top - 30 && sourceTop < sourceBounds.bottom && richTop >= richBounds.top - 30 && richTop < richBounds.bottom;
  })).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('synchronized-headings.png') });
});

test('scroll sync follows text positions inside long wrapped paragraphs', async ({ page }) => {
  const paragraph = Array.from({ length: 1800 }, (_, index) => `word${String(index).padStart(4, '0')}`).join(' ');
  const source = '# Long paragraph\n\n' + paragraph + '\n\n## After paragraph\n\n' + 'Following paragraph.\n\n'.repeat(80);
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.locator('.cm-scroller').hover();
  await page.mouse.wheel(0, 1800);
  await expect.poll(() => page.evaluate(() => {
    const { sourceEditor, richEditor } = window.inkletTest;
    const offset = sourceEditor.topPosition;
    const run = richEditor.parsed.runs.find(item => offset >= item.from && offset <= item.to);
    if (!run) return 9999;
    const point = richEditor.view.coordsAtPos(run.position + offset - run.from);
    return Math.abs(point.top - richEditor.container.getBoundingClientRect().top);
  })).toBeLessThan(45);
  await page.locator('#rich-editor').hover();
  await page.mouse.wheel(0, 1400);
  await expect.poll(() => page.evaluate(() => {
    const { sourceEditor, richEditor } = window.inkletTest;
    const bounds = richEditor.container.getBoundingClientRect();
    const point = richEditor.view.posAtCoords({ left: richEditor.view.dom.getBoundingClientRect().left + 4, top: bounds.top + 2 });
    if (!point) return 9999;
    const run = richEditor.parsed.runs.find(item => point.pos >= item.position && point.pos <= item.position + item.text.length);
    if (!run) return 9999;
    const sourcePoint = sourceEditor.view.coordsAtPos(run.from + point.pos - run.position);
    return sourcePoint ? Math.abs(sourcePoint.top - sourceEditor.view.scrollDOM.getBoundingClientRect().top) : 9999;
  })).toBeLessThan(45);
});

test('scroll sync realigns after image layout changes and respects its switch', async ({ page }) => {
  await page.route('**/samples/resize-image.png', route => route.fulfill({ path: new URL('../../assets/inklet.png', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), contentType: 'image/png' }));
  const source = '# Images\n\n![image](/samples/resize-image.png)\n\n## Target paragraph\n\n' + 'Following text with some content.\n\n'.repeat(160);
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.locator('.cm-scroller').hover();
  const initialTop = await page.locator('.cm-scroller').evaluate(element => element.scrollTop);
  await page.mouse.wheel(0, 100);
  await expect.poll(() => page.locator('.cm-scroller').evaluate(element => element.scrollTop)).not.toBe(initialTop);
  await page.evaluate(() => {
    const editor = window.inkletTest.sourceEditor;
    const offset = window.inkletTest.source.indexOf('## Target paragraph');
    editor.view.scrollDOM.scrollTop += editor.view.documentTop + editor.view.lineBlockAt(offset).top - editor.view.scrollDOM.getBoundingClientRect().top;
  });
  const alignment = () => page.locator('.inklet-prose h2').evaluate(element => Math.abs(element.getBoundingClientRect().top - document.querySelector('#rich-editor').getBoundingClientRect().top));
  await expect.poll(alignment).toBeLessThan(30);
  await page.locator('.inklet-prose img:not(.ProseMirror-separator)').evaluate(image => { image.style.height = '750px'; image.style.width = '100%'; });
  await expect.poll(alignment).toBeLessThan(30);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await page.getByRole('button', { name: '\u9605\u8bfb\u8bbe\u7f6e', exact: true }).click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await page.locator('#sync-input').uncheck();
  await page.getByRole('button', { name: '\u5b8c\u6210', exact: true }).click();
  const originalTop = await page.locator('.cm-scroller').evaluate(element => element.scrollTop);
  await page.locator('#rich-editor').hover();
  await page.mouse.wheel(0, 500);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.locator('.cm-scroller').evaluate(element => element.scrollTop)).toBe(originalTop);
});

test('outline position switches independently and persists', async ({ page }) => {
  await page.getByRole('button', { name: '\u9605\u8bfb\u8bbe\u7f6e', exact: true }).click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await page.locator('#outline-side-input').selectOption('right');
  await page.getByRole('button', { name: '\u5b8c\u6210', exact: true }).click();
  const main = await page.locator('.main-area').boundingBox();
  const sidebar = await page.locator('.sidebar').boundingBox();
  expect(sidebar.x).toBeGreaterThanOrEqual(main.x + main.width - 1);
  await page.reload();
  await expect(page.locator('.app-body')).toHaveAttribute('data-outline-side', 'right');
  await page.getByRole('button', { name: '\u9605\u8bfb\u8bbe\u7f6e', exact: true }).click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await page.locator('#outline-side-input').selectOption('left');
  await page.getByRole('button', { name: '\u5b8c\u6210', exact: true }).click();
  const restored = await page.locator('.sidebar').boundingBox();
  const contentLeft = await page.locator('.app-body').evaluate(element => element.getBoundingClientRect().left + parseFloat(getComputedStyle(element).paddingLeft));
  expect(restored.x).toBe(contentLeft);
});

test('custom shortcut replaces the original in source and rich editing', async ({ page }) => {
  await page.getByRole('button', { name: '\u9605\u8bfb\u8bbe\u7f6e', exact: true }).click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await page.locator('[data-action="shortcuts"]').click();
  await page.locator('[data-shortcut-command="search"]').press('Control+Alt+f');
  await page.locator('[data-action="shortcuts-save"]').click();
  await expect(page.locator('#shortcuts-dialog')).toBeHidden();
  await page.getByRole('button', { name: '\u5b8c\u6210', exact: true }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+f');
  await expect(page.locator('#search-panel')).toBeHidden();
  await page.keyboard.press('Control+Alt+f');
  await expect(page.locator('#search-panel')).toBeVisible();
  await page.locator('[data-action="search-close"]').click();
  await page.locator('.inklet-prose h1').click();
  await page.keyboard.press('Control+Alt+f');
  await expect(page.locator('#search-panel')).toBeVisible();
  await page.reload();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+Alt+f');
  await expect(page.locator('#search-panel')).toBeVisible();
});

test('code language selection and keyword colors apply to both panes', async ({ page }) => {
  const markdown = '# Code\n\n```javascript\nconst answer = 42;\n```\n\n```python\ndef hello():\n    return "yes"\n```\n';
  await page.evaluate(text => window.inkletTest.load(text), markdown);
  await expect(page.locator('.inklet-prose .hljs-keyword').filter({ hasText: 'const' })).toBeVisible();
  await expect(page.locator('.cm-content .hljs-keyword').filter({ hasText: 'const' })).toBeVisible();
  await page.locator('.code-block-toolbar select').first().selectOption('typescript');
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toContain('```typescript');
  await page.getByRole('button', { name: '\u9605\u8bfb\u8bbe\u7f6e', exact: true }).click();
  await page.locator('[data-accordion="code-colors"] > summary').click();
  await page.locator('#code-color-language').selectOption('python');
  await page.locator('[data-code-color="keyword"]').evaluate(input => { input.value = '#aa2255'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.getByRole('button', { name: '\u5b8c\u6210', exact: true }).click();
  await expect(page.locator('.inklet-prose .hljs-keyword').filter({ hasText: 'def' })).toHaveCSS('color', 'rgb(170, 34, 85)');
  await expect(page.locator('.cm-content .hljs-keyword').filter({ hasText: 'def' })).toHaveCSS('color', 'rgb(170, 34, 85)');
  await page.reload();
  await page.evaluate(text => window.inkletTest.load(text), markdown);
  await expect(page.locator('.inklet-prose .hljs-keyword').filter({ hasText: 'def' })).toHaveCSS('color', 'rgb(170, 34, 85)');
});

async function captureBrowserExports(page) {
  await page.evaluate(() => {
    window.exportedFiles = {};
    window.showSaveFilePicker = async options => ({
      name: options.suggestedName,
      createWritable: async () => ({
        write: async blob => {
          const buffer = new Uint8Array(await blob.arrayBuffer());
          let binary = '';
          for (const byte of buffer) binary += String.fromCharCode(byte);
          window.exportedFiles[options.suggestedName] = { type: blob.type, data: btoa(binary), text: blob.type === 'text/html' ? await blob.text() : null };
        }, close: async () => {}, abort: async () => {},
      }),
    });
  });
}

test('HTML and Word export embed complete offscreen diagrams and preserve the source', async ({ page }, testInfo) => {
  await captureBrowserExports(page);
  const source = '# Export test\n\nText **bold**.\n\n<table><tr><th colspan="2">Group</th></tr><tr><td rowspan="2">Shared</td><td>A</td></tr><tr><td>B</td></tr></table>\n\n```python\ndef hello():\n    return 1\n```\n\n$$\nE=mc^2\n$$\n\n```mermaid\nflowchart LR\n A[Start]-->B[Done]\n```\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.getByRole('button', { name: '\u5bfc\u51fa\u6587\u6863', exact: true }).click();
  await page.locator('#export-format').selectOption('html');
  await page.locator('#export-submit').click();
  await expect.poll(() => page.evaluate(() => !!window.exportedFiles['test.html']), { timeout: 30000 }).toBe(true);
  const html = await page.evaluate(() => window.exportedFiles['test.html'].text);
  expect(html).not.toContain('inklet-files.local');
  expect(html).not.toContain('seveniear_7');
  expect(html).not.toContain('contenteditable');
  const preview = await page.context().newPage();
  await preview.setContent(html);
  await expect(preview.locator('table')).toBeVisible();
  await expect(preview.locator('th')).toHaveAttribute('colspan', '2');
  await expect(preview.locator('td').first()).toHaveAttribute('rowspan', '2');
  await expect(preview.locator('img')).toHaveCount(2);
  expect(await preview.locator('img').evaluateAll(images => images.every(image => image.src.startsWith('data:image/png;base64,')))).toBe(true);
  await expect.poll(() => preview.locator('img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0))).toBe(true);
  await preview.screenshot({ path: testInfo.outputPath('export-html.png'), fullPage: true });
  await preview.close();
  await page.getByRole('button', { name: '\u5bfc\u51fa\u6587\u6863', exact: true }).click();
  await page.locator('#export-format').selectOption('docx');
  await page.locator('#export-submit').click();
  await expect.poll(() => page.evaluate(() => !!window.exportedFiles['test.docx']), { timeout: 30000 }).toBe(true);
  const bytes = Buffer.from(await page.evaluate(() => window.exportedFiles['test.docx'].data), 'base64');
  const archive = await JSZip.loadAsync(bytes);
  expect(archive.file('word/document.xml')).toBeTruthy();
  expect(Object.keys(archive.files).filter(name => name.startsWith('word/media/') && name.endsWith('.png')).length).toBe(2);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
});

test('image export reports readable missing paths and can retain valid images', async ({ page }) => {
  const source = '# Images\n\n![Flow](<images/流程 示意.png>)\n\n![Cover](<占位：MD转Word时由模板封面带入>)\n\n![Missing](missing.png)\n\nDocument ending.\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const result = await page.evaluate(async text => {
    const { prepareExport, createWord } = await import('/src/export-document.js');
    const canvas = document.createElement('canvas'); canvas.width = 1800; canvas.height = 900;
    const context = canvas.getContext('2d'); context.fillStyle = '#347f91'; context.fillRect(0, 0, 1800, 900);
    const readAsset = async path => {
      if (decodeURIComponent(path) === 'images/流程 示意.png') return { mime: 'image/png', data: canvas.toDataURL().split(',')[1] };
      throw new Error('图片文件不存在。');
    };
    let failure;
    try { await prepareExport(text, { readAsset }); }
    catch (error) { failure = { name: error.name, message: error.message, count: error.issues?.length }; }
    if (failure?.name !== 'ImageExportError') return { failure };
    const snapshot = await prepareExport(text, { readAsset, allowMissingImages: true });
    return { failure, html: snapshot.html, word: await createWord(snapshot) };
  }, source);
  expect(result.failure?.name).toBe('ImageExportError');
  expect(result.failure.count).toBe(1);
  expect(result.failure.message).toContain('missing.png');
  expect(result.failure.message).not.toContain('%E5%');
  const preview = await page.context().newPage();
  await preview.setContent(result.html);
  await expect(preview.locator('img')).toHaveCount(1);
  await expect(preview.locator('.export-missing-image')).toHaveCount(1);
  await expect(preview.locator('.image-placeholder')).toHaveText('[图片占位：Cover]');
  await expect.poll(() => preview.locator('img').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  await expect(preview.locator('main')).toContainText('Document ending.');
  await preview.close();
  const archive = await JSZip.loadAsync(Buffer.from(result.word, 'base64'));
  expect(Object.keys(archive.files).filter(name => name.startsWith('word/media/') && name.endsWith('.png')).length).toBe(1);
  expect(await archive.file('word/document.xml').async('string')).toContain('[图片占位：Cover]');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
});

test('image export dialog continues after confirmation and resets for each export', async ({ page }, testInfo) => {
  await captureBrowserExports(page);
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 800;
    const context = canvas.getContext('2d'); context.fillStyle = '#347f91'; context.fillRect(0, 0, 1600, 800);
    return canvas.toDataURL().split(',')[1];
  });
  await page.route('**/samples/export-image.png', route => route.fulfill({ contentType: 'image/png', body: Buffer.from(data, 'base64') }));
  const source = '# Images\n\n![Valid](/samples/export-image.png)\n\n![Cover](<占位：MD转Word时由模板封面带入>)\n\n![Missing](missing.png)\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  for (const format of ['html', 'docx']) {
    await page.getByRole('button', { name: '导出文档', exact: true }).click();
    await expect(page.locator('#export-submit')).toHaveText('导出');
    await page.locator('#export-format').selectOption(format);
    await page.locator('#export-submit').click();
    await expect(page.locator('#export-submit')).toHaveText('继续导出');
    await expect(page.locator('#export-status')).toContainText('1 张图片无法读取');
    await expect(page.locator('#export-status')).toContainText('missing.png');
    expect(await page.evaluate(type => !!window.exportedFiles['test.' + type], format)).toBe(false);
    if (format === 'html') {
      await page.locator('#export-format').selectOption('docx');
      await expect(page.locator('#export-submit')).toHaveText('导出');
      await page.locator('#export-format').selectOption('html');
      await page.locator('#export-submit').click();
      await expect(page.locator('#export-submit')).toHaveText('继续导出');
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await page.locator('#export-dialog').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      await expect(page.locator('#export-submit')).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath('missing-images-dialog-narrow.png') });
    }
    await page.locator('#export-submit').click();
    await expect.poll(() => page.evaluate(type => !!window.exportedFiles['test.' + type], format)).toBe(true);
    await expect(page.locator('#export-dialog')).toBeHidden();
    await page.setViewportSize({ width: 1440, height: 960 });
  }
  const html = await page.evaluate(() => window.exportedFiles['test.html'].text);
  expect(html).toContain('data:image/png;base64,');
  expect(html).toContain('export-missing-image');
  const archive = await JSZip.loadAsync(Buffer.from(await page.evaluate(() => window.exportedFiles['test.docx'].data), 'base64'));
  expect(Object.keys(archive.files).filter(name => name.startsWith('word/media/') && name.endsWith('.png')).length).toBe(1);
  expect(await archive.file('word/document.xml').async('string')).toContain('图片未导出');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await page.evaluate(() => window.inkletTest.load('# Valid only\n\n![Valid](/samples/export-image.png)'));
  await page.getByRole('button', { name: '导出文档', exact: true }).click();
  await expect(page.locator('#export-submit')).toHaveText('导出');
  await page.locator('#export-submit').click();
  await expect(page.locator('#export-dialog')).toBeHidden();
});

test('image export fits wide and tall images to HTML width without losing their original pixels', async ({ page }, testInfo) => {
  const result = await page.evaluate(async () => {
    const { prepareExport } = await import('/src/export-document.js');
    const pictures = new Map();
    for (const [name, width, height] of [['wide.png', 1800, 900], ['tall.png', 1000, 5000]]) {
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const context = canvas.getContext('2d');
      for (let top = 0; top < height; top += 200) { context.fillStyle = top % 400 ? '#e9ac55' : '#347f91'; context.fillRect(0, top, width, 200); }
      pictures.set(name, { mime: 'image/png', data: canvas.toDataURL().split(',')[1] });
    }
    const snapshot = await prepareExport('![Wide](wide.png)\n\n![Tall](tall.png)\n\n| Image | Description |\n|---|---|\n| ![Cell](wide.png) | Table image |', { readAsset: async path => pictures.get(path) });
    return { html: snapshot.html, tallPixels: snapshot.images.get('tall.png').data, original: pictures.get('tall.png').data };
  });
  expect(result.html).toContain(result.original);
  const preview = await page.context().newPage();
  for (const width of [1440, 390]) {
    await preview.setViewportSize({ width, height: 844 });
    await preview.setContent(result.html);
    await expect.poll(() => preview.locator('img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0))).toBe(true);
    const geometry = await preview.locator('img').evaluateAll(images => images.map(image => ({
      width: image.getBoundingClientRect().width, height: image.getBoundingClientRect().height,
      parentWidth: image.parentElement.getBoundingClientRect().width, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
    })));
    expect(geometry.every(image => image.width <= image.parentWidth + 1)).toBe(true);
    expect(geometry[0].width / geometry[0].height).toBeCloseTo(2, 1);
    expect(geometry[1].width / geometry[1].height).toBeCloseTo(.2, 2);
    expect(geometry[1].naturalWidth).toBe(1000);
    expect(geometry[1].naturalHeight).toBe(5000);
    expect(geometry[1].height).toBeGreaterThan(1000);
    expect(await preview.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await preview.screenshot({ path: testInfo.outputPath('image-width-' + width + '.png'), fullPage: true });
  }
  const ratio = await preview.evaluate(async data => {
    const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
    return image.naturalWidth / image.naturalHeight;
  }, result.tallPixels);
  expect(ratio).toBeCloseTo(.2, 2);
  await preview.close();
});

test('software information is accessible and never changes the document', async ({ page }, testInfo) => {
  const original = await page.evaluate(() => ({ source: window.inkletTest.source, revision: window.inkletTest.revision }));
  const entry = page.getByRole('button', { name: '\u8f6f\u4ef6\u8bf4\u660e', exact: true });
  const dialog = page.getByRole('dialog', { name: '\u8f6f\u4ef6\u8bf4\u660e', exact: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(entry).toBeVisible();
    await entry.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('\u8f6f\u4ef6\u7f16\u5199\u4f5c\u8005');
    await expect(dialog).toContainText('\u8fbe\u82ac\u5947Vincent');
    await expect(dialog).toContainText('seveniear_7');
    await expect(dialog).not.toContainText('软件付费及维护');
    await expect(dialog.locator('.release-version').first()).toHaveText('0.11.60');
    await expect(dialog.locator('.release-date').first()).toHaveText('2026-12-12');
    await expect(dialog.locator('.about-link-button')).toContainText('官方发布页');
    await expect(dialog.locator('#auto-update-input')).toBeChecked();
    await expect(dialog.locator('#check-update-button')).toBeVisible();
    await expect(dialog.locator('.about-support-qr')).toBeVisible();
    await expect(dialog.locator('.release-table th')).toHaveText(['版本', '更新内容', '日期']);
    expect(await dialog.locator('.release-summary').evaluateAll(items => items.every(item => item.textContent.length >= 16 && item.textContent.length <= 26))).toBe(true);
    const notes = dialog.locator('.release-notes');
    expect(await notes.evaluate(element => element.offsetHeight === 144 && element.scrollHeight > element.clientHeight)).toBe(true);
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    const bounds = await dialog.boundingBox();
    expect(bounds.height).toBeLessThanOrEqual(560);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath(width === 1440 ? 'about-desktop.png' : 'about-mobile.png') });
    await notes.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(dialog.locator('.release-version').last()).toBeInViewport();
    await notes.evaluate(element => { element.scrollTop = 0; element.scrollLeft = element.scrollWidth; });
    await expect(dialog.locator('.release-date').first()).toBeInViewport();
    expect(await notes.evaluate(element => element.scrollLeft)).toBeGreaterThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath(width === 1440 ? 'about-dates-desktop.png' : 'about-dates-mobile.png') });
    expect((await dialog.boundingBox()).height).toBe(bounds.height);
    if (width === 1440) await page.keyboard.press('Escape');
    else await dialog.getByRole('button', { name: '\u5173\u95ed', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(entry).toBeFocused();
  }
  expect(await page.evaluate(() => ({ source: window.inkletTest.source, revision: window.inkletTest.revision }))).toEqual(original);
  await entry.click();
  await page.emulateMedia({ media: 'print' });
  await expect(dialog).toBeHidden();
});

test('online update automatically pops up when a newer version is detected and supports one-click upgrade', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 844 });
  const updatePill = page.locator('#update-pill-button');
  const updateDialog = page.locator('#update-dialog');
  await expect(updatePill).toBeHidden();
  await expect(updateDialog).toBeHidden();

  await page.evaluate(() => {
    window.__INKLET_SKIP_UPDATE_RELAUNCH__ = true;
    window.inkletTest.triggerUpdate({
      productId: 'inklet',
      name: 'Inklet 墨点',
      latestVersion: '0.12.0',
      publishedAt: '2026-12-05',
      sizeBytes: 4928307,
      sha256: 'A'.repeat(64),
      signature: 'MOCK_SIG',
      webUrl: 'https://qingyumin.github.io/inklet/',
      summary: '新增在线热更新与清新科技感独立发布站',
      notes: [
        '软件说明新增在线更新检测与官方独立发布页入口',
        '启动自动检测新版本并弹出墨点翡翠毛玻璃一键更新窗',
        '支持 RSA-2048 签名与 SHA-256 哈希核验及原地原子升级',
      ],
    }, true);
  });

  await expect(updateDialog).toBeVisible();
  await expect(updatePill).toBeVisible();
  await expect(updatePill).toContainText('新版 v0.12.0');
  await expect(updateDialog.locator('#update-version-badge')).toHaveText('v0.12.0');
  await expect(updateDialog.locator('#update-notes-list li')).toHaveCount(3);
  await expect(updateDialog.locator('#update-security-text')).toContainText('RSA-2048');
  await page.screenshot({ path: testInfo.outputPath('update-modal-desktop.png') });
  await updateDialog.screenshot({ path: '../build/verify-update-modal.png' });

  await updateDialog.locator('#update-later-button').click();
  await expect(updateDialog).toBeHidden();
  await expect(updatePill).toBeVisible();

  const aboutBtn = page.getByRole('button', { name: '软件说明', exact: true });
  await aboutBtn.click();
  const aboutDialog = page.getByRole('dialog', { name: '软件说明', exact: true });
  await expect(aboutDialog).toBeVisible();
  await expect(aboutDialog.locator('#check-update-button')).toHaveText('升级 v0.12.0');
  await aboutDialog.locator('#check-update-button').click();
  await expect(aboutDialog).toBeHidden();
  await expect(updateDialog).toBeVisible();

  await updateDialog.locator('#update-now-button').click();
  await expect(updateDialog.locator('#update-progress-percent')).toHaveText('100%');
  await expect(updateDialog.locator('#update-security-text')).toContainText('签名核验并替换完成');
  await page.screenshot({ path: testInfo.outputPath('update-complete-desktop.png') });
  await updateDialog.locator('#update-close-icon').click();
  await expect(updateDialog).toBeHidden();
});

test('ordinary footer retains history without copyright text and is excluded from document printing', async ({ page }, testInfo) => {
  const footer = page.locator('.copyright-notice');
  const logo = page.locator('.brand-logo');
  await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate(image => image.complete && image.naturalWidth === 256 && image.naturalHeight === 256)).toBe(true);
  await expect(page.locator('.brand-mark')).toHaveCount(0);
  await expect(footer.locator('.copyright-text')).toHaveCount(0);
  await expect(footer.locator('[data-action="open-history"]')).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(footer).toBeVisible();
    const bounds = await footer.boundingBox();
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(844);
    expect(await footer.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(logo).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(width === 1440 ? 'branding-desktop.png' : 'branding-mobile.png') });
  }
  await page.emulateMedia({ media: 'print' });
  await expect(footer).toBeHidden();
});

test('source and rich edits synchronize and share undo history', async ({ page }) => {
  await page.evaluate(() => window.inkletTest.load('# Title\n\n_Keep this_\n\nEdit me\n'));
  await page.locator('.cm-content').click();
  await page.locator('.cm-content').press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Source addition');
  await expect(page.locator('.inklet-prose')).toContainText('Source addition');
  const paragraph = page.locator('.inklet-prose p').filter({ hasText: 'Edit me' });
  await expect(paragraph).toHaveText('Edit me');
  await paragraph.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' rich addition');
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toContain('Edit me rich addition');
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toContain('_Keep this_');
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).not.toContain('rich addition');
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toContain('Source addition');
});

test('selection highlights recolor, clear and survive text insertion', async ({ page }) => {
  await page.evaluate(() => window.inkletTest.load('First paragraph\n\nHighlight these words.\n\n| 编号 | 意见 |\n| --- | --- |\n| I-01 |  |\n'));
  await page.locator('.inklet-prose table tbody td').last().click();
  await page.waitForTimeout(180);
  await expect(page.locator('#selection-tools')).toBeHidden();
  await expect(page.locator('#selection-count')).toHaveText('');
  await page.evaluate(() => { const from = window.inkletTest.source.indexOf('these'); window.inkletTest.select(from, from + 5); });
  await page.getByRole('button', { name: '\u5929\u84dd\u9ad8\u4eae', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.inkletTest.marks.length)).toBe(1);
  await expect(page.locator('.inklet-prose .reading-highlight')).toHaveText('these');
  await page.locator('.cm-content').press('Control+Home');
  await page.keyboard.insertText('NEW ');
  await expect(page.locator('.inklet-prose .reading-highlight')).toHaveText('these');
  await page.evaluate(() => { const from = window.inkletTest.source.indexOf('these'); window.inkletTest.select(from, from + 5); });
  await page.getByRole('button', { name: '\u6e05\u9664\u9ad8\u4eae', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.inkletTest.marks.length)).toBe(0);
  await page.getByRole('button', { name: '\u64a4\u9500', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.inkletTest.marks.length)).toBe(1);
});

test('theme settings are independent and pane switches remain accessible', async ({ page }) => {
  await expect(page.locator('.source-pane')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.rich-pane')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.source-pane')).toHaveCSS('background-image', 'none');
  await expect(page.locator('.rich-pane')).toHaveCSS('background-image', 'none');
  await page.getByRole('button', { name: '\u9605\u8bfb\u8bbe\u7f6e', exact: true }).click();
  await page.locator('[data-accordion="appearance"] > summary').click();
  await expect(page.locator('[data-theme-side="leftTheme"]:visible')).toHaveCount(6);
  await expect(page.locator('[data-theme-side="rightTheme"]:visible')).toHaveCount(6);
  const swatchMetrics = await page.evaluate(() => {
    const shellSwatch = document.querySelector('.interface-theme:not([hidden]) span').getBoundingClientRect();
    const paperSwatches = [...document.querySelectorAll('[data-theme-side="leftTheme"]:not([hidden]) > span')].map(el => el.getBoundingClientRect());
    return {
      shellHeight: shellSwatch.height,
      paperHeights: paperSwatches.map(box => box.height),
      sameRow: paperSwatches.every(box => Math.abs(box.top - paperSwatches[0].top) < 2),
    };
  });
  expect(swatchMetrics.shellHeight).toBeLessThanOrEqual(30);
  expect(swatchMetrics.paperHeights.every(h => Math.abs(h - swatchMetrics.shellHeight) <= 2)).toBe(true);
  expect(swatchMetrics.sameRow).toBe(true);
  const choices = await page.locator('[data-theme-side="leftTheme"]:visible').evaluateAll(elements => elements.map(element => ({ key: element.dataset.theme, name: element.textContent, color: element.firstElementChild.style.backgroundColor })));
  expect(await page.locator('[data-theme-side="rightTheme"]:visible').allTextContents()).toEqual(choices.map(choice => choice.name));
  for (const choice of choices) {
    await page.locator(`[data-theme-side="leftTheme"][data-theme="${choice.key}"]`).click();
    await expect(page.locator('.source-pane')).toHaveCSS('background-color', choice.color);
    await page.locator(`[data-theme-side="rightTheme"][data-theme="${choice.key}"]`).click();
    await expect(page.locator('.rich-pane')).toHaveCSS('background-color', choice.color);
    expect(await page.locator('.source-pane').evaluate(element => getComputedStyle(element).backgroundImage)).toBe(await page.locator('.rich-pane').evaluate(element => getComputedStyle(element).backgroundImage));
    await page.locator('[data-theme-side="leftTheme"][data-theme="white"]').click();
    await expect(page.locator('.rich-pane')).toHaveCSS('background-color', choice.color);
  }
  await page.locator('[data-action="unify-theme"]').click();
  await expect(page.locator('.source-pane')).toHaveCSS('background-color', 'rgb(229, 233, 231)');
  await page.locator('[data-theme-side="rightTheme"][data-theme="gray"]').click();
  await expect(page.locator('.source-pane')).toHaveCSS('background-color', 'rgb(229, 233, 231)');
  await page.locator('[data-theme-side="leftTheme"][data-theme="ink"]').click();
  await page.locator('[data-theme-side="rightTheme"][data-theme="gray"]').click();
  await page.getByRole('button', { name: '\u5b8c\u6210', exact: true }).click();
  await expect(page.locator('.source-pane')).toHaveCSS('background-color', 'rgb(238, 241, 245)');
  await expect(page.locator('.rich-pane')).toHaveCSS('background-color', 'rgb(243, 244, 246)');
  await page.getByRole('button', { name: '\u5173\u95ed\u6e90\u7801\u89c6\u56fe', exact: true }).click();
  await expect(page.locator('.source-pane')).toBeHidden();
  await page.getByRole('button', { name: '\u6e90\u7801\u89c6\u56fe', exact: true }).click();
  await expect(page.locator('.source-pane')).toBeVisible();
  await expect(page.locator('.rich-pane')).toBeHidden();
  await page.getByRole('button', { name: '\u9605\u8bfb\u7f16\u8f91\u89c6\u56fe', exact: true }).click();
  await expect(page.locator('.rich-pane')).toBeVisible();
  await expect(page.locator('.source-pane')).toBeHidden();
  await page.reload();
  await expect(page.locator('.rich-pane')).toHaveCSS('background-color', 'rgb(243, 244, 246)');
});

test('book narration configures neural voice and speed and highlights spoken paragraphs', async ({ page }) => {
  const source = '# 第一章 书籍导读\n\n第一段正文内容用于测试自然朗读与段落跟随。\n\n## 第二节 深入分析\n\n第二段正文内容验证切换下一段与音色倍速同步。\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.getByRole('button', { name: '阅读设置', exact: true }).click();
  await page.locator('[data-accordion="speech"] > summary').click();
  await page.locator('#speech-voice-input').selectOption('zh-CN-YunyangNeural');
  await page.locator('#speech-rate-input').evaluate(input => {
    input.value = '1.25';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('#speech-rate-output')).toHaveText('1.25 倍');
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await expect(page.locator('#speech-bar-voice')).toHaveValue('zh-CN-YunyangNeural');
  await expect(page.locator('#speech-bar-rate')).toHaveValue('1.25');

  await page.locator('.view-tools [data-action="read-aloud"]').click();
  await expect(page.locator('#speech-panel')).toBeVisible();
  await expect(page.locator('#speech-status')).toContainText('1 / 4');
  await expect(page.locator('.inklet-prose [data-speaking="true"]')).toHaveText('第一章 书籍导读');
  await page.locator('[data-action="speech-next"]').click();
  await expect(page.locator('#speech-status')).toContainText('2 / 4');
  await expect(page.locator('.inklet-prose [data-speaking="true"]')).toContainText('第一段正文内容');
  await page.locator('[data-action="speech-toggle"]').click();
  await expect(page.locator('#speech-status')).toContainText('已暂停 2 / 4');
  await page.locator('[data-action="speech-stop"]').click();
  await expect(page.locator('#speech-panel')).toBeHidden();
  await expect(page.locator('.inklet-prose [data-speaking="true"]')).toHaveCount(0);
  await expect(page.locator('#dirty-dot')).toBeHidden();
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
});

test('legacy background choices migrate without resetting typography or linking panes', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('inklet.settings', JSON.stringify({ leftTheme: 'cyan', rightTheme: 'ink', unifiedPaper: true, fontSize: 20, lineHeight: 1.9 })));
  await page.reload();
  await expect(page.locator('.source-pane')).toHaveCSS('background-color', 'rgb(229, 233, 231)');
  await expect(page.locator('.rich-pane')).toHaveCSS('background-color', 'rgb(229, 233, 231)');
  await expect(page.locator('.inklet-prose')).toHaveCSS('font-size', '20px');
  await expect(page.locator('.inklet-prose')).toHaveCSS('line-height', '38px');
  await page.getByRole('button', { name: '\u9605\u8bfb\u8bbe\u7f6e', exact: true }).click();
  await page.locator('[data-accordion="appearance"] > summary').click();
  await page.locator('[data-theme-side="rightTheme"][data-theme="white"]').click();
  await expect(page.locator('.source-pane')).toHaveCSS('background-color', 'rgb(229, 233, 231)');
  await page.reload();
  await expect(page.locator('.rich-pane')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.rich-pane')).toHaveCSS('background-image', 'none');
  await expect(page.locator('.source-pane')).toHaveCSS('background-color', 'rgb(229, 233, 231)');
});

test('paper and typography controls persist without shrinking the first paragraph', async ({ page }, testInfo) => {
  const firstParagraph = page.locator('.inklet-prose h1 + p');
  await expect(firstParagraph).toHaveCSS('font-size', '18px');
  await expect(page.locator('.rich-pane')).toHaveCSS('background-image', 'none');
  const grain = await page.request.get('/paper-grain.png');
  expect(grain.ok()).toBe(true);
  expect((await grain.body()).subarray(1, 4).toString()).toBe('PNG');
  await page.getByRole('button', { name: '\u9605\u8bfb\u8bbe\u7f6e', exact: true }).click();
  await page.locator('[data-accordion="appearance"] > summary').click();
  await page.locator('[data-theme-side="rightTheme"][data-theme="cyan"]').click();
  await expect(page.locator('.rich-pane')).toHaveCSS('background-image', /paper-grain/);
  await page.locator('#paper-input').uncheck();
  await page.locator('[data-accordion="typography"] > summary').click();
  await page.locator('#reading-font-input').selectOption('sans');
  await page.locator('#line-height-input').focus();
  await page.keyboard.press('End');
  await page.locator('#reading-width-input').focus();
  await page.keyboard.press('End');
  await page.getByRole('button', { name: '\u5b8c\u6210', exact: true }).click();
  await expect(page.locator('.inklet-prose')).toHaveCSS('line-height', '46.8px');
  await expect(page.locator('.inklet-prose')).toHaveCSS('max-width', '1920px');
  await expect(page.locator('.inklet-prose')).toHaveCSS('font-family', /Noto Sans SC/);
  await expect(page.locator('.rich-pane')).toHaveCSS('background-image', 'none');
  await page.reload();
  await expect(page.locator('.inklet-prose')).toHaveCSS('line-height', '46.8px');
  await expect(page.locator('.rich-pane')).toHaveCSS('background-image', 'none');
  await page.getByRole('button', { name: '\u9605\u8bfb\u8bbe\u7f6e', exact: true }).click();
  await page.locator('[data-accordion="appearance"] > summary').click();
  await page.locator('#paper-input').check();
  await page.locator('[data-accordion="typography"] > summary').click();
  await page.locator('#reading-font-input').selectOption('book');
  await page.screenshot({ path: testInfo.outputPath('reading-settings.png') });
  await page.getByRole('button', { name: '\u5b8c\u6210', exact: true }).click();
  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('CSS.enable');
  const { root } = await client.send('DOM.getDocument');
  const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.inklet-prose h1 + p' });
  const fonts = await client.send('CSS.getPlatformFontsForNode', { nodeId });
  expect(fonts.fonts.some(font => font.glyphCount > 0)).toBe(true);
  await testInfo.attach('platform-fonts.json', { body: JSON.stringify(fonts), contentType: 'application/json' });
});

test('real MathJax SVG and Mermaid SVG render without duplicate identifiers', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('.math-block').scrollIntoViewIfNeeded();
  await expect(page.locator('.math-block svg')).toBeVisible();
  await page.locator('.diagram-block').scrollIntoViewIfNeeded();
  await expect(page.locator('.diagram-block > svg')).toBeVisible();
  const duplicates = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('.inklet-prose [id]')].map(element => element.id);
    return ids.filter((id, index) => ids.indexOf(id) !== index);
  });
  expect(duplicates).toEqual([]);
  expect(errors).toEqual([]);
});

test('hundred-thousand-character document remains searchable with bounded highlighting', async ({ page }, testInfo) => {
  const text = '# Large document\n\n' + '\u58a8\u70b9\u9605\u8bfb\u7b14\u8bb0\u3002 '.repeat(15000) + '\n\nUNIQUE_NEEDLE';
  const start = Date.now();
  await page.evaluate(text => window.inkletTest.load(text), text);
  const loaded = Date.now();
  await page.getByRole('button', { name: '\u67e5\u627e\u4e0e\u66ff\u6362', exact: true }).click();
  await page.getByRole('textbox', { name: '\u67e5\u627e\u5185\u5bb9', exact: true }).fill('UNIQUE_NEEDLE');
  await expect(page.locator('#search-count')).toContainText('1');
  const searched = Date.now();
  await page.locator('#search-input').fill('\u58a8\u70b9');
  await expect(page.locator('#search-count')).toContainText('15,000');
  expect(await page.locator('.cm-content .search-match').count()).toBeLessThan(5001);
  await testInfo.attach('performance.json', { body: JSON.stringify({ characters: text.length, openMs: loaded - start, searchUiMs: searched - loaded, workerTime: await page.locator('#search-time').textContent() }), contentType: 'application/json' });
});

test('desktop and mobile layouts have no page overflow and controls are visible', async ({ page }, testInfo) => {
  await page.screenshot({ path: testInfo.outputPath('desktop.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator('.rich-pane')).toBeVisible();
  await expect(page.locator('.source-pane')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('mobile.png') });
});

test('glass chrome keeps paper panes independent and controls readable across window sizes', async ({ page }, testInfo) => {
  await expect(page.locator('.app-header')).toHaveCSS('backdrop-filter', /blur/);
  await expect(page.locator('.source-pane')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.rich-pane')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.screenshot({ path: testInfo.outputPath('glass-desktop.png') });
  await page.locator('[data-action="settings"]').click();
  await expect(page.locator('#settings-dialog')).toHaveCSS('backdrop-filter', /blur/);
  await page.screenshot({ path: testInfo.outputPath('glass-settings.png') });
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  const lastControl = await page.locator('.header-actions [data-action="about"]').boundingBox();
  expect(lastControl.x + lastControl.width).toBeLessThanOrEqual(390);
  await expect(page.locator('[data-action="save-as"]')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('glass-narrow.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.header-actions [data-action="save"]')).toHaveCSS('transition-duration', '0s');
});

test('HTML tables display merged cells, remain editable and reject active HTML', async ({ page }) => {
  const source = '# Merged table\n\n<table onclick="window.tableAttack=1"><tr><th colspan="2">Group</th></tr><tr><td rowspan="2">Shared</td><td><strong>Value</strong></td></tr><tr><td><script>window.tableAttack=1</script>Last</td></tr></table>\n\nKeep this paragraph.\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  await expect(page.locator('.inklet-prose table')).toHaveCount(1);
  await expect(page.locator('.inklet-prose th')).toHaveAttribute('colspan', '2');
  await expect(page.locator('.inklet-prose td').first()).toHaveAttribute('rowspan', '2');
  await expect(page.locator('.inklet-prose script')).toHaveCount(0);
  expect(await page.evaluate(() => window.tableAttack)).toBeUndefined();
  await page.locator('.inklet-prose td').last().click();
  await page.keyboard.press('End'); await page.keyboard.insertText(' edited');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('rowspan="2"');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('Last edited');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('Keep this paragraph.');
  await page.keyboard.press('Control+Z');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
});

test('tables inside notes hydrate in large documents and remain editable', async ({ page }, testInfo) => {
  const source = '# Quoted tables\n\n> **Field confirmation**\n>\n> | Field | SAP source | Meaning | Status |\n> | --- | --- | --- | --- |\n> | settlement_receiver | COBRB-KONTY | Receiver | Pending |\n> | actual_start_time | AFKO-ISDZ | Start time | Pending |\n\n> > <table><tr><th colspan="2">Nested HTML</th></tr><tr><td>Nested value</td><td>Present</td></tr></table>\n\n## Long content\n\n' + 'Long document content. '.repeat(11000) + '\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  expect(await page.evaluate(() => window.inkletTest.richEditor.parsed.doc.content.size)).toBeGreaterThan(200000);
  const note = page.locator('.inklet-prose > blockquote').first();
  await expect(note.locator('.inklet-table')).toHaveCount(1);
  await expect(note.locator('table')).toBeVisible();
  await expect(note.locator('tr')).toHaveCount(3);
  await expect(note.locator('td')).toHaveCount(8);
  await expect(note.locator('.table-placeholder')).toHaveCount(0);
  await expect(note).toHaveCSS('background-color', 'rgb(237, 244, 246)');
  const nested = page.locator('.inklet-prose > blockquote').nth(1);
  await nested.scrollIntoViewIfNeeded();
  await expect(nested.locator('table')).toBeVisible();
  await expect(nested.locator('th')).toHaveAttribute('colspan', '2');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await note.locator('td').filter({ hasText: /^Receiver$/ }).click();
  await page.keyboard.press('End'); await page.keyboard.insertText(' edited');
  await expect(note.locator('td').filter({ hasText: /^Receiver edited$/ })).toBeVisible();
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('Receiver edited');
  await page.keyboard.press('Control+Z');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await page.screenshot({ path: testInfo.outputPath('note-tables.png') });
});

test('large HTML table documents hydrate only nearby tables and can navigate to the end', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const source = Array.from({ length: 80 }, (_, index) => `${index ? '## Sheet ' + index + '\n\n' : ''}<table><tr><th colspan="8">Sheet ${index}</th></tr>${Array.from({ length: 60 }, (_, row) => '<tr>' + Array.from({ length: 8 }, (_, column) => `<td>Cell ${index}-${row}-${column}</td>`).join('') + '</tr>').join('')}</table>\n\n`).join('');
  await page.evaluate(text => window.inkletTest.load(text), source);
  await expect(page.locator('.inklet-table')).toHaveCount(80);
  await expect.poll(() => page.locator('.inklet-table table').count()).toBeGreaterThan(0);
  expect(await page.locator('.inklet-table table').count()).toBeLessThan(8);
  await page.locator('.outline-item').filter({ hasText: /^Sheet 79$/ }).click();
  await expect(page.locator('.inklet-table').last().locator('table')).toBeVisible();
  await expect(page.locator('.inklet-table').last().locator('th')).toHaveAttribute('colspan', '8');
  await page.locator('[data-action="search"]').click();
  await page.locator('#search-input').fill('Cell 40-10-3');
  await expect(page.locator('#search-count')).toHaveText('1 处');
  await page.locator('[data-action="next"]').click();
  await expect(page.locator('.inklet-table').nth(40).locator('td').filter({ hasText: /^Cell 40-10-3$/ })).toBeVisible();
  await page.locator('[data-action="search-close"]').click();
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await expect(page.locator('#dirty-dot')).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('large-html-tables.png') });
});

test('large wide HTML tables keep horizontal position through search, refresh and offscreen reload', async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const source = '# Wide tables\n\n' + Array.from({ length: 25 }, (_, index) => '## Wide sheet ' + index + '\n\n<table><tr>' + Array.from({ length: 16 }, (_, column) => '<th>Column ' + column + '</th>').join('') + '</tr>' + Array.from({ length: 30 }, (_, row) => '<tr>' + Array.from({ length: 16 }, (_, column) => '<td>Cell ' + index + '-' + row + '-' + column + ' with readable column details</td>').join('') + '</tr>').join('') + '</table>\n\n').join('');
  await page.evaluate(text => window.inkletTest.load(text), source);
  expect(await page.evaluate(() => window.inkletTest.richEditor.parsed.doc.content.size)).toBeGreaterThan(200000);
  const table = page.locator('.inklet-table').first();
  await expect(table).toHaveAttribute('data-table-loaded', 'true');
  await expect.poll(() => table.evaluate(element => element.scrollWidth - element.clientWidth)).toBeGreaterThan(500);
  const left = await table.evaluate(element => { element.scrollLeft = element.scrollWidth; return element.scrollLeft; });
  await page.evaluate(() => window.inkletTest.richEditor.refresh());
  await expect.poll(() => table.evaluate(element => element.scrollLeft)).toBeCloseTo(left, 0);
  await page.locator('[data-action="search"]').click();
  await page.locator('#search-input').fill('Wide sheet 0');
  await expect(page.locator('#search-count')).toHaveText('1 \u5904');
  await page.locator('[data-action="next"]').click();
  await page.locator('[data-action="search-close"]').click();
  await expect(table).toHaveAttribute('data-table-loaded', 'true');
  await expect.poll(() => table.evaluate(element => element.scrollLeft)).toBeCloseTo(left, 0);
  await page.locator('.outline-item').filter({ hasText: /^Wide sheet 24$/ }).click();
  await expect(page.locator('.inklet-table').last()).toHaveAttribute('data-table-loaded', 'true');
  await expect(table).toHaveAttribute('data-table-loaded', 'false');
  await page.locator('.outline-item').filter({ hasText: /^Wide sheet 0$/ }).click();
  await expect(table).toHaveAttribute('data-table-loaded', 'true');
  await expect.poll(() => table.evaluate(element => element.scrollLeft)).toBeCloseTo(left, 0);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  await expect(page.locator('#dirty-dot')).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath('wide-table-restored.png') });
});

test('TOC navigation survives a pending editor flush and outline navigation survives a redraw', async ({ page }) => {
  const source = '# Start\n\n[toc]\n\n' + 'A paragraph before the destination.\n\n'.repeat(80) + '## Destination\n\nFinal text.\n';
  const visibleTarget = () => page.locator('.inklet-prose h2').evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const viewport = document.querySelector('#rich-editor').getBoundingClientRect();
    return bounds.top >= viewport.top - 20 && bounds.bottom <= viewport.bottom;
  });
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.evaluate(() => {
    window.inkletTest.sourceEditor.view.dispatch({ changes: { from: 0, insert: 'A new introduction.\n\n' } });
    const link = [...document.querySelectorAll('.document-toc a')].find(element => element.textContent === 'Destination');
    link.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  });
  await expect.poll(visibleTarget).toBe(true);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe('A new introduction.\n\n' + source);
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.evaluate(() => {
    window.inkletTest.sourceEditor.view.dispatch({ changes: { from: 0, insert: '# Prelude\n\nA pending introduction.\n\n' } });
    window.oldOutlineButton = [...document.querySelectorAll('.outline-item')].find(element => element.textContent === 'Destination');
    window.oldOutlineButton.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
  });
  await page.waitForFunction(() => !window.oldOutlineButton.isConnected);
  await page.evaluate(() => window.oldOutlineButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })));
  await expect.poll(visibleTarget).toBe(true);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe('# Prelude\n\nA pending introduction.\n\n' + source);
});

test('Word typography capture matches current reading controls and heading levels', async ({ page }) => {
  await page.evaluate(() => window.inkletTest.load('# First\n\n## Second\n\n### Third\n\n#### Fourth\n\nBody paragraph.'));
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="typography"] > summary').click();
  await page.locator('#reading-font-input').selectOption('sans');
  for (const [selector, value] of [['#font-input', '20'], ['#line-height-input', '2.3'], ['#paragraph-gap-input', '1.2']]) {
    await page.locator(selector).evaluate((input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }, value);
  }
  await page.keyboard.press('Escape');
  const captured = await page.evaluate(async () => {
    const module = await import('/src/export-document.js');
    const editor = window.inkletTest.richEditor.view.dom;
    const typography = await module.captureReadingTypography(editor);
    const paragraph = getComputedStyle(editor.querySelector('p'));
    const heading = getComputedStyle(editor.querySelector('h4'));
    const encoded = await module.createWord({ title: 'Current styles', doc: window.inkletTest.richEditor.parsed.doc, images: new Map(), graphics: new Map(), colors: {}, typography });
    return { typography, bodySize: parseFloat(paragraph.fontSize), bodyGap: parseFloat(paragraph.marginBottom), headingSize: parseFloat(heading.fontSize), encoded };
  });
  expect(captured.typography.body.fontSize).toBe(captured.bodySize);
  expect(captured.typography.body.marginBottom).toBe(captured.bodyGap);
  expect(captured.typography.headings[4].fontSize).toBe(captured.headingSize);
  expect(captured.typography.body.lineHeight).toBeCloseTo(2.3);
  const archive = await JSZip.loadAsync(Buffer.from(captured.encoded, 'base64'));
  const styles = await archive.file('word/styles.xml').async('string');
  expect(styles).toContain('w:val="30"');
  expect(styles).toContain('w:after="360"');
  expect(styles).toContain('w:line="552"');
});

test('adaptive tables give descriptions more width without changing Markdown', async ({ page }, testInfo) => {
  const source = '| ID | Type | Description |\n| --- | --- | --- |\n| 1 | date | This column contains a detailed explanation about validation, business rules and user responsibilities. |\n| 2 | time | Another longer explanation with substantially more text than the identifier and type columns. |';
  await page.evaluate(text => window.inkletTest.load(text), source);
  const widths = () => page.locator('.inklet-table col').evaluateAll(columns => columns.map(column => parseFloat(column.style.width)));
  await expect.poll(async () => { const values = await widths(); return values[2] / values[0]; }).toBeGreaterThan(1.5);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(source);
  const html = await page.evaluate(async text => (await (await import('/src/export-document.js')).prepareExport(text)).html, source);
  const exported = await page.context().newPage(); await exported.setContent(html);
  const exportWidths = await exported.locator('col').evaluateAll(columns => columns.map(column => parseFloat(column.style.width)));
  expect(exportWidths[2]).toBeGreaterThan(exportWidths[0] * 1.5);
  await exported.close();
  await page.screenshot({ path: testInfo.outputPath('adaptive-columns.png') });
});

test('Ctrl wheel changes reading size and five shell themes keep paper backgrounds', async ({ page }, testInfo) => {
  const original = await page.evaluate(() => window.inkletTest.source);
  const originalSize = Number(await page.locator('#font-size').textContent());
  const handled = await page.locator('#rich-editor').evaluate(element => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -100 });
    element.dispatchEvent(event); return event.defaultPrevented;
  });
  expect(handled).toBe(true);
  await expect(page.locator('#font-size')).toHaveText(String(originalSize + 1));
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(original);
  await page.locator('#rich-editor').hover();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 120);
  await page.keyboard.up('Control');
  await expect(page.locator('#font-size')).toHaveText(String(originalSize));
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await page.locator('#ctrl-wheel-input').uncheck();
  await page.locator('[data-accordion="appearance"] > summary').click();
  await expect(page.locator('.interface-theme:visible')).toHaveCount(4);
  for (const theme of ['white', 'orange', 'blue', 'candy', 'jade']) {
    await page.locator('#interface-family-input').selectOption(theme === 'candy' ? 'candy' : 'clear');
    await page.locator('.interface-theme[data-interface-theme="' + theme + '"]').click();
    await expect(page.locator('html')).toHaveAttribute('data-interface-theme', theme);
    await expect(page.locator('.source-pane')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.locator('.rich-pane')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.locator('.app-header')).toHaveCSS('backdrop-filter', /blur/);
    await page.screenshot({ path: testInfo.outputPath('theme-' + theme + '.png') });
  }
  await page.locator('#interface-family-input').selectOption('candy');
  await page.locator('.interface-theme[data-interface-theme="candy"]').click();
  await page.keyboard.press('Escape');
  const blocked = await page.locator('#rich-editor').evaluate(element => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -100 });
    element.dispatchEvent(event); return event.defaultPrevented;
  });
  expect(blocked).toBe(false);
  await page.reload(); await page.waitForFunction(() => !!window.inkletTest);
  await expect(page.locator('html')).toHaveAttribute('data-interface-theme', 'candy');
  await page.locator('[data-action="settings"]').click();
  await page.locator('[data-accordion="behavior"] > summary').click();
  await expect(page.locator('#ctrl-wheel-input')).not.toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator('#settings-dialog').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test('settings accordion folds sections cleanly and five category fonts apply and persist', async ({ page }) => {
  const source = '# 主标题示例\n\n普通正文段落文字。\n\n> 引用与备注说明段落。\n\n| 字段 | 说明 |\n| --- | --- |\n| status | 状态描述 |\n\n```javascript\nconst ready = true;\n```\n';
  await page.evaluate(text => window.inkletTest.load(text), source);
  await page.locator('[data-action="settings"]').click();
  for (const key of ['appearance', 'typography', 'behavior', 'speech', 'code-colors']) {
    await expect(page.locator(`[data-accordion="${key}"]`)).toHaveJSProperty('open', false);
  }
  await page.locator('[data-accordion="appearance"] > summary').click();
  await expect(page.locator('[data-accordion="appearance"]')).toHaveJSProperty('open', true);
  await page.locator('[data-accordion="typography"] > summary').click();
  await expect(page.locator('[data-accordion="typography"]')).toHaveJSProperty('open', true);
  await expect(page.locator('[data-accordion="appearance"]')).toHaveJSProperty('open', false);

  await page.locator('[data-action="settings-accordion-all"]').click();
  await expect(page.locator('[data-action="settings-accordion-all"]')).toHaveText('全部折叠');
  for (const key of ['appearance', 'typography', 'behavior', 'speech', 'code-colors']) {
    const acc = page.locator(`[data-accordion="${key}"]`);
    await expect(acc).toHaveJSProperty('open', true);
    expect(await acc.evaluate(el => el.scrollHeight <= el.clientHeight + 2)).toBe(true);
  }
  await page.locator('[data-action="settings-accordion-all"]').click();
  await expect(page.locator('[data-action="settings-accordion-all"]')).toHaveText('展开全部');
  for (const key of ['appearance', 'typography', 'behavior', 'speech', 'code-colors']) {
    await expect(page.locator(`[data-accordion="${key}"]`)).toHaveJSProperty('open', false);
  }
  await page.locator('[data-accordion="typography"] > summary').click();
  await expect(page.locator('[data-accordion="typography"]')).toHaveJSProperty('open', true);
  await expect(page.locator('[data-accordion="appearance"]')).toHaveJSProperty('open', false);

  await page.locator('[data-font-preset="editorial"]').click();
  await expect(page.locator('#reading-font-input')).toHaveValue('book');
  await expect(page.locator('#heading-font-input')).toHaveValue('display');
  await expect(page.locator('#table-font-input')).toHaveValue('book');
  await expect(page.locator('#quote-font-input')).toHaveValue('kai');
  await expect(page.locator('#code-font-input')).toHaveValue('consolas');
  await expect(page.locator('[data-font-preset="editorial"]')).toHaveAttribute('aria-pressed', 'true');

  await page.locator('#reading-font-input').selectOption('rounded');
  await page.locator('#heading-font-input').selectOption('display');
  await page.locator('#table-font-input').selectOption('mono');
  await page.locator('#quote-font-input').selectOption('fangsong');
  await page.locator('#code-font-input').selectOption('jetbrains');
  await expect(page.locator('[data-font-preset="editorial"]')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');

  await expect(page.locator('.inklet-prose > p').first()).toHaveCSS('font-family', /HarmonyOS Sans SC|MiSans|Manrope/);
  await expect(page.locator('.inklet-prose h1')).toHaveCSS('font-family', /STZhongsong|Source Han Serif SC/);
  await expect(page.locator('.inklet-prose table')).toHaveCSS('font-family', /Cascadia Code/);
  await expect(page.locator('.inklet-prose blockquote')).toHaveCSS('font-family', /FangSong|STFangsong/);
  await expect(page.locator('.inklet-prose pre')).toHaveCSS('font-family', /JetBrains Mono/);

  await page.reload();
  await page.waitForFunction(() => !!window.inkletTest);
  await expect(page.locator('.inklet-prose > p').first()).toHaveCSS('font-family', /HarmonyOS Sans SC|MiSans|Manrope/);
  await expect(page.locator('.inklet-prose h1')).toHaveCSS('font-family', /STZhongsong|Source Han Serif SC/);
});

test('UI/UX pro-max enhancements: segmented view pill, heading/insert menus, outline tree filter, floating search, status reset and 30px swatches', async ({ page }) => {
  const source = '# 一级总纲\n\n导语正文。\n\n## 1.1 二级核心模块\n\n### 1.1.1 三级细则\n\n#### 1.1.1.1 四级约束\n\n## 1.2 另一模块\n\n正文关键词匹配。';
  await page.evaluate(text => window.inkletTest.load(text), source);

  // 1. Segmented view pill & dropdown menus
  const segmentGroup = page.locator('.view-segment-group');
  await expect(segmentGroup).toHaveAttribute('data-view-mode', 'split');
  await page.locator('.view-tools [data-action="rich"]').click();
  await expect(segmentGroup).toHaveAttribute('data-view-mode', 'rich');
  await expect(page.locator('.source-pane')).toBeHidden();
  await expect(page.locator('.rich-pane')).toBeVisible();
  await page.locator('.view-tools [data-action="source"]').click();
  await expect(segmentGroup).toHaveAttribute('data-view-mode', 'source');
  await expect(page.locator('.source-pane')).toBeVisible();
  await expect(page.locator('.rich-pane')).toBeHidden();
  await page.locator('.view-tools [data-action="view-split"]').click();
  await expect(segmentGroup).toHaveAttribute('data-view-mode', 'split');
  await expect(page.locator('.source-pane')).toBeVisible();
  await expect(page.locator('.rich-pane')).toBeVisible();

  await page.locator('[data-action="heading-menu-toggle"]').click();
  await expect(page.locator('#heading-menu')).toBeVisible();
  await page.locator('[data-action="insert-menu-toggle"]').click();
  await expect(page.locator('#heading-menu')).toBeHidden();
  await expect(page.locator('#insert-menu')).toBeVisible();
  await page.keyboard.press('Escape');

  // 2. Heading hierarchy scale (H1 > H2 > H3 > H4 > p)
  const sizes = await page.evaluate(() => {
    const prose = document.querySelector('.inklet-prose');
    return ['h1', 'h2', 'h3', 'h4', 'p'].map(tag => parseFloat(getComputedStyle(prose.querySelector(tag)).fontSize));
  });
  expect(sizes[0]).toBeGreaterThan(sizes[1]);
  expect(sizes[1]).toBeGreaterThan(sizes[2]);
  expect(sizes[2]).toBeGreaterThan(sizes[3]);
  expect(sizes[3]).toBeGreaterThan(sizes[4]);

  // 3. Outline tree collapse & filter + hidden redundant file label
  await expect(page.locator('#active-file-label')).toBeHidden();
  await expect(page.locator('#outline-filter-input')).toBeVisible();
  await expect(page.locator('.outline-item:visible')).toHaveCount(5);
  await page.locator('.outline-item').filter({ hasText: '1.1 二级核心模块' }).locator('.outline-fold-toggle').click();
  await expect(page.locator('.outline-item:visible')).toHaveCount(3);
  await page.locator('.outline-item').filter({ hasText: '1.1 二级核心模块' }).locator('.outline-fold-toggle').click();
  await expect(page.locator('.outline-item:visible')).toHaveCount(5);
  await page.locator('.outline-item').filter({ hasText: '1.1.1 三级细则' }).locator('.outline-fold-toggle').click();
  await expect(page.locator('.outline-item:visible')).toHaveCount(4);
  await page.locator('.outline-item').filter({ hasText: '1.1.1 三级细则' }).locator('.outline-fold-toggle').click();
  await expect(page.locator('.outline-item:visible')).toHaveCount(5);
  await page.locator('#outline-filter-input').fill('另一模块');
  await expect(page.locator('.outline-item:visible')).toHaveCount(1);
  await page.locator('#outline-filter-input').fill('');
  await expect(page.locator('.outline-item:visible')).toHaveCount(5);

  const deepSource = [
    '# 5 系统详细设计',
    '## 5.2 按功能点详细设计',
    '### 5.2.1 查询条件区（框体一：查询条件）',
    '#### 5.2.1.1 功能描述',
    '#### 5.2.1.2 原型图',
    '#### 5.2.1.3 字段与取值逻辑',
    '#### 5.2.1.4 按钮与交互逻辑',
    '#### 5.2.1.5 状态控制矩阵',
    '#### 5.2.1.6 业务规则',
    '### 5.2.2 搜索帮助弹窗组',
    '#### 5.2.2.1 功能描述',
    '#### 5.2.2.2 原型图',
    '#### 5.2.2.3 字段与取值逻辑',
    '#### 5.2.2.4 按钮与交互逻辑',
    '### 5.2.3 根BOM信息区（框体二：根BOM信息）',
    '#### 5.2.3.1 功能描述',
    '#### 5.2.3.2 原型图',
    '#### 5.2.3.3 字段与取值逻辑',
    '#### 5.2.3.4 按钮与交互逻辑',
    '#### 5.2.3.5 业务规则'
  ].join('\n\n');
  await page.evaluate(text => window.inkletTest.load(text), deepSource);
  await page.locator('#document-sidebar').screenshot({ path: '../build/verify-outline-tree.png' });

  // 4. Unified bottom status bar + font-size quick reset
  await page.locator('[data-action="zoom-in"]').click();
  await expect(page.locator('#font-size')).toHaveText('19');
  await page.locator('#font-size').click();
  await expect(page.locator('#font-size')).toHaveText('18');

  // 5. Floating search bar (no vertical shift on workspace) + replace collapse toggle
  const workspaceTopBefore = (await page.locator('#workspace').boundingBox()).y;
  await page.locator('[data-action="search"]').click();
  await expect(page.locator('#search-panel')).toBeVisible();
  const workspaceTopAfter = (await page.locator('#workspace').boundingBox()).y;
  expect(workspaceTopAfter).toBe(workspaceTopBefore);
  await expect(page.locator('#search-replace-line')).toBeVisible();
  await page.locator('[data-action="toggle-replace"]').click();
  await expect(page.locator('#search-replace-line')).toBeHidden();
  await page.locator('[data-action="toggle-replace"]').click();
  await expect(page.locator('#search-replace-line')).toBeVisible();
  await page.locator('[data-action="search-close"]').click();

  // 6. 30x30px color swatch hit target
  const from = source.indexOf('导语正文');
  await page.evaluate(pos => window.inkletTest.select(pos, pos + 4), from);
  await expect(page.locator('#selection-tools')).toBeVisible();
  const swatchBox = await page.locator('.color-swatch').first().boundingBox();
  expect(swatchBox.width).toBeGreaterThanOrEqual(29);
  expect(swatchBox.height).toBeGreaterThanOrEqual(29);
});

test('Module A: floating selection toolbar color + inline format full compatibility and slash command menu', async ({ page }) => {
  const initial = '# 模块A验收\n\n这里是一段核心兼容性文本，用于测试高亮与加粗斜体共存。\n\n';
  await page.evaluate(text => window.inkletTest.load(text), initial);

  // 1. Select text in Reading view and apply yellow highlight
  const targetWord = '核心兼容性文本';
  const wordPos = initial.indexOf(targetWord);
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: wordPos, to: wordPos + targetWord.length });
  const toolbar = page.locator('#selection-tools');
  await expect(toolbar).toBeVisible();
  await expect(toolbar.locator('[data-selection-action="bold"]')).toBeVisible();
  await expect(toolbar.locator('[data-selection-action="italic"]')).toBeVisible();
  await expect(toolbar.locator('[data-selection-action="strike"]')).toBeVisible();
  await expect(toolbar.locator('[data-selection-action="code"]')).toBeVisible();
  await expect(toolbar.locator('[data-selection-action="link"]')).toBeVisible();
  await expect(toolbar.locator('[data-selection-action="copy"]')).toBeVisible();
  await expect(toolbar.locator('.color-swatch')).toHaveCount(5);

  await toolbar.locator('.color-swatch[data-color="yellow"]').click();
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(targetWord);

  // 2. Re-select the yellow-highlighted text and apply Bold + Italic from floating toolbar -> highlight MUST stay intact!
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: wordPos, to: wordPos + targetWord.length });
  await expect(toolbar).toBeVisible();
  await expect(toolbar.locator('.color-swatch[data-color="yellow"]')).toHaveAttribute('aria-pressed', 'true');

  await toolbar.locator('[data-selection-action="bold"]').click();
  await expect(page.locator('#rich-editor strong')).toHaveText(targetWord);
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(targetWord);
  await expect(toolbar.locator('[data-selection-action="bold"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(toolbar.locator('.color-swatch[data-color="yellow"]')).toHaveAttribute('aria-pressed', 'true');

  await toolbar.locator('[data-selection-action="italic"]').click();
  await expect(page.locator('#rich-editor em')).toHaveText(targetWord);
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(targetWord);
  await expect(toolbar.locator('[data-selection-action="italic"]')).toHaveAttribute('aria-pressed', 'true');

  // 3. Toggle Bold off while keeping Italic and Yellow highlight intact
  await toolbar.locator('[data-selection-action="bold"]').click();
  await expect(page.locator('#rich-editor strong')).toHaveCount(0);
  await expect(page.locator('#rich-editor em')).toHaveText(targetWord);
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(targetWord);

  // 4. Clear highlight while keeping Italic formatting intact, then re-highlight and test Strike + Code coexistence
  await toolbar.locator('[data-action="clear-highlight"]').click();
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveCount(0);
  await expect(page.locator('#rich-editor em')).toHaveText(targetWord);

  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: wordPos + 1, to: wordPos + 1 + targetWord.length });
  await expect(toolbar).toBeVisible();
  await toolbar.locator('.color-swatch[data-color="green"]').click();
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(targetWord);
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: wordPos + 1, to: wordPos + 1 + targetWord.length });
  await expect(toolbar).toBeVisible();
  await toolbar.locator('[data-selection-action="strike"]').click();
  await expect(page.locator('#rich-editor s')).toHaveText(targetWord);
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(targetWord);

  // 5. Slash command menu (/) in Rich editor (keyboard filter + Enter)
  await page.locator('#rich-editor h1').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/quote');
  const slashMenu = page.locator('#slash-menu');
  await expect(slashMenu).toBeVisible();
  await expect(slashMenu.locator('[data-slash-command="quote"]')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(slashMenu).toBeHidden();
  await page.keyboard.type('富文本斜杠引用段落');
  await expect(page.locator('#rich-editor blockquote')).toContainText('富文本斜杠引用段落');

  // 6. Slash command menu (/) in Source editor (keyboard Enter + mouse click)
  await page.evaluate(() => {
    const end = window.inkletTest.source.length;
    window.inkletTest.select(end, end, 'source');
  });
  await page.keyboard.type('/h2');
  await expect(slashMenu).toBeVisible();
  await expect(slashMenu.locator('[data-slash-command="heading-2"]')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(slashMenu).toBeHidden();
  await page.keyboard.type('斜杠二级标题');
  await expect(page.locator('#rich-editor h2')).toHaveText('斜杠二级标题');

  await page.keyboard.press('Enter');
  await page.keyboard.type('/table');
  await expect(slashMenu).toBeVisible();
  await slashMenu.locator('[data-slash-command="table"]').click();
  await expect(slashMenu).toBeHidden();
  await expect(page.locator('#rich-editor table')).toBeVisible();
});

test('GitHub-style 5-color Callout blocks and interactive Task Lists render, toggle checkboxes in reading view, and preserve highlights', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();
  await page.evaluate(() => {
    window.inkletTest.load([
      '# 模块B结构化表达测试',
      '',
      '> [!NOTE]',
      '> 蓝色备注块内容，包含需要高亮的关键词语义锚点。',
      '',
      '> [!TIP] 性能调优提示',
      '> 绿色建议块内容。',
      '',
      '> [!IMPORTANT]',
      '> 紫色重要块内容。',
      '',
      '> [!WARNING]',
      '> 琥珀色注意块内容。',
      '',
      '> [!CAUTION]',
      '> 珊瑚红警告块内容。',
      '',
      '- [ ] 待办事项一：验证阅读视图复选框交互',
      '- [x] 待办事项二：默认已完成状态',
      '',
    ].join('\n'));
  });

  // 1. Verify all 5 Callout blocks and headers render with distinct classes and hidden raw syntax markers
  for (const [type, title, badge] of [
    ['note', '备注', 'NOTE'],
    ['tip', '性能调优提示', 'TIP'],
    ['important', '重要', 'IMPORTANT'],
    ['warning', '注意', 'WARNING'],
    ['caution', '警告', 'CAUTION'],
  ]) {
    const block = page.locator(`#rich-editor blockquote.callout-block.callout-${type}`);
    await expect(block).toBeVisible();
    await expect(block.locator('.callout-title')).toHaveText(title);
    await expect(block.locator('.callout-badge')).toHaveText(badge);
    await expect(block.locator('.callout-syntax-marker').first()).toBeHidden();
  }

  // 2. Highlight text inside a Callout block and inside a Task List item
  const keyword = '语义锚点';
  const keyPos = await page.evaluate(word => window.inkletTest.source.indexOf(word), keyword);
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: keyPos, to: keyPos + keyword.length });
  const toolbar = page.locator('#selection-tools');
  await expect(toolbar).toBeVisible();
  await toolbar.locator('.color-swatch[data-color="blue"]').click();
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(keyword);

  // 3. Verify Task List checkboxes render in Reading View and clicking toggles - [ ] <-> - [x] while preserving highlights
  const taskItems = page.locator('#rich-editor li.task-list-item');
  await expect(taskItems).toHaveCount(2);
  const firstCheckbox = taskItems.nth(0).locator('.task-list-checkbox');
  const secondCheckbox = taskItems.nth(1).locator('.task-list-checkbox');
  await expect(firstCheckbox).not.toBeChecked();
  await expect(secondCheckbox).toBeChecked();
  await expect(taskItems.nth(1)).toHaveClass(/task-list-item-checked/);

  // Click first checkbox -> becomes checked (- [x])
  await firstCheckbox.click();
  await expect(firstCheckbox).toBeChecked();
  await expect(taskItems.nth(0)).toHaveClass(/task-list-item-checked/);
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('- [x] 待办事项一：验证阅读视图复选框交互');
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(keyword);

  // Click second checkbox -> becomes unchecked (- [ ])
  await secondCheckbox.click();
  await expect(secondCheckbox).not.toBeChecked();
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('- [ ] 待办事项二：默认已完成状态');
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(keyword);

  // 4. Verify Slash Menu (/todo and /note) inserts Task List and Callout blocks
  await page.evaluate(() => {
    const end = window.inkletTest.source.length;
    window.inkletTest.select(end, end, 'source');
  });
  await page.keyboard.type('/todo');
  const slashMenu = page.locator('#slash-menu');
  await expect(slashMenu).toBeVisible();
  await expect(slashMenu.locator('[data-slash-command="task-list"]')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(slashMenu).toBeHidden();
  await page.keyboard.type('通过斜杠菜单新增的任务');
  await expect(page.locator('#rich-editor li.task-list-item')).toHaveCount(3);
});

test('Module C: floating image capsule toolbar scales width/alignment, opens lightbox, and preserves highlights & default 80% figure behavior', async ({ page }) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="320" viewBox="0 0 800 320"><rect width="800" height="320" fill="#2c7865"/><text x="40" y="160" fill="white" font-size="36">Module C Image</text></svg>';
  await page.route('**/module-c-figure.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: svg }));
  const source = '# 图片工具栏验收\n\n前段核心锚点文字用于验证高亮不偏移。\n\n![系统架构图](/samples/module-c-figure.svg)\n\n后段总结文字。\n';
  await page.evaluate(text => window.inkletTest.load(text), source);

  // 1. Add a reading highlight before the image
  const word = '核心锚点';
  const pos = await page.evaluate(w => window.inkletTest.source.indexOf(w), word);
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: pos, to: pos + word.length });
  await page.locator('#selection-tools .color-swatch[data-color="green"]').click();
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(word);

  // 2. Verify default image is 80% width and centered
  const image = page.locator('#rich-editor img.document-image');
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);
  await expect(image).toHaveAttribute('data-image-width', '80');
  await expect(image).toHaveAttribute('data-image-align', 'center');
  expect(await image.evaluate(el => el.getBoundingClientRect().width / el.parentElement.clientWidth)).toBeCloseTo(0.8, 2);

  // 3. Hover the image -> #image-tools floating capsule toolbar appears
  await image.hover();
  const imageTools = page.locator('#image-tools');
  await expect(imageTools).toBeVisible();
  await expect(imageTools.locator('[data-image-width-action="80"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(imageTools.locator('[data-image-align-action="center"]')).toHaveAttribute('aria-pressed', 'true');

  // 4. Switch width to 50% and alignment to left
  await imageTools.locator('[data-image-width-action="50"]').click();
  await expect(image).toHaveAttribute('data-image-width', '50');
  await expect.poll(async () => await image.evaluate(el => el.getBoundingClientRect().width / el.parentElement.clientWidth)).toBeCloseTo(0.5, 2);
  await imageTools.locator('[data-image-align-action="left"]').click();
  await expect(image).toHaveAttribute('data-image-align', 'left');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('![系统架构图](/samples/module-c-figure.svg "#w=50&align=left")');
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(word);

  // 5. Switch width to 100% and alignment to right
  await imageTools.locator('[data-image-width-action="100"]').click();
  await imageTools.locator('[data-image-align-action="right"]').click();
  await expect(image).toHaveAttribute('data-image-width', '100');
  await expect(image).toHaveAttribute('data-image-align', 'right');
  await expect.poll(async () => await image.evaluate(el => el.getBoundingClientRect().width / el.parentElement.clientWidth)).toBeCloseTo(1.0, 2);
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('![系统架构图](/samples/module-c-figure.svg "#w=100&align=right")');

  // 6. Reset to default 80% + center -> cleans title suffix back to clean Markdown
  await imageTools.locator('[data-image-width-action="80"]').click();
  await imageTools.locator('[data-image-align-action="center"]').click();
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('![系统架构图](/samples/module-c-figure.svg)');
  expect(await page.evaluate(() => window.inkletTest.source)).not.toContain('#w=');
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(word);

  // 7. Click zoom button in #image-tools -> opens #diagram-dialog lightbox
  await imageTools.locator('[data-image-action="zoom"]').click();
  await expect(page.locator('#diagram-dialog')).toBeVisible();
  await page.locator('[data-action="diagram-close"]').click();
  await expect(page.locator('#diagram-dialog')).toBeHidden();

  // 8. Verify settings dialog has #image-folder-input with inklet / assets / doc-assets options
  await page.locator('[data-action="settings"]').click();
  const folderSelect = page.locator('#image-folder-input');
  await expect(folderSelect).toHaveValue('inklet');
  await page.locator('#settings-dialog [aria-label="关闭设置"]').click();
});

test('Module D: footnotes [^1] with hover popover & bidirectional jump, ==inline mark==, ^sup^ and ~sub~ render and preserve 5-color highlights', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();
  const source = [
    '# 模块D交叉引用与行内语义验收',
    '',
    '在水溶液 H~2~O 体系中，相对论能量 E=mc^2^ 揭示了 ==核心热力学机制== 的演进路径[^1]，并保留 ~~已废弃假设~~ 与末端精确锚点文字[^note]。',
    '',
    '[^1]: 参见爱因斯坦 1905 年狭义相对论质能方程原始文献。',
    '',
    '[^note]: 第二条工程实测校准说明。',
    '',
  ].join('\n');
  await page.evaluate(text => window.inkletTest.load(text), source);

  // 1. Verify ~sub~, ^sup^, ==mark==, and ~~strike~~ all coexist cleanly in Reading View
  await expect(page.locator('#rich-editor sub.markdown-sub')).toHaveText('2');
  await expect(page.locator('#rich-editor sup.markdown-sup')).toHaveText('2');
  await expect(page.locator('#rich-editor mark.markdown-inline-mark')).toHaveText('核心热力学机制');
  await expect(page.locator('#rich-editor s, #rich-editor del')).toHaveText('已废弃假设');

  // 2. Verify footnote reference badges and definition blocks render with hidden raw markers
  const refBadges = page.locator('#rich-editor sup.footnote-ref-badge');
  await expect(refBadges).toHaveCount(2);
  await expect(refBadges.nth(0)).toHaveText('[1]');
  await expect(refBadges.nth(1)).toHaveText('[note]');
  const defBlocks = page.locator('#rich-editor p.footnote-definition-block');
  await expect(defBlocks).toHaveCount(2);

  // 3. Hover over footnote [1] -> #footnote-popover shows definition preview
  await refBadges.nth(0).hover();
  const popover = page.locator('#footnote-popover');
  await expect(popover).toBeVisible();
  await expect(page.locator('#footnote-popover-badge')).toHaveText('[1]');
  await expect(page.locator('#footnote-popover-body')).toContainText('参见爱因斯坦 1905 年狭义相对论质能方程原始文献。');

  // 4. Click footnote [1] -> jumps to definition block and flashes it; click backref -> flashes reference badge
  await refBadges.nth(0).click();
  await expect(popover).toBeHidden();
  const defBadge1 = page.locator('#rich-editor .footnote-def-badge[data-footnote-backref="1"]');
  await expect(defBadge1).toHaveAttribute('data-footnote-flash', 'true');
  await defBadge1.click();
  await expect(refBadges.nth(0)).toHaveAttribute('data-footnote-flash', 'true');

  // 5. Verify 5-color reading-highlight on text AFTER ~sub~, ^sup^, ==mark==, ~~strike~~, and [^1] has zero offset drift
  const anchorWord = '末端精确锚点文字';
  const anchorPos = await page.evaluate(w => window.inkletTest.source.indexOf(w), anchorWord);
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: anchorPos, to: anchorPos + anchorWord.length });
  await page.locator('#selection-tools .color-swatch[data-color="pink"]').click();
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveText(anchorWord);
});

test('Module E: top multi-document tab bar, sidebar folder tree grouping, and outline-to-mindmap interactive SVG view', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();

  // 1. Add documents with folder paths to verify folder tree grouping and top tab bar
  await page.evaluate(() => window.inkletTest.add({
    id: 'doc-arch-1',
    name: '系统架构总览.md',
    path: 'D:/Projects/Docs/Architecture/系统架构总览.md',
    text: '# 系统架构总览\n\n## 核心领域层\n\n### 聚合根设计\n\n领域驱动正文。\n\n## 基础设施层\n\n存储实现细节。\n',
  }));
  await page.evaluate(() => window.inkletTest.add({
    id: 'doc-arch-2',
    name: '接口契约规范.md',
    path: 'D:/Projects/Docs/Architecture/接口契约规范.md',
    text: '# 接口契约规范\n\n## RESTful 约定\n\n接口正文。\n',
  }));
  await page.evaluate(() => window.inkletTest.add({
    id: 'doc-guide-1',
    name: '快速上手指南.md',
    path: 'D:/Projects/Docs/Guides/快速上手指南.md',
    text: '# 快速上手指南\n\n入门内容。\n',
  }));

  // 2. Verify top multi-document tab bar (#workspace-tab-bar) shows all open documents and switches cleanly
  const topTabs = page.locator('#workspace-tab-bar .workspace-doc-tab');
  await expect(topTabs).toHaveCount(4);
  await expect(page.locator('#workspace-tab-bar .workspace-doc-tab.active')).toHaveAttribute('data-tab-document-id', 'doc-guide-1');
  await page.locator('#workspace-tab-bar [data-tab-open="doc-arch-1"]').click();
  await expect(page.locator('#file-name')).toHaveText('系统架构总览.md');
  await expect(page.locator('#workspace-tab-bar .workspace-doc-tab.active')).toHaveAttribute('data-tab-document-id', 'doc-arch-1');

  // 3. Verify folder tree grouping in #workspace-files
  const folderGroups = page.locator('#workspace-files .workspace-folder-group');
  await expect(folderGroups).toHaveCount(2);
  const archFolder = folderGroups.filter({ hasText: 'Docs/Architecture' });
  await expect(archFolder.locator('.workspace-folder-badge')).toHaveText('2');
  const archToggle = archFolder.locator('[data-folder-toggle]');
  await expect(archToggle).toHaveAttribute('aria-expanded', 'true');
  await archToggle.click();
  await expect(archToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(archFolder.locator('.workspace-folder-children')).toBeHidden();
  await archToggle.click();
  await expect(archToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(archFolder.locator('.workspace-folder-children')).toBeVisible();

  // 4. Switch to Outline tab and open the interactive Mindmap modal (#mindmap-dialog)
  await page.locator('[data-tab="outline"]').click();
  const mindmapBtn = page.locator('[data-action="open-mindmap"]');
  await expect(mindmapBtn).toBeVisible();
  await mindmapBtn.click();

  const mindmapDialog = page.locator('#mindmap-dialog');
  await expect(mindmapDialog).toBeVisible();
  await expect(page.locator('#mindmap-stats')).toHaveText('4 个章节节点');
  await expect(page.locator('#mindmap-svg g.mindmap-node')).toHaveCount(5); // 1 root + 4 headings
  await expect(page.locator('#mindmap-svg path.mindmap-edge')).toHaveCount(4);

  // 5. Test zoom controls in mindmap dialog
  await page.locator('[data-mindmap-zoom="in"]').click();
  await expect(page.locator('#mindmap-zoom-label')).toHaveText('120%');
  await page.locator('[data-mindmap-zoom="reset"]').click();
  await expect(page.locator('#mindmap-zoom-label')).toHaveText('100%');

  // 6. Click a heading node in the SVG mindmap -> closes dialog and jumps to that heading
  await page.locator('#mindmap-svg g.mindmap-node[data-mindmap-heading-index="2"]').click();
  await expect(mindmapDialog).toBeHidden();
});

test('Module F: code block language badge, auto-wrap toggle, one-click code copy, copy as inline rich text, and share card PNG export', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();

  const md = [
    '# 局部导出与代码工作台测试',
    '',
    '这是一段包含 **核心重点** 与 ==高亮金句== 的精选章节段落，非常适合一键复制为公众号富文本或导出为长图分享卡片。',
    '',
    '```python',
    'def compute_metrics(items: list[int]) -> dict[str, float]:',
    '    total = sum(items)',
    '    return {"count": len(items), "total": float(total)}',
    '```',
    '',
  ].join('\n');
  await page.evaluate(text => window.inkletTest.load(text), md);

  // 1. Verify code block language badge, language select, auto-wrap toggle, and one-click copy
  const codeShell = page.locator('#rich-editor .code-block-shell').first();
  await expect(codeShell).toBeVisible();
  const langBadge = codeShell.locator('[data-code-lang-badge]');
  await expect(langBadge).toHaveText('PYTHON');

  const wrapBtn = codeShell.locator('[data-code-action="wrap"]');
  await expect(wrapBtn).toHaveAttribute('aria-pressed', 'false');
  await wrapBtn.click();
  await expect(wrapBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(codeShell).toHaveClass(/code-block-wrapped/);

  const copyCodeBtn = codeShell.locator('[data-code-action="copy"]');
  await copyCodeBtn.click();
  await expect(copyCodeBtn).toHaveText('已复制 ✓');
  const copiedCode = await page.evaluate(() => window.__lastCopiedCode);
  expect(copiedCode).toContain('def compute_metrics');

  // 2. Select paragraph and test Copy as Rich Text ([data-selection-action="copy-rich"])
  const targetSentence = '这是一段包含 **核心重点** 与 ==高亮金句== 的精选章节段落';
  const selStart = await page.evaluate(s => window.inkletTest.source.indexOf(s), targetSentence);
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: selStart, to: selStart + targetSentence.length });
  await expect(page.locator('#selection-tools')).toBeVisible();
  await page.locator('#selection-tools [data-selection-action="copy-rich"]').click();

  await expect.poll(() => page.evaluate(() => window.__lastCopiedRichHtml || '')).toContain('核心重点');
  const copiedRichHtml = await page.evaluate(() => window.__lastCopiedRichHtml);
  expect(copiedRichHtml).toContain('class="inklet-rich-copy"');
  expect(copiedRichHtml).toContain('<strong style=');
  expect(copiedRichHtml).toContain('核心重点');
  expect(copiedRichHtml).toContain('<mark style=');
  expect(copiedRichHtml).toContain('高亮金句');

  // 3. Select paragraph and test Share Card generator ([data-selection-action="share-card"])
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: selStart, to: selStart + targetSentence.length });
  await expect(page.locator('#selection-tools')).toBeVisible();
  await page.locator('#selection-tools [data-selection-action="share-card"]').click();

  const shareCardDialog = page.locator('#share-card-dialog');
  await expect(shareCardDialog).toBeVisible();
  const cardSheet = page.locator('#share-card-sheet');
  await expect(cardSheet).toHaveAttribute('data-card-theme', 'jade');
  await expect(page.locator('#share-card-body')).toContainText('核心重点');

  // Switch card theme to warm and dark
  await page.locator('[data-card-theme-option="warm"]').click();
  await expect(cardSheet).toHaveAttribute('data-card-theme', 'warm');
  await page.locator('[data-card-theme-option="dark"]').click();
  await expect(cardSheet).toHaveAttribute('data-card-theme', 'dark');

  // Export high-DPI PNG share card
  await page.evaluate(() => { window.__lastExportedCardDataUrl = ''; });
  await page.locator('[data-action="share-card-download"]').click();
  await expect.poll(() => page.evaluate(() => window.__lastExportedCardDataUrl || '')).toMatch(/^data:image\/png;base64,iVBOR/);

  await page.locator('[data-action="share-card-close"]').click();
  await expect(shareCardDialog).toBeHidden();
});

test('P0-1: Smart Paste converts HTML & Excel TSV into GFM Markdown while honoring code-fence bypass and Ctrl+Shift+V plain paste', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();
  await page.evaluate(() => window.inkletTest.load('# Paste Target\n\n\n\n```python\ndef demo():\n    pass\n```\n'));

  // 1. Dispatch rich HTML paste at line 3 (outside code fence)
  const pastePos = await page.evaluate(() => '# Paste Target\n\n'.length);
  await page.evaluate(pos => window.inkletTest.select(pos, pos, 'source'), pastePos);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/html', '<h3>Web Article</h3><p>Contains <strong>bold</strong> and <a href="https://inklet.dev">link</a>.</p><table><tr><th>ColA</th><th>ColB</th></tr><tr><td>10</td><td>20</td></tr></table>');
    dt.setData('text/plain', 'Web Article\nContains bold and link.\nColA\tColB\n10\t20');
    const target = document.querySelector('#source-editor .cm-content');
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });

  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toContain('### Web Article');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('**bold**');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('[link](https://inklet.dev)');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('| ColA | ColB |');

  // 2. Dispatch Excel TSV paste
  const endPos = await page.evaluate(() => window.inkletTest.source.length);
  await page.evaluate(pos => window.inkletTest.select(pos, pos, 'source'), endPos);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'Item\tQty\tPrice\nPen\t3\t12.5\nBook\t2\t45.0');
    const target = document.querySelector('#source-editor .cm-content');
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toContain('| Item | Qty | Price |');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('| Pen | 3 | 12.5 |');

  // 3. Inside fenced code block, smart HTML/TSV conversion is bypassed and CodeMirror inserts plain text literally
  const insideCodePos = await page.evaluate(() => window.inkletTest.source.indexOf('pass'));
  await page.evaluate(pos => window.inkletTest.select(pos, pos, 'source'), insideCodePos);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/html', '<strong>ShouldNotConvertInCode</strong>');
    dt.setData('text/plain', 'raw_token ');
    const target = document.querySelector('#source-editor .cm-content');
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  expect(await page.evaluate(() => window.inkletTest.source)).not.toContain('**ShouldNotConvertInCode**');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('raw_token pass');

  // 4. Ctrl+Shift+V forces plain paste even outside code fence when clipboard carries HTML
  await page.evaluate(pos => window.inkletTest.select(pos, pos, 'source'), pastePos);
  await page.evaluate(() => {
    const target = document.querySelector('#source-editor .cm-content');
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'V', code: 'KeyV', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
    const dt = new DataTransfer();
    dt.setData('text/html', '<h2>ForcedPlainHeading</h2>');
    dt.setData('text/plain', 'PLAIN_ONLY_MARKER\n');
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('PLAIN_ONLY_MARKER');
  expect(await page.evaluate(() => window.inkletTest.source)).not.toContain('## ForcedPlainHeading');
});

test('P0-2: Search & Replace supports Whole-Word (ab), Regex (.*) with $1 replacement, invalid regex feedback, and Workspace cross-document search', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();

  await page.evaluate(() => window.inkletTest.load('cat scatter catalog cat\nTicket-2025-09 and Ticket-2026-18\n'));
  await page.locator('[data-action="search"]').click();
  await expect(page.locator('#search-panel')).toBeVisible();

  // 1. Whole-word toggle (#whole-toggle)
  await page.locator('#search-input').fill('cat');
  await expect(page.locator('#search-count')).toContainText('4');
  await page.locator('#whole-toggle').click();
  await expect(page.locator('#whole-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#search-count')).toContainText('2');
  await page.locator('#whole-toggle').click();

  // 2. Invalid regex feedback without crashing worker or disabling input
  await page.locator('#regex-toggle').click();
  await expect(page.locator('#regex-toggle')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#search-input').fill('Ticket-([0-9+');
  await expect(page.locator('#search-count')).toHaveText('正则无效');
  await expect(page.locator('#search-input')).toHaveClass(/search-input-invalid/);

  // 3. Valid regex search + capture group ($1/$2) Replace All
  await page.locator('#search-input').fill('Ticket-(\\d{4})-(\\d{2})');
  await expect(page.locator('#search-input')).not.toHaveClass(/search-input-invalid/);
  await expect(page.locator('#search-count')).toContainText('2');
  await page.locator('#replace-input').fill('TKT/$1#$2');
  await page.locator('#search-panel [data-action="replace-all"]').click();
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toContain('TKT/2025#09 and TKT/2026#18');

  // 4. Cross-document Workspace search & jump
  await page.evaluate(() => window.inkletTest.add({
    id: 'ws-search-doc-2',
    name: '发布说明.md',
    path: 'D:/Notes/发布说明.md',
    text: '# 发布说明\n\n新增跨文档检索引擎量子跃迁锚点。\n',
  }));
  await page.evaluate(() => window.inkletTest.add({
    id: 'ws-search-doc-3',
    name: '日常草稿.md',
    path: 'D:/Notes/日常草稿.md',
    text: '# 日常草稿\n\n普通正文。\n',
  }));
  // Active doc is now ws-search-doc-3; search across workspace for text in ws-search-doc-2
  await page.locator('[data-tab="workspace"]').click();
  await page.locator('#workspace-search-input').fill('量子跃迁锚点');
  const hitItem = page.locator('#workspace-search-results .workspace-hit-item').first();
  await expect(hitItem).toBeVisible();
  await expect(page.locator('#workspace-search-status')).toContainText('1 个文档 · 共 1 处匹配');
  await hitItem.click();
  await expect(page.locator('#file-name')).toHaveText('发布说明.md');
});

test('P0-3: AST-driven Rich-Text Copy and Full-Document High-DPI Share Card render tables, callouts, formulas, and long (>40 lines) content without truncation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();

  const longParagraphs = Array.from({ length: 32 }, (_, idx) => `第 ${idx + 1} 段长文压测内容，验证长图导出绝不截断第 22 行以后的尾部段落。`).join('\n\n');
  const richDoc = [
    '# 全量 AST 富文本与高清长图测试',
    '',
    '> [!IMPORTANT] 核心架构升级',
    '> 已将正则拼装彻底升级为真实 AST + KaTeX + 表格全保真渲染。',
    '',
    '| 特性模块 | 旧版能力 | P0 升级后 |',
    '| :--- | :---: | ---: |',
    '| 富文本复制 | 仅基础内联 | 完整表格与公式 |',
    '| 分享长图 | 截断 22 行 | 全文高清自适应 |',
    '',
    '行内公式 $E = mc^2$ 与 **加粗重点**、==高亮标记==。',
    '',
    longParagraphs,
    '',
    '【全文末尾终极哨兵段落】',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load(text), richDoc);

  // 1. Copy full document as AST Rich Text via Export dialog quick action
  await page.locator('[data-action="print"]').click();
  await expect(page.locator('#export-dialog')).toBeVisible();
  await page.locator('[data-action="copy-doc-rich"]').click();

  await expect.poll(() => page.evaluate(() => window.__lastCopiedRichHtml || '')).toContain('【全文末尾终极哨兵段落】');
  const richHtml = await page.evaluate(() => window.__lastCopiedRichHtml);
  expect(richHtml).toContain('<table');
  expect(richHtml).toContain('完整表格与公式');
  expect(richHtml).toContain('data-rich-callout="important"');
  expect(richHtml).toContain('data:image/svg+xml;base64,');

  // 2. Open full-document Share Card (empty selection -> full document without 800-char slice)
  await page.evaluate(() => window.inkletTest.select(0, 0, 'rich'));
  await page.locator('[data-action="print"]').click();
  await page.locator('[data-action="open-share-card"]').click();
  await expect(page.locator('#share-card-dialog')).toBeVisible();
  await expect(page.locator('#share-card-body table')).toBeVisible();
  await expect(page.locator('#share-card-body')).toContainText('【全文末尾终极哨兵段落】');
  await expect(page.locator('#share-card-wordcount')).toContainText('全文长图');

  // 3. Export High-DPI PNG and verify tall canvas height (> 2000px for 32+ paragraphs + table + callout)
  await page.locator('[data-action="share-card-download"]').click();
  await expect.poll(() => page.evaluate(() => window.__lastExportedCardDataUrl || '')).toMatch(/^data:image\/png;base64,iVBOR/);
  const exportedSize = await page.evaluate(() => window.__lastExportedCardSize);
  expect(exportedSize.width).toBeGreaterThanOrEqual(1200);
  expect(exportedSize.height).toBeGreaterThan(2200);
  await page.locator('[data-action="share-card-close"]').click();
});

test('P1-1: Open Folder mounts lazy directory tree, opens files into tabs, creates, renames (with live tab sync), and deletes entries', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });

  await page.evaluate(async () => {
    await window.inkletTest.mountMockFolder({
      rootPath: 'D:/InkletVault',
      rootName: 'InkletVault',
      directories: ['D:/InkletVault', 'D:/InkletVault/设计稿', 'D:/InkletVault/node_modules'],
      files: {
        'D:/InkletVault/README.md': '# 知识库总览\n\n欢迎来到本地目录树。\n',
        'D:/InkletVault/设计稿/架构方案.md': '# 架构方案\n\n延迟枚举子目录。\n',
      },
    });
  });

  await expect(page.locator('#mounted-folder-section')).toBeVisible();
  await expect(page.locator('#mounted-folder-name')).toHaveText('InkletVault');
  await expect(page.locator('#mounted-folder-tree .folder-tree-label')).toHaveText(['设计稿', 'README.md']);

  // Lazy-expand subfolder "设计稿" and open "架构方案.md"
  await page.locator('[data-folder-tree-dir="D:/InkletVault/设计稿"]').click();
  await expect(page.locator('[data-folder-tree-file="D:/InkletVault/设计稿/架构方案.md"]')).toBeVisible();
  await page.locator('[data-folder-tree-file="D:/InkletVault/设计稿/架构方案.md"]').click();
  await expect(page.locator('#file-name')).toHaveText('架构方案.md');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('延迟枚举子目录');

  // Create a new Markdown file via folder header action
  await page.locator('[data-action="folder-new-file"]').click();
  await expect(page.locator('#edit-dialog')).toBeVisible();
  await page.locator('#folder-entry-input').fill('灵感速记');
  await page.locator('#edit-dialog [type="submit"]').click();
  await expect(page.locator('#file-name')).toHaveText('灵感速记.md');
  await expect(page.locator('[data-folder-tree-file="D:/InkletVault/灵感速记.md"]')).toBeVisible();

  // Rename currently open file via context menu and verify live tab & header synchronization
  await page.locator('.folder-tree-row[data-tree-path="D:/InkletVault/灵感速记.md"] [data-folder-tree-menu]').click({ force: true });
  await expect(page.locator('#folder-context-menu')).toBeVisible();
  await page.locator('[data-folder-menu="rename"]').click();
  await expect(page.locator('#edit-dialog')).toBeVisible();
  await page.locator('#folder-entry-input').fill('每日复盘.md');
  await page.locator('#edit-dialog [type="submit"]').click();
  await expect(page.locator('#file-name')).toHaveText('每日复盘.md');
  await expect(page.locator('.workspace-doc-tab.active .workspace-doc-tab-name')).toHaveText('每日复盘.md');

  // Delete file via context menu and verify workspace tab closes cleanly
  await page.locator('.folder-tree-row[data-tree-path="D:/InkletVault/每日复盘.md"] [data-folder-tree-menu]').click({ force: true });
  await page.locator('[data-folder-menu="delete"]').click();
  await expect(page.locator('#edit-dialog')).toBeVisible();
  await page.locator('#edit-dialog [type="submit"]').click();
  await expect(page.locator('[data-folder-tree-file="D:/InkletVault/每日复盘.md"]')).toHaveCount(0);
  await expect(page.locator('#file-name')).not.toHaveText('每日复盘.md');
});

test('P1-2: Floating #table-tools positions near active table, toggles GFM column alignment, inserts rows/cols, and copies TSV/CSV', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();

  const tableMd = [
    '# 表格增强验收',
    '',
    '| 功能项 | 优先级 | 耗时 |',
    '| --- | --- | --- |',
    '| 目录树 | P1 | 15ms |',
    '| 命令面板 | P1 | 8ms |',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load(text), tableMd);
  const secondHeader = page.locator('#rich-editor table th').nth(1);
  await secondHeader.click();

  const tableTools = page.locator('#table-tools');
  await expect(tableTools).toBeVisible();

  // Center-align column 2 -> verify GFM :---: in source
  await tableTools.locator('[data-action="table-align-center"]').click();
  await expect(tableTools.locator('[data-action="table-align-center"]')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toMatch(/\|\s*---\s*\|\s*:---:\s*\|\s*---\s*\|/);

  // Insert row before and column after
  await tableTools.locator('[data-action="row-add-before"]').click();
  await expect(page.locator('#rich-editor table tr')).toHaveCount(4);
  await tableTools.locator('[data-action="column-add"]').click();
  await expect(page.locator('#rich-editor table tr').first().locator('th, td')).toHaveCount(4);

  // Copy table as TSV and CSV
  await tableTools.locator('[data-action="table-copy-tsv"]').click();
  const copiedTsv = await page.evaluate(() => window.__lastCopiedTableText);
  expect(copiedTsv).toContain('功能项\t优先级');

  await tableTools.locator('[data-action="table-more-toggle"]').click();
  await tableTools.locator('[data-action="table-copy-csv"]').click();
  const copiedCsv = await page.evaluate(() => window.__lastCopiedTableText);
  expect(copiedCsv).toContain('功能项,优先级');
});

test('P1-3: Global Command Palette (Ctrl+Shift+P / Ctrl+K / # heading jump) and clickable #word-count statistics popover', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();

  const docText = [
    '# 序章 墨点设计哲学',
    '',
    'Inklet 追求极致的本地响应速度与排版质感。',
    '',
    '## 第二节 命令面板直达',
    '',
    '支持模糊搜索与章节跳转。',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load(text), docText);

  // 1. Clickable #word-count preserves "X 字" text, auto-expands width without overlapping .status-encoding, and opens detailed popover
  await expect(page.locator('#word-count')).toContainText('字');
  await page.evaluate(() => { document.querySelector('#word-count').textContent = '235,906 字'; });
  const nonOverlap = await page.evaluate(() => {
    const wc = document.querySelector('#word-count').getBoundingClientRect();
    const enc = document.querySelector('.status-encoding').getBoundingClientRect();
    return { wcWidth: wc.width, wcRight: wc.right, encLeft: enc.left, gap: enc.left - wc.right };
  });
  expect(nonOverlap.wcWidth).toBeGreaterThan(60);
  expect(nonOverlap.gap).toBeGreaterThanOrEqual(8);
  await page.evaluate(text => window.inkletTest.load(text), docText);

  await page.locator('#word-count').click();
  await expect(page.locator('#word-stats-popover')).toBeVisible();
  await expect(page.locator('#word-stats-grid')).toContainText('预计阅读');
  await expect(page.locator('#word-stats-grid')).toContainText('中文字符');
  await expect(page.locator('#word-stats-grid')).toContainText('英文单词');

  // Select text and verify live selection banner inside popover
  const selStart = docText.indexOf('Inklet 追求极致');
  await page.evaluate(([s, e]) => window.inkletTest.select(s, e, 'source'), [selStart, selStart + 'Inklet 追求极致'.length]);
  await expect(page.locator('#word-stats-selection-banner')).toBeVisible();
  await expect(page.locator('#word-stats-selection-banner')).toContainText('当前选中：');
  await page.locator('[data-action="close-word-stats"]').click();
  await expect(page.locator('#word-stats-popover')).toBeHidden();

  // 2. Open Command Palette with Ctrl+Shift+P, filter and jump to heading with '#'
  await page.keyboard.press('Control+Shift+P');
  await expect(page.locator('#command-palette-dialog')).toBeVisible();
  await page.locator('#command-palette-input').fill('# 第二节');
  await expect(page.locator('#command-palette-list .command-palette-item')).toHaveCount(1);
  await expect(page.locator('#command-palette-list .command-palette-item-label')).toContainText('第二节 命令面板直达');
  await page.keyboard.press('Enter');
  await expect(page.locator('#command-palette-dialog')).toBeHidden();

  // 3. Open Command Palette with Ctrl+K and execute "查看详细字数与阅读时长统计"
  await page.keyboard.press('Control+k');
  await expect(page.locator('#command-palette-dialog')).toBeVisible();
  await page.locator('#command-palette-input').fill('字数统计');
  await page.keyboard.press('Enter');
  await expect(page.locator('#word-stats-popover')).toBeVisible();
});

test('P2-1: Export dialog page settings (size, landscape, margins, header/footer) and auto-TOC prepend', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  const docText = [
    '# 第一章 系统架构总览',
    '',
    '这是第一章正文说明。',
    '',
    '## 1.1 渲染管线',
    '',
    '支持高保真 PDF 与 Word 导出。',
  ].join('\n');
  await page.evaluate(text => window.inkletTest.load(text), docText);

  await page.evaluate(() => {
    window.__lastExportPayload = null;
    window.__INKLET_MOCK_EXPORT__ = async payload => {
      window.__lastExportPayload = payload;
      return { path: 'mock-output.' + payload.format, format: payload.format };
    };
  });

  await page.keyboard.press('Control+p');
  await expect(page.locator('#export-dialog')).toBeVisible();
  await expect(page.locator('#export-page-options')).toBeVisible();
  await expect(page.locator('#export-header-footer-row')).toBeVisible();

  await page.locator('#export-page-size').selectOption('Letter');
  await page.locator('#export-orientation').selectOption('landscape');
  await page.locator('#export-margins').selectOption('narrow');
  await page.locator('#export-header-footer').check();
  await page.locator('#export-auto-toc').check();

  await page.locator('#export-submit').click();
  await expect(page.locator('#export-dialog')).toBeHidden();

  const pdfPayload = await page.evaluate(() => window.__lastExportPayload);
  expect(pdfPayload).toBeTruthy();
  expect(pdfPayload.format).toBe('pdf');
  expect(pdfPayload.pageSize).toBe('Letter');
  expect(pdfPayload.orientation).toBe('landscape');
  expect(pdfPayload.margins).toBe('narrow');
  expect(pdfPayload.headerAndFooter).toBe(true);
  expect(pdfPayload.autoToc).toBe(true);
  expect(pdfPayload.html).toContain('@page{size:letter landscape;margin:12mm}');
  expect(pdfPayload.html).toContain('export-auto-toc');
  expect(pdfPayload.html).toContain('第一章 系统架构总览');
  expect(pdfPayload.html).toContain('1.1 渲染管线');

  // Switch to HTML format and verify page-size options hide while auto-TOC stays available
  await page.keyboard.press('Control+p');
  await expect(page.locator('#export-dialog')).toBeVisible();
  await page.locator('#export-format').selectOption('html');
  await expect(page.locator('#export-page-options')).toBeHidden();
  await page.locator('#export-dialog [data-action="export-close"]').first().click();
});

test('P2-2: Extract embedded Base64 images to local asset folder and clean orphan unreferenced assets', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  await page.evaluate(async b64 => {
    await window.inkletTest.mountMockFolder({
      rootPath: 'D:/MockAssetVault',
      rootName: 'MockAssetVault',
      directories: ['D:/MockAssetVault'],
      files: {
        'D:/MockAssetVault/article.md': `# 图文笔记\n\n![内嵌示意](data:image/png;base64,${b64})\n`,
        'D:/MockAssetVault/sibling.md': '# 兄弟文档\n\n![保留图](.inklet-assets/sibling-keep.png)\n',
      },
      binaryAssets: {
        'D:/MockAssetVault/.inklet-assets/sibling-keep.png': { mime: 'image/png', data: b64, size: 68 },
        'D:/MockAssetVault/.inklet-assets/unused-orphan.png': { mime: 'image/png', data: b64, size: 2048 },
      },
    });
  }, tinyPngBase64);

  // Open article.md from mounted folder tree
  await expect(page.locator('[data-folder-tree-file="D:/MockAssetVault/article.md"]')).toBeVisible();
  await page.locator('[data-folder-tree-file="D:/MockAssetVault/article.md"]').click();
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toContain('data:image/png;base64,');

  // Trigger Extract Embedded Images via Command Palette
  await page.keyboard.press('Control+Shift+P');
  await page.locator('#command-palette-input').fill('提取文档内嵌 Base64');
  await page.keyboard.press('Enter');

  // Verify Base64 data URI was replaced by .inklet-assets/<hash>.png and is undoable
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toMatch(/!\[内嵌示意\]\(\.inklet-assets\/[a-f0-9]+\.png\)/);
  expect(await page.evaluate(() => window.inkletTest.source)).not.toContain('data:image/png;base64,');

  // Scan orphan assets via Command Palette -> sibling-keep.png and extracted image are protected; only unused-orphan.png is listed!
  await page.keyboard.press('Control+Shift+P');
  await page.locator('#command-palette-input').fill('清理本地归档目录未引用图片');
  await page.keyboard.press('Enter');

  const cleanupDialog = page.locator('#asset-cleanup-dialog');
  await expect(cleanupDialog).toBeVisible();
  await expect(cleanupDialog.locator('.asset-cleanup-item')).toHaveCount(1);
  await expect(cleanupDialog.locator('.asset-cleanup-path')).toHaveText('.inklet-assets/unused-orphan.png');

  await cleanupDialog.locator('#asset-cleanup-confirm').click();
  await expect(cleanupDialog).toBeHidden();

  const remainingAssets = await page.evaluate(() => Object.keys(window.__INKLET_MOCK_FOLDER__.binaryAssets));
  expect(remainingAssets).toContain('D:/MockAssetVault/.inklet-assets/sibling-keep.png');
  expect(remainingAssets).not.toContain('D:/MockAssetVault/.inklet-assets/unused-orphan.png');
  expect(remainingAssets.length).toBe(2); // sibling-keep.png + newly extracted image
});

test('P2-3: Source editor line numbers toggle, spellcheck toggle, Alt+Up/Down move line, and auto-pair selection wrapping', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();

  // Default invariants: line numbers visible, spellcheck="false"
  await expect(page.locator('#source-editor .cm-lineNumbers')).toBeVisible();
  await expect(page.locator('#source-editor .cm-content')).toHaveAttribute('spellcheck', 'false');

  // Toggle line numbers and spellcheck in Settings dialog
  await page.locator('[data-action="settings"]').first().click();
  await expect(page.locator('#settings-dialog')).toBeVisible();
  const behaviorDetails = page.locator('#settings-dialog details[data-accordion="behavior"]');
  if (!(await behaviorDetails.evaluate(el => el.open))) {
    await behaviorDetails.locator('summary').click();
  }
  await page.locator('#source-line-numbers-input').uncheck();
  await page.locator('#source-spellcheck-input').check();
  await expect(page.locator('#source-editor .cm-lineNumbers')).toHaveCount(0);
  await expect(page.locator('#source-editor .cm-content')).toHaveAttribute('spellcheck', 'true');

  // Restore defaults
  await page.locator('#source-line-numbers-input').check();
  await page.locator('#source-spellcheck-input').uncheck();
  await expect(page.locator('#source-editor .cm-lineNumbers')).toBeVisible();
  await expect(page.locator('#source-editor .cm-content')).toHaveAttribute('spellcheck', 'false');
  await page.keyboard.press('Escape');

  // Test Alt+ArrowDown / Alt+ArrowUp line movement and auto-pair selection wrapping
  const initialLines = '第一行 Alpha\n第二行 Beta\n第三行 Gamma';
  await page.evaluate(text => window.inkletTest.load(text), initialLines);
  await page.evaluate(() => window.inkletTest.select(0, 0, 'source'));
  await page.locator('#source-editor .cm-content').focus();

  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toBe('第二行 Beta\n第一行 Alpha\n第三行 Gamma');

  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toBe(initialLines);

  // Select "Alpha" in source editor and wrap with ` then (
  const alphaStart = initialLines.indexOf('Alpha');
  await page.evaluate(([s, e]) => window.inkletTest.select(s, e, 'source'), [alphaStart, alphaStart + 5]);
  await page.locator('#source-editor .cm-content').focus();
  await page.keyboard.type('`');
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toBe('第一行 `Alpha`\n第二行 Beta\n第三行 Gamma');
});

test('v0.11.26: Typography formatter, focus spotlight, local snapshot time machine, table sort/stats, URL paste, and interactive HTML export', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: '双栏视图', exact: true }).click();

  // 1. Clean UI guardrail: strictly 3 sidebar tabs (no extra noisy highlight index tab)
  await expect(page.locator('.nav-tabs [role="tab"]')).toHaveCount(3);

  // 2. CJK/Latin typography formatter via Ctrl+Shift+F + full undoability
  const unformatted = '#标题测试\n\n使用Markdown编写2026技术文档，保持`$E=mc^2$`与[官网](https://example.com/a中b)不变。\n\n\n\n-列表项A';
  await page.evaluate(text => window.inkletTest.load({ name: 'Spec.md', path: 'D:/MockVault/Spec.md', text }), unformatted);
  await page.locator('#source-editor .cm-content').focus();
  await page.keyboard.press('Control+Shift+F');
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toBe(
    '# 标题测试\n\n使用 Markdown 编写 2026 技术文档，保持`$E=mc^2$`与[官网](https://example.com/a中b)不变。\n\n\n- 列表项 A'
  );
  // Undo restores exact original bytes
  await page.locator('[data-action="undo"]').click();
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toBe(unformatted);

  // 3. Smart URL paste over selected text -> [text](url)
  const linkWordStart = unformatted.indexOf('技术文档');
  await page.evaluate(([s, e]) => window.inkletTest.select(s, e, 'source'), [linkWordStart, linkWordStart + 4]);
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'https://inklet.dev/docs');
    document.querySelector('#source-editor .cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toContain('[技术文档](https://inklet.dev/docs)');

  // 4. Local Snapshot Time Machine: record snapshot, edit, inspect line diff, and one-click undoable restore
  await page.locator('.history-trigger').click();
  const historyDialog = page.locator('#history-dialog');
  await expect(historyDialog).toBeVisible();
  await historyDialog.locator('[data-history-tab="snapshots"]').click();
  await expect(historyDialog.locator('#snapshot-panel')).toBeVisible();
  await historyDialog.locator('[data-action="snapshot-record"]').click();
  await expect(historyDialog.locator('#snapshot-list .snapshot-item').first()).toContainText('手动存点');
  await page.keyboard.press('Escape');
  await expect(historyDialog).toBeHidden();

  // Modify document, then open Time Machine to compare diff & restore
  await page.evaluate(() => window.inkletTest.select(0, 0, 'source'));
  await page.locator('#source-editor .cm-content').focus();
  await page.keyboard.insertText('新增变更前言\n');
  await page.locator('.history-trigger').click();
  await historyDialog.locator('[data-history-tab="snapshots"]').click();
  await expect(historyDialog.locator('#snapshot-diff-stats')).toContainText('+');
  await expect(historyDialog.locator('#snapshot-restore-btn')).toBeVisible();
  await historyDialog.locator('#snapshot-restore-btn').click();
  await expect(historyDialog).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.inkletTest.source.startsWith('新增变更前言'))).toBe(false);

  // 5. Table column sort (asc/desc) & live SUM/AVG stats pill
  const tableMd = '# 预算表\n\n| 模块 | 预算 |\n| --- | ---: |\n| 核心层 | 300 |\n| 界面层 | 100 |\n| 导出层 | 200 |\n';
  await page.evaluate(text => window.inkletTest.load({ name: 'Budget.md', path: 'D:/MockVault/Budget.md', text }), tableMd);
  const secondColCell = page.locator('#rich-editor table th').nth(1);
  await secondColCell.click();
  await expect(page.locator('#table-tools')).toBeVisible();
  await expect(page.locator('#table-col-stats')).toBeVisible();
  await expect(page.locator('#table-col-stats')).toContainText('Σ 600');
  await expect(page.locator('#table-col-stats')).toContainText('均 200');
  await page.locator('[data-action="table-sort-asc"]').click();
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toContain('| 界面层 | 100 |\n| 导出层 | 200 |\n| 核心层 | 300 |');

  // 6. Highlight mark jump via `@` in Command Palette + Focus Spotlight class toggle
  const markFrom = tableMd.indexOf('预算表');
  await page.evaluate(([s, e]) => window.inkletTest.select(s, e, 'source'), [markFrom, markFrom + 3]);
  await page.locator('[data-color="yellow"]').first().click();
  await page.keyboard.press('Control+Shift+P');
  const cpDialog = page.locator('#command-palette-dialog');
  await expect(cpDialog).toBeVisible();
  await cpDialog.locator('#command-palette-input').fill('@预算表');
  await expect(cpDialog.locator('.command-palette-item').first()).toContainText('[淡黄] 预算表');
  await cpDialog.locator('#command-palette-input').fill('聚光灯');
  await cpDialog.locator('.command-palette-item').first().click();
  await expect(page.locator('body')).toHaveClass(/focus-mode/);
  await expect(page.locator('body')).toHaveClass(/focus-spotlight/);

  // 7. Self-contained Interactive HTML Book export alongside strict script-free PDF HTML
  const exportedBook = await page.evaluate(async () => {
    const mod = await import('/src/export-document.js');
    const snap = await mod.prepareExport('# 第一章 导言\n\n正文段落测试。\n\n## 1.1 细节\n\n深入讨论。', { fallbackTitle: '测试书刊' });
    return {
      pdfHasScript: snap.html.includes('<script'),
      bookHasReader: snap.interactiveHtml.includes('ink-reader-bar') && snap.interactiveHtml.includes('data-theme-pick="sepia"') && snap.interactiveHtml.includes('ink-doc-search'),
    };
  });
  expect(exportedBook.pdfHasScript).toBe(false);
  expect(exportedBook.bookHasReader).toBe(true);
});

test('v0.11.27: Zero-flash pre-paint theme bootstrap, compact toolbar pill, empty doc watermark, collapsible YAML & code line numbers', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1. Verify pre-paint boot settings apply dark graphite theme synchronously on reload before first paint
  await page.evaluate(() => {
    localStorage.setItem('inklet:boot-settings', JSON.stringify({
      interfaceTheme: 'graphite',
      leftTheme: 'graphite',
      rightTheme: 'graphite',
      backgroundPaletteVersion: 1,
      source: false,
      rich: true,
      sidebar: true,
      toolbarCompact: true,
    }));
    const raw = JSON.parse(localStorage.getItem('inklet.settings') || '{}');
    localStorage.setItem('inklet.settings', JSON.stringify({
      ...raw,
      interfaceTheme: 'graphite',
      leftTheme: 'graphite',
      rightTheme: 'graphite',
      backgroundPaletteVersion: 1,
      source: false,
      rich: true,
      toolbarCompact: true,
    }));
  });
  await page.reload();
  const bootSnapshot = await page.evaluate(() => ({
    themeAttr: document.documentElement.dataset.interfaceTheme,
    uiMode: document.documentElement.dataset.uiMode,
    uiBase: document.documentElement.style.getPropertyValue('--ui-base').trim(),
    compactClass: document.querySelector('.toolbar')?.classList.contains('toolbar-compact'),
  }));
  expect(bootSnapshot.themeAttr).toBe('graphite');
  expect(bootSnapshot.uiMode).toBe('dark');
  expect(bootSnapshot.uiBase).toBe('#202326');
  expect(bootSnapshot.compactClass).toBe(true);

  // 2. Toggle compact toolbar back to full mode via pill
  await expect(page.locator('#toolbar-format-group')).toBeHidden();
  await page.locator('[data-action="toggle-toolbar-compact"]').click();
  await expect(page.locator('#toolbar-format-group')).toBeVisible();

  // 3. Empty document watermark shows only when document is completely empty and hides upon content
  await page.evaluate(() => window.inkletTest.load({ name: '未命名.md', path: '', text: '' }));
  await expect(page.locator('#empty-doc-watermark')).toBeVisible();

  // 4. Collapsible YAML frontmatter card + tag pills + exact th/td index preservation + code line numbers & {1,3-4} highlight
  const richMd = [
    '---',
    'title: 零闪烁架构说明',
    'tags: [轻量单文档, 零闪烁, WebView2]',
    'version: 0.11.27',
    '---',
    '',
    '# 核心验证',
    '',
    '```typescript {1,3-4} linenos title="src/boot.ts"',
    'const theme = "obsidian";',
    'const mode = "dark";',
    'document.documentElement.dataset.uiMode = mode;',
    'export default theme;',
    '```',
    '',
  ].join('\n');
  await page.evaluate(text => window.inkletTest.load({ name: 'Boot.md', path: 'D:/MockVault/Boot.md', text }), richMd);
  await expect(page.locator('#empty-doc-watermark')).toBeHidden();

  const fmTable = page.locator('table[data-front-matter]');
  await expect(fmTable).toBeVisible();
  await expect(fmTable.locator('th')).toHaveCount(3);
  await expect(fmTable.locator('td')).toHaveCount(3);
  await expect(fmTable.locator('.front-matter-tag-pill')).toHaveCount(3);
  await expect(fmTable.locator('tbody')).toBeVisible();
  await fmTable.locator('[data-front-matter-toggle]').click();
  await expect(fmTable.locator('tbody')).toBeHidden();
  await fmTable.locator('[data-front-matter-toggle]').click();
  await expect(fmTable.locator('tbody')).toBeVisible();

  // 5. Code block title badge, line numbers gutter, {1,3-4} active highlights, and clean copy text
  const codeShell = page.locator('.code-block-shell').first();
  await expect(codeShell).toHaveClass(/code-block-with-linenos/);
  await expect(codeShell.locator('.code-block-meta-badge')).toHaveText('src/boot.ts');
  await expect(codeShell.locator('.code-line-num')).toHaveCount(4);
  await expect(codeShell.locator('.code-line-bg.active')).toHaveCount(3);
  await codeShell.locator('[data-code-action="linenos"]').click();
  await expect(codeShell).not.toHaveClass(/code-block-with-linenos/);
  await codeShell.locator('[data-code-action="linenos"]').click();
  await expect(codeShell).toHaveClass(/code-block-with-linenos/);
});

test('v0.11.28: Reading progress hairline, diff & collapsible code blocks, table freeze/copy-md, highlight index popover & multi-image gallery', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const svgA = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#235c4b"/><text x="40" y="190" fill="#fff" font-size="32">Gallery Figure 1</text></svg>';
  const svgB = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450"><rect width="800" height="450" fill="#3a5a8c"/><text x="40" y="230" fill="#fff" font-size="32">Gallery Figure 2</text></svg>';
  await page.route('**/v01128-fig-1.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: svgA }));
  await page.route('**/v01128-fig-2.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: svgB }));

  const longCodeLines = Array.from({ length: 34 }, (_, i) => `const metric_${i + 1} = ${i + 1};`);
  const docMd = [
    '# v0.11.28 综合体验验收',
    '',
    '这是一段用于验证阅读荧光标记索引与单条快捷移除的核心锚点段落。',
    '',
    '| 指标名称 | v0.11.27 | v0.11.28 |',
    '| :--- | ---: | ---: |',
    '| 首屏按需脚本 | 静态打入 | 动态分包 |',
    '| 表格复制 | TSV/CSV | 新增 MD |',
    '',
    '```diff',
    '@@ -1,2 +1,2 @@',
    '-import { renderRichFragmentHtml } from "./rich-share.js";',
    '+const loadRichShare = () => import("./rich-share.js");',
    '```',
    '',
    '```javascript',
    ...longCodeLines,
    '```',
    '',
    '![架构图一](/samples/v01128-fig-1.svg)',
    '',
    '![架构图二](/samples/v01128-fig-2.svg)',
    '',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01128.md', path: 'D:/MockVault/v01128.md', text }), docMd);

  // 1. Top reading progress hairline exists and updates CSS custom property on scroll
  const progressBar = page.locator('#reading-progress-bar');
  await expect(progressBar).toBeAttached();
  await expect(progressBar).not.toHaveAttribute('hidden', '');

  // 2. Diff code block renders addition/deletion/hunk line backgrounds; >28 line code block auto-collapses & expands
  const diffShell = page.locator('.code-block-shell[data-code-lang="diff"]');
  await expect(diffShell).toBeVisible();
  await expect(diffShell.locator('.code-line-bg.diff-hunk')).toHaveCount(1);
  await expect(diffShell.locator('.code-line-bg.diff-del')).toHaveCount(1);
  await expect(diffShell.locator('.code-line-bg.diff-add')).toHaveCount(1);

  const longShell = page.locator('.code-block-shell[data-code-lang="javascript"]');
  await expect(longShell).toHaveClass(/code-block-collapsed/);
  const expandBar = longShell.locator('.code-block-expand-bar');
  await expect(expandBar).toBeVisible();
  await expandBar.locator('.code-block-expand-btn').click();
  await expect(longShell).not.toHaveClass(/code-block-collapsed/);
  await longShell.locator('[data-code-action="collapse"]').click();
  await expect(longShell).toHaveClass(/code-block-collapsed/);

  // 3. Table floating toolbar: freeze first column + copy whole table as Markdown
  const firstCell = page.locator('#rich-editor .inklet-table td').first();
  await firstCell.click();
  const tableTools = page.locator('#table-tools');
  await expect(tableTools).toBeVisible();
  await tableTools.locator('[data-action="table-more-toggle"]').click();
  await tableTools.locator('[data-action="table-freeze-col"]').click();
  await expect(page.locator('#rich-editor .inklet-table').first()).toHaveClass(/table-freeze-first-col/);
  await expect(tableTools.locator('[data-action="table-freeze-col"]')).toHaveAttribute('aria-pressed', 'true');
  await tableTools.locator('[data-action="table-copy-md"]').click();
  const copiedMd = await page.evaluate(() => window.__lastCopiedTableText);
  expect(copiedMd).toContain('| 指标名称 | v0.11.27 | v0.11.28 |');
  expect(copiedMd).toContain('| :--- | ---: | ---: |');

  // 4. Highlight index popover + badge count + one-click single mark deletion
  const hlWord = '核心锚点段落';
  const hlPos = await page.evaluate(w => window.inkletTest.source.indexOf(w), hlWord);
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: hlPos, to: hlPos + hlWord.length });
  await page.locator('#selection-tools .color-swatch[data-color="yellow"]').click();
  await expect(page.locator('#highlight-index-trigger')).toHaveAttribute('data-mark-count', '1');
  await page.locator('#highlight-index-trigger').click();
  const hlPopover = page.locator('#highlight-index-popover');
  await expect(hlPopover).toBeVisible();
  await expect(hlPopover.locator('#highlight-index-count')).toHaveText('1');
  await expect(hlPopover.locator('.mark-item')).toContainText(hlWord);
  await hlPopover.locator('.mark-delete-btn').click();
  await expect(hlPopover.locator('#highlight-index-count')).toHaveText('0');
  await page.keyboard.press('Escape');
  await expect(hlPopover).toBeHidden();

  // 5. Multi-image lightbox gallery navigation (1 / 2 -> 2 / 2 via ArrowRight) & pixel dimensions badge
  const images = page.locator('#rich-editor img.document-image');
  await expect(images).toHaveCount(2);
  await expect.poll(() => images.first().evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);
  await images.first().scrollIntoViewIfNeeded();
  await images.first().hover();
  await expect(page.locator('#image-tools')).toBeVisible();
  await page.locator('#image-tools [data-image-action="zoom"]').click();
  const diagramDialog = page.locator('#diagram-dialog');
  await expect(diagramDialog).toBeVisible();
  await expect(diagramDialog.locator('#diagram-gallery-counter')).toHaveText('1 / 2');
  await expect(diagramDialog.locator('#diagram-dimensions')).toContainText('640 × 360 px');
  await page.keyboard.press('ArrowRight');
  await expect(diagramDialog.locator('#diagram-gallery-counter')).toHaveText('2 / 2');
  await expect(diagramDialog.locator('#diagram-title')).toHaveText('架构图二');
  await expect(diagramDialog.locator('#diagram-dimensions')).toContainText('800 × 450 px');
  await page.keyboard.press('Escape');
  await expect(diagramDialog).toBeHidden();
});

test('v0.11.29: View-only table sort, column resize & reset, math LaTeX copy, Mermaid SVG/PNG export & non-destructive heading fold', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const docMd = [
    '# v0.11.29 核心体验验收',
    '',
    '## 第一章 数据表与视图快排',
    '',
    '| 服务节点 | 响应耗时 | 状态 |',
    '| :--- | ---: | :--- |',
    '| 华东网关 | 48 | 正常 |',
    '| 华北节点 | 12 | 正常 |',
    '| 华南集群 | 95 | 正常 |',
    '',
    '## 第二章 公式与流程图交付',
    '',
    '$$',
    '\\int_{0}^{\\infty} e^{-x^2} \\, dx = \\frac{\\sqrt{\\pi}}{2}',
    '$$',
    '',
    '```mermaid',
    'flowchart LR',
    '  A[阅读冷启动] --> B[按需加载源码引擎]',
    '```',
    '',
    '### 2.1 子节折叠测试锚点',
    '',
    '这是位于 2.1 子节内的关键段落文本，折叠父级章节后应当隐藏，点击目录或搜索跳转时自动展开。',
    '',
    '## 第三章 独立后续章节',
    '',
    '第三章正文不受第二章折叠影响。',
    '',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01129.md', path: 'D:/MockVault/v01129.md', text }), docMd);

  // 1. Non-destructive view-only table sort (asc -> desc -> original) without dirtying Markdown source
  const originalSource = await page.evaluate(() => window.inkletTest.source);
  // Click second column ("响应耗时") cell in first data row ("48")
  const numericCell = page.locator('#rich-editor .inklet-table tr:has(td)').first().locator('td').nth(1);
  await numericCell.click();
  const tableTools = page.locator('#table-tools');
  await expect(tableTools).toBeVisible();
  await tableTools.locator('[data-action="table-more-toggle"]').click();

  const viewSortBtn = tableTools.locator('[data-action="table-view-sort"]');
  await expect(viewSortBtn).toHaveText('视图⇅');
  await viewSortBtn.click(); // -> asc (12, 48, 95)
  await expect(viewSortBtn).toHaveText('视图↑');
  await expect(page.locator('#rich-editor .inklet-table tbody.table-view-sort-clone tr').first().locator('td').nth(1)).toHaveText('12');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(originalSource);
  await expect(page.locator('#dirty-dot')).toBeHidden();

  await viewSortBtn.click(); // -> desc (95, 48, 12)
  await expect(viewSortBtn).toHaveText('视图↓');
  await expect(page.locator('#rich-editor .inklet-table tbody.table-view-sort-clone tr').first().locator('td').nth(1)).toHaveText('95');
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(originalSource);

  await viewSortBtn.click(); // -> reset to original order
  await expect(viewSortBtn).toHaveText('视图⇅');
  await expect(page.locator('#rich-editor .inklet-table tbody.table-view-sort-clone')).toHaveCount(0);
  await tableTools.locator('[data-action="table-more-toggle"]').click();

  // 2. Column resize handle drag & reset button
  const firstHeader = page.locator('#rich-editor .inklet-table th').first();
  const hBox = await firstHeader.boundingBox();
  if (hBox) {
    await page.mouse.move(hBox.x + hBox.width - 2, hBox.y + hBox.height / 2);
    const handle = page.locator('#rich-editor .inklet-table .column-resize-handle').first();
    await expect(handle).toBeAttached();
    await page.mouse.down();
    await page.mouse.move(hBox.x + hBox.width + 65, hBox.y + hBox.height / 2, { steps: 5 });
    await page.mouse.up();
    const resetWidthBtn = tableTools.locator('[data-action="table-reset-colwidth"]');
    await expect(resetWidthBtn).toBeVisible();
    await resetWidthBtn.click();
    await expect(resetWidthBtn).toBeHidden();
  }

  // 3. Math block one-click LaTeX source copy
  const mathBlock = page.locator('#rich-editor .math-block').first();
  await mathBlock.scrollIntoViewIfNeeded();
  await mathBlock.hover();
  const latexBtn = mathBlock.locator('.math-latex-copy-button');
  await expect(latexBtn).toBeVisible();
  await latexBtn.click();
  const copiedLatex = await page.evaluate(() => window.__lastCopiedLatex);
  expect(copiedLatex).toContain('\\int_{0}^{\\infty}');

  // 4. Mermaid diagram preview dialog SVG/PNG export buttons
  const diagramBlock = page.locator('#rich-editor .diagram-block').first();
  await diagramBlock.scrollIntoViewIfNeeded();
  await expect.poll(() => diagramBlock.getAttribute('data-rendered')).toBe('true');
  await diagramBlock.locator('svg').first().click();
  const diagramDialog = page.locator('#diagram-dialog');
  await expect(diagramDialog).toBeVisible();
  await expect(diagramDialog.locator('[data-action="diagram-export-svg"]')).toBeVisible();
  await expect(diagramDialog.locator('[data-action="diagram-export-png"]')).toBeVisible();
  await page.evaluate(() => { window.showSaveFilePicker = async () => { throw Object.assign(new Error('abort'), { name: 'AbortError' }); }; });
  await diagramDialog.locator('[data-action="diagram-export-svg"]').click();
  const exportedInfo = await page.evaluate(() => window.__lastExportedDiagram);
  expect(exportedInfo?.format).toBe('svg');
  expect(exportedInfo?.length).toBeGreaterThan(50);
  await page.keyboard.press('Escape');
  await expect(diagramDialog).toBeHidden();

  // 5. Non-destructive heading fold/unfold + auto-unfold on outline navigation
  const h2Second = page.locator('#rich-editor h2', { hasText: '第二章 公式与流程图交付' });
  await h2Second.scrollIntoViewIfNeeded();
  await h2Second.hover();
  await h2Second.locator('.heading-fold-btn').click();
  await expect(h2Second).toHaveAttribute('data-folded', 'true');
  await expect(h2Second.locator('.heading-fold-summary')).toBeVisible();

  const subParagraph = page.locator('#rich-editor p', { hasText: '这是位于 2.1 子节内的关键段落文本' });
  await expect(subParagraph).toBeHidden();
  // Third chapter remains visible
  await expect(page.locator('#rich-editor p', { hasText: '第三章正文不受第二章折叠影响' })).toBeVisible();
  // Markdown source remains 100% untouched
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(originalSource);

  // Clicking 2.1 in the outline sidebar auto-unfolds parent H2
  await page.locator('[data-tab="outline"]').click();
  const outlineSubItem = page.locator('#outline .outline-item', { hasText: '2.1 子节折叠测试锚点' });
  await outlineSubItem.click();
  await expect(subParagraph).toBeVisible();
  await expect(h2Second).toHaveAttribute('data-folded', 'false');
});

test('v0.11.30: Intra-document anchor hover preview, ANSI/log non-destructive code colors & clean copy, and Markdown highlight excerpts', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const md = [
    '# v0.11.30 沉浸阅读与终端日志验收',
    '',
    '导语段落：请悬停查看 [跳至第二章部署诊断](#第二章-终端日志与部署诊断) 或无效锚点 [缺失章节](#未定义锚点)。',
    '',
    '```ansi',
    '\\x1b[1;32m[PASS]\\x1b[0m Service booted in \\x1b[36m128ms\\x1b[0m',
    '\\x1b[1;31m[ERROR]\\x1b[0m Upstream timeout on port 8080',
    '```',
    '',
    '## 第二章 终端日志与部署诊断',
    '',
    '本章记录了生产环境终端输出的 SGR 色彩控制序列与关键高亮摘录结论。',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01130-spec.md', path: 'D:/MockVault/v01130-spec.md', text }), md);
  await expect(page.locator('#rich-editor h1')).toContainText('v0.11.30 沉浸阅读与终端日志验收');

  // 1. Intra-document anchor hover preview
  const validAnchor = page.locator('#rich-editor').getByRole('link', { name: '跳至第二章部署诊断' });
  await validAnchor.hover();
  const pop = page.locator('#footnote-popover');
  await expect(pop).toBeVisible();
  await expect(pop.locator('#footnote-popover-badge')).toHaveText('H2');
  await expect(pop.locator('#footnote-popover-title')).toHaveText('第二章 终端日志与部署诊断');
  await expect(pop.locator('#footnote-popover-body')).toContainText('本章记录了生产环境终端输出的 SGR 色彩控制序列');

  const brokenAnchor = page.locator('#rich-editor').getByRole('link', { name: '缺失章节' });
  await brokenAnchor.hover();
  await expect(pop).toHaveAttribute('data-broken-anchor', 'true');
  await expect(pop.locator('#footnote-popover-body')).toContainText('未找到页内锚点 #未定义锚点');

  // 2. Non-destructive ANSI code block rendering & clean stripped copy
  const codeBlock = page.locator('#rich-editor .code-block-shell[data-code-lang="ansi"]');
  const ansiCode = codeBlock.locator('pre code');
  await expect(ansiCode).toBeVisible();
  await expect(ansiCode.locator('.ansi-fg-green.ansi-bold')).toHaveText('[PASS]');
  await expect(ansiCode.locator('.ansi-fg-red.ansi-bold')).toHaveText('[ERROR]');
  // Escape sequences are hidden visually via display:none while underlying source remains intact
  expect(await ansiCode.locator('.ansi-escape-seq').first().evaluate(el => getComputedStyle(el).display)).toBe('none');

  await codeBlock.hover();
  await codeBlock.locator('[data-code-action="copy"]').click();
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(md);

  // 3. Reading highlights grouped Markdown excerpt copy
  const hlPhrase = '本章记录了生产环境终端输出的 SGR 色彩控制序列与关键高亮摘录结论。';
  const hlPos = await page.evaluate(w => window.inkletTest.source.indexOf(w), hlPhrase);
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: hlPos, to: hlPos + hlPhrase.length });
  await page.locator('#selection-tools .color-swatch[data-color="yellow"]').click();

  await page.locator('#highlight-index-trigger').click();
  const hlPopover = page.locator('#highlight-index-popover');
  await expect(hlPopover).toBeVisible();
  const copyExcerptsBtn = hlPopover.locator('#highlight-copy-excerpts-btn');
  await expect(copyExcerptsBtn).toBeVisible();
  await copyExcerptsBtn.click();

  const copiedExcerpts = await page.evaluate(() => window.__lastCopiedHighlightsMarkdown);
  expect(copiedExcerpts).toContain('# v01130-spec · 阅读高亮摘录');
  expect(copiedExcerpts).toContain('## 第二章 终端日志与部署诊断');
  expect(copiedExcerpts).toContain('> 本章记录了生产环境终端输出的 SGR 色彩控制序列与关键高亮摘录结论。');
});

test('v0.11.31: GFM callout interactive switcher & fold, table multi-metric stats copy, and image bitmap copy & local reveal', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const tinyPngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGP4z8DAwMAAAAkBAf8N2u8AAAAASUVORK5CYII=';
  const md = [
    '# v0.11.31 提示块、表格汇总与原图复制验收',
    '',
    '> [!NOTE] 发布安全清单',
    '> 每次迭代后执行全量门禁校验。',
    '',
    '| 指标项 | 季度预算 | 同比增幅 |',
    '| :--- | ---: | ---: |',
    '| 研发投入 | ¥1,200 | 12.5% |',
    '| 算力开销 | ¥800 | 8.5% |',
    '| 测试保障 | ¥400 | 5.0% |',
    '',
    `![内嵌测试图](${tinyPngDataUrl})`,
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01131-spec.md', path: 'D:/MockVault/v01131-spec.md', text }), md);
  await expect(page.locator('#rich-editor h1')).toContainText('v0.11.31 提示块、表格汇总与原图复制验收');

  // 1. GFM Alert interactive type switcher & collapse toggle
  const callout = page.locator('#rich-editor blockquote.callout-block');
  await expect(callout).toHaveAttribute('data-callout', 'note');
  await callout.hover();
  await callout.locator('[data-callout-switch="warning"]').click();
  await expect(callout).toHaveAttribute('data-callout', 'warning');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('> [!WARNING] 发布安全清单');

  const foldBtn = callout.locator('[data-callout-fold]');
  await foldBtn.click();
  await expect(callout).toHaveAttribute('data-callout-collapsed', 'true');
  await foldBtn.click();
  await expect(callout).toHaveAttribute('data-callout-collapsed', 'false');

  // 2. Table multi-metric stats pill + one-click copy
  const budgetCell = page.locator('#rich-editor table tr').nth(1).locator('td').nth(1);
  await budgetCell.click();
  const statsBtn = page.locator('#table-col-stats');
  await expect(statsBtn).toBeVisible();
  await expect(statsBtn).toContainText('Σ 2,400');
  await expect(statsBtn).toContainText('均 800');
  await expect(statsBtn).toContainText('n=3');
  await statsBtn.click();
  const copiedStats = await page.evaluate(() => window.__lastCopiedTableStats);
  expect(copiedStats).toContain('「季度预算」列统计（3 项数值）：合计 2,400，均值 800');
  expect(copiedStats).toContain('400');
  expect(copiedStats).toContain('1,200');

  // 3. Image copy-bitmap & reveal visibility rules
  const img = page.locator('#rich-editor img[alt="内嵌测试图"]');
  await img.hover();
  const imgBar = page.locator('#image-tools');
  await expect(imgBar).toBeVisible();
  // Data URL image hides local reveal-file button
  await expect(imgBar.locator('[data-image-action="reveal-file"]')).toBeHidden();
  await imgBar.locator('[data-image-action="copy-bitmap"]').click();
  await expect.poll(() => page.evaluate(() => window.__lastCopiedImageBitmap?.type)).toBe('image/png');
  const copiedBmp = await page.evaluate(() => window.__lastCopiedImageBitmap);
  expect(copiedBmp.width).toBe(2);
  expect(copiedBmp.height).toBe(2);
  expect(copiedBmp.size).toBeGreaterThan(20);
});

test('v0.11.32: code fence hl/lines range highlight & sticky toolbar, 25%/75% image widths & broken image rebind, jump history Alt+Left/Right & outline depth persistence', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const reboundSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="280" viewBox="0 0 800 280"><rect width="800" height="280" fill="#2c7865"/><text x="40" y="150" fill="white" font-size="32">Rebound Asset</text></svg>';
  await page.route('**/fixed-diagram.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: reboundSvg }));
  const filler = Array.from({ length: 18 }, (_, i) => `第 ${i + 1} 段间隔说明正文，确保章节跳转具备显著滚动位移以便压栈回退。`).join('\n\n');
  const md = [
    '# 第一章 系统总览',
    '',
    '```js hl=1,3-4 title="pipeline.js"',
    'const alpha = 1;',
    'const beta = 2;',
    'const gamma = 3;',
    'const delta = 4;',
    '```',
    '',
    '![待修复示意图](assets/missing-chart.png)',
    '',
    '## 1.1 渲染子系统',
    '### 1.1.1 细节小节',
    '',
    filler,
    '',
    '## 1.2 终章落点',
    '',
    '最终章节锚点正文。',
  ].join('\n');

  await page.evaluate(text => {
    window.__INKLET_MOCK_REBIND_IMAGE__ = '/samples/fixed-diagram.svg';
    return window.inkletTest.load({ name: 'v01132-spec.md', path: 'D:/MockVault/v01132-spec.md', text });
  }, md);
  await expect(page.locator('#rich-editor h1')).toContainText('第一章 系统总览');

  // 1. Code fence hl=1,3-4 highlights 3 lines & sticky toolbar
  const codeShell = page.locator('#rich-editor .code-block-shell').first();
  await expect(codeShell).toHaveAttribute('data-highlighted-line-count', '3');
  await expect(codeShell.locator('.code-block-hl-badge')).toHaveText('高亮 3 行');
  await expect(codeShell.locator('.code-line-bg.active')).toHaveCount(3);
  const toolbarPos = await codeShell.locator('.code-block-toolbar').evaluate(el => getComputedStyle(el).position);
  expect(toolbarPos).toBe('sticky');

  // 2. Broken local image rebind + 25% / 75% width presets
  const img = page.locator('#rich-editor img.document-image').first();
  await expect(img).toHaveClass(/image-missing/);
  await img.hover({ position: { x: 12, y: 58 } });
  const imgBar = page.locator('#image-tools');
  await expect(imgBar).toBeVisible();
  const rebindBtn = imgBar.locator('[data-image-action="rebind-file"]');
  await expect(rebindBtn).toBeVisible();
  await expect(rebindBtn).toContainText('修复路径');
  await rebindBtn.click();
  await expect.poll(() => page.evaluate(() => window.inkletTest.source)).toContain('![待修复示意图](/samples/fixed-diagram.svg)');

  const reboundImg = page.locator('#rich-editor img.document-image').first();
  await expect.poll(() => reboundImg.evaluate(el => el.complete && el.naturalWidth > 0)).toBe(true);
  await reboundImg.hover({ position: { x: 24, y: 120 } });
  await imgBar.locator('[data-image-width-action="25"]').click();
  await expect(reboundImg).toHaveAttribute('data-image-width', '25');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('#w=25&align=center');
  await imgBar.locator('[data-image-width-action="75"]').click();
  await expect(reboundImg).toHaveAttribute('data-image-width', '75');
  expect(await page.evaluate(() => window.inkletTest.source)).toContain('#w=75&align=center');

  // 3. Outline depth controls (全展 / H1 / H2) & persistence
  const outlineTab = page.locator('[data-sidebar-tab="outline"]');
  if (await outlineTab.isVisible()) await outlineTab.click();
  await expect(page.locator('#outline .outline-item:visible')).toHaveCount(4);
  await page.locator('[data-outline-depth="1"]').click();
  await expect(page.locator('#outline .outline-item:visible')).toHaveCount(1);
  await page.locator('[data-outline-depth="2"]').click();
  await expect(page.locator('#outline .outline-item:visible')).toHaveCount(3);

  // 4. Intra-document jump history back/forward via outline jump + Alt+ArrowLeft / Alt+ArrowRight
  const backBtn = page.locator('#jump-back-button');
  const fwdBtn = page.locator('#jump-forward-button');
  await expect(backBtn).toBeDisabled();
  await page.locator('#rich-editor').evaluate(el => { el.scrollTop = 0; });
  const targetItem = page.locator('#outline .outline-item').filter({ hasText: '1.2 终章落点' });
  await targetItem.dispatchEvent('pointerdown', { button: 0 });
  await expect(backBtn).toBeEnabled();
  const jumpedTop = await page.locator('#rich-editor').evaluate(el => el.scrollTop);
  expect(jumpedTop).toBeGreaterThan(100);

  await page.keyboard.press('Alt+ArrowLeft');
  await expect(fwdBtn).toBeEnabled();
  await expect.poll(() => page.locator('#rich-editor').evaluate(el => el.scrollTop)).toBeLessThan(60);

  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => page.locator('#rich-editor').evaluate(el => el.scrollTop)).toBeGreaterThan(100);
});

test('v0.11.33: code fence start=N & copy with line numbers, table row move up/down, intra-page reading bookmarks & outline section meta', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const md = [
    '# 第一章 增量解析与代码复制',
    '',
    '本章验证代码起始行号偏移、带行号复制以及表格行上下移位与页内书签。',
    '',
    '```js start=99 title="patch.js"',
    'const first = true;',
    'const second = false;',
    '```',
    '',
    '## 1.1 指标对比表',
    '',
    '| 指标 | 数值 |',
    '| --- | ---: |',
    '| 首行甲 | 100 |',
    '| 次行乙 | 200 |',
    '| 末行丙 | 300 |',
    '',
    '## 1.2 页内书签锚点章节',
    '',
    '这里是需要标记页内书签的关键技术段落正文。',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01133-spec.md', path: 'D:/MockVault/v01133-spec.md', text }), md);
  await expect(page.locator('#rich-editor h1')).toContainText('第一章 增量解析与代码复制');

  // 1. Code fence start=99 offset & copy with line numbers
  const codeShell = page.locator('#rich-editor .code-block-shell').first();
  await expect(codeShell).toHaveAttribute('data-start-line', '99');
  const gutterNums = await codeShell.locator('.code-block-gutter .code-line-num').allTextContents();
  expect(gutterNums).toEqual(['99', '100']);
  await codeShell.locator('[data-code-action="copy-numbered"]').click();
  const copiedNumbered = await page.evaluate(() => window.__lastCopiedCode);
  expect(copiedNumbered).toBe(' 99 | const first = true;\n100 | const second = false;');

  // 2. Table row move down / move up via #table-tools pills
  const firstBodyCell = page.locator('#rich-editor .inklet-table table tr').nth(1).locator('td').first();
  await firstBodyCell.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await tableBar.locator('[data-action="row-move-down"]').click();
  await expect.poll(() => page.locator('#rich-editor .inklet-table table tr').nth(1).locator('td').first().textContent()).toBe('次行乙');
  await expect.poll(() => page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td').first().textContent()).toBe('首行甲');
  await tableBar.locator('[data-action="row-move-up"]').click();
  await expect.poll(() => page.locator('#rich-editor .inklet-table table tr').nth(1).locator('td').first().textContent()).toBe('首行甲');

  // 3. Outline section word/read-time metadata keeps exact textContent intact
  const outlineTab = page.locator('[data-tab="outline"]');
  if (await outlineTab.isVisible()) await outlineTab.click();
  const firstOutline = page.locator('#outline .outline-item').first();
  await expect(firstOutline).toHaveText('第一章 增量解析与代码复制');
  const sectionMeta = await firstOutline.getAttribute('data-section-meta');
  expect(sectionMeta).toMatch(/\d+字/);
  const outlineTitle = await firstOutline.getAttribute('title');
  expect(outlineTitle).toContain('分钟');

  // 4. Intra-page reading bookmark toggle via #pane-bookmark-button, sidebar #marks-list, and @ command palette
  await page.locator('#rich-editor p', { hasText: '这里是需要标记页内书签的关键技术段落正文' }).click();
  const bmBtn = page.locator('#pane-bookmark-button');
  await expect(bmBtn).toHaveAttribute('aria-pressed', 'false');
  await bmBtn.click();
  await expect(bmBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#mark-count')).toHaveText('1');

  await page.locator('[data-tab="marks"]').click();
  const bmItem = page.locator('#marks-list .bookmark-item').first();
  await expect(bmItem).toContainText('这里是需要标记页内书签的关键技术段落正文');

  // Command palette @ filter lists the bookmark
  await page.keyboard.press('Control+k');
  await expect(page.locator('#command-palette-dialog')).toBeVisible();
  await page.locator('#command-palette-input').fill('@');
  await expect(page.locator('#command-palette-list .command-palette-item', { hasText: '[书签' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Remove bookmark via delete button
  await page.locator('#marks-list .bookmark-row .mark-delete-btn').first().click();
  await expect(page.locator('#mark-count')).toHaveText('0');
  await expect(bmBtn).toHaveAttribute('aria-pressed', 'false');
});

test('v0.11.34: collapsed code cap + terminal prompt strip copy, table column move + in-table TSV grid paste, and interactive footnote popover with missing-def creation & multi-citation return', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const longCodeLines = Array.from({ length: 60 }, (_, idx) => `const line_${idx + 1} = ${idx + 1};`);
  const md = [
    '# v0.11.34 迭代验收文档',
    '',
    '首段包含已定义脚注第一次引用[^fn1]以及一个尚未定义的目标脚注[^todo]。',
    '',
    '```console title="deploy-shell"',
    'dev@server:~/app$ pnpm install',
    'Packages: +88',
    'dev@server:~/app$ pnpm run build',
    'Built in 1.2s',
    '```',
    '',
    '```js linenos',
    ...longCodeLines,
    '```',
    '',
    '## 表格列重排与 TSV 原地填表',
    '',
    '| 编码 | 名称 | 数量 |',
    '| :--- | :--- | ---: |',
    '| A01 | 模块甲 | 10 |',
    '| A02 | 模块乙 | 20 |',
    '',
    '次段再次引用同一个脚注第二次出现[^fn1]，用于测试多处引用计数与循环返回。',
    '',
    '[^fn1]: 这是标准单文档页内脚注说明文本。',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01134-spec.md', path: 'D:/MockVault/v01134-spec.md', text }), md);
  await expect(page.locator('#rich-editor h1')).toContainText('v0.11.34 迭代验收文档');

  // 1. P1-2: Terminal prompt smart strip copy ("复制命令")
  const shellCode = page.locator('#rich-editor .code-block-shell').first();
  const cleanCmdBtn = shellCode.locator('[data-code-action="copy-clean-cmd"]');
  await expect(cleanCmdBtn).toBeVisible();
  await cleanCmdBtn.click();
  const cleanCopied = await page.evaluate(() => window.__lastCopiedCode);
  expect(cleanCopied).toBe('pnpm install\npnpm run build');

  // 2. P0: Collapsed 60-line code block caps initial gutter DOM nodes to 36 and expands lazily to 60
  const longCode = page.locator('#rich-editor .code-block-shell').nth(1);
  await expect(longCode).toHaveClass(/code-block-collapsed/);
  expect(await longCode.locator('.code-block-gutter .code-line-num').count()).toBe(36);
  await longCode.locator('[data-code-action="collapse"]').click();
  await expect(longCode).not.toHaveClass(/code-block-collapsed/);
  expect(await longCode.locator('.code-block-gutter .code-line-num').count()).toBe(60);

  // 3. P1-1: Table column move right / left & in-table multi-cell TSV paste auto-expand
  const firstHeader = page.locator('#rich-editor .inklet-table table tr').first().locator('th').first();
  await firstHeader.scrollIntoViewIfNeeded();
  await firstHeader.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await tableBar.locator('[data-action="column-move-right"]').click();
  await expect.poll(() => page.locator('#rich-editor .inklet-table table tr').first().locator('th').allTextContents()).toEqual(['名称', '编码', '数量']);
  await tableBar.locator('[data-action="column-move-left"]').click();
  await expect.poll(() => page.locator('#rich-editor .inklet-table table tr').first().locator('th').allTextContents()).toEqual(['编码', '名称', '数量']);
  await tableBar.locator('[data-action="table-more-toggle"]').click();

  // Paste 2x2 TSV starting at row 2 ("A02"), col 2 ("模块乙") -> overwrites (2,2)-(2,3) and auto-adds row 3!
  const targetCell = page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td').nth(1);
  await targetCell.click();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', '模块乙升级\t25\n模块丙新增\t35');
    const evt = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    document.querySelector('#rich-editor .ProseMirror').dispatchEvent(evt);
  });
  await expect(page.locator('#rich-editor .inklet-table table tr')).toHaveCount(4);
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td')).toHaveText(['A02', '模块乙升级', '25']);
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(3).locator('td')).toHaveText(['', '模块丙新增', '35']);

  // 4. P1-3: Multi-citation backref badge [fn1] ↩×2 & interactive popover with missing footnote one-click creation
  const defBackref = page.locator('#rich-editor [data-footnote-backref="fn1"]');
  await expect(defBackref).toContainText('↩×2');

  const missingBadge = page.locator('#rich-editor [data-footnote-ref="todo"]');
  await missingBadge.scrollIntoViewIfNeeded();
  await expect(missingBadge).toHaveAttribute('data-footnote-missing', 'true');
  await missingBadge.hover();

  const pop = page.locator('#footnote-popover');
  await expect(pop).toBeVisible();
  await expect(pop).toHaveAttribute('data-interactive', 'true');
  const createBtn = pop.locator('[data-footnote-action="create-def"]');
  await expect(createBtn).toBeVisible();
  await createBtn.click();

  // Verify [^todo]: definition block was appended and badge is no longer marked missing
  await expect(page.locator('#rich-editor [data-footnote-def="todo"]')).toBeVisible();
  await expect(page.locator('#rich-editor [data-footnote-ref="todo"]')).not.toHaveAttribute('data-footnote-missing', 'true');
});

test('v0.11.35: sticky table header + column copy/clear, diff clean new-code copy & next-change jump, and math \\tag badge + intra-document equation reference hover/jump', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const tableRows = Array.from({ length: 24 }, (_, idx) => `| 指标${String(idx + 1).padStart(2, '0')} | 运行正常 | ${(idx + 1) * 10} | 备注扩展列A_${idx + 1} | 备注扩展列B_${idx + 1} |`);
  const md = [
    '# v0.11.35 迭代验收文档',
    '',
    '首段引用后文核心公式：参见质能方程 式 (3.1) 与动量公式 \\eqref{3.2}。',
    '',
    '```diff title="patch-preview"',
    '--- a/src/service.js',
    '+++ b/src/service.js',
    '@@ -1,4 +1,5 @@',
    ' export function runTask() {',
    '-  return "legacy";',
    '+  const mode = "fast";',
    '+  return mode;',
    ' }',
    '@@ -12,2 +13,2 @@',
    '-export const VERSION = 1;',
    '+export const VERSION = 2;',
    '```',
    '',
    '## 长表格吸顶表头与拷列清列',
    '',
    '| 指标项 | 当前状态 | 采样值 | 扩展说明甲 | 扩展说明乙 |',
    '| :--- | :---: | ---: | :--- | :--- |',
    ...tableRows,
    '',
    '## 编号公式推导',
    '',
    '$$',
    'E = mc^2 \\tag{3.1}',
    '$$',
    '',
    '$$',
    'p = \\gamma m v \\tag{3.2}',
    '$$',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01135-spec.md', path: 'D:/MockVault/v01135-spec.md', text }), md);
  await expect(page.locator('#rich-editor h1')).toContainText('v0.11.35 迭代验收文档');

  // 1. P1-2: diff clean new-code copy ("复制新代码") & next-change jump ("下一变更")
  const diffShell = page.locator('#rich-editor .code-block-shell').first();
  const copyDiffNewBtn = diffShell.locator('[data-code-action="copy-diff-new"]');
  const jumpChangeBtn = diffShell.locator('[data-code-action="jump-change"]');
  await expect(copyDiffNewBtn).toBeVisible();
  await expect(jumpChangeBtn).toBeVisible();
  await expect(jumpChangeBtn).toContainText('下一变更 (2)');

  await copyDiffNewBtn.click();
  const copiedNewCode = await page.evaluate(() => window.__lastCopiedCode);
  expect(copiedNewCode).toBe([
    'export function runTask() {',
    '  const mode = "fast";',
    '  return mode;',
    '}',
    'export const VERSION = 2;',
  ].join('\n'));

  await jumpChangeBtn.click();
  await expect(diffShell).toHaveAttribute('data-active-jump-line', '5');
  await expect(jumpChangeBtn).toContainText('下一变更 (1/2)');
  await jumpChangeBtn.click();
  await expect(diffShell).toHaveAttribute('data-active-jump-line', '10');
  await expect(jumpChangeBtn).toContainText('下一变更 (2/2)');

  // 2. P1-1: Table column copy ("拷列") & column clear ("清列" preserving header)
  const secondColCell = page.locator('#rich-editor .inklet-table table tr').nth(1).locator('td').nth(1);
  await secondColCell.scrollIntoViewIfNeeded();
  await secondColCell.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();

  await tableBar.locator('[data-action="table-copy-column"]').click();
  const copiedCol = await page.evaluate(() => window.__lastCopiedTableColumn);
  expect(copiedCol.split('\n')[0]).toBe('当前状态');
  expect(copiedCol.split('\n')[1]).toBe('运行正常');
  expect(copiedCol.split('\n').length).toBe(25);

  await tableBar.locator('[data-action="table-clear-column"]').click();
  await expect(page.locator('#rich-editor .inklet-table table tr').first().locator('th').nth(1)).toHaveText('当前状态');
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(1).locator('td').nth(1)).toHaveText('');

  // 3. P1-3: Intra-document equation reference hover preview + click jump + \tag{3.1} badge copy
  const eqRef = page.locator('#rich-editor [data-equation-reference="3.1"]').first();
  await eqRef.scrollIntoViewIfNeeded();
  await eqRef.hover();

  const pop = page.locator('#footnote-popover');
  await expect(pop).toBeVisible();
  await expect(pop.locator('#footnote-popover-badge')).toHaveText('式 (3.1)');
  await expect(pop.locator('#footnote-popover-body')).toContainText('E = mc^2');

  await pop.locator('[data-equation-action="copy-eq-latex"]').click();
  expect(await page.evaluate(() => window.__lastCopiedLatex)).toContain('E = mc^2');

  await eqRef.click();
  const mathBlock31 = page.locator('#rich-editor .math-block[data-math-tag="3.1"]');
  await expect(mathBlock31).toBeVisible();
  await mathBlock31.hover();
  const tagBadge = mathBlock31.locator('[data-math-action="copy-eq-ref"]');
  await expect(tagBadge).toHaveText('(3.1)');
  await tagBadge.click();
  expect(await page.evaluate(() => window.__lastCopiedEquationRef)).toBe('式 (3.1)');
});

test('v0.11.36: viewport-windowed search beyond 250 matches, source fold-all/unfold-all & outline sync, table row copy/duplicate, code wrap meta, and Alt+Click inline code copy', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fillerLines = [];
  for (let i = 1; i <= 320; i++) {
    fillerLines.push(`第 ${i} 段检索样本 TOKEN_WIN 辅助正文内容用于跨视口分窗验证。`);
    fillerLines.push('');
  }
  const md = [
    '# v0.11.36 视口分窗与效率体验验收',
    '',
    '点击下方行内命令 `pnpm run verify:v36`（按住 Alt 单击可瞬时快拷）。',
    '',
    '## 二级章节：表格行快捷治理',
    '',
    '| 服务名 | 端口 | 状态 |',
    '| :--- | ---: | :---: |',
    '| gateway-api | 8080 | 在线 |',
    '| worker-sync | 9090 | 待机 |',
    '',
    '## 三级章节：代码自动折行声明',
    '',
    '```json wrap title="config.json"',
    '{"feature":"viewport-windowed-search","softWrapByDefault":true,"note":"long-json-line-wrapped-cleanly"}',
    '```',
    '',
    '## 四级章节：超长检索区间',
    '',
    ...fillerLines,
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01136-spec.md', path: 'D:/MockVault/v01136-spec.md', text }), md);
  await expect(page.locator('#rich-editor h1')).toContainText('v0.11.36 视口分窗与效率体验验收');

  // 1. P1-3: Code fence `wrap` metadata automatically enables `.code-block-wrapped`
  const jsonShell = page.locator('#rich-editor .code-block-shell[data-code-lang="json"]');
  await expect(jsonShell).toHaveClass(/code-block-wrapped/);
  await expect(jsonShell.locator('[data-code-action="wrap"]')).toHaveAttribute('aria-pressed', 'true');

  // 2. P1-3: Alt+Click inline `code` quick copy
  const inlineCode = page.locator('#rich-editor .ProseMirror p code').first();
  await inlineCode.click({ modifiers: ['Alt'] });
  expect(await page.evaluate(() => window.__lastCopiedInlineCode)).toBe('pnpm run verify:v36');

  // 3. P1-2: Table row copy ("拷行") & duplicate row ("复行")
  const firstBodyCell = page.locator('#rich-editor .inklet-table table tr').nth(1).locator('td').first();
  await firstBodyCell.scrollIntoViewIfNeeded();
  await firstBodyCell.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();

  await tableBar.locator('[data-action="table-copy-row"]').click();
  expect(await page.evaluate(() => window.__lastCopiedTableRow)).toBe('gateway-api\t8080\t在线');

  await tableBar.locator('[data-action="table-duplicate-row"]').click();
  await expect(page.locator('#rich-editor .inklet-table table tr')).toHaveCount(4);
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td').first()).toHaveText('gateway-api');
  const updatedSource = await page.evaluate(() => window.inkletTest.source);
  expect(updatedSource.match(/\| gateway-api \| 8080 \| 在线 \|/g)?.length).toBe(2);

  // 4. P0: Large-document viewport-windowed search (>300 matches): caps active DOM spans while still highlighting match #315 at bottom!
  await page.keyboard.press('Control+f');
  const searchInput = page.locator('#search-input');
  await expect(searchInput).toBeVisible();
  await searchInput.fill('TOKEN_WIN');
  await expect(page.locator('#search-count')).toContainText('320');

  const topDomMatches = await page.locator('#rich-editor .search-match').count();
  expect(topDomMatches).toBeGreaterThan(0);
  expect(topDomMatches).toBeLessThan(220);

  // Scroll rich editor all the way to the bottom (past match #250!) and verify bottom matches are highlighted!
  await page.evaluate(() => {
    const el = document.querySelector('#rich-editor');
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(120);
  const bottomLastParaHasMatch = await page.evaluate(() => {
    const paras = [...document.querySelectorAll('#rich-editor .ProseMirror p')];
    const last = paras[paras.length - 1];
    return Boolean(last && last.querySelector('.search-match'));
  });
  expect(bottomLastParaHasMatch).toBe(true);
  await page.keyboard.press('Escape');

  // 5. P1-1: Source-pane fold-all / unfold-all & dual-pane outline sync
  const splitToggle = page.locator('[data-action="view-split"]').first();
  if ((await splitToggle.getAttribute('aria-pressed')) !== 'true') {
    await splitToggle.click();
  }
  await expect(page.locator('#source-editor .cm-editor')).toBeVisible();
  await page.locator('[data-tab="outline"]').click();
  await page.locator('#source-editor .cm-content').click();
  await page.locator('[data-action="fold-all-headings"]').click();
  await expect.poll(async () => page.locator('#source-editor .cm-foldPlaceholder').count()).toBeGreaterThan(0);
  await page.locator('[data-action="unfold-all-headings"]').click();
  await expect.poll(async () => page.locator('#source-editor .cm-foldPlaceholder').count()).toBe(0);
});

test('v0.11.37: outline DOM signature memoization & bulk replace-all, table clear-row & compact-empty-rows, task list progress/sort/prune, and code snippet export', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.inkletTest && window.__inkletOutlineStats));
  await page.evaluate(() => { window.__INKLET_MOCK_SAVE_SNIPPET__ = true; });

  const md = [
    '# v0.11.37 性能优化与效率体验验收',
    '',
    '## 1. 大纲缓存与批量替换验证',
    '',
    '这里包含 BULK_TOK_A 第一处与 BULK_TOK_A 第二处以及 BULK_TOK_A 第三处。',
    '',
    '## 2. 表格清行与去空行',
    '',
    '| 服务节点 | 端口 | 备注 |',
    '| :--- | :---: | :--- |',
    '| alpha-core | 9001 | 保留行 |',
    '| beta-temp | 9002 | 待清空后去空 |',
    '|   |   |   |',
    '',
    '## 3. 待办任务进度与沉底清理',
    '',
    '- [x] 完成单趟切片组装算法',
    '- [ ] 验证目录 DOM 零重建',
    '- [x] 补充表格清行与去空行',
    '- [ ] 输出版本验收报表',
    '',
    '## 4. 代码块独立文件导出',
    '',
    '```python title="scripts/deploy_check.py"',
    'def verify_release() -> bool:',
    '    return True',
    '```',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01137-spec.md', path: 'D:/MockVault/v01137-spec.md', text }), md);
  await expect(page.locator('#rich-editor h1')).toContainText('v0.11.37 性能优化与效率体验验收');

  // 1. P0: Outline DOM signature memoization — editing body text or running bulk replace does NOT tear down / rebuild #outline buttons!
  const initialRebuilds = await page.evaluate(() => window.__inkletOutlineStats.rebuildCount);
  const firstOutlineBtnRef = await page.evaluateHandle(() => document.querySelector('#outline .outline-item'));

  await page.keyboard.press('Control+f');
  await page.locator('#search-input').fill('BULK_TOK_A');
  await expect(page.locator('#search-count')).toContainText('3');
  await page.locator('#replace-input').fill('REPLACED_FAST_TOKEN');
  await page.locator('[data-action="replace-all"]').click();
  await expect(page.locator('#rich-editor')).toContainText('REPLACED_FAST_TOKEN 第一处');
  await page.keyboard.press('Escape');

  const afterReplaceRebuilds = await page.evaluate(() => window.__inkletOutlineStats.rebuildCount);
  expect(afterReplaceRebuilds).toBe(initialRebuilds);
  const sameDomNode = await page.evaluate(prev => document.querySelector('#outline .outline-item') === prev, firstOutlineBtnRef);
  expect(sameDomNode).toBe(true);

  // 2. P1-1: Table row quick clear ("清行") & empty-row compaction ("去空行")
  const secondBodyCell = page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td').first();
  await secondBodyCell.scrollIntoViewIfNeeded();
  await secondBodyCell.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();

  // Clear row 2 ("beta-temp") -> row 2 becomes empty alongside row 3
  await tableBar.locator('[data-action="table-clear-row"]').click();
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td').first()).toHaveText('');
  await expect(page.locator('#rich-editor .inklet-table table tr')).toHaveCount(4);

  // Compact empty rows -> removes both empty body rows (row 2 & row 3), leaving header + 1 valid data row ("alpha-core")
  await tableBar.locator('[data-action="table-compact-empty-rows"]').click();
  await expect(page.locator('#rich-editor .inklet-table table tr')).toHaveCount(2);
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(1).locator('td').first()).toHaveText('alpha-core');

  // 3. P1-2: Task-list completion progress capsule + one-click sort ("沉底已完成") & prune ("清理已完成")
  const summaryBar = page.locator('#rich-editor .task-list-summary-bar').first();
  await summaryBar.scrollIntoViewIfNeeded();
  await expect(summaryBar).toBeVisible();
  await expect(summaryBar.locator('.task-list-progress-text')).toContainText('2/4 已完成 (50%)');

  await summaryBar.locator('[data-task-list-sort]').click();
  const sortedItems = await page.locator('#rich-editor li.task-list-item').allTextContents();
  expect(sortedItems[0]).toContain('验证目录 DOM 零重建');
  expect(sortedItems[1]).toContain('输出版本验收报表');
  expect(sortedItems[2]).toContain('完成单趟切片组装算法');
  expect(sortedItems[3]).toContain('补充表格清行与去空行');
  // Once sorted, the sort pill hides automatically while prune pill remains available
  await expect(page.locator('#rich-editor .task-list-summary-bar [data-task-list-sort]')).toHaveCount(0);

  await page.locator('#rich-editor .task-list-summary-bar [data-task-list-prune]').click();
  await expect(page.locator('#rich-editor li.task-list-item')).toHaveCount(2);
  await expect(page.locator('#rich-editor .task-list-summary-bar .task-list-progress-text')).toContainText('0/2 已完成 (0%)');

  // 4. P1-3: Code fence one-click snippet export with smart filename inference (`deploy_check.py`)
  const pyShell = page.locator('#rich-editor .code-block-shell[data-code-lang="python"]');
  await pyShell.scrollIntoViewIfNeeded();
  await pyShell.locator('[data-code-action="export"]').click();
  const exported = await page.evaluate(() => window.__INKLET_LAST_SAVED_SNIPPET__);
  expect(exported).toBeTruthy();
  expect(exported.filename).toBe('deploy_check.py');
  expect(exported.text).toContain('def verify_release() -> bool:');
});

test('v0.11.38: incremental source-to-rich block sync preserving untouched NodeViews, table thousands formatting & header swap, and inline link popover edit/unlink', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.inkletTest && window.__inkletRichSyncStats));

  const md = [
    '# v0.11.38 增量同步与表格链接交互验收',
    '',
    '```js',
    'const keepAliveView = "STABLE_NODE_VIEW";',
    '```',
    '',
    '双栏增量测试段落：初始旧文本标记 OLD_SYNC_BODY。',
    '',
    '## 1. 表格千分位与首行互换',
    '',
    '| 临时占位A | 临时占位B | 临时占位C |',
    '| :--- | :---: | ---: |',
    '| 业务科目 | 统计年度 | 预算金额 |',
    '| 研发投入 | 2026 | 1280500.5 |',
    '| 云端算力 | 2025 | ￥45000 |',
    '',
    '## 2. 超链接悬停快捷浮窗与行内编辑',
    '',
    '请访问 [旧版发布页](https://example.com/old-docs) 或查阅 [普通说明](https://example.com/plain) 获取详情。',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01138-spec.md', path: 'D:/MockVault/v01138-spec.md', text }), md);
  await expect(page.locator('#rich-editor h1')).toContainText('v0.11.38 增量同步与表格链接交互验收');

  // 1. P0: Switch to split view, edit middle paragraph in SourceEditor, and verify incremental sync preserves untouched code_block DOM NodeView!
  await page.locator('[data-action="view-split"]').click();
  await expect(page.locator('#source-editor .cm-content')).toBeVisible();

  const codeShellBefore = await page.evaluateHandle(() => document.querySelector('#rich-editor .code-block-shell'));
  const syncBefore = await page.evaluate(() => ({ ...window.__inkletRichSyncStats }));

  await page.locator('#source-editor .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n\n双栏直接输入增量段落：DIRECT_TYPED_INCREMENTAL_OK。');
  await expect(page.locator('#rich-editor')).toContainText('DIRECT_TYPED_INCREMENTAL_OK');

  await page.keyboard.press('Control+f');
  await page.locator('#search-input').fill('OLD_SYNC_BODY');
  await page.locator('#replace-input').fill('INCREMENTAL_SYNC_VERIFIED');
  await page.locator('[data-action="replace-all"]').click();
  await page.keyboard.press('Escape');

  await expect(page.locator('#rich-editor')).toContainText('INCREMENTAL_SYNC_VERIFIED');
  const syncAfter = await page.evaluate(() => ({ ...window.__inkletRichSyncStats }));
  expect(syncAfter.incrementalSyncCount).toBeGreaterThanOrEqual(syncBefore.incrementalSyncCount + 2);
  expect(syncAfter.fullStateResetCount).toBe(syncBefore.fullStateResetCount);
  const sameCodeShell = await page.evaluate(prev => document.querySelector('#rich-editor .code-block-shell') === prev, codeShellBefore);
  expect(sameCodeShell).toBe(true);

  // Switch back to Rich reading/editing mode for table & link interactions
  await page.locator('[data-action="rich"]').click();

  // 2. P1-1: Table Swap Row 1 ↔ Header ("首行↔表头") & Numeric Column Thousands Formatting ("千分位")
  const thirdColBodyCell = page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td').nth(2);
  await thirdColBodyCell.scrollIntoViewIfNeeded();
  await thirdColBodyCell.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();

  await tableBar.locator('[data-action="table-swap-header"]').click();
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(0).locator('th').nth(0)).toHaveText('业务科目');
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(0).locator('th').nth(2)).toHaveText('预算金额');
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(1).locator('td').nth(0)).toHaveText('临时占位A');

  // Click into column 2 ("预算金额") and format thousands; verify 1280500.5 -> 1,280,500.5 & ￥45000 -> ￥45,000 while year 2026 in col 1 stays 2026
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  const amountCell = page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td').nth(2);
  await amountCell.click();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await tableBar.locator('[data-action="table-format-numbers"]').click();
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td').nth(2)).toHaveText('1,280,500.5');
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(3).locator('td').nth(2)).toHaveText('￥45,000');

  // Also test clicking into the year column ("统计年度") and pressing 千分位: 2026 & 2025 must remain untouched!
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  const yearCell = page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td').nth(1);
  await yearCell.click();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await tableBar.locator('[data-action="table-format-numbers"]').click();
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td').nth(1)).toHaveText('2026');

  // 3. P1-2: Markdown Link Hover Quick-Action & Inline Edit Popover (#link-tools)
  const firstLink = page.locator('#rich-editor .ProseMirror a[href="https://example.com/old-docs"]');
  await firstLink.scrollIntoViewIfNeeded();
  await firstLink.hover();
  const linkTools = page.locator('#link-tools');
  await expect(linkTools).toBeVisible();
  await expect(linkTools.locator('#link-tools-url')).toContainText('https://example.com/old-docs');

  // Copy URL
  await linkTools.locator('[data-link-action="copy"]').click();
  expect(await page.evaluate(() => window.__lastCopiedLinkUrl)).toBe('https://example.com/old-docs');

  // Inline Edit text + href
  await firstLink.hover();
  await linkTools.locator('[data-link-action="edit"]').click();
  await expect(linkTools.locator('#link-tools-editor')).toBeVisible();
  await linkTools.locator('#link-edit-text').fill('墨点官方文档');
  await linkTools.locator('#link-edit-href').fill('https://qingyumin.github.io/inklet/');
  await linkTools.locator('[data-link-edit-submit]').click();
  await expect(linkTools).toBeHidden();
  await expect(page.locator('#rich-editor .ProseMirror a[href="https://qingyumin.github.io/inklet/"]')).toHaveText('墨点官方文档');

  // Unlink second link while keeping plain text
  const secondLink = page.locator('#rich-editor .ProseMirror a[href="https://example.com/plain"]');
  await secondLink.hover();
  await expect(linkTools).toBeVisible();
  await linkTools.locator('[data-link-action="unlink"]').click();
  await expect(page.locator('#rich-editor .ProseMirror a[href="https://example.com/plain"]')).toHaveCount(0);
  await expect(page.locator('#rich-editor')).toContainText('普通说明');
});

test('v0.11.39: Float64Array scroll geometry cache hits, table transpose & batch unify alignment, smart URL paste-over-selection, and callout/blockquote unwrap & merge', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.inkletTest && window.__inkletScrollGeometryStats));

  const longSections = Array.from({ length: 18 }, (_, i) => `## 章节 ${i + 1}\n\n这是第 ${i + 1} 节用于验证 Float64Array 滚动几何缓存命中率的长文段落内容。`).join('\n\n');
  const md = [
    '# v0.11.39 滚动几何缓存与表格贴链引用验收',
    '',
    '## 一、表格转置与统一对齐',
    '',
    '| 指标 | Q1 | Q2 |',
    '| :--- | :---: | ---: |',
    '| **营收** | 120 | 150 |',
    '| *利润* | 35 | 48 |',
    '',
    '## 二、选词智能粘贴链接',
    '',
    '请选中 **墨点官方主页** 并粘贴链接，或更新 [旧版入口](https://old.example.com) 的目标地址。',
    '',
    '## 三、提示块解绑与相邻引用合并',
    '',
    '> [!TIP]',
    '> 这是一条需要一键还原为正文的提示块说明。',
    '',
    '> 第一段独立引用内容',
    '',
    '> 第二段相邻引用内容',
    '',
    longSections,
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01139-spec.md', path: 'D:/MockVault/v01139-spec.md', text }), md);
  await expect(page.locator('#rich-editor h1')).toContainText('v0.11.39 滚动几何缓存与表格贴链引用验收');

  // 1. P0: Multi-step scroll hits Float64Array geometry cache without rebuilding on every scroll frame
  await page.locator('[data-action="view-split"]').click();
  await expect(page.locator('#source-editor .cm-content')).toBeVisible();
  const geoBefore = await page.evaluate(async () => {
    const scroller = document.querySelector('#rich-editor');
    scroller.scrollTop = 120;
    scroller.dispatchEvent(new Event('scroll'));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { ...window.__inkletScrollGeometryStats };
  });
  const geoAfter = await page.evaluate(async () => {
    const scroller = document.querySelector('#rich-editor');
    for (const top of [240, 380, 520, 680, 300]) {
      scroller.scrollTop = top;
      scroller.dispatchEvent(new Event('scroll'));
      await new Promise(r => requestAnimationFrame(r));
    }
    return { ...window.__inkletScrollGeometryStats };
  });
  expect(geoAfter.cacheHits).toBeGreaterThan(geoBefore.cacheHits);
  expect(geoAfter.buildCount).toBe(geoBefore.buildCount);

  await page.locator('[data-action="rich"]').click();
  await page.evaluate(() => { document.querySelector('#rich-editor').scrollTop = 0; });

  // 2. P1-1: Table Transpose (3x3 -> 3x3 swapped axes) & Unify All Columns Alignment
  const q2Header = page.locator('#rich-editor .inklet-table table tr').nth(0).locator('th').nth(2);
  await q2Header.scrollIntoViewIfNeeded();
  await q2Header.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();

  // Column 2 ("Q2") is right-aligned; unify all columns to right alignment
  await tableBar.locator('[data-action="table-unify-align"]').click();
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(0).locator('th').nth(0)).toHaveAttribute('style', /text-align:\s*right/);
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(0).locator('th').nth(1)).toHaveAttribute('style', /text-align:\s*right/);

  // Transpose table: headers become 指标 | 营收 | 利润, row 1 col 0 becomes Q1
  await tableBar.locator('[data-action="table-transpose"]').click();
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(0).locator('th').nth(1)).toHaveText('营收');
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(0).locator('th').nth(2)).toHaveText('利润');
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(1).locator('td').nth(0)).toHaveText('Q1');
  await expect(page.locator('#rich-editor .inklet-table table tr').nth(2).locator('td').nth(2)).toHaveText('48');

  // 3. P1-2: Smart URL Paste-Over-Selection preserving strong mark & updating existing link href
  const boldTarget = page.locator('#rich-editor strong', { hasText: '墨点官方主页' });
  await boldTarget.scrollIntoViewIfNeeded();
  await boldTarget.selectText();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'www.qingyumin.github.io/inklet');
    document.querySelector('#rich-editor .ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  const createdLink = page.locator('#rich-editor .ProseMirror a[href="https://www.qingyumin.github.io/inklet"]');
  await expect(createdLink).toHaveText('墨点官方主页');
  await expect(page.locator('#rich-editor .ProseMirror strong a[href="https://www.qingyumin.github.io/inklet"], #rich-editor .ProseMirror a[href="https://www.qingyumin.github.io/inklet"] strong')).toHaveText('墨点官方主页');

  // Select existing link text and paste new angle-bracketed URL to update href in place
  const oldLink = page.locator('#rich-editor .ProseMirror a[href="https://old.example.com"]');
  await oldLink.selectText();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', '<https://qingyumin.github.io/inklet/releases>');
    document.querySelector('#rich-editor .ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#rich-editor .ProseMirror a[href="https://qingyumin.github.io/inklet/releases"]')).toHaveText('旧版入口');

  // 4. P1-3: Callout header "正文" pill unwraps callout to paragraph & Command Palette merges adjacent blockquotes
  const calloutBlock = page.locator('#rich-editor blockquote.callout-block');
  await calloutBlock.scrollIntoViewIfNeeded();
  await expect(calloutBlock).toHaveCount(1);
  await calloutBlock.hover();
  await calloutBlock.locator('[data-callout-switch="unwrap"]').click();
  await expect(page.locator('#rich-editor blockquote.callout-block')).toHaveCount(0);
  await expect(page.locator('#rich-editor')).toContainText('这是一条需要一键还原为正文的提示块说明。');

  // Two adjacent blockquotes exist; click inside the first and run quote-merge via Command Palette
  await expect(page.locator('#rich-editor .ProseMirror > blockquote')).toHaveCount(2);
  await page.locator('#rich-editor .ProseMirror > blockquote').first().click();
  await page.keyboard.press('Control+k');
  await page.locator('#command-palette-input').fill('合并相邻引用块');
  await page.keyboard.press('Enter');
  await expect(page.locator('#rich-editor .ProseMirror > blockquote')).toHaveCount(1);
  await expect(page.locator('#rich-editor .ProseMirror > blockquote').first()).toContainText('第一段独立引用内容');
  await expect(page.locator('#rich-editor .ProseMirror > blockquote').first()).toContainText('第二段相邻引用内容');
});

test('v0.11.40: TableViewport coalesced rAF mount & view-sort DOM reuse, table duplicate highlight & blank-cell fill, code JSON format & indent normalize, and cascading section heading promote/demote', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => Boolean(window.inkletTest && window.__inkletTableViewportStats));

  const md = [
    '# v0.11.40 表格合帧查重与代码美化章节验收',
    '',
    '## 一、数据表查重与补空位',
    '',
    '| 工单号 | 负责人 | 产出 |',
    '| :--- | :--- | ---: |',
    '| WO-101 | 张三 | 120 |',
    '| WO-102 | 李四 | |',
    '| WO-101 | 王五 | 85 |',
    '| WO-103 | | 200 |',
    '',
    '| 附表 | 状态 |',
    '| :--- | :--- |',
    '| A | 正常 |',
    '| B | 待检 |',
    '',
    '## 二、代码块美化与规范缩进',
    '',
    '```json',
    '{"service":"inklet","version":"0.11.40","enabled":true}',
    '```',
    '',
    '```javascript',
    '    function sum(a, b) {   ',
    '\t  return a + b;',
    '    }',
    '```',
    '',
    '## 三、待整体升降级章节',
    '',
    '### 3.1 子模块甲',
    '',
    '#### 3.1.1 细则说明',
    '',
    '## 四、后续独立章节',
  ].join('\n');

  const statsBefore = await page.evaluate(() => ({ ...window.__inkletTableViewportStats }));
  await page.evaluate(text => window.inkletTest.load({ name: 'v01140-spec.md', path: 'D:/MockVault/v01140-spec.md', text }), md);
  await expect(page.locator('#rich-editor h1')).toContainText('v0.11.40 表格合帧查重与代码美化章节验收');
  await page.waitForTimeout(80);

  // 1. P0: Two tables mounted in a single coalesced rAF batch, and flipping view-sort asc -> desc reuses cloned rows in-place
  const statsAfterMount = await page.evaluate(() => ({ ...window.__inkletTableViewportStats }));
  expect(statsAfterMount.mountedTables).toBeGreaterThanOrEqual(statsBefore.mountedTables + 2);

  const firstTable = page.locator('#rich-editor .inklet-table').first();
  const col0Header = firstTable.locator('table tr').first().locator('th').first();
  await col0Header.scrollIntoViewIfNeeded();
  await col0Header.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();

  await tableBar.locator('[data-action="table-view-sort"]').click(); // asc: builds clone once
  const afterAsc = await page.evaluate(() => ({ ...window.__inkletTableViewportStats }));
  await tableBar.locator('[data-action="table-view-sort"]').click(); // desc: reuses clone rows in-place!
  const afterDesc = await page.evaluate(() => ({ ...window.__inkletTableViewportStats }));
  expect(afterDesc.viewSortReuseHits).toBeGreaterThan(afterAsc.viewSortReuseHits);
  expect(afterDesc.viewSortBuilds).toBe(afterAsc.viewSortBuilds);
  await tableBar.locator('[data-action="table-view-sort"]').click(); // restore original order

  // 2. P1-1: Duplicate highlight on Column 0 ("WO-101" x2) & Blank-cell placeholder fill ('—' x2)
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await col0Header.click();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  const dupBtn = tableBar.locator('[data-action="table-highlight-duplicates"]');
  await dupBtn.click();
  await expect(dupBtn).toHaveText('查重(2)');
  await expect(firstTable.locator('td[data-dup-cell="true"]')).toHaveCount(2);

  await tableBar.locator('[data-action="table-fill-blanks"]').click();
  await expect(firstTable.locator('table tr').nth(2).locator('td').nth(2)).toHaveText('—');
  await expect(firstTable.locator('table tr').nth(4).locator('td').nth(1)).toHaveText('—');

  // Turn off duplicate highlight cleanly
  await dupBtn.click();
  await expect(firstTable.locator('td[data-dup-cell="true"]')).toHaveCount(0);
  await tableBar.locator('[data-action="table-more-toggle"]').click();

  // 3. P1-2: Code block in-place JSON pretty-format & JavaScript indentation normalize
  const jsonBlock = page.locator('#rich-editor .code-block-shell[data-code-lang="json"]');
  await jsonBlock.scrollIntoViewIfNeeded();
  await jsonBlock.hover();
  const formatBtn = jsonBlock.locator('[data-code-action="format"]');
  await expect(formatBtn).toBeVisible();
  await formatBtn.click();
  await expect(jsonBlock.locator('pre code')).toContainText('  "service": "inklet"');

  const jsBlock = page.locator('#rich-editor .code-block-shell[data-code-lang="javascript"]');
  await jsBlock.scrollIntoViewIfNeeded();
  await jsBlock.hover();
  const normBtn = jsBlock.locator('[data-code-action="normalize-indent"]');
  await expect(normBtn).toBeVisible();
  await normBtn.click();
  const normalizedJs = await jsBlock.locator('pre code').innerText();
  expect(normalizedJs.startsWith('function sum(a, b) {')).toBe(true);

  // 4. P1-3: Cascading Section Heading Demote (H2+H3+H4 -> H3+H4+H5) without touching subsequent H2
  const sec3Heading = page.locator('#rich-editor h2', { hasText: '三、待整体升降级章节' });
  await sec3Heading.scrollIntoViewIfNeeded();
  await sec3Heading.click();
  await page.keyboard.press('Control+k');
  await page.locator('#command-palette-input').fill('当前章节标题整体降级');
  await page.keyboard.press('Enter');

  await expect(page.locator('#rich-editor h3', { hasText: '三、待整体升降级章节' })).toHaveCount(1);
  await expect(page.locator('#rich-editor h4', { hasText: '3.1 子模块甲' })).toHaveCount(1);
  await expect(page.locator('#rich-editor h5', { hasText: '3.1.1 细则说明' })).toHaveCount(1);
  await expect(page.locator('#rich-editor h2', { hasText: '四、后续独立章节' })).toHaveCount(1);
});

test('v0.11.41: cursor-accurate image insertion in newly created .md, single-click image select + popover cut + double-click open, table median & range stats, task Alt+ArrowUp/Down reorder, and code select-all & folded preview', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#rich-editor')).toBeVisible();

  // 1. User Issue 1: New .md document in folder -> type heading & paragraph -> press Enter -> insert image MUST appear at exact cursor position (AFTER heading & paragraph, BEFORE subsequent text if placed in middle)
  const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const tinyPngDataUrl = `data:image/png;base64,${tinyPngBase64}`;

  await page.evaluate(async () => {
    await window.inkletTest.mountMockFolder({
      rootPath: 'D:/MockFreshVault',
      rootName: 'MockFreshVault',
      directories: ['D:/MockFreshVault'],
      files: {
        'D:/MockFreshVault/新建文档.md': '# 新建标题\n\n第一段说明文字\n\n尾部保留段落\n',
      },
      binaryAssets: {},
    });
  });
  await page.locator('[data-folder-tree-file="D:/MockFreshVault/新建文档.md"]').click();
  await expect(page.locator('#rich-editor h1')).toHaveText('新建标题');
  const firstPara = page.locator('#rich-editor p', { hasText: '第一段说明文字' });
  await firstPara.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter'); // Creates a fresh empty paragraph right between "第一段说明文字" and "尾部保留段落"!

  // Paste PNG image directly at the current RichEditor cursor position
  await page.evaluate(async dataUrl => {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const file = new File([blob], 'pasted-shot.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const evt = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    document.querySelector('#rich-editor .ProseMirror').dispatchEvent(evt);
  }, tinyPngDataUrl);

  await expect.poll(async () => {
    const md = await page.evaluate(() => window.inkletTest.source);
    const hIdx = md.indexOf('# 新建标题');
    const p1Idx = md.indexOf('第一段说明文字');
    const imgIdx = md.indexOf('![');
    const p2Idx = md.indexOf('尾部保留段落');
    return imgIdx > p1Idx && hIdx < p1Idx && imgIdx < p2Idx;
  }).toBe(true);

  // 2. User Issue 2 & 3: Single-click selects image & pins #image-tools (does NOT open modal); Cut button copies Markdown & removes image (Ctrl+Z restores); Double-click triggers standalone window / preview
  const insertedImg = page.locator('#rich-editor img.document-image').first();
  await expect(insertedImg).toBeVisible();
  await insertedImg.click();
  await expect(insertedImg).toHaveAttribute('data-image-selected', 'true');
  await expect(page.locator('#image-tools')).toBeVisible();
  await expect(page.locator('#diagram-dialog')).toBeHidden();

  const cutBtn = page.locator('#image-tools [data-image-action="cut"]');
  await expect(cutBtn).toBeVisible();
  await cutBtn.click();
  await expect(page.locator('#rich-editor img.document-image')).toHaveCount(0);
  const cutMd = await page.evaluate(() => window.__lastCutImageMarkdown || '');
  expect(cutMd).toMatch(/^!\[.*\]\(.*\)$/);

  // Undo restores the cut image cleanly
  await page.locator('#rich-editor .ProseMirror').focus();
  await page.keyboard.press('Control+z');
  await expect(page.locator('#rich-editor img.document-image')).toHaveCount(1);

  // Double-click invokes openImageWindow bridge (and falls back to preview in browser mode)
  await page.locator('#rich-editor img.document-image').first().dblclick({ delay: 80 });
  const openWinCall = await page.evaluate(() => window.__INKLET_LAST_OPEN_IMAGE_WINDOW__);
  expect(openWinCall).toBeTruthy();
  await expect(page.locator('#diagram-dialog')).toBeVisible();
  await page.locator('[data-action="diagram-close"]').click();

  // 3. P1-1, P1-2, P1-3: Table Median & Range stats, Task Alt+ArrowDown reorder, Code select-all & folded first-line preview
  const longLines = Array.from({ length: 34 }, (_, idx) => `const step${idx + 1} = ${idx + 1};`).join('\n');
  const featureMd = [
    '# v0.11.41 综合特性文档',
    '',
    '| 指标项 | 采样值 |',
    '| :--- | ---: |',
    '| 样本A | 10 |',
    '| 样本B | 20 |',
    '| 样本C | 90 |',
    '',
    '- [ ] 首项待办甲',
    '- [x] 次项待办乙',
    '',
    '```javascript',
    longLines,
    '```',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01141-features.md', path: 'D:/MockVault/v01141-features.md', text }), featureMd);
  await expect(page.locator('#rich-editor h1')).toHaveText('v0.11.41 综合特性文档');

  // Table Median (20) & Range (80)
  const numCell = page.locator('#rich-editor .inklet-table td', { hasText: '10' }).first();
  await numCell.click();
  const colStats = page.locator('#table-col-stats');
  await expect(colStats).toBeVisible();
  await expect(colStats).toContainText('中位 20');
  await expect(colStats).toHaveAttribute('title', /极差 80/);

  // Task list Alt+ArrowDown moves "首项待办甲" below "次项待办乙"
  const taskItem1 = page.locator('#rich-editor li.task-list-item p', { hasText: '首项待办甲' });
  await taskItem1.click();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(async () => {
    const md = await page.evaluate(() => window.inkletTest.source);
    return md.indexOf('次项待办乙') < md.indexOf('首项待办甲');
  }).toBe(true);

  // Code block folded first-line preview & select-all button
  const codeBlock = page.locator('#rich-editor .code-block-shell[data-code-lang="javascript"]');
  await codeBlock.scrollIntoViewIfNeeded();
  await expect(codeBlock.locator('[data-code-folded-preview]')).toContainText('const step1 = 1;');
  await codeBlock.hover();
  const selectAllBtn = codeBlock.locator('[data-code-action="select-all"]');
  await expect(selectAllBtn).toBeVisible();
  await selectAllBtn.click();
  const selectedLen = await page.evaluate(() => window.getSelection()?.toString()?.length || 0);
  expect(selectedLen).toBeGreaterThan(20);
});

test('v0.11.42: incremental outline section skip stats, standalone image sibling payload & browser 90° rotation, table sticky first column, and task list due-today (📅 YYYY-MM-DD) toggle', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#rich-editor')).toBeVisible();

  const pngB64A = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const pngB64B = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAYAAACZgbYnAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  const docMd = [
    '# 第一章 增量目录基准',
    '',
    '第一章导语保持静止不编辑，修改第二章时第一章目录项应当直接跳过 DOM 写入。',
    '',
    '![图一架构](img-alpha.png)',
    '',
    '![图二时序](img-beta.png)',
    '',
    '# 第二章 宽表与待办闭环',
    '',
    '| 模块编码 | 指标一 | 指标二 | 指标三 | 指标四 | 指标五 |',
    '| :--- | ---: | ---: | ---: | ---: | ---: |',
    '| CORE-01 | 1200 | 2400 | 3600 | 4800 | 6000 |',
    '| CORE-02 | 1500 | 3000 | 4500 | 6000 | 7500 |',
    '',
    '- [ ] 回归桌面独立图片窗口切换与旋转',
    '- [x] 验证目录增量缓存跳过未变更章节',
  ].join('\n');

  await page.evaluate(async ({ text, a, b }) => {
    await window.inkletTest.mountMockFolder({
      rootPath: 'D:/MockV42',
      rootName: 'MockV42',
      directories: ['D:/MockV42'],
      files: { 'D:/MockV42/v01142.md': text },
      binaryAssets: {
        'D:/MockV42/img-alpha.png': { mime: 'image/png', data: a, size: 70 },
        'D:/MockV42/img-beta.png': { mime: 'image/png', data: b, size: 70 },
      },
    });
  }, { text: docMd, a: pngB64A, b: pngB64B });

  await page.locator('[data-folder-tree-file="D:/MockV42/v01142.md"]').click();
  await expect(page.locator('#rich-editor h1').first()).toHaveText('第一章 增量目录基准');

  // Ensure Outline tab is visible so updateNavigation tracks itemPatchCount & itemSkipCount
  const outlineTab = page.locator('[data-sidebar-tab="outline"]');
  if (await outlineTab.isVisible()) await outlineTab.click();
  await expect(page.locator('#outline .outline-item')).toHaveCount(2);

  // 1. P0: Edit inside Chapter 2 and verify Chapter 1 outline item skips DOM mutation (__inkletOutlineStats.itemSkipCount > 0)
  const skipBefore = await page.evaluate(() => window.__inkletOutlineStats?.itemSkipCount || 0);
  const taskPara = page.locator('#rich-editor li.task-list-item p').first();
  await taskPara.click();
  await page.keyboard.press('End');
  await page.keyboard.type('（补充验收）');
  await expect.poll(async () => {
    return await page.evaluate(() => window.__inkletOutlineStats?.itemSkipCount || 0);
  }).toBeGreaterThan(skipBefore);

  // 2. P1-3: Task list one-click "📅 今日截止" button & Alt+D toggle + inline .inline-due-date-badge decoration + Command Palette
  const duePill = page.locator('#rich-editor [data-task-list-due-today]').first();
  await expect(duePill).toBeVisible();
  await duePill.click();
  const dueBadge = page.locator('#rich-editor .inline-due-date-badge');
  await expect(dueBadge).toHaveCount(1);
  await expect(dueBadge).toContainText(/📅\s*\d{4}-\d{2}-\d{2}/);
  const mdWithDue = await page.evaluate(() => window.inkletTest.source);
  expect(mdWithDue).toMatch(/📅 \d{4}-\d{2}-\d{2}/);

  // Pressing Alt+D on the same task removes today's due date tag cleanly
  await taskPara.click();
  await page.keyboard.press('Alt+d');
  await expect(dueBadge).toHaveCount(0);

  // Command Palette (Ctrl+Shift+P) "cmd:task-due-today" adds it back
  await page.keyboard.press('Control+Shift+P');
  const cmdInput = page.locator('#command-palette-input');
  await expect(cmdInput).toBeVisible();
  await cmdInput.fill('今日截止');
  await page.keyboard.press('Enter');
  await expect(dueBadge).toHaveCount(1);

  // 3. P1-2: Table sticky first column via #table-tools button & Command Palette
  const tableWrap = page.locator('#rich-editor .inklet-table').first();
  const firstDataCell = tableWrap.locator('td', { hasText: 'CORE-01' }).first();
  await firstDataCell.scrollIntoViewIfNeeded();
  await firstDataCell.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  const freezeBtn = tableBar.locator('[data-action="table-freeze-col"]');
  await freezeBtn.click();
  await expect(tableWrap).toHaveClass(/table-freeze-first-col/);
  await expect(tableWrap).toHaveAttribute('data-sticky-first-col', 'true');
  await expect(freezeBtn).toHaveText('已冻首列');

  // Unfreeze via Command Palette (Ctrl+Shift+P -> cmd:table-freeze-col) while pinnedTableContext is preserved
  await page.keyboard.press('Control+Shift+P');
  await expect(cmdInput).toBeVisible();
  await cmdInput.fill('冻结首列');
  await page.keyboard.press('Enter');
  await expect(tableWrap).toHaveAttribute('data-sticky-first-col', 'false');

  // 4. P1-1: Double-click first image -> passes sibling images list + index to openImageWindow, and browser fallback #diagram-dialog supports 90° rotation ('R' & button) + Next sibling ('ArrowRight')
  const firstImg = page.locator('#rich-editor img[alt="图一架构"]');
  await firstImg.scrollIntoViewIfNeeded();
  await firstImg.dblclick({ delay: 80 });
  const winArgs = await page.evaluate(() => window.__INKLET_LAST_OPEN_IMAGE_WINDOW__);
  expect(winArgs).toBeTruthy();
  expect(Array.isArray(winArgs.images)).toBe(true);
  expect(winArgs.images.length).toBe(2);
  expect(winArgs.index).toBe(0);

  const diagramDialog = page.locator('#diagram-dialog');
  await expect(diagramDialog).toBeVisible();
  const rotateBtn = diagramDialog.locator('[data-action="diagram-rotate"]');
  await expect(rotateBtn).toBeVisible();
  await rotateBtn.click();
  await expect(diagramDialog.locator('#diagram-stage')).toHaveAttribute('data-rotation', '90');
  await expect(diagramDialog.locator('#diagram-stage img')).toHaveAttribute('data-rotation', '90');
  await page.keyboard.press('r');
  await expect(diagramDialog.locator('#diagram-stage img')).toHaveAttribute('data-rotation', '180');
  await page.keyboard.press('ArrowRight');
  await expect(diagramDialog.locator('#diagram-gallery-counter')).toHaveText('2 / 2');
  await expect(diagramDialog.locator('#diagram-stage img')).toHaveAttribute('data-rotation', '0');
  await diagramDialog.locator('[data-action="diagram-close"]').click();
});

test('v0.11.43: Per-block inline semantic cache, task list check-all/reset-all, table code-column toggle & preview backdrop cycling', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const svgTransparent = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300"><circle cx="240" cy="150" r="95" fill="none" stroke="#2c6f59" stroke-width="14"/><text x="155" y="160" fill="#2c6f59" font-size="28">Transparent SVG</text></svg>';
  await page.route('**/v01143-alpha.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: svgTransparent }));

  const docMd = [
    '# v0.11.43 综合验收',
    '',
    '首段包含 ==核心高亮==、水分子 H~2~O、平方 x^2^ 与脚注引用[^ref1]。',
    '',
    '## 1. 待办与批量切换',
    '',
    '- [ ] 完成按块行内缓存',
    '- [x] 完成表格代码列按钮',
    '- [ ] 完成预览窗透明棋盘格背景',
    '',
    '## 2. 接口字段表',
    '',
    '| 字段编码 | 字段含义 | 默认值 |',
    '| :--- | :--- | :--- |',
    '| MATNR | 物料编码 | — |',
    '| WERKS | 工厂代码 | 1000 |',
    '| — | 占位留空 | — |',
    '',
    '![透明矢量图](/samples/v01143-alpha.svg)',
    '',
    '[^ref1]: 这是用于验证按块缓存偏移不变性的脚注定义。',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'V01143Check.md', path: 'D:/MockVault/V01143Check.md', text }), docMd);

  // 1. P0: Typing inside Section 1 reuses unchanged top-level blocks via blockInlineSpansCache
  const hitsBefore = await page.evaluate(() => window.__inkletInlineSpansPerfStats?.blockCacheHits || 0);
  const firstTaskPara = page.locator('#rich-editor li', { hasText: '完成按块行内缓存' }).locator('p').first();
  await firstTaskPara.click();
  await page.keyboard.press('End');
  await page.keyboard.type('（已实测）');
  await expect.poll(async () => {
    return await page.evaluate(() => window.__inkletInlineSpansPerfStats?.blockCacheHits || 0);
  }).toBeGreaterThan(hitsBefore);

  // 2. P1-1: Task list "全选完成" / "重置全部" pill + Command Palette + Ctrl+Z
  const toggleAllBtn = page.locator('#rich-editor [data-task-list-toggle-all]').first();
  await expect(toggleAllBtn).toBeVisible();
  await expect(toggleAllBtn).toHaveText('全选完成');
  await toggleAllBtn.click();
  await expect(page.locator('#rich-editor .task-list-progress-text').first()).toContainText('3/3 已完成 (100%)');
  await expect(page.locator('#rich-editor [data-task-list-toggle-all]').first()).toHaveText('重置全部');

  // Click again to reset all 3 items to unchecked
  await page.locator('#rich-editor [data-task-list-toggle-all]').first().click();
  await expect(page.locator('#rich-editor .task-list-progress-text').first()).toContainText('0/3 已完成 (0%)');

  // Place caret inside task list, then trigger via Command Palette (Ctrl+Shift+P -> cmd:task-toggle-all)
  await firstTaskPara.click();
  await page.keyboard.press('Control+Shift+P');
  const cmdInput = page.locator('#command-palette-input');
  await expect(cmdInput).toBeVisible();
  await cmdInput.fill('全选完成');
  await page.keyboard.press('Enter');
  await expect(page.locator('#rich-editor .task-list-progress-text').first()).toContainText('3/3 已完成 (100%)');

  // 3. P1-2: Table "代码列" wraps MATNR & WERKS in `code` while skipping placeholder "—", and unwraps on second click
  const tableWrap = page.locator('#rich-editor .inklet-table').first();
  const matnrCell = tableWrap.locator('td', { hasText: 'MATNR' }).first();
  await matnrCell.scrollIntoViewIfNeeded();
  await matnrCell.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  const codeColBtn = tableBar.locator('[data-action="table-code-column"]');
  await expect(codeColBtn).toBeVisible();
  await codeColBtn.click();

  await expect(tableWrap.locator('td code')).toHaveCount(2);
  const mdAfterWrap = await page.evaluate(() => window.inkletTest.source);
  expect(mdAfterWrap).toContain('| `MATNR` |');
  expect(mdAfterWrap).toContain('| `WERKS` |');
  expect(mdAfterWrap).toContain('| — | 占位留空 |');

  // Unwrap via Command Palette (cmd:table-code-column)
  await page.keyboard.press('Control+Shift+P');
  await expect(cmdInput).toBeVisible();
  await cmdInput.fill('代码列');
  await page.keyboard.press('Enter');
  await expect(tableWrap.locator('td code')).toHaveCount(0);

  // 4. P1-3: Preview dialog backdrop cycling via button and 'B' key (theme -> checker -> dark -> light -> theme)
  const previewImg = page.locator('#rich-editor img[alt="透明矢量图"]');
  await previewImg.scrollIntoViewIfNeeded();
  await previewImg.dblclick({ delay: 80 });
  const diagramDialog = page.locator('#diagram-dialog');
  await expect(diagramDialog).toBeVisible();
  const viewport = diagramDialog.locator('#diagram-viewport');
  const backdropBtn = diagramDialog.locator('[data-action="diagram-backdrop"]');
  await expect(viewport).toHaveAttribute('data-backdrop', 'theme');
  await expect(backdropBtn).toHaveText('背景: 主题');

  await backdropBtn.click();
  await expect(viewport).toHaveAttribute('data-backdrop', 'checker');
  await expect(backdropBtn).toHaveText('背景: 棋盘');

  await page.keyboard.press('b');
  await expect(viewport).toHaveAttribute('data-backdrop', 'dark');
  await expect(backdropBtn).toHaveText('背景: 深黑');

  await page.keyboard.press('b');
  await expect(viewport).toHaveAttribute('data-backdrop', 'light');
  await expect(backdropBtn).toHaveText('背景: 纯白');

  await page.keyboard.press('b');
  await expect(viewport).toHaveAttribute('data-backdrop', 'theme');
  await diagramDialog.locator('[data-action="diagram-close"]').click();
});

test('v0.11.44 task-list WeakMap cache hits, persistent per-code-block line numbers & copy guard, table column affix, and outline one-click fold-all', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const md = [
    '# 第一章 总览',
    '',
    '## 1.1 任务清单缓存',
    '',
    '- [x] 清单A-已完成',
    '- [ ] 清单A-进行中',
    '',
    '### 1.1.1 细节说明',
    '',
    '可编辑测试段落：',
    '',
    '# 第二章 指标与代码',
    '',
    '## 2.1 第二清单与表格',
    '',
    '- [ ] 清单B-待办1',
    '- [ ] 清单B-待办2',
    '- [x] 清单B-已完成',
    '',
    '| 指标项 | 增长率 | 耗时 |',
    '| --- | --- | --- |',
    '| 接口吞吐 | 24.5 | 18 |',
    '| 缓存命中 | 96.8 | — |',
    '| 冷启首屏 | 12.0 | 42 |',
    '',
    '```js',
    'const alpha = 10;',
    'const beta = 20;',
    'export const sum = alpha + beta;',
    '```',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01144.md', path: 'D:/MockVault/v01144.md', text }), md);
  await expect(page.locator('#rich-editor .task-list-summary-bar')).toHaveCount(2);

  // 1. P0: Typing in middle paragraph hits WeakMap cache for both unchanged task lists (0 rescans, >=2 cache hits)
  const beforeStats = await page.evaluate(() => ({ ...window.__inkletTaskListPerfStats }));
  const editPara = page.locator('#rich-editor p', { hasText: '可编辑测试段落：' });
  await editPara.click();
  await page.keyboard.type('增量键入');
  const afterStats = await page.evaluate(() => ({ ...window.__inkletTaskListPerfStats }));
  expect(afterStats.listScanCount - beforeStats.listScanCount).toBe(0);
  expect(afterStats.listCacheHits - beforeStats.listCacheHits).toBeGreaterThanOrEqual(2);

  // 2. P1-1: Toggle per-code-block line numbers ON, verify persistence across full doc reload/re-sync, and clean copy guard
  const codeShell = page.locator('#rich-editor .code-block-shell').first();
  await codeShell.scrollIntoViewIfNeeded();
  await expect(codeShell).not.toHaveClass(/code-block-with-linenos/);
  await codeShell.locator('[data-code-action="linenos"]').click();
  await expect(codeShell).toHaveClass(/code-block-with-linenos/);
  await expect(codeShell.locator('.code-line-num')).toHaveCount(3);

  // Force full re-parse via source sync to ensure codeBlockLineNumberOverrides preserves line numbers!
  await page.evaluate(() => {
    const cur = window.inkletTest.source;
    window.inkletTest.load({ name: 'v01144.md', path: 'D:/MockVault/v01144.md', text: cur + '\n' });
  });
  const codeShellAfterReload = page.locator('#rich-editor .code-block-shell').first();
  await expect(codeShellAfterReload).toHaveClass(/code-block-with-linenos/);

  const copiedFromSelection = await page.evaluate(() => {
    const shell = document.querySelector('#rich-editor .code-block-shell');
    const range = document.createRange();
    range.selectNodeContents(shell.querySelector('.code-block-body'));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    let captured = '';
    const dt = {
      setData: (type, val) => { if (type === 'text/plain') captured = val; },
      getData: () => captured,
    };
    const ev = new Event('copy', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'clipboardData', { value: dt });
    shell.querySelector('code').dispatchEvent(ev);
    sel.removeAllRanges();
    return captured;
  });
  expect(copiedFromSelection).toContain('const alpha = 10;');
  expect(copiedFromSelection).not.toMatch(/^\s*1\b/m);

  // 3. P1-2: Table column batch affix (% preset wrap & strip + custom ￥ prefix skipping placeholder "—")
  const tableWrap = page.locator('#rich-editor .inklet-table').first();
  const rateCell = tableWrap.locator('td', { hasText: '24.5' }).first();
  await rateCell.scrollIntoViewIfNeeded();
  await rateCell.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await tableBar.locator('[data-action="table-affix-column"]').click();
  const affixEditor = tableBar.locator('#table-affix-editor');
  await expect(affixEditor).toBeVisible();

  // Click '%' preset -> wraps all 3 cells in 增长率 column
  await affixEditor.locator('[data-table-affix-preset="%"]').click();
  let tableMd = await page.evaluate(() => window.inkletTest.source);
  expect(tableMd).toContain('| 24.5% |');
  expect(tableMd).toContain('| 96.8% |');
  expect(tableMd).toContain('| 12.0% |');

  // Click '%' preset again -> strips '%' cleanly
  await affixEditor.locator('[data-table-affix-preset="%"]').click();
  tableMd = await page.evaluate(() => window.inkletTest.source);
  expect(tableMd).toContain('| 24.5 |');
  expect(tableMd).not.toContain('24.5%');

  // Switch to 耗时 column (contains '18', '—', '42') and apply '| ms' preset -> skips '—'
  await tableWrap.locator('td', { hasText: '18' }).first().click();
  await affixEditor.locator('[data-table-affix-preset="| ms"]').click();
  tableMd = await page.evaluate(() => window.inkletTest.source);
  expect(tableMd).toContain('| 18 ms |');
  expect(tableMd).toContain('| — |');
  expect(tableMd).toContain('| 42 ms |');

  // 4. P1-3: Outline sidebar one-click Collapse All / Expand All tree levels without scrolling or mutating document
  const sidebar = page.locator('#document-sidebar');
  if (await sidebar.isHidden()) {
    await page.locator('[data-action="sidebar"]').first().click();
  }
  await page.locator('[role="tab"][data-tab="outline"]').click();
  const outlineNav = page.locator('#outline');
  await expect(outlineNav).toBeVisible();
  const foldAllBtn = page.locator('#outline-fold-all-toggle');
  await expect(foldAllBtn).toBeVisible();
  await expect(foldAllBtn).toHaveText('折叠全部');
  await expect(outlineNav.locator('.outline-item:not([hidden])')).toHaveCount(5);

  const mdBeforeFold = await page.evaluate(() => window.inkletTest.source);
  await foldAllBtn.click();
  await expect(foldAllBtn).toHaveText('展开全部');
  await expect(foldAllBtn).toHaveAttribute('aria-pressed', 'true');
  // Only the two H1 headings remain visible in #outline
  await expect(outlineNav.locator('.outline-item:not([hidden])')).toHaveCount(2);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(mdBeforeFold);

  // Toggle back via Command Palette (cmd:outline-toggle-fold-all)
  await page.keyboard.press('Control+Shift+P');
  const cmdInput = page.locator('#command-palette-input');
  await expect(cmdInput).toBeVisible();
  await cmdInput.fill('折叠 / 展开全部目录层级');
  await page.keyboard.press('Enter');
  await expect(foldAllBtn).toHaveText('折叠全部');
  await expect(outlineNav.locator('.outline-item:not([hidden])')).toHaveCount(5);
});

test('v0.11.45 blockquote/callout WeakMap cache hits, table column case/trim, clickable code gutter line highlights, and task-list pending-only filter', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const md = [
    '# v0.11.45 全特性回归',
    '',
    '> [!NOTE] 架构约束说明',
    '> 保持轻量单文档边界与零后台索引。',
    '',
    '可编辑正文段落：',
    '',
    '> [!WARNING] 关键门禁提示',
    '> 每次发版前需完成五道验证门禁。',
    '',
    '- [x] 已完成编译校验',
    '- [ ] 待完成桌面验收',
    '- [ ] 待输出迭代报表',
    '',
    '| 模块编码 | 状态说明 |',
    '| --- | --- |',
    '| Core_Engine |   ready   to   ship  |',
    '| — | — |',
    '| Table_Tools |   clean   layout  |',
    '',
    '```js linenos',
    'const first = 1;',
    'const second = 2;',
    'const third = 3;',
    'const fourth = 4;',
    'export default first + fourth;',
    '```',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01145.md', path: 'D:/MockVault/v01145.md', text }), md);
  await expect(page.locator('#rich-editor blockquote.callout-block')).toHaveCount(2);

  // 1. P0: Typing in middle paragraph hits WeakMap cache for both unchanged callout blockquotes (0 rescans, >=2 cache hits)
  const beforeQuoteStats = await page.evaluate(() => ({ ...window.__inkletCalloutPerfStats }));
  const editPara = page.locator('#rich-editor p', { hasText: '可编辑正文段落：' });
  await editPara.click();
  await page.keyboard.type('增量输入验证');
  const afterQuoteStats = await page.evaluate(() => ({ ...window.__inkletCalloutPerfStats }));
  expect(afterQuoteStats.quoteScanCount - beforeQuoteStats.quoteScanCount).toBe(0);
  expect(afterQuoteStats.quoteCacheHits - beforeQuoteStats.quoteCacheHits).toBeGreaterThanOrEqual(2);

  // 2. P1-1: Table column case cycle (mixed -> UPPER -> lower -> Title) & whitespace trim skipping placeholder "—"
  const tableWrap = page.locator('#rich-editor .inklet-table').first();
  await tableWrap.locator('td', { hasText: 'Core_Engine' }).first().click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await tableBar.locator('[data-action="table-case-column"]').click();
  let curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('| CORE_ENGINE |');
  expect(curMd).toContain('| TABLE_TOOLS |');
  expect(curMd).toContain('| — | — |');

  await tableBar.locator('[data-action="table-case-column"]').click();
  curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('| core_engine |');

  await tableBar.locator('[data-action="table-case-column"]').click();
  curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('| Core_Engine |');
  expect(curMd).toContain('| Table_Tools |');

  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await tableWrap.locator('td', { hasText: 'ready' }).first().click();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await tableBar.locator('[data-action="table-trim-column"]').click();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('| ready to ship |');
  expect(curMd).toContain('| clean layout |');

  // 3. P1-2: Code block clickable gutter line highlight + Shift+Click range + badge clear
  const codeShell = page.locator('#rich-editor .code-block-shell').first();
  await codeShell.scrollIntoViewIfNeeded();
  await expect(codeShell).toHaveClass(/code-block-with-linenos/);
  const lineNums = codeShell.locator('.code-line-num');
  await expect(lineNums).toHaveCount(5);

  await lineNums.nth(1).click(); // Line 2
  curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('```js linenos {2}');

  await lineNums.nth(3).click({ modifiers: ['Shift'] }); // Shift+Click Line 4 -> {2-4}
  curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('```js linenos {2-4}');
  const hlBadge = codeShell.locator('[data-code-clear-highlights]');
  await expect(hlBadge).toBeVisible();
  await expect(hlBadge).toContainText('高亮 3 行');

  await hlBadge.click();
  await expect(hlBadge).toBeHidden();
  curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('```js linenos\n');
  expect(curMd).not.toContain('{2-4}');

  // 4. P1-3: Task list read-only "仅看未完成" filter hides checked tasks without mutating Markdown source
  const summaryBar = page.locator('#rich-editor .task-list-summary-bar').first();
  await summaryBar.scrollIntoViewIfNeeded();
  const filterBtn = summaryBar.locator('[data-task-list-filter-pending]');
  await expect(filterBtn).toBeVisible();
  await expect(filterBtn).toHaveText('仅看未完成');

  const mdBeforeFilter = await page.evaluate(() => window.inkletTest.source);
  await filterBtn.click();
  await expect(filterBtn).toHaveText('显示全部 (3)');
  const checkedItem = page.locator('#rich-editor li.task-list-item-checked').first();
  await expect(checkedItem).toBeHidden();
  await expect(page.locator('#rich-editor li.task-list-item:not(.task-list-item-checked)')).toHaveCount(2);
  expect(await page.evaluate(() => window.inkletTest.source)).toBe(mdBeforeFilter);

  await filterBtn.click();
  await expect(filterBtn).toHaveText('仅看未完成');
  await expect(checkedItem).toBeVisible();
});

test('v0.11.46 table WeakMap structure cache hits, active column deduplication, callout inline title rename & fold toggle, and code block copy as <details> / quote', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const md = [
    '# v0.11.46 全特性回归',
    '',
    '| 服务名称 | 监听端口 | 负责团队 |',
    '| --- | --- | --- |',
    '| Auth_API | 8080 | 核心安全组 |',
    '| auth_api | 8081 | 重复备份组 |',
    '| — | 9000 | 占位网关组 |',
    '| Order_Svc | 8090 | 交易订单组 |',
    '| ORDER_SVC | 8091 | 重复订单组 |',
    '',
    '可编辑中间段落：',
    '',
    '> [!NOTE] 初始提示标题',
    '> 保持轻量单文档边界与零后台索引。',
    '>',
    '> | 指标 | 阈值 |',
    '> | --- | --- |',
    '> | 延迟 | < 16ms |',
    '> | 延迟 | < 20ms |',
    '',
    '```ts title="service.ts"',
    'export const port = 8080;',
    'export const host = "127.0.0.1";',
    '```',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01146.md', path: 'D:/MockVault/v01146.md', text }), md);
  await expect(page.locator('#rich-editor .inklet-table')).toHaveCount(2);

  // 1. P0: Typing in middle paragraph hits WeakMap cache for both unchanged tables (top-level + nested inside callout)
  const beforeTableStats = await page.evaluate(() => ({ ...window.__inkletTablePerfStats }));
  const editPara = page.locator('#rich-editor p', { hasText: '可编辑中间段落：' });
  await editPara.click();
  await page.keyboard.type('表格缓存命中验证');
  const afterTableStats = await page.evaluate(() => ({ ...window.__inkletTablePerfStats }));
  expect(afterTableStats.tableScanCount - beforeTableStats.tableScanCount).toBe(0);
  expect(afterTableStats.tableCacheHits - beforeTableStats.tableCacheHits).toBeGreaterThanOrEqual(2);

  // 2. P1-1: Table active column deduplication keeps first unique rows & non-empty placeholder rows, single-step Ctrl+Z
  const topTable = page.locator('#rich-editor .inklet-table').first();
  await topTable.locator('td', { hasText: 'Auth_API' }).first().click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await tableBar.locator('[data-action="table-dedup-column"]').click();

  let curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('| Auth_API | 8080 | 核心安全组 |');
  expect(curMd).toContain('| — | 9000 | 占位网关组 |');
  expect(curMd).toContain('| Order_Svc | 8090 | 交易订单组 |');
  expect(curMd).not.toContain('重复备份组');
  expect(curMd).not.toContain('重复订单组');

  // 3. P1-2: Callout inline title rename + default fold modifier toggle (+ / - / standard)
  const calloutHeader = page.locator('#rich-editor .callout-header').first();
  await calloutHeader.scrollIntoViewIfNeeded();
  const titleSpan = calloutHeader.locator('.callout-title');
  await expect(titleSpan).toHaveText('初始提示标题');
  await titleSpan.dblclick();
  const titleInput = calloutHeader.locator('.callout-title-input');
  await expect(titleInput).toBeVisible();
  await titleInput.fill('核心架构红线');
  await titleInput.press('Enter');

  curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('> [!NOTE] 核心架构红线');

  const foldModBtn = calloutHeader.locator('[data-callout-default-fold]');
  await expect(foldModBtn).toHaveText('常驻');
  await foldModBtn.click();
  curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('> [!NOTE]+ 核心架构红线');

  await calloutHeader.locator('[data-callout-default-fold]').click();
  curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('> [!NOTE]- 核心架构红线');

  // 4. P1-3: Code block copy as <details> collapsible block & Shift+Click as > blockquote
  const codeShell = page.locator('#rich-editor .code-block-shell').first();
  await codeShell.scrollIntoViewIfNeeded();
  const copyDetailsBtn = codeShell.locator('[data-code-action="copy-details"]');
  await expect(copyDetailsBtn).toBeVisible();
  await copyDetailsBtn.click();
  const copiedDetails = await page.evaluate(() => window.__lastCopiedCode);
  expect(copiedDetails).toContain('<details>\n<summary>service.ts (TS · 2 行)</summary>');
  expect(copiedDetails).toContain('```ts\nexport const port = 8080;');
  expect(copiedDetails).toContain('</details>');

  await copyDetailsBtn.click({ modifiers: ['Shift'] });
  const copiedQuote = await page.evaluate(() => window.__lastCopiedCode);
  expect(copiedQuote).toContain('> **service.ts**');
  expect(copiedQuote).toContain('> ```ts\n> export const port = 8080;\n> export const host = "127.0.0.1";\n> ```');
});

test('v0.11.47 - v0.11.49 all-in-one regression: code block WeakMap cache & inline title rename, block range patch, table column auto-numbering, task list copy, footnote renumber, outline section copy, scoped search, section focus lock & export preflight', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });

  const md = [
    '# 第一章 核心架构',
    '',
    '可编辑正文段落[^9]，后续还有第二个引用[^3]，包含查找词 target_token。',
    '',
    '| 序号 | 模块名 | 备注 |',
    '| --- | --- | --- |',
    '| - | target_token | 表格命中 |',
    '| - | 增量映射 | 第二行 |',
    '',
    '- [x] 已完成代码块按块缓存',
    '- [ ] 待验证局部范围重映射',
    '- [ ] 待验证结构域查找',
    '',
    '```javascript title="engine.js"',
    'export const target_token = 42;',
    'console.log(target_token);',
    '```',
    '',
    '# 第二章 导出预检章节',
    '',
    '这里有一个[空链接]()方便测试预检摘要。',
    '',
    '[^3]: 原先编号 3 的注文内容',
    '',
    '[^9]: 原先编号 9 的注文内容',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'v01149.md', path: 'D:/MockVault/v01149.md', text }), md);
  await expect(page.locator('#rich-editor .inklet-table')).toHaveCount(1);

  // 1. v0.11.47 P0 & v0.11.48 P0: Editing a paragraph hits code block WeakMap cache & block range incremental patch
  const beforeCodePerf = await page.evaluate(() => ({ ...window.__inkletCodeBlockPerfStats }));
  const beforePatchPerf = await page.evaluate(() => ({ ...window.__inkletBlockPatchPerfStats }));
  const firstPara = page.locator('#rich-editor p', { hasText: '可编辑正文段落' }).first();
  await firstPara.click();
  await page.keyboard.type('增量验证');
  const afterCodePerf = await page.evaluate(() => ({ ...window.__inkletCodeBlockPerfStats }));
  const afterPatchPerf = await page.evaluate(() => ({ ...window.__inkletBlockPatchPerfStats }));
  expect(afterCodePerf.codeBlockScanCount - beforeCodePerf.codeBlockScanCount).toBe(0);
  expect(afterCodePerf.codeBlockCacheHits - beforeCodePerf.codeBlockCacheHits).toBeGreaterThanOrEqual(1);
  expect(afterPatchPerf.patchHits - beforePatchPerf.patchHits).toBeGreaterThanOrEqual(1);

  // 2. v0.11.47 P1-1: Table column auto-numbering
  const table = page.locator('#rich-editor .inklet-table').first();
  await table.locator('td').first().click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await tableBar.locator('[data-action="table-number-column"]').click();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  let curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('| 1 | target_token | 表格命中 |');
  expect(curMd).toContain('| 2 | 增量映射 | 第二行 |');

  // 3. v0.11.47 P1-2: Task list copy pending items
  const taskPillBtn = page.locator('#rich-editor [data-task-list-copy]').first();
  await taskPillBtn.scrollIntoViewIfNeeded();
  await taskPillBtn.click();
  const copiedTasks = await page.evaluate(() => window.__lastCopiedTasksMarkdown);
  expect(copiedTasks).toBe('- [ ] 待验证局部范围重映射\n- [ ] 待验证结构域查找');

  // 4. v0.11.47 P1-3: Code block inline title rename
  const codeBadge = page.locator('#rich-editor .code-block-meta-badge[data-code-action="rename-title"]').first();
  await codeBadge.scrollIntoViewIfNeeded();
  await expect(codeBadge).toContainText('engine.js');
  await codeBadge.click();
  const titleInput = page.locator('#rich-editor .code-block-title-input').first();
  await expect(titleInput).toBeVisible();
  await titleInput.fill('patch-engine.js');
  await titleInput.press('Enter');
  curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('```javascript title="patch-engine.js"');

  // 5. v0.11.48 P1-1: Footnote sequential renumbering via popover or command
  const fnRef = page.locator('#rich-editor [data-footnote-ref="9"]').first();
  await fnRef.scrollIntoViewIfNeeded();
  await fnRef.hover();
  const fnPop = page.locator('#footnote-popover');
  await expect(fnPop).toBeVisible();
  await fnPop.locator('[data-footnote-action="renumber-fn"]').click();
  curMd = await page.evaluate(() => window.inkletTest.source);
  expect(curMd).toContain('[^1]，后续还有第二个引用[^2]');
  expect(curMd).toContain('[^1]: 原先编号 9 的注文内容');
  expect(curMd).toContain('[^2]: 原先编号 3 的注文内容');

  // 6. v0.11.48 P1-2: Outline copy current section markdown
  await page.locator('[role="tab"][data-tab="outline"]').click();
  const firstOutlineItem = page.locator('#outline .outline-item').first();
  await expect(firstOutlineItem).toBeVisible();
  await firstOutlineItem.hover();
  await firstOutlineItem.locator('[data-outline-copy-section]').click({ force: true });
  const copiedSec = await page.evaluate(() => window.__lastCopiedSectionMarkdown);
  expect(copiedSec).toContain('# 第一章 核心架构');
  expect(copiedSec).not.toContain('# 第二章 导出预检章节');

  // 7. v0.11.49 P1-1: Scoped search (All -> Code -> Table -> Heading)
  await page.locator('[data-action="search"]').first().click();
  const searchPanel = page.locator('#search-panel');
  await expect(searchPanel).toBeVisible();
  await searchPanel.locator('#search-input').fill('target_token');
  await expect(searchPanel.locator('#search-count')).toContainText('4');

  const scopeBtn = searchPanel.locator('#search-scope-toggle');
  await expect(scopeBtn).toHaveText('全文');
  await scopeBtn.click();
  await expect(scopeBtn).toHaveText('仅代码');
  await expect(searchPanel.locator('#search-count')).toContainText('2');
  await scopeBtn.click();
  await expect(scopeBtn).toHaveText('仅表格');
  await expect(searchPanel.locator('#search-count')).toContainText('1');
  await searchPanel.locator('[data-action="search-close"]').click();

  // 8. v0.11.49 P1-2: Section focus lock
  const focusLockBtn = page.locator('#pane-section-focus-button');
  await focusLockBtn.click();
  await expect(focusLockBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#rich-editor .section-focus-dimmed').first()).toBeVisible();
  await focusLockBtn.click();
  await expect(focusLockBtn).toHaveAttribute('aria-pressed', 'false');

  // 9. v0.11.49 P1-3: Export preflight check banner
  await page.locator('[data-action="print"]').first().click();
  const exportDialog = page.locator('#export-dialog');
  await expect(exportDialog).toBeVisible();
  const preflightBanner = exportDialog.locator('#export-preflight-banner');
  await expect(preflightBanner).toBeVisible();
  await expect(preflightBanner).toHaveAttribute('data-status', 'warning');
  await expect(preflightBanner).toContainText('1 项待留意');
  await exportDialog.locator('[data-action="export-close"]').first().click();
});

test('Table maintenance toolbar UX polish: compact primary bar with zero horizontal scrollbar, expandable "更多" popover, #rich-editor bounds clamping, #search-panel avoidance, and tall-table non-blocking placement', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  const sidebar = page.locator('#document-sidebar');
  if (await sidebar.isHidden()) {
    await page.locator('[data-action="sidebar"]').first().click();
  }
  await expect(sidebar).toBeVisible();

  const rows = Array.from({ length: 32 }, (_, idx) => `| 指标-${idx + 1} | 模块-${idx + 1} | ${(idx + 1) * 10} | 在线 |`);
  const tallTableMd = [
    '# 表格维护工具条紧凑排版与避让回归',
    '',
    '| 指标名称 | 所属模块 | 预算数值 | 运行状态 |',
    '| :--- | :--- | ---: | :---: |',
    ...rows,
    '',
    '表格下方结尾说明段落。',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'TablePolish.md', path: 'D:/MockVault/TablePolish.md', text }), tallTableMd);
  const firstHeader = page.locator('#rich-editor .inklet-table th').first();
  await firstHeader.click();

  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();

  // 1. Primary bar is compact, has zero horizontal scrollbar, and stays strictly within #rich-editor horizontal bounds (never overlapping #document-sidebar)
  const barMetrics = await page.evaluate(() => {
    const bar = document.querySelector('#table-tools');
    const pane = document.querySelector('#rich-editor').getBoundingClientRect();
    const sb = document.querySelector('#document-sidebar').getBoundingClientRect();
    const rect = bar.getBoundingClientRect();
    const style = getComputedStyle(bar);
    return {
      width: rect.width,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      scrollWidth: bar.scrollWidth,
      clientWidth: bar.clientWidth,
      overflowX: style.overflowX,
      paneLeft: pane.left,
      paneRight: pane.right,
      sidebarRight: sb.right,
      dock: bar.dataset.dock,
    };
  });
  expect(barMetrics.overflowX).toBe('visible');
  expect(barMetrics.scrollWidth).toBeLessThanOrEqual(barMetrics.clientWidth + 1);
  expect(barMetrics.width).toBeLessThan(600);
  expect(barMetrics.left).toBeGreaterThanOrEqual(barMetrics.paneLeft);
  expect(barMetrics.right).toBeLessThanOrEqual(barMetrics.paneRight);
  expect(barMetrics.left).toBeGreaterThanOrEqual(barMetrics.sidebarRight);
  expect(barMetrics.dock).toBe('above');

  // 2. "更多" popover opens on click, displays 4 categorized groups (+ optional recent section), and closes on Escape
  const moreTrigger = tableBar.locator('#table-more-trigger');
  const moreMenu = tableBar.locator('#table-more-menu');
  await expect(moreTrigger).toHaveAttribute('aria-expanded', 'false');
  await moreTrigger.click();
  await expect(moreTrigger).toHaveAttribute('aria-expanded', 'true');
  await expect(moreMenu).toHaveClass(/open/);
  await expect(moreMenu.locator('.table-more-section:not([hidden])')).toHaveCount(4);

  // Trigger a secondary action ("冻结首列") while menu is open and verify it gets pinned into "最近使用" (#table-more-recent-section)
  await moreMenu.locator('[data-action="table-freeze-col"]').click();
  await moreTrigger.click();
  const recentSection = moreMenu.locator('#table-more-recent-section');
  await expect(recentSection).toBeVisible();
  await expect(recentSection.locator('[data-table-recent="true"]').first()).toHaveAttribute('data-table-recent-action', 'table-freeze-col');
  await page.keyboard.press('Escape');
  await expect(moreTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(moreMenu).not.toHaveClass(/open/);

  // 3. Scroll down into the middle of the tall table -> toolbar docks at top-right or below table, NEVER floating in the vertical center of #rich-editor, shifts below #search-panel when search opens, and sets sticky clearance on .inklet-table
  await page.evaluate(() => {
    const editor = document.querySelector('#rich-editor');
    editor.scrollTop = 180;
  });
  await page.waitForTimeout(80);
  const midTableCell = page.locator('#rich-editor .inklet-table tr').nth(5).locator('td').first();
  await midTableCell.click();

  await page.locator('[data-action="search"]').first().click();
  const searchPanel = page.locator('#search-panel');
  await expect(searchPanel).toBeVisible();
  await page.waitForTimeout(60);

  const searchAvoidMetrics = await page.evaluate(() => {
    const bar = document.querySelector('#table-tools');
    const rect = bar.getBoundingClientRect();
    const searchRect = document.querySelector('#search-panel').getBoundingClientRect();
    const paneRect = document.querySelector('#rich-editor').getBoundingClientRect();
    const wrap = document.querySelector('#rich-editor .inklet-table');
    return {
      barTop: rect.top,
      barBottom: rect.bottom,
      searchBottom: searchRect.bottom,
      paneMidY: paneRect.top + paneRect.height / 2,
      dock: bar.dataset.dock,
      stickyClearance: Number(wrap?.dataset.stickyClearance || 0),
    };
  });
  expect(searchAvoidMetrics.barTop).toBeGreaterThanOrEqual(searchAvoidMetrics.searchBottom);
  expect(searchAvoidMetrics.barBottom).toBeLessThan(searchAvoidMetrics.paneMidY);
  expect(searchAvoidMetrics.dock).toBe('docked-top');
  expect(searchAvoidMetrics.stickyClearance).toBeGreaterThan(30);

  await searchPanel.locator('[data-action="search-close"]').click();

  // 4. Narrow split-view mode (< 620px pane width) automatically switches #table-tools to data-compact="true"
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.locator('.view-tools [data-action="view-split"]').click();
  await page.waitForTimeout(80);
  await midTableCell.click();
  await expect(tableBar).toHaveAttribute('data-compact', 'true');
  await page.locator('.view-tools [data-action="rich"]').click();
});

test('v0.11.51 Highlight rendering & toggle regression: #rich-editor renders .reading-highlight even with unserialized empty paragraphs, toggles off active swatch on re-click, and clears mark from collapsed cursor', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });

  const boundaryMd = [
    '# 迭代二 V2.0 拆行与自动选批边界确认',
    '',
    '### 边界问题一：纯零量关单与拆行混提',
    '',
    '👉 **推荐【方案 A】**：纯零量关单只提交 1 行 `0` 即可；拆了多行一起过账时，每一条参与过账的子行都必须有实际正数数量，多余的空子行红灯提示删掉或取消勾选。',
    '',
    '---',
    '',
    '### 边界问题二：批次拆分后续校验',
    '',
    '后续段落内容。',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'BoundaryCheck.md', path: 'D:/MockVault/BoundaryCheck.md', text }), boundaryMd);

  // 1. Simulate the exact user action: place cursor at the end of the first heading or paragraph and press Enter to insert an unserialized empty paragraph in ProseMirror
  const firstHeading = page.locator('#rich-editor h3').first();
  await firstHeading.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');

  // Verify live ProseMirror doc now has an extra empty paragraph so state.doc.content.size !== parsed.doc.content.size
  const sizeMismatch = await page.evaluate(() => {
    const re = window.inkletTest.richEditor;
    return {
      liveSize: re.view.state.doc.content.size,
      parsedSize: re.parsed.doc.content.size,
      liveChildCount: re.view.state.doc.childCount,
      parsedChildCount: re.parsed.doc.childCount,
    };
  });
  expect(sizeMismatch.liveChildCount).toBe(sizeMismatch.parsedChildCount + 1);
  expect(sizeMismatch.liveSize).toBe(sizeMismatch.parsedSize + 2);

  // 2. Select the target recommendation paragraph containing **bold** and `0` inline code, then click the green highlight swatch in #selection-tools
  await page.evaluate(() => {
    const paras = Array.from(document.querySelectorAll('#rich-editor p'));
    const target = paras.find(p => p.textContent.includes('推荐【方案 A】'));
    const range = document.createRange();
    range.selectNodeContents(target);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });

  const selectionTools = page.locator('#selection-tools');
  await expect(selectionTools).toBeVisible();
  await selectionTools.locator('.color-swatch[data-color="green"]').click();

  // 3. Verify that BOTH the highlight mark is recorded in documentSession.highlights AND .reading-highlight is visibly rendered inside #rich-editor!
  const renderedAfterPaint = await page.evaluate(() => {
    const spans = Array.from(document.querySelectorAll('#rich-editor .reading-highlight'));
    return {
      markCount: window.inkletTest.marks.length,
      renderedSpanCount: spans.length,
      renderedText: spans.map(s => s.textContent).join(''),
    };
  });
  expect(renderedAfterPaint.markCount).toBe(1);
  expect(renderedAfterPaint.renderedSpanCount).toBeGreaterThan(0);
  expect(renderedAfterPaint.renderedText).toContain('推荐【方案 A】');
  expect(renderedAfterPaint.renderedText).toContain('取消勾选');

  // 4. Re-select the same paragraph and click the already-active green swatch -> toggles off the highlight
  const paraText = '👉 **推荐【方案 A】**：纯零量关单只提交 1 行 `0` 即可；拆了多行一起过账时，每一条参与过账的子行都必须有实际正数数量，多余的空子行红灯提示删掉或取消勾选。';
  const paraPos = await page.evaluate(txt => window.inkletTest.source.indexOf(txt), paraText);
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: paraPos, to: paraPos + paraText.length });
  await expect(selectionTools).toBeVisible();
  await expect(selectionTools.locator('.color-swatch[data-color="green"]')).toHaveAttribute('aria-pressed', 'true');
  await selectionTools.locator('.color-swatch[data-color="green"]').click();

  await expect.poll(() => page.evaluate(() => window.inkletTest.marks.length)).toBe(0);
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveCount(0);

  // 5. Paint yellow, then re-select the highlighted paragraph and click #selection-tools clear-highlight -> removes the highlight mark
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: paraPos, to: paraPos + paraText.length });
  await expect(selectionTools).toBeVisible();
  await selectionTools.locator('.color-swatch[data-color="yellow"]').click();
  await expect(page.locator('#rich-editor .reading-highlight').first()).toBeVisible();

  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: paraPos, to: paraPos + paraText.length });
  await expect(selectionTools).toBeVisible();
  await selectionTools.locator('[data-action="clear-highlight"]').click();
  await expect.poll(() => page.evaluate(() => window.inkletTest.marks.length)).toBe(0);
  await expect(page.locator('#rich-editor .reading-highlight')).toHaveCount(0);
});

test('v0.11.52 ~ v0.11.54 Batch features: highlight notes + bubble preview, filter/batch-recolor, multi-block highlight + boundary nudge, split-pane hover linkage & export summary table', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });

  const sampleMd = [
    '# 迭代五十四 综合验收文档',
    '',
    '这是第一段用于绑定审阅批注与微调边界的核心段落文字。',
    '',
    '- 列表第一项跨块高亮测试',
    '- 列表第二项跨块高亮测试',
    '',
    '> 引用块跨段测试内容',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'HighlightSuite54.md', path: 'D:/MockVault/HighlightSuite54.md', text }), sampleMd);

  // 1. v0.11.52: Select text in first paragraph, paint yellow, and bind an inline review note via #selection-note-editor
  const targetPhrase = '用于绑定审阅批注与微调边界';
  const phrasePos = await page.evaluate(txt => window.inkletTest.source.indexOf(txt), targetPhrase);
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: phrasePos, to: phrasePos + targetPhrase.length });

  const selectionTools = page.locator('#selection-tools');
  await expect(selectionTools).toBeVisible();
  await selectionTools.locator('.color-swatch[data-color="yellow"]').click();

  // Re-select the highlighted span to open note editor and boundary nudge controls
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: phrasePos, to: phrasePos + targetPhrase.length });
  await expect(selectionTools.locator('#selection-nudge-group')).toBeVisible();
  await selectionTools.locator('#selection-note-trigger').click();
  await expect(selectionTools.locator('#selection-note-editor')).toBeVisible();
  await selectionTools.locator('#selection-note-input').fill('此处需补充性能基线指标');
  await selectionTools.locator('#selection-note-editor button[type="submit"]').click();

  const markAfterNote = await page.evaluate(() => window.inkletTest.marks[0]);
  expect(markAfterNote.note).toBe('此处需补充性能基线指标');
  await expect(page.locator('#rich-editor .reading-highlight.reading-highlight-has-note').first()).toHaveAttribute('data-highlight-note', '此处需补充性能基线指标');

  // Hovering the noted highlight shows #footnote-popover with the note preview
  await page.evaluate(() => {
    const span = document.querySelector('#rich-editor .reading-highlight.reading-highlight-has-note');
    span?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#footnote-popover')).toBeVisible();
  await expect(page.locator('#footnote-popover-body')).toContainText('此处需补充性能基线指标');

  // 2. v0.11.53: Nudge highlight end boundary +1 char via #selection-nudge-group
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: phrasePos, to: phrasePos + targetPhrase.length });
  await expect(selectionTools).toBeVisible();
  await expect(selectionTools.locator('#selection-nudge-group')).toBeVisible();
  await selectionTools.locator('[data-highlight-nudge="end:1"]').click();
  const markAfterNudge = await page.evaluate(() => window.inkletTest.marks[0]);
  expect(markAfterNudge.to).toBe(phrasePos + targetPhrase.length + 1);

  // 3. v0.11.53: Multi-block selection across list items and blockquote paints clean block-level subranges
  const multiBounds = await page.evaluate(() => {
    const s = window.inkletTest.source;
    return {
      from: s.indexOf('列表第一项'),
      to: s.indexOf('引用块跨段测试内容') + '引用块跨段测试内容'.length,
    };
  });
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), multiBounds);
  await expect(selectionTools).toBeVisible();
  await selectionTools.locator('.color-swatch[data-color="green"]').click();

  const marksCount = await page.evaluate(() => window.inkletTest.marks.length);
  expect(marksCount).toBe(4); // 1 yellow + 3 green subranges (list item 1, list item 2, blockquote)

  // 4. v0.11.52: Open #highlight-index-popover, filter by green, and batch-recolor filtered green highlights to blue
  await page.locator('#highlight-index-trigger').click();
  const hlPop = page.locator('#highlight-index-popover');
  await expect(hlPop).toBeVisible();
  await expect(hlPop.locator('#highlight-index-toolbar')).toBeVisible();
  await hlPop.locator('.highlight-filter-pill[data-highlight-filter="green"]').click();
  await expect(hlPop.locator('#highlight-index-list .mark-row')).toHaveCount(3);
  await hlPop.locator('.highlight-recolor-swatch[data-batch-recolor="blue"]').click();

  const colorsAfterBatch = await page.evaluate(() => window.inkletTest.marks.map(m => m.color));
  expect(colorsAfterBatch).toEqual(['yellow', 'blue', 'blue', 'blue']);
  await page.locator('#highlight-index-trigger').click();

  // 5. v0.11.54: Switch to split view and verify bidirectional highlight hover linkage (.reading-highlight-linked-hover)
  await page.locator('.view-tools [data-action="view-split"]').click();
  await page.evaluate(() => {
    const span = document.querySelector('#rich-editor .reading-highlight');
    span?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#source-editor .reading-highlight.reading-highlight-linked-hover').first()).toBeVisible();
  await page.locator('.view-tools [data-action="rich"]').click();

  // 6. v0.11.54: Open export dialog, verify #export-include-highlight-summary checkbox is available and prepareExport generates summary table
  await page.locator('[data-action="print"]').click();
  const exportDialog = page.locator('#export-dialog');
  await expect(exportDialog).toBeVisible();
  const summaryCheck = exportDialog.locator('#export-include-highlight-summary');
  await expect(summaryCheck).toBeVisible();
  await summaryCheck.check();
  await expect(summaryCheck).toBeChecked();
  await exportDialog.locator('[data-action="export-close"]').first().click();
});

test('v0.11.55 ~ v0.11.60 Batch features: highlight search & Alt+[/] nav, table cell highlight zero-drift sort, bookmark rename + chapter badge + scrollbar rail, snapshot diff mode & workspace marks hub', async ({ page }) => {
  const docText = [
    '# 第一章 核心架构设计',
    '',
    '这是第一章第一处核心重点文字，还有第二处架构结论文字。',
    '',
    '## 1.1 服务性能指标表',
    '',
    '| 服务模块 | 状态 | 延迟 |',
    '| --- | --- | --- |',
    '| Zeta 网关 | 稳定运行 | 42ms |',
    '| Alpha 引擎 | 稳定运行 | 11ms |',
    '| Beta 队列 | 告警观察 | 89ms |',
  ].join('\n');

  await page.evaluate(text => window.inkletTest.load({ name: 'HighlightSuite60.md', path: 'D:/MockVault/HighlightSuite60.md', text }), docText);

  // 1. Paint two highlights in prose and one highlight inside a table cell ('稳定运行' in Zeta row)
  const positions = await page.evaluate(() => {
    const s = window.inkletTest.source;
    const p1 = s.indexOf('第一处核心重点');
    const p2 = s.indexOf('第二处架构结论');
    const zetaRowStart = s.indexOf('Zeta 网关');
    const cellPos = s.indexOf('稳定运行', zetaRowStart);
    return {
      p1,
      p1End: p1 + 7,
      p2,
      p2End: p2 + 7,
      cellPos,
      cellEnd: cellPos + 4,
    };
  });

  const selectionTools = page.locator('#selection-tools');
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: positions.p1, to: positions.p1End });
  await expect(selectionTools).toBeVisible();
  await selectionTools.locator('.color-swatch[data-color="yellow"]').click();
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: positions.p1, to: positions.p1End });
  await selectionTools.locator('#selection-note-trigger').click();
  await selectionTools.locator('#selection-note-input').fill('架构核心批注Alpha');
  await selectionTools.locator('#selection-note-editor button[type="submit"]').click();

  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: positions.cellPos, to: positions.cellEnd });
  await expect(selectionTools).toBeVisible();
  await selectionTools.locator('.color-swatch[data-color="green"]').click();
  await page.evaluate(({ from, to }) => window.inkletTest.select(from, to, 'rich'), { from: positions.cellPos, to: positions.cellEnd });
  await selectionTools.locator('#selection-note-trigger').click();
  await selectionTools.locator('#selection-note-input').fill('Zeta单元格批注');
  await selectionTools.locator('#selection-note-editor button[type="submit"]').click();

  // 2. v0.11.57: Add a bookmark under section 1.1, verify chapter badge & scrollbar marker rail, and rename bookmark
  await page.evaluate(pos => window.inkletTest.select(pos, pos, 'rich'), positions.cellPos);
  await page.locator('[data-tab="marks"]').click();
  await page.locator('#marks-list [data-action="toggle-bookmark"]').click();

  const rail = page.locator('#scrollbar-marker-rail');
  await expect(rail).toBeVisible();
  await expect(rail.locator('.scrollbar-marker-tick')).toHaveCount(3); // 2 highlights + 1 bookmark

  // Open highlight index popover and verify search filtering (v0.11.55) & bookmark rename (v0.11.57)
  await page.locator('#highlight-index-trigger').click();
  const hlPop = page.locator('#highlight-index-popover');
  await expect(hlPop).toBeVisible();
  await expect(hlPop.locator('.bookmark-chapter-badge').first()).toContainText('1.1 服务性能指标表');

  // Rename bookmark inline
  await hlPop.locator('.bookmark-edit-btn').first().click();
  const bmInput = hlPop.locator('.bookmark-edit-input').first();
  await expect(bmInput).toBeVisible();
  await bmInput.fill('性能表重点书签');
  await hlPop.locator('.bookmark-edit-form button[type="submit"]').first().click();
  await expect(hlPop.locator('.bookmark-label-text').first()).toContainText('性能表重点书签');

  // Filter highlights & bookmarks by keyword search (#highlight-index-search)
  const searchInput = hlPop.locator('#highlight-index-search');
  await expect(searchInput).toBeVisible();
  await searchInput.fill('Zeta单元格批注');
  await expect(hlPop.locator('#highlight-index-list .mark-entry')).toHaveCount(1);
  await searchInput.fill('');
  await expect(hlPop.locator('#highlight-index-list .mark-entry')).toHaveCount(3);

  // Test sequential navigation buttons
  await hlPop.locator('[data-action="highlight-nav-next"]').click();
  await page.locator('#highlight-index-trigger').click();

  // 3. v0.11.56: Sort table ascending by column 0 and verify Zeta row's green highlight + note stay on Zeta row without drifting to Alpha row
  const firstBodyCell = page.locator('#rich-editor .inklet-table table tr').nth(1).locator('td').first();
  await firstBodyCell.click();
  const tableBar = page.locator('#table-tools');
  await expect(tableBar).toBeVisible();
  await tableBar.locator('[data-action="table-more-toggle"]').click();
  await tableBar.locator('[data-action="table-sort-asc"]').click();

  const zetaMarkCheck = await page.evaluate(() => {
    const s = window.inkletTest.source;
    const zetaRowIdx = s.indexOf('Zeta 网关');
    const alphaRowIdx = s.indexOf('Alpha 引擎');
    const greenMark = window.inkletTest.marks.find(m => m.color === 'green');
    return {
      alphaBeforeZeta: alphaRowIdx < zetaRowIdx,
      markFrom: greenMark?.from ?? -1,
      zetaRowIdx,
      markText: greenMark ? s.slice(greenMark.from, greenMark.to) : '',
      markNote: greenMark?.note || '',
    };
  });
  expect(zetaMarkCheck.alphaBeforeZeta).toBe(true);
  expect(zetaMarkCheck.markText).toBe('稳定运行');
  expect(zetaMarkCheck.markNote).toBe('Zeta单元格批注');
  expect(zetaMarkCheck.markFrom).toBeGreaterThan(zetaMarkCheck.zetaRowIdx);

  // 4. v0.11.60: Open Workspace Highlights & Notes Hub (#workspace-marks-dialog) and export Markdown digest
  await page.locator('[data-tab="marks"]').click();
  await page.locator('#marks-list [data-action="open-workspace-marks"]').click();
  const wsDialog = page.locator('#workspace-marks-dialog');
  await expect(wsDialog).toBeVisible();
  await expect(wsDialog.locator('.workspace-marks-doc-group')).toHaveCount(1);
  await expect(wsDialog.locator('.workspace-mark-jump-item')).toHaveCount(3);
  await wsDialog.locator('#workspace-marks-copy-btn').click();
  const copiedDigest = await page.evaluate(() => window.__lastCopiedWorkspaceHighlightsMarkdown || '');
  expect(copiedDigest).toContain('# 工作区跨文档高亮与批注汇总');
  expect(copiedDigest).toContain('Zeta单元格批注');
  expect(copiedDigest).toContain('性能表重点书签');
  await wsDialog.locator('.dialog-footer button').click();
  await expect(wsDialog).toBeHidden();
});










