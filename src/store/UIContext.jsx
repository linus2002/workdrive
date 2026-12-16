import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { uid } from '../utils/format';
import { currentOpener } from '../utils/focusReturn';

/** Returns location.search with `key` set (or removed when value is null). */
function withParam(search, key, value) {
  const p = new URLSearchParams(search);
  if (value == null) p.delete(key); else p.set(key, value);
  const s = p.toString();
  return s ? `?${s}` : '';
}

const UICtx = createContext(null);

export function UIProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  // Dialogs form a stack: a confirmation opened from inside a dialog sits on top of it, and closing it
  // returns to the dialog underneath (with its state intact).
  const [dialogs, setDialogs] = useState([]); // [{ key, type, props }]
  const dialog = dialogs.length ? dialogs[dialogs.length - 1] : null;
  // The previewed file lives in the URL (?preview=<id>) so Back/refresh/bookmarks work.
  const location = useLocation();
  const navigate = useNavigate();
  const locRef = useRef(location);
  locRef.current = location;
  const closingRef = useRef(null);
  const openingRef = useRef(null); // { id, from: location key } of the last preview push
  useEffect(() => { openingRef.current = null; }, [location.key]); // the push landed (or we navigated away)
  const [siblings, setSiblings] = useState([]);
  const previewId = new URLSearchParams(location.search).get('preview');
  const preview = useMemo(() => (previewId ? { id: previewId, siblings } : null), [previewId, siblings]);
  const [menu, setMenu] = useState(null); // { x, y, items }
  const [detailsId, setDetailsId] = useState(null);
  // Ask any open details view (side panel or preview info) to switch tab: { tab, n } — n changes on every request.
  // A view that mounts just after the request (e.g. the panel opening) also honours it, via id + at.
  const [detailsTab, setDetailsTabState] = useState({ tab: null, id: null, at: 0, n: 0 });
  // focus: the details panel takes keyboard focus (opened from a file's menu, whose item disappears).
  const requestDetailsTab = useCallback((tab, id = null, focus = false) => setDetailsTabState((p) => ({ tab, id, focus, at: Date.now(), n: p.n + 1 })), []);
  const [mobileNav, setMobileNav] = useState(false);
  // Current working folder: target for New / Upload. inFolder=false means no folder page is open.
  const [cwd, setCwd] = useState({ parentId: null, space: 'my', writable: true, inFolder: false, label: 'My Folders' });
  const timers = useRef({});

  const remaining = useRef({}); // id -> { left, started }
  const live = useRef(new Set()); // ids of the toasts on screen (read synchronously by updateToast)

  const dismissToast = useCallback((id) => {
    live.current.delete(id);
    setToasts((t) => t.filter((x) => x.id !== id));
    clearTimeout(timers.current[id]);
    delete timers.current[id];
    delete remaining.current[id];
  }, []);

  const startTimer = useCallback((id, ms) => {
    clearTimeout(timers.current[id]);
    remaining.current[id] = { left: ms, started: Date.now() };
    timers.current[id] = setTimeout(() => dismissToast(id), ms);
  }, [dismissToast]);

  const toast = useCallback((message, opts = {}) => {
    const id = uid('t');
    const t = { id, message, type: opts.type || 'info', action: opts.action || null };
    live.current.add(id);
    setToasts((prev) => {
      const next = [...prev, t];
      // Keep at most 4. Drop plain messages first so an Undo isn't pushed out by later notices.
      while (next.length > 4) {
        const i = next.findIndex((x) => !x.action && x.id !== id);
        const gone = next.splice(i >= 0 ? i : 0, 1)[0];
        clearTimeout(timers.current[gone.id]);
        delete timers.current[gone.id]; // as dismissToast does: nothing kept for a toast that's gone
        delete remaining.current[gone.id];
        live.current.delete(gone.id);
      }
      return next;
    });
    startTimer(id, opts.duration || (opts.action ? 8000 : opts.type === 'error' ? 6000 : 4000));
    return id;
  }, [startTimer]);

  /**
   * Change the text of a toast that's on screen (e.g. progress). Its countdown starts again. Returns false (and
   * changes nothing) when that toast is no longer on screen, e.g. the person closed it: see settleToast.
   */
  const updateToast = useCallback((id, message, opts = {}) => {
    if (!live.current.has(id)) return false;
    setToasts((prev) => prev.map((x) => (x.id === id ? { ...x, message, ...(opts.type ? { type: opts.type } : {}) } : x)));
    if (timers.current[id]) startTimer(id, opts.duration || 20000);
    return true;
  }, [startTimer]);

  /** Hovering or focusing a toast keeps it on screen; leaving resumes the countdown. */
  const pauseToast = useCallback((id) => {
    const r = remaining.current[id];
    if (!r || r.paused) return;
    clearTimeout(timers.current[id]);
    remaining.current[id] = { left: Math.max(1500, r.left - (Date.now() - r.started)), paused: true };
  }, []);
  const resumeToast = useCallback((id) => {
    const r = remaining.current[id];
    if (r?.paused) startTimer(id, r.left);
  }, [startTimer]);

  /**
   * Open a dialog. Normally it replaces whatever is open; a confirmation (or `{ stack: true }`) opened
   * while another dialog is showing goes on top of it instead.
   */
  const openDialog = useCallback((type, props = {}, opts = {}) => {
    setMenu(null);
    setDialogs((st) => {
      const entry = { key: uid('dlg'), type, props };
      const stack = opts.stack ?? (type === 'confirm' && st.length > 0);
      return stack ? [...st, entry] : [entry];
    });
  }, []);

  // ?share=<id> (an "asked for access" notification): open that item's Share dialog, then drop the parameter.
  const shareParam = new URLSearchParams(location.search).get('share');
  useEffect(() => {
    if (!shareParam) return;
    openDialog('share', { id: shareParam });
    const p = new URLSearchParams(locRef.current.search); p.delete('share');
    navigate({ pathname: locRef.current.pathname, search: p.toString() ? `?${p}` : '' }, { replace: true });
  }, [shareParam]); // eslint-disable-line react-hooks/exhaustive-deps
  const pushDialog = useCallback((type, props = {}) => openDialog(type, props, { stack: true }), [openDialog]);
  /**
   * Close a dialog: by key (what each dialog's onClose does, so closing one never closes another that was
   * opened in the meantime), or the top one when no key is given.
   */
  const closeDialog = useCallback((key) => setDialogs((st) => (typeof key === 'string' ? st.filter((d) => d.key !== key) : st.slice(0, -1))), []);
  const closeAllDialogs = useCallback(() => setDialogs([]), []);

  // A preview opened with { edit: true } (a file just created from a template) starts in the editor — once, so a
  // refresh or Back/Forward later shows the file normally.
  const pendingEdit = useRef(null);
  const takePendingEdit = useCallback((id) => {
    if (pendingEdit.current !== id) return false;
    pendingEdit.current = null;
    return true;
  }, []);
  // What had focus when the preview was opened (the file row or card, or the list): it gets focus back on close.
  // Opening another file from inside the preview keeps the first opener.
  const previewOpener = useRef(null);
  const takePreviewOpener = useCallback(() => { const el = previewOpener.current; previewOpener.current = null; return el; }, []);
  const openPreview = useCallback((id, sibs = [], { edit = false } = {}) => {
    pendingEdit.current = edit ? id : null;
    if (!document.querySelector('.preview-overlay') && !new URLSearchParams(locRef.current.search).get('preview')) previewOpener.current = currentOpener();
    setMenu(null);
    setSiblings(sibs);
    const loc = locRef.current;
    if (new URLSearchParams(loc.search).get('preview') === id) return; // already open (e.g. the second click of a double-click)
    // Opened a moment ago but the location hasn't re-rendered yet: pushing again would stack history entries,
    // so Escape / Back would only pop one of them and the preview would stay open.
    if (openingRef.current && openingRef.current.id === id && openingRef.current.from === loc.key) return;
    openingRef.current = { id, from: loc.key };
    navigate({ pathname: loc.pathname, search: withParam(loc.search, 'preview', id) }, { state: { previewPushed: true } });
  }, [navigate]);
  /** Close the preview. Returns true when this call closed it (false: nothing open, or already closing). */
  const closePreview = useCallback(() => {
    const loc = locRef.current;
    const id = new URLSearchParams(loc.search).get('preview');
    if (!id || closingRef.current === loc.key) return false;
    closingRef.current = loc.key;
    // If we pushed the preview entry, step back so Back doesn't reopen it; otherwise just drop the param.
    if (loc.state?.previewPushed) navigate(-1);
    else navigate({ pathname: loc.pathname, search: withParam(loc.search, 'preview', null) }, { replace: true });
    return true;
  }, [navigate]);
  /** Switch the previewed file in place (prev/next) without adding history entries. */
  const setPreview = useCallback((p) => {
    if (!p) { closePreview(); return; }
    if (p.siblings) setSiblings(p.siblings);
    const loc = locRef.current;
    navigate({ pathname: loc.pathname, search: withParam(loc.search, 'preview', p.id) }, { replace: true, state: loc.state });
  }, [navigate, closePreview]);

  const showMenu = useCallback((pos, items) => setMenu({ x: pos.x, y: pos.y, items }), []);
  const hideMenu = useCallback(() => setMenu(null), []);

  const value = useMemo(() => ({
    toasts, toast, dismissToast, updateToast, pauseToast, resumeToast,
    dialog, dialogs, openDialog, pushDialog, closeDialog, closeAllDialogs,
    preview, openPreview, closePreview, setPreview, takePendingEdit, takePreviewOpener,
    menu, showMenu, hideMenu,
    detailsId, setDetailsId, detailsTab, requestDetailsTab,
    mobileNav, setMobileNav,
    cwd, setCwd,
  }), [cwd, toasts, toast, dismissToast, updateToast, pauseToast, resumeToast, dialog, dialogs, openDialog, pushDialog, closeDialog, closeAllDialogs, preview, openPreview, closePreview, setPreview, takePendingEdit, takePreviewOpener, menu, showMenu, hideMenu, detailsId, detailsTab, requestDetailsTab, mobileNav]);

  return <UICtx.Provider value={value}>{children}</UICtx.Provider>;
}

export function useUI() {
  const ctx = useContext(UICtx);
  if (!ctx) throw new Error('useUI must be used inside UIProvider');
  return ctx;
}

/** Inside a dialog: is it the topmost one? (Only the top dialog reacts to Escape, backdrop clicks and focus.) */
export const DialogLayerCtx = createContext({ top: true, depth: 0 });
export const useDialogLayer = () => useContext(DialogLayerCtx);
