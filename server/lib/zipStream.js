/**
 * A .zip written straight to a stream (an HTTP response), one file at a time: nothing is held in memory but the
 * piece being sent, so a folder download can be any size.
 *
 * Every file is deflated (text at a normal level, everything else at level 0: already-compressed photos, videos and
 * Office files only cost time to squeeze again) and followed by a data descriptor, so its CRC and sizes are worked
 * out while it streams. Names are UTF-8. ZIP64 records are added when the archive or one file passes 4 GB, or there
 * are more than 65,534 entries.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { once } from 'node:events';

const COMPRESSIBLE = /\.(txt|csv|tsv|json|xml|html?|css|js|mjs|md|markdown|log|svg|rtf|eml|ics|vcf|ya?ml|sql|ini|tex|bmp|tiff?|wav)$/i;
const MAX32 = 0xFFFFFFFF;
/** A file this large (or larger) gets ZIP64 sizes: its deflated size may come out a little above its own size. */
const BIG_FILE = 0xFFFF0000;

/** MS-DOS date and time of a JS timestamp (local time, as zip tools show it). */
function dosDateTime(ms) {
  const d = new Date(Number.isFinite(ms) && ms > 0 ? ms : Date.now());
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Wait until `out` takes more, or reject when it closes first. Removes both listeners either way. */
function drained(out) {
  return new Promise((resolve, reject) => {
    const done = (err) => { out.off('drain', onDrain); out.off('close', onClose); if (err) reject(err); else resolve(); };
    const onDrain = () => done();
    const onClose = () => done(new Error('The download was cancelled'));
    out.on('drain', onDrain);
    out.on('close', onClose);
  });
}

/** A path safe to unpack: forward slashes, no leading slash, no "." or ".." parts, no control characters. */
export function safeZipPath(p, dir = false) {
  const parts = String(p || '').replace(/\\/g, '/').split('/')
    .map((s) => s.replace(/[\u0000-\u001f\u007f]/g, '_').trim()) // eslint-disable-line no-control-regex
    .filter((s) => s && s !== '.' && s !== '..');
  if (!parts.length) return null;
  return parts.join('/') + (dir ? '/' : '');
}

/**
 * Write a zip of `entries` to `out` (a writable stream; it is not ended here). entries: [{ path, file, mtime }] for
 * files (file: a path on disk) and [{ path, dir: true, mtime }] for folders (path ending in "/"). Resolves when the
 * last byte is handed to `out`; rejects when a file can't be read or `out` goes away. opts.zip64 writes ZIP64
 * records even when nothing needs them (tests).
 */
export async function writeZip(out, entries, { zip64: force = false } = {}) {
  let offset = 0;
  const central = [];
  const write = async (buf) => {
    if (out.destroyed || out.writableEnded) throw new Error('The download was cancelled');
    offset += buf.length;
    if (!out.write(buf)) await drained(out);
  };

  for (const e of entries) {
    const name = Buffer.from(e.path, 'utf8');
    const { time, date } = dosDateTime(e.mtime);
    const start = offset;
    if (e.dir) {
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8);
      h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt16LE(name.length, 26);
      await write(h); await write(name);
      central.push({ name, time, date, flags: 0x0800, method: 0, crc: 0, csize: 0, usize: 0, offset: start, dir: true });
      continue;
    }
    let size = 0;
    try { size = fs.statSync(e.file).size; } catch { throw new Error(`A file couldn’t be read: ${e.path}`); }
    const zip64 = force || size >= BIG_FILE || start >= MAX32;
    const level = COMPRESSIBLE.test(e.path) ? 6 : 0;
    const flags = 0x0808; // sizes in a data descriptor; UTF-8 name
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(zip64 ? 45 : 20, 4); h.writeUInt16LE(flags, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12);
    h.writeUInt32LE(0, 14);
    h.writeUInt32LE(zip64 ? MAX32 : 0, 18); h.writeUInt32LE(zip64 ? MAX32 : 0, 22);
    h.writeUInt16LE(name.length, 26); h.writeUInt16LE(zip64 ? 20 : 0, 28);
    await write(h); await write(name);
    if (zip64) { const x = Buffer.alloc(20); x.writeUInt16LE(1, 0); x.writeUInt16LE(16, 2); await write(x); }

    let crc = 0; let usize = 0; let csize = 0;
    const def = zlib.createDeflateRaw({ level });
    const src = fs.createReadStream(e.file);
    const feed = (async () => {
      try {
        for await (const c of src) {
          crc = zlib.crc32(c, crc);
          usize += c.length;
          if (!def.write(c)) await once(def, 'drain');
        }
        def.end();
      } catch (err) { def.destroy(err); throw err; }
    })();
    try {
      for await (const c of def) { csize += c.length; await write(c); }
      await feed;
    } catch (err) {
      src.destroy(); def.destroy();
      await feed.catch(() => {});
      throw err;
    }

    const d = Buffer.alloc(zip64 ? 24 : 16);
    d.writeUInt32LE(0x08074b50, 0); d.writeUInt32LE(crc >>> 0, 4);
    if (zip64) { d.writeBigUInt64LE(BigInt(csize), 8); d.writeBigUInt64LE(BigInt(usize), 16); } else { d.writeUInt32LE(csize, 8); d.writeUInt32LE(usize, 12); }
    await write(d);
    central.push({ name, time, date, flags, method: 8, crc: crc >>> 0, csize, usize, offset: start, zip64 });
  }

  const cdStart = offset;
  for (const c of central) {
    const big = [];
    if (c.usize >= MAX32 || c.zip64) big.push(c.usize);
    if (c.csize >= MAX32 || c.zip64) big.push(c.csize);
    if (c.offset >= MAX32) big.push(c.offset);
    const extra = big.length ? Buffer.alloc(4 + 8 * big.length) : Buffer.alloc(0);
    if (big.length) { extra.writeUInt16LE(1, 0); extra.writeUInt16LE(8 * big.length, 2); big.forEach((v, i) => extra.writeBigUInt64LE(BigInt(v), 4 + 8 * i)); }
    const usesZip64 = big.length > 0;
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(usesZip64 ? 45 : 20, 4); h.writeUInt16LE(usesZip64 ? 45 : 20, 6);
    h.writeUInt16LE(c.flags, 8); h.writeUInt16LE(c.method, 10); h.writeUInt16LE(c.time, 12); h.writeUInt16LE(c.date, 14);
    h.writeUInt32LE(c.crc, 16);
    h.writeUInt32LE(c.csize >= MAX32 || c.zip64 ? MAX32 : c.csize, 20);
    h.writeUInt32LE(c.usize >= MAX32 || c.zip64 ? MAX32 : c.usize, 24);
    h.writeUInt16LE(c.name.length, 28); h.writeUInt16LE(extra.length, 30);
    h.writeUInt32LE(c.dir ? 0x10 : 0, 38);
    h.writeUInt32LE(c.offset >= MAX32 ? MAX32 : c.offset, 42);
    await write(h); await write(c.name); if (extra.length) await write(extra);
  }
  const cdSize = offset - cdStart;
  const n = central.length;
  if (force || n >= 0xFFFF || cdStart >= MAX32 || cdSize >= MAX32) {
    const z = Buffer.alloc(56);
    const at = offset;
    z.writeUInt32LE(0x06064b50, 0); z.writeBigUInt64LE(44n, 4); z.writeUInt16LE(45, 12); z.writeUInt16LE(45, 14);
    z.writeBigUInt64LE(BigInt(n), 24); z.writeBigUInt64LE(BigInt(n), 32); z.writeBigUInt64LE(BigInt(cdSize), 40); z.writeBigUInt64LE(BigInt(cdStart), 48);
    await write(z);
    const l = Buffer.alloc(20);
    l.writeUInt32LE(0x07064b50, 0); l.writeBigUInt64LE(BigInt(at), 8); l.writeUInt32LE(1, 16);
    await write(l);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Math.min(n, 0xFFFF), 8); end.writeUInt16LE(Math.min(n, 0xFFFF), 10);
  end.writeUInt32LE(Math.min(cdSize, MAX32), 12); end.writeUInt32LE(Math.min(cdStart, MAX32), 16);
  await write(end);
}
