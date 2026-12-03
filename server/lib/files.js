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

export function createFileStore(dataDir) {
  const root = path.join(dataDir, 'files');
  const tmp = path.join(dataDir, 'tmp');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });
  const pathOf = (key) => {
    const h = crypto.createHash('sha256').update(String(key)).digest('hex');
    return path.join(root, h.slice(0, 2), h);
  };
  return {
    pathOf,
    /**
     * Stream `req` to disk under `key`. Resolves to { size, etag }; rejects with err.code 'TOO_LARGE' when
     * more than `limit` bytes arrive (nothing is kept then).
     */
    async write(key, req, limit) {
      const tmpFile = path.join(tmp, `${crypto.randomBytes(12).toString('hex')}.part`);
      const hash = crypto.createHash('sha256');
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
          if (size > limit) { const e = new Error('File is too large'); e.code = 'TOO_LARGE'; fail(e); return; }
          hash.update(chunk);
        });
        req.on('error', fail);
        req.on('aborted', () => fail(new Error('Upload was interrupted')));
        out.on('error', fail);
        out.on('finish', () => { if (!failed) resolve(); });
        req.pipe(out);
      });
      const dest = pathOf(key);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.rename(tmpFile, dest);
      return { size, etag: hash.digest('hex').slice(0, 32) };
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
    async appendPart(part, req, maxLen) {
      const chunks = [];
      let len = 0;
      let over = false;
      await new Promise((resolve, reject) => {
        req.on('data', (c) => {
          len += c.length;
          if (len > maxLen + 64 * 1024 * 1024) { req.destroy(); return; } // far too much: hang up
          if (len > maxLen) { over = true; chunks.length = 0; return; } // keep reading (and dropping) so the answer still reaches the browser
          chunks.push(c);
        });
        req.on('end', () => { if (over) { const e = new Error('Too much data'); e.code = 'TOO_LARGE'; reject(e); } else resolve(); });
        req.on('error', reject);
        req.on('close', () => { if (!req.complete) reject(new Error('Upload was interrupted')); });
      });
      const buf = Buffer.concat(chunks, len);
      await fsp.appendFile(part.file, buf);
      part.hash.update(buf);
      part.size += len;
      return part.size;
    },
    async finishPart(part, key) {
      const dest = pathOf(key);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.rename(part.file, dest);
      return { size: part.size, etag: part.hash.digest('hex').slice(0, 32) };
    },
    async dropPart(part) { await fsp.rm(part.file, { force: true }); },
    async copy(fromKey, toKey) {
      const dest = pathOf(toKey);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.copyFile(pathOf(fromKey), dest);
    },
    async remove(key) { await fsp.rm(pathOf(key), { force: true }); },
    exists: (key) => fs.existsSync(pathOf(key)),
    /** Clear half-finished uploads left by a crash. */
    async cleanTmp() {
      for (const f of await fsp.readdir(tmp).catch(() => [])) await fsp.rm(path.join(tmp, f), { force: true });
    },
  };
}
