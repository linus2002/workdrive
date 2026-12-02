/**
 * Calls to the WorkDrive server (server mode only; see ./mode.js). Every call sends the session cookie and
 * the `x-workdrive` header the server requires on changes (a cross-site page can't add it).
 * Failed calls throw an Error with .status and the server's message.
 */
const HEADERS = { 'x-workdrive': '1' };

async function call(method, url, body) {
  const init = { method, credentials: 'same-origin', headers: { ...HEADERS } };
  if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(url, init); } catch {
    const e = new Error('Can’t reach the WorkDrive server. Check your connection.'); e.status = 0; throw e;
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || `Request failed (${r.status})`); e.status = r.status; e.data = data; throw e; }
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
  resetPassword: (userId, password) => call('POST', `/api/admin/users/${encodeURIComponent(userId)}/password`, { password }),
  ops: (ops) => call('POST', '/api/ops', { ops }),
  files: () => call('GET', '/api/files'),
  openLink: (token) => call('GET', `/api/links/${encodeURIComponent(token)}`),
  unlockLink: (token, password) => call('POST', `/api/links/${encodeURIComponent(token)}/unlock`, { password }),
  logLink: (token, body) => call('POST', `/api/links/${encodeURIComponent(token)}/log`, body),
};

/** URL of stored bytes: the user's own route, or through a share link for visitors. */
export const fileUrl = (key, linkToken = null) => (linkToken
  ? `/api/links/${encodeURIComponent(linkToken)}/files/${encodeURIComponent(key)}`
  : `/api/files/${encodeURIComponent(key)}`);
