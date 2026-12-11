// SQLite checkpoints run in a background thread (not inside whichever request's write crossed the threshold), and
// bytes copied on the server count toward the waiting-files limit right away, like uploads.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../lib/db.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('database checkpoints', () => {
  test('writes leave the checkpointing to the background thread, which copies the log into the database file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-ckpt-'));
    const file = path.join(dir, 'workdrive.db');
    const db = openDb(file);
    try {
      // SQLite's own checkpoints only past ~40 MB of log (the thread does them long before).
      assert.equal(db.raw.prepare('PRAGMA wal_autocheckpoint').get().wal_autocheckpoint, 10000);
      const before = fs.statSync(file).size;
      const big = { text: 'x'.repeat(4000) };
      for (let i = 0; i < 600; i++) db.putEntity('items', `f${i}`, 0, big); // ~2.4 MB: well under the fallback threshold
      // Only a checkpoint makes the database file itself grow (until then the rows are in the log).
      let grown = false;
      for (let i = 0; i < 100 && !grown; i++) { await sleep(100); grown = fs.statSync(file).size > before + 1024 * 1024; } // eslint-disable-line no-await-in-loop
      assert.ok(grown, 'the background thread copied the log into the database');
      assert.equal(db.entities().filter((e) => e.coll === 'items').length, 600);
    } finally {
      db.close();
    }
    // close() waits for the thread's connection to close: nothing keeps the files open afterwards (Windows).
    fs.rmSync(dir, { recursive: true });
    assert.equal(fs.existsSync(dir), false);
  });

  test('openDb({ checkpoints: false }) keeps SQLite’s own checkpoints', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-ckpt-'));
    const db = openDb(path.join(dir, 'workdrive.db'), { checkpoints: false });
    try { assert.equal(db.raw.prepare('PRAGMA wal_autocheckpoint').get().wal_autocheckpoint, 1000); } finally { db.close(); }
    fs.rmSync(dir, { recursive: true });
  });

  test('every byte-storing route records its bytes in one transaction and counts them toward the waiting limit', () => {
    const src = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
    const stored = src.match(/onStored: \([^)]*\) => \{[^\n]*/g) || [];
    assert.equal(stored.length, 3, 'uploads finishing, PUT /api/files, copy');
    for (const s of stored) {
      assert.match(s, /db\.tx\(\(\) => \{ kp\.recordPrior\?\.\(\); db\.putBlob\(/);
      assert.match(s, /notePending\(user\.id, /);
    }
  });
});
