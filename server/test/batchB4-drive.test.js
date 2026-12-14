// Batch B4 (audit 4, Drive): offboarding takes the person off shared items and releases their locks on the server,
// on items the admin can't open too (D3); Trash retention counts over everyone's Trash (D5).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';
import { offboardSummary, retentionCounts } from '../lib/adminStats.js';

const patchOf = (s, id, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.items[id][k])])) });

describe('D3: offboarding revokes shares and locks on the server', () => {
  let s; let ada; let bo; let cy; let boId; let cyId;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    boId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    cyId = await addUser(s.app, { name: 'Cy', email: 'cy@example.com' });
    ada = client(s.base); bo = client(s.base); cy = client(s.base);
    await ada.login('ada@example.com'); await bo.login('bo@example.com'); await cy.login('cy@example.com');
    // Bo's private files, shared with Cy (Ada, the admin, can't open them). Cy checks one out.
    const share = [{ userId: cyId, role: 'editor', sharedAt: Date.now(), sharedBy: boId }];
    const r = await bo.ops([
      { c: 'items', id: 'f_b4a', op: 'put', v: newItem({ id: 'f_b4a', name: 'Plan.txt', sharedWith: share }) },
      { c: 'items', id: 'f_b4b', op: 'put', v: newItem({ id: 'f_b4b', name: 'Budget.txt', sharedWith: share }) },
    ]);
    assert.deepEqual(r.data.rejected, []);
    const l = await cy.ops([patchOf(s, 'f_b4b', { lock: { by: cyId, at: Date.now() } })]);
    assert.deepEqual(l.data.rejected, []);
  });
  after(() => s.close());

  test('the summary counts what is shared with them and what they have checked out', () => {
    const sum = offboardSummary(s.app.ws, cyId);
    assert.equal(sum.sharedWithThem, 2);
    assert.equal(sum.locks, 1);
  });

  test('only an admin may revoke', async () => {
    const r = await bo.ops([{ c: 'users', id: cyId, op: 'revoke' }]);
    assert.match(r.data.rejected[0].reason, /Only admins/);
    assert.equal(s.app.ws.items.f_b4a.sharedWith.length, 1);
  });

  test('the admin takes them off every item and releases their locks, and is told how many', async () => {
    const r = await ada.ops([{ c: 'users', id: cyId, op: 'revoke', shares: true, locks: true }]);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.rejected, []);
    assert.deepEqual(r.data.revoked, { shares: 2, locks: 1 });
    assert.deepEqual(s.app.ws.items.f_b4a.sharedWith, []);
    assert.deepEqual(s.app.ws.items.f_b4b.sharedWith, []);
    assert.equal(s.app.ws.items.f_b4b.lock, null);
    assert.equal(s.app.ws.items.f_b4a.ownerId, boId, 'nothing else changes');
    assert.ok(s.app.ws.array('audit').some((a) => a.action === 'Access removed' && a.target === 'cy@example.com'));
    const again = await ada.ops([{ c: 'users', id: cyId, op: 'revoke' }]);
    assert.deepEqual(again.data.revoked, { shares: 0, locks: 0 });
  });

  test('shares only: locks stay', async () => {
    const share = [{ userId: boId, role: 'editor', sharedAt: Date.now(), sharedBy: cyId }];
    await cy.ops([{ c: 'items', id: 'f_b4c', op: 'put', v: newItem({ id: 'f_b4c', name: 'Cy.txt', sharedWith: share }) }]);
    await bo.ops([patchOf(s, 'f_b4c', { lock: { by: boId, at: Date.now() } })]);
    const r = await ada.ops([{ c: 'users', id: boId, op: 'revoke', shares: true, locks: false }]);
    assert.deepEqual(r.data.revoked, { shares: 1, locks: 0 });
    assert.equal(s.app.ws.items.f_b4c.lock?.by, boId);
  });
});

describe('D5: Trash retention is counted over everyone\'s Trash', () => {
  let s; let bo;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    bo = client(s.base);
    await bo.login('bo@example.com');
    await bo.ops([
      { c: 'items', id: 'd_b4', op: 'put', v: newItem({ id: 'd_b4', name: 'Old', type: 'folder' }) },
      { c: 'items', id: 'f_b4in', op: 'put', v: newItem({ id: 'f_b4in', name: 'In.txt', parentId: 'd_b4' }) },
      { c: 'items', id: 'f_b4x', op: 'put', v: newItem({ id: 'f_b4x', name: 'Loose.txt' }) },
    ]);
    const r = await bo.ops([patchOf(s, 'd_b4', { trashed: true }), patchOf(s, 'f_b4x', { trashed: true })]);
    assert.deepEqual(r.data.rejected, []);
  });
  after(() => s.close());

  test('a folder trashed with its contents counts once; nothing is due before the period ends', () => {
    const now = Date.now();
    assert.deepEqual(retentionCounts(s.app.ws, now)[30], { due: 0, held: 0 });
    assert.deepEqual(retentionCounts(s.app.ws, now + 31 * 86400000)[30], { due: 2, held: 0 });
    assert.deepEqual(retentionCounts(s.app.ws, now + 31 * 86400000)[60], { due: 0, held: 0 });
  });

  test('the admin figures carry the counts for each choice', async () => {
    const ada = client(s.base);
    await ada.login('ada@example.com');
    const r = await ada.get('/api/admin/stats');
    assert.equal(r.status, 200);
    for (const d of [30, 60, 90, 180, 365]) assert.deepEqual(r.data.retention[d], { due: 0, held: 0 });
  });
});
