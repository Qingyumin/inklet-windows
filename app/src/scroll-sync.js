const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));

export function findRunContainingSource(runs, position, rangeFrom = 0, rangeTo = Infinity) {
  if (!runs?.length) return null;
  let left = 0;
  let right = runs.length - 1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    const item = runs[mid];
    if (item.to < position) left = mid + 1;
    else if (item.from > position) right = mid - 1;
    else {
      if (item.from >= rangeFrom && item.to <= rangeTo) return item;
      if (item.from < rangeFrom) left = mid + 1;
      else right = mid - 1;
    }
  }
  return null;
}

export function findFirstRunFromSource(runs, minFrom, maxFrom, rangeFrom = 0, rangeTo = Infinity) {
  if (!runs?.length) return null;
  let left = 0;
  let right = runs.length - 1;
  let candidate = -1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    if (runs[mid].from >= minFrom) {
      candidate = mid;
      right = mid - 1;
    } else {
      left = mid + 1;
    }
  }
  if (candidate < 0) return null;
  for (let i = candidate; i < runs.length; i++) {
    const item = runs[i];
    if (item.from > maxFrom) break;
    if (item.from >= rangeFrom && item.to <= rangeTo) return item;
  }
  return null;
}

export function findRunContainingProse(runs, prosePos, rangeFrom = 0, rangeTo = Infinity) {
  if (!runs?.length) return null;
  let left = 0;
  let right = runs.length - 1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    const item = runs[mid];
    const end = item.position + item.text.length;
    if (end < prosePos) left = mid + 1;
    else if (item.position > prosePos) right = mid - 1;
    else {
      if (item.from >= rangeFrom && item.to <= rangeTo) return item;
      if (item.from < rangeFrom) left = mid + 1;
      else right = mid - 1;
    }
  }
  return null;
}

export function computeSubBlockLineRatio(sourceSlice, offsetInSlice) {
  if (!sourceSlice) return 0;
  const clamped = clamp(offsetInSlice, 0, sourceSlice.length);
  let totalLines = 1;
  let lineBefore = 0;
  for (let i = 0; i < sourceSlice.length; i++) {
    if (sourceSlice.charCodeAt(i) === 10) {
      totalLines++;
      if (i < clamped) lineBefore++;
    }
  }
  if (totalLines <= 1) return sourceSlice.length > 0 ? clamped / sourceSlice.length : 0;
  return clamp(lineBefore / Math.max(1, totalLines - 1), 0, 1);
}

export function findBlockIndexAtContentY(tops, contentY) {
  if (!tops?.length) return 0;
  let left = 0;
  let right = tops.length - 1;
  while (left < right) {
    const middle = Math.ceil((left + right) / 2);
    if (tops[middle] <= contentY) left = middle;
    else right = middle - 1;
  }
  return left;
}

export class ScrollSynchronizer {
  constructor({ source, rich, enabled, visible = () => true }) {
    this.source = source;
    this.rich = rich;
    this.enabled = enabled;
    this.visible = visible;
    this.owner = null;
    this.anchor = null;
    this.navigating = false;
    this.frame = null;
    this.recapture = false;
    this.adjustments = 0;
    this.framesRemaining = 8;
    this.lastFrameAt = 0;
    this._richIndexCache = null;
    this._richGeometryCache = null;
    this._geometryDirty = true;
    this._geometryStats = {
      buildCount: 0,
      cacheHits: 0,
      invalidations: 0,
    };
    if (typeof window !== 'undefined') {
      window.__inkletScrollGeometryStats = this._geometryStats;
    }
    this.expected = new Map();
    this.listeners = [];
    this.resizeObserver = new ResizeObserver(() => {
      this.invalidateGeometry();
      this.refresh();
    });
    this.bindPane('rich', rich.container);
    if (source.ready !== false) {
      this.attachSource();
    } else if (typeof source.onMount === 'function') {
      this.listeners.push(source.onMount(() => this.attachSource()));
    }
    this.resizeObserver.observe(rich.container);
    this.resizeObserver.observe(rich.view.dom);
    const onImageLoad = () => {
      this.invalidateGeometry();
      this.refresh();
    };
    rich.container.addEventListener('load', onImageLoad, true);
    this.listeners.push(() => rich.container.removeEventListener('load', onImageLoad, true));
    document.fonts?.ready.then(() => {
      this.invalidateGeometry();
      this.refresh();
    });
  }

  invalidateGeometry() {
    this._geometryDirty = true;
    this._richGeometryCache = null;
    this._richIndexCache = null;
    this._geometryStats.invalidations++;
  }

  bindPane(pane, element) {
    if (!element) return;
    const claim = event => {
      if (event.type === 'keydown' && ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
      const previousOwner = this.owner;
      this.owner = pane;
      this.expected.delete(pane);
      this.navigating = false;
      if (previousOwner !== pane || !this.anchor) {
        this.recapture = true;
      }
      this.framesRemaining = 8;
    };
    for (const event of ['wheel', 'pointerdown', 'touchstart', 'keydown', 'focusin']) {
      element.addEventListener(event, claim, { passive: true });
      this.listeners.push(() => element.removeEventListener(event, claim));
    }
  }

  attachSource() {
    if (this._sourceAttached) return;
    const element = this.source?.view?.scrollDOM;
    if (!element) return;
    this._sourceAttached = true;
    this.bindPane('source', element);
    this.resizeObserver.observe(element);
    this.refresh();
  }

  container(pane) { return pane === 'source' ? this.source.view.scrollDOM : this.rich.container; }

  reset() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null; this.owner = null; this.anchor = null; this.navigating = false;
    this.recapture = false; this.expected.clear(); this.framesRemaining = 8;
    this.invalidateGeometry();
  }

  scroll(pane) {
    const expected = this.expected.get(pane);
    if (expected !== undefined && Math.abs(this.container(pane).scrollTop - expected) < 2) return;
    if (this.navigating) { this.schedule(); return; }
    if (this.owner && this.owner !== pane && this.enabled()) return;
    this.owner = pane;
    this.recapture = true;
    this.adjustments = 0;
    this.framesRemaining = 8;
    this.schedule();
  }

  refresh() {
    if (!this.owner) {
      this.owner = this.visible('rich') ? 'rich' : this.visible('source') ? 'source' : null;
    }
    if (!this.owner) return;
    if (performance.now() - this.lastFrameAt > 200) this.framesRemaining = 8;
    this.adjustments = 0;
    this.schedule();
  }

  navigate(position) {
    if (!this.visible('source') && !this.visible('rich')) return;
    if (this.frame !== null) { cancelAnimationFrame(this.frame); this.frame = null; }
    this.expected.clear();
    this.rich.flush();
    const range = this.rich.parsed.ranges[this.sourceIndex(position)];
    if (!range) return;
    this.rich.tables?.ensure(range.position + 1);
    const line = this.source.view.state.doc.lineAt(clamp(position, 0, this.source.view.state.doc.length));
    const runs = this.rich.parsed.runs;
    const run = findRunContainingSource(runs, position, range.from, range.to)
      || findFirstRunFromSource(runs, position, line.to, range.from, range.to);
    this.owner = this.visible('rich') ? 'rich' : 'source';
    this.anchor = { from: range.from, progress: 0, viewportFraction: 0.2 };
    if (run) { this.anchor.text = Math.max(position, run.from); this.anchor.lineProgress = 0; }
    this.navigating = true;
    this.recapture = false;
    this.document = this.rich.parsed.source;
    this.adjustments = 0;
    this.framesRemaining = 8;
    this.schedule();
  }

  schedule() {
    if (this.frame !== null || this.framesRemaining <= 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.framesRemaining--;
      this.lastFrameAt = performance.now();
      try { this.synchronize(); }
      catch (error) {
        this.framesRemaining = 0;
        this.anchor = null;
        this.navigating = false;
        console.error('Inklet scroll synchronization stopped', error);
      }
    });
  }

  sourceIndex(position) {
    const ranges = this.rich.parsed.ranges;
    let left = 0;
    let right = ranges.length - 1;
    while (left < right) {
      const middle = Math.ceil((left + right) / 2);
      if (ranges[middle].from <= position) left = middle;
      else right = middle - 1;
    }
    return left;
  }

  sourceY(position) {
    const view = this.source.view;
    position = clamp(position, 0, view.state.doc.length);
    return view.documentTop + view.lineBlockAt(position).top;
  }

  richElement(index) {
    const range = this.rich.parsed.ranges[index];
    return range ? this.rich.view.nodeDOM(range.position) : null;
  }

  ensureRichGeometry() {
    const ranges = this.rich.parsed.ranges;
    const container = this.rich.container;
    if (!ranges.length || !container) return null;
    const scrollHeight = container.scrollHeight;
    const clientHeight = container.clientHeight;
    const clientWidth = container.clientWidth;
    const cached = this._richGeometryCache;
    if (
      !this._geometryDirty &&
      cached &&
      cached.ranges === ranges &&
      cached.scrollHeight === scrollHeight &&
      cached.clientHeight === clientHeight &&
      cached.clientWidth === clientWidth &&
      cached.tops.length === ranges.length
    ) {
      this._geometryStats.cacheHits++;
      return cached;
    }
    const containerRect = container.getBoundingClientRect();
    const domRect = this.rich.view?.dom?.getBoundingClientRect?.() || containerRect;
    const scrollTop = container.scrollTop;
    const count = ranges.length;
    const tops = new Float64Array(count);
    const bottoms = new Float64Array(count);
    let lastBottom = 0;
    for (let i = 0; i < count; i++) {
      const element = this.richElement(i);
      if (element && typeof element.getBoundingClientRect === 'function') {
        const rect = element.getBoundingClientRect();
        const top = rect.top - containerRect.top + scrollTop;
        const bottom = Math.max(top + 1, rect.bottom - containerRect.top + scrollTop);
        tops[i] = top;
        bottoms[i] = bottom;
        lastBottom = bottom;
      } else {
        tops[i] = lastBottom;
        bottoms[i] = lastBottom + 1;
      }
    }
    const nextCache = {
      ranges,
      scrollHeight,
      clientHeight,
      clientWidth,
      containerTop: containerRect.top,
      containerLeft: containerRect.left,
      domLeft: Math.max(containerRect.left, domRect.left),
      tops,
      bottoms,
    };
    this._richGeometryCache = nextCache;
    this._geometryDirty = false;
    this._geometryStats.buildCount++;
    return nextCache;
  }

  richTopIndex(offsetPx = 2) {
    const geo = this.ensureRichGeometry();
    if (!geo) return 0;
    const contentY = (this.rich.container?.scrollTop ?? 0) + offsetPx;
    return findBlockIndexAtContentY(geo.tops, contentY);
  }

  richIndex(screenY) {
    const ranges = this.rich.parsed.ranges;
    if (!ranges.length) return 0;
    const container = this.rich.container;
    const geo = this.ensureRichGeometry();
    if (geo && container) {
      const contentY = screenY - geo.containerTop + container.scrollTop;
      return findBlockIndexAtContentY(geo.tops, contentY);
    }
    const scrollTop = container?.scrollTop ?? 0;
    const scrollHeight = container?.scrollHeight ?? 0;
    const cached = this._richIndexCache;
    if (
      cached &&
      cached.ranges === ranges &&
      cached.scrollTop === scrollTop &&
      cached.scrollHeight === scrollHeight &&
      Math.abs(cached.screenY - screenY) < 1
    ) {
      return cached.index;
    }
    let left = 0;
    let right = ranges.length - 1;
    while (left < right) {
      const middle = Math.ceil((left + right) / 2);
      const element = this.richElement(middle);
      if (element && element.getBoundingClientRect().top <= screenY) left = middle;
      else right = middle - 1;
    }
    this._richIndexCache = { ranges, scrollTop, scrollHeight, screenY, index: left };
    return left;
  }

  blockBox(pane, index) {
    const ranges = this.rich.parsed.ranges;
    const range = ranges[index];
    if (!range) return null;
    if (pane === 'source') {
      const top = this.sourceY(range.from);
      const next = ranges[index + 1];
      const view = this.source.view;
      const bottom = next ? this.sourceY(next.from) : view.documentTop + view.lineBlockAt(view.state.doc.length).bottom;
      return { top, bottom: Math.max(top + 1, bottom) };
    }
    const geo = this.ensureRichGeometry();
    const container = this.rich.container;
    if (geo && container && index >= 0 && index < geo.tops.length) {
      const scrollTop = container.scrollTop;
      const top = geo.containerTop + geo.tops[index] - scrollTop;
      const nextContentTop = index + 1 < geo.tops.length ? geo.tops[index + 1] : geo.bottoms[index];
      const bottom = geo.containerTop + Math.max(geo.tops[index] + 1, nextContentTop) - scrollTop;
      return { top, bottom: Math.max(top + 1, bottom) };
    }
    const element = this.richElement(index);
    if (!element) return null;
    const bounds = element.getBoundingClientRect();
    const next = this.richElement(index + 1)?.getBoundingClientRect();
    return { top: bounds.top, bottom: Math.max(bounds.top + 1, next?.top ?? bounds.bottom) };
  }

  captureSubBlockRatio(pane, index, screenY, sourcePos) {
    const range = this.rich.parsed.ranges[index];
    if (!range) return null;
    const nodeType = range.node?.type?.name;
    if (nodeType !== 'code_block' && nodeType !== 'table' && nodeType !== 'bullet_list' && nodeType !== 'ordered_list') {
      return null;
    }
    if (pane === 'source') {
      const doc = this.source.view.state.doc;
      const startLine = doc.lineAt(clamp(range.from, 0, doc.length)).number;
      const endPos = Math.max(range.from, Math.min(doc.length, range.to - 1));
      const endLine = doc.lineAt(endPos).number;
      const curLine = doc.lineAt(clamp(sourcePos, range.from, doc.length)).number;
      if (nodeType === 'code_block') {
        const innerStart = Math.min(endLine, startLine + 1);
        const innerEnd = Math.max(innerStart, endLine - 1);
        return clamp((curLine - innerStart) / Math.max(1, innerEnd - innerStart), 0, 1);
      }
      return clamp((curLine - startLine) / Math.max(1, endLine - startLine), 0, 1);
    }
    const element = this.richElement(index);
    if (!element) return null;
    if (nodeType === 'code_block') {
      const pre = element.querySelector?.('.code-block-pre') || element;
      const rect = pre.getBoundingClientRect();
      if (rect.height > 4) return clamp((screenY - rect.top) / rect.height, 0, 1);
    } else if (nodeType === 'table') {
      const rows = element.querySelectorAll?.('tr');
      if (rows?.length > 1) {
        for (let r = 0; r < rows.length; r++) {
          const rRect = rows[r].getBoundingClientRect();
          if (screenY <= rRect.bottom || r === rows.length - 1) {
            const within = rRect.height > 1 ? clamp((screenY - rRect.top) / rRect.height, 0, 1) : 0;
            return clamp((r + within) / rows.length, 0, 1);
          }
        }
      }
    } else {
      const items = element.querySelectorAll?.(':scope > li');
      if (items?.length > 1) {
        for (let i = 0; i < items.length; i++) {
          const iRect = items[i].getBoundingClientRect();
          if (screenY <= iRect.bottom || i === items.length - 1) {
            const within = iRect.height > 1 ? clamp((screenY - iRect.top) / iRect.height, 0, 1) : 0;
            return clamp((i + within) / items.length, 0, 1);
          }
        }
      }
    }
    return null;
  }

  subBlockScreenY(pane, index, subRatio) {
    const range = this.rich.parsed.ranges[index];
    if (!range || typeof subRatio !== 'number') return null;
    const nodeType = range.node?.type?.name;
    if (pane === 'source') {
      const doc = this.source.view.state.doc;
      const startLine = doc.lineAt(clamp(range.from, 0, doc.length)).number;
      const endPos = Math.max(range.from, Math.min(doc.length, range.to - 1));
      const endLine = doc.lineAt(endPos).number;
      const innerStart = nodeType === 'code_block' ? Math.min(endLine, startLine + 1) : startLine;
      const innerEnd = nodeType === 'code_block' ? Math.max(innerStart, endLine - 1) : endLine;
      const targetFloat = innerStart + clamp(subRatio, 0, 1) * Math.max(0, innerEnd - innerStart);
      const lineNum = clamp(Math.floor(targetFloat), 1, doc.lines);
      const frac = targetFloat - Math.floor(targetFloat);
      const lineObj = doc.line(lineNum);
      const block = this.source.view.lineBlockAt(lineObj.from);
      return this.source.view.documentTop + block.top + block.height * frac;
    }
    const element = this.richElement(index);
    if (!element) return null;
    if (nodeType === 'code_block') {
      const pre = element.querySelector?.('.code-block-pre') || element;
      const rect = pre.getBoundingClientRect();
      if (rect.height > 4) return rect.top + rect.height * clamp(subRatio, 0, 1);
    } else if (nodeType === 'table') {
      const rows = element.querySelectorAll?.('tr');
      if (rows?.length > 1) {
        const scaled = clamp(subRatio, 0, 1) * rows.length;
        const rIdx = clamp(Math.floor(scaled), 0, rows.length - 1);
        const frac = scaled - rIdx;
        const rRect = rows[rIdx].getBoundingClientRect();
        return rRect.top + rRect.height * clamp(frac, 0, 1);
      }
    } else if (nodeType === 'bullet_list' || nodeType === 'ordered_list') {
      const items = element.querySelectorAll?.(':scope > li');
      if (items?.length > 1) {
        const scaled = clamp(subRatio, 0, 1) * items.length;
        const iIdx = clamp(Math.floor(scaled), 0, items.length - 1);
        const frac = scaled - iIdx;
        const iRect = items[iIdx].getBoundingClientRect();
        return iRect.top + iRect.height * clamp(frac, 0, 1);
      }
    }
    return null;
  }

  capture(pane) {
    if (!this.visible(pane) || !this.rich.parsed.ranges.length) return null;
    if (pane === 'source' && this.source.ready === false) return null;
    const container = this.container(pane);
    const maximum = container.scrollHeight - container.clientHeight;
    if (container.scrollTop <= 1) return { edge: 'start' };
    if (maximum > 1 && container.scrollTop >= maximum - 1) return { edge: 'end' };
    const richGeo = pane === 'rich' ? this.ensureRichGeometry() : null;
    const containerTop = richGeo ? richGeo.containerTop : container.getBoundingClientRect().top;
    const screenY = containerTop + 2;
    const ranges = this.rich.parsed.ranges;
    const runs = this.rich.parsed.runs;
    let position;
    let index;
    let run;
    let coordinates;
    if (pane === 'source') {
      position = this.source.topPosition;
      index = this.sourceIndex(position);
      const range = ranges[index];
      const line = this.source.view.state.doc.lineAt(position);
      run = findRunContainingSource(runs, position, range.from, range.to);
      if (!run) {
        run = findFirstRunFromSource(runs, position, line.to, range.from, range.to);
        if (run) position = run.from;
      }
      if (run) coordinates = this.source.view.coordsAtPos(position);
    } else {
      index = richGeo ? findBlockIndexAtContentY(richGeo.tops, container.scrollTop + 2) : this.richIndex(screenY);
      const range = ranges[index];
      const left = richGeo
        ? richGeo.domLeft + 4
        : (() => {
            const element = this.richElement(index);
            const bounds = element?.getBoundingClientRect();
            return bounds ? Math.max(bounds.left, this.rich.view.dom.getBoundingClientRect().left) + 4 : container.getBoundingClientRect().left + 30;
          })();
      const found = this.rich.view.posAtCoords({ left, top: screenY });
      if (found) {
        run = findRunContainingProse(runs, found.pos, range.from, range.to);
        if (run) {
          position = run.from + found.pos - run.position;
          coordinates = this.rich.view.coordsAtPos(found.pos);
        }
      }
    }
    const range = ranges[index];
    const box = this.blockBox(pane, index);
    if (!box) return null;
    const anchor = { from: range.from, progress: clamp((screenY - box.top) / (box.bottom - box.top), 0, 1) };
    const subRatio = this.captureSubBlockRatio(pane, index, screenY, position ?? range.from);
    if (subRatio !== null) anchor.subRatio = subRatio;
    if (run && coordinates && screenY >= coordinates.top - 2 && screenY <= coordinates.bottom + 2) {
      anchor.text = position;
      anchor.lineProgress = clamp((screenY - coordinates.top) / Math.max(1, coordinates.bottom - coordinates.top), 0, 1);
    }
    return anchor;
  }

  apply(pane, anchor) {
    if (!this.visible(pane)) return false;
    if (pane === 'source' && this.source.ready === false) return false;
    const container = this.container(pane);
    let next;
    if (anchor.edge) next = anchor.edge === 'start' ? 0 : Math.max(0, container.scrollHeight - container.clientHeight);
    else {
      const index = this.sourceIndex(anchor.from);
      if (pane === 'rich') this.rich.tables?.ensure(this.rich.parsed.ranges[index].position + 1);
      const box = this.blockBox(pane, index);
      if (!box) return false;
      let screenY = box.top + (box.bottom - box.top) * anchor.progress;
      const subY = typeof anchor.subRatio === 'number' ? this.subBlockScreenY(pane, index, anchor.subRatio) : null;
      if (subY !== null) screenY = subY;
      if (anchor.text !== undefined) {
        const run = findRunContainingSource(this.rich.parsed.runs, anchor.text);
        if (run) {
          const prosePos = run.position + anchor.text - run.from;
          const coordinates = pane === 'source'
            ? this.source.view.coordsAtPos(clamp(anchor.text, 0, this.source.view.state.doc.length))
            : this.rich.view.coordsAtPos(prosePos);
          if (coordinates) {
            screenY = coordinates.top + (coordinates.bottom - coordinates.top) * anchor.lineProgress;
            if (pane === 'rich' && this.navigating) {
              const domPos = this.rich.view.domAtPos(prosePos);
              const domNode = domPos?.node;
              const element = domNode?.nodeType === 1 ? domNode : domNode?.parentElement;
              const tableBox = element?.closest?.('.inklet-table');
              if (tableBox && tableBox.scrollWidth > tableBox.clientWidth) {
                const tableBounds = tableBox.getBoundingClientRect();
                if (coordinates.left < tableBounds.left + 20 || coordinates.right > tableBounds.right - 20) {
                  tableBox.scrollLeft = clamp(tableBox.scrollLeft + coordinates.left - tableBounds.left - tableBox.clientWidth * 0.25, 0, tableBox.scrollWidth - tableBox.clientWidth);
                  this.rich.tables?.scrolls?.set(this.rich.parsed.ranges[index].node, tableBox.scrollLeft);
                }
              }
            }
          }
        }
      }
      const paneContainerTop = pane === 'rich' && this._richGeometryCache && !this._geometryDirty
        ? this._richGeometryCache.containerTop
        : container.getBoundingClientRect().top;
      next = clamp(container.scrollTop + screenY - paneContainerTop - 2 - container.clientHeight * (anchor.viewportFraction || 0), 0, Math.max(0, container.scrollHeight - container.clientHeight));
    }
    if (Math.abs(next - container.scrollTop) < 0.75) {
      if (pane === 'rich') this.rich.tables?.loadNearby();
      return false;
    }
    container.scrollTop = next;
    this.expected.set(pane, container.scrollTop);
    if (pane === 'rich') this.rich.tables?.loadNearby();
    return true;
  }

  synchronize() {
    if (!this.owner) return;
    this.rich.flush();
    if (!this.rich.parsed.ranges.length) return;
    if (this.document !== this.rich.parsed.source) this.navigating = false;
    if (this.navigating) {
      const sourceChanged = this.apply('source', this.anchor);
      const richChanged = this.apply('rich', this.anchor);
      if ((sourceChanged || richChanged) && this.adjustments++ < 3) this.schedule();
      return;
    }
    const recapture = !this.navigating && (this.recapture || !this.anchor || this.document !== this.rich.parsed.source);
    this.recapture = false;
    if (recapture) this.anchor = this.capture(this.owner);
    this.document = this.rich.parsed.source;
    if (!this.anchor) return;
    let changed = false;
    if (!recapture && getComputedStyle(this.container(this.owner)).overflowAnchor !== 'none') changed = this.apply(this.owner, this.anchor) || changed;
    if (this.enabled()) changed = this.apply(this.owner === 'source' ? 'rich' : 'source', this.anchor) || changed;
    if (changed && this.adjustments++ < 3) this.schedule();
  }

  destroy() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    for (const dispose of this.listeners) dispose();
  }
}
