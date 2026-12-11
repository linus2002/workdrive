// Link activity shows the address the server recorded (never one the browser made up), visitors are counted by a
// visitor id rather than an address, and a session the server ended for inactivity is reported as such.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as sharing from '../../src/utils/sharing.js';
import ShareDialog from '../../src/components/dialogs/ShareDialog.jsx';
import { mockState, render } from './helpers.jsx';

let drive = null;
vi.mock('../../src/store/DriveStore', async (importOriginal) => ({ ...(await importOriginal()), useDrive: () => drive }));
vi.mock('../../src/components/common/index.jsx', async (importOriginal) => ({
  ...(await importOriginal()),
  Modal: ({ title, children, footer }) => <div className="modal"><h2>{title}</h2>{children}<footer>{footer}</footer></div>,
}));
beforeAll(() => { globalThis.window = globalThis.window || { location: { origin: 'https://drive.example' } }; });

const SRC = join(__dirname, '../../src');
const src = (f) => readFileSync(join(SRC, f), 'utf8');

describe('link activity addresses', () => {
  it('the made-up address helper is gone and nothing sends an address from the browser', () => {
    expect(sharing.sessionIp).toBeUndefined();
    for (const f of ['views/PublicViews.jsx', 'sharing/EmbedView.jsx', 'signatures/SignDocument.jsx', 'store/DriveStore.jsx']) {
      expect(src(f)).not.toMatch(/sessionIp/);
    }
    expect(src('views/PublicViews.jsx')).not.toMatch(/\bip:/);
    expect(src('sharing/EmbedView.jsx')).not.toMatch(/\bip:/);
  });

  it('shownIp hides addresses older versions made up, and keeps real (or masked) ones', () => {
    expect(sharing.shownIp('198.51.100.37')).toBe('');
    expect(sharing.shownIp('203.0.113.9')).toBe('203.0.113.9');
    expect(sharing.shownIp('203.0.113.*')).toBe('203.0.113.*');
    expect(sharing.shownIp('2001:db8::1')).toBe('2001:db8::1');
    expect(sharing.shownIp(undefined)).toBe('');
    expect(sharing.shownIp(42)).toBe('');
  });

  it('browserVisitorId is stable for this browser and is not an address', () => {
    const store = new Map();
    globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
    try {
      const a = sharing.browserVisitorId();
      expect(a).toMatch(/^[A-Za-z0-9_-]{12}$/);
      expect(sharing.browserVisitorId()).toBe(a);
    } finally { delete globalThis.localStorage; }
  });

  it('the Share dialog counts visitors by visitor id and never shows a made-up address', () => {
    const state = mockState();
    const me = state.meId;
    const at = Date.now();
    const item = {
      id: 'f_fl', name: 'Flyer.pdf', type: 'file', ext: 'pdf', ownerId: me, space: 'my', parentId: null, sharedWith: [],
      link: { enabled: true, access: 'anyone', role: 'viewer', token: 'l_FLYER123456789012345' },
      linkLog: [
        { id: 'la1', at, event: 'viewed', who: null, device: 'Chrome on Windows', ip: '203.0.113.10', vid: 'v1' },
        { id: 'la2', at: at - 1, event: 'viewed', who: null, device: 'Chrome on Windows', ip: '203.0.113.10', vid: 'v2' },
        { id: 'la3', at: at - 2, event: 'viewed', who: null, device: 'Chrome on Windows', ip: '203.0.113.10', vid: 'v1' },
        { id: 'la4', at: at - 3, event: 'viewed', who: null, device: 'Firefox on Linux', ip: '198.51.100.77' }, // old browser-only entry
      ],
    };
    drive = { state: { ...state, items: { ...state.items, [item.id]: item } }, api: {} };
    const html = render(<ShareDialog id={item.id} onClose={() => {}} />);
    expect(html).toContain('203.0.113.10');
    expect(html).not.toContain('198.51.100.77');
    expect(html).toMatch(/<strong>3<\/strong> visitors/);
  });
});

describe('sessions ended for inactivity', () => {
  it('the app reports activity to the server, and says “inactivity” when the server ends the session for it', () => {
    const store = src('store/DriveStore.jsx');
    expect(store).toMatch(/touchSession\(id\) \{[\s\S]{0,400}serverApi\.me\(\)/);
    expect(store).toMatch(/endedWhy = \(data\) => \(data\?\.reason === 'idle' \? 'idle' : 'revoked'\)/);
    expect(store).not.toMatch(/endLocal\('revoked'\)/);
    expect(src('data/storage/mode.js')).toMatch(/h\.data\.reason === 'idle'/);
  });
});
