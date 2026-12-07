// A guest (outside the organization) gets only the people they work with, not the whole staff list.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';

describe('guest directory', () => {
  let s; let ann; let gus; let annId; let gusId;
  before(async () => {
    s = await startServer();
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@acme.ph' });
    await addUser(s.app, { name: 'Bob', email: 'bob@acme.ph' });
    await addUser(s.app, { name: 'Cy', email: 'cy@acme.ph' });
    gusId = await addUser(s.app, { name: 'Gus', email: 'gus@partner.com', role: 'Guest' });
    ann = client(s.base); gus = client(s.base);
    await ann.login('ann@acme.ph'); await gus.login('gus@partner.com');
    await ann.ops([{ c: 'items', id: 'f_g1', op: 'put', v: newItem({ id: 'f_g1', name: 'Brief.pdf', sharedWith: [{ userId: gusId, role: 'viewer' }] }) }]);
  });
  after(() => s.close());

  test('the guest sees themselves and who shared with them; members see everyone', async () => {
    const g = (await gus.get('/api/state')).data.state;
    assert.deepEqual(g.users.map((u) => u.id).sort(), [annId, gusId].sort());
    const a = (await ann.get('/api/state')).data.state;
    assert.equal(a.users.length, 4);
  });
});
