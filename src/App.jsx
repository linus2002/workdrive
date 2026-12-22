import { useEffect, useState, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link, useLocation } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { DriveStoreProvider, useDrive } from './store/DriveStore';
import { isGuestMe } from './store/selectors';
import { takeDemoEntry } from './data/storage';
import { UIProvider } from './store/UIContext';
import { UploadProvider } from './store/UploadContext';
import { setDateMode, setTimeZone } from './utils/format';
import AppLayout from './components/layout/AppLayout';
import FolderView from './views/FolderView';
import { MyFilesView, SharedWithMeView, SharedByMeView, RecentView, FavoritesView, TrashView } from './views/ListViews';
import { EmptyState } from './components/common';
import { safeNext, loginRedirect } from './utils/safeNext';
import { lazyNamed } from './utils/lazy';
import ErrorBoundary from './components/common/ErrorBoundary';
import { featureAvailable, NotAvailablePage } from './components/common/availability';
import { t, useT } from './i18n';

// Screens that aren't needed to show the file list load on first visit (keeps the first download small).
const PublicLinkView = lazyNamed(() => import('./views/PublicViews'), 'PublicLinkView');
const FileRequestView = lazyNamed(() => import('./views/PublicViews'), 'FileRequestView');
const FileRequestsView = lazyNamed(() => import('./views/FileRequestsView'));
const TasksView = lazyNamed(() => import('./views/WorkViews'), 'TasksView');
const ApprovalsView = lazyNamed(() => import('./views/WorkViews'), 'ApprovalsView');
const ActivityView = lazyNamed(() => import('./views/WorkViews'), 'ActivityView');
const TeamFoldersView = lazyNamed(() => import('./views/TeamFoldersView'));
const SearchView = lazyNamed(() => import('./views/SearchView'));
const TemplatesView = lazyNamed(() => import('./views/TemplatesView'));
const EditorHomeView = lazyNamed(() => import('./views/EditorHomeView'));
const SettingsView = lazyNamed(() => import('./views/SettingsView'));
const AdminView = lazyNamed(() => import('./views/AdminView'));
const LoginView = lazyNamed(() => import('./views/LoginView'));
const SignaturesView = lazyNamed(() => import('./signatures/SignaturesView'));
const PublicSignView = lazyNamed(() => import('./signatures/SignaturesView'), 'PublicSignView');
const EmbedView = lazyNamed(() => import('./sharing/EmbedView'));
const PasswordResetView = lazyNamed(() => import('./views/PasswordResetView'));
const AccountView = lazyNamed(() => import('./views/AccountView'));
// The background search indexer (and the text extractors it brings) isn't needed to show the file list.
const Indexer = lazyNamed(() => import('./search/Indexer'));

/** Mounts the search indexer once the browser is idle after the first paint, so it doesn't delay the file list. */
function IdleIndexer() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(() => setReady(true), { timeout: 2000 });
      return () => window.cancelIdleCallback?.(id);
    }
    const id = setTimeout(() => setReady(true), 200);
    return () => clearTimeout(id);
  }, []);
  // A failure here (its code couldn't load) only costs search by contents, never the app.
  return ready ? <ErrorBoundary variant="silent"><Suspense fallback={null}><Indexer /></Suspense></ErrorBoundary> : null;
}

/** Shown for the moment a screen's code is loading. */
function ScreenLoading() {
  return <div className="screen-loading" role="status" aria-live="polite"><span className="spinner" aria-hidden="true" /> <span className="sr-only">{t('Loading…')}</span></div>;
}

/** Applies theme + density to the document root. */
function ThemeSync() {
  const { state } = useDrive();
  const { theme, density, dateFormat, timeZone } = state.settings;
  setDateMode(dateFormat);
  setTimeZone(timeZone);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      // default: light pages + navy sidebar · light: light pages + light sidebar · dark: everything dark.
      const dark = theme === 'dark' || (theme === 'system' && mq.matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.documentElement.dataset.sidebar = !dark && theme !== 'light' ? 'navy' : 'plain';
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => { document.documentElement.dataset.density = density; }, [density]);
  return null;
}

function NotFound() {
  const t = useT();
  return <div className="page"><EmptyState heading="h1" icon={Compass} title={t('Page not found')} text={t("The page you're looking for doesn't exist.")} action={<Link to="/folders" className="btn btn-primary">{t('Go to My Folders')}</Link>} /></div>;
}

function Shell() {
  const { state, api } = useDrive();
  const location = useLocation();
  // An admin who just switched on the demo data goes straight in (they're already signed in to the real workspace).
  useEffect(() => { if (state.signedOut && takeDemoEntry()) api.signIn(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const onLogin = location.pathname === '/login';
  // Shared links and file requests are opened by people outside the app, so they work signed out too.
  if (/^\/(link|request|embed)\/[^/]+\/?$/.test(location.pathname) || /^\/sign\/[^/]+\/[^/]+\/?$/.test(location.pathname) || /^\/reset-password\/?$/.test(location.pathname)) {
    return (
      <ErrorBoundary variant="public" resetKey={location.pathname}>
      <Suspense fallback={<ScreenLoading />}>
      <Routes>
        <Route path="link/:id" element={<PublicLinkView />} />
        {/* Not on the server yet (they'd fail for the outside visitors they're for): say so plainly. */}
        <Route path="request/:id" element={featureAvailable('fileRequests') ? <FileRequestView /> : <NotAvailablePage />} />
        <Route path="embed/:id" element={featureAvailable('embed') ? <EmbedView /> : <NotAvailablePage />} />
        <Route path="sign/:requestId/:signerId" element={featureAvailable('signatures') ? <PublicSignView /> : <NotAvailablePage feature="signatures" />} />
        <Route path="reset-password" element={<PasswordResetView />} />
      </Routes>
      </Suspense>
      </ErrorBoundary>
    );
  }
  if (state.signedOut && !onLogin) {
    // A deliberate sign-out drops the page (the next person must not land there); an ended session keeps it.
    return <Navigate to={loginRedirect(location.pathname + location.search)} replace />;
  }
  if (!state.signedOut && onLogin) {
    const next = new URLSearchParams(location.search).get('next');
    return <Navigate to={safeNext(next)} replace />;
  }
  // Screens inside the app frame have their own boundary (AppLayout); this one catches the frame itself and the login page.
  return (
    <ErrorBoundary resetKey={location.pathname}>
    <Suspense fallback={<ScreenLoading />}>
    <Routes>
      <Route path="login" element={<LoginView />} />
      <Route element={<AppLayout />}>
        {/* Outside guests have no My Folders: they start where their shared files are. */}
        <Route index element={<Navigate to={isGuestMe(state) ? '/shared-with-me' : '/folders'} replace />} />
        <Route path="folders" element={<FolderView mode="my" />} />
        <Route path="folders/:folderId" element={<FolderView mode="my" />} />
        <Route path="team-folders" element={<TeamFoldersView />} />
        <Route path="team-folders/:teamId" element={<FolderView mode="team" />} />
        <Route path="team-folders/:teamId/:folderId" element={<FolderView mode="team" />} />
        <Route path="my-files" element={<MyFilesView />} />
        <Route path="shared-with-me" element={<SharedWithMeView />} />
        <Route path="shared-by-me" element={<SharedByMeView />} />
        <Route path="recent" element={<RecentView />} />
        <Route path="favorites" element={<FavoritesView />} />
        <Route path="trash" element={<TrashView />} />
        <Route path="templates" element={<TemplatesView />} />
        {/* Editor home pages (from the app launcher); `key` so switching editors starts each page fresh. */}
        <Route path="docs" element={<EditorHomeView key="docs" kind="docs" />} />
        <Route path="sheets" element={<EditorHomeView key="sheets" kind="sheets" />} />
        <Route path="slides" element={<EditorHomeView key="slides" kind="slides" />} />
        <Route path="search" element={<SearchView />} />
        <Route path="account" element={<AccountView />} />
        <Route path="settings" element={<SettingsView />} />
        <Route path="settings/:tab" element={<SettingsView />} />
        <Route path="admin" element={<AdminView />} />
        <Route path="admin/:tab" element={<AdminView />} />
        <Route path="file-requests" element={featureAvailable('fileRequests') ? <FileRequestsView /> : <NotAvailablePage signedIn />} />
        <Route path="tasks" element={<TasksView />} />
        <Route path="approvals" element={<ApprovalsView />} />
        <Route path="signatures" element={featureAvailable('signatures') ? <SignaturesView /> : <NotAvailablePage signedIn feature="signatures" />} />
        <Route path="activity" element={<ActivityView />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
    </Suspense>
    </ErrorBoundary>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      {/* Last resort: even a crash in the app's providers shows a way out instead of a blank page. */}
      <ErrorBoundary variant="app">
      <DriveStoreProvider>
        <UIProvider>
          <UploadProvider>
            <ThemeSync />
            <IdleIndexer />
            <Shell />
          </UploadProvider>
        </UIProvider>
      </DriveStoreProvider>
      </ErrorBoundary>
    </BrowserRouter>
  );
}
