/**
 * Give keyboard focus back to what opened an overlay (a file preview) once it has closed.
 *
 * The page behind the preview is `inert` while it is open, so the preview's own cleanup can't focus anything in it
 * (and making the page inert drops the focus to <body> in the first place). Call this after the page is usable
 * again. It does nothing when something already has focus (a dialog the closing action opened, say). When the
 * opener left the page (the list re-rendered its rows), the fallback (the file list) takes focus instead.
 */
export function returnFocus(opener, doc = typeof document !== 'undefined' ? document : null, fallbackSelector = '#main .browser-body') {
  if (!doc) return false;
  const ae = doc.activeElement;
  if (ae && ae !== doc.body && ae.isConnected !== false) return false;
  if (!opener || opener === doc.body) return false;
  const usable = (el) => !!el && el.isConnected && typeof el.focus === 'function' && !el.closest?.('[inert]');
  const target = usable(opener) ? opener : doc.querySelector?.(fallbackSelector);
  if (!usable(target)) return false;
  target.focus({ preventScroll: true });
  return true;
}

/** What has focus now, as the opener of an overlay: nothing inside an open preview, and never <body>. */
export function currentOpener(doc = typeof document !== 'undefined' ? document : null) {
  const ae = doc?.activeElement;
  if (!ae || ae === doc.body || ae.closest?.('.preview-overlay')) return null;
  return ae;
}
