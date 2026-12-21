// Fixes from the server audit: uploads without a declared size, slow/large anonymous JSON, Windows file locks,
// previous bytes kept on overwrite, light share-link listings, cookies over plain HTTP, data protection on link
// downloads, request-log redaction and incomplete backups.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { startServer, addUser, client, newItem } from './helpers.js';
import { createFileStore } from '../lib/files.js';
import { hashValue } from '../../src/data/sync/core.js';

const patch = (id, before, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(before?.[k])])) });
const bytes = (t) => new TextEncoder().encode(t);
const cookieOf = (c) => [...c.jar].map(([k, v]) => `${k}=${v}`).join('; ');
/** Make fs calls fail with `code` (all of them, or only the first `times`) while fn runs. */
async function failing(name, code, fn, times = Infinity) {
  const real = fs[name];
  let n = 0;
  fs[name] = (...a) => { if (n++ < times) { const e = new Error(`${code}: busy`); e.code = code; throw e; } return real(...a); };
  try { return await fn(); } finally { fs[name] = real; }
}

describe('uploads must declare their size (S2)', () => {
  let s; let m;
  before(async () => {
    s = await startServer(undefined, { userQuotaMb: 1 });
    await addUser(s.app, { name: 'M', email: 'm@x.com' });
    m = client(s.base); await m.login('m@x.com');
    await m.ops([{ c: 'items', id: 'f_big', op: 'put', v: newItem({ id: 'f_big', name: 'big.bin' }) }]);
  });
  after(() => s.close());

  test('a chunked upload over the storage limit is refused and nothing is stored', async () => {
    const big = new Uint8Array(3 * 1024 * 1024);
    const stream = () => new ReadableStream({ start(c) { c.enqueue(big); c.close(); } });
    const h = { cookie: cookieOf(m), 'x-workdrive': '1' };
    let r = await fetch(`${s.base}/api/files/f_big`, { method: 'PUT', headers: h, body: stream(), duplex: 'half' });
    assert.equal(r.status, 411);
    assert.equal((await r.json()).code, 'length_required');
    assert.equal(s.app.db.blob('f_big'), null);
    assert.equal(s.app.db.bytesOfUploader(s.app.db.userByEmail('m@x.com').id), 0);
    // Presentation media too.
    const id = crypto.createHash('sha256').update(big).digest('hex').slice(0, 32);
    r = await fetch(`${s.base}/api/media/${id}`, { method: 'PUT', headers: h, body: stream(), duplex: 'half' });
    assert.equal(r.status, 411);
    assert.equal(s.app.db.blob(`media_${id}`), null);
    // With the size declared, the limit applies as before; a small file still goes through.
    assert.equal((await m.put('/api/files/f_big', big)).status, 413);
    assert.equal((await m.put('/api/files/f_big', bytes('small'))).status, 200);
  });
});

describe('JSON bodies: the zip list of someone not signed in is small, and slow bodies time out (S6)', () => {
  let s;
  before(async () => { s = await startServer(undefined, { jsonReadMs: 300 }); });
  after(() => s.close());

  test('an anonymous .zip list over 4 MB is refused before it is read', async () => {
    const body = JSON.stringify({ link: 'x', entries: [], pad: 'x'.repeat(5 * 1024 * 1024) });
    const r = await fetch(`${s.base}/api/zips`, { method: 'POST', headers: { 'x-workdrive': '1', 'content-type': 'application/json' }, body });
    assert.equal(r.status, 413);
  });

  test('a JSON body that doesn’t arrive in time is answered 408', async () => {
    const answer = await new Promise((resolve, reject) => {
      const sock = net.connect(Number(new URL(s.base).port), '127.0.0.1', () => {
        sock.write('POST /api/auth/login HTTP/1.1\r\nHost: x\r\nx-workdrive: 1\r\ncontent-type: application/json\r\ncontent-length: 100\r\n\r\n{"email":');
      });
      let got = '';
      sock.on('data', (d) => { got += d; if (got.includes('\r\n\r\n')) { sock.destroy(); resolve(got); } });
      sock.on('error', reject);
      setTimeout(() => { sock.destroy(); resolve(got); }, 5000);
    });
    assert.match(answer, /^HTTP\/1\.1 408/);
  });
});

describe('Windows file locks (S7)', () => {
  test('a replace refused for a moment is tried again; a move that keeps failing falls back to a copy', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-files-'));
    const files = createFileStore(dir);
    const put = (key, text) => files.write(key, Readable.from([Buffer.from(text)]), 1e6);
    await put('k1', 'one');
    // Replacing: EPERM twice, then it works.
    await failing('renameSync', 'EPERM', () => put('k1', 'two'), 2);
    assert.equal(fs.readFileSync(files.pathOf('k1'), 'utf8'), 'two');
    // Replacing while it keeps failing: an error, the old bytes untouched.
    await assert.rejects(failing('renameSync', 'EBUSY', () => put('k1', 'three')), { code: 'EBUSY' });
    assert.equal(fs.readFileSync(files.pathOf('k1'), 'utf8'), 'two');
    // Moving: rename refused every time -> copied, original removed.
    const real = fs.renameSync;
    fs.renameSync = (a, b) => { if (a === files.pathOf('k1')) { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; } return real(a, b); };
    try { files.moveSync('k1', 'k1@v1'); } finally { fs.renameSync = real; }
    assert.equal(fs.readFileSync(files.pathOf('k1@v1'), 'utf8'), 'two');
    assert.equal(fs.existsSync(files.pathOf('k1')), false);
    // Nothing can be removed either: the copy is made and the error says so.
    await put('k2', 'keep me');
    fs.renameSync = (a, b) => { if (a === files.pathOf('k2')) { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; } return real(a, b); };
    try {
      await failing('rmSync', 'EPERM', () => assert.throws(() => files.moveSync('k2', 'k2@v1'), (e) => e.copied === true));
    } finally { fs.renameSync = real; }
    assert.equal(fs.readFileSync(files.pathOf('k2@v1'), 'utf8'), 'keep me');
    assert.equal(fs.readFileSync(files.pathOf('k2'), 'utf8'), 'keep me');
  });

  test('old version bytes that can’t be moved aren’t lost: new bytes wait (503) until they are', async () => {
    const s = await startServer();
    try {
      await addUser(s.app, { name: 'A', email: 'a@x.com' });
      const A = client(s.base); await A.login('a@x.com');
      const it = newItem({ id: 'f_lock', name: 'memo.docx' });
      await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
      assert.equal((await A.put(`/api/files/${it.id}`, bytes('original'))).status, 200);
      const cur = (await A.state()).items[it.id];
      // Another program holds the file: it can't be renamed, copied away or removed.
      const real = { rename: fs.renameSync, rm: fs.rmSync, copy: fs.copyFileSync };
      const busy = () => { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; };
      fs.renameSync = busy; fs.copyFileSync = busy;
      let r;
      try {
        r = await A.ops([patch(it.id, cur, { html: '<p>edited</p>', version: 2, versions: [{ id: 'v1', no: 1, hasBlob: true }] })]);
        assert.deepEqual(r.data.rejected, []);
        assert.deepEqual(r.data.bytesPending, [it.id], 'the app is told');
        assert.equal((await A.get(`/api/files/${it.id}`)).data.toString(), 'original', 'nothing was dropped');
        // New bytes for the file now would overwrite the old version's: refused for now.
        const put = await A.put(`/api/files/${it.id}`, bytes('new upload'));
        assert.equal(put.status, 503);
        assert.equal(put.data.code, 'bytes_busy');
      } finally { Object.assign(fs, { renameSync: real.rename, rmSync: real.rm, copyFileSync: real.copy }); }
      // Free again: the next write settles it first, then goes through.
      assert.equal((await A.put(`/api/files/${it.id}`, bytes('new upload'))).status, 200);
      assert.equal((await A.get(`/api/files/${it.id}@v1`)).data.toString(), 'original');
      assert.equal((await A.get(`/api/files/${it.id}`)).data.toString(), 'new upload');
    } finally { await s.close(); }
  });
});

describe('previous bytes are kept when a file is overwritten (S8)', () => {
  let s; let A;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'A', email: 'a@x.com' });
    A = client(s.base); await A.login('a@x.com');
  });
  after(() => s.close());
  const priors = (id) => s.app.db.blobsOfItem(`~prior:${id}`);
  const read = (key) => { const h = crypto.createHash('sha256').update(key).digest('hex'); return fs.readFileSync(path.join(s.dataDir, 'files', h.slice(0, 2), h), 'utf8'); };

  test('an overwrite the app didn’t save as a version keeps the old bytes aside, invisibly', async () => {
    const it = newItem({ id: 'f_ow', name: 'a.txt' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    assert.equal((await A.put(`/api/files/${it.id}`, bytes('first'))).status, 200);
    assert.equal(priors(it.id).length, 0, 'nothing to keep the first time');
    assert.equal((await A.put(`/api/files/${it.id}`, bytes('second'))).status, 200);
    const p = priors(it.id);
    assert.equal(p.length, 1);
    assert.equal(read(p[0].key), 'first');
    assert.equal(p[0].uploader, s.app.db.blob(it.id).uploader, 'counts against the storage of whoever uploaded those bytes (audit 2 S5)');
    assert.deepEqual(Object.keys((await A.state()).items[it.id]._bytes), [it.id], 'not one of the file’s bytes');
    assert.ok(!(await A.get('/api/files')).data.files.some((f) => f.key.includes('prior')));
    // The same bytes again: nothing kept.
    assert.equal((await A.put(`/api/files/${it.id}`, bytes('second'))).status, 200);
    assert.equal(priors(it.id).length, 1);
    // Saved as a version first (as the app does): nothing kept either.
    assert.equal((await A.req('POST', `/api/files/${it.id}@v1/copy`, { from: it.id })).status, 200);
    assert.equal((await A.put(`/api/files/${it.id}`, bytes('third'))).status, 200);
    assert.equal(priors(it.id).length, 1);
    // A copy onto the file (restoring a version) keeps what it replaces.
    assert.equal((await A.req('POST', `/api/files/${it.id}/copy`, { from: `${it.id}@v1` })).status, 200);
    assert.equal(priors(it.id).length, 2);
    // At most 3 per file.
    for (const t of ['x1', 'x2', 'x3']) assert.equal((await A.put(`/api/files/${it.id}`, bytes(t))).status, 200); // eslint-disable-line no-await-in-loop
    assert.equal(priors(it.id).length, 3);
  });

  test('kept bytes go after the retention, and with the file when it is deleted for good', async () => {
    const it = newItem({ id: 'f_ow2', name: 'b.txt' });
    await A.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    await A.put(`/api/files/${it.id}`, bytes('one'));
    await A.put(`/api/files/${it.id}`, bytes('two'));
    assert.equal(priors(it.id).length, 1);
    await s.app.cleanPriors();
    assert.equal(priors(it.id).length, 1, 'kept within the retention');
    s.app.db.raw.prepare('UPDATE blobs SET created_at = ? WHERE item_id = ?').run(Date.now() - 8 * 86400000, `~prior:${it.id}`);
    await s.app.cleanOrphanBlobs();
    assert.equal(priors(it.id).length, 1, 'not an orphan');
    await s.app.cleanPriors();
    assert.equal(priors(it.id).length, 0);
    await A.put(`/api/files/${it.id}`, bytes('three'));
    assert.equal(priors(it.id).length, 1);
    const cur = (await A.state()).items[it.id];
    await A.ops([patch(it.id, cur, { trashed: true, trashedAt: Date.now() })]);
    await A.ops([{ c: 'items', id: it.id, op: 'del' }]);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(priors(it.id).length, 0);
  });
});

describe('share links: light listings, contents on demand, rate limit, data protection, cookies (S9, D5, S10)', () => {
  let s; let A;
  const tok = 'tok_audit_folder_00000000000';
  before(async () => {
    s = await startServer(undefined, { linkReadMax: 8 });
    await addUser(s.app, { name: 'A', email: 'a@acme.ph' });
    A = client(s.base); await A.login('a@acme.ph');
    const folder = newItem({ id: 'd_pub', type: 'folder', name: 'Public', link: { enabled: true, access: 'anyone', role: 'viewer', token: tok } });
    const doc = { ...newItem({ id: 'f_doc', name: 'Notes.txt', parentId: 'd_pub' }), content: 'Lunch: adobo' };
    await A.ops([{ c: 'items', id: folder.id, op: 'put', v: folder }, { c: 'items', id: doc.id, op: 'put', v: doc }]);
    await A.put('/api/files/f_doc', bytes('Lunch: adobo'));
  });
  after(() => s.close());

  test('a folder’s listing comes without contents; a file’s contents load on demand', async () => {
    const r = await fetch(`${s.base}/api/links/${tok}`);
    assert.equal(r.status, 200);
    // Over plain HTTP the visitor cookie isn't marked Secure (it would never come back).
    assert.doesNotMatch(r.headers.get('set-cookie') || '', /Secure/i);
    const d = await r.json();
    assert.equal(d.state.items.f_doc.content, undefined);
    assert.ok(d.state.items.f_doc._lazy?.sig);
    const c = await (await fetch(`${s.base}/api/links/${tok}/content/f_doc`)).json();
    assert.equal(c.content, 'Lunch: adobo');
    assert.equal(c.sig, d.state.items.f_doc._lazy.sig);
    assert.equal((await fetch(`${s.base}/api/links/${tok}/content/f_nope`)).status, 404);
  });

  test('data protection "block": nothing of a sensitive public folder reaches a visitor', async () => {
    const card = { ...newItem({ id: 'f_card', name: 'Cards.txt', parentId: 'd_pub' }), content: 'Customer card 4111 1111 1111 1111' };
    await A.ops([{ c: 'items', id: card.id, op: 'put', v: card }]);
    s.app.ws.org = { ...s.app.ws.org, domain: 'acme.ph', policies: { ...s.app.ws.org.policies, dlp: { enabled: true, action: 'block', minSeverity: 'medium', publicLinks: true, external: true, detectors: {} } } };
    try {
      const head = { cookie: 'wdv=abcdefghijklmnopqrstuv' };
      const d = await (await fetch(`${s.base}/api/links/${tok}`, { headers: head })).json();
      assert.equal(d.dlpBlocked, true);
      const f = await fetch(`${s.base}/api/links/${tok}/files/f_doc`, { headers: head });
      assert.equal(f.status, 403);
      assert.equal((await f.json()).code, 'dlp_blocked');
      assert.equal((await fetch(`${s.base}/api/links/${tok}/content/f_card`, { headers: head })).status, 403);
      const z = await fetch(`${s.base}/api/zips`, { method: 'POST', headers: { ...head, 'x-workdrive': '1', 'content-type': 'application/json' }, body: JSON.stringify({ link: tok, entries: [{ id: 'f_doc', path: 'Notes.txt' }] }) });
      assert.equal(z.status, 403);
      // The owner (who has access anyway) still gets the bytes through the link.
      assert.equal((await A.get(`/api/links/${tok}/files/f_doc`)).status, 200);
    } finally {
      s.app.ws.org = { ...s.app.ws.org, policies: { ...s.app.ws.org.policies, dlp: { ...s.app.ws.org.policies.dlp, enabled: false } } };
    }
  });

  test('reading a link without signing in is rate limited per address', async () => {
    let last;
    for (let i = 0; i < 10; i++) last = await fetch(`${s.base}/api/links/${tok}/content/f_doc`); // eslint-disable-line no-await-in-loop
    assert.equal(last.status, 429);
    // Signed in: not limited.
    assert.equal((await A.get(`/api/links/${tok}/content/f_doc`)).status, 200);
  });

  test('a file request’s password cookie isn’t marked Secure over plain HTTP', async () => {
    const salt = crypto.randomBytes(16);
    const hash = crypto.pbkdf2Sync('pw', salt, 150000, 32, 'sha256');
    await A.ops([{ c: 'fileRequests', id: 'fr_pw_0123456789abcdefghij', op: 'put', v: { id: 'fr_pw_0123456789abcdefghij', title: 't', folderId: 'd_pub', enabled: true, secretHash: { alg: 'pbkdf2-sha256', salt: salt.toString('base64'), hash: hash.toString('base64'), iter: 150000 } } }]);
    const r = await fetch(`${s.base}/api/requests/fr_pw_0123456789abcdefghij/unlock`, { method: 'POST', headers: { 'x-workdrive': '1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'pw' }) });
    assert.equal(r.status, 200);
    const c = r.headers.get('set-cookie') || '';
    assert.match(c, /^wdq_/);
    assert.doesNotMatch(c, /Secure/i);
  });
});

describe('the request log leaves out link tokens and upload/zip/request ids (S15)', () => {
  test('secret path segments are masked', async () => {
    const s = await startServer(undefined, { logRequests: true });
    const lines = [];
    const real = console.log;
    console.log = (...a) => lines.push(a.join(' '));
    try {
      await fetch(`${s.base}/api/links/supersecrettoken123456/files/f_x`);
      await fetch(`${s.base}/api/requests/req_secret_id/files`);
      await fetch(`${s.base}/api/zips/zipsecretid`);
      await fetch(`${s.base}/api/uploads/uploadsecretid`);
      await new Promise((r) => setTimeout(r, 50));
    } finally { console.log = real; await s.close(); }
    const log = lines.join('\n');
    assert.match(log, /\/api\/links\/\*\*\*\/files\/f_x/);
    for (const secret of ['supersecrettoken123456', 'req_secret_id', 'zipsecretid', 'uploadsecretid']) assert.ok(!log.includes(secret), secret);
  });
});

describe('an incomplete backup is a warning (S14)', () => {
  test('a backup with missing files raises an alert; its second copy failing too', async () => {
    const s = await startServer();
    try {
      const w = s.app.ops.warnings({ last: { ok: true, at: 5, info: { warnings: ['2 stored files were missing or changed on disk: a, b'] }, copy: { ok: false, error: 'share offline' } } });
      assert.ok(w.some((x) => x.key === 'backup-warnings:5' && /incomplete: 2 stored files/.test(x.text)));
      assert.ok(w.some((x) => x.key === 'backup-copy-failed:5' && /share offline/.test(x.text)));
      assert.ok(!s.app.ops.warnings({ last: { ok: true, at: 6, info: { warnings: [] } } }).some((x) => /backup-(warnings|copy)/.test(x.key)));
    } finally { await s.close(); }
  });
});
