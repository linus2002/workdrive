// Helpers for tasks, approvals and the activity feed.
// Labels in the constants below (PRIORITY, APPROVAL_STATUS, ACTIVITY_CATEGORIES) stay English: translate with t() where shown.
import { isTrashedDeep, accessOf } from '../store/selectors';
import { t as tr, currentLocale } from '../i18n';

const DAY = 86400000;
const startOfDay = (t = Date.now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "Overdue · 2 days", "Due today", "Due tomorrow", "Due Fri, Nov 28" with a tone for styling. */
export function dueInfo(due, now = Date.now()) {
  if (!due) return null;
  const days = Math.round((startOfDay(due) - startOfDay(now)) / DAY);
  if (days < 0) return { tone: 'overdue', label: tr('{n, plural, one {Overdue · # day} other {Overdue · # days}}', { n: -days }) };
  if (days === 0) return { tone: 'today', label: tr('Due today') };
  if (days === 1) return { tone: 'soon', label: tr('Due tomorrow') };
  const d = new Date(due);
  return { tone: days <= 3 ? 'soon' : 'later', label: tr('Due {date}', { date: d.toLocaleDateString(currentLocale(), { weekday: 'short', month: 'short', day: 'numeric' }) }) };
}

/** Bucket for the task list: overdue | today | upcoming | nodate | done */
export function taskGroup(t, now = Date.now()) {
  if (t.status === 'done') return 'done';
  if (!t.due) return 'nodate';
  const days = Math.round((startOfDay(t.due) - startOfDay(now)) / DAY);
  return days < 0 ? 'overdue' : days === 0 ? 'today' : 'upcoming';
}

const PRIORITY_RANK = { high: 0, normal: 1, low: 2 };
const TITLE_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/**
 * Order of open tasks: soonest due first and tasks with no due date last; then high priority before normal before
 * low; then the oldest first; then by title. A total order, so the list never shuffles between renders.
 */
export function compareTasks(a, b) {
  const da = a.due || Infinity;
  const db = b.due || Infinity;
  if (da !== db) return da < db ? -1 : 1;
  const pa = PRIORITY_RANK[a.priority] ?? 1;
  const pb = PRIORITY_RANK[b.priority] ?? 1;
  if (pa !== pb) return pa - pb;
  if ((a.createdAt || 0) !== (b.createdAt || 0)) return (a.createdAt || 0) - (b.createdAt || 0);
  return TITLE_COLLATOR.compare(a.title || '', b.title || '') || String(a.id).localeCompare(String(b.id));
}

export const PRIORITY = { high: { label: 'High', tone: 'red' }, normal: { label: 'Normal', tone: 'gray' }, low: { label: 'Low', tone: 'blue' } };

/** Item still exists, isn't in Trash, and you can see it. */
export const itemVisible = (state, id) => !!state.items[id] && !isTrashedDeep(state.items, id) && accessOf(state, state.items[id]) !== 'none';

/**
 * Open tasks assigned to me on an item I can't open (it isn't in my workspace at all, or I've no access to it). The
 * Tasks page lists them with "Request access", and they count in the sidebar: hidden, they would wait forever.
 * An item of mine that's in Trash isn't one of them (the task waits until it's restored, as before).
 */
export const tasksBlockedForMe = (state) => (state.tasks || []).filter((x) => x.assigneeId === state.meId && x.status === 'open'
  && (!state.items[x.itemId] || accessOf(state, state.items[x.itemId]) === 'none'));

export const tasksFor = (state, itemId) => (state.tasks || []).filter((t) => t.itemId === itemId);

/** Most relevant approval for an item: the pending one, else the latest decided one. */
export function approvalFor(state, itemId) {
  const list = (state.approvals || []).filter((a) => a.itemId === itemId && a.status !== 'cancelled').sort((a, b) => b.requestedAt - a.requestedAt);
  return list.find((a) => a.status === 'pending') || list[0] || null;
}

export const myDecision = (state, a) => a.approvers.find((p) => p.userId === state.meId)?.decision || null;
export const waitingOnMe = (state, a) => a.status === 'pending' && myDecision(state, a) === 'pending';
/**
 * Approval requests waiting for my decision: the Approvals page's "Waiting for me" list and the sidebar badge both
 * count these. It includes requests for files I can't open (the page offers to ask for access to them).
 */
export const approvalsWaitingOnMe = (state) => (state.approvals || []).filter((a) => waitingOnMe(state, a));

export const APPROVAL_STATUS = {
  pending: { label: 'Awaiting approval', short: 'Pending', tone: 'amber' },
  approved: { label: 'Approved', short: 'Approved', tone: 'green' },
  rejected: { label: 'Changes requested', short: 'Rejected', tone: 'red' },
  cancelled: { label: 'Cancelled', short: 'Cancelled', tone: 'gray' },
};

// ---- Activity feed ----

export const ACTIVITY_CATEGORIES = [
  { id: 'files', label: 'Uploads & edits', match: /upload|created|edited|version|renamed|moved|copied|restored|extracted|received|shortcut/i },
  { id: 'sharing', label: 'Sharing', match: /share|link|request|permission|member/i },
  { id: 'comments', label: 'Comments', match: /comment|replied/i },
  { id: 'work', label: 'Tasks, approvals & signatures', match: /task|approv|reject|reminder|sign/i },
  { id: 'deletes', label: 'Deletions', match: /delet|trash/i },
  { id: 'organize', label: 'Labels, fields & locks', match: /label|custom field|locked|unlocked|template/i },
];
// Account and admin housekeeping is not "activity on your files".
const HIDDEN = new RegExp('^(sign(ed)? (in|out)( everywhere)?|sign-in failed|session ended|user (invited|updated|removed|added|offboarded)|users (imported|exported)'
  + '|organization settings updated|workspace (set up|exported|restored from backup)|invitation (copied|re-sent)|password[ a-z-]*|two-factor [ a-z-]*'
  + '|email settings changed|backup (made|failed)|retention cleanup|legal hold (placed|released)|label (created|deleted)|data template (created|updated|deleted)'
  + '|files transferred|access removed)$', 'i');

/** Which feed category an audit action belongs to (first match wins; work beats files). */
export function activityCategory(action) {
  const order = ['work', 'comments', 'deletes', 'organize', 'sharing', 'files'];
  for (const id of order) if (ACTIVITY_CATEGORIES.find((c) => c.id === id).match.test(action)) return id;
  return 'files';
}

/**
 * Audit events the signed-in user may see in the activity feed, enriched with the item (when it
 * still exists and is visible) and the space it happened in.
 */
export function activityEntries(state) {
  const myTeams = new Set(state.teams.filter((t) => t.members.some((m) => m.userId === state.meId)).map((t) => t.id));
  const byName = new Map();
  for (const i of Object.values(state.items)) if (!i.trashed && accessOf(state, i) !== 'none' && !byName.has(i.name)) byName.set(i.name, i);
  const out = [];
  for (const a of state.audit) {
    if (HIDDEN.test(a.action)) continue;
    let item = a.itemId ? state.items[a.itemId] : null;
    if (!item && !a.itemId) item = byName.get(a.target) || null; // older events only carry the name
    const space = item?.space || a.teamId || null;
    const visible = item ? accessOf(state, item) !== 'none' : a.teamId ? myTeams.has(a.teamId) : a.actorId === state.meId;
    if (!visible) continue;
    out.push({ ...a, item: item && !isTrashedDeep(state.items, item.id) && accessOf(state, item) !== 'none' ? item : null, space, category: activityCategory(a.action) });
  }
  return out;
}

// Audit actions are labels ("Task completed"); the feed reads as sentences ("completed a task on …").
const PHRASES = {
  'signature requested': 'requested signatures on', 'document signed': 'signed', 'signature declined': 'declined to sign',
  'signature request completed': 'finished collecting signatures on', 'signature request cancelled': 'cancelled the signature request for',
  'signature request viewed': 'opened the signature request for', 'signature reminder sent': 'sent a signing reminder for',
  'markup saved': 'marked up', 'downloaded with markup': 'downloaded a marked-up copy of', 'versions compared': 'compared versions of',
  'approval complete': 'gave final approval to', 'approval rejected': 'closed the approval with changes requested on',
  'approval requested': 'requested approval on', 'approval cancelled': 'cancelled the approval on', 'approval reminder sent': 'sent an approval reminder for',
  approved: 'approved', rejected: 'requested changes on',
  'task assigned': 'assigned a task on', 'task completed': 'completed a task on', 'task reopened': 'reopened a task on',
  commented: 'commented on', 'replied to comment': 'replied to a comment on', 'comment resolved': 'resolved a comment on', 'comment reopened': 'reopened a comment on',
  'label added': 'labelled', 'label removed': 'removed a label from', 'custom fields updated': 'updated custom fields on', 'custom fields removed': 'removed custom fields from',
  'new version': 'saved a new version of', 'new version uploaded': 'uploaded a new version of', 'version restored': 'restored an earlier version of', 'version deleted': 'deleted a version of', 'version downloaded': 'downloaded an old version of',
  'file locked': 'locked', 'file unlocked': 'unlocked', 'link created': 'created a share link for', 'file shared': 'shared',
  'member added': 'added a member to', 'member removed': 'removed a member from', 'permission changed': 'changed permissions on',
  'file deleted': 'moved to Trash', 'permanently deleted': 'permanently deleted', restored: 'restored', 'archive extracted': 'extracted',
  'shortcut created': 'created a shortcut to', 'bulk renamed': 'bulk renamed', 'files received via request': 'received files through the request',
  'file request created': 'created a file request for', 'team folder created': 'created the team folder', 'team folder renamed': 'renamed the team folder',
  'file created': 'created', 'file uploaded': 'uploaded', 'files uploaded': 'uploaded', 'folder created': 'created the folder',
  'created from template': 'used a template to create', 'file renamed': 'renamed an item to', moved: 'moved', copied: 'copied',
  'folder restored': 'restored the folder', 'file downloaded': 'downloaded', 'kept own change after a conflict': 'kept a local change after a conflict on',
  'access expiration changed': 'changed when access ends on', 'guest access updated': 'updated guest access to', 'guest access removed': 'removed guest access to',
  'expired access removed': 'removed expired access to', 'share blocked (dlp)': 'hit a data protection block while sharing',
  'dlp warning overridden': 'overrode a data protection warning to share', 'public link limited (dlp)': 'limited the public link to',
  'signature request blocked (dlp)': 'hit a data protection block while sending for signature', 'sensitive data dismissed': 'dismissed sensitive-data findings on',
  'sensitive data restored': 'restored sensitive-data findings on', 'auto-labeled': 'automatically labelled', 'suggestions applied': 'applied suggested labels and fields to',
  'file request updated': 'updated the file request', 'file request deleted': 'deleted the file request', 'team folder deleted': 'deleted the team folder',
};
/** Every phrase the feed can show (each has a catalog entry, and one for "You …"). */
export const ACTIVITY_PHRASES = [...new Set(Object.values(PHRASES))];
/**
 * The feed's sentence for an audit action, translated: what someone did ("uploaded a new version of"), to follow
 * their name, or with you=true the whole start of the sentence ("You uploaded a new version of"; in Spanish "Subiste
 * una nueva versión de"). null for an action with no sentence (the feed then shows its label).
 */
export function activityPhrase(action, you = false) {
  const p = PHRASES[String(action).toLowerCase()];
  if (!p) return null;
  return you ? tr(`You ${p}`) : tr(p);
}

// ---- Audit entries as shown ----
// Targets and details are recorded in English (the audit log and its CSV export keep them so); these turn the
// recorded forms into the reader's language when shown. Anything else (names, titles, addresses) is shown as is.
export const AUDIT_WORDS = new Set(['Team folder', 'Organization', 'Anyone with the link', 'Edited', 'From trash', 'Kept signed in', 'This session only',
  'First admin account created', 'Run manually', 'Automatic', 'Moved to trash', 'Checked in', 'Checked out for editing', 'All markup removed',
  'Wrong current password', 'Wrong two-factor code', 'Email on', 'Email off', 'A link to choose a password was emailed', 'A reset link was emailed',
  'With an emailed link', 'signed out everywhere', 'signed out on other devices', 'Limited to organization from Data protection',
  'Wrong password',
  // Recorded by the server for share links and shares (Workspace.auditChanges).
  'Includes outside guests', 'Password set', 'Password removed', 'Expiry changed', 'New link address', 'Role changed', 'Downloads allowed',
  'Downloads blocked']);
// Targets recorded as a fixed word (the rest are names, addresses and titles, shown as they are).
const AUDIT_TARGET_WORDS = new Set(['Account']);
const DEVICE_RE = /^(.+) on (Windows|iOS|Android|macOS|Linux)$/;
const SHARE_ROLE_RE = / \((viewer|commenter|editor|organizer|owner)\)(?=,|$)/g;
/** A device as the server records it ("Edge on Windows", "Browser"), in the reader's language. */
export function deviceLabel(t, d) {
  const m = DEVICE_RE.exec(String(d || ''));
  if (m) return t('{browser} on {os}', { browser: m[1] === 'Browser' ? t('Browser') : m[1], os: m[2] });
  return d === 'Browser' ? t('Browser') : d;
}
function auditPart(t, p, whole) {
  let m;
  if (whole && AUDIT_TARGET_WORDS.has(p)) return t(p);
  if ((m = p.match(/^(\d+) (files?|file\(s\))$/))) return t('{n, plural, one {# file} other {# files}}', { n: Number(m[1]) });
  if ((m = p.match(/^(\d+) (items?|item\(s\))$/))) return t('{n, plural, one {# item} other {# items}}', { n: Number(m[1]) });
  if ((m = p.match(/^(\d+) (users?)$/))) return t('{n, plural, one {# user} other {# users}}', { n: Number(m[1]) });
  if ((m = p.match(/^(.+) and (\d+) more$/))) return t('{name} and {n, plural, one {# more} other {# more}}', { name: m[1], n: Number(m[2]) });
  if (whole) return p;
  if ((m = p.match(/^(\d+) file\(s\) into "(.*)"$/))) return t('{n, plural, one {# file into “{name}”} other {# files into “{name}”}}', { n: Number(m[1]), name: m[2] });
  if ((m = p.match(/^into "(.*)"$/))) return t('into “{name}”', { name: m[1] === 'My Folders' ? t('My Folders') : m[1] });
  if ((m = p.match(/^from "(.*)"$/))) return t('previously “{name}”', { name: m[1] });
  if ((m = p.match(/^Version (\d+)$/))) return t('Version {n}', { n: m[1] });
  if ((m = p.match(/^Restored (?:from )?version (\d+)$/))) return t('Restored from version {n}', { n: m[1] });
  if ((m = p.match(/^Uploaded (.+)$/))) return t('Uploaded {name}', { name: m[1] });
  // An approval request names who it was sent to ("From …" in entries recorded before that was fixed).
  if ((m = p.match(/^(?:Sent to|From) (.+) \((everyone must approve|any one approver)\)$/))) return t('Sent to {names} ({rule})', { names: m[1], rule: t(m[2]) });
  if ((m = p.match(/^Role: (Admin|Member|Guest)$/))) return t('Role: {role}', { role: t(m[1]) });
  // A storage limit change, recorded by the server: "Organization storage limit: No limit → 100 GB".
  if ((m = p.match(/^(Organization storage limit|Per-user storage quota): (.+) → (.+)$/))) {
    const lim = (v) => (v === 'No limit' ? t('No limit') : v);
    return t('{what}: {from} → {to}', { what: t(m[1]), from: lim(m[2]), to: lim(m[3]) });
  }
  if ((m = p.match(/^(\d+) kept for legal hold$/))) return t('{n} kept for legal hold', { n: m[1] });
  if (DEVICE_RE.test(p) || p === 'Browser') return deviceLabel(t, p);
  // Sharing: "Gina Guest (viewer), Bob (editor)": the roles in the reader's language, as notifications show them.
  const roles = p.replace(SHARE_ROLE_RE, (x, role) => ` (${t(role[0].toUpperCase() + role.slice(1)).toLowerCase()})`);
  if (roles !== p) return roles;
  // Grouped failed sign-ins: "Wrong password (3 attempts)", "… (5 attempts on 2 accounts: a@x.com, b@x.com)".
  if ((m = p.match(/^(Wrong password|Wrong two-factor code) \((\d+) attempts(?: on (\d+) accounts: (.*))?\)$/))) {
    return m[3]
      ? t('{why} ({n} attempts on {accounts} accounts: {emails})', { why: t(m[1]), n: m[2], accounts: m[3], emails: m[4] })
      : t('{why} ({n} attempts)', { why: t(m[1]), n: m[2] });
  }
  return AUDIT_WORDS.has(p) ? t(p) : p;
}
// Recorded action names whose plain label would mislead (the record keeps the old name, so filters, exports and
// older entries keep working). "File deleted" is only ever recorded for a move to Trash.
const AUDIT_ACTION_LABELS = { 'File deleted': 'Moved to Trash' };
/** An audit entry's action label in the reader's language. */
export const auditAction = (t, action) => t(AUDIT_ACTION_LABELS[action] || action);
/** An audit entry's details in the reader's language (t: a translator). */
export const auditDetails = (t, text) => (text ? String(text).split(' · ').map((p) => auditPart(t, p, false)).join(' · ') : '');
/** An audit entry's target: counts ("3 items", "Report.pdf and 2 more") translated; names as they are. */
export const auditTarget = (t, text) => (text ? auditPart(t, String(text), true) : '');

/** Events by other people since the Activity page was last opened. */
// The sidebar badge asks on every render: recount only when items, the audit log or "seen at" change.
let activityMemo = { items: null, audit: null, seen: null, me: null, n: 0 };
export const newActivityCount = (state) => {
  const seen = state.settings.activitySeenAt || 0;
  const m = activityMemo;
  if (m.items === state.items && m.audit === state.audit && m.seen === seen && m.me === state.meId) return m.n;
  const n = activityEntries(state).filter((e) => e.actorId !== state.meId && e.at > seen).length;
  activityMemo = { items: state.items, audit: state.audit, seen, me: state.meId, n };
  return n;
};

/** Counts for sidebar badges. */
export function productivityCounts(state) {
  const openMine = (state.tasks || []).filter((t) => t.assigneeId === state.meId && t.status === 'open' && itemVisible(state, t.itemId));
  return {
    tasks: openMine.length + tasksBlockedForMe(state).length,
    overdue: openMine.filter((t) => taskGroup(t) === 'overdue').length,
    approvals: approvalsWaitingOnMe(state).length,
  };
}
