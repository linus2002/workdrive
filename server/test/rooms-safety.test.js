// Co-editing safety: catching up after a dropped connection, a batch that already arrived not applied twice,
// edit rights changing mid-edit, an outside change (version restore) closing the room, and the room kind.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

const sheet = (id) => ({ id, name: 'S', data: [['a'], ['b'], ['c']], fmt: {}, colFmt: {}, rowFmt: {}, colW: {}, rowH: {}, hiddenRows: [], hiddenCols: [], merges: [], freeze: { r: 0, c: 0 }, cf: [], filter: null, grid: true, objects: [], notes: {}, links: {}, sparks: {}, print: {}, validation: [], outline: { rows: [], cols: [] } });

describe('co-editing safety', () => {
  let s; let ann; let bo; let annLive; let boLive; let boId;
  const fid = 'f_safe1';
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    ann = client(s.base); bo = client(s.base);
    await ann.login('ann@example.com'); await bo.login('bo@example.com');
    boId = (await ann.state()).users.find((u) => u.email === 'bo@example.com').id;
    await ann.ops([{ c: 'items', id: fid, op: 'put', v: { ...newItem({ id: fid, name: 'B.xlsx', sharedWith: [{ userId: boId, role: 'editor' }] }), ext: 'xlsx', book: { sheets: [sheet('S1')] } } }]);
    [annLive, boLive] = await Promise.all([liveStream(s.base, ann), liveStream(s.base, bo)]);
  });
  after(() => { annLive.close(); boLive.close(); return s.close(); });
  const r = (c, live, path, body, cid = 'x') => c.post(`/api/rooms/${fid}/${path}`, { conn: live.connId, cid, ...body });

  test('wrong kind is refused; catch-up after a drop; a batch arriving twice is applied once', async () => {
    assert.equal((await r(ann, annLive, 'join', { kind: 'deck' })).status, 400);
    const a = await r(ann, annLive, 'join', { kind: 'book' });
    const epoch = a.data.epoch;
    assert.ok(epoch);
    await r(bo, boLive, 'join', { kind: 'book' }, 'y');
    // Bo inserts a row twice (seq 1, 2) while Ann's connection is "down"; Ann's batch made at seq 0 then arrives.
    await r(bo, boLive, 'ops', { base: 0, bid: 'b1', ops: [{ t: 'shift', s: 'S1', axis: 'row', at: 0, count: 1 }] }, 'y');
    await r(bo, boLive, 'ops', { base: 1, bid: 'b2', ops: [{ t: 'cell', s: 'S1', r: 0, c: 0, v: 'new top' }] }, 'y');
    const first = await r(ann, annLive, 'ops', { base: 0, bid: 'a1', ops: [{ t: 'cell', s: 'S1', r: 1, c: 1, v: 'by Ann on b' }] });
    assert.deepEqual(first.data.ops, [{ t: 'cell', s: 'S1', r: 2, c: 1, v: 'by Ann on b' }], 'moved past the inserted row');
    // Ann comes back after a drop: joining with `since` gives what she missed, including her own batch (by id).
    const back = await r(ann, annLive, 'join', { kind: 'book', since: 0, epoch });
    assert.deepEqual(back.data.catchup.map((e) => e.seq), [1, 2, 3]);
    assert.equal(back.data.catchup[2].bid, 'a1');
    // Sending the same batch again (it already arrived) is not applied twice.
    const again = await r(ann, annLive, 'ops', { base: 0, bid: 'a1', ops: [{ t: 'cell', s: 'S1', r: 1, c: 1, v: 'by Ann on b' }] });
    assert.equal(again.data.seq, 3);
    s.app.rooms.flushAll();
    assert.deepEqual((await ann.state()).items[fid].book.sheets[0].data, [['new top'], ['a'], ['b', 'by Ann on b'], ['c']]);
  });

  test('edit rights taken away mid-edit: the person is told and further changes are refused', async () => {
    const it = (await ann.state()).items[fid];
    await ann.ops([{ c: 'items', id: fid, op: 'patch', set: { sharedWith: [{ userId: boId, role: 'viewer' }] }, base: { sharedWith: hashValue(it.sharedWith) } }]);
    await until(() => boLive.events.some((e) => e.ev === 'room' && e.d.type === 'access' && e.d.canEdit === false));
    assert.equal((await r(bo, boLive, 'ops', { base: 3, ops: [{ t: 'cell', s: 'S1', r: 0, c: 0, v: 'x' }] }, 'y')).status, 403);
  });

  test('a version restored from outside the room closes it, instead of the room writing its old copy back', async () => {
    const it = (await ann.state()).items[fid];
    const restored = { sheets: [sheet('S1')] };
    await ann.ops([{ c: 'items', id: fid, op: 'patch', set: { book: restored }, base: { book: hashValue(it.book) } }]);
    await until(() => annLive.events.some((e) => e.ev === 'room' && e.d.type === 'reload'));
    // The old room is gone: an edit to it must re-open (409), and nothing old overwrites the restore.
    assert.equal((await r(ann, annLive, 'ops', { base: 3, ops: [{ t: 'cell', s: 'S1', r: 0, c: 0, v: 'stale' }] })).status, 409);
    s.app.rooms.flushAll();
    assert.deepEqual((await ann.state()).items[fid].book.sheets[0].data, [['a'], ['b'], ['c']]);
  });
  test('a failed save (disk full) keeps the edits and tries again, instead of stopping the server', async () => {
    const id = 'f_savefail';
    await ann.ops([{ c: 'items', id, op: 'put', v: { ...newItem({ id, name: 'F.xlsx' }), ext: 'xlsx', book: { sheets: [sheet('S7')] } } }]);
    const rr = (path, body) => ann.post(`/api/rooms/${id}/${path}`, { conn: annLive.connId, cid: 'f', ...body });
    const j = await rr('join', { kind: 'book' });
    assert.equal((await rr('ops', { base: j.data.seq, bid: 'sf1', ops: [{ t: 'cell', s: 'S7', r: 0, c: 0, v: 'kept' }] })).status, 200);
    const real = s.app.ws.patchItem;
    s.app.ws.patchItem = () => { throw new Error('SQLITE_FULL: database or disk is full'); };
    const errors = console.error; console.error = () => {};
    try { assert.doesNotThrow(() => s.app.rooms.flushAll()); } finally { s.app.ws.patchItem = real; console.error = errors; }
    s.app.rooms.flushAll();
    assert.equal(s.app.ws.items[id].book.sheets[0].data[0][0], 'kept', 'saved once writing works again');
  });
});
