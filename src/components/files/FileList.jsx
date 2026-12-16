import { memo } from 'react';
import { useTapBehaviour } from './tap';
import { useNavigate } from 'react-router-dom';
import { Star, MoreVertical, Share2, ChevronUp, ChevronDown, Download, RotateCcw, Lock, MessageSquare, Clock, XCircle, ShieldAlert } from 'lucide-react';
import { FileIcon, Highlight } from '../common';
import { openCommentCount, labelsOf } from '../../store/selectors';
import { approvalFor, APPROVAL_STATUS } from '../../utils/productivity';
import Snippet from '../../search/Snippet';
import { useSearchIndex } from '../../search/searchIndex';
import { findingsFor, topSeverity, summarize } from '../../dlp/dlp';

/** Up to two label chips next to a name (+N for the rest). Clicking a chip searches by that label. */
/** Labels in a table row: compact colour dots (names on hover) so rows stay uncluttered. Full chips are in details. */
export function RowLabels({ item, state, max = 3 }) {
  const t = useT();
  const navigate = useNavigate();
  const labels = labelsOf(state, item);
  if (!labels.length || item.trashed) return null;
  const names = labels.map((l) => labelName(l, t)).join(', ');
  return (
    <span className="row-dots" title={t('Labels: {names}', { names })} aria-label={t('Labels: {names}', { names })} role="img">
      {labels.slice(0, max).map((l) => (
        // Mouse shortcut only (the dots aren't interactive for assistive tech; labels are searchable from details).
        <span key={l.id} className="row-dot" style={{ '--lc': l.color }} aria-hidden="true"
          onClick={(e) => { e.stopPropagation(); navigate(`/search?label=${l.id}`); }} />
      ))}
      {labels.length > max && <span className="label-more">+{labels.length - max}</span>}
    </span>
  );
}

/** Lock + open-comment indicators shown next to a file name. */
export function CollabBadges({ item, state }) {
  const t = useT();
  useSearchIndex(); // sensitive-data badges appear once the file's text is indexed
  if (item.type !== 'file' || item.trashed) return null;
  const dlp = findingsFor(state, item);
  const dlpSev = topSeverity(dlp);
  const comments = openCommentCount(item);
  const holder = item.lock ? (item.lock.by === state.meId ? t('you') : state.users.find((u) => u.id === item.lock.by)?.name || t('another user')) : null;
  const approval = approvalFor(state, item.id);
  const ap = approval && approval.status !== 'approved' ? approval : null; // approved files already carry the label
  if (!holder && !comments && !ap && !dlpSev) return null;
  const ApIcon = ap?.status === 'pending' ? Clock : XCircle;
  return (
    <span className="collab-badges">
      {dlpSev && <span className={`collab-badge dlp-${dlpSev}`} title={t('Sensitive data: {summary}', { summary: summarize(dlp) })} aria-label={t('Contains sensitive data: {summary}', { summary: summarize(dlp) })}><ShieldAlert size={12} /></span>}
      {ap && <span className={`collab-badge appr-${ap.status}`} title={t(APPROVAL_STATUS[ap.status].label)} aria-label={t(APPROVAL_STATUS[ap.status].label)}><ApIcon size={12} /></span>}
      {holder && <span className={`collab-badge lock ${item.lock.by === state.meId ? 'mine' : ''}`} title={t('Locked by {name}', { name: holder })} aria-label={t('Locked by {name}', { name: holder })}><Lock size={12} /></span>}
      {comments > 0 && <span className="collab-badge" title={t('{n, plural, one {# open comment} other {# open comments}}', { n: comments })} aria-label={t('{n, plural, one {# open comment} other {# open comments}}', { n: comments })}><MessageSquare size={12} />{comments}</span>}
    </span>
  );
}
import { COLUMNS } from './columns';
import { useT } from '../../i18n';
import { labelName } from '../../data/builtinText';
import { formatDate, formatSize } from '../../utils/format';
import { getFileType } from '../../utils/fileTypes';
import { useDropTarget, dragSourceProps } from './dnd';

const coarsePointer = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
/**
 * Double-click handler for a row or tile: one gesture opens the item once. With a mouse the first click selects and
 * the double-click opens; on touch the first tap already opened it, so the double-click that follows does nothing.
 */
export const openOnDoubleClick = (onOpen, item) => () => { if (!coarsePointer()) onOpen(item); };
/**
 * Click on a row's name: opens it. A double-click on the name opens once too: its first click opens, the second
 * click (and the double-click itself, see the button) are ignored, or it would open twice (two history entries,
 * or a second preview).
 */
export const openOnNameClick = (onOpen, item) => (e) => {
  // Ctrl/Cmd/Shift-click selects, as anywhere else on the row: leave it to the row's click handler.
  if (e.shiftKey || e.ctrlKey || e.metaKey) return;
  // On touch the row decides too: a tap opens, or toggles the item while selecting (see useTapBehaviour), so a
  // tapped name doesn't open a file or leave the folder in the middle of a selection.
  if (coarsePointer()) { if (e.detail > 1) e.stopPropagation(); return; }
  e.stopPropagation();
  if (e.detail > 1) return;
  onOpen(item);
};

function Checkbox({ checked, indeterminate, onChange, label }) {
  return (
    <span className="cb-wrap" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <input type="checkbox" className="cb" checked={checked} ref={(el) => { if (el) el.indeterminate = !!indeterminate; }} onChange={onChange} aria-label={label} />
    </span>
  );
}
export { Checkbox };

export const FileRow = memo(function FileRow({
  item, state, columns, selected, focused, onRowClick, onOpen, onContext, onMore, onQuickShare, onQuickDownload, onQuickRestore, toggleSelect,
  query, selectedIds, draggable, canDropInto, context, teamColor, showSnippets, rowIndex, selectionMode,
}) {
  const t = useT();
  // Touch works as in the grid: a tap opens (or toggles while selecting), a long press selects.
  const tap = useTapBehaviour(item, { selectionMode, onClick: onRowClick, onOpen, toggleSelect });
  const drop = useDropTarget(item.id, item.space, item.type === 'folder' && canDropInto);
  const sub = item.type === 'folder' ? t('Folder') : item.type === 'shortcut' ? t('Shortcut') : `${getFileType(item.ext).label} · ${formatSize(item.size)}`;
  return (
    <div
      className={`file-row ${selected ? 'selected' : ''} ${focused ? 'focused' : ''} ${drop.over ? 'drop-over' : ''}`}
      role="row"
      id={`fi-${item.id}`}
      aria-rowindex={rowIndex}
      aria-selected={selected}
      data-id={item.id}
      {...tap}
      onDoubleClick={openOnDoubleClick(onOpen, item)}
      onContextMenu={(e) => onContext(e, item)}
      {...dragSourceProps(item, selectedIds, draggable)}
      {...drop.props}
    >
      <div className="cell cell-check" role="gridcell"><Checkbox checked={selected} onChange={() => toggleSelect(item)} label={t('Select {name}', { name: item.name })} /></div>
      <div className="cell cell-name" role="gridcell">
        <FileIcon item={item} size={24} thumbs teamColor={teamColor} />
        <div className="name-wrap min0">
          {(() => {
            // Long names keep their extension visible: "Quarterly financial rep….xlsx", like Explorer.
            const dot = item.type === 'file' ? item.name.lastIndexOf('.') : -1;
            const split = dot > 0 && item.name.length - dot <= 8;
            return (
              <button className={`name-text${split ? ' split' : ''}`} onClick={openOnNameClick(onOpen, item)}
                onDoubleClick={(e) => e.stopPropagation()} title={item.name} aria-label={split ? item.name : undefined} tabIndex={-1}>
                {split
                  ? <><span className="name-base"><Highlight text={item.name.slice(0, dot)} query={query} /></span><span className="name-ext">{item.name.slice(dot)}</span></>
                  : <Highlight text={item.name} query={query} />}
              </button>
            );
          })()}
          <span className="name-sub">{context === 'trash' ? t('Deleted {date}', { date: formatDate(item.trashedAt) }) : `${sub} · ${formatDate(item.modifiedAt)}`}</span>
          {showSnippets && query && <Snippet id={item.id} q={query} name={item.name} radius={0} />}
        </div>
        <RowLabels item={item} state={state} />
        <CollabBadges item={item} state={state} />
        {item.favorite && <span className="fav-star-wrap" role="img" aria-label={t('Favorite')} title={t('Favorite')}><Star size={13} className="fav-star" fill="currentColor" aria-hidden="true" /></span>}
      </div>
      {columns.map((key) => (
        <div key={key} className={`cell cell-${key}`} role="gridcell">{COLUMNS[key].render(item, state)}</div>
      ))}
      <div className="cell cell-actions" role="gridcell">
        {context === 'trash' ? (
          <button className="icon-btn sm row-quick" tabIndex={-1} onClick={(e) => { e.stopPropagation(); onQuickRestore(item); }} data-tip={t('Restore')} aria-label={t('Restore {name}', { name: item.name })}><RotateCcw size={16} /></button>
        ) : (
          <>
            {/* Out of the Tab order (one stop per row, the ⋮ menu): the same actions are in the menu and Shift+F10. */}
            <button className="icon-btn sm row-quick" tabIndex={-1} onClick={(e) => { e.stopPropagation(); onQuickShare(item); }} data-tip={t('Share')} aria-label={t('Share {name}', { name: item.name })}><Share2 size={16} /></button>
            <button className="icon-btn sm row-quick" tabIndex={-1} onClick={(e) => { e.stopPropagation(); onQuickDownload(item); }} data-tip={t('Download')} aria-label={t('Download {name}', { name: item.name })}><Download size={16} /></button>
          </>
        )}
        <button className="icon-btn sm" onClick={(e) => { e.stopPropagation(); onMore(e, item); }} aria-label={t('More actions for {name}', { name: item.name })} data-tip={t('More actions')}><MoreVertical size={16} /></button>
      </div>
    </div>
  );
});

/** A column's sort button. Defined outside FileListHeader so it isn't a new component on every render
 * (which remounted the button and lost keyboard focus after each sort). */
function Head({ k, label, className, sort, onSort }) {
  return (
    <button className={`th ${className || ''} ${sort.key === k ? 'sorted' : ''}`} onClick={() => onSort(k)} title={label}>
      <span className="th-label">{label}</span>
      {sort.key === k && (sort.dir === 'asc' ? <ChevronUp size={14} /> : <ChevronDown size={14} />)}
    </button>
  );
}

export function FileListHeader({ columns, sort, onSort, allChecked, someChecked, onToggleAll }) {
  const t = useT();
  const ariaSort = (k) => (sort.key === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
  return (
    <div className="file-row file-head" role="row" aria-rowindex={1}>
      <div className="cell cell-check" role="columnheader" aria-label={t('Select all')}><Checkbox checked={allChecked} indeterminate={someChecked && !allChecked} onChange={onToggleAll} label={t('Select all')} /></div>
      <div className="cell cell-name" role="columnheader" aria-sort={ariaSort('name')}><Head k="name" label={t('Name')} sort={sort} onSort={onSort} /></div>
      {columns.map((key) => <div key={key} className={`cell cell-${key}`} role="columnheader" aria-sort={ariaSort(key)}><Head k={key} label={COLUMNS[key].label} sort={sort} onSort={onSort} /></div>)}
      <div className="cell cell-actions" role="columnheader"><span className="sr-only">{t('Actions')}</span></div>
    </div>
  );
}
