import { EditorState, NodeSelection, Plugin, TextSelection } from 'prosemirror-state';
import { EditorView, Decoration, DecorationSet } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { baseKeymap, toggleMark, setBlockType, wrapIn, chainCommands } from 'prosemirror-commands';
import { wrapInList, splitListItem, sinkListItem, liftListItem } from 'prosemirror-schema-list';
import { tableEditing, columnResizing, goToNextCell, addRowBefore, addRowAfter, addColumnBefore, addColumnAfter, deleteRow, deleteColumn, deleteTable, TableMap, CellSelection } from 'prosemirror-tables';
import { parseDocument, richChange, plainTextChange, applyPlainTextParsedPatch, applyBlockRangeParsedPatch, schema, prosePosition, sourcePosition, atomRangeAt, documentHeadings, fragmentTarget, inspectFragmentPreview, inspectCalloutNode, offsetCalloutDescriptor, nextCalloutFoldModifier, formatCalloutHeaderSyntax, inspectBlockquoteSubtree, inspectTaskItemNode, inspectTaskListNode, inspectTaskListSubtree, extractTaskListItemsMarkdown, parseImageLayout, formatImageLayout, formatImageAsMarkdownOrHtml, inspectInlineSemanticSpans, extractTableMatrix, serializeTableMatrixAsTsv, serializeTableMatrixAsCsv, serializeTableNodeAsMarkdown, serializeTableColumns, serializeTableRows, isTableBodyRowEmpty, findEmptyTableBodyRowIndices, inspectTableStructure, deduplicateTableColumnRows, numberTableColumnRows, computeMinimalDocReplacement, formatNumericTableCellValue, toggleTableCellCodeWrap, isAffixEligibleTableCellText, hasTableCellAffix, applyTableCellAffix, transformTableCellCase, nextTableColumnCaseMode, transposeTableNode, normalizeSmartPasteUrl, unwrapBlockquoteNodeContent, normalizeCodeBlockIndentation, canFormatStructuredCodeLanguage, formatStructuredCodeSnippet, formatLocalIsoDate, findRangeByProsePos, findLastRangeBySourcePos, findRangeByPosition } from './markdown.js';
import { highlightStyle } from '../../core/document.mjs';
import { renderOnVisible } from './renderers.js';
import { codeLanguages, codeSpans, codeStyle, normalizeLanguage, onCodeHighlightingReady, parseCodeFenceMeta, replaceCodeFenceLanguage, replaceCodeFenceTitle, replaceCodeFenceHighlightedLines, toggleCodeFenceHighlightedLine, classifyDiffLines, hasDiffChanges, findDiffChangeGroupStartLines, extractDiffNewCode, stripAnsiSequences, formatCodeWithLineNumbers, stripCodeLineNumberPrefixes, hasShellPromptLines, stripShellPrompts, inferCodeSnippetFilename, formatCodeBlockAsCollapsible, formatCodeBlockAsBlockquote, inspectCodeBlockDecorations } from './code-highlighting.js';
import { TableViewport } from './table-viewport.js';
import { renderTableOfContents, headingIntent, resolveHeadingIntent } from './document-toc.js';
import { sectionReferencePlugin, extractEquationTag, numberedEquations } from './section-references.js';
import { isImagePlaceholder, readableImagePath } from './image-references.js';
import { selectWindowedSearchMatches } from './search-engine.js';
import { createElement, Code2, Copy, ChevronDown, ChevronRight, Image as ImageIcon } from 'lucide';

const CALLOUT_ICON_PATHS = {
  note: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  tip: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  important: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v4"/><path d="M12 15h.01"/>',
  warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  caution: '<polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
};

const CALLOUT_ORDER = [
  ['note', 'NOTE', '备注'],
  ['tip', 'TIP', '提示'],
  ['important', 'IMPORTANT', '重要'],
  ['warning', 'WARNING', '注意'],
  ['caution', 'CAUTION', '警告'],
];

const tableColumnStatsCache = new WeakMap();

export function computeTableColumnStatsFromNode(tableNode, colIdx, map = null) {
  if (!tableNode || !Number.isInteger(colIdx) || colIdx < 0) return null;
  const resolvedMap = map || TableMap.get(tableNode);
  if (colIdx >= resolvedMap.width) return null;
  let perTable = tableColumnStatsCache.get(tableNode);
  if (!perTable) {
    perTable = new Map();
    tableColumnStatsCache.set(tableNode, perTable);
  }
  if (perTable.has(colIdx)) return perTable.get(colIdx);

  const parseNum = raw => {
    const cleaned = raw.replace(/[,，¥￥$€%\s]/g, '');
    if (/^[+-]?\d+(\.\d+)?$/.test(cleaned)) {
      const num = Number(cleaned);
      if (Number.isFinite(num)) return num;
    }
    return null;
  };
  const headCell = tableNode.nodeAt(resolvedMap.map[colIdx]);
  const headerLabel = (headCell?.textContent || '').trim();
  const visited = new Set();
  const values = [];
  let cellCount = 0;
  let count = 0;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let r = 1; r < resolvedMap.height; r++) {
    const relPos = resolvedMap.map[r * resolvedMap.width + colIdx];
    if (visited.has(relPos)) continue;
    visited.add(relPos);
    const cell = tableNode.nodeAt(relPos);
    cellCount++;
    const raw = (cell?.textContent || '').trim();
    if (!raw) continue;
    const num = parseNum(raw);
    if (num !== null) {
      count++;
      sum += num;
      values.push(num);
      if (num < min) min = num;
      if (num > max) max = num;
    }
  }
  if (count < 2) {
    perTable.set(colIdx, null);
    return null;
  }
  values.sort((a, b) => a - b);
  const midIdx = values.length >>> 1;
  const median = values.length % 2 === 1 ? values[midIdx] : (values[midIdx - 1] + values[midIdx]) / 2;
  const range = max - min;
  const avg = sum / count;
  const fmt = n => (Math.abs(n - Math.round(n)) < 1e-6 ? Math.round(n).toLocaleString() : Number(n.toFixed(2)).toLocaleString());
  const sumText = fmt(sum);
  const avgText = fmt(avg);
  const medianText = fmt(median);
  const minText = fmt(min);
  const maxText = fmt(max);
  const rangeText = fmt(range);
  const prefix = headerLabel ? `「${headerLabel}」列` : `第 ${colIdx + 1} 列`;
  const result = {
    scope: 'column',
    header: headerLabel,
    cellCount,
    count,
    sum,
    avg,
    median,
    min,
    max,
    range,
    sumText,
    avgText,
    medianText,
    minText,
    maxText,
    rangeText,
    summaryText: `Σ ${sumText} · 均 ${avgText} · 中位 ${medianText} · n=${count}`,
    detailText: `${prefix}统计（${count} 项数值）：合计 ${sumText}，均值 ${avgText}，中位数 ${medianText}，区间 ${minText} ~ ${maxText}（极差 ${rangeText}）`,
  };
  perTable.set(colIdx, result);
  return result;
}

function createCalloutHeaderElement(callout, collapsed = false) {
  const header = document.createElement('span');
  header.className = `callout-header callout-header-${callout.type}`;
  header.setAttribute('contenteditable', 'false');
  header.dataset.calloutNodePos = String(callout.nodePos);
  const iconWrap = document.createElement('span');
  iconWrap.className = 'callout-icon';
  iconWrap.setAttribute('aria-hidden', 'true');
  iconWrap.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${CALLOUT_ICON_PATHS[callout.type] || CALLOUT_ICON_PATHS.note}</svg>`;
  const titleEl = document.createElement('span');
  titleEl.className = 'callout-title';
  titleEl.dataset.calloutTitle = String(callout.nodePos);
  titleEl.title = '双击自定义提示块标题（写回 Markdown [!TYPE] 标题）';
  titleEl.textContent = callout.title;
  const switcher = document.createElement('span');
  switcher.className = 'callout-type-switcher';
  switcher.setAttribute('role', 'group');
  switcher.setAttribute('aria-label', '切换提示块类型');
  for (const [key, badge, label] of CALLOUT_ORDER) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'callout-type-pill' + (key === callout.type ? ' active' : '');
    pill.dataset.calloutSwitch = key;
    pill.dataset.calloutNodePos = String(callout.nodePos);
    pill.title = `切换为 ${label} ([!${badge}])`;
    pill.textContent = label;
    pill.setAttribute('aria-pressed', String(key === callout.type));
    switcher.append(pill);
  }
  const renameBtn = document.createElement('button');
  renameBtn.type = 'button';
  renameBtn.className = 'callout-type-pill callout-rename-pill';
  renameBtn.dataset.calloutRename = String(callout.nodePos);
  renameBtn.title = '编辑提示块自定义标题（也可直接双击左侧标题文字）';
  renameBtn.textContent = '改标题';
  switcher.append(renameBtn);

  const foldSign = callout.foldSign || '';
  const defaultFoldBtn = document.createElement('button');
  defaultFoldBtn.type = 'button';
  defaultFoldBtn.className = 'callout-type-pill callout-default-fold-pill' + (foldSign ? ' active' : '');
  defaultFoldBtn.dataset.calloutDefaultFold = String(callout.nodePos);
  defaultFoldBtn.dataset.calloutFoldSign = foldSign;
  defaultFoldBtn.title = foldSign === '+'
    ? '当前：默认展开 ([!TYPE]+) · 点击切换为默认收起 ([!TYPE]-)'
    : foldSign === '-'
      ? '当前：默认收起 ([!TYPE]-) · 点击切换为标准常驻 ([!TYPE])'
      : '当前：标准常驻 ([!TYPE]) · 点击切换为默认展开 ([!TYPE]+)';
  defaultFoldBtn.textContent = foldSign === '+' ? '默认+' : foldSign === '-' ? '默认-' : '常驻';
  switcher.append(defaultFoldBtn);

  const plainBtn = document.createElement('button');
  plainBtn.type = 'button';
  plainBtn.className = 'callout-type-pill callout-type-plain';
  plainBtn.dataset.calloutSwitch = 'quote';
  plainBtn.dataset.calloutNodePos = String(callout.nodePos);
  plainBtn.title = '还原为普通引用段落';
  plainBtn.textContent = '引用';
  switcher.append(plainBtn);

  const unwrapBtn = document.createElement('button');
  unwrapBtn.type = 'button';
  unwrapBtn.className = 'callout-type-pill callout-type-unwrap';
  unwrapBtn.dataset.calloutSwitch = 'unwrap';
  unwrapBtn.dataset.calloutNodePos = String(callout.nodePos);
  unwrapBtn.title = '解除提示块与引用层级，还原为正文段落（Ctrl+Z 可撤销）';
  unwrapBtn.textContent = '正文';
  switcher.append(unwrapBtn);

  const badgeEl = document.createElement('button');
  badgeEl.type = 'button';
  badgeEl.className = 'callout-badge';
  badgeEl.dataset.calloutCycle = String(callout.nodePos);
  badgeEl.title = '点击循环切换提示块类型（NOTE / TIP / IMPORTANT / WARNING / CAUTION）';
  badgeEl.textContent = callout.badge;

  const foldBtn = document.createElement('button');
  foldBtn.type = 'button';
  foldBtn.className = 'callout-fold-btn' + (collapsed ? ' collapsed' : '');
  foldBtn.dataset.calloutFold = String(callout.nodePos);
  foldBtn.title = collapsed ? '展开提示块内容' : '收起提示块内容';
  foldBtn.setAttribute('aria-label', collapsed ? '展开提示块内容' : '收起提示块内容');
  foldBtn.setAttribute('aria-expanded', String(!collapsed));
  foldBtn.innerHTML = collapsed
    ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>'
    : '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';

  header.append(iconWrap, titleEl, switcher, badgeEl, foldBtn);
  return header;
}

function createTaskListSummaryElement(summary, listPos, pendingOnly = false) {
  const bar = document.createElement('div');
  bar.className = 'task-list-summary-bar' + (summary.completed === summary.total ? ' task-list-all-done' : '') + (pendingOnly ? ' task-list-filtering-pending' : '');
  bar.setAttribute('contenteditable', 'false');
  bar.dataset.taskListPos = String(listPos);
  bar.dataset.taskCompleted = String(summary.completed);
  bar.dataset.taskTotal = String(summary.total);

  const capsule = document.createElement('span');
  capsule.className = 'task-list-progress-capsule';
  const ring = document.createElement('span');
  ring.className = 'task-list-progress-fill';
  ring.style.setProperty('--task-pct', `${summary.percent}%`);
  const label = document.createElement('span');
  label.className = 'task-list-progress-text';
  label.textContent = `${summary.completed}/${summary.total} 已完成 (${summary.percent}%)`;
  capsule.append(ring, label);
  bar.append(capsule);

  const actions = document.createElement('span');
  actions.className = 'task-list-summary-actions';
  if (summary.completed > 0 || pendingOnly) {
    const filterBtn = document.createElement('button');
    filterBtn.type = 'button';
    filterBtn.className = 'task-list-action-pill' + (pendingOnly ? ' active' : '');
    filterBtn.dataset.taskListFilterPending = String(listPos);
    filterBtn.setAttribute('aria-pressed', String(Boolean(pendingOnly)));
    filterBtn.title = pendingOnly
      ? `恢复显示本列表全部 ${summary.total} 项任务（只读视图开关，不改动 Markdown 源码）`
      : `只读视图仅显示本列表未完成任务（暂时隐藏 ${summary.completed} 项已完成任务，不改动 Markdown 源码）`;
    filterBtn.textContent = pendingOnly ? `显示全部 (${summary.total})` : '仅看未完成';
    actions.append(filterBtn);
  }
  const toggleAllBtn = document.createElement('button');
  toggleAllBtn.type = 'button';
  toggleAllBtn.className = 'task-list-action-pill';
  toggleAllBtn.dataset.taskListToggleAll = String(listPos);
  const allDone = summary.completed === summary.total;
  toggleAllBtn.title = allDone
    ? `一键将本列表全部 ${summary.total} 项任务重置为未完成（Ctrl+Z 可撤销）`
    : `一键勾选本列表剩余 ${summary.total - summary.completed} 项未完成任务（Ctrl+Z 可撤销）`;
  toggleAllBtn.textContent = allDone ? '重置全部' : '全选完成';
  actions.append(toggleAllBtn);
  const copyTaskBtn = document.createElement('button');
  copyTaskBtn.type = 'button';
  copyTaskBtn.className = 'task-list-action-pill';
  copyTaskBtn.dataset.taskListCopy = String(listPos);
  copyTaskBtn.title = `一键复制本列表未完成任务为 Markdown 清单（按住 Shift 点击复制已完成任务）`;
  copyTaskBtn.textContent = summary.pending > 0 ? `复制未完成 (${summary.pending})` : `复制任务 (${summary.total})`;
  actions.append(copyTaskBtn);
  const dueBtn = document.createElement('button');
  dueBtn.type = 'button';
  dueBtn.className = 'task-list-action-pill';
  dueBtn.dataset.taskListDueToday = String(listPos);
  dueBtn.title = '为当前光标所在任务（或列表首条未完成任务）添加/移除今日截止标记 📅 YYYY-MM-DD（Alt+D，Ctrl+Z 可撤销）';
  dueBtn.textContent = '📅 今日截止';
  actions.append(dueBtn);
  if (summary.canSort) {
    const sortBtn = document.createElement('button');
    sortBtn.type = 'button';
    sortBtn.className = 'task-list-action-pill';
    sortBtn.dataset.taskListSort = String(listPos);
    sortBtn.title = '将已勾选任务自动沉底排在未完成项下方（Ctrl+Z 可撤销）';
    sortBtn.textContent = '沉底已完成';
    actions.append(sortBtn);
  }
  if (summary.canPrune) {
    const pruneBtn = document.createElement('button');
    pruneBtn.type = 'button';
    pruneBtn.className = 'task-list-action-pill';
    pruneBtn.dataset.taskListPrune = String(listPos);
    pruneBtn.title = `一键清理本列表已勾选的 ${summary.completed} 项任务（Ctrl+Z 可撤销）`;
    pruneBtn.textContent = '清理已完成';
    actions.append(pruneBtn);
  }
  bar.append(actions);
  return bar;
}

function bindFigureActivation(element, open, edit) {
  let timer;
  const cancel = () => { clearTimeout(timer); timer = null; };
  const click = event => {
    if (event.button !== 0 || event.target.closest('.diagram-code-button, .diagram-copy-button')) return;
    cancel();
    if (event.detail === 0) { open(); return; }
    if (event.detail === 1) timer = setTimeout(() => { timer = null; if (element.isConnected) open(); }, 500);
  };
  const doubleClick = event => {
    if (event.target.closest('.diagram-code-button, .diagram-copy-button')) return;
    event.preventDefault(); event.stopPropagation(); cancel(); (edit || open)();
  };
  element.addEventListener('click', click); element.addEventListener('dblclick', doubleClick);
  return () => { cancel(); element.removeEventListener('click', click); element.removeEventListener('dblclick', doubleClick); };
}

export class RichEditor {
  constructor(element, options) {
    this.options = options;
    this.container = element;
    this.parsed = parseDocument(options.source);
    this.timer = null;
    this.pointerSelecting = false;
    this.lockedScrollTop = 0;
    this.pointerClientY = 0;
    this.tables = new TableViewport(this);
    this.contentsViews = new Set();
    this.visualViews = new Set();
    this.codeBlockControllers = new Map();
    this.codeBlockWrapOverrides = new Map();
    this.codeBlockLineNumberOverrides = new Map();
    this.foldedHeadings = new Set();
    this.collapsedCallouts = new Map();
    this.taskListPendingOnly = new Set();
    this.sectionFocusLock = false;
    this._searchWindowState = null;
    this._searchScrollRaf = null;
    this._syncStats = { incrementalSyncCount: 0, fullStateResetCount: 0 };
    if (typeof window !== 'undefined') window.__inkletRichSyncStats = this._syncStats;
    const nodeView = kind => (node, view, getPos) => {
      const dom = document.createElement(kind === 'math_inline' ? 'span' : 'div');
      dom.className = kind === 'mermaid' ? 'diagram-block' : kind.replace('_', '-');
      dom.contentEditable = 'false';
      dom.tabIndex = 0;
      dom.setAttribute('role', 'button');
      dom.setAttribute('aria-label', kind === 'mermaid' ? '查看图表' : '编辑公式');
      dom.title = kind === 'mermaid' ? '查看图表' : '编辑公式';
      let current = node;
      let theme = options.diagramTheme?.() || 'neutral';
      let dispose = renderOnVisible(dom, kind, node.attrs.code ?? node.attrs.tex, theme, this.container);
      const refreshTheme = () => {
        const next = options.diagramTheme?.() || 'neutral';
        if (kind !== 'mermaid' || theme === next) return;
        theme = next; dispose(); dispose = renderOnVisible(dom, kind, current.attrs.code, theme, this.container);
      };
      this.visualViews.add(refreshTheme);
      const edit = () => options.edit(kind, current.attrs.code ?? current.attrs.tex, text => {
        const position = getPos();
        if (position == null) return;
        const found = view.state.doc.nodeAt(position);
        if (!found || found.type !== current.type) return;
        view.dispatch(view.state.tr.setNodeMarkup(position, null, kind === 'mermaid' ? { code: text } : { tex: text }));
        view.focus();
      });
      const open = () => kind === 'mermaid' && dom.dataset.rendered === 'true' ? options.diagram(current.attrs.code, edit) : edit();
      let controlsObserver; let disposeActivation; let updateHook = null;
      if (kind === 'mermaid') {
        const copyButton = document.createElement('button');
        copyButton.type = 'button'; copyButton.className = 'diagram-copy-button icon-button';
        copyButton.title = '复制 2x 高清 PNG 图表'; copyButton.setAttribute('aria-label', '复制 2x 高清 PNG 图表');
        copyButton.append(createElement(Copy, { width: 14, height: 14, 'stroke-width': 1.7 }));
        copyButton.addEventListener('click', event => { event.stopPropagation(); options.copyGraphic?.('mermaid', current.attrs.code, dom); });
        const codeButton = document.createElement('button');
        codeButton.type = 'button'; codeButton.className = 'diagram-code-button icon-button';
        codeButton.title = '编辑图表源码'; codeButton.setAttribute('aria-label', '编辑图表源码');
        codeButton.append(createElement(Code2, { width: 15, height: 15, 'stroke-width': 1.7 }));
        codeButton.addEventListener('click', event => { event.stopPropagation(); edit(); });
        const attachControls = () => {
          if (copyButton.parentNode !== dom) dom.append(copyButton);
          if (codeButton.parentNode !== dom) dom.append(codeButton);
        };
        controlsObserver = new MutationObserver(attachControls);
        controlsObserver.observe(dom, { childList: true });
        attachControls();
        if (options.diagramActivation === 'host') {
          const activate = event => { if (!codeButton.contains(event.target) && !copyButton.contains(event.target)) open(); };
          dom.addEventListener('click', activate);
          disposeActivation = () => dom.removeEventListener('click', activate);
        } else disposeActivation = bindFigureActivation(dom, open, edit);
      } else if (kind === 'math_block') {
        const mathActions = document.createElement('div');
        mathActions.className = 'math-quick-actions';
        mathActions.contentEditable = 'false';
        const mathTagButton = document.createElement('button');
        mathTagButton.type = 'button';
        mathTagButton.className = 'math-tag-badge';
        mathTagButton.dataset.mathAction = 'copy-eq-ref';
        mathTagButton.hidden = true;
        const syncMathTag = tex => {
          const info = extractEquationTag(tex);
          if (info) {
            dom.dataset.mathTag = info.tag;
            mathTagButton.hidden = false;
            mathTagButton.textContent = `(${info.tag})`;
            mathTagButton.title = `点击复制公式引用式 (${info.tag})（按住 Shift 复制 \\eqref{${info.tag}}）`;
            mathTagButton.setAttribute('aria-label', `复制公式引用 (${info.tag})`);
          } else {
            delete dom.dataset.mathTag;
            mathTagButton.hidden = true;
            mathTagButton.textContent = '';
          }
        };
        syncMathTag(current.attrs.tex);
        mathTagButton.addEventListener('click', event => {
          event.stopPropagation();
          const info = extractEquationTag(current.attrs.tex);
          if (!info) return;
          const refText = event.shiftKey ? `\\eqref{${info.tag}}` : `式 (${info.tag})`;
          options.copyEquationRef?.(refText, info.tag);
        });
        const texCopyButton = document.createElement('button');
        texCopyButton.type = 'button'; texCopyButton.className = 'math-latex-copy-button';
        texCopyButton.dataset.mathAction = 'copy-latex';
        texCopyButton.title = '复制 LaTeX 源码'; texCopyButton.setAttribute('aria-label', '复制 LaTeX 源码');
        texCopyButton.textContent = 'LaTeX';
        texCopyButton.addEventListener('click', event => { event.stopPropagation(); options.copyLatex?.(current.attrs.tex); });
        const mathCopyButton = document.createElement('button');
        mathCopyButton.type = 'button'; mathCopyButton.className = 'math-copy-button icon-button';
        mathCopyButton.dataset.mathAction = 'copy-png';
        mathCopyButton.title = '复制高清公式图片'; mathCopyButton.setAttribute('aria-label', '复制高清公式图片');
        mathCopyButton.append(createElement(Copy, { width: 14, height: 14, 'stroke-width': 1.7 }));
        mathCopyButton.addEventListener('click', event => { event.stopPropagation(); options.copyGraphic?.('math_block', current.attrs.tex, dom); });
        mathActions.append(mathTagButton, texCopyButton, mathCopyButton);
        const attachMathControls = () => { if (mathActions.parentNode !== dom) dom.append(mathActions); };
        controlsObserver = new MutationObserver(attachMathControls);
        controlsObserver.observe(dom, { childList: true });
        attachMathControls();
        dom.addEventListener('dblclick', event => { if (!mathActions.contains(event.target)) edit(); });
        updateHook = next => syncMathTag(next.attrs.tex);
      } else {
        dom.addEventListener('dblclick', edit);
      }
      dom.addEventListener('keydown', event => { if (event.target === dom && (event.key === 'Enter' || (kind === 'mermaid' && event.key === ' '))) { event.preventDefault(); open(); } });
      return {
        dom, stopEvent: () => true,
        update(next) {
          if (next.type !== current.type) return false;
          if (!next.eq(current)) { dispose(); dispose = renderOnVisible(dom, kind, next.attrs.code ?? next.attrs.tex, theme, element); updateHook?.(next); }
          current = next;
          return true;
        },
        destroy: () => { this.visualViews.delete(refreshTheme); controlsObserver?.disconnect(); disposeActivation?.(); dispose(); },
      };
    };
    this.plugins = [
      keymap({
        Enter: chainCommands((state, dispatch) => this.handleTaskListEnter(state, dispatch), splitListItem(schema.nodes.list_item), baseKeymap.Enter),
        Tab: chainCommands(goToNextCell(1), sinkListItem(schema.nodes.list_item)),
        'Shift-Tab': chainCommands(goToNextCell(-1), liftListItem(schema.nodes.list_item)),
        'Alt-ArrowUp': chainCommands((state, dispatch) => this.moveActiveTaskItem(-1)(state, dispatch), (state, dispatch) => this.moveActiveTableRow(-1)(state, dispatch)),
        'Alt-ArrowDown': chainCommands((state, dispatch) => this.moveActiveTaskItem(1)(state, dispatch), (state, dispatch) => this.moveActiveTableRow(1)(state, dispatch)),
        'Alt-Shift-ArrowDown': (state, dispatch) => this.duplicateActiveTableRow()(state, dispatch),
        'Alt-Shift-ArrowLeft': (state, dispatch) => this.moveActiveTableColumn(-1)(state, dispatch),
        'Alt-Shift-ArrowRight': (state, dispatch) => this.moveActiveTableColumn(1)(state, dispatch),
      }),
      keymap(baseKeymap), columnResizing({ View: null }), tableEditing(),
      sectionReferencePlugin({ navigate: (position, meta) => {
        const range = findRangeByPosition(this.parsed.ranges, position);
        if (range) this.options.navigate(range.from);
        if (meta?.kind === 'equation' && meta.tag) {
          requestAnimationFrame(() => this.flashEquationByTag(meta.tag));
        }
      } }),
      new Plugin({ props: { decorations: state => this.decorations(state) } }),
    ];
    this.view = new EditorView(element, {
      state: EditorState.create({ doc: this.parsed.doc, plugins: this.plugins }),
      attributes: { 'aria-label': '所见即所得编辑', spellcheck: 'false', class: 'inklet-prose' },
      nodeViews: {
        table: (node, view, getPos) => this.tables.create(node, view, getPos),
        toc: () => {
          const dom = document.createElement('nav');
          dom.className = 'document-toc'; dom.dataset.toc = ''; dom.contentEditable = 'false';
          dom.setAttribute('aria-label', '文档目录');
          renderTableOfContents(dom, documentHeadings(this.parsed.doc));
          dom.addEventListener('click', event => {
            const link = event.target.closest('a[data-heading-id]');
            if (!link) return;
            event.preventDefault();
            if (event.detail === 0) this.navigateHeading(headingIntent(documentHeadings(this.parsed.doc), Number(link.dataset.headingIndex)));
          });
          this.contentsViews.add(dom);
          return { dom, update: node => node.type.name === 'toc', ignoreMutation: () => true, stopEvent: event => !!event.target.closest('a'), destroy: () => this.contentsViews.delete(dom) };
        },
        math_inline: nodeView('math_inline'), math_block: nodeView('math_block'), mermaid: nodeView('mermaid'),
        code_block: (node, view, getPos) => {
          const COLLAPSE_THRESHOLD = 28;
          const COLLAPSED_RENDER_CAP = 36;
          let current = node;
          let userToggledLineNumbers = null;
          let userToggledWrap = null;
          let userCollapsed = null;
          let lastSyncSignature = '';
          const resolveWrapKey = nextNode => {
            const rawParams = nextNode.attrs.params || '';
            const firstLine = (nextNode.textContent || '').split('\n', 1)[0].slice(0, 64);
            let idx = 0;
            try {
              const p = getPos();
              if (Number.isInteger(p)) {
                let rank = 0;
                view.state.doc.forEach((child, offset) => {
                  if (offset < p && child.type.name === 'code_block') rank++;
                });
                idx = rank;
              }
            } catch {}
            return `${idx}::${rawParams}::${firstLine}`;
          };
          const dom = document.createElement('div'); dom.className = 'code-block-shell';
          const toolbar = document.createElement('div'); toolbar.className = 'code-block-toolbar'; toolbar.contentEditable = 'false';
          const langGroup = document.createElement('div'); langGroup.className = 'code-block-lang-group';
          const langBadge = document.createElement('span'); langBadge.className = 'code-block-lang-badge'; langBadge.dataset.codeLangBadge = '';
          const select = document.createElement('select'); select.setAttribute('aria-label', '代码语言');
          for (const [value, label] of codeLanguages) select.add(new Option(label, value));
          const metaBadge = document.createElement('button'); metaBadge.type = 'button'; metaBadge.className = 'code-block-meta-badge'; metaBadge.dataset.codeAction = 'rename-title'; metaBadge.title = '点击或双击设置代码块文件名/标题标签（如 src/index.ts，Ctrl+Z 可撤销）';
          const hlBadge = document.createElement('button'); hlBadge.type = 'button'; hlBadge.className = 'code-block-hl-badge'; hlBadge.dataset.codeClearHighlights = ''; hlBadge.title = '点击清除全部高亮行标记（Ctrl+Z 可撤销；也可直接点击左侧行号切换单行或 Shift+点击切换区间高亮）'; hlBadge.hidden = true;
          langGroup.append(langBadge, select, metaBadge, hlBadge);
          const actionsGroup = document.createElement('div'); actionsGroup.className = 'code-block-actions';
          const collapseBtn = document.createElement('button'); collapseBtn.type = 'button'; collapseBtn.className = 'code-block-action-btn'; collapseBtn.dataset.codeAction = 'collapse'; collapseBtn.setAttribute('aria-pressed', 'false'); collapseBtn.title = '展开或收起长代码块'; collapseBtn.hidden = true;
          const linesBtn = document.createElement('button'); linesBtn.type = 'button'; linesBtn.className = 'code-block-action-btn'; linesBtn.dataset.codeAction = 'linenos'; linesBtn.setAttribute('aria-pressed', 'false'); linesBtn.title = '显示或隐藏代码行号'; linesBtn.textContent = '行号';
          const wrapBtn = document.createElement('button'); wrapBtn.type = 'button'; wrapBtn.className = 'code-block-action-btn'; wrapBtn.dataset.codeAction = 'wrap'; wrapBtn.setAttribute('aria-pressed', 'false'); wrapBtn.title = '切换代码自动折行'; wrapBtn.textContent = '自动折行';
          const formatCodeBtn = document.createElement('button'); formatCodeBtn.type = 'button'; formatCodeBtn.className = 'code-block-action-btn'; formatCodeBtn.dataset.codeAction = 'format'; formatCodeBtn.title = '一键美化格式化 JSON / YAML 代码（2 空格缩进，Ctrl+Z 可撤销）'; formatCodeBtn.textContent = '格式化'; formatCodeBtn.hidden = true;
          const normalizeIndentBtn = document.createElement('button'); normalizeIndentBtn.type = 'button'; normalizeIndentBtn.className = 'code-block-action-btn'; normalizeIndentBtn.dataset.codeAction = 'normalize-indent'; normalizeIndentBtn.title = '统一剥离公共前导缩进、将 Tab 转为 2 空格并清理行尾多余空白（Ctrl+Z 可撤销）'; normalizeIndentBtn.textContent = '规范缩进'; normalizeIndentBtn.hidden = true;
          const copyCleanCmdBtn = document.createElement('button'); copyCleanCmdBtn.type = 'button'; copyCleanCmdBtn.className = 'code-block-action-btn'; copyCleanCmdBtn.dataset.codeAction = 'copy-clean-cmd'; copyCleanCmdBtn.title = '自动剥离 $ / PS> / C:\\> 等终端提示符与输出噪点，直接粘贴到命令行运行'; copyCleanCmdBtn.textContent = '复制命令'; copyCleanCmdBtn.hidden = true;
          const jumpChangeBtn = document.createElement('button'); jumpChangeBtn.type = 'button'; jumpChangeBtn.className = 'code-block-action-btn'; jumpChangeBtn.dataset.codeAction = 'jump-change'; jumpChangeBtn.title = '循环跳转到下一个变更块或高亮行组'; jumpChangeBtn.textContent = '下一变更'; jumpChangeBtn.hidden = true;
          const copyDiffNewBtn = document.createElement('button'); copyDiffNewBtn.type = 'button'; copyDiffNewBtn.className = 'code-block-action-btn'; copyDiffNewBtn.dataset.codeAction = 'copy-diff-new'; copyDiffNewBtn.title = '自动剥离 - 删除行、@@ 块头与 + 前缀，复制更新后的纯净代码'; copyDiffNewBtn.textContent = '复制新代码'; copyDiffNewBtn.hidden = true;
          const copyNumberedBtn = document.createElement('button'); copyNumberedBtn.type = 'button'; copyNumberedBtn.className = 'code-block-action-btn'; copyNumberedBtn.dataset.codeAction = 'copy-numbered'; copyNumberedBtn.title = '带行号复制代码（便于代码评审与引用）'; copyNumberedBtn.textContent = '带行号复制';
          const copyDetailsBtn = document.createElement('button'); copyDetailsBtn.type = 'button'; copyDetailsBtn.className = 'code-block-action-btn'; copyDetailsBtn.dataset.codeAction = 'copy-details'; copyDetailsBtn.title = '复制为 <details> 折叠代码块（按住 Shift 点击复制为 > 引用代码块，便于粘贴至 Issue / PR / 文档）'; copyDetailsBtn.textContent = '复制折叠块';
          const selectAllBtn = document.createElement('button'); selectAllBtn.type = 'button'; selectAllBtn.className = 'code-block-action-btn'; selectAllBtn.dataset.codeAction = 'select-all'; selectAllBtn.title = '一键全选当前代码块内的全部文本'; selectAllBtn.textContent = '全选';
          const exportSnippetBtn = document.createElement('button'); exportSnippetBtn.type = 'button'; exportSnippetBtn.className = 'code-block-action-btn'; exportSnippetBtn.dataset.codeAction = 'export'; exportSnippetBtn.title = '导出当前代码块为独立文件（自动匹配标题文件名或语言扩展名）'; exportSnippetBtn.textContent = '导出';
          const copyBtn = document.createElement('button'); copyBtn.type = 'button'; copyBtn.className = 'code-block-action-btn'; copyBtn.dataset.codeAction = 'copy'; copyBtn.title = '一键复制代码（按住 Shift 也可带行号复制）'; copyBtn.textContent = '复制代码';
          actionsGroup.append(collapseBtn, linesBtn, wrapBtn, formatCodeBtn, normalizeIndentBtn, jumpChangeBtn, copyDiffNewBtn, copyCleanCmdBtn, copyNumberedBtn, copyDetailsBtn, selectAllBtn, exportSnippetBtn, copyBtn);
          const bodyWrap = document.createElement('div'); bodyWrap.className = 'code-block-body';
          const gutter = document.createElement('div'); gutter.className = 'code-block-gutter'; gutter.contentEditable = 'false'; gutter.setAttribute('aria-hidden', 'true');
          const pre = document.createElement('pre'); pre.className = 'code-block-pre';
          const highlightLayer = document.createElement('div'); highlightLayer.className = 'code-block-line-highlights'; highlightLayer.contentEditable = 'false'; highlightLayer.setAttribute('aria-hidden', 'true');
          const contentDOM = document.createElement('code');
          pre.append(highlightLayer, contentDOM);
          bodyWrap.append(gutter, pre);
          const expandBar = document.createElement('div'); expandBar.className = 'code-block-expand-bar'; expandBar.contentEditable = 'false'; expandBar.hidden = true;
          const foldedPreviewHint = document.createElement('span'); foldedPreviewHint.className = 'code-block-folded-preview'; foldedPreviewHint.dataset.codeFoldedPreview = ''; foldedPreviewHint.hidden = true;
          const expandBtn = document.createElement('button'); expandBtn.type = 'button'; expandBtn.className = 'code-block-expand-btn'; expandBtn.dataset.codeExpand = '';
          expandBar.append(foldedPreviewHint, expandBtn);
          toolbar.append(langGroup, actionsGroup);
          dom.append(toolbar, bodyWrap, expandBar);

          const extractFirstLineSummary = text => {
            const lines = String(text || '').split('\n');
            for (const line of lines) {
              const trimmed = line.trim();
              if (trimmed) return trimmed.length > 56 ? trimmed.slice(0, 56) + '…' : trimmed;
            }
            return '';
          };

          const computeCollapsed = lineCount => {
            const isLong = lineCount > COLLAPSE_THRESHOLD;
            return isLong && (userCollapsed === null ? true : userCollapsed);
          };
          let cachedJumpLines = [];
          let jumpCursor = -1;
          let jumpPulseTimer = null;

          const applyCollapseState = lineCount => {
            const isLong = lineCount > COLLAPSE_THRESHOLD;
            const collapsed = computeCollapsed(lineCount);
            dom.classList.toggle('code-block-collapsed', collapsed);
            dom.dataset.codeLineCount = String(lineCount);
            collapseBtn.hidden = !isLong;
            if (isLong) {
              collapseBtn.textContent = collapsed ? `展开 (${lineCount}行)` : '收起长代码';
              collapseBtn.classList.toggle('active', !collapsed);
              collapseBtn.setAttribute('aria-pressed', String(!collapsed));
              expandBar.hidden = !collapsed;
              const previewText = collapsed ? extractFirstLineSummary(current.textContent || '') : '';
              if (collapsed && previewText) {
                foldedPreviewHint.textContent = `首行: ${previewText}`;
                foldedPreviewHint.title = previewText;
                foldedPreviewHint.hidden = false;
              } else {
                foldedPreviewHint.textContent = '';
                foldedPreviewHint.hidden = true;
              }
              expandBtn.textContent = `展开全部 ${lineCount} 行代码`;
            } else {
              foldedPreviewHint.textContent = '';
              foldedPreviewHint.hidden = true;
              expandBar.hidden = true;
            }
          };

          const syncBlockMetaAndGutter = nextNode => {
            const rawParams = nextNode.attrs.params || '';
            const rawText = nextNode.textContent || '';
            const lineCount = Math.max(1, rawText.split('\n').length);
            const collapsed = computeCollapsed(lineCount);
            const renderLineCap = collapsed ? Math.min(lineCount, COLLAPSED_RENDER_CAP) : lineCount;
            const meta = parseCodeFenceMeta(rawParams);
            const language = meta.language;
            const wrapKey = resolveWrapKey(nextNode);
            if (userToggledWrap === null && this.codeBlockWrapOverrides.has(wrapKey)) {
              userToggledWrap = this.codeBlockWrapOverrides.get(wrapKey);
            }
            if (userToggledLineNumbers === null && this.codeBlockLineNumberOverrides.has(wrapKey)) {
              userToggledLineNumbers = this.codeBlockLineNumberOverrides.get(wrapKey);
            }
            const showWrap = userToggledWrap !== null ? userToggledWrap : Boolean(meta.softWrap);
            const showNumbers = userToggledLineNumbers !== null ? userToggledLineNumbers : (meta.showLineNumbers || meta.highlightedLines.size > 0);
            const signature = `${rawParams}\0${showNumbers}\0${showWrap}\0${renderLineCap}\0${collapsed}\0${rawText}`;
            if (signature === lastSyncSignature) return;
            lastSyncSignature = signature;

            dom.classList.toggle('code-block-wrapped', showWrap);
            wrapBtn.classList.toggle('active', showWrap);
            wrapBtn.setAttribute('aria-pressed', String(showWrap));

            dom.dataset.codeLang = language;
            if (![...select.options].some(option => option.value === language)) select.add(new Option(language, language));
            select.value = language;
            langBadge.textContent = (language === 'plaintext' ? 'TEXT' : language).toUpperCase();
            if (meta.title) {
              metaBadge.textContent = meta.title;
              metaBadge.classList.remove('code-block-meta-placeholder');
              metaBadge.dataset.hasTitle = 'true';
              metaBadge.title = `代码块标题：${meta.title}（点击或双击可修改，清空可移除，Ctrl+Z 可撤销）`;
            } else {
              metaBadge.textContent = '+ 标题';
              metaBadge.classList.add('code-block-meta-placeholder');
              delete metaBadge.dataset.hasTitle;
              metaBadge.title = '点击为代码块添加文件名或标题标签（如 app.ts）';
            }
            metaBadge.hidden = false;
            copyCleanCmdBtn.hidden = !hasShellPromptLines(rawText, rawParams || language);
            const rawHead = String(rawParams || '').replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0]?.toLowerCase() || '';
            const canStructFormat = canFormatStructuredCodeLanguage(language) || canFormatStructuredCodeLanguage(rawHead);
            formatCodeBtn.hidden = !(canStructFormat && rawText.trim().length > 0);
            const normalizedIndentCandidate = rawText.trim().length > 0 ? normalizeCodeBlockIndentation(rawText, 2) : rawText;
            normalizeIndentBtn.hidden = normalizedIndentCandidate === rawText;
            const baseLine = meta.startLine || 1;
            dom.dataset.startLine = String(baseLine);
            let activeHighlightCount = 0;
            for (let i = 1; i <= lineCount; i++) {
              const displayLine = baseLine + i - 1;
              if (meta.highlightedLines.has(i) || meta.highlightedLines.has(displayLine)) activeHighlightCount++;
            }
            if (activeHighlightCount > 0) {
              hlBadge.textContent = `高亮 ${activeHighlightCount} 行`;
              hlBadge.hidden = false;
              dom.dataset.highlightedLineCount = String(activeHighlightCount);
            } else {
              hlBadge.textContent = '';
              hlBadge.hidden = true;
              delete dom.dataset.highlightedLineCount;
            }
            const isDiff = language === 'diff';
            const diffClasses = isDiff ? classifyDiffLines(rawText) : null;
            copyDiffNewBtn.hidden = !hasDiffChanges(rawText, rawParams || language);
            let jumpTargetLines = [];
            if (isDiff) {
              jumpTargetLines = findDiffChangeGroupStartLines(rawText);
            } else if (meta.highlightedLines.size > 0) {
              let inHlGroup = false;
              for (let i = 1; i <= lineCount; i++) {
                const displayLine = baseLine + i - 1;
                const isHl = meta.highlightedLines.has(i) || meta.highlightedLines.has(displayLine);
                if (isHl && !inHlGroup) {
                  jumpTargetLines.push(i);
                  inHlGroup = true;
                } else if (!isHl) {
                  inHlGroup = false;
                }
              }
            }
            cachedJumpLines = jumpTargetLines;
            if (jumpCursor >= jumpTargetLines.length) jumpCursor = -1;
            const showJumpBtn = jumpTargetLines.length >= 2 || (jumpTargetLines.length === 1 && lineCount > 16);
            jumpChangeBtn.hidden = !showJumpBtn;
            if (showJumpBtn) {
              jumpChangeBtn.textContent = isDiff
                ? (jumpCursor >= 0 ? `下一变更 (${jumpCursor + 1}/${jumpTargetLines.length})` : `下一变更 (${jumpTargetLines.length})`)
                : (jumpCursor >= 0 ? `下一高亮 (${jumpCursor + 1}/${jumpTargetLines.length})` : `下一高亮 (${jumpTargetLines.length})`);
            }
            dom.classList.toggle('code-block-with-linenos', showNumbers);
            linesBtn.classList.toggle('active', showNumbers);
            linesBtn.setAttribute('aria-pressed', String(showNumbers));
            if (showNumbers) {
              const frag = document.createDocumentFragment();
              for (let i = 1; i <= renderLineCap; i++) {
                const ln = document.createElement('span');
                const dKind = diffClasses?.[i - 1];
                let cls = 'code-line-num';
                const displayLine = baseLine + i - 1;
                if (meta.highlightedLines.has(i) || meta.highlightedLines.has(displayLine)) cls += ' highlighted';
                if (dKind === 'add' || dKind === 'del' || dKind === 'hunk') cls += ` diff-${dKind}`;
                ln.className = cls;
                ln.dataset.lineNumber = String(displayLine);
                ln.title = '点击切换本行高亮（按住 Shift 点击可切换区间高亮）';
                ln.textContent = String(displayLine);
                frag.append(ln);
              }
              gutter.replaceChildren(frag);
            } else {
              gutter.replaceChildren();
            }
            const hasDiffHighlight = Boolean(diffClasses && diffClasses.some(Boolean));
            if (meta.highlightedLines.size > 0 || hasDiffHighlight) {
              const hFrag = document.createDocumentFragment();
              for (let i = 1; i <= renderLineCap; i++) {
                const row = document.createElement('span');
                const dKind = diffClasses?.[i - 1];
                let cls = 'code-line-bg';
                const displayLine = baseLine + i - 1;
                if (meta.highlightedLines.has(i) || meta.highlightedLines.has(displayLine)) cls += ' active';
                if (dKind) cls += ` diff-${dKind}`;
                row.className = cls;
                hFrag.append(row);
              }
              highlightLayer.replaceChildren(hFrag);
              highlightLayer.hidden = false;
            } else {
              highlightLayer.replaceChildren();
              highlightLayer.hidden = true;
            }
            applyCollapseState(lineCount);
          };
          syncBlockMetaAndGutter(current);

          let lastClickedHighlightLine = null;
          const clearBlockHighlights = () => {
            const pos = getPos?.();
            if (!Number.isInteger(pos)) return false;
            const curParams = current.attrs.params || '';
            const meta = parseCodeFenceMeta(curParams);
            if (!meta.highlightedLines.size) return false;
            const nextParams = replaceCodeFenceHighlightedLines(curParams, new Set());
            if (nextParams === curParams) return false;
            lastClickedHighlightLine = null;
            view.dispatch(view.state.tr.setNodeMarkup(pos, null, { params: nextParams }));
            return true;
          };

          const applyTitleRename = nextTitle => {
            const pos = getPos?.();
            if (!Number.isInteger(pos)) return { changed: false, title: null };
            const curParams = current.attrs.params || '';
            const nextParams = replaceCodeFenceTitle(curParams, nextTitle);
            if (nextParams === curParams) {
              const curMeta = parseCodeFenceMeta(curParams);
              return { changed: false, title: curMeta.title || null };
            }
            view.dispatch(view.state.tr.setNodeMarkup(pos, null, { params: nextParams }));
            const nextMeta = parseCodeFenceMeta(nextParams);
            return { changed: true, title: nextMeta.title || null };
          };

          const startTitleInlineRename = () => {
            const existingInput = langGroup.querySelector('.code-block-title-input');
            if (existingInput) {
              existingInput.focus();
              existingInput.select();
              return true;
            }
            const curMeta = parseCodeFenceMeta(current.attrs.params || '');
            const input = document.createElement('input');
            input.type = 'text';
            input.className = 'code-block-title-input';
            input.value = curMeta.title || '';
            input.placeholder = '文件名或标题（如 src/app.ts，留空移除）';
            input.setAttribute('aria-label', '编辑代码块标题');
            metaBadge.hidden = true;
            metaBadge.after(input);

            let finished = false;
            const finish = commit => {
              if (finished) return;
              finished = true;
              const val = input.value;
              input.remove();
              metaBadge.hidden = false;
              if (commit) {
                const res = applyTitleRename(val);
                if (res.changed) {
                  options.codeTransformNotice?.(
                    res.title ? `已设置代码块标题「${res.title}」（可 Ctrl+Z 撤销）` : '已移除代码块标题（可 Ctrl+Z 撤销）',
                    false,
                  );
                }
              }
              view.focus();
            };

            input.addEventListener('keydown', ev => {
              ev.stopPropagation();
              if (ev.key === 'Enter') {
                ev.preventDefault();
                finish(true);
              } else if (ev.key === 'Escape') {
                ev.preventDefault();
                finish(false);
              }
            });
            input.addEventListener('blur', () => finish(true), { once: true });
            requestAnimationFrame(() => {
              input.focus();
              input.select();
            });
            return true;
          };

          metaBadge.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            startTitleInlineRename();
          });
          metaBadge.addEventListener('dblclick', event => {
            event.preventDefault();
            event.stopPropagation();
            startTitleInlineRename();
          });

          const controller = {
            getPos,
            get endPos() { const p = getPos(); return p == null ? -1 : p + current.nodeSize; },
            ensureExpanded() {
              if (dom.classList.contains('code-block-collapsed')) {
                userCollapsed = false;
                syncBlockMetaAndGutter(current);
              }
            },
            toggleLineNumbers: () => {
              const currentlyOn = dom.classList.contains('code-block-with-linenos');
              userToggledLineNumbers = !currentlyOn;
              this.codeBlockLineNumberOverrides.set(resolveWrapKey(current), userToggledLineNumbers);
              syncBlockMetaAndGutter(current);
              return userToggledLineNumbers;
            },
            clearHighlightedLines: clearBlockHighlights,
            renameTitle: applyTitleRename,
            startTitleInlineRename,
            copyAsCollapsible: () => {
              const rawCodeText = current.textContent || '';
              const rawParams = current.attrs.params || '';
              const detailsMd = formatCodeBlockAsCollapsible(rawCodeText, rawParams);
              try { navigator.clipboard?.writeText?.(detailsMd).catch(() => {}); } catch {}
              options.codeCopy?.(detailsMd, { collapsible: true });
              return detailsMd;
            },
            copyAsBlockquote: () => {
              const rawCodeText = current.textContent || '';
              const rawParams = current.attrs.params || '';
              const quoteMd = formatCodeBlockAsBlockquote(rawCodeText, rawParams);
              try { navigator.clipboard?.writeText?.(quoteMd).catch(() => {}); } catch {}
              options.codeCopy?.(quoteMd, { blockquote: true });
              return quoteMd;
            },
          };
          this.codeBlockControllers.set(dom, controller);

          gutter.addEventListener('pointerdown', event => {
            if (event.target.closest('.code-line-num')) {
              event.preventDefault();
              event.stopPropagation();
            }
          });
          gutter.addEventListener('click', event => {
            const lnEl = event.target.closest('.code-line-num');
            if (!lnEl) return;
            event.preventDefault();
            event.stopPropagation();
            const lineNum = Number(lnEl.dataset.lineNumber);
            if (!Number.isInteger(lineNum) || lineNum < 1) return;
            const pos = getPos?.();
            if (!Number.isInteger(pos)) return;
            const curParams = current.attrs.params || '';
            const anchor = event.shiftKey && Number.isInteger(lastClickedHighlightLine) ? lastClickedHighlightLine : null;
            const nextParams = toggleCodeFenceHighlightedLine(curParams, lineNum, anchor);
            lastClickedHighlightLine = lineNum;
            if (nextParams !== curParams) {
              view.dispatch(view.state.tr.setNodeMarkup(pos, null, { params: nextParams }));
            }
          });
          hlBadge.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            if (clearBlockHighlights()) {
              options.codeTransformNotice?.('已清除代码块高亮行标记（可 Ctrl+Z 撤销）', false);
            }
          });

          select.addEventListener('change', () => {
            const position = getPos();
            if (position != null) {
              const nextParams = replaceCodeFenceLanguage(current.attrs.params, select.value);
              view.dispatch(view.state.tr.setNodeMarkup(position, null, { params: nextParams }));
            }
          });
          const toggleCollapse = event => {
            event.preventDefault(); event.stopPropagation();
            const currentlyCollapsed = dom.classList.contains('code-block-collapsed');
            userCollapsed = !currentlyCollapsed;
            syncBlockMetaAndGutter(current);
          };
          collapseBtn.addEventListener('click', toggleCollapse);
          expandBtn.addEventListener('click', toggleCollapse);
          contentDOM.addEventListener('focusin', () => controller.ensureExpanded());
          contentDOM.addEventListener('pointerdown', () => controller.ensureExpanded());
          linesBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const currentlyOn = dom.classList.contains('code-block-with-linenos');
            userToggledLineNumbers = !currentlyOn;
            this.codeBlockLineNumberOverrides.set(resolveWrapKey(current), userToggledLineNumbers);
            syncBlockMetaAndGutter(current);
          });
          wrapBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const currentlyWrapped = dom.classList.contains('code-block-wrapped');
            userToggledWrap = !currentlyWrapped;
            this.codeBlockWrapOverrides.set(resolveWrapKey(current), userToggledWrap);
            syncBlockMetaAndGutter(current);
          });
          let copyTimer = null;
          let copyNumberedTimer = null;
          let copyCleanCmdTimer = null;
          let copyDiffNewTimer = null;
          let copyDetailsTimer = null;
          jumpChangeBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            if (!cachedJumpLines.length) return;
            controller.ensureExpanded();
            jumpCursor = (jumpCursor + 1) % cachedJumpLines.length;
            const targetLine = cachedJumpLines[jumpCursor];
            const isDiffNow = normalizeLanguage(parseCodeFenceMeta(current.attrs.params || '').language) === 'diff';
            jumpChangeBtn.textContent = isDiffNow
              ? `下一变更 (${jumpCursor + 1}/${cachedJumpLines.length})`
              : `下一高亮 (${jumpCursor + 1}/${cachedJumpLines.length})`;
            dom.dataset.activeJumpLine = String(targetLine);
            const hlRows = highlightLayer.children;
            const gutterRows = gutter.children;
            for (const el of hlRows) el.classList.remove('code-line-jump-target');
            for (const el of gutterRows) el.classList.remove('code-line-jump-target');
            const targetRow = hlRows[targetLine - 1];
            const targetGutter = gutterRows[targetLine - 1];
            if (targetRow) targetRow.classList.add('code-line-jump-target');
            if (targetGutter) targetGutter.classList.add('code-line-jump-target');
            const pane = this.container;
            if (pane) {
              const anchorEl = targetRow || targetGutter || pre;
              const paneRect = pane.getBoundingClientRect();
              const preRect = pre.getBoundingClientRect();
              const computedLineHeight = parseFloat(getComputedStyle(contentDOM).lineHeight) || 22;
              const lineTopInPre = 18 + (targetLine - 1) * computedLineHeight;
              const desiredTop = pane.scrollTop + (preRect.top - paneRect.top) + lineTopInPre - Math.min(120, paneRect.height * 0.28);
              pane.scrollTo({ top: Math.max(0, Math.round(desiredTop)), behavior: 'instant' });
              if (anchorEl && anchorEl !== pre) {
                clearTimeout(jumpPulseTimer);
                jumpPulseTimer = setTimeout(() => {
                  targetRow?.classList.remove('code-line-jump-target');
                  targetGutter?.classList.remove('code-line-jump-target');
                }, 1600);
              }
            }
          });
          copyDiffNewBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const rawCodeText = current.textContent || '';
            const cleanDiffCode = extractDiffNewCode(rawCodeText);
            try { navigator.clipboard?.writeText?.(cleanDiffCode).catch(() => {}); } catch {}
            options.codeCopy?.(cleanDiffCode, { cleanDiff: true });
            copyDiffNewBtn.dataset.copied = 'true';
            copyDiffNewBtn.textContent = '已复制新代码 ✓';
            clearTimeout(copyDiffNewTimer);
            copyDiffNewTimer = setTimeout(() => {
              delete copyDiffNewBtn.dataset.copied;
              copyDiffNewBtn.textContent = '复制新代码';
            }, 1600);
          });
          copyCleanCmdBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const rawCodeText = current.textContent || '';
            const rawParams = current.attrs.params || '';
            const cleanCmdText = stripShellPrompts(rawCodeText, rawParams);
            try { navigator.clipboard?.writeText?.(cleanCmdText).catch(() => {}); } catch {}
            options.codeCopy?.(cleanCmdText, { cleanCommand: true });
            copyCleanCmdBtn.dataset.copied = 'true';
            copyCleanCmdBtn.textContent = '已净拷命令 ✓';
            clearTimeout(copyCleanCmdTimer);
            copyCleanCmdTimer = setTimeout(() => {
              delete copyCleanCmdBtn.dataset.copied;
              copyCleanCmdBtn.textContent = '复制命令';
            }, 1600);
          });
          copyNumberedBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const rawCodeText = current.textContent || '';
            const meta = parseCodeFenceMeta(current.attrs.params || '');
            const activeLang = normalizeLanguage(meta.language);
            const cleanText = activeLang === 'ansi' ? stripAnsiSequences(rawCodeText) : rawCodeText;
            const numberedText = formatCodeWithLineNumbers(cleanText, meta.startLine || 1);
            try { navigator.clipboard?.writeText?.(numberedText).catch(() => {}); } catch {}
            options.codeCopy?.(numberedText, { numbered: true });
            copyNumberedBtn.dataset.copied = 'true';
            copyNumberedBtn.textContent = '已带行号复制 ✓';
            clearTimeout(copyNumberedTimer);
            copyNumberedTimer = setTimeout(() => {
              delete copyNumberedBtn.dataset.copied;
              copyNumberedBtn.textContent = '带行号复制';
            }, 1600);
          });
          copyDetailsBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const rawCodeText = current.textContent || '';
            const rawParams = current.attrs.params || '';
            const useQuote = Boolean(event.shiftKey);
            const snippetText = useQuote
              ? formatCodeBlockAsBlockquote(rawCodeText, rawParams)
              : formatCodeBlockAsCollapsible(rawCodeText, rawParams);
            try { navigator.clipboard?.writeText?.(snippetText).catch(() => {}); } catch {}
            options.codeCopy?.(snippetText, useQuote ? { blockquote: true } : { collapsible: true });
            copyDetailsBtn.dataset.copied = 'true';
            copyDetailsBtn.textContent = useQuote ? '已复制引用块 ✓' : '已复制折叠块 ✓';
            clearTimeout(copyDetailsTimer);
            copyDetailsTimer = setTimeout(() => {
              delete copyDetailsBtn.dataset.copied;
              copyDetailsBtn.textContent = '复制折叠块';
            }, 1600);
          });
          exportSnippetBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const rawCodeText = current.textContent || '';
            const rawParams = current.attrs.params || '';
            const meta = parseCodeFenceMeta(rawParams);
            const activeLang = normalizeLanguage(meta.language);
            const cleanText = activeLang === 'ansi' ? stripAnsiSequences(rawCodeText) : rawCodeText;
            const suggestedFilename = inferCodeSnippetFilename(rawParams, cleanText, options.documentStem?.() || 'snippet');
            options.codeExport?.(cleanText, { filename: suggestedFilename, language: activeLang, rawParams });
          });
          formatCodeBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const pos = getPos?.();
            if (!Number.isInteger(pos)) return;
            const rawCodeText = current.textContent || '';
            const rawParams = current.attrs.params || '';
            const meta = parseCodeFenceMeta(rawParams);
            const rawHead = String(rawParams).replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0]?.toLowerCase() || '';
            const formatted = formatStructuredCodeSnippet(rawCodeText, meta.language !== 'plaintext' ? meta.language : rawHead);
            if (formatted === null) {
              options.codeTransformNotice?.('代码块语法存在错误，无法自动格式化', true);
              return;
            }
            if (formatted === rawCodeText) {
              options.codeTransformNotice?.('当前代码块已是标准 2 空格格式', false);
              return;
            }
            const tr = view.state.tr.replaceWith(
              pos + 1,
              pos + current.nodeSize - 1,
              formatted ? schema.text(formatted) : [],
            );
            view.focus();
            view.dispatch(tr);
            options.codeTransformNotice?.('已格式化当前代码块（可 Ctrl+Z 撤销）', false);
          });
          normalizeIndentBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const pos = getPos?.();
            if (!Number.isInteger(pos)) return;
            const rawCodeText = current.textContent || '';
            const normalized = normalizeCodeBlockIndentation(rawCodeText, 2);
            if (normalized === rawCodeText) {
              options.codeTransformNotice?.('当前代码块缩进已规范，无需调整', false);
              return;
            }
            const tr = view.state.tr.replaceWith(
              pos + 1,
              pos + current.nodeSize - 1,
              normalized ? schema.text(normalized) : [],
            );
            view.focus();
            view.dispatch(tr);
            options.codeTransformNotice?.('已规范代码块缩进并清理多余空白（可 Ctrl+Z 撤销）', false);
          });
          selectAllBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const pos = getPos?.();
            if (!Number.isInteger(pos)) return;
            const from = pos + 1;
            const to = pos + current.nodeSize - 1;
            if (to <= from) return;
            view.focus();
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
            options.codeTransformNotice?.('已全选当前代码块内容', false);
          });
          copyBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const rawCodeText = current.textContent || '';
            const meta = parseCodeFenceMeta(current.attrs.params || '');
            const activeLang = normalizeLanguage(meta.language);
            const strippedAnsi = activeLang === 'ansi' ? stripAnsiSequences(rawCodeText) : rawCodeText;
            const cleanText = stripCodeLineNumberPrefixes(strippedAnsi);
            const useNumbered = Boolean(event.shiftKey);
            const codeText = useNumbered ? formatCodeWithLineNumbers(cleanText, meta.startLine || 1) : cleanText;
            try { navigator.clipboard?.writeText?.(codeText).catch(() => {}); } catch {}
            options.codeCopy?.(codeText, { numbered: useNumbered });
            copyBtn.dataset.copied = 'true';
            copyBtn.textContent = '已复制 ✓';
            clearTimeout(copyTimer);
            copyTimer = setTimeout(() => {
              delete copyBtn.dataset.copied;
              copyBtn.textContent = '复制代码';
            }, 1600);
          });
          dom.addEventListener('copy', event => {
            const sel = window.getSelection?.();
            if (!sel || sel.isCollapsed) return;
            const anchorEl = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
            const focusEl = sel.focusNode?.nodeType === 1 ? sel.focusNode : sel.focusNode?.parentElement;
            if (!dom.contains(anchorEl) && !dom.contains(focusEl)) return;
            if (dom.contains(anchorEl) && dom.contains(focusEl)) {
              const range = sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
              if (!range) return;
              const codeRange = document.createRange();
              codeRange.selectNodeContents(contentDOM);
              if (range.compareBoundaryPoints(Range.END_TO_START, codeRange) >= 0 || range.compareBoundaryPoints(Range.START_TO_END, codeRange) <= 0) {
                return;
              }
              const clipped = range.cloneRange();
              if (clipped.compareBoundaryPoints(Range.START_TO_START, codeRange) < 0) {
                clipped.setStart(codeRange.startContainer, codeRange.startOffset);
              }
              if (clipped.compareBoundaryPoints(Range.END_TO_END, codeRange) > 0) {
                clipped.setEnd(codeRange.endContainer, codeRange.endOffset);
              }
              const pureCode = stripCodeLineNumberPrefixes(clipped.toString());
              if (event.clipboardData) {
                event.clipboardData.setData('text/plain', pureCode);
                event.preventDefault();
                event.stopPropagation();
              }
            }
          });
          return {
            dom,
            contentDOM,
            stopEvent: event => toolbar.contains(event.target) || expandBar.contains(event.target) || gutter.contains(event.target),
            ignoreMutation: mutation => !contentDOM.contains(mutation.target),
            update(next) { if (next.type !== current.type) return false; current = next; syncBlockMetaAndGutter(next); return true; },
            destroy: () => { this.codeBlockControllers.delete(dom); },
          };
        },
        image: (node, view, getPos) => {
          if (isImagePlaceholder(node.attrs.src)) {
            const dom = document.createElement('span');
            dom.className = 'image-placeholder'; dom.dataset.imagePlaceholder = node.attrs.src;
            dom.contentEditable = 'false'; dom.setAttribute('role', 'img');
            dom.title = readableImagePath(node.attrs.src);
            const label = '图片占位：' + (node.attrs.alt || readableImagePath(node.attrs.src));
            dom.setAttribute('aria-label', label);
            dom.append(createElement(ImageIcon, { width: 24, height: 24, 'aria-hidden': 'true' }));
            const text = document.createElement('span'); text.textContent = label; dom.append(text);
            return { dom, ignoreMutation: () => true };
          }
          const dom = document.createElement('img');
          let current = node;
          const applyAttrs = attrs => {
            const layout = parseImageLayout(attrs.title);
            dom.dataset.imageSource = attrs.src;
            dom.dataset.imageAlt = attrs.alt || '图片';
            dom.dataset.imageWidth = String(layout.width);
            dom.dataset.imageAlign = layout.align;
            dom.alt = attrs.alt || '图片';
            dom.title = layout.cleanTitle || attrs.alt || '图片';
          };
          applyAttrs(current.attrs);
          dom.src = options.asset(current.attrs.src);
          dom.loading = 'lazy';
          dom.decoding = 'async';
          dom.classList.add('document-image');
          const selectImageNode = () => {
            const pos = getPos?.();
            if (Number.isInteger(pos) && pos >= 0 && pos < view.state.doc.content.size) {
              const targetNode = view.state.doc.nodeAt(pos);
              if (targetNode && targetNode.type.name === 'image') {
                view.focus();
                view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
              }
            }
            dom.dataset.imageSelected = 'true';
            options.imageSelect?.(dom, getPos, () => current.attrs);
          };
          dom.addEventListener('click', event => {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey) return;
            event.preventDefault();
            event.stopPropagation();
            selectImageNode();
          });
          dom.addEventListener('dblclick', event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            selectImageNode();
            if (options.imageOpenWindow) options.imageOpenWindow(current.attrs.src, current.attrs.alt);
            else options.image?.(current.attrs.src, current.attrs.alt);
          });
          const notifyHover = () => options.imageHover?.(dom, getPos, () => current.attrs);
          dom.addEventListener('pointerenter', notifyHover);
          dom.addEventListener('mouseenter', notifyHover);
          dom.addEventListener('pointermove', notifyHover);
          dom.addEventListener('pointerleave', event => options.imageLeave?.(dom, event));
          dom.addEventListener('mouseleave', event => options.imageLeave?.(dom, event));
          dom.addEventListener('error', () => { dom.classList.add('image-missing'); dom.alt = '图片不可用: ' + (current.attrs.alt || current.attrs.src); options.imageError?.(current.attrs.src, dom); });
          dom.addEventListener('load', () => { dom.classList.remove('image-missing'); dom.alt = current.attrs.alt || '图片'; options.imageLoaded?.(current.attrs.src, dom); });
          return {
            dom,
            selectNode() {
              dom.dataset.imageSelected = 'true';
              options.imageSelect?.(dom, getPos, () => current.attrs);
            },
            deselectNode() {
              delete dom.dataset.imageSelected;
              options.imageDeselect?.(dom);
            },
            update(next) {
              if (next.type !== current.type || isImagePlaceholder(next.attrs.src)) return false;
              const prevSrc = current.attrs.src;
              current = next;
              applyAttrs(current.attrs);
              if (current.attrs.src !== prevSrc) dom.src = options.asset(current.attrs.src);
              return true;
            },
            destroy() {
              options.imageDestroy?.(dom);
            },
          };
        },
      },
      dispatchTransaction: transaction => this.dispatch(transaction),
      handleScrollToSelection: () => {
        if (!this.pointerSelecting) return false;
        const rect = element.getBoundingClientRect();
        return this.pointerClientY >= rect.top + 24 && this.pointerClientY <= rect.bottom - 24;
      },
      handleDOMEvents: {
        mousedown: (view, event) => {
          if (event.target.closest('[data-footnote-ref], [data-footnote-backref]')) {
            event.preventDefault();
            return true;
          }
          return false;
        },
        mouseover: (_view, event) => {
          const anchor = event.target.closest?.('a[href]');
          if (anchor && !anchor.closest('.document-toc, .heading-fold-summary')) {
            options.linkHover?.(anchor, () => this.resolveAnchorLinkSpan(anchor));
          }
          return false;
        },
        mouseout: (_view, event) => {
          const anchor = event.target.closest?.('a[href]');
          if (anchor && !anchor.closest('.document-toc, .heading-fold-summary')) {
            if (!event.relatedTarget || !anchor.contains(event.relatedTarget)) {
              options.linkLeave?.(anchor, event);
            }
          }
          return false;
        },
        focus: () => { this.flush(); options.focus('rich'); },
        paste: (view, event) => options.paste(event),
        drop: (view, event) => options.drop(event),
      },
      handleClickOn: (view, position, node, nodePosition, event) => {
        const link = event.target.closest('a');
        if (link?.getAttribute('href')?.startsWith('#')) {
          event.preventDefault();
          this.navigateFragment(link.getAttribute('href'));
          return true;
        }
        if (link && (event.ctrlKey || event.metaKey)) { options.link(link.href); return true; }
        return false;
      },
    });
    this.view.dom.style.overflowAnchor = 'none';
    this.onWindowPointerMove = event => {
      if (!this.pointerSelecting) return;
      if ((event.buttons & 1) === 0) {
        this.pointerSelecting = false;
        return;
      }
      this.pointerClientY = event.clientY;
    };
    this.onWindowPointerEnd = () => {
      if (!this.pointerSelecting) return;
      this.pointerSelecting = false;
    };
    window.addEventListener('pointermove', this.onWindowPointerMove, { passive: true, capture: true });
    window.addEventListener('pointerup', this.onWindowPointerEnd, { passive: true, capture: true });
    window.addEventListener('pointercancel', this.onWindowPointerEnd, { passive: true, capture: true });
    window.addEventListener('dragstart', this.onWindowPointerEnd, { passive: true, capture: true });
    window.addEventListener('blur', this.onWindowPointerEnd, { passive: true });
    element.addEventListener('wheel', () => {
      if (this.pointerSelecting) this.pointerSelecting = false;
    }, { passive: true });
    element.addEventListener('pointerdown', event => {
      if (event.target.closest('.task-list-checkbox, [data-task-list-filter-pending], [data-task-list-toggle-all], [data-task-list-copy], [data-task-list-due-today], [data-task-list-sort], [data-task-list-prune], .task-list-summary-bar, [data-footnote-ref], [data-footnote-backref], .heading-fold-btn, .heading-fold-summary, [data-callout-switch], [data-callout-cycle], [data-callout-fold], [data-callout-default-fold], [data-callout-rename], .callout-title-input, .code-block-title-input')) {
        this.pointerSelecting = false;
        event.stopPropagation();
        return;
      }
      if (event.button === 0) {
        const rect = element.getBoundingClientRect();
        const scrollbarWidth = Math.max(14, element.offsetWidth - element.clientWidth);
        if (event.clientX < rect.right - scrollbarWidth && !event.target.closest('.table-placeholder')) {
          this.pointerSelecting = true;
          this.pointerClientY = event.clientY;
        }
      }
      const fragment = event.target.closest('a[href^="#"]:not([data-heading-index])');
      if (fragment && event.button === 0) {
        this.pointerSelecting = false;
        event.preventDefault(); event.stopPropagation();
        this.navigateFragment(fragment.getAttribute('href'));
        return;
      }
      const link = event.target.closest('.document-toc a[data-heading-index]');
      if (link && event.button === 0) {
        this.pointerSelecting = false;
        event.preventDefault(); event.stopPropagation();
        this.navigateHeading(headingIntent(documentHeadings(this.parsed.doc), Number(link.dataset.headingIndex)));
        return;
      }
      this.flush();
    }, true);
    element.addEventListener('click', event => {
      const foldTarget = event.target.closest('.heading-fold-btn, .heading-fold-summary');
      if (foldTarget) {
        event.preventDefault();
        event.stopPropagation();
        this.toggleHeadingFold(foldTarget.dataset.headingId);
        return;
      }
      const calloutSwitch = event.target.closest('[data-callout-switch]');
      if (calloutSwitch) {
        event.preventDefault();
        event.stopPropagation();
        this.flush();
        this.switchCalloutType(Number(calloutSwitch.dataset.calloutNodePos), calloutSwitch.dataset.calloutSwitch);
        return;
      }
      const calloutCycle = event.target.closest('[data-callout-cycle]');
      if (calloutCycle) {
        event.preventDefault();
        event.stopPropagation();
        this.flush();
        this.cycleCalloutType(Number(calloutCycle.dataset.calloutCycle));
        return;
      }
      const calloutFold = event.target.closest('[data-callout-fold]');
      if (calloutFold) {
        event.preventDefault();
        event.stopPropagation();
        this.toggleCalloutFold(Number(calloutFold.dataset.calloutFold));
        return;
      }
      const calloutDefaultFold = event.target.closest('[data-callout-default-fold]');
      if (calloutDefaultFold) {
        event.preventDefault();
        event.stopPropagation();
        this.flush();
        const res = this.cycleCalloutDefaultFold(Number(calloutDefaultFold.dataset.calloutDefaultFold));
        if (res) options.calloutAction?.({ action: 'default-fold', result: res });
        return;
      }
      const calloutRename = event.target.closest('[data-callout-rename]');
      if (calloutRename) {
        event.preventDefault();
        event.stopPropagation();
        this.flush();
        this.startCalloutTitleInlineRename(Number(calloutRename.dataset.calloutRename));
        return;
      }
      const taskFilterBtn = event.target.closest('[data-task-list-filter-pending]');
      if (taskFilterBtn) {
        event.preventDefault();
        event.stopPropagation();
        const filtered = this.toggleTaskListPendingFilter(Number(taskFilterBtn.dataset.taskListFilterPending));
        if (filtered) options.taskListAction?.({ action: 'filter-pending', result: filtered });
        return;
      }
      const taskToggleAllBtn = event.target.closest('[data-task-list-toggle-all]');
      if (taskToggleAllBtn) {
        event.preventDefault();
        event.stopPropagation();
        this.flush();
        const toggled = this.toggleAllTaskListItems(Number(taskToggleAllBtn.dataset.taskListToggleAll));
        if (toggled) options.taskListAction?.({ action: 'toggle-all', result: toggled });
        return;
      }
      const taskCopyBtn = event.target.closest('[data-task-list-copy]');
      if (taskCopyBtn) {
        event.preventDefault();
        event.stopPropagation();
        const mode = event.shiftKey ? 'completed' : 'pending';
        const copied = this.copyTaskListItems(mode, Number(taskCopyBtn.dataset.taskListCopy));
        if (copied) options.taskListAction?.({ action: 'copy-tasks', result: copied });
        return;
      }
      const taskDueBtn = event.target.closest('[data-task-list-due-today]');
      if (taskDueBtn) {
        event.preventDefault();
        event.stopPropagation();
        this.flush();
        const dueResult = this.toggleActiveTaskDueDate(formatLocalIsoDate(), Number(taskDueBtn.dataset.taskListDueToday));
        if (dueResult) options.taskListAction?.({ action: 'due-today', result: dueResult });
        return;
      }
      const taskSortBtn = event.target.closest('[data-task-list-sort]');
      if (taskSortBtn) {
        event.preventDefault();
        event.stopPropagation();
        this.flush();
        const sorted = this.sortTaskListCompleted(Number(taskSortBtn.dataset.taskListSort));
        if (sorted) options.taskListAction?.({ action: 'sort', count: sorted });
        return;
      }
      const taskPruneBtn = event.target.closest('[data-task-list-prune]');
      if (taskPruneBtn) {
        event.preventDefault();
        event.stopPropagation();
        this.flush();
        const pruned = this.pruneTaskListCompleted(Number(taskPruneBtn.dataset.taskListPrune));
        if (pruned) options.taskListAction?.({ action: 'prune', count: pruned });
        return;
      }
      const taskCheckbox = event.target.closest('.task-list-checkbox');
      if (!taskCheckbox) return;
      event.preventDefault();
      event.stopPropagation();
      this.flush();
      this.toggleTaskCheckbox(Number(taskCheckbox.dataset.taskCharPos));
    }, true);
    element.addEventListener('dblclick', event => {
      const calloutTitle = event.target.closest('[data-callout-title]');
      if (calloutTitle) {
        event.preventDefault();
        event.stopPropagation();
        this.flush();
        this.startCalloutTitleInlineRename(Number(calloutTitle.dataset.calloutTitle), calloutTitle);
      }
    }, true);
    element.addEventListener('scroll', () => {
      options.scroll('rich');
      this.scheduleSearchWindowRefresh();
    }, { passive: true });
    this.disposeHighlighting = onCodeHighlightingReady(() => this.refresh());
    options.parsed?.(this.parsed.doc);
  }

  refreshContents() {
    if (!this.contentsViews.size) return;
    const headings = documentHeadings(this.parsed.doc);
    for (const element of this.contentsViews) renderTableOfContents(element, headings);
  }

  navigateHeading(intent) {
    this.flush();
    const heading = resolveHeadingIntent(documentHeadings(this.parsed.doc), intent);
    const range = heading && findRangeByPosition(this.parsed.ranges, heading.position);
    if (heading) this.options.navigate(range?.from ?? sourcePosition(this.parsed, heading.position + 1));
  }

  navigateFragment(href) {
    this.flush();
    const position = fragmentTarget(this.parsed.doc, href);
    if (position !== null) this.options.navigate(sourcePosition(this.parsed, position));
  }

  getFootnoteDefinition(id) {
    return this.footnotes?.get(String(id)) || null;
  }

  getFootnoteCitationCount(id) {
    return this.footnoteRefCounts?.get(String(id)) || 0;
  }

  getFragmentPreview(href) {
    return inspectFragmentPreview(this.parsed?.doc, href);
  }

  getEquationDefinition(tag) {
    if (!tag || !this.parsed?.doc) return null;
    const map = numberedEquations(this.parsed.doc);
    return map.get(String(tag).trim()) || null;
  }

  flashEquationByTag(tag) {
    if (!tag) return false;
    const eqEl = this.container?.querySelector?.(`[data-math-tag="${CSS.escape(String(tag))}"]`);
    if (!eqEl) return false;
    eqEl.scrollIntoView?.({ behavior: 'instant', block: 'center' });
    eqEl.dataset.equationFlash = 'true';
    setTimeout(() => { delete eqEl.dataset.equationFlash; }, 1200);
    return true;
  }

  updateImageLayout(pos, patch) {
    this.flush();
    if (!Number.isInteger(pos)) return false;
    const node = this.view.state.doc.nodeAt(pos);
    if (!node || node.type.name !== 'image') return false;
    const nextTitle = formatImageLayout(node.attrs.title, patch);
    if ((nextTitle || null) === (node.attrs.title || null)) return false;
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, title: nextTitle }));
    this.flush();
    return true;
  }

  updateImageSource(pos, nextSrc) {
    this.flush();
    if (!Number.isInteger(pos) || !nextSrc) return false;
    const node = this.view.state.doc.nodeAt(pos);
    if (!node || node.type.name !== 'image') return false;
    const cleanSrc = String(nextSrc).trim();
    if (!cleanSrc || cleanSrc === node.attrs.src) return false;
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, null, { ...node.attrs, src: cleanSrc }));
    this.flush();
    return true;
  }

  alignLiveBlocks(doc) {
    if (!this.parsed || !doc) return null;
    if (doc.content.size === this.parsed.doc.content.size && doc.childCount === (this.parsed.ranges?.length || 0)) {
      return null;
    }
    if (this._liveAlignmentCache && this._liveAlignmentCache.doc === doc && this._liveAlignmentCache.parsed === this.parsed) {
      return this._liveAlignmentCache.result;
    }
    const ranges = this.parsed.ranges || [];
    const blockToRange = new Int32Array(doc.childCount).fill(-1);
    const blockStartInLive = new Int32Array(doc.childCount);
    const rangeToLivePos = new Int32Array(ranges.length);
    const rangeToLiveEnd = new Int32Array(ranges.length);
    let rangeCursor = 0;
    let offset = 0;
    let valid = true;
    for (let b = 0; b < doc.childCount; b++) {
      blockStartInLive[b] = offset;
      const child = doc.child(b);
      if (child.type.name === 'paragraph' && child.childCount === 0) {
        offset += child.nodeSize;
        continue;
      }
      if (rangeCursor >= ranges.length) {
        valid = false;
        break;
      }
      const r = ranges[rangeCursor];
      if (child.nodeSize !== (r.end - r.position) || child.type.name !== r.node?.type?.name) {
        valid = false;
        break;
      }
      blockToRange[b] = rangeCursor;
      rangeToLivePos[rangeCursor] = offset;
      rangeToLiveEnd[rangeCursor] = offset + child.nodeSize;
      rangeCursor++;
      offset += child.nodeSize;
    }
    if (rangeCursor !== ranges.length) valid = false;
    const result = valid ? { blockToRange, blockStartInLive, rangeToLivePos, rangeToLiveEnd } : null;
    this._liveAlignmentCache = { doc, parsed: this.parsed, result };
    return result;
  }

  canAlignLiveDoc(doc) {
    if (!this.parsed || !doc) return false;
    if (doc.content.size === this.parsed.doc.content.size) return true;
    return Boolean(this.alignLiveBlocks(doc));
  }

  parsedPosToLivePos(doc, parsedPos) {
    if (!this.parsed || !doc || doc.content.size === this.parsed.doc.content.size) return parsedPos;
    const align = this.alignLiveBlocks(doc);
    if (!align) return Math.max(0, Math.min(parsedPos, doc.content.size));
    const ranges = this.parsed.ranges || [];
    if (!ranges.length) return 0;
    let lo = 0;
    let hi = ranges.length - 1;
    let matched = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = ranges[mid];
      if (parsedPos < r.position) {
        hi = mid - 1;
      } else if (parsedPos > r.end) {
        lo = mid + 1;
      } else {
        matched = mid;
        break;
      }
    }
    if (matched >= 0) {
      const r = ranges[matched];
      const delta = align.rangeToLivePos[matched] - r.position;
      return Math.max(0, Math.min(doc.content.size, parsedPos + delta));
    }
    if (parsedPos <= ranges[0].position) return 0;
    return doc.content.size;
  }

  livePosToParsedPos(doc, livePos) {
    if (!this.parsed || !doc || doc.content.size === this.parsed.doc.content.size) return livePos;
    const align = this.alignLiveBlocks(doc);
    if (!align) return Math.max(0, Math.min(livePos, this.parsed.doc.content.size));
    const clamped = Math.max(0, Math.min(livePos, doc.content.size));
    const $pos = doc.resolve(clamped);
    const topIdx = $pos.index(0);
    const ranges = this.parsed.ranges || [];
    const matchedRangeIdx = topIdx < align.blockToRange.length ? align.blockToRange[topIdx] : -1;
    if (matchedRangeIdx >= 0 && ranges[matchedRangeIdx]) {
      const targetRange = ranges[matchedRangeIdx];
      const blockStart = $pos.depth >= 1 ? $pos.before(1) : align.blockStartInLive[topIdx];
      const offsetInBlock = Math.max(0, clamped - blockStart);
      return Math.min(targetRange.end, targetRange.position + offsetInBlock);
    }
    for (let b = Math.min(topIdx - 1, align.blockToRange.length - 1); b >= 0; b--) {
      const prevIdx = align.blockToRange[b];
      if (prevIdx >= 0 && ranges[prevIdx]) return ranges[prevIdx].end;
    }
    return 0;
  }

  resolveLiveProsePos(doc, sourceOffset) {
    if (!this.parsed) return 0;
    const parsedPos = prosePosition(this.parsed, sourceOffset);
    return this.parsedPosToLivePos(doc, parsedPos);
  }

  resolveLiveSourcePos(doc, pos, association = 1) {
    if (!this.parsed) return 0;
    if (!doc || doc.content.size === this.parsed.doc.content.size) {
      return sourcePosition(this.parsed, pos, association);
    }
    const clamped = Math.max(0, Math.min(pos, doc.content.size));
    const $pos = doc.resolve(clamped);
    const topIdx = $pos.index(0);
    const ranges = this.parsed.ranges || [];
    const align = this.alignLiveBlocks(doc);
    let blockToRange = align?.blockToRange;
    if (!blockToRange) {
      let rangeCursor = 0;
      blockToRange = new Array(doc.childCount).fill(-1);
      for (let b = 0; b < doc.childCount && rangeCursor < ranges.length; b++) {
        const child = doc.child(b);
        if (child.type.name === 'paragraph' && child.childCount === 0) continue;
        blockToRange[b] = rangeCursor++;
      }
    }
    const matchedRangeIdx = topIdx < blockToRange.length ? blockToRange[topIdx] : -1;
    if (matchedRangeIdx >= 0 && ranges[matchedRangeIdx]) {
      const targetRange = ranges[matchedRangeIdx];
      const blockStartInLive = $pos.depth >= 1 ? $pos.before(1) : clamped;
      const offsetInBlock = Math.max(0, clamped - blockStartInLive);
      const mappedProsePos = Math.min(targetRange.end, targetRange.position + offsetInBlock);
      return sourcePosition(this.parsed, mappedProsePos, association);
    }
    // Cursor is inside a newly created empty paragraph not yet serialized to Markdown:
    // map to the gap immediately after the preceding serialized block (or 0 if before all blocks).
    for (let b = Math.min(topIdx - 1, blockToRange.length - 1); b >= 0; b--) {
      const prevIdx = blockToRange[b];
      if (prevIdx >= 0 && ranges[prevIdx]) {
        const afterPrev = ranges[prevIdx].to;
        const src = this.parsed.source || '';
        if (afterPrev < src.length && src[afterPrev] === '\n') {
          return afterPrev + 1 <= src.length ? afterPrev + 1 : afterPrev;
        }
        return afterPrev;
      }
    }
    return 0;
  }

  reportCurrentSelection() {
    if (!this.view || !this.parsed) return;
    const { selection, doc } = this.view.state;
    const from = this.resolveLiveSourcePos(doc, selection.from, 1);
    const to = this.hasTextSelection ? this.resolveLiveSourcePos(doc, selection.to, -1) : from;
    this.options.selection(from, to);
  }

  posAtClientCoords(clientX, clientY) {
    if (!this.view || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    try {
      const found = this.view.posAtCoords({ left: clientX, top: clientY });
      return found && Number.isInteger(found.pos) ? found.pos : null;
    } catch {
      return null;
    }
  }

  getSelectedImageInfo() {
    const state = this.view?.state;
    if (!state) return null;
    const { selection, doc } = state;
    if (selection instanceof NodeSelection && selection.node?.type.name === 'image') {
      const pos = selection.from;
      const dom = this.view.nodeDOM(pos);
      return { pos, node: selection.node, attrs: selection.node.attrs, dom: dom instanceof HTMLElement ? dom : null };
    }
    return null;
  }

  selectImageAt(pos) {
    if (!this.view || !Number.isInteger(pos)) return false;
    const { state } = this.view;
    if (pos < 0 || pos >= state.doc.content.size) return false;
    const node = state.doc.nodeAt(pos);
    if (!node || node.type.name !== 'image') return false;
    this.view.focus();
    this.view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos)));
    return true;
  }

  deleteImageAt(pos) {
    this.flush();
    if (!this.view || !Number.isInteger(pos)) return false;
    const { state } = this.view;
    if (pos < 0 || pos >= state.doc.content.size) return false;
    const node = state.doc.nodeAt(pos);
    if (!node || node.type.name !== 'image') return false;
    const $pos = state.doc.resolve(pos);
    let deleteFrom = pos;
    let deleteTo = pos + node.nodeSize;
    if ($pos.depth >= 1 && $pos.parent.type.name === 'paragraph' && $pos.parent.childCount === 1) {
      deleteFrom = $pos.before($pos.depth);
      deleteTo = $pos.after($pos.depth);
    }
    let tr = state.tr.delete(deleteFrom, deleteTo);
    if (tr.doc.childCount === 0) {
      tr = tr.insert(0, schema.nodes.paragraph.create());
    }
    const safeCursor = Math.min(Math.max(0, deleteFrom), tr.doc.content.size);
    tr.setSelection(TextSelection.near(tr.doc.resolve(safeCursor)));
    this.view.focus();
    this.view.dispatch(tr);
    this.flush();
    return true;
  }

  insertImageAt(attributes, explicitTargetPos = null) {
    // Only flush if there is a pending external source update; do NOT wipe live empty paragraphs in view.state!
    if (this.pending !== undefined) this.flush();
    if (!this.view || !attributes?.src) return null;
    const { state } = this.view;
    const imageNode = schema.nodes.image.create({
      src: attributes.src,
      alt: attributes.alt || '',
      title: attributes.title || null,
    });
    const imageParagraph = schema.nodes.paragraph.create(null, imageNode);

    const rawPos = Number.isInteger(explicitTargetPos) ? explicitTargetPos : state.selection.from;
    const clampedPos = Math.max(0, Math.min(rawPos, state.doc.content.size));
    let tr = state.tr;

    if (!Number.isInteger(explicitTargetPos) && !state.selection.empty && !(state.selection instanceof NodeSelection)) {
      tr = tr.replaceSelectionWith(imageParagraph, false);
    } else if (!Number.isInteger(explicitTargetPos) && state.selection instanceof NodeSelection && state.selection.node?.type.name === 'image') {
      // Insert immediately after the currently selected image block
      const $sel = state.doc.resolve(state.selection.from);
      const afterBlock = $sel.depth >= 1 ? $sel.after(1) : state.selection.to;
      tr = tr.insert(afterBlock, imageParagraph);
    } else {
      const $pos = state.doc.resolve(clampedPos);
      if ($pos.depth === 0) {
        tr = tr.insert(clampedPos, imageParagraph);
      } else {
        const parent = $pos.parent;
        const topDepth = 1;
        const topNode = $pos.node(topDepth);
        const beforeTop = $pos.before(topDepth);
        const afterTop = $pos.after(topDepth);

        if (parent.type.name === 'paragraph' && parent.childCount === 0 && $pos.depth === 1) {
          // Cursor sits inside an empty top-level paragraph (e.g. user pressed Enter in a new .md):
          // replace that exact empty paragraph with the image paragraph so it lands right on the cursor line!
          tr = tr.replaceWith(beforeTop, afterTop, imageParagraph);
        } else if ($pos.depth === 1 && (topNode.type.name === 'paragraph' || topNode.type.name === 'heading')) {
          if ($pos.parentOffset === 0) {
            // Cursor at the very beginning of a non-empty paragraph/heading -> insert right before this block
            tr = tr.insert(beforeTop, imageParagraph);
          } else if ($pos.parentOffset >= parent.content.size) {
            // Cursor at the end of a non-empty paragraph/heading -> insert right after this block
            tr = tr.insert(afterTop, imageParagraph);
          } else {
            // Cursor in the middle of a paragraph/heading -> split cleanly and place image paragraph in between
            const tempSel = TextSelection.create(state.doc, clampedPos);
            tr = state.tr.setSelection(tempSel).replaceSelectionWith(imageParagraph, false);
          }
        } else if (parent.type.name === 'paragraph' && parent.childCount === 0) {
          // Empty paragraph inside list_item / blockquote
          tr = tr.insert(clampedPos, imageNode);
        } else {
          // Inside table / code_block / list_item / other container -> insert image paragraph right after the top-level block (or at selection)
          if (topNode.type.name === 'code_block' || topNode.type.name === 'table' || topNode.type.name === 'mermaid' || topNode.type.name === 'math_block' || topNode.type.name === 'horizontal_rule') {
            tr = tr.insert(afterTop, imageParagraph);
          } else {
            const tempSel = TextSelection.create(state.doc, clampedPos);
            tr = state.tr.setSelection(tempSel).replaceSelectionWith(imageParagraph, false);
          }
        }
      }
    }

    // Find the inserted image node position in `tr.doc` so we can place cursor / return next insertion anchor
    let insertedImagePos = -1;
    let nextInsertPos = tr.selection.to;
    tr.doc.descendants((node, pos) => {
      if (node === imageNode) {
        insertedImagePos = pos;
        const $img = tr.doc.resolve(pos);
        nextInsertPos = $img.depth >= 1 ? $img.after(1) : pos + node.nodeSize;
        return false;
      }
      return true;
    });

    if (insertedImagePos >= 0 && insertedImagePos < tr.doc.content.size) {
      const safeAfter = Math.min(nextInsertPos, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(safeAfter), 1));
    }

    this.view.focus();
    this.view.dispatch(tr.scrollIntoView());
    return {
      imagePos: insertedImagePos,
      nextProsePos: nextInsertPos,
      sourceCursor: this.resolveLiveSourcePos(this.view.state.doc, this.view.state.selection.from, 1),
    };
  }

  resolveLinkMarkAtPos(pos) {
    const state = this.view?.state;
    if (!state || !Number.isInteger(pos)) return null;
    const linkType = schema.marks.link;
    if (!linkType) return null;
    const clamped = Math.max(0, Math.min(pos, state.doc.content.size));
    const $pos = state.doc.resolve(clamped);
    const parent = $pos.parent;
    if (!parent.isTextblock) return null;
    const parentStart = $pos.start();
    const indexInfo = parent.childAfter($pos.parentOffset);
    let targetChild = indexInfo.node;
    let targetIndex = indexInfo.index;
    if ((!targetChild || !linkType.isInSet(targetChild.marks)) && $pos.parentOffset > 0) {
      const prevInfo = parent.childBefore($pos.parentOffset);
      if (prevInfo.node && linkType.isInSet(prevInfo.node.marks)) {
        targetChild = prevInfo.node;
        targetIndex = prevInfo.index;
      }
    }
    const linkMark = targetChild && linkType.isInSet(targetChild.marks);
    if (!linkMark) return null;
    let startIdx = targetIndex;
    while (startIdx > 0) {
      const prev = parent.child(startIdx - 1);
      const prevMark = linkType.isInSet(prev.marks);
      if (!prevMark || prevMark.attrs.href !== linkMark.attrs.href) break;
      startIdx--;
    }
    let endIdx = targetIndex + 1;
    while (endIdx < parent.childCount) {
      const next = parent.child(endIdx);
      const nextMark = linkType.isInSet(next.marks);
      if (!nextMark || nextMark.attrs.href !== linkMark.attrs.href) break;
      endIdx++;
    }
    let from = parentStart;
    for (let i = 0; i < startIdx; i++) from += parent.child(i).nodeSize;
    let to = from;
    for (let i = startIdx; i < endIdx; i++) to += parent.child(i).nodeSize;
    const text = state.doc.textBetween(from, to, '');
    return {
      from,
      to,
      text,
      href: String(linkMark.attrs.href || ''),
      title: linkMark.attrs.title || null,
    };
  }

  resolveAnchorLinkSpan(anchorEl) {
    if (!anchorEl || !this.view || !anchorEl.isConnected) return null;
    try {
      const insidePos = this.view.posAtDOM(anchorEl, 0);
      return this.resolveLinkMarkAtPos(insidePos);
    } catch {
      return null;
    }
  }

  findActiveLinkContext(state = this.view?.state) {
    if (!state) return null;
    return this.resolveLinkMarkAtPos(state.selection.from);
  }

  updateLinkAtRange(from, to, { text, href, title = null } = {}) {
    this.flush();
    const state = this.view?.state;
    const linkType = schema.marks.link;
    if (!state || !linkType || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > state.doc.content.size || from >= to) {
      return false;
    }
    const cleanHref = String(href ?? '').trim();
    if (!cleanHref) return false;
    const currentSpan = this.resolveLinkMarkAtPos(from);
    const nextText = String(text ?? '').trim() || (currentSpan?.text || cleanHref);
    const nextTitle = title ? String(title) : (currentSpan?.title || null);
    const newLinkMark = linkType.create({ href: cleanHref, title: nextTitle });
    let tr = state.tr;
    if (currentSpan && nextText === currentSpan.text && from === currentSpan.from && to === currentSpan.to) {
      if (cleanHref === currentSpan.href && nextTitle === currentSpan.title) return false;
      tr = tr.removeMark(from, to, linkType).addMark(from, to, newLinkMark);
    } else {
      const $from = state.doc.resolve(from);
      const preservedMarks = $from.marks().filter(m => m.type !== linkType);
      const replacementNode = schema.text(nextText, [...preservedMarks, newLinkMark]);
      tr = tr.replaceWith(from, to, replacementNode);
    }
    const cursorEnd = Math.min(from + nextText.length, tr.doc.content.size);
    tr.setSelection(TextSelection.near(tr.doc.resolve(cursorEnd), -1));
    this.view.dispatch(tr);
    return true;
  }

  removeLinkMarkAtRange(from, to) {
    this.flush();
    const state = this.view?.state;
    const linkType = schema.marks.link;
    if (!state || !linkType || !Number.isInteger(from) || !Number.isInteger(to) || from >= to || to > state.doc.content.size) {
      return false;
    }
    const tr = state.tr.removeMark(from, to, linkType);
    if (!tr.docChanged) return false;
    this.view.dispatch(tr);
    return true;
  }

  destroy() {
    window.removeEventListener('pointermove', this.onWindowPointerMove, true);
    window.removeEventListener('pointerup', this.onWindowPointerEnd, true);
    window.removeEventListener('pointercancel', this.onWindowPointerEnd, true);
    window.removeEventListener('dragstart', this.onWindowPointerEnd, true);
    window.removeEventListener('blur', this.onWindowPointerEnd);
    if (this._searchScrollRaf) cancelAnimationFrame(this._searchScrollRaf);
    this.tables.destroy(); this.disposeHighlighting(); clearTimeout(this.timer); this.view.destroy();
  }

  visibleSourceWindow(paddingPx = 900, paddingChars = 1600) {
    const ranges = this.parsed?.ranges;
    const container = this.container;
    if (!ranges?.length || !container) return { from: 0, to: Infinity, visibleFrom: 0, visibleTo: Infinity };
    const scrollHeight = container.scrollHeight;
    const clientHeight = container.clientHeight;
    const clientWidth = container.clientWidth;
    if (clientHeight <= 0) return { from: 0, to: Infinity, visibleFrom: 0, visibleTo: Infinity };
    const scrollTop = container.scrollTop;
    const children = this.view?.dom?.children;
    if (!children || children.length === 0) return { from: 0, to: Infinity, visibleFrom: 0, visibleTo: Infinity };

    const count = Math.min(ranges.length, children.length);
    let blockGeo = this._visibleWindowGeoCache;
    if (
      !blockGeo ||
      blockGeo.ranges !== ranges ||
      blockGeo.count !== count ||
      blockGeo.scrollHeight !== scrollHeight ||
      blockGeo.clientHeight !== clientHeight ||
      blockGeo.clientWidth !== clientWidth
    ) {
      const containerTop = container.getBoundingClientRect().top;
      const tops = new Float64Array(count);
      const bottoms = new Float64Array(count);
      for (let i = 0; i < count; i++) {
        const r = children[i].getBoundingClientRect();
        tops[i] = r.top - containerTop + scrollTop;
        bottoms[i] = r.bottom - containerTop + scrollTop;
      }
      blockGeo = { ranges, count, scrollHeight, clientHeight, clientWidth, tops, bottoms };
      this._visibleWindowGeoCache = blockGeo;
    }

    const minContentY = scrollTop - paddingPx;
    const maxContentY = scrollTop + clientHeight + paddingPx;
    const visMinContentY = scrollTop - 120;
    const visMaxContentY = scrollTop + clientHeight + 120;

    const findFirstAfter = targetContentY => {
      let lo = 0;
      let hi = count - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (blockGeo.bottoms[mid] < targetContentY) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    const findLastBefore = targetContentY => {
      let lo = 0;
      let hi = count - 1;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (blockGeo.tops[mid] <= targetContentY) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };

    const firstIdx = findFirstAfter(minContentY);
    const lastIdx = Math.max(firstIdx, findLastBefore(maxContentY));
    const visFirstIdx = findFirstAfter(visMinContentY);
    const visLastIdx = Math.max(visFirstIdx, findLastBefore(visMaxContentY));

    const sourceLen = this.parsed.source?.length ?? Infinity;
    const from = Math.max(0, (ranges[firstIdx]?.from ?? 0) - paddingChars);
    const to = Math.min(sourceLen, (ranges[lastIdx]?.to ?? sourceLen) + paddingChars);
    const visibleFrom = Math.max(0, ranges[visFirstIdx]?.from ?? 0);
    const visibleTo = Math.min(sourceLen, ranges[visLastIdx]?.to ?? sourceLen);
    return { from, to, visibleFrom, visibleTo };
  }

  scheduleSearchWindowRefresh() {
    const rawMatches = this.options.matches?.();
    if (!rawMatches || rawMatches.length <= 160) return;
    if (this._searchScrollRaf) return;
    this._searchScrollRaf = requestAnimationFrame(() => {
      this._searchScrollRaf = null;
      if (!this.view || !this.parsed) return;
      const matchesNow = this.options.matches?.();
      if (!matchesNow || matchesNow.length <= 160) return;
      const win = this.visibleSourceWindow();
      const prev = this._searchWindowState;
      if (prev && win.visibleFrom >= prev.from && win.visibleTo <= prev.to) return;
      this.refreshSearch();
    });
  }

  overlapsSortedRanges(ranges, from, to) {
    if (!ranges || !ranges.length) return false;
    let lo = 0;
    let hi = ranges.length - 1;
    let idx = ranges.length;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (ranges[mid].to > from) {
        idx = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    return idx < ranges.length && ranges[idx].from < to && ranges[idx].to > from;
  }

  decorations(state) {
    if (!this.canAlignLiveDoc(state.doc)) return DecorationSet.empty;
    const marks = this.options.marks();
    const cached = this.decorationCache;
    const selAnchor = state.selection.anchor;
    const selHead = state.selection.head;
    const newlySelectedUnloaded = cached?.unloadedTables?.some(
      table => (selAnchor > table.from && selAnchor < table.to) || (selHead > table.from && selHead < table.to),
    );
    if (!cached || cached.doc !== state.doc || cached.parsed !== this.parsed || cached.marks !== marks || newlySelectedUnloaded) {
      this.decorationCache = { doc: state.doc, parsed: this.parsed, marks, ...this.documentDecorations(state, marks) };
    }
    const unloaded = this.decorationCache.unloadedTables;
    const matches = [];
    const parsedSelFrom = this.livePosToParsedPos(state.doc, state.selection.from);
    const active = findRangeByProsePos(this.parsed.ranges, parsedSelFrom);
    if (active) {
      const liveActiveFrom = this.parsedPosToLivePos(state.doc, active.position);
      const liveActiveEnd = this.parsedPosToLivePos(state.doc, active.end);
      if (liveActiveFrom < liveActiveEnd && state.doc.nodeAt(liveActiveFrom)?.nodeSize === liveActiveEnd - liveActiveFrom) {
        matches.push(Decoration.node(liveActiveFrom, liveActiveEnd, { 'data-active': 'true' }));
      }
    }
    if (this.sectionFocusLock) {
      const headingsList = documentHeadings(state.doc);
      if (headingsList.length > 0) {
        const cursorPos = state.selection.from;
        let activeHeadIdx = -1;
        for (let i = 0; i < headingsList.length; i++) {
          if (headingsList[i].position <= cursorPos) activeHeadIdx = i;
          else break;
        }
        let secFrom = 0;
        let secTo = state.doc.content.size;
        if (activeHeadIdx >= 0) {
          const activeHeading = headingsList[activeHeadIdx];
          secFrom = activeHeading.position;
          for (let j = activeHeadIdx + 1; j < headingsList.length; j++) {
            if (headingsList[j].level <= activeHeading.level) {
              secTo = headingsList[j].position;
              break;
            }
          }
        } else {
          secTo = headingsList[0].position;
        }
        state.doc.forEach((child, offset) => {
          const end = offset + child.nodeSize;
          if (offset >= secFrom && end <= secTo) {
            matches.push(Decoration.node(offset, end, { class: 'section-focus-active', 'data-section-focused': 'true' }));
          } else {
            matches.push(Decoration.node(offset, end, { class: 'section-focus-dimmed', 'data-section-dimmed': 'true' }));
          }
        });
      }
    }
    const rawMatches = this.options.matches();
    let candidateMatches = rawMatches;
    if (rawMatches.length > 160) {
      const win = this.visibleSourceWindow();
      this._searchWindowState = { from: win.from, to: win.to };
      const selectedIdx = this.options.selectedMatchIndex ? this.options.selectedMatchIndex() : rawMatches.findIndex(m => m.current);
      candidateMatches = selectWindowedSearchMatches(rawMatches, {
        windowFrom: win.from,
        windowTo: win.to,
        selectedIndex: selectedIdx,
        threshold: 160,
        maxDecorated: 320,
      });
    } else {
      this._searchWindowState = null;
    }
    for (const match of candidateMatches) {
      const from = this.resolveLiveProsePos(state.doc, match.from);
      const to = this.resolveLiveProsePos(state.doc, match.to);
      const className = match.current ? 'search-match search-match-current' : 'search-match';
      if (from < to && !this.overlapsSortedRanges(unloaded, from, to)) {
        matches.push(Decoration.inline(from, to, { class: className }));
      } else {
        const atom = atomRangeAt(this.parsed, match.from, match.to);
        if (atom) {
          const atomFrom = this.parsedPosToLivePos(state.doc, atom.from);
          const atomTo = this.parsedPosToLivePos(state.doc, atom.to);
          if (atomFrom < atomTo && !this.overlapsSortedRanges(unloaded, atomFrom, atomTo)) {
            matches.push(Decoration.node(atomFrom, atomTo, { class: className }));
          }
        }
      }
    }
    if (Number.isInteger(this.speakingPosition)) {
      const speakingNode = state.doc.nodeAt(this.speakingPosition);
      if (speakingNode) matches.push(Decoration.node(this.speakingPosition, this.speakingPosition + speakingNode.nodeSize, { 'data-speaking': 'true' }));
    }
    return matches.length ? this.decorationCache.decorations.add(state.doc, matches) : this.decorationCache.decorations;
  }

  buildTableDecorations(state, tableEntries) {
    const tableDecos = [];
    const unloadedTables = [];
    const eagerAll = state.doc.content.size < 200000;
    const selAnchor = state.selection.anchor;
    const selHead = state.selection.head;
    for (let i = 0; i < tableEntries.length; i++) {
      const { node: tableNode, pos: tablePos } = tableEntries[i];
      const end = tablePos + tableNode.nodeSize;
      const selected = (selAnchor > tablePos && selAnchor < end) || (selHead > tablePos && selHead < end);
      if (selected) this.tables.visible.add(tableNode);
      const loaded = eagerAll || this.tables.visible.has(tableNode) || selected;
      if (!loaded) unloadedTables.push({ from: tablePos, to: end });
      tableDecos.push(Decoration.node(tablePos, end, { 'data-table-active': String(loaded) }));
      if (!loaded) continue;
      const dupCol = this.tables.duplicateCheckCols.get(tableNode);
      if (!Number.isInteger(dupCol) || dupCol < 0) continue;
      const structure = inspectTableStructure(tableNode);
      if (structure && dupCol < structure.colCount && structure.rowCount > 1) {
        const colEntry = structure.columns[dupCol];
        if (colEntry?.headerCell) {
          tableDecos.push(Decoration.node(
            tablePos + colEntry.headerCell.relFrom,
            tablePos + colEntry.headerCell.relTo,
            { 'data-dup-col-head': 'true' },
          ));
        }
        for (const dupCell of colEntry?.duplicateCells || []) {
          tableDecos.push(Decoration.node(
            tablePos + dupCell.relFrom,
            tablePos + dupCell.relTo,
            { 'data-dup-cell': 'true' },
          ));
        }
      }
    }
    return { tableDecos, unloadedTables };
  }

  documentDecorations(state, marks) {
    let staticCache = this.staticDecorationCache;
    if (!staticCache || staticCache.doc !== state.doc || staticCache.parsed !== this.parsed || staticCache.marks !== marks) {
      staticCache = this.staticDocumentDecorations(state, marks);
      this.staticDecorationCache = staticCache;
    }
    const { tableDecos, unloadedTables } = this.buildTableDecorations(state, staticCache.tableEntries);
    const decorations = tableDecos.length
      ? staticCache.baseDecorations.add(state.doc, tableDecos)
      : staticCache.baseDecorations;
    return { decorations, unloadedTables };
  }

  staticDocumentDecorations(state, marks) {
    const output = [];
    const tableEntries = [];
    const topBlocks = [];
    state.doc.forEach((child, offset) => {
      topBlocks.push({ node: child, pos: offset, end: offset + child.nodeSize });
    });
    const headingsList = documentHeadings(state.doc);
    const headingByPos = new Map(headingsList.map(h => [h.position, h]));
    const hiddenBlockPositions = new Set();

    for (let i = 0; i < topBlocks.length; i++) {
      const blk = topBlocks[i];
      const heading = headingByPos.get(blk.pos);
      if (!heading) continue;
      const level = heading.level;
      if (level > 4) {
        output.push(Decoration.node(blk.pos, blk.end, { id: heading.id }));
        continue;
      }
      let endIndex = topBlocks.length;
      for (let j = i + 1; j < topBlocks.length; j++) {
        const nextHeading = headingByPos.get(topBlocks[j].pos);
        if (nextHeading && nextHeading.level <= level) {
          endIndex = j;
          break;
        }
      }
      const childCount = endIndex - (i + 1);
      const isHiddenByAncestor = hiddenBlockPositions.has(blk.pos);
      const isFolded = childCount > 0 && this.foldedHeadings.has(heading.id);
      if (isFolded) {
        for (let j = i + 1; j < endIndex; j++) hiddenBlockPositions.add(topBlocks[j].pos);
      }
      const attrs = { id: heading.id };
      if (childCount > 0) {
        attrs['data-foldable'] = 'true';
        attrs['data-folded'] = String(isFolded);
        output.push(Decoration.widget(blk.pos + 1, () => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'heading-fold-btn' + (isFolded ? ' is-folded' : '');
          btn.contentEditable = 'false';
          btn.dataset.headingId = heading.id;
          btn.title = isFolded ? `展开章节（已收起 ${childCount} 段）` : '收起本章节';
          btn.setAttribute('aria-hidden', 'true');
          btn.tabIndex = -1;
          btn.append(createElement(isFolded ? ChevronRight : ChevronDown, { width: 14, height: 14, 'stroke-width': 2 }));
          return btn;
        }, { side: -1, ignoreSelection: true, key: `hfold-btn-${heading.id}-${isFolded}` }));
        if (isFolded && !isHiddenByAncestor) {
          output.push(Decoration.widget(blk.end - 1, () => {
            const pill = document.createElement('button');
            pill.type = 'button';
            pill.className = 'heading-fold-summary';
            pill.contentEditable = 'false';
            pill.dataset.headingId = heading.id;
            pill.title = '点击展开章节内容';
            pill.setAttribute('aria-hidden', 'true');
            pill.tabIndex = -1;
            pill.textContent = `已收起 ${childCount} 段 · 点击展开`;
            return pill;
          }, { side: 1, ignoreSelection: true, key: `hfold-pill-${heading.id}-${childCount}` }));
        }
      }
      output.push(Decoration.node(blk.pos, blk.end, attrs));
    }

    for (const blk of topBlocks) {
      if (hiddenBlockPositions.has(blk.pos)) {
        output.push(Decoration.node(blk.pos, blk.end, { class: 'folded-section-hidden', 'data-folded-hidden': 'true' }));
      }
    }

    const emitCodeBlockDecorations = (cbNode, cbPos) => {
      const { language, spans } = inspectCodeBlockDecorations(cbNode);
      output.push(Decoration.node(cbPos, cbPos + cbNode.nodeSize, { style: codeStyle(language, this.options.codeColors?.() || {}), 'data-code-language': language }));
      for (const span of spans) output.push(Decoration.inline(cbPos + 1 + span.from, cbPos + 1 + span.to, { class: span.className }));
    };

    const emitListSubtreeDecorations = (listNode, listPos, ancestorHidden = false) => {
      const subtree = inspectTaskListSubtree(listNode);
      for (const listEntry of subtree.lists) {
        const absListPos = listPos + listEntry.relPos;
        const taskSummary = listEntry.summary;
        const isHidden = ancestorHidden || hiddenBlockPositions.has(absListPos);
        const pendingOnly = this.taskListPendingOnly.has(absListPos) && taskSummary.completed > 0;
        output.push(Decoration.node(absListPos, absListPos + listEntry.nodeSize, {
          class: 'task-list-container' + (pendingOnly ? ' task-list-pending-only' : ''),
          'data-task-total': String(taskSummary.total),
          'data-task-completed': String(taskSummary.completed),
          ...(pendingOnly ? { 'data-task-pending-only': 'true' } : {}),
        }));
        if (!isHidden) {
          output.push(Decoration.widget(absListPos, () => createTaskListSummaryElement(taskSummary, absListPos, pendingOnly), {
            side: -1,
            ignoreSelection: true,
            key: `task-summary-${absListPos}-${taskSummary.completed}-${taskSummary.total}-${taskSummary.canSort}-${pendingOnly}`,
          }));
        }
      }
      for (const itemEntry of subtree.items) {
        const absItemPos = listPos + itemEntry.relPos;
        const absBracketFrom = listPos + itemEntry.relBracketFrom;
        const absCharPos = listPos + itemEntry.relCharPos;
        const absMarkerTo = listPos + itemEntry.relMarkerTo;
        output.push(Decoration.node(absItemPos, absItemPos + itemEntry.nodeSize, {
          class: 'task-list-item' + (itemEntry.checked ? ' task-list-item-checked' : ''),
          'data-task-checked': String(itemEntry.checked),
        }));
        output.push(Decoration.widget(absBracketFrom, () => {
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.className = 'task-list-checkbox';
          checkbox.checked = itemEntry.checked;
          checkbox.dataset.taskCharPos = String(absCharPos);
          checkbox.setAttribute('aria-label', itemEntry.checked ? '已完成任务，点击标为未完成' : '未完成任务，点击标为已完成');
          return checkbox;
        }, {
          side: -1,
          ignoreSelection: true,
          key: `task-${absCharPos}-${itemEntry.checked}`,
        }));
        if (absBracketFrom < absMarkerTo) {
          output.push(Decoration.inline(absBracketFrom, absMarkerTo, {
            class: 'task-list-syntax-marker',
          }));
        }
      }
      for (const cbEntry of subtree.codeBlocks) {
        emitCodeBlockDecorations(cbEntry.node, listPos + cbEntry.relPos);
      }
    };

    const emitCalloutEntry = (calloutEntry, quoteOriginPos) => {
      const absQuotePos = quoteOriginPos + calloutEntry.relPos;
      const callout = offsetCalloutDescriptor(calloutEntry.base, absQuotePos);
      if (!callout) return false;
      const overrideFold = this.collapsedCallouts.get(absQuotePos);
      const isCollapsed = overrideFold !== undefined ? overrideFold : Boolean(callout.defaultCollapsed);
      output.push(Decoration.node(absQuotePos, absQuotePos + calloutEntry.nodeSize, {
        class: `callout-block callout-${callout.type}` + (isCollapsed ? ' callout-collapsed' : ''),
        'data-callout': callout.type,
        'data-callout-collapsed': String(isCollapsed),
      }));
      output.push(Decoration.widget(callout.headerPos, () => createCalloutHeaderElement(callout, isCollapsed), {
        side: -1,
        ignoreSelection: true,
        key: `callout-${callout.type}-${callout.foldSign || ''}-${callout.title}-${absQuotePos}-${isCollapsed}`,
      }));
      if (callout.markerFrom < callout.markerTo) {
        output.push(Decoration.inline(callout.markerFrom, callout.markerTo, {
          class: 'callout-syntax-marker',
        }));
      }
      if (isCollapsed) {
        const bodyStart = callout.markerTo;
        const bodyEnd = absQuotePos + calloutEntry.nodeSize - 1;
        if (bodyStart < bodyEnd) {
          output.push(Decoration.inline(bodyStart, bodyEnd, {
            class: 'callout-collapsed-body-text',
          }));
        }
      }
      return isCollapsed;
    };

    state.doc.descendants((node, position) => {
      if (node.type.name === 'table') {
        tableEntries.push({ node, pos: position });
        return false;
      }
      if (node.type.name === 'blockquote') {
        const bqSubtree = inspectBlockquoteSubtree(node);
        let rootCollapsed = false;
        for (const cEntry of bqSubtree.callouts) {
          const collapsed = emitCalloutEntry(cEntry, position);
          if (cEntry.relPos === 0 && collapsed) rootCollapsed = true;
        }
        const bqHidden = rootCollapsed || hiddenBlockPositions.has(position);
        for (const tEntry of bqSubtree.tables) {
          tableEntries.push({ node: tEntry.node, pos: position + tEntry.relPos });
        }
        for (const lEntry of bqSubtree.lists) {
          emitListSubtreeDecorations(lEntry.node, position + lEntry.relPos, bqHidden);
        }
        for (const cbEntry of bqSubtree.codeBlocks) {
          emitCodeBlockDecorations(cbEntry.node, position + cbEntry.relPos);
        }
        return false;
      }
      if (node.type.name === 'bullet_list' || node.type.name === 'ordered_list') {
        emitListSubtreeDecorations(node, position, hiddenBlockPositions.has(position));
        return false;
      }
      if (node.type.name !== 'code_block') return;
      emitCodeBlockDecorations(node, position);
      return false;
    });
    const inlineSpans = inspectInlineSemanticSpans(state.doc);
    this.footnotes = inlineSpans.definitions;
    const refCounts = new Map();
    for (const ref of inlineSpans.references) {
      refCounts.set(ref.id, (refCounts.get(ref.id) || 0) + 1);
    }
    this.footnoteRefCounts = refCounts;
    for (const def of inlineSpans.definitions.values()) {
      const citeCount = refCounts.get(def.id) || 0;
      output.push(Decoration.node(def.blockPos, def.blockEnd, {
        class: 'footnote-definition-block',
        'data-footnote-def': def.id,
      }));
      if (def.markerFrom < def.markerTo) {
        output.push(Decoration.inline(def.markerFrom, def.markerTo, {
          class: 'inline-syntax-marker',
        }));
      }
      output.push(Decoration.widget(def.markerFrom, () => {
        const badge = document.createElement('button');
        badge.type = 'button';
        badge.className = 'footnote-def-badge';
        badge.dataset.footnoteBackref = def.id;
        badge.dataset.footnoteCiteCount = String(citeCount);
        badge.title = citeCount > 1
          ? `点击返回正文引用处（共 ${citeCount} 处引用，连续点击可循环定位）`
          : '返回正文引用处';
        badge.setAttribute('aria-label', `脚注 ${def.id} 返回正文引用`);
        badge.textContent = citeCount > 1 ? `[${def.id}] ↩×${citeCount}` : `[${def.id}] ↩`;
        return badge;
      }, { side: -1, key: `fn-def-${def.id}-${citeCount}` }));
    }
    const refOccIndex = new Map();
    for (const ref of inlineSpans.references) {
      const occ = refOccIndex.get(ref.id) || 0;
      refOccIndex.set(ref.id, occ + 1);
      const isMissing = !inlineSpans.definitions.has(ref.id);
      if (ref.from < ref.to) {
        output.push(Decoration.inline(ref.from, ref.to, {
          class: 'inline-syntax-marker',
        }));
      }
      output.push(Decoration.widget(ref.to, () => {
        const sup = document.createElement('sup');
        sup.className = isMissing ? 'footnote-ref-badge footnote-ref-missing' : 'footnote-ref-badge';
        sup.dataset.footnoteRef = ref.id;
        sup.dataset.footnoteOcc = String(occ);
        if (isMissing) sup.dataset.footnoteMissing = 'true';
        sup.tabIndex = 0;
        sup.setAttribute('role', 'button');
        sup.setAttribute('aria-label', isMissing ? `未定义脚注引用 ${ref.id}` : `脚注引用 ${ref.id}`);
        sup.textContent = isMissing ? `[${ref.id}?]` : `[${ref.id}]`;
        return sup;
      }, { side: 1, key: `fn-ref-${ref.id}-${ref.from}-${isMissing ? 'm' : 'd'}` }));
    }
    for (const m of inlineSpans.marks) {
      if (m.openFrom < m.openTo) {
        output.push(Decoration.inline(m.openFrom, m.openTo, { class: 'inline-syntax-marker' }));
      }
      if (m.closeFrom < m.closeTo) {
        output.push(Decoration.inline(m.closeFrom, m.closeTo, { class: 'inline-syntax-marker' }));
      }
      if (m.contentFrom < m.contentTo) {
        if (m.kind === 'due-date') {
          const todayIso = formatLocalIsoDate();
          const isOverdue = m.text < todayIso;
          const isToday = m.text === todayIso;
          const cls = 'inline-due-date-badge'
            + (isOverdue ? ' inline-due-date-overdue' : (isToday ? ' inline-due-date-today' : ''));
          output.push(Decoration.inline(m.contentFrom, m.contentTo, {
            nodeName: 'span',
            class: cls,
            'data-due-date': m.text,
          }));
          continue;
        }
        const tagMap = {
          mark: { nodeName: 'mark', class: 'markdown-inline-mark' },
          sup: { nodeName: 'sup', class: 'markdown-sup' },
          sub: { nodeName: 'sub', class: 'markdown-sub' },
        };
        const spec = tagMap[m.kind];
        if (spec) output.push(Decoration.inline(m.contentFrom, m.contentTo, spec));
      }
    }
    for (const mark of marks) {
      const from = this.resolveLiveProsePos(state.doc, mark.from);
      const to = this.resolveLiveProsePos(state.doc, mark.to);
      if (from < to) {
        const hasNote = typeof mark.note === 'string' && mark.note.trim().length > 0;
        const attrs = {
          class: hasNote ? 'reading-highlight reading-highlight-has-note' : 'reading-highlight',
          style: highlightStyle(mark),
          'data-highlight-from': String(mark.from),
          'data-highlight-to': String(mark.to),
          'data-highlight-color': String(mark.color || 'yellow'),
        };
        if (hasNote) attrs['data-highlight-note'] = mark.note.trim();
        output.push(Decoration.inline(from, to, attrs));
      }
    }
    return {
      doc: state.doc,
      parsed: this.parsed,
      marks,
      baseDecorations: DecorationSet.create(state.doc, output),
      tableEntries,
    };
  }

  dispatch(transaction) {
    const next = this.view.state.applyTransaction(transaction).state;
    let contentChanged = false;
    if (transaction.docChanged) {
      if (this.parsed.source !== this.options.sourceText()) { this.load(this.options.sourceText()); return; }
      const plainChange = plainTextChange(this.parsed, transaction);
      const change = plainChange || richChange(this.parsed.source, this.parsed.doc, next.doc, this.parsed.ranges);
      if (change && (change.from !== change.to || change.insert.length > 0)) {
        contentChanged = true;
        this.options.change(change);
        const nextSource = this.options.sourceText();
        const patched = (plainChange && applyPlainTextParsedPatch(this.parsed, next.doc, nextSource, plainChange, transaction.steps[0]))
          || applyBlockRangeParsedPatch(this.parsed, next.doc, nextSource, change);
        this.parsed = patched || parseDocument(nextSource);
        this.options.parsed?.(this.parsed.doc);
      }
    }
    this.view.updateState(next);
    if (contentChanged) {
      this.refreshContents();
      if (this.options.marks?.()?.length) this.refresh();
    }
    if (this.view.hasFocus() || transaction.selectionSet) {
      const from = this.resolveLiveSourcePos(next.doc, next.selection.from, 1);
      const to = this.hasTextSelection ? this.resolveLiveSourcePos(next.doc, next.selection.to, -1) : from;
      this.options.selection(from, to);
      if (this.options.typewriter() && !this.pointerSelecting && contentChanged && next.selection.empty && !transaction.getMeta('inklet-navigation')) requestAnimationFrame(() => {
        if (this.pointerSelecting) return;
        try {
          const coords = this.view.coordsAtPos(this.view.state.selection.head);
          this.container.scrollTop += coords.top - this.container.getBoundingClientRect().top - this.container.clientHeight / 2;
        } catch {}
      });
    }
  }

  schedule(source) {
    this.pending = source;
    clearTimeout(this.timer);
    const delay = source && source.length >= 100000 ? 180 : source && source.length >= 40000 ? 130 : 100;
    this.timer = setTimeout(() => this.flush(), delay);
  }
  flush() {
    clearTimeout(this.timer);
    if (this.pending !== undefined) {
      const source = this.pending;
      this.pending = undefined;
      this.syncFromSource(source);
    }
  }
  syncFromSource(source, cached = null) {
    if (!this.view) {
      this.load(source, cached);
      return;
    }
    const oldPosition = this.resolveLiveSourcePos(this.view.state.doc, this.view.state.selection.from);
    const nextParsed = cached?.source === source ? cached : parseDocument(source);
    const prevDoc = this.view.state.doc;
    const diff = computeMinimalDocReplacement(prevDoc, nextParsed.doc);
    this.parsed = nextParsed;
    if (!diff) {
      this.refreshContents();
      this.options.parsed?.(this.parsed.doc, { immediate: true });
      return;
    }
    const unchangedBlocks = diff.prefixBlocks + diff.suffixBlocks;
    if (unchangedBlocks > 0) {
      try {
        const position = prosePosition(this.parsed, Math.min(oldPosition, source.length));
        const tr = this.view.state.tr
          .setMeta('inklet-source-sync', true)
          .setMeta('addToHistory', false)
          .replaceWith(diff.fromPos, diff.toPos, diff.insertedBlocks);
        const safePos = Math.min(Math.max(0, position), tr.doc.content.size);
        tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
        const nextState = this.view.state.applyTransaction(tr).state;
        this.view.updateState(nextState);
        this._syncStats.incrementalSyncCount++;
        this.tables.loadNearby();
        this.refreshContents();
        this.options.parsed?.(this.parsed.doc, { immediate: true });
        return;
      } catch {
        // Fallback to clean EditorState.create below if any node mismatch occurs
      }
    }
    const position = prosePosition(this.parsed, Math.min(oldPosition, source.length));
    const selection = TextSelection.near(this.parsed.doc.resolve(Math.min(position, this.parsed.doc.content.size)));
    this.view.updateState(EditorState.create({ doc: this.parsed.doc, selection, plugins: this.plugins }));
    this._syncStats.fullStateResetCount++;
    this.tables.loadNearby();
    this.refreshContents();
    this.options.parsed?.(this.parsed.doc, { immediate: true });
  }
  load(source, cached = null) {
    const oldPosition = this.view ? this.resolveLiveSourcePos(this.view.state.doc, this.view.state.selection.from) : 0;
    this.parsed = cached?.source === source ? cached : parseDocument(source);
    if (this.view) {
      this.tables.preseedTopTables(this.parsed.doc);
      const position = prosePosition(this.parsed, Math.min(oldPosition, source.length));
      const selection = TextSelection.near(this.parsed.doc.resolve(Math.min(position, this.parsed.doc.content.size)));
      this.view.updateState(EditorState.create({ doc: this.parsed.doc, selection, plugins: this.plugins }));
      this._syncStats.fullStateResetCount++;
      this.tables.loadNearby();
    }
    this.refreshContents();
    this.options.parsed?.(this.parsed.doc, { immediate: true });
  }
  refreshSearch() { this.view.updateState(this.view.state); }
  setSpeakingPosition(position = null) {
    if (this.speakingElement) {
      this.speakingElement.removeAttribute('data-speaking');
      this.speakingElement = null;
    }
    this.speakingPosition = Number.isInteger(position) ? position : null;
    this.view.updateState(this.view.state);
    if (this.speakingPosition !== null) {
      const dom = this.view.nodeDOM(this.speakingPosition);
      if (dom?.setAttribute) {
        dom.setAttribute('data-speaking', 'true');
        this.speakingElement = dom;
      }
      return dom;
    }
    return null;
  }
  refreshTables() {
    this.decorationCache = null;
    this.view.updateState(this.view.state);
    if (this.speakingPosition !== null) {
      const dom = this.view.nodeDOM(this.speakingPosition);
      if (dom?.setAttribute) { dom.setAttribute('data-speaking', 'true'); this.speakingElement = dom; }
    }
  }
  refresh() {
    this.staticDecorationCache = null;
    this.decorationCache = null;
    this.view.updateState(this.view.state);
    if (this.speakingPosition !== null) {
      const dom = this.view.nodeDOM(this.speakingPosition);
      if (dom?.setAttribute) { dom.setAttribute('data-speaking', 'true'); this.speakingElement = dom; }
    }
    for (const refresh of this.visualViews) refresh();
  }
  focus() { this.view.focus(); }
  toggleHeadingFold(headingId) {
    if (!headingId) return false;
    if (this.foldedHeadings.has(headingId)) this.foldedHeadings.delete(headingId);
    else this.foldedHeadings.add(headingId);
    this.refresh();
    return this.foldedHeadings.has(headingId);
  }
  foldAllHeadings() {
    const doc = this.view.state.doc;
    const topBlocks = [];
    doc.forEach((child, offset) => topBlocks.push({ pos: offset, end: offset + child.nodeSize }));
    const headingsList = documentHeadings(doc);
    const headingByPos = new Map(headingsList.map(h => [h.position, h]));
    let count = 0;
    for (let i = 0; i < topBlocks.length; i++) {
      const h = headingByPos.get(topBlocks[i].pos);
      if (!h || h.level > 4) continue;
      let endIdx = topBlocks.length;
      for (let j = i + 1; j < topBlocks.length; j++) {
        const nh = headingByPos.get(topBlocks[j].pos);
        if (nh && nh.level <= h.level) { endIdx = j; break; }
      }
      if (endIdx > i + 1) {
        this.foldedHeadings.add(h.id);
        count++;
      }
    }
    if (count > 0) this.refresh();
    return count;
  }
  unfoldAllHeadings() {
    if (!this.foldedHeadings.size) return 0;
    const count = this.foldedHeadings.size;
    this.foldedHeadings.clear();
    this.refresh();
    return count;
  }
  ensureUnfoldedAtPosition(targetProsePos) {
    if (!this.foldedHeadings.size) return false;
    const doc = this.view.state.doc;
    const topBlocks = [];
    doc.forEach((child, offset) => topBlocks.push({ pos: offset, end: offset + child.nodeSize }));
    const headingsList = documentHeadings(doc);
    const headingByPos = new Map(headingsList.map(h => [h.position, h]));
    let unfoldedAny = false;
    for (let i = 0; i < topBlocks.length; i++) {
      const h = headingByPos.get(topBlocks[i].pos);
      if (!h || !this.foldedHeadings.has(h.id)) continue;
      let endIdx = topBlocks.length;
      for (let j = i + 1; j < topBlocks.length; j++) {
        const nh = headingByPos.get(topBlocks[j].pos);
        if (nh && nh.level <= h.level) { endIdx = j; break; }
      }
      const sectionStart = topBlocks[i].end;
      const sectionEnd = endIdx < topBlocks.length ? topBlocks[endIdx].pos : doc.content.size;
      if (targetProsePos >= sectionStart && targetProsePos <= sectionEnd) {
        this.foldedHeadings.delete(h.id);
        unfoldedAny = true;
      }
    }
    if (unfoldedAny) this.refresh();
    return unfoldedAny;
  }
  reveal(from, to = from, select = true, scroll = true) {
    this.flush();
    const doc = this.view.state.doc;
    const targetProsePos = this.resolveLiveProsePos(doc, from);
    this.ensureUnfoldedAtPosition(targetProsePos);
    this.tables.ensure(targetProsePos);
    for (const ctrl of this.codeBlockControllers.values()) {
      const start = ctrl.getPos();
      if (start != null && targetProsePos >= start && targetProsePos <= ctrl.endPos) {
        ctrl.ensureExpanded();
      }
    }
    if (select) {
      const curDoc = this.view.state.doc;
      const begin = TextSelection.near(curDoc.resolve(this.resolveLiveProsePos(curDoc, from))).from;
      const end = TextSelection.near(curDoc.resolve(this.resolveLiveProsePos(curDoc, to))).from;
      const transaction = this.view.state.tr.setSelection(TextSelection.create(curDoc, begin, end)).setMeta('inklet-navigation', true);
      this.view.dispatch(scroll ? transaction.scrollIntoView() : transaction);
    } else {
      const range = findLastRangeBySourcePos(this.parsed.ranges, from) || this.parsed.ranges.find(item => item.to >= from);
      const liveBlockPos = range ? this.parsedPosToLivePos(this.view.state.doc, range.position) : null;
      const element = liveBlockPos != null ? this.view.nodeDOM(liveBlockPos) : null;
      if (element?.getBoundingClientRect) this.container.scrollTop += element.getBoundingClientRect().top - this.container.getBoundingClientRect().top;
    }
  }
  toggleCalloutFold(nodePos) {
    if (!Number.isInteger(nodePos)) return false;
    const node = this.view.state.doc.nodeAt(nodePos);
    const callout = inspectCalloutNode(node, nodePos);
    if (!callout) return false;
    const current = this.collapsedCallouts.has(nodePos)
      ? this.collapsedCallouts.get(nodePos)
      : Boolean(callout.defaultCollapsed);
    this.collapsedCallouts.set(nodePos, !current);
    this.refresh();
    return true;
  }

  switchCalloutType(nodePos, nextType) {
    if (!Number.isInteger(nodePos) || !nextType) return false;
    const { state } = this.view;
    const node = state.doc.nodeAt(nodePos);
    const callout = inspectCalloutNode(node, nodePos);
    if (!callout) return false;
    if (nextType === 'unwrap') {
      return this.unwrapBlockquoteAtPos(nodePos);
    }
    if (nextType === 'quote') {
      if (callout.hasSeparateBody && !callout.customTitle) {
        const firstChild = node.firstChild;
        if (node.childCount > 1 && firstChild && callout.markerTo >= nodePos + 1 + firstChild.nodeSize) {
          this.view.dispatch(state.tr.delete(nodePos + 1, nodePos + 1 + firstChild.nodeSize));
          return true;
        }
        this.view.dispatch(state.tr.delete(callout.markerFrom, callout.markerTo));
        return true;
      }
      const stripEnd = Math.min(state.doc.content.size, callout.tagTo + (state.doc.textBetween(callout.tagTo, callout.tagTo + 1) === ' ' ? 1 : 0));
      this.view.dispatch(state.tr.delete(callout.markerFrom, stripEnd));
      return true;
    }
    const normalized = String(nextType).toLowerCase();
    const entry = CALLOUT_ORDER.find(([k]) => k === normalized);
    if (!entry || normalized === callout.type) return false;
    this.view.dispatch(state.tr.insertText(entry[1], callout.typeWordFrom, callout.typeWordTo));
    return true;
  }

  cycleCalloutType(nodePos) {
    if (!Number.isInteger(nodePos)) return false;
    const node = this.view.state.doc.nodeAt(nodePos);
    const callout = inspectCalloutNode(node, nodePos);
    if (!callout) return false;
    const idx = CALLOUT_ORDER.findIndex(([k]) => k === callout.type);
    const nextKey = CALLOUT_ORDER[(idx + 1) % CALLOUT_ORDER.length][0];
    return this.switchCalloutType(nodePos, nextKey);
  }

  findActiveCalloutNodePos(state = this.view.state) {
    const { $from } = state.selection;
    for (let d = $from.depth; d > 0; d--) {
      if ($from.node(d).type.name === 'blockquote') {
        const pos = $from.before(d);
        if (inspectCalloutNode($from.node(d), pos)) return pos;
      }
    }
    let fallbackPos = null;
    state.doc.descendants((node, pos) => {
      if (fallbackPos !== null) return false;
      if (node.type.name === 'blockquote' && inspectCalloutNode(node, pos)) {
        fallbackPos = pos;
        return false;
      }
    });
    return fallbackPos;
  }

  cycleCalloutDefaultFold(nodePos = null) {
    const { state } = this.view;
    const targetPos = Number.isInteger(nodePos) ? nodePos : this.findActiveCalloutNodePos(state);
    if (!Number.isInteger(targetPos)) return null;
    const node = state.doc.nodeAt(targetPos);
    const callout = inspectCalloutNode(node, targetPos);
    if (!callout) return null;
    const nextSign = nextCalloutFoldModifier(callout.foldSign || '');
    this.collapsedCallouts.delete(targetPos);
    this.view.dispatch(state.tr.insertText(nextSign, callout.foldSignFrom, callout.foldSignTo));
    return { nodePos: targetPos, type: callout.type, badge: callout.badge, foldSign: nextSign };
  }

  renameCalloutTitle(nodePos = null, nextTitle = '') {
    const { state } = this.view;
    const targetPos = Number.isInteger(nodePos) ? nodePos : this.findActiveCalloutNodePos(state);
    if (!Number.isInteger(targetPos)) return null;
    const node = state.doc.nodeAt(targetPos);
    const callout = inspectCalloutNode(node, targetPos);
    if (!callout) return null;
    const cleanTitle = String(nextTitle || '').replace(/[\r\n]+/g, ' ').trim();
    const isDefaultOrEmpty = !cleanTitle || cleanTitle === callout.label;
    const effectiveTitle = isDefaultOrEmpty ? '' : cleanTitle;
    const currentEffective = callout.customTitle ? callout.title : '';
    if (effectiveTitle === currentEffective) {
      return { nodePos: targetPos, changed: false, title: callout.title, customTitle: callout.customTitle };
    }
    const tr = state.tr;
    if (callout.hasSeparateBody) {
      const replacement = effectiveTitle ? ` ${effectiveTitle}` : '';
      tr.insertText(replacement, callout.titleFrom, callout.titleTo);
    } else if (effectiveTitle) {
      const headerSyntax = formatCalloutHeaderSyntax(callout.badge, callout.foldSign || '', effectiveTitle);
      const frag = Fragment.from([
        schema.text(headerSyntax),
        schema.nodes.hard_break.create(),
      ]);
      tr.replaceWith(callout.markerFrom, callout.markerTo, frag);
    }
    this.view.dispatch(tr);
    return {
      nodePos: targetPos,
      changed: true,
      title: effectiveTitle || callout.label,
      customTitle: Boolean(effectiveTitle),
    };
  }

  startCalloutTitleInlineRename(nodePos = null, titleElOverride = null) {
    const targetPos = Number.isInteger(nodePos) ? nodePos : this.findActiveCalloutNodePos(this.view.state);
    if (!Number.isInteger(targetPos)) return false;
    const node = this.view.state.doc.nodeAt(targetPos);
    const callout = inspectCalloutNode(node, targetPos);
    if (!callout) return false;
    const headerEl = titleElOverride?.closest('.callout-header')
      || this.view.dom.querySelector(`.callout-header[data-callout-node-pos="${targetPos}"]`);
    const titleEl = titleElOverride || headerEl?.querySelector('.callout-title');
    if (!titleEl) return false;
    const existingInput = headerEl?.querySelector('.callout-title-input');
    if (existingInput) {
      existingInput.focus();
      existingInput.select();
      return true;
    }

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'callout-title-input';
    input.value = callout.customTitle ? callout.title : '';
    input.placeholder = `${callout.label}（留空恢复默认标题）`;
    input.setAttribute('aria-label', '编辑提示块自定义标题');
    titleEl.hidden = true;
    titleEl.after(input);

    let finished = false;
    const finish = commit => {
      if (finished) return;
      finished = true;
      const val = input.value;
      input.remove();
      titleEl.hidden = false;
      if (commit) {
        const res = this.renameCalloutTitle(targetPos, val);
        if (res?.changed) {
          this.options.calloutAction?.({ action: 'rename-title', result: res });
        }
      }
      this.view.focus();
    };

    input.addEventListener('keydown', ev => {
      ev.stopPropagation();
      if (ev.key === 'Enter') {
        ev.preventDefault();
        finish(true);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true), { once: true });
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
    return true;
  }

  unwrapBlockquoteAtPos(nodePos) {
    if (!Number.isInteger(nodePos)) return false;
    const { state } = this.view;
    const node = state.doc.nodeAt(nodePos);
    const blocks = unwrapBlockquoteNodeContent(node);
    if (!blocks || !blocks.length) return false;
    this.collapsedCallouts.delete(nodePos);
    const tr = state.tr.replaceWith(nodePos, nodePos + node.nodeSize, blocks);
    const safePos = Math.min(Math.max(nodePos + 1, 1), tr.doc.content.size);
    tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
    this.view.dispatch(tr);
    return true;
  }

  unwrapActiveBlockquote() {
    return (state, dispatch) => {
      const { $from } = state.selection;
      let quoteDepth = -1;
      for (let d = $from.depth; d >= 1; d--) {
        if ($from.node(d).type.name === 'blockquote') {
          quoteDepth = d;
          break;
        }
      }
      if (quoteDepth < 1) return false;
      const quotePos = $from.before(quoteDepth);
      const quoteNode = $from.node(quoteDepth);
      const blocks = unwrapBlockquoteNodeContent(quoteNode);
      if (!blocks || !blocks.length) return false;
      if (!dispatch) return true;
      this.collapsedCallouts.delete(quotePos);
      const tr = state.tr.replaceWith(quotePos, quotePos + quoteNode.nodeSize, blocks);
      const safePos = Math.min(Math.max(quotePos + 1, 1), tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
      dispatch(tr);
      return true;
    };
  }

  mergeAdjacentBlockquotes() {
    let mergedCount = 0;
    const cmd = (state, dispatch) => {
      const { $from, $to } = state.selection;
      let parentDepth = 0;
      for (let d = Math.min($from.depth, $to.depth); d >= 1; d--) {
        if ($from.node(d).type.name === 'blockquote') {
          parentDepth = d - 1;
          break;
        }
      }
      const parent = parentDepth === 0 ? state.doc : $from.node(parentDepth);
      const parentContentStart = parentDepth === 0 ? 0 : $from.start(parentDepth);
      const startIndex = $from.index(parentDepth);
      const endIndex = Math.max(startIndex, $to.index(parentDepth));

      let runFirst = -1;
      let runLast = -1;
      if (startIndex < parent.childCount && parent.child(startIndex).type.name === 'blockquote') {
        runFirst = startIndex;
        while (runFirst > 0 && parent.child(runFirst - 1).type.name === 'blockquote') runFirst--;
        runLast = Math.min(endIndex, parent.childCount - 1);
        while (runLast + 1 < parent.childCount && parent.child(runLast + 1).type.name === 'blockquote') runLast++;
      } else {
        for (let i = startIndex; i <= Math.min(endIndex, parent.childCount - 1); i++) {
          if (parent.child(i).type.name === 'blockquote') {
            runFirst = i;
            runLast = i;
            while (runLast + 1 < parent.childCount && parent.child(runLast + 1).type.name === 'blockquote') runLast++;
            break;
          }
        }
      }
      if (runFirst < 0 || runLast <= runFirst) return false;
      mergedCount = runLast - runFirst + 1;
      if (!dispatch) return true;

      let fromPos = parentContentStart;
      for (let i = 0; i < runFirst; i++) fromPos += parent.child(i).nodeSize;
      let toPos = fromPos;
      const mergedChildren = [];
      for (let i = runFirst; i <= runLast; i++) {
        const q = parent.child(i);
        toPos += q.nodeSize;
        for (let c = 0; c < q.childCount; c++) {
          mergedChildren.push(q.child(c));
        }
      }
      const mergedQuote = schema.nodes.blockquote.create(null, mergedChildren);
      const tr = state.tr.replaceWith(fromPos, toPos, mergedQuote);
      const safePos = Math.min(Math.max(fromPos + 2, state.selection.from), tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
      dispatch(tr);
      return true;
    };
    return { cmd, getMergedCount: () => mergedCount };
  }

  pasteSmartUrlOnSelection(rawPlain) {
    const url = normalizeSmartPasteUrl(rawPlain);
    if (!url || !this.view) return null;
    const { state } = this.view;
    const { selection, doc } = state;
    if (!(selection instanceof TextSelection) || selection.empty) return null;
    const { from, to } = selection;
    const $from = doc.resolve(from);
    const $to = doc.resolve(to);
    if (!$from.sameParent($to) || !$from.parent.isTextblock) return null;
    const selectedText = doc.textBetween(from, to, '\n');
    if (!selectedText.trim() || /[\r\n]/.test(selectedText)) return null;
    const linkType = schema.marks.link;
    if (!linkType) return null;

    let hasExistingLink = false;
    let hasCodeMark = false;
    doc.nodesBetween(from, to, node => {
      if (!node.isText) return true;
      if (linkType.isInSet(node.marks)) hasExistingLink = true;
      if (schema.marks.code?.isInSet(node.marks)) hasCodeMark = true;
      return true;
    });
    if (hasCodeMark && !hasExistingLink) return null;
    if (!hasExistingLink && /^(?:https?:\/\/|mailto:|www\.)/i.test(selectedText.trim())) return null;

    let tr = state.tr;
    if (hasExistingLink) {
      tr = tr.removeMark(from, to, linkType);
    }
    tr = tr.addMark(from, to, linkType.create({ href: url, title: null }));
    tr.setSelection(TextSelection.create(tr.doc, from, to));
    this.view.focus();
    this.view.dispatch(tr);
    return { updatedExisting: hasExistingLink, url };
  }

  toggleTaskCheckbox(charPos) {
    if (!Number.isInteger(charPos)) return false;
    const { state } = this.view;
    if (charPos < 1 || charPos + 2 > state.doc.content.size) return false;
    const current = state.doc.textBetween(charPos - 1, charPos + 2);
    if (!/^\[[ xX]\]$/.test(current)) return false;
    const nextChar = current[1].toLowerCase() === 'x' ? ' ' : 'x';
    this.view.dispatch(state.tr.insertText(nextChar, charPos, charPos + 1));
    return true;
  }

  findActiveOrFirstTaskList(state = this.view?.state, predicate = null) {
    if (!state) return null;
    const { $from } = state.selection;
    for (let d = $from.depth; d > 0; d--) {
      const n = $from.node(d);
      if (n.type.name === 'bullet_list' || n.type.name === 'ordered_list') {
        const pos = $from.before(d);
        const summary = inspectTaskListNode(n, pos);
        if (summary && (!predicate || predicate(summary))) {
          return { listNode: n, listPos: pos, summary };
        }
      }
    }
    let found = null;
    state.doc.descendants((node, pos) => {
      if (found) return false;
      if (node.type.name === 'bullet_list' || node.type.name === 'ordered_list') {
        const summary = inspectTaskListNode(node, pos);
        if (summary && (!predicate || predicate(summary))) {
          found = { listNode: node, listPos: pos, summary };
          return false;
        }
      }
      return true;
    });
    return found;
  }

  toggleTaskListPendingFilter(explicitListPos = null) {
    if (!this.view) return null;
    const { state } = this.view;
    let target = null;
    if (Number.isInteger(explicitListPos) && explicitListPos >= 0 && explicitListPos < state.doc.content.size) {
      const node = state.doc.nodeAt(explicitListPos);
      const summary = inspectTaskListNode(node, explicitListPos);
      if (summary && summary.total > 0) target = { listNode: node, listPos: explicitListPos, summary };
    } else {
      target = this.findActiveOrFirstTaskList(state, s => s.completed > 0 || this.taskListPendingOnly.size > 0);
      if (!target) target = this.findActiveOrFirstTaskList(state, s => s.total > 0);
    }
    if (!target) return null;
    const { listPos, summary } = target;
    const wasPendingOnly = this.taskListPendingOnly.has(listPos);
    if (wasPendingOnly) {
      this.taskListPendingOnly.delete(listPos);
      this.refresh();
      return { pendingOnly: false, completed: summary.completed, total: summary.total, listPos };
    }
    if (summary.completed === 0) {
      return { pendingOnly: false, completed: 0, total: summary.total, listPos, noop: true };
    }
    this.taskListPendingOnly.add(listPos);
    this.refresh();
    return { pendingOnly: true, completed: summary.completed, total: summary.total, listPos };
  }

  copyTaskListItems(mode = 'pending', explicitListPos = null) {
    this.flush();
    if (!this.view) return null;
    const { state } = this.view;
    let target = null;
    if (Number.isInteger(explicitListPos) && explicitListPos >= 0 && explicitListPos < state.doc.content.size) {
      const node = state.doc.nodeAt(explicitListPos);
      const summary = inspectTaskListNode(node, explicitListPos);
      if (summary && summary.total > 0) target = { listNode: node, listPos: explicitListPos, summary };
    } else {
      target = this.findActiveOrFirstTaskList(state, s => s.total > 0);
    }
    if (!target) return null;
    const extracted = extractTaskListItemsMarkdown(target.listNode, mode);
    if (extracted.count > 0 && extracted.markdown) {
      if (typeof window !== 'undefined') window.__lastCopiedTasksMarkdown = extracted.markdown;
      try { navigator.clipboard?.writeText?.(extracted.markdown).catch(() => {}); } catch {}
    }
    return {
      ...extracted,
      listPos: target.listPos,
    };
  }

  toggleSectionFocusLock(explicitState = null) {
    const next = typeof explicitState === 'boolean' ? explicitState : !this.sectionFocusLock;
    this.sectionFocusLock = next;
    this.container?.classList?.toggle('section-focus-locked', next);
    this.refresh();
    return { active: next };
  }

  toggleAllTaskListItems(explicitListPos = null) {
    this.flush();
    if (!this.view) return null;
    const { state } = this.view;
    let target = null;
    if (Number.isInteger(explicitListPos) && explicitListPos >= 0 && explicitListPos < state.doc.content.size) {
      const node = state.doc.nodeAt(explicitListPos);
      const summary = inspectTaskListNode(node, explicitListPos);
      if (summary && summary.total > 0) target = { listNode: node, listPos: explicitListPos, summary };
    } else {
      target = this.findActiveOrFirstTaskList(state, s => s.total > 0);
    }
    if (!target) return null;
    const { listNode, listPos, summary } = target;
    const allDone = summary.completed === summary.total;
    const targetChecked = !allDone;
    const nextChar = targetChecked ? 'x' : ' ';
    const charPositions = [];
    let childOffset = listPos + 1;
    for (let i = 0; i < listNode.childCount; i++) {
      const child = listNode.child(i);
      const task = inspectTaskItemNode(child, childOffset);
      if (task && task.checked !== targetChecked) {
        charPositions.push(task.charPos);
      }
      childOffset += child.nodeSize;
    }
    if (!charPositions.length) return null;
    let tr = state.tr;
    for (let i = charPositions.length - 1; i >= 0; i--) {
      const charPos = charPositions[i];
      tr = tr.insertText(nextChar, charPos, charPos + 1);
    }
    const safePos = Math.min(Math.max(listPos + 2, state.selection.from), tr.doc.content.size);
    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
    this.view.focus();
    this.view.dispatch(tr);
    this.flush();
    return { checked: targetChecked, count: charPositions.length, total: summary.total };
  }

  sortTaskListCompleted(explicitListPos = null) {
    const { state } = this.view;
    let target = null;
    if (Number.isInteger(explicitListPos) && explicitListPos >= 0 && explicitListPos < state.doc.content.size) {
      const node = state.doc.nodeAt(explicitListPos);
      const summary = inspectTaskListNode(node, explicitListPos);
      if (summary?.canSort) target = { listNode: node, listPos: explicitListPos, summary };
    } else {
      target = this.findActiveOrFirstTaskList(state, s => s.canSort);
    }
    if (!target) return 0;
    const { listNode, listPos, summary } = target;
    const pendingItems = [];
    const completedItems = [];
    for (let i = 0; i < listNode.childCount; i++) {
      const child = listNode.child(i);
      const st = summary.itemStates[i];
      if (st?.isTask && st.checked) completedItems.push(child);
      else pendingItems.push(child);
    }
    const nextList = listNode.type.create(listNode.attrs, [...pendingItems, ...completedItems]);
    const tr = state.tr.replaceWith(listPos, listPos + listNode.nodeSize, nextList);
    const safePos = Math.min(Math.max(listPos + 2, state.selection.from), tr.doc.content.size);
    tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
    this.view.dispatch(tr);
    return completedItems.length;
  }

  pruneTaskListCompleted(explicitListPos = null) {
    const { state } = this.view;
    let target = null;
    if (Number.isInteger(explicitListPos) && explicitListPos >= 0 && explicitListPos < state.doc.content.size) {
      const node = state.doc.nodeAt(explicitListPos);
      const summary = inspectTaskListNode(node, explicitListPos);
      if (summary?.canPrune) target = { listNode: node, listPos: explicitListPos, summary };
    } else {
      target = this.findActiveOrFirstTaskList(state, s => s.canPrune);
    }
    if (!target) return 0;
    const { listNode, listPos, summary } = target;
    const keptItems = [];
    let removed = 0;
    for (let i = 0; i < listNode.childCount; i++) {
      const child = listNode.child(i);
      const st = summary.itemStates[i];
      if (st?.isTask && st.checked) removed++;
      else keptItems.push(child);
    }
    if (!removed) return 0;
    let tr;
    if (keptItems.length === 0) {
      tr = state.tr.delete(listPos, listPos + listNode.nodeSize);
    } else {
      const nextList = listNode.type.create(listNode.attrs, keptItems);
      tr = state.tr.replaceWith(listPos, listPos + listNode.nodeSize, nextList);
    }
    const safePos = Math.min(Math.max(1, Math.min(listPos + 2, state.selection.from)), tr.doc.content.size);
    tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
    this.view.dispatch(tr);
    return removed;
  }

  moveActiveTaskItem(direction) {
    return (state, dispatch) => {
      if (direction !== -1 && direction !== 1) return false;
      const { $from } = state.selection;
      let itemDepth = -1;
      for (let d = $from.depth; d > 0; d--) {
        const node = $from.node(d);
        if (node.type.name === 'list_item') {
          const pos = $from.before(d);
          if (inspectTaskItemNode(node, pos)) {
            itemDepth = d;
            break;
          }
        }
      }
      if (itemDepth < 1) return false;
      const listDepth = itemDepth - 1;
      const listNode = $from.node(listDepth);
      if (listNode.type.name !== 'bullet_list' && listNode.type.name !== 'ordered_list') return false;
      const itemIndex = $from.index(listDepth);
      const targetIndex = itemIndex + direction;
      if (targetIndex < 0 || targetIndex >= listNode.childCount) return false;

      if (!dispatch) return true;

      const listPos = listDepth === 0 ? 0 : $from.before(listDepth);
      const itemPos = $from.before(itemDepth);
      const offsetInItem = Math.max(0, state.selection.from - itemPos);

      const children = [];
      for (let i = 0; i < listNode.childCount; i++) children.push(listNode.child(i));
      const [moved] = children.splice(itemIndex, 1);
      children.splice(targetIndex, 0, moved);

      const nextList = listNode.type.create(listNode.attrs, children);
      const tr = state.tr.replaceWith(listPos, listPos + listNode.nodeSize, nextList);

      let nextItemPos = listPos + 1;
      for (let i = 0; i < targetIndex; i++) nextItemPos += children[i].nodeSize;
      const clampedSelectionPos = Math.min(
        Math.max(nextItemPos + 1, nextItemPos + offsetInItem),
        Math.min(nextItemPos + moved.nodeSize - 1, tr.doc.content.size),
      );
      tr.setSelection(TextSelection.near(tr.doc.resolve(clampedSelectionPos)));
      dispatch(tr.scrollIntoView());
      return true;
    };
  }

  moveTaskListItem(direction) {
    this.flush();
    if (!this.view) return false;
    this.view.focus();
    return this.moveActiveTaskItem(direction)(this.view.state, this.view.dispatch);
  }

  toggleActiveTaskDueDate(dateStr = formatLocalIsoDate(), explicitListPos = null) {
    this.flush();
    if (!this.view) return null;
    const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '').trim())
      ? String(dateStr).trim()
      : formatLocalIsoDate();
    const { state } = this.view;
    const { $from } = state.selection;
    let targetItemNode = null;
    let targetItemPos = -1;

    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d);
      if (node.type.name === 'list_item') {
        const pos = $from.before(d);
        if (inspectTaskItemNode(node, pos)) {
          if (Number.isInteger(explicitListPos) && explicitListPos >= 0) {
            const parentListPos = d > 1 ? $from.before(d - 1) : 0;
            if (parentListPos === explicitListPos) {
              targetItemNode = node;
              targetItemPos = pos;
              break;
            }
          } else {
            targetItemNode = node;
            targetItemPos = pos;
            break;
          }
        }
      }
    }

    if (!targetItemNode && Number.isInteger(explicitListPos) && explicitListPos >= 0 && explicitListPos < state.doc.content.size) {
      const listNode = state.doc.nodeAt(explicitListPos);
      if (listNode && (listNode.type.name === 'bullet_list' || listNode.type.name === 'ordered_list')) {
        let fallbackNode = null;
        let fallbackPos = -1;
        let childOffset = explicitListPos + 1;
        for (let i = 0; i < listNode.childCount; i++) {
          const child = listNode.child(i);
          const task = inspectTaskItemNode(child, childOffset);
          if (task) {
            if (!fallbackNode) {
              fallbackNode = child;
              fallbackPos = childOffset;
            }
            if (!task.checked) {
              targetItemNode = child;
              targetItemPos = childOffset;
              break;
            }
          }
          childOffset += child.nodeSize;
        }
        if (!targetItemNode && fallbackNode) {
          targetItemNode = fallbackNode;
          targetItemPos = fallbackPos;
        }
      }
    }

    if (!targetItemNode || targetItemPos < 0) return null;
    const firstPara = targetItemNode.firstChild;
    if (!firstPara || firstPara.type.name !== 'paragraph') return null;
    const paraPos = targetItemPos + 1;
    const paraEnd = paraPos + firstPara.nodeSize - 1;
    const text = firstPara.textContent;
    const dueRe = /[ \t]*📅[ \t]*(\d{4}-\d{2}-\d{2})\b/;
    const match = dueRe.exec(text);

    let tr = state.tr;
    let actionKind = 'added';
    let targetCursorPos = paraEnd;
    if (match) {
      let curOffset = 0;
      let matchDocFrom = -1;
      let matchDocTo = -1;
      firstPara.forEach((child, offset) => {
        if (!child.isText) return;
        const start = curOffset;
        const end = curOffset + child.text.length;
        if (match.index >= start && match.index + match[0].length <= end) {
          matchDocFrom = paraPos + 1 + offset + (match.index - start);
          matchDocTo = matchDocFrom + match[0].length;
        }
        curOffset = end;
      });
      if (matchDocFrom >= 0 && matchDocTo >= matchDocFrom) {
        if (match[1] === targetDate) {
          tr = tr.delete(matchDocFrom, matchDocTo);
          targetCursorPos = matchDocFrom;
          actionKind = 'removed';
        } else {
          const prefix = match[0].startsWith(' ') || match[0].startsWith('\t') ? ' ' : '';
          const inserted = `${prefix}📅 ${targetDate}`;
          tr = tr.insertText(inserted, matchDocFrom, matchDocTo);
          targetCursorPos = matchDocFrom + inserted.length;
          actionKind = 'updated';
        }
      } else {
        return null;
      }
    } else {
      const needsSpace = text.length > 0 && !/[ \t]$/.test(text);
      const inserted = `${needsSpace ? ' ' : ''}📅 ${targetDate}`;
      tr = tr.insertText(inserted, paraEnd);
      targetCursorPos = paraEnd + inserted.length;
      actionKind = 'added';
    }

    const clampedCursor = Math.max(1, Math.min(targetCursorPos, tr.doc.content.size - 1));
    tr = tr.setSelection(TextSelection.create(tr.doc, clampedCursor));
    this.view.focus();
    this.view.dispatch(tr.scrollIntoView());
    this.flush();
    return { action: actionKind, date: targetDate };
  }

  handleTaskListEnter(state, dispatch) {
    const { $from, empty } = state.selection;
    if (!empty) return false;
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d);
      if (node.type.name === 'list_item') {
        const pos = $from.before(d);
        const task = inspectTaskItemNode(node, pos);
        if (!task) return false;
        const firstPara = node.firstChild;
        const bodyText = firstPara ? firstPara.textContent.replace(/^\[[ xX]\][ \t]*/, '') : '';
        if (!bodyText.trim() && node.childCount === 1) {
          if (dispatch) {
            const tr = state.tr.delete(task.bracketFrom, task.markerTo);
            dispatch(tr);
          }
          return true;
        }
        let splitTr = null;
        const canSplit = splitListItem(schema.nodes.list_item)(state, tr => { splitTr = tr; });
        if (!canSplit || !splitTr) return false;
        if (dispatch) {
          const insertPos = splitTr.selection.from;
          splitTr.insertText('[ ] ', insertPos);
          dispatch(splitTr.scrollIntoView());
        }
        return true;
      }
    }
    return false;
  }

  findActiveTableContext(state = this.view.state) {
    const { selection } = state;
    const $pos = selection.$from;
    for (let d = $pos.depth; d > 0; d--) {
      const node = $pos.node(d);
      if (node.type.name === 'table') {
        const tablePos = $pos.before(d);
        const tableStart = $pos.start(d);
        let map;
        try { map = TableMap.get(node); } catch { return null; }
        const columns = new Set();
        const rows = new Set();
        if (selection instanceof CellSelection) {
          selection.forEachCell((_cell, pos) => {
            try {
              const rect = map.findCell(pos - tableStart);
              for (let c = rect.left; c < rect.right; c++) columns.add(c);
              for (let r = rect.top; r < rect.bottom; r++) rows.add(r);
            } catch {}
          });
        } else {
          for (let cd = $pos.depth; cd > d; cd--) {
            const cellNode = $pos.node(cd);
            if (cellNode.type.name === 'table_cell' || cellNode.type.name === 'table_header') {
              try {
                const cellPos = $pos.before(cd) - tableStart;
                const rect = map.findCell(cellPos);
                columns.add(rect.left);
                rows.add(rect.top);
              } catch {}
              break;
            }
          }
        }
        return { tableNode: node, tablePos, tableStart, map, columns: [...columns], rows: [...rows] };
      }
    }
    return null;
  }

  activeTableColumnAlign() {
    const ctx = this.findActiveTableContext();
    if (!ctx || !ctx.columns.length) return null;
    const colIdx = ctx.columns[0];
    if (colIdx < 0 || colIdx >= ctx.map.width) return null;
    for (let r = 0; r < ctx.map.height; r++) {
      const relPos = ctx.map.map[r * ctx.map.width + colIdx];
      const cell = ctx.tableNode.nodeAt(relPos);
      const align = cell?.attrs?.textAlign || cell?.firstChild?.attrs?.textAlign || null;
      if (align) return align;
    }
    return 'left';
  }

  setColumnAlignment(align) {
    const normalized = ['left', 'center', 'right'].includes(align) ? align : null;
    return (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx || !ctx.columns.length) return false;
      if (!dispatch) return true;
      const tr = state.tr;
      const visited = new Set();
      for (const colIdx of ctx.columns) {
        if (colIdx < 0 || colIdx >= ctx.map.width) continue;
        for (let r = 0; r < ctx.map.height; r++) {
          const relPos = ctx.map.map[r * ctx.map.width + colIdx];
          if (visited.has(relPos)) continue;
          visited.add(relPos);
          const cell = ctx.tableNode.nodeAt(relPos);
          if (!cell) continue;
          const absPos = ctx.tableStart + relPos;
          tr.setNodeMarkup(absPos, null, { ...cell.attrs, textAlign: normalized });
        }
      }
      if (tr.docChanged) dispatch(tr);
      return true;
    };
  }

  activeTableColumnStats() {
    const ctx = this.findActiveTableContext();
    if (!ctx || !ctx.columns.length) return null;
    const { selection } = this.view.state;
    const parseNum = raw => {
      const cleaned = raw.replace(/[,，¥￥$€%\s]/g, '');
      if (/^[+-]?\d+(\.\d+)?$/.test(cleaned)) {
        const num = Number(cleaned);
        if (Number.isFinite(num)) return num;
      }
      return null;
    };
    if (selection instanceof CellSelection) {
      const visited = new Set();
      const values = [];
      let cellCount = 0;
      let count = 0;
      let sum = 0;
      let min = Infinity;
      let max = -Infinity;
      selection.forEachCell((cell, pos) => {
        if (visited.has(pos)) return;
        visited.add(pos);
        cellCount++;
        const raw = (cell?.textContent || '').trim();
        if (!raw) return;
        const num = parseNum(raw);
        if (num !== null) {
          count++;
          sum += num;
          values.push(num);
          if (num < min) min = num;
          if (num > max) max = num;
        }
      });
      if (cellCount >= 2 && count >= 2) {
        values.sort((a, b) => a - b);
        const midIdx = values.length >>> 1;
        const median = values.length % 2 === 1 ? values[midIdx] : (values[midIdx - 1] + values[midIdx]) / 2;
        const range = max - min;
        const avg = sum / count;
        const fmt = n => (Math.abs(n - Math.round(n)) < 1e-6 ? Math.round(n).toLocaleString() : Number(n.toFixed(2)).toLocaleString());
        const sumText = fmt(sum);
        const avgText = fmt(avg);
        const medianText = fmt(median);
        const minText = fmt(min);
        const maxText = fmt(max);
        const rangeText = fmt(range);
        return {
          scope: 'selection',
          header: '',
          cellCount,
          count,
          sum,
          avg,
          median,
          min,
          max,
          range,
          sumText,
          avgText,
          medianText,
          minText,
          maxText,
          rangeText,
          summaryText: `Σ ${sumText} · 均 ${avgText} · 中位 ${medianText} · n=${count}`,
          detailText: `已选单元格统计（${count} 项数值）：合计 ${sumText}，均值 ${avgText}，中位数 ${medianText}，区间 ${minText} ~ ${maxText}（极差 ${rangeText}）`,
        };
      }
    }
    return computeTableColumnStatsFromNode(ctx.tableNode, ctx.columns[0], ctx.map);
  }

  sortActiveTableColumn(direction = 'asc') {
    return (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx || !ctx.columns.length) return false;
      const colIdx = ctx.columns[0];
      const { tableNode, tablePos, map } = ctx;
      if (colIdx < 0 || colIdx >= map.width || tableNode.childCount <= 2) return false;
      // Verify no rowspans/colspans break independent row sorting
      if (map.height !== tableNode.childCount) return false;
      for (let r = 1; r < tableNode.childCount; r++) {
        const row = tableNode.child(r);
        if (row.childCount !== map.width) return false;
        for (let c = 0; c < row.childCount; c++) {
          const cell = row.child(c);
          if ((cell.attrs.rowspan || 1) !== 1 || (cell.attrs.colspan || 1) !== 1) return false;
        }
      }
      const headerRow = tableNode.child(0);
      const bodyRows = [];
      for (let r = 1; r < tableNode.childCount; r++) {
        const rowNode = tableNode.child(r);
        const rawText = (rowNode.child(colIdx)?.textContent || '').trim();
        const cleanedNum = rawText.replace(/[,，￥$€%\s]/g, '');
        const isNum = cleanedNum.length > 0 && /^[+-]?\d+(\.\d+)?$/.test(cleanedNum);
        bodyRows.push({ rowNode, rawText, num: isNum ? Number(cleanedNum) : NaN, index: r });
      }
      const mult = direction === 'desc' ? -1 : 1;
      const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
      bodyRows.sort((a, b) => {
        const aEmpty = !a.rawText;
        const bEmpty = !b.rawText;
        if (aEmpty !== bEmpty) return aEmpty ? 1 : -1; // Always keep empty rows at bottom
        if (!Number.isNaN(a.num) && !Number.isNaN(b.num) && a.num !== b.num) {
          return (a.num - b.num) * mult;
        }
        const cmp = collator.compare(a.rawText, b.rawText);
        return cmp !== 0 ? cmp * mult : a.index - b.index;
      });
      const changedOrder = bodyRows.some((item, idx) => item.index !== idx + 1);
      if (!changedOrder) return false;
      if (!dispatch) return true;
      const nextTable = tableNode.type.create(tableNode.attrs, [headerRow, ...bodyRows.map(item => item.rowNode)]);
      const tr = state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
      const safeSelectionPos = Math.min(state.selection.from, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(safeSelectionPos)));
      dispatch(tr);
      return true;
    };
  }

  moveActiveTableRow(delta) {
    return (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx) return false;
      const { tableNode, tablePos, tableStart, map } = ctx;
      if (tableNode.attrs?.format === 'html' || tableNode.childCount < 3) return false;
      for (let r = 0; r < tableNode.childCount; r++) {
        const row = tableNode.child(r);
        for (let c = 0; c < row.childCount; c++) {
          const cell = row.child(c);
          if ((cell.attrs.rowspan || 1) > 1 || (cell.attrs.colspan || 1) > 1) return false;
        }
      }
      const { $from } = state.selection;
      let activeRow = -1;
      let activeCol = ctx.columns[0] ?? 0;
      for (let d = $from.depth; d > 0; d--) {
        const n = $from.node(d);
        if (n.type.name === 'table_cell' || n.type.name === 'table_header') {
          try {
            const rect = map.findCell($from.before(d) - tableStart);
            activeRow = rect.top;
            activeCol = rect.left;
          } catch {}
          break;
        }
      }
      if (activeRow < 1) return false; // Keep header row pinned at row 0
      const targetRow = activeRow + (delta < 0 ? -1 : 1);
      if (targetRow < 1 || targetRow >= tableNode.childCount) return false;
      if (!dispatch) return true;
      const rows = [];
      for (let r = 0; r < tableNode.childCount; r++) rows.push(tableNode.child(r));
      const [moved] = rows.splice(activeRow, 1);
      rows.splice(targetRow, 0, moved);
      const nextTable = tableNode.type.create(tableNode.attrs, rows);
      const tr = state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
      let rowOffset = tablePos + 1;
      for (let r = 0; r < targetRow; r++) rowOffset += rows[r].nodeSize;
      let cellOffset = rowOffset + 1;
      const safeCol = Math.max(0, Math.min(activeCol, rows[targetRow].childCount - 1));
      for (let c = 0; c < safeCol; c++) cellOffset += rows[targetRow].child(c).nodeSize;
      const targetPos = Math.min(cellOffset + 2, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
      dispatch(tr);
      return true;
    };
  }

  moveActiveTableColumn(delta) {
    return (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx) return false;
      const { tableNode, tablePos, tableStart, map } = ctx;
      if (tableNode.attrs?.format === 'html' || map.width < 2 || map.height !== tableNode.childCount) return false;
      for (let r = 0; r < tableNode.childCount; r++) {
        const row = tableNode.child(r);
        if (row.childCount !== map.width) return false;
        for (let c = 0; c < row.childCount; c++) {
          const cell = row.child(c);
          if ((cell.attrs.rowspan || 1) > 1 || (cell.attrs.colspan || 1) > 1) return false;
        }
      }
      const { $from } = state.selection;
      let activeRow = 0;
      let activeCol = ctx.columns[0] ?? 0;
      for (let d = $from.depth; d > 0; d--) {
        const n = $from.node(d);
        if (n.type.name === 'table_cell' || n.type.name === 'table_header') {
          try {
            const rect = map.findCell($from.before(d) - tableStart);
            activeRow = rect.top;
            activeCol = rect.left;
          } catch {}
          break;
        }
      }
      const targetCol = activeCol + (delta < 0 ? -1 : 1);
      if (targetCol < 0 || targetCol >= map.width) return false;
      if (!dispatch) return true;

      const nextRows = [];
      for (let r = 0; r < tableNode.childCount; r++) {
        const row = tableNode.child(r);
        const cells = [];
        for (let c = 0; c < row.childCount; c++) cells.push(row.child(c));
        const [movedCell] = cells.splice(activeCol, 1);
        cells.splice(targetCol, 0, movedCell);
        nextRows.push(row.type.create(row.attrs, cells));
      }
      const nextTable = tableNode.type.create(tableNode.attrs, nextRows);
      const prevSort = this.tables.viewSorts.get(tableNode);
      if (prevSort) {
        let nextSortCol = prevSort.col;
        if (prevSort.col === activeCol) nextSortCol = targetCol;
        else if (prevSort.col === targetCol) nextSortCol = activeCol;
        this.tables.viewSorts.set(nextTable, { col: nextSortCol, dir: prevSort.dir });
      }
      if (this.tables.frozenCols.has(tableNode)) {
        this.tables.frozenCols.add(nextTable);
      }
      const prevCustomWidths = this.tables.customColWidths.get(tableNode);
      if (Array.isArray(prevCustomWidths) && prevCustomWidths.length === map.width) {
        const swappedWidths = [...prevCustomWidths];
        const [movedWidth] = swappedWidths.splice(activeCol, 1);
        swappedWidths.splice(targetCol, 0, movedWidth);
        this.tables.customColWidths.set(nextTable, swappedWidths);
      }

      const tr = state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
      let rowOffset = tablePos + 1;
      const safeRow = Math.max(0, Math.min(activeRow, nextRows.length - 1));
      for (let r = 0; r < safeRow; r++) rowOffset += nextRows[r].nodeSize;
      let cellOffset = rowOffset + 1;
      for (let c = 0; c < targetCol; c++) cellOffset += nextRows[safeRow].child(c).nodeSize;
      const targetPos = Math.min(cellOffset + 2, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
      dispatch(tr);
      return true;
    };
  }

  pasteTsvGridIntoActiveTable(rawText, parseGridFn = null) {
    const state = this.view?.state;
    if (!state || typeof parseGridFn !== 'function') return false;
    const ctx = this.findActiveTableContext(state);
    if (!ctx) return false;
    const { tableNode, tablePos, tableStart, map } = ctx;
    if (tableNode.attrs?.format === 'html' || map.height !== tableNode.childCount) return false;
    for (let r = 0; r < tableNode.childCount; r++) {
      const row = tableNode.child(r);
      if (row.childCount !== map.width) return false;
      for (let c = 0; c < row.childCount; c++) {
        const cell = row.child(c);
        if ((cell.attrs.rowspan || 1) > 1 || (cell.attrs.colspan || 1) > 1) return false;
      }
    }

    const normalized = String(rawText || '').replace(/\r\n/g, '\n').replace(/\n+$/, '');
    if (!normalized.includes('\t')) return false;
    const grid = parseGridFn(normalized);
    if (!grid.length) return false;
    const pasteCols = Math.max(...grid.map(r => r.length));
    if (pasteCols < 1 || (grid.length === 1 && pasteCols < 2)) return false;

    const { $from } = state.selection;
    let startRow = 0;
    let startCol = ctx.columns[0] ?? 0;
    for (let d = $from.depth; d > 0; d--) {
      const n = $from.node(d);
      if (n.type.name === 'table_cell' || n.type.name === 'table_header') {
        try {
          const rect = map.findCell($from.before(d) - tableStart);
          startRow = rect.top;
          startCol = rect.left;
        } catch {}
        break;
      }
    }

    const totalRows = Math.max(tableNode.childCount, startRow + grid.length);
    const totalCols = Math.max(map.width, startCol + pasteCols);
    const colAligns = [];
    for (let c = 0; c < totalCols; c++) {
      if (c < map.width && tableNode.childCount > 0) {
        colAligns.push(tableNode.child(0).child(c)?.attrs?.textAlign || null);
      } else {
        colAligns.push(null);
      }
    }

    const makeCellNode = (cellType, attrs, textValue) => {
      const clean = String(textValue ?? '').replace(/\r?\n/g, ' ').trim();
      const para = clean
        ? schema.nodes.paragraph.create(null, [schema.text(clean)])
        : schema.nodes.paragraph.create();
      return cellType.create(attrs || {}, [para]);
    };

    const nextRows = [];
    for (let r = 0; r < totalRows; r++) {
      const isHeaderRow = r === 0;
      const existingRow = r < tableNode.childCount ? tableNode.child(r) : null;
      const cellType = isHeaderRow ? schema.nodes.table_header : schema.nodes.table_cell;
      const cells = [];
      for (let c = 0; c < totalCols; c++) {
        const existingCell = existingRow && c < existingRow.childCount ? existingRow.child(c) : null;
        const inPastePatch = r >= startRow && r < startRow + grid.length && c >= startCol && c < startCol + pasteCols;
        if (inPastePatch) {
          const rawVal = grid[r - startRow]?.[c - startCol] ?? '';
          const baseAttrs = existingCell ? { ...existingCell.attrs } : { textAlign: colAligns[c] };
          cells.push(makeCellNode(existingCell ? existingCell.type : cellType, baseAttrs, rawVal));
        } else if (existingCell) {
          cells.push(existingCell);
        } else {
          cells.push(makeCellNode(cellType, { textAlign: colAligns[c] }, isHeaderRow ? `列 ${c + 1}` : ''));
        }
      }
      nextRows.push(schema.nodes.table_row.create(existingRow?.attrs || null, cells));
    }

    const nextTable = tableNode.type.create(tableNode.attrs, nextRows);
    if (this.tables.frozenCols.has(tableNode)) {
      this.tables.frozenCols.add(nextTable);
    }
    const tr = state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
    const endRow = Math.min(nextRows.length - 1, startRow + grid.length - 1);
    const endCol = Math.min(totalCols - 1, startCol + pasteCols - 1);
    let rowOffset = tablePos + 1;
    for (let r = 0; r < endRow; r++) rowOffset += nextRows[r].nodeSize;
    let cellOffset = rowOffset + 1;
    for (let c = 0; c < endCol; c++) cellOffset += nextRows[endRow].child(c).nodeSize;
    const targetPos = Math.min(cellOffset + Math.max(2, nextRows[endRow].child(endCol).nodeSize - 2), tr.doc.content.size);
    tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos), -1));
    this.view.dispatch(tr);
    this.flush();
    return { rows: grid.length, cols: pasteCols, expanded: totalRows > tableNode.childCount || totalCols > map.width };
  }

  exportActiveTable(kind = 'tsv') {
    const ctx = this.findActiveTableContext();
    if (!ctx) return '';
    if (kind === 'markdown') return serializeTableNodeAsMarkdown(ctx.tableNode);
    const matrix = extractTableMatrix(ctx.tableNode);
    return kind === 'csv' ? serializeTableMatrixAsCsv(matrix) : serializeTableMatrixAsTsv(matrix);
  }

  exportActiveTableColumn({ includeHeader = true, ctxOverride = null } = {}) {
    const ctx = ctxOverride || this.findActiveTableContext();
    if (!ctx || !ctx.columns.length) return null;
    const cols = [...new Set(ctx.columns)].sort((a, b) => a - b);
    const text = serializeTableColumns(ctx.tableNode, cols, { includeHeader });
    if (!text) return null;
    const firstHeader = (ctx.tableNode.nodeAt(ctx.map.map[cols[0]])?.textContent || '').trim();
    return {
      text,
      columns: cols,
      header: cols.length === 1 ? firstHeader : '',
      rowCount: Math.max(0, ctx.tableNode.childCount - (includeHeader ? 0 : 1)),
    };
  }

  exportActiveTableRow({ ctxOverride = null } = {}) {
    const ctx = ctxOverride || this.findActiveTableContext();
    if (!ctx || !ctx.rows?.length) return null;
    const rowIndices = [...new Set(ctx.rows)].sort((a, b) => a - b);
    const matrix = extractTableMatrix(ctx.tableNode);
    const text = serializeTableRows(matrix, rowIndices);
    if (!text === true && text !== '') return null;
    if (!matrix.length || !rowIndices.length) return null;
    return {
      text,
      rows: rowIndices,
      colCount: ctx.map.width,
      isHeader: rowIndices.length === 1 && rowIndices[0] === 0,
    };
  }

  duplicateActiveTableRow() {
    return (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx) return false;
      const { tableNode, tablePos, tableStart, map } = ctx;
      if (tableNode.attrs?.format === 'html' || tableNode.childCount < 1) return false;
      for (let r = 0; r < tableNode.childCount; r++) {
        const row = tableNode.child(r);
        for (let c = 0; c < row.childCount; c++) {
          const cell = row.child(c);
          if ((cell.attrs.rowspan || 1) > 1 || (cell.attrs.colspan || 1) > 1) return false;
        }
      }
      const { $from } = state.selection;
      let activeRow = ctx.rows?.[0] ?? -1;
      let activeCol = ctx.columns?.[0] ?? 0;
      for (let d = $from.depth; d > 0; d--) {
        const n = $from.node(d);
        if (n.type.name === 'table_cell' || n.type.name === 'table_header') {
          try {
            const rect = map.findCell($from.before(d) - tableStart);
            activeRow = rect.top;
            activeCol = rect.left;
          } catch {}
          break;
        }
      }
      if (activeRow < 0 || activeRow >= tableNode.childCount) return false;
      if (!dispatch) return true;
      const sourceRow = tableNode.child(activeRow);
      // If duplicating header row (row 0), clone as regular table_cell body row directly at index 1
      let clonedRow;
      if (activeRow === 0) {
        const cells = [];
        for (let c = 0; c < sourceRow.childCount; c++) {
          const srcCell = sourceRow.child(c);
          cells.push(schema.nodes.table_cell.create(srcCell.attrs, srcCell.content));
        }
        clonedRow = schema.nodes.table_row.create(sourceRow.attrs, cells);
      } else {
        clonedRow = sourceRow.copy(sourceRow.content);
      }
      const rows = [];
      for (let r = 0; r < tableNode.childCount; r++) rows.push(tableNode.child(r));
      const insertAt = activeRow + 1;
      rows.splice(insertAt, 0, clonedRow);
      const nextTable = tableNode.type.create(tableNode.attrs, rows);
      const tr = state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
      let rowOffset = tablePos + 1;
      for (let r = 0; r < insertAt; r++) rowOffset += rows[r].nodeSize;
      let cellOffset = rowOffset + 1;
      const safeCol = Math.max(0, Math.min(activeCol, rows[insertAt].childCount - 1));
      for (let c = 0; c < safeCol; c++) cellOffset += rows[insertAt].child(c).nodeSize;
      const targetPos = Math.min(cellOffset + 2, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
      dispatch(tr);
      return true;
    };
  }

  clearActiveTableColumn({ keepHeader = true } = {}) {
    return (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx || !ctx.columns.length) return false;
      const { tableNode, tablePos, tableStart, map } = ctx;
      if (tableNode.attrs?.format === 'html') return false;
      const targetCols = new Set(ctx.columns.filter(c => c >= 0 && c < map.width));
      if (!targetCols.size) return false;
      const startRow = keepHeader && tableNode.childCount > 1 ? 1 : 0;
      const visited = new Set();
      const cellsToClear = [];
      for (let r = startRow; r < map.height; r++) {
        for (const colIdx of targetCols) {
          const relPos = map.map[r * map.width + colIdx];
          if (visited.has(relPos)) continue;
          visited.add(relPos);
          const cell = tableNode.nodeAt(relPos);
          if (!cell) continue;
          if ((cell.textContent || '').length > 0 || cell.childCount > 1 || cell.firstChild?.type.name !== 'paragraph') {
            cellsToClear.push({ relPos, cell });
          }
        }
      }
      if (!cellsToClear.length) return false;
      if (!dispatch) return true;
      const tr = state.tr;
      // Replace from end to start so earlier positions remain valid
      cellsToClear.sort((a, b) => b.relPos - a.relPos);
      for (const { relPos, cell } of cellsToClear) {
        const absCellPos = tableStart + relPos;
        const emptyPara = schema.nodes.paragraph.create(cell.firstChild?.attrs || null);
        tr.replaceWith(absCellPos + 1, absCellPos + cell.nodeSize - 1, emptyPara);
      }
      const safePos = Math.min(Math.max(tablePos + 2, state.selection.from), tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
      dispatch(tr);
      return true;
    };
  }

  clearActiveTableRow() {
    return (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx || !ctx.rows?.length) return false;
      const { tableNode, tablePos, tableStart, map } = ctx;
      if (tableNode.attrs?.format === 'html') return false;
      const targetRows = new Set(ctx.rows.filter(r => r >= 0 && r < map.height));
      if (!targetRows.size) return false;
      const visited = new Set();
      const cellsToClear = [];
      for (const rowIdx of targetRows) {
        for (let c = 0; c < map.width; c++) {
          const relPos = map.map[rowIdx * map.width + c];
          if (visited.has(relPos)) continue;
          visited.add(relPos);
          const cell = tableNode.nodeAt(relPos);
          if (!cell) continue;
          if ((cell.textContent || '').length > 0 || cell.childCount > 1 || cell.firstChild?.type.name !== 'paragraph') {
            cellsToClear.push({ relPos, cell });
          }
        }
      }
      if (!cellsToClear.length) return false;
      if (!dispatch) return true;
      const tr = state.tr;
      cellsToClear.sort((a, b) => b.relPos - a.relPos);
      for (const { relPos, cell } of cellsToClear) {
        const absCellPos = tableStart + relPos;
        const emptyPara = schema.nodes.paragraph.create(cell.firstChild?.attrs || null);
        tr.replaceWith(absCellPos + 1, absCellPos + cell.nodeSize - 1, emptyPara);
      }
      const safePos = Math.min(Math.max(tablePos + 2, state.selection.from), tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
      dispatch(tr);
      return true;
    };
  }

  compactActiveTableEmptyRows() {
    let removedCount = 0;
    const cmd = (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx) return false;
      const { tableNode, tablePos, map } = ctx;
      if (tableNode.attrs?.format === 'html' || map.height !== tableNode.childCount || tableNode.childCount <= 1) return false;
      for (let r = 0; r < tableNode.childCount; r++) {
        const row = tableNode.child(r);
        if (row.childCount !== map.width) return false;
        for (let c = 0; c < row.childCount; c++) {
          const cell = row.child(c);
          if ((cell.attrs.rowspan || 1) > 1 || (cell.attrs.colspan || 1) > 1) return false;
        }
      }
      const emptyIndices = findEmptyTableBodyRowIndices(tableNode);
      if (!emptyIndices.length) return false;
      const emptySet = new Set(emptyIndices);
      const keptRows = [tableNode.child(0)];
      for (let r = 1; r < tableNode.childCount; r++) {
        if (!emptySet.has(r)) keptRows.push(tableNode.child(r));
      }
      // Keep at least 1 body row so GFM table stays structurally valid
      if (keptRows.length < 2) {
        if (tableNode.childCount === 2) return false;
        keptRows.push(tableNode.child(1));
        removedCount = tableNode.childCount - 2;
      } else {
        removedCount = tableNode.childCount - keptRows.length;
      }
      if (removedCount <= 0) return false;
      if (!dispatch) return true;
      const nextTable = tableNode.type.create(tableNode.attrs, keptRows);
      const prevSort = this.tables.viewSorts.get(tableNode);
      if (prevSort) this.tables.viewSorts.set(nextTable, prevSort);
      if (this.tables.frozenCols.has(tableNode)) this.tables.frozenCols.add(nextTable);
      const prevCustomWidths = this.tables.customColWidths.get(tableNode);
      if (prevCustomWidths) this.tables.customColWidths.set(nextTable, prevCustomWidths);
      const tr = state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
      const targetPos = Math.min(tablePos + 3, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
      dispatch(tr);
      return true;
    };
    return { cmd, getRemovedCount: () => removedCount };
  }

  deduplicateActiveTableColumn(ctxOverride = null) {
    let result = null;
    const cmd = (state, dispatch) => {
      let ctx = this.findActiveTableContext(state);
      if (!ctx && ctxOverride && Number.isInteger(ctxOverride.tablePos)) {
        const nodeAtPos = state.doc.nodeAt(ctxOverride.tablePos);
        if (nodeAtPos?.type.name === 'table') {
          ctx = {
            tableNode: nodeAtPos,
            tablePos: ctxOverride.tablePos,
            tableStart: ctxOverride.tablePos + 1,
            columns: ctxOverride.columns?.length ? ctxOverride.columns : [0],
            rows: ctxOverride.rows || [1],
            map: TableMap.get(nodeAtPos),
          };
        }
      }
      if (!ctx || !ctx.columns?.length) return false;
      const { tableNode, tablePos } = ctx;
      const colIndex = ctx.columns[0];
      const deduped = deduplicateTableColumnRows(tableNode, colIndex);
      if (!deduped) return false;
      result = {
        removedDuplicateCount: deduped.removedDuplicateCount,
        removedEmptyRowCount: deduped.removedEmptyRowCount,
        totalRemovedCount: deduped.totalRemovedCount,
        keptBodyRowCount: deduped.keptBodyRowCount,
        uniqueValueCount: deduped.uniqueValueCount,
        colIndex,
      };
      if (!dispatch) return true;
      const nextTable = deduped.tableNode;
      const prevSort = this.tables.viewSorts.get(tableNode);
      if (prevSort) this.tables.viewSorts.set(nextTable, prevSort);
      if (this.tables.frozenCols.has(tableNode)) this.tables.frozenCols.add(nextTable);
      const prevCustomWidths = this.tables.customColWidths.get(tableNode);
      if (prevCustomWidths) this.tables.customColWidths.set(nextTable, prevCustomWidths);
      const prevDupCol = this.tables.duplicateCheckCols.get(tableNode);
      if (Number.isInteger(prevDupCol)) this.tables.duplicateCheckCols.set(nextTable, prevDupCol);
      const tr = state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
      const targetPos = Math.min(tablePos + 3, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
      dispatch(tr);
      return true;
    };
    return { cmd, getResult: () => result };
  }

  numberActiveTableColumn(options = {}, ctxOverride = null) {
    let result = null;
    const cmd = (state, dispatch) => {
      let ctx = this.findActiveTableContext(state);
      if (!ctx && ctxOverride && Number.isInteger(ctxOverride.tablePos)) {
        const nodeAtPos = state.doc.nodeAt(ctxOverride.tablePos);
        if (nodeAtPos?.type.name === 'table') {
          ctx = {
            tableNode: nodeAtPos,
            tablePos: ctxOverride.tablePos,
            tableStart: ctxOverride.tablePos + 1,
            columns: ctxOverride.columns?.length ? ctxOverride.columns : [0],
            rows: ctxOverride.rows || [1],
            map: TableMap.get(nodeAtPos),
          };
        }
      }
      if (!ctx || !ctx.columns?.length) return false;
      const { tableNode, tablePos } = ctx;
      const colIndex = ctx.columns[0];
      const numbered = numberTableColumnRows(tableNode, colIndex, options);
      if (!numbered || !numbered.changed) return false;
      result = {
        ...numbered,
        colIndex,
      };
      if (!dispatch) return true;
      const nextTable = numbered.tableNode;
      const prevSort = this.tables.viewSorts.get(tableNode);
      if (prevSort) this.tables.viewSorts.set(nextTable, prevSort);
      if (this.tables.frozenCols.has(tableNode)) this.tables.frozenCols.add(nextTable);
      const prevCustomWidths = this.tables.customColWidths.get(tableNode);
      if (prevCustomWidths) this.tables.customColWidths.set(nextTable, prevCustomWidths);
      const prevDupCol = this.tables.duplicateCheckCols.get(tableNode);
      if (Number.isInteger(prevDupCol)) this.tables.duplicateCheckCols.set(nextTable, prevDupCol);
      const tr = state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
      const targetPos = Math.min(tablePos + 3, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
      dispatch(tr);
      return true;
    };
    return { cmd, getResult: () => result };
  }

  formatActiveTableColumnNumbers() {
    let formattedCount = 0;
    const cmd = (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx || !ctx.columns.length) return false;
      const { tableNode, tablePos, tableStart, map } = ctx;
      if (tableNode.attrs?.format === 'html' || tableNode.childCount <= 1) return false;
      const targetCols = [...new Set(ctx.columns.filter(c => c >= 0 && c < map.width))].sort((a, b) => a - b);
      if (!targetCols.length) return false;
      const visited = new Set();
      const replacements = [];
      for (let r = 1; r < map.height; r++) {
        for (const colIdx of targetCols) {
          const relPos = map.map[r * map.width + colIdx];
          if (visited.has(relPos)) continue;
          visited.add(relPos);
          const cell = tableNode.nodeAt(relPos);
          if (!cell || cell.childCount !== 1 || cell.firstChild?.type.name !== 'paragraph') continue;
          const para = cell.firstChild;
          if (para.childCount !== 1 || !para.firstChild?.isText) continue;
          const textNode = para.firstChild;
          const nextText = formatNumericTableCellValue(textNode.text);
          if (nextText !== textNode.text) {
            replacements.push({ relPos, cell, para, textNode, nextText });
          }
        }
      }
      formattedCount = replacements.length;
      if (!replacements.length) return false;
      if (!dispatch) return true;
      const tr = state.tr;
      replacements.sort((a, b) => b.relPos - a.relPos);
      for (const { relPos, cell, para, textNode, nextText } of replacements) {
        const absCellPos = tableStart + relPos;
        const nextPara = schema.nodes.paragraph.create(para.attrs, [schema.text(nextText, textNode.marks)]);
        tr.replaceWith(absCellPos + 1, absCellPos + cell.nodeSize - 1, nextPara);
      }
      const safePos = Math.min(Math.max(tablePos + 2, state.selection.from), tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
      dispatch(tr);
      return true;
    };
    return { cmd, getFormattedCount: () => formattedCount };
  }

  toggleActiveTableColumnCodeWrap(ctxOverride = null) {
    let updatedCount = 0;
    let wrappedMode = true;
    const cmd = (state, dispatch) => {
      const ctx = ctxOverride || this.findActiveTableContext(state);
      if (!ctx || !ctx.columns.length) return false;
      const { tableNode, tablePos, tableStart, map } = ctx;
      if (tableNode.attrs?.format === 'html' || tableNode.childCount <= 1) return false;
      const targetCols = [...new Set(ctx.columns.filter(c => c >= 0 && c < map.width))].sort((a, b) => a - b);
      if (!targetCols.length) return false;
      const visited = new Set();
      const eligible = [];
      let alreadyCodeCount = 0;
      const codeMarkType = schema.marks.code;

      for (let r = 1; r < map.height; r++) {
        for (const colIdx of targetCols) {
          const relPos = map.map[r * map.width + colIdx];
          if (visited.has(relPos)) continue;
          visited.add(relPos);
          const cell = tableNode.nodeAt(relPos);
          if (!cell || cell.childCount !== 1 || cell.firstChild?.type.name !== 'paragraph') continue;
          const para = cell.firstChild;
          const rawText = para.textContent || '';
          const trimmed = rawText.trim();
          if (!trimmed || /^(?:—|--|-)$/.test(trimmed)) continue;
          if (para.childCount !== 1 || !para.firstChild?.isText) continue;
          const textNode = para.firstChild;
          const hasCodeMark = textNode.marks.some(m => m.type === codeMarkType);
          const hasLiteralBackticks = /^(`+)(.+)\1$/.test(trimmed);
          const isCode = hasCodeMark || hasLiteralBackticks;
          if (isCode) alreadyCodeCount++;
          eligible.push({ relPos, cell, para, textNode, trimmed, hasCodeMark, hasLiteralBackticks });
        }
      }
      if (!eligible.length) return false;
      const shouldWrap = alreadyCodeCount < eligible.length;
      wrappedMode = shouldWrap;
      const updates = [];

      for (const item of eligible) {
        if (shouldWrap) {
          if (item.hasCodeMark) continue;
          const cleanInner = item.hasLiteralBackticks ? toggleTableCellCodeWrap(item.trimmed) : item.trimmed;
          const nextMarks = codeMarkType.create().addToSet(item.textNode.marks);
          updates.push({
            relPos: item.relPos,
            cell: item.cell,
            para: item.para,
            nextText: cleanInner || item.trimmed,
            nextMarks,
          });
        } else {
          if (!item.hasCodeMark && !item.hasLiteralBackticks) continue;
          const cleanInner = item.hasLiteralBackticks ? (toggleTableCellCodeWrap(item.trimmed) || item.trimmed) : item.trimmed;
          const nextMarks = codeMarkType.removeFromSet(item.textNode.marks);
          updates.push({
            relPos: item.relPos,
            cell: item.cell,
            para: item.para,
            nextText: cleanInner,
            nextMarks,
          });
        }
      }

      updatedCount = updates.length;
      if (!updates.length) return false;
      if (!dispatch) return true;
      const tr = state.tr;
      updates.sort((a, b) => b.relPos - a.relPos);
      for (const { relPos, cell, para, nextText, nextMarks } of updates) {
        const absCellPos = tableStart + relPos;
        const nextPara = schema.nodes.paragraph.create(para.attrs, nextText ? [schema.text(nextText, nextMarks)] : []);
        tr.replaceWith(absCellPos + 1, absCellPos + cell.nodeSize - 1, nextPara);
      }
      const safePos = Math.min(Math.max(tablePos + 2, state.selection.from), tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
      dispatch(tr);
      return true;
    };
    return { cmd, getResult: () => ({ wrapped: wrappedMode, count: updatedCount }) };
  }

  applyActiveTableColumnAffix(prefix = '', suffix = '', ctxOverride = null) {
    let updatedCount = 0;
    let wrappedMode = true;
    const pre = String(prefix ?? '');
    const suf = String(suffix ?? '');
    const cmd = (state, dispatch) => {
      if (!pre && !suf) return false;
      const ctx = ctxOverride || this.findActiveTableContext(state);
      if (!ctx || !ctx.columns.length) return false;
      const { tableNode, tablePos, tableStart, map } = ctx;
      if (tableNode.attrs?.format === 'html' || tableNode.childCount <= 1) return false;
      const targetCols = [...new Set(ctx.columns.filter(c => c >= 0 && c < map.width))].sort((a, b) => a - b);
      if (!targetCols.length) return false;
      const visited = new Set();
      const eligible = [];
      let alreadyAffixedCount = 0;

      for (let r = 1; r < map.height; r++) {
        for (const colIdx of targetCols) {
          const relPos = map.map[r * map.width + colIdx];
          if (visited.has(relPos)) continue;
          visited.add(relPos);
          const cell = tableNode.nodeAt(relPos);
          if (!cell || cell.childCount !== 1 || cell.firstChild?.type.name !== 'paragraph') continue;
          const para = cell.firstChild;
          if (para.childCount !== 1 || !para.firstChild?.isText) continue;
          const textNode = para.firstChild;
          const rawText = textNode.text || '';
          if (!isAffixEligibleTableCellText(rawText)) continue;
          const hasAffix = hasTableCellAffix(rawText, pre, suf);
          if (hasAffix) alreadyAffixedCount++;
          eligible.push({ relPos, cell, para, textNode, rawText, hasAffix });
        }
      }
      if (!eligible.length) return false;
      const shouldWrap = alreadyAffixedCount < eligible.length;
      wrappedMode = shouldWrap;
      const mode = shouldWrap ? 'wrap' : 'strip';
      const updates = [];

      for (const item of eligible) {
        const nextText = applyTableCellAffix(item.rawText, pre, suf, mode);
        if (nextText === null || nextText === item.rawText.trim()) continue;
        updates.push({
          relPos: item.relPos,
          cell: item.cell,
          para: item.para,
          nextText,
          nextMarks: item.textNode.marks,
        });
      }

      updatedCount = updates.length;
      if (!updates.length) return false;
      if (!dispatch) return true;
      const tr = state.tr;
      updates.sort((a, b) => b.relPos - a.relPos);
      for (const { relPos, cell, para, nextText, nextMarks } of updates) {
        const absCellPos = tableStart + relPos;
        const nextPara = schema.nodes.paragraph.create(para.attrs, nextText ? [schema.text(nextText, nextMarks)] : []);
        tr.replaceWith(absCellPos + 1, absCellPos + cell.nodeSize - 1, nextPara);
      }
      const safePos = Math.min(Math.max(tablePos + 2, state.selection.from), tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
      dispatch(tr);
      return true;
    };
    return { cmd, getResult: () => ({ wrapped: wrappedMode, count: updatedCount, prefix: pre, suffix: suf }) };
  }

  applyActiveTableColumnCaseTransform(mode = 'cycle', ctxOverride = null) {
    let updatedCount = 0;
    let resolvedMode = mode;
    const cmd = (state, dispatch) => {
      const ctx = ctxOverride || this.findActiveTableContext(state);
      if (!ctx || !ctx.columns.length) return false;
      const { tableNode, tablePos, tableStart, map } = ctx;
      if (tableNode.attrs?.format === 'html' || tableNode.childCount <= 1) return false;
      const targetCols = [...new Set(ctx.columns.filter(c => c >= 0 && c < map.width))].sort((a, b) => a - b);
      if (!targetCols.length) return false;
      const visited = new Set();
      const eligible = [];

      for (let r = 1; r < map.height; r++) {
        for (const colIdx of targetCols) {
          const relPos = map.map[r * map.width + colIdx];
          if (visited.has(relPos)) continue;
          visited.add(relPos);
          const cell = tableNode.nodeAt(relPos);
          if (!cell || cell.childCount !== 1 || cell.firstChild?.type.name !== 'paragraph') continue;
          const para = cell.firstChild;
          if (para.childCount !== 1 || !para.firstChild?.isText) continue;
          const textNode = para.firstChild;
          const rawText = textNode.text || '';
          if (!isAffixEligibleTableCellText(rawText)) continue;
          eligible.push({ relPos, cell, para, textNode, rawText });
        }
      }
      if (!eligible.length) return false;

      resolvedMode = mode === 'cycle'
        ? nextTableColumnCaseMode(eligible.map(e => e.rawText))
        : mode;

      const updates = [];
      for (const item of eligible) {
        const nextText = transformTableCellCase(item.rawText, resolvedMode);
        if (nextText === null || nextText === item.rawText) continue;
        updates.push({
          relPos: item.relPos,
          cell: item.cell,
          para: item.para,
          nextText,
          nextMarks: item.textNode.marks,
        });
      }

      updatedCount = updates.length;
      if (!updates.length) return false;
      if (!dispatch) return true;
      const tr = state.tr;
      updates.sort((a, b) => b.relPos - a.relPos);
      for (const { relPos, cell, para, nextText, nextMarks } of updates) {
        const absCellPos = tableStart + relPos;
        const nextPara = schema.nodes.paragraph.create(para.attrs, nextText ? [schema.text(nextText, nextMarks)] : []);
        tr.replaceWith(absCellPos + 1, absCellPos + cell.nodeSize - 1, nextPara);
      }
      const safePos = Math.min(Math.max(tablePos + 2, state.selection.from), tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
      dispatch(tr);
      return true;
    };
    return { cmd, getResult: () => ({ mode: resolvedMode, count: updatedCount }) };
  }

  swapActiveTableHeaderWithFirstRow() {
    return (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx) return false;
      const { tableNode, tablePos, tableStart, map } = ctx;
      if (tableNode.attrs?.format === 'html' || map.height !== tableNode.childCount || tableNode.childCount < 2) return false;
      for (let r = 0; r < 2; r++) {
        const row = tableNode.child(r);
        if (row.childCount !== map.width) return false;
        for (let c = 0; c < row.childCount; c++) {
          const cell = row.child(c);
          if ((cell.attrs.rowspan || 1) > 1 || (cell.attrs.colspan || 1) > 1) return false;
        }
      }
      if (!dispatch) return true;
      const oldHeader = tableNode.child(0);
      const oldFirstBody = tableNode.child(1);
      const newHeaderCells = [];
      const newFirstBodyCells = [];
      for (let c = 0; c < map.width; c++) {
        const hCell = oldHeader.child(c);
        const bCell = oldFirstBody.child(c);
        const colAlign = hCell.attrs?.textAlign || bCell.attrs?.textAlign || null;
        newHeaderCells.push(schema.nodes.table_header.create({ ...bCell.attrs, textAlign: colAlign }, bCell.content));
        newFirstBodyCells.push(schema.nodes.table_cell.create({ ...hCell.attrs, textAlign: colAlign }, hCell.content));
      }
      const nextRows = [
        schema.nodes.table_row.create(oldFirstBody.attrs, newHeaderCells),
        schema.nodes.table_row.create(oldHeader.attrs, newFirstBodyCells),
      ];
      for (let r = 2; r < tableNode.childCount; r++) {
        nextRows.push(tableNode.child(r));
      }
      const nextTable = tableNode.type.create(tableNode.attrs, nextRows);
      const prevSort = this.tables.viewSorts.get(tableNode);
      if (prevSort) this.tables.viewSorts.set(nextTable, prevSort);
      if (this.tables.frozenCols.has(tableNode)) this.tables.frozenCols.add(nextTable);
      const prevCustomWidths = this.tables.customColWidths.get(tableNode);
      if (prevCustomWidths) this.tables.customColWidths.set(nextTable, prevCustomWidths);
      const tr = state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
      const activeCol = Math.max(0, Math.min(ctx.columns?.[0] ?? 0, map.width - 1));
      let cellOffset = tableStart + 1;
      for (let c = 0; c < activeCol; c++) cellOffset += nextRows[0].child(c).nodeSize;
      const targetPos = Math.min(cellOffset + 2, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
      dispatch(tr);
      return true;
    };
  }

  transposeActiveTable() {
    return (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx) return false;
      const { tableNode, tablePos, tableStart } = ctx;
      if (tableNode.childCount > 60 || (tableNode.child(0)?.childCount ?? 0) > 60) return false;
      const nextTable = transposeTableNode(tableNode);
      if (!nextTable) return false;
      if (!dispatch) return true;
      if (this.tables.frozenCols.has(tableNode)) this.tables.frozenCols.add(nextTable);
      const tr = state.tr.replaceWith(tablePos, tablePos + tableNode.nodeSize, nextTable);
      const targetPos = Math.min(tableStart + 2, tr.doc.content.size);
      tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
      dispatch(tr);
      return true;
    };
  }

  setAllColumnsAlignment(align) {
    const normalized = ['left', 'center', 'right'].includes(align) ? align : null;
    return (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx || ctx.map.width <= 0) return false;
      if (!dispatch) return true;
      const tr = state.tr;
      const visited = new Set();
      for (let colIdx = 0; colIdx < ctx.map.width; colIdx++) {
        for (let r = 0; r < ctx.map.height; r++) {
          const relPos = ctx.map.map[r * ctx.map.width + colIdx];
          if (visited.has(relPos)) continue;
          visited.add(relPos);
          const cell = ctx.tableNode.nodeAt(relPos);
          if (!cell) continue;
          const absPos = ctx.tableStart + relPos;
          tr.setNodeMarkup(absPos, null, { ...cell.attrs, textAlign: normalized });
        }
      }
      if (tr.docChanged) dispatch(tr);
      return true;
    };
  }

  isActiveTableFirstColFrozen(ctxOverride = null) {
    const ctx = ctxOverride || this.findActiveTableContext();
    if (!ctx) return false;
    const dom = this.tables.getDomElement(ctx.tableNode) || this.view.nodeDOM(ctx.tablePos);
    const item = dom && this.tables.entries.get(dom);
    const currentNode = item?.node || ctx.tableNode;
    return this.tables.frozenCols.has(currentNode) || this.tables.frozenCols.has(ctx.tableNode);
  }

  toggleActiveTableFreezeFirstCol(ctxOverride = null) {
    const ctx = ctxOverride || this.findActiveTableContext();
    if (!ctx) return false;
    const dom = this.tables.getDomElement(ctx.tableNode) || this.view.nodeDOM(ctx.tablePos);
    const item = dom && this.tables.entries.get(dom);
    const currentNode = item?.node || ctx.tableNode;
    const currentlyFrozen = this.tables.frozenCols.has(currentNode) || this.tables.frozenCols.has(ctx.tableNode);
    const nextFrozen = !currentlyFrozen;
    if (nextFrozen) {
      this.tables.frozenCols.add(currentNode);
      this.tables.frozenCols.add(ctx.tableNode);
    } else {
      this.tables.frozenCols.delete(currentNode);
      this.tables.frozenCols.delete(ctx.tableNode);
    }
    if (dom?.classList) {
      dom.classList.toggle('table-freeze-first-col', nextFrozen);
      dom.dataset.stickyFirstCol = String(nextFrozen);
      dom.dataset.scrolledX = String((dom.scrollLeft || 0) > 2);
    }
    return nextFrozen;
  }

  hasActiveTableCustomWidths(ctxOverride = null) {
    const ctx = ctxOverride || this.findActiveTableContext();
    if (!ctx) return false;
    const dom = this.tables.getDomElement(ctx.tableNode) || this.view.nodeDOM(ctx.tablePos);
    const item = dom && this.tables.entries.get(dom);
    const currentNode = item?.node || ctx.tableNode;
    const custom = this.tables.customColWidths.get(currentNode)
      || this.tables.extractColWidthsFromNode(currentNode)
      || this.tables.customColWidths.get(ctx.tableNode)
      || this.tables.extractColWidthsFromNode(ctx.tableNode);
    return Boolean(custom && custom.some(v => Number.isFinite(v) && v > 0));
  }

  resetActiveTableColumnWidths(ctxOverride = null) {
    const ctx = ctxOverride || this.findActiveTableContext();
    if (!ctx) return false;
    const dom = this.tables.getDomElement(ctx.tableNode) || this.view.nodeDOM(ctx.tablePos);
    const item = dom && this.tables.entries.get(dom);
    const currentNode = item?.node || ctx.tableNode;
    const tablePos = item?.getPos ? item.getPos() : ctx.tablePos;
    const tableStart = Number.isInteger(tablePos) ? tablePos + 1 : ctx.tableStart;
    this.tables.customColWidths.delete(currentNode);
    this.tables.customColWidths.delete(ctx.tableNode);
    const tr = this.view.state.tr;
    let offset = tableStart;
    for (let r = 0; r < currentNode.childCount; r++) {
      const row = currentNode.child(r);
      let cellOffset = offset + 1;
      for (let c = 0; c < row.childCount; c++) {
        const cell = row.child(c);
        if (cell.attrs.colwidth) {
          tr.setNodeMarkup(cellOffset, null, { ...cell.attrs, colwidth: null });
        }
        cellOffset += cell.nodeSize;
      }
      offset += row.nodeSize;
    }
    if (tr.docChanged) this.view.dispatch(tr);
    if (item) {
      this.tables.customColWidths.delete(item.node);
      this.tables.fitColumns(item, true);
    }
    return true;
  }

  activeTableViewSortState(ctxOverride = null) {
    const ctx = ctxOverride || this.findActiveTableContext();
    if (!ctx) return null;
    return this.tables.viewSorts.get(ctx.tableNode) || null;
  }

  cycleActiveTableViewSort(ctxOverride = null) {
    const ctx = ctxOverride || this.findActiveTableContext();
    if (!ctx || !ctx.columns.length) return null;
    const col = ctx.columns[0];
    const current = this.tables.viewSorts.get(ctx.tableNode);
    let next = null;
    if (!current || current.col !== col) next = { col, dir: 'asc' };
    else if (current.dir === 'asc') next = { col, dir: 'desc' };
    else next = null;

    if (next) this.tables.viewSorts.set(ctx.tableNode, next);
    else this.tables.viewSorts.delete(ctx.tableNode);

    const dom = this.tables.getDomElement(ctx.tableNode) || this.view.nodeDOM(ctx.tablePos);
    const item = dom && this.tables.entries.get(dom);
    if (item) {
      if (next) this.tables.applyViewSortOverlay(item);
      else this.tables.clearViewSortArtifacts(item);
    }
    return next;
  }

  resetActiveTableViewSort(ctxOverride = null) {
    const ctx = ctxOverride || this.findActiveTableContext();
    if (!ctx) return false;
    this.tables.viewSorts.delete(ctx.tableNode);
    const dom = this.tables.getDomElement(ctx.tableNode) || this.view.nodeDOM(ctx.tablePos);
    const item = dom && this.tables.entries.get(dom);
    if (item) {
      this.tables.clearViewSortArtifacts(item);
      this.tables.applyDuplicateColumnOverlay(item);
    }
    return true;
  }

  activeTableDuplicateCheckState(ctxOverride = null) {
    const ctx = ctxOverride || this.findActiveTableContext();
    if (!ctx) return null;
    const col = this.tables.duplicateCheckCols.get(ctx.tableNode);
    if (!Number.isInteger(col) || col < 0) return null;
    const dom = this.tables.getDomElement(ctx.tableNode) || this.view.nodeDOM(ctx.tablePos);
    const rawAttr = dom?.dataset?.dupCheckedCol || '';
    const parts = rawAttr.split(':');
    const dupCount = parts.length === 2 ? (Number(parts[1]) || 0) : 0;
    return { col, dupCount };
  }

  toggleActiveColumnDuplicateCheck(ctxOverride = null) {
    const ctx = ctxOverride || this.findActiveTableContext();
    if (!ctx || !ctx.columns.length) return null;
    const col = ctx.columns[0];
    const current = this.tables.duplicateCheckCols.get(ctx.tableNode);
    const active = !(Number.isInteger(current) && current === col);
    if (active) this.tables.duplicateCheckCols.set(ctx.tableNode, col);
    else this.tables.duplicateCheckCols.delete(ctx.tableNode);

    const dom = this.tables.getDomElement(ctx.tableNode) || this.view.nodeDOM(ctx.tablePos);
    const item = dom && this.tables.entries.get(dom);
    const dupCount = item ? this.tables.applyDuplicateColumnOverlay(item) : 0;
    this.refresh();
    return { active, col, dupCount };
  }

  fillActiveTableBlankCells(placeholder = '—') {
    let filledCount = 0;
    const fillText = String(placeholder || '—');
    const cmd = (state, dispatch) => {
      const ctx = this.findActiveTableContext(state);
      if (!ctx || ctx.map.height <= 1) return false;
      const { tableNode, tableStart, map } = ctx;
      const targetCells = [];
      const visited = new Set();
      if (state.selection instanceof CellSelection) {
        const selectedCols = new Set(ctx.columns);
        const selectedRows = new Set(ctx.rows.filter(r => r > 0));
        for (const r of selectedRows) {
          for (const c of selectedCols) {
            if (r >= map.height || c >= map.width) continue;
            const relPos = map.map[r * map.width + c];
            if (visited.has(relPos)) continue;
            visited.add(relPos);
            targetCells.push(relPos);
          }
        }
      } else {
        for (let r = 1; r < map.height; r++) {
          for (let c = 0; c < map.width; c++) {
            const relPos = map.map[r * map.width + c];
            if (visited.has(relPos)) continue;
            visited.add(relPos);
            targetCells.push(relPos);
          }
        }
      }

      const emptyAbsCells = [];
      for (const relPos of targetCells) {
        const cell = tableNode.nodeAt(relPos);
        if (!cell) continue;
        if (cell.textContent.trim().length === 0) {
          emptyAbsCells.push({ absPos: tableStart + relPos, cell });
        }
      }
      if (!emptyAbsCells.length) return false;
      if (!dispatch) return true;

      emptyAbsCells.sort((a, b) => b.absPos - a.absPos);
      const tr = state.tr;
      const replacementPara = schema.nodes.paragraph.create(null, schema.text(fillText));
      for (const { absPos, cell } of emptyAbsCells) {
        tr.replaceWith(absPos + 1, absPos + cell.nodeSize - 1, replacementPara);
      }
      filledCount = emptyAbsCells.length;
      dispatch(tr);
      return true;
    };
    return { cmd, getFilledCount: () => filledCount };
  }

  findActiveCodeBlockContext(state = this.view.state) {
    const { $from } = state.selection;
    for (let d = $from.depth; d >= 1; d--) {
      const node = $from.node(d);
      if (node.type === schema.nodes.code_block) {
        return { node, pos: $from.before(d) };
      }
    }
    return null;
  }

  formatActiveCodeBlock() {
    let status = 'no-block';
    const cmd = (state, dispatch) => {
      const ctx = this.findActiveCodeBlockContext(state);
      if (!ctx) return false;
      const rawText = ctx.node.textContent || '';
      const rawParams = ctx.node.attrs.params || '';
      const meta = parseCodeFenceMeta(rawParams);
      const rawHead = String(rawParams).replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0]?.toLowerCase() || '';
      const targetLang = meta.language !== 'plaintext' ? meta.language : rawHead;
      if (!canFormatStructuredCodeLanguage(targetLang)) {
        status = 'unsupported-lang';
        return false;
      }
      const formatted = formatStructuredCodeSnippet(rawText, targetLang);
      if (formatted === null) {
        status = 'syntax-error';
        return false;
      }
      if (formatted === rawText) {
        status = 'unchanged';
        return false;
      }
      if (!dispatch) return true;
      status = 'formatted';
      const tr = state.tr.replaceWith(
        ctx.pos + 1,
        ctx.pos + ctx.node.nodeSize - 1,
        formatted ? schema.text(formatted) : [],
      );
      dispatch(tr);
      return true;
    };
    return { cmd, getStatus: () => status };
  }

  normalizeActiveCodeBlockIndent() {
    let status = 'no-block';
    const cmd = (state, dispatch) => {
      const ctx = this.findActiveCodeBlockContext(state);
      if (!ctx) return false;
      const rawText = ctx.node.textContent || '';
      const normalized = normalizeCodeBlockIndentation(rawText, 2);
      if (normalized === rawText) {
        status = 'unchanged';
        return false;
      }
      if (!dispatch) return true;
      status = 'normalized';
      const tr = state.tr.replaceWith(
        ctx.pos + 1,
        ctx.pos + ctx.node.nodeSize - 1,
        normalized ? schema.text(normalized) : [],
      );
      dispatch(tr);
      return true;
    };
    return { cmd, getStatus: () => status };
  }

  shiftActiveSectionHeadingLevels(delta) {
    let shiftedCount = 0;
    let rootNextLevel = 0;
    const cmd = (state, dispatch) => {
      if (delta !== -1 && delta !== 1) return false;
      const { doc, selection } = state;
      const cursorPos = selection.from;
      const topHeadings = [];
      doc.forEach((child, offset, index) => {
        if (child.type === schema.nodes.heading) {
          topHeadings.push({ node: child, pos: offset, index, level: Number(child.attrs.level) || 1 });
        }
      });
      if (!topHeadings.length) return false;
      let rootIdx = -1;
      for (let i = 0; i < topHeadings.length; i++) {
        if (topHeadings[i].pos <= cursorPos) rootIdx = i;
        else break;
      }
      if (rootIdx < 0) return false;
      const root = topHeadings[rootIdx];
      const targets = [root];
      for (let j = rootIdx + 1; j < topHeadings.length; j++) {
        if (topHeadings[j].level > root.level) targets.push(topHeadings[j]);
        else break;
      }
      for (const h of targets) {
        const nextLevel = h.level + delta;
        if (nextLevel < 1 || nextLevel > 6) return false;
      }
      if (!dispatch) return true;
      const tr = state.tr;
      for (const h of targets) {
        tr.setNodeMarkup(h.pos, null, { ...h.node.attrs, level: h.level + delta });
      }
      shiftedCount = targets.length;
      rootNextLevel = root.level + delta;
      dispatch(tr);
      return true;
    };
    return { cmd, getShiftedCount: () => shiftedCount, getRootNextLevel: () => rootNextLevel };
  }

  format(action, payload = null) {
    if (action.startsWith('callout-')) {
      const targetKey = action.slice('callout-'.length).toLowerCase();
      const entry = CALLOUT_ORDER.find(([k]) => k === targetKey);
      if (entry) {
        const { state } = this.view;
        const { $from } = state.selection;
        for (let d = $from.depth; d > 0; d--) {
          const ancestor = $from.node(d);
          if (ancestor.type.name === 'blockquote') {
            const bqPos = $from.before(d);
            const existing = inspectCalloutNode(ancestor, bqPos);
            if (existing) {
              this.view.focus();
              if (existing.type === targetKey) return true;
              return this.switchCalloutType(bqPos, targetKey);
            }
            const firstChild = ancestor.firstChild;
            if (firstChild && firstChild.type.name === 'paragraph') {
              this.view.focus();
              const headerPara = schema.nodes.paragraph.create(null, [schema.text(`[!${entry[1]}]`)]);
              this.view.dispatch(state.tr.insert(bqPos + 1, headerPara));
              return true;
            }
          }
        }
      }
      return false;
    }
    if (action === 'table-sort-asc' || action === 'table-sort-desc') {
      const dir = action === 'table-sort-desc' ? 'desc' : 'asc';
      this.view.focus();
      const done = this.sortActiveTableColumn(dir)(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
      }
      return done;
    }
    if (action === 'table-align-left' || action === 'table-align-center' || action === 'table-align-right') {
      const align = action.replace('table-align-', '');
      this.view.focus();
      const done = this.setColumnAlignment(align)(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
      }
      return done;
    }
    if (action === 'row-move-up' || action === 'row-move-down') {
      const delta = action === 'row-move-up' ? -1 : 1;
      this.view.focus();
      const done = this.moveActiveTableRow(delta)(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
      }
      return done;
    }
    if (action === 'column-move-left' || action === 'column-move-right') {
      const delta = action === 'column-move-left' ? -1 : 1;
      this.view.focus();
      const done = this.moveActiveTableColumn(delta)(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
      }
      return done;
    }
    if (action === 'table-clear-column') {
      this.view.focus();
      const done = this.clearActiveTableColumn({ keepHeader: true })(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
      }
      return done;
    }
    if (action === 'task-sort-completed') {
      this.view.focus();
      const sorted = this.sortTaskListCompleted();
      if (sorted) {
        this.reportCurrentSelection();
      }
      return sorted;
    }
    if (action === 'task-toggle-all') {
      this.view.focus();
      const res = this.toggleAllTaskListItems();
      if (res) {
        this.reportCurrentSelection();
      }
      return res;
    }
    if (action === 'task-prune-completed') {
      this.view.focus();
      const pruned = this.pruneTaskListCompleted();
      if (pruned) {
        this.reportCurrentSelection();
      }
      return pruned;
    }
    if (action === 'table-duplicate-row') {
      this.view.focus();
      const done = this.duplicateActiveTableRow()(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
      }
      return done;
    }
    if (action === 'table-clear-row') {
      this.view.focus();
      const done = this.clearActiveTableRow()(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
      }
      return done;
    }
    if (action === 'table-compact-empty-rows') {
      this.view.focus();
      const op = this.compactActiveTableEmptyRows();
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return op.getRemovedCount();
      }
      return 0;
    }
    if (action === 'table-format-numbers') {
      this.view.focus();
      const op = this.formatActiveTableColumnNumbers();
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return op.getFormattedCount();
      }
      return 0;
    }
    if (action === 'table-code-column') {
      this.view.focus();
      const op = this.toggleActiveTableColumnCodeWrap();
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return op.getResult();
      }
      return null;
    }
    if (action === 'table-affix-column') {
      this.view.focus();
      const op = this.applyActiveTableColumnAffix(payload?.prefix ?? '', payload?.suffix ?? '', payload?.ctxOverride ?? null);
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return op.getResult();
      }
      return null;
    }
    if (action === 'table-case-column' || action === 'table-case-upper' || action === 'table-case-lower' || action === 'table-case-title' || action === 'table-trim-column') {
      const modeMap = {
        'table-case-column': payload?.mode || 'cycle',
        'table-case-upper': 'upper',
        'table-case-lower': 'lower',
        'table-case-title': 'title',
        'table-trim-column': 'trim',
      };
      this.view.focus();
      const op = this.applyActiveTableColumnCaseTransform(modeMap[action], payload?.ctxOverride ?? null);
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return op.getResult();
      }
      return null;
    }
    if (action === 'table-swap-header') {
      this.view.focus();
      const done = this.swapActiveTableHeaderWithFirstRow()(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
      }
      return done;
    }
    if (action === 'table-transpose') {
      this.view.focus();
      const done = this.transposeActiveTable()(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
      }
      return done;
    }
    if (action === 'table-align-all-left' || action === 'table-align-all-center' || action === 'table-align-all-right') {
      const targetAlign = action.slice('table-align-all-'.length);
      this.view.focus();
      const done = this.setAllColumnsAlignment(targetAlign)(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
      }
      return done;
    }
    if (action === 'table-unify-align') {
      const curAlign = this.activeTableColumnAlign() || 'left';
      this.view.focus();
      const done = this.setAllColumnsAlignment(curAlign)(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return curAlign;
      }
      return false;
    }
    if (action === 'quote-unwrap') {
      this.view.focus();
      const done = this.unwrapActiveBlockquote()(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
      }
      return done;
    }
    if (action === 'quote-merge') {
      this.view.focus();
      const op = this.mergeAdjacentBlockquotes();
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return op.getMergedCount();
      }
      return 0;
    }
    if (action === 'table-fill-blanks') {
      this.view.focus();
      const op = this.fillActiveTableBlankCells('—');
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return op.getFilledCount();
      }
      return 0;
    }
    if (action === 'code-toggle-linenos') {
      const { $from } = this.view.state.selection;
      let cbPos = null;
      for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).type.name === 'code_block') {
          cbPos = $from.before(d);
          break;
        }
      }
      if (cbPos !== null) {
        for (const ctrl of this.codeBlockControllers.values()) {
          if (ctrl.getPos() === cbPos && typeof ctrl.toggleLineNumbers === 'function') {
            return { toggled: true, enabled: ctrl.toggleLineNumbers() };
          }
        }
      }
      if (this.codeBlockControllers.size === 1) {
        const [onlyCtrl] = this.codeBlockControllers.values();
        if (typeof onlyCtrl.toggleLineNumbers === 'function') {
          return { toggled: true, enabled: onlyCtrl.toggleLineNumbers() };
        }
      }
      return { toggled: false, enabled: false };
    }
    if (action === 'code-clear-highlights') {
      const { $from } = this.view.state.selection;
      let cbPos = null;
      for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).type.name === 'code_block') {
          cbPos = $from.before(d);
          break;
        }
      }
      if (cbPos !== null) {
        for (const ctrl of this.codeBlockControllers.values()) {
          if (ctrl.getPos() === cbPos && typeof ctrl.clearHighlightedLines === 'function') {
            return { cleared: ctrl.clearHighlightedLines() };
          }
        }
      }
      for (const ctrl of this.codeBlockControllers.values()) {
        if (typeof ctrl.clearHighlightedLines === 'function' && ctrl.clearHighlightedLines()) {
          return { cleared: true };
        }
      }
      return { cleared: false };
    }
    if (action === 'code-format') {
      this.view.focus();
      const op = this.formatActiveCodeBlock();
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return 'formatted';
      }
      return op.getStatus();
    }
    if (action === 'code-normalize-indent') {
      this.view.focus();
      const op = this.normalizeActiveCodeBlockIndent();
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return 'normalized';
      }
      return op.getStatus();
    }
    if (action === 'heading-promote-section' || action === 'heading-demote-section') {
      const delta = action === 'heading-promote-section' ? -1 : 1;
      this.view.focus();
      const op = this.shiftActiveSectionHeadingLevels(delta);
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return { shiftedCount: op.getShiftedCount(), rootNextLevel: op.getRootNextLevel() };
      }
      return null;
    }
    if (action === 'table-dedup-column') {
      this.view.focus();
      const op = this.deduplicateActiveTableColumn(payload?.ctxOverride ?? null);
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return op.getResult();
      }
      return null;
    }
    if (action === 'callout-default-fold') {
      this.view.focus();
      const res = this.cycleCalloutDefaultFold(payload?.nodePos ?? null);
      if (res) {
        this.reportCurrentSelection();
      }
      return res;
    }
    if (action === 'callout-rename-title') {
      if (typeof payload?.title === 'string') {
        this.view.focus();
        const res = this.renameCalloutTitle(payload?.nodePos ?? null, payload.title);
        if (res?.changed) {
          this.reportCurrentSelection();
        }
        return res;
      }
      return this.startCalloutTitleInlineRename(payload?.nodePos ?? null);
    }
    if (action === 'code-copy-details' || action === 'code-copy-quote') {
      const { $from } = this.view.state.selection;
      let cbPos = null;
      for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).type.name === 'code_block') {
          cbPos = $from.before(d);
          break;
        }
      }
      const invokeCtrl = ctrl => (action === 'code-copy-quote' ? ctrl.copyAsBlockquote?.() : ctrl.copyAsCollapsible?.());
      if (cbPos !== null) {
        for (const ctrl of this.codeBlockControllers.values()) {
          if (ctrl.getPos() === cbPos) {
            const text = invokeCtrl(ctrl);
            if (text) return { copied: true, text };
          }
        }
      }
      if (this.codeBlockControllers.size >= 1) {
        const [firstCtrl] = this.codeBlockControllers.values();
        const text = invokeCtrl(firstCtrl);
        if (text) return { copied: true, text };
      }
      return { copied: false };
    }
    if (action === 'code-rename-title') {
      const { $from } = this.view.state.selection;
      let cbPos = null;
      for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).type.name === 'code_block') {
          cbPos = $from.before(d);
          break;
        }
      }
      const resolveCtrl = () => {
        if (cbPos !== null) {
          for (const ctrl of this.codeBlockControllers.values()) {
            if (ctrl.getPos() === cbPos) return ctrl;
          }
        }
        if (this.codeBlockControllers.size >= 1) {
          const [firstCtrl] = this.codeBlockControllers.values();
          return firstCtrl;
        }
        return null;
      };
      const ctrl = resolveCtrl();
      if (!ctrl) return null;
      if (typeof payload?.title === 'string') {
        const res = ctrl.renameTitle?.(payload.title);
        if (res?.changed) {
          this.reportCurrentSelection();
        }
        return res;
      }
      return ctrl.startTitleInlineRename?.() || false;
    }
    if (action === 'table-number-column') {
      this.view.focus();
      const op = this.numberActiveTableColumn(payload || {}, payload?.ctxOverride ?? null);
      const done = op.cmd(this.view.state, this.view.dispatch);
      if (done) {
        this.reportCurrentSelection();
        return op.getResult();
      }
      return null;
    }
    if (action === 'task-copy-pending' || action === 'task-copy-completed') {
      const mode = action === 'task-copy-completed' ? 'completed' : 'pending';
      return this.copyTaskListItems(mode, payload?.listPos ?? null);
    }
    if (action === 'section-focus-lock') {
      return this.toggleSectionFocusLock(payload?.active);
    }
    const commands = {
      bold: toggleMark(schema.marks.strong), italic: toggleMark(schema.marks.em), strike: toggleMark(schema.marks.strike), code: toggleMark(schema.marks.code),
      heading: setBlockType(schema.nodes.heading, { level: 2 }),
      'heading-1': setBlockType(schema.nodes.heading, { level: 1 }),
      'heading-2': setBlockType(schema.nodes.heading, { level: 2 }),
      'heading-3': setBlockType(schema.nodes.heading, { level: 3 }),
      'heading-4': setBlockType(schema.nodes.heading, { level: 4 }),
      paragraph: setBlockType(schema.nodes.paragraph),
      bullet: wrapInList(schema.nodes.bullet_list), ordered: wrapInList(schema.nodes.ordered_list), quote: wrapIn(schema.nodes.blockquote),
      'row-add-before': addRowBefore, 'row-add': addRowAfter, 'column-add-before': addColumnBefore, 'column-add': addColumnAfter, 'row-delete': deleteRow, 'column-delete': deleteColumn, 'table-delete': deleteTable,
    };
    const command = commands[action];
    if (!command) return false;
    this.view.focus();
    const done = command(this.view.state, this.view.dispatch, this.view);
    if (done) {
      this.reportCurrentSelection();
    }
    return done;
  }
  get hasTextSelection() {
    const { selection, doc } = this.view.state;
    return selection instanceof TextSelection && !selection.empty && doc.textBetween(selection.from, selection.to, '').trim().length > 0;
  }
  get selectedPlainText() {
    const { selection, doc } = this.view.state;
    return selection instanceof TextSelection && !selection.empty ? doc.textBetween(selection.from, selection.to, '\n') : '';
  }
  activeFormats() {
    const { selection, doc } = this.view.state;
    if (!(selection instanceof TextSelection) || selection.empty) return {};
    const { from, to } = selection;
    const { strong, em, strike, code, link } = schema.marks;
    const has = markType => markType ? doc.rangeHasMark(from, to, markType) : false;
    return { bold: has(strong), italic: has(em), strike: has(strike), code: has(code), link: has(link) };
  }
  get anchor() { return this.view.coordsAtPos(this.view.state.selection.from); }
  get topPosition() {
    const rect = this.container.getBoundingClientRect();
    const found = this.view.posAtCoords({ left: rect.left + Math.min(80, rect.width / 4), top: rect.top + 12 });
    return found ? this.resolveLiveSourcePos(this.view.state.doc, found.pos) : 0;
  }
}