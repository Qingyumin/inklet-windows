export function fuzzyMatchScore(query, candidateText) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return 1;
  const target = String(candidateText || '').toLowerCase();
  if (!target) return -1;
  if (target === q) return 1000;
  if (target.startsWith(q)) return 650 - Math.min(80, target.length);
  const directIdx = target.indexOf(q);
  if (directIdx >= 0) {
    const boundaryBonus = directIdx === 0 || /[\s\-_/:·#]/.test(target[directIdx - 1]) ? 120 : 0;
    return 420 + boundaryBonus - Math.min(120, directIdx * 3);
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    let total = 0;
    for (const token of tokens) {
      const sub = fuzzyMatchScore(token, target);
      if (sub < 0) return -1;
      total += sub;
    }
    return Math.round(total / tokens.length);
  }
  let qIdx = 0;
  let score = 120;
  let consecutive = 0;
  for (let i = 0; i < target.length && qIdx < q.length; i++) {
    if (target[i] === q[qIdx]) {
      qIdx++;
      consecutive++;
      score += 18 + consecutive * 10;
      if (i === 0 || /[\s\-_/:·#]/.test(target[i - 1])) score += 22;
    } else {
      consecutive = 0;
      score -= 1;
    }
  }
  return qIdx === q.length ? Math.max(10, score) : -1;
}

export function rankCommandPaletteItems(items, rawQuery = '', recentIds = []) {
  const trimmed = String(rawQuery || '').trim();
  const headingOnly = trimmed.startsWith('#');
  const markOnly = trimmed.startsWith('@');
  const query = (headingOnly || markOnly) ? trimmed.slice(1).trim() : trimmed;
  const recentOrder = new Map();
  if (Array.isArray(recentIds)) {
    recentIds.forEach((id, idx) => {
      if (!recentOrder.has(id)) recentOrder.set(id, idx);
    });
  }

  const scored = [];
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (!item) continue;
    if (headingOnly && item.category !== '大纲跳转') continue;
    if (markOnly && item.category !== '标记跳转' && item.category !== '大纲跳转') continue;
    if (!headingOnly && !markOnly && !query && (item.category === '大纲跳转' || item.category === '标记跳转')) continue;

    if (!query) {
      const recencyIdx = recentOrder.has(item.id) ? recentOrder.get(item.id) : -1;
      const recencyBoost = recencyIdx >= 0 ? 500 - recencyIdx * 20 : 0;
      const markBoost = markOnly && item.category === '标记跳转' ? 120 : 0;
      const headingPenalty = !headingOnly && !markOnly && (item.category === '大纲跳转' || item.category === '标记跳转') ? -40 : 0;
      scored.push({ item, score: 100 + recencyBoost + markBoost + headingPenalty, index });
      continue;
    }

    const labelScore = fuzzyMatchScore(query, item.label);
    const categoryScore = fuzzyMatchScore(query, item.category);
    const keywordScore = fuzzyMatchScore(query, item.keywords || '');
    const descScore = fuzzyMatchScore(query, item.desc || '');
    const best = Math.max(
      labelScore >= 0 ? labelScore * 1.35 : -1,
      keywordScore >= 0 ? keywordScore * 1.1 : -1,
      categoryScore >= 0 ? categoryScore * 0.95 : -1,
      descScore >= 0 ? descScore * 0.85 : -1
    );
    if (best < 0) continue;
    const recencyBonus = recentOrder.has(item.id) ? Math.max(8, 36 - recentOrder.get(item.id) * 4) : 0;
    const prefixBonus = markOnly && item.category === '标记跳转' ? 120 : 0;
    scored.push({ item, score: best + recencyBonus + prefixBonus, index });
  }

  scored.sort((a, b) => (b.score - a.score) || (a.index - b.index));
  return scored.map(entry => entry.item);
}
