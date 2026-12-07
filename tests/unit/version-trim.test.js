import { describe, it, expect } from 'vitest';
import { trimVersions } from '../../src/data/versionTrim';

const v = (no, hasBlob = false) => ({ id: `v${no}`, no, hasBlob });
describe('trimVersions', () => {
  it('keeps the newest when under or at the limit', () => {
    expect(trimVersions([v(3), v(2), v(1)], 5).kept.map((x) => x.no)).toEqual([3, 2, 1]);
    expect(trimVersions([v(3), v(2), v(1)], 2)).toEqual({ kept: [v(3), v(2)], dropped: [v(1)] });
  });
  it('never drops the original uploaded file', () => {
    const all = [v(30), v(29), v(28), v(27), v(1, true)];
    const r = trimVersions(all, 3);
    expect(r.kept.map((x) => x.no)).toEqual([30, 29, 1]);
    expect(r.dropped.map((x) => x.no)).toEqual([28, 27]);
  });
  it('the original already within the limit: plain trim', () => {
    expect(trimVersions([v(3), v(2, true), v(1)], 2).kept.map((x) => x.no)).toEqual([3, 2]);
  });
});
