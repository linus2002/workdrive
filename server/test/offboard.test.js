// Offboarding on the server: a departing person's files, including private ones no admin could see, are handed to
// someone; removing an account never leaves files owned by nobody.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';

describe('offboarding (server)', () => {
  let s; let ada; let bo; let adaId; let boId; let cyId;
  before(async () => {
    s = await startServer();
    adaId = await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    boId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    cyId = await addUser(s.app, { name: 'Cy', email: 'cy@example.com' });
    ada = client(s.base); bo = client(s.base);
    await ada.login('ada@example.com'); await bo.login('bo@example.com');
    // Bo's private things: a folder with a file, and a loose file. Ada can't see any of them.
    await bo.ops([
      { c: 'items', id: 'd_bo', op: 'put', v: newItem({ id: 'd_bo', name: 'Payroll', type: 'folder' }) },
      { c: 'items', id: 'f_bo1', op: 'put', v: newItem({ id: 'f_bo1', name: 'March.xlsx', parentId: 'd_bo', size: 10 }) },
      { c: 'items', id: 'f_bo2', op: 'put', v: newItem({ id: 'f_bo2', name: 'Notes.txt', size: 5 }) },
    ]);
  });
  after(() => s.close());

  test('only admins can transfer; everything Bo owns goes to Cy, in one folder', async () => {
    const no = await bo.ops([{ c: 'users', id: boId, op: 'transfer', to: cyId }]);
    assert.match(no.data.rejected[0].reason, /Only admins/);
    const r = await ada.ops([{ c: 'users', id: boId, op: 'transfer', to: cyId }]);
    assert.equal(r.status, 200);
    assert.deepEqual({ files: r.data.transferred.files, folders: r.data.transferred.folders }, { files: 2, folders: 1 });
    const folder = s.app.ws.items[r.data.transferred.folderId];
    assert.equal(folder.name, 'Files from Bo');
    assert.equal(folder.ownerId, cyId);
    for (const id of ['d_bo', 'f_bo1', 'f_bo2']) assert.equal(s.app.ws.items[id].ownerId, cyId);
    assert.equal(s.app.ws.items.d_bo.parentId, folder.id);
    assert.equal(s.app.ws.items.f_bo1.parentId, 'd_bo', 'inner items keep their place');
  });

  test('removing an account hands whatever it still owns to the admin', async () => {
    await bo.ops([{ c: 'items', id: 'f_bo3', op: 'put', v: newItem({ id: 'f_bo3', name: 'Late.txt', size: 1 }) }]);
    const del = await ada.ops([{ c: 'users', id: boId, op: 'del' }]);
    assert.equal(del.status, 200);
    assert.deepEqual(del.data.rejected, []);
    assert.equal(s.app.ws.items.f_bo3.ownerId, adaId);
    assert.ok(!Object.values(s.app.ws.items).some((i) => i.ownerId === boId), 'nothing left owned by a removed account');
  });
});
