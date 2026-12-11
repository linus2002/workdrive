/**
 * WAL checkpoints, in a worker thread with its own connection (see lib/db.js).
 *
 * SQLite normally copies the write-ahead log back into the database file itself, inside whichever write happens to
 * cross the threshold (1000 pages): that write then waits for the copy and two flushes to disk, and with it the whole
 * server (node:sqlite is synchronous), for up to seconds on a busy disk. Here the copy runs on its own thread instead:
 * a PASSIVE checkpoint (it never waits for, or blocks, the server's reads and writes) every CHECKPOINT_MS, and, once
 * the server has written nothing for a while, a TRUNCATE that gives the log's disk space back. Durability is
 * unchanged: every write is on disk (in the log) when the server confirms it, as before.
 */
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const { file, everyMs, idleMs, truncateBytes, state } = workerData;
const flag = new Int32Array(state); // [0]: 1 once this thread's connection is closed (lib/db.js close() waits for it)
const db = new DatabaseSync(file);
// busy_timeout 0: a checkpoint that would have to wait is simply tried again at the next tick.
db.exec('PRAGMA busy_timeout = 0; PRAGMA synchronous = FULL;');
const passive = db.prepare('PRAGMA wal_checkpoint(PASSIVE)');
const truncate = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)');
const walSize = () => { try { return fs.statSync(`${file}-wal`).size; } catch { return 0; } };

let lastLog = -1;
let quietSince = Date.now();
let timer = null;
const tick = () => {
  try {
    const r = passive.get(); // { busy, log, checkpointed } (frames in the log, frames copied into the database)
    if (r.log !== lastLog || r.checkpointed !== r.log) { lastLog = r.log; quietSince = Date.now(); }
    else if (Date.now() - quietSince >= idleMs && walSize() > truncateBytes) { truncate.get(); quietSince = Date.now(); }
  } catch { /* busy or locked: tried again at the next tick */ }
  timer = setTimeout(tick, everyMs);
};
timer = setTimeout(tick, everyMs);

parentPort.on('message', (m) => {
  if (m !== 'stop') return;
  clearTimeout(timer);
  try { db.close(); } catch { /* already closed */ }
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
  parentPort.close();
});
