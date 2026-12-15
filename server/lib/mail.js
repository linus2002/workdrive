/**
 * Email: settings, a queue that survives restarts, and the messages WorkDrive sends.
 *
 * Settings come from the environment (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_SECURE,
 * PUBLIC_URL) and an admin can override any of them in Admin Console → Email (kept in the database's meta table;
 * the password is never sent back to a browser). Without a server and a sender address, email is off: nothing is
 * queued and everything else works as before.
 *
 * Queue (table mail_queue): each message is stored first, then sent by a background loop. A failed attempt is
 * tried again later (1 min, 5 min, 15 min, 1 h, 3 h, 6 h …); after MAX_ATTEMPTS, or when the server refuses the
 * address outright, it is marked failed. Sent messages are kept for 30 days (for the counts in the admin console).
 */
import crypto from 'node:crypto';
import { sendMail as smtpSend, securityOf, cleanAddress, parseMailbox } from './smtp.js';

const BACKOFF_MIN = [1, 5, 15, 60, 180, 360, 720, 1440];
export const MAX_ATTEMPTS = 8;
const SETTINGS_KEY = 'mail_settings';
const FIELDS = ['host', 'port', 'secure', 'user', 'pass', 'from', 'publicUrl'];
const ENV = { host: 'SMTP_HOST', port: 'SMTP_PORT', secure: 'SMTP_SECURE', user: 'SMTP_USER', pass: 'SMTP_PASS', from: 'SMTP_FROM', publicUrl: 'PUBLIC_URL' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const oneLine = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * One email in WorkDrive's look: a heading, paragraphs, an optional button, a footer. Returns { text, html }.
 * Everything passed in is plain text (escaped here).
 */
export function renderEmail({ org = 'WorkDrive', heading, paragraphs = [], button = null, footer = '' }) {
  const text = [heading, '', ...paragraphs.flatMap((p) => [p, '']), ...(button ? [`${button.label}: ${button.url}`, ''] : []), footer ? `—\n${footer}` : ''].join('\n').trim();
  const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#f4f6fb;font-family:Segoe UI,Arial,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:10px;border:1px solid #e5e7eb">
<tr><td style="padding:20px 28px;border-bottom:1px solid #eef0f4;font-weight:600;font-size:15px;color:#1e3a8a">${esc(org)} · WorkDrive</td></tr>
<tr><td style="padding:24px 28px">
<h1 style="margin:0 0 14px;font-size:19px;line-height:1.35">${esc(heading)}</h1>
${paragraphs.map((p) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.55">${esc(p)}</p>`).join('\n')}
${button ? `<p style="margin:20px 0"><a href="${esc(button.url)}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600;font-size:14px">${esc(button.label)}</a></p>
<p style="margin:0;font-size:12px;color:#6b7280;word-break:break-all">${esc(button.url)}</p>` : ''}
</td></tr>
${footer ? `<tr><td style="padding:14px 28px;border-top:1px solid #eef0f4;font-size:12px;color:#6b7280">${esc(footer)}</td></tr>` : ''}
</table></td></tr></table></body></html>`;
  return { text, html };
}

/**
 * createMailer({ db, ws, env, log, send, now }) — db: lib/db.js (its .raw holds the queue), ws: the Workspace
 * (people, their notification settings, the organization's name). send(opts, msg) is the SMTP client (tests swap it).
 */
export function createMailer({ db, ws, env = process.env, log = console, send = smtpSend, pollMs = 30000 }) {
  const raw = db.raw;
  raw.exec(`
CREATE TABLE IF NOT EXISTS mail_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT, to_addr TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL, html TEXT,
  kind TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL, last_error TEXT, created_at INTEGER NOT NULL, sent_at INTEGER
);
CREATE INDEX IF NOT EXISTS mail_queue_due ON mail_queue(status, next_at);
CREATE TABLE IF NOT EXISTS mail_marks (key TEXT PRIMARY KEY, at INTEGER NOT NULL);
`);
  const q = (sql) => raw.prepare(sql);
  const st = {
    insert: q('INSERT INTO mail_queue (to_addr, subject, text, html, kind, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    due: q("SELECT * FROM mail_queue WHERE status = 'pending' AND next_at <= ? ORDER BY next_at, id LIMIT 20"),
    sent: q("UPDATE mail_queue SET status = 'sent', sent_at = ?, attempts = attempts + 1, last_error = NULL, html = NULL, text = '' WHERE id = ?"),
    retry: q('UPDATE mail_queue SET attempts = attempts + 1, next_at = ?, last_error = ? WHERE id = ?'),
    failed: q("UPDATE mail_queue SET status = 'failed', attempts = attempts + 1, last_error = ? WHERE id = ?"),
    counts: q('SELECT status, COUNT(*) AS n FROM mail_queue GROUP BY status'),
    sentSince: q("SELECT COUNT(*) AS n FROM mail_queue WHERE status = 'sent' AND sent_at >= ?"),
    failedSince: q("SELECT COUNT(*) AS n FROM mail_queue WHERE status = 'failed' AND created_at >= ?"),
    retrying: q("SELECT COUNT(*) AS n FROM mail_queue WHERE status = 'pending' AND attempts > 0"),
    lastError: q("SELECT last_error, created_at FROM mail_queue WHERE last_error IS NOT NULL ORDER BY id DESC LIMIT 1"),
    oldest: q("SELECT MIN(created_at) AS t FROM mail_queue WHERE status = 'pending'"),
    prune: q("DELETE FROM mail_queue WHERE (status = 'sent' AND sent_at < ?) OR (status = 'failed' AND created_at < ?)"),
    markGet: q('SELECT at FROM mail_marks WHERE key = ?'),
    markSet: q('INSERT INTO mail_marks (key, at) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET at = excluded.at'),
    markPrune: q('DELETE FROM mail_marks WHERE at < ?'),
  };

  // ---- settings ----
  const stored = () => { try { return JSON.parse(db.metaGet(SETTINGS_KEY) || '{}') || {}; } catch { return {}; } };
  const fromEnv = () => Object.fromEntries(FIELDS.map((f) => [f, env[ENV[f]] ?? '']));
  /** What is in force: each field from the admin's override when set, otherwise from the environment. */
  function settings() {
    const e = fromEnv(); const o = stored();
    const out = {};
    for (const f of FIELDS) out[f] = o[f] != null && o[f] !== '' ? String(o[f]) : String(e[f] ?? '');
    out.disabled = !!o.disabled;
    out.publicUrl = out.publicUrl.replace(/\/+$/, '');
    return out;
  }
  const smtpOpts = (s = settings()) => ({
    host: s.host, port: Number(s.port) || undefined, security: securityOf(s.secure, s.port), user: s.user || '', pass: s.pass || '',
    tls: env.SMTP_TLS_VERIFY === '0' ? { rejectUnauthorized: false } : {},
  });
  /** Email can be sent: a server and a valid sender are set, and an admin hasn't turned it off. */
  const enabled = () => { const s = settings(); return !s.disabled && !!s.host && !!parseMailbox(s.from).address; };
  /** The app's address for links in emails (PUBLIC_URL, or what an admin set); null when not known. */
  const linkBase = () => { const u = settings().publicUrl; return /^https?:\/\/[^\s/]+/i.test(u) ? u : null; };

  /** For the admin console: every field and where it comes from; the password only as "set" / "not set". */
  function publicSettings() {
    const e = fromEnv(); const o = stored(); const s = settings();
    const fields = {};
    for (const f of FIELDS) {
      if (f === 'pass') continue;
      fields[f] = { value: s[f], source: o[f] != null && o[f] !== '' ? 'admin' : e[f] ? 'env' : '' };
    }
    return {
      enabled: enabled(), disabled: s.disabled, fields,
      pass: { set: !!s.pass, source: o.pass ? 'admin' : e.pass ? 'env' : '' },
      security: securityOf(s.secure, s.port), linkBase: linkBase(),
    };
  }
  /** Save the admin's overrides. patch: fields to set ('' clears an override, so the environment's value is used). */
  function saveSettings(patch) {
    const o = stored();
    for (const f of FIELDS) {
      if (!(f in patch)) continue;
      const v = patch[f] == null ? '' : String(patch[f]).replace(/[\r\n\0]/g, '').trim().slice(0, 500);
      if (v === '') delete o[f]; else o[f] = v;
    }
    if ('disabled' in patch) o.disabled = !!patch.disabled;
    if (o.from && !parseMailbox(o.from).address) throw new Error('The sender address isn’t valid. Use name@example.com or "Name <name@example.com>".');
    if (o.port && !(Number(o.port) > 0 && Number(o.port) < 65536)) throw new Error('The port must be a number from 1 to 65535.');
    if (o.publicUrl && !/^https?:\/\/[^\s/]+/i.test(o.publicUrl)) throw new Error('The WorkDrive address must start with https:// or http://');
    db.metaSet(SETTINGS_KEY, JSON.stringify(o));
    return publicSettings();
  }

  // ---- queue ----
  let timer = null;
  let busy = null;
  let lastSentAt = null;
  let consecutiveFailures = 0;

  /** Queue one message (to: one address). Returns the queue id, or null when email is off or the address isn't one. */
  function enqueue({ to, subject, text, html = null, kind = '' }) {
    if (!enabled()) return null;
    const addr = cleanAddress(to);
    if (!addr) return null;
    const r = st.insert.run(addr, oneLine(subject, 250), String(text || ''), html, kind, Date.now(), Date.now());
    kick();
    return Number(r.lastInsertRowid);
  }
  const kick = () => { if (!busy) setImmediate(() => { processQueue().catch((e) => log.error?.(`Email queue: ${e.message}`)); }); };

  /** Send what is due (one at a time). Resolves when this pass is done. */
  function processQueue() {
    if (busy) return busy;
    const pass = (async () => {
        for (;;) {
          if (!enabled()) return;
          const rows = st.due.all(Date.now());
          if (!rows.length) return;
          const s = settings();
          for (const row of rows) {
            try {
              await send(smtpOpts(s), { from: s.from, to: row.to_addr, subject: row.subject, text: row.text, html: row.html || undefined }); // eslint-disable-line no-await-in-loop
              st.sent.run(Date.now(), row.id);
              lastSentAt = Date.now(); consecutiveFailures = 0;
            } catch (e) {
              consecutiveFailures++;
              const msg = oneLine(e?.message || e, 500);
              if (e?.permanent || row.attempts + 1 >= MAX_ATTEMPTS) { st.failed.run(msg, row.id); log.error?.(`Email to ${row.to_addr} failed for good: ${msg}`); }
              else { st.retry.run(Date.now() + BACKOFF_MIN[Math.min(row.attempts, BACKOFF_MIN.length - 1)] * 60000, msg, row.id); log.warn?.(`Email to ${row.to_addr} failed, will retry: ${msg}`); }
              // The server is down or refusing everything: stop this pass, the next one tries again.
              if (!e?.permanent) return;
            }
          }
        }
    })();
    // Cleared once the pass is over (set first: a pass with nothing to send ends before this line runs).
    busy = pass.finally(() => { busy = null; });
    return busy;
  }

  function stats() {
    const counts = Object.fromEntries(st.counts.all().map((r) => [r.status, r.n]));
    const dayAgo = Date.now() - 86400000;
    const le = st.lastError.get();
    return {
      enabled: enabled(), pending: counts.pending || 0, retrying: st.retrying.get().n, failed: counts.failed || 0,
      failed24h: st.failedSince.get(dayAgo).n, sent24h: st.sentSince.get(dayAgo).n, oldestPendingAt: st.oldest.get()?.t || null,
      lastSentAt, consecutiveFailures, lastError: le ? { message: le.last_error, at: le.created_at } : null,
    };
  }

  /** Send a test message now (not queued), so the admin sees at once whether the settings work. */
  async function sendTest(to, override = null) {
    const s = { ...settings(), ...(override || {}) };
    if (!s.host) throw new Error('Set the SMTP server first.');
    if (!parseMailbox(s.from).address) throw new Error('Set a valid sender address first.');
    const addr = cleanAddress(to);
    if (!addr) throw new Error('Enter a valid email address.');
    const m = renderEmail({ org: orgName(), heading: 'Test email from WorkDrive', paragraphs: ['If you can read this, WorkDrive can send email with these settings.'] });
    await send(smtpOpts(s), { from: s.from, to: addr, subject: `Test email from ${orgName()} WorkDrive`, ...m });
    lastSentAt = Date.now(); consecutiveFailures = 0;
    return { ok: true };
  }

  // ---- once-only marks (an expiring link is announced once; alerts are throttled) ----
  const marked = (key) => st.markGet.get(key)?.at ?? null;
  const mark = (key) => st.markSet.run(key, Date.now());

  // ---- the messages ----
  const orgName = () => oneLine(ws.org?.name, 120) || 'WorkDrive';
  const userOf = (id) => ws.userRows.get(id) || null;
  const nameOf = (id) => oneLine(userOf(id)?.name, 120) || 'Someone';
  const url = (p) => (linkBase() ? `${linkBase()}${p}` : null);
  const footerFor = () => `You get this because you use ${orgName()} WorkDrive. Change which emails you get in Settings → Notifications.`;
  /** May this person get notification emails (active, has an address, hasn't turned them off)? */
  function wantsEmail(userId, key) {
    const u = userOf(userId);
    if (!u || u.status !== 'active') return false;
    const n = ws.prefsOf(userId)?.settings?.notifications || {};
    if (n.email === false) return false;
    return !key || n[key] !== false;
  }
  const sendTo = (userId, subject, body, kind) => {
    const u = userOf(userId);
    if (!u) return null;
    return enqueue({ to: u.email, subject, kind, ...renderEmail({ org: orgName(), ...body }) });
  };

  /**
   * New in-app notifications (from a batch of changes) that also go out by email: shares, access requests, mentions
   * and approval requests. The in-app notification already respects the person's choices (shares/comments); email also needs
   * "Email notifications" on.
   */
  function notifyNotes(notes) {
    if (!enabled() || !notes?.length) return;
    for (const n of notes) {
      try {
        const actor = nameOf(n.actorId);
        const link = n.link ? url(n.link) : url('/');
        if (n.type === 'share' && wantsEmail(n.userId, 'shares')) {
          const what = /^shared "(.*)" with you/.exec(n.text)?.[1] || 'a file';
          sendTo(n.userId, `${actor} shared "${oneLine(what, 120)}" with you`, {
            heading: `${actor} shared "${oneLine(what, 200)}" with you`,
            paragraphs: [`${actor} ${oneLine(n.text, 600)}`],
            button: link ? { label: 'Open in WorkDrive', url: link } : null, footer: footerFor(),
          }, 'share');
        } else if (n.type === 'access' && wantsEmail(n.userId)) {
          // Someone asks for access: something to act on (like an approval request), so only "Email notifications" counts.
          const what = /^asked for access to "(.*)"/.exec(n.text)?.[1] || 'a file';
          sendTo(n.userId, `${actor} asked for access to "${oneLine(what, 120)}"`, {
            heading: `${actor} asked for access to "${oneLine(what, 200)}"`,
            paragraphs: [`${actor} ${oneLine(n.text, 600)}`],
            button: link ? { label: 'Review sharing', url: link } : null, footer: footerFor(),
          }, 'access-request');
        } else if (n.type === 'comment' && /^mentioned you/.test(n.text) && wantsEmail(n.userId, 'comments')) {
          const what = /^mentioned you on "(.*?)":/.exec(n.text)?.[1] || 'a file';
          sendTo(n.userId, `${actor} mentioned you on "${oneLine(what, 120)}"`, {
            heading: `${actor} mentioned you`, paragraphs: [`${actor} ${oneLine(n.text, 600)}`],
            button: link ? { label: 'See the comment', url: link } : null, footer: footerFor(),
          }, 'mention');
        } else if (n.type === 'approval' && wantsEmail(n.userId)) {
          const what = /"(.*)"/.exec(n.text)?.[1] || 'a file';
          const reminder = /^reminded you/.test(n.text);
          sendTo(n.userId, `${actor} ${reminder ? 'reminded you to approve' : 'asked you to approve'} "${oneLine(what, 120)}"`, {
            heading: reminder ? 'Reminder: your approval is requested' : 'Your approval is requested', paragraphs: [`${actor} ${oneLine(n.text, 600)}`],
            button: link ? { label: 'Review', url: link } : null, footer: footerFor(),
          }, 'approval');
        }
      } catch (e) { log.error?.(`Couldn’t prepare an email: ${e.message}`); }
    }
  }

  /** An approval request was decided (approved / rejected): the person who asked hears about it. */
  function approvalDecided(a, deciderId) {
    if (!enabled() || !a || a.requestedBy === deciderId || !wantsEmail(a.requestedBy)) return;
    const it = ws.items[a.itemId];
    const what = oneLine(it?.name || 'your file', 200);
    const ok = a.status === 'approved';
    const notes = (Array.isArray(a.approvers) ? a.approvers : []).filter((p) => p.comment).map((p) => `${nameOf(p.userId)}: “${oneLine(p.comment, 300)}”`);
    sendTo(a.requestedBy, ok ? `"${oneLine(what, 120)}" was approved` : `"${oneLine(what, 120)}" was rejected`, {
      heading: ok ? `"${what}" was approved` : `"${what}" was rejected`,
      paragraphs: [ok ? `${nameOf(deciderId)} approved your request.` : `${nameOf(deciderId)} rejected your request.`, ...notes],
      button: url('/approvals') ? { label: 'See approvals', url: url('/approvals') } : null, footer: footerFor(),
    }, 'approval-decision');
  }

  /**
   * Called before a batch of changes is applied; the function it returns, after. Emails what the batch caused:
   * the new in-app notifications (see notifyNotes) and approvals that were just decided. Never throws.
   */
  function watchOps(userId, ops) {
    if (!enabled()) return () => {};
    const notesBefore = ws.lists.get('notifications')?.map;
    const approvals = new Map();
    const al = ws.lists.get('approvals')?.map;
    for (const o of Array.isArray(ops) ? ops : []) if (o?.c === 'approvals' && o.id != null) approvals.set(String(o.id), al?.get(String(o.id))?.v?.status ?? null);
    return () => {
      try {
        const notesNow = ws.lists.get('notifications')?.map;
        // Lists are copied when they change, so an unchanged map means no new notifications.
        if (notesNow && notesNow !== notesBefore) notifyNotes([...notesNow.entries()].filter(([id]) => !notesBefore?.has(id)).map(([, e]) => e.v));
        const an = ws.lists.get('approvals')?.map;
        for (const [id, was] of approvals) {
          const a = an?.get(id)?.v;
          if (was === 'pending' && a && (a.status === 'approved' || a.status === 'rejected')) approvalDecided(a, userId);
        }
      } catch (e) { log.error?.(`Couldn’t prepare emails: ${e.message}`); }
    };
  }

  /** Forgot password: the reset link (one hour). */
  function passwordReset(user, token) {
    const link = url(`/reset-password#${token}`);
    if (!link) return null;
    return enqueue({
      to: user.email, subject: `Reset your ${orgName()} WorkDrive password`, kind: 'reset',
      ...renderEmail({
        org: orgName(), heading: 'Reset your password',
        paragraphs: [`Someone asked to reset the password for ${user.email}. If it was you, choose a new password with the button below. The link works once, for one hour.`, 'If it wasn’t you, ignore this email: your password stays the same.'],
        button: { label: 'Choose a new password', url: link },
      }),
    });
  }

  /** A new account: a link to choose a password (seven days). */
  function welcome(user, token, adminId) {
    const link = url(`/reset-password#${token}`);
    if (!link) return null;
    return enqueue({
      to: user.email, subject: `Your ${orgName()} WorkDrive account`, kind: 'welcome',
      ...renderEmail({
        org: orgName(), heading: `Welcome to ${orgName()} WorkDrive`,
        paragraphs: [`${nameOf(adminId)} made you an account (${user.email}). Choose your password to sign in. The link works once, within seven days.`],
        button: { label: 'Choose your password', url: link },
      }),
    });
  }

  /** Share links that stop working within the next day: their owner hears about it once per expiry date. */
  function checkExpiringLinks(now = Date.now(), within = 24 * 3600000) {
    if (!enabled()) return 0;
    let n = 0;
    for (const it of Object.values(ws.items)) {
      const l = it?.link;
      if (!l?.enabled || !l.expires || it.trashed) continue;
      const left = l.expires - now;
      if (left <= 0 || left > within) continue;
      const key = `linkexp:${it.id}:${l.expires}`;
      if (marked(key)) continue;
      mark(key);
      if (!wantsEmail(it.ownerId, 'shares')) continue;
      const hours = Math.max(1, Math.round(left / 3600000));
      sendTo(it.ownerId, `Your share link to "${oneLine(it.name, 120)}" expires soon`, {
        heading: 'A share link expires soon',
        paragraphs: [`The link to "${oneLine(it.name, 200)}" stops working in about ${hours} ${hours === 1 ? 'hour' : 'hours'} (${new Date(l.expires).toUTCString()}).`, 'Open the file’s sharing settings to give it more time, or let it expire.'],
        button: url(`/folders?preview=${it.id}`) ? { label: 'Open the file', url: url(`/folders?preview=${it.id}`) } : null, footer: footerFor(),
      }, 'link-expiry');
      n++;
    }
    return n;
  }

  /**
   * A problem the admins must know about (backup failed, disk filling up, email failing). Sent to every active
   * admin, at most once per `everyMs` for the same key. Returns how many were queued.
   */
  function alertAdmins(key, subject, paragraphs, everyMs = 6 * 3600000) {
    const at = marked(`alert:${key}`);
    if (at && Date.now() - at < everyMs) return 0;
    mark(`alert:${key}`);
    if (!enabled()) return 0;
    let n = 0;
    for (const u of ws.userRows.values()) {
      if (u.role !== 'Admin' || u.status !== 'active') continue;
      if (enqueue({ to: u.email, subject: `[WorkDrive] ${subject}`, kind: 'alert', ...renderEmail({ org: orgName(), heading: subject, paragraphs, button: url('/admin/backups') ? { label: 'Open the Admin Console', url: url('/admin/backups') } : null }) })) n++;
    }
    return n;
  }

  // ---- background ----
  function start() {
    if (timer) return;
    let ticks = 0;
    timer = setInterval(() => {
      processQueue().catch((e) => log.error?.(`Email queue: ${e.message}`));
      if (ticks++ % Math.max(1, Math.round(3600000 / pollMs)) === 0) {
        try { checkExpiringLinks(); } catch (e) { log.error?.(`Checking expiring links: ${e.message}`); }
        try { st.prune.run(Date.now() - 30 * 86400000, Date.now() - 30 * 86400000); st.markPrune.run(Date.now() - 90 * 86400000); } catch { /* next time */ }
      }
    }, pollMs);
    timer.unref?.();
    kick();
  }
  async function stop() { if (timer) clearInterval(timer); timer = null; if (busy) await busy.catch(() => {}); }

  return {
    settings, publicSettings, saveSettings, enabled, linkBase, enqueue, processQueue, stats, sendTest,
    notifyNotes, approvalDecided, watchOps, passwordReset, welcome, checkExpiringLinks, alertAdmins, start, stop,
    /** Mark a key (tests). */
    _mark: mark,
    tokenHash: (t) => crypto.createHash('sha256').update(String(t)).digest('hex'),
  };
}
