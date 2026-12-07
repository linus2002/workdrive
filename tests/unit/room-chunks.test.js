import { describe, it, expect } from 'vitest';
import { chunkSize, CHUNK_OPS, CHUNK_BYTES } from '../../src/data/sync/room';

describe('sending big edits in batches', () => {
  it('splits by number of changes', () => {
    const ops = Array.from({ length: 10000 }, (_, i) => ({ t: 'cell', r: i, c: 0, v: 'x' }));
    expect(chunkSize(ops)).toBe(CHUNK_OPS);
    expect(chunkSize(ops.slice(0, 10))).toBe(10);
  });
  it('splits by size, but always sends at least one change', () => {
    const fat = { t: 'put', html: 'x'.repeat(CHUNK_BYTES) };
    expect(chunkSize([fat, fat, fat])).toBe(1);
    expect(chunkSize([{ t: 'a' }, fat, fat])).toBe(1);
    expect(chunkSize([])).toBe(0);
  });
});
