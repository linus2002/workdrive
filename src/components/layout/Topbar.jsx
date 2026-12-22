import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Menu as MenuIcon, Plus, Upload, Bell, HelpCircle, FolderPlus, FileUp, FolderUp, FileText, Sheet, Presentation,
  LayoutTemplate, ChevronDown, User, SlidersHorizontal, HardDrive, Building2, LogOut, CheckCheck, Share2,
  MessageSquare, Users, UploadCloud, Info, CheckSquare, BadgeCheck, PenTool, Settings, Mail, MailOpen, X, ChevronRight,
} from 'lucide-react';
import { useDrive, useMe } from '../../store/DriveStore';
import { useUI } from '../../store/UIContext';
import { useUploads, useUploadActions } from '../../store/UploadContext';
import { myUsage, myQuota, isGuestMe, writableFolders } from '../../store/selectors';
import { formatDate, formatDateTime, formatSize } from '../../utils/format';
import { Avatar, MenuList, usePopover, ProgressBar, EmptyState, FileGlyph, Switch } from '../common';
import { isDemoView, setDemoView } from '../../data/storage';
import SearchBar from './SearchBar';
import { useT } from '../../i18n';
import { THEMES } from '../../data/themes';
import { notificationBody } from '../../notifications/text';
import { featureAvailable } from '../common/availability';

export function CreateNewMenu({ label: labelProp, className = '' }) {
  const { openDialog, cwd } = useUI();
  const t = useT();
  const label = t(labelProp ?? 'New'); // callers pass English; unknown strings fall back unchanged
  const uploads = useUploadActions();
  const pop = usePopover();
  const fileRef = useRef(null);
  const folderRef = useRef(null);
  // In a view-only folder nothing dead-ends: each dialog opens with My Folders as the place (and a picker to change it).
  const guard = (fn) => () => fn();
  // Uploads never dead-end on a view-only folder: the Upload dialog lets you pick a writable destination
  // (it defaults to My Folders when the current folder isn't writable).
  const direct = cwd.inFolder && cwd.writable;
  // An outside guest has no My Folders: with nothing shared with them to add to, there is nowhere to create or upload.
  const { state } = useDrive();
  const nowhere = isGuestMe(state) && !direct && !writableFolders(state).length;
  if (nowhere) {
    return (
      <div className={`popover-anchor ${className}`}>
        <button className="btn btn-primary new-btn" disabled aria-label={label} data-tip={t('Nothing is shared with you to add files to yet')}>
          <Plus size={17} strokeWidth={2.4} /><span className="btn-text">{label}</span><ChevronDown size={14} className="btn-caret" />
        </button>
      </div>
    );
  }
  const items = [
    { label: t('New folder'), icon: FolderPlus, onClick: guard(() => openDialog('createFolder', cwd.writable ? { parentId: cwd.parentId, space: cwd.space } : { parentId: null, space: 'my' })) },
    { divider: true },
    // Outside a writable folder page, go through the dialog so the destination is visible and choosable.
    { label: t('Upload files'), icon: FileUp, onClick: () => (direct ? fileRef.current?.click() : openDialog('upload')) },
    { label: t('Upload folder'), icon: FolderUp, onClick: () => (direct ? folderRef.current?.click() : openDialog('upload')) },
    { divider: true },
    { label: t('New document'), icon: FileText, onClick: guard(() => openDialog('createDoc', { kind: 'docx' })) },
    { label: t('New spreadsheet'), icon: Sheet, onClick: guard(() => openDialog('createDoc', { kind: 'xlsx' })) },
    { label: t('New presentation'), icon: Presentation, onClick: guard(() => openDialog('createDoc', { kind: 'pptx' })) },
    { divider: true },
    { label: t('Create from template'), icon: LayoutTemplate, onClick: guard(() => openDialog('templatePicker')) },
  ];
  const onFiles = (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    uploads.upload(files, cwd.parentId, cwd.space);
  };
  return (
    <div className={`popover-anchor ${className}`} ref={pop.ref}>
      <button className="btn btn-primary new-btn" onClick={pop.toggle} aria-haspopup="menu" aria-expanded={pop.open} aria-label={label} data-tip={label}>
        <Plus size={17} strokeWidth={2.4} /><span className="btn-text">{label}</span><ChevronDown size={14} className="btn-caret" />
      </button>
      {pop.open && <div className="popover pop-in align-left new-menu-pop"><MenuList items={items} onClose={() => pop.setOpen(false)} /></div>}
      <input ref={fileRef} type="file" multiple hidden onChange={onFiles} />
      <input ref={folderRef} type="file" multiple hidden webkitdirectory="" directory="" onChange={onFiles} />
    </div>
  );
}

const NOTIF_ICON = { share: Share2, access: Share2, comment: MessageSquare, team: Users, upload: UploadCloud, system: Info, task: CheckSquare, approval: BadgeCheck, signature: PenTool };

const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

function NotificationsPanel() {
  const { state, api } = useDrive();
  const { openDialog } = useUI();
  const t = useT();
  const navigate = useNavigate();
  const pop = usePopover();
  const [filter, setFilter] = useState('all');
  const unread = state.notifications.filter((n) => !n.read).length;

  // "Just now" / "5 min ago" keep counting while the panel is open.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!pop.open) return undefined;
    const id = setInterval(() => tick((x) => x + 1), 30_000);
    return () => clearInterval(id);
  }, [pop.open]);

  // The panel stays mounted after closing until it has slid back out to the right.
  const [mounted, setMounted] = useState(false);
  if (pop.open && !mounted) setMounted(true);
  const leaving = mounted && !pop.open;
  useEffect(() => {
    if (!leaving) return undefined;
    const id = setTimeout(() => setMounted(false), 230);
    return () => clearTimeout(id);
  }, [leaving]);

  // Ring the bell when the unread count goes up.
  const [ring, setRing] = useState(false);
  const prevUnread = useRef(unread);
  useEffect(() => {
    if (unread > prevUnread.current) { setRing(true); const id = setTimeout(() => setRing(false), 1200); prevUnread.current = unread; return () => clearTimeout(id); }
    prevUnread.current = unread;
    return undefined;
  }, [unread]);

  const shown = filter === 'unread' ? state.notifications.filter((n) => !n.read) : state.notifications;
  // When a row disappears (removed, or marked read in the Unread view), move focus to the next row's main button
  // (or the previous one, or the panel) instead of letting it fall back to the page.
  const listRef = useRef(null);
  const keepFocus = (e, id, removing) => {
    const leaves = removing || (filter === 'unread' && !state.notifications.find((x) => x.id === id)?.read);
    if (!leaves) return;
    const rows = [...(listRef.current?.querySelectorAll('.notif') || [])];
    const i = rows.indexOf(e.currentTarget.closest('.notif'));
    const target = rows[i + 1] || rows[i - 1];
    setTimeout(() => (target?.querySelector('.notif-main') || listRef.current?.closest('.notif-pop'))?.focus(), 0);
  };
  const today = startOfToday();
  const groups = [[t('Today'), shown.filter((n) => n.at >= today)], [t('Earlier'), shown.filter((n) => n.at < today)]].filter(([, l]) => l.length);
  // There's no way to restore cleared notifications, so ask first.
  const clearAll = () => {
    const n = state.notifications.length;
    pop.setOpen(false);
    openDialog('confirm', {
      title: t('Clear all notifications?'), message: t('{n, plural, one {All # notification will be removed. This can\'t be undone.} other {All # notifications will be removed. This can\'t be undone.}}', { n }),
      confirmLabel: t('Clear all'), cancelLabel: t('Keep'), danger: true, onConfirm: () => api.clearNotifications(),
    });
  };
  return (
    <div className="popover-anchor" ref={pop.ref}>
      <button className={`icon-btn topbar-icon ${ring ? 'bell-ring' : ''}`} onClick={pop.toggle} aria-haspopup="dialog" aria-expanded={pop.open} data-tip={t('Notifications')} aria-label={unread ? t('Notifications, {n} unread', { n: unread }) : t('Notifications')}>
        <Bell size={19} strokeWidth={1.8} />
        {unread > 0 && <span className={`dot-badge ${unread > 9 ? 'wide' : ''}`} aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {mounted && (
        <div className={`popover notif-pop${pop.open ? '' : ' leaving'}`} role="dialog" aria-label={t('Notifications')} tabIndex={-1} aria-hidden={pop.open ? undefined : true}>
          <div className="pop-head">
            <strong>{t('Notifications')}</strong>
            <div className="pop-head-actions">
              <button className="link-btn" onClick={() => api.markAllNotificationsRead()} disabled={!unread}><CheckCheck size={14} /> {t('Mark all read')}</button>
              {state.notifications.length > 0 && <button className="link-btn" onClick={clearAll}>{t('Clear all')}</button>}
              <button className="icon-btn" onClick={() => { pop.setOpen(false); navigate('/settings/notifications'); }} aria-label={t('Notification settings')} data-tip={t('Settings')}><Settings size={15} /></button>
            </div>
          </div>
          <div className="notif-tabs" role="group" aria-label={t('Show')}>
            <button aria-pressed={filter === 'all'} className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>{t('All')}</button>
            <button aria-pressed={filter === 'unread'} className={filter === 'unread' ? 'active' : ''} onClick={() => setFilter('unread')}>{t('Unread')}{unread > 0 && <span className="count">{unread}</span>}</button>
          </div>
          <div className="notif-list" ref={listRef}>
            {shown.length === 0 && (filter === 'unread' && state.notifications.length
              ? <EmptyState icon={CheckCheck} title={t('No unread notifications')} text={t('You have read everything.')} compact />
              : <EmptyState icon={Bell} title={t("You're all caught up")} text={t('New activity on your files will appear here.')} compact />)}
            {groups.map(([label, list]) => (
              <div key={label} role="group" aria-label={label}>
                <div className="notif-group">{label}</div>
                {list.map((n) => {
                  const actor = state.users.find((u) => u.id === n.actorId);
                  const Icon = NOTIF_ICON[n.type] || Info;
                  return (
                    <div key={n.id} className={`notif ${n.read ? '' : 'unread'}`}>
                      <button className="notif-main" onClick={() => { api.markNotification(n.id); pop.setOpen(false); if (n.link) navigate(n.link); }}>
                        {actor ? <Avatar user={actor} size={28} /> : <span className="notif-sys"><Icon size={14} /></span>}
                        <span className="notif-body">
                          <span>{actor && <strong>{actor.name} </strong>}{notificationBody(n.text)}</span>
                          <span className="notif-meta"><Icon size={12} /> <time dateTime={new Date(n.at).toISOString()} title={formatDateTime(n.at)}>{formatDate(n.at)}</time></span>
                        </span>
                      </button>
                      <span className="notif-actions">
                        <button className="icon-btn" onClick={(e) => { keepFocus(e, n.id); api.markNotification(n.id, !n.read); }} aria-label={n.read ? t('Mark as unread') : t('Mark as read')} data-tip={n.read ? t('Mark as unread') : t('Mark as read')}>
                          {n.read ? <Mail size={14} /> : <MailOpen size={14} />}
                        </button>
                        <button className="icon-btn" onClick={(e) => { keepFocus(e, n.id, true); api.removeNotification(n.id); }} aria-label={t('Remove notification')} data-tip={t('Remove')}><X size={14} /></button>
                      </span>
                      {!n.read && <span className="unread-dot" role="img" aria-label={t('Unread')} />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ThemePicker() {
  const { state, api } = useDrive();
  const t = useT();
  const cur = state.settings.theme;
  return (
    <div className="profile-theme" role="group" aria-label={t('Theme')}>
      <div className="profile-theme-head">
        <span>{t('Theme')}</span>
        {cur === 'system' && <span className="muted">{t('Following your device')}</span>}
      </div>
      <div className="theme-mini-row">
        {THEMES.map((th) => (
          <button key={th.id} type="button" className={`theme-mini ${cur === th.id ? 'active' : ''}`} aria-pressed={cur === th.id} title={t(th.desc)}
            onClick={() => api.updateSettings({ theme: th.id })}>
            {t(th.label)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Inside the sample-data demo on a server install: the way back to the real workspace (this browser only). */
function DemoSwitch() {
  const t = useT();
  const on = isDemoView();
  return (
    <div className="profile-demo">
      <div className="min0">
        <div className="profile-demo-title">{t('Demo data')}</div>
        <div className="muted small">{on ? t('Sample people and files, only in this browser. Turn off to go back to your real workspace.') : t('Look around with sample people and files. Your real workspace isn’t changed.')}</div>
      </div>
      <Switch checked={on} label={t('Demo data')} onChange={(v) => setDemoView(v)} />
    </div>
  );
}

/** Phones show the account menu as its own page (/account) instead of a dropdown over the files. */
export const ACCOUNT_PAGE_QUERY = '(max-width: 720px)';
const accountAsPage = () => typeof window !== 'undefined' && !!window.matchMedia?.(ACCOUNT_PAGE_QUERY).matches;

/**
 * Who is signed in, storage, theme, demo data and the account links: the dropdown on wider screens and the
 * Account page on phones. `page`: links as a list of rows (no menu roles); `onClose`: closes the dropdown.
 */
export function AccountPanel({ page = false, onClose }) {
  const { state, api } = useDrive();
  const { openDialog } = useUI();
  const { queue } = useUploads();
  const me = useMe();
  const t = useT();
  const navigate = useNavigate();
  const used = myUsage(state);
  // No quota known yet (as in the sidebar): show what's used, without a bar that divides by nothing.
  const quota = myQuota(state);
  const hasQuota = Number(quota) > 0;
  const signOut = () => { api.signOut(); navigate('/login', { replace: true }); };
  // Signing out stops uploads still on their way: ask first.
  const pending = queue.filter((x) => x.status === 'uploading' || x.status === 'queued').length;
  const askSignOut = () => (pending ? openDialog('confirm', {
    title: t('Sign out?'),
    message: t('{n, plural, one {# upload hasn’t finished. Signing out stops it.} other {# uploads haven’t finished. Signing out stops them.}}', { n: pending }),
    confirmLabel: t('Sign out'), cancelLabel: t('Keep uploading'), danger: true, onConfirm: signOut,
  }) : signOut());
  const items = [
    { label: t('Profile'), icon: User, onClick: () => navigate('/settings/profile') },
    { label: t('Preferences'), icon: SlidersHorizontal, onClick: () => navigate('/settings/preferences') },
    { label: t('Storage'), icon: HardDrive, onClick: () => navigate('/settings/storage') },
    me?.role === 'Admin' && { label: t('Admin Console'), icon: Building2, onClick: () => navigate('/admin') },
    { divider: true },
    { label: t('Sign out'), icon: LogOut, danger: true, onClick: askSignOut },
  ].filter(Boolean);
  return (
    <>
      <div className="profile-head">
        <Avatar user={me} size={page ? 56 : 44} />
        <div className="min0">
          <div className="profile-name truncate">{me.name}</div>
          <div className="profile-email truncate">{me.email}</div>
          <div className="profile-org">{state.org.name}</div>
        </div>
      </div>
      <div className="profile-storage">
        {hasQuota && <ProgressBar value={Math.min(100, (used / quota) * 100)} />}
        <span>{hasQuota ? t('{used} of {quota} used', { used: formatSize(used), quota: formatSize(quota) }) : t('{used} used', { used: formatSize(used) })}</span>
      </div>
      <ThemePicker />
      {/* On the real server's workspace the sample-data switch isn't offered; inside the demo it's the way back. */}
      {isDemoView() && <DemoSwitch />}
      {page ? (
        <nav className="account-links" aria-label={t('Account')}>
          {items.map((it, i) => it.divider ? <div key={i} className="account-links-gap" aria-hidden="true" /> : (
            <button key={i} type="button" className={`account-link ${it.danger ? 'danger' : ''}`} onClick={it.onClick}>
              <it.icon size={18} aria-hidden="true" />
              <span className="account-link-label">{it.label}</span>
              {!it.danger && <ChevronRight size={18} className="account-link-chevron" aria-hidden="true" />}
            </button>
          ))}
        </nav>
      ) : <MenuList items={items} onClose={onClose} />}
    </>
  );
}

function UserProfileMenu() {
  const me = useMe();
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const pop = usePopover();
  // Phones: the account menu is a page of its own (tapping the avatar there again goes back).
  const open = () => {
    if (!accountAsPage()) { pop.toggle(); return; }
    if (location.pathname === '/account') navigate(-1);
    else navigate('/account');
  };
  return (
    <div className="popover-anchor profile-anchor" ref={pop.ref}>
      {isDemoView() && <button type="button" className="pill pill-amber demo-pill" onClick={open}>{t('Demo data')}</button>}
      <button className="avatar-btn" onClick={open} aria-haspopup={accountAsPage() ? undefined : 'menu'} aria-expanded={accountAsPage() ? undefined : pop.open} data-tip={t('Account menu')}>
        <span aria-hidden="true"><Avatar user={me} size={32} title="" /></span>
        <span className="sr-only">{t('Account menu')}</span>
      </button>
      {pop.open && (
        <div className="popover pop-in profile-pop">
          <AccountPanel onClose={() => pop.setOpen(false)} />
        </div>
      )}
    </div>
  );
}

/** The 3×3 dots of the app launcher, in the brand blue. */
function LauncherDots() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" className="launcher-dots">
      {[3, 10, 17].flatMap((y) => [3, 10, 17].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="2.2" />))}
    </svg>
  );
}

/** Apps: back to the drive, the three editors' home pages, templates and signatures. */
const APPS = [
  { to: '/folders', label: 'WorkDrive', logo: true, match: (p) => /^\/(folders|team-folders|my-files|shared|recent|favorites|trash)/.test(p) },
  { to: '/docs', label: 'Documents', ext: 'docx' },
  { to: '/sheets', label: 'Spreadsheets', ext: 'xlsx' },
  { to: '/slides', label: 'Presentations', ext: 'pptx' },
  { to: '/templates', label: 'Templates', icon: LayoutTemplate },
  { to: '/signatures', label: 'Signatures', icon: PenTool, feature: 'signatures' },
];

function AppLauncher() {
  const t = useT();
  const pop = usePopover();
  const location = useLocation();
  return (
    <div className="popover-anchor" ref={pop.ref}>
      <button className="icon-btn topbar-icon launcher-btn" onClick={pop.toggle} aria-haspopup="dialog" aria-expanded={pop.open} data-tip={t('Apps')} aria-label={t('Apps')}>
        <LauncherDots />
      </button>
      {pop.open && (
        <div className="popover pop-in launcher-pop" role="dialog" aria-label={t('Apps')}>
          <nav className="launcher-grid" aria-label={t('Apps')}>
            {APPS.filter((a) => !a.feature || featureAvailable(a.feature)).map((a) => {
              const here = a.match ? a.match(location.pathname) : location.pathname === a.to || location.pathname.startsWith(`${a.to}/`);
              return (
                <Link key={a.to} to={a.to} className={`launcher-app ${here ? 'active' : ''}`} aria-current={here ? 'page' : undefined} onClick={() => pop.setOpen(false)}>
                  <span className="launcher-icon">
                    {a.logo ? <img src="/logo.png" alt="" width={32} height={32} />
                      : a.ext ? <FileGlyph ext={a.ext} size={32} />
                        : <a.icon size={22} strokeWidth={1.8} />}
                  </span>
                  <span className="launcher-label">{t(a.label)}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      )}
    </div>
  );
}

export default function Topbar() {
  const { setMobileNav, openDialog, mobileNav } = useUI();
  const t = useT();
  return (
    <header className="topbar">
      <button className="icon-btn hamburger" onClick={() => setMobileNav(true)} aria-label={t('Open navigation')} aria-expanded={mobileNav}><MenuIcon size={20} /></button>
      <SearchBar />
      <div className="topbar-actions">
        <CreateNewMenu />
        <button className="btn btn-secondary upload-btn" onClick={() => openDialog('upload')} data-tip={t('Upload files')}>
          <Upload size={16} /><span className="btn-text">{t('Upload')}</span>
        </button>
        <span className="topbar-divider" />
        <NotificationsPanel />
        <button className="icon-btn topbar-icon hide-sm" onClick={() => openDialog('help')} data-tip={t('Help')} aria-label={t('Help')}><HelpCircle size={19} strokeWidth={1.8} /></button>
        <AppLauncher />
        <UserProfileMenu />
      </div>
    </header>
  );
}
