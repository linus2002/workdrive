// Audit 6 (drive):
// D3: "Delete team folder" with a file someone else has checked out deleted the other files for good, said "Team
//     folder deleted", and the team folder came back. It is now refused up front with the reason, and on a server
//     reported as deleted only once the server has deleted it (the team folder and its files in one operation).
// D4: outside guests have no My Folders (hidden, nothing can be added there) and can't share (no Share or link
//     controls, no "Anyone at <org>"); what they kept in My Folders from before stays theirs to open and delete.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { teamDeleteBlock, writableFolders, isGuestMe, inMyOwnFolders, guestKeepsMyFolders } from '../../src/store/selectors';
import { canShareItem, canUnshareItem, onlyRemovesShares } from '../../src/sharing/canShare';
import { deleteTeamFolder, teamDeleteRefusal } from '../../src/views/teamDelete';
import { personalQuota } from '../../src/views/StorageAnalytics';
import { t } from '../../src/i18n/core.js';

const read = (p) => readFileSync(join(__dirname, '../../', p), 'utf8');
const item = (o) => ({ type: 'file', name: o.id, parentId: null, space: 'my', sharedWith: [], link: null, trashed: false, lock: null, ...o });
const base = (meId, items, extra = {}) => ({
  meId,
  users: [{ id: 'ada', name: 'Ada Admin', role: 'Admin' }, { id: 'bob', name: 'Bob Brown', role: 'Member' }, { id: 'gus', name: 'Gus Guest', role: 'Guest' }],
  teams: [{ id: 't_ops', name: 'Ops Team', members: [{ userId: 'ada', role: 'admin' }, { userId: 'bob', role: 'editor' }, { userId: 'gus', role: 'editor' }] }],
  items: Object.fromEntries(items.map((i) => [i.id, item(i)])),
  org: { name: 'Acme', legalHolds: [], policies: {}, userQuota: 100 },
  settings: {},
  ...extra,
});

describe('D3: deleting a team folder', () => {
  const files = [{ id: 'f_pipe', space: 't_ops', ownerId: 'ada' }, { id: 'f_fore', space: 't_ops', ownerId: 'ada' }, { id: 'f_lock', space: 't_ops', ownerId: 'bob', lock: { by: 'bob', at: 1 } }];

  it('a file someone else has checked out stops it, with who has it', () => {
    expect(teamDeleteBlock(base('ada', files), 't_ops')).toEqual({ held: 0, locked: 1, lockedBy: ['Bob Brown'] });
    // Your own check-out doesn't (as when deleting files for good).
    expect(teamDeleteBlock(base('bob', files), 't_ops').locked).toBe(0);
    // Legal holds still stop it too.
    const held = base('ada', files.slice(0, 2), { org: { name: 'Acme', policies: {}, legalHolds: [{ id: 'h', active: true, itemIds: ['f_pipe'], spaces: [] }] } });
    expect(teamDeleteBlock(held, 't_ops').held).toBe(1);
  });

  it('the refusal says why and what to do, in words', () => {
    expect(teamDeleteRefusal(t, { locked: 1, lockedBy: ['Bob Brown'] })).toBe('Nothing was deleted: 1 file is checked out by Bob Brown. Ask them to check it in first.');
    expect(teamDeleteRefusal(t, { locked: 3, lockedBy: ['Bob Brown', 'Cat'] })).toBe('Nothing was deleted: 3 files are checked out by other people. Ask them to check them in first.');
    expect(teamDeleteRefusal(t, { held: 2 })).toMatch(/legal hold/);
  });

  const ui = () => {
    const shown = [];
    return {
      shown,
      toast: vi.fn((m, o) => { shown.push({ m, type: o?.type }); return shown.length; }),
      updateToast: vi.fn((id, m, o) => { shown[id - 1] = { m, type: o?.type }; return true; }),
      dismissToast: vi.fn(),
    };
  };
  const team = { id: 't_ops', name: 'Ops Team' };

  it('refused up front: an error, nothing deleted, no "deleted"', async () => {
    const u = ui();
    const onDeleted = vi.fn();
    const api = { deleteTeam: vi.fn(() => ({ ok: false, locked: 1, lockedBy: ['Bob Brown'] })) };
    expect(await deleteTeamFolder({ api, ui: u, t, team, onDeleted })).toBe(false);
    expect(u.shown).toEqual([{ m: 'Nothing was deleted: 1 file is checked out by Bob Brown. Ask them to check it in first.', type: 'error' }]);
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('"Team folder deleted" only once the server has deleted it; a refusal says so instead', async () => {
    let accept;
    const u = ui();
    const onDeleted = vi.fn();
    const api = { deleteTeam: () => ({ ok: true, saved: new Promise((r) => { accept = r; }) }) };
    const done = deleteTeamFolder({ api, ui: u, t, team, onDeleted });
    await Promise.resolve();
    expect(u.shown.map((x) => x.m)).toEqual(['Deleting “Ops Team”…']);
    expect(onDeleted).not.toHaveBeenCalled();
    accept({ ok: true });
    expect(await done).toBe(true);
    expect(u.shown).toEqual([{ m: 'Team folder deleted', type: 'success' }]);
    expect(onDeleted).toHaveBeenCalledOnce();

    const u2 = ui();
    const refused = { deleteTeam: () => ({ ok: true, saved: Promise.resolve({ ok: false, reason: 'Someone else has checked out a file in this team folder' }) }) };
    expect(await deleteTeamFolder({ api: refused, ui: u2, t, team, onDeleted })).toBe(false);
    expect(u2.shown).toEqual([{ m: '“Ops Team” wasn’t deleted: Someone else has checked out a file in this team folder', type: 'error' }]);
    const u3 = ui();
    const offline = { deleteTeam: () => ({ ok: true, saved: Promise.resolve({ ok: false, offline: true }) }) };
    await deleteTeamFolder({ api: offline, ui: u3, t, team });
    expect(u3.shown[0].m).toMatch(/Nothing was deleted/);
    expect(onDeleted).toHaveBeenCalledOnce();
  });

  it('the store checks check-outs, and on a server deletes the team folder with its files in one request', () => {
    const src = read('src/store/DriveStore.jsx');
    const fn = src.slice(src.indexOf('      deleteTeam(id) {'), src.indexOf('      addTeamMembers('));
    expect(fn).toMatch(/teamDeleteBlock\(snap, id\)/);
    expect(fn).toMatch(/if \(block\.locked\) return \{ ok: false, locked/);
    expect(fn).toMatch(/serverApi\.ops\(\[\{ c: 'teams', id, op: 'del', withItems: true \}\]\)/);
    // Nothing is removed here before the server answered: finish() runs only after it accepted.
    expect(fn.indexOf('if (!isServerMode()) { finish();')).toBeGreaterThan(0);
    expect(fn.indexOf('finish();\n          return { ok: true };') > 0 || fn.indexOf('finish();\r\n          return { ok: true };') > 0).toBe(true);
    for (const v of ['src/views/FolderView.jsx', 'src/views/TeamFoldersView.jsx']) {
      const s = read(v);
      expect(s).toMatch(/deleteTeamFolder\(\{ api, ui, t, team: /);
      expect(s).not.toMatch(/api\.deleteTeam\(/);
    }
  });
});

describe('D4: outside guests', () => {
  const items = [
    { id: 'd_old', type: 'folder', ownerId: 'gus' }, // kept from before guests lost My Folders
    { id: 'f_old', parentId: 'd_old', ownerId: 'gus', sharedWith: [{ userId: 'bob', role: 'viewer' }], link: { enabled: true, access: 'anyone', role: 'viewer' } },
    { id: 'd_shared', type: 'folder', space: 'user', ownerId: 'ada', sharedWith: [{ userId: 'gus', role: 'editor' }] },
    { id: 'f_up', parentId: 'd_shared', space: 'user', ownerId: 'gus' },
    { id: 'd_bob', type: 'folder', ownerId: 'bob' },
  ];

  it('are told apart by role; their own My Folders are theirs only', () => {
    const g = base('gus', items);
    expect(isGuestMe(g)).toBe(true);
    expect(isGuestMe(base('bob', items))).toBe(false);
    expect(inMyOwnFolders(g, g.items.f_old)).toBe(true);
    expect(inMyOwnFolders(g, g.items.f_up)).toBe(false);
    expect(guestKeepsMyFolders(g)).toBe(true);
    expect(guestKeepsMyFolders(base('gus', items.filter((i) => !i.id.startsWith('d_old') && i.id !== 'f_old')))).toBe(false);
  });

  it('get no My Folders to add to: only folders and team folders shared with them', () => {
    const g = writableFolders(base('gus', items));
    expect(g.some((o) => o.space === 'my' && o.root)).toBe(false);
    expect(g.some((o) => o.id === 'd_old')).toBe(false);
    expect(g.some((o) => o.id === 'd_shared')).toBe(true);
    expect(g.some((o) => o.space === 't_ops' && o.root)).toBe(true);
    // Members keep theirs.
    const b = writableFolders(base('bob', items.map((i) => (i.id === 'd_bob' ? i : { ...i, ownerId: i.ownerId === 'gus' ? 'zed' : i.ownerId }))));
    expect(b[0]).toMatchObject({ space: 'my', root: true });
    expect(b.some((o) => o.id === 'd_bob')).toBe(true);
  });

  it('can’t share, even what they own; they can only take away sharing they set up before', () => {
    const g = base('gus', items);
    expect(canShareItem(g, g.items.f_up)).toBe(false);
    expect(canShareItem(g, g.items.f_old)).toBe(false);
    expect(canUnshareItem(g, g.items.f_old)).toBe(true);
    expect(canUnshareItem(g, g.items.d_shared)).toBe(false); // an editor never managed it
    const b = base('bob', items);
    expect(canShareItem(b, b.items.d_bob)).toBe(true);
    const had = g.items.f_old.sharedWith;
    expect(onlyRemovesShares(had, [])).toBe(true);
    expect(onlyRemovesShares(had, had.slice())).toBe(true);
    expect(onlyRemovesShares(had, [...had, { userId: 'ada', role: 'editor' }])).toBe(false);
    expect(onlyRemovesShares(had, [{ ...had[0], role: 'editor' }])).toBe(false);
  });

  it('the screens follow: no My Folders, no Share or link controls, no "Anyone at <org>"', () => {
    const sidebar = read('src/components/layout/Sidebar.jsx');
    expect(sidebar).toMatch(/const showMy = !guest \|\| guestKeepsMyFolders\(state\);/);
    expect(sidebar).toMatch(/\{showMy && <NavItem to="\/folders"/);
    expect(read('src/App.jsx')).toMatch(/isGuestMe\(state\) \? '\/shared-with-me' : '\/folders'/);
    const share = read('src/components/dialogs/ShareDialog.jsx');
    // The link settings (with "Anyone at <org>") and the people field show only to someone who may share.
    expect(share).toMatch(/const manage = canShareItem\(state, item\);/);
    expect(share).toMatch(/\{manage && \(\s*<div className="share-add">/);
    expect(share.indexOf("t('Anyone at {org}', { org: state.org.name })")).toBeGreaterThan(share.indexOf('{!manage ? ('));
    expect(share).toMatch(/Guests can’t share items or create share links/);
    const actions = read('src/store/useItemActions.jsx');
    expect(actions).toMatch(/guest \? \(single && canUnshareItem\(state, single\)/);
    expect(read('src/components/preview/FilePreview.jsx')).toMatch(/if \(!item\.trashed && !isGuestMe\(state\)\) out\.push\(\{ key: 'Share'/);
    const folder = read('src/views/FolderView.jsx');
    expect(folder).toMatch(/const writable = canEdit\(access\) && !guestMy;/);
    expect(folder).toMatch(/\{folder && !guest && \(/);
  });

  it('Admin → Storage counts no personal space for guests', () => {
    const s = base('ada', [], { users: [{ id: 'a', role: 'Admin' }, { id: 'b', role: 'Member' }, { id: 'g', role: 'Guest' }, { id: 'x', role: 'Member', status: 'disabled' }] });
    expect(personalQuota(s)).toBe(200);
  });
});
