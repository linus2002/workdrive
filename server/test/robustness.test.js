// Malformed input from a browser must be refused, never crash the server or break later requests.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

describe('robustness', () => {
  let s; let a; let b; let live;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    a = client(s.base); b = client(s.base);
    await a.login('ann@example.com'); await b.login('bo@example.com');
    live = await liveStream(s.base, b);
  });
  after(() => { live.close(); return s.close(); });

  test('bad shares, teams and link passwords are refused; the server keeps working', async () => {
    const it = newItem({ id: 'f_r1', name: 'R.txt' });
    assert.equal((await a.ops([{ c: 'items', id: it.id, op: 'put', v: it }])).status, 200);
    const patch = (set) => a.ops([{ c: 'items', id: it.id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(it[k])])) }]);
    for (const bad of [{}, 5, [null], [{ userId: 'x', role: 'owner' }], 'str']) {
      const r = await patch({ sharedWith: bad });
      assert.equal(r.status, 200);
      assert.equal(r.data.rejected.length, 1, `refused ${JSON.stringify(bad)}`);
    }
    // A link password digest that would take minutes to check.
    const r2 = await patch({ link: { access: 'anyone', secretHash: { alg: 'pbkdf2-sha256', iter: 2147483647, salt: 'AA==', hash: 'AA==' } } });
    assert.equal(r2.data.rejected.length, 1);
    // A team without members / with a bad role.
    assert.equal((await a.ops([{ c: 'teams', id: 't_bad', op: 'put', v: { id: 't_bad', name: 'Bad' } }])).data.rejected.length, 1);
    assert.equal((await a.ops([{ c: 'teams', id: 't_bad2', op: 'put', v: { id: 't_bad2', name: 'Bad', members: [{ userId: 'u', role: 5 }] } }])).data.rejected.length, 1);
    // Still alive, and live updates still flow: a good share reaches Bo.
    const st = await a.state();
    const boId = st.users.find((u) => u.email === 'bo@example.com').id;
    const ok = await a.ops([{ c: 'items', id: it.id, op: 'patch', set: { sharedWith: [{ userId: boId, role: 'viewer' }] }, base: { sharedWith: hashValue([]) } }]);
    assert.deepEqual(ok.data.rejected, []);
    await until(() => live.events.some((e) => e.ev === 'delta' && e.d.changes.some((c) => c.id === it.id && c.v)));
    assert.equal((await b.get('/api/health')).status, 200);
  });
});
