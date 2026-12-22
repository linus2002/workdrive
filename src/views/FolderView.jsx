import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate, useLocation, Link, Navigate } from 'react-router-dom';
import { FolderOpen, FolderPlus, Upload, Share2, UserPlus, MoreHorizontal, PenLine, Activity, Trash2, FileText, Sheet, FolderX, FileX, Settings2, Eye, Lock, History } from 'lucide-react';
import { useDrive } from '../store/DriveStore';
import { useT } from '../i18n';
import { useUI } from '../store/UIContext';
import { useItemActions } from '../store/useItemActions';
import { accessOf, ancestors, canEdit, canManage, childrenOf, folderRoute, isTrashedDeep, teamUsage, teamRoleOf, unreachableFile, isGuestMe, inMyOwnFolders, guestKeepsMyFolders } from '../store/selectors';
import { formatSize } from '../utils/format';
import FileBrowser from '../components/files/FileBrowser';
import PageHeader from '../components/layout/PageHeader';
import { AvatarStack, EmptyState, FolderGlyph, usePopover, MenuList, ProgressBar } from '../components/common';
import { canShareItem } from '../sharing/canShare';
import { isServerMode, serverApi } from '../data/storage';
import { deleteTeamFolder } from './teamDelete';

export default function FolderView({ mode }) {
  const t = useT();
  const { folderId, teamId } = useParams();
  const { state, api } = useDrive();
  const ui = useUI();
  const actions = useItemActions();
  const navigate = useNavigate();
  const location = useLocation();
  const teamMenu = usePopover();

  const team = mode === 'team' ? state.teams.find((t) => t.id === teamId) : null;
  const folder = folderId ? state.items[folderId] : null;
  const space = folder ? folder.space : team ? team.id : 'my';
  const missing = (folderId && (!folder || folder.type !== 'folder' || isTrashedDeep(state.items, folderId))) || (mode === 'team' && !team);
  // Lowercase role, or null when not a member or the membership has expired.
  const myTeamRole = team ? teamRoleOf(state, team.id) : null;
  const membershipExpired = !!team && !myTeamRole && team.members.some((m) => m.userId === state.meId);
  const isOrgAdmin = state.users.find((u) => u.id === state.meId)?.role === 'Admin'; // org admins can restore any folder

  const access = folder ? accessOf(state, folder) : team ? (myTeamRole || 'none') : 'owner';
  const noAccess = !missing && access === 'none';
  // Outside guests have no My Folders: what they kept there from before can be opened and deleted, nothing added.
  const guest = isGuestMe(state);
  const guestMy = guest && (folder ? inMyOwnFolders(state, folder) : space === 'my');
  const writable = canEdit(access) && !guestMy;
  const home = guest ? { to: '/shared-with-me', label: t('Go to Shared with Me') } : { to: '/folders', label: t('Go to My Folders') };
  // Folder opened under the wrong section's URL (e.g. a team folder via /folders/:id) → canonical URL.
  const canonical = folder && !missing ? folderRoute(folder) : null;
  const wrongUrl = canonical && location.pathname.replace(/\/$/, '') !== canonical;
  const blocked = missing || noAccess || wrongUrl;
  const title = folder ? folder.name : team ? team.name : t('My Folders');

  useEffect(() => {
    // A folder that's missing, trashed or not yours to open is no place for New / Upload / dropped files: they
    // go through the dialogs, which pick a writable folder instead (the URL can switch folders without remounting).
    if (blocked) { ui.setCwd({ parentId: null, space: 'my', writable: false, inFolder: false, label: t('My Folders') }); return; }
    ui.setCwd({ parentId: folder?.id || null, space, writable, inFolder: true, label: title });
    ui.setDetailsId(folder?.id || null);
  }, [folder?.id, space, writable, blocked, title]); // eslint-disable-line
  // Opening a folder counts as opening it (Shared with Me counts the ones you haven't opened yet).
  useEffect(() => {
    if (blocked || !folder || (folder.lastOpened && Date.now() - folder.lastOpened < 60000)) return;
    api.markOpened(folder.id);
  }, [folder?.id, blocked]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => ui.setCwd({ parentId: null, space: 'my', writable: true, inFolder: false, label: t('My Folders') }), []); // eslint-disable-line

  // ?restore=1 (e.g. from an unusual-activity notification) opens "Restore to a date" for this team folder or folder.
  const wantsRestore = new URLSearchParams(location.search).get('restore') === '1';
  useEffect(() => {
    if (!wantsRestore || blocked) return;
    const allowed = canManage(access) || isOrgAdmin;
    // Deferred: the layout closes dialogs when the page changes, and that runs after this effect.
    setTimeout(() => {
      navigate({ pathname: location.pathname, search: '' }, { replace: true }); // same page, so dialogs stay open
      if (allowed) ui.openDialog('restoreFolder', folder ? { folderId: folder.id } : { space });
    }, 0);
  }, [wantsRestore, blocked]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only the items matter here: other changes (settings, activity…) keep the same list, so the browser doesn't re-sort.
  const allItems = state.items;
  const items = useMemo(() => (blocked ? [] : childrenOf({ items: allItems }, folder?.id || null, space)), [allItems, folder?.id, space, blocked]);

  if (wrongUrl && !noAccess) return <Navigate to={`${canonical}${location.search}`} replace />;
  // On a server, a folder you can't open isn't sent to you at all: it shows as "not found" with a way to ask for it.
  const askable = folderId && isServerMode() && (noAccess || (missing && !folder));
  const askAction = askable ? <RequestAccess id={folderId} /> : null;
  if (missing || noAccess) {
    return (
      <div className="page">
        {/* The browser can't tell a folder that doesn't exist from one not shared with you: going back to My Folders
            comes first, and asking for access is worded so it fits either case. */}
        {missing
          ? <EmptyState heading="h1" icon={FolderX} title={t('This folder doesn’t exist or isn’t shared with you')} text={t('It may have been moved or deleted, the link may be wrong, or you may not have access.')} action={<><Link className="btn btn-primary" to={home.to}>{home.label}</Link>{askable && <RequestAccess id={folderId} secondary />}</>} />
          : <EmptyState heading="h1" icon={Lock} title={t("You don't have access")} text={team && !folder ? (membershipExpired ? t('Your access to "{name}" has expired. Ask a team admin to extend it.', { name: team.name }) : t('You\'re not a member of "{name}". Ask a team admin to add you.', { name: team.name })) : t('Ask the owner to share this folder with you.')} action={<>{askAction}<Link className={`btn ${askable ? 'btn-secondary' : 'btn-primary'}`} to={home.to}>{home.label}</Link></>} />}
      </div>
    );
  }
  // A guest with nothing kept in My Folders from before: there is no My Folders to show.
  if (mode === 'my' && !folderId && guest && !guestKeepsMyFolders(state)) {
    return (
      <div className="page">
        <EmptyState heading="h1" icon={FolderOpen} title={t('Guests don’t have My Folders')} text={t('As a guest of {org}, you work in the files and folders people share with you. You’ll find them in Shared with Me.', { org: state.org.name })}
          action={<Link className="btn btn-primary" to="/shared-with-me">{t('Go to Shared with Me')}</Link>} />
      </div>
    );
  }

  // A copied link to a file (?preview=<id>) that isn't shared with you, or no longer exists: the same page as for a
  // folder, with a way to ask the owner (FilePreview leaves the link in the URL for this page).
  const previewId = new URLSearchParams(location.search).get('preview');
  if (unreachableFile(state, previewId)) {
    return (
      <div className="page">
        <EmptyState heading="h1" icon={FileX} title={t('This file doesn’t exist or isn’t shared with you')} text={t('It may have been moved or deleted, the link may be wrong, or you may not have access.')}
          action={<><Link className="btn btn-primary" to={location.pathname}>{folder || team ? t('Go to {name}', { name: (folder || team).name }) : t('Go to My Folders')}</Link>{isServerMode() && <RequestAccess key={previewId} id={previewId} kind="file" secondary />}</>} />
      </div>
    );
  }

  // Breadcrumbs — only show ancestors the user can actually open (a shared subfolder starts at itself).
  const fullChain = folder ? [...ancestors(state.items, folder.id), folder] : [];
  const firstVisible = fullChain.findIndex((f) => accessOf(state, f) !== 'none');
  const chain = firstVisible < 0 ? [] : fullChain.slice(firstVisible);
  const rootCrumb = space === 'my' ? { label: t('My Folders'), to: '/folders', folderId: null, space: 'my', droppable: !guest }
    : space === 'user' ? { label: t('Shared with Me'), to: '/shared-with-me' }
      : { label: team?.name || state.teams.find((t) => t.id === space)?.name, to: `/team-folders/${space}`, folderId: null, space, droppable: writable };
  const crumbs = [
    ...(space.startsWith('t') ? [{ label: t('Team Folders'), to: '/team-folders' }] : []),
    rootCrumb,
    ...chain.map((f) => ({ label: f.name, to: space.startsWith('t') ? `/team-folders/${space}/${f.id}` : `/folders/${f.id}`, folderId: f.id, space, droppable: canEdit(accessOf(state, f)) && !(guest && inMyOwnFolders(state, f)) })),
  ];
  const activeTeam = space.startsWith('t') ? state.teams.find((t) => t.id === space) : null;
  // Inside a team subfolder `team` is null, so read the role for the folder's team.
  const teamRole = activeTeam ? teamRoleOf(state, activeTeam.id) : null;
  const canManageTeam = canManage(teamRole || '');

  const newFolder = () => ui.openDialog('createFolder', { parentId: folder?.id || null, space });
  const backgroundMenu = writable ? [
    { label: t('New folder'), icon: FolderPlus, onClick: newFolder },
    { label: t('Upload files'), icon: Upload, onClick: () => ui.openDialog('upload') },
    { label: t('New document'), icon: FileText, onClick: () => ui.openDialog('createDoc', { kind: 'docx' }) },
    { label: t('New spreadsheet'), icon: Sheet, onClick: () => ui.openDialog('createDoc', { kind: 'xlsx' }) },
  ] : null;

  const teamActions = activeTeam && [
    { label: canManageTeam ? t('Members') : t('View members'), icon: UserPlus, onClick: () => ui.openDialog('teamMembers', { teamId: activeTeam.id }) },
    canManageTeam && { label: t('Rename team folder'), icon: PenLine, onClick: () => ui.openDialog('teamRename', { teamId: activeTeam.id }) },
    { label: t('View activity'), icon: Activity, onClick: () => ui.openDialog('teamActivity', { teamId: activeTeam.id }) },
    (canManageTeam || isOrgAdmin) && { label: t('Restore to a date…'), icon: History, onClick: () => ui.openDialog('restoreFolder', { space: activeTeam.id }) },
    teamRole === 'admin' && { divider: true },
    teamRole === 'admin' && { label: t('Delete team folder'), icon: Trash2, danger: true, onClick: () => ui.openDialog('confirm', {
      title: t('Delete "{name}"?', { name: activeTeam.name }), message: t("{n, plural, one {All files in this team folder will be permanently deleted for all # members. This can't be undone.} other {All files in this team folder will be permanently deleted for all # members. This can't be undone.}}", { n: activeTeam.members.length }), confirmLabel: t('Delete team folder'), danger: true,
      confirmText: activeTeam.name, confirmPrompt: (() => { const [pre, post] = t('Type the team folder name {name} to confirm', { name: '\u0000' }).split('\u0000'); return <>{pre}<strong>{activeTeam.name}</strong>{post}</>; })(),
      onConfirm: () => { deleteTeamFolder({ api, ui, t, team: activeTeam, onDeleted: () => navigate('/team-folders') }); },
    }) },
  ].filter(Boolean);

  const used = activeTeam ? teamUsage(state, activeTeam.id) : 0;
  const memberUsers = activeTeam ? activeTeam.members.map((m) => state.users.find((u) => u.id === m.userId)).filter(Boolean) : [];

  const headerActions = (
    <>
      {!writable && <span className="pill pill-gray"><Eye size={12} /> {t('View only')}</span>}
      {activeTeam && (
        <button className="members-btn" onClick={() => ui.openDialog('teamMembers', { teamId: activeTeam.id })} data-tip={canManageTeam ? t('Manage members') : t('View members')} aria-label={canManageTeam ? t('Manage members') : t('View members')}>
          <AvatarStack users={memberUsers} max={4} size={26} />
        </button>
      )}
      {folder && !guest && (
        <button className="btn btn-secondary" onClick={() => ui.openDialog('share', { id: folder.id })} disabled={!canShareItem(state, folder)} title={!canShareItem(state, folder) ? (activeTeam ? t('Only the team’s admins and organizers can share this folder') : t('Only the owner can share this folder')) : undefined}>
          <Share2 size={15} /><span className="btn-text">{t('Share')}</span>
        </button>
      )}
      {!activeTeam && !folder && writable && (
        <button className="btn btn-secondary" onClick={newFolder} aria-label={t('New folder')}><FolderPlus size={15} /><span className="btn-text">{t('New folder')}</span></button>
      )}
      {activeTeam && !folder && (
        <div className="popover-anchor" ref={teamMenu.ref}>
          <button className="icon-btn bordered" onClick={teamMenu.toggle} aria-label={t('Team folder options')} data-tip={t('Team options')}><Settings2 size={17} /></button>
          {teamMenu.open && <div className="popover pop-in"><MenuList items={teamActions} onClose={() => teamMenu.setOpen(false)} /></div>}
        </div>
      )}
      {folder && (
        <button className="icon-btn bordered" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); ui.showMenu({ x: r.right - 220, y: r.bottom + 4 }, actions.menuFor([folder], 'browse')); }} aria-label={t('Folder options')} data-tip={t('Folder options')}>
          <MoreHorizontal size={17} />
        </button>
      )}
    </>
  );

  return (
    <div className="page page-browser">
      <PageHeader
        title={title}
        crumbs={crumbs}
        icon={activeTeam && !folder ? <FolderGlyph size={30} color={activeTeam.color} team /> : null}
        subtitle={activeTeam && !folder ? (
          <span className="team-sub">
            <span className="truncate">{activeTeam.description}</span>
            <span className="team-storage"><ProgressBar value={(used / activeTeam.quota) * 100} /> {t('{used} of {quota}', { used: formatSize(used), quota: formatSize(activeTeam.quota) })}</span>
          </span>
        ) : guestMy ? t('Guests don’t have My Folders: you can open, download and delete what you keep here, but not add to it.') : null}
        actions={headerActions}
      />
      <FileBrowser
        items={items}
        loadingKey={`${space}:${folder?.id || 'root'}`}
        inFolder
        dropTarget={{ parentId: folder?.id || null, space, enabled: writable, label: title }}
        backgroundMenu={backgroundMenu}
        fallbackDetailsItem={folder}
        teamColor={undefined}
        emptyState={{
          icon: FolderOpen,
          title: writable ? t('This folder is empty') : t('Nothing here yet'),
          text: writable ? t('Drag and drop files here, or use the buttons below to add content.') : t('Files added by the owner will appear here.'),
          action: writable && (
            <div className="btn-row center">
              <button className="btn btn-primary" onClick={() => ui.openDialog('upload')}><Upload size={15} /> {t('Upload files')}</button>
              <button className="btn btn-secondary" onClick={newFolder}><FolderPlus size={15} /> {t('New folder')}</button>
            </div>
          ),
        }}
      />
    </div>
  );
}

/** "Request access": the owner (or the team folder's admins) get a notification with a link to its sharing. */
function RequestAccess({ id, secondary = false, kind = 'folder' }) {
  const t = useT();
  const { toast } = useUI();
  const [state, setState] = useState('idle');
  const ask = async () => {
    setState('busy');
    try {
      const r = await serverApi.ops([{ c: 'items', id, op: 'requestAccess' }]);
      if (r.rejected?.length) throw new Error(r.rejected[0].reason);
      setState('sent');
      toast(t('Request sent. You’ll get a notification when it’s shared with you.'), { type: 'success' });
    } catch (e) {
      setState('idle');
      toast(/no longer exists/.test(e.message) ? (kind === 'file' ? t('This file doesn’t exist any more.') : t('This folder doesn’t exist any more.')) : t('Couldn’t send the request: {error}', { error: e.message }), { type: 'error' });
    }
  };
  return <button className={`btn ${secondary ? 'btn-secondary' : 'btn-primary'}`} onClick={ask} disabled={state !== 'idle'}>{state === 'sent' ? t('Request sent') : secondary ? t('Ask the owner for access') : t('Request access')}</button>;
}
