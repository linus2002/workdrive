// The audit log keeps what the server recorded even when a browser floods it with its own entries.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client } from './helpers.js';
import { LIST_LIMITS } from '../lib/workspace.js';

describe('audit log flood', () => {
  let s; let bo; const keep = LIST_LIMITS.audit;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    bo = client(s.base);
    LIST_LIMITS.audit = 10;
  });
  after(() => { LIST_LIMITS.audit = keep; return s.close(); });

  test('browser-written entries go first; server-recorded ones stay', async () => {
    await bo.login('bo@example.com'); // the server records the sign-in
    const signIns = () => [...s.app.ws.lists.get('audit').map.values()].map((e) => e.v).filter((e) => !e.client).length;
    const before = signIns();
    assert.ok(before >= 1);
    const ops = Array.from({ length: 30 }, (_, i) => ({ c: 'audit', id: `a_flood${i}`, op: 'put', pos: 'front', v: { id: `a_flood${i}`, action: 'File downloaded', target: 'x', at: Date.now() } }));
    assert.equal((await bo.ops(ops)).status, 200);
    assert.equal([...s.app.ws.lists.get('audit').map.values()].map((e) => e.v).length, 10);
    assert.equal(signIns(), before, 'the sign-in record survived the flood');
  });
});
