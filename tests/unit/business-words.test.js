import { describe, it, expect } from 'vitest';
import { loadDictionary } from '../../src/sheet/words';
import { isKnown } from '../../src/sheet/review';

describe('spelling: everyday business words', () => {
  it('are not flagged', () => {
    const { dict } = loadDictionary();
    for (const w of ['stakeholders', 'invoices', 'onboarding', 'barangay', 'payslips', 'reimbursements', 'PhilHealth', 'deliverables']) expect(isKnown(w, dict), w).toBe(true);
    expect(isKnown('recieve', dict)).toBe(false);
  });
});
