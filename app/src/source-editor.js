import { EditorState, Annotation, Compartment, EditorSelection } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection, Decoration, ViewPlugin } from '@codemirror/view';
import { defaultKeymap, indentWithTab, moveLineUp, moveLineDown } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { syntaxHighlighting, defaultHighlightStyle, HighlightStyle, bracketMatching, foldGutter, syntaxTree, foldable, foldEffect, unfoldEffect, foldedRanges, codeFolding } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { highlightColors, highlightStyle } from '../../core/document.mjs';
export { highlightStyle };
import { codeSpans, codeStyle, normalizeLanguage, onCodeHighlightingReady } from './code-highlighting.js';
import { selectWindowedSearchMatches } from './search-engine.js';

const synchronized = Annotation.define();
const searchRefresh = Annotation.define();

export const AUTO_PAIR_MAP = Object.freeze({
  '(': ')',
  '[': ']',
  '{': '}',
  '"': '"',
  "'": "'",
  '`': '`',
  '*': '*',
  '~': '~',
  '=': '=',
  '（': '）',
  '【': '】',
  '「': '」',
  '『': '』',
  '“': '”',
});

export function wrapSelectionWithPair(state, text) {
  if (!text || !Object.prototype.hasOwnProperty.call(AUTO_PAIR_MAP, text)) return null;
  const ranges = state.selection.ranges;
  if (!ranges.some(r => !r.empty)) return null;
  const close = AUTO_PAIR_MAP[text];
  return state.changeByRange(range => {
    if (range.empty) {
      return {
        changes: { from: range.from, to: range.to, insert: text },
        range: EditorSelection.cursor(range.from + text.length),
      };
    }
    const selected = state.sliceDoc(range.from, range.to);
    const wrapped = text + selected + close;
    const forward = range.anchor <= range.head;
    const nextFrom = range.from + text.length;
    const nextTo = nextFrom + selected.length;
    return {
      changes: { from: range.from, to: range.to, insert: wrapped },
      range: EditorSelection.range(forward ? nextFrom : nextTo, forward ? nextTo : nextFrom),
    };
  });
}
const darkHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: '#c0daca', fontWeight: 'bold' },
  { tag: [tags.keyword, tags.modifier], color: '#e7a9c4' },
  { tag: [tags.string, tags.special(tags.string)], color: '#aed5a4' },
  { tag: tags.comment, color: '#a4b1bc' },
  { tag: [tags.number, tags.bool], color: '#edc38a' },
  { tag: [tags.link, tags.url], color: '#9dcfe6', textDecoration: 'underline' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.meta, color: '#ccb8e7' },
]);

export class SourceEditor {
  constructor(element, options) {
    this.options = options;
    this.syntaxTheme = new Compartment();
    this.lineNumbersCompartment = new Compartment();
    this.spellcheckCompartment = new Compartment();
    this.dark = !!options.dark?.();
    this.showLineNumbers = options.lineNumbers?.() !== false;
    this.enableSpellcheck = !!options.spellcheck?.();
    const decorated = ViewPlugin.fromClass(class {
      constructor(view) { this.base = this.build(view); this.decorations = this.search(view); }
      update(update) {
        if (update.docChanged || update.viewportChanged || !update.transactions.some(transaction => transaction.annotation(searchRefresh))) this.base = this.build(update.view);
        this.decorations = this.search(update.view);
      }
      build(view) {
        const ranges = [];
        const decoratedLines = new Set();
        for (const visible of view.visibleRanges) {
          syntaxTree(view.state).iterate({ from: visible.from, to: visible.to, enter(node) {
            if (node.name !== 'FencedCode') return;
            const info = node.node.getChild('CodeInfo');
            const content = node.node.getChild('CodeText');
            if (!content) return false;
            const language = normalizeLanguage(info ? view.state.sliceDoc(info.from, info.to) : 'plaintext');
            const text = view.state.sliceDoc(content.from, content.to);
            for (const span of codeSpans(text, language)) {
              if (span.className === 'ansi-escape-seq') continue;
              const from = Math.max(content.from + span.from, visible.from);
              const to = Math.min(content.from + span.to, visible.to);
              if (from < to) ranges.push(Decoration.mark({ class: span.className }).range(from, to));
            }
            let line = view.state.doc.lineAt(Math.max(content.from, visible.from));
            while (line.from <= Math.min(content.to, visible.to)) {
              if (!decoratedLines.has(line.from)) {
                ranges.push(Decoration.line({ attributes: { style: codeStyle(language, options.codeColors?.() || {}), 'data-code-language': language } }).range(line.from));
                decoratedLines.add(line.from);
              }
              if (line.number >= view.state.doc.lines) break;
              line = view.state.doc.line(line.number + 1);
            }
            return false;
          } });
          for (const mark of options.marks()) {
            const from = Math.max(mark.from, visible.from);
            const to = Math.min(mark.to, visible.to);
            if (from < to) {
              const hasNote = typeof mark.note === 'string' && mark.note.trim().length > 0;
              const attributes = {
                style: highlightStyle(mark),
                'data-highlight-from': String(mark.from),
                'data-highlight-to': String(mark.to),
                'data-highlight-color': String(mark.color || 'yellow'),
              };
              if (hasNote) attributes['data-highlight-note'] = mark.note.trim();
              ranges.push(Decoration.mark({
                attributes,
                class: hasNote ? 'reading-highlight reading-highlight-has-note' : 'reading-highlight',
              }).range(from, to));
            }
          }
        }
        return Decoration.set(ranges, true);
      }
      search(view) {
        const ranges = [];
        const allMatches = options.matches();
        if (!allMatches.length) return this.base;
        const selectedIdx = options.selectedMatchIndex ? options.selectedMatchIndex() : -1;
        for (const visible of view.visibleRanges) {
          const candidates = selectWindowedSearchMatches(allMatches, {
            windowFrom: visible.from,
            windowTo: visible.to,
            selectedIndex: selectedIdx,
            threshold: 64,
            maxDecorated: 500,
          });
          for (const match of candidates) {
            const from = Math.max(match.from, visible.from);
            const to = Math.min(match.to, visible.to);
            if (from < to) ranges.push(Decoration.mark({ class: match.current ? 'search-match search-match-current' : 'search-match' }).range(from, to));
          }
        }
        return ranges.length ? this.base.update({ add: ranges, sort: true }) : this.base;
      }
    }, { decorations: value => value.decorations });
    this.view = new EditorView({
      parent: element,
      state: EditorState.create({
        doc: options.source,
        extensions: [
          codeFolding(),
          this.lineNumbersCompartment.of(this.showLineNumbers ? [lineNumbers(), foldGutter()] : []),
          drawSelection(), highlightActiveLine(), bracketMatching(), markdown(),
          this.syntaxTheme.of(syntaxHighlighting(this.dark ? darkHighlightStyle : defaultHighlightStyle)), EditorView.lineWrapping,
          EditorState.tabSize.of(2), decorated,
          keymap.of([
            { key: 'Alt-ArrowUp', run: moveLineUp },
            { key: 'Alt-ArrowDown', run: moveLineDown },
            ...defaultKeymap, indentWithTab,
          ]),
          EditorView.inputHandler.of((view, from, to, text) => {
            if (from === to && !view.state.selection.ranges.some(r => !r.empty)) return false;
            const spec = wrapSelectionWithPair(view.state, text);
            if (!spec) return false;
            view.dispatch(spec, { userEvent: 'input.type', scrollIntoView: true });
            return true;
          }),
          this.spellcheckCompartment.of(EditorView.contentAttributes.of({
            'aria-label': 'Markdown 源码',
            spellcheck: this.enableSpellcheck ? 'true' : 'false',
          })),
          EditorView.domEventHandlers({
            focus: () => { options.focus('source'); },
            paste: (event) => options.paste(event),
            drop: (event) => options.drop(event),
          }),
          EditorView.updateListener.of(update => {
            if (update.docChanged && !update.transactions.some(transaction => transaction.annotation(synchronized))) {
              const changes = [];
              update.changes.iterChanges((from, to, fromNew, toNew, inserted) => changes.push({ from, to, insert: inserted.toString() }));
              options.change(changes);
            }
            if (this.view?.hasFocus && (update.selectionSet || update.docChanged)) {
              const selection = update.state.selection.main;
              options.selection(selection.from, this.hasTextSelection ? selection.to : selection.from);
              if (options.typewriter() && update.docChanged && selection.empty && !update.transactions.some(transaction => transaction.annotation(synchronized))) requestAnimationFrame(() => this.view.dispatch({ effects: EditorView.scrollIntoView(selection.head, { y: 'center' }) }));
            }
          }),
        ],
      }),
    });
    this.view.scrollDOM.addEventListener('scroll', () => options.scroll('source'), { passive: true });
    this.disposeHighlighting = onCodeHighlightingReady(() => this.refresh());
  }

  destroy() { this.disposeHighlighting(); this.view.destroy(); }
  replace(change) { this.view.dispatch({ changes: change, annotations: synchronized.of(true) }); }
  setText(text) { this.replace({ from: 0, to: this.view.state.doc.length, insert: text }); }
  refreshSearch() { this.view.dispatch({ annotations: searchRefresh.of(true) }); }
  refresh() {
    const dark = !!this.options.dark?.();
    const showLineNumbers = this.options.lineNumbers?.() !== false;
    const enableSpellcheck = !!this.options.spellcheck?.();
    const effects = [];
    if (dark !== this.dark) {
      this.dark = dark;
      effects.push(this.syntaxTheme.reconfigure(syntaxHighlighting(dark ? darkHighlightStyle : defaultHighlightStyle)));
    }
    if (showLineNumbers !== this.showLineNumbers) {
      this.showLineNumbers = showLineNumbers;
      effects.push(this.lineNumbersCompartment.reconfigure(showLineNumbers ? [lineNumbers(), foldGutter()] : []));
    }
    if (enableSpellcheck !== this.enableSpellcheck) {
      this.enableSpellcheck = enableSpellcheck;
      effects.push(this.spellcheckCompartment.reconfigure(EditorView.contentAttributes.of({
        'aria-label': 'Markdown 源码',
        spellcheck: enableSpellcheck ? 'true' : 'false',
      })));
    }
    this.view.dispatch(effects.length ? { effects } : {});
  }
  moveLines(direction) {
    const cmd = direction < 0 ? moveLineUp : moveLineDown;
    return cmd(this.view);
  }
  foldAllBlocks() {
    const { state } = this.view;
    const effects = [];
    const seen = new Set();
    for (let i = 1; i <= state.doc.lines; i++) {
      const line = state.doc.line(i);
      const range = foldable(state, line.from, line.to);
      if (range && range.from < range.to && !seen.has(range.from)) {
        seen.add(range.from);
        effects.push(foldEffect.of({ from: range.from, to: range.to }));
      }
    }
    if (effects.length) this.view.dispatch({ effects });
    return effects.length;
  }
  unfoldAllBlocks() {
    const { state } = this.view;
    const folded = foldedRanges(state);
    const effects = [];
    folded.between(0, state.doc.length, (from, to) => {
      effects.push(unfoldEffect.of({ from, to }));
    });
    if (effects.length) this.view.dispatch({ effects });
    return effects.length;
  }
  get foldedCount() {
    let count = 0;
    const folded = foldedRanges(this.view.state);
    folded.between(0, this.view.state.doc.length, () => { count++; });
    return count;
  }
  focus() { this.view.focus(); }
  reveal(from, to = from, scroll = true) {
    const end = this.view.state.doc.length;
    this.view.dispatch({ selection: { anchor: Math.min(from, end), head: Math.min(to, end) }, annotations: synchronized.of(true), effects: scroll ? EditorView.scrollIntoView(Math.min(from, end), { y: 'center' }) : [] });
  }
  get selection() { return this.view.state.selection.main; }
  get hasTextSelection() {
    const selection = this.view.state.selection.main;
    return !selection.empty && this.view.state.sliceDoc(selection.from, selection.to).trim().length > 0;
  }
  get anchor() { return this.view.coordsAtPos(this.view.state.selection.main.from); }
  get topPosition() {
    const visible = this.view.scrollDOM.getBoundingClientRect();
    const content = this.view.contentDOM.getBoundingClientRect();
    const position = this.view.posAtCoords({ x: Math.min(visible.right - 4, content.left + 4), y: visible.top + 2 }, false);
    return position ?? this.view.lineBlockAtHeight(Math.max(0, visible.top - this.view.documentTop)).from;
  }
}