// Batch C (client side of the server fixes): allowed domains are read the way the server reads them, and legal holds
// saved in a bad shape never make the hold checks throw.
import { describe, it, expect } from 'vitest';
import { sharingPolicyBlock } from '../../src/sharing/guests.js';
import { activeHolds, holdOn, blocksPermanentDelete } from '../../src/store/selectors.js';

const org = (allowedDomains) => ({ org: { domain: 'acme.ph', policies: { externalSharing: true, allowedDomains } } });

describe('allowed domains', () => {
  it('accepts "@domain", any case, and commas, semicolons or spaces between them', () => {
    const st = org(' @Partner.com; other.org  x.net');
    expect(sharingPolicyBlock(st, 'pat@partner.com')).toBe(null);
    expect(sharingPolicyBlock(st, 'oz@OTHER.org')).toBe(null);
    expect(sharingPolicyBlock(st, 'x@x.net')).toBe(null);
    expect(sharingPolicyBlock(st, 'no@else.com')).toMatch(/not allowed/);
    expect(sharingPolicyBlock(st, 'me@acme.ph')).toBe(null);
  });
});

describe('legal holds read defensively', () => {
  const items = { a: { id: 'a', space: 'my', parentId: null }, b: { id: 'b', space: 'my', parentId: 'a' } };
  const st = (legalHolds) => ({ org: { legalHolds }, items, users: [], meId: 'u1' });
  it('never throws on a bad shape', () => {
    for (const bad of [undefined, null, 'x', 5, { a: 1 }, [null, 7, 'h'], [{ active: true, itemIds: 5, spaces: 'my' }]]) {
      expect(() => activeHolds(st(bad))).not.toThrow();
      expect(() => holdOn(st(bad), 'b')).not.toThrow();
      expect(() => blocksPermanentDelete(st(bad), 'a')).not.toThrow();
    }
  });
  it('keeps well-formed holds as they are, and reads a lone id as a list of one', () => {
    const good = { id: 'h', active: true, itemIds: ['a'], spaces: [] };
    expect(activeHolds(st([good, { id: 'off', active: false, itemIds: ['b'], spaces: [] }]))[0]).toBe(good);
    expect(holdOn(st([{ id: 'h2', active: true, itemIds: 'a' }]), 'b')?.id).toBe('h2');
    expect(blocksPermanentDelete(st([{ id: 'h3', active: true, itemIds: 'b' }]), 'a')).toBe(true);
    // A space written as a string is not matched as a substring of other spaces.
    expect(holdOn(st([{ id: 'h4', active: true, spaces: 't_my' }]), 'a')).toBe(null);
  });
});

describe('S16 in the share dialog: allowed domains are exceptions when external sharing is off', () => {
  const st = (policies) => ({ org: { domain: 'acme.com', policies: { externalSharing: false, allowedDomains: '', ...policies } } });
  it('lets the allowed domains through and refuses others, like the server', async () => {
    const { sharingPolicyBlock } = await import('../../src/sharing/guests.js');
    const s = st({ allowedDomains: '@Partner.com; other.org' });
    expect(sharingPolicyBlock(s, 'someone@partner.com')).toBeNull();
    expect(sharingPolicyBlock(s, 'a@other.org')).toBeNull();
    expect(sharingPolicyBlock(s, 'x@else.com')).toMatch(/disabled/i);
    expect(sharingPolicyBlock(s, 'me@acme.com')).toBeNull();
    expect(sharingPolicyBlock(st({}), 'someone@partner.com')).toMatch(/disabled/i);
  });
});
