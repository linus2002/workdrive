import { describe, it, expect } from 'vitest';
import { currentRegion, newSheet, getRaw } from '../../src/sheet/workbook.js';

// The region as first written (grows one step at a time; slow on big sheets): the reference to match.
function slowRegion(s, r, c) {
  const range = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);
  const filled = (rr, cc) => rr >= 0 && cc >= 0 && getRaw(s, rr, cc) !== '';
  let g = { r1: r, r2: r, c1: c, c2: c };
  for (let changed = true; changed;) {
    changed = false;
    const grow = (k, d, test) => { if (test()) { g = { ...g, [k]: g[k] + d }; changed = true; } };
    grow('r1', -1, () => g.r1 > 0 && range(g.c1 - 1, g.c2 + 1).some((cc) => filled(g.r1 - 1, cc)));
    grow('r2', 1, () => range(g.c1 - 1, g.c2 + 1).some((cc) => filled(g.r2 + 1, cc)));
    grow('c1', -1, () => g.c1 > 0 && range(g.r1 - 1, g.r2 + 1).some((rr) => filled(rr, g.c1 - 1)));
    grow('c2', 1, () => range(g.r1 - 1, g.r2 + 1).some((rr) => filled(rr, g.c2 + 1)));
  }
  return g;
}

describe('currentRegion', () => {
  it('finds the same block as before on random sheets', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let n = 0; n < 300; n++) {
      const s = newSheet('S');
      s.data = Array.from({ length: 12 }, () => Array.from({ length: 8 }, () => (rnd() < 0.45 ? 'x' : '')));
      const r = Math.floor(rnd() * 12); const c = Math.floor(rnd() * 8);
      expect(currentRegion(s, r, c)).toEqual(slowRegion(s, r, c));
    }
  });
  it('is fast on 100,000 rows', () => {
    const s = newSheet('S');
    s.data = Array.from({ length: 100001 }, (_, i) => [String(i), 'a', 'b', 'c', 'd']);
    const t = performance.now();
    expect(currentRegion(s, 5, 2)).toEqual({ r1: 0, r2: 100000, c1: 0, c2: 4 });
    expect(performance.now() - t).toBeLessThan(500);
  });
});
