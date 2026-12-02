/**
 * Which data layer this page uses, decided once before the app renders (see src/main.jsx):
 *   'browser' — the original demo: everything in this browser (localStorage + IndexedDB), sample data.
 *   'server'  — the WorkDrive server (server/): accounts, one shared workspace, files on the server.
 * The app runs in server mode when GET /api/health answers as the WorkDrive server. Build with
 * VITE_BACKEND=browser to never ask (static hosting), or VITE_BACKEND=server to require the server.
 */
let mode = 'browser';
let boot = { setup: false, me: null, sessionId: null, state: null };

export const isServerMode = () => mode === 'server';
/** What the server said at start-up: { setup (no accounts yet), me, sessionId, state }. */
export const bootInfo = () => boot;
export const clearBootState = () => { boot = { ...boot, state: null }; };

async function getJson(url, ms) {
  const r = await fetch(url, { cache: 'no-store', credentials: 'same-origin', signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => null) };
}

/** Find out whether the server is there and, if so, who is signed in (and their workspace). Never throws. */
export async function detectMode() {
  const forced = import.meta.env?.VITE_BACKEND;
  if (forced === 'browser' || typeof fetch === 'undefined' || typeof window === 'undefined') return mode;
  try {
    const h = await getJson('/api/health', 2500);
    if (!(h.ok && h.data?.mode === 'server')) { if (forced === 'server') throw new Error('server required'); return mode; }
    mode = 'server';
    boot = { ...boot, setup: !!h.data.setup };
    const me = await getJson('/api/me', 10000);
    if (me.ok && me.data?.user) {
      const st = await getJson('/api/state', 60000);
      if (st.ok) boot = { ...boot, me: st.data.me, sessionId: st.data.sessionId, state: st.data.state };
    }
  } catch { /* no server: browser-only demo */ }
  return mode;
}
