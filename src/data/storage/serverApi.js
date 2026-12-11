/**
 * Calls to the WorkDrive server (server mode only; see ./mode.js). Every call sends the session cookie and
 * the `x-workdrive` header the server requires on changes (a cross-site page can't add it).
 * Failed calls throw an Error with .status and the server's message.
 */
import { t } from '../../i18n/core.js';

const HEADERS = { 'x-workdrive': '1' };

/** The server answers in English; show its message in the current language (unknown messages stay as they are). */
export function translateServerError(msg) {
  let m = msg.match(/^Too many sign-in attempts\. Try again in (\d+) minute\(s\)\.$/);
  if (m) return t('{n, plural, one {Too many sign-in attempts. Try again in # minute.} other {Too many sign-in attempts. Try again in # minutes.}}', { n: Number(m[1]) });
  m = msg.match(/^Too many wrong passwords\. Try again in (\d+) minute\(s\)\.$/);
  if (m) return t('{n, plural, one {Too many wrong passwords. Try again in # minute.} other {Too many wrong passwords. Try again in # minutes.}}', { n: Number(m[1]) });
  m = msg.match(/^Files can be at most (\d+) MB$/);
  if (m) return t('Files can be at most {n} MB', { n: m[1] });
  return t(msg);
}

async function call(method, url, body) {
  const init = { method, credentials: 'same-origin', headers: { ...HEADERS } };
  if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(url, init); } catch {
    const e = new Error(t('Can’t reach the WorkDrive server. Check your connection.')); e.status = 0; throw e;
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    // .serverMessage keeps the server's English text for code that checks it; .message is for people.
    const e = new Error(data.error ? translateServerError(String(data.error)) : t('Request failed ({status})', { status: r.status }));
    e.status = r.status; e.data = data; e.serverMessage = data.error || ''; throw e;
  }
  return data;
}

export const serverApi = {
  me: () => call('GET', '/api/me'),
  state: () => call('GET', '/api/state'),
  setup: (body) => call('POST', '/api/setup', body),
  login: (body) => call('POST', '/api/auth/login', body),
  logout: () => call('POST', '/api/auth/logout', {}),
  verifyPassword: (password) => call('POST', '/api/auth/verify-password', { password }).then((r) => !!r.ok),
  changePassword: (current, next) => call('POST', '/api/auth/password', { current, next }),
  createUser: (body) => call('POST', '/api/admin/users', body),
  importUsers: (users) => call('POST', '/api/admin/users/import', { users }),
  /** Email someone their invitation again (a new link to choose a password); refused when email isn't set up. */
  resendWelcome: (userId) => call('POST', `/api/admin/users/${encodeURIComponent(userId)}/welcome`, {}),
  backupStatus: () => call('GET', '/api/admin/backup'),
  backupNow: () => call('POST', '/api/admin/backup', {}),
  /** Start a backup and return at once (follow it with backupStatus().progress). */
  backupStart: () => call('POST', '/api/admin/backup', { wait: false }),
  // Email (Admin Console → Email), "Forgot password" and set-password links, health details.
  mailSettings: () => call('GET', '/api/admin/mail'),
  saveMailSettings: (body) => call('PUT', '/api/admin/mail', body),
  testMail: (to) => call('POST', '/api/admin/mail/test', { to }),
  forgotPassword: (email) => call('POST', '/api/auth/forgot', { email }),
  checkResetLink: (token) => call('POST', '/api/auth/reset/check', { token }),
  resetWithLink: (token, password) => call('POST', '/api/auth/reset', { token, password }),
  healthDetails: () => call('GET', '/api/admin/health'),
  /** Admin Console figures over the whole workspace (storage, labels, data protection), not just what the admin can open. */
  adminStats: () => call('GET', '/api/admin/stats'),
  /** What offboarding someone would hand over, counted on the server (their private files included). */
  offboardSummary: (userId) => call('GET', `/api/admin/users/${encodeURIComponent(userId)}/offboard-summary`),
  twoFactor: (body) => call('POST', '/api/auth/2fa', body),
  resetPassword: (userId, password) => call('POST', `/api/admin/users/${encodeURIComponent(userId)}/password`, { password }),
  ops: (ops) => call('POST', '/api/ops', { ops }),
  files: () => call('GET', '/api/files'),
  itemContent: (itemId) => call('GET', `/api/items/${encodeURIComponent(itemId)}/content`),
  versionContent: (itemId, versionId) => call('GET', `/api/items/${encodeURIComponent(itemId)}/versions/${encodeURIComponent(versionId)}`),
  openLink: (token) => call('GET', `/api/links/${encodeURIComponent(token)}`),
  /** A file's contents through a share link (a shared folder's files come without them). */
  linkContent: (token, itemId) => call('GET', `/api/links/${encodeURIComponent(token)}/content/${encodeURIComponent(itemId)}`),
  unlockLink: (token, password) => call('POST', `/api/links/${encodeURIComponent(token)}/unlock`, { password }),
  logLink: (token, body) => call('POST', `/api/links/${encodeURIComponent(token)}/log`, body),
  /** A .zip the server streams: { name, entries: [{ path, id, local? }], empty, link? } -> { id, need: [entry index] }. */
  zipStart: (body) => call('POST', '/api/zips', body),
  /** The bytes of one entry the server asked for (need). */
  async zipPart(jobId, n, blob) {
    let r;
    try {
      r = await fetch(`/api/zips/${encodeURIComponent(jobId)}/parts/${n}`, { method: 'PUT', credentials: 'same-origin', headers: { ...HEADERS, 'content-type': 'application/octet-stream' }, body: blob });
    } catch {
      const e = new Error(t('Can’t reach the WorkDrive server. Check your connection.')); e.status = 0; throw e;
    }
    if (!r.ok) {
      const data = await r.json().catch(() => ({}));
      const e = new Error(data.error ? translateServerError(String(data.error)) : t('Request failed ({status})', { status: r.status }));
      e.status = r.status; e.data = data; throw e;
    }
  },
};
/** Where the browser downloads a prepared .zip from (see serverApi.zipStart). */
export const zipUrl = (jobId) => `/api/zips/${encodeURIComponent(jobId)}`;

/** URL of stored bytes: the user's own route, or through a share link for visitors. */
export const fileUrl = (key, linkToken = null) => (linkToken
  ? `/api/links/${encodeURIComponent(linkToken)}/files/${encodeURIComponent(key)}`
  : `/api/files/${encodeURIComponent(key)}`);
