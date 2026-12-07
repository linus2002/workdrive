// Permission policies → Who can create team folders: "admins" stops members (the server checks it).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client } from './helpers.js';

describe('team folder creation policy', () => {
  let s; let ada; let bo; let boId;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    boId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    ada = client(s.base); bo = client(s.base);
    await ada.login('ada@example.com'); await bo.login('bo@example.com');
  });
  after(() => s.close());
  const team = (id, owner) => ({ c: 'teams', id, op: 'put', v: { id, name: id, members: [{ userId: owner, role: 'admin' }] } });

  test('members can by default; with "admins only" only admins can', async () => {
    assert.deepEqual((await bo.ops([team('t_one', boId)])).data.rejected, []);
    s.app.ws.org = { ...s.app.ws.org, policies: { ...s.app.ws.org.policies, teamCreation: 'admins' } };
    assert.equal((await bo.ops([team('t_two', boId)])).data.rejected.length, 1);
    const adaId = s.app.ws.users().find((u) => u.email === 'ada@example.com').id;
    assert.deepEqual((await ada.ops([team('t_three', adaId)])).data.rejected, []);
  });
});
