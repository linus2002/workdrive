// Ribbon building blocks shared by the document and spreadsheet editors (buttons, groups, dropdowns, palettes).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { t } from '../i18n/core';

const mix = (hex, to, amt) => {
  const a = parseInt(hex, 16); const b = to === 'w' ? 0xffffff : 0;
  const ch = (s) => Math.round(((a >> s) & 255) * (1 - amt) + ((b >> s) & 255) * amt);
  return ((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0').toUpperCase();
};
const THEME = ['FFFFFF', '000000', 'E8E8E8', '0E2841', '156082', 'E97132', '196B24', '0F9ED5', 'A02B93', '4EA72E'];
export const THEME_ROWS = [THEME, ...[[0.8, 'w'], [0.6, 'w'], [0.4, 'w'], [0.25, 'b'], [0.5, 'b']].map(([amt, to], r) => THEME.map((c, i) => (
  i === 0 ? mix(c, 'b', [0.05, 0.15, 0.25, 0.35, 0.5][r]) : i === 1 ? mix(c, 'w', [0.5, 0.35, 0.25, 0.15, 0.05][r]) : mix(c, to, amt))))];
export const STANDARD = ['C00000', 'FF0000', 'FFC000', 'FFFF00', '92D050', '00B050', '00B0F0', '0070C0', '002060', '7030A0'];
// Names read aloud for the swatches (as Office's: "Blue, Accent 1, Lighter 40%"), not their hex codes.
const STANDARD_NAMES = ['Dark red', 'Red', 'Orange', 'Yellow', 'Light green', 'Green', 'Light blue', 'Blue', 'Dark blue', 'Purple'];
const THEME_NAMES = ['White, Background 1', 'Black, Text 1', 'Light Gray, Background 2', 'Dark Blue, Text 2', 'Blue, Accent 1', 'Orange, Accent 2',
  'Green, Accent 3', 'Light Blue, Accent 4', 'Purple, Accent 5', 'Green, Accent 6'];
/** The name of the theme swatch in row `r` (0: the colour itself; then its lighter and darker shades), column `i`. */
export function themeColorName(r, i) {
  const name = t(THEME_NAMES[i]);
  if (!r) return name;
  const shade = i === 0 ? t('Darker {n}%', { n: [5, 15, 25, 35, 50][r - 1] })
    : i === 1 ? t('Lighter {n}%', { n: [50, 35, 25, 15, 5][r - 1] })
      : r <= 3 ? t('Lighter {n}%', { n: [80, 60, 40][r - 1] }) : t('Darker {n}%', { n: [25, 50][r - 4] });
  return t('{color}, {shade}', { color: name, shade });
}
export const standardColorName = (i) => t(STANDARD_NAMES[i]);

/* ---------------- Ribbon pieces ---------------- */

export const keep = (e) => e.preventDefault(); // ribbon clicks keep the caret / selection in the page

export function Btn({ icon: Icon, label, tip, onClick, active, disabled, big, showLabel, className = '', children, ...rest }) {
  return (
    <button type="button" className={`wd-btn ${big ? 'big' : ''} ${active ? 'on' : ''} ${className}`} onMouseDown={keep} onClick={onClick}
      disabled={disabled} aria-label={label} aria-pressed={active === undefined ? undefined : !!active} data-tip={tip || label} {...rest}>
      {Icon && <Icon size={big ? 24 : 16} strokeWidth={big ? 1.6 : 2} />}
      {(big || showLabel) && <span className="wd-btn-label">{label}</span>}
      {children}
    </button>
  );
}

/** A ribbon group; `launcher` adds Office's small "more options" button beside the label (opens the full dialog). */
export function Group({ label, children, className = '', launcher, launcherTip }) {
  return (
    <div className={`wd-group ${className}`} role="group" aria-label={label}>
      <div className="wd-group-body">{children}</div>
      <div className="wd-group-label">
        {label}
        {launcher && (
          <button type="button" className="wd-launcher" onMouseDown={keep} onClick={launcher} aria-label={launcherTip || t('{label} settings', { label })} data-tip={launcherTip || t('{label} settings', { label })}>
            <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><path d="M1 1h4M1 1v4M3 3l5 5M8 4.5V8H4.5" fill="none" stroke="currentColor" strokeWidth="1.1" /></svg>
          </button>
        )}
      </div>
    </div>
  );
}

const ITEMS = 'button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), [role=menuitem], [tabindex="0"]';
/**
 * Arrow keys in an open menu, as in Office: Up / Down move through the items (wrapping), Home / End jump to the
 * ends; in a colour grid Left / Right move one swatch and Up / Down one row. Typing in a box in the menu is left alone.
 */
export function menuKeys(e) {
  const pop = e.currentTarget;
  const t = e.target;
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  if (t.matches?.('input:not([type=color]):not([type=checkbox]):not([type=radio]), textarea, select')) return;
  const items = [...pop.querySelectorAll(ITEMS)].filter((el) => el.offsetParent !== null || el === t);
  if (!items.length) return;
  let i = items.indexOf(t.closest?.(ITEMS) || t);
  const grid = t.classList?.contains('wd-color') ? t.parentElement : null;
  if (grid && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
    const cells = [...grid.children];
    const cols = Math.max(1, Math.round(grid.clientWidth / (cells[0]?.offsetWidth || 1))) || 10;
    const k = cells.indexOf(t);
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
    if (cells[k + step]) { e.preventDefault(); cells[k + step].focus(); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); return; }
    // past the grid's top or bottom row: on to the item before / after the grid
    i = items.indexOf(e.key === 'ArrowUp' ? cells[0] : cells[cells.length - 1]);
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return;
  e.preventDefault();
  if (e.key === 'Home') i = 0;
  else if (e.key === 'End') i = items.length - 1;
  else if (i < 0) i = e.key === 'ArrowUp' ? items.length - 1 : 0;
  else i = (i + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
  items[i].focus();
}
/** Focus the first item of a menu opened from the keyboard. */
export function focusFirst(pop) {
  const el = pop?.querySelector(ITEMS);
  el?.focus({ preventScroll: true });
}

/** A button with a dropdown arrow; `id` names its popover in the editor's single open-menu state. */
export function Drop({ id, menu, setMenu, icon, label, tip, active, children, main, wide, showLabel, big, swatch, className = '', disabled }) {
  const open = menu === id && !disabled;
  const kbd = useRef(false); // opened from the keyboard: its first item takes the focus
  const pop = useRef(null);
  useEffect(() => {
    if (open && kbd.current) focusFirst(pop.current);
    if (!open) kbd.current = false;
  }, [open]);
  const btn = (
    <button type="button" className={`wd-btn wd-drop-btn ${big ? 'big' : ''} ${active ? 'on' : ''} ${main ? 'arrow-only' : ''}`} onMouseDown={keep}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') kbd.current = true;
        if (e.key === 'ArrowDown' && !open) { e.preventDefault(); kbd.current = true; setMenu(id); }
      }}
      onClick={() => setMenu(open ? null : id)} aria-label={main ? t('{label} options', { label }) : label} aria-haspopup="true" aria-expanded={open} data-tip={tip || label} disabled={disabled}>
      {!main && icon && (() => { const I = icon; return <I size={big ? 24 : 16} strokeWidth={big ? 1.6 : 2} />; })()}
      {!main && (big || showLabel) && <span className="wd-btn-label">{label}</span>}
      <ChevronDown size={12} className="wd-caret" />
    </button>
  );
  return (
    <div className={`wd-drop ${main ? 'split' : ''} ${className}`} data-menu={id}>
      {main && (() => { const I = icon; return <button type="button" className={`wd-btn split-main ${active ? 'on' : ''}`} onMouseDown={keep} onClick={main} aria-label={label} data-tip={tip || label}><I size={16} />{swatch && <span className="wd-swatch" style={{ background: swatch }} />}</button>; })()}
      {btn}
      {open && <div ref={pop} className={`wd-pop ${wide ? 'wide' : ''}`} role="menu" onKeyDown={menuKeys} onMouseDown={(e) => { if (!['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) e.preventDefault(); }}>{children}</div>}
    </div>
  );
}

export function MenuItem({ icon: Icon, label, detail, onClick, active, style }) {
  return (
    <button type="button" role="menuitem" className={`wd-menu-item ${active ? 'on' : ''}`} onMouseDown={keep} onClick={onClick}>
      {Icon ? <Icon size={16} /> : <span className="wd-mi-pad" />}
      <span className="wd-mi-text"><span style={style}>{label}</span>{detail && <small>{detail}</small>}</span>
    </button>
  );
}

export function Palette({ onPick, none, noneLabel = t('No Color'), automatic, custom = true }) {
  return (
    <div className="wd-palette">
      {automatic && <button type="button" className="wd-menu-item" onMouseDown={keep} onClick={() => onPick(automatic)}><span className="wd-chip" style={{ background: '#000' }} /> {t('Automatic')}</button>}
      <div className="wd-pal-title">{t('Theme Colors')}</div>
      <div className="wd-pal-grid">
        {THEME_ROWS.map((row, r) => row.map((c, i) => <button key={`${r}${c}`} type="button" className="wd-color" style={{ background: `#${c}` }} onMouseDown={keep} onClick={() => onPick(`#${c}`)} aria-label={themeColorName(r, i)} data-tip={themeColorName(r, i)} />))}
      </div>
      <div className="wd-pal-title">{t('Standard Colors')}</div>
      <div className="wd-pal-grid">
        {STANDARD.map((c, i) => <button key={c} type="button" className="wd-color" style={{ background: `#${c}` }} onMouseDown={keep} onClick={() => onPick(`#${c}`)} aria-label={standardColorName(i)} data-tip={standardColorName(i)} />)}
      </div>
      {none && <button type="button" className="wd-menu-item" onMouseDown={keep} onClick={() => onPick(null)}><span className="wd-chip none" /> {noneLabel}</button>}
      {custom && <CustomColor onPick={onPick} />}
    </div>
  );
}

/**
 * "More Colors…": the browser's colour picker. The colour is applied once the picker is closed (the native
 * `change` event), not on every move inside it (React's onChange is `input`): applying closes the menu, and that
 * took the picker away after the first drag.
 */
function CustomColor({ onPick }) {
  const ref = useRef(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  useEffect(() => {
    const el = ref.current;
    const done = () => pick.current(el.value);
    el?.addEventListener('change', done);
    return () => el?.removeEventListener('change', done);
  }, []);
  return (
    <label className="wd-menu-item wd-custom-color">
      <span className="wd-chip rainbow" /> {t('More Colors…')}
      <input ref={ref} type="color" defaultValue="#000000" aria-label={t('Pick a custom colour')} />
    </label>
  );
}

/** Font name / size box: type a value (Enter) or pick from the list. */
export function Combo({ value, options, onPick, label, width, render, menu, setMenu, id }) {
  const [text, setText] = useState(String(value ?? ''));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(String(value ?? '')); }, [value, editing]);
  const open = menu === id;
  return (
    <div className="wd-combo" style={{ width }} data-menu={id}>
      <input className="wd-combo-input" value={text} aria-label={label} data-tip={label}
        onFocus={(e) => { setEditing(true); e.target.select(); }} onBlur={() => setEditing(false)}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); if (text.trim()) onPick(text.trim()); setEditing(false); e.currentTarget.blur(); }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setText(String(value ?? '')); e.currentTarget.blur(); }
        }} />
      <button type="button" className="wd-combo-btn" onMouseDown={keep} onClick={() => setMenu(open ? null : id)} aria-label={t('{label} list', { label })} aria-expanded={open}><ChevronDown size={13} /></button>
      {open && (
        <div className="wd-pop wd-combo-list" role="listbox" style={{ minWidth: width }} onKeyDown={menuKeys}>
          {options.map((o) => (
            <button key={o} type="button" role="option" aria-selected={String(o) === String(value)} className={`wd-menu-item ${String(o) === String(value) ? 'on' : ''}`} onMouseDown={keep} onClick={() => { onPick(String(o)); setMenu(null); }}>
              {render ? render(o) : o}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}


/** Close the open ribbon menu on an outside click or Escape. */
export function useMenuDismiss(menu, setMenu, onEscape) {
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (e) => { if (!e.target.closest?.(`[data-menu="${menu}"]`)) setMenu(null); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(null); onEscape?.(); } };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey, true); };
  }, [menu]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Menus are placed in window coordinates under their button and kept inside the window, so a scrolled (phone)
 * ribbon can't clip them. Scrolling the ribbon or resizing closes the open menu.
 */
export function useMenuPlacement(rootRef, menu, setMenu) {
  useLayoutEffect(() => {
    const anchor = menu && rootRef.current?.querySelector(`[data-menu="${menu}"]`);
    const pop = anchor?.querySelector('.wd-pop');
    if (!pop) return undefined;
    const a = anchor.getBoundingClientRect();
    const top = a.bottom + 4;
    Object.assign(pop.style, { position: 'fixed', top: `${top}px`, right: 'auto', maxHeight: `${Math.max(160, window.innerHeight - top - 12)}px` });
    const w = pop.offsetWidth;
    const left = pop.classList.contains('wd-pop-end') || pop.classList.contains('wd-styles-pop') ? a.right - w : a.left;
    pop.style.left = `${Math.max(8, Math.min(left, window.innerWidth - w - 8))}px`;
    const close = () => setMenu(null);
    const ribbon = rootRef.current.querySelector('.wd-ribbon');
    ribbon?.addEventListener('scroll', close, { passive: true });
    window.addEventListener('resize', close);
    return () => { ribbon?.removeEventListener('scroll', close); window.removeEventListener('resize', close); };
  }, [menu]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Keep the ribbon on one row, like Office: when it doesn't fit, step down through compact levels
 * (data-fit 1: no captions on small buttons, tighter groups; 2: smaller big buttons and boxes) and only as a last
 * resort scroll sideways (data-fit 3). Re-measured when the ribbon resizes or its content (`dep`, the tab) changes.
 */
export function useRibbonFit(ref, dep) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => {
      // 'h' hides the captions of columns marked .shrink only (low-priority buttons), before all captions go at '1'.
      for (const level of ['0', 'h', '1', '2', '3']) {
        el.dataset.fit = level;
        if (el.scrollWidth <= el.clientWidth + 1) break;
      }
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return undefined;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; fit(); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, dep]);
}

/**
 * Keyboard for a row of ribbon tabs (role="tablist"): Left / Right (and Home / End) move to the next tab and select it,
 * as in Office. Put it on the tablist's onKeyDown; tabs should have tabIndex 0 when selected, -1 otherwise.
 */
export function tabListKeys(e) {
  const keys = { ArrowLeft: -1, ArrowRight: 1, Home: 'first', End: 'last' };
  if (!(e.key in keys)) return;
  const tabs = [...e.currentTarget.querySelectorAll('[role="tab"]')].filter((t) => !t.disabled);
  if (!tabs.length) return;
  e.preventDefault();
  const at = tabs.indexOf(document.activeElement);
  const k = keys[e.key];
  const next = k === 'first' ? tabs[0] : k === 'last' ? tabs[tabs.length - 1] : tabs[(Math.max(0, at) + k + tabs.length) % tabs.length];
  next.focus();
  next.click();
}

let tipCssAdded = false;
const tipCanvas = { ctx: null };
const tipWidth = (text) => {
  try {
    tipCanvas.ctx ||= document.createElement('canvas').getContext('2d');
    tipCanvas.ctx.font = `500 12px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`;
    return Math.ceil(tipCanvas.ctx.measureText(text).width) + 18;
  } catch { return text.length * 7 + 18; }
};
/**
 * Keeps the CSS tooltips ([data-tip]) of everything inside `rootRef` inside the window: each is placed in window
 * coordinates when it is about to show (below the ribbon for ribbon buttons, so it doesn't cover the next row of
 * buttons; above the control near the bottom of the window; shifted in from the left and right edges).
 */
export function useTipPlacement(rootRef) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    if (!tipCssAdded && !document.getElementById('wd-tip-css')) {
      const s = document.createElement('style');
      s.id = 'wd-tip-css';
      s.textContent = "@media (hover: hover) { [data-tip-fixed]:hover::after, [data-tip-fixed]:focus-visible::after { position: fixed !important; top: var(--tip-y) !important; left: var(--tip-x) !important; right: auto !important; bottom: auto !important; transform: none !important; max-width: calc(100vw - 16px); white-space: normal !important; } }";
      document.head.appendChild(s);
      tipCssAdded = true;
    }
    const place = (e) => {
      const el = e.target.closest?.('[data-tip]');
      if (!el || !root.contains(el)) return;
      const text = el.getAttribute('data-tip') || '';
      const r = el.getBoundingClientRect();
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const w = Math.min(vw - 16, tipWidth(text));
      const ribbon = el.closest('.wd-ribbon');
      let y = (ribbon && !el.closest('.wd-pop') ? Math.max(r.bottom, ribbon.getBoundingClientRect().bottom) : r.bottom) + 6;
      if (y + 30 > window.innerHeight) y = Math.max(4, r.top - 30);
      const x = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, vw - w - 8));
      el.style.setProperty('--tip-x', `${Math.round(x)}px`);
      el.style.setProperty('--tip-y', `${Math.round(y)}px`);
      el.setAttribute('data-tip-fixed', '');
    };
    root.addEventListener('pointerover', place, true);
    root.addEventListener('focusin', place, true);
    return () => { root.removeEventListener('pointerover', place, true); root.removeEventListener('focusin', place, true); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * F6 / Shift+F6 move focus between the editor's regions (ribbon tabs, the document or grid, the status bar), as in
 * Office — a keyboard route out of the page, where Tab types a tab character. `regions` are CSS selectors inside root.
 */
export function useF6Regions(rootRef, regions) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const onKey = (e) => {
      if (e.key !== 'F6') return;
      const els = regions.map((sel) => root.querySelector(sel)).filter(Boolean);
      if (!els.length) return;
      e.preventDefault(); e.stopPropagation();
      const at = els.findIndex((el) => el.contains(document.activeElement));
      const next = els[(at + (e.shiftKey ? -1 : 1) + els.length) % els.length];
      const target = next.matches('button, input, textarea, select, [tabindex], [contenteditable="true"]') ? next : next.querySelector('button, input, textarea, select, [tabindex]');
      (target || next).focus({ preventScroll: true });
    };
    root.addEventListener('keydown', onKey, true);
    return () => root.removeEventListener('keydown', onKey, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Pointer drags followed on the window (moving, resizing, drawing…): `onDrag` starts following, `offDrag` stops.
 * A drag also ends on pointercancel (a touch that became a scroll, a system gesture, the pen leaving the screen),
 * and every drag still going when the component unmounts is stopped, so no listener is left behind.
 */
export function useDrags() {
  const ref = useRef(null);
  if (!ref.current) ref.current = new Map(); // up -> move
  useEffect(() => () => {
    for (const [up, move] of ref.current) { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); }
    ref.current.clear();
  }, []);
  return ref.current;
}
export const onDrag = (bag, move, up) => { window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up); bag?.set(up, move); };
export const offDrag = (bag, move, up) => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); bag?.delete(up); };
