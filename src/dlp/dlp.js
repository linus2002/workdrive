// Data loss prevention: find sensitive data in a file's indexed text and decide whether a share may go ahead.
// Detection is pattern-based with validation (Luhn, IBAN checksum, format rules) to keep false positives down.
import { getEntry, indexedCurrent } from '../search/searchIndex';
import { descendantIds, effectiveShares, ancestors, ownsToManage } from '../store/selectors';
import { t } from '../i18n';

import { SEVERITY, DETECTORS, scanText } from './detect.js';

export { SEVERITY, DETECTORS, scanText };

export const detectorById = Object.fromEntries(DETECTORS.map((d) => [d.id, d]));

// "2 payment card numbers": one whole plural message per detector, so each language can phrase the count.
const COUNT_KEYS = {
  card: '{n, plural, one {# payment card number} other {# payment card numbers}}',
  iban: '{n, plural, one {# IBAN} other {# IBANs}}',
  bank: '{n, plural, one {# bank account number} other {# bank account numbers}}',
  ph_tin: '{n, plural, one {# TIN} other {# TINs}}',
  ph_sss: '{n, plural, one {# SSS number} other {# SSS numbers}}',
  us_ssn: '{n, plural, one {# US SSN} other {# US SSNs}}',
  secret: '{n, plural, one {# password or API key} other {# passwords or API keys}}',
  emails: '{n, plural, one {# email address} other {# email addresses}}',
  phones: '{n, plural, one {# phone number} other {# phone numbers}}',
};
/** Translated "<count> <what>" for one detector's findings. */
export const findingLabel = (id, n) => (COUNT_KEYS[id] ? t(COUNT_KEYS[id], { n }) : `${n} ${n === 1 ? detectorById[id]?.one : detectorById[id]?.many}`);
/** Translated detector / severity names (the constants above stay English: they're also written to the audit log). */
export const detectorName = (id) => (detectorById[id] ? t(detectorById[id].name) : id);
export const severityLabel = (sev) => t(SEVERITY[sev].label);

// Findings depend on the indexed text and the policy; cache per item so lists stay fast.
const cache = new Map(); // id -> { key, findings }

/**
 * Detectors marked "not sensitive" for this file. A dismissal covers the version it was made on only:
 * new content (an edit, an upload) is checked again.
 */
export const dismissedFor = (item) => ((item?.dlpIgnoreOf ?? 1) === (item?.version || 1) ? item?.dlpIgnore || [] : []);

/** Who may mark a finding "not sensitive": admins always; owners and managers unless the policy blocks sharing. */
export const canDismissFindings = (state, item, me, access) => me?.role === 'Admin'
  || (state.org.policies.dlp?.action !== 'block' && (['owner', 'admin', 'organizer'].includes(access) || ownsToManage(state, item)));

/** Sensitive-data findings for a file (from its indexed text), minus ones marked "not sensitive". */
export function findingsFor(state, item) {
  const policy = state.org.policies.dlp;
  if (!policy?.enabled || item?.type !== 'file') return [];
  const entry = getEntry(item.id);
  if (!entry?.text) return [];
  const ignore = dismissedFor(item);
  const key = `${entry.key}|${entry.at}|${JSON.stringify(policy.detectors || {})}|${ignore.join(',')}`;
  const hit = cache.get(item.id);
  if (hit?.key === key) return hit.findings;
  const findings = scanText(entry.text, policy.detectors).filter((f) => !ignore.includes(f.id));
  cache.set(item.id, { key, findings });
  return findings;
}

export const topSeverity = (findings) => findings.reduce((best, f) => (!best || SEVERITY[f.severity].rank > SEVERITY[best].rank ? f.severity : best), null);
const atLeast = (sev, min) => !!sev && SEVERITY[sev].rank >= SEVERITY[min || 'medium'].rank;

/** Files whose sensitive data a share of `item` would expose (the file itself, or a folder's contents). */
export function sensitiveWithin(state, item) {
  if (!item) return [];
  const ids = item.type === 'folder' ? descendantIds(state.items, item.id) : [item.id];
  const min = state.org.policies.dlp?.minSeverity;
  return ids.map((id) => state.items[id]).filter((i) => i && !i.trashed && i.type === 'file')
    .map((i) => ({ item: i, findings: findingsFor(state, i) }))
    .filter((x) => atLeast(topSeverity(x.findings), min));
}

const domainOf = (email) => (email || '').split('@')[1]?.toLowerCase() || '';
export const isExternalUser = (state, user) => !!user && domainOf(user.email) !== state.org.domain.toLowerCase();

const publicLinkOn = (link) => !!(link?.enabled && link.access === 'anyone' && !(link.expires && link.expires < Date.now()));

/**
 * How a file/folder is exposed outside the organization right now (a public link on a parent folder counts).
 * linkSources: the items whose "anyone with the link" share exposes it — itself and/or folders above it. Limiting the
 * item's own link leaves it public while a folder above still has one.
 */
export function exposureOf(state, item) {
  const linkSources = [item, ...ancestors(state.items, item.id)].filter((a) => a && publicLinkOn(a.link));
  const external = effectiveShares(state.items, item.id).map((s) => state.users.find((u) => u.id === s.userId)).filter((u) => isExternalUser(state, u));
  return { publicLink: linkSources.length > 0, linkSources, external };
}

/**
 * Limit the public links in `sources` (from exposureOf) to the organization, as far as `canLimit(source)` allows.
 * Returns { limited, left }: the items whose link was limited, and those still public (no permission), so the caller
 * never says "limited" while the file is still exposed.
 */
export function limitPublicLinks(api, sources, canLimit = () => true) {
  const limited = []; const left = [];
  for (const s of sources) {
    if (canLimit(s) && api.setLink(s.id, { ...s.link, access: 'org' }) !== false) limited.push(s); else left.push(s);
  }
  return { limited, left };
}

/**
 * Under a "block" policy for public links: is any file this share would expose not yet scanned in its current
 * version (new upload, just edited)? Until it is, treat it as possibly sensitive instead of letting it through.
 */
export function scanPending(state, item) {
  const p = state.org.policies.dlp;
  if (!item || !p?.enabled || p.action !== 'block' || !p.publicLinks) return false;
  const ids = item.type === 'folder' ? descendantIds(state.items, item.id) : [item.id];
  // A scan that failed (e.g. offline, so OCR couldn't load) found nothing, but that doesn't make the file clean.
  return ids.map((id) => state.items[id]).some((f) => {
    if (!f || f.type !== 'file' || f.trashed) return false;
    const e = getEntry(f.id);
    return !indexedCurrent(e, f) || e.source === 'error';
  });
}

/** Like checkShare, for everything in a team folder (adding a member gives access to all of it). */
export function checkSpaceShare(state, space, kind) {
  const p = state.org.policies.dlp;
  if (!p?.enabled || p.action === 'monitor') return { decision: 'allow', files: [] };
  if ((kind === 'public' && !p.publicLinks) || (kind === 'external' && !p.external)) return { decision: 'allow', files: [] };
  const roots = Object.values(state.items).filter((i) => i.space === space && !i.parentId && !i.trashed);
  const files = roots.flatMap((r) => sensitiveWithin(state, r));
  if (!files.length) return { decision: 'allow', files };
  return { decision: p.action === 'block' ? 'block' : 'warn', files };
}

/**
 * Policy decision for a share. kind: 'public' (anyone-with-link) | 'external' (people outside the domain).
 * Returns { decision: 'allow' | 'warn' | 'block', files: [{ item, findings }] }.
 */
export function checkShare(state, item, kind) {
  const p = state.org.policies.dlp;
  if (!p?.enabled || p.action === 'monitor') return { decision: 'allow', files: [] };
  if ((kind === 'public' && !p.publicLinks) || (kind === 'external' && !p.external)) return { decision: 'allow', files: [] };
  const files = sensitiveWithin(state, item);
  if (!files.length) return { decision: 'allow', files };
  return { decision: p.action === 'block' ? 'block' : 'warn', files };
}

/** One-line summary like "2 payment card numbers, 1 IBAN". */
export function summarize(findings, max = 3) {
  const parts = findings.slice(0, max).map((f) => findingLabel(f.id, f.count));
  return parts.join(', ') + (findings.length > max ? ` ${t('+{n} more', { n: findings.length - max })}` : '');
}

export const DEFAULT_DLP = {
  enabled: true, action: 'warn', minSeverity: 'medium', publicLinks: true, external: true,
  detectors: Object.fromEntries(DETECTORS.map((d) => [d.id, true])),
};
