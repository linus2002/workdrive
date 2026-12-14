// Follow-ups after Batch C: a new document or sheet makes one "File created" audit entry (not two), and the Spanish
// version count uses the singular for one earlier version.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setLanguage, t } from '../../src/i18n/core.js';

const src = (p) => readFileSync(join(__dirname, '../../src', p), 'utf8');

describe('creating a document logs once', () => {
  it('the New dialog leaves "File created" to createFile and only logs templates itself', () => {
    const code = src('components/dialogs/FileDialogs.jsx');
    expect(code).not.toMatch(/logEvent\([^)]*'File created'/);
    expect(code).toMatch(/silent: !!template/);
    expect(code).toMatch(/if \(template\) api\.logEvent\('Created from template'/);
  });
});

describe('Spanish "{n} earlier"', () => {
  it('is singular for one and plural for more', async () => {
    await setLanguage('es');
    expect(t('{n} earlier', { n: 1 })).toBe('1 anterior');
    expect(t('{n} earlier', { n: 3 })).toBe('3 anteriores');
    await setLanguage('en');
    expect(t('{n} earlier', { n: 1 })).toBe('1 earlier');
  });
});
