// Audit 5 S7: approvals and tasks. Approvers and assignees must be able to open the file (nobody is told the name of a
// file they can't open), the "Approved" label is only for requests from someone who can edit the file (checked again
// when the request is approved), and sharing the file first then assigning (the dialogs' "share as Viewer") still works.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

const patchOf = (c, id, cur, set) => ({ c, id, op: 'patch', set, unset: [], base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(cur[k])])) });

describe('approvals and tasks: who may be asked (audit 5 S7)', () => {
  let s; let ann; let vic; let ed; let tim; let annId; let vicId; let gusId; let edId; let eveId; let timId; let tiaId;
  const stored = (c, id) => s.app.ws.lists.get(c).map.get(id)?.v;
  const notesFor = (u) => [...s.app.ws.lists.get('notifications').map.values()].map((e) => e.v).filter((n) => n.userId === u);
  const ap = (id, itemId, approvers, applyLabel = false) => ({ id, itemId, mode: 'all', applyLabel, status: 'pending', approvers: approvers.map((userId) => ({ userId, decision: 'pending', at: null, comment: '' })) });
  const task = (id, itemId, assigneeId) => ({ id, itemId, title: 'Check totals', note: '', assigneeId, due: null, priority: 'normal', status: 'open', completedAt: null, completedBy: null });

  before(async () => {
    s = await startServer(undefined, { quiet: true });
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    vicId = await addUser(s.app, { name: 'Vic', email: 'vic@example.com' });
    gusId = await addUser(s.app, { name: 'Gus', email: 'gus@example.com', role: 'Guest' });
    edId = await addUser(s.app, { name: 'Ed', email: 'ed@example.com' });
    eveId = await addUser(s.app, { name: 'Eve', email: 'eve@example.com' });
    timId = await addUser(s.app, { name: 'Tim', email: 'tim@example.com' });
    tiaId = await addUser(s.app, { name: 'Tia', email: 'tia@example.com' });
    ann = client(s.base); vic = client(s.base); ed = client(s.base); tim = client(s.base);
    await ann.login('ann@example.com'); await vic.login('vic@example.com'); await ed.login('ed@example.com'); await tim.login('tim@example.com');
    const items = [
      newItem({ id: 'f_po', name: 'PO-2026-117 (USD 480,000).pdf', ownerId: annId, sharedWith: [{ userId: vicId, role: 'viewer' }, { userId: edId, role: 'editor' }] }),
      newItem({ id: 'f_memo', name: 'Memo.txt', ownerId: annId, sharedWith: [{ userId: vicId, role: 'viewer' }] }),
    ];
    assert.deepEqual((await ann.ops(items.map((v) => ({ c: 'items', id: v.id, op: 'put', v })))).data.rejected, []);
  });
  after(() => s.close());

  test('a viewer can’t ask someone without access to approve; nobody is told the file’s name', async () => {
    const r = await vic.ops([{ c: 'approvals', id: 'ap_leak', op: 'put', v: ap('ap_leak', 'f_po', [gusId], true) }]);
    assert.equal(r.data.rejected.length, 1);
    assert.equal(stored('approvals', 'ap_leak'), undefined);
    assert.ok(!notesFor(gusId).some((n) => /PO-2026/.test(n.text)));
  });

  test('the “Approved” label needs a requester who can edit the file', async () => {
    const r = await vic.ops([{ c: 'approvals', id: 'ap_lbl', op: 'put', v: ap('ap_lbl', 'f_po', [annId], true) }]);
    assert.equal(r.data.rejected.length, 1);
    assert.match(r.data.rejected[0].reason, /Approved/);
    // Without the label, a viewer may ask someone who can open the file.
    const ok = await vic.ops([{ c: 'approvals', id: 'ap_plain', op: 'put', v: ap('ap_plain', 'f_po', [annId], false) }]);
    assert.deepEqual(ok.data.rejected, []);
    assert.ok(notesFor(annId).some((n) => n.type === 'approval' && n.text.includes('PO-2026-117')));
  });

  test('the label is checked again when the request is approved: not added once the requester can’t edit', async () => {
    assert.deepEqual((await ed.ops([{ c: 'approvals', id: 'ap_ed', op: 'put', v: ap('ap_ed', 'f_po', [vicId], true) }])).data.rejected, []);
    // Ann makes Ed a viewer before Vic approves.
    const po = (await ann.state()).items.f_po;
    const shares = po.sharedWith.map((x) => (x.userId === edId ? { ...x, role: 'viewer' } : x));
    assert.deepEqual((await ann.ops([patchOf('items', 'f_po', po, { sharedWith: shares })])).data.rejected, []);
    const cur = stored('approvals', 'ap_ed');
    const approvers = cur.approvers.map((a) => ({ ...a, decision: 'approved', at: Date.now() }));
    const r = await vic.ops([patchOf('approvals', 'ap_ed', cur, { approvers, status: 'approved', decidedAt: Date.now() })]);
    assert.deepEqual(r.data.rejected, []);
    assert.equal(stored('approvals', 'ap_ed').status, 'approved');
    assert.deepEqual(s.app.ws.items.f_po.labels, []);
  });

  test('tasks: only for someone who can open the file', async () => {
    const r = await vic.ops([{ c: 'tasks', id: 'tk_leak', op: 'put', v: task('tk_leak', 'f_po', gusId) }]);
    assert.equal(r.data.rejected.length, 1);
    assert.ok(!notesFor(gusId).some((n) => /PO-2026/.test(n.text)));
    assert.deepEqual((await vic.ops([{ c: 'tasks', id: 'tk_ok', op: 'put', v: task('tk_ok', 'f_po', annId) }])).data.rejected, []);
    // Handing it on to someone without access is refused too.
    const cur = stored('tasks', 'tk_ok');
    assert.equal((await vic.ops([patchOf('tasks', 'tk_ok', cur, { assigneeId: gusId })])).data.rejected.length, 1);
    assert.equal(stored('tasks', 'tk_ok').assigneeId, annId);
  });

  test('sharing as Viewer, then assigning, in one request (the dialogs’ order) is accepted', async () => {
    const memo = (await ann.state()).items.f_memo;
    const r = await ann.ops([
      patchOf('items', 'f_memo', memo, { sharedWith: [...memo.sharedWith, { userId: eveId, role: 'viewer' }] }),
      { c: 'tasks', id: 'tk_eve', op: 'put', v: task('tk_eve', 'f_memo', eveId) },
      { c: 'approvals', id: 'ap_eve', op: 'put', v: ap('ap_eve', 'f_memo', [eveId], true) },
    ]);
    assert.deepEqual(r.data.rejected, []);
    assert.ok(notesFor(eveId).some((n) => n.type === 'task' && n.text.includes('Memo.txt')));
  });

  test('a reminder to an approver who has since lost access doesn’t name the file', async () => {
    const memo = (await ann.state()).items.f_memo;
    assert.deepEqual((await ann.ops([patchOf('items', 'f_memo', memo, { sharedWith: memo.sharedWith.filter((x) => x.userId !== eveId) })])).data.rejected, []);
    const cur = stored('approvals', 'ap_eve');
    assert.deepEqual((await ann.ops([patchOf('approvals', 'ap_eve', cur, { remindedAt: Date.now() })])).data.rejected, []);
    const reminder = notesFor(eveId).find((n) => /^reminded you/.test(n.text));
    assert.ok(reminder, 'the reminder is sent');
    assert.ok(!reminder.text.includes('Memo.txt'), reminder.text);
  });

  test('a team folder: someone a subfolder is shared with counts as having access (D2, server side)', async () => {
    const team = { id: 't_ops', name: 'Ops', color: '#123456', ownerId: timId, createdAt: Date.now(), members: [{ userId: timId, role: 'Admin' }] };
    assert.deepEqual((await tim.ops([{ c: 'teams', id: team.id, op: 'put', v: team }])).data.rejected, []);
    const items = [
      newItem({ id: 'fo_sub', name: 'Sub', type: 'folder', space: 't_ops', sharedWith: [{ userId: eveId, role: 'editor' }] }),
      newItem({ id: 'f_in', name: 'Plan.txt', parentId: 'fo_sub', space: 't_ops' }),
    ];
    assert.deepEqual((await tim.ops(items.map((v) => ({ c: 'items', id: v.id, op: 'put', v })))).data.rejected, []);
    assert.deepEqual((await tim.ops([{ c: 'tasks', id: 'tk_sub', op: 'put', v: task('tk_sub', 'f_in', eveId) }])).data.rejected, []);
    // Someone outside the team, with nothing shared, can't be assigned.
    assert.equal((await tim.ops([{ c: 'tasks', id: 'tk_tia', op: 'put', v: task('tk_tia', 'f_in', tiaId) }])).data.rejected.length, 1);
  });
});
