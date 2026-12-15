// Pre-launch security fixes: who may move, comment, decide and delete; share-link downloads; temporary passwords;
// first-run setup; rate limits under parallel requests; legal holds and locks on stored bytes; live streams.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';
import { createProxyTrust } from '../lib/proxy.js';

const patch = (id, before, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(before?.[k])])) });
const bytes = (t) => new TextEncoder().encode(t);

describe('workspace permissions', () => {
  let s; let A; let B; let C; let D; let aId; let bId; let cId; let dId;
  const view = async (c, id) => (await c.state()).items[id];
  const change = async (c, id, set) => c.ops([patch(id, await view(c, id), set)]);
  before(async () => {
    s = await startServer();
    aId = await addUser(s.app, { name: 'Alice', email: 'alice@example.com' });
    bId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    cId = await addUser(s.app, { name: 'Carol', email: 'carol@example.com' });
    dId = await addUser(s.app, { name: 'Dee Admin', email: 'dee@example.com', role: 'Admin' });
    A = client(s.base); B = client(s.base); C = client(s.base); D = client(s.base);
    await Promise.all([A.login('alice@example.com'), B.login('bob@example.com'), C.login('carol@example.com'), D.login('dee@example.com')]);
  });
  after(() => s.close());

  test('moving: an editor can’t take someone’s file into their own folders, nor set its owner', async () => {
    const folder = newItem({ id: 'f_mv_af', type: 'folder', name: 'Alice shared' });
    const sub = newItem({ id: 'f_mv_sub', type: 'folder', name: 'Sub', parentId: folder.id });
    const file = newItem({ id: 'f_mv_y', name: 'payroll.xlsx', parentId: folder.id });
    await A.ops([{ c: 'items', id: folder.id, op: 'put', v: { ...folder, sharedWith: [{ userId: bId, role: 'editor' }] } }, { c: 'items', id: sub.id, op: 'put', v: sub }, { c: 'items', id: file.id, op: 'put', v: file }]);
    const stash = newItem({ id: 'f_mv_bf', type: 'folder', name: 'Bob stash' });
    await B.ops([{ c: 'items', id: stash.id, op: 'put', v: stash }]);
    const r = await change(B, file.id, { parentId: stash.id });
    assert.equal(r.data.rejected.length, 1);
    assert.equal(s.app.ws.items[file.id].parentId, folder.id);
    assert.equal((await change(B, file.id, { ownerId: bId })).data.rejected.length, 1);
    assert.equal((await change(B, file.id, { link: { enabled: true, access: 'anyone', role: 'viewer' } })).data.rejected.length, 1);
    // Within Alice's folder, an editor moves things around freely.
    assert.deepEqual((await change(B, file.id, { parentId: sub.id })).data.rejected, []);
    // Alice (the owner) may move it anywhere she can write.
    assert.deepEqual((await change(A, file.id, { parentId: null, space: 'my' })).data.rejected, []);
  });

  test('moving: held data can’t be taken out from under a legal hold, and its contents can’t be rewritten', async () => {
    const T = 't_mv_hold';
    await D.ops([{ c: 'teams', id: T, op: 'put', v: { id: T, name: 'Legal', members: [{ userId: dId, role: 'admin' }, { userId: aId, role: 'admin' }, { userId: bId, role: 'editor' }] } }]);
    const h = newItem({ id: 'f_mv_h', name: 'evidence.txt', space: T, content: 'held evidence' });
    await A.ops([{ c: 'items', id: h.id, op: 'put', v: h }]);
    assert.equal((await A.put(`/api/files/${h.id}`, bytes('EVIDENCE'))).status, 200);
    const org = s.app.ws.org;
    assert.deepEqual((await D.ops([{ c: 'org', id: 'org', op: 'patch', set: { legalHolds: [{ id: 'lh1', name: 'Case', active: true, spaces: [T], itemIds: [] }] }, base: { legalHolds: hashValue(org.legalHolds) } }])).data.rejected, []);
    // Even the team admin can't move it to their own folders while held.
    const mine = newItem({ id: 'f_mv_am', type: 'folder', name: 'Alice own' });
    await A.ops([{ c: 'items', id: mine.id, op: 'put', v: mine }]);
    assert.equal((await change(A, h.id, { parentId: mine.id })).data.rejected[0].reason, 'This item is under a legal hold');
    assert.equal((await change(B, h.id, { content: '', versions: [] })).data.rejected.length, 1);
    assert.equal((await B.put(`/api/files/${h.id}`, bytes('TAMPERED'))).status, 403);
    assert.equal((await A.req('DELETE', `/api/files/${h.id}`)).status, 403);
    assert.equal((await A.get(`/api/files/${h.id}`)).data.toString(), 'EVIDENCE');
    assert.equal((await A.ops([{ c: 'items', id: h.id, op: 'del' }])).data.rejected.length, 1);
    await D.ops([{ c: 'org', id: 'org', op: 'patch', set: { legalHolds: [] }, base: { legalHolds: hashValue(s.app.ws.org.legalHolds) } }]);
  });

  test('comments: new ones are the sender’s; people edit and delete only their own; the owner may delete any', async () => {
    const it = newItem({ id: 'f_cm', name: 'notes.txt', sharedWith: [{ userId: bId, role: 'commenter' }, { userId: cId, role: 'commenter' }] });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: { ...it, comments: [{ id: 'c1', userId: aId, text: 'Approved by legal', at: 1 }] } }]);
    // A forged comment "by Alice" is stored as Carol's; Alice's own comment can't be rewritten.
    assert.equal((await change(C, it.id, { comments: [{ id: 'c1', userId: aId, text: 'REJECTED (forged)', at: 1 }] })).data.rejected.length, 1);
    assert.deepEqual((await change(C, it.id, { comments: [{ id: 'c1', userId: aId, text: 'Approved by legal', at: 1 }, { id: 'c2', userId: aId, text: 'forged', at: 2 }] })).data.rejected, []);
    const stored = s.app.ws.items[it.id].comments;
    assert.equal(stored.find((c) => c.id === 'c2').userId, cId);
    assert.equal(stored.find((c) => c.id === 'c1').text, 'Approved by legal');
    // Bob can't delete Carol's comment, but may resolve it; Carol may edit her own; Alice (owner) deletes anything.
    assert.equal((await change(B, it.id, { comments: stored.filter((c) => c.id !== 'c2') })).data.rejected.length, 1);
    assert.deepEqual((await change(B, it.id, { comments: stored.map((c) => (c.id === 'c2' ? { ...c, resolved: true, resolvedBy: bId, resolvedAt: 5 } : c)) })).data.rejected, []);
    assert.deepEqual((await change(C, it.id, { comments: s.app.ws.items[it.id].comments.map((c) => (c.id === 'c2' ? { ...c, text: 'mine, edited' } : c)) })).data.rejected, []);
    assert.deepEqual((await change(A, it.id, { comments: [] })).data.rejected, []);
    // Markup: the same rules.
    await change(C, it.id, { annotations: [{ id: 'an1', by: aId, page: 1, at: 1 }] });
    assert.equal(s.app.ws.items[it.id].annotations[0].by, cId);
    assert.equal((await change(B, it.id, { annotations: [] })).data.rejected.length, 1);
  });

  test('a malformed change is refused on its own, without restarting the workspace for everyone', async () => {
    const it = newItem({ id: 'f_bad', name: 'bad.txt', sharedWith: [{ userId: bId, role: 'commenter' }] });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    const live = await liveStream(s.base, A);
    try {
      const r = await B.ops([patch(it.id, await view(B, it.id), { comments: [null] }), patch(it.id, await view(B, it.id), { comments: [{ id: 'cx', text: 'hi', mentions: 'x' }] }), { c: 'prefs', id: bId, op: 'patch', set: { recentSearches: ['ok'] } }]);
      assert.equal(r.status, 200);
      assert.equal(r.data.rejected.length, 2);
      await new Promise((res) => setTimeout(res, 50));
      assert.ok(!live.events.some((e) => e.ev === 'snapshot'), 'nobody was sent a fresh snapshot');
    } finally { live.close(); }
  });

  test('the link visit log is the server’s: editors can’t write it; the owner may only clear it', async () => {
    const it = newItem({ id: 'f_ll', name: 'log.txt', sharedWith: [{ userId: bId, role: 'editor' }] });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: { ...it, linkLog: [{ id: 'l1', event: 'viewed', at: 1 }] } }]);
    assert.deepEqual(s.app.ws.items[it.id].linkLog, [], 'a new item starts with no visits');
    assert.equal((await change(B, it.id, { linkLog: [{ id: 'fake', event: 'viewed', at: 1 }] })).data.rejected.length, 1);
    assert.equal((await change(A, it.id, { linkLog: [{ id: 'fake', event: 'viewed', at: 1 }] })).data.rejected.length, 1);
    assert.deepEqual((await change(A, it.id, { linkLog: [] })).data.rejected, []);
  });

  test('approvals and tasks: who asked is the sender; approvers record only their own decision', async () => {
    const it = newItem({ id: 'f_ap', name: 'contract.pdf', sharedWith: [{ userId: bId, role: 'viewer' }, { userId: cId, role: 'viewer' }] });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    const ap = { id: 'ap_1', itemId: it.id, requestedBy: aId, mode: 'all', status: 'approved', approvers: [{ userId: cId, decision: 'approved' }, { userId: aId, decision: 'pending' }] };
    assert.deepEqual((await B.ops([{ c: 'approvals', id: ap.id, op: 'put', v: ap }])).data.rejected, [], 'Bob may ask for approval…');
    let stored = s.app.ws.lists.get('approvals').map.get(ap.id).v;
    assert.equal(stored.requestedBy, bId, '…as himself');
    assert.equal(stored.status, 'pending');
    assert.ok(stored.approvers.every((x) => x.decision === 'pending'));
    // Nobody can be an approver of their own request.
    assert.equal((await A.ops([{ c: 'approvals', id: 'ap_2', op: 'put', v: { ...ap, id: 'ap_2', approvers: [{ userId: aId, decision: 'pending' }] } }])).data.rejected.length, 1);
    const own = { id: 'ap_3', itemId: it.id, mode: 'all', approvers: [{ userId: bId }, { userId: cId }] };
    await A.ops([{ c: 'approvals', id: own.id, op: 'put', v: own }]);
    stored = s.app.ws.lists.get('approvals').map.get(own.id).v;
    const decide = (c, approvers, extra = {}) => c.ops([{ c: 'approvals', id: own.id, op: 'patch', set: { approvers, ...extra }, base: { approvers: hashValue(stored.approvers), ...Object.fromEntries(Object.keys(extra).map((k) => [k, hashValue(stored[k])])) } }]);
    // Carol can't decide for Bob; the requester can't decide at all.
    assert.equal((await decide(C, stored.approvers.map((x) => ({ ...x, decision: 'approved' })))).data.rejected.length, 1);
    assert.equal((await decide(A, stored.approvers.map((x) => ({ ...x, decision: 'approved' })), { status: 'approved' })).data.rejected.length, 1);
    assert.deepEqual((await decide(B, stored.approvers.map((x) => (x.userId === bId ? { ...x, decision: 'approved' } : x)), { status: 'approved' })).data.rejected, []);
    stored = s.app.ws.lists.get('approvals').map.get(own.id).v;
    assert.equal(stored.status, 'pending', 'the server works out the status: Carol hasn’t decided');
    // Tasks: the creator is the sender; an assignee only completes it.
    await B.ops([{ c: 'tasks', id: 'tk_1', op: 'put', v: { id: 'tk_1', itemId: it.id, title: 'Do it', assigneeId: cId, createdBy: aId } }]);
    const tk = s.app.ws.lists.get('tasks').map.get('tk_1').v;
    assert.equal(tk.createdBy, bId);
    assert.equal((await C.ops([{ c: 'tasks', id: 'tk_1', op: 'patch', set: { title: 'Delete everything' }, base: { title: hashValue(tk.title) } }])).data.rejected.length, 1);
    assert.deepEqual((await C.ops([{ c: 'tasks', id: 'tk_1', op: 'patch', set: { status: 'done', completedBy: cId }, base: { status: hashValue(tk.status), completedBy: hashValue(tk.completedBy) } }])).data.rejected, []);
    assert.equal((await C.ops([{ c: 'tasks', id: 'tk_1', op: 'del' }])).data.rejected.length, 1);
  });

  test('organization labels: members add their own, never change or remove anyone else’s; bad shapes are refused', async () => {
    const org = s.app.ws.org;
    const set = (c, labels) => c.ops([{ c: 'org', id: 'org', op: 'patch', set: { labels }, base: { labels: hashValue(s.app.ws.org.labels) } }]);
    assert.equal((await set(B, [{ id: 'z', name: 'x'.repeat(1000) }])).data.rejected.length, 1);
    assert.equal((await set(B, [])).data.rejected.length, 1, 'can’t remove the organization’s labels');
    assert.deepEqual((await set(B, [...org.labels, { id: 'lb-bob', name: 'Bob’s', color: '#000' }])).data.rejected, []);
    assert.equal(s.app.ws.org.labels.find((l) => l.id === 'lb-bob').createdBy, bId);
    assert.equal((await set(C, s.app.ws.org.labels.filter((l) => l.id !== 'lb-bob'))).data.rejected.length, 1);
    assert.deepEqual((await set(B, s.app.ws.org.labels.filter((l) => l.id !== 'lb-bob'))).data.rejected, []);
    assert.equal((await B.ops([{ c: 'org', id: 'org', op: 'patch', set: { policies: { ...org.policies, publicLinks: false } }, base: { policies: hashValue(org.policies) } }])).data.rejected.length, 1);
  });

  test('stored bytes: only the owner deletes them; a checked-out file takes bytes only from whoever checked it out', async () => {
    const it = newItem({ id: 'f_by', name: 'report.txt', sharedWith: [{ userId: bId, role: 'editor' }] });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    assert.equal((await A.put(`/api/files/${it.id}`, bytes('owner bytes'))).status, 200);
    const del = await B.req('DELETE', `/api/files/${it.id}`);
    assert.equal(del.status, 403);
    assert.equal(del.data.code, 'not_owner');
    await change(A, it.id, { lock: { by: aId, at: Date.now() } });
    const put = await B.put(`/api/files/${it.id}`, bytes('bob bytes'));
    assert.equal(put.status, 409);
    assert.equal(put.data.code, 'locked');
    assert.equal((await B.get(`/api/files/${it.id}`)).data.toString(), 'owner bytes');
    await change(A, it.id, { lock: null });
  });

  test('an editor saving a new version: everyone gets the new contents, the old bytes stay with the old version', async () => {
    const it = newItem({ id: 'f_ver', name: 'memo.docx', sharedWith: [{ userId: bId, role: 'editor' }, { userId: cId, role: 'viewer' }] });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    assert.equal((await A.put(`/api/files/${it.id}`, bytes('original docx'))).status, 200);
    // Bob edits in place (the app sends the edited body as a new version; it no longer deletes bytes itself).
    const v = await view(B, it.id);
    const r = await B.ops([patch(it.id, v, { html: '<p>edited</p>', version: 2, versions: [{ id: 'v1', no: 1, hasBlob: true }] })]);
    assert.deepEqual(r.data.rejected, []);
    assert.equal((await C.get(`/api/files/${it.id}`)).status, 404, 'the outdated bytes are gone for everyone');
    assert.equal((await C.get(`/api/files/${it.id}@v1`)).data.toString(), 'original docx');
    assert.deepEqual(Object.keys((await view(C, it.id))._bytes), [`${it.id}@v1`]);
    // Nobody plants other bytes as the current version's (audit 5 S6): only the file's own bytes are copied there.
    assert.equal((await B.req('POST', `/api/files/${it.id}@v2/copy`, { from: `${it.id}@v1` })).status, 409);
    // A new upload (as Replace sends it: staged, then copied into place once the new version is accepted).
    assert.equal((await B.put(`/api/files/${it.id}@v900777`, bytes('uploaded v3'))).status, 200);
    const v2 = await view(B, it.id);
    assert.deepEqual((await B.ops([patch(it.id, v2, { version: 3, versions: [{ id: 'v2', no: 2 }, ...v2.versions] })])).data.rejected, []);
    assert.equal((await B.req('POST', `/api/files/${it.id}/copy`, { from: `${it.id}@v900777` })).status, 200);
    assert.equal((await C.get(`/api/files/${it.id}`)).data.toString(), 'uploaded v3');
    // Editors can't wipe history; the owner can delete a version, and its bytes go with it.
    const v3 = await view(B, it.id);
    assert.equal((await B.ops([patch(it.id, v3, { versions: [] })])).data.rejected.length, 1);
    assert.deepEqual((await A.ops([patch(it.id, await view(A, it.id), { versions: v3.versions.filter((x) => x.no !== 1) })])).data.rejected, []);
    assert.equal(s.app.db.blob(`${it.id}@v1`), null);
  });

  test('a team member hears they were added to a team folder', async () => {
    await A.ops([{ c: 'teams', id: 't_note', op: 'put', v: { id: 't_note', name: 'Ops', members: [{ userId: aId, role: 'admin' }, { userId: cId, role: 'viewer' }] } }]);
    const notes = (u) => [...s.app.ws.lists.get('notifications').map.values()].map((e) => e.v).filter((n) => n.userId === u && n.type === 'team');
    assert.ok(notes(cId).some((n) => n.text.includes('"Ops"')));
    assert.equal(notes(aId).filter((n) => n.text.includes('"Ops"')).length, 0);
  });

  test('old Trash is emptied on the server after the retention period (never what a hold covers)', async () => {
    const old = newItem({ id: 'f_tr_old', name: 'old.txt' });
    const held = newItem({ id: 'f_tr_held', name: 'held.txt' });
    await A.ops([{ c: 'items', id: old.id, op: 'put', v: { ...old, trashed: true } }, { c: 'items', id: held.id, op: 'put', v: { ...held, trashed: true } }]);
    // When they went to Trash is the server's to record: set it back 90 days here.
    for (const id of [old.id, held.id]) s.app.ws.patchItem(id, (it) => ({ ...it, trashedAt: Date.now() - 90 * 86400000 }));
    await A.put(`/api/files/${old.id}`, bytes('gone soon'));
    s.app.ws.org = { ...s.app.ws.org, policies: { ...s.app.ws.org.policies, trashRetentionDays: 30 }, legalHolds: [{ id: 'lh2', active: true, itemIds: [held.id], spaces: [] }] };
    await s.app.purgeTrash();
    assert.equal(s.app.ws.items[old.id], undefined);
    assert.equal(s.app.db.blob(old.id), null);
    assert.ok(s.app.ws.items[held.id]);
    s.app.ws.org = { ...s.app.ws.org, legalHolds: [] };
  });
});

describe('share-link downloads', () => {
  let s; let A;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Alice', email: 'alice@example.com' });
    A = client(s.base); await A.login('alice@example.com');
  });
  after(() => s.close());
  const share = async (link) => {
    const it = newItem({ name: 'brochure.txt', mime: 'text/plain' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: { ...it, link: { enabled: true, access: 'anyone', role: 'viewer', ...link } } }]);
    await A.put(`/api/files/${it.id}`, bytes('brochure'), 'text/plain');
    return { id: it.id, token: s.app.ws.items[it.id].link.token };
  };

  test('downloads off: the file can be viewed through the link, not downloaded', async () => {
    const { id, token } = await share({ allowDownload: false });
    const anon = client(s.base);
    assert.equal((await anon.get(`/api/links/${token}/files/${id}`)).data.toString(), 'brochure');
    const dl = await anon.get(`/api/links/${token}/files/${id}?download=1`);
    assert.equal(dl.status, 403);
    assert.equal(dl.data.code, 'link_download_off');
  });

  test('a download limit is counted on the server, once per download', async () => {
    const { id, token } = await share({ maxDownloads: 2, downloads: 0 });
    // Each visitor gets its own visitor cookie from the link page.
    const visitor = async () => { const c = client(s.base); await c.get(`/api/links/${token}`); return c; };
    const anon = await visitor();
    assert.equal((await anon.get(`/api/links/${token}/files/${id}?download=1`)).status, 200);
    // What the browser reports afterwards, and reading the same bytes again soon after, aren't counted again.
    assert.equal((await anon.post(`/api/links/${token}/log`, { event: 'downloaded', fileId: id })).status, 200);
    assert.equal((await anon.get(`/api/links/${token}/files/${id}?download=1`)).status, 200);
    const other = await visitor();
    assert.equal((await other.get(`/api/links/${token}/files/${id}?download=1`)).status, 200);
    const third = await (await visitor()).get(`/api/links/${token}/files/${id}?download=1`);
    assert.equal(third.status, 403);
    assert.equal(third.data.code, 'link_download_limit');
    s.app.flushLinkLog();
    assert.equal(s.app.ws.items[id].link.downloads, 2);
    assert.equal(s.app.ws.items[id].linkLog.filter((e) => e.event === 'downloaded').length, 2);
  });

  test('a link that isn’t open yet shows neither the file’s name nor its owner', async () => {
    const { id, token } = await share({ access: 'org' });
    const r = await client(s.base).get(`/api/links/${token}`);
    assert.equal(r.data.allowed, false);
    assert.equal(r.data.state.items[id].name, '');
    assert.equal(r.data.state.items[id].ownerId, undefined);
    assert.deepEqual(r.data.state.users, []);
    assert.equal(r.data.state.org.policies.twoFactor, undefined, 'only the policies the link page needs');
    assert.equal(r.data.state.org.policies.publicLinks, true);
  });

  test('wrong link passwords sent all at once are limited like one after another', async () => {
    const { hashSecret } = await import('../../src/data/storage/secrets.js');
    const { token } = await share({ password: true, secretHash: await hashSecret('right one') });
    const anon = client(s.base);
    const rs = await Promise.all(Array.from({ length: 20 }, () => anon.post(`/api/links/${token}/unlock`, { password: 'wrong' })));
    assert.equal(rs.filter((r) => r.status === 401).length, 10);
    assert.equal(rs.filter((r) => r.status === 429).length, 10);
  });
});

describe('accounts', () => {
  let s; let admin; let adminId;
  before(async () => {
    s = await startServer(undefined, { loginMax: 8 });
    adminId = await addUser(s.app, { name: 'Root', email: 'root@example.com', role: 'Admin' });
    admin = client(s.base); await admin.login('root@example.com');
  });
  after(() => s.close());

  test('a temporary password from an admin must be changed before anything else', async () => {
    const r = await admin.post('/api/admin/users', { name: 'Newbie', email: 'new@example.com', password: 'temp-pass-1' });
    assert.equal(r.status, 200);
    const n = client(s.base);
    const login = await n.login('new@example.com', 'temp-pass-1');
    assert.equal(login.data.mustChangePassword, true);
    assert.equal((await n.get('/api/me')).data.mustChangePassword, true);
    const blocked = await n.get('/api/state');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.code, 'password_change_required');
    assert.equal((await n.ops([{ c: 'prefs' }])).data.code, 'password_change_required');
    assert.equal((await n.post('/api/auth/password', { current: 'temp-pass-1', next: 'temp-pass-1' })).status, 400);
    assert.equal((await n.post('/api/auth/password', { current: 'temp-pass-1', next: 'my-own-password' })).status, 200);
    assert.equal((await n.get('/api/me')).data.mustChangePassword, false);
    assert.equal((await n.get('/api/state')).status, 200);
    // An admin's reset makes it temporary again.
    await admin.post(`/api/admin/users/${r.data.user.id}/password`, { password: 'reset-pass-1' });
    assert.equal((await n.login('new@example.com', 'reset-pass-1')).data.mustChangePassword, true);
    assert.equal((await admin.get('/api/me')).data.mustChangePassword, false);
    void adminId;
  });

  test('sign-in attempts sent all at once are limited like one after another', async () => {
    await addUser(s.app, { name: 'Target', email: 'target@example.com' });
    const rs = await Promise.all(Array.from({ length: 20 }, () => client(s.base).login('target@example.com', 'wrong-password')));
    assert.equal(rs.filter((r) => r.status === 401).length, 8);
    assert.equal(rs.filter((r) => r.status === 429).length, 12);
  });

  test('live streams: at most 20 per sign-in; one whose session ended is closed', async () => {
    const c = client(s.base);
    await c.login('root@example.com');
    const streams = [];
    for (let i = 0; i < 19; i++) streams.push(await liveStream(s.base, c)); // + the one below = 20 for this sign-in
    const last = await liveStream(s.base, c);
    const cookie = [...c.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const extra = await fetch(`${s.base}/api/events`, { headers: { cookie } });
    assert.equal(extra.status, 429);
    await extra.body?.cancel();
    const sid = (await c.get('/api/me')).data.sessionId;
    s.app.db.endSession(sid, null);
    s.app.revalidateStreams();
    await until(() => last.events.some((e) => e.ev === 'signout'));
    for (const x of [...streams, last]) x.close();
  });
});

describe('first-run setup', () => {
  test('needs the setup token from the server log; names the organization; no sample company settings', async () => {
    const s = await startServer(undefined, { requireSetupToken: true, setupToken: 'tok-123456' });
    try {
      const c = client(s.base);
      const h = (await c.get('/api/health')).data;
      assert.equal(h.setup, true);
      assert.equal(h.setupTokenRequired, true);
      // A password everyone tries first is refused for the first admin (who chooses it).
      assert.equal((await c.post('/api/setup', { name: 'Ada', email: 'ada@acme.test', password: 'password123', orgName: 'Acme Ltd', setupToken: 'tok-123456' })).data.code, 'weak_password');
      assert.equal((await c.post('/api/setup', { name: 'Ada Lovelace', email: 'lovelace@acme.test', password: 'lovelace1', orgName: 'Acme Ltd', setupToken: 'tok-123456' })).status, 400);
      const body = { name: 'Ada', email: 'ada@acme.test', password: 'blue river lantern', orgName: 'Acme Ltd' };
      const no = await c.post('/api/setup', body);
      assert.equal(no.status, 403);
      assert.equal(no.data.code, 'setup_token_invalid');
      assert.equal((await c.post('/api/setup', { ...body, setupToken: 'nope' })).status, 403);
      assert.equal((await c.post('/api/setup', { ...body, setupToken: 'tok-123456' })).status, 200);
      const org = (await c.get('/api/state')).data.state.org;
      assert.equal(org.name, 'Acme Ltd');
      assert.equal(org.domain, 'acme.test');
      assert.equal(org.policies.allowedDomains, '');
      assert.equal(org.branding.supportEmail, '');
      assert.equal((await c.get('/api/health')).data.setupTokenRequired, false);
      assert.equal(s.app.setupToken, null);
    } finally { await s.close(); }
  });
});

describe('client address behind a proxy', () => {
  test('X-Forwarded-For counts only on requests from a trusted proxy', () => {
    const t = createProxyTrust(true);
    assert.equal(t.clientIp('203.0.113.9', '1.2.3.4'), '203.0.113.9', 'straight from the internet: the header is ignored');
    assert.equal(t.clientIp('::ffff:172.17.0.1', '6.6.6.6, 198.51.100.7'), '198.51.100.7');
    assert.equal(createProxyTrust(false).clientIp('127.0.0.1', '1.2.3.4'), '127.0.0.1');
    const chain = createProxyTrust(true, '10.0.0.5, 173.245.48.0/20');
    assert.equal(chain.clientIp('10.0.0.5', '6.6.6.6, 198.51.100.7, 173.245.48.10'), '198.51.100.7');
    assert.equal(chain.clientIp('192.168.1.10', '6.6.6.6'), '192.168.1.10', 'not one of the named proxies');
  });
});

describe('live rooms: locks, holds and uploaded bytes', () => {
  let s; let A; let B; let aId; let bId; let aLive; let bLive;
  const fileId = 'f_room_lock';
  const book = { sheets: [{ id: 'S1', name: 'Sheet1', data: [['a1']], fmt: {}, colFmt: {}, rowFmt: {}, colW: {}, rowH: {}, hiddenRows: [], hiddenCols: [], merges: [], freeze: { r: 0, c: 0 }, cf: [], filter: null, grid: true, objects: [], notes: {}, links: {}, sparks: {}, print: {}, validation: [], outline: { rows: [], cols: [] } }] };
  before(async () => {
    s = await startServer();
    aId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    bId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    A = client(s.base); B = client(s.base);
    await A.login('ann@example.com'); await B.login('bo@example.com');
    const it = { ...newItem({ id: fileId, name: 'Budget.xlsx', sharedWith: [{ userId: bId, role: 'editor' }] }), ext: 'xlsx' };
    await A.ops([{ c: 'items', id: fileId, op: 'put', v: it }]);
    assert.equal((await A.put(`/api/files/${fileId}`, bytes('original xlsx'))).status, 200);
    [aLive, bLive] = await Promise.all([liveStream(s.base, A), liveStream(s.base, B)]);
  });
  after(() => { aLive.close(); bLive.close(); return s.close(); });
  const room = (c, live, path, body) => c.post(`/api/rooms/${fileId}/${path}`, { conn: live.connId, ...body });

  test('while someone else has the file checked out, nobody else changes it live; live edits replace the uploaded bytes', async () => {
    const aj = await room(A, aLive, 'join', { kind: 'book' });
    assert.equal(aj.status, 200);
    assert.equal((await room(A, aLive, 'seed', { content: book, rev: aj.data.rev })).status, 200);
    const it = s.app.ws.items[fileId];
    await A.ops([patch(fileId, (await A.state()).items[fileId], { lock: { by: aId, at: Date.now() } })]);
    const j = await room(B, bLive, 'join', { kind: 'book' });
    assert.equal(j.data.canEdit, false);
    const r = await room(B, bLive, 'ops', { base: j.data.seq, ops: [{ t: 'cell', s: 'S1', r: 0, c: 0, v: 'Bo' }] });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, 'locked');
    assert.equal((await room(A, aLive, 'ops', { base: j.data.seq, ops: [{ t: 'cell', s: 'S1', r: 0, c: 0, v: 'Ann' }] })).status, 200);
    s.app.rooms.flushAll();
    await until(() => !s.app.db.blob(fileId));
    const now = s.app.ws.items[fileId];
    assert.equal(now.version, (it.version || 1) + 1);
    assert.equal(now.versions[0].hasBlob, true);
    assert.deepEqual(Object.keys(s.app.ws.bytesOf(fileId)), [`${fileId}@v${it.version || 1}`], 'the item’s own key is gone from _bytes');
    assert.equal((await B.get(`/api/files/${fileId}@v${it.version || 1}`)).data.toString(), 'original xlsx');
  });
});

describe('health', () => {
  test('says whether the request is signed in, and nothing more', async () => {
    const s = await startServer();
    try {
      await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
      const c = client(s.base);
      assert.equal((await c.get('/api/health')).data.signedIn, false);
      await c.login('ann@example.com');
      const h = (await c.get('/api/health')).data;
      assert.equal(h.signedIn, true);
      assert.equal(h.user, undefined);
    } finally { await s.close(); }
  });
});
