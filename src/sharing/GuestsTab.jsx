import { Fragment, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  UserRoundSearch, Search, ChevronDown, ChevronRight, MoreVertical, CalendarPlus, CalendarX2, Hourglass, Trash2, Ban, CheckCircle2,
  Download, Eraser, X, Globe2, FolderKanban, Mail,
} from 'lucide-react';
import { useDrive } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { folderRoute, parentRoute } from '../store/selectors';
import { formatDate, formatDateTime, toDateInput, fromDateInput, pastDateError } from '../utils/format';
import { Avatar, Modal, EmptyState, FileIcon, FolderGlyph } from '../components/common';
import { Section, SettingRow } from '../views/SettingsView';
import { guestRows, guestsCsv, ACCESS_STATE, DAY, canChangeGrant, changeableGrants, endOfDay, useMailOn } from './guests';
import { isServerMode } from '../data/storage/mode';
import { serverApi } from '../data/storage';
import { useT } from '../i18n';
import { csvBlob } from '../utils/csv';

const ITEM_ROLES = ['viewer', 'commenter', 'editor'];
// Guests are team Viewers or Editors only (an Organizer adds people, which shares the team folder).
const TEAM_ROLES = ['viewer', 'editor'];
const ROLE_LABEL = { viewer: 'Viewer', commenter: 'Commenter', editor: 'Editor', organizer: 'Organizer', admin: 'Admin' };
// Whole-sentence toast per role (translated where shown).
const ROLE_TOAST = {
  viewer: '{name} can now view {item}', commenter: '{name} can now comment on {item}', editor: '{name} can now edit {item}',
  organizer: '{name} can now organize {item}', admin: '{name} can now manage {item}',
};
const FILTERS = [
  { id: 'all', label: 'All guests' },
  { id: 'expiring', label: 'Expiring within 7 days' },
  { id: 'expired', label: 'Access expired' },
  { id: 'open', label: 'Has access with no expiry' },
  { id: 'invited', label: 'Invite not accepted' },
  { id: 'none', label: 'No access left' },
];
const RESOURCES = '{n, plural, one {# resource} other {# resources}}';
const CANT_CHANGE = 'Only its owner or a manager can change this';
/** " N resources were skipped…" after a bulk change that left out grants this person can't change ('' when none). */
const skippedText = (t, n) => (n ? ` ${t('{n, plural, one {# resource was skipped: only its owner or a manager can change it.} other {# resources were skipped: only their owners or managers can change them.}}', { n })}` : '');

function relDays(t, ts, now = Date.now()) {
  const d = Math.round((endOfDay(ts) - endOfDay(now)) / DAY);
  if (d === 0) return t('today');
  if (d === 1) return t('tomorrow');
  if (d === -1) return t('yesterday');
  return d > 0 ? t('{n, plural, one {in # day} other {in # days}}', { n: d }) : t('{n, plural, one {# day ago} other {# days ago}}', { n: -d });
}

function ExpiryChip({ expires, trashed }) {
  const t = useT();
  if (trashed) return <span className="pill pill-gray">{t('In trash')}</span>;
  const st = !expires ? 'open' : expires <= Date.now() ? 'expired' : expires - Date.now() <= 7 * DAY ? 'expiring' : 'active';
  return (
    <span className={`pill ${ACCESS_STATE[st].pill}`} title={expires ? formatDateTime(expires) : t('Access never ends')}>
      <Hourglass size={11} /> {expires ? (st === 'expired' ? t('Ended {date}', { date: formatDate(expires) }) : t('Ends {date}', { date: formatDate(expires) })) : t('No end date')}
    </span>
  );
}

/** Set one expiration date for several of a guest's resources. */
function BulkExpiryDialog({ row, keys, onClose }) {
  const { api } = useDrive();
  const { toast } = useUI();
  const t = useT();
  const n = keys ? keys.length : row.resources.length;
  const single = keys && keys.length === 1 ? row.resources.find((r) => r.key === keys[0]) : null;
  const [date, setDate] = useState(toDateInput(single?.expires && single.expires > Date.now() ? single.expires : Date.now() + 30 * DAY));
  const { state } = useDrive();
  const apply = (exp) => {
    // Only the grants this person may change are sent (the server refuses the rest); the others are reported.
    const { keys: ok, skipped } = changeableGrants(state, keys ? row.resources.filter((r) => keys.includes(r.key)) : row.resources);
    if (!ok.length) { toast(t('You can’t change any of these: only their owners or managers can.'), { type: 'warning' }); onClose(); return; }
    api.setGuestExpiry(row.user.id, exp, ok);
    const done = exp && typeof exp === 'object' ? t('{n, plural, one {Access extended by # day} other {Access extended by # days}}', { n: exp.extendDays }) : exp ? t('Access now ends on {date}', { date: formatDate(exp) }) : t('Expiration removed');
    toast(`${done}${skippedText(t, skipped.length)}`, { type: skipped.length ? 'warning' : 'success' });
    onClose();
  };
  return (
    <Modal title={t('Change when access ends')} subtitle={`${row.user.name} · ${single ? single.name : t(RESOURCES, { n })}`} onClose={onClose} width={440} icon={<Hourglass size={18} />}
      footer={<><button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button><button className="btn btn-primary" disabled={!fromDateInput(date) || !!pastDateError(date)} onClick={() => apply(fromDateInput(date))}>{t('Set date')}</button></>}>
      <label className="field"><span className="field-label">{t('Access ends')}</span>
        <input className="input" type="date" value={date} min={toDateInput(Date.now())} onChange={(e) => setDate(e.target.value)} data-autofocus aria-invalid={!!pastDateError(date) || undefined} />
        {pastDateError(date) && <span className="field-error">{t(pastDateError(date))}</span>}
      </label>
      <div className="chip-row">
        {[7, 30, 90].map((d) => <button key={d} type="button" className="btn btn-secondary btn-sm" onClick={() => setDate(toDateInput(Date.now() + d * DAY))}>{t('{n, plural, one {# day from today} other {# days from today}}', { n: d })}</button>)}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => apply({ extendDays: 30 })}>{single ? t('Extend by 30 days') : t('Extend each by 30 days')}</button>
      </div>
      <p className="muted small">{t('Guests lose access at the end of that day. Expired access can be renewed here at any time.')}</p>
      <button type="button" className="link-btn" onClick={() => apply(null)}><CalendarX2 size={13} /> {t('Remove the end date (access never ends)')}</button>
    </Modal>
  );
}

function ResourceRows({ row, onChangeExpiry }) {
  const { state, api } = useDrive();
  const ui = useUI();
  const navigate = useNavigate();
  const t = useT();
  const open = (r) => {
    if (r.kind === 'team') navigate(`/team-folders/${r.id}`);
    else if (r.item.type === 'folder') navigate(folderRoute(r.item));
    else navigate(`${parentRoute(state, r.item)}?preview=${r.id}`);
  };
  if (!row.resources.length) return <div className="guest-empty muted small">{t('No files, folders or team folders are shared with {name}.', { name: row.user.name.split(' ')[0] })}</div>;
  return (
    <table className="table guest-res">
      <thead><tr><th>{t('Resource')}</th><th>{t('Access')}</th><th className="hide-sm">{t('Shared by')}</th><th>{t('Access ends')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
      <tbody>
        {row.resources.map((r) => {
          const by = state.users.find((u) => u.id === r.sharedBy);
          // Team roles: Viewer / Editor (Organizer or Admin only shown when the guest already has it).
          const roles = r.kind === 'team' ? (TEAM_ROLES.includes(r.role) ? TEAM_ROLES : [...TEAM_ROLES, r.role]) : ITEM_ROLES;
          const can = canChangeGrant(state, r); // the server only takes changes from owners and managers
          return (
            <tr key={r.key} className={r.state === 'expired' || r.trashed ? 'is-expired' : ''}>
              <td data-label={t('Resource')}>
                <div className="cell-name-inline">
                  {r.kind === 'team' ? <FolderGlyph size={22} color={r.team.color} team /> : <FileIcon item={r.item} size={22} />}
                  <div className="min0">
                    <button className="link-btn strong truncate block" onClick={() => open(r)} disabled={r.trashed}>{r.name}</button>
                    <div className="muted small truncate">{r.kind === 'team' ? <><FolderKanban size={11} /> {t('Team folder member')}</> : r.location}</div>
                  </div>
                </div>
              </td>
              <td data-label={t('Access')}>
                <select className="select select-sm" value={roles.includes(r.role) ? r.role : roles[0]} aria-label={t('Access to {name}', { name: r.name })} disabled={!can} title={can ? undefined : t(CANT_CHANGE)}
                  onChange={(e) => { api.setGuestRole(row.user.id, r.key, e.target.value); ui.toast(t(ROLE_TOAST[e.target.value] || '{name} can now open {item}', { name: row.user.name, item: r.name }), { type: 'success' }); }}>
                  {roles.map((x) => <option key={x} value={x}>{t(ROLE_LABEL[x] || x)}</option>)}
                </select>
              </td>
              <td className="hide-sm muted small" data-label={t('Shared by')}>{by?.name || '—'}{r.sharedAt ? <div>{formatDate(r.sharedAt)}</div> : null}</td>
              <td data-label={t('Access ends')}>
                <div className="guest-exp">
                  <ExpiryChip expires={r.expires} trashed={r.trashed} />
                  {!r.trashed && can && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onChangeExpiry(r)} aria-label={t('Change when access to {name} ends', { name: r.name })}>{t('Change…')}</button>}
                  {!r.trashed && can && r.expires && (
                    <button type="button" className="link-btn small" aria-label={t('Remove the end date for {name}', { name: r.name })}
                      onClick={() => {
                        const prev = r.expires;
                        const setExp = (v) => (r.kind === 'team' ? api.setMemberExpiry(r.id, row.user.id, v) : api.setShareExpiry(r.id, row.user.id, v));
                        setExp(null);
                        ui.toast(t('Access to {name} no longer ends', { name: r.name }), { type: 'success', action: { label: t('Undo'), onClick: () => setExp(prev) } });
                      }}>{t('Remove end date')}</button>
                  )}
                </div>
                {r.expires && !r.trashed && <div className="muted small">{r.state === 'expired' ? t('ended {when}', { when: relDays(t, r.expires) }) : t('ends {when}', { when: relDays(t, r.expires) })}</div>}
              </td>
              <td className="t-right guest-res-actions">
                <button className="icon-btn sm" aria-label={t('Remove access to {name}', { name: r.name })} data-tip={can ? t('Remove access') : t(CANT_CHANGE)} disabled={!can}
                  onClick={() => ui.openDialog('confirm', {
                    title: t('Remove access to “{name}”?', { name: r.name }), message: t('{name} will no longer be able to open it.', { name: row.user.name }), confirmLabel: t('Remove access'), danger: true,
                    onConfirm: () => { api.revokeGuestAccess(row.user.id, [r.key]); ui.toast(t('Removed {name}’s access to {item}', { name: row.user.name, item: r.name }), { type: 'success' }); },
                  })}><X size={15} /></button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function GuestsTab() {
  const { state, api } = useDrive();
  const ui = useUI();
  const navigate = useNavigate();
  const t = useT();
  const [q, setQ] = useState('');
  const [domain, setDomain] = useState('all');
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState(() => new Set());
  const [bulk, setBulk] = useState(null); // { row, keys }
  const rows = useMemo(() => guestRows(state), [state]);
  const server = isServerMode();
  const mailOn = useMailOn();
  // The same email a new account gets: a fresh link to choose a password (the server says whether it went out).
  const resend = async (u) => {
    try {
      await serverApi.resendWelcome(u.id);
      ui.toast(t('Invitation sent to {email}', { email: u.email }), { type: 'success' });
    } catch (e) { ui.toast(e.message || t('The invitation couldn’t be sent. Try again later.'), { type: 'error' }); }
  };
  const domains = useMemo(() => [...new Set(rows.map((r) => r.domain))].sort(), [rows]);
  const p = state.org.policies;

  const list = rows.filter((r) => {
    if (domain !== 'all' && r.domain !== domain) return false;
    if (filter === 'expiring' && !r.expiring) return false;
    if (filter === 'expired' && !r.expired) return false;
    if (filter === 'open' && !r.noExpiry) return false;
    if (filter === 'invited' && r.user.status !== 'invited') return false;
    if (filter === 'none' && r.live) return false;
    const term = q.trim().toLowerCase();
    return !term || `${r.user.name} ${r.user.email} ${r.user.dept || ''}`.toLowerCase().includes(term) || r.resources.some((x) => x.name.toLowerCase().includes(term));
  }).sort((a, b) => (a.nextExpiry || Infinity) - (b.nextExpiry || Infinity) || a.user.name.localeCompare(b.user.name));

  const totals = {
    guests: rows.length,
    domains: domains.length,
    grants: rows.reduce((s, r) => s + r.live, 0),
    expiring: rows.reduce((s, r) => s + r.expiring, 0),
    expired: rows.reduce((s, r) => s + r.expired, 0),
    open: rows.reduce((s, r) => s + r.noExpiry, 0),
  };

  const toggle = (id) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const exportCsv = () => {
    const url = URL.createObjectURL(csvBlob(guestsCsv(state, list)));
    const a = document.createElement('a'); a.href = url; a.download = 'external-collaborators.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  // Only guests' grants are purged (the same ones counted here), never members' access.
  const purge = () => ui.openDialog('confirm', {
    title: t('Remove all expired access?'), message: t('{n, plural, one {# expired grant will be deleted from files and team folders. Guests already can’t use them; this just tidies up the list.} other {# expired grants will be deleted from files and team folders. Guests already can’t use them; this just tidies up the list.}}', { n: totals.expired }),
    confirmLabel: t('Remove {n} expired', { n: totals.expired }), onConfirm: () => {
      // Only grants this admin may change are removed; the others stay listed and are reported.
      const { keys, skipped } = changeableGrants(state, rows.flatMap((r) => r.resources.filter((x) => x.state === 'expired')));
      const n = keys.length ? api.purgeExpiredAccess(rows.map((r) => r.user.id), keys) : 0;
      ui.toast(`${n ? t('{n, plural, one {# expired grant removed} other {# expired grants removed}}', { n }) : t('Nothing to remove')}${skippedText(t, skipped.length)}`, { type: skipped.length ? 'warning' : 'success' });
    },
  });
  const menu = (e, r) => {
    const rect = e.currentTarget.getBoundingClientRect();
    // Bulk changes go only to the grants this admin may change; the rest are counted and reported as skipped.
    const all = changeableGrants(state, r.resources);
    const live = changeableGrants(state, r.resources.filter((x) => x.state !== 'expired'));
    const none = () => ui.toast(t('You can’t change any of these: only their owners or managers can.'), { type: 'warning' });
    ui.showMenu({ x: rect.right - 230, y: rect.bottom + 4 }, [
      { label: t('Extend all access by 30 days'), icon: CalendarPlus, disabled: !r.resources.length, onClick: () => {
        if (!all.keys.length) { none(); return; }
        api.setGuestExpiry(r.user.id, { extendDays: 30 }, all.keys);
        ui.toast(`${t('{n, plural, one {Access to # resource extended by 30 days} other {Access to # resources extended by 30 days}}', { n: all.keys.length })}${skippedText(t, all.skipped.length)}`, { type: all.skipped.length ? 'warning' : 'success' });
      } },
      { label: t('Change when all access ends…'), icon: Hourglass, disabled: !r.resources.length, onClick: () => setBulk({ row: r, keys: null }) },
      { label: t('End all access now…'), icon: CalendarX2, disabled: !r.live, onClick: () => ui.openDialog('confirm', {
        title: t('End all of {name}’s access now?', { name: r.user.name }), message: t('{n, plural, one {Their access to # resource ends immediately. You can renew it later from this page.} other {Their access to # resources ends immediately. You can renew it later from this page.}}', { n: r.live }),
        confirmLabel: t('End access now'), danger: true,
        onConfirm: () => {
          if (!live.keys.length) { none(); return; }
          api.setGuestExpiry(r.user.id, Date.now() - 1000, live.keys);
          ui.toast(live.skipped.length ? `${t('{n, plural, one {Access to # resource ended} other {Access to # resources ended}}', { n: live.keys.length })}${skippedText(t, live.skipped.length)}` : t('{name} no longer has access', { name: r.user.name }), { type: live.skipped.length ? 'warning' : 'success' });
        },
      }) },
      // Someone who hasn't signed in yet can be sent the invitation again, when the server can email; otherwise this
      // says why instead of pretending it was sent.
      (r.user.status === 'invited' || (server && r.user.status === 'active' && !r.lastSeen)) && (server && mailOn
        ? { label: t('Resend invitation'), icon: Mail, onClick: () => resend(r.user) }
        : { label: t('Resend invitation'), icon: Mail, disabled: true, hint: t('Email isn’t set up, so invitations can’t be sent. Send {email} the sign-in address yourself.', { email: r.user.email }) }),
      { divider: true },
      r.user.status === 'disabled'
        ? { label: t('Reactivate account'), icon: CheckCircle2, onClick: () => { api.updateUser(r.user.id, { status: 'active' }); ui.toast(t('{name} reactivated', { name: r.user.name }), { type: 'success' }); } }
        : { label: t('Block sign-in…'), icon: Ban, onClick: () => ui.openDialog('confirm', {
          title: t('Block {name} from signing in?', { name: r.user.name }), message: t('They can’t sign in or open anything shared with them until you reactivate the account. Their access settings are kept.'),
          confirmLabel: t('Block sign-in'), danger: true,
          onConfirm: () => { const prev = r.user.status; api.updateUser(r.user.id, { status: 'disabled' }); ui.toast(t('{name} can no longer sign in', { name: r.user.name }), { type: 'success', action: { label: t('Undo'), onClick: () => api.updateUser(r.user.id, { status: prev || 'active' }) } }); },
        }) },
      { label: t('Remove all access…'), icon: Trash2, danger: true, disabled: !r.resources.length, onClick: () => ui.openDialog('confirm', {
        title: t('Remove all of {name}’s access?', { name: r.user.name }), message: t('{n, plural, one {They lose access to # resource. Their account stays, so you can share with them again later.} other {They lose access to # resources. Their account stays, so you can share with them again later.}}', { n: r.resources.length }),
        confirmLabel: t('Remove all access'), danger: true,
        onConfirm: () => {
          if (!all.keys.length) { none(); return; }
          const n = api.revokeGuestAccess(r.user.id, all.keys);
          ui.toast(`${t('{n, plural, one {Removed # resource from {name}} other {Removed # resources from {name}}}', { n, name: r.user.name })}${skippedText(t, all.skipped.length)}`, { type: all.skipped.length ? 'warning' : 'success' });
        },
      }) },
    ].filter(Boolean));
  };

  return (
    <>
      <div className="stat-row">
        <div className="stat"><span className="stat-label">{t('External collaborators')}</span><span className="stat-value">{totals.guests}</span></div>
        <div className="stat"><span className="stat-label">{t('Organizations')}</span><span className="stat-value">{totals.domains}</span></div>
        <div className="stat"><span className="stat-label">{t('Active grants')}</span><span className="stat-value">{totals.grants}</span></div>
        <button className={`stat stat-btn ${filter === 'expiring' ? 'on' : ''}`} onClick={() => setFilter(filter === 'expiring' ? 'all' : 'expiring')}><span className="stat-label">{t('Expiring in 7 days')}</span><span className={`stat-value ${totals.expiring ? 'warn-text' : ''}`}>{totals.expiring}</span></button>
        <button className={`stat stat-btn ${filter === 'open' ? 'on' : ''}`} onClick={() => setFilter(filter === 'open' ? 'all' : 'open')}><span className="stat-label">{t('No expiration set')}</span><span className="stat-value">{totals.open}</span></button>
      </div>

      <Section title={t('Guest access policy')} desc={t('Applies when members share with people outside the organization.')}>
        <SettingRow title={t('Default access duration')} desc={t('New guest access ends automatically after this time. Members can change it per person.')}>
          <select className="select" aria-label={t('Default access duration')} value={p.guestAccessDays ?? 30} onChange={(e) => { api.updateOrg({ policies: { guestAccessDays: Number(e.target.value) } }); ui.toast(t('Guest access policy updated'), { type: 'success' }); }}>
            {[7, 14, 30, 60, 90, 180, 0].map((d) => <option key={d} value={d}>{d ? t('{n, plural, one {# day} other {# days}}', { n: d }) : t('Never expires')}</option>)}
          </select>
        </SettingRow>
        <SettingRow title={t('External sharing')} desc={p.externalSharing ? (p.allowedDomains.trim() ? t('Allowed · only {domains}', { domains: p.allowedDomains }) : t('Allowed with any domain')) : (p.allowedDomains.trim() ? t('Turned off, except {domains}', { domains: p.allowedDomains }) : t('Turned off: members can’t add new guests.'))}>
          <button className="btn btn-secondary btn-sm" onClick={() => navigate('/admin/policies')}><Globe2 size={14} /> {t('Sharing policies')}</button>
        </SettingRow>
      </Section>

      <Section title={t('External collaborators')} desc={t('Everyone outside your organization, what they can open, and when that access ends.')}
        actions={<>
          <button className="btn btn-secondary btn-sm" onClick={purge} disabled={!totals.expired}><Eraser size={14} /> {t('Remove expired ({n})', { n: totals.expired })}</button>
          <button className="btn btn-secondary btn-sm" onClick={exportCsv} disabled={!list.length}><Download size={14} /> {t('Export CSV')}</button>
        </>}>
        {isServerMode() && <div className="banner info small">{t('Only access to files and folders you can open is listed. Guests may have other access, shared by people whose files you can’t see. Grants you don’t own or manage can’t be changed here.')}</div>}
        <div className="table-tools">
          <div className="input-icon"><Search size={15} /><input className="input" placeholder={t('Search guests or files')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search guests')} /></div>
          <select className="select" value={domain} onChange={(e) => setDomain(e.target.value)} aria-label={t('Filter by organization')}>
            <option value="all">{t('All domains')}</option>{domains.map((d) => <option key={d} value={d}>@{d}</option>)}
          </select>
          <select className="select" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t('Filter by access')}>
            {FILTERS.map((f) => <option key={f.id} value={f.id}>{t(f.label)}</option>)}
          </select>
        </div>
        <div className="table-wrap">
          <table className="table guest-table">
            <thead><tr><th style={{ width: 28 }}><span className="sr-only">{t('Avatar')}</span></th><th>{t('Guest')}</th><th className="hide-sm">{t('Domain')}</th><th>{t('Access')}</th><th>{t('Next access end')}</th><th className="hide-sm">{t('Last active')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
            <tbody>
              {list.map((r) => {
                const isOpen = open.has(r.user.id);
                return (
                  <Fragment key={r.user.id}>
                    <tr className={`guest-row ${isOpen ? 'open' : ''}`}>
                      <td><button className="icon-btn xs" onClick={() => toggle(r.user.id)} aria-expanded={isOpen} aria-label={isOpen ? t('Hide {name}’s resources', { name: r.user.name }) : t('Show {name}’s resources', { name: r.user.name })}>{isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button></td>
                      <td>
                        <button className="guest-who" onClick={() => toggle(r.user.id)}>
                          <Avatar user={r.user} size={30} />
                          <span className="min0">
                            <span className="guest-name-row">
                              <span className="strong truncate">{r.user.name}</span>
                              {r.user.status === 'invited' && <span className="pill pill-amber">{t('Invited')}</span>}
                              {r.user.status === 'disabled' && <span className="pill pill-gray">{t('Blocked')}</span>}
                            </span>
                            <span className="muted small truncate block">{r.user.email}{r.user.dept ? ` · ${r.user.dept}` : ''}</span>
                          </span>
                        </button>
                      </td>
                      <td className="hide-sm muted">@{r.domain}</td>
                      <td>
                        <span className="strong">{t(RESOURCES, { n: r.live })}</span>
                        {r.expired > 0 && <div className="muted small">{t('{n} expired', { n: r.expired })}</div>}
                      </td>
                      <td>
                        {r.nextExpiry ? <><ExpiryChip expires={r.nextExpiry} /><div className="muted small">{relDays(t, r.nextExpiry)}</div></>
                          : r.live ? <ExpiryChip expires={null} /> : <span className="muted small">{t('No active access')}</span>}
                        {r.nextExpiry && r.noExpiry > 0 && <div className="muted small">{t('+{n} with no expiry', { n: r.noExpiry })}</div>}
                      </td>
                      <td className="hide-sm muted small">{r.lastSeen ? formatDate(r.lastSeen) : r.user.status === 'invited' ? t('Never signed in') : '—'}</td>
                      <td className="t-right"><button className="icon-btn sm" onClick={(e) => menu(e, r)} aria-label={t('Actions for {name}', { name: r.user.name })}><MoreVertical size={16} /></button></td>
                    </tr>
                    {isOpen && (
                      <tr className="guest-detail"><td colSpan={7}><ResourceRows row={r} onChangeExpiry={(res) => setBulk({ row: r, keys: [res.key] })} /></td></tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          {!list.length && <EmptyState compact icon={UserRoundSearch} title={rows.length ? t('No guests match') : t('No external collaborators yet')} text={rows.length ? t('Try a different search or filter.') : t('People outside your organization appear here once something is shared with them.')} />}
        </div>
      </Section>
      {bulk && <BulkExpiryDialog row={rows.find((x) => x.user.id === bulk.row.user.id) || bulk.row} keys={bulk.keys} onClose={() => setBulk(null)} />}
    </>
  );
}
