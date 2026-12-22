// Audit 6 (server storage): live editing can't hold content the server won't save (S1); earlier versions' contents
// count toward storage quotas (S2); team folders members make start small, and the organization's total is a hard
// limit (S3).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';
import { MEMBER_TEAM_QUOTA } from '../lib/workspace.js';
import { IDLE_FAILED_SAVES } from '../lib/rooms.js';

const KB = 1024;
const MB = 1024 * KB;
const reason = (r) => r.data.rejected?.[0]?.reason;
const put = (c, v) => c.ops([{ c: 'items', id: v.id, op: 'put', v }]);

describe('audit 6: server storage', () => {
  let s; let ann; let bob; let gus; let annId; let bobId; let gusId; let live; let annLive;
  before(async () => {
    s = await startServer(undefined, { roomCloseMs: 30 });
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com', role: 'Admin' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    gusId = await addUser(s.app, { name: 'Gus', email: 'gus@partner.example', role: 'Guest' });
    ann = client(s.base); bob = client(s.base); gus = client(s.base);
    await ann.login('ann@example.com'); await bob.login('bob@example.com'); await gus.login('gus@partner.example');
    [live, annLive] = await Promise.all([liveStream(s.base, bob), liveStream(s.base, ann)]);
  });
  after(() => { live.close(); annLive.close(); return s.close(); });
  const ws = () => s.app.ws;
  const quota = (n) => { ws().org = { ...ws().org, userQuota: n }; };
  const used = (id) => ws().usage.get(`my:${id}`) || 0;
  const rooms = () => s.app.rooms._rooms;
  const room = (c, l, id, path, body, cid = 'x') => c.post(`/api/rooms/${id}/${path}`, { conn: l.connId, cid, ...body });
  /** An empty .docx of Bob's, open live (joined and seeded): the room's seq. */
  const openDoc = async (id, cid = id) => {
    assert.equal(reason(await put(bob, { ...newItem({ id, name: `${id}.docx` }), ext: 'docx', html: null })), undefined);
    const j = await room(bob, live, id, 'join', { kind: 'doc' }, cid);
    assert.equal(j.status, 200);
    const sd = await room(bob, live, id, 'seed', { content: { head: '<div class="wd-doc">', blocks: [] }, rev: j.data.rev }, cid);
    assert.equal(sd.status, 200);
    return sd.data.seq;
  };
  const para = (bid, n) => ({ t: 'put', id: bid, after: null, html: `<p data-bid="${bid}">${'z'.repeat(n)}</p>` });

  test('S1: live changes that don’t fit the storage quota are refused when sent, and normal editing still saves', async () => {
    quota(1 * MB);
    try {
      const seq = await openDoc('f_s1a');
      const big = await room(bob, live, 'f_s1a', 'ops', { base: seq, ops: [para('b1', 1.5 * MB)] }, 'f_s1a');
      assert.equal(big.status, 413);
      assert.equal(big.data.code, 'quota');
      assert.match(big.data.error, /Not enough storage space in My Folders/);
      const r = rooms().get('f_s1a');
      assert.equal(r.content.blocks.length, 0, 'the refused change was taken back out');
      assert.ok(r.unsaved < 100, 'nothing of it is held');
      // A change that fits goes through and is saved as before.
      const ok = await room(bob, live, 'f_s1a', 'ops', { base: seq, ops: [para('b2', 100)] }, 'f_s1a');
      assert.equal(ok.status, 200);
      s.app.rooms.flushAll();
      assert.match(ws().items.f_s1a.html, /data-bid="b2"/);
      assert.equal(rooms().get('f_s1a').unsaved, 0, 'saved');
      // Unsaved edits in the same My Folders count together: two files of 600 KB don't fit in 1 MB.
      const seq2 = await openDoc('f_s1b');
      const seq3 = await openDoc('f_s1c');
      assert.equal((await room(bob, live, 'f_s1b', 'ops', { base: seq2, ops: [para('c1', 600 * KB)] }, 'f_s1b')).status, 200);
      const second = await room(bob, live, 'f_s1c', 'ops', { base: seq3, ops: [para('d1', 600 * KB)] }, 'f_s1c');
      assert.equal(second.status, 413);
      assert.equal(second.data.code, 'quota');
      // Shrinking always works.
      assert.equal((await room(bob, live, 'f_s1b', 'ops', { base: seq2 + 1, ops: [para('c1', 10)] }, 'f_s1b')).status, 200);
    } finally {
      quota(0);
      for (const id of ['f_s1a', 'f_s1b', 'f_s1c']) s.app.rooms.leave(live.connId, id, id);
    }
  });

  test('S1: unsaved live edits count toward the server’s memory for contents, and changes past it are refused', async () => {
    const w = ws();
    const was = w.contentBudget;
    try {
      const seq = await openDoc('f_s1m');
      w.contentBudget = w.contentTotal + w.liveContent() + 1 * MB;
      const big = await room(bob, live, 'f_s1m', 'ops', { base: seq, ops: [para('m1', 2 * MB)] }, 'f_s1m');
      assert.equal(big.status, 507);
      assert.equal(big.data.code, 'content_full');
      assert.equal(rooms().get('f_s1m').content.blocks.length, 0);
      // 700 KB fits, and is held unsaved in memory: other contents can't take that room as well.
      assert.equal((await room(bob, live, 'f_s1m', 'ops', { base: seq, ops: [para('m2', 700 * KB)] }, 'f_s1m')).status, 200);
      assert.ok(w.liveContent() >= 700 * KB);
      assert.match(reason(await put(ann, newItem({ id: 'f_s1m2', content: 'a'.repeat(500 * KB) }))), /no room for more file contents/);
      // Saving the room's own edits is not counted twice.
      s.app.rooms.flushAll();
      assert.match(w.items.f_s1m.html, /data-bid="m2"/);
      assert.equal(w.liveContent(), 0);
    } finally {
      w.contentBudget = was;
      s.app.rooms.leave(live.connId, 'f_s1m', 'f_s1m');
    }
  });

  test('S1: a room nobody has open lets go of edits it can’t save after a bounded number of tries (logged)', async () => {
    const errors = [];
    const logErr = console.error;
    console.error = (...a) => { errors.push(a.join(' ')); };
    try {
      const seq = await openDoc('f_s1d');
      assert.equal((await room(bob, live, 'f_s1d', 'ops', { base: seq, ops: [para('e1', 200 * KB)] }, 'f_s1d')).status, 200);
      // The quota goes down before the edits are saved: they can't be saved by trying again.
      quota(100 * KB);
      s.app.rooms.leave(live.connId, 'f_s1d', 'f_s1d');
      await until(() => !rooms().has('f_s1d'), 5000);
      assert.ok(errors.some((e) => /Gave up saving live edits to f_s1d after \d+ attempts \(quota\)/.test(e)), errors.join('\n'));
      assert.ok(errors.filter((e) => /Couldn’t save live edits to f_s1d|Couldn't save live edits to f_s1d/.test(e)).length >= IDLE_FAILED_SAVES);
      assert.equal(ws().items.f_s1d.html ?? null, null, 'the file keeps what was saved');
      quota(0);
      // Failures that usually pass (disk full, database busy) are still tried again, and saved once they work.
      const seq2 = await openDoc('f_s1e');
      assert.equal((await room(bob, live, 'f_s1e', 'ops', { base: seq2, ops: [para('f1', 100)] }, 'f_s1e')).status, 200);
      const w = ws();
      const patchItem = w.patchItem;
      let tries = 0;
      w.patchItem = () => { tries++; throw new Error('database is locked (test)'); };
      try {
        s.app.rooms.leave(live.connId, 'f_s1e', 'f_s1e');
        await until(() => tries > IDLE_FAILED_SAVES + 2, 5000);
        assert.ok(rooms().has('f_s1e'), 'kept: the failure may pass');
      } finally { w.patchItem = patchItem; }
      await until(() => !rooms().has('f_s1e'), 5000);
      assert.match(w.items.f_s1e.html, /data-bid="f1"/, 'saved once it worked again');
    } finally { console.error = logErr; quota(0); }
  });

  test('S2: new versions’ contents count toward the quota, and a version that doesn’t fit is refused (guests too)', async () => {
    quota(1 * MB);
    try {
      for (const [c, uid, who] of [[bob, bobId, 'b'], [gus, gusId, 'g']]) {
        const id = `f_s2${who}`;
        assert.equal(reason(await put(c, newItem({ id, name: 'v.txt', content: 'small' }))), undefined);
        const base = used(uid);
        const cur = ws().items[id];
        const vers = [{ id: 'v_1', no: 1, at: Date.now(), size: 5, note: '', content: 'q'.repeat(2 * MB) }, ...(cur.versions || [])];
        const r = await c.ops([{ c: 'items', id, op: 'patch', set: { versions: vers, version: 2 }, base: { versions: hashValue(cur.versions), version: hashValue(cur.version) } }]);
        assert.match(reason(r), /Not enough storage space in My Folders/);
        assert.equal(ws().db.versionData(id, 'v_1'), null, 'nothing stored');
        assert.equal(used(uid), base);
      }
    } finally { quota(0); }
  });

  test('S2: version contents are counted, deleting versions gives the space back, and old data is counted on start', async () => {
    const id = 'f_s2c';
    assert.equal(reason(await put(bob, newItem({ id, name: 'c.txt', content: 'small' }))), undefined);
    const base = used(bobId);
    let cur = ws().items[id];
    const vers = [{ id: 'v_a', no: 1, at: Date.now(), size: 5, note: '', content: 'q'.repeat(300 * KB) }, ...(cur.versions || [])];
    assert.equal(reason(await bob.ops([{ c: 'items', id, op: 'patch', set: { versions: vers, version: 2 }, base: { versions: hashValue(cur.versions), version: hashValue(cur.version) } }])), undefined);
    assert.ok(ws().db.versionData(id, 'v_a'), 'stored apart');
    assert.ok(ws().items[id].versions[0].stored);
    assert.ok(used(bobId) - base >= 300 * KB, 'counted');
    // Read again from the database (a restart, or after a failed request): still counted.
    ws().load();
    assert.ok(used(bobId) - base >= 300 * KB, 'counted after loading');
    // Deleting the version gives the space back at once.
    cur = ws().items[id];
    assert.equal(reason(await bob.ops([{ c: 'items', id, op: 'patch', set: { versions: [] }, base: { versions: hashValue(cur.versions) } }])), undefined);
    assert.ok(used(bobId) - base < 1 * KB);
    ws().cleanVersionData();
    assert.equal(ws().db.versionData(id, 'v_a'), null);
  });

  test('S2: automatic versions kept by live editing count too', async () => {
    const seq = await openDoc('f_s2r');
    assert.equal((await room(bob, live, 'f_s2r', 'ops', { base: seq, ops: [para('g1', 200 * KB)] }, 'f_s2r')).status, 200);
    s.app.rooms.flushAll();
    const one = ws().counted.get('f_s2r');
    // The next round of editing keeps the content as it was as a version.
    ws().items.f_s2r = { ...ws().items.f_s2r, autoVersionAt: 0 };
    assert.equal((await room(bob, live, 'f_s2r', 'ops', { base: seq + 1, ops: [para('g2', 10)] }, 'f_s2r')).status, 200);
    s.app.rooms.flushAll();
    assert.equal(ws().items.f_s2r.versions.length, 1);
    assert.ok(ws().counted.get('f_s2r') >= one + 200 * KB, 'the version’s contents are counted');
    s.app.rooms.leave(live.connId, 'f_s2r', 'f_s2r');
  });

  test('S3: a team folder a member makes starts at 5 GB; an admin’s keeps its own, and an admin can raise it', async () => {
    assert.equal(reason(await bob.ops([{ c: 'teams', id: 't_bob', op: 'put', v: { id: 't_bob', name: 'Bob stash', quota: 50 * 1024 ** 3, members: [{ userId: bobId, role: 'admin' }] } }])), undefined);
    const team = () => ws().lists.get('teams').map.get('t_bob').v;
    assert.equal(team().quota, MEMBER_TEAM_QUOTA);
    assert.equal(MEMBER_TEAM_QUOTA, 5 * 1024 ** 3);
    // Bob can't raise it himself.
    assert.ok(reason(await bob.ops([{ c: 'teams', id: 't_bob', op: 'patch', set: { quota: 50 * 1024 ** 3 }, base: { quota: hashValue(team().quota) } }])));
    assert.equal(team().quota, MEMBER_TEAM_QUOTA);
    assert.equal(reason(await ann.ops([{ c: 'teams', id: 't_bob', op: 'patch', set: { quota: 50 * 1024 ** 3 }, base: { quota: hashValue(team().quota) } }])), undefined);
    assert.equal(team().quota, 50 * 1024 ** 3);
    assert.equal(reason(await ann.ops([{ c: 'teams', id: 't_ann', op: 'put', v: { id: 't_ann', name: 'Ann team', quota: 50 * 1024 ** 3, members: [{ userId: annId, role: 'admin' }] } }])), undefined);
    assert.equal(ws().lists.get('teams').map.get('t_ann').v.quota, 50 * 1024 ** 3);
  });

  test('S3: the organization’s total quota is a hard limit, wherever the file goes', async () => {
    const w = ws();
    const org = w.org;
    try {
      w.org = { ...org, quota: w.usedTotal() + 1 * MB };
      assert.match(reason(await put(bob, newItem({ id: 'f_s3a', space: 't_bob', content: 'a'.repeat(2 * MB) }))), /Not enough storage space in your organization/);
      assert.match(reason(await put(bob, newItem({ id: 'f_s3b', content: 'a'.repeat(2 * MB) }))), /Not enough storage space in your organization/);
      assert.equal(reason(await put(bob, newItem({ id: 'f_s3c', space: 't_bob', content: 'a'.repeat(500 * KB) }))), undefined);
      // Stored bytes are checked the same way.
      assert.match(reason(await put(bob, newItem({ id: 'f_s3d', space: 't_bob', name: 'big.bin', size: 2 * MB }))), /Not enough storage space in your organization/);
      assert.equal(reason(await put(bob, newItem({ id: 'f_s3e', space: 't_bob', name: 'e.bin', size: 10 }))), undefined);
      const up = await bob.put('/api/files/f_s3e', new Uint8Array(2 * MB).fill(65));
      assert.equal(up.status, 413, 'bytes over the organization’s total are refused');
      // 0: no organization limit.
      w.org = { ...org, quota: 0 };
      assert.equal(reason(await put(bob, newItem({ id: 'f_s3f', space: 't_bob', content: 'a'.repeat(2 * MB) }))), undefined);
    } finally { w.org = org; }
  });
});
