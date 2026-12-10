// GET /api/public-info: what signed-out pages show of the real organization (no account needed, nothing private).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client } from './helpers.js';

describe('public organization info', () => {
  let s;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ann', email: 'ann@example.com', role: 'Admin' });
  });
  after(() => s.close());

  test('a signed-out visitor gets the name, look, policy links and idle time; untouched branding is marked as such', async () => {
    const r = await client(s.base).get('/api/public-info');
    assert.equal(r.status, 200);
    assert.equal(r.data.name, s.app.ws.org.name);
    assert.equal(r.data.brandingCustom, false);
    assert.equal(r.data.sessionTimeout, s.app.ws.org.policies.sessionTimeout);
    assert.equal(r.data.termsUrl, '');
    assert.equal(typeof r.data.mail, 'boolean');
    // Only the public-page fields: no policies, people, quotas, labels or domain.
    assert.deepEqual(Object.keys(r.data).sort(), ['branding', 'brandingCustom','mail', 'name', 'ok', 'privacyUrl', 'sessionTimeout', 'supportEmail', 'termsUrl']);
  });

  test('the admin’s name, branding, links and session timeout reach signed-out pages', async () => {
    const org = s.app.ws.org;
    s.app.ws.org = {
      ...org, name: 'Acme Health', termsUrl: 'https://acme.example/terms', privacyUrl: 'javascript:alert(1)', supportEmail: 'help@acme.example',
      branding: { ...org.branding, footerText: 'Acme · Care', accentColor: '#16A34A' }, policies: { ...org.policies, sessionTimeout: 15 },
    };
    const r = await client(s.base).get('/api/public-info');
    assert.equal(r.data.name, 'Acme Health');
    assert.equal(r.data.brandingCustom, true);
    assert.equal(r.data.branding.footerText, 'Acme · Care');
    assert.equal(r.data.termsUrl, 'https://acme.example/terms');
    assert.equal(r.data.privacyUrl, '', 'only http(s) links are passed on');
    assert.equal(r.data.supportEmail, 'help@acme.example');
    assert.equal(r.data.sessionTimeout, 15);
    s.app.ws.org = org;
  });
});
