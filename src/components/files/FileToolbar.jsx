import {
  List, LayoutGrid, ArrowUpDown, Filter, X, Share2, Download, FolderInput, Copy, Star, Trash2,
  RotateCcw, XCircle, PanelRightOpen, PanelRightClose, Check, ArrowUp, ArrowDown, MoreHorizontal, ChevronDown,
} from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { CATEGORY_FILTERS } from '../../utils/fileTypes';
import { usePopover, MenuList } from '../common';
import { t as tNow, useT } from '../../i18n';

// Labels are getters so they read in the active language wherever these lists are used.
const option = (id, label) => ({ id, get label() { return tNow(label); } });
export const MODIFIED_FILTERS = [
  option('any', 'Any time'),
  option('today', 'Today'),
  option('7d', 'Last 7 days'),
  option('30d', 'Last 30 days'),
  option('year', 'This year'),
];
export const OWNER_FILTERS = [
  option('any', 'Anyone'),
  option('me', 'Owned by me'),
  option('others', 'Not owned by me'),
];

/** Pill-style filter button with a dropdown menu. Options: { id, label, icon? } or { header } for a section title. */
export function FilterDropdown({ label, value, options, onChange, defaultId = 'any' }) {
  const pop = usePopover();
  const t = useT();
  const tr = (s) => (typeof s === 'string' ? t(s) : s); // option lists come from several places; unknown strings stay as-is
  const current = options.find((o) => o.id === value);
  const active = value !== defaultId;
  return (
    <div className="popover-anchor filter-pill" ref={pop.ref}>
      <button type="button" className={`filter-btn ${active ? 'active' : ''}`} onClick={pop.toggle} aria-haspopup="menu" aria-expanded={pop.open}
        aria-label={active ? `${tr(label)}: ${tr(current?.label)}` : undefined}>
        <span>{active ? tr(current?.label) : tr(label)}</span>
        {!active && <ChevronDown size={14} className="filter-caret" aria-hidden="true" />}
      </button>
      {/* A sibling of the filter button (not nested inside it) so both are real, separately focusable buttons. */}
      {active && <button type="button" className="filter-clear" aria-label={t('Clear {name} filter', { name: tr(label) })} onClick={() => onChange(defaultId)}><X size={12} /></button>}
      {pop.open && (
        <div className="popover pop-in align-left">
          <MenuList items={options.map((o) => (o.header ? { header: tr(o.header) } : { label: tr(o.label), icon: o.icon, check: o.id === value, onClick: () => onChange(o.id) }))} onClose={() => pop.setOpen(false)} />
        </div>
      )}
    </div>
  );
}

function SortDropdown({ sort, setSort, options }) {
  const pop = usePopover();
  const t = useT();
  const label = t(options.find((o) => o.key === sort.key)?.label || 'Name');
  return (
    <div className="popover-anchor" ref={pop.ref}>
      <button className="filter-btn ghost" onClick={pop.toggle} aria-haspopup="menu" aria-expanded={pop.open} aria-label={t('Sort by {name}', { name: label })}>

        <ArrowUpDown size={14} /><span className="hide-xs">{label}</span>
        {sort.dir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
      </button>
      {pop.open && (
        <div className="popover pop-in">
          <MenuList
            onClose={() => pop.setOpen(false)}
            items={[
              { header: t('Sort by') },
              ...options.map((o) => ({ label: t(o.label), check: o.key === sort.key, onClick: () => setSort({ key: o.key, dir: sort.dir }) })),
              { divider: true },
              { label: t('Ascending'), icon: ArrowUp, check: sort.dir === 'asc', onClick: () => setSort({ ...sort, dir: 'asc' }) },
              { label: t('Descending'), icon: ArrowDown, check: sort.dir === 'desc', onClick: () => setSort({ ...sort, dir: 'desc' }) },
            ]}
          />
        </div>
      )}
    </div>
  );
}

/**
 * How much of the selection bar's buttons fit on one line: 0 = icons with labels, 1 = icons only, 1 + k = icons
 * with the last k buttons left out (every action is still in the "More actions" menu). The bar never wraps, so it
 * keeps the filter bar's height whatever is selected and the list under it never moves (U2).
 */
export function useFittedActions(count, deps) {
  const ref = useRef(null);
  const [level, setLevel] = useState(0);
  const [resized, setResized] = useState(0); // bumped when the bar's width changes, so a fitted bar is measured again
  const max = 1 + Math.max(0, count - 1);
  // Start again from full labels when the buttons change or the bar is resized; the effect below then steps down.
  const key = deps.join('\u0001');
  const [seen, setSeen] = useState(key);
  if (seen !== key) { setSeen(key); setLevel(0); }
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || level >= max) return;
    if (el.scrollWidth > el.clientWidth + 1) setLevel((l) => Math.min(max, l + 1));
  }, [level, max, key, resized]); // each step re-renders, so this runs again until the buttons fit (at most `max` steps)
  useLayoutEffect(() => {
    const el = ref.current?.closest('.file-toolbar');
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    let width = el.getBoundingClientRect().width;
    const ro = new ResizeObserver(([e]) => {
      const w = e.contentRect.width;
      if (Math.abs(w - width) < 1) return;
      width = w;
      setLevel(0);
      setResized((n) => n + 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, iconsOnly: level >= 1, hidden: Math.max(0, level - 1) };
}

export default function FileToolbar(props) {
  // Two components, so the selection bar's hooks run only while it is shown.
  return props.selectedItems.length > 0 ? <SelectionBar {...props} /> : <ViewBar {...props} />;
}

function SelectionBar({ selectedItems, clearSelection, context, actions, detailsOpen, toggleDetails, totalCount, onSelectAll }) {
  const n = selectedItems.length;
  const moreMenu = usePopover();
  const t = useT();
  const allFav = selectedItems.every((i) => i.favorite);
  const isTrash = context === 'trash';
  // The buttons do what the same entries of the ⋮ menu do, and are unavailable (with the same reason) when
  // those are: e.g. Move for view-only items, Remove from Shared with Me instead of Trash for others' files.
  const menu = actions.menu(selectedItems);
  const entry = (id) => menu.find((m) => m && m.id === id);
  const like = (id, own) => {
    const m = entry(id);
    if (!m) return own;
    return { ...own, label: id === 'trash' || id === 'deleteForever' ? m.label : own.label, icon: own.icon, onClick: m.onClick, disabled: !!m.disabled, hint: m.hint };
  };
  const bulk = isTrash
    ? [
      like('restore', { label: t('Restore'), icon: RotateCcw, onClick: () => actions.restore(selectedItems) }),
      like('deleteForever', { label: t('Delete permanently'), icon: XCircle, danger: true, onClick: () => actions.deleteForever(selectedItems) }),
    ]
    : [
      n === 1 && like('share', { label: t('Share'), icon: Share2, onClick: () => actions.share(selectedItems[0]) }),
      like('download', { label: t('Download'), icon: Download, onClick: () => actions.download(selectedItems) }),
      like('move', { label: t('Move'), icon: FolderInput, onClick: () => actions.move(selectedItems) }),
      like('copy', { label: t('Copy'), icon: Copy, onClick: () => actions.copy(selectedItems) }),
      { label: allFav ? t('Unfavorite') : t('Favorite'), icon: Star, onClick: () => actions.setFavorite(selectedItems, !allFav) },
      like('trash', { label: t('Move to Trash'), icon: Trash2, danger: true, onClick: () => actions.trash(selectedItems) }),
    ].filter(Boolean);
  const fit = useFittedActions(bulk.length, [n < totalCount, ...bulk.map((b) => b.label)]);
  const shown = fit.hidden ? bulk.slice(0, bulk.length - fit.hidden) : bulk;
  return (
    <div className={`file-toolbar selection-mode ${fit.iconsOnly ? 'icons-only' : ''}`} role="toolbar" aria-label={t('Selection actions')}>
      <button className="icon-btn" onClick={clearSelection} aria-label={t('Clear selection')} data-tip={t('Clear selection')}><X size={17} /></button>
      <span className="sel-count">{t('{n} selected', { n })}</span>
      {n < totalCount && <button className="link-btn" onClick={onSelectAll}>{t('Select all {n}', { n: totalCount })}</button>}
      <div className="sel-actions">
        <div className="sel-buttons" ref={fit.ref}>
          {shown.map((b) => (
            // Unavailable buttons stay focusable (aria-disabled) so the reason can be heard and seen, as in the menu.
            <button key={b.label} type="button" className={`tool-btn ${b.danger ? 'danger' : ''} ${b.disabled ? 'is-disabled' : ''}`} onClick={() => { if (!b.disabled) b.onClick(); }}
              data-tip={b.disabled && b.hint ? `${b.label}: ${b.hint}` : b.label} aria-label={b.label} aria-disabled={b.disabled ? 'true' : undefined}
              aria-description={b.disabled && b.hint ? b.hint : undefined}>
              <b.icon size={16} aria-hidden="true" /><span className="tool-label" aria-hidden="true">{b.label}</span>
            </button>
          ))}
        </div>
        <div className="popover-anchor" ref={moreMenu.ref}>
          <button type="button" className="tool-btn" onClick={moreMenu.toggle} aria-label={t('More actions')} aria-haspopup="menu" aria-expanded={moreMenu.open} data-tip={t('More actions')}><MoreHorizontal size={16} /></button>
          {moreMenu.open && <div className="popover pop-in"><MenuList items={actions.menu(selectedItems)} onClose={() => moreMenu.setOpen(false)} /></div>}
        </div>
      </div>
      <div className="toolbar-right">
        <button className={`icon-btn ${detailsOpen ? 'active' : ''}`} onClick={toggleDetails} data-tip={detailsOpen ? t('Hide details') : t('Show details')} aria-label={t('Toggle details panel')}>
          {detailsOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
        </button>
      </div>
    </div>
  );
}

function ViewBar({
  context, filters, setFilters, sort, setSort, sortOptions, view, setView, detailsOpen, toggleDetails, totalCount, showFilters = true, customFilters,
}) {
  const t = useT();
  return (
    <div className="file-toolbar" role="toolbar" aria-label={t('File view options')}>
      {customFilters ? <div className="filters">{customFilters}</div> : showFilters && (
        <div className="filters">
          <Filter size={14} className="muted hide-xs" />
          <FilterDropdown label={t('Type')} value={filters.type} options={CATEGORY_FILTERS} onChange={(v) => setFilters({ ...filters, type: v })} defaultId="all" />
          <FilterDropdown label={context === 'trash' ? t('Deleted') : t('Modified')} value={filters.modified} options={MODIFIED_FILTERS} onChange={(v) => setFilters({ ...filters, modified: v })} />
          {context !== 'trash' && <FilterDropdown label={t('Owner')} value={filters.owner} options={OWNER_FILTERS} onChange={(v) => setFilters({ ...filters, owner: v })} />}
          {(filters.type !== 'all' || filters.modified !== 'any' || filters.owner !== 'any') && (
            <button className="link-btn" onClick={() => setFilters({ type: 'all', modified: 'any', owner: 'any' })}>{t('Reset')}</button>
          )}
        </div>
      )}
      <div className="toolbar-right">
        <span className="item-total hide-sm">{t('{n, plural, one {# item} other {# items}}', { n: totalCount })}</span>
        <SortDropdown sort={sort} setSort={setSort} options={sortOptions} />
        <div className="view-switch" role="radiogroup" aria-label={t('View')}>
          <button role="radio" aria-checked={view === 'list'} className={view === 'list' ? 'active' : ''} onClick={() => setView('list')} data-tip={t('List view')} aria-label={t('List view')}><List size={16} /></button>
          <button role="radio" aria-checked={view === 'grid'} className={view === 'grid' ? 'active' : ''} onClick={() => setView('grid')} data-tip={t('Grid view')} aria-label={t('Grid view')}><LayoutGrid size={16} /></button>
        </div>
        <button className={`icon-btn ${detailsOpen ? 'active' : ''}`} onClick={toggleDetails} data-tip={detailsOpen ? t('Hide details') : t('Show details')} aria-label={t('Toggle details panel')}>
          {detailsOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
        </button>
      </div>
    </div>
  );
}

export { Check };
