// Sharing one file or folder from a team folder with someone outside the team: they get exactly that (as viewer,
// commenter or editor), see it under Shared with Me, can't reach the rest of the team folder, can't move it out of
// the team or share it on; only the team's admins and organizers can share it.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

const patch = (id, view, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(view[k])])) });

describe('sharing team-folder items outside the team', () => {
  let s; let A; let E; let O; let eId; let oId;
  before(async () => {
    s = await startServer(undefined, { quiet: true });
    const aId = await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    eId = await addUser(s.app, { name: 'Eve', email: 'eve@example.com' });
    oId = await addUser(s.app, { name: 'Oli', email: 'oli@example.com' });
    A = client(s.base); E = client(s.base); O = client(s.base);
    await A.login('ada@example.com'); await E.login('eve@example.com'); await O.login('oli@example.com');
    const team = { id: 't_fin', name: 'Finance', color: '#123456', ownerId: aId, createdAt: Date.now(), members: [{ userId: aId, role: 'Admin' }, { userId: eId, role: 'Editor' }] };
    assert.deepEqual((await A.ops([{ c: 'teams', id: team.id, op: 'put', v: team }])).data.rejected, []);
    const items = [
      newItem({ id: 'fo_q', name: 'Q4', type: 'folder', space: 't_fin' }),
      newItem({ id: 'f_budget', name: 'Budget.txt', parentId: 'fo_q', space: 't_fin' }),
      newItem({ id: 'f_payroll', name: 'Payroll.txt', parentId: 'fo_q', space: 't_fin' }),
      newItem({ id: 'fo_audit', name: 'Audit', type: 'folder', parentId: 'fo_q', space: 't_fin' }),
      newItem({ id: 'f_ledger', name: 'Ledger.txt', parentId: 'fo_audit', space: 't_fin' }),
    ];
    assert.deepEqual((await A.ops(items.map((v) => ({ c: 'items', id: v.id, op: 'put', v })))).data.rejected, []);
    assert.equal((await A.put('/api/files/f_budget', Buffer.from('budget bytes'))).status, 200);
  });
  after(() => s.close());

  test('an outsider sees nothing until something is shared with them', async () => {
    const st = await O.state();
    assert.equal(Object.keys(st.items).length, 0);
    assert.equal((await O.get('/api/files/f_budget')).status, 404);
  });

  test('a team editor can’t share; a team admin can, with one file', async () => {
    const view = (await E.state()).items.f_budget;
    const r = await E.ops([patch('f_budget', view, { sharedWith: [{ userId: oId, role: 'viewer' }] })]);
    assert.equal(r.data.rejected.length, 1);
    const v2 = (await A.state()).items.f_budget;
    assert.deepEqual((await A.ops([patch('f_budget', v2, { sharedWith: [{ userId: oId, role: 'viewer' }] })])).data.rejected, []);
    const st = await O.state();
    assert.deepEqual(Object.keys(st.items), ['f_budget'], 'only that file, not its folder or siblings');
    const it = st.items.f_budget;
    assert.equal(it.space, 'user', 'listed under Shared with Me');
    assert.equal(it.parentId, null);
    assert.equal((await O.get('/api/files/f_budget')).data.toString(), 'budget bytes');
    assert.equal((await O.get('/api/files/f_payroll')).status, 404);
    // A viewer can't edit it.
    assert.equal((await O.ops([patch('f_budget', it, { name: 'Mine.txt' })])).data.rejected.length, 1);
    // Team members still see it in the team folder.
    assert.equal((await E.state()).items.f_budget.space, 't_fin');
  });

  test('a shared folder: its contents, editing, adding, but not moving out or sharing on', async () => {
    const view = (await A.state()).items.fo_audit;
    assert.deepEqual((await A.ops([patch('fo_audit', view, { sharedWith: [{ userId: oId, role: 'editor' }] })])).data.rejected, []);
    const st = await O.state();
    assert.ok(st.items.fo_audit && st.items.f_ledger, 'the folder and what is in it');
    assert.equal(st.items.f_ledger.parentId, 'fo_audit');
    assert.equal(st.items.f_payroll, undefined);
    // Editing and adding inside.
    assert.deepEqual((await O.ops([patch('f_ledger', st.items.f_ledger, { name: 'Ledger 2026.txt' })])).data.rejected, []);
    const added = newItem({ id: 'f_from_oli', name: 'Receipt.txt', parentId: 'fo_audit', space: 'user' });
    assert.deepEqual((await O.ops([{ c: 'items', id: added.id, op: 'put', v: added }])).data.rejected, []);
    assert.equal((await A.state()).items.f_from_oli.space, 't_fin', 'it stays in the team folder');
    // Moving it to their own folders, or sharing it on, is refused.
    const led = (await O.state()).items.f_ledger;
    assert.equal((await O.ops([patch('f_ledger', led, { parentId: null, space: 'my' })])).data.rejected.length, 1);
    assert.equal((await O.ops([patch('f_ledger', led, { sharedWith: [{ userId: eId, role: 'viewer' }] })])).data.rejected.length, 1);
    assert.equal((await A.state()).items.f_ledger.space, 't_fin');
  });

  test('taking the share away ends access', async () => {
    const view = (await A.state()).items.fo_audit;
    assert.deepEqual((await A.ops([patch('fo_audit', view, { sharedWith: [] })])).data.rejected, []);
    const st = await O.state();
    assert.equal(st.items.fo_audit, undefined);
    assert.equal(st.items.f_ledger, undefined);
    assert.ok(st.items.f_budget, 'the other share stays');
  });
});
