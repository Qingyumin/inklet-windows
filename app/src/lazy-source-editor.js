class LightweightDoc {
  constructor(text = '') {
    this.text = String(text ?? '');
    this._lineStarts = null;
  }

  get length() {
    return this.text.length;
  }

  _ensureLines() {
    if (this._lineStarts) return this._lineStarts;
    const starts = [0];
    let idx = this.text.indexOf('\n');
    while (idx >= 0) {
      starts.push(idx + 1);
      idx = this.text.indexOf('\n', idx + 1);
    }
    this._lineStarts = starts;
    return starts;
  }

  get lines() {
    return this._ensureLines().length;
  }

  lineAt(pos) {
    const clamped = Math.max(0, Math.min(Number(pos) || 0, this.text.length));
    const starts = this._ensureLines();
    let left = 0;
    let right = starts.length - 1;
    while (left < right) {
      const mid = Math.ceil((left + right) / 2);
      if (starts[mid] <= clamped) left = mid;
      else right = mid - 1;
    }
    const from = starts[left];
    const nextStart = left + 1 < starts.length ? starts[left + 1] - 1 : this.text.length;
    const to = Math.max(from, nextStart);
    return {
      number: left + 1,
      from,
      to,
      length: to - from,
      text: this.text.slice(from, to),
    };
  }

  line(number) {
    const starts = this._ensureLines();
    const index = Math.max(0, Math.min((Number(number) || 1) - 1, starts.length - 1));
    const from = starts[index];
    const nextStart = index + 1 < starts.length ? starts[index + 1] - 1 : this.text.length;
    const to = Math.max(from, nextStart);
    return {
      number: index + 1,
      from,
      to,
      length: to - from,
      text: this.text.slice(from, to),
    };
  }

  sliceString(from, to = this.text.length) {
    return this.text.slice(Math.max(0, from), Math.min(this.text.length, to));
  }

  toString() {
    return this.text;
  }
}

function makeRange(anchor = 0, head = anchor, maxLen = Infinity) {
  const safeAnchor = Math.max(0, Math.min(Number(anchor) || 0, maxLen));
  const safeHead = Math.max(0, Math.min(Number(head) || 0, maxLen));
  const from = Math.min(safeAnchor, safeHead);
  const to = Math.max(safeAnchor, safeHead);
  return {
    anchor: safeAnchor,
    head: safeHead,
    from,
    to,
    empty: from === to,
    toJSON() {
      return { anchor: safeAnchor, head: safeHead };
    },
  };
}

export class LazySourceEditor {
  constructor(element, options) {
    this.element = element;
    this.options = options;
    this._editor = null;
    this._loadingPromise = null;
    this._mountListeners = new Set();
    this._destroyed = false;
    this._pendingFocus = false;
    this._pendingReveal = null;

    this._doc = new LightweightDoc(options?.source ?? '');
    this._selection = makeRange(0, 0, this._doc.length);

    const placeholderScroll = document.createElement('div');
    placeholderScroll.className = 'lazy-source-scroll';
    placeholderScroll.style.cssText = 'height:100%;overflow:auto;outline:none;';
    this.element.append(placeholderScroll);
    this._placeholderScroll = placeholderScroll;

    const stateProxy = {
      get doc() {
        return self._doc;
      },
      get selection() {
        return {
          main: self._selection,
          ranges: [self._selection],
        };
      },
      sliceDoc: (from = 0, to = self._doc.length) => self._doc.sliceString(from, to),
    };

    const self = this;
    this._stubView = {
      scrollDOM: placeholderScroll,
      contentDOM: placeholderScroll,
      dom: placeholderScroll,
      hasFocus: false,
      composing: false,
      documentTop: 0,
      state: stateProxy,
      requestMeasure() {},
      coordsAtPos() {
        return null;
      },
      posAtCoords() {
        return null;
      },
      lineBlockAt(pos) {
        const line = self._doc.lineAt(pos);
        return { from: line.from, to: line.to, top: (line.number - 1) * 24, bottom: line.number * 24, height: 24 };
      },
      lineBlockAtHeight(height) {
        const lineNum = Math.max(1, Math.floor(Math.max(0, height) / 24) + 1);
        const line = self._doc.line(lineNum);
        return { from: line.from, to: line.to, top: (line.number - 1) * 24, bottom: line.number * 24, height: 24 };
      },
      focus() {
        self.focus();
      },
      dispatch(spec = {}) {
        if (spec.changes) {
          const list = Array.isArray(spec.changes) ? spec.changes : [spec.changes];
          let text = self._doc.text;
          let delta = 0;
          const mappedChanges = [];
          for (const ch of list) {
            const rawFrom = Math.max(0, Math.min(ch.from ?? 0, self._doc.length));
            const rawTo = Math.max(rawFrom, Math.min(ch.to ?? rawFrom, self._doc.length));
            const from = Math.max(0, Math.min((ch.from ?? 0) + delta, text.length));
            const to = Math.max(from, Math.min((ch.to ?? ch.from ?? 0) + delta, text.length));
            const insert = String(ch.insert ?? '');
            mappedChanges.push({ from: rawFrom, to: rawTo, insert });
            text = text.slice(0, from) + insert + text.slice(to);
            delta += insert.length - (to - from);
          }
          self._doc = new LightweightDoc(text);
          self._selection = makeRange(self._selection.anchor, self._selection.head, self._doc.length);
          if (!spec._silent && mappedChanges.length && typeof self.options?.change === 'function') {
            self.options.change(mappedChanges);
          }
        }
        if (spec.selection) {
          const anchor = spec.selection.anchor ?? spec.selection.from ?? 0;
          const head = spec.selection.head ?? spec.selection.to ?? anchor;
          self._selection = makeRange(anchor, head, self._doc.length);
        }
      },
      destroy() {},
    };
  }

  get ready() {
    return this._editor !== null;
  }

  get view() {
    return this._editor ? this._editor.view : this._stubView;
  }

  onMount(listener) {
    if (this._editor) {
      listener(this._editor);
      return () => {};
    }
    this._mountListeners.add(listener);
    return () => this._mountListeners.delete(listener);
  }

  async ensureLoaded() {
    if (this._destroyed) return null;
    if (this._editor) return this._editor;
    if (this._loadingPromise) return this._loadingPromise;

    this._loadingPromise = import('./source-editor.js').then(({ SourceEditor }) => {
      if (this._destroyed) return null;
      const savedScrollTop = this._placeholderScroll?.scrollTop || 0;
      const savedSelection = this._selection;
      const currentSource = this._doc.text;
      this._placeholderScroll?.remove();
      this._placeholderScroll = null;

      const editor = new SourceEditor(this.element, {
        ...this.options,
        source: currentSource,
      });
      this._editor = editor;

      const maxLen = editor.view.state.doc.length;
      if (savedSelection && (savedSelection.anchor > 0 || savedSelection.head > 0)) {
        editor.reveal(
          Math.min(savedSelection.anchor, maxLen),
          Math.min(savedSelection.head, maxLen),
          false,
        );
      }
      if (savedScrollTop > 0) {
        editor.view.scrollDOM.scrollTop = savedScrollTop;
      }
      if (this._pendingReveal) {
        const { from, to, scroll } = this._pendingReveal;
        this._pendingReveal = null;
        editor.reveal(from, to, scroll);
      }
      editor.refresh();
      editor.refreshSearch();
      if (this._pendingFocus) {
        this._pendingFocus = false;
        editor.focus();
      }
      for (const listener of this._mountListeners) {
        try { listener(editor); } catch (err) { console.error(err); }
      }
      this._mountListeners.clear();
      return editor;
    }).catch(err => {
      this._loadingPromise = null;
      throw err;
    });

    return this._loadingPromise;
  }

  destroy() {
    this._destroyed = true;
    this._mountListeners.clear();
    if (this._editor) {
      this._editor.destroy();
      this._editor = null;
    } else if (this._placeholderScroll) {
      this._placeholderScroll.remove();
      this._placeholderScroll = null;
    }
  }

  replace(change) {
    if (this._editor) {
      this._editor.replace(change);
      return;
    }
    this._stubView.dispatch({ changes: change, _silent: true });
  }

  setText(text) {
    if (this._editor) {
      this._editor.setText(text);
      return;
    }
    this._doc = new LightweightDoc(text);
    this._selection = makeRange(this._selection.anchor, this._selection.head, this._doc.length);
  }

  refreshSearch() {
    if (this._editor) this._editor.refreshSearch();
  }

  refresh() {
    if (this._editor) this._editor.refresh();
  }

  moveLines(direction) {
    if (this._editor) return this._editor.moveLines(direction);
    return false;
  }

  async foldAllBlocks() {
    const editor = await this.ensureLoaded();
    return editor ? editor.foldAllBlocks() : 0;
  }

  async unfoldAllBlocks() {
    if (!this._editor) return 0;
    return this._editor.unfoldAllBlocks();
  }

  get foldedCount() {
    return this._editor ? this._editor.foldedCount : 0;
  }

  focus() {
    if (this._editor) {
      this._editor.focus();
      return;
    }
    this._pendingFocus = true;
    this.ensureLoaded().catch(err => console.error(err));
  }

  reveal(from, to = from, scroll = true) {
    if (this._editor) {
      this._editor.reveal(from, to, scroll);
      return;
    }
    this._selection = makeRange(from, to, this._doc.length);
    if (scroll) this._pendingReveal = { from, to, scroll };
  }

  get selection() {
    return this._editor ? this._editor.selection : this._selection;
  }

  get hasTextSelection() {
    if (this._editor) return this._editor.hasTextSelection;
    return !this._selection.empty && this._doc.sliceString(this._selection.from, this._selection.to).trim().length > 0;
  }

  get anchor() {
    return this._editor ? this._editor.anchor : null;
  }

  get topPosition() {
    return this._editor ? this._editor.topPosition : 0;
  }
}
