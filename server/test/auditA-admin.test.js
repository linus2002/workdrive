// Admin Console figures over the whole workspace (GET /api/admin/stats, offboard-summary): admins only, counting
// items the admin can't open, and never sending file contents.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';

const DAY = 86400000;

describe('admin stats (server)', () => {
  let s; let ada; let bo; let adaId; let boId;
  before(async () => {
    s = await startServer();
    adaId = await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    boId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    ada = client(s.base); bo = client(s.base);
    await ada.login('ada@example.com'); await bo.login('bo@example.com');
    s.app.ws.org = { ...s.app.ws.org, domain: 'example.com', policies: { ...s.app.ws.org.policies, dlp: { enabled: true, action: 'monitor', minSeverity: 'medium', publicLinks: true, external: true, detectors: {} } } };
    // Bo's private things: Ada can see none of them. What they store is what counts (bytes, first, and contents).
    const body = 'card 4111 1111 1111 1111 SECRET-BODY';
    for (const [id, n] of [['f_bo1', 100 - body.length], ['f_bo2', 50], ['f_bo3', 50], ['f_old', 30]]) assert.equal((await bo.put(`/api/files/${id}`, Buffer.alloc(n, 7))).status, 200);
    const r = await bo.ops([
      { c: 'items', id: 'd_bo', op: 'put', v: newItem({ id: 'd_bo', name: 'Payroll', type: 'folder' }) },
      { c: 'items', id: 'f_bo1', op: 'put', v: newItem({ id: 'f_bo1', name: 'March.txt', parentId: 'd_bo', size: 100, content: body }) },
      { c: 'items', id: 'f_bo2', op: 'put', v: newItem({ id: 'f_bo2', name: 'Notes.txt', size: 50 }) },
      { c: 'items', id: 'f_bo3', op: 'put', v: newItem({ id: 'f_bo3', name: 'Notes (1).txt', size: 50 }) },
      { c: 'items', id: 'd_old', op: 'put', v: newItem({ id: 'd_old', name: 'Old', type: 'folder' }) },
      { c: 'items', id: 'f_old', op: 'put', v: newItem({ id: 'f_old', name: 'Inside trashed folder.txt', parentId: 'd_old', size: 30 }) },
    ]);
    assert.deepEqual(r.data.rejected, []);
    // The folder went to Trash (its file is only trashed through it); an old file nobody changed for a long time, but someone opened last week: not stale at 30 days.
    const ws = s.app.ws;
    ws.items.d_old = { ...ws.items.d_old, trashed: true, trashedAt: Date.now(), trashedBy: boId };
    ws.items.f_bo2 = { ...ws.items.f_bo2, modifiedAt: Date.now() - 400 * DAY, openedBy: { [boId]: Date.now() - 7 * DAY } };
    ws.items.f_bo3 = { ...ws.items.f_bo3, modifiedAt: Date.now() - 400 * DAY, openedBy: {} };
  });
  after(() => s.close());

  test('members are refused', async () => {
    assert.equal((await bo.get('/api/admin/stats')).status, 403);
    assert.equal((await bo.get(`/api/admin/users/${boId}/offboard-summary`)).status, 403);
  });

  test('counts include items the admin cannot see; files in trashed folders count as trash', async () => {
    const vis = s.app.ws.visibleItems(adaId);
    assert.ok(!vis.has('f_bo1'), 'precondition: Ada cannot see Bo’s files');
    const r = await ada.get('/api/admin/stats');
    assert.equal(r.status, 200);
    const st = r.data;
    assert.equal(st.totals.used, 200);
    assert.equal(st.totals.trash, 30);
    assert.equal(st.totals.count, 3);
    const b = st.users.find((u) => u.id === boId);
    assert.equal(b.my, 230, 'My Folders usage counts what the quota counts (trash included)');
    assert.equal(b.myTrash, 30);
    assert.equal(b.team, 0);
    assert.equal(st.largest[0].id, 'f_bo1');
    assert.equal(st.largest[0].ownerName, 'Bo');
    assert.deepEqual(st.largest[0].path, ['Payroll']);
    assert.equal(st.dupes.groups, 1);
    assert.deepEqual(st.dupes.top[0].map((f) => f.id).sort(), ['f_bo2', 'f_bo3']);
    // Stale: by the latest open by anyone, not just the admin's own.
    const staleIds = st.stale.files.map((f) => f.id);
    assert.ok(staleIds.includes('f_bo3'));
    assert.ok(!staleIds.includes('f_bo2'), 'opened last week by Bo');
    assert.equal(st.stale.byDays[365].n, 1);
    // Data protection: found in Bo's private file, without the content.
    assert.equal(st.dlp.total, 1);
    assert.equal(st.dlp.files[0].id, 'f_bo1');
    assert.equal(st.dlp.files[0].severity, 'high');
    assert.deepEqual(st.dlp.files[0].findings, [{ id: 'card', severity: 'high', count: 1 }]);
    const body = JSON.stringify(st);
    assert.ok(!body.includes('SECRET-BODY') && !body.includes('4111'), 'no file contents or matched values');
    assert.ok(!/"(content|html|sheet|book|deck|dataUrl|samples)":/.test(body));
  });

  test('offboard summary counts everything the person owns', async () => {
    const r = await ada.get(`/api/admin/users/${boId}/offboard-summary`);
    assert.equal(r.status, 200);
    assert.deepEqual({ files: r.data.files, folders: r.data.folders, size: r.data.size }, { files: 4, folders: 2, size: 230 });
    assert.equal(r.data.places, 1, 'all four are at the top of their My Folders: one place');
    assert.equal((await ada.get('/api/admin/users/nobody/offboard-summary')).status, 404);
  });
});
