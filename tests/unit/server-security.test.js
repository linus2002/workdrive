import { describe, it, expect } from 'vitest';
import { diffState, delMeta } from '../../src/data/sync/core.js';

const item = (o = {}) => ({ id: 'f1', type: 'file', name: 'a.txt', parentId: null, trashed: true, trashedAt: 5, version: 1, ...o });

describe('deleting for good carries what the browser last saw', () => {
  it('a delete sends a check of the item as it was', () => {
    const before = { items: { f1: item() } };
    const ops = diffState(before, { items: {} });
    const del = ops.find((o) => o.op === 'del');
    expect(del.meta).toBe(delMeta(item()));
  });

  it('the check ignores field order but sees a restore, a rename or a new version', () => {
    const a = item();
    const reordered = Object.fromEntries(Object.entries(a).reverse());
    expect(delMeta(reordered)).toBe(delMeta(a));
    expect(delMeta(item({ trashed: false, trashedAt: null }))).not.toBe(delMeta(a));
    expect(delMeta(item({ name: 'b.txt' }))).not.toBe(delMeta(a));
    expect(delMeta(item({ version: 2 }))).not.toBe(delMeta(a));
  });
});
