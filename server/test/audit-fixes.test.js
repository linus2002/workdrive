// Regression tests for permission and policy gaps found in a server audit: file requests, signature requests,
// data protection (DLP), allowed sharing domains, and link-password digests.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';
import { verifyLinkSecret } from '../lib/auth.js';

const reason = (r) => r.data.rejected?.[0]?.reason;
const listOf = (s, c, id) => s.app.ws.lists.get(c).map.get(id)?.v;
const patchList = (cl, s, c, id, set) => {
  const cur = listOf(s, c, id);
  return cl.ops([{ c, id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(cur[k])])) }]);
};

describe('file requests', () => {
  let s; let V; let M; let vid;
  before(async () => {
    s = await startServer();
    vid = await addUser(s.app, { name: 'Victim', email: 'v@acme.ph' });
    await addUser(s.app, { name: 'Mallory', email: 'm@acme.ph' });
    V = client(s.base); await V.login('v@acme.ph');
    M = client(s.base); await M.login('m@acme.ph');
    await V.ops([{ c: 'items', id: 'd_vprivate', op: 'put', v: newItem({ id: 'd_vprivate', type: 'folder', name: 'Private' }) }]);
    await M.ops([{ c: 'items', id: 'd_mine', op: 'put', v: newItem({ id: 'd_mine', type: 'folder', name: 'Mine' }) }]);
    await M.ops([{ c: 'items', id: 'd_mine2', op: 'put', v: newItem({ id: 'd_mine2', type: 'folder', name: 'Mine too' }) }]);
  });
  after(() => s.close());

  test('a request can’t be made for, or moved to, someone else’s folder, nor handed to someone else', async () => {
    const put = (id, v) => M.ops([{ c: 'fileRequests', id, op: 'put', v: { id, title: 't', enabled: true, uploads: [], ...v } }]);
    assert.equal(reason(await put('fr_direct_0123456789abcdefghij', { folderId: 'd_vprivate' })), 'You can’t add this');
    assert.equal(reason(await put('fr_evil_0123456789abcdefghij', { folderId: 'd_mine' })), undefined);
    assert.match(reason(await patchList(M, s, 'fileRequests', 'fr_evil_0123456789abcdefghij', { createdBy: vid })), /who made this request/);
    assert.match(reason(await patchList(M, s, 'fileRequests', 'fr_evil_0123456789abcdefghij', { folderId: 'd_vprivate' })), /add files to that folder/);
    assert.match(reason(await patchList(M, s, 'fileRequests', 'fr_evil_0123456789abcdefghij', { createdBy: vid, folderId: 'd_vprivate' })), /who made this request/);
    const r = listOf(s, 'fileRequests', 'fr_evil_0123456789abcdefghij');
    assert.equal(r.folderId, 'd_mine');
    assert.notEqual(r.createdBy, vid);
    // Their own folders are fine.
    assert.equal(reason(await patchList(M, s, 'fileRequests', 'fr_evil_0123456789abcdefghij', { folderId: 'd_mine2', title: 'Renamed' })), undefined);
    assert.equal(listOf(s, 'fileRequests', 'fr_evil_0123456789abcdefghij').folderId, 'd_mine2');
    // Nothing an outsider sends ends up in the victim's folder.
    const anon = client(s.base);
    await anon.req('POST', '/api/requests/fr_evil_0123456789abcdefghij/files?name=x.txt', new Uint8Array([1, 2, 3]), { 'content-type': 'application/octet-stream' });
    assert.equal(Object.values(s.app.ws.items).filter((i) => i.parentId === 'd_vprivate').length, 0);
  });

  test('a request password digest is checked like a link password’s (no slow-hash denial of service)', async () => {
    const put = (id, secretHash) => M.ops([{ c: 'fileRequests', id, op: 'put', v: { id, title: 't', folderId: 'd_mine', enabled: true, uploads: [], secretHash } }]);
    assert.match(reason(await put('fr_slow_0123456789abcdefghij', { alg: 'pbkdf2-sha256', salt: 'AAAA', hash: 'AAAA', iter: 2000000000 })), /Invalid request password/);
    assert.equal(listOf(s, 'fileRequests', 'fr_slow_0123456789abcdefghij'), undefined);
    assert.match(reason(await put('fr_odd_0123456789abcdefghij', { alg: 'md5', salt: 'AAAA', hash: 'AAAA', iter: 150000 })), /Invalid request password/);
    const { hashSecret } = await import('../../src/data/storage/secrets.js');
    assert.equal(reason(await put('fr_ok_0123456789abcdefghij', await hashSecret('let me in'))), undefined);
    assert.match(reason(await patchList(M, s, 'fileRequests', 'fr_ok_0123456789abcdefghij', { secretHash: { alg: 'pbkdf2-sha256', salt: 'AAAA', hash: 'AAAA', iter: 2000000000 } })), /Invalid request password/);
  });

  test('verifyLinkSecret refuses out-of-range parameters without hashing', async () => {
    const t0 = Date.now();
    assert.equal(await verifyLinkSecret('x', { alg: 'pbkdf2-sha256', salt: 'AAAA', hash: 'AAAA', iter: 2000000000 }), false);
    assert.equal(await verifyLinkSecret('x', { alg: 'pbkdf2-sha256', salt: 'AAAA', hash: 'AAAA', iter: 1.5 }), false);
    assert.equal(await verifyLinkSecret('x', { alg: 'pbkdf2-sha256', salt: 'AAAA', hash: 'A'.repeat(400), iter: 150000 }), false);
    assert.ok(Date.now() - t0 < 1000);
    const { hashSecret } = await import('../../src/data/storage/secrets.js');
    assert.equal(await verifyLinkSecret('pw', await hashSecret('pw')), true);
  });
});

describe('signature requests', () => {
  let s; let O; let A; let a; let b;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'O', email: 'o@acme.ph' });
    a = await addUser(s.app, { name: 'A', email: 'a@acme.ph' });
    b = await addUser(s.app, { name: 'B', email: 'b@acme.ph' });
    O = client(s.base); await O.login('o@acme.ph');
    A = client(s.base); await A.login('a@acme.ph');
    const it = newItem({ id: 'f_contract', name: 'c.pdf', sharedWith: [{ userId: a, role: 'viewer' }, { userId: b, role: 'viewer' }] });
    await O.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    await A.ops([{ c: 'items', id: 'f_acopy', op: 'put', v: newItem({ id: 'f_acopy', name: 'c (signed).pdf' }) }]);
  });
  after(() => s.close());

  const newReq = (id) => O.ops([{ c: 'signRequests', id, op: 'put', v: { id, itemId: 'f_contract', title: 'Sign', signers: [{ id: 's1', userId: a, email: 'a@acme.ph', status: 'sent' }, { id: 's2', userId: b, email: 'b@acme.ph', status: 'sent' }], fields: [], events: [] } }]);
  const sign = (id) => listOf(s, 'signRequests', id).signers.map((x) => (x.id === 's1' ? { ...x, status: 'signed', signedAt: Date.now() } : x));

  test('one signer can’t mark the request completed while others haven’t signed', async () => {
    await newReq('sr1');
    const r = await patchList(A, s, 'signRequests', 'sr1', { signers: sign('sr1'), status: 'signed', completedAt: Date.now() });
    assert.equal(reason(r), undefined);
    const now = listOf(s, 'signRequests', 'sr1');
    assert.equal(now.status, 'viewed', 'the status follows from the signatures');
    assert.equal(now.completedAt, null);
    // Can't attach a "signed copy" before everyone has signed.
    assert.equal(reason(await patchList(A, s, 'signRequests', 'sr1', { signedFileId: 'f_acopy' })), 'Invalid change');
    // Can't sign again or turn the signature back.
    const back = listOf(s, 'signRequests', 'sr1').signers.map((x) => (x.id === 's1' ? { ...x, status: 'sent' } : x));
    assert.equal(reason(await patchList(A, s, 'signRequests', 'sr1', { signers: back })), 'Invalid change');
  });

  test('status is recomputed even when the browser sends none, and the signed copy goes on only once it is complete', async () => {
    await newReq('sr2');
    await patchList(A, s, 'signRequests', 'sr2', { status: 'cancelled' }).then((r) => assert.match(reason(r), /sender/));
    // The other signer signs (admin-free path: simulate by letting B sign).
    const B = client(s.base); await B.login('b@acme.ph');
    const sb = listOf(s, 'signRequests', 'sr2').signers.map((x) => (x.id === 's2' ? { ...x, status: 'signed' } : x));
    assert.equal(reason(await patchList(B, s, 'signRequests', 'sr2', { signers: sb })), undefined);
    assert.equal(listOf(s, 'signRequests', 'sr2').status, 'viewed');
    assert.equal(reason(await patchList(A, s, 'signRequests', 'sr2', { signers: sign('sr2') })), undefined);
    const done = listOf(s, 'signRequests', 'sr2');
    assert.equal(done.status, 'signed');
    assert.ok(done.completedAt > 0);
    // Someone else's file can't be named as the signed copy; their own can, once.
    assert.equal(reason(await patchList(B, s, 'signRequests', 'sr2', { signedFileId: 'f_contract' })), 'Invalid change');
    assert.equal(reason(await patchList(A, s, 'signRequests', 'sr2', { signedFileId: 'f_acopy' })), undefined);
    assert.equal(listOf(s, 'signRequests', 'sr2').signedFileId, 'f_acopy');
    assert.equal(reason(await patchList(B, s, 'signRequests', 'sr2', { signedFileId: 'f_other' })), 'Invalid change');
    // A closed request's signatures can't change.
    const undo = listOf(s, 'signRequests', 'sr2').signers.map((x) => (x.id === 's1' ? { ...x, status: 'declined' } : x));
    assert.match(reason(await patchList(A, s, 'signRequests', 'sr2', { signers: undo })), /already closed/);
  });
});

describe('data protection and sharing policy', () => {
  let s; let ann; let outsider; let partner;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ann', email: 'ann@acme.ph' });
    outsider = await addUser(s.app, { name: 'Out', email: 'out@gmail.com' });
    partner = await addUser(s.app, { name: 'Partner', email: 'p@partner.com' });
    ann = client(s.base);
    await ann.login('ann@acme.ph');
    s.app.ws.org = { ...s.app.ws.org, domain: 'acme.ph', policies: { ...s.app.ws.org.policies, dlp: { enabled: true, action: 'block', minSeverity: 'medium', publicLinks: true, external: true, detectors: {} } } };
  });
  after(() => s.close());

  const patch = (id, set) => ann.ops([{ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.items[id][k])])) }]);
  let tok = 0;
  const anyone = () => ({ enabled: true, access: 'anyone', role: 'viewer', token: `tok_audit_fix_${String(++tok).padStart(10, '0')}` });
  const CARD = 'card 4111 1111 1111 1111';

  test('spreadsheets (book) and presentations (deck) are scanned', async () => {
    await ann.ops([{ c: 'items', id: 'f_book', op: 'put', v: { ...newItem({ id: 'f_book', name: 'pay.xlsx' }), ext: 'xlsx', book: { sheets: [{ id: 's1', name: 'S', cells: { A1: { v: CARD } } }] } } }]);
    assert.match(reason(await patch('f_book', { link: anyone() })), /data protection policy/);
    await ann.ops([{ c: 'items', id: 'f_deck', op: 'put', v: { ...newItem({ id: 'f_deck', name: 'pitch.pptx' }), ext: 'pptx', deck: { slides: [{ id: 'sl1', elements: [{ type: 'text', text: CARD }] }] } } }]);
    assert.match(reason(await patch('f_deck', { sharedWith: [{ userId: outsider, role: 'viewer' }] })), /data protection policy/);
  });

  test('moving into, creating in, or editing inside a public folder is checked too', async () => {
    await ann.ops([{ c: 'items', id: 'd_pub', op: 'put', v: newItem({ id: 'd_pub', type: 'folder', name: 'Public' }) }]);
    assert.equal(reason(await patch('d_pub', { link: anyone() })), undefined);
    await ann.ops([{ c: 'items', id: 'f_sec', op: 'put', v: newItem({ id: 'f_sec', name: 'sec.txt', content: CARD }) }]);
    assert.match(reason(await patch('f_sec', { parentId: 'd_pub' })), /data protection policy/);
    assert.equal(s.app.ws.items.f_sec.parentId, null);
    assert.match(reason(await ann.ops([{ c: 'items', id: 'f_new', op: 'put', v: newItem({ id: 'f_new', name: 'n.txt', parentId: 'd_pub', content: CARD }) }])), /data protection policy/);
    await ann.ops([{ c: 'items', id: 'f_ok', op: 'put', v: newItem({ id: 'f_ok', name: 'ok.txt', parentId: 'd_pub', content: 'lunch' }) }]);
    assert.match(reason(await patch('f_ok', { content: `lunch ${CARD}` })), /data protection policy/);
    assert.equal(s.app.ws.items.f_ok.content, 'lunch');
    // Outside the public folder, edits are fine.
    assert.equal(reason(await patch('f_sec', { content: `more ${CARD}` })), undefined);
  });

  test('an admin’s "not sensitive" dismissal lets the file through', async () => {
    await ann.ops([{ c: 'items', id: 'f_dis', op: 'put', v: newItem({ id: 'f_dis', name: 'd.txt', content: CARD }) }]);
    assert.match(reason(await patch('f_dis', { link: anyone() })), /data protection policy/);
    s.app.ws.items.f_dis = { ...s.app.ws.items.f_dis, dlpIgnore: ['card'], dlpIgnoreOf: 1 };
    assert.equal(reason(await patch('f_dis', { link: anyone() })), undefined);
  });

  test('allowed domains are enforced by the server when external sharing is on', async () => {
    s.app.ws.org = { ...s.app.ws.org, policies: { ...s.app.ws.org.policies, externalSharing: true, allowedDomains: 'partner.com, @other.org', dlp: { enabled: false } } };
    await ann.ops([{ c: 'items', id: 'f_share', op: 'put', v: newItem({ id: 'f_share', name: 's.txt' }) }]);
    assert.match(reason(await patch('f_share', { sharedWith: [{ userId: outsider, role: 'viewer' }] })), /not allowed by policy/);
    assert.equal(reason(await patch('f_share', { sharedWith: [{ userId: partner, role: 'viewer' }] })), undefined);
    // No list: any domain.
    s.app.ws.org = { ...s.app.ws.org, policies: { ...s.app.ws.org.policies, allowedDomains: '' } };
    assert.equal(reason(await patch('f_share', { sharedWith: [{ userId: partner, role: 'viewer' }, { userId: outsider, role: 'viewer' }] })), undefined);
  });
});
