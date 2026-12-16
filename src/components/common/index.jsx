import { useId, useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { X, CheckCircle2, AlertCircle, Info, AlertTriangle, Users, CornerUpRight } from 'lucide-react';
import { getFileType, genThumb } from '../../utils/fileTypes';
import { initials, escapeRegExp, toDateInput, fromDateInput } from '../../utils/format';
import { blobRegistry, useDrive } from '../../store/DriveStore';
import { shortcutTarget } from '../../store/selectors';
import { thumbAllowed } from './thumbs';
import { useUI, useDialogLayer } from '../../store/UIContext';
// Shared building blocks may render outside the workspace store (sign-in, public pages), so they follow the
// active language without reading settings.
import { useActiveT } from '../../i18n';

/* ---------------- Avatar ---------------- */
// White initials need a background dark enough for 4.5:1 contrast; light user colours are darkened.
const avatarCache = new Map();
function lum(r, g, b) {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
export function avatarBg(color) {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return color || '#64748B';
  if (avatarCache.has(color)) return avatarCache.get(color);
  let [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  for (let k = 0; k < 12 && 1.05 / (lum(r, g, b) + 0.05) < 4.6; k++) { r *= 0.9; g *= 0.9; b *= 0.9; }
  const out = `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
  avatarCache.set(color, out);
  return out;
}

export function Avatar({ user, size = 28, title }) {
  if (!user) return <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.4, background: '#64748B' }}>?</span>;
  return (
    <span className="avatar" title={title ?? user.name} style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.33)), background: avatarBg(user.color) }}>
      {initials(user.name)}
    </span>
  );
}

export function AvatarStack({ users, max = 4, size = 24 }) {
  const shown = users.slice(0, max);
  return (
    <span className="avatar-stack">
      {shown.map((u) => <Avatar key={u.id} user={u} size={size} />)}
      {users.length > max && <span className="avatar avatar-more" style={{ width: size, height: size, fontSize: size * 0.38 }}>+{users.length - max}</span>}
    </span>
  );
}

/* ---------------- File / folder icons ---------------- */
export function FolderGlyph({ size = 32, color = '#F5B840', shared = false, team = false }) {
  const t = useActiveT();
  return (
    <span className="folder-glyph" style={{ width: size, height: size }}>
      <svg viewBox="0 0 40 32" width={size} height={size * 0.8} aria-hidden="true">
        <path d="M2 5a3 3 0 0 1 3-3h9.2a3 3 0 0 1 2.3 1.1L19 6h16a3 3 0 0 1 3 3v18a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z" fill={color} />
        <path d="M2 10a3 3 0 0 1 3-3h30a3 3 0 0 1 3 3v17a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z" fill={color} style={{ filter: 'brightness(1.12)' }} />
      </svg>
      {(shared || team) && (
        <span className="folder-badge" role="img" aria-label={team ? t('Team folder') : t('Shared folder')} title={team ? t('Team folder') : t('Shared folder')}><Users size={Math.max(8, size * 0.28)} strokeWidth={2.5} aria-hidden="true" /></span>
      )}
    </span>
  );
}

/**
 * Picture icons for the common file types: public/icons/filetypes (128 px), made from the originals in
 * design/filetypeicons by design/make_filetype_icons.py. Other types keep the drawn label icon below.
 */
const TYPE_ICON = { document: 'docx', spreadsheet: 'excel', presentation: 'ppt', pdf: 'pdf', image: 'image', archive: 'zip', video: 'mp4' };

export function FileGlyph({ ext, size = 32 }) {
  const t = getFileType(ext);
  const icon = TYPE_ICON[t.category];
  if (icon) return <img className="file-glyph" src={`/icons/filetypes/${icon}.png`} width={size} height={size} alt="" aria-hidden="true" draggable={false} />;
  return (
    <svg className="file-glyph" viewBox="0 0 32 40" width={size * 0.8} height={size} aria-hidden="true">
      <path d="M4 1h17l10 10v25a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V4a3 3 0 0 1 3-3z" fill="var(--file-bg)" stroke="var(--file-stroke)" />
      <path d="M21 1v7a3 3 0 0 0 3 3h7" fill="none" stroke="var(--file-stroke)" />
      <rect x="0" y="22" width={t.label.length > 3 ? 26 : 22} height="11" rx="2" fill={t.color} />
      <text x={t.label.length > 3 ? 13 : 11} y="30.2" textAnchor="middle" fontSize="7.4" fontWeight="700" fill="#fff" fontFamily="Poppins, sans-serif">{t.label}</text>
    </svg>
  );
}

export function thumbUrl(item) {
  if (!item || item.type !== 'file') return null;
  const cat = getFileType(item.ext).category;
  if (cat !== 'image') return null;
  if (item.dataUrl) return item.dataUrl;
  if (!thumbAllowed(item)) return null; // a big file on the server: its icon, not a full download
  const reg = blobRegistry.get(item.id);
  if (reg) return reg.url;
  if (item.thumb?.startsWith('gen:')) return genThumb(item.thumb.slice(4));
  return null;
}

/** A shortcut shows its target's icon with a small arrow; a broken one shows a faded icon. */
function ShortcutIcon({ item, size, thumbs }) {
  const { state } = useDrive();
  const target = shortcutTarget(state, item);
  return (
    <span className={`shortcut-icon ${target ? '' : 'broken'}`} style={{ width: size, height: size }}>
      {target ? <FileIcon item={target} size={size} thumbs={thumbs} /> : <FileGlyph ext="" size={size} />}
      <span className="shortcut-badge" style={{ width: Math.max(12, size * 0.42), height: Math.max(12, size * 0.42) }}><CornerUpRight size={Math.max(8, size * 0.3)} strokeWidth={2.6} /></span>
    </span>
  );
}

export function FileIcon({ item, size = 32, thumbs = false, teamColor }) {
  if (item.type === 'shortcut') return <ShortcutIcon item={item} size={size} thumbs={thumbs} />;
  if (item.type === 'folder') {
    return <FolderGlyph size={size} shared={item.sharedWith?.length > 0} color={item.color || teamColor || '#F5B840'} />;
  }
  const url = thumbs ? thumbUrl(item) : null;
  if (url) return <img className="file-thumb-sm" src={url} alt="" style={{ width: size, height: size }} draggable={false} />;
  return <FileGlyph ext={item.ext} size={size} />;
}

/* ---------------- Highlight ---------------- */
export function Highlight({ text, query }) {
  if (!query?.trim()) return text;
  const parts = text.split(new RegExp(`(${escapeRegExp(query.trim())})`, 'ig'));
  return parts.map((p, i) => (p.toLowerCase() === query.trim().toLowerCase() ? <mark key={i}>{p}</mark> : p));
}

/* ---------------- Modal ---------------- */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
const openModals = []; // mount order = stacking order (also covers modals rendered outside DialogHost)
const textValue = (el) => (el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : el.value);
/** True while a dialog is open (something else on the page shouldn't take focus then). */
export const anyModalOpen = () => openModals.length > 0;

/**
 * dismissible=false: Escape and backdrop clicks don't close it (only the buttons do).
 * A backdrop click is also ignored when it started inside the dialog (e.g. selecting text and releasing outside)
 * or when a text field was changed since the dialog opened, so typed input isn't lost by a stray click.
 */
export function Modal({ title, subtitle, onClose, children, footer, width = 480, className = '', icon, dismissible = true }) {
  const t = useActiveT();
  const titleId = useId();
  const ref = useRef(null);
  const backdropRef = useRef(null);
  const layer = useDialogLayer();
  const openedAt = useRef(Date.now());
  const downOnBackdrop = useRef(false);
  const snapshot = useRef(null);
  const token = useRef({});
  // Keep the latest callbacks/flags in refs so a parent re-render (new onClose identity) never re-runs the focus logic.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dismissRef = useRef(dismissible);
  dismissRef.current = dismissible;
  const layerTop = useRef(layer.top);
  layerTop.current = layer.top;
  const isTop = () => layerTop.current && openModals[openModals.length - 1] === token.current;

  const takeSnapshot = () => {
    const m = new Map();
    ref.current?.querySelectorAll('input, textarea').forEach((el) => m.set(el, textValue(el)));
    snapshot.current = m;
  };
  const isDirty = () => {
    const snap = snapshot.current;
    if (!snap || !ref.current) return false;
    return [...ref.current.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]), textarea')]
      .some((el) => (snap.has(el) ? snap.get(el) !== textValue(el) : el.value.trim() !== '' && el.value !== el.defaultValue));
  };

  const onBackdropDown = (e) => { downOnBackdrop.current = e.target === e.currentTarget; };
  const onBackdropClick = (e) => {
    const started = downOnBackdrop.current;
    downOnBackdrop.current = false;
    if (!started || e.target !== e.currentTarget) return; // press started inside the dialog
    if (!isTop() || !dismissRef.current) return;
    if (e.detail > 1 || Date.now() - openedAt.current < 400) return; // tail of the click that opened it
    if (isDirty()) { ref.current?.classList.remove('modal-nudge'); void ref.current?.offsetWidth; ref.current?.classList.add('modal-nudge'); return; }
    onCloseRef.current?.();
  };

  useEffect(() => {
    const me = token.current;
    openModals.push(me);
    const prev = document.activeElement;
    const onKey = (e) => {
      if (!isTop()) return;
      if (e.key === 'Escape') {
        if (document.querySelector('[data-popup-open]') || document.querySelector('.context-menu') || ref.current?.querySelector('.popover')) return;
        e.stopPropagation();
        if (dismissRef.current) onCloseRef.current?.();
        return;
      }
      if (e.key !== 'Tab' || !ref.current) return;
      const active = document.activeElement;
      if (active && !ref.current.contains(active) && active.closest?.('.context-menu, .fsel-list, .popover')) return; // a popup of this dialog
      const els = [...ref.current.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === active);
      if (!els.length) { e.preventDefault(); ref.current.focus(); return; }
      const first = els[0];
      const last = els[els.length - 1];
      const inside = ref.current.contains(active);
      if (e.shiftKey && (!inside || active === first || active === ref.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (!inside || active === last)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    const timer = setTimeout(() => {
      takeSnapshot();
      if (!isTop() || !ref.current) return;
      if (ref.current.contains(document.activeElement)) return; // something inside already took focus
      const el = ref.current.querySelector('[data-autofocus], input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button.btn-primary:not([disabled])');
      (el || ref.current).focus();
    }, 30);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      clearTimeout(timer);
      const i = openModals.indexOf(me);
      if (i >= 0) openModals.splice(i, 1);
      // Return focus to whatever opened the dialog (if it's still on the page).
      // Deferred: the dialog underneath (if any) is still inert until its own effect runs.
      setTimeout(() => { if (prev && prev !== document.body && document.contains(prev)) prev.focus?.({ preventScroll: true }); }, 0);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A dialog covered by another one (e.g. a confirmation) is inert until it's on top again.
  useEffect(() => {
    const el = backdropRef.current;
    if (!el) return;
    el.inert = !layer.top;
    if (layer.top) el.removeAttribute('aria-hidden'); else el.setAttribute('aria-hidden', 'true');
  }, [layer.top]);

  return createPortal(
    <div className={`modal-backdrop ${layer.top ? '' : 'modal-under'}`} onMouseDown={onBackdropDown} onClick={onBackdropClick} ref={backdropRef}>
      <div className={`modal ${className}`} style={{ maxWidth: width }} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} tabIndex={-1}>
        <div className="modal-header">
          {icon && <span className="modal-icon">{icon}</span>}
          <div className="modal-titles">
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ---------------- Popover hook ---------------- */
export function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      // Escape inside the popover hands focus back to its trigger (the first button of the anchor).
      const inside = ref.current?.contains(document.activeElement);
      setOpen(false);
      if (inside) ref.current?.querySelector('button')?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const toggle = useCallback(() => setOpen((o) => !o), []);
  return { open, setOpen, toggle, ref };
}

/* ---------------- Menu list ---------------- */
/**
 * items: { label, icon?, onClick, disabled?, hint?, danger?, active?, check?, shortcut? } | { divider } | { header }.
 * Disabled entries stay focusable (aria-disabled) so their `hint` (why it's unavailable) can be read and seen.
 */
export function MenuList({ items, onClose }) {
  const ref = useRef(null);
  const navBtns = () => [...(ref.current?.querySelectorAll('button.menu-item') || [])];
  useEffect(() => {
    const first = navBtns().find((b) => b.getAttribute('aria-disabled') !== 'true') || navBtns()[0];
    first?.focus({ preventScroll: true });
  }, []);
  const onKeyDown = (e) => {
    const btns = navBtns();
    if (!btns.length) return;
    const i = btns.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); btns[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); btns[btns.length - 1].focus(); }
    else if (e.key === 'Tab') { onClose?.(); }
  };
  const cleaned = items.filter(Boolean).filter((it, i, arr) => !(it.divider && (i === 0 || arr[i - 1]?.divider || i === arr.length - 1)));
  return (
    <div className="menu" role="menu" ref={ref} onKeyDown={onKeyDown}>
      {cleaned.map((it, i) => it.divider ? <div key={i} className="menu-divider" role="separator" /> : it.header ? (
        <div key={i} className="menu-header" role="presentation">{it.header}</div>
      ) : (
        <button key={i} type="button" role={it.check !== undefined ? 'menuitemcheckbox' : 'menuitem'} aria-checked={it.check !== undefined ? !!it.check : undefined}
          className={`menu-item ${it.danger ? 'danger' : ''} ${it.active ? 'active' : ''} ${it.disabled ? 'is-disabled' : ''} ${it.hint ? 'has-hint' : ''}`}
          aria-disabled={it.disabled ? 'true' : undefined} title={it.hint || undefined}
          aria-describedby={it.hint ? `mh-${i}` : undefined}
          onClick={(e) => { e.stopPropagation(); if (it.disabled) return; onClose?.(); it.onClick?.(); }}>
          {it.icon && <it.icon size={16} className="menu-icon" />}
          <span className="menu-label">
            {it.label}
            {it.hint && <span className="menu-hint" id={`mh-${i}`}>{it.hint}</span>}
          </span>
          {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
          {it.check && <span className="menu-check" aria-hidden="true">✓</span>}
        </button>
      ))}
    </div>
  );
}

/* ---------------- Context menu host ---------------- */
export function ContextMenuHost() {
  const { menu, hideMenu } = useUI();
  const ref = useRef(null);
  const trigger = useRef(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const refocusTrigger = () => {
    const t = trigger.current;
    if (t && t !== document.body && document.contains(t)) t.focus?.({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    // Remember what had focus (the row / ⋮ button) so Escape can return there.
    if (!ref.current.contains(document.activeElement)) trigger.current = document.activeElement;
    const r = ref.current.getBoundingClientRect();
    const x = Math.min(menu.x, window.innerWidth - r.width - 8);
    const fitsBelow = menu.y + r.height <= window.innerHeight - 8;
    const y = fitsBelow ? menu.y : Math.max(8, Math.min(menu.y - r.height, window.innerHeight - r.height - 8));
    setPos({ x: Math.max(8, x), y });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) hideMenu(); };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      hideMenu();
      refocusTrigger();
    };
    // Close when the *user* scrolls (wheel/touch) outside the menu. Plain 'scroll' events also fire when a panel
    // re-renders and the browser adjusts its scroll position, which used to close the menu the moment it opened.
    const userScroll = (e) => { if (ref.current && !ref.current.contains(e.target)) hideMenu(); };
    const t = setTimeout(() => { document.addEventListener('mousedown', close); document.addEventListener('contextmenu', close); }, 0);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', hideMenu);
    window.addEventListener('wheel', userScroll, { capture: true, passive: true });
    window.addEventListener('touchmove', userScroll, { capture: true, passive: true });
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', close);
      document.removeEventListener('contextmenu', close);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', hideMenu);
      window.removeEventListener('wheel', userScroll, { capture: true });
      window.removeEventListener('touchmove', userScroll, { capture: true });
    };
  }, [menu, hideMenu]);
  if (!menu) return null;
  return createPortal(
    <div className="context-menu pop-in" ref={ref} style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      {/* Choosing an item hands focus back to the row / ⋮ button first, so a dialog the item opens remembers that
          (not the menu item, which is gone once the menu closes) and returns focus there when it closes. */}
      <MenuList items={menu.items} onClose={() => { hideMenu(); refocusTrigger(); }} />
    </div>,
    document.body,
  );
}

/* ---------------- Toasts ---------------- */
const TOAST_ICON = { success: CheckCircle2, error: AlertCircle, info: Info, warning: AlertTriangle };
export function Toasts() {
  const { toasts, dismissToast, pauseToast, resumeToast } = useUI();
  const t = useActiveT();
  return (
    // One live region for all toasts (each toast being its own region too made screen readers say some twice).
    // It is always in the page, so a toast added to it is read out when it appears.
    <div className="toasts" aria-live="polite" aria-relevant="additions">
      {toasts.map((toast) => {
        const Icon = TOAST_ICON[toast.type] || Info;
        return (
          // Hover or keyboard focus keeps a toast on screen (so its Undo can be reached); leaving resumes the timer.
          <div key={toast.id} className={`toast toast-${toast.type}`}
            onMouseEnter={() => pauseToast(toast.id)} onMouseLeave={() => resumeToast(toast.id)}
            onFocus={() => pauseToast(toast.id)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) resumeToast(toast.id); }}>
            <Icon size={18} className="toast-icon" aria-hidden="true" />
            <span className="toast-msg">{toast.message}</span>
            {toast.action && <button type="button" className="toast-action" onClick={() => { toast.action.onClick(); dismissToast(toast.id); }}>{toast.action.label}</button>}
            <button type="button" className="toast-close" onClick={() => dismissToast(toast.id)} aria-label={t('Dismiss notification')}><X size={14} /></button>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- Misc ---------------- */
export function EmptyState({ icon: Icon, title, text, action, compact, heading = 'h2' }) {
  const Heading = heading; // 'h1' when the empty state is the whole page (not found, no access)
  return (
    <div className={`empty-state ${compact ? 'compact' : ''}`}>
      {Icon && <div className="empty-icon"><Icon size={compact ? 28 : 40} strokeWidth={1.4} /></div>}
      {/* h2: an empty state sits right under the page's h1 (an h3 there skips a level for screen readers). */}
      <Heading className="empty-title">{title}</Heading>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

/** The timestamp a date field should save for its text, or null: only a complete date from today on that differs. */
export function dateToCommit(text, value, now = Date.now()) {
  const ts = fromDateInput(text);
  return ts && ts >= now && ts !== value ? ts : null;
}

/**
 * A date field that saves without a Save button, but only once the date is finished: when the field loses focus,
 * on Enter, or after a short pause in typing (so a date picked from the calendar saves too). While a date is typed
 * the browser reports every digit (day 1 before 15, year 0002 before 2027): those in-between dates are never saved.
 * value: timestamp | null; onCommit(timestamp) runs for each valid, changed date.
 */
export function CommitDateInput({ value, onCommit, className = 'input input-date', onBlur, onKeyDown, ...rest }) {
  const [text, setText] = useState(toDateInput(value));
  const [error, setError] = useState('');
  const t = useActiveT();
  const timer = useRef(null);
  const latest = useRef({ text, value, onCommit });
  latest.current = { text, value, onCommit };
  useEffect(() => { setText(toDateInput(value)); }, [value]);
  const commit = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
    const { text: str, value: cur, onCommit: save } = latest.current;
    const ts = dateToCommit(str, cur);
    if (ts) save(ts);
    return ts;
  }, []);
  // Leaving the dialog before the pause is over still saves a finished date.
  useEffect(() => () => { if (timer.current) commit(); }, [commit]);
  return (
    <span className="date-commit">
      <input type="date" className={className} value={text} min={toDateInput(Date.now())} aria-invalid={!!error || undefined}
        onChange={(e) => {
          setText(e.target.value); setError('');
          latest.current = { ...latest.current, text: e.target.value };
          clearTimeout(timer.current);
          timer.current = setTimeout(commit, 1500);
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } onKeyDown?.(e); }}
        onBlur={(e) => {
          commit();
          const ts = fromDateInput(text);
          if (text && !(ts && ts >= Date.now())) { setError(t('Choose today or a later date')); setText(toDateInput(value)); }
          onBlur?.(e);
        }} {...rest} />
      {error && <span className="field-error" role="alert">{error}</span>}
    </span>
  );
}

/** Tabs pattern: the tab a key moves to (Left/Right wrap around, Home/End go to the ends), or null for other keys. */
export function nextTabId(ids, current, key) {
  if (!ids.length) return null;
  const i = Math.max(0, ids.indexOf(current));
  if (key === 'ArrowRight') return ids[(i + 1) % ids.length];
  if (key === 'ArrowLeft') return ids[(i - 1 + ids.length) % ids.length];
  if (key === 'Home') return ids[0];
  if (key === 'End') return ids[ids.length - 1];
  return null;
}

/**
 * Ids for <Tabs idPrefix> and its role="tabpanel": the tab button, the one shared panel, and (panelPerTab, when
 * every tab keeps its own panel mounted) that tab's own panel.
 */
export const tabIds = (prefix, id) => ({ tab: `${prefix}-tab-${id}`, panel: `${prefix}-panel`, ownPanel: `${prefix}-panel-${id}` });

/**
 * A row of tabs (WAI-ARIA tabs pattern): a labelled tablist, only the selected tab in the Tab order, and the arrow
 * keys (and Home / End) move to the next tab and select it. tabs: [{ id, label, icon?, count? }]. Give the content a
 * role="tabpanel" with id={tabIds(idPrefix).panel} and aria-labelledby={tabIds(idPrefix, value).tab}; where the
 * content can't be wrapped in one, pass hasPanel={false} so the tabs don't point at a panel that isn't there. With
 * panelPerTab, each tab controls its own panel (id={tabIds(idPrefix, id).ownPanel}).
 */
export function Tabs({ tabs, value, onChange, label, idPrefix, className = 'tabs', hasPanel = true, panelPerTab = false }) {
  const auto = useId().replace(/:/g, '');
  const prefix = idPrefix || `tabs${auto}`;
  const listRef = useRef(null);
  const ids = tabs.map((x) => x.id);
  const focusId = ids.includes(value) ? value : ids[0]; // the one tab in the Tab order (the first, if none is selected)
  const onKeyDown = (e) => {
    const next = nextTabId(ids, value, e.key);
    if (!next) return;
    e.preventDefault();
    onChange(next);
    listRef.current?.querySelector(`[data-tab="${next}"]`)?.focus();
  };
  return (
    <div className={className} role="tablist" aria-label={label} ref={listRef} onKeyDown={onKeyDown}>
      {tabs.map(({ id, label: text, icon: Icon, count }) => {
        const { tab, panel, ownPanel } = tabIds(prefix, id);
        return (
          <button key={id} type="button" role="tab" id={tab} data-tab={id} aria-selected={value === id} aria-controls={!hasPanel ? undefined : panelPerTab ? ownPanel : panel}
            tabIndex={id === focusId ? 0 : -1} className={value === id ? 'active' : ''} onClick={() => onChange(id)}>
            {Icon && <Icon size={14} />}{Icon ? ' ' : null}{text}{count ? <span className="tab-count">{count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** The option a key moves to in a radio group of n (from option i), wrapping around; null for other keys. */
export function radioStep(i, n, key) {
  if (!n) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') return (i + 1) % n;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (i - 1 + n) % n;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  return null;
}

/**
 * A role="radiogroup" around role="radio" buttons (each with aria-checked and its own onClick): one Tab stop (the
 * checked option, or the first), and Arrow keys / Home / End move to and choose an option, as in a native radio
 * group. The buttons stay as they are; their tab order is set here after every render.
 */
export function RadioGroup({ label, className, children, ...rest }) {
  const ref = useRef(null);
  const radios = () => [...(ref.current?.querySelectorAll('[role="radio"]') || [])].filter((b) => !b.disabled);
  useLayoutEffect(() => {
    const all = radios();
    const on = all.find((b) => b.getAttribute('aria-checked') === 'true') || all[0];
    all.forEach((b) => { b.tabIndex = b === on ? 0 : -1; });
  });
  const onKeyDown = (e) => {
    const all = radios();
    const i = all.indexOf(document.activeElement);
    if (i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const to = radioStep(i, all.length, e.key);
    if (to == null) return;
    e.preventDefault();
    e.stopPropagation(); // not also a file-list move (the file list listens for arrows on the window)
    const next = all[to];
    next.focus();
    if (next.getAttribute('aria-checked') !== 'true') next.click();
  };
  return <div {...rest} className={className} role="radiogroup" aria-label={label} ref={ref} onKeyDown={onKeyDown}>{children}</div>;
}

export function Switch({ checked, onChange, label, id, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} id={id} disabled={disabled}
      className={`switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span className="switch-knob" />
    </button>
  );
}

export function SkeletonRows({ rows = 8, grid = false }) {
  if (grid) {
    return (
      <div className="file-grid">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="file-card skeleton-card"><div className="skel skel-thumb" /><div className="skel skel-line" /><div className="skel skel-line short" /></div>
        ))}
      </div>
    );
  }
  return (
    <div className="skeleton-list">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton-row">
          <div className="skel skel-box" /><div className="skel skel-line" style={{ width: `${30 + ((i * 17) % 30)}%` }} />
          <div className="skel skel-line short" /><div className="skel skel-line short" />
        </div>
      ))}
    </div>
  );
}

export function ProgressBar({ value, tone, label }) {
  const t = useActiveT();
  return (
    <div className={`progress ${tone || ''}`} role="progressbar" aria-label={label ?? t('Progress')} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className="progress-fill" style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

export function RoleSelect({ value, onChange, roles = ['viewer', 'commenter', 'editor'], small, disabled, label }) {
  const t = useActiveT();
  const labels = { viewer: 'Viewer', commenter: 'Commenter', editor: 'Editor', Admin: 'Admin', Organizer: 'Organizer', Editor: 'Editor', Viewer: 'Viewer', Member: 'Member' }; // shown with t()
  return (
    <select className={`select ${small ? 'select-sm' : ''}`} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} aria-label={label ?? t('Access level')}>
      {roles.map((r) => <option key={r} value={r}>{labels[r] ? t(labels[r]) : r}</option>)}
    </select>
  );
}
