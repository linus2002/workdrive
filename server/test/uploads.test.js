// Resumable uploads: pieces, a repeated piece after a dropped connection, resuming, finishing and permissions.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, addUser, client, newItem } from './helpers.js';

describe('resumable uploads', () => {
  let s; let a; let b;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    a = client(s.base); b = client(s.base);
    await a.login('ann@example.com'); await b.login('bo@example.com');
  });
  after(() => s.close());

  test('a file sent in pieces, with a repeated piece and a resume, arrives whole and only then becomes the file', async () => {
    const bytes = crypto.randomBytes(5 * 1024 * 1024 + 123);
    const key = 'f_upload1';
    const start = await a.post('/api/uploads', { key, size: bytes.length, type: 'application/pdf' });
    assert.equal(start.status, 200);
    const id = start.data.id;
    const piece = 2 * 1024 * 1024;
    assert.equal((await a.put(`/api/uploads/${id}?offset=0`, bytes.subarray(0, piece))).data.offset, piece);
    // The same piece again (the answer was lost): refused with where to continue, nothing stored twice.
    const again = await a.put(`/api/uploads/${id}?offset=0`, bytes.subarray(0, piece));
    assert.equal(again.status, 409);
    assert.equal(again.data.offset, piece);
    // Someone else can't see or continue it.
    assert.equal((await b.get(`/api/uploads/${id}`)).status, 404);
    // Not finished yet: the bytes aren't the file.
    assert.equal((await a.post(`/api/uploads/${id}/finish`)).status, 409);
    assert.equal((await a.get(`/api/files/${key}`)).status, 404);
    // Resume from what the server has.
    let offset = (await a.get(`/api/uploads/${id}`)).data.offset;
    while (offset < bytes.length) offset = (await a.put(`/api/uploads/${id}?offset=${offset}`, bytes.subarray(offset, offset + piece))).data.offset;
    const done = await a.post(`/api/uploads/${id}/finish`);
    assert.equal(done.status, 200);
    assert.equal(done.data.size, bytes.length);
    // The item arrives afterwards (the app creates it once the bytes are there).
    assert.equal((await a.ops([{ c: 'items', id: key, op: 'put', v: newItem({ id: key, name: 'Big.pdf', size: bytes.length }) }])).status, 200);
    const got = await a.get(`/api/files/${key}`);
    assert.equal(got.status, 200);
    assert.ok(Buffer.compare(got.data, bytes) === 0, 'stored bytes match');
    assert.equal((await a.get(`/api/uploads/${id}`)).status, 404, 'a finished upload is gone');
  });

  test('limits: more bytes than announced, other people\'s files, and cancelling', async () => {
    const big = await a.post('/api/uploads', { key: 'f_upload2', size: 10 });
    assert.equal((await a.put(`/api/uploads/${big.data.id}?offset=0`, crypto.randomBytes(11))).status, 413);
    assert.equal((await a.get(`/api/uploads/${big.data.id}`)).data.offset, 0);
    // Bo can't upload over Ann's file.
    assert.equal((await b.post('/api/uploads', { key: 'f_upload1', size: 4 })).status, 403);
    // Cancelled uploads disappear.
    const c = await a.post('/api/uploads', { key: 'f_upload3', size: 4 });
    assert.equal((await a.req('DELETE', `/api/uploads/${c.data.id}`)).status, 200);
    assert.equal((await a.get(`/api/uploads/${c.data.id}`)).status, 404);
    // An empty file is fine.
    const e = await a.post('/api/uploads', { key: 'f_upload4', size: 0 });
    assert.equal((await a.post(`/api/uploads/${e.data.id}/finish`)).status, 200);
  });
});
