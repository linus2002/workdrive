import { describe, it, expect } from 'vitest';
import { writableFolders, trashedForMe } from '../../src/store/selectors';

const f = (id, o = {}) => ({ id, type: 'folder', name: id, parentId: null, space: 'my', ownerId: 'me', trashed: false, sharedWith: [], ...o });
const state = (items, extra = {}) => ({
  meId: 'me', users: [], org: { policies: {} },
  teams: [{ id: 't1', name: 'Finance', members: [{ userId: 'me', role: 'editor' }] }, { id: 't2', name: 'HR', members: [{ userId: 'me', role: 'viewer' }] }],
  items: Object.fromEntries(items.map((i) => [i.id, i])), ...extra,
});

describe('folder pickers', () => {
  it('list my folders, editable team folders and folders shared with me as editor', () => {
    const s = state([
      f('Mine'), f('Sub', { parentId: 'Mine' }),
      f('BoRoot', { ownerId: 'bo' }), // Bo's own folder, not shared: not listed
      f('BoShared', { ownerId: 'bo', sharedWith: [{ userId: 'me', role: 'editor' }] }), f('BoInner', { ownerId: 'bo', parentId: 'BoShared' }),
      f('BoView', { ownerId: 'bo', sharedWith: [{ userId: 'me', role: 'viewer' }] }),
      f('Budget', { space: 't1', ownerId: 'x' }), f('Policies', { space: 't2', ownerId: 'x' }),
    ]);
    const paths = writableFolders(s).map((o) => o.path);
    expect(paths).toEqual(['My Folders', 'My Folders / Mine', 'My Folders / Mine / Sub', 'Finance', 'Finance / Budget', 'Shared with me / BoShared', 'Shared with me / BoShared / BoInner']);
    const shared = writableFolders(s).find((o) => o.id === 'BoShared');
    expect(shared.space).toBe('my');
  });
  it('stays fast with many folders', () => {
    const items = [];
    for (let i = 0; i < 3000; i++) items.push(f(`d${i}`, { parentId: i ? `d${Math.floor(i / 3)}` : null }));
    const t0 = performance.now();
    expect(writableFolders(state(items)).length).toBe(3002); // + My Folders and the Finance team root
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe('Trash', () => {
  it('team folder items deleted by a teammate show for team editors, not viewers', () => {
    const s = state([
      { ...f('a.pdf', { type: 'file', space: 't1', ownerId: 'bo' }), trashed: true, trashedBy: 'bo' },
      { ...f('b.pdf', { type: 'file', space: 't2', ownerId: 'bo' }), trashed: true, trashedBy: 'bo' },
      { ...f('mine.pdf', { type: 'file' }), trashed: true, trashedBy: 'me' },
      { ...f('bos.pdf', { type: 'file', ownerId: 'bo', sharedWith: [{ userId: 'me', role: 'editor' }] }), trashed: true, trashedBy: 'bo' },
    ]);
    expect(trashedForMe(s).map((i) => i.id).sort()).toEqual(['a.pdf', 'mine.pdf']);
  });
});
