// Batch 3: signed-out pages show the real organization, an unreachable server is never mistaken for "no server",
// public uploads say why a file was refused, password-reset links survive a network blip, and "Limit link" limits the
// link that actually exposes a file.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ORG, withPublicOrg } from '../../src/data/defaults.js';
import { mustWaitForServer } from '../../src/data/storage/mode.js';
import { uploadErrorText, sendRequestFile, stopsBatch } from '../../src/views/publicUpload.js';
import { exposureOf, limitPublicLinks } from '../../src/dlp/dlp.js';
import { limitExposure, parentLinkSources } from '../../src/dlp/limitLinks.js';
import { resetToken, forgetResetToken, linkRefused } from '../../src/views/PasswordResetView.jsx';

const store = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const plainT = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => (v[k] !== undefined ? String(v[k]) : `{${k}}`));

describe('the organization on signed-out pages (U2, D16, D17)', () => {
  it('a server whose organization has the built-in name and untouched branding keeps today’s look', () => {
    const o = withPublicOrg(ORG, { name: ORG.name, brandingCustom: false, branding: { footerText: '', supportEmail: '' }, sessionTimeout: 60 });
    expect(o.branding.footerText).toBe(ORG.branding.footerText);
    expect(o.branding.supportEmail).toBe(ORG.branding.supportEmail);
  });
  it('another organization never shows the built-in company’s name, footer or support address', () => {
    const o = withPublicOrg(ORG, { name: 'Acme Health', brandingCustom: false, branding: { ...ORG.branding, footerText: '', supportEmail: '' } });
    expect(o.name).toBe('Acme Health');
    expect(o.branding.footerText).toBe('');
    expect(o.branding.supportEmail).toBe('');
  });
  it('branding an admin set is used, with the policy links and idle time', () => {
    const o = withPublicOrg(ORG, {
      name: ORG.name, brandingCustom: true, branding: { ...ORG.branding, footerText: 'Our footer', accentColor: '#16A34A' },
      termsUrl: 'https://x.example/terms', privacyUrl: 'javascript:alert(1)', sessionTimeout: 15,
    });
    expect(o.branding.footerText).toBe('Our footer');
    expect(o.branding.accentColor).toBe('#16A34A');
    expect(o.termsUrl).toBe('https://x.example/terms');
    expect(o.privacyUrl).toBe('');
    expect(o.policies.sessionTimeout).toBe(15);
    expect(o.policies.publicLinks).toBe(ORG.policies.publicLinks);
  });
  it('without an answer from the server the built-in organization stays', () => {
    expect(withPublicOrg(ORG, null)).toBe(ORG);
  });
});

describe('server start-up never falls back to the demo when a server is expected (U4)', () => {
  it('decides between "server down" and "no server"', () => {
    expect(mustWaitForServer({ network: true }, { forced: 'server' })).toBe(true);
    expect(mustWaitForServer({ status: 404 }, { known: true })).toBe(true); // this browser used a server before
    expect(mustWaitForServer({ network: true }, { prod: true })).toBe(true); // production page, nothing answered
    expect(mustWaitForServer({ status: 502 }, { prod: true })).toBe(true); // a proxy says the server is down
    expect(mustWaitForServer({ status: 404 }, { prod: true })).toBe(false); // static demo hosting
    expect(mustWaitForServer({ status: 404 }, {})).toBe(false); // npm run dev without a server
    expect(mustWaitForServer({ network: true }, { forced: 'browser', prod: true })).toBe(false);
  });

  describe('detectMode', () => {
    let local;
    beforeEach(() => {
      vi.resetModules();
      local = store();
      vi.stubGlobal('localStorage', local);
      vi.stubGlobal('sessionStorage', store());
      vi.stubGlobal('window', { location: { assign() {} } });
    });
    afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

    it('remembers the server, then shows "can’t reach the server" (not the demo) when it is down', async () => {
      vi.stubGlobal('fetch', async (url) => ({ ok: true, status: 200, json: async () => (url === '/api/health' ? { mode: 'server', signedIn: false } : { name: 'Acme Health', brandingCustom: false, branding: {} }) }));
      const m = await import('../../src/data/storage/mode.js');
      expect(await m.detectMode()).toBe('server');
      expect(local.getItem('workdrive:server-known')).toBe('1');
      // The public info reached the organization signed-out pages start from.
      expect((await import('../../src/data/defaults.js')).ORG.name).toBe('Acme Health');

      vi.resetModules();
      vi.stubGlobal('fetch', async () => ({ ok: false, status: 404, json: async () => ({ error: 'WorkDrive server is not running' }) }));
      const again = await import('../../src/data/storage/mode.js');
      expect(await again.detectMode()).toBe('browser');
      expect(again.serverUnreachable()).toBe(true);
    });

    it('a browser that never used a server still gets the demo from a dev server without the API', async () => {
      vi.stubGlobal('fetch', async () => ({ ok: false, status: 404, json: async () => ({}) }));
      const m = await import('../../src/data/storage/mode.js');
      expect(await m.detectMode()).toBe('browser');
      expect(m.serverUnreachable()).toBe(false);
    });

    it('the retry screen asks the health check', async () => {
      vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({ mode: 'server' }) }));
      const m = await import('../../src/data/storage/mode.js');
      expect(await m.serverAnswers()).toBe(true);
      vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
      expect(await m.serverAnswers()).toBe(false);
    });
  });
});

describe('public file request uploads (D21, D42)', () => {
  const MB = 1048576;
  it('says why the server refused a file', () => {
    expect(uploadErrorText(plainT, { status: 413, code: 'quota_exceeded', serverMessage: 'You’ve used your storage space' }, MB)).toMatch(/storage is full/);
    expect(uploadErrorText(plainT, { status: 413, code: '', serverMessage: 'Files can be at most 1 MB' }, MB)).toMatch(/Too big: files can be at most 1(\.0)? MB/);
    expect(uploadErrorText(plainT, { status: 403, code: 'request_closed' }, MB)).toMatch(/no longer accepting/);
    expect(uploadErrorText(plainT, { status: 401, code: 'request_locked' }, MB)).toMatch(/password/);
    expect(uploadErrorText(plainT, { status: 507, code: 'disk_full' }, MB)).toMatch(/out of storage space/);
    expect(uploadErrorText(plainT, { status: 0 }, MB)).toMatch(/connection/);
    expect(uploadErrorText(plainT, { status: 403, code: 'request_refused', serverMessage: 'Sensitive data is not allowed here' }, MB)).toBe('Sensitive data is not allowed here');
    expect(stopsBatch({ code: 'request_closed' })).toBe(true);
    expect(stopsBatch({ code: 'quota_exceeded' })).toBe(false); // a smaller file may still fit
  });

  /** A stand-in XMLHttpRequest that reports progress, then answers. */
  const fakeXhr = (status, body, steps = []) => class {
    constructor() { this.upload = {}; this.headers = {}; }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(k, v) { this.headers[k] = v; }
    send() {
      for (const loaded of steps) this.upload.onprogress?.({ loaded });
      this.status = status; this.responseText = JSON.stringify(body);
      this.onload();
    }
  };

  it('reports the bytes sent and resolves with the server’s answer', async () => {
    const seen = [];
    const r = await sendRequestFile('/api/requests/x/files?name=a.txt', { size: 100, type: 'text/plain' }, (n) => seen.push(n), fakeXhr(200, { ok: true, name: 'a.txt' }, [40, 100]));
    expect(r.name).toBe('a.txt');
    expect(seen).toEqual([40, 100]);
  });

  it('rejects with the server’s status, code and message', async () => {
    const e = await sendRequestFile('/u', { size: 5 }, null, fakeXhr(413, { error: 'You’ve used your storage space', code: 'quota_exceeded' })).catch((x) => x);
    expect(e.status).toBe(413);
    expect(e.code).toBe('quota_exceeded');
    expect(e.serverMessage).toMatch(/storage space/);
  });
});

describe('password reset link survives a network blip (D38)', () => {
  beforeEach(() => vi.stubGlobal('sessionStorage', store()));
  afterEach(() => vi.unstubAllGlobals());
  it('keeps the token for this tab after it leaves the address bar', () => {
    vi.stubGlobal('window', { location: { hash: '#tok123' } });
    expect(resetToken()).toBe('tok123');
    vi.stubGlobal('window', { location: { hash: '' } }); // reloaded after the token was taken out of the address
    expect(resetToken()).toBe('tok123');
    forgetResetToken();
    expect(resetToken()).toBe('');
  });
  it('only a refused link asks for a new one; offline or a busy server offers Retry', () => {
    expect(linkRefused({ status: 400, data: { code: 'link_invalid' } })).toBe(true);
    expect(linkRefused({ status: 0 })).toBe(false);
    expect(linkRefused({ status: 503 })).toBe(false);
    expect(linkRefused({ status: 429 })).toBe(false);
  });
});

describe('"Limit link" limits the link that exposes the file (D18)', () => {
  const make = () => ({
    meId: 'me', org: { name: 'Acme', domain: 'acme.example' }, users: [],
    items: {
      pub: { id: 'pub', name: 'Clients', type: 'folder', parentId: null, ownerId: 'me', link: { enabled: true, access: 'anyone' }, sharedWith: [] },
      f: { id: 'f', name: 'ids.xlsx', type: 'file', parentId: 'pub', ownerId: 'me', link: { enabled: true, access: 'anyone' }, sharedWith: [] },
      g: { id: 'g', name: 'g.txt', type: 'file', parentId: 'pub', ownerId: 'me', link: null, sharedWith: [] },
    },
  });
  const fakeApi = (state) => ({ setLink: (id, link) => { state.items[id] = { ...state.items[id], link }; } });

  it('names the parent folder as a source of the exposure', () => {
    const s = make();
    expect(exposureOf(s, s.items.f).linkSources.map((x) => x.id).sort()).toEqual(['f', 'pub']);
    expect(parentLinkSources(s.items.g, exposureOf(s, s.items.g)).map((x) => x.name)).toEqual(['Clients']);
  });

  it('limiting a file inside a public folder limits the folder’s link too, so it is no longer exposed', () => {
    const s = make();
    const toasts = [];
    limitExposure({ state: s, api: fakeApi(s), ui: { toast: (m, o) => toasts.push([m, o.type]) }, t: plainT, item: s.items.g, exp: exposureOf(s, s.items.g) });
    expect(exposureOf(s, s.items.g).publicLink).toBe(false);
    expect(toasts[0][1]).toBe('success');
    expect(toasts[0][0]).toMatch(/Clients/);
  });

  it('never claims success while a folder it can’t change still exposes the file', () => {
    const s = make();
    s.items.pub = { ...s.items.pub, ownerId: 'someone-else' };
    const toasts = [];
    const res = limitExposure({ state: s, api: fakeApi(s), ui: { toast: (m, o) => toasts.push([m, o.type]) }, t: plainT, item: s.items.f, exp: exposureOf(s, s.items.f) });
    expect(res.left.map((x) => x.id)).toEqual(['pub']);
    expect(exposureOf(s, s.items.f).publicLink).toBe(true);
    expect(toasts[0][1]).toBe('error');
    expect(toasts[0][0]).toMatch(/still public.*Clients/);
  });

  it('a refused change (server mode) counts as not limited', () => {
    const s = make();
    const res = limitPublicLinks({ setLink: () => false }, exposureOf(s, s.items.f).linkSources);
    expect(res.limited).toEqual([]);
    expect(res.left).toHaveLength(2);
  });
});
