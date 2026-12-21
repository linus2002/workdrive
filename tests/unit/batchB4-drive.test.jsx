// Batch B4 (audit 4): Drive and Admin Console (D1–D5) and the Activity / Audit log / Shared with Me screens (U1, U3, U4).
import { describe, it, expect, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const { tasksBlockedForMe, productivityCounts, activityPhrase, activityEntries, ACTIVITY_PHRASES, auditDetails, auditTarget } = await import('../../src/utils/productivity.js');
const { shareGate } = await import('../../src/components/dialogs/ProductivityDialogs.jsx');
const { overrideEntry } = await import('../../src/components/dialogs/ShareDialog.jsx');
const { offboardServerOps } = await import('../../src/offboard/OffboardDialog.jsx');
const { movedRenameNote } = await import('../../src/components/dialogs/FileDialogs.jsx');
const { retentionFigures } = await import('../../src/views/AdminSecurity.jsx');
const { storageCell } = await import('../../src/views/AdminView.jsx');
const { FeedSentence } = await import('../../src/views/WorkViews.jsx');
const { sharedWithMeLists } = await import('../../src/views/ListViews.jsx');
const { removeSharedConfirm } = await import('../../src/store/useItemActions.jsx');
const { itemsTarget } = await import('../../src/store/DriveStore.jsx');
const { effectiveShares } = await import('../../src/store/selectors.js');
const { setLanguage, t: tr } = await import('../../src/i18n/core.js');
const { mockState } = await import('./helpers.jsx');

const SRC = join(__dirname, '../../src');
const source = (p) => readFileSync(join(SRC, p), 'utf8');
const tEn = (k, v = {}) => k.replace(/\{(\w+)\}/g, (m, n) => (v[n] ?? m));
afterAll(() => setLanguage('en'));

const file = (id, o = {}) => ({ id, name: `${id}.txt`, type: 'file', parentId: null, space: 'my', ownerId: 'u2', sharedWith: [], trashed: false, ...o });
const baseState = (items, extra = {}) => ({
  ...mockState(), meId: 'u1', items: Object.fromEntries(items.map((i) => [i.id, i])), teams: [],
  users: [{ id: 'u1', name: 'Me', email: 'me@acme.com', role: 'Member', status: 'active' }, { id: 'u2', name: 'Ana', email: 'ana@acme.com', role: 'Member', status: 'active' }],
  org: { ...mockState().org, domain: 'acme.com', policies: { ...mockState().org.policies } }, settings: {}, ...extra,
});

describe('D1: a task on a file the assignee can’t open', () => {
  const open = { id: 'k1', itemId: 'mine', assigneeId: 'u1', createdBy: 'u2', status: 'open', title: 'Check' };
  it('tasks on items I can’t open (or that aren’t in my workspace) are listed and counted, not dropped', () => {
    const s = baseState([file('mine', { ownerId: 'u1' }), file('theirs')], {
      tasks: [open, { ...open, id: 'k2', itemId: 'theirs' }, { ...open, id: 'k3', itemId: 'gone' }, { ...open, id: 'k4', itemId: 'theirs', status: 'done' }, { ...open, id: 'k5', itemId: 'gone', assigneeId: 'u2' }],
      approvals: [],
    });
    expect(tasksBlockedForMe(s).map((x) => x.id)).toEqual(['k2', 'k3']);
    expect(productivityCounts(s).tasks).toBe(3);
  });
  it('a task in my own Trash isn’t "blocked" (it waits for the restore, as before)', () => {
    const s = baseState([file('mine', { ownerId: 'u1', trashed: true })], { tasks: [open], approvals: [] });
    expect(tasksBlockedForMe(s)).toEqual([]);
  });
  it('the Task dialog shares the item as Viewer when assigning someone without access, or refuses', () => {
    const s = baseState([file('mine', { ownerId: 'u1' })]);
    expect(shareGate(s, s.items.mine, [s.users[1]], tEn)).toEqual({ canShare: true, policyBlock: null });
    const notMine = baseState([file('x')]);
    expect(shareGate(notMine, notMine.items.x, [notMine.users[1]], tEn).canShare).toBe(false);
    const code = source('components/dialogs/ProductivityDialogs.jsx');
    expect(code).toMatch(/Share the file with \{name\} as Viewer when assigning/);
    expect(code).toMatch(/if \(noAccess && !shareAsViewer\(state, api, item\.id, \[noAccess\]\)\)/);
  });
  it('the Tasks page shows them with Request access', () => {
    expect(source('views/WorkViews.jsx')).toMatch(/blocked\.map\(\(x\) => <NoAccessTask/);
  });
});

describe('D2: a role of their own on one item for someone with inherited access', () => {
  it('a share on the item wins over the folder’s, keeping when access ends', () => {
    const folder = { id: 'd', name: 'Contracts', type: 'folder', parentId: null, space: 'my', ownerId: 'u1', sharedWith: [{ userId: 'u2', role: 'viewer', expires: 99e12 }] };
    const f = file('f', { parentId: 'd', ownerId: 'u1' });
    const inherited = effectiveShares({ d: folder, f }, 'f').find((x) => x.userId === 'u2');
    expect(inherited.inheritedFrom).toBe('Contracts');
    const own = overrideEntry(inherited, 'editor', 'u1', 5);
    expect(own).toEqual({ userId: 'u2', role: 'editor', sharedAt: 5, sharedBy: 'u1', expires: 99e12 });
    const after = effectiveShares({ d: folder, f: { ...f, sharedWith: [own] } }, 'f').find((x) => x.userId === 'u2');
    expect([after.role, after.inheritedFrom]).toEqual(['editor', null]);
  });
  it('inherited rows get a role picker for people who manage sharing, and the hint names the folder', () => {
    const code = source('components/dialogs/ShareDialog.jsx');
    expect(code).toMatch(/manage && s\.inheritedFrom && ex !== 'expired' \? \(\s*<RoleSelect/);
    expect(code).toMatch(/has access through “\{folder\}”\. Change their permission for this item below\./);
  });
});

describe('D3: offboarding on a server', () => {
  it('shares and locks are removed by the server, with the transfer', () => {
    expect(offboardServerOps('u9', 'u1', { transfer: true, shares: true, locks: false })).toEqual([
      { c: 'users', id: 'u9', op: 'transfer', to: 'u1' }, { c: 'users', id: 'u9', op: 'revoke', shares: true, locks: false },
    ]);
    expect(offboardServerOps('u9', 'u1', { transfer: false, shares: false, locks: false })).toEqual([]);
  });
  it('the result screen reports the server’s counts, and the browser doesn’t change sharing itself', () => {
    expect(source('offboard/OffboardDialog.jsx')).toMatch(/shares: revoked\?\.shares \|\| 0, locks: revoked\?\.locks \|\| 0/);
    expect(source('store/DriveStore.jsx')).toMatch(/\(o\.removeShares \|\| o\.account === 'delete'\) && !o\.revokedOnServer/);
  });
});

describe('D4: a move that renames, and its Undo', () => {
  it('the toast says what was renamed', () => {
    expect(movedRenameNote(tEn, [])).toBeNull();
    expect(movedRenameNote(tEn, [{ id: 'a', from: 'Report.pdf', to: 'Report (1).pdf' }])).toBe('“Report.pdf” was renamed to “Report (1).pdf” (the name was taken)');
  });
  it('Undo moves back with the old names', () => {
    const code = source('components/dialogs/FileDialogs.jsx');
    expect(code).toMatch(/name: state\.items\[id\]\?\.name \}\)\);/);
    expect(code).toMatch(/api\.moveItems\(g\.ids, g\.parentId, g\.space, \{ names \}\)/);
    expect(source('store/DriveStore.jsx')).toMatch(/uniqueName\(ns, wanted\(it\), targetParentId, targetSpace, id\)/);
  });
});

describe('D5: admin figures from the server', () => {
  const local = { due: [1], held: [] };
  it('retention counts come from the server when it has them', () => {
    expect(retentionFigures({ data: { retention: { 30: { due: 140, held: 2 } } } }, 30, local)).toEqual({ due: 140, held: 2 });
    expect(retentionFigures({ data: null }, 30, local)).toEqual({ due: 1, held: 0 });
  });
  it('the Users storage column never shows a partial local sum on a server', () => {
    const local2 = () => '2 MB';
    expect(storageCell({ server: true, data: null, error: 'down' }, local2)).toBe('—');
    expect(storageCell({ server: true, data: null, error: null }, local2)).toBe('…');
    expect(storageCell({ server: true, data: {}, error: null }, local2)).toBe('2 MB');
    expect(storageCell({ server: false, data: null }, local2)).toBe('2 MB');
  });
  it('the template editor gets the count shown on the Organize tab', () => {
    expect(source('views/AdminView.jsx')).toMatch(/openDialog\('dataTemplate', \{ templateId: tpl\.id, inUse: n \}\)/);
  });
});

describe('U1: the Activity feed reads as sentences', () => {
  const html = (el) => renderToStaticMarkup(el);
  it('every phrase, and its "You" form, is in both catalogs', () => {
    expect(ACTIVITY_PHRASES.length).toBeGreaterThan(60);
    for (const cat of [es, fil]) for (const p of ACTIVITY_PHRASES) { expect(cat[p], p).toBeTruthy(); expect(cat[`You ${p}`], `You ${p}`).toBeTruthy(); }
  });
  it('English: "You uploaded 4 files", "Ana created the folder"', () => {
    expect(html(<FeedSentence t={tEn} action="Files uploaded" actor={null} />)).toBe('<span class="feed-action">You uploaded</span>');
    expect(html(<FeedSentence t={tEn} action="Folder created" actor="Ana" />)).toBe('<strong>Ana</strong> <span class="feed-action">created the folder</span>');
    expect(html(<FeedSentence t={tEn} action="Something new" actor="Ana" />)).toContain('<strong>Ana</strong> · <span class="feed-action">Something new</span>');
  });
  it('Spanish conjugates for you, with details translated', async () => {
    await setLanguage('es');
    expect(activityPhrase('Files uploaded', true)).toBe('Subiste');
    expect(activityPhrase('Moved', true)).toBe('Moviste');
    expect(activityPhrase('Moved')).toBe('movió');
    expect(activityPhrase('New version uploaded', true)).toBe('Subiste una nueva versión de');
    expect(auditTarget(tr, '4 files')).toBe('4 archivos');
    expect(auditDetails(tr, 'into "My Folders"')).toBe('en “Mis carpetas”');
    expect(auditDetails(tr, 'Version 2 · Edited')).toBe('Versión 2 · Editado');
    await setLanguage('en');
  });
  it('account and admin housekeeping isn’t "activity on your files"', () => {
    const s = baseState([], { audit: ['Workspace set up', 'User added', 'Users imported', 'Password changed', 'Access removed', 'Files uploaded']
      .map((action, i) => ({ id: `a${i}`, action, actorId: 'u1', target: 'x', at: i })) });
    expect(activityEntries(s).map((e) => e.action)).toEqual(['Files uploaded']);
  });
});

describe('U3: the audit log in the reader’s language, with names for moves and copies', () => {
  it('moves and copies record the first name and how many more', () => {
    expect(itemsTarget(['Report.pdf'])).toBe('Report.pdf');
    expect(itemsTarget(['Report.pdf', 'b', 'c'])).toBe('Report.pdf and 2 more');
    expect(source('store/DriveStore.jsx')).not.toMatch(/item\(s\)`/);
  });
  it('targets and details are translated where shown', async () => {
    await setLanguage('es');
    expect(auditTarget(tr, 'Report.pdf and 2 more')).toBe('Report.pdf y 2 más');
    expect(auditTarget(tr, '1 item(s)')).toBe('1 elemento');
    expect(auditTarget(tr, 'Edited')).toBe('Edited'); // a name stays a name
    expect(auditDetails(tr, 'Chrome · Kept signed in')).toBe('Chrome · Sesión mantenida');
    await setLanguage('en');
    const code = source('views/AdminView.jsx');
    expect(code).toMatch(/audit-action">\{auditAction\(t, a\.action\)\}/); // t() with a clearer label for a few (audit 5 U10)
    expect(code).toMatch(/<option key=\{a\} value=\{a\}>\{auditAction\(t, a\)\}<\/option>/);
  });
  it('every action the app and the server log has a label in both catalogs', () => {
    const actions = ['Moved', 'Copied', 'Files uploaded', 'File created', 'Folder created', 'File uploaded', 'Created from template', 'Access expiration changed', 'Guest access updated',
      'Guest access removed', 'Expired access removed', 'Retention cleanup', 'User offboarded', 'Users exported', 'Invitation copied', 'Password changed', 'Password change failed',
      'Sign-in failed', 'Two-factor authentication enabled', 'Two-factor authentication disabled', 'Workspace exported', 'Workspace restored from backup', 'Access removed', 'Files transferred',
      'Signed in', 'Signed out', 'User added', 'Workspace set up', 'Task assigned', 'Approval requested', 'Signature requested', 'Label added', 'Commented', 'New version uploaded'];
    for (const cat of [es, fil]) for (const a of actions) expect(cat[a], a).toBeTruthy();
  });
});

describe('U4: Remove from Shared with Me', () => {
  it('removed items are kept in a Hidden list, not lost', () => {
    const mine = { userId: 'u1', role: 'viewer' };
    const s = baseState([file('a', { sharedWith: [mine] }), file('b', { sharedWith: [mine] }), file('c')], { settings: { hiddenShared: ['b'] } });
    const { shown, hidden } = sharedWithMeLists(s);
    expect([shown.map((i) => i.id), hidden.map((i) => i.id)]).toEqual([['a'], ['b']]);
  });
  it('asks first (following "Confirm before moving to Trash"), and says how to get it back', () => {
    const c = removeSharedConfirm(tEn, [{ name: 'Plan.txt' }], true);
    expect(c.title).toBe('Remove “Plan.txt” from Shared with Me?');
    expect(c.message).toMatch(/add it back from “Hidden”/);
    expect(removeSharedConfirm(tEn, [{ name: 'a' }, { name: 'b' }], false).message).toMatch(/lose access to them/);
    const code = source('store/useItemActions.jsx');
    expect(code).toMatch(/if \(!state\.settings\.confirmDelete\) \{ doIt\(\); return; \}/);
    expect(code).toMatch(/Add back to Shared with Me/);
  });
});
