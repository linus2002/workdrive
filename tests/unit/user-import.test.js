import { describe, it, expect } from 'vitest';
import { detectColumns, buildRecords, composeName, normalizeRole, tidyName, exportRows, updatePatch, tempPassword } from '../../src/users/userImport';

const fieldOf = (d, header) => Object.entries(d.mapping).find(([, c]) => c === d.headers.indexOf(header))?.[0];

describe('detectColumns', () => {
  it('finds the header row below a title block and maps split name columns', () => {
    const grid = [
      ['GetMeds Pharmacy — Employee Masterlist', '', '', '', '', '', '', '', ''],
      ['As of December 2026', '', '', '', '', '', '', '', ''],
      ['', '', '', '', '', '', '', '', ''],
      ['Emp No.', 'Last Name', 'First Name', 'M.I.', 'Ext.', 'Position', 'Department', 'SSS No.', 'Company Email'],
      ['1001', 'DELA CRUZ', 'JUAN', 'P', 'JR.', 'Pharmacist', 'Operations', '34-1234567-8', 'juan.delacruz@getmeds.ph'],
      ['1002', 'Santos', 'Maria', 'Reyes', '', 'HR Officer', 'People', '34-7654321-0', 'maria.santos@getmeds.ph'],
    ];
    const d = detectColumns(grid, { domain: 'getmeds.ph' });
    expect(d.headerRow).toBe(3);
    expect(fieldOf(d, 'Emp No.')).toBe('employeeId');
    expect(fieldOf(d, 'Last Name')).toBe('lastName');
    expect(fieldOf(d, 'First Name')).toBe('firstName');
    expect(fieldOf(d, 'M.I.')).toBe('middleName');
    expect(fieldOf(d, 'Ext.')).toBe('suffix');
    expect(fieldOf(d, 'Position')).toBe('title');
    expect(fieldOf(d, 'Department')).toBe('dept');
    expect(fieldOf(d, 'Company Email')).toBe('email');
    expect(fieldOf(d, 'SSS No.')).toBeUndefined();
    const recs = buildRecords(grid, d);
    expect(recs).toHaveLength(2);
    expect(recs[0]).toMatchObject({ row: 5, name: 'Juan P. Dela Cruz Jr.', employeeId: '1001', email: 'juan.delacruz@getmeds.ph', title: 'Pharmacist', dept: 'Operations', role: 'Member', action: 'create' });
    expect(recs[1].name).toBe('Maria R. Santos');
  });

  it('prefers the work email over a personal one and ignores supervisor columns', () => {
    const grid = [
      ['Employee Name', 'Personal Email', 'Email Address', 'Supervisor Name', 'Employee Status'],
      ['Ana Lim', 'ana@gmail.com', 'ana.lim@getmeds.ph', 'Ben Cruz', 'Regular'],
    ];
    const d = detectColumns(grid, { domain: 'getmeds.ph' });
    expect(d.mapping.email).toBe(2);
    expect(d.mapping.name).toBe(0);
    expect(buildRecords(grid, d)[0]).toMatchObject({ name: 'Ana Lim', email: 'ana.lim@getmeds.ph' });
  });

  it('finds the email column by its contents when there are no headers', () => {
    const grid = [['Ana Lim', 'ana@x.ph'], ['Ben Cruz', 'ben@x.ph']];
    const d = detectColumns(grid);
    expect(d.headerRow).toBe(-1);
    expect(d.mapping.email).toBe(1);
  });

  it('reads "Last, First" full names', () => {
    expect(composeName({ name: 'DELA CRUZ, JUAN P.' })).toBe('Juan P. Dela Cruz');
    expect(composeName({ name: 'Juan Dela Cruz, Jr.' })).toBe('Juan Dela Cruz, Jr.');
  });
});

describe('buildRecords', () => {
  const grid = [
    ['ID Number', 'Full Name', 'Email', 'Role'],
    ['E-1', 'Ana Lim', 'ana@x.ph', 'Administrator'],
    ['E-2', 'Ben Cruz', 'BEN@x.ph', ''],
    ['E-3', 'Cy Go', 'ben@x.ph', 'guest'],
    ['E-4', 'No Mail', '', ''],
    ['', '', '', ''],
    ['E-9', 'Dee Tan', 'dee@x.ph', 'member'],
  ];
  const d = detectColumns(grid);
  const existing = [{ id: 'u1', email: 'old@x.ph', employeeId: 'E-9', name: 'Dee T.' }];
  const recs = buildRecords(grid, d, { existingUsers: existing, defaultRole: 'Guest' });

  it('creates, updates by employee ID and flags problems', () => {
    expect(recs.map((r) => r.action)).toEqual(['create', 'create', 'skip', 'skip', 'update']);
    expect(recs[0].role).toBe('Admin');
    expect(recs[1]).toMatchObject({ email: 'ben@x.ph', role: 'Guest' });
    expect(recs[2].problem).toBe('Email appears twice in the file');
    expect(recs[3].problem).toBe('No email');
    expect(recs[4]).toMatchObject({ existingId: 'u1', row: 7 });
    expect(updatePatch(recs[4], existing[0])).toEqual({ name: 'Dee Tan' });
  });
});

describe('helpers', () => {
  it('normalizes roles and names', () => {
    expect(normalizeRole('System Admin')).toBe('Admin');
    expect(normalizeRole('External')).toBe('Guest');
    expect(normalizeRole('Staff')).toBe('Member');
    expect(normalizeRole('', 'Guest')).toBe('Guest');
    expect(tidyName("O'NEIL-SMITH")).toBe("O'Neil-Smith");
    expect(tidyName('de la Cruz')).toBe('de la Cruz');
  });

  it('exports rows the importer reads back', () => {
    const rows = exportRows([{ employeeId: '007', name: 'Ana Lim', email: 'ana@x.ph', role: 'Admin', dept: 'Ops', title: 'Lead', status: 'active', joined: Date.UTC(2026, 0, 5, 12) }]);
    const d = detectColumns(rows);
    expect(buildRecords(rows, d)[0]).toMatchObject({ employeeId: '007', name: 'Ana Lim', email: 'ana@x.ph', role: 'Admin', dept: 'Ops', title: 'Lead' });
  });

  it('makes readable passwords', () => {
    const p = tempPassword();
    expect(p).toHaveLength(10);
    expect(p).not.toMatch(/[01OlI]/);
  });
});
