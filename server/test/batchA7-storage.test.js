// Audit 7 (server storage): a live edit the server accepted is saved even when the automatic version doesn't fit
// the storage quota (S2); kept previous bytes stay within the Admin Console limits (S4); one place can't take the
// whole memory for file contents (S8).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { MAX_CONTENT_TOTAL, contentShareOf } from '../lib/workspace.js';

const KB = 1024;
const MB = 1024 * KB;
const reason = (r) => r.data.rejected?.[0]?.reason;
const put = (c, v) => c.ops([{ c: 'items', id: v.id, op: 'put', v }]);

describe('audit 7: server storage', () => {
  let s; let ann; let bob; let annId; let bobId; let live;
  before(async () => {
    s = await startServer(undefined, { roomCloseMs: 30, quiet: true });
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com', role: 'Admin' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    ann = client(s.base); bob = client(s.base);
    await ann.login('ann@example.com'); await bob.login('bob@example.com');
    live = await liveStream(s.base, bob);
  });
  after(() => { live.close(); return s.close(); });
  const ws = () => s.app.ws;
  const setOrg = (o) => { ws().org = { ...ws().org, ...o }; };
  const used = (id) => ws().usage.get(`my:${id}`) || 0;
  const rooms = () => s.app.rooms._rooms;
  const room = (c, l, id, path, body, cid = 'x') => c.post(`/api/rooms/${id}/${path}`, { conn: l.connId, cid, ...body });
  const openDoc = async (id, cid = id) => {
    assert.equal(reason(await put(bob, { ...newItem({ id, name: `${id}.docx` }), ext: 'docx', html: null })), undefined);
    const j = await room(bob, live, id, 'join', { kind: 'doc' }, cid);
    assert.equal(j.status, 200);
    const sd = await room(bob, live, id, 'seed', { content: { head: '<div class="wd-doc">', blocks: [] }, rev: j.data.rev }, cid);
    assert.equal(sd.status, 200);
    return sd.data.seq;
  };
  const para = (bid, n) => ({ t: 'put', id: bid, after: null, html: `<p data-bid="${bid}">${'z'.repeat(n)}</p>` });

  test('S2: an accepted live edit is saved even when the automatic version doesn’t fit the storage quota', async () => {
    setOrg({ userQuota: 1 * MB });
    const errors = [];
    try {
      const seq = await openDoc('f_s2');
      // 700 KB of 1 MB: fits, and is saved (the first save keeps no version: there was nothing before).
      assert.equal((await room(bob, live, 'f_s2', 'ops', { base: seq, ops: [para('a1', 700 * KB)] }, 'f_s2')).status, 200);
      s.app.rooms.flushAll();
      assert.match(ws().items.f_s2.html, /data-bid="a1"/);
      const versions = (ws().items.f_s2.versions || []).length;
      // One more paragraph: accepted (it fits)...
      const r = rooms().get('f_s2');
      const ok = await room(bob, live, 'f_s2', 'ops', { base: r.seq, ops: [{ ...para('a2', 50), after: 'a1' }] }, 'f_s2');
      assert.equal(ok.status, 200);
      // ...but an automatic version of the 700 KB before it doesn't: the edit is saved without it, never dropped.
      const log = console.error; console.error = (...a) => errors.push(a.join(' '));
      try { s.app.rooms.flushAll(); } finally { console.error = log; }
      assert.match(ws().items.f_s2.html, /data-bid="a2"/, 'the accepted edit is saved');
      assert.equal(rooms().get('f_s2')?.saveError ?? null, null);
      assert.equal((ws().items.f_s2.versions || []).length, versions, 'no version that would go over the quota');
      assert.ok(used(bobId) <= 1 * MB, 'still within the quota');
      assert.ok(!errors.some((e) => /Couldn't save live edits to f_s2/.test(e)), errors.join('\n'));
    } finally {
      setOrg({ userQuota: 0 });
      s.app.rooms.leave(live.connId, 'f_s2', 'f_s2');
    }
  });

  test('S2: with room for it, the automatic version is still kept', async () => {
    const seq = await openDoc('f_s2b');
    assert.equal((await room(bob, live, 'f_s2b', 'ops', { base: seq, ops: [para('b1', 10 * KB)] }, 'f_s2b')).status, 200);
    s.app.rooms.flushAll();
    const r = rooms().get('f_s2b');
    assert.equal((await room(bob, live, 'f_s2b', 'ops', { base: r.seq, ops: [{ ...para('b2', 50), after: 'b1' }] }, 'f_s2b')).status, 200);
    s.app.rooms.flushAll();
    assert.match(ws().items.f_s2b.html, /data-bid="b2"/);
    assert.equal(ws().items.f_s2b.versions.length, 1);
    s.app.rooms.leave(live.connId, 'f_s2b', 'f_s2b');
  });

  test('S4: kept previous bytes are trimmed to the Admin Console limits (My Folders and the organization total)', async () => {
    const limit = used(bobId) + 1 * MB; // (Bob has other files already)
    setOrg({ userQuota: limit, quota: 0 });
    const priorsOf = () => s.app.db.priorBlobs();
    const priorBytes = () => priorsOf().reduce((n, b) => n + b.size, 0);
    try {
      const N = 300 * KB;
      for (let f = 0; f < 3; f++) {
        const id = `f_p${f}`;
        assert.equal(reason(await put(bob, { ...newItem({ id, name: `p${f}.bin` }), ownerId: bobId })), undefined);
        for (let k = 0; k < 4; k++) assert.equal((await bob.put(`/api/files/${id}`, new Uint8Array(N).fill(10 * f + k))).status, 200);
        assert.equal((await bob.put(`/api/files/${id}`, new Uint8Array(1).fill(1))).status, 200);
      }
      await s.app.trimPriorsToQuotas();
      await until(() => used(bobId) + priorBytes() <= limit);
      assert.ok(priorBytes() > 600 * KB && priorBytes() <= 1 * MB, String(priorBytes()));
      assert.ok(priorsOf().length > 0, 'the newest are still kept');
      // The newest kept bytes stay, the oldest go.
      const newest = Math.max(...priorsOf().map((b) => b.created_at));
      assert.ok(priorsOf().every((b) => b.created_at >= newest - 60000));
      // The organization's total holds for them too.
      setOrg({ userQuota: 0, quota: used(bobId) + used(annId) + 350 * KB });
      for (let k = 0; k < 3; k++) assert.equal((await bob.put('/api/files/f_p0', new Uint8Array(N).fill(100 + k))).status, 200);
      await s.app.trimPriorsToQuotas();
      await until(() => ws().usedTotal() + priorBytes() <= ws().org.quota);
    } finally { setOrg({ userQuota: 0, quota: 0 }); }
  });

  test('S4: with no limits set, kept previous bytes stay', async () => {
    const id = 'f_pn';
    assert.equal(reason(await put(bob, { ...newItem({ id, name: 'pn.bin' }), ownerId: bobId })), undefined);
    assert.equal((await bob.put(`/api/files/${id}`, new Uint8Array(100 * KB).fill(1))).status, 200);
    assert.equal((await bob.put(`/api/files/${id}`, new Uint8Array(10).fill(2))).status, 200);
    await s.app.trimPriorsToQuotas();
    assert.equal(s.app.db.blobsOfItem(`~prior:${id}`).length, 1);
  });

  test('S8: one person can take only a share of the memory for file contents; others can still add theirs', async () => {
    const w = ws();
    const wasBudget = w.contentBudget;
    const key = `my:${bobId}`;
    const wasBob = w.contentBy.get(key) || 0;
    const budget = w.contentTotal + 100 * MB;
    const share = contentShareOf(budget);
    assert.ok(share >= MAX_CONTENT_TOTAL && share < budget);
    // Bob's My Folders nearly at its share (standing in for 40 MB of his documents).
    const fake = share - 100 * KB - wasBob;
    w.contentBudget = budget;
    w.contentBy.set(key, wasBob + fake);
    w.contentTotal += fake;
    let seq = null;
    try {
      const r = await put(bob, { ...newItem({ id: 'f_s8b', content: 'b'.repeat(200 * KB) }), ownerId: bobId });
      assert.match(reason(r), /used its share of the server’s memory/);
      assert.equal(r.data.rejected[0].code, 'content_full');
      // Ann (and everyone else) still has room.
      assert.equal(reason(await put(ann, { ...newItem({ id: 'f_s8a', content: 'a'.repeat(200 * KB) }), ownerId: annId })), undefined);
      // Small additions within his share still go through.
      assert.equal(reason(await put(bob, { ...newItem({ id: 'f_s8c', content: 'c'.repeat(50 * KB) }), ownerId: bobId })), undefined);
      // Live edits are held to the same share.
      seq = await openDoc('f_s8d');
      const big = await room(bob, live, 'f_s8d', 'ops', { base: seq, ops: [para('d1', 200 * KB)] }, 'f_s8d');
      assert.equal(big.status, 507);
      assert.equal(big.data.code, 'content_full');
      assert.match(big.data.error, /used its share/);
    } finally {
      if (seq != null) s.app.rooms.leave(live.connId, 'f_s8d', 'f_s8d');
      w.contentBudget = wasBudget;
      w.contentTotal -= fake;
      w.contentBy.set(key, (w.contentBy.get(key) || 0) - fake);
    }
  });

  test('S8: the share is counted per place and follows deletes', async () => {
    const w = ws();
    const key = `my:${annId}`;
    const was = w.contentBy.get(key) || 0;
    assert.equal(reason(await put(ann, { ...newItem({ id: 'f_s8e', content: 'e'.repeat(30 * KB) }), ownerId: annId })), undefined);
    assert.ok((w.contentBy.get(key) || 0) - was >= 30 * KB);
    assert.equal(reason(await ann.ops([{ c: 'items', id: 'f_s8e', op: 'del' }])), undefined);
    assert.equal(w.contentBy.get(key) || 0, was);
  });
});
