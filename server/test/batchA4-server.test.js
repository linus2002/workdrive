// Audit 4, server and security: a share-link .zip list that can't stall the server, ownership never handed to an
// outsider, held documents and their versions that take no new bytes, storage limits that count versions' bytes,
// size limits on profiles and shared lists, file request ids that can't be guessed, and uploaded scripts served
// as plain text.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

const reason = (r) => r.data?.rejected?.[0]?.reason;
const patchOf = (s, id, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.items[id][k])])) });
const orgPatch = (s, set) => ({ c: 'org', id: 'org', op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.org[k])])) });
const LONG = '_0123456789abcdefghijkl';

describe('audit 4 (server)', () => {
  let s; let ann; let bob; let adm; let annId; let bobId; let gusId;
  before(async () => {
    s = await startServer(undefined, { quiet: true, linkReadMax: 1000, requestReadMax: 5 });
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@acme.ph' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@acme.ph' });
    await addUser(s.app, { name: 'Adm', email: 'adm@acme.ph', role: 'Admin' });
    gusId = await addUser(s.app, { name: 'Gus', email: 'gus@evil.com', role: 'Guest' });
    ann = client(s.base); bob = client(s.base); adm = client(s.base);
    await ann.login('ann@acme.ph'); await bob.login('bob@acme.ph'); await adm.login('adm@acme.ph');
  });
  after(() => s.close());

  test('S1: a link visitor’s .zip list is checked before any work, each file once, within limits', async () => {
    const rows = Array.from({ length: 300 }, (_, r) => Array.from({ length: 10 }, (_, c) => `cell ${r}-${c}`));
    const folder = newItem({ id: 'd_s1', name: 'Shared', type: 'folder' });
    const book = { ...newItem({ id: 'f_s1book', name: 'Budget.xlsx', parentId: 'd_s1' }), ext: 'xlsx', book: { sheets: [{ id: 's1', name: 'Sheet1', cells: rows }] } };
    const doc = { ...newItem({ id: 'f_s1doc', name: 'Notes.docx', parentId: 'd_s1' }), ext: 'docx', html: '<p>Hello</p>' };
    await ann.ops([{ c: 'items', id: folder.id, op: 'put', v: folder }, { c: 'items', id: book.id, op: 'put', v: book }, { c: 'items', id: doc.id, op: 'put', v: doc }]);
    await ann.ops([patchOf(s, 'd_s1', { link: { enabled: true, access: 'anyone', role: 'viewer', expires: null, password: false, allowDownload: true, maxDownloads: null, downloads: 0 } })]);
    const link = s.app.ws.items.d_s1.link.token;
    const anon = client(s.base);
    // The same file listed again and again: refused at once.
    const dup = Array.from({ length: 2000 }, (_, i) => ({ id: 'f_s1book', path: `x${i}.xlsx` }));
    const t0 = Date.now();
    const r = await anon.post('/api/zips', { link, entries: dup });
    assert.equal(r.status, 400, JSON.stringify(r.data));
    assert.ok(Date.now() - t0 < 2000, 'answered quickly');
    // More files than a visitor's .zip may hold.
    const many = Array.from({ length: 5001 }, (_, i) => ({ id: `f_none${i}`, path: `x${i}` }));
    assert.equal((await anon.post('/api/zips', { link, entries: many })).status, 413);
    // A normal list goes through: both made-in-the-app files are asked for.
    const ok = await anon.post('/api/zips', { link, entries: [{ id: 'f_s1book', path: 'Budget.xlsx' }, { id: 'f_s1doc', path: 'Notes.docx' }] });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.deepEqual(ok.data.need, [0, 1]);
    // Downloads off: refused before the list is looked at.
    await ann.ops([patchOf(s, 'd_s1', { link: { ...s.app.ws.items.d_s1.link, allowDownload: false } })]);
    const off = await anon.post('/api/zips', { link, entries: [{ id: 'f_s1book', path: 'a' }, { id: 'f_nothere', path: 'b' }] });
    assert.equal(off.status, 403);
    assert.equal(off.data.code, 'link_download_off');
    // A signed-in person may list a file twice (a folder and a file in it, picked together).
    const twice = await ann.post('/api/zips', { entries: [{ id: 'f_s1doc', path: 'a.docx' }, { id: 'f_s1doc', path: 'b.docx' }] });
    assert.equal(twice.status, 200, JSON.stringify(twice.data));
  });

  test('S1: a visitor’s .zip lists count against the link read limit', async () => {
    const t = await startServer(undefined, { quiet: true, linkReadMax: 3 });
    try {
      const anon = client(t.base);
      const codes = [];
      for (let i = 0; i < 5; i++) codes.push((await anon.post('/api/zips', { link: 'nope', entries: [{ id: 'x', path: 'x' }] })).status); // eslint-disable-line no-await-in-loop
      assert.deepEqual(codes, [404, 404, 404, 429, 429]);
    } finally { await t.close(); }
  });

  test('S2: ownership can’t be handed to an outside guest (or by anyone but an admin)', async () => {
    const f = newItem({ id: 'f_s2', name: 'cards.txt', content: 'Card 4111 1111 1111 1111' });
    await ann.ops([{ c: 'items', id: f.id, op: 'put', v: f }]);
    assert.equal(reason(await ann.ops([patchOf(s, 'f_s2', { ownerId: gusId })])), 'Only admins can transfer files');
    assert.equal(reason(await ann.ops([patchOf(s, 'f_s2', { ownerId: bobId })])), 'Only admins can transfer files');
    assert.equal(s.app.ws.items.f_s2.ownerId, annId);
    // An admin may (an API path: the app transfers through Offboard), to an active member only.
    const g = newItem({ id: 'f_s2adm', name: 'admin.txt' });
    await adm.ops([{ c: 'items', id: g.id, op: 'put', v: g }]);
    assert.equal(reason(await adm.ops([patchOf(s, 'f_s2adm', { ownerId: gusId })])), 'Choose an active person to receive the files');
    assert.equal(reason(await adm.ops([patchOf(s, 'f_s2adm', { ownerId: bobId })])), undefined);
    assert.equal(s.app.ws.items.f_s2adm.ownerId, bobId);
  });

  test('S3: a held document and its versions take no new bytes; versions only where they belong', async () => {
    const d = { ...newItem({ id: 'f_s3', name: 'Contract.docx' }), ext: 'docx', html: '<p>Signed terms</p>', versions: [{ id: 'v_1', no: 1, at: 1, size: 10, html: '<p>Draft</p>' }], version: 2 };
    await ann.ops([{ c: 'items', id: d.id, op: 'put', v: d }]);
    await ann.ops([patchOf(s, 'f_s3', { sharedWith: [{ userId: bobId, role: 'editor' }] })]);
    // Not held: an editor may stage an upload, never write an earlier version or one that doesn't exist, nor upload
    // bytes as the version the current contents are about to become (only those contents, copied, go there: audit 5 S6).
    assert.equal((await bob.put('/api/files/f_s3@v1', Buffer.from('FORGED V1'))).status, 409);
    assert.equal((await bob.put('/api/files/f_s3@v7', Buffer.from('LATER'))).status, 409);
    assert.equal((await bob.put('/api/files/f_s3@v900123', Buffer.from('staged'))).status, 200);
    assert.equal((await bob.put('/api/files/f_s3@v2', Buffer.from('current'))).status, 409);
    // Whoever manages the file may give an earlier version the bytes it lacks.
    assert.equal((await ann.put('/api/files/f_s3@v1', Buffer.from('draft bytes'))).status, 200);
    // Held: nothing more, not even to the document's own key.
    await adm.ops([orgPatch(s, { legalHolds: [{ id: 'h_s3', name: 'Case', active: true, itemIds: ['f_s3', 'd_s3held'], spaces: [] }] })]);
    const forged = await bob.put('/api/files/f_s3', Buffer.from('FORGED CONTRACT'));
    assert.equal(forged.status, 403);
    assert.equal(forged.data.code, 'legal_hold');
    assert.equal((await bob.put('/api/files/f_s3@v900124', Buffer.from('staged'))).status, 403);
    assert.equal((await ann.put('/api/files/f_s3', Buffer.from('owner too'))).status, 403);
    assert.ok(!s.app.db.blob('f_s3'));
    // A new upload into a held folder still gets its bytes.
    const folder = newItem({ id: 'd_s3held', name: 'Held', type: 'folder' });
    await ann.ops([{ c: 'items', id: folder.id, op: 'put', v: folder }]);
    const up = newItem({ id: 'f_s3new', name: 'new.txt', parentId: 'd_s3held', size: 3 });
    assert.equal(reason(await ann.ops([{ c: 'items', id: up.id, op: 'put', v: up }])), undefined);
    assert.equal((await ann.put('/api/files/f_s3new', Buffer.from('new'))).status, 200);
    await adm.ops([orgPatch(s, { legalHolds: [] })]);
  });

  test('S4: the storage limit counts versions’ and staged bytes; folders take none', async () => {
    await adm.ops([orgPatch(s, { userQuota: 1024 * 1024 })]);
    try {
      const f = newItem({ id: 'f_s4', name: 'a.bin' });
      const d = newItem({ id: 'd_s4', name: 'Folder', type: 'folder' });
      await bob.ops([{ c: 'items', id: f.id, op: 'put', v: f }, { c: 'items', id: d.id, op: 'put', v: d }]);
      const big = Buffer.alloc(2 * 1024 * 1024, 1);
      const part = Buffer.alloc(600 * 1024, 1);
      assert.equal((await bob.put('/api/files/f_s4', big)).status, 413);
      assert.equal((await bob.put('/api/files/f_s4@v900001', big)).status, 413);
      assert.equal((await bob.put('/api/files/f_s4@v900001', part)).status, 200);
      assert.equal((await bob.put('/api/files/f_s4@v900002', part)).status, 413, '1.2 MB in all');
      assert.equal((await bob.put('/api/files/d_s4', part)).status, 403);
      // A staged upload left a day is removed, and stops counting.
      const now = Date.now;
      Date.now = () => now() + 2 * 86400000;
      let swept; try { swept = s.app.cleanOrphanBlobs(); } finally { Date.now = now; }
      await swept;
      assert.ok(!s.app.db.blob('f_s4@v900001'));
      assert.equal((await bob.put('/api/files/f_s4@v900002', part)).status, 200);
    } finally { await adm.ops([orgPatch(s, { userQuota: 0 })]); }
  });

  test('S5: profile details and shared list entries have size limits', async () => {
    const prof = (set) => ann.ops([{ c: 'users', id: annId, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.publicUser(s.app.ws.userRows.get(annId))[k])])) }]);
    assert.equal(reason(await prof({ avatar: `data:image/png;base64,${'A'.repeat(300 * 1024)}` })), 'This profile detail is too long');
    assert.equal(reason(await prof({ avatar: 'https://tracker.example/p.png' })), 'Invalid picture');
    assert.equal(reason(await prof({ avatar: '//tracker.example/p.png' })), 'Invalid picture');
    assert.equal(reason(await prof({ title: 't'.repeat(121) })), 'This profile detail is too long');
    assert.equal(reason(await prof({ location: 'l'.repeat(5000) })), 'This profile detail is too long');
    assert.equal(reason(await prof({ avatar: 'data:image/png;base64,AAAA', title: 'Engineer' })), undefined);
    assert.equal(s.app.ws.publicUser(s.app.ws.userRows.get(annId)).title, 'Engineer');
    // Teams: a long description; any list entry: too large.
    const team = { id: 't_s5', name: 'Big', description: 'y'.repeat(3000), members: [{ userId: annId, role: 'admin' }] };
    assert.equal(reason(await ann.ops([{ c: 'teams', id: team.id, op: 'put', v: team }])), 'The team’s description is too long');
    assert.equal(reason(await ann.ops([{ c: 'teams', id: team.id, op: 'put', v: { ...team, description: 'Small' } }])), undefined);
    // A team saved before the limit with a long description can still be changed (e.g. its members), not its description.
    const stored = s.app.ws.lists.get('teams').map.get('t_s5');
    stored.v = { ...stored.v, description: 'y'.repeat(3000) };
    assert.equal(reason(await ann.ops([{ c: 'teams', id: 't_s5', op: 'patch', set: { name: 'Big team' }, base: { name: hashValue(stored.v.name) } }])), undefined);
    assert.equal(reason(await ann.ops([{ c: 'teams', id: 't_s5', op: 'patch', set: { description: 'w'.repeat(3001) }, base: { description: hashValue(stored.v.description) } }])), 'The team’s description is too long');
    const task = { id: 'tk_s5', title: 'z'.repeat(200 * 1024), assigneeId: annId, itemId: 'f_s2' };
    assert.equal(reason(await ann.ops([{ c: 'tasks', id: task.id, op: 'put', v: task }])), 'This entry is too large');
    assert.equal(reason(await ann.ops([{ c: 'tasks', id: task.id, op: 'put', v: { ...task, title: 'Small' } }])), undefined);
    const cur = s.app.ws.lists.get('tasks').map.get('tk_s5').v;
    assert.equal(reason(await ann.ops([{ c: 'tasks', id: 'tk_s5', op: 'patch', set: { title: 'z'.repeat(200 * 1024) }, base: { title: hashValue(cur.title) } }])), 'This entry is too large');
  });

  test('S6: new file request ids must be long; old ones still open; checking ids is rate-limited', async () => {
    const folder = newItem({ id: 'd_s6', name: 'Inbox', type: 'folder' });
    await ann.ops([{ c: 'items', id: folder.id, op: 'put', v: folder }]);
    const put = (id) => ann.ops([{ c: 'fileRequests', id, op: 'put', v: { id, title: 'Receipts', folderId: 'd_s6', enabled: true, uploads: [] } }]);
    assert.equal(reason(await put('fr_short1')), 'Invalid entry');
    assert.equal(reason(await put('a')), 'Invalid entry');
    assert.equal(reason(await put(`fr${LONG}`)), undefined);
    // A request made before (short id) still works.
    s.app.ws.lists.get('fileRequests').map.set('fr_old1', { ord: 0, v: { id: 'fr_old1', title: 'Old', folderId: 'd_s6', enabled: true, createdBy: annId, uploads: [] } });
    const anon = client(s.base);
    const old = await anon.get('/api/requests/fr_old1');
    assert.equal(old.data.status, 'active');
    assert.equal((await anon.get(`/api/requests/fr${LONG}`)).data.status, 'active');
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await anon.get(`/api/requests/guess${i}`)).status); // eslint-disable-line no-await-in-loop
    assert.deepEqual(codes, [200, 200, 200, 429], 'at most requestReadMax (5) a minute');
  });

  test('S7: uploaded scripts and styles are served as plain text', async () => {
    for (const [id, type] of [['f_s7js', 'text/javascript'], ['f_s7mjs', 'application/x-javascript; charset=utf-8'], ['f_s7json', 'application/json'], ['f_s7css', 'text/css'], ['f_s7png', 'image/png']]) {
      await ann.ops([{ c: 'items', id, op: 'put', v: newItem({ id, name: id, size: 5 }) }]); // eslint-disable-line no-await-in-loop
      assert.equal((await ann.put(`/api/files/${id}`, Buffer.from('alert'), type)).status, 200); // eslint-disable-line no-await-in-loop
      const r = await ann.get(`/api/files/${id}`); // eslint-disable-line no-await-in-loop
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(r.headers.get('content-type'), type === 'image/png' ? 'image/png' : 'text/plain; charset=utf-8', id);
    }
  });
});
