// Many small uploads at once: what each costs the server stays small (no database notes for one-piece uploads,
// one journal copy per request), and nothing they guarantee is lost on the way.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, addUser, client, newItem } from './helpers.js';

describe('many small uploads', () => {
  let s; let a;
  before(async () => {
    s = await startServer(undefined, { userQuotaMb: 1 });
    await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    a = client(s.base);
    await a.login('ann@example.com');
  });
  after(() => s.close());

  test('an upload sent in one piece is never noted in the database; one with pieces still to come is, until it finishes', async () => {
    const small = crypto.randomBytes(1000);
    const st = await a.post('/api/uploads', { key: 'f_b4one', size: small.length });
    assert.equal(st.status, 200);
    assert.equal(s.app.db.uploadSessions().length, 0, 'nothing written when it starts');
    assert.equal((await a.put(`/api/uploads/${st.data.id}?offset=0`, small)).data.offset, small.length);
    assert.equal(s.app.db.uploadSessions().length, 0, 'complete in one piece: nothing to resume');
    assert.equal((await a.get(`/api/uploads/${st.data.id}`)).data.offset, small.length, 'still known while it runs');
    const done = await a.post(`/api/uploads/${st.data.id}/finish`);
    assert.equal(done.status, 200);
    assert.equal(done.data.etag, crypto.createHash('sha256').update(small).digest('hex').slice(0, 32));

    const big = crypto.randomBytes(3000);
    const st2 = await a.post('/api/uploads', { key: 'f_b4two', size: big.length });
    await a.put(`/api/uploads/${st2.data.id}?offset=0`, big.subarray(0, 1000));
    const rows = s.app.db.uploadSessions();
    assert.equal(rows.length, 1, 'more to come: kept across a restart');
    assert.equal(rows[0].size, 1000);
    await a.put(`/api/uploads/${st2.data.id}?offset=1000`, big.subarray(1000, 2000));
    assert.equal(s.app.db.uploadSessions()[0].size, 2000, 'its length is kept up to date');
    await a.put(`/api/uploads/${st2.data.id}?offset=2000`, big.subarray(2000));
    assert.equal((await a.post(`/api/uploads/${st2.data.id}/finish`)).status, 200);
    assert.equal(s.app.db.uploadSessions().length, 0, 'forgotten once stored');
    // Cancelling one that was noted removes its note too.
    const st3 = await a.post('/api/uploads', { key: 'f_b4three', size: 10 });
    await a.put(`/api/uploads/${st3.data.id}?offset=0`, crypto.randomBytes(4));
    assert.equal(s.app.db.uploadSessions().length, 1);
    assert.equal((await a.req('DELETE', `/api/uploads/${st3.data.id}`)).status, 200);
    assert.equal(s.app.db.uploadSessions().length, 0);
  });

  test('bytes sent before their items become those files when a batch of them arrives in one request', async () => {
    const keys = Array.from({ length: 30 }, (_, i) => `f_b4wait${i}`);
    for (const key of keys) assert.equal((await a.put(`/api/files/${key}`, Buffer.from(`bytes of ${key}`))).status, 200);
    // The files arrive in one request (as the app sends a batch of finished uploads).
    const r = await a.ops(keys.map((id) => ({ c: 'items', id, op: 'put', v: newItem({ id, name: `${id}.txt`, size: `bytes of ${id}`.length }) })));
    assert.equal(r.status, 200);
    assert.equal(r.data.rejected.length, 0);
    for (const key of keys) assert.equal(String((await a.get(`/api/files/${key}`)).data), `bytes of ${key}`);
    // One journal entry each, all from the one request.
    const journal = [...s.app.ws.lists.get('journal').map.values()].map((e) => e.v);
    for (const key of keys) assert.equal(journal.filter((e) => e.itemId === key && e.kind === 'create').length, 1);
  });

  test('the storage limit still holds for uploads sent in one request', async () => {
    const tooMuch = crypto.randomBytes(1024 * 1024);
    const r = await a.put('/api/files/f_b4big', tooMuch);
    assert.equal(r.status, 413);
    assert.equal(r.data.code, 'quota_exceeded');
    assert.equal((await a.get('/api/files/f_b4big')).status, 404);
  });

  test('a burst of 60 small uploads, three at a time, each finishing quickly', async () => {
    // Space for many files whose items aren't in yet: the size of the workspace doesn't matter to a finish.
    const ops = Array.from({ length: 1500 }, (_, i) => ({ c: 'items', id: `f_b4seed${i}`, op: 'put', v: newItem({ id: `f_b4seed${i}`, name: `seed ${i}.txt` }) }));
    for (let i = 0; i < ops.length; i += 500) assert.equal((await a.ops(ops.slice(i, i + 500))).status, 200);
    const times = [];
    let next = 0;
    await Promise.all([0, 1, 2].map(async () => {
      while (next < 60) {
        const i = next++;
        const bytes = Buffer.from(`burst ${i}`);
        const st = await a.post('/api/uploads', { key: `f_b4burst${i}`, size: bytes.length });
        await a.put(`/api/uploads/${st.data.id}?offset=0`, bytes);
        const t0 = performance.now();
        const f = await a.post(`/api/uploads/${st.data.id}/finish`);
        times.push(performance.now() - t0);
        assert.equal(f.status, 200);
      }
    }));
    times.sort((x, y) => x - y);
    // Generous (a busy test machine): typically a few milliseconds each.
    assert.ok(times[Math.floor(times.length / 2)] < 500, `median finish ${times[Math.floor(times.length / 2)]} ms`);
    assert.equal(s.app.db.uploadSessions().length, 0);
  });
});
