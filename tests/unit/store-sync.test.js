import { describe, it, expect } from 'vitest';
import { orderOps, nextBatch, exitBodies, MAX_BATCH_OPS } from '../../src/store/opBatches.js';
import { withAudit, withNotification, withJournal, AUDIT_MAX, NOTIF_MAX } from '../../src/store/listLimits.js';
import { diffState } from '../../src/data/sync/core.js';
import { journalEntries, canDeleteForever, canDeleteTree, canShareItem, trashDeletable, isHiddenShared } from '../../src/store/DriveStore.jsx';
import { extractText } from '../../src/search/extract.js';

const put = (id, parentId = null) => ({ c: 'items', id, op: 'put', v: { id, type: 'file', parentId } });
const patch = (id, set) => ({ c: 'items', id, op: 'patch', set, unset: [], base: {} });
const auditPut = (id) => ({ c: 'audit', id, op: 'put', v: { id }, pos: 'front' });

describe('sending changes in batches', () => {
  it('puts a new folder before anything created in it or moved into it', () => {
    // diffState lists existing items (patches) before new ones (puts).
    const ops = [patch('x', { parentId: 'F' }), put('child', 'F'), put('F', null), put('grand', 'child')];
    const out = orderOps(ops).map((o) => o.id);
    expect(out.indexOf('F')).toBeLessThan(out.indexOf('x'));
    expect(out.indexOf('F')).toBeLessThan(out.indexOf('child'));
    expect(out.indexOf('child')).toBeLessThan(out.indexOf('grand'));
    expect(out).toHaveLength(4);
  });

  it('leaves the order alone when nothing depends on a new item', () => {
    const ops = [patch('a', { name: 'A' }), put('b'), auditPut('a1')];
    expect(orderOps(ops)).toBe(ops);
  });

  it('never sends more operations or activity entries than the server takes per request', () => {
    const ops = [];
    for (let i = 0; i < 1300; i++) ops.push(patch(`i${i}`, { space: 't2' }));
    for (let i = 0; i < 100; i++) ops.push(auditPut(`a${i}`));
    const first = nextBatch(ops);
    expect(first.length).toBe(MAX_BATCH_OPS);
    const small = nextBatch(ops.slice(1250), { maxOps: 500, maxAudit: 40 });
    expect(small.filter((o) => o.c === 'audit')).toHaveLength(40);
    expect(small.length).toBe(90);
    // Everything goes eventually, in order.
    let left = ops; let rounds = 0;
    while (left.length && rounds++ < 100) { const b = new Set(nextBatch(left)); left = left.filter((o) => !b.has(o)); }
    expect(left).toHaveLength(0);
  });

  it('a parent and its children split over requests: the parent goes first', () => {
    const ops = [put('kid1', 'P'), put('kid2', 'P'), put('P')];
    expect(nextBatch(ops, { maxOps: 1 }).map((o) => o.id)).toEqual(['P']);
  });

  it('page-close sends only what fits and says when something is left', () => {
    const small = [patch('a', { name: 'x' })];
    expect(exitBodies(small)).toMatchObject({ complete: true });
    const big = [];
    for (let i = 0; i < 200; i++) big.push(patch(`i${i}`, { content: 'x'.repeat(1000) }));
    const r = exitBodies(big);
    expect(r.complete).toBe(false);
    expect(r.bodies.reduce((n, b) => n + b.length, 0)).toBeLessThanOrEqual(60000);
    expect(r.bodies.length).toBeGreaterThan(0);
  });
});

describe('server-owned lists are never cut in the browser', () => {
  const entries = (n, prefix) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, at: Date.now() - i }));

  it('browser mode keeps the lists to a size', () => {
    expect(withAudit(entries(AUDIT_MAX, 'a'), { id: 'new' }, false)).toHaveLength(AUDIT_MAX);
    expect(withNotification(entries(NOTIF_MAX, 'n'), { id: 'new' }, false)).toHaveLength(NOTIF_MAX);
    const old = [{ id: 'old', at: Date.now() - 400 * 86400000 }];
    expect(withJournal(old, [{ id: 'j', at: Date.now() }], false).map((e) => e.id)).toEqual(['j']);
  });

  it('server mode: adding an entry to a full list sends only the new entry, never deletions', () => {
    const base = { items: {}, audit: entries(600, 'a'), notifications: entries(300, 'n'), journal: [{ id: 'old', at: Date.now() - 400 * 86400000 }] };
    const ours = {
      ...base,
      audit: withAudit(base.audit, { id: 'newA' }, true),
      notifications: withNotification(base.notifications, { id: 'newN' }, true),
      journal: withJournal(base.journal, [{ id: 'newJ', at: Date.now() }], true),
    };
    const ops = diffState(base, ours, 'u1');
    expect(ops.filter((o) => o.op === 'del')).toHaveLength(0);
    expect(ops.map((o) => o.id).sort()).toEqual(['newA', 'newJ', 'newN']);
  });
});

describe('change journal', () => {
  it('moving a folder adds one entry, not one per file inside', () => {
    const items = { F: { id: 'F', type: 'folder', name: 'F', parentId: null, space: 'my' } };
    for (let i = 0; i < 50; i++) items[`f${i}`] = { id: `f${i}`, type: 'file', name: `f${i}`, parentId: 'F', space: 'my' };
    const s = { meId: 'u1', items };
    const moved = { ...items, F: { ...items.F, space: 't1' } };
    for (let i = 0; i < 50; i++) moved[`f${i}`] = { ...items[`f${i}`], space: 't1' };
    const e = journalEntries(s, { meId: 'u1', items: moved });
    expect(e.map((x) => x.itemId)).toEqual(['F']);
  });

  it('deleting a folder records the folder; files that went with it are covered by it', () => {
    const items = { F: { id: 'F', type: 'folder', name: 'F', parentId: null }, a: { id: 'a', type: 'file', name: 'a', parentId: 'F' }, b: { id: 'b', type: 'file', name: 'b', parentId: null } };
    const e = journalEntries({ meId: 'u1', items }, { meId: 'u1', items: {} });
    expect(e.map((x) => x.itemId).sort()).toEqual(['F', 'b']);
  });
});

describe('permissions mirror the server', () => {
  const state = () => ({
    meId: 'ed',
    users: [{ id: 'ed', role: 'Member' }, { id: 'own', role: 'Member' }],
    teams: [{ id: 't1', members: [{ userId: 'ed', role: 'Editor' }] }],
    org: { policies: {}, legalHolds: [] },
    settings: {},
    items: {
      shared: { id: 'shared', type: 'file', name: 's', parentId: null, space: 'my', ownerId: 'own', trashed: true, trashedBy: 'ed', sharedWith: [{ userId: 'ed', role: 'editor' }] },
      mine: { id: 'mine', type: 'file', name: 'm', parentId: null, space: 'my', ownerId: 'ed', trashed: true, trashedBy: 'ed', sharedWith: [] },
      team: { id: 'team', type: 'file', name: 't', parentId: null, space: 't1', ownerId: 'own', trashed: true, trashedBy: 'ed', sharedWith: [] },
    },
  });

  it('editors can trash but not permanently delete or share someone else’s file', () => {
    const s = state();
    expect(canDeleteForever(s, s.items.shared)).toBe(false);
    expect(canShareItem(s, s.items.shared)).toBe(false);
    expect(canDeleteForever(s, s.items.team)).toBe(false); // team editor, not admin/organizer
    expect(canDeleteForever(s, s.items.mine)).toBe(true);
    expect(trashDeletable(s).map((i) => i.id)).toEqual(['mine']);
  });

  it('a folder can only be deleted permanently when everything inside may be', () => {
    const s = state();
    s.items.folder = { id: 'folder', type: 'folder', name: 'f', parentId: null, space: 'my', ownerId: 'ed', sharedWith: [] };
    s.items.inside = { id: 'inside', type: 'file', name: 'i', parentId: 'folder', space: 'my', ownerId: 'own', sharedWith: [] };
    expect(canDeleteTree(s, 'folder')).toBe(true); // inside your own folder: yours to delete
    s.items.folder = { ...s.items.folder, ownerId: 'own', sharedWith: [{ userId: 'ed', role: 'editor' }] };
    expect(canDeleteTree(s, 'folder')).toBe(false);
  });

  it('hidden shared items are a personal setting', () => {
    expect(isHiddenShared({ settings: { hiddenShared: ['x'] } }, 'x')).toBe(true);
    expect(isHiddenShared({ settings: {} }, 'x')).toBe(false);
  });
});

describe('search text', () => {
  it('never indexes made-up sample text for an uploaded file whose contents are missing', async () => {
    const r = await extractText({ id: 'up1', name: 'Contract.docx', ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 1000 });
    expect(r.text).toBe('');
    expect(r.nameOnly).toBe(true);
  });

  it('sample files of the demo still get their sample text', async () => {
    const r = await extractText({ id: 's1', name: 'Plan.docx', ext: 'docx', size: 1000, modifiedAt: Date.now() });
    expect(r.text).toContain('Plan');
  });

  it('uses text edited in the app (HTML) instead of a sample', async () => {
    const r = await extractText({ id: 'd1', name: 'Memo.docx', ext: 'docx', mime: 'x', html: '<h1>Quarterly memo</h1><p>Budget &amp; plans</p>' });
    expect(r.text).toContain('Quarterly memo');
    expect(r.text).toContain('Budget & plans');
  });
});
