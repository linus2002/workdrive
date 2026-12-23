// Audit 7, batch A (govern): the server records security events in the activity log itself (S1); outside guests can't
// add people to a team folder or hold its Organizer/Admin roles (S5 = D2); offboarding never hands files or a team
// folder's Admin role to an outside guest (D1).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { hashValue } from '../../src/data/sync/core.js';
import { startServer, addUser, client, newItem } from './helpers.js';

const reason = (r) => r.data?.rejected?.[0]?.reason;
const patch = (c, id, cur, set) => ({ c, id, op: 'patch', set, unset: [], base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(cur[k])])) });

describe('batch A7 govern (server)', () => {
  let s; let ann; let bob; let gus; let annId; let bobId; let gusId; let halId; let catId;
  const ws = () => s.app.ws;
  const team = (id) => ws().lists.get('teams').map.get(id)?.v;
  const auditIds = () => new Set(ws().lists.get('audit').map.keys());
  const newAudit = (since) => [...ws().lists.get('audit').map.values()].map((e) => e.v).filter((e) => !since.has(e.id));
  const itemOp = async (c, id, set) => c.ops([patch('items', id, ws().items[id], set)]);
  const orgOp = async (c, set) => c.ops([patch('org', 'org', ws().org, set)]);
  const userOp = async (c, id, set) => { const u = ws().users().find((x) => x.id === id); return c.ops([patch('users', id, u, set)]); };
  const teamOp = async (c, id, set) => c.ops([patch('teams', id, team(id), set)]);

  before(async () => {
    s = await startServer(undefined, { quiet: true, backupHour: 'off' });
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@corp.com', role: 'Admin' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@corp.com' });
    catId = await addUser(s.app, { name: 'Cat', email: 'cat@corp.com' });
    gusId = await addUser(s.app, { name: 'Gus', email: 'gus@out.test', role: 'Guest' });
    halId = await addUser(s.app, { name: 'Hal', email: 'hal@other.test', role: 'Guest' });
    ann = client(s.base); bob = client(s.base); gus = client(s.base);
    await ann.login('ann@corp.com'); await bob.login('bob@corp.com'); await gus.login('gus@out.test');
  });
  after(() => s.close());

  describe('S1: the server writes security events itself', () => {
    test('a member sharing with an outside guest, publishing a link and deleting for good is recorded (no browser entries)', async () => {
      const since = auditIds();
      assert.equal(reason(await bob.ops([{ c: 'items', id: 'f_sec', op: 'put', v: newItem({ id: 'f_sec', name: 'Salaries.xlsx' }) }])), undefined);
      assert.equal(reason(await itemOp(bob, 'f_sec', { sharedWith: [{ userId: gusId, role: 'editor' }] })), undefined);
      assert.equal(reason(await itemOp(bob, 'f_sec', { link: { enabled: true, access: 'anyone', role: 'viewer', token: crypto.randomBytes(16).toString('hex') } })), undefined);
      assert.equal(reason(await itemOp(bob, 'f_sec', { sharedWith: [{ userId: gusId, role: 'viewer' }] })), undefined);
      assert.equal(reason(await itemOp(bob, 'f_sec', { link: { ...ws().items.f_sec.link, access: 'org' } })), undefined);
      assert.equal(reason(await itemOp(bob, 'f_sec', { link: { ...ws().items.f_sec.link, enabled: false } })), undefined);
      assert.equal(reason(await itemOp(bob, 'f_sec', { sharedWith: [] })), undefined);
      assert.equal(reason(await itemOp(bob, 'f_sec', { trashed: true })), undefined);
      assert.equal(reason(await bob.ops([{ c: 'items', id: 'f_sec', op: 'del' }])), undefined);
      const got = newAudit(since).sort((a, b) => a.at - b.at || 0);
      const by = (action) => got.filter((e) => e.action === action);
      assert.equal(by('File shared').length, 1);
      const shared = by('File shared')[0];
      assert.equal(shared.actorId, bobId);
      assert.equal(shared.target, 'Salaries.xlsx');
      assert.equal(shared.itemId, 'f_sec');
      assert.match(shared.details, /gus@out\.test> \(editor\)/);
      assert.match(shared.details, /Includes outside guests/);
      assert.equal(shared.client, undefined, 'written by the server');
      assert.match(by('Permission changed')[0].details, /gus@out\.test> → viewer/);
      assert.equal(by('Link created')[0].details, 'Anyone with the link');
      assert.equal(by('Link changed')[0].details, 'Organization');
      assert.equal(by('Link turned off').length, 1);
      assert.match(by('Share removed')[0].details, /gus@out\.test/);
      assert.equal(by('Permanently deleted').length, 1);
      assert.equal(by('Permanently deleted')[0].target, 'Salaries.xlsx');
      // The admin sees all of it; so does Bob (his own actions).
      const adminSees = new Set((await ann.state()).audit.map((e) => e.id));
      for (const e of got) assert.ok(adminSees.has(e.id), e.action);
    });

    test('an admin releasing a hold, changing policies, promoting someone and deleting held evidence is recorded', async () => {
      await ann.ops([{ c: 'items', id: 'f_ev', op: 'put', v: newItem({ id: 'f_ev', name: 'evidence.txt' }) }]);
      let since = auditIds();
      assert.equal(reason(await orgOp(ann, { legalHolds: [{ id: 'h1', name: 'Case 1', itemIds: ['f_ev'], spaces: [], active: true, createdAt: Date.now() }] })), undefined);
      assert.deepEqual(newAudit(since).map((e) => [e.action, e.target, e.details]), [['Legal hold placed', 'Case 1', '1 location(s)']]);
      since = auditIds();
      assert.equal(reason(await orgOp(ann, { legalHolds: [] })), undefined);
      assert.equal(reason(await orgOp(ann, { policies: { ...ws().org.policies, publicLinks: !ws().org.policies.publicLinks, twoFactor: false } })), undefined);
      assert.equal(reason(await userOp(ann, bobId, { role: 'Admin' })), undefined);
      assert.equal(reason(await ann.ops([{ c: 'items', id: 'f_ev', op: 'del' }])), undefined);
      const got = newAudit(since);
      const actions = got.map((e) => e.action).sort();
      assert.deepEqual(actions, ['Legal hold released', 'Organization settings updated', 'Permanently deleted', 'User updated']);
      assert.match(got.find((e) => e.action === 'Organization settings updated').details, /publicLinks: /);
      const u = got.find((e) => e.action === 'User updated');
      assert.equal(u.target, 'Bob');
      assert.match(u.details, /role: Member → Admin/);
      assert.ok(got.every((e) => e.actorId === annId));
      await userOp(ann, bobId, { role: 'Member' });
    });

    test('a browser’s own copy of a server-recorded action isn’t kept (no duplicates); other browser entries still are', async () => {
      const r = await bob.ops([
        { c: 'audit', id: 'a_dup1', op: 'put', pos: 'front', v: { id: 'a_dup1', action: 'File shared', target: 'Made up', at: Date.now() } },
        { c: 'audit', id: 'a_dup2', op: 'put', pos: 'front', v: { id: 'a_dup2', action: 'File downloaded', target: 'x', at: Date.now() } },
      ]);
      assert.deepEqual(r.data.rejected, [], 'an older app isn’t shown an error');
      assert.equal(ws().lists.get('audit').map.get('a_dup1'), undefined);
      assert.ok(ws().lists.get('audit').map.get('a_dup2'));
    });

    test('team membership changes are recorded, and removing a user', async () => {
      let since = auditIds();
      await ann.ops([{ c: 'teams', id: 't_audit', op: 'put', v: { id: 't_audit', name: 'Audit Team', members: [{ userId: annId, role: 'Admin' }, { userId: bobId, role: 'Editor' }] } }]);
      assert.deepEqual(newAudit(since).map((e) => [e.action, e.teamId]), [['Member added', 't_audit']]);
      since = auditIds();
      await teamOp(ann, 't_audit', { members: [{ userId: annId, role: 'Admin' }, { userId: bobId, role: 'Organizer' }, { userId: gusId, role: 'Viewer' }] });
      const got = newAudit(since);
      assert.deepEqual(got.map((e) => e.action).sort(), ['Member added', 'Permission changed']);
      assert.match(got.find((e) => e.action === 'Member added').details, /Includes outside guests/);
      since = auditIds();
      await teamOp(ann, 't_audit', { members: [{ userId: annId, role: 'Admin' }, { userId: bobId, role: 'Organizer' }] });
      assert.deepEqual(newAudit(since).map((e) => e.action), ['Member removed']);
      const tmp = await addUser(s.app, { name: 'Tim', email: 'tim@corp.com' });
      since = auditIds();
      await ann.ops([{ c: 'users', id: tmp, op: 'del' }]);
      assert.deepEqual(newAudit(since).map((e) => [e.action, e.details]), [['User removed', 'tim@corp.com']]);
    });

    test('a storage limit change reads as sizes, without internal fields', async () => {
      const since = auditIds();
      assert.equal(reason(await orgOp(ann, { quota: 100 * 1024 ** 3, quotaSetByAdmin: true })), undefined);
      const got = newAudit(since).filter((e) => e.action === 'Organization settings updated');
      assert.equal(got.length, 1);
      assert.equal(got[0].details, 'Organization storage limit: No limit → 100 GB');
    });
  });

  describe('S5 / D2: guests and team folders', () => {
    test('a guest Organizer can’t add outsiders or promote them; guests can’t be given Organizer or Admin', async () => {
      await ann.ops([{ c: 'teams', id: 't_px', op: 'put', v: { id: 't_px', name: 'Project X', members: [{ userId: annId, role: 'Admin' }, { userId: gusId, role: 'Viewer' }] } }]);
      // Giving a guest a role that adds people is refused, by anyone.
      assert.match(reason(await teamOp(ann, 't_px', { members: [{ userId: annId, role: 'Admin' }, { userId: gusId, role: 'Organizer' }] })), /Editors or Viewers/);
      assert.match(reason(await ann.ops([{ c: 'teams', id: 't_bad', op: 'put', v: { id: 't_bad', name: 'Bad', members: [{ userId: annId, role: 'Admin' }, { userId: halId, role: 'admin' }] } }])), /Editors or Viewers/);
      // A guest who was made Organizer before this rule (stored data) still can't add or promote anyone.
      const l = ws().lists.get('teams'); const e = l.map.get('t_px');
      l.map = new Map(l.map).set('t_px', { ...e, v: { ...e.v, members: [{ userId: annId, role: 'Admin' }, { userId: gusId, role: 'Organizer' }] } });
      ws().arrays.delete('teams');
      assert.match(reason(await teamOp(gus, 't_px', { members: [...team('t_px').members, { userId: halId, role: 'Editor' }] })), /Guests can’t share/);
      assert.match(reason(await teamOp(gus, 't_px', { name: 'Renamed' })), /can’t change this/);
      assert.ok(reason(await gus.ops([{ c: 'teams', id: 't_px', op: 'del', withItems: true }])));
      assert.deepEqual(team('t_px').members.map((m) => m.userId), [annId, gusId]);
      // Leaving is allowed.
      assert.equal(reason(await teamOp(gus, 't_px', { members: [{ userId: annId, role: 'Admin' }] })), undefined);
      assert.deepEqual(team('t_px').members.map((m) => m.userId), [annId]);
    });

    test('a member made a Guest loses their team Admin and Organizer roles (becomes Editor)', async () => {
      await ann.ops([{ c: 'teams', id: 't_cat', op: 'put', v: { id: 't_cat', name: 'Cat Team', members: [{ userId: annId, role: 'Admin' }, { userId: catId, role: 'Admin' }] } }]);
      await ann.ops([{ c: 'teams', id: 't_cat2', op: 'put', v: { id: 't_cat2', name: 'Cat Team 2', members: [{ userId: annId, role: 'Admin' }, { userId: catId, role: 'organizer' }] } }]);
      const since = auditIds();
      assert.equal(reason(await userOp(ann, catId, { role: 'Guest' })), undefined);
      assert.equal(team('t_cat').members.find((m) => m.userId === catId).role, 'Editor');
      assert.equal(team('t_cat2').members.find((m) => m.userId === catId).role, 'Editor');
      assert.equal(newAudit(since).filter((e) => e.action === 'Permission changed').length, 2);
      await userOp(ann, catId, { role: 'Member' });
    });
  });

  describe('D1: offboarding never hands things to an outside guest', () => {
    test('transfer to a guest is refused; so is a guest heir when removing an account', async () => {
      const leaver = await addUser(s.app, { name: 'Lee', email: 'lee@corp.com' });
      const lee = client(s.base); await lee.login('lee@corp.com');
      await lee.ops([{ c: 'items', id: 'f_lee', op: 'put', v: newItem({ id: 'f_lee', name: 'lee.txt' }) }]);
      assert.match(reason(await ann.ops([{ c: 'users', id: leaver, op: 'transfer', to: gusId }])), /Choose an active person/);
      assert.equal(ws().items.f_lee.ownerId, leaver);
      assert.match(reason(await ann.ops([{ c: 'users', id: leaver, op: 'del', transferTo: gusId }])), /Choose an active person/);
      assert.ok(ws().userRows.has(leaver), 'not removed');
      // To a colleague it works, with one 'Files transferred' entry (no entry per item).
      const since = auditIds();
      assert.equal(reason(await ann.ops([{ c: 'users', id: leaver, op: 'transfer', to: bobId }])), undefined);
      assert.equal(ws().items.f_lee.ownerId, bobId);
      assert.deepEqual(newAudit(since).map((e) => e.action), ['Files transferred']);
    });
  });
});
