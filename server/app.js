/**
 * WorkDrive server: JSON API under /api, live updates (server-sent events), file bytes, share links,
 * and the built app (dist/) for everything else. Node built-ins only (node:http, node:sqlite, node:crypto).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream';
import { openDb } from './lib/db.js';
import { Workspace, Reject, lazyOf, CONTENT_FIELDS, LAZY_FIELD, defaultOrg, usageKey } from './lib/workspace.js';
import { createFileStore, KEY_RE, itemIdOf } from './lib/files.js';
import {
  COOKIE, IDLE_GRACE_MS, ENDED_IDLE, parseCookies, cookieHeader, createSessions, createRateLimiter, verifyPassword, burnTime, hashPassword,
  passwordProblem, weakPassword, deviceOf, sign, safeEqual, verifyLinkSecret, randomToken, BusyError,
} from './lib/auth.js';
import { createProxyTrust } from './lib/proxy.js';
import { PAGE_HEADERS, EMBED_HEADERS, HSTS } from './lib/securityHeaders.js';
import { createUser, InputError } from './lib/users.js';
import { createRooms, RoomError } from './lib/rooms.js';
import { createMediaIndex, mediaRefs } from './lib/mediaIndex.js';
import { createBackups } from './lib/backup.js';
import { createMailer } from './lib/mail.js';
import { addOpsRoutes } from './lib/opsRoutes.js';
import { adminStats, offboardSummary } from './lib/adminStats.js';
import { writeZip, safeZipPath } from './lib/zipStream.js';
import { safeMime } from './lib/validate.js';
import { accessOf, isTrashedDeep, descendantIds, canEdit, canManage, canDownload, blocksPermanentDelete, teamRoleOf, ownsToManage } from '../src/store/selectors.js';
import { linkStatus } from '../src/utils/sharing.js';
import { hashValue } from '../src/data/sync/core.js';
import { totpCode } from '../src/utils/totp.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm',
  '.map': 'application/json', '.gz': 'application/gzip', '.traineddata': 'application/octet-stream', '.mp4': 'video/mp4', '.webp': 'image/webp',
};
// Types a browser would run as a page (scripts) if opened directly: always served as downloads.
const ACTIVE_TYPES = /^(text\/html|application\/xhtml|image\/svg|text\/xml|application\/xml|text\/javascript|application\/javascript)/i;
/**
 * Types a page of this server could run or apply (<script src>, <link rel=stylesheet>, a module or WebAssembly)
 * whatever the uploader meant: such a file is served as plain text, so the page's own `script-src 'self'` still
 * keeps out anything people upload (nosniff stops the browser from guessing otherwise).
 */
const RUNNABLE_TYPES = /^[\w.+-]+\/([\w.+-]*(java|ecma|j|live)script|(x-)?js|[\w.+-]*json|[\w.+-]*module|css|wasm)\s*(;|$)/i;
const LINK_EVENTS = new Set(['viewed', 'downloaded', 'blocked-expired', 'blocked-dlp', 'blocked-limit']);
const MB = 1024 * 1024;
/** Largest JSON body of an ordinary request; the few that carry documents say how much they take. */
const JSON_LIMIT = 1 * MB;
/** Changes sent at once (moving a folder of thousands of files is a couple of changes per file). */
const MAX_OPS = 20000;
/** JSON bodies being read at once, all requests together: beyond this, new ones wait their turn (HTTP 503). */
const JSON_BUDGET = 256 * MB;
/**
 * A JSON body must arrive in full within this long, plus a second for every 64 KB it declares (or may hold): someone
 * sending one very slowly can't hold its share of JSON_BUDGET (and the connection) for long. Answers 408.
 */
const JSON_READ_MS = 30000;
const JSON_MIN_RATE = 64 * 1024; // bytes per second
/** POST /api/zips from someone not signed in (a share-link visitor): enough for ~40,000 files. */
const ZIP_LIST_ANON_LIMIT = 4 * MB;
/**
 * Overwriting a file's bytes keeps the previous bytes when no version holds them (see keepPrior): for this long
 * (PRIOR_BYTES_KEEP_DAYS, 0 = off), at most this many per file.
 */
const PRIOR_KEEP_DAYS = 7;
const PRIOR_MAX_PER_ITEM = 3;
/**
 * Live-update streams: per sign-in (one browser's tabs) and per account (all their devices). Streams need a signed-in
 * account, so there is no tight limit per address: a whole office behind one address (or every user behind a proxy
 * without TRUST_PROXY) shares it. The per-address cap only stops runaway numbers.
 */
const STREAMS_PER_SESSION = 20;
const STREAMS_PER_USER = 40;
const STREAMS_PER_IP = 2000;
/**
 * Bytes that arrive before their item (an upload sends a file's bytes, then the change adding the file right after)
 * are kept a day from when they were first sent (sending them again doesn't renew them): they count toward the
 * organization's total meanwhile, and nobody can read them until their item arrives.
 */
const ORPHAN_KEEP_MS = 86400000;
/** Unfinished resumable uploads are kept this long after their last piece (also across restarts). */
const UPLOAD_IDLE_MS = 86400000;
/** Bytes sent before the item they belong to exists (an upload racing the change that creates the item). */
const PENDING_BLOBS = 5000;
/** Things a person who must change their (temporary) password may still do. */
const PASSWORD_CHANGE_REQUIRED = 'password_change_required';
/** Failed sign-ins of one account from one address within this long share one activity-log entry (with a count). */
const FAILED_SIGN_IN_MS = 15 * 60000;

class HttpError extends Error {
  constructor(status, msg, extra = {}) { super(msg); this.status = status; this.extra = extra; }
}

export function createApp(config = {}) {
  const dataDir = path.resolve(config.dataDir || process.env.DATA_DIR || 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const distDir = path.resolve(config.distDir || 'dist');
  const maxUpload = (config.maxUploadMb ?? Number(process.env.MAX_UPLOAD_MB || 1024)) * 1024 * 1024;
  // Cookies are marked Secure (and HSTS is sent) when the request came over HTTPS: straight to this server, or through
  // a trusted proxy (TRUST_PROXY=1) that says so in X-Forwarded-Proto. COOKIE_SECURE=1 / 0 forces it on / off.
  const cookieSecureSetting = config.secureCookies ?? (process.env.COOKIE_SECURE === '1' ? true : process.env.COOKIE_SECURE === '0' ? false : null);
  const isHttps = (req) => !!req?.socket?.encrypted
    || (!!req && proxyTrust.isProxy(req.socket?.remoteAddress || '') && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https');
  const secureCookies = (req) => cookieSecureSetting ?? isHttps(req);
  // Storage each person may fill with uploads (0 = no limit); and how much may wait for its item to arrive.
  const userQuota = (config.userQuotaMb ?? Number(process.env.USER_QUOTA_MB || 0)) * MB;
  const pendingMax = Math.max(4096 * MB, 2 * maxUpload);
  const db = openDb(path.join(dataDir, 'workdrive.db'));
  let secret = db.metaGet('cookie_secret');
  if (!secret) { secret = randomToken(32); db.metaSet('cookie_secret', secret); }
  // File contents all kept in memory (documents, workbooks, decks…): CONTENT_MEMORY_MB caps them (default: a third
  // of the memory Node.js may use; 0: no limit). See Workspace.checkContent.
  const contentMb = config.contentMemoryMb ?? (process.env.CONTENT_MEMORY_MB != null && process.env.CONTENT_MEMORY_MB !== '' ? Number(process.env.CONTENT_MEMORY_MB) : null);
  const ws = new Workspace(db, { contentBudget: contentMb == null || !Number.isFinite(contentMb) ? null : contentMb * MB });
  // First-run setup needs a one-time token printed in the server's log (or SETUP_TOKEN), so whoever happens to
  // open a new installation first can't make themselves its admin. Tests turn this off.
  const setupToken = db.userCount() > 0 || config.requireSetupToken === false ? null : (config.setupToken || process.env.SETUP_TOKEN || randomToken(18));
  // Which decks use each piece of presentation media (/api/media), kept up to date as files are saved.
  const mediaIndex = createMediaIndex(ws, db);
  const files = createFileStore(dataDir);
  // Resumable uploads in progress survive a restart (their bytes wait in tmp/): expired ones and anything else
  // left in tmp/ by a crash is cleared.
  const keptUploads = [];
  for (const u of db.uploadSessions()) {
    if (Date.now() - u.at > UPLOAD_IDLE_MS || !files.ownsTmp(u.file)) db.deleteUploadSession(u.id);
    else keptUploads.push(u);
  }
  files.cleanTmp(new Set(keptUploads.map((u) => u.file)));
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
  // Wrong passwords are counted per account *and address* (someone guessing from their own connection only locks
  // themselves out, not the colleague whose email they know); this looser per-account limit still stops guessing
  // spread over many addresses.
  const acctLimit = createRateLimiter({ max: config.loginAcctMax ?? 60, windowMs: 15 * 60000 });
  // That per-account limit could keep the real person out for as long as someone keeps guessing from many addresses.
  // A browser they have signed in with before carries a signed "known device" mark for their account, and is not
  // held back by it (only by the per-account-and-address and per-address limits, which still stop guessing from it).
  // The mark can't be made up (it is signed with the installation's secret) and only skips the lockout: the password
  // (and two-factor code) are checked as always.
  const KNOWN_COOKIE = 'wd_known';
  const knownValue = (userId) => sign(secret, `known|${userId}`);
  const knownDevice = (req, user) => !!user && safeEqual(parseCookies(req.headers.cookie)[KNOWN_COOKIE] || '', knownValue(user.id));
  const linkLimit = createRateLimiter({ max: 10, windowMs: 15 * 60000 });
  const linkIpLimit = createRateLimiter({ max: 100, windowMs: 15 * 60000 }); // wrong link passwords per address, all links
  // Wrong passwords for one link (or file request) from all addresses together: guessing from many addresses at once
  // pauses that link's password for everyone for a while (the link's activity says so).
  const linkTokenLimit = createRateLimiter({ max: config.linkPasswordMax ?? 200, windowMs: 60 * 60000 });
  const logLimit = createRateLimiter({ max: 60, windowMs: 60000 });
  const setupLimit = createRateLimiter({ max: 10, windowMs: 15 * 60000 });
  const conns = new Set(); // live update streams: { id, userId, sessionId, res }
  const connById = new Map();

  // ---- helpers ----
  // Behind a proxy, the address it saw is the last one in X-Forwarded-For (anything before it came from the client
  // and can be made up) — but only when the request really came from a proxy we trust (see lib/proxy.js).
  const proxyTrust = createProxyTrust(config.trustProxy ?? process.env.TRUST_PROXY === '1', config.trustedProxies ?? process.env.TRUSTED_PROXIES);
  const ipOf = (req) => proxyTrust.clientIp(req.socket.remoteAddress || '', req.headers['x-forwarded-for']);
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
  let jsonInFlight = 0; // bytes of JSON bodies being read right now
  const jsonReadMs = config.jsonReadMs ?? JSON_READ_MS;
  const readJson = (req, limit = JSON_LIMIT) => new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > limit) { req.resume(); reject(new HttpError(413, 'Request is too large')); return; }
    let size = 0; const chunks = []; let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      finish(); reject(new HttpError(408, 'The request took too long to arrive. Try again.'));
      req.resume(); // the rest (if it ever comes) is read and dropped, not kept
    }, jsonReadMs + (Math.min(declared || limit, limit) / JSON_MIN_RATE) * 1000);
    timer.unref?.();
    const finish = () => { if (!done) { done = true; jsonInFlight -= size; clearTimeout(timer); } };
    req.on('data', (c) => {
      if (done) return;
      size += c.length; jsonInFlight += c.length;
      if (size > limit) { finish(); reject(new HttpError(413, 'Request is too large')); req.destroy(); return; }
      if (jsonInFlight > JSON_BUDGET) { finish(); reject(new HttpError(503, 'The server is busy. Try again in a moment.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      finish();
      try {
        const v = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {});
      } catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', (e) => { finish(); reject(e); });
    req.on('close', () => { if (!done) { finish(); reject(new HttpError(400, 'The request was interrupted')); } });
  });
  const sessionOf = (req) => {
    const s = sessions.resolve(parseCookies(req.headers.cookie)[COOKIE], (Number(ws.org?.policies?.sessionTimeout) || 0) * 60000);
    if (!s) return null;
    const user = db.userById(s.user_id);
    if (!user || user.status !== 'active') return null;
    // Accounts changed outside this process (the create-admin command run against a live server): pick them up.
    const known = ws.userRows.get(user.id);
    if (!known || known.updated_at !== user.updated_at) ws.reloadUsers();
    return { session: s, user };
  };
  /** For a browser whose session cookie stopped working because it went unused too long: { reason: 'idle' }. */
  const signedOutWhy = (req) => (sessions.whyEnded(parseCookies(req.headers.cookie)[COOKIE]) === 'idle' ? { reason: 'idle' } : {});
  /** The organization requires two-factor sign-in and this person hasn't set it up yet. */
  const needs2fa = (user) => {
    if (!ws.org?.policies?.twoFactor) return false;
    const sec = ws.prefsOf(user.id).settings?.security || {};
    return !(sec.twoFactor && sec.totpSecret);
  };
  /** An admin set this person's password (new account, or a reset): they must choose their own first. */
  const mustChange = (user) => !!user?.must_change_password;
  /**
   * The signed-in user. When the organization requires two-factor sign-in and they haven't set it up, only what
   * setting it up needs is allowed (`setup`: their own settings, the 2FA endpoint). Someone signed in with a
   * temporary password may only change it (`passwordChange`), see /api/me and sign out.
   */
  const requireUser = (req, { setup = false, passwordChange = false } = {}) => {
    const a = sessionOf(req);
    if (!a) throw new HttpError(401, 'Sign in to continue', signedOutWhy(req));
    if (!passwordChange && mustChange(a.user)) throw new HttpError(403, 'Choose a new password to continue.', { code: PASSWORD_CHANGE_REQUIRED });
    if (!setup && needs2fa(a.user)) throw new HttpError(403, 'Set up two-factor authentication to continue (Settings → Security).', { needs2fa: true });
    return a;
  };
  const requireAdmin = (req) => {
    const a = requireUser(req);
    if (a.user.role !== 'Admin') throw new HttpError(403, 'Only admins can do this');
    return a;
  };
  const meOf = (user) => ws.publicUser(user);
  /**
   * Two-factor codes are good for one use: the time step of the last accepted code is remembered per person, and
   * that code (or an older one) is refused afterwards — a code seen over someone's shoulder can't be used again.
   */
  const totpUsed = new Map(); // userId -> last accepted time step
  const useTotp = async (key, secret, code) => {
    const c = String(code || '');
    if (!secret || !/^\d{6}$/.test(c)) return false;
    const now = Date.now();
    for (const d of [0, -1, 1]) {
      const step = Math.floor(now / 30000) + d;
      if (await totpCode(secret, step * 30000) !== c) continue; // eslint-disable-line no-await-in-loop
      if (step <= (totpUsed.get(key) ?? -Infinity)) return false;
      totpUsed.set(key, step);
      return true;
    }
    return false;
  };
  /**
   * What someone who must still set up two-factor sign-in gets instead of the workspace: themselves, their own
   * settings and sessions, and the organization's name, look and policies (so the app can show the setup screen).
   */
  const limitedStateJson = (userId) => {
    const st = ws.snapshotRest(userId, ws.stateFor(userId), new Set());
    const org = ws.org || {};
    const out = { items: {}, org: { name: org.name, domain: org.domain, branding: org.branding, policies: org.policies, labels: [], dataTemplates: [], legalHolds: [] } };
    for (const k of Object.keys(st)) if (Array.isArray(st[k])) out[k] = [];
    Object.assign(out, { users: ws.users().filter((u) => u.id === userId), sessions: st.sessions.filter((x) => x.userId === userId), settings: st.settings, recentSearches: st.recentSearches });
    return JSON.stringify(out);
  };
  const stateJsonFor = (user) => (needs2fa(user) ? limitedStateJson(user.id) : ws.snapshotJson(user.id));
  const audit = (actorId, action, target, details = '', ip = '') => {
    ws.record('audit', { id: `a_${randomToken(9)}`, actorId, action, target, details, at: Date.now(), ip });
  };
  /**
   * Failed sign-ins are logged once per address and reason every 15 minutes, with a count, whichever accounts were
   * tried: a stream of guesses (over a list of accounts, or from many addresses) can't fill the activity log and
   * push the real events out of it. The entry names the first account tried and how many were. While it is about
   * one account, its owner sees it in their activity; once other accounts were tried from there too, only admins
   * do (it lists those accounts: an account's owner mustn't learn which other addresses have accounts here).
   */
  const failedSignIns = new Map(); // `${ip}|${why}` -> { id, first, count, user, emails }
  const auditFailedSignIn = (user, why, ip) => {
    const now = Date.now();
    const k = `${ip}|${why}`;
    let f = failedSignIns.get(k);
    if (f && now - f.first < FAILED_SIGN_IN_MS && ws.lists.get('audit')?.map.has(f.id)) f.count += 1;
    else {
      if (failedSignIns.size >= 5000) for (const [key, x] of failedSignIns) if (now - x.first >= FAILED_SIGN_IN_MS || failedSignIns.size >= 5000) failedSignIns.delete(key);
      failedSignIns.set(k, (f = { id: `a_${randomToken(9)}`, first: now, count: 1, user, emails: new Set() }));
    }
    if (f.emails.size < 1000) f.emails.add(user.email);
    const n = f.emails.size;
    const tried = n > 1 ? ` on ${n} accounts: ${[...f.emails].slice(0, 5).join(', ')}${n > 5 ? '…' : ''}` : '';
    ws.record('audit', {
      id: f.id, actorId: n > 1 ? null : f.user.id, action: 'Sign-in failed', target: f.user.email, at: now, ip,
      details: f.count > 1 ? `${why} (${f.count} attempts${tried})` : why, ...(f.count > 1 ? { count: f.count } : {}),
    });
  };
  /**
   * Files sent to a file request are logged once per request and address every 15 minutes, with a count (the
   * notification to the requester is grouped by upload batch already): nobody can flood the log through a request.
   */
  const requestUploads = new Map(); // `${requestId}|${ip}` -> { id, first, count }
  const auditRequestUpload = (owner, r, fileName, who, ip) => {
    const now = Date.now();
    const k = `${r.id}|${ip}`;
    let f = requestUploads.get(k);
    if (f && now - f.first < FAILED_SIGN_IN_MS && ws.lists.get('audit')?.map.has(f.id)) f.count += 1;
    else {
      if (requestUploads.size >= 5000) for (const [key, x] of requestUploads) if (now - x.first >= FAILED_SIGN_IN_MS || requestUploads.size >= 5000) requestUploads.delete(key);
      requestUploads.set(k, (f = { id: `a_${randomToken(9)}`, first: now, count: 1 }));
    }
    ws.record('audit', {
      id: f.id, actorId: owner, action: 'Files received via request', target: String(r.title || ''), at: now, ip,
      details: f.count > 1 ? `${f.count} files from ${who}, the last "${fileName}"` : `${fileName} from ${who}`, ...(f.count > 1 ? { count: f.count } : {}),
    });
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
        if (c.limited) {
          // Waiting for two-factor setup: only their own settings change; once it's set up, the whole workspace.
          if (!needs2fa(ws.userRows.get(c.userId))) { sendSnapshot(c); continue; }
          const own = (out.get(c.userId) || []).filter((ch) => ch.c === 'prefs');
          if (own.length) writeRaw(c.res, 'delta', JSON.stringify({ changes: own }));
          continue;
        }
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
    c.limited = needs2fa(user);
    writeRaw(c.res, 'snapshot', `{"state":${stateJsonFor(user)},"me":${JSON.stringify(meOf(user))},"sessionId":${JSON.stringify(c.sessionId)},"connId":${JSON.stringify(c.id)},"needs2fa":${c.limited}}`);
  };
  // Live co-editing: room events go to one connection (one open tab), see server/lib/rooms.js.
  const rooms = createRooms({
    ws,
    send: (connId, data) => { const c = connById.get(connId); if (c) writeEvent(c.res, 'room', data); },
    changed: () => broadcast(),
    // Live edits saved over an uploaded file: its bytes become the old version (see settleBytes).
    bytesSuperseded: (id, oldNo, dropped) => settleBytes(oldNo != null ? [{ id, oldNo }] : [], dropped),
    ...(config.roomCloseMs ? { closeMs: config.roomCloseMs } : {}), // (tests)
  });
  const writeRaw = (res, event, json) => { try { res.write(`event: ${event}\ndata: ${json}\n\n`); } catch { /* closed */ } };
  const writeEvent = (res, event, data) => { try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* closed */ } };
  const dropConn = (c) => { conns.delete(c); connById.delete(c.id); rooms.leaveAll(c.id); };
  const closeConn = (c, event, data = {}) => { if (event) writeEvent(c.res, event, data); dropConn(c); try { c.res.end(); } catch { /* closed */ } };
  const endSessionStreams = (pred) => { for (const c of [...conns]) if (pred(c)) closeConn(c, 'signout'); };
  // A real event (not a comment) so browsers can tell a live stream from one a proxy left hanging.
  const heartbeat = setInterval(() => { revalidateStreams(); for (const c of conns) { try { c.res.write('event: ping\ndata: {}\n\n'); } catch { dropConn(c); } } }, 20000);
  /**
   * An open stream outlives the request that opened it: every heartbeat, streams whose session has ended, expired
   * or gone quiet for longer than the organization's timeout (or whose account was deactivated) are closed.
   */
  function revalidateStreams() {
    const idleMs = (Number(ws.org?.policies?.sessionTimeout) || 0) * 60000;
    const now = Date.now();
    let ended = false;
    for (const c of [...conns]) {
      const s = db.sessionById(c.sessionId);
      const u = ws.userRows.get(c.userId);
      const idle = s && idleMs > 0 && now - s.last_seen > idleMs + IDLE_GRACE_MS;
      if (idle && !s.ended_at) { db.endSession(s.id, ENDED_IDLE); ended = true; }
      // reason 'idle': the app says the person was signed out for inactivity (not "from another device").
      const why = s && (idle || s.ended_by === ENDED_IDLE) ? { reason: 'idle' } : {};
      if (!s || s.ended_at || s.expires_at < now || idle || !u || u.status !== 'active') closeConn(c, 'signout', why);
    }
    if (ended) { ws.touchSessions(); broadcast(); }
  }
  // "Last active" times in the sessions list move once a minute while people work.
  const sessionTicker = setInterval(() => { if (conns.size) { ws.touchSessions(); broadcast(); } }, 60000);
  sessionTicker.unref?.();
  heartbeat.unref?.();
  // Each step on its own: one failing (a busy disk) doesn't skip the others or stop the server.
  const safely = (name, fn) => { Promise.resolve().then(fn).catch((e) => console.error(`${name} failed: ${e?.message || e}`)); }; // sync or async
  /**
   * Remove stored bytes, then forget them (the database row goes only once the file is gone: see files.remove).
   * A removal that fails is logged and leaves the row, so the next clean-up tries again. then(): run once removed.
   * Never rejects.
   */
  const dropBlob = (key, then) => files.remove(key, () => db.deleteBlob(key)).then(
    () => { try { then?.(); } catch (e) { console.error(`After removing the bytes of ${key}: ${e?.message || e}`); } },
    (e) => console.warn(`Could not remove the stored bytes of ${key}: ${e?.code || ''} ${e?.message || e}`),
  );
  const sweeper = setInterval(() => { safely('Pruning sessions', () => db.pruneSessions(Date.now() - 90 * 86400000)); safely('Cleaning unused files', cleanOrphanBlobs); safely('Cleaning kept previous bytes', cleanPriors); safely('Trimming kept previous bytes', trimPriorsToQuotas); safely('Emptying expired trash', purgeTrash); safely('Cleaning old version contents', () => ws.cleanVersionData()); }, 6 * 3600000);
  sweeper.unref?.();
  const firstSweep = setTimeout(() => safely('Emptying expired trash', purgeTrash), 60000);
  firstSweep.unref?.();

  // Email (lib/mail.js): SMTP_* settings or Admin Console -> Email; off (and nothing queued) until configured.
  const mail = createMailer({ db, ws, env: config.mailEnv ?? process.env, send: config.mailSend, log: config.quiet ? {} : console, pollMs: config.mailPollMs });
  if (config.mailStart !== false) mail.start();
  // Nightly backups (lib/backup.js): BACKUP_DIR, BACKUP_COPY_DIR, BACKUP_HOUR (0-23 or "off"), BACKUP_KEEP.
  const backups = createBackups({
    dataDir,
    dir: config.backupDir ?? process.env.BACKUP_DIR,
    copyDir: config.backupCopyDir ?? process.env.BACKUP_COPY_DIR,
    hour: config.backupHour ?? process.env.BACKUP_HOUR ?? 2,
    keep: Number(config.backupKeep ?? process.env.BACKUP_KEEP ?? 14) || 14,
    beforeSnapshot: () => rooms.flushAll(),
    onDone: () => ops?.checkAlerts(),
    log: config.quiet ? {} : console,
  });
  files.setGuard(backups.guard); // a file replaced while a backup runs is kept until the backup has it
  let ops = null; // health, alerts, password links (set up with the routes below)

  /**
   * Bytes uploaded for an item that never arrived (upload abandoned): removed after ORPHAN_KEEP_MS (a day). Presentation
   * media that no deck (or deck version) refers to is removed a day after it was uploaded.
   */
  function cleanOrphanBlobs() {
    const drops = []; // resolves once every removal tried here is done (tests; the sweep doesn't wait)
    const cutoff = Date.now() - 86400000;
    const orphanCutoff = Date.now() - ORPHAN_KEEP_MS;
    let usedMedia = null;
    for (const b of db.allBlobs()) {
      if (b.created_at >= cutoff || b.item_id.startsWith('~prior:')) continue; // kept previous bytes: cleanPriors
      // A staged upload (a new version on its way, see checkWrite) is copied into place within moments: one left a
      // day is an upload that never went through, and would go on counting against the storage limit.
      if (/@v9\d{5}$/.test(b.key)) { drops.push(dropBlob(b.key, () => ws.bytesChanged(b.item_id))); continue; }
      if (b.item_id !== '~media' && b.created_at >= orphanCutoff) continue;
      if (b.item_id === '~media') {
        if (!usedMedia) usedMedia = new Set([...mediaIndex.used(), ...rooms.media()]); // decks, old versions' decks (lib/mediaIndex.js) and decks open live
        const id = b.key.slice('media_'.length);
        if (!usedMedia.has(id) && !recentMedia.has(id)) drops.push(dropBlob(b.key, () => ws.refreshMediaUsage()));
        continue;
      }
      if (!ws.items[b.item_id]) drops.push(dropBlob(b.key, () => ws.bytesChanged(b.item_id)));
    }
    return Promise.all(drops);
  }
  /**
   * Bytes made outdated by an accepted change. A new version of a file (an edit saved in place, a new upload, a
   * restore) turns its current bytes into the old version's: they're kept under the old version's key (if the
   * browser hasn't copied them there already) and the file's own copy goes — unless newer bytes were uploaded
   * after the old version was kept (an upload sent before the change), which are the new version. Without this,
   * other people would go on seeing the old bytes after an editor's change (only owners may delete bytes).
   * Versions taken off the history lose their bytes too.
   */
  /**
   * Synchronous on purpose (renames and unlinks are instant): it also runs while the server shuts down.
   * When the bytes can't be moved (Windows: another program keeps the file open, even after files.js tried again),
   * nothing is dropped: the file keeps its current bytes, the step is listed in `unsettled` and tried again every
   * minute, and new bytes for that file are refused (503, code 'bytes_busy') until it has gone through, so the
   * old version's bytes are never overwritten. Returns the ids that couldn't be settled.
   */
  function settleBytes(superseded = [], dropped = []) {
    const failed = [];
    for (const { id, oldNo } of superseded) {
      const cur = db.blob(id);
      if (!cur) { unsettled.delete(id); continue; }
      const vKey = `${id}@v${oldNo}`;
      const kept = db.blob(vKey);
      if (kept && cur.created_at >= kept.created_at) { unsettled.delete(id); continue; }
      try {
        if (!kept) {
          try { files.moveSync(id, vKey); } catch (e) {
            // Copied to the version, but the file's own copy couldn't be removed: the version is kept; removing the
            // file's own copy is tried again (below / later).
            if (e.copied) db.putBlob({ key: vKey, itemId: id, size: cur.size, mime: cur.mime, etag: cur.etag, uploader: cur.uploader });
            throw e;
          }
          db.putBlob({ key: vKey, itemId: id, size: cur.size, mime: cur.mime, etag: cur.etag, uploader: cur.uploader });
        } else files.removeSync(id);
        db.deleteBlob(id);
        unsettled.delete(id);
      } catch (e) {
        console.error(`Could not keep the old version’s bytes of ${id} (tried again in a minute): ${e?.code || ''} ${e?.message || e}`);
        // A newer try (a later version) replaces an older one: the file's current bytes belong to the newest old version.
        unsettled.set(id, { oldNo });
        failed.push(id);
      }
      ws.bytesChanged(id);
    }
    for (const k of dropped) {
      if (!db.blob(k)) continue;
      // Forgotten only once removed: bytes that couldn’t be removed stay recorded (and counted), not lost on disk.
      try { files.removeSync(k); db.deleteBlob(k); } catch (e) { console.error(`Could not remove the bytes of ${k}: ${e?.code || ''} ${e?.message || e}`); }
      ws.bytesChanged(itemIdOf(k));
    }
    return failed;
  }
  const unsettled = new Map(); // item id -> { oldNo }: old version bytes still to be moved (see settleBytes)
  const settleRetry = setInterval(() => {
    if (unsettled.size) safely('Keeping old versions’ bytes', () => settleBytes([...unsettled].map(([id, u]) => ({ id, oldNo: u.oldNo }))));
  }, 60000);
  settleRetry.unref?.();
  /** New bytes for a file whose old version's bytes are still waiting to be moved: try now, else refuse (503). */
  const settledFirst = (key) => {
    const id = itemIdOf(key);
    if (key !== id || !unsettled.has(id)) return;
    settleBytes([{ id, oldNo: unsettled.get(id).oldNo }]);
    if (unsettled.has(id)) throw new HttpError(503, 'This file is busy on the server (another program has it open). Try again in a minute.', { code: 'bytes_busy' });
  };

  /**
   * Overwriting a file's bytes (an upload, a resumable upload finishing, a server-side copy onto it) keeps the
   * previous bytes when nothing else does: the app normally copies them to the old version's key first (id@vN), but
   * a browser that skipped that (an old app version, an interrupted step, a script calling the API) would lose them.
   * They are moved aside (an instant rename) to `<id>@prior<time>`, recorded with item_id `~prior:<id>` (so they
   * never show up as the file's bytes and aren't reachable through the file routes) and removed after
   * PRIOR_BYTES_KEEP_DAYS (default 7; 0 = off), at most PRIOR_MAX_PER_ITEM (3) per file, and with the file when it is
   * deleted for good. They count against the storage of whoever uploaded those bytes (else the file's owner); kept
   * bytes that would take that person over the storage limit go first, oldest first (they are a safety net, and
   * must never stop anyone from uploading). An admin can recover them from the data folder or a backup
   * (the blobs table names the stored file).
   *
   * keepPrior(key, newEtag) returns the place() options that do it (see files.js): nothing is kept when the bytes
   * stay the same, or when a version of the file already holds the same bytes.
   */
  const priorKeepMs = Number(config.priorKeepDays ?? process.env.PRIOR_BYTES_KEEP_DAYS ?? PRIOR_KEEP_DAYS) * 86400000;
  const priorOf = (id) => `~prior:${id}`;
  function keepPrior(key, newEtag = null) {
    const id = itemIdOf(key);
    if (key !== id || !(priorKeepMs > 0)) return {};
    let aside = null; let cur = null;
    return {
      keepAside: (r) => {
        cur = db.blob(key);
        const etag = newEtag ?? r?.etag;
        if (!cur || (etag && cur.etag === etag)) return null;
        if (db.blobsOfItem(id).some((b) => b.key !== key && b.etag === cur.etag)) return null; // a version has them
        aside = `${id}@prior${Date.now()}${randomToken(3)}`;
        return aside;
      },
      asideFailed: () => { aside = null; },
      recordPrior: () => {
        if (!aside || !cur) return;
        const by = cur.uploader || ws.items[id]?.ownerId || null;
        db.putBlob({ key: aside, itemId: priorOf(id), size: cur.size, mime: cur.mime, etag: cur.etag, uploader: by });
        const priors = db.blobsOfItem(priorOf(id)).sort((a, b) => b.created_at - a.created_at);
        const extra = priors.slice(PRIOR_MAX_PER_ITEM).map((b) => dropBlob(b.key));
        // Once the new bytes are recorded too (this runs inside the transaction that records them), and the extra
        // kept bytes above are gone.
        if (by && userQuota > 0) setImmediate(() => safely('Trimming kept previous bytes', () => trimPriors(by)));
        Promise.all(extra).then(() => setImmediate(() => safely('Trimming kept previous bytes', trimPriorsToQuotas)));
      },
    };
  }
  /** Kept previous bytes (see keepPrior) that take this person over the storage limit go, oldest first. */
  function trimPriors(userId) {
    let over = db.bytesOfUploader(userId) - userQuota;
    if (over <= 0) return;
    const theirs = db.blobsOfUploader(userId).filter((b) => b.item_id.startsWith('~prior:')).sort((a, b) => a.created_at - b.created_at);
    for (const b of theirs) {
      if (over <= 0) break;
      dropBlob(b.key);
      over -= b.size;
    }
  }
  /**
   * The storage limits set in Admin Console hold for kept previous bytes too, so they never take more disk than the
   * limits allow: those of a file count where the file does (its owner's My Folders, or its team folder; the
   * uploader's My Folders once the file is gone) against that place's quota, and all of them against the
   * organization's total. Those over a limit go, oldest first. They aren't added to the storage people see or are
   * checked against: they're a safety net, and must never stop anyone from uploading.
   */
  function trimPriorsToQuotas() {
    const org = ws.org || {};
    const userLimit = Number(org.userQuota) || 0;
    const total = Number(org.quota) || 0;
    const teamQuota = (k) => Number(ws.lists.get('teams')?.map.get(k)?.v?.quota) || 0;
    const limitOf = (k) => (k.startsWith('my:') ? userLimit : teamQuota(k));
    if (!userLimit && !total && !ws.array('teams').some((t) => Number(t.quota) > 0)) return null;
    let priors = db.priorBlobs().filter((b) => !priorsDropping.has(b.key)).sort((a, b) => a.created_at - b.created_at);
    if (!priors.length) return null;
    const placeOf = (b) => {
      const it = ws.items[b.item_id.slice('~prior:'.length)];
      if (it) return usageKey(it);
      return b.uploader ? `my:${b.uploader}` : null;
    };
    const usedAt = (k) => (ws.usage.get(k) || 0) + (k.startsWith('my:') ? ws.mediaUse?.get(k.slice(3)) || 0 : 0);
    const gone = new Set();
    const byPlace = new Map();
    for (const b of priors) { const k = placeOf(b); if (k) { if (!byPlace.has(k)) byPlace.set(k, []); byPlace.get(k).push(b); } }
    for (const [k, list] of byPlace) {
      const limit = limitOf(k);
      if (!(limit > 0)) continue;
      let over = usedAt(k) + list.reduce((n, b) => n + b.size, 0) - limit;
      for (const b of list) { if (over <= 0) break; gone.add(b.key); over -= b.size; }
    }
    priors = priors.filter((b) => !gone.has(b.key));
    if (total > 0) {
      let over = ws.usedTotal() + priors.reduce((n, b) => n + b.size, 0) - total;
      for (const b of priors) { if (over <= 0) break; gone.add(b.key); over -= b.size; }
    }
    return Promise.all([...gone].map((key) => { priorsDropping.add(key); return dropBlob(key).finally(() => priorsDropping.delete(key)); }));
  }
  const priorsDropping = new Set(); // kept previous bytes being removed (not counted again meanwhile)
  /** Remove kept previous bytes older than the retention (and those of files deleted for good: removeItemBlobs). */
  function cleanPriors() {
    const drops = [];
    for (const b of db.allBlobs()) {
      if (!b.item_id.startsWith('~prior:') || Date.now() - b.created_at < priorKeepMs) continue;
      drops.push(dropBlob(b.key));
    }
    return Promise.all(drops); // resolves once every removal tried here is done (tests; the sweep doesn't wait)
  }
  /** Trash retention (the organization's trashRetentionDays): removes old Trash and its bytes. */
  async function purgeTrash() {
    try {
      const ids = ws.purgeTrash();
      if (!ids.length) return;
      await removeItemBlobs(ids);
      broadcast();
    } catch (e) { console.error('Emptying old Trash failed', e); }
  }
  async function removeItemBlobs(ids) {
    for (const id of ids) {
      for (const b of [...db.blobsOfItem(id), ...db.blobsOfItem(priorOf(id))]) await dropBlob(b.key);
      ws.bytesChanged(id);
    }
  }

  // ---- share links ----
  const unlockCookieName = (token) => `wdl_${crypto.createHash('sha256').update(token).digest('hex').slice(0, 16)}`;
  const unlockValue = (token, it) => sign(secret, `${token}|${hashValue(it.link?.secretHash || null)}`);

  /**
   * Visits to a link (and wrong passwords) are logged on the item, which rewrites the whole item: so anonymous
   * visitors can't make the server rewrite big documents over and over, entries are collected and written at most
   * once every few seconds. Download counts waiting here count already (see downloadsOf).
   */
  const LINK_LOG_EVERY = 5000;
  /**
   * A link's log keeps its newest 300 visits (views, downloads, ...) and, apart from them, its newest 50 wrong
   * passwords: guesses (which anyone with the address can send) never push real visits out of the log.
   */
  const LINK_LOG_VISITS = 300;
  const LINK_LOG_FAILED = 50;
  const FAILED_EVENTS = new Set(['password-failed', 'password-limit']);
  const capLinkLog = (list) => {
    let visits = 0; let failed = 0;
    return list.filter((e) => (FAILED_EVENTS.has(e?.event) ? ++failed <= LINK_LOG_FAILED : ++visits <= LINK_LOG_VISITS));
  };
  const linkLogQueue = new Map(); // itemId -> { entries (newest first), downloads }
  let linkLogTimer = null;
  function flushLinkLog(quiet = false) {
    if (!linkLogQueue.size) return;
    const queued = [...linkLogQueue];
    linkLogQueue.clear();
    for (const [id, q] of queued) {
      try {
        ws.patchItem(id, (it) => ({
          ...it,
          linkLog: capLinkLog([...q.entries, ...(Array.isArray(it.linkLog) ? it.linkLog : [])]),
          ...(q.downloads && it.link ? { link: { ...it.link, downloads: (it.link.downloads || 0) + q.downloads } } : {}),
        }));
      } catch (e) { console.error(`Couldn't record share-link visits for ${id}: ${e?.message || e}`); } // runs from a timer: never stop the server
    }
    if (!quiet) broadcast();
  }
  const linkLogTick = () => { linkLogTimer = null; if (linkLogQueue.size) { flushLinkLog(); linkLogTimer = setTimeout(linkLogTick, LINK_LOG_EVERY); } };
  /** download: true (or a number of files) when this visit downloaded something, counted against the link's limit. */
  function queueLinkLog(itemId, entry, download = false) {
    let q = linkLogQueue.get(itemId);
    if (!q) linkLogQueue.set(itemId, q = { entries: [], downloads: 0 });
    if (entry) { q.entries.unshift(entry); if (q.entries.length > LINK_LOG_VISITS) q.entries = capLinkLog(q.entries); }
    if (download) q.downloads += download === true ? 1 : Number(download) || 0;
    // The first entry is written at once; more arriving soon after wait for the next write.
    if (!linkLogTimer) { flushLinkLog(); linkLogTimer = setTimeout(linkLogTick, LINK_LOG_EVERY); }
  }
  const downloadsOf = (it) => (it.link?.downloads || 0) + (linkLogQueue.get(it.id)?.downloads || 0);
  /** linkStatus(), counting downloads not written yet. */
  const statusOf = (it) => linkStatus({ org: ws.org }, it?.link ? { ...it, link: { ...it.link, downloads: downloadsOf(it) } } : it);
  /**
   * One entry of a link's activity. ip: the visitor's address as this server sees it (behind a trusted proxy, from
   * X-Forwarded-For; see lib/proxy.js), never one the browser reports. vid: a short id for counting visitors that
   * isn't their address (a keyed hash of the visitor cookie, see visitorOf), the same for every visit they make.
   */
  const logEntry = (req, la, event, extra = {}) => ({
    id: `la_${randomToken(6)}`, at: Date.now(), event, ip: ipOf(req), device: deviceOf(req.headers['user-agent']),
    vid: sign(secret, `visitor|${visitorOf(req, la)}`).slice(0, 12),
    who: la.who ? { name: la.who.user.name, email: la.who.user.email } : null, ...extra,
  });
  /**
   * Link visitors are told apart by a random cookie (wdv) the link page sets, or else by their address and browser.
   * Reading a file's bytes through a link is counted once per visitor: after a counted read, the same visitor may
   * read that file again (preview, then save; resume; seek in a video) for PASS_MS without using up the link's
   * download limit again.
   */
  const VISITOR_COOKIE = 'wdv';
  const PASS_MS = 30 * 60000;
  const downloadPasses = new Map(); // `${token}|${fileId}|${visitor}` -> expires at
  const visitorOf = (req, la) => {
    if (la?.who) return `u:${la.who.user.id}`;
    const v = parseCookies(req.headers.cookie)[VISITOR_COOKIE];
    return v && /^[A-Za-z0-9_-]{16,40}$/.test(v) ? `c:${v}` : `a:${ipOf(req)}|${String(req.headers['user-agent'] || '').slice(0, 200)}`;
  };
  const passKey = (token, fileId, req, la) => `${token}|${fileId}|${visitorOf(req, la)}`;
  const hasPass = (k) => { const t = downloadPasses.get(k); if (t && t > Date.now()) return true; if (t) downloadPasses.delete(k); return false; };
  const givePass = (k) => {
    if (downloadPasses.size > 20000) { const now = Date.now(); for (const [x, t] of downloadPasses) if (t <= now) downloadPasses.delete(x); }
    if (downloadPasses.size > 20000) downloadPasses.delete(downloadPasses.keys().next().value);
    downloadPasses.set(k, Date.now() + PASS_MS);
  };
  // A visitor's download is logged once per pass, whether the app reports it before or after reading the bytes.
  const loggedDownloads = new Map(); // pass key -> until
  const firstLog = (k) => {
    const t = loggedDownloads.get(k);
    if (t && t > Date.now()) return false;
    if (loggedDownloads.size > 20000) loggedDownloads.delete(loggedDownloads.keys().next().value);
    loggedDownloads.set(k, Date.now() + PASS_MS);
    return true;
  };

  /** What a visitor may do with the link right now. */
  function linkAccess(req, token) {
    const id = ws.tokens.get(token);
    const it = id && ws.items[id];
    if (!it || isTrashedDeep(ws.items, id) || it.link?.token !== token) return null;
    // Someone who must still change their password or set up two-factor sign-in visits like anyone else.
    const signedIn = sessionOf(req);
    const who = signedIn && !mustChange(signedIn.user) && !needs2fa(signedIn.user) ? signedIn : null;
    const st = statusOf(it);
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
  /** The link settings a visitor's page needs (never the password digest). */
  const publicLink = (link) => {
    if (!link) return null;
    const out = { ...link, secretHash: link.secretHash || link.secret ? { alg: 'hidden' } : null };
    delete out.secret;
    return out;
  };
  /**
   * A file's contents as a link visitor's page loads them on demand (GET /api/links/:token/content/:id): the same
   * marker browsers get for large files (lazyOf in lib/workspace.js), for every file that has contents.
   */
  const linkLazy = (it) => {
    if (it?.type !== 'file') return null;
    const lz = lazyOf(it);
    if (lz) return { ...lz, fields: CONTENT_FIELDS.filter((f) => it[f] != null) };
    const fields = CONTENT_FIELDS.filter((f) => it[f] != null);
    if (!fields.length) return null;
    let size = 0;
    for (const f of fields) size += typeof it[f] === 'string' ? it[f].length : JSON.stringify(it[f]).length;
    return { sig: `${it.version || 1}.${it.modifiedAt || 0}.${size}`, size, fields };
  };
  /**
   * An item as a link visitor sees it: no sharing details, comments or history. light: without its contents (a
   * folder's listing; anything under a data protection block), which the page loads when a file is opened.
   * anon: a visitor who isn't signed in: nothing about who owns, changed or (through a file request) sent the files
   * inside (the link's own owner stays: the page says who shared it).
   */
  function publicItem(it, root, light = false, anon = false) {
    const v = { ...it };
    for (const f of ['favoriteBy', 'openedBy', 'lock', 'meta', 'description', 'annotations']) delete v[f];
    const lz = light ? linkLazy(it) : null;
    if (lz) { for (const f of lz.fields) delete v[f]; v[LAZY_FIELD] = lz; } else if (light) for (const f of CONTENT_FIELDS) delete v[f];
    Object.assign(v, { favorite: false, lastOpened: null, sharedWith: [], comments: [], linkLog: [], versions: [], labels: [] });
    const own = ws.bytesOf(it.id);
    v._bytes = own[it.id] ? { [it.id]: own[it.id] } : {};
    if (it.id === root.id) {
      v.parentId = null;
      v.link = publicLink(it.link);
    } else v.link = null;
    if (anon) {
      delete v.modifiedBy;
      if (it.id !== root.id) delete v.ownerId;
      if (v.uploadedBy) v.uploadedBy = { name: '', email: '', requestId: null };
    }
    return v;
  }
  /** Before a visitor may open the link (password, sign-in): only what the gate page needs — not even the name. */
  const lockedItem = (it) => ({
    id: it.id, type: it.type, ext: it.type === 'file' ? it.ext : undefined, name: '', parentId: null, space: 'user', trashed: false,
    favorite: false, lastOpened: null, sharedWith: [], comments: [], linkLog: [], versions: [], labels: [], _bytes: {}, link: publicLink(it.link),
  });
  /**
   * Data protection "block" for public links (Admin Console → Data protection): a visitor without access of their own
   * gets nothing out of an "anyone with the link" share that holds sensitive data — not the bytes, the contents, a
   * .zip or presentation media — the same rule the link page applies, checked on the text the server has (see
   * Workspace.checkDlp). Remembered for a few seconds per shared item (byte ranges of a video come in quick runs).
   */
  const dlpChecks = new Map(); // shared item id -> { at, blocked }
  function linkDlpBlocked(la) {
    if (!la || la.hasAccess) return false;
    const p = ws.org?.policies?.dlp;
    if (!p?.enabled || p.action !== 'block' || p.publicLinks === false || la.it.link?.access !== 'anyone') return false;
    const hit = dlpChecks.get(la.it.id);
    if (hit && Date.now() - hit.at < 3000) return hit.blocked;
    let blocked = false;
    try { ws.checkDlp({ ...la.it, link: null }, la.it); } catch (e) { if (!(e instanceof Reject)) throw e; blocked = true; }
    if (dlpChecks.size > 2000) dlpChecks.clear();
    dlpChecks.set(la.it.id, { at: Date.now(), blocked });
    return blocked;
  }
  const refuseDlp = (la) => {
    if (linkDlpBlocked(la)) throw new HttpError(403, 'This file can’t be shared publicly: it contains sensitive information.', { code: 'dlp_blocked' });
  };
  /**
   * Reading a share link's listing or contents without signing in: at most linkReadMax (120) requests a minute per
   * address, like the link's other public routes, so nobody can pull a public folder's documents in bulk.
   */
  const linkReadLimit = createRateLimiter({ max: config.linkReadMax ?? 120, windowMs: 60000 });
  const limitLinkRead = (req) => {
    if (sessionOf(req)) return;
    const ip = ipOf(req);
    const wait = linkReadLimit.check(`r:${ip}`);
    if (wait) throw new HttpError(429, `Too many requests. Try again in ${wait} second(s).`, { retryAfter: wait });
    linkReadLimit.fail(`r:${ip}`);
  };

  /** The organization as a link visitor's page needs it: its name and look, and the policies that decide what links do. */
  const linkOrg = () => {
    const o = ws.org || {}; const p = o.policies || {};
    return {
      name: o.name, domain: o.domain, branding: o.branding, labels: [], dataTemplates: [], legalHolds: [],
      policies: { publicLinks: p.publicLinks, linkPasswordRequired: p.linkPasswordRequired, downloadRestriction: p.downloadRestriction, watermarkPublicLinks: p.watermarkPublicLinks, dlp: p.dlp },
    };
  };

  // ---- routes ----
  const routes = [];
  const route = (method, pattern, handler) => {
    const keys = [];
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
    routes.push({ method, re, keys, handler });
  };

  route('GET', '/api/health', (req, res) => {
    const setup = db.userCount() === 0;
    // signedIn: whether this request carries a live session (so a signed-out page needn't ask /api/me and get a 401).
    const a = setup ? null : sessionOf(req);
    // mail: "Forgot password" can email a link. Admins also get details (disk, backups, email queue, version).
    send(res, 200, {
      ok: true, mode: 'server', setup, setupTokenRequired: setup && !!setupToken, signedIn: !!a, ...(a || setup ? {} : signedOutWhy(req)), maxUploadMb: Math.round(maxUpload / 1048576), mail: ops.resetAvailable(),
      ...(a?.user.role === 'Admin' ? { details: ops.healthDetails() } : {}),
    });
  });
  /**
   * What signed-out pages (sign-in, password reset, link and file request pages) show of the organization: its name,
   * the look of public pages, its User Agreement / Privacy Policy links and the idle sign-out time. No account is
   * needed, so it holds only what those pages show anyone. brandingCustom: an admin changed the look from a new
   * installation's default (until then the app keeps its built-in look; see applyPublicOrg in src/data/defaults.js).
   */
  const DEFAULT_BRANDING = defaultOrg().branding;
  route('GET', '/api/public-info', (req, res) => {
    const o = ws.org || {};
    const b = o.branding || {};
    const brandingCustom = Object.keys({ ...DEFAULT_BRANDING, ...b }).some((k) => JSON.stringify(b[k] ?? null) !== JSON.stringify(DEFAULT_BRANDING[k] ?? null));
    const url = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v.trim()) ? v.trim() : '');
    send(res, 200, {
      ok: true, name: String(o.name || ''), branding: b, brandingCustom, termsUrl: url(o.termsUrl), privacyUrl: url(o.privacyUrl),
      supportEmail: String(o.supportEmail || ''), sessionTimeout: Number(o.policies?.sessionTimeout) || 0, mail: ops.resetAvailable(),
    });
  });
  // Email settings, "Forgot password", health details, alerts and /metrics (lib/opsRoutes.js).
  ops = addOpsRoutes({
    route, db, ws, mail, backups, dataDir, send, readJson, HttpError, requireAdmin, ipOf, audit, broadcast,
    minFreeBytes: Number(config.minFreeMb ?? process.env.MIN_FREE_MB ?? 500) * MB, forgotIpMax: config.forgotIpMax,
    log: config.quiet ? {} : console, env: config.mailEnv ?? process.env,
    endSessions: (userId) => { db.endUserSessions(userId, null); ws.touchSessions(); endSessionStreams((c) => c.userId === userId); },
    liveCount: () => conns.size,
  });

  // First run: create the first admin from the browser (only while there are no users at all), with the setup
  // token from the server's log (or SETUP_TOKEN). Body: { name, email, password, setupToken, orgName }.
  let settingUp = false; // two first-run requests at once must not both create an admin
  route('POST', '/api/setup', async (req, res) => {
    if (db.userCount() > 0 || settingUp) throw new HttpError(409, 'Setup is already done. Sign in instead.');
    const ip = ipOf(req);
    const wait = setupLimit.check(`ip:${ip}`);
    if (wait) throw new HttpError(429, `Too many attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`, { retryAfter: wait });
    const body = await readJson(req, 64 * 1024);
    if (db.userCount() > 0 || settingUp) throw new HttpError(409, 'Setup is already done. Sign in instead.');
    if (setupToken && !safeEqual(String(body.setupToken || '').trim(), setupToken)) {
      setupLimit.fail(`ip:${ip}`);
      throw new HttpError(403, body.setupToken ? 'That setup token isn’t right. Copy it from the server’s log.' : 'Enter the setup token from the server’s log.', { code: 'setup_token_invalid' });
    }
    settingUp = true;
    let id;
    try {
      const weak = weakPassword(body.password, { email: body.email, name: body.name });
      if (weak) throw new HttpError(400, weak, { code: 'weak_password' });
      id = await createUser(db, { ...body, role: 'Admin' });
    } finally { settingUp = false; }
    ws.reloadUsers();
    ws.setOrgName(body.orgName);
    const { token, session } = sessions.create(id, { remember: true, device: deviceOf(req.headers['user-agent']), ip: ipOf(req) });
    audit(id, 'Workspace set up', body.email, 'First admin account created', ipOf(req));
    send(res, 200, { user: meOf(db.userById(id)), sessionId: session.id }, { 'Set-Cookie': cookieHeader(COOKIE, token, { maxAge: sessions.maxAge(true), secure: secureCookies(req) }) });
    broadcast();
  });

  route('POST', '/api/auth/login', async (req, res) => {
    const body = await readJson(req, 64 * 1024);
    const email = String(body.email || '').trim().toLowerCase();
    const ip = ipOf(req);
    const user = db.userByEmail(email);
    const known = knownDevice(req, user);
    const wait = loginLimit.check(`e:${email}|${ip}`) || (known ? null : acctLimit.check(`e:${email}`)) || ipLimit.check(`ip:${ip}`);
    if (wait) throw new HttpError(429, `Too many sign-in attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`, { retryAfter: wait });
    // Counted before the (slow) password check, so many attempts sent at once can't all get past the limit.
    const giveBackOne = loginLimit.reserve(`e:${email}|${ip}`);
    const giveBackAcct = known ? () => {} : acctLimit.reserve(`e:${email}`);
    const giveBack = () => { giveBackOne(); giveBackAcct(); };
    const giveBackIp = ipLimit.reserve(`ip:${ip}`);
    const ok = user ? await verifyPassword(body.password, user.password_hash) : (await burnTime(body.password), false);
    if (!ok || !user) {
      if (user) auditFailedSignIn(user, 'Wrong password', ip);
      throw new HttpError(401, 'Wrong email or password.');
    }
    if (user.status !== 'active') throw new HttpError(403, 'This account is deactivated. Ask your WorkDrive admin.');
    const sec = ws.prefsOf(user.id).settings?.security || {};
    if (sec.twoFactor && sec.totpSecret) {
      if (!body.code) { giveBack(); giveBackIp(); send(res, 200, { needCode: true }); return; }
      if (!(await useTotp(user.id, sec.totpSecret, body.code))) {
        auditFailedSignIn(user, 'Wrong two-factor code', ip);
        throw new HttpError(401, 'That code isn’t right. Check your authenticator app and try again.', { needCode: true });
      }
    }
    giveBackIp();
    giveBackAcct(); // a successful sign-in doesn't count against the account
    loginLimit.clear(`e:${email}|${ip}`);
    const remember = body.remember !== false;
    const device = deviceOf(req.headers['user-agent']);
    const { token, session } = sessions.create(user.id, { remember, device, ip });
    audit(user.id, 'Signed in', user.email, `${device} · ${remember ? 'Kept signed in' : 'This session only'}`, ip);
    send(res, 200, { user: meOf(user), sessionId: session.id, mustChangePassword: mustChange(user) }, { 'Set-Cookie': [
      cookieHeader(COOKIE, token, { maxAge: sessions.maxAge(remember), secure: secureCookies(req) }),
      cookieHeader(KNOWN_COOKIE, knownValue(user.id), { maxAge: 365 * 86400000, secure: secureCookies(req), path: '/api/auth/' }),
    ] });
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
    send(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(COOKIE, '', { maxAge: 0, secure: secureCookies(req) }) });
  });

  route('GET', '/api/me', (req, res) => {
    const a = sessionOf(req);
    if (!a) { send(res, 401, { error: 'Not signed in', setup: db.userCount() === 0, ...signedOutWhy(req) }); return; }
    send(res, 200, { user: meOf(a.user), sessionId: a.session.id, mustChangePassword: mustChange(a.user), needs2fa: needs2fa(a.user) });
  });

  /** Check the signed-in person's password (limited like sign-in: counted before the slow check). */
  const checkOwnPassword = async (user, password) => {
    const wait = loginLimit.check(`pw:${user.id}`);
    if (wait) throw new HttpError(429, 'Too many attempts. Try again later.');
    const giveBack = loginLimit.reserve(`pw:${user.id}`);
    const ok = await verifyPassword(password, user.password_hash);
    if (ok) giveBack();
    return ok;
  };

  route('POST', '/api/auth/verify-password', async (req, res) => {
    const { user } = requireUser(req, { setup: true });
    const body = await readJson(req, 64 * 1024);
    send(res, 200, { ok: await checkOwnPassword(user, body.password) });
  });

  // Body: { current, next }. Also how someone signed in with a temporary password picks their own.
  route('POST', '/api/auth/password', async (req, res) => {
    const { user, session } = requireUser(req, { setup: true, passwordChange: true });
    const body = await readJson(req, 64 * 1024);
    if (!(await checkOwnPassword(user, body.current))) throw new HttpError(400, 'Your current password is wrong', { code: 'wrong_password' });
    const problem = passwordProblem(body.next) || weakPassword(body.next, { email: user.email, name: user.name });
    if (problem) throw new HttpError(400, problem);
    if (mustChange(user) && body.next === body.current) throw new HttpError(400, 'Choose a password different from the temporary one', { code: 'same_password' });
    db.setPassword(user.id, await hashPassword(body.next), false);
    ws.reloadUsers();
    ops.revokePasswordLinks(user.id); // a reset link emailed earlier can't set another password now
    // Other devices must sign in again with the new password (every one of them, however many sessions there are).
    db.endOtherSessions(user.id, session.id, user.id);
    ws.touchSessions();
    endSessionStreams((c) => c.userId === user.id && c.sessionId !== session.id);
    audit(user.id, 'Password changed', 'Account', '', ipOf(req));
    send(res, 200, { ok: true });
    broadcast();
  });

  // ---- Two-factor sign-in: turned on or off only with a valid code (never through ordinary settings changes) ----
  // Body: { action: 'enable', secret, code, password, currentCode? } or { action: 'disable', code }.
  // Turning it on needs the account password (a borrowed session can't lock the owner out with a new secret);
  // replacing an existing secret also needs a code from the current one.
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
      if (typeof body.password !== 'string' || !body.password) throw new HttpError(400, 'Enter your current password', { code: 'password_required' });
      if (!(await checkOwnPassword(user, body.password))) throw new HttpError(400, 'Your current password is wrong', { code: 'wrong_password' });
      if (sec.twoFactor && sec.totpSecret) {
        if (!/^\d{6}$/.test(String(body.currentCode || ''))) throw new HttpError(400, 'Enter a code from your current authenticator app', { code: 'current_code_required' });
        if (!(await useTotp(user.id, sec.totpSecret, body.currentCode))) { loginLimit.fail(`2fa:${user.id}`); throw new HttpError(400, 'The code from your current authenticator app isn’t right', { code: 'current_code_invalid' }); }
      }
      if (!(await useTotp(`new:${user.id}`, secret, code))) { loginLimit.fail(`2fa:${user.id}`); throw new HttpError(400, 'That code isn’t right'); }
      totpUsed.set(user.id, totpUsed.get(`new:${user.id}`)); totpUsed.delete(`new:${user.id}`);
      next = { ...sec, twoFactor: true, totpSecret: secret, twoFactorSince: Date.now() };
    } else if (body.action === 'disable') {
      if (ws.org?.policies?.twoFactor) throw new HttpError(403, 'Your organization requires two-factor authentication');
      if (!sec.totpSecret || !(await useTotp(user.id, sec.totpSecret, code))) { loginLimit.fail(`2fa:${user.id}`); throw new HttpError(400, 'That code isn’t right'); }
      next = { ...sec, twoFactor: false, totpSecret: null };
    } else throw new HttpError(400, 'Unknown action');
    ws.setSecurity(user.id, next);
    audit(user.id, body.action === 'enable' ? 'Two-factor sign-in turned on' : 'Two-factor sign-in turned off', user.email, '', ipOf(req));
    send(res, 200, { ok: true });
    broadcast();
  });

  // ---- Admin Console: backups ----
  route('GET', '/api/admin/backup', async (req, res) => {
    requireAdmin(req);
    send(res, 200, backups.status());
  });
  // Body { wait: false }: start it and answer at once (the console then follows the progress with GET).
  route('POST', '/api/admin/backup', async (req, res) => {
    const { user } = requireAdmin(req);
    const body = await readJson(req, 1024);
    if (body.wait === false) {
      const started = !backups.running;
      const run = backups.run();
      if (started) run.then((r) => audit(user.id, r.ok ? 'Backup made' : 'Backup failed', r.name || '', r.ok ? '' : r.error, ipOf(req)));
      send(res, 202, backups.status());
      return;
    }
    const r = await backups.run();
    audit(user.id, r.ok ? 'Backup made' : 'Backup failed', r.name || '', r.ok ? '' : r.error, ipOf(req));
    send(res, r.ok ? 200 : 500, backups.status());
  });

  // ---- Admin Console: figures over the whole workspace (an admin's browser only has what they can open) ----
  route('GET', '/api/admin/stats', async (req, res) => {
    requireAdmin(req);
    send(res, 200, adminStats(ws));
  });
  route('GET', '/api/admin/users/:id/offboard-summary', async (req, res, p) => {
    requireAdmin(req);
    if (!db.userById(p.id)) throw new HttpError(404, 'Unknown user');
    send(res, 200, offboardSummary(ws, p.id));
  });

  // ---- Admin Console: accounts ----
  // Accounts an admin creates (one by one or imported) start with a temporary password the person must change.
  route('POST', '/api/admin/users', async (req, res) => {
    const { user } = requireAdmin(req);
    const body = await readJson(req, 64 * 1024);
    const id = await createUser(db, body, { mustChangePassword: true });
    ws.reloadUsers();
    audit(user.id, 'User added', body.name, `${body.email} · Role: ${body.role || 'Member'}`, ipOf(req));
    const welcomeEmail = ops.welcome(id, user.id); // a link to choose their password, when email is set up
    send(res, 200, { user: meOf(db.userById(id)), welcomeEmail });
    broadcast();
  });

  // Send an account's invitation again (Admin Console → Guests): a new link to choose their password, the same email a
  // new account gets. Only when email is set up; earlier links keep working until they're used or expire.
  route('POST', '/api/admin/users/:id/welcome', async (req, res, p) => {
    const { user } = requireAdmin(req);
    const target = db.userById(p.id);
    if (!target) throw new HttpError(404, 'No such user');
    if (!ops.resetAvailable()) throw new HttpError(409, 'Email isn’t set up, so invitations can’t be sent.', { code: 'mail_off' });
    if (target.status !== 'active') throw new HttpError(409, 'This account can’t sign in: reactivate it first.', { code: 'inactive' });
    if (!ops.welcome(target.id, user.id)) throw new HttpError(500, 'The invitation couldn’t be sent. Try again later.');
    audit(user.id, 'Invitation re-sent', target.email, 'A link to choose a password was emailed', ipOf(req));
    send(res, 200, { ok: true, welcomeEmail: true });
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
      try { results.push({ email: u?.email, ok: true, id: await createUser(db, u && typeof u === 'object' ? u : {}, { mustChangePassword: true }) }); }
      catch (e) { if (!(e instanceof InputError)) throw e; results.push({ email: u?.email, ok: false, error: e.message }); }
    }
    const added = results.filter((r) => r.ok).length;
    if (added) {
      ws.reloadUsers();
      for (const r of results) if (r.ok) r.welcomeEmail = ops.welcome(r.id, user.id);
      audit(user.id, 'Users imported', `${added} ${added === 1 ? 'user' : 'users'}`, results.filter((r) => r.ok).map((r) => r.email).slice(0, 20).join(', ') + (added > 20 ? ', …' : ''), ipOf(req));
      broadcast();
    }
    send(res, 200, { results });
  });

  route('POST', '/api/admin/users/:id/password', async (req, res, p) => {
    const { user, session } = requireAdmin(req);
    const target = db.userById(p.id);
    if (!target) throw new HttpError(404, 'Unknown user');
    const body = await readJson(req, 64 * 1024);
    // Their own password needs the current one, as in Settings → Security (POST /api/auth/password): an unattended
    // or stolen admin session must not be able to take the account over for good.
    if (target.id === user.id && !(await checkOwnPassword(user, body.current))) throw new HttpError(400, 'Your current password is wrong', { code: 'wrong_password' });
    const problem = passwordProblem(body.password);
    if (problem) throw new HttpError(400, problem);
    // Someone else's new password is a temporary one: they choose their own at their next sign-in.
    db.setPassword(target.id, await hashPassword(body.password), target.id !== user.id);
    ws.reloadUsers();
    ops.revokePasswordLinks(target.id); // reset links emailed before this no longer work
    if (target.id !== user.id) { db.endUserSessions(target.id, user.id); ws.touchSessions(); endSessionStreams((c) => c.userId === target.id); } else {
      // Their own password, set here: every other device signs in again (as with Settings → Security); this one stays.
      db.endOtherSessions(user.id, session.id, user.id); ws.touchSessions(); endSessionStreams((c) => c.userId === user.id && c.sessionId !== session.id);
    }
    audit(user.id, 'Password reset', target.name, `${target.email} · ${target.id === user.id ? 'signed out on other devices' : 'signed out everywhere'}`, ipOf(req));
    send(res, 200, { ok: true });
    broadcast();
  });

  // ---- workspace state ----
  // Someone who must still set up two-factor sign-in gets only their own account and settings (needs2fa: true).
  route('GET', '/api/state', (req, res) => {
    const { user, session } = requireUser(req, { setup: true });
    sendJson(res, 200, `{"state":${stateJsonFor(user)},"me":${JSON.stringify(meOf(user))},"sessionId":${JSON.stringify(session.id)},"needs2fa":${needs2fa(user)}}`);
  });

  route('GET', '/api/events', (req, res) => {
    const { user, session } = requireUser(req, { setup: true });
    const ip = ipOf(req);
    let mine = 0; let fromIp = 0; let sameSession = 0;
    for (const c of conns) { if (c.userId === user.id) mine++; if (c.sessionId === session.id) sameSession++; if (c.ip === ip) fromIp++; }
    if (sameSession >= STREAMS_PER_SESSION || mine >= STREAMS_PER_USER) throw new HttpError(429, 'Too many open windows. Close some WorkDrive tabs and try again.');
    if (fromIp >= STREAMS_PER_IP) throw new HttpError(429, 'Too many live connections from this address.');
    const gzip = wantsGzip(req);
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', Vary: 'Accept-Encoding', ...(gzip ? { 'Content-Encoding': 'gzip' } : {}) });
    // Compressed streams flush after every event so changes still arrive at once.
    let out = res;
    if (gzip) { out = zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH }); out.pipe(res); out.on('error', () => res.destroy()); }
    const c = { id: randomToken(12), userId: user.id, sessionId: session.id, res: out, raw: res, ip, limited: needs2fa(user) };
    out.write('retry: 3000\n\n');
    // The connection id first, in a tiny event: an open file can join live editing at once, without waiting for
    // the workspace snapshot (which can be large) to arrive.
    conns.add(c);
    connById.set(c.id, c);
    writeEvent(out, 'hello', { connId: c.id });
    sendSnapshot(c);
    req.on('close', () => { dropConn(c); if (out !== res) out.destroy(); });
  });

  // ---- live co-editing (rooms) ----
  /** The live connection named in a room request: must be this user's own. */
  const connOf = (user, id) => {
    const c = connById.get(String(id || ''));
    if (!c || c.userId !== user.id) throw new HttpError(409, 'Reconnecting… try again in a moment', { rejoin: true });
    return c;
  };
  const roomCall = (fn, limit = 4 * MB) => async (req, res, p) => {
    const { user } = requireUser(req);
    const body = await readJson(req, limit);
    const c = connOf(user, body.conn);
    try { send(res, 200, fn(c, user, p, body) ?? { ok: true }); } catch (e) {
      if (e instanceof RoomError) throw new HttpError(e.status, e.message, e.extra);
      throw e;
    }
  };
  const cidOf = (b) => String(b.cid || '').slice(0, 80);
  route('POST', '/api/rooms/:id/join', roomCall((c, user, p, b) => rooms.join(c.id, cidOf(b), user.id, p.id, String(b.kind || ''), Number.isInteger(b.since) ? b.since : null, typeof b.epoch === 'string' ? b.epoch : null)));
  /** Presentation media a live change names must be the editor's to use (see mediaAllowed), or already in the room. */
  const roomMediaOk = (user, itemId, value) => {
    const text = JSON.stringify(value ?? null);
    if (!text.includes('wdmedia:')) return;
    const added = [...mediaRefs(text)].filter((m) => !rooms.usesMedia(user.id, m));
    if (added.length && !mediaAllowed(user.id, added, itemId)) throw new HttpError(403, 'This presentation uses media you haven’t added');
  };
  route('POST', '/api/rooms/:id/seed', roomCall((c, user, p, b) => refuseIfDiskFull() ?? roomMediaOk(user, p.id, b.content) ?? rooms.seed(c.id, cidOf(b), user.id, p.id, b.content, typeof b.rev === 'string' ? b.rev : null), 32 * MB));
  // 16 MB: one document paragraph can hold several pictures (and its previous text travels with it).
  route('POST', '/api/rooms/:id/ops', roomCall((c, user, p, b) => refuseIfDiskFull() ?? roomMediaOk(user, p.id, b.ops) ?? rooms.ops(c.id, cidOf(b), user.id, p.id, Number(b.base), b.ops, b.derived, b.bid ? String(b.bid).slice(0, 120) : null), 16 * MB));
  route('POST', '/api/rooms/:id/presence', roomCall((c, user, p, b) => { rooms.presence(c.id, cidOf(b), user.id, p.id, b.cursor); }));
  route('POST', '/api/rooms/:id/leave', roomCall((c, user, p, b) => { rooms.leave(c.id, cidOf(b), p.id); }));


  // Answers { changes, rejected }: a refused change is listed in `rejected` with its reason, and `changes` carries
  // what the server has for it, so the browser puts its copy back; the rest of the batch still goes through.
  /**
   * Refuse new data while the data folder's disk is nearly full (MIN_FREE_MB), with a message people understand.
   * Without it a write fails half-way inside the database, the server reloads the whole workspace and every open
   * browser downloads everything again: each retry makes it worse. Checked at most every few seconds.
   */
  let disk = { at: 0, free: Infinity };
  function refuseIfDiskFull(adding = 0, req = null) {
    if (Date.now() - disk.at > 3000) disk = { at: Date.now(), free: freeBytes() };
    if (disk.free - Math.max(0, adding) >= minFreeBytes) return;
    req?.resume();
    throw new HttpError(507, 'The server is out of storage space, so changes can’t be saved right now. Your admin needs to free up space on the server. Your work is kept in this browser until then.', { code: 'disk_full' });
  }

  route('POST', '/api/ops', async (req, res) => {
    const { user } = requireUser(req, { setup: true });
    const body = await readJson(req, 32 * MB);
    if (!Array.isArray(body.ops)) throw new HttpError(400, 'ops must be a list');
    // Deleting (emptying Trash…) and sign-out still work, so space can be freed.
    if (!body.ops.every((o) => o?.op === 'del' || o?.c === 'sessions')) refuseIfDiskFull(Buffer.byteLength(JSON.stringify(body.ops)));
    if (body.ops.length > MAX_OPS) throw new HttpError(413, 'Too many changes at once');
    if (needs2fa(user) && body.ops.some((o) => o?.c !== 'prefs' && o?.c !== 'sessions')) throw new HttpError(403, 'Set up two-factor authentication to continue (Settings → Security).', { needs2fa: true });
    let r;
    const emailAfter = mail.watchOps(user.id, body.ops); // shares, mentions, approvals -> email (lib/mail.js)
    try {
      r = ws.apply(user.id, body.ops, { ip: ipOf(req) });
      emailAfter();
    } catch (e) {
      if (e instanceof Reject) throw new HttpError(e.status, e.message);
      throw e;
    }
    if (r.removedBlobs.length) await removeItemBlobs(r.removedBlobs);
    // Old versions whose bytes couldn't be moved yet (see settleBytes) are named, so the app can tell.
    const bytesPending = settleBytes(r.superseded, r.droppedBlobs);
    send(res, 200, { changes: r.changes, rejected: r.rejected, ...(r.transferred ? { transferred: r.transferred } : {}), ...(r.revoked ? { revoked: r.revoked } : {}), ...(bytesPending.length ? { bytesPending } : {}) });
    // Deactivated users and ended sessions lose their live streams (checked only when accounts or sessions changed).
    if (r.accountsChanged) {
      const activeIds = new Set([...ws.userRows.values()].filter((u) => u.status === 'active').map((u) => u.id));
      endSessionStreams((c) => !activeIds.has(c.userId) || !db.sessionById(c.sessionId) || !!db.sessionById(c.sessionId)?.ended_at);
    }
    broadcast();
  });

  // ---- file bytes ----
  /** Can this user read the bytes stored under key? */
  function canReadBytes(userId, key) {
    const it = ws.items[itemIdOf(key)];
    // Bytes that arrived before their item: nobody's until it arrives (they count against no one's own storage limit,
    // so they mustn't be a place to keep files). Copying them into a file that exists is allowed (see the copy route).
    if (!it) return false;
    return accessOf(ws.stateFor(userId), it) !== 'none';
  }
  /**
   * Bytes this person sent for items that don't exist (yet): { count, bytes }. Every upload asks, so the answer
   * doesn't read all of the person's files each time: they are gone through at most once a minute, and in between
   * only the bytes known to be waiting are looked at again (those whose item arrived or that were removed drop out); bytes stored
   * meanwhile are added as they arrive (notePending).
   */
  const pendingSeen = new Map(); // userId -> { at, keys: Map(key -> { itemId, size }) }
  const pendingOf = (userId) => {
    let p = pendingSeen.get(userId);
    if (!p || Date.now() - p.at > 60000) {
      p = { at: Date.now(), keys: new Map() };
      for (const b of db.blobsOfUploader(userId)) if (b.item_id !== '~media' && !ws.items[b.item_id]) p.keys.set(b.key, { itemId: b.item_id, size: b.size });
      pendingSeen.set(userId, p);
    }
    let count = 0; let bytes = 0;
    for (const [key, b] of p.keys) {
      if (ws.items[b.itemId] || !db.blob(key)) { p.keys.delete(key); continue; } // its item arrived, or the bytes went
      count++; bytes += b.size;
    }
    return { count, bytes };
  };
  /**
   * When bytes stored under key were first sent, for bytes still waiting for their item: sending them again keeps
   * that time, so they're cleared a day after the first upload all the same (cleanOrphanBlobs). Undefined: now.
   */
  const firstSent = (key) => (ws.items[itemIdOf(key)] ? undefined : db.blob(key)?.created_at);
  /** Bytes just stored by userId under key: waiting for their item when it doesn't exist yet. */
  const notePending = (userId, key, size) => {
    const p = pendingSeen.get(userId);
    if (p && !ws.items[itemIdOf(key)]) p.keys.set(key, { itemId: itemIdOf(key), size });
  };
  /** Admin Console quotas (My Folders, team folders) for new contents of an existing file, by their real size. */
  const quotaFor = (key, size) => {
    try { ws.checkBytesQuota(key, size); } catch (e) {
      if (e instanceof Reject) throw new HttpError(e.status || 413, e.message, { code: 'quota_exceeded' });
      throw e;
    }
  };
  /**
   * Bytes on their way in (uploads started but not finished, files still streaming), per person: they count against
   * the storage limit from the moment they start, so uploads sent side by side can't all fit "one at a time".
   */
  const reserved = new Map(); // userId -> Map(token -> bytes)
  const reservedOf = (userId, except = null) => { let n = 0; for (const [k, b] of reserved.get(userId) || []) if (k !== except) n += b; return n; };
  const reserve = (userId, bytes) => {
    const token = randomToken(9);
    let m = reserved.get(userId);
    if (!m) reserved.set(userId, m = new Map());
    m.set(token, Math.max(0, Number(bytes) || 0));
    return token;
  };
  const release = (userId, token) => { const m = reserved.get(userId); if (!m) return; m.delete(token); if (!m.size) reserved.delete(userId); };
  /**
   * Refuse when storing `adding` more bytes would take this person over the storage limit (USER_QUOTA_MB), counting
   * what they have stored and what is still arriving (except `own`: the reservation of the upload being checked).
   * key: the bytes replace what is stored there, which (when theirs) stops counting.
   */
  const checkQuota = (userId, adding, own = null, key = null) => {
    const old = key ? db.blob(key) : null;
    const replaced = old && old.uploader === userId ? old.size : 0;
    if (userQuota > 0 && db.bytesOfUploader(userId) - replaced + reservedOf(userId, own) + Math.max(0, adding) > userQuota) {
      throw new HttpError(413, `You’ve used your storage space (${Math.round(userQuota / MB)} MB). Delete some files or ask your admin for more.`, { code: 'quota_exceeded' });
    }
  };
  /**
   * The size an upload sent in one request declares (Content-Length). Storage limits and free space are checked
   * against it before the bytes arrive (and the server reads no more than it), so a body sent without one
   * (Transfer-Encoding: chunked) is refused with 411. Browsers always send it for a Blob or File body.
   */
  const declaredLength = (req) => {
    const v = req.headers['content-length'];
    if (v == null || req.headers['transfer-encoding']) { req.resume(); throw new HttpError(411, 'The file’s size is missing', { code: 'length_required' }); }
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < 0) { req.resume(); throw new HttpError(400, 'Invalid size'); }
    return n;
  };
  /** Keys of the server's own (presentation media) are never reached through the file routes. */
  const fileKeyOk = (key) => KEY_RE.test(key) && !/^media_/i.test(key);
  /**
   * May this user store (or replace) the bytes under key? Throws the reason when not: no edit access, checked out
   * by someone else, under a legal hold (held contents are never replaced), or too much waiting for items that
   * haven't arrived. Returns 'ok', or 'pending' for bytes that arrive just before their item (an upload racing the
   * change that creates it). from: the key the bytes are copied from (POST /api/files/:key/copy), null for an upload.
   */
  function checkWrite(userId, key, adding = 0, from = null) {
    const itemId = itemIdOf(key);
    const it = ws.items[itemId];
    const blob = db.blob(key);
    // An earlier version's bytes are kept as they were: they're written once, never replaced.
    if (key !== itemId && blob) throw new HttpError(409, 'Earlier versions can’t be changed', { code: 'version_exists' });
    if (!it) {
      if (blob && blob.uploader !== userId) throw new HttpError(403, 'You can’t change this file');
      const p = pendingOf(userId);
      if (p.count >= PENDING_BLOBS || p.bytes + adding > pendingMax) throw new HttpError(429, 'Too many uploads are waiting for their files to be saved. Try again in a moment.', { code: 'too_many_pending' });
      // They're stored all the same: they count toward the organization's total (Admin Console → Storage).
      try { ws.checkPendingQuota(adding - (Number(blob?.size) || 0)); } catch (e) {
        if (e instanceof Reject) throw new HttpError(e.status || 413, e.message, { code: 'quota_exceeded' });
        throw e;
      }
      return 'pending';
    }
    const S = ws.stateFor(userId);
    const a = accessOf(S, it);
    if (!canEdit(a) || it.type !== 'file') throw new HttpError(403, 'You can’t change this file'); // only files have bytes
    if (it.lock && it.lock.by !== userId) throw new HttpError(409, 'Someone else has checked this file out', { code: 'locked' });
    // Nothing is added to a held file that has contents: not bytes (also for a document made in the app, which has
    // none yet: the app would show them instead of its own), not its versions. A new upload into a held folder has
    // none yet, and its bytes may still arrive.
    // Whether it has contents doesn't depend on bytes under its own key alone: once it has had bytes (now kept as a
    // version's) or a later version, it has.
    const made = ['html', 'book', 'deck', 'sheet', 'slides'].some((f) => it[f] != null) || (it.versions || []).length > 0
      || (Number(it.version) || 1) > 1 || db.blobsOfItem(itemId).length > 0;
    if ((blob || made || key !== itemId) && blocksPermanentDelete(S, itemId)) throw new HttpError(403, 'This file is under a legal hold', { code: 'legal_hold' });
    if (key !== itemId) {
      // A version's bytes: a staged upload (@v900000 and up, copied into place once its new version is accepted),
      // the version the file's current bytes are about to become (only those bytes: copied from the file itself,
      // never uploaded, so nobody can put other bytes in the history), or (for whoever manages the file) an earlier
      // version of its history that has none yet. Never a version that doesn't exist.
      const n = Number(key.slice(itemId.length + 2));
      const ok = n >= 900000 || (n === (Number(it.version) || 1) && from === itemId)
        || (n < (Number(it.version) || 1) && canManage(a) && (it.versions || []).some((v) => v.no === n));
      if (!ok) throw new HttpError(409, 'Earlier versions can’t be changed', { code: 'version_exists' });
    }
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
  // dropped connection); POST /api/uploads/:id/finish stores the file. Unfinished uploads expire after a day without
  // a new piece. Pieces go straight to a file on disk (never held in memory). An upload with more pieces still to
  // come is also noted in the database, so it carries on where it was after the server restarts; one that is sent
  // in a single piece (most files) never is: it costs the database nothing (each write there waits for the disk).
  const PART_MAX = 16 * 1024 * 1024;
  const uploads = new Map(); // id -> { key, userId, total, mime, part, busy, at, restoring, hold, saved }
  for (const r of keptUploads) {
    // Kept from before a restart: the part is read back (to go on hashing) when the upload is next used. Its size counts against the storage limit again.
    uploads.set(r.id, { key: r.key, userId: r.user_id, total: r.total, mime: safeMime(r.mime), part: { file: r.file, size: r.size, hash: null }, busy: false, at: r.at, hold: reserve(r.user_id, r.total), saved: true });
  }
  /** Note in the database how far the upload got (saved: it has a row there), so it survives a restart. */
  const saveUpload = (id, u) => {
    if (u.saved) { db.touchUploadSession(id, u.part.size, u.at); return; }
    db.putUploadSession({ id, key: u.key, userId: u.userId, total: u.total, mime: u.mime, file: u.part.file, size: u.part.size, at: u.at });
    u.saved = true;
  };
  const forgetUpload = (id, u) => { if (u.saved) db.deleteUploadSession(id); u.saved = false; };
  /** An upload ends (finished, cancelled, expired): it is forgotten and its reserved storage is given back. */
  const endUpload = (id, u) => { uploads.delete(id); forgetUpload(id, u); release(u.userId, u.hold); };
  /** The upload's part, ready to take more bytes (read back from disk once after a restart). */
  const partOf = async (id, u) => {
    if (u.part.hash) return u.part;
    u.restoring ||= files.restorePart(u.part.file, u.part.size);
    try { u.part = await u.restoring; } catch {
      endUpload(id, u);
      throw new HttpError(404, 'This upload has expired. Start it again.');
    } finally { u.restoring = null; }
    return u.part;
  };
  const uploadOf = (req, id) => {
    const { user } = requireUser(req);
    const u = uploads.get(id);
    if (!u || u.userId !== user.id) throw new HttpError(404, 'This upload has expired. Start it again.');
    u.at = Date.now();
    return { user, u };
  };
  const dropUpload = async (id, u) => { endUpload(id, u); await files.dropPart(u.part); };
  route('POST', '/api/uploads', async (req, res) => {
    const { user } = requireUser(req);
    const body = await readJson(req, 4096);
    const key = String(body.key || '');
    const total = Number(body.size);
    if (!fileKeyOk(key)) throw new HttpError(400, 'Invalid file key');
    if (!Number.isSafeInteger(total) || total < 0) throw new HttpError(400, 'Invalid size');
    if (total > maxUpload) throw new HttpError(413, `Files can be at most ${Math.round(maxUpload / 1048576)} MB`);
    refuseIfDiskFull(total);
    checkWrite(user.id, key, total);
    settledFirst(key);
    checkQuota(user.id, total, null, key);
    quotaFor(key, total);
    if ([...uploads.values()].filter((x) => x.userId === user.id).length >= 50) throw new HttpError(429, 'Too many uploads at once. Wait for some to finish.');
    const id = randomToken(18);
    // Its size counts against the storage limit from now on (given back if it is cancelled or expires).
    const u = { key, userId: user.id, total, mime: safeMime(body.type), part: files.newPart(), busy: false, at: Date.now(), hold: reserve(user.id, total), saved: false };
    uploads.set(id, u);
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
    refuseIfDiskFull(Number(req.headers['content-length'] || 0), req);
    const room = Math.min(PART_MAX, u.total - u.part.size);
    u.busy = true;
    try {
      try { await partOf(p.id, u); } catch (e) { req.resume(); throw e; }
      await files.appendPart(u.part, req, room);
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (e.code === 'TOO_LARGE') throw new HttpError(413, 'This piece is larger than the file', { offset: u.part.size });
      throw new HttpError(400, 'The piece didn’t arrive completely', { offset: u.part.size });
    } finally { u.busy = false; }
    // Worth keeping across a restart once part of it is here and more is to come (or it was noted already).
    if (uploads.get(p.id) === u && (u.saved || u.part.size < u.total)) saveUpload(p.id, u);
    send(res, 200, { offset: u.part.size });
  });
  route('POST', '/api/uploads/:id/finish', async (req, res, p) => {
    const { user, u } = uploadOf(req, p.id);
    if (u.busy) throw new HttpError(409, 'A piece of this upload is still arriving');
    if (u.part.size !== u.total) throw new HttpError(409, 'The upload isn’t complete yet', { offset: u.part.size });
    // Checked again now: access, locks and holds may have changed, and other uploads may have used the space since.
    try {
      checkWrite(user.id, u.key);
      checkQuota(user.id, u.total, u.hold, u.key);
      quotaFor(u.key, u.total);
    } catch (e) { await dropUpload(p.id, u); throw e; }
    settledFirst(u.key); // (busy: the upload stays, to finish again in a moment)
    u.busy = true;
    try { await partOf(p.id, u); } finally { u.busy = false; }
    uploads.delete(p.id);
    forgetUpload(p.id, u);
    let r;
    const kp = keepPrior(u.key);
    try {
      r = await files.finishPart(u.part, u.key, {
        ...kp,
        check: () => { checkWrite(user.id, u.key); settledFirst(u.key); },
        onStored: (x) => { db.tx(() => { kp.recordPrior?.(); db.putBlob({ key: u.key, itemId: itemIdOf(u.key), size: x.size, mime: u.mime, etag: x.etag, uploader: user.id, createdAt: firstSent(u.key) }); }); notePending(user.id, u.key, x.size); },
      });
    } catch (e) { await files.dropPart(u.part); throw e; } finally { release(user.id, u.hold); }
    ws.bytesChanged(itemIdOf(u.key));
    send(res, 200, { ok: true, size: r.size, etag: r.etag });
    broadcast();
  });
  route('DELETE', '/api/uploads/:id', async (req, res, p) => {
    const { u } = uploadOf(req, p.id);
    await dropUpload(p.id, u);
    send(res, 200, { ok: true });
  });
  const uploadSweeper = setInterval(() => {
    for (const [id, u] of uploads) if (!u.busy && Date.now() - u.at > UPLOAD_IDLE_MS) dropUpload(id, u).catch(() => {});
  }, 3600000);
  uploadSweeper.unref?.();

  route('PUT', '/api/files/:key', async (req, res, p) => {
    const { user } = requireUser(req);
    const key = p.key;
    if (!fileKeyOk(key)) { req.resume(); throw new HttpError(400, 'Invalid file key'); }
    const len = declaredLength(req);
    if (len > maxUpload) { req.resume(); throw new HttpError(413, `Files can be at most ${Math.round(maxUpload / 1048576)} MB`); }
    try { refuseIfDiskFull(len); checkWrite(user.id, key, len); settledFirst(key); checkQuota(user.id, len, null, key); quotaFor(key, len); } catch (e) { req.resume(); throw e; }
    const mime = safeMime(req.headers['content-type']);
    // While it streams in, its declared size counts against the storage limit; checked again with the real size.
    const hold = reserve(user.id, len);
    let r;
    const kp = keepPrior(key);
    try {
      r = await files.write(key, req, maxUpload, {
        ...kp,
        check: () => { checkWrite(user.id, key); settledFirst(key); }, // still allowed (and no earlier version's bytes got there meanwhile)
        onStored: (x) => { db.tx(() => { kp.recordPrior?.(); db.putBlob({ key, itemId: itemIdOf(key), size: x.size, mime, etag: x.etag, uploader: user.id, createdAt: firstSent(key) }); }); notePending(user.id, key, x.size); },
      });
    } catch (e) {
      if (e.code === 'TOO_LARGE') throw new HttpError(413, `Files can be at most ${Math.round(maxUpload / 1048576)} MB`);
      throw e;
    } finally { release(user.id, hold); }
    ws.bytesChanged(itemIdOf(key));
    send(res, 200, { ok: true, size: r.size, etag: r.etag });
    broadcast();
  });

  // Copying bytes is reading them: viewers who may not download (org policy) can't copy them either.
  route('POST', '/api/files/:key/copy', async (req, res, p) => {
    const { user } = requireUser(req);
    const body = await readJson(req, 4096);
    const from = String(body.from || '');
    if (!fileKeyOk(p.key) || !fileKeyOk(from)) throw new HttpError(400, 'Invalid file key');
    const srcItem = ws.items[itemIdOf(from)];
    // Bytes still waiting for their item can only go into a file that exists (and counts them), by whoever sent them.
    const ownWaiting = !srcItem && db.blob(from)?.uploader === user.id && !!ws.items[itemIdOf(p.key)];
    if (!(ownWaiting || canReadBytes(user.id, from)) || (srcItem && !canDownload(ws.stateFor(user.id), srcItem))) throw new HttpError(403, 'You can’t copy this file');
    const src = db.blob(from);
    if (!src) throw new HttpError(404, 'No stored contents');
    // Keeping the current bytes as an earlier version that the server already kept (a retry): nothing to do.
    const have = db.blob(p.key);
    if (p.key !== itemIdOf(p.key) && have && have.etag === src.etag && canReadBytes(user.id, p.key)) { send(res, 200, { ok: true }); return; }
    checkWrite(user.id, p.key, src.size, from);
    settledFirst(p.key);
    refuseIfDiskFull(src.size);
    checkQuota(user.id, src.size, null, p.key);
    quotaFor(p.key, src.size);
    const hold = reserve(user.id, src.size);
    const kp = keepPrior(p.key, src.etag);
    try {
      await files.copy(from, p.key, {
        ...kp,
        check: () => { checkWrite(user.id, p.key, 0, from); settledFirst(p.key); },
        onStored: () => { db.tx(() => { kp.recordPrior?.(); db.putBlob({ key: p.key, itemId: itemIdOf(p.key), size: src.size, mime: src.mime, etag: src.etag, uploader: user.id, createdAt: firstSent(p.key) }); }); notePending(user.id, p.key, src.size); },
      });
    } finally { release(user.id, hold); }
    ws.bytesChanged(itemIdOf(p.key));
    send(res, 200, { ok: true });
    broadcast();
  });

  /**
   * Deleting stored bytes destroys the file's contents (or one of its versions) for everyone: only someone who
   * may delete the file for good may do it — its owner or a manager — and never while a legal hold covers it.
   * Bytes whose item never arrived belong to whoever uploaded them.
   */
  route('DELETE', '/api/files/:key', async (req, res, p) => {
    const { user } = requireUser(req);
    if (!fileKeyOk(p.key)) throw new HttpError(400, 'Invalid file key');
    const blob = db.blob(p.key);
    if (!blob) { send(res, 200, { ok: true }); return; }
    const itemId = itemIdOf(p.key);
    const it = ws.items[itemId];
    if (!it) {
      if (blob.uploader !== user.id) throw new HttpError(403, 'You can’t change this file');
    } else {
      const S = ws.stateFor(user.id);
      const a = accessOf(S, it);
      const teamRole = it.space?.startsWith('t') ? teamRoleOf(S, it.space, user.id) : null;
      if (!(canManage(a) || ownsToManage(S, it, user.id) || ['admin', 'organizer'].includes(teamRole))) throw new HttpError(403, 'Only the owner can delete this file’s contents', { code: 'not_owner' });
      if (blocksPermanentDelete(S, itemId)) throw new HttpError(403, 'This file is under a legal hold', { code: 'legal_hold' });
      if (it.lock && it.lock.by !== user.id) throw new HttpError(409, 'Someone else has checked this file out', { code: 'locked' });
    }
    await files.remove(p.key, () => db.deleteBlob(p.key));
    ws.bytesChanged(itemId);
    send(res, 200, { ok: true });
    broadcast();
  });

  /** Stream stored bytes (with ETag revalidation and single byte ranges for audio/video seeking). */
  /** inline: for a preview only (downloads off): never an attachment, never kept in the browser's cache. */
  function streamBlob(req, res, key, { download = false, name = '', inline = false } = {}) {
    const b = db.blob(key);
    if (!b || !files.exists(key)) throw new HttpError(404, 'This file has no stored contents');
    const etag = `"${b.etag}"`;
    const stored = safeMime(b.mime); // also for files stored before types were checked
    const type = RUNNABLE_TYPES.test(stored) ? 'text/plain; charset=utf-8' : stored;
    const headers = {
      'Content-Type': type, ETag: etag, 'Cache-Control': 'private, no-cache', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src data: blob:; media-src blob: data:; style-src 'unsafe-inline'", 'Accept-Ranges': 'bytes',
    };
    if (inline) { headers['Content-Disposition'] = 'inline'; headers['Cache-Control'] = 'no-store'; } else if (download || ACTIVE_TYPES.test(type)) headers['Content-Disposition'] = `attachment${name ? `; filename*=UTF-8''${encodeURIComponent(name)}` : ''}`;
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
    // pipeline: a download cancelled or a video seeking elsewhere (the browser drops the request) closes the file
    // too, instead of leaving it open.
    pipeline(fs.createReadStream(files.pathOf(key), { start, end }), res, () => {});
  }

  // A file's contents, for a file sent without them (large ones, see lazyOf in lib/workspace.js): read when opened.
  route('GET', '/api/items/:id/content', (req, res, p) => {
    const { user } = requireUser(req);
    const it = ws.items[p.id];
    if (!it || accessOf(ws.stateFor(user.id), it) === 'none') throw new HttpError(404, 'Not found');
    const out = { sig: lazyOf(it)?.sig || null };
    for (const f of CONTENT_FIELDS) if (it[f] !== undefined) out[f] = it[f];
    sendJson(res, 200, JSON.stringify(out));
  });

  // A version's contents (document, workbook, deck, text): read when someone previews, compares or restores it.
  route('GET', '/api/items/:id/versions/:vid', (req, res, p) => {
    const { user } = requireUser(req);
    const it = ws.items[p.id];
    if (!it || !canReadBytes(user.id, p.id)) throw new HttpError(404, 'Not found');
    if (!canDownload(ws.stateFor(user.id), it)) throw new HttpError(403, 'You can’t open earlier versions of this file');
    if (!Array.isArray(it.versions) || !it.versions.some((v) => v?.id === p.vid)) throw new HttpError(404, 'No such version');
    sendJson(res, 200, JSON.stringify(ws.versionContent(p.id, p.vid) || {}));
  });

  route('GET', '/api/files/:key', (req, res, p) => {
    const { user } = requireUser(req);
    if (!fileKeyOk(p.key)) throw new HttpError(400, 'Invalid file key');
    if (!canReadBytes(user.id, p.key)) throw new HttpError(404, 'Not found');
    const it = ws.items[itemIdOf(p.key)];
    const dl = new URL(req.url, 'http://x').searchParams.get('download') === '1';
    if (dl && it && !canDownload(ws.stateFor(user.id), it)) throw new HttpError(403, 'Downloads are turned off for viewers', { code: 'download_restricted' });
    // An earlier version's bytes (<id>@vN) follow the versions' own rule (GET /api/items/:id/versions/:vid): a viewer
    // under a download restriction can't open earlier versions, by address or otherwise.
    if (p.key !== itemIdOf(p.key) && it && !canDownload(ws.stateFor(user.id), it)) throw new HttpError(403, 'You can’t open earlier versions of this file', { code: 'download_restricted' });
    streamBlob(req, res, p.key, { download: dl, name: it?.name });
  });

  // ---- presentation media (pictures, video, audio, original .pptx packages) ----
  // Decks keep large media out of their JSON as "wdmedia:<content id>" references; the bytes live here, shared
  // by everyone who can open a deck that uses them. The id is the content's own hash, worked out the way the
  // browser does (src/slides/media.js: the first 16 bytes of its SHA-256 in hex, or an FNV-1a fallback starting
  // with "f" on pages without WebCrypto), and checked here: an upload whose bytes don't match its id is refused,
  // so nobody can store different bytes under someone's id, and uploading bytes again only proves you have them.
  const MEDIA_RE = /^([0-9a-f]{32}|f[0-9a-f]{3,40})$/;
  const mediaKey = (id) => `media_${id}`;
  const recentMedia = new Map(); // id → Set(user id): lets those who uploaded it read it back before their deck is saved
  const proveMedia = (id, userId) => {
    recentMedia.set(id, new Set(recentMedia.get(id)).add(userId));
    if (recentMedia.size > 5000) recentMedia.delete(recentMedia.keys().next().value);
  };
  /** Does one of these items (ids) use media `id`, in its deck or in one of its versions? Answered from mediaIndex. */
  const usesMedia = (ids, id) => {
    const refs = mediaIndex.refsOf(id);
    if (!refs.size) return false;
    for (const x of ids) if (refs.has(x)) return true;
    return false;
  };
  /** May this person see a deck (or deck version) that uses media `id`? Only the few files that use it are checked. */
  const seesMedia = (userId, id) => {
    const refs = mediaIndex.refsOf(id);
    if (!refs.size) return false;
    const S = ws.stateFor(userId);
    for (const x of refs) { const it = ws.items[x]; if (it && accessOf(S, it) !== 'none') return true; }
    return false;
  };
  /**
   * May this person put media `ids` into a file (itemId: the file, null for a new one)? Only media they have: bytes
   * they uploaded (or sent again, which proves they have them), media the file already uses (an earlier version
   * restored) or media in a file they can see (slides copied over). Media not stored yet can't be read by anyone.
   */
  const mediaAllowed = (userId, ids, itemId) => ids.every((m) => {
    if (!MEDIA_RE.test(m)) return true;
    const b = db.blob(mediaKey(m));
    return !b || b.uploader === userId || !!recentMedia.get(m)?.has(userId) || (!!itemId && mediaIndex.refsOf(m).has(itemId)) || seesMedia(userId, m);
  });
  ws.mediaAllowed = mediaAllowed;
  const mediaMatches = (id, r) => (id.startsWith('f') && id.length !== 32 ? r.fnv === id : r.etag === id);

  route('PUT', '/api/media/:id', async (req, res, p) => {
    const { user } = requireUser(req);
    if (!MEDIA_RE.test(p.id)) { req.resume(); throw new HttpError(400, 'Invalid media id'); }
    const key = mediaKey(p.id);
    const len = declaredLength(req);
    if (len > maxUpload) { req.resume(); throw new HttpError(413, `Files can be at most ${Math.round(maxUpload / 1048576)} MB`); }
    const fnv = p.id.startsWith('f') && p.id.length !== 32;
    let r;
    try {
      if (db.blob(key) && files.exists(key)) {
        // Already stored: read the bytes only to check them (then the uploader may read the media back).
        r = await files.digest(req, maxUpload, { fnv });
        if (!mediaMatches(p.id, r)) throw new HttpError(400, 'The media doesn’t match its id', { code: 'media_mismatch' });
        proveMedia(p.id, user.id);
        send(res, 200, { ok: true, existed: true });
        return;
      }
      refuseIfDiskFull(len);
      checkQuota(user.id, len);
      // Admin Console quotas too: media count against the uploader's My Folders (Workspace.refreshMediaUsage).
      try { ws.checkMediaQuota(user.id, len); } catch (e) {
        if (e instanceof Reject) throw new HttpError(e.status || 413, e.message, { code: 'quota_exceeded' });
        throw e;
      }
      r = await files.write(key, req, maxUpload, { fnv, verify: (x) => mediaMatches(p.id, x) });
    } catch (e) {
      if (e.code === 'TOO_LARGE') throw new HttpError(413, `Files can be at most ${Math.round(maxUpload / 1048576)} MB`);
      if (e.code === 'MISMATCH') throw new HttpError(400, 'The media doesn’t match its id', { code: 'media_mismatch' });
      if (!(e instanceof HttpError)) req.resume();
      throw e;
    }
    const mime = safeMime(req.headers['content-type']);
    db.putBlob({ key, itemId: '~media', size: r.size, mime, etag: r.etag, uploader: user.id });
    ws.refreshMediaUsage();
    proveMedia(p.id, user.id);
    send(res, 200, { ok: true, size: r.size });
  });

  route('GET', '/api/media/:id', (req, res, p) => {
    const { user } = requireUser(req);
    if (!MEDIA_RE.test(p.id)) throw new HttpError(404, 'Not found');
    // Their own upload, a picture in a deck they have open live (a co-editor may have just put it in), or one in a
    // file (or a version of it) they can see.
    const ok = !!recentMedia.get(p.id)?.has(user.id) || rooms.usesMedia(user.id, p.id) || seesMedia(user.id, p.id);
    if (!ok) throw new HttpError(404, 'Not found');
    streamBlob(req, res, mediaKey(p.id));
  });

  route('GET', '/api/links/:token/media/:id', (req, res, p) => {
    const la = linkAccess(req, p.token);
    if (!la || !la.allowed || !MEDIA_RE.test(p.id)) throw new HttpError(404, 'Not found');
    if (!usesMedia(linkItems(la.it), p.id)) throw new HttpError(404, 'Not found');
    refuseDlp(la);
    streamBlob(req, res, mediaKey(p.id));
  });

  // ---- share links (work without an account where the link allows it) ----
  // A link that is off, expired or otherwise not working answers 404 { ok: false, reason: 'unavailable' } to anyone
  // who can't open the item anyway: nothing about the file, its owner or the link's settings.
  // A shared folder's files come without their contents (GET /api/links/:token/content/:id loads one when it is
  // opened); a shared file comes with them, unless data protection blocks it (dlpBlocked: the page says why).
  route('GET', '/api/links/:token', (req, res, p) => {
    limitLinkRead(req);
    const la = linkAccess(req, p.token);
    if (!la || (!la.hasAccess && !la.st.ok)) { send(res, 404, { ok: false, reason: 'unavailable', error: 'This link is no longer available' }); return; }
    const { it, allowed, who } = la;
    const dlpBlocked = allowed && linkDlpBlocked(la);
    const ids = allowed ? linkItems(it) : [it.id];
    const light = it.type === 'folder' || dlpBlocked;
    const items = Object.fromEntries(ids.map((id) => [id, allowed ? publicItem(ws.items[id], it, light, !who) : lockedItem(it)]));
    const owner = allowed ? ws.userRows.get(it.ownerId) : null;
    const users = owner ? [{ id: owner.id, name: owner.name, email: who ? owner.email : '', role: owner.role, status: 'active', color: owner.profile?.color }] : [];
    const hasVisitorCookie = /^[A-Za-z0-9_-]{16,40}$/.test(parseCookies(req.headers.cookie)[VISITOR_COOKIE] || '');
    send(res, 200, { ok: true, itemId: it.id, allowed, ...(dlpBlocked ? { dlpBlocked: true } : {}), state: { items, users, org: linkOrg(), teams: [] }, me: who ? meOf(who.user) : null },
      hasVisitorCookie ? {} : { 'Set-Cookie': cookieHeader(VISITOR_COOKIE, randomToken(18), { maxAge: 365 * 86400000, secure: secureCookies(req), path: '/api/' }) });
  });

  // A file's contents through a link (documents, workbooks, decks, text), when the visitor opens it.
  route('GET', '/api/links/:token/content/:id', (req, res, p) => {
    limitLinkRead(req);
    const la = linkAccess(req, p.token);
    const it = ws.items[p.id];
    if (!la || !la.allowed || !it || it.type !== 'file' || !linkItems(la.it).includes(p.id)) throw new HttpError(404, 'Not found');
    refuseDlp(la);
    const out = { sig: linkLazy(it)?.sig || null };
    for (const f of CONTENT_FIELDS) if (it[f] !== undefined) out[f] = it[f];
    sendJson(res, 200, JSON.stringify(out));
  });

  route('POST', '/api/links/:token/unlock', async (req, res, p) => {
    const ip = ipOf(req);
    const wait = linkLimit.check(`l:${p.token}:${ip}`) || linkIpLimit.check(`ip:${ip}`) || linkTokenLimit.check(`t:${p.token}`);
    if (wait) throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.ceil(wait / 60)} minute(s).`);
    const la = linkAccess(req, p.token);
    if (!la || !la.st.ok) throw new HttpError(404, 'This link is no longer available');
    const body = await readJson(req, 4096);
    // Counted before the (slow) check, so many guesses sent at once can't all get past the limit.
    const giveBack = linkLimit.reserve(`l:${p.token}:${ip}`);
    const giveBackIp = linkIpLimit.reserve(`ip:${ip}`);
    const giveBackToken = linkTokenLimit.reserve(`t:${p.token}`);
    const ok = await verifyLinkSecret(body.password, la.it.link.secretHash || la.it.link.secret);
    if (!ok) {
      queueLinkLog(la.it.id, logEntry(req, la, 'password-failed'));
      // The guess that reaches the link's own limit is logged once: the people who manage the link see why
      // visitors can't get in for now.
      if (linkTokenLimit.check(`t:${p.token}`) && firstLog(`plimit|${p.token}`)) queueLinkLog(la.it.id, logEntry(req, la, 'password-limit'));
      throw new HttpError(401, 'That password is not correct.');
    }
    giveBack(); giveBackIp(); giveBackToken();
    send(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(unlockCookieName(p.token), unlockValue(p.token, la.it), { secure: secureCookies(req) }) });
  });

  // ---- file requests (/request/:id): people without an account send files into a folder ----
  // The page learns only what it shows (title, message, who asks, until when). Files land in the folder as the
  // requester's, within the requester's rights and storage, and each address may send only so many in a while.
  const REQ_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
  const REQ_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const reqUploadLimit = createRateLimiter({ max: config.requestUploadMax ?? 60, windowMs: 15 * 60000 });
  const reqReadLimit = createRateLimiter({ max: config.requestReadMax ?? 60, windowMs: 60000 }); // request pages opened, per address
  const requestOf = (id) => (REQ_ID_RE.test(id) ? ws.lists.get('fileRequests')?.map.get(id)?.v || null : null);
  /** 'active', 'expired' or 'closed' (turned off, its folder or requester gone, or file requests off for everyone). */
  /**
   * Where a request's files go: { parentId, space } (parentId null: the top level of the requester's My Folders or of
   * a team folder), or null when that place is gone.
   */
  const requestPlace = (r) => {
    if (r.folderId != null) {
      const folder = ws.items[r.folderId];
      if (!folder || folder.type !== 'folder' || isTrashedDeep(ws.items, folder.id)) return null;
      return { parentId: folder.id, space: folder.space };
    }
    if (r.space === 'my' || (typeof r.space === 'string' && r.space.startsWith('t') && !!ws.lists.get('teams')?.map.get(r.space)?.v)) return { parentId: null, space: r.space };
    return null;
  };
  const requestState = (r) => {
    if (!r || !r.enabled || ws.org?.policies?.fileRequests === false) return 'closed';
    const place = requestPlace(r);
    const by = ws.userRows.get(r.createdBy);
    if (!place || !by || by.status !== 'active') return 'closed';
    if (r.expires && r.expires < Date.now()) return 'expired';
    // The requester must still be able to add files there.
    if (!ws.canWriteTo(ws.stateFor(r.createdBy), place.parentId, place.space, r.createdBy)) return 'closed';
    return 'active';
  };
  /** The name the upload page shows for where files go (a folder's name, a team folder's, or "My Folders"). */
  const requestPlaceName = (r) => {
    const place = requestPlace(r);
    if (!place) return '';
    if (place.parentId) return ws.items[place.parentId]?.name || '';
    return place.space === 'my' ? 'My Folders' : ws.lists.get('teams')?.map.get(place.space)?.v?.name || '';
  };
  const reqCookieName = (id) => `wdq_${crypto.createHash('sha256').update(id).digest('hex').slice(0, 16)}`;
  const reqUnlockValue = (r) => sign(secret, `req|${r.id}|${hashValue(r.secretHash || r.secret || null)}`);
  const reqLocked = (req, r) => !!(r.secretHash || r.secret) && !safeEqual(parseCookies(req.headers.cookie)[reqCookieName(r.id)] || '', reqUnlockValue(r));
  const cleanFileName = (s) => {
    const n = String(s || '').replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, 200); // eslint-disable-line no-control-regex
    return n === '.' || n === '..' ? '' : n;
  };
  /** A name not yet used in the folder (or, parentId null, the top level of `space`: for My Folders, the owner's). */
  const uniqueChildName = (parentId, name, space = null, ownerId = null) => {
    const taken = new Set();
    const here = (it) => (parentId ? it.parentId === parentId : !it.parentId && it.space === space && (space !== 'my' || it.ownerId === ownerId));
    for (const it of Object.values(ws.items)) if (here(it) && !it.trashed) taken.add(String(it.name).toLowerCase());
    if (!taken.has(name.toLowerCase())) return name;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let n = 1;
    while (taken.has(`${base} (${n})${ext}`.toLowerCase())) n++;
    return `${base} (${n})${ext}`;
  };

  route('GET', '/api/requests/:id', (req, res, p) => {
    // The id is the request's only secret: checking ids is limited per address, so nobody can sweep for open ones.
    const ip = ipOf(req);
    const wait = reqReadLimit.check(`rr:${ip}`);
    if (wait) throw new HttpError(429, `Too many requests. Try again in ${wait} second(s).`, { retryAfter: wait });
    reqReadLimit.fail(`rr:${ip}`);
    const r = requestOf(p.id);
    const status = requestState(r);
    // A closed request and one that never existed look the same.
    if (status === 'closed') { send(res, 200, { ok: true, status }); return; }
    const by = ws.userRows.get(r.createdBy);
    const base = { ok: true, status, expires: r.expires || null, requester: { name: by?.name || '' }, org: linkOrg() };
    if (status !== 'active') { send(res, 200, base); return; }
    if (reqLocked(req, r)) { send(res, 200, { ...base, locked: true }); return; }
    send(res, 200, {
      ...base, locked: false, maxFileSize: maxUpload,
      request: { id: r.id, title: String(r.title || ''), message: String(r.message || ''), requireIdentity: !!r.requireIdentity, folderName: requestPlaceName(r) },
    });
  });

  route('POST', '/api/requests/:id/unlock', async (req, res, p) => {
    const ip = ipOf(req);
    const wait = linkLimit.check(`q:${p.id}:${ip}`) || linkIpLimit.check(`ip:${ip}`) || linkTokenLimit.check(`q:${p.id}`);
    if (wait) throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.ceil(wait / 60)} minute(s).`);
    const r = requestOf(p.id);
    if (requestState(r) !== 'active') throw new HttpError(404, 'This request is closed');
    const body = await readJson(req, 4096);
    if (!(r.secretHash || r.secret)) { send(res, 200, { ok: true }); return; }
    const giveBack = linkLimit.reserve(`q:${p.id}:${ip}`);
    const giveBackIp = linkIpLimit.reserve(`ip:${ip}`);
    const giveBackToken = linkTokenLimit.reserve(`q:${p.id}`);
    const ok = await verifyLinkSecret(body.password, r.secretHash || r.secret);
    if (!ok) throw new HttpError(401, 'That password is not correct.');
    giveBack(); giveBackIp(); giveBackToken();
    send(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader(reqCookieName(r.id), reqUnlockValue(r), { secure: secureCookies(req), path: '/api/' }) });
  });

  // POST /api/requests/:id/files?name=&uploader=&email=&batch= with the file's bytes as the body (one file each).
  route('POST', '/api/requests/:id/files', async (req, res, p) => {
    const ip = ipOf(req);
    const refuse = (e) => { req.resume(); throw e; };
    if (reqUploadLimit.check(`ru:${ip}`)) refuse(new HttpError(429, 'Too many uploads from your connection. Try again later.'));
    const r = requestOf(p.id);
    if (requestState(r) !== 'active') refuse(new HttpError(403, 'This request is no longer accepting uploads', { code: 'request_closed' }));
    if (reqLocked(req, r)) refuse(new HttpError(401, 'Enter the password first', { code: 'request_locked' }));
    const q = new URL(req.url, 'http://x').searchParams;
    const name = cleanFileName(q.get('name'));
    const uploader = String(q.get('uploader') || '').trim().slice(0, 120);
    const email = String(q.get('email') || '').trim().slice(0, 200);
    const batch = /^[A-Za-z0-9_-]{8,40}$/.test(q.get('batch') || '') ? q.get('batch') : null;
    if (!name) refuse(new HttpError(400, 'Invalid file name'));
    if (r.requireIdentity && (!uploader || !REQ_EMAIL_RE.test(email))) refuse(new HttpError(400, 'Enter your name and email address'));
    if (email && !REQ_EMAIL_RE.test(email)) refuse(new HttpError(400, 'Enter a valid email address'));
    if (req.headers['content-length'] == null) refuse(new HttpError(411, 'The file’s size is missing'));
    const len = Number(req.headers['content-length']);
    if (!Number.isFinite(len) || len < 0) refuse(new HttpError(400, 'Invalid size'));
    if (len === 0) refuse(new HttpError(400, 'This file is empty', { code: 'empty_file' }));
    if (len > maxUpload) refuse(new HttpError(413, `Files can be at most ${Math.round(maxUpload / 1048576)} MB`));
    const owner = r.createdBy;
    try { refuseIfDiskFull(len); checkQuota(owner, len); } catch (e) { refuse(e); }
    reqUploadLimit.fail(`ru:${ip}`); // every upload counts, sent or not
    const id = `f_${randomToken(12)}`;
    const mime = safeMime(req.headers['content-type']);
    const hold = reserve(owner, len);
    let stored;
    try {
      stored = await files.write(id, req, maxUpload, {
        check: () => { if (requestState(requestOf(p.id)) !== 'active') throw new HttpError(403, 'This request is no longer accepting uploads', { code: 'request_closed' }); },
        onStored: (x) => db.putBlob({ key: id, itemId: id, size: x.size, mime, etag: x.etag, uploader: owner }),
      });
    } catch (e) {
      if (e.code === 'TOO_LARGE') throw new HttpError(413, `Files can be at most ${Math.round(maxUpload / 1048576)} MB`);
      throw e;
    } finally { release(owner, hold); }
    ws.bytesChanged(id);
    // The file is the requester's, added with their rights (the folder, its quota, the organization's rules).
    const place = requestPlace(r); // checked by requestState above
    const now = Date.now();
    const item = {
      id, name: uniqueChildName(place.parentId, name, place.space, owner), type: 'file', ext: (name.match(/\.([A-Za-z0-9]{1,10})$/)?.[1] || '').toLowerCase(), size: stored.size,
      parentId: place.parentId, space: place.space, createdAt: now, modifiedAt: now, modifiedBy: owner, trashed: false,
      sharedWith: [], link: null, mime, description: '', version: 1, versions: [], comments: [], lock: null, labels: [], color: null, meta: null,
      uploadedBy: { name: uploader || 'Anonymous', email, requestId: r.id },
    };
    let out = null;
    try { out = ws.apply(owner, [{ c: 'items', id, op: 'put', v: item }], { ip }); } catch (e) { console.error('A file request upload failed', e); }
    if (!out || out.rejected.length) {
      await dropBlob(id);
      ws.bytesChanged(id);
      throw new HttpError(403, out?.rejected[0]?.reason || 'This file couldn’t be saved', { code: 'request_refused' });
    }
    const who = uploader || email || 'Someone';
    const where = String(place.space || '').startsWith('t') ? `/team-folders/${place.space}${place.parentId ? `/${place.parentId}` : ''}` : `/folders${place.parentId ? `/${place.parentId}` : ''}`;
    try {
      ws.recordRequestUpload(r.id, { batch, name: uploader, email, fileId: id, fileName: item.name },
        { text: `${who} uploaded files to your request "${String(r.title || '').slice(0, 200)}"`, link: `${where}?highlight=${id}` });
      auditRequestUpload(owner, r, item.name, `${who}${email && uploader ? ` <${email}>` : ''}`, ip);
    } catch (e) { console.error('Couldn’t record a file request upload', e); }
    send(res, 200, { ok: true, name: item.name, size: stored.size });
    broadcast();
  });

  /** Refuse a counted download through a link when the link doesn't allow it (now). */
  const checkLinkDownload = (la) => {
    const st = statusOf(ws.items[la.it.id]);
    if (!st.ok || !st.canDownload) {
      throw new HttpError(403, st.limitReached ? 'The download limit for this link has been reached' : 'Downloads are turned off for this link', { limitReached: !!st.limitReached, code: st.limitReached ? 'link_download_limit' : 'link_download_off' });
    }
  };

  route('POST', '/api/links/:token/log', async (req, res, p) => {
    const ip = ipOf(req);
    if (logLimit.check(`log:${ip}`)) throw new HttpError(429, 'Slow down');
    logLimit.fail(`log:${ip}`);
    const la = linkAccess(req, p.token);
    if (!la) throw new HttpError(404, 'This link is no longer available');
    const body = await readJson(req, 16 * 1024);
    const event = String(body.event || '');
    if (!LINK_EVENTS.has(event)) throw new HttpError(400, 'Unknown event');
    // Only a link that works takes entries (an expired one only "blocked-expired"), and a "blocked" event only when
    // the visitor really is blocked that way: someone who once had the address can't fill a turned-off link's
    // activity with made-up entries and push the real ones out.
    if (event === 'blocked-expired' ? la.st.reason !== 'expired' : !la.st.ok) throw new HttpError(404, 'This link is no longer available');
    if (event === 'blocked-limit' && (!la.allowed || !la.st.limitReached)) throw new HttpError(403, 'Not allowed');
    if (event === 'blocked-dlp' && (!la.allowed || !linkDlpBlocked(la))) throw new HttpError(403, 'Not allowed');
    // Each address's "blocked" visits are logged once per event (and per PASS_MS) on each link.
    if (event.startsWith('blocked-') && !firstLog(`${p.token}|${event}|${ipOf(req)}`)) { send(res, 200, { ok: true }); return; }
    const file = body.fileId && ws.items[body.fileId] && linkItems(la.it).includes(body.fileId) ? ws.items[body.fileId] : null;
    if (event === 'downloaded') {
      if (!la.allowed) throw new HttpError(403, 'You can’t download from this link');
      refuseDlp(la);
      // Asked before the app saves a file: refused when the link doesn't allow it (any more), unless this visitor's
      // read of these bytes was already counted. What the browser reports is only logged: the link's download limit
      // is used up by reading the bytes (see the route below), never by this event.
      const st = statusOf(ws.items[la.it.id]);
      const counted = file && st.ok && st.link?.allowDownload !== false && hasPass(passKey(p.token, file.id, req, la));
      if (!la.hasAccess && !counted) checkLinkDownload(la);
      if (!la.hasAccess && file && !firstLog(passKey(p.token, file.id, req, la))) { send(res, 200, { ok: true }); return; }
    }
    if (event === 'viewed' && !la.allowed) throw new HttpError(403, 'Not allowed');
    queueLinkLog(la.it.id, logEntry(req, la, event, { file: file?.name || null, via: body.via === 'qr' ? 'qr' : null }));
    send(res, 200, { ok: true });
  });

  /**
   * Bytes through a link. Whoever has them can keep them, so for a visitor every read of a file counts: the first
   * read of each file by each visitor (see visitorOf) uses up one of the link's downloads, whether the app asked
   * for a download (?download=1) or for a preview; reading it again soon after (preview then save, resuming, a
   * later byte range of a video) doesn't count again, and a byte range without a counted read counts as a read of
   * its own. With downloads off, the bytes are still served for previews (inline, never as an attachment, never
   * kept by the browser's cache), but not to anything that asks to download: ?download=1, or opening the address
   * itself in a tab. Refused reads answer 403 { error, code: 'link_download_off' | 'link_download_limit', limitReached }.
   */
  route('GET', '/api/links/:token/files/:key', (req, res, p) => {
    const la = linkAccess(req, p.token);
    if (!la || !la.allowed || !KEY_RE.test(p.key)) throw new HttpError(404, 'Not found');
    const itemId = itemIdOf(p.key);
    if (p.key !== itemId || !linkItems(la.it).includes(itemId)) throw new HttpError(404, 'Not found');
    const dl = new URL(req.url, 'http://x').searchParams.get('download') === '1';
    const it = ws.items[itemId];
    if (la.hasAccess) {
      if (dl && !canDownload(ws.stateFor(la.who.user.id), it)) throw new HttpError(403, 'Downloads are turned off for viewers', { code: 'download_restricted' });
      streamBlob(req, res, p.key, { name: it?.name, download: dl });
      return;
    }
    refuseDlp(la);
    const st = statusOf(ws.items[la.it.id]);
    const downloadsOff = !st.ok || st.link?.allowDownload === false || (!!ws.org?.policies?.downloadRestriction && st.link?.role === 'viewer');
    if (downloadsOff) {
      if (dl || req.headers['sec-fetch-mode'] === 'navigate') throw new HttpError(403, 'Downloads are turned off for this link', { code: 'link_download_off', limitReached: false });
      streamBlob(req, res, p.key, { name: it?.name, inline: true });
      return;
    }
    const k = passKey(p.token, itemId, req, la);
    if (req.method !== 'HEAD' && !hasPass(k)) {
      checkLinkDownload(la); // the limit may be used up
      queueLinkLog(la.it.id, dl && firstLog(k) ? logEntry(req, la, 'downloaded', { file: it?.name || null }) : null, true);
      givePass(k);
    }
    streamBlob(req, res, p.key, { name: it?.name, download: dl });
  });

  // ---- folder and selection downloads: a .zip streamed by the server (any size) ----
  // 1. POST /api/zips lists the files (ids and their paths in the archive). Files whose bytes are stored here are
  //    read from disk; `need` names the ones the browser must send (documents edited in the app, which are kept as
  //    their editor's data, not as bytes).
  // 2. PUT /api/zips/:id/parts/:n sends each of those, one at a time.
  // 3. GET /api/zips/:id streams the archive as a download (once; then the job and its parts are gone).
  // Through a share link (body.link) the same rules apply as for the link's single-file downloads.
  const zipJobs = new Map();
  const ZIP_MAX_ENTRIES = 50000;
  const ZIP_VISITOR_MAX_ENTRIES = 5000; // a share-link visitor's .zip (who needs no account)
  const ZIP_JOB_TTL = 30 * 60000;
  const zipPartsMax = (link) => (link ? 1024 * MB : 4096 * MB);
  /**
   * Parts waiting on disk for .zip downloads, all jobs together, and those sent by share-link visitors (who need no
   * account): beyond these, new parts are refused, so nobody can fill the server's disk by preparing downloads.
   */
  const zipPartsTotal = (config.zipPartsTotalMb ?? Number(process.env.ZIP_PARTS_TOTAL_MB || 8192)) * MB;
  const zipLinkPartsTotal = (config.zipLinkPartsTotalMb ?? Number(process.env.ZIP_LINK_PARTS_TOTAL_MB || 1024)) * MB;
  let zipPartBytes = 0; let zipLinkPartBytes = 0; // stored and arriving
  /**
   * The most a document edited in the app can take as a file (a .docx, .xlsx or .pptx the browser makes from it):
   * a link visitor sends only those (stored files are read here), and never more than this for each.
   */
  const madeMaxCache = new WeakMap(); // stored item -> its madeFileMax (a changed item is a new object)
  const madeFileMax = (it) => {
    if (madeMaxCache.has(it)) return madeMaxCache.get(it);
    let n = lazyOf(it)?.size || 0;
    if (!n) for (const f of CONTENT_FIELDS) if (it[f] != null) n += typeof it[f] === 'string' ? it[f].length : JSON.stringify(it[f]).length;
    let max = 0;
    if (n) {
      const media = new Set();
      for (const f of ['deck', 'slides']) if (it[f] != null) for (const m of JSON.stringify(it[f]).matchAll(/wdmedia:([\w-]+)/g)) media.add(m[1]);
      for (const m of media) n += db.blob(`media_${m}`)?.size || 0;
      max = 2 * n + MB;
    }
    madeMaxCache.set(it, max);
    return max;
  };
  /** Who is asking, and which items they may put in a .zip. */
  function zipViewer(req, link) {
    if (link) {
      const la = linkAccess(req, String(link));
      if (!la || !la.allowed) throw new HttpError(404, 'This link is no longer available');
      refuseDlp(la);
      const inLink = new Set(linkItems(la.it));
      const S = la.hasAccess ? ws.stateFor(la.who.user.id) : null;
      return { la, owner: `link:${link}|${la.who?.user.id || ipOf(req)}`, may: (it) => inLink.has(it.id) && (!S || canDownload(S, it)) };
    }
    const { user } = requireUser(req);
    const S = ws.stateFor(user.id);
    return { la: null, owner: `user:${user.id}`, may: (it) => accessOf(S, it) !== 'none' && canDownload(S, it) };
  }
  const dropZipJob = (id) => {
    const job = zipJobs.get(id);
    if (!job) return;
    zipJobs.delete(id);
    for (const part of job.parts.values()) { zipPartBytes -= part.size; if (job.visitor) zipLinkPartBytes -= part.size; files.dropPart(part).catch(() => {}); }
  };
  const zipSweeper = setInterval(() => { for (const [id, j] of zipJobs) if (!j.streaming && Date.now() - j.at > ZIP_JOB_TTL) dropZipJob(id); }, 5 * 60000);
  zipSweeper.unref?.();
  /** The files of a job as the viewer may still have them (sharing can change between steps). */
  function zipFilesOf(job, v) {
    for (const e of job.entries) {
      const it = ws.items[e.id];
      if (!it || it.type !== 'file' || !v.may(it)) throw new HttpError(404, 'A file in this download is no longer available to you', { code: 'zip_gone' });
    }
  }
  const zipJobOf = (req, id) => {
    const job = zipJobs.get(id);
    if (!job) throw new HttpError(404, 'This download has expired. Start it again.');
    const v = zipViewer(req, job.link);
    if (v.owner !== job.owner) throw new HttpError(404, 'This download has expired. Start it again.');
    return { job, v };
  };

  route('POST', '/api/zips', async (req, res) => {
    // Someone not signed in can only be a share-link visitor: their requests count with the link's other reads,
    // and their list is read with a much smaller limit.
    try { limitLinkRead(req); } catch (e) { req.resume(); throw e; }
    const body = await readJson(req, sessionOf(req) ? 16 * MB : ZIP_LIST_ANON_LIMIT);
    const v = zipViewer(req, body.link || null);
    if ([...zipJobs.values()].filter((j) => j.owner === v.owner).length >= (v.la ? 5 : 20)) throw new HttpError(429, 'Too many downloads are being prepared. Wait for some to finish.');
    const list = Array.isArray(body.entries) ? body.entries : [];
    const empty = Array.isArray(body.empty) ? body.empty : [];
    // A share-link visitor's .zip holds what the server has: stored files are read here (whatever the browser says),
    // and only documents edited in the app (no stored bytes) are sent, each no larger than such a file can be.
    const visitor = !!v.la && !v.la.hasAccess;
    if (list.length + empty.length > (visitor ? ZIP_VISITOR_MAX_ENTRIES : ZIP_MAX_ENTRIES)) throw new HttpError(413, 'This download has too many files. Download fewer files at once.');
    if (!list.length && !empty.length) throw new HttpError(400, 'Nothing to download');
    if (visitor) {
      // Checked before any work: the link must allow these downloads now, and a visitor lists each file once
      // (the link page asks for one folder, where every file appears once).
      checkLinkDownload(v.la);
      const st = statusOf(ws.items[v.la.it.id]);
      if (st.remaining != null && st.remaining < list.length) throw new HttpError(403, 'This link doesn’t allow that many more downloads', { code: 'link_download_limit' });
      if (new Set(list.map((e) => e?.id)).size !== list.length) throw new HttpError(400, 'A file is listed more than once');
    }
    const entries = []; const need = [];
    const limits = new Map(); // entry index -> most bytes its part may have
    const seen = new Map(); // item id -> { has, max }: each file is looked at once, however often it's listed
    for (const e of list) {
      const p = safeZipPath(e?.path);
      const it = typeof e?.id === 'string' ? ws.items[e.id] : null;
      if (!p || !it || it.type !== 'file' || !v.may(it)) throw new HttpError(404, 'A file in this download is no longer available to you', { code: 'zip_gone' });
      let info = seen.get(it.id);
      if (!info) { info = { has: !!(db.blob(it.id) && files.exists(it.id)), max: null }; seen.set(it.id, info); }
      const stored = visitor ? info.has : !e.local && info.has;
      if (!stored) {
        if (visitor) {
          if (info.max == null) info.max = madeFileMax(it);
          if (!info.max) throw new HttpError(404, 'A file in this download is no longer available to you', { code: 'zip_gone' });
          limits.set(entries.length, info.max);
        }
        need.push(entries.length);
      }
      entries.push({ path: p, id: it.id, stored: !!stored });
    }
    const id = randomToken(18);
    const name = String(body.name || 'WorkDrive.zip').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200); // eslint-disable-line no-control-regex
    zipJobs.set(id, {
      owner: v.owner, link: body.link || null, name: /\.zip$/i.test(name) ? name : `${name}.zip`, entries, need: new Set(need), visitor, limits,
      empty: empty.map((x) => safeZipPath(x, true)).filter(Boolean), parts: new Map(), partBytes: 0, at: Date.now(), streaming: false,
    });
    send(res, 200, { id, need });
  });

  route('PUT', '/api/zips/:id/parts/:n', async (req, res, p) => {
    let job;
    try { ({ job } = zipJobOf(req, p.id)); } catch (e) { req.resume(); throw e; }
    const n = Number(p.n);
    if (!job.need.has(n) || job.parts.has(n) || job.streaming) { req.resume(); throw new HttpError(409, 'This part isn’t expected'); }
    const len = Number(req.headers['content-length'] || 0);
    // What this part may take: the job's own room, the made file's size for a link visitor, and what's left of the
    // space all prepared downloads may use (counted from now, while it arrives).
    const room = Math.min(maxUpload, zipPartsMax(job.link) - job.partBytes, job.limits?.get(n) ?? Infinity,
      zipPartsTotal - zipPartBytes, job.visitor ? zipLinkPartsTotal - zipLinkPartBytes : Infinity);
    const tooBig = () => new HttpError(413, 'This download is too large to prepare. Download fewer files at once.');
    if (len > room || room <= 0) { req.resume(); throw tooBig(); }
    refuseIfDiskFull(len, req);
    const want = len > 0 ? len : room; // held for it while it arrives
    zipPartBytes += want; if (job.visitor) zipLinkPartBytes += want;
    const part = files.newPart();
    let ok = false;
    try {
      await files.appendPart(part, req, len > 0 ? Math.min(len, room) : room);
      ok = true;
    } catch (e) {
      await files.dropPart(part);
      if (e.code === 'TOO_LARGE') throw tooBig();
      throw new HttpError(400, 'The file didn’t arrive completely');
    } finally {
      zipPartBytes -= want; if (job.visitor) zipLinkPartBytes -= want;
      if (ok) { zipPartBytes += part.size; if (job.visitor) zipLinkPartBytes += part.size; }
    }
    if (!zipJobs.has(p.id) || job.parts.has(n)) {
      zipPartBytes -= part.size; if (job.visitor) zipLinkPartBytes -= part.size;
      await files.dropPart(part); throw new HttpError(409, 'This part isn’t expected');
    }
    job.parts.set(n, part);
    job.partBytes += part.size;
    job.at = Date.now();
    send(res, 200, { ok: true });
  });

  route('GET', '/api/zips/:id', (req, res, p) => {
    const { job, v } = zipJobOf(req, p.id);
    if (job.streaming) throw new HttpError(409, 'This download has already started');
    if ([...job.need].some((n) => !job.parts.has(n))) throw new HttpError(409, 'This download isn’t ready yet');
    zipFilesOf(job, v);
    for (const e of job.entries) if (e.stored && !files.exists(e.id)) throw new HttpError(404, 'A file in this download is no longer available to you', { code: 'zip_gone' });
    if (v.la && !v.la.hasAccess) {
      checkLinkDownload(v.la);
      // Checked again now (not just when the job was prepared): other downloads may have used the link's allowance
      // since. The check and the count happen together (no await in between), so two archives can't both slip in.
      const st = statusOf(ws.items[v.la.it.id]);
      if (st.remaining != null && st.remaining < job.entries.length) throw new HttpError(403, 'This link doesn’t allow that many more downloads', { code: 'link_download_limit', limitReached: st.remaining <= 0 });
      queueLinkLog(v.la.it.id, logEntry(req, v.la, 'downloaded', { file: `${job.name} (${job.entries.length} files)` }), job.entries.length);
    }
    job.streaming = true;
    const list = [
      ...job.entries.map((e, i) => ({ path: e.path, file: job.parts.has(i) ? job.parts.get(i).file : files.pathOf(e.id), mtime: ws.items[e.id]?.modifiedAt })),
      ...job.empty.map((path) => ({ path, dir: true })),
    ];
    res.writeHead(200, {
      'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(job.name)}`,
    });
    if (req.method === 'HEAD') { res.end(); dropZipJob(p.id); return; }
    writeZip(res, list)
      .then(() => res.end())
      .catch((e) => { console.error(`A .zip download stopped: ${e?.message || e}`); res.destroy(); })
      .finally(() => dropZipJob(p.id));
  });

  /** Why the server can't work properly right now (null when fine): the database or the disk. */
  const minFreeBytes = (config.minFreeMb ?? Number(process.env.MIN_FREE_MB || 500)) * MB;
  /** Free bytes in the data folder (Infinity when the system can't say). */
  function freeBytes() {
    try { const st = fs.statfsSync(dataDir); return st.bavail * st.bsize; } catch { return Infinity; }
  }
  function healthProblem() {
    try { db.metaGet('cookie_secret'); } catch (e) { return `database: ${e.message}`; }
    const free = freeBytes();
    if (free < minFreeBytes) return `disk almost full: ${Math.round(free / MB)} MB free in the data folder`;
    return null;
  }

  // ---- static app ----
  function serveStatic(req, res, pathname) {
    // Security headers on every page and file of the app (HSTS only when served over HTTPS).
    const sec = { ...(pathname.startsWith('/embed/') ? EMBED_HEADERS : PAGE_HEADERS), ...(secureCookies(req) ? HSTS : {}) };
    // Health check for the hosting platform (Coolify, Docker): the database answers and the disk isn't full.
    // Anything else answers 503, so the platform shows the app as unhealthy instead of "running".
    if (pathname === '/healthz') {
      const problem = healthProblem();
      res.writeHead(problem ? 503 : 200, { ...sec, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(problem || 'ok');
      return;
    }
    // Prometheus-style metrics, only with METRICS_TOKEN set (lib/opsRoutes.js).
    if (pathname === '/metrics' && ops.serveMetrics(req, res, new URL(req.url, 'http://localhost'))) return;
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
    pipeline(fs.createReadStream(target), res, () => {});
  }

  // One line per API request (method, path, status, time, user), for investigating problems: LOG_REQUESTS=0 turns
  // it off. Live-update streams and presence pings are left out (they'd drown everything else).
  const logRequests = config.logRequests ?? process.env.LOG_REQUESTS !== '0';
  const QUIET = /^\/api\/(events|rooms\/[^/]+\/presence)$/;
  // Share-link tokens and the ids of file requests, uploads and .zip downloads work like passwords: never logged.
  const logPath = (p) => p.replace(/^(\/api\/(?:links|requests|zips|uploads)\/)[^/]+/, '$1***');
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    if (logRequests && pathname.startsWith('/api/') && !QUIET.test(pathname)) {
      const t0 = Date.now();
      res.on('finish', () => console.log(`${new Date().toISOString()} ${req.method} ${logPath(pathname)} ${res.statusCode} ${Date.now() - t0}ms ${ipOf(req)}`));
    }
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
          let params;
          try { params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])); } catch { throw new HttpError(400, 'Invalid address'); }
          await r.handler(req, res, params);
          return;
        }
        throw new HttpError(404, 'Not found');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      serveStatic(req, res, pathname);
    } catch (e) {
      if (res.headersSent) { res.destroy(); return; }
      if (e instanceof HttpError || e instanceof InputError || e instanceof BusyError) { send(res, e.status, { error: e.message, ...(e.extra || {}) }); return; }
      console.error(e);
      send(res, 500, { error: 'Something went wrong on the server' });
    }
  });
  // How long one request may take to arrive in full. Node's default (5 minutes) cuts off uploads sent in one request
  // (a slide video of up to MAX_UPLOAD_MB, a part of a .zip download) on slower connections: by default, enough for
  // the largest upload at 128 KB/s, at least an hour (REQUEST_TIMEOUT_S, 0 = no limit). Headers must still arrive
  // within a minute (headersTimeout), so idle connections that send nothing are closed as before.
  const requestTimeoutS = Number(config.requestTimeoutS ?? process.env.REQUEST_TIMEOUT_S ?? Math.max(3600, Math.ceil(maxUpload / (128 * 1024))));
  server.requestTimeout = Number.isFinite(requestTimeoutS) && requestTimeoutS >= 0 ? requestTimeoutS * 1000 : 3600000;

  return {
    server, db, ws, sessions, rooms, backups, mail,
    get ops() { return ops; },
    /** The one-time first-run setup token (null once an account exists, or when not required): printed at start. */
    get setupToken() { return db.userCount() === 0 ? setupToken : null; },
    /** Write waiting share-link visits now (tests; shutdown). */
    flushLinkLog,
    cleanOrphanBlobs,
    cleanPriors,
    trimPriorsToQuotas,
    purgeTrash,
    revalidateStreams,
    close() {
      rooms.flushAll();
      clearTimeout(linkLogTimer); flushLinkLog(true);
      const backupDone = Promise.all([backups.stop(), mail.stop()]); // a backup or email still running finishes before the database closes
      ops.stop();
      clearInterval(heartbeat); clearInterval(sweeper); clearTimeout(firstSweep); clearInterval(sessionTicker); clearInterval(uploadSweeper); clearInterval(zipSweeper); clearInterval(settleRetry);
      for (const c of conns) { try { c.res.end(); } catch { /* closed */ } }
      conns.clear();
      return new Promise((resolve) => { server.close(() => { backupDone.finally(() => { db.close(); resolve(); }); }); server.closeAllConnections?.(); });
    },
  };
}
