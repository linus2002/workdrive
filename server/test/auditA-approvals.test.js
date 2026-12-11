// Approvals that ask for the "Approved" label: the server puts it on the file when the request is approved, so an
// approver who can only view the file approves without anything being refused.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

describe('approval labels (server)', () => {
  let s; let ann; let vic; let val; let vicId; let valId;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    vicId = await addUser(s.app, { name: 'Vic', email: 'vic@example.com' });
    valId = await addUser(s.app, { name: 'Val', email: 'val@example.com' });
    ann = client(s.base); vic = client(s.base); val = client(s.base);
    await ann.login('ann@example.com'); await vic.login('vic@example.com'); await val.login('val@example.com');
  });
  after(() => s.close());

  const ask = async (id, approvers, applyLabel = true, mode = 'all') => {
    const it = newItem({ id: `f_${id}`, name: `${id}.txt`, labels: [], sharedWith: approvers.map((userId) => ({ userId, role: 'viewer' })) });
    const ap = { id, itemId: it.id, mode, applyLabel, status: 'pending', approvers: approvers.map((userId) => ({ userId, decision: 'pending', at: null, comment: '' })) };
    const r = await ann.ops([{ c: 'items', id: it.id, op: 'put', v: it }, { c: 'approvals', id, op: 'put', v: ap }]);
    assert.deepEqual(r.data.rejected, []);
  };
  const stored = (id) => s.app.ws.lists.get('approvals').map.get(id).v;
  /** What the approver's browser sends now: their decision and the status it works out (no change to the file). */
  const decide = (c, uid, id, decision = 'approved') => {
    const cur = stored(id);
    const approvers = cur.approvers.map((a) => (a.userId === uid ? { ...a, decision, at: Date.now() } : a));
    const status = approvers.some((a) => a.decision === 'rejected') ? 'rejected' : approvers.every((a) => a.decision === 'approved') ? 'approved' : 'pending';
    const set = { approvers, status, decidedAt: status === 'pending' ? null : Date.now() };
    return c.ops([{ c: 'approvals', id, op: 'patch', set, unset: [], base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(cur[k])])) }]);
  };

  test('a viewer approves: the request is approved and the file gets the label, nothing refused', async () => {
    await ask('ap_v', [vicId]);
    const r = await decide(vic, vicId, 'ap_v');
    assert.deepEqual(r.data.rejected, []);
    assert.equal(stored('ap_v').status, 'approved');
    assert.deepEqual(s.app.ws.items.f_ap_v.labels, ['lb-approved']);
    // The approver hears about the label in the same answer (they can see the file).
    const ch = r.data.changes.find((x) => x.c === 'items' && x.id === 'f_ap_v');
    assert.deepEqual(ch?.v?.labels, ['lb-approved']);
  });

  test('only once everyone approved; not when the request didn’t ask for it, or was rejected', async () => {
    await ask('ap_all', [vicId, valId]);
    assert.deepEqual((await decide(vic, vicId, 'ap_all')).data.rejected, []);
    assert.equal(stored('ap_all').status, 'pending');
    assert.deepEqual(s.app.ws.items.f_ap_all.labels, []);
    assert.deepEqual((await decide(val, valId, 'ap_all')).data.rejected, []);
    assert.equal(stored('ap_all').status, 'approved');
    assert.deepEqual(s.app.ws.items.f_ap_all.labels, ['lb-approved']);

    await ask('ap_no', [vicId], false);
    assert.deepEqual((await decide(vic, vicId, 'ap_no')).data.rejected, []);
    assert.equal(stored('ap_no').status, 'approved');
    assert.deepEqual(s.app.ws.items.f_ap_no.labels, []);

    await ask('ap_rej', [vicId]);
    assert.deepEqual((await decide(vic, vicId, 'ap_rej', 'rejected')).data.rejected, []);
    assert.equal(stored('ap_rej').status, 'rejected');
    assert.deepEqual(s.app.ws.items.f_ap_rej.labels, []);
  });

  test('a decided request stays decided (a decision sent again is refused, the label stays once)', async () => {
    const r = await decide(vic, vicId, 'ap_v');
    assert.equal(r.data.rejected.length, 1);
    assert.deepEqual(s.app.ws.items.f_ap_v.labels, ['lb-approved']);
  });
});
