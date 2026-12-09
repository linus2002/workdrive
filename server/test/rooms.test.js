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
    const it = { ...newItem({ id: fileId, name: 'Budget.xlsx', sharedWith: [{ userId: boId, role: 'editor' }, { userId: cyId, role: 'viewer' }] }), ext: 'xlsx' };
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
    const seeded = await room(ann, annLive, 'seed', { content: book('S1'), rev: a.data.rev });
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

  test('documents and presentations: blocks and slides edited together, saved as the file’s HTML and deck', async () => {
    const docId = 'f_doc1'; const deckId = 'f_deck1';
    const st = await ann.state();
    const boId = st.users.find((u) => u.email === 'bo@example.com').id;
    await ann.ops([
      { c: 'items', id: docId, op: 'put', v: { ...newItem({ id: docId, name: 'Notes.docx', sharedWith: [{ userId: boId, role: 'editor' }] }), ext: 'docx' } },
      { c: 'items', id: deckId, op: 'put', v: { ...newItem({ id: deckId, name: 'Deck.pptx', sharedWith: [{ userId: boId, role: 'editor' }] }), ext: 'pptx' } },
    ]);
    const r = (c, live, id, path, body) => c.post(`/api/rooms/${id}/${path}`, { conn: live.connId, ...body });
    // Document: Ann seeds the blocks, Ann and Bo edit different paragraphs at the same base.
    const dj = await r(ann, annLive, docId, 'join', { kind: 'doc' });
    assert.equal(dj.data.content, null);
    const head = '<div class="wd-doc" data-size="letter" data-orient="portrait" data-margins="normal">';
    await r(ann, annLive, docId, 'seed', { rev: dj.data.rev, content: { head, blocks: [{ id: 'a', html: '<p data-bid="a">One</p>' }, { id: 'b', html: '<p data-bid="b">Two</p>' }] } });
    await r(bo, boLive, docId, 'join', { kind: 'doc' });
    await r(ann, annLive, docId, 'ops', { base: 1, ops: [{ t: 'put', id: 'a', html: '<p data-bid="a">One (Ann)</p>' }], derived: { content: 'One (Ann) / Two' } });
    await r(bo, boLive, docId, 'ops', { base: 1, ops: [{ t: 'put', id: 'b', html: '<p data-bid="b">Two (Bo)</p>' }] });
    // Presentation: two people change different fields of the same shape.
    const kj = await r(ann, annLive, deckId, 'join', { kind: 'deck' });
    await r(ann, annLive, deckId, 'seed', { rev: kj.data.rev, content: { size: '16:9', theme: 'office', slides: [{ id: 's1', shapes: [{ id: 't', kind: 'text', x: 10, y: 10, w: 100, h: 40, html: '<p>Title</p>' }] }] } });
    await r(bo, boLive, deckId, 'join', { kind: 'deck' });
    await r(ann, annLive, deckId, 'ops', { base: 1, ops: [{ t: 'shf', sl: 's1', id: 't', f: 'x', v: 300 }] });
    await r(bo, boLive, deckId, 'ops', { base: 1, ops: [{ t: 'shf', sl: 's1', id: 't', f: 'html', v: '<p>New title</p>' }] });
    s.app.rooms.flushAll();
    const after = await bo.state();
    assert.equal(after.items[docId].html, `${head}<p data-bid="a">One (Ann)</p><p data-bid="b">Two (Bo)</p></div>`);
    assert.equal(after.items[docId].content, 'One (Ann) / Two');
    assert.deepEqual(after.items[deckId].deck.slides[0].shapes[0], { id: 't', kind: 'text', x: 300, y: 10, w: 100, h: 40, html: '<p>New title</p>' });
    // A malformed seed is refused.
    const other = 'f_doc2';
    await ann.ops([{ c: 'items', id: other, op: 'put', v: { ...newItem({ id: other, name: 'X.docx' }), ext: 'docx' } }]);
    const oj = await r(ann, annLive, other, 'join', { kind: 'doc' });
    assert.equal((await r(ann, annLive, other, 'seed', { rev: oj.data.rev, content: { nope: 1 } })).status, 400);
  });
  test('a big edit (a sort of 600 rows x 10 columns) is taken, in one batch or several', async () => {
    const big = 'f_bigbook';
    await ann.ops([{ c: 'items', id: big, op: 'put', v: { ...newItem({ id: big, name: 'Ledger.xlsx' }), ext: 'xlsx' } }]);
    const r = (path, body) => ann.post(`/api/rooms/${big}/${path}`, { conn: annLive.connId, ...body });
    const bj = await r('join', { kind: 'book' });
    assert.equal((await r('seed', { content: book('S9'), rev: bj.data.rev })).status, 200);
    const ops = [];
    for (let row = 0; row < 600; row++) for (let c = 0; c < 10; c++) ops.push({ t: 'cell', s: 'S9', r: row, c, v: `v${row}-${c}` });
    const res = await r('ops', { base: 1, bid: 'big1', ops });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.seq, 2);
  });
});
