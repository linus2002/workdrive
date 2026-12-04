import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// The demo view on a server install is kept for this tab only: the next person at a shared computer gets the
// real sign-in, and an old browser-wide flag from before is cleared.
const store = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
};

describe('demo view on a server install', () => {
  let local; let session; let assigned;
  beforeEach(() => {
    vi.resetModules();
    local = store(); session = store(); assigned = [];
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('sessionStorage', session);
    vi.stubGlobal('window', { location: { assign: (u) => assigned.push(u) } });
    vi.stubGlobal('fetch', async (url) => ({ ok: true, status: 200, json: async () => (url === '/api/health' ? { mode: 'server' } : {}) }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('turning the demo on keeps it in this tab only and reloads', async () => {
    const m = await import('../../src/data/storage/mode.js');
    m.setDemoView(true);
    expect(session.getItem('workdrive:demo-view')).toBe('1');
    expect(local.getItem('workdrive:demo-view')).toBe(null);
    expect(assigned).toEqual(['/']);
  });

  it('with the demo on in this tab, the app stays in the browser demo', async () => {
    session.setItem('workdrive:demo-view', '1');
    const m = await import('../../src/data/storage/mode.js');
    expect(await m.detectMode()).toBe('browser');
    expect(m.isDemoView()).toBe(true);
  });

  it('a new tab (or the next person) gets the server, and an old browser-wide flag is cleared', async () => {
    local.setItem('workdrive:demo-view', '1');
    const m = await import('../../src/data/storage/mode.js');
    expect(await m.detectMode()).toBe('server');
    expect(m.isDemoView()).toBe(false);
    expect(local.getItem('workdrive:demo-view')).toBe(null);
  });

  it('leaving the demo goes back to the real sign-in', async () => {
    session.setItem('workdrive:demo-view', '1');
    const m = await import('../../src/data/storage/mode.js');
    m.setDemoView(false);
    expect(session.getItem('workdrive:demo-view')).toBe(null);
  });

  it('a server-only build never falls back to the browser demo when its server is down', async () => {
    vi.stubEnv('VITE_BACKEND', 'server');
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    const m = await import('../../src/data/storage/mode.js');
    expect(await m.detectMode()).toBe('browser');
    expect(m.serverUnreachable()).toBe(true);
    vi.unstubAllEnvs();
  });

  it('a server-only build still lets an admin open the demo in one tab on purpose', async () => {
    vi.stubEnv('VITE_BACKEND', 'server');
    session.setItem('workdrive:demo-view', '1');
    const m = await import('../../src/data/storage/mode.js');
    expect(await m.detectMode()).toBe('browser');
    expect(m.serverUnreachable()).toBe(false);
    expect(m.isDemoView()).toBe(true);
    vi.unstubAllEnvs();
  });
});
