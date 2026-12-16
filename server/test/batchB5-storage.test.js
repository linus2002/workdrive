// Audit 5, batch B (storage): comments and markup are bounded per item (S8); each person's storage figure comes from
// the server, counted as the quota counts it, in the snapshot and in live updates (D1); an upload the server refused
// leaves no bytes behind once the browser deletes them (D3).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';
import { MAX_DISCUSSION_BYTES, discussionProblem } from '../lib/validate.js';

const KB = 1024;
const reason = (r) => r.data.rejected?.[0]?.reason;
const put = (c, v) => c.ops([{ c: 'items', id: v.id, op: 'put', v }]);
const patchOf = (s, id, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.items[id][k])])) });
const comment = (i, userId, size) => ({ id: `c${i}`, userId, text: 'x'.repeat(size), at: Date.now(), parentId: null, resolved: false });

describe('audit 5 batch B: storage', () => {
  let s; let ada; let bob; let adaId; let bobId;
  before(async () => {
    s = await startServer();
    adaId = await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    ada = client(s.base); bob = client(s.base);
    await ada.login('ada@example.com'); await bob.login('bob@example.com');
  });
  after(() => s.close());
  const quota = (n) => { s.app.ws.org = { ...s.app.ws.org, userQuota: n }; };

  test('S8: discussionProblem bounds comments and markup together, and lets an item over the limit shrink', () => {
    const big = { comments: [{ id: 'a', text: 'x'.repeat(MAX_DISCUSSION_BYTES) }] };
    assert.match(discussionProblem(null, big), /too many comments and markup/);
    assert.equal(discussionProblem(null, { comments: [{ id: 'a', text: 'short' }], annotations: [] }), null);
    assert.equal(discussionProblem(big, { comments: [] }), null);
    assert.equal(discussionProblem(big, big), null, 'no bigger than before: allowed (resolving, deleting)');
    assert.match(discussionProblem(big, { ...big, annotations: [{ id: 'm' }] }), /too many/);
  });

  test('S8: a commenter can’t bloat a shared item with comments or markup', async () => {
    assert.equal(reason(await put(ada, newItem({ id: 'f_s8', sharedWith: [{ userId: bobId, role: 'commenter' }] }))), undefined);
    // Comments up to about 1.5 MB are fine (each comment is at most 20,000 characters).
    const many = Array.from({ length: 75 }, (_, i) => comment(i, bobId, 19000));
    assert.equal(reason(await bob.ops([patchOf(s, 'f_s8', { comments: many })])), undefined);
    // More comments past 2 MB: refused, with a clear reason.
    const more = [...s.app.ws.items.f_s8.comments, ...Array.from({ length: 40 }, (_, i) => comment(100 + i, bobId, 19000))];
    assert.match(reason(await bob.ops([patchOf(s, 'f_s8', { comments: more })])), /too many comments and markup/);
    // Markup counts toward the same total.
    const marks = Array.from({ length: 50 }, (_, i) => ({ id: `m${i}`, by: bobId, at: Date.now(), path: 'M'.repeat(19000) }));
    assert.match(reason(await bob.ops([patchOf(s, 'f_s8', { annotations: marks })])), /too many comments and markup/);
    assert.equal((s.app.ws.items.f_s8.annotations || []).length, 0);
    // A new item can't start that big either (a copy carrying its own comments).
    const copy = { ...newItem({ id: 'f_s8c' }), comments: Array.from({ length: 120 }, (_, i) => comment(i, bobId, 19000)) };
    assert.match(reason(await put(bob, copy)), /too many comments and markup/);
    // Deleting comments always works.
    assert.equal(reason(await bob.ops([patchOf(s, 'f_s8', { comments: [] })])), undefined);
    // Everyone's snapshot stays small.
    assert.ok(JSON.stringify(await ada.state()).length < MAX_DISCUSSION_BYTES);
  });

  test('D1: the snapshot carries my usage counted as the quota counts it (by owner, wherever the file is)', async () => {
    quota(1000 * KB);
    try {
      // Ada shares a folder with Bob as editor; Bob uploads 70 KB into it and 40 KB into his own folders.
      assert.equal(reason(await put(ada, newItem({ id: 'd_q', type: 'folder', sharedWith: [{ userId: bobId, role: 'editor' }] }))), undefined);
      assert.equal((await bob.put('/api/files/f_d1a', Buffer.alloc(70 * KB, 1))).status, 200);
      assert.equal(reason(await put(bob, newItem({ id: 'f_d1a', parentId: 'd_q', size: 70 * KB }))), undefined);
      assert.equal((await bob.put('/api/files/f_d1b', Buffer.alloc(40 * KB, 2))).status, 200);
      assert.equal(reason(await put(bob, newItem({ id: 'f_d1b', size: 40 * KB }))), undefined);
      const bs = await bob.state();
      assert.equal(bs.storage.used, s.app.ws.usage.get(`my:${bobId}`));
      assert.ok(bs.storage.used >= 110 * KB, 'both of Bob’s uploads count for Bob');
      assert.equal(bs.storage.quota, 1000 * KB);
      // Bob's file in Ada's folder counts for Bob, not Ada.
      const as = await ada.state();
      assert.equal(as.storage.used, s.app.ws.usage.get(`my:${adaId}`) || 0);
      assert.ok(as.storage.used < 70 * KB);
    } finally { quota(0); }
  });

  test('D1: team usage goes to members (and admins), as the team quota counts it', async () => {
    const team = { id: 't_b5', name: 'Ops', members: [{ userId: bobId, role: 'editor' }], quota: 500 * KB };
    s.app.ws.lists.get('teams').map.set('t_b5', { ord: 0, v: team });
    s.app.ws.arrays?.delete('teams');
    assert.equal(reason(await put(bob, newItem({ id: 'f_tb', space: 't_b5', content: 'a'.repeat(30 * KB) }))), undefined);
    assert.equal((await bob.state()).storage.teams.t_b5, s.app.ws.usage.get('t_b5'));
    assert.ok((await ada.state()).storage.teams.t_b5 >= 30 * KB, 'admins see every team');
    const carl = await addUser(s.app, { name: 'Carl', email: 'carl@example.com' });
    assert.equal(s.app.ws.storageOf(carl).teams.t_b5, undefined, 'not to non-members');
  });

  test('D1: a change to my usage reaches my open windows as a live update', async () => {
    const live = await liveStream(s.base, bob);
    try {
      const before = s.app.ws.storageOf(bobId).used;
      assert.equal((await bob.put('/api/files/f_d1c', Buffer.alloc(25 * KB, 3))).status, 200);
      assert.equal(reason(await put(bob, newItem({ id: 'f_d1c', size: 25 * KB }))), undefined);
      const ev = await until(() => live.events.flatMap((e) => (e.ev === 'delta' ? e.d.changes : [])).find((ch) => ch.c === 'storage' && ch.v.used >= before + 25 * KB));
      assert.equal(ev.id, bobId);
      // Nothing more is sent while the figure stays the same.
      const n = live.events.length;
      await bob.ops([patchOf(s, 'f_d1c', { name: 'renamed.txt' })]);
      await new Promise((r) => setTimeout(r, 100));
      assert.ok(!live.events.slice(n).some((e) => e.ev === 'delta' && e.d.changes.some((ch) => ch.c === 'storage')));
    } finally { live.close(); }
  });

  test('D3: an upload the server refused can be deleted by its uploader, freeing the space', async () => {
    quota(1);
    try {
      assert.equal((await bob.put('/api/files/f_d3', Buffer.alloc(10 * KB, 4))).status, 200);
      assert.match(reason(await put(bob, newItem({ id: 'f_d3', size: 10 * KB }))), /Not enough storage space in My Folders/);
      assert.ok(s.app.db.blob('f_d3'), 'the bytes are still there');
      assert.equal((await bob.req('DELETE', '/api/files/f_d3')).status, 200);
      assert.ok(!s.app.db.blob('f_d3'), 'gone');
    } finally { quota(0); }
  });
});
