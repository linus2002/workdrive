// Browser checks driven through the real app (headless Edge or Chrome via playwright-core).
//   npm run test:e2e                 – run everything against BASE_URL (default http://localhost:5173)
//   node tests/e2e/run.mjs a11y,phone – run only checks whose name contains one of these words
// Env: BASE_URL, BROWSER_PATH (an Edge/Chrome/Chromium executable), HEADED=1 to watch it.
// Needs the dev server running (`npm run dev`). Exit code 1 when any check fails.
// Against a WorkDrive server (GET /api/health answers mode "server"), only the server checks run (the demo checks
// need the sample data): the real setup / sign-in page must appear (never the demo one), then, with
// E2E_EMAIL + E2E_PASSWORD (or on a fresh server: E2E_SETUP_CODE when the server asks for one), sign in and check
// server-only behaviour. EXPECT_SERVER=1 fails the run when the app at BASE_URL isn't in server mode (a build that
// lost its server and fell back to the demo).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ITEMS } from '../../src/data/mockData.js';

const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const OUT = fileURLToPath(new URL('./shots/', import.meta.url));
fs.mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? process.argv[2].toLowerCase().split(',') : null;
const require = createRequire(import.meta.url);
const AXE_SOURCE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

/* ---------------- browser ---------------- */
function findBrowser() {
  if (process.env.BROWSER_PATH) {
    if (fs.existsSync(process.env.BROWSER_PATH)) return process.env.BROWSER_PATH;
    throw new Error(`BROWSER_PATH does not exist: ${process.env.BROWSER_PATH}`);
  }
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = {
    win32: [
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
      path.join(local, 'Google/Chrome/Application/chrome.exe'),
      path.join(local, 'Chromium/Application/chrome.exe'),
    ],
    darwin: [
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    ],
    linux: [
      '/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable', '/opt/microsoft/msedge/msedge',
      '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome',
      '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
    ],
  }[process.platform] || [];
  const hit = candidates.find((p) => fs.existsSync(p));
  if (!hit) throw new Error(`No Edge or Chrome found. Set BROWSER_PATH to a Chromium-based browser. Looked in:\n  ${candidates.join('\n  ')}`);
  return hit;
}

/* ---------------- harness ---------------- */
const results = [];
const errors = [];
const a11yNotes = [];
function watch(page, tag) {
  page.on('pageerror', (e) => { if (!/boom-e2e/.test(e.message)) errors.push(`[${tag}] pageerror: ${e.message}`); });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/favicon|Failed to load resource.*404|\[ErrorBoundary/.test(t)) return;
    if (/^The above error occurred|boom-e2e/.test(t)) return; // React's log for the deliberate crash checks
    errors.push(`[${tag}] console: ${t.slice(0, 300)}`);
  });
}
let serverMode = false; // set from GET /api/health before the checks run
async function test(name, fn) {
  if (only && !only.some((o) => name.toLowerCase().includes(o))) return;
  if (serverMode !== name.startsWith('server:')) return; // demo checks need the sample data; server checks a server
  const t0 = Date.now();
  try { await fn(); results.push(['PASS', name, Date.now() - t0]); }
  catch (e) { results.push(['FAIL', name, Date.now() - t0, e.message.split('\n').slice(0, 6).join('\n        ')]); }
}
const expect = (c, msg) => { if (!c) throw new Error(msg); };
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) }).catch(() => {});

async function signIn(page) {
  await page.goto(`${BASE}/login`);
  await page.getByRole('button', { name: 'Use demo account' }).click();
  await page.locator('button.login-submit').click();
  await page.waitForURL(/\/folders/, { timeout: 15000 });
  await page.waitForSelector('.file-row, .file-card, .folder-tile, [role="row"]', { timeout: 15000 }).catch(() => {});
}
async function openContextMenuFor(page, name) {
  const target = page.locator('main').getByText(name, { exact: true }).locator('visible=true').first();
  await target.waitFor({ timeout: 10000 });
  await target.click({ button: 'right' });
  await page.locator('.context-menu').waitFor({ timeout: 5000 });
}
async function openShare(page, name) {
  await openContextMenuFor(page, name);
  await page.locator('.context-menu').getByText('Share', { exact: true }).click();
  const share = page.locator('.modal').filter({ hasText: 'Link sharing' });
  await share.waitFor({ timeout: 8000 });
  return share;
}
const toastText = (page) => page.locator('.toast').allInnerTexts().then((t) => t.join(' | '));

/**
 * Run axe-core on the page. Serious/critical violations fail the check; moderate/minor are only printed.
 * `include` limits the scan to part of the page (e.g. an open dialog).
 */
async function axeCheck(page, label, { include } = {}) {
  await page.waitForTimeout(400); // let entry animations settle (contrast is measured on the final colours)
  if (!(await page.evaluate(() => !!window.axe))) await page.addScriptTag({ content: AXE_SOURCE });
  const violations = await page.evaluate(async (inc) => {
    const ctx = inc ? { include: [[inc]] } : document;
    const r = await window.axe.run(ctx, { resultTypes: ['violations'] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, count: v.nodes.length, target: v.nodes[0]?.target?.join(' ') || '' }));
  }, include || null);
  const bad = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  for (const v of violations.filter((x) => !bad.includes(x))) a11yNotes.push(`[${label}] ${v.impact} ${v.id} ×${v.count} — ${v.help} (first: ${v.target})`);
  if (bad.length) {
    await shot(page, `a11y-${label.replace(/\W+/g, '-').toLowerCase()}.png`);
    throw new Error(`${bad.length} serious/critical axe violation(s):\n${bad.map((v) => `${v.impact} ${v.id} ×${v.count} — ${v.help} (first: ${v.target})`).join('\n')}`);
  }
}

/** Serve a module that throws while rendering in place of a real one, to exercise the crash screens. */
const CRASH_MODULE = "export default function Crash() { throw new Error('boom-e2e: deliberate test crash'); }\n";
async function crashModule(ctx, file) {
  await ctx.route((url) => url.pathname.endsWith(file), (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: CRASH_MODULE }));
}

/* ---------------- run ---------------- */
try {
  const res = await fetch(BASE, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
} catch (e) {
  console.error(`The app isn't reachable at ${BASE} (${e.message}). Start it with \`npm run dev\` or set BASE_URL.`);
  process.exit(1);
}

const health = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
serverMode = health?.mode === 'server';
if (process.env.EXPECT_SERVER && !serverMode) results.push(['FAIL', 'server: the app is in server mode', 0, `GET /api/health at ${BASE} didn't answer as the WorkDrive server`]);

const executablePath = findBrowser();
console.log(`browser: ${executablePath}\napp: ${BASE}\n`);
const browser = await chromium.launch({ executablePath, headless: !process.env.HEADED });
try {
  // ---------------- desktop ----------------
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, acceptDownloads: true, bypassCSP: true }); // bypassCSP: the accessibility checker is injected as an inline script, which the production policy (rightly) blocks
  const page = await ctx.newPage();
  watch(page, 'desktop');

  // ---------------- server mode ----------------
  await test('server: the real setup or sign-in page appears (never the demo one)', async () => {
    await page.goto(`${BASE}/login`);
    await page.locator('h1').first().waitFor({ timeout: 15000 });
    const h1 = (await page.locator('h1').first().innerText()).trim();
    expect(/^(Set up WorkDrive|Sign in to (.+ )?WorkDrive)$/.test(h1), `heading is "${h1}"`);
    for (const demo of ['Use demo account', 'Sign in with Apple', 'Sign in with Google']) {
      expect(!(await page.getByRole('button', { name: demo }).count()), `the demo's "${demo}" button is shown on a server`);
    }
    expect(!(await page.getByRole('tab', { name: 'Phone' }).count()), 'the demo phone sign-in tab is shown on a server');
    const email = await page.locator('input[type="email"]').inputValue();
    expect(!email, `the email field is prefilled ("${email}")`);
    if (h1.startsWith('Set up')) {
      expect(await page.getByLabel('Organization name').count(), 'setup has no organization name field');
      expect(!(await page.getByRole('button', { name: /Forgot password/ }).count()), '"Forgot password?" is offered before any account exists');
      const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
      expect(focused === 'Full name', `focus starts on "${focused}", not the name`);
      if (health?.setupTokenRequired) expect(await page.getByLabel('Setup code').count(), 'the server wants a setup code but the form has no field for it');
    }
    await shot(page, 'server-01-login.png');
    await axeCheck(page, 'server login');
  });

  await test('server: sign in (or set up) and land in the app', async () => {
    const setup = (await page.locator('h1').first().innerText()).startsWith('Set up');
    const email = process.env.E2E_EMAIL || (setup ? `e2e-admin-${Date.now()}@example.com` : '');
    const password = process.env.E2E_PASSWORD || (setup ? `e2e-${Math.random().toString(36).slice(2)}-Pw!` : '');
    if (!email || !password) throw new Error('set E2E_EMAIL and E2E_PASSWORD to sign in to this server');
    if (setup) {
      if (health?.setupTokenRequired && !process.env.E2E_SETUP_CODE) throw new Error('set E2E_SETUP_CODE (printed in the server log) to set up this server');
      await page.getByLabel('Full name').fill('E2E Admin');
      await page.getByLabel('Organization name').fill('E2E Org');
      await page.getByLabel('Email address').fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      await page.getByLabel('Confirm password').fill(password);
      if (await page.getByLabel('Setup code').count()) await page.getByLabel('Setup code').fill(process.env.E2E_SETUP_CODE || '');
    } else {
      await page.getByLabel('Email address').fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
    }
    await page.locator('button.login-submit').click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
    await page.locator('.sidebar').waitFor({ timeout: 15000 });
    await shot(page, 'server-02-signed-in.png');
  });

  await test('server: no placeholder branding or demo-only features', async () => {
    await page.goto(`${BASE}/folders`);
    await page.locator('.sidebar').waitFor({ timeout: 15000 });
    const body = await page.locator('body').innerText();
    expect(!/Bishnoi/.test(body), 'placeholder branding "Bishnoi" on the page');
    expect(!(await page.locator('.sidebar a[href="/file-requests"]').count()), 'File Requests is offered on a server');
    expect(!(await page.locator('.sidebar a[href="/signatures"]').count()), 'Signatures is offered on a server');
    for (const url of ['/request/x', '/embed/x', '/sign/x/y', '/file-requests']) {
      await page.goto(`${BASE}${url}`);
      await page.getByText('Not available yet').first().waitFor({ timeout: 10000 });
    }
    await page.goto(`${BASE}/settings/notifications`);
    await page.getByRole('heading', { name: 'Delivery' }).waitFor({ timeout: 10000 });
    expect(!(await page.getByText('Email notifications').count()), 'email notifications are offered, but the server sends no email');
    await page.goto(`${BASE}/settings/preferences`);
    await page.locator('h1').first().waitFor({ timeout: 10000 });
    expect(!(await page.getByText('Reset demo data').count()), '"Reset demo data" on a server');
  });

  await test('sign in and land on My Folders', async () => {
    await signIn(page);
    expect(page.url().includes('/folders'), `url is ${page.url()}`);
    await shot(page, '01-folders.png');
  });

  await test('lazy-loaded screens open (admin, signatures, settings, search, team folders, tasks)', async () => {
    for (const [url, text] of [['/admin/users', 'Admin Console'], ['/signatures', 'Signatures'], ['/settings', 'Settings'], ['/search?q=budget', 'budget'], ['/team-folders', 'Team'], ['/tasks', 'Tasks'], ['/admin/guests', 'External collaborators']]) {
      await page.goto(BASE + url);
      await page.getByText(text, { exact: false }).first().waitFor({ timeout: 15000 });
    }
  });

  await test('branding: Preview opens in a dialog, Escape closes it', async () => {
    await page.goto(`${BASE}/admin/branding`);
    await page.getByRole('button', { name: 'Preview' }).first().click();
    await page.getByText('Preview public pages').waitFor({ timeout: 8000 });
    await shot(page, '02-branding-preview.png');
    await page.keyboard.press('Escape');
    await page.getByText('Preview public pages').waitFor({ state: 'hidden', timeout: 5000 });
    expect(!(await page.locator('.branding-side').count()), 'old side preview still rendered');
  });

  await test('dialog stack: QR opens over Share, Escape returns to Share', async () => {
    await page.goto(`${BASE}/folders`);
    const share = await openShare(page, 'Company Overview.pptx');
    await page.getByPlaceholder(/Add people or email/i).fill('priya');
    await page.getByRole('button', { name: /QR code/ }).first().click();
    await page.getByText('QR code & embed').waitFor({ timeout: 8000 });
    expect(await page.locator('.modal').count() >= 2, 'QR did not stack on top of Share');
    await shot(page, '03-qr-over-share.png');
    await page.keyboard.press('Escape');
    await page.getByText('QR code & embed').waitFor({ state: 'hidden', timeout: 5000 });
    await share.waitFor({ timeout: 3000 });
    const typed = await page.getByPlaceholder(/Add people or email/i).inputValue().catch(() => '');
    expect(typed === 'priya', `Share dialog lost its state (input = "${typed}")`);
  });

  await test('focus stays inside the open dialog when tabbing', async () => {
    for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
    const inside = await page.evaluate(() => !!document.activeElement?.closest('.modal'));
    expect(inside, `focus escaped to ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))}`);
    await page.keyboard.press('Escape'); // closes Share (may ask about the pending invite)
    if (await page.getByRole('button', { name: /^Discard/ }).count()) await page.getByRole('button', { name: /^Discard/ }).first().click().catch(() => {});
  });

  await test('view-only: deleting a Design Studio file is refused', async () => {
    await page.goto(`${BASE}/team-folders`);
    await page.getByText('Design Studio', { exact: true }).first().click();
    await page.waitForURL(/team-folders\/.+/, { timeout: 10000 });
    const row = page.locator('[role="row"], .file-row').filter({ hasText: /\.(png|jpg|docx|svg|pdf)/ }).first();
    await row.waitFor({ timeout: 10000 });
    const name = (await row.locator('.name-text').first().getAttribute('title'))?.trim();
    await row.click();
    await page.keyboard.press('Delete');
    await page.waitForTimeout(600);
    const t = await toastText(page);
    expect(/view-only|can't be deleted|can.t delete|only view/i.test(t), `no refusal toast (toasts: "${t}")`);
    await page.getByRole('button', { name: /^Move to Trash$/ }).first().click({ timeout: 1500 }).catch(() => {}); // a confirm should not appear
    await page.goto(`${BASE}/trash`);
    await page.waitForTimeout(500);
    expect(!(await page.getByText(name, { exact: true }).count()), `"${name}" ended up in Trash`);
  });

  await test('unsaved edit: browser Back asks before discarding', async () => {
    await page.goto(`${BASE}/folders`);
    await page.getByText('Projects', { exact: true }).first().dblclick();
    await page.getByText('Client Portal', { exact: true }).first().dblclick();
    await page.getByText('README.txt', { exact: true }).first().dblclick();
    await page.locator('.preview-overlay').first().waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: /^Edit/ }).first().click();
    const ta = page.locator('textarea').first();
    await ta.click(); await ta.press('End'); await ta.type(' unsaved change');
    await page.goBack();
    await page.waitForTimeout(700);
    const prompt = page.locator('.modal').filter({ hasText: /unsaved|discard/i });
    expect(await prompt.count(), 'no "discard unsaved changes" prompt after Back');
    await shot(page, '04-back-guard.png');
    await page.getByRole('button', { name: /Keep editing/ }).click();
    await page.waitForTimeout(300);
    expect((await ta.inputValue()).includes('unsaved change'), 'edit was lost after choosing Keep editing');
    // leave cleanly: cancel the edit and confirm discarding it
    await page.getByRole('button', { name: /^Cancel/ }).first().click().catch(() => {});
    await page.getByRole('button', { name: /Discard/ }).first().click({ timeout: 2000 }).catch(() => {});
  });

  await test('two tabs: changes in one tab reach the other and are not overwritten', async () => {
    const pageB = await ctx.newPage(); watch(pageB, 'tabB');
    const folder = `Two Tab Check ${Date.now() % 100000}`;
    await pageB.goto(`${BASE}/folders`);
    await page.goto(`${BASE}/folders`);
    await pageB.getByRole('button', { name: /^New$/ }).first().click();
    await pageB.getByText(/^New folder$|^Folder$/).first().click();
    const input = pageB.locator('.modal input').first();
    await input.fill(folder);
    await input.press('Enter');
    await pageB.getByText(folder, { exact: true }).first().waitFor({ timeout: 8000 });
    // Tab A should pick it up without a reload
    await page.getByText(folder, { exact: true }).locator('visible=true').first().waitFor({ timeout: 8000 });
    // Tab A makes a change (favourite something) — this must not wipe B's folder
    await openContextMenuFor(page, 'Reports');
    await page.locator('.context-menu').getByText(/Add to Favorites|Remove from Favorites/).click();
    await page.waitForTimeout(800);
    await pageB.reload();
    await pageB.getByText(folder, { exact: true }).first().waitFor({ timeout: 8000 });
    await pageB.close();
  });

  // ---------------- document editor ----------------
  const openDoc = async (name = 'Portal Requirements.docx') => {
    await page.goto(`${BASE}/folders`);
    await page.getByText('Projects', { exact: true }).first().dblclick();
    await page.getByText('Client Portal', { exact: true }).first().dblclick();
    await page.getByText(name, { exact: true }).first().dblclick();
    await page.locator('.preview-overlay .wd-page').first().waitFor({ timeout: 10000 });
  };
  await test('document editor: styles, formatting, lists, tables, find & replace, save, .docx round trip', async () => {
    await openDoc();
    await page.locator('.preview-bar').getByRole('button', { name: 'Edit', exact: true }).click();
    const body = page.locator('.wd-editable');
    await body.waitFor({ timeout: 10000 });
    await body.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('E2E Heading');
    await page.locator('.wd-style', { hasText: 'Heading 1' }).click();
    expect(await body.locator('h1', { hasText: 'E2E Heading' }).count() === 1, 'Heading 1 style did not apply');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.locator('.wd-style', { hasText: 'Normal' }).click();
    await page.keyboard.type('Plain then formatted');
    await page.keyboard.down('Shift'); for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowLeft'); await page.keyboard.up('Shift');
    await page.keyboard.press('Control+b');
    const size = page.getByRole('textbox', { name: 'Font size' });
    await size.fill('18'); await size.press('Enter');
    expect(await body.locator('b span[style*="font-size: 18pt"]', { hasText: 'formatted' }).count() === 1, 'bold + 18pt not applied to the selection');
    expect(await size.inputValue() === '18', `font size box shows ${await size.inputValue()}, not 18`);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('One');
    await page.getByRole('button', { name: 'Bullets', exact: true }).click();
    await page.keyboard.press('Enter'); await page.keyboard.type('Two');
    await page.keyboard.press('Tab'); // second item one level deeper
    expect(await body.locator('ul > li > ul > li', { hasText: 'Two' }).count() === 1, 'Tab did not indent the list item');
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); // empty items step out of the list
    await page.keyboard.type('After list');
    expect(await body.locator('p', { hasText: 'After list' }).count() === 1 && !(await body.locator('li', { hasText: 'After list' }).count()), 'Enter on an empty bullet did not leave the list');
    await page.keyboard.press('Control+e');
    expect(await body.locator('p', { hasText: 'After list' }).evaluate((e) => getComputedStyle(e).textAlign) === 'center', 'Ctrl+E did not centre');
    await page.getByRole('tab', { name: 'Insert' }).click();
    await page.locator('[data-menu="table"] .wd-drop-btn').click();
    await page.getByRole('button', { name: '2 by 2 table' }).click();
    await page.keyboard.type('A1'); await page.keyboard.press('Tab'); await page.keyboard.type('B1');
    expect(await body.locator('table td').nth(1).innerText() === 'B1', 'Tab did not move to the next table cell');
    await page.getByRole('tab', { name: 'Table' }).click();
    await page.getByRole('button', { name: 'Insert Below' }).click();
    expect(await body.locator('table tr').count() === 3, 'Insert Below did not add a row');
    await page.keyboard.press('Control+z');
    expect(await body.locator('table tr').count() === 2, 'Ctrl+Z did not undo the row');
    await page.keyboard.press('Control+h');
    await page.getByRole('textbox', { name: 'Find in document' }).fill('After list');
    await page.getByRole('textbox', { name: 'Replace with' }).fill('Replaced line');
    await page.getByRole('button', { name: 'Replace All' }).click();
    await page.keyboard.press('Escape');
    expect(await body.locator('p', { hasText: 'Replaced line' }).count() === 1, 'Replace All did not replace');
    expect(await page.locator('.preview-overlay').count() === 1 && !(await page.locator('.modal').count()), 'Esc in the find panel left the editor');
    await page.getByRole('tab', { name: 'Layout' }).click();
    await page.locator('[data-menu="orient"] .wd-drop-btn').click();
    await page.getByRole('menuitem', { name: 'Landscape' }).click();
    await shot(page, '05-doc-editor.png');
    await page.keyboard.press('Control+s');
    // Saving keeps the editor open (like Office): wait for the save, then leave with Cancel (nothing unsaved now).
    await page.getByText(/Saved as version/).first().waitFor({ timeout: 8000 });
    await page.getByRole('button', { name: 'Cancel editing' }).click();
    await page.locator('.wd-editable').waitFor({ state: 'detached', timeout: 5000 });
    expect(await page.locator('.wd-page h1', { hasText: 'E2E Heading' }).count() === 1, 'saved heading not shown after saving');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.preview-bar').getByRole('button', { name: 'Download', exact: true }).click()]);
    const file = path.join(OUT, 'e2e-doc.docx');
    await dl.saveAs(file);
    // Read the downloaded file back with the app's own .docx reader and check what survived.
    const back = await page.evaluate(async (b64) => {
      const m = await import('/src/editor/richText.js');
      const html = await m.docxToHtml(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
      const d = new DOMParser().parseFromString(html, 'text/html');
      return {
        heading: [...d.querySelectorAll('h1')].some((h) => h.textContent === 'E2E Heading'),
        '18pt text': !!d.querySelector('[style*="font-size: 18pt"]'),
        'nested list': [...d.querySelectorAll('ul > li > ul > li')].some((li) => li.textContent === 'Two'),
        table: d.querySelectorAll('table tr').length === 2,
        'landscape page': d.querySelector('.wd-doc')?.dataset.orient === 'landscape',
      };
    }, fs.readFileSync(file).toString('base64'));
    for (const [what, ok] of Object.entries(back)) expect(ok, `the downloaded .docx lost the ${what}`);
    await page.keyboard.press('Escape');
  });
  await test('a11y: document editor', async () => {
    await openDoc();
    await page.locator('.preview-bar').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.wd-editable').waitFor({ timeout: 10000 });
    await axeCheck(page, 'document editor', { include: '.wd-editor' });
    await page.getByRole('button', { name: 'Cancel editing' }).click();
  });

  // ---------------- spreadsheet editor ----------------
  const openSheet = async (name = 'Sprint Timeline.xlsx') => {
    await page.goto(`${BASE}/folders`);
    await page.getByText('Projects', { exact: true }).first().dblclick();
    await page.getByText('Client Portal', { exact: true }).first().dblclick();
    await page.getByText(name, { exact: true }).first().dblclick();
    await page.locator('.preview-overlay .sx-editor-root').first().waitFor({ timeout: 10000 });
  };
  await test('spreadsheet editor: formulas, formats, fill, paste, insert row, sheets, save, .xlsx round trip', async () => {
    await openSheet();
    await page.locator('.preview-bar').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.sx-ribbon').waitFor({ timeout: 10000 });
    const cellText = async (r, c) => { const l = page.locator(`.sx-pane-main .sx-cell[data-r="${r}"][data-c="${c}"]`).first(); return (await l.count()) ? (await l.innerText()).trim() : ''; };
    const nb = page.getByRole('textbox', { name: 'Name Box' });
    // Wait until the grid has focus on that cell (not a fixed sleep), so the next keystrokes can't land in the Name Box.
    const go = async (ref) => {
      await nb.fill(ref); await nb.press('Enter');
      await page.waitForFunction((r) => { const a = document.activeElement; return a?.classList.contains('sx-sink') && new RegExp(`^Cell ${r.split(':')[0]}(:|$)`, 'i').test(a.getAttribute('aria-label') || ''); }, ref, { timeout: 5000 });
    };
    const bar = () => page.getByRole('textbox', { name: 'Formula Bar' }).inputValue();
    const type = async (ref, v) => { await go(ref); await page.keyboard.type(v); await page.keyboard.press('Enter'); };
    await type('J2', '=sum(b2:g2)');
    await go('J2');
    expect(await bar() === '=SUM(B2:G2)', `formula not tidied: ${await bar()}`);
    expect(await cellText(1, 9) === await cellText(1, 7), `SUM ${await cellText(1, 9)} ≠ Total ${await cellText(1, 7)}`);
    await page.keyboard.press('Control+b');
    await page.getByRole('button', { name: 'Accounting Number Format' }).click();
    expect(/\$/.test(await cellText(1, 9)), `accounting format not shown: ${await cellText(1, 9)}`);
    await type('J4', '12%'); await type('J5', '11/28/2026');
    expect(await cellText(3, 9) === '12%' && await cellText(4, 9) === '11/28/2026', 'typed % / date not recognised');
    await type('K12', '1'); await type('K13', '2');
    await go('K12:K13');
    await page.locator('.sx-pane-main .sx-sel').waitFor({ timeout: 3000 }); // the Name Box selects on the next tick
    await page.waitForTimeout(100);
    const hb = await page.locator('.sx-pane-main .sx-fill').boundingBox();
    const tb = await page.locator('.sx-pane-main .sx-cell[data-r="15"][data-c="10"]').boundingBox();
    await page.mouse.move(hb.x + 3, hb.y + 3); await page.mouse.down();
    await page.mouse.move(hb.x + 3, tb.y + tb.height / 2, { steps: 8 }); await page.mouse.up();
    expect(await cellText(15, 10) === '5', `fill handle gave ${await cellText(15, 10)}`);
    await go('J2'); await page.keyboard.press('Control+c'); await go('L2'); await page.keyboard.press('Control+v');
    await go('L2');
    expect(await bar() === '=SUM(D2:I2)', `pasted formula didn't shift: ${await bar()}`);
    await go('A2');
    await page.locator('[data-menu="ins"] .wd-drop-btn').click();
    await page.getByRole('menuitem', { name: 'Insert Sheet Rows' }).click();
    await go('J3');
    expect(await bar() === '=SUM(B3:G3)', `insert row broke the reference: ${await bar()}`);
    await page.keyboard.press('Control+z');
    await page.getByRole('button', { name: 'New sheet' }).click();
    await type('A1', '=Sheet1!H2*2');
    expect(/^-?[\d,]+$/.test(await cellText(0, 0)), `cross-sheet formula gave ${await cellText(0, 0)}`);
    await page.locator('.sx-tab').first().click();
    await shot(page, '06-sheet-editor.png');
    await page.locator('.sx-sink').focus();
    await page.keyboard.press('Control+s');
    // Saving keeps the editor open (like Office): wait for the save, then leave with Cancel (nothing unsaved now).
    await page.getByText(/Saved as version/).first().waitFor({ timeout: 8000 });
    await page.getByRole('button', { name: 'Cancel editing' }).click();
    await page.locator('.sx-ribbon').waitFor({ state: 'detached', timeout: 5000 });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.preview-bar').getByRole('button', { name: 'Download', exact: true }).click()]);
    const file = path.join(OUT, 'e2e-sheet.xlsx');
    await dl.saveAs(file);
    const back = await page.evaluate(async (b64) => {
      const m = await import('/src/sheet/workbook.js');
      const b = await m.xlsxToBook(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
      return { formula: b.sheets[0].data[1][9], fmt: b.sheets[0].fmt['1,9'] || {}, sheets: b.sheets.length, other: b.sheets[1]?.data[0][0] };
    }, fs.readFileSync(file).toString('base64'));
    expect(back.formula === '=SUM(B2:G2)', `downloaded .xlsx lost the formula (${back.formula})`);
    expect(back.fmt.b && back.fmt.nf === 'accounting', 'downloaded .xlsx lost the formatting');
    expect(back.sheets === 2 && back.other === '=Sheet1!H2*2', 'downloaded .xlsx lost the second sheet');
    await page.keyboard.press('Escape');
  });
  // ---------------- presentation editor ----------------
  const openDeck = async () => {
    await page.goto(`${BASE}/folders`);
    await page.getByText('Reports', { exact: true }).first().dblclick();
    await page.getByText('Board Deck Q3.pptx', { exact: true }).first().dblclick();
    await page.locator('.preview-overlay .pp-root').first().waitFor({ timeout: 10000 });
  };
  await test('presentation editor: text, shapes, move/resize, new slide, theme, transition, show, save, .pptx round trip', async () => {
    await openDeck();
    await page.locator('.preview-bar').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.pp-ribbon').waitFor({ timeout: 10000 });
    const slideText = () => page.locator('.pp-canvas-slide').innerText();
    const title = page.locator('.pp-canvas-slide .pp-shape').first();
    await title.click(); await title.click();
    await page.locator('.pp-editing').waitFor({ timeout: 3000 });
    await page.keyboard.press('Control+a'); await page.keyboard.type('E2E Deck Title'); await page.keyboard.press('Escape');
    expect((await slideText()).includes('E2E Deck Title'), 'editing the title text did not stick');
    await page.keyboard.press('Control+b');
    expect(Number(await title.locator('.pp-text').evaluate((e) => getComputedStyle(e).fontWeight)) >= 700, 'Ctrl+B did not bold the selected shape');
    const count = await page.locator('.pp-canvas-slide .pp-shape').count();
    await page.locator('[data-menu="shapes"] .wd-drop-btn').click();
    await page.getByRole('button', { name: 'Oval', exact: true }).click();
    const sb = await page.locator('.pp-canvas-slide').boundingBox();
    await page.mouse.move(sb.x + sb.width * 0.7, sb.y + sb.height * 0.6); await page.mouse.down();
    await page.mouse.move(sb.x + sb.width * 0.85, sb.y + sb.height * 0.8, { steps: 6 }); await page.mouse.up();
    expect(await page.locator('.pp-canvas-slide .pp-shape').count() === count + 1, 'drawing an oval did not add a shape');
    const box = () => page.evaluate(() => { const el = document.querySelector('.pp-sel'); return { l: parseFloat(el.style.left), w: parseFloat(el.style.width) }; });
    const b0 = await box();
    const hb = await page.locator('.pp-h.h-se').boundingBox();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down();
    await page.mouse.move(hb.x + 60, hb.y + 30, { steps: 6 }); await page.mouse.up();
    const b1 = await box();
    expect(b1.w > b0.w + 40 && b1.w < b0.w + 120 && Math.abs(b1.l - b0.l) < 2, `corner resize gave ${b0.w} → ${b1.w}`);
    await page.keyboard.type('Hi'); await page.keyboard.press('Escape');
    expect((await slideText()).includes('Hi'), 'typing on a selected shape did not add text');
    await page.locator('.pp-canvas').focus();
    await page.keyboard.press('Control+m');
    await page.locator('.pp-prompt').first().click();
    await page.keyboard.type('E2E Next'); await page.keyboard.press('Escape');
    await page.locator('.pp-prompt').first().click();
    await page.keyboard.type('One'); await page.keyboard.press('Enter'); await page.keyboard.type('Two'); await page.keyboard.press('Escape');
    expect(await page.locator('.pp-canvas-slide li').count() >= 2, 'the body placeholder did not make bullets');
    await page.getByRole('textbox', { name: 'Speaker notes' }).fill('E2E notes');
    await page.locator('.pp-canvas').click({ position: { x: 4, y: 4 } });
    await page.getByRole('tab', { name: 'Design' }).click();
    await page.getByRole('button', { name: 'Midnight', exact: true }).click();
    await page.getByRole('tab', { name: 'Transitions' }).click();
    await page.locator('.pp-transition', { hasText: 'Fade' }).click();
    await shot(page, '07-slide-editor.png');
    await page.locator('.pp-canvas').focus();
    await page.keyboard.press('F5');
    await page.locator('.pp-show').waitFor({ timeout: 4000 });
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    await page.locator('.pp-show').waitFor({ state: 'detached', timeout: 4000 });
    await page.locator('.pp-canvas').focus();
    await page.keyboard.press('Control+s');
    // Saving keeps the editor open (like Office): wait for the save, then leave with Cancel (nothing unsaved now).
    await page.getByText(/Saved as version/).first().waitFor({ timeout: 8000 });
    await page.getByRole('button', { name: 'Cancel editing' }).click();
    await page.locator('.pp-ribbon').waitFor({ state: 'detached', timeout: 5000 });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.preview-bar').getByRole('button', { name: 'Download', exact: true }).click()]);
    const file = path.join(OUT, 'e2e-deck.pptx');
    await dl.saveAs(file);
    const back = await page.evaluate(async (b64) => {
      const m = await import('/src/slides/deck.js');
      const d = await m.pptxToDeck(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
      return { n: d.slides.length, text: m.deckToSlides(d).map((s) => `${s.title} ${s.body}`).join(' | '), oval: d.slides[0].shapes.some((s) => s.geom === 'ellipse'), tr: d.slides[1].transition.type, bg: d.slides[0].bg || Object.values(d.layers || {}).map((l) => l?.bg).find(Boolean) || d.master?.bg || null }; // the theme background lives on the master/layout
    }, fs.readFileSync(file).toString('base64'));
    expect(back.n === 5, `downloaded .pptx has ${back.n} slides`);
    expect(back.text.includes('E2E Deck Title') && back.text.includes('E2E Next') && back.text.includes('One'), `downloaded .pptx lost text: ${back.text.slice(0, 200)}`);
    expect(back.oval && back.tr === 'fade' && back.bg === '#111827', `downloaded .pptx lost the oval, transition or theme (${JSON.stringify(back)})`);
    await page.keyboard.press('Escape');
  });
  await test('a11y: presentation editor', async () => {
    await openDeck();
    await page.locator('.preview-bar').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.pp-ribbon').waitFor({ timeout: 10000 });
    await axeCheck(page, 'presentation editor', { include: '.pp-root' });
    await page.getByRole('button', { name: 'Cancel editing' }).click();
  });
  await test('presentation tabs: header & footer, draw, background, comments, presenter view, outline', async () => {
    await openDeck();
    await page.locator('.preview-bar').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.pp-ribbon').waitFor({ timeout: 10000 });
    const tabs = await page.locator('.wd-tablist [role=tab]').allTextContents();
    expect(tabs.join(',') === 'Home,Insert,Draw,Design,Transitions,Animations,Slide Show,Record,Review,View', `ribbon tabs are ${tabs.join(', ')}`);
    const tab = (n) => page.locator('.wd-tablist').getByRole('tab', { name: n, exact: true }).click();
    const rib = page.locator('.pp-ribbon');
    await page.locator('.pp-rail-item').nth(1).click();
    await tab('Insert');
    await rib.getByRole('button', { name: 'Header & Footer' }).click();
    await page.getByRole('dialog', { name: 'Header and Footer' }).getByLabel('Slide number').check();
    await page.getByRole('button', { name: 'Apply to All' }).click();
    expect(await page.locator('.pp-canvas-slide [data-id="hf-num"]').innerText() === '2', 'no slide number on slide 2');
    await tab('Draw');
    await rib.getByRole('button', { name: /^Pen: / }).first().click();
    const box = await page.locator('.pp-canvas-slide').boundingBox();
    await page.mouse.move(box.x + 80, box.y + 80); await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 140, { steps: 8 }); await page.mouse.up();
    expect(await page.locator('.pp-canvas-slide svg path[stroke-linecap="round"]').count() >= 1, 'drawing with the pen left no ink');
    await rib.getByRole('button', { name: 'Select', exact: true }).click();
    await tab('Design');
    await rib.getByRole('button', { name: 'Format Background' }).click();
    await page.getByLabel('Gradient fill').check();
    expect((await page.locator('.pp-canvas-slide .pp-slide-view').evaluate((e) => getComputedStyle(e).backgroundImage)).includes('gradient'), 'gradient background not applied');
    await tab('Review');
    await rib.getByRole('button', { name: 'New Comment' }).click();
    await page.locator('aside[aria-label="Comments"]').getByLabel('New comment').fill('E2E comment');
    await page.getByRole('button', { name: 'Post' }).click();
    expect(await page.locator('.pp-cm-marker').count() === 1, 'no comment marker on the slide');
    await axeCheck(page, 'review tab and comments pane', { include: '.pp-root' });
    await tab('View');
    await rib.getByRole('button', { name: 'Outline View' }).click();
    expect(await page.locator('.pp-outline-title').count() >= 2, 'outline view shows no slide titles');
    await rib.getByRole('button', { name: 'Normal' }).click();
    await tab('Slide Show');
    await rib.getByRole('button', { name: 'Presenter View' }).click();
    await page.locator('.pp-presenter').waitFor({ timeout: 5000 });
    expect(await page.locator('.pp-pv-notes').count() === 1, 'presenter view has no notes area');
    await page.keyboard.press('Escape');
    await page.locator('.pp-presenter').waitFor({ state: 'detached', timeout: 5000 });
    await page.getByRole('button', { name: 'Cancel editing' }).click();
    const discard = page.getByRole('button', { name: /Discard/ });
    if (await discard.count()) await discard.first().click();
  });
  await test('presentation Shape Format: contextual tab, effects, group, Format pane', async () => {
    await openDeck();
    await page.locator('.preview-bar').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.pp-ribbon').waitFor({ timeout: 10000 });
    const ctxTab = (n) => page.locator('.wd-tablist').getByRole('tab', { name: n, exact: true });
    expect(await ctxTab('Shape Format').count() === 0, 'Shape Format shows with nothing selected');
    await page.locator('.pp-canvas-slide .pp-shape[data-id]:not([data-id^="deco"])').first().click();
    await ctxTab('Shape Format').click();
    const rib = page.locator('.pp-ribbon');
    await rib.getByRole('button', { name: 'Shape Effects' }).click();
    await page.getByRole('button', { name: /Glow 8 point/ }).first().click();
    expect((await page.locator('.pp-canvas-slide .pp-shape[data-id]:not([data-id^="deco"])').first().evaluate((e) => getComputedStyle(e).filter)).includes('drop-shadow'), 'glow not applied');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Control+g');
    await rib.getByRole('button', { name: 'Selection Pane' }).click();
    expect(await page.locator('.pp-sel-item small', { hasText: 'group' }).count() >= 2, 'Ctrl+G did not group the objects');
    await page.locator('.pp-ribbon .wd-launcher[aria-label="Format Shape"]').click();
    expect(await page.locator('aside[aria-label="Format Shape"]').count() === 1, 'Format Shape pane did not open');
    await axeCheck(page, 'Shape Format tab and Format pane', { include: '.pp-root' });
    await page.getByRole('button', { name: 'Cancel editing' }).click();
    const discard = page.getByRole('button', { name: /Discard/ });
    if (await discard.count()) await discard.first().click();
  });
  await test('presentation tables, charts, Slide Master, Morph, Record tab', async () => {
    await openDeck();
    await page.locator('.preview-bar').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.pp-ribbon').waitFor({ timeout: 10000 });
    const tab = (n) => page.locator('.wd-tablist').getByRole('tab', { name: n, exact: true });
    const rib = page.locator('.pp-ribbon');
    await page.locator('.pp-rail-item').nth(1).click();
    await tab('Insert').click();
    await rib.getByRole('button', { name: 'Table', exact: true }).click();
    await page.getByRole('button', { name: '3 by 2 table' }).click();
    await tab('Layout').click();
    await page.locator('.pp-canvas-slide table td, .pp-canvas-slide table th').first().dblclick();
    await rib.getByRole('button', { name: 'Insert Below' }).click();
    expect(await page.locator('.pp-editing table').evaluate((t) => t.rows.length) === 3, 'Insert Below did not add a table row');
    await page.keyboard.press('Escape');
    await tab('Insert').click();
    await rib.getByRole('button', { name: 'Chart', exact: true }).click();
    await page.getByRole('dialog', { name: 'Insert Chart' }).getByRole('button', { name: 'Insert' }).click();
    expect(await tab('Chart Design').count() === 1 && await page.locator('.pp-canvas-slide .pp-chart svg').count() === 1, 'chart is not live/editable');
    await axeCheck(page, 'Chart Design tab', { include: '.pp-root' });
    await tab('View').click();
    await rib.getByRole('button', { name: 'Slide Master' }).click();
    expect(await tab('Slide Master').count() === 1, 'Slide Master view did not open');
    await tab('Slide Master').click();
    await rib.getByRole('button', { name: 'Close Master View' }).click();
    await tab('Transitions').click();
    await page.locator('.pp-transition', { hasText: 'Morph' }).click();
    expect(await page.locator('.pp-transition.on', { hasText: 'Morph' }).count() === 1, 'Morph transition not set');
    expect(await tab('Record').count() === 1, 'no Record tab');
    await page.getByRole('button', { name: 'Cancel editing' }).click();
    const discard = page.getByRole('button', { name: /Discard/ });
    if (await discard.count()) await discard.first().click();
  });
  await test('presentation animations: effect, pane, timing, slide show steps, .pptx round trip', async () => {
    await openDeck();
    await page.locator('.preview-bar').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.pp-ribbon').waitFor({ timeout: 10000 });
    await page.locator('.wd-tablist').getByRole('tab', { name: 'Animations' }).click();
    const title = page.locator('.pp-canvas-slide .pp-shape[data-id]:not([data-id^="deco"])').first(); // not the theme's decorations
    const id = await title.getAttribute('data-id');
    await title.click();
    await page.locator('.pp-ribbon').getByRole('button', { name: /Fly In/ }).first().click();
    expect(await page.locator('.pp-canvas .pp-anim-on').waitFor({ timeout: 1500 }).then(() => true, () => false), 'choosing an effect did not preview it');
    await page.locator('.pp-ribbon').getByRole('button', { name: 'Animation Pane' }).click();
    expect(await page.locator('.pp-anim-item').count() === 1, 'the Animation Pane does not list the animation');
    await page.locator('.pp-ribbon select[aria-label="Start"]').selectOption('click');
    await page.locator('.pp-ribbon input[aria-label="Duration: in seconds"]').fill('0.25');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    expect(await page.locator('.pp-anim-badge').count() === 1, 'no animation number beside the object');
    await axeCheck(page, 'animations tab and pane', { include: '.pp-root' });
    // In the show the title waits off-slide for the click, then flies in.
    await page.locator('.wd-tabs-right').getByRole('button', { name: 'Start Slide Show' }).click();
    await page.locator('.pp-show').waitFor();
    await page.waitForTimeout(400);
    const where = () => page.evaluate((i) => getComputedStyle(document.querySelector(`.pp-show .pp-anim-on [data-id="${i}"]`)).translate, id);
    expect((await where()) !== 'none' && (await where()) !== '0px', `the title was on the slide before the click (${await where()})`);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(700);
    expect(['none', '0px', '0px 0px'].includes(await where()), `the title did not fly in on the click (${await where()})`);
    await page.keyboard.press('Escape');
    const back = await page.evaluate(async () => {
      const m = await import('/src/slides/deck.js');
      const d = { slides: [{ shapes: [{ id: 'a', kind: 'shape', geom: 'rect', x: 10, y: 10, w: 100, h: 50, html: '<p>A</p>' }], anims: [{ shapeId: 'a', cls: 'entr', effect: 'wipe', dir: 'left', start: 'click', dur: 0.75, delay: 0.5 }] }] };
      const r = await m.pptxToDeck(m.deckToPptx(d));
      return r.slides[0].anims[0];
    });
    expect(back && back.effect === 'wipe' && back.dir === 'left' && back.dur === 0.75 && back.delay === 0.5, `.pptx lost the animation (${JSON.stringify(back)})`);
    await page.getByRole('button', { name: 'Cancel editing' }).click();
    const discard = page.getByRole('button', { name: /Discard/ });
    if (await discard.count()) await discard.first().click();
  });
  await test('a11y: spreadsheet editor', async () => {
    await openSheet();
    await page.locator('.preview-bar').getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('.sx-ribbon').waitFor({ timeout: 10000 });
    await axeCheck(page, 'spreadsheet editor', { include: '.sx-editor-root' });
    await page.getByRole('button', { name: 'Cancel editing' }).click();
  });

  await test('signature request opens and the signing page renders the PDF', async () => {
    await page.goto(`${BASE}/signatures`);
    await page.getByRole('button', { name: /Sign now/ }).first().click();
    await page.locator('.pdf-page canvas, canvas').first().waitFor({ timeout: 20000 });
    await shot(page, '05-signing.png');
    await page.keyboard.press('Escape');
  });

  // ---------------- accessibility (axe-core) ----------------
  await test('a11y: My Folders', async () => {
    await page.goto(`${BASE}/folders`);
    await page.locator('main').getByText('Company Overview.pptx', { exact: true }).first().waitFor({ timeout: 10000 });
    await axeCheck(page, 'my-folders');
  });
  await test('a11y: Share dialog open', async () => {
    await page.goto(`${BASE}/folders`);
    await openShare(page, 'Company Overview.pptx');
    await axeCheck(page, 'share-dialog', { include: '.modal' });
    await page.keyboard.press('Escape');
  });
  await test('a11y: Settings', async () => {
    await page.goto(`${BASE}/settings`);
    await page.getByText('Settings').first().waitFor({ timeout: 10000 });
    await axeCheck(page, 'settings');
  });
  await test('a11y: Admin branding', async () => {
    await page.goto(`${BASE}/admin/branding`);
    await page.getByRole('button', { name: 'Preview' }).first().waitFor({ timeout: 10000 });
    await axeCheck(page, 'admin-branding');
  });
  await test('a11y: public link page (as a guest)', async () => {
    const linked = ITEMS.find((i) => i.name === 'Company Overview.pptx');
    expect(linked, 'sample file "Company Overview.pptx" not found');
    await page.goto(`${BASE}/link/${linked.id}?as=guest`);
    await page.locator('body *').first().waitFor({ timeout: 10000 });
    await page.waitForTimeout(800);
    await shot(page, '08-public-link.png');
    await axeCheck(page, 'public-link');
  });
  await ctx.close();

  // ---------------- crash screens (a module is swapped for one that throws while rendering) ----------------
  await test('crash: a failing screen shows the error screen and the app frame stays', async () => {
    const c = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    const p = await c.newPage(); watch(p, 'crash');
    await crashModule(c, '/src/views/SettingsView.jsx');
    await signIn(p);
    await p.goto(`${BASE}/settings`);
    await p.getByText('Something went wrong on this screen').waitFor({ timeout: 10000 });
    expect(await p.locator('.sidebar, nav').count(), 'sidebar disappeared');
    await shot(p, '09-crash-screen.png');
    await p.getByRole('button', { name: 'Go to My Folders' }).click();
    await p.waitForURL(/\/folders/, { timeout: 8000 });
    await p.locator('main').getByText('Company Overview.pptx', { exact: true }).first().waitFor({ timeout: 10000 });
    expect(!(await p.getByText('Something went wrong on this screen').count()), 'error screen still shown after leaving');
    await c.close();
  });
  await test('crash: a failing dialog becomes a small error dialog with Close', async () => {
    const c = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    const p = await c.newPage(); watch(p, 'crash');
    await crashModule(c, '/src/components/dialogs/ShareDialog.jsx');
    await signIn(p);
    await openContextMenuFor(p, 'Company Overview.pptx');
    await p.locator('.context-menu').getByText('Share', { exact: true }).click();
    const modal = p.locator('.modal').filter({ hasText: 'Something went wrong' });
    await modal.waitFor({ timeout: 10000 });
    await shot(p, '10-crash-dialog.png');
    await modal.getByRole('button', { name: 'Close', exact: true }).last().click();
    await modal.waitFor({ state: 'hidden', timeout: 5000 });
    await p.locator('main').getByText('Company Overview.pptx', { exact: true }).first().waitFor({ timeout: 5000 });
    await c.close();
  });
  await test('crash: a failing preview offers Close preview', async () => {
    const c = await browser.newContext({ viewport: { width: 1366, height: 860 } });
    const p = await c.newPage(); watch(p, 'crash');
    await crashModule(c, '/src/components/preview/FilePreview.jsx');
    await signIn(p);
    // Opened from the URL (one history entry), so closing must drop ?preview= rather than step back.
    await p.goto(`${BASE}/folders?preview=${ITEMS.find((i) => i.name === 'Company Overview.pptx').id}`);
    await p.getByText('This file couldn’t be shown').waitFor({ timeout: 10000 });
    expect(await p.locator('.sidebar, nav').count(), 'the app behind the preview disappeared');
    await shot(p, '11-crash-preview.png');
    await p.getByRole('button', { name: 'Close preview' }).click();
    await p.getByText('This file couldn’t be shown').waitFor({ state: 'hidden', timeout: 5000 });
    expect(!/[?&]preview=/.test(p.url()), `preview still in the URL: ${p.url()}`);
    await c.close();
  });

  // ---------------- phone ----------------
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const mp = await m.newPage(); watch(mp, 'phone');
  await test('phone: no sideways scrolling on main screens', async () => {
    await signIn(mp);
    for (const url of ['/folders', '/team-folders', '/signatures', '/admin/branding', '/admin/guests', '/settings']) {
      await mp.goto(BASE + url); await mp.waitForTimeout(700);
      const over = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 2) { await shot(mp, `phone-overflow${url.replace(/\//g, '_')}.png`); throw new Error(`${url} is ${over}px wider than the screen`); }
    }
  });
  await test('a11y: phone-width My Folders', async () => {
    await mp.goto(`${BASE}/folders`);
    const rows = mp.locator('.file-row:not(.file-head), .file-card, .folder-tile, .login-submit').locator('visible=true').first();
    await rows.waitFor({ timeout: 15000 });
    if (await mp.locator('.login-submit').count()) await signIn(mp); // when run on its own
    await mp.locator('.file-row:not(.file-head), .file-card, .folder-tile').locator('visible=true').first().waitFor({ timeout: 10000 });
    await mp.waitForTimeout(500);
    await axeCheck(mp, 'phone-my-folders');
  });
  await test('phone: "New" menu fits on screen', async () => {
    await mp.goto(`${BASE}/folders`);
    await mp.getByRole('button', { name: /^New$/ }).first().click();
    const box = await mp.locator('.popover').first().boundingBox();
    await shot(mp, '06-phone-new-menu.png');
    expect(box && box.x >= 0 && box.x + box.width <= 391, `menu at x=${box?.x} w=${box?.width}`);
    await mp.keyboard.press('Escape');
  });
  await test('phone: tapping a folder in grid view opens it', async () => {
    await mp.goto(`${BASE}/folders`);
    const grid = mp.getByRole('radio', { name: /grid/i });
    if (await grid.count()) await grid.first().tap().catch(() => grid.first().click());
    await mp.waitForTimeout(400);
    await mp.getByText('Projects', { exact: true }).locator('visible=true').first().tap();
    await mp.waitForURL(/\/folders\/.+/, { timeout: 6000 });
  });
  await test('phone: PDF preview renders pages (not a blank iframe)', async () => {
    await mp.goto(`${BASE}/folders`);
    await mp.getByText('Reports', { exact: true }).locator('visible=true').first().tap();
    await mp.waitForURL(/\/folders\/.+/, { timeout: 6000 });
    await mp.getByText('Q3 Business Review.pdf', { exact: true }).locator('visible=true').first().tap();
    // Sample PDFs render as text pages, uploaded ones on canvas; either way nothing may be cut off or blank.
    await mp.locator('canvas, .paper').first().waitFor({ timeout: 20000 });
    await shot(mp, '07-phone-pdf.png');
    const box = await mp.locator('canvas, .paper').first().boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 391, `page is cut off (x=${box?.x}, w=${box?.width})`);
    const iframes = await mp.locator('iframe').count();
    expect(!iframes, `${iframes} iframe(s) used for the PDF on a phone`);
  });
  await m.close();
} finally {
  await browser.close();
}

/* ---------------- report ---------------- */
for (const r of results) console.log(`${r[0]}  ${r[1]}  (${r[2]}ms)${r[3] ? `\n      → ${r[3]}` : ''}`);
if (a11yNotes.length) {
  console.log(`\naxe moderate/minor findings (not failures):`);
  [...new Set(a11yNotes)].forEach((n) => console.log('  ' + n));
}
const uniq = [...new Set(errors)];
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed · ${uniq.length} browser error(s)`);
uniq.slice(0, 25).forEach((e) => console.log('  ' + e));
console.log(`screenshots: ${OUT}`);
process.exit(failed ? 1 : 0);
