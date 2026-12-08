// Two people changing the same file at once: different things (a rename and a description) both stay, although both
// edits also set modifiedAt; the same thing is refused with code 'conflict' and the fields, so the browser can ask.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

const patch = (id, view, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(view[k])])) });

describe('edits to the same file at the same time', () => {
  let s; let A; let B;
  before(async () => {
    s = await startServer(undefined, { quiet: true });
    await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    const bId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    A = client(s.base); B = client(s.base);
    await A.login('ada@example.com'); await B.login('bo@example.com');
    const it = newItem({ id: 'f_c', name: 'Plan.txt', sharedWith: [{ userId: bId, role: 'editor' }] });
    assert.deepEqual((await A.ops([{ c: 'items', id: it.id, op: 'put', v: { ...it, description: '' } }])).data.rejected, []);
  });
  after(() => s.close());

  test('different fields: both kept', async () => {
    const va = (await A.state()).items.f_c; const vb = (await B.state()).items.f_c;
    assert.deepEqual((await A.ops([patch('f_c', va, { name: 'Plan v2.txt', modifiedAt: Date.now(), modifiedBy: 'a' })])).data.rejected, []);
    assert.deepEqual((await B.ops([patch('f_c', vb, { description: 'For Monday', modifiedAt: Date.now() + 1, modifiedBy: 'b' })])).data.rejected, []);
    const now = (await A.state()).items.f_c;
    assert.equal(now.name, 'Plan v2.txt');
    assert.equal(now.description, 'For Monday');
  });

  test('the same field: refused, naming it', async () => {
    const va = (await A.state()).items.f_c; const vb = (await B.state()).items.f_c;
    assert.deepEqual((await A.ops([patch('f_c', va, { name: 'Ada’s name.txt', modifiedAt: Date.now() })])).data.rejected, []);
    const r = await B.ops([patch('f_c', vb, { name: 'Bo’s name.txt', description: 'x', modifiedAt: Date.now() })]);
    assert.equal(r.data.rejected.length, 1);
    assert.equal(r.data.rejected[0].code, 'conflict');
    assert.deepEqual(r.data.rejected[0].fields, ['name']);
    assert.equal(r.data.changes[0].v.name, 'Ada’s name.txt', 'the answer carries the version that stayed');
    // "Keep mine": the same edit again, now based on what the server has.
    const fresh = r.data.changes[0].v;
    assert.deepEqual((await B.ops([patch('f_c', fresh, { name: 'Bo’s name.txt', description: 'x' })])).data.rejected, []);
    assert.equal((await A.state()).items.f_c.name, 'Bo’s name.txt');
  });
});
