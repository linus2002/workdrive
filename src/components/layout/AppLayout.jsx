import { Suspense, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { UploadCloud } from 'lucide-react';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import ConflictCards from './ConflictCards';
import DialogHost from '../dialogs/DialogHost';
import { UploadPanel } from '../dialogs/UploadDialog';
import { lazyNamed } from '../../utils/lazy';
import ErrorBoundary from '../common/ErrorBoundary';

const FilePreview = lazyNamed(() => import('../preview/FilePreview'));
import { ContextMenuHost, Toasts } from '../common';
import { useDrive, currentSessionId } from '../../store/DriveStore';
import { useUI } from '../../store/UIContext';
import { useUploadActions, useUploadsBusy } from '../../store/UploadContext';
import { readDrop } from '../../utils/dropFiles';
import { returnFocus } from '../../utils/focusReturn';
import { showProblem } from '../../utils/saveNotice';
import useLiveNotifications from '../../notifications/useLiveNotifications';
import { twoFactorMissing } from '../../store/account';
import { unreachableFile } from '../../store/selectors';
import { useT, t as tr } from '../../i18n';
import { appName } from './brand';

/** Full-window overlay shown when OS files are dragged anywhere over the app. */
function GlobalDropOverlay() {
  const { cwd, toast, openDialog, dialog } = useUI();
  const uploads = useUploadActions();
  const t = useT();
  const [active, setActive] = useState(false);
  useEffect(() => {
    let depth = 0;
    const isFiles = (e) => e.dataTransfer?.types?.includes('Files') && !e.dataTransfer.types.includes('application/x-workvault-items');
    // While a dialog is open (the Upload dialog has its own drop area), the window ignores dropped files: no
    // overlay naming the wrong place, and a drop that misses the drop area doesn't replace the dialog.
    const enter = (e) => { if (!isFiles(e) || dialog) return; depth++; setActive(true); };
    const leave = (e) => { if (!isFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) setActive(false); };
    const over = (e) => { if (isFiles(e)) e.preventDefault(); };
    // Capture phase: always hide the overlay, even when an inner drop target stops propagation.
    const reset = () => { depth = 0; setActive(false); };
    const drop = (e) => {
      if (!isFiles(e)) return;
      e.preventDefault(); // never let the browser open the file instead of the app
      if (dialog) {
        if (dialog.type === 'upload') toast(tr('Drop the files on the upload area'), { type: 'info' });
        return;
      }
      // Reads dropped folders too (their contents keep their structure).
      readDrop(e.dataTransfer).then((files) => {
        if (!files.length && !files.emptyDirs.length) return;
        // Outside a writable folder, let the Upload dialog pick (it defaults to a writable destination).
        if (!cwd.inFolder || !cwd.writable) { openDialog('upload', { initialFiles: files }); return; }
        uploads.upload(files, cwd.parentId, cwd.space);
      }).catch(() => toast(tr('Could not read the dropped items'), { type: 'error' }));
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', reset, true);
    window.addEventListener('dragend', reset, true);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', reset, true);
      window.removeEventListener('dragend', reset, true);
      window.removeEventListener('drop', drop);
    };
  }, [cwd, uploads, toast, openDialog, dialog]);
  useEffect(() => { if (dialog) setActive(false); }, [dialog]);
  if (!active) return null;
  return (
    <div className="global-drop" aria-hidden="true">
      <div className="global-drop-card">
        <UploadCloud size={40} strokeWidth={1.4} /><strong>{t('Drop files to upload')}</strong>
        <span>{cwd.inFolder && cwd.writable ? t('They will be added to "{name}"', { name: cwd.label }) : t("You'll choose a destination folder next")}</span>
      </div>
    </div>
  );
}

const GO = { m: '/folders', t: '/team-folders', s: '/shared-with-me', r: '/recent', f: '/favorites', a: '/activity', k: '/tasks', p: '/approvals', x: '/trash' };

/** App-wide keys: ? (shortcuts sheet), G then a letter (go to), N (new folder), U (upload). */
function useGlobalShortcuts() {
  const ui = useUI();
  const navigate = useNavigate();
  const pendingG = useRef(0);
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const el = document.activeElement;
      const typing = el?.tagName === 'TEXTAREA' || el?.tagName === 'SELECT' || (el?.tagName === 'INPUT' && !['checkbox', 'radio'].includes(el.type)) || el?.isContentEditable;
      if (typing || ui.dialog || ui.menu || document.querySelector('.popover')) return;
      if (ui.preview) return; // the preview has its own keys, "?" included
      if (e.key === '?') { e.preventDefault(); ui.openDialog('shortcuts'); return; }
      const k = e.key.toLowerCase();
      if (pendingG.current && Date.now() - pendingG.current < 1500 && GO[k]) { e.preventDefault(); pendingG.current = 0; navigate(GO[k]); return; }
      pendingG.current = 0;
      if (k === 'g' && !e.shiftKey) { pendingG.current = Date.now(); return; }
      if (k === 'n' && !e.shiftKey) {
        e.preventDefault();
        if (ui.cwd.inFolder && !ui.cwd.writable) { ui.toast(tr('You have view-only access here'), { type: 'warning' }); return; }
        // Not on a folder you can add to (e.g. a folder that was deleted): the dialog starts in My Folders.
        ui.openDialog('createFolder', ui.cwd.writable ? { parentId: ui.cwd.parentId, space: ui.cwd.space } : { parentId: null, space: 'my' });
      } else if (k === 'u' && !e.shiftKey) {
        e.preventDefault();
        ui.openDialog('upload');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ui, navigate]);
}

/**
 * Session timeout policy: sign out after N minutes without input while the app is open.
 * Activity also refreshes this session's "last active" time (at most once a minute).
 */
function useIdleTimeout() {
  const { state, api } = useDrive();
  const { toast, dismissToast } = useUI();
  const minutes = state.org.policies.sessionTimeout || 0;
  const last = useRef(Date.now());
  const touched = useRef(0);
  const warning = useRef(null); // id of the "you'll be signed out" toast
  // A running upload is activity: signing out would stop it.
  const busy = useUploadsBusy();
  const uploading = useRef(false);
  uploading.current = busy;
  useEffect(() => {
    // Activity in any open tab of this app counts: the tabs share the time of the last input, so one tab left
    // in the background doesn't sign everyone out while the person is working in another.
    const ACTIVITY_KEY = 'workdrive:last-activity';
    const shared = () => { try { return Number(localStorage.getItem(ACTIVITY_KEY)) || 0; } catch { return 0; } };
    let lastShared = 0;
    const publish = (now) => {
      if (now - lastShared < 2000) return; // a write every couple of seconds at most
      lastShared = now;
      try { localStorage.setItem(ACTIVITY_KEY, String(now)); } catch { /* storage blocked: this tab only */ }
    };
    const clearWarning = () => { if (warning.current) { dismissToast(warning.current); warning.current = null; } };
    const bump = () => {
      const now = Date.now();
      last.current = now;
      publish(now);
      clearWarning();
      if (now - touched.current > 60000) { touched.current = now; const sid = currentSessionId(); if (sid) api.touchSession(sid); }
    };
    // Another tab was used: this one isn't idle either.
    const onStorage = (e) => { if (e.key === ACTIVITY_KEY && Number(e.newValue) > last.current) { last.current = Number(e.newValue); clearWarning(); } };
    publish(Date.now());
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, bump, { passive: true }));
    window.addEventListener('storage', onStorage);
    const timer = setInterval(() => {
      if (!minutes) return;
      if (uploading.current) { bump(); return; }
      last.current = Math.max(last.current, shared());
      const idle = Date.now() - last.current;
      if (idle > minutes * 60000) { clearWarning(); api.signOut('idle'); return; }
      // Warn a minute ahead; any click or key press (including the button) keeps the session alive.
      if (idle > minutes * 60000 - 60000 && !warning.current) {
        const left = Math.max(5, Math.round((minutes * 60000 - idle) / 1000));
        warning.current = toast(tr("{n, plural, one {You'll be signed out in # second because of inactivity.} other {You'll be signed out in # seconds because of inactivity.}}", { n: left }), {
          type: 'warning', duration: left * 1000 + 2000, action: { label: tr('Stay signed in'), onClick: () => { bump(); } },
        });
      }
    }, 5000);
    return () => { events.forEach((e) => window.removeEventListener(e, bump)); window.removeEventListener('storage', onStorage); clearInterval(timer); };
  }, [api, minutes, toast, dismissToast]);
}

/**
 * Tab strips that scroll sideways (Settings / Admin sections, page tabs on phones): keep the selected tab in
 * view, after navigating and after tapping a tab, so people can see where they are.
 */
function centerActiveTab(strip, tab) {
  if (!strip || !tab || strip.scrollWidth <= strip.clientWidth + 1) return;
  const s = strip.getBoundingClientRect();
  const t = tab.getBoundingClientRect();
  strip.scrollLeft += (t.left + t.width / 2) - (s.left + s.width / 2);
}
const STRIPS = 'main .tabs, main .settings-nav';
const ACTIVE = '.active, [aria-selected="true"], [aria-current="page"]';
function useActiveTabInView(location) {
  useEffect(() => {
    const run = () => document.querySelectorAll(STRIPS).forEach((strip) => centerActiveTab(strip, strip.querySelector(ACTIVE)));
    // Screens load lazily: try again once they've rendered.
    const timers = [0, 120, 400].map((ms) => setTimeout(run, ms));
    return () => timers.forEach(clearTimeout);
  }, [location.pathname, location.search]);
  useEffect(() => {
    const onClick = (e) => {
      const tab = e.target.closest?.(`${STRIPS.split(', ').map((x) => `${x} > *`).join(', ')}`);
      if (tab) setTimeout(() => centerActiveTab(tab.parentElement, tab.parentElement.querySelector(ACTIVE) || tab), 0);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
}

/**
 * Names the browser tab after the page heading (and the previewed file), and announces the new page to screen
 * readers after navigation — focus stays where it was, so without this nothing says the page changed.
 * Headings come from the rendered <h1>, so lazily loaded screens and renamed folders are picked up as they appear.
 */
function usePageTitle(location, fileName, appTitle) {
  const [announcement, setAnnouncement] = useState('');
  const announcedFor = useRef(location.pathname); // the first page needs no announcement
  useEffect(() => {
    const main = document.getElementById('main');
    if (!main) return undefined;
    const update = () => {
      const heading = main.querySelector('h1')?.textContent.trim() || '';
      const parts = [fileName, heading].filter(Boolean);
      const title = parts.length ? `${parts.join(' · ')} · ${appTitle}` : appTitle;
      if (document.title !== title) document.title = title;
      if (heading && announcedFor.current !== location.pathname) { announcedFor.current = location.pathname; setAnnouncement(heading); }
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(main, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [location.pathname, fileName, appTitle]);
  useEffect(() => () => { document.title = 'WorkDrive'; }, []);
  return announcement;
}

export default function AppLayout() {
  useGlobalShortcuts();
  useIdleTimeout();
  useLiveNotifications();
  const { state, api, persistError } = useDrive();
  const { setMobileNav, hideMenu, closeAllDialogs, closePreview, toast, dismissToast, preview, takePreviewOpener } = useUI();
  const location = useLocation();
  const t = useT();
  useActiveTabInView(location);
  const pageAnnouncement = usePageTitle(location, preview ? state.items[preview.id]?.name : null, appName(state.org));

  // The organization requires 2FA and it isn't set up: the setup page is the only place to go.
  const navigateTo = useNavigate();
  const needs2fa = !state.signedOut && twoFactorMissing(state);
  useEffect(() => {
    if (needs2fa && location.pathname !== '/settings/security') navigateTo('/settings/security?setup=2fa', { replace: true });
  }, [needs2fa, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // While a file preview covers the page, the page behind it is inert: Tab can't wander into the sidebar or the
  // file list, and screen readers don't read them. (Dialogs, menus and toasts stay usable.)
  // Closing gives focus back to what opened the preview (the file row or card): only here, once the page is no longer
  // inert, can it take focus (the preview's own cleanup runs while the page is still inert).
  // A link to a file you can't reach shows no preview (the folder page says why), so nothing goes inert.
  const previewOpen = !!preview && !unreachableFile(state, preview.id);
  useEffect(() => {
    if (!previewOpen) return undefined;
    // Everything in the page except the toasts, which show above the preview (their Undo / View buttons stay usable).
    const behind = [...document.querySelectorAll('.app > :not(.toasts)')];
    behind.forEach((el) => { el.inert = true; });
    return () => {
      behind.forEach((el) => { el.inert = false; });
      returnFocus(takePreviewOpener());
    };
  }, [previewOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // A file opened from a link (?preview=…) counts as opened too, as one opened from the list does.
  const previewId = preview?.id;
  useEffect(() => {
    const item = previewId && state.items[previewId];
    if (item && item.type === 'file' && !item.trashed && (!item.lastOpened || Date.now() - item.lastOpened > 60000)) api.markOpened(item.id);
  }, [previewId]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Skip to content" lands on the file list when the page has one (past the page's header and toolbar).
  const skipToContent = (e) => {
    const target = document.querySelector('#main .browser-body') || document.getElementById('main');
    if (!target) return;
    e.preventDefault();
    target.focus();
  };

  // Leaving a page closes anything floating over it (menus, mobile nav, every open dialog, not just the top one).
  useEffect(() => { setMobileNav(false); hideMenu(); closeAllDialogs(); }, [location.pathname]); // eslint-disable-line
  // The warning goes away once the problem is solved (e.g. the retried save went through), not seconds later.
  const problemToast = useRef(null);
  useEffect(() => { problemToast.current = showProblem({ toast, dismissToast }, problemToast.current, persistError); }, [persistError]); // eslint-disable-line

  return (
    <div className={`app ${state.settings.sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <a href="#main" className="skip-link" onClick={skipToContent}>{t('Skip to content')}</a>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{pageAnnouncement}</div>
      <Sidebar />
      <div className="app-main">
        <Topbar />
        <main id="main" className="main" tabIndex={-1}>
          {/* A crashing screen keeps the sidebar and top bar usable; going to another page clears the error. */}
          <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<div className="screen-loading" role="status" aria-live="polite"><span className="spinner" aria-hidden="true" /> <span className="sr-only">{t('Loading…')}</span></div>}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      {preview && (
        <ErrorBoundary variant="preview" resetKey={preview.id} onClose={closePreview}>
          <Suspense fallback={<div className="preview-loading" role="status"><span className="spinner" aria-hidden="true" /><span className="sr-only">{t('Opening file…')}</span></div>}><FilePreview /></Suspense>
        </ErrorBoundary>
      )}
      <DialogHost />
      <ContextMenuHost />
      <UploadPanel />
      <ConflictCards />
      <Toasts />
      <GlobalDropOverlay />
    </div>
  );
}
