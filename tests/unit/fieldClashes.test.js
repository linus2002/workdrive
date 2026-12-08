import { describe, it, expect } from 'vitest';
import { fieldClashes } from '../../src/data/sync/core.js';

const quiet = new Set(['modifiedAt']);
const base = { id: 'f', name: 'Plan.txt', description: '', labels: ['a'], modifiedAt: 1 };

describe('fieldClashes', () => {
  it('both changed the same field to different values', () => {
    expect(fieldClashes(base, { ...base, name: 'Mine.txt', modifiedAt: 2 }, { ...base, name: 'Theirs.txt', modifiedAt: 3 }, quiet)).toEqual(['name']);
  });
  it('different fields, or the same new value, are no clash', () => {
    expect(fieldClashes(base, { ...base, name: 'Mine.txt' }, { ...base, description: 'x' }, quiet)).toEqual([]);
    expect(fieldClashes(base, { ...base, name: 'Same.txt' }, { ...base, name: 'Same.txt' }, quiet)).toEqual([]);
  });
  it('bookkeeping fields and rebuilt-but-equal values are ignored', () => {
    expect(fieldClashes(base, { ...base, modifiedAt: 2 }, { ...base, modifiedAt: 3 }, quiet)).toEqual([]);
    expect(fieldClashes(base, { ...base, labels: ['a'] }, { ...base, labels: ['b'] }, quiet)).toEqual([]);
  });
  it('a field one side removed counts', () => {
    const o = { ...base }; delete o.description;
    expect(fieldClashes(base, o, { ...base, description: 'theirs' }, quiet)).toEqual(['description']);
  });
  it('nothing to compare', () => {
    expect(fieldClashes(undefined, base, base)).toEqual([]);
    expect(fieldClashes(base, base, { ...base, name: 'x' })).toEqual([]);
  });
});
