// Audit 5, integrity: a legal hold can't be got around by bumping the version (S2), nobody plants bytes in a
// version's history slot (S6), a team member made a viewer no longer manages what they made (S3), and grouped
// failed sign-ins over several accounts are for admins only (S12).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';
import { ownsToManage } from '../../src/store/selectors.js';

const reason = (r) => r.data?.rejected?.[0]?.reason;
const patchOf = (s, id, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.items[id][k])])) });
const orgPatch = (s, set) => ({ c: 'org', id: 'org', op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.org[k])])) });
const bytes = (t) => new TextEncoder().encode(t);
const text = (r) => Buffer.from(r.data).toString();

describe('audit 5: integrity (S2, S3, S6, S12)', () => {
  let s; let ann; let bob; let adm; let carol; let bobId; let admId; let carolId; let gusId;
  before(async () => {
    s = await startServer(undefined, { quiet: true, backupHour: 'off' });
    await addUser(s.app, { name: 'Ann', email: 'ann@acme.ph' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@acme.ph' });
    carolId = await addUser(s.app, { name: 'Carol', email: 'carol@acme.ph' });
    admId = await addUser(s.app, { name: 'Adm', email: 'adm@acme.ph', role: 'Admin' });
    gusId = await addUser(s.app, { name: 'Gus', email: 'gus@evil.com', role: 'Guest' });
    ann = client(s.base); bob = client(s.base); adm = client(s.base); carol = client(s.base);
    await ann.login('ann@acme.ph'); await bob.login('bob@acme.ph'); await adm.login('adm@acme.ph'); await carol.login('carol@acme.ph');
  });
  after(() => s.close());

  const hold = (itemIds) => adm.ops([orgPatch(s, { legalHolds: itemIds.length ? [{ id: 'h_a5', name: 'Case', active: true, itemIds, spaces: [] }] : [] })]);

  test('S2: a held file keeps its version number, bytes and history', async () => {
    const f = newItem({ id: 'f_ev1', name: 'evidence.pdf', sharedWith: [{ userId: bobId, role: 'editor' }] });
    await ann.ops([{ c: 'items', id: f.id, op: 'put', v: f }]);
    assert.equal((await ann.put('/api/files/f_ev1', bytes('%PDF ORIGINAL EVIDENCE'))).status, 200);
    assert.equal(reason(await hold(['f_ev1', 'f_ev2'])), undefined);
    assert.equal((await bob.put('/api/files/f_ev1', bytes('FORGED'))).status, 403);
    // The version can't move (that would turn the held bytes into an old version's and let new ones in)...
    assert.match(reason(await bob.ops([patchOf(s, 'f_ev1', { version: 2 })])) || '', /legal hold/);
    assert.match(reason(await ann.ops([patchOf(s, 'f_ev1', { version: 2 })])) || '', /legal hold/, 'not even by the owner');
    assert.equal(s.app.ws.items.f_ev1.version, 1);
    assert.deepEqual(s.app.db.blobsOfItem('f_ev1').map((b) => b.key), ['f_ev1']);
    const put = await bob.put('/api/files/f_ev1', bytes('%PDF FORGED EVIDENCE'));
    assert.equal(put.status, 403);
    assert.equal(put.data.code, 'legal_hold');
    assert.equal(text(await ann.get('/api/files/f_ev1')), '%PDF ORIGINAL EVIDENCE');
    // Other changes (a rename) still go through.
    assert.equal(reason(await bob.ops([patchOf(s, 'f_ev1', { name: 'evidence (case 1).pdf' })])), undefined);

    // A file whose bytes became an old version's before the hold (its own key is empty now) takes no new bytes either.
    const g = newItem({ id: 'f_ev2', name: 'memo.docx', sharedWith: [{ userId: bobId, role: 'editor' }] });
    await hold([]);
    await ann.ops([{ c: 'items', id: g.id, op: 'put', v: g }]);
    assert.equal((await ann.put('/api/files/f_ev2', bytes('memo v1'))).status, 200);
    assert.equal(reason(await bob.ops([patchOf(s, 'f_ev2', { version: 2 })])), undefined);
    assert.deepEqual(s.app.db.blobsOfItem('f_ev2').map((b) => b.key), ['f_ev2@v1']);
    await hold(['f_ev2']);
    for (const key of ['f_ev2', 'f_ev2@v2', 'f_ev2@v900001']) {
      const r = await bob.put(`/api/files/${key}`, bytes('FORGED')); // eslint-disable-line no-await-in-loop
      assert.equal(r.status, 403, key);
      assert.equal(r.data.code, 'legal_hold', key);
    }
    assert.equal((await bob.req('POST', '/api/files/f_ev2/copy', { from: 'f_ev2@v1' })).status, 403, 'nor a restore of the old bytes');
    assert.equal((await bob.req('POST', '/api/uploads', { key: 'f_ev2', size: 6 })).status, 403);
    assert.equal(text(await ann.get('/api/files/f_ev2@v1')), 'memo v1');
    // Released: a new version works again.
    await hold([]);
    assert.equal(reason(await bob.ops([patchOf(s, 'f_ev1', { version: 2 })])), undefined);
  });

  test('S6: only the file’s own bytes become the current version’s history', async () => {
    const f = newItem({ id: 'f_c1', name: 'contract.pdf', sharedWith: [{ userId: bobId, role: 'editor' }] });
    await ann.ops([{ c: 'items', id: f.id, op: 'put', v: f }]);
    const other = newItem({ id: 'f_c1other', name: 'other.pdf' });
    await bob.ops([{ c: 'items', id: other.id, op: 'put', v: other }]);
    assert.equal((await bob.put('/api/files/f_c1other', bytes('FORGED v1: price 900'))).status, 200);
    assert.equal((await ann.put('/api/files/f_c1', bytes('GENUINE v1: price 100'))).status, 200);
    // An editor can't upload bytes as version 1, nor copy other bytes there (another file's, a staged upload).
    const planted = await bob.put('/api/files/f_c1@v1', bytes('FORGED v1: price 900'));
    assert.equal(planted.status, 409);
    assert.equal(planted.data.code, 'version_exists');
    assert.equal((await bob.req('POST', '/api/uploads', { key: 'f_c1@v1', size: 5 })).status, 409);
    assert.equal((await bob.req('POST', '/api/files/f_c1@v1/copy', { from: 'f_c1other' })).status, 409);
    assert.equal((await bob.put('/api/files/f_c1@v900042', bytes('FORGED staged'))).status, 200);
    assert.equal((await bob.req('POST', '/api/files/f_c1@v1/copy', { from: 'f_c1@v900042' })).status, 409);
    assert.equal(s.app.db.blob('f_c1@v1'), null);
    // The app's save: the current bytes copied to the version (any editor may), new bytes, then the new version number.
    assert.equal((await bob.req('POST', '/api/files/f_c1@v1/copy', { from: 'f_c1' })).status, 200);
    assert.equal((await bob.req('POST', '/api/files/f_c1@v1/copy', { from: 'f_c1' })).status, 200, 'sent again: nothing to do');
    assert.equal((await ann.put('/api/files/f_c1', bytes('GENUINE v2: price 120'))).status, 200);
    assert.equal(reason(await ann.ops([patchOf(s, 'f_c1', { version: 2, versions: [{ id: 'v1', no: 1, at: Date.now(), hasBlob: true }] })])), undefined);
    assert.equal(text(await bob.get('/api/files/f_c1@v1')), 'GENUINE v1: price 100');
    assert.equal(text(await bob.get('/api/files/f_c1')), 'GENUINE v2: price 120');
    // Without the copy first, the server keeps the old bytes as the version itself.
    const v2 = s.app.ws.items.f_c1.versions;
    assert.equal(reason(await bob.ops([patchOf(s, 'f_c1', { version: 3, versions: [{ id: 'v2', no: 2, at: Date.now() }, ...v2] })])), undefined);
    assert.equal(text(await ann.get('/api/files/f_c1@v2')), 'GENUINE v2: price 120');
    // Restoring a version (copied onto the file) and a Replace upload (staged, then copied) still work.
    assert.equal((await ann.req('POST', '/api/files/f_c1/copy', { from: 'f_c1@v1' })).status, 200);
    assert.equal(text(await bob.get('/api/files/f_c1')), 'GENUINE v1: price 100');
    assert.equal((await bob.put('/api/files/f_c1@v900043', bytes('replaced'))).status, 200);
    assert.equal((await bob.req('POST', '/api/files/f_c1@v3/copy', { from: 'f_c1' })).status, 200);
    const v3 = s.app.ws.items.f_c1.versions;
    assert.equal(reason(await bob.ops([patchOf(s, 'f_c1', { version: 4, versions: [{ id: 'v3', no: 3, at: Date.now(), hasBlob: true }, ...v3] })])), undefined);
    assert.equal((await bob.req('POST', '/api/files/f_c1/copy', { from: 'f_c1@v900043' })).status, 200);
    assert.equal(text(await ann.get('/api/files/f_c1')), 'replaced');
    assert.equal(text(await ann.get('/api/files/f_c1@v3')), 'GENUINE v1: price 100');
  });

  test('S3: in a team folder the current team role decides, also for what someone made', async () => {
    const members = (carolRole) => [{ userId: admId, role: 'admin' }, { userId: carolId, role: carolRole }].filter((m) => m.role);
    const team = { id: 't_a5hr', name: 'HR', members: members('editor') };
    assert.equal(reason(await adm.ops([{ c: 'teams', id: team.id, op: 'put', v: team }])), undefined);
    const setRole = async (role) => {
      const t = s.app.ws.lists.get('teams').map.get('t_a5hr').v;
      assert.equal(reason(await adm.ops([{ c: 'teams', id: 't_a5hr', op: 'patch', set: { members: members(role) }, base: { members: hashValue(t.members) } }])), undefined);
    };
    const f = newItem({ id: 'f_a5hr', name: 'Salaries.txt', space: 't_a5hr', content: 'numbers' });
    assert.equal(reason(await carol.ops([{ c: 'items', id: f.id, op: 'put', v: f }])), undefined);
    assert.equal(s.app.ws.items.f_a5hr.ownerId, carolId);
    assert.equal((await carol.put('/api/files/f_a5hr', bytes('numbers'))).status, 200);
    const link = { enabled: true, access: 'anyone', role: 'viewer', token: 'a5hrlinktoken0123456789abcd' };
    // As an editor, Carol manages what she made: she may share it (and take the share back).
    assert.equal(reason(await carol.ops([patchOf(s, 'f_a5hr', { sharedWith: [{ userId: bobId, role: 'viewer' }] })])), undefined);
    assert.equal(reason(await carol.ops([patchOf(s, 'f_a5hr', { sharedWith: [] })])), undefined);
    for (const role of ['viewer', null]) {
      await setRole(role); // eslint-disable-line no-await-in-loop
      const label = role || 'not in the team';
      assert.ok(!ownsToManage(s.app.ws.stateFor(carolId), s.app.ws.items.f_a5hr, carolId), label);
      if (role) {
        assert.match(reason(await carol.ops([patchOf(s, 'f_a5hr', { link })])) || '', /owner/, label); // eslint-disable-line no-await-in-loop
        assert.match(reason(await carol.ops([patchOf(s, 'f_a5hr', { sharedWith: [{ userId: gusId, role: 'editor' }] })])) || '', /owner/, label); // eslint-disable-line no-await-in-loop
      }
      const del = await carol.ops([{ c: 'items', id: 'f_a5hr', op: 'del' }]); // eslint-disable-line no-await-in-loop
      assert.ok(reason(del), label);
      const bytesGone = await carol.req('DELETE', '/api/files/f_a5hr'); // eslint-disable-line no-await-in-loop
      assert.equal(bytesGone.status, 403, label);
      assert.ok(s.app.ws.items.f_a5hr, label);
      assert.ok(s.app.db.blob('f_a5hr'), label);
    }
    assert.ok(!s.app.ws.items.f_a5hr.link?.enabled);
    assert.deepEqual(s.app.ws.items.f_a5hr.sharedWith, []);
    // An editor again: she manages it again; the team admin always does.
    await setRole('editor');
    assert.ok(ownsToManage(s.app.ws.stateFor(carolId), s.app.ws.items.f_a5hr, carolId));
    assert.equal(reason(await adm.ops([patchOf(s, 'f_a5hr', { sharedWith: [{ userId: bobId, role: 'viewer' }] })])), undefined);
    // Her own My Folders are hers whatever her team roles.
    await setRole('viewer');
    const mine = newItem({ id: 'f_a5mine', name: 'Mine.txt' });
    await carol.ops([{ c: 'items', id: mine.id, op: 'put', v: mine }]);
    assert.equal(reason(await carol.ops([patchOf(s, 'f_a5mine', { sharedWith: [{ userId: bobId, role: 'editor' }] })])), undefined);
    assert.equal(reason(await carol.ops([{ c: 'items', id: 'f_a5mine', op: 'del' }])), undefined);
  });

  test('S12: grouped failed sign-ins over several accounts are for admins only', async () => {
    const x = client(s.base);
    const fail = (email) => x.login(email, 'wrong-password');
    assert.equal((await fail('gus@evil.com')).status, 401);
    const gus = client(s.base); await gus.login('gus@evil.com');
    const seen = async (c) => (await c.state()).audit.filter((e) => e.action === 'Sign-in failed');
    // One account: its owner sees the attempt.
    assert.equal((await seen(gus)).length, 1);
    for (const e of ['ceo@acme.ph', 'ann@acme.ph', 'bob@acme.ph', 'gus@evil.com']) assert.equal((await fail(e)).status, 401); // eslint-disable-line no-await-in-loop
    const mine = await seen(gus);
    assert.doesNotMatch(JSON.stringify(mine), /ann@acme|bob@acme/);
    // Admins see the whole group, with every account tried.
    const all = (await seen(adm)).filter((e) => /accounts:/.test(e.details || ''));
    assert.equal(all.length, 1);
    assert.match(all[0].details, /gus@evil\.com, ann@acme\.ph, bob@acme\.ph/);
    assert.equal(all[0].actorId, null);
    assert.doesNotMatch(JSON.stringify(await seen(ann)), /gus@evil|bob@acme/);
  });
});
