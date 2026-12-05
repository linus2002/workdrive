/**
 * Keeping the workspace's growing lists (activity log, change journal, notifications) to a size.
 *
 * Browser mode: everything is saved in localStorage, so the lists are cut to a size here.
 * Server mode: these lists belong to the server, which keeps them to its own limits. The browser must never
 * shorten them: every entry it drops would be sent to the server as a deletion (src/data/sync/core.js
 * diffState), erasing activity history and other people's records. So in server mode nothing is cut here.
 */
export const AUDIT_MAX = 500;
export const NOTIF_MAX = 200;
export const JOURNAL_MAX = 5000;
export const JOURNAL_DAYS = 180;

/** Activity entry added in front of the log. `server`: don't cut the list (see above). */
export function withAudit(list, entry, server) {
  const next = [entry, ...(list || [])];
  return server ? next : next.slice(0, AUDIT_MAX);
}

/** Notification added in front of the list. */
export function withNotification(list, n, server) {
  const next = [n, ...(list || [])];
  return server ? next : next.slice(0, NOTIF_MAX);
}

/** Journal entries appended (oldest first); in browser mode entries past the retention window are let go. */
export function withJournal(list, entries, server, now = Date.now()) {
  const next = [...(list || []), ...entries];
  if (server) return next;
  const cutoff = now - JOURNAL_DAYS * 86400000;
  return next.filter((e) => e.at >= cutoff).slice(-JOURNAL_MAX);
}
