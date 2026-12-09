import { describe, it, expect } from 'vitest';
import { destinationGone } from '../../src/store/UploadContext.jsx';
import { permanentlyDeletable, sharedWithMeAll } from '../../src/store/useItemActions.jsx';
import { linkLocation, linkSearch } from '../../src/views/PublicViews.jsx';
import { keyLabel } from '../../src/components/dialogs/ProductivityDialogs.jsx';
import { COLUMNS } from '../../src/components/files/columns.jsx';

const f = (id, o = {}) => ({ id, type: 'folder', name: id, parentId: null, space: 'my', ownerId: 'me', trashed: false, sharedWith: [], ...o });
const file = (id, o = {}) => f(id, { type: 'file', ext: 'pdf', size: 10, ...o });
const state = (items, extra = {}) => ({
  meId: 'me', users: [{ id: 'me', name: 'Me Myself', role: 'Member' }, { id: 'bo', name: 'Bo', role: 'Member' }, { id: 'al', name: 'Al', role: 'Member' }],
  org: { policies: {} }, teams: [], legalHolds: [],
  items: Object.fromEntries(items.map((i) => [i.id, i])), ...extra,
});

describe('upload and create destinations', () => {
  const s = state([f('A'), f('Sub', { parentId: 'A' }), f('Gone', { trashed: true }), f('InGone', { parentId: 'Gone' }), file('doc.pdf')]);
  it('accepts My Folders and folders that exist', () => {
    expect(destinationGone(s, null)).toBe(false);
    expect(destinationGone(s, 'A')).toBe(false);
    expect(destinationGone(s, 'Sub')).toBe(false);
  });
  it('refuses a folder that is missing, in Trash (or inside one), or not a folder', () => {
    expect(destinationGone(s, 'nope')).toBe(true);
    expect(destinationGone(s, 'Gone')).toBe(true);
    expect(destinationGone(s, 'InGone')).toBe(true);
    expect(destinationGone(s, 'doc.pdf')).toBe(true);
  });
});

describe('Shared with Me: remove, not trash', () => {
  const mine = { userId: 'me', role: 'editor' };
  it('is true only when every item is someone else’s, shared with you directly', () => {
    const s = state([file('bos.pdf', { ownerId: 'bo', space: 'user', sharedWith: [mine] }), file('als.pdf', { ownerId: 'al', space: 'user', sharedWith: [mine] }), file('own.pdf')]);
    expect(sharedWithMeAll(s, [s.items['bos.pdf'], s.items['als.pdf']])).toBe(true);
    expect(sharedWithMeAll(s, [s.items['bos.pdf'], s.items['own.pdf']])).toBe(false);
    expect(sharedWithMeAll(s, [])).toBe(false);
  });
  it('ignores an expired share', () => {
    const s = state([file('old.pdf', { ownerId: 'bo', space: 'user', sharedWith: [{ ...mine, expires: Date.now() - 1000 }] })]);
    expect(sharedWithMeAll(s, [s.items['old.pdf']])).toBe(false);
  });
});

describe('permanent delete counts only what goes', () => {
  it('keeps out what someone else owns', () => {
    const s = state([
      file('mine.pdf', { trashed: true, trashedBy: 'me' }),
      file('bos.pdf', { ownerId: 'bo', trashed: true, trashedBy: 'bo', sharedWith: [{ userId: 'me', role: 'editor' }] }),
    ]);
    const all = [s.items['mine.pdf'], s.items['bos.pdf']];
    expect(permanentlyDeletable(s, all).map((i) => i.id)).toEqual(['mine.pdf']);
  });
  it('keeps out a folder holding a file someone else has checked out', () => {
    const s = state([f('F', { trashed: true, trashedBy: 'me' }), file('in.pdf', { parentId: 'F', lock: { by: 'bo', at: 1 } }), file('free.pdf', { trashed: true, trashedBy: 'me' })]);
    expect(permanentlyDeletable(s, [s.items.F, s.items['free.pdf']]).map((i) => i.id)).toEqual(['free.pdf']);
  });
});

describe('shared link address', () => {
  const items = Object.fromEntries([
    f('root'), f('a', { parentId: 'root' }), f('b', { parentId: 'a' }), file('x.pdf', { parentId: 'b' }), file('top.pdf', { parentId: 'root' }),
    f('outside'), file('secret.pdf', { parentId: 'outside' }), f('binned', { parentId: 'root', trashed: true }),
  ].map((i) => [i.id, i]));
  it('reads the folder path and open file', () => {
    expect(linkLocation(items, 'root', '?path=a,b&file=x.pdf')).toEqual({ path: ['a', 'b'], file: 'x.pdf' });
    expect(linkLocation(items, 'root', '?file=top.pdf')).toEqual({ path: [], file: 'top.pdf' });
    expect(linkLocation(items, 'root', '')).toEqual({ path: [], file: null });
  });
  it('never leaves the shared folder', () => {
    expect(linkLocation(items, 'root', '?path=outside&file=secret.pdf')).toEqual({ path: [], file: null });
    expect(linkLocation(items, 'root', '?path=a,outside')).toEqual({ path: ['a'], file: null });
    expect(linkLocation(items, 'root', '?path=b')).toEqual({ path: [], file: null }); // b isn't directly in root
    expect(linkLocation(items, 'root', '?path=binned')).toEqual({ path: [], file: null });
    expect(linkLocation(items, 'root', '?path=a&file=x.pdf')).toEqual({ path: ['a'], file: null }); // not in the folder shown
  });
  it('writes the address, keeping the other parameters', () => {
    expect(linkSearch('?as=guest', ['a', 'b'], 'x.pdf')).toBe('?as=guest&path=a%2Cb&file=x.pdf');
    expect(linkSearch('?path=a&file=x.pdf&src=qr', [], null)).toBe('?src=qr');
    expect(linkSearch('', [], null)).toBe('');
    const back = linkSearch('', ['a', 'b'], 'x.pdf');
    expect(linkLocation(items, 'root', back)).toEqual({ path: ['a', 'b'], file: 'x.pdf' });
  });
});

describe('shortcut labels', () => {
  it('shows ⌘⌫ for Delete on a Mac, where the code listens for it', () => {
    expect(keyLabel('Delete', true)).toBe('⌘ + ⌫');
    expect(keyLabel('Ctrl + A', true)).toBe('⌘ + A');
    expect(keyLabel('Delete', false)).toBe('Delete');
    expect(keyLabel('Ctrl + A', false)).toBe('Ctrl + A');
  });
});

describe('Shared with Me columns sort by what they show', () => {
  const s = state([
    f('Parent', { ownerId: 'bo', space: 'user', sharedWith: [{ userId: 'me', role: 'editor', sharedBy: 'bo' }] }),
    file('inherits.pdf', { ownerId: 'bo', space: 'user', parentId: 'Parent', sharedWith: [] }),
    file('direct.pdf', { ownerId: 'bo', space: 'user', sharedWith: [{ userId: 'me', role: 'viewer', sharedBy: 'al' }] }),
  ]);
  it('Shared by: the person who shared it, not the owner', () => {
    expect(COLUMNS.sharedBy.sort(s.items['direct.pdf'], s)).toBe('Al');
    expect(COLUMNS.sharedBy.sort(s.items.Parent, s)).toBe('Bo');
  });
  it('Permission: the role you have, including one from a shared folder above', () => {
    const inherited = COLUMNS.permission.sort(s.items['inherits.pdf'], s);
    const direct = COLUMNS.permission.sort(s.items['direct.pdf'], s);
    expect(inherited).toBeGreaterThan(direct); // editor (from the folder) above viewer
    expect(inherited).toBe(COLUMNS.permission.sort(s.items.Parent, s));
  });
});
