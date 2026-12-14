// Server security fixes: Trash dates, item ids, version history, moves and deletes of whole folders, team folders,
// sessions after a password change, share-link download counting, .zip parts, storage limits for uploads sent
// side by side, writes to one file at once, rate limits, guests, transactions, e-mail clashes, bad addresses,
// change floods, delete clashes, the organization's domain, and file requests from people without an account.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue, delMeta } from '../../src/data/sync/core.js';
import { createRateLimiter } from '../lib/auth.js';
import { createUser } from '../lib/users.js';

const patch = (id, before, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(before?.[k])])) });
const bytes = (t) => new TextEncoder().encode(t);

describe('items and folders', () => {
  let s; let A; let B; let D; let aId; let bId;
  const view = async (c, id) => (await c.state()).items[id];
  const change = async (c, id, set) => c.ops([patch(id, await view(c, id), set)]);
  before(async () => {
    s = await startServer();
    aId = await addUser(s.app, { name: 'Alice', email: 'alice@example.com' });
    bId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    await addUser(s.app, { name: 'Dee Admin', email: 'dee@example.com', role: 'Admin' });
    A = client(s.base); B = client(s.base); D = client(s.base);
    await Promise.all([A.login('alice@example.com'), B.login('bob@example.com'), D.login('dee@example.com')]);
  });
  after(() => s.close());

  test('when something went to Trash is the server’s to say', async () => {
    const it = newItem({ id: 'f_tr_1', name: 'old.txt' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: { ...it, trashed: true, trashedAt: 1, trashedBy: bId } }]);
    const stored = s.app.ws.items[it.id];
    assert.ok(stored.trashedAt > Date.now() - 60000, 'a made-up date is replaced by now');
    assert.equal(stored.trashedBy, aId);
    const it2 = newItem({ id: 'f_tr_2', name: 'other.txt' });
    await A.ops([{ c: 'items', id: it2.id, op: 'put', v: it2 }]);
    await change(A, it2.id, { trashed: true, trashedAt: 5 });
    assert.ok(s.app.ws.items[it2.id].trashedAt > Date.now() - 60000);
    // Trash retention goes by the server's date: nothing is deleted early.
    s.app.ws.purgeTrash(Date.now());
    assert.ok(s.app.ws.items[it.id] && s.app.ws.items[it2.id]);
  });

  test('item ids: only safe ids, and never the server’s own media keys', async () => {
    const bad = newItem({ id: 'media_abc', name: 'x.txt' });
    const r = await A.ops([{ c: 'items', id: bad.id, op: 'put', v: bad }]);
    assert.equal(r.data.rejected.length, 1);
    assert.equal(s.app.ws.items.media_abc, undefined);
    const odd = newItem({ id: 'f_has space', name: 'y.txt' });
    assert.equal((await A.ops([{ c: 'items', id: odd.id, op: 'put', v: odd }])).data.rejected.length, 1);
    assert.equal((await A.put('/api/files/media_abc', bytes('x'))).status, 400);
    assert.equal((await A.get('/api/files/media_abc')).status, 400);
  });

  test('version history: editors can’t rewrite it, and an earlier version’s bytes are written once', async () => {
    const it = newItem({ id: 'f_ver', name: 'plan.txt', sharedWith: [{ userId: bId, role: 'editor' }] });
    const versions = [{ id: 'v1', no: 1, at: 1, by: aId, size: 3, content: 'one' }];
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: { ...it, version: 2, versions } }]);
    assert.equal((await change(B, it.id, { versions: [] })).data.rejected.length, 1, 'an editor can’t delete history');
    const v = await view(B, it.id);
    assert.equal((await change(B, it.id, { versions: v.versions.map((x) => ({ ...x, by: bId })) })).data.rejected.length, 1, 'nor rewrite it');
    // Adding the next version is fine.
    assert.deepEqual((await change(B, it.id, { versions: [...v.versions, { id: 'v2', no: 2, at: 2, by: bId, size: 3, content: 'two' }] })).data.rejected, []);
    assert.equal((await A.put(`/api/files/${it.id}@v1`, bytes('first'))).status, 200);
    const again = await B.put(`/api/files/${it.id}@v1`, bytes('forged'));
    assert.equal(again.status, 409);
    assert.equal(again.data.code, 'version_exists');
    assert.equal((await A.get(`/api/files/${it.id}@v1`)).data.toString(), 'first');
  });

  test('moving a folder can’t take other people’s items inside it out of their owner’s place', async () => {
    const F = newItem({ id: 'f_mo_f', type: 'folder', name: 'Alice shared', sharedWith: [{ userId: bId, role: 'editor' }] });
    await A.ops([{ c: 'items', id: F.id, op: 'put', v: F }]);
    const sub = newItem({ id: 'f_mo_sub', type: 'folder', name: 'Bob sub', parentId: F.id });
    await B.ops([{ c: 'items', id: sub.id, op: 'put', v: sub }]);
    const x = newItem({ id: 'f_mo_x', name: 'alice.txt', parentId: sub.id });
    await A.ops([{ c: 'items', id: x.id, op: 'put', v: x }]);
    const mine = newItem({ id: 'f_mo_mine', type: 'folder', name: 'Bob own' });
    await B.ops([{ c: 'items', id: mine.id, op: 'put', v: mine }]);
    const r = await change(B, sub.id, { parentId: mine.id });
    assert.equal(r.data.rejected.length, 1);
    assert.equal(s.app.ws.items[sub.id].parentId, F.id);
    assert.equal(s.app.ws.items[x.id].ownerId, aId);
  });

  test('deleting a folder deletes what’s inside, only when each of those may be deleted', async () => {
    const F = newItem({ id: 'f_dl_f', type: 'folder', name: 'Shared', sharedWith: [{ userId: bId, role: 'editor' }] });
    await A.ops([{ c: 'items', id: F.id, op: 'put', v: F }]);
    const sub = newItem({ id: 'f_dl_sub', type: 'folder', name: 'Bob sub', parentId: F.id });
    await B.ops([{ c: 'items', id: sub.id, op: 'put', v: sub }]);
    const x = newItem({ id: 'f_dl_x', name: 'alice.txt', parentId: sub.id });
    await A.ops([{ c: 'items', id: x.id, op: 'put', v: x }]);
    await change(B, sub.id, { trashed: true });
    assert.equal((await B.ops([{ c: 'items', id: sub.id, op: 'del' }])).data.rejected.length, 1);
    assert.ok(s.app.ws.items[x.id], 'Alice’s file is still there');
    // Her own folder: everything inside goes with it (no orphans left behind).
    const own = newItem({ id: 'f_dl_own', type: 'folder', name: 'Bob own' });
    const kid = newItem({ id: 'f_dl_kid', name: 'kid.txt', parentId: own.id });
    await B.ops([{ c: 'items', id: own.id, op: 'put', v: own }, { c: 'items', id: kid.id, op: 'put', v: kid }]);
    assert.equal((await B.put(`/api/files/${kid.id}`, bytes('kid'))).status, 200);
    await change(B, own.id, { trashed: true });
    assert.deepEqual((await B.ops([{ c: 'items', id: own.id, op: 'del' }])).data.rejected, []);
    assert.equal(s.app.ws.items[own.id], undefined);
    assert.equal(s.app.ws.items[kid.id], undefined);
  });

  test('deleting for good what someone else restored meanwhile is refused', async () => {
    const it = newItem({ id: 'f_dc', name: 'restore-me.txt', sharedWith: [{ userId: bId, role: 'editor' }] });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: { ...it, trashed: true } }]);
    const seen = await view(A, it.id);
    const meta = delMeta(seen);
    await change(A, it.id, { trashed: false, trashedAt: null });
    const r = await A.ops([{ c: 'items', id: it.id, op: 'del', meta }]);
    assert.equal(r.data.rejected[0]?.code, 'conflict');
    assert.ok(s.app.ws.items[it.id]);
    // Without a clash it goes.
    await change(A, it.id, { trashed: true });
    assert.deepEqual((await A.ops([{ c: 'items', id: it.id, op: 'del', meta: delMeta(await view(A, it.id)) }])).data.rejected, []);
  });

  test('team folders: not deleted with files (or a hold) in them; storage limits are for admins', async () => {
    const T = 't_sec_team';
    await A.ops([{ c: 'teams', id: T, op: 'put', v: { id: T, name: 'Sales', quota: 10 ** 15, members: [{ userId: aId, role: 'admin' }] } }]);
    assert.notEqual(s.app.ws.lists.get('teams').map.get(T).v.quota, 10 ** 15, 'a member can’t give a new team any storage they like');
    const cur = s.app.ws.lists.get('teams').map.get(T).v;
    const r = await A.ops([{ c: 'teams', id: T, op: 'patch', set: { quota: 10 ** 15 }, base: { quota: hashValue(cur.quota) } }]);
    assert.equal(r.data.rejected.length, 1);
    const it = newItem({ id: 'f_team_doc', name: 'deal.txt', space: T });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    const del = await A.ops([{ c: 'teams', id: T, op: 'del' }]);
    assert.equal(del.data.rejected.length, 1);
    assert.ok(s.app.ws.lists.get('teams').map.get(T));
    // An admin may set the limit.
    assert.deepEqual((await D.ops([{ c: 'teams', id: T, op: 'patch', set: { quota: 123456789 }, base: { quota: hashValue(cur.quota) } }])).data.rejected, []);
  });

  test('more than a few dozen changes to one item in one request are refused', async () => {
    const it = newItem({ id: 'f_flood', name: 'flood.txt' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    let v = await view(A, it.id);
    const ops = [];
    for (let i = 0; i < 60; i++) { const set = { description: `d${i}` }; ops.push(patch(it.id, v, set)); v = { ...v, ...set }; }
    const r = await A.ops(ops);
    assert.ok(r.data.rejected.some((x) => x.reason === 'Too many changes to one item at once'));
  });

  test('a request that fails while saving leaves nothing half-done', async () => {
    const it = newItem({ id: 'f_txn', name: 'txn.txt' });
    const realPut = s.app.db.putEntity;
    s.app.db.putEntity = (...a) => { if (a[0] === 'items') throw new Error('disk trouble'); return realPut(...a); };
    try {
      const r = await A.ops([{ c: 'items', id: it.id, op: 'put', v: { ...it, version: 2, versions: [{ id: 'vx', no: 1, at: 1, by: aId, size: 1, content: 'old contents' }] } }]);
      assert.ok(r.status >= 500);
    } finally { s.app.db.putEntity = realPut; }
    assert.equal(s.app.ws.items[it.id], undefined);
    assert.ok(!s.app.db.versionDataWithMedia || !s.app.db.versionDataWithMedia().some((d) => d.includes('old contents')));
  });

  test('a malformed address is a bad request, not a server error', async () => {
    assert.equal((await A.get('/api/files/%E0%A4%A')).status, 400);
  });
});

describe('accounts and sessions', () => {
  let s;
  before(async () => { s = await startServer(); });
  after(() => s.close());

  test('changing the password ends every other session, however many there are', async () => {
    const id = await addUser(s.app, { name: 'Pat', email: 'pat@example.com' });
    const old = [];
    for (let i = 0; i < 600; i++) old.push(s.app.sessions.create(id).token);
    const P = client(s.base);
    await P.login('pat@example.com');
    const r = await P.post('/api/auth/password', { current: 'password123', next: 'Lantern-Orchard-Seventy-9' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(old.filter((t) => s.app.sessions.resolve(t)).length, 0);
    assert.equal((await P.get('/api/me')).status, 200, 'this session stays');
  });

  test('two accounts with one email address at the same time: one is refused with 409', async () => {
    const rs = await Promise.allSettled([
      createUser(s.app.db, { name: 'One', email: 'twin@example.com', password: 'password123' }),
      createUser(s.app.db, { name: 'Two', email: 'TWIN@example.com', password: 'password123' }),
    ]);
    assert.equal(rs.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(rs.find((x) => x.status === 'rejected').reason.status, 409);
  });

  test('the rate limiter forgets addresses it no longer needs', async () => {
    const l = createRateLimiter({ max: 3, windowMs: 20 });
    for (let i = 0; i < 50; i++) l.fail(`ip:${i}`);
    assert.equal(l.size, 50);
    await new Promise((r) => setTimeout(r, 40));
    l.prune(true);
    assert.equal(l.size, 0);
  });

  test('a new workspace never takes a public email domain as the organization’s', async () => {
    const s2 = await startServer();
    try {
      await addUser(s2.app, { name: 'Gina', email: 'gina@gmail.com', role: 'Admin' });
      assert.notEqual(String(s2.app.ws.org.domain).toLowerCase(), 'gmail.com');
    } finally { s2.close(); }
  });
});

describe('guests', () => {
  let s; let D; let G; let dId; let gId;
  before(async () => {
    s = await startServer();
    dId = await addUser(s.app, { name: 'Dee Admin', email: 'dee@example.com', role: 'Admin' });
    gId = await addUser(s.app, { name: 'Gus Guest', email: 'gus@outside.org', role: 'Guest' });
    D = client(s.base); G = client(s.base);
    await Promise.all([D.login('dee@example.com'), G.login('gus@outside.org')]);
  });
  after(() => s.close());

  test('a guest sees only their own team folders and a small part of the organization settings', async () => {
    await D.ops([
      { c: 'teams', id: 't_g_in', op: 'put', v: { id: 't_g_in', name: 'Project', members: [{ userId: dId, role: 'admin' }, { userId: gId, role: 'viewer' }] } },
      { c: 'teams', id: 't_g_out', op: 'put', v: { id: 't_g_out', name: 'Board', members: [{ userId: dId, role: 'admin' }] } },
    ]);
    await D.ops([{ c: 'org', id: 'org', op: 'patch', set: { legalHolds: [{ id: 'lh_g', name: 'Secret case', active: true, spaces: ['t_g_out'], itemIds: [] }] }, base: { legalHolds: hashValue(s.app.ws.org.legalHolds) } }]);
    const st = await G.state();
    assert.deepEqual(st.teams.map((t) => t.id), ['t_g_in']);
    assert.deepEqual(st.org.legalHolds, []);
    assert.ok(Object.keys(st.org).every((k) => ['legalHolds', 'name', 'domain', 'branding', 'policies', 'labels', 'dataTemplates', 'userQuota', 'quota', 'termsUrl', 'privacyUrl', 'supportEmail'].includes(k)));
    assert.equal((await D.state()).teams.length, 2);
  });
});

describe('stored bytes', () => {
  let s; let A; let aId;
  before(async () => {
    s = await startServer(undefined, { userQuotaMb: 1 });
    aId = await addUser(s.app, { name: 'Alice', email: 'alice@example.com' });
    A = client(s.base);
    await A.login('alice@example.com');
  });
  after(() => s.close());

  test('uploads sent side by side count together against the storage limit', async () => {
    const part = crypto.randomBytes(600 * 1024);
    const items = [1, 2, 3].map((i) => newItem({ id: `f_q_${i}`, name: `q${i}.bin` }));
    await A.ops(items.map((it) => ({ c: 'items', id: it.id, op: 'put', v: it })));
    const rs = await Promise.all(items.map((it) => A.put(`/api/files/${it.id}`, part)));
    assert.equal(rs.filter((r) => r.status === 200).length, 1);
    assert.ok(s.app.db.bytesOfUploader(aId) <= 1024 * 1024);
  });

  test('two writes to one file at once: the stored record matches the stored bytes', async () => {
    const it = newItem({ id: 'f_race', name: 'race.txt' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    await Promise.all(['first version', 'second version', 'third version'].map((t) => A.put(`/api/files/${it.id}`, bytes(t))));
    const got = (await A.get(`/api/files/${it.id}`)).data;
    assert.equal(s.app.db.blob(it.id).size, got.length);
    assert.ok(['first version', 'second version', 'third version'].includes(got.toString()));
  });
});

describe('share-link downloads', () => {
  let s; let A;
  const share = async (link, content = 'link bytes') => {
    const it = newItem({ id: `f_ln_${crypto.randomBytes(4).toString('hex')}`, name: 'shared.txt' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    await A.put(`/api/files/${it.id}`, bytes(content));
    const v = (await A.state()).items[it.id];
    await A.ops([patch(it.id, v, { link: { enabled: true, access: 'anyone', role: 'viewer', expires: null, password: false, allowDownload: true, maxDownloads: null, downloads: 0, ...link } })]);
    return { id: it.id, token: (await A.state()).items[it.id].link.token };
  };
  const visitor = async (token) => { const c = client(s.base); await c.get(`/api/links/${token}`); return c; };
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Alice', email: 'alice@example.com' });
    A = client(s.base);
    await A.login('alice@example.com');
  });
  after(() => s.close());

  test('reading the bytes for a preview uses up a download too; made-up “downloaded” reports don’t', async () => {
    const { id, token } = await share({ maxDownloads: 1 });
    const fake = await visitor(token);
    // Reporting a download without reading anything is refused once the limit is near, and never counts.
    assert.equal((await fake.post(`/api/links/${token}/log`, { event: 'downloaded', fileId: id })).status, 200);
    s.app.flushLinkLog();
    assert.equal(s.app.ws.items[id].link.downloads, 0);
    const v1 = await visitor(token);
    assert.equal((await v1.get(`/api/links/${token}/files/${id}`)).status, 200, 'a preview');
    assert.equal((await v1.req('GET', `/api/links/${token}/files/${id}`, undefined, { range: 'bytes=0-3' })).status, 206, 'the same visitor again');
    s.app.flushLinkLog();
    assert.equal(s.app.ws.items[id].link.downloads, 1);
    const v2 = await visitor(token);
    const late = await v2.get(`/api/links/${token}/files/${id}`);
    assert.equal(late.status, 403);
    assert.equal(late.data.code, 'link_download_limit');
  });

  test('with downloads off, a preview still loads but nothing is saved as a download', async () => {
    const { id, token } = await share({ allowDownload: false });
    const v = await visitor(token);
    const r = await v.get(`/api/links/${token}/files/${id}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition') || '', /^inline/);
    assert.equal((await v.get(`/api/links/${token}/files/${id}?download=1`)).status, 403);
    // Opening the address itself in a tab (fetch() can't send this header, so a plain request).
    const cookie = [...v.jar].map(([k, x]) => `${k}=${x}`).join('; ');
    const tab = await new Promise((resolve, reject) => {
      http.get(`${s.base}/api/links/${token}/files/${id}`, { headers: { cookie, 'sec-fetch-mode': 'navigate' } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    assert.equal(tab, 403);
  });

  test('a visitor’s .zip takes stored files from the server, whatever the browser says', async () => {
    const folder = newItem({ id: 'f_zl_fo', type: 'folder', name: 'Pack' });
    const f = newItem({ id: 'f_zl_bin', name: 'scan.bin', parentId: folder.id });
    await A.ops([{ c: 'items', id: folder.id, op: 'put', v: folder }, { c: 'items', id: f.id, op: 'put', v: f }]);
    await A.put(`/api/files/${f.id}`, bytes('stored bytes'));
    const v0 = (await A.state()).items[folder.id];
    await A.ops([patch(folder.id, v0, { link: { enabled: true, access: 'anyone', role: 'viewer', expires: null, password: false, allowDownload: true, maxDownloads: null, downloads: 0 } })]);
    const token = (await A.state()).items[folder.id].link.token;
    const anon = client(s.base);
    const job = await anon.post('/api/zips', { link: token, entries: [{ path: 'Pack/scan.bin', id: f.id, local: true }] });
    assert.equal(job.status, 200, JSON.stringify(job.data));
    assert.deepEqual(job.data.need, [], 'the server reads it itself; the visitor can’t swap in other bytes');
  });
});

describe('file requests', () => {
  let s; let A; let aId; let folderId;
  const put = (c, id, v) => c.ops([{ c: 'fileRequests', id, op: 'put', v: { id, ...v } }]);
  const send = (c, id, name, body, q = {}) => c.req('POST', `/api/requests/${id}/files?${new URLSearchParams({ name, ...q })}`, bytes(body), { 'content-type': 'text/plain' });
  before(async () => {
    s = await startServer(undefined, { requestUploadMax: 6 });
    aId = await addUser(s.app, { name: 'Alice', email: 'alice@example.com' });
    A = client(s.base);
    await A.login('alice@example.com');
    const folder = newItem({ id: 'f_req_inbox', type: 'folder', name: 'Inbox' });
    folderId = folder.id;
    await A.ops([{ c: 'items', id: folder.id, op: 'put', v: folder }]);
  });
  after(() => s.close());

  test('a visitor sees what the page needs, sends files, and they land in the folder as the requester’s', async () => {
    await put(A, 'fr_open_0123456789abcdefghij', { folderId, title: 'Receipts', message: 'Please send your receipts', enabled: true, requireIdentity: true, expires: null, uploads: [] });
    const anon = client(s.base);
    const info = await anon.get('/api/requests/fr_open_0123456789abcdefghij');
    assert.equal(info.data.status, 'active');
    assert.equal(info.data.request.title, 'Receipts');
    assert.equal(info.data.requester.name, 'Alice');
    assert.equal(info.data.request.createdBy, undefined);
    assert.equal(info.data.request.uploads, undefined, 'nobody sees what others sent');
    assert.equal((await send(anon, 'fr_open_0123456789abcdefghij', 'a.txt', 'hello')).status, 400, 'name and email are required');
    const q = { uploader: 'Vic Visitor', email: 'vic@outside.org', batch: 'batch_0001' };
    const r1 = await send(anon, 'fr_open_0123456789abcdefghij', 'a.txt', 'hello', q);
    assert.equal(r1.status, 200, JSON.stringify(r1.data));
    assert.equal((await send(anon, 'fr_open_0123456789abcdefghij', 'a.txt', 'again', q)).data.name, 'a (1).txt');
    const files = Object.values(s.app.ws.items).filter((i) => i.parentId === folderId);
    assert.equal(files.length, 2);
    assert.ok(files.every((f) => f.ownerId === aId && f.uploadedBy?.email === 'vic@outside.org'));
    const st = await A.state();
    assert.equal((await A.get(`/api/files/${files.find((f) => f.name === 'a.txt').id}`)).data.toString(), 'hello');
    const req = st.fileRequests.find((x) => x.id === 'fr_open_0123456789abcdefghij');
    assert.equal(req.uploads.length, 1, 'one batch, one entry');
    assert.equal(req.uploads[0].fileIds.length, 2);
    assert.equal(st.notifications.filter((n) => n.type === 'upload' && /Receipts/.test(n.text)).length, 1);
  });

  test('closed, unknown and expired requests take nothing', async () => {
    await put(A, 'fr_closed_0123456789abcdefghij', { folderId, title: 'Old', enabled: false, requireIdentity: false, expires: null, uploads: [] });
    await put(A, 'fr_exp_0123456789abcdefghij', { folderId, title: 'Late', enabled: true, requireIdentity: false, expires: Date.now() - 1000, uploads: [] });
    const anon = client(s.base);
    assert.equal((await anon.get('/api/requests/fr_closed_0123456789abcdefghij')).data.status, 'closed');
    assert.equal((await anon.get('/api/requests/fr_closed_0123456789abcdefghij')).data.request, undefined);
    assert.equal((await anon.get('/api/requests/nope')).data.status, 'closed');
    assert.equal((await anon.get('/api/requests/fr_exp_0123456789abcdefghij')).data.status, 'expired');
    assert.equal((await send(anon, 'fr_closed_0123456789abcdefghij', 'x.txt', 'x')).status, 403);
    assert.equal((await send(anon, 'fr_exp_0123456789abcdefghij', 'x.txt', 'x')).status, 403);
  });

  test('a password-protected request opens only with its password', async () => {
    const { hashSecret } = await import('../../src/data/storage/secrets.js');
    await put(A, 'fr_pw_0123456789abcdefghij', { folderId, title: 'Private', enabled: true, requireIdentity: false, expires: null, secretHash: await hashSecret('let me in'), uploads: [] });
    const anon = client(s.base);
    const info = await anon.get('/api/requests/fr_pw_0123456789abcdefghij');
    assert.equal(info.data.locked, true);
    assert.equal(info.data.request, undefined);
    assert.equal((await send(anon, 'fr_pw_0123456789abcdefghij', 'x.txt', 'x')).status, 401);
    assert.equal((await anon.post('/api/requests/fr_pw_0123456789abcdefghij/unlock', { password: 'wrong' })).status, 401);
    assert.equal((await anon.post('/api/requests/fr_pw_0123456789abcdefghij/unlock', { password: 'let me in' })).status, 200);
    assert.equal((await anon.get('/api/requests/fr_pw_0123456789abcdefghij')).data.request.title, 'Private');
    assert.equal((await send(anon, 'fr_pw_0123456789abcdefghij', 'x.txt', 'x')).status, 200);
  });

  test('each connection may send only so many files in a while', async () => {
    await put(A, 'fr_flood_0123456789abcdefghij', { folderId, title: 'Flood', enabled: true, requireIdentity: false, expires: null, uploads: [] });
    const anon = client(s.base);
    const rs = [];
    for (let i = 0; i < 8; i++) rs.push((await send(anon, 'fr_flood_0123456789abcdefghij', `f${i}.txt`, 'x')).status);
    assert.ok(rs.includes(429));
  });
});
