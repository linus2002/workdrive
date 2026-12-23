import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { USERS, TEAMS, PRIORITY_TEAMS, ITEMS, NOTIFICATIONS, AUDIT, ORG, ME, FILE_REQUESTS, normalizeLink, TASKS, APPROVALS, PRODUCTIVITY_NOTIFICATIONS, LEGAL_HOLDS, SESSIONS, SIGN_REQUESTS, SIGN_ITEM_NAMES, SIGN_NOTIFICATIONS, GUEST_USERS, GUEST_SHARES, GUEST_MEMBERS, guestShareEntry, guestMemberEntry, BRANDING, SAMPLE_LINK_SECRET_HASH } from '../data/mockData';
import { computeStatus, SIGNER_COLORS } from '../signatures/status';
import { uid } from '../utils/format';
import { simulateEvent, wantsNotification } from '../notifications/simulate';
import { clearThumbs } from '../data/storage/thumbStore';
import { clearIndex } from '../search/searchIndex';
import { clearEditorData } from '../editor/userData';
import { nextBatch, exitBodies, MAX_BATCH_OPS } from './opBatches';
import { withAudit, withNotification, withJournal } from './listLimits';
import { descendantIds, childIds, lockedInside, isTrashedDeep, uniqueName, ancestors, lockedByOther, canForceUnlock, canManage, holdOn, blocksPermanentDelete, accessOf, canEdit, teamRoleOf, quotaError, activeHolds, canDownload, ownsToManage, requestTarget, teamDeleteBlock, isGuestMe, inMyOwnFolders } from './selectors';
import { deviceLabel, browserVisitorId, newLinkToken } from '../utils/sharing';
import { DEFAULT_OFFBOARD } from '../offboard/offboard';
import { SERVER_AUDIT_ACTIONS } from '../data/serverAudit';
import { canShareItem, canUnshareItem, onlyRemovesShares } from '../sharing/canShare';
import { markUserSignOut, clearUserSignOut } from '../utils/safeNext';

// ---- This browser's sign-in session id (localStorage when "keep me signed in", else this tab session) ----
const SID_KEY = 'workvault-drive:sid';
export const SIGNOUT_REASON_KEY = 'workvault-drive:signout-reason';
export function currentSessionId() {
  try { return sessionStorage.getItem(SID_KEY) || localStorage.getItem(SID_KEY); } catch { return null; }
}
function rememberSessionId(id, remember) {
  try {
    sessionStorage.removeItem(SID_KEY); localStorage.removeItem(SID_KEY);
    if (id) (remember ? localStorage : sessionStorage).setItem(SID_KEY, id);
  } catch { /* storage unavailable */ }
}
let pendingSid = null;
/** Why the server ended this browser's session (its 401 answer or signout event): 'idle' or 'revoked'. */
const endedWhy = (data) => (data?.reason === 'idle' ? 'idle' : 'revoked');
const parseJson = (text) => { try { return JSON.parse(text); } catch { return null; } };
export { newLinkToken }; // lives in utils/sharing (the Share dialog makes one before the link exists)
const newSession = (userId) => ({ id: uid('ss'), userId, device: deviceLabel(), location: 'This browser', ip: '', startedAt: Date.now(), lastActive: Date.now(), endedAt: null, endedBy: null });
/**
 * This browser's network address as the server recorded it for its sign-in session (none in the browser-only app,
 * which can't know it). Shown in a signature's record until the server stamps the address it sees.
 */
export const sessionAddress = (s) => (s?.sessions || []).find((x) => x.id === currentSessionId())?.ip || '';
// All saved data (workspace state + file bytes) is read and written through the data access layer.
// It is browser-only today; a server-backed stateStore/fileStore can replace it without touching screens.
import { stateStore, fileStore, requestPersistence, hashSecret, isServerMode, bootInfo, serverApi, fileUrl } from '../data/storage';
import { clearBootState } from '../data/storage/mode';
import { roomBus, authStep } from '../data/sync/room';
import { t as tr } from '../i18n/core.js';
import { diffState, diffFields, applyChanges, applyFields, fieldClashes, getEntity, mergeEntity, rebase, isEcho, STORED_FORM_FIELDS } from '../data/sync/core';
import { savePending, claimPending, keepPendingForLater, TOUCH_MS as PENDING_TOUCH_MS } from '../data/storage/pendingStore';
import { trimVersions } from '../data/versionTrim.js';

const SESSION_KEY = 'workvault-drive:session';

export const DEFAULT_SETTINGS = {
  theme: 'default', // default (navy sidebar) | light (light sidebar) | dark | system (default or dark, following the device)
  density: 'comfortable', // comfortable | compact
  language: '', // empty = follow the browser's language when it's supported (see src/i18n)
  dateFormat: 'relative',
  defaultView: 'list',
  sidebarCollapsed: false,
  showDetailsPanel: false,
  confirmDelete: true,
  // live: simulated teammate activity (browser-only demo). Off unless turned on in Settings; never in server mode.
  notifications: { email: true, desktop: false, shares: true, comments: true, uploads: true, teamChanges: true, weeklyDigest: false, live: false, popups: true },
  security: { twoFactor: true, loginAlerts: true },
  pinned: [], // item ids pinned to the sidebar
  activitySeenAt: 0, // last time the Activity page was opened ("new since your last visit")
};

/** Sample pins for a fresh workspace (by name, since sample ids are generated). */
const seedPins = () => ['Projects', 'Reports'].map((n) => ITEMS.find((i) => i.name === n && !i.parentId)?.id).filter(Boolean);

function seedState() {
  const items = {};
  for (const it of ITEMS) items[it.id] = { ...it };
  return {
    version: 1,
    seedVersion: SEED_VERSION,
    signRequests: JSON.parse(JSON.stringify(SIGN_REQUESTS)),
    sessions: JSON.parse(JSON.stringify(SESSIONS)),
    fileRequests: JSON.parse(JSON.stringify(FILE_REQUESTS)),
    tasks: JSON.parse(JSON.stringify(TASKS)),
    approvals: JSON.parse(JSON.stringify(APPROVALS)),
    meId: ME,
    users: USERS.map((u) => ({ ...u })),
    teams: TEAMS.map((t) => ({ ...t, members: t.members.map((m) => ({ ...m })) })),
    items,
    notifications: NOTIFICATIONS.map((n) => ({ ...n })),
    audit: AUDIT.map((a) => ({ ...a })),
    org: JSON.parse(JSON.stringify({ ...ORG, legalHolds: LEGAL_HOLDS })),
    settings: { ...JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), pinned: seedPins(), activitySeenAt: Date.now() - 2 * 86400000 },
    recentSearches: ['budget', 'invoice', 'brand'],
    signedOut: true,
    remember: true,
  };
}

// ---- Server mode (see src/data/storage/mode.js): no sample data; the server holds the workspace ----

/** Settings as the app expects them: saved values over the defaults. Simulated teammates never run here. */
const serverSettings = (saved) => ({
  ...DEFAULT_SETTINGS, ...(saved || {}),
  notifications: { ...DEFAULT_SETTINGS.notifications, ...(saved?.notifications || {}), live: false },
});

/** An empty, signed-out workspace (server mode before signing in). */
export function blankState() {
  return {
    version: 1, seedVersion: SEED_VERSION, signRequests: [], sessions: [], fileRequests: [], tasks: [], approvals: [],
    meId: null, users: [], teams: [], items: {}, notifications: [], audit: [], journal: [],
    org: JSON.parse(JSON.stringify({ ...ORG, legalHolds: [] })), settings: serverSettings({}), recentSearches: [],
    signedOut: true, remember: true,
  };
}

/** The app state for a workspace snapshot from the server. */
function fromServer(snap, me) {
  return { ...blankState(), ...snap, settings: serverSettings(snap.settings), recentSearches: snap.recentSearches || [], meId: me.id, signedOut: false, remember: true };
}

/** Server changes in the app's shape (the server sends saved settings without the defaults). */
const normalizeChanges = (changes) => (changes || []).map((ch) => (ch.c === 'prefs' && ch.v ? { ...ch, v: { ...ch.v, settings: serverSettings(ch.v.settings) } } : ch));

/** The newest state format this build understands (seedVersion after all migrations). */
export const SEED_VERSION = 15;

const THUMB_FIELDS = ['pdfThumb', 'pdfThumbOf', 'videoThumb', 'videoThumbOf', 'videoThumbV', 'videoDuration'];
function dropSavedThumbs(items) {
  let out = items;
  for (const [id, it] of Object.entries(items || {})) {
    if (!THUMB_FIELDS.some((f) => f in it)) continue;
    if (out === items) out = { ...items };
    const copy = { ...it };
    THUMB_FIELDS.forEach((f) => delete copy[f]);
    out[id] = copy;
  }
  return out;
}

/**
 * Uploads saved by older builds also kept their bytes inline (data: URLs, large text). Once the bytes are in
 * the file store those copies only use up localStorage: drop them. Edited text has no stored bytes, so it stays.
 */
export const INLINE_TEXT_MAX = 64 * 1024;
function dropEmbeddedCopies(s) {
  let items = null;
  for (const [id, it] of Object.entries(s.items)) {
    if (!it.mime) continue; // sample files: their inline data is the only copy
    const own = blobRegistry.has(id);
    const dropData = own && it.dataUrl;
    const dropText = own && typeof it.content === 'string' && it.content.length > INLINE_TEXT_MAX;
    const versions = (it.versions || []).map((v) => (blobRegistry.has(versionKey(id, v.no)) && (v.dataUrl || v.content != null) ? { ...v, dataUrl: null, content: null } : v));
    const versionsChanged = versions.some((v, i) => v !== it.versions[i]);
    if (!dropData && !dropText && !versionsChanged) continue;
    items ||= { ...s.items };
    items[id] = { ...it, ...(dropData ? { dataUrl: null } : {}), ...(dropText ? { content: null } : {}), ...(versionsChanged ? { versions } : {}) };
  }
  return items ? { ...s, items } : s;
}

/** Turn a saved state object (any seedVersion 1..15) into current state; seed data when missing or unusable. */
function hydrate(parsed) {
  try {
    if (parsed) {
      if (parsed?.version === 1 && parsed.items) {
        const merged = { ...seedState(), ...parsed, settings: { ...DEFAULT_SETTINGS, ...parsed.settings } };
        // One-time migration: add the priority team folders to data saved before they existed.
        if ((parsed.seedVersion || 1) < 2) {
          const have = new Set(merged.teams.map((t) => t.id));
          const fresh = PRIORITY_TEAMS.filter((t) => !have.has(t.id)).map((t) => ({ ...t, members: t.members.map((m) => ({ ...m })) }));
          merged.teams = [...fresh, ...merged.teams];
          merged.seedVersion = 2;
        }
        // One-time migration: seeded notifications now link straight to the file, not just its folder.
        if (merged.seedVersion < 3) {
          const seedLinks = Object.fromEntries(NOTIFICATIONS.map((n) => [n.id, n.link]));
          merged.notifications = merged.notifications.map((n) => (seedLinks[n.id] ? { ...n, link: seedLinks[n.id] } : n));
          merged.seedVersion = 3;
        }
        // One-time migration: rebrand to Getmeds, set the main admin, drop pricing plans.
        if (merged.seedVersion < 4) {
          const seedUser = Object.fromEntries(USERS.map((u) => [u.id, u]));
          merged.users = merged.users.map((u) => {
            if (u.id === ME) return { ...u, name: seedUser[ME].name, email: seedUser[ME].email, title: seedUser[ME].title, dept: seedUser[ME].dept, role: 'Admin' };
            return u.email?.endsWith('@northwind.example') ? { ...u, email: u.email.replace('@northwind.example', '@getmeds.ph') } : u;
          });
          const { plan, ...org } = merged.org; // eslint-disable-line no-unused-vars
          merged.org = {
            ...org,
            name: org.name === 'Northwind Labs' ? ORG.name : org.name,
            domain: org.domain === 'northwind.example' ? ORG.domain : org.domain,
            policies: { ...org.policies, allowedDomains: /northwind\.example/.test(org.policies?.allowedDomains || '') ? ORG.policies.allowedDomains : org.policies?.allowedDomains },
          };
          merged.seedVersion = 4;
        }
        // One-time migration: collaboration fields (versions, comments, locks) + their sample data.
        if (merged.seedVersion < 5) {
          const seedById = Object.fromEntries(ITEMS.map((it) => [it.id, it]));
          merged.items = Object.fromEntries(Object.entries(merged.items).map(([id, it]) => {
            const seed = seedById[id];
            const fresh = seed && seed.name === it.name; // only enrich sample files the user hasn't replaced
            return [id, {
              ...it,
              version: it.version || (fresh ? seed.version : 1),
              versions: it.versions || (fresh ? seed.versions : []),
              comments: it.comments || (fresh ? seed.comments : []),
              lock: it.lock !== undefined ? it.lock : (fresh ? seed.lock : null),
            }];
          }));
          merged.seedVersion = 5;
        }
        // One-time migration: organization (labels, folder colours, custom fields, pins) + sample data.
        if (merged.seedVersion < 6) {
          const seedById = Object.fromEntries(ITEMS.map((it) => [it.id, it]));
          merged.items = Object.fromEntries(Object.entries(merged.items).map(([id, it]) => {
            const seed = seedById[id];
            const fresh = seed && seed.name === it.name;
            return [id, {
              ...it,
              labels: it.labels || (fresh ? seed.labels : []),
              color: it.color !== undefined ? it.color : (fresh ? seed.color : null),
              meta: it.meta !== undefined ? it.meta : (fresh ? seed.meta : null),
            }];
          }));
          merged.org = { ...merged.org, labels: merged.org.labels || ORG.labels, dataTemplates: merged.org.dataTemplates || ORG.dataTemplates };
          if (!parsed.settings?.pinned) merged.settings = { ...merged.settings, pinned: seedPins().filter((id) => merged.items[id]) };
          merged.seedVersion = 6;
        }
        // One-time migration: sharing (link options, access logs, file requests) + sample data.
        if (merged.seedVersion < 7) {
          const seedById = Object.fromEntries(ITEMS.map((it) => [it.id, it]));
          merged.items = Object.fromEntries(Object.entries(merged.items).map(([id, it]) => {
            const seed = seedById[id];
            const fresh = seed && seed.name === it.name;
            // Keep the user's own link settings; only add the new options (and the sample password where the sample link already had one).
            const link = it.link ? normalizeLink({ ...(fresh ? { secretHash: seed.link?.secretHash, maxDownloads: seed.link?.maxDownloads, downloads: seed.link?.downloads, watermark: seed.link?.watermark } : {}), ...it.link }) : null;
            if (link && link.password && !link.secret && !link.secretHash) link.secretHash = SAMPLE_LINK_SECRET_HASH;
            return [id, { ...it, link, linkLog: it.linkLog || (fresh ? seed.linkLog : []), uploadedBy: it.uploadedBy !== undefined ? it.uploadedBy : (fresh ? seed.uploadedBy : null) }];
          }));
          merged.fileRequests = parsed.fileRequests || FILE_REQUESTS.filter((r) => merged.items[r.folderId]).map((r) => JSON.parse(JSON.stringify(r)));
          merged.org = { ...merged.org, policies: { watermarkPublicLinks: false, fileRequests: true, ...merged.org.policies } };
          merged.seedVersion = 7;
        }
        // One-time migration: tasks and approvals (+ their sample notifications).
        if (merged.seedVersion < 8) {
          // Only attach samples to sample files that still exist under their original name.
          const fresh = (itemId) => { const seed = ITEMS.find((i) => i.id === itemId); return seed && merged.items[itemId]?.name === seed.name; };
          merged.tasks = parsed.tasks || TASKS.filter((t) => fresh(t.itemId)).map((t) => ({ ...t }));
          merged.approvals = parsed.approvals || APPROVALS.filter((a) => fresh(a.itemId)).map((a) => JSON.parse(JSON.stringify(a)));
          const have = new Set(merged.notifications.map((n) => n.id));
          merged.notifications = [...PRODUCTIVITY_NOTIFICATIONS.filter((n) => !have.has(n.id)), ...merged.notifications].sort((a, b) => b.at - a.at);
          if (!parsed.settings?.activitySeenAt) merged.settings = { ...merged.settings, activitySeenAt: Date.now() - 2 * 86400000 };
          merged.seedVersion = 8;
        }
        // One-time migration: retention policy fields, legal holds, real sign-in sessions.
        if (merged.seedVersion < 9) {
          const fresh = (itemId) => { const seed = ITEMS.find((i) => i.id === itemId); return seed && merged.items[itemId]?.name === seed.name; };
          merged.org = {
            ...merged.org,
            policies: { maxVersions: 25, ...merged.org.policies },
            legalHolds: parsed.org?.legalHolds || LEGAL_HOLDS.map((h) => ({ ...h, itemIds: h.itemIds.filter(fresh) })).filter((h) => h.itemIds.length),
          };
          merged.sessions = parsed.sessions || JSON.parse(JSON.stringify(SESSIONS));
          merged.seedVersion = 9;
        }
        // One-time migration: search & OCR settings + the sample receipt photo.
        if (merged.seedVersion < 10) {
          merged.org = { ...merged.org, policies: { ocr: true, smartLabels: 'suggest', ...merged.org.policies } };
          const receipt = ITEMS.find((i) => i.name === 'Receipt - Harbor Cafe.png');
          const personal = receipt && merged.items[receipt.parentId];
          if (receipt && !merged.items[receipt.id] && personal && personal.name === 'Personal') merged.items = { ...merged.items, [receipt.id]: { ...receipt } };
          merged.seedVersion = 10;
        }
        // One-time migration: data loss prevention policy + two sample files containing sensitive data.
        if (merged.seedVersion < 11) {
          merged.org = { ...merged.org, policies: { dlp: JSON.parse(JSON.stringify(ORG.policies.dlp)), ...merged.org.policies } };
          for (const name of ['Vendor payment details.txt', 'Payroll export - November.txt']) {
            const seed = ITEMS.find((i) => i.name === name);
            const home = seed && (seed.space === 'my' || merged.teams.some((t) => t.id === seed.space));
            if (home && !merged.items[seed.id]) merged.items = { ...merged.items, [seed.id]: JSON.parse(JSON.stringify(seed)) };
          }
          merged.seedVersion = 11;
        }
        // One-time migration: e-signature requests and the sample agreements they use.
        if (merged.seedVersion < 12) {
          for (const name of SIGN_ITEM_NAMES) {
            const seed = ITEMS.find((i) => i.name === name);
            const home = seed && (seed.space === 'my' || merged.teams.some((t) => t.id === seed.space));
            if (home && !merged.items[seed.id]) merged.items = { ...merged.items, [seed.id]: JSON.parse(JSON.stringify(seed)) };
          }
          merged.signRequests = parsed.signRequests || SIGN_REQUESTS.filter((r) => merged.items[r.itemId]).map((r) => JSON.parse(JSON.stringify(r)));
          const haveN = new Set(merged.notifications.map((n) => n.id));
          merged.notifications = [...SIGN_NOTIFICATIONS.filter((n) => !haveN.has(n.id)), ...merged.notifications];
          merged.seedVersion = 12;
        }
        // One-time migration: public-page branding, guest access policy, and sample external collaborators.
        if (merged.seedVersion < 13) {
          merged.org = { ...merged.org, branding: merged.org.branding || JSON.parse(JSON.stringify(BRANDING)), policies: { guestAccessDays: 30, ...merged.org.policies } };
          const emails = new Set(merged.users.map((u) => u.email.toLowerCase()));
          const added = GUEST_USERS.filter((g) => !emails.has(g.email.toLowerCase()) && !merged.users.some((u) => u.id === g.id));
          merged.users = [...merged.users, ...added.map((g) => ({ ...g }))];
          const ok = new Set(added.map((g) => g.id));
          let items = merged.items;
          for (const g of GUEST_SHARES) {
            if (!ok.has(g[1])) continue;
            const it = Object.values(items).find((i) => i.name === g[0] && i.space === 'my' && !i.trashed);
            if (it && !(it.sharedWith || []).some((x) => x.userId === g[1])) items = { ...items, [it.id]: { ...it, sharedWith: [...(it.sharedWith || []), guestShareEntry(g)] } };
          }
          merged.items = items;
          merged.teams = merged.teams.map((t) => {
            const extra = GUEST_MEMBERS.filter((g) => g[0] === t.id && ok.has(g[1]) && !t.members.some((m) => m.userId === g[1]));
            return extra.length ? { ...t, members: [...t.members, ...extra.map(guestMemberEntry)] } : t;
          });
          merged.seedVersion = 13;
        }
        // One-time migration: "Enforce two-factor authentication" had no effect before, and the sample data had it on.
        // Now that it's enforced, start with it off rather than lock everyone out at their next sign-in.
        if ((merged.seedVersion || 1) < 14) {
          merged.org = { ...merged.org, policies: { ...merged.org.policies, twoFactor: false } };
          merged.seedVersion = 14;
        }
        // One-time migration: the old "light" theme (navy sidebar) is now called "default"; "light" means a light sidebar.
        if ((merged.seedVersion || 1) < 15) {
          if (merged.settings.theme === 'light') merged.settings = { ...merged.settings, theme: 'default' };
          merged.seedVersion = 15;
        }
        // "Keep me signed in" off: the sign-in lasts only for this browser session.
        // Thumbnails used to be saved on items; they now live in their own cache (thumbStore), not in localStorage.
        merged.items = dropSavedThumbs(merged.items);
        // Only this tab is signed out (a new tab or window): marked so it isn't saved and doesn't sign out the others.
        if (merged.remember === false && !merged.signedOut && !sessionStorage.getItem(SESSION_KEY)) { merged.signedOut = true; merged.tabSignedOut = true; }
        return merged;
      }
    }
  } catch { /* ignore corrupted storage */ }
  return seedState();
}

const loadState = () => hydrate(stateStore.load());

// ---- Passwords are stored hashed (see src/data/storage/secrets.js). Old saves may hold plain `secret`s. ----
const plainSecrets = (s) => {
  const items = Object.values(s.items || {}).filter((it) => it.link?.secret).map((it) => [it.id, it.link.secret]);
  const reqs = (s.fileRequests || []).filter((r) => r.secret).map((r) => [r.id, r.secret]);
  return items.length || reqs.length ? { items, reqs } : null;
};
/** Swap plain secrets for their digests (only where the plain value is still the one that was hashed). */
function applySecretHashes(s, itemHashes, reqHashes) {
  let items = s.items;
  let changed = false;
  for (const [id, plain, secretHash] of itemHashes) {
    const it = items[id];
    if (it?.link?.secret !== plain) continue;
    const { secret, ...link } = it.link; // eslint-disable-line no-unused-vars
    items = { ...items, [id]: { ...it, link: { ...link, secretHash } } };
    changed = true;
  }
  const fileRequests = (s.fileRequests || []).map((r) => {
    const h = reqHashes.find(([id, plain]) => id === r.id && r.secret === plain);
    if (!h) return r;
    changed = true;
    const { secret, ...rest } = r; // eslint-disable-line no-unused-vars
    return { ...rest, secretHash: h[2] };
  });
  return changed ? { ...s, items, fileRequests } : s;
}

/** Saved state minus things that only describe this browser tab (used for backups). */
export function portableState(s) {
  const { signedOut, remember, ...rest } = s; // eslint-disable-line no-unused-vars
  return rest;
}

/**
 * Files up to this size are fetched from the server as soon as something shows them (grid cards, thumbnails);
 * larger ones stream from their URL, or are downloaded when a viewer asks for their bytes (load / loadBlob).
 */
const AUTO_FETCH_MAX = 2 * 1024 * 1024;
/** A download the server refused (404, 403, ...) isn't tried again for this long (unless the file changes). */
const FAILED_RETRY_MS = 60 * 1000;
const itemIdOf = (key) => String(key).split('@')[0];

/**
 * Uploaded file bytes, keyed by blob key: { blob, url }.
 * Browser mode: a plain Map, filled from IndexedDB at start-up.
 * Server mode (`remote` set by the store): bytes stay on the server until needed. get() returns the entry when
 * the bytes are here; otherwise, if the server stores bytes for the key, a stand-in { blob: null, url } whose url
 * is the server address (so images, video and PDFs show straight away) and, for small files, starts
 * downloading them (screens re-render when they arrive, see blobsVersion). has() only counts bytes that are here.
 */
class BlobRegistry extends Map {
  remote = null; // { stored(key) -> etag|null, sizeOf(key), urlFor(key), onLoaded() }
  loading = new Map();
  stubs = new Map();
  /** key -> { etag, until }: downloads that failed recently (not retried on every render). */
  failed = new Map();
  /** Keys whose server bytes are about to be deleted (a saved edit replaced them): treated as gone. */
  hidden = new Set();
  /** The entry if the bytes are in this browser (never fetches). */
  peek(key) { return super.get(key); }
  /** The etag of the bytes the server stores for this key, or null. */
  storedEtag(key) { return this.remote && !this.hidden.has(key) ? this.remote.stored(key) || null : null; }
  /** A download of this version of the bytes failed a moment ago. */
  failedRecently(key, etag) {
    const f = this.failed.get(key);
    if (!f) return false;
    if (f.etag === etag && f.until > Date.now()) return true;
    this.failed.delete(key);
    return false;
  }
  get(key) {
    const e = super.get(key);
    if (e || !this.remote) return e;
    const etag = this.storedEtag(key);
    if (!etag) return undefined;
    if ((this.remote.sizeOf(key) || 0) <= AUTO_FETCH_MAX && !this.failedRecently(key, etag)) this.load(key).catch(() => {});
    let stub = this.stubs.get(key);
    if (!stub || stub.etag !== etag) { stub = { blob: null, url: this.remote.urlFor(key), remote: true, etag }; this.stubs.set(key, stub); }
    return stub;
  }
  /** Bytes exist for this key, here or on the server. */
  known(key) { return super.has(key) || !!this.storedEtag(key); }
  /** Fetch the bytes from the server (once at a time per key). Resolves to the entry, or undefined. */
  load(key) {
    const have = super.get(key);
    const etag = this.storedEtag(key);
    if (have || !etag || this.failedRecently(key, etag)) return Promise.resolve(have);
    if (!this.loading.has(key)) {
      const p = this.download(key, etag)
        .then((blob) => {
          if (!blob || this.storedEtag(key) !== etag) return super.get(key);
          if (!super.has(key)) { super.set(key, { blob, url: URL.createObjectURL(blob), etag }); this.remote?.onLoaded(); }
          return super.get(key);
        })
        .finally(() => this.loading.delete(key));
      this.loading.set(key, p);
    }
    return this.loading.get(key);
  }
  /** The bytes as a Blob, or undefined (a refusal is remembered for a minute, see failedRecently). */
  download(key, etag) {
    return fetch(this.remote.urlFor(key), { credentials: 'same-origin' })
      .then((r) => {
        if (r.ok) return r.blob();
        this.failed.set(key, { etag, until: Date.now() + FAILED_RETRY_MS });
        return undefined;
      }, () => { this.failed.set(key, { etag, until: Date.now() + FAILED_RETRY_MS / 4 }); return undefined; });
  }
  /**
   * The bytes of a key for one-off use (e.g. reading text out of it for search), without keeping them here or
   * re-rendering the app. Resolves undefined when there are none, they're bigger than maxBytes, or the download fails.
   */
  async fetchOnce(key, maxBytes = Infinity) {
    const have = super.get(key);
    if (have?.blob) return have.blob;
    const etag = this.storedEtag(key);
    if (!etag || this.failedRecently(key, etag)) return undefined;
    if ((this.remote.sizeOf(key) || 0) > maxBytes) return undefined;
    if (this.loading.has(key)) return (await this.loading.get(key))?.blob;
    return this.download(key, etag);
  }
  /** Forget loaded bytes whose server copy changed (someone uploaded a new version). Returns how many. */
  dropStale() {
    if (!this.remote) return 0;
    let n = 0;
    for (const [key, e] of [...super.entries()]) {
      if (!e.etag || this.storedEtag(key) === e.etag) continue; // no etag: uploaded from this browser
      super.delete(key);
      if (![...super.values()].includes(e)) URL.revokeObjectURL(e.url);
      n++;
    }
    return n;
  }
}
export const blobRegistry = new BlobRegistry();

/** The bytes of a blob key, downloading them from the server if needed (undefined when there are none). */
export async function loadBlob(key) {
  const e = blobRegistry.peek(key);
  if (e) return e;
  return blobRegistry.load(key);
}

/**
 * Server mode: an address that downloads the stored bytes of a key as a file (the browser streams it to disk,
 * nothing is held in memory). null when the bytes aren't (only) on the server, or the item came from a share link.
 */
export function downloadUrl(key) {
  if (!isServerMode() || !blobRegistry.remote || !blobRegistry.storedEtag(key)) return null;
  const url = blobRegistry.remote.urlFor(key);
  if (!url.startsWith('/api/files/')) return null; // through a share link: downloads are counted by the caller
  return `${url}?download=1`;
}

/**
 * Writing file bytes to IndexedDB failed (quota, private mode, blocked storage). The store shows a warning,
 * because those files only live in memory and are gone after a reload.
 */
const blobErrorListeners = new Set();
function reportBlobWriteError(err) { blobErrorListeners.forEach((fn) => fn(err)); }
function storeBlob(id, blob) { return fileStore.put(id, blob).catch((e) => reportBlobWriteError(e)); }

/** Copy the bytes of one blob key to another (here and in the file store; on the server without re-uploading). */
function copyBlob(from, to) {
  const e = blobRegistry.peek(from);
  if (e) blobRegistry.set(to, e);
  if (isServerMode()) return fileStore.copy(from, to).catch((err) => reportBlobWriteError(err));
  return e ? storeBlob(to, e.blob) : Promise.resolve();
}

/** Register an uploaded file's bytes (in memory + IndexedDB). */
export function registerBlob(id, blob) {
  const prev = blobRegistry.peek(id);
  blobRegistry.set(id, { blob, url: URL.createObjectURL(blob) });
  // Copies share a registry entry; only revoke the old URL when nothing else still points at it.
  if (prev?.url && ![...blobRegistry.values()].includes(prev)) URL.revokeObjectURL(prev.url);
  storeBlob(id, blob);
}

/** Bytes already stored on the server (uploaded before the file was created): keep them here without sending them again. */
export function registerUploadedBlob(id, blob) {
  blobRegistry.set(id, { blob, url: URL.createObjectURL(blob) });
}

/**
 * Bytes uploaded for a file the server then refused to add (no space, the folder went to Trash, access removed):
 * forgotten here and deleted on the server (the uploader may delete bytes no item has), so they don't wait there
 * as an orphan, counting against the uploader, until the server's cleanup.
 */
export function discardUploadedBlob(id) {
  forgetBlob(id);
  if (isServerMode()) return fileStore.delete(id).catch(() => {});
  return Promise.resolve();
}

/** Resolves once file bytes saved in IndexedDB have been loaded after startup (see fileBlob). */
let markBlobsReady;
export const blobsReady = new Promise((resolve) => { markBlobsReady = resolve; });
let blobsLoaded = false;
blobsReady.then(() => { blobsLoaded = true; });

/** A data: URL as a Blob (to move embedded file data into the file store). */
function dataUrlToBlob(url) {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(url || '');
  if (!m) return null;
  try {
    if (!m[2]) return new Blob([decodeURIComponent(m[3])], { type: m[1] || 'application/octet-stream' });
    const bin = atob(m[3]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: m[1] || 'application/octet-stream' });
  } catch { return null; }
}

/**
 * Three-way merge for a save from another tab that arrives while this tab has unsaved changes.
 * base: what both tabs last agreed on; ours: this tab now; theirs: what the other tab saved.
 * Whatever this tab changed since base wins; everything else comes from theirs. Maps (items, ...) merge
 * per key; id-keyed lists (audit, journal, notifications, ...) merge per entry.
 */
const isPlainObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
function mergeMap(base = {}, ours = {}, theirs = {}) {
  const out = { ...theirs };
  for (const k of new Set([...Object.keys(ours), ...Object.keys(base)])) {
    if (ours[k] === base[k]) continue;
    if (!(k in ours)) delete out[k];
    else out[k] = ours[k];
  }
  return out;
}
function mergeList(base = [], ours = [], theirs = []) {
  if (![...ours, ...theirs].every((e) => e && typeof e === 'object' && 'id' in e)) return ours;
  const baseById = new Map(base.map((e) => [e.id, e]));
  const oursById = new Map(ours.map((e) => [e.id, e]));
  const removed = new Set(base.filter((e) => !oursById.has(e.id)).map((e) => e.id));
  const changed = new Map(ours.filter((e) => baseById.has(e.id) && baseById.get(e.id) !== e).map((e) => [e.id, e]));
  const theirIds = new Set(theirs.map((e) => e.id));
  const added = ours.filter((e) => !baseById.has(e.id) && !theirIds.has(e.id));
  const kept = theirs.filter((e) => !removed.has(e.id)).map((e) => changed.get(e.id) || e);
  // New entries go where this tab put them: lists kept newest-first get them at the front.
  const front = added.length && ours.indexOf(added[0]) === 0;
  return front ? [...added, ...kept] : [...kept, ...added];
}
function mergeStates(base, ours, theirs) {
  const out = { ...theirs };
  for (const k of Object.keys(ours)) {
    if (ours[k] === base?.[k]) continue;
    const b = base?.[k]; const t = theirs[k];
    if (isPlainObject(ours[k]) && isPlainObject(t) && isPlainObject(b)) out[k] = mergeMap(b, ours[k], t);
    else if (Array.isArray(ours[k]) && Array.isArray(t) && Array.isArray(b)) out[k] = mergeList(b, ours[k], t);
    else out[k] = ours[k];
  }
  return out;
}
export const __test = { mergeStates, findClashes, adoptEchoes };

// ---- Change journal: what each item looked like before every change (powers "restore a folder to a date") ----
const JOURNAL_FIELDS = ['name', 'parentId', 'space', 'trashed', 'version'];
const journalSnapshot = (it) => ({ name: it.name, parentId: it.parentId, space: it.space, trashed: !!it.trashed, version: it.version || 1, type: it.type, ext: it.ext, size: it.size });

/**
 * Compare items before/after a state change and append journal entries:
 *   create: { before: null }   change: { before: snapshot }   delete: { before: snapshot }  (deleted = permanently)
 * A change can supply its own entries (e.g. the recovery drill, attributed to another user) via ns.__journal.
 */
function journalChanges(s, ns) {
  if (ns === s) return s;
  // On a server the journal is written by the server itself (from what it really changed): nothing to add here.
  if (isServerMode()) { if (!ns.__journal) return ns; const o = { ...ns }; delete o.__journal; return o; }
  let entries = ns.__journal || null;
  if (entries) { ns = { ...ns }; delete ns.__journal; } // eslint-disable-line no-param-reassign
  else if (ns.items !== s.items && s.items && ns.items) {
    entries = journalEntries(s, ns);
  }
  if (!entries?.length) return ns;
  return { ...ns, journal: withJournal(ns.journal, entries, isServerMode()) };
}

/**
 * Journal entries for the item changes from s to ns. Items that only went along with a folder (their space
 * changed because a folder above them moved; deleted together with a deleted folder) get no entry of their
 * own: the folder's entry covers them, and moving a big folder doesn't add thousands of entries.
 */
export function journalEntries(s, ns, at = Date.now()) {
  const entries = [];
  const deletedNow = (id) => !!id && !!s.items[id] && !ns.items[id];
  for (const id of new Set([...Object.keys(s.items), ...Object.keys(ns.items)])) {
    const a = s.items[id]; const b = ns.items[id];
    if (a === b) continue;
    if (!a) entries.push({ id: uid('j'), at, itemId: id, kind: 'create', actorId: ns.meId, before: null });
    else if (!b) {
      if (deletedNow(a.parentId)) continue; // went with its folder
      entries.push({ id: uid('j'), at, itemId: id, kind: 'delete', actorId: ns.meId, before: journalSnapshot(a) });
    } else {
      const changed = JOURNAL_FIELDS.filter((f) => (a[f] ?? null) !== (b[f] ?? null) && !(f === 'version' && (a.version || 1) === (b.version || 1)) && !(f === 'trashed' && !!a.trashed === !!b.trashed));
      if (!changed.length) continue;
      if (changed.length === 1 && changed[0] === 'space' && b.parentId) continue; // carried along by a moved folder
      entries.push({ id: uid('j'), at, itemId: id, kind: 'change', actorId: ns.meId, before: journalSnapshot(a) });
    }
  }
  return entries;
}

/** Blob key for an older version of a file. */
export const versionKey = (id, no) => `${id}@v${no}`;
const MAX_VERSIONS = 25;

/** Let go of the copy of a key's bytes held in this browser (the stored bytes are not touched). */
function forgetBlob(id) {
  const prev = blobRegistry.peek(id);
  if (!prev) return;
  // Copies share the same entry; only revoke when no other id still uses it.
  blobRegistry.delete(id);
  if (![...blobRegistry.values()].includes(prev)) URL.revokeObjectURL(prev.url);
}

/**
 * Browser mode: delete a key's bytes (here and in IndexedDB).
 * Server mode: only the copy here. Bytes on the server are never deleted ahead of the change that makes them
 * unneeded: when an item is deleted the server removes its bytes itself, and bytes a saved edit replaced are
 * deleted once the server accepted that edit (see dropServerBytes).
 */
function unregisterBlob(id) {
  forgetBlob(id);
  if (!isServerMode()) fileStore.delete(id).catch(() => {});
}

/**
 * What to say while changes wait to be sent again after a request failed. Only a request that never got an answer
 * means the server can't be reached; an answer with an error (500, 503, a timeout) means it is there but failed.
 */
export function syncRetryMessage(e) {
  if (e?.status === 507) return tr('The server is out of storage space, so changes can’t be saved right now. Your admin needs to free up space on the server. Your work is kept in this browser until then.');
  if (e?.status === 429) return tr('The server is busy. Your changes will be saved in a moment.');
  if (!e?.status) return tr('Can’t reach the WorkDrive server. Your changes will be saved when the connection is back.');
  return tr('The server had a problem saving your changes. Saving again shortly; your work is kept in this browser.');
}

/**
 * Server mode: callbacks waiting for an item change to be accepted. itemId -> [{ ready(sentItem), ok, fail }].
 * After each request, entries whose change (ready() true for the state the request was made from) was
 * accepted run ok(); refused ones run fail().
 */
const afterSave = new Map();
function whenSaved(itemId, ready, ok, fail = () => {}) {
  if (!isServerMode()) { ok(); return; }
  afterSave.set(itemId, [...(afterSave.get(itemId) || []), { ready, ok, fail }]);
}
/**
 * Resolves once the server has the item. Straight away when it already does (it is in `base`, the state the server
 * last confirmed), or when this browser isn't creating it (not in `cur` either). For an item made here and not sent
 * or confirmed yet: once the server accepts it (true) or refuses it (false), or after maxMs at most (false).
 * The live room of a file lets nobody in before the server has the file ("You don't have access to this file"), so
 * "Create & open" joins it only after this.
 */
export function whenOnServer(id, base, cur, { maxMs = 20000, watch = (i, ok, fail) => whenSaved(i, (sentItem) => !!sentItem, ok, fail) } = {}) {
  if (!isServerMode() || !base || base.items?.[id] || !cur?.items?.[id]) return Promise.resolve(true);
  return new Promise((resolve) => {
    let done = false;
    let timer = 0;
    const end = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
    timer = setTimeout(() => end(false), maxMs);
    watch(id, () => end(true), () => end(false));
  });
}
/**
 * Run the callbacks for the items in a request that was just answered. A refused change's fail() gets the server's
 * reason (its own words: translate with tr()).
 */
export function settleSaved(ops, rejected, sent) {
  const refused = new Map((rejected || []).filter((r) => r.c === 'items').map((r) => [String(r.id), r.reason ? String(r.reason) : '']));
  for (const op of ops) {
    if (op.c !== 'items' || !afterSave.has(op.id)) continue;
    const list = afterSave.get(op.id);
    const it = sent.items[op.id];
    const due = list.filter((x) => it && x.ready(it));
    if (!due.length) continue;
    const rest = list.filter((x) => !due.includes(x));
    if (rest.length) afterSave.set(op.id, rest); else afterSave.delete(op.id);
    for (const x of due) { try { if (refused.has(String(op.id))) x.fail(refused.get(String(op.id))); else x.ok(); } catch { /* a callback's problem */ } }
  }
}

/**
 * Server mode: delete bytes on the server once the change that replaced them is accepted. They count as gone
 * here straight away (so screens show the edited contents, not the old bytes); if the change is refused they
 * count again. readyFn: see whenSaved.
 */
function dropServerBytes(itemId, keys, readyFn) {
  if (!keys.length) return;
  keys.forEach((k) => { forgetBlob(k); blobRegistry.hidden.add(k); });
  whenSaved(itemId, readyFn,
    // The key stays hidden until the server's list of the item's bytes no longer has it (pruneHidden). Also when
    // the server refuses the delete (it only lets owners and managers delete bytes): the accepted change made
    // those bytes outdated either way.
    () => keys.forEach((k) => fileStore.delete(k).catch(() => {})),
    () => keys.forEach((k) => blobRegistry.hidden.delete(k)));
}
/** Forget hidden keys the server no longer lists. */
function pruneHidden() {
  for (const k of [...blobRegistry.hidden]) if (!blobRegistry.remote?.stored(k)) blobRegistry.hidden.delete(k);
}

/** Replace a registry entry with bytes read back from IndexedDB (revoking the old URL if nothing shares it). */
function replaceRegistered(id, blob) {
  const prev = blobRegistry.peek(id);
  blobRegistry.set(id, { blob, url: URL.createObjectURL(blob) });
  if (prev?.url && ![...blobRegistry.values()].includes(prev)) URL.revokeObjectURL(prev.url);
}

const ORPHAN_GRACE_MS = 15000;
/** Fields of a refused edit not worth asking about (bookkeeping, and values derived from another field). */
const CONFLICT_QUIET = new Set(['modifiedAt', 'modifiedBy', 'ext']);
/**
 * Items where this tab's unsent edit and someone else's change (base -> theirs) touch the same field: [{ id, fields,
 * mine }]. Merging would quietly keep this tab's value and then overwrite theirs; instead theirs is shown and the
 * person is asked (ConflictCards).
 */
function findClashes(base, ours, theirs, ids, inFlight = null) {
  const out = [];
  for (const id of ids) {
    const b = base?.items?.[id]; const o = ours?.items?.[id]; const t = theirs?.items?.[id];
    // A value this tab has just sent coming back (our own change, echoed) is no clash: also when the server keeps it
    // in another form (a restored or new version's contents move out of the version list: see asStored).
    const mineSent = inFlight?.items?.[id];
    const fields = fieldClashes(b, o, t, CONFLICT_QUIET).filter((f) => !mineSent || !isEcho(f, mineSent[f], t?.[f]));
    if (!fields.length) continue;
    const set = {}; const unset = [];
    for (const f of fields) { if (o[f] === undefined) unset.push(f); else set[f] = o[f]; }
    out.push({ id, fields, mine: { set, unset }, at: Date.now() });
  }
  return out;
}
/**
 * The item with the clashing fields put back to the other person's values, and their "modified by" (this tab's edit
 * isn't in it any more: it waits in the conflict card).
 */
function takeTheirs(item, theirs, fields) {
  if (!item || !theirs) return item;
  const next = { ...item };
  for (const f of [...fields, 'modifiedAt', 'modifiedBy']) { if (theirs[f] === undefined) delete next[f]; else next[f] = theirs[f]; }
  return next;
}
/**
 * The item with fields that still hold what this tab sent (sentItem) and came back in the server's stored form
 * (theirs) set to the stored form: nothing is left to send for them (see asStored).
 */
function adoptEchoes(item, sentItem, theirs) {
  if (!item || !sentItem || !theirs || item === theirs) return item;
  let next = item;
  for (const f of STORED_FORM_FIELDS) {
    if (item[f] === sentItem[f] && item[f] !== theirs[f] && isEcho(f, item[f], theirs[f])) next = { ...next, [f]: theirs[f] };
  }
  return next;
}

// ---- Who may do what (the same rules the server applies, server/lib/workspace.js) ----

/** May the signed-in person permanently delete this item? Owners and managers (owner, team admin/organizer). */
export function canDeleteForever(s, it) {
  return !!it && (canManage(accessOf(s, it)) || ownsToManage(s, it));
}
/** canDeleteForever for an item and everything inside it (each is deleted, and checked, on its own). */
export function canDeleteTree(s, id) {
  return [id, ...descendantIds(s.items, id)].every((d) => canDeleteForever(s, s.items[d]));
}
/** May the signed-in person change sharing (people, links) of this item? Owners and managers (src/sharing/canShare.js). */
export { canShareItem };
/** Items in Trash that "Empty Trash" permanently deletes for the signed-in person (not held, not locked, theirs to delete). */
export function trashDeletable(s) {
  return Object.values(s.items).filter((i) => i.trashed && (i.ownerId === s.meId || i.trashedBy === s.meId) && canDeleteTree(s, i.id)
    && !blocksPermanentDelete(s, i.id) && !lockedInside(s, i.id));
}
/**
 * An audit entry's target for several items: "Report.pdf", or "Report.pdf and 2 more" (shown translated, see
 * auditText in utils/productivity.js).
 */
export const itemsTarget = (names) => (names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0] || '');

/** Did the signed-in person remove this item from their Shared with Me (api.hideShared)? */
export const isHiddenShared = (s, id) => (s.settings?.hiddenShared || []).includes(id);
/** Waits before trying to open a share link again after a network error. */
const LINK_RETRIES = [500, 1500, 4000, 8000];
const isOrgAdmin = (s) => s.users.find((u) => u.id === s.meId)?.role === 'Admin';

const StoreCtx = createContext(null);

/** Server mode: the workspace the server sent at start-up (src/main.jsx), or a signed-out blank one. */
function serverInitialState() {
  const b = bootInfo();
  if (!b.state || !b.me) return blankState();
  rememberSessionId(b.sessionId, true);
  // The boot copy is dropped after the first commit (see DriveStoreProvider), not here: React may build this
  // twice before mounting (StrictMode in development), and the second build must not find it gone.
  return fromServer(b.state, b.me);
}

/**
 * Folder uploads: the workspace's folders by place and exact name (`p:<parentId>|name`, `s:<space>|name` at the top
 * of a space), worked out once per workspace state (items object) and shared by every call until the next state.
 * Folders planned meanwhile (not in the state yet) are added to it, so the next call finds them.
 */
const folderIndex = new WeakMap(); // items -> Map(key -> folder id)
const folderKey = (pid, space, name) => `${pid ? `p:${pid}` : `s:${space}`}|${name}`;
function foldersOf(items) {
  let m = folderIndex.get(items);
  if (!m) {
    m = new Map();
    for (const i of Object.values(items)) {
      if (i.type !== 'folder' || i.trashed) continue;
      const k = folderKey(i.parentId || null, i.space, i.name);
      if (!m.has(k) && !isTrashedDeep(items, i.id)) m.set(k, i.id);
    }
    folderIndex.set(items, m);
  }
  return m;
}

/**
 * The folders that paths (arrays of folder names under parentId in space) need: { leaves: [leaf folder id per path],
 * add: [{ id, name, parentId }] the missing ones, outermost first }. Existing folders are found through the index (no
 * scan of the workspace per folder); a new folder's name is made unique in its place (beside files of that name and
 * among the other new folders).
 */
export function planFolderPaths(s0, paths, parentId, space) {
  const index = foldersOf(s0.items);
  const add = [];
  const given = new Map(); // place -> lower-case names of the folders planned here
  const leaves = paths.map((segments) => {
    let pid = parentId || null;
    for (const seg of segments) {
      const k = folderKey(pid, space, seg);
      let id = index.get(k);
      if (!id) {
        const place = pid ? `p:${pid}` : `s:${space}`;
        if (!given.has(place)) given.set(place, new Set());
        const used = given.get(place);
        const free = (n) => !used.has(n.toLowerCase()) && uniqueName(s0, n, pid, space) === n;
        let name = seg;
        for (let n = 1; !free(name); n++) name = `${seg} (${n})`;
        used.add(name.toLowerCase());
        id = uid('d');
        add.push({ id, name, parentId: pid });
        index.set(k, id);
      }
      pid = id;
    }
    return pid;
  });
  return { leaves, add };
}

export function DriveStoreProvider({ children }) {
  const server = isServerMode();
  const initial = useRef(null);
  if (!initial.current) initial.current = server ? serverInitialState() : loadState();
  const [state, setState] = useState(initial.current);
  useEffect(() => { if (server) clearBootState(); }, [server]);
  const stateRef = useRef(state);
  stateRef.current = state;
  // Server mode: the state as the server last confirmed it. Local changes are what differs from it (diffState).
  const baseRef = useRef(server && !initial.current.signedOut ? initial.current : null);
  // Items opened through a share link that aren't otherwise visible: itemId -> link token (for their bytes).
  const linkTokens = useRef(new Map());
  const lastLink = useRef(null);
  const [persistError, setPersistError] = useState(null);
  const [blobError, setBlobError] = useState(null);
  const [blobsVersion, setBlobsVersion] = useState(0);
  // The state both this tab and the saved copy agree on: the base for merging another tab's save.
  const lastSaved = useRef(state);
  const writePending = useRef(false);
  useEffect(() => {
    const onError = (err) => setBlobError(server
      ? (err?.message ? tr('A file couldn’t be saved on the server: {error}. Try uploading it again.', { error: err.message }) : tr('A file couldn’t be saved on the server. Try uploading it again.'))
      : tr('Some uploaded files couldn’t be saved in this browser (storage is full or blocked). They will be lost when the page is reloaded.'));
    blobErrorListeners.add(onError);
    return () => { blobErrorListeners.delete(onError); };
  }, [server]);

  // Restore uploaded file bytes from IndexedDB, then re-render so viewers pick them up.
  useEffect(() => {
    if (server) {
      // Bytes stay on the server; the registry fetches them when a screen needs them.
      blobRegistry.remote = {
        stored: (key) => stateRef.current.items[itemIdOf(key)]?._bytes?.[key] || null,
        sizeOf: (key) => {
          const it = stateRef.current.items[itemIdOf(key)];
          const no = Number(String(key).split('@v')[1]);
          return no ? it?.versions?.find((v) => v.no === no)?.size : it?.size;
        },
        urlFor: (key) => fileUrl(key, linkTokens.current.get(itemIdOf(key)) || null),
        onLoaded: () => setBlobsVersion((v) => v + 1),
      };
      markBlobsReady();
      return () => { blobRegistry.remote = null; };
    }
    let alive = true;
    fileStore.loadAll().then((entries) => {
      if (!alive) return;
      const known = stateRef.current.items;
      const orphans = [];
      for (const [id, blob] of entries) {
        if (!known[id.split('@')[0]]) { orphans.push(id); continue; } // version blobs are keyed id@vN
        if (!blobRegistry.has(id)) blobRegistry.set(id, { blob, url: URL.createObjectURL(blob) });
      }
      setBlobsVersion((v) => v + 1);
      markBlobsReady();
      setState((s) => dropEmbeddedCopies(s));
      // Another tab may have stored an upload whose state it hasn't saved yet (saves are debounced):
      // wait, then only delete bytes that neither this tab nor the latest saved state knows about.
      if (orphans.length) {
        setTimeout(() => {
          const saved = stateStore.load()?.items || {};
          for (const id of orphans) {
            const base = id.split('@')[0];
            if (!stateRef.current.items[base] && !saved[base] && !blobRegistry.has(id)) fileStore.delete(id).catch(() => {});
          }
        }, ORPHAN_GRACE_MS);
      }
    }).catch(() => markBlobsReady());
    return () => { alive = false; };
  }, [server]);

  // Several tabs share one saved workspace. When another tab saves, adopt its state (instead of later
  // overwriting it with ours) and pick up any file bytes it uploaded.
  const fromOtherTab = useRef(null);
  useEffect(() => (server ? undefined : stateStore.subscribe((saved) => {
    let next;
    try { next = hydrate(saved); } catch { return; }
    const mine = stateRef.current;
    // Files whose contents the other tab replaced (new version, restore): our cached bytes are stale.
    const stale = new Set();
    for (const [id, it] of Object.entries(next.items || {})) {
      const was = mine.items?.[id];
      if (was && ((was.version || 1) !== (it.version || 1) || was.size !== it.size || was.modifiedAt !== it.modifiedAt)) stale.add(id);
    }
    if (writePending.current && mine !== lastSaved.current) {
      // Unsaved changes here: keep them on top of the other tab's save (it gets written back shortly).
      const merged = mergeStates(lastSaved.current, mine, next);
      lastSaved.current = next;
      setState(merged);
    } else {
      fromOtherTab.current = next;
      lastSaved.current = next;
      setState(next);
    }
    fileStore.loadAll().then((entries) => {
      let changed = 0;
      for (const [id, blob] of entries) {
        if (!blobRegistry.has(id)) { blobRegistry.set(id, { blob, url: URL.createObjectURL(blob) }); changed++; }
        else if (stale.has(id)) { replaceRegistered(id, blob); changed++; }
      }
      if (changed) setBlobsVersion((v) => v + 1);
    }).catch(() => {});
  })), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Persist (debounced), with a synchronous flush when the page is hidden/unloaded
  const persistNow = useRef(null);
  useEffect(() => {
    const flush = (e) => {
      if (!server) { persistNow.current?.(); return; }
      // Changes that can't all be sent while the page closes (too many, offline, server unreachable) are kept in
      // this browser and sent from the next tab. Ask first only when they aren't stored yet either.
      const sent = flushOnExit();
      if (!sent) savePendingNow();
      if (!sent && pendingSaved.current !== stateRef.current && e.type === 'beforeunload') { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => { window.removeEventListener('pagehide', flush); window.removeEventListener('beforeunload', flush); };
  }, [server]); // eslint-disable-line react-hooks/exhaustive-deps -- savePendingNow (declared below) only changes with server
  useEffect(() => {
    if (server) return undefined; // the server mode sync below saves changes
    // State that just arrived from another tab is already saved; writing it back would echo between tabs.
    if (state === fromOtherTab.current) { persistNow.current = null; writePending.current = false; return undefined; }
    let done = false;
    const write = () => {
      if (done) return;
      done = true;
      writePending.current = false;
      // Quota exceeded: the store retries without embedded file data (slim) before giving up.
      // A tab that's signed out only for itself saves the shared sign-in as it was (signed in).
      const r = stateStore.save(state.tabSignedOut ? { ...state, signedOut: false, tabSignedOut: undefined } : state);
      if (r.ok) lastSaved.current = state;
      if (r.slim) moveEmbeddedToFileStore(state);
      setPersistError(!r.ok ? tr('Browser storage is full. Changes will not persist.')
        : r.trimmed ? tr('Browser storage is nearly full: older activity history was shortened to fit.') : null);
    };
    persistNow.current = write;
    writePending.current = true;
    const t = setTimeout(write, 250);
    return () => clearTimeout(t);
  }, [state, server]);

  /**
   * A slim save drops embedded data: URLs (small uploads, some old versions) from the saved state. Make sure
   * those bytes are in the file store first, or they'd be gone after a reload.
   */
  const moveEmbeddedToFileStore = (s) => {
    for (const it of Object.values(s.items || {})) {
      if (it.dataUrl && !blobRegistry.has(it.id)) { const b = dataUrlToBlob(it.dataUrl); if (b) registerBlob(it.id, b); }
      for (const v of it.versions || []) {
        const key = versionKey(it.id, v.no);
        if (v.dataUrl && !blobRegistry.has(key)) { const b = dataUrlToBlob(v.dataUrl); if (b) registerBlob(key, b); }
      }
    }
  };

  // ---- Server mode: send local changes as operations, take in everyone else's (src/data/sync/core.js) ----
  const [syncError, setSyncError] = useState(null);
  const sync = useRef({ inFlight: false, retry: 0 });
  /**
   * Edits the server refused because someone else changed the same field first: { id, fields, mine: { set, unset },
   * at }. The item shows the other person's version; the person decides whether to put theirs back (resolveConflict).
   */
  const [conflicts, setConflicts] = useState([]);
  const conflictsRef = useRef(conflicts);
  conflictsRef.current = conflicts;
  /** Note refused edits (rejected entries with code 'conflict') of the operations `ops`. Returns the rest. */
  const noteConflicts = useCallback((ops, rejected) => {
    const rest = [];
    const found = [];
    for (const x of rejected || []) {
      const op = x.code === 'conflict' && x.c === 'items' ? ops.find((o) => o.c === 'items' && String(o.id) === String(x.id) && o.op === 'patch') : null;
      const fields = (x.fields || []).filter((f) => !CONFLICT_QUIET.has(f));
      if (!op || !fields.length) { rest.push(x); continue; }
      found.push({ id: String(x.id), fields, mine: { set: op.set || {}, unset: op.unset || [] }, at: Date.now() });
    }
    if (found.length) setConflicts((list) => [...list.filter((c) => !found.some((f) => f.id === c.id)), ...found]);
    return rest;
  }, []);

  /**
   * Put server changes into the local state. Entities nobody touched here take the server's value; ones with
   * local changes not yet confirmed keep those fields (merged field by field). `sent`: the state a just-confirmed
   * request was made from — entities unchanged since then simply adopt what the server says.
   */
  const takeChanges = useCallback((changes, sent = null) => {
    const oldBase = baseRef.current;
    if (!oldBase || !changes.length) return;
    let newBase = applyChanges(oldBase, changes);
    // Contents loaded here stay while the server's marker says they're current (see keepLoaded).
    const touched = changes.filter((ch) => ch.c === 'items').map((ch) => ch.id);
    if (touched.length) newBase = { ...newBase, items: keepLoadedAll(oldBase.items, newBase.items, touched) };
    baseRef.current = newBase;
    // Someone else changed a field this tab has an unsent edit to: ask instead of overwriting them (see findClashes).
    const cur0 = stateRef.current;
    // The answer to this tab's own request was checked by the server (refusals come back as conflicts).
    const clashes = cur0.signedOut || sent ? [] : findClashes(oldBase, cur0, newBase, touched, sync.current.sent);
    const clashOf = new Map(clashes.map((c) => [c.id, c.fields]));
    const mineSent = sent || sync.current.sent;
    setState((cur) => {
      if (cur.signedOut) return cur;
      const fix = [];
      for (const ch of changes) {
        const o = getEntity(cur, ch.c, ch.id);
        const t = getEntity(newBase, ch.c, ch.id);
        // Unchanged since sent: also when the live update of this same request came first and merged our fields back
        // in (a new object, same values). The server's answer then stands, including what it works out itself (an
        // approval's decision times): keeping ours would send them again, and be refused.
        const s = sent && getEntity(sent, ch.c, ch.id);
        const same = !!sent && (o === s || (ch.c !== 'items' && o && s && typeof o === 'object' && JSON.stringify(o) === JSON.stringify(s)));
        let v = same ? t : mergeEntity(getEntity(oldBase, ch.c, ch.id), o, t);
        if (ch.c === 'items' && clashOf.has(ch.id) && v && v !== t) v = takeTheirs(v, t, clashOf.get(ch.id));
        if (ch.c === 'items' && v && v !== t) v = adoptEchoes(v, mineSent?.items?.[ch.id], t);
        if (v !== o) fix.push({ c: ch.c, id: ch.id, v: v ?? null, pos: ch.pos });
      }
      return fix.length ? applyChanges(cur, fix) : cur;
    });
    if (clashes.length) setConflicts((list) => [...list.filter((c) => !clashOf.has(c.id)), ...clashes]);
  }, []);

  /** Signed out here (sign-out, session ended elsewhere, account deactivated): forget the workspace. */
  const endLocal = useCallback((reason = '') => {
    baseRef.current = null;
    rememberSessionId(null);
    try { sessionStorage.removeItem(SESSION_KEY); if (reason) sessionStorage.setItem(SIGNOUT_REASON_KEY, reason); } catch { /* storage unavailable */ }
    blobRegistry.forEach((v) => URL.revokeObjectURL(v.url));
    blobRegistry.clear();
    blobRegistry.stubs.clear();
    blobRegistry.failed.clear();
    blobRegistry.hidden.clear();
    afterSave.clear();
    setConflicts([]);
    // Text read out of files for search, preview images and copied slides must not stay on a shared computer.
    try { localStorage.removeItem('workdrive-slide-clipboard'); } catch { /* storage unavailable */ }
    clearEditorData(); // Quick Parts, the custom dictionary, the default design
    clearIndex();
    clearThumbs();
    linkTokens.current.clear();
    lastLink.current = null;
    setState(blankState());
  }, []);

  /** A full workspace from the server (sign-in, or the live connection (re)opening). */
  const takeSnapshot = useCallback((snap, me) => {
    const oldBase = baseRef.current;
    let next = fromServer(snap, me);
    if (oldBase?.items) next = { ...next, items: keepLoadedAll(oldBase.items, next.items) };
    baseRef.current = next;
    // Edits made here while the connection was down that clash with what others did meanwhile: theirs stays, ask.
    const cur0 = stateRef.current;
    const clashes = !oldBase || cur0.signedOut || cur0 === oldBase ? [] : findClashes(oldBase, cur0, next, Object.keys(cur0.items || {}).filter((id) => cur0.items[id] !== oldBase.items?.[id]), sync.current.sent);
    setState((cur) => {
      if (!oldBase || cur.signedOut || cur === oldBase) return next;
      const merged = { ...rebase(oldBase, cur, next, me.id), signedOut: false };
      if (!clashes.length) return merged;
      const items = { ...merged.items };
      for (const c of clashes) if (items[c.id]) items[c.id] = takeTheirs(items[c.id], next.items[c.id], c.fields);
      return { ...merged, items };
    });
    if (clashes.length) setConflicts((list) => [...list.filter((c) => !clashes.some((x) => x.id === c.id)), ...clashes]);
    if (lastLink.current) mergeLink(lastLink.current); // eslint-disable-line no-use-before-define
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Undo the local change to one entity (it goes back to what the server last confirmed). */
  const dropLocal = useCallback((op) => {
    const base = baseRef.current;
    if (!base) return;
    setState((cur) => (cur.signedOut ? cur : applyChanges(cur, [{ c: op.c, id: op.id, v: getEntity(base, op.c, op.id) ?? null }])));
  }, []);

  // ---- Unsent changes kept in this browser (src/data/storage/pendingStore.js) ----
  const pendingTimer = useRef(null);
  /** The state whose unsent changes are stored (null: nothing stored yet). */
  const pendingSaved = useRef(null);
  const savePendingNow = useCallback(() => {
    clearTimeout(pendingTimer.current);
    pendingTimer.current = null;
    const base = baseRef.current; const cur = stateRef.current;
    if (!server || !base || cur.signedOut) return;
    const ops = diffState(base, cur, cur.meId);
    savePending(cur.meId, ops).then((ok) => { if (ok) pendingSaved.current = ops.length ? cur : null; });
  }, [server]);
  /**
   * Signed out (the session ended or expired): this tab's unsent changes are handed to a record of their own, which
   * any tab of this person sends after the next sign-in (this one included), instead of being forgotten.
   */
  const keepUnsent = useCallback(() => {
    clearTimeout(pendingTimer.current);
    pendingTimer.current = null;
    const base = baseRef.current; const cur = stateRef.current;
    if (!server || !base || cur.signedOut) return;
    const ops = diffState(base, cur, cur.meId);
    if (ops.length) keepPendingForLater(cur.meId, ops);
    savePending(cur.meId, []);
    pendingSaved.current = null;
  }, [server]);
  const schedulePending = useCallback(() => {
    if (!server || pendingTimer.current) return;
    pendingTimer.current = setTimeout(savePendingNow, 400);
  }, [server, savePendingNow]);
  useEffect(() => { schedulePending(); }, [state, schedulePending]);
  // Rewrite the record now and then while it has changes in it (without Web Locks, that is how other tabs know it's alive).
  useEffect(() => {
    if (!server) return undefined;
    const i = setInterval(() => { if (pendingSaved.current) savePendingNow(); }, PENDING_TOUCH_MS);
    return () => clearInterval(i);
  }, [server, savePendingNow]);

  /**
   * Send changes a closed tab (or this tab before a reload) kept in this browser. They carry the hashes they were
   * made from, so the server refuses (and the person is asked about) any that clash with what others did since.
   * Resolves true when the record is done with.
   */
  const sendStored = useCallback(async (stored) => {
    let left = stored; let failed = null; let saved = 0;
    while (left.length && baseRef.current) {
      const batch = nextBatch(left);
      const done = new Set(batch);
      left = left.filter((op) => !done.has(op));
      let r;
      try { r = await serverApi.ops(batch); } catch (e) { // eslint-disable-line no-await-in-loop
        if (!e.status || e.status >= 500 || e.status === 429 || e.status === 408) return false; // offline or busy: later
        // Signed out, or two-factor setup / a new password needed first: kept, and sent once that's done.
        if (authStep(e)) return false;
        failed = e.message; continue; // refused as a whole: it will never go through
      }
      takeChanges(normalizeChanges(r.changes));
      saved += batch.length - (r.rejected?.length || 0);
      // An item this person created that the server already has (a request sent while the page closed got there
      // too): their later version replaces it.
      const again = [];
      const rest = [];
      for (const x of r.rejected || []) {
        const op = batch.find((o) => o.c === x.c && String(o.id) === String(x.id));
        const view = (r.changes || []).find((ch) => ch.c === x.c && String(ch.id) === String(x.id))?.v;
        if (op?.op === 'put' && view && /already exists/.test(String(x.reason))) {
          const d = diffFields(view, op.v);
          if (d) again.push({ c: op.c, id: op.id, op: 'patch', ...d });
        } else rest.push(x);
      }
      if (again.length) left = [...again, ...left];
      const other = noteConflicts(batch, rest);
      if (other.length) failed = String(other[0].reason);
    }
    if (failed) setSyncError(tr('Some changes made earlier in this browser couldn’t be saved: {reason}', { reason: tr(failed) }));
    else if (saved) setSyncError(null);
    return true;
  }, [takeChanges, noteConflicts]);
  useEffect(() => {
    if (!server || state.signedOut) return undefined;
    const me = state.meId;
    let busy = false;
    const claim = () => {
      if (busy || !baseRef.current) return;
      busy = true;
      claimPending(me, sendStored).finally(() => { busy = false; });
    };
    const first = setTimeout(claim, 1500);
    const every = setInterval(claim, 120000);
    window.addEventListener('online', claim);
    return () => { clearTimeout(first); clearInterval(every); window.removeEventListener('online', claim); };
  }, [server, state.signedOut, state.meId, sendStored]);

  const flushRef = useRef(null);
  flushRef.current = async () => {
    const sy = sync.current;
    if (!server || sy.inFlight || !baseRef.current) return;
    // Waiting for two-factor setup / a new password: tried again every few seconds, not on every change.
    if (sy.paused && Date.now() < sy.pausedUntil) return;
    const sent = stateRef.current;
    if (sent.signedOut) return;
    const all = diffState(baseRef.current, sent, sent.meId);
    if (!all.length) { sy.pending = false; return; }
    // Big changes go in several requests (the server takes a limited number of operations per request).
    const ops = nextBatch(all, { maxOps: sy.maxOps || MAX_BATCH_OPS });
    sy.pending = true;
    sy.inFlight = true;
    sy.sent = sent;
    let again = 0;
    try {
      const r = await serverApi.ops(ops);
      takeChanges(normalizeChanges(r.changes), sent);
      settleSaved(ops, r.rejected, sent);
      const other = noteConflicts(ops, r.rejected);
      setSyncError(other.length ? tr('Some changes couldn’t be saved: {reason}', { reason: tr(String(other[0].reason)) }) : null);
      sy.retry = 0;
      sy.paused = null;
      if (sy.maxOps && sy.maxOps < MAX_BATCH_OPS) sy.maxOps = Math.min(MAX_BATCH_OPS, sy.maxOps * 2);
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        // Signed out elsewhere, or the account was deactivated. Unsent changes stay in this browser and are sent
        // after the next sign-in (keepUnsent).
        if (e.status === 401 || /not active/i.test(e.serverMessage || e.message)) { keepUnsent(); endLocal(endedWhy(e.data)); return; }
      }
      const step = authStep(e);
      if (step) {
        // The organization now requires two-factor authentication, or a new password must be chosen: nothing is
        // undone or dropped. Changes wait (here and in this browser) and go once the step is done (checked every
        // few seconds, and as soon as the workspace arrives again).
        sy.paused = step;
        sy.pausedUntil = Date.now() + 9000;
        again = 10000;
        setSyncError(step === 'needs2fa'
          ? tr('Set up two-factor authentication (Settings → Security) to save your changes. They are kept in this browser until then.')
          : tr('Choose a new password to save your changes. They are kept in this browser until then.'));
      } else if (e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408) {
        // The server refused the whole request. Never throw away unrelated changes because of it: send fewer
        // operations at a time until the one it refuses is found, then undo only that one change.
        if (ops.length > 1) {
          sy.maxOps = Math.max(1, Math.floor(ops.length / 2));
        } else {
          dropLocal(ops[0]);
          settleSaved(ops, [{ c: ops[0].c, id: ops[0].id, reason: e.serverMessage || e.message }], sent);
          again = 250; // after the undo has rendered
          const name = ops[0].c === 'items' ? (sent.items[ops[0].id]?.name || baseRef.current?.items?.[ops[0].id]?.name) : null;
          setSyncError(name
            ? tr('A change to “{name}” couldn’t be saved and was undone: {error}', { name, error: e.message })
            : tr('Your last change couldn’t be saved: {error}', { error: e.message }));
        }
      } else {
        sy.retry++;
        again = Math.min(30000, 1000 * 2 ** sy.retry);
        if (e.status === 507) sy.retry = Math.min(sy.retry, 4); // out of space: keep trying every ~30 s, never faster
        setSyncError(syncRetryMessage(e));
      }
    } finally {
      sy.inFlight = false;
      sy.sent = null;
      schedulePending();
    }
    if (again) setTimeout(() => flushRef.current(), again);
    else if (baseRef.current && (stateRef.current !== sent || ops.length < all.length || sy.maxOps)) setTimeout(() => flushRef.current(), 0);
  };
  // Send changes shortly after they happen (several quick changes go in one request).
  useEffect(() => {
    if (!server || state.signedOut || !baseRef.current) return undefined;
    const t = setTimeout(() => flushRef.current(), 120);
    return () => clearTimeout(t);
  }, [state, server]);
  /**
   * Leaving the page: send what's left (best effort). Requests sent while a page closes may carry about 64 KB
   * in all, so only that much goes. Returns true when everything was handed over (nothing would be lost).
   */
  const flushOnExit = () => {
    const base = baseRef.current; const cur = stateRef.current;
    if (!base || cur.signedOut) return true;
    const ops = diffState(base, cur, cur.meId);
    if (!ops.length) return true;
    const { bodies, complete } = exitBodies(ops);
    for (const body of bodies) {
      try { fetch('/api/ops', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-workdrive': '1' }, body }); } catch { /* leaving anyway */ }
    }
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    return complete && !offline && !sync.current.retry;
  };

  // Live updates: a server-sent event stream with the full workspace first, then changes as they happen.
  useEffect(() => {
    if (!server || state.signedOut || typeof EventSource === 'undefined') return undefined;
    let es = null; let closed = false; let timer = null;
    // The stream can die without the browser noticing (a proxy keeps the connection open after the server
    // restarted): the server pings every 20 s, and no word for 45 s — or the server saying it doesn't know this
    // connection — opens a new one.
    let heard = Date.now();
    const alive = () => { heard = Date.now(); };
    const reopen = () => { if (closed) return; clearTimeout(timer); open(); };
    const watchdog = setInterval(() => { if (Date.now() - heard > 45000) reopen(); }, 5000);
    // Streams that keep failing (the server refusing more of them: 429, or down) are tried again less and less
    // often, up to once a minute, instead of every few seconds for ever; the first one that works resets this.
    let fails = 0;
    const retryIn = (base) => {
      const ms = Math.min(60000, base * 2 ** Math.min(fails, 5)) + Math.round(Math.random() * 1000);
      fails += 1;
      heard = Date.now() + ms; // the watchdog waits too
      return ms;
    };
    // A room found our connection unknown (it cleared connId): always open a new stream then (unless one is
    // already waiting to be tried again).
    roomBus.kick = () => { if (fails && timer) return; if (!roomBus.connId || Date.now() - heard > 2000) reopen(); };
    // Exactly one stream at a time: opening one closes the previous, and an old stream's events are ignored.
    const open = () => {
      clearTimeout(timer);
      es?.close();
      heard = Date.now();
      const me = new EventSource('/api/events');
      es = me;
      const mine = (fn) => (e) => { if (es === me && !closed) fn(e); };
      me.addEventListener('snapshot', mine((e) => {
        alive(); fails = 0;
        const d = JSON.parse(e.data); takeSnapshot(d.state, d.me); setSyncError(null); roomBus.setConn(d.connId || null);
        // Sending was waiting for two-factor setup or a new password: try now (that may be why this arrived).
        if (sync.current.paused) { sync.current.pausedUntil = 0; setTimeout(() => flushRef.current(), 0); }
      }));
      me.addEventListener('hello', mine((e) => { alive(); try { roomBus.setConn(JSON.parse(e.data).connId || null); } catch { /* the snapshot brings it too */ } })); // before the (possibly large) snapshot
      me.addEventListener('room', mine((e) => { alive(); roomBus.dispatch(JSON.parse(e.data)); })); // live co-editing (src/data/sync/room.js)
      me.addEventListener('delta', mine((e) => { alive(); takeChanges(normalizeChanges(JSON.parse(e.data).changes)); }));
      me.addEventListener('ping', mine(alive));
      me.addEventListener('signout', mine((e) => { closed = true; me.close(); keepUnsent(); endLocal(endedWhy(parseJson(e.data))); }));
      me.onerror = () => {
        if (closed || es !== me || me.readyState !== 2) return; // 2 = CLOSED; otherwise the browser reconnects by itself
        serverApi.me().then(() => { if (es === me) timer = setTimeout(open, retryIn(3000)); }, (err) => { if (err.status === 401) { keepUnsent(); endLocal(endedWhy(err.data)); } else if (es === me) timer = setTimeout(open, retryIn(5000)); });
      };
    };
    open();
    return () => { closed = true; clearTimeout(timer); clearInterval(watchdog); roomBus.kick = null; es?.close(); };
  }, [server, state.signedOut, takeChanges, takeSnapshot, endLocal, keepUnsent]);

  // Someone else replaced a file's bytes: drop the copy loaded here so the new one is fetched.
  useEffect(() => {
    if (!server) return;
    pruneHidden();
    if (blobRegistry.dropStale()) setBlobsVersion((v) => v + 1);
  }, [server, state.items]);

  /** Show items from a share link (and their owner) next to whatever this user already has. */
  const mergeLink = (r) => {
    const add = (st) => {
      if (!st) return st;
      const items = { ...st.items };
      let n = 0;
      for (const [id, it] of Object.entries(r.state.items || {})) {
        if (st.items[id] && !linkTokens.current.has(id)) continue; // already theirs to see
        items[id] = it; linkTokens.current.set(id, r.token); n++;
      }
      const users = [...st.users];
      for (const u of r.state.users || []) if (!users.some((x) => x.id === u.id)) users.push(u);
      return { ...st, items: n ? items : st.items, users, org: st.signedOut ? r.state.org : st.org };
    };
    if (baseRef.current) baseRef.current = add(baseRef.current);
    setState((cur) => add(cur));
  };

  // Every state change goes through here; item changes are recorded in the change journal (see journalChanges).
  const update = useCallback((fn) => setState((s) => journalChanges(s, fn(s) || s)), []);

  // Hash any plain-text link / file-request passwords (old saves, other code paths): async, then saved.
  const hashing = useRef(false);
  const [hashTick, setHashTick] = useState(0); // re-check when a password changed while hashing
  useEffect(() => {
    const todo = !hashing.current && plainSecrets(state);
    if (!todo) return;
    hashing.current = true;
    const hashAll = (list) => Promise.all(list.map(async ([id, plain]) => [id, plain, await hashSecret(plain)]));
    Promise.all([hashAll(todo.items), hashAll(todo.reqs)])
      .then(([ih, rh]) => {
        setState((s) => applySecretHashes(s, ih, rh));
        setTimeout(() => { hashing.current = false; if (plainSecrets(stateRef.current)) setHashTick((n) => n + 1); }, 0);
      })
      .catch(() => { hashing.current = false; /* WebCrypto unavailable: the plain values keep working */ });
  }, [state.items, state.fileRequests, hashTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ask the browser (quietly) to keep our data once someone is signed in; browsers may grant it silently.
  const askedPersist = useRef(false);
  useEffect(() => {
    if (state.signedOut || askedPersist.current) return;
    askedPersist.current = true;
    requestPersistence();
  }, [state.signedOut]);

  // Server mode: the server records who did it and from which address, and keeps the log to its own size
  // (cutting the list here would delete older entries on the server, see listLimits.js).
  /** Activity entry ids: the details panel shows an item's history by id (names can repeat). */
  const idsOf = (ids) => (ids.length === 1 ? { itemId: ids[0] } : { itemIds: ids });
  // On a server, shares, links, permanent deletes, team and account changes, legal holds and organization settings
  // are recorded by the server itself from what it applied (SERVER_AUDIT_ACTIONS): not logged here as well.
  const log = (s, action, target, details = '', extra = {}) => (server && SERVER_AUDIT_ACTIONS.has(action) ? s : {
    ...s,
    audit: withAudit(s.audit, { id: uid('a'), actorId: s.meId, action, target, details, at: Date.now(), ...(server ? {} : { ip: '10.0.1.24' }), ...extra }, server),
  });
  /** Notifications made in this browser: server mode only keeps ones for the signed-in person (the server makes the rest). */
  const notify = (s, list) => {
    if (!list.length || server) return s;
    return { ...s, notifications: list.reduceRight((acc, n) => withNotification(acc, n, false), s.notifications) };
  };

  const patchItems = (s, patches) => {
    const items = { ...s.items };
    for (const [id, p] of Object.entries(patches)) if (items[id]) items[id] = { ...items[id], ...p };
    return { ...s, items };
  };

  const api = useMemo(() => {
    const get = () => stateRef.current;

    const newItem = (s, o) => {
      const now = Date.now();
      const space = o.space || 'my';
      const name = uniqueName(s, o.name, o.parentId || null, space);
      return {
        id: o.id || uid('f'), name, type: o.type || 'file', ext: o.ext || '', size: o.size || 0,
        parentId: o.parentId || null, space, ownerId: s.meId, createdAt: now, modifiedAt: now, modifiedBy: s.meId,
        lastOpened: null, favorite: false, trashed: false, trashedAt: null, trashedBy: null, sharedWith: [], link: null,
        content: o.content ?? null, html: o.html || null, book: o.book || null, deck: o.deck || null, sheet: o.sheet || null, slides: o.slides || null, dataUrl: o.dataUrl || null,
        mime: o.mime || null, thumb: o.thumb || null, description: '',
        version: 1, versions: [], comments: [], lock: null,
        labels: o.labels || [], color: null, meta: o.meta || null,
        linkLog: [], uploadedBy: o.uploadedBy || null,
        ...(o.type === 'shortcut' ? { target: o.target } : {}),
      };
    };

    /** Capture an item's current contents as a version entry, moving its bytes (if any) to the version's blob key. */
    const snapshotVersion = (it) => {
      const no = it.version || 1;
      const reg = blobRegistry.peek(it.id);
      const has = isServerMode() ? blobRegistry.known(it.id) : !!reg;
      if (isServerMode()) { if (has) copyBlob(it.id, versionKey(it.id, no)); } else if (reg) registerBlob(versionKey(it.id, no), reg.blob);
      return {
        id: uid('v'), no, at: it.modifiedAt, by: it.modifiedBy || it.ownerId, size: it.size, note: it.versionNote || '',
        content: it.content ?? null, html: it.html || null, book: it.book || null, deck: it.deck || null, sheet: it.sheet || null, slides: it.slides || null, dataUrl: has ? null : (it.dataUrl || null), mime: it.mime || null,
        hasBlob: has,
      };
    };

    /**
     * Push `snap` onto the history, apply `patch` as the new current version, and trim old versions.
     * replaced: blob keys whose bytes this change makes unneeded (e.g. the file's own bytes after an in-place
     * edit). Browser mode: deleted now. Server mode: deleted once the server accepted the change (see dropServerBytes).
     * Returns the new version number.
     */
    const commitVersion = (id, snap, patch, action, details, note = '', replaced = []) => {
      const it = get().items[id];
      const all = [snap, ...(it.versions || [])];
      // Retention policy caps how many old versions are kept; nothing is discarded while a legal hold applies.
      const keep = holdOn(get(), id) ? Infinity : (get().org.policies.maxVersions || MAX_VERSIONS);
      const nextNo = (it.version || 1) + 1;
      const { kept, dropped } = trimVersions(all, keep);
      const unneeded = [...replaced, ...dropped.map((v) => versionKey(id, v.no))].filter((k) => blobRegistry.known(k));
      if (isServerMode()) dropServerBytes(id, unneeded, (sentItem) => (sentItem.version || 1) >= nextNo);
      else unneeded.forEach((k) => unregisterBlob(k));
      update((s) => log(
        patchItems(s, { [id]: { ...patch, version: nextNo, versionNote: note, versions: kept, modifiedAt: Date.now(), modifiedBy: s.meId } }),
        action, it.name, `Version ${nextNo}${details ? ` · ${details}` : ''}`, { itemId: id },
      ));
      return nextNo;
    };

    const mentionsIn = (s, text) => s.users.filter((u) => text.includes(`@${u.name}`)).map((u) => u.id);

    /** Can the current user add or move things into this folder (or space root)? */
    const canWriteTo = (s, parentId, space) => {
      // Guests have no My Folders to add to (isGuestMe), also not into folders they kept there from before.
      if (parentId) { const p = s.items[parentId]; return !!p && !isTrashedDeep(s.items, parentId) && canEdit(accessOf(s, p)) && !(isGuestMe(s) && inMyOwnFolders(s, p)); }
      if (space === 'my') return !isGuestMe(s);
      if (space && space.startsWith('t')) return ['admin', 'organizer', 'editor'].includes(teamRoleOf(s, space));
      return false;
    };
    /** Would moving `id` to the destination take it outside a legal hold that currently covers it? */
    const leavesHold = (s, id, parentId, space) => {
      const h = holdOn(s, id);
      if (!h) return false;
      if (h.itemIds?.includes(id)) return false; // held by id: the hold follows the item
      const destChain = new Set(parentId ? [parentId, ...ancestors(s.items, parentId).map((a) => a.id)] : []);
      const stillCovered = (h.spaces || []).includes(space) || (h.itemIds || []).some((x) => destChain.has(x));
      return !stillCovered;
    };
    /** Close open signature requests whose document is gone (trashed or deleted). */
    const cancelRequestsFor = (s, itemIds, reason) => {
      const gone = new Set(itemIds);
      if (!(s.signRequests || []).some((r) => gone.has(r.itemId) && ['sent', 'viewed'].includes(r.status))) return s;
      return {
        ...s,
        signRequests: s.signRequests.map((r) => (gone.has(r.itemId) && ['sent', 'viewed'].includes(r.status)
          ? { ...r, status: 'cancelled', events: [...r.events, { at: Date.now(), kind: 'cancelled', by: s.meId, detail: reason }] } : r)),
      };
    };

    const o = {
      get,
      /**
       * Make sure a file's contents are here (a large file comes without them: see needsContent). Resolves to the
       * file with its contents. They're added to the confirmed and the local state alike, so nothing is sent back.
       */
      ensureContent(id) {
        const it0 = get().items[id];
        if (!needsContent(it0)) return Promise.resolve(it0);
        if (contentLoads.has(id)) return contentLoads.get(id);
        const p = (async () => {
          for (let tries = 0; tries < 3; tries++) {
            // A file seen through a share link (not otherwise visible): its contents come through the link.
            const tok = linkTokens.current.get(id);
            const d = await (tok ? serverApi.linkContent(tok, id) : serverApi.itemContent(id)); // eslint-disable-line no-await-in-loop
            const fields = {};
            for (const f of CONTENT_FIELDS) if (d[f] !== undefined) fields[f] = d[f];
            const adopt = (items) => {
              const x = items?.[id];
              if (!x || x._lazy?.sig !== d.sig) return items;
              const add = {};
              for (const [f, v] of Object.entries(fields)) if (x[f] === undefined) add[f] = v; // local edits stay
              return { ...items, [id]: { ...x, ...add, _loaded: d.sig } };
            };
            const base = baseRef.current;
            if (!base && tok) { // a visitor who isn't signed in: only the shown state
              if (get().items[id]?._lazy?.sig !== d.sig) { if (!get().items[id]) return undefined; continue; }
            } else {
              if (base?.items?.[id]?._lazy?.sig !== d.sig) { if (!base?.items?.[id]) return get().items[id]; continue; } // changed meanwhile: again
              baseRef.current = { ...base, items: adopt(base.items) };
            }
            let out = null;
            setState((cur) => { const items = adopt(cur.items); out = items[id]; return items === cur.items ? cur : { ...cur, items }; });
            return out || { ...get().items[id], ...fields, _loaded: d.sig };
          }
          return get().items[id];
        })().finally(() => contentLoads.delete(id));
        contentLoads.set(id, p);
        return p;
      },
      /** Back to the sample workspace. Refused (returns false) while a legal hold is active: it would wipe held files. */
      reset() {
        if (isServerMode() || activeHolds(get()).length) return false; // no sample workspace on the server
        stateStore.clear();
        blobRegistry.forEach((v) => URL.revokeObjectURL(v.url));
        blobRegistry.clear();
        fileStore.clear().catch(() => {});
        clearThumbs();
        setState(seedState());
        return true;
      },

      /**
       * Replace the whole workspace in this browser with a backup (see src/backup/backup.js).
       * saved: a state object (seedVersion 1..SEED_VERSION); files: [[blobKey, Blob], ...].
       * This tab stays signed in. Throws if the file store or state can't be written.
       */
      async replaceWorkspace(saved, files) {
        if (isServerMode()) throw new Error('restoring a backup into the shared server workspace isn’t available yet. Ask your administrator to restore the server’s data folder instead');
        const cur = get();
        if (activeHolds(cur).length) throw new Error('this workspace has active legal holds. Release them first, since replacing it would delete held files');
        const next = { ...hydrate(saved), signedOut: cur.signedOut, remember: cur.remember };
        // Save the state first: if it doesn't fit, nothing has been touched yet. If the files then fail to
        // write, put the previous state back so the saved state and the file store still match.
        const r = stateStore.save(next);
        if (!r.ok) throw new Error('Browser storage is full, so the backup could not be saved.');
        try {
          await fileStore.replaceAll(files);
        } catch (e) {
          stateStore.save(cur);
          throw e;
        }
        blobRegistry.forEach((v) => URL.revokeObjectURL(v.url));
        blobRegistry.clear();
        for (const [id, blob] of files) blobRegistry.set(id, { blob, url: URL.createObjectURL(blob) });
        setState(next);
        setBlobsVersion((v) => v + 1);
        setPersistError(r.slim ? tr('Some uploaded file contents are too large to keep after reload.') : null);
      },

      /**
       * Resolves true once the server has accepted the item a change just created (straight away in the browser-only
       * demo), false when it refused it (the change is undone and the sync message says why). While the server
       * can't be reached or fails, the change is retried and this keeps waiting: say "Saving…", not "created".
       * onRefused(reason): called first when it is refused, with the server's reason (untranslated; see tr()).
       */
      whenItemSaved(id, onRefused = null) {
        return new Promise((resolve) => { whenSaved(id, (sentItem) => !!sentItem, () => resolve(true), (reason) => { try { onRefused?.(reason || ''); } finally { resolve(false); } }); });
      },

      /** See whenOnServer: a file created here a moment ago is opened for live editing only once the server has it. */
      whenItemOnServer(id, opts) {
        return whenOnServer(id, baseRef.current, stateRef.current, opts);
      },

      /** opts.silent: not logged (the caller logs one entry for a whole batch, e.g. a folder upload). */
      createFolder(name, parentId, space, { silent = false } = {}) {
        const id = uid('d');
        update((s) => {
          const it = newItem(s, { id, name, parentId, space, type: 'folder' });
          if (silent) return { ...s, items: { ...s.items, [it.id]: it } };
          return log({ ...s, items: { ...s.items, [it.id]: it } }, 'Folder created', it.name, '', { teamId: space?.startsWith('t') ? space : undefined });
        });
        return id;
      },

      createFile(opts) {
        // opts.id: the bytes were uploaded first under this id (server mode), so the file only appears once they're there.
        const id = opts.id && !get().items[opts.id] ? opts.id : uid('f');
        const created = { id, name: uniqueName(get(), opts.name, opts.parentId || null, opts.space || 'my') };
        update((s) => {
          const it = newItem(s, { ...opts, id, type: 'file' });
          if (opts.silent) return { ...s, items: { ...s.items, [it.id]: it } }; // logged by the caller (e.g. file request uploads)
          return log({ ...s, items: { ...s.items, [it.id]: it } }, opts.uploaded ? 'File uploaded' : 'File created', it.name, opts.space?.startsWith('t') ? 'Team folder' : '', { teamId: opts.space?.startsWith('t') ? opts.space : undefined });
        });
        return created;
      },

      /**
       * createFile for many files at once (uploads that arrived together): one change to the workspace, so the
       * file list is drawn (and the change sent) once, not once per file. Names are made unique among the files
       * of the batch too. Returns [{ id, name }] in the order given.
       */
      createFiles(list) {
        if (!list.length) return [];
        const s0 = get();
        const taken = new Map(); // folder -> lower-case names given in this batch
        const plan = list.map((opts) => {
          const pid = opts.parentId || null; const space = opts.space || 'my';
          const fk = pid ? `p:${pid}` : `s:${space}`;
          if (!taken.has(fk)) taken.set(fk, new Set());
          const used = taken.get(fk);
          const free = (n) => !used.has(n.toLowerCase()) && uniqueName(s0, n, pid, space) === n;
          let name = uniqueName(s0, opts.name, pid, space);
          if (used.has(name.toLowerCase())) {
            const dot = opts.name.lastIndexOf('.');
            const base = dot > 0 ? opts.name.slice(0, dot) : opts.name;
            const ext = dot > 0 ? opts.name.slice(dot) : '';
            let n = 1;
            while (!free(`${base} (${n})${ext}`)) n++;
            name = `${base} (${n})${ext}`;
          }
          used.add(name.toLowerCase());
          const id = opts.id && !s0.items[opts.id] ? opts.id : uid('f');
          return { opts: { ...opts, id, name, type: 'file' }, created: { id, name } };
        });
        update((s) => {
          const items = { ...s.items };
          for (const p of plan) items[p.opts.id] = newItem(s, p.opts);
          let ns = { ...s, items };
          for (const { opts } of plan) {
            if (opts.silent) continue;
            ns = log(ns, opts.uploaded ? 'File uploaded' : 'File created', items[opts.id].name, opts.space?.startsWith('t') ? 'Team folder' : '', { teamId: opts.space?.startsWith('t') ? opts.space : undefined });
          }
          return ns;
        });
        return plan.map((p) => p.created);
      },

      /** Ensure a nested folder path exists (for folder uploads). Returns the leaf folder id. opts: see ensureFolderPaths. */
      ensureFolderPath(segments, parentId, space, opts = {}) {
        return o.ensureFolderPaths([segments], parentId, space, opts)[0];
      },

      /**
       * ensureFolderPath for many paths at once (a folder upload): existing folders are found through an index (not a
       * scan of the workspace per folder) and the missing ones are all created in one change. A new folder's name is
       * made unique in its place (beside files of that name, and among the new folders). Returns the leaf folder ids
       * in the order given. opts.silent: not logged (see createFolder); opts.created: gets the ids of new folders.
       */
      ensureFolderPaths(paths, parentId, space, opts = {}) {
        const { leaves, add } = planFolderPaths(get(), paths, parentId, space);
        if (add.length) {
          update((s) => {
            const items = { ...s.items };
            for (const f of add) items[f.id] = newItem(s, { ...f, space, type: 'folder' });
            let ns = { ...s, items };
            if (!opts.silent) for (const f of add) ns = log(ns, 'Folder created', items[f.id].name, '', { teamId: space?.startsWith('t') ? space : undefined });
            return ns;
          });
          opts.created?.push(...add.map((f) => f.id));
        }
        return leaves;
      },

      renameItem(id, name) {
        if (!String(name || '').trim()) return;
        update((s) => {
          const it = s.items[id];
          if (!it || lockedByOther(s, it) || !canEdit(accessOf(s, it))) return s;
          const finalName = uniqueName(s, name, it.parentId, it.space, id);
          const ext = it.type === 'file' ? (finalName.includes('.') ? finalName.split('.').pop().toLowerCase() : '') : '';
          const ns = patchItems(s, { [id]: { name: finalName, ext: it.type === 'file' ? ext : '', modifiedAt: Date.now(), modifiedBy: s.meId } });
          return log(ns, 'File renamed', finalName, `from "${it.name}"`, { itemId: id });
        });
      },

      /** Rename many items at once. pairs: [{ id, name }]. Returns the number renamed. */
      bulkRename(pairs) {
        const snap = get();
        const todo = pairs.filter((p) => snap.items[p.id] && !lockedByOther(snap, snap.items[p.id]) && p.name.trim() && p.name.trim() !== snap.items[p.id].name);
        if (!todo.length) return 0;
        update((s) => {
          let ns = s;
          for (const { id, name } of todo) {
            const it = ns.items[id];
            const finalName = uniqueName(ns, name.trim(), it.parentId, it.space, id);
            const ext = it.type === 'file' ? (finalName.includes('.') ? finalName.split('.').pop().toLowerCase() : '') : it.ext;
            ns = patchItems(ns, { [id]: { name: finalName, ext, modifiedAt: Date.now(), modifiedBy: s.meId } });
          }
          return log(ns, 'Bulk renamed', `${todo.length} item${todo.length === 1 ? '' : 's'}`, todo.slice(0, 3).map((p) => `"${s.items[p.id].name}" → "${p.name.trim()}"`).join(', ') + (todo.length > 3 ? '…' : ''), idsOf(todo.map((p) => p.id)));
        });
        return todo.length;
      },

      /** Add shortcuts to items in another folder (no copy is made). Returns the new shortcut ids. */
      createShortcuts(ids, parentId, space) {
        const snap = get();
        // Decide ids outside the reducer (React may run reducers twice in development).
        const plan = ids.map((id) => {
          const src = snap.items[id];
          const targetId = src?.type === 'shortcut' ? src.target : id; // a shortcut to a shortcut points at the original
          return snap.items[targetId] ? { sid: uid('s'), targetId } : null;
        }).filter(Boolean);
        if (!plan.length) return [];
        update((s) => {
          let ns = s;
          for (const { sid, targetId } of plan) {
            const it = newItem(ns, { id: sid, name: s.items[targetId].name, type: 'shortcut', target: targetId, parentId, space });
            ns = { ...ns, items: { ...ns.items, [sid]: it } };
          }
          return log(ns, 'Shortcut created', plan.length === 1 ? ns.items[plan[0].sid].name : `${plan.length} items`, parentId ? `in "${s.items[parentId]?.name}"` : '', idsOf(plan.map((p) => p.targetId)));
        });
        return plan.map((p) => p.sid);
      },

      updateItem(id, patch, { touch = true } = {}) {
        update((s) => {
          if (touch && lockedByOther(s, s.items[id])) return s; // content edits are blocked while someone else has it checked out
          return patchItems(s, { [id]: touch ? { ...patch, modifiedAt: Date.now(), modifiedBy: s.meId } : patch });
        });
      },

      markOpened(id) {
        update((s) => patchItems(s, { [id]: { lastOpened: Date.now() } }));
      },

      /**
       * Returns { moved, skipped, denied, held, locked, lostAccess } (skipped counts everything not moved).
       * lostAccess: the move would leave you without access (e.g. someone else's file, seen through a
       * shared folder, moved into your My Folders).
       */
      /**
       * opts.names: { [id]: name } to give items as they arrive (Undo of a move: their names from before, when free).
       * result.renamed: [{ id, from, to }] for items renamed because the destination already had their name.
       */
      moveItems(ids, targetParentId, targetSpace, opts = {}) {
        const snap = get();
        const result = { moved: 0, skipped: 0, denied: 0, held: 0, locked: 0, lostAccess: 0, renamed: [] };
        const wanted = (it) => opts.names?.[it.id] ?? it.name;
        const why = (s, id) => {
          const it = s.items[id];
          if (!it) return 'gone';
          if (id === targetParentId || (it.type === 'folder' && targetParentId && descendantIds(s.items, id).includes(targetParentId))) return 'invalid';
          if (it.parentId === (targetParentId || null) && it.space === targetSpace) return 'same';
          if (lockedInside(s, id)) return 'locked';
          if (!canEdit(accessOf(s, it)) || !canWriteTo(s, targetParentId, targetSpace)) return 'denied';
          if (leavesHold(s, id, targetParentId, targetSpace)) return 'held';
          const after = { ...s, items: { ...s.items, [id]: { ...it, parentId: targetParentId || null, space: targetSpace } } };
          if (accessOf(after, after.items[id]) === 'none') return 'lostAccess';
          return null;
        };
        let incoming = 0; // bytes this move brings into another space (My Folders and team folders have quotas)
        for (const id of ids) {
          const w = why(snap, id);
          if (w === 'gone') continue;
          if (w) { result.skipped++; if (w in result) result[w]++; continue; }
          result.moved++;
          const it = snap.items[id];
          // Between My Folders and folders shared with me the files stay their owners' (counted for them as before).
          if (it.space !== targetSpace && (String(it.space).startsWith('t') || String(targetSpace).startsWith('t'))) {
            for (const fid of [id, ...(it.type === 'folder' ? descendantIds(snap.items, id) : [])]) {
              const f = snap.items[fid];
              if (f?.type === 'file') incoming += f.size || 0;
            }
          }
        }
        const qErr = quotaError(snap, targetSpace, incoming);
        if (qErr) return { ...result, moved: 0, skipped: ids.length, quota: qErr, renamed: [] };
        // The names they get, one after another (an earlier one in this move can take a name too).
        const plan = (s) => {
          const patches = {};
          const renamed = [];
          let ns = s;
          for (const id of ids) {
            const it = s.items[id];
            if (!it || why(s, id)) continue;
            const name = uniqueName(ns, wanted(it), targetParentId, targetSpace, id);
            if (name !== wanted(it)) renamed.push({ id, from: wanted(it), to: name });
            patches[id] = { parentId: targetParentId || null, space: targetSpace, name };
            for (const d of descendantIds(s.items, id)) patches[d] = { space: targetSpace };
            ns = patchItems(ns, patches);
          }
          return { ns, patches, renamed };
        };
        result.renamed = plan(snap).renamed;
        update((s) => {
          const { ns, patches } = plan(s);
          const movedIds = ids.filter((id) => patches[id]);
          return movedIds.length ? log(ns, 'Moved', itemsTarget(movedIds.map((id) => s.items[id].name)), '', idsOf(movedIds)) : s;
        });
        return result;
      },

      /**
       * Copy items (folders with everything inside). Returns the number of top-level items copied;
       * `copyItems.lastError` explains a refusal (no access to the destination, download restricted, over quota).
       * When large files' contents must be loaded first it returns a promise of that number instead (it never
       * rejects: a failure resolves to 0 with lastError set), so the copy is reported only once it was really made.
       */
      copyItems(ids, targetParentId, targetSpace, loadedOnce = false) {
        const snap = get();
        o.copyItems.lastError = null;
        // Copies take the files' contents along: large files' contents are loaded first, then the copy is made.
        const all = ids.flatMap((id) => (snap.items[id] ? [id, ...descendantIds(snap.items, id)] : []));
        const missing = all.filter((id) => needsContent(snap.items[id]));
        if (missing.length) {
          if (loadedOnce) { o.copyItems.lastError = 'Some files’ contents couldn’t be loaded, so nothing was copied'; return 0; }
          return Promise.all(missing.map((id) => o.ensureContent(id)))
            .then(() => o.copyItems(ids, targetParentId, targetSpace, true))
            .catch((e) => { o.copyItems.lastError = loadError(e); return 0; });
        }
        const valid = (id) => snap.items[id] && !(snap.items[id].type === 'folder' && targetParentId && (id === targetParentId || descendantIds(snap.items, id).includes(targetParentId)));
        if (!canWriteTo(snap, targetParentId, targetSpace)) { o.copyItems.lastError = 'You can’t add files to that folder'; return 0; }
        const roots = ids.filter(valid).filter((id) => canDownload(snap, snap.items[id]));
        if (roots.length < ids.filter(valid).length && !roots.length) { o.copyItems.lastError = 'Your administrator doesn’t allow viewers to copy or download these files'; return 0; }
        // Plan every copy up front: ids are decided here so React's double-run of updaters can't create duplicates.
        const plan = [];
        const walk = (srcId, parentId, isRoot) => {
          const src = snap.items[srcId];
          const copyId = uid('f');
          plan.push({ srcId, copyId, parentId: parentId || null, isRoot });
          childIds(snap.items, srcId).filter((c) => !snap.items[c].trashed).forEach((c) => walk(c, copyId, false));
          return src;
        };
        roots.forEach((id) => walk(id, targetParentId, true));
        const bytes = plan.reduce((n, p) => n + (snap.items[p.srcId].type === 'file' ? snap.items[p.srcId].size || 0 : 0), 0);
        const qErr = quotaError(snap, targetSpace, bytes);
        if (qErr) { o.copyItems.lastError = qErr; return 0; }
        const copyBytes = () => {
          let n = 0;
          for (const p of plan) {
            if (isServerMode()) { if (blobRegistry.known(p.srcId) && !blobRegistry.known(p.copyId)) { copyBlob(p.srcId, p.copyId); n++; } continue; }
            if (blobRegistry.has(p.srcId) && !blobRegistry.has(p.copyId)) { blobRegistry.set(p.copyId, blobRegistry.get(p.srcId)); storeBlob(p.copyId, blobRegistry.get(p.srcId).blob); n++; }
          }
          return n;
        };
        copyBytes();
        // Right after a reload the saved bytes may still be loading: copy them once they're in.
        if (!blobsLoaded) blobsReady.then(() => { if (copyBytes()) setBlobsVersion((v) => v + 1); });
        update((s) => {
          const items = { ...s.items };
          const ns = { ...s, items };
          for (const p of plan) {
            const src = s.items[p.srcId];
            if (!src) continue;
            items[p.copyId] = {
              ...src, id: p.copyId, parentId: p.parentId, space: targetSpace, ownerId: s.meId,
              createdAt: Date.now(), modifiedAt: Date.now(), modifiedBy: s.meId, sharedWith: [], link: null, favorite: false, lastOpened: null,
              version: 1, versions: [], comments: [], lock: null, linkLog: [], uploadedBy: null, annotations: [], annotatedVersion: null,
              // A fresh items object each time: `items` grows in place here, and uniqueName may cache per object.
              name: p.isRoot ? uniqueName({ ...ns, items: { ...items } }, src.name, p.parentId, targetSpace) : src.name,
            };
          }
          return log(ns, 'Copied', itemsTarget(roots.map((id) => s.items[id]?.name || snap.items[id].name)), '', idsOf(roots));
        });
        return roots.length;
      },

      /** Returns { trashed, locked, denied }. Needs edit access; items checked out by someone else are skipped. */
      trashItems(ids) {
        const snap = get();
        const res = { trashed: 0, locked: 0, denied: 0 };
        for (const id of ids) {
          const it = snap.items[id];
          if (!it) continue;
          if (lockedInside(snap, id)) res.locked++;
          // The server's rule: edit access (owning a file you can now only view isn't enough, e.g. in a team folder).
          else if (!canEdit(accessOf(snap, it))) res.denied++;
          else res.trashed++;
        }
        update((s) => {
          const now = Date.now();
          const patches = {};
          const ok = ids.filter((id) => s.items[id] && !lockedInside(s, id) && canEdit(accessOf(s, s.items[id])));
          if (!ok.length) return s;
          // Favorites stay starred: Favorites never lists trashed items, and Undo / Restore brings the star back.
          for (const id of ok) patches[id] = { trashed: true, trashedAt: now, trashedBy: s.meId };
          const names = ok.map((id) => s.items[id]?.name).filter(Boolean);
          // Requests for PDFs inside a trashed folder can't be signed any more either.
          const inside = ok.flatMap((id) => [id, ...descendantIds(s.items, id)]);
          const ns = cancelRequestsFor(patchItems(s, patches), inside, 'The document was moved to Trash');
          return log(ns, 'File deleted', names.length === 1 ? names[0] : `${names.length} items`, 'Moved to trash', idsOf(ok));
        });
        return res;
      },

      /** Restore from trash. Returns number restored to root because their original folder is gone. */
      restoreItems(requested) {
        const snap = get();
        // Same rule as moving to Trash, and the server's: edit access (having trashed it, or owning it, isn't enough
        // once you can only view it).
        const ids = requested.filter((id) => {
          const it = snap.items[id];
          return it && canEdit(accessOf(snap, it));
        });
        o.restoreItems.restored = ids.length; // how many really came back (the messages say that number)
        if (!ids.length) return 0;
        const depth = (items, id) => ancestors(items, id).length;
        const restoring = new Set(ids);
        // A parent restored in the same batch is not "gone".
        const relocated = ids.filter((id) => {
          const it = snap.items[id];
          if (!it?.parentId) return false;
          if (!snap.items[it.parentId]) return true;
          const chain = [it.parentId, ...ancestors(snap.items, it.parentId).map((a) => a.id)];
          return chain.some((c) => snap.items[c]?.trashed && !restoring.has(c));
        }).length;
        update((s) => {
          const patches = {};
          let ns = s;
          for (const id of [...ids].sort((a, b) => depth(s.items, a) - depth(s.items, b))) {
            const it = s.items[id];
            if (!it) continue;
            const parentGone = it.parentId && (!ns.items[it.parentId] || isTrashedDeep(ns.items, it.parentId));
            const parentId = parentGone ? null : it.parentId;
            patches[id] = { trashed: false, trashedAt: null, trashedBy: null, parentId, name: uniqueName(ns, it.name, parentId, it.space, id) };
            ns = patchItems(ns, { [id]: patches[id] });
          }
          return log(ns, 'Restored', ids.length === 1 ? s.items[ids[0]]?.name : `${ids.length} items`, 'From trash', idsOf(ids));

        });
        return relocated;
      },

      /**
       * Permanently delete items. Anything covered by a legal hold, or holding a file someone else has
       * checked out, is kept, and so is anything the signed-in person may not delete permanently (only owners
       * and managers may). Returns { deleted, held, locked, denied }.
       * Server mode: the server deletes the stored bytes when it accepts the deletion; nothing is deleted from here.
       */
      deleteForever(requested, { reason = '' } = {}) {
        const snap = get();
        const present = requested.filter((id) => snap.items[id]);
        const deniedIds = present.filter((id) => !canDeleteTree(snap, id));
        const heldIds = present.filter((id) => !deniedIds.includes(id) && blocksPermanentDelete(snap, id));
        const lockedIds = present.filter((id) => !deniedIds.includes(id) && !heldIds.includes(id) && lockedInside(snap, id));
        const ids = present.filter((id) => !deniedIds.includes(id) && !heldIds.includes(id) && !lockedIds.includes(id));
        const held = heldIds.length;
        const locked = lockedIds.length;
        const denied = deniedIds.length;
        if (!ids.length) return { deleted: 0, held, locked, denied };
        for (const id of ids) for (const d of [id, ...descendantIds(snap.items, id)]) (snap.items[d]?.versions || []).forEach((v) => unregisterBlob(versionKey(d, v.no)));
        const all = ids.flatMap((id) => [id, ...descendantIds(snap.items, id)]);
        all.forEach((d) => unregisterBlob(d));
        update((s) => {
          const items = { ...s.items };
          const names = [];
          for (const id of ids) {
            if (!items[id]) continue;
            names.push(items[id].name);
            for (const d of descendantIds(s.items, id)) delete items[d];
            delete items[id];
          }
          const ns = cancelRequestsFor({ ...s, items }, all, 'The document was permanently deleted');
          return log(ns, 'Permanently deleted', names.length === 1 ? names[0] : `${names.length} items`, reason);
        });
        return { deleted: ids.length, held, locked, denied };
      },

      /**
       * Permanently delete what's in Trash that the signed-in person may delete. Returns { deleted, held, locked, kept }:
       * kept = items left in Trash because only their owner (or a manager) can delete them.
       */
      emptyTrash() {
        const s = get();
        const mine = Object.values(s.items).filter((i) => i.trashed && (i.ownerId === s.meId || i.trashedBy === s.meId));
        const kept = mine.filter((i) => !canDeleteTree(s, i.id)).length;
        return { ...o.deleteForever(mine.filter((i) => canDeleteTree(s, i.id)).map((i) => i.id)), kept };
      },

      // ---- Data retention ----
      /** Trash items older than the retention period (and not on legal hold). */
      retentionCandidates(days = get().org.policies.trashRetentionDays, now = Date.now()) {
        const s = get();
        if (!days) return { due: [], held: [] };
        const old = Object.values(s.items).filter((i) => i.trashed && i.trashedAt && i.trashedAt < now - days * 86400000);
        return { due: old.filter((i) => !blocksPermanentDelete(s, i.id)), held: old.filter((i) => blocksPermanentDelete(s, i.id)) };
      },
      /**
       * Permanently delete expired Trash items. Returns { deleted, held }.
       * Only items the signed-in person may delete permanently are touched (anything else would be refused by
       * the server). Server mode: an admin's browser cleans up what they may delete, everyone else's only their
       * own files; nothing is deleted on someone else's behalf.
       */
      runRetention({ manual = false } = {}) {
        const s = get();
        const { due, held } = o.retentionCandidates();
        const allowed = due.filter((i) => canDeleteTree(s, i.id) && !lockedInside(s, i.id) && (!isServerMode() || isOrgAdmin(s) || i.ownerId === s.meId));
        if (!allowed.length) return { deleted: 0, held: held.length };
        const days = s.org.policies.trashRetentionDays;
        const res = o.deleteForever(allowed.map((i) => i.id), { reason: `Trash retention: older than ${days} days` });
        if (res.deleted) update((st) => log(st, 'Retention cleanup', `${res.deleted} item${res.deleted === 1 ? '' : 's'}`, `${manual ? 'Run manually' : 'Automatic'} · ${held.length} kept for legal hold`));
        return { deleted: res.deleted, held: held.length };
      },

      // ---- Legal hold ----
      createLegalHold({ name, note = '', itemIds = [], spaces = [] }) {
        const id = uid('lh');
        update((s) => log({ ...s, org: { ...s.org, legalHolds: [{ id, name: name.trim(), note: note.trim(), itemIds, spaces, createdBy: s.meId, createdAt: Date.now(), active: true, releasedAt: null }, ...(s.org.legalHolds || [])] } },
          'Legal hold placed', name.trim(), `${itemIds.length + spaces.length} location(s)`));
        return id;
      },
      updateLegalHold(id, patch) {
        update((s) => ({ ...s, org: { ...s.org, legalHolds: s.org.legalHolds.map((h) => (h.id === id ? { ...h, ...patch } : h)) } }));
      },
      releaseLegalHold(id) {
        update((s) => {
          const h = s.org.legalHolds.find((x) => x.id === id);
          return log({ ...s, org: { ...s.org, legalHolds: s.org.legalHolds.map((x) => (x.id === id ? { ...x, active: false, releasedAt: Date.now() } : x)) } }, 'Legal hold released', h?.name || id);
        });
      },

      // ---- Sign-in sessions ----
      /** End one session (sign a device out). */
      endSession(id, why = 'Signed out remotely') {
        update((s) => {
          const ss = (s.sessions || []).find((x) => x.id === id);
          if (!ss || ss.endedAt) return s;
          const who = s.users.find((u) => u.id === ss.userId);
          return log({ ...s, sessions: s.sessions.map((x) => (x.id === id ? { ...x, endedAt: Date.now(), endedBy: s.meId } : x)) }, 'Session ended', `${who?.name || 'User'} · ${ss.device}`, why);
        });
      },
      /** Sign a user out everywhere (optionally keeping one session). Returns how many ended. */
      endUserSessions(userId, exceptId = null) {
        const live = (get().sessions || []).filter((x) => x.userId === userId && !x.endedAt && x.id !== exceptId);
        if (!live.length) return 0;
        update((s) => {
          const who = s.users.find((u) => u.id === userId);
          const ids = new Set(live.map((x) => x.id));
          return log({ ...s, sessions: s.sessions.map((x) => (ids.has(x.id) ? { ...x, endedAt: Date.now(), endedBy: s.meId } : x)) }, 'Signed out everywhere', who?.name || 'User', `${live.length} session(s)${exceptId ? ', current kept' : ''}`);
        });
        return live.length;
      },
      touchSession(id) {
        // On a server, the session's idle time counts from its last request: someone reading or scrolling makes
        // none, so their input is reported (at most once a minute, see useIdleTimeout) to keep it alive.
        if (isServerMode()) { serverApi.me().catch(() => {}); return; }
        update((s) => ({ ...s, sessions: (s.sessions || []).map((x) => (x.id === id ? { ...x, lastActive: Date.now() } : x)) }));
      },
      /** Make sure this browser has a live session record (e.g. data saved before sessions existed). */
      ensureCurrentSession() {
        if (isServerMode()) return; // the server created this session when you signed in
        const s = get();
        const sid = currentSessionId();
        // pendingSid: an id created moments ago whose state update hasn't rendered yet (effects can run twice).
        if (s.signedOut || (sid && (sid === pendingSid || (s.sessions || []).some((x) => x.id === sid)))) return;
        const ss = newSession(s.meId);
        pendingSid = ss.id;
        rememberSessionId(ss.id, s.remember !== false);
        update((st) => ({ ...st, sessions: [ss, ...(st.sessions || [])] }));
      },

      setFavorite(ids, value) {
        update((s) => patchItems(s, Object.fromEntries(ids.map((id) => [id, { favorite: value }]))));
      },

      /** Returns false when the signed-in person can't change this item's sharing (the server would refuse it). */
      setShares(id, sharedWith) {
        const it0 = get().items[id];
        // Guests only take people away (canUnshareItem); in the browser-only demo too.
        if (isGuestMe(get()) ? !(canUnshareItem(get(), it0) && onlyRemovesShares(it0?.sharedWith, sharedWith)) : isServerMode() && !canShareItem(get(), it0)) return false;
        update((s) => {
          const prev = s.items[id]?.sharedWith || [];
          const added = sharedWith.filter((x) => !prev.find((p) => p.userId === x.userId));
          let ns = patchItems(s, { [id]: { sharedWith } });
          if (added.length) ns = log(ns, 'File shared', s.items[id].name, added.map((a) => `${s.users.find((u) => u.id === a.userId)?.name || a.userId} (${a.role})`).join(', '), { itemId: id });
          return ns;
        });
      },

      /** Returns false when the signed-in person can't change this item's sharing (the server would refuse it). */
      setLink(id, rawLink) {
        // Guests may only turn a link off (canUnshareItem).
        if (isGuestMe(get()) ? !(canUnshareItem(get(), get().items[id]) && !rawLink?.enabled) : isServerMode() && !canShareItem(get(), get().items[id])) return false;
        // Links are addressed by a random token, never the item id (which can be guessed).
        const normalized = rawLink ? normalizeLink({ ...rawLink, token: rawLink.token || get().items[id]?.link?.token || newLinkToken() }) : normalizeLink(rawLink);
        update((s) => {
          const prev = s.items[id]?.link;
          const had = prev?.enabled;
          // A link that just became public gets the organization's default expiry (Admin → Policies), unless it has one.
          const days = Number(s.org.policies.linkExpiryDays) || 0;
          const becamePublic = normalized?.enabled && normalized.access === 'anyone' && !(prev?.enabled && prev.access === 'anyone');
          const link = becamePublic && days && !normalized.expires
            ? { ...normalized, expires: new Date(new Date().setHours(23, 59, 59, 0) + days * 86400000).getTime() }
            : normalized;
          let ns = patchItems(s, { [id]: { link } });
          if (link?.enabled && !had) ns = log(ns, 'Link created', s.items[id].name, link.access === 'anyone' ? 'Anyone with the link' : 'Organization', { itemId: id });
          return ns;
        });
      },

      // ---- Guest (external collaborator) access ----
      /** Set or clear (null) when someone's access to a shared item ends. */
      /**
       * An edit refused because someone else changed the same thing first (see conflicts): keep: 'mine' puts this
       * person's edit back on top of the other version (it is sent again), 'theirs' leaves the other version.
       */
      resolveConflict(id, keep) {
        const c = conflictsRef.current.find((x) => x.id === id);
        setConflicts((list) => list.filter((x) => x.id !== id));
        if (!c || keep !== 'mine') return;
        update((s) => {
          const it = s.items[id];
          if (!it) return s;
          const next = applyFields(it, { ...c.mine.set, modifiedAt: Date.now(), modifiedBy: s.meId }, c.mine.unset);
          return log({ ...s, items: { ...s.items, [id]: next } }, 'Kept own change after a conflict', next.name, c.fields.join(', '), { itemId: id });
        });
      },
      setShareExpiry(itemId, userId, expires) {
        update((s) => {
          const it = s.items[itemId];
          if (!it) return s;
          const ns = patchItems(s, { [itemId]: { sharedWith: it.sharedWith.map((x) => (x.userId === userId ? { ...x, expires: expires || null } : x)) } });
          return log(ns, 'Access expiration changed', it.name, `${s.users.find((u) => u.id === userId)?.name || userId} → ${expires ? new Date(expires).toLocaleDateString() : 'never'}`, { itemId });
        });
      },
      setMemberExpiry(teamId, userId, expires) {
        update((s) => {
          const t = s.teams.find((x) => x.id === teamId);
          if (!t) return s;
          const ns = { ...s, teams: s.teams.map((x) => (x.id === teamId ? { ...x, members: x.members.map((m) => (m.userId === userId ? { ...m, expires: expires || null } : m)) } : x)) };
          return log(ns, 'Access expiration changed', t.name, `${s.users.find((u) => u.id === userId)?.name || userId} → ${expires ? new Date(expires).toLocaleDateString() : 'never'}`, { teamId });
        });
      },
      /** Change the role a guest has on a shared item or team folder. key: 'i:<itemId>' | 't:<teamId>' */
      setGuestRole(userId, key, role) {
        update((s) => {
          const kind = key.slice(0, 1); const id = key.slice(2);
          const name = s.users.find((u) => u.id === userId)?.name || userId;
          if (kind === 'i') {
            if (!s.items[id]) return s;
            return log(patchItems(s, { [id]: { sharedWith: s.items[id].sharedWith.map((x) => (x.userId === userId ? { ...x, role } : x)) } }), 'Permission changed', s.items[id].name, `${name} → ${role}`, { itemId: id });
          }
          const cap = role[0].toUpperCase() + role.slice(1);
          return log({ ...s, teams: s.teams.map((t) => (t.id === id ? { ...t, members: t.members.map((m) => (m.userId === userId ? { ...m, role: cap } : m)) } : t)) }, 'Permission changed', s.teams.find((t) => t.id === id)?.name || id, `${name} → ${cap}`, { teamId: id });
        });
      },
      /**
       * Set the expiration on many of a guest's resources at once. keys: ['i:<id>', 't:<id>'] (all when omitted).
       * expires: a timestamp, null (never), or { extendDays } to push each current date (or today) out.
       */
      setGuestExpiry(userId, expires, keys = null) {
        update((s) => {
          const now = Date.now();
          const pick = (k) => !keys || keys.includes(k);
          const next = (cur) => {
            if (expires && typeof expires === 'object') return new Date(Math.max(cur || 0, now) + expires.extendDays * 86400000).setHours(23, 59, 59, 0);
            return expires || null;
          };
          const items = { ...s.items };
          let n = 0;
          for (const it of Object.values(s.items)) {
            if (!pick(`i:${it.id}`) || !(it.sharedWith || []).some((x) => x.userId === userId)) continue;
            items[it.id] = { ...it, sharedWith: it.sharedWith.map((x) => (x.userId === userId ? { ...x, expires: next(x.expires) } : x)) };
            n++;
          }
          const teams = s.teams.map((t) => {
            if (!pick(`t:${t.id}`) || !t.members.some((m) => m.userId === userId)) return t;
            n++;
            return { ...t, members: t.members.map((m) => (m.userId === userId ? { ...m, expires: next(m.expires) } : m)) };
          });
          const what = expires && typeof expires === 'object' ? `extended ${expires.extendDays} days` : expires ? `expires ${new Date(expires).toLocaleDateString()}` : 'no expiry';
          return log({ ...s, items, teams }, 'Guest access updated', s.users.find((u) => u.id === userId)?.name || userId, `${n} resource(s) · ${what}`);
        });
      },
      /** Remove a guest's access to some (keys) or all of their resources. Returns how many were removed. */
      revokeGuestAccess(userId, keys = null) {
        const s0 = get();
        const pick = (k) => !keys || keys.includes(k);
        const n = Object.values(s0.items).filter((it) => pick(`i:${it.id}`) && (it.sharedWith || []).some((x) => x.userId === userId)).length
          + s0.teams.filter((t) => pick(`t:${t.id}`) && t.members.some((m) => m.userId === userId)).length;
        update((s) => {
          const items = { ...s.items };
          for (const it of Object.values(s.items)) {
            if (pick(`i:${it.id}`) && (it.sharedWith || []).some((x) => x.userId === userId)) items[it.id] = { ...it, sharedWith: it.sharedWith.filter((x) => x.userId !== userId) };
          }
          const teams = s.teams.map((t) => (pick(`t:${t.id}`) ? { ...t, members: t.members.filter((m) => m.userId !== userId) } : t));
          return log({ ...s, items, teams }, 'Guest access removed', s.users.find((u) => u.id === userId)?.name || userId, `${n} resource(s)`);
        });
        return n;
      },
      /** Clean-up: drop every share and team membership whose expiration date has passed. Returns the count. */
      purgeExpiredAccess(userIds = null, keys = null) {
        const now = Date.now();
        const mine = (id) => !userIds || userIds.includes(id);
        const pick = (k) => !keys || keys.includes(k); // keys: only these resources ('i:<id>' | 't:<id>')
        const dead = (x) => mine(x.userId) && x.expires && x.expires <= now;
        const s0 = get();
        const n = Object.values(s0.items).reduce((c, it) => c + (pick(`i:${it.id}`) ? (it.sharedWith || []).filter(dead).length : 0), 0) + s0.teams.reduce((c, t) => c + (pick(`t:${t.id}`) ? t.members.filter(dead).length : 0), 0);
        if (!n) return 0;
        update((s) => {
          const items = { ...s.items };
          for (const it of Object.values(s.items)) if (pick(`i:${it.id}`) && (it.sharedWith || []).some(dead)) items[it.id] = { ...it, sharedWith: it.sharedWith.filter((x) => !dead(x)) };
          const teams = s.teams.map((t) => (pick(`t:${t.id}`) && t.members.some(dead) ? { ...t, members: t.members.filter((m) => !dead(m)) } : t));
          return log({ ...s, items, teams }, 'Expired access removed', 'Guests', `${n} expired grant(s) cleaned up`);
        });
        return n;
      },

      /**
       * Browser mode (demo): take yourself off an item's sharing. Server mode only the owner can change sharing;
       * use hideShared there.
       */
      removeMyAccess(id) {
        update((s) => {
          const it = s.items[id];
          return patchItems(s, { [id]: { sharedWith: it.sharedWith.filter((x) => x.userId !== s.meId) } });
        });
      },
      /**
       * "Remove from Shared with Me": hide (hidden=true) or show again items in the signed-in person's Shared with
       * Me. A personal setting (settings.hiddenShared), so it works for everyone: the owner's sharing is not changed
       * and the person keeps their access (a link or search still opens the item). See isHiddenShared.
       */
      hideShared(ids, hidden = true) {
        update((s) => {
          const cur = s.settings.hiddenShared || [];
          const next = (hidden ? [...new Set([...cur, ...ids])] : cur.filter((x) => !ids.includes(x))).filter((x) => s.items[x]);
          return { ...s, settings: { ...s.settings, hiddenShared: next } };
        });
      },

      // ---- Version history ----
      /** Save an in-place edit (content / html / sheet / slides) as a new version. Returns false if blocked by a lock. */
      saveVersion(id, patch, note = '') {
        // Right after a reload the previous bytes may not be loaded yet; snapshotting now would lose them.
        if (!blobsLoaded) { blobsReady.then(() => o.saveVersion(id, patch, note)); return !lockedByOther(get(), get().items[id]); }
        const it = get().items[id];
        if (!it || lockedByOther(get(), it)) return false;
        const snap = snapshotVersion(it);
        // The edited body becomes the source of truth; the previous bytes (if any) move to the version and the
        // file's own copy goes (server mode: once the server has accepted the edit).
        commitVersion(id, snap, patch, 'New version', note || 'Edited', note || 'Edited', [id]);
        return true;
      },

      /** Replace a file's contents with an uploaded File, keeping the old contents as a version. */
      // staged: the new bytes were already uploaded under this key (server mode); they're copied into place after
      // the current bytes are kept as the old version, so nothing changes unless the upload really finished.
      uploadVersion(id, file, { content = null, dataUrl = null, staged = null } = {}, note = '') {
        if (!blobsLoaded) { blobsReady.then(() => o.uploadVersion(id, file, { content, dataUrl, staged }, note)); return !lockedByOther(get(), get().items[id]); }
        const it = get().items[id];
        if (!it || lockedByOther(get(), it)) return false;
        if (quotaError(get(), it.space, Math.max(0, file.size - (it.size || 0)), it.ownerId)) return false;
        const snap = snapshotVersion(it);
        if (staged) registerUploadedBlob(id, file);
        else registerBlob(id, file);
        const no = commitVersion(id, snap, { size: file.size, mime: file.type || it.mime, content, html: null, book: null, deck: null, dataUrl, sheet: null, slides: null }, 'New version uploaded', file.name, note || `Uploaded ${file.name}`);
        if (staged) {
          // The uploaded bytes take the file's place only once the server accepted the new version (the current
          // bytes were copied to the old version first; both run in order, see fileStore).
          whenSaved(id, (sentItem) => (sentItem.version || 1) >= no,
            () => { fileStore.copy(staged, id).catch((e) => reportBlobWriteError(e)).finally(() => fileStore.delete(staged).catch(() => {})); },
            () => { forgetBlob(id); fileStore.delete(staged).catch(() => {}); });
        }
        return true;
      },

      /**
       * Make an older version current again. The current contents are kept as a version too. Returns true/false,
       * or a promise of it when contents must be fetched first (it never rejects); `restoreVersion.lastError` says
       * why nothing was restored.
       */
      restoreVersion(id, versionId, loaded = null, loadedOnce = false) {
        o.restoreVersion.lastError = null;
        const later = (p) => p.catch((e) => { o.restoreVersion.lastError = loadError(e); return false; });
        if (!blobsLoaded) return later(blobsReady.then(() => o.restoreVersion(id, versionId)));
        const it = get().items[id];
        const v0 = it?.versions?.find((x) => x.id === versionId);
        if (!it || !v0) { o.restoreVersion.lastError = 'That version no longer exists'; return false; }
        if (lockedByOther(get(), it)) { o.restoreVersion.lastError = 'Could not restore — the file is locked'; return false; }
        // The current contents become a version: a large file's are loaded first.
        if (needsContent(it)) {
          if (loadedOnce) { o.restoreVersion.lastError = 'The file’s current contents couldn’t be loaded, so nothing was restored'; return false; }
          return later(o.ensureContent(id).then(() => o.restoreVersion(id, versionId, loaded, true)));
        }
        // On a server, a version's contents are fetched when needed (they aren't sent with the file): restore then.
        if (v0.stored && !loaded) return later(withVersionContent(id, v0).then((full) => o.restoreVersion(id, versionId, full, loadedOnce)));
        const v = loaded || v0;
        const snap = snapshotVersion(it);
        const vkey = versionKey(id, v.no);
        const fromBytes = blobRegistry.known(vkey);
        const patch = { size: v.size, mime: v.mime ?? it.mime, content: v.content, html: v.html ?? null, book: v.book ?? null, deck: v.deck ?? null, sheet: v.sheet, slides: v.slides, dataUrl: v.dataUrl };
        if (!isServerMode()) {
          if (fromBytes) copyBlob(vkey, id); else unregisterBlob(id);
          commitVersion(id, snap, patch, 'Version restored', `Restored version ${v.no}`, `Restored from version ${v.no}`);
          return true;
        }
        // Server mode: the stored bytes change only once the server accepted the restore.
        const no = commitVersion(id, snap, patch, 'Version restored', `Restored version ${v.no}`, `Restored from version ${v.no}`, fromBytes ? [] : [id]);
        if (fromBytes) {
          forgetBlob(id);
          whenSaved(id, (sentItem) => (sentItem.version || 1) >= no, () => { copyBlob(vkey, id); }, () => forgetBlob(id));
        }
        return true;
      },

      deleteVersion(id, versionId) {
        const it = get().items[id];
        const v = it?.versions?.find((x) => x.id === versionId);
        // true when deleted; false on a legal hold; null when it can't be (gone, not allowed, checked out by someone else).
        if (!v) return null;
        if (holdOn(get(), id)) return false;
        if (!canManage(accessOf(get(), it)) || lockedByOther(get(), it)) return null; // not allowed (the UI hides it)
        const vkey = versionKey(id, v.no);
        if (isServerMode()) dropServerBytes(id, blobRegistry.known(vkey) ? [vkey] : [], (sentItem) => !(sentItem.versions || []).some((x) => x.id === versionId));
        else unregisterBlob(vkey);
        update((s) => log(patchItems(s, { [id]: { versions: (s.items[id].versions || []).filter((x) => x.id !== versionId) } }), 'Version deleted', it.name, `Version ${v.no}`, { itemId: id }));
        return true;
      },

      // ---- Check-out / check-in ----
      lockItem(id) {
        update((s) => {
          const it = s.items[id];
          if (!it || it.lock || !canEdit(accessOf(s, it))) return s;
          return log(patchItems(s, { [id]: { lock: { by: s.meId, at: Date.now() } } }), 'File locked', it.name, 'Checked out for editing', { itemId: id });
        });
      },
      unlockItem(id) {
        update((s) => {
          const it = s.items[id];
          if (!it?.lock || !canForceUnlock(s, it)) return s;
          const holder = it.lock.by === s.meId ? '' : `Lock held by ${s.users.find((u) => u.id === it.lock.by)?.name || 'another user'} removed`;
          return log(patchItems(s, { [id]: { lock: null } }), 'File unlocked', it.name, holder || 'Checked in', { itemId: id });
        });
      },

      // ---- Comments ----
      addComment(id, text, parentId = null) {
        const s0 = get();
        const comment = {
          id: uid('c'), userId: s0.meId, text: text.trim(), at: Date.now(), parentId, resolved: false, resolvedBy: null, resolvedAt: null, editedAt: null,
          mentions: mentionsIn(s0, text),
        };
        update((s) => {
          const it = s.items[id];
          if (!it) return s;
          const short = comment.text.length > 80 ? `${comment.text.slice(0, 77)}…` : comment.text;
          return log(patchItems(s, { [id]: { comments: [...(it.comments || []), comment] } }), parentId ? 'Replied to comment' : 'Commented', it.name, short, { itemId: id });
        });
        return comment;
      },
      editComment(id, commentId, text) {
        update((s) => patchItems(s, { [id]: { comments: (s.items[id]?.comments || []).map((c) => (c.id === commentId ? { ...c, text: text.trim(), editedAt: Date.now(), mentions: mentionsIn(s, text) } : c)) } }));
      },
      deleteComment(id, commentId) {
        update((s) => patchItems(s, { [id]: { comments: (s.items[id]?.comments || []).filter((c) => c.id !== commentId && c.parentId !== commentId) } }));
      },
      resolveComment(id, commentId, resolved) {
        update((s) => {
          const it = s.items[id];
          const ns = patchItems(s, { [id]: { comments: (it?.comments || []).map((c) => (c.id === commentId ? { ...c, resolved, resolvedBy: resolved ? s.meId : null, resolvedAt: resolved ? Date.now() : null } : c)) } });
          return log(ns, resolved ? 'Comment resolved' : 'Comment reopened', it.name, '', { itemId: id });
        });
      },

      // ---- Labels ----
      /** Add (on=true) or remove a label on several items. */
      setLabel(ids, labelId, on) {
        update((s) => {
          const label = s.org.labels.find((l) => l.id === labelId);
          const patches = {};
          for (const id of ids) {
            const it = s.items[id];
            if (!it) continue;
            const cur = it.labels || [];
            if (on && !cur.includes(labelId)) patches[id] = { labels: [...cur, labelId] };
            if (!on && cur.includes(labelId)) patches[id] = { labels: cur.filter((x) => x !== labelId) };
          }
          const n = Object.keys(patches).length;
          if (!n) return s;
          const names = Object.keys(patches).map((id) => s.items[id].name);
          return log(patchItems(s, patches), on ? 'Label added' : 'Label removed', n === 1 ? names[0] : `${n} items`, label?.name || '', n === 1 ? { itemId: ids[0] } : {});
        });
      },
      createLabel({ name, color }) {
        const id = uid('lb');
        update((s) => log({ ...s, org: { ...s.org, labels: [...s.org.labels, { id, name: name.trim(), color }] } }, 'Label created', name.trim()));
        return id;
      },
      updateLabel(id, patch) {
        update((s) => ({ ...s, org: { ...s.org, labels: s.org.labels.map((l) => (l.id === id ? { ...l, ...patch } : l)) } }));
      },
      deleteLabel(id) {
        update((s) => {
          const label = s.org.labels.find((l) => l.id === id);
          // On a server, the server takes it off every item (items this browser may only view included: changing
          // those from here would be refused); here, only the organization's list changes.
          const items = isServerMode() ? s.items : Object.fromEntries(Object.entries(s.items).map(([k, v]) => [k, v.labels?.includes(id) ? { ...v, labels: v.labels.filter((x) => x !== id) } : v]));
          return log({ ...s, items, org: { ...s.org, labels: s.org.labels.filter((l) => l.id !== id) } }, 'Label deleted', label?.name || id);
        });
      },

      // ---- Smart suggestions (rule-based, from extracted text) ----
      /** Apply suggested labels and/or custom fields. auto=true when done by the indexer for new uploads. */
      applySuggestions(id, { labelIds = [], meta = null }, { auto = false } = {}) {
        update((s) => {
          const it = s.items[id];
          if (!it) return s;
          const labels = [...new Set([...(it.labels || []), ...labelIds])];
          const patch = { labels };
          if (meta && !it.meta && !lockedByOther(s, it)) patch.meta = meta;
          if (auto) patch.autoLabeled = true;
          const names = labelIds.map((l) => s.org.labels.find((x) => x.id === l)?.name).filter(Boolean);
          const tpl = patch.meta ? s.org.dataTemplates.find((t) => t.id === meta.templateId)?.name : null;
          const what = [names.length ? `labels: ${names.join(', ')}` : '', tpl ? `${tpl} fields` : ''].filter(Boolean).join(' · ');
          return log(patchItems(s, { [id]: patch }), auto ? 'Auto-labeled' : 'Suggestions applied', it.name, `${what}${auto ? ' (from file text, by rule)' : ''}`, { itemId: id });
        });
      },
      dismissSuggestion(id, key) {
        update((s) => patchItems(s, { [id]: { dismissedSuggestions: [...new Set([...(s.items[id]?.dismissedSuggestions || []), key])] } }));
      },
      /** Mark an item as already considered for automatic labeling (so it's only tried once). */
      markAutoLabeled(id) {
        update((s) => patchItems(s, { [id]: { autoLabeled: true } }));
      },

      // ---- Restore a folder to a date ----
      /**
       * Apply a restore plan (see restore/restore.js). ops: the planned operations to carry out; label: what was restored, to when.
       * Structural changes (names, locations, Trash) happen in one step; content reverts use version history.
       */
      applyRestore(ops, { label, scopeName }) {
        const structural = ops.filter((op) => Object.keys(op.patch).length);
        update((s) => {
          let ns = s;
          for (const op of structural) {
            const it = ns.items[op.itemId];
            if (!it || lockedByOther(ns, it)) continue;
            const p = { ...op.patch };
            if (p.trashed) p.trashedBy = s.meId;
            const parentId = p.parentId !== undefined ? p.parentId : it.parentId;
            const space = p.space || it.space;
            if (!p.trashed) p.name = uniqueName(ns, p.name || it.name, parentId, space, it.id); // avoid clashing with a same-named file
            ns = patchItems(ns, { [it.id]: p });
          }
          return log(ns, 'Folder restored', scopeName, `${label} · ${ops.length} change(s)`);
        });
        let reverted = 0;
        for (const op of ops) if (op.versionId && o.restoreVersion(op.itemId, op.versionId)) reverted++;
        return { structural: structural.length, reverted };
      },

      /**
       * Recovery drill (demo): simulate a ransomware-style incident on the sample "Product & Engineering" files,
       * attributed to Omar Haddad, so restoring to a date can be tried. Returns false when the samples aren't there.
       */
      simulateIncident() {
        const s0 = get();
        const team = s0.teams.find((t) => t.id === 't2');
        const find = (name) => Object.values(s0.items).find((i) => i.space === 't2' && i.name === name && !i.trashed);
        const notes = find('Release Notes 4.2.txt'); const arch = find('Architecture Overview.pptx'); const apiDoc = find('API Design.pdf');
        if (!team || !notes || !arch || !apiDoc) return false;
        const actor = s0.users.some((u) => u.id === 'u7') ? 'u7' : s0.meId;
        const at = Date.now();
        const scramble = (t) => [...(t || 'data')].map((c, i) => String.fromCharCode(33 + ((c.charCodeAt(0) * 7 + i * 13) % 90))).join('').replace(/(.{48})/g, '$1\n');
        const enc = (it, extra = {}) => ({
          name: `${it.name}.locked`, version: (it.version || 1) + 1, modifiedAt: at, modifiedBy: actor, versionNote: '',
          versions: [snapshotVersion(it), ...(it.versions || [])].slice(0, MAX_VERSIONS), ...extra,
        });
        const noteId = uid('f');
        const ransom = { ...newItem(s0, { id: noteId, name: 'READ_ME_TO_RESTORE.txt', ext: 'txt', space: 't2', parentId: null, size: 268, content: 'ALL YOUR FILES HAVE BEEN ENCRYPTED.\n\nTo get them back, send payment to the address below within 48 hours.\n\n(This is a recovery drill created in WorkDrive. Nothing was actually encrypted.)' }), ownerId: actor, modifiedBy: actor };
        const journalEntries = [notes, arch, apiDoc].map((it) => ({ id: uid('j'), at, itemId: it.id, kind: 'change', actorId: actor, before: journalSnapshot(it) }))
          .concat([{ id: uid('j'), at, itemId: noteId, kind: 'create', actorId: actor, before: null }]);
        update((s) => {
          let ns = patchItems(s, {
            [notes.id]: enc(notes, { content: scramble(notes.content), size: (notes.content || '').length + 512 }),
            [arch.id]: enc(arch, { slides: [{ title: '█▓▒░ ENCRYPTED ░▒▓█', body: scramble('slides') }] }),
            [apiDoc.id]: { trashed: true, trashedAt: at, trashedBy: actor },
          });
          ns = { ...ns, items: { ...ns.items, [noteId]: ransom } };
          for (const [action, target] of [['File renamed', `${notes.name}.locked`], ['File renamed', `${arch.name}.locked`], ['File deleted', apiDoc.name], ['File uploaded', 'READ_ME_TO_RESTORE.txt']]) {
            ns = { ...ns, audit: [{ id: uid('a'), actorId: actor, action, target, details: 'Recovery drill', at, ip: '192.0.2.140', teamId: 't2' }, ...ns.audit] };
          }
          ns.notifications = [{ id: uid('n'), type: 'system', actorId: null, text: `Unusual activity in “${team.name}”: 3 files were renamed to .locked or deleted within a minute (recovery drill). You can restore the folder to a time before it happened.`, link: '/team-folders/t2?restore=1', at, read: false }, ...ns.notifications];
          return { ...ns, __journal: journalEntries };
        });
        return true;
      },

      // ---- Data loss prevention ----
      /** Mark one kind of finding on a file as a false positive (or undo that). */
      setDlpIgnore(id, detectorId, ignore, detectorName = detectorId) {
        update((s) => {
          const it = s.items[id];
          if (!it) return s;
          // Dismissals belong to the current version (older ones no longer apply).
          const version = it.version || 1;
          const cur = (it.dlpIgnoreOf ?? 1) === version ? it.dlpIgnore || [] : [];
          const next = ignore ? [...new Set([...cur, detectorId])] : cur.filter((x) => x !== detectorId);
          return log(patchItems(s, { [id]: { dlpIgnore: next, dlpIgnoreOf: version } }), ignore ? 'Sensitive data dismissed' : 'Sensitive data restored', it.name, `${detectorName}${ignore ? ' marked as not sensitive' : ' flagged again'}`, { itemId: id });
        });
      },

      // ---- Folder colours ----
      setFolderColor(ids, color) {
        update((s) => patchItems(s, Object.fromEntries(ids.filter((id) => s.items[id]?.type === 'folder').map((id) => [id, { color }]))));
      },

      // ---- Custom fields (data templates) ----
      /** Attach a data template with values to an item; templateId null removes it. */
      setMetadata(id, templateId, values = {}) {
        update((s) => {
          const it = s.items[id];
          if (!it || lockedByOther(s, it)) return s;
          const tpl = s.org.dataTemplates.find((t) => t.id === templateId);
          const meta = templateId ? { templateId, values } : null;
          return log(patchItems(s, { [id]: { meta } }), templateId ? 'Custom fields updated' : 'Custom fields removed', it.name, tpl?.name || '', { itemId: id });
        });
      },
      saveDataTemplate(tpl) {
        update((s) => {
          const exists = s.org.dataTemplates.some((t) => t.id === tpl.id);
          const list = exists ? s.org.dataTemplates.map((t) => (t.id === tpl.id ? tpl : t)) : [...s.org.dataTemplates, tpl];
          return log({ ...s, org: { ...s.org, dataTemplates: list } }, exists ? 'Data template updated' : 'Data template created', tpl.name, `${tpl.fields.length} fields`);
        });
      },
      deleteDataTemplate(id) {
        update((s) => {
          const tpl = s.org.dataTemplates.find((t) => t.id === id);
          // On a server, the server clears it from every item that uses it (see deleteLabel).
          const items = isServerMode() ? s.items : Object.fromEntries(Object.entries(s.items).map(([k, v]) => [k, v.meta?.templateId === id ? { ...v, meta: null } : v]));
          return log({ ...s, items, org: { ...s.org, dataTemplates: s.org.dataTemplates.filter((t) => t.id !== id) } }, 'Data template deleted', tpl?.name || id);
        });
      },

      // ---- Pins (per user) ----
      setPinned(id, on) {
        update((s) => {
          const cur = s.settings.pinned || [];
          const pinned = on ? (cur.includes(id) ? cur : [...cur, id]) : cur.filter((x) => x !== id);
          return { ...s, settings: { ...s.settings, pinned } };
        });
      },
      reorderPinned(pinned) {
        update((s) => ({ ...s, settings: { ...s.settings, pinned } }));
      },

      // ---- Shared links: access log ----
      /**
       * Record one visit to a shared link. event: viewed | downloaded | password-failed | blocked-expired | blocked-limit
       * who: { name, email } for signed-in visitors, null for anonymous ones. The browser never says the visitor's
       * address: on a server, the server records it (and a visitor id); in the browser-only app there is none.
       */
      logLinkAccess(id, { event, who = null, device = '', file = null, via = null }) {
        if (isServerMode()) {
          // The server records visits (with the visitor's real address) and counts downloads.
          const token = get().items[id]?.link?.token;
          if (token && event !== 'downloaded' && event !== 'password-failed') serverApi.logLink(token, { event, via }).catch(() => {});
          return;
        }
        update((s) => {
          const it = s.items[id];
          if (!it) return s;
          const vid = browserVisitorId();
          const entry = { id: uid('la'), at: Date.now(), event, who, device, ...(vid ? { vid } : {}), ...(file ? { file } : {}), ...(via ? { via } : {}) };
          const patch = { linkLog: [entry, ...(it.linkLog || [])].slice(0, 300) };
          if (event === 'downloaded' && it.link) patch.link = { ...it.link, downloads: (it.link.downloads || 0) + 1 };
          return patchItems(s, { [id]: patch });
        });
      },
      resetLinkDownloads(id) {
        update((s) => (s.items[id]?.link ? patchItems(s, { [id]: { link: { ...s.items[id].link, downloads: 0 } } }) : s));
      },
      clearLinkLog(id) {
        update((s) => patchItems(s, { [id]: { linkLog: [] } }));
      },

      // ---- File requests (upload-only links into a folder) ----
      createFileRequest({ folderId, space = null, title, message = '', expires = null, secretHash = null, secret = null, requireIdentity = true }) {
        // The id is the request's address and all an uploader needs: random and unguessable, like a share link's.
        const id = `fr_${newLinkToken()}`;
        update((s) => {
          const folder = folderId ? s.items[folderId] : null;
          // folderId null: uploads go to the top level of `space` (My Folders, or a team folder).
          const where = folderId ? { folderId, space: folder?.space || space || 'my' } : { folderId: null, space: space || 'my' };
          // secretHash: a hashSecret() digest. A plain `secret` still works but is hashed right after (see plainSecrets).
          const req = { id, ...where, title: title.trim(), message: message.trim(), createdBy: s.meId, createdAt: Date.now(), expires, secretHash: secretHash || null, ...(secret ? { secret } : {}), requireIdentity, enabled: true, uploads: [] };
          return log({ ...s, fileRequests: [req, ...(s.fileRequests || [])] }, 'File request created', folder?.name || requestTarget(s, req)?.name || '', req.title, folderId ? { itemId: folderId } : undefined);
        });
        return id;
      },
      updateFileRequest(id, patch) {
        update((s) => ({ ...s, fileRequests: s.fileRequests.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
      },
      deleteFileRequest(id) {
        update((s) => {
          const r = s.fileRequests.find((x) => x.id === id);
          return log({ ...s, fileRequests: s.fileRequests.filter((x) => x.id !== id) }, 'File request deleted', r?.title || id);
        });
      },
      /** An outside person uploaded files through a request: record it and notify the requester. */
      recordRequestUpload(id, { name, email, fileIds, fileNames }) {
        update((s) => {
          const r = s.fileRequests.find((x) => x.id === id);
          if (!r) return s;
          const upload = { id: uid('ru'), name: name || 'Anonymous', email: email || '', at: Date.now(), fileIds, fileNames };
          const who = name || email || 'Someone';
          const route = requestTarget(s, r)?.route || '/file-requests';
          // The notification is for the person who made the request (not whoever is signed in here).
          const ns = notify({
            ...s,
            fileRequests: s.fileRequests.map((x) => (x.id === id ? { ...x, uploads: [upload, ...x.uploads] } : x)),
          }, [{ id: uid('n'), type: 'upload', actorId: null, text: `${who} uploaded ${fileNames.length} file${fileNames.length === 1 ? '' : 's'} to your request "${r.title}"`, link: `${route}?highlight=${fileIds[0]}`, at: Date.now(), read: false }]);
          return log(ns, 'Files received via request', r.title, `${fileNames.length} file(s) from ${who}${email && name ? ` <${email}>` : ''}`, r.folderId ? { itemId: r.folderId } : undefined);
        });
      },

      // ---- Tasks on files ----
      createTask({ itemId, title, note = '', assigneeId, due = null, priority = 'normal' }) {
        const id = uid('tk');
        update((s) => {
          const it = s.items[itemId];
          const t = { id, itemId, title: title.trim(), note: note.trim(), assigneeId, createdBy: s.meId, createdAt: Date.now(), due, priority, status: 'open', completedAt: null, completedBy: null };
          const who = assigneeId === s.meId ? 'me' : s.users.find((u) => u.id === assigneeId)?.name;
          return log({ ...s, tasks: [t, ...(s.tasks || [])] }, 'Task assigned', it?.name || '', `"${t.title}" → ${who}`, { itemId, teamId: it?.space?.startsWith('t') ? it.space : undefined });
        });
        return id;
      },
      updateTask(id, patch) {
        update((s) => {
          const t0 = s.tasks.find((t) => t.id === id);
          const ns = { ...s, tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
          // Reassigned: recorded in the activity (the server tells the new assignee, see sideEffects in workspace.js).
          if (!t0 || !('assigneeId' in patch) || !patch.assigneeId || patch.assigneeId === t0.assigneeId) return ns;
          const it = s.items[t0.itemId];
          const title = patch.title ?? t0.title;
          const who = patch.assigneeId === s.meId ? 'me' : s.users.find((u) => u.id === patch.assigneeId)?.name;
          return log(ns, 'Task reassigned', it?.name || '', `"${title}" → ${who}`, { itemId: t0.itemId, teamId: it?.space?.startsWith('t') ? it.space : undefined });
        });
      },
      setTaskDone(id, done) {
        update((s) => {
          const t = s.tasks.find((x) => x.id === id);
          if (!t) return s;
          const it = s.items[t.itemId];
          const ns = { ...s, tasks: s.tasks.map((x) => (x.id === id ? { ...x, status: done ? 'done' : 'open', completedAt: done ? Date.now() : null, completedBy: done ? s.meId : null } : x)) };
          return log(ns, done ? 'Task completed' : 'Task reopened', it?.name || '', `"${t.title}"`, { itemId: t.itemId, teamId: it?.space?.startsWith('t') ? it.space : undefined });
        });
      },
      deleteTask(id) {
        update((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }));
      },

      // ---- Approvals ----
      requestApproval({ itemId, approverIds, mode = 'all', due = null, message = '', applyLabel = true }) {
        const id = uid('ap');
        update((s) => {
          const it = s.items[itemId];
          const a = {
            id, itemId, requestedBy: s.meId, requestedAt: Date.now(), due, message: message.trim(), mode, applyLabel,
            status: 'pending', decidedAt: null, version: it?.version || 1,
            approvers: approverIds.map((userId) => ({ userId, decision: 'pending', at: null, comment: '' })),
          };
          const names = approverIds.map((uid2) => s.users.find((u) => u.id === uid2)?.name).filter(Boolean).join(', ');
          return log({ ...s, approvals: [a, ...(s.approvals || [])] }, 'Approval requested', it?.name || '', `Sent to ${names} (${mode === 'all' ? 'everyone must approve' : 'any one approver'})`, { itemId, teamId: it?.space?.startsWith('t') ? it.space : undefined });
        });
        return id;
      },
      /** The signed-in user approves or rejects. Returns the approval's resulting status. */
      decideApproval(id, decision, comment = '') {
        const a0 = get().approvals.find((x) => x.id === id);
        if (!a0 || a0.status !== 'pending') return a0?.status;
        const approvers = a0.approvers.map((p) => (p.userId === get().meId && p.decision === 'pending' ? { ...p, decision, at: Date.now(), comment: comment.trim() } : p));
        const status = a0.mode === 'any'
          ? decision
          : approvers.some((p) => p.decision === 'rejected') ? 'rejected' : approvers.every((p) => p.decision === 'approved') ? 'approved' : 'pending';
        update((s) => {
          const it = s.items[a0.itemId];
          let ns = { ...s, approvals: s.approvals.map((x) => (x.id === id ? { ...x, approvers, status, decidedAt: status === 'pending' ? null : Date.now() } : x)) };
          // Final approval can tag the file with the organization's "Approved" label. With a server, the server does
          // that (server/lib/workspace.js, labelApproved): an approver may only be able to view the file.
          const approvedLabel = s.org.labels?.find((l) => l.id === 'lb-approved' || l.name.toLowerCase() === 'approved');
          if (!isServerMode() && status === 'approved' && a0.applyLabel && approvedLabel && it && !(it.labels || []).includes(approvedLabel.id)) {
            ns = patchItems(ns, { [it.id]: { labels: [...(it.labels || []), approvedLabel.id] } });
          }
          const teamId = it?.space?.startsWith('t') ? it.space : undefined;
          ns = log(ns, decision === 'approved' ? 'Approved' : 'Rejected', it?.name || '', comment.trim() ? `“${comment.trim()}”` : '', { itemId: a0.itemId, teamId });
          return status === 'pending' ? ns : log(ns, status === 'approved' ? 'Approval complete' : 'Approval rejected', it?.name || '', '', { itemId: a0.itemId, teamId });
        });
        return status;
      },
      cancelApproval(id) {
        update((s) => {
          const a = s.approvals.find((x) => x.id === id);
          const it = a && s.items[a.itemId];
          return log({ ...s, approvals: s.approvals.map((x) => (x.id === id ? { ...x, status: 'cancelled', decidedAt: Date.now() } : x)) }, 'Approval cancelled', it?.name || '', '', { itemId: a?.itemId });
        });
      },
      /**
       * The requester nudges the approvers who haven't answered. Recording when (remindedAt) is what makes the server
       * notify them (in WorkDrive, and by email when it's set up). Returns { sent: [userId…] } or { wait: ms } when a
       * reminder went out too recently.
       */
      remindApproval(id, now = Date.now()) {
        const a = get().approvals.find((x) => x.id === id);
        if (!a || a.status !== 'pending' || a.requestedBy !== get().meId) return { sent: [] };
        const pending = a.approvers.filter((p) => p.decision === 'pending').map((p) => p.userId);
        if (!pending.length) return { sent: [] };
        if (a.remindedAt && now - a.remindedAt < APPROVAL_REMIND_GAP) return { sent: [], wait: APPROVAL_REMIND_GAP - (now - a.remindedAt) };
        update((s) => {
          const it = s.items[a.itemId];
          const names = pending.map((u) => s.users.find((x) => x.id === u)?.name).filter(Boolean).join(', ');
          const ns = { ...s, approvals: s.approvals.map((x) => (x.id === id ? { ...x, remindedAt: now } : x)) };
          return log(ns, 'Approval reminder sent', it?.name || '', names, { itemId: a.itemId });
        });
        return { sent: pending };
      },

      // ---- Markup (annotation layer on PDFs and images; kept separate from the file's contents) ----
      saveAnnotations(id, list) {
        update((s) => {
          const it = s.items[id];
          if (!it) return s;
          const before = (it.annotations || []).length;
          const ns = patchItems(s, { [id]: { annotations: list, annotatedAt: Date.now(), annotatedBy: s.meId, annotatedVersion: it.version || 1 } });
          return log(ns, 'Markup saved', it.name, list.length ? `${list.length} mark${list.length === 1 ? '' : 's'}${before ? ` (was ${before})` : ''}` : 'All markup removed', { itemId: id, teamId: it.space?.startsWith('t') ? it.space : undefined });
        });
      },

      // ---- E-signature requests ----
      /** signers: [{ userId?, name, email }] in signing order; fields: [{ signerIndex, kind, page, x, y, w, h }]. */
      createSignRequest({ itemId, title, message = '', signers, fields, sequential = false, due = null }) {
        const id = uid('sr');
        const now = Date.now();
        update((s) => {
          const it = s.items[itemId];
          if (!it) return s;
          const list = signers.map((x, i) => ({
            id: uid('sg'), userId: x.userId || null, name: x.name.trim(), email: x.email.trim().toLowerCase(), order: i + 1, color: SIGNER_COLORS[i % SIGNER_COLORS.length],
            status: sequential && i > 0 ? 'waiting' : 'sent', sentAt: sequential && i > 0 ? null : now, viewedAt: null, signedAt: null, declinedAt: null, reason: '', device: '', ip: '',
          }));
          const r = {
            id, itemId, version: it.version || 1, title: title.trim() || `Please sign: ${it.name}`, message: message.trim(), createdBy: s.meId, createdAt: now, due, sequential,
            status: 'sent', completedAt: null, signedFileId: null,
            signers: list,
            fields: fields.map((f) => ({ id: uid('fd'), signerId: list[f.signerIndex].id, kind: f.kind, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, value: null })),
            events: [{ at: now, kind: 'created', by: s.meId, detail: `${list.length} signer${list.length === 1 ? '' : 's'}${sequential ? ', in order' : ''}` }],
          };
          return log({ ...s, signRequests: [r, ...(s.signRequests || [])] }, 'Signature requested', it.name, `To ${list.map((x) => x.name).join(', ')}`, { itemId, teamId: it.space?.startsWith('t') ? it.space : undefined });
        });
        return id;
      },

      /** A signer opened the document (first time only). */
      markSignViewed(reqId, signerId, { device = '', ip = '' } = {}) {
        update((s) => {
          const r = (s.signRequests || []).find((x) => x.id === reqId);
          const sg = r?.signers.find((x) => x.id === signerId);
          if (!r || !sg || sg.status !== 'sent' || !['sent', 'viewed'].includes(r.status)) return s;
          const addr = ip || sessionAddress(s);
          const signers = r.signers.map((x) => (x.id === signerId ? { ...x, status: 'viewed', viewedAt: Date.now(), device, ...(addr ? { ip: addr } : {}) } : x));
          const nr = { ...r, signers, status: computeStatus(signers, r.status), events: [...r.events, { at: Date.now(), kind: 'viewed', signerId }] };
          let ns = { ...s, signRequests: s.signRequests.map((x) => (x.id === reqId ? nr : x)) };
          if (r.createdBy === s.meId && sg.userId !== s.meId) {
            ns = notify(ns, [{ id: uid('n'), type: 'signature', actorId: sg.userId, text: `${sg.userId ? '' : `${sg.name} `}viewed "${s.items[r.itemId]?.name}" for signing`, link: '/signatures?tab=sent', at: Date.now(), read: false }]);
          }
          return log(ns, 'Signature request viewed', s.items[r.itemId]?.name || '', sg.name, { itemId: r.itemId, actorId: sg.userId });
        });
      },

      /** A signer completes their fields. values: { fieldId: value }. Returns the updated request. */
      completeSigner(reqId, signerId, values, { device = '', ip = '' } = {}) {
        const r = (get().signRequests || []).find((x) => x.id === reqId);
        const sg = r?.signers.find((x) => x.id === signerId);
        if (!r || !sg || !['sent', 'viewed'].includes(sg.status) || !['sent', 'viewed'].includes(r.status)) return null;
        if (r.due && r.due < Date.now()) return null; // expired
        const doc = get().items[r.itemId];
        if (!doc || isTrashedDeep(get().items, r.itemId)) return null;
        const now = Date.now();
        let signers = r.signers.map((x) => (x.id === signerId ? { ...x, status: 'signed', signedAt: now, viewedAt: x.viewedAt || now, device: device || x.device, ip: ip || sessionAddress(get()) || x.ip || '' } : x));
        const events = [...r.events, { at: now, kind: 'signed', signerId }];
        // Signing in order: hand over to the next person.
        if (r.sequential) {
          const next = [...signers].sort((a, b) => a.order - b.order).find((x) => x.status === 'waiting');
          if (next) { signers = signers.map((x) => (x.id === next.id ? { ...x, status: 'sent', sentAt: now } : x)); events.push({ at: now, kind: 'sent', signerId: next.id }); }
        }
        const status = computeStatus(signers, r.status);
        if (status === 'signed') events.push({ at: now, kind: 'completed' });
        const nr = {
          ...r, signers, status, events, completedAt: status === 'signed' ? now : null,
          fields: r.fields.map((f) => (f.signerId === signerId && values[f.id] !== undefined ? { ...f, value: values[f.id] } : f)),
        };
        update((s) => {
          const it = s.items[r.itemId];
          let ns = { ...s, signRequests: s.signRequests.map((x) => (x.id === reqId ? nr : x)) };
          const notes = [];
          if (r.createdBy === s.meId && sg.userId !== s.meId) notes.push(`${sg.userId ? '' : `${sg.name} `}signed "${it?.name}"`);
          if (status === 'signed' && r.createdBy === s.meId) notes.push(`Everyone has signed "${it?.name}". The signed copy is ready.`);
          const nextUp = r.sequential && signers.find((x) => x.status === 'sent' && x.userId === s.meId && x.id !== signerId);
          if (nextUp) notes.push(`It's your turn to sign "${it?.name}"`);
          ns = notify(ns, notes.map((text, i) => ({ id: uid('n'), type: 'signature', actorId: i === 0 && !text.startsWith('Everyone') && !text.startsWith("It's") ? sg.userId : null, text, link: '/signatures', at: now, read: false })));
          const teamId = it?.space?.startsWith('t') ? it.space : undefined;
          ns = log(ns, 'Document signed', it?.name || '', sg.name, { itemId: r.itemId, teamId, actorId: sg.userId });
          return status === 'signed' ? log(ns, 'Signature request completed', it?.name || '', `${signers.length} signer${signers.length === 1 ? '' : 's'}`, { itemId: r.itemId, teamId }) : ns;
        });
        return nr;
      },

      declineSigner(reqId, signerId, reason) {
        update((s) => {
          const r = (s.signRequests || []).find((x) => x.id === reqId);
          const sg = r?.signers.find((x) => x.id === signerId);
          if (!r || !sg || !['sent', 'viewed'].includes(r.status) || !['sent', 'viewed'].includes(sg.status)) return s;
          if (r.due && r.due < Date.now()) return s;
          const now = Date.now();
          const signers = r.signers.map((x) => (x.id === signerId ? { ...x, status: 'declined', declinedAt: now, reason: reason.trim(), viewedAt: x.viewedAt || now } : x));
          const nr = { ...r, signers, status: 'declined', events: [...r.events, { at: now, kind: 'declined', signerId, detail: reason.trim() }] };
          let ns = { ...s, signRequests: s.signRequests.map((x) => (x.id === reqId ? nr : x)) };
          if (r.createdBy === s.meId && sg.userId !== s.meId) {
            ns = notify(ns, [{ id: uid('n'), type: 'signature', actorId: sg.userId, text: `${sg.userId ? '' : `${sg.name} `}declined to sign "${s.items[r.itemId]?.name}": "${reason.trim()}"`, link: '/signatures?tab=closed', at: now, read: false }]);
          }
          return log(ns, 'Signature declined', s.items[r.itemId]?.name || '', `${sg.name}: “${reason.trim()}”`, { itemId: r.itemId, actorId: sg.userId });
        });
      },

      cancelSignRequest(reqId, reason = '') {
        update((s) => {
          const r = (s.signRequests || []).find((x) => x.id === reqId);
          if (!r || !['sent', 'viewed'].includes(r.status)) return s;
          const nr = { ...r, status: 'cancelled', events: [...r.events, { at: Date.now(), kind: 'cancelled', by: s.meId, detail: reason.trim() }] };
          return log({ ...s, signRequests: s.signRequests.map((x) => (x.id === reqId ? nr : x)) }, 'Signature request cancelled', s.items[r.itemId]?.name || '', reason.trim(), { itemId: r.itemId });
        });
      },

      remindSigners(reqId) {
        update((s) => {
          const r = (s.signRequests || []).find((x) => x.id === reqId);
          if (!r || !['sent', 'viewed'].includes(r.status) || (r.due && r.due < Date.now())) return s;
          const who = r.signers.filter((x) => x.status === 'sent' || x.status === 'viewed');
          const nr = { ...r, events: [...r.events, { at: Date.now(), kind: 'reminded', by: s.meId, detail: who.map((x) => x.name).join(', ') }] };
          return log({ ...s, signRequests: s.signRequests.map((x) => (x.id === reqId ? nr : x)) }, 'Signature reminder sent', s.items[r.itemId]?.name || '', who.map((x) => x.name).join(', '), { itemId: r.itemId });
        });
      },

      attachSignedCopy(reqId, fileId) {
        update((s) => ({ ...s, signRequests: (s.signRequests || []).map((x) => (x.id === reqId ? { ...x, signedFileId: fileId } : x)) }));
      },

      // ---- Activity feed ----
      markActivitySeen() {
        update((s) => ({ ...s, settings: { ...s.settings, activitySeenAt: Date.now() } }));
      },

      // ---- Teams ----
      createTeam({ name, description, members, color }) {
        const id = uid('t');
        update((s) => {
          const team = { id, name, description, color: color || '#1686D9', ownerId: s.meId, createdAt: Date.now(),
            // An admin's team folder gets 50 GB; one a member makes starts at 5 GB, as the server sets (an admin can raise it).
            quota: (isOrgAdmin(s) ? 50 : 5) * 1024 ** 3,
            members: [{ userId: s.meId, role: 'Admin' }, ...members.filter((m) => m.userId !== s.meId)] };
          return log({ ...s, teams: [...s.teams, team] }, 'Team folder created', name, `${team.members.length} members`, { teamId: id });
        });
        return id;
      },
      updateTeam(id, patch) {
        update((s) => {
          const t = s.teams.find((x) => x.id === id);
          let ns = { ...s, teams: s.teams.map((x) => (x.id === id ? { ...x, ...patch } : x)) };
          if (patch.name && patch.name !== t.name) ns = log(ns, 'Team folder renamed', patch.name, `from "${t.name}"`, { teamId: id });
          return ns;
        });
      },
      /**
       * Delete a team folder with everything in it. Refused up front: { ok: false, held } (a legal hold) or { ok: false,
       * locked, lockedBy } (files someone else has checked out; nothing is deleted). Otherwise { ok: true, saved }:
       * `saved` resolves to { ok: true } once it is gone, or { ok: false, reason, offline } when the server refused it
       * or couldn't be reached. On a server nothing changes here before it answers: the server deletes the team folder
       * and its files together, all or nothing (withItems), so a refused file never leaves the others deleted.
       */
      deleteTeam(id) {
        const snap = get();
        const block = teamDeleteBlock(snap, id);
        if (block.held) return { ok: false, held: block.held };
        if (block.locked) return { ok: false, locked: block.locked, lockedBy: block.lockedBy };
        const inTeam = Object.values(snap.items).filter((v) => v.space === id);
        const finish = () => {
          // Server mode: the server deleted the bytes (unregisterBlob only lets go of the copy here).
          for (const v of inTeam) { unregisterBlob(v.id); (v.versions || []).forEach((x) => unregisterBlob(versionKey(v.id, x.no))); }
          update((s) => {
            const items = Object.fromEntries(Object.entries(s.items).filter(([, v]) => v.space !== id));
            const name = s.teams.find((x) => x.id === id)?.name || snap.teams.find((x) => x.id === id)?.name || id;
            const ns = cancelRequestsFor({ ...s, items, teams: s.teams.filter((x) => x.id !== id) }, inTeam.map((v) => v.id), 'The team folder was deleted');
            return log(ns, 'Team folder deleted', name);
          });
        };
        if (!isServerMode()) { finish(); return { ok: true, saved: Promise.resolve({ ok: true }) }; }
        const saved = serverApi.ops([{ c: 'teams', id, op: 'del', withItems: true }]).then((r) => {
          takeChanges(normalizeChanges(r.changes)); // gone (accepted), or as it is (refused)
          const no = (r.rejected || [])[0];
          if (no) return { ok: false, reason: String(no.reason || '') };
          finish();
          return { ok: true };
        }, (e) => ({ ok: false, reason: e.serverMessage || e.message || '', offline: !e.status }));
        return { ok: true, saved };
      },
      addTeamMembers(id, members) {
        update((s) => {
          const t = s.teams.find((x) => x.id === id);
          const fresh = members.filter((m) => !t.members.find((x) => x.userId === m.userId));
          const ns = { ...s, teams: s.teams.map((x) => (x.id === id ? { ...x, members: [...x.members, ...fresh] } : x)) };
          return log(ns, 'Member added', t.name, fresh.map((m) => `${s.users.find((u) => u.id === m.userId)?.name} as ${m.role}`).join(', '), { teamId: id });
        });
      },
      removeTeamMember(id, userId) {
        update((s) => {
          const t = s.teams.find((x) => x.id === id);
          const ns = { ...s, teams: s.teams.map((x) => (x.id === id ? { ...x, members: x.members.filter((m) => m.userId !== userId) } : x)) };
          return log(ns, 'Member removed', t.name, s.users.find((u) => u.id === userId)?.name, { teamId: id });
        });
      },
      setTeamMemberRole(id, userId, role) {
        update((s) => {
          const t = s.teams.find((x) => x.id === id);
          const ns = { ...s, teams: s.teams.map((x) => (x.id === id ? { ...x, members: x.members.map((m) => (m.userId === userId ? { ...m, role } : m)) } : x)) };
          return log(ns, 'Permission changed', t.name, `${s.users.find((u) => u.id === userId)?.name} → ${role}`, { teamId: id });
        });
      },

      // ---- Users / org ----
      addUser(u) {
        // Server mode: accounts (with a password) are created by an admin, see serverApi.createUser.
        if (isServerMode()) throw new Error('Ask an admin to add this person in Admin Console → Users');
        const id = uid('u');
        const colors = ['#1686D9', '#D946EF', '#0EA5A4', '#EA7A1A', '#16A34A', '#6366F1', '#E5484D'];
        update((s) => log({ ...s, users: [...s.users, { id, status: 'invited', joined: Date.now(), color: colors[s.users.length % colors.length], title: '', dept: '', ...u }] }, 'User invited', u.name, `Role: ${u.role}`));
        return id;
      },
      updateUser(id, patch) {
        update((s) => {
          const ns = { ...s, users: s.users.map((u) => (u.id === id ? { ...u, ...patch } : u)) };
          return id === s.meId ? ns : log(ns, 'User updated', s.users.find((u) => u.id === id)?.name, Object.entries(patch).map(([k, v]) => `${k}: ${v}`).join(', '));
        });
      },
      removeUser(id) {
        update((s) => log({
          ...s,
          users: s.users.filter((u) => u.id !== id),
          teams: s.teams.map((t) => ({ ...t, members: t.members.filter((m) => m.userId !== id) })),
        }, 'User removed', s.users.find((u) => u.id === id)?.name));
      },
      /**
       * Offboard a departing user: hand their files, work and responsibilities to `newOwnerId`,
       * take away their access, and deactivate (or delete) the account. Returns what was done.
       */
      offboardUser(userId, opts = {}) {
        const o = { ...DEFAULT_OFFBOARD, ...opts };
        const s0 = get();
        const leaver = s0.users.find((u) => u.id === userId);
        const to = o.newOwnerId;
        // Never to an outside guest (audit 7 D1): they'd own the organization's files and become a team folder's Admin.
        if (!leaver || userId === s0.meId || (o.transferFiles && !to) || to === userId || (to && s0.users.find((u) => u.id === to)?.role === 'Guest')) return null;
        const folderId = uid('d'); // decided outside the reducer (StrictMode runs it twice)
        const now = Date.now();
        const run = (s) => {
          const items = { ...s.items };
          const r = { files: 0, folders: 0, movedToMe: 0, shares: 0, locks: 0, tasks: 0, approvals: 0, requested: 0, fileRequests: 0, teams: 0, promoted: [], sessions: 0, folderId: null };
          const patch = (id, p) => { items[id] = { ...items[id], ...p }; };

          if (o.transferFiles) {
            const owned = Object.values(s.items).filter((i) => i.ownerId === userId);
            const ownedIds = new Set(owned.map((i) => i.id));
            // Their own space (not team folders, not inside someone else's folder): what becomes the new owner's.
            // Only their own top-level items: a file they put inside someone else's folder stays there (ownership still moves).
            const personalTop = owned.filter((i) => i.space === 'user' && !i.parentId);
            void ownedIds;
            for (const it of owned) {
              patch(it.id, { ownerId: to, sharedWith: (it.sharedWith || []).filter((x) => x.userId !== to) });
              if (it.type === 'folder') r.folders++; else r.files++;
            }
            if (to === s.meId && personalTop.length) {
              // Into My Folders, under one folder so nothing gets mixed in with mine.
              const folder = newItem(s, { id: folderId, name: `Transferred from ${leaver.name}`, type: 'folder', space: 'my' });
              items[folder.id] = folder;
              r.folderId = folder.id;
              for (const top of personalTop) {
                // A fresh items object each time: `items` changes in place here, and uniqueName may cache per object.
                patch(top.id, { parentId: folder.id, space: 'my', name: uniqueName({ ...s, items: { ...items } }, top.name, folder.id, 'my', top.id) });
                for (const d of descendantIds(s.items, top.id)) patch(d, { space: 'my', ownerId: s.meId, sharedWith: (items[d].sharedWith || []).filter((x) => x.userId !== s.meId) });
                r.movedToMe++;
              }
            }
          }
          // revokedOnServer: the server already took them off every item and released their locks (an admin's browser
          // only has what the admin can open, and may change sharing only on items they manage).
          if ((o.removeShares || o.account === 'delete') && !o.revokedOnServer) {
            for (const it of Object.values(items)) {
              if ((it.sharedWith || []).some((x) => x.userId === userId)) { patch(it.id, { sharedWith: it.sharedWith.filter((x) => x.userId !== userId) }); r.shares++; }
            }
          }
          if (o.releaseLocks && !o.revokedOnServer) {
            for (const it of Object.values(items)) if (it.lock?.by === userId) { patch(it.id, { lock: null }); r.locks++; }
          }

          let tasks = s.tasks || [];
          if (o.reassignTasks && to) {
            tasks = tasks.map((t) => (t.assigneeId === userId && t.status === 'open' ? (r.tasks++, { ...t, assigneeId: to }) : t));
          }
          let approvals = s.approvals || [];
          if (o.replaceApprover && to) {
            approvals = approvals.map((a) => {
              if (a.status !== 'pending' || !a.approvers.some((p) => p.userId === userId && p.decision === 'pending')) return a;
              r.approvals++;
              const already = a.approvers.some((p) => p.userId === to) || a.requestedBy === to;
              const approvers = already ? a.approvers.filter((p) => p.userId !== userId) : a.approvers.map((p) => (p.userId === userId ? { ...p, userId: to } : p));
              return approvers.length ? { ...a, approvers } : { ...a, approvers, status: 'cancelled', decidedAt: now };
            });
          }
          if (o.handoverApprovals && to) {
            approvals = approvals.map((a) => {
              if (a.status !== 'pending' || a.requestedBy !== userId) return a;
              r.requested++;
              const approvers = a.approvers.filter((p) => p.userId !== to); // can't approve your own request
              return approvers.length ? { ...a, requestedBy: to, approvers } : { ...a, requestedBy: to, approvers: a.approvers, status: 'cancelled', decidedAt: now };
            });
          }
          let fileRequests = s.fileRequests || [];
          if (o.transferRequests && to) {
            fileRequests = fileRequests.map((fr) => (fr.createdBy === userId ? (r.fileRequests++, { ...fr, createdBy: to }) : fr));
          }

          let teams = s.teams;
          if (o.leaveTeams || o.account === 'delete') {
            teams = s.teams.map((t) => {
              const m = t.members.find((x) => x.userId === userId);
              if (!m) return t;
              r.teams++;
              let members = t.members.filter((x) => x.userId !== userId);
              // Never leave a team folder without an Admin.
              if (m.role === 'Admin' && !members.some((x) => x.role === 'Admin') && to) {
                members = members.some((x) => x.userId === to) ? members.map((x) => (x.userId === to ? { ...x, role: 'Admin' } : x)) : [...members, { userId: to, role: 'Admin' }];
                r.promoted.push(t.name);
              }
              return { ...t, members };
            });
          }

          const leaving = o.account !== 'keep';
          const sessions = (s.sessions || []).map((x) => (leaving && x.userId === userId && !x.endedAt ? (r.sessions++, { ...x, endedAt: now, endedBy: s.meId }) : x));
          const users = o.account === 'delete'
            ? s.users.filter((u) => u.id !== userId)
            : s.users.map((u) => (u.id === userId && leaving ? { ...u, status: 'disabled', offboardedAt: now, offboardedTo: to || null } : u));

          const toName = s.users.find((u) => u.id === to)?.name;
          const parts = [
            to && `to ${toName}`,
            (r.files || r.folders) && `${r.files} file(s), ${r.folders} folder(s)`,
            r.tasks && `${r.tasks} task(s)`, r.approvals && `${r.approvals} approval(s) to review`, r.requested && `${r.requested} approval request(s)`,
            r.fileRequests && `${r.fileRequests} file request(s)`, r.locks && `${r.locks} lock(s) released`, r.shares && `${r.shares} share(s) removed`,
            r.teams && `left ${r.teams} team folder(s)`, r.promoted.length && `${toName} now Admin of ${r.promoted.join(', ')}`,
            r.sessions && `${r.sessions} session(s) signed out`, o.account === 'delete' ? 'account deleted' : o.account === 'deactivate' ? 'account deactivated' : 'account kept active',
          ].filter(Boolean);
          return { r, ns: log({ ...s, items, tasks, approvals, fileRequests, teams, sessions, users }, 'User offboarded', leaver.name, parts.join(' · ')) };
        };
        const { r } = run(s0); // what will happen, for the caller
        update((s) => run(s).ns);
        return r;
      },
      updateOrg(patch) {
        update((s) => log({ ...s, org: { ...s.org, ...patch, policies: { ...s.org.policies, ...(patch.policies || {}) } } }, 'Organization settings updated', s.org.name, Object.keys(patch.policies || patch).join(', ')));
      },

      // ---- Notifications ----
      markNotification(id, read = true) {
        update((s) => ({ ...s, notifications: s.notifications.map((n) => (n.id === id ? { ...n, read } : n)) }));
      },
      markAllNotificationsRead() {
        update((s) => ({ ...s, notifications: s.notifications.map((n) => ({ ...n, read: true })) }));
      },
      clearNotifications() {
        update((s) => ({ ...s, notifications: [] }));
      },
      removeNotification(id) {
        update((s) => ({ ...s, notifications: s.notifications.filter((n) => n.id !== id) }));
      },
      /**
       * Add a notification for the signed-in person. n.to: who it's for (default: the signed-in person).
       * Server mode: the server stores every notification made here as the signed-in person's own, so ones meant
       * for someone else (n.to), or about something the signed-in person just did (actorId = them, e.g. "added
       * X to a team"), are not made here; the server sends those to the right people itself.
       */
      pushNotification({ to, ...n }) {
        if (isServerMode() && ((to && to !== get().meId) || (n.actorId && n.actorId === get().meId))) return;
        update((s) => (wantsNotification(s, n) ? { ...s, notifications: withNotification(s.notifications, { id: uid('n'), at: Date.now(), read: false, actorId: null, ...n }, isServerMode()) } : s));
      },
      /** A teammate does something on the workspace (comment, share, upload, task) and you're notified. */
      simulateActivity() {
        if (isServerMode()) return; // demo only: real teammates are real on the server
        update((s) => {
          if (s.signedOut) return s;
          const r = simulateEvent(s);
          if (!r) return s;
          const n = { id: uid('n'), at: Date.now(), read: false, actorId: null, ...r.notification };
          return wantsNotification(r.state, n) ? { ...r.state, notifications: withNotification(r.state.notifications, n, false) } : r.state;
        });
      },

      // ---- Settings / misc ----
      updateSettings(patch) {
        update((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
      },
      addRecentSearch(q) {
        const v = q.trim();
        if (!v) return;
        update((s) => ({ ...s, recentSearches: [v, ...s.recentSearches.filter((x) => x.toLowerCase() !== v.toLowerCase())].slice(0, 8) }));
      },
      removeRecentSearch(q) {
        update((s) => ({ ...s, recentSearches: s.recentSearches.filter((x) => x !== q) }));
      },
      clearRecentSearches() {
        update((s) => ({ ...s, recentSearches: [] }));
      },
      logEvent(action, target, details, extra) {
        update((s) => log(s, action, target, details, extra));
      },
      setSignedOut(v) {
        update((s) => ({ ...s, signedOut: v }));
      },
      /** Server mode: signed in (LoginView got { user, sessionId }); load the workspace. */
      async serverSignIn({ sessionId, remember = true }) {
        rememberSessionId(sessionId, remember);
        clearUserSignOut(); // signed in: a later signed-out visit keeps its page in ?next= again
        try { sessionStorage.setItem(SESSION_KEY, '1'); sessionStorage.removeItem(SIGNOUT_REASON_KEY); } catch { /* storage unavailable */ }
        const d = await serverApi.state();
        const next = fromServer(d.state, d.me);
        baseRef.current = next;
        setState(next);
      },
      /** Server mode: open a share link (token). Resolves to { itemId, allowed, dlpBlocked } or null when the link doesn’t work. */
      async openLink(token) {
        // A brief network problem (or a server restarting) must not make a working link look broken: try again
        // a few times, waiting longer each time. A real "no" from the server (404, 403, ...) is final.
        for (let attempt = 0; ; attempt++) {
          try {
            const r = await serverApi.openLink(token); // eslint-disable-line no-await-in-loop
            lastLink.current = { ...r, token };
            mergeLink(lastLink.current);
            return { itemId: r.itemId, allowed: r.allowed, dlpBlocked: !!r.dlpBlocked };
          } catch (e) {
            const transient = !e?.status || e.status >= 500 || e.status === 429 || e.status === 408;
            if (!transient || attempt >= LINK_RETRIES.length) return null;
            await new Promise((res) => setTimeout(res, LINK_RETRIES[attempt])); // eslint-disable-line no-await-in-loop
          }
        }
      },
      /** Server mode: try a share-link password. Resolves to '' when right, otherwise the error to show. */
      async unlockLink(token, password) {
        try { await serverApi.unlockLink(token, password); } catch (e) { return e.message || tr('That password is not correct.'); }
        await o.openLink(token);
        return '';
      },
      /** Server mode: record a download through a link (the server counts it and enforces the limit). '' = go ahead. */
      async linkDownload(token, fileId, via = null) {
        try { await serverApi.logLink(token, { event: 'downloaded', fileId, via }); return ''; } catch (e) { return e.message || tr('This file can’t be downloaded right now.'); }
      },
      signIn({ remember = true } = {}) {
        clearUserSignOut(); // signed in: a later signed-out visit keeps its page in ?next= again
        try { sessionStorage.setItem(SESSION_KEY, '1'); sessionStorage.removeItem(SIGNOUT_REASON_KEY); } catch { /* storage unavailable */ }
        const ss = newSession(get().meId); // decided outside the reducer (it may run twice in development)
        rememberSessionId(ss.id, remember);
        update((s) => log({ ...s, signedOut: false, tabSignedOut: undefined, remember, sessions: [ss, ...(s.sessions || [])] }, 'Signed in', s.users.find((u) => u.id === s.meId)?.email, `${ss.device} · ${remember ? 'Kept signed in' : 'This session only'}`));
      },
      /** reason: '' (user clicked Sign out) | 'idle' | 'revoked' — shown on the sign-in page. */
      signOut(reason = '') {
        if (!reason) markUserSignOut(); // clicked Sign out: the sign-in page doesn't keep this user's page in ?next=
        if (isServerMode()) {
          // Send any unsaved change first, then end the session on the server.
          const base = baseRef.current; const cur = get();
          const ops = base && !cur.signedOut ? diffState(base, cur, cur.meId) : [];
          const sendAll = async (left) => {
            while (left.length) {
              const batch = nextBatch(left);
              await serverApi.ops(batch); // eslint-disable-line no-await-in-loop
              const done = new Set(batch);
              left = left.filter((op) => !done.has(op)); // eslint-disable-line no-param-reassign
            }
          };
          // Sent: nothing to keep. Not sent (offline): the record stays and goes out after their next sign-in here.
          sendAll(ops).then(() => savePending(cur.meId, []), () => {}).then(() => serverApi.logout()).catch(() => {});
          endLocal(reason);
          return;
        }
        const sid = currentSessionId();
        try { sessionStorage.removeItem(SESSION_KEY); if (reason) sessionStorage.setItem(SIGNOUT_REASON_KEY, reason); } catch { /* storage unavailable */ }
        rememberSessionId(null);
        update((s) => log({
          ...s,
          signedOut: true,
          sessions: (s.sessions || []).map((x) => (x.id === sid && !x.endedAt ? { ...x, endedAt: Date.now(), endedBy: s.meId } : x)),
        }, 'Signed out', s.users.find((u) => u.id === s.meId)?.email, reason === 'idle' ? 'Session timed out (inactive)' : reason === 'revoked' ? 'Session was ended from another device' : ''));
      },
      ancestorsOf(id) {
        return ancestors(get().items, id);
      },
    };
    contentLoader.load = (id) => o.ensureContent(id); // for withContent() outside components
    return o;
  }, [update, endLocal, takeChanges]); // eslint-disable-line react-hooks/exhaustive-deps -- log/notify only use constants of this provider

  // Trash retention runs on start-up and every 30 minutes while the app is open.
  useEffect(() => {
    const run = () => { if (!stateRef.current.signedOut) api.runRetention(); };
    const first = setTimeout(run, 1500);
    const every = setInterval(run, 30 * 60 * 1000);
    return () => { clearTimeout(first); clearInterval(every); };
  }, [api]);

  // Keep this browser's session record in step: create it if missing; sign out if it was ended elsewhere.
  const mySession = !state.signedOut ? (state.sessions || []).find((x) => x.id === currentSessionId()) : null;
  const revokedRef = useRef(null);
  useEffect(() => {
    if (state.signedOut) return;
    if (!mySession) api.ensureCurrentSession();
    else if (mySession.endedAt && revokedRef.current !== mySession.id) { revokedRef.current = mySession.id; api.signOut('revoked'); }
  }, [state.signedOut, mySession, api]);

  const shownError = persistError || blobError || syncError;
  const value = useMemo(() => ({ state, api, persistError: shownError, blobsVersion, conflicts }), [state, api, shownError, blobsVersion, conflicts]);
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}

export function useDrive() {
  const ctx = useContext(StoreCtx);
  if (!ctx) throw new Error('useDrive must be used inside DriveStoreProvider');
  return ctx;
}

export const useMe = () => {
  const { state } = useDrive();
  return state.users.find((u) => u.id === state.meId);
};

/**
 * A version with its contents: on a server they're kept apart from the file (they'd make every file huge) and
 * fetched here when a version is previewed, downloaded, compared or restored. Other versions are returned as they are.
 */
export async function withVersionContent(itemId, v) {
  if (!v?.stored || !isServerMode()) return v;
  const c = await serverApi.versionContent(itemId, v.id);
  return { ...v, ...(c || {}) };
}

/* ---- Large files' contents, loaded when needed (the server sends them on request: see lazyOf on the server) ---- */
export const CONTENT_FIELDS = ['html', 'book', 'deck', 'dataUrl', 'content', 'sheet', 'slides'];
const contentLoads = new Map(); // id -> promise
/** True when this file came without its contents and they haven't been loaded yet. */
// (A version shown as a file — id "<file>@v<n>" — carries its own contents, whatever its file's marker says.)
export const needsContent = (it) => !!(it && it._lazy && it._loaded !== it._lazy.sig && !String(it.id).includes('@'));
/** Why loading contents failed, for a message (the server's own reason when there is one: already translated). */
const loadError = (e) => e?.message || 'The file’s contents couldn’t be loaded';
/** Approvers are reminded at most this often (the server refuses reminders closer together). */
export const APPROVAL_REMIND_GAP = 10 * 60000;
/**
 * The file as the server now describes it (next), keeping contents loaded earlier (prev) while the marker still
 * matches; dropping them when the contents changed (they'd be out of date).
 */
function keepLoaded(prev, next) {
  if (!next || !next._lazy) return next;
  if (next._loaded === next._lazy.sig) return next;
  const left = next._lazy.fields || CONTENT_FIELDS; // what the server left out of this file
  if (prev && prev._loaded && prev._loaded === next._lazy.sig) {
    const o = { ...next };
    for (const f of left) if (prev[f] !== undefined) o[f] = prev[f];
    o._loaded = prev._loaded;
    return o;
  }
  if (next._loaded || left.some((f) => next[f] !== undefined)) {
    const o = { ...next };
    for (const f of left) delete o[f];
    delete o._loaded;
    return o;
  }
  return next;
}
function keepLoadedAll(prevItems = {}, nextItems = {}, ids = null) {
  let out = nextItems;
  for (const id of ids || Object.keys(nextItems)) {
    const n = nextItems[id];
    const k = keepLoaded(prevItems[id], n);
    if (k !== n) { if (out === nextItems) out = { ...nextItems }; out[id] = k; }
  }
  return out;
}
/** Set by the store: load a file's contents (for code outside React components). */
export const contentLoader = { load: null };
/** The file with its contents (loads them first when it came without). */
export async function withContent(item) {
  if (!needsContent(item) || !contentLoader.load) return item;
  return contentLoader.load(item.id);
}
