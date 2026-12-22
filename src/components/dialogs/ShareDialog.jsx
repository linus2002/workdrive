import { Fragment, useMemo, useState } from 'react';
import { Share2, Link2, Globe2, Building2, Lock, X, Copy, Mail, CalendarClock, KeyRound, UserPlus, Download, Droplets, ExternalLink, Check, ShieldAlert, QrCode, Code2, Hourglass, Eye, EyeOff, Users, AlertTriangle } from 'lucide-react';
import { isGuest, defaultGuestExpiry, accessState, sharingPolicyBlock } from '../../sharing/guests';
import { useDrive } from '../../store/DriveStore';
import { useUI } from '../../store/UIContext';
import { effectiveShares, accessOf, canManage, isGuestMe } from '../../store/selectors';
import { formatDate, formatDateTime } from '../../utils/format';
import { LINK_EVENTS, linkStatus, linkPath, withLinkToken, shownIp } from '../../utils/sharing';
import { hashSecret, hasSecret } from '../../data/storage/secrets';
import { checkShare, summarize, isExternalUser } from '../../dlp/dlp';
import { isServerMode } from '../../data/storage/mode';
import { canShareItem, canUnshareItem } from '../../sharing/canShare';
import { featureAvailable } from '../common/availability';
import { Modal, Avatar, RoleSelect, Switch, FileIcon, CommitDateInput } from '../common';
import { useT } from '../../i18n';
import { deviceLabel } from '../../utils/productivity';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VIA = { qr: 'via QR code', embed: 'via embed' }; // translated where shown
const domainOf = (email) => String(email || '').split('@')[1]?.toLowerCase() || '';
const ACTIVE_ROW = { background: 'var(--bg-hover)' }; // the suggestion picked with the arrow keys looks hovered
/** Fills {placeholders} in a translated sentence with React nodes. */
const withNodes = (text, nodes) => text.split(/(\{\w+\})/).map((part, i) => {
  const k = part.match(/^\{(\w+)\}$/)?.[1];
  return k && nodes[k] !== undefined ? <Fragment key={i}>{nodes[k]}</Fragment> : part;
});

/**
 * The link settings in words, for people who can't change them: who can open it, what they can do, and until
 * when. ({ state, who, until } are translated lines.)
 */
export function linkSummary(t, link, orgName, status) {
  if (!link?.enabled) return { state: t('Link sharing is off'), who: '', until: '' };
  const role = { viewer: t('Viewer'), commenter: t('Commenter'), editor: t('Editor') }[link.role] || t('Viewer');
  const access = link.access === 'anyone' ? t('Anyone with the link')
    : link.access === 'org' ? t('Anyone at {org}', { org: orgName }) : t('Restricted — only people added');
  const who = `${access} · ${role}`;
  return {
    state: status && !status.ok ? t('Link sharing is on, but the link doesn’t work right now') : t('Link sharing is on'),
    who,
    until: link.expires ? t('Expires at the end of {date}', { date: formatDate(link.expires) }) : t('Never expires'),
  };
}

/** The share that gives someone with inherited access their own role on this item (keeping when it ends). */
export const overrideEntry = (inherited, role, meId, now = Date.now()) => ({
  userId: inherited.userId, role, sharedAt: now, sharedBy: meId, ...(inherited.expires ? { expires: inherited.expires } : {}),
});

export default function ShareDialog({ id, onClose }) {
  const { state, api } = useDrive();
  const ui = useUI();
  const { toast } = ui;
  const t = useT();
  const item = state.items[id];
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState([]); // [{userId}] or {email}
  const [role, setRole] = useState('viewer');
  const [message, setMessage] = useState('');
  const [focus, setFocus] = useState(false);
  const [askedSug, setAskedSug] = useState(false); // suggestions open on click or typing, not on the automatic focus
  const [activeSug, setActiveSug] = useState(-1); // suggestion row picked with the arrow keys (-1: none)
  const [pwd, setPwd] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [savingPwd, setSavingPwd] = useState(false);
  const [showAllLog, setShowAllLog] = useState(false);
  const [dlpPrompt, setDlpPrompt] = useState(null); // { kind, verdict, proceed } while a DLP warning is open

  const access = accessOf(state, item);
  // Changing sharing needs manage rights (owner, team admin/organizer), as the server enforces.
  const manage = canShareItem(state, item);
  // Outside guests never share (isGuestMe); one who set sharing up before may still take it away.
  const guestMe = isGuestMe(state);
  const unshare = !manage && guestMe && canUnshareItem(state, item);
  const policies = state.org.policies;

  // Include expired grants so owners can see (and renew) access that has run out.
  const shares = item ? effectiveShares(state.items, item.id, { includeExpired: true }) : [];
  const owner = item ? state.users.find((u) => u.id === item.ownerId) : null;
  const team = item?.space.startsWith('t') ? state.teams.find((tm) => tm.id === item.space) : null;

  const orgDomain = String(state.org.domain || '').toLowerCase();
  /** Why sharing with this address isn't allowed by the admin's sharing policy (null when it is). */
  const policyBlock = (email) => sharingPolicyBlock(state, email);

  const inTeam = (uid) => !!team && team.members.some((m) => m.userId === uid);
  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.users.filter((u) => u.id !== state.meId && (team ? !inTeam(u.id) : u.id !== item?.ownerId) && !shares.some((s) => s.userId === u.id) && !pending.some((p) => p.userId === u.id)
      && (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)))
      .map((u) => ({ user: u, blocked: policyBlock(u.email) }))
      // M33: people the sharing policy allows come first; blocked ones stay visible (greyed, with the reason) at the end.
      .sort((a, b) => Number(!!a.blocked) - Number(!!b.blocked)).slice(0, 6);
  }, [query, state.users, shares, pending, state.meId, item, policies]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!item) return null;

  /** Refuse yourself, the owner, someone who already has access or is already listed, and addresses the policy blocks. */
  const addPending = (u) => {
    if (u.id === state.meId) { toast(t('You already have access to this item'), { type: 'info' }); return; }
    if (inTeam(u.id)) { toast(t('{name} is a member of the {team} team and already has access through it.', { name: u.name, team: team.name }), { type: 'info' }); return; }
    if (!team && u.id === item.ownerId) { toast(item.type === 'folder' ? t('{name} owns this folder', { name: u.name }) : t('{name} owns this file', { name: u.name }), { type: 'info' }); return; }
    if (pending.some((p) => p.userId === u.id)) { toast(t('{name} is already in the list', { name: u.name }), { type: 'info' }); return; }
    const has = shares.find((s) => s.userId === u.id);
    if (has) {
      toast(has.inheritedFrom && manage ? t('{name} has access through “{folder}”. Change their permission for this item below.', { name: u.name, folder: has.inheritedFrom })
        : manage ? t('{name} already has access. Change their permission below.', { name: u.name }) : t('{name} already has access.', { name: u.name }), { type: 'info' });
      return;
    }
    const blocked = policyBlock(u.email);
    if (blocked) { toast(blocked, { type: 'error' }); return; }
    setPending((p) => [...p, { userId: u.id }]);
    setQuery('');
  };
  const addEmail = () => {
    const v = query.trim().replace(/[,;]$/, '');
    if (!v) return;
    const existing = state.users.find((u) => u.email.toLowerCase() === v.toLowerCase());
    if (existing) { addPending(existing); return; }
    if (!EMAIL.test(v)) { toast(t('Enter a valid email address'), { type: 'error' }); return; }
    // Server mode: there's no email server, and accounts are created by an admin (with a password).
    if (isServerMode()) { toast(t('{email} doesn’t have a WorkDrive account yet. An admin must create it first (Admin Console → Users); then share with them here.', { email: v }), { type: 'error', duration: 8000 }); return; }
    if (pending.some((p) => p.email && p.email.toLowerCase() === v.toLowerCase())) { toast(t('{name} is already in the list', { name: v }), { type: 'info' }); return; }
    const blocked = policyBlock(v);
    if (blocked) { toast(blocked, { type: 'error' }); return; }
    setPending((p) => [...p, { email: v }]);
    setQuery('');
  };

  // The suggestion list under the people field: people, or "Invite <email>" for a typed address nobody has.
  const inviteRow = query.includes('@') && !suggestions.length;
  const sugRows = suggestions.length + (inviteRow ? 1 : 0);
  const sugOpen = !!(focus && (askedSug || query.trim()) && sugRows);
  const sugListId = `share-suggest-${item.id}`;
  const pickSug = (i) => {
    setActiveSug(-1);
    const s = suggestions[i];
    if (!s) { addEmail(); return; }
    if (s.blocked) toast(s.blocked, { type: 'error' }); else addPending(s.user);
  };

  /**
   * Data loss prevention gate. kind: 'public' | 'external'. Runs `proceed` when the policy allows it,
   * shows an in-dialog warning when it warns, and refuses (with a reason) when it blocks.
   */
  const guarded = (kind, proceed) => {
    const verdict = checkShare(state, item, kind);
    if (verdict.decision === 'allow') { proceed(); return; }
    const what = kind === 'public' ? 'Public link' : 'Sharing outside the organization';
    if (verdict.decision === 'block') {
      api.logEvent('Share blocked (DLP)', item.name, `${what} · ${verdict.files.length} file(s) with sensitive data`, { itemId: item.id });
      const found = summarize(verdict.files[0].findings, 2);
      const folder = item.type === 'folder';
      toast(kind === 'public'
        ? (folder ? t('Public link blocked: this folder contains sensitive data ({found})', { found }) : t('Public link blocked: this file contains sensitive data ({found})', { found }))
        : (folder ? t('Sharing outside the organization blocked: this folder contains sensitive data ({found})', { found }) : t('Sharing outside the organization blocked: this file contains sensitive data ({found})', { found })),
      { type: 'error', duration: 7000 });
      return;
    }
    setDlpPrompt({ kind, verdict, proceed });
  };

  // Decided by email domain: a new address at your own domain is a colleague (Member), not a guest.
  const isExternalPending = (p) => (p.userId ? isExternalUser(state, state.users.find((u) => u.id === p.userId)) : domainOf(p.email) !== orgDomain);
  const send = () => (pending.some(isExternalPending) ? guarded('external', doSend) : doSend());
  const guestExpiry = defaultGuestExpiry(state);
  const doSend = () => {
    const now = Date.now();
    const entries = [];
    for (const p of pending) {
      let userId = p.userId;
      const external = isExternalPending(p);
      // Guests (outside the domain, or given the Guest role) get time-limited access.
      const guest = external || (userId && isGuest(state, state.users.find((u) => u.id === userId)));
      if (!userId) {
        // New address: invite them (colleagues at your domain join as Members, everyone else as Guests).
        userId = api.addUser({ name: p.email.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), email: p.email, role: external ? 'Guest' : 'Member', invitedBy: state.meId });
      }
      // People outside the organization get time-limited access (admin policy); they can be renewed later.
      // The optional message goes with the share: the person sees it in their notification.
      entries.push({ userId, role, sharedAt: now, sharedBy: state.meId, ...(message.trim() ? { note: message.trim().slice(0, 1000) } : {}), ...(guest && guestExpiry ? { expires: guestExpiry } : {}) });
    }
    api.setShares(item.id, [...item.sharedWith, ...entries]);
    const n = entries.length;
    // No email is sent (WorkDrive has none): say only what really happens.
    toast(isServerMode()
      ? t('{n, plural, one {Shared "{name}" with # person. They’ll be notified in WorkDrive and find it in Shared with Me.} other {Shared "{name}" with # people. They’ll be notified in WorkDrive and find it in Shared with Me.}}', { n, name: item.name })
      : t('{n, plural, one {Shared "{name}" with # person} other {Shared "{name}" with # people}}', { n, name: item.name }), { type: 'success' });
    setPending([]);
    setMessage('');
  };

  const changeRole = (userId, r) => {
    api.setShares(item.id, item.sharedWith.map((s) => (s.userId === userId ? { ...s, role: r } : s)));
    toast(t('Permission updated'), { type: 'success' });
  };
  /**
   * Someone with access only through a folder above gets a role of their own on this item: a share here, which
   * wins over the folder's for this item (and what's inside it). Removing it later gives them the folder's again.
   */
  const overrideRole = (s, r) => {
    if (r === s.role) return;
    api.setShares(item.id, [...item.sharedWith, overrideEntry(s, r, state.meId)]);
    toast(t('{name} is now {role} on this item. Their access through “{folder}” is unchanged elsewhere.', { name: state.users.find((u) => u.id === s.userId)?.name, role: t(r.charAt(0).toUpperCase() + r.slice(1)), folder: s.inheritedFrom }), { type: 'success' });
  };
  const remove = (userId) => {
    const u = state.users.find((x) => x.id === userId);
    const entry = item.sharedWith.find((s) => s.userId === userId);
    api.setShares(item.id, item.sharedWith.filter((s) => s.userId !== userId));
    toast(t('Removed access for {name}', { name: u?.name }), {
      type: 'success',
      action: entry ? { label: t('Undo'), onClick: () => { const cur = api.get().items[item.id]?.sharedWith || []; if (!cur.some((s) => s.userId === userId)) api.setShares(item.id, [...cur, entry]); } } : null,
    });
  };

  const link = item.link || { enabled: false, access: 'org', role: 'viewer', expires: null, password: false };
  const setLink = (patch) => api.setLink(item.id, { ...link, ...patch });
  const urlOf = (l) => `${window.location.origin}${linkPath({ ...item, link: l })}`;
  const linkUrl = urlOf(link);
  // Admin policy: public links must have a password (the toggle is locked on and the link waits for one).
  const pwdForced = !!policies.linkPasswordRequired && link.access === 'anyone';
  const pwdOn = !!link.password || pwdForced;
  const pwdSet = hasSecret(link);
  // Only a PBKDF2 digest of the password is stored (secretHash); hashing is async, so re-read the link afterwards.
  const savePassword = async () => {
    setSavingPwd(true);
    try {
      const secretHash = await hashSecret(pwd);
      const cur = api.get().items[item.id]?.link || link;
      api.setLink(item.id, { ...cur, secret: null, secretHash, password: true });
      setPwd(''); setShowPwd(false);
      toast(t('Link password saved'), { type: 'success' });
    } catch (e) {
      toast(e?.message || t('Could not save the password'), { type: 'error' });
    } finally {
      setSavingPwd(false);
    }
  };
  const status = linkStatus(state, item);

  /**
   * Turn link sharing on through the same checks as the switch (public-link policy, DLP). `after(turnedOn, url)` runs
   * once it is on. The token is made here, before the link exists, so `url` is the new link's real address.
   */
  const enableLink = (after) => {
    if (link.enabled) { after?.(false, linkUrl); return; }
    const { token } = withLinkToken(link);
    if (link.access === 'anyone' && policies.publicLinks) {
      guarded('public', () => { setLink({ enabled: true, token, ...(policies.linkPasswordRequired ? { password: true } : {}) }); after?.(true, urlOf({ ...link, token })); });
      return;
    }
    setLink({ enabled: true, token, ...(link.access === 'anyone' ? { access: 'org' } : {}) });
    after?.(true, urlOf({ ...link, token }));
  };
  const writeLink = async (msg, url = linkUrl) => {
    try { await navigator.clipboard.writeText(url); toast(msg, { type: 'success' }); }
    catch { toast(url, { type: 'info', duration: 8000 }); }
  };
  const copy = () => (!link.enabled && !manage ? toast(t('Link sharing is off. Only the owner can turn it on.'), { type: 'info' }) : enableLink((turnedOn, url) => writeLink(turnedOn ? t('Link sharing turned on and copied') : t('Link copied to clipboard'), url)));

  // Closing with unsent work asks first, so nothing is dropped silently: people added but not shared with yet,
  // a name or email typed but not added, or a link password typed but not saved.
  const requestClose = () => {
    const unsaved = [
      pending.length && t('{n, plural, one {# person you added hasn’t been shared with yet} other {# people you added haven’t been shared with yet}}', { n: pending.length }),
      query.trim() && t('“{text}” is typed in the people field but wasn’t added', { text: query.trim() }),
      pwd && t('the link password you typed isn’t saved'),
    ].filter(Boolean);
    if (!unsaved.length) { onClose(); return; }
    ui.openDialog('confirm', {
      title: t('Close without finishing?'),
      message: `${unsaved.join('; ').replace(/^./, (c) => c.toUpperCase())}.`,
      confirmLabel: t('Close anyway'), cancelLabel: t('Keep editing'), danger: true,
      onConfirm: onClose,
    });
  };
  // No Undo: the server only keeps link activity it recorded itself, so cleared entries can't be written back. Ask first.
  const clearLog = () => ui.openDialog('confirm', {
    title: t('Clear link activity?'),
    message: t('All recorded views, downloads and failed password attempts for this link are deleted. This can’t be undone.'),
    confirmLabel: t('Clear activity'), danger: true,
    onConfirm: () => { api.clearLinkLog(item.id); toast(t('Link activity cleared'), { type: 'success' }); },
  });
  const teamManage = !!team && (canManage(access) || state.users.find((u) => u.id === state.meId)?.role === 'Admin');

  const limitHit = !!link.maxDownloads && (link.downloads || 0) >= link.maxDownloads;
  const forcedWm = link.access === 'anyone' && !!policies.watermarkPublicLinks;
  const log = item.linkLog || [];
  const stats = {
    views: log.filter((e) => e.event === 'viewed').length,
    downloads: log.filter((e) => e.event === 'downloaded').length,
    failed: log.filter((e) => e.event === 'password-failed').length,
    // Told apart by account, else the visitor id the server records (older entries: their address and browser).
    visitors: new Set(log.filter((e) => e.event === 'viewed').map((e) => e.who?.email || e.vid || `${e.ip}|${e.device}`)).size,
  };

  const ROLE_HELP = { viewer: t('Can view and download'), commenter: t('Can view and comment'), editor: t('Can view and edit') }; // only the owner (or a manager) changes sharing

  return (
    <Modal title={<span className="share-title"><span className="share-word">{t('Share')}</span> <span className="share-item"><FileIcon item={item} size={20} /> <span className="truncate">{item.name}</span></span></span>}
      onClose={requestClose} width={560} icon={<Share2 size={20} />}
      footer={<>
        {/* With link sharing off, say what the button does: it turns the link on first. */}
        <button className="btn btn-secondary" onClick={copy} disabled={!link.enabled && !manage}
          data-tip={link.enabled ? t('Copy the link') : manage ? t('Turns on link sharing with the settings below, then copies the link') : t('Link sharing is off')}>
          <Link2 size={15} /> {link.enabled || !manage ? t('Copy link') : t('Turn on & copy link')}
        </button>
        <span className="grow" />
        {pending.length > 0 ? (
          <>
            <button className="btn btn-secondary" onClick={() => setPending([])}>{t('Cancel')}</button>
            <button className="btn btn-primary" onClick={send}><Mail size={15} /> {t('Share')}</button>
          </>
        ) : <button className="btn btn-primary" onClick={requestClose}>{t('Done')}</button>}
      </>}>
      {!manage && guestMe && <div className="banner warning">{t('Guests can’t share items or create share links. Ask someone at {org} to share it.', { org: state.org.name })}</div>}
      {!manage && !guestMe && <div className="banner warning">{(team ? t('You have {access} access. Only the team’s admins and organizers can change sharing.', { access: access ? t(access.charAt(0).toUpperCase() + access.slice(1)).toLowerCase() : access }) : t('You have {access} access. Only the owner can change sharing.', { access: access ? t(access.charAt(0).toUpperCase() + access.slice(1)).toLowerCase() : access }))}</div>}
      {dlpPrompt && (
        <div className="dlp-prompt" role="alertdialog" aria-label={t('Sensitive data warning')}>
          <div className="dlp-prompt-head"><ShieldAlert size={18} /> <strong>{dlpPrompt.kind === 'public' ? t('Make this public?') : t('Share outside {org}?', { org: state.org.name })}</strong></div>
          <p className="small">{item.type === 'folder' ? t('This folder contains sensitive data.') : t('This file contains sensitive data.')} {dlpPrompt.kind === 'public' ? t('Anyone with the link could see it.') : t('People outside your organization could see it.')}</p>
          <ul className="dlp-files">
            {dlpPrompt.verdict.files.slice(0, 4).map(({ item: f, findings }) => <li key={f.id}><strong>{f.name}</strong> <span className="muted">· {summarize(findings)}</span></li>)}
            {dlpPrompt.verdict.files.length > 4 && <li className="muted">{t('{n, plural, one {and # more file} other {and # more files}}', { n: dlpPrompt.verdict.files.length - 4 })}</li>}
          </ul>
          <div className="btn-row end">
            <button className="btn btn-secondary btn-sm" onClick={() => setDlpPrompt(null)}>{t('Cancel')}</button>
            <button className="btn btn-danger btn-sm" onClick={() => {
              api.logEvent('DLP warning overridden', item.name, `${dlpPrompt.kind === 'public' ? 'Public link' : 'External sharing'} · ${summarize(dlpPrompt.verdict.files[0].findings, 2)}`, { itemId: item.id });
              dlpPrompt.proceed();
              setDlpPrompt(null);
            }}>{t('Share anyway')}</button>
          </div>
        </div>
      )}

      {team && (
        <div className="banner info share-team-note">
          <Users size={16} />
          <span className="grow">{manage
            ? (item.type === 'folder' ? t('Team members get access through the team. To let someone outside the team into just this folder, add them below.') : t('Team members get access through the team. To let someone outside the team open just this file, add them below.'))
            : t('People get access to team folder files through team membership.')}</span>
          <button className="btn btn-secondary btn-sm" onClick={() => ui.pushDialog('teamMembers', { teamId: team.id })}>{teamManage ? t('Manage members') : t('View members')}</button>
        </div>
      )}
      {manage && (
        <div className="share-add">
          <div className={`people-input ${focus ? 'focus' : ''}`}>
            {pending.map((p, i) => {
              const u = p.userId && state.users.find((x) => x.id === p.userId);
              return (
                <span key={i} className="token">
                  {u ? <Avatar user={u} size={18} /> : <Mail size={13} />}
                  {u ? u.name : p.email}
                  <button onClick={() => setPending(pending.filter((_, j) => j !== i))} aria-label={t('Remove')}><X size={12} /></button>
                </span>
              );
            })}
            <input
              value={query}
              placeholder={pending.length ? t('Add more…') : t('Add people or email addresses')}
              onChange={(e) => { setQuery(e.target.value); setActiveSug(-1); }}
              onFocus={() => setFocus(true)}
              // The dialog focuses this field when it opens: only show suggestions once the person uses it.
              onPointerDown={() => setAskedSug(true)}
              onBlur={() => setTimeout(() => setFocus(false), 150)}
              role="combobox" aria-autocomplete="list" aria-expanded={sugOpen} aria-controls={sugListId}
              aria-activedescendant={sugOpen && activeSug >= 0 && activeSug < sugRows ? `${sugListId}-${activeSug}` : undefined}
              onKeyDown={(e) => {
                // Arrow keys move through the suggestions (opening them), Enter adds the highlighted one.
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setAskedSug(true);
                  if (!sugRows) return;
                  const cur = activeSug < sugRows ? activeSug : -1;
                  setActiveSug(e.key === 'ArrowDown' ? Math.min(sugRows - 1, cur + 1) : Math.max(0, cur - 1));
                  return;
                }
                if (e.key === 'Enter' && sugOpen && activeSug >= 0 && activeSug < sugRows) {
                  e.preventDefault();
                  pickSug(activeSug);
                  return;
                }
                if (['Enter', ',', ';', 'Tab'].includes(e.key) && query.trim()) {
                  e.preventDefault();
                  const first = suggestions.find((x) => !x.blocked);
                  if (query.includes('@')) addEmail();
                  else if (first) addPending(first.user);
                  else if (suggestions[0]) toast(suggestions[0].blocked, { type: 'error' });
                  else addEmail();
                }
                if (e.key === 'Backspace' && !query && pending.length) setPending(pending.slice(0, -1));
              }}
              aria-label={t('Add people or email addresses')}
            />
            <RoleSelect value={role} onChange={setRole} small />
          </div>
          {sugOpen && (
            <div className="people-suggest pop-in" role="listbox" id={sugListId} aria-label={t('Suggestions')}>
              {suggestions.map(({ user: u, blocked }, i) => (
                <button key={u.id} id={`${sugListId}-${i}`} role="option" aria-selected={activeSug === i} tabIndex={-1} style={activeSug === i ? ACTIVE_ROW : undefined}
                  className={`suggest-row ${blocked ? 'is-blocked' : ''}`} aria-disabled={!!blocked} title={blocked || undefined}
                  onMouseDown={(e) => { e.preventDefault(); pickSug(i); }}>
                  <Avatar user={u} size={28} />
                  <span className="min0"><span className="strong">{u.name}</span><span className="muted small block truncate">{blocked || u.email}</span></span>
                </button>
              ))}
              {inviteRow && (
                <button id={`${sugListId}-0`} role="option" aria-selected={activeSug === 0} tabIndex={-1} style={activeSug === 0 ? ACTIVE_ROW : undefined}
                  className={`suggest-row ${policyBlock(query.trim()) ? 'is-blocked' : ''}`} aria-disabled={!!policyBlock(query.trim())} onMouseDown={(e) => { e.preventDefault(); pickSug(0); }}>
                  <span className="notif-sys"><UserPlus size={15} /></span>
                  <span className="min0"><span>{withNodes(t('Invite {email}'), { email: <strong>{query.trim()}</strong> })}</span>{policyBlock(query.trim()) && <span className="muted small block">{policyBlock(query.trim())}</span>}</span>
                </button>
              )}
            </div>
          )}
          {pending.length > 0 && (
            <div className="share-compose">
              <div className="muted small">{ROLE_HELP[role]}</div>
              <textarea className="input textarea" rows={2} placeholder={t('Add a message (optional)')} value={message} onChange={(e) => setMessage(e.target.value)} />
              {guestExpiry && pending.some(isExternalPending) && <div className="muted small"><Hourglass size={12} /> {t('Access for people outside {org} ends {date}. You can change this after sharing.', { org: state.org.name, date: formatDate(guestExpiry) })}</div>}
            </div>
          )}
        </div>
      )}

      <div className="share-section">
        <div className="share-section-title">{t('People with access')}</div>
        {team && (
          <div className="access-row big">
            <span className="team-dot" style={{ background: team.color }}><Building2 size={14} /></span>
            <div className="grow min0"><div className="strong">{t('{name} team', { name: team.name })}</div><div className="muted small">{t('{n, plural, one {# member · access via team folder} other {# members · access via team folder}}', { n: team.members.length })}</div></div>
            <span className="muted small">{t('Team roles')}</span>
          </div>
        )}
        {!team && owner && (
          <div className="access-row big">
            <Avatar user={owner} size={32} />
            <div className="grow min0"><div className="strong truncate">{owner.name}{owner.id === state.meId && ` ${t('(you)')}`}</div><div className="muted small truncate">{owner.email}</div></div>
            <span className="muted small">{t('Owner')}</span>
          </div>
        )}
        {team && shares.length > 0 && <div className="muted small share-outside-title">{t('Outside the team')}</div>}
        {shares.map((s) => {
          const u = state.users.find((x) => x.id === s.userId);
          if (!u) return null;
          const direct = !s.inheritedFrom;
          const guest = isGuest(state, u);
          const ex = accessState(s.expires);
          return (
            <div key={s.userId} className={`access-row big ${ex === 'expired' ? 'is-expired' : ''}`}>
              <Avatar user={u} size={32} />
              <div className="grow min0">
                <div className="strong truncate">{u.name}{u.id === state.meId && ` ${t('(you)')}`} {guest && <span className="pill pill-blue">{t('Guest')}</span>} {u.status === 'invited' && <span className="pill pill-amber">{t('Invited')}</span>}</div>
                {/* The share date wraps under the address on a narrow screen instead of being cut off. */}
                {s.inheritedFrom
                  ? <div className="muted small truncate">{t('Inherited from “{name}”', { name: s.inheritedFrom })}</div>
                  : <div className="muted small access-sub"><span className="truncate">{u.email}</span>{s.sharedAt && <span className="access-sub-date">· {t('shared {date}', { date: formatDate(s.sharedAt) })}</span>}</div>}
                {(s.expires || (guest && direct && manage)) && (
                  <div className={`access-expiry ex-${ex}`}>
                    <Hourglass size={12} />
                    {ex === 'expired' ? <span>{t('Access ended {date}', { date: formatDate(s.expires) })}</span> : s.expires ? <span>{t('Access ends {date}', { date: formatDate(s.expires) })}</span> : <span>{t('Access never ends')}</span>}
                    {manage && direct && (
                      <>
                        <CommitDateInput value={s.expires} aria-label={t('Access ends for {name}', { name: u.name })}
                          onCommit={(exp) => { api.setShareExpiry(item.id, s.userId, exp); toast(t('Access ends {date}', { date: formatDate(exp) }), { type: 'success' }); }} />
                        {s.expires && <button className="btn btn-secondary btn-sm" onClick={() => { api.setShareExpiry(item.id, s.userId, null); toast(t('Access end date removed'), { type: 'success' }); }}>{t('Remove end date')}</button>}
                      </>
                    )}
                  </div>
                )}
              </div>
              {manage && direct ? (
                <>
                  <RoleSelect value={s.role} onChange={(r) => changeRole(s.userId, r)} small />
                  <button className="icon-btn sm" onClick={() => remove(s.userId)} data-tip={t('Remove access')} aria-label={t('Remove access for {name}', { name: u.name })}><X size={15} /></button>
                </>
              ) : manage && s.inheritedFrom && ex !== 'expired' ? (
                <RoleSelect value={s.role} onChange={(r) => overrideRole(s, r)} small label={t('Access level for {name} on this item', { name: u.name })} />
              ) : (
                <>
                  <span className="muted small cap">{t(s.role.charAt(0).toUpperCase() + s.role.slice(1))}</span>
                  {unshare && direct && <button className="icon-btn sm" onClick={() => remove(s.userId)} data-tip={t('Remove access')} aria-label={t('Remove access for {name}', { name: u.name })}><X size={15} /></button>}
                </>
              )}
            </div>
          );
        })}
        {!shares.length && !team && <div className="muted small pad-y">{t('Not shared with anyone yet.')}</div>}
      </div>

      {!manage ? (
        /* Someone who can't change sharing sees what the link does, not a panel of greyed-out controls. */
        <div className="share-section link-section link-summary">
          <div className="share-section-title"><span>{t('Link sharing')}</span></div>
          {(() => {
            const sum = linkSummary(t, link, state.org.name, status);
            return (
              <div className="link-row">
                <span className="link-icon">{!link.enabled ? <Link2 size={18} /> : link.access === 'anyone' ? <Globe2 size={18} /> : link.access === 'org' ? <Building2 size={18} /> : <Lock size={18} />}</span>
                <div className="grow min0">
                  <div>{sum.state}</div>
                  {link.enabled && <div className="muted small">{sum.who} · {sum.until}</div>}
                </div>
              </div>
            );
          })()}
          {link.enabled && !unshare && <div className="muted small">{t('Only people who can share this item can change the link.')}</div>}
          {link.enabled && unshare && (
            <div className="btn-row">
              <button className="btn btn-secondary btn-sm" onClick={() => { setLink({ enabled: false }); toast(t('Link sharing turned off'), { type: 'success' }); }}>{t('Turn off link sharing')}</button>
            </div>
          )}
        </div>
      ) : (
      <div className="share-section link-section">
        <div className="share-section-title">
          <span>{t('Link sharing')}</span>
          <Switch checked={link.enabled} onChange={(v) => {
            if (v) enableLink(() => toast(t('Link sharing turned on'), { type: 'success' }));
            else { setLink({ enabled: false }); toast(t('Link sharing turned off'), { type: 'success' }); }
          }} label={t('Link sharing')} disabled={!manage} />
        </div>
        {link.enabled ? (
          <div className="link-box">
            <div className="link-row">
              <span className="link-icon">{link.access === 'anyone' ? <Globe2 size={18} /> : link.access === 'org' ? <Building2 size={18} /> : <Lock size={18} />}</span>
              <select className="select" value={link.access} onChange={(e) => { const access = e.target.value; if (access === 'anyone') guarded('public', () => setLink({ access, ...(policies.linkPasswordRequired ? { password: true } : {}) })); else setLink({ access }); }} disabled={!manage} aria-label={t('Who can use the link')}>
                <option value="restricted">{t('Restricted — only people added')}</option>
                <option value="org">{t('Anyone at {org}', { org: state.org.name })}</option>
                <option value="anyone" disabled={!policies.publicLinks}>{t('Anyone with the link')}{!policies.publicLinks ? ` ${t('(disabled by admin)')}` : ''}</option>
              </select>
              <RoleSelect value={link.role} onChange={(r) => setLink({ role: r })} small disabled={!manage} />
            </div>
            {status.reason === 'public-off' && <div className="banner warning small"><AlertTriangle size={14} /> {t('Public links are turned off by your administrator, so this link doesn’t work. Choose who can use it above.')}</div>}
            {status.reason === 'needs-password' && <div className="banner warning small"><KeyRound size={14} /> {t('Set a password to activate this link. Your administrator requires one for public links.')}</div>}
            {status.reason === 'expired' && <div className="banner warning small"><CalendarClock size={14} /> {t('This link expired {date}. Change or remove the expiry date to turn it back on.', { date: formatDate(link.expires) })}</div>}
            <div className="link-url">
              <input className="input" readOnly value={linkUrl} onFocus={(e) => e.target.select()} aria-label={t('Share link')} />
              <button className="btn btn-secondary" onClick={copy}><Copy size={14} /> {t('Copy')}</button>
            </div>
            <div className="link-tools">
              <button className="btn btn-secondary btn-sm" onClick={() => ui.pushDialog('linkTools', { itemId: item.id, tab: 'qr' })}><QrCode size={14} /> {t('QR code')}</button>
              {item.type === 'file' && featureAvailable('embed') && <button className="btn btn-secondary btn-sm" onClick={() => ui.pushDialog('linkTools', { itemId: item.id, tab: 'embed' })}><Code2 size={14} /> {t('Embed')}</button>}
            </div>
            <div className="link-opts">
              <label className="link-opt">
                <CalendarClock size={16} className="muted" />
                <span className="grow">{t('Link expires')}<span className="muted small block">{link.expires ? t('At the end of {date}', { date: formatDate(link.expires) }) : t('Never')}</span></span>
                <CommitDateInput value={link.expires} disabled={!manage} aria-label={t('Link expires')} onCommit={(exp) => setLink({ expires: exp })} />
                {link.expires && manage && <button type="button" className="icon-btn sm" onClick={(e) => { e.preventDefault(); setLink({ expires: null }); }} aria-label={t('Remove link expiry date')} data-tip={t('Never expires')}><X size={15} /></button>}
              </label>
              <div className="link-opt">
                <KeyRound size={16} className="muted" />
                <span className="grow">{t('Password protection')}{policies.linkPasswordRequired && <span className="muted small"> {t('(required by policy)')}</span>}</span>
                <Switch checked={pwdOn} onChange={(v) => setLink({ password: v, ...(v ? {} : { secret: null, secretHash: null }) })} label={t('Password protection')} disabled={!manage || pwdForced} />
              </div>
              {pwdOn && manage && (
                <div className="link-opt sub">
                  {pwdSet && !pwd ? <span className="grow muted small"><Check size={13} /> {t('Password is set')}</span>
                    : <span className="grow muted small">{pwdSet ? t('New password') : pwdForced ? t('Set a password to activate this link') : t('Set a password — until then the link opens without one')}</span>}
                  <span className="pwd-field">
                    <input type={showPwd ? 'text' : 'password'} className="input input-sm" placeholder={pwdSet ? t('Change password') : t('Set link password')} value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="new-password" aria-label={t('Link password')} />
                    <button type="button" className="icon-btn sm" onClick={() => setShowPwd(!showPwd)} aria-label={showPwd ? t('Hide password') : t('Show password')} aria-pressed={showPwd}>{showPwd ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                  </span>
                  <button className="btn btn-secondary btn-sm" disabled={pwd.length < 4 || savingPwd} onClick={savePassword}>{savingPwd ? t('Saving…') : t('Save')}</button>
                </div>
              )}
              <div className="link-opt">
                <Download size={16} className="muted" />
                <span className="grow">{t('Allow download')}<span className="muted small block">{link.allowDownload === false ? t('View only: no download, copy or right-click') : t('People with the link can download')}</span></span>
                <Switch checked={link.allowDownload !== false} onChange={(v) => setLink({ allowDownload: v })} label={t('Allow download')} disabled={!manage} />
              </div>
              {link.allowDownload !== false && (
                <div className="link-opt sub">
                  <span className="grow">{t('Download limit')}{link.maxDownloads ? <span className="muted small block">{t('{used} of {max} used', { used: link.downloads || 0, max: link.maxDownloads })}{limitHit ? ` · ${t('limit reached')}` : ''}</span> : null}</span>
                  {link.downloads > 0 && link.maxDownloads && manage && <button className="link-btn" onClick={() => { api.resetLinkDownloads(item.id); toast(t('Download count reset'), { type: 'success' }); }}>{t('Reset')}</button>}
                  <select className="select select-sm" value={link.maxDownloads || ''} onChange={(e) => setLink({ maxDownloads: e.target.value ? Number(e.target.value) : null })} disabled={!manage} aria-label={t('Download limit')}>
                    <option value="">{t('No limit')}</option>
                    {[1, 3, 5, 10, 25, 50, 100].map((n) => <option key={n} value={n}>{t('{n, plural, one {# download} other {# downloads}}', { n })}</option>)}
                  </select>
                </div>
              )}
              <div className="link-opt">
                <Droplets size={16} className="muted" />
                <span className="grow">{t('Watermark previews')}<span className="muted small block">{forcedWm ? t('Required by your administrator for public links') : t('Overlays the viewer’s email (or connection details) on the file')}</span></span>
                <Switch checked={!!link.watermark || forcedWm} onChange={(v) => setLink({ watermark: v })} label={t('Watermark previews')} disabled={!manage || forcedWm} />
              </div>
            </div>
            <a className="link-btn preview-as" href={`${linkPath(item)}?as=guest`} target="_blank" rel="noreferrer"><ExternalLink size={13} /> {t('Preview as an outside visitor')}</a>
          </div>
        ) : (
          <div className="muted small">{item.type === 'folder' ? t('Turn on link sharing to let others open this folder with a link.') : t('Turn on link sharing to let others open this file with a link.')}</div>
        )}
      </div>
      )}

      {log.length > 0 && (
        <div className="share-section">
          <div className="share-section-title">
            <span>{t('Link activity')}</span>
            {manage && <button className="link-btn" onClick={clearLog}>{t('Clear')}</button>}
          </div>
          <div className="link-stats">
            <span>{withNodes(t('{n, plural, one {{count} view} other {{count} views}}', { n: stats.views }), { count: <strong>{stats.views}</strong> })}</span>
            <span>{withNodes(t('{n, plural, one {{count} download} other {{count} downloads}}', { n: stats.downloads }), { count: <strong>{stats.downloads}</strong> })}</span>
            <span>{withNodes(t('{n, plural, one {{count} visitor} other {{count} visitors}}', { n: stats.visitors }), { count: <strong>{stats.visitors}</strong> })}</span>
            {stats.failed > 0 && <span className="warn-text">{withNodes(t('{n, plural, one {{count} failed password} other {{count} failed passwords}}', { n: stats.failed }), { count: <strong>{stats.failed}</strong> })}</span>}
          </div>
          <ul className="link-log">
            {log.slice(0, showAllLog ? 100 : 5).map((e) => {
              const ev = LINK_EVENTS[e.event] || { label: e.event, tone: 'gray' };
              return (
                <li key={e.id}>
                  <span className={`log-dot tone-${ev.tone}`} />
                  <div className="grow min0">
                    <div className="truncate"><strong>{e.who ? e.who.name : t('Anonymous visitor')}</strong> <span className="muted">· {t(ev.label).toLowerCase()}{e.file && e.file !== item.name ? ` “${e.file}”` : ''}{e.via ? ` ${VIA[e.via] ? t(VIA[e.via]) : ''}` : ''}</span></div>
                    <div className="muted small truncate">{formatDateTime(e.at)} · {deviceLabel(t, e.device)}{shownIp(e.ip) ? ` · ${shownIp(e.ip)}` : ''}{e.who?.email ? ` · ${e.who.email}` : ''}</div>
                  </div>
                </li>
              );
            })}
          </ul>
          {log.length > 5 && <button className="link-btn" onClick={() => setShowAllLog(!showAllLog)}>{showAllLog ? t('Show less') : t('Show all {n}', { n: log.length })}</button>}
        </div>
      )}
    </Modal>
  );
}
