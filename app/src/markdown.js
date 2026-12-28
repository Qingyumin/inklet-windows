import MarkdownIt from 'markdown-it';
import texmath from 'markdown-it-texmath';
import { Schema } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { schema as baseSchema, MarkdownParser, MarkdownSerializer, defaultMarkdownParser, defaultMarkdownSerializer } from 'prosemirror-markdown';
import { tableNodes } from 'prosemirror-tables';
import { isMap, parseDocument as parseYamlDocument, stringify as stringifyYaml } from 'yaml';
import { minimalChange, replaceText } from '../../core/document.mjs';
import { INLINE_HTML_ALLOWED_TAGS, normalizeInlineHtmlTagSpec, parseHtmlTable, htmlTableSource, safeLink, sanitizeInlineHtmlStyle, textAlignment } from './html-tables.js';
import { htmlBlockTag, parseHtmlBlock, htmlBlockSource, parseHtmlAnchor } from './html-blocks.js';

function frontMatterValue(value) {
  if (value == null) return '';
  if (typeof value !== 'object') return String(value);
  return stringifyYaml(value, { collectionStyle: 'flow', lineWidth: 0 }).trim();
}

function isTagLikeFrontMatterKey(key) {
  return /^(tags?|categories|category|keywords?|labels?|标签|分类|关键词)$/i.test(String(key || '').trim());
}

function parseTagItems(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  const unwrapped = text.startsWith('[') && text.endsWith(']') ? text.slice(1, -1).trim() : text;
  if (!unwrapped) return [];
  const items = unwrapped.split(/[,，]/).map(item => item.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  return items.length ? items : [text];
}

function frontMatterDom(node) {
  const entries = Array.isArray(node.attrs.entries) ? node.attrs.entries : [];
  const captionNode = ['caption', { class: 'front-matter-card-caption' },
    ['div', { class: 'front-matter-card-bar' },
      ['span', { class: 'front-matter-card-title' },
        ['span', { class: 'front-matter-card-dot', 'aria-hidden': 'true' }],
        ['span', {}, 'YAML 文档属性'],
        ['span', { class: 'front-matter-card-count' }, `${entries.length} 项`],
      ],
      ['button', {
        type: 'button',
        class: 'front-matter-collapse-btn',
        'data-front-matter-toggle': '',
        'aria-expanded': 'true',
        title: '收起或展开 YAML 文档属性',
      }, '收起属性'],
    ],
  ];
  const bodyRows = entries.map(entry => {
    const key = String(entry.key ?? '');
    const value = String(entry.value ?? '');
    if (isTagLikeFrontMatterKey(key) && value) {
      const tags = parseTagItems(value);
      const pillNodes = [];
      tags.forEach((tag, idx) => {
        if (idx > 0) pillNodes.push(['span', { class: 'front-matter-tag-sep', 'aria-hidden': 'true' }, ', ']);
        pillNodes.push(['span', { class: 'front-matter-tag-pill' }, tag]);
      });
      return ['tr', { 'data-fm-kind': 'tags' }, ['th', { scope: 'row' }, key], ['td', {}, ['span', { class: 'front-matter-tag-list', 'data-raw-value': value }, ...pillNodes]]];
    }
    return ['tr', {}, ['th', { scope: 'row' }, key], ['td', {}, value]];
  });
  return ['table', { class: 'front-matter-properties', 'data-front-matter': '', 'aria-label': 'YAML 属性' },
    captionNode,
    ['tbody', {}, ...bodyRows]];
}

const mathSpec = inline => ({
  group: inline ? 'inline' : 'block', inline, atom: true, selectable: true,
  attrs: { tex: { default: '' } },
  toDOM: node => [inline ? 'span' : 'div', { 'data-math': node.attrs.tex, class: inline ? 'math-inline' : 'math-block' }, node.attrs.tex],
  parseDOM: [{ tag: inline ? 'span[data-math]' : 'div[data-math]', getAttrs: element => ({ tex: element.getAttribute('data-math') }) }],
});

const tables = tableNodes({ tableGroup: 'block', cellContent: 'paragraph+', cellAttributes: {
  textAlign: {
    default: null,
    getFromDOM: element => textAlignment(element.style.textAlign || element.getAttribute('align')),
    setDOMAttr: (value, attrs) => { if (textAlignment(value)) attrs.style = (attrs.style || '') + 'text-align:' + value + ';'; },
  },
} });
tables.table.attrs = { format: { default: 'markdown' } };
const paragraph = { ...baseSchema.spec.nodes.get('paragraph'), attrs: { textAlign: { default: null } },
  toDOM: node => ['p', textAlignment(node.attrs.textAlign) ? { style: 'text-align:' + node.attrs.textAlign } : {}, 0],
  parseDOM: [{ tag: 'p', getAttrs: element => ({ textAlign: textAlignment(element.style.textAlign || element.getAttribute('align')) }) }],
};
const lineBreak = { ...baseSchema.spec.nodes.get('hard_break'),
  attrs: { soft: { default: false } },
  toDOM: node => ['br', node.attrs.soft ? { 'data-source-break': 'soft' } : {}],
  parseDOM: [{ tag: 'br[data-source-break="soft"]', getAttrs: () => ({ soft: true }) }, { tag: 'br' }],
};
const heading = { ...baseSchema.spec.nodes.get('heading'),
  content: 'inline*',
  attrs: { level: { default: 1 }, textAlign: { default: null } },
  toDOM: node => ['h' + node.attrs.level, textAlignment(node.attrs.textAlign) ? { style: 'text-align:' + node.attrs.textAlign } : {}, 0],
  parseDOM: Array.from({ length: 6 }, (_, index) => ({ tag: 'h' + (index + 1), getAttrs: element => ({ level: index + 1, get textAlign() { return textAlignment(element.style.textAlign || element.getAttribute('align')); } }) })),
};
const anchorSpec = inline => ({
  group: inline ? 'inline' : 'block', inline, atom: true, selectable: false,
  attrs: { raw: { default: '' }, id: { default: '' } },
  toDOM: node => [inline ? 'span' : 'div', { class: 'html-anchor', 'data-html-anchor': node.attrs.id, id: 'inklet-anchor-' + encodeURIComponent(node.attrs.id), 'aria-hidden': 'true' }],
});

export const schema = new Schema({
  nodes: baseSchema.spec.nodes.update('paragraph', paragraph).update('heading', heading).update('hard_break', lineBreak).append(tables).append({
    html_block: {
      group: 'block', content: 'block+', defining: true, isolating: true,
      attrs: { raw: { default: '' }, original: { default: '' }, tag: { default: 'div' }, textAlign: { default: null }, pageBreakBefore: { default: false }, pageBreakAfter: { default: false } },
      toDOM: node => ['div', { class: 'html-block', 'data-html-block': '', ...(textAlignment(node.attrs.textAlign) ? { style: 'text-align:' + node.attrs.textAlign } : {}), ...(node.attrs.pageBreakBefore ? { 'data-html-break-before': '' } : {}), ...(node.attrs.pageBreakAfter ? { 'data-html-break-after': '' } : {}) }, 0],
      parseDOM: [{ tag: 'div[data-html-block]', getAttrs: element => ({ textAlign: textAlignment(element.style.textAlign), pageBreakBefore: element.hasAttribute('data-html-break-before'), pageBreakAfter: element.hasAttribute('data-html-break-after') }) }],
    },
    html_pre: {
      group: 'block', content: 'inline*', code: true, defining: true,
      attrs: { style: { default: null } },
      toDOM: node => {
        const safePreStyle = sanitizeInlineHtmlStyle(node.attrs.style, { allowBlockBox: true });
        return ['pre', { class: 'html-pre-block', 'data-html-pre': '', ...(safePreStyle ? { style: safePreStyle } : {}) }, ['code', 0]];
      },
      parseDOM: [{ tag: 'pre[data-html-pre]', preserveWhitespace: 'full', getAttrs: element => ({ style: sanitizeInlineHtmlStyle(element.getAttribute('style'), { allowBlockBox: true }) || null }) }],
    },
    html_anchor: anchorSpec(false),
    html_anchor_inline: anchorSpec(true),
    html_comment: {
      group: 'block', atom: true, selectable: false,
      attrs: { raw: { default: '' } },
      toDOM: () => ['div', { hidden: '', 'data-html-comment': '', 'aria-hidden': 'true' }],
    },
    html_comment_inline: {
      group: 'inline', inline: true, atom: true, selectable: false,
      attrs: { raw: { default: '' } },
      toDOM: () => ['span', { hidden: '', 'data-html-comment': '', 'aria-hidden': 'true' }],
    },
    front_matter: {
      group: 'block', atom: true, selectable: true,
      attrs: { raw: { default: '' }, entries: { default: [] } },
      toDOM: frontMatterDom,
      parseDOM: [{ tag: 'table[data-front-matter]', getAttrs: element => ({
        raw: '',
        entries: [...element.querySelectorAll('tbody tr, tr')].filter(row => row.querySelector('th')).map(row => {
          const td = row.querySelector('td');
          const rawSpan = td?.querySelector('[data-raw-value]');
          return {
            key: row.querySelector('th')?.textContent || '',
            value: rawSpan ? (rawSpan.getAttribute('data-raw-value') || '') : (td?.textContent || ''),
          };
        }),
      }) }],
    },
    math_inline: mathSpec(true),
    math_block: mathSpec(false),
    toc: {
      group: 'block', atom: true, selectable: true,
      attrs: { marker: { default: '[TOC]' } },
      toDOM: () => ['nav', { class: 'document-toc', 'data-toc': '', 'aria-label': '文档目录' }],
      parseDOM: [{ tag: 'nav[data-toc]' }],
    },
    page_break: {
      group: 'block', atom: true, selectable: false,
      attrs: { marker: { default: '<!-- pagebreak -->' } },
      toDOM: () => ['div', { class: 'document-pagebreak', 'data-pagebreak': '', 'aria-label': '分页' }],
      parseDOM: [{ tag: 'div[data-pagebreak]' }],
    },
    mermaid: {
      group: 'block', atom: true, selectable: true,
      attrs: { code: { default: '' } },
      toDOM: node => ['div', { 'data-mermaid': node.attrs.code, class: 'diagram-block' }, node.attrs.code],
      parseDOM: [{ tag: 'div[data-mermaid]', getAttrs: element => ({ code: element.getAttribute('data-mermaid') }) }],
    },
  }),
  marks: {
    html_inline: {
      attrs: {
        tag: { default: 'span' },
        style: { default: null },
        title: { default: null },
        rawOpen: { default: null },
        rawClose: { default: null },
      },
      excludes: '',
      toDOM: mark => {
        const rawTag = mark.attrs.tag;
        let tag = 'span';
        if (rawTag === 'b' || rawTag === 'strong') tag = 'strong';
        else if (rawTag === 'i' || rawTag === 'em') tag = 'em';
        else if (rawTag === 's' || rawTag === 'del' || rawTag === 'strike') tag = 's';
        else if (rawTag === 'ins') tag = 'u';
        else if (INLINE_HTML_ALLOWED_TAGS.has(rawTag) && rawTag !== 'font') tag = rawTag;
        const safeStyle = sanitizeInlineHtmlStyle(mark.attrs.style);
        const domAttrs = { 'data-inline-html': '' };
        if (safeStyle) domAttrs.style = safeStyle;
        if (mark.attrs.title) domAttrs.title = String(mark.attrs.title).slice(0, 500);
        return [tag, domAttrs, 0];
      },
      parseDOM: [...INLINE_HTML_ALLOWED_TAGS, 'strong', 'em', 's'].filter((t, i, arr) => t !== 'font' && t !== 'ins' && arr.indexOf(t) === i).map(tag => ({
        tag: `${tag}[data-inline-html]`,
        getAttrs: element => ({
          tag,
          style: sanitizeInlineHtmlStyle(element.getAttribute('style')) || null,
          title: element.getAttribute('title') || null,
          rawOpen: null,
          rawClose: null,
        }),
      })),
    },
    link: baseSchema.spec.marks.get('link'),
    em: baseSchema.spec.marks.get('em'),
    strong: baseSchema.spec.marks.get('strong'),
    strike: { toDOM: () => ['s', 0], parseDOM: [{ tag: 's' }, { tag: 'del' }] },
    code: { ...baseSchema.spec.marks.get('code'), excludes: 'code' },
  },
});

const tokenizer = new MarkdownIt({ html: false, breaks: false, linkify: false });
const baseScanDelims = tokenizer.inline.State.prototype.scanDelims;
tokenizer.inline.State.prototype.scanDelims = function (start, canSplitWord) {
  const res = baseScanDelims.call(this, start, canSplitWord);
  if (res.can_open && res.can_close) return res;
  const max = this.posMax;
  const marker = this.src.charCodeAt(start);
  let pos = start;
  while (pos < max && this.src.charCodeAt(pos) === marker) pos++;
  const lastChar = start > 0 ? this.src.charCodeAt(start - 1) : 32;
  const nextChar = pos < max ? this.src.charCodeAt(pos) : 32;
  const isInlineDelim = code => code === 42 || code === 95 || code === 126 || code === 96; // *, _, ~, `
  const isCjkOrPunct = code => code >= 0x2e80;
  if (!res.can_open && isInlineDelim(nextChar) && isCjkOrPunct(lastChar)) res.can_open = true;
  if (!res.can_close && isInlineDelim(lastChar) && isCjkOrPunct(nextChar)) res.can_close = true;
  return res;
};
const imageRules = new MarkdownIt().inline.ruler;
imageRules.enableOnly(['image']);
const [imageRule] = imageRules.getRules('');
tokenizer.inline.ruler.at('image', (state, silent) => {
  const validate = state.md.validateLink;
  state.md.validateLink = value => /^file:\/\/\//i.test(value) || /^[a-z]:(?:[\\/]|%5c|%2f)/i.test(value) || validate(value);
  try { return imageRule(state, silent); }
  finally { state.md.validateLink = validate; }
});
const referenceRules = new MarkdownIt().block.ruler;
referenceRules.enableOnly(['reference']);
const [referenceRule] = referenceRules.getRules('');
tokenizer.block.ruler.at('reference', (state, start, end, silent) => {
  if (state.src.startsWith('[^', state.bMarks[start] + state.tShift[start])) return false;
  const validate = state.md.validateLink;
  state.md.validateLink = value => /^file:\/\/\//i.test(value) || /^[a-z]:(?:[\\/]|%5c|%2f)/i.test(value) || validate(value);
  try { return referenceRule(state, start, end, silent); }
  finally { state.md.validateLink = validate; }
});
tokenizer.use(texmath, { delimiters: 'dollars', engine: { renderToString: () => '' } });
tokenizer.block.ruler.before('hr', 'inklet_front_matter', (state, start, end, silent) => {
  if (start !== 0 || state.blkIndent !== 0) return false;
  const opening = state.src.slice(state.bMarks[start] + state.tShift[start], state.eMarks[start]).trim();
  if (opening !== '---') return false;
  let closing = -1;
  for (let line = start + 1; line < end; line++) {
    if (state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]).trim() === '---') { closing = line; break; }
  }
  if (closing < 0) return false;
  const content = state.src.slice(state.bMarks[start + 1], state.bMarks[closing]);
  let document;
  let values;
  try {
    document = parseYamlDocument(content, { prettyErrors: false, uniqueKeys: true });
    if (document.errors.length || !isMap(document.contents)) return false;
    values = document.toJS({ mapAsMap: true, maxAliasCount: 100 });
  } catch { return false; }
  if (silent) return true;
  const after = closing + 1 < state.lineMax ? state.bMarks[closing + 1] : state.eMarks[closing];
  const token = state.push('front_matter', '', 0);
  token.map = [start, closing + 1];
  token.meta = {
    raw: state.src.slice(state.bMarks[start], after),
    entries: [...values].map(([key, value]) => ({ key: String(key), value: frontMatterValue(value) })),
  };
  state.line = closing + 1;
  return true;
});
tokenizer.block.ruler.before('paragraph', 'inklet_document_marker', (state, start, end, silent) => {
  if (state.sCount[start] - state.blkIndent >= 4) return false;
  const begin = state.bMarks[start] + state.tShift[start];
  const first = state.src.charCodeAt(begin);
  if (first !== 0x5B /* [ */ && first !== 0x3C /* < */) return false;
  const marker = state.src.slice(begin, state.eMarks[start]).trim();
  const kind = /^\[toc\]$/i.test(marker) ? 'toc_marker' : /^<!--\s*pagebreak\s*-->$/i.test(marker) ? 'page_break_marker' : null;
  if (!kind) return false;
  if (silent) return true;
  const token = state.push(kind, '', 0);
  token.map = [start, start + 1]; token.content = marker;
  state.line = start + 1;
  return true;
}, { alt: ['paragraph', 'reference', 'blockquote'] });
const htmlCache = new Map();
let htmlCacheSize = 0;
tokenizer.block.ruler.before('html_block', 'inklet_html_comment', (state, start, end, silent) => {
  if (state.sCount[start] - state.blkIndent >= 4) return false;
  const begin = state.bMarks[start] + state.tShift[start];
  if (state.src.charCodeAt(begin) !== 0x3C /* < */ || !state.src.startsWith('<!--', begin)) return false;
  const closing = state.src.indexOf('-->', begin + 4);
  if (closing < 0) return false;
  let last = start;
  while (last + 1 < end && state.eMarks[last] < closing + 3) last++;
  if (state.eMarks[last] < closing + 3 || state.src.slice(closing + 3, state.eMarks[last]).trim()) return false;
  const raw = state.getLines(start, last + 1, state.blkIndent, false);
  if (/^<!--\s*pagebreak\s*-->$/i.test(raw.trim())) return false;
  if (silent) return true;
  const token = state.push('html_comment', '', 0);
  token.map = [start, last + 1]; token.content = raw;
  state.line = last + 1;
  return true;
}, { alt: ['paragraph', 'reference', 'blockquote'] });
tokenizer.inline.ruler.before('html_inline', 'inklet_inline_comment', (state, silent) => {
  if (state.src.charCodeAt(state.pos) !== 0x3C /* < */ || !state.src.startsWith('<!--', state.pos)) return false;
  const closing = state.src.indexOf('-->', state.pos + 4);
  if (closing < 0) return false;
  if (!silent) {
    const token = state.push('html_comment_inline', '', 0);
    token.content = state.src.slice(state.pos, closing + 3);
  }
  state.pos = closing + 3;
  return true;
});
tokenizer.block.ruler.before('html_block', 'inklet_html_anchor', (state, start, end, silent) => {
  if (state.sCount[start] - state.blkIndent >= 4) return false;
  const begin = state.bMarks[start] + state.tShift[start];
  if (state.src.charCodeAt(begin) !== 0x3C /* < */) return false;
  const c1 = state.src.charCodeAt(begin + 1);
  if (c1 !== 0x61 && c1 !== 0x41 /* a/A */) return false;
  const line = state.src.slice(begin, state.eMarks[start]);
  if (!/^<a\b/i.test(line)) return false;
  const anchor = parseHtmlAnchor(line);
  if (!anchor) return false;
  if (silent) return true;
  const token = state.push('html_anchor', '', 0);
  token.map = [start, start + 1]; token.meta = anchor; state.line = start + 1;
  return true;
}, { alt: ['paragraph', 'reference', 'blockquote'] });
tokenizer.inline.ruler.before('html_inline', 'inklet_html_break', (state, silent) => {
  const pos = state.pos;
  if (state.src.charCodeAt(pos) !== 0x3C /* < */) return false;
  const c1 = state.src.charCodeAt(pos + 1);
  if (c1 !== 0x62 && c1 !== 0x42 /* b/B */) return false;
  const c2 = state.src.charCodeAt(pos + 2);
  if (c2 !== 0x72 && c2 !== 0x52 /* r/R */) return false;
  const match = /^<br\s*\/?\s*>/i.exec(state.src.slice(pos, Math.min(state.posMax, pos + 32)));
  if (!match) return false;
  if (!silent) state.push('hardbreak', 'br', 0);
  state.pos += match[0].length;
  return true;
});
tokenizer.inline.ruler.before('html_inline', 'inklet_inline_anchor', (state, silent) => {
  const pos = state.pos;
  if (state.src.charCodeAt(pos) !== 0x3C /* < */) return false;
  const c1 = state.src.charCodeAt(pos + 1);
  if (c1 !== 0x61 && c1 !== 0x41 /* a/A */) return false;
  const closeOpenTag = state.src.indexOf('>', pos + 2);
  if (closeOpenTag < 0 || closeOpenTag >= state.posMax) return false;
  const closeAnchor = state.src.indexOf('>', closeOpenTag + 1);
  if (closeAnchor < 0 || closeAnchor >= state.posMax) return false;
  const match = /^<a\b[^<>]*>\s*<\/a\s*>/i.exec(state.src.slice(pos, closeAnchor + 1));
  if (!match) return false;
  const anchor = parseHtmlAnchor(match[0]);
  if (!anchor) return false;
  if (!silent) { const token = state.push('html_anchor_inline', '', 0); token.meta = anchor; }
  state.pos += match[0].length;
  return true;
});
tokenizer.block.ruler.before('html_block', 'inklet_safe_html_block', (state, start, end, silent) => {
  if (state.sCount[start] - state.blkIndent >= 4) return false;
  const begin = state.bMarks[start] + state.tShift[start];
  if (state.src.charCodeAt(begin) !== 0x3C /* < */) return false;
  const tag = htmlBlockTag(state.src.slice(begin, state.eMarks[start]));
  if (!tag) return false;
  const closing = new RegExp('</' + tag + '\\s*>', 'i');
  for (let line = start; line < end; line++) {
    if (state.eMarks[line] - begin > 1024 * 1024) return false;
    if (tag !== 'hr' && !closing.test(state.src.slice(state.bMarks[line], state.eMarks[line]))) continue;
    const content = state.getLines(start, line + 1, state.blkIndent, false);
    const node = parseHtmlBlock(content, schema);
    if (!node) continue;
    if (silent) return true;
    const token = state.push('safe_html_block', '', 0);
    token.map = [start, line + 1]; token.meta = node; state.line = line + 1;
    return true;
  }
  return false;
}, { alt: ['paragraph', 'reference', 'blockquote'] });
tokenizer.block.ruler.before('html_block', 'inklet_html_table', (state, start, end, silent) => {
  if (state.sCount[start] - state.blkIndent >= 4) return false;
  const begin = state.bMarks[start] + state.tShift[start];
  if (state.src.charCodeAt(begin) !== 0x3C /* < */) return false;
  if (!/^<table(?:\s|>|$)/i.test(state.src.slice(begin, state.eMarks[start]))) return false;
  if (silent) return true;
  for (let line = start; line < end; line++) {
    const currentLine = state.src.slice(state.bMarks[line], state.eMarks[line]);
    if (line > start && /^\s*<table(?:\s|>)/i.test(currentLine)) return false;
    if (!/<\/table\s*>/i.test(currentLine)) continue;
    const content = state.getLines(start, line + 1, state.blkIndent, false);
    let node = htmlCache.get(content);
    if (!node) {
      node = parseHtmlTable(content, schema);
      if (!node) return false;
      htmlCache.set(content, node);
      htmlCacheSize += content.length;
      while (htmlCache.size > 600 || htmlCacheSize > 8 * 1024 * 1024) {
        const oldest = htmlCache.keys().next().value;
        htmlCacheSize -= oldest.length;
        htmlCache.delete(oldest);
      }
    }
    const token = state.push('html_table', 'table', 0);
    token.map = [start, line + 1]; token.meta = node;
    state.line = line + 1;
    return true;
  }
  return false;
}, { alt: ['paragraph', 'reference', 'blockquote'] });

const INLINE_HTML_MARK_MAP = {
  b: 'strong', strong: 'strong',
  i: 'em', em: 'em',
  s: 'strike', del: 'strike', strike: 'strike',
};
const INLINE_HTML_RECOGNIZED_TAGS = new Set([
  ...Object.keys(INLINE_HTML_MARK_MAP),
  ...INLINE_HTML_ALLOWED_TAGS,
  'code', 'a',
]);

function parseRawHtmlAttrs(attrText) {
  const attrs = new Map();
  if (!attrText) return attrs;
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = re.exec(attrText)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs.set(key, val);
  }
  return attrs;
}

function escapeInlineHtmlAttr(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

function buildSafeInlineHtmlOpenClose(tag, attrsMap) {
  const lower = tag.toLowerCase();
  if (INLINE_HTML_MARK_MAP[lower] || lower === 'code') {
    const safeStyle = sanitizeInlineHtmlStyle(attrsMap.get('style') || '');
    const title = attrsMap.get('title') ? String(attrsMap.get('title')).slice(0, 500) : '';
    const extra = (safeStyle ? ` style="${escapeInlineHtmlAttr(safeStyle)}"` : '') + (title ? ` title="${escapeInlineHtmlAttr(title)}"` : '');
    return { rawOpen: `<${lower}${extra}>`, rawClose: `</${lower}>` };
  }
  if (lower === 'font') {
    const parts = [];
    const color = sanitizeInlineHtmlStyle(attrsMap.get('color') ? `color:${attrsMap.get('color')}` : '');
    if (color && attrsMap.get('color')) parts.push(`color="${escapeInlineHtmlAttr(attrsMap.get('color').trim())}"`);
    const face = (attrsMap.get('face') || '').trim();
    if (face && /^[a-z0-9\u4e00-\u9fa5\s,"'-]{1,120}$/i.test(face)) parts.push(`face="${escapeInlineHtmlAttr(face)}"`);
    const size = (attrsMap.get('size') || '').trim();
    if (/^[1-7]$/.test(size)) parts.push(`size="${size}"`);
    const safeStyle = sanitizeInlineHtmlStyle(attrsMap.get('style') || '');
    if (safeStyle) parts.push(`style="${escapeInlineHtmlAttr(safeStyle)}"`);
    return { rawOpen: `<font${parts.length ? ' ' + parts.join(' ') : ''}>`, rawClose: '</font>' };
  }
  const safeStyle = sanitizeInlineHtmlStyle(attrsMap.get('style') || '');
  const title = attrsMap.get('title') ? String(attrsMap.get('title')).slice(0, 500) : '';
  const extra = (safeStyle ? ` style="${escapeInlineHtmlAttr(safeStyle)}"` : '') + (title ? ` title="${escapeInlineHtmlAttr(title)}"` : '');
  return { rawOpen: `<${lower}${extra}>`, rawClose: `</${lower}>` };
}

function transformInlineHtmlTokens(children, TokenCtor) {
  if (!Array.isArray(children) || !children.length) return children;
  const hasAngle = children.some(t => t.type === 'text' && t.content.includes('<'));
  if (!hasAngle) return children;
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b((?:[^<>"']|"[^"]*"|'[^']*')*)>/g;
  const fine = [];
  for (const tok of children) {
    if (tok.type !== 'text' || !tok.content.includes('<')) {
      fine.push(tok);
      continue;
    }
    let lastIdx = 0;
    tagRe.lastIndex = 0;
    let m;
    while ((m = tagRe.exec(tok.content)) !== null) {
      const full = m[0];
      const isClose = m[1] === '/';
      const tag = m[2].toLowerCase();
      const attrStr = m[3] || '';
      const selfClosing = !isClose && /\/\s*$/.test(attrStr);
      if (!INLINE_HTML_RECOGNIZED_TAGS.has(tag) || selfClosing || (isClose && attrStr.trim())) continue;
      if (m.index > lastIdx) {
        const txt = new TokenCtor('text', '', 0);
        txt.content = tok.content.slice(lastIdx, m.index);
        fine.push(txt);
      }
      fine.push({ __inlineHtmlCandidate: true, isClose, tag, attrStr, raw: full });
      lastIdx = m.index + full.length;
    }
    if (lastIdx === 0) {
      fine.push(tok);
    } else if (lastIdx < tok.content.length) {
      const txt = new TokenCtor('text', '', 0);
      txt.content = tok.content.slice(lastIdx);
      fine.push(txt);
    }
  }
  const openStack = [];
  const matchedPairs = new Map();
  let markdownNesting = 0;
  for (let i = 0; i < fine.length; i++) {
    const item = fine[i];
    if (!item.__inlineHtmlCandidate) {
      if (item.nesting === 1) markdownNesting++;
      else if (item.nesting === -1 && markdownNesting > 0) markdownNesting--;
      continue;
    }
    if (!item.isClose) {
      openStack.push({ index: i, tag: item.tag, depth: markdownNesting, item });
    } else {
      for (let s = openStack.length - 1; s >= 0; s--) {
        if (openStack[s].tag === item.tag && openStack[s].depth === markdownNesting) {
          const openEntry = openStack[s];
          openStack.length = s;
          matchedPairs.set(openEntry.index, { closeIndex: i, openItem: openEntry.item, closeItem: item });
          matchedPairs.set(i, { openIndex: openEntry.index });
          break;
        }
      }
    }
  }
  if (!matchedPairs.size) return children;
  const result = [];
  const pushText = str => {
    if (!str) return;
    const prev = result[result.length - 1];
    if (prev && prev.type === 'text') {
      prev.content += str;
    } else {
      const t = new TokenCtor('text', '', 0);
      t.content = str;
      result.push(t);
    }
  };
  for (let i = 0; i < fine.length; i++) {
    const item = fine[i];
    if (!item.__inlineHtmlCandidate) {
      if (item.type === 'text') pushText(item.content);
      else result.push(item);
      continue;
    }
    const pair = matchedPairs.get(i);
    if (!pair) {
      pushText(item.raw);
      continue;
    }
    if (item.isClose) {
      if (Array.isArray(pair.closeTokens)) {
        for (const closeTok of pair.closeTokens) result.push(closeTok);
      }
      continue;
    }
    const closeIdx = pair.closeIndex;
    const tag = item.tag;
    const attrsMap = parseRawHtmlAttrs(item.attrStr);
    if (tag === 'code') {
      let codeContent = '';
      let plainOnly = true;
      for (let k = i + 1; k < closeIdx; k++) {
        const inner = fine[k];
        if (inner.__inlineHtmlCandidate) codeContent += inner.raw;
        else if (inner.type === 'text') codeContent += inner.content;
        else { plainOnly = false; break; }
      }
      if (plainOnly) {
        const safeStyle = sanitizeInlineHtmlStyle(attrsMap.get('style') || '');
        if (safeStyle) {
          const { rawOpen, rawClose } = buildSafeInlineHtmlOpenClose('span', attrsMap);
          const openTok = new TokenCtor('inklet_html_inline_open', 'span', 1);
          openTok.meta = { tag: 'span', style: safeStyle, title: attrsMap.get('title') || null, rawOpen, rawClose };
          result.push(openTok);
        }
        const codeTok = new TokenCtor('code_inline', 'code', 0);
        codeTok.content = codeContent;
        result.push(codeTok);
        if (safeStyle) {
          result.push(new TokenCtor('inklet_html_inline_close', 'span', -1));
        }
        i = closeIdx;
        continue;
      }
    }
    if (tag === 'a') {
      const href = safeLink(attrsMap.get('href') || '');
      if (href) {
        const openTok = new TokenCtor('link_open', 'a', 1);
        openTok.attrs = [['href', href]];
        if (attrsMap.get('title')) openTok.attrs.push(['title', attrsMap.get('title')]);
        result.push(openTok);
        pair.emitCloseToken = new TokenCtor('link_close', 'a', -1);
      } else {
        const safeStyle = sanitizeInlineHtmlStyle(attrsMap.get('style') || '');
        if (safeStyle) {
          const openTok = new TokenCtor('inklet_html_inline_open', 'span', 1);
          openTok.meta = { tag: 'span', style: safeStyle, title: attrsMap.get('title') || null, rawOpen: `<span style="${escapeInlineHtmlAttr(safeStyle)}">`, rawClose: '</span>' };
          result.push(openTok);
          pair.emitCloseToken = new TokenCtor('inklet_html_inline_close', 'span', -1);
        }
      }
      matchedPairs.get(closeIdx).closeTokens = pair.emitCloseToken ? [pair.emitCloseToken] : [];
      continue;
    }
    if (INLINE_HTML_MARK_MAP[tag]) {
      const safeStyle = sanitizeInlineHtmlStyle(attrsMap.get('style') || '');
      const { rawOpen, rawClose } = buildSafeInlineHtmlOpenClose(tag, attrsMap);
      const openMarkTok = new TokenCtor('inklet_html_inline_open', tag, 1);
      openMarkTok.meta = {
        tag,
        style: safeStyle || null,
        title: attrsMap.get('title') ? String(attrsMap.get('title')).slice(0, 500) : null,
        rawOpen,
        rawClose,
      };
      result.push(openMarkTok);
      matchedPairs.get(closeIdx).closeTokens = [new TokenCtor('inklet_html_inline_close', tag, -1)];
      continue;
    }
    if (INLINE_HTML_ALLOWED_TAGS.has(tag)) {
      const { rawOpen, rawClose } = buildSafeInlineHtmlOpenClose(tag, attrsMap);
      const spec = normalizeInlineHtmlTagSpec(tag, name => attrsMap.get(name) || '', rawOpen, rawClose);
      if (spec) {
        const openTok = new TokenCtor('inklet_html_inline_open', spec.tag, 1);
        openTok.meta = spec;
        result.push(openTok);
        matchedPairs.get(closeIdx).closeTokens = [new TokenCtor('inklet_html_inline_close', spec.tag, -1)];
      } else {
        matchedPairs.get(closeIdx).closeTokens = [];
      }
    }
  }
  return result;
}

function tokenTextAlignment(token) {
  const styleAttr = token?.attrGet?.('style') || '';
  const alignAttr = token?.attrGet?.('align') || '';
  const match = /(?:^|;)\s*text-align\s*:\s*(left|center|right|justify|start|end)\b/i.exec(styleAttr);
  return textAlignment(match ? match[1] : alignAttr);
}

function gfmSeparatorForAlign(align) {
  if (align === 'center') return ':---:';
  if (align === 'right') return '---:';
  if (align === 'left') return ':---';
  return '---';
}

const tokenRules = {
  ...defaultMarkdownParser.tokens,
  softbreak: { node: 'hard_break', getAttrs: () => ({ soft: true }) },
  table: { block: 'table' },
  thead: { ignore: true },
  tbody: { ignore: true },
  tr: { block: 'table_row' },
  th: { block: 'table_header', getAttrs: token => ({ textAlign: tokenTextAlignment(token) }) },
  td: { block: 'table_cell', getAttrs: token => ({ textAlign: tokenTextAlignment(token) }) },
  s: { mark: 'strike' },
  inklet_html_inline: { mark: 'html_inline', getAttrs: token => token.meta },
  html_comment: { node: 'html_comment', getAttrs: token => ({ raw: token.content }) },
  html_comment_inline: { node: 'html_comment_inline', getAttrs: token => ({ raw: token.content }) },
  html_anchor: { node: 'html_anchor', getAttrs: token => token.meta },
  html_anchor_inline: { node: 'html_anchor_inline', getAttrs: token => token.meta },
  front_matter: { node: 'front_matter', getAttrs: token => token.meta },
  toc_marker: { node: 'toc', getAttrs: token => ({ marker: token.content }) },
  page_break_marker: { node: 'page_break', getAttrs: token => ({ marker: token.content }) },
  math_inline: { node: 'math_inline', getAttrs: token => ({ tex: token.content }) },
  math_inline_double: { node: 'math_inline', getAttrs: token => ({ tex: token.content }) },
  math_single: { node: 'math_inline', getAttrs: token => ({ tex: token.content }) },
  math_block: { node: 'math_block', getAttrs: token => ({ tex: token.content }) },
  math_block_eqno: { node: 'math_block', getAttrs: token => ({ tex: token.content }) },
  mermaid_block: { node: 'mermaid', getAttrs: token => ({ code: token.content.replace(/\n$/, '') }) },
};

export const serializer = new MarkdownSerializer({
  ...defaultMarkdownSerializer.nodes,
  html_comment(state, node) { state.write(node.attrs.raw.replace(/\n$/, '')); state.closeBlock(node); },
  html_comment_inline(state, node) { state.write(node.attrs.raw); },
  html_anchor(state, node) { state.write(node.attrs.raw); state.closeBlock(node); },
  html_anchor_inline(state, node) { state.write(node.attrs.raw); },
  html_block(state, node) { state.write(htmlBlockSource(node).replace(/\n$/, '')); state.closeBlock(node); },
  html_pre(state, node) { state.write(htmlBlockSource(node).replace(/\n$/, '')); state.closeBlock(node); },
  hard_break(state, node, parent, index) {
    if (node.attrs.soft) state.write('\n');
    else defaultMarkdownSerializer.nodes.hard_break(state, node, parent, index);
  },
  front_matter(state, node) {
    const generated = '---\n' + stringifyYaml(Object.fromEntries(node.attrs.entries.map(entry => [entry.key, entry.value]))).trimEnd() + '\n---';
    state.write((node.attrs.raw || generated).replace(/(?:\r\n|\n|\r)$/, ''));
    state.closeBlock(node);
  },
  math_inline(state, node) { state.write('$' + node.attrs.tex + '$'); },
  math_block(state, node) { state.write('$$\n' + node.attrs.tex + '\n$$'); state.closeBlock(node); },
  mermaid(state, node) { state.write('```mermaid\n' + node.attrs.code + '\n```'); state.closeBlock(node); },
  toc(state, node) { state.write(node.attrs.marker); state.closeBlock(node); },
  page_break(state, node) { state.write(node.attrs.marker); state.closeBlock(node); },
  table(state, node) {
    let merged = false;
    node.forEach(row => row.forEach(cell => { if (cell.attrs.colspan > 1 || cell.attrs.rowspan > 1) merged = true; }));
    if (node.attrs.format === 'html' || merged) {
      state.write(htmlTableSource(node)); state.closeBlock(node); return;
    }
    const rows = [];
    const colAlignments = [];
    node.forEach(row => {
      const cells = [];
      row.forEach((cell, _offset, colIdx) => {
        if (!colAlignments[colIdx]) {
          const cellAlign = textAlignment(cell.attrs?.textAlign || cell.firstChild?.attrs?.textAlign);
          if (cellAlign && ['left', 'center', 'right'].includes(cellAlign)) colAlignments[colIdx] = cellAlign;
        }
        const content = serializer.serialize(schema.node('doc', null, cell.content));
        cells.push(content.replace(/\n/g, ' ').replace(/(?<!\\)\|/g, '\\|'));
      });
      rows.push('| ' + cells.join(' | ') + ' |');
    });
    if (rows.length) {
      const colCount = node.firstChild.childCount;
      const separators = Array.from({ length: colCount }, (_, idx) => gfmSeparatorForAlign(colAlignments[idx]));
      rows.splice(1, 0, '| ' + separators.join(' | ') + ' |');
    }
    state.write(rows.join('\n'));
    state.closeBlock(node);
  },
}, {
  ...defaultMarkdownSerializer.marks,
  strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
  html_inline: {
    open(_state, mark) {
      if (mark.attrs.rawOpen) return mark.attrs.rawOpen;
      const tag = INLINE_HTML_ALLOWED_TAGS.has(mark.attrs.tag) ? mark.attrs.tag : 'span';
      const safeStyle = sanitizeInlineHtmlStyle(mark.attrs.style);
      const attrs = (safeStyle ? ` style="${escapeInlineHtmlAttr(safeStyle)}"` : '') + (mark.attrs.title ? ` title="${escapeInlineHtmlAttr(mark.attrs.title)}"` : '');
      return `<${tag}${attrs}>`;
    },
    close(_state, mark) {
      if (mark.attrs.rawClose) return mark.attrs.rawClose;
      const tag = INLINE_HTML_ALLOWED_TAGS.has(mark.attrs.tag) ? mark.attrs.tag : 'span';
      return `</${tag}>`;
    },
    mixable: true,
    expelEnclosingWhitespace: false,
  },
});
const rawMarkdownSerialize = serializer.serialize.bind(serializer);
serializer.serialize = (content, options) => rawMarkdownSerialize(content, options)
  .replace(/^(\s*(?:>\s*)+)\\\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\\\]/gim, '$1[!$2]')
  .replace(/^(\s*(?:[-*+]|\d+\.)\s+)\\\[([ xX])\\\](\s|$)/gm, '$1[$2]$3')
  .replace(/\\\[\^([^\]\n]+)\\\]/g, '[^$1]')
  .replace(/\\\^([^\^\s~][^\^\n]*?)\\\^/g, '^$1^')
  .replace(/\\~([^~\s][^~\n]*?)\\~/g, '~$1~');

function lineOffsets(source) {
  const offsets = [0];
  let idx = source.indexOf('\n');
  while (idx >= 0) {
    offsets.push(idx + 1);
    idx = source.indexOf('\n', idx + 1);
  }
  offsets.push(source.length);
  return offsets;
}

const RE_INLINE_HTML_TAG_SPAN = /<!--[\s\S]*?-->|<\/?[a-zA-Z][a-zA-Z0-9-]*\b(?:[^<>"']|"[^"]*"|'[^']*')*>/g;

function collectLocalHtmlTagSpans(blockSrc) {
  if (!blockSrc || blockSrc.indexOf('<') < 0) return null;
  RE_INLINE_HTML_TAG_SPAN.lastIndex = 0;
  const spans = [];
  let m;
  while ((m = RE_INLINE_HTML_TAG_SPAN.exec(blockSrc)) !== null) {
    spans.push({ from: m.index, to: m.index + m[0].length });
  }
  return spans.length ? spans : null;
}

function sliceLocalTagSpans(tagSpans, subFrom, subTo, ptrRef) {
  if (!tagSpans || subFrom >= subTo) return null;
  let i = ptrRef.index;
  while (i < tagSpans.length && tagSpans[i].to <= subFrom) i++;
  ptrRef.index = i;
  let sub = null;
  for (let k = i; k < tagSpans.length && tagSpans[k].from < subTo; k++) {
    const f = Math.max(0, tagSpans[k].from - subFrom);
    const t = Math.min(subTo - subFrom, tagSpans[k].to - subFrom);
    if (f < t) {
      if (!sub) sub = [];
      sub.push({ from: f, to: t });
    }
  }
  return sub;
}

function indexOfOutsideLocalHtmlTags(srcSlice, needle, cursor, tagSpans) {
  const limit = srcSlice.length;
  if (cursor + needle.length > limit) return -1;
  if (!tagSpans || needle.indexOf('<') >= 0) {
    return srcSlice.indexOf(needle, cursor);
  }
  let searchPos = cursor;
  let spanIdx = 0;
  while (searchPos + needle.length <= limit) {
    const idx = srcSlice.indexOf(needle, searchPos);
    if (idx < 0) return -1;
    while (spanIdx < tagSpans.length && tagSpans[spanIdx].to <= idx) spanIdx++;
    const end = idx + needle.length;
    if (spanIdx < tagSpans.length && tagSpans[spanIdx].from < end && tagSpans[spanIdx].to > idx) {
      searchPos = tagSpans[spanIdx].to;
      continue;
    }
    return idx;
  }
  return -1;
}

const NAMED_HTML_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00A0',
  copy: '©', reg: '®', trade: '™', mdash: '—', ndash: '–', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·',
  rarr: '→', larr: '←', harr: '↔', times: '×', divide: '÷', plusmn: '±',
  le: '≤', ge: '≥', ne: '≠', asymp: '≈', deg: '°', yen: '¥', euro: '€',
};

function decodeHtmlEntityAt(src, pos, limit) {
  const maxSemi = Math.min(limit, pos + 14);
  let semi = -1;
  for (let i = pos + 2; i < maxSemi; i++) {
    const c = src.charCodeAt(i);
    if (c === 0x3B /* ; */) { semi = i; break; }
    if (c === 0x26 /* & */ || c <= 0x20) return null;
  }
  if (semi < 0) return null;
  const body = src.slice(pos + 1, semi);
  if (!body) return null;
  if (body.charCodeAt(0) === 0x23 /* # */) {
    const isHex = body.charCodeAt(1) === 0x78 || body.charCodeAt(1) === 0x58;
    const digits = isHex ? body.slice(2) : body.slice(1);
    if (!digits || ! (isHex ? /^[0-9a-fA-F]{1,6}$/.test(digits) : /^[0-9]{1,7}$/.test(digits))) return null;
    const cp = parseInt(digits, isHex ? 16 : 10);
    if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10FFFF) return null;
    return { rawLen: semi - pos + 1, decoded: String.fromCodePoint(cp) };
  }
  const decoded = NAMED_HTML_ENTITIES[body] ?? NAMED_HTML_ENTITIES[body.toLowerCase()];
  return decoded ? { rawLen: semi - pos + 1, decoded } : null;
}

function isSkippableInlineSyntaxCode(code) {
  return code === 0x2A /* * */ || code === 0x5F /* _ */ || code === 0x7E /* ~ */ || code === 0x5C /* \ */ || code === 0x60 /* ` */;
}

function matchFragmentedTextRuns(srcSlice, baseFrom, txt, basePos, startOffset, tagSpans, outRuns) {
  const limit = srcSlice.length;
  const txtLen = txt.length;
  if (!txtLen || startOffset >= limit) return -1;
  const firstChar = txt[0];
  const firstCode = txt.charCodeAt(0);
  const hasAmp = srcSlice.indexOf('&', startOffset) >= 0;
  let scan = startOffset;
  let outerSpanIdx = 0;

  while (scan < limit) {
    if (!hasAmp) {
      scan = srcSlice.indexOf(firstChar, scan);
      if (scan < 0) return -1;
    } else if (srcSlice.charCodeAt(scan) !== firstCode && srcSlice.charCodeAt(scan) !== 0x26 /* & */) {
      const nextFirst = srcSlice.indexOf(firstChar, scan + 1);
      const nextAmp = srcSlice.indexOf('&', scan + 1);
      if (nextFirst < 0 && nextAmp < 0) return -1;
      scan = nextFirst < 0 ? nextAmp : nextAmp < 0 ? nextFirst : Math.min(nextFirst, nextAmp);
    }
    if (tagSpans) {
      while (outerSpanIdx < tagSpans.length && tagSpans[outerSpanIdx].to <= scan) outerSpanIdx++;
      if (outerSpanIdx < tagSpans.length && tagSpans[outerSpanIdx].from <= scan) {
        scan = tagSpans[outerSpanIdx].to;
        continue;
      }
    }

    let srcIdx = scan;
    let txtIdx = 0;
    let segStartSrc = scan;
    let segStartTxt = 0;
    let innerSpanIdx = outerSpanIdx;
    const subRuns = [];

    while (txtIdx < txtLen && srcIdx < limit) {
      if (tagSpans) {
        while (innerSpanIdx < tagSpans.length && tagSpans[innerSpanIdx].to <= srcIdx) innerSpanIdx++;
        if (innerSpanIdx < tagSpans.length && tagSpans[innerSpanIdx].from <= srcIdx) {
          if (txtIdx > segStartTxt) {
            subRuns.push({ from: baseFrom + segStartSrc, to: baseFrom + srcIdx, position: basePos + segStartTxt, text: txt.slice(segStartTxt, txtIdx) });
          }
          srcIdx = tagSpans[innerSpanIdx].to;
          innerSpanIdx++;
          segStartSrc = srcIdx;
          segStartTxt = txtIdx;
          continue;
        }
      }
      const sCode = srcSlice.charCodeAt(srcIdx);
      const tCode = txt.charCodeAt(txtIdx);
      if (sCode === tCode) {
        srcIdx++;
        txtIdx++;
      } else if (sCode === 0x26 /* & */) {
        const ent = decodeHtmlEntityAt(srcSlice, srcIdx, limit);
        if (ent && txt.startsWith(ent.decoded, txtIdx)) {
          if (txtIdx > segStartTxt) {
            subRuns.push({ from: baseFrom + segStartSrc, to: baseFrom + srcIdx, position: basePos + segStartTxt, text: txt.slice(segStartTxt, txtIdx) });
          }
          srcIdx += ent.rawLen;
          txtIdx += ent.decoded.length;
          segStartSrc = srcIdx;
          segStartTxt = txtIdx;
        } else {
          break;
        }
      } else if (txtIdx > 0 && isSkippableInlineSyntaxCode(sCode)) {
        if (txtIdx > segStartTxt) {
          subRuns.push({ from: baseFrom + segStartSrc, to: baseFrom + srcIdx, position: basePos + segStartTxt, text: txt.slice(segStartTxt, txtIdx) });
        }
        while (srcIdx < limit && isSkippableInlineSyntaxCode(srcSlice.charCodeAt(srcIdx)) && srcSlice.charCodeAt(srcIdx) !== tCode) {
          srcIdx++;
        }
        segStartSrc = srcIdx;
        segStartTxt = txtIdx;
      } else if (txtIdx > 0 && tCode === 0x20 /* ' ' */ && sCode === 0x0A /* '\n' */) {
        if (txtIdx > segStartTxt) {
          subRuns.push({ from: baseFrom + segStartSrc, to: baseFrom + srcIdx, position: basePos + segStartTxt, text: txt.slice(segStartTxt, txtIdx) });
        }
        srcIdx++;
        while (srcIdx < limit) {
          const lc = srcSlice.charCodeAt(srcIdx);
          if (lc === 0x20 || lc === 0x09 || lc === 0x3E /* > */) srcIdx++;
          else break;
        }
        txtIdx++;
        segStartSrc = srcIdx;
        segStartTxt = txtIdx;
      } else {
        break;
      }
    }

    if (txtIdx === txtLen) {
      if (txtIdx > segStartTxt) {
        subRuns.push({ from: baseFrom + segStartSrc, to: baseFrom + srcIdx, position: basePos + segStartTxt, text: txt.slice(segStartTxt, txtIdx) });
      }
      for (let i = 0; i < subRuns.length; i++) outRuns.push(subRuns[i]);
      return srcIdx;
    }
    scan++;
  }
  return -1;
}

export function parseDocument(source) {
  const originalTokens = tokenizer.parse(source, {});
  const offsets = lineOffsets(source);
  const blocks = originalTokens.filter(token => token.level === 0 && token.map && token.nesting !== -1);
  const tokens = [];
  for (const token of originalTokens) {
    if (token.type === 'fence' && token.info.trim() === 'mermaid') token.type = 'mermaid_block';
    if (token.type === 'inline' && Array.isArray(token.children) && token.children.length) {
      token.children = transformInlineHtmlTokens(token.children, token.constructor);
    }
    if (token.type === 'th_close' || token.type === 'td_close') tokens.push(new token.constructor('paragraph_close', 'p', -1));
    tokens.push(token);
    if (token.type === 'th_open' || token.type === 'td_open') tokens.push(new token.constructor('paragraph_open', 'p', 1));
  }
  const parser = new MarkdownParser(schema, { parse: () => tokens }, tokenRules);
  parser.tokenHandlers.html_table = (state, token) => state.addNode(schema.nodes.table, token.meta.attrs, token.meta.content.content);
  parser.tokenHandlers.safe_html_block = (state, token) => state.addNode(schema.nodes.html_block, token.meta.attrs, token.meta.content.content);
  const doc = parser.parse(source);
  const ranges = [];
  doc.forEach((node, position, index) => {
    const block = blocks[index];
    ranges.push({
      from: block ? offsets[block.map[0]] : source.length,
      to: block ? (offsets[block.map[1]] ?? source.length) : source.length,
      position, end: position + node.nodeSize, node,
      _startLine: block ? block.map[0] : -1,
      _endLine: block ? block.map[1] : -1,
    });
  });
  const runs = [];
  const atoms = [];
  for (let rangeIndex = 0; rangeIndex < ranges.length; rangeIndex++) {
    const range = ranges[rangeIndex];
    const startLine = range._startLine;
    const endLine = range._endLine;
    delete range._startLine;
    delete range._endLine;
    if (range.from >= range.to) continue;

    const blockSrc = source.slice(range.from, range.to);
    const isPlainCodeBlock = range.node.type.name === 'code_block' || range.node.type.name === 'mermaid' || range.node.type.name === 'math_block' || range.node.type.name === 'front_matter';
    const blockTagSpans = isPlainCodeBlock ? null : collectLocalHtmlTagSpans(blockSrc);

    const hasExactTableRows =
      range.node.type.name === 'table'
      && range.node.attrs.format !== 'html'
      && startLine >= 0
      && endLine - startLine === range.node.childCount + 1;

    let activeSrc = blockSrc;
    let activeBaseFrom = range.from;
    let activeTagSpans = blockTagSpans;
    let activeCursor = 0;
    let tableRowIdx = -1;
    const tagSpanPtr = { index: 0 };

    range.node.descendants((node, position) => {
      if (hasExactTableRows && node.type.name === 'table_row') {
        tableRowIdx++;
        const srcLine = tableRowIdx === 0 ? startLine : startLine + 1 + tableRowIdx;
        const relStart = Math.max(0, (offsets[srcLine] ?? range.from) - range.from);
        const relEnd = Math.min(blockSrc.length, (offsets[srcLine + 1] ?? range.to) - range.from);
        activeSrc = blockSrc.slice(relStart, relEnd);
        activeBaseFrom = range.from + relStart;
        activeTagSpans = blockTagSpans ? sliceLocalTagSpans(blockTagSpans, relStart, relEnd, tagSpanPtr) : null;
        activeCursor = 0;
        return;
      }
      const basePos = range.position + 1 + position;
      if (node.type.name === 'math_inline' && node.attrs.tex) {
        const raw = '$' + node.attrs.tex + '$';
        const offset = indexOfOutsideLocalHtmlTags(activeSrc, raw, activeCursor, activeTagSpans);
        if (offset >= 0) {
          const absFrom = activeBaseFrom + offset;
          atoms.push({ from: absFrom, to: absFrom + raw.length, position: basePos, end: basePos + node.nodeSize, node });
          activeCursor = offset + raw.length;
        }
        return;
      }
      if (!node.isText) return;
      const offset = indexOfOutsideLocalHtmlTags(activeSrc, node.text, activeCursor, activeTagSpans);
      if (offset >= 0) {
        const absFrom = activeBaseFrom + offset;
        runs.push({ from: absFrom, to: absFrom + node.text.length, position: basePos, text: node.text });
        activeCursor = offset + node.text.length;
        return;
      }
      const nextCursor = matchFragmentedTextRuns(activeSrc, activeBaseFrom, node.text, basePos, activeCursor, activeTagSpans, runs);
      if (nextCursor >= 0) {
        activeCursor = nextCursor;
      }
    });
  }
  return { doc, ranges, runs, atoms, source };
}

const serializedBlockCache = new WeakMap();

export function serializeMarkdownBlockCached(node) {
  if (!node) return '';
  const cached = serializedBlockCache.get(node);
  if (cached !== undefined) return cached;
  const serialized = serializer.serialize(schema.node('doc', null, [node]));
  serializedBlockCache.set(node, serialized);
  return serialized;
}

function sameMarkdownBlock(first, second) {
  if (first.eq(second)) return true;
  if (first.type !== second.type || first.type.name !== 'table' || first.attrs.format !== 'markdown' || second.attrs.format !== 'markdown' || first.content.size !== second.content.size) return false;
  return serializeMarkdownBlockCached(first) === serializeMarkdownBlockCached(second);
}

export function computeMinimalDocReplacement(prevDoc, nextDoc) {
  if (!prevDoc || !nextDoc) return null;
  const prevCount = prevDoc.childCount;
  const nextCount = nextDoc.childCount;
  let prefix = 0;
  while (prefix < prevCount && prefix < nextCount && prevDoc.child(prefix).eq(nextDoc.child(prefix))) {
    prefix++;
  }
  if (prefix === prevCount && prefix === nextCount) return null;
  let suffix = 0;
  while (
    suffix < prevCount - prefix &&
    suffix < nextCount - prefix &&
    prevDoc.child(prevCount - 1 - suffix).eq(nextDoc.child(nextCount - 1 - suffix))
  ) {
    suffix++;
  }
  let fromPos = 0;
  for (let i = 0; i < prefix; i++) {
    fromPos += prevDoc.child(i).nodeSize;
  }
  let toPos = fromPos;
  for (let i = prefix; i < prevCount - suffix; i++) {
    toPos += prevDoc.child(i).nodeSize;
  }
  const insertedBlocks = [];
  for (let i = prefix; i < nextCount - suffix; i++) {
    insertedBlocks.push(nextDoc.child(i));
  }
  return {
    fromPos,
    toPos,
    prefixBlocks: prefix,
    suffixBlocks: suffix,
    replacedPrevBlocks: prevCount - prefix - suffix,
    insertedBlocks,
  };
}

export function toggleTableCellCodeWrap(rawText) {
  const original = String(rawText ?? '');
  const trimmed = original.trim();
  if (!trimmed || /^(?:—|--|-)$/.test(trimmed)) return null;
  const wrappedMatch = /^(`+)(.+)\1$/.exec(trimmed);
  if (wrappedMatch && wrappedMatch[2].trim()) {
    const inner = wrappedMatch[2].trim();
    return inner;
  }
  const maxRun = (trimmed.match(/`+/g) || []).reduce((m, s) => Math.max(m, s.length), 0);
  const fence = '`'.repeat(maxRun + 1);
  const needsPad = trimmed.startsWith('`') || trimmed.endsWith('`');
  return needsPad ? `${fence} ${trimmed} ${fence}` : `${fence}${trimmed}${fence}`;
}

export function isAffixEligibleTableCellText(rawText) {
  const trimmed = String(rawText ?? '').trim();
  return Boolean(trimmed) && !/^(?:—|--|-)$/.test(trimmed);
}

export function hasTableCellAffix(rawText, prefix = '', suffix = '') {
  const pre = String(prefix ?? '');
  const suf = String(suffix ?? '');
  if (!pre && !suf) return false;
  if (!isAffixEligibleTableCellText(rawText)) return false;
  const trimmed = String(rawText ?? '').trim();
  if (trimmed.length <= pre.length + suf.length) return false;
  if (pre && !trimmed.startsWith(pre)) return false;
  if (suf && !trimmed.endsWith(suf)) return false;
  const inner = trimmed.slice(pre.length, suf ? trimmed.length - suf.length : trimmed.length).trim();
  return Boolean(inner) && !/^(?:—|--|-)$/.test(inner);
}

export function applyTableCellAffix(rawText, prefix = '', suffix = '', mode = 'auto') {
  const pre = String(prefix ?? '');
  const suf = String(suffix ?? '');
  if (!pre && !suf) return null;
  if (!isAffixEligibleTableCellText(rawText)) return null;
  const trimmed = String(rawText ?? '').trim();
  const alreadyHas = hasTableCellAffix(trimmed, pre, suf);
  if (mode === 'strip' || (mode === 'auto' && alreadyHas)) {
    if (!alreadyHas) return trimmed;
    return trimmed.slice(pre.length, suf ? trimmed.length - suf.length : trimmed.length).trim();
  }
  if (alreadyHas) return trimmed;
  return `${pre}${trimmed}${suf}`;
}

export function transformTableCellCase(rawText, mode = 'upper') {
  const raw = String(rawText ?? '');
  const normalizedWhitespace = raw.replace(/\s+/g, ' ').trim();
  if (!normalizedWhitespace || /^(?:—|--|-)$/.test(normalizedWhitespace)) return null;
  if (mode === 'trim') return normalizedWhitespace;
  if (mode === 'upper') return normalizedWhitespace.toUpperCase();
  if (mode === 'lower') return normalizedWhitespace.toLowerCase();
  if (mode === 'title') {
    return normalizedWhitespace.toLowerCase().replace(/[A-Za-z0-9]+/g, word => word.charAt(0).toUpperCase() + word.slice(1));
  }
  return null;
}

export function nextTableColumnCaseMode(texts) {
  const valid = (Array.isArray(texts) ? texts : [])
    .map(t => String(t ?? '').replace(/\s+/g, ' ').trim())
    .filter(t => t && !/^(?:—|--|-)$/.test(t) && /[A-Za-z]/.test(t));
  if (!valid.length) return 'trim';
  const allUpper = valid.every(t => t === t.toUpperCase() && t !== t.toLowerCase());
  if (allUpper) return 'lower';
  const allLower = valid.every(t => t === t.toLowerCase() && t !== t.toUpperCase());
  if (allLower) return 'title';
  return 'upper';
}

export function toggleMarkdownTaskListAll(source, cursorOffset) {
  const src = String(source || '');
  if (!src) return null;
  const safeOffset = Math.max(0, Math.min(src.length, Number.isInteger(cursorOffset) ? cursorOffset : 0));

  const lines = [];
  let pos = 0;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  while (pos <= src.length) {
    const nl = src.indexOf('\n', pos);
    const lineEnd = nl < 0 ? src.length : nl;
    const rawLine = src.slice(pos, lineEnd);
    const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const fm = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(cleanLine);
    let lineInFence = inFence;
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
        lineInFence = true;
      } else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen) {
        inFence = false;
        lineInFence = true;
      }
    }
    lines.push({
      start: pos,
      cleanEnd: pos + cleanLine.length,
      end: lineEnd,
      raw: rawLine,
      clean: cleanLine,
      inFence: lineInFence,
    });
    if (nl < 0) break;
    pos = nl + 1;
  }

  const RE_TASK = /^([ \t]*(?:[-*+]|\d+\.)[ \t]+\[)([ xX])(\])/;
  const RE_CONT = /^[ \t]{2,}\S/;

  const isPartOfList = idx => {
    if (idx < 0 || idx >= lines.length || lines[idx].inFence) return false;
    const c = lines[idx].clean;
    if (!c.trim()) return false;
    return RE_TASK.test(c) || RE_CONT.test(c);
  };

  let curLineIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (safeOffset >= lines[i].start && safeOffset <= lines[i].end) {
      curLineIdx = i;
      break;
    }
  }

  let anchorIdx = -1;
  if (isPartOfList(curLineIdx)) {
    anchorIdx = curLineIdx;
  } else {
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].inFence && RE_TASK.test(lines[i].clean)) {
        anchorIdx = i;
        break;
      }
    }
  }
  if (anchorIdx < 0) return null;

  let blockStart = anchorIdx;
  while (blockStart > 0 && isPartOfList(blockStart - 1)) blockStart--;
  let blockEnd = anchorIdx;
  while (blockEnd + 1 < lines.length && isPartOfList(blockEnd + 1)) blockEnd++;

  const taskIndices = [];
  for (let i = blockStart; i <= blockEnd; i++) {
    if (!lines[i].inFence && RE_TASK.test(lines[i].clean)) taskIndices.push(i);
  }
  if (taskIndices.length === 0) return null;

  const allChecked = taskIndices.every(i => {
    const m = RE_TASK.exec(lines[i].clean);
    return m && m[2].toLowerCase() === 'x';
  });
  const nextChar = allChecked ? ' ' : 'x';

  let changedCount = 0;
  const fromOffset = lines[blockStart].start;
  const toOffset = lines[blockEnd].cleanEnd;
  let rebuilt = '';
  for (let i = blockStart; i <= blockEnd; i++) {
    const line = lines[i];
    const eol = i < blockEnd ? src.slice(line.cleanEnd, lines[i + 1].start) : '';
    const m = !line.inFence ? RE_TASK.exec(line.clean) : null;
    if (m) {
      const curChecked = m[2].toLowerCase() === 'x';
      const targetChecked = nextChar === 'x';
      if (curChecked !== targetChecked) changedCount++;
      rebuilt += `${m[1]}${nextChar}${m[3]}${line.clean.slice(m[0].length)}${eol}`;
    } else {
      rebuilt += line.clean + eol;
    }
  }
  if (changedCount === 0) return null;

  return {
    checked: !allChecked,
    count: changedCount,
    total: taskIndices.length,
    source: src.slice(0, fromOffset) + rebuilt + src.slice(toOffset),
    change: { from: fromOffset, to: toOffset, insert: rebuilt },
    cursor: Math.min(safeOffset, src.length),
  };
}

export function formatNumericTableCellValue(rawText) {
  const original = String(rawText ?? '');
  const trimmed = original.trim();
  if (!trimmed) return original;
  // Match optional currency prefix, optional sign, integer/already-comma-grouped digits, optional decimal, optional % suffix
  const m = /^([￥¥$€£₩]?)\s*([+-]?)\s*(\d[\d,，]*)(?:\.(\d+))?\s*(%?)$/.exec(trimmed);
  if (!m) return original;
  const currency = m[1] || '';
  const sign = m[2] || '';
  const rawInt = m[3].replace(/[,，]/g, '');
  const frac = m[4];
  const percent = m[5] || '';
  // Guard against plain 4-digit years (1900..2099) without currency, sign, decimal, or existing comma
  if (!currency && !sign && frac === undefined && !percent && !/[,，]/.test(m[3]) && /^(19|20)\d{2}$/.test(rawInt)) {
    return original;
  }
  // Guard against leading-zero identifier codes like "0019" unless decimal or currency/percent is present
  if (rawInt.length > 1 && rawInt.startsWith('0') && frac === undefined && !currency && !percent) {
    return original;
  }
  const normalizedInt = rawInt.replace(/^0+(?=\d)/, '');
  const groupedInt = normalizedInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const formattedNumber = frac !== undefined ? `${groupedInt}.${frac}` : groupedInt;
  return `${currency}${sign}${formattedNumber}${percent}`;
}

export function richChange(source, previous, next, ranges) {
  let first = 0;
  while (first < previous.childCount && first < next.childCount && sameMarkdownBlock(previous.child(first), next.child(first))) first++;
  if (first === previous.childCount && first === next.childCount) return null;
  let remaining = 0;
  while (remaining < previous.childCount - first && remaining < next.childCount - first && sameMarkdownBlock(previous.child(previous.childCount - remaining - 1), next.child(next.childCount - remaining - 1))) remaining++;
  const from = ranges[first]?.from ?? source.length;
  const to = Math.max(from, ranges[previous.childCount - remaining - 1]?.to ?? from);
  const children = [];
  for (let index = first; index < next.childCount - remaining; index++) children.push(next.child(index));
  let replacement = children.length ? serializer.serialize(schema.node('doc', null, children)) : '';
  if (replacement && first === previous.childCount && from > 0 && !source.slice(0, from).endsWith('\n\n')) replacement = '\n\n' + replacement;
  if (replacement && (source.slice(from, to).endsWith('\n') || to < source.length)) replacement += to < source.length && source[to] !== '\n' ? '\n\n' : '\n';
  const localChange = minimalChange(source.slice(from, to), replacement);
  return { from: from + localChange.from, to: from + localChange.to, insert: localChange.insert };
}

function findRunByProsePos(runs, position) {
  let left = 0;
  let right = runs.length - 1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    const item = runs[mid];
    const end = item.position + item.text.length;
    if (position >= item.position && position <= end) return item;
    if (end < position) left = mid + 1;
    else right = mid - 1;
  }
  return null;
}

function findRunIndexByProseSpan(runs, from, to) {
  let left = 0;
  let right = runs.length - 1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    const item = runs[mid];
    const end = item.position + item.text.length;
    if (from >= item.position && to <= end) return mid;
    if (end < from) left = mid + 1;
    else right = mid - 1;
  }
  return -1;
}

function findRunBySourcePos(runs, position) {
  let left = 0;
  let right = runs.length - 1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    const item = runs[mid];
    if (position >= item.from && position <= item.to) return item;
    if (item.to < position) left = mid + 1;
    else right = mid - 1;
  }
  return null;
}

export function findRangeByProsePos(ranges, position) {
  if (!Array.isArray(ranges) || !ranges.length) return null;
  let left = 0;
  let right = ranges.length - 1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    const item = ranges[mid];
    if (position >= item.position && position <= item.end) return item;
    if (item.end < position) left = mid + 1;
    else right = mid - 1;
  }
  return null;
}

function findRangeIndexByProsePos(ranges, position) {
  let left = 0;
  let right = ranges.length - 1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    const item = ranges[mid];
    if (position >= item.position && position <= item.end) return mid;
    if (item.end < position) left = mid + 1;
    else right = mid - 1;
  }
  return -1;
}

export function findLastRangeBySourcePos(ranges, position) {
  if (!Array.isArray(ranges) || !ranges.length) return null;
  let left = 0;
  let right = ranges.length - 1;
  let candidate = -1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    if (ranges[mid].from <= position) {
      candidate = mid;
      left = mid + 1;
    } else {
      right = mid - 1;
    }
  }
  for (let i = candidate; i >= 0 && i >= candidate - 2; i--) {
    if (position >= ranges[i].from && position <= ranges[i].to) return ranges[i];
  }
  return null;
}

function findLastRunBeforeProse(runs, blockStart, maxEnd) {
  let left = 0;
  let right = runs.length - 1;
  let best = null;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    const item = runs[mid];
    if (item.position + item.text.length <= maxEnd) {
      if (item.position >= blockStart) best = item;
      left = mid + 1;
    } else {
      right = mid - 1;
    }
  }
  return best;
}

function findPrevAndNextRunInBlock(runs, blockStart, blockEnd, sourcePos) {
  let left = 0;
  let right = runs.length - 1;
  let prevIdx = -1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    if (runs[mid].to <= sourcePos) {
      prevIdx = mid;
      left = mid + 1;
    } else {
      right = mid - 1;
    }
  }
  const prevRun = prevIdx >= 0 && runs[prevIdx].position >= blockStart && runs[prevIdx].position <= blockEnd ? runs[prevIdx] : null;
  let nextIdx = prevIdx + 1;
  while (nextIdx < runs.length && runs[nextIdx].from < sourcePos) nextIdx++;
  const nextRun = nextIdx < runs.length && runs[nextIdx].position >= blockStart && runs[nextIdx].position <= blockEnd ? runs[nextIdx] : null;
  return { prevRun, nextRun };
}

export function sourcePosition(parsed, position, association = 1) {
  const run = findRunByProsePos(parsed.runs, position);
  if (run) return run.from + position - run.position;
  const block = findRangeByProsePos(parsed.ranges, position);
  if (!block) return parsed.source.length;
  if (association < 0) {
    const previous = findLastRunBeforeProse(parsed.runs, block.position, position);
    if (previous) return previous.to;
  }
  return association > 0 ? block.from : block.to;
}

export function prosePosition(parsed, position) {
  const run = findRunBySourcePos(parsed.runs, position);
  if (run) return run.position + position - run.from;
  const atom = parsed.atoms?.find(item => position >= item.from && position <= item.to);
  if (atom) return position <= atom.from ? atom.position : atom.end;
  const block = findLastRangeBySourcePos(parsed.ranges, position);
  if (block) {
    const { prevRun, nextRun } = findPrevAndNextRunInBlock(parsed.runs, block.position, block.end, position);
    if (prevRun && nextRun) {
      return (position - prevRun.to <= nextRun.from - position)
        ? prevRun.position + prevRun.text.length
        : nextRun.position;
    }
    if (nextRun) return nextRun.position;
    if (prevRun) return prevRun.position + prevRun.text.length;
    return Math.min(block.position + 1, parsed.doc.content.size);
  }
  return Math.max(0, parsed.doc.content.size - 1);
}

export function atomRangeAt(parsed, from, to = from) {
  const inlineAtom = parsed.atoms?.find(item => from < item.to && to > item.from);
  if (inlineAtom) return { from: inlineAtom.position, to: inlineAtom.end, node: inlineAtom.node };
  const block = findLastRangeBySourcePos(parsed.ranges, from);
  if (block && from >= block.from && to <= block.to && ['mermaid', 'math_block', 'front_matter', 'toc', 'page_break'].includes(block.node.type.name)) {
    return { from: block.position, to: block.end, node: block.node };
  }
  return null;
}

export function plainTextChange(parsed, transaction) {
  if (!parsed?.doc || parsed.doc.content.size !== transaction.before.content.size) return null;
  if (transaction.steps.length !== 1) return null;
  const step = transaction.steps[0];
  if (!step.slice || step.slice.openStart || step.slice.openEnd || !Number.isInteger(step.from) || !Number.isInteger(step.to)) return null;
  const block = findRangeByProsePos(parsed.ranges, step.from);
  if (!block || step.to > block.end) return null;
  if (block.node.type.name === 'html_block' || (block.node.type.name === 'table' && block.node.attrs.format === 'html')) return null;
  const runIdx = findRunIndexByProseSpan(parsed.runs, step.from, step.to);
  if (runIdx < 0) return null;
  const run = parsed.runs[runIdx];
  let text = '';
  let valid = true;
  step.slice.content.forEach(node => {
    if (!node.isText || node.marks.some(mark => !transaction.before.resolve(step.from).marks().some(existing => existing.eq(mark)))) valid = false;
    text += node.text || '';
  });
  if (!valid || /[\n\r*_[\]`<>$\\]/.test(text)) return null;
  return { from: run.from + step.from - run.position, to: run.from + step.to - run.position, insert: text, runIndex: runIdx };
}

export function applyPlainTextParsedPatch(parsed, nextDoc, nextSource, change, step) {
  if (!parsed || !nextDoc || typeof nextSource !== 'string' || !change || !step) return null;
  if (/[\n\r*_[\]`<>$\\~^#=|]/.test(String(change.insert || ''))) return null;
  const runIdx = Number.isInteger(change.runIndex) ? change.runIndex : findRunIndexByProseSpan(parsed.runs, step.from, step.to);
  if (runIdx < 0) return null;
  const targetRun = parsed.runs[runIdx];
  const blockIdx = findRangeIndexByProsePos(parsed.ranges, step.from);
  if (blockIdx < 0 || step.to > parsed.ranges[blockIdx].end) return null;
  const targetBlock = parsed.ranges[blockIdx];
  if (targetBlock.node.type.name === 'front_matter' || targetBlock.node.type.name === 'toc') return null;
  const newRunText = targetRun.text.slice(0, step.from - targetRun.position) + change.insert + targetRun.text.slice(step.to - targetRun.position);
  if (!newRunText.length) return null;
  const srcDelta = change.insert.length - (change.to - change.from);
  const proseDelta = change.insert.length - (step.to - step.from);
  if (srcDelta !== proseDelta) return null;
  if (nextDoc.childCount !== parsed.doc.childCount) return null;
  const updatedBlockNode = nextDoc.child(blockIdx);
  if (updatedBlockNode.nodeSize !== targetBlock.node.nodeSize + proseDelta) return null;

  const ranges = new Array(parsed.ranges.length);
  for (let i = 0; i < parsed.ranges.length; i++) {
    const r = parsed.ranges[i];
    if (i < blockIdx) {
      ranges[i] = r;
    } else if (i === blockIdx) {
      ranges[i] = { from: r.from, to: r.to + srcDelta, position: r.position, end: r.end + proseDelta, node: updatedBlockNode };
    } else {
      ranges[i] = { from: r.from + srcDelta, to: r.to + srcDelta, position: r.position + proseDelta, end: r.end + proseDelta, node: nextDoc.child(i) };
    }
  }

  const runs = new Array(parsed.runs.length);
  for (let i = 0; i < parsed.runs.length; i++) {
    const rn = parsed.runs[i];
    if (i < runIdx) {
      runs[i] = rn;
    } else if (i === runIdx) {
      runs[i] = { from: rn.from, to: rn.to + srcDelta, position: rn.position, text: newRunText };
    } else {
      runs[i] = { from: rn.from + srcDelta, to: rn.to + srcDelta, position: rn.position + proseDelta, text: rn.text };
    }
  }

  const atoms = (parsed.atoms || []).map(a => (
    a.position <= step.from
      ? a
      : { from: a.from + srcDelta, to: a.to + srcDelta, position: a.position + proseDelta, end: a.end + proseDelta, node: a.node }
  ));

  blockPatchPerfStats.patchHits++;
  return { doc: nextDoc, ranges, runs, atoms, source: nextSource };
}

export const blockPatchPerfStats = {
  patchHits: 0,
  patchFallbacks: 0,
};
if (typeof window !== 'undefined') window.__inkletBlockPatchPerfStats = blockPatchPerfStats;

export function applyBlockRangeParsedPatch(parsed, nextDoc, nextSource, change) {
  if (!parsed || !nextDoc || typeof nextSource !== 'string' || !change) return null;
  const prevDoc = parsed.doc;
  const prevRanges = parsed.ranges;
  if (!prevDoc || !Array.isArray(prevRanges) || prevRanges.length !== prevDoc.childCount) return null;
  if (prevDoc.childCount < 2) return null;

  let first = 0;
  while (first < prevDoc.childCount && first < nextDoc.childCount && prevDoc.child(first).eq(nextDoc.child(first))) {
    first++;
  }
  if (first === prevDoc.childCount && first === nextDoc.childCount) return null;

  let remaining = 0;
  while (
    remaining < prevDoc.childCount - first &&
    remaining < nextDoc.childCount - first &&
    prevDoc.child(prevDoc.childCount - 1 - remaining).eq(nextDoc.child(nextDoc.childCount - 1 - remaining))
  ) {
    remaining++;
  }

  // Only take the fast incremental path when at least 1 surrounding block is unchanged
  if (first + remaining === 0) return null;

  const prevEndIdx = prevDoc.childCount - remaining;
  const nextEndIdx = nextDoc.childCount - remaining;
  const srcDelta = change.insert.length - (change.to - change.from);

  // Source span covering the modified middle blocks in nextSource
  const middleFrom = first < prevRanges.length
    ? prevRanges[first].from
    : (prevRanges[prevRanges.length - 1]?.to ?? 0);
  const prevMiddleTo = prevEndIdx > first
    ? prevRanges[prevEndIdx - 1].to
    : middleFrom;
  const middleTo = Math.max(middleFrom, Math.min(nextSource.length, prevMiddleTo + srcDelta));

  const replacedCount = nextEndIdx - first;
  let middleParsed = null;
  if (replacedCount > 0) {
    const sliceText = nextSource.slice(middleFrom, middleTo);
    middleParsed = parseDocument(sliceText);
    if (middleParsed.doc.childCount !== replacedCount) {
      blockPatchPerfStats.patchFallbacks++;
      return null;
    }
  }

  // Prose offset where `first` starts
  let proseCursor = first < prevRanges.length
    ? prevRanges[first].position
    : prevDoc.content.size;
  const prevMiddleProseEnd = prevEndIdx > first
    ? prevRanges[prevEndIdx - 1].end
    : proseCursor;

  const nextRanges = new Array(nextDoc.childCount);
  for (let i = 0; i < first; i++) {
    nextRanges[i] = prevRanges[i];
  }
  for (let k = 0; k < replacedCount; k++) {
    const child = nextDoc.child(first + k);
    const localRange = middleParsed.ranges[k];
    const rFrom = middleFrom + localRange.from;
    const rTo = middleFrom + localRange.to;
    nextRanges[first + k] = {
      from: rFrom,
      to: rTo,
      position: proseCursor,
      end: proseCursor + child.nodeSize,
      node: child,
    };
    proseCursor += child.nodeSize;
  }
  const proseDelta = proseCursor - prevMiddleProseEnd;
  for (let r = 0; r < remaining; r++) {
    const prevIdx = prevEndIdx + r;
    const nextIdx = nextEndIdx + r;
    const oldR = prevRanges[prevIdx];
    nextRanges[nextIdx] = {
      from: oldR.from + srcDelta,
      to: oldR.to + srcDelta,
      position: oldR.position + proseDelta,
      end: oldR.end + proseDelta,
      node: nextDoc.child(nextIdx),
    };
  }

  const prefixProseEnd = first < prevRanges.length ? prevRanges[first].position : prevDoc.content.size;
  const suffixProseStart = prevEndIdx < prevRanges.length ? prevRanges[prevEndIdx].position : prevDoc.content.size;
  const middleProseBase = prefixProseEnd;

  const nextRuns = [];
  for (const rn of parsed.runs) {
    if (rn.position + rn.text.length <= prefixProseEnd) {
      nextRuns.push(rn);
    } else {
      break;
    }
  }
  if (middleParsed) {
    for (const rn of middleParsed.runs) {
      nextRuns.push({
        from: middleFrom + rn.from,
        to: middleFrom + rn.to,
        position: middleProseBase + rn.position,
        text: rn.text,
      });
    }
  }
  for (const rn of parsed.runs) {
    if (rn.position >= suffixProseStart) {
      nextRuns.push({
        from: rn.from + srcDelta,
        to: rn.to + srcDelta,
        position: rn.position + proseDelta,
        text: rn.text,
      });
    }
  }

  const nextAtoms = [];
  for (const a of (parsed.atoms || [])) {
    if (a.end <= prefixProseEnd) {
      nextAtoms.push(a);
    }
  }
  if (middleParsed?.atoms?.length) {
    for (const a of middleParsed.atoms) {
      nextAtoms.push({
        from: middleFrom + a.from,
        to: middleFrom + a.to,
        position: middleProseBase + a.position,
        end: middleProseBase + a.end,
        node: a.node,
      });
    }
  }
  for (const a of (parsed.atoms || [])) {
    if (a.position >= suffixProseStart) {
      nextAtoms.push({
        from: a.from + srcDelta,
        to: a.to + srcDelta,
        position: a.position + proseDelta,
        end: a.end + proseDelta,
        node: a.node,
      });
    }
  }

  blockPatchPerfStats.patchHits++;
  return { doc: nextDoc, ranges: nextRanges, runs: nextRuns, atoms: nextAtoms, source: nextSource };
}

const outlineCache = new WeakMap();
const headingsCache = new WeakMap();
const blockHeadingsCache = new WeakMap();
const inlineSemanticSpansCache = new WeakMap();
const blockInlineSpansCache = new WeakMap();
const taskListSummaryCache = new WeakMap();
const taskListSubtreeCache = new WeakMap();
const calloutBaseCache = new WeakMap();
const blockquoteSubtreeCache = new WeakMap();
const tableStructureCache = new WeakMap();

export const outlinePerfStats = {
  blockScanCount: 0,
  blockCacheHits: 0,
};
if (typeof window !== 'undefined') window.__inkletOutlinePerfStats = outlinePerfStats;

export const inlineSpansPerfStats = {
  blockScanCount: 0,
  blockCacheHits: 0,
};
if (typeof window !== 'undefined') window.__inkletInlineSpansPerfStats = inlineSpansPerfStats;

export const taskListPerfStats = {
  listScanCount: 0,
  listCacheHits: 0,
};
if (typeof window !== 'undefined') window.__inkletTaskListPerfStats = taskListPerfStats;

export const calloutPerfStats = {
  quoteScanCount: 0,
  quoteCacheHits: 0,
};
if (typeof window !== 'undefined') window.__inkletCalloutPerfStats = calloutPerfStats;

export const tablePerfStats = {
  tableScanCount: 0,
  tableCacheHits: 0,
};
if (typeof window !== 'undefined') window.__inkletTablePerfStats = tablePerfStats;

export function findRangeByPosition(ranges, position) {
  let left = 0;
  let right = ranges.length - 1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    const item = ranges[mid];
    if (item.position === position) return item;
    if (item.position < position) left = mid + 1;
    else right = mid - 1;
  }
  return null;
}

export function outlineOf(parsed) {
  if (!parsed || typeof parsed !== 'object') return [];
  const cached = outlineCache.get(parsed);
  if (cached) return cached;
  const doc = parsed.doc;
  const headings = documentHeadings(doc);
  if (!headings.length) {
    const empty = [];
    outlineCache.set(parsed, empty);
    return empty;
  }
  const src = String(parsed.source || '');
  const rawEntries = headings.map(heading => {
    const range = findRangeByPosition(parsed.ranges || [], heading.position);
    return {
      text: heading.text,
      level: heading.level,
      from: range?.from ?? sourcePosition(parsed, heading.position + 1),
      headingTo: range?.to ?? sourcePosition(parsed, heading.position + 1),
      position: heading.position,
    };
  });

  // Pre-build cumulative per-top-level-block word metrics using WeakMap-cached blockWordStats & blockDetailedStats
  const hasTopBlocks = doc && typeof doc.childCount === 'number' && typeof doc.child === 'function';
  if (hasTopBlocks) {
    const blockCount = doc.childCount;
    const blockPositions = new Array(blockCount + 1);
    const prefixHan = new Float64Array(blockCount + 1);
    const prefixEng = new Float64Array(blockCount + 1);
    const prefixNum = new Float64Array(blockCount + 1);
    let pos = 0;
    for (let i = 0; i < blockCount; i++) {
      blockPositions[i] = pos;
      const child = doc.child(i);
      const w = blockWordStats(child);
      const d = blockDetailedStats(child);
      prefixHan[i + 1] = prefixHan[i] + w.han;
      prefixEng[i + 1] = prefixEng[i] + d.englishWords;
      prefixNum[i + 1] = prefixNum[i] + w.numbers;
      pos += child.nodeSize;
    }
    blockPositions[blockCount] = pos;

    const findBlockIdx = targetPos => {
      let lo = 0;
      let hi = blockCount - 1;
      let ans = blockCount;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        if (blockPositions[mid] >= targetPos) {
          ans = mid;
          hi = mid - 1;
        } else if (blockPositions[mid + 1] > targetPos) {
          return mid;
        } else {
          lo = mid + 1;
        }
      }
      return ans;
    };

    const result = rawEntries.map((entry, idx) => {
      let sectionEnd = src.length;
      let endBlockIdx = blockCount;
      for (let j = idx + 1; j < rawEntries.length; j++) {
        if (rawEntries[j].level <= entry.level) {
          sectionEnd = rawEntries[j].from;
          endBlockIdx = findBlockIdx(rawEntries[j].position);
          break;
        }
      }
      const startBlockIdx = Math.min(endBlockIdx, findBlockIdx(entry.position));
      const han = prefixHan[endBlockIdx] - prefixHan[startBlockIdx];
      const eng = prefixEng[endBlockIdx] - prefixEng[startBlockIdx];
      const num = prefixNum[endBlockIdx] - prefixNum[startBlockIdx];
      const sectionWords = han + eng + Math.ceil(num / 3);
      const sectionMinutes = sectionWords === 0 ? 0 : Math.max(1, Math.ceil(sectionWords / 350));
      return {
        text: entry.text,
        level: entry.level,
        from: entry.from,
        position: entry.position,
        sectionEnd,
        sectionWords,
        sectionMinutes,
      };
    });
    outlineCache.set(parsed, result);
    return result;
  }

  const result = rawEntries.map((entry, idx) => {
    let sectionEnd = src.length;
    for (let j = idx + 1; j < rawEntries.length; j++) {
      if (rawEntries[j].level <= entry.level) {
        sectionEnd = rawEntries[j].from;
        break;
      }
    }
    const bodySlice = src.slice(Math.min(src.length, entry.from), Math.min(src.length, sectionEnd));
    const counts = { han: 0, letters: 0, numbers: 0, total: 0 };
    countTextChunk(bodySlice, counts);
    let englishWords = 0;
    const engMatches = bodySlice.match(/[a-zA-Z0-9]+(?:['’-][a-zA-Z0-9]+)*/g);
    if (engMatches) englishWords = engMatches.length;
    const sectionWords = counts.han + englishWords + Math.ceil(counts.numbers / 3);
    const sectionMinutes = sectionWords === 0 ? 0 : Math.max(1, Math.ceil(sectionWords / 350));
    return {
      text: entry.text,
      level: entry.level,
      from: entry.from,
      position: entry.position,
      sectionEnd,
      sectionWords,
      sectionMinutes,
    };
  });
  outlineCache.set(parsed, result);
  return result;
}

function blockHeadingsOf(block) {
  let cached = block && typeof block === 'object' ? blockHeadingsCache.get(block) : null;
  if (cached) {
    outlinePerfStats.blockCacheHits++;
    return cached;
  }
  outlinePerfStats.blockScanCount++;
  const rel = [];
  if (block.type.name === 'heading') {
    rel.push({ text: block.textContent, level: block.attrs.level, relPos: 0 });
  } else if (block.type.name === 'html_block') {
    block.descendants((node, pos) => {
      if (node.type.name === 'heading') {
        rel.push({ text: node.textContent, level: node.attrs.level, relPos: pos + 1 });
      }
      return node.type.name === 'html_block';
    });
  }
  if (typeof block === 'object') blockHeadingsCache.set(block, rel);
  return rel;
}

export function documentHeadings(doc) {
  if (!doc || typeof doc !== 'object') return [];
  const cached = headingsCache.get(doc);
  if (cached) return cached;
  const headings = [];
  if (typeof doc.childCount === 'number' && typeof doc.child === 'function') {
    let offset = 0;
    for (let i = 0; i < doc.childCount; i++) {
      const child = doc.child(i);
      const relList = blockHeadingsOf(child);
      for (let k = 0; k < relList.length; k++) {
        const h = relList[k];
        headings.push({
          id: 'inklet_heading_' + (headings.length + 1),
          text: h.text,
          level: h.level,
          position: offset + h.relPos,
        });
      }
      offset += child.nodeSize;
    }
  } else {
    doc.descendants((node, position) => {
      if (node.type.name === 'heading') headings.push({ id: 'inklet_heading_' + (headings.length + 1), text: node.textContent, level: node.attrs.level, position });
      return node.type.name === 'html_block';
    });
  }
  headingsCache.set(doc, headings);
  return headings;
}

export function documentAnchors(doc) {
  const anchors = [];
  let pending = [];
  doc.descendants((node, position) => {
    if (node.type.name === 'html_anchor') { const entry = { id: node.attrs.id, position }; anchors.push(entry); pending.push(entry); }
    else if (node.type.name === 'html_anchor_inline') anchors.push({ id: node.attrs.id, position: position + node.nodeSize });
    else if ((node.isTextblock && (node.textContent || node.childCount)) || node.type.name === 'mermaid' || node.type.name === 'table') {
      for (const entry of pending) entry.position = position + (node.isTextblock ? 1 : 0);
      pending = [];
    }
  });
  return anchors;
}

function githubHeadingSlug(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
}

export function fragmentTarget(doc, href) {
  if (!href?.startsWith('#')) return null;
  let id;
  try { id = decodeURIComponent(href.slice(1)).trim(); } catch { return null; }
  if (!id) return null;
  const anchors = documentAnchors(doc).filter(entry => entry.id === id);
  if (anchors.length === 1) return anchors[0].position;
  if (anchors.length > 1) return null;
  const headings = documentHeadings(doc);
  const direct = headings.find(entry => entry.id === id);
  if (direct) return direct.position + 1;
  const slugCounts = new Map();
  for (const entry of headings) {
    const base = githubHeadingSlug(entry.text);
    if (!base) continue;
    const seen = slugCounts.get(base) || 0;
    slugCounts.set(base, seen + 1);
    const candidate = seen === 0 ? base : `${base}-${seen}`;
    if (candidate === id || entry.text.trim() === id) return entry.position + 1;
  }
  return null;
}

export function inspectFragmentPreview(doc, href) {
  if (!href?.startsWith('#')) return null;
  let rawId;
  try { rawId = decodeURIComponent(href.slice(1)).trim(); } catch { return null; }
  if (!rawId) return null;
  const targetPos = fragmentTarget(doc, href);
  if (targetPos === null) {
    return { found: false, id: rawId, badge: `#${rawId}`, title: '', excerpt: `未找到页内锚点 #${rawId}` };
  }
  let targetHeading = null;
  let nextText = '';
  let capturedTarget = false;
  doc.forEach((node, pos) => {
    const end = pos + node.nodeSize;
    if (!capturedTarget && targetPos >= pos && targetPos <= end) {
      capturedTarget = true;
      if (node.type.name === 'heading') {
        targetHeading = { level: node.attrs.level, text: node.textContent.trim() };
      } else {
        nextText = node.textContent.replace(/\s+/g, ' ').trim();
      }
      return;
    }
    if (capturedTarget && !nextText) {
      if (node.type.name === 'heading') return;
      const candidate = node.textContent.replace(/\s+/g, ' ').trim();
      if (candidate) nextText = candidate;
    }
  });
  const badge = targetHeading ? `H${targetHeading.level}` : `#${rawId}`;
  const title = targetHeading ? targetHeading.text : '';
  const excerptSource = nextText || title || `#${rawId}`;
  const excerpt = excerptSource.length > 140 ? excerptSource.slice(0, 140) + '…' : excerptSource;
  return { found: true, id: rawId, badge, title, excerpt };
}

const wordStatsCache = new WeakMap();
const blockWordStatsCache = new WeakMap();
const detailedDocCache = new WeakMap();
const blockDetailStatsCache = new WeakMap();

const RE_SINGLE_ALNUM = /^[\p{L}\p{N}]$/u;
const RE_HAN_CHAR = /\p{Script=Han}/u;
const RE_NUM_CHAR = /\p{N}/u;
const RE_NON_WS = /\S/;

function isCommonNonAlnumPunct(code) {
  return (
    code === 0x3001 || code === 0x3002 || code === 0x300A || code === 0x300B ||
    code === 0x300C || code === 0x300D || code === 0x3010 || code === 0x3011 ||
    code === 0xFF01 || code === 0xFF08 || code === 0xFF09 || code === 0xFF0C ||
    code === 0xFF1A || code === 0xFF1B || code === 0xFF1F || code === 0x2014 ||
    code === 0x2018 || code === 0x2019 || code === 0x201C || code === 0x201D ||
    code === 0x2026 || code === 0x00B7 || code === 0x2192 || code === 0x3000 ||
    code === 0x00A0
  );
}

function countTextChunk(text, out) {
  if (!text) return;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      if (code >= 48 && code <= 57) {
        out.numbers++;
        out.total++;
      } else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
        out.letters++;
        out.total++;
      }
      continue;
    }
    if (code >= 0x4E00 && code <= 0x9FFF) {
      out.han++;
      out.total++;
      continue;
    }
    if (isCommonNonAlnumPunct(code)) continue;
    const cp = text.codePointAt(i);
    if (cp > 0xFFFF) i++;
    const ch = String.fromCodePoint(cp);
    if (!RE_SINGLE_ALNUM.test(ch)) continue;
    if (RE_HAN_CHAR.test(ch)) out.han++;
    else if (RE_NUM_CHAR.test(ch)) out.numbers++;
    else out.letters++;
    out.total++;
  }
}

function isAsciiAlphaCode(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function countEnglishWordsInText(text) {
  if (!text) return 0;
  const len = text.length;
  let words = 0;
  for (let i = 0; i < len; i++) {
    if (!isAsciiAlphaCode(text.charCodeAt(i))) continue;
    words++;
    i++;
    while (i < len) {
      while (i < len && isAsciiAlphaCode(text.charCodeAt(i))) i++;
      if (i + 1 < len) {
        const sep = text.charCodeAt(i);
        if ((sep === 39 /* ' */ || sep === 45 /* - */ || sep === 0x2019 /* ’ */) && isAsciiAlphaCode(text.charCodeAt(i + 1))) {
          i += 2;
          continue;
        }
      }
      break;
    }
  }
  return words;
}

function nodeHasNonWhitespace(node) {
  if (!node) return false;
  if (node.isText) return RE_NON_WS.test(node.text);
  for (let i = 0; i < node.childCount; i++) {
    if (nodeHasNonWhitespace(node.child(i))) return true;
  }
  return false;
}

function blockWordStats(block) {
  let cached = block && typeof block === 'object' ? blockWordStatsCache.get(block) : null;
  if (cached) return cached;
  cached = { han: 0, letters: 0, numbers: 0, total: 0 };
  if (!block) return cached;
  if (block.isText) {
    countTextChunk(block.text, cached);
  } else {
    block.descendants(node => {
      if (node.isText) countTextChunk(node.text, cached);
    });
  }
  if (typeof block === 'object') blockWordStatsCache.set(block, cached);
  return cached;
}

function blockDetailedStats(block) {
  let cached = block && typeof block === 'object' ? blockDetailStatsCache.get(block) : null;
  if (cached) return cached;
  cached = { englishWords: 0, paragraphs: 0, headings: 0, codeBlocks: 0, tables: 0 };
  if (!block) return cached;
  const inspectNode = node => {
    if (node.isText) {
      cached.englishWords += countEnglishWordsInText(node.text);
      return;
    }
    const typeName = node.type.name;
    if (typeName === 'paragraph') {
      if (nodeHasNonWhitespace(node)) cached.paragraphs++;
    } else if (typeName === 'heading') cached.headings++;
    else if (typeName === 'code_block' || typeName === 'mermaid') cached.codeBlocks++;
    else if (typeName === 'table') cached.tables++;
  };
  inspectNode(block);
  if (!block.isText) block.descendants(inspectNode);
  if (typeof block === 'object') blockDetailStatsCache.set(block, cached);
  return cached;
}

export function wordStatistics(doc) {
  if (doc && typeof doc === 'object' && wordStatsCache.has(doc)) {
    return wordStatsCache.get(doc);
  }
  const counts = { han: 0, letters: 0, numbers: 0, total: 0 };
  if (!doc) return counts;
  if (typeof doc.childCount === 'number' && typeof doc.child === 'function') {
    for (let i = 0; i < doc.childCount; i++) {
      const part = blockWordStats(doc.child(i));
      counts.han += part.han;
      counts.letters += part.letters;
      counts.numbers += part.numbers;
      counts.total += part.total;
    }
  } else {
    doc.descendants(node => {
      if (node.isText) countTextChunk(node.text, counts);
    });
  }
  if (typeof doc === 'object') wordStatsCache.set(doc, counts);
  return counts;
}

export function detailedDocumentStatistics(source = '', doc = null, selectionRange = null) {
  const rawStr = String(source || '');
  const normalized = rawStr.indexOf('\r') >= 0 ? rawStr.replace(/\r\n/g, '\n') : rawStr;
  const parsedDoc = doc || parseDocument(normalized).doc;
  let docSummary = parsedDoc && typeof parsedDoc === 'object' ? detailedDocCache.get(parsedDoc) : null;
  if (!docSummary || docSummary.sourceLen !== normalized.length) {
    const base = wordStatistics(parsedDoc);
    let englishWords = 0;
    let paragraphs = 0;
    let headings = 0;
    let codeBlocks = 0;
    let tablesCount = 0;
    if (parsedDoc && typeof parsedDoc.childCount === 'number' && typeof parsedDoc.child === 'function') {
      for (let i = 0; i < parsedDoc.childCount; i++) {
        const part = blockDetailedStats(parsedDoc.child(i));
        englishWords += part.englishWords;
        paragraphs += part.paragraphs;
        headings += part.headings;
        codeBlocks += part.codeBlocks;
        tablesCount += part.tables;
      }
    } else if (parsedDoc) {
      parsedDoc.descendants(node => {
        if (node.isText) {
          englishWords += countEnglishWordsInText(node.text);
          return;
        }
        if (node.type.name === 'paragraph' && nodeHasNonWhitespace(node)) paragraphs++;
        else if (node.type.name === 'heading') headings++;
        else if (node.type.name === 'code_block' || node.type.name === 'mermaid') codeBlocks++;
        else if (node.type.name === 'table') tablesCount++;
      });
    }
    const readingUnits = base.han + englishWords + Math.ceil(base.numbers / 3);
    let charsWithSpaces = 0;
    let charsWithoutSpaces = 0;
    let lines = normalized.length === 0 ? 0 : 1;
    for (let i = 0; i < normalized.length; i++) {
      const code = normalized.charCodeAt(i);
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < normalized.length) {
        const low = normalized.charCodeAt(i + 1);
        if (low >= 0xDC00 && low <= 0xDFFF) i++;
      }
      charsWithSpaces++;
      if (code === 10) lines++;
      else if (code !== 32 && code !== 9 && code !== 13 && code !== 0x3000 && code !== 0x00A0) {
        charsWithoutSpaces++;
      }
    }
    const readingMinutes = readingUnits === 0 ? 0 : Math.max(1, Math.ceil(readingUnits / 350));
    const speakingMinutes = readingUnits === 0 ? 0 : Math.max(1, Math.ceil(readingUnits / 200));
    docSummary = {
      sourceLen: normalized.length,
      ...base,
      englishWords,
      readingUnits,
      charsWithSpaces,
      charsWithoutSpaces,
      paragraphs,
      headings,
      codeBlocks,
      tables: tablesCount,
      lines,
      readingMinutes,
      speakingMinutes,
    };
    if (parsedDoc && typeof parsedDoc === 'object') detailedDocCache.set(parsedDoc, docSummary);
  }

  let selectionStats = null;
  if (selectionRange && Number.isInteger(selectionRange.from) && Number.isInteger(selectionRange.to) && selectionRange.to !== selectionRange.from) {
    const start = Math.max(0, Math.min(selectionRange.from, selectionRange.to));
    const end = Math.min(normalized.length, Math.max(selectionRange.from, selectionRange.to));
    const slice = normalized.slice(start, end);
    if (slice.length > 0) {
      const selCounts = { han: 0, letters: 0, numbers: 0, total: 0 };
      countTextChunk(slice, selCounts);
      const selWords = countEnglishWordsInText(slice);
      let selCharsWithSpaces = 0;
      let selCharsWithoutSpaces = 0;
      let selLines = 1;
      for (let i = 0; i < slice.length; i++) {
        const code = slice.charCodeAt(i);
        if (code >= 0xD800 && code <= 0xDBFF && i + 1 < slice.length) {
          const low = slice.charCodeAt(i + 1);
          if (low >= 0xDC00 && low <= 0xDFFF) i++;
        }
        selCharsWithSpaces++;
        if (code === 10) selLines++;
        else if (code !== 32 && code !== 9 && code !== 13 && code !== 0x3000 && code !== 0x00A0) {
          selCharsWithoutSpaces++;
        }
      }
      selectionStats = {
        total: selCounts.total,
        han: selCounts.han,
        englishWords: selWords,
        charsWithSpaces: selCharsWithSpaces,
        charsWithoutSpaces: selCharsWithoutSpaces,
        lines: selLines,
      };
    }
  }

  const { sourceLen: _ignore, ...publicStats } = docSummary;
  return {
    ...publicStats,
    selection: selectionStats,
  };
}

export function extractTableMatrix(tableNode) {
  if (!tableNode || tableNode.type?.name !== 'table') return [];
  const matrix = [];
  tableNode.forEach(row => {
    const rowCells = [];
    row.forEach(cell => {
      const parts = [];
      cell.forEach(child => parts.push(child.textContent || ''));
      rowCells.push(parts.join(' ').replace(/\r?\n+/g, ' ').trim());
    });
    matrix.push(rowCells);
  });
  return matrix;
}

export function serializeTableMatrixAsTsv(matrix) {
  if (!Array.isArray(matrix) || !matrix.length) return '';
  return matrix
    .map(row => row.map(cell => String(cell ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t'))
    .join('\n');
}

export function serializeTableMatrixAsCsv(matrix) {
  if (!Array.isArray(matrix) || !matrix.length) return '';
  return matrix
    .map(row => row.map(cell => {
      const text = String(cell ?? '');
      if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
      return text;
    }).join(','))
    .join('\n');
}

export function serializeTableNodeAsMarkdown(tableNode) {
  if (!tableNode || tableNode.type?.name !== 'table') return '';
  return serializer.serialize(schema.node('doc', null, [tableNode])).trim();
}

export function serializeTableColumns(tableNode, columns = [], { includeHeader = true } = {}) {
  const matrix = extractTableMatrix(tableNode);
  if (!matrix.length) return '';
  const maxWidth = Math.max(0, ...matrix.map(r => r.length));
  const validCols = [...new Set(columns.filter(c => Number.isInteger(c) && c >= 0 && c < maxWidth))].sort((a, b) => a - b);
  if (!validCols.length) return '';
  const startRow = includeHeader ? 0 : 1;
  if (startRow >= matrix.length) return '';
  const sliced = matrix.slice(startRow).map(row => validCols.map(c => row[c] ?? ''));
  return serializeTableMatrixAsTsv(sliced);
}

export function serializeTableRows(tableNodeOrMatrix, rowIndices = []) {
  const matrix = Array.isArray(tableNodeOrMatrix) ? tableNodeOrMatrix : extractTableMatrix(tableNodeOrMatrix);
  if (!matrix.length) return '';
  const validRows = [...new Set(rowIndices.filter(r => Number.isInteger(r) && r >= 0 && r < matrix.length))].sort((a, b) => a - b);
  if (!validRows.length) return '';
  const sliced = validRows.map(r => matrix[r] ?? []);
  return serializeTableMatrixAsTsv(sliced);
}

export function isTableBodyRowEmpty(rowNode) {
  if (!rowNode || rowNode.childCount === 0) return true;
  for (let c = 0; c < rowNode.childCount; c++) {
    const cell = rowNode.child(c);
    if ((cell.textContent || '').trim().length > 0) return false;
    let hasMedia = false;
    cell.descendants(n => {
      if (n.type.name === 'image' || n.type.name === 'math_inline' || n.type.name === 'math_block') {
        hasMedia = true;
        return false;
      }
      return true;
    });
    if (hasMedia) return false;
  }
  return true;
}

export function findEmptyTableBodyRowIndices(tableNode) {
  if (!tableNode || tableNode.childCount <= 1) return [];
  const indices = [];
  for (let r = 1; r < tableNode.childCount; r++) {
    if (isTableBodyRowEmpty(tableNode.child(r))) indices.push(r);
  }
  return indices;
}

export function normalizeTableCellComparisonKey(rawText) {
  const raw = String(rawText ?? '').trim();
  if (!raw || /^(?:—|--|-)$/.test(raw)) return '';
  return raw.replace(/\s+/g, ' ').toLowerCase();
}

export function inspectTableStructure(tableNode) {
  if (!tableNode || tableNode.type?.name !== 'table') return null;
  const cached = tableStructureCache.get(tableNode);
  if (cached) {
    tablePerfStats.tableCacheHits++;
    return cached;
  }
  tablePerfStats.tableScanCount++;

  const rowCount = tableNode.childCount;
  const colCount = rowCount > 0 ? tableNode.child(0).childCount : 0;
  let hasMergedCells = false;
  const columns = Array.from({ length: colCount }, (_, colIndex) => ({
    colIndex,
    headerCell: null,
    bodyCells: [],
    duplicateCells: [],
    duplicateCount: 0,
    duplicateGroupCount: 0,
  }));

  let rowRelPos = 1;
  for (let r = 0; r < rowCount; r++) {
    const row = tableNode.child(r);
    let cellRelPos = rowRelPos + 1;
    for (let c = 0; c < row.childCount; c++) {
      const cell = row.child(c);
      const colspan = cell.attrs?.colspan || 1;
      const rowspan = cell.attrs?.rowspan || 1;
      const isSimpleCell = colspan === 1 && rowspan === 1;
      if (!isSimpleCell) hasMergedCells = true;
      if (c < colCount && isSimpleCell) {
        const colEntry = columns[c];
        const relFrom = cellRelPos;
        const relTo = cellRelPos + cell.nodeSize;
        if (r === 0) {
          colEntry.headerCell = { relFrom, relTo, text: (cell.textContent || '').trim() };
        } else {
          const norm = normalizeTableCellComparisonKey(cell.textContent);
          colEntry.bodyCells.push({ rowIndex: r, relFrom, relTo, norm });
        }
      }
      cellRelPos += cell.nodeSize;
    }
    rowRelPos += row.nodeSize;
  }

  for (const colEntry of columns) {
    const counts = new Map();
    for (const item of colEntry.bodyCells) {
      if (item.norm) counts.set(item.norm, (counts.get(item.norm) || 0) + 1);
    }
    let groupCount = 0;
    for (const freq of counts.values()) {
      if (freq >= 2) groupCount++;
    }
    for (const item of colEntry.bodyCells) {
      if (item.norm && (counts.get(item.norm) || 0) >= 2) {
        colEntry.duplicateCells.push({
          rowIndex: item.rowIndex,
          relFrom: item.relFrom,
          relTo: item.relTo,
          norm: item.norm,
        });
      }
    }
    colEntry.duplicateCount = colEntry.duplicateCells.length;
    colEntry.duplicateGroupCount = groupCount;
  }

  const descriptor = {
    rowCount,
    colCount,
    hasMergedCells,
    columns,
  };
  tableStructureCache.set(tableNode, descriptor);
  return descriptor;
}

export function deduplicateTableColumnRows(tableNode, colIndex = 0) {
  if (!tableNode || tableNode.type?.name !== 'table' || tableNode.attrs?.format === 'html') return null;
  if (tableNode.childCount <= 2 || !Number.isInteger(colIndex) || colIndex < 0) return null;
  const colCount = tableNode.child(0).childCount;
  if (colIndex >= colCount) return null;

  for (let r = 0; r < tableNode.childCount; r++) {
    const row = tableNode.child(r);
    if (row.childCount !== colCount) return null;
    for (let c = 0; c < row.childCount; c++) {
      const cell = row.child(c);
      if ((cell.attrs?.rowspan || 1) > 1 || (cell.attrs?.colspan || 1) > 1) return null;
    }
  }

  const seenKeys = new Set();
  const keptNonEmptyRows = [];
  const keptBlankKeyRows = [];
  let removedDuplicateCount = 0;
  let removedEmptyRowCount = 0;

  for (let r = 1; r < tableNode.childCount; r++) {
    const row = tableNode.child(r);
    if (isTableBodyRowEmpty(row)) {
      removedEmptyRowCount++;
      continue;
    }
    const cell = row.child(colIndex);
    const norm = normalizeTableCellComparisonKey(cell?.textContent || '');
    if (!norm) {
      keptBlankKeyRows.push(row);
      continue;
    }
    if (seenKeys.has(norm)) {
      removedDuplicateCount++;
      continue;
    }
    seenKeys.add(norm);
    keptNonEmptyRows.push(row);
  }

  const keptBodyRows = [...keptNonEmptyRows, ...keptBlankKeyRows];
  if (keptBodyRows.length === 0) {
    keptBodyRows.push(tableNode.child(1));
    if (removedEmptyRowCount > 0) removedEmptyRowCount--;
  }

  const nextRows = [tableNode.child(0), ...keptBodyRows];
  let changed = nextRows.length !== tableNode.childCount;
  if (!changed) {
    for (let r = 1; r < nextRows.length; r++) {
      if (nextRows[r] !== tableNode.child(r)) {
        changed = true;
        break;
      }
    }
  }
  if (!changed) return null;

  return {
    tableNode: tableNode.type.create(tableNode.attrs, nextRows),
    removedDuplicateCount,
    removedEmptyRowCount,
    totalRemovedCount: removedDuplicateCount + removedEmptyRowCount,
    keptBodyRowCount: keptBodyRows.length,
    uniqueValueCount: seenKeys.size,
  };
}

export function transposeTableNode(tableNode) {
  if (!tableNode || tableNode.type?.name !== 'table' || tableNode.attrs?.format === 'html') return null;
  const origRows = tableNode.childCount;
  if (origRows < 1) return null;
  const origCols = tableNode.child(0).childCount;
  if (origCols < 2) return null;
  // Transposed table has origCols rows (1 header + origCols - 1 body rows) and origRows columns
  for (let r = 0; r < origRows; r++) {
    const row = tableNode.child(r);
    if (row.childCount !== origCols) return null;
    for (let c = 0; c < origCols; c++) {
      const cell = row.child(c);
      if ((cell.attrs?.rowspan || 1) > 1 || (cell.attrs?.colspan || 1) > 1) return null;
    }
  }
  const nextRows = [];
  for (let c = 0; c < origCols; c++) {
    const isNewHeader = c === 0;
    const cellType = isNewHeader ? schema.nodes.table_header : schema.nodes.table_cell;
    const cells = [];
    for (let r = 0; r < origRows; r++) {
      const srcCell = tableNode.child(r).child(c);
      cells.push(cellType.create({ ...srcCell.attrs, colspan: 1, rowspan: 1, textAlign: null }, srcCell.content));
    }
    nextRows.push(schema.nodes.table_row.create(null, cells));
  }
  return tableNode.type.create(tableNode.attrs, nextRows);
}

export function normalizeSmartPasteUrl(rawPlain) {
  let trimmed = String(rawPlain ?? '').trim();
  if (trimmed.startsWith('<') && trimmed.endsWith('>') && trimmed.length > 2) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed || /[\s<>"']/.test(trimmed)) return null;
  if (/^(?:https?:\/\/|mailto:)/i.test(trimmed)) {
    if (/^https?:\/\/?$/i.test(trimmed) || /^mailto:?$/i.test(trimmed)) return null;
    return trimmed;
  }
  if (/^#[a-zA-Z0-9\u4e00-\u9fa5_-]+$/.test(trimmed)) {
    return trimmed;
  }
  if (/^www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/[^\s<>"']*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return null;
}

export function applySmartUrlToMarkdownSelection(selectedRaw, rawPlain) {
  const url = normalizeSmartPasteUrl(rawPlain);
  if (!url) return null;
  const raw = String(selectedRaw ?? '');
  if (!raw.trim() || /[\r\n]/.test(raw)) return null;
  const existingLink = /^\[([^\]\r\n]+)\]\(([^)\r\n]+)\)$/.exec(raw);
  if (existingLink) {
    return {
      markdown: `[${existingLink[1]}](${url})`,
      updatedExisting: true,
      url,
    };
  }
  if (raw.includes('[') || raw.includes(']')) return null;
  if (/^(?:https?:\/\/|mailto:|www\.)/i.test(raw.trim())) return null;
  return {
    markdown: `[${raw}](${url})`,
    updatedExisting: false,
    url,
  };
}

export function canSmartWrapSelectedTextWithUrl(selectedText, rawPlain) {
  const res = applySmartUrlToMarkdownSelection(selectedText, rawPlain);
  return res && !res.updatedExisting ? res.url : null;
}

export function unwrapBlockquoteNodeContent(node) {
  if (!node || node.type?.name !== 'blockquote') return null;
  const tempState = EditorState.create({ doc: schema.node('doc', null, [node]) });
  const callout = inspectCalloutNode(tempState.doc.firstChild, 0);
  if (!callout) {
    const blocks = [];
    for (let i = 0; i < node.childCount; i++) blocks.push(node.child(i));
    return blocks;
  }
  const tr = tempState.tr;
  const firstChild = node.firstChild;
  if (callout.hasSeparateBody && !callout.customTitle) {
    if (node.childCount > 1 && firstChild && callout.markerTo >= 1 + firstChild.nodeSize) {
      tr.delete(1, 1 + firstChild.nodeSize);
    } else {
      tr.delete(callout.markerFrom, callout.markerTo);
    }
  } else {
    const stripEnd = Math.min(tempState.doc.content.size, callout.tagTo + (tempState.doc.textBetween(callout.tagTo, callout.tagTo + 1) === ' ' ? 1 : 0));
    tr.delete(callout.markerFrom, stripEnd);
  }
  const strippedQuote = tr.doc.firstChild;
  if (!strippedQuote || strippedQuote.type.name !== 'blockquote') return null;
  const blocks = [];
  for (let i = 0; i < strippedQuote.childCount; i++) blocks.push(strippedQuote.child(i));
  return blocks.length ? blocks : [schema.nodes.paragraph.create()];
}

export function imageInsertion(source, from, to, attributes) {
  const safeFrom = Math.max(0, Math.min(source.length, from));
  const safeTo = Math.max(safeFrom, Math.min(source.length, to));
  const parsed = parseDocument(source);
  const imageMd = serializer.serialize(schema.node('doc', null, [
    schema.nodes.paragraph.create(null, schema.nodes.image.create({ src: attributes.src, alt: attributes.alt || '', title: attributes.title || null })),
  ]));

  // Gap-offset fast path: when collapsed cursor sits in inter-block blank lines (or before the first / after the last block),
  // prosePosition would otherwise fall through to the end of the entire document instead of inserting right at `safeFrom`.
  if (safeFrom === safeTo) {
    const insideRange = parsed.ranges.some(range => safeFrom >= range.from && safeFrom <= range.to);
    if (!insideRange) {
      let prevRange = null;
      let nextRange = null;
      for (const range of parsed.ranges) {
        if (range.to < safeFrom) prevRange = range;
        else if (range.from > safeFrom && !nextRange) nextRange = range;
      }
      if (!prevRange && !nextRange) {
        const change = minimalChange(source, imageMd);
        return { change, cursor: imageMd.length };
      }
      const before = source.slice(0, safeFrom);
      const after = source.slice(safeFrom);
      const lead = before.length === 0
        ? ''
        : before.endsWith('\n\n')
          ? ''
          : before.endsWith('\n')
            ? '\n'
            : '\n\n';
      const trail = after.length === 0
        ? (source.endsWith('\n') ? '\n' : '')
        : after.startsWith('\n\n')
          ? ''
          : after.startsWith('\n')
            ? '\n'
            : '\n\n';
      const insertText = lead + imageMd + trail;
      const change = { from: safeFrom, to: safeFrom, insert: insertText };
      const cursor = safeFrom + lead.length + imageMd.length;
      return { change, cursor };
    }
  }

  const anchor = TextSelection.near(parsed.doc.resolve(prosePosition(parsed, safeFrom))).from;
  const head = TextSelection.near(parsed.doc.resolve(prosePosition(parsed, safeTo))).from;
  const state = EditorState.create({ doc: parsed.doc, selection: TextSelection.create(parsed.doc, anchor, head) });
  const image = schema.nodes.image.create({ src: attributes.src, alt: attributes.alt || '', title: attributes.title || null });
  const paragraph = schema.nodes.paragraph.create(null, image);
  const precedingImage = safeFrom === safeTo && parsed.ranges.find(range => range.to === safeFrom && range.node.type.name === 'paragraph' && range.node.firstChild?.type.name === 'image');
  const transaction = precedingImage ? state.tr.insert(precedingImage.end, paragraph) : state.tr.replaceSelectionWith(paragraph, false);
  const change = richChange(source, parsed.doc, transaction.doc, parsed.ranges);
  const updated = parseDocument(change ? replaceText(source, change) : source);
  let imageIndex = 0;
  let insertedIndex = -1;
  transaction.doc.descendants(node => {
    if (node.type.name !== 'image') return;
    if (node === image) insertedIndex = imageIndex;
    imageIndex++;
  });
  imageIndex = 0;
  let cursor = updated.source.length;
  for (const range of updated.ranges) range.node.descendants(node => {
    if (node.type.name !== 'image') return;
    if (imageIndex === insertedIndex) cursor = range.to;
    imageIndex++;
  });
  return { change, cursor };
}

export const CALLOUT_TYPES = {
  note: { type: 'note', label: '备注', badge: 'NOTE' },
  tip: { type: 'tip', label: '提示', badge: 'TIP' },
  important: { type: 'important', label: '重要', badge: 'IMPORTANT' },
  warning: { type: 'warning', label: '注意', badge: 'WARNING' },
  caution: { type: 'caution', label: '警告', badge: 'CAUTION' },
};

function inspectCalloutNodeBase(node) {
  if (!node || node.type.name !== 'blockquote') return null;
  if (calloutBaseCache.has(node)) {
    return calloutBaseCache.get(node);
  }
  const firstChild = node.firstChild;
  if (!firstChild || firstChild.type.name !== 'paragraph' || firstChild.childCount === 0) {
    calloutBaseCache.set(node, null);
    return null;
  }
  const firstInline = firstChild.firstChild;
  if (!firstInline || !firstInline.isText) {
    calloutBaseCache.set(node, null);
    return null;
  }
  let lineText = '';
  let lineEndOffset = 0;
  let hasHardBreak = false;
  let breakNodeSize = 0;
  for (let i = 0; i < firstChild.childCount; i++) {
    const child = firstChild.child(i);
    if (child.type.name === 'hard_break') {
      hasHardBreak = true;
      breakNodeSize = child.nodeSize;
      break;
    }
    lineText += child.textContent;
    lineEndOffset += child.nodeSize;
  }
  const match = /^(\s*)\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]([+-])?(?:[ \t]+([^\r\n]*))?$/i.exec(lineText);
  if (!match) {
    calloutBaseCache.set(node, null);
    return null;
  }
  const leadLen = (match[1] || '').length;
  const rawType = match[2].toLowerCase();
  const foldSign = match[3] || '';
  const meta = CALLOUT_TYPES[rawType];
  if (!meta) {
    calloutBaseCache.set(node, null);
    return null;
  }
  const trailingText = (match[4] || '').trim();
  const hasSeparateBody = hasHardBreak || node.childCount > 1;
  const textStart = 2;
  const tagLength = 3 + match[2].length + foldSign.length; // "[!" + TYPE + "]" + optional +/-
  const tagFrom = textStart + leadLen;
  const tagTo = tagFrom + tagLength;
  const typeWordFrom = tagFrom + 2;
  const typeWordTo = typeWordFrom + match[2].length;
  const foldSignFrom = typeWordTo + 1; // right after ']'
  const foldSignTo = foldSignFrom + foldSign.length;
  const lineEndPos = textStart + lineEndOffset;
  let base;
  if (hasSeparateBody) {
    base = {
      type: meta.type,
      label: meta.label,
      badge: meta.badge,
      title: trailingText || meta.label,
      customTitle: Boolean(trailingText),
      foldSign,
      collapsible: Boolean(foldSign),
      defaultCollapsed: foldSign === '-',
      hasSeparateBody: true,
      nodePos: 0,
      headerPos: textStart,
      tagFrom,
      tagTo,
      typeWordFrom,
      typeWordTo,
      foldSignFrom,
      foldSignTo,
      titleFrom: tagTo,
      titleTo: lineEndPos,
      lineEndPos,
      markerFrom: textStart,
      markerTo: textStart + lineEndOffset + breakNodeSize,
    };
  } else {
    const prefixMatch = /^\s*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][+-]?[ \t]*/i.exec(firstInline.text);
    const prefixLen = prefixMatch ? prefixMatch[0].length : match[0].length;
    base = {
      type: meta.type,
      label: meta.label,
      badge: meta.badge,
      title: meta.label,
      customTitle: false,
      foldSign,
      collapsible: Boolean(foldSign),
      defaultCollapsed: foldSign === '-',
      hasSeparateBody: false,
      nodePos: 0,
      headerPos: textStart,
      tagFrom,
      tagTo,
      typeWordFrom,
      typeWordTo,
      foldSignFrom,
      foldSignTo,
      titleFrom: tagTo,
      titleTo: tagTo,
      lineEndPos,
      markerFrom: textStart,
      markerTo: textStart + prefixLen,
    };
  }
  calloutBaseCache.set(node, base);
  return base;
}

export function offsetCalloutDescriptor(base, position = 0) {
  if (!base) return null;
  if (position === 0) return { ...base };
  return {
    ...base,
    nodePos: position,
    headerPos: base.headerPos + position,
    tagFrom: base.tagFrom + position,
    tagTo: base.tagTo + position,
    typeWordFrom: base.typeWordFrom + position,
    typeWordTo: base.typeWordTo + position,
    foldSignFrom: base.foldSignFrom + position,
    foldSignTo: base.foldSignTo + position,
    titleFrom: base.titleFrom + position,
    titleTo: base.titleTo + position,
    lineEndPos: base.lineEndPos + position,
    markerFrom: base.markerFrom + position,
    markerTo: base.markerTo + position,
  };
}

export function nextCalloutFoldModifier(currentSign = '') {
  if (currentSign === '+') return '-';
  if (currentSign === '-') return '';
  return '+';
}

export function formatCalloutHeaderSyntax(typeWord, foldSign = '', customTitle = '') {
  const badge = String(typeWord || 'NOTE').trim().toUpperCase() || 'NOTE';
  const sign = foldSign === '+' || foldSign === '-' ? foldSign : '';
  const cleanTitle = String(customTitle || '').replace(/[\r\n]+/g, ' ').trim();
  return cleanTitle ? `[!${badge}]${sign} ${cleanTitle}` : `[!${badge}]${sign}`;
}

export function inspectCalloutNode(node, position = 0) {
  const base = inspectCalloutNodeBase(node);
  return offsetCalloutDescriptor(base, position);
}

export function inspectBlockquoteSubtree(quoteNode) {
  if (!quoteNode || quoteNode.type.name !== 'blockquote') {
    return { callouts: [], tables: [], lists: [], codeBlocks: [] };
  }
  const cached = blockquoteSubtreeCache.get(quoteNode);
  if (cached) {
    calloutPerfStats.quoteCacheHits++;
    return cached;
  }
  calloutPerfStats.quoteScanCount++;
  const callouts = [];
  const tables = [];
  const lists = [];
  const codeBlocks = [];

  const rootBase = inspectCalloutNodeBase(quoteNode);
  if (rootBase) {
    callouts.push({ relPos: 0, nodeSize: quoteNode.nodeSize, base: rootBase });
  }

  quoteNode.descendants((node, relOffset) => {
    const relPos = relOffset + 1;
    if (node.type.name === 'blockquote') {
      const nestedBase = inspectCalloutNodeBase(node);
      if (nestedBase) {
        callouts.push({ relPos, nodeSize: node.nodeSize, base: nestedBase });
      }
      return true;
    }
    if (node.type.name === 'table') {
      tables.push({ relPos, node });
      return false;
    }
    if (node.type.name === 'bullet_list' || node.type.name === 'ordered_list') {
      lists.push({ relPos, node });
      return false;
    }
    if (node.type.name === 'code_block') {
      codeBlocks.push({ relPos, node });
      return false;
    }
    return true;
  });

  const entry = { callouts, tables, lists, codeBlocks };
  blockquoteSubtreeCache.set(quoteNode, entry);
  return entry;
}

export function inspectTaskItemNode(node, position = 0) {
  if (!node || node.type.name !== 'list_item') return null;
  const firstChild = node.firstChild;
  if (!firstChild || firstChild.type.name !== 'paragraph' || firstChild.childCount === 0) return null;
  const firstInline = firstChild.firstChild;
  if (!firstInline || !firstInline.isText) return null;
  const match = /^(\[([ xX])\])([ \t]+|$)/.exec(firstInline.text);
  if (!match) return null;
  const checked = match[2].toLowerCase() === 'x';
  const textStart = position + 2;
  return {
    checked,
    bracketFrom: textStart,
    charPos: textStart + 1,
    bracketTo: textStart + 3,
    markerTo: textStart + match[0].length,
  };
}

export function inspectTaskListNode(node, _position = 0) {
  if (!node || (node.type.name !== 'bullet_list' && node.type.name !== 'ordered_list')) return null;
  if (taskListSummaryCache.has(node)) {
    return taskListSummaryCache.get(node);
  }
  let total = 0;
  let completed = 0;
  const itemStates = [];
  let childOffset = 1;
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    const task = inspectTaskItemNode(child, childOffset);
    if (task) {
      total++;
      if (task.checked) completed++;
      itemStates.push({ index: i, checked: task.checked, isTask: true });
    } else {
      itemStates.push({ index: i, checked: false, isTask: false });
    }
    childOffset += child.nodeSize;
  }
  if (total === 0) {
    taskListSummaryCache.set(node, null);
    return null;
  }
  let alreadySorted = true;
  let seenChecked = false;
  for (const st of itemStates) {
    if (!st.isTask) continue;
    if (st.checked) seenChecked = true;
    else if (seenChecked) {
      alreadySorted = false;
      break;
    }
  }
  const summary = {
    total,
    completed,
    pending: total - completed,
    percent: Math.round((completed / total) * 100),
    canSort: completed > 0 && completed < total && !alreadySorted,
    canPrune: completed > 0,
    itemStates,
  };
  taskListSummaryCache.set(node, summary);
  return summary;
}

export function inspectTaskListSubtree(listNode) {
  if (!listNode || (listNode.type.name !== 'bullet_list' && listNode.type.name !== 'ordered_list')) {
    return { lists: [], items: [], codeBlocks: [] };
  }
  const cached = taskListSubtreeCache.get(listNode);
  if (cached) {
    taskListPerfStats.listCacheHits++;
    return cached;
  }
  taskListPerfStats.listScanCount++;
  const lists = [];
  const items = [];
  const codeBlocks = [];

  const rootSummary = inspectTaskListNode(listNode, 0);
  if (rootSummary && rootSummary.total >= 2) {
    lists.push({ relPos: 0, nodeSize: listNode.nodeSize, summary: rootSummary });
  }

  listNode.descendants((node, relOffset) => {
    const relPos = relOffset + 1;
    if (node.type.name === 'bullet_list' || node.type.name === 'ordered_list') {
      const subSummary = inspectTaskListNode(node, 0);
      if (subSummary && subSummary.total >= 2) {
        lists.push({ relPos, nodeSize: node.nodeSize, summary: subSummary });
      }
      return true;
    }
    if (node.type.name === 'list_item') {
      const task = inspectTaskItemNode(node, relPos);
      if (task) {
        items.push({
          relPos,
          nodeSize: node.nodeSize,
          checked: task.checked,
          relBracketFrom: task.bracketFrom,
          relCharPos: task.charPos,
          relMarkerTo: task.markerTo,
        });
      }
      return true;
    }
    if (node.type.name === 'code_block') {
      codeBlocks.push({ relPos, node });
      return false;
    }
    return true;
  });

  const entry = { lists, items, codeBlocks };
  taskListSubtreeCache.set(listNode, entry);
  return entry;
}

export function parseImageLayout(title) {
  const raw = String(title ?? '');
  const match = /(?:^|\s+)#w=(25|50|75|80|100)(?:&align=(left|center|right))?\s*$/i.exec(raw)
    || /(?:^|\s+)#align=(left|center|right)(?:&w=(25|50|75|80|100))?\s*$/i.exec(raw);
  if (!match) {
    return { width: 80, align: 'center', cleanTitle: raw.trim(), customized: false };
  }
  const isWidthFirst = /^#w=/i.test(match[0].trim());
  const width = Number(isWidthFirst ? match[1] : (match[2] || 80));
  const align = String((isWidthFirst ? match[2] : match[1]) || 'center').toLowerCase();
  const cleanTitle = raw.slice(0, match.index).trim();
  return {
    width: [25, 50, 75, 80, 100].includes(width) ? width : 80,
    align: ['left', 'center', 'right'].includes(align) ? align : 'center',
    cleanTitle,
    customized: true,
  };
}

export function formatImageLayout(title, patch = {}) {
  const current = parseImageLayout(title);
  const width = patch.width !== undefined ? Number(patch.width) : current.width;
  const align = patch.align !== undefined ? String(patch.align).toLowerCase() : current.align;
  const normalizedWidth = [25, 50, 75, 80, 100].includes(width) ? width : 80;
  const normalizedAlign = ['left', 'center', 'right'].includes(align) ? align : 'center';
  if (normalizedWidth === 80 && normalizedAlign === 'center') {
    return current.cleanTitle || null;
  }
  const suffix = `#w=${normalizedWidth}&align=${normalizedAlign}`;
  return current.cleanTitle ? `${current.cleanTitle} ${suffix}` : suffix;
}

function inspectBlockInlineSemanticSpans(block) {
  const cached = block && typeof block === 'object' ? blockInlineSpansCache.get(block) : null;
  if (cached) {
    inlineSpansPerfStats.blockCacheHits++;
    return cached;
  }
  inlineSpansPerfStats.blockScanCount++;

  const relDefs = [];
  const relRefs = [];
  const relMarks = [];

  if (block.type.name === 'code_block' || block.type.name === 'mermaid' || block.type.name === 'math_block' || block.type.name === 'front_matter') {
    const empty = { relDefs, relRefs, relMarks };
    blockInlineSpansCache.set(block, empty);
    return empty;
  }

  const scanNode = (node, relPos, parent) => {
    if (node.type.name === 'paragraph' && node.childCount > 0) {
      const firstInline = node.firstChild;
      if (firstInline?.isText && !firstInline.marks.some(m => m.type.name === 'code')) {
        const defMatch = /^\[\^([^\]\n]+)\]:([ \t]*)/.exec(firstInline.text);
        if (defMatch) {
          const id = defMatch[1].trim();
          const markerRelFrom = relPos + 1;
          const markerRelTo = markerRelFrom + defMatch[0].length;
          const contentText = node.textContent.slice(defMatch[0].length).trim();
          relDefs.push({
            id,
            contentText,
            blockRelPos: relPos,
            blockRelEnd: relPos + node.nodeSize,
            markerRelFrom,
            markerRelTo,
          });
        }
      }
      return true;
    }
    if (node.type.name === 'code_block' || node.type.name === 'mermaid' || node.type.name === 'math_block' || node.type.name === 'front_matter') {
      return false;
    }
    if (!node.isText) return true;
    if (parent?.type.name === 'code_block' || node.marks.some(m => m.type.name === 'code')) return false;

    const text = node.text;
    const refRanges = [];
    const refRegex = /\[\^([^\]\n]+)\](?!:)/g;
    let match;
    while ((match = refRegex.exec(text)) !== null) {
      const from = relPos + match.index;
      const to = from + match[0].length;
      const id = match[1].trim();
      refRanges.push([from, to]);
      relRefs.push({ id, relFrom: from, relTo: to });
    }

    const overlapsRef = (start, end) => refRanges.some(([rFrom, rTo]) => start < rTo && end > rFrom);

    const markRegex = /==([^=\n]+)==/g;
    while ((match = markRegex.exec(text)) !== null) {
      const openFrom = relPos + match.index;
      const closeTo = openFrom + match[0].length;
      if (overlapsRef(openFrom, closeTo)) continue;
      relMarks.push({
        kind: 'mark',
        relOpenFrom: openFrom,
        relOpenTo: openFrom + 2,
        relContentFrom: openFrom + 2,
        relContentTo: closeTo - 2,
        relCloseFrom: closeTo - 2,
        relCloseTo: closeTo,
        text: match[1],
      });
    }

    const supRegex = /(?<!\[\^)\^([^\^\s~][^\^\n]*?)\^/g;
    while ((match = supRegex.exec(text)) !== null) {
      const openFrom = relPos + match.index;
      const closeTo = openFrom + match[0].length;
      if (overlapsRef(openFrom, closeTo)) continue;
      relMarks.push({
        kind: 'sup',
        relOpenFrom: openFrom,
        relOpenTo: openFrom + 1,
        relContentFrom: openFrom + 1,
        relContentTo: closeTo - 1,
        relCloseFrom: closeTo - 1,
        relCloseTo: closeTo,
        text: match[1],
      });
    }

    const subRegex = /(?<!~)~([^~\s][^~\n]*?)~(?!~)/g;
    while ((match = subRegex.exec(text)) !== null) {
      const openFrom = relPos + match.index;
      const closeTo = openFrom + match[0].length;
      if (overlapsRef(openFrom, closeTo)) continue;
      relMarks.push({
        kind: 'sub',
        relOpenFrom: openFrom,
        relOpenTo: openFrom + 1,
        relContentFrom: openFrom + 1,
        relContentTo: closeTo - 1,
        relCloseFrom: closeTo - 1,
        relCloseTo: closeTo,
        text: match[1],
      });
    }

    const dueRegex = /📅[ \t]*(\d{4}-\d{2}-\d{2})\b/g;
    while ((match = dueRegex.exec(text)) !== null) {
      const from = relPos + match.index;
      const to = from + match[0].length;
      if (overlapsRef(from, to)) continue;
      relMarks.push({
        kind: 'due-date',
        relOpenFrom: from,
        relOpenTo: from,
        relContentFrom: from,
        relContentTo: to,
        relCloseFrom: to,
        relCloseTo: to,
        text: match[1],
      });
    }
    return true;
  };

  if (scanNode(block, 0, null) !== false) {
    block.descendants((node, innerOffset, parent) => scanNode(node, innerOffset + 1, parent));
  }

  const entry = { relDefs, relRefs, relMarks };
  blockInlineSpansCache.set(block, entry);
  return entry;
}

export function inspectInlineSemanticSpans(doc) {
  if (!doc || typeof doc !== 'object') return { definitions: new Map(), references: [], marks: [] };
  const cached = inlineSemanticSpansCache.get(doc);
  if (cached) return cached;
  const definitions = new Map();
  const references = [];
  const marks = [];

  doc.forEach((block, blockOffset) => {
    const blockEntry = inspectBlockInlineSemanticSpans(block);
    for (const d of blockEntry.relDefs) {
      definitions.set(d.id, {
        id: d.id,
        contentText: d.contentText,
        blockPos: blockOffset + d.blockRelPos,
        blockEnd: blockOffset + d.blockRelEnd,
        markerFrom: blockOffset + d.markerRelFrom,
        markerTo: blockOffset + d.markerRelTo,
      });
    }
    for (const r of blockEntry.relRefs) {
      references.push({
        id: r.id,
        from: blockOffset + r.relFrom,
        to: blockOffset + r.relTo,
      });
    }
    for (const m of blockEntry.relMarks) {
      marks.push({
        kind: m.kind,
        openFrom: blockOffset + m.relOpenFrom,
        openTo: blockOffset + m.relOpenTo,
        contentFrom: blockOffset + m.relContentFrom,
        contentTo: blockOffset + m.relContentTo,
        closeFrom: blockOffset + m.relCloseFrom,
        closeTo: blockOffset + m.relCloseTo,
        text: m.text,
      });
    }
  });

  const result = { definitions, references, marks };
  inlineSemanticSpansCache.set(doc, result);
  return result;
}

export function formatHighlightsAsMarkdown({ source = '', highlights = [], title = '', headings = null, colorLabels = {} } = {}) {
  const valid = (Array.isArray(highlights) ? highlights : [])
    .filter(item => item && Number.isInteger(item.from) && Number.isInteger(item.to) && item.to > item.from)
    .slice()
    .sort((a, b) => a.from - b.from);
  if (!valid.length) return '';
  const src = String(source || '');
  const resolvedHeadings = Array.isArray(headings) ? headings : outlineOf(parseDocument(src));
  const docTitle = String(title || '').replace(/\.(md|markdown|txt)$/i, '').trim() || '文档';
  const groups = [];
  let currentGroup = null;
  for (const mark of valid) {
    const rawSnippet = src.slice(mark.from, mark.to).replace(/\r\n/g, '\n').trim();
    if (!rawSnippet) continue;
    let activeHeading = null;
    for (const h of resolvedHeadings) {
      if (h.from <= mark.from) activeHeading = h;
      else break;
    }
    const sectionKey = activeHeading ? `${activeHeading.from}:${activeHeading.text}` : '__intro__';
    const sectionTitle = activeHeading ? activeHeading.text.trim() : '引言摘录';
    if (!currentGroup || currentGroup.key !== sectionKey) {
      currentGroup = { key: sectionKey, title: sectionTitle, items: [] };
      groups.push(currentGroup);
    }
    const quoted = rawSnippet.split('\n').map(line => `> ${line.trim()}`).join('\n');
    const colorName = colorLabels[mark.color] || '';
    const noteText = typeof mark.note === 'string' ? mark.note.trim() : '';
    let entry = colorName ? `${quoted} *（${colorName}）*` : quoted;
    if (noteText) {
      entry += `\n> **批注**：${noteText.replace(/\r?\n/g, ' ')}`;
    }
    currentGroup.items.push(entry);
  }
  if (!groups.length) return '';
  const lines = [`# ${docTitle} · 阅读高亮摘录`, ''];
  for (const group of groups) {
    lines.push(`## ${group.title}`, '');
    for (const item of group.items) {
      lines.push(item, '');
    }
  }
  return lines.join('\n').trimEnd() + '\n';
}

export function extractSourceHighlightSubranges(parsed, from, to) {
  const safeFrom = Math.max(0, Number(from) || 0);
  const safeTo = Math.max(safeFrom, Number(to) || 0);
  if (safeTo <= safeFrom) return [];
  const src = String(parsed?.source || '');
  if (!src || !Array.isArray(parsed?.runs) || !parsed.runs.length) {
    return [{ from: safeFrom, to: safeTo }];
  }
  const rawSlice = src.slice(safeFrom, safeTo);
  // Single-line plain selection without structural block prefixes stays a single range
  if (!/[\r\n]/.test(rawSlice) && !/\|/.test(rawSlice)) {
    return [{ from: safeFrom, to: safeTo }];
  }
  const overlappingRuns = [];
  for (const run of parsed.runs) {
    if (run.to <= safeFrom) continue;
    if (run.from >= safeTo) break;
    const subFrom = Math.max(safeFrom, run.from);
    const subTo = Math.min(safeTo, run.to);
    if (subFrom < subTo) {
      overlappingRuns.push({
        from: subFrom,
        to: subTo,
        proseFrom: run.position + (subFrom - run.from),
        proseTo: run.position + (subTo - run.from),
      });
    }
  }
  if (!overlappingRuns.length) return [{ from: safeFrom, to: safeTo }];
  // Group contiguous runs that belong to the same inline textblock in ProseMirror
  // (where prose positions are contiguous and source gap has only inline syntax like **, *, `, ~~)
  const merged = [];
  for (const seg of overlappingRuns) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const gapText = src.slice(prev.to, seg.from);
      const isInlineGap = !/[\r\n|]/.test(gapText) && /^(?:[ \t*_~`\\]|<\/?[a-zA-Z][a-zA-Z0-9-]*\b(?:[^<>"']|"[^"]*"|'[^']*')*>)*$/.test(gapText);
      if (isInlineGap && seg.proseFrom === prev.proseTo) {
        prev.to = seg.to;
        prev.proseTo = seg.proseTo;
        continue;
      }
    }
    merged.push({ from: seg.from, to: seg.to, proseFrom: seg.proseFrom, proseTo: seg.proseTo });
  }
  // If all segments merged into 1 and match the original span closely, return it
  return merged.map(({ from: f, to: t }) => ({ from: f, to: t })).filter(r => r.to > r.from);
}

export function normalizeCodeBlockIndentation(rawText, tabSize = 2) {
  const src = String(rawText ?? '').replace(/\r\n/g, '\n');
  const lines = src.split('\n');
  const tabSpaces = ' '.repeat(Math.max(1, Math.min(8, Number(tabSize) || 2)));
  const expanded = lines.map(line => {
    if (!line.trim()) return '';
    return line.replace(/^[ \t]+/, lead => lead.replace(/\t/g, tabSpaces)).replace(/[ \t]+$/, '');
  });
  let minIndent = Infinity;
  for (const line of expanded) {
    if (!line) continue;
    const m = /^ +/.exec(line);
    const indent = m ? m[0].length : 0;
    if (indent < minIndent) minIndent = indent;
  }
  const strip = Number.isFinite(minIndent) && minIndent > 0 ? minIndent : 0;
  const normalized = expanded.map(line => (line && strip > 0 ? line.slice(strip) : line)).join('\n');
  return normalized;
}

export function canFormatStructuredCodeLanguage(language = '') {
  const norm = String(language || '').trim().toLowerCase();
  return norm === 'json' || norm === 'jsonc' || norm === 'yaml' || norm === 'yml';
}

export function formatStructuredCodeSnippet(rawText, language = '') {
  const norm = String(language || '').trim().toLowerCase();
  const src = String(rawText ?? '');
  if (!src.trim()) return null;
  if (norm === 'json' || norm === 'jsonc') {
    try {
      const parsed = JSON.parse(src);
      return JSON.stringify(parsed, null, 2);
    } catch {
      return null;
    }
  }
  if (norm === 'yaml' || norm === 'yml') {
    try {
      const doc = parseYamlDocument(src);
      if (doc.errors && doc.errors.length > 0) return null;
      return String(doc.toString({ indent: 2, lineWidth: 0 })).replace(/\r\n/g, '\n').replace(/\n+$/, '');
    } catch {
      return null;
    }
  }
  return null;
}

export function shiftMarkdownSectionHeadings(source, cursorOffset, delta) {
  const src = String(source ?? '');
  if (!src || (delta !== -1 && delta !== 1)) return null;
  const safeOffset = Math.max(0, Math.min(src.length, Number(cursorOffset) || 0));

  // Scan ATX headings outside fenced code blocks
  const headings = [];
  let inFence = null;
  let pos = 0;
  while (pos <= src.length) {
    const nl = src.indexOf('\n', pos);
    const lineEnd = nl < 0 ? src.length : nl;
    const rawLine = src.slice(pos, lineEnd);
    const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const fenceMatch = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(cleanLine);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = { char: marker[0], len: marker.length };
      } else if (marker[0] === inFence.char && marker.length >= inFence.len && /^[ \t]*$/.test(cleanLine.slice(fenceMatch[0].length))) {
        inFence = null;
      }
    } else if (!inFence) {
      const hm = /^([ \t]{0,3})(#{1,6})([ \t]+.*)$/.exec(cleanLine);
      if (hm) {
        headings.push({
          lineStart: pos,
          hashFrom: pos + hm[1].length,
          hashTo: pos + hm[1].length + hm[2].length,
          level: hm[2].length,
        });
      }
    }
    if (nl < 0) break;
    pos = nl + 1;
  }

  if (!headings.length) return null;
  let rootIdx = -1;
  for (let i = 0; i < headings.length; i++) {
    if (headings[i].lineStart <= safeOffset) rootIdx = i;
    else break;
  }
  if (rootIdx < 0) return null;

  const rootLevel = headings[rootIdx].level;
  const sectionHeadings = [headings[rootIdx]];
  for (let j = rootIdx + 1; j < headings.length; j++) {
    if (headings[j].level > rootLevel) sectionHeadings.push(headings[j]);
    else break;
  }

  for (const h of sectionHeadings) {
    const nextLvl = h.level + delta;
    if (nextLvl < 1 || nextLvl > 6) return null;
  }

  let out = '';
  let last = 0;
  for (const h of sectionHeadings) {
    out += src.slice(last, h.hashFrom);
    out += '#'.repeat(h.level + delta);
    last = h.hashTo;
  }
  out += src.slice(last);
  return {
    source: out,
    shiftedCount: sectionHeadings.length,
    rootNextLevel: rootLevel + delta,
  };
}

export function moveMarkdownTaskLine(source, cursorOffset, direction) {
  const src = String(source || '');
  if (!src || (direction !== -1 && direction !== 1)) return null;
  const safeOffset = Math.max(0, Math.min(src.length, Number.isInteger(cursorOffset) ? cursorOffset : 0));

  const lines = [];
  let pos = 0;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  while (pos <= src.length) {
    const nl = src.indexOf('\n', pos);
    const lineEnd = nl < 0 ? src.length : nl;
    const rawLine = src.slice(pos, lineEnd);
    const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const fm = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(cleanLine);
    let lineInFence = inFence;
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
        lineInFence = true;
      } else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen) {
        inFence = false;
        lineInFence = true;
      }
    }
    lines.push({
      start: pos,
      end: lineEnd,
      fullEnd: nl < 0 ? src.length : nl + 1,
      hasNewline: nl >= 0,
      text: rawLine,
      clean: cleanLine,
      inFence: lineInFence,
    });
    if (nl < 0) break;
    pos = nl + 1;
  }

  let curLineIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (safeOffset >= lines[i].start && safeOffset <= lines[i].end) {
      curLineIdx = i;
      break;
    }
  }
  if (lines[curLineIdx].inFence) return null;

  const RE_LIST_MARKER = /^([ \t]*)(?:[-*+]|\d+\.)[ \t]+/;
  const RE_TASK_MARKER = /^([ \t]*)(?:[-*+]|\d+\.)[ \t]+\[[ xX]\][ \t]*/;

  // Walk upward from curLineIdx if cursor sits on an indented continuation of a task item
  let itemStartIdx = curLineIdx;
  while (itemStartIdx >= 0 && !lines[itemStartIdx].inFence) {
    const clean = lines[itemStartIdx].clean;
    if (!clean.trim()) return null;
    if (RE_TASK_MARKER.test(clean)) break;
    if (RE_LIST_MARKER.test(clean)) return null;
    if (itemStartIdx === 0) return null;
    itemStartIdx--;
  }
  const taskMatch = RE_TASK_MARKER.exec(lines[itemStartIdx]?.clean || '');
  if (!taskMatch) return null;

  const baseIndent = taskMatch[1].replace(/\t/g, '  ').length;

  function itemSpanEnd(startIdx) {
    let endIdx = startIdx;
    while (endIdx + 1 < lines.length) {
      const next = lines[endIdx + 1];
      if (next.inFence || !next.clean.trim()) break;
      const lm = RE_LIST_MARKER.exec(next.clean);
      if (lm) {
        const ind = lm[1].replace(/\t/g, '  ').length;
        if (ind <= baseIndent) break;
      } else {
        const rawIndent = /^([ \t]*)/.exec(next.clean)[1].replace(/\t/g, '  ').length;
        if (rawIndent <= baseIndent) break;
      }
      endIdx++;
    }
    return endIdx;
  }

  const curEndIdx = itemSpanEnd(itemStartIdx);

  let siblingStart = -1;
  let siblingEnd = -1;
  if (direction === -1) {
    let probe = itemStartIdx - 1;
    if (probe < 0 || lines[probe].inFence || !lines[probe].clean.trim()) return null;
    while (probe >= 0) {
      const lm = RE_LIST_MARKER.exec(lines[probe].clean);
      if (lm && lm[1].replace(/\t/g, '  ').length === baseIndent) {
        siblingStart = probe;
        siblingEnd = itemStartIdx - 1;
        break;
      }
      if (lm && lm[1].replace(/\t/g, '  ').length < baseIndent) return null;
      if (!lines[probe].clean.trim() || lines[probe].inFence) return null;
      probe--;
    }
  } else {
    const probe = curEndIdx + 1;
    if (probe >= lines.length || lines[probe].inFence || !lines[probe].clean.trim()) return null;
    const lm = RE_LIST_MARKER.exec(lines[probe].clean);
    if (!lm || lm[1].replace(/\t/g, '  ').length !== baseIndent) return null;
    siblingStart = probe;
    siblingEnd = itemSpanEnd(probe);
  }

  if (siblingStart < 0) return null;

  const lineBreak = src.includes('\r\n') ? '\r\n' : '\n';
  const curTexts = lines.slice(itemStartIdx, curEndIdx + 1).map(l => l.clean);
  const sibTexts = lines.slice(siblingStart, siblingEnd + 1).map(l => l.clean);

  const rangeFirstIdx = Math.min(itemStartIdx, siblingStart);
  const rangeLastIdx = Math.max(curEndIdx, siblingEnd);
  const replaceFrom = lines[rangeFirstIdx].start;
  const replaceTo = lines[rangeLastIdx].end;

  const orderedLines = direction === -1 ? [...curTexts, ...sibTexts] : [...sibTexts, ...curTexts];
  const replacement = orderedLines.join(lineBreak);
  const nextSource = src.slice(0, replaceFrom) + replacement + src.slice(replaceTo);

  const offsetWithinItem = safeOffset - lines[itemStartIdx].start;
  const newItemStartOffset = direction === -1
    ? replaceFrom
    : replaceFrom + sibTexts.join(lineBreak).length + lineBreak.length;
  const nextCursor = Math.max(0, Math.min(nextSource.length, newItemStartOffset + offsetWithinItem));

  return {
    source: nextSource,
    change: { from: replaceFrom, to: replaceTo, insert: replacement },
    cursor: nextCursor,
  };
}

export function formatLocalIsoDate(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toggleMarkdownTaskDueDate(source, cursorOffset, dateStr = formatLocalIsoDate()) {
  const src = String(source || '');
  if (!src) return null;
  const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '').trim())
    ? String(dateStr).trim()
    : formatLocalIsoDate();
  const safeOffset = Math.max(0, Math.min(src.length, Number.isInteger(cursorOffset) ? cursorOffset : 0));

  const lines = [];
  let pos = 0;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  while (pos <= src.length) {
    const nl = src.indexOf('\n', pos);
    const lineEnd = nl < 0 ? src.length : nl;
    const rawLine = src.slice(pos, lineEnd);
    const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const fm = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(cleanLine);
    let lineInFence = inFence;
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
        lineInFence = true;
      } else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen) {
        inFence = false;
        lineInFence = true;
      }
    }
    lines.push({
      start: pos,
      cleanEnd: pos + cleanLine.length,
      end: lineEnd,
      clean: cleanLine,
      inFence: lineInFence,
    });
    if (nl < 0) break;
    pos = nl + 1;
  }

  let curLineIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (safeOffset >= lines[i].start && safeOffset <= lines[i].end) {
      curLineIdx = i;
      break;
    }
  }
  if (lines[curLineIdx].inFence) return null;

  const RE_LIST_MARKER = /^([ \t]*)(?:[-*+]|\d+\.)[ \t]+/;
  const RE_TASK_MARKER = /^([ \t]*)(?:[-*+]|\d+\.)[ \t]+\[[ xX]\][ \t]*/;

  let itemStartIdx = curLineIdx;
  while (itemStartIdx >= 0 && !lines[itemStartIdx].inFence) {
    const clean = lines[itemStartIdx].clean;
    if (!clean.trim()) return null;
    if (RE_TASK_MARKER.test(clean)) break;
    if (RE_LIST_MARKER.test(clean)) return null;
    if (itemStartIdx === 0) return null;
    itemStartIdx--;
  }
  if (itemStartIdx < 0 || !RE_TASK_MARKER.test(lines[itemStartIdx].clean)) return null;

  const targetLine = lines[itemStartIdx];
  const dueRe = /[ \t]*📅[ \t]*(\d{4}-\d{2}-\d{2})\b/;
  const existing = dueRe.exec(targetLine.clean);

  let nextClean;
  let actionKind;
  if (existing) {
    if (existing[1] === targetDate) {
      nextClean = targetLine.clean.slice(0, existing.index) + targetLine.clean.slice(existing.index + existing[0].length);
      nextClean = nextClean.replace(/[ \t]+$/, '');
      actionKind = 'removed';
    } else {
      const replacement = `${existing[0].startsWith(' ') || existing[0].startsWith('\t') ? ' ' : ''}📅 ${targetDate}`;
      nextClean = targetLine.clean.slice(0, existing.index) + replacement + targetLine.clean.slice(existing.index + existing[0].length);
      actionKind = 'updated';
    }
  } else {
    const trimmedRight = targetLine.clean.replace(/[ \t]+$/, '');
    const needsSpace = trimmedRight.length > 0 && !/[ \t]$/.test(trimmedRight);
    nextClean = `${trimmedRight}${needsSpace ? ' ' : ''}📅 ${targetDate}`;
    actionKind = 'added';
  }

  const replaceFrom = targetLine.start;
  const replaceTo = targetLine.cleanEnd;
  const nextSource = src.slice(0, replaceFrom) + nextClean + src.slice(replaceTo);
  const delta = nextClean.length - targetLine.clean.length;
  const nextCursor = safeOffset > replaceTo
    ? safeOffset + delta
    : Math.max(replaceFrom, Math.min(replaceFrom + nextClean.length, safeOffset));

  return {
    action: actionKind,
    date: targetDate,
    source: nextSource,
    change: { from: replaceFrom, to: replaceTo, insert: nextClean },
    cursor: nextCursor,
  };
}

export function numberTableColumnRows(tableNode, colIndex = 0, options = {}) {
  if (!tableNode || tableNode.type?.name !== 'table' || tableNode.attrs?.format === 'html') return null;
  if (tableNode.childCount < 2) return null;
  const headerRow = tableNode.child(0);
  if (colIndex < 0 || colIndex >= headerRow.childCount) return null;

  const start = Number.isInteger(options.start) ? options.start : 1;
  const step = Number.isInteger(options.step) && options.step !== 0 ? options.step : 1;
  const prefix = String(options.prefix ?? '');
  const suffix = String(options.suffix ?? '');
  const skipEmptyRows = options.skipEmptyRows !== false;
  const bodyRowCount = tableNode.childCount - 1;
  const maxVal = start + Math.max(0, bodyRowCount - 1) * Math.abs(step);
  const padWidth = options.zeroPad || options.mode === 'padded'
    ? Math.max(2, String(maxVal).length)
    : 0;

  let seqIndex = 0;
  let updatedCount = 0;
  const nextRows = [headerRow];

  for (let r = 1; r < tableNode.childCount; r++) {
    const row = tableNode.child(r);
    if (colIndex >= row.childCount) {
      nextRows.push(row);
      continue;
    }
    if (skipEmptyRows && isTableBodyRowEmpty(row)) {
      nextRows.push(row);
      continue;
    }
    const rawNum = start + seqIndex * step;
    seqIndex++;
    const numText = padWidth > 0 && rawNum >= 0
      ? String(rawNum).padStart(padWidth, '0')
      : String(rawNum);
    const formatted = `${prefix}${numText}${suffix}`;
    const cell = row.child(colIndex);
    const currentText = (cell.textContent || '').trim();
    if (currentText === formatted && cell.childCount === 1 && cell.firstChild?.childCount <= 1) {
      nextRows.push(row);
      continue;
    }
    const nextPara = schema.nodes.paragraph.create(null, formatted ? schema.text(formatted) : null);
    const nextCell = cell.type.create(cell.attrs, [nextPara]);
    const rowCells = [];
    for (let c = 0; c < row.childCount; c++) {
      rowCells.push(c === colIndex ? nextCell : row.child(c));
    }
    nextRows.push(row.type.create(row.attrs, rowCells));
    updatedCount++;
  }

  return {
    tableNode: updatedCount > 0 ? tableNode.type.create(tableNode.attrs, nextRows) : tableNode,
    changed: updatedCount > 0,
    updatedCount,
    totalNumbered: seqIndex,
    mode: padWidth > 0 ? 'padded' : 'plain',
  };
}

export function extractTaskListItemsMarkdown(listNode, mode = 'pending') {
  if (!listNode || (listNode.type?.name !== 'bullet_list' && listNode.type?.name !== 'ordered_list')) {
    return { markdown: '', count: 0, total: 0, mode };
  }
  const normalizedMode = mode === 'completed' ? 'completed' : mode === 'all' ? 'all' : 'pending';
  const lines = [];
  let total = 0;

  const collectFromList = (node, depth) => {
    const indent = '  '.repeat(depth);
    let offset = 1;
    for (let i = 0; i < node.childCount; i++) {
      const item = node.child(i);
      if (item.type?.name === 'list_item') {
        const task = inspectTaskItemNode(item, offset);
        if (task) {
          total++;
          const matchesMode =
            normalizedMode === 'all' ||
            (normalizedMode === 'completed' ? task.checked : !task.checked);
          if (matchesMode) {
            const firstBlock = item.firstChild;
            let bodyText = '';
            if (firstBlock) {
              const serializedPara = serializeMarkdownBlockCached(firstBlock).trim();
              bodyText = serializedPara.replace(/^(?:\\\[[ xX]\\\]|\[[ xX]\])\s*/, '').trim();
            }
            const marker = task.checked ? '[x]' : '[ ]';
            lines.push(`${indent}- ${marker}${bodyText ? ` ${bodyText}` : ''}`);
          }
        }
        for (let c = 0; c < item.childCount; c++) {
          const child = item.child(c);
          if (child.type?.name === 'bullet_list' || child.type?.name === 'ordered_list') {
            collectFromList(child, depth + 1);
          }
        }
      }
      offset += item.nodeSize;
    }
  };

  collectFromList(listNode, 0);
  return {
    markdown: lines.join('\n'),
    count: lines.length,
    total,
    mode: normalizedMode,
  };
}

export function renumberDocumentFootnotes(source, options = {}) {
  const src = String(source ?? '');
  if (!src) return { changed: false, source: src, change: null, count: 0, mapping: [] };
  const numericOnly = options.numericOnly !== false;

  const lines = src.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  const lineOffsetsArr = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const clean = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const fm = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(clean);
    let lineInFence = inFence;
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
        lineInFence = true;
      } else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen) {
        inFence = false;
        lineInFence = true;
      }
    }
    lineOffsetsArr.push({ start: offset, end: offset + rawLine.length, clean, inFence: lineInFence });
    offset += rawLine.length + 1;
  }

  const shouldRenumberId = id => {
    const trimmed = String(id || '').trim();
    if (!trimmed) return false;
    return numericOnly ? /^\d+$/.test(trimmed) : true;
  };

  const orderedOldIds = [];
  const seenOldIds = new Set();
  const defLineRe = /^([ \t]{0,3}\[\^)([^\]\r\n]+)(\]:[ \t]*)/;
  const refRe = /\[\^([^\]\r\n]+)\](?!:)/g;

  for (const ln of lineOffsetsArr) {
    if (ln.inFence) continue;
    if (defLineRe.test(ln.clean)) continue;
    const withoutCode = ln.clean.replace(/`+[^`]*`+/g, m => ' '.repeat(m.length));
    refRe.lastIndex = 0;
    let m;
    while ((m = refRe.exec(withoutCode)) !== null) {
      const id = ln.clean.slice(m.index + 2, m.index + 2 + m[1].length).trim();
      if (shouldRenumberId(id) && !seenOldIds.has(id)) {
        seenOldIds.add(id);
        orderedOldIds.push(id);
      }
    }
  }
  for (const ln of lineOffsetsArr) {
    if (ln.inFence) continue;
    const dm = defLineRe.exec(ln.clean);
    if (dm) {
      const id = dm[2].trim();
      if (shouldRenumberId(id) && !seenOldIds.has(id)) {
        seenOldIds.add(id);
        orderedOldIds.push(id);
      }
    }
  }

  if (orderedOldIds.length === 0) {
    return { changed: false, source: src, change: null, count: 0, mapping: [] };
  }

  const idMap = new Map();
  const mapping = [];
  for (let i = 0; i < orderedOldIds.length; i++) {
    const oldId = orderedOldIds[i];
    const newId = String(i + 1);
    idMap.set(oldId, newId);
    mapping.push({ from: oldId, to: newId });
  }

  const nextLines = lines.map((rawLine, idx) => {
    const ln = lineOffsetsArr[idx];
    if (ln.inFence) return rawLine;
    const hasCr = rawLine.endsWith('\r');
    const clean = ln.clean;
    const dm = defLineRe.exec(clean);
    if (dm) {
      const oldId = dm[2].trim();
      const mapped = idMap.get(oldId);
      if (!mapped) return rawLine;
      const rebuilt = `${dm[1]}${mapped}${dm[3]}${clean.slice(dm[0].length)}`;
      return hasCr ? `${rebuilt}\r` : rebuilt;
    }
    const codeSpansList = [];
    const inlineCodeRe = /(`+)([^`]*?)\1/g;
    let cm;
    while ((cm = inlineCodeRe.exec(clean)) !== null) {
      codeSpansList.push([cm.index, cm.index + cm[0].length]);
    }
    const isInsideCode = pos => codeSpansList.some(([s, e]) => pos >= s && pos < e);
    const rebuilt = clean.replace(refRe, (full, rawId, matchOffset) => {
      if (isInsideCode(matchOffset)) return full;
      const mapped = idMap.get(String(rawId).trim());
      return mapped ? `[^${mapped}]` : full;
    });
    return hasCr ? `${rebuilt}\r` : rebuilt;
  });

  const nextSource = nextLines.join('\n');
  if (nextSource === src) {
    return { changed: false, source: src, change: null, count: orderedOldIds.length, mapping };
  }
  const change = minimalChange(src, nextSource);
  return {
    changed: true,
    source: nextSource,
    change,
    count: orderedOldIds.length,
    mapping,
  };
}

export function extractHeadingSectionMarkdown(source, parsedOrOutline, targetHeading) {
  const src = String(source ?? '');
  if (!src) return null;
  const entries = Array.isArray(parsedOrOutline)
    ? parsedOrOutline
    : outlineOf(parsedOrOutline || parseDocument(src));
  if (!entries.length) return null;

  let entry = null;
  if (typeof targetHeading === 'number') {
    entry = entries.find(e => e.from === targetHeading) || entries[targetHeading] || null;
  } else if (targetHeading && typeof targetHeading === 'object') {
    entry = entries.find(e => e.from === targetHeading.from && e.level === targetHeading.level)
      || entries.find(e => e.from === targetHeading.from)
      || targetHeading;
  }
  if (!entry || !Number.isInteger(entry.from)) return null;

  const start = Math.max(0, Math.min(src.length, entry.from));
  let end = Number.isInteger(entry.sectionEnd) ? Math.max(start, Math.min(src.length, entry.sectionEnd)) : src.length;
  if (!Number.isInteger(entry.sectionEnd)) {
    const idx = entries.indexOf(entry);
    for (let j = idx + 1; j < entries.length; j++) {
      if (entries[j].level <= entry.level) {
        end = entries[j].from;
        break;
      }
    }
  }
  const markdown = src.slice(start, end).replace(/\r\n/g, '\n').trim();
  const lineCount = markdown ? markdown.split('\n').length : 0;
  return {
    title: entry.text || '未命名标题',
    level: entry.level || 1,
    from: start,
    to: end,
    markdown,
    lineCount,
  };
}

function escapeHtmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatImageAsMarkdownOrHtml(attrs = {}, mode = 'markdown') {
  const src = String(attrs?.src || '').trim();
  if (!src) return '';
  const alt = String(attrs?.alt || '图片').trim();
  const rawTitle = attrs?.title ? String(attrs.title) : '';
  const layout = parseImageLayout(rawTitle);
  const normalizedMode = String(mode || 'markdown').toLowerCase() === 'html' ? 'html' : 'markdown';

  if (normalizedMode === 'html') {
    const parts = [`src="${escapeHtmlAttr(src)}"`, `alt="${escapeHtmlAttr(alt)}"`];
    if (layout.cleanTitle) {
      parts.push(`title="${escapeHtmlAttr(layout.cleanTitle)}"`);
    }
    if (layout.customized || (layout.width && layout.width !== 80)) {
      parts.push(`width="${layout.width}%"`);
    }
    if (layout.align && layout.align !== 'center') {
      parts.push(` data-align="${escapeHtmlAttr(layout.align)}"`);
    }
    return `<img ${parts.join(' ').replace(/\s+/g, ' ').trim()} />`;
  }

  const titleSuffix = rawTitle.trim() ? ` "${rawTitle.trim().replace(/"/g, '\\"')}"` : '';
  return `![${alt}](${src}${titleSuffix})`;
}

export function inspectDocumentExportPreflight(source, parsed = null) {
  const src = String(source ?? '');
  const parsedDoc = parsed?.doc ? parsed : parseDocument(src);
  const issues = [];

  const lines = src.replace(/\r\n/g, '\n').split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceStartLine = 0;

  let emptyLinkCount = 0;
  let brokenAnchorCount = 0;
  const brokenAnchors = [];
  const emptyLinkLines = [];

  const linkRe = /(!?)\[([^\]\n]*)\]\(([^)\n]*)\)/g;
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i];
    const fm = /^[ \t]{0,3}(`{3,}|~{3,})/.exec(line);
    if (fm) {
      if (!inFence) {
        inFence = true;
        fenceChar = fm[1][0];
        fenceLen = fm[1].length;
        fenceStartLine = lineNum;
        continue;
      } else if (fm[1][0] === fenceChar && fm[1].length >= fenceLen) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
        continue;
      }
    }
    if (inFence) continue;
    const withoutInlineCode = line.replace(/`+[^`]*`+/g, m => ' '.repeat(m.length));
    linkRe.lastIndex = 0;
    let m;
    while ((m = linkRe.exec(withoutInlineCode)) !== null) {
      const rawTarget = (m[3] || '').trim();
      const targetUrl = rawTarget.split(/\s+/)[0] || '';
      if (!targetUrl || targetUrl === '#') {
        emptyLinkCount++;
        if (emptyLinkLines.length < 5) emptyLinkLines.push(lineNum);
      } else if (targetUrl.startsWith('#') && m[1] !== '!') {
        const resolved = fragmentTarget(parsedDoc.doc, targetUrl);
        if (resolved === null) {
          brokenAnchorCount++;
          if (brokenAnchors.length < 5) brokenAnchors.push({ href: targetUrl, line: lineNum });
        }
      }
    }
  }

  const unclosedFenceCount = inFence ? 1 : 0;
  if (unclosedFenceCount > 0) {
    issues.push({
      kind: 'unclosed-fence',
      count: 1,
      line: fenceStartLine,
      label: `存在未闭合代码块围栏（第 ${fenceStartLine} 行起）`,
    });
  }
  if (emptyLinkCount > 0) {
    issues.push({
      kind: 'empty-link',
      count: emptyLinkCount,
      lines: emptyLinkLines,
      label: `发现 ${emptyLinkCount} 处空白链接或空图片地址`,
    });
  }
  if (brokenAnchorCount > 0) {
    issues.push({
      kind: 'broken-anchor',
      count: brokenAnchorCount,
      anchors: brokenAnchors,
      label: `发现 ${brokenAnchorCount} 处失效页内标题锚点 (${brokenAnchors.map(a => a.href).join(', ')})`,
    });
  }

  const semanticSpans = inspectInlineSemanticSpans(parsedDoc.doc);
  const definedIds = new Set();
  if (semanticSpans.definitions instanceof Map) {
    for (const k of semanticSpans.definitions.keys()) definedIds.add(k);
  } else if (Array.isArray(semanticSpans.footnoteDefs)) {
    for (const d of semanticSpans.footnoteDefs) definedIds.add(d.id);
  }
  const missingFootnotes = [];
  for (const ref of (semanticSpans.references || semanticSpans.footnoteRefs || [])) {
    if (!definedIds.has(ref.id) && !missingFootnotes.includes(ref.id)) {
      missingFootnotes.push(ref.id);
    }
  }
  const missingFootnoteCount = missingFootnotes.length;
  if (missingFootnoteCount > 0) {
    issues.push({
      kind: 'missing-footnote',
      count: missingFootnoteCount,
      ids: missingFootnotes,
      label: `发现 ${missingFootnoteCount} 处未定义脚注引用 (${missingFootnotes.map(id => `[^${id}]`).join(', ')})`,
    });
  }

  const totalIssues = unclosedFenceCount + emptyLinkCount + brokenAnchorCount + missingFootnoteCount;
  const summaryText = totalIssues === 0
    ? '文档结构预检通过：无空链接、断链锚点、未定义脚注或未闭合围栏'
    : `预检发现 ${totalIssues} 项待留意问题：${issues.map(item => item.label).join('；')}`;

  return {
    clean: totalIssues === 0,
    ok: totalIssues === 0,
    totalIssues,
    issueCount: totalIssues,
    emptyLinkCount,
    brokenAnchorCount,
    missingFootnoteCount,
    unclosedFenceCount,
    counts: {
      emptyLinks: emptyLinkCount,
      brokenAnchors: brokenAnchorCount,
      missingFootnotes: missingFootnoteCount,
      unclosedFences: unclosedFenceCount,
    },
    issues,
    summaryText,
    summary: summaryText,
  };
}

// --- v0.11.50: Table Floating Toolbar Layout, Recent Secondary Actions & Sticky Header Coordination ---
export const TABLE_SECONDARY_ACTION_CATALOG = Object.freeze({
  'row-move-up': { action: 'row-move-up', label: '↑移', title: '当前行上移 (Alt+↑)' },
  'row-move-down': { action: 'row-move-down', label: '↓移', title: '当前行下移 (Alt+↓)' },
  'column-move-left': { action: 'column-move-left', label: '←移', title: '当前列左移 (Alt+Shift+←)' },
  'column-move-right': { action: 'column-move-right', label: '→移', title: '当前列右移 (Alt+Shift+→)' },
  'table-duplicate-row': { action: 'table-duplicate-row', label: '复行', title: '在下方克隆复制当前行 (Alt+Shift+D)' },
  'table-view-sort': { action: 'table-view-sort', label: '视图⇅', title: '只读视图排序（升序 / 降序 / 原序，不修改 Markdown 原文）' },
  'table-freeze-col': { action: 'table-freeze-col', label: '冻结首列', title: '横向滚动宽表时固定首列（只读视图，不修改 Markdown）' },
  'table-swap-header': { action: 'table-swap-header', label: '首行⇄表头', title: '将表头与第一行数据互换' },
  'table-transpose': { action: 'table-transpose', label: '转置', title: '将整张表格行列转置（行变列、列变行）' },
  'table-unify-align': { action: 'table-unify-align', label: '统一对齐', title: '将整张表格所有列统一设置为当前列的对齐方式' },
  'table-highlight-duplicates': { action: 'table-highlight-duplicates', label: '查重', title: '只读高亮标记当前列中的重复单元格值' },
  'table-dedup-column': { action: 'table-dedup-column', label: '去重', title: '按当前列删除重复数据行（保留首次出现行）' },
  'table-number-column': { action: 'table-number-column', label: '编号', title: '当前列一键填充连续递增序号（1, 2, 3…）' },
  'table-fill-blanks': { action: 'table-fill-blanks', label: '补空位', title: '将空白单元格一键填充为占位符「—」' },
  'table-format-numbers': { action: 'table-format-numbers', label: '千分位', title: '将当前列纯数字切换千分位分隔符格式' },
  'table-code-column': { action: 'table-code-column', label: '代码列', title: '将当前列单元格批量包裹或解包行内代码 `code`' },
  'table-affix-column': { action: 'table-affix-column', label: '前后缀', title: '当前列批量添加或剥离前后缀（￥ / $ / % / 单位）' },
  'table-case-column': { action: 'table-case-column', label: '大小写', title: '当前列英文大小写循环转换（UPPER → lower → Title）' },
  'table-trim-column': { action: 'table-trim-column', label: '去空', title: '清理当前列首尾多余空白并折叠内部连续空格' },
  'table-copy-row': { action: 'table-copy-row', label: '拷行', title: '复制当前行数据（Tab 分隔 TSV）' },
  'table-copy-column': { action: 'table-copy-column', label: '拷列', title: '复制当前列数据（含表头，换行分隔）' },
  'table-copy-csv': { action: 'table-copy-csv', label: 'CSV', title: '复制整张表格为 CSV' },
  'table-copy-md': { action: 'table-copy-md', label: 'MD', title: '复制整张表格为对齐 GFM Markdown 源码' },
  'table-clear-row': { action: 'table-clear-row', label: '清行', title: '清空当前行文字内容但保留行结构' },
  'table-clear-column': { action: 'table-clear-column', label: '清列', title: '清空当前列数据单元格但保留表头与列结构' },
  'table-compact-empty-rows': { action: 'table-compact-empty-rows', label: '去空行', title: '一键移除表内所有空白数据行（保留表头）' },
});

export function updateRecentTableSecondaryActions(recentList = [], actionName = '', maxCount = 3) {
  const cap = Math.max(1, Math.min(6, Number(maxCount) || 3));
  const normalized = Array.isArray(recentList)
    ? recentList.filter(item => typeof item === 'string' && Object.prototype.hasOwnProperty.call(TABLE_SECONDARY_ACTION_CATALOG, item))
    : [];
  const deduped = [];
  for (const item of normalized) {
    if (!deduped.includes(item)) deduped.push(item);
  }
  const cleanAction = String(actionName || '').trim();
  if (!cleanAction || !Object.prototype.hasOwnProperty.call(TABLE_SECONDARY_ACTION_CATALOG, cleanAction)) {
    return deduped.slice(0, cap);
  }
  const next = [cleanAction, ...deduped.filter(item => item !== cleanAction)];
  return next.slice(0, cap);
}

export function computeTableToolbarPlacement({
  paneRect,
  tableRect,
  searchRect = null,
  viewportWidth = 1440,
  viewportHeight = 900,
  barWidth = 380,
  barHeight = 36,
  compactThreshold = 620,
} = {}) {
  const pLeft = Number.isFinite(Number(paneRect?.left)) ? Number(paneRect.left) : 0;
  const pTop = Number.isFinite(Number(paneRect?.top)) ? Number(paneRect.top) : 0;
  const pRight = Number.isFinite(Number(paneRect?.right)) ? Number(paneRect.right) : viewportWidth;
  const pBottom = Number.isFinite(Number(paneRect?.bottom)) ? Number(paneRect.bottom) : viewportHeight;
  const pWidth = Math.max(0, Number.isFinite(Number(paneRect?.width)) ? Number(paneRect.width) : (pRight - pLeft));
  const tLeft = Number.isFinite(Number(tableRect?.left)) ? Number(tableRect.left) : pLeft;
  const tTop = Number.isFinite(Number(tableRect?.top)) ? Number(tableRect.top) : pTop;
  const tRight = Number.isFinite(Number(tableRect?.right)) ? Number(tableRect.right) : pRight;
  const tBottom = Number.isFinite(Number(tableRect?.bottom)) ? Number(tableRect.bottom) : pBottom;
  const tWidth = Math.max(0, Number.isFinite(Number(tableRect?.width)) ? Number(tableRect.width) : (tRight - tLeft));

  const compact = pWidth > 0 && pWidth < compactThreshold;
  const searchBottom = (searchRect && Number(searchRect.height) > 0) ? (Number(searchRect.bottom) || 0) + 6 : 0;
  const safeTopBound = Math.max(60, pTop + 6, searchBottom);
  const safeBottomBound = Math.min(viewportHeight - 38, pBottom - 6);
  const clampedBarWidth = Math.min(Math.max(120, Number(barWidth) || 380), Math.max(120, viewportWidth - 24));
  const clampedBarHeight = Math.max(24, Number(barHeight) || 36);

  const aboveTop = tTop - clampedBarHeight - 8;
  const belowTop = tBottom + 8;
  let top;
  let dockMode = 'above';
  if (aboveTop >= safeTopBound && aboveTop + clampedBarHeight <= safeBottomBound) {
    top = aboveTop;
    dockMode = 'above';
  } else if (belowTop >= safeTopBound && belowTop + clampedBarHeight <= safeBottomBound) {
    top = belowTop;
    dockMode = 'below';
  } else {
    top = safeTopBound;
    dockMode = 'docked-top';
  }

  const minLeft = Math.max(12, Math.min(pLeft + 12, viewportWidth - clampedBarWidth - 12));
  const maxLeft = Math.max(minLeft, Math.min(viewportWidth - clampedBarWidth - 12, pRight - clampedBarWidth - 16));
  const preferredLeft = dockMode === 'docked-top'
    ? Math.min(maxLeft, Math.max(minLeft, tRight - clampedBarWidth))
    : tLeft + (tWidth - clampedBarWidth) / 2;
  const left = Math.round(Math.max(minLeft, Math.min(maxLeft, preferredLeft)));
  const roundedTop = Math.round(top);
  const spaceBelow = viewportHeight - (roundedTop + clampedBarHeight) - 16;
  const flipUp = spaceBelow < 240 && roundedTop > 260;
  const stickyClearancePx = dockMode === 'docked-top'
    ? Math.max(0, Math.round((roundedTop - pTop) + clampedBarHeight + 6))
    : 0;

  return {
    left,
    top: roundedTop,
    dockMode,
    compact,
    flipUp,
    stickyClearancePx,
    safeTopBound: Math.round(safeTopBound),
    safeBottomBound: Math.round(safeBottomBound),
  };
}

// --- v0.11.55 ~ v0.11.60: Highlight Navigation, Scrollbar Rail & Workspace Multi-Doc Digest ---
export function findParentHeadingForOffset(headings = [], from = 0) {
  const safeFrom = Math.max(0, Number(from) || 0);
  let active = null;
  if (!Array.isArray(headings)) return null;
  for (const h of headings) {
    if (h && Number.isInteger(h.from) && h.from <= safeFrom) active = h;
    else if (h && Number.isInteger(h.from) && h.from > safeFrom) break;
  }
  return active;
}

export function stepHighlightNavigationIndex(items = [], currentPos = 0, direction = 1) {
  const sorted = (Array.isArray(items) ? items : [])
    .filter(m => m && Number.isInteger(m.from))
    .slice()
    .sort((a, b) => a.from - b.from || (a.to ?? a.from) - (b.to ?? b.from));
  if (!sorted.length) return { index: -1, item: null, target: null, total: 0 };
  const pos = Math.max(0, Number(currentPos) || 0);
  const dir = direction < 0 ? -1 : 1;
  if (dir > 0) {
    for (let i = 0; i < sorted.length; i++) {
      if (sorted[i].from > pos) {
        return { index: i, item: sorted[i], target: sorted[i], total: sorted.length };
      }
    }
    return { index: 0, item: sorted[0], target: sorted[0], total: sorted.length };
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i].from < pos) {
      return { index: i, item: sorted[i], target: sorted[i], total: sorted.length };
    }
  }
  const lastIdx = sorted.length - 1;
  return { index: lastIdx, item: sorted[lastIdx], target: sorted[lastIdx], total: sorted.length };
}

export function computeScrollbarMarkerTicks({ sourceLength = 0, highlights = [], bookmarks = [], headings = [] } = {}) {
  const denom = Math.max(1, Number(sourceLength) || 1);
  const clampPct = offset => {
    const raw = (Math.max(0, Math.min(denom, Number(offset) || 0)) / denom) * 100;
    return Number(Math.max(1.5, Math.min(98.5, raw)).toFixed(2));
  };
  const ticks = [];
  for (const bm of (Array.isArray(bookmarks) ? bookmarks : [])) {
    if (!bm || !Number.isInteger(bm.from)) continue;
    const ch = findParentHeadingForOffset(headings, bm.from);
    const pct = clampPct(bm.from);
    const chText = ch ? ch.text.trim() : '';
    ticks.push({
      kind: 'bookmark',
      id: bm.id || `bm-${bm.from}`,
      from: bm.from,
      to: bm.from,
      topPct: pct,
      percent: pct,
      ratio: pct / 100,
      color: 'bookmark',
      label: bm.label || '阅读书签',
      note: bm.note || '',
      line: bm.line || 1,
      sectionTitle: chText,
      headingText: chText,
      chapter: chText,
    });
  }
  for (const hl of (Array.isArray(highlights) ? highlights : [])) {
    if (!hl || !Number.isInteger(hl.from) || !Number.isInteger(hl.to) || hl.to <= hl.from) continue;
    const ch = findParentHeadingForOffset(headings, hl.from);
    const pct = clampPct(hl.from);
    const chText = ch ? ch.text.trim() : '';
    ticks.push({
      kind: 'highlight',
      from: hl.from,
      to: hl.to,
      topPct: pct,
      percent: pct,
      ratio: pct / 100,
      color: hl.color || 'yellow',
      note: typeof hl.note === 'string' ? hl.note.trim() : '',
      sectionTitle: chText,
      headingText: chText,
      chapter: chText,
    });
  }
  return ticks.sort((a, b) => a.from - b.from);
}

export function formatWorkspaceHighlightsAsMarkdown(documents = [], colorLabels = {}) {
  if (!Array.isArray(documents) || !documents.length) return '';
  const docBlocks = [];
  let totalHighlights = 0;
  let totalBookmarks = 0;
  for (const doc of documents) {
    if (!doc) continue;
    const src = String(doc.source || '');
    const docName = String(doc.name || doc.title || '未命名文档').replace(/\.(md|markdown|txt)$/i, '').trim() || '未命名文档';
    const validHl = (Array.isArray(doc.highlights) ? doc.highlights : [])
      .filter(m => m && (typeof m.quote === 'string' && m.quote.trim() ? true : (Number.isInteger(m.from) && Number.isInteger(m.to) && m.to > m.from)))
      .slice()
      .sort((a, b) => (a.from ?? 0) - (b.from ?? 0));
    const validBm = (Array.isArray(doc.bookmarks) ? doc.bookmarks : [])
      .filter(b => b && Number.isInteger(b.from))
      .slice()
      .sort((a, b) => a.from - b.from);
    if (!validHl.length && !validBm.length) continue;
    const headings = Array.isArray(doc.headings) ? doc.headings : (src ? outlineOf(parseDocument(src)) : []);
    const sectionLines = [`## 《${docName}》`, ''];
    for (const mark of validHl) {
      const rawSnippet = (typeof mark.quote === 'string' && mark.quote.trim())
        ? mark.quote.replace(/\r\n/g, '\n').trim()
        : src.slice(mark.from, mark.to).replace(/\r\n/g, '\n').trim();
      if (!rawSnippet) continue;
      totalHighlights++;
      const ch = findParentHeadingForOffset(headings, mark.from ?? 0);
      const chSuffix = ch ? ` · § ${ch.text.trim()}` : '';
      const colorName = colorLabels[mark.color] || mark.color || '高亮';
      const quoted = rawSnippet.split('\n').map(l => `> ${l.trim()}`).join('\n');
      let entry = `${quoted} *（${colorName}${chSuffix}）*`;
      if (typeof mark.note === 'string' && mark.note.trim()) {
        entry += `\n> **批注**：${mark.note.trim().replace(/\r?\n/g, ' ')}`;
      }
      sectionLines.push(entry, '');
    }
    for (const bm of validBm) {
      totalBookmarks++;
      const ch = findParentHeadingForOffset(headings, bm.from);
      const chBadge = ch ? `（§ ${ch.text.trim()}）` : '';
      const notePart = bm.note && String(bm.note).trim() ? ` — *备注：${String(bm.note).trim()}*` : '';
      sectionLines.push(`- 🔖 **[L${bm.line || 1}]** ${bm.label || '阅读书签'}${chBadge}${notePart}`, '');
    }
    docBlocks.push(sectionLines.join('\n').trimEnd());
  }
  if (!docBlocks.length) return '';
  const header = [
    '# 工作区跨文档高亮与批注汇总',
    '',
    `> 共收录 **${docBlocks.length}** 篇文档 · **${totalHighlights}** 处荧光高亮 · **${totalBookmarks}** 处页内书签`,
    '',
  ].join('\n');
  return `${header}\n${docBlocks.join('\n\n')}\n`;
}

