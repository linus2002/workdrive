/**
 * Importing and exporting user accounts from spreadsheets (Admin Console → Users).
 *
 * HR exports rarely look alike: the header may sit below a title block, names may be split across
 * First / Middle / Last / Suffix columns (or written "Dela Cruz, Juan P."), and there are usually many columns
 * we don't need. detectColumns() finds the header row and maps each column to an account field by its header
 * (and, for email, by what the cells contain), and buildRecords() turns the rows into accounts to create or update.
 * Pure functions, no React: covered by tests/unit/user-import.test.js.
 */

/** Fields an imported row can fill. `label` is English source text (translated by the dialog). */
export const IMPORT_FIELDS = [
  { id: 'employeeId', label: 'Employee ID' },
  { id: 'name', label: 'Full name' },
  { id: 'firstName', label: 'First name' },
  { id: 'middleName', label: 'Middle name' },
  { id: 'lastName', label: 'Last name' },
  { id: 'suffix', label: 'Suffix' },
  { id: 'email', label: 'Email' },
  { id: 'role', label: 'Role' },
  { id: 'dept', label: 'Department' },
  { id: 'title', label: 'Job title' },
  { id: 'password', label: 'Temporary password' },
];

// Header words for each field, compared after lower-casing and dropping everything but letters and digits
// ("Employee No." → "employeeno"). Exact matches win over headers that merely contain one of these.
const SYNONYMS = {
  employeeId: ['employeeid', 'employeeno', 'employeenumber', 'employeecode', 'empid', 'empno', 'empnumber', 'empcode', 'staffid', 'staffno', 'staffnumber', 'personnelno', 'personnelnumber', 'idno', 'idnumber', 'badgeno', 'badgenumber', 'employeeidno', 'payrollid', 'payrollno', 'workerid', 'id'],
  name: ['fullname', 'name', 'employeename', 'employee', 'completename', 'staffname', 'displayname', 'membername', 'username', 'nameofemployee', 'personname'],
  firstName: ['firstname', 'givenname', 'fname', 'first', 'forename', 'christianname'],
  middleName: ['middlename', 'middleinitial', 'mname', 'mi', 'middle', 'secondname'],
  lastName: ['lastname', 'surname', 'familyname', 'lname', 'last'],
  suffix: ['suffix', 'namesuffix', 'nameextension', 'extname', 'extensionname', 'ext', 'nameext'],
  email: ['email', 'emailaddress', 'workemail', 'companyemail', 'officialemail', 'officeemail', 'businessemail', 'corporateemail', 'emailid', 'mail', 'eaddress'],
  role: ['role', 'accessrole', 'systemrole', 'userrole', 'accesslevel', 'accounttype', 'usertype', 'permission', 'permissions'],
  dept: ['department', 'dept', 'division', 'businessunit', 'unit', 'section', 'team', 'group', 'office', 'costcenter'],
  title: ['jobtitle', 'title', 'position', 'designation', 'jobposition', 'positiontitle', 'jobrole', 'rank', 'occupation'],
  password: ['password', 'temppassword', 'temporarypassword', 'initialpassword', 'pass', 'pwd'],
};
// A header containing these is about something else, even if it also contains a field word
// ("Email of supervisor", "Department head", "Personal email").
const NOT_THIS = {
  any: ['supervisor', 'manager', 'head', 'spouse', 'emergency', 'contactperson', 'father', 'mother', 'reference', 'approver', 'reportsto'],
  email: ['personal', 'private', 'alternate', 'secondary', 'other'],
  name: ['company', 'department', 'file', 'nick', 'middle', 'first', 'last', 'given', 'sur', 'family', 'mother', 'maiden', 'user', 'team', 'group', 'unit', 'office', 'section', 'division', 'branch', 'project', 'position', 'status', 'type'],
  password: ['passport'],
  employeeId: ['tax', 'tin', 'sss', 'gsis', 'philhealth', 'pagibig', 'hdmf', 'national', 'passport', 'license', 'govt', 'government', 'bank', 'card'],
  dept: ['code'],
  title: ['code'],
};

// Words that only count as a whole header, never inside a longer one ("Employee Status" isn't a name column).
const EXACT_ONLY = new Set(['employee', 'first', 'last', 'middle', 'mail', 'pass', 'rank', 'team', 'unit', 'group', 'office', 'section']);
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** How well a header names a field: 3 exact, 2 contains a field word, 0 not at all. */
function headerScore(field, header) {
  const h = norm(header);
  if (!h) return 0;
  const bad = [...NOT_THIS.any, ...(NOT_THIS[field] || [])];
  if (SYNONYMS[field].includes(h)) return 3;
  if (bad.some((b) => h.includes(b))) return 0;
  // Short words ("id", "mi", "first") only count as whole headers: "valid", "admin", "firsttime" aren't them.
  return SYNONYMS[field].some((w) => w.length >= 4 && !EXACT_ONLY.has(w) && h.includes(w)) ? 2 : 0;
}

const filled = (rows, col) => rows.map((r) => String(r[col] ?? '').trim()).filter(Boolean);
const emailShare = (rows, col) => { const v = filled(rows, col); return v.length ? v.filter((x) => EMAIL_RE.test(x)).length / v.length : 0; };

/**
 * Find the header row (among the first 20) and map columns to fields.
 * Returns { headerRow, headers, mapping: { field: columnIndex | -1 } }. headerRow is -1 when no row looks like
 * headers; then only the email column (found by its contents) is mapped and every row is data.
 */
export function detectColumns(grid, { domain = '' } = {}) {
  const rows = (grid || []).map((r) => (Array.isArray(r) ? r : []));
  let headerRow = -1;
  let best = 0;
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const used = new Set();
    let score = 0;
    for (const f of Object.keys(SYNONYMS)) {
      let top = 0; let at = -1;
      rows[r].forEach((h, c) => { const s = headerScore(f, h); if (s > top && !used.has(c)) { top = s; at = c; } });
      if (at >= 0) { used.add(at); score += top; }
    }
    // A row of email addresses isn't a header row, however many words it shares with ours.
    if (rows[r].some((v) => EMAIL_RE.test(String(v).trim()))) score = 0;
    if (score > best) { best = score; headerRow = r; }
  }
  if (best < 3) headerRow = -1; // one weak hit ("Name" somewhere in a title line) isn't enough
  const headers = headerRow >= 0 ? rows[headerRow].map((h) => String(h ?? '').trim()) : [];
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  const data = rows.slice(headerRow + 1);

  // Assign fields greedily, strongest match first, each column to one field.
  const candidates = [];
  for (const f of Object.keys(SYNONYMS)) {
    for (let c = 0; c < width; c++) {
      let s = headerScore(f, headers[c]);
      if (!s) continue;
      if (f === 'email') {
        const share = emailShare(data, c);
        if (share < 0.5 && filled(data, c).length) continue; // headed "Email" but holds something else
        // Several email columns: prefer the one on the organization's domain.
        if (domain) { const v = filled(data, c); s += v.length ? v.filter((x) => x.toLowerCase().endsWith(`@${domain.toLowerCase()}`)).length / v.length : 0; }
      }
      // A bare "ID" column is the employee ID only if nothing better is there.
      if (f === 'employeeId' && norm(headers[c]) === 'id') s = 1;
      candidates.push({ f, c, s });
    }
  }
  candidates.sort((a, b) => b.s - a.s || a.c - b.c);
  const mapping = Object.fromEntries(IMPORT_FIELDS.map((f) => [f.id, -1]));
  const taken = new Set();
  for (const { f, c } of candidates) if (mapping[f] < 0 && !taken.has(c)) { mapping[f] = c; taken.add(c); }

  // No email header: take the column that is mostly email addresses.
  if (mapping.email < 0) {
    let top = 0.6;
    for (let c = 0; c < width; c++) { if (taken.has(c)) continue; const s = emailShare(data, c); if (s >= top) { top = s; mapping.email = c; } }
    if (mapping.email >= 0) taken.add(mapping.email);
  }
  // A full-name column and split name columns: keep the split ones only if there's no full name.
  if (mapping.name >= 0 && mapping.firstName >= 0 && mapping.lastName >= 0) mapping.name = -1;
  return { headerRow, headers, width, mapping };
}

/** "JUAN" → "Juan", "DELA CRUZ" → "Dela Cruz"; mixed case is left alone (McDonald, de la Cruz). */
export function tidyName(s) {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (!v || v !== v.toUpperCase() || !/[A-Z]/.test(v)) return v;
  return v.toLowerCase().replace(/(^|[\s\-'.])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
}

/** One display name from whatever name columns the row has. */
export function composeName({ name, firstName, middleName, lastName, suffix }) {
  const full = tidyName(name);
  if (full && !firstName && !lastName) {
    // "Dela Cruz, Juan P." → "Juan P. Dela Cruz" (but leave "Juan Dela Cruz, Jr." alone).
    const m = /^([^,]+),\s*(.+)$/.exec(full);
    if (m && !/^(jr|sr|ii|iii|iv|v)\.?$/i.test(m[2].trim())) return `${m[2].trim()} ${m[1].trim()}`;
    return full;
  }
  const first = tidyName(firstName);
  const last = tidyName(lastName);
  let middle = tidyName(middleName);
  if (middle) middle = middle.length <= 2 ? `${middle.replace(/\.$/, '')}.` : `${middle[0]}.`; // middle initial
  const parts = [first || (!last ? full : ''), middle, last].filter(Boolean);
  const sfx = tidyName(suffix);
  return parts.length ? `${parts.join(' ')}${sfx ? ` ${sfx}` : ''}` : full;
}

// Role values that mean an organization admin, compared whole (after norm): a job title that merely contains a word
// like these ("Administrative Assistant", "Product Owner") must never make someone an Admin.
const ADMIN_ROLES = new Set(['admin', 'admins', 'administrator', 'administrators', 'superadmin', 'superadministrator', 'superuser', 'systemadmin', 'systemadministrator', 'sysadmin', 'orgadmin', 'organizationadmin', 'organisationadmin']);

/** Spreadsheet role text → Admin / Member / Guest (empty → fallback). */
export function normalizeRole(v, fallback = 'Member') {
  const s = norm(v);
  if (!s) return fallback;
  if (ADMIN_ROLES.has(s)) return 'Admin';
  if (/guest|external|viewer|contractor|visitor|client/.test(s)) return 'Guest';
  return 'Member';
}

/** Employee IDs as text: Excel stores 1001 as "1001", keep it; drop a stray ".0". */
const idText = (v) => String(v ?? '').trim().replace(/^(\d+)\.0+$/, '$1');

/**
 * Turn the data rows into accounts. Each record: { row (1-based sheet row), name, email, employeeId, role, dept,
 * title, password, action: 'create' | 'update' | 'skip', existingId?, problem? }.
 * existingUsers are matched by employee ID first, then by email.
 */
export function buildRecords(grid, detected, { existingUsers = [], defaultRole = 'Member' } = {}) {
  const { headerRow, mapping } = detected;
  const cell = (r, f) => (mapping[f] >= 0 ? String(r[mapping[f]] ?? '').trim() : '');
  const byEmail = new Map(existingUsers.map((u) => [String(u.email || '').toLowerCase(), u]));
  const byEmp = new Map(existingUsers.filter((u) => u.employeeId).map((u) => [String(u.employeeId).toLowerCase(), u]));
  const seenEmail = new Set();
  const seenEmp = new Set();
  const out = [];
  (grid || []).forEach((r, i) => {
    if (i <= headerRow || !Array.isArray(r) || r.every((v) => !String(v ?? '').trim())) return;
    const rec = {
      row: i + 1,
      name: composeName({ name: cell(r, 'name'), firstName: cell(r, 'firstName'), middleName: cell(r, 'middleName'), lastName: cell(r, 'lastName'), suffix: cell(r, 'suffix') }),
      email: cell(r, 'email').replace(/^mailto:/i, '').toLowerCase(),
      employeeId: idText(cell(r, 'employeeId')),
      role: normalizeRole(cell(r, 'role'), defaultRole),
      dept: cell(r, 'dept'),
      title: cell(r, 'title'),
      password: cell(r, 'password'),
      action: 'create',
    };
    // Rows with nothing we can use (totals, notes under the table) are dropped quietly.
    if (!rec.name && !rec.email && !rec.employeeId) return;
    const existing = (rec.employeeId && byEmp.get(rec.employeeId.toLowerCase())) || (rec.email && byEmail.get(rec.email));
    const emailOwner = rec.email && byEmail.get(rec.email);
    if (!rec.name && !existing) rec.problem = 'No name';
    else if (!rec.email && !existing) rec.problem = 'No email';
    else if (rec.email && !EMAIL_RE.test(rec.email)) rec.problem = 'Invalid email';
    else if (rec.email && seenEmail.has(rec.email)) rec.problem = 'Email appears twice in the file';
    else if (rec.employeeId && seenEmp.has(rec.employeeId.toLowerCase())) rec.problem = 'Employee ID appears twice in the file';
    else if (existing && emailOwner && emailOwner.id !== existing.id) rec.problem = 'Email belongs to another user';
    else if (rec.employeeId && byEmp.has(rec.employeeId.toLowerCase()) && byEmp.get(rec.employeeId.toLowerCase()).id !== existing?.id) rec.problem = 'Employee ID belongs to another user';
    if (rec.problem) rec.action = 'skip';
    else if (existing) { rec.action = 'update'; rec.existingId = existing.id; }
    if (rec.email) seenEmail.add(rec.email);
    if (rec.employeeId) seenEmp.add(rec.employeeId.toLowerCase());
    out.push(rec);
  });
  return out;
}

/** The changes an 'update' record makes to an existing user (only non-empty cells that differ; never the role). */
export function updatePatch(rec, user) {
  const patch = {};
  for (const f of ['name', 'employeeId', 'dept', 'title']) if (rec[f] && rec[f] !== (user[f] || '')) patch[f] = rec[f];
  return patch;
}

/** A readable temporary password: 10 characters without look-alikes (0/O, 1/l/I). */
export function tempPassword(len = 10) {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(len);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => abc[b % abc.length]).join('');
}

export const EXPORT_HEADERS = ['Employee ID', 'Full name', 'Email', 'Role', 'Department', 'Job title', 'Status', 'Joined'];

const ymd = (ms) => { if (!ms) return ''; const d = new Date(ms); return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const STATUS = { active: 'Active', invited: 'Invited', disabled: 'Deactivated' };

/** Users → rows (header first), the same layout the importer reads back. */
export function exportRows(users) {
  return [EXPORT_HEADERS, ...users.map((u) => [u.employeeId || '', u.name || '', u.email || '', u.role || '', u.dept || '', u.title || '', STATUS[u.status] || u.status || '', ymd(u.joined)])];
}
