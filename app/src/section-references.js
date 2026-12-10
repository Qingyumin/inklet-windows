import { Plugin } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { documentHeadings } from './markdown.js';

export function numberedHeadings(doc) {
  const targets = new Map();
  for (const heading of documentHeadings(doc)) {
    const match = /^\s*(?:\u00a7\s*)?(\d+(?:\.\d+)*(?:-[A-Za-z0-9]+)?)(?:\.(?!\d))?(?=$|[\s\u3001\uff0e\uff08\u4e00-\u9fff])/.exec(heading.text);
    if (!match) continue;
    const number = match[1];
    targets.set(number, targets.has(number) ? null : heading);
  }
  return targets;
}

export function sectionReferenceRanges(doc, targets = numberedHeadings(doc)) {
  const references = [];
  doc.descendants((node, position) => {
    if (node.type.spec.code || node.type.name === 'code_block') return false;
    if (!node.isTextblock) return;
    let text = '';
    let start = 0;
    const flush = () => {
      for (const match of text.matchAll(/\u00a7\s*(\d+(?:\.\d+)*(?:-[A-Za-z0-9]+)?)(?![\dA-Za-z_-]|\.\d)/g)) {
        const number = match[1];
        const target = targets.get(number);
        if (target) references.push({ from: start + match.index, to: start + match.index + match[0].length, number, target });
      }
      text = '';
    };
    node.forEach((child, offset) => {
      if (!child.isText || child.marks.some(mark => mark.type.spec.code || ['code', 'link'].includes(mark.type.name))) { flush(); return; }
      if (!text) start = position + 1 + offset;
      text += child.text;
    });
    flush();
    return false;
  });
  return references;
}

export function extractEquationTag(tex) {
  if (!tex || !tex.includes('\\tag')) return null;
  const match = /\\tag\*?\{\s*([^{}\r\n]+?)\s*\}/.exec(String(tex));
  if (!match) return null;
  const tag = match[1].trim();
  if (!tag) return null;
  const cleanTex = String(tex).replace(/\\tag\*?\{\s*[^{}\r\n]+?\s*\}/g, '').trim();
  return { tag, cleanTex: cleanTex || String(tex).trim(), rawTex: String(tex) };
}

export function numberedEquations(doc) {
  const equations = new Map();
  doc.descendants((node, position) => {
    if (node.type.name === 'math_block') {
      const info = extractEquationTag(node.attrs?.tex);
      if (info) {
        equations.set(info.tag, equations.has(info.tag) ? null : {
          tag: info.tag,
          tex: info.rawTex,
          cleanTex: info.cleanTex,
          position,
        });
      }
      return false;
    }
    return true;
  });
  return equations;
}

export function equationReferenceRanges(doc, equations = numberedEquations(doc)) {
  const references = [];
  if (!equations.size) return references;
  const eqRegex = /\\eqref\{\s*([^{}\s]+)\s*\}|(?:公式|式|[Ee]q\.?)\s*[（(]\s*([A-Za-z0-9._-]+)\s*[)）]/g;
  doc.descendants((node, position) => {
    if (node.type.spec.code || node.type.name === 'code_block') return false;
    if (!node.isTextblock) return;
    let text = '';
    let start = 0;
    const flush = () => {
      if (!text) return;
      eqRegex.lastIndex = 0;
      let match;
      while ((match = eqRegex.exec(text)) !== null) {
        const tag = (match[1] || match[2] || '').trim();
        const target = tag ? equations.get(tag) : null;
        if (target) {
          references.push({
            from: start + match.index,
            to: start + match.index + match[0].length,
            tag,
            target,
          });
        }
      }
      text = '';
    };
    node.forEach((child, offset) => {
      if (!child.isText || child.marks.some(mark => mark.type.spec.code || ['code', 'link'].includes(mark.type.name))) { flush(); return; }
      if (!text) start = position + 1 + offset;
      text += child.text;
    });
    flush();
    return false;
  });
  return references;
}

export function sectionReferencePlugin({ enabled = () => true, navigate }) {
  let cachedDoc;
  let decorations = DecorationSet.empty;
  let targets = new Map();
  let eqTargets = new Map();
  const rebuild = doc => {
    if (cachedDoc === doc) return;
    cachedDoc = doc;
    targets = numberedHeadings(doc);
    eqTargets = numberedEquations(doc);
    const decos = sectionReferenceRanges(doc, targets).map(reference => Decoration.inline(reference.from, reference.to, {
      nodeName: 'span', class: 'section-reference', 'data-section-reference': reference.number,
      role: 'link', tabindex: '0', title: '\u8df3\u8f6c\u5230 ' + reference.target.text,
    }));
    for (const eqRef of equationReferenceRanges(doc, eqTargets)) {
      decos.push(Decoration.inline(eqRef.from, eqRef.to, {
        nodeName: 'span',
        class: 'equation-reference',
        'data-equation-reference': eqRef.tag,
        role: 'link',
        tabindex: '0',
        title: `跳转到公式 (${eqRef.tag})`,
      }));
    }
    decorations = DecorationSet.create(doc, decos);
  };
  const follow = (view, event) => {
    if (!enabled()) return false;
    const eqLink = event.target.closest?.('[data-equation-reference]');
    if (eqLink && view.dom.contains(eqLink)) {
      rebuild(view.state.doc);
      const eqTarget = eqTargets.get(eqLink.dataset.equationReference);
      if (!eqTarget) return false;
      event.preventDefault();
      event.stopPropagation();
      navigate(eqTarget.position, { kind: 'equation', tag: eqTarget.tag });
      return true;
    }
    const link = event.target.closest?.('[data-section-reference]');
    if (!link || !view.dom.contains(link)) return false;
    rebuild(view.state.doc);
    const target = targets.get(link.dataset.sectionReference);
    if (!target) return false;
    event.preventDefault();
    event.stopPropagation();
    navigate(target.position, { kind: 'section', number: link.dataset.sectionReference });
    return true;
  };
  return new Plugin({ props: {
    decorations(state) { if (!enabled()) return DecorationSet.empty; rebuild(state.doc); return decorations; },
    handleDOMEvents: {
      pointerdown(view, event) { return event.button === 0 ? follow(view, event) : false; },
      click: follow,
      keydown(view, event) { return ['Enter', ' '].includes(event.key) ? follow(view, event) : false; },
    },
  } });
}
