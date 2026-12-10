// Batch 4 (server): old version contents don't outlive their file, share-link tokens are never reused, who changed
// a file is the server's to say, presentation media needs proof of possession, public folder links don't name
// anyone, failed sign-ins can't flood the activity log, and invitations can be sent again.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { startFakeSmtp, decode } from './smtpFake.js';
import { hashValue } from '../../src/data/sync/core.js';

const mediaIdOf = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32);

describe('batch 4: workspace', () => {
  let s; let dataDir; let ann; let bo; let cy; let annId; let boId;
  before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-b4-'));
    s = await startServer(dataDir);
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    boId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    await addUser(s.app, { name: 'Cy', email: 'cy@example.com' });
    ann = client(s.base); bo = client(s.base); cy = client(s.base);
    await ann.login('ann@example.com'); await bo.login('bo@example.com'); await cy.login('cy@example.com');
  });
  after(() => s.close());

  test('S12: deleting a file for good deletes its version contents; a new file with its id gets none of them', async () => {
    const id = 'f_b4_secret';
    const it = { ...newItem({ id, name: 'Secret.docx' }), ext: 'docx', html: '<p>now</p>' };
    assert.deepEqual((await ann.ops([{ c: 'items', id, op: 'put', v: it }])).data.rejected, []);
    const versions = [{ id: 'v_s1', no: 1, at: 1, size: 5, html: '<p>old secret</p>', content: null }];
    assert.deepEqual((await ann.ops([{ c: 'items', id, op: 'patch', set: { versions, version: 2 }, base: { versions: hashValue([]), version: hashValue(1) } }])).data.rejected, []);
    assert.deepEqual(s.app.ws.versionContent(id, 'v_s1'), { html: '<p>old secret</p>' });
    assert.deepEqual((await ann.ops([{ c: 'items', id, op: 'del' }])).data.rejected, []);
    assert.equal(s.app.ws.versionContent(id, 'v_s1'), null, 'gone with the file, not left for the 6-hourly sweep');
    // Someone else takes the id, claiming the old version is stored: they get nothing of it.
    const again = { ...newItem({ id, name: 'Mine.docx' }), ext: 'docx', version: 2, versions: [{ id: 'v_s1', no: 1, at: 1, size: 5, stored: true }] };
    assert.deepEqual((await bo.ops([{ c: 'items', id, op: 'put', v: again }])).data.rejected, []);
    const got = await bo.get(`/api/items/${id}/versions/v_s1`);
    assert.equal(got.status, 200);
    assert.deepEqual(got.data, {});
  });

  test('S12: version contents left from before (a row under a reused id) are replaced, never handed out', async () => {
    const id = 'f_b4_stale';
    s.app.db.putVersionData(id, 'v_x', { html: '<p>left behind</p>' });
    const v = { ...newItem({ id, name: 'New.docx' }), ext: 'docx', versions: [{ id: 'v_x', no: 1, html: '<p>mine</p>' }] };
    assert.deepEqual((await bo.ops([{ c: 'items', id, op: 'put', v }])).data.rejected, []);
    assert.deepEqual(s.app.ws.versionContent(id, 'v_x'), { html: '<p>mine</p>' });
    const v2 = { ...newItem({ id: 'f_b4_stale2', name: 'Other.docx' }), ext: 'docx', versions: [{ id: 'v_y', no: 1, stored: true }] };
    s.app.db.putVersionData('f_b4_stale2', 'v_y', { html: '<p>someone else’s</p>' });
    await bo.ops([{ c: 'items', id: 'f_b4_stale2', op: 'put', v: v2 }]);
    assert.equal(s.app.ws.versionContent('f_b4_stale2', 'v_y'), null);
  });

  test('S16: a share-link token taken off one item never opens another (also after a restart)', async () => {
    const tok = 'b4_token_aaaaaaaaaaaaaaaa';
    const a = { ...newItem({ id: 'f_b4_link1', name: 'One.txt' }), link: { enabled: true, access: 'anyone', role: 'viewer', token: tok } };
    await ann.ops([{ c: 'items', id: a.id, op: 'put', v: a }]);
    assert.equal(s.app.ws.items[a.id].link.token, tok);
    const cur = s.app.ws.items[a.id];
    assert.deepEqual((await ann.ops([{ c: 'items', id: a.id, op: 'patch', set: { link: null }, base: { link: hashValue(cur.link) } }])).data.rejected, []);
    assert.equal((await client(s.base).get(`/api/links/${tok}`)).status, 404);
    // Bo (or Ann) puts the same token on another item: the server gives it a fresh one.
    const b = { ...newItem({ id: 'f_b4_link2', name: 'Two.txt' }), link: { enabled: true, access: 'anyone', role: 'viewer', token: tok } };
    assert.deepEqual((await bo.ops([{ c: 'items', id: b.id, op: 'put', v: b }])).data.rejected, []);
    assert.notEqual(s.app.ws.items[b.id].link.token, tok);
    // ...and on the original item again too (old recipients don't get it back).
    const now = s.app.ws.items[a.id];
    await ann.ops([{ c: 'items', id: a.id, op: 'patch', set: { link: { enabled: true, access: 'anyone', role: 'viewer', token: tok } }, base: { link: hashValue(now.link) } }]);
    assert.notEqual(s.app.ws.items[a.id].link.token, tok);
    assert.equal((await client(s.base).get(`/api/links/${tok}`)).status, 404);
    // An item's own live token stays when the link is edited.
    const live = s.app.ws.items[a.id].link;
    await ann.ops([{ c: 'items', id: a.id, op: 'patch', set: { link: { ...live, role: 'commenter' } }, base: { link: hashValue(live) } }]);
    assert.equal(s.app.ws.items[a.id].link.token, live.token);
    // Remembered across restarts.
    await s.close();
    s = await startServer(dataDir);
    assert.ok(s.app.ws.retired.has(tok));
    ann = client(s.base); bo = client(s.base); cy = client(s.base);
    await ann.login('ann@example.com'); await bo.login('bo@example.com'); await cy.login('cy@example.com');
    const c = { ...newItem({ id: 'f_b4_link3', name: 'Three.txt' }), link: { enabled: true, access: 'anyone', role: 'viewer', token: tok } };
    await cy.ops([{ c: 'items', id: c.id, op: 'put', v: c }]);
    assert.notEqual(s.app.ws.items[c.id].link.token, tok);
  });

  test('S17: who changed a file (and wrote each version) is set by the server', async () => {
    const id = 'f_b4_by';
    const v = { ...newItem({ id, name: 'By.docx', sharedWith: [{ userId: boId, role: 'editor' }] }), ext: 'docx', html: '<p>a</p>', modifiedBy: boId, versions: [{ id: 'v_fake', no: 0, by: boId }] };
    await ann.ops([{ c: 'items', id, op: 'put', v }]);
    assert.equal(s.app.ws.items[id].modifiedBy, annId);
    assert.equal(s.app.ws.items[id].versions[0].by, annId);
    // Bo edits, claiming Ann did; the new version claims Bo wrote Ann's text.
    let cur = s.app.ws.items[id];
    const versions = [{ id: 'v_b1', no: 1, at: 1, by: boId, html: '<p>a</p>' }, ...cur.versions];
    const r = await bo.ops([{ c: 'items', id, op: 'patch', set: { html: '<p>b</p>', modifiedBy: annId, versions, version: 2 }, base: { html: hashValue(cur.html), versions: hashValue(cur.versions), version: hashValue(cur.version) } }]);
    assert.deepEqual(r.data.rejected, []);
    cur = s.app.ws.items[id];
    assert.equal(cur.modifiedBy, boId);
    assert.equal(cur.versions.find((x) => x.id === 'v_b1').by, annId, 'the old text was Ann’s');
    // An earlier version's author can't be rewritten (by its owner either).
    const forged = cur.versions.map((x) => (x.id === 'v_b1' ? { ...x, by: 'someone' } : x));
    await ann.ops([{ c: 'items', id, op: 'patch', set: { versions: forged }, base: { versions: hashValue(cur.versions) } }]);
    assert.equal(s.app.ws.items[id].versions.find((x) => x.id === 'v_b1').by, annId);
  });

  test('S18: naming someone else’s media id in a deck (or a live room) doesn’t open it', async () => {
    const bytes = new TextEncoder().encode('ann’s private picture b4');
    const mid = mediaIdOf(bytes);
    assert.equal((await ann.put(`/api/media/${mid}`, bytes, 'image/png')).status, 200);
    const deck = { slides: [{ id: 's1', shapes: [{ id: 'p', kind: 'image', src: `wdmedia:${mid}` }] }] };
    // Ann's own deck: fine.
    const mine = { ...newItem({ id: 'f_b4_deck_ann', name: 'Ann.pptx' }), ext: 'pptx', deck };
    assert.deepEqual((await ann.ops([{ c: 'items', id: mine.id, op: 'put', v: mine }])).data.rejected, []);
    // Cy's deck naming it: refused; Cy can't read it.
    const theirs = { ...newItem({ id: 'f_b4_deck_cy', name: 'Cy.pptx' }), ext: 'pptx', deck };
    const r = await cy.ops([{ c: 'items', id: theirs.id, op: 'put', v: theirs }]);
    assert.equal(r.data.rejected.length, 1);
    assert.match(r.data.rejected[0].reason, /media/);
    assert.equal((await cy.get(`/api/media/${mid}`)).status, 404);
    // ...nor by editing it into an existing deck of theirs.
    const empty = { ...newItem({ id: 'f_b4_deck_cy2', name: 'Cy2.pptx' }), ext: 'pptx', deck: { slides: [{ id: 's1', shapes: [] }] } };
    await cy.ops([{ c: 'items', id: empty.id, op: 'put', v: empty }]);
    const cur = s.app.ws.items[empty.id];
    const p = await cy.ops([{ c: 'items', id: empty.id, op: 'patch', set: { deck }, base: { deck: hashValue(cur.deck) } }]);
    assert.equal(p.data.rejected.length, 1);
    assert.equal((await cy.get(`/api/media/${mid}`)).status, 404);
    // ...nor through a live room of their own.
    const cyLive = await liveStream(s.base, cy);
    try {
      const j = await cy.post(`/api/rooms/${empty.id}/join`, { conn: cyLive.connId, cid: 'x', kind: 'deck' });
      assert.equal(j.status, 200, JSON.stringify(j.data));
      const o = await cy.post(`/api/rooms/${empty.id}/ops`, { conn: cyLive.connId, cid: 'x', base: j.data.seq, ops: [{ t: 'addShape', sl: 's1', id: 'pic', shape: { kind: 'image', src: `wdmedia:${mid}` } }] });
      assert.equal(o.status, 403);
      assert.equal((await cy.get(`/api/media/${mid}`)).status, 404);
    } finally { cyLive.close(); }
    // Proving possession (sending the bytes) is enough; so is seeing a deck that uses it.
    assert.equal((await cy.put(`/api/media/${mid}`, bytes, 'image/png')).status, 200);
    assert.deepEqual((await cy.ops([{ c: 'items', id: theirs.id, op: 'put', v: theirs }])).data.rejected, []);
    const shared = { ...newItem({ id: 'f_b4_deck_bo', name: 'Bo.pptx' }), ext: 'pptx', deck };
    const annDeck = s.app.ws.items[mine.id];
    await ann.ops([{ c: 'items', id: mine.id, op: 'patch', set: { sharedWith: [{ userId: boId, role: 'viewer' }] }, base: { sharedWith: hashValue(annDeck.sharedWith) } }]);
    assert.deepEqual((await bo.ops([{ c: 'items', id: shared.id, op: 'put', v: shared }])).data.rejected, []);
  });

  test('S18: a deleted deck’s old versions don’t vouch for a new file given its id', async () => {
    const bytes = new TextEncoder().encode('picture only in an old version b4');
    const mid = mediaIdOf(bytes);
    assert.equal((await ann.put(`/api/media/${mid}`, bytes, 'image/png')).status, 200);
    const id = 'f_b4_vdeck';
    const v = { ...newItem({ id, name: 'V.pptx' }), ext: 'pptx', deck: { slides: [] }, versions: [{ id: 'v_d1', no: 1, deck: { slides: [{ id: 's', shapes: [{ src: `wdmedia:${mid}` }] }] } }] };
    assert.deepEqual((await ann.ops([{ c: 'items', id, op: 'put', v }])).data.rejected, []);
    await ann.ops([{ c: 'items', id, op: 'del' }]);
    const again = { ...newItem({ id, name: 'Cy.pptx' }), ext: 'pptx', deck: { slides: [] } };
    await cy.ops([{ c: 'items', id, op: 'put', v: again }]);
    assert.equal((await cy.get(`/api/media/${mid}`)).status, 404);
  });

  test('S20: a public folder link doesn’t tell anonymous visitors who owns, changed or sent the files', async () => {
    const tok = 'b4_public_folder_tok_123';
    const folder = { ...newItem({ id: 'd_b4_pub', type: 'folder', name: 'Inbox' }), link: { enabled: true, access: 'anyone', role: 'viewer', token: tok } };
    const file = { ...newItem({ id: 'f_b4_pubfile', parentId: 'd_b4_pub', name: 'Invoice.txt' }), uploadedBy: { name: 'Jane Outsider', email: 'jane@outside.example', requestId: 'fr_x' } };
    await ann.ops([{ c: 'items', id: folder.id, op: 'put', v: folder }, { c: 'items', id: file.id, op: 'put', v: file }]);
    const anon = await client(s.base).get(`/api/links/${tok}`);
    assert.equal(anon.status, 200);
    const f = anon.data.state.items[file.id];
    assert.equal(f.ownerId, undefined);
    assert.equal(f.modifiedBy, undefined);
    assert.deepEqual(f.uploadedBy, { name: '', email: '', requestId: null });
    assert.doesNotMatch(JSON.stringify(anon.data), /jane@outside|Jane Outsider/);
    assert.equal(anon.data.state.items[folder.id].ownerId, annId, 'the page still says who shared the link');
    // Someone signed in still sees them.
    const signed = await bo.get(`/api/links/${tok}`);
    assert.equal(signed.data.state.items[file.id].uploadedBy.email, 'jane@outside.example');
  });

  test('S14b: failed sign-ins share one activity entry per account and address every 15 minutes', async () => {
    const before = s.app.ws.lists.get('audit').map.size;
    const anon = client(s.base);
    for (let i = 0; i < 5; i++) assert.equal((await anon.login('bo@example.com', `wrong-${i}`)).status, 401);
    const entries = [...s.app.ws.lists.get('audit').map.values()].map((e) => e.v).filter((e) => e.action === 'Sign-in failed' && e.actorId === boId);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].count, 5);
    assert.match(entries[0].details, /Wrong password \(5 attempts\)/);
    assert.equal(s.app.ws.lists.get('audit').map.size, before + 1);
  });
});

describe('batch 4: resend invitation (D11)', () => {
  let smtp; let s; let ada; let bo; let guestId;
  const env = () => ({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_FROM: 'WorkDrive <drive@example.com>', SMTP_SECURE: 'none', PUBLIC_URL: 'https://drive.example.com/' });
  before(async () => {
    smtp = await startFakeSmtp({ mode: 'none' });
    s = await startServer(undefined, { mailEnv: env(), quiet: true, backupHour: 'off' });
    await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    guestId = await addUser(s.app, { name: 'Gus', email: 'gus@partner.example', role: 'Guest' });
    ada = client(s.base); bo = client(s.base);
    await ada.login('ada@example.com'); await bo.login('bo@example.com');
  });
  after(async () => { await s.close(); await smtp.close(); });

  test('an admin can email someone a fresh link to choose a password', async () => {
    const r = await ada.post(`/api/admin/users/${guestId}/welcome`);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.welcomeEmail, true);
    await until(() => smtp.messages.some((m) => m.to.includes('gus@partner.example')));
    const m = decode(smtp.messages.find((x) => x.to.includes('gus@partner.example')));
    assert.match(m.text, /reset-password#/);
    assert.ok([...s.app.ws.lists.get('audit').map.values()].some((e) => e.v.action === 'Invitation re-sent'));
    assert.equal((await bo.post(`/api/admin/users/${guestId}/welcome`)).status, 403, 'admins only');
    assert.equal((await ada.post('/api/admin/users/nobody/welcome')).status, 404);
  });

  test('refused when email isn’t set up', async () => {
    const s2 = await startServer(undefined, { mailEnv: {}, quiet: true, backupHour: 'off' });
    try {
      await addUser(s2.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
      const g = await addUser(s2.app, { name: 'Gus', email: 'gus@partner.example', role: 'Guest' });
      const a = client(s2.base);
      await a.login('ada@example.com');
      const r = await a.post(`/api/admin/users/${g}/welcome`);
      assert.equal(r.status, 409);
      assert.equal(r.data.code, 'mail_off');
    } finally { await s2.close(); }
  });
});
