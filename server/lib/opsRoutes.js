/**
 * Operations: email settings, "Forgot password" and set-password links, health details for admins, alert emails
 * to admins, and an optional Prometheus-style /metrics.
 *
 * Password links (table password_tokens): a random token is emailed; only its SHA-256 is stored. A link works
 * once, for one hour (forgot password) or seven days (a new account's "choose your password"). Using one ends
 * every session of that account and every other link it had.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createRateLimiter, randomToken, hashPassword, passwordProblem, weakPassword } from './auth.js';

const RESET_MS = 3600000;
const WELCOME_MS = 7 * 86400000;
const MB = 1024 * 1024;
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

/** { free, total } bytes of the disk holding dir (null when the system can't say). */
export function diskOf(dir) {
  try { const s = fs.statfsSync(dir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
}

/**
 * The Monitoring warnings, as patterns: the console translates the pattern with its values (the app's catalogs have
 * these exact sentences); alert emails and older consoles use the English `text`.
 */
export const WARNING_TEXT = {
  diskData: 'Low disk space: {mb} MB free for the data folder.',
  diskBackups: 'Low disk space: {mb} MB free for backups.',
  backupFailed: 'The last backup failed: {error}',
  backupIncomplete: 'The last backup is incomplete: {details}',
  backupStale: 'No successful backup in the last 36 hours.',
  copyFailed: 'The second copy of the last backup failed: {error}',
  mailFailing: 'Email is failing: {error}',
  sameDisk: 'Backups are on the same disk as the data.',
};

/** One warning: { key, text (English), msg (pattern), vars }. */
export function warning(key, msg, vars = {}) {
  return { key, text: msg.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k]))), msg, vars };
}

/**
 * addOpsRoutes(ctx) registers the routes and returns { welcome, healthDetails, metricsText, checkAlerts, stop }.
 * ctx: { route, db, ws, mail, backups, dataDir, send, readJson, HttpError, requireAdmin, sessionOf, ipOf, audit,
 *        broadcast, endSessions(userId), liveCount(), version, minFreeBytes, env, log }
 */
export function addOpsRoutes(ctx) {
  const { route, db, ws, mail, backups, dataDir, send, readJson, HttpError, requireAdmin, ipOf, audit, env = process.env, log = console } = ctx;
  const startedAt = Date.now();
  db.raw.exec(`CREATE TABLE IF NOT EXISTS password_tokens (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER
  ); CREATE INDEX IF NOT EXISTS password_tokens_user ON password_tokens(user_id);`);
  const q = (sql) => db.raw.prepare(sql);
  const st = {
    insert: q('INSERT INTO password_tokens (token_hash, user_id, kind, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'),
    get: q('SELECT * FROM password_tokens WHERE token_hash = ?'),
    useAll: q('UPDATE password_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL'),
    prune: q('DELETE FROM password_tokens WHERE expires_at < ?'),
  };
  const newToken = (userId, kind, ms) => {
    const token = randomToken(32);
    st.prune.run(Date.now() - 86400000);
    st.insert.run(sha(token), userId, kind, Date.now(), Date.now() + ms);
    return token;
  };
  /** The token's row when it can still be used, with its (active) account; otherwise null. */
  const usable = (token) => {
    if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
    const row = st.get.get(sha(token));
    if (!row || row.used_at || row.expires_at < Date.now()) return null;
    const user = db.userById(row.user_id);
    if (!user || user.status !== 'active') return null;
    return { row, user };
  };

  // Forgot password: 5 requests per address per 15 minutes; 3 emails per account per hour (more are dropped
  // silently, so the answer never tells whether the account exists). Wrong link tokens: 20 per address.
  const forgotIp = createRateLimiter({ max: ctx.forgotIpMax ?? 5, windowMs: 15 * 60000 });
  const forgotAcct = createRateLimiter({ max: 3, windowMs: 3600000 });
  const tokenIp = createRateLimiter({ max: 20, windowMs: 15 * 60000 });
  const testLimit = createRateLimiter({ max: 10, windowMs: 15 * 60000 });
  /** "Forgot password" can work: email is on and the app's address is known (links need it). */
  const resetAvailable = () => mail.enabled() && !!mail.linkBase();

  route('POST', '/api/auth/forgot', async (req, res) => {
    const ip = ipOf(req);
    const wait = forgotIp.check(`ip:${ip}`);
    if (wait) throw new HttpError(429, `Too many attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`, { retryAfter: wait });
    forgotIp.fail(`ip:${ip}`);
    const body = await readJson(req, 4096);
    if (!resetAvailable()) { send(res, 200, { ok: false, mail: false }); return; }
    const email = String(body.email || '').trim().toLowerCase().slice(0, 254);
    const user = email ? db.userByEmail(email) : null;
    if (user && user.status === 'active' && !forgotAcct.check(`u:${user.id}`)) {
      forgotAcct.fail(`u:${user.id}`);
      mail.passwordReset(user, newToken(user.id, 'reset', RESET_MS));
      audit(user.id, 'Password reset requested', user.email, 'A reset link was emailed', ip);
    }
    send(res, 200, { ok: true, mail: true });
  });

  route('POST', '/api/auth/reset/check', async (req, res) => {
    const ip = ipOf(req);
    if (tokenIp.check(`ip:${ip}`)) throw new HttpError(429, 'Too many attempts. Try again later.');
    const body = await readJson(req, 4096);
    const u = usable(body.token);
    if (!u) { tokenIp.fail(`ip:${ip}`); throw new HttpError(400, 'This link has expired or was already used. Ask for a new one.', { code: 'link_invalid' }); }
    send(res, 200, { ok: true, email: u.user.email, name: u.user.name, kind: u.row.kind });
  });

  route('POST', '/api/auth/reset', async (req, res) => {
    const ip = ipOf(req);
    if (tokenIp.check(`ip:${ip}`)) throw new HttpError(429, 'Too many attempts. Try again later.');
    const body = await readJson(req, 4096);
    const u = usable(body.token);
    if (!u) { tokenIp.fail(`ip:${ip}`); throw new HttpError(400, 'This link has expired or was already used. Ask for a new one.', { code: 'link_invalid' }); }
    const problem = passwordProblem(body.password) || weakPassword(body.password, { email: u.user.email, name: u.user.name });
    if (problem) throw new HttpError(400, problem, { code: 'weak_password' });
    // Taken before the (slow) hashing, so the same link sent twice at once works only once.
    if (st.useAll.run(Date.now(), u.user.id).changes === 0) throw new HttpError(400, 'This link has expired or was already used. Ask for a new one.', { code: 'link_invalid' });
    db.setPassword(u.user.id, await hashPassword(body.password), false);
    ws.reloadUsers();
    ctx.endSessions(u.user.id);
    audit(u.user.id, u.row.kind === 'welcome' ? 'Password chosen' : 'Password reset', u.user.email, 'With an emailed link · signed out everywhere', ip);
    send(res, 200, { ok: true, email: u.user.email });
    ctx.broadcast();
  });

  /** A new account: email a link to choose a password (when email works). Returns true when queued. */
  function welcome(userId, adminId) {
    if (!resetAvailable()) return false;
    const user = db.userById(userId);
    if (!user || user.status !== 'active') return false;
    return mail.welcome(user, newToken(user.id, 'welcome', WELCOME_MS), adminId) != null;
  }

  // ---- Admin Console → Email ----
  route('GET', '/api/admin/mail', async (req, res) => {
    requireAdmin(req);
    send(res, 200, { settings: mail.publicSettings(), stats: mail.stats() });
  });
  route('PUT', '/api/admin/mail', async (req, res) => {
    const { user } = requireAdmin(req);
    const body = await readJson(req, 16 * 1024);
    let out;
    try { out = mail.saveSettings(body && typeof body === 'object' ? body : {}); } catch (e) { throw new HttpError(400, e.message); }
    audit(user.id, 'Email settings changed', out.fields.host.value || '(none)', [out.enabled ? 'Email on' : 'Email off', 'pass' in body ? 'password changed' : ''].filter(Boolean).join(' · '), ipOf(req));
    mail.processQueue().catch(() => {});
    send(res, 200, { settings: out, stats: mail.stats() });
  });
  route('POST', '/api/admin/mail/test', async (req, res) => {
    const { user } = requireAdmin(req);
    if (testLimit.check(`u:${user.id}`)) throw new HttpError(429, 'Too many test emails. Try again later.');
    testLimit.fail(`u:${user.id}`);
    const body = await readJson(req, 4096);
    try { await mail.sendTest(String(body.to || user.email)); } catch (e) { throw new HttpError(400, `The test email wasn’t sent: ${e.message}`); }
    send(res, 200, { ok: true });
  });

  // ---- health, alerts, metrics ----
  let version = env.APP_VERSION || '';
  if (!version) { try { version = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version; } catch { version = 'unknown'; } }

  function healthDetails() {
    const b = backups.status();
    return {
      version, startedAt, uptimeSec: Math.round((Date.now() - startedAt) / 1000), node: process.version,
      disk: { data: diskOf(dataDir), backups: diskOf(b.dir), minFreeBytes: ctx.minFreeBytes ?? null },
      backup: { enabled: b.enabled, running: b.running, progress: b.progress, dir: b.dir, copyDir: b.copyDir, sameDisk: b.sameDisk, lastAt: b.last?.at ?? null, lastOk: b.last?.ok ?? null, lastError: b.last?.error ?? null, lastSuccessAt: b.lastSuccessAt ?? null },
      mail: mail.stats(),
      live: ctx.liveCount?.() ?? null, users: db.userCount(),
      warnings: warnings(b),
    };
  }
  /** Things an admin should fix (shown in the console and sent as alerts). */
  const lowDiskBytes = Number(env.ALERT_DISK_FREE_MB || 2048) * MB;
  function warnings(b = backups.status()) {
    const out = [];
    const d = diskOf(dataDir);
    if (d && d.free < lowDiskBytes) out.push(warning('disk-data', WARNING_TEXT.diskData, { mb: Math.round(d.free / MB) }));
    const bd = diskOf(b.dir);
    if (bd && !b.sameDisk && bd.free < lowDiskBytes) out.push(warning('disk-backups', WARNING_TEXT.diskBackups, { mb: Math.round(bd.free / MB) }));
    if (b.last?.ok === false) out.push(warning(`backup-failed:${b.last.at}`, WARNING_TEXT.backupFailed, { error: b.last.error }));
    else if (b.last?.ok && b.last.info?.warnings?.length) {
      // Made, but incomplete (stored files missing or changed on disk): not a backup to rely on.
      out.push(warning(`backup-warnings:${b.last.at}`, WARNING_TEXT.backupIncomplete, { details: b.last.info.warnings.join('; ') }));
    } else if (b.enabled && (b.lastSuccessAt ?? b.last?.at) && Date.now() - (b.lastSuccessAt ?? b.last.at) > 36 * 3600000) out.push(warning('backup-stale', WARNING_TEXT.backupStale));
    if (b.last?.ok && b.last.copy?.ok === false) out.push(warning(`backup-copy-failed:${b.last.at}`, WARNING_TEXT.copyFailed, { error: b.last.copy.error }));
    const m = mail.stats();
    if (m.enabled && (m.consecutiveFailures >= 5 || m.failed24h >= 5)) out.push(warning('mail-failing', WARNING_TEXT.mailFailing, { error: m.lastError?.message || 'messages can’t be sent' }));
    if (b.sameDisk) out.push({ ...warning('backup-same-disk', WARNING_TEXT.sameDisk), quiet: true });
    return out;
  }
  /** Email the admins about each problem (each kind at most every 6 hours; a failed backup once per failure). */
  function checkAlerts() {
    for (const w of warnings()) {
      if (w.quiet) continue;
      // A failed (or incomplete) backup's key names that run, so each is reported once; the others repeat every 6 hours.
      const n = mail.alertAdmins(w.key, w.text.replace(/:.*$/, '').replace(/\.$/, ''), [w.text, 'See Admin Console → Monitoring for details.']);
      if (n) log.warn?.(`Alert emailed to admins: ${w.text}`);
    }
  }
  const alertTimer = setInterval(() => { try { checkAlerts(); } catch (e) { log.error?.(`Checking for problems failed: ${e.message}`); } }, 10 * 60000);
  alertTimer.unref?.();

  route('GET', '/api/admin/health', async (req, res) => {
    requireAdmin(req);
    send(res, 200, healthDetails());
  });

  /** Prometheus text format. */
  function metricsText() {
    const h = healthDetails();
    const lines = [];
    const g = (name, help, value, labels = '') => { if (value == null || Number.isNaN(Number(value))) return; lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, `${name}${labels} ${Number(value)}`); };
    g('workdrive_up', 'The server is running.', 1);
    lines.push('# HELP workdrive_info Version.', '# TYPE workdrive_info gauge', `workdrive_info{version="${String(h.version).replace(/["\\\n]/g, '')}"} 1`);
    g('workdrive_uptime_seconds', 'Seconds since the server started.', h.uptimeSec);
    g('workdrive_disk_free_bytes', 'Free bytes on the data disk.', h.disk.data?.free, '{disk="data"}');
    g('workdrive_disk_free_bytes_backups', 'Free bytes on the backup disk.', h.disk.backups?.free);
    g('workdrive_backup_last_ok', 'The last backup succeeded (1) or failed (0).', h.backup.lastOk == null ? null : h.backup.lastOk ? 1 : 0);
    g('workdrive_backup_last_success_timestamp_seconds', 'When the last successful backup finished.', h.backup.lastSuccessAt ? Math.round(h.backup.lastSuccessAt / 1000) : null);
    g('workdrive_backup_running', 'A backup is running.', h.backup.running ? 1 : 0);
    g('workdrive_mail_enabled', 'Email is configured.', h.mail.enabled ? 1 : 0);
    g('workdrive_mail_queue_pending', 'Emails waiting to be sent.', h.mail.pending);
    g('workdrive_mail_failed_24h', 'Emails that failed for good in the last 24 hours.', h.mail.failed24h);
    g('workdrive_mail_consecutive_failures', 'Send attempts that failed in a row.', h.mail.consecutiveFailures);
    g('workdrive_users', 'Accounts.', h.users);
    g('workdrive_live_connections', 'Open live-update streams.', h.live);
    return `${lines.join('\n')}\n`;
  }
  /** GET /metrics with METRICS_TOKEN as a bearer token (or ?token=). Without METRICS_TOKEN it doesn't exist. */
  function serveMetrics(req, res, url) {
    const want = env.METRICS_TOKEN || '';
    if (!want) return false;
    const got = (/^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''))?.[1] || url.searchParams.get('token') || '').trim();
    const a = Buffer.from(sha(got)); const b = Buffer.from(sha(want));
    if (!crypto.timingSafeEqual(a, b)) { res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8', 'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store' }); res.end('Unauthorized'); return true; }
    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(metricsText());
    return true;
  }

  /** A password changed some other way: emailed reset (and welcome) links sent before it no longer work. */
  const revokePasswordLinks = (userId) => { st.useAll.run(Date.now(), userId); };

  return { welcome, resetAvailable, revokePasswordLinks, healthDetails, metricsText, serveMetrics, checkAlerts, warnings, stop() { clearInterval(alertTimer); } };
}
