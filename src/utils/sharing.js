// Helpers for shared links and file requests.
import { hasSecret } from '../data/storage/secrets.js';

/** Effective state of an item's shared link at this moment. */
/**
 * reason when not ok: 'off' | 'public-off' (admin turned off public links) | 'expired'
 * | 'needs-password' (policy requires a password on public links and none is set yet).
 */
export function linkStatus(state, item, now = Date.now()) {
  const link = item?.link;
  if (!link?.enabled) return { ok: false, reason: 'off' };
  const policies = state.org.policies;
  const isPublic = link.access === 'anyone';
  if (isPublic && !policies.publicLinks) return { ok: false, reason: 'public-off', link };
  if (link.expires && link.expires < now) return { ok: false, reason: 'expired', link };
  const pwdPolicy = isPublic && !!policies.linkPasswordRequired;
  if (pwdPolicy && !hasSecret(link)) return { ok: false, reason: 'needs-password', link };
  const limitReached = !!link.maxDownloads && (link.downloads || 0) >= link.maxDownloads;
  const remaining = link.maxDownloads ? Math.max(0, link.maxDownloads - (link.downloads || 0)) : null;
  const watermark = !!link.watermark || (isPublic && !!policies.watermarkPublicLinks);
  const canDownload = link.allowDownload !== false && !limitReached && !(policies.downloadRestriction && link.role === 'viewer');
  // Visitors must enter the password when one is set (always, for public links under the password policy).
  const passwordProtected = hasSecret(link) && (!!link.password || pwdPolicy);
  return { ok: true, link, limitReached, remaining, watermark, canDownload, passwordProtected };
}

/** 'active' | 'expired' | 'closed'. Pass `state` so an admin turning off file requests closes every link. */
export function requestStatus(req, now = Date.now(), state = null) {
  if (!req.enabled) return 'closed';
  if (state && state.org?.policies && state.org.policies.fileRequests === false) return 'closed';
  if (req.expires && req.expires < now) return 'expired';
  return 'active';
}

export const requestUrl = (id) => `${window.location.origin}/request/${id}`;
/** Address of an item's share link: its random token (older demo links used the item id). */
export const linkPath = (item) => `/link/${item?.link?.token || item?.id}`;
/** Full URL of an item's share link (by its token: the server only opens links by token, never by item id). */
export const linkUrl = (item) => `${window.location.origin}${linkPath(item)}`;

/** Random, unguessable id for a share link's address (/link/<token>). */
export function newLinkToken() {
  const b = crypto.getRandomValues(new Uint8Array(18));
  let bin = '';
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/** The link with its address token: the one it has, or a new one (made before the link is turned on, so the URL is known). */
export const withLinkToken = (link, make = newLinkToken) => ({ ...link, token: link?.token || make() });

/** "Chrome on Windows"-style label for the current browser. */
export function deviceLabel(ua = navigator.userAgent) {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Unknown OS';
  return `${browser} on ${os}`;
}

/**
 * A random id for this browser, so a link's activity can count visitors when there is no server (in the browser-only
 * app). It is not an address: only a server sees a visitor's real IP address, and records it itself.
 */
export function browserVisitorId() {
  try {
    let v = localStorage.getItem('workvault-drive:visitor');
    if (!v) { v = newLinkToken().slice(0, 12); localStorage.setItem('workvault-drive:visitor', v); }
    return v;
  } catch { return ''; }
}

/**
 * A link-activity address as shown: older versions of the browser-only app made up an address in 198.51.100.0/24
 * (a range set aside for documentation, never a real visitor) for each browser session; those aren't shown.
 */
export const shownIp = (ip) => (typeof ip === 'string' && ip && !/^198\.51\.100\.\d+$/.test(ip) ? ip : '');

export const LINK_EVENTS = {
  viewed: { label: 'Viewed', tone: 'blue' },
  downloaded: { label: 'Downloaded', tone: 'green' },
  'password-failed': { label: 'Wrong password', tone: 'amber' },
  'blocked-expired': { label: 'Blocked · link expired', tone: 'gray' },
  'blocked-limit': { label: 'Blocked · download limit', tone: 'gray' },
  'blocked-dlp': { label: 'Blocked · sensitive data policy', tone: 'amber' },
  'password-limit': { label: 'Blocked · too many wrong passwords', tone: 'amber' },
};
