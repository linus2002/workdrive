import { useState, useRef, useEffect } from 'react';
import { useDrive } from '../../store/DriveStore';
import { useUI } from '../../store/UIContext';
import { useUploadActions } from '../../store/UploadContext';
import { spaceLabel, accessOf, canEdit, ancestors } from '../../store/selectors';
import { readDrop } from '../../utils/dropFiles';
import { t } from '../../i18n';

export const DRAG_TYPE = 'application/x-workvault-items';

/** Drag-source props for an item (drags the whole selection if the item is selected). */
export function dragSourceProps(item, selectedIds, enabled = true) {
  if (!enabled) return {};
  return {
    draggable: true,
    onDragStart: (e) => {
      const ids = selectedIds?.has(item.id) ? [...selectedIds] : [item.id];
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
      e.dataTransfer.effectAllowed = 'copyMove';
      const ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      ghost.textContent = ids.length > 1 ? t('{n} items', { n: ids.length }) : item.name;
      document.body.appendChild(ghost);
      e.dataTransfer.setDragImage(ghost, 12, 12);
      setTimeout(() => ghost.remove(), 0);
    },
  };
}

/** Drop target that moves dragged items into a folder or uploads dropped OS files there. */
export function useDropTarget(folderId, space, enabled = true) {
  const { api, state } = useDrive();
  const { toast } = useUI();
  const uploads = useUploadActions();
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  // A drop on a nested target (a folder row) stops propagation, so this target never sees dragleave/drop:
  // reset whenever any drag ends anywhere, or the highlight would stay on.
  useEffect(() => {
    if (!enabled) return undefined;
    const reset = () => { depth.current = 0; setOver(false); };
    window.addEventListener('drop', reset, true);
    window.addEventListener('dragend', reset, true);
    return () => { window.removeEventListener('drop', reset, true); window.removeEventListener('dragend', reset, true); };
  }, [enabled]);
  if (!enabled) return { over: false, props: {} };
  const accepts = (e) => e.dataTransfer.types.includes(DRAG_TYPE) || e.dataTransfer.types.includes('Files');
  return {
    over,
    props: {
      onDragEnter: (e) => { if (!accepts(e)) return; e.preventDefault(); depth.current++; setOver(true); },
      onDragOver: (e) => { if (!accepts(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = e.dataTransfer.types.includes('Files') ? 'copy' : 'move'; },
      onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); },
      onDrop: (e) => {
        depth.current = 0;
        setOver(false);
        if (!accepts(e)) return;
        e.preventDefault();
        e.stopPropagation();
        const raw = e.dataTransfer.getData(DRAG_TYPE);
        if (raw) {
          const dragged = JSON.parse(raw);
          // A folder dropped on one of its own subfolders: say so (it can't go inside itself).
          if (folderId && ancestors(state.items, folderId).some((a) => dragged.includes(a.id))) {
            toast(t('You can’t move a folder into itself'), { type: 'warning' });
            return;
          }
          const all = dragged.filter((id) => id !== folderId); // dropped on one of the dragged folders: the rest go in
          if (!all.length) return;
          // Only items you can edit may be moved (same rule as the Move dialog / context menu).
          const ids = all.filter((id) => canEdit(accessOf(state, state.items[id])));
          const denied = all.length - ids.length;
          if (!ids.length) { toast(denied > 1 ? t('You don’t have permission to move these items') : t('You don’t have permission to move this item'), { type: 'warning' }); return; }
          const origin = ids.map((id) => ({ id, parentId: state.items[id]?.parentId || null, space: state.items[id]?.space }));
          const res = api.moveItems(ids, folderId, space);
          if (res.quota) { toast(t('Nothing was moved: {reason}', { reason: res.quota }), { type: 'error' }); return; }
          const target = folderId ? state.items[folderId]?.name : spaceLabel(state, space);
          const skipped = [denied + (res.denied || 0) && t('{n} view-only', { n: denied + (res.denied || 0) }), res.locked && t('{n} locked', { n: res.locked }), res.held && t('{n} on legal hold', { n: res.held }), res.lostAccess && t("{n} you'd lose access to (it isn't yours)", { n: res.lostAccess })].filter(Boolean).join(', ');
          const undo = { label: t('Undo'), onClick: () => {
            const groups = new Map();
            origin.forEach((o) => { const k = `${o.space}|${o.parentId || ''}`; if (!groups.has(k)) groups.set(k, { ...o, ids: [] }); groups.get(k).ids.push(o.id); });
            groups.forEach((g) => api.moveItems(g.ids, g.parentId, g.space));
          } };
          if (res.moved) { const what = res.moved === 1 ? `"${state.items[ids[0]]?.name || ''}"` : t('{n} items', { n: res.moved }); toast(skipped ? t('Moved {what} to "{dest}" · skipped {why}', { what, dest: target, why: skipped }) : t('Moved {what} to "{dest}"', { what, dest: target }), { type: 'success', action: undo }); }
          else if (skipped) toast(t('Nothing was moved: {reason}', { reason: skipped }), { type: 'warning' });
          else if (res.skipped) toast(t('Items are already in that folder'), { type: 'info' });
        } else if (e.dataTransfer.files?.length) {
          readDrop(e.dataTransfer).then((files) => uploads.upload(files, folderId, space)).catch(() => toast(t('Could not read the dropped items'), { type: 'error' }));
        }
      },
    },
  };
}
