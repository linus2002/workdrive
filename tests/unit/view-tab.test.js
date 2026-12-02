import { describe, it, expect } from 'vitest';
import { newSheet, normalizeBook } from '../../src/sheet/workbook';
import { pageSetup } from '../../src/sheet/layout';
import { paginate, zoomToFit, captureView, applyViewToSheet, navItems } from '../../src/sheet/views';

const ps = (print = {}) => pageSetup({ print });
const px = (n) => () => n;

describe('paginate', () => {
  it('splits rows and columns into pages, numbered down then over', () => {
    // Letter portrait, normal margins: 7.1in × 9.5in printable = 681.6 × 912 px.
    const L = paginate({ area: { r1: 0, c1: 0, r2: 99, c2: 19 }, colSize: px(72), rowSize: px(21), ps: ps() });
    expect(L.k).toBe(1);
    expect(L.cols).toEqual([[0, 8], [9, 17], [18, 19]]); // 9 columns of 72px fit in 681.6px
    expect(L.rows).toEqual([[0, 42], [43, 85], [86, 99]]); // 43 rows of 21px fit in 912px
    expect(L.pages.map((p) => p.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(L.pages[1]).toMatchObject({ r1: 43, c1: 0 }); // page 2 is below page 1
    expect(L.pages[3]).toMatchObject({ r1: 0, c1: 9 });
  });
  it('honours manual breaks and Scale to Fit', () => {
    const L = paginate({ area: { r1: 0, c1: 0, r2: 9, c2: 2 }, colSize: px(72), rowSize: px(21), ps: ps({ rowBreaks: [5] }) });
    expect(L.rows).toEqual([[0, 4], [5, 9]]);
    const fit = paginate({ area: { r1: 0, c1: 0, r2: 99, c2: 19 }, colSize: px(72), rowSize: px(21), ps: ps({ fitW: 1, fitH: 1 }) });
    expect(fit.pages).toHaveLength(1);
    expect(fit.k).toBeLessThan(1);
  });
  it('treats hidden (zero-size) rows as taking no room', () => {
    const L = paginate({ area: { r1: 0, c1: 0, r2: 99, c2: 0 }, colSize: px(72), rowSize: (r) => (r % 2 ? 0 : 21), ps: ps() });
    expect(L.rows).toHaveLength(2);
  });
});

describe('zoom to selection', () => {
  it('fits the block in the window and clamps to 10%–400%', () => {
    expect(zoomToFit(500, 200, 1000, 600)).toBeCloseTo(1.99, 2);
    expect(zoomToFit(50, 20, 1000, 600)).toBe(4);
    expect(zoomToFit(100000, 100000, 1000, 600)).toBe(0.1);
  });
});

describe('custom views', () => {
  it('captures and restores window, hidden rows and print settings', () => {
    const s = { ...newSheet('Sales', [['a']]), hiddenRows: [3], freeze: { r: 1, c: 0 }, print: { orient: 'landscape' }, grid: false };
    const v = captureView(s, { zoom: 1.5, viewMode: 'pbreak', act: { r: 2, c: 1 }, foc: { r: 2, c: 1 }, showFormulas: false, headings: true, formulaBar: true }, { name: 'Wide' });
    expect(v).toMatchObject({ name: 'Wide', sheet: 'Sales', zoom: 1.5, viewMode: 'pbreak', grid: false, hidden: { rows: [3] }, print: { orient: 'landscape' } });
    const t = { ...newSheet('Sales', [['a']]) };
    applyViewToSheet(t, v);
    expect(t).toMatchObject({ hiddenRows: [3], freeze: { r: 1, c: 0 }, grid: false, print: { orient: 'landscape' } });
    const lean = captureView(s, { zoom: 1 }, { name: 'x', hidden: false, print: false });
    expect(lean.hidden).toBeUndefined(); expect(lean.print).toBeUndefined();
  });
  it('custom views survive normalizeBook', () => {
    const b = normalizeBook({ sheets: [newSheet('S')], views: [{ id: 'v', name: 'A', sheet: 'S', zoom: 1 }] });
    expect(b.views).toHaveLength(1);
  });
});

describe('navigation items', () => {
  it('lists tables, objects and named ranges of a sheet', () => {
    const b = normalizeBook({
      sheets: [{ ...newSheet('Sheet1'), filter: { r1: 0, c1: 0, r2: 5, c2: 2, hide: {} }, objects: [{ id: 'a', type: 'chart' }, { id: 'b', type: 'image' }, { id: 'c', type: 'image', name: 'Logo' }] }],
      names: { TOTAL: { name: 'Total', ref: 'Sheet1!$B$7' }, OTHER: { name: 'Other', ref: "'Q1 Data'!$A$1" } },
    });
    const items = navItems(b, 0, (n) => n.ref.split('!')[0].replace(/'/g, ''));
    expect(items.map((x) => x.label)).toEqual(['Table', 'Chart 1', 'Picture 1', 'Logo', 'Total']);
  });
});
