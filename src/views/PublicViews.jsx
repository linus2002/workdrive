import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useLocation, useNavigate } from 'react-router-dom';
import {
  Link2Off, Clock, KeyRound, LogIn, ShieldAlert, Download, ExternalLink, Eye, ChevronRight, Folder, UploadCloud, X,
  CheckCircle2, Inbox, Lock, FileUp, ArrowLeft, Mail, MessageSquareText, Loader2, AlertTriangle,
} from 'lucide-react';
import { brandingOf, brandVars, fillMessage, DEFAULT_LOGO } from '../sharing/branding';
import { useDrive, useMe, registerBlob, needsContent } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { readUploadExtras, MAX_FILE_SIZE } from '../store/UploadContext';
import { fileBlob } from '../store/useItemActions';
import { accessOf, canEdit, quotaError, isTrashedDeep, folderRoute, parentRoute, zipPlan, requestTarget, teamRoleOf } from '../store/selectors';
import { getFileType } from '../utils/fileTypes';
import { formatSize, formatDate, formatDateTime, splitName } from '../utils/format';
import { saveBlob, makeZip } from '../utils/exporters';
import { linkStatus, requestStatus, deviceLabel } from '../utils/sharing';
import { verifySecret, hasSecret, storedSecret } from '../data/storage/secrets';
import { checkShare, scanPending } from '../dlp/dlp';
import { isServerMode, bootInfo } from '../data/storage/mode';
import { sendRequestFile, stopsBatch, uploadErrorText, failureList } from './publicUpload';
import { prepareServerZip } from '../store/serverZip';
import { isGuest } from '../sharing/guests';
import { useSearchIndex, indexStatus } from '../search/searchIndex';
import { FileIcon, Toasts, ProgressBar } from '../components/common';
import { ImageViewer, PdfViewer, TextViewer, DocViewer, SheetViewer, SlidesViewer, VideoViewer, AudioViewer, ArchiveViewer, NoPreview } from '../components/preview/Viewers';
import { useT } from '../i18n';

/* ------------------------------------------------------------------ */
/* Shared chrome                                                       */
/* ------------------------------------------------------------------ */
/** Is the app currently showing the dark theme? (public pages follow the visitor's theme) */
const isDark = () => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';

/** Follows theme changes (data-theme on <html>) so branded colours re-render when the visitor switches theme. */
export function useIsDark() {
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return undefined;
    const el = document.documentElement;
    const mo = new MutationObserver(() => setDark(isDark()));
    mo.observe(el, { attributes: true, attributeFilter: ['data-theme'] });
    setDark(isDark());
    return () => mo.disconnect();
  }, []);
  return dark;
}

/**
 * Page chrome for everything outsiders see. Uses the organization's branding (logo, colours, name, footer)
 * when an admin has set it up; `brand` overrides the saved branding (used by the admin live preview), `org` the
 * organization (a file request page shows the one the server sent with the request).
 */
export function PublicShell({ children, wide, right, brand, org: orgProp, preview = false }) {
  const t = useT();
  const { state } = useDrive();
  const org = orgProp || state.org;
  const b = brand || brandingOf({ org });
  const on = b.enabled;
  const name = (on && b.displayName?.trim()) || org.name;
  const logo = (on && b.logo) || DEFAULT_LOGO;
  const dark = useIsDark();
  return (
    <div className={`public-page ${on ? 'branded' : ''}`} style={brandVars(b, dark)}>
      <header className="public-bar">
        <img className={`brand-logo ${on && b.logo ? 'custom' : ''}`} src={logo} alt={on && b.logo ? t('{name} logo', { name }) : ''} />
        {!(on && b.logo && b.hideName) && <span className="public-org" title={name}>{name}{(!on || b.poweredBy) && <span className="public-product"> · WorkDrive</span>}</span>}
        <span className="grow" />
        {right}
      </header>
      <main className={`public-main ${wide ? 'wide' : ''}`}>{children}</main>
      <footer className="public-foot muted small">
        {on && b.footerText?.trim() ? <span>{b.footerText.trim()}</span> : <span>{t('Shared securely with {org} WorkDrive', { org: org.name })}</span>}
        {on && b.supportEmail?.trim() && <span> · <a href={`mailto:${b.supportEmail.trim()}`}><Mail size={12} /> {b.supportEmail.trim()}</a></span>}
        {on && b.poweredBy && (b.footerText?.trim() || b.logo) && <span className="public-powered"> · {t('Powered by WorkDrive')}</span>}
      </footer>
      {!preview && <Toasts />}
    </div>
  );
}

/** The organization's welcome message for a public page ('link' or 'request'). */
export function Welcome({ kind, sender, file, brand, org: orgProp }) {
  const t = useT();
  const { state } = useDrive();
  const org = orgProp || state.org;
  const b = brand || brandingOf({ org });
  const raw = kind === 'request' ? b.welcomeRequest : b.welcomeLink;
  if (!b.enabled || !raw?.trim()) return null;
  return (
    <div className="public-welcome">
      <MessageSquareText size={18} />
      <p>{fillMessage(raw.trim(), { sender: sender || t('Someone'), org: (b.displayName?.trim()) || org.name, file })}</p>
    </div>
  );
}

function Gate({ icon: Icon, tone = '', title, text, children }) {
  return (
    <div className="gate-card">
      <span className={`gate-icon ${tone}`}><Icon size={26} /></span>
      <h1>{title}</h1>
      {text && <p className="muted">{text}</p>}
      {children}
    </div>
  );
}

/** onSubmit(pwd) may return a Promise (passwords are checked against a hash, asynchronously). */
export function PasswordGate({ onSubmit, error, what = 'file' }) {
  const t = useT();
  const [pwd, setPwd] = useState('');
  const [checking, setChecking] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!pwd || checking) return;
    setChecking(true);
    try { await onSubmit(pwd); } finally { setChecking(false); }
  };
  return (
    <Gate icon={KeyRound} title={t('Password required')} text={what === 'folder' ? t('Enter the password the sender gave you to open this folder.')
      : what === 'upload page' ? t('Enter the password the sender gave you to open this upload page.') : t('Enter the password the sender gave you to open this file.')}>
      <form className="gate-form" onSubmit={submit}>
        <input className="input" type="password" value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder={t('Password')} aria-label={t('Password')} autoFocus />
        {error && !checking && <span className="field-error" role="alert">{error}</span>}
        <button className="btn btn-primary btn-block" disabled={!pwd || checking}>{checking ? t('Checking…') : t('Continue')}</button>
      </form>
    </Gate>
  );
}

/**
 * The watermark line: the signed-in viewer's email, or for an anonymous visitor just that it was opened from the
 * public link. The browser doesn't know its own IP address, so none is shown (rather than a made-up one).
 */
export function watermarkText(t, email, at) {
  const when = formatDateTime(at);
  return email ? `${email} · ${when}` : t('Viewed via public link · {when}', { when });
}

/** Repeating diagonal text drawn over a preview so screenshots carry the viewer's identity. */
export function Watermark({ text }) {
  const bg = useMemo(() => {
    const safe = text.replace(/[<>&"]/g, '');
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='340' height='200'><text x='20' y='120' transform='rotate(-24 170 100)' font-family='Poppins, Segoe UI, sans-serif' font-size='15' fill='rgba(120,120,120,0.26)'>${safe}</text></svg>`;
    return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  }, [text]);
  return <div className="watermark" style={{ backgroundImage: bg }} aria-hidden="true" />;
}

/** Viewer for public link and embed pages: downloads only go through our own button, which applies the link's rules. */
export function viewerFor(item, onDownload) {
  switch (getFileType(item.ext).category) {
    case 'image': return <ImageViewer item={item} zoom={1} />;
    case 'pdf': return <PdfViewer item={item} zoom={1} contained />;
    case 'text': return <TextViewer item={item} editing={false} />;
    case 'document': return <DocViewer item={item} editing={false} zoom={1} />;
    case 'spreadsheet': return <SheetViewer item={item} editing={false} />;
    case 'presentation': return <SlidesViewer item={item} editing={false} />;
    case 'video': return <VideoViewer item={item} contained />;
    case 'audio': return <AudioViewer item={item} />;
    case 'archive': return <ArchiveViewer item={item} />;
    default: return <NoPreview item={item} onDownload={onDownload} />;
  }
}

/* ------------------------------------------------------------------ */
/* /link/:id — what a recipient sees when opening a shared link        */
/* ------------------------------------------------------------------ */
/**
 * Where a visitor is inside a shared folder, from the address (?path=<folder ids>&file=<id>), so Back, refresh
 * and copied addresses work. Only folders and files inside the shared folder count: the path stops at the first
 * id that isn't a subfolder of the one before it, and a file must be in the folder shown.
 */
export function linkLocation(items, rootId, search) {
  const p = new URLSearchParams(search);
  const path = [];
  let parent = rootId;
  for (const id of (p.get('path') || '').split(',').filter(Boolean)) {
    const f = items[id];
    if (!f || f.type !== 'folder' || f.trashed || f.parentId !== parent) break;
    path.push(id);
    parent = id;
  }
  const fid = p.get('file');
  const f = fid ? items[fid] : null;
  return { path, file: f && f.type === 'file' && !f.trashed && f.parentId === parent ? fid : null };
}

/** Address search string for a place inside a shared folder (keeps ?as= and ?src=). */
export function linkSearch(search, path, file) {
  const p = new URLSearchParams(search);
  if (path.length) p.set('path', path.join(',')); else p.delete('path');
  if (file) p.set('file', file); else p.delete('file');
  const s = p.toString();
  return s ? `?${s}` : '';
}

// One lookup per link at a time: the page asks again when it re-renders (and twice in development), which made a
// bad link ask the server twice. A finished answer is reused for a moment.
const linkLookups = new Map();
function lookupLink(api, token, signedOut) {
  const key = `${token}|${signedOut ? 0 : 1}`;
  const hit = linkLookups.get(key);
  if (hit && (hit.pending || Date.now() - hit.at < 3000)) return hit.promise;
  const entry = { pending: true, at: 0 };
  entry.promise = api.openLink(token).finally(() => { entry.pending = false; entry.at = Date.now(); });
  linkLookups.set(key, entry);
  return entry.promise;
}

export function PublicLinkView() {
  const { id: param } = useParams(); // the link's token (older demo links: the item id)
  const loc = useLocation();
  const { state, api } = useDrive();
  const t = useT();
  // Server mode: ask the server what this link shows (works without an account when the link allows it).
  const server = isServerMode();
  const [linkInfo, setLinkInfo] = useState(null); // { itemId, allowed } | 'missing'
  useEffect(() => {
    if (!server) return undefined;
    let alive = true;
    lookupLink(api, param, state.signedOut).then((r) => { if (alive) setLinkInfo(r || 'missing'); });
    return () => { alive = false; };
  }, [server, param, state.signedOut, api]);
  const id = server
    ? (linkInfo && linkInfo !== 'missing' ? linkInfo.itemId : null)
    : (Object.values(state.items).find((i) => i.link?.token === param)?.id || param);
  const ui = useUI();
  const signedIn = useMe();
  useSearchIndex(); // the DLP check reads indexed text; re-render once it has loaded
  const indexReady = indexStatus().loaded;
  // ?as=guest lets the owner preview exactly what an anonymous outsider sees.
  const params = new URLSearchParams(loc.search);
  const asGuest = params.get('as') === 'guest';
  const via = params.get('src') === 'qr' ? 'qr' : null; // links printed as QR codes carry ?src=qr
  const me = !state.signedOut && !asGuest ? signedIn : null;
  const item = state.items[id];
  const alive = item && !isTrashedDeep(state.items, id);
  // Someone who can already open the item, previewing as a visitor: record nothing and don't use up downloads.
  // Anyone else adding ?as=guest is just a visitor (otherwise it would hide downloads and password guesses).
  const previewOnly = asGuest && !!signedIn && !state.signedOut && !!alive && accessOf(state, item) !== 'none';
  const status = alive ? linkStatus(state, item) : { ok: false, reason: 'off' };
  const myAccess = me && alive ? accessOf(state, item) : 'none';
  const hasAccess = myAccess !== 'none';
  const [unlocked, setUnlocked] = useState(false);
  const [pwdError, setPwdError] = useState('');
  // Folder ids below the shared folder, and the file being viewed inside it: in the address, one history entry
  // per step, so Back goes up a level (and doesn't leave the link) and refreshing keeps your place.
  const navigate = useNavigate();
  const { path, file: openId } = useMemo(() => linkLocation(state.items, id, loc.search), [state.items, id, loc.search]);
  const setPath = (next) => navigate({ pathname: loc.pathname, search: linkSearch(loc.search, next, null) });
  const setOpenId = (file) => navigate({ pathname: loc.pathname, search: linkSearch(loc.search, path, file) });

  const [zipping, setZipping] = useState(null); // Download all: { done, total }

  const visitor = useMemo(() => ({ who: me ? { name: me.name, email: me.email } : null, device: deviceLabel() }), [me]); // the server records the visitor's address itself
  const [openedAt] = useState(Date.now); // when the watermark says the link was opened
  const logged = useRef({});
  const logOnce = (key, entry) => {
    if (previewOnly || logged.current[key]) return;
    logged.current[key] = true;
    api.logLinkAccess(id, { ...visitor, via, ...entry });
  };

  // Data loss prevention: under a "block" policy, outsiders can't open sensitive files through a public link.
  // The check reads the search index, which loads asynchronously, so it is "pending" until then. The server checks
  // too (the text it has) and says so (dlpBlocked): it then sends nothing of the files.
  const dlpApplies = status.ok && status.link.access === 'anyone' && !hasAccess;
  const serverBlocked = dlpApplies && server && !!linkInfo?.dlpBlocked;
  const dlpPending = dlpApplies && !serverBlocked && (!indexReady || scanPending(state, item));
  const dlpBlocked = serverBlocked || (dlpApplies && indexReady && checkShare(state, item, 'public').decision === 'block');
  const needsSignIn = status.ok && status.link.access !== 'anyone' && !me;
  // "Anyone at {org}" links: a signed-in outsider or Guest-role account is not "at" the organization.
  const notInOrg = status.ok && status.link.access === 'org' && !!me && !hasAccess && isGuest({ ...state, meId: null }, me);
  const noPermission = status.ok && status.link.access === 'restricted' && me && !hasAccess;
  const needsPassword = status.ok && status.passwordProtected && !unlocked && !hasAccess && !(server && linkInfo?.allowed);
  const canView = status.ok && !dlpPending && !dlpBlocked && !needsSignIn && !notInOrg && !noPermission && !needsPassword;

  useEffect(() => { if (alive && status.reason === 'expired') logOnce('expired', { event: 'blocked-expired' }); }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (dlpBlocked) logOnce('dlp', { event: 'blocked-dlp' }); }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (canView) logOnce('viewed', { event: 'viewed' }); }); // eslint-disable-line react-hooks/exhaustive-deps
  // A shared folder's files come without their contents: load the one being viewed.
  const shown = canView ? (item?.type === 'folder' ? (openId ? state.items[openId] : null) : item) : null;
  const [contentError, setContentError] = useState(null); // id of a file whose contents couldn't be loaded
  useEffect(() => {
    if (!shown || !needsContent(shown)) return;
    api.ensureContent(shown.id).then((x) => { if (!x || needsContent(x)) setContentError(shown.id); }).catch(() => setContentError(shown.id));
  }, [shown, api]);

  const tryPassword = async (pwd) => {
    if (server) {
      // The server checks the password and remembers it for this browser (a cookie for this link only).
      const err = await api.unlockLink(param, pwd);
      if (!err) { setUnlocked(true); setPwdError(''); setLinkInfo((li) => (li && li !== 'missing' ? { ...li, allowed: true } : li)); } else setPwdError(err);
      return;
    }
    let ok = false;
    try { ok = await verifySecret(pwd, storedSecret(status.link)); } catch { /* treated as wrong */ }
    if (ok) { setUnlocked(true); setPwdError(''); return; }
    if (!previewOnly) api.logLinkAccess(id, { ...visitor, via, event: 'password-failed' });
    setPwdError(t('That password is not correct.'));
  };

  const download = async (file) => {
    const fresh = api.get();
    const st = linkStatus(fresh, fresh.items[id]); // fresh: the limit may have just been reached
    if (!st.ok || !st.canDownload) {
      if (st.limitReached) {
        if (!previewOnly) api.logLinkAccess(id, { ...visitor, via, event: 'blocked-limit', file: file.name });
        ui.toast(t('The download limit for this link has been reached'), { type: 'error' });
      }
      return;
    }
    // Re-check data protection at the moment of download.
    if (st.link.access === 'anyone' && !hasAccess) {
      if (!indexStatus().loaded || scanPending(fresh, fresh.items[id])) { ui.toast(t('Still checking this file. Try again in a moment.'), { type: 'info' }); return; }
      if (checkShare(fresh, fresh.items[id], 'public').decision === 'block') { ui.toast(t('This file can’t be downloaded: it contains sensitive information.'), { type: 'error' }); return; }
    }
    if (server && !previewOnly && !hasAccess) {
      // The server counts the download and refuses it when the link's limit is reached.
      const err = await api.linkDownload(param, file.id, via);
      if (err) { ui.toast(err, { type: 'error' }); return; }
    }
    let blob;
    try {
      blob = (await fileBlob(file)) || new Blob([`${file.name}\n\nSample file in the prototype.`], { type: 'text/plain' });
    } catch {
      ui.toast(t('This file’s contents aren’t available right now.'), { type: 'error' });
      return;
    }
    saveBlob(blob, blob.type === 'text/plain' && !file.name.endsWith('.txt') && getFileType(file.ext).category !== 'text' ? `${file.name}.txt` : file.name);
    if (!previewOnly) api.logLinkAccess(id, { ...visitor, via, event: 'downloaded', file: file.name });
    ui.toast(previewOnly ? t('Downloading "{name}" (preview: not counted)', { name: file.name }) : t('Downloading "{name}"', { name: file.name }), { type: 'success' });
  };

  /**
   * Download all: the folder being shown (and its subfolders) as one .zip. Each file goes through the same checks as
   * downloading it alone (the link's download limit counts every file, data protection applies).
   */
  const downloadAll = async (fid) => {
    const fresh = api.get();
    const st = linkStatus(fresh, fresh.items[id]);
    if (!st.ok || !st.canDownload) {
      if (st.limitReached) ui.toast(t('The download limit for this link has been reached'), { type: 'error' });
      return;
    }
    const folder = fresh.items[fid];
    if (!folder) return;
    const { files, empty } = zipPlan(fresh.items, [folder]);
    if (!files.length) { ui.toast(t('This folder is empty.'), { type: 'info' }); return; }
    const total = files.reduce((n, f) => n + (f.it.size || 0), 0);
    // Browser-only mode builds the .zip in memory; the server streams it at any size.
    if (!server && total > 500 * 1024 * 1024) { ui.toast(t('This folder is {size}, too much for one .zip here. Download the files one by one.', { size: formatSize(total) }), { type: 'error', duration: 8000 }); return; }
    if (st.link.access === 'anyone' && !hasAccess) {
      if (!indexStatus().loaded || scanPending(fresh, folder)) { ui.toast(t('Still checking these files. Try again in a moment.'), { type: 'info' }); return; }
      if (checkShare(fresh, folder, 'public').decision === 'block') { ui.toast(t('This folder can’t be downloaded: it contains sensitive information.'), { type: 'error' }); return; }
    }
    if (st.remaining != null && st.remaining < files.length) { ui.toast(t('This link allows {n} more downloads, and the folder has {total} files. Download the files you need one by one.', { n: st.remaining, total: files.length }), { type: 'warning', duration: 9000 }); return; }
    setZipping({ done: 0, total: files.length });
    if (server) {
      // The server checks the link, counts every file against its download limit and logs the visit.
      try {
        const url = await prepareServerZip({
          name: `${folder.name}.zip`, files, empty, link: param,
          blobOf: async (it) => (await fileBlob(it)) || new Blob([''], { type: 'text/plain' }),
          onProgress: (done, n) => setZipping({ done, total: n }),
        });
        const a = document.createElement('a');
        a.href = url; a.download = ''; a.rel = 'noopener';
        document.body.appendChild(a); a.click(); a.remove();
        ui.toast(t('Downloading "{name}"', { name: `${folder.name}.zip` }), { type: 'success' });
      } catch (e) {
        ui.toast(e?.status ? e.message : t('Download failed. Please try again.'), { type: 'error' });
      } finally { setZipping(null); }
      return;
    }
    const entries = [];
    try {
      for (const f of files) {
        if (server && !previewOnly && !hasAccess) {
          const err = await api.linkDownload(param, f.it.id, via); // eslint-disable-line no-await-in-loop
          if (err) { ui.toast(err, { type: 'error' }); return; }
        }
        const blob = await fileBlob(f.it); // eslint-disable-line no-await-in-loop
        if (blob) entries.push({ path: f.path, data: new Uint8Array(await blob.arrayBuffer()) }); // eslint-disable-line no-await-in-loop
        setZipping({ done: entries.length, total: files.length });
      }
      for (const e of empty) entries.push({ path: e, data: new Uint8Array() });
      saveBlob(makeZip(entries), `${folder.name}.zip`);
      if (!previewOnly) api.logLinkAccess(id, { ...visitor, via, event: 'downloaded', file: `${folder.name}.zip (${files.length} files)` });
      ui.toast(t('Downloading "{name}"', { name: `${folder.name}.zip` }), { type: 'success' });
    } catch (e) {
      ui.toast(e?.code === 'zip_limit' ? t('Too many files for one .zip (at most 65,534). Download fewer at a time.') : t('Download failed. Please try again.'), { type: 'error' });
    } finally { setZipping(null); }
  };

  const owner = alive ? state.users.find((u) => u.id === item.ownerId) : null;
  const right = signedIn && !state.signedOut ? (
    <span className="public-who muted small" title={asGuest ? undefined : t('Signed in as {name}', { name: signedIn.name })}>
      {asGuest ? <><span className="public-who-long">{t('Previewing as an outside visitor')}</span><span className="public-who-short">{t('Visitor preview')}</span></>
        : <><span className="public-who-long">{t('Signed in as')} </span><span className="public-who-name">{signedIn.name}</span></>}
    </span>
  ) : <Link className="btn btn-secondary btn-sm" to={`/login?next=${encodeURIComponent(loc.pathname)}`}><LogIn size={14} /> {t('Sign in')}</Link>;
  const ownerName = owner?.name || t('the owner');

  if (server && !linkInfo) {
    return <PublicShell right={right}><Gate icon={Loader2} title={t('Checking…')} text={t('Getting this link ready.')} /></PublicShell>;
  }
  if (!alive || status.reason === 'off') {
    return <PublicShell right={right}><Gate icon={Link2Off} title={t('This link is no longer available')} text={t('The item may have been deleted, or the owner turned off link sharing.')} /></PublicShell>;
  }
  if (status.reason === 'public-off') {
    return <PublicShell right={right}><Gate icon={Lock} title={t('Public links are turned off by the organization')} text={t('{org} no longer allows “Anyone with the link” sharing. Ask {owner} to share it with you directly.', { org: state.org.name, owner: ownerName })} /></PublicShell>;
  }
  if (status.reason === 'needs-password') {
    return <PublicShell right={right}><Gate icon={KeyRound} title={t('This link isn’t ready yet')} text={owner?.name ? t('{owner} still needs to finish setting it up. Try again later.', { owner: owner.name }) : t('The owner still needs to finish setting it up. Try again later.')} /></PublicShell>;
  }
  if (dlpPending) {
    return <PublicShell right={right}><Gate icon={Loader2} title={t('Checking…')} text={t('Getting this link ready.')} /></PublicShell>;
  }
  if (status.reason === 'expired') {
    return <PublicShell right={right}><Gate icon={Clock} title={t('This link has expired')} text={t('It stopped working on {date}. Ask {owner} for a new link.', { date: formatDate(status.link.expires), owner: ownerName })} /></PublicShell>;
  }
  if (dlpBlocked) {
    return <PublicShell right={right}><Gate icon={ShieldAlert} tone="warn" title={t('This file can\'t be shared publicly')} text={t('{org}\'s data protection policy blocks public access to files that contain sensitive information. Ask {owner} to share it with you directly.', { org: state.org.name, owner: ownerName })} /></PublicShell>;
  }
  if (needsSignIn) {
    return (
      <PublicShell right={right}>
        <Gate icon={LogIn} title={t('Sign in to {org}', { org: state.org.name })} text={status.link.access === 'org' ? t('This link only works for people at {org}.', { org: state.org.name }) : t('This link only works for people it was shared with.')}>
          <Link className="btn btn-primary" to={`/login?next=${encodeURIComponent(`/link/${param}`)}`}>{t('Sign in')}</Link>
        </Gate>
      </PublicShell>
    );
  }
  if (notInOrg) {
    return <PublicShell right={right}><Gate icon={ShieldAlert} title={t('You need permission')} text={t('This link only works for people at {org}. Ask {owner} to share it with {email} directly.', { org: state.org.name, owner: ownerName, email: me.email })} /></PublicShell>;
  }
  if (noPermission) {
    const who = owner?.name;
    const text = item.type === 'folder'
      ? (who ? t('{owner} hasn\'t shared this folder with {email}.', { owner: who, email: me.email }) : t('The owner hasn\'t shared this folder with {email}.', { email: me.email }))
      : (who ? t('{owner} hasn\'t shared this file with {email}.', { owner: who, email: me.email }) : t('The owner hasn\'t shared this file with {email}.', { email: me.email }));
    return <PublicShell right={right}><Gate icon={ShieldAlert} title={t('You need permission')} text={text} /></PublicShell>;
  }
  if (needsPassword) {
    return <PublicShell right={right}><PasswordGate onSubmit={tryPassword} error={pwdError} what={item.type} /></PublicShell>;
  }

  // ---- viewing ----
  const isFolder = item.type === 'folder';
  const folderId = path.length ? path[path.length - 1] : item.id;
  const children = isFolder
    // Shortcuts are left out: they can point at files outside what was shared.
    ? Object.values(state.items).filter((c) => c.parentId === folderId && !c.trashed && c.type !== 'shortcut').sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'folder' ? -1 : 1))
    : [];
  const viewing = isFolder ? (openId ? state.items[openId] : null) : item;
  const wm = status.watermark ? watermarkText(t, me?.email, openedAt) : null;
  const protect = !status.canDownload ? { onContextMenu: (e) => e.preventDefault(), onCopy: (e) => e.preventDefault() } : {};

  const downloadInfo = status.link.allowDownload === false ? t('View only') : status.limitReached ? t('Download limit reached') : status.remaining != null ? t('{n, plural, one {# download left} other {# downloads left}}', { n: status.remaining }) : null;

  return (
    <PublicShell wide right={right}>
      {!hasAccess && <Welcome kind="link" sender={owner?.name} file={item.name} />}
      <div className="public-head">
        {viewing && isFolder ? (
          <button className="icon-btn" onClick={() => setOpenId(null)} aria-label={t('Back to folder')}><ArrowLeft size={18} /></button>
        ) : <FileIcon item={item} size={34} />}
        <div className="min0 grow">
          <h1 className="truncate">{viewing ? viewing.name : item.name}</h1>
          <div className="muted small truncate">
            {t('Shared by {name}', { name: owner?.name || t('someone') })}{viewing && !isFolder ? ` · ${formatSize(item.size)} · ${t('Updated {date}', { date: formatDate(item.modifiedAt) })}` : ''}
          </div>
        </div>
        {downloadInfo && <span className={`pill ${status.canDownload ? 'pill-gray' : 'pill-amber'}`}>{status.canDownload ? <Download size={12} /> : <Eye size={12} />} {downloadInfo}</span>}
        {viewing && status.canDownload && <button className="btn btn-primary" onClick={() => download(viewing)}><Download size={15} /> {t('Download')}</button>}
        {hasAccess && <Link className="btn btn-secondary" to={isFolder ? folderRoute(item) : `${parentRoute(state, item)}?preview=${item.id}`}><ExternalLink size={15} /> {t('Open in WorkDrive')}</Link>}
      </div>

      {isFolder && !viewing && (
        <div className="public-folder">
          {status.canDownload && children.some((c) => c.type !== 'shortcut') && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
              <button className="btn btn-secondary btn-sm" onClick={() => downloadAll(folderId)} disabled={!!zipping}>
                <Download size={14} /> {zipping ? t('Preparing… {done} of {total}', zipping) : t('Download all')}
              </button>
            </div>
          )}
          <nav className="breadcrumbs" aria-label={t('Folder path')}>
            <button className="crumb" onClick={() => setPath([])}>{item.name}</button>
            {path.map((pid, i) => (
              <span key={pid} className="crumb-wrap"><ChevronRight size={14} className="crumb-sep" /><button className="crumb" onClick={() => setPath(path.slice(0, i + 1))}>{state.items[pid]?.name}</button></span>
            ))}
          </nav>
          <ul className="public-list">
            {children.map((c) => (
              <li key={c.id}>
                <button className="public-row" onClick={() => (c.type === 'folder' ? setPath([...path, c.id]) : setOpenId(c.id))}>
                  {c.type === 'folder' ? <Folder size={22} className="muted" /> : <FileIcon item={c} size={24} />}
                  <span className="grow truncate">{c.name}</span>
                  <span className="muted small">{c.type === 'folder' ? t('Folder') : formatSize(c.size)}</span>
                </button>
                {c.type === 'file' && status.canDownload && <button className="icon-btn" onClick={() => download(c)} aria-label={t('Download {name}', { name: c.name })} data-tip={t('Download')}><Download size={16} /></button>}
              </li>
            ))}
            {!children.length && <li className="muted pad">{t('This folder is empty.')}</li>}
          </ul>
        </div>
      )}

      {viewing && (
        <div className={`public-stage ${!status.canDownload ? 'no-copy' : ''}`} {...protect}>
          {needsContent(viewing)
            ? <p className="muted pad center-text">{contentError === viewing.id ? t('This file’s contents aren’t available right now.') : t('Loading…')}</p>
            : viewerFor(viewing, status.canDownload ? () => download(viewing) : undefined)}
          {wm && <Watermark text={wm} />}
        </div>
      )}
      {wm && <p className="muted small center-text"><Lock size={12} /> {me ? t('This file is watermarked with your email address.') : t('This file is watermarked with the time you opened it.')}</p>}
    </PublicShell>
  );
}

/* ------------------------------------------------------------------ */
/* /request/:id — upload-only page for a file request                  */
/* ------------------------------------------------------------------ */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** On a server, the request lives there (the visitor has no account); in this browser alone, in the local data. */
export function FileRequestView() {
  return isServerMode() ? <ServerFileRequestView /> : <LocalFileRequestView />;
}

/** A call to the file request routes (no account needed). Failed calls throw with .status, .code and the server's message. */
async function requestCall(method, url, body, headers = {}) {
  let r;
  try { r = await fetch(url, { method, credentials: 'same-origin', headers: { 'x-workdrive': '1', ...headers }, body }); } catch {
    const e = new Error('offline'); e.status = 0; throw e;
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || `Request failed (${r.status})`); e.status = r.status; e.code = data.code || ''; throw e; }
  return data;
}

function ServerFileRequestView() {
  const t = useT();
  const { id } = useParams();
  const ui = useUI();
  const [info, setInfo] = useState(null); // what the server tells a visitor about the request
  const [reload, setReload] = useState(0);
  const [pwdError, setPwdError] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [files, setFiles] = useState([]);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(0);
  const [done, setDone] = useState(null);
  const [touched, setTouched] = useState(false);
  const [failures, setFailures] = useState(() => failureList([])); // the files the server didn't take, and why (per file)
  const inputRef = useRef(null);
  const base = `/api/requests/${encodeURIComponent(id)}`;

  useEffect(() => {
    let live = true;
    requestCall('GET', base).then((d) => { if (live) setInfo(d); }).catch(() => { if (live) setInfo({ status: 'error' }); });
    return () => { live = false; };
  }, [base, reload]);

  const reqOrg = info?.org?.name ? info.org : undefined;
  const brand = reqOrg ? brandingOf({ org: reqOrg }) : undefined;
  if (!info) return <PublicShell brand={brand} org={reqOrg}><Gate icon={Loader2} title={t('Checking…')} /></PublicShell>;
  if (info.status === 'error') {
    return <PublicShell brand={brand} org={reqOrg}><Gate icon={AlertTriangle} title={t('This page couldn’t be loaded')} text={t('Check your connection and try again.')}>
      <button className="btn btn-secondary" onClick={() => { setInfo(null); setReload((n) => n + 1); }}>{t('Try again')}</button>
    </Gate></PublicShell>;
  }
  if (info.status !== 'active' && info.status !== 'expired') {
    // The server answers the same for a closed request and a link that never existed (so nobody can sweep for
    // ids): word it for both, starting with the likelier one, a wrong link.
    return <PublicShell brand={brand} org={reqOrg}><Gate icon={Inbox} title={t('This request link isn’t available')} text={t('Check that the link is complete and correct. If it is, the person who asked for files is no longer accepting uploads.')} /></PublicShell>;
  }
  const requesterName = info.requester?.name || '';
  if (info.status === 'expired') {
    return <PublicShell brand={brand} org={reqOrg}><Gate icon={Clock} title={t('This request has expired')} text={requesterName
      ? t('Uploads closed on {date}. Contact {name} if you still need to send files.', { date: formatDate(info.expires), name: requesterName })
      : t('Uploads closed on {date}. Contact the requester if you still need to send files.', { date: formatDate(info.expires) })} /></PublicShell>;
  }
  if (info.locked) {
    const check = async (p) => {
      try {
        await requestCall('POST', `${base}/unlock`, JSON.stringify({ password: p }), { 'content-type': 'application/json' });
        setPwdError('');
        setReload((n) => n + 1);
      } catch (e) {
        setPwdError(e.status === 401 ? t('That password is not correct.') : e.status === 429 ? t('Too many wrong passwords. Try again later.') : t('Check your connection and try again.'));
      }
    };
    return <PublicShell brand={brand} org={reqOrg}><PasswordGate what="upload page" error={pwdError} onSubmit={check} /></PublicShell>;
  }

  const req = info.request || {};
  // The server's own limit (not this browser's demo limit): what it says for this request, else what it said at start-up.
  const maxSize = info.maxFileSize || (bootInfo().maxUploadMb || 1024) * 1048576;
  const add = (list) => {
    const incoming = [...list].filter((f) => f.size > 0 || splitName(f.name)[1]);
    const tooBig = incoming.filter((f) => f.size > maxSize);
    setFiles((cur) => [...cur, ...incoming.filter((f) => f.size <= maxSize && !cur.some((c) => c.name === f.name && c.size === f.size))]);
    if (tooBig.length) ui.toast(t('{n, plural, one {{names} is larger than {size}} other {{names} are larger than {size}}}', { n: tooBig.length, names: tooBig.map((f) => f.name).join(', '), size: formatSize(maxSize) }), { type: 'error' });
  };
  const idErr = req.requireIdentity && (!name.trim() ? t('Enter your name') : !EMAIL.test(email.trim()) ? t('Enter a valid email address') : null);
  const send = async () => {
    setTouched(true);
    if (idErr || !files.length) return;
    if (email.trim() && !EMAIL.test(email.trim())) { ui.toast(t('Enter a valid email address'), { type: 'error' }); return; }
    setBusy(1);
    setFailures(failureList([]));
    const batch = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const names = [];
    const bad = []; // [file, reason]
    let stop = null;
    // Progress by bytes sent, across all the files (a big file moves the bar while it uploads).
    const total = files.reduce((n, f) => n + (f.size || 0), 0) || 1;
    let sent = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (stop) { bad.push([f, uploadErrorText(t, stop, maxSize)]); continue; }
      const q = new URLSearchParams({ name: f.name, uploader: name.trim(), email: email.trim(), batch });
      try {
        const r = await sendRequestFile(`${base}/files?${q}`, f, (n) => setBusy(Math.max(1, Math.min(99, Math.round(((sent + n) / total) * 100)))));
        names.push(r.name || f.name);
      } catch (e) {
        bad.push([f, uploadErrorText(t, e, maxSize)]);
        if (stopsBatch(e)) stop = e;
      }
      sent += f.size || 0;
      setBusy(Math.max(1, Math.min(99, Math.round((sent / total) * 100))));
    }
    setBusy(0);
    if (stop?.code === 'request_locked') { setReload((n) => n + 1); return; }
    if (bad.length) {
      const result = failureList(bad);
      setFiles(result.files);
      setFailures(result);
      // The server's reason, not a generic "try again" (storage full, too big, request closed, …).
      const reasonsSeen = result.distinctReasons;
      ui.toast(reasonsSeen.length === 1
        ? t('{n, plural, one {# file wasn’t sent: {reason}} other {# files weren’t sent: {reason}}}', { n: bad.length, reason: reasonsSeen[0] })
        : t('{n, plural, one {# file wasn’t sent. See the reason next to it.} other {# files weren’t sent. See the reason next to each.}}', { n: bad.length }), { type: 'error' });
      if (!names.length) return;
    } else setFiles([]);
    setDone(names);
  };

  if (done) {
    return (
      <PublicShell brand={brand} org={reqOrg}>
        <Gate icon={CheckCircle2} tone="ok" title={t('{n, plural, one {# file sent} other {# files sent}}', { n: done.length })} text={requesterName
          ? t('{name} has been notified. You can close this page.', { name: requesterName }) : t('The requester has been notified. You can close this page.')}>
          <ul className="sent-list">{done.map((n, i) => <li key={`${n}-${i}`}><CheckCircle2 size={14} /> {n}</li>)}</ul>
          {failures.files.map((f, i) => <p key={i} className="field-error"><AlertTriangle size={13} /> {t('Not sent: {names}', { names: f.name })}{failures.reasonOf(f) ? ` — ${failures.reasonOf(f)}` : ''}</p>)}
          <button className="btn btn-secondary" onClick={() => setDone(null)}><FileUp size={15} /> {failures.files.length ? t('Retry the files that failed') : t('Send more files')}</button>
        </Gate>
      </PublicShell>
    );
  }

  return (
    <PublicShell brand={brand} org={reqOrg}>
      <div className="request-card">
        <span className="gate-icon"><Inbox size={26} /></span>
        <h1>{req.title}</h1>
        <p className="muted">{t('{name} from {org} is requesting files.', { name: requesterName || t('Someone'), org: info.org?.name || '' })}{info.expires ? ` ${t('Open until {date}.', { date: formatDateTime(info.expires) })}` : ''}</p>
        <Welcome kind="request" sender={requesterName} file={req.folderName} brand={brand} org={reqOrg} />
        {req.message && <blockquote className="request-msg">{req.message}</blockquote>}

        {req.requireIdentity && (
          <div className="form-grid">
            <label className="field"><span className="field-label">{t('Your name')}</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
            <label className="field"><span className="field-label">{t('Your email')}</span><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
          </div>
        )}

        <div
          className={`request-drop ${over ? 'over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
          onClick={() => inputRef.current?.click()}
          role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click(); } }}
        >
          <UploadCloud size={30} />
          <strong>{t('Drop files here or click to choose')}</strong>
          <span className="muted small">{t("Up to {size} per file. You won't see what others have uploaded.", { size: formatSize(maxSize) })}</span>
          <input ref={inputRef} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} aria-label={t('Choose files')} />
        </div>

        {files.length > 0 && (
          <ul className="request-files">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`}>
                <FileIcon item={{ type: 'file', ext: splitName(f.name)[1], name: f.name }} size={22} />
                <span className="grow truncate">{f.name}</span>
                <span className="muted small">{formatSize(f.size)}</span>
                {failures.failed(f) && <span className="pill pill-red" title={failures.reasonOf(f) || undefined}>{t('Failed')}</span>}
                {!busy && <button className="icon-btn sm" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={t('Remove {name}', { name: f.name })} data-tip={t('Remove')}><X size={15} /></button>}
                {failures.failed(f) && failures.reasonOf(f) && <span className="field-error small request-file-reason">{failures.reasonOf(f)}</span>}
              </li>
            ))}
          </ul>
        )}

        {touched && (idErr || !files.length) && <span className="field-error">{idErr || t('Choose at least one file')}</span>}
        {busy > 0 ? (
          <div className="request-progress"><ProgressBar value={busy} /><span className="muted small">{t('Uploading… {pct}%', { pct: busy })}</span></div>
        ) : (
          <button className="btn btn-primary btn-block" onClick={send}><UploadCloud size={16} /> {files.length ? t('{n, plural, one {Upload # file} other {Upload # files}}', { n: files.length }) : t('Upload')}</button>
        )}
      </div>
    </PublicShell>
  );
}

function LocalFileRequestView() {
  const t = useT();
  const { id } = useParams();
  const { state, api } = useDrive();
  const ui = useUI();
  const req = (state.fileRequests || []).find((r) => r.id === id);
  const dest = req ? requestTarget(state, req) : null; // a folder, or the top of My Folders / a team folder
  // Closed too when the admin has turned off file requests for the organization.
  const st = req && dest ? requestStatus(req, Date.now(), state) : 'missing';
  const requester = req ? state.users.find((u) => u.id === req.createdBy) : null;
  const [unlocked, setUnlocked] = useState(false);
  const [pwdError, setPwdError] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [files, setFiles] = useState([]);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(0); // progress 0..100 while sending
  const [done, setDone] = useState(null); // names sent
  const [touched, setTouched] = useState(false);
  const [failed, setFailed] = useState([]); // the files (File objects, not names) that couldn't be sent in the last attempt
  const inputRef = useRef(null);

  if (st === 'missing') {
    return <PublicShell><Gate icon={Inbox} title={t('This request link isn’t available')} text={t('Check that the link is complete and correct. If it is, the person who asked for files is no longer accepting uploads.')} /></PublicShell>;
  }
  if (st === 'closed') {
    return <PublicShell><Gate icon={Inbox} title={t('This request is closed')} text={t('The person who asked for files is no longer accepting uploads.')} /></PublicShell>;
  }
  if (st === 'expired') {
    return <PublicShell><Gate icon={Clock} title={t('This request has expired')} text={requester?.name
      ? t('Uploads closed on {date}. Contact {name} if you still need to send files.', { date: formatDate(req.expires), name: requester.name })
      : t('Uploads closed on {date}. Contact the requester if you still need to send files.', { date: formatDate(req.expires) })} /></PublicShell>;
  }
  if (hasSecret(req) && !unlocked) {
    const check = async (p) => {
      let ok = false;
      try { ok = await verifySecret(p, storedSecret(req)); } catch { /* treated as wrong */ }
      if (ok) { setUnlocked(true); setPwdError(''); } else setPwdError(t('That password is not correct.'));
    };
    return <PublicShell><PasswordGate what="upload page" error={pwdError} onSubmit={check} /></PublicShell>;
  }

  const add = (list) => {
    const incoming = [...list].filter((f) => f.size > 0 || splitName(f.name)[1]);
    const tooBig = incoming.filter((f) => f.size > MAX_FILE_SIZE);
    setFiles((cur) => [...cur, ...incoming.filter((f) => f.size <= MAX_FILE_SIZE && !cur.some((c) => c.name === f.name && c.size === f.size))]);
    if (tooBig.length) ui.toast(t('{n, plural, one {{names} is larger than {size}} other {{names} are larger than {size}}}', { n: tooBig.length, names: tooBig.map((f) => f.name).join(', '), size: formatSize(MAX_FILE_SIZE) }), { type: 'error' });
  };

  const idErr = req.requireIdentity && (!name.trim() ? t('Enter your name') : !EMAIL.test(email.trim()) ? t('Enter a valid email address') : null);
  const send = async () => {
    setTouched(true);
    if (idErr || !files.length) return;
    // The request may have been closed (or file requests turned off) since the page opened.
    const fresh = api.get();
    const freshReq = (fresh.fileRequests || []).find((r) => r.id === id);
    if (!freshReq || requestStatus(freshReq, Date.now(), fresh) !== 'active') { ui.toast(t('This request is no longer accepting uploads.'), { type: 'error' }); return; }
    // Uploads land with the requester's rights: they must still be able to add files to the folder,
    // and the folder's storage (their My Folders or the team folder) must have room.
    const asRequester = { ...fresh, meId: freshReq.createdBy };
    const where = requestTarget(fresh, freshReq);
    const target = where?.folderId ? fresh.items[where.folderId] : null;
    const writable = where && (target ? canEdit(accessOf(asRequester, target))
      : where.space === 'my' || ['admin', 'organizer', 'editor'].includes(teamRoleOf(asRequester, where.space)));
    if (!writable) { ui.toast(t('This request is no longer accepting uploads.'), { type: 'error' }); return; }
    if (quotaError(asRequester, where.space, files.reduce((n, f) => n + f.size, 0))) { ui.toast(t('There isn’t enough storage space for these files. Contact the requester.'), { type: 'error' }); return; }
    setBusy(5);
    setFailed([]);
    const ids = [];
    const names = [];
    const sent = [];
    const bad = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        try {
          const extras = await readUploadExtras(f);
          const created = api.createFile({
            name: f.name, size: f.size, mime: f.type, parentId: where.folderId, space: where.space, silent: true,
            uploadedBy: { name: name.trim() || 'Anonymous', email: email.trim(), requestId: req.id }, ...extras,
          });
          if (!created?.id) throw new Error('not created');
          registerBlob(created.id, f);
          ids.push(created.id);
          names.push(created.name);
          sent.push(f);
        } catch {
          bad.push(f);
        }
        setBusy(Math.max(5, Math.round(((i + 1) / files.length) * 100)));
        await new Promise((r) => setTimeout(r, 180)); // visible progress
      }
      if (ids.length) api.recordRequestUpload(req.id, { name: name.trim(), email: email.trim(), fileIds: ids, fileNames: names });
    } catch {
      // Anything not recorded as sent counts as failed.
      for (const f of files) if (!sent.includes(f) && !bad.includes(f)) bad.push(f);
    } finally {
      setBusy(0);
    }
    if (bad.length) {
      setFiles(bad);
      setFailed(bad);
      ui.toast(t('{n, plural, one {# file couldn’t be uploaded. Try again.} other {# files couldn’t be uploaded. Try again.}}', { n: bad.length }), { type: 'error' });
      if (!ids.length) return;
    } else setFiles([]);
    setDone(names);
  };

  if (done) {
    return (
      <PublicShell>
        <Gate icon={CheckCircle2} tone="ok" title={t('{n, plural, one {# file sent} other {# files sent}}', { n: done.length })} text={requester?.name
          ? t('{name} has been notified. You can close this page.', { name: requester.name }) : t('The requester has been notified. You can close this page.')}>
          <ul className="sent-list">{done.map((n) => <li key={n}><CheckCircle2 size={14} /> {n}</li>)}</ul>
          {failed.length > 0 && <p className="field-error"><AlertTriangle size={13} /> {t('Not sent: {names}', { names: failed.map((f) => f.name).join(', ') })}</p>}
          <button className="btn btn-secondary" onClick={() => setDone(null)}><FileUp size={15} /> {failed.length ? t('Retry the files that failed') : t('Send more files')}</button>
        </Gate>
      </PublicShell>
    );
  }

  return (
    <PublicShell>
      <div className="request-card">
        <span className="gate-icon"><Inbox size={26} /></span>
        <h1>{req.title}</h1>
        <p className="muted">{t('{name} from {org} is requesting files.', { name: requester?.name || t('Someone'), org: state.org.name })}{req.expires ? ` ${t('Open until {date}.', { date: formatDateTime(req.expires) })}` : ''}</p>
        <Welcome kind="request" sender={requester?.name} file={dest?.name} />
        {req.message && <blockquote className="request-msg">{req.message}</blockquote>}

        {req.requireIdentity && (
          <div className="form-grid">
            <label className="field"><span className="field-label">{t('Your name')}</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
            <label className="field"><span className="field-label">{t('Your email')}</span><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
          </div>
        )}

        <div
          className={`request-drop ${over ? 'over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
          onClick={() => inputRef.current?.click()}
          role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click(); } }}
        >
          <UploadCloud size={30} />
          <strong>{t('Drop files here or click to choose')}</strong>
          <span className="muted small">{t("Up to {size} per file. You won't see what others have uploaded.", { size: formatSize(MAX_FILE_SIZE) })}</span>
          <input ref={inputRef} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} aria-label={t('Choose files')} />
        </div>

        {files.length > 0 && (
          <ul className="request-files">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`}>
                <FileIcon item={{ type: 'file', ext: splitName(f.name)[1], name: f.name }} size={22} />
                <span className="grow truncate">{f.name}</span>
                <span className="muted small">{formatSize(f.size)}</span>
                {failed.includes(f) && <span className="pill pill-red">{t('Failed')}</span>}
                {!busy && <button className="icon-btn sm" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={t('Remove {name}', { name: f.name })} data-tip={t('Remove')}><X size={15} /></button>}
              </li>
            ))}
          </ul>
        )}

        {touched && (idErr || !files.length) && <span className="field-error">{idErr || t('Choose at least one file')}</span>}
        {busy > 0 ? (
          <div className="request-progress"><ProgressBar value={busy} /><span className="muted small">{t('Uploading… {pct}%', { pct: busy })}</span></div>
        ) : (
          <button className="btn btn-primary btn-block" onClick={send}><UploadCloud size={16} /> {files.length ? t('{n, plural, one {Upload # file} other {Upload # files}}', { n: files.length }) : t('Upload')}</button>
        )}
      </div>
    </PublicShell>
  );
}
