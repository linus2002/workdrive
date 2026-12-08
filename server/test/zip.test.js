// Folder downloads: a .zip streamed by the server, with files read from disk and parts the browser sends (edited
// documents), only for people who may download every file, once per job, and through share links with their limits.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { startServer, addUser, client, newItem } from './helpers.js';
import { writeZip, safeZipPath } from '../lib/zipStream.js';
import { hashValue } from '../../src/data/sync/core.js';

/** Read a .zip the way unzip tools do: through its central directory (ZIP64 included). Checks every CRC. */
export function readZip(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  assert.ok(eocd >= 0, 'end of central directory');
  let count = buf.readUInt16LE(eocd + 10); let cd = buf.readUInt32LE(eocd + 16);
  if (eocd >= 20 && buf.readUInt32LE(eocd - 20) === 0x07064b50) {
    const z = Number(buf.readBigUInt64LE(eocd - 12));
    assert.equal(buf.readUInt32LE(z), 0x06064b50);
    count = Number(buf.readBigUInt64LE(z + 32)); cd = Number(buf.readBigUInt64LE(z + 48));
  }
  const out = [];
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(cd), 0x02014b50);
    const flags = buf.readUInt16LE(cd + 8); const method = buf.readUInt16LE(cd + 10); const crc = buf.readUInt32LE(cd + 16);
    let csize = buf.readUInt32LE(cd + 20); let usize = buf.readUInt32LE(cd + 24);
    const nl = buf.readUInt16LE(cd + 28); const xl = buf.readUInt16LE(cd + 30); const cl = buf.readUInt16LE(cd + 32);
    let off = buf.readUInt32LE(cd + 42);
    const name = buf.subarray(cd + 46, cd + 46 + nl).toString(flags & 0x800 ? 'utf8' : 'latin1');
    const extra = buf.subarray(cd + 46 + nl, cd + 46 + nl + xl);
    for (let j = 0; j < extra.length;) {
      const id = extra.readUInt16LE(j); const len = extra.readUInt16LE(j + 2);
      if (id === 1) {
        let k = j + 4;
        if (usize === 0xFFFFFFFF) { usize = Number(extra.readBigUInt64LE(k)); k += 8; }
        if (csize === 0xFFFFFFFF) { csize = Number(extra.readBigUInt64LE(k)); k += 8; }
        if (off === 0xFFFFFFFF) { off = Number(extra.readBigUInt64LE(k)); k += 8; }
      }
      j += 4 + len;
    }
    assert.equal(buf.readUInt32LE(off), 0x04034b50);
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(start, start + csize);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    assert.equal(data.length, usize, `${name}: size`);
    assert.equal(zlib.crc32(data) >>> 0, crc, `${name}: crc`);
    out.push({ name, data });
    cd += 46 + nl + xl + cl;
  }
  return out;
}

const patch = (id, view, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(view[k])])) });

describe('zip downloads', () => {
  let s; let A; let B; let bId;
  const big = crypto.randomBytes(3 * 1024 * 1024 + 17); // more than one read chunk
  before(async () => {
    s = await startServer(undefined, { quiet: true });
    await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    bId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    A = client(s.base); B = client(s.base);
    await A.login('ada@example.com'); await B.login('bo@example.com');
    const folder = newItem({ id: 'fo_zip', name: 'Reports', type: 'folder' });
    const bin = newItem({ id: 'f_bin', name: 'scan.pdf', parentId: 'fo_zip', size: big.length });
    const doc = newItem({ id: 'f_doc', name: 'Notes.txt', parentId: 'fo_zip', content: 'edited in the app' });
    assert.equal((await A.put('/api/files/f_bin', big)).status, 200);
    const r = await A.ops([{ c: 'items', id: folder.id, op: 'put', v: folder }, { c: 'items', id: bin.id, op: 'put', v: bin }, { c: 'items', id: doc.id, op: 'put', v: doc }]);
    assert.deepEqual(r.data.rejected, []);
  });
  after(() => s.close());

  test('stored bytes come from disk, edited files from the browser; one download per job', async () => {
    const start = await A.post('/api/zips', {
      name: 'Reports',
      entries: [{ path: 'Reports/scan.pdf', id: 'f_bin' }, { path: 'Reports/Notes.txt', id: 'f_doc' }, { path: '../../etc/Ünïcode ✓.txt', id: 'f_doc', local: true }],
      empty: ['Reports/Empty/'],
    });
    assert.equal(start.status, 200, JSON.stringify(start.data));
    assert.deepEqual(start.data.need, [1, 2]);
    const id = start.data.id;
    assert.equal((await A.get(`/api/zips/${id}`)).status, 409, 'not ready until every part arrived');
    assert.equal((await A.put(`/api/zips/${id}/parts/0`, Buffer.from('x'))).status, 409, 'a stored file is not sent');
    assert.equal((await B.put(`/api/zips/${id}/parts/1`, Buffer.from('x'))).status, 404, 'someone else’s job');
    assert.equal((await A.put(`/api/zips/${id}/parts/1`, Buffer.from('edited in the app'))).status, 200);
    assert.equal((await A.put(`/api/zips/${id}/parts/2`, Buffer.from('third'))).status, 200);
    assert.equal((await A.put(`/api/zips/${id}/parts/2`, Buffer.from('again'))).status, 409);
    const r = await A.get(`/api/zips/${id}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/zip');
    assert.match(r.headers.get('content-disposition'), /filename\*=UTF-8''Reports\.zip/);
    const files = readZip(r.data);
    assert.deepEqual(files.map((f) => f.name), ['Reports/scan.pdf', 'Reports/Notes.txt', 'etc/Ünïcode ✓.txt', 'Reports/Empty/']);
    assert.ok(files[0].data.equals(big));
    assert.equal(files[1].data.toString(), 'edited in the app');
    assert.equal(files[2].data.toString(), 'third');
    assert.equal((await A.get(`/api/zips/${id}`)).status, 404, 'a job is downloaded once');
    assert.equal(fs.readdirSync(path.join(s.dataDir, 'tmp')).length, 0, 'parts are removed');
  });

  test('only files the person may download', async () => {
    assert.equal((await B.post('/api/zips', { entries: [{ path: 'scan.pdf', id: 'f_bin' }] })).status, 404);
    assert.equal((await B.post('/api/zips', { entries: [{ path: 'x', id: 'nope' }] })).status, 404);
    assert.equal((await client(s.base).post('/api/zips', { entries: [{ path: 'scan.pdf', id: 'f_bin' }] })).status, 401);
    // Shared with Bo as a viewer while viewers may not download.
    const view = (await A.state()).items.fo_zip;
    await A.ops([patch('fo_zip', view, { sharedWith: [{ userId: bId, role: 'viewer' }] })]);
    assert.equal((await B.post('/api/zips', { entries: [{ path: 'scan.pdf', id: 'f_bin' }] })).status, 200);
    const org = await A.state().then((st) => st.org);
    await A.ops([{ c: 'org', id: 'org', op: 'patch', set: { policies: { ...org.policies, downloadRestriction: true } }, base: { policies: hashValue(org.policies) } }]);
    assert.equal((await B.post('/api/zips', { entries: [{ path: 'scan.pdf', id: 'f_bin' }] })).status, 404);
    await A.ops([{ c: 'org', id: 'org', op: 'patch', set: { policies: { ...org.policies, downloadRestriction: false } }, base: { policies: hashValue({ ...org.policies, downloadRestriction: true }) } }]);
    // Access taken away between preparing and downloading.
    const job = await B.post('/api/zips', { entries: [{ path: 'scan.pdf', id: 'f_bin' }] });
    const v2 = (await A.state()).items.fo_zip;
    await A.ops([patch('fo_zip', v2, { sharedWith: [] })]);
    assert.equal((await B.get(`/api/zips/${job.data.id}`)).status, 404);
  });

  test('through a share link: counted against its download limit', async () => {
    const view = (await A.state()).items.fo_zip;
    await A.ops([patch('fo_zip', view, { link: { enabled: true, access: 'anyone', role: 'viewer', expires: null, password: false, allowDownload: true, maxDownloads: 3, downloads: 0 } })]);
    const token = (await A.state()).items.fo_zip.link.token;
    const anon = client(s.base);
    const entries = [{ path: 'Reports/scan.pdf', id: 'f_bin' }, { path: 'Reports/Notes.txt', id: 'f_doc' }];
    assert.equal((await anon.post('/api/zips', { entries })).status, 401, 'no link: sign-in needed');
    assert.equal((await anon.post('/api/zips', { link: 'wrong', entries })).status, 404);
    const job = await anon.post('/api/zips', { link: token, name: 'Reports', entries });
    assert.equal(job.status, 200, JSON.stringify(job.data));
    assert.equal((await anon.put(`/api/zips/${job.data.id}/parts/1`, Buffer.from('n'))).status, 200);
    const r = await anon.get(`/api/zips/${job.data.id}`);
    assert.equal(r.status, 200);
    assert.equal(readZip(r.data).length, 2);
    await new Promise((res) => setTimeout(res, 50));
    // 2 of 3 downloads used: a second two-file .zip is refused.
    assert.equal((await anon.post('/api/zips', { link: token, entries })).status, 403);
    // Files outside the link can't be added.
    const other = newItem({ id: 'f_other', name: 'secret.txt' });
    await A.ops([{ c: 'items', id: other.id, op: 'put', v: other }]);
    assert.equal((await anon.post('/api/zips', { link: token, entries: [{ path: 'secret.txt', id: 'f_other' }] })).status, 404);
  });
});

describe('zip writer', () => {
  test('safe paths', () => {
    assert.equal(safeZipPath('../../a/./b\\c.txt'), 'a/b/c.txt');
    assert.equal(safeZipPath('/'), null);
    assert.equal(safeZipPath('Folder', true), 'Folder/');
  });

  test('ZIP64 records (used past 4 GB or 65,534 entries) read back', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-zip64-'));
    const f = path.join(dir, 'a.txt');
    fs.writeFileSync(f, 'hello');
    const n = 40;
    const chunks = [];
    const { PassThrough } = await import('node:stream');
    const out = new PassThrough();
    out.on('data', (c) => chunks.push(c));
    await writeZip(out, Array.from({ length: n }, (_, i) => ({ path: `d/${i}.txt`, file: f })), { zip64: true });
    const files = readZip(Buffer.concat(chunks));
    assert.equal(files.length, n);
    assert.equal(files[n - 1].name, `d/${n - 1}.txt`);
    assert.equal(files[n - 1].data.toString(), 'hello');
  });
});
