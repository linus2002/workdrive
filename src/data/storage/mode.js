/**
 * Which data layer this page uses, decided once before the app renders (see src/main.jsx):
 *   'browser' — the original demo: everything in this browser (localStorage + IndexedDB), sample data.
 *   'server'  — the WorkDrive server (server/): accounts, one shared workspace, files on the server.
 * The app runs in server mode when GET /api/health answers as the WorkDrive server. Build with
 * VITE_BACKEND=browser to never ask (static hosting), or VITE_BACKEND=server to require the server. A server that
 * doesn't answer is never mistaken for "no server" when the app needs one (see mustWaitForServer).
 */
import { applyPublicOrg } from '../defaults';

let mode = 'browser';
let serverAvailable = false;
let boot = { setup: false, me: null, sessionId: null, state: null };

export const isServerMode = () => mode === 'server';
let unreachable = false;
/**
 * The app needs its server (see mustWaitForServer) and couldn't reach it at start-up. The app must not fall back to the
 * browser-only demo then: files saved there would stay in this browser while people think they are on the server.
 */
export const serverUnreachable = () => unreachable;

// Demo view: an admin can look at the browser-only demo (sample people and files) on a server install. It's a
// flag in this browser only: the demo data stays in this browser and the server's workspace isn't touched.
const DEMO_KEY = 'workdrive:demo-view';
const DEMO_ENTER_KEY = 'workdrive:demo-enter';
/** True once, right after an admin turned the demo on: they go straight in instead of to the demo's sign-in page. */
export function takeDemoEntry() {
  try { const v = sessionStorage.getItem(DEMO_ENTER_KEY) === '1'; sessionStorage.removeItem(DEMO_ENTER_KEY); return v && isDemoView(); } catch { return false; }
}
// Kept for this tab only (sessionStorage): the next person at a shared computer always gets the real sign-in.
const demoRequested = () => { try { localStorage.removeItem(DEMO_KEY); return sessionStorage.getItem(DEMO_KEY) === '1'; } catch { return false; } };
/** A WorkDrive server answered at start-up (so switching between demo and real data is possible). */
export const serverReachable = () => serverAvailable;
/** Showing the sample-data demo although a server is there. */
export const isDemoView = () => mode === 'browser' && serverAvailable;
/** Switch between the demo data and the server's workspace (reloads the page). */
export function setDemoView(on) {
  try {
    if (on) { sessionStorage.setItem(DEMO_KEY, '1'); sessionStorage.setItem(DEMO_ENTER_KEY, '1'); } else sessionStorage.removeItem(DEMO_KEY);
  } catch { /* storage blocked */ }
  window.location.assign('/');
}
/** What the server said at start-up: { setup (no accounts yet), me, sessionId, state }. */
export const bootInfo = () => boot;
export const clearBootState = () => { boot = { ...boot, state: null }; };
/** The server can send email (SMTP is set up and it knows its own address for links). */
export const serverMail = () => mode === 'server' && !!boot.mail;

async function getJson(url, ms) {
  const r = await fetch(url, { cache: 'no-store', credentials: 'same-origin', signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => null) };
}

// This browser has been connected to a WorkDrive server before. From then on a server that doesn't answer is shown as
// "can't reach the server", never as the browser-only demo (where people would think their files were gone).
const KNOWN_KEY = 'workdrive:server-known';
const knownServer = () => { try { return localStorage.getItem(KNOWN_KEY) === '1'; } catch { return false; } };
const rememberServer = () => { try { localStorage.setItem(KNOWN_KEY, '1'); } catch { /* storage blocked */ } };
/** Development only: forget that this browser used a server (so plain `npm run dev` shows the demo again). */
export const forgetServer = () => { try { localStorage.removeItem(KNOWN_KEY); } catch { /* storage blocked */ } };

/**
 * Should a health check that didn't answer as the WorkDrive server mean "the server is down" (true) rather than "there
 * is no server: run the browser-only demo" (false)? `failure`: { status } of the answer, or { network: true } when
 * nothing answered (offline, refused, timed out). A server-only build and a browser that has used a server always
 * wait for their server. A production build also does when nothing answered or a proxy in front answered 5xx (the page
 * came from a server or the app's offline cache); a static demo host answers /api/health with 404 or the app page.
 */
export function mustWaitForServer(failure, { forced, prod, known } = {}) {
  if (forced === 'server' || known) return true;
  if (forced === 'browser') return false;
  return !!prod && (!!failure?.network || (failure?.status >= 500 && failure?.status <= 599));
}

/** Does GET /api/health answer as the WorkDrive server right now? (the "can't reach the server" screen retries with it) */
export async function serverAnswers(ms = 5000) {
  try { const h = await getJson('/api/health', ms); return !!(h.ok && h.data?.mode === 'server'); } catch { return false; }
}

/** Find out whether the server is there and, if so, who is signed in (and their workspace). Never throws. */
export async function detectMode() {
  const forced = import.meta.env?.VITE_BACKEND;
  if (forced === 'browser' || typeof fetch === 'undefined' || typeof window === 'undefined') return mode;
  const opts = { forced, prod: !!import.meta.env?.PROD, known: knownServer() };
  let h;
  try { h = await getJson('/api/health', forced === 'server' || opts.known ? 10000 : 2500); } catch {
    if (mustWaitForServer({ network: true }, opts)) unreachable = true;
    return mode;
  }
  if (!(h.ok && h.data?.mode === 'server')) {
    if (mustWaitForServer({ status: h.status }, opts)) unreachable = true;
    return mode;
  }
  serverAvailable = true;
  rememberServer();
  if (demoRequested()) return mode; // an admin switched this tab to the demo on purpose
  mode = 'server';
  boot = { ...boot, setup: !!h.data.setup, setupTokenRequired: !!h.data.setupTokenRequired, maxUploadMb: Number(h.data.maxUploadMb) || 1024, mail: !!h.data.mail };
  // This browser's session ended while the app was closed because it went unused too long: the sign-in page says so
  // (SIGNOUT_REASON_KEY in src/store/DriveStore.jsx).
  if (h.data.reason === 'idle') { try { sessionStorage.setItem('workvault-drive:signout-reason', 'idle'); } catch { /* storage unavailable */ } }
  // The real organization's name, look and policy links for signed-out pages (asked alongside the rest).
  const pub = getJson('/api/public-info', 5000).then((r) => (r.ok ? r.data : null), () => null);
  try {
    // The health check says whether this browser has a session; asking /api/me when it doesn't only logs a 401.
    if (h.data.signedIn !== false) {
      const me = await getJson('/api/me', 10000);
      // A temporary password must be replaced before anything else (the server refuses the rest until then).
      if (me.ok && me.data?.user && (me.data.mustChangePassword || me.data.user.mustChangePassword)) boot = { ...boot, mustChangePassword: true };
      else if (me.ok && me.data?.user) {
        const st = await getJson('/api/state', 60000);
        if (st.ok) boot = { ...boot, me: st.data.me, sessionId: st.data.sessionId, state: st.data.state };
      }
    }
  } catch { /* signed-out start; the app asks again when someone signs in */ }
  applyPublicOrg(await pub);
  return mode;
}
