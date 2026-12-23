// Audit 7 (storage limits): bytes sent before their item count toward the organization's total, can't be read
// back and expire a day after they were first sent (S3); team folders a member makes count against that member's
// own limit (S6); a move between My Folders and a team folder adds nothing to the organization's total (S7); the
// organization's total is an Admin Console setting, "No limit" by default (D4).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

const KB = 1024;
const MB = 1024 * KB;
const reason = (r) => r.data.rejected?.[0]?.reason;
const put = (c, v) => c.ops([{ c: 'items', id: v.id, op: 'put', v }]);
const bytes = (n) => new Uint8Array(n).fill(66);

describe('audit 7: storage limits', () => {
  let s; let ann; let bob; let annId; let bobId;
  before(async () => {
    s = await startServer();
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com', role: 'Admin' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    ann = client(s.base); bob = client(s.base);
    await ann.login('ann@example.com'); await bob.login('bob@example.com');
  });
  after(() => s.close());
  const ws = () => s.app.ws;
  const setOrg = (set) => { ws().org = { ...ws().org, ...set }; };
  const team = (id) => ws().lists.get('teams').map.get(id)?.v;
  const patchItem = (c, id, set) => c.ops([{ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(ws().items[id][k])])) }]);
  const orgPatch = (c, set) => c.ops([{ c: 'org', id: 'org', op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(ws().org[k])])) }]);

  test('S3: bytes for an item that doesn’t exist yet count toward the organization’s total', async () => {
    const org = ws().org;
    try {
      setOrg({ quota: ws().usedTotal() + 3 * MB });
      const before = ws().usedTotal();
      assert.equal((await bob.put('/api/files/f_a7ghost1', bytes(2 * MB))).status, 200);
      assert.equal(ws().usedTotal(), before + 2 * MB, 'the waiting bytes are counted');
      const over = await bob.put('/api/files/f_a7ghost2', bytes(2 * MB));
      assert.equal(over.status, 413, 'more waiting bytes than the organization has room for are refused');
      assert.equal(over.data.code, 'quota_exceeded');
      assert.match(over.data.error, /Not enough storage space in your organization/);
      // A guest's are counted the same way.
      await addUser(s.app, { name: 'Gus', email: 'gus@outside.org', role: 'Guest' });
      const gus = client(s.base); await gus.login('gus@outside.org');
      assert.equal((await gus.put('/api/files/f_a7ghostg', bytes(2 * MB))).status, 413);
      // Sending the same bytes again only replaces them.
      assert.equal((await bob.put('/api/files/f_a7ghost1', bytes(2 * MB))).status, 200);
      assert.equal(ws().usedTotal(), before + 2 * MB);
      // Their item arriving brings them along: counted once, where the item is.
      assert.equal(reason(await put(bob, newItem({ id: 'f_a7ghost1', name: 'g.bin', size: 2 * MB }))), undefined);
      assert.equal(ws().usedTotal(), before + 2 * MB);
      assert.equal(ws().pendingBytes.has('f_a7ghost1'), false);
    } finally { ws().org = org; }
  });

  test('S3: nobody can read bytes back before their item arrives, not even whoever sent them', async () => {
    assert.equal((await bob.put('/api/files/f_a7read', bytes(10 * KB))).status, 200);
    assert.equal((await bob.get('/api/files/f_a7read')).status, 404);
    assert.equal((await ann.get('/api/files/f_a7read')).status, 404);
    // Nor copied to another key that waits for its item (a way to keep them).
    assert.equal((await bob.post('/api/files/f_a7read2/copy', { from: 'f_a7read' })).status, 403);
    // Copying them into a file that exists (and counts them) works.
    assert.equal(reason(await put(bob, newItem({ id: 'f_a7dest', name: 'd.bin', size: 10 * KB }))), undefined);
    assert.equal((await bob.post('/api/files/f_a7dest/copy', { from: 'f_a7read' })).status, 200);
    // Once the item arrives, it is readable as any file.
    assert.equal(reason(await put(bob, newItem({ id: 'f_a7read', name: 'r.bin', size: 10 * KB }))), undefined);
    assert.equal((await bob.get('/api/files/f_a7read')).status, 200);
  });

  test('S3: waiting bytes are cleared a day after they were first sent, and sending them again doesn’t renew them', async () => {
    const db = s.app.db;
    assert.equal((await bob.put('/api/files/f_a7old', bytes(KB))).status, 200);
    const first = db.blob('f_a7old');
    // Pretend they were first sent 25 hours ago.
    db.putBlob({ key: 'f_a7old', itemId: 'f_a7old', size: first.size, mime: first.mime, etag: first.etag, uploader: first.uploader, createdAt: Date.now() - 25 * 3600000 });
    const aged = db.blob('f_a7old').created_at;
    assert.equal((await bob.put('/api/files/f_a7old', bytes(2 * KB))).status, 200);
    assert.equal(db.blob('f_a7old').created_at, aged, 'sending again keeps when they were first sent');
    // Bytes of a file that exists get a new time as before.
    assert.equal(reason(await put(bob, newItem({ id: 'f_a7live', name: 'l.bin', size: KB }))), undefined);
    assert.equal((await bob.put('/api/files/f_a7live', bytes(KB))).status, 200);
    await s.app.cleanOrphanBlobs();
    assert.equal(db.blob('f_a7old'), null, 'cleared a day after the first upload');
    assert.equal(ws().pendingBytes.has('f_a7old'), false);
    assert.ok(db.blob('f_a7live'), 'a file’s own bytes stay');
  });

  test('S6: a team folder a member makes counts against that member’s own storage limit', async () => {
    const org = ws().org;
    // Someone with nothing stored yet.
    const bobId = await addUser(s.app, { name: 'Cal', email: 'cal@example.com' });
    const bob = client(s.base); await bob.login('cal@example.com');
    try {
      setOrg({ userQuota: 1 * MB });
      assert.equal(reason(await bob.ops([{ c: 'teams', id: 't_a7b1', op: 'put', v: { id: 't_a7b1', name: 'Bob one', members: [{ userId: bobId, role: 'admin' }] } }])), undefined);
      assert.equal(team('t_a7b1').chargedTo, bobId);
      // Before: 5 GB each, however small his own limit. Now: his own limit holds there too.
      assert.match(reason(await put(bob, newItem({ id: 'f_a7t1', space: 't_a7b1', content: 'a'.repeat(2 * MB) }))), /Not enough storage space in My Folders/);
      assert.equal(reason(await put(bob, newItem({ id: 'f_a7t2', space: 't_a7b1', content: 'a'.repeat(600 * KB) }))), undefined);
      // A second team folder doesn't give him more room: both count together.
      assert.equal(reason(await bob.ops([{ c: 'teams', id: 't_a7b2', op: 'put', v: { id: 't_a7b2', name: 'Bob two', members: [{ userId: bobId, role: 'admin' }] } }])), undefined);
      assert.match(reason(await put(bob, newItem({ id: 'f_a7t3', space: 't_a7b2', content: 'a'.repeat(600 * KB) }))), /Not enough storage space in My Folders/);
      // Nor does his My Folders.
      assert.match(reason(await put(bob, newItem({ id: 'f_a7t4', content: 'a'.repeat(600 * KB) }))), /Not enough storage space in My Folders/);
      // What his browser shows counts it too.
      assert.ok(ws().storageOf(bobId).used >= 600 * KB);
      // He can't take the charge off himself.
      assert.ok(reason(await bob.ops([{ c: 'teams', id: 't_a7b1', op: 'patch', unset: ['chargedTo'], base: { chargedTo: hashValue(bobId) } }])));
      assert.ok(reason(await bob.ops([{ c: 'teams', id: 't_a7b1', op: 'patch', set: { chargedTo: annId }, base: { chargedTo: hashValue(bobId) } }])));
      assert.equal(team('t_a7b1').chargedTo, bobId);
      // A member's team created with someone else named is still charged to its maker.
      assert.equal(reason(await bob.ops([{ c: 'teams', id: 't_a7b3', op: 'put', v: { id: 't_a7b3', name: 'Bob three', chargedTo: annId, members: [{ userId: bobId, role: 'admin' }] } }])), undefined);
      assert.equal(team('t_a7b3').chargedTo, bobId);
      // Moving between his own places (his team folders, his My Folders) adds nothing to what he uses.
      const mine = ws().storageOf(bobId).used;
      assert.equal(reason(await patchItem(bob, 'f_a7t2', { space: 't_a7b3', parentId: null })), undefined);
      assert.equal(reason(await patchItem(bob, 'f_a7t2', { space: 'my', parentId: null })), undefined);
      assert.equal(reason(await patchItem(bob, 'f_a7t2', { space: 't_a7b1', parentId: null })), undefined);
      assert.equal(ws().storageOf(bobId).used, mine);
      // An admin's team folder isn't charged to anyone.
      assert.equal(reason(await ann.ops([{ c: 'teams', id: 't_a7a', op: 'put', v: { id: 't_a7a', name: 'Ann', quota: 50 * 1024 ** 3, members: [{ userId: annId, role: 'admin' }, { userId: bobId, role: 'editor' }] } }])), undefined);
      assert.equal(team('t_a7a').chargedTo, undefined);
      assert.equal(reason(await put(bob, newItem({ id: 'f_a7t5', space: 't_a7a', content: 'a'.repeat(2 * MB) }))), undefined);
      // An admin who sets the team folder's own limit takes it over: it no longer counts against Bob's.
      assert.equal(reason(await ann.ops([{ c: 'teams', id: 't_a7b2', op: 'patch', set: { quota: 50 * 1024 ** 3 }, base: { quota: hashValue(team('t_a7b2').quota) } }])), undefined);
      assert.equal(team('t_a7b2').chargedTo, undefined);
      assert.equal(reason(await put(bob, newItem({ id: 'f_a7t6', space: 't_a7b2', content: 'a'.repeat(2 * MB) }))), undefined);
    } finally { ws().org = org; }
  });

  test('S7: moving between My Folders and a team folder adds nothing to the organization’s total', async () => {
    const org = ws().org;
    try {
      assert.equal(reason(await ann.ops([{ c: 'teams', id: 't_a7ops', op: 'put', v: { id: 't_a7ops', name: 'Ops', quota: 50 * 1024 ** 3, members: [{ userId: annId, role: 'admin' }, { userId: bobId, role: 'editor' }] } }])), undefined);
      assert.equal(reason(await put(bob, newItem({ id: 'f_a7mv', name: 'big.txt', content: 'm'.repeat(3 * MB) }))), undefined);
      assert.equal(reason(await put(bob, newItem({ id: 'd_a7mv', type: 'folder', name: 'Folder' }))), undefined);
      assert.equal(reason(await put(bob, newItem({ id: 'f_a7mv2', parentId: 'd_a7mv', name: 'in.txt', content: 'n'.repeat(3 * MB) }))), undefined);
      const used = ws().usedTotal();
      setOrg({ quota: used + 1 * MB }); // less room left than either is large
      assert.equal(reason(await patchItem(bob, 'f_a7mv', { space: 't_a7ops', parentId: null })), undefined);
      assert.equal(ws().usedTotal(), used, 'the total didn’t change');
      assert.equal(reason(await patchItem(bob, 'd_a7mv', { space: 't_a7ops', parentId: null })), undefined);
      assert.equal(ws().items.f_a7mv2.space, 't_a7ops');
      assert.equal(ws().usedTotal(), used);
      // A move that also adds contents is still checked for what it adds.
      assert.equal(reason(await put(bob, newItem({ id: 'f_a7mv4', name: 'grow.txt', content: 'g' }))), undefined);
      assert.match(reason(await patchItem(bob, 'f_a7mv4', { space: 't_a7ops', parentId: null, content: 'g'.repeat(2 * MB) })) || '', /Not enough storage space in your organization/);
      // Adding new bytes is still refused.
      assert.match(reason(await put(bob, newItem({ id: 'f_a7mv3', content: 'x'.repeat(2 * MB) }))), /Not enough storage space in your organization/);
    } finally { ws().org = org; }
  });

  test('D4: the organization’s total is an Admin Console setting, "No limit" by default', async () => {
    assert.equal(ws().org.quota, 0, 'a new installation has no organization limit');
    const org = ws().org;
    setOrg({ userQuota: 0 });
    // Bigger than the old built-in 1 TB is accepted without a limit set.
    assert.equal(reason(await put(bob, newItem({ id: 'f_a7d4', name: 'huge.bin', size: 2 * 1024 ** 4 }))), undefined);
    const one = 1024 ** 4;
    assert.equal(reason(await orgPatch(ann, { quota: 10 * MB })), undefined);
    assert.equal(ws().org.quota, 10 * MB);
    assert.equal(ws().org.quotaSetByAdmin, true);
    assert.match(reason(await put(bob, newItem({ id: 'f_a7d4b', content: 'x'.repeat(11 * MB) }))) || '', /Not enough storage space in your organization/);
    // Members can't change it; nonsense is refused.
    assert.ok(reason(await orgPatch(bob, { quota: 0 })));
    for (const bad of [-1, 1.5, '5', null]) assert.ok(reason(await orgPatch(ann, { quota: bad })), `refused: ${bad}`);
    assert.ok(reason(await orgPatch(ann, { userQuota: -5 })));
    assert.equal(ws().org.quota, 10 * MB);
    assert.equal(reason(await orgPatch(ann, { quota: one })), undefined);
    assert.equal(reason(await orgPatch(ann, { quota: 0 })), undefined);
    assert.equal(ws().org.quota, 0);
    ws().org = { ...ws().org, userQuota: org.userQuota };
  });
});

describe('audit 7 D4: organizations with the old built-in 1 TB', () => {
  test('become "No limit" when the server starts; one an admin chose stays', async () => {
    let s = await startServer();
    const dir = s.dataDir;
    s.app.ws.org = { ...s.app.ws.org, quota: 1024 ** 4 };
    delete s.app.ws.org.quotaSetByAdmin;
    s.app.db.putEntity('org', 'org', 0, s.app.ws.org);
    await s.close();
    s = await startServer(dir);
    assert.equal(s.app.ws.org.quota, 0);
    s.app.ws.org = { ...s.app.ws.org, quota: 1024 ** 4, quotaSetByAdmin: true };
    s.app.db.putEntity('org', 'org', 0, s.app.ws.org);
    await s.close();
    s = await startServer(dir);
    assert.equal(s.app.ws.org.quota, 1024 ** 4, 'chosen by an admin: kept');
    await s.close();
  });
});
