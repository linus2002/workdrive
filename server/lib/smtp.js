/**
 * A small SMTP client on node:net / node:tls (no dependencies), enough to hand mail to any provider or relay:
 *   - implicit TLS (port 465, "SMTPS") or a plain connection upgraded with STARTTLS (port 587 / 25)
 *   - AUTH PLAIN or AUTH LOGIN
 *   - a UTF-8 message: encoded headers (RFC 2047), text + HTML parts (base64), dot-stuffed DATA
 *
 * security: 'tls'      connect with TLS from the start (the default for port 465)
 *           'starttls' require STARTTLS (refuse to go on without it)
 *           'auto'     use STARTTLS when the server offers it (the default for other ports); a password is never
 *                      sent over an unencrypted connection, except to a server on this machine
 *           'none'     never encrypt (only for a relay on a trusted network)
 */
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';
import crypto from 'node:crypto';

export class SmtpError extends Error {
  constructor(message, { code = 0, permanent = false, stage = '' } = {}) {
    super(message);
    this.code = code; this.permanent = permanent; this.stage = stage;
  }
}

/** 'tls' | 'starttls' | 'auto' | 'none' from SMTP_SECURE (true/ssl/tls, starttls, false/none) and the port. */
export function securityOf(secure, port) {
  const s = String(secure ?? '').trim().toLowerCase();
  if (['1', 'true', 'yes', 'ssl', 'tls', 'implicit'].includes(s)) return 'tls';
  if (s === 'starttls' || s === 'require') return 'starttls';
  if (['0', 'false', 'no', 'none', 'off', 'plain'].includes(s)) return 'none';
  return Number(port) === 465 ? 'tls' : 'auto';
}

// ---- message building ----
const CRLF = '\r\n';
const noBreaks = (s) => String(s ?? '').replace(/[\r\n\0]+/g, ' ').trim();
const ADDR_RE = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/;

/** A plain address (user@example.com) or null. */
export function cleanAddress(a) {
  const s = noBreaks(a);
  return s.length <= 254 && ADDR_RE.test(s) ? s : null;
}

/** "Name <addr>" or "addr" -> { name, address } (address null when it isn't one). */
export function parseMailbox(v) {
  const s = noBreaks(v);
  const m = /^(.*?)\s*<([^<>]+)>$/.exec(s);
  if (m) return { name: m[1].replace(/^"|"$/g, '').trim(), address: cleanAddress(m[2]) };
  return { name: '', address: cleanAddress(s) };
}

/** A header value as RFC 2047 encoded words when it isn't plain ASCII (each word at most 75 characters). */
export function encodeWord(s) {
  const v = noBreaks(s);
  if (/^[\x20-\x7e]*$/.test(v)) return v;
  const words = [];
  let cur = '';
  // Whole characters per word (a character's bytes never split between two words).
  for (const ch of v) {
    if (Buffer.byteLength(cur + ch) > 45) { words.push(cur); cur = ''; }
    cur += ch;
  }
  if (cur) words.push(cur);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join(`${CRLF} `);
}

const mailbox = ({ name, address }) => {
  if (!name) return address;
  const n = /^[\x20-\x7e]*$/.test(name) ? `"${name.replace(/["\\]/g, '')}"` : encodeWord(name);
  return `${n} <${address}>`;
};

const base64Lines = (s) => Buffer.from(String(s ?? ''), 'utf8').toString('base64').replace(/.{1,76}/g, (l) => l + CRLF);

/**
 * The whole message as text with CRLF line ends (before dot-stuffing).
 * msg: { from, to (string or list), subject, text, html, replyTo, headers }
 */
export function buildMessage(msg, { domain = 'localhost' } = {}) {
  const from = parseMailbox(msg.from);
  if (!from.address) throw new SmtpError('The sender address isn’t valid', { permanent: true, stage: 'build' });
  const to = (Array.isArray(msg.to) ? msg.to : [msg.to]).map(parseMailbox);
  if (!to.length || to.some((t) => !t.address)) throw new SmtpError('A recipient address isn’t valid', { permanent: true, stage: 'build' });
  const boundary = `wd_${crypto.randomBytes(12).toString('hex')}`;
  const head = [
    `From: ${mailbox(from)}`,
    `To: ${to.map(mailbox).join(', ')}`,
    `Subject: ${encodeWord(msg.subject || '')}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${noBreaks(domain).replace(/[^\w.-]/g, '') || 'localhost'}>`,
    'MIME-Version: 1.0',
  ];
  const reply = msg.replyTo ? parseMailbox(msg.replyTo) : null;
  if (reply?.address) head.push(`Reply-To: ${mailbox(reply)}`);
  for (const [k, v] of Object.entries(msg.headers || {})) if (/^[A-Za-z][\w-]{0,60}$/.test(k)) head.push(`${k}: ${encodeWord(v)}`);
  const text = String(msg.text ?? '').replace(/\r?\n/g, CRLF);
  if (!msg.html) {
    head.push('Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64');
    return `${head.join(CRLF)}${CRLF}${CRLF}${base64Lines(text)}`;
  }
  head.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
  return [
    head.join(CRLF), '',
    `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64Lines(text),
    `--${boundary}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64Lines(msg.html),
    `--${boundary}--`, '',
  ].join(CRLF);
}

/** DATA transparency (RFC 5321 4.5.2): a line starting with "." gets a second one; ends with CRLF.CRLF. */
export function dotStuff(message) {
  let s = String(message).replace(/\r?\n/g, CRLF);
  if (!s.endsWith(CRLF)) s += CRLF;
  return `${s.replace(/(^|\r\n)\./g, '$1..')}.${CRLF}`;
}

// ---- the conversation ----
/** Reads SMTP replies off a socket: each `next()` resolves with { code, lines } of one (possibly multi-line) reply. */
function replyReader() {
  let buf = '';
  let lines = [];
  const ready = [];
  const waiting = [];
  let failure = null;
  const push = (r) => { const w = waiting.shift(); if (w) w.resolve(r); else ready.push(r); };
  return {
    feed(chunk) {
      buf += chunk.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
        const m = /^(\d{3})([ -])(.*)$/.exec(line);
        if (!m) { lines.push(line); continue; }
        lines.push(m[3]);
        if (m[2] === ' ') { push({ code: Number(m[1]), lines }); lines = []; }
      }
    },
    fail(e) { failure = e; while (waiting.length) waiting.shift().reject(e); },
    next() {
      if (ready.length) return Promise.resolve(ready.shift());
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => waiting.push({ resolve, reject }));
    },
  };
}

/**
 * Send one message. opts: { host, port, security, user, pass, name (EHLO name), timeoutMs, tls: extra tls options }.
 * msg: see buildMessage. Resolves { accepted: [..], response }; rejects with SmtpError (.permanent when retrying
 * can't help: an address the server refuses outright).
 */
export async function sendMail(opts, msg) {
  const host = String(opts.host || '').trim();
  if (!host) throw new SmtpError('No SMTP server is set', { stage: 'config' });
  const security = opts.security || securityOf(opts.secure, opts.port);
  const port = Number(opts.port) || (security === 'tls' ? 465 : 587);
  const timeoutMs = opts.timeoutMs || 30000;
  const helo = noBreaks(opts.name || os.hostname() || 'localhost').replace(/[^\w.-]/g, '') || 'localhost';
  const from = parseMailbox(msg.from).address;
  const rcpts = (Array.isArray(msg.to) ? msg.to : [msg.to]).map((t) => parseMailbox(t).address);
  const data = dotStuff(buildMessage(msg, { domain: from ? from.split('@')[1] : helo }));
  const tlsOpts = { servername: net.isIP(host) ? undefined : host, minVersion: 'TLSv1.2', ...(opts.tls || {}) };

  let socket;
  let reader = replyReader();
  const attach = (s) => {
    s.setTimeout(timeoutMs, () => s.destroy(new SmtpError(`The SMTP server stopped answering (${Math.round(timeoutMs / 1000)} s)`, { stage: 'timeout' })));
    s.on('data', (c) => reader.feed(c));
    s.on('error', (e) => reader.fail(e instanceof SmtpError ? e : new SmtpError(`Can’t reach the SMTP server: ${e.message}`, { stage: 'connect' })));
    s.on('close', () => reader.fail(new SmtpError('The SMTP server closed the connection', { stage: 'connect' })));
  };
  const connect = () => new Promise((resolve, reject) => {
    const s = security === 'tls' ? tls.connect({ host, port, ...tlsOpts }) : net.connect({ host, port });
    const onErr = (e) => reject(new SmtpError(`Can’t reach the SMTP server: ${e.message}`, { stage: 'connect' }));
    s.once('error', onErr);
    s.setTimeout(timeoutMs, () => s.destroy(new Error('timed out')));
    s.once(security === 'tls' ? 'secureConnect' : 'connect', () => { s.off('error', onErr); resolve(s); });
  });
  const write = (line) => socket.write(line + CRLF);
  const expect = async (stage, ok) => {
    const r = await reader.next();
    if (!ok.includes(r.code)) {
      const text = r.lines.join(' ').slice(0, 300);
      throw new SmtpError(`The SMTP server refused ${stage}: ${r.code} ${text}`, { code: r.code, permanent: r.code >= 500 && stage !== 'sign-in', stage });
    }
    return r;
  };
  const ehlo = async () => {
    write(`EHLO ${helo}`);
    const r = await reader.next();
    if (r.code === 250) return new Set(r.lines.slice(1).map((l) => l.toUpperCase()));
    write(`HELO ${helo}`);
    await expect('HELO', [250]);
    return new Set();
  };

  try {
    socket = await connect();
    attach(socket);
    await expect('the connection', [220]);
    let caps = await ehlo();
    let encrypted = security === 'tls';
    if (!encrypted && security !== 'none' && (caps.has('STARTTLS') || security === 'starttls')) {
      if (!caps.has('STARTTLS')) throw new SmtpError('The SMTP server doesn’t offer STARTTLS', { stage: 'starttls' });
      write('STARTTLS');
      await expect('STARTTLS', [220]);
      const plain = socket;
      plain.removeAllListeners('data'); plain.removeAllListeners('close'); plain.removeAllListeners('error'); plain.setTimeout(0);
      socket = await new Promise((resolve, reject) => {
        const s = tls.connect({ socket: plain, ...tlsOpts });
        s.once('error', (e) => reject(new SmtpError(`Couldn’t start TLS with the SMTP server: ${e.message}`, { stage: 'starttls' })));
        s.once('secureConnect', () => resolve(s));
      });
      reader = replyReader();
      attach(socket);
      encrypted = true;
      caps = await ehlo();
    }
    if (opts.user) {
      const local = ['localhost', '127.0.0.1', '::1'].includes(host);
      if (!encrypted && security !== 'none' && !local) throw new SmtpError('The SMTP server doesn’t offer encryption (STARTTLS), so the password wasn’t sent. Use port 465 or 587, or set SMTP_SECURE=none for a trusted relay.', { stage: 'starttls' });
      const auth = [...caps].find((c) => c.startsWith('AUTH')) || '';
      const user = String(opts.user); const pass = String(opts.pass ?? '');
      if (/\bPLAIN\b/.test(auth) || !/\bLOGIN\b/.test(auth)) {
        write(`AUTH PLAIN ${Buffer.from(`\0${user}\0${pass}`).toString('base64')}`);
        await expect('sign-in', [235]);
      } else {
        write('AUTH LOGIN');
        await expect('sign-in', [334]);
        write(Buffer.from(user).toString('base64'));
        await expect('sign-in', [334]);
        write(Buffer.from(pass).toString('base64'));
        await expect('sign-in', [235]);
      }
    }
    const utf8 = caps.has('SMTPUTF8') && /[^\x00-\x7f]/.test(from + rcpts.join('')) ? ' SMTPUTF8' : '';
    write(`MAIL FROM:<${from}>${caps.has('8BITMIME') ? ' BODY=8BITMIME' : ''}${utf8}`);
    await expect('the sender', [250]);
    const accepted = [];
    let lastRefusal = null;
    for (const r of rcpts) {
      write(`RCPT TO:<${r}>`);
      try { await expect(`the recipient ${r}`, [250, 251]); accepted.push(r); } catch (e) { if (!(e instanceof SmtpError) || !e.code) throw e; lastRefusal = e; }
    }
    if (!accepted.length) throw lastRefusal || new SmtpError('No recipient was accepted', { permanent: true, stage: 'rcpt' });
    write('DATA');
    await expect('the message', [354]);
    socket.write(data);
    const done = await expect('the message', [250]);
    write('QUIT');
    await Promise.race([reader.next().catch(() => {}), new Promise((r) => setTimeout(r, 1000).unref?.())]);
    return { accepted, response: done.lines.join(' ') };
  } finally {
    try { socket?.end(); socket?.destroy(); } catch { /* closed */ }
  }
}
