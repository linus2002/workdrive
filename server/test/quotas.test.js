// Storage quotas from Admin Console are enforced by the server: My Folders per person, and each team folder.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

const MB = 1024 * 1024;

describe('storage quotas', () => {
  let s; let ann; let annId;
  before(async () => {
    s = await startServer();
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    ann = client(s.base);
    await ann.login('ann@example.com');
    s.app.ws.org = { ...s.app.ws.org, userQuota: 10 * MB };
  });
  after(() => s.close());

  const put = (id, extra) => ann.ops([{ c: 'items', id, op: 'put', v: newItem({ id, name: `${id}.pdf`, ...extra }) }]);
  const rejected = (r) => r.data.rejected?.[0]?.reason;
  // A change says what it changes from (the server refuses it if someone else got there first).
  const patch = (id, set) => ann.ops([{ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.items[id][k])])) }]);

  // Stored bytes count (not the size a file says, which anyone who can edit it may set): bytes first, as uploads do.
  const upload = async (id, n, extra) => { assert.equal((await ann.put(`/api/files/${id}`, Buffer.alloc(n, 1))).status, 200); return put(id, { size: n, ...extra }); };

  test('My Folders: a new file or a bigger version over the per-person quota is refused', async () => {
    assert.equal(rejected(await upload('f_q1', 6 * MB)), undefined);
    assert.match(rejected(await upload('f_q2', 5 * MB)), /Not enough storage space/);
    // Bigger bytes, or a file that says it got bigger than there is room for.
    const grow = await ann.put('/api/files/f_q1', Buffer.alloc(11 * MB, 1));
    assert.equal(grow.status, 413);
    assert.match(rejected(await patch('f_q1', { size: 11 * MB })), /Not enough storage space/);
    // Smaller is fine, and deleting frees the space.
    assert.equal((await ann.put('/api/files/f_q1', Buffer.alloc(2 * MB, 1))).status, 200);
    assert.equal(rejected(await patch('f_q1', { size: 2 * MB })), undefined);
    assert.equal(rejected(await upload('f_q3', 7 * MB)), undefined);
    assert.equal(rejected(await ann.ops([{ c: 'items', id: 'f_q3', op: 'del' }])), undefined);
    assert.equal(rejected(await upload('f_q4', 7 * MB)), undefined);
    // Lowering the quota below what's used doesn't block shrinking or deleting.
    s.app.ws.org = { ...s.app.ws.org, userQuota: 1 * MB };
    assert.equal(rejected(await ann.ops([{ c: 'items', id: 'f_q4', op: 'del' }])), undefined);
    s.app.ws.org = { ...s.app.ws.org, userQuota: 0 };
    assert.equal(rejected(await put('f_q5', { size: 500 * MB })), undefined, '0 means no limit');
  });

  test('team folders: moving a folder full of files into a team over its quota is refused', async () => {
    s.app.ws.org = { ...s.app.ws.org, userQuota: 0 };
    const team = { id: 't_q', name: 'Finance', members: [{ userId: annId, role: 'admin' }], quota: 20 * MB };
    s.app.ws.lists.get('teams').map.set('t_q', { ord: 0, v: team });
    s.app.ws.arrays?.delete('teams');
    assert.equal(rejected(await ann.ops([{ c: 'items', id: 'd_q', op: 'put', v: newItem({ id: 'd_q', name: 'Big', type: 'folder' }) }])), undefined);
    for (const n of [1, 2, 3]) assert.equal(rejected(await upload(`f_t${n}`, 8 * MB, { parentId: 'd_q' })), undefined);
    const move = await patch('d_q', { space: 't_q', parentId: null });
    assert.match(rejected(move), /Not enough storage space in Finance/);
    assert.equal(s.app.ws.items.d_q.space, 'my', 'nothing moved');
  });

  test('the real stored size counts, not the size a browser says', async () => {
    const used = s.app.ws.usage.get(`my:${annId}`) || 0; // what earlier tests left
    s.app.ws.org = { ...s.app.ws.org, userQuota: used + 2 * MB };
    const big = Buffer.alloc(3 * MB, 1);
    // Bytes first (as uploads do), then an item claiming 1 byte: refused, the 3 MB on disk count.
    assert.equal((await ann.put('/api/files/f_lie1', big)).status, 200);
    assert.match(rejected(await put('f_lie1', { size: 1 })), /Not enough storage space/);
    // Item first (1 byte), then 3 MB of contents for it: refused by the upload.
    assert.equal(rejected(await put('f_lie2', { size: 1 })), undefined);
    const up = await ann.put('/api/files/f_lie2', big);
    assert.equal(up.status, 413);
    assert.equal(up.data.code, 'quota_exceeded');
    s.app.ws.org = { ...s.app.ws.org, userQuota: 0 };
  });
});
