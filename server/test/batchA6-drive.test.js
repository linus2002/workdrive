// Audit 6 (drive):
// D3: "Delete team folder" with a file someone else has checked out deleted the other files for good, and the team
//     folder came back. A team folder is now deleted together with its files in one operation (withItems), all or
//     nothing; and a request that deletes the files one by one before the team folder is refused as a whole too.
// D4: outside guests have no My Folders of their own and can't share (people or links); they still work in what is
//     shared with them at their role, and keep (open, delete, unshare) what they had in My Folders before.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

const reasons = (r) => (r.data.rejected || []).map((x) => x.reason);
const put = (c, v) => c.ops([{ c: 'items', id: v.id, op: 'put', v }]);
const patchOf = (s, id, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.items[id][k])])) });
const GUEST_NO_MY = 'Guests don’t have My Folders. Add files to a folder that is shared with you.';
const GUEST_NO_SHARING = 'Guests can’t share items or create share links';

describe('audit 6 drive (server)', () => {
  let s; let ann; let bob; let gus; let annId; let bobId; let catId; let gusId;
  before(async () => {
    s = await startServer();
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com', role: 'Admin' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    catId = await addUser(s.app, { name: 'Cat', email: 'cat@example.com' });
    gusId = await addUser(s.app, { name: 'Gus', email: 'gus@outside.test', role: 'Guest' });
    ann = client(s.base); bob = client(s.base); gus = client(s.base);
    await ann.login('ann@example.com'); await bob.login('bob@example.com'); await gus.login('gus@outside.test');
  });
  after(() => s.close());

  const teams = () => s.app.ws.lists.get('teams').map;
  async function opsTeam(id) {
    const team = { id, name: `Ops ${id}`, members: [{ userId: annId, role: 'admin' }, { userId: bobId, role: 'editor' }] };
    assert.deepEqual(reasons(await ann.ops([{ c: 'teams', id, op: 'put', v: team }])), []);
    const a = newItem({ id: `f_${id}_a`, name: 'pipeline.txt', space: id, content: 'a' });
    const b = newItem({ id: `f_${id}_b`, name: 'forecast.txt', space: id, content: 'b' });
    assert.deepEqual(reasons(await ann.ops([{ c: 'items', id: a.id, op: 'put', v: a }, { c: 'items', id: b.id, op: 'put', v: b }])), []);
    const locked = { ...newItem({ id: `f_${id}_l`, name: 'locked-contract.txt', space: id }), lock: { by: bobId, at: Date.now() } };
    assert.deepEqual(reasons(await put(bob, locked)), []);
    assert.equal(s.app.ws.items[locked.id].lock.by, bobId);
    return [a.id, b.id, locked.id];
  }

  test('D3: a team folder with a file someone else has checked out is not deleted, and nothing in it is', async () => {
    const ids = await opsTeam('t_d3a');
    const r = await ann.ops([{ c: 'teams', id: 't_d3a', op: 'del', withItems: true }]);
    assert.deepEqual(reasons(r), ['Someone else has checked out a file in this team folder']);
    for (const id of ids) assert.ok(s.app.ws.items[id], `${id} is kept`);
    assert.ok(teams().has('t_d3a'));
  });

  test('D3: deleting the files one by one, then the team folder (as browsers did), is refused as a whole', async () => {
    const ids = await opsTeam('t_d3b');
    const r = await ann.ops([...ids.map((id) => ({ c: 'items', id, op: 'del' })), { c: 'teams', id: 't_d3b', op: 'del' }]);
    assert.equal(r.data.rejected.length, 4, 'every file and the team folder are refused');
    for (const id of ids) assert.ok(s.app.ws.items[id], `${id} is kept`);
    assert.ok(teams().has('t_d3b'));
    // Deleting single files (no team folder delete in the request) works as before.
    assert.deepEqual(reasons(await ann.ops([{ c: 'items', id: ids[0], op: 'del' }])), []);
    assert.equal(s.app.ws.items[ids[0]], undefined);
  });

  test('D3: once it is checked in, the team folder goes with all its files in one step', async () => {
    const ids = await opsTeam('t_d3c');
    assert.deepEqual(reasons(await bob.ops([patchOf(s, ids[2], { lock: null })])), []);
    const r = await ann.ops([{ c: 'teams', id: 't_d3c', op: 'del', withItems: true }]);
    assert.deepEqual(reasons(r), []);
    assert.ok(!teams().has('t_d3c'));
    for (const id of ids) {
      assert.equal(s.app.ws.items[id], undefined);
      assert.equal(r.data.changes.find((ch) => ch.c === 'items' && ch.id === id)?.v, null, 'the answer says it is gone');
    }
    // Without withItems, a team folder with files is still refused (older browsers).
    await opsTeam('t_d3d');
    await bob.ops([patchOf(s, 'f_t_d3d_l', { lock: null })]);
    assert.deepEqual(reasons(await ann.ops([{ c: 'teams', id: 't_d3d', op: 'del' }])), ['Delete the files in this team folder first']);
  });

  test('D3: a legal hold or missing permission keeps everything', async () => {
    const ids = await opsTeam('t_d3e');
    await bob.ops([patchOf(s, ids[2], { lock: null })]);
    const org = s.app.ws.org;
    s.app.ws.org = { ...org, legalHolds: [{ id: 'h_d3', name: 'Hold', active: true, itemIds: [ids[0]], spaces: [], createdAt: Date.now() }] };
    try {
      assert.deepEqual(reasons(await ann.ops([{ c: 'teams', id: 't_d3e', op: 'del', withItems: true }])), ['This item is under a legal hold']);
      for (const id of ids) assert.ok(s.app.ws.items[id]);
    } finally { s.app.ws.org = org; }
    // An editor can't delete the team folder, or its files on the way.
    const r = await bob.ops([{ c: 'items', id: ids[2], op: 'del' }, { c: 'teams', id: 't_d3e', op: 'del', withItems: true }]);
    assert.equal(r.data.rejected.length, 2);
    for (const id of ids) assert.ok(s.app.ws.items[id]);
    assert.ok(teams().has('t_d3e'));
  });

  test('D4: a guest can’t add to My Folders (top or below, new or moved), members still can', async () => {
    const r = await put(gus, newItem({ id: 'f_g_own', name: 'guest-own.txt' }));
    assert.deepEqual(reasons(r), [GUEST_NO_MY]);
    assert.equal(s.app.ws.items.f_g_own, undefined);
    assert.deepEqual(reasons(await put(gus, newItem({ id: 'd_g_own', type: 'folder', name: 'Mine' }))), [GUEST_NO_MY]);
    assert.deepEqual(reasons(await put(bob, newItem({ id: 'f_b_own', name: 'bob-own.txt' }))), []);
    // Something kept from before guests lost My Folders.
    const old = { ...newItem({ id: 'd_g_old', type: 'folder', name: 'Old', ownerId: gusId }), ownerId: gusId, favoriteBy: {}, openedBy: {} };
    s.app.ws.setItem(old);
    const oldFile = { ...newItem({ id: 'f_g_old', name: 'old.txt', parentId: 'd_g_old', ownerId: gusId, content: 'kept', sharedWith: [{ userId: catId, role: 'viewer' }], link: { enabled: true, access: 'anyone', role: 'viewer', token: 'tok_d4_guest_old_aaaaaaaa' } }), ownerId: gusId, favoriteBy: {}, openedBy: {} };
    s.app.ws.setItem(oldFile);
    assert.deepEqual(reasons(await put(gus, newItem({ id: 'f_g_in_old', parentId: 'd_g_old' }))), [GUEST_NO_MY]);
    // ...it can still be opened and renamed, and sharing set up then can be taken away.
    const st = await gus.state();
    assert.ok(st.items.f_g_old, 'the guest still sees what they kept');
    assert.deepEqual(reasons(await gus.ops([patchOf(s, 'f_g_old', { name: 'old-renamed.txt' })])), []);
    assert.deepEqual(reasons(await gus.ops([patchOf(s, 'f_g_old', { sharedWith: [] })])), []);
    assert.deepEqual(reasons(await gus.ops([patchOf(s, 'f_g_old', { link: { ...s.app.ws.items.f_g_old.link, enabled: false } })])), []);
    assert.equal(s.app.ws.items.f_g_old.link.enabled, false);
    // ...but not shared again.
    assert.deepEqual(reasons(await gus.ops([patchOf(s, 'f_g_old', { link: { ...s.app.ws.items.f_g_old.link, enabled: true } })])), [GUEST_NO_SHARING]);
    // ...and it can be deleted for good.
    assert.deepEqual(reasons(await gus.ops([{ c: 'items', id: 'd_g_old', op: 'del' }])), []);
    assert.equal(s.app.ws.items.f_g_old, undefined);
  });

  test('D4: in a folder shared with them, a guest works at their role but can’t share or make links', async () => {
    const f = newItem({ id: 'd_guestf', type: 'folder', name: 'Guest-F', sharedWith: [{ userId: gusId, role: 'editor', sharedAt: Date.now(), sharedBy: annId }] });
    assert.deepEqual(reasons(await put(ann, f)), []);
    assert.deepEqual(reasons(await put(gus, newItem({ id: 'f_from_guest', name: 'from-guest.txt', parentId: 'd_guestf', content: 'hi' }))), []);
    // Sharing their own file with someone, or a link to it (anyone or the organization): refused.
    assert.deepEqual(reasons(await gus.ops([patchOf(s, 'f_from_guest', { sharedWith: [{ userId: catId, role: 'editor' }] })])), [GUEST_NO_SHARING]);
    for (const access of ['anyone', 'org']) {
      assert.deepEqual(reasons(await gus.ops([patchOf(s, 'f_from_guest', { link: { enabled: true, access, role: 'viewer', token: 'tok_d4_guest_new_aaaaaaaa' } })])), [GUEST_NO_SHARING]);
    }
    assert.deepEqual(s.app.ws.items.f_from_guest.sharedWith, []);
    assert.equal(s.app.ws.items.f_from_guest.link, null);
    // A new item that comes shared (a copy of a shared file) is refused too.
    assert.deepEqual(reasons(await put(gus, newItem({ id: 'f_guest_copy', parentId: 'd_guestf', sharedWith: [{ userId: catId, role: 'viewer' }] }))), [GUEST_NO_SHARING]);
    // Moving something out of the shared folder into My Folders: refused.
    const move = { c: 'items', id: 'f_from_guest', op: 'patch', set: { parentId: null, space: 'my' }, base: { parentId: hashValue('d_guestf'), space: hashValue('user') } };
    assert.deepEqual(reasons(await gus.ops([move])), [GUEST_NO_MY]);
    assert.equal(s.app.ws.items.f_from_guest.parentId, 'd_guestf');
    // A file request (a public upload link) into the folder they can edit: refused too; members can.
    const req = (id) => ({ c: 'fileRequests', id, op: 'put', v: { id, title: 't', folderId: 'd_guestf', enabled: true, uploads: [] } });
    assert.deepEqual(reasons(await gus.ops([req('fr_guest_0123456789abcdefghij')])), [GUEST_NO_SHARING]);
    assert.equal(s.app.ws.lists.get('fileRequests').map.has('fr_guest_0123456789abcdefghij'), false);
    assert.deepEqual(reasons(await ann.ops([req('fr_member_0123456789abcdefghij')])), []);
    // Members share as before.
    assert.deepEqual(reasons(await ann.ops([patchOf(s, 'd_guestf', { link: { enabled: true, access: 'org', role: 'viewer', token: 'tok_d4_member_aaaaaaaaaaa' } })])), []);
  });
});
