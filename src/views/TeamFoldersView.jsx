import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Users, MoreVertical, UserPlus, PenLine, Activity, Trash2, FolderOpen, LayoutGrid, List } from 'lucide-react';
import { useDrive } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { teamUsage, canManage, teamRoleOf } from '../store/selectors';
import { formatSize, formatDate } from '../utils/format';
import PageHeader from '../components/layout/PageHeader';
import { AvatarStack, Avatar, FolderGlyph, ProgressBar, EmptyState } from '../components/common';
import { useT } from '../i18n';
import { useListView } from '../utils/listView';

export default function TeamFoldersView() {
  const t = useT();
  const { state, api } = useDrive();
  // Permission policies → Who can create team folders (the server checks this too).
  const orgRole = state.users.find((u) => u.id === state.meId)?.role;
  const canCreate = orgRole === 'Admin' || (orgRole !== 'Guest' && state.org.policies?.teamCreation !== 'admins');
  const ui = useUI();
  const navigate = useNavigate();
  const [scope, setScope] = useState('mine');
  const [view, setView] = useListView('wd-view:team-folders', state.settings.defaultView);
  // Guests are only sent the team folders they belong to (the server filters the rest), so "none" means none of theirs.
  const guest = orgRole === 'Guest';

  const teams = useMemo(() => state.teams.filter((tm) => scope === 'all' || tm.members.some((m) => m.userId === state.meId)), [state.teams, scope, state.meId]);
  // Role only while the membership is active (an expired membership gives no access).
  const myRole = (tm) => { const r = teamRoleOf(state, tm.id); return r ? r[0].toUpperCase() + r.slice(1) : null; };
  const expired = (tm) => !teamRoleOf(state, tm.id) && tm.members.some((m) => m.userId === state.meId);
  const openTeam = (tm) => (myRole(tm) ? navigate(`/team-folders/${tm.id}`)
    : ui.toast(expired(tm) ? t('Your access to "{name}" has expired. Ask a team admin to extend it.', { name: tm.name }) : t('You\'re not a member of "{name}". Ask a team admin to add you.', { name: tm.name }), { type: 'warning' }));
  const rolePill = (tm, role) => (role ? <span className={`pill pill-${role === 'Admin' ? 'blue' : 'gray'}`}>{t(role)}</span>
    : expired(tm) ? <span className="pill pill-amber" title={t('Your membership has expired')}>{t('Access expired')}</span> : null);

  const menu = (e, tm) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const role = teamRoleOf(state, tm.id) || '';
    ui.showMenu({ x: r.right - 210, y: r.bottom + 4 }, [
      { label: t('Open'), icon: FolderOpen, onClick: () => openTeam(tm), disabled: !role, hint: !role ? (expired(tm) ? t('Your access has expired') : t('You’re not a member of this team folder')) : undefined },
      { label: canManage(role) ? t('Manage members') : t('View members'), icon: UserPlus, onClick: () => ui.openDialog('teamMembers', { teamId: tm.id }) },
      { label: t('Rename'), icon: PenLine, onClick: () => ui.openDialog('teamRename', { teamId: tm.id }), disabled: !canManage(role), hint: !canManage(role) ? t('Only team admins and organizers can rename') : undefined },
      { label: t('View activity'), icon: Activity, onClick: () => ui.openDialog('teamActivity', { teamId: tm.id }) },
      { divider: true },
      { label: t('Delete'), icon: Trash2, danger: true, disabled: role !== 'admin', hint: role !== 'admin' ? t('Only team admins can delete a team folder') : undefined, onClick: () => ui.openDialog('confirm', {
        title: t('Delete "{name}"?', { name: tm.name }), message: t("{n, plural, one {All files in this team folder will be permanently deleted for all # members. This can't be undone.} other {All files in this team folder will be permanently deleted for all # members. This can't be undone.}}", { n: tm.members.length }), confirmLabel: t('Delete team folder'), danger: true,
        confirmText: tm.name, confirmPrompt: (() => { const [pre, post] = t('Type the team folder name {name} to confirm', { name: '\u0000' }).split('\u0000'); return <>{pre}<strong>{tm.name}</strong>{post}</>; })(),
        onConfirm: () => { const r = api.deleteTeam(tm.id); if (!r.deleted) { ui.toast(t("{n, plural, one {Can't delete: # item is on legal hold. Release the hold first.} other {Can't delete: # items are on legal hold. Release the hold first.}}", { n: r.held }), { type: 'error', duration: 7000 }); return; } ui.toast(t('Team folder deleted'), { type: 'success' }); },
      }) },
    ]);
  };

  return (
    <div className="page">
      <PageHeader title={t('Team Folders')} subtitle={t('Shared spaces where teams store, organize and collaborate on files.')}
        actions={canCreate && <button className="btn btn-primary" onClick={() => ui.openDialog('teamCreate')} aria-label={t('Create team folder')} data-tip={t('Create team folder')}><Plus size={16} /> <span className="btn-text">{t('Create team folder')}</span></button>}>
        <div className="file-toolbar plain">
          {!guest && (
            <div className="seg" role="radiogroup" aria-label={t('Scope')}>
              <button role="radio" aria-checked={scope === 'mine'} className={scope === 'mine' ? 'active' : ''} onClick={() => setScope('mine')}>{t('My team folders')}</button>
              <button role="radio" aria-checked={scope === 'all'} className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>{t('All in organization')}</button>
            </div>
          )}
          <div className="toolbar-right">
            <div className="view-switch" role="radiogroup" aria-label={t('Layout')}>
              <button role="radio" aria-checked={view === 'list'} className={view === 'list' ? 'active' : ''} onClick={() => setView('list')} aria-label={t('List view')} data-tip={t('List view')}><List size={16} /></button>
              <button role="radio" aria-checked={view === 'grid'} className={view === 'grid' ? 'active' : ''} onClick={() => setView('grid')} aria-label={t('Grid view')} data-tip={t('Grid view')}><LayoutGrid size={16} /></button>
            </div>
          </div>
        </div>
      </PageHeader>
      <div className="page-scroll">
        {teams.length === 0 && (guest
          ? <EmptyState icon={Users} title={t('No team folders shared with you')} text={t('When someone adds you to a team folder, it appears here.')} />
          : scope === 'mine' && state.teams.length > 0
          // Other teams exist, you're just not in one: point to them (and offer Create only when you may).
          ? <EmptyState icon={Users} title={t('You’re not in any team folders yet')} text={t('See the team folders in your organization, and ask a team admin to add you.')}
            action={<div className="btn-row center"><button className="btn btn-primary" onClick={() => setScope('all')}>{t('All in organization')}</button>{canCreate && <button className="btn btn-secondary" onClick={() => ui.openDialog('teamCreate')}>{t('Create team folder')}</button>}</div>} />
          : <EmptyState icon={Users} title={t('No team folders')} text={canCreate ? t('Create a team folder to collaborate with your teammates.') : t('Your organization doesn’t have any team folders yet.')} action={canCreate ? <button className="btn btn-primary" onClick={() => ui.openDialog('teamCreate')}>{t('Create team folder')}</button> : null} />)}
        {view === 'grid' ? (
          <div className="team-grid">
            {teams.map((tm) => {
              const used = teamUsage(state, tm.id);
              const members = tm.members.map((m) => state.users.find((u) => u.id === m.userId)).filter(Boolean);
              const role = myRole(tm);
              return (
                // The card isn't a button itself (a button can't hold another): its name is the button that opens
                // it, and the ⋮ menu is a separate button next to it. A click anywhere on the card still opens it.
                <div key={tm.id} className="team-card" onClick={() => openTeam(tm)}>
                  <div className="team-card-top">
                    <FolderGlyph size={38} color={tm.color} team />
                    <button className="icon-btn sm" onClick={(e) => menu(e, tm)} aria-label={t('Options for {name}', { name: tm.name })}><MoreVertical size={16} /></button>
                  </div>
                  <button type="button" className="team-name team-name-btn" onClick={(e) => { e.stopPropagation(); openTeam(tm); }}>{tm.name}</button>

                  <div className="team-desc">{tm.description}</div>
                  <div className="team-meta">
                    <AvatarStack users={members} max={4} size={24} />
                    {rolePill(tm, role) || <span className="pill pill-gray">{t('Not a member')}</span>}
                  </div>
                  <div className="team-usage"><ProgressBar value={(used / tm.quota) * 100} /><span>{t('{used} of {quota}', { used: formatSize(used), quota: formatSize(tm.quota) })}</span></div>
                </div>
              );
            })}
          </div>
        ) : teams.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{t('Team folder')}</th><th>{t('Members')}</th><th className="hide-sm">{t('Owner')}</th><th className="hide-sm">{t('Storage')}</th><th>{t('Your role')}</th><th className="hide-sm">{t('Created')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
              <tbody>
                {teams.map((tm) => {
                  const used = teamUsage(state, tm.id);
                  const members = tm.members.map((m) => state.users.find((u) => u.id === m.userId)).filter(Boolean);
                  const owner = state.users.find((u) => u.id === tm.ownerId);
                  const role = myRole(tm);
                  return (
                    <tr key={tm.id} className="clickable" tabIndex={0} onClick={() => openTeam(tm)} onKeyDown={(e) => e.target === e.currentTarget && e.key === 'Enter' && openTeam(tm)}>
                      <td><div className="cell-name-inline"><FolderGlyph size={24} color={tm.color} team /><div className="min0"><div className="strong truncate">{tm.name}</div><div className="muted small truncate">{tm.description}</div></div></div></td>
                      <td><button className="members-btn" aria-label={canManage(teamRoleOf(state, tm.id) || '') ? t('Manage members of {name}', { name: tm.name }) : t('View members of {name}', { name: tm.name })} onClick={(e) => { e.stopPropagation(); ui.openDialog('teamMembers', { teamId: tm.id }); }}><span aria-hidden="true"><AvatarStack users={members} max={3} size={22} /></span></button></td>
                      <td className="hide-sm"><span className="cell-owner"><Avatar user={owner} size={28} />{owner?.name}</span></td>
                      <td className="hide-sm" style={{ minWidth: 150 }}><div className="team-usage inline"><ProgressBar value={(used / tm.quota) * 100} /><span>{formatSize(used)}</span></div></td>
                      <td>{rolePill(tm, role) || <span className="muted">—</span>}</td>
                      <td className="hide-sm muted">{formatDate(tm.createdAt)}</td>
                      <td className="t-right"><button className="icon-btn sm" onClick={(e) => menu(e, tm)} aria-label={t('Options for {name}', { name: tm.name })}><MoreVertical size={16} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
