// Drive batch 3 (D10): an approval's requester can remind the approvers who haven't answered; the server notifies
// them (and emails them when email is set up), at most once every few minutes, and nobody else can.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';
import { APPROVAL_REMIND_GAP } from '../lib/workspace.js';

describe('approval reminders', () => {
  let s; let A; let B; let C; let bId; let cId;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Alice', email: 'alice@example.com' });
    bId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    cId = await addUser(s.app, { name: 'Carol', email: 'carol@example.com' });
    A = client(s.base); B = client(s.base); C = client(s.base);
    await Promise.all([A.login('alice@example.com'), B.login('bob@example.com'), C.login('carol@example.com')]);
  });
  after(() => s.close());

  const stored = (id) => s.app.ws.lists.get('approvals').map.get(id).v;
  const notesFor = (userId) => [...s.app.ws.lists.get('notifications').map.values()].map((e) => e.v).filter((n) => n.userId === userId);
  const remind = (c, id, at, extra = {}) => {
    const cur = stored(id);
    const set = { remindedAt: at, ...extra };
    return c.ops([{ c: 'approvals', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(cur[k])])) }]);
  };

  test('the requester reminds; only approvers who haven’t answered are notified; not again within the gap', async () => {
    const it = newItem({ id: 'f_b3_ap', name: 'budget.xlsx', sharedWith: [{ userId: bId, role: 'viewer' }, { userId: cId, role: 'viewer' }] });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    await A.ops([{ c: 'approvals', id: 'ap_b3', op: 'put', v: { id: 'ap_b3', itemId: it.id, mode: 'all', approvers: [{ userId: bId }, { userId: cId }] } }]);
    // Carol answers first.
    const cur = stored('ap_b3');
    const decided = cur.approvers.map((x) => (x.userId === cId ? { ...x, decision: 'approved' } : x));
    assert.deepEqual((await C.ops([{ c: 'approvals', id: 'ap_b3', op: 'patch', set: { approvers: decided }, base: { approvers: hashValue(cur.approvers) } }])).data.rejected, []);
    const before = { b: notesFor(bId).length, c: notesFor(cId).length };

    assert.deepEqual((await remind(A, 'ap_b3', Date.now())).data.rejected, []);
    const bobNotes = notesFor(bId);
    assert.equal(bobNotes.length, before.b + 1, 'Bob (still pending) is notified');
    assert.match(bobNotes.find((n) => /^reminded you/.test(n.text)).text, /^reminded you to approve "budget\.xlsx"$/);
    assert.equal(bobNotes.find((n) => /^reminded you/.test(n.text)).type, 'approval');
    assert.equal(notesFor(cId).length, before.c, 'Carol already answered: no reminder');

    // Again right away: refused, nobody notified twice.
    const again = await remind(A, 'ap_b3', Date.now());
    assert.equal(again.data.rejected.length, 1);
    assert.equal(notesFor(bId).length, before.b + 1);
  });

  test('only the requester may remind, with a real time, and only while it’s pending', async () => {
    const it = newItem({ id: 'f_b3_ap2', name: 'plan.docx', sharedWith: [{ userId: bId, role: 'viewer' }, { userId: cId, role: 'viewer' }] });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    await A.ops([{ c: 'approvals', id: 'ap_b3b', op: 'put', v: { id: 'ap_b3b', itemId: it.id, mode: 'all', approvers: [{ userId: bId }, { userId: cId }] } }]);
    const n = notesFor(cId).length;
    assert.equal((await remind(B, 'ap_b3b', Date.now())).data.rejected.length, 1, 'an approver can’t send reminders');
    assert.equal((await remind(A, 'ap_b3b', 'soon')).data.rejected.length, 1);
    assert.equal((await remind(A, 'ap_b3b', Date.now() + 3 * APPROVAL_REMIND_GAP)).data.rejected.length, 1, 'not in the future');
    assert.equal(notesFor(cId).length, n);
    // Cancelled: no more reminders.
    const cur = stored('ap_b3b');
    assert.deepEqual((await A.ops([{ c: 'approvals', id: 'ap_b3b', op: 'patch', set: { status: 'cancelled' }, base: { status: hashValue(cur.status) } }])).data.rejected, []);
    assert.equal((await remind(A, 'ap_b3b', Date.now())).data.rejected.length, 1);
    assert.equal(notesFor(cId).length, n);
  });
});
