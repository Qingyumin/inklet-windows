import { DOMSerializer } from 'prosemirror-model';
import { TableMap } from 'prosemirror-tables';
import DOMPurify from 'dompurify';
import { parseDocument, schema, documentHeadings, documentAnchors, outlineOf, CALLOUT_TYPES, inspectCalloutNode, parseImageLayout, prosePosition } from './markdown.js';
import { highlightColors } from '../../core/document.mjs';
import { textAlignment } from './html-tables.js';
import { renderTableOfContents } from './document-toc.js';
import { tableColumnWidths } from './table-layout.js';
import { renderMarkup } from './renderers.js';
import { codeSpans, codePalette, colorForClass, prepareCodeHighlighting } from './code-highlighting.js';
import { isImagePlaceholder, readableImagePath } from './image-references.js';

const PAGE_SIZE_CSS = {
  A4: { portrait: 'A4 portrait', landscape: 'A4 landscape', widthTwips: 11906, heightTwips: 16838 },
  Letter: { portrait: 'letter portrait', landscape: 'letter landscape', widthTwips: 12240, heightTwips: 15840 },
  A3: { portrait: 'A3 portrait', landscape: 'A3 landscape', widthTwips: 16838, heightTwips: 23811 },
  B5: { portrait: '176mm 250mm', landscape: '250mm 176mm', widthTwips: 9978, heightTwips: 14173 },
};
const MARGIN_MM = { narrow: 12, normal: 18, wide: 25 };
const MARGIN_TWIPS = { narrow: 680, normal: 1020, wide: 1418 };

export async function yieldToMain(signal = null) {
  signal?.throwIfAborted?.();
  await new Promise(resolve => {
    setTimeout(() => {
      try { resolve(); } catch {}
    }, 0);
  });
  signal?.throwIfAborted?.();
}

export function createCooperativeBudget(signal = null, sliceMs = 12, onYield = null) {
  let sliceStart = performance.now();
  let yieldCount = 0;
  return {
    get yields() { return yieldCount; },
    check() {
      signal?.throwIfAborted?.();
    },
    async maybeYield() {
      signal?.throwIfAborted?.();
      if (performance.now() - sliceStart >= sliceMs) {
        yieldCount++;
        onYield?.(yieldCount);
        await yieldToMain(signal);
        signal?.throwIfAborted?.();
        sliceStart = performance.now();
      }
    },
  };
}

export function buildExportPageCss(pageOptions = {}) {
  const sizeKey = PAGE_SIZE_CSS[pageOptions.pageSize] ? pageOptions.pageSize : 'A4';
  const orientation = pageOptions.orientation === 'landscape' ? 'landscape' : 'portrait';
  const marginMm = MARGIN_MM[pageOptions.margins] || MARGIN_MM.normal;
  const pageSizeRule = PAGE_SIZE_CSS[sizeKey][orientation];
  const headerFooterCss = (pageOptions.headerAndFooter || pageOptions.headerFooter)
    ? `@page{@bottom-center{content:counter(page) " / " counter(pages);font-size:9pt;color:#6c7b71}}`
    : '';
  return `@page{size:${pageSizeRule};margin:${marginMm}mm}${headerFooterCss}`;
}

export function resolveWordPageSection(pageOptions = {}) {
  const sizeKey = PAGE_SIZE_CSS[pageOptions.pageSize] ? pageOptions.pageSize : 'A4';
  const spec = PAGE_SIZE_CSS[sizeKey];
  const landscape = pageOptions.orientation === 'landscape';
  const margin = MARGIN_TWIPS[pageOptions.margins] || MARGIN_TWIPS.normal;
  return {
    size: {
      width: landscape ? spec.heightTwips : spec.widthTwips,
      height: landscape ? spec.widthTwips : spec.heightTwips,
      orientation: landscape ? 'landscape' : 'portrait',
    },
    margin: { top: margin, bottom: margin, left: margin, right: margin },
  };
}

const exportBaseCss = `*{box-sizing:border-box}body{margin:0;color:#26332b;background:white;font-family:"Noto Serif SC","SimSun",serif;font-size:17px;line-height:1.9}main{max-width:800px;margin:0 auto;padding:30px}h1,h2,h3,h4{line-height:1.5;page-break-after:avoid}h1{font-size:28px}h2{font-size:23px;margin-top:1.6em}h3{font-size:20px}p{margin:1em 0;overflow-wrap:anywhere}strong{font-weight:700}a{color:#286b91}blockquote{margin:1.3em 0;border-left:3px solid #9aaf9d;padding-left:18px;color:#566f5b}table{border-collapse:collapse;width:100%;font-size:14px;line-height:1.6;margin:20px 0}td,th{border:1px solid #bdcebf;padding:8px 10px;vertical-align:top}th{background:#eef3ed}td p,th p{margin:0}.front-matter-properties{table-layout:fixed;font-family:"Noto Sans SC","Microsoft YaHei",sans-serif;break-inside:avoid;border-radius:6px;overflow:hidden}.front-matter-properties .front-matter-card-caption{caption-side:top;text-align:left;background:#e7efe8;font-size:12px;font-weight:600;color:#3d5746;padding:6px 10px;border:1px solid #bdcebf;border-bottom:0;border-radius:6px 6px 0 0}.front-matter-properties .front-matter-card-bar{display:flex;align-items:center;justify-content:space-between}.front-matter-properties .front-matter-collapse-btn{display:none}.front-matter-properties .front-matter-card-count{margin-left:6px;font-weight:500;opacity:.75}.front-matter-properties .front-matter-tag-sep{font-size:0}.front-matter-properties .front-matter-tag-pill{display:inline-block;padding:1px 7px;margin:1px 4px 1px 0;border-radius:999px;background:#e4efe8;color:#285b46;font-size:12px;font-weight:500}.front-matter-properties th{width:28%;text-align:left}.front-matter-properties td{white-space:pre-wrap;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-family:Consolas,monospace;font-size:13px;line-height:1.65;background:#f3f6f2;border:1px solid #d6dfd3;padding:16px;border-radius:4px;break-inside:avoid}code{font-family:Consolas,monospace}img{max-width:100%;height:auto}svg{max-width:100%;height:auto}.math-block,.diagram-block{text-align:center;margin:20px 0;break-inside:avoid}.math-inline{display:inline-block;vertical-align:middle}.math-inline img{vertical-align:middle;max-height:2.8em}.export-graphic{display:block;margin:0 auto}li p{margin:.2em 0}.export-auto-toc{margin:0 0 26px;padding:16px 20px;border:1px solid #d6dfd3;border-radius:8px;background:#f8faf7}.export-auto-toc-title{margin:0 0 10px;font-size:16px;font-weight:700;color:#26332b;letter-spacing:.02em}@media print{main{max-width:none;padding:0}body{font-size:11pt}pre{font-size:9pt}thead{display:table-header-group}a{color:inherit}}`;
const graphicKey = (kind, value) => kind + '\0' + value;
const navigationCss = '.document-toc-list{list-style:none;padding:0;margin:16px 0}.document-toc-list li{margin-block:5px}.document-toc-list a{text-decoration:none;overflow-wrap:anywhere}.document-pagebreak{break-after:page;page-break-after:always;height:0;margin:0;border:0}.image-placeholder{display:block;padding:18px;border:1px dashed #9aaf9d;border-radius:4px;text-align:center;overflow-wrap:anywhere}[data-inline-html][style*="color"] strong,[data-inline-html][style*="color"] code{color:inherit}pre.html-pre-block{margin:14px 0;white-space:pre-wrap;overflow-wrap:anywhere}pre.html-pre-block>code{background:transparent;border:0;padding:0;color:inherit;font-size:inherit;line-height:inherit}pre.html-pre-block[style*="background"]{color:#1e293b}mark[data-inline-html]:not([style*="background"]){background-color:#fef08a;color:#1f2937;padding:0 3px;border-radius:3px}kbd[data-inline-html]:not([style]){display:inline-block;padding:1px 5px;font-family:Consolas,monospace;font-size:.86em;border:1px solid #cbd5e1;border-bottom-width:2px;border-radius:4px;background:#f8fafc}';
const noteCss = 'blockquote{padding:14px 18px;border:1px solid #d3e0e6;border-left:3px solid #819eae;border-radius:6px;background:#edf4f6;color:#405766;font-family:"Noto Sans SC","Microsoft YaHei",sans-serif;font-size:.92em;line-height:1.85}blockquote>:first-child{margin-top:0}blockquote>:last-child{margin-bottom:0}blockquote strong{color:#29495b}blockquote blockquote{background:transparent;font-size:inherit;border-top:0;border-right:0;border-bottom:0;border-radius:0}.callout-block{padding:14px 18px;border-radius:8px;border:1px solid #dbe5f0;border-left:4px solid #3b82f6;background:#f4f8fd;color:#2c3e50}.callout-header{display:flex;align-items:center;gap:8px;font-weight:700;margin-bottom:6px;font-size:.96em}.callout-badge{font-size:11px;padding:1px 7px;border-radius:999px;background:#ffffffb8;border:1px solid currentColor;opacity:.85}.callout-note{border-color:#cfe0f5;border-left-color:#3b82f6;background:#f2f7fd;color:#1e3a5f}.callout-tip{border-color:#cce8d6;border-left-color:#22c55e;background:#f1faf4;color:#1b4d32}.callout-important{border-color:#dfd4f7;border-left-color:#8b5cf6;background:#f6f3fd;color:#3d246c}.callout-warning{border-color:#f5e1bd;border-left-color:#f59e0b;background:#fdf8ee;color:#664211}.callout-caution{border-color:#f5cece;border-left-color:#ef4444;background:#fdf2f2;color:#691e1e}.task-list-item{list-style:none;margin-left:-1.2em}.task-list-item-checked{color:#6d7f73;text-decoration:line-through}.task-export-box{display:inline-block;margin-right:6px;font-weight:700;text-decoration:none}mark.reading-highlight{color:inherit;padding:0 1px;border-radius:2px}.export-highlight-summary{margin-top:36px;padding-top:18px;border-top:2px solid #d6e2d8;break-inside:avoid}.export-highlight-summary-title{margin:0 0 12px;font-size:19px;color:#26332b}.export-highlight-summary-table{width:100%;border-collapse:collapse;font-size:13px;line-height:1.6}.export-highlight-color-pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;border:1px solid #bdcebf;color:#26332b}';
const bytesFromBase64 = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
const fontAvailability = new Map();

function missingImageText(path, alt) {
  if (isImagePlaceholder(path)) return '[图片占位：' + (alt || readableImagePath(path)) + ']';
  return '[图片未导出：' + (alt ? alt + '（' + readableImagePath(path) + '）' : readableImagePath(path)) + ']';
}

async function availableFont(families, fallback) {
  for (const family of families) {
    if ([...document.fonts].some(face => face.status === 'loaded' && face.family.replace(/["']/g, '') === family)) return family;
    if (!fontAvailability.has(family)) fontAvailability.set(family, new FontFace('InkletFontProbe', 'local("' + family.replace(/["\\]/g, '') + '")').load().then(() => true, () => false));
    if (await fontAvailability.get(family)) return family;
  }
  return fallback;
}

export async function captureReadingTypography(editor) {
  await document.fonts.ready;
  const sample = document.createElement('section');
  sample.className = 'rich-pane'; sample.setAttribute('aria-hidden', 'true'); sample.inert = true;
  sample.style.cssText = 'position:fixed;left:-10000px;top:0;width:720px;visibility:hidden;pointer-events:none';
  const prose = document.createElement('div'); prose.className = 'ProseMirror';
  sample.append(prose); document.body.append(sample);
  const readStyle = async element => {
    const style = getComputedStyle(element);
    const families = style.fontFamily.split(',').map(family => family.trim().replace(/^["']|["']$/g, '')).filter(family => !['serif', 'sans-serif', 'monospace', 'system-ui'].includes(family));
    const asian = families.filter(family => !/^(Literata|Manrope|Consolas|Cascadia Code|Cascadia Mono|JetBrains Mono|Fira Code|Courier New|Liberation Mono)$/i.test(family));
    const fontSize = parseFloat(style.fontSize);
    const channels = style.color.match(/[\d.]+/g)?.slice(0, 3).map(Number) || [48, 56, 49];
    return { font: await availableFont(families, 'Calibri'), eastAsia: await availableFont(asian, 'SimSun'), fontSize, lineHeight: (parseFloat(style.lineHeight) || fontSize * 1.6) / fontSize, marginTop: parseFloat(style.marginTop) || 0, marginBottom: parseFloat(style.marginBottom) || 0, color: channels.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('').toUpperCase(), bold: Number(style.fontWeight) >= 600 };
  };
  try {
    const parent = getComputedStyle(editor);
    prose.style.fontFamily = parent.fontFamily; prose.style.fontSize = parent.fontSize; prose.style.lineHeight = parent.lineHeight; prose.style.color = editor.closest('[data-paper-mode="dark"]') ? '#303831' : parent.color;
    const paragraph = document.createElement('p'); paragraph.textContent = 'Reading sample'; prose.append(paragraph);
    const body = await readStyle(paragraph);
    const headings = {};
    for (let level = 1; level <= 6; level++) {
      const heading = document.createElement('h' + level); heading.textContent = 'Heading'; prose.append(heading);
      headings[level] = await readStyle(heading);
    }
    const table = document.createElement('table'); table.innerHTML = '<tbody><tr><td><p>Cell</p></td></tr></tbody>'; prose.append(table);
    const quote = document.createElement('blockquote'); quote.innerHTML = '<p>Note</p>'; prose.append(quote);
    const pre = document.createElement('pre'); pre.textContent = 'code'; prose.append(pre);
    return { body, headings, table: await readStyle(table.querySelector('p')), quote: await readStyle(quote.querySelector('p')), code: await readStyle(pre) };
  } finally { sample.remove(); }
}

async function rasterAsset(dataUrl, maxWidth = 720, maxHeight = 920, pixelRatio = 2) {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const ratio = Math.min(1, maxWidth / image.naturalWidth, maxHeight / image.naturalHeight);
  const width = Math.max(1, Math.round(image.naturalWidth * ratio));
  const height = Math.max(1, Math.round(image.naturalHeight * ratio));
  const canvas = document.createElement('canvas');
  const scale = Math.min(pixelRatio, 2400 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = canvas.toDataURL('image/png');
  return { dataUrl: png, data: png.split(',')[1], width, height };
}

export async function prepareEmbeddedAsset(asset) {
  const dataUrl = 'data:' + asset.mime + ';base64,' + asset.data;
  if (/^image\/(svg\+xml|bmp)$/i.test(asset.mime)) {
    const converted = await rasterAsset(dataUrl, 1920, Infinity, 1);
    return { mime: 'image/png', data: converted.data };
  }
  if (!/^image\/(png|jpeg|gif|webp)$/i.test(asset.mime)) throw new Error('不支持内嵌此图片格式。');
  const image = new Image(); image.src = dataUrl; await image.decode();
  return asset;
}

export async function rasterSvg(markup, inline, pixelRatio = 2) {
  const container = document.createElement('div'); container.innerHTML = markup;
  const svg = container.querySelector('svg');
  if (!svg) throw new Error('公式或图表没有生成有效图像。');
  const viewBox = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
  const dimension = (value, fallback) => value?.endsWith('ex') ? parseFloat(value) * 8 : value?.endsWith('em') ? parseFloat(value) * 16 : /^\d+(\.\d+)?$/.test(value || '') ? Number(value) : fallback;
  let width = dimension(svg.getAttribute('width'), viewBox[2] || 600);
  let height = dimension(svg.getAttribute('height'), viewBox[3] || 200);
  const maxW = pixelRatio >= 2.5 ? 1280 : 720;
  const maxH = pixelRatio >= 2.5 ? 1600 : 920;
  const ratio = Math.min(1, maxW / width, maxH / height, inline ? 42 / height : 1);
  width = Math.max(1, width * ratio); height = Math.max(1, height * ratio);
  svg.setAttribute('width', String(width * pixelRatio)); svg.setAttribute('height', String(height * pixelRatio));
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.style.color = '#26332b';
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  try {
    const result = await rasterAsset(url, width, height, pixelRatio);
    return { ...result, width: Math.round(width), height: Math.round(height) };
  } finally { URL.revokeObjectURL(url); }
}

export async function renderGraphicPng(kind, sourceValue) {
  const markup = await renderMarkup(kind, sourceValue);
  return rasterSvg(markup, false, 2.5);
}

function colorCode(element, text, language, colors) {
  element.replaceChildren();
  const spans = codeSpans(text, language);
  const palette = codePalette(language, colors);
  let offset = 0;
  for (const span of spans) {
    if (span.from > offset) element.append(document.createTextNode(text.slice(offset, span.from)));
    if (span.className === 'ansi-escape-seq') { offset = span.to; continue; }
    const token = document.createElement('span'); token.textContent = text.slice(span.from, span.to);
    const color = colorForClass(span.className, palette);
    if (color) token.style.color = color;
    if (/ansi-bold/.test(span.className)) token.style.fontWeight = '700';
    element.append(token); offset = span.to;
  }
  if (offset < text.length) element.append(document.createTextNode(text.slice(offset)));
}

function highlightFillHex(colorKey, opacity = 0.3) {
  const hex = (highlightColors[colorKey] || highlightColors.yellow).replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const a = Math.max(0.18, Math.min(0.45, opacity));
  const mix = c => Math.round(255 * (1 - a) + c * a).toString(16).padStart(2, '0').toUpperCase();
  return mix(r) + mix(g) + mix(b);
}

const HIGHLIGHT_COLOR_LABELS = {
  yellow: '暖黄',
  green: '翠绿',
  blue: '晴蓝',
  pink: '樱粉',
  orange: '杏橙',
};

function wrapSingleHighlightTextSegment(body, segment, mark, r, g, b, opacity) {
  if (!segment) return false;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.parentElement || node.parentElement.closest('pre, code, script, style, nav[data-toc], section.export-highlight-summary, mark.reading-highlight')) {
        return NodeFilter.FILTER_REJECT;
      }
      return (node.nodeValue || '').includes(segment) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  if (!walker.nextNode()) return false;
  const target = walker.currentNode;
  const val = target.nodeValue || '';
  const idx = val.indexOf(segment);
  if (idx < 0) return false;
  const frag = document.createDocumentFragment();
  if (idx > 0) frag.append(document.createTextNode(val.slice(0, idx)));
  const mk = document.createElement('mark');
  mk.className = 'reading-highlight';
  mk.setAttribute('data-highlight-color', mark.color || 'yellow');
  if (typeof mark.note === 'string' && mark.note.trim()) {
    mk.setAttribute('data-highlight-note', mark.note.trim());
    mk.setAttribute('title', `批注：${mark.note.trim()}`);
  }
  mk.style.cssText = `background-color:rgba(${r},${g},${b},${opacity});border-radius:2px`;
  mk.textContent = segment;
  frag.append(mk);
  if (idx + segment.length < val.length) frag.append(document.createTextNode(val.slice(idx + segment.length)));
  target.replaceWith(frag);
  return true;
}

function applyHighlightsToExportBody(body, highlights) {
  if (!Array.isArray(highlights) || !highlights.length) return;
  for (const mark of highlights) {
    const quote = String(mark.quote || '').trim();
    if (!quote) continue;
    const colorHex = highlightColors[mark.color] || highlightColors.yellow;
    const r = parseInt(colorHex.slice(1, 3), 16);
    const g = parseInt(colorHex.slice(3, 5), 16);
    const b = parseInt(colorHex.slice(5, 7), 16);
    const opacity = mark.opacity || 0.3;
    if (!wrapSingleHighlightTextSegment(body, quote, mark, r, g, b, opacity)) {
      const segments = quote
        .split(/\r?\n|\|/)
        .map(line => line.replace(/^\s*(?:[-*+]|\d+\.|>+)\s+/, '').replace(/^[*_~`]+|[*_~`]+$/g, '').trim())
        .filter(Boolean);
      for (const seg of segments) {
        wrapSingleHighlightTextSegment(body, seg, mark, r, g, b, opacity);
      }
    }
  }
}

function appendHighlightSummaryToExportBody(body, highlights) {
  if (!Array.isArray(highlights) || !highlights.length) return;
  const section = document.createElement('section');
  section.className = 'export-highlight-summary';
  section.setAttribute('data-highlight-summary', 'true');
  section.setAttribute('aria-label', '高亮与批注汇总索引');
  const heading = document.createElement('h2');
  heading.className = 'export-highlight-summary-title';
  heading.textContent = '高亮与批注汇总索引';
  section.append(heading);
  const table = document.createElement('table');
  table.className = 'export-highlight-summary-table';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of ['序号', '颜色', '所在章节', '高亮原文', '审阅批注']) {
    const th = document.createElement('th');
    th.textContent = label;
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  highlights.forEach((mark, idx) => {
    const tr = document.createElement('tr');
    const tdIndex = document.createElement('td');
    tdIndex.textContent = String(idx + 1);
    const tdColor = document.createElement('td');
    tdColor.textContent = HIGHLIGHT_COLOR_LABELS[mark.color] || '暖黄';
    const tdSection = document.createElement('td');
    tdSection.textContent = mark.sectionTitle || '引言摘录';
    const tdQuote = document.createElement('td');
    tdQuote.textContent = String(mark.quote || '').replace(/\s+/g, ' ').trim();
    const tdNote = document.createElement('td');
    tdNote.textContent = (typeof mark.note === 'string' && mark.note.trim()) ? mark.note.trim() : '—';
    tr.append(tdIndex, tdColor, tdSection, tdQuote, tdNote);
    tbody.append(tr);
  });
  table.append(thead, tbody);
  section.append(table);
  body.append(section);
}

export async function prepareExport(source, { title = '文档', colors = {}, typography, readAsset, allowMissingImages = false, signal, onProgress = () => {}, onYield = null, pageOptions = {}, highlights = [] } = {}) {
  const parsed = parseDocument(source);
  const outlineHeadings = outlineOf(parsed);
  const includeHl = pageOptions?.includeHighlights !== false;
  const includeSummary = Boolean(pageOptions?.includeHighlightSummary);
  const resolvedHighlights = ((includeHl || includeSummary) && Array.isArray(highlights))
    ? highlights.map(m => {
        let activeHeading = null;
        for (const h of outlineHeadings) {
          if (h.from <= m.from) activeHeading = h;
          else break;
        }
        return {
          ...m,
          quote: m.quote || source.slice(m.from, m.to),
          note: typeof m.note === 'string' && m.note.trim() ? m.note.trim() : '',
          sectionTitle: activeHeading ? activeHeading.text.trim() : '引言摘录',
          proseFrom: prosePosition(parsed, m.from),
          proseTo: prosePosition(parsed, m.to),
        };
      }).filter(m => m.from < m.to)
    : [];
  const body = document.createElement('main');
  body.append(DOMSerializer.fromSchema(schema).serializeFragment(parsed.doc.content));
  const tableModels = [];
  parsed.doc.descendants(node => { if (node.type.name === 'table') { tableModels.push(node); return false; } });
  for (const [index, element] of [...body.querySelectorAll('table:not([data-front-matter])')].entries()) {
    const widths = tableColumnWidths(tableModels[index], 720, 14);
    const total = widths.reduce((sum, width) => sum + width, 0);
    element.querySelector('colgroup')?.remove();
    const columns = document.createElement('colgroup');
    for (const width of widths) { const column = document.createElement('col'); column.style.width = width / total * 100 + '%'; columns.append(column); }
    element.prepend(columns); element.style.tableLayout = 'fixed';
  }
  const headings = documentHeadings(parsed.doc);
  let headingIndex = 0;
  const labelHeadings = parent => {
    for (const element of parent.children) {
      if (/^H[1-6]$/.test(element.tagName)) element.id = headings[headingIndex++].id;
      else if (element.hasAttribute('data-html-block')) labelHeadings(element);
    }
  };
  labelHeadings(body);
  const htmlAnchors = new Map();
  for (const element of body.querySelectorAll('[data-html-anchor]')) htmlAnchors.set(element.dataset.htmlAnchor, element.id);
  for (const element of body.querySelectorAll('[data-html-comment]')) element.remove();
  for (const element of body.querySelectorAll('[data-html-anchor]')) element.style.cssText = 'display:block;height:0;margin:0;padding:0;overflow:hidden';
  for (const element of body.querySelectorAll('[data-html-break-before]')) element.style.breakBefore = 'page';
  for (const element of body.querySelectorAll('[data-html-break-after]')) element.style.breakAfter = 'page';
  for (const link of body.querySelectorAll('a[href^="#"]')) {
    try { const id = htmlAnchors.get(decodeURIComponent(link.getAttribute('href').slice(1))); if (id) link.setAttribute('href', '#' + id); } catch {}
  }
  const existingTocElements = [...body.querySelectorAll('nav[data-toc]')];
  for (const element of existingTocElements) renderTableOfContents(element, headings);
  const autoToc = Boolean(pageOptions?.autoToc);
  if (autoToc && headings.length > 0 && existingTocElements.length === 0) {
    const tocSection = document.createElement('nav');
    tocSection.className = 'document-toc export-auto-toc';
    tocSection.setAttribute('data-toc', 'auto');
    tocSection.setAttribute('aria-label', '文档目录');
    renderTableOfContents(tocSection, headings);
    const tocHeading = document.createElement('p');
    tocHeading.className = 'export-auto-toc-title';
    tocHeading.textContent = '目录';
    tocSection.prepend(tocHeading);
    const frontMatterEl = body.querySelector(':scope > table[data-front-matter]');
    if (frontMatterEl) frontMatterEl.after(tocSection);
    else body.prepend(tocSection);
  }
  for (const bq of body.querySelectorAll('blockquote')) {
    const firstP = bq.firstElementChild;
    if (!firstP || firstP.tagName !== 'P') continue;
    const firstNode = firstP.firstChild;
    if (!firstNode || firstNode.nodeType !== 3) continue;
    const match = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][+-]?(?:[ \t]+([^\r\n]*))?$/i.exec(firstNode.nodeValue || '');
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
    box.textContent = checked ? '☑' : '☐';
    firstP.prepend(box);
  }
  for (const p of body.querySelectorAll('p')) {
    const firstNode = p.firstChild;
    if (firstNode && firstNode.nodeType === 3) {
      const defMatch = /^\[\^([^\]\n]+)\]:([ \t]*)/.exec(firstNode.nodeValue || '');
      if (defMatch) {
        const id = defMatch[1].trim();
        p.classList.add('footnote-definition-block');
        p.id = `fn-def-${id}`;
        firstNode.nodeValue = (firstNode.nodeValue || '').slice(defMatch[0].length);
        const badge = document.createElement('a');
        badge.className = 'footnote-def-badge';
        badge.href = `#fn-ref-${id}`;
        badge.textContent = `[${id}] ↩`;
        p.prepend(badge);
      }
    }
  }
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
  const textNodesToTransform = [];
  while (walker.nextNode()) textNodesToTransform.push(walker.currentNode);
  const prepBudget = createCooperativeBudget(signal, 12, onYield);
  for (let tIdx = 0; tIdx < textNodesToTransform.length; tIdx++) {
    if ((tIdx & 63) === 63) await prepBudget.maybeYield();
    const textNode = textNodesToTransform[tIdx];
    const raw = textNode.nodeValue || '';
    const tokenRegex = /\[\^([^\]\n]+)\](?!:)|==([^=\n]+)==|(?<!\[\^)\^([^\^\s~][^\^\n]*?)\^|(?<!~)~([^~\s][^~\n]*?)~(?!~)/g;
    let lastIdx = 0;
    let match;
    const frag = document.createDocumentFragment();
    while ((match = tokenRegex.exec(raw)) !== null) {
      if (match.index > lastIdx) frag.append(document.createTextNode(raw.slice(lastIdx, match.index)));
      if (match[1] !== undefined) {
        const id = match[1].trim();
        const sup = document.createElement('sup');
        sup.className = 'footnote-ref-badge';
        sup.id = `fn-ref-${id}`;
        const link = document.createElement('a');
        link.href = `#fn-def-${id}`;
        link.textContent = `[${id}]`;
        sup.append(link);
        frag.append(sup);
      } else if (match[2] !== undefined) {
        const mark = document.createElement('mark');
        mark.className = 'markdown-inline-mark';
        mark.textContent = match[2];
        frag.append(mark);
      } else if (match[3] !== undefined) {
        const sup = document.createElement('sup');
        sup.className = 'markdown-sup';
        sup.textContent = match[3];
        frag.append(sup);
      } else if (match[4] !== undefined) {
        const sub = document.createElement('sub');
        sub.className = 'markdown-sub';
        sub.textContent = match[4];
        frag.append(sub);
      }
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx > 0) {
      if (lastIdx < raw.length) frag.append(document.createTextNode(raw.slice(lastIdx)));
      textNode.replaceWith(frag);
    }
  }
  if (includeHl && resolvedHighlights.length) applyHighlightsToExportBody(body, resolvedHighlights);
  if (includeSummary && resolvedHighlights.length) appendHighlightSummaryToExportBody(body, resolvedHighlights);
  const images = new Map();
  const missingImages = new Map();
  const graphics = new Map();
  const jobs = [];
  for (const image of body.querySelectorAll('img')) jobs.push(async () => {
    const path = image.getAttribute('src');
    if (isImagePlaceholder(path)) {
      const placeholder = document.createElement('span'); placeholder.className = 'image-placeholder';
      placeholder.textContent = missingImageText(path, image.getAttribute('alt'));
      image.replaceWith(placeholder);
      return;
    }
    if (!images.has(path) && !missingImages.has(path)) {
      try {
        let dataUrl;
        if (/^data:image\/(png|jpeg|gif|webp|bmp);base64,/i.test(path)) dataUrl = path;
        else {
          if ((/^[a-z][a-z0-9+.-]*:|^\/\//i.test(path)) && !/^file:\/\/\//i.test(path) && !/^[a-z]:(?:[\\/]|%5c|%2f)/i.test(path)) throw new Error('非本地图片，请先通过插图功能导入。');
          if (!readAsset) throw new Error('无法读取本地图片。');
          const asset = await readAsset(path);
          dataUrl = `data:${asset.mime};base64,${asset.data}`;
        }
        images.set(path, { ...await rasterAsset(dataUrl, 720, Infinity), dataUrl });
      } catch (error) {
        signal?.throwIfAborted();
        if (error.name === 'AbortError') throw error;
        missingImages.set(path, { path, displayPath: /^data:/i.test(path) ? '内嵌图片' : readableImagePath(path), message: readableImagePath(error.message || '图片内容无法解码。') });
      }
    }
    if (missingImages.has(path)) {
      const placeholder = document.createElement('span'); placeholder.className = 'export-missing-image';
      placeholder.textContent = missingImageText(missingImages.get(path).displayPath, image.getAttribute('alt'));
      image.replaceWith(placeholder);
      return;
    }
    const asset = images.get(path);
    image.src = asset.dataUrl;
    image.width = asset.width; image.height = asset.height;
    const layout = parseImageLayout(image.getAttribute('title'));
    if (layout.cleanTitle) image.setAttribute('title', layout.cleanTitle);
    else image.removeAttribute('title');
    if (layout.customized) {
      image.setAttribute('data-image-width', String(layout.width));
      image.setAttribute('data-image-align', layout.align);
      const marginStyle = layout.align === 'left' ? 'margin:0 auto 0 0' : layout.align === 'right' ? 'margin:0 0 0 auto' : 'margin:0 auto';
      image.setAttribute('style', `display:block;width:${layout.width}%;max-width:100%;height:auto;${marginStyle}`);
    }
  });
  for (const element of body.querySelectorAll('[data-math], [data-mermaid]')) jobs.push(async () => {
    const kind = element.hasAttribute('data-mermaid') ? 'mermaid' : element.tagName === 'SPAN' ? 'math_inline' : 'math_block';
    const value = element.getAttribute(kind === 'mermaid' ? 'data-mermaid' : 'data-math');
    const key = graphicKey(kind, value);
    if (!graphics.has(key)) graphics.set(key, await rasterSvg(await renderMarkup(kind, value), kind === 'math_inline'));
    const graphic = graphics.get(key);
    const image = document.createElement('img'); image.src = graphic.dataUrl;
    image.width = graphic.width; image.height = graphic.height;
    image.alt = kind === 'mermaid' ? '图表' : value; image.className = 'export-graphic';
    element.replaceChildren(image);
    element.removeAttribute('data-math'); element.removeAttribute('data-mermaid');
  });
  const codeElements = [...body.querySelectorAll('pre:not(.html-pre-block) > code')];
  if (codeElements.length) await prepareCodeHighlighting();
  const codeBlockNodes = [];
  parsed.doc.descendants(node => {
    if (node.type.name === 'code_block') codeBlockNodes.push(node);
  });
  for (let cIdx = 0; cIdx < codeBlockNodes.length; cIdx++) {
    await prepBudget.maybeYield();
    const node = codeBlockNodes[cIdx];
    if (codeElements[cIdx]) colorCode(codeElements[cIdx], node.textContent, node.attrs.params, colors);
  }
  for (let index = 0; index < jobs.length; index++) {
    signal?.throwIfAborted();
    await prepBudget.maybeYield();
    onProgress(index + 1, jobs.length);
    await jobs[index]();
  }
  signal?.throwIfAborted();
  if ([...missingImages.keys()].some(path => allowMissingImages !== true && !allowMissingImages?.has?.(path))) {
    const issues = [...missingImages.values()];
    const details = issues.slice(0, 8).map((issue, index) => `${index + 1}. ${issue.displayPath}\n${issue.message}`).join('\n');
    const remaining = issues.length > 8 ? `\n另有 ${issues.length - 8} 张，继续导出后在原位置保留缺图说明。` : '';
    const error = new Error(`${issues.length} 张图片无法读取：\n${details}${remaining}\n\n选择“继续导出”将保留有效图片，并在缺图位置注明原引用。`);
    error.name = 'ImageExportError'; error.issues = issues;
    throw error;
  }
  for (const link of body.querySelectorAll('a')) link.setAttribute('rel', 'noopener noreferrer');
  const titleElement = document.createElement('span'); titleElement.textContent = title;
  const sanitized = DOMPurify.sanitize(body.innerHTML, { ADD_DATA_URI_TAGS: ['img'], FORBID_TAGS: ['script', 'iframe', 'object', 'embed'], FORBID_ATTR: ['contenteditable', 'onclick', 'onload'] });
  const rootStyle = typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  const customFonts = rootStyle ? [
    rootStyle.getPropertyValue('--reading-font').trim() && `body{font-family:${rootStyle.getPropertyValue('--reading-font').trim()}}`,
    rootStyle.getPropertyValue('--heading-font').trim() && `h1,h2,h3,h4,h5,h6,.document-toc-list{font-family:${rootStyle.getPropertyValue('--heading-font').trim()}}`,
    rootStyle.getPropertyValue('--table-font').trim() && `table,.front-matter-properties{font-family:${rootStyle.getPropertyValue('--table-font').trim()}}`,
    rootStyle.getPropertyValue('--quote-font').trim() && `blockquote{font-family:${rootStyle.getPropertyValue('--quote-font').trim()}}`,
    rootStyle.getPropertyValue('--code-font').trim() && `pre,code{font-family:${rootStyle.getPropertyValue('--code-font').trim()}}`,
  ].filter(Boolean).join('') : '';
  const pageCss = buildExportPageCss(pageOptions);
  const policy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>${titleElement.innerHTML}</title><style>${pageCss}${exportBaseCss}${navigationCss}${noteCss}${customFonts}</style></head><body><main>${sanitized}</main></body></html>`;
  const interactiveHtml = buildInteractiveHtmlDocument({ title, sanitized, headings, pageCss, customFonts, highlights: resolvedHighlights });
  return { title, doc: parsed.doc, html, interactiveHtml, images, missingImages, graphics, colors, typography, pageOptions, highlights: resolvedHighlights };
}

function escapeExportHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildInteractiveHtmlDocument(snapshot) {
  const { title = '文档', sanitized = '', headings = [], pageCss = '', customFonts = '', highlights = [] } = snapshot;
  const escapedTitle = escapeExportHtml(title);
  const tocItemsHtml = headings.map(h => {
    const indent = Math.max(0, Math.min(4, (h.level || 1) - 1)) * 12;
    return `<a class="ink-reader-toc-link" href="#${escapeExportHtml(h.id)}" data-toc-text="${escapeExportHtml((h.text || '').toLowerCase())}" style="padding-left:${10 + indent}px">${escapeExportHtml(h.text || '未命名章节')}</a>`;
  }).join('');
  const hasToc = headings.length > 0;
  const hlList = Array.isArray(highlights) ? highlights : [];
  const hasHighlights = hlList.length > 0 || /class="[^"]*\breading-highlight\b/.test(sanitized);
  const hlCount = hlList.length || (sanitized.match(/class="[^"]*\breading-highlight\b/g) || []).length;
  const hlToolbarHtml = hasHighlights
    ? `<span class="ink-reader-hl-bar" id="ink-reader-hl-bar" role="group" aria-label="高亮与批注导览"><select id="ink-hl-color-filter" class="ink-reader-select" aria-label="按颜色筛选高亮"><option value="all">全部高亮 (${hlCount})</option><option value="yellow">暖黄</option><option value="green">草绿</option><option value="blue">晴蓝</option><option value="pink">樱粉</option><option value="orange">落日橙</option></select><button type="button" class="ink-reader-btn" id="ink-hl-prev" title="上一处高亮">↑高亮</button><button type="button" class="ink-reader-btn" id="ink-hl-next" title="下一处高亮">↓高亮</button><span id="ink-hl-stat" class="ink-reader-hl-stat">0/${hlCount}</span></span>`
    : '';
  const readerCss = `
:root[data-reader-theme="paper"]{--rb:#fbfbf9;--rt:#2d3a34;--rs:#f3f6f3;--rbd:#dce4df;--rac:#2a6b52;--rm:#687870}
:root[data-reader-theme="sepia"]{--rb:#f7f2e7;--rt:#3b3228;--rs:#efe7d6;--rbd:#dfd3bc;--rac:#7d532d;--rm:#786a58}
:root[data-reader-theme="dark"]{--rb:#181d1b;--rt:#dce4df;--rs:#202724;--rbd:#2f3a35;--rac:#6bc4a2;--rm:#93a39b}
html{background:var(--rb,#fbfbf9);color:var(--rt,#2d3a34);scroll-behavior:smooth}
body{background:var(--rb,#fbfbf9);color:var(--rt,#2d3a34);margin:0;padding:0;transition:background .18s,color .18s}
.ink-reader-bar{position:sticky;top:0;z-index:30;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 20px;background:var(--rs,#f3f6f3);border-bottom:1px solid var(--rbd,#dce4df);font-family:system-ui,'Microsoft YaHei',sans-serif;font-size:13px;flex-wrap:wrap}
.ink-reader-bar-left,.ink-reader-bar-right,.ink-reader-hl-bar{display:flex;align-items:center;gap:6px}
.ink-reader-title{font-weight:600;max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ink-reader-btn,.ink-reader-select{border:1px solid var(--rbd,#dce4df);background:var(--rb,#fff);color:var(--rt,#2d3a34);border-radius:5px;padding:4px 9px;font-size:12px;cursor:pointer}
.ink-reader-btn[aria-pressed="true"]{border-color:var(--rac,#2a6b52);color:var(--rac,#2a6b52);font-weight:600}
.ink-reader-hl-stat{font-size:11px;opacity:.8;min-width:34px;text-align:center}
.ink-reader-search{border:1px solid var(--rbd,#dce4df);background:var(--rb,#fff);color:var(--rt,#2d3a34);border-radius:5px;padding:4px 9px;font-size:12px;width:160px}
.ink-reader-shell{display:flex;align-items:flex-start;max-width:1200px;margin:0 auto}
.ink-reader-toc{position:sticky;top:49px;width:250px;max-height:calc(100vh - 52px);overflow:auto;padding:16px 12px 32px;border-right:1px solid var(--rbd,#dce4df);flex-shrink:0;font-family:system-ui,'Microsoft YaHei',sans-serif}
.ink-reader-toc[hidden]{display:none}
.ink-reader-toc-filter{width:100%;box-sizing:border-box;margin-bottom:10px;padding:5px 8px;border:1px solid var(--rbd,#dce4df);border-radius:4px;background:var(--rb,#fff);color:var(--rt,#2d3a34);font-size:12px}
.ink-reader-toc-link{display:block;padding:5px 8px;border-radius:4px;color:var(--rt,#2d3a34);text-decoration:none;font-size:12.5px;line-height:1.45;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ink-reader-toc-link:hover{background:rgba(127,150,138,.12);color:var(--rac,#2a6b52)}
.ink-reader-main{flex:1;min-width:0;max-width:780px;margin:0 auto;padding:36px 40px 96px}
:root[data-reader-theme="dark"] pre{background:#232b28;border-color:#33403a;color:#dce4df}
:root[data-reader-theme="dark"] code{background:#26302c;color:#dce4df}
:root[data-reader-theme="dark"] th{background:#242d29}
:root[data-reader-theme="dark"] td,:root[data-reader-theme="dark"] th{border-color:#34403b}
:root[data-reader-theme="dark"] blockquote{color:#b6c6be;border-left-color:#538c75}
mark.ink-search-hit{background:#ffe57f;color:#1e2421;padding:0 2px;border-radius:2px}
mark.reading-highlight{cursor:pointer;transition:outline .15s,opacity .15s}
mark.reading-highlight[data-highlight-note]{border-bottom:1.5px dashed var(--rac,#2a6b52)}
mark.reading-highlight.ink-hl-active{outline:2px solid var(--rac,#2a6b52);outline-offset:1px}
mark.reading-highlight.ink-hl-dimmed{background-color:transparent!important;border-bottom-color:transparent!important}
.ink-hl-note-popover{position:fixed;z-index:60;max-width:320px;padding:10px 14px;border-radius:8px;background:var(--rs,#f3f6f3);color:var(--rt,#2d3a34);border:1px solid var(--rbd,#dce4df);box-shadow:0 8px 24px rgba(0,0,0,.14);font-family:system-ui,'Microsoft YaHei',sans-serif;font-size:12.5px;line-height:1.55}
.ink-hl-note-popover[hidden]{display:none}
.ink-hl-note-popover-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:600;margin-bottom:4px;color:var(--rac,#2a6b52)}
.ink-hl-note-popover-close{border:none;background:transparent;color:var(--rm,#687870);cursor:pointer;font-size:13px;padding:0 4px}
@media (max-width:860px){.ink-reader-toc{display:none!important}.ink-reader-main{padding:22px 18px 64px}}
@media print{.ink-reader-bar,.ink-reader-toc,.ink-hl-note-popover{display:none!important}.ink-reader-shell{display:block;max-width:none}.ink-reader-main{max-width:none;padding:0}}`;

  const readerScript = `(function(){
var root=document.documentElement;
var toc=document.getElementById('ink-reader-toc');
var tocBtn=document.getElementById('ink-toc-toggle');
if(tocBtn&&toc){tocBtn.addEventListener('click',function(){var next=!toc.hidden;toc.hidden=next;tocBtn.setAttribute('aria-pressed',String(!next));});}
document.querySelectorAll('[data-theme-pick]').forEach(function(btn){
  btn.addEventListener('click',function(){
    var t=btn.getAttribute('data-theme-pick');
    root.setAttribute('data-reader-theme',t);
    document.querySelectorAll('[data-theme-pick]').forEach(function(b){b.setAttribute('aria-pressed',String(b===btn));});
  });
});
var filter=document.getElementById('ink-toc-filter');
if(filter){filter.addEventListener('input',function(){
  var q=filter.value.trim().toLowerCase();
  document.querySelectorAll('.ink-reader-toc-link').forEach(function(a){
    var txt=a.getAttribute('data-toc-text')||'';
    a.style.display=(!q||txt.indexOf(q)>=0)?'':'none';
  });
});}
var searchInput=document.getElementById('ink-doc-search');
var searchStat=document.getElementById('ink-doc-search-stat');
var mainEl=document.getElementById('ink-reader-content');
function clearMarks(){
  mainEl.querySelectorAll('mark.ink-search-hit').forEach(function(m){
    var p=m.parentNode;p.replaceChild(document.createTextNode(m.textContent),m);p.normalize();
  });
}
if(searchInput&&mainEl){
  searchInput.addEventListener('input',function(){
    clearMarks();
    var q=searchInput.value.trim();
    if(!q){if(searchStat)searchStat.textContent='';return;}
    var ql=q.toLowerCase(),hits=0,first=null;
    var walker=document.createTreeWalker(mainEl,NodeFilter.SHOW_TEXT,null);
    var nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
    nodes.forEach(function(node){
      if(!node.parentElement||node.parentElement.closest('script,style'))return;
      var val=node.nodeValue,idx=val.toLowerCase().indexOf(ql);
      if(idx<0)return;
      var frag=document.createDocumentFragment(),pos=0;
      while(idx>=0){
        if(idx>pos)frag.appendChild(document.createTextNode(val.slice(pos,idx)));
        var mk=document.createElement('mark');mk.className='ink-search-hit';mk.textContent=val.slice(idx,idx+q.length);
        if(!first)first=mk;hits++;frag.appendChild(mk);
        pos=idx+q.length;idx=val.toLowerCase().indexOf(ql,pos);
      }
      if(pos<val.length)frag.appendChild(document.createTextNode(val.slice(pos)));
      node.parentNode.replaceChild(frag,node);
    });
    if(searchStat)searchStat.textContent=hits+' 处';
    if(first)first.scrollIntoView({block:'center',behavior:'smooth'});
  });
}
var hlColorFilter=document.getElementById('ink-hl-color-filter');
var hlPrevBtn=document.getElementById('ink-hl-prev');
var hlNextBtn=document.getElementById('ink-hl-next');
var hlStat=document.getElementById('ink-hl-stat');
var notePopover=document.getElementById('ink-hl-note-popover');
var notePopoverBody=document.getElementById('ink-hl-note-popover-body');
var notePopoverClose=document.getElementById('ink-hl-note-popover-close');
var activeHlIndex=-1;
function getVisibleHighlights(){
  if(!mainEl)return[];
  var c=hlColorFilter?hlColorFilter.value:'all';
  var all=Array.prototype.slice.call(mainEl.querySelectorAll('mark.reading-highlight'));
  all.forEach(function(m){
    var mc=m.getAttribute('data-highlight-color')||'yellow';
    var dim=(c!=='all'&&mc!==c);
    m.classList.toggle('ink-hl-dimmed',dim);
  });
  return all.filter(function(m){return!m.classList.contains('ink-hl-dimmed');});
}
function showNoteForMark(mk){
  if(!notePopover||!notePopoverBody)return;
  var note=mk?mk.getAttribute('data-highlight-note'):'';
  if(!note){notePopover.hidden=true;return;}
  notePopoverBody.textContent=note;
  notePopover.hidden=false;
  var rect=mk.getBoundingClientRect();
  var top=Math.min(window.innerHeight-90,Math.max(56,rect.bottom+8));
  var left=Math.min(window.innerWidth-330,Math.max(12,rect.left));
  notePopover.style.top=Math.round(top)+'px';
  notePopover.style.left=Math.round(left)+'px';
}
function stepHighlight(dir){
  var list=getVisibleHighlights();
  if(!list.length){if(hlStat)hlStat.textContent='0/0';return;}
  activeHlIndex=(activeHlIndex+dir+list.length)%list.length;
  Array.prototype.forEach.call(mainEl.querySelectorAll('mark.reading-highlight'),function(m){m.classList.remove('ink-hl-active');});
  var target=list[activeHlIndex];
  target.classList.add('ink-hl-active');
  if(hlStat)hlStat.textContent=(activeHlIndex+1)+'/'+list.length;
  target.scrollIntoView({block:'center',behavior:'smooth'});
  showNoteForMark(target);
}
if(hlColorFilter){hlColorFilter.addEventListener('change',function(){activeHlIndex=-1;var list=getVisibleHighlights();if(hlStat)hlStat.textContent='0/'+list.length;if(notePopover)notePopover.hidden=true;});}
if(hlPrevBtn){hlPrevBtn.addEventListener('click',function(){stepHighlight(-1);});}
if(hlNextBtn){hlNextBtn.addEventListener('click',function(){stepHighlight(1);});}
if(notePopoverClose&&notePopover){notePopoverClose.addEventListener('click',function(){notePopover.hidden=true;});}
if(mainEl){
  mainEl.addEventListener('click',function(e){
    var mk=e.target&&e.target.closest?e.target.closest('mark.reading-highlight'):null;
    if(!mk)return;
    var list=getVisibleHighlights();
    var idx=list.indexOf(mk);
    if(idx>=0){
      activeHlIndex=idx;
      Array.prototype.forEach.call(mainEl.querySelectorAll('mark.reading-highlight'),function(m){m.classList.remove('ink-hl-active');});
      mk.classList.add('ink-hl-active');
      if(hlStat)hlStat.textContent=(idx+1)+'/'+list.length;
    }
    showNoteForMark(mk);
  });
}
})();`;

  const policy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";
  return `<!doctype html><html lang="zh-CN" data-reader-theme="paper"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>${escapedTitle}</title><style>${pageCss}${exportBaseCss}${navigationCss}${noteCss}${customFonts}${readerCss}</style></head><body><header class="ink-reader-bar"><div class="ink-reader-bar-left">${hasToc ? '<button type="button" class="ink-reader-btn" id="ink-toc-toggle" aria-pressed="true">目录</button>' : ''}<span class="ink-reader-title">${escapedTitle}</span></div><div class="ink-reader-bar-right">${hlToolbarHtml}<input type="search" id="ink-doc-search" class="ink-reader-search" placeholder="页内检索…" aria-label="页内检索"><span id="ink-doc-search-stat" style="font-size:11px;opacity:.75"></span><button type="button" class="ink-reader-btn" data-theme-pick="paper" aria-pressed="true">素白</button><button type="button" class="ink-reader-btn" data-theme-pick="sepia" aria-pressed="false">暖宣</button><button type="button" class="ink-reader-btn" data-theme-pick="dark" aria-pressed="false">夜读</button></div></header><div class="ink-reader-shell">${hasToc ? `<aside class="ink-reader-toc" id="ink-reader-toc" aria-label="章节目录"><input type="search" id="ink-toc-filter" class="ink-reader-toc-filter" placeholder="筛选章节…" aria-label="筛选章节">${tocItemsHtml}</aside>` : ''}<main class="ink-reader-main" id="ink-reader-content">${sanitized}</main></div><div class="ink-hl-note-popover" id="ink-hl-note-popover" role="dialog" aria-label="审阅批注详情" hidden><div class="ink-hl-note-popover-head"><span>审阅批注</span><button type="button" class="ink-hl-note-popover-close" id="ink-hl-note-popover-close" aria-label="关闭批注">✕</button></div><div id="ink-hl-note-popover-body"></div></div><script>${readerScript}</script></body></html>`;
}

export async function createWord(snapshot, wordOptions = {}) {
  const signal = wordOptions?.signal || snapshot?.signal || null;
  const wordBudget = createCooperativeBudget(signal, wordOptions?.sliceMs ?? 12, wordOptions?.onYield);
  signal?.throwIfAborted?.();
  const { Document, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell, Packer, HeadingLevel, WidthType, AlignmentType, BorderStyle, LevelFormat, ExternalHyperlink, InternalHyperlink, Bookmark, PageBreak, TableLayoutType } = await import('docx');
  const bodyType = { font: 'Literata', eastAsia: 'SimSun', fontSize: 18, lineHeight: 2.05, marginTop: 18, marginBottom: 18, color: '303831', ...snapshot.typography?.body };
  const headingTypes = Array.from({ length: 6 }, (_, index) => {
    const ratio = [1.65, 1.25, 1.1, 1, .9, .85][index];
    return { ...bodyType, fontSize: bodyType.fontSize * ratio, lineHeight: 1.6, marginTop: bodyType.fontSize * 1.5, marginBottom: bodyType.fontSize * .7, bold: true, ...snapshot.typography?.headings?.[index + 1] };
  });
  const wordStyle = style => ({
    run: { font: { ascii: style.font, hAnsi: style.font, eastAsia: style.eastAsia || style.font, cs: style.font }, size: Math.round(style.fontSize * 1.5), color: style.color, bold: !!style.bold },
    paragraph: { spacing: { before: Math.round(style.marginTop * 15), after: Math.round(style.marginBottom * 15), line: Math.round(style.lineHeight * 240), lineRule: 'auto' } },
  });
  const bodyStyle = wordStyle(bodyType);
  const tableType = { ...bodyType, fontSize: bodyType.fontSize * .82, lineHeight: 1.85, marginTop: 0, marginBottom: 0, ...snapshot.typography?.table };
  const quoteType = { ...bodyType, fontSize: Math.max(14, bodyType.fontSize * .92), color: '405766', ...snapshot.typography?.quote };
  const codeType = { ...bodyType, font: 'Consolas', fontSize: 13, lineHeight: 1.65, ...snapshot.typography?.code };
  const paragraphStyles = [
    { id: 'Normal', name: 'Normal', quickFormat: true, ...bodyStyle },
    { id: 'InkletTable', name: 'Inklet Table', basedOn: 'Normal', ...wordStyle(tableType) },
    { id: 'InkletTableHeader', name: 'Inklet Table Header', basedOn: 'InkletTable', run: { bold: true } },
    { id: 'InkletQuote', name: 'Inklet Quote', basedOn: 'Normal', ...wordStyle(quoteType) },
    ...headingTypes.map((style, index) => ({ id: 'Heading' + (index + 1), name: 'Heading ' + (index + 1), basedOn: 'Normal', next: 'Normal', quickFormat: true, ...wordStyle(style), paragraph: { ...wordStyle(style).paragraph, outlineLevel: index, keepNext: true, keepLines: true } })),
  ];
  const headings = documentHeadings(snapshot.doc);
  const headingIds = new Map(headings.map(heading => [snapshot.doc.nodeAt(heading.position), heading.id]));
  const anchorIds = new Map(documentAnchors(snapshot.doc).map((anchor, index) => [anchor.id, 'inklet_anchor_' + (index + 1)]));
  let hasCode = false;
  snapshot.doc.descendants(node => { if (node.type.name === 'code_block') hasCode = true; });
  if (hasCode) await prepareCodeHighlighting();
  const imageRun = (asset, maxWidth = 9866 / 15) => {
    if (!asset) throw new Error('Word 图片资源缺失。');
    const ratio = Math.min(1, maxWidth / asset.width, 780 / asset.height);
    return new ImageRun({ type: 'png', data: bytesFromBase64(asset.data), transformation: { width: Math.max(1, Math.round(asset.width * ratio)), height: Math.max(1, Math.round(asset.height * ratio)) } });
  };
  const plainRuns = (value, options = {}) => String(value).split('\n').flatMap((line, index) => [
    ...(index ? [new TextRun({ ...options, break: 1 })] : []),
    ...(line ? [new TextRun({ ...options, text: line })] : []),
  ]);
  const cssColorToDocxHex = raw => {
    const val = String(raw || '').trim().toLowerCase();
    if (!val) return null;
    if (/^#[0-9a-f]{6}$/i.test(val)) return val.slice(1).toUpperCase();
    if (/^#[0-9a-f]{3}$/i.test(val)) return (val[1] + val[1] + val[2] + val[2] + val[3] + val[3]).toUpperCase();
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(val);
    if (rgb) {
      return [rgb[1], rgb[2], rgb[3]].map(n => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')).join('').toUpperCase();
    }
    const named = { red: 'DC2626', crimson: 'DC143C', darkred: '8B0000', green: '16A34A', darkgreen: '166534', blue: '2563EB', navy: '1E3A8A', orange: 'EA580C', purple: '7E22CE', gray: '6B7280', grey: '6B7280', black: '000000', white: 'FFFFFF', yellow: 'FEF08A' };
    return named[val] || null;
  };
  const applyHtmlInlineMarkToDocxOptions = (mark, opts) => {
    const tag = mark.attrs?.tag || 'span';
    if (tag === 'b' || tag === 'strong') opts.bold = true;
    else if (tag === 'i' || tag === 'em') opts.italics = true;
    else if (tag === 's' || tag === 'del' || tag === 'strike') opts.strike = true;
    else if (tag === 'u' || tag === 'ins') opts.underline = {};
    else if (tag === 'sub') opts.subScript = true;
    else if (tag === 'sup') opts.superScript = true;
    else if (tag === 'kbd') opts.font = codeType.font;
    else if (tag === 'mark' && !opts.shading) opts.shading = { fill: 'FEF08A' };
    const styleStr = String(mark.attrs?.style || '');
    for (const part of styleStr.split(';')) {
      const colon = part.indexOf(':');
      if (colon <= 0) continue;
      const k = part.slice(0, colon).trim().toLowerCase();
      const v = part.slice(colon + 1).trim();
      if (k === 'color') {
        const hex = cssColorToDocxHex(v);
        if (hex) opts.color = hex;
      } else if (k === 'background-color' || k === 'background') {
        const hex = cssColorToDocxHex(v);
        if (hex) opts.shading = { fill: hex };
      } else if (k === 'font-weight' && /^(?:bold|bolder|[6-9]00)$/i.test(v)) {
        opts.bold = true;
      } else if (k === 'font-style' && /^(?:italic|oblique)$/i.test(v)) {
        opts.italics = true;
      } else if ((k === 'text-decoration' || k === 'text-decoration-line') && /underline/i.test(v)) {
        opts.underline = {};
      } else if ((k === 'text-decoration' || k === 'text-decoration-line') && /line-through/i.test(v)) {
        opts.strike = true;
      }
    }
  };
  const inline = (node, maxWidth, nodeStartPos = null, defaultRunOptions = null) => {
    const runs = [];
    const emitTextWithNewlines = (opts, str) => {
      if (!str.includes('\n')) return [new TextRun({ ...opts, text: str })];
      const out = [];
      str.split('\n').forEach((line, idx) => {
        if (idx > 0) out.push(new TextRun({ ...opts, break: 1 }));
        if (line) out.push(new TextRun({ ...opts, text: line }));
      });
      return out;
    };
    node.forEach((child, childOffset) => {
      if (child.isText) {
        const baseOptions = defaultRunOptions ? { ...defaultRunOptions } : {};
        for (const mark of child.marks) {
          if (mark.type.name === 'strong') baseOptions.bold = true;
          if (mark.type.name === 'em') baseOptions.italics = true;
          if (mark.type.name === 'strike') baseOptions.strike = true;
          if (mark.type.name === 'code') { baseOptions.font = codeType.font; }
          if (mark.type.name === 'html_inline') applyHtmlInlineMarkToDocxOptions(mark, baseOptions);
        }
        const textVal = child.text || '';
        const absStart = Number.isInteger(nodeStartPos) ? nodeStartPos + 1 + childOffset : -1;
        const absEnd = absStart >= 0 ? absStart + textVal.length : -1;
        const includeHl = snapshot.pageOptions?.includeHighlights !== false;
        const overlapping = (includeHl && absStart >= 0 && Array.isArray(snapshot.highlights) && snapshot.highlights.length)
          ? snapshot.highlights.filter(h => h.proseFrom < absEnd && h.proseTo > absStart).sort((a, b) => a.proseFrom - b.proseFrom)
          : [];
        const textRuns = [];
        if (!overlapping.length) {
          textRuns.push(...emitTextWithNewlines(baseOptions, textVal));
        } else {
          let cursor = 0;
          for (const hl of overlapping) {
            const relFrom = Math.max(cursor, hl.proseFrom - absStart);
            const relTo = Math.min(textVal.length, hl.proseTo - absStart);
            if (relFrom > cursor) textRuns.push(...emitTextWithNewlines(baseOptions, textVal.slice(cursor, relFrom)));
            if (relTo > relFrom) {
              textRuns.push(...emitTextWithNewlines({
                ...baseOptions,
                shading: { fill: highlightFillHex(hl.color, hl.opacity) },
              }, textVal.slice(relFrom, relTo)));
              cursor = relTo;
            }
          }
          if (cursor < textVal.length) textRuns.push(...emitTextWithNewlines(baseOptions, textVal.slice(cursor)));
        }
        const link = child.marks.find(mark => mark.type.name === 'link');
        let anchor;
        if (link?.attrs.href.startsWith('#')) { try { anchor = anchorIds.get(decodeURIComponent(link.attrs.href.slice(1))); } catch {} }
        if (anchor) runs.push(new InternalHyperlink({ anchor, children: textRuns }));
        else if (link) runs.push(new ExternalHyperlink({ link: link.attrs.href, children: textRuns }));
        else runs.push(...textRuns);
      } else if (child.type.name === 'hard_break') runs.push(new TextRun({ break: 1 }));
      else if (child.type.name === 'html_anchor_inline') runs.push(new Bookmark({ id: anchorIds.get(child.attrs.id), children: [] }));
      else if (child.type.name === 'image') {
        const issue = snapshot.missingImages?.get(child.attrs.src);
        runs.push(isImagePlaceholder(child.attrs.src) ? new TextRun({ text: missingImageText(child.attrs.src, child.attrs.alt), italics: true }) : issue ? new TextRun({ text: missingImageText(issue.displayPath, child.attrs.alt), italics: true }) : imageRun(snapshot.images.get(child.attrs.src), maxWidth));
      }
      else if (child.type.name === 'math_inline') runs.push(imageRun(snapshot.graphics.get(graphicKey('math_inline', child.attrs.tex)), maxWidth));
    });
    return runs;
  };
  const numberings = [];
  let listIndex = 0;
  let processedBlocks = 0;
  const blocks = async (container, context = {}, basePos = 0) => {
    const output = [];
    const childList = [];
    container.forEach((node, nodeOffset) => {
      childList.push({ node, nodeOffset });
    });
    for (let idx = 0; idx < childList.length; idx++) {
      const { node, nodeOffset } = childList[idx];
      if ((++processedBlocks & 31) === 0) await wordBudget.maybeYield();
      const nodePos = basePos + nodeOffset;
      const kind = node.type.name;
      if (kind === 'html_comment') continue;
      if (kind === 'html_block') {
        if (node.attrs.pageBreakBefore && output.length) output.push(new Paragraph({ children: [new PageBreak()] }));
        output.push(...await blocks(node, { ...context, textAlign: node.attrs.textAlign || context.textAlign }, nodePos + 1));
        if (node.attrs.pageBreakAfter) output.push(new Paragraph({ children: [new PageBreak()], spacing: { before: 0, after: 0 } }));
      } else if (kind === 'html_anchor') {
        output.push(new Paragraph({ children: [new Bookmark({ id: anchorIds.get(node.attrs.id), children: [] })], spacing: { before: 0, after: 0, line: 1 } }));
      } else if (kind === 'paragraph' || kind === 'heading') {
        const maxWidth = Math.max(1, (context.width || 9866 / 15) - (context.indent || 0) / 15 - (context.list ? 32 * ((context.depth || 0) + 1) : 0));
        const options = { children: inline(node, maxWidth, nodePos) };
        if (context.cell) options.style = context.header ? 'InkletTableHeader' : 'InkletTable';
        else if (context.quote) options.style = 'InkletQuote';
        if (headingIds.has(node)) options.children = [new Bookmark({ id: headingIds.get(node), children: options.children })];
        if (node.childCount === 1 && node.firstChild.type.name === 'image') options.alignment = AlignmentType.CENTER;
        const alignment = textAlignment(node.attrs.textAlign || context.textAlign);
        if (alignment) options.alignment = { left: AlignmentType.LEFT, center: AlignmentType.CENTER, right: AlignmentType.RIGHT, justify: AlignmentType.JUSTIFIED, start: AlignmentType.LEFT, end: AlignmentType.RIGHT }[alignment];
        if (kind === 'heading') { options.heading = HeadingLevel['HEADING_' + node.attrs.level]; options.keepNext = true; }
        if (context.indent) options.indent = { left: context.indent };
        let itemContext = context;
        if (itemContext.list) { options.numbering = { reference: itemContext.list, level: Math.min(itemContext.depth || 0, 8) }; options.spacing = { before: Math.round(bodyType.fontSize * .25 * 15), after: Math.round(bodyType.fontSize * .25 * 15), line: Math.round(bodyType.lineHeight * 240) }; itemContext = { ...itemContext, list: null }; }
        output.push(new Paragraph(options));
      } else if (kind === 'toc') {
        const firstLevel = Math.min(6, ...headings.map(heading => heading.level));
        for (const heading of headings) output.push(new Paragraph({
          children: [new InternalHyperlink({ anchor: heading.id, children: [new TextRun({ text: heading.text, style: 'Hyperlink' })] })],
          indent: { left: Math.max(0, heading.level - firstLevel) * 240 }, spacing: { after: 100, line: 300 },
        }));
      } else if (kind === 'page_break') {
        output.push(new Paragraph({ children: [new PageBreak()], spacing: { after: 0, before: 0 } }));
      } else if (kind === 'code_block') {
        await wordBudget.maybeYield();
        const runs = [];
        const palette = codePalette(node.attrs.params, snapshot.colors);
        let offset = 0;
        const add = (text, color) => {
          const lines = text.split('\n');
          lines.forEach((line, index) => {
            if (index) runs.push(new TextRun({ break: 1 }));
            if (line) runs.push(new TextRun({ text: line, font: codeType.font, size: Math.round(codeType.fontSize * 1.5), color: color?.slice(1) }));
          });
        };
        for (const span of codeSpans(node.textContent, node.attrs.params)) {
          if (span.from > offset) add(node.textContent.slice(offset, span.from));
          if (span.className !== 'ansi-escape-seq') {
            add(node.textContent.slice(span.from, span.to), colorForClass(span.className, palette));
          }
          offset = span.to;
        }
        add(node.textContent.slice(offset));
        output.push(new Paragraph({ children: runs, shading: { fill: 'F3F6F2' }, ...wordStyle(codeType).paragraph }));
      } else if (kind === 'html_pre') {
        await wordBudget.maybeYield();
        let fillHex = 'F8FAFC';
        let leftBorderColor = null;
        for (const part of String(node.attrs.style || '').split(';')) {
          const colon = part.indexOf(':');
          if (colon <= 0) continue;
          const k = part.slice(0, colon).trim().toLowerCase();
          const v = part.slice(colon + 1).trim();
          if (k === 'background-color' || k === 'background') {
            const hex = cssColorToDocxHex(v);
            if (hex) fillHex = hex;
          } else if (k === 'border-left') {
            const colorMatch = /(#[0-9a-f]{3,6}|rgba?\([^)]+\)|[a-z]+)\s*$/i.exec(v);
            if (colorMatch) leftBorderColor = cssColorToDocxHex(colorMatch[1]);
          }
        }
        const preRuns = inline(node, context.width || 9866 / 15, nodePos, { font: codeType.font, size: Math.round(codeType.fontSize * 1.5), color: '1E293B' });
        output.push(new Paragraph({
          children: preRuns,
          shading: { fill: fillHex },
          ...(leftBorderColor ? { border: { left: { style: BorderStyle.SINGLE, size: 18, space: 8, color: leftBorderColor } } } : {}),
          ...wordStyle(codeType).paragraph,
        }));
      } else if (kind === 'math_block' || kind === 'mermaid') {
        output.push(new Paragraph({ children: [imageRun(snapshot.graphics.get(graphicKey(kind, kind === 'mermaid' ? node.attrs.code : node.attrs.tex)), context.width)], alignment: AlignmentType.CENTER, spacing: { before: 200, after: 200 } }));
      } else if (kind === 'front_matter') {
        const border = { style: BorderStyle.SINGLE, size: 4, color: 'BDCEBF' };
        const rows = node.attrs.entries.map(entry => new TableRow({ children: [
          new TableCell({ children: [new Paragraph({ style: 'InkletTableHeader', children: plainRuns(entry.key, { bold: true }) })], shading: { fill: 'EEF3ED' }, margins: { top: 90, bottom: 90, left: 120, right: 120 } }),
          new TableCell({ children: [new Paragraph({ style: 'InkletTable', children: plainRuns(entry.value) })], margins: { top: 90, bottom: 90, left: 120, right: 120 } }),
        ] }));
        output.push(new Table({ rows, columnWidths: [2600, 7266], layout: TableLayoutType.FIXED, width: { size: 100, type: WidthType.PERCENTAGE }, borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border } }));
      } else if (kind === 'table') {
        const measured = tableColumnWidths(node, 658, tableType.fontSize);
        const totalWidth = measured.reduce((sum, width) => sum + width, 0);
        const columnWidths = measured.map(width => Math.round(width / totalWidth * 9866));
        const map = TableMap.get(node);
        const rows = [];
        const rowEntries = [];
        node.forEach((row, rowOffset) => rowEntries.push({ row, rowOffset }));
        for (const { row, rowOffset } of rowEntries) {
          await wordBudget.maybeYield();
          const children = [];
          const cellEntries = [];
          row.forEach((cell, cellOffset) => cellEntries.push({ cell, cellOffset }));
          for (const { cell, cellOffset } of cellEntries) {
            const cellPos = nodePos + 1 + rowOffset + 1 + cellOffset;
            const rectangle = map.findCell(rowOffset + cellOffset + 1);
            const width = Math.max(1, (columnWidths.slice(rectangle.left, rectangle.right).reduce((sum, size) => sum + size, 0) - 240) / 15);
            children.push(new TableCell({ children: await blocks(cell, { cell: true, header: cell.type.name === 'table_header', textAlign: cell.attrs.textAlign, width }, cellPos + 1), columnSpan: cell.attrs.colspan, rowSpan: cell.attrs.rowspan, shading: cell.type.name === 'table_header' ? { fill: 'EEF3ED' } : undefined, margins: { top: 90, bottom: 90, left: 120, right: 120 } }));
          }
          rows.push(new TableRow({ children, tableHeader: row.content.content.every(cell => cell.type.name === 'table_header') }));
        }
        const border = { style: BorderStyle.SINGLE, size: 4, color: 'BDCEBF' };
        output.push(new Table({ rows, columnWidths, layout: TableLayoutType.FIXED, width: { size: 100, type: WidthType.PERCENTAGE }, borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border } }));
      } else if (kind === 'bullet_list' || kind === 'ordered_list') {
        const reference = 'list-' + ++listIndex;
        numberings.push({ reference, levels: Array.from({ length: 9 }, (_, level) => ({ level, format: kind === 'bullet_list' ? LevelFormat.BULLET : LevelFormat.DECIMAL, text: kind === 'bullet_list' ? '\u2022' : '%' + (level + 1) + '.', start: node.attrs.order || 1, alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 480 * (level + 1), hanging: 240 } } } })) });
        const listItems = [];
        node.forEach((item, itemOffset) => listItems.push({ item, itemOffset }));
        for (const { item, itemOffset } of listItems) {
          output.push(...await blocks(item, { ...context, list: reference, depth: context.depth || 0 }, nodePos + 1 + itemOffset + 1));
        }
      } else if (kind === 'blockquote') {
        const callout = inspectCalloutNode(node, nodePos);
        if (callout) {
          const paletteMap = {
            note: { border: '3B82F6', fill: 'F4F8FD', titleColor: '1D4ED8' },
            tip: { border: '22C55E', fill: 'F2FBF5', titleColor: '15803D' },
            important: { border: '8B5CF6', fill: 'F7F4FE', titleColor: '6D28D9' },
            warning: { border: 'F59E0B', fill: 'FEF9EF', titleColor: 'B45309' },
            caution: { border: 'EF4444', fill: 'FEF3F3', titleColor: 'B91C1C' },
          };
          const pal = paletteMap[callout.type] || paletteMap.note;
          const borderSpec = {
            left: { style: BorderStyle.SINGLE, size: 24, color: pal.border },
            top: { style: BorderStyle.SINGLE, size: 4, color: pal.border },
            right: { style: BorderStyle.SINGLE, size: 4, color: pal.border },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: pal.border },
          };
          const cellChildren = [
            new Paragraph({
              children: [
                new TextRun({ text: `[${callout.badge}] `, bold: true, color: pal.titleColor }),
                new TextRun({ text: callout.title, bold: true, color: pal.titleColor }),
              ],
              spacing: { after: 100 },
            }),
          ];
          const firstChild = node.firstChild;
          if (firstChild) {
            const firstPos = nodePos + 1;
            const localCut = Math.max(0, callout.markerTo - (firstPos + 1));
            const trimmedContent = [];
            let seen = 0;
            firstChild.forEach(child => {
              const nextSeen = seen + child.nodeSize;
              if (nextSeen > localCut) {
                if (child.isText && seen < localCut) {
                  const rest = (child.text || '').slice(localCut - seen);
                  if (rest) trimmedContent.push(schema.text(rest, child.marks));
                } else {
                  trimmedContent.push(child);
                }
              }
              seen = nextSeen;
            });
            if (trimmedContent.length > 0) {
              const cleanPara = schema.nodes.paragraph.create(firstChild.attrs, trimmedContent);
              cellChildren.push(new Paragraph({
                style: 'InkletQuote',
                children: inline(cleanPara, 9200 / 15, null),
              }));
            }
          }
          let curOffset = firstChild ? firstChild.nodeSize : 0;
          for (let ci = 1; ci < node.childCount; ci++) {
            const extra = node.child(ci);
            const frag = schema.nodes.blockquote.create(null, [extra]);
            cellChildren.push(...await blocks(frag, { ...context, quote: true }, nodePos + 1 + curOffset));
            curOffset += extra.nodeSize;
          }
          output.push(new Table({
            rows: [new TableRow({
              children: [new TableCell({
                children: cellChildren,
                shading: { fill: pal.fill },
                borders: borderSpec,
                margins: { top: 140, bottom: 140, left: 220, right: 180 },
              })],
            })],
            columnWidths: [9866],
            layout: TableLayoutType.FIXED,
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: borderSpec,
          }));
        } else {
          output.push(...await blocks(node, { ...context, quote: true, indent: 480 }, nodePos + 1));
        }
      }
      else if (kind === 'horizontal_rule') output.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'BDCEBF' } } }));
    }
    return output;
  };
  const children = [];
  let hasExplicitToc = false;
  snapshot.doc.descendants(node => { if (node.type.name === 'toc') hasExplicitToc = true; });
  if (snapshot.pageOptions?.autoToc && headings.length > 0 && !hasExplicitToc) {
    children.push(new Paragraph({ children: [new TextRun({ text: '目录', bold: true, size: Math.round(bodyType.fontSize * 1.65) })], spacing: { after: 180 } }));
    const firstLevel = Math.min(6, ...headings.map(heading => heading.level));
    for (const heading of headings) {
      children.push(new Paragraph({
        children: [new InternalHyperlink({ anchor: heading.id, children: [new TextRun({ text: heading.text, style: 'Hyperlink' })] })],
        indent: { left: Math.max(0, heading.level - firstLevel) * 240 },
        spacing: { after: 100, line: 300 },
      }));
    }
  }
  children.push(...await blocks(snapshot.doc));
  if (snapshot.pageOptions?.includeHighlightSummary && Array.isArray(snapshot.highlights) && snapshot.highlights.length > 0) {
    children.push(new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [new TextRun({ text: '高亮与批注汇总索引', bold: true })],
      spacing: { before: 360, after: 180 },
    }));
    const summaryColWidths = [700, 1000, 2000, 3566, 2600];
    const summaryBorder = { style: BorderStyle.SINGLE, size: 4, color: 'BDCEBF' };
    const summaryBorders = { top: summaryBorder, bottom: summaryBorder, left: summaryBorder, right: summaryBorder };
    const headerLabels = ['序号', '颜色', '所在章节', '高亮原文', '审阅批注'];
    const summaryRows = [
      new TableRow({
        tableHeader: true,
        children: headerLabels.map((lbl, cIdx) => new TableCell({
          width: { size: summaryColWidths[cIdx], type: WidthType.DXA },
          shading: { fill: 'EEF3ED' },
          borders: summaryBorders,
          margins: { top: 80, bottom: 80, left: 120, right: 120 },
          children: [new Paragraph({ style: 'InkletTableHeader', children: [new TextRun({ text: lbl, bold: true })] })],
        })),
      }),
    ];
    for (let i = 0; i < snapshot.highlights.length; i++) {
      const hl = snapshot.highlights[i];
      const cells = [
        String(i + 1),
        HIGHLIGHT_COLOR_LABELS[hl.color] || '暖黄',
        hl.sectionTitle || '引言摘录',
        String(hl.quote || '').replace(/\s+/g, ' ').trim(),
        (typeof hl.note === 'string' && hl.note.trim()) ? hl.note.trim() : '—',
      ];
      summaryRows.push(new TableRow({
        children: cells.map((val, cIdx) => new TableCell({
          width: { size: summaryColWidths[cIdx], type: WidthType.DXA },
          borders: summaryBorders,
          margins: { top: 80, bottom: 80, left: 120, right: 120 },
          children: [new Paragraph({ style: 'InkletTable', children: [new TextRun({ text: val })] })],
        })),
      }));
    }
    children.push(new Table({
      rows: summaryRows,
      columnWidths: summaryColWidths,
      layout: TableLayoutType.FIXED,
      width: { size: 100, type: WidthType.PERCENTAGE },
    }));
  }
  await wordBudget.maybeYield();
  const wordPage = resolveWordPageSection(snapshot.pageOptions);
  const document = new Document({ title: snapshot.title, creator: '', description: '',
    styles: { default: { document: bodyStyle }, paragraphStyles },
    numbering: { config: numberings },
    sections: [{ properties: { page: wordPage }, children }],
  });
  return Packer.toBase64String(document);
}