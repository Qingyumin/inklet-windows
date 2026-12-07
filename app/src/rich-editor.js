import { EditorState, Plugin, TextSelection } from 'prosemirror-state';
import { EditorView, Decoration, DecorationSet } from 'prosemirror-view';
import { keymap } from 'prosemirror-keymap';
import { baseKeymap, toggleMark, setBlockType, wrapIn, chainCommands } from 'prosemirror-commands';
import { wrapInList, splitListItem, sinkListItem, liftListItem } from 'prosemirror-schema-list';
import { tableEditing, columnResizing, goToNextCell, addRowBefore, addRowAfter, addColumnBefore, addColumnAfter, deleteRow, deleteColumn, deleteTable, TableMap, CellSelection } from 'prosemirror-tables';
import { parseDocument, richChange, plainTextChange, schema, prosePosition, sourcePosition, atomRangeAt, documentHeadings, fragmentTarget, inspectCalloutNode, inspectTaskItemNode, parseImageLayout, formatImageLayout, inspectInlineSemanticSpans, extractTableMatrix, serializeTableMatrixAsTsv, serializeTableMatrixAsCsv, serializeTableNodeAsMarkdown } from './markdown.js';
import { highlightStyle } from './source-editor.js';
import { renderOnVisible } from './renderers.js';
import { codeLanguages, codeSpans, codeStyle, normalizeLanguage, onCodeHighlightingReady } from './code-highlighting.js';
import { TableViewport } from './table-viewport.js';
import { renderTableOfContents, headingIntent, resolveHeadingIntent } from './document-toc.js';
import { sectionReferencePlugin } from './section-references.js';
import { isImagePlaceholder, readableImagePath } from './image-references.js';
import { createElement, Code2, Copy, Image as ImageIcon } from 'lucide';

const CALLOUT_ICON_PATHS = {
  note: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  tip: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  important: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v4"/><path d="M12 15h.01"/>',
  warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  caution: '<polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
};

function createCalloutHeaderElement(callout) {
  const header = document.createElement('span');
  header.className = `callout-header callout-header-${callout.type}`;
  header.setAttribute('contenteditable', 'false');
  const iconWrap = document.createElement('span');
  iconWrap.className = 'callout-icon';
  iconWrap.setAttribute('aria-hidden', 'true');
  iconWrap.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${CALLOUT_ICON_PATHS[callout.type] || CALLOUT_ICON_PATHS.note}</svg>`;
  const titleEl = document.createElement('span');
  titleEl.className = 'callout-title';
  titleEl.textContent = callout.title;
  const badgeEl = document.createElement('span');
  badgeEl.className = 'callout-badge';
  badgeEl.textContent = callout.badge;
  header.append(iconWrap, titleEl, badgeEl);
  return header;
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
      let dispose = renderOnVisible(dom, kind, node.attrs.code ?? node.attrs.tex, theme);
      const refreshTheme = () => {
        const next = options.diagramTheme?.() || 'neutral';
        if (kind !== 'mermaid' || theme === next) return;
        theme = next; dispose(); dispose = renderOnVisible(dom, kind, current.attrs.code, theme);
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
      let controlsObserver; let disposeActivation;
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
      } else {
        const mathCopyButton = document.createElement('button');
        mathCopyButton.type = 'button'; mathCopyButton.className = 'math-copy-button icon-button';
        mathCopyButton.title = '复制高清公式图片'; mathCopyButton.setAttribute('aria-label', '复制高清公式图片');
        mathCopyButton.append(createElement(Copy, { width: 14, height: 14, 'stroke-width': 1.7 }));
        mathCopyButton.addEventListener('click', event => { event.stopPropagation(); options.copyGraphic?.('math_block', current.attrs.tex, dom); });
        const attachMathControls = () => { if (mathCopyButton.parentNode !== dom) dom.append(mathCopyButton); };
        controlsObserver = new MutationObserver(attachMathControls);
        controlsObserver.observe(dom, { childList: true });
        attachMathControls();
        dom.addEventListener('dblclick', edit);
      }
      dom.addEventListener('keydown', event => { if (event.target === dom && (event.key === 'Enter' || (kind === 'mermaid' && event.key === ' '))) { event.preventDefault(); open(); } });
      return {
        dom, stopEvent: () => true,
        update(next) {
          if (next.type !== current.type) return false;
          if (!next.eq(current)) { dispose(); dispose = renderOnVisible(dom, kind, next.attrs.code ?? next.attrs.tex, theme); }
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
      }),
      keymap(baseKeymap), columnResizing({ View: null }), tableEditing(),
      sectionReferencePlugin({ navigate: position => {
        const range = this.parsed.ranges.find(item => item.position === position);
        if (range) this.options.navigate(range.from);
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
          let current = node;
          const dom = document.createElement('div'); dom.className = 'code-block-shell';
          const toolbar = document.createElement('div'); toolbar.className = 'code-block-toolbar'; toolbar.contentEditable = 'false';
          const langGroup = document.createElement('div'); langGroup.className = 'code-block-lang-group';
          const langBadge = document.createElement('span'); langBadge.className = 'code-block-lang-badge'; langBadge.dataset.codeLangBadge = '';
          const select = document.createElement('select'); select.setAttribute('aria-label', '代码语言');
          for (const [value, label] of codeLanguages) select.add(new Option(label, value));
          langGroup.append(langBadge, select);
          const actionsGroup = document.createElement('div'); actionsGroup.className = 'code-block-actions';
          const wrapBtn = document.createElement('button'); wrapBtn.type = 'button'; wrapBtn.className = 'code-block-action-btn'; wrapBtn.dataset.codeAction = 'wrap'; wrapBtn.setAttribute('aria-pressed', 'false'); wrapBtn.title = '切换代码自动折行'; wrapBtn.textContent = '自动折行';
          const copyBtn = document.createElement('button'); copyBtn.type = 'button'; copyBtn.className = 'code-block-action-btn'; copyBtn.dataset.codeAction = 'copy'; copyBtn.title = '一键复制代码'; copyBtn.textContent = '复制代码';
          actionsGroup.append(wrapBtn, copyBtn);
          const pre = document.createElement('pre'); const contentDOM = document.createElement('code'); pre.append(contentDOM);
          toolbar.append(langGroup, actionsGroup); dom.append(toolbar, pre);
          const updateLanguage = nextNode => {
            const language = normalizeLanguage(nextNode.attrs.params);
            if (![...select.options].some(option => option.value === language)) select.add(new Option(language, language));
            select.value = language;
            langBadge.textContent = (language === 'plaintext' ? 'TEXT' : language).toUpperCase();
          };
          updateLanguage(current);
          select.addEventListener('change', () => {
            const position = getPos();
            if (position != null) view.dispatch(view.state.tr.setNodeMarkup(position, null, { params: select.value === 'plaintext' ? '' : select.value }));
          });
          wrapBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const wrapped = dom.classList.toggle('code-block-wrapped');
            wrapBtn.classList.toggle('active', wrapped);
            wrapBtn.setAttribute('aria-pressed', String(wrapped));
          });
          let copyTimer = null;
          copyBtn.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            const codeText = current.textContent || '';
            try { navigator.clipboard?.writeText?.(codeText).catch(() => {}); } catch {}
            options.codeCopy?.(codeText);
            copyBtn.dataset.copied = 'true';
            copyBtn.textContent = '已复制 ✓';
            clearTimeout(copyTimer);
            copyTimer = setTimeout(() => {
              delete copyBtn.dataset.copied;
              copyBtn.textContent = '复制代码';
            }, 1600);
          });
          return {
            dom,
            contentDOM,
            stopEvent: event => toolbar.contains(event.target),
            ignoreMutation: mutation => !contentDOM.contains(mutation.target),
            update(next) { if (next.type !== current.type) return false; current = next; updateLanguage(next); return true; },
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
          const disposeActivation = bindFigureActivation(dom,
            () => options.image(current.attrs.src, current.attrs.alt),
            () => options.imageSource ? options.imageSource(current.attrs.src, current.attrs.alt) : options.image(current.attrs.src, current.attrs.alt));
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
              disposeActivation();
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
      if (event.target.closest('.task-list-checkbox, [data-footnote-ref], [data-footnote-backref]')) {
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
      const taskCheckbox = event.target.closest('.task-list-checkbox');
      if (!taskCheckbox) return;
      event.preventDefault();
      event.stopPropagation();
      this.flush();
      this.toggleTaskCheckbox(Number(taskCheckbox.dataset.taskCharPos));
    }, true);
    element.addEventListener('scroll', () => {
      options.scroll('rich');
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
    const range = heading && this.parsed.ranges.find(item => item.position === heading.position);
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

  destroy() {
    window.removeEventListener('pointermove', this.onWindowPointerMove, true);
    window.removeEventListener('pointerup', this.onWindowPointerEnd, true);
    window.removeEventListener('pointercancel', this.onWindowPointerEnd, true);
    window.removeEventListener('dragstart', this.onWindowPointerEnd, true);
    window.removeEventListener('blur', this.onWindowPointerEnd);
    this.tables.destroy(); this.disposeHighlighting(); clearTimeout(this.timer); this.view.destroy();
  }
  decorations(state) {
    if (!this.parsed || state.doc.content.size !== this.parsed.doc.content.size) return DecorationSet.empty;
    const marks = this.options.marks();
    const cached = this.decorationCache;
    const newlySelectedUnloaded = cached?.unloadedTables?.some(table => [state.selection.anchor, state.selection.head].some(value => value > table.from && value < table.to));
    if (!cached || cached.doc !== state.doc || cached.parsed !== this.parsed || cached.marks !== marks || newlySelectedUnloaded) {
      this.decorationCache = { doc: state.doc, parsed: this.parsed, marks, ...this.documentDecorations(state, marks) };
    }
    const unloaded = this.decorationCache.unloadedTables;
    const matches = [];
    const active = this.parsed.ranges.find(range => state.selection.from >= range.position && state.selection.from <= range.end);
    if (active) matches.push(Decoration.node(active.position, active.end, { 'data-active': 'true' }));
    for (const match of this.options.matches()) {
      const from = prosePosition(this.parsed, match.from);
      const to = prosePosition(this.parsed, match.to);
      const className = match.current ? 'search-match search-match-current' : 'search-match';
      if (from < to && !unloaded.some(table => from < table.to && to > table.from)) {
        matches.push(Decoration.inline(from, to, { class: className }));
      } else {
        const atom = atomRangeAt(this.parsed, match.from, match.to);
        if (atom && !unloaded.some(table => atom.from < table.to && atom.to > table.from)) {
          matches.push(Decoration.node(atom.from, atom.to, { class: className }));
        }
      }
    }
    if (Number.isInteger(this.speakingPosition)) {
      const speakingNode = state.doc.nodeAt(this.speakingPosition);
      if (speakingNode) matches.push(Decoration.node(this.speakingPosition, this.speakingPosition + speakingNode.nodeSize, { 'data-speaking': 'true' }));
    }
    return matches.length ? this.decorationCache.decorations.add(state.doc, matches) : this.decorationCache.decorations;
  }

  documentDecorations(state, marks) {
    const output = [];
    const unloadedTables = [];
    for (const heading of documentHeadings(state.doc)) {
      const node = state.doc.nodeAt(heading.position);
      output.push(Decoration.node(heading.position, heading.position + node.nodeSize, { id: heading.id }));
    }
    state.doc.descendants((node, position) => {
      if (node.type.name === 'table') {
        const end = position + node.nodeSize;
        const selected = [state.selection.anchor, state.selection.head].some(value => value > position && value < end);
        if (selected) this.tables.visible.add(node);
        const loaded = state.doc.content.size < 200000 || this.tables.visible.has(node) || selected;
        if (!loaded) unloadedTables.push({ from: position, to: end });
        output.push(Decoration.node(position, end, { 'data-table-active': String(loaded) }));
        return false;
      }
      if (node.type.name === 'blockquote') {
        const callout = inspectCalloutNode(node, position);
        if (callout) {
          output.push(Decoration.node(position, position + node.nodeSize, {
            class: `callout-block callout-${callout.type}`,
            'data-callout': callout.type,
          }));
          output.push(Decoration.widget(callout.headerPos, () => createCalloutHeaderElement(callout), {
            side: -1,
            ignoreSelection: true,
            key: `callout-${callout.type}-${callout.title}`,
          }));
          if (callout.markerFrom < callout.markerTo) {
            output.push(Decoration.inline(callout.markerFrom, callout.markerTo, {
              class: 'callout-syntax-marker',
            }));
          }
        }
        return true;
      }
      if (node.type.name === 'list_item') {
        const task = inspectTaskItemNode(node, position);
        if (task) {
          output.push(Decoration.node(position, position + node.nodeSize, {
            class: 'task-list-item' + (task.checked ? ' task-list-item-checked' : ''),
            'data-task-checked': String(task.checked),
          }));
          output.push(Decoration.widget(task.bracketFrom, () => {
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'task-list-checkbox';
            checkbox.checked = task.checked;
            checkbox.dataset.taskCharPos = String(task.charPos);
            checkbox.setAttribute('aria-label', task.checked ? '已完成任务，点击标为未完成' : '未完成任务，点击标为已完成');
            return checkbox;
          }, {
            side: -1,
            ignoreSelection: true,
            key: `task-${task.charPos}-${task.checked}`,
          }));
          if (task.bracketFrom < task.markerTo) {
            output.push(Decoration.inline(task.bracketFrom, task.markerTo, {
              class: 'task-list-syntax-marker',
            }));
          }
        }
        return true;
      }
      if (node.type.name !== 'code_block') return;
      const language = normalizeLanguage(node.attrs.params);
      output.push(Decoration.node(position, position + node.nodeSize, { style: codeStyle(language, this.options.codeColors?.() || {}), 'data-code-language': language }));
      for (const span of codeSpans(node.textContent, language)) output.push(Decoration.inline(position + 1 + span.from, position + 1 + span.to, { class: span.className }));
      return false;
    });
    const inlineSpans = inspectInlineSemanticSpans(state.doc);
    this.footnotes = inlineSpans.definitions;
    for (const def of inlineSpans.definitions.values()) {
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
        badge.title = '返回正文引用处';
        badge.setAttribute('aria-label', `脚注 ${def.id} 返回正文引用`);
        badge.textContent = `[${def.id}] ↩`;
        return badge;
      }, { side: -1, key: `fn-def-${def.id}` }));
    }
    for (const ref of inlineSpans.references) {
      if (ref.from < ref.to) {
        output.push(Decoration.inline(ref.from, ref.to, {
          class: 'inline-syntax-marker',
        }));
      }
      output.push(Decoration.widget(ref.to, () => {
        const sup = document.createElement('sup');
        sup.className = 'footnote-ref-badge';
        sup.dataset.footnoteRef = ref.id;
        sup.tabIndex = 0;
        sup.setAttribute('role', 'button');
        sup.setAttribute('aria-label', `脚注引用 ${ref.id}`);
        sup.textContent = `[${ref.id}]`;
        return sup;
      }, { side: 1, key: `fn-ref-${ref.id}-${ref.from}` }));
    }
    for (const m of inlineSpans.marks) {
      if (m.openFrom < m.openTo) {
        output.push(Decoration.inline(m.openFrom, m.openTo, { class: 'inline-syntax-marker' }));
      }
      if (m.closeFrom < m.closeTo) {
        output.push(Decoration.inline(m.closeFrom, m.closeTo, { class: 'inline-syntax-marker' }));
      }
      if (m.contentFrom < m.contentTo) {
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
      const from = prosePosition(this.parsed, mark.from);
      const to = prosePosition(this.parsed, mark.to);
      if (from < to) output.push(Decoration.inline(from, to, { class: 'reading-highlight', style: highlightStyle(mark) }));
    }
    return { decorations: DecorationSet.create(state.doc, output), unloadedTables };
  }

  dispatch(transaction) {
    const next = this.view.state.applyTransaction(transaction).state;
    let contentChanged = false;
    if (transaction.docChanged) {
      if (this.parsed.source !== this.options.sourceText()) { this.load(this.options.sourceText()); return; }
      const change = plainTextChange(this.parsed, transaction) || richChange(this.parsed.source, this.parsed.doc, next.doc, this.parsed.ranges);
      if (change && (change.from !== change.to || change.insert.length > 0)) {
        contentChanged = true;
        this.options.change(change);
        this.parsed = parseDocument(this.options.sourceText());
        this.options.parsed?.(this.parsed.doc);
      }
    }
    this.view.updateState(next);
    if (contentChanged) {
      this.refreshContents();
      if (this.options.marks?.()?.length) this.refresh();
    }
    if (this.view.hasFocus()) {
      const from = sourcePosition(this.parsed, next.selection.from);
      const to = this.hasTextSelection ? sourcePosition(this.parsed, next.selection.to, -1) : from;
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
    this.timer = setTimeout(() => this.flush(), 100);
  }
  flush() {
    clearTimeout(this.timer);
    if (this.pending !== undefined) {
      const source = this.pending;
      this.pending = undefined;
      this.load(source);
    }
  }
  load(source, cached = null) {
    const oldPosition = this.view ? sourcePosition(this.parsed, this.view.state.selection.from) : 0;
    this.parsed = cached?.source === source ? cached : parseDocument(source);
    if (this.view) {
      const position = prosePosition(this.parsed, Math.min(oldPosition, source.length));
      const selection = TextSelection.near(this.parsed.doc.resolve(Math.min(position, this.parsed.doc.content.size)));
      this.view.updateState(EditorState.create({ doc: this.parsed.doc, selection, plugins: this.plugins }));
      this.tables.loadNearby();
    }
    this.refreshContents();
    this.options.parsed?.(this.parsed.doc);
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
  refresh() {
    this.decorationCache = null;
    this.view.updateState(this.view.state);
    if (this.speakingPosition !== null) {
      const dom = this.view.nodeDOM(this.speakingPosition);
      if (dom?.setAttribute) { dom.setAttribute('data-speaking', 'true'); this.speakingElement = dom; }
    }
    for (const refresh of this.visualViews) refresh();
  }
  focus() { this.view.focus(); }
  reveal(from, to = from, select = true, scroll = true) {
    this.flush();
    this.tables.ensure(prosePosition(this.parsed, from));
    if (select) {
      const begin = TextSelection.near(this.view.state.doc.resolve(prosePosition(this.parsed, from))).from;
      const end = TextSelection.near(this.view.state.doc.resolve(prosePosition(this.parsed, to))).from;
      const transaction = this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, begin, end)).setMeta('inklet-navigation', true);
      this.view.dispatch(scroll ? transaction.scrollIntoView() : transaction);
    } else {
      const range = this.parsed.ranges.findLast(item => from >= item.from && from <= item.to) || this.parsed.ranges.find(item => item.to >= from);
      const element = range && this.view.nodeDOM(range.position);
      if (element?.getBoundingClientRect) this.container.scrollTop += element.getBoundingClientRect().top - this.container.getBoundingClientRect().top;
    }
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
        if (selection instanceof CellSelection) {
          selection.forEachCell((_cell, pos) => {
            try {
              const rect = map.findCell(pos - tableStart);
              for (let c = rect.left; c < rect.right; c++) columns.add(c);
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
              } catch {}
              break;
            }
          }
        }
        return { tableNode: node, tablePos, tableStart, map, columns: [...columns] };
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
    const colIdx = ctx.columns[0];
    if (colIdx < 0 || colIdx >= ctx.map.width) return null;
    const values = [];
    for (let r = 1; r < ctx.map.height; r++) {
      const relPos = ctx.map.map[r * ctx.map.width + colIdx];
      const cell = ctx.tableNode.nodeAt(relPos);
      const raw = (cell?.textContent || '').trim();
      if (!raw) continue;
      const cleaned = raw.replace(/[,，￥$€%\s]/g, '');
      if (/^[+-]?\d+(\.\d+)?$/.test(cleaned)) {
        const num = Number(cleaned);
        if (Number.isFinite(num)) values.push(num);
      }
    }
    if (values.length < 2) return null;
    const sum = values.reduce((a, b) => a + b, 0);
    const avg = sum / values.length;
    const fmt = n => (Math.abs(n - Math.round(n)) < 1e-6 ? Math.round(n).toLocaleString() : Number(n.toFixed(2)).toLocaleString());
    return { count: values.length, sum, avg, sumText: fmt(sum), avgText: fmt(avg) };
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

  exportActiveTable(kind = 'tsv') {
    const ctx = this.findActiveTableContext();
    if (!ctx) return '';
    if (kind === 'markdown') return serializeTableNodeAsMarkdown(ctx.tableNode);
    const matrix = extractTableMatrix(ctx.tableNode);
    return kind === 'csv' ? serializeTableMatrixAsCsv(matrix) : serializeTableMatrixAsTsv(matrix);
  }

  format(action) {
    if (action === 'table-sort-asc' || action === 'table-sort-desc') {
      const dir = action === 'table-sort-desc' ? 'desc' : 'asc';
      this.view.focus();
      const done = this.sortActiveTableColumn(dir)(this.view.state, this.view.dispatch);
      if (done) {
        const { selection } = this.view.state;
        const from = sourcePosition(this.parsed, selection.from);
        const to = this.hasTextSelection ? sourcePosition(this.parsed, selection.to, -1) : from;
        this.options.selection(from, to);
      }
      return done;
    }
    if (action === 'table-align-left' || action === 'table-align-center' || action === 'table-align-right') {
      const align = action.replace('table-align-', '');
      this.view.focus();
      const done = this.setColumnAlignment(align)(this.view.state, this.view.dispatch);
      if (done) {
        const { selection } = this.view.state;
        const from = sourcePosition(this.parsed, selection.from);
        const to = this.hasTextSelection ? sourcePosition(this.parsed, selection.to, -1) : from;
        this.options.selection(from, to);
      }
      return done;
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
      const { selection } = this.view.state;
      const from = sourcePosition(this.parsed, selection.from);
      const to = this.hasTextSelection ? sourcePosition(this.parsed, selection.to, -1) : from;
      this.options.selection(from, to);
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
    return found ? sourcePosition(this.parsed, found.pos) : 0;
  }
}