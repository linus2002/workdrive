// Server tests: sign-in, permissions, concurrent edits, file bytes, share links and persistence.
// Run with `npm run test:server` (node:test, no browser needed).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

const patch = (c, id, before, set) => ({ c, id, op: 'patch', set, unset: [], base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(before[k])])) });

describe('accounts and sign-in', () => {
  let s;
  before(async () => { s = await startServer(); });
  after(() => s.close());

  test('first-run setup creates an admin once', async () => {
    const c = client(s.base);
    assert.equal((await c.get('/api/health')).data.setup, true);
    const r = await c.post('/api/setup', { name: 'Ada Admin', email: 'ada@example.com', password: 'correct horse' });
    assert.equal(r.status, 200);
    assert.equal(r.data.user.role, 'Admin');
    assert.equal((await c.get('/api/me')).status, 200);
    const again = await client(s.base).post('/api/setup', { name: 'Eve', email: 'eve@example.com', password: 'whatever123' });
    assert.equal(again.status, 409);
    assert.equal((await c.get('/api/state')).data.state.org.domain, 'example.com', 'the org domain comes from the first admin');
  });

  test('wrong password is refused, right one sets an HttpOnly SameSite=Lax cookie', async () => {
    const c = client(s.base);
    assert.equal((await c.login('ada@example.com', 'nope nope')).status, 401);
    assert.equal((await c.get('/api/me')).status, 401);
    const r = await c.login('ada@example.com', 'correct horse');
    assert.equal(r.status, 200);
    const cookie = r.headers.getSetCookie()[0];
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.doesNotMatch(cookie, /correct horse/);
    assert.equal((await c.get('/api/me')).data.user.email, 'ada@example.com');
    await c.post('/api/auth/logout');
    assert.equal((await c.get('/api/me')).status, 401);
  });

  test('repeated failures are rate limited', async () => {
    const c = client(s.base);
    let last;
    for (let i = 0; i < 10; i++) last = await c.login('ada@example.com', `wrong-${i}-pass`);
    assert.equal(last.status, 429);
  });

  test('requests without the app header are refused (CSRF guard)', async () => {
    const r = await fetch(`${s.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 403);
  });

  test('only admins create accounts; admin password reset signs the user out', async () => {
    const admin = client(s.base);
    // the rate limit above is per email and per address; use a fresh server account for this test
    await addUser(s.app, { name: 'Root', email: 'root@example.com', role: 'Admin' });
    assert.equal((await admin.login('root@example.com')).status, 200);
    const r = await admin.post('/api/admin/users', { name: 'Bob', email: 'bob@example.com', password: 'bobs-password', role: 'Member' });
    assert.equal(r.status, 200);
    const bob = client(s.base);
    assert.equal((await bob.login('bob@example.com', 'bobs-password')).status, 200);
    assert.equal((await bob.post('/api/admin/users', { name: 'X', email: 'x@example.com', password: 'xxxxxxxxx' })).status, 403);
    assert.equal((await admin.post(`/api/admin/users/${r.data.user.id}/password`, { password: 'new-password-1' })).status, 200);
    assert.equal((await bob.get('/api/me')).status, 401);
    assert.equal((await bob.login('bob@example.com', 'new-password-1')).status, 200);
  });

  test('bulk import creates accounts with employee IDs; bad or duplicate rows fail on their own', async () => {
    const admin = client(s.base);
    await addUser(s.app, { name: 'Imp Admin', email: 'imp@example.com', role: 'Admin' });
    assert.equal((await admin.login('imp@example.com')).status, 200);
    const r = await admin.post('/api/admin/users/import', { users: [
      { name: 'Cy Go', email: 'cy@example.com', password: 'cy-password', employeeId: 'E-100', dept: 'Ops' },
      { name: 'Dup Id', email: 'dup@example.com', password: 'dup-password', employeeId: 'e-100' },
      { name: 'Short', email: 'short@example.com', password: 'short' },
      { name: 'Bob Again', email: 'bob@example.com', password: 'bob-password' },
    ] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.results.map((x) => x.ok), [true, false, false, false]);
    assert.match(r.data.results[1].error, /employee ID/);
    const state = (await admin.get('/api/state')).data.state;
    const cy = state.users.find((u) => u.email === 'cy@example.com');
    assert.equal(cy.employeeId, 'E-100');
    assert.equal(cy.dept, 'Ops');
    assert.equal((await client(s.base).login('cy@example.com', 'cy-password')).status, 200);
    // Employee IDs stay unique when edited, too.
    const root = state.users.find((u) => u.email === 'root@example.com');
    const ops = await admin.post('/api/ops', { ops: [patch('users', root.id, root, { employeeId: 'E-100' })] });
    assert.ok(ops.status !== 200 || ops.data.rejected?.length, 'a duplicate employee ID is refused');
    assert.equal((await admin.get('/api/state')).data.state.users.find((u) => u.id === root.id).employeeId, undefined);
    const cyClient = client(s.base);
    await cyClient.login('cy@example.com', 'cy-password');
    assert.equal((await cyClient.post('/api/admin/users/import', { users: [{ name: 'X', email: 'x2@example.com', password: 'xxxxxxxxx' }] })).status, 403);
  });
});

describe('shared workspace', () => {
  let s; let A; let B; let C; let aId; let bId;
  before(async () => {
    s = await startServer();
    aId = await addUser(s.app, { name: 'Alice', email: 'alice@example.com' });
    bId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    await addUser(s.app, { name: 'Carol', email: 'carol@example.com' });
    A = client(s.base); B = client(s.base); C = client(s.base);
    await A.login('alice@example.com'); await B.login('bob@example.com'); await C.login('carol@example.com');
  });
  after(() => s.close());

  test('a private file is invisible to others, its bytes too (403/404), and they cannot change it', async () => {
    const it = newItem({ name: 'secret.txt', mime: 'text/plain' });
    const r = await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    assert.deepEqual(r.data.rejected, []);
    assert.equal(r.data.changes[0].v.ownerId, aId, 'the server decides the owner');
    assert.equal((await A.put(`/api/files/${it.id}`, new TextEncoder().encode('top secret'), 'text/plain')).status, 200);
    assert.equal((await A.get(`/api/files/${it.id}`)).data.toString(), 'top secret');
    assert.ok(!(await B.state()).items[it.id]);
    assert.ok([403, 404].includes((await B.get(`/api/files/${it.id}`)).status));
    assert.equal((await B.put(`/api/files/${it.id}`, new TextEncoder().encode('overwritten'))).status, 403);
    const view = (await A.state()).items[it.id];
    const r2 = await B.ops([patch('items', it.id, view, { name: 'hacked.txt' })]);
    assert.equal(r2.data.rejected.length, 1);
    assert.equal((await A.state()).items[it.id].name, 'secret.txt');
  });

  test('sharing: B sees it in Shared with me, gets a notification and can read the bytes; viewers cannot edit', async () => {
    const it = newItem({ name: 'plan.txt', mime: 'text/plain' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    await A.put(`/api/files/${it.id}`, new TextEncoder().encode('the plan'), 'text/plain');
    const view = (await A.state()).items[it.id];
    const r = await A.ops([patch('items', it.id, view, { sharedWith: [{ userId: bId, role: 'viewer', sharedAt: Date.now(), sharedBy: aId }] })]);
    assert.deepEqual(r.data.rejected, []);
    const bs = await B.state();
    assert.equal(bs.items[it.id].name, 'plan.txt');
    assert.equal(bs.items[it.id].space, 'user', 'shown outside B’s own folders');
    assert.ok(bs.notifications.some((n) => n.type === 'share' && n.text.includes('plan.txt') && n.userId === bId));
    assert.ok(!(await A.state()).notifications.some((n) => n.text.includes('plan.txt')), 'notifications are personal');
    assert.equal((await B.get(`/api/files/${it.id}`)).data.toString(), 'the plan');
    const rb = await B.ops([patch('items', it.id, bs.items[it.id], { name: 'renamed.txt' })]);
    assert.equal(rb.data.rejected.length, 1, 'a viewer cannot rename');
    // favourites are personal
    await B.ops([patch('items', it.id, bs.items[it.id], { favorite: true })]);
    assert.equal((await B.state()).items[it.id].favorite, true);
    assert.equal((await A.state()).items[it.id].favorite, false);
    assert.ok(!(await C.state()).items[it.id]);
  });

  test('concurrent edits to different items and different fields are both kept; a stale same-field edit is refused', async () => {
    const f1 = newItem({ name: 'one.txt', content: 'v1' });
    const folder = newItem({ name: 'Team stuff', type: 'folder' });
    await A.ops([{ c: 'items', id: folder.id, op: 'put', v: folder }, { c: 'items', id: f1.id, op: 'put', v: { ...f1, parentId: folder.id } }]);
    const fv = (await A.state()).items[folder.id];
    await A.ops([patch('items', folder.id, fv, { sharedWith: [{ userId: bId, role: 'editor' }] })]);
    const f2 = newItem({ name: 'two.txt', content: 'v1', parentId: folder.id, space: 'user' });
    assert.deepEqual((await B.ops([{ c: 'items', id: f2.id, op: 'put', v: f2 }])).data.rejected, [], 'an editor can add files to a shared folder');
    const aView = await A.state(); const bView = await B.state();
    // Same moment: A edits one.txt, B edits two.txt; then A renames two.txt while B changes its content.
    const [ra, rb] = await Promise.all([
      A.ops([patch('items', f1.id, aView.items[f1.id], { content: 'alice was here' })]),
      B.ops([patch('items', f2.id, bView.items[f2.id], { content: 'bob was here' })]),
    ]);
    assert.deepEqual(ra.data.rejected, []); assert.deepEqual(rb.data.rejected, []);
    const [rc, rd] = await Promise.all([
      A.ops([patch('items', f2.id, aView.items[f2.id], { name: 'two (renamed).txt' })]),
      B.ops([patch('items', f2.id, bView.items[f2.id], { description: 'notes' })]),
    ]);
    assert.deepEqual(rc.data.rejected, []); assert.deepEqual(rd.data.rejected, []);
    const now = (await A.state()).items;
    assert.equal(now[f1.id].content, 'alice was here');
    assert.equal(now[f2.id].content, 'bob was here');
    assert.equal(now[f2.id].name, 'two (renamed).txt');
    assert.equal(now[f2.id].description, 'notes');
    assert.equal(now[f2.id].ownerId, bId);
    // A's view of B's file inside A's folder: still in A's folders.
    assert.equal(now[f2.id].space, 'my');
    // B edits content from an old copy (A changed it since): refused, nothing overwritten.
    const stale = await B.ops([patch('items', f1.id, bView.items[f1.id], { content: 'stale overwrite' })]);
    assert.equal(stale.data.rejected.length, 1);
    assert.equal((await A.state()).items[f1.id].content, 'alice was here');
    assert.equal(stale.data.changes[0].v.content, 'alice was here', 'the current value comes back so the browser can catch up');
  });

  test('live updates reach other signed-in users over server-sent events', async () => {
    const ctl = new AbortController();
    const res = await fetch(`${s.base}/api/events`, { headers: { cookie: [...B.jar].map(([k, v]) => `${k}=${v}`).join('; ') }, signal: ctl.signal });
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const next = async (event) => {
      for (;;) {
        const i = buf.indexOf('\n\n');
        if (i >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          if (block.startsWith(`event: ${event}`)) return JSON.parse(block.split('\ndata: ')[1]);
          continue;
        }
        const { value } = await reader.read();
        buf += dec.decode(value, { stream: true });
      }
    };
    const snap = await next('snapshot');
    assert.ok(snap.state.items);
    const it = newItem({ name: 'live.txt' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: { ...it, sharedWith: [{ userId: bId, role: 'viewer' }] } }]);
    const d = await next('delta');
    assert.ok(d.changes.some((ch) => ch.c === 'items' && ch.v?.name === 'live.txt'));
    ctl.abort();
  });

  test('share links: random token, anonymous access, password, expiry and download limit', async () => {
    const it = newItem({ name: 'brochure.txt', mime: 'text/plain' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    await A.put(`/api/files/${it.id}`, new TextEncoder().encode('brochure bytes'), 'text/plain');
    let view = (await A.state()).items[it.id];
    await A.ops([patch('items', it.id, view, { link: { enabled: true, access: 'anyone', role: 'viewer', expires: null, password: false, allowDownload: true, maxDownloads: 1, downloads: 0 } })]);
    view = (await A.state()).items[it.id];
    const token = view.link.token;
    assert.match(token, /^[A-Za-z0-9_-]{20,}$/);
    assert.notEqual(token, it.id);
    const anon = client(s.base);
    assert.equal((await anon.get(`/api/links/${it.id}`)).status, 404, 'the item id is not a link');
    const l = await anon.get(`/api/links/${token}`);
    assert.equal(l.data.allowed, true);
    assert.equal(l.data.state.items[it.id].name, 'brochure.txt');
    assert.deepEqual(l.data.state.items[it.id].sharedWith, []);
    assert.equal((await anon.get(`/api/links/${token}/files/${it.id}`)).data.toString(), 'brochure bytes');
    assert.equal((await anon.get(`/api/files/${it.id}`)).status, 401, 'no access outside the link');
    assert.equal((await anon.post(`/api/links/${token}/log`, { event: 'downloaded', fileId: it.id })).status, 200);
    // Reading the bytes used up the link's one download: another visitor is refused (this one already has them).
    const late = client(s.base);
    await late.get(`/api/links/${token}`);
    assert.equal((await late.post(`/api/links/${token}/log`, { event: 'downloaded', fileId: it.id })).status, 403, 'download limit');
    s.app.flushLinkLog();
    assert.ok((await A.state()).items[it.id].linkLog.some((e) => e.event === 'downloaded'));

    // Password: digest made like the browser does (PBKDF2), checked by the server.
    const { hashSecret } = await import('../../src/data/storage/secrets.js');
    view = (await A.state()).items[it.id];
    assert.ok(!view.link.secretHash);
    await A.ops([patch('items', it.id, view, { link: { ...view.link, password: true, secretHash: await hashSecret('open sesame'), maxDownloads: null } })]);
    view = (await A.state()).items[it.id];
    assert.deepEqual(view.link.secretHash, { alg: 'hidden' }, 'the digest never leaves the server');
    const anon2 = client(s.base);
    const locked = await anon2.get(`/api/links/${token}`);
    assert.equal(locked.data.allowed, false);
    assert.equal(locked.data.state.items[it.id].content, undefined);
    assert.equal((await anon2.get(`/api/links/${token}/files/${it.id}`)).status, 404);
    assert.equal((await anon2.post(`/api/links/${token}/unlock`, { password: 'wrong' })).status, 401);
    assert.equal((await anon2.post(`/api/links/${token}/unlock`, { password: 'open sesame' })).status, 200);
    assert.equal((await anon2.get(`/api/links/${token}`)).data.allowed, true);
    // Changing other link options keeps the password (the browser only has the placeholder).
    await A.ops([patch('items', it.id, view, { link: { ...view.link, watermark: true } })]);
    assert.equal((await anon2.get(`/api/links/${token}`)).data.allowed, true);

    // Expired and disabled links stop working.
    view = (await A.state()).items[it.id];
    await A.ops([patch('items', it.id, view, { link: { ...view.link, expires: Date.now() - 1000 } })]);
    // Nothing about the file, its owner or the link's settings: just "not available".
    const expired = await anon2.get(`/api/links/${token}`);
    assert.equal(expired.status, 404);
    assert.deepEqual(Object.keys(expired.data).sort(), ['error', 'ok', 'reason']);
    view = (await A.state()).items[it.id];
    await A.ops([patch('items', it.id, view, { link: { ...view.link, expires: null, enabled: false } })]);
    assert.equal((await anon2.get(`/api/links/${token}`)).status, 404);
    assert.equal((await anon2.get(`/api/links/${token}/files/${it.id}`)).status, 404);
  });

  test('organization-only links need a signed-in member', async () => {
    const it = newItem({ name: 'org-only.txt' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: { ...it, link: { enabled: true, access: 'org', role: 'viewer' } } }]);
    const token = (await A.state()).items[it.id].link.token;
    assert.equal((await client(s.base).get(`/api/links/${token}`)).data.allowed, false);
    assert.equal((await C.get(`/api/links/${token}`)).data.allowed, true);
  });
});

describe('persistence', () => {
  test('data and file bytes survive a restart', async () => {
    let s = await startServer();
    const dir = s.dataDir;
    await addUser(s.app, { name: 'Alice', email: 'alice@example.com' });
    let A = client(s.base);
    await A.login('alice@example.com');
    const it = newItem({ name: 'keep me.txt', mime: 'text/plain' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    await A.put(`/api/files/${it.id}`, new TextEncoder().encode('still here'), 'text/plain');
    await s.close();
    s = await startServer(dir);
    A = client(s.base);
    assert.equal((await A.login('alice@example.com')).status, 200);
    assert.equal((await A.state()).items[it.id].name, 'keep me.txt');
    assert.equal((await A.get(`/api/files/${it.id}`)).data.toString(), 'still here');
    await s.close();
  });
});

describe('presentation media', () => {
  let s; let A; let B; let C; let bId;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Alice', email: 'alice@example.com' });
    bId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    await addUser(s.app, { name: 'Carol', email: 'carol@example.com' });
    A = client(s.base); B = client(s.base); C = client(s.base);
    await A.login('alice@example.com'); await B.login('bob@example.com'); await C.login('carol@example.com');
  });
  after(() => s.close());

  test('media is readable by people who can open a deck that uses it, and can never be replaced', async () => {
    const bytes = new TextEncoder().encode('video bytes');
    const id = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32); // as the browser names it
    assert.equal((await A.put(`/api/media/${id}`, bytes, 'video/mp4')).status, 200);
    assert.equal((await A.get(`/api/media/${id}`)).data.toString(), 'video bytes', 'the uploader can read it back');
    assert.equal((await B.get(`/api/media/${id}`)).status, 404, 'nobody else can before a deck they see uses it');
    const deck = newItem({ name: 'Pitch.pptx', sharedWith: [{ userId: bId, role: 'viewer' }] });
    deck.deck = { slides: [{ shapes: [{ type: 'video', src: `wdmedia:${id}` }] }] };
    await A.ops([{ c: 'items', id: deck.id, op: 'put', v: deck }]);
    assert.equal((await B.get(`/api/media/${id}`)).data.toString(), 'video bytes', 'a viewer of the deck can read it');
    assert.equal((await C.get(`/api/media/${id}`)).status, 404, 'someone without access to the deck cannot');
    // Different bytes under someone's id are refused; sending the same bytes again doesn't open it to the sender
    // unless they really have them.
    assert.equal((await C.put(`/api/media/${id}`, new TextEncoder().encode('replaced'), 'video/mp4')).status, 400);
    assert.equal((await C.get(`/api/media/${id}`)).status, 404, 'claiming an id without its bytes grants nothing');
    assert.equal((await B.get(`/api/media/${id}`)).data.toString(), 'video bytes', 'a second upload does not replace it');
    assert.equal((await C.put(`/api/media/${id}`, bytes, 'video/mp4')).data.existed, true);
    assert.equal((await C.get(`/api/media/${id}`)).status, 200, 'someone who has the very bytes may read them back');
    // A new id whose bytes don't match is never stored.
    assert.equal((await A.put(`/api/media/${'0'.repeat(32)}`, bytes, 'video/mp4')).status, 400);
    assert.equal(s.app.db.blob(`media_${'0'.repeat(32)}`), null);
    // The fallback id (FNV-1a, pages without WebCrypto) is checked the same way.
    let a1 = 0x811c9dc5; let b1 = 0x01000193;
    for (const u of bytes) { a1 ^= u; a1 = Math.imul(a1, 16777619) >>> 0; b1 = Math.imul(b1 ^ u, 2246822519) >>> 0; }
    const fid = `f${a1.toString(16)}${b1.toString(16)}${bytes.length.toString(16)}`;
    assert.equal((await A.put(`/api/media/${fid}`, bytes, 'video/mp4')).status, 200);
  });

  test('media nothing uses is removed a day after it was uploaded', async () => {
    const put = async (text) => {
      const bytes = new TextEncoder().encode(text);
      const id = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32);
      assert.equal((await A.put(`/api/media/${id}`, bytes, 'image/png')).status, 200);
      return id;
    };
    const unused = await put('orphan media'); const used = await put('used media');
    const deck = newItem({ name: 'Uses.pptx' });
    deck.deck = { slides: [{ shapes: [{ type: 'image', src: `wdmedia:${used}` }] }] };
    await A.ops([{ c: 'items', id: deck.id, op: 'put', v: deck }]);
    const age = (id) => { const r = s.app.db.blob(`media_${id}`); s.app.db.putBlob({ key: r.key, itemId: '~media', size: r.size, mime: r.mime, etag: r.etag, uploader: r.uploader, createdAt: Date.now() - 2 * 86400000 }); };
    age(unused); age(used);
    await s.app.cleanOrphanBlobs();
    assert.ok(s.app.db.blob(`media_${unused}`), 'kept while its uploader may still be about to save the deck (this run)');
    assert.ok(s.app.db.blob(`media_${used}`));
    // After a restart nobody is about to save it any more.
    const dir = s.dataDir;
    await s.close();
    s = await startServer(dir);
    await s.app.cleanOrphanBlobs();
    assert.equal(s.app.db.blob(`media_${unused}`), null);
    assert.ok(s.app.db.blob(`media_${used}`));
  });
});
