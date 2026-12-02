import { memo, useRef } from 'react';
import { MoreVertical, Star, Users, Link2, Lock, MessageSquare, CornerUpRight } from 'lucide-react';
import { FileIcon, Highlight, thumbUrl, FolderGlyph } from '../common';
import { formatDate, formatSize } from '../../utils/format';
import { getFileType } from '../../utils/fileTypes';
import { itemCount, openCommentCount, labelsOf, shortcutTarget } from '../../store/selectors';
import { useDropTarget, dragSourceProps } from './dnd';
import Snippet from '../../search/Snippet';
import { Checkbox } from './FileList';
import { usePdfThumb } from './usePdfThumb';
import CardPreview from './CardPreview';
import { useImageThumb } from './useImageThumb';
import { blobRegistry } from '../../store/DriveStore';
import { useT } from '../../i18n';

const coarse = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

/**
 * Touch: a tap opens the item (or toggles it while you're selecting), a long press selects it.
 * Mouse/keyboard keep click-to-select, double-click-to-open.
 */
function useTapBehaviour(item, { selectionMode, onClick, onOpen, toggleSelect }) {
  const timer = useRef(null);
  const longPressed = useRef(false);
  const start = useRef(null);
  const cancel = () => { clearTimeout(timer.current); timer.current = null; };
  return {
    onPointerDown: (e) => {
      if (e.pointerType !== 'touch') return;
      longPressed.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      cancel();
      timer.current = setTimeout(() => { longPressed.current = true; toggleSelect(item); navigator.vibrate?.(15); }, 500);
    },
    onPointerMove: (e) => { if (timer.current && start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) cancel(); },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onClick: (e) => {
      if (longPressed.current) { longPressed.current = false; e.preventDefault(); return; }
      if (coarse() && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
        if (selectionMode) toggleSelect(item); else onOpen(item);
        return;
      }
      onClick(e, item);
    },
    onContextMenuCapture: (e) => {
      // The long press already selected the item; don't also pop the menu over it.
      if (longPressed.current) { e.preventDefault(); e.stopPropagation(); }
    },
  };
}

function CardThumb({ item }) {
  const t = useT();
  const url = useImageThumb(item, thumbUrl(item));
  const pdfThumb = usePdfThumb(item);
  if (url) return <img src={url} alt="" className="card-img" draggable={false} loading="lazy" />;
  if (getFileType(item.ext).category === 'image' && blobRegistry.has(item.id)) return <div className="card-icon-thumb" aria-hidden="true" />; // small copy on its way
  if (pdfThumb) return <img src={pdfThumb} alt={t('First page of {name}', { name: item.name })} className="card-pdf" draggable={false} />;
  return <CardPreview item={item} />;
}

export const FolderTile = memo(function FolderTile({ item, state, selected, focused, selectionMode, onClick, onOpen, onContext, onMore, toggleSelect, query, selectedIds, draggable, canDropInto, teamColor }) {
  const t = useT();
  const drop = useDropTarget(item.id, item.space, canDropInto);
  const tap = useTapBehaviour(item, { selectionMode, onClick, onOpen, toggleSelect });
  const n = itemCount(state.items, item.id);
  const countLabel = t('{n, plural, one {# item} other {# items}}', { n });
  return (
    <div className={`folder-tile ${selected ? 'selected' : ''} ${focused ? 'focused' : ''} ${drop.over ? 'drop-over' : ''}`} data-id={item.id} {...tap} onDoubleClick={() => onOpen(item)} onContextMenu={(e) => onContext(e, item)}
      {...dragSourceProps(item, selectedIds, draggable)} {...drop.props} role="row" id={`fi-${item.id}`} aria-selected={selected} aria-label={t('{name}, folder, {count}', { name: item.name, count: countLabel })}>
      <div className={`tile-check ${selected || selectionMode ? 'show' : ''}`} role="gridcell"><Checkbox checked={selected} onChange={() => toggleSelect(item)} label={t('Select {name}', { name: item.name })} /></div>
      {!(selected || selectionMode) && <FolderGlyph size={20} shared={item.sharedWith?.length > 0} color={item.color || teamColor} />}
      <div className="min0 grow" role="gridcell">
        <div className="card-name-row">
          <div className="tile-name truncate" title={`${item.name} · ${countLabel}`}><Highlight text={item.name} query={query} /></div>
          {labelsOf(state, item).length > 0 && (
            <span className="label-dots" title={labelsOf(state, item).map((l) => l.name).join(', ')}>
              {labelsOf(state, item).slice(0, 4).map((l) => <span key={l.id} className="label-dot" style={{ background: l.color }} />)}
            </span>
          )}
        </div>
      </div>
      {/* Star and menu button sit in their own cell (a grid row may only contain cells). */}
      <span className="tile-actions" role="gridcell">
        {item.favorite && <span className="fav-star-wrap" role="img" aria-label={t('Favorite')} title={t('Favorite')}><Star size={13} className="fav-star" fill="currentColor" aria-hidden="true" /></span>}
        <button className="icon-btn sm" onClick={(e) => { e.stopPropagation(); onMore(e, item); }} aria-label={t('More actions for {name}', { name: item.name })}><MoreVertical size={16} /></button>
      </span>
    </div>
  );
});

export const FileCard = memo(function FileCard({ item, state, selected, focused, selectionMode, onClick, onOpen, onContext, onMore, toggleSelect, query, selectedIds, draggable, context, showSnippets }) {
  const t = useT();
  const tap = useTapBehaviour(item, { selectionMode, onClick, onOpen, toggleSelect });
  const isShortcut = item.type === 'shortcut';
  const target = isShortcut ? shortcutTarget(state, item) : null;
  const ft = getFileType(isShortcut ? target?.ext : item.ext);
  const shared = item.sharedWith?.length > 0;
  const meta = isShortcut
    ? (target ? (target.type === 'folder' ? t('Shortcut to folder') : t('Shortcut to {name}', { name: ft.label })) : t('Broken shortcut'))
    : `${ft.label} · ${formatSize(item.size)} · ${context === 'trash' ? t('Deleted {date}', { date: formatDate(item.trashedAt) }) : formatDate(item.modifiedAt)}`;
  return (
    <div className={`file-card ${selected ? 'selected' : ''} ${focused ? 'focused' : ''} ${isShortcut && !target ? 'broken' : ''}`} data-id={item.id} {...tap} onDoubleClick={() => onOpen(item)} onContextMenu={(e) => onContext(e, item)}
      {...dragSourceProps(item, selectedIds, draggable)} role="row" id={`fi-${item.id}`} aria-selected={selected} aria-label={`${item.name}, ${meta}`}>
      <div className="card-body" role="gridcell">
        {/* While selecting, the checkbox takes the file icon's place (as on folder tiles). */}
        <div className={`tile-check ${selected || selectionMode ? 'show' : ''}`}><Checkbox checked={selected} onChange={() => toggleSelect(item)} label={t('Select {name}', { name: item.name })} /></div>
        {!(selected || selectionMode) && <FileIcon item={item} size={18} />}
        <div className="card-name-row min0 grow">
          <div className="card-name truncate" title={`${item.name}
${meta}`}><Highlight text={item.name} query={query} /></div>
          {!item.trashed && labelsOf(state, item).length > 0 && (
            <span className="label-dots" title={labelsOf(state, item).map((l) => l.name).join(', ')}>
              {labelsOf(state, item).slice(0, 4).map((l) => <span key={l.id} className="label-dot" style={{ background: l.color }} />)}
            </span>
          )}
        </div>
        <button className="icon-btn sm" onClick={(e) => { e.stopPropagation(); onMore(e, item); }} aria-label={t('More actions for {name}', { name: item.name })}><MoreVertical size={16} /></button>
      </div>
      <div className="card-thumb" role="gridcell">
        {target?.type === 'folder'
          ? <div className="card-icon-thumb"><FolderGlyph size={64} color={target.color || undefined} /></div>
          : <CardThumb item={target || item} />}
        {isShortcut && <span className="card-shortcut" role="img" aria-label={t('Shortcut')} title={t('Shortcut')}><CornerUpRight size={14} strokeWidth={2.6} /></span>}
        <div className="card-badges">
          {item.favorite && <span className="card-badge fav" role="img" aria-label={t('Favorite')} title={t('Favorite')}><Star size={12} fill="currentColor" aria-hidden="true" /></span>}
          {shared && <span className="card-badge" role="img" aria-label={t('Shared with people')} title={t('Shared with people')}><Users size={12} aria-hidden="true" /></span>}
          {item.link?.enabled && <span className="card-badge" role="img" aria-label={t('Link sharing on')} title={t('Link sharing on')}><Link2 size={12} aria-hidden="true" /></span>}
          {item.lock && !item.trashed && <span className="card-badge lock" role="img" title={t('Locked')} aria-label={t('Locked')}><Lock size={12} aria-hidden="true" /></span>}
          {openCommentCount(item) > 0 && !item.trashed && <span className="card-badge" role="img" title={t('{n, plural, one {# open comment} other {# open comments}}', { n: openCommentCount(item) })} aria-label={t('{n, plural, one {# open comment} other {# open comments}}', { n: openCommentCount(item) })}><MessageSquare size={12} aria-hidden="true" />{openCommentCount(item)}</span>}
        </div>
      </div>
      {showSnippets && query && <div className="card-snippet"><Snippet id={item.id} q={query} name={item.name} radius={0} /></div>}
    </div>
  );
});
