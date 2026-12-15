// Slide editor UI pieces: ribbon groups that fold into a button when the window is too narrow (instead of hiding
// behind a sideways scroll), the confirmation dialog used instead of the browser's own boxes, and the editor's extra
// CSS (phone layout, banners, hints), added once at run time.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { keep } from '../editor/ribbon';
import { useDialogFocus } from '../utils/useDialogFocus';
import { t } from '../i18n/core';

/** A translation whose key names its context in brackets ('Layout (ribbon tab)'): English shows the word without it. */
export const tc = (key) => { const s = t(key); return s === key ? key.replace(/ \([^)]*\)$/, '') : s; };

/**
 * A ribbon group. When the ribbon can't fit (useRibbonFold), it shows as one button with its name; the button opens
 * the group's commands in a panel under it (as in PowerPoint).
 */
export function Group({ label, children, className = '', launcher, launcherTip }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!ref.current?.contains(e.target) && !e.target.closest?.('.wd-pop')) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.wd-pop')) { e.stopPropagation(); setOpen(false); ref.current?.querySelector('.pp-fold-btn')?.focus(); } };
    const onScroll = () => setOpen(false);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onScroll);
    return () => { document.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', onScroll); };
  }, [open]);
  const toggle = () => {
    if (!open) { const r = ref.current.getBoundingClientRect(); setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - 340)), top: r.bottom + 2 }); }
    setOpen(!open);
  };
  return (
    <div className={`wd-group pp-group ${open ? 'open' : ''} ${className}`} role="group" aria-label={label} ref={ref}>
      <button type="button" className="wd-btn big pp-fold-btn" onMouseDown={keep} onClick={toggle} aria-expanded={open} aria-haspopup="true" data-tip={label}>
        <span className="pp-fold-name">{label}</span><ChevronDown size={12} aria-hidden="true" />
      </button>
      <div className="wd-group-body" style={open && pos ? { left: pos.left, top: pos.top } : undefined}
        onClick={(e) => { if (open && e.target.closest('button.wd-btn:not(.wd-drop-btn):not(.pp-fold-btn), .wd-menu-item')) setTimeout(() => setOpen(false), 0); }}>
        {children}
      </div>
      <div className="wd-group-label">
        {label}
        {launcher && (
          <button type="button" className="wd-launcher" onMouseDown={keep} onClick={launcher} aria-label={launcherTip || t('{group} settings', { group: label })} data-tip={launcherTip || t('{group} settings', { group: label })}>
            <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><path d="M1 1h4M1 1v4M3 3l5 5M8 4.5V8H4.5" fill="none" stroke="currentColor" strokeWidth="1.1" /></svg>
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Fit the ribbon on one row (the same steps as the document editor's useRibbonFit: captions and sizes shrink first),
 * then fold groups into buttons from the right until it fits — nothing is left hidden behind a sideways scroll.
 */
export function useRibbonFold(ref, dep) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fits = () => el.scrollWidth <= el.clientWidth + 1;
    const fit = () => {
      const groups = [...el.querySelectorAll(':scope > .wd-group')];
      groups.forEach((g) => g.removeAttribute('data-fold'));
      el.dataset.folded = '';
      for (const level of ['0', 'h', '1', '2', '3']) { el.dataset.fit = level; if (fits()) return; }
      // still too wide at the most compact size: fold groups from the right (the first one last)
      el.dataset.folded = '1';
      for (let i = groups.length - 1; i >= 0 && !fits(); i -= 1) groups[i].setAttribute('data-fold', '1');
      if (!groups.some((g) => g.hasAttribute('data-fold'))) el.dataset.folded = '';
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return undefined;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; fit(); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, dep]);
}

/** A yes / no question in the editor's own dialog (instead of window.confirm). */
export function ConfirmDialog({ title, message, okLabel = t('OK'), cancelLabel = t('Cancel'), onOk, onCancel, onSecondary, danger = false, children }) {
  const ref = useRef(null);
  useDialogFocus(ref, onCancel);
  return (
    <div className="sx-dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <form ref={ref} className="sx-dialog wd-dialog" style={{ width: 'min(460px, 100%)' }} role="alertdialog" aria-modal="true" aria-label={title}
        onSubmit={(e) => { e.preventDefault(); onOk(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
        <div className="sx-dialog-title">{title}</div>
        <p className={`wd-dlg-note ${danger ? 'pp-danger-note' : ''}`} style={{ whiteSpace: 'pre-line' }}>{message}</p>
        {children}
        <div className="sx-dialog-actions">
          <span className="grow" />
          <button type="button" className="btn btn-secondary btn-sm" onClick={onSecondary || onCancel}>{cancelLabel}</button>
          <button type="submit" className={`btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}`} data-autofocus>{okLabel}</button>
        </div>
      </form>
    </div>
  );
}

/** Scroll arrows on a row that scrolls sideways (the phone's ribbon tabs): shown only when there is more to see. */
export function useScrollHints(ref, dep) {
  const [hint, setHint] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const upd = () => setHint({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
    upd();
    el.addEventListener('scroll', upd, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(upd) : null;
    ro?.observe(el);
    return () => { el.removeEventListener('scroll', upd); ro?.disconnect(); };
  }, [ref, dep]);
  return hint;
}

export const EDITOR_CSS = `
.pp-ribbon .pp-fold-btn{display:none}
.pp-ribbon .wd-group[data-fold]{min-height:0;justify-content:center}
.pp-ribbon .wd-group[data-fold] > .pp-fold-btn{display:inline-flex;height:auto;min-height:60px;align-self:stretch;flex-direction:column;gap:2px;padding:4px 6px;font-size:12px}
.pp-ribbon .wd-group[data-fold] > .pp-fold-btn .pp-fold-name{max-width:84px;white-space:normal;text-align:center;line-height:1.15}
.pp-ribbon .wd-group[data-fold] > .wd-group-label{display:none}
.pp-ribbon .wd-group[data-fold] > .wd-group-body{display:none}
.pp-ribbon .wd-group[data-fold].open > .wd-group-body{display:flex;position:fixed;z-index:60;background:var(--bg);border:1px solid var(--border);border-radius:6px;box-shadow:var(--shadow-lg);padding:8px;max-width:calc(100vw - 16px);flex-wrap:wrap}
.pp-ribbon .wd-group[data-fold].open > .pp-fold-btn{background:var(--wd-on)}
.pp-ribbon{align-items:stretch}
.pp-ribbon > .wd-group{justify-content:space-between}
.pp-ribbon > .wd-group:not([data-fold]) > .wd-group-body{align-items:center}
.pp-ribbon[data-folded='1']{overflow:visible}
.pp-final-bar.pp-final-strong{background:#fff4ce;color:#3b2f00;border-bottom:1px solid #e0c46c;padding:8px 14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px}
:root[data-theme='dark'] .pp-final-bar.pp-final-strong{background:#4a3c00;color:#ffe9a6;border-color:#806a1a}
.pp-import-bar{display:flex;gap:10px;align-items:flex-start;padding:8px 14px;background:var(--bg-sub);border-bottom:1px solid var(--border);font-size:12.5px;color:var(--text)}
.pp-import-bar ul{margin:2px 0 0;padding-left:18px}
.pp-import-bar .grow{flex:1}
.pp-hint{position:absolute;left:50%;top:8px;transform:translateX(-50%);z-index:9;background:var(--bg);border:1px solid var(--border);border-radius:16px;padding:4px 12px;font-size:12.5px;box-shadow:var(--shadow-sm);pointer-events:none;white-space:nowrap}
.pp-center{position:relative}
.pp-group-box{position:absolute;box-sizing:border-box;border:1.5px dashed #185abd;pointer-events:none}
.pp-group-box .pp-h{pointer-events:auto}
.pp-ext{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;background:repeating-linear-gradient(45deg,#f4f4f4,#f4f4f4 10px,#ececec 10px,#ececec 20px);border:1.5px dashed #9a9a9a;color:#444;font:600 14px Aptos,Calibri,sans-serif;text-align:center;overflow:hidden;box-sizing:border-box;padding:6px}
.pp-ext small{font-weight:400;font-size:11px;opacity:.8}
.pp-ext img{position:absolute;inset:0;width:100%;height:100%;object-fit:fill}
.pp-comment-new textarea{min-height:88px;resize:vertical;width:100%;box-sizing:border-box;font-size:13px;line-height:1.4}
.pp-comment-new{display:flex;flex-direction:column;gap:6px;align-items:stretch}
.pp-comment-new .btn{align-self:flex-end}
.pp-main > .wd-comments.pp-side-pane{width:320px}
.pp-tabs-wrap{position:relative;flex:1;min-width:0;display:flex}
.pp-tab-arrow{display:none}
.pp-video-bar{display:flex;align-items:center;gap:10px;padding:6px 14px;background:var(--bg-sub);border-bottom:1px solid var(--border);font-size:12.5px}
.pp-video-bar progress{width:180px}
.pp-danger-note{color:var(--text)}
@media (max-width: 760px){
  .pp-root .wd-tabs-right{display:flex;flex:none;gap:0;padding-bottom:2px}
  .pp-root .wd-tabs-right .wd-btn{min-width:32px;height:32px}
  .pp-tabs-wrap{overflow:hidden}
  .pp-tabs-wrap .wd-tablist{scrollbar-width:none}
  .pp-tab-arrow{display:flex;align-items:center;justify-content:center;position:absolute;top:0;bottom:0;width:26px;z-index:2;border:0;color:var(--text);background:linear-gradient(90deg,var(--wd-tabs) 55%,transparent)}
  .pp-tab-arrow.right{right:0;background:linear-gradient(270deg,var(--wd-tabs) 55%,transparent)}
  .pp-tab-arrow.left{left:0}
  .pp-root .pp-main{flex-direction:column-reverse}
  .pp-root .pp-rail{width:auto;height:92px;flex-direction:row;overflow-x:auto;overflow-y:hidden;border-right:0;border-top:1px solid var(--border);padding:6px;gap:6px}
  .pp-root .pp-rail-list{flex-direction:row;gap:6px}
  .pp-root .pp-rail-item{flex:none}
  .pp-root .pp-rail-add{margin:0;flex:none;width:44px;height:auto}
  .pp-root .pp-section{display:none}
  .pp-root .pp-center{flex:1;min-height:0}
  .pp-root .pp-notes{height:52px}
  .pp-root .pp-canvas{padding:6px}
  .pp-root .pp-ribbon{scrollbar-width:thin;scrollbar-color:var(--border-strong) transparent;box-shadow:inset -18px 0 12px -12px rgba(0,0,0,.18)}
}
`;
let cssAdded = false;
export function useEditorCss() {
  useEffect(() => {
    if (cssAdded || document.getElementById('pp-editor-css')) { cssAdded = true; return; }
    const st = document.createElement('style');
    st.id = 'pp-editor-css';
    st.textContent = EDITOR_CSS;
    document.head.appendChild(st);
    cssAdded = true;
  }, []);
}

/**
 * Phones: a portrait screen up to 720px wide, or a touch screen turned sideways (up to 500px high). Phones get the
 * compact toolbar and bottom sheets (styles/mobile-slides.css); desktops and tablets never match.
 */
export const PHONE_MQ = '(max-width: 720px), (max-height: 500px) and (pointer: coarse)';
export const isPhone = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_MQ).matches;
export function usePhone() {
  const [on, setOn] = useState(isPhone);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mq = window.matchMedia(PHONE_MQ);
    const upd = () => setOn(mq.matches);
    upd();
    mq.addEventListener?.('change', upd);
    return () => mq.removeEventListener?.('change', upd);
  }, []);
  return on;
}

/** Phones: how much of the window the on-screen keyboard covers (0 while it is down), from the visual viewport. */
export function useKeyboardInset(active) {
  const [kb, setKb] = useState(0);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!active || !vv) { setKb(0); return undefined; }
    const upd = () => { const h = Math.round(window.innerHeight - vv.height - vv.offsetTop); setKb(h > 80 ? h : 0); };
    upd();
    vv.addEventListener('resize', upd);
    vv.addEventListener('scroll', upd);
    return () => { vv.removeEventListener('resize', upd); vv.removeEventListener('scroll', upd); };
  }, [active]);
  return kb;
}
