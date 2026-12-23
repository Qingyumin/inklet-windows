import { parseFragment } from 'parse5';
import { TableMap } from 'prosemirror-tables';

const blocked = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template', 'input', 'button', 'select', 'textarea']);
const blockTags = new Set(['p', 'div', 'li', 'blockquote', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const markTags = { b: 'strong', strong: 'strong', i: 'em', em: 'em', s: 'strike', del: 'strike', strike: 'strike', code: 'code' };
export const INLINE_HTML_ALLOWED_TAGS = new Set([
  'span', 'font', 'u', 'ins', 'mark', 'sub', 'sup', 'kbd', 'small', 'abbr', 'q', 'cite', 'dfn', 'var', 'samp',
]);
const SAFE_COLOR_VALUE_RE = /^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\(\s*[\d.%\s,/+-]+\)|[a-z]{3,24})$/i;
const SAFE_BORDER_VALUE_RE = /^(?:0|none|[\d.]+(?:px|pt|em|rem)\s+(?:solid|dashed|dotted|double)\s+(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\(\s*[\d.%\s,/+-]+\)|[a-z]{3,24}))$/i;
const SAFE_BOX_SPACING_RE = /^(?:0|[\d.]+(?:px|pt|em|rem|%))(?:\s+(?:0|[\d.]+(?:px|pt|em|rem|%))){0,3}$/i;
const SAFE_FONT_WEIGHT_RE = /^(?:normal|bold|bolder|lighter|[1-9]00)$/i;
const SAFE_FONT_STYLE_RE = /^(?:normal|italic|oblique)$/i;
const SAFE_FONT_SIZE_RE = /^(?:[\d.]+(?:px|pt|em|rem|%)|xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger)$/i;
const SAFE_LINE_HEIGHT_RE = /^(?:normal|[\d.]+(?:px|pt|em|rem|%)?)$/i;
const SAFE_TEXT_DECORATION_RE = /^(?:none|(?:underline|line-through|overline)(?:\s+(?:underline|line-through|overline|solid|dashed|dotted|double|wavy|#[0-9a-f]{3,8}|[a-z]{3,24}))*)$/i;
const SAFE_WHITE_SPACE_RE = /^(?:normal|nowrap|pre|pre-wrap|pre-line|break-spaces)$/i;
const SAFE_OVERFLOW_RE = /^(?:visible|hidden|scroll|auto|clip)$/i;
const SAFE_FONT_FAMILY_RE = /^[a-z0-9\u4e00-\u9fa5\s,"'-]{1,120}$/i;
const FONT_SIZE_MAP = { '1': '0.63em', '2': '0.82em', '3': '1em', '4': '1.13em', '5': '1.5em', '6': '2em', '7': '3em' };

export function sanitizeCssColor(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed || /url\s*\(|expression\s*\(|javascript:|var\s*\(|[<>\\;{}]/i.test(trimmed)) return null;
  return SAFE_COLOR_VALUE_RE.test(trimmed) ? trimmed : null;
}

export function sanitizeInlineHtmlStyle(styleText, { allowBlockBox = false } = {}) {
  if (!styleText) return '';
  const declarations = [];
  for (const part of String(styleText).split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const rawVal = part.slice(colon + 1).replace(/\s*!important\s*$/i, '').trim();
    if (!prop || !rawVal) continue;
    if (/url\s*\(|expression\s*\(|javascript:|vbscript:|data:|-moz-binding|behavior\s*:|@import|[<>\\{}]/i.test(rawVal)) continue;
    if (prop === 'color' || prop === 'background-color' || prop === 'border-color' || prop === 'border-left-color' || prop === 'border-right-color' || prop === 'border-top-color' || prop === 'border-bottom-color' || prop === 'text-decoration-color') {
      const safe = sanitizeCssColor(rawVal);
      if (safe) declarations.push(`${prop}:${safe}`);
    } else if (prop === 'background') {
      const safe = sanitizeCssColor(rawVal);
      if (safe) declarations.push(`background-color:${safe}`);
    } else if (prop === 'font-weight' && SAFE_FONT_WEIGHT_RE.test(rawVal)) {
      declarations.push(`font-weight:${rawVal.toLowerCase()}`);
    } else if (prop === 'font-style' && SAFE_FONT_STYLE_RE.test(rawVal)) {
      declarations.push(`font-style:${rawVal.toLowerCase()}`);
    } else if (prop === 'font-size' && SAFE_FONT_SIZE_RE.test(rawVal)) {
      const num = parseFloat(rawVal);
      if (Number.isFinite(num) && (num <= 0 || num > 96)) continue;
      declarations.push(`font-size:${rawVal.toLowerCase()}`);
    } else if (prop === 'font-family' && SAFE_FONT_FAMILY_RE.test(rawVal)) {
      declarations.push(`font-family:${rawVal}`);
    } else if (prop === 'line-height' && SAFE_LINE_HEIGHT_RE.test(rawVal)) {
      declarations.push(`line-height:${rawVal.toLowerCase()}`);
    } else if ((prop === 'text-decoration' || prop === 'text-decoration-line') && SAFE_TEXT_DECORATION_RE.test(rawVal)) {
      declarations.push(`${prop}:${rawVal.toLowerCase()}`);
    } else if ((prop === 'padding' || prop === 'padding-left' || prop === 'padding-right' || prop === 'padding-top' || prop === 'padding-bottom' || prop === 'border-radius') && SAFE_BOX_SPACING_RE.test(rawVal)) {
      declarations.push(`${prop}:${rawVal.toLowerCase()}`);
    } else if ((prop === 'border' || prop === 'border-left' || prop === 'border-right' || prop === 'border-top' || prop === 'border-bottom') && SAFE_BORDER_VALUE_RE.test(rawVal)) {
      declarations.push(`${prop}:${rawVal}`);
    } else if (prop === 'white-space' && SAFE_WHITE_SPACE_RE.test(rawVal)) {
      declarations.push(`white-space:${rawVal.toLowerCase()}`);
    } else if (allowBlockBox && (prop === 'margin' || prop === 'margin-top' || prop === 'margin-bottom' || prop === 'margin-left' || prop === 'margin-right') && SAFE_BOX_SPACING_RE.test(rawVal)) {
      declarations.push(`${prop}:${rawVal.toLowerCase()}`);
    } else if (allowBlockBox && (prop === 'overflow' || prop === 'overflow-x' || prop === 'overflow-y') && SAFE_OVERFLOW_RE.test(rawVal)) {
      declarations.push(`${prop}:${rawVal.toLowerCase()}`);
    } else if (allowBlockBox && prop === 'text-align') {
      const align = textAlignment(rawVal);
      if (align) declarations.push(`text-align:${align}`);
    }
  }
  return declarations.join(';');
}

export function normalizeInlineHtmlTagSpec(tagName, getAttr, rawOpen = '', rawClose = '') {
  const lower = String(tagName || '').toLowerCase();
  if (!INLINE_HTML_ALLOWED_TAGS.has(lower)) return null;
  const domTag = lower === 'font' ? 'span' : lower === 'ins' ? 'u' : lower;
  const styleParts = [];
  if (lower === 'font') {
    const color = sanitizeCssColor(getAttr('color'));
    if (color) styleParts.push(`color:${color}`);
    const face = String(getAttr('face') || '').trim();
    if (face && SAFE_FONT_FAMILY_RE.test(face)) styleParts.push(`font-family:${face}`);
    const size = String(getAttr('size') || '').trim();
    if (FONT_SIZE_MAP[size]) styleParts.push(`font-size:${FONT_SIZE_MAP[size]}`);
  }
  const safeStyle = sanitizeInlineHtmlStyle(getAttr('style'));
  if (safeStyle) styleParts.push(safeStyle);
  const titleRaw = getAttr('title');
  const title = titleRaw ? String(titleRaw).slice(0, 500) : null;
  return {
    tag: domTag,
    style: styleParts.join(';') || null,
    title,
    rawOpen: rawOpen || null,
    rawClose: rawClose || null,
  };
}

const attribute = (node, name) => node.attrs?.find(item => item.name === name)?.value;
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

export function textAlignment(value) {
  const alignment = String(value || '').trim().toLowerCase();
  return ['left', 'center', 'right', 'justify', 'start', 'end'].includes(alignment) ? alignment : null;
}

export function htmlAlignment(node, fallback = null) {
  let alignment = textAlignment(attribute(node, 'align')) || fallback;
  for (const match of (attribute(node, 'style') || '').matchAll(/(?:^|;)\s*text-align\s*:\s*(left|center|right|justify|start|end)\s*(?:!important\s*)?(?=;|$)/gi)) alignment = match[1].toLowerCase();
  return alignment;
}

export function safeLink(value) {
  if (!value || /[\u0000-\u0020\u007f]/.test(value)) return null;
  if (/^(?:https?:|mailto:)/i.test(value) || (!/^[a-z][a-z\d+.-]*:/i.test(value) && !value.startsWith('//'))) return value;
  return null;
}

export function cellContent(cell, schema) {
  const paragraphs = [];
  let inline = [];
  let paragraphAlignment = null;
  const flush = () => {
    while (inline[0]?.isText && !inline[0].text.trim()) inline.shift();
    while (inline.at(-1)?.isText && !inline.at(-1).text.trim()) inline.pop();
    if (inline.length) paragraphs.push(schema.nodes.paragraph.create({ textAlign: paragraphAlignment }, inline));
    inline = [];
    paragraphAlignment = null;
  };
  const visit = (node, marks = [], inheritedAlignment = null) => {
    if (node.nodeName === '#comment') {
      if (schema.nodes.html_comment_inline) inline.push(schema.nodes.html_comment_inline.create({ raw: '<!--' + node.data + '-->' }));
      return;
    }
    if (node.nodeName === '#text') {
      const text = node.value.replace(/[\t\r\n\f ]+/g, ' ');
      if (text) inline.push(schema.text(text, marks));
      return;
    }
    const tag = node.tagName;
    if (!tag || blocked.has(tag)) return;
    if (tag === 'table') throw new Error('Nested HTML tables are not supported');
    if (tag === 'br') { inline.push(schema.nodes.hard_break.create()); return; }
    if (tag === 'img') {
      const source = attribute(node, 'src');
      if (source && (!/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(source) || /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(source) || /^file:\/\/\//i.test(source) || /^[a-z]:[\\/]/i.test(source))) inline.push(schema.nodes.image.create({ src: source, alt: attribute(node, 'alt') || '', title: attribute(node, 'title') || null }));
      return;
    }
    const alignment = htmlAlignment(node, inheritedAlignment);
    if (blockTags.has(tag)) { flush(); paragraphAlignment = alignment; }
    if (tag === 'a' && schema.nodes.html_anchor_inline) {
      const id = attribute(node, 'id') || attribute(node, 'name');
      if (id) inline.push(schema.nodes.html_anchor_inline.create({ id, raw: '<a id="' + escapeHtml(id) + '"></a>' }));
    }
    let nextMarks = marks;
    if (markTags[tag]) nextMarks = schema.marks[markTags[tag]].create().addToSet(marks);
    if (tag === 'a') {
      const href = safeLink(attribute(node, 'href'));
      if (href) nextMarks = schema.marks.link.create({ href, title: attribute(node, 'title') || null }).addToSet(marks);
    } else if (schema.marks.html_inline && INLINE_HTML_ALLOWED_TAGS.has(tag)) {
      const spec = normalizeInlineHtmlTagSpec(tag, name => attribute(node, name));
      if (spec) nextMarks = schema.marks.html_inline.create(spec).addToSet(marks);
    }
    for (const child of node.childNodes || []) visit(child, nextMarks, alignment);
    if (blockTags.has(tag)) flush();
  };
  for (const child of cell.childNodes || []) visit(child);
  flush();
  return paragraphs.length ? paragraphs : [schema.nodes.paragraph.create()];
}

export function parseHtmlTable(source, schema) {
  const fragment = parseFragment(source, { sourceCodeLocationInfo: true });
  const meaningful = fragment.childNodes.filter(node => node.nodeName !== '#comment' && (node.nodeName !== '#text' || node.value.trim()));
  if (meaningful.length !== 1 || meaningful[0].tagName !== 'table') return null;
  const table = meaningful[0];
  if (!table.sourceCodeLocation?.endTag) return null;
  const rows = [];
  for (const child of table.childNodes) {
    if (child.tagName === 'tr') rows.push(child);
    else if (['thead', 'tbody', 'tfoot'].includes(child.tagName)) rows.push(...child.childNodes.filter(node => node.tagName === 'tr'));
    else if (child.tagName === 'caption' && child.childNodes.some(node => node.value?.trim() || node.tagName)) return null;
  }
  if (!rows.length || rows.length > 10000) return null;
  const remainingRows = new Map();
  const rowsLeft = rows.map(() => 0);
  for (let index = rows.length - 1; index >= 0; index--) {
    const group = rows[index].parentNode;
    const remaining = (remainingRows.get(group) || 0) + 1;
    remainingRows.set(group, remaining);
    rowsLeft[index] = remaining;
  }
  try {
    const result = schema.nodes.table.create({ format: 'html' }, rows.map((row, index) => {
      const inheritedAlignment = htmlAlignment(row, htmlAlignment(row.parentNode, htmlAlignment(table)));
      const cells = row.childNodes.filter(node => node.tagName === 'td' || node.tagName === 'th').map(cell => {
        const colspan = Math.max(1, Math.min(256, parseInt(attribute(cell, 'colspan'), 10) || 1));
        const requestedRows = attribute(cell, 'rowspan');
        const remaining = rowsLeft[index];
        const rowspan = requestedRows === '0' ? remaining : Math.max(1, Math.min(remaining, parseInt(requestedRows, 10) || 1));
        return schema.nodes[cell.tagName === 'th' ? 'table_header' : 'table_cell'].create({ colspan, rowspan, textAlign: htmlAlignment(cell, inheritedAlignment) }, cellContent(cell, schema));
      });
      return schema.nodes.table_row.create(null, cells);
    }));
    const occupiedUntil = new Array(256).fill(0);
    let rowIndex = 0;
    let bounded = true;
    result.forEach(row => {
      let column = 0;
      row.forEach(cell => {
        while (occupiedUntil[column] > rowIndex) column++;
        if (column + cell.attrs.colspan > 256) { bounded = false; return; }
        for (let offset = 0; offset < cell.attrs.colspan; offset++) {
          if (occupiedUntil[column + offset] > rowIndex) bounded = false;
          occupiedUntil[column + offset] = rowIndex + cell.attrs.rowspan;
        }
        column += cell.attrs.colspan;
      });
      rowIndex++;
    });
    if (!bounded) return null;
    if (TableMap.get(result).problems?.length) return null;
    result.check();
    return result;
  } catch { return null; }
}

export function htmlTableSource(table) {
  const render = node => {
    if (node.isText) {
      let text = escapeHtml(node.text);
      for (const mark of node.marks) {
        if (mark.type.name === 'link') {
          const href = safeLink(mark.attrs.href);
          if (href) text = '<a href="' + escapeHtml(href) + '"' + (mark.attrs.title ? ' title="' + escapeHtml(mark.attrs.title) + '"' : '') + '>' + text + '</a>';
        } else if (mark.type.name === 'html_inline') {
          const tag = INLINE_HTML_ALLOWED_TAGS.has(mark.attrs.tag) ? mark.attrs.tag : 'span';
          const safeStyle = sanitizeInlineHtmlStyle(mark.attrs.style);
          const attrs = (safeStyle ? ' style="' + escapeHtml(safeStyle) + '"' : '') + (mark.attrs.title ? ' title="' + escapeHtml(mark.attrs.title) + '"' : '');
          text = '<' + tag + attrs + '>' + text + '</' + tag + '>';
        } else {
          const tag = { strong: 'strong', em: 'em', strike: 's', code: 'code' }[mark.type.name];
          if (tag) text = '<' + tag + '>' + text + '</' + tag + '>';
        }
      }
      return text;
    }
    if (node.type.name === 'hard_break') return '<br>';
    if (node.type.name === 'html_comment_inline' || node.type.name === 'html_anchor_inline') return node.attrs.raw;
    if (node.type.name === 'image') return '<img src="' + escapeHtml(node.attrs.src) + '" alt="' + escapeHtml(node.attrs.alt || '') + '">';
    if (node.type.name === 'math_inline') return escapeHtml('$' + node.attrs.tex + '$');
    let content = '';
    node.forEach(child => { content += render(child); });
    const alignment = textAlignment(node.attrs.textAlign);
    return node.type.name === 'paragraph' ? '<p' + (alignment ? ' style="text-align:' + alignment + '"' : '') + '>' + content + '</p>' : content;
  };
  const rows = [];
  table.forEach(row => {
    const cells = [];
    row.forEach(cell => {
      const tag = cell.type.name === 'table_header' ? 'th' : 'td';
      const alignment = textAlignment(cell.attrs.textAlign);
      const attrs = (cell.attrs.colspan > 1 ? ' colspan="' + cell.attrs.colspan + '"' : '') + (cell.attrs.rowspan > 1 ? ' rowspan="' + cell.attrs.rowspan + '"' : '') + (alignment ? ' style="text-align:' + alignment + '"' : '');
      cells.push('<' + tag + attrs + '>' + render(cell) + '</' + tag + '>');
    });
    rows.push('<tr>' + cells.join('') + '</tr>');
  });
  return '<table>\n<tbody>\n' + rows.join('\n') + '\n</tbody>\n</table>';
}