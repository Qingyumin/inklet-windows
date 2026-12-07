// Pure CJK/Latin & Markdown Typography Formatter + Line Diff Engine for Inklet
// Zero side-effects; strictly preserves code fences, YAML frontmatter, math blocks, inline code, math spans, URLs, and Markdown links/images.

const CJK_RANGE = '\\u2e80-\\u2eff\\u2f00-\\u2fdf\\u3040-\\u30ff\\u3100-\\u312f\\u3200-\\u32ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff';
const RE_CJK_LATIN = new RegExp(`([${CJK_RANGE}])([A-Za-z0-9@&+=])`, 'g');
const RE_LATIN_CJK = new RegExp(`([A-Za-z0-9%~+])([${CJK_RANGE}])`, 'g');
const RE_CJK_PERCENT_CJK = new RegExp(`([0-9]%)(?=[${CJK_RANGE}])`, 'g');

function maskProtectedInlineSpans(line) {
  const tokens = [];
  const stash = match => {
    const token = `\uE000${tokens.length}\uE001`;
    tokens.push(match);
    return token;
  };
  let masked = line;
  // 1. Inline code spans (`...` or ``...``)
  masked = masked.replace(/(`+)([\s\S]*?)\1/g, stash);
  // 2. Inline math ($...$ or $$...$$)
  masked = masked.replace(/\$\$[^$\n]+\$\$|\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$/g, stash);
  // 3. Markdown images & links ![alt](url) or [text](url) — protect URL target while still formatting link label CJK spacing!
  masked = masked.replace(/(!?\[)([^\]]*)(\]\([^)\n]+\))/g, (_all, open, label, close) => {
    const formattedLabel = applyCjkSpacingPlain(label);
    return stash(`${open}${formattedLabel}${close}`);
  });
  // 4. Autolinks & bare URLs & HTML tags
  masked = masked.replace(/<https?:\/\/[^>\s]+>|https?:\/\/[^\s)>\]]+|<\/?[a-zA-Z][^>\n]*>/g, stash);
  return {
    masked,
    restore(str) {
      return str.replace(/\uE000(\d+)\uE001/g, (_m, idx) => tokens[Number(idx)] ?? '');
    },
  };
}

function applyCjkSpacingPlain(segment) {
  if (!segment) return segment;
  let out = segment;
  out = out.replace(RE_CJK_LATIN, '$1 $2');
  out = out.replace(RE_LATIN_CJK, '$1 $2');
  out = out.replace(RE_CJK_PERCENT_CJK, '$1 ');
  return out;
}

export function formatMarkdownTypography(source) {
  if (typeof source !== 'string' || !source) return { text: source || '', changed: false, lineChanges: 0 };
  const hasCrlf = source.includes('\r\n');
  const normalized = source.replace(/\r\n/g, '\n');
  const rawLines = normalized.split('\n');
  const outLines = [];

  let inYaml = false;
  let inFence = false;
  let fenceMarker = '';
  let inMathBlock = false;
  let consecutiveBlanks = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];

    // YAML Frontmatter on line 0
    if (i === 0 && line.trim() === '---') {
      inYaml = true;
      outLines.push(line);
      continue;
    }
    if (inYaml) {
      outLines.push(line);
      if (line.trim() === '---' || line.trim() === '...') inYaml = false;
      continue;
    }

    // Code Fences (``` or ~~~)
    const fenceMatch = line.match(/^(\s*)(`{3,}|~{3,})/);
    if (fenceMatch) {
      const markerChar = fenceMatch[2][0];
      const markerLen = fenceMatch[2].length;
      if (!inFence) {
        inFence = true;
        fenceMarker = markerChar.repeat(markerLen);
        consecutiveBlanks = 0;
        outLines.push(line);
        continue;
      } else if (line.trimStart().startsWith(fenceMarker) && /^[`~]+\s*$/.test(line.trim())) {
        inFence = false;
        fenceMarker = '';
        consecutiveBlanks = 0;
        outLines.push(line);
        continue;
      }
    }
    if (inFence) {
      outLines.push(line);
      continue;
    }

    // Display Math Block ($$ ... $$)
    if (/^\s*\$\$\s*$/.test(line)) {
      inMathBlock = !inMathBlock;
      consecutiveBlanks = 0;
      outLines.push(line.trim());
      continue;
    }
    if (inMathBlock) {
      outLines.push(line);
      continue;
    }

    // Blank line normalization (collapse 3+ blank lines to at most 2)
    if (/^\s*$/.test(line)) {
      consecutiveBlanks++;
      if (consecutiveBlanks <= 2) outLines.push('');
      continue;
    }
    consecutiveBlanks = 0;

    // Markdown Table Row — preserve pipe structure, trim trailing whitespace, apply CJK spacing per cell safely
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) {
        outLines.push(line.trimEnd());
        continue;
      }
      const { masked, restore } = maskProtectedInlineSpans(line.trimEnd());
      outLines.push(restore(applyCjkSpacingPlain(masked)));
      continue;
    }

    // Preserve Markdown intentional hard line-break (two trailing spaces) if present, else trim trailing spaces
    const hasHardBreak = /[^\s] {2}$/.test(line);
    let working = hasHardBreak ? line.replace(/\s+$/, '  ') : line.replace(/[ \t]+$/, '');

    // Normalize ATX Heading missing space: e.g. `##标题` -> `## 标题` (skip `#tag` when no CJK or if inside sentence, only line-start 1-6 `#` not followed by `#`)
    working = working.replace(/^(\s*#{1,6})([^\s#])/, '$1 $2');

    // Normalize unordered list / blockquote marker spacing gently (`-文字` -> `- 文字` when followed by CJK)
    working = working.replace(new RegExp(`^(\\s*[-*+])([${CJK_RANGE}])`), '$1 $2');

    const { masked, restore } = maskProtectedInlineSpans(working);
    const spaced = applyCjkSpacingPlain(masked);
    outLines.push(restore(spaced));
  }

  const joined = outLines.join(hasCrlf ? '\r\n' : '\n');
  let lineChanges = 0;
  const compareA = normalized.split('\n');
  const compareB = outLines;
  const maxLen = Math.max(compareA.length, compareB.length);
  for (let i = 0; i < maxLen; i++) {
    if (compareA[i] !== compareB[i]) lineChanges++;
  }
  return {
    text: joined,
    changed: joined !== source,
    lineChanges,
  };
}

// Fast Myers/LCS bounded line diff for Local Snapshot Time Machine preview
export function computeLineDiff(oldText, newText, contextLines = 3) {
  const a = String(oldText || '').replace(/\r\n/g, '\n').split('\n');
  const b = String(newText || '').replace(/\r\n/g, '\n').split('\n');

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const ops = [];
  for (let i = 0; i < prefix; i++) ops.push({ type: 'equal', lineOld: i + 1, lineNew: i + 1, text: a[i] });

  if (midA.length * midB.length <= 250000) {
    const n = midA.length;
    const m = midB.length;
    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = midA[i] === midB[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        ops.push({ type: 'equal', lineOld: prefix + i + 1, lineNew: prefix + j + 1, text: midA[i] });
        i++; j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ type: 'remove', lineOld: prefix + i + 1, lineNew: null, text: midA[i] });
        i++;
      } else {
        ops.push({ type: 'add', lineOld: null, lineNew: prefix + j + 1, text: midB[j] });
        j++;
      }
    }
    while (i < n) { ops.push({ type: 'remove', lineOld: prefix + i + 1, lineNew: null, text: midA[i] }); i++; }
    while (j < m) { ops.push({ type: 'add', lineOld: null, lineNew: prefix + j + 1, text: midB[j] }); j++; }
  } else {
    for (let i = 0; i < midA.length; i++) ops.push({ type: 'remove', lineOld: prefix + i + 1, lineNew: null, text: midA[i] });
    for (let j = 0; j < midB.length; j++) ops.push({ type: 'add', lineOld: null, lineNew: prefix + j + 1, text: midB[j] });
  }

  const startSuffixA = a.length - suffix;
  const startSuffixB = b.length - suffix;
  for (let k = 0; k < suffix; k++) {
    ops.push({ type: 'equal', lineOld: startSuffixA + k + 1, lineNew: startSuffixB + k + 1, text: a[startSuffixA + k] });
  }

  let added = 0;
  let removed = 0;
  const keep = new Uint8Array(ops.length);
  for (let idx = 0; idx < ops.length; idx++) {
    if (ops[idx].type !== 'equal') {
      if (ops[idx].type === 'add') added++;
      if (ops[idx].type === 'remove') removed++;
      const start = Math.max(0, idx - contextLines);
      const end = Math.min(ops.length - 1, idx + contextLines);
      for (let c = start; c <= end; c++) keep[c] = 1;
    }
  }

  const hunks = [];
  let lastKept = -1;
  for (let idx = 0; idx < ops.length; idx++) {
    if (!keep[idx]) continue;
    if (lastKept !== -1 && idx - lastKept > 1) {
      hunks.push({ type: 'skip', skipped: idx - lastKept - 1 });
    }
    hunks.push(ops[idx]);
    lastKept = idx;
  }

  return { added, removed, identical: added === 0 && removed === 0, rows: hunks };
}
