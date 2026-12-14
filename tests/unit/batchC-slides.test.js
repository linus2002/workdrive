// Slides and signatures, batch C: Slide Master view offers no slide commands on the Insert tab (New Slide, Zoom);
// pictures still being stored when another edit is made get their stored references (not their data) in the deck as
// it is by then; a signer's network address is recorded again (by the server, from the address it sees).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { bigDataUrls, moveDataUrls } from '../../src/slides/collab';
import { startServer, addUser, client, newItem } from '../../server/test/helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

const MIN = 20000;
const big = (c) => `data:image/png;base64,${c.repeat(MIN)}`;

describe('pictures stored while the deck changes (F6)', () => {
  it('a shape replaced while its picture was being stored gets the reference too', async () => {
    let deck = { slides: [{ id: 's1', shapes: [{ id: 'a', kind: 'image', src: big('A'), x: 0 }] }] };
    const store = async () => {
      // Meanwhile the picture is moved: the deck now holds a new shape object (as patchSel / mutate make).
      deck = { ...deck, slides: [{ ...deck.slides[0], shapes: [{ ...deck.slides[0].shapes[0], x: 50 }] }] };
      return 'wdmedia:refA';
    };
    expect(await moveDataUrls(() => deck, store, MIN, new Set())).toBe(1);
    expect(deck.slides[0].shapes[0]).toMatchObject({ src: 'wdmedia:refA', x: 50 });
    expect(bigDataUrls(deck, MIN, new Set())).toHaveLength(0);
  });
  it('the same picture in several places is stored once, and every place gets the reference', async () => {
    const d = { slides: [{ id: 's1', shapes: [{ id: 'a', src: big('A') }, { id: 'b', src: big('A') }] }, { id: 's2', shapes: [{ id: 'c', src: big('A') }] }] };
    let calls = 0;
    expect(await moveDataUrls(d, async () => { calls += 1; return 'wdmedia:one'; }, MIN, new Set())).toBe(3);
    expect(calls).toBe(1);
    expect(d.slides.flatMap((s) => s.shapes.map((x) => x.src))).toEqual(['wdmedia:one', 'wdmedia:one', 'wdmedia:one']);
  });
  it('the editor holds back edits made while pictures are being stored (they go with that change)', () => {
    const src = fs.readFileSync(fileURLToPath(new URL('../../src/slides/SlideEditor.jsx', import.meta.url)), 'utf8');
    const send = src.slice(src.indexOf('const sendChanges = '), src.indexOf('const movingRef = useRef('));
    // While moving, nothing is diffed or sent: the edit is queued (sending it would carry the pictures inline).
    expect(send.indexOf('if (movingRef.current) { queuedSend.current')).toBeGreaterThan(-1);
    expect(send.indexOf('if (movingRef.current) { queuedSend.current')).toBeLessThan(send.indexOf('diffDeck(before, after)'));
    expect(send).toContain('moveDataUrls(() => deckRef.current');
  });
});

describe('signature record: the signer’s network address (F5)', () => {
  let s; let O; let A; let a;
  const listOf = (c, id) => s.app.ws.lists.get(c).map.get(id)?.v;
  const patch = (cl, id, set) => {
    const cur = listOf('signRequests', id);
    return cl.ops([{ c: 'signRequests', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(cur[k])])) }]);
  };
  const reason = (r) => r.data.rejected?.[0]?.reason;
  beforeAll(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'O', email: 'o@acme.ph' });
    a = await addUser(s.app, { name: 'A', email: 'a@acme.ph' });
    O = client(s.base); await O.login('o@acme.ph');
    A = client(s.base); await A.login('a@acme.ph');
    const it = newItem({ id: 'f_c', name: 'c.pdf', sharedWith: [{ userId: a, role: 'viewer' }] });
    await O.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    // A sender can't fill in an address for a signer.
    await O.ops([{ c: 'signRequests', id: 'sr1', op: 'put', v: { id: 'sr1', itemId: 'f_c', title: 'Sign', signers: [{ id: 's1', userId: a, email: 'a@acme.ph', status: 'sent', ip: '6.6.6.6' }], fields: [], events: [] } }]);
  }, 30000);
  afterAll(() => s?.close());

  it('a new request carries no address; opening and signing record the one the server sees, not the browser’s', async () => {
    expect(listOf('signRequests', 'sr1').signers[0].ip).toBeUndefined();
    const step = (st, extra = {}) => listOf('signRequests', 'sr1').signers.map((x) => ({ ...x, status: st, ...extra }));
    expect(reason(await patch(A, 'sr1', { signers: step('viewed', { viewedAt: Date.now(), ip: '9.9.9.9' }) }))).toBeUndefined();
    const seen = listOf('signRequests', 'sr1').signers[0].ip;
    expect(seen).toMatch(/127\.0\.0\.1|::1/);
    expect(reason(await patch(A, 'sr1', { signers: step('signed', { signedAt: Date.now(), ip: '9.9.9.9' }) }))).toBeUndefined();
    const done = listOf('signRequests', 'sr1');
    expect(done.status).toBe('signed');
    expect(done.signers[0].ip).toBe(seen);
  });
  it('nobody can change a recorded address afterwards (the sender’s reminder keeps it)', async () => {
    const was = listOf('signRequests', 'sr1').signers[0].ip;
    await patch(O, 'sr1', { signers: listOf('signRequests', 'sr1').signers.map((x) => ({ ...x, ip: '1.2.3.4' })) });
    expect(listOf('signRequests', 'sr1').signers[0].ip).toBe(was);
  });
});

/* Slide Master view, in the real editor (headless Edge / Chrome; skipped without one). */
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

let browser = null;
let page = null;
const run = BROWSER ? (name, fn) => it(name, fn, 60000) : it.skip;
describe('Slide Master view: no slide commands on the Insert tab (F4)', () => {
  beforeAll(async () => {
    if (!BROWSER) return;
    const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import SlideEditor from './src/slides/SlideEditor.jsx';
      import { deckFromSlides } from './src/slides/deck.js';
      window.mount = () => { window.decks = []; window.__root = createRoot(document.getElementById('root'));
        window.__root.render(React.createElement(SlideEditor, { deck: deckFromSlides([{ title: 'One' }, { title: 'Two', body: 'x' }]), name: 'T.pptx', onChange: (d) => window.decks.push(d) })); };`;
    const out = await build({
      stdin: { contents: entry, resolveDir: ROOT, loader: 'jsx' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', jsx: 'automatic',
      loader: { '.js': 'jsx', '.css': 'empty', '.woff2': 'empty', '.woff': 'empty', '.png': 'dataurl', '.svg': 'dataurl', '.json': 'json' },
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    });
    const js = out.outputFiles[0].text;
    browser = await chromium.launch({ executablePath: BROWSER, headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.route('https://wd.test/**', (r) => (r.request().url().endsWith('/bundle.js')
      ? r.fulfill({ body: js, contentType: 'text/javascript; charset=utf-8' })
      : r.fulfill({ body: '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>', contentType: 'text/html' })));
    page = await ctx.newPage();
    await page.goto('https://wd.test/files/deck1');
    await page.evaluate(() => window.mount());
    await page.waitForSelector('[role="tab"]');
  }, 120000);
  afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);

  const insertTab = () => page.evaluate(async () => {
    const wait = () => new Promise((r) => { setTimeout(r, 150); });
    [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.trim() === 'Insert').click(); await wait();
    return { newSlide: !!document.querySelector('button[aria-label="New Slide"]'), zoom: !!document.querySelector('button[aria-label="Zoom"]'), picture: !!document.querySelector('button[aria-label="Pictures"]') };
  });

  run('normal view: New Slide and Zoom are there', async () => {
    expect(await insertTab()).toEqual({ newSlide: true, zoom: true, picture: true });
  });
  run('master view: they aren’t (objects like pictures still are), and no slide is added', async () => {
    await page.evaluate(async () => {
      const wait = () => new Promise((r) => { setTimeout(r, 150); });
      [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.trim() === 'View').click(); await wait();
      document.querySelector('button[aria-label="Slide Master"]').click(); await wait();
    });
    expect(await page.evaluate(() => [...document.querySelectorAll('[role="tab"]')].map((b) => b.textContent.trim())[0])).toBe('Slide Master');
    expect(await insertTab()).toEqual({ newSlide: false, zoom: false, picture: true });
    const before = await page.evaluate(() => window.decks.length);
    await page.keyboard.press('Control+m');
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => window.decks.length)).toBe(before);
  });
});
