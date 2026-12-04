/**
 * WorkDrive server: JSON API under /api, live updates (server-sent events), file bytes, share links,
 * and the built app (dist/) for everything else. Node built-ins only (node:http, node:sqlite, node:crypto).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { openDb } from './lib/db.js';
import { Workspace, Reject } from './lib/workspace.js';
import { createFileStore, KEY_RE, itemIdOf } from './lib/files.js';
import {
  COOKIE, parseCookies, cookieHeader, createSessions, createRateLimiter, verifyPassword, burnTime, hashPassword,
  passwordProblem, deviceOf, sign, safeEqual, verifyLinkSecret, randomToken,
} from './lib/auth.js';
import { PAGE_HEADERS, EMBED_HEADERS, HSTS } from './lib/securityHeaders.js';
import { createUser, InputError } from './lib/users.js';
import { createRooms, RoomError } from './lib/rooms.js';
import { accessOf, isTrashedDeep, descendantIds, canEdit, canDownload } from '../src/store/selectors.js';
import { linkStatus } from '../src/utils/sharing.js';
import { hashValue } from '../src/data/sync/core.js';
import { verifyTotp } from '../src/utils/totp.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm',
  '.map': 'application/json', '.gz': 'application/gzip', '.traineddata': 'application/octet-stream', '.mp4': 'video/mp4', '.webp': 'image/webp',
};
// Types a browser would run as a page (scripts) if opened directly: always served as downloads.
const ACTIVE_TYPES = /^(text\/html|application\/xhtml|image\/svg|text\/xml|application\/xml|text\/javascript|application\/javascript)/i;
const LINK_EVENTS = new Set(['viewed', 'downloaded', 'blocked-expired', 'blocked-dlp', 'blocked-limit']);

class HttpError extends Error {
  constructor(status, msg, extra = {}) { super(msg); this.status = status; this.extra = extra; }
}

export function createApp(config = {}) {
  const dataDir = path.resolve(config.dataDir || process.env.DATA_DIR || 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const distDir = path.resolve(config.distDir || 'dist');
  const maxUpload = (config.maxUploadMb ?? Number(process.env.MAX_UPLOAD_MB || 1024)) * 1024 * 1024;
  const secureCookies = config.secureCookies ?? process.env.COOKIE_SECURE === '1';
  const db = openDb(path.join(dataDir, 'workdrive.db'));
  let secret = db.metaGet('cookie_secret');
  if (!secret) { secret = randomToken(32); db.metaSet('cookie_secret', secret); }
  const ws = new Workspace(db);
  const files = createFileStore(dataDir);
  files.cleanTmp();
  // Signing in and out changes the sessions list admins see (Admin Console -> Sessions): note it for live updates.
  const sessionStore = createSessions(db);
  const sessions = {
    ...sessionStore,
    create: (...a) => { const r = sessionStore.create(...a); ws.touchSessions(); return r; },
    end: (...a) => { const r = sessionStore.end(...a); ws.touchSessions(); return r; },
    endAllFor: (...a) => { const r = sessionStore.endAllFor(...a); ws.touchSessions(); return r; },
  };
  // Failed sign-ins: 8 per account, and (since a whole office may share one address) 50 per IP, per 15 minutes.
  const loginLimit = createRateLimiter({ max: config.loginMax ?? 8, windowMs: 15 * 60000 });
  const ipLimit = createRateLimiter({ max: config.loginIpMax ?? 50, windowMs: 15 * 60000 });
  const linkLimit = createRateLimiter({ max: 10, windowMs: 15 * 60000 });
  const logLimit = createRateLimiter({ max: 120, windowMs: 60000 });
  const conns = new Set(); // live update streams: { id, userId, sessionId, res }
  const connById = new Map();

  // ---- helpers ----
  // Behind a proxy, the address it saw is the last one in X-Forwarded-For (anything before it came from the client
  // and can be made up).
  const ipOf = (req) => (config.trustProxy ?? process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean).pop() || '' : '') || req.socket.remoteAddress || '';
  const wantsGzip = (req) => /\bgzip\b/.test(String(req?.headers['accept-encoding'] || ''));
  const send = (res, status, body, headers = {}) => sendJson(res, status, body === undefined ? '' : JSON.stringify(body), headers);
  /** send() for an answer that is already JSON text. */
  const sendJson = (res, status, data, headers = {}) => {
    const head = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Accept-Encoding', ...headers };
    // Big answers (a workspace at sign-in) shrink 5-10x compressed; compressing runs off the main thread.
    if (data.length > 32 * 1024 && wantsGzip(res.req)) {
      zlib.gzip(data, (err, gz) => {
        if (err) { res.writeHead(status, head); res.end(data); return; }
        res.writeHead(status, { ...head, 'Content-Encoding': 'gzip' });
        res.end(gz);
      });
      return;
    }
    res.writeHead(status, head);
    res.end(data);
  };
  const readJson = (req, limit = 64 * 1024 * 1024) => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Request is too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new HttpError(400, 'Invalid JSON')); } });
    req.on('error', reject);
  });
  const sessionOf = (req) => {
    const s = sessions.resolve(parseCookies(req.headers.cookie)[COOKIE], (Number(ws.org?.policies?.sessionTimeout) || 0) * 60000);
    if (!s) return null;
    const user = db.userById(s.user_id);
    if (!user || user.status !== 'active') return null;
    if (!ws.userRows.has(user.id)) ws.reloadUsers(); // added by the create-admin command while running
    return { session: s, user };
  };
  /** The organization requires two-factor sign-in and this person hasn't set it up yet. */
  const needs2fa = (user) => {
    if (!ws.org?.policies?.twoFactor) return false;
    const sec = ws.prefsOf(user.id).settings?.security || {};
    return !(sec.twoFactor && sec.totpSecret);
  };
  /**
   * The signed-in user. When the organization requires two-factor sign-in and they haven't set it up, only what
   * setting it up needs is allowed (`setup`: loading the app, their own settings, the 2FA endpoint).
   */
  const requireUser = (req, { setup = false } = {}) => {
    const a = sessionOf(req);
    if (!a) throw new HttpError(401, 'Sign in to continue');
    if (!setup && needs2fa(a.user)) throw new HttpError(403, 'Set up two-factor authentication to continue (Settings → Security).', { needs2fa: true });
    return a;
  };
  const requireAdmin = (req) => {
    const a = requireUser(req);
    if (a.user.role !== 'Admin') throw new HttpError(403, 'Only admins can do this');
    return a;
  };
  const meOf = (user) => ws.publicUser(user);
  const audit = (actorId, action, target, details = '', ip = '') => {
    ws.record('audit', { id: `a_${randomToken(9)}`, actorId, action, target, details, at: Date.now(), ip });
  };

  // ---- live updates ----
  let pending = null;
  /**
   * Push what changed to every open stream (coalesced: one pass per tick). The workspace keeps a journal of
   * changes, and drain() turns it into the changes each connected person must get, so the cost follows the size
   * of the change, not the size of the workspace times the number of people.
   */
  const broadcast = () => {
    if (pending) return;
    pending = setImmediate(() => {
      pending = null;
      for (const c of [...conns]) if (!ws.userRows.has(c.userId)) closeConn(c, 'signout');
      rooms.recheck(); // anyone who lost access to a file they have open leaves its room
      const connected = new Set([...conns].map((c) => c.userId));
      let out; let resync;
      try {
        ({ out, resync } = ws.drain(connected));
      } catch (e) {
        // Never let working out live updates take the server down: everyone connected starts over instead.
        console.error('Live updates failed; sending fresh snapshots', e);
        out = new Map(); resync = connected;
      }
      const payload = new Map(); // one JSON string per user, shared by their tabs
      for (const c of [...conns]) {
        // Someone whose connection can't keep up (asleep laptop, very slow network) is dropped instead of
        // piling up memory here; their browser reconnects and gets a fresh snapshot.
        if (c.res.writableLength + (c.raw?.writableLength || 0) > 32 * 1024 * 1024) { closeConn(c); continue; }
        if (resync.has(c.userId)) { sendSnapshot(c); continue; }
        const changes = out.get(c.userId);
        if (!changes?.length) continue;
        if (!payload.has(c.userId)) payload.set(c.userId, JSON.stringify({ changes }));
        writeRaw(c.res, 'delta', payload.get(c.userId));
      }
    });
  };
  const sendSnapshot = (c) => {
    const user = ws.userRows.get(c.userId);
    if (!user) return;
    writeRaw(c.res, 'snapshot', `{"state":${ws.snapshotJson(c.userId)},"me":${JSON.stringify(meOf(user))},"sessionId":${JSON.stringify(c.sessionId)},"connId":${JSON.stringify(c.id)}}`);
  };
  // Live co-editing: room events go to one connection (one open tab), see server/lib/rooms.js.
  const rooms = createRooms({
    ws,
    send: (connId, data) => { const c = connById.get(connId); if (c) writeEvent(c.res, 'room', data); },
    changed: () => broadcast(),
  });
  const writeRaw = (res, event, json) => { try { res.write(`event: ${event}\ndata: ${json}\n\n`); } catch { /* closed */ } };
  const writeEvent = (res, event, data) => { try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* closed */ } };
  const dropConn = (c) => { conns.delete(c); connById.delete(c.id); rooms.leaveAll(c.id); };
  const closeConn = (c, event) => { if (event) writeEvent(c.res, event, {}); dropConn(c); try { c.res.end(); } catch { /* closed */ } };
  const endSessionStreams = (pred) => { for (const c of [...conns]) if (pred(c)) closeConn(c, 'signout'); };
  // A real event (not a comment) so browsers can tell a live stream from one a proxy left hanging.
  const heartbeat = setInterval(() => { for (const c of conns) { try { c.res.write('event: ping\ndata: {}\n\n'); } catch { dropConn(c); } } }, 20000);
  // "Last active" times in the sessions list move once a minute while people work.
  const sessionTicker = setInterval(() => { if (conns.size) { ws.touchSessions(); broadcast(); } }, 60000);
  sessionTicker.unref?.();
  heartbeat.unref?.();
  const sweeper = setInterval(() => { db.pruneSessions(Date.now() - 90 * 86400000); cleanOrphanBlobs(); }, 6 * 3600000);
  sweeper.unref?.();

  /** Bytes uploaded for an item that never arrived (upload abandoned): removed after a day. */
  function cleanOrphanBlobs() {
    const cutoff = Date.now() - 86400000;
    for (const b of db.allBlobs()) {
      // Presentation media (item '~media') belongs to decks, not to one item: never an orphan here.
      if (b.item_id !== '~media' && b.created_at < cutoff && !ws.items[b.item_id]) { db.deleteBlob(b.key); files.remove(b.key).catch(() => {}); ws.bytesChanged(b.item_id); }
    }
  }
  async function removeItemBlobs(ids) {
    for (const id of ids) {
      for (const b of db.blobsOfItem(id)) { db.deleteBlob(b.key); await files.remove(b.key).catch(() => {}); }
      ws.bytesChanged(id);
    }
  }

  // ---- share links ----
  const unlockCookieName = (token) => `wdl_${crypto.createHash('sha256').update(token).digest('hex').slice(0, 16)}`;
  const unlockValue = (token, it) => sign(secret, `${token}|${hashValue(it.link?.secretHash || null)}`);
  /** What a visitor may do with the link right now. */
  function linkAccess(req, token) {
    const id = ws.tokens.get(token);
    const it = id && ws.items[id];
    if (!it || isTrashedDeep(ws.items, id) || it.link?.token !== token) return null;
    const who = sessionOf(req);
    const st = linkStatus({ org: ws.org }, it);
    const hasAccess = !!who && accessOf(ws.stateFor(who.user.id), it) !== 'none';
    const unlocked = safeEqual(parseCookies(req.headers.cookie)[unlockCookieName(token)] || '', unlockValue(token, it));
    let allowed = false;
    if (hasAccess) allowed = true;
    else if (st.ok) {
      const audienceOk = st.link.access === 'anyone' || (st.link.access === 'org' && !!who && who.user.role !== 'Guest');
      allowed = audienceOk && (!st.passwordProtected || unlocked);
    }
    return { it, st, who, hasAccess, allowed };
  }
  /** Items a link exposes: the shared item and (for a folder) everything inside it that isn't in Trash. */
  function linkItems(it) {
    const ids = [it.id];
    if (it.type === 'folder') for (const d of descendantIds(ws.items, it.id)) if (!isTrashedDeep(ws.items, d) && ws.items[d].type !== 'shortcut') ids.push(d);
    return ids;
  }
  const CONTENT = ['content', 'html', 'book', 'deck', 'sheet', 'slides', 'dataUrl', 'thumb'];
  /** An item as a link visitor sees it: no sharing details, comments or history; contents only once allowed. */
  function publicItem(it, root, full) {
    const v = { ...it };
    for (const f of ['favoriteBy', 'openedBy', 'lock', 'meta', 'description', 'annotations']) delete v[f];
    Object.assign(v, { favorite: false, lastOpened: null, sharedWith: [], comments: [], linkLog: [], versions: [], labels: [] });
    if (!full) for (const f of CONTENT) delete v[f];
    const own = ws.bytesOf(it.id);
    v._bytes = full && own[it.id] ? { [it.id]: own[it.id] } : {};
    if (it.id === root.id) {
      v.parentId = null;
      v.link = it.link ? { ...it.link, secretHash: it.link.secretHash || it.link.secret ? { alg: 'hidden' } : null } : null;
      delete v.link?.secret;
    } else v.link = null;
    return v;
  }

  // ---- routes ----
  const routes = [];
  const route = (method, pattern, handler) => {
    const keys = [];
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
    routes.push({ method, re, keys, handler });
  };

  route('GET', '/api/health', (req, res) => send(res, 200, { ok: true, mode: 'server', setup: db.userCount() === 0, maxUploadMb: Math.round(maxUpload / 1048576) }));

  // First run: create the first admin from the browser (only while there are no users at all).
  let settingUp = false; // two first-run requests at once must not both create an admin
  route('POST', '/api/setup', async (req, res) => {
    if (db.userCount() > 0 || settingUp) throw new HttpError(409, 'Setup is already done. Sign in instead.');
    const body = await readJson(req);
    if (db.userCount() > 0 || settingUp) throw new HttpError(409, 'Setup is already done. Sign in instead.');
    settingUp = true;
    let id;
    try { id = await createUser(db, { ...body, role: 'Admin' }); } finally { settingUp = false; }
    ws.reloadUsers();
    const { token, session } = sessions.create(id, { remember: true, device: deviceOf(req.headers['user-agent']), ip: ipOf(req) });
    audit(id, 'Workspace set up', body.email, 'First admin account created', ipOf(req));
    send(res, 200, { user: meOf(db.userById(id)), sessionId: session.id }, { 'Set-Cookie': cookieHeader(COOKIE, token, { maxAge: sessions.maxAge(true), secure: secureCookies }) });
    broadcast();
  });

  route('POST', '/api/auth/login', async (req, res) => {
    const body = await readJson(req, 64 * 1024);
    const email = String(body.email || '').trim().toLowerCase();
    const ip = ipOf(req);
    const wait = loginLimit.check(`e:${email}`) || ipLimit.check(`ip:${ip}`);
    if (wait) throw new HttpError(429, `Too many sign-in attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`, { retryAfter: wait });
    const user = db.userByEmail(email);
    const ok = user ? await verifyPassword(body.password, user.password_hash) : (await burnTime(body.password), false);
    if (!ok || !user) {
      loginLimit.fail(`e:${email}`); ipLimit.fail(`ip:${ip}`);
      if (user) audit(user.id, 'Sign-in failed', user.email, 'Wrong password', ip);
      throw new HttpError(401, 'Wrong email or password.');
    }
    if (user.status !== 'active') throw new HttpError(403, 'This account is deactivated. Ask your WorkDrive admin.');
    const sec = ws.prefsOf(user.id).settings?.security || {};
    if (sec.twoFactor && sec.totpSecret) {
      if (!body.code) { send(res, 200, { needCode: true }); return; }
      if (!/^\d{6}$/.test(String(body.code)) || !(await verifyTotp(sec.totpSecret, String(body.code)))) {
        loginLimit.fail(`e:${email}`); ipLimit.fail(`ip:${ip}`);
        audit(user.id, 'Sign-in failed', user.email, 'Wrong two-factor code', ip);
        throw new HttpError(401, 'That code isn’t right. Check your authenticator app and try again.', { needCode: true });
      }
    }
    loginLimit.clear(`e:${email}`);
    const remember = body.remember !== false;
    const device = deviceOf(req.headers['user-agent']);
    const { token, session } = sessions.create(user.id, { remember, device, ip });
    audit(user.id, 'Signed in', user.email, `${device} · ${remember ? 'Kept signed in' : 'This session only'}`, ip);
    send(res, 200, { user: meOf(user), sessionId: session.id }, { 'Set-Cookie': cookieHeader(COOKIE, token, { maxAge: sessions.maxAge(remember), secure: secureCookies }) });
    broadcast();
  });

  route('POST', '/api/auth/logout', async (req, res) => {
    const a = sessionOf(req);
    if (a) {
      sessions.end(a.session.id, a.user.id);
      audit(a.user.id, 'Signed out', a.user.email, '', ipOf(req));
      endSessionStreams((c) => c.sessionId === a.session.id);
      broadcast();
    }
    send(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(COOKIE, '', { maxAge: 0, secure: secureCookies }) });
  });

  route('GET', '/api/me', (req, res) => {
    const a = sessionOf(req);
    if (!a) { send(res, 401, { error: 'Not signed in', setup: db.userCount() === 0 }); return; }
    send(res, 200, { user: meOf(a.user), sessionId: a.session.id });
  });

  route('POST', '/api/auth/verify-password', async (req, res) => {
    const { user } = requireUser(req, { setup: true });
    const body = await readJson(req, 64 * 1024);
    const wait = loginLimit.check(`pw:${user.id}`);
    if (wait) throw new HttpError(429, 'Too many attempts. Try again later.');
    const ok = await verifyPassword(body.password, user.password_hash);
    if (!ok) loginLimit.fail(`pw:${user.id}`);
    send(res, 200, { ok });
  });

  route('POST', '/api/auth/password', async (req, res) => {
    const { user, session } = requireUser(req, { setup: true });
    const body = await readJson(req, 64 * 1024);
    const wait = loginLimit.check(`pw:${user.id}`);
    if (wait) throw new HttpError(429, 'Too many attempts. Try again later.');
    if (!(await verifyPassword(body.current, user.password_hash))) { loginLimit.fail(`pw:${user.id}`); throw new HttpError(400, 'Your current password is wrong'); }
    const problem = passwordProblem(body.next);
    if (problem) throw new HttpError(400, problem);
    db.setPassword(user.id, await hashPassword(body.next));
    // Other devices must sign in again with the new password.
    for (const s of db.recentSessions(0)) if (s.user_id === user.id && s.id !== session.id && !s.ended_at) db.endSession(s.id, user.id);
    ws.touchSessions();
    endSessionStreams((c) => c.userId === user.id && c.sessionId !== session.id);
    audit(user.id, 'Password changed', 'Account', '', ipOf(req));
    send(res, 200, { ok: true });
    broadcast();
  });

  // ---- Two-factor sign-in: turned on or off only with a valid code (never through ordinary settings changes) ----
  route('POST', '/api/auth/2fa', async (req, res) => {
    const { user } = requireUser(req, { setup: true });
    const body = await readJson(req, 4096);
    const prefs = ws.prefsOf(user.id);
    const sec = prefs.settings?.security || {};
    const code = String(body.code || '');
    if (!/^\d{6}$/.test(code)) throw new HttpError(400, 'Enter the 6-digit code from your authenticator app');
    if (loginLimit.check(`2fa:${user.id}`)) throw new HttpError(429, 'Too many wrong codes. Try again later.');
    let next;
    if (body.action === 'enable') {
      const secret = String(body.secret || '');
      if (!/^[A-Z2-7]{16,64}$/.test(secret)) throw new HttpError(400, 'Invalid secret');
      if (!(await verifyTotp(secret, code))) { loginLimit.fail(`2fa:${user.id}`); throw new HttpError(400, 'That code isn’t right'); }
      next = { ...sec, twoFactor: true, totpSecret: secret, twoFactorSince: Date.now() };
    } else if (body.action === 'disable') {
      if (ws.org?.policies?.twoFactor) throw new HttpError(403, 'Your organization requires two-factor authentication');
      if (!sec.totpSecret || !(await verifyTotp(sec.totpSecret, code))) { loginLimit.fail(`2fa:${user.id}`); throw new HttpError(400, 'That code isn’t right'); }
      next = { ...sec, twoFactor: false, totpSecret: null };
    } else throw new HttpError(400, 'Unknown action');
    ws.setSecurity(user.id, next);
    audit(user.id, body.action === 'enable' ? 'Two-factor sign-in turned on' : 'Two-factor sign-in turned off', user.email, '', ipOf(req));
    send(res, 200, { ok: true });
    broadcast();
  });

  // ---- Admin Console: accounts ----
  route('POST', '/api/admin/users', async (req, res) => {
    const { user } = requireAdmin(req);
    const body = await readJson(req, 64 * 1024);
    const id = await createUser(db, body);
    ws.reloadUsers();
    audit(user.id, 'User added', body.name, `${body.email} · Role: ${body.role || 'Member'}`, ipOf(req));
    send(res, 200, { user: meOf(db.userById(id)) });
    broadcast();
  });

  // Import many accounts at once (Admin Console → Users → Import). Each row succeeds or fails on its own; the
  // client sends batches so it can show progress.
  route('POST', '/api/admin/users/import', async (req, res) => {
    const { user } = requireAdmin(req);
    const body = await readJson(req, 2 * 1024 * 1024);
    const list = Array.isArray(body.users) ? body.users : null;
    if (!list || !list.length) throw new HttpError(400, 'No users to import');
    if (list.length > 500) throw new HttpError(400, 'Send at most 500 users at a time');
    const results = [];
    for (const u of list) {
      try { results.push({ email: u?.email, ok: true, id: await createUser(db, u || {}) }); }
      catch (e) { if (!(e instanceof InputError)) throw e; results.push({ email: u?.email, ok: false, error: e.message }); }
    }
    const added = results.filter((r) => r.ok).length;
    if (added) {
      ws.reloadUsers();
      audit(user.id, 'Users imported', `${added} ${added === 1 ? 'user' : 'users'}`, results.filter((r) => r.ok).map((r) => r.email).slice(0, 20).join(', ') + (added > 20 ? ', …' : ''), ipOf(req));
      broadcast();
    }
    send(res, 200, { results });
  });

  route('POST', '/api/admin/users/:id/password', async (req, res, p) => {
    const { user } = requireAdmin(req);
    const target = db.userById(p.id);
    if (!target) throw new HttpError(404, 'Unknown user');
    const body = await readJson(req, 64 * 1024);
    const problem = passwordProblem(body.password);
    if (problem) throw new HttpError(400, problem);
    db.setPassword(target.id, await hashPassword(body.password));
    if (target.id !== user.id) { db.endUserSessions(target.id, user.id); ws.touchSessions(); endSessionStreams((c) => c.userId === target.id); }
    audit(user.id, 'Password reset', target.name, `${target.email} · signed out everywhere`, ipOf(req));
    send(res, 200, { ok: true });
    broadcast();
  });

  // ---- workspace state ----
  route('GET', '/api/state', (req, res) => {
    const { user, session } = requireUser(req, { setup: true });
    sendJson(res, 200, `{"state":${ws.snapshotJson(user.id)},"me":${JSON.stringify(meOf(user))},"sessionId":${JSON.stringify(session.id)}}`);
  });

  route('GET', '/api/events', (req, res) => {
    const { user, session } = requireUser(req, { setup: true });
    const gzip = wantsGzip(req);
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', Vary: 'Accept-Encoding', ...(gzip ? { 'Content-Encoding': 'gzip' } : {}) });
    // Compressed streams flush after every event so changes still arrive at once.
    let out = res;
    if (gzip) { out = zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH }); out.pipe(res); out.on('error', () => res.destroy()); }
    const c = { id: randomToken(12), userId: user.id, sessionId: session.id, res: out, raw: res };
    out.write('retry: 3000\n\n');
    sendSnapshot(c);
    conns.add(c);
    connById.set(c.id, c);
    req.on('close', () => { dropConn(c); if (out !== res) out.destroy(); });
  });

  // ---- live co-editing (rooms) ----
  /** The live connection named in a room request: must be this user's own. */
  const connOf = (user, id) => {
    const c = connById.get(String(id || ''));
    if (!c || c.userId !== user.id) throw new HttpError(409, 'Reconnecting… try again in a moment', { rejoin: true });
    return c;
  };
  const roomCall = (fn) => async (req, res, p) => {
    const { user } = requireUser(req);
    const body = await readJson(req, 32 * 1024 * 1024);
    const c = connOf(user, body.conn);
    try { send(res, 200, fn(c, user, p, body) ?? { ok: true }); } catch (e) {
      if (e instanceof RoomError) throw new HttpError(e.status, e.message, e.extra);
      throw e;
    }
  };
  const cidOf = (b) => String(b.cid || '').slice(0, 80);
  route('POST', '/api/rooms/:id/join', roomCall((c, user, p, b) => rooms.join(c.id, cidOf(b), user.id, p.id, String(b.kind || ''), Number.isInteger(b.since) ? b.since : null, typeof b.epoch === 'string' ? b.epoch : null)));
  route('POST', '/api/rooms/:id/seed', roomCall((c, user, p, b) => rooms.seed(c.id, cidOf(b), user.id, p.id, b.content)));
  route('POST', '/api/rooms/:id/ops', roomCall((c, user, p, b) => rooms.ops(c.id, cidOf(b), user.id, p.id, Number(b.base), b.ops, b.derived, b.bid ? String(b.bid).slice(0, 120) : null)));
  route('POST', '/api/rooms/:id/presence', roomCall((c, user, p, b) => { rooms.presence(c.id, cidOf(b), user.id, p.id, b.cursor); }));
  route('POST', '/api/rooms/:id/leave', roomCall((c, user, p, b) => { rooms.leave(c.id, cidOf(b), p.id); }));


  route('POST', '/api/ops', async (req, res) => {
    const { user } = requireUser(req, { setup: true });
    const body = await readJson(req);
    if (!Array.isArray(body.ops)) throw new HttpError(400, 'ops must be a list');
    if (body.ops.length > 2000) throw new HttpError(413, 'Too many changes at once');
    if (needs2fa(user) && body.ops.some((o) => o?.c !== 'prefs' && o?.c !== 'sessions')) throw new HttpError(403, 'Set up two-factor authentication to continue (Settings → Security).', { needs2fa: true });
    let r;
    try {
      r = ws.apply(user.id, body.ops, { ip: ipOf(req) });
    } catch (e) {
      if (e instanceof Reject) throw new HttpError(e.status, e.message);
      throw e;
    }
    if (r.removedBlobs.length) await removeItemBlobs(r.removedBlobs);
    send(res, 200, { changes: r.changes, rejected: r.rejected });
    // Deactivated users and ended sessions lose their live streams (checked only when accounts or sessions changed).
    if (r.accountsChanged) {
      const activeIds = new Set([...ws.userRows.values()].filter((u) => u.status === 'active').map((u) => u.id));
      endSessionStreams((c) => !activeIds.has(c.userId) || !db.sessionById(c.sessionId) || !!db.sessionById(c.sessionId)?.ended_at);
    }
    broadcast();
  });

  // ---- file bytes ----
  /** Can this user read / write the bytes stored under key? */
  function fileAccess(userId, key, write) {
    const itemId = itemIdOf(key);
    const it = ws.items[itemId];
    const blob = db.blob(key);
    if (!it) {
      // Bytes can arrive just before the item does (upload races the change that creates it).
      if (!blob) return write ? 'pending' : null;
      return blob.uploader === userId ? 'pending' : null;
    }
    const S = ws.stateFor(userId);
    const a = accessOf(S, it);
    if (a === 'none') return null;
    if (write) return canEdit(a) ? 'ok' : null;
    return 'ok';
  }

  route('GET', '/api/files', (req, res) => {
    const { user } = requireUser(req);
    const vis = ws.visibleItems(user.id);
    const list = db.allBlobs().filter((b) => vis.has(b.item_id)).map((b) => ({ key: b.key, size: b.size }));
    send(res, 200, { files: list, bytes: list.reduce((n, b) => n + b.size, 0) });
  });

  // ---- resumable uploads ----
  // POST /api/uploads { key, size, type } starts one; PUT /api/uploads/:id?offset=N adds the next piece (at most
  // PART_MAX bytes) and answers the new length; GET /api/uploads/:id answers the length so far (to resume after a
  // dropped connection); POST /api/uploads/:id/finish stores the file. Unfinished uploads expire after a day.
  const PART_MAX = 16 * 1024 * 1024;
  const uploads = new Map(); // id -> { key, userId, total, mime, part, busy, at }
  const uploadOf = (req, id) => {
    const { user } = requireUser(req);
    const u = uploads.get(id);
    if (!u || u.userId !== user.id) throw new HttpError(404, 'This upload has expired. Start it again.');
    u.at = Date.now();
    return { user, u };
  };
  route('POST', '/api/uploads', async (req, res) => {
    const { user } = requireUser(req);
    const body = await readJson(req, 4096);
    const key = String(body.key || '');
    const total = Number(body.size);
    if (!KEY_RE.test(key)) throw new HttpError(400, 'Invalid file key');
    if (!Number.isSafeInteger(total) || total < 0) throw new HttpError(400, 'Invalid size');
    if (total > maxUpload) throw new HttpError(413, `Files can be at most ${Math.round(maxUpload / 1048576)} MB`);
    if (!fileAccess(user.id, key, true)) throw new HttpError(403, 'You can’t change this file');
    if ([...uploads.values()].filter((x) => x.userId === user.id).length >= 50) throw new HttpError(429, 'Too many uploads at once. Wait for some to finish.');
    const id = randomToken(18);
    uploads.set(id, { key, userId: user.id, total, mime: String(body.type || 'application/octet-stream').slice(0, 200), part: files.newPart(), busy: false, at: Date.now() });
    send(res, 200, { id, offset: 0, partMax: PART_MAX });
  });
  route('GET', '/api/uploads/:id', (req, res, p) => {
    const { u } = uploadOf(req, p.id);
    send(res, 200, { offset: u.part.size, size: u.total });
  });
  route('PUT', '/api/uploads/:id', async (req, res, p) => {
    const { u } = uploadOf(req, p.id);
    const offset = Number(new URL(req.url, 'http://x').searchParams.get('offset'));
    if (u.busy) { req.resume(); throw new HttpError(409, 'A piece of this upload is still arriving', { offset: u.part.size }); }
    if (offset !== u.part.size) { req.resume(); throw new HttpError(409, 'Upload is out of step', { offset: u.part.size }); }
    const room = Math.min(PART_MAX, u.total - u.part.size);
    u.busy = true;
    try {
      await files.appendPart(u.part, req, room);
    } catch (e) {
      if (e.code === 'TOO_LARGE') throw new HttpError(413, 'This piece is larger than the file');
      throw new HttpError(400, 'The piece didn’t arrive completely', { offset: u.part.size });
    } finally { u.busy = false; }
    send(res, 200, { offset: u.part.size });
  });
  route('POST', '/api/uploads/:id/finish', async (req, res, p) => {
    const { user, u } = uploadOf(req, p.id);
    if (u.busy) throw new HttpError(409, 'A piece of this upload is still arriving');
    if (u.part.size !== u.total) throw new HttpError(409, 'The upload isn’t complete yet', { offset: u.part.size });
    if (!fileAccess(user.id, u.key, true)) { uploads.delete(p.id); await files.dropPart(u.part); throw new HttpError(403, 'You can’t change this file'); }
    uploads.delete(p.id);
    const r = await files.finishPart(u.part, u.key);
    db.putBlob({ key: u.key, itemId: itemIdOf(u.key), size: r.size, mime: u.mime, etag: r.etag, uploader: user.id });
    ws.bytesChanged(itemIdOf(u.key));
    send(res, 200, { ok: true, size: r.size, etag: r.etag });
    broadcast();
  });
  route('DELETE', '/api/uploads/:id', async (req, res, p) => {
    const { u } = uploadOf(req, p.id);
    uploads.delete(p.id);
    await files.dropPart(u.part);
    send(res, 200, { ok: true });
  });
  const uploadSweeper = setInterval(() => {
    for (const [id, u] of uploads) if (!u.busy && Date.now() - u.at > 86400000) { uploads.delete(id); files.dropPart(u.part).catch(() => {}); }
  }, 3600000);
  uploadSweeper.unref?.();

  route('PUT', '/api/files/:key', async (req, res, p) => {
    const { user } = requireUser(req);
    const key = p.key;
    if (!KEY_RE.test(key)) throw new HttpError(400, 'Invalid file key');
    if (!fileAccess(user.id, key, true)) throw new HttpError(403, 'You can’t change this file');
    const len = Number(req.headers['content-length'] || 0);
    if (len > maxUpload) { req.resume(); throw new HttpError(413, `Files can be at most ${Math.round(maxUpload / 1048576)} MB`); }
    let r;
    try { r = await files.write(key, req, maxUpload); } catch (e) {
      if (e.code === 'TOO_LARGE') throw new HttpError(413, `Files can be at most ${Math.round(maxUpload / 1048576)} MB`);
      throw e;
    }
    const mime = String(req.headers['content-type'] || 'application/octet-stream').slice(0, 200);
    db.putBlob({ key, itemId: itemIdOf(key), size: r.size, mime, etag: r.etag, uploader: user.id });
    ws.bytesChanged(itemIdOf(key));
    send(res, 200, { ok: true, size: r.size, etag: r.etag });
    broadcast();
  });

  route('POST', '/api/files/:key/copy', async (req, res, p) => {
    const { user } = requireUser(req);
    const body = await readJson(req, 4096);
    const from = String(body.from || '');
    if (!KEY_RE.test(p.key) || !KEY_RE.test(from)) throw new HttpError(400, 'Invalid file key');
    if (!fileAccess(user.id, from, false) || !fileAccess(user.id, p.key, true)) throw new HttpError(403, 'You can’t copy this file');
    const src = db.blob(from);
    if (!src) throw new HttpError(404, 'No stored contents');
    await files.copy(from, p.key);
    db.putBlob({ key: p.key, itemId: itemIdOf(p.key), size: src.size, mime: src.mime, etag: src.etag, uploader: user.id });
    ws.bytesChanged(itemIdOf(p.key));
    send(res, 200, { ok: true });
    broadcast();
  });

  route('DELETE', '/api/files/:key', async (req, res, p) => {
    const { user } = requireUser(req);
    if (!KEY_RE.test(p.key)) throw new HttpError(400, 'Invalid file key');
    if (!db.blob(p.key)) { send(res, 200, { ok: true }); return; }
    if (!fileAccess(user.id, p.key, true)) throw new HttpError(403, 'You can’t change this file');
    db.deleteBlob(p.key);
    await files.remove(p.key);
    ws.bytesChanged(itemIdOf(p.key));
    send(res, 200, { ok: true });
    broadcast();
  });

  /** Stream stored bytes (with ETag revalidation and single byte ranges for audio/video seeking). */
  function streamBlob(req, res, key, { download = false, name = '' } = {}) {
    const b = db.blob(key);
    if (!b || !files.exists(key)) throw new HttpError(404, 'This file has no stored contents');
    const etag = `"${b.etag}"`;
    const type = b.mime || 'application/octet-stream';
    const headers = {
      'Content-Type': type, ETag: etag, 'Cache-Control': 'private, no-cache', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src data: blob:; media-src blob: data:; style-src 'unsafe-inline'", 'Accept-Ranges': 'bytes',
    };
    if (download || ACTIVE_TYPES.test(type)) headers['Content-Disposition'] = `attachment${name ? `; filename*=UTF-8''${encodeURIComponent(name)}` : ''}`;
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    let start = 0; let end = b.size - 1; let status = 200;
    if (m && b.size > 0) {
      start = m[1] ? Number(m[1]) : Math.max(0, b.size - Number(m[2]));
      end = m[1] && m[2] ? Math.min(Number(m[2]), b.size - 1) : b.size - 1;
      if (start > end || start >= b.size) { res.writeHead(416, { 'Content-Range': `bytes */${b.size}` }); res.end(); return; }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${b.size}`;
    }
    headers['Content-Length'] = b.size ? end - start + 1 : 0;
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || !b.size) { res.end(); return; }
    fs.createReadStream(files.pathOf(key), { start, end }).on('error', () => res.destroy()).pipe(res);
  }

  route('GET', '/api/files/:key', (req, res, p) => {
    const { user } = requireUser(req);
    if (!KEY_RE.test(p.key)) throw new HttpError(400, 'Invalid file key');
    if (!fileAccess(user.id, p.key, false)) throw new HttpError(404, 'Not found');
    const it = ws.items[itemIdOf(p.key)];
    const dl = new URL(req.url, 'http://x').searchParams.get('download') === '1';
    if (dl && it && !canDownload(ws.stateFor(user.id), it)) throw new HttpError(403, 'Downloads are turned off for viewers');
    streamBlob(req, res, p.key, { download: dl, name: it?.name });
  });

  // ---- presentation media (pictures, video, audio, original .pptx packages) ----
  // Decks keep large media out of their JSON as "wdmedia:<content id>" references; the bytes live here, shared
  // by everyone who can open a deck that uses them. A media file never changes once stored (content-addressed),
  // so a second upload of the same id is ignored and nobody can replace someone else's media.
  const MEDIA_RE = /^[\w-]{4,80}$/;
  const mediaKey = (id) => `media_${id}`;
  const recentMedia = new Map(); // id → user id: lets the uploader read it back before their deck is saved
  const usesMedia = (items, ref) => items.some((it) => it && (it.deck || it.versions) && JSON.stringify(it).includes(ref));

  route('PUT', '/api/media/:id', async (req, res, p) => {
    const { user } = requireUser(req);
    if (!MEDIA_RE.test(p.id)) throw new HttpError(400, 'Invalid media id');
    const key = mediaKey(p.id);
    if (db.blob(key) && files.exists(key)) { req.resume(); recentMedia.set(p.id, user.id); send(res, 200, { ok: true, existed: true }); return; }
    let r;
    try { r = await files.write(key, req, maxUpload); } catch (e) {
      if (e.code === 'TOO_LARGE') throw new HttpError(413, `Files can be at most ${Math.round(maxUpload / 1048576)} MB`);
      throw e;
    }
    const mime = String(req.headers['content-type'] || 'application/octet-stream').slice(0, 200);
    db.putBlob({ key, itemId: '~media', size: r.size, mime, etag: r.etag, uploader: user.id });
    recentMedia.set(p.id, user.id);
    if (recentMedia.size > 5000) recentMedia.delete(recentMedia.keys().next().value);
    send(res, 200, { ok: true, size: r.size });
  });

  route('GET', '/api/media/:id', (req, res, p) => {
    const { user } = requireUser(req);
    if (!MEDIA_RE.test(p.id)) throw new HttpError(404, 'Not found');
    const ref = `wdmedia:${p.id}`;
    const vis = ws.visibleItems(user.id);
    const ok = recentMedia.get(p.id) === user.id || usesMedia([...vis].map((id) => ws.items[id]), ref);
    if (!ok) throw new HttpError(404, 'Not found');
    streamBlob(req, res, mediaKey(p.id));
  });

  route('GET', '/api/links/:token/media/:id', (req, res, p) => {
    const la = linkAccess(req, p.token);
    if (!la || !la.allowed || !MEDIA_RE.test(p.id)) throw new HttpError(404, 'Not found');
    if (!usesMedia(linkItems(la.it).map((id) => ws.items[id]), `wdmedia:${p.id}`)) throw new HttpError(404, 'Not found');
    streamBlob(req, res, mediaKey(p.id));
  });

  // ---- share links (work without an account where the link allows it) ----
  route('GET', '/api/links/:token', (req, res, p) => {
    const la = linkAccess(req, p.token);
    if (!la) { send(res, 404, { ok: false, reason: 'off' }); return; }
    const { it, allowed, who } = la;
    const ids = allowed ? linkItems(it) : [it.id];
    const items = Object.fromEntries(ids.map((id) => [id, publicItem(ws.items[id], it, allowed)]));
    const owner = ws.userRows.get(it.ownerId);
    const users = owner ? [{ id: owner.id, name: owner.name, email: who ? owner.email : '', role: owner.role, status: 'active', color: owner.profile?.color }] : [];
    const org = { ...ws.org, legalHolds: [] };
    send(res, 200, { ok: true, itemId: it.id, allowed, state: { items, users, org, teams: [] }, me: who ? meOf(who.user) : null });
  });

  route('POST', '/api/links/:token/unlock', async (req, res, p) => {
    const ip = ipOf(req);
    const wait = linkLimit.check(`l:${p.token}:${ip}`);
    if (wait) throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.ceil(wait / 60)} minute(s).`);
    const la = linkAccess(req, p.token);
    if (!la || !la.st.ok) throw new HttpError(404, 'This link is no longer available');
    const body = await readJson(req, 4096);
    const ok = await verifyLinkSecret(body.password, la.it.link.secretHash || la.it.link.secret);
    if (!ok) {
      linkLimit.fail(`l:${p.token}:${ip}`);
      ws.patchItem(la.it.id, (it) => ({ ...it, linkLog: [{ id: `la_${randomToken(6)}`, at: Date.now(), event: 'password-failed', who: la.who ? { name: la.who.user.name, email: la.who.user.email } : null, ip, device: deviceOf(req.headers['user-agent']) }, ...(it.linkLog || [])].slice(0, 300) }));
      broadcast();
      throw new HttpError(401, 'That password is not correct.');
    }
    send(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(unlockCookieName(p.token), unlockValue(p.token, la.it), { secure: secureCookies }) });
  });

  route('POST', '/api/links/:token/log', async (req, res, p) => {
    const ip = ipOf(req);
    if (logLimit.check(`log:${ip}`)) throw new HttpError(429, 'Slow down');
    logLimit.fail(`log:${ip}`);
    const la = linkAccess(req, p.token);
    if (!la) throw new HttpError(404, 'This link is no longer available');
    const body = await readJson(req, 16 * 1024);
    const event = String(body.event || '');
    if (!LINK_EVENTS.has(event)) throw new HttpError(400, 'Unknown event');
    const file = body.fileId && ws.items[body.fileId] && linkItems(la.it).includes(body.fileId) ? ws.items[body.fileId] : null;
    if (event === 'downloaded') {
      if (!la.allowed) throw new HttpError(403, 'You can’t download from this link');
      // Someone who already has access isn't counted against the link's limit.
      if (!la.hasAccess) {
        const st = linkStatus({ org: ws.org }, ws.items[la.it.id]);
        if (!st.ok || !st.canDownload) throw new HttpError(403, st.limitReached ? 'The download limit for this link has been reached' : 'Downloads are turned off for this link', { limitReached: !!st.limitReached });
      }
    }
    if (event === 'viewed' && !la.allowed) throw new HttpError(403, 'Not allowed');
    const entry = {
      id: `la_${randomToken(6)}`, at: Date.now(), event, ip, device: deviceOf(req.headers['user-agent']),
      who: la.who ? { name: la.who.user.name, email: la.who.user.email } : null, file: file?.name || null, via: body.via === 'qr' ? 'qr' : null,
    };
    ws.patchItem(la.it.id, (it) => ({
      ...it,
      linkLog: [entry, ...(it.linkLog || [])].slice(0, 300),
      ...(event === 'downloaded' && !la.hasAccess && it.link ? { link: { ...it.link, downloads: (it.link.downloads || 0) + 1 } } : {}),
    }));
    send(res, 200, { ok: true });
    broadcast();
  });

  route('GET', '/api/links/:token/files/:key', (req, res, p) => {
    const la = linkAccess(req, p.token);
    if (!la || !la.allowed || !KEY_RE.test(p.key)) throw new HttpError(404, 'Not found');
    const itemId = itemIdOf(p.key);
    if (p.key !== itemId || !linkItems(la.it).includes(itemId)) throw new HttpError(404, 'Not found');
    streamBlob(req, res, p.key, { name: ws.items[itemId]?.name });
  });

  // ---- static app ----
  function serveStatic(req, res, pathname) {
    // Security headers on every page and file of the app (HSTS only when served over HTTPS).
    const sec = { ...(pathname.startsWith('/embed/') ? EMBED_HEADERS : PAGE_HEADERS), ...(secureCookies ? HSTS : {}) };
    // Health check for the hosting platform (Coolify, Docker): the process is up and answering.
    if (pathname === '/healthz') { res.writeHead(200, { ...sec, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('ok'); return; }
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('The app has not been built yet. Run `npm run build`, then restart the server (or use `npm run dev:full` for development).');
      return;
    }
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { rel = '/'; }
    // Hidden files and folders (.git, .env, …) are never served; only Vite's build manifest under /.vite/ is.
    if (/(^|[/\\])\.(?!vite[/\\])/.test(rel)) { res.writeHead(404, sec); res.end(); return; }
    const file = path.join(distDir, path.normalize(rel).replace(/^([/\\])+/, ''));
    const inside = file.startsWith(distDir + path.sep);
    let target = inside && fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
    // Unknown paths are app routes (client-side routing); missing assets are real 404s.
    if (!target) {
      if (/\.[a-z0-9]{2,5}$/i.test(rel) && !rel.endsWith('.html')) { res.writeHead(404, sec); res.end(); return; }
      target = path.join(distDir, 'index.html');
    }
    const ext = path.extname(target).toLowerCase();
    const immutable = target.includes(`${path.sep}assets${path.sep}`);
    const headers = {
      ...sec, 'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    };
    const stat = fs.statSync(target);
    headers['Content-Length'] = stat.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(target).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    try {
      if (pathname.startsWith('/api/')) {
        // Cross-site requests can't add this header without a CORS preflight (which we never allow), so
        // together with SameSite cookies it stops other sites from acting in a signed-in user's name.
        if (!['GET', 'HEAD'].includes(req.method)) {
          if (req.headers['x-workdrive'] !== '1') throw new HttpError(403, 'Missing request header');
          const origin = req.headers.origin;
          if (origin && origin !== 'null') {
            let host = '';
            try { host = new URL(origin).host; } catch { /* bad origin */ }
            if (host !== req.headers.host) throw new HttpError(403, 'Cross-origin request refused');
          }
        }
        for (const r of routes) {
          if (r.method !== req.method && !(r.method === 'GET' && req.method === 'HEAD')) continue;
          const m = r.re.exec(pathname);
          if (!m) continue;
          const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
          await r.handler(req, res, params);
          return;
        }
        throw new HttpError(404, 'Not found');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      serveStatic(req, res, pathname);
    } catch (e) {
      if (res.headersSent) { res.destroy(); return; }
      if (e instanceof HttpError || e instanceof InputError) { send(res, e.status, { error: e.message, ...(e.extra || {}) }); return; }
      console.error(e);
      send(res, 500, { error: 'Something went wrong on the server' });
    }
  });

  return {
    server, db, ws, sessions, rooms,
    close() {
      rooms.flushAll();
      clearInterval(heartbeat); clearInterval(sweeper); clearInterval(sessionTicker); clearInterval(uploadSweeper);
      for (const c of conns) { try { c.res.end(); } catch { /* closed */ } }
      conns.clear();
      return new Promise((resolve) => { server.close(() => { db.close(); resolve(); }); server.closeAllConnections?.(); });
    },
  };
}
