// Batch C, server and security: file types that can't break downloads, the repeated-character password check,
// check-outs only in one's own name, nameless files in offboarding, password changes ending other sessions and old
// reset links, an account lockout attackers can't keep up against a known browser, share-link .zip limits counted
// when the download starts, "@domain" in allowed domains, malformed legal holds, and activity entries sent twice.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';
import { weakPassword } from '../lib/auth.js';
import { safeMime, legalHoldsProblem } from '../lib/validate.js';
import { activeHolds, blocksPermanentDelete } from '../../src/store/selectors.js';

const reason = (r) => r.data?.rejected?.[0]?.reason;
const patchOf = (s, id, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.items[id][k])])) });
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

describe('batch C (server)', () => {
  let s; let ann; let bob; let adm; let annId; let bobId; let admId;
  before(async () => {
    s = await startServer(undefined, { quiet: true });
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@acme.ph' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@acme.ph' });
    admId = await addUser(s.app, { name: 'Adm', email: 'adm@acme.ph', role: 'Admin' });
    ann = client(s.base); bob = client(s.base); adm = client(s.base);
    await ann.login('ann@acme.ph'); await bob.login('bob@acme.ph'); await adm.login('adm@acme.ph');
  });
  after(() => s.close());

  test('S9: a malformed file type is never stored, and one already stored still downloads', async () => {
    assert.equal(safeMime('text/plain; charset=utf-8'), 'text/plain; charset=utf-8');
    assert.equal(safeMime('image/svg+xml'), 'image/svg+xml');
    for (const bad of ['text/plain\r\nX-Evil: 1', 'nonsense', '', null, 42, 'a/b; q="😀"', `text/${'x'.repeat(300)}`]) assert.equal(safeMime(bad), 'application/octet-stream', String(bad));
    // A resumable upload announcing a type with a line break: stored as a plain download.
    const bytes = Buffer.from('hello');
    const start = await ann.post('/api/uploads', { key: 'f_c9', size: bytes.length, type: 'text/plain\nX-Evil: 1' });
    assert.equal(start.status, 200, JSON.stringify(start.data));
    await ann.put(`/api/uploads/${start.data.id}?offset=0`, bytes);
    assert.equal((await ann.post(`/api/uploads/${start.data.id}/finish`)).status, 200);
    await ann.ops([{ c: 'items', id: 'f_c9', op: 'put', v: newItem({ id: 'f_c9', name: 'h.txt', size: bytes.length }) }]);
    assert.equal(s.app.db.blob('f_c9').mime, 'application/octet-stream');
    // Stored before types were checked: the download still works (served as a plain download).
    const b = s.app.db.blob('f_c9');
    s.app.db.putBlob({ key: 'f_c9', itemId: 'f_c9', size: b.size, mime: 'text/plain\r\nX-Evil: 1', etag: b.etag, uploader: annId });
    const r = await ann.get('/api/files/f_c9');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/octet-stream');
    assert.equal(r.headers.get('x-evil'), null);
    assert.equal(r.data.toString(), 'hello');
  });

  test('S10: one character repeated is refused as too easy; ordinary passwords are not', () => {
    assert.match(weakPassword('aaaaaaaaaa'), /too easy/);
    assert.match(weakPassword('1111111111'), /too easy/);
    assert.equal(weakPassword('blue-kettle-on-mars'), null);
    assert.equal(weakPassword('aaaaaaaaab'), null);
  });

  test('S11: a file is checked out only as oneself; someone else’s check-out can be ended by a manager, not taken', async () => {
    await ann.ops([{ c: 'items', id: 'f_c11', op: 'put', v: newItem({ id: 'f_c11', name: 'c.txt', content: 'x', sharedWith: [{ userId: bobId, role: 'editor' }] }) }]);
    assert.match(reason(await bob.ops([patchOf(s, 'f_c11', { lock: { by: annId, at: Date.now() } })])), /as yourself/, 'not in someone else’s name');
    assert.equal(s.app.ws.items.f_c11.lock, null);
    assert.equal(reason(await bob.ops([patchOf(s, 'f_c11', { lock: { by: bobId, at: Date.now() } })])), undefined, 'as themselves: fine');
    assert.equal(s.app.ws.items.f_c11.lock.by, bobId);
    assert.match(reason(await ann.ops([patchOf(s, 'f_c11', { lock: { by: annId, at: Date.now() } })])), /checked this file out/, 'the owner can’t take it over');
    assert.equal(reason(await ann.ops([patchOf(s, 'f_c11', { lock: null })])), undefined, 'but may force a check-in');
    assert.equal(s.app.ws.items.f_c11.lock, null);
    // A new item can't arrive checked out by someone else.
    await bob.ops([{ c: 'items', id: 'f_c11b', op: 'put', v: { ...newItem({ id: 'f_c11b', name: 'd.txt' }), lock: { by: annId, at: 1 } } }]);
    assert.equal(s.app.ws.items.f_c11b.lock, null);
  });

  test('S12: a file without a name doesn’t stop offboarding or deleting a user', async () => {
    const cyId = await addUser(s.app, { name: 'Cy', email: 'cy@acme.ph' });
    const dee = await addUser(s.app, { name: 'Dee', email: 'dee@acme.ph' });
    const cy = client(s.base); await cy.login('cy@acme.ph');
    const de = client(s.base); await de.login('dee@acme.ph');
    await cy.ops([{ c: 'items', id: 'f_c12', op: 'put', v: { ...newItem({ id: 'f_c12' }), name: null } }]);
    await de.ops([{ c: 'items', id: 'f_c12b', op: 'put', v: { ...newItem({ id: 'f_c12b' }), name: '' } }]);
    assert.equal(s.app.ws.items.f_c12.name, null);
    // Dee's files go to Cy, who already has a file with no name at the top of My Folders.
    const r = await adm.ops([{ c: 'users', id: dee, op: 'transfer', to: cyId }]);
    assert.deepEqual(r.data.rejected, []);
    assert.equal(s.app.ws.items.f_c12b.ownerId, cyId);
    // And Cy, deleted, hands everything to the admin.
    const d = await adm.ops([{ c: 'users', id: cyId, op: 'del' }]);
    assert.deepEqual(d.data.rejected, []);
    assert.equal(s.app.ws.items.f_c12.ownerId, admId);
  });

  test('S13: a password set in Admin for oneself ends one’s other sessions (not this one) and old reset links', async () => {
    const other = client(s.base); await other.login('adm@acme.ph');
    const tok = 'reset-token-for-batch-c-0000000000';
    const addToken = () => s.app.db.raw.prepare('INSERT INTO password_tokens (token_hash, user_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(sha(tok), admId, 'reset', Date.now(), Date.now() + 3600000);
    addToken();
    assert.equal((await client(s.base).post('/api/auth/reset/check', { token: tok })).status, 200);
    // Their own password needs the current one (audit 5 S11).
    assert.equal((await adm.post(`/api/admin/users/${admId}/password`, { password: 'a-brand-new-password-9' })).status, 400);
    const r = await adm.post(`/api/admin/users/${admId}/password`, { password: 'a-brand-new-password-9', current: 'password123' });
    assert.equal(r.status, 200);
    assert.equal((await adm.get('/api/me')).status, 200, 'this session stays');
    assert.equal((await other.get('/api/me')).status, 401, 'the other one ends');
    assert.equal((await client(s.base).post('/api/auth/reset/check', { token: tok })).status, 400, 'the old link no longer works');
    assert.equal(s.app.db.userById(admId).must_change_password ? 1 : 0, 0, 'their own password is not a temporary one');
    // The same for a change in Settings → Security.
    s.app.db.raw.prepare('DELETE FROM password_tokens WHERE token_hash = ?').run(sha(tok));
    addToken();
    const c = await adm.post('/api/auth/password', { current: 'a-brand-new-password-9', next: 'another-fresh-password-7' });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    assert.equal((await client(s.base).post('/api/auth/reset/check', { token: tok })).status, 400);
  });

  test('S16: with external sharing off, allowed domains are matched however they are written', async () => {
    const outId = await addUser(s.app, { name: 'Pat', email: 'pat@Partner.com', role: 'Guest' });
    const otherId = await addUser(s.app, { name: 'Oz', email: 'oz@else.org', role: 'Guest' });
    s.app.ws.org = { ...s.app.ws.org, domain: 'acme.ph', policies: { ...s.app.ws.org.policies, externalSharing: false, allowedDomains: ' @PARTNER.com ; x.net', dlp: { enabled: false } } };
    await ann.ops([{ c: 'items', id: 'f_c16', op: 'put', v: newItem({ id: 'f_c16', name: 's.txt' }) }]);
    assert.equal(reason(await ann.ops([patchOf(s, 'f_c16', { sharedWith: [{ userId: outId, role: 'viewer' }] })])), undefined);
    assert.match(reason(await ann.ops([patchOf(s, 'f_c16', { sharedWith: [{ userId: outId, role: 'viewer' }, { userId: otherId, role: 'viewer' }] })])), /turned off/);
    s.app.ws.org = { ...s.app.ws.org, policies: { ...s.app.ws.org.policies, externalSharing: true, allowedDomains: '' } };
  });

  test('S17: malformed legal holds are refused when saved, and ones already saved never break deletes or Trash retention', async () => {
    const org = s.app.ws.org;
    const save = (holds) => adm.ops([{ c: 'org', id: 'org', op: 'patch', set: { legalHolds: holds }, base: { legalHolds: hashValue(s.app.ws.org.legalHolds) } }]);
    for (const bad of ['nope', [null], [{ id: 'h1', name: 'X', active: true, itemIds: 'f_x' }], [{ id: 'h1', name: '', active: true }], [{ id: 'h1', name: 'X', active: 'yes' }]]) {
      assert.match(reason(await save(bad)), /legal hold/i, JSON.stringify(bad));
    }
    assert.equal(legalHoldsProblem([{ id: 'h1', name: 'Case', note: '', itemIds: ['f_a'], spaces: [], active: true, createdBy: admId, createdAt: 1, releasedAt: null }]), null);
    assert.equal(reason(await save([{ id: 'h_ok', name: 'Case', note: '', itemIds: ['f_c17'], spaces: [], active: true, createdBy: admId, createdAt: Date.now(), releasedAt: null }])), undefined);
    // Bad data saved before these checks: read safely (a lone string read as a list of one).
    const st = (holds) => ({ org: { legalHolds: holds }, items: { f_c17: { id: 'f_c17', space: 'my', parentId: null } }, users: [], meId: admId });
    assert.deepEqual(activeHolds(st('junk')), []);
    assert.deepEqual(activeHolds(st([null, 5, { active: true, itemIds: 'f_c17', spaces: 7 }])).map((h) => [h.itemIds, h.spaces]), [[['f_c17'], []]]);
    assert.equal(blocksPermanentDelete(st([null, { active: true, itemIds: 'f_c17' }]), 'f_c17'), true);
    assert.equal(blocksPermanentDelete(st({ a: 1 }), 'f_c17'), false);
    await ann.ops([{ c: 'items', id: 'f_c17', op: 'put', v: { ...newItem({ id: 'f_c17', name: 'old.txt' }), trashed: true } }]);
    s.app.ws.items.f_c17 = { ...s.app.ws.items.f_c17, trashedAt: Date.now() - 100 * 86400000 };
    s.app.ws.org = { ...org, legalHolds: [null, { id: 'bad', active: true, itemIds: 'f_c17', spaces: { x: 1 } }], policies: { ...org.policies, trashRetentionDays: 30 } };
    assert.deepEqual(s.app.ws.purgeTrash(), [], 'still held, and no crash');
    s.app.ws.org = { ...org, legalHolds: 'junk', policies: { ...org.policies, trashRetentionDays: 30 } };
    assert.deepEqual(s.app.ws.purgeTrash(), ['f_c17'], 'unreadable holds hold nothing, and no crash');
    s.app.ws.org = { ...org, legalHolds: [] };
  });

  test('activity entries: one sent again (with or without what the server stamped) is accepted quietly, never rewritten', async () => {
    const e = { id: 'a_c_retry', action: 'File uploaded', target: 'x.txt', details: '', at: Date.now() };
    assert.deepEqual((await bob.ops([{ c: 'audit', id: e.id, op: 'put', v: e, pos: 'front' }])).data.rejected, []);
    const stored = s.app.ws.lists.get('audit').map.get(e.id).v;
    assert.equal(stored.actorId, bobId);
    // The same entry again (a request that timed out, or one kept in the browser): accepted, and carried back as recorded.
    const again = await bob.ops([{ c: 'audit', id: e.id, op: 'put', v: e, pos: 'front' }]);
    assert.deepEqual(again.data.rejected, []);
    assert.equal(again.data.changes.find((ch) => ch.c === 'audit' && ch.id === e.id)?.v?.actorId, bobId);
    // What a browser then sends as a "change" (its copy without the stamped fields): no error, nothing rewritten.
    const diff = await bob.ops([{ c: 'audit', id: e.id, op: 'patch', set: { action: 'Edited' }, unset: ['actorId', 'ip', 'client'], base: { action: hashValue('File uploaded'), actorId: hashValue(bobId), ip: hashValue(stored.ip), client: hashValue(true) } }]);
    assert.deepEqual(diff.data.rejected, []);
    assert.deepEqual(s.app.ws.lists.get('audit').map.get(e.id).v, stored, 'the log is unchanged');
    // Someone else re-using the id changes nothing either.
    await ann.ops([{ c: 'audit', id: e.id, op: 'put', v: { ...e, action: 'Forged' }, pos: 'front' }]);
    assert.deepEqual(s.app.ws.lists.get('audit').map.get(e.id).v, stored);
  });
});

describe('batch C (server): account lockout', () => {
  let s;
  before(async () => {
    s = await startServer(undefined, { quiet: true, loginAcctMax: 3, loginMax: 100, loginIpMax: 1000 });
    await addUser(s.app, { name: 'Eve', email: 'eve@acme.ph' });
  });
  after(() => s.close());

  test('S14: guesses spread over many addresses lock new browsers out for a while, never a browser the person signed in with', async () => {
    const mine = client(s.base);
    assert.equal((await mine.login('eve@acme.ph')).status, 200);
    assert.ok(mine.jar.has('wd_known'), 'a signed-in browser is marked as known');
    await mine.post('/api/auth/logout');
    const attacker = client(s.base);
    for (let i = 0; i < 3; i++) assert.equal((await attacker.login('eve@acme.ph', 'wrong-guess')).status, 401);
    assert.equal((await attacker.login('eve@acme.ph')).status, 429, 'the account is locked for new browsers (even with the right password)');
    assert.equal((await client(s.base).login('eve@acme.ph')).status, 429);
    assert.equal((await mine.login('eve@acme.ph')).status, 200, 'the person’s own browser still signs in');
    // A made-up mark doesn't help.
    const forger = client(s.base); forger.jar.set('wd_known', 'made-up');
    assert.equal((await forger.login('eve@acme.ph')).status, 429);
  });
});

describe('batch C (server): share-link .zip downloads', () => {
  let s; let A;
  before(async () => {
    s = await startServer(undefined, { quiet: true });
    await addUser(s.app, { name: 'Ada', email: 'ada@acme.ph', role: 'Admin' });
    A = client(s.base); await A.login('ada@acme.ph');
    const folder = newItem({ id: 'fo_c15', name: 'Pack', type: 'folder' });
    const files = ['f_c15a', 'f_c15b'].map((id) => newItem({ id, name: `${id}.txt`, parentId: 'fo_c15', size: 3 }));
    for (const f of files) assert.equal((await A.put(`/api/files/${f.id}`, Buffer.from('abc'))).status, 200);
    await A.ops([folder, ...files].map((v) => ({ c: 'items', id: v.id, op: 'put', v })));
    await A.ops([patchOf(s, 'fo_c15', { link: { enabled: true, access: 'anyone', role: 'viewer', expires: null, password: false, allowDownload: true, maxDownloads: 3, downloads: 0 } })]);
  });
  after(() => s.close());

  test('S15: two archives prepared at once can’t together go over the link’s download limit', async () => {
    const token = s.app.ws.items.fo_c15.link.token;
    const anon = client(s.base);
    const entries = [{ path: 'Pack/a.txt', id: 'f_c15a' }, { path: 'Pack/b.txt', id: 'f_c15b' }];
    const one = await anon.post('/api/zips', { link: token, name: 'Pack', entries });
    const two = await anon.post('/api/zips', { link: token, name: 'Pack', entries });
    assert.equal(one.status, 200); assert.equal(two.status, 200, 'each fits the limit on its own');
    assert.equal((await anon.get(`/api/zips/${one.data.id}`)).status, 200);
    const r = await anon.get(`/api/zips/${two.data.id}`);
    assert.equal(r.status, 403, 'only one download left: the second archive is refused when it starts');
    assert.equal(r.data.code, 'link_download_limit');
    await new Promise((res) => setTimeout(res, 30));
    const st = await A.state();
    assert.ok((st.items.fo_c15.link.downloads || 0) <= 3, `downloads ${st.items.fo_c15.link.downloads}`);
  });
});
