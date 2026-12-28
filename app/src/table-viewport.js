import { TableView, TableMap, columnResizingPluginKey } from 'prosemirror-tables';
import { tableColumnWidths, tableLayoutStats } from './table-layout.js';

const viewSortCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function fastTableColumnCount(node) {
  if (!node) return 0;
  if (node.attrs?.format === 'html') {
    try { return TableMap.get(node).width; } catch { return 0; }
  }
  const firstRow = node.firstChild;
  if (!firstRow) return 0;
  let cols = 0;
  for (let i = 0; i < firstRow.childCount; i++) {
    cols += firstRow.child(i).attrs?.colspan || 1;
  }
  return cols;
}

export class TableViewport {
  constructor(editor) {
    this.editor = editor;
    this.visible = new WeakSet();
    this.heights = new WeakMap();
    this.scrolls = new WeakMap();
    this.frozenCols = new WeakSet();
    this.customColWidths = new WeakMap();
    this.viewSorts = new WeakMap();
    this.duplicateCheckCols = new WeakMap();
    this.entries = new Map();
    this.frame = null;
    this.proximityFrame = null;
    this.resizeFrame = null;
    this.resizeTimer = null;
    this.resizeItems = new Set();
    this.mountFrame = null;
    this.mountItems = new Set();
    this.stats = {
      mountBatches: 0,
      mountedTables: 0,
      viewSortReuseHits: 0,
      viewSortBuilds: 0,
      layoutStats: tableLayoutStats,
    };
    if (typeof window !== 'undefined') {
      window.__inkletTableViewportStats = this.stats;
    }
    const flushResizeItems = () => {
      this.resizeFrame = null;
      this.resizeTimer = null;
      const items = [...this.resizeItems].filter(it => it?.dom?.isConnected && it.tableView);
      this.resizeItems.clear();
      if (!items.length) return;
      const changing = new Set(items);
      this.preserveScroll(() => {
        this.fitColumnsBatch(items, false);
      }, changing);
      this.syncStickyHeaders();
    };
    this.resizeObserver = new ResizeObserver(entries => {
      let hasLargeTable = false;
      for (const entry of entries) {
        const item = this.entries.get(entry.target);
        if (item?.tableView) {
          this.resizeItems.add(item);
          if ((item.node?.childCount || 0) >= 350) hasLargeTable = true;
        }
      }
      if (!this.resizeItems.size) return;
      if (hasLargeTable) {
        if (this.resizeFrame !== null) { cancelAnimationFrame(this.resizeFrame); this.resizeFrame = null; }
        clearTimeout(this.resizeTimer);
        this.resizeTimer = setTimeout(() => {
          this.resizeTimer = null;
          this.resizeFrame = requestAnimationFrame(flushResizeItems);
        }, 72);
      } else if (this.resizeFrame === null && this.resizeTimer === null) {
        this.resizeFrame = requestAnimationFrame(flushResizeItems);
      }
    });
    this.observer = new IntersectionObserver(entries => {
      let changed = false;
      for (const entry of entries) {
        const item = this.entries.get(entry.target);
        if (!item) continue;
        const root = entry.rootBounds || editor.container.getBoundingClientRect();
        const nearby = entry.isIntersecting || (entry.boundingClientRect.bottom >= root.top - 1200 && entry.boundingClientRect.top <= root.bottom + 1200);
        if (nearby && !item.active) { this.visible.add(item.node); changed = true; }
      }
      if (changed) this.scheduleRefresh();
    }, { root: editor.container, rootMargin: '1200px 120px' });
    this.onContainerScroll = () => {
      if (this.proximityFrame !== null) return;
      this.proximityFrame = requestAnimationFrame(() => {
        this.proximityFrame = null;
        this.loadNearby();
        this.syncStickyHeaders();
      });
    };
    editor.container.addEventListener('scroll', this.onContainerScroll, { passive: true });
  }

  syncStickyHeaders() {
    const pane = this.editor.container;
    if (!pane) return;
    const paneRect = pane.getBoundingClientRect();
    if (!paneRect.height) return;
    const pendingWrites = [];
    for (const item of this.entries.values()) {
      if (!item.active || !item.tableView?.table || !item.dom?.isConnected) continue;
      if (item.dom.dataset.tableOverflow !== 'true') {
        if (item.stickyOffset) pendingWrites.push({ item, offset: 0 });
        continue;
      }
      const rect = item.dom.getBoundingClientRect();
      const headRow = item.tableView.table.querySelector('thead.table-view-sort-head tr, tr:first-child');
      const headHeight = headRow?.offsetHeight || 38;
      const clearance = Math.max(0, Number(item.dom.dataset.stickyClearance) || 0);
      const effectivePaneTop = paneRect.top + clearance;
      if (rect.top < effectivePaneTop && rect.bottom > effectivePaneTop + headHeight + 24) {
        const offset = Math.min(Math.max(0, Math.round(effectivePaneTop - rect.top)), Math.max(0, Math.round(rect.height - headHeight - 8)));
        if (item.stickyOffset !== offset) pendingWrites.push({ item, offset });
      } else if (item.stickyOffset) {
        pendingWrites.push({ item, offset: 0 });
      }
    }
    for (const { item, offset } of pendingWrites) {
      item.stickyOffset = offset;
      if (offset > 0) {
        item.dom.style.setProperty('--table-sticky-y', `${offset}px`);
        item.dom.classList.add('table-header-stuck');
      } else {
        item.dom.style.removeProperty('--table-sticky-y');
        item.dom.classList.remove('table-header-stuck');
      }
    }
  }

  markChangedTables() {
    let changed = false;
    for (const item of this.entries.values()) {
      if (this.active(item) !== item.active) {
        const desc = item.dom?.pmViewDesc;
        if (desc) {
          desc.dirty = 3;
          desc.markParentsDirty?.();
        }
        changed = true;
      }
    }
    return changed;
  }

  preserveScroll(work, changingItems = null) {
    const pane = this.editor.container;
    const prose = this.editor.view?.dom;
    if (!pane || !prose) { work(); return; }
    const paneRect = pane.getBoundingClientRect();
    const paneTop = paneRect.top;
    const paneBottom = paneRect.bottom;
    let anchor = null;
    let anchorTop = 0;
    for (const child of prose.children) {
      const item = this.entries.get(child);
      if (item && (this.active(item) !== item.active || changingItems?.has(item))) continue;
      const rect = child.getBoundingClientRect();
      if (rect.top >= paneTop - 4 && rect.top <= paneBottom) {
        anchor = child;
        anchorTop = rect.top;
        break;
      }
      if (rect.top < paneTop - 4 && rect.bottom > paneTop + 24) {
        const inner = child.querySelectorAll?.('tr, li, p, pre');
        if (inner?.length) {
          for (const sub of inner) {
            const subRect = sub.getBoundingClientRect();
            if (subRect.top >= paneTop - 4 && subRect.top <= paneBottom) {
              anchor = sub;
              anchorTop = subRect.top;
              break;
            }
          }
          if (anchor) break;
        }
      }
    }
    work();
    if (anchor?.isConnected) {
      const drift = anchor.getBoundingClientRect().top - anchorTop;
      if (Math.abs(drift) >= 1) pane.scrollTop += drift;
    }
  }

  flushRefresh() {
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
    if (this.editor.view?.isDestroyed) return;
    this.markChangedTables();
    this.preserveScroll(() => {
      if (typeof this.editor.refreshTables === 'function') this.editor.refreshTables();
      else this.editor.refresh();
      const toFit = [];
      for (const item of this.entries.values()) {
        if (item.active && item.tableView && item.dom.isConnected && item.fittedNode !== item.node) {
          toFit.push(item);
        }
      }
      if (toFit.length) this.fitColumnsBatch(toFit, true);
    });
    this.syncStickyHeaders();
  }

  scheduleRefresh() {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.flushRefresh();
    });
  }

  loadNearby() {
    const bounds = this.editor.container.getBoundingClientRect();
    if (!bounds.height && !bounds.width) return;
    let changed = false;
    for (const item of this.entries.values()) {
      if (!item.dom.isConnected) continue;
      const box = item.dom.getBoundingClientRect();
      if (item.active && box.height > 0) this.heights.set(item.node, box.height);
      const nearby = box.bottom >= bounds.top - 1200 && box.top <= bounds.bottom + 1200;
      if (!item.active && nearby) { this.visible.add(item.node); changed = true; }
      else if (item.active && this.editor.parsed.doc.content.size >= 200000 && !this.selected(item) && !this.pinned(item) && (box.bottom < bounds.top - 3000 || box.top > bounds.bottom + 3000)) {
        if (box.height > 0) this.heights.set(item.node, box.height);
        this.scrolls.set(item.node, item.dom.scrollLeft);
        if (this.visible.has(item.node)) { this.visible.delete(item.node); changed = true; }
      }
    }
    if (changed) this.scheduleRefresh();
  }

  pinned(item) {
    if (!this.pinnedRange || performance.now() >= this.pinnedRange.until) return false;
    const start = item.getPos();
    if (start == null) return false;
    const end = start + item.node.nodeSize;
    return end >= this.pinnedRange.from && start <= this.pinnedRange.to;
  }

  selected(item, view = this.editor.view) {
    const position = item.getPos();
    const selection = view?.state.selection;
    if (position == null || !selection) return false;
    return [selection.anchor, selection.head].some(value => value > position && value < position + item.node.nodeSize);
  }

  active(item, view = this.editor.view) {
    if (this.editor.parsed.doc.content.size < 200000 || this.visible.has(item.node)) return true;
    if (this.selected(item, view)) {
      this.visible.add(item.node);
      return true;
    }
    return false;
  }

  extractColWidthsFromNode(node) {
    const firstRow = node?.firstChild;
    if (!firstRow) return null;
    let anyAttr = false;
    for (let i = 0; i < firstRow.childCount; i++) {
      if (Array.isArray(firstRow.child(i).attrs?.colwidth)) {
        anyAttr = true;
        break;
      }
    }
    if (!anyAttr) return null;
    const totalCols = fastTableColumnCount(node);
    if (!totalCols) return null;
    const overrides = new Array(totalCols).fill(null);
    let hasAny = false;
    let colOffset = 0;
    for (let i = 0; i < firstRow.childCount; i++) {
      const cell = firstRow.child(i);
      const colspan = cell.attrs.colspan || 1;
      const cw = Array.isArray(cell.attrs.colwidth) ? cell.attrs.colwidth : null;
      for (let k = 0; k < colspan; k++) {
        const val = cw && Number.isFinite(cw[k]) && cw[k] > 0 ? Math.round(cw[k]) : null;
        if (val && colOffset + k < totalCols) {
          overrides[colOffset + k] = val;
          hasAny = true;
        }
      }
      colOffset += colspan;
    }
    return hasAny ? overrides : null;
  }

  hasColumnDomSynced(item, widths, total) {
    const colgroup = item.tableView?.colgroup;
    const table = item.tableView?.table;
    if (!colgroup || !table) return false;
    const cols = colgroup.children;
    if (cols.length !== widths.length) return false;
    const totalPx = total + 'px';
    if (table.style.width !== totalPx || table.style.minWidth !== totalPx) return false;
    for (let i = 0; i < widths.length; i++) {
      if (cols[i].style.width !== widths[i] + 'px') return false;
    }
    return true;
  }

  preseedTopTables(doc) {
    this.visible = new WeakSet();
    if (!doc || doc.content.size < 200000) return;
    let pos = 0;
    let seeded = 0;
    for (let i = 0; i < doc.childCount && pos < 16000 && seeded < 3; i++) {
      const child = doc.child(i);
      if (child.type.name === 'table') {
        this.visible.add(child);
        seeded++;
      }
      pos += child.nodeSize;
    }
  }

  fitColumnsBatch(items, force = false, options = null) {
    if (!items?.length || columnResizingPluginKey.getState(this.editor.view?.state)?.dragging) return;
    const fallbackWidth = this.editor.view?.dom?.clientWidth || 0;
    const defaultFontSize = this.editor.view?.dom ? (parseFloat(getComputedStyle(this.editor.view.dom).fontSize) || 14) : 14;
    const tasks = [];
    for (const item of items) {
      this.mountItems.delete(item);
      if (!item?.tableView || !item.dom?.isConnected) continue;
      const parentEl = item.dom.parentElement;
      const width = (parentEl === this.editor.view?.dom && fallbackWidth > 0)
        ? fallbackWidth
        : (item.dom.clientWidth || fallbackWidth);
      if (!width) continue;
      const fontSize = item.fittedFont || parseFloat(getComputedStyle(item.tableView.table).fontSize) || defaultFontSize;
      if (
        !force
        && item.fittedNode === item.node
        && item.fittedWidth === width
        && item.fittedFont === fontSize
        && Array.isArray(item.lastColWidths)
        && Number.isFinite(item.lastTotalWidth)
        && this.hasColumnDomSynced(item, item.lastColWidths, item.lastTotalWidth)
      ) {
        continue;
      }
      const scrollLeft = options?.getSavedScroll ? options.getSavedScroll(item) : (this.scrolls.get(item.node) || 0);
      tasks.push({ item, width, fontSize, scrollLeft });
    }
    if (!tasks.length) return;

    for (const task of tasks) {
      const { item, width, fontSize } = task;
      const autoWidths = tableColumnWidths(item.node, width, fontSize);
      const nodeCustom = this.extractColWidthsFromNode(item.node);
      if (nodeCustom) this.customColWidths.set(item.node, nodeCustom);
      const custom = this.customColWidths.get(item.node) || null;
      const widths = autoWidths.map((w, idx) => (custom && Number.isFinite(custom[idx]) && custom[idx] >= 48) ? custom[idx] : w);
      const widthSig = widths.join(',');
      const total = widths.reduce((sum, value) => sum + value, 0);
      if (item.lastColWidthSig !== widthSig || !this.hasColumnDomSynced(item, widths, total)) {
        const cols = item.tableView.colgroup.children;
        for (let index = 0; index < cols.length; index++) cols[index].style.width = widths[index] + 'px';
        item.tableView.table.style.width = total + 'px';
        item.tableView.table.style.minWidth = total + 'px';
        item.lastTotalWidth = total;
        item.lastColWidthSig = widthSig;
        item.lastColWidths = widths;
      }
      item.dom.dataset.tableOverflow = String(total > width + 2);
      item.dom.dataset.hasCustomWidths = String(Boolean(custom && custom.some(v => Number.isFinite(v) && v > 0)));
      item.fittedNode = item.node;
      item.fittedWidth = width;
      item.fittedFont = fontSize;
      options?.afterWrite?.(item);
    }

    for (const { item, scrollLeft } of tasks) {
      if (!item.dom.isConnected) continue;
      if (scrollLeft > 0) {
        item.dom.scrollLeft = Math.min(scrollLeft, Math.max(0, item.dom.scrollWidth - item.dom.clientWidth));
      }
    }
  }

  fitColumns(item, force = false, skipSticky = false) {
    this.fitColumnsBatch([item], force);
    if (!skipSticky) this.syncStickyHeaders();
  }

  applyDuplicateColumnOverlay(item) {
    const tableEl = item.tableView?.table;
    if (!tableEl) return 0;
    for (const marked of tableEl.querySelectorAll('[data-dup-cell], [data-dup-col-head]')) {
      marked.removeAttribute('data-dup-cell');
      marked.removeAttribute('data-dup-col-head');
    }
    delete item.dom.dataset.dupCheckedCol;

    const targetCol = this.duplicateCheckCols.get(item.node);
    if (!Number.isInteger(targetCol) || targetCol < 0) return 0;

    const markContainerRows = rows => {
      if (rows.length <= 1) return 0;
      const counts = new Map();
      const rowNormValues = new Array(rows.length).fill('');
      for (let r = 0; r < rows.length; r++) {
        const cell = rows[r].children[targetCol];
        if (!cell || (cell.colSpan || 1) !== 1 || (cell.rowSpan || 1) !== 1) continue;
        const raw = (cell.textContent || '').trim();
        if (!raw || /^(?:—|--|-)$/.test(raw)) continue;
        const norm = raw.replace(/\s+/g, ' ').toLowerCase();
        rowNormValues[r] = norm;
        counts.set(norm, (counts.get(norm) || 0) + 1);
      }
      let dupCellCount = 0;
      for (let r = 0; r < rows.length; r++) {
        const norm = rowNormValues[r];
        if (norm && (counts.get(norm) || 0) >= 2) {
          rows[r].children[targetCol]?.setAttribute('data-dup-cell', 'true');
          dupCellCount++;
        }
      }
      return dupCellCount;
    };

    const headCells = tableEl.querySelectorAll('thead.table-view-sort-head tr > *, :scope > tbody:not(.table-view-sort-clone) > tr:first-child > *');
    for (const tr of tableEl.querySelectorAll('thead.table-view-sort-head tr, :scope > tbody:not(.table-view-sort-clone) > tr:first-child')) {
      tr.children[targetCol]?.setAttribute('data-dup-col-head', 'true');
    }
    void headCells;

    const realRows = [...tableEl.querySelectorAll(':scope > tbody:not(.table-view-sort-clone) > tr')].slice(1);
    const dupCount = markContainerRows(realRows);
    const cloneRows = [...tableEl.querySelectorAll(':scope > tbody.table-view-sort-clone > tr')];
    if (cloneRows.length > 0) markContainerRows(cloneRows);

    item.dom.dataset.dupCheckedCol = `${targetCol}:${dupCount}`;
    return dupCount;
  }

  applyViewSortOverlay(item) {
    const tableEl = item.tableView?.table;
    if (!tableEl) return;
    const sortSpec = this.viewSorts.get(item.node);
    const hasSortSpec = Boolean(sortSpec && Number.isInteger(sortSpec.col) && ['asc', 'desc'].includes(sortSpec.dir));
    if (!hasSortSpec) {
      this.clearViewSortArtifacts(item);
      this.applyDuplicateColumnOverlay(item);
      return;
    }

    const existingClone = tableEl.querySelector(':scope > tbody.table-view-sort-clone');
    const realBodies = [...tableEl.querySelectorAll(':scope > tbody:not(.table-view-sort-clone)')];
    const allRows = realBodies.flatMap(tb => [...tb.children]);
    if (allRows.length <= 2) {
      this.clearViewSortArtifacts(item);
      this.applyDuplicateColumnOverlay(item);
      return;
    }
    const headerRow = allRows[0];
    const headerCells = [...headerRow.children];
    if (sortSpec.col < 0 || sortSpec.col >= headerCells.length) {
      this.clearViewSortArtifacts(item);
      this.applyDuplicateColumnOverlay(item);
      return;
    }

    const bodyRows = allRows.slice(1);
    for (const tr of bodyRows) {
      if (tr.children.length !== headerCells.length) {
        this.clearViewSortArtifacts(item);
        this.applyDuplicateColumnOverlay(item);
        return;
      }
      for (const cell of tr.children) {
        if ((cell.colSpan || 1) !== 1 || (cell.rowSpan || 1) !== 1) {
          this.clearViewSortArtifacts(item);
          this.applyDuplicateColumnOverlay(item);
          return;
        }
      }
    }

    if (existingClone && item.viewSortNode === item.node && item.viewSortCol === sortSpec.col) {
      if (item.viewSortDir === sortSpec.dir) {
        this.stats.viewSortReuseHits++;
        this.applyDuplicateColumnOverlay(item);
        return;
      }
      // Same node & column, flipped asc <-> desc: reverse existing cloned rows in-place without re-cloning DOM
      const cloneRows = [...existingClone.children];
      if (cloneRows.length === bodyRows.length) {
        let nonEmptyEnd = cloneRows.length;
        while (nonEmptyEnd > 0 && !(cloneRows[nonEmptyEnd - 1].children[sortSpec.col]?.textContent || '').trim()) {
          nonEmptyEnd--;
        }
        const frag = document.createDocumentFragment();
        for (let i = nonEmptyEnd - 1; i >= 0; i--) frag.append(cloneRows[i]);
        for (let i = nonEmptyEnd; i < cloneRows.length; i++) frag.append(cloneRows[i]);
        existingClone.append(frag);
        for (const th of tableEl.querySelectorAll('[data-view-sort]')) th.setAttribute('data-view-sort', sortSpec.dir);
        item.viewSortDir = sortSpec.dir;
        item.dom.dataset.viewSorted = `${sortSpec.col}:${sortSpec.dir}`;
        this.stats.viewSortReuseHits++;
        this.applyDuplicateColumnOverlay(item);
        return;
      }
    }

    existingClone?.remove();
    tableEl.querySelector(':scope > thead.table-view-sort-head')?.remove();
    for (const tb of realBodies) tb.hidden = false;
    for (const th of tableEl.querySelectorAll('tr:first-child th, tr:first-child td')) {
      th.removeAttribute('data-view-sort');
    }

    const mult = sortSpec.dir === 'desc' ? -1 : 1;
    const indexed = bodyRows.map((tr, idx) => {
      const rawText = (tr.children[sortSpec.col]?.textContent || '').trim();
      const cleanedNum = rawText.replace(/[,，￥$€%\s]/g, '');
      const isNum = cleanedNum.length > 0 && /^[+-]?\d+(\.\d+)?$/.test(cleanedNum);
      return { tr, rawText, num: isNum ? Number(cleanedNum) : NaN, index: idx };
    });
    indexed.sort((a, b) => {
      const aEmpty = !a.rawText;
      const bEmpty = !b.rawText;
      if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
      if (!Number.isNaN(a.num) && !Number.isNaN(b.num) && a.num !== b.num) return (a.num - b.num) * mult;
      const cmp = viewSortCollator.compare(a.rawText, b.rawText);
      return cmp !== 0 ? cmp * mult : a.index - b.index;
    });

    headerCells[sortSpec.col].setAttribute('data-view-sort', sortSpec.dir);
    const cloneBody = document.createElement('tbody');
    cloneBody.className = 'table-view-sort-clone';
    cloneBody.contentEditable = 'false';
    const frag = document.createDocumentFragment();
    for (const entry of indexed) {
      frag.append(entry.tr.cloneNode(true));
    }
    cloneBody.append(frag);

    if (headerRow.parentElement?.tagName === 'TBODY') {
      let thead = tableEl.querySelector(':scope > thead');
      if (!thead) {
        thead = document.createElement('thead');
        thead.className = 'table-view-sort-head';
        thead.contentEditable = 'false';
        thead.append(headerRow.cloneNode(true));
        thead.querySelectorAll('th, td')[sortSpec.col]?.setAttribute('data-view-sort', sortSpec.dir);
        tableEl.insertBefore(thead, realBodies[0]);
      }
      for (const tb of realBodies) tb.hidden = true;
    } else {
      for (const tb of realBodies) tb.hidden = true;
    }
    tableEl.append(cloneBody);
    item.viewSortNode = item.node;
    item.viewSortCol = sortSpec.col;
    item.viewSortDir = sortSpec.dir;
    item.dom.dataset.viewSorted = `${sortSpec.col}:${sortSpec.dir}`;
    this.stats.viewSortBuilds++;
    this.applyDuplicateColumnOverlay(item);
  }

  clearViewSortArtifacts(item) {
    const tableEl = item.tableView?.table;
    if (!tableEl) return;
    tableEl.querySelector('thead.table-view-sort-head')?.remove();
    tableEl.querySelector('tbody.table-view-sort-clone')?.remove();
    for (const tb of tableEl.querySelectorAll(':scope > tbody')) tb.hidden = false;
    for (const th of tableEl.querySelectorAll('tr:first-child th, tr:first-child td')) th.removeAttribute('data-view-sort');
    item.viewSortNode = null;
    item.viewSortCol = -1;
    item.viewSortDir = null;
    delete item.dom.dataset.viewSorted;
  }

  scheduleInitialMount(item) {
    this.mountItems.add(item);
    if (this.mountFrame !== null) return;
    this.mountFrame = requestAnimationFrame(() => {
      this.mountFrame = null;
      const batch = [...this.mountItems].filter(it => it?.dom?.isConnected && it.tableView);
      this.mountItems.clear();
      if (!batch.length) return;
      this.stats.mountBatches++;
      this.stats.mountedTables += batch.length;
      const changing = new Set(batch);
      this.preserveScroll(() => {
        this.fitColumnsBatch(batch, true, {
          getSavedScroll: it => this.scrolls.get(it.node) || 0,
          afterWrite: it => this.applyViewSortOverlay(it),
        });
      }, changing);
      this.syncStickyHeaders();
    });
  }

  getDomElement(node) {
    for (const [dom, item] of this.entries.entries()) {
      if (item.node === node) return dom;
    }
    return null;
  }

  create(node, view, getPos) {
    const item = { node, getPos };
    item.active = this.active(item, view);
    const tableView = item.active ? new TableView(node, node.attrs.format === 'html' ? 120 : 80) : null;
    item.tableView = tableView;
    const dom = tableView?.dom || document.createElement('div');
    item.dom = dom;
    dom.classList.add('inklet-table');
    if (this.frozenCols.has(node)) {
      dom.classList.add('table-freeze-first-col');
      dom.dataset.stickyFirstCol = 'true';
    } else {
      dom.dataset.stickyFirstCol = 'false';
    }
    dom.dataset.scrolledX = 'false';
    dom.dataset.tableFormat = node.attrs.format;
    dom.dataset.tableLoaded = String(item.active);
    if (!item.active) {
      dom.classList.add('table-placeholder');
      dom.contentEditable = 'false';
      dom.style.height = Math.max(100, this.heights.get(node) || node.childCount * 66) + 'px';
      const label = document.createElement('button');
      label.type = 'button'; label.className = 'table-load-button';
      label.textContent = `${node.childCount.toLocaleString()} 行 · ${fastTableColumnCount(node)} 列`;
      label.title = '显示表格';
      const activate = event => {
        event.preventDefault();
        event.stopPropagation();
        this.visible.add(item.node);
        this.flushRefresh();
      };
      label.addEventListener('click', activate);
      dom.addEventListener('click', activate);
      dom.addEventListener('dblclick', activate);
      dom.append(label);
    } else {
      const remember = () => {
        this.scrolls.set(item.node, dom.scrollLeft);
        dom.dataset.scrolledX = String(dom.scrollLeft > 2);
      };
      dom.addEventListener('pointerdown', remember, { passive: true });
      dom.addEventListener('scroll', remember, { passive: true });
      dom.addEventListener('dblclick', event => {
        if (event.target.closest?.('.column-resize-handle')) {
          event.preventDefault();
          event.stopPropagation();
          this.editor.resetActiveTableColumnWidths?.();
        }
      });
      this.scheduleInitialMount(item);
    }
    this.entries.set(dom, item);
    this.observer.observe(dom);
    if (tableView) this.resizeObserver.observe(dom);
    return {
      dom, contentDOM: tableView?.contentDOM,
      update: next => {
        if (next.type !== item.node.type) return false;
        const sameDocNode = next === item.node;
        if (!sameDocNode) {
          if (this.visible.has(item.node)) this.visible.add(next);
          if (this.heights.has(item.node)) this.heights.set(next, this.heights.get(item.node));
          if (this.scrolls.has(item.node)) this.scrolls.set(next, this.scrolls.get(item.node));
          if (this.frozenCols.has(item.node)) this.frozenCols.add(next);
          if (this.customColWidths.has(item.node) && !this.extractColWidthsFromNode(next)) {
            const hadColWidths = Boolean(this.extractColWidthsFromNode(item.node));
            if (!hadColWidths) {
              this.customColWidths.set(next, this.customColWidths.get(item.node));
            }
          }
          if (this.viewSorts.has(item.node)) this.viewSorts.set(next, this.viewSorts.get(item.node));
          if (this.duplicateCheckCols.has(item.node)) this.duplicateCheckCols.set(next, this.duplicateCheckCols.get(item.node));
        }
        const isFrozen = this.frozenCols.has(next);
        dom.classList.toggle('table-freeze-first-col', isFrozen);
        dom.dataset.stickyFirstCol = String(isFrozen);
        item.node = next;
        if (this.active(item) !== item.active) return false;
        if (!tableView) return true;
        if (sameDocNode) {
          if (
            item.fittedNode === next
            && Array.isArray(item.lastColWidths)
            && Number.isFinite(item.lastTotalWidth)
            && this.hasColumnDomSynced(item, item.lastColWidths, item.lastTotalWidth)
          ) {
            return true;
          }
          const updatedSame = tableView.update(next);
          if (updatedSame) {
            this.fitColumns(item, true);
            this.applyViewSortOverlay(item);
          }
          return updatedSame;
        }
        const left = dom.scrollLeft;
        this.clearViewSortArtifacts(item);
        const updated = tableView.update(next);
        if (updated) {
          this.fitColumns(item, true);
          this.applyViewSortOverlay(item);
          dom.scrollLeft = Math.min(left, Math.max(0, dom.scrollWidth - dom.clientWidth));
        }
        return updated;
      },
      ignoreMutation: mutation => {
        if (mutation.type === 'attributes' && mutation.target === dom && (mutation.attributeName === 'data-table-overflow' || mutation.attributeName === 'data-has-custom-widths' || mutation.attributeName === 'data-view-sorted' || mutation.attributeName === 'data-dup-checked-col' || mutation.attributeName === 'data-sticky-first-col' || mutation.attributeName === 'data-sticky-clearance' || mutation.attributeName === 'data-scrolled-x' || mutation.attributeName === 'class' || mutation.attributeName === 'style')) {
          return true;
        }
        if (mutation.type === 'selection' && (this.viewSorts.has(item.node) || this.duplicateCheckCols.has(item.node))) {
          return true;
        }
        if (mutation.target?.closest?.('.table-view-sort-clone, .table-view-sort-head')) {
          return true;
        }
        if (mutation.type === 'childList' && [...(mutation.addedNodes || []), ...(mutation.removedNodes || [])].some(n => n.classList?.contains('table-view-sort-clone') || n.classList?.contains('table-view-sort-head'))) {
          return true;
        }
        if (mutation.type === 'attributes' && (mutation.attributeName === 'hidden' || mutation.attributeName === 'data-view-sort' || mutation.attributeName === 'data-dup-cell' || mutation.attributeName === 'data-dup-col-head')) {
          return true;
        }
        return tableView ? tableView.ignoreMutation(mutation) : mutation.type !== 'selection';
      },
      stopEvent: event => !item.active && (event.type === 'click' || event.type === 'dblclick' || !!event.target.closest('button')),
      destroy: () => {
        if (item.active) {
          const height = dom.getBoundingClientRect().height;
          if (height > 0) this.heights.set(item.node, height);
          this.scrolls.set(item.node, dom.scrollLeft);
        }
        this.mountItems.delete(item);
        this.observer.unobserve(dom); this.resizeObserver.unobserve(dom); this.entries.delete(dom);
      },
    };
  }

  ensure(position) {
    this.pinnedRange = { from: position - 600, to: position + 300, until: performance.now() + 800 };
    let changed = false;
    for (const item of this.entries.values()) {
      const start = item.getPos();
      if (start == null || item.active) continue;
      const end = start + item.node.nodeSize;
      if (position >= start - 600 && position <= end + 300) {
        this.visible.add(item.node); changed = true;
      }
    }
    if (changed) this.flushRefresh();
  }

  destroy() {
    this.observer.disconnect(); this.resizeObserver.disconnect(); this.editor.container.removeEventListener('scroll', this.onContainerScroll);
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    if (this.proximityFrame !== null) cancelAnimationFrame(this.proximityFrame);
    if (this.resizeFrame !== null) cancelAnimationFrame(this.resizeFrame);
    if (this.mountFrame !== null) cancelAnimationFrame(this.mountFrame);
    clearTimeout(this.resizeTimer);
    this.resizeTimer = null;
    this.resizeItems.clear();
    this.mountItems.clear();
  }
}