import { Fragment, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Share2, Download, Star, ExternalLink, Link2, Info, Activity, Lock, Unlock, Globe2, Building2, MessageSquare, History, FolderOpen, ShieldCheck } from 'lucide-react';
import { useDrive } from '../../store/DriveStore';
import { useUI } from '../../store/UIContext';
import { useItemActions } from '../../store/useItemActions';
import { accessOf, canEdit, canModify, canForceUnlock, effectiveShares, folderRoute, folderSize, itemCount, locationOf, spaceRoute, openCommentCount, versionNo, labelsOf, templateOf, formatFieldValue, shortcutTarget, holdOn } from '../../store/selectors';
import { LabelChip } from '../dialogs/labels';
import { WorkflowSection } from './Workflow';
import { SignSection } from '../../signatures/SignUI';
import TextPanel from '../../search/TextPanel';
import SensitivePanel from '../../dlp/SensitivePanel';
import { CommentsTab, VersionsTab, LockBanner, PresenceStack, useLockActions } from './Collaboration';
import { formatDateTime, formatSize, formatDate } from '../../utils/format';
import { typeName } from '../../utils/fileTypes';
import { Avatar, EmptyState, FileIcon, thumbUrl, FolderGlyph, Tabs, anyModalOpen } from '../common';
import { usePdfThumb } from './usePdfThumb';
import { useT } from '../../i18n';
import { localizeDataTemplate } from '../../data/builtinText';

// Activity details the app writes itself (who a link is for), shown in the app's language; any other detail is
// people's own text (names, file names) and stays as written.
const SYSTEM_DETAILS = new Set(['Organization', 'Anyone with the link']);
import { canShareItem } from '../../sharing/canShare';
import { linkStatus } from '../../utils/sharing';

const ROLE = { viewer: 'Viewer', commenter: 'Commenter', editor: 'Editor' }; // shown with t()
const ACCESS_LABEL = { ...ROLE, owner: 'Owner', admin: 'Admin', organizer: 'Organizer', none: 'None' }; // shown with t()

const FILE_ONLY_TABS = ['comments', 'versions'];

/** Details for a shortcut: what it points to, where that lives, and where the shortcut itself is. */
function ShortcutDetails({ item }) {
  const t = useT();
  const { state } = useDrive();
  const actions = useItemActions();
  const navigate = useNavigate();
  const target = shortcutTarget(state, item);
  const parent = item.parentId ? state.items[item.parentId] : null;
  const owner = state.users.find((u) => u.id === item.ownerId);
  return (
    <>
      <div className="details-hero">
        <div className="details-icon"><FileIcon item={item} size={52} /></div>
        <div className="details-name" title={item.name}>{item.name}</div>
        <div className="details-type">{t('Shortcut')}</div>
        {!item.trashed && target && (
          <div className="details-actions">
            <button className="btn btn-primary btn-sm" onClick={() => actions.open(item)}><ExternalLink size={14} /> {target.type === 'folder' ? t('Open folder') : t('Open file')}</button>
            <button className="btn btn-secondary btn-sm" onClick={() => actions.showInFolder(target)}><FolderOpen size={14} /> {t('Show original')}</button>
          </div>
        )}
      </div>
      <div className="details-body">
        {!target && <div className="banner warning">{t('The original was deleted, moved to Trash, or you no longer have access. You can remove this shortcut.')}</div>}
        <dl className="info-list">
          <dt>{t('Points to')}</dt><dd>{target ? <button className="link-btn wrap" onClick={() => actions.open(item)}>{target.name}</button> : <span className="muted">{t('Unavailable')}</span>}</dd>
          {target && <><dt>{t('Original in')}</dt><dd><button className="link-btn wrap" onClick={() => actions.showInFolder(target)}>{locationOf(state, target)}</button></dd></>}
          {target?.type === 'file' && <><dt>{t('Size')}</dt><dd>{formatSize(target.size)}</dd><dt>{t('Modified')}</dt><dd>{formatDateTime(target.modifiedAt)}</dd></>}
          <dt>{t('Shortcut in')}</dt><dd><button className="link-btn wrap" onClick={() => navigate(parent ? folderRoute(parent) : spaceRoute(item.space))}>{locationOf(state, item)}</button></dd>
          <dt>{t('Created')}</dt><dd>{owner ? t('{date} by {name}', { date: formatDateTime(item.createdAt), name: owner.id === state.meId ? t('me') : owner.name }) : formatDateTime(item.createdAt)}</dd>
        </dl>
        <p className="muted small">{t("A shortcut doesn't copy anything. Changes to the original show up everywhere, and removing the shortcut leaves the original untouched.")}</p>
      </div>
    </>
  );
}

export function DetailsContent(props) {
  return props.item.type === 'shortcut' ? <ShortcutDetails item={props.item} /> : <ItemDetails {...props} />;
}

function ItemDetails({ item, compact, initialTab, onTabChange }) {
  const t = useT();
  const { state, api } = useDrive();
  const ui = useUI();
  const actions = useItemActions();
  const navigate = useNavigate();
  const lockActions = useLockActions();
  const isFile = item.type === 'file';
  const allowed = (t) => t && (isFile || !FILE_ONLY_TABS.includes(t));
  const [tab, setTabState] = useState(() => {
    const req = ui.detailsTab;
    if (req.id === item.id && Date.now() - req.at < 1500 && allowed(req.tab)) return req.tab; // just asked for, as this view opened
    return allowed(initialTab) ? initialTab : 'details';
  });
  const setTab = (t) => { setTabState(t); onTabChange?.(t); };
  // Follow "open comments / version history" requests from menus and the preview toolbar.
  const lastReq = useRef(ui.detailsTab.n);
  useEffect(() => {
    if (ui.detailsTab.n === lastReq.current) return;
    lastReq.current = ui.detailsTab.n;
    if (allowed(ui.detailsTab.tab) && (!ui.detailsTab.id || ui.detailsTab.id === item.id)) setTab(ui.detailsTab.tab);
  }, [ui.detailsTab]); // eslint-disable-line react-hooks/exhaustive-deps
  const [desc, setDesc] = useState(item.description || '');
  useEffect(() => setDesc(item.description || ''), [item.id, item.description]);

  const access = accessOf(state, item);
  const editable = canEdit(access);
  const canShare = canShareItem(state, item);
  const modifiable = canModify(state, item);
  const lockerName = item.lock ? state.users.find((u) => u.id === item.lock.by)?.name || t('Someone') : '';
  const link = linkStatus(state, item);
  const LINK_PROBLEM = {
    expired: () => t('Not working: the link expired {date}', { date: formatDate(item.link.expires) }),
    'public-off': () => t('Not working: public links are turned off by your administrator'),
    'needs-password': () => t('Not working: it needs a password first'),
  };
  const linkNote = item.link?.enabled ? (link.ok ? (link.passwordProtected ? t('Password protected') : '') : LINK_PROBLEM[link.reason]?.() || '') : '';
  const comments = openCommentCount(item);
  const labels = labelsOf(state, item);
  const tpl = localizeDataTemplate(templateOf(state, item), t); // built-in names in the app's language
  const hold = holdOn(state, item.id);
  const owner = state.users.find((u) => u.id === item.ownerId);
  const modBy = state.users.find((u) => u.id === item.modifiedBy);
  const shares = effectiveShares(state.items, item.id);
  const team = item.space.startsWith('t') ? state.teams.find((t) => t.id === item.space) : null;
  const pdfThumb = usePdfThumb(item);
  const thumb = thumbUrl(item);
  // By id only: another file with the same name has its own history. (Events about several items list them all.)
  const activity = state.audit.filter((a) => a.itemId === item.id || a.itemIds?.includes(item.id)).slice(0, 25);
  const parent = item.parentId ? state.items[item.parentId] : null;

  const goLocation = () => navigate(parent ? folderRoute(parent) : spaceRoute(item.space));

  return (
    <>
      <div className="details-hero">
        {thumb ? <img src={thumb} alt="" className="details-thumb" /> : pdfThumb ? <img src={pdfThumb} alt={t('First page of {name}', { name: item.name })} className="details-thumb pdf" /> : (
          <div className="details-icon">{item.type === 'folder' ? <FolderGlyph size={56} shared={item.sharedWith?.length > 0} color={item.color || team?.color || undefined} /> : <FileIcon item={item} size={52} />}</div>
        )}
        <div className="details-name" title={item.name}>{item.name}</div>
        <div className="details-type">{item.type === 'folder' ? t('Folder') : typeName(item.ext)}</div>
        {!item.trashed && (
          <div className="details-actions">
            <button className="icon-btn bordered" onClick={() => actions.open(item, [item])} data-tip={t('Open')} aria-label={t('Open')}><ExternalLink size={16} /></button>
            <button className="icon-btn bordered" onClick={() => ui.openDialog('share', { id: item.id })} data-tip={canShare ? t('Share') : t('See who has access (only the owner can change sharing)')} aria-label={canShare ? t('Share') : t('Who has access')}><Share2 size={16} /></button>
            <button className="icon-btn bordered" onClick={() => actions.download([item])} data-tip={t('Download')} aria-label={t('Download')}><Download size={16} /></button>
            <button className="icon-btn bordered" onClick={() => actions.copyLink(item)} data-tip={t('Copy link')} aria-label={t('Copy link')}><Link2 size={16} /></button>
            <button className={`icon-btn bordered ${item.favorite ? 'fav-on' : ''}`} onClick={() => actions.setFavorite([item], !item.favorite)} data-tip={item.favorite ? t('Remove favorite') : t('Add to favorites')} aria-label={t('Toggle favorite')}>
              <Star size={16} fill={item.favorite ? 'currentColor' : 'none'} />
            </button>
            {isFile && !item.lock && editable && (
              <button className="icon-btn bordered" onClick={() => lockActions.lock(item)} data-tip={t('Lock file')} aria-label={t('Lock file')}><Lock size={16} /></button>
            )}
            {isFile && item.lock && canForceUnlock(state, item) && (
              <button className="icon-btn bordered lock-on" onClick={() => lockActions.unlock(item)} data-tip={t('Unlock file')} aria-label={t('Unlock file')}><Unlock size={16} /></button>
            )}
          </div>
        )}
        {isFile && <PresenceStack item={item} />}
      </div>
      {isFile && item.lock && <div className="details-lock"><LockBanner item={item} /></div>}

      <Tabs className="tabs small" label={t('Details')} value={tab} onChange={setTab} hasPanel={false}
        tabs={[
          { id: 'details', label: t('Details'), icon: Info },
          { id: 'activity', label: t('Activity'), icon: Activity },
          ...(isFile ? [{ id: 'comments', label: t('Comments'), icon: MessageSquare, count: comments }, { id: 'versions', label: t('Versions'), icon: History }] : []),
        ]} />

      {tab === 'comments' && isFile ? <CommentsTab item={item} /> : tab === 'versions' && isFile ? <VersionsTab item={item} /> : tab === 'details' ? (
        <div className="details-body">
          {hold && <div className="banner hold"><ShieldCheck size={16} /> <span>{t('On legal hold:')} <strong>{hold.name}</strong>. {t("It can't be permanently deleted while the hold is active.")}</span></div>}
          <SensitivePanel item={item} />
          {!item.trashed && <WorkflowSection item={item} />}
          <SignSection item={item} />
          <dl className="info-list">
            <dt>{t('Type')}</dt><dd>{item.type === 'folder' ? t('Folder') : `${typeName(item.ext)} (.${item.ext})`}</dd>
            {isFile && <><dt>{t('Version')}</dt><dd><button className="link-btn" onClick={() => setTab('versions')}>v{versionNo(item)}{item.versions?.length ? ` · ${t('{n} earlier', { n: item.versions.length })}` : ''}</button></dd></>}
            <dt>{t('Size')}</dt><dd>{item.type === 'folder' ? `${formatSize(folderSize(state.items, item.id))} · ${t('{n, plural, one {# item} other {# items}}', { n: itemCount(state.items, item.id) })}` : formatSize(item.size)}</dd>
            <dt>{t('Location')}</dt><dd><button className="link-btn wrap" onClick={goLocation}>{locationOf(state, item)}</button></dd>
            <dt>{t('Owner')}</dt><dd className="with-avatar"><Avatar user={owner} size={20} />{owner?.id === state.meId ? t('Me') : owner?.name}</dd>
            <dt>{t('Modified')}</dt><dd>{modBy ? t('{date} by {name}', { date: formatDateTime(item.modifiedAt), name: modBy.id === state.meId ? t('me') : modBy.name }) : formatDateTime(item.modifiedAt)}</dd>
            <dt>{t('Created')}</dt><dd>{formatDateTime(item.createdAt)}</dd>
            {item.uploadedBy && (
              <><dt>{t('Uploaded by')}</dt><dd>{item.uploadedBy.name}{item.uploadedBy.email ? <span className="muted block small">{item.uploadedBy.email}</span> : null}<span className="muted block small">{t('via file request')}</span></dd></>
            )}
            {item.lastOpened && <><dt>{t('Opened')}</dt><dd>{formatDateTime(item.lastOpened)}</dd></>}
            {item.trashed && <><dt>{t('Deleted')}</dt><dd>{formatDateTime(item.trashedAt)}</dd></>}
            <dt>{t('Your access')}</dt><dd className="cap">{ACCESS_LABEL[access] ? t(ACCESS_LABEL[access]) : access}</dd>
          </dl>

          <div className="details-section">
            <div className="details-section-head">
              <span>{t('Who has access')}</span>
              {!item.trashed && canShare && <button className="link-btn" onClick={() => ui.openDialog('share', { id: item.id })}>{t('Manage')}</button>}
            </div>
            {team ? (
              <div className="access-row"><FolderGlyph size={20} color={team.color} team /><span className="grow">{t('Team: {name}', { name: team.name })}</span><span className="muted">{t('{n, plural, one {# member} other {# members}}', { n: team.members.length })}</span></div>
            ) : (
              <div className="access-row"><Avatar user={owner} size={24} /><span className="grow truncate">{owner?.name}</span><span className="muted">{t('Owner')}</span></div>
            )}
            {shares.map((s) => {
              const u = state.users.find((x) => x.id === s.userId);
              return (
                <div key={s.userId} className="access-row">
                  <Avatar user={u} size={24} /><span className="grow truncate">{u?.name}{s.inheritedFrom && <span className="muted"> · {t('via {name}', { name: s.inheritedFrom })}</span>}</span>
                  <span className="muted">{ROLE[s.role] ? t(ROLE[s.role]) : null}</span>
                </div>
              );
            })}
            {/* The link as it really is: who it's for, and whether it works right now (as the Share dialog says). */}
            <div className="access-row link-row">
              {item.link?.enabled ? (item.link.access === 'anyone' ? <Globe2 size={16} /> : item.link.access === 'org' ? <Building2 size={16} /> : <Lock size={16} />) : <Lock size={16} />}
              <span className="grow min0">
                {item.link?.enabled ? (item.link.access === 'anyone' ? t('Anyone with the link') : item.link.access === 'org' ? t('Anyone at {org}', { org: state.org.name }) : t('Restricted — only people added')) : t('Link sharing off')}
                {linkNote && <span className={`small block ${link.ok ? 'muted' : 'warn-text'}`}>{linkNote}</span>}
              </span>
              {item.link?.enabled && <span className="muted">{ROLE[item.link.role] ? t(ROLE[item.link.role]) : null}</span>}
            </div>
          </div>

          <div className="details-section">
            <div className="details-section-head">
              <span>{t('Labels')}</span>
              {modifiable && !item.trashed && <button className="link-btn" onClick={() => ui.openDialog('labels', { ids: [item.id] })}>{labels.length ? t('Edit') : t('Add')}</button>}
            </div>
            {labels.length ? (
              <div className="chip-row">
                {labels.map((l) => (
                  <LabelChip key={l.id} label={l} onClick={(x) => navigate(`/search?label=${x.id}`)}
                    onRemove={modifiable && !item.trashed ? (x) => api.setLabel([item.id], x.id, false) : undefined} />
                ))}
              </div>
            ) : <div className="muted small">{t('No labels')}</div>}
            {/* Someone else checked it out: the server refuses label changes until it's checked in. */}
            {editable && !modifiable && !item.trashed && <div className="muted small"><Lock size={12} /> {t('{name} has this checked out. Labels can be changed once it’s checked in.', { name: lockerName })}</div>}
          </div>

          {isFile && (tpl || modifiable) && (
            <div className="details-section">
              <div className="details-section-head">
                <span>{t('Custom fields')}{tpl ? <span className="muted"> · {tpl.name}</span> : ''}</span>
                {modifiable && !item.trashed && <button className="link-btn" onClick={() => ui.openDialog('metadata', { id: item.id })}>{tpl ? t('Edit') : t('Add')}</button>}
              </div>
              {tpl ? (
                <dl className="info-list meta-list">
                  {tpl.fields.map((f) => {
                    const v = formatFieldValue(f, item.meta.values?.[f.id]);
                    return <Fragment key={f.id}><dt>{f.name}</dt><dd className={v ? '' : 'muted'}>{v || '—'}</dd></Fragment>;
                  })}
                </dl>
              ) : <div className="muted small">{t('Attach a data template such as Invoice or Contract to record structured details.')}</div>}
            </div>
          )}

          <TextPanel item={item} />

          <div className="details-section">
            <label className="details-section-head" htmlFor={`desc-${item.id}`}><span>{t('Description')}</span></label>
            <textarea id={`desc-${item.id}`} className="input textarea" rows={3} value={desc} disabled={!modifiable || item.trashed}
              placeholder={modifiable ? t('Add a description…') : t('No description')} onChange={(e) => setDesc(e.target.value)}
              onBlur={() => { if (desc !== (item.description || '')) { api.updateItem(item.id, { description: desc }, { touch: false }); ui.toast(t('Description saved'), { type: 'success' }); } }} />
          </div>
        </div>
      ) : (
        <div className="details-body">
          {activity.length === 0 && <EmptyState compact icon={Activity} title={t('No recent activity')} text={t('Edits, shares and downloads will show up here.')} />}
          <ul className="activity-list">
            {activity.map((a) => {
              const u = state.users.find((x) => x.id === a.actorId);
              return (
                <li key={a.id}>
                  <Avatar user={u} size={26} />
                  <div className="min0">
                    <div><strong>{u?.id === state.meId ? t('You') : u?.name}</strong> · {t(a.action)}</div>
                    {a.details && <div className="muted small truncate">{SYSTEM_DETAILS.has(a.details) ? t(a.details) : a.details}</div>}
                    <div className="muted small">{formatDate(a.at)}</div>
                  </div>
                </li>
              );
            })}
            <li>
              <Avatar user={owner} size={26} />
              <div><div><strong>{owner?.id === state.meId ? t('You') : owner?.name}</strong> · {item.type === 'folder' ? t('created this folder') : t('created this file')}</div><div className="muted small">{formatDate(item.createdAt)}</div></div>
            </li>
          </ul>
        </div>
      )}
    </>
  );
}

/** Whether a details request should move focus into the panel: asked for with focus, just now, and no dialog is on top. */
export function wantsPanelFocus(req, now = Date.now(), modalOpen = false) {
  return !!(req && req.focus && now - req.at < 1500 && !modalOpen);
}

export default function FileDetailsPanel({ item, onClose, selectionCount }) {
  const t = useT();
  const ui = useUI();
  const ref = useRef(null);
  // Opened from a file's menu ("View details", "Comments", "Version history"): the panel takes focus, as the menu
  // item that had it is gone. Runs on mount too (the panel may only now be opening).
  useEffect(() => {
    if (!wantsPanelFocus(ui.detailsTab, Date.now(), anyModalOpen())) return undefined;
    const id = setTimeout(() => { if (ref.current && !ref.current.contains(document.activeElement)) ref.current.focus({ preventScroll: true }); }, 0);
    return () => clearTimeout(id);
  }, [ui.detailsTab]);
  return (
    <aside className="details-panel slide-in" aria-label={t('Details')} ref={ref} tabIndex={-1}>
      <div className="details-head">
        <strong>{t('Details')}</strong>
        <button className="icon-btn" onClick={onClose} aria-label={t('Close details')}><X size={18} /></button>
      </div>
      <div className="details-scroll">
        {selectionCount > 1 ? (
          <EmptyState compact icon={Info} title={t('{n} items selected', { n: selectionCount })} text={t('Select a single item to view its details.')} />
        ) : item ? (
          <DetailsContent key={item.id} item={item} />
        ) : (
          <EmptyState compact icon={Info} title={t('No item selected')} text={t('Select a file or folder to see its details and activity.')} />
        )}
      </div>
    </aside>
  );
}
