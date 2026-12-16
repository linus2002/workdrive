// Audit 5 D2: who counts as able to open an item when assigning a task, asking for approval or @mentioning, and the
// "share as Viewer" step of the task and approval dialogs (never lowers anyone's access).
import { describe, it, expect } from 'vitest';
import { peopleWithAccess, accessOf } from '../../src/store/selectors';
import { shareAsViewer } from '../../src/components/dialogs/ProductivityDialogs';

const users = [
  { id: 'ann', name: 'Ann', email: 'ann@acme.com', role: 'Member' },
  { id: 'tom', name: 'Tom', email: 'tom@acme.com', role: 'Member' },
  { id: 'eve', name: 'Eve', email: 'eve@partner.com', role: 'Guest' },
  { id: 'zed', name: 'Zed', email: 'zed@acme.com', role: 'Member' },
  { id: 'old', name: 'Old', email: 'old@acme.com', role: 'Member' },
];
const state = () => ({
  meId: 'tom',
  users,
  org: { domain: 'acme.com', policies: {} },
  teams: [{ id: 't1', name: 'T', members: [{ userId: 'tom', role: 'Admin' }, { userId: 'ann', role: 'Viewer' }] }],
  items: {
    sub: { id: 'sub', type: 'folder', name: 'Sub', space: 't1', parentId: null, ownerId: 'tom', sharedWith: [{ userId: 'eve', role: 'editor' }] },
    f: { id: 'f', type: 'file', name: 'Plan.txt', space: 't1', parentId: 'sub', ownerId: 'tom', sharedWith: [{ userId: 'old', role: 'viewer', expires: Date.now() - 1000 }] },
    top: { id: 'top', type: 'folder', name: 'Ann’s', space: 'my', parentId: null, ownerId: 'ann', sharedWith: [{ userId: 'tom', role: 'editor' }] },
    up: { id: 'up', type: 'file', name: 'Upload.txt', space: 'my', parentId: 'top', ownerId: 'tom', sharedWith: [] },
  },
});
const ids = (list) => list.map((u) => u.id).sort();

describe('peopleWithAccess (D2)', () => {
  it('team items: members plus people a folder above (or the item) is shared with; expired shares grant nothing', () => {
    expect(ids(peopleWithAccess(state(), state().items.f))).toEqual(['ann', 'eve', 'tom']);
  });
  it('My Folders items: the owner of the drive counts, as well as the item’s owner and sharees', () => {
    expect(ids(peopleWithAccess(state(), state().items.up))).toEqual(['ann', 'tom']);
  });
  it('agrees with accessOf for everyone', () => {
    const s = state();
    for (const it of Object.values(s.items)) {
      const withAccess = new Set(peopleWithAccess(s, it).map((u) => u.id));
      for (const u of users) expect(withAccess.has(u.id)).toBe(accessOf({ ...s, meId: u.id }, it) !== 'none');
    }
  });
});

describe('shareAsViewer (D2)', () => {
  const run = (people, s = state()) => {
    const calls = [];
    const ok = shareAsViewer(s, { setShares: (id, list) => { calls.push([id, list]); return undefined; } }, 'f', people);
    return { ok, calls };
  };

  it('never adds an entry for someone who can already open the item (an inherited Editor stays Editor)', () => {
    const eve = users.find((u) => u.id === 'eve');
    const ann = users.find((u) => u.id === 'ann');
    const { ok, calls } = run([eve, ann]);
    expect(ok).toBe(true);
    expect(calls).toEqual([]);
  });

  it('shares with someone who has no access, replacing an entry of theirs that grants nothing', () => {
    const old = users.find((u) => u.id === 'old');
    const zed = users.find((u) => u.id === 'zed');
    const eve = users.find((u) => u.id === 'eve');
    const { ok, calls } = run([old, zed, eve]);
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    const [, list] = calls[0];
    expect(list.filter((x) => x.userId === 'old')).toHaveLength(1);
    expect(list.find((x) => x.userId === 'old')).toMatchObject({ role: 'viewer', sharedBy: 'tom' });
    expect(list.find((x) => x.userId === 'old').expires).toBeUndefined();
    expect(list.find((x) => x.userId === 'zed')).toMatchObject({ role: 'viewer' });
    expect(list.some((x) => x.userId === 'eve')).toBe(false);
  });

  it('reports a refused share', () => {
    const zed = users.find((u) => u.id === 'zed');
    expect(shareAsViewer(state(), { setShares: () => false }, 'f', [zed])).toBe(false);
  });
});
