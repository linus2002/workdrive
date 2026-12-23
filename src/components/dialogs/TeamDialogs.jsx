import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, UserPlus, X, PenLine, Activity, Search } from 'lucide-react';
import { useDrive } from '../../store/DriveStore';
import { useUI } from '../../store/UIContext';
import { formatDate } from '../../utils/format';
import { teamRoleOf } from '../../store/selectors';
import { isGuest, sharingPolicyBlock, defaultGuestExpiry } from '../../sharing/guests';
import { checkSpaceShare } from '../../dlp/dlp';
import { Modal, Avatar, RoleSelect, EmptyState } from '../common';
import { colourName } from './labels';
import { useT } from '../../i18n';
import { isServerMode } from '../../data/storage';

const TEAM_ROLES = ['Admin', 'Organizer', 'Editor', 'Viewer'];
const ROLE_DESC = { Admin: 'Full control, manage members & settings', Organizer: 'Manage files and members', Editor: 'Add and edit files', Viewer: 'View and download only' };
/**
 * Outside guests (role Guest) can be team Editors or Viewers only: Organizers and Admins add people, which would share
 * the whole team folder outside the organization (the server refuses it too). A higher role they already have is still
 * listed, so the select shows it.
 */
const GUEST_TEAM_ROLES = ['Editor', 'Viewer'];
export const teamRolesFor = (u, current = null) => (u?.role !== 'Guest' ? TEAM_ROLES
  : TEAM_ROLES.filter((r) => GUEST_TEAM_ROLES.includes(r) || r === current));
/** The role a person is added with: a guest picked with Admin or Organizer gets Editor. */
export const teamRoleToAdd = (u, role) => (u?.role === 'Guest' && !GUEST_TEAM_ROLES.includes(role) ? 'Editor' : role);
const COLORS = ['#1686D9', '#D946EF', '#0EA5A4', '#16A34A', '#EA7A1A', '#6366F1', '#E5484D', '#A16207'];

function MemberPicker({ exclude, onAdd }) {
  const { state } = useDrive();
  const t = useT();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('Editor');
  const options = state.users.filter((u) => !exclude.includes(u.id) && u.status !== 'disabled' && (u.name.toLowerCase().includes(q.toLowerCase()) || u.email.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="member-picker">
      <div className="member-picker-row">
        {/* Enter picks the first person listed: the picker sits inside the Create form, which Enter would submit. */}
        <div className="input-icon grow"><Search size={15} /><input className="input" placeholder={t('Search people in your organization')} aria-label={t('Search people in your organization')} value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key !== 'Enter') return; e.preventDefault(); if (q.trim() && options[0]) { onAdd(options[0].id, teamRoleToAdd(options[0], role)); setQ(''); } }} /></div>
        <RoleSelect value={role} onChange={setRole} roles={TEAM_ROLES} />
      </div>
      <div className="member-options">
        {options.length === 0 && <div className="muted small pad">{t('No more people to add.')}</div>}
        {options.map((u) => (
          <button key={u.id} type="button" className="suggest-row" onClick={() => onAdd(u.id, teamRoleToAdd(u, role))}>
            <Avatar user={u} size={28} />
            <span className="min0 grow"><span className="strong">{u.name}</span><span className="muted small block truncate">{u.email}</span></span>
            <UserPlus size={16} className="muted" />
          </button>
        ))}
      </div>
    </div>
  );
}

export function TeamCreateDialog({ onClose }) {
  const { state, api } = useDrive();
  const { toast } = useUI();
  const navigate = useNavigate();
  const t = useT();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(COLORS[0]);
  const [members, setMembers] = useState([]);
  const [touched, setTouched] = useState(false);
  const exists = state.teams.some((x) => x.name.toLowerCase() === name.trim().toLowerCase());
  const err = !name.trim() ? t('Team folder name is required') : exists ? t('A team folder with this name already exists') : null;
  const submit = (e) => {
    e?.preventDefault();
    setTouched(true);
    if (err) return;
    const id = api.createTeam({ name: name.trim(), description: description.trim(), members, color });
    toast(t('Team folder "{name}" created', { name: name.trim() }), { type: 'success' });
    onClose();
    navigate(`/team-folders/${id}`);
  };
  return (
    <Modal title={t('Create team folder')} onClose={onClose} width={560} icon={<Users size={20} />}
      footer={<>
        <button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn btn-primary" onClick={submit} disabled={touched && !!err}>{t('Create')}</button>
      </>}>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span className="field-label">{t('Team folder name')}</span>
          <input className={`input ${touched && err ? 'invalid' : ''}`} value={name} onChange={(e) => { setName(e.target.value); setTouched(true); }} placeholder={t('e.g. Customer Success')} />
          {touched && err && <span className="field-error">{err}</span>}
        </label>
        <label className="field">
          <span className="field-label">{t('Description')} <span className="muted">{t('(optional)')}</span></span>
          <textarea className="input textarea" rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('What will this team store here?')} />
        </label>
        <div className="field">
          <span className="field-label">{t('Colour')}</span>
          <div className="color-row" role="group" aria-label={t('Team folder colour')}>
            {COLORS.map((c) => <button type="button" key={c} className={`color-dot ${color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={colourName(c)} aria-pressed={color === c} />)}
          </div>
        </div>
        <div className="field">
          <span className="field-label">{t('Members ({n})', { n: members.length + 1 })}</span>
          <div className="member-list">
            <div className="access-row"><Avatar user={state.users.find((u) => u.id === state.meId)} size={26} /><span className="grow">{t('You')}</span><span className="muted small">{t('Admin')}</span></div>
            {members.map((m) => {
              const u = state.users.find((x) => x.id === m.userId);
              return (
                <div key={m.userId} className="access-row">
                  <Avatar user={u} size={26} /><span className="grow truncate">{u.name}</span>
                  <RoleSelect small value={m.role} roles={teamRolesFor(u, m.role)} onChange={(r) => setMembers(members.map((x) => (x.userId === m.userId ? { ...x, role: r } : x)))} />
                  <button type="button" className="icon-btn sm" onClick={() => setMembers(members.filter((x) => x.userId !== m.userId))} aria-label={t('Remove {name}', { name: u.name })}><X size={15} /></button>
                </div>
              );
            })}
          </div>
          <MemberPicker exclude={[state.meId, ...members.map((m) => m.userId)]} onAdd={(userId, role) => {
            // Guests follow the same rules as when they're added later: sharing policy, and time-limited access.
            const u = state.users.find((x) => x.id === userId);
            if (!isGuest(state, u)) { setMembers([...members, { userId, role }]); return; }
            const why = sharingPolicyBlock(state, u.email);
            if (why) { toast(why, { type: 'error' }); return; }
            const expires = defaultGuestExpiry(state);
            setMembers([...members, { userId, role, ...(expires ? { expires, sharedAt: Date.now(), sharedBy: state.meId } : {}) }]);
            if (expires) toast(t('{name} is a guest: access ends {date}', { name: u.name, date: formatDate(expires) }), { type: 'info' });
          }} />
        </div>
      </form>
    </Modal>
  );
}

/** Team admins and organizers manage members; so do organization admins, even when they aren't in the team (the server allows it). */
export const canManageTeamMembers = (state, myRole) =>
  myRole === 'admin' || myRole === 'organizer' || state.users.find((u) => u.id === state.meId)?.role === 'Admin';

export function TeamMembersDialog({ teamId, onClose }) {
  const { state, api } = useDrive();
  const { toast, openDialog } = useUI();
  const t = useT();
  const team = state.teams.find((x) => x.id === teamId);
  const [adding, setAdding] = useState(false);
  if (!team) return null;
  const myRole = teamRoleOf(state, team.id); // null when not a member or the membership expired
  const canManage = canManageTeamMembers(state, myRole);
  const admins = team.members.filter((m) => m.role === 'Admin').length;
  const rank = (r) => TEAM_ROLES.length - TEAM_ROLES.indexOf(r); // Admin highest
  const changeRole = (m, u, role) => {
    if (role === m.role) return;
    const apply = () => { api.setTeamMemberRole(team.id, m.userId, role); toast(t('{name} is now {role}', { name: u.name, role: t(role) }), { type: 'success' }); };
    const self = m.userId === state.meId;
    const demoting = rank(role) < rank(m.role);
    if (demoting && (self || m.role === 'Admin')) {
      openDialog('confirm', {
        title: self ? t('Change your own role to {role}?', { role: t(role) }) : t('Change {name} from Admin to {role}?', { name: u.name, role: t(role) }),
        message: self
          ? (rank(role) < rank('Organizer')
            ? t('You’ll lose your {role} permissions in "{team}" and won’t be able to manage members or undo this yourself.', { role: t(m.role), team: team.name })
            : t('You’ll lose your {role} permissions in "{team}".', { role: t(m.role), team: team.name }))
          : t('{name} will no longer be able to manage members and settings of "{team}".', { name: u.name, team: team.name }),
        confirmLabel: t('Change role'), danger: true,
        onConfirm: apply,
      });
      return;
    }
    apply();
  };
  return (
    <Modal title={t('{team} · Members', { team: team.name })} subtitle={t('{n, plural, one {# member} other {# members}}', { n: team.members.length })} onClose={onClose} width={580} icon={<Users size={20} />}
      footer={<>
        <span className="grow muted small">{canManage ? t('Changes are saved automatically.') : t('Only admins and organizers can manage members.')}</span>
        <button className="btn btn-primary" onClick={onClose}>{t('Done')}</button>
      </>}>
      {canManage && (adding ? (
        <div className="add-panel">
          <div className="row-between"><strong>{t('Add members')}</strong><button className="link-btn" onClick={() => setAdding(false)}>{t('Close')}</button></div>
          <MemberPicker exclude={team.members.map((m) => m.userId)} onAdd={(userId, role) => {
            const u = state.users.find((x) => x.id === userId);
            const guest = isGuest(state, u);
            const add = () => {
              // Guests get time-limited access, as when sharing a file with them.
              const expires = guest ? defaultGuestExpiry(state) : null;
              api.addTeamMembers(team.id, [{ userId, role, ...(expires ? { expires, sharedAt: Date.now(), sharedBy: state.meId } : {}) }]);
              // On a server the server tells the person who was added; this local note is for the browser-only demo.
              if (!isServerMode()) api.pushNotification({ type: 'team', to: u.id, actorId: state.meId, text: `added ${u.name} to "${team.name}" as ${role}`, link: `/team-folders/${team.id}` });
              toast(expires ? t('{name} added as {role} until {date}', { name: u.name, role: t(role), date: formatDate(expires) }) : t('{name} added as {role}', { name: u.name, role: t(role) }), { type: 'success' });
            };
            if (!guest) { add(); return; }
            // Adding a guest shares the whole team folder outside the organization: same rules as the Share dialog.
            const why = sharingPolicyBlock(state, u.email);
            if (why) { toast(why, { type: 'error' }); return; }
            const verdict = checkSpaceShare(state, team.id, 'external');
            if (verdict.decision === 'block') {
              api.logEvent('Share blocked (DLP)', team.name, `Add guest ${u.email} · ${verdict.files.length} file(s) with sensitive data`, { teamId: team.id });
              toast(t('{n, plural, one {Can’t add {name}: "{team}" contains # file with sensitive data} other {Can’t add {name}: "{team}" contains # files with sensitive data}}', { n: verdict.files.length, name: u.name, team: team.name }), { type: 'error', duration: 7000 });
              return;
            }
            if (verdict.decision === 'warn') {
              openDialog('confirm', {
                title: t('Share sensitive files outside the organization?'),
                message: t('{n, plural, one {"{team}" contains # file with sensitive data. {name} ({email}) is outside {org}.} other {"{team}" contains # files with sensitive data. {name} ({email}) is outside {org}.}}', { n: verdict.files.length, team: team.name, name: u.name, email: u.email, org: state.org.name }),
                confirmLabel: t('Add anyway'), danger: true,
                onConfirm: () => { api.logEvent('DLP warning overridden', team.name, `Added guest ${u.email}`, { teamId: team.id }); add(); },
              });
              return;
            }
            add();
          }} />
        </div>
      ) : (
        <button className="btn btn-secondary" onClick={() => setAdding(true)}><UserPlus size={15} /> {t('Add members')}</button>
      ))}
      <div className="member-list roomy">
        {team.members.map((m) => {
          const u = state.users.find((x) => x.id === m.userId);
          if (!u) return null;
          const lastAdmin = m.role === 'Admin' && admins === 1;
          return (
            <div key={m.userId} className="access-row big">
              <Avatar user={u} size={34} />
              <div className="grow min0">
                <div className="strong truncate">{u.name}{u.id === state.meId && ` ${t('(you)')}`}</div>
                <div className="muted small truncate">{u.email}</div>
              </div>
              {canManage && !lastAdmin ? (
                <>
                  <select className="select select-sm" value={m.role} onChange={(e) => changeRole(m, u, e.target.value)} title={t(ROLE_DESC[m.role])} aria-label={t('Role for {name}', { name: u.name })}>
                    {teamRolesFor(u, m.role).map((r) => <option key={r} value={r}>{t(r)}</option>)}
                  </select>
                  <button className="icon-btn sm" onClick={() => openDialog('confirm', {
                    title: t('Remove {name}?', { name: u.name }), message: t('{name} will lose access to all files in "{team}".', { name: u.name, team: team.name }), confirmLabel: t('Remove'), danger: true,
                    onConfirm: () => { api.removeTeamMember(team.id, m.userId); toast(t('{name} removed', { name: u.name }), { type: 'success' }); },
                  })} aria-label={t('Remove {name}', { name: u.name })} data-tip={t('Remove member')}><X size={15} /></button>
                </>
              ) : <span className="pill pill-gray" title={lastAdmin ? t('A team folder needs at least one admin') : t(ROLE_DESC[m.role])}>{t(m.role)}</span>}
            </div>
          );
        })}
      </div>
      <div className="role-legend">
        {TEAM_ROLES.map((r) => <div key={r}><strong>{t(r)}</strong> — {t(ROLE_DESC[r])}</div>)}
      </div>
    </Modal>
  );
}

export function TeamRenameDialog({ teamId, onClose }) {
  const { state, api } = useDrive();
  const { toast } = useUI();
  const t = useT();
  const team = state.teams.find((x) => x.id === teamId);
  const [name, setName] = useState(team?.name || '');
  const [description, setDescription] = useState(team?.description || '');
  if (!team) return null;
  const err = !name.trim() ? t('Name is required') : state.teams.some((x) => x.id !== teamId && x.name.toLowerCase() === name.trim().toLowerCase()) ? t('Name already in use') : null;
  const submit = (e) => {
    e.preventDefault();
    if (err) return;
    api.updateTeam(teamId, { name: name.trim(), description: description.trim() });
    toast(t('Team folder updated'), { type: 'success' });
    onClose();
  };
  return (
    <Modal title={t('Rename team folder')} onClose={onClose} width={460} icon={<PenLine size={20} />}
      footer={<><button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button><button className="btn btn-primary" type="submit" form="team-rename" disabled={!!err}>{t('Save')}</button></>}>
      <form id="team-rename" className="form" onSubmit={submit}>
        <label className="field"><span className="field-label">{t('Name')}</span><input className={`input ${err ? 'invalid' : ''}`} value={name} onChange={(e) => setName(e.target.value)} />{err && <span className="field-error">{err}</span>}</label>
        <label className="field"><span className="field-label">{t('Description')}</span><textarea className="input textarea" rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      </form>
    </Modal>
  );
}

/**
 * A team folder's activity: entries for the team, or for items in it, by id (a file elsewhere with the same name as
 * one here has its own history). Names are only used for old entries recorded without ids.
 */
export function teamActivityEntries(state, team, max = 60) {
  if (!team) return [];
  const inTeam = Object.values(state.items).filter((i) => i.space === team.id);
  const ids = new Set(inTeam.map((i) => i.id));
  const names = new Set(inTeam.map((i) => i.name));
  return state.audit.filter((a) => {
    if (a.teamId === team.id) return true;
    if (a.itemId || a.itemIds) return ids.has(a.itemId) || !!a.itemIds?.some((id) => ids.has(id));
    if (a.teamId) return false;
    return a.target === team.name || a.details === team.name || names.has(a.target);
  }).slice(0, max);
}

export function TeamActivityDialog({ teamId, onClose }) {
  const { state } = useDrive();
  const t = useT();
  const team = state.teams.find((x) => x.id === teamId);
  const entries = useMemo(() => teamActivityEntries(state, team), [state.items, state.audit, team]); // eslint-disable-line react-hooks/exhaustive-deps -- reads only these
  if (!team) return null;
  return (
    <Modal title={t('{team} · Activity', { team: team.name })} onClose={onClose} width={560} icon={<Activity size={20} />}>
      {entries.length === 0 ? <EmptyState compact icon={Activity} title={t('No activity yet')} text={t('Uploads, edits and membership changes will appear here.')} /> : (
        <ul className="activity-list roomy">
          {entries.map((a) => {
            const u = state.users.find((x) => x.id === a.actorId);
            return (
              <li key={a.id}>
                <Avatar user={u} size={30} />
                <div className="min0 grow">
                  <div><strong>{u?.id === state.meId ? t('You') : u?.name || t('System')}</strong> {t(a.action).toLowerCase()} <strong>{a.target}</strong></div>
                  {a.details && <div className="muted small">{a.details}</div>}
                </div>
                <span className="muted small nowrap">{formatDate(a.at)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
