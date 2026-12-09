// The SMTP client (lib/smtp.js) against a fake SMTP server: STARTTLS, implicit TLS, AUTH PLAIN / LOGIN, dot-stuffing,
// UTF-8 headers, and the errors that decide whether a message is tried again.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { sendMail, dotStuff, encodeWord, buildMessage, securityOf, cleanAddress } from '../lib/smtp.js';
import { startFakeSmtp, decode } from './smtpFake.js';

const insecure = { rejectUnauthorized: false };

describe('smtp client', () => {
  test('dot-stuffing and line ends', () => {
    assert.equal(dotStuff('a\n.b\n..c\nd.'), 'a\r\n..b\r\n...c\r\nd.\r\n.\r\n');
    assert.equal(dotStuff('.start'), '..start\r\n.\r\n');
  });

  test('UTF-8 headers are encoded and no header can be broken into two', () => {
    assert.equal(encodeWord('Plain subject'), 'Plain subject');
    const w = encodeWord('Año nuevo — ¡ya!');
    assert.match(w, /^=\?UTF-8\?B\?/);
    assert.equal(Buffer.from(/\?B\?([^?]+)\?=/.exec(w)[1], 'base64').toString(), 'Año nuevo — ¡ya!');
    for (const line of encodeWord('é'.repeat(200)).split('\r\n')) assert.ok(line.length <= 76, line);
    const m = buildMessage({ from: 'a@example.com', to: 'b@example.com', subject: 'Hi\r\nBcc: evil@example.com', text: 'x' });
    assert.ok(!/^Bcc:/m.test(m), 'no header injection');
    assert.equal(cleanAddress('x@example.com\r\nRCPT TO:<y@example.com>'), null);
    assert.equal(securityOf('', 465), 'tls');
    assert.equal(securityOf('', 587), 'auto');
    assert.equal(securityOf('starttls', 25), 'starttls');
    assert.equal(securityOf('false', 25), 'none');
  });

  test('STARTTLS + AUTH PLAIN, a line starting with a dot, UTF-8 text and HTML', async () => {
    const srv = await startFakeSmtp({ mode: 'starttls', auth: ['PLAIN', 'LOGIN'], user: 'me', pass: 'sécret' });
    try {
      const r = await sendMail({ host: '127.0.0.1', port: srv.port, user: 'me', pass: 'sécret', tls: insecure },
        { from: 'Ops Team <ops@example.com>', to: 'ana@example.com', subject: 'Résumé ✓', text: 'Line one\n.hidden line\nÜnïcode', html: '<p>Hello</p>' });
      assert.deepEqual(r.accepted, ['ana@example.com']);
      assert.equal(srv.messages.length, 1);
      const m = srv.messages[0];
      assert.equal(m.tls, true, 'upgraded with STARTTLS');
      assert.deepEqual(m.auth, { method: 'PLAIN', user: 'me', pass: 'sécret' });
      assert.equal(m.from, 'ops@example.com');
      const d = decode(m);
      assert.equal(d.subject, 'Résumé ✓');
      assert.equal(d.headers.from, '"Ops Team" <ops@example.com>');
      assert.equal(d.text, 'Line one\r\n.hidden line\r\nÜnïcode');
      assert.equal(d.html, '<p>Hello</p>');
    } finally { await srv.close(); }
  });

  test('implicit TLS (port 465 style) + AUTH LOGIN', async () => {
    const srv = await startFakeSmtp({ mode: 'implicit', auth: ['LOGIN'], user: 'u', pass: 'p' });
    try {
      await sendMail({ host: '127.0.0.1', port: srv.port, security: 'tls', user: 'u', pass: 'p', tls: insecure }, { from: 'a@example.com', to: 'b@example.com', subject: 'x', text: 'y' });
      assert.equal(srv.messages[0].tls, true);
      assert.equal(srv.messages[0].auth.method, 'LOGIN');
    } finally { await srv.close(); }
  });

  test('a password is never sent unencrypted to a remote server; wrong passwords and refusals are reported', async () => {
    const srv = await startFakeSmtp({ mode: 'none', user: 'u', pass: 'p', rcpt: (a) => (a === 'nobody@example.com' ? '550 5.1.1 no such user' : a === 'later@example.com' ? '451 4.3.0 try later' : null) });
    try {
      // 'localhost' counts as this machine; a name that resolves elsewhere would be refused. Pretend with
      // security 'starttls' (required but not offered).
      await assert.rejects(sendMail({ host: '127.0.0.1', port: srv.port, security: 'starttls', user: 'u', pass: 'p' }, { from: 'a@example.com', to: 'b@example.com', subject: 's', text: 't' }), /STARTTLS/);
      assert.equal(srv.messages.length, 0);
      await assert.rejects(sendMail({ host: '127.0.0.1', port: srv.port, user: 'u', pass: 'wrong' }, { from: 'a@example.com', to: 'b@example.com', subject: 's', text: 't' }),
        (e) => e.code === 535 && e.permanent === false);
      await assert.rejects(sendMail({ host: '127.0.0.1', port: srv.port, user: 'u', pass: 'p' }, { from: 'a@example.com', to: 'nobody@example.com', subject: 's', text: 't' }),
        (e) => e.code === 550 && e.permanent === true);
      await assert.rejects(sendMail({ host: '127.0.0.1', port: srv.port, user: 'u', pass: 'p' }, { from: 'a@example.com', to: 'later@example.com', subject: 's', text: 't' }),
        (e) => e.code === 451 && e.permanent === false);
      // Plain relay on this machine: works.
      await sendMail({ host: '127.0.0.1', port: srv.port, user: 'u', pass: 'p' }, { from: 'a@example.com', to: 'b@example.com', subject: 's', text: 't' });
      assert.equal(srv.messages.length, 1);
    } finally { await srv.close(); }
  });

  test('a server that is down fails quickly with a clear message', async () => {
    const srv = await startFakeSmtp();
    const port = srv.port;
    await srv.close();
    await assert.rejects(sendMail({ host: '127.0.0.1', port, timeoutMs: 3000 }, { from: 'a@example.com', to: 'b@example.com', subject: 's', text: 't' }), /Can’t reach the SMTP server/);
  });
});
