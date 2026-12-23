import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useParams, Navigate, useNavigate } from 'react-router-dom';
import { DatabaseBackup, Activity } from 'lucide-react';
import { Users, FolderKanban, HardDrive, Building2, ShieldCheck, ScrollText, UserPlus, Search, MoreVertical, Download, Ban, CheckCircle2, Trash2, PenLine, Mail, Tag, ListPlus, Plus, Archive, MonitorSmartphone, ScanText, ShieldAlert, UserMinus, Palette, UserRoundSearch } from 'lucide-react';
import GuestsTab from '../sharing/GuestsTab';
import { useMailOn } from '../sharing/guests';
import BrandingTab from '../sharing/BrandingTab';
import { LabelChip } from '../components/dialogs/labels';
import { RetentionTab, SessionsTab, SearchTab } from './AdminSecurity';
import StorageAnalytics, { useAdminStats, StatsStatus } from './StorageAnalytics';
import DataProtectionTab from '../dlp/DataProtectionTab';
import { useDrive, useMe } from '../store/DriveStore';
import { isServerMode, serverApi } from '../data/storage';
import { KeyRound, FileSpreadsheet, FileUp, ChevronDown } from 'lucide-react';
import { makeXlsx, saveBlob } from '../utils/exporters';
import { exportRows } from '../users/userImport';
import { twoFactorOn } from '../store/account';
import { toCsv, csvBlob } from '../utils/csv';
import { useUI } from '../store/UIContext';
import { teamUsage, itemList } from '../store/selectors';
import { formatSize, formatDate, formatDateTime, fromDateInput } from '../utils/format';
import { softBreaks } from '../utils/softBreaks';
import { auditTarget, auditDetails, auditAction } from '../utils/productivity';
import PageHeader from '../components/layout/PageHeader';
import { Avatar, AvatarStack, Modal, Switch, ProgressBar, EmptyState, FolderGlyph } from '../components/common';
import { Section, SettingRow, scrollActiveTab } from './SettingsView';
import { useT } from '../i18n';
import { labelName, localizeDataTemplate } from '../data/builtinText';
import { featureAvailable } from '../components/common/availability';

const ImportUsersDialog = lazy(() => import('../users/ImportUsersDialog'));
const BackupsTab = lazy(() => import('./BackupsTab'));
const MailTab = lazy(() => import('./MailTab'));
const MonitoringTab = lazy(() => import('./MonitoringTab'));

/** Users → Excel or CSV download (the layout Import reads back). */
function exportUsers(users, format, orgName) {
  const rows = exportRows(users);
  const base = `${String(orgName || 'workdrive').replace(/[^\w-]+/g, '-').toLowerCase()}-users`;
  if (format === 'csv') saveBlob(csvBlob(toCsv(rows)), `${base}.csv`);
  else saveBlob(new Blob([makeXlsx(rows, { text: true })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${base}.xlsx`);
}

const TABS = [
  { id: 'users', label: 'Users', icon: Users },
  { id: 'teams', label: 'Teams', icon: FolderKanban },
  { id: 'storage', label: 'Storage', icon: HardDrive },
  { id: 'organization', label: 'Organization', icon: Building2 },
  { id: 'organize', label: 'Labels & fields', icon: Tag },
  { id: 'search', label: 'Search & OCR', icon: ScanText },
  { id: 'dlp', label: 'Data protection', icon: ShieldAlert },
  { id: 'policies', label: 'Permission policies', icon: ShieldCheck },
  { id: 'guests', label: 'External collaborators', icon: UserRoundSearch },
  { id: 'branding', label: 'Public page branding', icon: Palette },
  { id: 'retention', label: 'Data retention', icon: Archive },
  { id: 'sessions', label: 'Sessions & devices', icon: MonitorSmartphone },
  { id: 'audit', label: 'Audit logs', icon: ScrollText },
  { id: 'backups', label: 'Backups', icon: DatabaseBackup, server: true },
  { id: 'mail', label: 'Email', icon: Mail, server: true },
  { id: 'monitoring', label: 'Monitoring', icon: Activity, server: true },
];

/**
 * Files and bytes per owner (and the organization's total), from one pass over the items, kept until the items
 * change. The user table and the storage tab ask per row; walking every item for each row made typing in the
 * user search slow on a big workspace.
 */
const usageCache = new WeakMap();
const usageByOwner = (state) => {
  let u = usageCache.get(state.items);
  if (!u) {
    const byOwner = new Map();
    let total = 0;
    for (const i of itemList(state)) {
      if (i.type !== 'file') continue;
      total += i.size;
      const o = byOwner.get(i.ownerId) || { count: 0, bytes: 0, my: 0 };
      o.count++;
      o.bytes += i.size;
      if (!String(i.space || '').startsWith('t')) o.my += i.size; // My Folders: what the per-user quota counts
      byOwner.set(i.ownerId, o);
    }
    u = { byOwner, total };
    usageCache.set(state.items, u);
  }
  return u;
};
/**
 * Bytes someone owns: everything (`bytes`) and in their My Folders (`my`, what the per-user quota counts). On a server
 * from the server's figures (all of the workspace; see useAdminStats), else counted here.
 */
const userUsage = (state, id, server = null) => {
  if (server) { const u = server.users.find((x) => x.id === id); return { bytes: (u?.my || 0) + (u?.team || 0), my: u?.my || 0 }; }
  const o = usageByOwner(state).byOwner.get(id);
  return { bytes: o?.bytes ?? 0, my: o?.my ?? 0 };
};

/** Server mode: set a new password for someone (they are signed out everywhere). */
function ResetPasswordDialog({ user, onClose }) {
  const { toast } = useUI();
  const t = useT();
  const [pw, setPw] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mailOn = useMailOn();
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (pw.length < 8) { setError(t('Password must be at least {n} characters', { n: 8 })); return; }
    setBusy(true);
    try {
      await serverApi.resetPassword(user.id, pw);
      toast(t('Password for {email} changed. Give it to them privately; they were signed out everywhere.', { email: user.email }), { type: 'success', duration: 7000 });
      onClose();
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <Modal title={t('Reset password for {name}', { name: user.name })} onClose={onClose} width={440} icon={<KeyRound size={20} />}
      footer={<><button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button><button className="btn btn-primary" type="submit" form="reset-pw-form" disabled={busy}>{t('Set password')}</button></>}>
      <form id="reset-pw-form" className="form" onSubmit={submit}>
        <label className="field"><span className="field-label">{t('New password (at least 8 characters)')}</span><input className="input" type="text" autoComplete="off" value={pw} aria-invalid={!!error || undefined} aria-describedby={error ? 'reset-pw-err' : undefined} onChange={(e) => { setPw(e.target.value); setError(''); }} /></label>
        {pw.length > 0 && pw.length < 8 && !error && <span className="muted small" aria-live="polite">{t('{n, plural, one {# more character needed} other {# more characters needed}}', { n: 8 - pw.length })}</span>}
        <span className="muted small">{mailOn ? t('WorkDrive doesn’t email passwords: tell {name} the new password yourself. They can change it in Settings → Security.', { name: user.name.split(' ')[0] })
          : t('Email isn’t set up for WorkDrive, so tell {name} the new password yourself. They can change it in Settings → Security.', { name: user.name.split(' ')[0] })}</span>
        {error && <span id="reset-pw-err" className="field-error" role="alert">{error}</span>}
      </form>
    </Modal>
  );
}

/**
 * The confirmation to show before a role change that grants or removes Admin (who can run the whole organization),
 * or null when none is needed. Every way of changing a role (the row's role menu, Edit user, adding a user as Admin)
 * asks the same question. from: the current role (null for a new user); admins: active admins now.
 */
export function roleChangeConfirm(t, name, from, to, admins) {
  if (from === to || (to !== 'Admin' && from !== 'Admin')) return null;
  return to === 'Admin'
    ? { title: t('Make {name} an admin?', { name }), message: t('{name} will be able to manage users, policies, security and all data in the organization.', { name }), confirmLabel: t('Make admin') }
    : { title: t('Remove admin rights from {name}?', { name }), message: t('{name} will become a {role} and lose access to the Admin Console.', { name, role: t(to) }) + (admins <= 1 ? ` ${t('This is the last active admin.')}` : ''), confirmLabel: t('Change role'), danger: true };
}

function UserDialog({ user, onClose }) {
  const { state, api } = useDrive();
  const { toast, openDialog } = useUI();
  const t = useT();
  const server = isServerMode();
  const [f, setF] = useState(user ? { employeeId: '', ...user } : { name: '', email: '', employeeId: '', role: 'Member', title: '', dept: '', password: '' });
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);
  const empId = String(f.employeeId || '').trim();
  const empTaken = !!empId && state.users.some((u) => String(u.employeeId || '').trim().toLowerCase() === empId.toLowerCase() && u.id !== user?.id);
  const emailTaken = state.users.some((u) => u.email.toLowerCase() === f.email.trim().toLowerCase() && u.id !== user?.id);
  // Your own role can't be changed here (no locking yourself out), and the last active admin can't be demoted.
  const isSelf = user?.id === state.meId;
  const lastAdmin = user?.role === 'Admin' && f.role !== 'Admin' && state.users.filter((x) => x.role === 'Admin' && x.status !== 'disabled').length <= 1;
  const err = !f.name.trim() ? t('Name is required') : lastAdmin ? t('This is the last active admin. Make someone else an admin first.') : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email) ? t('Enter a valid email') : emailTaken ? t('A user with this email already exists') : empTaken ? t('Another user already has this employee ID')
    : server && !user && (f.password || '').length < 8 ? t('Set a temporary password of at least 8 characters') : null;
  const submit = (e) => {
    e.preventDefault();
    if (err || busy) return;
    // Granting or removing Admin asks first, as it does from the role menu on the user's row.
    const newRole = isSelf ? user.role : f.role;
    const admins = state.users.filter((x) => x.role === 'Admin' && x.status !== 'disabled').length;
    const ask = roleChangeConfirm(t, f.name.trim() || user?.name || '', user ? user.role : null, newRole, admins);
    if (ask) openDialog('confirm', { ...ask, onConfirm: save }, { stack: true });
    else save();
  };
  const save = async () => {
    if (server && !user) {
      // The server creates the account with a temporary password and, when email is set up, emails them a link to
      // choose their own (welcomeEmail says whether it went out); otherwise the admin passes the details on.
      setBusy(true);
      try {
        const r = await serverApi.createUser({ name: f.name.trim(), email: f.email.trim(), employeeId: empId, role: f.role, title: f.title, dept: f.dept, password: f.password });
        toast(r?.welcomeEmail
          ? t('{name} was emailed a link to choose a password. They can also sign in with {email} and the password you set.', { name: f.name.trim(), email: f.email.trim() })
          : t('{name} can now sign in with {email} and the password you set. Send them the details yourself (⋮ → Copy sign-in details).', { name: f.name.trim(), email: f.email.trim() }), { type: 'success', duration: 8000 });
        onClose();
      } catch (er) { setServerError(er.message); setBusy(false); }
      return;
    }
    if (user) { api.updateUser(user.id, { name: f.name.trim(), email: f.email.trim(), role: isSelf ? user.role : f.role, title: f.title, dept: f.dept, ...(empId !== (user.employeeId || '') ? { employeeId: empId } : {}) }); toast(t('User updated'), { type: 'success' }); }
    else { api.addUser({ name: f.name.trim(), email: f.email.trim(), employeeId: empId, role: f.role, title: f.title, dept: f.dept }); toast(t('{name} added. Use ⋮ → Copy invitation on their row to send them the sign-in details.', { name: f.name.trim() }), { type: 'success', duration: 7000 }); }
    onClose();
  };
  return (
    <Modal title={user ? t('Edit user') : server ? t('Add user') : t('Invite user')} onClose={onClose} width={480} icon={user ? <PenLine size={20} /> : <UserPlus size={20} />}
      footer={<><button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button><button className="btn btn-primary" type="submit" form="user-form" disabled={!!err || busy}>{user ? t('Save') : t('Add user')}</button></>}>
      <form id="user-form" className="form" onSubmit={submit}>
        <label className="field"><span className="field-label">{t('Full name')}</span><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="form-grid">
          <label className="field"><span className="field-label">{t('Employee ID')}</span><input className="input" value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })} maxLength={60} placeholder={t('e.g. 1001')} /></label>
          <label className="field"><span className="field-label">{t('Email')}</span><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder={`name@${state.org.domain}`} /></label>
        </div>
        <div className="form-grid">
          <label className="field"><span className="field-label">{t('Role')}</span><select className="select full" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} disabled={isSelf} title={isSelf ? t('You can’t change your own role') : undefined}><option value="Admin">{t('Admin')}</option><option value="Member">{t('Member')}</option><option value="Guest">{t('Guest')}</option></select></label>
          <label className="field"><span className="field-label">{t('Department')}</span><input className="input" value={f.dept} onChange={(e) => setF({ ...f, dept: e.target.value })} /></label>
        </div>
        <label className="field"><span className="field-label">{t('Job title')}</span><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        {server && !user && <label className="field"><span className="field-label">{t('Temporary password')}</span><input className="input" type="text" autoComplete="off" value={f.password} onChange={(e) => { setF({ ...f, password: e.target.value }); setServerError(''); }} placeholder={t('At least 8 characters')} /></label>}
        {err && (f.email || lastAdmin || empTaken) && <span className="field-error">{err}</span>}
        {serverError && <span className="field-error">{serverError}</span>}
      </form>
    </Modal>
  );
}

function UsersTab() {
  const { state, api } = useDrive();
  const ui = useUI();
  const t = useT();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('all');
  const [edit, setEdit] = useState(null); // user | 'new'
  const [resetFor, setResetFor] = useState(null);
  const [importing, setImporting] = useState(false);
  const server = isServerMode();
  const stats = useAdminStats();
  const ql = q.toLowerCase();
  const list = state.users.filter((u) => (role === 'all' || u.role === role || u.status === role) && (u.name.toLowerCase().includes(ql) || u.email.toLowerCase().includes(ql) || String(u.employeeId || '').toLowerCase().includes(ql)));
  const exportMenu = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const go = (format) => { exportUsers(list, format, state.org.name); api.logEvent('Users exported', t('{n, plural, one {# user} other {# users}}', { n: list.length }), format.toUpperCase()); };
    ui.showMenu({ x: r.left, y: r.bottom + 4 }, [
      { label: t('Excel (.xlsx)'), icon: FileSpreadsheet, onClick: () => go('xlsx') },
      { label: t('CSV (.csv)'), icon: Download, onClick: () => go('csv') },
    ]);
  };
  // Granting or removing Admin changes who can run the whole organization: confirm first.
  const changeRole = (u, role) => {
    if (role === u.role) return;
    const apply = () => { api.updateUser(u.id, { role }); ui.toast(t('{name} is now {role}', { name: u.name, role: t(role) }), { type: 'success' }); };
    const admins = state.users.filter((x) => x.role === 'Admin' && x.status !== 'disabled').length;
    const ask = roleChangeConfirm(t, u.name, u.role, role, admins);
    if (ask) ui.openDialog('confirm', { ...ask, onConfirm: apply }); else apply();
  };
  // There's no mail server yet, so the admin sends the invitation themselves: copy a ready-to-paste message.
  // Someone who already signs in gets their sign-in details, not "You've been invited" (the menu item says so too).
  const copyInvite = (u) => {
    const details = server && u.status === 'active';
    const vars = { name: u.name.split(' ')[0], org: state.org.name, url: `${window.location.origin}/login`, email: u.email };
    const text = details
      ? t('Hi {name},\n\nHere are your sign-in details for {org} WorkDrive.\nSign in at {url} with {email}.\n\nIf you have any trouble, reply to this message.', vars)
      : t('Hi {name},\n\nYou\'ve been invited to {org} WorkDrive.\nSign in at {url} with {email}.\n\nIf you have any trouble, reply to this message.', vars);
    navigator.clipboard?.writeText(text).then(
      () => {
        ui.toast(details ? t('Sign-in details for {email} copied. Paste them into an email or chat to send them.', { email: u.email }) : t('Invitation for {email} copied. Paste it into an email or chat to send it.', { email: u.email }), { type: 'success', duration: 6000 });
        api.logEvent(details ? 'Sign-in details copied' : 'Invitation copied', u.email);
      },
      () => ui.toast(t('Couldn’t copy. Your browser blocked clipboard access.'), { type: 'error' }),
    );
  };
  const menu = (e, u) => {
    const r = e.currentTarget.getBoundingClientRect();
    const self = u.id === state.meId;
    const selfHint = self ? t('You can’t change your own account') : undefined;
    ui.showMenu({ x: r.right - 200, y: r.bottom + 4 }, [
      { label: t('Edit user'), icon: PenLine, onClick: () => setEdit(u) },
      (u.status === 'invited' || (server && u.status === 'active')) && { label: server ? t('Copy sign-in details') : t('Copy invitation'), icon: Mail, onClick: () => copyInvite(u) },
      server && { label: t('Reset password…'), icon: KeyRound, disabled: self, hint: self ? t('Change your own password in Settings → Security') : undefined, onClick: () => setResetFor(u) },
      u.status === 'disabled'
        ? { label: t('Reactivate'), icon: CheckCircle2, onClick: () => { api.updateUser(u.id, { status: 'active' }); ui.toast(t('{name} reactivated', { name: u.name }), { type: 'success' }); } }
        : { label: t('Deactivate'), icon: Ban, disabled: self, hint: selfHint, onClick: () => ui.openDialog('confirm', {
          title: t('Deactivate {name}?', { name: u.name }), message: t('{name} will be signed out and won\'t be able to sign in until reactivated. Their files stay where they are.', { name: u.name }),
          confirmLabel: t('Deactivate'), danger: true,
          onConfirm: () => {
            const prev = u.status;
            api.updateUser(u.id, { status: 'disabled' });
            ui.toast(t('{name} deactivated', { name: u.name }), { type: 'success', action: { label: t('Undo'), onClick: () => api.updateUser(u.id, { status: prev }) } });
          },
        }) },
      { label: t('Offboard / transfer data…'), icon: UserMinus, disabled: self, hint: selfHint, onClick: () => ui.openDialog('offboard', { userId: u.id }) },
      { divider: true },
      { label: t('Remove user…'), icon: Trash2, danger: true, disabled: self, hint: selfHint, onClick: () => ui.openDialog('offboard', { userId: u.id, account: 'delete' }) },
    ].filter(Boolean));
  };
  return (
    <>
      <div className="stat-row user-stats">
        {[
          { key: 'total', label: t('Total users'), users: state.users },
          { key: 'active', label: t('Active'), users: state.users.filter((u) => u.status === 'active') },
          { key: 'invited', label: t('Pending invites'), users: state.users.filter((u) => u.status === 'invited') },
          { key: 'admins', label: t('Admins'), users: state.users.filter((u) => u.role === 'Admin') },
        ].map((c) => (
          <div key={c.key} className={`stat user-stat user-stat-${c.key}`}>
            <span className="stat-label">{c.label}</span>
            <div className="user-stat-row"><span className="stat-value">{c.users.length}</span>{c.users.length > 0 && <AvatarStack users={c.users} max={3} size={24} />}</div>
          </div>
        ))}
      </div>
      <Section title={t('User management')} desc={t('Invite people, assign roles and control account status.')} actions={<div className="settings-card-actions">
        <button className="btn btn-secondary btn-sm" onClick={() => setImporting(true)}><FileUp size={15} /> {t('Import')}</button>
        <button className="btn btn-secondary btn-sm" onClick={exportMenu} disabled={!list.length} aria-haspopup="menu"><Download size={15} /> {t('Export')} <ChevronDown size={13} /></button>
        <button className="btn btn-primary btn-sm" onClick={() => setEdit('new')}><UserPlus size={15} /> {server ? t('Add user') : t('Invite user')}</button>
      </div>}>
        <div className="table-tools">
          <div className="input-icon"><Search size={15} /><input className="input" aria-label={t('Search users')} placeholder={t('Search users')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <select className="select" value={role} onChange={(e) => setRole(e.target.value)} aria-label={t('Filter users')}>
            <option value="all">{t('All users')}</option><option value="Admin">{t('Admins')}</option><option value="Member">{t('Members')}</option><option value="Guest">{t('Guests')}</option><option value="invited">{t('Invited')}</option><option value="disabled">{t('Deactivated')}</option>
          </select>
        </div>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t('Users')}>
          <table className="table users-table">
            <thead><tr><th>{t('User')}</th><th className="hide-sm col-empid">{t('Employee ID')}</th><th>{t('Role')}</th><th className="hide-sm col-dept">{t('Department')}</th><th>{t('Status')}</th><th className="hide-sm col-storage">{t('Storage')}</th><th className="hide-sm col-joined">{t('Joined')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
            <tbody>
              {list.map((u) => (
                <tr key={u.id}>
                  <td><div className="cell-name-inline"><Avatar user={u} size={30} /><div className="min0"><div className="strong truncate">{u.name}{u.id === state.meId && ` ${t('(you)')}`}</div><div className="muted small truncate">{u.email}</div></div></div></td>
                  <td className="hide-sm muted col-empid">{u.employeeId || '—'}</td>
                  <td>
                    <select className="select select-sm" value={u.role} disabled={u.id === state.meId} title={u.id === state.meId ? t('You can’t change your own account') : undefined} onChange={(e) => changeRole(u, e.target.value)} aria-label={t('Role for {name}', { name: u.name })}>
                      <option value="Admin">{t('Admin')}</option><option value="Member">{t('Member')}</option><option value="Guest">{t('Guest')}</option>
                    </select>
                  </td>
                  <td className="hide-sm muted col-dept">{u.dept || '—'}</td>
                  <td><span className={`pill pill-${u.status === 'active' ? 'green' : u.status === 'invited' ? 'amber' : 'gray'}`}>{u.status === 'active' ? t('Active') : u.status === 'invited' ? t('Invited') : t('Deactivated')}</span>
                    {u.offboardedAt && <div className="muted small" title={t('Offboarded {date}', { date: formatDateTime(u.offboardedAt) })}>{t('Offboarded')}{u.offboardedTo ? ` → ${u.offboardedTo === state.meId ? t('you') : state.users.find((x) => x.id === u.offboardedTo)?.name.split(' ')[0] || t('someone')}` : ''}</div>}</td>
                  <td className="hide-sm muted col-storage">{storageCell(stats, () => formatSize(userUsage(state, u.id, stats.data).bytes))}</td>
                  <td className="hide-sm muted col-joined">{formatDate(u.joined)}</td>
                  <td className="t-right"><button className="icon-btn sm" onClick={(e) => menu(e, u)} aria-label={t('Actions for {name}', { name: u.name })}><MoreVertical size={16} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length && <EmptyState compact icon={Users} title={t('No users found')} text={t('Try a different search or filter.')} />}
        </div>
      </Section>
      {edit && <UserDialog user={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {resetFor && <ResetPasswordDialog user={resetFor} onClose={() => setResetFor(null)} />}
      {importing && <Suspense fallback={null}><ImportUsersDialog onClose={() => setImporting(false)} /></Suspense>}
    </>
  );
}

/**
 * The Users table's Storage cell: on a server only the server's figures (all of a person's files); "…" while they
 * load and "—" when they couldn't be loaded (counting here would only add up the files the admin can open).
 */
export function storageCell(stats, local) {
  if (!stats.server || stats.data) return local();
  return stats.error ? '—' : '…';
}

function TeamsTab() {
  const { state, api } = useDrive();
  const ui = useUI();
  const t = useT();
  const navigate = useNavigate();
  const stats = useAdminStats();
  return (
    <Section title={t('Team management')} desc={t('All team folders in the organization.')} actions={<button className="btn btn-primary btn-sm" onClick={() => ui.openDialog('teamCreate')}>{t('Create team folder')}</button>}>
      <div className="table-wrap" tabIndex={0} role="region" aria-label={t('Team folders')}>
        <table className="table">
          <thead><tr><th>{t('Team folder')}</th><th>{t('Members')}</th><th className="hide-sm">{t('Admins')}</th><th>{t('Storage')}</th><th className="hide-sm">{t('Quota')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
          <tbody>
            {state.teams.map((tm) => {
              // On a server, from the server's figures: the admin may not be a member of this team folder.
              const used = stats.data ? stats.data.teams.find((x) => x.id === tm.id)?.stored || 0 : teamUsage(state, tm.id);
              const users = tm.members.map((m) => state.users.find((u) => u.id === m.userId)).filter(Boolean);
              return (
                <tr key={tm.id}>
                  <td><div className="cell-name-inline"><FolderGlyph size={24} color={tm.color} team /><div className="min0"><button className="link-btn strong" onClick={() => navigate(`/team-folders/${tm.id}`)}>{tm.name}</button><div className="muted small truncate">{tm.description}</div></div></div></td>
                  <td><button className="members-btn" onClick={() => ui.openDialog('teamMembers', { teamId: tm.id })}><AvatarStack users={users} max={3} size={22} /> <span className="muted small">{users.length}</span></button></td>
                  <td className="hide-sm muted">{tm.members.filter((m) => m.role === 'Admin').map((m) => state.users.find((u) => u.id === m.userId)?.name).join(', ')}</td>
                  <td style={{ minWidth: 140 }}><div className="team-usage inline"><ProgressBar value={(used / tm.quota) * 100} /><span>{formatSize(used)}</span></div></td>
                  <td className="hide-sm">
                    <select className="select select-sm" value={tm.quota} onChange={(e) => { api.updateTeam(tm.id, { quota: Number(e.target.value) }); ui.toast(t('Quota updated'), { type: 'success' }); }} aria-label={t('Quota for {name}', { name: tm.name })}>
                      {[...new Set([10, 25, 50, 75, 100, 250, 500, 1024, 2048, 5120, (tm.quota || 0) / 1024 ** 3])].filter(Boolean).sort((a, b) => a - b).map((g) => <option key={g} value={g * 1024 ** 3}>{formatSize(g * 1024 ** 3)}</option>)}
                    </select>
                  </td>
                  <td className="t-right"><button className="btn btn-secondary btn-sm" onClick={() => ui.openDialog('teamActivity', { teamId: tm.id })}>{t('Activity')}</button></td>
                </tr>
              );
            })}
            {!state.teams.length && (
              <tr><td colSpan={6} className="table-empty">{t('No team folders yet. Create one to give a group of people a shared space for their files.')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function StorageTab() {
  const { state, api } = useDrive();
  const { toast } = useUI();
  const t = useT();
  const stats = useAdminStats();
  const waiting = stats.server && !stats.data; // a partial count from what this browser has would mislead
  // While waiting for the server's figures nothing below is shown, so don't count this browser's items for it.
  const total = stats.data ? stats.data.totals.stored : waiting ? 0 : usageByOwner(state).total;
  // My Folders only (trash included on a server): the same bytes the per-user quota counts.
  const orgQuota = Number(state.org.quota) || 0; // 0: no limit
  const users = waiting ? [] : [...state.users].map((u) => ({ u, used: userUsage(state, u.id, stats.data).my })).sort((a, b) => b.used - a.used);
  return (
    <>
      <StatsStatus stats={stats} />
      <StorageAnalytics stats={stats} />
      <Section title={t('Quotas')} desc={waiting ? '' : orgQuota > 0 ? t('{used} of {quota} used across the organization', { used: formatSize(total), quota: formatSize(orgQuota) }) : t('{used} used across the organization', { used: formatSize(total) })}>
        <SettingRow title={t('Organization storage limit')} desc={t('The most all files together may take: every My Folders and team folder. When it’s reached, nobody can add more.')}>
          <select className="select" aria-label={t('Organization storage limit')} value={orgQuota} onChange={(e) => { api.updateOrg({ quota: Number(e.target.value) }); toast(t('Organization storage limit updated'), { type: 'success' }); }}>
            <option value={0}>{t('No limit')}</option>
            {[...new Set([100, 250, 500, 1024, 2048, 5120, 10240, 51200, 102400, orgQuota / 1024 ** 3])].filter(Boolean).sort((a, b) => a - b).map((g) => <option key={g} value={g * 1024 ** 3}>{formatSize(g * 1024 ** 3)}</option>)}
          </select>
        </SettingRow>
        <SettingRow title={t('Per-user storage quota')} desc={t("Applies to each user's My Folders space.")}>
          <select className="select" aria-label={t('Per-user storage quota')} value={state.org.userQuota} onChange={(e) => { api.updateOrg({ userQuota: Number(e.target.value) }); toast(t('User quota updated'), { type: 'success' }); }}>
            {[...new Set([0.5, 1, 5, 15, 50, 100, 250, 500, 1024, (state.org.userQuota || 0) / 1024 ** 3])].filter(Boolean).sort((a, b) => a - b).map((g) => <option key={g} value={g * 1024 ** 3}>{formatSize(g * 1024 ** 3)}</option>)}
          </select>
        </SettingRow>
      </Section>
      {!waiting && <Section title={t('Usage by user')} desc={t('What each person keeps in My Folders, the space the per-user quota applies to.')}>
        <div className="usage-list">
          {users.map(({ u, used }) => (
            <div key={u.id} className="usage-row">
              <Avatar user={u} size={28} />
              <span className="usage-name truncate">{u.name}</span>
              <ProgressBar value={(used / state.org.userQuota) * 100} />
              <span className="muted small nowrap">{formatSize(used)}</span>
            </div>
          ))}
        </div>
      </Section>}
    </>
  );
}

const DATA_CENTERS = [['sg', 'Singapore (Asia Pacific)'], ['us', 'United States'], ['eu', 'Europe'], ['in', 'India'], ['au', 'Australia']];
const DOMAIN_RE = /^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/i;
const isUrl = (v) => { try { return ['http:', 'https:'].includes(new URL(v).protocol); } catch { return false; } };

function OrgTab() {
  const { state, api } = useDrive();
  const { toast, openDialog } = useUI();
  const t = useT();
  const o = state.org;
  const initial = { name: o.name, domain: o.domain, dataCenter: o.dataCenter || 'us', supportEmail: o.supportEmail || '', termsUrl: o.termsUrl || '', privacyUrl: o.privacyUrl || '' };
  const [f, setF] = useState(initial);
  const field = (k) => ({ value: f[k], onChange: (e) => setF({ ...f, [k]: e.target.value }) });
  const errors = {
    name: !f.name.trim() && t('Enter the organization name'),
    domain: !DOMAIN_RE.test(f.domain.trim()) && t('Enter a domain like company.com'),
    supportEmail: f.supportEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.supportEmail.trim()) && t('Enter a valid email address'),
    termsUrl: f.termsUrl.trim() && !isUrl(f.termsUrl.trim()) && t('Enter a full link starting with https://'),
    privacyUrl: f.privacyUrl.trim() && !isUrl(f.privacyUrl.trim()) && t('Enter a full link starting with https://'),
  };
  const invalid = Object.values(errors).some(Boolean);
  const dirty = Object.keys(initial).some((k) => f[k] !== initial[k]);
  const save = () => {
    api.updateOrg({ name: f.name.trim(), domain: f.domain.trim().toLowerCase(), dataCenter: f.dataCenter, supportEmail: f.supportEmail.trim(), termsUrl: f.termsUrl.trim(), privacyUrl: f.privacyUrl.trim() });
    toast(t('Organization updated'), { type: 'success' });
  };
  const submit = (e) => {
    e.preventDefault();
    if (invalid || !dirty) return;
    // Changing the domain changes who counts as a colleague and who's a guest, so confirm it.
    if (f.domain.trim().toLowerCase() !== String(o.domain).toLowerCase()) {
      openDialog('confirm', { title: t('Change the primary domain?'), message: t('People whose email isn’t @{domain} will count as outside the organization (guests): sharing policies and data protection will treat them that way.', { domain: f.domain.trim().toLowerCase() }), confirmLabel: t('Change domain'), danger: true, onConfirm: save });
      return;
    }
    save();
  };
  const err = (k) => errors[k] && <span className="field-error">{errors[k]}</span>;
  return (
    <Section title={t('Organization settings')} desc={t('Basic information about your organization.')}>
      <form className="form" onSubmit={submit} noValidate>
        <div className="form-grid">
          <label className="field"><span className="field-label">{t('Organization name')}</span><input className="input" {...field('name')} />{err('name')}</label>
          <label className="field"><span className="field-label">{t('Primary domain')}</span><input className="input" {...field('domain')} placeholder="company.com" />{err('domain')}</label>
          <label className="field"><span className="field-label">{t('Data center')}</span><select className="select full" {...field('dataCenter')}>{DATA_CENTERS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</select></label>
          <label className="field"><span className="field-label">{t('Support email')}</span><input className="input" type="email" {...field('supportEmail')} placeholder={`it@${o.domain}`} />{err('supportEmail') || <span className="muted small">{t('Where Help → Contact support sends requests.')}</span>}</label>
          <label className="field"><span className="field-label">{t('User Agreement link')}</span><input className="input" type="url" {...field('termsUrl')} placeholder="https://" />{err('termsUrl')}</label>
          <label className="field"><span className="field-label">{t('Privacy Policy link')}</span><input className="input" type="url" {...field('privacyUrl')} placeholder="https://" />{err('privacyUrl')}</label>
        </div>
        <p className="muted small">{t('With both links filled in, the sign-in page shows “By signing in you agree to the User Agreement and Privacy Policy”.')}</p>
        <div className="btn-row end"><button className="btn btn-primary" disabled={!dirty || invalid}>{t('Save changes')}</button></div>
      </form>
    </Section>
  );
}

/** How many items carry each label and each data template, from one pass over the items. */
export function localOrganizeUse(items) {
  const labels = new Map();
  const templates = new Map();
  for (const i of Object.values(items)) {
    for (const l of new Set(Array.isArray(i.labels) ? i.labels : [])) labels.set(l, (labels.get(l) || 0) + 1);
    const tpl = i.meta?.templateId;
    if (tpl) templates.set(tpl, (templates.get(tpl) || 0) + 1);
  }
  return { labels, templates };
}

const FIELD_TYPE_LABEL = { text: 'Text', number: 'Number', date: 'Date', select: 'Dropdown' };

function OrganizeTab() {
  const { state, api } = useDrive();
  const ui = useUI();
  const t = useT();
  const navigate = useNavigate();
  const labels = state.org.labels || [];
  const templates = useMemo(() => (state.org.dataTemplates || []).map((x) => localizeDataTemplate(x, t)), [state.org.dataTemplates, t]); // built-in names in the app's language
  const stats = useAdminStats();
  // On a server, counted there over every item (this browser only has what the admin can open). Here: one pass over
  // the items when they change, not one per label and template on every render.
  const local = useMemo(() => (stats.data ? null : localOrganizeUse(state.items)), [state.items, stats.data]);
  const labelUse = (id) => (stats.data ? stats.data.labels[id] || 0 : local.labels.get(id) || 0);
  const tplUse = (id) => (stats.data ? stats.data.templates[id] || 0 : local.templates.get(id) || 0);

  const removeLabel = (l) => {
    const n = labelUse(l.id);
    ui.openDialog('confirm', {
      title: t('Delete label “{name}”?', { name: labelName(l, t) }), message: n ? t('It will be removed from {n, plural, one {# item} other {# items}}. Files themselves are not affected.', { n }) : t('This label is not used on any items.'),
      confirmLabel: t('Delete label'), danger: true, onConfirm: () => { api.deleteLabel(l.id); ui.toast(t('Label deleted'), { type: 'success' }); },
    });
  };
  const removeTpl = (tpl) => {
    const n = tplUse(tpl.id);
    ui.openDialog('confirm', {
      title: t('Delete “{name}” template?', { name: tpl.name }), message: n ? t('Custom field values on {n, plural, one {# file} other {# files}} will be removed. Files themselves are not affected.', { n }) : t('This template is not used on any files.'),
      confirmLabel: t('Delete template'), danger: true, onConfirm: () => { api.deleteDataTemplate(tpl.id); ui.toast(t('Template deleted'), { type: 'success' }); },
    });
  };

  return (
    <>
      <Section title={t('Labels')} desc={t('Coloured tags everyone in the organization can apply to files and folders.')}
        actions={<button className="btn btn-primary btn-sm" onClick={() => ui.openDialog('labelEdit', {})}><Plus size={15} /> {t('New label')}</button>}>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t('Labels')}>
          <table className="table">
            <thead><tr><th>{t('Label')}</th><th>{t('Used on')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
            <tbody>
              {labels.map((l) => {
                const n = labelUse(l.id);
                return (
                  <tr key={l.id}>
                    <td><LabelChip label={l} /></td>
                    <td>{n ? <button className="link-btn" onClick={() => navigate(`/search?label=${l.id}`)}>{t('{n, plural, one {# item} other {# items}}', { n })}</button> : <span className="muted">{t('Not used')}</span>}</td>
                    <td className="row-actions">
                      <button className="icon-btn" onClick={() => ui.openDialog('labelEdit', { labelId: l.id })} aria-label={t('Edit {name}', { name: labelName(l, t) })} data-tip={t('Edit')}><PenLine size={15} /></button>
                      <button className="icon-btn" onClick={() => removeLabel(l)} aria-label={t('Delete {name}', { name: labelName(l, t) })} data-tip={t('Delete')}><Trash2 size={15} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!labels.length && <EmptyState compact icon={Tag} title={t('No labels yet')} text={t('Create labels such as Confidential or Approved.')} />}
        </div>
      </Section>

      <Section title={t('Data templates')} desc={t('Sets of custom fields (e.g. invoice number, due date) that people fill in on files and can search by.')}
        actions={<button className="btn btn-primary btn-sm" onClick={() => ui.openDialog('dataTemplate', {})}><Plus size={15} /> {t('New template')}</button>}>
        <div className="tpl-cards">
          {templates.map((tpl) => {
            const n = tplUse(tpl.id);
            return (
              <div key={tpl.id} className="tpl-card">
                <div className="tpl-card-head">
                  <ListPlus size={18} className="muted" />
                  <div className="grow min0"><strong className="truncate block">{tpl.name}</strong>{tpl.description && <span className="muted small truncate block">{tpl.description}</span>}</div>
                  <button className="icon-btn" onClick={() => ui.openDialog('dataTemplate', { templateId: tpl.id, inUse: n })} aria-label={t('Edit {name}', { name: tpl.name })} data-tip={t('Edit')}><PenLine size={15} /></button>
                  <button className="icon-btn" onClick={() => removeTpl(tpl)} aria-label={t('Delete {name}', { name: tpl.name })} data-tip={t('Delete')}><Trash2 size={15} /></button>
                </div>
                <div className="chip-row">{tpl.fields.map((fd) => <span key={fd.id} className="field-pill">{fd.name} · {FIELD_TYPE_LABEL[fd.type] && t(FIELD_TYPE_LABEL[fd.type])}</span>)}</div>
                <div className="small">{n ? <button className="link-btn" onClick={() => navigate(`/search?tpl=${tpl.id}`)}>{t('Used on {n, plural, one {# file} other {# files}}', { n })}</button> : <span className="muted">{t('Not used yet')}</span>}</div>
              </div>
            );
          })}
        </div>
        {!templates.length && <EmptyState compact icon={ListPlus} title={t('No data templates')} text={t('Create a template to capture structured details on files.')} />}
      </Section>
    </>
  );
}

function PoliciesTab() {
  const { state, api } = useDrive();
  const { toast } = useUI();
  const { openDialog } = useUI();
  const t = useT();
  const p = state.org.policies;
  const set = (k, v) => { api.updateOrg({ policies: { [k]: v } }); toast(t('Policy updated'), { type: 'success' }); };
  const [domains, setDomains] = useState(p.allowedDomains || '');
  useEffect(() => { setDomains(p.allowedDomains || ''); }, [p.allowedDomains]); // changed elsewhere (another admin or tab)
  const saveDomains = () => { const v = domains.trim(); setDomains(v); if (v !== (p.allowedDomains || '').trim()) set('allowedDomains', v); };
  return (
    <>
      <Section title={t('Sharing policies')} desc={t('Control how members can share files inside and outside the organization.')}>
        <SettingRow title={t('Who can create team folders')} desc={t('Team folders hold a team’s shared files. Limit creating them to admins to keep the list tidy.')}>
          <select className="select" value={p.teamCreation === 'admins' ? 'admins' : 'members'} onChange={(e) => set('teamCreation', e.target.value)} aria-label={t('Who can create team folders')}>
            <option value="members">{t('All members')}</option>
            <option value="admins">{t('Admins only')}</option>
          </select>
        </SettingRow>
        <SettingRow title={t('Allow external sharing')} desc={t('Members can share with people outside your domain.')}><Switch checked={p.externalSharing} onChange={(v) => set('externalSharing', v)} label={t('Allow external sharing')} /></SettingRow>
        <SettingRow title={t('Allow public links')} desc={t('“Anyone with the link” access for shared links.')}><Switch checked={p.publicLinks} onChange={(v) => set('publicLinks', v)} label={t('Allow public links')} /></SettingRow>
        <SettingRow title={t('Require password for public links')}><Switch checked={p.linkPasswordRequired} onChange={(v) => set('linkPasswordRequired', v)} label={t('Require password for public links')} /></SettingRow>
        <SettingRow title={t('Default link expiry')} desc={t('New public links expire after this many days.')}>
          <select className="select" aria-label={t('Default link expiry')} value={p.linkExpiryDays} onChange={(e) => set('linkExpiryDays', Number(e.target.value))}>{[0, 7, 14, 30, 90].map((d) => <option key={d} value={d}>{d ? t('{n, plural, one {# day} other {# days}}', { n: d }) : t('Never')}</option>)}</select>
        </SettingRow>
        <SettingRow title={t('Restrict downloads for viewers')} desc={t('Viewers can preview files but not download them.')}><Switch checked={p.downloadRestriction} onChange={(v) => set('downloadRestriction', v)} label={t('Restrict downloads for viewers')} /></SettingRow>
        <SettingRow title={t('Watermark public links')} desc={t('Always overlay a watermark on files opened through “Anyone with the link” shares.')}><Switch checked={!!p.watermarkPublicLinks} onChange={(v) => set('watermarkPublicLinks', v)} label={t('Watermark public links')} /></SettingRow>
        {featureAvailable('fileRequests') && <SettingRow title={t('Allow file requests')} desc={t('Members can create upload-only links that let anyone send files into a folder.')}><Switch checked={p.fileRequests !== false} onChange={(v) => set('fileRequests', v)} label={t('Allow file requests')} /></SettingRow>}
        <SettingRow title={t('Allowed external domains')} desc={t('Comma-separated. Leave empty to allow any domain. Applied when you press Enter or leave the field.')}>
          {/* Applied like every other policy on this page (no Save button): on Enter or when you leave the field. */}
          <input className="input" aria-label={t('Allowed external domains')} value={domains} onChange={(e) => setDomains(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveDomains(); } else if (e.key === 'Escape' && domains !== (p.allowedDomains || '')) { e.preventDefault(); setDomains(p.allowedDomains || ''); } }}
            onBlur={saveDomains} />
        </SettingRow>
      </Section>
      <Section title={t('Security policies')}>
        <SettingRow title={t('Enforce two-factor authentication')} desc={t('All members must set up 2FA at next sign-in.')}><Switch checked={p.twoFactor} onChange={(v) => {
          if (v && !twoFactorOn(state)) {
            openDialog('confirm', { title: t('Require two-factor authentication?'), message: t('Everyone will have to set up an authenticator app before they can keep using WorkDrive, starting with you: you’ll be taken to the setup now.'), confirmLabel: t('Require 2FA'), onConfirm: () => set('twoFactor', true) });
            return;
          }
          set('twoFactor', v);
        }} label={t('Enforce two-factor authentication')} /></SettingRow>
        <SettingRow title={t('Session timeout')}>
          <select className="select" aria-label={t('Session timeout')} value={p.sessionTimeout} onChange={(e) => set('sessionTimeout', Number(e.target.value))}>{[15, 30, 60, 240, 720].map((m) => <option key={m} value={m}>{m < 60 ? t('{n} minutes', { n: m }) : t('{n, plural, one {# hour} other {# hours}}', { n: m / 60 })}</option>)}</select>
        </SettingRow>
      </Section>
    </>
  );
}

/**
 * The Audit log's From / To days (yyyy-mm-dd) as [first, last] times, in the Settings time zone that the log's
 * times are shown in (not the browser's): an event shown on Dec 14 is kept by From = Dec 14.
 */
export function auditDayRange(from, to) {
  const start = fromDateInput(from, { endOfDay: false });
  const end = fromDateInput(to); // 23:59:59 that day
  return [start ?? -Infinity, end == null ? Infinity : end + 999];
}

function AuditTab() {
  const { state } = useDrive();
  const t = useT();
  const [q, setQ] = useState('');
  const [actor, setActor] = useState('all');
  const [action, setAction] = useState('all');
  const [from, setFrom] = useState(''); // yyyy-mm-dd, days in the Settings time zone (the one times are shown in)
  const [to, setTo] = useState('');
  const [shown, setShown] = useState(200);
  const actions = useMemo(() => [...new Set(state.audit.map((a) => a.action))].sort(), [state.audit]);
  const [fromAt, toAt] = auditDayRange(from, to);
  const list = state.audit.filter((a) => (actor === 'all' || a.actorId === actor) && (action === 'all' || a.action === action)
    && a.at >= fromAt && a.at <= toAt
    && (!q || `${a.target} ${a.details}`.toLowerCase().includes(q.toLowerCase())));
  const exportCsv = () => {
    const rows = [['Time', 'User', 'Action', 'Target', 'Details', 'IP'], ...list.map((a) => [new Date(a.at).toISOString(), state.users.find((u) => u.id === a.actorId)?.name || '', a.action, a.target, a.details || '', a.ip])];
    const csv = toCsv(rows); // escapes formula-like cells, e.g. a file name starting with "="
    const url = URL.createObjectURL(csvBlob(csv));
    const el = document.createElement('a'); el.href = url; el.download = 'audit-log.csv'; el.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  return (
    <Section title={t('Audit logs')} desc={t('A record of activity across your organization.')} actions={<button className="btn btn-secondary btn-sm" onClick={exportCsv}><Download size={14} /> {t('Export CSV')}</button>}>
      <div className="table-tools">
        <div className="input-icon"><Search size={15} /><input className="input" aria-label={t('Search the audit log')} placeholder={t('Search target or details')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select className="select" value={actor} onChange={(e) => setActor(e.target.value)} aria-label={t('Filter by user')}><option value="all">{t('All users')}</option>{state.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
        <select className="select" value={action} onChange={(e) => setAction(e.target.value)} aria-label={t('Filter by action')}><option value="all">{t('All actions')}</option>{actions.map((a) => <option key={a} value={a}>{auditAction(t, a)}</option>)}</select>
        <input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label={t('From date')} />
        <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label={t('To date')} />
      </div>
      <p className="muted small" aria-live="polite">{t('{n, plural, one {# event} other {# events}}', { n: list.length })}{list.length > shown ? ` · ${t('showing the newest {n}', { n: shown })}` : ''}</p>
      {/* Fits a laptop screen (1366 px) without scrolling sideways: Target and Details wrap, the IP sits under the user. */}
      <div className="table-wrap" tabIndex={0} role="region" aria-label={t('Audit logs')}>
        <table className="table audit-table">
          <thead><tr><th>{t('Time')}</th><th>{t('User')}<span className="hide-sm"> · {t('IP address')}</span></th><th>{t('Action')}</th><th>{t('Target')}</th><th className="hide-sm">{t('Details')}</th></tr></thead>
          <tbody>
            {list.slice(0, shown).map((a) => {
              const u = state.users.find((x) => x.id === a.actorId);
              return (
                <tr key={a.id}>
                  <td className="muted audit-time">{formatDateTime(a.at)}</td>
                  <td className="audit-user"><span className="cell-owner"><Avatar user={u} size={28} /><span className="min0"><span className="truncate block">{u?.name || (a.actorId ? t('Removed user') : t('Someone'))}</span>{a.ip && <span className="hide-sm block small muted mono truncate">{a.ip}</span>}</span></span></td>
                  <td><span className="pill pill-gray audit-action">{auditAction(t, a.action)}</span></td>
                  <td className="audit-text" title={auditTarget(t, a.target)}><div className="audit-clamp">{softBreaks(auditTarget(t, a.target))}</div></td>
                  <td className="hide-sm muted audit-text" title={auditDetails(t, a.details) || undefined}><div className="audit-clamp">{softBreaks(auditDetails(t, a.details))}</div></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!list.length && <EmptyState compact icon={ScrollText} title={t('No matching events')} />}
      </div>
      {list.length > shown && <div style={{ textAlign: 'center', marginTop: 8 }}><button className="btn btn-secondary btn-sm" onClick={() => setShown((n) => n + 500)}>{t('Show more')}</button></div>}
    </Section>
  );
}

export default function AdminView() {
  const { tab = 'users' } = useParams();
  const me = useMe();
  const t = useT();
  const navRef = useRef(null);
  useEffect(() => { scrollActiveTab(navRef.current); }, [tab]);
  if (me?.role !== 'Admin') return <div className="page"><EmptyState heading="h1" icon={ShieldCheck} title={t('Admins only')} text={t('You need administrator access to manage the organization.')} action={<Link className="btn btn-primary" to="/folders">{t('Go to My Folders')}</Link>} /></div>;
  const tabs = TABS.filter((x) => !x.server || isServerMode());
  if (!tabs.find((x) => x.id === tab)) return <Navigate to="/admin/users" replace />;
  const Panel = { backups: BackupsTab, mail: MailTab, monitoring: MonitoringTab, users: UsersTab, teams: TeamsTab, storage: StorageTab, organization: OrgTab, organize: OrganizeTab, policies: PoliciesTab, retention: RetentionTab, sessions: SessionsTab, search: SearchTab, dlp: DataProtectionTab, guests: GuestsTab, branding: BrandingTab, audit: AuditTab }[tab];
  return (
    <div className="page admin-console">
      <PageHeader title={t('Admin Console')} subtitle={t('Manage users, teams, storage and security for your organization.')} />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('Admin sections')} ref={navRef}>
          {tabs.map((x) => <NavLink key={x.id} to={`/admin/${x.id}`} className={({ isActive }) => `settings-link ${isActive ? 'active' : ''}`}><x.icon size={16} /> {t(x.label)}</NavLink>)}
        </nav>
        <div className="settings-content wide"><Suspense fallback={null}><Panel /></Suspense></div>
      </div>
    </div>
  );
}
