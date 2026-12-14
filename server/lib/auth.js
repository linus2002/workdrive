/**
 * Accounts and sign-in: scrypt password hashes, cookie sessions, and a simple login rate limit.
 * The cookie holds a random token; the database only keeps its SHA-256, so a copy of the database
 * can't be used to sign in.
 */
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
export const MIN_PASSWORD = 8;
export const COOKIE = 'wd_session';
const DAY = 86400000;
const REMEMBER_MS = 30 * DAY; // "Keep me signed in"
const SESSION_MS = DAY; // otherwise: a day without activity, and the cookie ends with the browser
/**
 * The organization's idle timeout (Admin Console -> Permission policies -> Session timeout, in minutes; 0 = none)
 * counts from the last request made with the session. A session's last-seen time moves at most once a minute and
 * the app reports input at most once a minute too, so a session is ended this much after the timeout, never
 * before: the app open in a browser signs itself out on time (its own timer) and says why.
 */
export const IDLE_GRACE_MS = 2 * 60000;
/** ended_by of a session the server ended because it went unused for longer than the idle timeout. */
export const ENDED_IDLE = 'idle';

/**
 * Password hashing (scrypt, PBKDF2) is deliberately slow and runs on libuv's small thread pool, which file reads
 * and writes share. Only a few run at once; a short queue waits, and beyond that requests are turned away at
 * once (HTTP 503) — so a flood of sign-in or link-password attempts can't stall every upload and download.
 */
const HASH_ACTIVE = 2;
const HASH_QUEUE = 100;
let hashRunning = 0;
const hashWaiting = [];
export class BusyError extends Error {
  constructor() { super('The server is busy. Try again in a moment.'); this.status = 503; }
}
async function hashSlot(fn) {
  if (hashRunning >= HASH_ACTIVE) {
    if (hashWaiting.length >= HASH_QUEUE) throw new BusyError();
    await new Promise((resolve) => hashWaiting.push(resolve));
  } else hashRunning++;
  try { return await fn(); } finally {
    const next = hashWaiting.shift();
    if (next) next(); else hashRunning--;
  }
}

export async function hashPassword(plain) {
  return hashSlot(() => hashPasswordNow(plain));
}
async function hashPasswordNow(plain) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(String(plain), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(plain, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  if (String(plain ?? '').length > 1000) return false;
  const got = await hashSlot(() => scrypt(String(plain), Buffer.from(salt, 'base64'), want.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 }));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/** Check a password against nothing, taking as long as a real check (no "which emails exist" timing hint). */
let dummyHash = null;
export async function burnTime(plain) {
  dummyHash ||= await hashPasswordNow('not-a-real-password');
  await verifyPassword(plain, dummyHash);
}

// The passwords people try first: refused for a password someone picks for themselves.
const COMMON = new Set(`password password1 password12 password123 password1234 passw0rd p@ssw0rd p@ssword 12345678 123456789
1234567890 0123456789 11111111 00000000 87654321 qwertyui qwerty12 qwerty123 qwertyuiop 1q2w3e4r 1qaz2wsx asdfghjk
asdfasdf zxcvbnm1 iloveyou iloveyou1 sunshine princess football baseball welcome1 welcome123 letmein1 admin123 admin1234
administrator abc12345 abcd1234 abcdefgh changeme changeme1 trustno1 starwars dragon12 monkey12 superman batman123
computer internet whatever master12 freedom1 shadow12 michael1 jennifer jordan23 hello123 test1234 testtest secret12
pilipinas philippines manila123 mahalkita iloveyou2 getmeds workdrive workdrive1 company1 company123 summer2026 winter2026
spring2026 autumn2026 january1 december1 qazwsxedc`.split(/\s+/));
/**
 * Why a password someone chose for themselves is too easy to guess (null when fine): a well-known password, one
 * character repeated, a straight run (12345678, abcdefgh), or their own name or email.
 */
export function weakPassword(pw, { email = '', name = '' } = {}) {
  const p = String(pw || '').toLowerCase();
  const tooEasy = 'This password is too easy to guess. Use a few words together, or mix in something only you would know.';
  if (COMMON.has(p) || COMMON.has(p.replace(/[!.?@#$]+$/, ''))) return tooEasy;
  if (/^(.)\1+$/.test(p)) return tooEasy;
  const run = '0123456789abcdefghijklmnopqrstuvwxyz'; const back = [...run].reverse().join('');
  if (p.length >= 6 && (run.includes(p) || back.includes(p) || 'qwertyuiopasdfghjklzxcvbnm'.includes(p))) return tooEasy;
  const local = String(email).toLowerCase().split('@')[0].replace(/[^a-z0-9]/g, '');
  const parts = [local, ...String(name).toLowerCase().split(/\s+/)].filter((x) => x.length >= 4);
  if (parts.some((x) => p.replace(/[^a-z0-9]/g, '').includes(x) && p.length - x.length < 4)) return 'Don’t use your own name or email as most of your password.';
  return null;
}
export const passwordProblem = (pw) => (typeof pw !== 'string' || pw.length < MIN_PASSWORD ? `Password must be at least ${MIN_PASSWORD} characters` : pw.length > 200 ? 'Password is too long' : null);

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const newId = (prefix) => `${prefix}_${crypto.randomBytes(9).toString('base64url')}`;

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { out[k] = part.slice(i + 1).trim(); }
  }
  return out;
}

export function cookieHeader(name, value, { maxAge = null, secure = false, path = '/' } = {}) {
  let c = `${name}=${encodeURIComponent(value)}; Path=${path}; HttpOnly; SameSite=Lax`;
  if (maxAge != null) c += `; Max-Age=${Math.floor(maxAge / 1000)}`;
  if (secure) c += '; Secure';
  return c;
}

/** Short device label from a User-Agent ("Edge on Windows"). */
export function deviceOf(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

export function createSessions(db) {
  return {
    /** New session for userId. Returns { token, session }. */
    create(userId, { remember = true, device = '', ip = '' } = {}) {
      const token = randomToken();
      const now = Date.now();
      const session = { tokenHash: sha256(token), id: newId('ss'), userId, createdAt: now, expiresAt: now + (remember ? REMEMBER_MS : SESSION_MS), device, ip, remember };
      db.insertSession(session);
      return { token, session };
    },
    /**
     * The live session for a cookie token (sliding expiry), or null. Signing in again (in another browser, or
     * through the API) never ends or limits a person's other sessions.
     * idleMs: the organization's session timeout (0 = none); a session quiet for longer is ended (see IDLE_GRACE_MS).
     */
    resolve(token, idleMs = 0) {
      if (!token || typeof token !== 'string' || token.length > 200) return null;
      const h = sha256(token);
      const s = db.sessionByToken(h);
      const now = Date.now();
      if (!s || s.ended_at || s.expires_at < now) return null;
      if (idleMs > 0 && now - s.last_seen > idleMs + IDLE_GRACE_MS) { db.endSession(s.id, ENDED_IDLE); return null; }
      // Refresh at most once a minute.
      if (now - s.last_seen > 60000) db.touchSession(h, now, now + (s.remember ? REMEMBER_MS : SESSION_MS));
      return s;
    },
    /** Why a cookie token no longer signs in: 'idle' (ended for inactivity), 'ended', 'expired', or null. */
    whyEnded(token) {
      if (!token || typeof token !== 'string' || token.length > 200) return null;
      const s = db.sessionByToken(sha256(token));
      if (!s) return null;
      if (s.ended_at) return s.ended_by === ENDED_IDLE ? 'idle' : 'ended';
      return s.expires_at < Date.now() ? 'expired' : null;
    },
    end: (id, by) => db.endSession(id, by),
    endAllFor: (userId, by) => db.endUserSessions(userId, by),
    maxAge: (remember) => (remember ? REMEMBER_MS : null),
  };
}

/**
 * Failed sign-ins: at most `max` failures per email and per IP address in `windowMs`. A success clears the
 * email's count. In memory only (restarting the server resets it), which is fine for one server.
 */
export function createRateLimiter({ max = 8, windowMs = 15 * 60000 } = {}) {
  const fails = new Map(); // key -> [timestamps]
  const recent = (k) => (fails.get(k) || []).filter((t) => Date.now() - t < windowMs);
  /**
   * Keys whose attempts are all older than the window are forgotten, so the map can't grow with every address or
   * email ever tried. Runs at most once a minute (or whenever the map gets large), from the calls themselves.
   */
  let prunedAt = Date.now();
  const prune = (force = false) => {
    const now = Date.now();
    if (!force && now - prunedAt < 60000 && fails.size < 10000) return;
    prunedAt = now;
    for (const [k, ts] of fails) {
      const live = ts.filter((t) => now - t < windowMs);
      if (!live.length) fails.delete(k); else if (live.length !== ts.length) fails.set(k, live);
    }
  };
  return {
    prune: () => prune(true),
    get size() { return fails.size; },
    /** null when allowed, otherwise seconds until the next try. */
    check(...keys) {
      for (const k of keys) {
        const r = recent(k);
        if (r.length >= max) return Math.ceil((r[0] + windowMs - Date.now()) / 1000);
      }
      return null;
    },
    fail(...keys) { prune(); for (const k of keys) { const r = recent(k); r.push(Date.now()); fails.set(k, r); } },
    /**
     * Count an attempt before checking it (the check takes time, and requests sent all at once must not all slip
     * through before the first failure is counted). Returns a function that takes the attempt back (it succeeded).
     */
    reserve(...keys) {
      prune();
      const at = Date.now();
      for (const k of keys) { const r = recent(k); r.push(at); fails.set(k, r); }
      return () => { for (const k of keys) { const r = fails.get(k); const i = r ? r.lastIndexOf(at) : -1; if (i >= 0) r.splice(i, 1); } };
    },
    clear(k) { fails.delete(k); },
  };
}

/** HMAC of a value with the installation's secret (signs share-link unlock cookies). */
export const sign = (secret, value) => crypto.createHmac('sha256', secret).update(value).digest('base64url');
export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Check a share-link password digest made in the browser (PBKDF2-SHA256, see src/data/storage/secrets.js). */
export async function verifyLinkSecret(plain, stored) {
  if (!stored) return false;
  if (typeof stored === 'string') return safeEqual(String(plain), stored);
  if (stored.alg !== 'pbkdf2-sha256' || !stored.salt || !stored.hash) return false;
  // Only the parameters the browser uses (see linkSecretProblem): a stored digest can't make a check cost minutes.
  const iter = stored.iter || 150000;
  if (!Number.isInteger(iter) || iter < 10000 || iter > 1000000) return false;
  const want = Buffer.from(String(stored.hash), 'base64');
  if (!want.length || want.length > 64) return false;
  if (String(plain ?? '').length > 1000) return false;
  const got = await hashSlot(() => promisify(crypto.pbkdf2)(String(plain), Buffer.from(String(stored.salt), 'base64'), iter, want.length, 'sha256'));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
