// Audit 5 U3 (server side): a file request can point at the top level of My Folders or of a team folder the person
// can edit (folderId null, `space` saying which). Files sent to it land there, as the requester's; places the
// person can't add to are still refused.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client } from './helpers.js';

const reason = (r) => r.data?.rejected?.[0]?.reason;
const rid = (tag) => `fr_${tag}_0123456789abcdefghij`;
const put = (c, id, v) => c.ops([{ c: 'fileRequests', id, op: 'put', v: { id, title: 'Receipts', enabled: true, uploads: [], ...v } }]);
const send = (s, id, name) => client(s.base).req('POST', `/api/requests/${id}/files?name=${name}&uploader=Zed`, new Uint8Array([1, 2, 3]), { 'content-type': 'application/octet-stream' });

describe('batch B5: file requests into My Folders and team folder tops (U3)', () => {
  let s; let ann; let bob; let annId; let bobId;
  before(async () => {
    s = await startServer(undefined, { quiet: true, requestReadMax: 1000, requestUploadMax: 1000 });
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@acme.ph' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@acme.ph' });
    ann = client(s.base); bob = client(s.base);
    await ann.login('ann@acme.ph'); await bob.login('bob@acme.ph');
    // Finance: Ann edits, Bob only views.
    assert.equal(reason(await ann.ops([{ c: 'teams', id: 't_b5fin', op: 'put', v: { id: 't_b5fin', name: 'Finance', members: [{ userId: annId, role: 'admin' }, { userId: bobId, role: 'viewer' }] } }])), undefined);
  });
  after(() => s.close());

  test('a request into the top of My Folders is accepted; files land there, as the requester’s', async () => {
    const id = rid('b5my');
    assert.equal(reason(await put(ann, id, { folderId: null, space: 'my' })), undefined);
    assert.equal((await client(s.base).get(`/api/requests/${id}`)).data.status, 'active');
    const r = await send(s, id, 'scan.pdf');
    assert.equal(r.status, 200);
    const it = Object.values(s.app.ws.items).find((i) => i.name === 'scan.pdf');
    assert.ok(it, 'stored');
    assert.equal(it.parentId, null);
    assert.equal(it.space, 'my');
    assert.equal(it.ownerId, annId);
    // A second file with the same name gets a new name in that place.
    assert.equal((await send(s, id, 'scan.pdf')).data.name, 'scan (1).pdf');
  });

  test('a request into a team folder’s top level: editors may, viewers may not', async () => {
    const id = rid('b5team');
    assert.equal(reason(await put(ann, id, { folderId: null, space: 't_b5fin' })), undefined);
    const page = await client(s.base).get(`/api/requests/${id}`);
    assert.equal(page.data.status, 'active');
    assert.equal(page.data.request.folderName, 'Finance');
    assert.equal((await send(s, id, 'invoice.pdf')).status, 200);
    const it = Object.values(s.app.ws.items).find((i) => i.name === 'invoice.pdf');
    assert.equal(it.parentId, null);
    assert.equal(it.space, 't_b5fin');
    assert.match(reason(await put(bob, rid('b5view'), { folderId: null, space: 't_b5fin' })), /can’t add/);
  });

  test('nowhere else: no space, an unknown team, or moving a request to a team the person only views', async () => {
    assert.match(reason(await put(bob, rid('b5none'), { folderId: null })), /can’t add/);
    assert.match(reason(await put(ann, rid('b5ghost'), { folderId: null, space: 't_nosuch' })), /can’t add/);
    const id = rid('b5move');
    assert.equal(reason(await put(bob, id, { folderId: null, space: 'my' })), undefined);
    const cur = s.app.ws.lists.get('fileRequests').map.get(id).v;
    const { hashValue } = await import('../../src/data/sync/core.js');
    const moved = await bob.ops([{ c: 'fileRequests', id, op: 'patch', set: { space: 't_b5fin' }, base: { space: hashValue(cur.space) } }]);
    assert.match(reason(moved), /can’t add files to that folder/);
  });

  test('a request on a team folder closes when the team folder is deleted', async () => {
    assert.equal(reason(await ann.ops([{ c: 'teams', id: 't_b5tmp', op: 'put', v: { id: 't_b5tmp', name: 'Temp', members: [{ userId: annId, role: 'admin' }] } }])), undefined);
    const id = rid('b5lose');
    assert.equal(reason(await put(ann, id, { folderId: null, space: 't_b5tmp' })), undefined);
    assert.equal((await client(s.base).get(`/api/requests/${id}`)).data.status, 'active');
    assert.equal(reason(await ann.ops([{ c: 'teams', id: 't_b5tmp', op: 'del' }])), undefined);
    assert.equal((await client(s.base).get(`/api/requests/${id}`)).data.status, 'closed');
    assert.equal((await send(s, id, 'late.pdf')).status, 403);
  });
});
