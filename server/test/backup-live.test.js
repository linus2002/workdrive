// Backups while people work: the server keeps answering, and files replaced or deleted during the run don't break
// the snapshot (the files always match the database copy). Also the second copy (BACKUP_COPY_DIR).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { startServer, addUser, client, newItem } from './helpers.js';
import { listSnapshots, verifySnapshot, blobRel } from '../lib/backup.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 32);

/** Every stored file in the snapshot has exactly the bytes its database records. */
function consistent(snapDir) {
  const db = new DatabaseSync(path.join(snapDir, 'workdrive.db'), { readOnly: true });
  try {
    const bad = [];
    for (const b of db.prepare('SELECT key, etag FROM blobs').all()) {
      const f = path.join(snapDir, 'files', ...blobRel(b.key));
      if (!fs.existsSync(f) || sha(fs.readFileSync(f)) !== b.etag) bad.push(b.key);
    }
    return bad;
  } finally { db.close(); }
}

test('a backup runs beside the server; files changed meanwhile stay consistent; second copy', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-bklive-'));
  const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-bkcopy-'));
  const s = await startServer(dataDir, { backupHour: 'off', backupKeep: 3, backupCopyDir: copyDir, quiet: true, mailEnv: {} });
  try {
    await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    const a = client(s.base);
    await a.login('ada@example.com');
    const N = 200;
    const old = new Map();
    const items = [];
    for (let i = 0; i < N; i++) items.push(newItem({ id: `f_bk${i}`, name: `File ${i}.bin`, size: 64 * 1024 }));
    assert.deepEqual((await a.ops(items.map((v) => ({ c: 'items', id: v.id, op: 'put', v })))).data.rejected, []);
    for (const it of items) {
      const bytes = crypto.randomBytes(64 * 1024);
      old.set(it.id, bytes);
      assert.equal((await a.put(`/api/files/${it.id}`, bytes)).status, 200); // eslint-disable-line no-await-in-loop
    }

    // Start, and wait until the database copy is made and files are being copied.
    const started = await a.post('/api/admin/backup', { wait: false });
    assert.equal(started.status, 202);
    let st;
    for (let i = 0; i < 2000; i++) {
      st = (await a.get('/api/admin/backup')).data; // eslint-disable-line no-await-in-loop
      if (!st.running || st.progress?.phase === 'files') break;
      await new Promise((r) => setTimeout(r, 5)); // eslint-disable-line no-await-in-loop
    }
    // While it runs: the server answers, and the last files are replaced (or their bytes deleted).
    const changed = [];
    const t0 = Date.now();
    for (let i = N - 1; i >= N - 20; i--) {
      const id = `f_bk${i}`;
      if (i % 5 === 0) await a.ops([{ c: 'items', id, op: 'del' }]); // eslint-disable-line no-await-in-loop
      else assert.equal((await a.put(`/api/files/${id}`, crypto.randomBytes(64 * 1024))).status, 200); // eslint-disable-line no-await-in-loop
      changed.push(id);
    }
    const h = await a.get('/api/health');
    assert.equal(h.status, 200);
    assert.ok(Date.now() - t0 < 5000, 'the server kept answering');
    // Wait for it to finish (a second "wait" call joins the running one).
    const done = await a.post('/api/admin/backup');
    assert.equal(done.data.last.ok, true, JSON.stringify(done.data.last));
    const snap = listSnapshots(path.join(dataDir, 'backups'))[0];
    assert.ok(verifySnapshot(snap.dir).ok);
    assert.deepEqual(consistent(snap.dir), [], 'every file matches the database copy');
    assert.deepEqual(snap.info.warnings, []);
    if (st.running) {
      // The database was copied before the changes: the snapshot has the old bytes.
      for (const id of changed) {
        const f = path.join(snap.dir, 'files', ...blobRel(id));
        if (fs.existsSync(f)) assert.ok(Buffer.compare(fs.readFileSync(f), old.get(id)) === 0, `old bytes of ${id}`);
      }
    }
    assert.ok(!fs.existsSync(path.join(dataDir, 'backup-hold')) || fs.readdirSync(path.join(dataDir, 'backup-hold')).length === 0, 'kept files are cleaned up');
    // The second copy.
    assert.equal(done.data.last.copy?.ok, true, JSON.stringify(done.data.last.copy));
    const copies = listSnapshots(copyDir);
    assert.equal(copies.length, 1);
    assert.ok(verifySnapshot(copies[0].dir).ok);
    assert.deepEqual(consistent(copies[0].dir), []);
  } finally { await s.close(); }
});
