// Batch C4 (audit 4, low): Drive and Admin console (D6–D18).
import { describe, it, expect, afterAll } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const { AUDIT_WORDS, auditDetails } = await import('../../src/utils/productivity.js');
const { csvBlob, toCsv } = await import('../../src/utils/csv.js');
const { auditDayRange } = await import('../../src/views/AdminView.jsx');
const { sessionsFilter } = await import('../../src/views/AdminSecurity.jsx');
const { rangeFrom } = await import('../../src/components/files/FileBrowser.jsx');
const { uploadGrowth } = await import('../../src/store/UploadContext.jsx');
const { teamActivityEntries } = await import('../../src/components/dialogs/TeamDialogs.jsx');
const { ownerOptions } = await import('../../src/views/SearchView.jsx');
const { RadioGroup, radioStep } = await import('../../src/components/common/index.jsx');
const { personalQuota } = await import('../../src/views/StorageAnalytics.jsx');
const { setTimeZone } = await import('../../src/utils/format.js');
const { canSee } = await import('../../src/store/selectors.js');
const { setLanguage, t: tr } = await import('../../src/i18n/core.js');
const { mockState } = await import('./helpers.jsx');

const ROOT = join(__dirname, '../..');
const SRC = join(ROOT, 'src');
const source = (p) => readFileSync(join(SRC, p), 'utf8');
afterAll(() => { setTimeZone(null); return setLanguage('en'); });

// ---- D6: every literal audit action has Spanish and Filipino ----
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
  ? (['node_modules', 'test', 'i18n'].includes(e.name) ? [] : walk(join(d, e.name)))
  : /\.(jsx?|mjs)$/.test(e.name) ? [join(d, e.name)] : []));

/** The arguments of the call whose "(" is at `open`, as source text (strings, nesting and comments skipped). */
function callArgs(code, open) {
  const args = []; let depth = 0; let start = open + 1;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === "'" || c === '"' || c === '`') { // skip a string (template ${…} holds no top-level commas we need)
      for (i++; i < code.length && code[i] !== c; i++) if (code[i] === '\\') i++;
      continue;
    }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) { depth--; if (depth === 0) { args.push(code.slice(start, i)); return args; } }
    else if (c === ',' && depth === 1) { args.push(code.slice(start, i)); start = i + 1; }
  }
  return args;
}
const literals = (arg = '') => [...arg.matchAll(/'([A-Z][^'\\]*)'/g)].map((m) => m[1]);

function loggedActions() {
  const found = new Map(); // action -> where
  const add = (list, f) => list.forEach((a) => found.set(a, relative(ROOT, f)));
  const files = [...walk(SRC), ...walk(join(ROOT, 'server/lib')), join(ROOT, 'server/app.js')];
  for (const f of files) {
    const code = readFileSync(f, 'utf8');
    const server = !f.startsWith(SRC);
    for (const m of code.matchAll(/(?<![\w.])(log|logEvent|audit)\(/g)) {
      const [name] = [m[1]];
      if (server ? name !== 'audit' : name === 'audit') continue; // the server's audit(); the store's log() / logEvent()
      const args = callArgs(code, m.index + name.length);
      add(literals(name === 'logEvent' ? args[0] : args[1]), f);
    }
    for (const m of code.matchAll(/\.logEvent\(/g)) add(literals(callArgs(code, m.index + 9)[0]), f);
    for (const m of code.matchAll(/record\('audit',\s*\{[^\n]*?action: '([^']+)'/g)) add([m[1]], f);
  }
  return found;
}

describe('D6: audit log actions and details in Spanish and Filipino', () => {
  const actions = loggedActions();
  it('finds the logged actions (store, browser events and server)', () => {
    expect(actions.size).toBeGreaterThan(100);
    for (const a of ['Folder created', 'Created from template', 'Sign-in failed', 'Workspace restored from backup', 'Files transferred', 'Backup made', 'File uploaded']) expect(actions.has(a), a).toBe(true);
  });
  it('every one has an entry in both catalogs', () => {
    const missing = [...actions].filter(([a]) => !es[a] || !fil[a]).map(([a, f]) => `${a} (${f})`);
    expect(missing).toEqual([]);
  });
  it('the Audit log shows actions translated (pill and filter) and keeps the English value for filtering', () => {
    const code = source('views/AdminView.jsx');
    expect(code).toMatch(/<option key=\{a\} value=\{a\}>\{auditAction\(t, a\)\}<\/option>/);
    expect(code).toMatch(/audit-action">\{auditAction\(t, a\.action\)\}/); // t() with a clearer label for a few (audit 5 U10)
  });
  it('fixed details ("Moved to trash", "Wrong two-factor code"…) are translated too', async () => {
    for (const w of AUDIT_WORDS) { expect(es[w], w).toBeTruthy(); expect(fil[w], w).toBeTruthy(); }
    await setLanguage('es');
    expect(auditDetails(tr, 'Moved to trash')).toBe('Movido a la papelera');
    expect(auditDetails(tr, 'With an emailed link · signed out everywhere')).toBe('Con un enlace enviado por correo · sesión cerrada en todas partes');
    await setLanguage('en');
    expect(auditDetails(tr, 'Moved to trash')).toBe('Moved to trash');
  });
});

describe('D7: Audit log dates in the Settings time zone', () => {
  it('From / To are whole days in the Settings zone, not the browser’s', () => {
    setTimeZone('Asia/Manila'); // UTC+8, no daylight saving
    const [from, to] = auditDayRange('2026-12-14', '2026-12-14');
    expect(from).toBe(Date.UTC(2026, 11, 13, 16, 0, 0));
    expect(to).toBe(Date.UTC(2026, 11, 14, 15, 59, 59, 999));
    const shownDec14 = Date.UTC(2026, 11, 13, 23, 30); // 7:30 AM Dec 14 in Manila
    expect(shownDec14 >= from && shownDec14 <= to).toBe(true);
    setTimeZone(null);
  });
  it('empty fields don’t limit', () => {
    expect(auditDayRange('', '')).toEqual([-Infinity, Infinity]);
  });
  it('no browser-local midnight left in the filter', () => {
    expect(source('views/AdminView.jsx')).not.toMatch(/T00:00:00/);
  });
});

describe('D8: CSV exports open in Excel with accents intact', () => {
  it('csvBlob starts with a UTF-8 byte-order mark', async () => {
    const b = csvBlob(toCsv([['Name'], ['José Peña']]));
    expect(b.type).toBe('text/csv;charset=utf-8');
    const bytes = new Uint8Array(await b.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toContain('José Peña'); // (the decoder drops the mark)
  });
  it('the Audit log, External collaborators and Users exports use it', () => {
    expect(source('views/AdminView.jsx').match(/csvBlob\(/g).length).toBeGreaterThanOrEqual(2);
    expect(source('sharing/GuestsTab.jsx')).toMatch(/csvBlob\(guestsCsv\(state, list\)\)/);
    expect(source('views/AdminView.jsx')).not.toMatch(/type: 'text\/csv' \}/);
  });
});

describe('D9: Sessions filter after "Sign out everywhere"', () => {
  const live = [{ userId: 'u1' }, { userId: 'u3' }];
  it('a picked person with no live sessions left falls back to everyone', () => {
    expect(sessionsFilter('u2', live)).toBe('all');
    expect(sessionsFilter('u3', live)).toBe('u3');
    expect(sessionsFilter('all', live)).toBe('all');
  });
});

describe('D10 / D11: Shift selection', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  it('a range runs from the anchor to the row, either way', () => {
    expect(rangeFrom(ids, 'b', 'd')).toEqual({ anchor: 'b', ids: ['b', 'c', 'd'] });
    expect(rangeFrom(ids, 'd', 'b')).toEqual({ anchor: 'd', ids: ['b', 'c', 'd'] });
  });
  it('an anchor hidden by a filter acts as a plain click (the row is selected and becomes the anchor)', () => {
    expect(rangeFrom(ids, 'gone', 'c')).toEqual({ anchor: 'c', ids: ['c'] });
    expect(rangeFrom(ids, 'gone', 'e')).toEqual({ anchor: 'e', ids: ['e'] });
  });
  it('Shift+Down three times then Shift+Up once leaves three selected', () => {
    let anchor = 'a'; let sel;
    for (const to of ['b', 'c', 'd', 'c']) ({ anchor, ids: sel } = rangeFrom(ids, anchor, to));
    expect(sel).toEqual(['a', 'b', 'c']);
  });
  it('Shift+Arrow with no anchor starts from the row it moved from', () => {
    expect(rangeFrom(ids, null, 'c', 'b')).toEqual({ anchor: 'b', ids: ['b', 'c'] });
  });
  it('the browser uses it for clicks, arrows and Home/End, and drops a hidden anchor', () => {
    const code = source('components/files/FileBrowser.jsx');
    expect(code.match(/rangeFrom\(/g).length).toBe(4); // definition + 3 uses
    expect(code).not.toMatch(/new Set\(\[\.\.\.s, next\.id\]\)/);
    expect(code).toMatch(/setAnchor\(\(a\) => \(a && !ids\.has\(a\) \? null : a\)\)/);
  });
});

describe('D12: Replace near the quota', () => {
  const state = { items: { old: { id: 'old', size: 300 } } };
  it('a replacement counts only the growth', () => {
    expect(uploadGrowth(state, { size: 310 }, 'old')).toBe(10);
    expect(uploadGrowth(state, { size: 200 }, 'old')).toBe(0);
    expect(uploadGrowth(state, { size: 310 }, null)).toBe(310);
  });
  it('the upload queue checks the quota with it', () => {
    const code = source('store/UploadContext.jsx');
    expect(code).toMatch(/const grows = uploadGrowth\(stateRef\.current, file, replaceId\)/);
    expect(code).toMatch(/quotaError\(stateRef\.current, space, claimed \+ grows\)/);
  });
});

describe('D13: team folder activity by id', () => {
  const team = { id: 't1', name: 'Design' };
  const state = {
    items: { f1: { id: 'f1', name: 'Notes.txt', space: 't1' }, f2: { id: 'f2', name: 'Notes.txt', space: 'my' } },
    audit: [
      { id: 'a1', action: 'File renamed', target: 'Notes.txt', itemId: 'f2' }, // someone else's Notes.txt
      { id: 'a2', action: 'File shared', target: 'Notes.txt', itemId: 'f1' },
      { id: 'a3', action: 'File deleted', target: '2 items', itemIds: ['f2', 'f1'] },
      { id: 'a4', action: 'Member added', target: 'Design', teamId: 't1' },
      { id: 'a5', action: 'File uploaded', target: 'Notes.txt', teamId: 't9' }, // another team
      { id: 'a6', action: 'File edited', target: 'Notes.txt' }, // old entry, no ids
    ],
  };
  it('a same-named file elsewhere doesn’t show; old entries without ids still match by name', () => {
    expect(teamActivityEntries(state, team).map((a) => a.id)).toEqual(['a2', 'a3', 'a4', 'a6']);
  });
});

describe('D14: search Owner options', () => {
  it('lists other owners of visible items, in one pass', () => {
    const s = mockState();
    // the same people as the old per-user scan
    const slow = s.users.filter((u) => u.id !== s.meId && Object.values(s.items).some((i) => i.ownerId === u.id && canSee(s, i)));
    expect(ownerOptions(s).map((u) => u.id)).toEqual(slow.map((u) => u.id));
    expect(slow.length).toBeGreaterThan(0);
  });
  it('isn’t recomputed on every store change', () => {
    expect(source('views/SearchView.jsx')).toMatch(/useMemo\(\(\) => ownerOptions\(state\), \[state\.items, state\.users, state\.teams, state\.meId\]\)/);
  });
});

describe('D15: Extract here in one go', () => {
  it('creates all folders and files in two changes, not one per entry', () => {
    const code = source('store/useItemActions.jsx');
    const body = code.slice(code.indexOf('const extractZip'), code.indexOf('const copyLink'));
    expect(body).toMatch(/api\.ensureFolderPaths\(paths, folderId, item\.space, \{ silent: true \}\)/);
    expect(body).toMatch(/api\.createFiles\(list\)/);
    expect(body).not.toMatch(/api\.createFile\(|api\.ensureFolderPath\(/);
  });
});

describe('D16: radio groups', () => {
  it('arrows wrap, Home / End jump, other keys do nothing', () => {
    expect(radioStep(0, 3, 'ArrowRight')).toBe(1);
    expect(radioStep(2, 3, 'ArrowDown')).toBe(0);
    expect(radioStep(0, 3, 'ArrowLeft')).toBe(2);
    expect(radioStep(1, 3, 'ArrowUp')).toBe(0);
    expect(radioStep(1, 3, 'Home')).toBe(0);
    expect(radioStep(0, 3, 'End')).toBe(2);
    expect(radioStep(0, 3, 'Enter')).toBe(null);
  });
  it('renders a labelled radiogroup', () => {
    const html = renderToStaticMarkup(<RadioGroup className="seg" label="Priority"><button role="radio" aria-checked="true">Low</button></RadioGroup>);
    expect(html).toMatch(/<div class="seg" role="radiogroup" aria-label="Priority">/);
  });
  it('the listed groups use it, each with a name', () => {
    const uses = {
      'components/dialogs/FileDialogs.jsx': ["label={t('Move or copy')}"],
      'components/dialogs/ProductivityDialogs.jsx': ["label={t('Priority')}", "label={t('Approval rule')}"],
      'dlp/DataProtectionTab.jsx': ["label={t('When sensitive files are shared')}"],
      'views/TeamFoldersView.jsx': ["label={t('Scope')}", "label={t('Layout')}"],
      'views/SearchView.jsx': ["label={t('Location')}"],
    };
    for (const [f, labels] of Object.entries(uses)) {
      const code = source(f);
      expect(code, f).toContain('<RadioGroup className=');
      for (const l of labels) expect(code, `${f} ${l}`).toContain(l);
      expect(code, f).not.toMatch(/<div[^>]*role="radiogroup"/);
    }
    expect(es['Move or copy']).toBeTruthy();
    expect(fil['Move or copy']).toBeTruthy();
  });
});

describe('D17: toasts pushed off the stack', () => {
  it('forget their timers, as a dismissed toast does', () => {
    const code = source('store/UIContext.jsx');
    const evict = code.slice(code.indexOf('while (next.length > 4)'), code.indexOf('return next;'));
    expect(evict).toMatch(/delete timers\.current\[gone\.id\]/);
    expect(evict).toMatch(/delete remaining\.current\[gone\.id\]/);
  });
});

describe('D18: Personal spaces meter', () => {
  it('counts only accounts that can still add files', () => {
    const s = { org: { userQuota: 10 }, users: [{ status: 'active' }, { status: 'invited' }, { status: 'disabled' }, { status: 'disabled' }] };
    expect(personalQuota(s)).toBe(20);
  });
});
