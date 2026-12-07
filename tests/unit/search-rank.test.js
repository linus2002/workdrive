import { describe, it, expect } from 'vitest';
import { searchItems } from '../../src/components/layout/SearchBar';

const f = (id, name, o = {}) => ({ id, name, type: 'file', ext: name.split('.').pop(), space: 'my', ownerId: 'me', parentId: null, trashed: false, sharedWith: [], modifiedAt: o.at || 0, ...o });
const state = (items) => ({ meId: 'me', users: [{ id: 'me', name: 'Ana Cruz' }], teams: [], org: { labels: [], dataTemplates: [], policies: {} }, settings: {}, items: Object.fromEntries(items.map((i) => [i.id, i])) });

describe('search ranking', () => {
  it('finds words in any order, and ranks exact names first', () => {
    const s = state([f('a', 'Budget 2026.xlsx', { at: 1 }), f('b', '2026 budget.xlsx', { at: 2 }), f('c', 'Old budget notes.docx', { at: 9 }), f('d', 'Unrelated.pdf', { at: 10 })]);
    expect(searchItems(s, '2026 budget').map((i) => i.id)).toEqual(['b', 'a']);
    expect(searchItems(s, 'budget').map((i) => i.id)[0]).toBe('a'); // starts with "budget" beats a newer file that only contains it
  });
});
