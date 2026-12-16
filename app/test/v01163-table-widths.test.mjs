import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseDocument } from '../src/markdown.js';
import { tableColumnWidths } from '../src/table-layout.js';
import { TableViewport } from '../src/table-viewport.js';

function createMockColgroupAndTable(colCount) {
  const cols = Array.from({ length: colCount }, () => ({ style: { width: '' } }));
  const colgroup = { children: cols };
  const table = {
    style: { width: '', minWidth: '' },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  return { cols, colgroup, table };
}

test('v0.11.63 P0: TableViewport.fitColumns restores colgroup and table widths when ProseMirror TableView.update() clears inline styles on same-node click/selection updates', () => {
  const wo02235TableMd = [
    '| 序号 | 占位符参数名 | 含义 | 取值来源与精度格式化口径 |',
    '| --- | --- | --- | --- |',
    '| 1 | `{component_code}` | 组件物料编码 | 生产订单组件行 `material_code` |',
    '| 2 | `{batch_code}` | 批次号 | 本次发料行 `batch_code`；无批次管理时填 `-` |',
    '| 3 | `{input_qty}` | 本次申请过账数量（录入单位） | 请求参数 `post_qty`，保留有效小数位（去尾零，最大 6 位） |',
    '| 4 | `{entry_uom_code}` | 录入单位编码 | 请求参数 `entry_uom_code` |',
    '| 5 | `{converted_base_qty}` | 按标准换算比例折算且向上舍入后的基本单位数量 | Step 1B 计算出的 `converted_base_qty`，按基本单位精度格式化 |',
    '| 6 | `{base_uom_code}` | 组件基本计量单位编码 | 物料主数据基本单位 `base_uom_code` |',
    '| 7 | `{available_base_qty}` | 批次/库位当前可用基本单位库存量 | 库存快照 `unrestricted_qty - reserved_other_qty`，按基本单位精度格式化 |',
    '| 8 | `{shortage_base_qty}` | 基本单位缺口数量 | `converted_base_qty - available_base_qty`，按基本单位精度格式化 |',
  ].join('\n');

  const parsed = parseDocument(wo02235TableMd);
  const tableNode = parsed.doc.firstChild;
  assert.equal(tableNode.type.name, 'table');

  const containerWidth = 860;
  const fontSize = 14;
  const expectedWidths = tableColumnWidths(tableNode, containerWidth, fontSize);
  assert.equal(expectedWidths.length, 4);
  // Uneven smart distribution: column 0 ("序号") is narrow, column 3 ("取值来源与精度格式化口径") is wide (> 40% of total)
  assert.ok(expectedWidths[0] < 110, `Expected col 0 narrow (<110px), got ${expectedWidths[0]}`);
  assert.ok(expectedWidths[3] > expectedWidths[0] * 3.5, `Expected col 3 much wider than col 0 (${expectedWidths[3]} vs ${expectedWidths[0]})`);
  const expectedTotal = expectedWidths.reduce((s, w) => s + w, 0);

  const prevWindow = globalThis.window;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevRO = globalThis.ResizeObserver;
  const prevIO = globalThis.IntersectionObserver;

  globalThis.getComputedStyle = () => ({ fontSize: `${fontSize}px` });
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };

  try {
    const fakeContainer = {
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect: () => ({ top: 0, bottom: 800, width: containerWidth, height: 800 }),
    };
    const fakeEditor = {
      container: fakeContainer,
      view: {
        dom: { clientWidth: containerWidth, children: [] },
        state: { plugins: [], selection: { anchor: 1, head: 1 } },
      },
      parsed,
    };

    const viewport = new TableViewport(fakeEditor);
    const { cols, colgroup, table } = createMockColgroupAndTable(4);
    const dom = {
      clientWidth: containerWidth,
      scrollWidth: containerWidth,
      scrollLeft: 0,
      isConnected: true,
      dataset: {},
      style: { setProperty() {}, removeProperty() {} },
      classList: { add() {}, remove() {}, toggle() {} },
      getBoundingClientRect: () => ({ top: 40, bottom: 360, width: containerWidth, height: 320 }),
    };

    const item = {
      node: tableNode,
      active: true,
      dom,
      tableView: { colgroup, table },
    };

    // 1. Initial mount fits smart column widths
    viewport.fitColumns(item, true, true);
    assert.deepEqual(
      cols.map(c => c.style.width),
      expectedWidths.map(w => `${w}px`),
      'Initial mount writes uneven smart pixel widths to every <col>',
    );
    assert.equal(table.style.width, `${expectedTotal}px`);
    assert.equal(table.style.minWidth, `${expectedTotal}px`);

    // 2. Simulate clicking inside a table cell: ProseMirror's TableView.update(sameNode) runs updateColumnsOnResize(),
    // which wipes every <col style="width"> to "" and clears table.style.width when cell.attrs.colwidth is null.
    for (const col of cols) col.style.width = '';
    table.style.width = '';
    table.style.minWidth = '320px';

    assert.equal(
      viewport.hasColumnDomSynced(item, expectedWidths, expectedTotal),
      false,
      'hasColumnDomSynced detects wiped <col> inline widths immediately',
    );

    // Even when fitColumns is called with force=false AND same node/width/fontSize AND identical lastColWidthSig,
    // it MUST detect the DOM desync and restore exact smart widths!
    viewport.fitColumns(item, false, true);
    assert.deepEqual(
      cols.map(c => c.style.width),
      expectedWidths.map(w => `${w}px`),
      'fitColumns(item, false) restores exact <col> widths after TableView.update() wipes them',
    );
    assert.equal(table.style.width, `${expectedTotal}px`);
    assert.equal(table.style.minWidth, `${expectedTotal}px`);

    // 3. Simulate typing inside a cell (!sameDocNode) where smart column widths happen to have the exact same widthSig:
    const editedMd = wo02235TableMd.replace('`material_code`', '`item_code`');
    const editedTableNode = parseDocument(editedMd).doc.firstChild;
    const editedWidths = tableColumnWidths(editedTableNode, containerWidth, fontSize);
    const editedTotal = editedWidths.reduce((s, w) => s + w, 0);

    item.node = editedTableNode;
    for (const col of cols) col.style.width = '';
    table.style.width = '';
    table.style.minWidth = '320px';

    viewport.fitColumns(item, true, true);
    assert.deepEqual(
      cols.map(c => c.style.width),
      editedWidths.map(w => `${w}px`),
      'fitColumns(item, true) re-applies <col> widths on edited table node even when widthSig matches previous signature',
    );
    assert.equal(table.style.width, `${editedTotal}px`);
    assert.equal(table.style.minWidth, `${editedTotal}px`);
  } finally {
    globalThis.window = prevWindow;
    globalThis.getComputedStyle = prevGetComputedStyle;
    globalThis.ResizeObserver = prevRO;
    globalThis.IntersectionObserver = prevIO;
  }
});

test('v0.11.63 source contract: TableViewport.create().update forces fitColumns after same-node TableView.update() and checks hasColumnDomSynced', async () => {
  const viewportSrc = await readFile(new URL('../src/table-viewport.js', import.meta.url), 'utf8');
  assert.match(viewportSrc, /hasColumnDomSynced\s*\(\s*item\s*,\s*widths\s*,\s*total\s*\)/);
  assert.match(viewportSrc, /const updatedSame = tableView\.update\(next\);\s*if \(updatedSame\) \{\s*this\.fitColumns\(item,\s*true\);/);
});
