import { useMemo, useState } from 'react';
import { FileText, UserRoundCheck, Share2, Clock, Star, Trash2, Info } from 'lucide-react';
import { useDrive, isHiddenShared, trashDeletable } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { aliveItems, ancestors, trashedForMe, canSee, blocksPermanentDelete, shareActive } from '../store/selectors';
import FileBrowser from '../components/files/FileBrowser';
import PageHeader from '../components/layout/PageHeader';
import { useLocation } from 'react-router-dom';
import { useT } from '../i18n';

// Not in Trash (nor inside a trashed folder): worked out once per workspace change, shared by every list.
const alive = (state) => aliveItems(state.items);

export function MyFilesView() {
  const { state } = useDrive();
  const t = useT();
  const items = useMemo(() => alive(state).filter((i) => i.type === 'file' && i.ownerId === state.meId && i.space === 'my'), [state.items, state.meId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="page page-browser">
      <PageHeader title={t('My Files')} subtitle={t('Every file you own, across all of your folders.')} />
      <FileBrowser items={items} loadingKey="my-files" sortScope="my-files" columns={['location', 'modified', 'size', 'shared']} foldersFirst={false}
        defaultSort={{ key: 'modified', dir: 'desc' }}
        emptyState={{ icon: FileText, title: t('No files yet'), text: t('Files you upload or create will appear here.') }} />
    </div>
  );
}

/** Shared with Me: what's shared with you directly, split into the list and what you removed from it (hidden). */
export function sharedWithMeLists(state) {
  const shown = []; const hidden = [];
  for (const i of alive(state)) {
    if (i.ownerId === state.meId) continue;
    if (!i.sharedWith.some((s) => s.userId === state.meId && shareActive(s))) continue;
    // hide items whose ancestor is already shared with me (they appear inside the folder)
    if (ancestors(state.items, i.id).some((a) => a.sharedWith.some((s) => s.userId === state.meId && shareActive(s)))) continue;
    (isHiddenShared(state, i.id) ? hidden : shown).push(i); // hidden: removed from Shared with Me by the person
  }
  return { shown, hidden };
}

export function SharedWithMeView() {
  const { state } = useDrive();
  const t = useT();
  const { shown, hidden } = useMemo(() => sharedWithMeLists(state), [state]);
  const [showHidden, setShowHidden] = useState(false);
  const viewing = showHidden && hidden.length > 0;
  const toggle = hidden.length > 0 && (
    <button className="btn btn-secondary btn-sm" onClick={() => setShowHidden(!viewing)} aria-pressed={viewing}>
      {viewing ? t('Back to Shared with Me') : t('Hidden ({n})', { n: hidden.length })}
    </button>
  );
  return (
    <div className="page page-browser">
      <PageHeader title={viewing ? t('Hidden from Shared with Me') : t('Shared with Me')} actions={toggle || undefined}
        subtitle={viewing ? t('Items you removed from Shared with Me. They’re still shared with you: open the ⋮ menu and choose “Add back to Shared with Me”.') : t('Files and folders other people have shared with you.')} />
      <FileBrowser key={viewing ? 'hidden' : 'shown'} items={viewing ? hidden : shown} loadingKey="swm" sortScope="shared-with-me" columns={['sharedBy', 'sharedOn', 'permission', 'size']} defaultSort={{ key: 'sharedOn', dir: 'desc' }} foldersFirst={false}
        emptyState={hidden.length
          ? { icon: UserRoundCheck, title: t('Nothing else shared with you'), text: t('{n, plural, one {You removed # item from this list. It’s still shared with you.} other {You removed # items from this list. They’re still shared with you.}}', { n: hidden.length }),
            action: <button className="btn btn-secondary" onClick={() => setShowHidden(true)}>{t('Show hidden items')}</button> }
          : { icon: UserRoundCheck, title: t('Nothing shared with you yet'), text: t('When teammates share files or folders with you, they will show up here.') }} />
    </div>
  );
}

export function SharedByMeView() {
  const { state } = useDrive();
  const t = useT();
  // Team folders too: links and shares you made there are yours to review (and turn off).
  const items = useMemo(() => alive(state).filter((i) => i.ownerId === state.meId && i.space !== 'user' && ((i.sharedWith || []).length > 0 || i.link?.enabled)), [state.items, state.meId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="page page-browser">
      <PageHeader title={t('Shared by Me')} subtitle={t('Manage who can access the files and folders you have shared.')} />
      <FileBrowser items={items} loadingKey="sbm" sortScope="shared-by-me" columns={['sharedWith', 'modified', 'size']} foldersFirst={false} defaultSort={{ key: 'modified', dir: 'desc' }}
        emptyState={{ icon: Share2, title: t("You haven't shared anything yet"), text: t('Use Share on any file or folder to give teammates access.') }} />
    </div>
  );
}

export function RecentView() {
  const { state } = useDrive();
  const t = useT();
  const [tab, setTab] = useState('opened');
  // Tabs pattern: arrow keys move between the two tabs (and select), only the selected one is in the Tab order.
  const TABS = ['opened', 'modified'];
  const onTabKey = (e) => {
    const i = TABS.indexOf(tab);
    const next = e.key === 'ArrowRight' ? TABS[(i + 1) % 2] : e.key === 'ArrowLeft' ? TABS[(i + 1) % 2] : e.key === 'Home' ? TABS[0] : e.key === 'End' ? TABS[1] : null;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    setTimeout(() => document.getElementById(`recent-tab-${next}`)?.focus(), 0);
  };
  // The 100 most recent by this tab's own date (whatever order the list is then shown in).
  const items = useMemo(() => {
    const all = alive(state).filter((i) => i.type === 'file' && canSee(state, i));
    if (tab === 'opened') return all.filter((i) => i.lastOpened).sort((a, b) => b.lastOpened - a.lastOpened).slice(0, 100);
    return all.filter((i) => Date.now() - i.modifiedAt < 30 * 86400000).sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, 100);
  }, [state, tab]);
  return (
    <div className="page page-browser">
      <PageHeader title={t('Recent Files')}>
        <div className="tabs" role="tablist" aria-label={t('Recent Files')} onKeyDown={onTabKey}>
          <button role="tab" id="recent-tab-opened" aria-selected={tab === 'opened'} aria-controls="recent-panel" tabIndex={tab === 'opened' ? 0 : -1} className={tab === 'opened' ? 'active' : ''} onClick={() => setTab('opened')}>{t('Recently opened')}</button>
          <button role="tab" id="recent-tab-modified" aria-selected={tab === 'modified'} aria-controls="recent-panel" tabIndex={tab === 'modified' ? 0 : -1} className={tab === 'modified' ? 'active' : ''} onClick={() => setTab('modified')}>{t('Recently modified')}</button>
        </div>
      </PageHeader>
      <div role="tabpanel" id="recent-panel" aria-labelledby={`recent-tab-${tab}`} className="tabpanel-fill">
      <FileBrowser key={tab} items={items} loadingKey={`recent-${tab}`} sortScope={`recent-${tab}`} foldersFirst={false}
        columns={tab === 'opened' ? ['lastOpened', 'location', 'owner'] : ['modified', 'location', 'owner']}
        defaultSort={tab === 'opened' ? { key: 'lastOpened', dir: 'desc' } : { key: 'modified', dir: 'desc' }}
        emptyState={{ icon: Clock, title: tab === 'opened' ? t('No recently opened files') : t('No recent changes'), text: t('Files you open or edit will appear here for quick access.') }} />
      </div>
    </div>

  );
}

export function FavoritesView() {
  const { state } = useDrive();
  const t = useT();
  const items = useMemo(() => alive(state).filter((i) => i.favorite), [state.items]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="page page-browser">
      <PageHeader title={t('Favorites')} subtitle={t('Quick access to the files and folders you starred.')} />
      <FileBrowser items={items} loadingKey="favs" sortScope="favorites" columns={['location', 'modified', 'size']}
        emptyState={{ icon: Star, title: t('No favorites yet'), text: t('Open the ⋮ menu on any file or folder (or right-click it) and choose “Add to Favorites” to add it to Favorites.') }} />
    </div>
  );
}

export function TrashView() {
  const { state, api } = useDrive();
  const ui = useUI();
  const t = useT();
  const items = useMemo(() => trashedForMe(state), [state]);
  // Only what Empty Trash really deletes for you (not held, not checked out, yours to delete) is counted.
  const deletableCount = useMemo(() => trashDeletable(state).length, [state]);
  const emptyTrash = () => ui.openDialog('confirm', {
    title: t('Empty Trash?'),
    message: deletableCount === items.length
      ? t('{n, plural, one {All # item in Trash will be permanently deleted. This action cannot be undone.} other {All # items in Trash will be permanently deleted. This action cannot be undone.}}', { n: deletableCount })
      : t('{n, plural, one {# of the {total} items in Trash will be permanently deleted. The others stay: they’re on legal hold, checked out, or only their owner can delete them. This action cannot be undone.} other {# of the {total} items in Trash will be permanently deleted. The others stay: they’re on legal hold, checked out, or only their owner can delete them. This action cannot be undone.}}', { n: deletableCount, total: items.length }),
    confirmLabel: t('Empty Trash'), cancelLabel: t('Cancel'), danger: true,
    onConfirm: () => {
      const { deleted, held, locked, kept } = api.emptyTrash();
      if (deleted) ui.toast(t('{n, plural, one {# item permanently deleted} other {# items permanently deleted}}', { n: deleted }), { type: 'success' });
      if (held) ui.toast(t('{n, plural, one {# item stays in Trash because of a legal hold} other {# items stay in Trash because of a legal hold}}', { n: held }), { type: 'warning', duration: 6000 });
      if (kept) ui.toast(t('{n, plural, one {# item stays in Trash: only its owner or a team folder manager can delete it permanently} other {# items stay in Trash: only their owners or a team folder manager can delete them permanently}}', { n: kept }), { type: 'info', duration: 6000 });
      if (locked) ui.toast(t('{n, plural, one {# item stays in Trash because it contains a file someone else has checked out} other {# items stay in Trash because they contain files someone else has checked out}}', { n: locked }), { type: 'warning', duration: 6000 });
    },
  });
  const days = state.org.policies.trashRetentionDays;
  const heldCount = items.filter((i) => blocksPermanentDelete(state, i.id)).length;
  const restoreAll = () => {
    const n = items.length;
    ui.openDialog('confirm', {
      title: t('{n, plural, one {Restore all # item?} other {Restore all # items?}}', { n }),
      message: t('{n, plural, one {All # item in Trash will go back to their original folders. Items whose folder no longer exists go to the top level.} other {All # items in Trash will go back to their original folders. Items whose folder no longer exists go to the top level.}}', { n }),
      confirmLabel: t('Restore all'), cancelLabel: t('Cancel'),
      onConfirm: () => {
        const relocated = api.restoreItems(items.map((i) => i.id)) || 0;
        const done = api.restoreItems.restored ?? n;
        ui.toast(t('{n, plural, one {# item restored} other {# items restored}}', { n: done }), { type: done ? 'success' : 'error' });
        if (done < n) ui.toast(t('{n, plural, one {# item stays in Trash: you can’t restore it} other {# items stay in Trash: you can’t restore them}}', { n: n - done }), { type: 'warning' });
        if (relocated) ui.toast(t('{n, plural, one {# item went back to the top level because the original folder no longer exists} other {# items went back to the top level because the original folder no longer exists}}', { n: relocated }), { type: 'info' });
      },
    });
  };
  return (
    <div className="page page-browser">
      <PageHeader title={t('Trash')} actions={items.length > 0 && (
        <>
          <button className="btn btn-secondary" onClick={restoreAll}>{t('Restore all')}</button>
          {/* Nothing here you may delete permanently: say why instead of offering "All 0 items". */}
          <button className="btn btn-danger-outline" onClick={emptyTrash} disabled={!deletableCount}
            title={deletableCount ? undefined : t('Nothing here can be deleted permanently by you: these items are on legal hold, checked out, or only their owners can delete them.')}><Trash2 size={15} /> {t('Empty Trash')}</button>
        </>
      )}>
        <div className="banner info"><Info size={16} /> {days ? t('Items in Trash are permanently deleted after {days} days.', { days }) : t('Your organization keeps Trash items until you delete them.')} {t('Restoring returns them to their original folder.')}{heldCount ? ` ${t('{n, plural, one {# item is on legal hold and won\'t be deleted.} other {# items are on legal hold and won\'t be deleted.}}', { n: heldCount })}` : ''}</div>
      </PageHeader>
      <FileBrowser items={items} context="trash" loadingKey="trash" sortScope="trash" columns={['deletedOn', 'purgeIn', 'originalLocation', 'folderSize']} foldersFirst={false}
        defaultSort={{ key: 'deletedOn', dir: 'desc' }}
        emptyState={{ icon: Trash2, title: t('Trash is empty'), text: t('Deleted files and folders are kept here until you remove them permanently.') }} />
    </div>
  );
}

export function useQueryParams() {
  return new URLSearchParams(useLocation().search);
}
