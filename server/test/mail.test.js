// Email from the server (against a fake SMTP server): "Forgot password", welcome links, notification emails that
// follow each person's settings, the queue's retries, admin settings that never show the password, health details,
// /metrics, and Secure cookies behind an HTTPS proxy.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem, until } from './helpers.js';
import { startFakeSmtp, decode } from './smtpFake.js';
import { hashValue } from '../../src/data/sync/core.js';

const linkOf = (m) => /\/reset-password#([\w-]+)/.exec(decode(m).text)?.[1];

describe('email', () => {
  let smtp; let s; let ada; let bo; let cy; let aId; let bId; let cId;
  const env = () => ({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_FROM: 'WorkDrive <drive@example.com>', SMTP_SECURE: 'none', PUBLIC_URL: 'https://drive.example.com/' });
  const mailTo = (addr) => smtp.messages.filter((m) => m.to.includes(addr)).map(decode);

  before(async () => {
    smtp = await startFakeSmtp({ mode: 'none' });
    s = await startServer(undefined, { mailEnv: env(), quiet: true, backupHour: 'off', forgotIpMax: 50 });
    aId = await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    bId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    cId = await addUser(s.app, { name: 'Cy', email: 'cy@example.com' });
    ada = client(s.base); bo = client(s.base); cy = client(s.base);
    await ada.login('ada@example.com'); await bo.login('bo@example.com'); await cy.login('cy@example.com');
  });
  after(async () => { await s.close(); await smtp.close(); });

  test('forgot password: same answer either way, a one-hour single-use link, every session ends', async () => {
    const h = await (await fetch(`${s.base}/api/health`)).json();
    assert.equal(h.mail, true);
    assert.equal(h.details, undefined, 'no details for visitors');
    const anon = client(s.base);
    const none = await anon.post('/api/auth/forgot', { email: 'nobody@example.com' });
    const some = await anon.post('/api/auth/forgot', { email: 'BO@example.com' });
    assert.deepEqual(none.data, some.data, 'the answer doesn’t say whether the account exists');
    assert.deepEqual(some.data, { ok: true, mail: true });
    await until(() => mailTo('bo@example.com').length === 1);
    assert.equal(mailTo('nobody@example.com').length, 0);
    const m = smtp.messages.find((x) => x.to.includes('bo@example.com'));
    const token = linkOf(m);
    assert.ok(token, 'the email has the link');
    assert.match(decode(m).text, /https:\/\/drive\.example\.com\/reset-password#/);
    assert.equal((await anon.post('/api/auth/reset/check', { token })).data.email, 'bo@example.com');
    assert.equal((await anon.post('/api/auth/reset', { token, password: 'short' })).status, 400);
    assert.equal((await bo.get('/api/me')).status, 200);
    const r = await anon.post('/api/auth/reset', { token, password: 'a-new-long-password-42' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await bo.get('/api/me')).status, 401, 'signed out everywhere');
    assert.equal((await anon.post('/api/auth/reset', { token, password: 'another-long-password-43' })).status, 400, 'works once');
    assert.equal((await bo.login('bo@example.com', 'password123')).status, 401);
    assert.equal((await bo.login('bo@example.com', 'a-new-long-password-42')).status, 200);
    // An expired link doesn't work.
    await anon.post('/api/auth/forgot', { email: 'cy@example.com' });
    await until(() => mailTo('cy@example.com').length === 1);
    const t2 = linkOf(smtp.messages.find((x) => x.to.includes('cy@example.com')));
    s.app.db.raw.prepare('UPDATE password_tokens SET expires_at = ? WHERE used_at IS NULL').run(Date.now() - 1);
    assert.equal((await anon.post('/api/auth/reset/check', { token: t2 })).status, 400);
    assert.equal((await anon.post('/api/auth/reset', { token: t2, password: 'whatever-long-password' })).status, 400);
  });

  test('a new account gets a link to choose a password', async () => {
    const r = await ada.post('/api/admin/users', { name: 'Dee', email: 'dee@example.com', password: 'temporary-pass-1' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.welcomeEmail, true);
    await until(() => mailTo('dee@example.com').length === 1);
    const [m] = mailTo('dee@example.com');
    assert.match(m.subject, /WorkDrive account/);
    assert.match(m.text, /Ada made you an account/);
    const token = linkOf(smtp.messages.find((x) => x.to.includes('dee@example.com')));
    assert.equal((await client(s.base).post('/api/auth/reset/check', { token })).data.kind, 'welcome');
    assert.equal((await client(s.base).post('/api/auth/reset', { token, password: 'dees-own-password-1' })).status, 200);
    const dee = client(s.base);
    const li = await dee.login('dee@example.com', 'dees-own-password-1');
    assert.equal(li.data.mustChangePassword, false, 'no temporary password to change any more');
  });

  test('shares, mentions and approvals are emailed; each person’s settings are respected', async () => {
    await bo.login('bo@example.com', 'a-new-long-password-42');
    const it = newItem({ id: 'f_mail1', name: 'Plan ünï.txt' });
    await ada.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    const cur = s.app.ws.items[it.id];
    const share = (who) => ada.ops([{ c: 'items', id: it.id, op: 'patch', set: { sharedWith: who }, base: { sharedWith: hashValue(s.app.ws.items[it.id].sharedWith) } }]);
    assert.deepEqual((await share([{ userId: bId, role: 'editor' }])).data.rejected, []);
    await until(() => mailTo('bo@example.com').some((m) => /shared/.test(m.subject)));
    const sm = mailTo('bo@example.com').find((m) => /shared/.test(m.subject));
    assert.equal(sm.subject, 'Ada shared "Plan ünï.txt" with you');
    assert.match(sm.text, /https:\/\/drive\.example\.com\/shared-with-me\?highlight=f_mail1/);
    assert.match(sm.html, /Plan ünï\.txt/);

    // Cy turned email notifications off: the in-app notification still comes, no email.
    const prefs = s.app.ws.prefsOf(cId);
    assert.deepEqual((await cy.ops([{ c: 'prefs', id: cId, op: 'patch', set: { settings: { ...prefs.settings, notifications: { email: false, shares: true, comments: true } } } }])).data.rejected, []);
    const before = smtp.messages.length;
    await share([{ userId: bId, role: 'editor' }, { userId: cId, role: 'viewer' }]);
    await s.app.mail.processQueue();
    assert.equal(smtp.messages.length, before, 'no email to Cy');
    assert.ok([...s.app.ws.lists.get('notifications').map.values()].some((e) => e.v.userId === cId && e.v.type === 'share'));

    // A mention.
    const comments = [{ id: 'c1', userId: aId, text: 'Please check this, @Bo', at: Date.now(), mentions: [bId] }];
    assert.deepEqual((await ada.ops([{ c: 'items', id: it.id, op: 'patch', set: { comments }, base: { comments: hashValue(s.app.ws.items[it.id].comments) } }])).data.rejected, []);
    await until(() => mailTo('bo@example.com').some((m) => /mentioned you/.test(m.subject)));

    // An approval request from Bo to Cy and Dee; Cy has email off, Dee gets it; Dee's decision goes back to Bo.
    const deeId = s.app.db.userByEmail('dee@example.com').id;
    await ada.ops([{ c: 'items', id: it.id, op: 'patch', set: { sharedWith: [{ userId: bId, role: 'editor' }, { userId: deeId, role: 'viewer' }] }, base: { sharedWith: hashValue(s.app.ws.items[it.id].sharedWith) } }]);
    const dee = client(s.base); await dee.login('dee@example.com', 'dees-own-password-1');
    const ap = { id: 'ap_m1', itemId: it.id, mode: 'any', approvers: [{ userId: deeId }] };
    assert.deepEqual((await bo.ops([{ c: 'approvals', id: ap.id, op: 'put', v: ap }])).data.rejected, []);
    await until(() => mailTo('dee@example.com').some((m) => /approve/.test(m.subject)));
    const stored = s.app.ws.lists.get('approvals').map.get(ap.id).v;
    const r = await dee.ops([{ c: 'approvals', id: ap.id, op: 'patch', set: { approvers: stored.approvers.map((x) => ({ ...x, decision: 'approved', comment: 'Looks good' })) }, base: { approvers: hashValue(stored.approvers) } }]);
    assert.deepEqual(r.data.rejected, []);
    await until(() => mailTo('bo@example.com').some((m) => /was approved/.test(m.subject)));
    assert.match(mailTo('bo@example.com').find((m) => /was approved/.test(m.subject)).text, /Looks good/);
    void cur;
  });

  test('share links about to expire: their owner is told once', async () => {
    const it = newItem({ id: 'f_mail2', name: 'Price list.xlsx', ownerId: aId });
    await ada.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    const link = { enabled: true, access: 'anyone', role: 'viewer', expires: Date.now() + 5 * 3600000 };
    assert.deepEqual((await ada.ops([{ c: 'items', id: it.id, op: 'patch', set: { link }, base: { link: hashValue(s.app.ws.items[it.id].link) } }])).data.rejected, []);
    assert.equal(s.app.mail.checkExpiringLinks(), 1);
    assert.equal(s.app.mail.checkExpiringLinks(), 0, 'only once');
    await until(() => mailTo('ada@example.com').some((m) => /expires soon/.test(m.subject)));
  });

  test('the queue retries with backoff, then gives up; failures show in the health details', async () => {
    let refuse = 2;
    const flaky = await startFakeSmtp({ mode: 'none', rcpt: (a) => (a === 'retry@example.com' && refuse-- > 0 ? '451 4.3.0 busy' : null) });
    const before = s.app.mail.settings();
    try {
      assert.equal((await ada.req('PUT', '/api/admin/mail', { port: String(flaky.port) })).status, 200);
      const id = s.app.mail.enqueue({ to: 'retry@example.com', subject: 'Hello', text: 'x' });
      await s.app.mail.processQueue();
      const row = () => s.app.db.raw.prepare('SELECT * FROM mail_queue WHERE id = ?').get(id);
      await until(() => row().attempts === 1);
      assert.equal(row().status, 'pending');
      assert.ok(row().next_at > Date.now() + 50000, 'tried again in about a minute');
      s.app.db.raw.prepare('UPDATE mail_queue SET next_at = 0 WHERE id = ?').run(id);
      await s.app.mail.processQueue();
      s.app.db.raw.prepare('UPDATE mail_queue SET next_at = 0 WHERE id = ?').run(id);
      await s.app.mail.processQueue();
      assert.equal(row().status, 'sent');
      assert.equal(flaky.messages.length, 1);
      // A refused address fails for good at once.
      const bad = await startFakeSmtp({ mode: 'none', rcpt: () => '550 5.1.1 no such user' });
      await ada.req('PUT', '/api/admin/mail', { port: String(bad.port) });
      const id2 = s.app.mail.enqueue({ to: 'gone@example.com', subject: 'x', text: 'y' });
      await s.app.mail.processQueue();
      assert.equal(s.app.db.raw.prepare('SELECT status FROM mail_queue WHERE id = ?').get(id2).status, 'failed');
      await bad.close();
      const h = await ada.get('/api/health');
      assert.ok(h.data.details.mail.failed >= 1);
      assert.ok(h.data.details.version);
      assert.ok(h.data.details.disk.data.free > 0);
    } finally {
      await ada.req('PUT', '/api/admin/mail', { port: before.port === String(smtp.port) ? '' : before.port });
      await flaky.close();
    }
  });

  test('admin email settings: the password never comes back; test email; only admins', async () => {
    assert.equal((await bo.get('/api/admin/mail')).status, 403);
    const put = await ada.req('PUT', '/api/admin/mail', { user: 'mailer', pass: 's3cret-pass' });
    assert.equal(put.status, 200);
    assert.ok(!JSON.stringify(put.data).includes('s3cret-pass'));
    const got = await ada.get('/api/admin/mail');
    assert.ok(!JSON.stringify(got.data).includes('s3cret-pass'));
    assert.equal(got.data.settings.pass.set, true);
    assert.equal(got.data.settings.fields.host.source, 'env');
    assert.equal(got.data.settings.fields.user.source, 'admin');
    assert.equal((await ada.req('PUT', '/api/admin/mail', { from: 'not an address' })).status, 400);
    await ada.req('PUT', '/api/admin/mail', { user: '', pass: '' }); // back to the environment's (none)
    const t = await ada.post('/api/admin/mail/test', { to: 'ada@example.com' });
    assert.equal(t.status, 200, JSON.stringify(t.data));
    assert.ok(mailTo('ada@example.com').some((m) => /Test email/.test(m.subject)));
    const off = await ada.req('PUT', '/api/admin/mail', { disabled: true });
    assert.equal(off.data.settings.enabled, false);
    assert.equal((await client(s.base).post('/api/auth/forgot', { email: 'ada@example.com' })).data.mail, false);
    await ada.req('PUT', '/api/admin/mail', { disabled: false });
  });
});

describe('without email, and other operations', () => {
  test('forgot password says to ask an admin; rate limit; nothing is queued', async () => {
    const s = await startServer(undefined, { mailEnv: {}, quiet: true, backupHour: 'off', forgotIpMax: 3 });
    try {
      await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
      const c = client(s.base);
      assert.equal((await (await fetch(`${s.base}/api/health`)).json()).mail, false);
      for (let i = 0; i < 3; i++) assert.deepEqual((await c.post('/api/auth/forgot', { email: 'ada@example.com' })).data, { ok: false, mail: false });
      assert.equal((await c.post('/api/auth/forgot', { email: 'ada@example.com' })).status, 429);
      assert.equal(s.app.mail.enqueue({ to: 'x@example.com', subject: 'a', text: 'b' }), null);
      // Admin-created accounts work as before (no email).
      const a = client(s.base); await a.login('ada@example.com');
      assert.equal((await a.post('/api/admin/users', { name: 'Bo', email: 'bo@example.com', password: 'temporary-pass-1' })).data.welcomeEmail, false);
    } finally { await s.close(); }
  });

  test('/metrics needs its token; cookies are Secure behind an HTTPS proxy', async () => {
    const s = await startServer(undefined, { mailEnv: { METRICS_TOKEN: 'tok-123' }, quiet: true, backupHour: 'off', trustProxy: true, secureCookies: undefined });
    try {
      await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
      assert.equal((await fetch(`${s.base}/metrics`)).status, 401);
      const m = await fetch(`${s.base}/metrics`, { headers: { authorization: 'Bearer tok-123' } });
      assert.equal(m.status, 200);
      const text = await m.text();
      assert.match(text, /^workdrive_up 1$/m);
      assert.match(text, /^workdrive_mail_queue_pending 0$/m);
      const login = (headers) => fetch(`${s.base}/api/auth/login`, { method: 'POST', headers: { 'x-workdrive': '1', 'content-type': 'application/json', ...headers }, body: JSON.stringify({ email: 'ada@example.com', password: 'password123' }) });
      assert.doesNotMatch((await login({})).headers.get('set-cookie'), /Secure/);
      assert.match((await login({ 'x-forwarded-proto': 'https' })).headers.get('set-cookie'), /; Secure/);
      const page = await fetch(`${s.base}/healthz`, { headers: { 'x-forwarded-proto': 'https' } });
      assert.match(page.headers.get('strict-transport-security') || '', /max-age/);
      assert.equal((await fetch(`${s.base}/healthz`)).headers.get('strict-transport-security'), null);
    } finally { await s.close(); }
    // Without TRUST_PROXY the header is not believed (anyone could send it).
    const s2 = await startServer(undefined, { quiet: true, backupHour: 'off', mailEnv: {} });
    try {
      await addUser(s2.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
      const r = await fetch(`${s2.base}/api/auth/login`, { method: 'POST', headers: { 'x-workdrive': '1', 'content-type': 'application/json', 'x-forwarded-proto': 'https' }, body: JSON.stringify({ email: 'ada@example.com', password: 'password123' }) });
      assert.doesNotMatch(r.headers.get('set-cookie'), /Secure/);
      assert.equal((await fetch(`${s2.base}/metrics`)).status, 503, 'no /metrics without METRICS_TOKEN (the unbuilt-app page)');
    } finally { await s2.close(); }
  });
});
