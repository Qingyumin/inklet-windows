import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  TABLE_SECONDARY_ACTION_CATALOG,
  updateRecentTableSecondaryActions,
  computeTableToolbarPlacement,
} from '../src/markdown.js';

test('v0.11.50 P1-1: updateRecentTableSecondaryActions deduplicates, promotes latest action, filters unknown actions, and caps at 3', () => {
  assert.ok(TABLE_SECONDARY_ACTION_CATALOG['table-format-numbers'], 'table-format-numbers registered');
  assert.ok(TABLE_SECONDARY_ACTION_CATALOG['table-dedup-column'], 'table-dedup-column registered');
  assert.ok(TABLE_SECONDARY_ACTION_CATALOG['table-transpose'], 'table-transpose registered');

  let recent = updateRecentTableSecondaryActions([], 'table-format-numbers', 3);
  assert.deepEqual(recent, ['table-format-numbers']);

  recent = updateRecentTableSecondaryActions(recent, 'table-dedup-column', 3);
  assert.deepEqual(recent, ['table-dedup-column', 'table-format-numbers']);

  recent = updateRecentTableSecondaryActions(recent, 'table-transpose', 3);
  assert.deepEqual(recent, ['table-transpose', 'table-dedup-column', 'table-format-numbers']);

  // Promoting an already-present item moves it to index 0 without growing past 3
  recent = updateRecentTableSecondaryActions(recent, 'table-format-numbers', 3);
  assert.deepEqual(recent, ['table-format-numbers', 'table-transpose', 'table-dedup-column']);

  // Adding a 4th distinct item drops the oldest
  recent = updateRecentTableSecondaryActions(recent, 'table-number-column', 3);
  assert.deepEqual(recent, ['table-number-column', 'table-format-numbers', 'table-transpose']);

  // Primary bar actions or unknown names are ignored cleanly
  const unchanged = updateRecentTableSecondaryActions(recent, 'row-add', 3);
  assert.deepEqual(unchanged, ['table-number-column', 'table-format-numbers', 'table-transpose']);
});

test('v0.11.50 P0 & P1-2: computeTableToolbarPlacement handles above/below/docked-top, search avoidance, sticky header clearance, and compact narrow-pane mode', () => {
  // 1. Standard reading pane with space above table -> dockMode = 'above', stickyClearancePx = 0
  const above = computeTableToolbarPlacement({
    paneRect: { left: 280, top: 56, right: 1440, bottom: 860, width: 1160 },
    tableRect: { left: 340, top: 200, right: 1100, bottom: 520, width: 760 },
    searchRect: null,
    viewportWidth: 1440,
    viewportHeight: 900,
    barWidth: 520,
    barHeight: 36,
  });
  assert.equal(above.dockMode, 'above');
  assert.equal(above.compact, false);
  assert.equal(above.stickyClearancePx, 0);
  assert.ok(above.left >= 292 && above.left + 520 <= 1424);

  // 2. Tall table spanning top and bottom of viewport -> dockMode = 'docked-top', stickyClearancePx > 0, avoids search panel
  const dockedWithSearch = computeTableToolbarPlacement({
    paneRect: { left: 280, top: 56, right: 1440, bottom: 860, width: 1160 },
    tableRect: { left: 340, top: 10, right: 1180, bottom: 1200, width: 840 },
    searchRect: { left: 900, top: 64, right: 1410, bottom: 118, height: 54 },
    viewportWidth: 1440,
    viewportHeight: 900,
    barWidth: 520,
    barHeight: 36,
  });
  assert.equal(dockedWithSearch.dockMode, 'docked-top');
  assert.equal(dockedWithSearch.top, 124); // searchRect.bottom (118) + 6
  assert.ok(dockedWithSearch.stickyClearancePx >= 100, 'stickyClearancePx reserves space for search panel + docked toolbar');

  // 3. Narrow split-view pane (width < 620px) -> compact = true and clamped inside pane
  const compactSplit = computeTableToolbarPlacement({
    paneRect: { left: 520, top: 56, right: 1020, bottom: 860, width: 500 },
    tableRect: { left: 536, top: 180, right: 1000, bottom: 420, width: 464 },
    searchRect: null,
    viewportWidth: 1024,
    viewportHeight: 768,
    barWidth: 440,
    barHeight: 32,
  });
  assert.equal(compactSplit.compact, true);
  assert.ok(compactSplit.left >= 532);
  assert.ok(compactSplit.left + 440 <= 1012);
});

test('v0.11.50 Source bundle & contract audit: release note 0.11.50 (16..26 chars), AutoUpdater 0.11.50, and table toolbar features', async () => {
  const [inkletJs, inkletCss, tableViewportJs, autoUpdaterCs] = await Promise.all([
    readFile(new URL('../src/inklet.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/inklet.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/table-viewport.js', import.meta.url), 'utf8'),
    readFile(new URL('../../native/AutoUpdater.cs', import.meta.url), 'utf8'),
  ]);

  const m = /\['0\.11\.50',\s*'([^']+)',\s*'2026-12-11'\]/.exec(inkletJs);
  assert.ok(m, '0.11.50 release note present');
  assert.ok(m[1].length >= 16 && m[1].length <= 26, `0.11.50 summary "${m[1]}" length ${m[1].length} within 16..26`);

  assert.match(inkletJs, /table-more-recent-section/);
  assert.match(inkletJs, /recordRecentTableSecondaryAction/);
  assert.match(inkletJs, /computeTableToolbarPlacement/);
  assert.match(inkletCss, /--table-sticky-clearance/);
  assert.match(inkletCss, /#table-tools\[data-compact="true"\]/);
  assert.match(tableViewportJs, /dataset\.stickyClearance/);
  assert.match(autoUpdaterCs, /CurrentAppVersion = "0\.11\.\d+"/);
});
