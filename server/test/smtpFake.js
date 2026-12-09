// A fake SMTP server for tests (random port): STARTTLS, implicit TLS or plain, AUTH PLAIN / LOGIN, and failures on
// demand. Received messages are kept in `.messages` ({ from, to, data, auth, tls }); decode() reads one back.
import net from 'node:net';
import tls from 'node:tls';

// A self-signed certificate for "localhost", only for this fake server (made with openssl, valid 100 years).
export const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQDQR9BIZRHZ71Uh
nzcaJPuK4akGWuOIJ3ATHSgBcdTq6jft/VpqUmDfXV4AGZpqy6+gRHeOHxhzCbg0
gH1JPlojMu1bZMuQAXQ6WW8cAX1sFaMRaB+KO12NgkEewFRyCHOEc3HHV1Z8tJFb
heqAfriQQp/ikDJkB/yNkjkk09ytUFWaOiLTB6mVrkXAqo88xH4vFqYxRYyCJnnB
x+UBDm3n2AehQhmbKgyOTRTl3Ef7IiciyPO+sldezkErP2DSPCcLspE/yFiWXNN0
ZWF5ZVOeDaWBiFgpwX1X5yCMZfx5ZiI3476Y3wfpRYPDgNYWrfxsfaf6CNAQTy3T
bYjgsTdBAgMBAAECggEAAlBlrTcqyZtYUdu1ywPm+SccJxvsNAofVQxdvydt0G7h
eyGxVxKq94fPOycvzXvz/MZj1JczljSt1tmfrNtzBbnkl1kXNRimgYiFpCt7RJYn
WtsWf6/ew6+XdaCsE8e67JDedL+XQ5oZLomrBbgNYFzwVdFFppYQqbsSCMulh+KZ
u3E6wsciWm8keJvuHJxEsW4L7WaFcZiotdEXv5gglTrjaXx3pk3YNuHxCss7/fFZ
W2FWS47mURNzrVCzjYrWRRxPzNoveHJgVdsd2vliCrybZFH1gBJdKeWMppxBT7Z3
vWRh/FF6WqTUIFRkdZSdoXpgDRhm5PBgni9GSh7HWQKBgQD2jH0jo0mB9MMjvYqr
dBn7yG593spEpDsQzyHuW02EldP7nIZfQgKZIQr0BJ1vXJVQkbL55iSHVzV65Zqr
+lHFVBwr/zPojGWAHz9fefJGM3/Fvi6XCHSC0hpJk6rj7sWMRZwNp93LwlhedDPK
I9k4ij0HIcyPTFW4g07qQoj9dwKBgQDYQ8dJEDsbx5UfMXCAKnXUQxkH771c66pg
V7FF9SlXAZJgdFhSkhncjXSYcOw0mgwTlGeQVlQ+Y4MKKao2zAMa/zMpuuOkOeHc
mmRo9ONvuVCzOzYMu7edAOKWCVXSAGpOXcZW7IFxpMyrfScUWWWdITUTCaw/c0W+
YqyWKH4/BwKBgQDWavAaIlQ3dUqQtrL20Y4XbwTI6w02DS5hPALibP1JpZQqasJh
7eKckiQYfDr/MqGY5F2nAAQcwDd+nliZ4KVk2/V0PgpC4HcVqhdPTZrqerdQnkme
iHfrnhXGj2o7uNiNWaySI7+9CVQZMS4pSmwLxA23OinRJi4WvfvPt/WzmQKBgCHT
wDk6c7RtrHKbnhg+C/4unJy0MC93oUe+j7j8lwHH+ihiKmqH9cmcyq8Jgrjbm6X4
YZafGkBD+nw9diVqFdZEMrGFTRQkBaMm9yu/mk+gcfIHAfZN6nOBbu+++BCIBhjJ
7DsudTTcbTMpuVIihZVlW1LmAW5PTopwDsTSAqVDAoGBAJa1Wyz5eoNwkcW4zegf
9+jWacixLMNwCCu4pjA4VL9cdReo+WLPqyNHPMPHooxfwmxRVLprPi+AMkNdmzqb
VKUacCr1er/nv8UanjxfZM7G38i78c8S3eDxzIOj1mk7m/bf8M+HF7m5adKJFWij
eVpV8+FSsCfDMdTUTGntWaub
-----END PRIVATE KEY-----`;
export const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIDCzCCAfOgAwIBAgIUexD7i9dLk8Tx6Z2+MEPfpAr4IWQwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTIwOTAwMDYwMFoYDzIxMjYx
MTE1MDAwNjAwWjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwggEiMA0GCSqGSIb3DQEB
AQUAA4IBDwAwggEKAoIBAQDQR9BIZRHZ71UhnzcaJPuK4akGWuOIJ3ATHSgBcdTq
6jft/VpqUmDfXV4AGZpqy6+gRHeOHxhzCbg0gH1JPlojMu1bZMuQAXQ6WW8cAX1s
FaMRaB+KO12NgkEewFRyCHOEc3HHV1Z8tJFbheqAfriQQp/ikDJkB/yNkjkk09yt
UFWaOiLTB6mVrkXAqo88xH4vFqYxRYyCJnnBx+UBDm3n2AehQhmbKgyOTRTl3Ef7
IiciyPO+sldezkErP2DSPCcLspE/yFiWXNN0ZWF5ZVOeDaWBiFgpwX1X5yCMZfx5
ZiI3476Y3wfpRYPDgNYWrfxsfaf6CNAQTy3TbYjgsTdBAgMBAAGjUzBRMB0GA1Ud
DgQWBBRaUs8YnSXsyS0CaBDQDcCgkGGUGTAfBgNVHSMEGDAWgBRaUs8YnSXsyS0C
aBDQDcCgkGGUGTAPBgNVHRMBAf8EBTADAQH/MA0GCSqGSIb3DQEBCwUAA4IBAQC2
YlbocubH88/j22KEXXjYuInGU1C4T4GCojst+VCvKKwhq4Bxbira6dEgaoK8f7lJ
bpYAQ7Iz7+rsxCKATDWS0T2rOzCVs2SN28AAXGYcmcOhnwyLrMrSnfjTA5xM5sm9
4ydMst89sE7Vqeimkd2JPXEpezSd8+njtq2uOxsi0tInZl6k07XYXHGL9vucc71c
BoC9GSVu6eeLxuN6m9iz779iPhQxy5CH1Y5Nisn/g/nY/3S3gadn04kCTJ93/I+U
CIyq/B6MHUzWvXEd49VKiwrYVdn64NwzyK/9eVlyETsa2CtBSU5EhJ0cFjfG2WT6
0EkxKMI5xWBO6GdL/HHP
-----END CERTIFICATE-----`;

/**
 * startFakeSmtp({ mode: 'starttls' | 'implicit' | 'none', auth: ['PLAIN', 'LOGIN'], user, pass, rcpt(addr) -> reply
 * or null, data(n) -> reply or null }) -> { port, messages, close() }.
 */
export async function startFakeSmtp(opts = {}) {
  const { mode = 'none', auth = ['PLAIN', 'LOGIN'], user = null, pass = null } = opts;
  const messages = [];
  const sockets = new Set();
  let dataCount = 0;
  const handle = (sock0, secure) => {
    let sock = sock0;
    sockets.add(sock);
    let buf = '';
    let inData = false; let data = '';
    let cur = { from: null, to: [], auth: null, tls: secure };
    let loginStep = 0; let loginUser = '';
    const say = (s) => sock.write(`${s}\r\n`);
    const onLine = (line) => {
      if (inData) {
        if (line === '.') {
          inData = false;
          const fail = opts.data?.(++dataCount);
          if (fail) { say(fail); return; }
          messages.push({ ...cur, data });
          cur = { from: null, to: [], auth: cur.auth, tls: cur.tls };
          say('250 2.0.0 queued');
          return;
        }
        data += `${line}\r\n`;
        return;
      }
      if (loginStep === 1) { loginUser = Buffer.from(line, 'base64').toString(); loginStep = 2; say('334 UGFzc3dvcmQ6'); return; }
      if (loginStep === 2) {
        loginStep = 0;
        const p = Buffer.from(line, 'base64').toString();
        if (user && (loginUser !== user || p !== pass)) { say('535 5.7.8 bad credentials'); return; }
        cur.auth = { method: 'LOGIN', user: loginUser, pass: p }; say('235 ok'); return;
      }
      const [cmd, ...rest] = line.split(' ');
      const arg = rest.join(' ');
      switch (cmd.toUpperCase()) {
        case 'EHLO': {
          const caps = ['fake.test', '8BITMIME', 'SMTPUTF8'];
          if (mode === 'starttls' && !cur.tls) caps.push('STARTTLS');
          if (auth.length) caps.push(`AUTH ${auth.join(' ')}`);
          caps.forEach((c, i) => say(`250${i === caps.length - 1 ? ' ' : '-'}${c}`));
          return;
        }
        case 'HELO': say('250 fake.test'); return;
        case 'STARTTLS': {
          say('220 go ahead');
          sock.removeAllListeners('data');
          const t = new tls.TLSSocket(sock, { isServer: true, key: TEST_KEY, cert: TEST_CERT });
          sockets.add(t);
          sock = t; cur.tls = true; buf = '';
          t.on('data', onData); t.on('error', () => {});
          return;
        }
        case 'AUTH': {
          const [method, initial] = arg.split(' ');
          if (method.toUpperCase() === 'PLAIN') {
            const [, u, p] = Buffer.from(initial || '', 'base64').toString().split('\0');
            if (user && (u !== user || p !== pass)) { say('535 5.7.8 bad credentials'); return; }
            cur.auth = { method: 'PLAIN', user: u, pass: p }; say('235 ok'); return;
          }
          if (method.toUpperCase() === 'LOGIN') { loginStep = 1; say('334 VXNlcm5hbWU6'); return; }
          say('504 unknown'); return;
        }
        case 'MAIL': cur.from = /<(.*)>/.exec(arg)?.[1]; say('250 ok'); return;
        case 'RCPT': {
          const a = /<(.*)>/.exec(arg)?.[1];
          const fail = opts.rcpt?.(a);
          if (fail) { say(fail); return; }
          cur.to.push(a); say('250 ok'); return;
        }
        case 'DATA': inData = true; data = ''; say('354 send it'); return;
        case 'QUIT': say('221 bye'); sock.end(); return;
        case 'RSET': cur = { from: null, to: [], auth: cur.auth, tls: cur.tls }; say('250 ok'); return;
        default: say('502 unknown command');
      }
    };
    function onData(c) {
      buf += c.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 2); onLine(line); }
    }
    sock.on('data', onData);
    sock.on('error', () => {});
    say('220 fake.test ESMTP');
  };
  const server = mode === 'implicit'
    ? tls.createServer({ key: TEST_KEY, cert: TEST_CERT }, (s) => handle(s, true))
    : net.createServer((s) => handle(s, false));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: server.address().port, messages,
    close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); }),
  };
}

const decodeWords = (s) => s.replace(/\r\n /g, '').replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, b) => Buffer.from(b, 'base64').toString('utf8'));

/** A received message's headers (decoded), text and html parts. */
export function decode(m) {
  const raw = m.data.replace(/^\.\./gm, '.'); // (the fake keeps the DATA lines as sent)
  const [head, ...rest] = raw.split('\r\n\r\n');
  const headers = {};
  for (const line of head.replace(/\r\n /g, ' ').split('\r\n')) { const i = line.indexOf(':'); headers[line.slice(0, i).toLowerCase()] = decodeWords(line.slice(i + 1).trim()); }
  const body = rest.join('\r\n\r\n');
  const part = (type) => {
    if (!/multipart/.test(headers['content-type'])) return type === 'text/plain' ? Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8') : null;
    const re = new RegExp(`Content-Type: ${type.replace('/', '\\/')}; charset=UTF-8\\r\\nContent-Transfer-Encoding: base64\\r\\n\\r\\n([A-Za-z0-9+/=\\r\\n]+)`);
    const mm = re.exec(body);
    return mm ? Buffer.from(mm[1].replace(/\s+/g, ''), 'base64').toString('utf8') : null;
  };
  return { headers, subject: headers.subject, text: part('text/plain'), html: part('text/html') };
}
