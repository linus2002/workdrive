// Live co-editing rooms: two people in the same workbook, a row insert racing a cell edit, presence, viewers,
// and the content written back to the file.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

const book = (id) => ({ sheets: [{ id, name: 'Sheet1', data: [['a1', 'b1'], ['a2', 'b2'], ['a3', 'b3']], fmt: {}, colFmt: {}, rowFmt: {}, colW: {}, rowH: {}, hiddenRows: [], hiddenCols: [], merges: [], freeze: { r: 0, c: 0 }, cf: [], filter: null, grid: true, objects: [], notes: {}, links: {}, sparks: {}, print: {}, validation: [], outline: { rows: [], cols: [] } }] });

describe('co-editing rooms', () => {
  let s; let ann; let bo; let cy; let annLive; let boLive; let cyLive; const fileId = 'f_book1';
  before(async () => {
    s = await startServer();
    for (const [n, e] of [['Ann', 'ann'], ['Bo', 'bo'], ['Cy', 'cy']]) await addUser(s.app, { name: n, email: `${e}@example.com` });
    ann = client(s.base); bo = client(s.base); cy = client(s.base);
    await ann.login('ann@example.com'); await bo.login('bo@example.com'); await cy.login('cy@example.com');
    const st = await ann.state();
    const boId = st.users.find((u) => u.email === 'bo@example.com').id;
    const cyId = st.users.find((u) => u.email === 'cy@example.com').id;
    const it = newItem({ id: fileId, name: 'Budget.xlsx', sharedWith: [{ userId: boId, role: 'editor' }, { userId: cyId, role: 'viewer' }] });
    assert.equal((await ann.ops([{ c: 'items', id: fileId, op: 'put', v: it }])).status, 200);
    [annLive, boLive, cyLive] = await Promise.all([liveStream(s.base, ann), liveStream(s.base, bo), liveStream(s.base, cy)]);
  });
  after(() => { annLive.close(); boLive.close(); cyLive.close(); return s.close(); });

  const room = (c, live, path, body) => c.post(`/api/rooms/${fileId}/${path}`, { conn: live.connId, ...body });

  test('join, seed, edit, a row insert racing a cell edit, presence, and saving to the file', async () => {
    const a = await room(ann, annLive, 'join', { kind: 'book' });
    assert.equal(a.status, 200);
    assert.equal(a.data.content, null, 'no workbook stored yet');
    assert.equal(a.data.canEdit, true);
    const seeded = await room(ann, annLive, 'seed', { content: book('S1') });
    assert.equal(seeded.data.seq, 1);
    const b = await room(bo, boLive, 'join', { kind: 'book' });
    assert.equal(b.data.seq, 1);
    assert.deepEqual(b.data.content.sheets[0].data[1], ['a2', 'b2']);
    assert.ok(b.data.members.some((m) => m.conn === annLive.connId), 'Bo sees Ann in the file');

    // Ann inserts a row above row 2 (index 1); at the same time Bo (still at seq 1) edits B2 (row index 1).
    const ins = await room(ann, annLive, 'ops', { base: 1, bid: 'a1', ops: [{ t: 'shift', s: 'S1', axis: 'row', at: 1, count: 1 }] });
    assert.equal(ins.data.seq, 2);
    const edit = await room(bo, boLive, 'ops', { base: 1, bid: 'b1', ops: [{ t: 'cell', s: 'S1', r: 1, c: 1, v: 'Bo was here' }] });
    assert.equal(edit.data.seq, 3);
    assert.deepEqual(edit.data.ops, [{ t: 'cell', s: 'S1', r: 2, c: 1, v: 'Bo was here' }], 'the edit moved down with its row');
    // Sending the same batch again (lost answer) doesn't apply it twice.
    const again = await room(bo, boLive, 'ops', { base: 1, bid: 'b1', ops: [{ t: 'cell', s: 'S1', r: 1, c: 1, v: 'Bo was here' }] });
    assert.equal(again.data.seq, 3);
    // Ann received both changes over her live stream, in order; Bo received Ann's.
    await until(() => annLive.events.some((e) => e.ev === 'room' && e.d.seq === 3));
    const annOps = annLive.events.filter((e) => e.ev === 'room' && e.d.type === 'ops').map((e) => e.d.seq);
    assert.deepEqual(annOps, [3], 'Ann gets Bo’s change (her own come back as answers)');
    await until(() => boLive.events.some((e) => e.ev === 'room' && e.d.seq === 2));

    // Presence goes to the others only.
    await room(bo, boLive, 'presence', { cursor: { s: 'S1', r1: 2, c1: 1, r2: 2, c2: 1 } });
    await until(() => annLive.events.some((e) => e.ev === 'room' && e.d.type === 'presence' && e.d.cursor?.r1 === 2));

    // Cy (viewer) can watch but not edit.
    const c = await room(cy, cyLive, 'join', { kind: 'book' });
    assert.equal(c.data.canEdit, false);
    assert.equal((await room(cy, cyLive, 'ops', { base: 3, ops: [{ t: 'cell', s: 'S1', r: 0, c: 0, v: 'x' }] })).status, 403);
    // Someone else's live connection can't be used.
    assert.equal((await cy.post(`/api/rooms/${fileId}/join`, { conn: annLive.connId, kind: 'book' })).status, 409);

    // The content reaches the file (and everyone's file list) once saved.
    s.app.rooms.flushAll();
    const st = await cy.state();
    assert.deepEqual(st.items[fileId].book.sheets[0].data, [['a1', 'b1'], [], ['a2', 'Bo was here'], ['a3', 'b3']]);
  });

  test('losing access closes the file for that person', async () => {
    const st = await ann.state();
    const it = st.items[fileId];
    const r = await ann.ops([{ c: 'items', id: fileId, op: 'patch', set: { sharedWith: it.sharedWith.filter((x) => x.role !== 'editor') }, base: { sharedWith: hashValue(it.sharedWith) } }]);
    assert.equal(r.status, 200);
    await until(() => boLive.events.some((e) => e.ev === 'room' && e.d.type === 'closed'));
    assert.equal((await room(bo, boLive, 'ops', { base: 3, ops: [{ t: 'cell', s: 'S1', r: 0, c: 0, v: 'x' }] })).status, 409);
  });
});
