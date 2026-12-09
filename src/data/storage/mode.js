/**
 * Which data layer this page uses, decided once before the app renders (see src/main.jsx):
 *   'browser' — the original demo: everything in this browser (localStorage + IndexedDB), sample data.
 *   'server'  — the WorkDrive server (server/): accounts, one shared workspace, files on the server.
 * The app runs in server mode when GET /api/health answers as the WorkDrive server. Build with
 * VITE_BACKEND=browser to never ask (static hosting), or VITE_BACKEND=server to require the server.
 */
let mode = 'browser';
let serverAvailable = false;
let boot = { setup: false, me: null, sessionId: null, state: null };

export const isServerMode = () => mode === 'server';
let unreachable = false;
/**
 * A server-only build (VITE_BACKEND=server) couldn't reach its server at start-up. The app must not fall back to the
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

/** Find out whether the server is there and, if so, who is signed in (and their workspace). Never throws. */
export async function detectMode() {
  const forced = import.meta.env?.VITE_BACKEND;
  if (forced === 'browser' || typeof fetch === 'undefined' || typeof window === 'undefined') return mode;
  try {
    const h = await getJson('/api/health', forced === 'server' ? 10000 : 2500);
    if (!(h.ok && h.data?.mode === 'server')) { if (forced === 'server') throw new Error('server required'); return mode; }
    serverAvailable = true;
    if (demoRequested()) return mode; // an admin switched this tab to the demo on purpose
    mode = 'server';
    boot = { ...boot, setup: !!h.data.setup, setupTokenRequired: !!h.data.setupTokenRequired, maxUploadMb: Number(h.data.maxUploadMb) || 1024, mail: !!h.data.mail };
    // The health check says whether this browser has a session; asking /api/me when it doesn't only logs a 401.
    if (h.data.signedIn === false) return mode;
    const me = await getJson('/api/me', 10000);
    // A temporary password must be replaced before anything else (the server refuses the rest until then).
    if (me.ok && me.data?.user && (me.data.mustChangePassword || me.data.user.mustChangePassword)) { boot = { ...boot, mustChangePassword: true }; return mode; }
    if (me.ok && me.data?.user) {
      const st = await getJson('/api/state', 60000);
      if (st.ok) boot = { ...boot, me: st.data.me, sessionId: st.data.sessionId, state: st.data.state };
    }
  } catch {
    // No server: the browser-only demo, unless this build must use its server.
    if (forced === 'server' && !serverAvailable) unreachable = true;
  }
  return mode;
}
