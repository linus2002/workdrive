// A nearly full disk: new data is refused up front with a clear message (507), deleting still works.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';

describe('disk nearly full', () => {
  let s; let ann;
  before(async () => {
    s = await startServer(undefined, { minFreeMb: 1e12 }); // asks for more free space than any disk has
    await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    ann = client(s.base); await ann.login('ann@example.com');
  });
  after(() => s.close());

  test('changes and uploads are refused with disk_full, not half-applied', async () => {
    const r = await ann.ops([{ c: 'items', id: 'f_d1', op: 'put', v: newItem({ id: 'f_d1', name: 'Plan.docx' }) }]);
    assert.equal(r.status, 507);
    assert.equal(r.data.code, 'disk_full');
    assert.match(r.data.error, /out of storage space/);
    assert.ok(!s.app.ws.items.f_d1);
    const up = await ann.put('/api/files/f_d1', new Uint8Array([1, 2, 3]));
    assert.equal(up.status, 507);
    const start = await ann.post('/api/uploads', { key: 'f_d1', size: 3 });
    assert.equal(start.status, 507);
  });

  test('deleting still goes through, so space can be freed', async () => {
    const r = await ann.ops([{ c: 'items', id: 'f_none', op: 'del' }]);
    assert.notEqual(r.status, 507);
  });
});
