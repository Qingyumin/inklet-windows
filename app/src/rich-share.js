import { DOMSerializer } from 'prosemirror-model';
import DOMPurify from 'dompurify';
import { parseDocument, schema, documentHeadings, CALLOUT_TYPES, parseImageLayout } from './markdown.js';
import { renderTableOfContents } from './document-toc.js';
import { tableColumnWidths } from './table-layout.js';
import { renderMarkup } from './renderers.js';
import { codeSpans, codePalette, colorForClass, prepareCodeHighlighting } from './code-highlighting.js';
import { isImagePlaceholder, readableImagePath } from './image-references.js';

export const SHARE_CARD_PALETTES = {
  jade: {
    bgStart: '#ffffff',
    bgEnd: '#f4f8f5',
    outerBg: '#edf4ef',
    border: '#cde0d6',
    title: '#1b4d3e',
    text: '#243330',
    strong: '#183a2f',
    muted: '#647870',
    accent: '#286d5a',
    codeBg: '#f3f7f4',
    codeBorder: '#d5e3db',
    inlineCodeBg: '#e8f0ec',
    inlineCodeText: '#1d5c47',
    tableHeaderBg: '#edf5f0',
    tableBorder: '#c5d8ce',
    quoteBg: '#f2f7f4',
    markBg: '#fef08a',
    markText: '#1e293b',
  },
  warm: {
    bgStart: '#fffdf9',
    bgEnd: '#f7f0e2',
    outerBg: '#f3ead9',
    border: '#e4d5be',
    title: '#5c3d1e',
    text: '#362b1e',
    strong: '#4a2f15',
    muted: '#85725c',
    accent: '#9a6324',
    codeBg: '#faf5ec',
    codeBorder: '#e5d8c3',
    inlineCodeBg: '#f2e8d5',
    inlineCodeText: '#7a4b15',
    tableHeaderBg: '#f6ede0',
    tableBorder: '#decbb0',
    quoteBg: '#faf4e8',
    markBg: '#fde68a',
    markText: '#362b1e',
  },
  dark: {
    bgStart: '#1d2724',
    bgEnd: '#141c1a',
    outerBg: '#0f1614',
    border: '#2f423d',
    title: '#8ce0c3',
    text: '#e2ece9',
    strong: '#a7f3d0',
    muted: '#8fa39d',
    accent: '#48b893',
    codeBg: '#111816',
    codeBorder: '#2b3d38',
    inlineCodeBg: '#23332f',
    inlineCodeText: '#8ce0c3',
    tableHeaderBg: '#22302c',
    tableBorder: '#354b45',
    quoteBg: '#192421',
    markBg: '#facc15',
    markText: '#141c1a',
  },
};

const CALLOUT_INLINE_PALETTES = {
  note: { border: '#3b82f6', bg: '#f2f7fd', text: '#1e3a5f', darkBg: '#17253b', darkText: '#bfdbfe' },
  tip: { border: '#22c55e', bg: '#f1faf4', text: '#1b4d32', darkBg: '#142e21', darkText: '#bbf7d0' },
  important: { border: '#8b5cf6', bg: '#f6f3fd', text: '#3d246c', darkBg: '#251a3d', darkText: '#ddd6fe' },
  warning: { border: '#f59e0b', bg: '#fdf8ee', text: '#664211', darkBg: '#362511', darkText: '#fde68a' },
  caution: { border: '#ef4444', bg: '#fdf2f2', text: '#691e1e', darkBg: '#381919', darkText: '#fecaca' },
};

function highlightCodeInline(element, text, language, colors = {}, isDark = false) {
  element.replaceChildren();
  const spans = codeSpans(text, language);
  const palette = codePalette(language, colors);
  let offset = 0;
  for (const span of spans) {
    if (span.from > offset) element.append(document.createTextNode(text.slice(offset, span.from)));
    if (span.className === 'ansi-escape-seq') { offset = span.to; continue; }
    const token = document.createElement('span');
    token.textContent = text.slice(span.from, span.to);
    const color = colorForClass(span.className, palette);
    if (color) token.style.color = isDark ? lightenHexForDark(color) : color;
    if (/ansi-bold/.test(span.className)) token.style.fontWeight = '700';
    element.append(token);
    offset = span.to;
  }
  if (offset < text.length) element.append(document.createTextNode(text.slice(offset)));
}

function lightenHexForDark(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const r = Math.min(255, Math.round(parseInt(hex.slice(1, 3), 16) * 0.55 + 140));
  const g = Math.min(255, Math.round(parseInt(hex.slice(3, 5), 16) * 0.55 + 140));
  const b = Math.min(255, Math.round(parseInt(hex.slice(5, 7), 16) * 0.55 + 140));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

async function svgMarkupToDataUrl(markup, inline = false, textColor = '#243330') {
  const holder = document.createElement('div');
  holder.innerHTML = markup;
  const svg = holder.querySelector('svg');
  if (!svg) return null;
  const viewBox = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
  const dim = (val, fb) => (val?.endsWith('ex') ? parseFloat(val) * 8.5 : val?.endsWith('em') ? parseFloat(val) * 16 : /^\d+(\.\d+)?$/.test(val || '') ? Number(val) : fb);
  let width = dim(svg.getAttribute('width'), viewBox[2] || 520);
  let height = dim(svg.getAttribute('height'), viewBox[3] || 180);
  const ratio = Math.min(1, 560 / Math.max(1, width), inline ? 38 / Math.max(1, height) : 1);
  width = Math.max(1, Math.round(width * ratio));
  height = Math.max(1, Math.round(height * ratio));
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.style.color = textColor;
  const serialized = new XMLSerializer().serializeToString(svg);
  const encoded = btoa(unescape(encodeURIComponent(serialized)));
  return { dataUrl: `data:image/svg+xml;base64,${encoded}`, width, height };
}

function applyInlineStyles(container, themeKey = 'jade') {
  const pal = SHARE_CARD_PALETTES[themeKey] || SHARE_CARD_PALETTES.jade;
  const isDark = themeKey === 'dark';

  const headingSizes = { H1: '22px', H2: '19px', H3: '17px', H4: '15.5px', H5: '14.5px', H6: '14px' };
  for (const h of container.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const size = headingSizes[h.tagName] || '16px';
    const align = h.style.textAlign ? `text-align:${h.style.textAlign};` : '';
    h.setAttribute(
      'style',
      `${align}color:${pal.title};font-weight:700;font-size:${size};margin:18px 0 10px;line-height:1.42;border-left:4px solid ${pal.accent};padding-left:10px;`
    );
  }

  for (const p of container.querySelectorAll('p')) {
    const inCell = p.closest('td, th');
    const inLi = p.closest('li');
    const align = p.style.textAlign ? `text-align:${p.style.textAlign};` : '';
    if (inCell) {
      p.setAttribute('style', `${align}margin:0;line-height:1.65;color:inherit;`);
    } else if (inLi) {
      p.setAttribute('style', `${align}margin:3px 0;line-height:1.78;color:inherit;`);
    } else {
      p.setAttribute('style', `${align}margin:10px 0;line-height:1.85;color:${pal.text};overflow-wrap:anywhere;`);
    }
  }

  for (const strong of container.querySelectorAll('strong, b')) {
    const coloredAncestor = strong.closest('[data-inline-html][style*="color"]');
    strong.setAttribute('style', coloredAncestor ? 'font-weight:700;color:inherit;' : `font-weight:700;color:${pal.strong};`);
  }
  for (const em of container.querySelectorAll('em, i')) {
    em.setAttribute('style', 'font-style:italic;');
  }
  for (const del of container.querySelectorAll('del, s, strike')) {
    const coloredAncestor = del.closest('[data-inline-html][style*="color"]');
    del.setAttribute('style', coloredAncestor ? 'color:inherit;text-decoration:line-through;' : `color:${pal.muted};text-decoration:line-through;`);
  }
  for (const mark of container.querySelectorAll('mark')) {
    if (mark.hasAttribute('data-inline-html') && mark.getAttribute('style')) continue;
    mark.setAttribute('style', `background:${pal.markBg};color:${pal.markText};padding:1px 5px;border-radius:3px;`);
  }
  for (const sup of container.querySelectorAll('sup')) {
    sup.setAttribute('style', 'font-size:0.76em;line-height:0;vertical-align:super;');
  }
  for (const sub of container.querySelectorAll('sub')) {
    sub.setAttribute('style', 'font-size:0.76em;line-height:0;vertical-align:sub;');
  }
  for (const a of container.querySelectorAll('a')) {
    a.setAttribute('style', `color:${pal.accent};text-decoration:underline;`);
  }
  for (const hr of container.querySelectorAll('hr')) {
    hr.setAttribute('style', `border:0;border-top:1px solid ${pal.border};margin:16px 0;`);
  }
  for (const list of container.querySelectorAll('ul, ol')) {
    const isTaskParent = [...list.children].some(li => li.classList?.contains('task-list-item'));
    list.setAttribute(
      'style',
      `margin:8px 0;padding-left:${isTaskParent ? '6px' : '22px'};line-height:1.8;color:${pal.text};${isTaskParent ? 'list-style:none;' : ''}`
    );
  }
  for (const li of container.querySelectorAll('li')) {
    if (li.classList.contains('task-list-item')) {
      const checked = li.classList.contains('task-list-item-checked');
      li.setAttribute('style', `list-style:none;margin:4px 0;${checked ? `color:${pal.muted};text-decoration:line-through;` : `color:${pal.text};`}`);
    } else {
      li.setAttribute('style', `margin:4px 0;color:${pal.text};`);
    }
  }

  for (const bq of container.querySelectorAll('blockquote')) {
    const calloutType = bq.getAttribute('data-callout');
    if (calloutType && CALLOUT_INLINE_PALETTES[calloutType]) {
      const cPal = CALLOUT_INLINE_PALETTES[calloutType];
      bq.setAttribute('data-rich-callout', calloutType);
      bq.setAttribute(
        'style',
        `margin:12px 0;padding:12px 15px;border:1px solid ${cPal.border}44;border-left:4px solid ${cPal.border};background:${isDark ? cPal.darkBg : cPal.bg};border-radius:8px;color:${isDark ? cPal.darkText : cPal.text};`
      );
      const header = bq.querySelector('.callout-header');
      if (header) {
        header.setAttribute('style', 'display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:700;margin-bottom:6px;font-size:0.95em;');
      }
      const badge = bq.querySelector('.callout-badge');
      if (badge) {
        badge.setAttribute('style', `font-size:11px;padding:1px 7px;border-radius:999px;border:1px solid ${cPal.border};color:${isDark ? cPal.darkText : cPal.text};`);
      }
      for (const p of bq.querySelectorAll('p')) {
        p.setAttribute('style', `margin:4px 0;line-height:1.75;color:${isDark ? cPal.darkText : cPal.text};`);
      }
    } else {
      bq.setAttribute(
        'style',
        `margin:12px 0;padding:10px 14px;border-left:3.5px solid ${pal.accent};background:${pal.quoteBg};border-radius:6px;color:${pal.text};`
      );
    }
  }

  for (const pre of container.querySelectorAll('pre')) {
    const existingPreStyle = pre.classList.contains('html-pre-block') ? (pre.getAttribute('style') || '') : '';
    const hasCustomBg = /(?:^|;)\s*background(?:-color)?\s*:/i.test(existingPreStyle);
    pre.setAttribute(
      'style',
      `margin:14px 0;padding:12px 14px;background:${pal.codeBg};border:1px solid ${pal.codeBorder};color:${hasCustomBg ? '#1e293b' : pal.text};border-radius:8px;font-family:Consolas,'Cascadia Code',monospace;font-size:13px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere;${existingPreStyle ? existingPreStyle + ';' : ''}`
    );
    const code = pre.querySelector('code');
    if (code) code.setAttribute('style', 'font-family:inherit;font-size:inherit;background:transparent;padding:0;color:inherit;');
  }

  for (const code of container.querySelectorAll('code')) {
    if (code.closest('pre')) continue;
    const coloredAncestor = code.closest('[data-inline-html][style*="color"]');
    code.setAttribute(
      'style',
      `background:${pal.inlineCodeBg};color:${coloredAncestor ? 'inherit' : pal.inlineCodeText};padding:2px 5px;border-radius:4px;font-family:Consolas,'Cascadia Code',monospace;font-size:0.9em;`
    );
  }

  for (const table of container.querySelectorAll('table')) {
    table.setAttribute(
      'style',
      `border-collapse:collapse;width:100%;margin:14px 0;font-size:13.5px;line-height:1.6;table-layout:fixed;color:${pal.text};`
    );
    for (const th of table.querySelectorAll('th')) {
      const align = th.style.textAlign ? `text-align:${th.style.textAlign};` : 'text-align:left;';
      th.setAttribute('style', `${align}border:1px solid ${pal.tableBorder};background:${pal.tableHeaderBg};padding:7px 10px;font-weight:700;vertical-align:top;overflow-wrap:anywhere;`);
    }
    for (const td of table.querySelectorAll('td')) {
      const align = td.style.textAlign ? `text-align:${td.style.textAlign};` : '';
      td.setAttribute('style', `${align}border:1px solid ${pal.tableBorder};padding:7px 10px;vertical-align:top;overflow-wrap:anywhere;`);
    }
  }
}

export async function renderRichFragmentHtml(markdownInput, {
  theme = 'jade',
  codeColors = {},
  readAsset = null,
  resolveUrl = null,
} = {}) {
  const raw = String(markdownInput || '').trim();
  const pal = SHARE_CARD_PALETTES[theme] || SHARE_CARD_PALETTES.jade;
  const isDark = theme === 'dark';
  if (!raw) {
    return `<section class="inklet-rich-copy" style="font-family:'Literata','Noto Serif SC','Microsoft YaHei',serif;color:${pal.text};line-height:1.85;font-size:16px;"></section>`;
  }

  const parsed = parseDocument(raw);
  const body = document.createElement('div');
  body.append(DOMSerializer.fromSchema(schema).serializeFragment(parsed.doc.content));

  // Column widths for tables
  const tableModels = [];
  parsed.doc.descendants(node => {
    if (node.type.name === 'table') {
      tableModels.push(node);
      return false;
    }
  });
  for (const [index, element] of [...body.querySelectorAll('table:not([data-front-matter])')].entries()) {
    if (!tableModels[index]) continue;
    const widths = tableColumnWidths(tableModels[index], 560, 13.5);
    const total = widths.reduce((sum, w) => sum + w, 0) || 1;
    element.querySelector('colgroup')?.remove();
    const cols = document.createElement('colgroup');
    for (const w of widths) {
      const col = document.createElement('col');
      col.style.width = `${((w / total) * 100).toFixed(2)}%`;
      cols.append(col);
    }
    element.prepend(cols);
  }

  for (const el of body.querySelectorAll('[data-html-comment]')) el.remove();
  const headings = documentHeadings(parsed.doc);
  for (const tocEl of body.querySelectorAll('nav[data-toc]')) renderTableOfContents(tocEl, headings);

  // Transform 5-color Callouts
  for (const bq of body.querySelectorAll('blockquote')) {
    const firstP = bq.firstElementChild;
    if (!firstP || firstP.tagName !== 'P') continue;
    const firstNode = firstP.firstChild;
    if (!firstNode || firstNode.nodeType !== 3) continue;
    const match = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+([^\r\n]*))?$/i.exec(firstNode.nodeValue || '');
    if (!match) continue;
    const type = match[1].toLowerCase();
    const meta = CALLOUT_TYPES[type];
    if (!meta) continue;
    const trailing = (match[2] || '').trim();
    const nextSibling = firstNode.nextSibling;
    const hasBreak = nextSibling && nextSibling.tagName === 'BR';
    const hasMoreBlocks = bq.children.length > 1;
    bq.classList.add('callout-block', `callout-${type}`);
    bq.setAttribute('data-callout', type);
    const header = document.createElement('div');
    header.className = `callout-header callout-header-${type}`;
    const titleSpan = document.createElement('span');
    titleSpan.className = 'callout-title';
    titleSpan.textContent = (hasBreak || hasMoreBlocks) && trailing ? trailing : meta.label;
    const badgeSpan = document.createElement('span');
    badgeSpan.className = 'callout-badge';
    badgeSpan.textContent = meta.badge;
    header.append(titleSpan, badgeSpan);
    if (hasBreak) {
      firstNode.remove();
      nextSibling.remove();
    } else if (hasMoreBlocks) {
      firstP.remove();
    } else {
      firstNode.nodeValue = trailing;
    }
    bq.prepend(header);
  }

  // Transform Task List items
  for (const li of body.querySelectorAll('li')) {
    const firstP = li.firstElementChild;
    if (!firstP || firstP.tagName !== 'P') continue;
    const firstNode = firstP.firstChild;
    if (!firstNode || firstNode.nodeType !== 3) continue;
    const match = /^(\[([ xX])\])([ \t]+|$)/.exec(firstNode.nodeValue || '');
    if (!match) continue;
    const checked = match[2].toLowerCase() === 'x';
    li.classList.add('task-list-item');
    if (checked) li.classList.add('task-list-item-checked');
    firstNode.nodeValue = (firstNode.nodeValue || '').slice(match[0].length);
    const box = document.createElement('span');
    box.className = 'task-export-box';
    box.setAttribute('style', `display:inline-block;margin-right:6px;color:${pal.accent};font-weight:700;text-decoration:none;`);
    box.textContent = checked ? '☑' : '☐';
    firstP.prepend(box);
  }

  // Footnote definitions
  for (const p of body.querySelectorAll('p')) {
    const firstNode = p.firstChild;
    if (firstNode && firstNode.nodeType === 3) {
      const defMatch = /^\[\^([^\]\n]+)\]:([ \t]*)/.exec(firstNode.nodeValue || '');
      if (defMatch) {
        const id = defMatch[1].trim();
        p.classList.add('footnote-definition-block');
        firstNode.nodeValue = (firstNode.nodeValue || '').slice(defMatch[0].length);
        const badge = document.createElement('strong');
        badge.textContent = `[${id}] `;
        p.prepend(badge);
      }
    }
  }

  // Inline ==mark==, ^sup^, ~sub~, [^fn]
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parentTag = node.parentElement?.tagName;
      if (parentTag === 'CODE' || parentTag === 'PRE' || parentTag === 'SCRIPT' || parentTag === 'STYLE') {
        return NodeFilter.FILTER_REJECT;
      }
      return /(\[\^[^\]\n]+\]|==[^=\n]+==|\^[^\^\s~][^\^\n]*?\^|(?<!~)~[^~\s][^~\n]*?~(?!~))/.test(node.nodeValue || '')
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP;
    },
  });
  const textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);
  for (const textNode of textNodes) {
    const text = textNode.nodeValue || '';
    const tokenRegex = /\[\^([^\]\n]+)\](?!:)|==([^=\n]+)==|(?<!\[\^)\^([^\^\s~][^\^\n]*?)\^|(?<!~)~([^~\s][^~\n]*?)~(?!~)/g;
    let lastIdx = 0;
    let m;
    const frag = document.createDocumentFragment();
    while ((m = tokenRegex.exec(text)) !== null) {
      if (m.index > lastIdx) frag.append(document.createTextNode(text.slice(lastIdx, m.index)));
      if (m[1] !== undefined) {
        const sup = document.createElement('sup');
        sup.textContent = `[${m[1].trim()}]`;
        frag.append(sup);
      } else if (m[2] !== undefined) {
        const mark = document.createElement('mark');
        mark.textContent = m[2];
        frag.append(mark);
      } else if (m[3] !== undefined) {
        const sup = document.createElement('sup');
        sup.textContent = m[3];
        frag.append(sup);
      } else if (m[4] !== undefined) {
        const sub = document.createElement('sub');
        sub.textContent = m[4];
        frag.append(sub);
      }
      lastIdx = m.index + m[0].length;
    }
    if (lastIdx > 0) {
      if (lastIdx < text.length) frag.append(document.createTextNode(text.slice(lastIdx)));
      textNode.replaceWith(frag);
    }
  }

  // Code syntax highlighting
  const codeElements = [...body.querySelectorAll('pre:not(.html-pre-block) > code')];
  if (codeElements.length) {
    try { await prepareCodeHighlighting(); } catch {}
    let codeIdx = 0;
    parsed.doc.descendants(node => {
      if (node.type.name === 'code_block' && codeElements[codeIdx]) {
        highlightCodeInline(codeElements[codeIdx++], node.textContent, node.attrs.params, codeColors, isDark);
      }
    });
  }

  // Math & Mermaid rendering
  const mathAndDiagrams = [...body.querySelectorAll('[data-math], [data-mermaid]')];
  for (const el of mathAndDiagrams) {
    const kind = el.hasAttribute('data-mermaid') ? 'mermaid' : el.tagName === 'SPAN' ? 'math_inline' : 'math_block';
    const expr = el.getAttribute(kind === 'mermaid' ? 'data-mermaid' : 'data-math') || '';
    try {
      const markup = await renderMarkup(kind, expr, isDark ? 'dark' : 'neutral');
      const rendered = await svgMarkupToDataUrl(markup, kind === 'math_inline', pal.text);
      if (rendered) {
        const img = document.createElement('img');
        img.src = rendered.dataUrl;
        img.width = rendered.width;
        img.height = rendered.height;
        img.alt = kind === 'mermaid' ? '图表' : expr;
        img.setAttribute(
          'style',
          kind === 'math_inline'
            ? 'display:inline-block;vertical-align:middle;max-height:2.2em;height:auto;'
            : 'display:block;margin:12px auto;max-width:100%;height:auto;'
        );
        el.replaceChildren(img);
        if (kind !== 'math_inline') el.setAttribute('style', 'text-align:center;margin:14px 0;');
      }
    } catch {
      el.textContent = expr;
    }
    el.removeAttribute('data-math');
    el.removeAttribute('data-mermaid');
  }

  // Inline / resolve images for standalone card & rich copy
  const imgElements = [...body.querySelectorAll('img')];
  for (const img of imgElements) {
    const src = img.getAttribute('src') || '';
    if (!src || src.startsWith('data:')) continue;
    if (isImagePlaceholder(src)) {
      const span = document.createElement('span');
      span.textContent = `[图片占位：${img.getAttribute('alt') || readableImagePath(src)}]`;
      span.setAttribute('style', `display:block;padding:10px;border:1px dashed ${pal.border};border-radius:6px;text-align:center;color:${pal.muted};font-size:13px;`);
      img.replaceWith(span);
      continue;
    }
    let inlined = false;
    if (readAsset && !/^https?:\/\//i.test(src)) {
      try {
        const asset = await readAsset(src);
        if (asset?.mime && asset?.data) {
          img.setAttribute('src', `data:${asset.mime};base64,${asset.data}`);
          inlined = true;
        }
      } catch {}
    }
    if (!inlined && resolveUrl) {
      try { img.setAttribute('src', resolveUrl(src)); } catch {}
    }
    const layout = parseImageLayout(img.getAttribute('title'));
    if (layout.cleanTitle) img.setAttribute('title', layout.cleanTitle);
    else img.removeAttribute('title');
    const widthPct = layout.customized ? `${layout.width}%` : '100%';
    img.setAttribute('style', `display:block;max-width:${widthPct};height:auto;margin:12px auto;border-radius:6px;`);
  }

  applyInlineStyles(body, theme);

  const sanitized = DOMPurify.sanitize(body.innerHTML, {
    ADD_DATA_URI_TAGS: ['img'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['contenteditable', 'onclick', 'onload', 'onerror'],
  });

  return `<section class="inklet-rich-copy" style="font-family:'Literata','Noto Serif SC','Microsoft YaHei',serif;color:${pal.text};line-height:1.85;font-size:16px;">${sanitized}</section>`;
}

export async function rasterizeShareCardToPng({
  sheetElement,
  theme = 'jade',
  title = '未命名手稿',
  dateText = '',
  wordCountText = '',
  bodyHtml = '',
  scale = 2,
} = {}) {
  const pal = SHARE_CARD_PALETTES[theme] || SHARE_CARD_PALETTES.jade;
  const cardWidth = 640;
  const outerPad = 24;
  const totalWidth = cardWidth + outerPad * 2;

  // Measure full unconstrained height offscreen so long documents never clip at 22 lines
  const measureHost = document.createElement('div');
  measureHost.setAttribute('aria-hidden', 'true');
  measureHost.style.cssText = `position:fixed;left:-12000px;top:0;width:${totalWidth}px;padding:${outerPad}px;box-sizing:border-box;background:${pal.outerBg};pointer-events:none;z-index:-1;`;

  const card = document.createElement('div');
  card.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  card.style.cssText = [
    `width:${cardWidth}px`,
    'box-sizing:border-box',
    'border-radius:14px',
    'padding:28px 32px',
    `border:1.5px solid ${pal.border}`,
    `border-left:6px solid ${pal.accent}`,
    `background:linear-gradient(165deg, ${pal.bgStart} 0%, ${pal.bgEnd} 100%)`,
    `color:${pal.text}`,
    `font-family:'Literata','Noto Serif SC','Microsoft YaHei',serif`,
  ].join(';');

  const header = document.createElement('div');
  header.style.cssText = `display:flex;align-items:center;justify-content:space-between;gap:12px;padding-bottom:14px;margin-bottom:16px;border-bottom:1.5px solid ${pal.border};`;
  const titleEl = document.createElement('div');
  titleEl.style.cssText = `font-size:19px;font-weight:700;color:${pal.title};line-height:1.35;`;
  titleEl.textContent = title;
  const dateEl = document.createElement('div');
  dateEl.style.cssText = `font-size:12px;color:${pal.muted};white-space:nowrap;`;
  dateEl.textContent = dateText;
  header.append(titleEl, dateEl);

  const content = document.createElement('div');
  content.style.cssText = 'min-height:80px;overflow-wrap:anywhere;';
  content.innerHTML = bodyHtml || sheetElement?.querySelector('#share-card-body')?.innerHTML || '';

  // Remove any external network images that could taint the foreignObject canvas
  for (const img of content.querySelectorAll('img')) {
    const src = img.getAttribute('src') || '';
    if (!src.startsWith('data:')) {
      const altSpan = document.createElement('span');
      altSpan.textContent = `[图片：${img.getAttribute('alt') || '外链图像'}]`;
      altSpan.style.cssText = `display:inline-block;padding:4px 8px;border:1px dashed ${pal.border};border-radius:4px;color:${pal.muted};font-size:12px;`;
      img.replaceWith(altSpan);
    }
  }

  const footer = document.createElement('div');
  footer.style.cssText = `display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:22px;padding-top:12px;border-top:1px dashed ${pal.border};font-size:11.5px;color:${pal.muted};`;
  const wcEl = document.createElement('span');
  wcEl.textContent = wordCountText;
  const brandEl = document.createElement('span');
  brandEl.style.fontWeight = '600';
  brandEl.textContent = 'Inklet 墨点 · 沉浸式读写工作台';
  footer.append(wcEl, brandEl);

  card.append(header, content, footer);
  measureHost.append(card);
  document.body.append(measureHost);

  let measuredHeight = 420;
  try {
    measuredHeight = Math.max(320, Math.ceil(measureHost.getBoundingClientRect().height));
    const maxCanvasSide = 14000;
    const effectiveScale = Math.min(scale, maxCanvasSide / Math.max(totalWidth, measuredHeight));

    const wrapper = document.createElement('div');
    wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    wrapper.style.cssText = `width:${totalWidth}px;height:${measuredHeight}px;padding:${outerPad}px;box-sizing:border-box;background:${pal.outerBg};margin:0;`;
    wrapper.append(card.cloneNode(true));

    const xhtml = new XMLSerializer().serializeToString(wrapper);
    const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${measuredHeight}" viewBox="0 0 ${totalWidth} ${measuredHeight}"><foreignObject x="0" y="0" width="100%" height="100%">${xhtml}</foreignObject></svg>`;
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;

    const img = new Image();
    img.decoding = 'sync';
    const loaded = new Promise((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = err => reject(err);
    });
    img.src = svgDataUrl;
    await loaded;

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(totalWidth * effectiveScale));
    canvas.height = Math.max(1, Math.round(measuredHeight * effectiveScale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return {
      dataUrl: canvas.toDataURL('image/png'),
      width: canvas.width,
      height: canvas.height,
      logicalHeight: measuredHeight,
    };
  } finally {
    measureHost.remove();
  }
}
