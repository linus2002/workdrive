/**
 * File bytes on disk: <dataDir>/files/<2 hex>/<sha256 of the blob key>. Blob keys are item ids, or
 * `<id>@v<no>` for older versions (the same keys the browser used in IndexedDB).
 * Uploads stream to a temporary file first and are moved into place only when complete.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const KEY_RE = /^[A-Za-z0-9_-]{1,80}(@v\d{1,6})?$/;
export const itemIdOf = (key) => String(key).split('@')[0];

/**
 * FNV-1a over the bytes, as the browser computes presentation media ids when it has no WebCrypto (plain http):
 * see hashOf() in src/slides/media.js. Keep the two identical.
 */
function fnvHasher() {
  let a = 0x811c9dc5; let b = 0x01000193; let len = 0;
  return {
    update(u) {
      for (let i = 0; i < u.length; i++) { a ^= u[i]; a = Math.imul(a, 16777619) >>> 0; b = Math.imul(b ^ u[i], 2246822519) >>> 0; }
      len += u.length;
    },
    digest: () => `f${a.toString(16)}${b.toString(16)}${len.toString(16)}`,
  };
}

/**
 * Make a finished file (and its folder entry) reach the disk before it's recorded: after a power cut a stored file is
 * then either complete or not there at all, never a zero-length file the database points at.
 */
async function syncFile(file) {
  const fh = await fsp.open(file, 'r+');
  try { await fh.sync(); } finally { await fh.close(); }
}
async function syncDir(dir) {
  try { const fh = await fsp.open(dir, 'r'); try { await fh.sync(); } finally { await fh.close(); } } catch { /* not possible on Windows: the rename is still atomic */ }
}
const tooLarge = () => { const e = new Error('File is too large'); e.code = 'TOO_LARGE'; return e; };

export function createFileStore(dataDir) {
  const root = path.join(dataDir, 'files');
  const tmp = path.join(dataDir, 'tmp');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });
  const pathOf = (key) => {
    const h = crypto.createHash('sha256').update(String(key)).digest('hex');
    return path.join(root, h.slice(0, 2), h);
  };
  /**
   * Bytes reaching their place under a key happen one at a time per key: two uploads to the same key finishing
   * together can't leave the file on disk from one and the size/etag recorded (onStored) from the other.
   */
  // Called with a stored file's path just before it is replaced or deleted (a running backup keeps the old bytes).
  let guard = () => {};
  const keyLocks = new Map(); // key -> promise of the last step queued for it
  const withKey = (key, fn) => {
    const prev = keyLocks.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    keyLocks.set(key, tail);
    tail.then(() => { if (keyLocks.get(key) === tail) keyLocks.delete(key); });
    return run;
  };
  /**
   * Move a finished temporary file into place under key and record it. opts.check() runs first (throwing leaves
   * everything as it was), opts.onStored(r) right after the rename.
   */
  const place = (key, tmpFile, r, opts = {}) => withKey(key, async () => {
    const dest = pathOf(key);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    // Checked, moved and recorded in one go (nothing else runs in between): a rename is instant.
    opts.check?.();
    guard(dest);
    fs.renameSync(tmpFile, dest);
    const out = opts.onStored ? opts.onStored(r) : undefined;
    await syncDir(path.dirname(dest));
    return out;
  });
  return {
    pathOf,
    withKey,
    setGuard(fn) { guard = typeof fn === 'function' ? fn : () => {}; },
    /**
     * Stream `req` to disk under `key`. Resolves to { size, etag } (etag: the first 16 bytes of the SHA-256, in
     * hex); rejects with err.code 'TOO_LARGE' when more than `limit` bytes arrive (nothing is kept then).
     * opts.fnv also works out the browser's fallback content id; opts.verify({ size, etag, fnv }) must return true
     * for the bytes to be kept (otherwise err.code 'MISMATCH'). opts.onStored(r) records the bytes (in the
     * database) the moment they are in place, before another write to the same key can land; opts.check() just
     * before (it may still refuse them).
     */
    async write(key, req, limit, opts = {}) {
      const tmpFile = path.join(tmp, `${crypto.randomBytes(12).toString('hex')}.part`);
      const hash = crypto.createHash('sha256');
      const fnv = opts.fnv ? fnvHasher() : null;
      let size = 0;
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(tmpFile);
        let failed = false;
        const fail = (e) => {
          if (failed) return;
          failed = true;
          out.destroy();
          req.unpipe?.(out);
          req.resume();
          fsp.rm(tmpFile, { force: true }).finally(() => reject(e));
        };
        req.on('data', (chunk) => {
          size += chunk.length;
          if (size > limit) { fail(tooLarge()); return; }
          hash.update(chunk);
          fnv?.update(chunk);
        });
        req.on('error', fail);
        req.on('aborted', () => fail(new Error('Upload was interrupted')));
        out.on('error', fail);
        out.on('finish', () => { if (!failed) resolve(); });
        req.pipe(out);
      });
      const r = { size, etag: hash.digest('hex').slice(0, 32), fnv: fnv?.digest() };
      if (opts.verify && !opts.verify(r)) {
        await fsp.rm(tmpFile, { force: true });
        const e = new Error('The bytes don’t match their id'); e.code = 'MISMATCH'; throw e;
      }
      await syncFile(tmpFile);
      try { await place(key, tmpFile, r, opts); } catch (e) { await fsp.rm(tmpFile, { force: true }); throw e; }
      return r;
    },
    /** Read `req` through without storing it: { size, etag, fnv } (to check bytes against a content id). */
    async digest(req, limit, opts = {}) {
      const hash = crypto.createHash('sha256');
      const fnv = opts.fnv ? fnvHasher() : null;
      let size = 0;
      await new Promise((resolve, reject) => {
        let failed = false;
        req.on('data', (chunk) => {
          if (failed) return;
          size += chunk.length;
          if (size > limit) { failed = true; req.resume(); reject(tooLarge()); return; }
          hash.update(chunk);
          fnv?.update(chunk);
        });
        req.on('end', () => { if (!failed) resolve(); });
        req.on('error', (e) => { if (!failed) { failed = true; reject(e); } });
        req.on('aborted', () => { if (!failed) { failed = true; reject(new Error('Upload was interrupted')); } });
      });
      return { size, etag: hash.digest('hex').slice(0, 32), fnv: fnv?.digest() };
    },
    /**
     * Resumable uploads: bytes arrive in pieces (appendPart) into a temporary file; finishPart moves it into place.
     * Each part must start where the last one ended, so a piece sent twice after a dropped connection is refused
     * with the current length instead of being stored twice.
     */
    newPart() {
      const file = path.join(tmp, `${crypto.randomBytes(12).toString('hex')}.part`);
      fs.writeFileSync(file, '');
      return { file, size: 0, hash: crypto.createHash('sha256') };
    },
    /**
     * Add the next piece: streamed straight to the part file (never held in memory). A piece that is too large or
     * doesn't arrive completely leaves the part exactly as it was (the file is cut back to its old length).
     */
    async appendPart(part, req, maxLen) {
      const hash = part.hash.copy();
      let len = 0;
      const out = fs.createWriteStream(part.file, { flags: 'a' });
      try {
        await new Promise((resolve, reject) => {
          let failed = false; let over = false;
          const fail = (e) => { if (failed) return; failed = true; req.unpipe?.(out); out.destroy(); reject(e); };
          req.on('data', (c) => {
            len += c.length;
            if (over) { if (len > maxLen + 64 * 1024 * 1024) req.destroy(); return; } // far too much: hang up
            if (len > maxLen) {
              // Stop storing, but read (and drop) the rest so the answer still reaches the browser.
              over = true; req.unpipe?.(out); out.destroy(); req.resume();
              return;
            }
            hash.update(c);
          });
          req.on('end', () => { if (over) fail(tooLarge()); });
          req.on('error', fail);
          req.on('aborted', () => fail(new Error('Upload was interrupted')));
          req.on('close', () => { if (!req.complete) fail(new Error('Upload was interrupted')); });
          out.on('error', fail);
          out.on('finish', () => { if (!failed) resolve(); });
          req.pipe(out);
        });
      } catch (e) {
        await new Promise((r) => (out.closed ? r() : out.once('close', r)));
        await fsp.truncate(part.file, part.size).catch(() => {});
        throw e;
      }
      part.hash = hash;
      part.size += len;
      return part.size;
    },
    /** opts.check(), opts.onStored(r): see write(). */
    async finishPart(part, key, opts = {}) {
      await syncFile(part.file);
      const r = { size: part.size, etag: part.hash.digest('hex').slice(0, 32) };
      await place(key, part.file, r, opts);
      return r;
    },
    async dropPart(part) { await fsp.rm(part.file, { force: true }); },
    /** Is `file` a part file of this store (under tmp/)? (A part's path is kept in the database across restarts.) */
    ownsTmp: (file) => typeof file === 'string' && path.dirname(path.resolve(file)) === path.resolve(tmp) && /^[0-9a-f]{24}\.part$/.test(path.basename(file)),
    /**
     * A part kept across a restart: its file is cut back to the `size` last confirmed (a piece arriving when the
     * server stopped is dropped, the browser sends it again) and the bytes so far are read once to go on hashing.
     */
    async restorePart(file, size) {
      const st = await fsp.stat(file);
      if (st.size < size) throw new Error('The upload’s bytes so far are missing');
      if (st.size > size) await fsp.truncate(file, size);
      const hash = crypto.createHash('sha256');
      await new Promise((resolve, reject) => {
        fs.createReadStream(file).on('data', (c) => hash.update(c)).on('end', resolve).on('error', reject);
      });
      return { file, size, hash };
    },
    /** opts.check(), opts.onStored(): see write(). The copy is made beside its place and moved in, like an upload. */
    async copy(fromKey, toKey, opts = {}) {
      const tmpFile = path.join(tmp, `${crypto.randomBytes(12).toString('hex')}.part`);
      try {
        await fsp.copyFile(pathOf(fromKey), tmpFile);
        await place(toKey, tmpFile, null, opts);
      } catch (e) { await fsp.rm(tmpFile, { force: true }); throw e; }
    },
    /** onRemoved(): forget the bytes (in the database) in the same step, so a write to the key can't come between. */
    remove(key, onRemoved) {
      return withKey(key, async () => {
        const out = onRemoved ? onRemoved() : undefined;
        guard(pathOf(key));
        await fsp.rm(pathOf(key), { force: true });
        return out;
      });
    },
    /** Give stored bytes a new key at once (a rename on disk: instant, whatever the size). */
    moveSync(fromKey, toKey) {
      const dest = pathOf(toKey);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      guard(dest); guard(pathOf(fromKey));
      fs.renameSync(pathOf(fromKey), dest);
    },
    removeSync(key) { guard(pathOf(key)); fs.rmSync(pathOf(key), { force: true }); },
    exists: (key) => fs.existsSync(pathOf(key)),
    /** Clear half-finished uploads left by a crash, except the parts of resumable uploads still going on (`keep`: their paths). */
    async cleanTmp(keep = new Set()) {
      const kept = new Set([...keep].map((f) => path.resolve(f)));
      const started = Date.now() - 1000; // files made after this call are uploads that started meanwhile
      for (const f of await fsp.readdir(tmp).catch(() => [])) {
        const file = path.resolve(tmp, f);
        if (kept.has(file)) continue;
        const st = await fsp.stat(file).catch(() => null);
        if (st && st.mtimeMs < started) await fsp.rm(file, { force: true });
      }
    },
  };
}
