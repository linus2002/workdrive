/** Only allow in-app paths as the post-login destination. */
export function safeNext(next) {
  // Browsers treat "\" like "/" and ignore tabs/newlines, so "/\evil.com" or "/<tab>/evil.com" would leave the app.
  if (!next || !next.startsWith('/') || /[\\\u0000-\u001f]/.test(next) || next.startsWith('//') || next.startsWith('/login')) return '/folders';
  try {
    const u = new URL(next, window.location.origin);
    if (u.origin !== window.location.origin) return '/folders';
    return u.pathname + u.search + u.hash;
  } catch { return '/folders'; }
}

// Signing out on purpose sends you to a plain sign-in page: the next person to sign in on this computer must not
// land on the page the last one was on. A session that ended by itself (idle timeout, ended from another device,
// expired) keeps the page in ?next= so signing back in returns there. Set by signOut(''); kept (also in this tab's
// sessionStorage, so Back or a reload can't bring the old page back into ?next=) until the next successful sign-in.
const SIGNED_OUT_KEY = 'wd-user-signed-out';
const readFlag = () => { try { return globalThis.sessionStorage?.getItem(SIGNED_OUT_KEY) === '1'; } catch { return false; } };
let userSignedOut = readFlag();
export const markUserSignOut = () => {
  userSignedOut = true;
  try { globalThis.sessionStorage?.setItem(SIGNED_OUT_KEY, '1'); } catch { /* storage unavailable */ }
};
export const clearUserSignOut = () => {
  userSignedOut = false;
  try { globalThis.sessionStorage?.removeItem(SIGNED_OUT_KEY); } catch { /* storage unavailable */ }
};
export const userJustSignedOut = () => userSignedOut;

/** Where a signed-out visitor to `here` (path + search) is sent. */
export function loginRedirect(here, explicit = userSignedOut) {
  return here === '/' || explicit ? '/login' : `/login?next=${encodeURIComponent(here)}`;
}
