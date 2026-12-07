// Automatic backups: a snapshot while the server runs, unchanged files shared between snapshots, only admins, and
// a full restore (server/restore-backup.js) that brings back deleted items and their bytes.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startServer, addUser, client, newItem } from './helpers.js';
import { listSnapshots, verifySnapshot } from '../lib/backup.js';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'restore-backup.js');

describe('backups', () => {
  test('backup, keep only N, restore after a deletion', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-backup-'));
    const backupDir = path.join(dataDir, 'backups');
    let s = await startServer(dataDir, { backupKeep: 2, backupHour: 'off', quiet: true });
    await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    const a = client(s.base); const b = client(s.base);
    await a.login('ada@example.com'); await b.login('bo@example.com');

    const bytes = crypto.randomBytes(300 * 1024);
    assert.equal((await a.put('/api/files/f_keep', bytes)).status, 200);
    assert.equal((await a.ops([{ c: 'items', id: 'f_keep', op: 'put', v: newItem({ id: 'f_keep', name: 'Contract.pdf', size: bytes.length }) }])).status, 200);

    // Only admins.
    assert.equal((await b.post('/api/admin/backup')).status, 403);
    assert.equal((await b.get('/api/admin/backup')).status, 403);

    const first = await a.post('/api/admin/backup');
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.equal(first.data.last.ok, true);
    assert.equal(first.data.snapshots.length, 1);
    assert.equal(first.data.last.info.copied, 1);

    // The second run shares the unchanged file with the first (hard link), and still verifies on its own.
    await new Promise((r) => setTimeout(r, 1100)); // snapshot names are per second
    const second = await a.post('/api/admin/backup');
    assert.equal(second.data.last.ok, true);
    assert.equal(second.data.last.info.linked, 1);
    assert.equal(second.data.last.info.copied, 0);
    const snaps = listSnapshots(backupDir);
    assert.equal(snaps.length, 2);
    assert.ok(verifySnapshot(snaps[0].dir).ok);

    // A third run: only 2 are kept.
    await new Promise((r) => setTimeout(r, 1100));
    assert.equal((await a.post('/api/admin/backup')).data.last.ok, true);
    assert.equal(listSnapshots(backupDir).length, 2);

    // Disaster: the item and its bytes are gone.
    const gone = await a.ops([{ c: 'items', id: 'f_keep', op: 'del' }]);
    assert.equal(gone.status, 200, JSON.stringify(gone.data));
    s.app.cleanOrphanBlobs?.();
    await s.close();

    // Restore the newest snapshot with the server stopped.
    const r = spawnSync(process.execPath, [script, '--data-dir', dataDir, '--restore', 'latest', '--yes'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Restored/);
    assert.ok(fs.readdirSync(dataDir).some((n) => n.startsWith('before-restore-')), 'the replaced data is kept aside');

    s = await startServer(dataDir, { backupHour: 'off', quiet: true });
    const a2 = client(s.base);
    await a2.login('ada@example.com');
    const got = await a2.get('/api/files/f_keep');
    assert.equal(got.status, 200);
    assert.ok(Buffer.compare(got.data, bytes) === 0, 'the file bytes are back');
    const state = await a2.get('/api/state');
    const items = state.data.items || state.data.state?.items || {};
    assert.ok(JSON.stringify(items).includes('Contract.pdf'), 'the item is back');
    await s.close();

    // --verify on a damaged snapshot fails.
    const snap = listSnapshots(backupDir)[0].dir;
    fs.writeFileSync(path.join(snap, 'workdrive.db'), 'not a database');
    const bad = spawnSync(process.execPath, [script, '--data-dir', dataDir, '--verify', 'latest'], { encoding: 'utf8' });
    assert.notEqual(bad.status, 0);
  });
});
