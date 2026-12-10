import { parseFragment } from 'parse5';

const IGNORED_TAGS = new Set([
  'script', 'style', 'noscript', 'iframe', 'object', 'embed', 'svg', 'canvas',
  'meta', 'link', 'head', 'title', 'template', 'select', 'option', 'button', 'textarea',
]);

const RICH_MARKUP_RE = /<(?:h[1-6]|strong|b|em|i|del|s|strike|mark|sup|sub|code|pre|blockquote|ul|ol|li|table|thead|tbody|tr|th|td|a|img|hr)\b/i;

function attr(node, name) {
  return node?.attrs?.find(item => item.name.toLowerCase() === name)?.value || '';
}

function inlineStyleMap(styleText) {
  const map = new Map();
  if (!styleText) return map;
  for (const part of String(styleText).split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim().toLowerCase();
    if (key && val) map.set(key, val);
  }
  return map;
}

function safeHref(url) {
  const raw = String(url || '').trim();
  if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  if (/^(?:javascript|vbscript|data):/i.test(raw)) return null;
  return raw;
}

function safeImageSrc(url) {
  const raw = String(url || '').trim();
  if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  if (/^(?:javascript|vbscript):/i.test(raw)) return null;
  if (/^data:/i.test(raw) && !/^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,/i.test(raw)) return null;
  return raw;
}

function rawTextOf(node) {
  if (!node) return '';
  if (node.nodeName === '#text') return node.value || '';
  if (node.tagName === 'br') return '\n';
  if (IGNORED_TAGS.has(node.tagName)) return '';
  return (node.childNodes || []).map(rawTextOf).join('');
}

function detectCodeLanguage(preNode, codeNode) {
  for (const target of [codeNode, preNode]) {
    if (!target) continue;
    const dataLang = attr(target, 'data-language') || attr(target, 'data-lang') || attr(target, 'lang');
    if (dataLang && /^[a-z0-9+#_-]+$/i.test(dataLang.trim())) return dataLang.trim().toLowerCase();
    const cls = attr(target, 'class');
    const match = /(?:language-|lang-|brush:\s*|hljs\s+)([a-z0-9+#_-]+)/i.exec(cls);
    if (match) return match[1].toLowerCase();
  }
  return '';
}

function wrapInlineMarker(content, open, close = open) {
  if (!content) return '';
  const lead = /^\s+/.exec(content)?.[0] || '';
  const trail = /\s+$/.exec(content)?.[0] || '';
  const core = content.slice(lead.length, content.length - trail.length);
  if (!core) return content;
  return `${lead}${open}${core}${close}${trail}`;
}

function serializeInlineChildren(nodes, ctx = {}) {
  return (nodes || []).map(child => serializeInlineNode(child, ctx)).join('');
}

function serializeInlineNode(node, ctx = {}) {
  if (!node) return '';
  if (node.nodeName === '#comment') return '';
  if (node.nodeName === '#text') {
    let text = String(node.value || '').replace(/\u00a0/g, ' ');
    if (!ctx.preserveWhitespace) {
      text = text.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ');
    }
    return text;
  }
  const tag = (node.tagName || '').toLowerCase();
  if (!tag || IGNORED_TAGS.has(tag)) return '';
  if (tag === 'br') return ctx.inTable ? '<br>' : '\n';
  if (tag === 'input') {
    if (attr(node, 'type').toLowerCase() === 'checkbox') {
      const checked = node.attrs?.some(a => a.name.toLowerCase() === 'checked');
      return checked ? '[x] ' : '[ ] ';
    }
    return '';
  }
  if (tag === 'img') {
    const src = safeImageSrc(attr(node, 'src'));
    if (!src) return '';
    const alt = attr(node, 'alt').replace(/[\[\]\r\n]/g, ' ').trim() || '图片';
    return `![${alt}](${src})`;
  }
  if (tag === 'code' || tag === 'kbd' || tag === 'samp') {
    const code = rawTextOf(node).replace(/\r?\n/g, ' ').trim();
    if (!code) return '';
    const fence = code.includes('`') ? '``' : '`';
    const pad = code.startsWith('`') || code.endsWith('`') ? ' ' : '';
    return `${fence}${pad}${code}${pad}${fence}`;
  }

  let inner = serializeInlineChildren(node.childNodes, ctx);
  if (!inner) return '';

  const styles = inlineStyleMap(attr(node, 'style'));
  const isBoldTag = tag === 'strong' || tag === 'b';
  const isItalicTag = tag === 'em' || tag === 'i';
  const isStrikeTag = tag === 'del' || tag === 's' || tag === 'strike';
  const isMarkTag = tag === 'mark';
  const isSupTag = tag === 'sup';
  const isSubTag = tag === 'sub';

  const weight = styles.get('font-weight') || '';
  const styleBold = !isBoldTag && (weight === 'bold' || weight === 'bolder' || Number(weight) >= 600);
  const styleItalic = !isItalicTag && styles.get('font-style') === 'italic';
  const textDeco = styles.get('text-decoration') || styles.get('text-decoration-line') || '';
  const styleStrike = !isStrikeTag && textDeco.includes('line-through');

  if (tag === 'a') {
    const href = safeHref(attr(node, 'href'));
    const label = inner.trim();
    if (!label) return '';
    if (!href || href === label) return label;
    return `[${label}](${href})`;
  }
  if (isSupTag) inner = wrapInlineMarker(inner, '^');
  if (isSubTag) inner = wrapInlineMarker(inner, '~');
  if (isMarkTag) inner = wrapInlineMarker(inner, '==');
  if (isStrikeTag || styleStrike) inner = wrapInlineMarker(inner, '~~');
  if (isItalicTag || styleItalic) inner = wrapInlineMarker(inner, '*');
  if (isBoldTag || styleBold) inner = wrapInlineMarker(inner, '**');
  return inner;
}

function collectTableRows(tableNode) {
  const rows = [];
  const walk = parent => {
    for (const child of parent.childNodes || []) {
      const tag = (child.tagName || '').toLowerCase();
      if (tag === 'tr') rows.push(child);
      else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') walk(child);
    }
  };
  walk(tableNode);
  return rows;
}

function cellAlignmentMarker(cellNode) {
  const alignAttr = attr(cellNode, 'align').toLowerCase();
  const styleAlign = inlineStyleMap(attr(cellNode, 'style')).get('text-align') || '';
  const align = styleAlign || alignAttr;
  if (align === 'center') return ':---:';
  if (align === 'right' || align === 'end') return '---:';
  if (align === 'left' || align === 'start') return ':---';
  return '---';
}

function serializeTable(tableNode) {
  const trNodes = collectTableRows(tableNode);
  if (!trNodes.length) return '';
  const matrix = [];
  const alignments = [];

  for (let r = 0; r < trNodes.length; r++) {
    const cells = (trNodes[r].childNodes || []).filter(c => {
      const t = (c.tagName || '').toLowerCase();
      return t === 'th' || t === 'td';
    });
    if (!cells.length) continue;
    const rowValues = [];
    for (let c = 0; c < cells.length; c++) {
      const cell = cells[c];
      if (matrix.length === 0) alignments.push(cellAlignmentMarker(cell));
      const colspan = Math.min(20, Math.max(1, parseInt(attr(cell, 'colspan') || '1', 10) || 1));
      const parts = [];
      for (const child of cell.childNodes || []) {
        const childTag = (child.tagName || '').toLowerCase();
        if (childTag === 'p' || childTag === 'div') {
          const seg = serializeInlineChildren(child.childNodes, { inTable: true }).trim();
          if (seg) parts.push(seg);
        } else {
          const seg = serializeInlineNode(child, { inTable: true });
          if (seg) parts.push(seg);
        }
      }
      const cellText = parts
        .join(' ')
        .replace(/\r?\n+/g, '<br>')
        .replace(/\|/g, '\\|')
        .replace(/ {2,}/g, ' ')
        .trim();
      rowValues.push(cellText);
      for (let extra = 1; extra < colspan; extra++) {
        if (matrix.length === 0) alignments.push('---');
        rowValues.push('');
      }
    }
    matrix.push(rowValues);
  }

  if (!matrix.length) return '';
  const colCount = Math.max(...matrix.map(r => r.length));
  if (colCount === 0) return '';
  while (alignments.length < colCount) alignments.push('---');

  const padRow = row => {
    const padded = [...row];
    while (padded.length < colCount) padded.push('');
    return '| ' + padded.map(v => v || ' ').join(' | ') + ' |';
  };

  const lines = [
    padRow(matrix[0]),
    '| ' + alignments.slice(0, colCount).join(' | ') + ' |',
    ...matrix.slice(1).map(padRow),
  ];
  return lines.join('\n');
}

function serializeList(listNode, depth = 0) {
  const ordered = (listNode.tagName || '').toLowerCase() === 'ol';
  const start = Math.max(1, parseInt(attr(listNode, 'start') || '1', 10) || 1);
  const items = (listNode.childNodes || []).filter(c => (c.tagName || '').toLowerCase() === 'li');
  const lines = [];
  const indent = '  '.repeat(depth);

  items.forEach((li, idx) => {
    const prefix = ordered ? `${start + idx}. ` : '- ';
    let inlineBuf = '';
    const subBlocks = [];
    let taskMarker = '';

    // Check task item attributes (Feishu / Notion / GitHub task lists)
    const dataChecked = attr(li, 'data-checked') || attr(li, 'data-task-checked');
    if (dataChecked === 'true' || dataChecked === 'checked') taskMarker = '[x] ';
    else if (dataChecked === 'false' || dataChecked === 'unchecked') taskMarker = '[ ] ';

    for (const child of li.childNodes || []) {
      const cTag = (child.tagName || '').toLowerCase();
      if (cTag === 'ul' || cTag === 'ol') {
        const nested = serializeList(child, depth + 1);
        if (nested) subBlocks.push(nested);
      } else if (cTag === 'p' || cTag === 'div') {
        const seg = serializeInlineChildren(child.childNodes).trim();
        if (seg) {
          if (!inlineBuf) inlineBuf = seg;
          else subBlocks.push(`${indent}  ${seg}`);
        }
      } else if (cTag === 'pre') {
        const preBlock = serializeBlockNode(child, depth + 1).trim();
        if (preBlock) subBlocks.push(preBlock.split('\n').map(l => `${indent}  ${l}`).join('\n'));
      } else {
        inlineBuf += serializeInlineNode(child);
      }
    }

    let cleaned = inlineBuf.replace(/\s*\n\s*/g, ' ').replace(/^(\[[ xX]\])\s+/, '$1 ').trim();
    if (taskMarker && !/^\[[ xX]\]\s/.test(cleaned)) {
      cleaned = taskMarker + cleaned;
    }
    if (cleaned || subBlocks.length) {
      lines.push(`${indent}${prefix}${cleaned}`);
      for (const sub of subBlocks) lines.push(sub);
    }
  });

  return lines.join('\n');
}

const BLOCK_CONTAINERS = new Set([
  'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'figure', 'figcaption', 'body', 'html', 'dd', 'dl', 'dt',
]);

function hasBlockChild(node) {
  return (node.childNodes || []).some(child => {
    const t = (child.tagName || '').toLowerCase();
    return BLOCK_CONTAINERS.has(t) || /^(?:p|h[1-6]|ul|ol|pre|blockquote|table|hr)$/.test(t);
  });
}

function serializeBlockChildren(nodes, depth = 0) {
  const blocks = [];
  let inlineRun = [];

  const flushInline = () => {
    if (!inlineRun.length) return;
    const text = serializeInlineChildren(inlineRun)
      .split('\n')
      .map(line => line.trim())
      .join('\n')
      .trim();
    inlineRun = [];
    if (text) blocks.push(text);
  };

  for (const child of nodes || []) {
    if (child.nodeName === '#comment') continue;
    const tag = (child.tagName || '').toLowerCase();
    if (IGNORED_TAGS.has(tag)) continue;
    const isBlock = BLOCK_CONTAINERS.has(tag) || /^(?:p|h[1-6]|ul|ol|pre|blockquote|table|hr)$/.test(tag);
    if (isBlock) {
      flushInline();
      const rendered = serializeBlockNode(child, depth);
      if (rendered && rendered.trim()) blocks.push(rendered.trim());
    } else {
      inlineRun.push(child);
    }
  }
  flushInline();
  return blocks.join('\n\n');
}

function serializeBlockNode(node, depth = 0) {
  const tag = (node.tagName || '').toLowerCase();
  if (!tag || IGNORED_TAGS.has(tag)) return '';

  if (/^h([1-6])$/.test(tag)) {
    const level = Number(tag[1]);
    const text = serializeInlineChildren(node.childNodes).replace(/\s*\n\s*/g, ' ').trim();
    return text ? `${'#'.repeat(level)} ${text}` : '';
  }

  if (tag === 'hr') return '---';

  if (tag === 'pre') {
    const codeChild = (node.childNodes || []).find(c => (c.tagName || '').toLowerCase() === 'code') || null;
    const lang = detectCodeLanguage(node, codeChild);
    const rawCode = rawTextOf(codeChild || node).replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
    const fence = rawCode.includes('```') ? '~~~~' : '```';
    return `${fence}${lang}\n${rawCode}\n${fence}`;
  }

  if (tag === 'blockquote') {
    const inner = serializeBlockChildren(node.childNodes, depth);
    if (!inner) return '';
    return inner.split('\n').map(line => (line.trim() ? `> ${line}` : '>')).join('\n');
  }

  if (tag === 'ul' || tag === 'ol') {
    return serializeList(node, depth);
  }

  if (tag === 'table') {
    return serializeTable(node);
  }

  if (tag === 'p') {
    const content = serializeInlineChildren(node.childNodes)
      .split('\n')
      .map(l => l.trim())
      .join('  \n')
      .trim();
    return content;
  }

  if (BLOCK_CONTAINERS.has(tag)) {
    if (hasBlockChild(node)) {
      return serializeBlockChildren(node.childNodes, depth);
    }
    return serializeInlineChildren(node.childNodes)
      .split('\n')
      .map(l => l.trim())
      .join('\n')
      .trim();
  }

  return serializeInlineNode(node);
}

export function htmlToMarkdown(html) {
  const input = String(html || '').trim();
  if (!input) return '';
  // Strip Office / Windows clipboard comments
  const cleaned = input
    .replace(/<!--StartFragment-->|<!--EndFragment-->/gi, '')
    .replace(/<\?xml[^>]*>/gi, '');
  const fragment = parseFragment(cleaned);
  return serializeBlockChildren(fragment.childNodes)
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseTsvGrid(rawInput) {
  const raw = String(rawInput ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n+$/, '');
  if (!raw) return [];
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  let i = 0;
  const len = raw.length;
  while (i < len) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && raw[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell === '') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === '\t') {
      row.push(cell);
      cell = '';
      i++;
      continue;
    }
    if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
      continue;
    }
    cell += ch;
    i++;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function isNumericTableValue(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  const cleaned = s.replace(/^(?:[¥￥$€£₩]|USD|CNY|RMB|EUR)\s*/i, '').replace(/\s*[%‰‱]$/, '').replace(/[,，]/g, '').trim();
  if (!cleaned) return false;
  return /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(cleaned);
}

function inferTsvColumnAlignment(rows, colIdx) {
  if (rows.length < 2) return '---';
  let nonEmpty = 0;
  let numericCount = 0;
  for (let r = 1; r < rows.length; r++) {
    const val = String(rows[r]?.[colIdx] ?? '').trim();
    if (!val || val === '-' || val === '—' || val === 'N/A') continue;
    nonEmpty++;
    if (isNumericTableValue(val)) numericCount++;
  }
  if (nonEmpty >= 1 && numericCount === nonEmpty) {
    // Avoid right-aligning pure 4-digit year columns or leading-zero ID codes like "0012"
    const allLeadingZeroOrId = rows.slice(1).every(r => {
      const v = String(r?.[colIdx] ?? '').trim();
      return !v || /^0\d+$/.test(v);
    });
    if (!allLeadingZeroOrId) return '---:';
  }
  return '---';
}

export function tsvToMarkdownTable(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
  if (!raw.includes('\t')) return null;
  const rows = parseTsvGrid(raw);
  if (rows.length < 2) {
    // Allow header+row only when there are >=2 logical rows; single-line tab text might just be indented code
    return null;
  }
  const colCounts = rows.map(r => r.length);
  const maxCols = Math.max(...colCounts);
  const minCols = Math.min(...colCounts);
  if (maxCols < 2 || minCols < 2) return null;
  // Avoid converting code blocks with indentation tabs where column counts vary wildly
  if (maxCols - minCols > 2) return null;

  const escapeCell = value => String(value || '')
    .trim()
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, '<br>');

  const formatRow = row => {
    const padded = [...row];
    while (padded.length < maxCols) padded.push('');
    return '| ' + padded.map(v => escapeCell(v) || ' ').join(' | ') + ' |';
  };

  const alignments = Array.from({ length: maxCols }, (_, colIdx) => inferTsvColumnAlignment(rows, colIdx));
  const separator = '| ' + alignments.join(' | ') + ' |';
  return [formatRow(rows[0]), separator, ...rows.slice(1).map(formatRow)].join('\n');
}

export function isPositionInsideCodeFence(source, pos) {
  if (typeof source !== 'string' || pos <= 0) return false;
  const prefix = source.slice(0, Math.min(pos, source.length));
  const lines = prefix.split(/\r?\n/);
  let openFence = null;
  for (let i = 0; i < lines.length - 1; i++) {
    const trimmed = lines[i].trimStart();
    const match = /^(`{3,}|~{3,})/.exec(trimmed);
    if (!match) continue;
    const marker = match[1];
    if (!openFence) {
      openFence = marker;
    } else if (marker[0] === openFence[0] && marker.length >= openFence.length && /^\s*$/.test(trimmed.slice(marker.length))) {
      openFence = null;
    }
  }
  return openFence !== null;
}

export function smartPasteMarkdown({ html = '', plain = '' } = {}) {
  const plainText = String(plain || '').replace(/\r\n/g, '\n');

  // 1. Check TSV (Excel / Numbers / Google Sheets plain tab grid) first if HTML is just a simple table or absent
  const tsvTable = tsvToMarkdownTable(plainText);

  if (html && RICH_MARKUP_RE.test(html)) {
    // Skip VS Code / IDE syntax-highlighted code spans wrapped only in <div><span>
    const isOnlyEditorSpans = !/<(?:h[1-6]|strong|b|em|i|del|s|strike|mark|sup|sub|blockquote|ul|ol|li|table|a|img|hr)\b/i.test(html)
      && !/<pre\b/i.test(html);
    if (!isOnlyEditorSpans) {
      const converted = htmlToMarkdown(html);
      if (converted && converted !== plainText.trim()) {
        return { converted: true, kind: /<table\b/i.test(html) ? 'table' : 'html', markdown: converted };
      }
    }
  }

  if (tsvTable) {
    return { converted: true, kind: 'tsv', markdown: tsvTable };
  }

  return { converted: false, kind: 'plain', markdown: plainText };
}
